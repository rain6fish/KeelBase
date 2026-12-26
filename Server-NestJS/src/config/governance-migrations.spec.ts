// SPDX-License-Identifier: Apache-2.0

import { readdirSync } from 'fs';
import { join } from 'path';
import { DataSource, EntityMetadata, QueryRunner } from 'typeorm';
import { GovernanceDataSource } from './governance-data-source';
import {
  GOVERNANCE_BASELINE_TABLES,
  GOVERNANCE_INDEXES,
  GOVERNANCE_MIGRATIONS,
  addColumnSql,
  createTableSql,
  repairPrimaryKeySql,
} from './governance-migrations';
import { GovernanceBaseline1785000000001 } from '../migrations-governance/0001-GovernanceBaseline';
import { GovernanceBackfillAuditOutcomeTool1785000000002 } from '../migrations-governance/0002-BackfillAuditOutcomeTool';
import { GovernanceRepairSerialPrimaryKeys1785000000003 } from '../migrations-governance/0003-RepairSerialPrimaryKeys';

/**
 * The column-set guard for the governance migration chain.
 *
 * `data-source-parity.spec.ts` compares two DataSources that register the same entity classes, so its
 * column diff is tautological: a column added to an entity but not to the governance chain is invisible
 * there, and fatal on the governance database (`column does not exist`). This spec closes that half.
 *
 * Static: entity metadata vs the chain's declaration — missing ⇒ red, extra ⇒ red.
 * Executable: the SQLite branch really runs, on an empty `:memory:` database, and is re-run to prove
 * the SQL itself is idempotent (not just that TypeORM's `migrations` table skips it).
 *
 * The PostgreSQL branch is **not executed here**: no PostgreSQL is available in this environment, so
 * its correctness rests on the static half plus review, and must not be reported as verified.
 *
 * 治理迁移链的列集守卫。`data-source-parity.spec.ts` 比的是同一批实体类，列比对是同义反复；一条只加到
 * 实体、没加到治理链的列在那里隐形、在治理库上致命。本 spec 补这一半：静态（实体 ↔ 链条声明，缺/多都红）
 * 与可执行（SQLite 分支在空 `:memory:` 库上真跑、再跑一次证 SQL 本身幂等）。**PostgreSQL 分支未在此执行**，
 * 其正确性只到静态半边与人工审，不得报成已验证。
 */

async function buildMetadata(ds: DataSource): Promise<EntityMetadata[]> {
  await (ds as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
  return ds.entityMetadatas;
}

const declaredColumns = (): Set<string> => {
  const declared = new Set<string>();
  for (const table of GOVERNANCE_BASELINE_TABLES) {
    for (const column of table.columns) declared.add(`${table.table}.${column.name}`);
  }
  for (const migration of GOVERNANCE_MIGRATIONS) {
    for (const [table, columns] of Object.entries(migration.columns ?? {})) {
      for (const column of columns) declared.add(`${table}.${column}`);
    }
  }
  return declared;
};

const executableBaseline = async (): Promise<{ ds: DataSource; runner: QueryRunner }> => {
  const ds = new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [],
    synchronize: false,
  });
  await ds.initialize();
  const runner = ds.createQueryRunner();
  await runner.connect();
  return { ds, runner };
};

const tableColumns = async (ds: DataSource, table: string): Promise<string[]> =>
  ((await ds.query(`PRAGMA table_info("${table}")`)) as Array<{ name: string }>).map((row) => row.name);

