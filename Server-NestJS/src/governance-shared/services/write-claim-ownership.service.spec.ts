// SPDX-License-Identifier: Apache-2.0

import { DataSource } from 'typeorm';
import {
  AiWriteClaim,
  WRITE_CLAIM_DECISION_STATE,
  WRITE_CLAIM_STATUS,
} from '../entities/ai-write-claim.entity';
import {
  AiWriteClaimOwnership,
  WRITE_CLAIM_OWNERSHIP_KIND,
} from '../entities/ai-write-claim-ownership.entity';
import { WriteClaimOwnershipService } from './write-claim-ownership.service';
import { WriteClaimStore } from './write-claim.store';
import { buildKey } from './effect-shared';
import type { WriteToolContext } from './tool-effects.types';

/**
 * R-14 (F-150 / F-153 / F-154): the relation, its restriction and its participant are three facts,
 * each with its own transition.
 *
 * These cases pin the separation on the real database:
 *   - taking up or putting down **ownership** appends an event and moves nothing else;
 *   - a released hold keeps its restriction (the key stays occupied) whatever its ownership says;
 *   - what a take-up grants is **investigation**, never a redo — `claimWrite` still refuses afterwards.
 *
 * R-14（F-150 / F-153 / F-154）：关系、它的限制与它的参与者是三件事，各有自己的转移。
 *
 * 这些用例在真库上钉住三者的分离：
 *   - 接手 / 放下**归属**只追加事件，其它一律不动；
 *   - 已释放的占位无论归属怎么变，限制（键仍被占）不变；
 *   - 接手授予的是**调查权**，绝不是重做 —— 之后 `claimWrite` 仍然拒绝。
 */
