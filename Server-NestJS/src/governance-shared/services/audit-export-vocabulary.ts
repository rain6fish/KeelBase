// SPDX-License-Identifier: Apache-2.0

/**
 * The words the six-answer export is allowed to use.
 *
 * <p><b>Why a module and not inline strings.</b> The acceptance for U1 is «six columns, **zero
 * internal names**». That is a property of the whole output, so the one place that can break it is
 * the place that turns internal tokens into text. Keeping that in a single module means the rule is
 * testable in one spec and a new module's `result_type` cannot quietly start appearing in a CSV.
 *
 * <p><b>The rule is fail-closed.</b> A token this file does not know maps to a **generic product
 * word** — `Business record`, `AI action` — never to itself. A new business module therefore shows
 * up as «Business record #42» until someone gives it a label here, which is honest but incomplete;
 * echoing `expense_claims` would be neither.
 *
 * 六问导出**只能使用**的词。
 *
 * <p><b>为什么单独一个模块，而不是内联字符串。</b> U1 的验收是「六列、**0 处内部名**」。那是
 * **整份输出**的性质，能破坏它的只有「把内部令牌翻成文字」这一处。把它收进一个模块，规则就只在一份
 * spec 里可测，而新模块的 `result_type` 也不可能悄悄出现在 CSV 里。
 *
 * <p><b>规则是 fail-closed 的。</b> 本文件不认识的令牌一律映射为**通用产品词** —— `Business
 * record`、`AI action` —— 绝不原样回显。于是新业务模块在有人给它配标签之前显示为
 * 「Business record #42」：这不完整，但是**如实**；回显 `expense_claims` 则两者都不是。
 */

import { TOOL_METADATA } from './tool-metadata';
import { AUDIT_SOURCE, AUDIT_SOURCES } from '../actor-context';
import { UNKNOWN_ROLE } from '../audit-role';
import type { ExplanationState } from './audit-explanation-state';
import type {
  TargetStatusBasis,
  TargetStatusLookupBasisView,
} from '../../governance-core/target-status';
import {
  eventAReleaseReliedOn,
  TARGET_EVENT,
} from '../../governance-core/target-event-provenance';
import type {
  ReadingApplicability,
  ReadingWarrant,
} from '../../governance-core/reading-warrant';

/**
 * `ai_tool_side_effects.result_type` → the business noun a reader uses. Ordered for the console's
 * object picker; the list is also what a reader may search by.
 *
 * `ai_tool_side_effects.result_type` → 读者口中的业务名词。顺序即控制台对象选择器的顺序；这份
 * 清单同时也是读者可按之检索的清单。
 */
const OBJECT_TYPE_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['crm_customer', 'Customer'],
  ['crm_order', 'Order'],
  ['crm_activity', 'Follow-up'],
  ['crm_task', 'Follow-up task'],
  ['crm_risk', 'Risk'],
  ['crm_opportunity', 'Opportunity'],
  ['crm_contact', 'Contact'],
  ['event', 'Event'],
  ['todo', 'Todo'],
  ['pm_project', 'Project'],
  ['pm_task', 'Project task'],
  ['pm_milestone', 'Milestone'],
  ['pm_risk', 'Project risk'],
  ['approval_request', 'Approval request'],
  ['followup_plan', 'Follow-up plan'],
  ['contract', 'Contract'],
  ['supplier', 'Supplier'],
  ['note', 'Note'],
  ['post', 'Post'],
  ['tag', 'Tag'],
  ['book', 'Book'],
  ['report', 'Report'],
  ['proxy_call', 'External system record'],
];

const OBJECT_TYPE_BY_TOKEN = new Map(OBJECT_TYPE_LABELS);

/**
 * A type this table does not name. Saying the token instead is the one thing the export may not do.
 *
 * 本表没有命名的类型。原样说出令牌，正是导出**不能**做的那件事。
 */
const GENERIC_OBJECT = 'Business record';

/** The selectable object types, in picker order. */
export function objectTypeOptions(): Array<{ value: string; label: string }> {
  return OBJECT_TYPE_LABELS.map(([value, label]) => ({ value, label }));
}

/** The business noun for a `result_type`; a generic one when it is unknown. */
export function productObjectLabel(resultType: string | null | undefined): string {
  if (!resultType) return GENERIC_OBJECT;
  return OBJECT_TYPE_BY_TOKEN.get(resultType) ?? GENERIC_OBJECT;
}

/** The Object cell: `<noun> #<business id>`, or the honest "not recorded". */
export function productObjectCell(
  effect: { resultType: string; resultId: number } | null | undefined,
): string {
  if (!effect) return 'Not recorded';
  return `${productObjectLabel(effect.resultType)} #${effect.resultId}`;
}