describe('governance migration chain — static half (entities vs declared columns)', () => {
  let metadatas: EntityMetadata[];

  beforeAll(async () => {
    metadatas = await buildMetadata(GovernanceDataSource);
  });

  it('declares exactly the eight tables the governance DataSource registers', () => {
    expect(GOVERNANCE_BASELINE_TABLES.map((t) => t.table).sort()).toEqual(
      metadatas.map((m) => m.tableName).sort(),
    );
  });

  it('declares every column an entity has (missing ⇒ red)', () => {
    const declared = declaredColumns();
    const missing = metadatas
      .flatMap((m) => m.columns.map((c) => `${m.tableName}.${c.databaseName}`))
      .filter((key) => !declared.has(key));
    expect(missing).toEqual([]);
  });

  it('declares no column an entity does not have (extra ⇒ red)', () => {
    const entityColumns = new Set(
      metadatas.flatMap((m) => m.columns.map((c) => `${m.tableName}.${c.databaseName}`)),
    );
    const extra = [...declaredColumns()].filter((key) => !entityColumns.has(key));
    expect(extra).toEqual([]);
  });

  it('the chain reaches the entities’ 117 columns (baseline 115 + 0002’s 2)', () => {
    const baselineCount = GOVERNANCE_BASELINE_TABLES.reduce((n, t) => n + t.columns.length, 0);
    expect(baselineCount).toBe(115);
    expect(declaredColumns().size).toBe(117);
  });

  it('declares every index and unique object an entity has, by name', () => {
    const entityIndexes = new Map<string, boolean>();
    for (const meta of metadatas) {
      for (const index of meta.indices) entityIndexes.set(index.name, index.isUnique);
      for (const unique of meta.uniques) entityIndexes.set(unique.name, true);
    }
    const declared = new Map(GOVERNANCE_INDEXES.map((i) => [i.name, i.unique]));
    expect([...declared.keys()].sort()).toEqual([...entityIndexes.keys()].sort());
    for (const [name, unique] of declared) {
      expect({ name, unique }).toEqual({ name, unique: entityIndexes.get(name) });
    }
  });

  it('declares the primary key each entity declares', () => {
    for (const meta of metadatas) {
      const table = GOVERNANCE_BASELINE_TABLES.find((t) => t.table === meta.tableName)!;
      const entityPrimary = meta.primaryColumns.map((c) => c.databaseName).sort();
      const declaredPrimary = table.columns.filter((c) => c.primary).map((c) => c.name).sort();
      expect({ table: table.table, pk: declaredPrimary }).toEqual({ table: table.table, pk: entityPrimary });
    }
  });

  it('emits PRIMARY KEY on PostgreSQL for every declared primary column, exactly once', () => {
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      const lines = createTableSql(table, 'postgres')
        .split('\n')
        .filter((line) => line.includes('PRIMARY KEY'));
      const declared = table.columns.filter((c) => c.primary);
      expect({ table: table.table, n: lines.length }).toEqual({ table: table.table, n: declared.length });
      for (const column of declared) {
        expect({ table: table.table, column: column.name, keyed: lines.some((l) => l.includes(`"${column.name}"`)) })
          .toEqual({ table: table.table, column: column.name, keyed: true });
      }
    }
  });

  it('keeps SQLite’s inline key and never repeats it', () => {
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      const lines = createTableSql(table, 'sqlite').split('\n');
      for (const column of table.columns.filter((c) => c.primary)) {
        const line = lines.find((l) => l.includes(`"${column.name}"`))!;
        expect({ table: table.table, column: column.name, keys: line.match(/PRIMARY KEY/g)?.length ?? 0 })
          .toEqual({ table: table.table, column: column.name, keys: 1 });
      }
    }
  });

  it('the ALTER path never carries a primary key', () => {
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      for (const column of table.columns.filter((c) => c.primary)) {
        const sql = addColumnSql(table.table, column, 'postgres');
        expect({ table: table.table, column: column.name, keyed: sql.includes('PRIMARY KEY') })
          .toEqual({ table: table.table, column: column.name, keyed: false });
      }
    }
  });
});

