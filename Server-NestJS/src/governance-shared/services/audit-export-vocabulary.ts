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
import type { ExplanationState } from './audit-explanation-state';
import type { TargetStatusLookupBasisView } from '../../governance-core/target-status';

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
};

const GENERIC_ACTION = 'AI action';

/**
 * Actions whose row carries a `tool` **for filtering**, but whose Action cell is the action itself:
 * the row records a decision or an undo, not a call of that tool. `claim_release` says a hold was
 * released (or that the release was refused); `effect_revoke` says an effect was undone. Printing
 * the tool's label there answered "which tool" to a reader asking "what happened" — a refused
 * release exported as `Create event / Executed` (R-4 note §1.7).
 *
 * 这些动作的行会带 `tool` 供筛选，但动作列回答的是**动作本身**：行记录的是决定或撤销，不是对该
 * 工具的一次调用。`claim_release` 说的是占位被释放（或释放被拒）；`effect_revoke` 说的是副作用
 * 被撤销。此处显示工具标签，等于对问「发生了什么」的读者回答「哪个工具」—— 一次被拒的释放因此
 * 被导出成 `Create event / Executed`（R-4 注记 §1.7）。
 */
const ACTION_FIRST = new Set(['claim_release', 'effect_revoke', 'audit_review']);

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
 */
export function productResultCell(
  state: ExplanationState,
  reading?: ReadingKindFacts | null,
): string {
  const word = productResultLabel(state);
  if (!reading) return word;
  const askMissing = reading.askUnrecorded ? '; the reading for this ask was not recorded' : '';
  if (reading.latest === null) {
    return reading.askUnrecorded
      ? `${word} — the target answered${askMissing}`
      : word;
  }
  const kind =
    reading.latest === 'current_state'
      ? 'a current-state reading'
      : reading.latest === 'receipt'
        ? 'a receipt reading'
        : null;
  if (kind === null) {
    return reading.askUnrecorded
      ? `${word} — the newest recorded reading's kind was not recorded${askMissing}`
      : `${word} — the newest reading's kind was not recorded`;
  }
  return reading.askUnrecorded
    ? `${word} — the newest recorded reading is ${kind}${askMissing}`
    : `${word} — the newest reading is ${kind}`;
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
const HUMAN_ONLY_ACTIONS = new Set(['audit_review', 'claim_release', 'login']);

/**
 * The `source` value a background task writes when **it**, not a person, produced the row. The
 * writer imports this token, so the two sides cannot drift apart on the spelling.
 *
 * <p>Why a channel and not the actor id: the audit row's `userId` is what the reader's row scope is
 * built on (`audit-reader-scope.ts`). A sweep that wrote a `system:` id would drop its row out of
 * the operator's own scope — the person could no longer find the record of their own expired
 * confirmation. Keeping `userId` theirs while the channel says «automation» is how the row stays
 * visible to them **and** stops claiming they did it.
 *
 * 后台任务（而不是某个人）产出该行时写下的 `source` 取值。写入方 import 这个令牌，故两侧不会在拼写上
 * 漂开。
 *
 * <p>为什么用频道而不是主体 id：审计行的 `userId` 正是读者行范围的依据（`audit-reader-scope.ts`）。
 * 清扫若写 `system:` 的 id，就会把自己的行挪出操作人本人的范围 —— 那个人再也找不到自己那条确认到期的
 * 记录。让 `userId` 仍属于他、由频道说明「自动化」，行既留在他看得见的地方，**又**不再声称是他做的。
 */
export const AUTOMATION_SOURCE = 'automation';

/** Channels that mean «a scheduled/background writer produced this row; nobody typed it». */
const AUTOMATION_SOURCES = new Set([AUTOMATION_SOURCE]);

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
}): string {
  // Checked before the name: an automated row may still carry the operator's name snapshot and id —
  // the sweep keeps both so the row stays inside that person's read scope. Neither makes the person
  // the initiator; the channel does say who wrote it, so the cell names the act and never them.
  //
  // 先于姓名判断：自动行仍可带操作人的姓名快照与 id —— 清扫保留两者，正是为了让行留在这个人的读取
  // 范围里。两者都不使这个人成为发起人；是频道说明了行是谁写的，故这一格说的是**动作**，绝不点名。
  if (row.source && AUTOMATION_SOURCES.has(row.source)) return 'Automated';
  const name = row.username?.trim();
  if (!name) {
    return row.userId?.startsWith('system:') ? 'Automated' : 'Not recorded';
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
