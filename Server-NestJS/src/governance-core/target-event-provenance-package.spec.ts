// SPDX-License-Identifier: Apache-2.0

import {
  ACCEPTED_VALUE,
  APPLIED_VALUE,
  REVERSED_VALUE,
  TARGET_EVENT_SOURCE,
  TARGET_EVENT_UNKNOWN_REASON,
  type TargetEventProvenanceReport,
} from './target-event-provenance';
import {
  PACKAGE_EVENT_REASON,
  deriveEvidenceRootEventProvenance,
  deriveReleaseEventProvenance,
  type PackageReading,
} from './target-event-provenance-package';

/**
 * R-12 (third slice): the **signed** evidence package sections already carry `conclusion` + `basis` +
 * `lookedUpBy`. This spec pins the derivation a consumer runs offline over those signed fields — the
 * package itself is not changed, so what is proven here is that *the signed bytes* decide the two
 * events, and that the one event the format cannot prove (`reversed`) says so in its own words.
 *
 * R-12（第三片）：**入签**的证据包段已经带 `conclusion` + `basis` + `lookedUpBy`。本用例钉死消费方
 * 离线对这几个入签字段所做的推导 —— 包本身不改，故这里证明的是**入签的那几个字节**决定两个事件，
 * 而格式证不了的 `reversed` 用自己的话说出来。
 */

const receipt = (id: number, conclusion = 'executed'): PackageReading => ({
  id,
  conclusion,
  basis: 'receipt',
});

const snapshot = (id: number, conclusion = 'executed'): PackageReading => ({
  id,
  conclusion,
  basis: 'current_state',
});

const summary = (report: TargetEventProvenanceReport) => ({
  accepted: [report.accepted.value, report.accepted.source, report.accepted.reason],
  applied: [report.applied.value, report.applied.source, report.applied.reason],
  reversed: [report.reversed.value, report.reversed.source, report.reversed.reason],
});

describe('R-12 证据根 /6 —— accepted / applied 由入签读数推出', () => {
  it('收据 + 快照各答一件：来源与证据行 id 都指回入签段', () => {
    const report = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [snapshot(22), receipt(21)],
      effectId: 7,
    });

    expect(report.accepted).toEqual({
      event: 'accepted',
      value: ACCEPTED_VALUE.ACCEPTED,
      source: TARGET_EVENT_SOURCE.TARGET_RECEIPT,
      evidence: { kind: 'lookup', id: 21 },
      reason: null,
    });
    expect(report.applied).toEqual({
      event: 'applied',
      value: APPLIED_VALUE.APPLIED,
      source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE,
      evidence: { kind: 'lookup', id: 22 },
      reason: null,
    });
  });

  it('只有收据时 applied 仍 unknown —— 收据证明不了效果现在还在', () => {
    const report = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [receipt(21)],
      effectId: 7,
    });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(report.applied.value).toBe(APPLIED_VALUE.UNKNOWN);
    expect(report.applied.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.applied.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  });

  it('只有快照时 accepted 仍 unknown —— 快照证明不了写被受理过', () => {
    const report = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [snapshot(22)],
      effectId: 7,
    });
    expect(report.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(report.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
  });

  it('段为 null（降级装配，无法确证）与段为空（问过、没记录）各说各的', () => {
    const cannotEstablish = deriveEvidenceRootEventProvenance({
      targetStatusReadings: null,
      effectId: 7,
    });
    expect(summary(cannotEstablish)).toEqual({
      accepted: [ACCEPTED_VALUE.UNKNOWN, TARGET_EVENT_SOURCE.NONE, PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED],
      applied: [APPLIED_VALUE.UNKNOWN, TARGET_EVENT_SOURCE.NONE, PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED],
      reversed: [REVERSED_VALUE.UNKNOWN, TARGET_EVENT_SOURCE.NONE, PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED],
    });

    const nothingRecorded = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [],
      effectId: 7,
    });
    expect(nothingRecorded.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
    expect(nothingRecorded.applied.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  });

  it('同种读数取最新一条（段内最近在前）', () => {
    const report = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [receipt(30, 'not_executed'), receipt(20, 'executed')],
      effectId: 7,
    });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.NOT_ACCEPTED);
    expect(report.accepted.evidence).toEqual({ kind: 'lookup', id: 30 });
  });

  it('认不出的种类/结论不被回显、也不冒充邻居', () => {
    const futureBasis = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [{ id: 40, conclusion: 'executed', basis: 'future-kind' }],
      effectId: 7,
    });
    expect(futureBasis.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(futureBasis.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);

    const oddConclusion = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [{ id: 41, conclusion: 'not_permitted', basis: 'receipt' }],
      effectId: 7,
    });
    expect(oddConclusion.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(oddConclusion.accepted.reason).toBe('receipt-unrecognized');
  });
});