/**
 * `ai_audit_logs.action` in product words, for rows that name no tool. `tool_call` is not «tool
 * call» to a reader — it is an AI action; a review receipt is not an AI action at all.
 *
 * `ai_audit_logs.action` 的产品词，用于没有具名工具的行。对读者而言 `tool_call` 不是「工具调用」，
 * 而是一次 AI 动作；复核回执则根本**不是** AI 动作。
 */
const ACTION_LABELS: Readonly<Record<string, string>> = {
  chat: 'Chat',
  tool_call: 'AI action',
  tool_confirmation: 'Approval decision',
  navigate: 'Page navigation',
  plan: 'Plan',
  analyze: 'Analysis',
  knowledge: 'Knowledge update',
  delegate: 'Delegation',
  flow_node: 'Workflow step',
  login: 'Sign-in',
  error: 'Error',
  content_blocked: 'Content blocked',
  effect_revoke: 'Undo of an AI write',
  audit_review: 'Audit review receipt',
  claim_release: 'Write-hold release',
  // v1.25.0: the other ending of the same act — the target answered executed and the hold settled.
  // It is not a release, and the label says so.
  // v1.25.0：同一次动作的另一个结局 —— 目标答了 executed，占位落定。它不是释放，标签如实说出来。
  claim_settle: 'Write-hold settle',
};

const GENERIC_ACTION = 'AI action';

/**
 * Actions whose row carries a `tool` **for filtering**, but whose Action cell is the action itself:
 * the row records a decision or an undo, not a call of that tool. `claim_release` says a hold was
 * released (or that the release was refused); `effect_revoke` says an effect was undone;
 * `tool_confirmation` says a decision was made about the tool. Printing the tool's label there
 * answered "which tool" to a reader asking "what happened" — a refused release exported as
 * `Create event / Executed` (R-4 note §1.7), and an approver's click exported as `Create event /
 * Executed / <approver>` (R-8 / F-146), which reads as that person having run the business action.
 *
 * 这些动作的行会带 `tool` 供筛选，但动作列回答的是**动作本身**：行记录的是决定或撤销，不是对该
 * 工具的一次调用。`claim_release` 说的是占位被释放（或释放被拒）；`effect_revoke` 说的是副作用
 * 被撤销；`tool_confirmation` 说的是对那个工具做了一次裁决。此处显示工具标签，等于对问「发生了
 * 什么」的读者回答「哪个工具」—— 一次被拒的释放因此被导出成 `Create event / Executed`（R-4 注记
 * §1.7），一次批准点击则被导出成 `Create event / Executed / <批准人>`（R-8 / F-146），读起来像
 * 那个人跑了这笔业务动作。
 */
const ACTION_FIRST = new Set([
  'claim_release',
  'claim_settle',
  'effect_revoke',
  'audit_review',
  'tool_confirmation',
]);

/**
 * The Action cell: the tool's business label when there is one and the action is a tool call, else
 * the action kind. A tool the metadata table does not know falls back to the action kind — never to
 * the tool name.
 *
 * 动作列：一次工具调用且有工具时，用它的业务标签；否则用动作种类。元数据表不认识的工具退回动作
 * 种类 —— **绝不**退回工具名。
 */
export function productActionLabel(
  tool: string | null | undefined,
  action: string,
): string {
  if (!ACTION_FIRST.has(action) && tool) {
    const meta = TOOL_METADATA[tool];
    if (meta) return meta.label;
  }
  return ACTION_LABELS[action] ?? GENERIC_ACTION;
}

/**
 * The Result cell: the same single state the interpretation surface shows, in words. One derivation
 * (`explainState`) feeds both views, so they cannot disagree about the same event.
 *
 * 结果列：与单事件解释面**同一个**状态，只是换成词。两个视图共用 `explainState` 这一处推导，故不会
 * 对同一件事各说各的。
 */
const RESULT_LABELS: Readonly<Record<ExplanationState, string>> = {
  awaiting_confirmation: 'Awaiting confirmation',
  compensation_failed: 'Compensation failed',
  compensation_succeeded: 'Compensation succeeded',
  compensating: 'Compensating',
  executed: 'Executed',
  failed: 'Failed',
  not_executed: 'Not executed',
  rejected: 'Rejected',
  result_unknown: 'Result unknown',
};

export function productResultLabel(state: ExplanationState): string {
  return RESULT_LABELS[state] ?? 'Result unknown';
}

