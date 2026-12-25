// SPDX-License-Identifier: Apache-2.0

/**
 * Tool（工具/函数调用）相关接口
 *
 * ToolDefinition 是传给 LLM 的 JSON Schema 格式，
 * 也用于 Provider 层拼接 API 请求体。
 */

import { LlmUsage } from '../llm-usage';
import type { DenialCause } from '../../common/errors/denial-guidance';
// R-9: the resolution rule (absent ⇒ `unknown`) is single-sourced in governance-core, because the
// governance reconcile path reads the same declaration and must not import this module at runtime.
// R-9：解析规则（缺席 ⇒ `unknown`）单源在 governance-core，因为治理对账路径读同一份声明，且在运行时
// 不得 import 本模块。
import { declaredDedup, type DedupDeclarationInput } from '../../governance-core/tool-dedup';

/**
 * One human-readable line about a tool call, addressed to whichever renderer will show it.
 *
 * The server used to build the sentence itself, in Chinese, and four surfaces render it **verbatim**
 * — so the console showed Chinese in an English interface, which its bilingual red line forbids. The
 * server now says *what* to say (`key` + `params`) and carries an English `fallback`; each renderer
 * resolves the key in its own dictionary, and one that has no entry interpolates the fallback.
 * Placeholders in `fallback` are `{name}`, matching the keys of `params`.
 *
 * 关于一次工具调用的一行人读文案，交给要显示它的那一端。
 *
 * 服务端过去自己把句子拼出来（中文），而四个面**原样渲染** —— 于是英文界面里显示中文，违反管理台
 * 的双语红线。现在服务端只说**说什么**（`key` + `params`）并带一份英文 `fallback`；各端拿 key 去
 * 自己的字典解析，没有条目的端就插值兜底。`fallback` 里的占位符写成 `{name}`，与 `params` 的键同名。
 */
export interface PresentationText {
  /** 语义 key（各端 i18n 用），如 `ai.tool.createEvent` / `ai.present.write.createEvent` */
  key: string;
  /** 英文兜底（该端没有这条 i18n 时显示，占位符按 `params` 插值） */
  fallback: string;
  /** 插值参数；无参数的文案省略 */
  params?: Record<string, string>;
}

/** 工具定义（传给 LLM 的 JSON Schema） */
export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** 工具参数定义 */
export interface ToolParameter {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  description: string;
  required: boolean;
  enum?: string[];
}

/** 工具执行结果 */
export interface ToolResult {
  success: boolean;
  data?: unknown;
  error?: string;
  /**
   * 工具**内部自行调用 LLM** 时的用量（多数工具没有）。
   * 调用方把它记到该工具的 `tool_call` 审计行上——工具的开销记在工具自己那行，不混进对话行。
   * ⚠ 不得进入 LLM 上下文：序列化 tool 消息前必须先剥离（见 ToolPresentationService.renderToolResult）。
   */
  usage?: LlmUsage;
}

/**
 * AW-18: what a cancellation signal can do to a running tool. Only a `yes` tool stops its **work**
 * when the signal fires; for `no` / `unknown` a signal stops nothing but our own wait, so the ledger
 * says `abandoned` and the outcome stays `unknown`. An undeclared tool is not silently `yes`: it is
 * classified by the rules in `tools/tool-abortability.ts` (a local in-process read is `yes`, the
 * rest is `unknown`), and anything leaving the process must say `no` / `unknown` itself.
 *
 * AW-18：取消信号能把一个正在跑的工具怎么样。只有 `yes` 的工具会在信号到来时停掉**工作本身**；
 * `no` / `unknown` 下信号停掉的只是我们自己的等待，账上记 `abandoned`、结局停在 `unknown`。
 * 未声明的工具不会被悄悄当成 `yes`：按 `tools/tool-abortability.ts` 的规则判定（本地进程内的读记
 * `yes`，其余 `unknown`），而任何离开本进程的调用必须自己声明 `no` / `unknown`。
 */
export type ToolAbortability = 'yes' | 'no' | 'unknown';

/**
 * The three scope mechanisms a read tool can declare (see `AiTool.scopeBasis`).
 *
 * 读工具可声明的三种范围机制（见 `AiTool.scopeBasis`）。
 */
export type ToolScopeBasis = 'own' | 'org' | 'descriptor';

