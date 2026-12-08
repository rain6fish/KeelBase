// SPDX-License-Identifier: Apache-2.0
/**
 * R-12 offline derivation: accepted / applied / reversed from the **signed** package sections.
 *
 * Why a second implementation beside `src/governance-core/target-event-provenance*.ts`: this script's
 * whole point is that a third party can verify without KeelBase — it imports only Node built-ins and
 * implements the protocol algorithms **independently of the reference implementation** (the file
 * header's existing claim; canonical does the same). The two implementations are pinned to the same
 * vectors (`event-provenance.test.mjs` here and `target-event-provenance-package.spec.ts` in src), so a
 * drift on either side turns one of them red.
 *
 * R-12 离线事件推导：从**入签**的证据包段推出 accepted / applied / reversed。
 *
 * 为什么与 `src/governance-core/target-event-provenance*.ts` 各写一份：本脚本的门槛就是「第三方不装
 * KeelBase 也能验」，它只 import Node 内置、**独立实现协议算法，与参考实现无关**（同文件头的既有声明，
 * canonical 也是这么办的）。两份实现用**同一组向量**钉住（本目录的 `event-provenance.test.mjs` 与
 * `src/governance-core/target-event-provenance-package.spec.ts`），任一份漂了，向量就会有一处红。
 *
 * 输入只用包里**已入签**的字段：
 *   - `/6` 证据根：`targetStatusReadings`（`id` / `conclusion` / `basis`）；
 *   - `/7` 证据根：同上，另带 `revokeState`（`revokeStatus` / `targetSoftDeleted`）；
 *   - `/5` / `/8` 证据包：`releaseReadings[].readings`（同上）。
 * 各段都在签名 canonical 里，故「签名没破」⇒「这几个字节没被改」⇒「由它们推出的事件是可核查的」。
 *
 * `reversed`：`/1`–`/6` 都不携带撤销态（副作用段只有 `{id, toolName, before, after}`），故离线只能
 * 报 `unknown` + `revoke-status-not-carried` —— 绝不是 `no-revocation-by-us`，那会把格式的沉默说成
 * 我方撤销路径上的事实。`/7` 把撤销态放进入签段，同一份推导便从入签字节作答。
 */

export const ACCEPTED_VALUE = { ACCEPTED: 'accepted', NOT_ACCEPTED: 'not_accepted', UNKNOWN: 'unknown' };
export const APPLIED_VALUE = { APPLIED: 'applied', NOT_APPLIED: 'not_applied', UNKNOWN: 'unknown' };
export const REVERSED_VALUE = {
  REVERSED: 'reversed',
  REVERSAL_UNDONE: 'reversal_undone',
  REVERSAL_FAILED: 'reversal_failed',
  REVERSAL_PENDING: 'reversal_pending',
  UNKNOWN: 'unknown',
};

export const TARGET_EVENT_SOURCE = {
  TARGET_RECEIPT: 'target-receipt',
  TARGET_CURRENT_STATE: 'target-current-state',
  OUR_REVOKE: 'our-revoke',
  NONE: 'none',
};

export const TARGET_EVENT_UNKNOWN_REASON = {
  NO_RECEIPT: 'no-receipt-reading',
  NO_CURRENT_STATE: 'no-current-state-reading',
  NO_REVOCATION_BY_US: 'no-revocation-by-us',
};

export const PACKAGE_EVENT_REASON = {
  /** The section is `null` — the store was unavailable, so this package cannot establish the event. */
  READINGS_NOT_CARRIED: 'readings-not-carried',
  /** A release entry's `readings` is `null` — the column was present but unreadable. */
  READINGS_UNREADABLE: 'readings-unreadable',
  /** This format carries no revoke state, so `reversed` is not provable offline. */
  REVOKE_STATUS_NOT_CARRIED: 'revoke-status-not-carried',
};

/** A package basis word → the two declared kinds; anything else is "the target did not say" (`null`). */
function basisOf(raw) {
  return raw === 'current_state' || raw === 'receipt' ? raw : null;
}

/** Package readings (newest first) → the derivation's reading shape. */
export function toReadings(views) {
  return views.map((r) => ({ id: r.id ?? null, conclusion: r.conclusion, basis: basisOf(r.basis) }));
}

function newestOfKind(readings, kind) {
  return readings.find((r) => r.basis === kind);
}

function unknownEvent(value, reason, evidence = null) {
  return { value, source: TARGET_EVENT_SOURCE.NONE, evidence, reason };
}

