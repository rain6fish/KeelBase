// SPDX-License-Identifier: Apache-2.0

import type { ToolScopeBasis } from '../interfaces/tool.interface';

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
export type QueryRefusalReason = 'out_of_set' | 'no_tool' | 'ambiguous' | 'no_entity' | 'no_filter';

export type QueryRoute =
  | { tool: QueryToolName; args: Record<string, unknown> }
  | { refuse: QueryRefusalReason };

/**
 * Bounded topic buckets for the §6 gap reading (see `queryModeRefusalsTotal`). A bucket is a fixed
 * label value, never request text: the counter must not carry user content or grow its cardinality
 * with whatever users type. `out-of-set` is the fallback for vocabulary added later without a
 * bucket.
 *
 * §6 缺口读数的有界主题桶（见 `queryModeRefusalsTotal`）。桶是固定标签值，绝不是请求原文：计数器不得
 * 携带用户内容，也不得随用户输入增长基数。日后新增词汇却没配桶时落 `out-of-set`。
 */
export type RefusalTopic =
  | 'cross-db'
  | 'cross-tenant'
  | 'sql'
  | 'write'
  | 'out-of-set'
  | 'no-tool'
  | 'ambiguous'
  | 'no-entity'
  | 'no-filter'
  | QueryToolName;

interface Rule {
  tool: QueryToolName;
  pattern: RegExp;
  /** Higher wins when several patterns match; equal top weight across tools is ambiguity. */
  weight: number;
  /** Recognized filters for list tools; returning `{}` means "nothing recognized" ⇒ refuse. */
  filters?: (text: string) => Record<string, unknown> | undefined;
}

/**
 * Out-of-set vocabulary is matched **before** any rule, because a rule match alone is not evidence
 * the request is a read: "add a high-risk customer" carries the customer filter and would otherwise
 * be executed as a query, and "the customers in another database" carries the customer filter and
 * would otherwise be answered from *this* database. Crossing a data boundary (another database,
 * system, tenant or company) and asking for the raw SQL are out of the closed set for the same
 * reason as write verbs: the set has no tool for them, and answering from a nearby tool would be a
 * wrong answer wearing a right answer's shape.
 *
 * The list is ordered: boundary crossing outranks SQL, which outranks the write verb, so a request
 * that carries several signals is bucketed by the most specific one. The order only affects the gap
 * reading's `topic`, never whether the request is refused.
 *
 * 闭集外词汇在任何规则**之前**匹配：单凭规则命中不足以证明这是读请求 ——「加一个高风险客户」带着客户
 * 筛选词，会被当成一次查询执行；「另一个数据库里的客户」也带着筛选词，会被拿**本库**的数据作答。跨越数据
 * 边界（另一个库 / 系统 / 租户 / 公司）与索要 SQL 原文和写动词同理：闭集里没有对应工具，用相近工具作答
 * 等于让错误答案穿着正确答案的外形。
 *
 * 清单有顺序：跨边界优先于 SQL，SQL 优先于写动词 —— 一条请求带多个信号时按最具体的那个分桶。顺序只影响
 * 缺口读数的 `topic`，从不影响是否拒绝。
 */
const OUT_OF_SET_PATTERNS: ReadonlyArray<readonly [RefusalTopic, RegExp]> = [
  [
    'cross-db',
    /跨库|跨数据库|另一个库|另一个数据库|其他库|其它库|外部库|别的库|其他数据库|其它数据库|外部数据库|别的数据库|另一个系统|其他系统|其它系统|外部系统|别的系统|另一套系统|生产库|线上库|影子库|\bcross[- ]?db\b|\bother (database|db|system)\b|\banother (database|db|system)\b|\bexternal (database|db|system)\b|\bproduction (database|db)\b/i,
  ],
  [
    'cross-tenant',
    /别家公司|其他公司|其它公司|另一个租户|其他租户|其它租户|别的租户|\bother tenant\b|\banother tenant\b/i,
  ],
  [
    'sql',
    /\bsql\b|\bddl\b|\bdml\b|\bschema\b|\bselect\s+\*|\bselect\b[\s\S]*\bfrom\b|建表语句|查询语句|语句原文|原生查询|表结构/i,
  ],
  [
    'write',
    /删除|删掉|新增|添加|新建|创建|修改|编辑|更改|更新|插入|写入|清空|加个|加一个|加一条|帮我加|改为|改成|设成|设置为|导入|上传|发送|移入|归档|撤销|恢复|导出|下载|\b(add|create|update|modify|edit|delete|remove|insert|write|patch|drop|alter|truncate|import|upload|send|archive|restore|export|download)\b/i,
  ],
];