describe('R-14 执行者退出后的关系归属', () => {
  let ds: DataSource;
  let service: WriteClaimOwnershipService;
  let seq = 0;

  const repo = () => ds.getRepository(AiWriteClaim);
  const ownership = () => ds.getRepository(AiWriteClaimOwnership);

  const ctx: WriteToolContext = {
    userId: '7',
    conversationId: 'conv-1',
    toolName: 'send_email',
    args: { to: 'a@example.com' },
  };

  const seed = async (over: Partial<AiWriteClaim> = {}): Promise<AiWriteClaim> => {
    seq += 1;
    return repo().save(
      repo().create({
        idempotencyKey: `k-${seq}`,
        operationKey: null,
        userId: '7',
        conversationId: 'conv-1',
        toolName: 'send_email',
        argsHash: '0123456789abcdef',
        status: WRITE_CLAIM_STATUS.CLAIMED,
        decisionState: WRITE_CLAIM_DECISION_STATE.OPEN,
        claimedAt: new Date(Date.now() - 90 * 60_000),
        attempts: 1,
        ...over,
      }),
    );
  };

  const load = (id: number) => repo().findOneByOrFail({ id });
  const eventsOf = (claimId: number) =>
    ownership().find({ where: { claimId }, order: { id: 'ASC' } });

  beforeEach(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [AiWriteClaim, AiWriteClaimOwnership],
      synchronize: true,
    });
    await ds.initialize();
    service = new WriteClaimOwnershipService(repo(), ownership());
  });

  afterEach(async () => {
    await ds.destroy();
  });

  it('接手只追加一条事件：关系（decisionState）与限制（status）一字不动', async () => {
    const claim = await seed();

    const res = await service.takeUp(
      claim.id,
      { userId: 'ops-1', username: 'ops-admin' },
      { note: '开始调查这次写' },
    );

    expect(res.outcome).toBe('taken_up');
    expect(res.eventId).toBeGreaterThan(0);
    expect(res.ownership).toMatchObject({
      held: true,
      ownerUserId: 'ops-1',
      ownerUsername: 'ops-admin',
      authority: 'investigate',
    });
    expect(typeof res.ownership?.since).toBe('string');

    const row = await load(claim.id);
    expect(row.status).toBe(WRITE_CLAIM_STATUS.CLAIMED);
    expect(row.decisionState).toBe(WRITE_CLAIM_DECISION_STATE.OPEN);

    const events = await eventsOf(claim.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP,
      authority: 'investigate',
      actorUserId: 'ops-1',
      actorUsername: 'ops-admin',
      note: '开始调查这次写',
    });
  });

  it('已经有人持有 ⇒ already_held：点名持有者，且不追加第二条接手事件', async () => {
    const claim = await seed();
    await service.takeUp(claim.id, { userId: 'ops-1', username: 'ops-admin' });

    const res = await service.takeUp(claim.id, { userId: 'ops-2', username: 'ops-two' });

    expect(res.outcome).toBe('already_held');
    expect(res.eventId).toBeNull();
    expect(res.ownership).toMatchObject({ held: true, ownerUserId: 'ops-1' });
    expect(await eventsOf(claim.id)).toHaveLength(1);
  });

  it('放下只追加一条事件：状态与处置不变，归属回到无人持有', async () => {
    const claim = await seed();
    await service.takeUp(claim.id, { userId: 'ops-1' });

    const res = await service.putDown(claim.id, { userId: 'ops-1', username: 'ops-admin' });

    expect(res.outcome).toBe('put_down');
    expect(res.ownership).toEqual({
      held: false,
      ownerUserId: null,
      ownerUsername: null,
      since: null,
      authority: null,
    });

    const row = await load(claim.id);
    expect(row.status).toBe(WRITE_CLAIM_STATUS.CLAIMED);
    expect(row.decisionState).toBe(WRITE_CLAIM_DECISION_STATE.OPEN);

    const events = (await eventsOf(claim.id)).map((e) => e.kind);
    expect(events).toEqual([
      WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP,
      WRITE_CLAIM_OWNERSHIP_KIND.PUT_DOWN,
    ]);
  });

  it('无人持有时放下 ⇒ not_held，不写事件', async () => {
    const claim = await seed();

    const res = await service.putDown(claim.id, { userId: 'ops-1' });

    expect(res.outcome).toBe('not_held');
    expect(res.eventId).toBeNull();
    expect(res.ownership?.held).toBe(false);
    expect(await eventsOf(claim.id)).toHaveLength(0);
  });

  it('关系已结（已落定 / 已释放）⇒ not_claimable：没有可接的调查', async () => {
    for (const status of [WRITE_CLAIM_STATUS.SETTLED, WRITE_CLAIM_STATUS.RELEASED]) {
      const claim = await seed({ status });

      const res = await service.takeUp(claim.id, { userId: 'ops-1' });

      expect(res.outcome).toBe('not_claimable');
      expect(res.eventId).toBeNull();
      expect(await eventsOf(claim.id)).toHaveLength(0);
    }
  });

  it('不存在的占位 ⇒ not_found，归属为 null（不是「无人持有」）', async () => {
    const res = await service.takeUp(999_999, { userId: 'ops-1' });

    expect(res.outcome).toBe('not_found');
    expect(res.ownership).toBeNull();
  });

  /**
   * Criterion 3: what a take-up grants is investigation. The redo right is not a thing ownership can
   * hand out — it is governed by the restriction, and the restriction has not moved.
   *
   * 验收 3：接手授予的是调查权。重做权不是归属能给的东西 —— 它由限制决定，而限制没有移动。
   */
  it('接手授予调查权、不授予重做权：之后同一次调用仍被 claimWrite 拒绝', async () => {
    const claim = await seed({ idempotencyKey: buildKey(ctx), conversationId: 'conv-1' });

    const taken = await service.takeUp(claim.id, { userId: 'ops-1' });
    expect(taken.ownership?.authority).toBe('investigate');

    const store = new WriteClaimStore({} as never, repo());
    const outcome = await store.claimWrite(ctx);

    expect(outcome.won).toBe(false);
    expect(outcome.status).toBe(WRITE_CLAIM_STATUS.CLAIMED);
  });

  /**
   * Criterion 1, from the other direction: ownership is not the restriction. Putting the relation
   * down leaves the key occupied — the same call is still refused.
   *
   * 验收 1 的另一面：归属不是限制。把关系放下之后，键仍被占住 —— 同一次调用依然被拒。
   */
  it('腾出归属不改限制：放下之后同一次调用仍被 claimWrite 拒绝', async () => {
    const claim = await seed({ idempotencyKey: buildKey(ctx), conversationId: 'conv-1' });
    await service.takeUp(claim.id, { userId: 'ops-1' });
    await service.putDown(claim.id, { userId: 'ops-1' });

    const store = new WriteClaimStore({} as never, repo());
    const outcome = await store.claimWrite(ctx);

    expect(outcome.won).toBe(false);
    expect(outcome.status).toBe(WRITE_CLAIM_STATUS.CLAIMED);
  });
});
