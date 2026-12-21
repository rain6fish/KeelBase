// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddAuditConfirmationToken1873000000000 } from '../1873000000000-AddAuditConfirmationToken';

/**
 * This file must stay in `src/migrations/__tests__/`: the migration globs are non-recursive, so a spec
 * beside the migrations would be loaded as one. It drives the migration class through a real
 * QueryRunner rather than restating the SQL.
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 非递归，放进 `migrations/` 会被 TypeORM
 * 当成迁移加载。用真实 QueryRunner 驱动迁移类，避免测试与迁移漂移。
 */
const TABLE = 'ai_audit_logs';

describe('1873000000000 AddAuditConfirmationToken（R-20 确认 token 连接键）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddAuditConfirmationToken1873000000000();

  const columns = async (): Promise<string[]> => {
    const rows = (await ds.query(`PRAGMA table_info("${TABLE}")`)) as Array<{ name: string }>;
    return rows.map((r) => r.name);
  };

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
    runner = ds.createQueryRunner();
    await runner.connect();
    await ds.query(
      `CREATE TABLE "${TABLE}" (
        "id" integer PRIMARY KEY AUTOINCREMENT,
        "user_id" varchar NOT NULL,
        "action" varchar(32) NOT NULL,
        "tool" varchar(64)
      )`,
    );
    await ds.query(
      `INSERT INTO "${TABLE}" ("user_id","action","tool") VALUES ('7','tool_call','create_event')`,
    );
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('up(): adds the column and leaves existing rows at NULL', async () => {
    await migration.up(runner);
    expect(await columns()).toContain('confirmation_token');
    const rows = (await ds.query(
      `SELECT "tool","confirmation_token" FROM "${TABLE}"`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toEqual({ tool: 'create_event', confirmation_token: null });
  });

  it('down(): drops only this column; rows and other columns stay', async () => {
    await migration.up(runner);
    await migration.down(runner);
    const cols = await columns();
    expect(cols).not.toContain('confirmation_token');
    expect(cols).toEqual(expect.arrayContaining(['user_id', 'action', 'tool']));
    const rows = (await ds.query(`SELECT "tool" FROM "${TABLE}"`)) as Array<Record<string, unknown>>;
    expect(rows[0].tool).toBe('create_event');
  });
});