const OUT_OF_SET_VOCABULARY = new RegExp(
  OUT_OF_SET_PATTERNS.map(([, pattern]) => pattern.source).join('|'),
  'i',
);

/**
 * Recognized filters, kept tiny on purpose: each entry maps a word the user actually says onto a
 * parameter the tool actually declares. A word we cannot map is not a filter — the request is
 * refused rather than sent with a parameter we invented.
 *
 * 可识别的筛选条件，刻意做得极小：每条把用户真会说到的词映射到工具真声明的参数上。映射不上的词就不算
 * 筛选条件 —— 宁可拒绝，也不带一个我们自己编的参数发出去。
 */
const CUSTOMER_STATUS: ReadonlyArray<readonly [RegExp, string]> = [
  [/潜在|\blead\b/i, 'lead'],
  [/合作中|\bactive\b/i, 'active'],
  [/流失|churn/i, 'churn_risk'],
  [/停用|inactive/i, 'inactive'],
];

const RISK_LEVELS: ReadonlyArray<readonly [RegExp, string]> = [
  [/严重|critical/i, 'critical'],
  [/高风险|\bhigh\b/i, 'high'],
  [/中风险|\bmedium\b/i, 'medium'],
  [/低风险|\blow\b/i, 'low'],
];

function pickFilter(text: string, pairs: ReadonlyArray<readonly [RegExp, string]>): string | undefined {
  for (const [pattern, value] of pairs) if (pattern.test(text)) return value;
  return undefined;
}

function keywordOf(text: string): string | undefined {
  return /(?:关键词|关键字|名称|名字)[:：= ]?([^\s，。；;、]+)/.exec(text)?.[1];
}

function customerFilters(text: string): Record<string, unknown> | undefined {
  const args: Record<string, unknown> = {};
  const status = pickFilter(text, CUSTOMER_STATUS);
  if (status) args.status = status;
  const riskLevel = pickFilter(text, RISK_LEVELS);
  if (riskLevel) args.riskLevel = riskLevel;
  const keyword = keywordOf(text);
  if (keyword) args.keyword = keyword;
  return Object.keys(args).length > 0 ? args : undefined;
}

function keywordFilters(text: string): Record<string, unknown> | undefined {
  const keyword = keywordOf(text);
  return keyword ? { keyword } : undefined;
}

