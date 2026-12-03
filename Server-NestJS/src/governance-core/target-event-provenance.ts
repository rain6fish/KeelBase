// SPDX-License-Identifier: Apache-2.0

import {
  TARGET_STATUS,
  TARGET_STATUS_BASIS,
  type TargetStatusBasis,
  type TargetStatusConclusion,
} from './target-status';
import { REVOKE_STATUS, type RevokeStatus } from './revoke-status';

/**
 * R-12: **acceptance, application and reversal are three events**, each with its own source.
 *
 * A stored reading answers one question and is based on one kind of evidence: `executed` /
 * `not_executed` / `unknown`, from a `current_state` snapshot or the target's own `receipt`. A
 * revocation, by contrast, happens on **our** path (`revoke_status`), not as a third answer the target
 * ever gives. Reading the two together as one conclusion is what makes "accepted, then reversed" and
 * "accepted, still in force" look the same in the reading table (F-146).
 *
 * This module derives the three events **separately** from the facts already stored — it adds no
 * column, no table and no contract field. It exists so every read face can show the same triple
 * instead of each re-deriving a different one, and so the derivation itself can be tested in
 * isolation before any surface is touched.
 *
 * The rules the four acceptance criteria reduce to:
 *
 * 1. **Three events, not one** — {@link deriveTargetEventProvenance} returns `accepted`, `applied`
 *    and `reversed` as three entries, never collapsed.
 * 2. **Each event names its source** — {@link TargetEventSource}: a receipt, a current-state
 *    snapshot, or **our** revoke. An event that is not proven says so (`unknown`) rather than being
 *    folded into a neighbouring value.
 * 3. **A release names the event it relied on** — {@link eventAReleaseReliedOn} maps the reading
 *    kind a release cites to the event that kind can prove (a receipt proves `accepted`; a
 *    current-state snapshot proves `applied`). A reading with no declared kind proves neither.
 * 4. **No revocation by us stays `unknown`** — `reversed` reads **only** `revoke_status`. Absent a
 *    revocation on our path it is `unknown`, never "not reversed": the target may have undone it on
 *    its own, and we would not know.
 * 5. **Target and our revoke are separate sources** — `accepted` / `applied` read only the target's
 *    readings; `reversed` reads only `revoke_status`. Neither borrows the other's evidence (F-148).
 *
 * R-12：**接收、生效、撤销是三个事件**，各带自己的来源。
 *
 * 一条存储下来的读数只回答一个问题、只基于一种证据：`executed` / `not_executed` / `unknown`，来自
 * `current_state` 快照或目标自己的 `receipt`。而撤销发生在**我方**路径（`revoke_status`）上，
 * 不是目标会给出的第三个答案。把两者当成一个结论来读，正是「受理过、后来被撤销」与「受理过、仍然有效」
 * 在读数表里长得一样的原因（F-146）。
 *
 * 本模块从**已存储的事实**分别推出三个事件 —— 不加列、不加表、不加契约字段。它的存在是为了让每个读面
 * 展示同一份三元组，而不是各自再推一份不一样的；也让这份推导在任何读面被改动之前就能被单独测试。
 *
 * 四条验收判据落到这里就是下面这些规则：
 *
 * 1. **三个事件，不是一个** —— {@link deriveTargetEventProvenance} 把 `accepted`、`applied`、
 *    `reversed` 作为三条返回，绝不合并。
 * 2. **每个事件点名来源** —— {@link TargetEventSource}：一张收据、一份当前状态快照，或**我方**的撤销。
 *    未被证明的事件如实说 `unknown`，而不是被折进邻居的取值。
 * 3. **释放点名它依据的事件** —— {@link eventAReleaseReliedOn} 把释放引用的读数种类映射到它所能证明的
 *    事件（收据证明 `accepted`；当前状态快照证明 `applied`）。没有声明种类的读数两个都证明不了。
 * 4. **未经我方撤销保持 `unknown`** —— `reversed` **只**读 `revoke_status`。我方路径上没有撤销时它是
 *    `unknown`，绝不是「未被撤销」：目标可能自己把它撤了，而我们不会知道。
 * 5. **目标与我方撤销各是一路来源** —— `accepted` / `applied` 只读目标的读数；`reversed` 只读
 *    `revoke_status`。两者都不借对方的证据（F-148）。
 */