/**
 * The Result cell for an approval decision. A `tool_confirmation` row records how a decision ended,
 * not how a call of the tool named on it ended — the tool name is there for filtering only (the same
 * split `ACTION_FIRST` makes for the Action cell). With the tool's label gone from the Action cell,
 * the generic result words would still misread two cases: `Executed` on an approved decision ("the
 * approval ran"?) and `Rejected` on a declined one ("the decision was rejected"). So the decision's
 * own outcomes get their own words. `null` means «keep the shared derivation» — the expired window
 * is that case, and it already answers «Not executed» (nothing ran), which is the fact a reader needs.
 *
 * 审批决定的「结果」格。`tool_confirmation` 行记录的是决定怎么收场，不是对它点名的那个工具的调用
 * 怎么收场 —— 工具名只为筛选而带（与 `ACTION_FIRST` 对动作格做的同一切分）。动作格不再印工具标签
 * 之后，通用结果词仍会误读两处：批准的决定读成 `Executed`（「这次批准执行了」？），拒绝的决定读成
 * `Rejected`（「这次决定被拒了」）。故决定自己的结局用自己的一套词。`null` 表示「沿用共享推导」——
 * 窗口到期即此例，那边已经答「Not executed」（什么都没跑），正是读者要的事实。
 */
const CONFIRMATION_RESULT_LABELS: Readonly<Record<string, string>> = {
  approved: 'Approved',
  declined: 'Declined',
  pending: 'Awaiting a decision',
  // A retry was requested and this row is not its outcome; saying «Executed» would name a later row's
  // fact, and the later row may not exist yet.
  // 一次重试被请求，而这一行不是它的结局；说「Executed」等于借用后面那一行的事实，而那一行此刻可能
  // 还不存在。
  attempted: 'Result unknown',
};

/** The decision's result word, or `null` when the shared derivation should answer (e.g. `timeout`). */
export function productConfirmationResultLabel(outcome: string | null | undefined): string | null {
  return outcome ? (CONFIRMATION_RESULT_LABELS[outcome] ?? null) : null;
}

/**
 * What the evidence behind a release says about **how it knows**: the newest copied reading's kind.
 * `latest` is `null` when the row carries no copied reading; `unknown` is a copied reading whose
 * kind was not recorded (R-1: the target did not say, or the row predates the column).
 * `askUnrecorded` is the R-6b case — the target answered, but this ask's reading row was not
 * recorded, so the copied items are earlier asks and no kind describes this one.
 *
 * 释放证据说明**它是怎么知道的**：最新拷贝读数的种类。行上没有拷贝读数时 `latest` 为 `null`；
 * `unknown` 表示有读数但种类未记录（R-1：目标没说，或该行早于本列）。`askUnrecorded` 是 R-6b 的
 * 情形 —— 目标答过，但这一次询问的读数行没记下，故拷贝条目是更早的问次，没有种类能描述这一次。
 */
export interface ReadingKindFacts {
  latest: TargetStatusLookupBasisView | null;
  askUnrecorded: boolean;
  /**
   * R-15: what the copied decision says the deciding reading supports, and the scope it holds under.
   * Absent (or `null`) when the column carried no statement — the release had no deciding reading, or
   * the row predates R-15. The cell tells that apart by saying so, rather than re-deriving against a
   * tool that may have been re-pointed since the decision.
   *
   * R-15：拷贝的决定说决定读数支持什么、成立在什么范围。列里没有陈述时缺席（或 `null`）—— 这次
   * 释放没有决定读数，或该行早于 R-15。那一格如实说出来，而不是对着一个可能已被改指的工具重推。
   */
  warrant?: ReadingWarrant | null;
  applicability?: ReadingApplicability | null;
  resolvedAt?: string | null;
}

/**
 * R-15: the warrant/scope clause appended to a release row's Result cell.
 *
 * Three cases, and they are not interchangeable:
 * - a frozen statement that supports the release: list what it supports and what it does not, then
 *   the scope it holds under;
 * - a frozen statement that says the release was **not** supported: report the conflict and pick
 *   neither side — a cell that quietly printed "supports release" would outvote the record it cites;
 * - no statement at all on a row that has a reading: say it was not recorded, so the absence is not
 *   read as "nothing to say".
 *
 * R-15：追加在释放行结果格后的保证/范围从句。三种情形互不替代：支持的陈述（列出支持与不支持、
 * 再列范围）；说自己**不支持**这次释放的陈述（如实报冲突，两边都不挑）；有读数却没有陈述（说未记录，
 * 免得把缺席读成「没什么可说」）。
 */