/**
 * 工具风险等级（W5 Risk-based Tool Contract，评审二 §7）。
 * 把工具执行从简单 Read/Write 升级为风险分级，对应执行策略：
 *   R0 Informational → auto；R1 Read → auto；R2 Low-risk Write → policy（治理决定）；
 *   R3 Business-sensitive Write → confirmation；R4 High-impact Action → human_approval；
 *   R5 Irreversible / External Action → block（阻断）。
 * 仅服务端关切，不暴露给 LLM。
 */
export type ToolRiskLevel = 'R0' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5';

export const RISK_STRATEGY: Record<ToolRiskLevel, string> = {
  R0: 'auto',
  R1: 'auto',
  R2: 'policy',
  R3: 'confirmation',
  R4: 'human_approval',
  R5: 'block',
};

/**
 * 只读风险级（R0 Informational / R1 Read / R2 Low-risk Write）。
 * MCP **导出侧** `annotations.readOnlyHint` 与**导入侧** `readOnly` 共用同一判据——
 * 单一真源，防两处判定漂移（CE-2 PC-5：导入/导出对称）。
 */
export const READ_ONLY_RISK_LEVELS: readonly string[] = ['R0', 'R1', 'R2'];

/**
 * 解析工具风险级：显式声明优先；否则按既有语义派生——
 * requiresConfirmation 写工具 → R3（业务敏感写），读工具 → R1（读）。
 */
export function resolveRiskLevel(
  tool: Pick<AiTool, 'riskLevel' | 'requiresConfirmation'>,
): ToolRiskLevel {
  if (tool.riskLevel) return tool.riskLevel;
  return tool.requiresConfirmation ? 'R3' : 'R1';
}

/**
 * The "semantic write" predicate, single-sourced: a confirmation write, or risk R3/R4.
 * Two consumers: the revokeClass gate in `ToolRegistry.register`, and the business-event
 * assertion in the tool-metadata completeness gate. Out by design: R0–R2 (automatic /
 * low-risk, see `READ_ONLY_RISK_LEVELS`) and R5 (blocked outright — it never runs).
 *
 * 「写语义」判据（单一真源）：确认写（`requiresConfirmation`）或风险级 **R3/R4**。
 * 两处消费：`ToolRegistry.register` 的 revokeClass 闸 · 工具元数据完备性闸的「业务事件」断言。
 * 边界（有意，与风险模型一致）：**R0–R2** 是自动/低风险类（见 `READ_ONLY_RISK_LEVELS`）、
 * **R5** 恒阻断（永不执行）—— 都不在此列。
 */
export function isSemanticWrite(
  tool: Pick<AiTool, 'requiresConfirmation' | 'riskLevel'>,
): boolean {
  const risk = resolveRiskLevel(tool);
  return tool.requiresConfirmation === true || risk === 'R3' || risk === 'R4';
}

/**
 * 副作用撤销能力分档（KB-6，语义源 docs/protocol-trust-proof-card.spec.md R9 / failure-path FP-3·FP-10）：
 *   none              — 不可撤 / 外部未知（前端不显示撤销钮，不称"可撤销"）
 *   local_compensate  — 本地软删补偿（自身副作用，可经 RG-3 回收站恢复）
 *   governed_external — 受治理外部补偿（调目标系统补偿端点；"已请求补偿/结果未知"，禁止显示 revoked）
 *   transactional     — 目标暴露可回滚接口、目标事务内回滚（现仅枚举预留，REST 代理不用）
 * 与 run-level（KB-5）风险级/确认无关；仅服务端关切，不暴露给 LLM。
 */
// KB-6's single source now lives in governance-shared (S4-H4 C decision D5) so the shared side never
// imports a value from this directory; it is re-exported here to keep every existing importer unchanged.
// KB-6 的单源现住 governance-shared（S4-H4 C 决策 D5），共享侧因此不再从本目录取一个值；在此再导出，
// 使既有 import 全部保持不变。
import type { RevokeClass } from '../../governance-shared/services/revoke-class';
export type { RevokeClass } from '../../governance-shared/services/revoke-class';
export { resolveRevokeClass } from '../../governance-shared/services/revoke-class';

/**
 * Explainable Authorization（W5-⑦，评审四）：单条授权依据。
 * 供 tool_start / confirmation_request 事件携带，前端渲染「为何允许 / 为何需确认」。
 */
