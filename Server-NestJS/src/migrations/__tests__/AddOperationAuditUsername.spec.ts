// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddOperationAuditUsername1874000000000 } from '../1874000000000-AddOperationAuditUsername';

/**
 * This file must stay in `src/migrations/__tests__/`: the migration globs are non-recursive, so a spec
 * beside the migrations would be loaded as one. It drives the migration class through a real
 * QueryRunner rather than restating the SQL.
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 非递归，放进 `migrations/` 会被 TypeORM
 * 当成迁移加载。用真实 QueryRunner 驱动迁移类，避免测试与迁移漂移。
 */
const TABLE = 'operation_audit_logs';

describe('1874000000000 AddOperationAuditUsername（R-21 操作者用户名快照）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddOperationAuditUsername1874000000000();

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
        "user_id" integer,
        "action" varchar(32) NOT NULL,
        "method" varchar(8) NOT NULL,
        "path" varchar(255) NOT NULL
      )`,
    );
    await ds.query(
      `INSERT INTO "${TABLE}" ("user_id","action","method","path") VALUES (7,'UPDATE','PATCH','/events/1')`,
    );
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('up(): adds the column and leaves existing rows at NULL', async () => {
    await migration.up(runner);
    expect(await columns()).toContain('username');
    const rows = (await ds.query(
      `SELECT "action","username" FROM "${TABLE}"`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toEqual({ action: 'UPDATE', username: null });
  });

  it('down(): drops only this column; rows and other columns stay', async () => {
    await migration.up(runner);
    await migration.down(runner);
    const cols = await columns();
    expect(cols).not.toContain('username');
    expect(cols).toEqual(expect.arrayContaining(['user_id', 'action', 'method', 'path']));
    const rows = (await ds.query(`SELECT "action" FROM "${TABLE}"`)) as Array<Record<string, unknown>>;
    expect(rows[0].action).toBe('UPDATE');
  });
});