/** The three events R-12 separates. / R-12 区分的三个事件。 */
export const TARGET_EVENT = {
  /** The target took the write — its own acceptance record says so. / 目标受理了这次写 —— 它自己的受理记录为证。 */
  ACCEPTED: 'accepted',
  /** The effect is present in the target's current state. / 效果存在于目标的当前状态里。 */
  APPLIED: 'applied',
  /** **We** undid the effect on our own revoke path. / **我方**在自己的撤销路径上把效果撤了。 */
  REVERSED: 'reversed',
} as const;

export type TargetEventName = (typeof TARGET_EVENT)[keyof typeof TARGET_EVENT];

/**
 * Where an event's value comes from. Deliberately four members, and the two target channels are
 * distinct so a reader can never mistake «the target's acceptance record» for «the target's live
 * state» — nor either of them for «we revoked it» (F-148).
 *
 * 一个事件的取值来自哪里。有意四个成员，且两条目标通道彼此区分，读者便不会把「目标的受理记录」当成
 * 「目标的实时状态」—— 也不会把任何一条当成「我方撤销」（F-148）。
 */
export const TARGET_EVENT_SOURCE = {
  /** The target's own acceptance / event record (a `receipt` reading). / 目标自己的受理 / 事件记录（收据读数）。 */
  TARGET_RECEIPT: 'target-receipt',
  /** The target's live object store (a `current_state` reading). / 目标的实时对象存储（当前状态读数）。 */
  TARGET_CURRENT_STATE: 'target-current-state',
  /** **Our** revoke path (`revoke_status`); never the target. / **我方**撤销路径（`revoke_status`）；不是目标。 */
  OUR_REVOKE: 'our-revoke',
  /** Nothing proves this event; its value is `unknown`. / 没有东西能证明这个事件；其取值为 `unknown`。 */
  NONE: 'none',
} as const;

export type TargetEventSource =
  (typeof TARGET_EVENT_SOURCE)[keyof typeof TARGET_EVENT_SOURCE];

/** Per-event value vocabularies — one table per event, so a value cannot leak into another event. */
export const ACCEPTED_VALUE = {
  ACCEPTED: 'accepted',
  NOT_ACCEPTED: 'not_accepted',
  UNKNOWN: 'unknown',
} as const;
export type AcceptedValue = (typeof ACCEPTED_VALUE)[keyof typeof ACCEPTED_VALUE];

export const APPLIED_VALUE = {
  APPLIED: 'applied',
  /** Not present in the target's current-state snapshot — **not** "never ran". / 快照里没有 —— **不是**「从没跑过」。 */
  NOT_APPLIED: 'not_applied',
  UNKNOWN: 'unknown',
} as const;
export type AppliedValue = (typeof APPLIED_VALUE)[keyof typeof APPLIED_VALUE];

export const REVERSED_VALUE = {
  REVERSED: 'reversed',
  /** Revoked earlier, but the target is live again (a recycle-bin restore). / 早先撤过，但目标又活了（回收站恢复）。 */
  REVERSAL_UNDONE: 'reversal_undone',
  /** A compensation ran and failed; it may be retried. / 补偿跑过、失败了，可重试。 */
  REVERSAL_FAILED: 'reversal_failed',
  /** A compensation was requested and its outcome is not known. / 撤销已请求、结局未知。 */
  REVERSAL_PENDING: 'reversal_pending',
  /** No revocation on our path — the target may still have undone it; we do not know. / 我方未撤 —— 目标可能自己撤了，我们不知道。 */
  UNKNOWN: 'unknown',
} as const;
export type ReversedValue = (typeof REVERSED_VALUE)[keyof typeof REVERSED_VALUE];

/**
 * One recorded ask, as the read faces already have it (`ai_target_status_lookups`). Only the three
 * fields that decide an event are read here; the row id is carried so a decision can name its source.
 *
 * 一条已记录的询问，按读面现有的形状（`ai_target_status_lookups`）。这里只读决定事件的那三个字段；
 * 行 id 一并带上，好让决定能点名它的来源。
 */
export interface TargetEventReading {
  /** `ai_target_status_lookups.id`, when the row has one. / 读数行 id。 */
  id: number | null;
  conclusion: TargetStatusConclusion;
  /** What the answer is based on; `null` when the target did not say, or the row predates the column. */
  basis: TargetStatusBasis | null;
}

