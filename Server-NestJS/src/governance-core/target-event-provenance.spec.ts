// SPDX-License-Identifier: Apache-2.0

import {
  ACCEPTED_VALUE,
  APPLIED_VALUE,
  REVERSED_VALUE,
  TARGET_EVENT,
  TARGET_EVENT_SOURCE,
  TARGET_EVENT_UNKNOWN_REASON,
  deriveTargetEventProvenance,
  eventAReleaseReliedOn,
  type TargetEventProvenanceInput,
  type TargetEventReading,
} from './target-event-provenance';

/**
 * R-12: acceptance, application and reversal are three events, each with its own source.
 *
 * Each block below names the acceptance criterion it proves, so a failure says which of the five was
 * lost rather than only which value was wrong.
 *
 * R-12：接收、生效、撤销是三个事件，各带自己的来源。
 *
 * 下面每一组都点明它证明的是五条验收判据中的哪一条，故一条失败能说出丢的是哪一条，而不只是哪个值错了。
 */

const receipt = (conclusion: TargetEventReading['conclusion'], id = 1): TargetEventReading => ({
  id,
  conclusion,
  basis: 'receipt',
});

const currentState = (
  conclusion: TargetEventReading['conclusion'],
  id = 2,
): TargetEventReading => ({ id, conclusion, basis: 'current_state' });

const derive = (input: Partial<TargetEventProvenanceInput>) =>
  deriveTargetEventProvenance({
    readings: [],
    revokeStatus: null,
    ...input,
  });

