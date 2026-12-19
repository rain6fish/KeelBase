// SPDX-License-Identifier: Apache-2.0

/**
 * R-16 (F-158): **who or what executed this row** — one word, written once.
 *
 * <p>The row already knows the channel it arrived through (`source`). A channel is not an actor: a
 * `headless` call is a machine attributed to a key owner, a `governance-callback` row was submitted
 * by a service. So the executor is derived here, in one place, from the two facts the writer
 * actually has — the channel and whether an agent id was set — and then **stored** on the row.
 * Readers stop inferring authorship from the channel; they read this column.
 *
 * <p>Unknown is not a value here: every row has an executor of this kind (`person` when nothing
 * else is known), because "nobody and nothing" is not a state a row can be in. Where the executor's
 * *identity* is unknown (a service with no submitter), that is `approverUserId`'s opposite side —
 * the row says `service` and names no one, which is the honest pair.
 *
 * R-16（F-158）：**这一行是谁／什么执行的** —— 一个词，写一次。
 *
 * <p>行上已经有「从哪扇门进来」（`source`）。频道不是行为者：`headless` 是机器调用、归于 key 主人；
 * `governance-callback` 是服务提交。所以执行方在这里**一处**推出 —— 只用写入方真有的两个事实（频道、
 * 有没有 agent id）—— 然后**存到行上**。读面不再从频道推断作者，而是读这一列。
 *
 * <p>这里没有「未知」取值：任何一行的执行者都属于某个种类（什么都看不出来时为 `person`），因为
 * 「无人无事」不是一行记录可能处的状态。执行方的**身份**未知时（服务提交、没有提交人），那是另一侧的事 ——
 * 行上说 `service` 且不点名，这才是诚实的配对。
 */
import { AUDIT_SOURCE, type AuditSource } from './actor-context';

export const EXECUTOR_KIND = {
  /** A person acting directly. / 一个直接行动的人。 */
  PERSON: 'person',
  /** An agent acting for a person (sub-agent, headless key). / 代某人执行的 agent（子代理、无头 key）。 */
  AGENT: 'agent',
  /** A service submitting on someone's behalf (governance callback). / 代某人提交的服务（治理台回调）。 */
  SERVICE: 'service',
  /** The scheduler — nobody typed this row. / 调度器 —— 没有人在那儿敲字。 */
  SCHEDULER: 'scheduler',
} as const;

export type ExecutorKind = (typeof EXECUTOR_KIND)[keyof typeof EXECUTOR_KIND];

/**
 * R-16 (F-158): the reserved literal a writer stores when it ran after the split and the role is
 * genuinely not known. It is **not** `NULL`: `NULL` stays the mark of a row written before the split
 * (never backfilled), while this literal is a recorded fact — someone looked and could not name the
 * role.
 *
 * <p>The shared write path cannot tell this sentinel apart from a real identifier, so the rejection
 * lives where an identity enters from outside: the external-audit boundary refuses an id equal to
 * this literal (see `isReservedRoleId`). In-app writers may pass it only as the sentinel.
 *
 * R-16（F-158）：拆字段之后写入、而角色确实不知道时，写点存下的保留字面量。它**不是** `NULL`：
 * `NULL` 仍是拆字段之前那些行的标记（永不回填），而这个字面量是一条**已记录的事实**——有人看过，
 * 只是说不出是谁。
 *
 * <p>共享写入路径分不清这个保留字与真实标识，故拒收发生在**身份自外进入的边界**：外报审计入口
 * 拒收等于该字面量的 id（见 `isReservedRoleId`）。应用内的写点只可把它当作保留字使用。
 */
export const UNKNOWN_ROLE = 'unknown';

/**
 * F-162: true when a value is the reserved role literal. A boundary that accepts a real identity
 * must refuse it — otherwise a reporter (or a caller) can spend the sentinel's meaning on a row
 * where nobody looked.
 *
 * F-162：值是否为保留的角色字面量。接受真实身份的边界必须拒收它 —— 否则上报方（或调用方）就能把
 * 「有人看过、只是说不出」的含义，花在一条根本没人看过的行上。
 */
export function isReservedRoleId(id: string | null | undefined): boolean {
  return id === UNKNOWN_ROLE;
}

export interface ExecutorKindInput {
  agentId?: string | null;
  source?: AuditSource | string | null;
}

export function executorKindFor(input: ExecutorKindInput): ExecutorKind {
  if (input.source === AUDIT_SOURCE.AUTOMATION) return EXECUTOR_KIND.SCHEDULER;
  if (input.source === AUDIT_SOURCE.GOVERNANCE_CALLBACK) return EXECUTOR_KIND.SERVICE;
  return input.agentId ? EXECUTOR_KIND.AGENT : EXECUTOR_KIND.PERSON;
}