/** The stored facts the derivation reads. Nothing it does not. / 推导所读的存储事实，只读这些。 */
export interface TargetEventProvenanceInput {
  /**
   * Every ask recorded for this write key, **newest first** — the order both the release evidence
   * column and `/lookups` already use. The derivation picks the newest reading of each kind from it,
   * so the caller may pass the whole history and get one deterministic answer.
   *
   * 该写键上记录的全部询问，**最近在前** —— 与释放证据列和 `/lookups` 已有的顺序一致。推导从中各取
   * 最新的一条同种读数，故调用方可以传整份历史而拿到一个确定答案。
   */
  readings: TargetEventReading[];
  /** The effect row's `revoke_status`; `null` when no revocation ever touched it. / 副作用行的撤销态。 */
  revokeStatus: RevokeStatus | null;
  /**
   * The target's live soft-delete signal, when known. Only the "revoked, then restored" case reads
   * it; `null`/absent means the caller cannot tell, and the value stays `reversed` rather than
   * inventing a restore.
   *
   * 目标的实时软删信号（已知时）。只有「撤销后又恢复」这一种情形读它；`null` / 缺席表示调用方分辨不出，
   * 取值保持 `reversed`，不臆造一次恢复。
   */
  targetSoftDeleted?: boolean | null;
  /** The effect row id, carried as the source of the `reversed` event. / 副作用行 id，作 `reversed` 的来源。 */
  effectId?: number | null;
}

/** One event's answer: what happened, what proves it, and why it is unknown when it is. / 单个事件的答案。 */
export interface TargetEventProvenance<Value extends string = string> {
  event: TargetEventName;
  value: Value;
  source: TargetEventSource;
  /** The row that proves it: a lookup row or the effect row; `null` when nothing proves it. */
  evidence: { kind: 'lookup' | 'effect'; id: number | null } | null;
  /**
   * `null` when the value is plain. Otherwise the caveat under which it holds, or — when the value is
   * `unknown` — why nothing proves it. Never used to soften a value into a neighbour.
   *
   * 取值为普通值时为 `null`。否则是该值成立的前提；当取值为 `unknown` 时，是没有东西能证明它的原因。
   * 绝不用它把一个取值软化成邻居。
   */
  reason: string | null;
}

export interface TargetEventProvenanceReport {
  accepted: TargetEventProvenance<AcceptedValue>;
  applied: TargetEventProvenance<AppliedValue>;
  reversed: TargetEventProvenance<ReversedValue>;
}

/** Why an event is `unknown` — its own fact, never folded into a neighbouring value. */
export const TARGET_EVENT_UNKNOWN_REASON = {
  /** `accepted`: the target declared no receipt; a current-state reading cannot prove acceptance. */
  NO_RECEIPT: 'no-receipt-reading',
  /** `applied`: the target declared no current-state reading; a receipt cannot prove the effect is still live. */
  NO_CURRENT_STATE: 'no-current-state-reading',
  /** `reversed`: no revocation happened on our path; the target may have undone it on its own. */
  NO_REVOCATION_BY_US: 'no-revocation-by-us',
} as const;

export type TargetEventUnknownReason =
  (typeof TARGET_EVENT_UNKNOWN_REASON)[keyof typeof TARGET_EVENT_UNKNOWN_REASON];

/**
 * The newest reading whose declared kind is `kind`, or `undefined`. Readings are expected newest
 * first; the first match is the newest of that kind.
 *
 * 声明种类为 `kind` 的最新读数，没有则 `undefined`。读数按最近在前传入；第一个命中即该种最新的一条。
 */
function newestOfKind(
  readings: TargetEventReading[],
  kind: TargetStatusBasis,
): TargetEventReading | undefined {
  return readings.find((r) => r.basis === kind);
}

/**
 * R-12: derive acceptance, application and reversal from the stored facts — **separately**.
 *
 * See the file header for the five rules. In particular: `accepted` and `applied` read only the
 * target's readings, each from its own kind; `reversed` reads only `revoke_status`. A receipt never
 * proves the effect is still live, a current-state reading never proves the write was accepted, and
 * neither ever speaks for our revocation.
 *
 * R-12：从存储事实**分别**推出接收、生效、撤销。
 *
 * 五条规则见文件头。要点：`accepted` 与 `applied` 只读目标的读数，各取自己的种类；`reversed` 只读
 * `revoke_status`。收据永远证明不了效果仍然有效，当前状态读数永远证明不了写被受理，两者都不替我方的撤销说话。
 */
export function deriveTargetEventProvenance(
  input: TargetEventProvenanceInput,
): TargetEventProvenanceReport {
  return {
    accepted: deriveAccepted(input.readings),
    applied: deriveApplied(input.readings),
    reversed: deriveReversed(input.revokeStatus, input.targetSoftDeleted, input.effectId),
  };
}

