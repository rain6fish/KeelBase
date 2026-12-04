// SPDX-License-Identifier: Apache-2.0

import {
  TARGET_STATUS,
  TARGET_STATUS_BASIS,
  notExecutedReleasesHold,
  type TargetStatusBasis,
  type TargetStatusConclusion,
} from './target-status';
import type { DedupWindowState, ResolvedDedupDeclaration } from './tool-dedup';

/**
 * R-15 / F-151: **a reading states what it supports, and the scope it holds under.**
 *
 * Two gaps the reader named, both about a record that is enforced but not *stated*:
 *
 * 1. **Warrant.** A weak reading is refused the authority to release (R-9), and that outcome is right —
 *    but the row does not say what it supports. A consumer has to know where the gate is. Here every
 *    reading gets a verdict per use from the **same rule the gate applies** (`notExecutedReleasesHold`),
 *    so the stated warrant and the enforced warrant cannot drift.
 * 2. **Applicability.** A reading answers about one target, one attempt and one question. That scope is
 *    not carried with it, so a later, different use cannot be checked against it. {@link
 *    deriveReadingApplicability} states the scope from facts already stored; {@link
 *    checkReadingApplicability} compares it with a proposed use and names the mismatch.
 *
 * **Scope, never permission (AC4).** A `supported` verdict says the evidence backs a use; it confers
 * nothing. Who may act still comes from the runtime (admin-only endpoints, CASL, the hold's state).
 * The shapes here carry no actor, role, grant or token, and the spec asserts the key sets so a
 * permission-shaped field cannot be added by accident.
 *
 * **No stored column, no migration.** Both statements are derived from the append-only lookup row
 * (`ai_target_status_lookups`) and the claim row, plus the tool's current `dedup` declaration — the
 * same inputs the release gate already reads. When a decision copies a reading into the off-chain
 * `releaseLookups` column, the copy can freeze these two statements beside it (next round); the column
 * is free-form JSON, so that is not a contract change.
 *
 * R-15 / F-151：**读数陈述它支持什么，以及它成立在什么范围里。**
 *
 * 读者点出两处缺口，都是「执行了、但没陈述」：
 *
 * 1. **保证（warrant）**。弱读数被拒绝授权释放（R-9），结果是对的 —— 但行上不写它支持什么，消费方
 *    必须知道闸在哪。这里每条读数对每个用途各得一个判决，用的是**闸本身的那条规则**
 *    （`notExecutedReleasesHold`），故陈述的保证与执行的保证不会漂开。
 * 2. **适用范围（applicability）**。一条读数只关于一个目标、一次尝试、一个问题。这个范围不随读数走，
 *    于是后来的另一种用途无从对着它检查。{@link deriveReadingApplicability} 从已存储的事实陈述范围；
 *    {@link checkReadingApplicability} 拿它与拟议用途比对并点名不符之处。
 *
 * **说范围，不说许可（AC4）。** `supported` 判决说的是证据支持某个用途，不授予任何东西。谁能行动仍
 * 来自运行时（仅管理员的端点、CASL、占位行的状态）。这里的形状不带行为人、角色、授予或令牌，spec 断言
 * 键集合，使一个许可形状的字段无法被顺手加进来。
 *
 * **不加列、不迁移。** 两份陈述都从只追加的查询行（`ai_target_status_lookups`）与占位行推出，外加工具
 * 当前的 `dedup` 声明 —— 正是释放闸已经在读的那些输入。某次决定把读数拷贝进链外 `releaseLookups` 列时，
 * 可以把这两份陈述一并冻在拷贝旁（下一轮）；该列是自由 JSON，故那不是契约变更。
 */

/** The decisions a reading may be offered as support for — a closed set. / 读数可被用作支撑的决定 —— 闭集。 */
export const READING_WARRANT_USE = {
  /** Record the hold's outcome as executed. / 把占位的结局记为已执行。 */
  SETTLE: 'settle',
  /** Release the hold so the same key may be claimed again (`releaseLookups` releases). / 释放占位，使同一个键可再被占位。 */
  RELEASE: 'release',
  /** Send the same logical call again. In this ledger a release opens the key, so this follows `release`. / 重发同一逻辑调用；本账本里释放即开键，故它跟随 `release`。 */
  RETRY: 'retry',
} as const;