function deriveAccepted(readings) {
  const receipt = newestOfKind(readings, 'receipt');
  if (!receipt) return unknownEvent(ACCEPTED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
  const evidence = { kind: 'lookup', id: receipt.id };
  if (receipt.conclusion === 'executed') {
    return { value: ACCEPTED_VALUE.ACCEPTED, source: TARGET_EVENT_SOURCE.TARGET_RECEIPT, evidence, reason: null };
  }
  if (receipt.conclusion === 'not_executed') {
    return { value: ACCEPTED_VALUE.NOT_ACCEPTED, source: TARGET_EVENT_SOURCE.TARGET_RECEIPT, evidence, reason: null };
  }
  return {
    value: ACCEPTED_VALUE.UNKNOWN,
    source: TARGET_EVENT_SOURCE.NONE,
    evidence,
    reason: receipt.conclusion === 'unknown' ? 'receipt-was-unknown' : 'receipt-unrecognized',
  };
}

function deriveApplied(readings) {
  const snapshot = newestOfKind(readings, 'current_state');
  if (!snapshot) return unknownEvent(APPLIED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  const evidence = { kind: 'lookup', id: snapshot.id };
  if (snapshot.conclusion === 'executed') {
    return { value: APPLIED_VALUE.APPLIED, source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE, evidence, reason: null };
  }
  if (snapshot.conclusion === 'not_executed') {
    return {
      value: APPLIED_VALUE.NOT_APPLIED,
      source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE,
      evidence,
      reason: 'current-state-snapshot',
    };
  }
  return {
    value: APPLIED_VALUE.UNKNOWN,
    source: TARGET_EVENT_SOURCE.NONE,
    evidence,
    reason: snapshot.conclusion === 'unknown' ? 'current-state-was-unknown' : 'current-state-unrecognized',
  };
}

function deriveReversed(revokeStatus, targetSoftDeleted, effectId) {
  if (revokeStatus === undefined) {
    return unknownEvent(REVERSED_VALUE.UNKNOWN, PACKAGE_EVENT_REASON.REVOKE_STATUS_NOT_CARRIED);
  }
  if (revokeStatus === null) {
    return unknownEvent(REVERSED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  }
  const evidence = { kind: 'effect', id: effectId ?? null };
  switch (revokeStatus) {
    case 'revoked':
      return {
        value: targetSoftDeleted === false ? REVERSED_VALUE.REVERSAL_UNDONE : REVERSED_VALUE.REVERSED,
        source: TARGET_EVENT_SOURCE.OUR_REVOKE,
        evidence,
        reason: null,
      };
    case 'revoke_failed':
      return { value: REVERSED_VALUE.REVERSAL_FAILED, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
    case 'compensating':
      return { value: REVERSED_VALUE.REVERSAL_PENDING, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
    default:
      return unknownEvent(REVERSED_VALUE.UNKNOWN, 'revoke-status-unrecognized');
  }
}

/**
 * Derive the triple from sources that may be absent. `readings: null` means "not carried" (cannot
 * establish); `revokeStatus: undefined` means "not carried by this format". Both get their own reason.
 */
export function deriveFromSources({ readings, readingsMissingReason, revokeStatus, targetSoftDeleted, effectId }) {
  const reason = readingsMissingReason ?? PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED;
  return {
    accepted: readings ? deriveAccepted(readings) : unknownEvent(ACCEPTED_VALUE.UNKNOWN, reason),
    applied: readings ? deriveApplied(readings) : unknownEvent(APPLIED_VALUE.UNKNOWN, reason),
    reversed: deriveReversed(revokeStatus, targetSoftDeleted, effectId),
  };
}

/**
 * The evidence root → the triple, from its signed sections. `/1`–`/6` carry no revoke state, so
 * `revokeStatus` stays `undefined` (its own «not carried» reason); `/7` carries `revokeState`, and it
 * is passed through verbatim — `null` there means «no revocation by us», which is a different answer
 * from «this format does not say».
 *
 * 证据根 → 事件三元组，读自其入签段。`/1`–`/6` 不携带撤销态，`revokeStatus` 保持 `undefined`（有自己
 * 的「格式没带」原因）；`/7` 携带 `revokeState`，原样传入 —— 那里的 `null` 表示「我方没有撤销过」，
 * 与「这个格式不说」是两个不同的答案。
 */
export function deriveEvidenceRootEvents(pkg) {
  const section = pkg?.targetStatusReadings;
  // `/7` is the only evidence-root shape whose signed canonical carries `revokeState`. Reading it
  // from `/6` would let a section appended after signing decide `reversed` while the signature still
  // verifies — bytes nobody signed, presented as attested.
  // `/7` 是唯一把 `revokeState` 纳入入签 canonical 的证据根形态。从 `/6` 读它，会让签名之后追加的
  // 一段决定 `reversed`，而签名照样通过 —— 拿没人签过的字节当已证明的读数。
  const revokeState =
    pkg?.format === 'keelbase-audit-evidence/7' ? pkg.revokeState : undefined;
  return deriveFromSources({
    readings: Array.isArray(section) ? toReadings(section) : null,
    revokeStatus: revokeState ? revokeState.revokeStatus : undefined,
    targetSoftDeleted: revokeState ? revokeState.targetSoftDeleted : undefined,
    effectId: pkg?.action?.effectId ?? pkg?.effect?.id ?? null,
  });
}

/** One `/5` / `/8` `releaseReadings` entry → the triple for that release decision. */
export function deriveReleaseEntryEvents(entry) {
  return deriveFromSources({
    readings: entry?.readings == null ? null : toReadings(entry.readings),
    readingsMissingReason: PACKAGE_EVENT_REASON.READINGS_UNREADABLE,
  });
}

/** One-line, human-readable rendering used by the verifier's stdout and Markdown report. */
export function describeEvents(triple) {
  const part = (name, e) =>
    `${name}=${e.value}` + (e.source !== TARGET_EVENT_SOURCE.NONE ? ` (${e.source} #${e.evidence?.id ?? '?'})` : e.reason ? ` (${e.reason})` : '');
  return [part('accepted', triple.accepted), part('applied', triple.applied), part('reversed', triple.reversed)].join(' · ');
}