/**
 * **Acceptance** answers "did the target take this write". Only the target's own acceptance record
 * (a `receipt`) can answer it: a current-state snapshot says whether the object is there *now*, which
 * is a different question — a write accepted and later reversed is absent from current state but was
 * still accepted. With no receipt, acceptance is `unknown`, never inferred from a current-state
 * answer.
 *
 * **接收**回答「目标受理了这次写没有」。只有目标自己的受理记录（`receipt`）能回答：当前状态快照
 * 说的是对象**现在**在不在，那是另一个问题 —— 一次受理过、后来被撤销的写，在快照里不在，但它确实被受理过。
 * 没有收据时，接收是 `unknown`，绝不从当前状态的答案反推。
 */
function deriveAccepted(readings: TargetEventReading[]): TargetEventProvenance<AcceptedValue> {
  const receipt = newestOfKind(readings, TARGET_STATUS_BASIS.RECEIPT);
  if (!receipt) {
    return unknownEvent(TARGET_EVENT.ACCEPTED, ACCEPTED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_RECEIPT);
  }
  const evidence = { kind: 'lookup' as const, id: receipt.id };
  if (receipt.conclusion === TARGET_STATUS.EXECUTED) {
    return { event: TARGET_EVENT.ACCEPTED, value: ACCEPTED_VALUE.ACCEPTED, source: TARGET_EVENT_SOURCE.TARGET_RECEIPT, evidence, reason: null };
  }
  if (receipt.conclusion === TARGET_STATUS.NOT_EXECUTED) {
    // A receipt saying "never accepted" is the one answer that proves non-acceptance.
    // 收据说「从未受理」，是唯一能证明「未受理」的答案。
    return { event: TARGET_EVENT.ACCEPTED, value: ACCEPTED_VALUE.NOT_ACCEPTED, source: TARGET_EVENT_SOURCE.TARGET_RECEIPT, evidence, reason: null };
  }
  // A receipt that is itself `unknown` proves nothing about acceptance.
  // 收据自身为 `unknown` 时，关于受理什么都证明不了。
  return {
    event: TARGET_EVENT.ACCEPTED,
    value: ACCEPTED_VALUE.UNKNOWN,
    source: TARGET_EVENT_SOURCE.NONE,
    evidence,
    reason: receipt.conclusion === TARGET_STATUS.UNKNOWN ? 'receipt-was-unknown' : 'receipt-unrecognized',
  };
}

/**
 * **Application** answers "is the effect present in the target's current state". Only a
 * `current_state` reading speaks to it. `executed` says present; `not_executed` says **not present in
 * the snapshot** — which is not "never ran" (an eventually consistent read can miss a very recent
 * write, and a reversed write is absent but was applied first), so the value carries that caveat. With
 * no current-state reading, application is `unknown`: a receipt proves the write was taken, never that
 * it is still in force.
 *
 * **生效**回答「效果是否存在于目标的当前状态」。只有 `current_state` 读数说得了它。`executed` 表示在；
 * `not_executed` 表示**快照里不在** —— 这不是「从没跑过」（最终一致的读可能漏掉刚发生的写，而被撤销的写
 * 也不在、但它先被生效过），故该值带着这个前提。没有当前状态读数时，生效是 `unknown`：收据证明写被受理，
 * 从不证明它仍然有效。
 */
function deriveApplied(readings: TargetEventReading[]): TargetEventProvenance<AppliedValue> {
  const snapshot = newestOfKind(readings, TARGET_STATUS_BASIS.CURRENT_STATE);
  if (!snapshot) {
    return unknownEvent(TARGET_EVENT.APPLIED, APPLIED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_CURRENT_STATE);
  }
  const evidence = { kind: 'lookup' as const, id: snapshot.id };
  if (snapshot.conclusion === TARGET_STATUS.EXECUTED) {
    return { event: TARGET_EVENT.APPLIED, value: APPLIED_VALUE.APPLIED, source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE, evidence, reason: null };
  }
  if (snapshot.conclusion === TARGET_STATUS.NOT_EXECUTED) {
    return {
      event: TARGET_EVENT.APPLIED,
      value: APPLIED_VALUE.NOT_APPLIED,
      source: TARGET_EVENT_SOURCE.TARGET_CURRENT_STATE,
      evidence,
      // A snapshot says "not there now". It never says "never happened".
      // 快照说「现在不在」。它从不说「从未发生」。
      reason: 'current-state-snapshot',
    };
  }
  return {
    event: TARGET_EVENT.APPLIED,
    value: APPLIED_VALUE.UNKNOWN,
    source: TARGET_EVENT_SOURCE.NONE,
    evidence,
    reason: snapshot.conclusion === TARGET_STATUS.UNKNOWN ? 'current-state-was-unknown' : 'current-state-unrecognized',
  };
}

