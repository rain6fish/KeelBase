// SPDX-License-Identifier: Apache-2.0

import { DataSource, QueryRunner } from 'typeorm';
import { AddInboundWriteAcceptances1862000000000 } from '../1862000000000-AddInboundWriteAcceptances';

/**
 * R-11: the **sqlite branch** of the acceptance-record migration, driven through a real QueryRunner.
 *
 * The Postgres branch is covered by `migration:consistency:pg` (the whole chain runs on a throwaway
 * container). Tests otherwise create this table through `synchronize`, which never executes the
 * migration — so without this file the sqlite DDL and its `down()` would only ever run in a
 * migrations-run deployment. What is pinned: the exact column set, the `(key, event)` uniqueness that
 * arbitrates concurrent retries, and a clean rollback.
 *
 * **This file must stay in `src/migrations/__tests__/`**: the migration glob is non-recursive, so the
 * subdirectory keeps it next to the migration without TypeORM loading it as one.
 *
 * R-11：受理记录迁移的 **sqlite 分支**，用真实 QueryRunner 驱动。
 *
 * Postgres 分支由 `migration:consistency:pg` 覆盖（整条链在临时容器上跑）。其它测试通过 `synchronize`
 * 建表，从不执行迁移 —— 没有本文件，sqlite 的 DDL 与 `down()` 只在「跑迁移」的部署里才会走到。这里钉住：
 * 确切的列集合、仲裁并发重试的 `(key, event)` 唯一性，以及干净回滚。
 *
 * **本文件必须留在 `src/migrations/__tests__/`**：迁移 glob 非递归，子目录让它与迁移同处而不被当成迁移加载。
 */
describe('1862000000000 AddInboundWriteAcceptances（R-11 入站受理记录）', () => {
  let ds: DataSource;
  let runner: QueryRunner;
  const migration = new AddInboundWriteAcceptances1862000000000();

  const tableExists = async (): Promise<boolean> => {
    const rows = (await ds.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inbound_write_acceptances'`,
    )) as Array<{ name: string }>;
    return rows.length === 1;
  };

  const columns = async (): Promise<string[]> => {
    const rows = (await ds.query(`PRAGMA table_info("inbound_write_acceptances")`)) as Array<{
      name: string;
    }>;
    return rows.map((r) => r.name);
  };

  /** Index names listing the columns they cover, from sqlite's own catalog. */
  const indexes = async (): Promise<Array<{ name: string; unique: number; columns: string[] }>> => {
    const list = (await ds.query(`PRAGMA index_list("inbound_write_acceptances")`)) as Array<{
      name: string;
      unique: number;
    }>;
    const out: Array<{ name: string; unique: number; columns: string[] }> = [];
    for (const idx of list) {
      const cols = (await ds.query(`PRAGMA index_info("${idx.name}")`)) as Array<{ name: string }>;
      out.push({ name: idx.name, unique: idx.unique, columns: cols.map((c) => c.name) });
    }
    return out;
  };

  const insert = (key: string, event: string) =>
    ds.query(
      `INSERT INTO "inbound_write_acceptances"` +
        ` ("idempotency_key","event","endpoint","actor_user_id","request_hash")` +
        ` VALUES (?, ?, 'POST /api/v1/todos', '7', 'hash')`,
      [key, event],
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
      'idempotency_key',
      'event',
      'endpoint',
      'actor_user_id',
      'request_hash',
      'result_type',
      'result_id',
      'response_json',
      'detail',
      'at',
    ]);
  });

  it('(key, event) 唯一：同一键可有一条 accepted，不能有第二条；另一个事件名可以', async () => {
    const unique = (await indexes()).find((i) => i.unique === 1);
    expect(unique?.columns).toEqual(['idempotency_key', 'event']);

    await insert('k1', 'accepted');
    await expect(insert('k1', 'accepted')).rejects.toThrow(/UNIQUE/i);
    // One accepted + one completed is exactly the normal history of a key.
    await insert('k1', 'completed');
    const rows = (await ds.query(
      `SELECT "event" FROM "inbound_write_acceptances" WHERE "idempotency_key" = 'k1' ORDER BY "id"`,
    )) as Array<{ event: string }>;
    expect(rows.map((r) => r.event)).toEqual(['accepted', 'completed']);
  });

  it('at 由数据库填值，不靠调用方', async () => {
    await insert('k2', 'accepted');
    const rows = (await ds.query(
      `SELECT "at" FROM "inbound_write_acceptances" WHERE "idempotency_key" = 'k2'`,
    )) as Array<{ at: string | null }>;
    expect(rows[0].at).not.toBeNull();
  });

  it('down()：表与索引一并消失', async () => {
    await migration.down(runner);
    expect(await tableExists()).toBe(false);
  });
});
