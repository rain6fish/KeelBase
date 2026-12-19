// SPDX-License-Identifier: Apache-2.0

/**
 * One table of what each tool *means* in business language, and the views derived from it.
 *
 * Two tables expressed the same tools and had drifted: `ai-feature-map`'s TOOL_LABELS carried labels
 * for four names that no tool has (`query_contacts`, `query_opportunities`, `query_user_stats`,
 * `summarize_customer` — the real tools are `query_customer_contacts`,
 * `query_customer_opportunities`, `get_user_stats`, `summarize_customer_360`), while twelve real
 * tools had no label at all; and `ai-business-event`'s TOOL_EVENTS was a second, hand-maintained
 * list of the same tools, overlapping but not equal.
 *
 * So the facts live here once, keyed by tool name — and the i18n key is **derived**
 * (`ai.tool.<camelCase(name)>`), never written down, because a hand-written key is one more thing
 * that can disagree with the name it sits next to.
 *
 * 一张表说明每个工具在业务语言里**是什么**，各消费方从中派生。
 *
 * 过去两张表表达同一批工具，且已漂移：`ai-feature-map` 的 TOOL_LABELS 给四个**不存在**的工具名
 * 留了标签（`query_contacts` / `query_opportunities` / `query_user_stats` / `summarize_customer`
 * —— 真名是 `query_customer_contacts` / `query_customer_opportunities` / `get_user_stats` /
 * `summarize_customer_360`），而有 **12 个真工具没有标签**；`ai-business-event` 的 TOOL_EVENTS
 * 是同一批工具的第二份手抄，有重叠但不相等。
 *
 * 所以事实只此一份、按工具名索引 —— 而 i18n key **机械派生**（`ai.tool.<camelCase(工具名)>`），
 * 不写下来：手写的 key 只是又一个可能与它旁边的工具名对不上的东西。
 */

export interface ToolMetadata {
  /** 英文兜底标签（前端没有对应 i18n 条目时显示）。 */
  label: string;
  /** 该工具写成的业务事件名；只读工具没有。 */
  event?: string;
  /**
   * 本仓**未注册**的工具名（B 路径代理 / 外部系统）—— 名字由对方定义。
   * 完备性闸只对未标记项断言「必须是已注册工具」，标记项免检（否则会把真实的外部工具判成死条目）。
   */
  external?: true;
}