describe('governance migration chain — list completeness', () => {
  const dir = join(__dirname, '..', 'migrations-governance');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));

  it('every migration file is registered in the ordered list', () => {
    const basenames = files.map((f) => f.replace(/\.ts$/, ''));
    expect(basenames.sort()).toEqual(GOVERNANCE_MIGRATIONS.map((m) => m.file).sort());
  });

  it('every list entry names the class its file exports', () => {
    const classes = new Map<string, string>([
      ['0001-GovernanceBaseline', new GovernanceBaseline1785000000001().name],
      ['0002-BackfillAuditOutcomeTool', new GovernanceBackfillAuditOutcomeTool1785000000002().name],
      ['0003-RepairSerialPrimaryKeys', new GovernanceRepairSerialPrimaryKeys1785000000003().name],
    ]);
    for (const entry of GOVERNANCE_MIGRATIONS) {
      expect(classes.get(entry.file)).toBe(entry.migration);
    }
  });

  it('every column a migration claims belongs to a governance table', () => {
    const tables = new Set(GOVERNANCE_BASELINE_TABLES.map((t) => t.table));
    for (const migration of GOVERNANCE_MIGRATIONS) {
      for (const table of Object.keys(migration.columns ?? {})) {
        expect(tables.has(table)).toBe(true);
      }
    }
  });
});

describe('governance migration chain — TypeORM runner contract', () => {
  // TypeORM's MigrationExecutor validates `migration.name.slice(-13)` as a number *before* it runs
  // anything, then records that same string in `migrations.name` and skips by name on later runs.
  // Calling `up()` directly bypasses that path, which is how a name ending in `0001` slipped through.
  // These cases go through `runMigrations()` on purpose.
  //
  // TypeORM 在跑任何 SQL 之前先校验 `migration.name.slice(-13)`，随后把**同一个字符串**写进
  // `migrations.name`、以后按名跳过。直接调 `up()` 绕过这条路径 —— `0001` 结尾的类名就是这样漏过去的。
  // 下面几条特意走 `runMigrations()`。

  it('suffixes every registered name with a 13-digit timestamp', () => {
    for (const entry of GOVERNANCE_MIGRATIONS) {
      expect({ name: entry.migration, ok: /^\D*\d{13}$/.test(entry.migration) }).toEqual({
        name: entry.migration,
        ok: true,
      });
    }
  });

  it('orders the chain by that timestamp and keeps the timestamps unique', () => {
    const stamps = GOVERNANCE_MIGRATIONS.map((m) => Number(m.migration.slice(-13)));
    expect(stamps).toEqual([...stamps].sort((a, b) => a - b));
    expect(new Set(stamps).size).toBe(stamps.length);
  });

  const runnerDataSource = (): DataSource =>
    new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [],
      synchronize: false,
      migrations: [
        GovernanceBaseline1785000000001,
        GovernanceBackfillAuditOutcomeTool1785000000002,
        GovernanceRepairSerialPrimaryKeys1785000000003,
      ],
    });

  it('runMigrations() applies the chain on an empty database and a second run is a no-op', async () => {
    const ds = runnerDataSource();
    await ds.initialize();
    try {
      const first = await ds.runMigrations();
      expect(first.map((m) => m.name).sort()).toEqual(GOVERNANCE_MIGRATIONS.map((m) => m.migration).sort());
      const recorded = (await ds.query(`SELECT "name" FROM "migrations"`)) as Array<{ name: string }>;
      expect(recorded.map((r) => r.name).sort()).toEqual(GOVERNANCE_MIGRATIONS.map((m) => m.migration).sort());
      expect(await ds.runMigrations()).toEqual([]);
    } finally {
      await ds.destroy();
    }
  });

  it('an existing populated database runs once without duplicating or overwriting values', async () => {
    const ds = runnerDataSource();
    await ds.initialize();
    try {
      // Simulate a database whose tables predate the migration ledger (synchronize / manual DDL):
      // build the schema out of band and keep a row whose derived columns are already set.
      // 模拟「表早于迁移台账」的库（synchronize / 手工 DDL）：带外建表，并留一行已填好的派生列。
      const qr = ds.createQueryRunner();
      await qr.connect();
      await new GovernanceBaseline1785000000001().up(qr);
      await new GovernanceBackfillAuditOutcomeTool1785000000002().up(qr);
      await ds.query(
        `INSERT INTO "ai_audit_logs" ("id","user_id","action","detail","is_error","outcome","tool")
         VALUES (1,'7','tool_call','create_event({"a":1})',0,'kept','kept_tool')`,
      );
      await qr.release();

      const first = await ds.runMigrations();
      expect(first.map((m) => m.name).sort()).toEqual(GOVERNANCE_MIGRATIONS.map((m) => m.migration).sort());

      const row = (await ds.query(
        `SELECT "outcome","tool" FROM "ai_audit_logs" WHERE "id"=1`,
      )) as Array<{ outcome: string; tool: string }>;
      expect(row).toEqual([{ outcome: 'kept', tool: 'kept_tool' }]);
      expect(await ds.runMigrations()).toEqual([]);
    } finally {
      await ds.destroy();
    }
  });
});