function warrantClause(reading: ReadingKindFacts): string {
  const warrant = reading.warrant ?? null;
  if (!warrant) return '; warrant: not recorded (this row predates the statement)';
  if (!warrant.uses.release?.supported) {
    return '; warrant: conflict — the recorded warrant does not support the release it backs';
  }
  const uses = Object.values(warrant.uses);
  const supported = uses.filter((v) => v.supported).map((v) => v.use);
  const unsupported = uses.filter((v) => !v.supported).map((v) => v.use);
  let clause = `; warrant: supports ${supported.join(' and ')}`;
  if (unsupported.length > 0) clause += `, not ${unsupported.join(' or ')}`;
  const scope = reading.applicability ?? null;
  if (scope) {
    // The window and purpose are stated in words a reader can act on. The target identities (tool,
    // destination, subject id) stay out of this cell on purpose: the export's acceptance is «zero
    // internal names», and those are internal identifiers. They travel as data in the frozen column
    // and in the evidence packages; the Action and Initiator columns already say who and by which
    // tool, in product words.
    // A purpose this module has no words for is not guessed at — the cell says it cannot name it.
    // 窗口与用途用读者能据以行动的话说出。目标身份（工具、目的地、主体 id）刻意不进这一格：导出的
    // 验收是「0 内部名」，而那些是内部标识符。它们作为数据留在冻结列与证据包里；Action 与 Initiator
    // 两列已经用产品词说了「谁、用什么工具」。
    // 本模块没有其措辞的用途不去猜 —— 这一格如实说它叫不出名字。
    const purpose =
      scope.purpose === 'resolve-outcome'
        ? "resolving this write's outcome"
        : 'a purpose this export cannot name';
    clause +=
      `; scope: observed ${scope.window.observedAt} in the attempt begun ${scope.window.attemptStartedAt}, ` +
      purpose;
  }
  return clause;
}

/**
 * The Result cell. The state word stays first and unchanged; a release row whose evidence carries a
 * reading adds the kind after it, so two answers that differ only in what they were based on are
 * distinguishable **inside the exported file** — "not there now" versus "never accepted", without
 * parsing prose. It stays one column: the kind is a property of the result's evidence, not a
 * seventh question. When this ask's reading is missing, the cell says so rather than letting an
 * older reading stand in for it (R-6b).
 *
 * 结果列。状态词在前、原样不动；释放行的证据带读数时，在其后补上种类，于是两条仅「基于什么」不同的
 * 答案**在导出文件内部**即可区分 ——「现在不在」与「从未被接受」，无需解析散文。它仍是一列：种类是
 * 结果**证据**的性质，不是第七个问题。这一次询问的读数缺失时，那一格如实说出来，不让更早的读数顶替。
 *
 * <p>F-147: with the decision instant supplied, the cell reads "the newest reading **at the decision**
 * (…) is …" — a cell lifted out of the file can no longer have "newest" read as "now". The instant is
 * the row's own time, the same value the Time column shows; it is repeated here because the cell is
 * the unit people quote.
 *
 * <p>F-147：给了裁决时刻时，该格读作「the newest reading **at the decision**（…）is …」—— 从文件里
 * 单独拎出这一格，也不会把「最新」读成「现在」。时刻就是该行自己的时间（Time 列同一取值）；在这里重复
 * 一次，因为被引用的是这一格。
 */
export function productResultCell(
  state: ExplanationState,
  reading?: ReadingKindFacts | null,
  decidedAt?: string | null,
): string {
  const word = productResultLabel(state);
  if (!reading) return word;
  const decided = decidedAt ? ` (${decidedAt})` : '';
  const askMissing = reading.askUnrecorded ? '; the reading for this ask was not recorded' : '';
  if (reading.latest === null) {
    // A manual release with no reading has nothing to state a warrant about; the plain word stands.
    // 没有读数的人工释放没有可陈述保证的对象，只留状态词。
    return reading.askUnrecorded
      ? `${word} — the target answered${askMissing}${warrantClause(reading)}`
      : word;
  }
  const kind =
    reading.latest === 'current_state'
      ? 'a current-state reading'
      : reading.latest === 'receipt'
        ? 'a receipt reading'
        : null;
  if (kind === null) {
    // R-12: an undeclared kind proves neither event — say so instead of leaving it to be inferred.
    // R-12：没有声明的种类两个事件都证明不了 —— 明写出来，而不是留给读者去推。
    return reading.askUnrecorded
      ? `${word} — the newest recorded reading at the decision${decided}: kind was not recorded${askMissing}; no event is proven${warrantClause(reading)}`
      : `${word} — the newest reading at the decision${decided}: kind was not recorded; no event is proven${warrantClause(reading)}`;
  }
  // R-12: name the event the release rested on. Only a receipt proves acceptance; only a
  // current-state snapshot proves application (F-146 / F-148).
  // R-12：点名这次释放依据的是哪个事件。只有收据证明受理，只有当前状态快照证明生效。
  const event =
    eventAReleaseReliedOn(reading.latest as TargetStatusBasis) === TARGET_EVENT.ACCEPTED
      ? 'the release rested on acceptance'
      : 'the release rested on application';
  return reading.askUnrecorded
    ? `${word} — the newest recorded reading at the decision${decided} is ${kind}${askMissing}; ${event}${warrantClause(reading)}`
    : `${word} — the newest reading at the decision${decided} is ${kind}; ${event}${warrantClause(reading)}`;
}