export const TOOL_METADATA: Readonly<Record<string, ToolMetadata>> = {
  // AI CRM
  query_customers: { label: 'Query customers' },
  query_customer_orders: { label: 'Query customer orders' },
  query_customer_activities: { label: 'Query customer activities' },
  query_customer_contacts: { label: 'Query contacts' },
  query_customer_opportunities: { label: 'Query opportunities' },
  summarize_customer_360: { label: 'Summarize customer' },
  analyze_customer_risk: { label: 'Analyze customer risk', event: 'CustomerRiskAssessed' },
  analyze_sales_pipeline: { label: 'Analyze sales pipeline' },
  detect_idle_customers: { label: 'Detect idle customers' },
  create_followup_task: { label: 'Create follow-up task', event: 'FollowupTaskCreated' },
  create_followup_plan: { label: 'Create follow-up plan', event: 'FollowupPlanCreated' },
  query_followup_plans: { label: 'Query follow-up plans' },
  // No event: R5 (delete-customer.tool.ts) is blocked outright, so this path never runs and an
  // event for it would never fire.
  // 无事件：R5（delete-customer.tool.ts）恒定阻断 —— 这条路不会执行，给它写事件也永不触发。
  delete_customer: { label: 'Delete customer' },
  // AI Project
  query_projects: { label: 'Query projects' },
  query_project_tasks: { label: 'Query project tasks' },
  analyze_project_risk: { label: 'Analyze project risk', event: 'ProjectRiskAssessed' },
  create_project_task: { label: 'Create project task', event: 'ProjectTaskCreated' },
  create_project_with_tasks: { label: 'Create project with tasks', event: 'ProjectCreated' },
  // AI Approval
  query_approval_requests: { label: 'Query approval requests' },
  query_approval_policies: { label: 'Query approval policies' },
  submit_approval_request: { label: 'Submit approval request', event: 'ApprovalSubmitted' },
  review_approval_request: { label: 'Review approval request', event: 'ApprovalReviewed' },
  // 通用 / general
  query_events: { label: 'Query events' },
  query_events_by_keyword: { label: 'Search events' },
  count_events_by_status: { label: 'Count events by status' },
  create_event: { label: 'Create event', event: 'EventCreated' },
  create_todo: { label: 'Create todo', event: 'TodoCreated' },
  get_user_stats: { label: 'Query user stats' },
  query_org_members: { label: 'Query org members' },
  query_org_tasks: { label: 'Query org tasks' },
  query_org_availability: { label: 'Check availability' },
  query_books: { label: 'Query books' },
  create_book: { label: 'Create book', event: 'BookCreated' },
  query_contracts: { label: 'Query contracts' },
  create_contract: { label: 'Create contract', event: 'ContractCreated' },
  query_notes: { label: 'Query notes' },
  create_note: { label: 'Create note', event: 'NoteCreated' },
  query_posts: { label: 'Query posts' },
  create_post: { label: 'Create post', event: 'PostCreated' },
  query_reports: { label: 'Query reports' },
  create_report: { label: 'Create report', event: 'ReportCreated' },
  query_suppliers: { label: 'Query suppliers' },
  create_supplier: { label: 'Create supplier', event: 'SupplierCreated' },
  query_tags: { label: 'Query tags' },
  create_tag: { label: 'Create tag', event: 'TagCreated' },
  // No event: R1 dry-run (create-module.tool.ts declares no side effect) — not a write action, so
  // there is no business event to name.
  // 生成模块与导航 / generated module and navigation
  // 无事件：R1 dry-run（create-module.tool.ts 声明无副作用）—— 不是写动作，没有业务事件可命名。
  create_module: { label: 'Create module' },
  create_module_apply: { label: 'Apply generated module', event: 'ModuleApplied' },
  navigate_page: { label: 'Navigate page' },
  navigate_admin_page: { label: 'Navigate admin page' },
  web_search: { label: 'Web search' },
  generate_image: { label: 'Generate image' },
  // Generated modules. They were registered and visible through `/ai/tools` while missing from this
  // table, so an audit row about one of them rendered as a bare tool name. Nothing caught it: the
  // label gate walks metadata → dictionaries and never the reverse. `check-audit-vocabulary.mjs` now
  // walks that reverse direction.
  // No `event`: whether a generated module's write should name a business event is a separate
  // question, not decided here — this change adds labels only.
  // 生成模块。它们注册了、在 `/ai/tools` 里看得见，却不在本表里，于是关于它们的审计行渲染成裸工具名。
  // 没有任何东西拦得住：标签闸走的是「元数据 → 字典」，从不往回走。现在由
  // `check-audit-vocabulary.mjs` 走那个反方向。
  // 无 `event`：生成模块的写要不要命名一个业务事件是另一个问题，不在此决定 —— 本次只补标签。
  query_asset_loans: { label: 'Query asset loans' },
  create_asset_loan: { label: 'Create asset loan', event: 'AssetLoanCreated' },
  query_inventory_movements: { label: 'Query inventory movements' },
  create_inventory_movement: { label: 'Create inventory movement', event: 'InventoryMovementCreated' },
  query_leave_requests: { label: 'Query leave requests' },
  create_leave_request: { label: 'Create leave request', event: 'LeaveRequestCreated' },
  query_point_records: { label: 'Query point records' },
  create_point_record: { label: 'Create point record', event: 'PointRecordCreated' },
  query_points_ledgers: { label: 'Query points ledgers' },
  create_points_ledger: { label: 'Create points ledger', event: 'PointsLedgerCreated' },
  query_site_visit_requests: { label: 'Query site visit requests' },
  create_site_visit_request: { label: 'Create site visit request', event: 'SiteVisitRequestCreated' },
  // 外部（B 路径代理）：名字来自目标系统，本仓不注册
  update_customer_status: { label: 'Update customer status', event: 'CustomerStatusUpdated', external: true },
};

/** `create_followup_task` → `createFollowupTask`（与前端 `toolKey` 同一约定）。 */
export function toolLabelKey(toolName: string): string {
  return `ai.tool.${toolName.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}`;
}