export interface AuthorizationCheck {
  name: string;
  ok: boolean;
  note?: string;
  /**
   * AW-13: the structured inputs the decision was taken on, frozen next to it. A reader that has the
   * policy snapshot of the recorded revision can re-run this one decision and compare — that is what
   * turns "the write was allowed" from a single source into a checkable pair. Only allow-path checks
   * carry it; deny reasons keep their existing shape.
   *
   * AW-13：判定所依据的**结构化输入**，与判定一起冻结。读侧拿到记录版本的策略快照后，可按同一份
   * 输入重跑这一条判定再对拍 —— 「这次写被授权了」由此从单一来源变成可检的一对。只有放行路径的
   * 检查项带它；拒绝理由维持原形状。
   */
  detail?: Record<string, unknown>;
}

/** §internal.17③ Policy Evidence：授权时点生效的治理策略内容指纹（policy 版本）。 */
export interface PolicyEvidence {
  revision: string;
  updatedAt?: string | null;
}

export interface AuthorizationReasons {
  tool: string;
  riskLevel: ToolRiskLevel;
  riskStrategy: string;
  requiresConfirmation: boolean;
  checks: AuthorizationCheck[];
  /** §internal.17③ 决策可复现：授权快照携带当时策略版本（内容指纹 revision：同内容恒同号、变更必变号；updatedAt 供人读）。 */
  policy?: PolicyEvidence;
}

/**
 * 授权拒绝（W5-⑦，评审四 §五 Why blocked）：工具被门控拒绝时抛出的结构化错误。
 * 携带失败的检查清单，供 tool_end / 审计展示「为何阻止」。
 * message 保持原拒绝文案（兼容既有 toThrow 断言）。
 */
export class AuthorizationDeniedError extends Error {
  /**
   * `denial` carries the language-agnostic kind + params for the shared `explanation` object.
   * It is optional so existing throw sites that already say enough (`reasons`) keep working
   * unchanged; the response boundary simply omits the explanation when it is absent.
   *
   * `denial` 携带共享 `explanation` 所需的「语言无关类别 + 参数」。它是可选的：已经说清楚的既有
   * 抛出点（`reasons`）无需改动；响应边界在缺席时省略 explanation。
   */
  constructor(
    message: string,
    public readonly reasons: AuthorizationCheck[],
    public readonly denial?: DenialCause,
  ) {
    super(message);
    this.name = 'AuthorizationDeniedError';
  }
}

/**
 * 确认卡影响预览（§22.17 ④「级联撤销 / 业务补偿」的影响预览切片；spec docs/impact-preview.spec.md）。
 * 写工具执行前告知将执行几个写动作、涉及哪些对象类型。**估计值，非承诺**。
 * 对象类型取自副作用登记同一单源（`writeEffectTypeFor`），推导见 `src/ai/tool-effects/write-impact.ts`。
 */
export interface ConfirmationImpactTarget {
  resultType: string;
  count: number;
}

export interface ConfirmationImpact {
  /** 写动作数；恒等于 targets 各 count 之和 */
  actions: number;
  targets: ConfirmationImpactTarget[];
}

/**
 * The three-valued declaration vocabulary (`yes` / `no` / `unknown`) shared by AW-18's abortability
 * declaration and AW-19's capability declarations. It aliases `ToolAbortability` instead of spelling
 * the union a second time: one vocabulary, read the same way by every gate.
 *
 * AW-18 的可中止性声明与 AW-19 的能力声明共用的三值词表（`yes` / `no` / `unknown`）。这里取
 * `ToolAbortability` 的别名，而不是把联合类型再拼一遍：词表只有一份，每一道闸都按同一读法读它。
 */
export type ToolDeclaration = ToolAbortability;

