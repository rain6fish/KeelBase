// SPDX-License-Identifier: Apache-2.0

/**
 * The closed set of audit-row actions, in one place.
 *
 * The chain payload contract (`audit-payload`, currently v5) publishes this set as an enum, and the
 * write path types its entries with it. Configuration that selects rows by record class has to know
 * the same set: a binding for a misspelled action would silently match nothing, which reads as «that
 * class is simply unassigned» and is exactly the failure the review binding exists to prevent. So
 * the list is minted here and both the writer and the binding parser read it.
 *
 * 审计行动作的**闭集**，只此一份。
 *
 * 链载荷契约（`audit-payload`，当前 v5）把这个集合作为枚举发布，写入路径也用它给条目定型。按记录类选行的
 * 配置必须认识同一个集合：把动作名拼错的绑定会**静默地匹配不到任何行**，读起来像「那个类只是没指派」——
 * 而这正是复核绑定要防的失效。故这份清单在此铸造，写入方与绑定解析器都读它。
 */
export const AUDIT_ACTIONS = [
  'chat',
  'tool_call',
  'navigate',
  'error',
  'login',
  'plan',
  'analyze',
  'knowledge',
  'delegate',
  'tool_confirmation',
  'flow_node',
  'content_blocked',
  'effect_revoke',
  'audit_review',
  'claim_release',
  'claim_settle',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Membership check that narrows the type, so callers never re-spell the list. */
export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value);
}