/**
 * What the record shows about approval. `approverName` is the name snapshot carried by the
 * approver's own decision row — the same derivation the single-event read face uses; when it is
 * absent the cell says so rather than guessing.
 *
 * 记录关于批准显示什么。`approverName` 是批准人自己那条裁决行携带的姓名快照 —— 与单事件读面同一条
 * 推导；没有它就如实说没有，不去猜。
 */
export interface AuthorizationFacts {
  confirmation: {
    status: string;
    approverId?: string | null;
    approverName?: string | null;
  } | null;
  /**
   * The row itself records how a confirmation ended **without an execution**: `expired` (the window
   * closed with no decision) or `declined` (a person said no). Such a row has no write claim — the
   * claim is created when a tool executes — so there is no `authorizationRef` to follow and the
   * joined answer above is simply unavailable. `pending` is deliberately absent: a call still waiting
   * for a second approval and one whose approval was since decided look identical on this row, and
   * that is a gap to name, not to guess.
   *
   * 这一行**自己**记下一次确认**未经执行**的收场：`expired`（窗口到期、无人裁决）或 `declined`（有人
   * 拒绝）。这样的行没有写占位行 —— 占位行在工具执行时才建 —— 故没有 `authorizationRef` 可跟，上面
   * 那条联表答案根本取不到。`pending` 有意不在其中：仍在等第二人批准、与批准后来已被裁决过，在这一行
   * 上长得一模一样，那是要如实说出的缺口，不是可以猜的。
   */
  endedWithoutExecution?: 'expired' | 'declined' | null;
  /**
   * The row is itself the decision row (`action: tool_confirmation`) and its structured `outcome`
   * says a person approved or declined it. `name` is that person's username snapshot. This row does
   * **not** record whether they were the operator or a second person — only the call row's joined
   * answer can tell, from the confirmation's `approverId` — so the cell names the decider and claims
   * no role.
   *
   * 这一行**本身**就是裁决行（`action: tool_confirmation`），其结构化 `outcome` 说明有人批准或拒绝了
   * 它；`name` 是那个人的用户名快照。**这一行**并不记他是操作人本人还是第二个人 —— 只有调用行的联表
   * 答案能凭确认上的 `approverId` 分辨；故这一格**点名裁决人**，不声称角色。
   */
  decidedBy?: { outcome: 'approved' | 'declined'; name: string | null } | null;
  /** The operator's display name, when the audit row has one. */
  operatorName?: string | null;
  /** `authorization` parses to a JSON array — the deny-reasons shape. */
  denied: boolean;
  /** `authorization` parses to a JSON object — the allow-snapshot shape. */
  allowed: boolean;
}

/**
 * The Authorization cell.
 *
 * <p>The second-person case names the approver when the evidence carries the name: it is the
 * snapshot on the approver's own decision row in the same conversation, never a lookup in a user
 * table the governance database may not have, and never a guess from tool name plus timestamp.
 * When no name can be resolved — no decision row, or an account that has since been removed — the
 * cell says a **second person** decided and the name was not recorded. It never falls back to
 * «Confirmed by the operator»: the confirmation record still proves someone else decided, and
 * saying otherwise would invert the fact.
 *
 * 授权列。
 *
 * <p>第二人那一格在有姓名时**点名**：姓名取自**同一会话**中批准人自己那条裁决行的快照，既不去
 * join 治理库可能根本没有的用户表，也不按工具名加时间猜。取不到姓名时（没有裁决行，或那个账号
 * 已被删除），那一格说**是第二个人**做的决定、姓名未记录 —— 绝不回退成「本人确认」：确认记录本身
 * 已证明是别人做的决定，反过来写就是把事实说反。
 */
