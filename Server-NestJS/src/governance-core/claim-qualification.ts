// SPDX-License-Identifier: Apache-2.0

import { TARGET_STATUS, type TargetStatusBasis, type TargetStatusConclusion } from './target-status';
import type { ClaimReconcilePlan } from './claim-reconcile-schedule';

/**
 * R-13 / F-149: **a hold's persistence carries its qualification.**
 *
 * Until now a stuck write hold "stayed open because the row had not changed": the automatic re-ask
 * wrote a reading, but nothing said *on what basis the hold was kept*. The reader's rule is the
 * acceptance: **unknown is not an indefinite hold, and duration is not an authorisation to persist.**
 *
 * This module derives the qualification **from the facts already stored** — the append-only lookup
 * evidence (`ai_target_status_lookups`, one row per ask) — and adds no column, no table and no
 * contract field. A row is already the record of an event; a continuation is a lookup that left the
 * hold in place:
 *
 * - **`reask-unknown`** — the target answered `unknown` (or could not be asked), so the hold
 *   continued on the basis "nobody can say yet". An automatic and a manual ask are the same event;
 *   `automatic` is read from the actor's `system:` namespace, the same rule the export uses.
 * - **`weak-reading`** — the target answered `not_executed`, but the reading was too weak to license
 *   a retry (R-9), so the hold continued on the basis of a refusal, not of an answer.
 *
 * Three statements come out of it, one per acceptance criterion:
 *
 * 1. Every continuation is named with its basis — who asked, when, which attempt of this write, the
 *    conclusion and its kind. The rows existed; this names the latest one as the hold's support.
 * 2. A qualification **stops standing** once its own re-ask interval has passed (`freshUntil`): the
 *    interval the ask bought, read from the same plan the sweep uses. After that, the hold is not
 *    "backed by the latest qualification" any more — it is parked without one.
 * 3. The escalation to a person reports, for the instant the decision bound was crossed,
 *    **which qualification stood then** — or `null` when none existed, and `fresh: false` when one
 *    existed but had already lapsed. That is the reader's case ("past the bound with no
 *    qualification") stated as a value instead of implied.
 *
 * **What this module deliberately cannot record**: a person choosing to keep waiting *without asking
 * the target*. That act has no honest vehicle today — the audit `action` enum is closed
 * (`specs/protocol/schemas/v5/audit-payload.schema.json`) and no existing action means "requalified".
 * `claim_settle` (added in v5) records a settle of the ledger, not a requalification, so it is not
 * that vehicle either. Recording it under `claim_release` would export it as a release. The proposal
 * and the alternative shape are in the hand-off; no code here pre-empts that decision.
 *
 * R-13 / F-149：**持有的持续要带着它的资格。**
 *
 * 在此之前，一条卡住的写占位「因为行还没变」而继续开放：自动重问写下了一条读数，但没有任何东西说出
 * **这次持有凭什么叫它继续**。读者的判据即验收：**未知不是无限期持有，持续时间不是继续存在的授权。**
 *
 * 本模块从**已存储的事实**推出资格 —— 只追加的查询证据（`ai_target_status_lookups`，每次询问一行）——
 * 不加列、不加表、不加契约字段。一行本身就是一次事件的记录；一次「继续持有」就是一次没有让占位移动的查询：
 *
 * - **`reask-unknown`** —— 目标答 `unknown`（或根本问不到），持有以「现在还说不清」为依据继续。自动与
 *   人工询问是同一种事件；`automatic` 从发起方的 `system:` 命名空间读出，与导出的同一条规则。
 * - **`weak-reading`** —— 目标答 `not_executed`，但读数弱到不能授权重试（R-9），于是持有以一次**拒绝**、
 *   而不是一个答案为依据继续。
 *
 * 输出的三件事对应三条验收：
 *
 * 1. 每次继续都有名有据 —— 谁问的、何时、本次写的第几次、结论与种类。行本来就在；这里把最近一条点名
 *    为该持有的支撑。
 * 2. 资格在**它自己那档重问间隔**过去后不再成立（`freshUntil`）：那档间隔读自清扫用的同一份计划。此后
 *    持有不再「由最新资格支撑」—— 它是在没有资格的情况下被搁置着。
 * 3. 升级到人时，报告**越过决策上限那一刻**是哪一份资格撑着它 —— 或 `null`（当时没有任何资格），或
 *    `fresh: false`（有一份、但已经过期）。这正是读者的情形（越过上限且没有资格），以取值而不是暗示
 *    说出来。
 *
 * **本模块有意记不了的事**：一个人**不问目标**就决定继续等待。这个动作今天没有诚实的载体 —— 审计
 * `action` 枚举是闭合的（`specs/protocol/schemas/v5/audit-payload.schema.json`），且没有任何既有动作
 * 表示「重新取得资格」。v5 新增的 `claim_settle` 记录的是账的落定，不是重新取得资格，故它也不是那个
 * 载体。挂在 `claim_release` 下会把它导出成一次释放。提案与替代形状在交接件里；这里没有任何代码抢先
 * 替那个决定做主。
 */

