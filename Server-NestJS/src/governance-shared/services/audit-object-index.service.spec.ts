// SPDX-License-Identifier: Apache-2.0

import { AuditObjectIndexService } from './audit-object-index.service';

/**
 * The object index either resolves through the write claim or says it cannot. The second half is
 * the one worth pinning: an unavailable index that answers `[]` is indistinguishable from «no
 * match», and that false negative is exactly what the controller's 503 exists to prevent.
 *
 * 对象索引要么经写占位行解析出来，要么明说解析不了。值得钉的是后一半：不可用的索引若答 `[]`，就与
 * 「无匹配」无法区分 —— 而这个假阴性正是控制器那条 503 要挡住的东西。
 */
describe('AuditObjectIndexService', () => {
  it('reports itself unavailable when the process has no write-claim repository', async () => {
    const service = new AuditObjectIndexService(undefined, { find: jest.fn() } as never);
    expect(service.available).toBe(false);
    expect(await service.auditRowIdsFor('crm_customer', 9005)).toEqual([]);
  });

  it('walks effect → claim → audit row, de-duplicated', async () => {
    const claimsRepo = {
      find: jest.fn().mockResolvedValue([
        { auditRowId: 11, effectId: 3 },
        { auditRowId: 11, effectId: 4 },
        { auditRowId: null, effectId: 5 },
      ]),
    };
    const effectsRepo = {
      find: jest.fn().mockResolvedValue([{ id: 3 }, { id: 4 }, { id: 5 }]),
    };
    const service = new AuditObjectIndexService(claimsRepo as never, effectsRepo as never);

    expect(service.available).toBe(true);
    expect(await service.auditRowIdsFor('crm_customer', 9005)).toEqual([11]);
    expect(effectsRepo.find).toHaveBeenCalledWith({
      where: { resultType: 'crm_customer', resultId: 9005 },
    });
  });

  it('an object with no side-effect row is a real empty answer, not an unavailable index', async () => {
    const claimsRepo = { find: jest.fn() };
    const effectsRepo = { find: jest.fn().mockResolvedValue([]) };
    const service = new AuditObjectIndexService(claimsRepo as never, effectsRepo as never);

    expect(service.available).toBe(true);
    expect(await service.auditRowIdsFor('crm_customer', 9999)).toEqual([]);
    // No effects ⇒ there is nothing a claim could link; the second query must not run.
    // 没有副作用 ⇒ 占位行无可链接，第二条查询不该发出。
    expect(claimsRepo.find).not.toHaveBeenCalled();
  });

  it('chunks a large effect set without truncating it, and returns the same id set as one unbounded read', async () => {
    // 1201 effects span three 500-id chunks at the current chunk size.
    const effects = Array.from({ length: 1201 }, (_, index) => ({ id: index + 1 }));
    // The reference the unchunked query would have produced: a plain effect → claim join over all
    // effects. Effect ids 1 and 601 sit in different chunks yet share one audit row, so the
    // comparison also pins de-duplication across chunk boundaries.
    //
    // 不分块时那条查询会得到的结果：对所有副作用做一次 effect → claim 连接。effect id 1 与 601 落在
    // 不同的块里却共用同一条审计行，故这个比对同时钉住跨块去重。
    const auditRowIdFor = (effectId: number) => (effectId === 1 || effectId === 601 ? 4242 : effectId + 10000);
    const expected = new Set(effects.map((effect) => auditRowIdFor(effect.id)));

    const requestedChunks: number[][] = [];
    const claimsRepo = {
      find: jest.fn(async ({ where }: { where: { effectId: { value: number[] } } }) => {
        const chunk = where.effectId.value;
        requestedChunks.push(chunk);
        return chunk.map((effectId) => ({ auditRowId: auditRowIdFor(effectId), effectId }));
      }),
    };
    const effectsRepo = { find: jest.fn().mockResolvedValue(effects) };
    const service = new AuditObjectIndexService(claimsRepo as never, effectsRepo as never);

    const actual = await service.auditRowIdsFor('crm_customer', 9005);

    expect([...actual].sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
    // No row is dropped and none is asked for twice: the chunks concatenate back to the whole set.
    // 不漏行、也不重复索取：各块拼回去就是整个集合。
    expect(requestedChunks.flat()).toEqual(effects.map((effect) => effect.id));
    expect(requestedChunks.length).toBeGreaterThan(1);
    for (const chunk of requestedChunks) expect(chunk.length).toBeLessThanOrEqual(500);
    // The audit row shared by two chunks is returned once.
    // 被两块共用的审计行只返回一次。
    expect(actual.filter((id) => id === 4242)).toHaveLength(1);
  });
});