export type ReadingWarrantUse = (typeof READING_WARRANT_USE)[keyof typeof READING_WARRANT_USE];

/** Why a verdict is what it is — every value is a fact, so a consumer never parses prose. / 判决的成因。 */
export const READING_WARRANT_REASON = {
  /** `settle` supported: the target says the write executed. / 目标说写执行过。 */
  EXECUTED: 'executed',
  /** `settle` refused: the target says it did not execute — that closes a hold as released, not settled. / 目标说没执行。 */
  NOT_EXECUTED: 'conclusion-not-executed',
  /** No answer: nothing is supported. / 没有答案，什么都不支持。 */
  NO_ANSWER: 'no-answer',
  /** A conclusion this vocabulary does not recognise; never echoed as if it meant something. / 认不出的结论。 */
  UNRECOGNIZED_CONCLUSION: 'unrecognized-conclusion',
  /** `release` supported by the target's own acceptance record. / 目标自己的受理记录支持释放。 */
  RECEIPT_NEVER_ACCEPTED: 'receipt-never-accepted',
  /** `release` supported by a dedup guarantee about this target, inside its window. / 关于本目标、尚在窗口内的去重保证支持释放。 */
  DEDUP_GUARANTEE: 'dedup-guarantee',
  /**
   * `release` refused: a `not_executed` that proves only "not there now". `dedupState` says why the
   * guarantee did not cover it. / 释放被拒：只证明「现在不在」的 not_executed；`dedupState` 说明保证为何不覆盖。
   */
  WEAK_READING: 'weak-reading',
  /** `release` refused: an `executed` answer settles, it does not release. / 释放被拒：executed 只落定。 */
  CONCLUSION_EXECUTED: 'conclusion-executed',
  /** `retry` supported because the release opened the key — the ledger's own rule, not a second one. / 因释放开了键而支持重试。 */
  RELEASE_OPENED_THE_KEY: 'release-opened-the-key',
  /** `retry` refused because no release was supported. / 因没有释放支持，重试也被拒。 */
  RELEASE_NOT_OPENED: 'release-not-opened',
} as const;

export type ReadingWarrantReason =
  (typeof READING_WARRANT_REASON)[keyof typeof READING_WARRANT_REASON];

/**
 * One use's verdict. `dedupState` is filled only where the verdict leaned on — or was refused for lack
 * of — a dedup declaration, so a reader sees *which* way the promise failed instead of a bare "no".
 *
 * 单个用途的判决。`dedupState` 只在判决依赖（或因缺少）去重声明时填写，读者于是看到承诺是**哪一种**失败，
 * 而不是一个光秃秃的「否」。
 */
export interface ReadingWarrantVerdict {
  use: ReadingWarrantUse;
  supported: boolean;
  reason: ReadingWarrantReason;
  dedupState: DedupWindowState | null;
}

/** The warrant of one reading: one verdict per use, keyed by the closed use set. / 一条读数的保证。 */
export interface ReadingWarrant {
  uses: Record<ReadingWarrantUse, ReadingWarrantVerdict>;
}

export interface ReadingWarrantInput {
  conclusion: TargetStatusConclusion | string;
  /** `null` when the target did not say, or the row predates the column. / 目标没说或该行早于本列。 */
  basis: TargetStatusBasis | null;
  /**
   * The tool's declaration resolved against **this** target and this attempt's age — the value the
   * release gate reads (`resolveDedupDeclaration(...)`). Absent reads as undeclared: silence cannot
   * license anything, exactly as at the gate.
   *
   * 工具的声明对着**本目标**与本次尝试的年龄解析后的取值 —— 释放闸读的那个值。缺席按未声明读：
   * 沉默不能授权任何事，与闸上的读法一致。
   */
  dedup?: Pick<ResolvedDedupDeclaration, 'effective' | 'state'> | null;
}

