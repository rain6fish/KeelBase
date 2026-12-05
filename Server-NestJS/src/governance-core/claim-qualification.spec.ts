// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_CLAIM_RECONCILE_BACKOFF_MINUTES } from './claim-reconcile-schedule';
import type { ClaimReconcilePlan } from './claim-reconcile-schedule';
import { deriveClaimQualification } from './claim-qualification';
import type { ClaimQualificationReading } from './claim-qualification';

/**
 * R-13 / F-149: a hold's persistence carries its qualification.
 *
 * The reader's rule is the test: **unknown is not an indefinite hold, and duration is not an
 * authorisation to persist.** The cases below pin three things — the hold's "still open" names the
 * latest recorded continuation (with who asked and on what basis), that continuation stops standing
 * once its own re-ask interval has passed, and the escalation to a person says whether a fresh
 * qualification stood at the instant the decision bound was crossed.
 *
 * R-13 / F-149：持有的持续要带着它的资格。
 *
 * 读者的判据即测试：**未知不是无限期持有，持续时间不是继续存在的授权。** 下面的用例钉三件事 ——
 * 行的「仍在持有」点名最近一次记录在案的继续（谁问的、基于什么），该资格在它自己那档重问间隔过去后
 * 不再成立，以及「越过决策上限」的那一刻有没有一份新鲜的资格支撑着升级。
 */
