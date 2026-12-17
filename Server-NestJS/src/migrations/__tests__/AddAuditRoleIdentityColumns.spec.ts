// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddAuditRoleIdentityColumns1872000000000 } from '../1872000000000-AddAuditRoleIdentityColumns';

/**
 * This file must stay in `src/migrations/__tests__/`: the migration globs are non-recursive, so a spec
 * beside the migrations would be loaded as one. It drives the migration class through a real
 * QueryRunner rather than restating the SQL.
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 非递归，放进 `migrations/` 会被 TypeORM
 * 当成迁移加载。用真实 QueryRunner 驱动迁移类，避免测试与迁移漂移。
 */
const TABLE = 'ai_audit_logs';

describe('1872000000000 AddAuditRoleIdentityColumns（R-16 2b 执行方身份与归属）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddAuditRoleIdentityColumns1872000000000();

  const columns = async (): Promise<string[]> => {
    const rows = (await ds.query(`PRAGMA table_info("${TABLE}")`)) as Array<{ name: string }>;
    return rows.map((r) => r.name);
  };

  beforeEach(async () => {
    ds = new DataSource({ type: 'better-sqlite3', database: ':memory:', entities: [], synchronize: false });
    await ds.initialize();
    runner = ds.createQueryRunner();
    await runner.connect();
    // The table as it exists after slice 1: the three columns this migration builds on.
    await ds.query(
      `CREATE TABLE "${TABLE}" (
        "id" integer PRIMARY KEY AUTOINCREMENT,
        "user_id" varchar NOT NULL,
        "action" varchar(32) NOT NULL,
        "trigger_user_id" varchar(64),
        "approver_user_id" varchar(64),
        "executor_kind" varchar(16)
      )`,
    );
    await ds.query(
      `INSERT INTO "${TABLE}" ("user_id","action","trigger_user_id") VALUES ('7','tool_call','7')`,
    );
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('up(): adds both columns and leaves the existing rows untouched', async () => {
    await migration.up(runner);
    const cols = await columns();
    expect(cols).toContain('executor_agent_id');
    expect(cols).toContain('owner_user_id');
    const rows = (await ds.query(
      `SELECT "trigger_user_id","approver_user_id","executor_agent_id","owner_user_id" FROM "${TABLE}"`,
    )) as Array<Record<string, unknown>>;
    expect(rows[0]).toEqual({
      trigger_user_id: '7',
      approver_user_id: null,
      executor_agent_id: null,
      owner_user_id: null,
    });
  });

  it('down(): drops only these two columns; slice 1 columns and rows stay', async () => {
    await migration.up(runner);
    await migration.down(runner);
    const cols = await columns();
    expect(cols).not.toContain('executor_agent_id');
    expect(cols).not.toContain('owner_user_id');
    expect(cols).toEqual(
      expect.arrayContaining(['user_id', 'action', 'trigger_user_id', 'approver_user_id', 'executor_kind']),
    );
    const rows = (await ds.query(`SELECT "trigger_user_id" FROM "${TABLE}"`)) as Array<Record<string, unknown>>;
    expect(rows[0].trigger_user_id).toBe('7');
  });
});