describe('governance baseline — executable half on SQLite', () => {
  let ds: DataSource;
  let runner: QueryRunner;

  beforeEach(async () => {
    ({ ds, runner } = await executableBaseline());
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('creates exactly the eight governance tables and no business table', async () => {
    await new GovernanceBaseline1785000000001().up(runner);
    const tables = ((await ds.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )) as Array<{ name: string }>)
      .map((row) => row.name)
      .sort();
    expect(tables).toEqual(GOVERNANCE_BASELINE_TABLES.map((t) => t.table).sort());
  });

  it('after both migrations every table has the entity column set (117 in total)', async () => {
    await new GovernanceBaseline1785000000001().up(runner);
    await new GovernanceBackfillAuditOutcomeTool1785000000002().up(runner);
    let total = 0;
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      const expected = table.columns.map((c) => c.name);
      const actual = await tableColumns(ds, table.table);
      total += actual.length;
      for (const name of expected) expect({ table: table.table, name, has: actual.includes(name) }).toMatchObject({ has: true });
    }
    const auditColumns = await tableColumns(ds, 'ai_audit_logs');
    expect(auditColumns).toEqual(expect.arrayContaining(['outcome', 'tool']));
    expect(total).toBe(117);
  });

  it('creates all twelve index objects with the right uniqueness', async () => {
    await new GovernanceBaseline1785000000001().up(runner);
    const found = new Map<string, boolean>();
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      const rows = (await ds.query(`PRAGMA index_list("${table.table}")`)) as Array<{
        name: string;
        unique: number;
      }>;
      for (const row of rows) found.set(row.name, row.unique === 1);
    }
    for (const index of GOVERNANCE_INDEXES) {
      expect({ name: index.name, unique: found.get(index.name) }).toEqual({
        name: index.name,
        unique: index.unique,
      });
    }
  });

  it('re-running up() is a no-op that neither throws nor duplicates the seed row', async () => {
    const baseline = new GovernanceBaseline1785000000001();
    const backfill = new GovernanceBackfillAuditOutcomeTool1785000000002();
    await baseline.up(runner);
    await backfill.up(runner);
    await expect(baseline.up(runner)).resolves.toBeUndefined();
    await expect(backfill.up(runner)).resolves.toBeUndefined();
    const lock = (await ds.query(`SELECT COUNT(*) AS n FROM "audit_chain_lock"`)) as Array<{ n: number }>;
    expect(lock[0].n).toBe(1);
  });

  it('fills missing columns of a partially built table (ALTER path)', async () => {
    // A staging database created by `synchronize` before the switch to migrations: one table, one row,
    // missing the later columns. The function-default column must be added nullable (§3.3).
    await ds.query(
      `CREATE TABLE "ai_agents" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "name" varchar(100) NOT NULL)`,
    );
    await ds.query(`INSERT INTO "ai_agents" ("name") VALUES ('existing')`);
    await new GovernanceBaseline1785000000001().up(runner);
    const columns = (await ds.query(`PRAGMA table_info("ai_agents")`)) as Array<{
      name: string;
      notnull: number;
    }>;
    const createdAt = columns.find((c) => c.name === 'createdAt');
    expect(createdAt).toBeDefined();
    expect(createdAt?.notnull).toBe(0);
  });
});