function verdict(
  use: ReadingWarrantUse,
  supported: boolean,
  reason: ReadingWarrantReason,
  dedupState: DedupWindowState | null,
): ReadingWarrantVerdict {
  return { use, supported, reason, dedupState };
}

function unsupportedEverywhere(reason: ReadingWarrantReason): ReadingWarrant {
  return {
    uses: {
      settle: verdict(READING_WARRANT_USE.SETTLE, false, reason, null),
      release: verdict(READING_WARRANT_USE.RELEASE, false, reason, null),
      retry: verdict(READING_WARRANT_USE.RETRY, false, reason, null),
    },
  };
}

/**
 * R-15 AC1: state what one reading supports, use by use.
 *
 * The rules are the gate's own, not a second copy: `release` asks `notExecutedReleasesHold` (R-9), and
 * `retry` follows `release` because in this ledger only a released hold can be claimed again. `settle`
 * needs an `executed` answer; a `not_executed` closes a hold as released, never as settled. No answer
 * supports nothing — that is not a softer yes, here as everywhere.
 *
 * R-15 AC1：逐用途陈述一条读数支持什么。
 *
 * 规则就是闸的规则，不是第二份：`release` 直接问 `notExecutedReleasesHold`（R-9）；`retry` 跟随
 * `release`，因为本账本里只有已释放的占位才能被再占位。`settle` 需要 `executed` 的答案；`not_executed`
 * 把占位关成已释放，绝不是已落定。没有答案什么都不支持 —— 它不是一个软性的「是」，这里与别处一致。
 */
export function deriveReadingWarrant(input: ReadingWarrantInput): ReadingWarrant {
  const conclusion = input.conclusion;
  if (conclusion === TARGET_STATUS.UNKNOWN) {
    return unsupportedEverywhere(READING_WARRANT_REASON.NO_ANSWER);
  }
  if (conclusion === TARGET_STATUS.EXECUTED) {
    return {
      uses: {
        settle: verdict(READING_WARRANT_USE.SETTLE, true, READING_WARRANT_REASON.EXECUTED, null),
        release: verdict(
          READING_WARRANT_USE.RELEASE,
          false,
          READING_WARRANT_REASON.CONCLUSION_EXECUTED,
          null,
        ),
        retry: verdict(
          READING_WARRANT_USE.RETRY,
          false,
          READING_WARRANT_REASON.RELEASE_NOT_OPENED,
          null,
        ),
      },
    };
  }
  if (conclusion !== TARGET_STATUS.NOT_EXECUTED) {
    return unsupportedEverywhere(READING_WARRANT_REASON.UNRECOGNIZED_CONCLUSION);
  }

  const dedup = input.dedup ?? { effective: 'unknown' as const, state: 'undeclared' as const };
  const released = notExecutedReleasesHold(input.basis, dedup.effective);
  const release: ReadingWarrantVerdict = released
    ? input.basis === TARGET_STATUS_BASIS.RECEIPT
      ? verdict(
          READING_WARRANT_USE.RELEASE,
          true,
          READING_WARRANT_REASON.RECEIPT_NEVER_ACCEPTED,
          null,
        )
      : verdict(READING_WARRANT_USE.RELEASE, true, READING_WARRANT_REASON.DEDUP_GUARANTEE, dedup.state)
    : verdict(READING_WARRANT_USE.RELEASE, false, READING_WARRANT_REASON.WEAK_READING, dedup.state);

  return {
    uses: {
      settle: verdict(
        READING_WARRANT_USE.SETTLE,
        false,
        READING_WARRANT_REASON.NOT_EXECUTED,
        null,
      ),
      release,
      retry: released
        ? verdict(
            READING_WARRANT_USE.RETRY,
            true,
            READING_WARRANT_REASON.RELEASE_OPENED_THE_KEY,
            release.dedupState,
          )
        : verdict(
            READING_WARRANT_USE.RETRY,
            false,
            READING_WARRANT_REASON.RELEASE_NOT_OPENED,
            release.dedupState,
          ),
    },
  };
}