export function productAuthorizationLabel(facts: AuthorizationFacts): string {
  const conf = facts.confirmation;
  if (conf) {
    switch (conf.status) {
      case 'approved':
        return conf.approverId
          ? conf.approverName
            ? `Approved by ${conf.approverName}`
            : 'Second-person approval (approver name not recorded)'
          : `Confirmed by ${facts.operatorName || 'the operator'}`;
      case 'declined':
        return conf.approverId
          ? conf.approverName
            ? `Declined by ${conf.approverName}`
            : 'Declined by a second person'
          : 'Declined by the operator';
      case 'pending':
        return 'Awaiting a decision';
      case 'timeout':
        return 'Window expired without a decision';
      default:
        return 'Decision recorded';
    }
  }
  // The row's own word, before the parked snapshot. A confirmation that ended without executing is
  // unreachable through a claim (see the field above), and the allow snapshot parked on the row at
  // issue time says why the call was allowed to ask — for a write it even records that a
  // confirmation *was* required — so reading it as «not required» answers a question nobody asked.
  // These are the same sentences the joined path gives for a confirmation whose status is `timeout`
  // or `declined`, so the two routes cannot disagree about the same event.
  //
  // 行自己的词，先于签发时的快照。未经执行就收场的确认经占位行到不了（见上面的字段说明），而签发时停在
  // 行上的放行快照说明的是「凭什么允许它来问」—— 对一次写它甚至记着**需要**确认 —— 把它读成「不需要」
  // 是在回答没人问的问题。这两句正是联表路径对 `timeout` / `declined` 状态的确认给出的那两句，故两条路
  // 不会对同一件事各说各的。
  if (facts.endedWithoutExecution === 'expired') return 'Window expired without a decision';
  if (facts.endedWithoutExecution === 'declined') return 'Declined by the operator';
  // The decision row's own record: who signed it. The role — operator or second person — is not on
  // this row, so the cell names the decider and stops there; a decision with no name snapshot keeps
  // its outcome and says the name is missing rather than dropping the fact.
  //
  // 裁决行自己的记录：谁签的。角色 —— 本人还是第二人 —— 不在这行上，故这一格点名裁决人就到此为止；
  // 没有姓名快照的裁决仍说出结局，并明说姓名缺失，而不是把事实丢掉。
  if (facts.decidedBy) {
    const name = facts.decidedBy.name?.trim();
    if (facts.decidedBy.outcome === 'approved') {
      return name ? `Approved by ${name}` : 'Approved (decider name not recorded)';
    }
    return name ? `Declined by ${name}` : 'Declined (decider name not recorded)';
  }
  if (facts.denied) return 'Refused (no approval recorded)';
  if (facts.allowed) return 'Not required (trusted scope)';
  return 'Not recorded';
}

/**
 * Rows that are a person's own act rather than the assistant's. Everything else runs through the
 * assistant, which is exactly the distinction the minute says the published page could not make
 * («只显示 Admin，分不清 AI 与人»).
 *
 * 这些行是**人**自己的动作，不是助手的。其余都经助手执行 —— 正是纪要说已发布页面分不清的那条界线
 * （「只显示 Admin，分不清 AI 与人」）。
 */
const HUMAN_ONLY_ACTIONS = new Set(['audit_review', 'claim_release', 'claim_settle', 'login']);

/**
 * Channels that mean «a scheduled/background writer produced this row; nobody typed it». The token
 * itself lives in the closed set (`AUDIT_SOURCE.AUTOMATION`, `actor-context.ts`), so the writer and
 * the reader cannot drift apart on the spelling.
 *
 * <p>Why a channel and not the actor id: the audit row's `userId` is what the reader's row scope is
 * built on (`audit-reader-scope.ts`). A sweep that wrote a `system:` id would drop its row out of
 * the operator's own scope — the person could no longer find the record of their own expired
 * confirmation. Keeping `userId` theirs while the channel says «automation» is how the row stays
 * visible to them **and** stops claiming they did it.
 *
 * 表示「这一行由后台写入、没有人在那儿敲字」的频道。令牌本身在闭集里（`AUDIT_SOURCE.AUTOMATION`，
 * `actor-context.ts`），故写入方与读方不会在拼写上漂开。
 *
 * <p>为什么用频道而不是主体 id：审计行的 `userId` 正是读者行范围的依据（`audit-reader-scope.ts`）。
 * 清扫若写 `system:` 的 id，就会把自己的行挪出操作人本人的范围 —— 那个人再也找不到自己那条确认到期的
 * 记录。让 `userId` 仍属于他、由频道说明「自动化」，行既留在他看得见的地方，**又**不再声称是他做的。
 */
const AUTOMATION_SOURCES = new Set<string>([AUDIT_SOURCE.AUTOMATION]);

/**
 * The Initiated-by cell: the person, plus whether the action ran through the assistant or was their
 * own direct act. A delegated agent execution is a third state and says so.
 *
 * <p>A row written by a system principal has no username snapshot and never will — nobody typed it.
 * Saying «Not recorded» is true but treats a known fact as a gap; the actor kind is known from the
 * id's `system:` namespace, so the cell says the act was automated. It never prints the id itself:
 * that token is an internal name, and this export has none.
 *
 * 发起人列：人 + 这次动作是经助手执行，还是本人的直接动作。代理执行是第三种，并如实说出来。
 *
 * <p>由系统主体写下的行没有、也不会有用户名快照 —— 没有人在那儿敲字。说「未记录」是真的，却把一个
 * 已知事实说成缺口；主体的种类从 id 的 `system:` 命名空间就能知道，故这一格说这次动作是自动的。
 * 它绝不打印 id 本身：那是内部名，而本导出一处都没有。
 */
