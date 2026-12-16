// SPDX-License-Identifier: Apache-2.0

/**
 * Agent Identity 完整化首步（评审二 §5）：ActorContext——AI 执行时的身份/会话上下文。
 *
 * 用 AsyncLocalStorage 贯穿请求级 actor 信息，审计 log 时自动填充：
 *   - sessionId：access token 的 jti（本次访问令牌标识）
 *   - agentId：headless key 名 / 子 agent 标识（谁在替用户执行）
 * 回答「是谁让谁，在什么会话，以什么身份，对什么数据执行了什么操作」。
 *
 * 入口在 ai.controller（主链路）与 headless.controller（集成链路）用 actorContext.run() 设置；
 * AuditService.log 内部从 getStore() 读取填充审计字段（entry 显式传值优先）。
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface ActorContext {
  sessionId?: string;
  agentId?: string;
  /** D2-1c username 快照：审计写时从请求级上下文带出用户名（独立治理库后查询无需 users 表） */
  username?: string;
  /** D4 多 Agent 归责：父 agent 标识（子 agent 由谁调用） */
  callerAgentId?: string;
  /** D4：本次委托/子代理执行的业务意图 */
  businessIntent?: string;
  /** AU-6（§22.19 归因层）：入口来源 —— 只能取 {@link AUDIT_SOURCE} 里的值；
   *  由各入口 actorContext.run() 设置，AuditService.log 自动填充 `source`（entry 显式传值优先）。 */
  source?: AuditSource;
}

/**
 * The closed set of `source` values an audit row may carry — entry channels, plus two row-kind
 * markers the decision writers stamp (see {@link AUDIT_SOURCE.CLAIM_RELEASE}).
 *
 * <p>This is a **closed set on purpose** (R-16 prerequisite, F-158): the export decides the
 * initiated-by cell by reading the channel, so a typo at any call site — `automantion` — would fall
 * back to the name branch and silently re-print a person for an automated act. Type-checking the
 * literals catches that at compile time; `scripts/check-audit-sources.mjs` re-checks every `source:`
 * literal in CI; and the export fails closed on a channel it does not recognise.
 *
 * 审计行 `source` 的**闭集**取值 —— 入口频道，外加两个由决定写点盖上的行类标记（见
 * {@link AUDIT_SOURCE.CLAIM_RELEASE}）。
 *
 * <p>**刻意是闭集**（R-16 前置，F-158）：导出靠读频道决定发起人格，故任何调用点把
 * `automation` 拼错，就会落回姓名分支 —— 为一个自动动作悄悄重印一个人。字面量的类型检查在编译期
 * 拦住它，`scripts/check-audit-sources.mjs` 在 CI 里复查所有 `source:` 字面量，导出对认不出的频道
 * 则失败关闭。
 */
export const AUDIT_SOURCE = {
  /** Interactive web session (non-streaming REST turn). / 网页会话（非流式 REST 轮次）。 */
  WEB: 'web',
  /** Web session, streaming (SSE) turn. / 网页会话，流式（SSE）轮次。 */
  WEB_SSE: 'web_sse',
  /** Web session, WebSocket turn. / 网页会话，WebSocket 轮次。 */
  WEB_WS: 'web_ws',
  /** Admin console session. / 管理台会话。 */
  ADMIN: 'admin',
  /** Trust sandbox / evaluation playground. / 信任沙箱/评测场。 */
  SANDBOX: 'sandbox',
  /** Headless API key (machine caller, attributed to the key owner). / 无头 API key（机器调用，归 key 主人）。 */
  HEADLESS: 'headless',
  /** MCP client. / MCP 客户端。 */
  MCP: 'mcp',
  /** B-path proxy tool writing to an external system. / B 路径代理工具向外部系统写。 */
  BRIDGE: 'bridge',
  /** Governance sidecar acting as the gateway in front of the LLM. / 治理 sidecar（LLM 前的网关）。 */
  SIDECAR: 'sidecar',
  /** Background writer — nobody typed this row. / 后台写入 —— 没有人在那儿敲字。 */
  AUTOMATION: 'automation',
  /** Service-identity approval callback — a service submitted it. / 服务身份的审批回调 —— 由服务提交。 */
  GOVERNANCE_CALLBACK: 'governance-callback',
  /** Audit row reported by a business system into the governance plane. / 业务系统上报进治理台的审计行。 */
  EXTERNAL: 'external',
  /**
   * Row-kind marker, not a channel: the release writer stamps its own action name here. Kept in the
   * set so the export does not fail closed on it; splitting row-kind out of the channel is R-16.
   *
   * 行类标记、不是频道：释放写点把自己的动作名盖在这里。放进集合是为了导出不对它失败关闭；
   * 把「行类」从频道里拆出去是 R-16 的事。
   */
  CLAIM_RELEASE: 'claim_release',
  /** Row-kind marker for a settle row. / 落定行的行类标记。 */
  CLAIM_SETTLE: 'claim_settle',
} as const;

export type AuditSource = (typeof AUDIT_SOURCE)[keyof typeof AUDIT_SOURCE];

/** Every recognised channel, for readers that must fail closed on an unknown one. */
export const AUDIT_SOURCES: ReadonlySet<string> = new Set(Object.values(AUDIT_SOURCE));

export const actorContext = new AsyncLocalStorage<ActorContext>();