describe('R-12 AC1 — 接收 / 生效 / 撤销可分辨', () => {
  it('三条事件各是一条，缺省都是 unknown 而不是塌成一个值', () => {
    const report = derive({});
    expect(report.accepted.event).toBe(TARGET_EVENT.ACCEPTED);
    expect(report.applied.event).toBe(TARGET_EVENT.APPLIED);
    expect(report.reversed.event).toBe(TARGET_EVENT.REVERSED);
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(report.applied.value).toBe(APPLIED_VALUE.UNKNOWN);
    expect(report.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
  });

  it('「受理过、后来被撤销」与「受理过、仍然有效」不再同形', () => {
    // Accepted, then reversed: a receipt accepted it, our revoke undid it.
    // 受理过、后被撤销：收据受理了它，我方撤销撤了它。
    const reversed = derive({
      readings: [receipt('executed')],
      revokeStatus: 'revoked',
      targetSoftDeleted: true,
    });
    // Accepted, still in force: a receipt accepted it, a current-state reading still shows it, and we
    // never revoked. `reversed` stays `unknown` — the target may still have undone it on its own.
    // 受理过、仍有效：收据受理了它，当前状态读数仍显示它在，我方从未撤销。`reversed` 保持 `unknown`
    // —— 目标仍可能自己撤了它。
    const inForce = derive({
      readings: [currentState('executed'), receipt('executed')],
      revokeStatus: null,
    });

    expect(reversed.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(reversed.reversed.value).toBe(REVERSED_VALUE.REVERSED);

    expect(inForce.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(inForce.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(inForce.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);

    // The two readings now differ on `reversed` — the whole point of F-146.
    // 两份读数如今在 `reversed` 上不同 —— F-146 的全部要点。
    expect(reversed.reversed.value).not.toBe(inForce.reversed.value);
  });
});

describe('R-12 AC2 — 三个事件各带证明它的来源', () => {
  it('收据证明接受，来源是 target-receipt', () => {
    const report = derive({ readings: [receipt('executed', 11)] });
    expect(report.accepted.source).toBe(TARGET_EVENT_SOURCE.TARGET_RECEIPT);
    expect(report.accepted.evidence).toEqual({ kind: 'lookup', id: 11 });
  });

  it('当前状态快照证明生效，来源是 target-current-state', () => {
    const report = derive({ readings: [currentState('executed', 22)] });
    expect(report.applied.source).toBe(TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE);
    expect(report.applied.evidence).toEqual({ kind: 'lookup', id: 22 });
  });

  it('我方撤销证明撤销，来源是 our-revoke', () => {
    const report = derive({ revokeStatus: 'revoked', targetSoftDeleted: true, effectId: 33 });
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.OUR_REVOKE);
    expect(report.reversed.evidence).toEqual({ kind: 'effect', id: 33 });
  });

  it('没有被证明的事件来源是 none，并说明原因', () => {
    const report = derive({});
    expect(report.accepted.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
    expect(report.applied.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.applied.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.reversed.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  });
});

describe('R-12 AC3 — 释放决定写清依据哪一个事件', () => {
  it('收据读数 → 释放依据 accepted', () => {
    expect(eventAReleaseReliedOn('receipt')).toBe(TARGET_EVENT.ACCEPTED);
  });

  it('当前状态读数 → 释放依据 applied', () => {
    expect(eventAReleaseReliedOn('current_state')).toBe(TARGET_EVENT.APPLIED);
  });

  it('没有声明种类的读数 → 两个都证明不了，返回 null', () => {
    expect(eventAReleaseReliedOn(null)).toBeNull();
  });
});

describe('R-12 AC4 — 未经我方撤销保持 unknown，绝不推断', () => {
  it('没有撤销路径时 reversed 是 unknown，不是「未被撤销」', () => {
    const report = derive({ readings: [receipt('executed'), currentState('executed')] });
    expect(report.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.reversed.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  });

  it('我方撤销在途（compensating）读作「结局未知」，不是「未撤销」', () => {
    const report = derive({ revokeStatus: 'compensating', effectId: 7 });
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSAL_PENDING);
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.OUR_REVOKE);
  });

  it('补偿失败（revoke_failed）自成一值，不被读成未撤销', () => {
    const report = derive({ revokeStatus: 'revoke_failed', effectId: 8 });
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSAL_FAILED);
  });

  it('撤销后又恢复（回收站往返）自成一值', () => {
    const report = derive({ revokeStatus: 'revoked', targetSoftDeleted: false, effectId: 9 });
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSAL_UNDONE);
  });

  it('撤销且目标仍软删 → reversed', () => {
    const report = derive({ revokeStatus: 'revoked', targetSoftDeleted: true, effectId: 10 });
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSED);
  });
});

describe('R-12 AC5 — 目标收据与我方撤销各是一路来源，不合并', () => {
  it('收据不证明生效：只有收据时 accepted 有值、applied 仍是 unknown', () => {
    const report = derive({ readings: [receipt('executed')] });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(report.applied.value).toBe(APPLIED_VALUE.UNKNOWN);
    expect(report.applied.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  });

  it('当前状态快照不证明接收：只有快照时 applied 有值、accepted 仍是 unknown', () => {
    const report = derive({ readings: [currentState('executed')] });
    expect(report.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(report.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
  });

  it('我方撤销不影响 accepted / applied：它们只读目标读数', () => {
    const report = derive({
      readings: [receipt('executed'), currentState('executed')],
      revokeStatus: 'revoked',
      targetSoftDeleted: true,
      effectId: 12,
    });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(report.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSED);
  });

  it('目标读数不影响 reversed：没有我方撤销时，目标说了什么都不改变 reversed', () => {
    const report = derive({
      readings: [receipt('not_executed'), currentState('not_executed')],
      revokeStatus: null,
    });
    expect(report.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.NONE);
  });
});

describe('值的边界 —— 新值不被折叠成邻居', () => {
  it('收据说「从未受理」→ not_accepted；收据说 executed → accepted', () => {
    expect(derive({ readings: [receipt('not_executed')] }).accepted.value).toBe(
      ACCEPTED_VALUE.NOT_ACCEPTED,
    );
    expect(derive({ readings: [receipt('executed')] }).accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
  });

  it('收据自身 unknown → accepted unknown（收据在，但没有证明受理）', () => {
    const report = derive({ readings: [receipt('unknown', 5)] });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(report.accepted.evidence).toEqual({ kind: 'lookup', id: 5 });
    expect(report.accepted.reason).toBe('receipt-was-unknown');
  });

  it('当前状态说「不在」→ not_applied，并带「快照」前提（不是「从未跑过」）', () => {
    const report = derive({ readings: [currentState('not_executed')] });
    expect(report.applied.value).toBe(APPLIED_VALUE.NOT_APPLIED);
    expect(report.applied.reason).toBe('current-state-snapshot');
  });

  it('同种读数取最新一条（读数按最近在前）', () => {
    const report = derive({
      readings: [currentState('not_executed', 30), currentState('executed', 20)],
    });
    expect(report.applied.value).toBe(APPLIED_VALUE.NOT_APPLIED);
    expect(report.applied.evidence).toEqual({ kind: 'lookup', id: 30 });
  });
});