export function productInitiatorLabel(row: {
  username?: string | null;
  userId?: string | null;
  action: string;
  agentId?: string | null;
  source?: string | null;
  triggerUserId?: string | null;
  /** R-17: the recorded executor id, so a known automation job can be named without printing it. */
  executorAgentId?: string | null;
}): string {
  // R-16 slice 2a: a recorded trigger wins. It names a person only when it is the row's owner —
  // this export holds one name snapshot (the owner's), so another id has no name to print.
  //
  // R-16 分段 2a：记下的触发者优先。只有当触发者就是行归属时才能印出名字 —— 本导出只有归属人的姓名
  // 快照，别的 id 没有名字可印。
  const trigger = row.triggerUserId?.trim();
  // A recorded unknown is a fact, not a missing value: someone looked and could not name the
  // requester. It must not fall through to the channel/name reading — on a human channel that path
  // prints the record owner, i.e. hands the owner a visitor badge for someone else's request.
  // Automation keeps its channel reading: the sweep writes `unknown` + `automation`, and «nobody
  // typed this» is the fact the channel states there.
  //
  // 记录在案的「未知」是一条事实，不是一个缺失值：有人看过，只是说不出是谁。它绝不落回频道／姓名读法 ——
  // 在人类频道上，那条路会印出**记录归属人**，等于给归属人挂上一张别人的访客牌。自动化频道保留其频道
  // 读法：清扫写的就是 `unknown` + `automation`，那里「没有人在敲字」正是频道陈述的事实。
  if (trigger === UNKNOWN_ROLE) {
    return row.source && AUTOMATION_SOURCES.has(row.source)
      ? automatedInitiatorLabel(row.executorAgentId)
      : 'Not recorded';
  }
  if (trigger) {
    if (trigger.startsWith('system:')) {
      return automatedInitiatorLabel(row.executorAgentId ?? trigger);
    }
    if (row.userId == null || trigger !== row.userId) return 'Not recorded';
    const triggeredName = row.username?.trim();
    if (!triggeredName) return 'Not recorded';
    if (row.agentId) return `${triggeredName} (through the AI assistant, delegated)`;
    if (HUMAN_ONLY_ACTIONS.has(row.action)) return `${triggeredName} (directly)`;
    return `${triggeredName} (through the AI assistant)`;
  }
  // Fallback — the pre-slice reading, unchanged for rows whose trigger column is NULL.
  // 回落 —— 分段前的读法，trigger 列为 NULL 的行行为不变。
  // Checked before the name: an automated row may still carry the operator's name snapshot and id —
  // the sweep keeps both so the row stays inside that person's read scope. Neither makes the person
  // the initiator; the channel does say who wrote it, so the cell names the act and never them.
  //
  // 先于姓名判断：自动行仍可带操作人的姓名快照与 id —— 清扫保留两者，正是为了让行留在这个人的读取
  // 范围里。两者都不使这个人成为发起人；是频道说明了行是谁写的，故这一格说的是**动作**，绝不点名。
  if (row.source && AUTOMATION_SOURCES.has(row.source)) {
    return automatedInitiatorLabel(row.executorAgentId);
  }
  // Fail closed on a channel this export does not recognise: a typo at a call site must not fall
  // through to the name branch and re-print a person for an automated act. Losing a name is the
  // cheaper error.
  //
  // 认不出的频道一律失败关闭：调用点拼错不能落回姓名分支、为自动动作重印一个人。少一个名字，
  // 比错记一个人便宜。
  if (row.source && !AUDIT_SOURCES.has(row.source)) return 'Not recorded';
  const name = row.username?.trim();
  if (!name) {
    return row.userId?.startsWith('system:')
      ? automatedInitiatorLabel(row.executorAgentId ?? row.userId)
      : 'Not recorded';
  }
  if (row.agentId) return `${name} (through the AI assistant, delegated)`;
  if (HUMAN_ONLY_ACTIONS.has(row.action)) return `${name} (directly)`;
  return `${name} (through the AI assistant)`;
}

/**
 * The six column headers, in the minute's order: 时间 / 动作 / 结果 / 对象 / 授权 / 发起人.
 *
 * 六个列头，按纪要顺序：时间 / 动作 / 结果 / 对象 / 授权 / 发起人。
 */
/**
 * R-16: the two role columns an export may opt into (`includeRoles=1`). They are **not** part of the
 * six answers: the six are the product's fixed question set, and a caller who needs the roles asks
 * for them explicitly rather than changing what every existing download contains.
 *
 * R-16：导出可选带上两列角色（`includeRoles=1`）。它们**不属于**六问 —— 六问是产品固定的问题集，
 * 需要角色的调用方显式索取，而不是悄悄改变每一份已有下载的内容。
 */
export const ANSWER_ROLE_HEADERS: readonly string[] = ['Approver', 'Executor'];

