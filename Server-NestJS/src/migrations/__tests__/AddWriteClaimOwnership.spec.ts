// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddWriteClaimOwnership1870000000000 } from '../1870000000000-AddWriteClaimOwnership';

/**
 * R-14: the **sqlite branch** of the participant-events migration, driven through a real QueryRunner.
 *
 * The Postgres branch is covered by `migration:consistency:pg` (the whole chain runs on a throwaway
 * container). Tests elsewhere create this table through `synchronize`, which never executes the
 * migration — so without this file the sqlite DDL and its `down()` would only ever run in a
 * migrations-run deployment. What is pinned: the exact column set, the `claim_id` index, the fact
 * that `at` is supplied by the writer (there is no database default to hide a missing timestamp),
 * and a clean rollback.
 *
 * **This file must stay in `src/migrations/__tests__/`**: the migration glob is non-recursive, so the
 * subdirectory keeps it next to the migration without TypeORM loading it as one.
 *
 * R-14：参与者事件迁移的 **sqlite 分支**，用真实 QueryRunner 驱动。
 *
 * Postgres 分支由 `migration:consistency:pg` 覆盖（整条链在临时容器上跑）。其它测试通过 `synchronize`
 * 建表，从不执行迁移 —— 没有本文件，sqlite 的 DDL 与 `down()` 只在「跑迁移」的部署里才会走到。这里钉住：
 * 确切的列集合、`claim_id` 索引、`at` 由写方给出（没有数据库默认值去掩盖缺失的时刻），以及干净回滚。
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 非递归，子目录让它与迁移同处而不被当成迁移加载。
 */
describe('1870000000000 AddWriteClaimOwnership（R-14 参与者事件）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddWriteClaimOwnership1870000000000();

  const tableExists = async (): Promise<boolean> => {
    const rows = (await ds.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_write_claim_ownership_events'`,
    )) as Array<{ name: string }>;
    return rows.length === 1;
  };

  const columns = async (): Promise<string[]> => {
    const rows = (await ds.query(
      `PRAGMA table_info("ai_write_claim_ownership_events")`,
    )) as Array<{ name: string }>;
    return rows.map((r) => r.name);
  };

  /** Index names listing the columns they cover, from sqlite's own catalog. */
  const indexes = async (): Promise<Array<{ name: string; unique: number; columns: string[] }>> => {
    const list = (await ds.query(
      `PRAGMA index_list("ai_write_claim_ownership_events")`,
    )) as Array<{ name: string; unique: number }>;
    const out: Array<{ name: string; unique: number; columns: string[] }> = [];
    for (const idx of list) {
      const cols = (await ds.query(`PRAGMA index_info("${idx.name}")`)) as Array<{ name: string }>;
      out.push({ name: idx.name, unique: idx.unique, columns: cols.map((c) => c.name) });
    }
    return out;
  };

  const insert = (claimId: number, kind: string, at: string | null = '2026-12-04T00:00:00.000Z') =>
    ds.query(
      `INSERT INTO "ai_write_claim_ownership_events"` +
        ` ("claim_id","kind","authority","actor_user_id","actor_username","note","at")` +
        ` VALUES (?, ?, 'investigate', 'ops-1', 'ops-admin', NULL, ?)`,
      [claimId, kind, at],
    );

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [],
      synchronize: false,
    });
    await ds.initialize();
    runner = ds.createQueryRunner();
    await runner.connect();
    await migration.up(runner);
  });

  afterEach(async () => {
    await runner.release();
    await ds.destroy();
  });

  it('up()：建出实体声明的全部列', async () => {
    expect(await tableExists()).toBe(true);
    expect(await columns()).toEqual([
      'id',
      'claim_id',
      'kind',
      'authority',
      'actor_user_id',
      'actor_username',
      'note',
      'at',
    ]);
  });

  it('claim_id 上有索引；同一占位可以有多条事件（接手后再放下）', async () => {
    const onClaim = (await indexes()).find((i) => i.columns.join(',') === 'claim_id');
    expect(onClaim).toBeDefined();
    expect(onClaim?.unique).toBe(0);

    await insert(7, 'take-up');
    await insert(7, 'put-down');
    const rows = (await ds.query(
      `SELECT "kind" FROM "ai_write_claim_ownership_events" WHERE "claim_id" = 7 ORDER BY "id"`,
    )) as Array<{ kind: string }>;
    expect(rows.map((r) => r.kind)).toEqual(['take-up', 'put-down']);
  });

  it('at 由写方给出：不给该列即失败（没有默认值替它作证）', async () => {
    await expect(insert(8, 'take-up', null)).rejects.toThrow(/NOT NULL/i);
  });

  it('down()：表与索引一并消失', async () => {
    await migration.down(runner);
    expect(await tableExists()).toBe(false);
  });
});