/**
 * What a tool declares about its **target** (AW-19). Absent fields read as `unknown`.
 *
 * - `statusLookup` — the target can answer "did you run this action key?" read-only (AW-17's probe).
 *   Only `yes` lets the reconciliation attempt a query; `no` and `unknown` do not ask.
 * - `cancellation` — a cancellation channel exists, so an in-flight call could be *asked* to stop.
 *   Nothing consumes this yet: the target-side cancel endpoint is not part of the proxy config, so a
 *   `yes` here licenses nothing until that channel exists.
 * - `dedup` — the target honours the `Idempotency-Key` it is sent, so re-sending the same logical
 *   call could be safe. A bare `yes` is a promise with no horizon and licenses nothing: since
 *   R-9's follow-up (F-146/F-148) the release check needs `{ target, windowSeconds }` — the target
 *   the guarantee is about and how long it retains keys — and an unknown or expired window reads
 *   like `unknown`.
 *
 * 工具对其**目标**的声明（AW-19）。缺席的字段读作 `unknown`。
 *
 * - `statusLookup` —— 目标能只读地回答「这个 action key 你跑了吗？」（AW-17 的探针）。只有 `yes` 才让
 *   对账去问；`no` 与 `unknown` 都不问。
 * - `cancellation` —— 存在取消通道，在途调用因此可以**被要求**停下。目前无消费方：代理配置里没有
 *   目标侧的取消端点，通道存在之前 `yes` 不授权任何事。
 * - `dedup` —— 目标遵守收到的 `Idempotency-Key`，故重发同一逻辑调用可能安全。裸 `yes` 是没有期限的
 *   承诺，不授权任何事：自 R-9 后续（F-146/F-148）起，释放判定需要 `{ target, windowSeconds }` ——
 *   保证关于哪个目标、保留多久 —— 而未知或已过期的窗口与 `unknown` 同读。
 */
export interface ToolCapabilityDeclarations {
  statusLookup?: ToolDeclaration;
  cancellation?: ToolDeclaration;
  dedup?: DedupDeclarationInput;
}

/** The same three declarations, resolved — every field present, undeclared ones as `unknown`. */
export interface ToolCapabilities {
  statusLookup: ToolDeclaration;
  cancellation: ToolDeclaration;
  dedup: ToolDeclaration;
}

/**
 * Resolve a tool's capability declarations, filling every absent field with `unknown`.
 *
 * `unknown` is **not** a weaker `yes`: every gate reads it exactly like `no`, because "we were never
 * told" cannot license acting as though we were. A tool that wants an attempt must say `yes` itself.
 *
 * 解析工具的能力声明，缺席字段一律填 `unknown`。
 *
 * `unknown` **不是**弱一些的 `yes`：每一道闸都按 `no` 读它 —— 「没人告诉过我们」不能授权我们当作被告知过。
 * 想要一次尝试，工具必须自己说 `yes`。
 */
export function resolveCapabilities(
  tool: Pick<AiTool, 'capabilities'>,
): ToolCapabilities {
  return {
    statusLookup: tool.capabilities?.statusLookup ?? 'unknown',
    cancellation: tool.capabilities?.cancellation ?? 'unknown',
    dedup: declaredDedup(tool),
  };
}

/**
 * 工具权限元数据（HS-2）：AI 执行工具前的门控依据。
 * 仅服务端关切，不暴露给 LLM。
 */
export interface ToolPermissions {
  /** 需已验证邮箱才能调用（对齐 HTTP 层 EmailVerificationGuard 的写操作语义） */
  requireVerifiedEmail?: boolean;
  /** 受特性开关约束：flag 关闭时工具不可调（对齐 PL-8 @FeatureFlag） */
  featureFlag?: string;
  /** 仅管理员可调 */
  adminOnly?: boolean;
}