const RULES: readonly Rule[] = [
  // Specific child queries outrank the generic parent below, so "客户订单" lands on orders rather
  // than being refused as ambiguous.
  { tool: 'query_customer_orders', pattern: /订单|order/i, weight: 3 },
  { tool: 'query_customer_activities', pattern: /客户.{0,4}活动|activit/i, weight: 3 },
  { tool: 'query_customer_opportunities', pattern: /商机|机会|opportunit/i, weight: 3 },
  { tool: 'query_customer_contacts', pattern: /联系人|contact/i, weight: 3 },
  { tool: 'query_project_tasks', pattern: /项目.{0,4}任务|project.{0,6}task/i, weight: 3 },
  { tool: 'query_customers', pattern: /客户|customer/i, weight: 1, filters: customerFilters },
  { tool: 'query_projects', pattern: /项目|project/i, weight: 1, filters: keywordFilters },
  { tool: 'query_events', pattern: /事件|日程|event/i, weight: 1 },
  { tool: 'query_reports', pattern: /报表|报告|report/i, weight: 1, filters: keywordFilters },
  { tool: 'query_approval_requests', pattern: /审批|approval/i, weight: 1 },
  { tool: 'query_suppliers', pattern: /供应商|supplier/i, weight: 1, filters: keywordFilters },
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
 * Two admissible shapes, and nothing else. A tool with an entity argument takes **only** an id, and
 * a request without one is refused. A list tool is allowed only when the request carries a filter
 * this module can map onto a parameter the tool actually declares; an unfiltered list request is
 * refused rather than turned into a full-table dump. Requests carrying write verbs or SQL
 * vocabulary are refused before any rule runs.
 *
 * 闭集上的确定性路由，只接受两种形状。带实体参数的工具**只**收 id，没点名就拒绝；列表工具只在请求带有
 * 本模块能映射到真实参数的筛选条件时放行，无筛选的全量请求一律拒绝，而不是变成一次全表导出。带写动词或
 * SQL 词汇的请求在任何规则之前就被拒绝。
 */
export function routeQuery(message: string): QueryRoute {
  const text = message.trim();
  if (!text) return { refuse: 'no_tool' };
  if (OUT_OF_SET_VOCABULARY.test(text)) return { refuse: 'out_of_set' };

  const winners = topRules(text);
  if (winners.length === 0) return { refuse: 'no_tool' };
  if (new Set(winners.map((r) => r.tool)).size > 1) return { refuse: 'ambiguous' };

  const rule = winners[0];
  const key = idArgument(rule.tool);

  // Tools with an entity argument take the id and nothing else — the strict half of the rule.
  // 带实体参数的工具只收 id —— 规则里严格的那一半。
  if (key) {
    const id = /\d+/.exec(text)?.[0];
    if (!id) return { refuse: 'no_entity' };
    return { tool: rule.tool, args: { [key]: Number(id) } };
  }

  // List tools are allowed only with a filter we can name a real parameter for; anything else is
  // refused rather than sent as an unfiltered dump.
  // 列表工具只在带一个能对上真实参数名的筛选条件时放行；其余一律拒绝，而不是发一次无筛选的全量导出。
  const filters = rule.filters?.(text);
  if (!filters) return { refuse: 'no_filter' };
  return { tool: rule.tool, args: filters };
}

/** The highest-weight rules for a message; more than one tool among them is ambiguity. */
function topRules(text: string): Rule[] {
  const matches = RULES.filter((r) => r.pattern.test(text));
  if (matches.length === 0) return [];
  const top = Math.max(...matches.map((r) => r.weight));
  return matches.filter((r) => r.weight === top);
}

/**
 * The bounded topic bucket a refusal is counted under. It reads the same vocabulary and the same
 * rules as the router, so the counter cannot drift from what actually refused the request. Request
 * text never leaves this function — only a bucket name does.
 *
 * 拒绝计入哪个有界主题桶。它读的是路由同一份词汇与规则，故计数器不会与实际拒绝的原因漂移。请求原文不会
 * 离开本函数 —— 出去的只有桶名。
 */
export function refusalTopic(message: string, reason: QueryRefusalReason): RefusalTopic {
  if (reason === 'out_of_set') {
    const matched = OUT_OF_SET_PATTERNS.find(([, pattern]) => pattern.test(message));
    return matched ? matched[0] : 'out-of-set';
  }
  if (reason === 'no_tool') return 'no-tool';
  if (reason === 'ambiguous') return 'ambiguous';
  // `no_entity` / `no_filter` have exactly one winning tool, which is the most useful bucket.
  return topRules(message)[0]?.tool ?? (reason === 'no_entity' ? 'no-entity' : 'no-filter');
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
 * `scopeBasis` comes from the executed tool's own declaration, so the answer states how the rows
 * were scoped without a second lookup layer. A tool that declares none yields no suffix.
 *
 * 一次已执行查询的固定答案：结果里带条数就报条数，否则给一句完成话术。不回显原始载荷，也不经过模型。
 * `scopeBasis` 取自已执行工具自己的声明，故回答里说出行范围是怎么收窄的，不需要第二层查询；
 * 未声明的工具不加后缀。
 */
const SCOPE_BASIS_LABEL: Record<'en' | 'zh', Record<ToolScopeBasis, string>> = {
  zh: { own: '本人数据', org: '本组织', descriptor: '角色数据范围' },
  en: { own: 'own records', org: 'your organisation', descriptor: 'role-configured data scope' },
};

export function formatQueryReply(
  result: { success: boolean; data?: unknown },
  lang: 'en' | 'zh',
  scopeBasis?: ToolScopeBasis,
): string {
  if (!result.success) return QUERY_FAILED[lang];
  const data = result.data as { items?: unknown[]; total?: unknown } | undefined;
  const count = Array.isArray(data?.items) ? data.items.length : typeof data?.total === 'number' ? data.total : undefined;
  const suffix = scopeBasis
    ? lang === 'zh'
      ? `（范围依据：${SCOPE_BASIS_LABEL.zh[scopeBasis]}）`
      : ` (Scope: ${SCOPE_BASIS_LABEL.en[scopeBasis]})`
    : '';
  if (lang === 'zh') {
    return (count === undefined ? '查询已完成。' : `查询已完成，共 ${count} 条记录。`) + suffix;
  }
  return (
    (count === undefined
      ? 'The query completed.'
      : `The query completed with ${count} record${count === 1 ? '' : 's'}.`) + suffix
  );
}