describe('R-13 claim qualification', () => {
  const claimedAt = new Date('2026-12-01T00:00:00Z');
  // The default plan: +1h / +6h / +24h / +72h, at most four asks.
  // 默认计划：+1h / +6h / +24h / +72h，至多四次询问。
  const plan: ClaimReconcilePlan = {
    maxAttempts: 4,
    backoffMinutes: [...DEFAULT_CLAIM_RECONCILE_BACKOFF_MINUTES],
  };

  const reading = (over: Partial<ClaimQualificationReading> & { id: number; at: Date }): ClaimQualificationReading => ({
    conclusion: 'unknown',
    reason: 'timeout',
    basis: null,
    lookedUpBy: 'system:sweep',
    ...over,
  });

  const derive = (readings: ClaimQualificationReading[], now: Date, escalationAt: Date | null = null) =>
    deriveClaimQualification({ claimedAt, plan, readings, escalationAt, now });

  it('没有读数 ⇒ 没有任何资格：latest 为空，升级时不点名任何依据', () => {
    const q = derive([], new Date('2026-12-02T00:00:00Z'), new Date('2026-12-02T00:00:00Z'));

    expect(q.latest).toBeNull();
    expect(q.fresh).toBe(false);
    expect(q.freshUntil).toBeNull();
    expect(q.escalation.at).toBe('2026-12-02T00:00:00.000Z');
    expect(q.escalation.restedOn).toBeNull();
  });

  it('自动重问得到 unknown ⇒ 一次资格事件，带询问人、次数与依据', () => {
    const q = derive(
      [reading({ id: 11, at: new Date('2026-12-01T01:00:00Z'), conclusion: 'unknown', reason: 'timeout', basis: null })],
      new Date('2026-12-01T02:00:00Z'),
    );

    expect(q.latest).toEqual({
      kind: 'reask-unknown',
      lookupId: 11,
      at: '2026-12-01T01:00:00.000Z',
      by: 'system:sweep',
      automatic: true,
      attempt: 1,
      conclusion: 'unknown',
      basis: 'unknown',
      reason: 'timeout',
    });
    // The interval the first ask buys is backoff[1] = 6h — the wait after it, not before it.
    // 第 1 次询问买到的间隔是 backoff[1] = 6h，不是 backoff[0] 的 1h。
    expect(q.freshUntil).toBe('2026-12-01T07:00:00.000Z');
    expect(q.fresh).toBe(true);
    expect(q.escalation.at).toBeNull();
    expect(q.escalation.restedOn).toBeNull();
  });

  it('人工重问得到 unknown ⇒ 同一种资格事件，automatic=false（裁决人照实记）', () => {
    const q = derive(
      [reading({ id: 12, at: new Date('2026-12-01T01:00:00Z'), lookedUpBy: 'admin-1' })],
      new Date('2026-12-01T02:00:00Z'),
    );

    expect(q.latest!.by).toBe('admin-1');
    expect(q.latest!.automatic).toBe(false);
  });

  it('弱读数（not_executed，R-9 不放行）也是继续持有的一次资格，种类自成一值', () => {
    const q = derive(
      [
        reading({
          id: 13,
          at: new Date('2026-12-01T01:00:00Z'),
          conclusion: 'not_executed',
          reason: null,
          basis: 'current_state',
        }),
      ],
      new Date('2026-12-01T02:00:00Z'),
    );

    expect(q.latest!.kind).toBe('weak-reading');
    expect(q.latest!.conclusion).toBe('not_executed');
    expect(q.latest!.basis).toBe('current_state');
  });

  it('executed 不是继续持有的资格（账本该已收敛）；更早的 unknown 仍是最近一份资格', () => {
    const q = derive(
      [
        reading({ id: 21, at: new Date('2026-12-01T02:00:00Z'), conclusion: 'executed', reason: null, basis: 'current_state' }),
        reading({ id: 20, at: new Date('2026-12-01T01:00:00Z') }),
      ],
      new Date('2026-12-01T03:00:00Z'),
    );

    expect(q.latest!.lookupId).toBe(20);
    // The attempt index counts **every** reading of this attempt, the same number the sweep reads.
    // 次数按本次尝试的**全部**读数计（与清扫读的是同一个数），故它仍是第 1 次。
    expect(q.latest!.attempt).toBe(1);
    expect(q.freshUntil).toBe('2026-12-01T07:00:00.000Z');
  });

  it('重占位之前的读数不算这一次尝试的资格（同键重试会重置 claimedAt）', () => {
    const q = derive(
      [reading({ id: 30, at: new Date('2026-11-30T23:00:00Z') })],
      new Date('2026-12-01T02:00:00Z'),
    );

    expect(q.latest).toBeNull();
    expect(q.fresh).toBe(false);
  });

  it('资格过了它自己的重问间隔就不再成立 —— 持续本身不是授权', () => {
    const q = derive(
      [reading({ id: 31, at: new Date('2026-12-01T01:00:00Z') })],
      // The 6h interval has passed at this instant.
      // 6 小时后到期，此刻已 7 小时。
      new Date('2026-12-01T08:00:00Z'),
    );

    expect(q.freshUntil).toBe('2026-12-01T07:00:00.000Z');
    expect(q.fresh).toBe(false);
  });

  it('越过决策上限时点名那一刻撑着它的资格；已过期则如实说 fresh=false', () => {
    const escalationAt = new Date('2026-12-02T00:00:00Z');
    const q = derive(
      [reading({ id: 41, at: new Date('2026-12-01T01:00:00Z') })],
      new Date('2026-12-02T01:00:00Z'),
      escalationAt,
    );

    expect(q.escalation.at).toBe('2026-12-02T00:00:00.000Z');
    expect(q.escalation.restedOn).toEqual({
      lookupId: 41,
      at: '2026-12-01T01:00:00.000Z',
      fresh: false,
    });
  });

  it('越过决策上限前刚好问过 ⇒ 升级由一份新鲜资格支撑', () => {
    const escalationAt = new Date('2026-12-02T00:00:00Z');
    const q = derive(
      [reading({ id: 42, at: new Date('2026-12-01T23:00:00Z') })],
      new Date('2026-12-02T00:30:00Z'),
      escalationAt,
    );

    expect(q.escalation.restedOn).toEqual({
      lookupId: 42,
      at: '2026-12-01T23:00:00.000Z',
      fresh: true,
    });
  });

  it('资格是在升级之后才取得的 ⇒ 升级那一刻没有资格（restedOn 为 null）', () => {
    const escalationAt = new Date('2026-12-02T00:00:00Z');
    const q = derive(
      [reading({ id: 43, at: new Date('2026-12-02T01:00:00Z') })],
      new Date('2026-12-02T02:00:00Z'),
      escalationAt,
    );

    expect(q.latest!.lookupId).toBe(43);
    expect(q.escalation.restedOn).toBeNull();
  });

  it('次数与到期时刻按本次尝试的全部读数计：第 3 次询问的间隔是 72h', () => {
    const q = derive(
      [
        reading({ id: 53, at: new Date('2026-12-01T03:00:00Z') }),
        reading({ id: 52, at: new Date('2026-12-01T02:00:00Z'), conclusion: 'executed', reason: null, basis: 'receipt' }),
        reading({ id: 51, at: new Date('2026-12-01T01:00:00Z') }),
      ],
      new Date('2026-12-01T04:00:00Z'),
    );

    expect(q.latest!.lookupId).toBe(53);
    expect(q.latest!.attempt).toBe(3);
    expect(q.freshUntil).toBe('2026-12-04T03:00:00.000Z');
  });

  it('预算用尽后，最后一次资格按最后一档间隔计到期（同一把尺子，不造无限期）', () => {
    const q = derive(
      [
        reading({ id: 64, at: new Date('2026-12-01T04:00:00Z') }),
        reading({ id: 63, at: new Date('2026-12-01T03:00:00Z') }),
        reading({ id: 62, at: new Date('2026-12-01T02:00:00Z') }),
        reading({ id: 61, at: new Date('2026-12-01T01:00:00Z') }),
      ],
      new Date('2026-12-01T05:00:00Z'),
    );

    expect(q.latest!.attempt).toBe(4);
    // backoff[4] does not exist ⇒ the last declared interval, 72h.
    // backoff[4] 不存在 ⇒ 取最后一档 72h。
    expect(q.freshUntil).toBe('2026-12-04T04:00:00.000Z');
    expect(q.fresh).toBe(true);
  });

  it('claimedAt 读不出来 ⇒ 不给任何资格，也不造时刻', () => {
    const q = deriveClaimQualification({
      claimedAt: new Date('not-a-date'),
      plan,
      readings: [reading({ id: 71, at: new Date('2026-12-01T01:00:00Z') })],
      escalationAt: new Date('2026-12-02T00:00:00Z'),
      now: new Date('2026-12-02T00:00:00Z'),
    });

    expect(q.latest).toBeNull();
    expect(q.fresh).toBe(false);
    expect(q.escalation.restedOn).toBeNull();
  });
});
