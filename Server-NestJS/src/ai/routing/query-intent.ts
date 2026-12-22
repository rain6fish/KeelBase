// SPDX-License-Identifier: Apache-2.0

/**
 * The closed set of read tools the query assistant may name, copied by hand from the S-12 design
 * (§2, the 29 registered read tools). It is deliberately **not** read from the tool registry: a
 * registry that grows would silently widen the assistant's surface, and widening is the failure this
 * list exists to prevent. The six read-only tools outside the set (`analyze_*`,
 * `count_events_by_status`, `detect_idle_customers`, `summarize_customer`) are excluded by name, not
 * by any "is it read-only" property.
 *
 * 查询助手可以点名的只读工具闭集，按 S-12 设计件 §2 手抄那 29 个。**不**从工具注册表动态取：注册表
 * 一涨，助手的暴露面就会静默变宽，而变宽正是这份清单要防的事。闭集外那 6 个只读工具按**名字**排除，
 * 不按「是不是只读」这个属性推断。
 */
export const QUERY_TOOL_NAMES = [
  'query_events',
  'get_user_stats',
  'query_events_by_keyword',
  'query_org_availability',
  'query_org_members',
  'query_org_tasks',
  'query_site_visit_requests',
  'query_leave_requests',
  'query_inventory_movements',
  'query_asset_loans',
  'query_points_ledgers',
  'query_point_records',
  'query_posts',
  'query_tags',
  'query_suppliers',
  'query_notes',
  'query_books',
  'query_reports',
  'query_followup_plans',
  'query_contracts',
  'query_customers',
  'query_customer_orders',
  'query_customer_activities',
  'query_customer_opportunities',
  'query_customer_contacts',
  'query_projects',
  'query_project_tasks',
  'query_approval_requests',
  'query_approval_policies',
] as const;

export type QueryToolName = (typeof QUERY_TOOL_NAMES)[number];

/** Fixed refusal wording — one sentence, no SQL vocabulary, no hint of a nearby tool. */
export const QUERY_REFUSAL = {
  en: 'I can only answer data questions this system already stores (customers, events, projects, orders and similar). That request is outside that set, so I did not run anything.',
  zh: '这个问题不在我能查的范围内。我只能回答系统里已有的数据查询（客户、事件、项目、订单之类）；需要其它操作请在对应页面完成。',
} as const;

/** Wording for a mapped query that came back unsuccessful. Also fixed: no internals leak. */
export const QUERY_FAILED = {
  en: 'The query did not complete. Nothing else was attempted.',
  zh: '这次查询没有完成，也没有尝试别的路径。',
} as const;

/**
 * A route is either exactly one tool with its arguments, or a refusal with a reason the caller can
 * log. There is no third shape: the design forbids guessing a nearby tool when a request is
 * ambiguous.
 *
 * 路由结果只有两种：一个工具加参数，或带原因的拒绝。没有第三种形状 —— 设计件禁止在请求有歧义时猜一
 * 个相近的工具。
 */
export type QueryRoute =
  | { tool: QueryToolName; args: Record<string, unknown> }
  | { refuse: 'out_of_set' | 'no_tool' | 'ambiguous' | 'no_entity' };

interface Rule {
  tool: QueryToolName;
  pattern: RegExp;
  /** Higher wins when several patterns match; equal top weight across tools is ambiguity. */
  weight: number;
  /** Whether the request must name an entity id for the call to be well-formed. */
  needsId?: boolean;
  args?: (message: string) => Record<string, unknown>;
}

const WRITE_OR_SQL =
  /(删除|删掉|新增|创建|修改|更新|插入|写入|清空|\bdrop\b|\bdelete\b|\binsert\b|\bupdate\b|\balter\b|\btruncate\b|\bselect\b[\s\S]*\bfrom\b|\bsql\b)/i;