/**
 * **Reversal** answers "did **we** undo it". It reads only `revoke_status` — never a target reading —
 * because our revocation happens on our own path and is not something the target reports. With no
 * revocation, the answer is `unknown`: the effect may have been undone at the target by someone else,
 * and reading "no revocation on file" as "still in force" is exactly the inference this event refuses
 * to make.
 *
 * **撤销**回答「**我方**把它撤了没有」。它只读 `revoke_status` —— 从不读目标读数 —— 因为撤销发生在我方
 * 路径上，不是目标报告的事。没有撤销时，答案是 `unknown`：效果可能已被别人在目标侧撤掉，而把「账上没有撤销」
 * 读成「仍然有效」，正是这个事件拒绝做的推断。
 */
function deriveReversed(
  revokeStatus: RevokeStatus | null,
  targetSoftDeleted: boolean | null | undefined,
  effectId: number | null | undefined,
): TargetEventProvenance<ReversedValue> {
  if (revokeStatus == null) {
    return unknownEvent(TARGET_EVENT.REVERSED, REVERSED_VALUE.UNKNOWN, TARGET_EVENT_UNKNOWN_REASON.NO_REVOCATION_BY_US);
  }
  const evidence = { kind: 'effect' as const, id: effectId ?? null };
  switch (revokeStatus) {
    case REVOKE_STATUS.REVOKED:
      // `revoked` + a live target is the recycle-bin round trip: revoked, then restored. The restore
      // left `revoke_status` alone, so the pair — not the status alone — is the history.
      // `revoked` + 目标仍活着 = 回收站往返：撤过、又恢复。恢复不动 `revoke_status`，故那是这一对值、
      // 而不是单看状态的历史。
      if (targetSoftDeleted === false) {
        return { event: TARGET_EVENT.REVERSED, value: REVERSED_VALUE.REVERSAL_UNDONE, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
      }
      return { event: TARGET_EVENT.REVERSED, value: REVERSED_VALUE.REVERSED, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
    case REVOKE_STATUS.REVOKE_FAILED:
      return { event: TARGET_EVENT.REVERSED, value: REVERSED_VALUE.REVERSAL_FAILED, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
    case REVOKE_STATUS.COMPENSATING:
      // Requested, outcome unknown — never "not reversed".
      // 已请求、结局未知 —— 绝不是「未被撤销」。
      return { event: TARGET_EVENT.REVERSED, value: REVERSED_VALUE.REVERSAL_PENDING, source: TARGET_EVENT_SOURCE.OUR_REVOKE, evidence, reason: null };
    default:
      // A value this vocabulary does not recognise proves nothing; do not echo it.
      // 本词表不认识的取值什么都证明不了；不回显它。
      return unknownEvent(TARGET_EVENT.REVERSED, REVERSED_VALUE.UNKNOWN, 'revoke-status-unrecognized');
  }
}

/**
 * R-12 / AC3: which event a release decision **relied on**, given the kind of reading it cited.
 *
 * A release asks "may the same key execute again?" — a question a **receipt** answers with
 * `accepted` / `not accepted`, and a **current-state** snapshot answers with `applied` / `not
 * applied`. The two are not interchangeable: only the receipt proves the write was never taken, so
 * only it supports "re-sending cannot duplicate a write the target never accepted". This function is
 * the bridge the release row uses to say *which of the two* it based its decision on; a reading with
 * no declared kind proves neither, and gets `null`.
 *
 * R-12 / AC3：释放决定**依据的是哪个事件** —— 给定它引用的读数种类。
 *
 * 释放问的是「同一个键能否再执行一次」—— **收据**用 `accepted` / `not accepted` 回答它，
 * **当前状态**快照用 `applied` / `not applied` 回答它。两者不可互换：只有收据证明写从未被受理，
 * 故只有它支持「重发不可能重复一次目标从未受理过的写」。本函数是释放行用来表明它**依据两件中的哪一件**的桥；
 * 没有声明种类的读数两个都证明不了，返回 `null`。
 */
export function eventAReleaseReliedOn(basis: TargetStatusBasis | null): TargetEventName | null {
  if (basis === TARGET_STATUS_BASIS.RECEIPT) return TARGET_EVENT.ACCEPTED;
  if (basis === TARGET_STATUS_BASIS.CURRENT_STATE) return TARGET_EVENT.APPLIED;
  return null;
}

/**
 * Why an event has no source when the **store that would carry it** is absent, as opposed to the store
 * being present and holding nothing. The two produce the same value (`unknown`) and must not produce
 * the same sentence: "the target was never asked" is a fact about a deployment that can answer, while
 * "this source was not carried" is a fact about a degraded assembly or a format that omits it.
 *
 * 那个本该携带它的**存储**缺席时，事件为何没有来源 —— 与「存储在、但里面没有」相对。两者取值相同
 *（`unknown`），但绝不能说同一句话：「目标从未被问过」是一个能答题的部署的事实，而「这份来源没被
 * 带上」是降级装配或格式省略的事实。
 */
export const TARGET_EVENT_MISSING_EVIDENCE_REASON = {
  /** The readings were not carried (store unavailable / degraded assembly). / 读数没被带上（存储缺席 / 降级装配）。 */
  READINGS_NOT_CARRIED: 'readings-not-carried',
  /** The revoke state was not carried by this source (a package format that omits it). / 撤销态没被这份来源带上。 */
  REVOKE_STATUS_NOT_CARRIED: 'revoke-status-not-carried',
} as const;

/**
 * The same derivation over **sources that may be absent**. R-12's core derivation takes a revoke
 * status where `null` means "no revocation ever touched it"; a signed package that does not carry the
 * revoke state at all must not be read as `null`, or "the format omitted it" would be reported as
 * "we never revoked it" — the exact inference AC4 forbids. Here `undefined` says "not carried" and
 * gets its own reason; `null` keeps its meaning.
 *
 * 同一推导，但**来源可以缺席**。R-12 的核心推导里 `revokeStatus: null` 表示「撤销从未碰过它」；
 * 一份根本不携带撤销态的入签包绝不能被读成 `null`，否则「格式省略了」就会被报成「我方从未撤销」——
 * 正是 AC4 禁止的那句推断。这里 `undefined` 表示「没带上」并自带原因；`null` 保持原义。
 */
export interface TargetEventSourcesInput {
  /** The target's readings, newest first; `null` when they were not carried at all. / 目标读数，最近在前；完全没带上时为 `null`。 */
  readings: TargetEventReading[] | null;
  /** Why `readings: null` holds; defaults to {@link TARGET_EVENT_MISSING_EVIDENCE_REASON.READINGS_NOT_CARRIED}. */
  readingsMissingReason?: string;
  /** `undefined` = the source carries no revoke state; `null` = carried, and no revocation touched it. */
  revokeStatus?: RevokeStatus | null;
  targetSoftDeleted?: boolean | null;
  effectId?: number | null;
}

export function deriveTargetEventProvenanceFromSources(
  input: TargetEventSourcesInput,
): TargetEventProvenanceReport {
  const readingsReason =
    input.readingsMissingReason ?? TARGET_EVENT_MISSING_EVIDENCE_REASON.READINGS_NOT_CARRIED;
  return {
    accepted: input.readings
      ? deriveAccepted(input.readings)
      : unknownEvent(TARGET_EVENT.ACCEPTED, ACCEPTED_VALUE.UNKNOWN, readingsReason),
    applied: input.readings
      ? deriveApplied(input.readings)
      : unknownEvent(TARGET_EVENT.APPLIED, APPLIED_VALUE.UNKNOWN, readingsReason),
    reversed:
      input.revokeStatus === undefined
        ? unknownEvent(
            TARGET_EVENT.REVERSED,
            REVERSED_VALUE.UNKNOWN,
            TARGET_EVENT_MISSING_EVIDENCE_REASON.REVOKE_STATUS_NOT_CARRIED,
          )
        : deriveReversed(input.revokeStatus, input.targetSoftDeleted, input.effectId),
  };
}

/** A value whose proof is missing: `unknown`, no source, and the reason it has none. / 缺证明的值。 */
function unknownEvent<K extends TargetEventName, V extends string>(
  event: K,
  value: V,
  reason: string,
): TargetEventProvenance<V> {
  return { event, value, source: TARGET_EVENT_SOURCE.NONE, evidence: null, reason };
}
