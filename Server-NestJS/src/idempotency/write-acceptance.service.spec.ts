// SPDX-License-Identifier: Apache-2.0

import { WriteAcceptanceService, acceptanceState } from './write-acceptance.service';

describe('R-11 受理记录：状态推导与追加语义', () => {
  const context = {
    endpoint: 'POST /api/v1/todos',
    actorUserId: '7',
    requestHash: 'a'.repeat(64),
  };

  it('四态：无行 ⇒ not_accepted；只有 accepted ⇒ pending；有 completed ⇒ executed；有 failed ⇒ failed', () => {
    expect(acceptanceState([])).toBe('not_accepted');
    expect(acceptanceState([{ event: 'accepted' }])).toBe('pending');
    expect(acceptanceState([{ event: 'accepted' }, { event: 'completed' }])).toBe('executed');
    expect(acceptanceState([{ event: 'accepted' }, { event: 'failed' }])).toBe('failed');
  });

  /**
   * The arbitration is the unique index, so `claim` must read a duplicate as "someone else owns the key"
   * and nothing else as that. A database failure that read as `false` would silently swallow a write.
   *
   * 仲裁点是唯一索引，故 `claim` 必须只把重复读成「键在别人手里」，别的一律不这么读。把数据库故障读成
   * `false` 会悄悄吞掉一次写。
   */
  it('claim：首次插入成功 ⇒ true；唯一冲突 ⇒ false；其它错误 ⇒ 原样抛出', async () => {
    const insert = jest.fn();
    const repo = { insert } as never;

    insert.mockResolvedValueOnce({});
    await expect(new WriteAcceptanceService(repo).claim('k', context)).resolves.toBe(true);

    insert.mockRejectedValueOnce(new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed'));
    await expect(new WriteAcceptanceService(repo).claim('k', context)).resolves.toBe(false);

    insert.mockRejectedValueOnce(new Error('database is locked'));
    await expect(new WriteAcceptanceService(repo).claim('k', context)).rejects.toThrow('database is locked');
  });

  it('complete / fail 追加带结局的事件；重复的记账不失败', async () => {
    const insert = jest.fn().mockResolvedValue({});
    const service = new WriteAcceptanceService({ insert } as never);

    await service.complete('k', context, { resultType: 'todo', resultId: '9', responseJson: '{"id":9}' });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'k',
        event: 'completed',
        resultType: 'todo',
        resultId: '9',
        responseJson: '{"id":9}',
      }),
    );

    await service.fail('k', context, 'boom');
    expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ event: 'failed', detail: 'boom' }));

    insert.mockRejectedValueOnce(new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed'));
    await expect(service.fail('k', context, 'boom')).resolves.toBeUndefined();
  });

  it('read 按发生顺序返回并给出状态', async () => {
    const events = [
      { id: 1, event: 'accepted' },
      { id: 2, event: 'completed' },
    ];
    const find = jest.fn().mockResolvedValue(events);
    const record = await new WriteAcceptanceService({ find } as never).read('k');
    expect(find).toHaveBeenCalledWith({
      where: { idempotencyKey: 'k' },
      order: { id: 'ASC' },
    });
    expect(record.state).toBe('executed');
    expect(record.events).toBe(events);
  });
});
