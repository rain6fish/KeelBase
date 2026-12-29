// SPDX-License-Identifier: Apache-2.0

/**
 * postgres 迁移清单（单一权威源）
 *
 * 背景：postgres 迁移清单曾有两份手工平行列表——运行时（app.module.ts）与 CLI（typeorm-data-source.ts）。
 * 2026-09-10 二者漂移，6 个迁移漏进运行时清单 → 生产 migrationsRun 永不执行（ECS /ai/conversations/:id/trace 500）。
 * 现统一为本文件导出的单一清单，两处消费方均由此派生，杜绝漂移。
 *
 * 新增迁移时（二选一，守卫测试 postgres-migrations.spec.ts 会强制）：
 * - postgres 需要执行 → 在 POSTGRES_MIGRATION_GLOBS 加 glob（文件名子串，形如 *AddXxx*）
 * - 仅 sqlite 需要（postgres 由基线/合并迁移覆盖）→ 在 POSTGRES_EXCLUDED_MIGRATIONS 显式登记文件名
 */

/** postgres 运行时与 CLI 均加载的迁移 glob（文件名子串） */
export const POSTGRES_MIGRATION_GLOBS: string[] = [
  '*PostgresInitialSchema*',
  '*AddKnowledgeEmbeddings*',
  '*AddOperationAuditFeatureColumns*',
  '*AddAccountCompliance*',
  '*AddUserMemory*',
  '*AddConversationSummary*',
  '*AddConversationTitle*',
  '*AddKnowledgeDocumentColumns*',
  '*AddKnowledgeChunks*',
  '*AddSettings*',
  '*AddSoftDelete*',
  '*AddAiFeedback*',
  '*AddInvite*',
  '*AddAiEvalCases*',
  '*AddFormBuilder*',
  '*AddAiToolSideEffects*',
  '*AddAiToolSideEffectSnapshots*',
  '*AddToolEffectConversationIndex*',
  '*AddHeadlessApiKeys*',
  '*AddGeneratedModuleSchemas*',
  '*AddOrgStructures*',
  '*AddGrowthCommunity*',
  '*AddEventOrgId*',
  '*AddTodoOrgId*',
  '*AddPoints*',
  '*AddCheckinDateToPointsEntries*',
  '*AddAiDailyUsage*',
  '*AddAuditHashChain*',
  '*AddAiAuditIdentity*',
  '*AddAiAuditAuthorization*',
  '*AddAiAuditDelegation*',
  '*AddAiConfirmationRequests*',
  '*PostgresIncrementalSchema*',
  '*AddCrm*',
  '*AddWebhookSubscriptions*',
  '*FixWebhookIndex*',
  '*AddPm*',
  '*AddApproval*',
  '*AddSuppliers*',
  '*AddContracts*',
  '*AddBooksNotesProtocolFields*',
  '*AddReports*',
  '*AddAiAgents*',
  '*FixAiAgentsNameUniqueIndex*',
  '*AddUsersCreatedAtIndex*',
  '*AddOperationAuditChanges*',
  '*AddAiAuditBusinessEventEvidence*',
  '*AddAuditChainLock*',
  '*AddAiAuditUsername*',
  '*AddAiGovernancePolicy*',
  '*AddOperationAuditAuthorization*',
  '*AddAiAuditPayloadVersion*',
  '*AddAiAuditIp*',
  '*AddAiAuditDeviceId*',
  '*AddAiAuditOutcomeAndTool*',
  '*AddAiAuditToolArgs*',
  '*BackfillAiAuditOutcomeAndTool*',
  '*AddAiToolSideEffectChain*',
  '*AddAiToolSideEffectResultTypeLength*',
  '*AddAiToolSideEffectRevokeColumns*',
  '*AddAiConfirmationRunColumns*',
  '*AddSideEffectRunId*',
  '*AddSideEffectCompensationGroup*',
  '*AddAuditGuestId*',
  '*AddDataScopeColumns*',
  '*AddRolesPermissions*',
  '*AddDeptIdToTodosEvents*',
  '*AddAiBehaviorAlerts*',
  '*AddConfirmationExecutionState*',
  '*AddRevokeRequestedAt*',
  '*AddRevokeDisputeAndAck*',
  '*AddSideEffectIdentityIncomplete*',
  '*AddConfirmationAudience*',
  '*AddIdentityIncompleteReason*',
  '*AddRevokeClaim*',
  // ⚠ 子串精确性：`*AddFollowupPlans*` 会**同时命中**下面的 `AddFollowupPlanCustomerId`（含同一子串），
  // 那会让 sqlite 方言的加列迁移也跑在 postgres 上、整条 pg 链回滚 —— 故两条各自用不同子串。
  '*AddFollowupPlans*',
  '*AddFollowupPlanCustomerId*',
  '*AddWindowAndAgent*',
  '*AddUndeclaredWrites*',
  '*DropUserRolesTable*',
  '*AddRevokeComparability*',
  '*AddEffectComparabilityHistory*',
  '*DropUserRefreshTokenHash*',
  '*AddAiWriteClaims*',
  '*AddWriteClaimLinks*',
  // AW-11: the audit row → claim forward edge (postgres needs it too, or the entity's write_claim_id has no column there).
  // The governance DB now owns a migration chain (`src/migrations-governance/`, listed in
  // `src/config/governance-migrations.ts`), but `migrationsRun` is still off, so the governance database
  // is not altered at startup: until that switch is opened, an existing PostgreSQL still gets this
  // column by hand (see docs/manual/operations.md §3).
  //
  // AW-11：审计行 → 占位行的正向边（postgres 侧同样需要，否则实体要的 write_claim_id 在 pg 上不存在）。
  // 治理库现有自有迁移链（`src/migrations-governance/`，清单 `src/config/governance-migrations.ts`），
  // 但 `migrationsRun` 仍为关：启动时治理库不会被改动，开关打开之前既有 PostgreSQL 上该列仍需手工 DDL
  // （见 docs/manual/operations.md §3）。
  '*AddAuditWriteClaimLink*',
  // 版本列的默认值 + 六个示例模块补列：postgres 侧同样需要（否则实体要的 version 列在 pg 上不存在）
  '*AddVersionColumnDefault*',
  // 两个生成模块（points_ledgers / point_records）的建表迁移：实体在、pg 侧也要有，否则实体↔迁移漂移
  '*AddGeneratedPointModules*',
  // 生成模块 asset_loans 的建表迁移：实体在、pg 侧也要有，否则实体↔迁移漂移
  '*AddAssetLoans*',
  // 垂直模板 inventory_movements（进销存）的建表迁移：实体在、pg 侧也要有，否则实体↔迁移漂移
  '*AddInventoryMovements*',
  // 垂直模板 leave_requests（OA 审批）的建表迁移：实体在、pg 侧也要有，否则实体↔迁移漂移
  '*AddLeaveRequests*',
  // S6 generated module site_visit_requests: the table must exist on postgres too, or the entity
  // drifts from the migration schema.
  // S6 生成模块 site_visit_requests：pg 侧也要有这张表，否则实体↔迁移漂移。
  '*AddSiteVisitRequests*',
  '*AddSiteVisitRequestAttachments*',
  // CONF-3：确认行的渲染凭据两列（postgres 侧同样需要，否则实体要的列在 pg 上不存在）
  '*AddConfirmationRenderProof*',
  // AW-15: the claim row's decision basis (role + policy revision) — postgres needs it too, or the
  // entity's decided_role/policy_revision have no columns there.
  // AW-15：占位行的判定依据（角色 + 策略 revision）—— postgres 侧同样需要，否则实体要的
  // decided_role/policy_revision 在 pg 上不存在。
  '*AddClaimDecisionBasis*',
  // AW-17: the target-status lookup evidence table (the entity exists, so postgres needs it too).
  // AW-17：目标状态查询证据表（实体在、pg 侧也要有，否则实体↔迁移漂移）
  '*AddTargetStatusLookups*',
  // AW-20: the operation identity column, its partial unique lease index, and the side effect's
  // possible_duplicate marker (the entities exist, so postgres needs them too).
  // AW-20：操作身份列 + 在途租约部分唯一索引 + 副作用行的 possible_duplicate 标记（实体在，pg 侧也要有）
  '*AddOperationIdentity*',
  // P0-19 ⑧: the confirmation row's issue-time allow basis — postgres needs the column too.
  // P0-19 ⑧：确认行的签发时放行依据（postgres 侧同样需要，否则实体要的 authorization 列在 pg 上不存在）
  '*AddConfirmationAuthorization*',
  // AW-16 F-64: the claim row's governance disposition — postgres needs it too, or the entity's
  // decision_state has no column there.
  // AW-16 F-64：占位行的治理处置（窗口到期 / 待裁 / 已释放但结论未知）—— pg 侧同样需要，
  // 否则实体要的 decision_state 在 pg 上不存在。
  '*AddClaimDecisionState*',
  // 0-B retention: the tool-result body table (the entity exists, so postgres needs it too).
  // 0-B 留存：工具结果正文独立表（实体在，pg 侧也要有，否则实体↔迁移漂移）
  '*AddAiToolResultBodies*',
  '*AddAiAuditReleaseLookups*',
  // R-1: the lookup evidence's basis column (the entity exists, so postgres needs it too).
  // Exact substring, disjoint from `*AddTargetStatusLookups*` above, so neither glob leaks the other.
  // R-1：查询证据的读数种类列（实体在，pg 侧也要有，否则实体↔迁移漂移）。
  // 精确子串，不与上面的 `*AddTargetStatusLookups*` 重叠 —— 否则 sqlite 分支会漏进 pg 或反之。
  '*AddTargetStatusLookupBasis*',
  // R-26: the lookup evidence's retained-count column (the entity exists, so postgres needs it too).
  // Its own exact substring, disjoint from the two globs above: `*AddTargetStatusLookups*` needs the
  // trailing `s` and `*AddTargetStatusLookupBasis*` names another column.
  // R-26：查询证据的保留条数列（实体在，pg 侧也要有，否则实体↔迁移漂移）。自成一个精确子串，与上面
  // 两个通配都不重叠：`*AddTargetStatusLookups*` 需要末尾的 `s`，`*AddTargetStatusLookupBasis*` 说的是另一列。
  '*AddTargetStatusLookupRetainedCount*',
  // R-11: the inbound acceptance record (the entity exists, so postgres needs the table too).
  // R-11：入站受理记录（实体在，pg 侧也要有这张表）。
  '*AddInboundWriteAcceptances*',
  // R-14: the claim's participant events (the entity exists, so postgres needs the table too).
  // R-14：占位的参与者事件（实体在，pg 侧也要有这张表）。
  '*AddWriteClaimOwnership*',
  '*AddAuditRoleColumns*',
  // R-16 2b: executor identity and owner as columns of their own (additive, off-chain).
  // R-16 2b：执行方身份与归属各自成列（加性、链外）。
  '*AddAuditRoleIdentityColumns*',
  // R-20: the confirmation token as a join key on the audit row (additive, off-chain).
  // R-20：审计行上的确认 token 连接键（加性、链外）。
  '*AddAuditConfirmationToken*',
  // R-21: the editor-name snapshot on the operation-audit row (additive, off-chain).
  // R-21：操作审计行上的操作者用户名快照（加性、链外）。
  '*AddOperationAuditUsername*',
];

/** 有意排除于 postgres 的迁移（仅 sqlite；postgres 由 PostgresInitialSchema / PostgresIncrementalSchema 基线覆盖） */
export const POSTGRES_EXCLUDED_MIGRATIONS: string[] = [
  '1785822337546-InitialSchema',
  '1785833316992-AddNotifications',
  '1785893450719-AddKnowledgeArticles',
  '1785895751325-AddResetToken',
  '1785896628455-AddUserSessions',
  '1785898133089-AddEmailVerification',
  '1785906973286-AddOperationAuditLog',
  '1785911692442-AddPushTokens',
  '1785978305379-AddEventReminder',
  '1785984806873-AddTodos',
  '1785986020373-AddNotificationTargets',
  '1786842976966-AddSchemaConsistencyConstraints',
  '1788300000000-AddUserMfa',
  '1788400000000-AddMustChangePassword',
  '1797000000000-ExtendToolEffectResultTypeLen',
];