/** The two ways a recorded ask leaves a hold in place. / 一次记录在案的询问让占位留在原地的两种方式。 */
export const CLAIM_QUALIFICATION_KIND = {
  /** The target answered `unknown` (or was not askable). / 目标答 `unknown`（或问不到）。 */
  REASK_UNKNOWN: 'reask-unknown',
  /** A `not_executed` too weak to release (R-9) — the hold continued on a refusal. / 弱到不能释放的 not_executed。 */
  WEAK_READING: 'weak-reading',
} as const;

export type ClaimQualificationKind =
  (typeof CLAIM_QUALIFICATION_KIND)[keyof typeof CLAIM_QUALIFICATION_KIND];

/**
 * One stored ask, in the shape the read faces already have it. Only the fields that decide an event
 * are read; the row id travels so the decision can name its source.
 *
 * 一条已存储的询问，按读面现有的形状。这里只读决定事件的字段；行 id 一并带上，以便决定能点名来源。
 */
export interface ClaimQualificationReading {
  id: number;
  at: Date;
  conclusion: TargetStatusConclusion;
  reason?: string | null;
  basis?: TargetStatusBasis | null;
  lookedUpBy: string;
}

export interface ClaimQualificationInput {
  /** When the current attempt was claimed. Readings before it belong to an earlier attempt. / 本次尝试的占位时刻。 */
  claimedAt: Date;
  /** The same plan the sweep reads — the qualification's horizon comes from it, not from a second table. / 与清扫同一份计划。 */
  plan: ClaimReconcilePlan;
  /** Every recorded ask for the key, **newest first** (the order `/lookups` uses). / 该键的全部询问，最近在前。 */
  readings: ClaimQualificationReading[];
  /**
   * The instant the decision clock's bound was crossed (`decisionPendingSince + bound`), or `null`
   * when the row has not escalated. Supplied by the caller from `claimClocks`, so this module does not
   * keep a second decision clock.
   *
   * 决策钟越过上限的时刻（`decisionPendingSince + bound`）；行还未升级时为 `null`。由调用方从
   * `claimClocks` 给出，故本模块不养第二只决策钟。
   */
  escalationAt: Date | null;
  /** The instant everything is read at; supplied by the caller so tests read the same clock. / 读取时刻。 */
  now: Date;
}

/** One continuation event, with the basis it rested on. / 一次继续持有，及其依据。 */
export interface ClaimQualificationEvent {
  kind: ClaimQualificationKind;
  /** The lookup row that records the ask — the event's source. / 记录这次询问的读数行 —— 事件的来源。 */
  lookupId: number;
  at: string;
  /** Who asked (a person's id, or the sweep's `system:` principal). / 谁问的。 */
  by: string;
  /** `by` belongs to the `system:` namespace — the same rule the export reads. / 发起方属于 system: 命名空间。 */
  automatic: boolean;
  /** 1-based position among **every** reading of this attempt — the number the sweep's budget counts. / 本次尝试中的第几次。 */
  attempt: number;
  conclusion: TargetStatusConclusion;
  /** The reading's kind, `unknown` when the target did not say or the row predates the column. / 读数种类。 */
  basis: 'current_state' | 'receipt' | 'unknown';
  reason: string | null;
}

/** The qualification that stood when the decision bound was crossed. / 越过决策上限时撑着它的资格。 */
export interface ClaimQualificationAtEscalation {
  lookupId: number;
  at: string;
  /** It still stood at that instant; `false` means it had already lapsed. / 那一刻是否仍成立。 */
  fresh: boolean;
}

export interface ClaimQualification {
  /** The latest recorded continuation of this attempt, or `null` when none is on record. / 最近一次继续持有。 */
  latest: ClaimQualificationEvent | null;
  /** The latest qualification still stands at `now`. / 最新资格此刻是否仍成立。 */
  fresh: boolean;
  /** When it stops standing — the plan's interval after that ask. `null` when there is none. / 何时失效。 */
  freshUntil: string | null;
  escalation: {
    /** When the decision bound was crossed; `null` when the row has not escalated. / 越限时刻。 */
    at: string | null;
    /**
     * The qualification that was latest **at or before** that instant. `null` is the reader's case:
     * the hold crossed the bound with nothing backing it.
     *
     * 那一刻**在不晚于该时刻**的资格里最新的那一份。`null` 即读者的情形：越限时背后没有任何资格。
     */
    restedOn: ClaimQualificationAtEscalation | null;
  };
}

