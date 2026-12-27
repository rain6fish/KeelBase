// SPDX-License-Identifier: Apache-2.0

import { Injectable, Logger, Optional, Inject, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { AiToolSideEffect } from '../../governance-shared/entities/ai-tool-side-effect.entity';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import { EffectComparability } from '../entities/effect-comparability.entity';
import { AiWriteClaim, WRITE_CLAIM_DECISION_STATE, WRITE_CLAIM_STATUS } from '../entities/ai-write-claim.entity';
import { TargetStatusLookupRow } from '../entities/target-status-lookup.entity';
import {
  TARGET_STATUS,
  notExecutedReleasesHold,
  type TargetStatusLookup,
} from '../../governance-core/target-status';
// R-9: the dedup declaration is resolved by the pure helper in governance-core — governance-shared
// may not import `src/ai` at runtime (the import gate's strong criterion).
// R-9：去重声明由 governance-core 的纯助手解析 —— governance-shared 在运行时不得 import `src/ai`
//（import 门禁的强口径）。
import {
  resolveDedupDeclaration,
  type DedupDeclarationInput,
  type ResolvedDedupDeclaration,
} from '../../governance-core/tool-dedup';
import {
  parseMcpToolKey,
  resolveToolDestination,
} from '../../governance-core/tool-destination';
// R-15: the reading's stated warrant and scope are derived by governance-core, then checked at the
// use point before the reading is allowed to decide anything.
// R-15：读数的保证与范围由 governance-core 推导，使用点在让读数决定任何事之前先核对它。
import {
  READING_PURPOSE,
  READING_WARRANT_USE,
  checkReadingApplicability,
  deriveReadingApplicability,
  deriveReadingWarrant,
  type ApplicabilityCheck,
  type ApplicabilityMismatch,
  type ReadingWarrantStatement,
  type ReadingWarrantUse,
} from '../../governance-core/reading-warrant';
import type { ExternalRevoker } from '../../ai/proxy/proxy-revoker.service';
import { SIDE_EFFECT_REVOKER } from '../../governance-shared/services/side-effect-revoker';
import type { SideEffectRevoker } from '../../governance-shared/services/side-effect-revoker';
import { GOVERNANCE_REPORTER } from '../../governance-shared/services/governance-reporter.service';
import type { GovernanceReporter } from '../../governance-shared/services/governance-reporter.service';
import { AuditChainService } from '../../common/audit-chain/audit-chain.service';
import { OperationAuditService } from '../../operation-audit/operation-audit.service';
import type { ToolRegistry } from '../../ai/tools/tool-registry';
import { resolveRevokeClass, type RevokeClass } from './revoke-class';
import { TOOL_REGISTRY } from '../di-tokens';
import type { DeclaredSideEffect } from './effect-composition';
import { ConfigService } from '@nestjs/config';
import { staleThresholdMinutes } from '../../governance-core/revoke-staleness';
import {
  claimReconcilePassCap,
  claimReconcilePlan,
  claimReconcileSchedule,
} from '../../governance-core/claim-reconcile-schedule';
import { SideEffectSnapshotCaptor } from './side-effect-snapshot-captor';
import { buildKey, memberKey } from './effect-shared';
import { EffectChainWriter } from './effect-chain';
import { WriteClaimStore } from './write-claim.store';
// R-3: the release row's one builder lives in the decision service (the manual release's write
// point). Value import, not `import type`: the parameter is DI-injected and its metadata is what Nest
// resolves — a type-only import would erase it and inject `undefined` silently.
// R-3：释放行的唯一构造器在决定服务里（人工释放的写入点）。用值导入而非 `import type`：该参数由 DI
// 注入、Nest 靠元数据解析 —— 类型导入会把它抹掉并静默注入 `undefined`。
import {
  WriteClaimDecisionService,
  type TargetSettleTrigger,
} from './write-claim-decision.service';
import { EffectComparabilityStore } from './effect-comparability.store';
import { EffectDisputeStore } from './effect-dispute.store';
import { EffectRegistration } from './effect-registration';
import { EffectRevoke } from './effect-revoke';
import { EffectProjection } from './effect-projection';
import {
  EXTERNAL_REVOKER,
  TARGET_STATUS_PROBE,
  type ClaimAutoReconcileSummary,
  type ReconcileClaimResult,
  type RevokeBatchResult,
  type RevokeClaimOutcome,
  type RevokePatch,
  type RevokeResult,
  type RevokeRunBatchResult,
  type SideEffectSnapshot,
  type SplitGroupFinding,
  type HostHelpers,
  type TargetStatusProbe,
  type WriteClaimOutcome,
  type WriteToolContext,
} from './tool-effects.types';

// `sortKeys` is re-exported: it has two in-repo consumers whose imports must keep working.
// 拆分第一批（2026-10-11）：`sortKeys` 从这里**再导出** —— 它有两个仓内消费者
// （`ai.service.ts`、`tool-execution.service.ts`），搬走时不能把它们的 import 打断。
export { sortKeys } from './effect-shared';

// Re-exported so this module's surface is what it was before the move. `TargetComparison` is
// deliberately absent: it was never part of that surface.
// 拆分第二批（2026-10-11）：这些类型搬到了 `tool-effects.types.ts`，在此**再导出**，使本模块对外的
// 面子与搬动前一字不差。**唯一不在名单里的是 `TargetComparison`** —— 它此前就不是本模块的导出。
export {
  EXTERNAL_REVOKER,
  type ClaimAutoReconcileSummary,
  type RevokeBatchResult,
  type RevokeCascadeSummary,
  type RevokeClaimOutcome,
  type RevokeComparabilityAttempt,
  type RevokeComparabilityEvidence,
  type RevokeDisputeEvidence,
  type RevokeResult,
  type RevokeRunBatchResult,
  type SideEffectSnapshot,
  type SplitGroupFinding,
  type WriteClaimOutcome,
  type WriteToolContext,
} from './tool-effects.types';

/**
 * F-79: the actor recorded in `looked_up_by` when the hourly sweep asks — **who asked**, which is a
 * different fact from **whose identity the query carried** (`as_user_id`, always the original writer).
 *
 * It is deliberately not `'0'`: that value is the tool gate's privileged sentinel (the system account
 * that skips the role allow-list), and reusing it here would claim a privilege this call does not
 * have. This string names a scheduler, and nothing on the authorization path reads it.
 *
 * F-79：每小时清扫发起询问时记入 `looked_up_by` 的执行者 —— **谁问的**，这与**查询携带了谁的身份**
 *（`as_user_id`，永远是原写入者）是两件事。
 *
 * 有意不用 `'0'`：那是工具门控的特权哨兵（跳过角色白名单的系统账号），在这里复用等于声称一次本调用
 * 并不具备的特权。这个字符串命名的是一个调度器，授权路径上没有任何东西读它。
 */
export const SYSTEM_SWEEP_LOOKUP_ACTOR = 'system:sweep';

/**
 * HS-3 写工具幂等与补偿：
 * - 幂等：同会话同工具同参数（idempotencyKey）重复调用返回已有结果，防 LLM 重试/并发重复创建
 * - 可撤销：记录副作用（resultType+resultId），管理台可软删对应 event/todo（衔接 RG-3 回收站）
 */
@Injectable()
export class AiToolEffectsService {
  private readonly logger = new Logger(AiToolEffectsService.name);
  /** F-79: one automatic reconcile pass at a time (see `reconcileDueClaims`). / F-79：同一时刻只跑一趟。 */
  private _reconcilePassRunning = false;

  constructor(
    @InjectRepository(AiToolSideEffect)
    private readonly effectsRepo: Repository<AiToolSideEffect>,
    @Optional() @Inject(SIDE_EFFECT_REVOKER)
    private readonly revoker?: SideEffectRevoker,
    @Optional() @Inject(EXTERNAL_REVOKER)
    externalRevoker?: ExternalRevoker,
    // D2-3c：可选治理上报（业务系统配 GOVERNANCE_URL 时副作用双写）
    @Optional() @Inject(GOVERNANCE_REPORTER)
    private readonly reporter?: GovernanceReporter,
    // G-3 (§internal.17 ① G-3): the side-effect hash chain (AuditChainService; ai.module imports
    // AuditChainModule; absent ⇒ the chain degrades to unhashed).
    // The parameter used to be `import type` with no token, so its metadata erased to Object and Nest
    // injected undefined: no hash was ever written while `/verify` reported valid with checked 0. The
    // value import plus the explicit token is what makes the chain live.
    // G-3（§internal.17 ① G-3）：副作用哈希链（AuditChainService，ai.module 已 import AuditChainModule；缺失降级不链化）
    // 该参数原先用 `import type` 且无令牌，元数据退化成 Object，Nest 注入的是 undefined：链上从不写哈希，
    // 而 `/verify` 报 valid / checked 0。值导入加显式令牌才让链生效。
    @Optional() @Inject(AuditChainService) private readonly auditChain?: AuditChainService,
    // KB-6：工具注册表（解析副作用撤销能力档位快照；ToolRegistry 为 AiModule provider，构造器注入）
    @Optional() @Inject(TOOL_REGISTRY) private readonly toolRegistry?: ToolRegistry,
    // G-3 链写入串行化（postgres 走 DB 锁事务；缺失则退化为进程内串行）——见 _withChainWrite
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
    /**
     * docs/cascade-compensation.spec.md §6：补偿自身入 operation_audit（该表入哈希链 → 补偿自动入链）。
     * @Optional：治理台/单测装配可能没有 OperationAuditModule（缺则该链降级为无显式补偿行）。
     */
    @Optional() private readonly operationAudit?: OperationAuditService,
    /** REV-2：陈旧阈值来源（`REVOKE_STALE_MINUTES`）。@Optional：单测装配可省，省则用默认值。 */
    @Optional() private readonly configService?: ConfigService,
    /**
     * REV-9：撤销前重读目标，用作「还是不是我写的那条」的比对源。**必须与写入时同一个捕获器**
     * ——`after_snapshot` 就是它产的，换一个实现去读会得到不可比的形状（归一化不同即永远「漂移」）。
     * @Optional：缺失时判不了，如实不报（见 `_targetDrift`）。
     */
    @Optional() private readonly snapshotCaptor?: SideEffectSnapshotCaptor,
    /**
     * ACT-5/6 切片1：执行级幂等的占位行仓库。**放在构造器末尾**，使既有的位置式装配不被扰动。
     * @Optional：缺失即**退回旧行为**（`claimWrite` 报 `{won:true}`）——只在单测装配/降级接线时发生；
     * 生产由 `ai.module` 的 `TypeOrmModule.forFeature` 提供。**如实标注**：缺它时写不重复保护**不生效**。
     */
    @Optional()
    @InjectRepository(AiWriteClaim)
    private readonly claimsRepo?: Repository<AiWriteClaim>,
    /**
     * REV-17：可比性记录的**历史**（每次走到比对的撤销尝试一行）。同样**放在构造器末尾**，使既有的位置式
     * 装配不被扰动。@Optional：缺失即**退回「无历史」**（读侧返回 `[]`、写侧不 append）——只在单测装配/
     * 降级接线时发生；生产由 `ai.module` 的 `TypeOrmModule.forFeature` 提供。**如实标注**：缺它时这段历史
     * 记不下来（但既有的单列读数仍可读，见 `_recordComparability`）。
     */
    @Optional()
    @InjectRepository(EffectComparability)
    private readonly comparabilityRepo?: Repository<EffectComparability>,
    /**
     * AW-17: the read-only target-status probe (B path). Bound by `AiModule`; the governance process
     * binds neither it nor the lookup repository, and both optional parameters stay undefined there.
     * **Absent is not "not executed"** — the reconciliation reports `target-status-unavailable` and the
     * ledger keeps `claimed`.
     *
     * AW-17：只读目标状态探针（B 路径）。`AiModule` 才绑；治理进程两个都不绑，可选参数保持 undefined。
     * **缺席不等于「没执行」** —— 对账报 `target-status-unavailable`，账照样留 `claimed`。
     */
    @Optional()
    @Inject(TARGET_STATUS_PROBE)
    private readonly statusProbe?: TargetStatusProbe,
    /**
     * AW-17: the lookup evidence trail (one row per attempt). @Optional like the other repositories —
     * absent in hand-built test assemblies, where the evidence is still returned but not stored.
     *
     * AW-17：查询证据历史（每次尝试一行）。与其他仓储一样 @Optional —— 手工装配的单测里缺席，
     * 那时证据仍会返回，只是不落库。
     */
    @Optional()
    @InjectRepository(TargetStatusLookupRow)
    private readonly lookupsRepo?: Repository<TargetStatusLookupRow>,
    /**
     * R-3: who writes the `claim_release` row when a target's `not_executed` answer releases the hold.
     * The row's shape (detail prose + the off-chain evidence column) stays in that service's single
     * write point, so this path does not grow a second spelling of it.
     *
     * @Optional for the same reason the probe is: the governance process binds neither a probe nor a
     * lookup store, so it can never land a release and has nothing to record. In the app process both
     * arrive from `AiModule`. A hand-built assembly may leave it out; the release still converges, it
     * just leaves no chained row — and that is a wiring fact, not something this class can invent.
     *
     * R-3：目标答 `not_executed` 释放占位时，`claim_release` 行由它写。行的形状（散文 + 链外证据列）
     * 留在那个服务的唯一写入点，故这条路径不再长出第二份写法。
     *
     * `@Optional` 的理由与探针相同：治理进程既不绑探针、也不绑查询存储，永远落不了一次释放，也就没有
     * 要记的东西。应用进程里两者都由 `AiModule` 提供。手工装配可以不带它；此时释放照样收敛，只是不留
     * 带链的行 —— 那是接线事实，本类无从虚构。
     */
    @Optional() private readonly writeClaimDecision?: WriteClaimDecisionService,
    /**
     * The audit evidence one effect needs for the six answers: the `tool_call` row's authorization and
     * the `tool_confirmation` row's approver. @Optional like the other stores — the governance process
     * binds no audit repository, and a hand-built test assembly may leave it out. Absent means the read
     * face cannot answer; it never invents a gate or an approver.
     *
     * 一条副作用答六问所需的审计证据：`tool_call` 行的授权快照与 `tool_confirmation` 行的批准人。
     * 与其他存储一样 @Optional —— 治理进程不绑审计仓储，手工测试装配也可能省略。缺席只表示读面答不出，
     * 绝不替它编一道闸或一个批准人。
     */
    @Optional()
    @InjectRepository(AiAuditLog)
    private readonly auditLogsRepo?: Repository<AiAuditLog>,
  ) {
    // Built in the constructor body so the signature stays put. Exactly one instance: registration and
    // revocation share it, or the single-writer path ends up with two serialization queues.
    // 拆分第三批（2026-10-11）：链写入器在**构造器体内**建立 —— 构造器签名一字未动（有二十多处位置式
    // `new AiToolEffectsService(...)` 与两个 Nest 模块依赖它）。**只此一份**：登记与撤销共用同一个它，
    // 否则就是两条串行队列，单写者（sqlite）那条路上链丢更新。
    this.chain = new EffectChainWriter(this.effectsRepo, this.auditChain, this.dataSource);
    // AW-11: the connection goes to the claim store too, so the audit row's forward edge is written
    // in the same transaction as the claim's `audit_row_id`; without it the store writes claim-side only.
    // AW-11：连接一并交给占位行 store —— 审计行的正向边（`write_claim_id`）要与占位行的
    // `audit_row_id` 在同一事务里写；缺连接时 store 退回只写占位侧。
    this.claims = new WriteClaimStore(this.effectsRepo, this.claimsRepo, this.dataSource);
    this.comparability = new EffectComparabilityStore(this.comparabilityRepo, this.snapshotCaptor);
    // 争议侧回写撤销态列时走**服务上那一处** `_patchRevoke`（撤销侧也在用，单一实现）——
    // 以回调注入而不是各写一份：两条路写同一列，正是本仓反复修的那类缺陷的成因。
    this.dispute = new EffectDisputeStore(this.effectsRepo, (effect, patch: RevokePatch) =>
      this._patchRevoke(effect, patch),
    );
    // 宿主接缝（拆分第七批）：登记那一簇要问一句 `_resolveSnapshotClass`（A / 投影 / 撤销三簇共用，
    // 故留在这里），以**一个回调**注入 —— 不把整份服务递进去。
    this.registration = new EffectRegistration(
      this.effectsRepo,
      this.chain,
      this.dispute,
      this.claims,
      (toolName, resultType) => this._resolveSnapshotClass(toolName, resultType),
      this.reporter,
    );
    // 留在服务上的三样助手：撤销与投影**都要**它们，故在这里组装一次、两处共用同一个对象
    // （各写一份就是「同一状态、两处说」——本仓反复修的那类缺陷的成因）。
    const host: HostHelpers = {
      resolveSnapshotClass: (toolName, resultType) => this._resolveSnapshotClass(toolName, resultType),
      loadTarget: (type, id) => this._loadTarget(type, id),
      staleThresholdMinutes: () => this._staleThresholdMinutes(),
    };
    // 撤销那一簇的宿主接缝（拆分第八批）：上面三样 + 回写撤销态列那**一处**实现。
    this.revocations = new EffectRevoke(
      this.effectsRepo,
      this.registration,
      this.comparability,
      this.dispute,
      {
        ...host,
        // PRE-3: forward the retry option too — dropping it silently disables the terminal write's
        // retry (the failure would still be loud, but it would give up after one attempt).
        //
        // PRE-3：重试选项也要透传 —— 丢掉它会静默关掉终态写的重试
        //（失败仍会大声，但只试一次就放弃）。
        patchRevoke: (effect, patch: RevokePatch, opts) =>
          this._patchRevoke(effect, patch, opts),
      },
      this.revoker,
      this.dataSource,
      this.operationAudit,
      externalRevoker,
    );
    // 读侧投影（拆分第九批）：它读遍登记 / claims / 可比性 / 争议四家的注解列，故四家都收进来。
    this.projection = new EffectProjection(
      this.effectsRepo,
      this.claims,
      this.comparability,
      this.dispute,
      this.registration,
      host,
      // R-12: the triple beside the list reads the target's asks — the same optional store; absent is "cannot establish".
      // R-12：列表旁的事件三元组读目标的询问记录 —— 同一个可选存储，缺席即「无法确证」。
      this.lookupsRepo,
    );
  }

  /** 撤销 / 补偿（拆分第八批，2026-10-11 · 分两片）：实现在 `effect-revoke.ts`。 */
  private readonly revocations: EffectRevoke;

  /** 读侧投影（拆分第九批，2026-10-11）：实现在 `effect-projection.ts`。 */
  private readonly projection: EffectProjection;

  /** REV-3 跨组分裂检出（管理端）—— 转发给撤销那一簇。 */
  async findSplitGroups(
    limit = 100,
  ): Promise<{ count: number; truncated: boolean; splits: SplitGroupFinding[] }> {
    return this.revocations.findSplitGroups(limit);
  }

  /** 副作用登记（拆分第七批，2026-10-11）：实现在 `effect-registration.ts`。 */
  private readonly registration: EffectRegistration;

  /** 记录写工具副作用（execute 成功后调用）—— 转发给登记层。 */
  async record(
    ctx: WriteToolContext,
    resultType: string,
    resultId: number,
    snapshot?: SideEffectSnapshot,
  ): Promise<AiToolSideEffect> {
    return this.registration.record(ctx, resultType, resultId, snapshot);
  }

  /** 复合写工具登记（一次调用跨表落多行、同属一个补偿组）—— 转发给登记层。 */
  async recordGroup(
    ctx: WriteToolContext,
    effects: DeclaredSideEffect[],
    snapshots?: Array<SideEffectSnapshot | undefined>,
  ): Promise<AiToolSideEffect[]> {
    return this.registration.recordGroup(ctx, effects, snapshots);
  }

  /** 载入整组副作用（补偿组内全部行，按 id 升序 = 登记序；根在最前）—— 转发给登记层。 */
  async listGroup(compensationGroup: string): Promise<AiToolSideEffect[]> {
    return this.registration.listGroup(compensationGroup);
  }

  /** REV-1/4/5 · ARC-6 争议的标记、读取与确认（拆分第六批，2026-10-11）：实现在 `effect-dispute.store.ts`。 */
  private readonly dispute: EffectDisputeStore;

  /** ARC-6：确认一条争议（管理端动作）—— 转发给争议 store。 */
  async acknowledgeDispute(
    effectId: number,
    adminUserId: string,
  ): Promise<{ ok: boolean; reason?: 'not_found' | 'no_open_dispute'; acknowledgedAt?: string }> {
    return this.dispute.acknowledgeDispute(effectId, adminUserId);
  }

  /** REV-9/14/17 内容漂移比对与可比性记录（拆分第五批，2026-10-11）：实现在 `effect-comparability.store.ts`。 */
  private readonly comparability: EffectComparabilityStore;

  /** G-3 副作用链写入与校验（拆分第三批）：唯一实例，登记与撤销共用。 */
  private readonly chain: EffectChainWriter;

  /** ACT-5/6 执行级幂等的占位行（拆分第四批，2026-10-11）：实现在 `write-claim.store.ts`。 */
  private readonly claims: WriteClaimStore;

  /** G-3：副作用哈希链完整性校验 —— 转发给链写入器（实现在 `effect-chain.ts`）。 */
  async verifySideEffectChain(): Promise<{
    valid: boolean;
    checked: number;
    hashed: number;
    firstHashedId: number | null;
  }> {
    return this.chain.verify();
  }

  // ── ACT-5/6 执行级幂等：以下六个公开方法转发给 `this.claims`（实现见 `write-claim.store.ts`） ──
  // 公开面与搬动前一字不差：`tool-execution.service.ts` 与 `ai.service.ts` 的调用点不必知道这次拆分。

  /** 尝试幂等返回：同 key 已有副作用 → `{ existing: true, effect }`。 */
  async findExisting(key: string): Promise<{ existing: boolean; effect?: AiToolSideEffect }> {
    return this.claims.findExisting(key);
  }

  /** ACT-5/6：为写工具执行占位（唯一约束即仲裁点；AW-20 起另受跨会话操作租约约束）。 */
  async claimWrite(ctx: WriteToolContext): Promise<WriteClaimOutcome> {
    return this.claims.claimWrite(ctx);
  }

  /** 执行完成且副作用已登记 ⇒ 落定。 */
  async settleClaim(key: string, effectId: number | null): Promise<void> {
    return this.claims.settleClaim(key, effectId);
  }

  /** 本地实体写失败且确认未落库 ⇒ 释放占位。 */
  async releaseClaim(key: string, reason: string): Promise<void> {
    return this.claims.releaseClaim(key, reason);
  }

  /** ACT-5（消费者①）：把这次写的审计行挂到占位行上。 */
  async attachAuditRow(
    ref: { userId: string; conversationId?: string; toolName: string; argsJson: string },
    auditRowId: number,
  ): Promise<void> {
    return this.claims.attachAuditRow(ref, auditRowId);
  }

  /** 崩溃残留：仍是 `claimed` 且已超过阈值（可见、不自动解决）。 */
  async listStaleClaims(olderThanMs: number): Promise<AiWriteClaim[]> {
    return this.claims.listStaleClaims(olderThanMs);
  }

  /**
   * AW-17: reconcile one stuck write claim by asking the target **once**, read-only, whether it ran.
   *
   * The ledger already says *that* this write's outcome is unknown (`claimed`). This is the one thing
   * that was missing: a way to ask. It never re-sends the write, never retries, and never resolves an
   * unanswered query into `not_executed` — the ledger moves only on a real answer, and otherwise stays
   * `claimed` (`unknown`), with the attempt recorded so "never asked" and "asked, no answer" are
   * different readings.
   *
   * Three guards, each for a different mistake:
   * - **not `claimed`** ⇒ the outcome is already recorded; a query cannot improve on it.
   * - **not stale yet** ⇒ it may still be running; settling it now would race the live call.
   * - **no probe / no `statusPath`** ⇒ nothing to ask. Reported as `target-status-unavailable`; the
   *   same fact the coverage statement declares as a gap.
   *
   * The query carries the **original writer's** identity (the claim's `userId`), not the administrator's;
   * `lookedUpBy` records who asked.
   *
   * **A `not_executed` answer leaves a decision row, not only a moved ledger (R-3).** The hold row is
   * overwritten by any later re-claim, so the release is also written as one chained `claim_release`
   * row — the same action and builder a manual release uses — whose `detail` names who initiated
   * (`system:sweep` or a person), what the target answered, that the hold is released and re-claimable,
   * and that the effect stays unknown. A person's username travels beside the id as the row's
   * snapshot; the automatic pass has none, and the export reads its actor kind from the id.
   *
   * Since `audit-payload` v5 the other ending is recorded the same way: an `executed` answer that
   * applies settles the ledger **and** writes a `claim_settle` row, and a refusal to settle writes
   * its own `claim_settle` row — neither is written under `claim_release`, so no export reads a
   * settle as a release.
   *
   * **Only a reading strong enough to license a retry releases the hold (R-9).** A `not_executed` on a
   * **receipt** settles the question a release asks: the target's own acceptance record says the key
   * was never accepted, so re-sending cannot duplicate an effect that never happened. A
   * **current-state** sample — or one with no declared basis — says only "not there now"; a record can
   * be reversed or deleted later, so it cannot show that a non-idempotent effect never ran. Such a
   * reading releases only when the tool declares a `dedup` guarantee that names **this target** and
   * still covers the time since the write attempt (F-146/F-148); a bare `yes`, an unknown window, an
   * expired one and a guarantee about another target all read as `unknown`. `no`, `unknown` and an
   * absent declaration read as "no guarantee" too, because silence cannot license a retry. Note
   * `dedup` is about the **target honouring the key**, not about the effect being idempotent — no
   * declaration says the latter, so it is never inferred. When the
   * reading cannot release, the ledger stays `claimed`, a `claim_release` row opening
   * `release refused (weak_reading)` names the reading (who asked, by what query, its conclusion and
   * basis) and the history before it, and the result is `not_released`.
   *
   * AW-17：对一条卡住的写占位做一次对账 —— 向目标**只问一次**、只读，问它到底跑了没有。
   *
   * 账上已经说了这笔写的结局未知（`claimed`）。此前缺的正是「能问」这一条路。它不重发写、不重试，
   * 也绝不把没有答案的查询收敛成 `not_executed` —— 只有**真答案**才让账动，否则保持 `claimed`
   * （即 `unknown`），并把这次尝试记下来，使「从没问过」与「问了没答案」是两个读数。
   *
   * 三道守卫，各防一种错：
   * - **已不是 `claimed`** ⇒ 结局已经记下，查询改不好它。
   * - **还没到陈旧阈值** ⇒ 可能仍在执行，此时落定会与活着的调用抢。
   * - **没有探针 / 没有 `statusPath`** ⇒ 没东西可问。报 `target-status-unavailable`；这正是覆盖声明
   *   要作为缺口声明的那件事。
   *
   * 查询携带**原写入者**的身份（占位行的 `userId`），不是管理员的；`lookedUpBy` 记下是谁发起的。
   *
   * **`not_executed` 的答案留下的是一份决定，不只是一个被移过的账（R-3）。** 占位行会被之后任何一次
   * 重占位覆盖，故这次释放同时写成一条带链的 `claim_release` 行 —— 与人工释放同一动作、同一构造器 ——
   * `detail` 写明谁发起（`system:sweep` 还是人）、目标答了什么、占位已释放且可重占位、效果仍未知。
   * 由人发起时，用户名与 id 一起作为行的快照；自动清扫没有名字，导出从 id 读出主体的种类。
   *
   * 自 `audit-payload` v5 起，相反的结局同样记下：适用的 `executed` 答案让账落定**并**写一条
   * `claim_settle` 行；拒绝落定也写自己的 `claim_settle` 行 —— 两者都不写在 `claim_release` 下，
   * 故没有导出会把落定读成释放。
   *
   * **只有强到足以授权重试的读数才释放占位（R-9）。** **收据**上的 `not_executed` 回答了释放要问的
   * 问题：目标自己的受理记录说这个键从未被接受，故重发不可能重复一个从未发生的效果。**当前状态**
   * 采样 —— 或没有声明种类的读数 —— 只说了「现在不在」；记录之后可能被撤销或删除，故它证明不了非幂等
   * 效果从未落地。这种读数只有在工具声明了**关于这个目标**、且仍覆盖自写尝试起已过时长的 `dedup`
   * 保证（F-146/F-148）时才放行；裸 `yes`、未知窗口、已过期、关于另一个目标，一律按 `unknown`。`no`、
   * `unknown` 与缺席声明一律读作「没有保证」，因为沉默不能授权重试。注意 `dedup` 说的是**目标遵守该
   * 键**，不是效果幂等 —— 没有任何声明说后者，故绝不推断。读数不能放行时，账保持 `claimed`，一条以
   * `release refused (weak_reading)` 开头的 `claim_release` 行点名那份读数（谁问的、按什么查的、结论
   * 与种类）及其之前的读数历史，结果为 `not_released`。
   */
  async reconcileClaim(
    claimId: number,
    byUserId: string,
    byUsername?: string,
  ): Promise<ReconcileClaimResult> {
    const claim = this.claimsRepo ? await this.claimsRepo.findOne({ where: { id: claimId } }) : null;
    if (!claim) {
      // `absent` is not a claim status: there is no row. Reporting `unknown` here would read as the
      // ledger's unknown state, which is a different thing from "no such claim".
      // `absent` 不是占位状态：是根本没有这一行。在这里报 `unknown` 会被读成账上的未知态 —— 与
      // 「没有这条占位」是两回事。
      return { outcome: 'not_found', conclusion: TARGET_STATUS.UNKNOWN, claimStatus: 'absent', evidence: null };
    }
    if (
      claim.status !== WRITE_CLAIM_STATUS.CLAIMED ||
      // AW-16 F-63: a hold a person released stays `claimed` on the ledger because the truth is
      // unknown, but its disposition is recorded. A later query must not overwrite that decision with
      // a reading it did not have — the release already said "nobody knows, and nobody will re-send".
      // AW-16 F-63：人已释放的占位在账上仍是 `claimed`（真相未知），但处置已经记下。后来的查询不得
      // 用它当时并不掌握的读数覆盖那份决定 —— 那次释放已经说了「没人知道，也不再重发」。
      claim.decisionState === WRITE_CLAIM_DECISION_STATE.CLOSED_UNKNOWN
    ) {
      return {
        outcome: 'not_claimable',
        conclusion: TARGET_STATUS.UNKNOWN,
        claimStatus: claim.status,
        evidence: null,
      };
    }
    const cutoff = Date.now() - this._staleThresholdMinutes() * 60_000;
    if (claim.claimedAt.getTime() > cutoff) {
      return {
        outcome: 'not_stale',
        conclusion: TARGET_STATUS.UNKNOWN,
        claimStatus: claim.status,
        evidence: null,
      };
    }

    // One query, never a write. With no probe the answer is candidly "we cannot ask" — the word choice
    // matters more than the branch: `target-status-unavailable` says the target was not consulted,
    // where `not_executed` would claim a write did not happen.
    // 一次查询，绝不是写。没有探针时答案是坦白的「问不到」—— 用哪个词比走哪个分支更要紧：
    // `target-status-unavailable` 说的是没问过目标，而 `not_executed` 会断言那次写没发生。
    const evidence = this.statusProbe
      ? await this.statusProbe.lookup(
          claim.toolName,
          claim.idempotencyKey,
          claim.userId,
          // R-24: the attempt instant, not "now" — a history window that starts after this cannot
          // reach the key's moment, and comparing against the query time would miss that.
          // R-24：尝试时刻，不是「现在」—— 晚于它才开始的保留窗口到不了该键的时刻，拿查询时刻比会漏掉。
          claim.claimedAt,
        )
      : {
          queriedAt: new Date().toISOString(),
          queryMethod: 'GET',
          queryPath: '',
          conclusion: TARGET_STATUS.UNKNOWN,
          reason: 'target-status-unavailable' as const,
          // R-1: no answer, so no basis. / R-1：没有答案，也就没有种类。
          basis: null,
          // R-26: the target was not asked, so it disclosed no count.
          // R-26：目标没被问过，也就没披露过条数。
          retainedCount: null,
        };
    // R-6b residual: whether **this** ask's row landed is a fact only the writer knows. The release
    // row must carry it, or older readings will read as evidence of an answer that was never recorded.
    // R-6b 残留：**这一次**询问的行有没有落库，只有写方知道。释放行必须带上它，否则更早的读数会被
    // 读成一次根本没记下的答案的证据。
    const lookupRecorded = await this._recordLookup(claim, byUserId, evidence);

    if (evidence.conclusion === TARGET_STATUS.UNKNOWN) {
      return {
        outcome: 'unresolved',
        conclusion: TARGET_STATUS.UNKNOWN,
        claimStatus: claim.status,
        evidence,
      };
    }

    // R-15 AC3: a real answer may still be about **something else** — another tool or destination,
    // another subject's record, an observation from before this attempt began, another purpose. Such
    // a reading is not "applicable with a caveat"; it decides nothing, and the refusal is recorded.
    // The reading and the proposed use are derived from the same row and the same attempt, so what
    // this check can actually catch here is a reading observed before the attempt began and a target
    // identity that cannot be established — exactly the two ways a fresh reading can still be about
    // the wrong thing.
    //
    // R-15 AC3：真答案仍可能关于**别的东西** —— 别的工具或目的地、别人的记录、本次尝试之前的观测、
    // 别的目的。这样的读数不是「带保留地适用」，它什么都不决定，且拒绝要被记录。此处读数与拟议用途
    // 取自同一行、同一次尝试，故这里的检查实际能逮住两件事：观测早于本次尝试、以及目标身份定不下来 ——
    // 正是一条新读数仍可能「关于错的东西」的两种方式。
    let releaseStatement: ReadingWarrantStatement | undefined;
    let settleTrigger: TargetSettleTrigger | undefined;
    if (evidence.conclusion === TARGET_STATUS.EXECUTED) {
      const settle = this._readingStatement(claim, evidence, READING_WARRANT_USE.SETTLE);
      settleTrigger = {
        byUserId,
        byUsername,
        automatic: byUserId === SYSTEM_SWEEP_LOOKUP_ACTOR,
        conclusion: TARGET_STATUS.EXECUTED,
        queryMethod: evidence.queryMethod,
        queryPath: evidence.queryPath,
        queriedAt: evidence.queriedAt,
      };
      if (!settle.check.applicable) {
        // The target said it executed, but the reading does not apply to settling this hold. The
        // ledger stays `claimed`, and the refusal is recorded on its own action row: since
        // `audit-payload` v5 a settle has a `claim_settle` action, so writing it under
        // `claim_release` (a release record) would be read as a release — the row must not do that.
        // 目标说执行过，但读数不适用于落定这条占位。账保持 `claimed`，且拒绝记在自己的动作行上：
        // 自 `audit-payload` v5 起落定有 `claim_settle` 动作，写在 `claim_release`（释放记录）下面会被
        // 读成一次释放 —— 这一行不能那么做。
        await this.writeClaimDecision?.recordSettleRefusal(
          claim,
          settleTrigger,
          settle.check.mismatch as ApplicabilityMismatch,
        );
        return {
          outcome: 'not_applicable',
          conclusion: evidence.conclusion,
          claimStatus: claim.status,
          evidence,
        };
      }
    }

    // R-9: a `not_executed` releases only when the reading can license a retry. A receipt is about
    // "was this key ever accepted", which is the release question itself, so it releases any effect.
    // A current-state sample (or a reading with no declared basis) only says "not there now"; it
    // releases only when the tool declares a dedup guarantee about **this target** that still covers
    // the time since the write attempt — the one guarantee that makes re-sending the same key safe.
    // A bare `yes`, an unknown window, an expired one and a guarantee about another target all
    // resolve to `unknown`; `no` / `unknown` / no declaration read as "no guarantee" — silence cannot
    // license a retry — and no declaration anywhere says an effect is idempotent, so that is never
    // inferred.
    //
    // The hold is **not** moved here: `status` stays `claimed`, so `claimWrite` keeps refusing the
    // same key and nothing is silently retried. The refusal is still a decision, so it is recorded on
    // the same chain/action a release uses, with `detail` opening `release refused (weak_reading)`.
    //
    // R-9：`not_executed` 只有在读数足以授权重试时才释放。收据回答的正是「这个键是否曾被接受」，
    // 也就是释放本身要问的问题，故它对任何效果都放行。当前状态采样（或没有声明种类的读数）只说了
    // 「现在不在」；只有工具声明了**关于这个目标**、且仍覆盖自写尝试起已过时长的去重保证时才放行 ——
    // 那是让重发同一个键安全的唯一保证。裸 `yes`、未知窗口、已过期、关于另一个目标一律解析为
    // `unknown`；`no` / `unknown` / 无声明一律读作「没有保证」—— 沉默不能授权重试 —— 而本仓没有任何
    // 声明说某个效果幂等，故绝不推断。
    //
    // 这里**不**移动占位：`status` 仍是 `claimed`，故 `claimWrite` 继续拒绝同一个键，不会有任何静默
    // 重试。但这份拒绝仍是一次决定，故与释放同一动作、同一条链记下来，`detail` 以
    // `release refused (weak_reading)` 开头。
    if (evidence.conclusion === TARGET_STATUS.NOT_EXECUTED) {
      const dedup = this._resolveDedup(claim.toolName, claim.claimedAt);
      const trigger = {
        byUserId,
        byUsername,
        automatic: byUserId === SYSTEM_SWEEP_LOOKUP_ACTOR,
        conclusion: evidence.conclusion,
        queryMethod: evidence.queryMethod,
        queryPath: evidence.queryPath,
        queriedAt: evidence.queriedAt,
      };
      // R-15 AC3 first, then the R-9 gate: a reading that does not apply is refused for **that**
      // reason, not silently read as a weak reading. The two refusals share the row shape; only the
      // `detail` prefix and the named segment differ.
      // 先 R-15 AC3，再 R-9 的闸：不适用的读数按**那个**理由拒绝，而不是被悄悄读成弱读数。两种拒绝
      // 同形，只有 `detail` 开头与点名的段不同。
      const release = this._readingStatement(
        claim,
        evidence,
        READING_WARRANT_USE.RELEASE,
        dedup,
      );
      if (!release.check.applicable) {
        await this.writeClaimDecision?.recordNotApplicableRefusal(
          claim,
          trigger,
          release.check.mismatch as ApplicabilityMismatch,
          lookupRecorded,
        );
        return {
          outcome: 'not_applicable',
          conclusion: evidence.conclusion,
          claimStatus: claim.status,
          evidence,
        };
      }
      if (!notExecutedReleasesHold(evidence.basis, dedup.effective)) {
        await this.writeClaimDecision?.recordWeakReadingRefusal(
          claim,
          { ...trigger, basis: evidence.basis, dedup },
          lookupRecorded,
        );
        return {
          outcome: 'not_released',
          conclusion: evidence.conclusion,
          claimStatus: claim.status,
          evidence,
        };
      }
      // The decision this release rests on: frozen beside the copied readings below, so a later
      // reader compares the copy with its own scope instead of re-deriving against a tool that may
      // have been re-pointed since.
      // 这次释放所依据的决定：冻结在下面的读数拷贝旁，后来的读者拿拷贝与它自己的范围比较，而不必对着
      // 一个可能已被改指的工具重推。
      releaseStatement = release.statement;
    }

    const landed = await this.claims.reconcileClaim(claim, evidence.conclusion);
    if (!landed) {
      // Someone settled (or released) the same claim between our read and this write. Report them, do
      // not overwrite: their outcome came from the execution path, ours from a query.
      // 在我们读与写之间有人落定（或释放）了同一条占位。如实报出、**不覆盖**：他们的结局来自执行
      // 路径，我们的来自一次查询。
      const after = this.claimsRepo ? await this.claimsRepo.findOne({ where: { id: claimId } }) : null;
      return {
        outcome: 'not_claimable',
        conclusion: evidence.conclusion,
        claimStatus: after?.status ?? claim.status,
        evidence,
      };
    }
    // R-3: a release the target's answer caused is a **decision**, and the hold row does not keep it:
    // a re-claim reuses that row and clears `status` / `releaseReason` / `claimedAt`. So the decision
    // goes onto the chain through the same `claim_release` builder a manual release uses — same action,
    // same shape, `detail` naming who initiated, what the target answered, and that the hold is
    // released and re-claimable while the effect stays unknown.
    //
    // Written only here, after the conditional update reported that it moved: a row written before the
    // update could record a release that lost a race to a concurrent settle or a human release.
    //
    // R-3：目标回答引起的释放是一次**决定**，而占位行留不住它：重占位会复用那一行并清掉
    // `status` / `releaseReason` / `claimedAt`。故这份决定经与人工释放**同一个** `claim_release`
    // 构造器上链 —— 同一动作、同一形状，`detail` 写明谁发起、目标答了什么、占位已释放且可重占位、
    // 效果仍未知。
    //
    // 只在这里写，且在条件更新报「已动」之后：先写的话，可能记下一次输给并发落定或人工释放的释放。
    if (evidence.conclusion === TARGET_STATUS.NOT_EXECUTED) {
      await this.writeClaimDecision?.recordTargetRelease(
        claim,
        {
          byUserId,
          byUsername,
          automatic: byUserId === SYSTEM_SWEEP_LOOKUP_ACTOR,
          conclusion: evidence.conclusion,
          queryMethod: evidence.queryMethod,
          queryPath: evidence.queryPath,
          queriedAt: evidence.queriedAt,
        },
        lookupRecorded,
        // R-15: what the deciding reading supports and the scope it holds under, frozen with the
        // decision. The release above only ran because this check passed, so the frozen statement is
        // the one the decision actually rested on.
        // R-15：决定读数支持什么、成立在什么范围，随决定一起冻结。上面的释放只在检查通过后才发生，
        // 故冻结的陈述就是决定实际依据的那一份。
        releaseStatement,
      );
    } else if (evidence.conclusion === TARGET_STATUS.EXECUTED && settleTrigger) {
      // v1.25.0: the settle is a decision too, and the ledger does not keep it — a later state move
      // would overwrite the row. It is recorded on its own action (`claim_settle`), never on
      // `claim_release`, so no export can read it as a release. Written only after the conditional
      // update moved, for the same race reason as the release row.
      // v1.25.0：落定同样是决定，而账留不住它 —— 之后的状态迁移会覆盖那一行。它记在自己的动作
      //（`claim_settle`）上，绝不在 `claim_release` 上，故任何导出都读不成释放。与释放行同一竞态
      // 理由：只在条件更新报「已动」之后写。
      await this.writeClaimDecision?.recordSettleDecision(claim, settleTrigger);
    }

    return {
      outcome: 'reconciled',
      conclusion: evidence.conclusion,
      claimStatus:
        evidence.conclusion === TARGET_STATUS.EXECUTED
          ? WRITE_CLAIM_STATUS.SETTLED
          : WRITE_CLAIM_STATUS.RELEASED,
      evidence,
    };
  }

  /**
   * F-79: the hourly sweep's half of reconciliation — ask the target again, **a bounded number of
   * times**, on a decaying schedule, then park the row and let the read surface say it is parked.
   *
   * Before this, a hold in `awaiting_decision` was a question nobody asked twice: the only way to ask
   * was an administrator pressing reconcile, and nothing ever did it on its own. Now every hour it
   * asks whatever is due — and stops after the last interval, because "ask forever" is traffic the
   * target never agreed to.
   *
   * What keeps this honest:
   * - **Every ask goes through `reconcileClaim`.** The guards, the evidence row, and the target-side
   *   identity (`asUserId` = the original writer) stay single-sourced; the only thing this adds is
   *   **who asked** — `SYSTEM_SWEEP_LOOKUP_ACTOR`. "Who asked" and "as whom it asked" are two
   *   different facts, and the sweep is a new answer to the first, not to the second.
   * - **No probe, or no usable `statusPath` ⇒ skip, no evidence row.** An hourly
   *   `target-status-unavailable` row would be noise about our own configuration, not about the write.
   * - **No lookup store ⇒ no automatic asks at all.** Without the evidence table the attempt count
   *   cannot be read back, so the budget could not be enforced; asking would then be unbounded by
   *   construction. A missing store is a wiring defect, and its safe reading is "do not ask".
   * - **One row at a time, never concurrent, never retried, and at most `CLAIM_RECONCILE_MAX_PER_PASS`
   *   asks per pass.** The schedule is what makes a row due; nothing else re-sends. The per-pass cap is
   *   a burst bound: without it a backlog of a hundred due rows would send a hundred GETs in one pass.
   *   Rows left over stay due and are served next hour, oldest first.
   *
   * Rows are read fresh each hour, so a claim that converged (by a person or by a late completion)
   * simply stops being a candidate.
   *
   * F-79：每小时清扫那一半的对账 —— **有界次数**、按衰减计划再问目标，然后搁置该行，并由读面说明它被搁置了。
   *
   * 在此之前，`awaiting_decision` 里的占位是一个没人问第二遍的问题：唯一的问法是管理员按下对账，而没有任何
   * 东西会自己去做。现在每到整点，它把到期的都问一遍 —— 并在最后一个间隔之后停下，因为「一直问」是目标没答应
   * 过的流量。
   *
   * 让这件事保持诚实的几条：
   * - **每一次询问都走 `reconcileClaim`**。守卫、证据行、目标侧身份（`asUserId` = 原写入者）仍是单源；
   *   这里只新增一个事实 —— **谁问的** —— 即 `SYSTEM_SWEEP_LOOKUP_ACTOR`。「谁问的」与「以谁的身份问的」
   *   是两件事，清扫是对前者给出的新答案，不是对后者。
   * - **没有探针、或没有可用的 `statusPath` ⇒ 跳过，不写证据行。** 每小时一条
   *   `target-status-unavailable` 记的是我们自己的配置，不是那次写，那是噪声。
   * - **没有查询证据仓储 ⇒ 完全不自动问。** 缺了那张表就读不回次数，预算也就无从执行；此时的询问按构造是
   *   无界的。缺仓储是接线缺陷，它安全的读法是「不要问」。
   * - **一次一行，不并发、不重试；每趟最多问 `CLAIM_RECONCILE_MAX_PER_PASS` 条。** 让一行到期的是计划，
   *   别处不再重发。每趟上限界的是**突发**：没有它，一百条到期的行会在一趟里发一百个 GET。剩下的行仍然
   *   到期，下一趟按最老的先问。
   *
   * 每轮都重读占位行，故已经收敛的行（人或迟到的完成让它动的）自然不再是候选。
   */
  async reconcileDueClaims(now: Date = new Date()): Promise<ClaimAutoReconcileSummary> {
    const summary: ClaimAutoReconcileSummary = {
      candidates: 0,
      asked: 0,
      converged: 0,
      unresolved: 0,
      held: 0,
      notApplicable: 0,
      skippedUnaskable: 0,
      skippedExhausted: 0,
      skippedNotDue: 0,
      refused: 0,
      failed: 0,
      deferredByPassCap: 0,
    };
    // Re-entrancy: two overlapping passes in one process could send two GETs for the same row before
    // either records its attempt — exactly the concurrency this item forbids. One pass at a time.
    // (Across processes there is no lease; that is a scale-out question, stated in the spec, not
    // silently pretended here.)
    // 可重入保护：同一进程里两趟重叠时，可能在任一方记下尝试之前对同一行发出两次 GET —— 正是本条禁止的并发。
    // 同一时刻只跑一趟。（跨进程没有租约；那是横向扩展的问题，写在 spec 里，而不是在这里悄悄假装解决。）
    if (this._reconcilePassRunning) return summary;
    this._reconcilePassRunning = true;
    try {
      return await this._reconcileDueClaimsPass(summary, now);
    } finally {
      this._reconcilePassRunning = false;
    }
  }

  /** One pass of {@link reconcileDueClaims}; the re-entrancy gate lives in the public method. */
  private async _reconcileDueClaimsPass(
    summary: ClaimAutoReconcileSummary,
    now: Date,
  ): Promise<ClaimAutoReconcileSummary> {
    const claimsRepo = this.claimsRepo;
    if (!claimsRepo || !this.lookupsRepo) return summary;

    // The queued holds: the standstill of a window that ended. `decision_state` is the only condition
    // beyond the status — a human-released row (`closed_unknown`) must not be asked again.
    // 待裁队列里的滞留：在途窗口结束后的停摆。除状态外只看 `decision_state` —— 人已释放的行
    //（`closed_unknown`）不得再被询问。
    const rows = await claimsRepo
      .createQueryBuilder('c')
      .where('c.status = :status', { status: WRITE_CLAIM_STATUS.CLAIMED })
      .andWhere('c.decisionState = :decisionState', {
        decisionState: WRITE_CLAIM_DECISION_STATE.AWAITING_DECISION,
      })
      .orderBy('c.claimedAt', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .getMany();
    summary.candidates = rows.length;
    if (rows.length === 0) return summary;

    const plan = claimReconcilePlan(
      this.configService?.get<number>('CLAIM_RECONCILE_MAX_ATTEMPTS'),
      this.configService?.get<string>('CLAIM_RECONCILE_BACKOFF_MINUTES'),
    );
    // Rows arrive oldest first (`claimedAt ASC, id ASC`), so the cap below serves the holds that have
    // waited longest and never lets a newer row jump the queue.
    // 行按最老在前（`claimedAt ASC, id ASC`）读出，故下面的上限先把等得最久的问掉，新行永远不插队。
    const perPassCap = claimReconcilePassCap(
      this.configService?.get<number>('CLAIM_RECONCILE_MAX_PER_PASS'),
    );
    const stats = await this._lookupStats(rows.map((r) => r.idempotencyKey));

    for (const row of rows) {
      if (!this.statusProbe?.canAsk(row.toolName)) {
        summary.skippedUnaskable++;
        continue;
      }
      const prior = stats.get(row.idempotencyKey);
      const schedule = claimReconcileSchedule(
        row.claimedAt,
        prior?.lastAt ?? null,
        prior?.count ?? 0,
        plan,
        now,
      );
      if (schedule.stopped) {
        summary.skippedExhausted++;
        continue;
      }
      if (!schedule.due) {
        summary.skippedNotDue++;
        continue;
      }
      if (summary.asked >= perPassCap) {
        // The pass is spent. This row stays due and is served next hour — it is deferred, not
        // un-scheduled; the read surface still reports a past `autoReconcileDueAt` for it.
        // 这一趟的额度用完了。该行仍然到期，下一趟再问 —— 它是被顺延，不是被取消排期；读面对它仍然给一个
        // 已经过去的 `autoReconcileDueAt`。
        summary.deferredByPassCap++;
        continue;
      }
      // B-3: one row must not spend the hour for the rest. A throw here is usually the decision row's
      // audit write failing after the ledger already moved; the row is not retried in this pass, so the
      // claim id goes into the log for a manual reconcile, and the remaining due holds are still asked.
      //
      // B-3：一行不得替其余行花掉这个小时。这里的抛出通常是账已动过、决定行的审计写失败；本趟不重试该行，
      // 故把占位 id 写进日志供人工对账，其余到期的占位照问。
      try {
        const result = await this.reconcileClaim(row.id, SYSTEM_SWEEP_LOOKUP_ACTOR);
        if (result.outcome === 'reconciled') {
          summary.asked++;
          summary.converged++;
        } else if (result.outcome === 'unresolved') {
          summary.asked++;
          summary.unresolved++;
        } else if (result.outcome === 'not_released') {
          // R-9: a real answer we could not act on. The query was sent (`asked`), but the ledger
          // stayed `claimed` — neither a convergence nor a silent guard refusal.
          // R-9：拿到了真相却没能放行。查询确实发了（`asked`），但账仍是 `claimed` —— 既不是收敛，
          // 也不是守卫静默拒绝。
          summary.asked++;
          summary.held++;
        } else if (result.outcome === 'not_applicable') {
          // R-15: a real answer refused because the reading did not apply to this use. `asked`, and
          // its own bucket — the refusal is about scope, not strength.
          // R-15：真答案因读数不适用被拒。计入 `asked`，各自成桶 —— 拒绝关乎范围，不关乎强弱。
          summary.asked++;
          summary.notApplicable++;
        } else {
          // A guard refused between our read and the query (someone settled or released it first).
          // 我们读到查询之间守卫拒了（有人先落了定或释放了它）。
          summary.refused++;
        }
      } catch (err) {
        summary.failed++;
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `写占位自动对账：占位 #${row.id} 失败，本趟继续（累计失败 ${summary.failed}）：${message}`,
        );
      }
    }

    if (summary.asked > 0 || summary.failed > 0) {
      this.logger.log(
        `写占位自动对账：问 ${summary.asked} 条（收敛 ${summary.converged} / 未答 ${summary.unresolved} / 弱读数留滞 ${summary.held} / 读数不适用 ${summary.notApplicable}），` +
          `失败 ${summary.failed} 条，` +
          `上限 ${plan.maxAttempts} 次 / 每趟 ${perPassCap} 条；跳过：不可查 ${summary.skippedUnaskable} / ` +
          `已问满 ${summary.skippedExhausted} / 未到期 ${summary.skippedNotDue} / 因上限顺延 ${summary.deferredByPassCap}`,
      );
    }
    return summary;
  }

  /**
   * Per-key attempt count and latest attempt, in one round trip. The count is every recorded lookup
   * row for the key — whoever asked — because the automatic budget is one number, not two.
   *
   * 每个键的询问次数与最近一次，一次查询取回。次数是该键**所有**已记录的查询行，不论谁问的 —— 自动预算是
   * 一个数，不是两个。
   */
  private async _lookupStats(
    keys: string[],
  ): Promise<Map<string, { count: number; lastAt: Date | null }>> {
    const stats = new Map<string, { count: number; lastAt: Date | null }>();
    const repo = this.lookupsRepo;
    const unique = [...new Set(keys)];
    if (!repo || unique.length === 0) return stats;
    const rows = await repo.find({
      where: { idempotencyKey: In(unique) },
      order: { at: 'DESC', id: 'DESC' },
    });
    for (const row of rows) {
      const entry = stats.get(row.idempotencyKey);
      if (entry) entry.count++;
      else stats.set(row.idempotencyKey, { count: 1, lastAt: row.at });
    }
    return stats;
  }

  /**
   * AW-17: record one lookup as an evidence row. A failed insert only warns — the ledger moves on the
   * target's own answer, not on this table.
   *
   * R-6b residual: the outcome is returned so the caller can say whether **this** ask was recorded.
   * Swallowing the failure here and leaving the fact only in a log is what let an older reading stand
   * in for a missing one on the release row.
   *
   * AW-17：把一次查询落成证据行。落库失败只告警 —— 账的移动由目标自己的回答支撑，不由这张表。
   *
   * R-6b 残留：结果要返回给调用方，好让它说得出**这一次**询问有没有记下。把失败吞在这里、只留在日志里，
   * 正是旧读数得以在释放行上冒充缺失那一条的原因。
   */
  private async _recordLookup(
    claim: AiWriteClaim,
    byUserId: string,
    evidence: TargetStatusLookup,
  ): Promise<boolean> {
    const repo = this.lookupsRepo;
    if (!repo) return false;
    try {
      await repo.save(
        repo.create({
          idempotencyKey: claim.idempotencyKey,
          toolName: claim.toolName,
          lookedUpBy: byUserId,
          asUserId: claim.userId,
          queryMethod: evidence.queryMethod,
          queryPath: evidence.queryPath,
          conclusion: evidence.conclusion,
          reason: evidence.reason,
          // R-1: `null` unless the target declared a basis alongside a real answer.
          // R-1：只有目标随真答案声明了种类才有值，否则为 `null`。
          basis: evidence.basis,
          // R-26: the count the target disclosed about its retained history, or `null`. Recorded so a
          // later reading can be compared with this one; it never moves the ledger.
          // R-26：目标就它保留的历史披露的条数，或 `null`。记录它是为了让后一次读数能对照这一次；它不动账。
          retainedCount: evidence.retainedCount,
        }),
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `[AiToolEffects] AW-17 target-status lookup not recorded (${claim.idempotencyKey}): ${(err as Error).message}`,
      );
      return false;
    }
  }

  /**
   * R-9 follow-up (F-146/F-148): the tool's `dedup` declaration, resolved against **this** tool's
   * target and the age of **this** write attempt. The window is measured from `claimedAt` — the
   * attempt that last sent the key — not from the original claim, because a re-claim resets that
   * timestamp and the target can only dedup against a key it still remembers.
   *
   * A bare `yes`, an unknown window, an expired one and a guarantee about another target all
   * resolve to `unknown`; only a `{ target, windowSeconds }` declaration that matches and still
   * covers the elapsed time keeps `effective = yes`. Absent tool registry (hand-built assembly,
   * governance process) or an unregistered name is `undeclared` — the same reading as an undeclared
   * tool, and the one that cannot license a retry.
   *
   * R-9 后续（F-146/F-148）：工具的 `dedup` 声明，对着**这个**工具的目标与**这一次**写尝试的年龄解析。
   * 窗口从 `claimedAt` 起算 —— 最后一次发出该键的尝试 —— 而不是最初的占位，因为重占位会重置这个时间戳，
   * 而目标只能对它还记得的键去重。
   *
   * 裸 `yes`、未知窗口、已过期、以及关于另一个目标的保证，一律解析为 `unknown`；只有
   * `{ target, windowSeconds }` 声明目标一致、且仍覆盖已过时长时，`effective` 才保持 `yes`。工具注册表
   * 缺席（手工装配、治理进程）或名字未注册都是 `undeclared` —— 与未声明同一个读数，也是不能授权重试的
   * 那一个。
   */
  private _resolveDedup(toolName: string, writtenAt: Date): ResolvedDedupDeclaration {
    let tool: { audience?: string; capabilities?: { dedup?: DedupDeclarationInput } } | undefined;
    try {
      tool = this.toolRegistry?.getTool(toolName);
    } catch {
      tool = undefined;
    }
    const actualTarget = tool ? resolveToolDestination(toolName, tool) : 'local';
    return resolveDedupDeclaration(tool, actualTarget, writtenAt, new Date());
  }

  /**
   * R-15: the destination the tool writes to **now**, or `null` when it cannot be established.
   *
   * `_resolveDedup` falls back to `local` for an unregistered name, because a dedup declaration that
   * names no target is read as `undeclared` either way. Applicability is stricter on purpose: a
   * reading is only checked against a target we can actually name, so a name that resolves to nothing
   * (a deleted tool, a dangling proxy entry) is `null` — fail closed — unless the name itself carries
   * the destination (`mcp_<server>_<tool>`).
   *
   * R-15：工具**此刻**写到哪个目的地，定不下来时为 `null`。
   *
   * `_resolveDedup` 对未注册的名字回落到 `local`，因为没写目标的去重声明两种读法都是 `undeclared`。
   * 适用性刻意更严：读数只对着一个叫得出名字的目标核对，故解析不到东西的名字（已删工具、悬空的代理项）
   * 记 `null` —— 失败关闭 —— 除非名字本身带着目的地（`mcp_<server>_<tool>`）。
   */
  private _toolDestination(toolName: string): string | null {
    let tool: { audience?: string } | undefined;
    try {
      tool = this.toolRegistry?.getTool(toolName);
    } catch {
      tool = undefined;
    }
    if (tool) return resolveToolDestination(toolName, tool);
    return parseMcpToolKey(toolName) ? resolveToolDestination(toolName) : null;
  }

  /**
   * R-15: derive the reading's warrant and scope, and check the scope against the use proposed for
   * it. The reading and the proposed use come from the same row and the same attempt, so the check is
   * not a comparison of two independent records here — it is the use point refusing to act on a
   * reading whose target cannot be established or whose observation predates the attempt.
   *
   * R-15：推导读数的保证与范围，并把范围对着为它拟议的用途核对。此处读数与拟议用途取自同一行、
   * 同一次尝试，故这不是两份独立记录的比对 —— 而是使用点拒绝在一份目标定不下来、或观测早于本次尝试的
   * 读数上行动。
   */
  private _readingStatement(
    claim: AiWriteClaim,
    evidence: TargetStatusLookup,
    use: ReadingWarrantUse,
    dedup?: ResolvedDedupDeclaration,
  ): { statement: ReadingWarrantStatement; check: ApplicabilityCheck } {
    const destination = this._toolDestination(claim.toolName);
    const applicability = deriveReadingApplicability({
      reading: {
        toolName: claim.toolName,
        asUserId: claim.userId,
        queryPath: evidence.queryPath,
        at: evidence.queriedAt,
      },
      claim: { claimedAt: claim.claimedAt },
      destination,
    });
    return {
      statement: {
        warrant: deriveReadingWarrant({
          conclusion: evidence.conclusion,
          basis: evidence.basis,
          dedup: dedup ? { effective: dedup.effective, state: dedup.state } : null,
        }),
        applicability,
        resolvedAt: new Date().toISOString(),
      },
      check: checkReadingApplicability(applicability, {
        use,
        target: { toolName: claim.toolName, destination, subjectUserId: claim.userId },
        window: { attemptStartedAt: claim.claimedAt },
        purpose: READING_PURPOSE.RESOLVE_OUTCOME,
      }),
    };
  }

  /**
   * REV-2：陈旧阈值（分钟）——配置缺失时回落到与 Joi 默认一致的常量。判定本身单源在
   * `staleThresholdMinutes`（在途占位查询用同一把尺子）。
   */
  private _staleThresholdMinutes(): number {
    return staleThresholdMinutes(this.configService?.get<number>('REVOKE_STALE_MINUTES'));
  }

  /**
   * AiModule useFactory 组装 B 路径 revoker（ToolRegistry 非 provider，运行时注入）。
   * **转发给撤销那一簇**（拆分第八批）：它才读这个字段，而这次注入发生在 DI **之后** ——
   * 只在构造时取一次值会让它永远到不了撤销路径。
   */
  setExternalRevoker(revoker: ExternalRevoker): void {
    this.revocations.setExternalRevoker(revoker);
  }

  // ── 撤销 / 补偿的公开面：以下五个转发给 `this.revocations`（实现在 `effect-revoke.ts`） ──
  // 公开面与搬动前一字不差：`ai.controller.ts` 与两个治理侧控制器不必知道这次拆分。

  /** 撤销 AI 副作用：软删目标 event/todo/crm_task（可经 RG-3 回收站恢复）。 */
  async revoke(effectId: number): Promise<RevokeResult | null> {
    return this.revocations.revoke(effectId);
  }

  /** 本人撤销（所有权校验）。 */
  async revokeOwned(effectId: number, userId: string): Promise<RevokeResult | null> {
    return this.revocations.revokeOwned(effectId, userId);
  }

  /** REV-11：认领一条滞留的 `compensating` 副作用。 */
  async claim(
    effectId: number,
    byUserId: string,
  ): Promise<{ outcome: RevokeClaimOutcome; claimedBy?: string | null; claimedAt?: string | null }> {
    return this.revocations.claim(effectId, byUserId);
  }

  /** G1 会话级批量撤销（docs/revoke-contract.spec.md §3 Case B）。 */
  async revokeConversation(
    conversationId: string,
    opts?: { ownerId?: string },
  ): Promise<RevokeBatchResult> {
    return this.revocations.revokeConversation(conversationId, opts);
  }

  /** §4 G1：run 级批量撤销。 */
  async revokeRun(runId: string, opts?: { ownerId?: string }): Promise<RevokeRunBatchResult> {
    return this.revocations.revokeRun(runId, opts);
  }

  // ── 读侧投影的公开面：以下七个转发给 `this.projection`（实现在 `effect-projection.ts`） ──
  // 公开面与搬动前一字不差：`ai.controller.ts`、`decision-trace`、`trust-sandbox`、
  // `business-history`、两个 governance-bridge 控制器与治理台控制器都不必知道这次拆分。

  /** 管理台：按用户/类型列出 AI 创建的副作用（含目标记录当前状态）。 */
  async list(options: { userId?: number; page?: number; limit?: number; stale?: boolean } = {}) {
    return this.projection.list(options);
  }

  /** AI Action Center：本人清单（数据最小化）。 */
  async listOwned(userId: string, options: { page?: number; limit?: number } = {}) {
    return this.projection.listOwned(userId, options);
  }

  /**
   * The audit evidence behind one of the caller's own effects, for the six answers.
   *
   * The effect is found by `(id, userId)`: another person's effect is a 404, not a 403, because a 403
   * would confirm that the row exists. The rows are read from the audit chain by the tool and a window
   * around the effect's write time — the `tool_call` row carries the authorization snapshot, and the
   * `tool_confirmation` row (which is not part of an execution and has no `executionId`) carries the
   * approver. The window is intentionally wider than the console's five-second pairing rule: a slow
   * tool can put the call row more than five seconds before the effect row, and the pairing rule then
   * runs on the rows themselves, not on this fetch.
   *
   * 一条**本人**副作用答六问所需的审计证据。
   *
   * 副作用按 `(id, userId)` 取：别人的行是 404、不是 403 —— 403 会确认这一行存在。证据行按工具与
   * 写入时刻附近的窗口从审计链读：`tool_call` 行带授权快照，`tool_confirmation` 行（它不属于某次执行、
   * 没有 `executionId`）带批准人。窗口**有意**宽于控制台的五秒配对规则：慢工具会让调用行比副作用行早
   * 五秒以上；五秒的配对留给拿到行之后的 `approverOf`，不在这里预筛掉。
   */
  async findOwnedAuditRows(
    effectId: number,
    userId: string,
  ): Promise<{ effect: { beforeSnapshot: string | null; afterSnapshot: string | null }; rows: AiAuditLog[] }> {
    const effect = await this.effectsRepo.findOne({ where: { id: effectId, userId } });
    if (!effect) throw new NotFoundException('AI 副作用记录不存在');

    // The owner's own snapshots: the six answers' "change" cell reads them. The list projection
    // deliberately sends only a summary, so this one-row read carries them; it is still the caller's
    // own row, narrowed above.
    // 属主自己的前后快照：六问的「改成什么」读它。清单投影刻意只发摘要，故单行读数把它们带出来；
    // 上一步已按调用方收窄，仍是本人的行。
    const snapshot = {
      beforeSnapshot: effect.beforeSnapshot ?? null,
      afterSnapshot: effect.afterSnapshot ?? null,
    };
    if (!this.auditLogsRepo) return { effect: snapshot, rows: [] };

    const at = effect.createdAt.getTime();
    const from = new Date(at - 60_000);
    const to = new Date(at + 60_000);
    const rows = await this.auditLogsRepo
      .createQueryBuilder('a')
      .select(['a.id', 'a.userId', 'a.action', 'a.outcome', 'a.tool', 'a.createdAt', 'a.authorization'])
      .where('a.tool = :tool', { tool: effect.toolName })
      // Property paths, not raw column names: `a.created_at` matches no metadata path and reaches
      // Postgres untouched, where the column is spelled `createdAt`.
      // 用属性路径而不是裸列名：`a.created_at` 不匹配任何元数据路径，会原样落到 Postgres，而那里的
      // 列名是 `createdAt`。
      .andWhere('a.createdAt BETWEEN :from AND :to', { from, to })
      // The caller's own call rows, plus confirmation rows from the caller's own conversation. A
      // bare `OR action = 'tool_confirmation'` would return every user's confirmation rows for the
      // same tool inside the window — other people's userId, outcome and authorization. The
      // conversation bound is what keeps a second approver's row (the R-4 path) while excluding
      // unrelated users.
      // 调用方自己的调用行，加上调用方自己会话里的确认行。裸 `OR action = 'tool_confirmation'`
      // 会把同一窗口、同一工具下**所有用户**的确认行带出来 —— 别人的 userId、outcome、authorization。
      // 会话界既留下第二批准人那一行（R-4 路径），又把无关用户挡在外面。
      .andWhere("(a.action = 'tool_call' OR a.action = 'tool_confirmation')")
      .andWhere(
        '(a.userId = :userId OR (:conversationId IS NOT NULL AND a.conversationId = :conversationId))',
        { userId, conversationId: effect.conversationId ?? null },
      )
      .orderBy('a.createdAt', 'DESC')
      .limit(20)
      .getMany();
    return { effect: snapshot, rows };
  }

  /** 按业务目标 (resultType, resultId) 反查（B4 治理视图）。 */
  async findByTarget(
    resultType: string,
    resultId: number,
    viewerUserId?: string,
  ): Promise<AiToolSideEffect | null> {
    return this.projection.findByTarget(resultType, resultId, viewerUserId);
  }

  /**
   * A-3 restore state, three-valued: `restored` / `not_restored` / `unknown`.
   * `unknown` is the PRE-3 case — a compensation whose outcome was never recorded must not be read as
   * "not revoked". A boolean cannot express it, so the tri-state is the authoritative reading.
   *
   * A-3 恢复态，三值：`restored` / `not_restored` / `unknown`。
   * `unknown` 即 PRE-3 的情形 —— 补偿结果从未落库时，不得把它读成「未撤销」。布尔值表达不了它，
   * 故以三值为权威读数。
   */
  restoreState(
    effect: AiToolSideEffect,
    targetSoftDeleted: boolean | null,
  ): 'restored' | 'not_restored' | 'unknown' {
    return this.projection.restoreState(effect, targetSoftDeleted);
  }

  /** A-3 恢复态（布尔面）：`false` = 未被证明恢复，**不是**「确知未撤销」；未知态请读 `revokeStatus`。 */
  isRestored(effect: AiToolSideEffect, targetSoftDeleted: boolean | null): boolean {
    return this.projection.isRestored(effect, targetSoftDeleted);
  }

  /** 目标当前状态富化（是否存在 / 软删 / 标题）。 */
  async describeTarget(resultType: string, resultId: number) {
    return this.projection.describeTarget(resultType, resultId);
  }

  /** 按实体取全部副作用（行为史聚合）。 */
  async findManyByTarget(resultType: string, resultId: number): Promise<AiToolSideEffect[]> {
    return this.projection.findManyByTarget(resultType, resultId);
  }

  /** 按会话取副作用（执行轨迹）。 */
  async listForConversation(conversationId: string) {
    return this.projection.listForConversation(conversationId);
  }

  /** 幂等键：sha256(userId:conversationId:toolName:stableArgsJson) —— 实现在 `effect-shared.ts`，此处只是委托。 */
  static buildKey(ctx: WriteToolContext): string {
    return buildKey(ctx);
  }

  /**
   * 复合写工具组内成员幂等键 —— 实现在 `effect-shared.ts`，此处只是委托。
   * 仓内既有的 `AiToolEffectsService.memberKey(...)` 调用点因此一字不用改。
   */
  static memberKey(baseKey: string, index: number, resultType: string, resultId: number): string {
    return memberKey(baseKey, index, resultType, resultId);
  }






  /**
   * KB-6：解析副作用撤销能力档位快照。工具注册表命中 → 用工具显式/推导值（含 ProxyTool 显式档位）；
   * 未注册（生成模块等动态工具）→ 按 revoker.canHandle(resultType) 兜底（本地可软删 → local_compensate，否则 none）。
   */
  private _resolveSnapshotClass(toolName: string, resultType: string): RevokeClass {
    try {
      const tool = this.toolRegistry?.getTool(toolName);
      if (tool) return resolveRevokeClass(tool);
    } catch {
      // tool 未注册：落入 resultType 兜底
    }
    return this.revoker?.canHandle(resultType)
      ? 'local_compensate'
      : 'none';
  }








  /**
   * PRE-3: write back the revoke state columns. **A failed write is no longer swallowed.**
   *
   * For a local compensation the target's soft-delete is the fact layer and `revoke_status` is the
   * column every reader (`isRestored`, `skipReason`) consults. Swallowing the failure let the fact
   * change while the record stayed absent, so after a recycle-bin restore the row read as "never
   * revoked" — the predicate layer was lost even though the facts were not. Hence: retry transient
   * failures, log at `error` with the fields an operator needs, and report whether the write landed.
   * Callers that write an authoritative terminal state must honour the boolean; annotation-only
   * callers (dispute evidence, comparability history) may ignore it.
   *
   * PRE-3：回写撤销态列，**失败不再静默**。
   *
   * 本地补偿里，目标软删是事实层、`revoke_status` 是每个读侧（`isRestored`、`skipReason`）都依赖的判据层。
   * 把失败吞掉会让「事实改了而记录没落」，于是回收站恢复之后该行被读成「从未撤销」——**事实层未丢，
   * 判据层丢了**。现在：瞬时失败重试，最终失败以 `error` 级别记下运维需要的字段，并如实回报是否落库。
   * 写权威终态的调用方必须处理这个布尔值；只写注解（争议证据、可比性历史）的调用方可以忽略它。
   *
   * REV-1 / REV-2 细化后，**每个事件各自成一个 patch**，不再由一个 setter 顺手补齐时间戳：
   * 意图（外呼前）/ 确认（外呼后）/ 终态（本地补偿成功）/ 争议标记 / REV-14 比对差集。写什么由
   * 调用点显式给出，好让「哪一刻写了什么」本身就是可读、可断言的事实。
   */
  private async _patchRevoke(
    effect: AiToolSideEffect,
    patch: RevokePatch,
    opts: { attempts?: number } = {},
  ): Promise<boolean> {
    const attempts = Math.max(1, opts.attempts ?? 1);
    let lastErr: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        await this.effectsRepo.update(effect.id, patch);
        return true;
      } catch (err) {
        lastErr = err;
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 10 * attempt));
        }
      }
    }
    this.logger.error(
      `[AiToolEffects] revoke state write FAILED after ${attempts} attempt(s) — effect ${effect.id} ` +
        `(${effect.resultType}#${effect.resultId}), columns=${Object.keys(patch).join(',')}: ` +
        `${(lastErr as Error)?.message ?? String(lastErr)}`,
    );
    return false;
  }

  private async _loadTarget(
    type: string,
    id: number,
  ): Promise<{ title?: string; deletedAt?: Date | null; external?: boolean } | null> {
    // D2-1f：目标状态经 SideEffectRevoker（本地软删状态 / 外部系统占位）
    return (
      this.revoker?.describeTarget(type, id) ?? {
        title: '外部系统写调用（B 路径）',
        deletedAt: null,
        external: true,
      }
    );
  }
}

