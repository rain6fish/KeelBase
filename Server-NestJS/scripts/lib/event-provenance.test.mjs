// SPDX-License-Identifier: Apache-2.0
/**
 * R-12 离线推导的向量表 —— 与 `src/governance-core/target-event-provenance-package.spec.ts` 同一组
 * 期望值。两份实现（应用内 TS、离线 JS）各自独立，靠这张表钉住；任一份漂了，这里或那边就红。
 *
 * 跑法：node --test Server-NestJS/scripts/lib/event-provenance.test.mjs
 *
 * The vector table for the R-12 offline derivation — the same expectations as the TS spec in src. The
 * two implementations are independent on purpose and pinned by this table; a drift on either side
 * turns one of them red.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTED_VALUE,
  APPLIED_VALUE,
  PACKAGE_EVENT_REASON,
  REVERSED_VALUE,
  TARGET_EVENT_SOURCE,
  TARGET_EVENT_UNKNOWN_REASON,
  deriveEvidenceRootEvents,
  deriveFromSources,
  deriveReleaseEntryEvents,
} from './event-provenance.mjs';

const receipt = (id, conclusion = 'executed') => ({ id, conclusion, basis: 'receipt' });
const snapshot = (id, conclusion = 'executed') => ({ id, conclusion, basis: 'current_state' });
const root = (targetStatusReadings, extra = {}) =>
  deriveEvidenceRootEvents({ targetStatusReadings, action: { effectId: 7 }, ...extra });

test('收据 + 快照各答一件，来源与证据行 id 指回入签段', () => {
  const triple = root([snapshot(22), receipt(21)]);
  assert.deepEqual(triple.accepted, {
    value: ACCEPTED_VALUE.ACCEPTED,
    source: TARGET_EVENT_SOURCE.TARGET_RECEIPT,
    evidence: { kind: 'lookup', id: 21 },
    reason: null,
  });
  assert.deepEqual(triple.applied, {
    value: APPLIED_VALUE.APPLIED,
    source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE,
    evidence: { kind: 'lookup', id: 22 },
    reason: null,
  });
  assert.equal(triple.reversed.value, REVERSED_VALUE.UNKNOWN);
  assert.equal(triple.reversed.reason, PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
});

test('只有收据时 applied 仍 unknown；只有快照时 accepted 仍 unknown', () => {
  const onlyReceipt = root([receipt(21)]);
  assert.equal(onlyReceipt.accepted.value, ACCEPTED_VALUE.ACCEPTED);
  assert.equal(onlyReceipt.applied.value, APPLIED_VALUE.UNKNOWN);
  assert.equal(onlyReceipt.applied.reason, TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);

  const onlySnapshot = root([snapshot(22)]);
  assert.equal(onlySnapshot.applied.value, APPLIED_VALUE.APPLIED);
  assert.equal(onlySnapshot.accepted.value, ACCEPTED_VALUE.UNKNOWN);
  assert.equal(onlySnapshot.accepted.reason, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
});

test('段为 null（无法确证）与段为空（问过、没记录）各说各的', () => {
  const cannotEstablish = root(null);
  assert.equal(cannotEstablish.accepted.reason, PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED);
  assert.equal(cannotEstablish.applied.reason, PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED);

  const nothingRecorded = root([]);
  assert.equal(nothingRecorded.accepted.reason, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
  assert.equal(nothingRecorded.applied.reason, TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
});

test('同种读数取最新一条（段内最近在前）', () => {
  const triple = root([receipt(30, 'not_executed'), receipt(20, 'executed')]);
  assert.equal(triple.accepted.value, ACCEPTED_VALUE.NOT_ACCEPTED);
  assert.deepEqual(triple.accepted.evidence, { kind: 'lookup', id: 30 });
});

test('认不出的种类/结论不被回显', () => {
  const futureBasis = root([{ id: 40, conclusion: 'executed', basis: 'future-kind' }]);
  assert.equal(futureBasis.accepted.reason, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);

  const oddConclusion = root([{ id: 41, conclusion: 'not_permitted', basis: 'receipt' }]);
  assert.equal(oddConclusion.accepted.value, ACCEPTED_VALUE.UNKNOWN);
  assert.equal(oddConclusion.accepted.reason, 'receipt-unrecognized');
});

test('未来携带撤销态的包：reversed 与活动读面同口径', () => {
  // The JS entry point only reads the package shape; the future format's revoke state reaches the
  // shared source-level rule through the same function the TS side uses.
  // JS 入口只读包形状；未来格式的撤销态经与 TS 侧同一个来源级规则进入推导。
  const revoked = deriveFromSources({
    readings: [receipt(21)],
    revokeStatus: 'revoked',
    targetSoftDeleted: true,
    effectId: 7,
  });
  assert.equal(revoked.reversed.value, REVERSED_VALUE.REVERSED);
  assert.deepEqual(revoked.reversed.evidence, { kind: 'effect', id: 7 });

  const restored = deriveFromSources({
    readings: [receipt(21)],
    revokeStatus: 'revoked',
    targetSoftDeleted: false,
    effectId: 7,
  });
  assert.equal(restored.reversed.value, REVERSED_VALUE.REVERSAL_UNDONE);

  const notRevoked = deriveFromSources({ readings: [receipt(21)], revokeStatus: null });
  assert.equal(notRevoked.reversed.reason, TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
});

test('/7 证据根：撤销态读自入签段，与 /6 的「格式没带」区分', () => {
  // Same literal as the TS spec's `/7` vector, so a drift on either side turns one of them red.
  // 与 TS spec 的 `/7` 向量同一份字面量 —— 任一侧漂移都会让另一侧红。
  const pkg = {
    format: 'keelbase-audit-evidence/7',
    action: { effectId: 7 },
    targetStatusReadings: [snapshot(22), receipt(21)],
    revokeState: { revokeStatus: 'revoked', targetSoftDeleted: false, observedAt: '2026-12-05T02:00:00.000Z' },
  };
  const triple = deriveEvidenceRootEvents(pkg);
  // revoked + target restored ⇒ reversal undone; the flipped state below must answer differently.
  // revoked + 目标已恢复 ⇒ 撤销被回滚；下面翻转后的状态必须给出不同答案。
  assert.equal(triple.reversed.value, REVERSED_VALUE.REVERSAL_UNDONE);
  assert.deepEqual(triple.reversed.evidence, { kind: 'effect', id: 7 });
  assert.equal(
    deriveEvidenceRootEvents({ ...pkg, revokeState: { ...pkg.revokeState, targetSoftDeleted: true } }).reversed.value,
    REVERSED_VALUE.REVERSED,
  );
  // carried `null` = 「我方没撤」，与「这个格式不说」是两句话。
  assert.equal(
    deriveEvidenceRootEvents({ ...pkg, revokeState: { ...pkg.revokeState, revokeStatus: null } }).reversed.reason,
    TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US,
  );
  // The same shape as /6 (no revokeState) keeps the honest «not carried».
  assert.equal(
    deriveEvidenceRootEvents({ ...pkg, format: 'keelbase-audit-evidence/6', revokeState: undefined }).reversed.reason,
    PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED,
  );
});

test('/8 释放条目：冻结陈述不改三元组，观测字段仍决定 accepted / applied', () => {
  const entry = {
    auditRowId: 9001,
    readings: [snapshot(22), receipt(21)],
    // R-15 statement: signed, but it does not change what the observed fields already prove.
    // R-15 陈述：入签，但不会改变观测字段本已证明的东西。
    warrant: { uses: { settle: { use: 'settle', supported: false, reason: 'conclusion-not-executed', dedupState: null } } },
    applicability: { purpose: 'resolve-outcome' },
    resolvedAt: '2026-11-01T10:00:05.000Z',
  };
  const triple = deriveReleaseEntryEvents(entry);
  assert.equal(triple.accepted.value, ACCEPTED_VALUE.ACCEPTED);
  assert.equal(triple.applied.value, APPLIED_VALUE.APPLIED);
  assert.equal(triple.reversed.reason, PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
  // `/8` keeps the `/5` item rule: `readings: null` still means «unreadable», not «nothing».
  assert.equal(
    deriveReleaseEntryEvents({ ...entry, readings: null }).accepted.reason,
    PACKAGE_EVENT_REASON.READINGS_UNREADABLE,
  );
});

test('/5 释放条目：readings 为 null（读不出）与 []（没拷贝）各说各的', () => {
  const unreadable = deriveReleaseEntryEvents({ auditRowId: 99, readings: null });
  assert.equal(unreadable.accepted.reason, PACKAGE_EVENT_REASON.READINGS_UNREADABLE);
  assert.equal(unreadable.applied.reason, PACKAGE_EVENT_REASON.READINGS_UNREADABLE);

  const empty = deriveReleaseEntryEvents({ auditRowId: 99, readings: [] });
  assert.equal(empty.accepted.reason, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);

  const copied = deriveReleaseEntryEvents({ auditRowId: 99, readings: [snapshot(22), receipt(21)] });
  assert.equal(copied.accepted.value, ACCEPTED_VALUE.ACCEPTED);
  assert.equal(copied.applied.value, APPLIED_VALUE.APPLIED);
  assert.equal(copied.reversed.reason, PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
});