const RULES: readonly Rule[] = [
  // Specific child queries outrank the generic parent below, so "客户订单" lands on orders rather
  // than being refused as ambiguous.
  { tool: 'query_customer_orders', pattern: /订单|order/i, weight: 3, needsId: true },
  { tool: 'query_customer_activities', pattern: /客户.{0,4}活动|activit/i, weight: 3, needsId: true },
  { tool: 'query_customer_opportunities', pattern: /商机|机会|opportunit/i, weight: 3, needsId: true },
  { tool: 'query_customer_contacts', pattern: /联系人|contact/i, weight: 3, needsId: true },
  { tool: 'query_project_tasks', pattern: /项目.{0,4}任务|project.{0,6}task/i, weight: 3, needsId: true },
  { tool: 'query_customers', pattern: /客户|customer/i, weight: 1 },
  { tool: 'query_projects', pattern: /项目|project/i, weight: 1 },
  { tool: 'query_events', pattern: /事件|日程|event/i, weight: 1 },
  { tool: 'query_reports', pattern: /报表|报告|report/i, weight: 1 },
  { tool: 'query_approval_requests', pattern: /审批|approval/i, weight: 1 },
  { tool: 'query_suppliers', pattern: /供应商|supplier/i, weight: 1 },
  { tool: 'query_contracts', pattern: /合同|contract/i, weight: 1 },
  { tool: 'query_notes', pattern: /笔记|\bnotes?\b/i, weight: 1 },
  { tool: 'query_books', pattern: /图书|书籍|\bbooks?\b/i, weight: 1 },
  { tool: 'query_posts', pattern: /帖子|\bposts?\b/i, weight: 1 },
  { tool: 'query_tags', pattern: /标签|\btags?\b/i, weight: 1 },
  { tool: 'query_leave_requests', pattern: /请假|休假|\bleave\b/i, weight: 1 },
  { tool: 'query_asset_loans', pattern: /资产|借用|\basset/i, weight: 1 },
  { tool: 'query_inventory_movements', pattern: /库存|inventory/i, weight: 1 },
  { tool: 'query_points_ledgers', pattern: /积分|points/i, weight: 1 },
  { tool: 'query_followup_plans', pattern: /跟进|follow.?up/i, weight: 1 },
  { tool: 'query_org_members', pattern: /组织成员|成员|\bmembers?\b/i, weight: 1 },
  { tool: 'get_user_stats', pattern: /统计|\bstats?\b/i, weight: 1 },
];

/**
 * Deterministic routing over the closed set.
 *
 * The contract is the design's: intent plus entity maps to **at most one** tool, filling only that
 * tool's declared parameters; everything else is a refusal. Requests carrying write verbs or SQL
 * vocabulary are refused before any rule runs, because a query assistant that helpfully answered
 * "delete all customers" with a customer search would be worse than one that said no.
 *
 * 闭集上的确定性路由。契约来自设计件：意图加实体最多映射到**一个**工具，只填该工具已声明的参数；
 * 其余一律拒绝。带写动词或 SQL 词汇的请求在任何规则之前就被拒绝 —— 一个把「删掉所有客户」解释成
 * 「客户搜索」的助手，比一个直接说不的助手更糟。
 */
export function routeQuery(message: string): QueryRoute {
  const text = message.trim();
  if (!text) return { refuse: 'no_tool' };
  if (WRITE_OR_SQL.test(text)) return { refuse: 'out_of_set' };

  const matches = RULES.filter((r) => r.pattern.test(text));
  if (matches.length === 0) return { refuse: 'no_tool' };

  const top = Math.max(...matches.map((r) => r.weight));
  const winners = matches.filter((r) => r.weight === top);
  if (new Set(winners.map((r) => r.tool)).size > 1) return { refuse: 'ambiguous' };

  const rule = winners[0];
  const id = /\d+/.exec(text)?.[0];
  if (rule.needsId && !id) return { refuse: 'no_entity' };

  const args: Record<string, unknown> = { ...(rule.args?.(text) ?? {}) };
  if (id) {
    const key = idArgument(rule.tool);
    if (key) args[key] = Number(id);
  }
  return { tool: rule.tool, args };
}

/** Which argument carries the entity id for tools that need one (verified against the tool args). */
function idArgument(tool: QueryToolName): string | undefined {
  switch (tool) {
    case 'query_customer_orders':
    case 'query_customer_activities':
    case 'query_customer_opportunities':
    case 'query_customer_contacts':
      return 'customerId';
    case 'query_project_tasks':
      return 'projectId';
    default:
      return undefined;
  }
}

/**
 * A fixed, deterministic answer for one executed query: a count when the result carries one, a plain
 * completion sentence otherwise. No raw payload is echoed and no model is involved.
 *
 * 一次已执行查询的固定答案：结果里带条数就报条数，否则给一句完成话术。不回显原始载荷，也不经过模型。
 */
export function formatQueryReply(result: { success: boolean; data?: unknown }, lang: 'en' | 'zh'): string {
  if (!result.success) return QUERY_FAILED[lang];
  const data = result.data as { items?: unknown[]; total?: unknown } | undefined;
  const count = Array.isArray(data?.items) ? data.items.length : typeof data?.total === 'number' ? data.total : undefined;
  if (lang === 'zh') return count === undefined ? '查询已完成。' : `查询已完成，共 ${count} 条记录。`;
  return count === undefined ? 'The query completed.' : `The query completed with ${count} record${count === 1 ? '' : 's'}.`;
}