/**
 * R-19: a third opt-in column, also under `includeRoles=1`: the authority the row ran under — the
 * governance-policy revision frozen in the row's allow snapshot. A reader holding only a CSV could
 * not answer «under which rules did this run»; the revision was in the data but on no column. It is
 * not part of the six answers for the same reason the roles are not.
 *
 * R-19：第三列可选列，同样在 `includeRoles=1` 之下：这一行运行时所依据的权限 —— 冻结在放行快照里的
 * 治理策略修订号。只拿着一份 CSV 的读者无法回答「这是按哪一版规则跑的」；修订号本就在数据里，却不
 * 在任何一列上。它不属于六问，理由与角色列相同。
 */
export const ANSWER_AUTHORITY_HEADER = 'Authority';

/**
 * The shape `policyRevisionOf` writes: twelve lowercase hex. Anything else is not echoed — the cell
 * says «Not recorded» instead of trusting a field called `revision` to be one.
 *
 * `policyRevisionOf` 写出的形状：12 位小写十六进制。其余一律不回显 —— 那一格说「Not recorded」，
 * 而不是因为字段名叫 `revision` 就相信它真的是修订号。
 */
const POLICY_REVISION_PATTERN = /^[0-9a-f]{12}$/;

/**
 * The Authority cell: `policy <revision>` when the row's allow snapshot froze one, else
 * «Not recorded». Read as JSON data from the `authorization` column — never as prose, and never
 * from the current policy (which may be a later revision than the one that authorized this row).
 *
 * 权限列：行的放行快照冻结了修订号时写 `policy <revision>`，否则「Not recorded」。从 `authorization`
 * 列按 JSON 数据读 —— 绝不读散文，也绝不读**当前**策略（它可能早已不是授权这一行的那一版）。
 */
export function productAuthorityCell(authorization: string | null | undefined): string {
  if (!authorization) return 'Not recorded';
  try {
    const parsed: unknown = JSON.parse(authorization);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'Not recorded';
    const policy = (parsed as { policy?: unknown }).policy;
    if (!policy || typeof policy !== 'object') return 'Not recorded';
    const revision = (policy as { revision?: unknown }).revision;
    return typeof revision === 'string' && POLICY_REVISION_PATTERN.test(revision)
      ? `policy ${revision}`
      : 'Not recorded';
  } catch {
    return 'Not recorded';
  }
}

/** What carried the row out, as a product word. Unknown stays «Not recorded», never a guess. */
const EXECUTOR_LABELS: Record<string, string> = {
  person: 'Person',
  agent: 'AI assistant',
  service: 'Service callback',
  scheduler: 'Automated',
};

/**
 * R-17 (F-161): known automation jobs, as product words. Keyed by the executor id the writer
 * recorded off-chain (`executorAgentId`), never by the action — two jobs may produce the same
 * action. An id that is not listed here keeps the bare «Automated»: naming a job we cannot
 * recognise would be a guess, and the token itself never reaches the export (zero internal names).
 *
 * R-17（F-161）：已知的自动化任务，用产品词表示。键是写入侧记在链外的执行方 id
 * （`executorAgentId`），不是动作 —— 两个任务可能产生同一个动作。未登记的 id 只保留「Automated」：
 * 认不出名字就不猜，而令牌本身绝不进导出（零内部名）。
 */
const AUTOMATION_JOB_LABELS: Readonly<Record<string, string>> = {
  'system:sweep': 'expiry sweep',
  
};

/**
 * The initiator word for an automation row: «Automated (expiry sweep)» when the recorded executor is
 * a job this export can name, «Automated» otherwise. Never the executor token itself.
 *
 * 自动化行的发起人词：记录的执行方是本导出认得的任务时写「Automated (expiry sweep)」，否则只写
 * 「Automated」。绝不回显执行方令牌。
 */
export function automatedInitiatorLabel(executorAgentId?: string | null): string {
  const job = executorAgentId ? AUTOMATION_JOB_LABELS[executorAgentId] : undefined;
  return job ? `Automated (${job})` : 'Automated';
}

/**
 * R-16: the executor column. `kind` is written once at the write side (`executorKindFor`); readers
 * never derive it from the channel. An unknown or absent kind is «Not recorded» — the same stance as
 * every other cell here: a gap is said, not filled.
 *
 * R-16：执行方那一列。`kind` 在写入侧算一次（`executorKindFor`），读面绝不从频道推。未知或缺席一律
 * 「Not recorded」—— 与这里每一格同一立场：缺口就说缺口，不填。
 */
export function productExecutorLabel(kind?: string | null): string {
  return (kind && EXECUTOR_LABELS[kind]) ?? 'Not recorded';
}

export const ANSWER_HEADERS: readonly string[] = [
  // The clock is named: the console renders local time, and an export that silently means UTC is a
  // way to disagree with the screen while both look right.
  // 钟面写明白：控制台显示本地时间，一份悄悄按 UTC 的导出，是让两边看起来都对却对不上的办法。
  'Time (UTC)',
  'Action',
  'Result',
  'Object',
  'Authorization',
  'Initiated by',
];
