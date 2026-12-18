// SPDX-License-Identifier: Apache-2.0

export interface MonitorSummary {
  health: {
    status: string
    uptimeSec: number
    nodeEnv?: string
    version: string
  }
  dependencies: {
    database: string
    redis: string
    queue: string
    storage: string
    mail: string
    push: string
  }
  counts: {
    users: number
    events: number
    notifications: number
    sessions: number
    operationAuditLogs: number
    aiAuditLogs: number
    conversations: number
    knowledge: number
  }
  metrics: {
    requestRateRps: number | null
    errorRatePct: number | null
    latencyP95Ms: number | null
    inFlight: number | null
  }
}

export interface PlatformOverview {
  counts: {
    users: number
    events: number
    todos: number
    notifications: number
    operationAuditLogs: number
    aiAuditLogs: number
  }
  storage: {
    driver: string
    bytes: number | null
  }
  trend: Array<{ date: string; count: number }>
}

export interface AdminSession {
  id: number
  userId: number
  username: string | null
  deviceName: string | null
  ip: string | null
  createdAt: string | null
  lastActiveAt: string | null
}

export interface BroadcastResult {
  sent: number
  mode: 'selected' | 'all'
}

export interface OperationAuditLog {
  id: number
  userId?: number | null
  action: string
  method: string
  path: string
  /** 功能语义 key（如 users.create），前端按语言渲染为功能名 */
  featureKey?: string | null
  /** 兜底英文功能名 */
  featureFallback?: string | null
  targetId?: string | null
  requestBody?: string | null
  /** A-1 字段级变更留痕（JSON：[{ field, before, after }]） */
  changes?: string | null
  /** A-1 业务事件归一化（如 CustomerUpdated） */
  businessEvent?: string | null
  /**
   * G-1 event-time authorization snapshot (`{allowed, role, basis, feature, statusCode}`; one of the
   * annotation columns outside the hash payload). The wire has always carried it; the type did not
   * declare it, so the operation-audit surface could not answer "why was it allowed".
   *
   * G-1 事件时点授权依据快照（链外注解列）。线上一直带着它，但此前**没有声明** —— 于是「为什么允许」
   * 在操作审计这一面答不出来。
   */
  authorization?: string | null
  ip?: string | null
  /** AU-3（§22.19 归因层）：访客标识——区分共享演示账号（alex）下的不同访客；链外列 */
  guestId?: string | null
  userAgent?: string | null
  statusCode?: number | null
  /**
   * HS-11 chain position: this row's own prevHash/hash. `prevHash=null` means genesis, not «unknown».
   * These are evidence positions, not PII; the wire has always carried them.
   *
   * HS-11 链位：这一行自己的 prevHash/hash。`prevHash=null` 表示创世，不是「未知」。
   * 它们是证据位置，不是 PII；线上一直带着这两个字段。
   */
  prevHash?: string | null
  hash?: string | null
  createdAt: string
  /** 所属用户名（管理端审计 JOIN 用户表返回） */
  username?: string | null
}

export interface KnowledgeArticle {
  id: number
  title: string
  content: string
  category?: string | null
  sourceFile?: string | null
  fileUrl?: string | null
  docType?: string | null
  chunkCount?: number | null
  createdAt: string
  updatedAt: string
}

export interface AppVersionInfo {
  latestVersion: string
  minRequiredVersion: string
  updateUrl: string
  changelog: string[]
}

export interface UserDetail {
  id: number
  username: string
  email: string
  phone?: string | null
  role: string
  nickname: string
  emailVerified?: boolean
  createdAt?: string
  updatedAt?: string
  sessions: Array<{
    id: number
    deviceName: string | null
    ip: string | null
    lastActiveAt: string | null
    createdAt: string | null
  }>
  notifications: Array<{
    id: number
    title: string
    body: string | null
    type: string
    isRead: boolean
    createdAt: string | null
  }>
  counts: {
    events: number
    operationAuditLogs: number
    aiAuditLogs: number
    totalTokens: number
  }
}

// ---- P3 新增 ----