describe('R-12 证据根 /6 —— reversed 今天的答案与格式不够的那句话', () => {
  it('/6 不携带撤销态 ⇒ reversed 如实 unknown，原因是「格式没带」而不是「我方没撤」', () => {
    const report = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [snapshot(22), receipt(21)],
      effectId: 7,
    });
    expect(report.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(report.reversed.source).toBe(TARGET_EVENT_SOURCE.NONE);
    expect(report.reversed.reason).toBe(PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
    expect(report.reversed.reason).not.toBe(TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  });

  it('若未来的包携带撤销态，同一推导直接给出 reversed（v1.25.0 提案的落点）', () => {
    const revoked = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [receipt(21)],
      effectId: 7,
      revokeStatus: 'revoked',
      targetSoftDeleted: true,
    });
    expect(revoked.reversed.value).toBe(REVERSED_VALUE.REVERSED);
    expect(revoked.reversed.source).toBe(TARGET_EVENT_SOURCE.OUR_REVOKE);
    expect(revoked.reversed.evidence).toEqual({ kind: 'effect', id: 7 });

    const restored = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [receipt(21)],
      effectId: 7,
      revokeStatus: 'revoked',
      targetSoftDeleted: false,
    });
    expect(restored.reversed.value).toBe(REVERSED_VALUE.REVERSAL_UNDONE);

    // 撤销态在场且为 null 是「我方没撤」，与「格式没带」是两句话。
    const notRevoked = deriveEvidenceRootEventProvenance({
      targetStatusReadings: [receipt(21)],
      effectId: 7,
      revokeStatus: null,
    });
    expect(notRevoked.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(notRevoked.reversed.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  });
});

describe('v1.25.0 /7 · /8 —— 同一组向量在 TS 侧复述（与 scripts/lib/event-provenance.test.mjs 共用字面量）', () => {
  // Same literal as the JS vector table; the two implementations are pinned by it.
  // 与 JS 向量表同一份字面量；两份实现由它钉住。
  const pkg = {
    format: 'keelbase-audit-evidence/7',
    action: { effectId: 7 },
    targetStatusReadings: [snapshot(22), receipt(21)],
    revokeState: { revokeStatus: 'revoked' as const, targetSoftDeleted: false, observedAt: '2026-12-05T02:00:00.000Z' },
  };
  const ofPackage = (p: {
    targetStatusReadings: PackageReading[];
    action: { effectId: number };
    revokeState?: { revokeStatus: 'revoked' | null; targetSoftDeleted: boolean | null };
  }) =>
    deriveEvidenceRootEventProvenance({
      targetStatusReadings: p.targetStatusReadings,
      effectId: p.action.effectId,
      revokeStatus: p.revokeState?.revokeStatus,
      targetSoftDeleted: p.revokeState?.targetSoftDeleted,
    });

  it('/7 撤销态读自入签段；目标已恢复 ⇒ reversal_undone', () => {
    const report = ofPackage(pkg);
    expect(report.reversed.value).toBe(REVERSED_VALUE.REVERSAL_UNDONE);
    expect(report.reversed.evidence).toEqual({ kind: 'effect', id: 7 });
    const stillRevoked = ofPackage({
      ...pkg,
      revokeState: { ...pkg.revokeState, targetSoftDeleted: true },
    });
    expect(stillRevoked.reversed.value).toBe(REVERSED_VALUE.REVERSED);
    const noRevocation = ofPackage({
      ...pkg,
      revokeState: { ...pkg.revokeState, revokeStatus: null },
    });
    expect(noRevocation.reversed.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
    // The `/6` shape carries no revokeState — the honest «not carried» stays reachable.
    // `/6` 形状不携带撤销态 —— 诚实的「格式没带」仍然可达。
    expect(ofPackage({ ...pkg, revokeState: undefined }).reversed.reason).toBe(
      PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED,
    );
  });

  it('/8 释放条目：冻结陈述不改三元组', () => {
    const report = deriveReleaseEventProvenance({
      auditRowId: 9001,
      readings: [snapshot(22), receipt(21)],
    });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(report.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(report.reversed.reason).toBe(PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
  });
});

describe('R-12 证据包 /5 —— 每条释放决定的审计拷贝读数同样可推 accepted / applied', () => {
  it('按 auditRowId 连回，读数取审计行自己拷下的那几条', () => {
    const report = deriveReleaseEventProvenance({
      auditRowId: 99,
      readings: [snapshot(22), receipt(21)],
    });
    expect(report.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(report.accepted.evidence).toEqual({ kind: 'lookup', id: 21 });
    expect(report.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(report.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(report.reversed.reason).toBe(PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
  });

  it('条目说 readings: null（列存在但读不出）⇒ 与「问过、没记录」区分', () => {
    const report = deriveReleaseEventProvenance({ auditRowId: 99, readings: null });
    expect(report.accepted.reason).toBe(PACKAGE_EVENT_REASON.READINGS_UNREADABLE);
    expect(report.applied.reason).toBe(PACKAGE_EVENT_REASON.READINGS_UNREADABLE);
  });

  it('条目读了但一条拷贝都没有（[]）⇒ 按「没有该种读数」说', () => {
    const report = deriveReleaseEventProvenance({ auditRowId: 99, readings: [] });
    expect(report.accepted.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
    expect(report.applied.reason).toBe(TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  });
});
