// SPDX-License-Identifier: Apache-2.0

import { DataSource } from 'typeorm';
import { OperationAuditLog } from './operation-audit-log.entity';
import { OperationAuditService } from './operation-audit.service';

/**
 * R-21 (F-164): a rename or a deletion must not rewrite history.
 *
 * The mocked specs pin the projection (`log.username` preferred over the join). This one runs the
 * real SQL on an in-memory database: the row is written through `log()`, then the user is renamed and
 * deleted, and both the stored column and the list read face are checked. The `users` table is created
 * as a plain table (no entity) because the read face joins it by name.
 *
 * R-21（F-164）：改名或删号不得改写历史。
 *
 * 打桩的用例钉住的是投影（`log.username` 优先于联查）。这一条在内存库上跑真实 SQL：经 `log()`
 * 写入行，然后改名、删号，同时核对落库列与列表读面。`users` 表以普通表建出（不挂实体），
 * 因为读面按表名联查。
 */
describe('OperationAudit R-21 username snapshot（真实 SQLite）', () => {
  let ds: DataSource;
  let service: OperationAuditService;

  const storedRow = async (): Promise<{ user_id: number | null; username: string | null }> =>
    (
      await ds.query(
        'SELECT user_id, username FROM operation_audit_logs ORDER BY id DESC LIMIT 1',
      )
    )[0];

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [OperationAuditLog],
      synchronize: true,
    });
    await ds.initialize();
    await ds.query('CREATE TABLE users (id integer PRIMARY KEY, username varchar(64))');
    await ds.query(`INSERT INTO users (id, username) VALUES (7, 'alice')`);
    service = new OperationAuditService(
      ds.getRepository(OperationAuditLog),
      { computeHash: () => 'h', verifyChain: () => ({ valid: true, checked: 0 }) } as any,
      ds,
    );
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('新行把操作者用户名写入快照列', async () => {
    await service.log({
      userId: 7,
      username: 'alice',
      action: 'CREATE',
      method: 'POST',
      path: '/events',
      statusCode: 201,
    });

    expect(await storedRow()).toEqual({ user_id: 7, username: 'alice' });
  });

  it('改名后：落库值不变，读面仍显示写入时的名字', async () => {
    await service.log({
      userId: 7,
      username: 'alice',
      action: 'CREATE',
      method: 'POST',
      path: '/events',
      statusCode: 201,
    });

    await ds.query(`UPDATE users SET username = 'bob' WHERE id = 7`);

    expect((await storedRow()).username).toBe('alice');
    const { items } = await service.getLogs(1, 20);
    expect(items[0].username).toBe('alice');
  });

  it('删号后：落库值不变，读面仍显示写入时的名字（联查为空也不改写）', async () => {
    await service.log({
      userId: 7,
      username: 'alice',
      action: 'CREATE',
      method: 'POST',
      path: '/events',
      statusCode: 201,
    });

    await ds.query(`DELETE FROM users WHERE id = 7`);

    expect((await storedRow()).username).toBe('alice');
    const { items } = await service.getLogs(1, 20);
    expect(items[0].username).toBe('alice');
  });

  it('旧行（快照为 NULL）仍回落到 users 联查', async () => {
    await ds.getRepository(OperationAuditLog).save({
      userId: 8,
      username: null,
      action: 'LOGIN',
      method: 'POST',
      path: '/auth/login',
    });
    await ds.query(`INSERT INTO users (id, username) VALUES (8, 'legacy-user')`);

    const { items } = await service.getLogs(1, 20);
    expect(items[0].username).toBe('legacy-user');
  });
});