/**
 * What a reading was asked **for**. Today there is one ask site — reconciling a stuck hold — and it
 * asks one question, so the set has one member. It stays a declared vocabulary rather than an implicit
 * constant so that a future ask taken for another purpose cannot be offered to a release without the
 * check reporting the difference.
 *
 * 一条读数是**为了什么**问的。今天只有一个询问点 —— 收敛一条卡住的占位 —— 也只问一个问题，故这是
 * 单成员集合。它仍是一个声明的词表而不是隐含常量：将来为别的目的取得的读数，若被拿去支持释放，检查会
 * 报出这个差别。
 */
export const READING_PURPOSE = {
  /** Asked to answer "did this write run" for this hold. / 为本次占位回答「这次写跑了没有」。 */
  RESOLVE_OUTCOME: 'resolve-outcome',
} as const;

export type ReadingPurpose = (typeof READING_PURPOSE)[keyof typeof READING_PURPOSE];

/**
 * The scope a reading holds under (AC2): the target it is about, the attempt it observes, and the
 * purpose it was taken for. All three come from stored facts — the lookup row's `toolName` /
 * `asUserId` / `queryPath` / `at`, the claim's `claimedAt`, and the tool's destination resolved at
 * check time.
 *
 * 一条读数成立的范围（AC2）：它关于的目标、它观测的尝试、以及取得它的目的。三者都来自已存储的事实 ——
 * 查询行的 `toolName` / `asUserId` / `queryPath` / `at`、占位行的 `claimedAt`、以及检查时解析的工具目的地。
 */
export interface ReadingApplicability {
  target: {
    toolName: string;
    /**
     * `resolveToolDestination(toolName, tool)` at check time; `null` when the tool cannot be resolved.
     * A reading does not store the destination it was taken against, so this is a fact about the
     * declaration now — see the design doc's compatibility section for that limit.
     *
     * 检查时解析的工具目的地；工具解析不出来时为 `null`。读数不记录它当时对的是哪个目的地，故这是关于
     * 此刻声明的事实 —— 这条限制见设计文档的兼容一节。
     */
    destination: string | null;
    /** Whose record at the target the query carried — the original writer, never the asker. / 查询在目标侧携带的身份。 */
    subjectUserId: string;
    /** The endpoint that was asked; part of the reading's identity, carried but not compared. / 被问的端点。 */
    askedPath: string;
  };
  window: {
    /** When this attempt began (`ai_write_claims.claimed_at`). / 本次尝试的起点。 */
    attemptStartedAt: string;
    /** When the target was observed (`ai_target_status_lookups.at`). / 目标被观测的时刻。 */
    observedAt: string;
  };
  purpose: ReadingPurpose;
}