export interface TrashItem {
  // The set of types is derived server-side from entity metadata, so it grows with the schema —
  // a user-visible union here would be a second, stale authority for it.
  // 类型集合由服务端从实体元数据派生、随 schema 增长 —— 在这里写死一个联合就是第二个会过期的权威。
  type: string
  id: number
  // Entities with no display column (e.g. a flow instance) honestly answer null.
  // 没有展示列的实体（如流程实例）如实答 null。
  title: string | null
  userId: number | null
  username: string | null
  deletedAt: string | null
}

export interface TrashResponse {
  items: TrashItem[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface TrashRestoreResult {
  restored: boolean
  type: string
  id: number
}

export interface AnalyticsResponse {
  period: { days: number }
  activeUsers: {
    daily: Array<{ date: string; count: number }>
    wau: number
    mau: number
    totalUsers: number
  }
  retention: {
    ratePct: number
    retained: number
    activeLast30d: number
  }
  featureFunnel: Array<{ action: string; count: number }>
  errors: {
    aiErrors: number
    trend: Array<{ date: string; count: number }>
  }
}

export interface ImportResult {
  type: 'user' | 'event' | 'todo'
  total: number
  success: number
  failed: number
  errors: Array<{ row: number; reason: string }>
}

export interface AdminTemplate {
  id: string
  name: string
  description: string
  events: Array<{
    title: string
    description?: string
    startTime: string
    endTime: string
    location?: string
    isCancelled?: boolean
    reminderMinutes?: number
  }>
  todos: Array<{
    title: string
    description?: string
    completed?: boolean
    dueDate?: string
  }>
}

export interface TemplateImportResult {
  template: string
  targetUserId: number
  events: number
  todos: number
}

export interface AdminAiTool {
  name: string
  description: string
  parameters: Array<{ name: string; type: string; required: boolean }>
  enabled: boolean
  requiresConfirmation: boolean
  /** §internal.15(4) R4 审批档（双人审批）：true 表示需审批人而非本人即时确认 */
  requiresApproval?: boolean
  /** §internal.15(4) 生效门控档位：auto | confirm | approval | blocked（R5 恒阻断） */
  gateMode?: 'auto' | 'confirm' | 'approval' | 'blocked'
  allowedRoles: string[]
  /** W5 Risk-based Tool Contract：R0-R5 风险级 + 策略（auto/policy/confirmation/human_approval/block） */
  riskLevel?: string
  riskStrategy?: string
  /** KB-6：副作用撤销能力档位（none / local_compensate / governed_external / transactional）——治理面可见分档 */
  revokeClass?: string
  permissions: {
    requireVerifiedEmail?: boolean
    featureFlag?: string
    adminOnly?: boolean
  } | null
}

/** R4 双人审批请求（管理端审批页） */
export interface AiApprovalRequest {
  id: number
  token: string
  toolName: string
  args: string
  operatorId: string
  conversationId?: string | null
  riskLevel: string
  status: 'pending' | 'approved' | 'declined'
  approverId?: string | null
  decidedAt?: string | null
  createdAt: string
  /** 审批路径可见：提交人 / 审批人用户名（后端联用户表附） */
  operatorName?: string
  approverName?: string
  /**
   * P2 审批执行轴（wire governance-confirmation-item v2）：**非 approved 行为 null**。
   * `failed` 含「执行报错」（executionError 有值）与「崩溃/挂起、未记录结果」（executionError 为 null）两种。
   */
  executionState?: 'not_started' | 'running' | 'succeeded' | 'failed' | null
  executedAt?: string | null
  executionError?: string | null
}

export interface SettingRow {
  key: string
  value: string
  type: 'string' | 'number' | 'boolean'
}

export interface ToolEffect {
  id: number
  toolName: string
  conversationId: string | null
  /** EB-2 Bridge Audit：proxy_call = 外部系统（B 路径）写副作用（撤销走 Java 补偿，无本地实体） */
  resultType: string
  resultId: number
  argsHash: string
  createdAt: string
  targetExists: boolean
  targetSoftDeleted: boolean
  targetTitle: string | null
  /** E-1 字段级变更审计：before/after 快照（JSON 字符串；create 类 before 为 null） */
  beforeSnapshot?: string | null
  afterSnapshot?: string | null
  /** KB-6：撤销能力档位 + 撤销结果运维态（服务端回传；据档位诚实渲染，none 不显示撤销钮） */
  revokeClass?: string
  revokeStatus?: string | null
  /**
   * REV-2：`compensating`（已请求外部补偿·结果未知）的补偿请求时刻 / 年龄 / 陈旧标记。
   * 服务端只回答「多久了 / 可能已陈旧」——真值仍在目标系统，不据此当作成功或失败。
   * `revokeAgeMinutes` 为 null 表示年龄未知（引入该列之前写入的行）。
   */
  revokeRequestedAt?: string | null
  revokePending?: boolean
  revokeAgeMinutes?: number | null
  revokeStale?: boolean
  /**
   * REV-2 细化：外呼**确认**时刻 + 窗口读数 —— 同一条 `compensating` 因此分为两种不确定：
   * `unacknowledged` = 可能根本没到达外部系统（进程死在外呼中途）；`awaiting_target` = 确实到达了、对方没给终态。
   */
  revokeAcknowledgedAt?: string | null
  revokeWindow?: 'unacknowledged' | 'awaiting_target' | null
  /**
   * REV-1：所属补偿组**声明与持有不一致**（同参数重试声明了与已登记不同的成员）。
   * 该组的撤销**不会**报告完成；`dispute` 是被拒声明与双向差集的证据。
   */
  disputed?: boolean
  dispute?: {
    declared: Array<{ resultType: string; resultId: number }>
    stored: Array<{ resultType: string; resultId: number }>
    onlyDeclared: Array<{ resultType: string; resultId: number }>
    onlyStored: Array<{ resultType: string; resultId: number }>
    decidedAt: string
    /**
     * ARC-6：管理端**显式确认**过的时刻/人。有值 ⇒ 该组不再「未了结」，**证据仍原样保留**。
     * 缺失集合变了时服务端会丢掉旧确认（上一份不再适用），故此处可能重新变空。
     */
    acknowledgedAt?: string
    acknowledgedBy?: string
  } | null
  /**
   * REV-11：**这是谁的活**。`ownerUserId` 是那次写所代表的用户；`revokeNeedsClaim` 是**派生**读数
   * （滞留且无人接手）；`revokeClaimedBy/At` 是**谁接手了**（认领是记录里的事实，不是推断）。
   */
  ownerUserId?: string | null
  revokeNeedsClaim?: boolean
  revokeClaimedBy?: string | null
  revokeClaimedAt?: string | null
  /**
   * REV-7：**谁在替该用户执行**（agent 身份），读自本行、无需 join 审计行。
   * `null` = 当时没有 agent 参与，或该行早于本列（语义为未知，不回填）。
   */
  agentId?: string | null
  /**
   * REV-6 / REV-13：该行身份缺「变更」那半（成组成员登记时无变更快照），以及**为什么缺**。
   * 成因四值不等价：`no_captor` / `no_entity_and_empty_fallback` 是设计，`row_missing` / `failed` 是故障。
   * 成因列 `null` 有两种读法（未置标 / 置标于该列出现之前 ⇒ 不可考），**都不冒充已知**。
   */
  identityIncomplete?: boolean
  identityIncompleteReason?: string | null
  /**
   * REV-10：**本次调用在数据层真的写了、而账上没有对应的行**。`null` = 没观察到（寻常情形）。
   * 这是**发现**不是裁决 —— 它不改声明、不触发补偿、不动撤销结论。
   * `id` 为 `null` 表示「知道写了那张表，不知道哪一行」——那仍然是「账上没有」。
   */
  undeclaredWrites?: Array<{ entity: string; id: number | string | null; kind: 'insert' | 'update' | 'softDelete' }> | null
  /** KB-6：归一状态（executed / revoked / revoking_external / revoke_failed）——governed_external 禁显示为 revoked */
  status?: string
  /** 服务端单一权威的撤销可点（status=executed 且档位非 none）；三端据此渲染 */
  revocable?: boolean
}

/** D5 Agent Registry：已注册 Agent 清单（GET /ai/agents，管理台） */
export interface AiAgent {
  id: number
  name: string
  ownerId?: number | null
  purpose?: string | null
  /** 能力清单（JSON 数组字符串，如 '["read_customer","create_followup"]'） */
  capabilities?: string | null
  /** 信任级别 R1-R5（R1 读自动 / R3 写需确认 / R4 双人审批 / R5 阻断） */
  trustLevel: string
  description?: string | null
  createdAt: string
  updatedAt: string
}

/** D1/B4 治理视图：业务动作 → AI 副作用 + 决策轨迹（GET /ai/governance/action/:resultType/:resultId） */
export interface GovernanceActionResponse {
  effect: {
    id: number
    userId: string // Who
    toolName: string // What
    argsHash: string
    conversationId: string | null
    resultType: string // Side Effects
    resultId: number
    createdAt: string // When
    targetExists: boolean // A-3 生命周期：目标当前状态
    targetSoftDeleted: boolean // 撤销 = 目标软删
    targetTitle: string | null
    // 级联补偿 + A-3 恢复态（服务端单一权威；docs/cascade-compensation.spec.md §7）
    revokeStatus: 'revoked' | 'compensating' | 'revoke_failed' | null
    compensationGroup: string | null // 同组 = 同一次业务动作的多表副作用
    parentEffectId: number | null // 根副作用的 effect id（null = 本条即根）
    cascadeSize: number // 组内条数（1 = 单目标，无级联）
    restored: boolean // 补偿过但目标当前未软删 → 已恢复
  }
  trace: unknown | null // DecisionTrace（AiTraceView 同源；抽屉内渲染关键步骤，完整轨迹走 AiTraceView）
}

/** §internal.16 A-2 业务实体行为史（Business History） */
export interface BusinessHistoryEvent {
  id: string
  source: 'ai-side-effect' | 'ai-trace' | 'rest-write'
  time: string
  actorId?: string | null
  toolName?: string | null
  businessEvent?: string | null
  args?: string | null
  outcome?: string | null
  evidence?: string | null
  before?: string | null
  after?: string | null
  changes?: string | null
  action?: string | null
  method?: string | null
  path?: string | null
  steps?: unknown[] | null
  effectId?: number
}

export interface BusinessHistoryResponse {
  target: { exists: boolean; title?: string | null; status?: string | null; deletedAt?: string | null }
  events: BusinessHistoryEvent[]
}

export interface ToolEffectsResponse {
  total: number
  page: number
  limit: number
  items: ToolEffect[]
}

/**
 * AW-16: one write that is still `claimed` at the moment the list was read. `argsHash` is the
 * argument fingerprint — the arguments themselves are never returned (the table does not store them).
 * `stale` is an age reading: the row is not thereby "failed" or "succeeded".
 *
 * AW-16：读取那一刻仍处于 `claimed` 的一次写。`argsHash` 是参数指纹 —— 参数本体从不返回
 * （表里也没有存）。`stale` 是年龄读数：该行并不因此被判为「失败」或「成功」。
 */
export interface InFlightClaim {
  id: number
  userId: string
  toolName: string
  argsHash: string
  status: string
  claimedAt: string
  ageMinutes: number
  stale: boolean
  attempts: number
  agentId: string | null
  conversationId: string | null
  runId: string | null
  authorizationRef: string | null
  /** AW-15：判定时的角色；服务端对缺失列报 `unknown`（不回填） */
  decidedRole: string
  /** AW-15：判定时的治理策略 revision；缺失报 `unknown` */
  policyRevision: string
  /** AW-16 F-64：治理处置 —— 在途 / 待裁 / 已释放（结论未知） */
  decisionState: 'open' | 'awaiting_decision' | 'closed_unknown'
  /** AW-17: the target has a status query configured (a capability, not a promise of an answer). */
  reconcilable: boolean
  /** AW-17: the latest attempt, or `null` when nobody ever asked. / 最近一次尝试；从没问过为 null。 */
  lastLookup: TargetStatusLookup | null
  /** R-5: the latest reading is past the point where another ask became allowed — a permission to re-ask, never a release. / R-5：读数已越过允许再问的时刻。 */
  readingStale: boolean
  /** R-5: when the reading went stale (the plan's due moment); `null` when no ask is due. / R-5：读数从何时起陈旧。 */
  readingStaleSince: string | null
  /** R-5: when the decision came to be pending (the in-flight window closed); `null` when not queued. / R-5：决策从何时起待裁。 */
  decisionPendingSince: string | null
  /** R-5: whole minutes the decision has been pending. / R-5：决策已悬的整分钟数。 */
  decisionAgeMinutes: number | null
  /** R-5: the decision clock has passed the decision bound. / R-5：决策年龄已超过决策上限。 */
  decisionOverdue: boolean
  /** R-5: where the row is being pushed — `reask` / `person` / `null`. Never a release. / R-5：这行正被推向哪边。 */
  escalation: 'reask' | 'person' | null
  /**
   * R-13: the hold's qualification, derived server-side from the recorded asks — what backs "still
   * open", with its basis. Optional in the client type because a rolling deploy can meet an older
   * server payload; absent is rendered as "unknown", never as "no qualification on record".
   *
   * R-13：这份持有的资格，由服务端从已记录在案的询问推出 —— 行的「仍在持有」凭什么叫它继续，以及依据。
   * 客户端类型里可选：滚动发布时可能遇到旧服务端载荷；缺席渲染成「未知」，绝不渲染成「无资格记录」。
   */
  qualification?: ClaimQualification
  /**
   * R-14: the unresolved relation — stated apart from the key's restriction. Optional in the client
   * type for the same reason as `qualification`: a rolling deploy can meet an older payload, and an
   * absent segment is rendered as "—", never guessed.
   *
   * R-14：未结关系 —— 与键上的限制分开陈述。客户端类型里可选，理由同 `qualification`：滚动发布时
   * 可能遇到旧载荷；缺席的段渲染成「—」，绝不猜。
   */
  relation?: ClaimRelation
  /** R-14: the occupied key and whether the same call may run again. / R-14：被占的键，以及同一调用能否再跑。 */
  restriction?: ClaimRestriction
  /** R-15: the frozen warranty and scope, beside `restriction.retryAllowed`. / R-15：冻结的保证与范围，紧挨 `restriction.retryAllowed`。 */
  reading?: ClaimReadingStatement
  /** R-14: who is accountable now — `held: false` is an explicit reading, not a missing value. / R-14：此刻谁负责；`held:false` 是明确读数，不是缺值。 */
  ownership?: ClaimOwnership
  /** R-14: investigation and redo stated as one pair; ownership never grants a redo. / R-14：调查与重做成对陈述；归属从不授予重做。 */
  authorizations?: ClaimAuthorizations
}

/** R-14: the unresolved relation of a hold. / R-14：一份占位的未结关系。 */
export interface ClaimRelation {
  unresolved: boolean
  disposition: InFlightClaim['decisionState']
}

/** R-14: the restriction on the write key. / R-14：写键上的限制。 */
export interface ClaimRestriction {
  keyOccupied: boolean
  retryAllowed: boolean
}

/** R-14: the relation's two authorisations. / R-14：关系上的两种授权。 */
export interface ClaimAuthorizations {
  investigate: boolean
  redo: boolean
}

/** R-14: the participant reading of a hold — who holds it, or explicitly nobody. / R-14：占位的参与者读数 —— 谁持有，或明确无人持有。 */
export interface ClaimOwnership {
  held: boolean
  ownerUserId: string | null
  ownerUsername: string | null
  since: string | null
  authority: 'investigate' | null
}

/**
 * R-15: the deciding reading's frozen statement, stated beside `retryAllowed` rather than left
 * enforced and unstated. `state: 'not_recorded'` is a real reading — pre-R-15 rows, holds never
 * released, and releases decided without a reading — and must not be read as «supported».
 *
 * R-15：决定读数的冻结陈述，陈述在 `retryAllowed` 旁边，而不是执行了却不说明。`state:
 * 'not_recorded'` 是一个真实读数 —— R-15 之前的行、从未释放的占位、以及没有读数就做出的释放 ——
 * 不得被读成「支持」。
 */
export interface ClaimReadingStatement {
  state: 'recorded' | 'not_recorded'
  warrant: ClaimReadingWarrant | null
  applicability: ClaimReadingApplicability | null
  resolvedAt: string | null
  /** The frozen `retry` verdict against `retryAllowed`; `not_recorded` = nothing to compare. / 冻结 `retry` 判决对 `retryAllowed`；未记录 = 无可比较。 */
  retryAgreement: 'agree' | 'conflict' | 'not_recorded'
}

/** R-15: one use's verdict, from the closed vocabulary. / R-15：单个用途的判决，取值来自闭集。 */
export interface ClaimReadingWarrantVerdict {
  use: 'settle' | 'release' | 'retry'
  supported: boolean
  reason: string
  dedupState: string | null
}

/** R-15: what the deciding reading supports, one verdict per use. / R-15：决定读数逐用途支持什么。 */
export interface ClaimReadingWarrant {
  uses: Record<'settle' | 'release' | 'retry', ClaimReadingWarrantVerdict>
}

/** R-15: the target / attempt / purpose the reading holds under. / R-15：读数成立的目标 / 尝试 / 目的。 */
export interface ClaimReadingApplicability {
  target: {
    toolName: string
    destination: string | null
    subjectUserId: string
    askedPath: string
  }
  window: { attemptStartedAt: string; observedAt: string }
  purpose: string
}

/**
 * R-14: the result of taking a relation up or putting it down. Refusals come back in `outcome` (200),
 * each a different reading; `ownership` is the holder **after** the call, and is `null` only when
 * there is no such hold.
 *
 * R-14：接手或放下的结果。拒绝也以 `outcome` 返回（HTTP 200），各自是一个读数；`ownership` 是调用
 * **之后**的归属，只有占位不存在时才为 `null`。
 */
export interface ClaimOwnershipMutationResult {
  outcome: 'taken_up' | 'put_down' | 'not_found' | 'not_claimable' | 'already_held' | 'not_held'
  claimId: number
  toolName: string | null
  ownership: ClaimOwnership | null
  eventId: number | null
}

/** R-13: one recorded continuation of a hold. / R-13：一次记录在案的「继续持有」。 */
export interface ClaimQualificationEvent {
  kind: 'reask-unknown' | 'weak-reading'
  lookupId: number
  at: string
  /** Who asked — a person's id, or the sweep's `system:` principal. / 谁问的。 */
  by: string
  automatic: boolean
  /** 1-based position among every reading of this attempt. / 本次尝试中的第几次。 */
  attempt: number
  conclusion: 'executed' | 'not_executed' | 'unknown'
  basis: 'current_state' | 'receipt' | 'unknown'
  reason: string | null
}

/** R-13: the derived qualification report the in-flight row carries. / R-13：在途行携带的资格报告。 */
export interface ClaimQualification {
  latest: ClaimQualificationEvent | null
  /** The latest qualification still stands at read time. / 最新资格此刻是否仍成立。 */
  fresh: boolean
  /** When it stops standing; `null` when there is no qualification. / 何时失效。 */
  freshUntil: string | null
  escalation: {
    /** When the decision bound was crossed; `null` when the row has not escalated. / 越限时刻。 */
    at: string | null
    /** The qualification that stood at that instant; `null` when none did. / 那一刻撑着它的资格。 */
    restedOn: { lookupId: number; at: string; fresh: boolean } | null
  }
}

/** AW-16 F-63：释放滞留占位的裁决结果（按种类报，不压成一句「失败」） */
export interface ReleaseClaimResult {
  /**
   * R-4 adds `stale_view`: the ledger moved after the review screen was read, so the release was
   * refused — and that refusal is itself an audit row (`auditRowId` is set for it).
   *
   * R-4 新增 `stale_view`：复核屏幕读完之后账本变动了，故释放被拒 —— 拒绝本身是一条审计行
   *（此时 `auditRowId` 有值）。
   */
  outcome:
    | 'released_unknown'
    | 'not_found'
    | 'not_claimable'
    | 'not_stale'
    | 'already_closed'
    | 'stale_view'
  claimId: number
  toolName: string | null
  status: string | null
  decisionState: string | null
  auditRowId: number | null
}

/**
 * R-4: the review screen's frozen reading, sent with a release. It is the row as the screen rendered
 * it — `decisionState` and the newest lookup's id (`null` = the screen said nobody had asked).
 *
 * R-4：复核屏幕冻结的读数，随释放一起提交。它取自屏幕渲染出来的那一行 —— `decisionState` 与最近一次
 * 读数的 id（`null` = 屏幕说当时没人问过）。
 */
export interface ReleaseClaimView {
  decisionState: InFlightClaim['decisionState']
  lastLookupId: number | null
}

/**
 * AW-17: one recorded attempt to ask the target whether a write happened. `unknown` is a real answer
 * too — it means the target did not say, and it must never be rendered as "executed". This is the
 * shape both read faces return; the history adds the F-85 position readings below, which the
 * in-flight row's `lastLookup` does not carry.
 *
 * AW-17：一次「问目标这次写到底发生了没有」的读数。`unknown` 也是一种答案 —— 它表示目标没说，
 * 绝不能渲染成「已执行」。两个读面都返回这个形状；历史项再加下面的 F-85 位置读数，而在途行的
 * `lastLookup` 不带它们。
 */
export interface TargetStatusLookup {
  id: number
  conclusion: 'executed' | 'not_executed' | 'unknown'
  /** Why it is `unknown`; `null` for a real answer. / 为 `unknown` 的成因；真答案为 `null`。 */
  reason: string | null
  /**
   * R-1: what the answer is based on — a current-state snapshot or the target's own acceptance
   * record. `unknown` means the target did not say, or the row predates the column. Never `null`.
   *
   * R-1：答案基于什么 —— 当前状态快照，或目标自己的受理记录。`unknown` 表示目标没说，或该行早于
   * 本列。读面从不为 `null`。
   */
  basis: 'current_state' | 'receipt' | 'unknown'
  at: string
  queryMethod: string
  queryPath: string
  /** Who triggered the query. / 发起查询的人。 */
  lookedUpBy: string
  /** Whose identity the query carried (the original writer). / 查询携带的身份（原写入者）。 */
  asUserId: string
}

/**
 * F-85: a history item — the reading plus its place in the sequence. The server projects `seq` /
 * `intervalSeconds` only on `/claims/:id/lookups`; the in-flight row's `lastLookup` is a single
 * reading with no sequence, so it uses `TargetStatusLookup` and must not claim these two.
 *
 * F-85：历史项 —— 读数加上它在序列里的位置。服务端只在 `/claims/:id/lookups` 上投影 `seq` /
 * `intervalSeconds`；在途行的 `lastLookup` 是一条读数、没有序列，故用 `TargetStatusLookup`，
 * 不应声明这两个字段。
 */
export interface TargetStatusLookupPositioned extends TargetStatusLookup {
  /** F-85：按时间排的序位，1 = 第一次问（列表本身仍是最近在前）。/ Chronological position; 1 = first ask. */
  seq: number
  /** F-85：距上一次询问的秒数；第一次为 null。不是「覆盖了多久」。/ Seconds since the previous ask; null for the first. */
  intervalSeconds: number | null
}

/**
 * R-2: what the readings cover, and what they do not — computed by the server when the response is
 * built. Lookups are point samples; the stretch before the first one was not observed at all.
 *
 * R-2：读数覆盖了什么、没覆盖什么 —— 由服务端在构造响应时现算。查询是时间点采样；第一条之前那段
 * 完全没有观测。
 */
export interface ClaimLookupCoverage {
  /** 这句话说的是哪一段：首问之前，或尚无观测的整段占位。/ Which stretch this statement is about. */
  basis: 'until-first-lookup' | 'no-lookups-yet'
  /** 该段内完全没有观测的秒数；空历史也有时长，不是 null。/ Seconds with no observation at all; never null. */
  unobservedSeconds: number
  /** 观测记录的起点；尚无观测为 null。/ Start of the observed record; null when nothing was observed. */
  observedFrom: string | null
  /**
   * How many readings predate this claim (a retry re-claims the row and resets the clock). They
   * answer about the previous attempt; they stay in `items` as evidence, but they are not this
   * claim's first sample — which is why the statement is scoped to this claim.
   *
   * 证据链上有多少条读数早于本次占位（同一键重试会重占位并重置时钟）。它们回答的是上一次尝试，作为
   * 证据仍留在 `items`，但不是本次的首个采样 —— 声明因此限定在本次占位上。
   */
  readingsBeforeClaim: number
  /** 计划里的第一档等待（分钟），读自清扫用的同一份计划。/ The plan's first wait in minutes. */
  expectedFirstAskAfterMinutes: number
}

export interface ClaimLookupsResponse {
  claimId: number
  toolName: string
  claimStatus: string
  /** F-85/F-86：这次写什么时候占位的。/ When the write was claimed. */
  claimedAt: string
  /** F-85/F-86：从本次占位到本次尝试首问的秒数；本次没问过为 null。/ Seconds from this claim to the first ask of this attempt; null when this attempt was never asked about. */
  firstLookupAfterWriteSeconds: number | null
  /** R-2：覆盖声明（读时现算）。/ Read-time coverage statement. */
  coverage: ClaimLookupCoverage
  items: TargetStatusLookupPositioned[]
  total: number
}

export interface ReconcileClaimResponse {
  outcome: 'reconciled' | 'unresolved' | 'not_released' | 'not_stale' | 'not_claimable' | 'not_found'
  conclusion: 'executed' | 'not_executed' | 'unknown'
  claimStatus: string
  evidence: {
    queriedAt: string
    queryMethod: string
    queryPath: string
    conclusion: 'executed' | 'not_executed' | 'unknown'
    reason: string | null
  } | null
}

export interface InFlightClaimsResponse {
  items: InFlightClaim[]
  total: number
  limit: number
  thresholdMinutes: number
  /** R-5：判 `decisionOverdue` 用的决策上限（分钟，部署属性）。/ The decision bound in minutes. */
  decisionBoundMinutes: number
  /** 实际施加的行范围；短列表因此有解释 */
  scope: 'all' | 'org' | 'own'
}

export interface OpsAlert {
  level: 'critical' | 'warning'
  title: string
  detail: string
}

export interface OpsSummary {
  alerts: OpsAlert[]
  metrics: {
    requestRateRps: number | null
    errorRatePct: number | null
    latencyP95Ms: number | null
    inFlight: number | null
  }
  logErrors: {
    since: string
    opErrors: Array<{ code: number; count: number }>
    aiErrors: number
  }
  trend: Array<{ day: string; total: number; errors: number }>
}

// 对话历史（GET /ai/conversations，admin 复用本人历史接口）
export interface AiConversationMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  timestamp?: string
}

export interface AiConversationSummary {
  id: string
  provider?: string
  model?: string
  summary?: string
  /** 工作账本：用户命名的会话标题（未设 = 用首条消息派生预览）。契约 conversation-data v2 起 */
  title?: string
  /** 契约 conversation-data v2 起：会话消息条数（结构信息，不含内容） */
  messageCount?: number
  messages: AiConversationMessage[]
  createdAt: string
  lastActivityAt: string
}

/**
 * AU-4（§22.19）：会话**元数据**视图——审计行「一跳看对话」的第一步。
 * 服务端保证**不含任何消息正文**（无 messages、无 summary），故「引用优先」不是 UI 装饰。
 */
export interface AiConversationMeta {
  id: string
  userId: string
  provider: string
  model: string
  messageCount: number
  createdAt: string
  lastActivityAt: string
}

/** B-proxy 外部系统（Java 集成）接入状态（GET /ai/proxy/integrations/status，管理台监控中心） */
export interface ProxyIntegrationStatus {
  configured: boolean
  baseUrl?: string
  audience?: string
  configuredTools?: number
  reachable?: boolean
  statusEnabled?: boolean
  fetchedAt?: string
  error?: string
  // Java /keelbase/status 面板透传（部分字段；Secret 不外泄）
  provenance?: string
  delegation?: {
    configured?: boolean
    secretConfigured?: boolean
    audience?: string
    issuer?: string
    protectedPaths?: string[]
  }
  export?: { enabled?: boolean; baseUrl?: string; audience?: string }
  audit?: { enabled?: boolean; configured?: boolean; baseUrl?: string }
  tools?: {
    count?: number
    names?: string[]
    riskDistribution?: Record<string, number>
    revokeCovered?: number
  }
  warnings?: string[]
  errors?: string[]
  health?: { status?: 'UP' | 'DOWN' | 'UNKNOWN'; summary?: string }
}

/** BA 异常行为基线：告警行（wire 契约 ai-behavior-alert v1；`evidence` 已是对象，前端不再 parse） */
export interface BehaviorAlertRow {
  id: number
  rule: string
  level: 'warning' | 'critical'
  subject: { kind: 'conversation' | 'user'; id: string }
  conversationId: string | null
  title: string
  detail: string
  evidence: {
    count: number
    threshold: number
    windowMinutes: number
    sampleRowIds?: number[]
    toolName?: string
  }
  status: 'open' | 'acknowledged'
  createdAt: string
  decidedAt: string | null
}