/**
 * Derive the hold's qualifications from the stored asks. Pure: the caller supplies the instant, the
 * plan and the escalation moment, so the read face and its tests cannot disagree.
 *
 * 从已存储的询问推出这份持有的资格。纯函数：时刻、计划与升级时刻都由调用方给，故读面与它的用例不会
 * 各说各话。
 */
export function deriveClaimQualification(input: ClaimQualificationInput): ClaimQualification {
  const escalationAt = validDate(input.escalationAt) ? input.escalationAt : null;
  const empty: ClaimQualification = {
    latest: null,
    fresh: false,
    freshUntil: null,
    escalation: { at: escalationAt?.toISOString() ?? null, restedOn: null },
  };
  const { claimedAt, plan, now } = input;
  // A row we cannot date is not a row we should read a basis off. Same rule as the schedule.
  // 连时间都读不出来的行，不该被读出依据。与排期同一规则。
  if (!validDate(claimedAt) || !validDate(now)) return empty;

  // This attempt only (a re-claim resets `claimedAt`; earlier readings answered about the old one),
  // and chronologically ascending so the attempt index matches the sweep's count.
  // 只看本次尝试（重占位会重置 `claimedAt`，更早的读数回答的是上一次），并按时间升序使次数与清扫一致。
  const attemptReadings = input.readings
    .filter((r) => validDate(r.at) && r.at.getTime() >= claimedAt.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
  if (attemptReadings.length === 0) return empty;

  // The interval an ask buys: the wait *after* it, read from the same table the schedule reads. Once
  // the budget is exhausted the last declared interval applies — the same ruler, never an infinity.
  // 一次询问买到的间隔：它**之后**的那档等待，读自排期用的同一张表。预算用尽后按最后一档计 —— 同一把
  // 尺子，绝不无限期。
  const freshUntilOf = (attempt: number, at: Date): Date => {
    const minutes =
      plan.backoffMinutes[attempt] ?? plan.backoffMinutes[plan.backoffMinutes.length - 1];
    return new Date(at.getTime() + minutes * 60_000);
  };

  const events = attemptReadings
    .map((reading, index) => ({ reading, attempt: index + 1 }))
    .filter(({ reading }) => qualifies(reading))
    .map(({ reading, attempt }) => ({
      event: toEvent(reading, attempt),
      atMs: reading.at.getTime(),
      freshUntil: freshUntilOf(attempt, reading.at),
    }));

  // No continuation on record: the hold is open on nothing at all.
  // 没有任何继续持有的记录：这份持有背后什么都没有。
  if (events.length === 0) return empty;

  const newest = events[events.length - 1];
  let restedOn: ClaimQualificationAtEscalation | null = null;
  if (escalationAt) {
    const bound = escalationAt.getTime();
    // The newest event at or before the bound — a later qualification did not exist when the hold
    // escalated, so it cannot have supported that escalation.
    // 不晚于越限时刻的最新一条 —— 更晚取得的资格在升级那一刻还不存在，撑不起那次升级。
    const atBound = [...events].reverse().find((e) => e.atMs <= bound);
    if (atBound) {
      restedOn = {
        lookupId: atBound.event.lookupId,
        at: atBound.event.at,
        fresh: bound < atBound.freshUntil.getTime(),
      };
    }
  }

  return {
    latest: newest.event,
    fresh: now.getTime() < newest.freshUntil.getTime(),
    freshUntil: newest.freshUntil.toISOString(),
    escalation: { at: escalationAt?.toISOString() ?? null, restedOn },
  };
}

/**
 * A lookup continues the hold unless it settles it. `executed` should have moved the ledger; if it
 * appears on a still-open row, it is an anomaly, not a basis for continuing.
 *
 * 除非一次查询让占位收敛，否则它就是一次继续。`executed` 本该让账移动；若它出现在仍开放的行上，那是
 * 异常，不是继续的依据。
 */
function qualifies(reading: ClaimQualificationReading): boolean {
  return (
    reading.conclusion === TARGET_STATUS.UNKNOWN ||
    reading.conclusion === TARGET_STATUS.NOT_EXECUTED
  );
}

function toEvent(reading: ClaimQualificationReading, attempt: number): ClaimQualificationEvent {
  return {
    kind:
      reading.conclusion === TARGET_STATUS.UNKNOWN
        ? CLAIM_QUALIFICATION_KIND.REASK_UNKNOWN
        : CLAIM_QUALIFICATION_KIND.WEAK_READING,
    lookupId: reading.id,
    at: reading.at.toISOString(),
    by: reading.lookedUpBy,
    automatic: reading.lookedUpBy.startsWith('system:'),
    attempt,
    conclusion: reading.conclusion,
    basis: reading.basis ?? 'unknown',
    reason: reading.reason ?? null,
  };
}

function validDate(value: Date | null | undefined): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}