describe('governance 0002 — backfill behaviour', () => {
  let ds: DataSource;
  let runner: QueryRunner;

  beforeEach(async () => {
    ({ ds, runner } = await executableBaseline());
    await new GovernanceBaseline1785000000001().up(runner);
    await ds.query(
      `INSERT INTO "ai_audit_logs" ("id", "user_id", "action", "detail", "is_error", "authorization") VALUES
        (1, '7', 'tool_call', 'create_event({"a":1})', 0, NULL),
        (2, '7', 'tool_call', 'delete_customer({"id":1})', 1, '[{"name":"risk_policy","ok":false}]'),
        (3, '7', 'tool_call', NULL, 1, NULL),
        (4, '7', 'chat', 'hello', 0, NULL)`,
    );
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  const rows = async (): Promise<Array<Record<string, unknown>>> =>
    (await ds.query(
      `SELECT "id", "outcome", "tool" FROM "ai_audit_logs" ORDER BY "id"`,
    )) as Array<Record<string, unknown>>;

  it('derives values for classifiable rows and leaves unclassifiable ones NULL', async () => {
    await new GovernanceBackfillAuditOutcomeTool1785000000002().up(runner);
    expect(await rows()).toEqual([
      { id: 1, outcome: 'executed', tool: 'create_event' },
      { id: 2, outcome: 'blocked', tool: 'delete_customer' },
      { id: 3, outcome: null, tool: null },
      { id: 4, outcome: null, tool: null },
    ]);
  });

  it('a second run changes nothing', async () => {
    const migration = new GovernanceBackfillAuditOutcomeTool1785000000002();
    await migration.up(runner);
    const first = await rows();
    await migration.up(runner);
    expect(await rows()).toEqual(first);
  });

  it('down() drops the two columns', async () => {
    const migration = new GovernanceBackfillAuditOutcomeTool1785000000002();
    await migration.up(runner);
    await migration.down(runner);
    const columns = await tableColumns(ds, 'ai_audit_logs');
    expect(columns).not.toContain('outcome');
    expect(columns).not.toContain('tool');
  });
});

describe('governance 0003 — serial primary-key repair', () => {
  it('targets exactly the six serial tables with a guarded ADD PRIMARY KEY', () => {
    const serial = GOVERNANCE_BASELINE_TABLES.filter((t) => t.primaryKey === 'serial');
    expect(serial.map((t) => t.table).sort()).toEqual([
      'ai_agents',
      'ai_audit_logs',
      'ai_confirmation_requests',
      'ai_daily_usage',
      'ai_governance_policy_history',
      'ai_tool_side_effects',
    ]);
    for (const table of serial) {
      const sql = repairPrimaryKeySql(table);
      expect(sql).toContain(`ALTER TABLE "${table.table}" ADD PRIMARY KEY ("id")`);
      expect(sql).toContain(`t.relname = '${table.table}'`);
      expect(sql).toContain("c.contype = 'p'");
    }
  });

  it('is a no-op on SQLite, where the serial type already carries the key', async () => {
    const { ds, runner } = await executableBaseline();
    try {
      await new GovernanceBaseline1785000000001().up(runner);
      await expect(new GovernanceRepairSerialPrimaryKeys1785000000003().up(runner)).resolves.toBeUndefined();
      const sql = (await ds.query(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_audit_logs'`,
      )) as Array<{ sql: string }>;
      expect(sql[0].sql.match(/PRIMARY KEY/g)?.length ?? 0).toBe(1);
    } finally {
      await runner.release();
      await ds.destroy();
    }
  });
});