export interface ApplicabilityInput {
  reading: {
    toolName: string;
    asUserId: string;
    queryPath: string;
    at: Date | string;
  };
  claim: { claimedAt: Date | string };
  destination: string | null;
  /** Defaults to `resolve-outcome`. / 默认 `resolve-outcome`。 */
  purpose?: ReadingPurpose;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function deriveReadingApplicability(input: ApplicabilityInput): ReadingApplicability {
  return {
    target: {
      toolName: input.reading.toolName,
      destination: input.destination,
      subjectUserId: input.reading.asUserId,
      askedPath: input.reading.queryPath,
    },
    window: {
      attemptStartedAt: iso(input.claim.claimedAt),
      observedAt: iso(input.reading.at),
    },
    purpose: input.purpose ?? READING_PURPOSE.RESOLVE_OUTCOME,
  };
}

/**
 * The two statements frozen beside a decision: what the deciding reading supports, and the scope it
 * holds under — plus when its destination was resolved, because `target.destination` is a fact about
 * the tool's declaration at check time, not about the moment the reading was taken.
 *
 * 随决定冻结的两份陈述：决定所依据的读数支持什么、它成立在什么范围里 —— 外加目的地解析于何时，
 * 因为 `target.destination` 是关于检查时工具声明的事实，不是读数取得那一刻的事实。
 */
export interface ReadingWarrantStatement {
  warrant: ReadingWarrant;
  applicability: ReadingApplicability;
  /** ISO 8601, when `applicability.target.destination` was resolved. / 目的地解析时刻（ISO 8601）。 */
  resolvedAt: string;
}

/** The use a consumer proposes, and the scope it is about. / 消费方拟议的用途，及它关于的范围。 */
export interface ProposedUse {
  use: ReadingWarrantUse;
  target: { toolName: string; destination: string | null; subjectUserId: string };
  window: { attemptStartedAt: Date | string };
  purpose: ReadingPurpose;
}

/**
 * Which of the three segments disagreed. `target-unresolved` is its own value: a destination that
 * cannot be established on either side is not agreement, and fails closed like every other unknown here.
 *
 * 三段里哪一段不符。`target-unresolved` 自成一值：两侧都确定不了目的地不等于一致，与其他未知一样失败关闭。
 */
export type ApplicabilityMismatch =
  | 'tool'
  | 'destination'
  | 'subject'
  | 'window'
  | 'purpose'
  | 'target-unresolved';

export interface ApplicabilityCheck {
  applicable: boolean;
  mismatch: ApplicabilityMismatch | null;
}

/**
 * R-15 AC3: does this reading apply to the use being proposed? Checked in a fixed order so the answer
 * is deterministic: the tool, then the target it resolves to, then the subject whose record was asked
 * about, then whether the observation lies inside the proposed attempt, then the purpose.
 *
 * A reading taken **before the attempt began** answers about an earlier attempt and is refused — the
 * same rule the coverage statement already states as `readingsBeforeClaim`.
 *
 * The result is a report, not a decision: a caller may refuse, or record the mismatch as part of a
 * decision it still makes on other grounds (the manual close is the existing example). What it must not
 * do is treat "not applicable" as "applicable with a caveat".
 *
 * R-15 AC3：这条读数是否适用于拟议的用途？按固定次序检查，使答案确定：工具、它解析到的目标、被问的是
 * 谁的记录、观测是否落在拟议的这次尝试之内、最后是目的。
 *
 * **早于尝试开始**的读数回答的是更早的一次尝试，一律拒 —— 覆盖声明里的 `readingsBeforeClaim` 说的正是
 * 同一条规则。
 *
 * 返回的是一份报告，不是决定：调用方可以拒绝，也可以在自己另有依据的决定里把不符记下来（人工关闭就是
 * 现成的例子）。它不得做的是把「不适用」读成「带保留地适用」。
 */
export function checkReadingApplicability(
  applicability: ReadingApplicability,
  proposed: ProposedUse,
): ApplicabilityCheck {
  const refuse = (mismatch: ApplicabilityMismatch): ApplicabilityCheck => ({
    applicable: false,
    mismatch,
  });
  if (applicability.target.toolName !== proposed.target.toolName) return refuse('tool');
  const readingDestination = applicability.target.destination;
  const proposedDestination = proposed.target.destination;
  if (readingDestination === null || proposedDestination === null) return refuse('target-unresolved');
  if (readingDestination !== proposedDestination) return refuse('destination');
  if (applicability.target.subjectUserId !== proposed.target.subjectUserId) return refuse('subject');
  const observedAt = Date.parse(applicability.window.observedAt);
  const attemptStartedAt = Date.parse(iso(proposed.window.attemptStartedAt));
  if (Number.isNaN(observedAt) || Number.isNaN(attemptStartedAt)) return refuse('window');
  if (observedAt < attemptStartedAt) return refuse('window');
  if (applicability.purpose !== proposed.purpose) return refuse('purpose');
  return { applicable: true, mismatch: null };
}