/** 工具接口 */
export interface AiTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameter[];

  /** 写操作标记：为 true 时需人工确认后才执行（仅服务端关切，不暴露给 LLM） */
  readonly requiresConfirmation?: boolean;

  /** 风险等级（W5）：显式声明优先，未声明时由 requiresConfirmation 派生（R3/R1）。R5 = 阻断。 */
  readonly riskLevel?: ToolRiskLevel;

  /**
   * 副作用撤销能力档位（KB-6）：未声明由 resolveRevokeClass 派生（确认写→local_compensate）。
   * 写工具若确无本地软删目标（外部/不可撤），须显式声明 none 或 governed_external，避免误报"可撤销"。
   */
  readonly revokeClass?: RevokeClass;

  /**
   * 工具的目的地标识（授权时的约束面，AUTHZ-1）：写落到哪个系统。缺省 = 本地运行时（`local`）。
   * B 路径 ProxyTool 声明目标系统 audience（取自 Settings `ai_proxy_tools.audience`）；
   * 外部 MCP 工具的目的地由工具名键 `mcp_<server>_<tool>` 承载，不需在此声明。
   * 确认 artifact 在签发时记下它、在执行时拿它与当前目的地比对 → 跨目标复用被拒（见 `governance-core/tool-destination.ts`）。
   * 仅服务端关切，不暴露给 LLM。
   */
  readonly audience?: string;

  /**
   * The data-scope mechanism this read tool's rows go through, stated by the tool itself.
   *
   * `own` = the service filters by the caller's `userId`; `org` = the organisation directory /
   * membership decides; `descriptor` = the service resolves a `DataScopeService` descriptor from
   * the caller's role configuration. The query assistant renders this word in its answer, so a
   * caller reading the answer learns the scope basis **without** a second lookup layer or a new
   * audit column. Optional because write tools and non-query reads do not carry a scope basis.
   *
   * 该读工具的行走哪种数据范围机制，由工具自己声明。`own` = 服务按调用方 `userId` 过滤；
   * `org` = 组织目录 / 成员关系决定；`descriptor` = 服务按调用方角色配置解析 `DataScopeService`
   * 描述子。查询助手把这句话放进回答，读回答的人因此知道范围依据，**不需要**第二层查询或新增审计列。
   * 可选：写工具与非查询读不带范围依据。
   */
  readonly scopeBasis?: ToolScopeBasis;

  /**
   * AW-18: whether a cancellation signal can stop this tool's **work**. Server-side concern only, not
   * exposed to the LLM. Anything that leaves this process (HTTP, SDK, child process) **must** declare
   * `no` (the work cannot be stopped) or `unknown` (we cannot tell). Leaving it undeclared falls to
   * the category rule: a local in-process read becomes `yes`; everything else is `unknown`.
   *
   * AW-18：取消信号能不能停掉这个工具的**工作**。仅服务端关切，不暴露给 LLM。任何离开本进程的调用
   * （HTTP / SDK / 子进程）**必须**声明 `no`（工作停不掉）或 `unknown`（说不准）。不声明的按其类别
   * 判定：本地进程内的读记 `yes`，其余一律 `unknown`。
   */
  readonly abortable?: ToolAbortability;

  /**
   * AW-19: what the tool declares about its target's capabilities (status lookup / cancellation /
   * dedup), each `yes` / `no` / `unknown`; undeclared ⇒ `unknown`. Read through `resolveCapabilities`
   * — a second reading of the same fields would drift. Only server-side; not exposed to the LLM.
   *
   * AW-19：工具对**目标**能力的声明（状态查询 / 取消 / 去重），各自 `yes` / `no` / `unknown`；未声明
   * ⇒ `unknown`。一律经 `resolveCapabilities` 读取 —— 同一批字段读第二遍就会漂移。仅服务端关切，
   * 不暴露给 LLM。
   */
  readonly capabilities?: ToolCapabilityDeclarations;

  /** 权限元数据（HS-2）：未声明则默认允许（数据隔离已由 execute 的 userId 保证） */
  readonly permissions?: ToolPermissions;

  /** 获取 LLM 可识别的工具定义（JSON Schema） */
  toToolDefinition(): ToolDefinition;

  /**
   * AW-14: `signal` is optional so the existing tools keep compiling and running unchanged — a tool
   * that ignores it is still valid, and its cancellation is read by its `abortable` classification
   * (a `no` / `unknown` tool is `abandoned`, never `aborted`). A tool that *can* stop should observe
   * it: check before its first mutation / outbound call, and pass it to the I/O it owns. Returning
   * (whether success or failure) is what "confirmed the work stopped" means to the executor.
   *
   * 执行工具。
   *
   * AW-14：`signal` 是可选形参，既有工具不改也能编译运行 —— 忽略它的工具依然合法，其取消读数由
   * `abortable` 分类决定（`no` / `unknown` 的工具记 `abandoned`，绝不是 `aborted`）。**停得掉**的
   * 工具应当观察它：在第一次写/出站调用之前检查，并把它交给自己持有的 I/O。对执行器来说，
   * 「工具真的返回了」（无论成功还是失败）就是「已确认停下」的那个事实。
   */
  execute(
    args: Record<string, unknown>,
    userId: string,
    signal?: AbortSignal,
  ): Promise<ToolResult>;
}
