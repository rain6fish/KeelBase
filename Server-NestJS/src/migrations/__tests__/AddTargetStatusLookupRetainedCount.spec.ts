// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddTargetStatusLookupRetainedCount1875000000000 } from '../1875000000000-AddTargetStatusLookupRetainedCount';

/**
 * **This file must stay in `src/migrations/__tests__/`**: the migration glob is non-recursive, so only
 * this subdirectory keeps it next to the migration without TypeORM loading it as one. The migration
 * class is driven through a real QueryRunner. Three points matter: the column is **nullable**, it is
 * an **integer**, and there is **no backfill** — an invented count would later be compared with a real
 * one and read as records going missing.
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 是非递归的，放进子目录才能既与迁移同处、
 * 又不被 TypeORM 当迁移加载。
 *
 * 用真实 QueryRunner 驱动迁移类本身，不手抄 SQL。重点三条：加的是**可空**列、类型是**整数**、**不回填**
 * —— 编出来的条数日后会与真实的数比较，被读成「记录少了」。
 */
const PRE_STATE_TABLE = `CREATE TABLE "ai_target_status_lookups" (
  "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  "idempotency_key" varchar(64) NOT NULL,
  "tool_name" varchar(64) NOT NULL,
  "looked_up_by" varchar(64) NOT NULL,
  "as_user_id" varchar(64) NOT NULL,
  "query_method" varchar(8) NOT NULL,
  "query_path" varchar(255) NOT NULL,
  "conclusion" varchar(16) NOT NULL,
  "reason" varchar(32),
  "basis" varchar(16),
  "at" datetime NOT NULL DEFAULT (datetime('now')))`;

const COLUMNS_BEFORE = [
  'id',
  'idempotency_key',
  'tool_name',
  'looked_up_by',
  'as_user_id',
  'query_method',
  'query_path',
  'conclusion',
  'reason',
  'basis',
  'at',
];

describe('1875000000000 AddTargetStatusLookupRetainedCount（R-26 保留窗口条数）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddTargetStatusLookupRetainedCount1875000000000();

  const columns = async (): Promise<string[]> => {
    const rows = (await ds.query(`PRAGMA table_info("ai_target_status_lookups")`)) as Array<{
      name: string;
      type: string;
      notnull: number;
    }>;
    return rows.map((r) => r.name);
  };

  const columnInfo = async (name: string) => {
    const rows = (await ds.query(`PRAGMA table_info("ai_target_status_lookups")`)) as Array<{
      name: string;
      type: string;
      notnull: number;
    }>;
    return rows.find((r) => r.name === name);
  };

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [],
      synchronize: false,
    });
    await ds.initialize();
    await ds.query(PRE_STATE_TABLE);
    await ds.query(
      `INSERT INTO "ai_target_status_lookups"` +
        ` ("id","idempotency_key","tool_name","looked_up_by","as_user_id","query_method","query_path","conclusion","reason","basis")` +
        ` VALUES (1,'key-1','proxy_send','admin-1','7','GET','/status/key-1','not_executed',NULL,'receipt')`,
    );
    runner = ds.createQueryRunner();
    await runner.connect();
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('前置形态：11 列且无新列（防迁移与实体两侧各自漂移）', async () => {
    expect(await columns()).toEqual(COLUMNS_BEFORE);
  });

  it('up()：加一列可空整数，旧列与旧行保真', async () => {
    await migration.up(runner);

    expect(await columns()).toEqual([...COLUMNS_BEFORE, 'retained_count']);
    const info = await columnInfo('retained_count');
    expect(info?.type.toLowerCase()).toBe('integer');
    expect(info?.notnull).toBe(0);

    const rows = (await ds.query(
      `SELECT * FROM "ai_target_status_lookups" WHERE "id" = 1`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({
      id: 1,
      tool_name: 'proxy_send',
      conclusion: 'not_executed',
      reason: null,
      basis: 'receipt',
    });
  });

  it('**不回填**：历史行的条数留 NULL（「目标没说」与「早于本列」都不是一个数）', async () => {
    await migration.up(runner);

    const rows = (await ds.query(
      `SELECT "retained_count" FROM "ai_target_status_lookups" WHERE "id" = 1`,
    )) as Array<{ retained_count: number | null }>;
    expect(rows[0].retained_count).toBeNull();
  });

  it('该列可写可查（写入侧按目标披露落值，0 与正数都存得住）', async () => {
    await migration.up(runner);
    await ds.query(`UPDATE "ai_target_status_lookups" SET "retained_count" = ? WHERE "id" = 1`, [0]);
    let rows = (await ds.query(
      `SELECT "retained_count" FROM "ai_target_status_lookups" WHERE "id" = 1`,
    )) as Array<{ retained_count: number }>;
    expect(rows[0].retained_count).toBe(0);

    await ds.query(`UPDATE "ai_target_status_lookups" SET "retained_count" = ? WHERE "id" = 1`, [42]);
    rows = (await ds.query(
      `SELECT "retained_count" FROM "ai_target_status_lookups" WHERE "id" = 1`,
    )) as Array<{ retained_count: number }>;
    // 0 is a real answer ("nothing retained"), not "unknown" — the column must keep it.
    // 0 是一个真实答案（「什么都没保留」），不是「未知」—— 本列必须存得住它。
    expect(rows[0].retained_count).toBe(42);
  });

  it('down()：回落原形态且旧行保真', async () => {
    await migration.up(runner);
    await migration.down(runner);

    expect(await columns()).toEqual(COLUMNS_BEFORE);
    const rows = (await ds.query(
      `SELECT "id","conclusion","basis" FROM "ai_target_status_lookups" WHERE "id" = 1`,
    )) as Array<Record<string, unknown>>;
    expect(rows).toEqual([{ id: 1, conclusion: 'not_executed', basis: 'receipt' }]);
  });
});
