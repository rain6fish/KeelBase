// SPDX-License-Identifier: Apache-2.0

/**
 * 审计证据与报表（从 `AuditService` 拆出的第三个领域，健康清单 §3 阶段 3）。
 *
 * 这一刀与「写入」切开的是**读侧的举证能力**：合规报表（Action Report）、证据包导出（/2、/3）、
 * 决策解释、跨系统身份链、以及**链完整性校验**。它们此前与写链、每日配额挤在同一个 1300 行的类里。
 *
 * `verifyChain` 一并迁入：它被报表调用，本身是**读侧校验**（写入路径只是失效它的缓存，见 `cache-keys.ts`）。
 * 若把它留在写入侧，本服务就得反向依赖那个更大的类——正是健康清单警告的「跨类调用爆炸」。
 *
 * **行为与拆分前逐字一致**——搬迁不改逻辑（阶段 3 纪律：行为不变，测试作护栏）。
 */
import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Between, DataSource, Repository } from 'typeorm';
import { createHash, createHmac } from 'crypto';
import { AiAuditLog } from '../../governance-shared/entities/ai-audit-log.entity';
import { CoverageService, type CoverageStatement } from './coverage.service';
import { AuditReviewService } from './audit-review.service';
import { ToolResultBodyStore } from './tool-result-body.store';
import { AiToolSideEffect } from '../../governance-shared/entities/ai-tool-side-effect.entity';
// ACT-5（消费者①）：占位行 —— 证据根据此把 effect 配到**它自己**那条触发行（无则退回保守规则）
import { AiWriteClaim } from '../entities/ai-write-claim.entity';
// AW-17: target-status readings (an off-chain table) — the `/4` attached section reads it by the
// hold's key, never by parsing prose.
// AW-17：目标状态读数（链外表）—— `/4` 的附段从这张表按占位键读出，不解析任何散文。
import { TargetStatusLookupRow } from '../entities/target-status-lookup.entity';
import { AiConfirmationRequest } from '../../governance-shared/entities/ai-confirmation-request.entity';
// P0-20: the single-event explanation. `revokeWindow` is reused from governance-core rather than re-derived here.
// P0-20：单事件解释面。`revokeWindow` 复用 governance-core 的那一份，不再自己推一遍。
import { revokeWindow } from '../../governance-core/revoke-staleness';
import { REVOKE_STATUS, type RevokeStatus } from '../../governance-core/revoke-status';
import {
  parseReleaseReadings,
  releaseReadingBucket,
  type ReleaseReading,
} from '../../governance-core/release-readings';
import type {
  ReadingApplicability,
  ReadingWarrant,
} from '../../governance-core/reading-warrant';
// v1.25.0 `/7`: the live target signal comes from the same revoker the list face reads.
// v1.25.0 `/7`：目标当下的信号读自列表读面用的同一个撤销器。
import {
  SIDE_EFFECT_REVOKER,
  type SideEffectRevoker,
} from './side-effect-revoker';
import {
  targetStatusBasisView,
  type TargetStatusLookupBasisView,
} from '../../governance-core/target-status';
import { ExplanationState, explainState, releaseRowState, settleRowState } from './audit-explanation-state';
import { AuditChainService, ChainVerification } from '../../common/audit-chain/audit-chain.service';
import { CacheService } from '../../common/cache/cache.service';
import type { AuthorizationExplainerService } from '../../ai/authorization-explainer.service';
import { AUTHORIZATION_EXPLAINER } from '../di-tokens';
import { AiAgentService } from '../../governance-shared/services/ai-agent.service';
import { OperationAuditService } from '../../operation-audit/operation-audit.service';
import { pathsForResultType } from '../../operation-audit/resource-routes';
import { GovernancePolicyService } from '../../governance-shared/services/governance-policy.service';
import {
  summarizeAudit,
  AuditInterpretation,
  AuditInterpretationRow,
  AuditInterpreterStats,
} from './audit-interpreter.service';
// C-3 removed two imports from here: `extractToolName` and `parseConfirmation`. Both existed to pull
// a field back out of `detail` — the tool name and the confirmation's outcome — and both are now
// columns on the row. Their absence is the change, so nothing replaces them.
//
// C-3 从这里拿掉了两个 import：`extractToolName` 与 `parseConfirmation`。两者都是把某个字段从
// `detail` 里重新抠出来的手段——工具名、以及确认的结局——而它们现在都是行上的**列**。它们的缺席
// 就是这次改动本身，故没有东西来顶替。
import { buildPayload } from '../../governance-core/payload';
import { auditVerifyCacheKey } from '../../governance-core/cache-keys';
import {
  applyAuditScopeToWhere,
  auditScopeCacheKey,
  resolveAuditReaderScope,
  type AuditReaderContext,
} from './audit-reader-scope';
import { OrgService } from '../../org/org.service';
import { AuditByDayBucket, byDayAggregation } from './by-day';
import { countsAsError, resolveOutcome } from './audit-outcome';
import { Sm2SignatureBlock, buildSm2Block, sm2ConfigFromEnv } from '../../common/crypto/sm2';

export interface ActionReport {
  period: { since: string | null; to: string };
  summary: {
    executed: number; // 工具执行（含写）
    approved: number; // 写操作人工批准
    rejected: number; // 写操作人工拒绝（`declined`；确认超时不算拒绝）
    blocked: number; // 被风险策略拦下，**没有到过裁决**（`outcome=blocked`）
    refused: number; // 到了裁决并被拒（治理 / 越权 / R5 之外的拒绝，`outcome=refused`）
    errors: number; // 全部 error
    effects: number; // 可撤销副作用记录数
  };
  /**
   * R-10b: the reading kinds behind the release decisions in this aggregate, counted by the newest
   * copied reading — the same value the six-answer export prints. `receipt` and `current_state` are
   * the two declared kinds; `not_recorded` covers a copied reading whose kind was not declared and
   * R-6b's «the target answered, but this ask left no row». A release with **no** reading at all
   * enters none of the buckets, and so does a row whose column cannot be read: the report does not
   * guess a kind. Only `claim_release` rows are counted — other actions carry no release reading.
   *
   * <p>The section is derived from the same scoped rows as `summary` and is a **count, not an
   * index**: individual readings stay in the signed evidence package. It is not part of the
   * evidence-package canonical, so adding it changes no signature bytes.
   *
   * R-10b：本聚合中释放决定背后的读数种类，按最新拷贝读数计数 —— 与六问导出印出的是同一个值。
   * `receipt` 与 `current_state` 是两个已声明种类；`not_recorded` 覆盖有读数但未声明种类的情形，
   * 以及 R-6b 的「目标答了、但这一次没留下读数行」。完全没有任何读数的释放不进任何桶，读不出的
   * 列同样不计入：报表不猜种类。只数 `claim_release` 行 —— 其它动作没有释放读数。
   *
   * <p>本段与 `summary` 出自同一批按范围收窄的行，和 `summary` 一样是**计数而非索引**：单次读数留在
   * 入签证据包里。它不在证据包 canonical 内，故增加它不改变任何签名字节。
   */
  readingKinds: {
    receipt: number;
    current_state: number;
    not_recorded: number;
  };
  byAction: Array<{ action: string; count: number }>;
  /** B3 时间趋势：按 UTC 日聚合执行/批准/拒绝/阻断/被治理拒绝/错误（升序），合规报告可看趋势 */
  byDay: AuditByDayBucket[];
  /**
   * `checked` counts the rows **already in the chain**; `tableRows` counts the table. The two differ
   * wherever a row has no `hash` (rows written before `AddAuditHashChain`, and rows inserted directly
   * by tools): those are never verified, so a verification rate over `checked` alone has a denominator
   * the reader cannot see.
   *
   * `checked` 数的是**已入链**的行，`tableRows` 数的是表里的行。两者之差就是 `hash` 为空的那些行
   * （`AddAuditHashChain` 之前写下的、以及工具直插的）—— 它们从不参与校验，故只看 `checked` 的验证率
   * 有一个读者看不见的分母。
   */
  hashChain: { valid: boolean; checked: number; brokenIndex: number | null; tableRows: number };
  samples: Array<{
    id: number;
    action: string;
    toolName: string | null;
    isError: boolean;
    errorMessage?: string | null;
    /** §internal.16 A-6 合规：Decision Evidence + 责任链展示字段 */
    businessEvent?: string | null;
    evidence?: string | null;
    agentId?: string | null;
    createdAt: Date;
  }>;
  /** E-1 字段级变更审计：副作用 before/after 快照（limit 50，供证据包人工复核） */
  effectDiffs: Array<{
    id: number;
    toolName: string;
    resultType: string;
    resultId: number;
    createdAt: Date;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  }>;
}

/** A2 证据包 v2：链上原始行（payload 供离线重算），审计机构可独立机器验证 */
export interface EvidenceChainRow {
  /** 链序号（1 起，沿 id 升序） */
  seq: number;
  id: number;
  prevHash: string | null;
  hash: string;
  /** 链 payload（canonical 输入，与写入侧一致——verify-evidence.mjs 离线重算用） */
  payload: Record<string, unknown>;
}

/**
 * 证据包签名段（docs/evidence-root.spec.md §3 / §11）。
 * - `hmac`：对称，仅应用内可验（快验路径）；未配 AUDIT_HMAC_KEY/ENCRYPTION_KEY 但配了 SM2 私钥时为 null。
 * - `sm2`：非对称，第三方持公钥即可离线独立验签（国密 SM2-with-SM3）；未配 SM2_PRIVATE_KEY 时缺席。
 * 两者并存（双签），不互相替代。历史包该字段为字符串 HMAC —— 契约 v3 的 oneOf 同时接纳旧形态。
 */
export interface EvidenceSignature {
  hmac: string | null;
  sm2?: Sm2SignatureBlock;
}

/** D4 审计证据包：可提交审计机构的合规证据（报告 + 哈希链校验 + 导出时间戳 + 签名） */
export interface ActionReportExport {
  /** 证据包生成时间（ISO 8601） */
  exportedAt: string;
  /** 生成的工具（AUDIT_HMAC_KEY 或 ENCRYPTION_KEY，非空时） */
  generator: string;
  /**
   * A2: the evidence-package format version (`keelbase-audit-evidence/10` — the A-6 compliance
   * section, the signed `releaseReadings` section, each release entry's frozen `warrant` /
   * `applicability` / `resolvedAt` since `/8`, a signed `rowRoles` section since `/9`, and a signed
   * `coverage` statement since `/10`; `/1`–`/9` are historical).
   *
   * A2：证据包格式版本（`keelbase-audit-evidence/10` —— A-6 的 compliance 段 + 入签的
   * `releaseReadings` 段，自 `/8` 起每个释放条目另带冻结的 `warrant` / `applicability` /
   * `resolvedAt`，自 `/9` 起另带入签的 `rowRoles` 段，自 `/10` 起另带入签的 `coverage` 声明；
   * `/1`–`/9` 为历史版本）。
   */
  format: string;
  /** ActionReport 全量（含 hashChain verify） */
  report: ActionReport;
  /** §internal.16 A-6 合规：samples 每条的业务摘要 + 责任链 + 授权依据（签名覆盖防篡改） */
  compliance: Array<{
    id: number;
    businessEvent: string | null;
    evidence: string | null;
    summary: { sentence: string; stats: unknown } | null;
    /** D-3 人读「决策说明」（凭什么允许 / 为何拒绝；无授权快照为 null） */
    decisionNote: unknown | null;
    identityChain: unknown | null;
  }>;
  /** A2：链上原始行全量（id/prevHash/hash + payload），供 verify-evidence.mjs 离线重算 */
  chain: EvidenceChainRow[];
  /**
   * The evidence behind each release decision in **`chain`**: one entry per `claim_release` row that
   * carries the off-chain `releaseLookups` column, read as data (never from `detail`). A refusal row
   * carries no column and has no entry; a release with no reading has an entry with `readings: []`
   * and `latest: null`. Order follows the chain (oldest first), so an entry joins back by
   * `auditRowId`.
   *
   * <p><b>Signed since `/5`.</b> The section is inside the package canonical, so the kind cannot be
   * flipped without breaking the signature. Its source, the off-chain `releaseLookups` column, is
   * still excluded from `buildPayload`; what is attested here is this copy, exactly as `compliance`
   * is. The chain half of this package is deliberately whole; this section matches it, not the
   * scoped `report` half.
   *
   * 本包 `chain` 中每次释放决定的证据：凡带链外 `releaseLookups` 列的 `claim_release` 行各一条，按数据
   * 读出（绝不解析 `detail`）。拒绝行没有该列，故没有条目；没有读数的释放有条目，`readings: []`、
   * `latest: null`。顺序随链（最老在前），条目可按 `auditRowId` 连回链行。
   *
   * <p><b>自 `/5` 起入签。</b> 本段在证据包 canonical 里，故种类被改动会破签。它的来源、链外的
   * `releaseLookups` 列，仍不进 `buildPayload`；这里被背书的是这份拷贝，与 `compliance` 完全一样。
   * 本包的链那一半有意保持完整；本段与之对齐，而不与按范围收窄的 `report` 那一半对齐。
   */
  releaseReadings: Array<{
    auditRowId: number;
    /** Total asks recorded for this write; `null` when the column carried no number. */
    count: number | null;
    askable: boolean | null;
    /** R-6b: this release's own ask left no row. `null` when the column was unreadable. */
    askUnrecorded: boolean | null;
    /** The newest copied reading's kind; `null` when no reading was copied (or unreadable). */
    latest: TargetStatusLookupBasisView | null;
    /** The copied readings, newest first; `null` when the column was present but unreadable. */
    readings: ReleaseReading[] | null;
    /**
     * R-15, signed since `/8`: what the deciding reading supports, frozen at decision time. `null`
     * says «this row records no statement» (a manual release, or a row older than R-15) — never «no
     * such fact». `dedupState` travels inside each verdict, as the frozen column writes it.
     *
     * R-15，自 `/8` 起入签：决定所依据的读数支持什么，在决定时冻结。`null` 表示「本行未记录陈述」
     * （人工释放，或早于 R-15 的行），绝不是「没有这件事」。`dedupState` 随各判决走，与冻结列的写法一致。
     */
    warrant: ReadingWarrant | null;
    /** R-15: the scope the deciding reading holds under. / 决定读数的适用范围。 */
    applicability: ReadingApplicability | null;
    /** R-15: when the frozen destination was resolved (ISO 8601). / 冻结目的地的解析时刻。 */
    resolvedAt: string | null;
  }>;
  /**
   * R-16, signed since `/9`: the roles each row in `chain` records about itself — one entry per row,
   * copied from the off-chain columns (`trigger_user_id`, `approver_user_id`, `executor_kind`) exactly
   * as stored, never re-derived. `null` means «this deployment recorded no such role on this row»
   * (every row written before the columns existed), never «no such role». Order follows the chain
   * (oldest first), so an entry joins back by `auditRowId`.
   *
   * <p>The columns stay outside `buildPayload`, so no chain hash moves; what is attested here is this
   * copy, the way `releaseReadings` is. A consumer that validates as `/8` rejects a `/9` package, so
   * the format number carries the shape change.
   *
   * R-16，自 `/9` 起入签：`chain` 中每行关于自己记录的角色 —— 每行一条，原样拷贝链外列
   * （`trigger_user_id`、`approver_user_id`、`executor_kind`），绝不重新推导。`null` 表示「本部署在这一行
   * 没有记录该角色」（列存在之前写下的每一行），绝不是「没有这个角色」。顺序随链（最老在前），条目可按
   * `auditRowId` 连回链行。
   *
   * <p>三列仍在 `buildPayload` 之外，故没有任何链 hash 移动；这里被背书的是这份拷贝，与
   * `releaseReadings` 一样。按 `/8` 校验的消费者会拒掉 `/9` 包，故形状变更由格式号承载。
   */
  rowRoles: Array<{
    auditRowId: number;
    triggerUserId: string | null;
    approverUserId: string | null;
    /** `null` = the row predates the column. / `null` = 该行早于这一列。 */
    executorKind: 'person' | 'agent' | 'service' | 'scheduler' | null;
  }>;
  /**
   * R-23, signed since `/10`: what the package's chain half can and cannot show. The evidence root
   * has carried this declaration since `/4`; the period package — the artifact a reader is most
   * likely to take as a complete ledger — did not. It is **inside** the canonical, because a
   * declaration that can be rewritten after export is decoration, not evidence.
   *
   * <p><b>Window.</b> The statement describes the **whole chain this package carries**: `since` is
   * the earliest chained row's `createdAt`, `to` is `exportedAt`, and it is **not** narrowed by the
   * request's `since` / `userId`. The `report` half is a projection inside that window; the chain
   * half is deliberately whole, so a statement about the scoped half alone would leave the rest of
   * the chain undescribed — exactly the silence this section exists to break.
   *
   * R-23，自 `/10` 起入签：这份包的链那一半能看见什么、看不了什么。证据根自 `/4` 起就带着这份声明；
   * 周期包 —— 最容易被读者当成一本完整总账的那件产物 —— 此前没有。它在 canonical **里面**，因为
   * 导出之后还能被改写的声明只是装饰，不是证据。
   *
   * <p>**窗口**：本声明描述的是**这份包携带的整条链** —— `since` 取最早一条已入链行的 `createdAt`，
   * `to` 取 `exportedAt`，**不**按请求的 `since` / `userId` 收窄。`report` 那一半是该窗口内的一个
   * 投影；链那一半有意保持完整，故只描述按范围收窄的那一半，会让链的其余部分无人陈述 —— 恰恰是
   * 这一段要打破的那种沉默。
   */
  coverage: CoverageStatement;
  /** 证据包签名（§3 / §11）：{hmac=HMAC-SHA256 应用内快验, sm2=非对称第三方独立验签}；未配任何密钥时为 null */
  signature: EvidenceSignature | null;
}

/**
 * ① Evidence root (§internal.17 ①, current `keelbase-audit-evidence/7`): the cross-chain evidence
 * root of one Business Action (AUDIT-ID), verified as a whole package offline.
 *
 * ① 证据根（§internal.17 ①，当前 `keelbase-audit-evidence/7`）：单条 Business Action 跨链证据根
 * （AUDIT-ID），离线整包验。
 */
export interface EvidenceRootExport {
  exportedAt: string;
  generator: string;
  format: string;
  /**
   * AW-3: what this package is read from and what reading it cannot show. Required in `/4` — a reader
   * who takes the silence for completeness is the one failure this section exists to prevent.
   *
   * `AW-3`：这份包从什么读来、这么读看不了什么。`/4` 里**必填** —— 把沉默读成「完整」，正是这一段要防的
   * 那件事。
   */
  coverage: CoverageStatement;
  action: { id: string; resultType: string; resultId: number; effectId: number; userId: string; conversationId: string | null };
  authorization: { denied: unknown; allowed: unknown } | null;
  decision: { businessEvent: string | null; evidence: string | null };
  effect: { id: number; toolName: string; before: unknown; after: unknown };
  chains: {
    aiAudit: EvidenceChainRow[];
    operationAudit: EvidenceChainRow[];
  };
  /**
   * The target-status asks recorded for this action's write key, read from the off-chain
   * `ai_target_status_lookups` table as data — newest first. This answers «what was the release
   * based on» (a receipt versus a current-state snapshot) without parsing any prose: release rows
   * carry no `conversationId` and no claim edge, so the hold's idempotency key is the precise key
   * both sides share.
   *
   * <p>**Signed since `/6`.** The section is inside the evidence-root canonical, so the kind cannot
   * be flipped without breaking the signature. `null` when the lookup store is unavailable (degraded
   * assembly: cannot establish); `[]` when the store is available and nothing was recorded. A
   * release whose own ask left no row leaves no entry here — the section lists recorded asks, not
   * asks we know to have happened.
   *
   * 这次动作的写键上已记录的目标状态询问，按数据读自链外表 `ai_target_status_lookups`，最近在前。
   * 它回答「释放基于什么」（收据还是当前状态快照），不解析任何散文：释放行不带 `conversationId`、
   * 也没有占位行的边，故占位的幂等键是两侧唯一的精确共同键。
   *
   * <p>**自 `/6` 起入签。** 本段在证据根 canonical 里，故种类被改动会破签。查询存储缺席时（降级装配，
   * 无法确证）为 `null`；存储可用但没有任何记录时为 `[]`。这一次询问没留下读数行的释放，在这里不留
   * 条目 —— 本段列的是已记录的询问，不是我们已知发生过的全部询问。
   */
  targetStatusReadings: Array<{
    id: number;
    at: string;
    conclusion: string;
    reason: string | null;
    basis: TargetStatusLookupBasisView;
    lookedUpBy: string;
  }> | null;
  /**
   * v1.25.0 `/7`: the side-effect row's revoke state and the live target signal, as signed bytes — so
   * `reversed` is derivable offline instead of defaulting to `unknown`.
   *
   * `revokeStatus` mirrors `ai_tool_side_effects.revoke_status`; `null` means «no revocation by us»,
   * never «still in force». `targetSoftDeleted` is the live signal (`null` = could not be read), so
   * `revoked` + `false` is `reversal_undone`. `observedAt` says when the state was read. It is a
   * separate section, not fields on `effect`: the `effect` projection is the side-effect anchor's
   * digest input, and adding fields there would silently re-anchor every existing package.
   *
   * v1.25.0 `/7`：副作用行的撤销态与目标当下的信号，作为入签字节 —— 于是 `reversed` 可离线推出，
   * 而不再默认 `unknown`。
   *
   * `revokeStatus` 镜像 `ai_tool_side_effects.revoke_status`；`null` 表示「我方没有撤销过」，绝不是
   * 「仍然有效」。`targetSoftDeleted` 是目标当下的信号（`null` = 读不出），故 `revoked` + `false` 是
   * `reversal_undone`。`observedAt` 说明这份状态读于何时。它是**独立段**，不加在 `effect` 上：`effect`
   * 投影是副作用锚的摘要输入，给那里加字段会悄悄给每一个既有包换锚。
   */
  revokeState: {
    revokeStatus: RevokeStatus | null;
    targetSoftDeleted: boolean | null;
    observedAt: string;
  };
  root: {
    algorithm: string;
    anchors: Array<{ kind: string; rowId: number; hash: string }>;
    digest: string;
  };
  /** ① spec 对齐：业务摘要（trigger 存在时经 summarizeAudit，可读叙事） */
  summary?: { sentence: string; stats: AuditInterpreterStats } | null;
  /** ① spec 装配：授权快照 policy.revision 下的决策可复现重放（governancePolicy 注入时） */
  replay?: Record<string, unknown> | null;
  signature: EvidenceSignature | null;
}

/** E-2 哈希链可视化：逐行链节点（verify 端点返回的切片） */
export interface AuditChainNode {
  id: number;
  createdAt: Date;
  action: string;
  toolName: string | null;
  prevHash: string | null;
  hash: string | null;
  isError: boolean;
  /** 断链行（prevHash 不连续 / hash 不符） */
  broken?: boolean;
}

@Injectable()
export class AuditEvidenceService {
  constructor(
    @InjectRepository(AiAuditLog)
    private readonly logRepo: Repository<AiAuditLog>,
    @InjectRepository(AiToolSideEffect)
    private readonly effectsRepo: Repository<AiToolSideEffect>,
    private readonly auditChain: AuditChainService,
    /**
     * AW-3: assembles the `/4` coverage section. **Required, not `@Optional`** — `/4` is the format
     * whose whole point is that a package cannot omit what it is unable to show, so a package that
     * could not state it would have to be a different format, not a quieter `/4`.
     *
     * `AW-3`：组装 `/4` 的 coverage 段。**必填，不是 `@Optional`** —— `/4` 这一档的全部要点就是
     * 「一份包**不能**省略它看不了什么」，所以讲不出这一段的包应当是**另一档格式**，而不是一个话更少的 `/4`。
     */
    private readonly coverage: CoverageService,
    // 链校验结果 60s 缓存（消除 action-report 的二次全表扫描）
    @Optional() private readonly cacheService?: CacheService,
    // §internal.16 A-5 跨系统身份链：授权依据（缺失降级）
    @Optional() @Inject(AUTHORIZATION_EXPLAINER) private readonly authorizationExplainer?: AuthorizationExplainerService,
    @Optional() private readonly agentService?: AiAgentService,
    // ① 证据根（§internal.17 ①）：operation-audit 链行（缺失降级）
    @Optional() private readonly operationAudit?: OperationAuditService,
    // ① replay wire：证据根装配点调 replayDecision（缺失降级 → replay 段省略）
    @Optional() private readonly governancePolicy?: GovernancePolicyService,
    /**
     * ACT-5（消费者①）：占位行仓储。**@Optional** —— 缺失时（降级装配）退回保守配对规则，不假装精确。
     */
    @Optional()
    @InjectRepository(AiWriteClaim)
    private readonly claimsRepo?: Repository<AiWriteClaim>,
    /**
     * P0-20: the confirmation row behind an action, reached through the claim's `authorizationRef` —
     * that token is the only precise key the two sides share (an audit row carries no confirmation id,
     * and a conversation can hold several confirmations). Optional, like its neighbours: absent, the
     * explanation says nothing about who approved rather than guessing by conversation.
     *
     * P0-20：一次动作背后的确认行，经占位行的 `authorizationRef` 到达 —— 那个 token 是两侧**唯一精确**
     * 的共同键（审计行不带确认 id，而一个会话可以有好几次确认）。与其邻居一样是 `@Optional`：缺席时，
     * 解释对「谁批准」**什么都不说**，而不是按会话去猜。
     */
    @Optional()
    @InjectRepository(AiConfirmationRequest)
    private readonly confirmationsRepo?: Repository<AiConfirmationRequest>,
    /**
     * AW-5: the DataSource this service reads — the verify cache key carries its identity so a verdict
     * for one database is never served for another (the governance console keeps its own database).
     * `@Optional` only keeps hand-built instances (unit tests / scripts) constructible; Nest always
     * supplies it, and without it the key falls back to the shared prefix.
     *
     * AW-5：本服务所读的 DataSource —— 校验缓存键带它的身份，故一个库的结论不会被当另一个库的答案
     * 发出（治理台自带独立库）。`@Optional` 只为让手工构造的实例（单测/脚本）仍可构造；Nest 恒会注入，
     * 缺席时键回落到共享前缀。
     */
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
    /**
     * AW-2: the by-id read surfaces are rows too. An audit reader must not be able to reach another
     * organisation's row by guessing its id, so the scope resolved for the list also gates these two.
     * Optional like the scope helper itself: an absent org service falls back to `own` rows, never to
     * "all rows".
     *
     * `AW-2`：按 id 的读面同样是「行」。审计读者不能靠猜 id 读到别的组织的行，故列表解析出的范围
     * 也守这两处。与范围助手本身一样是可选的：组织服务缺席时退回「本人行」，绝不是「全部行」。
     */
    @Optional() private readonly orgService?: OrgService,
    /**
     * AW-12: review coverage for the packaged action. Optional like the neighbours — absent, the
     * package says «cannot establish» rather than «reviewed».
     *
     * AW-12：被打包动作的复核覆盖。与邻居一样可选 —— 缺席时包说「无法确证」，而不是「已复核」。
     */
    @Optional() private readonly auditReview?: AuditReviewService,
    /**
     * 0-B: the off-chain tool-result bodies. Optional — absent (trimmed assemblies, older databases)
     * the by-id read answers 404, the same answer as «not retained», never a fabricated body.
     *
     * 0-B：链外的工具结果正文。可选 —— 缺席时（裁剪装配、旧库）按 id 的读取答 404，与「未留存」同一个
     * 答案，绝不编造正文。
     */
    @Optional() private readonly resultBodyStore?: ToolResultBodyStore,
    /**
     * AW-17: the recorded target-status asks behind an action's write key. Optional like its
     * neighbours — the standalone governance runtime has its own database and its own entity list;
     * absent there, the `/4` attached section says `null` (cannot establish) rather than «none».
     *
     * AW-17：一条动作的写键背后已记录的目标状态询问。与邻居一样可选 —— 独立治理运行时有自己的库与
     * 实体清单；那里缺席时，`/4` 的附段说 `null`（无法确证），而不是「没有」。
     */
    @Optional()
    @InjectRepository(TargetStatusLookupRow)
    private readonly lookupsRepo?: Repository<TargetStatusLookupRow>,
    /**
     * v1.25.0 `/7`: the live target signal (soft-delete) for the signed `revokeState` section. It is
     * the same revoker the list face reads through, so the package and the screen cannot disagree
     * about whether the target is in the recycle bin. Optional like the neighbours: absent, the
     * section says `targetSoftDeleted: null` («could not be read») rather than inventing `false`.
     *
     * v1.25.0 `/7`：供入签 `revokeState` 段使用的目标当下信号（软删）。读的是列表读面经手的同一个
     * 撤销器，故包与屏幕不会对「目标是否在回收站」各说各的。与邻居一样可选：缺席时段里写
     * `targetSoftDeleted: null`（「读不出」），而不是编一个 `false`。
     */
    @Optional() @Inject(SIDE_EFFECT_REVOKER) private readonly revoker?: SideEffectRevoker,
  ) {}

  /**
   * The retained body behind one `tool_call` row, gated by the same row scope as every other by-id
   * read. Out of scope is a 404 (never a hint that the row exists); a row with no retained body is a
   * 404 too, because «nothing was kept» is the honest answer and the console has a message for it.
   * An **expired** body is a 200 with `bodyState: 'expired'` and no text: the tombstone is the point.
   *
   * 某条 `tool_call` 行背后的留存正文，与其它按 id 的读面共用同一行范围。范围外 404（绝不暗示该行存在）；
   * 没有留存正文的行同样 404 —— 「什么都没留」才是诚实答案，管理台对它有专门文案。**已过期**的正文是
   * 200 + `bodyState: 'expired'` 且无文本：墓碑才是要点。
   */
  async getToolResultBody(
    auditRowId: number,
    reader?: AuditReaderContext,
  ): Promise<{
    auditRowId: number;
    toolName: string | null;
    outcome: string | null;
    bodyState: string;
    body: string | null;
    bodyBytes: number | null;
    storedBytes: number | null;
    bodySha256: string | null;
    originalSha256: string | null;
    wasTruncated: boolean;
    modelText: string | null;
    modelChars: number | null;
    modelSha256: string | null;
    createdAt: string | null;
    expiresAt: string | null;
  }> {
    const row = await this._findRowInReaderScope(auditRowId, reader);
    if (row.action !== 'tool_call') {
      throw new NotFoundException('该行不是工具调用');
    }
    const body = await this.resultBodyStore?.findOneByAuditRow(auditRowId);
    if (!body) {
      throw new NotFoundException('该调用未留存工具结果正文');
    }
    return {
      auditRowId,
      toolName: body.toolName,
      outcome: body.outcome,
      bodyState: body.bodyState,
      body: body.bodyText ?? null,
      bodyBytes: body.bodyBytes,
      storedBytes: body.storedBytes ?? null,
      bodySha256: body.bodySha256 ?? null,
      originalSha256: body.originalSha256 ?? null,
      wasTruncated: body.wasTruncated,
      modelText: body.modelText ?? null,
      modelChars: body.modelChars ?? null,
      modelSha256: body.modelSha256 ?? null,
      createdAt: body.createdAt ? body.createdAt.toISOString() : null,
      expiresAt: body.expiresAt ? body.expiresAt.toISOString() : null,
    };
  }

  /** HS-11：沿 id 升序校验审计哈希链完整性。返回含逐行链明细（切片，供 E-2 哈希链可视化）。60s 缓存（消除 action-report 二次全表扫描）。 */
  async verifyChain(): Promise<ChainVerification & { chain: AuditChainNode[]; tableRows: number }> {
    // AW-5: the key carries the database identity — otherwise one database's verdict is served for another.
    // AW-5：键带数据库身份 —— 否则一个库的结论会被当另一个库的答案发出（见 cache-keys.ts）。
    const cacheKey = auditVerifyCacheKey(this.dataSource);
    const cached = await this.cacheService?.get<ChainVerification & { chain: AuditChainNode[]; tableRows: number }>(cacheKey);
    if (cached) return cached;
    // 只取**已入链**的行：`hash` 为 null 的行从未入链（AddAuditHashChain 迁移前的历史行；
    // 以及测试/工具直插的行）。让它们参与校验会让 genesis 检查在**第 1 行**即失败
    // （_matches(null, …) 恒 false）→ 整条链被误判 invalid，而链实际未被破坏。
    // 与副作用链 verifySideEffectChain 的 `filter(r => r.hash)` **同口径**：两条链对
    // 「未入链的行不参与校验」必须一致，否则同一份数据在两条链上会得出相反结论。
    const all = await this.logRepo.find({ order: { id: 'ASC' } });
    const rows = all.filter((r) => r.hash);
    const result = this.auditChain.verifyChain(rows, (row) => buildPayload(row));
    // `tableRows` rides along so the rate and its denominator travel together: the rows left out of
    // the chain are counted here rather than silently dropped.
    // `tableRows` 随结果一起出门，于是验证率与它的分母同行 —— 未入链的行在这里被数出来，而不是悄悄丢掉。
    const detailed = { ...result, chain: this._chainSlice(rows, result), tableRows: all.length };
    await this.cacheService?.set(cacheKey, detailed, 60_000);
    return detailed;
  }

  /** E-2：把全量链切成可视窗口——valid 取最近 N；broken 以断点为中心窗口（断点行标 broken）。 */
  private _chainSlice(rows: AiAuditLog[], result: ChainVerification): AuditChainNode[] {
    const CHAIN_SLICE = 24;
    const b = result.brokenIndex ? result.brokenIndex - 1 : -1;
    let window: AiAuditLog[];
    let brokenOffset = -1;
    if (result.valid || b < 0) {
      window = rows.slice(-CHAIN_SLICE);
    } else {
      const start = Math.max(0, b - 6);
      const end = Math.min(rows.length, b + 4);
      window = rows.slice(start, end);
      brokenOffset = b - start;
    }
    return window.map((row, i) => ({
      id: row.id,
      createdAt: row.createdAt,
      action: row.action,
      toolName: row.tool ?? null,
      prevHash: row.prevHash ?? null,
      hash: row.hash ?? null,
      isError: row.isError ?? false,
      broken: i === brokenOffset,
    }));
  }


  /**
   * §10 P1 AI Action Report：合规证据包——聚合 AI 行为（执行/批准/拒绝/阻断）+ 副作用 + 审计哈希链。
   * 回答「AI 执行了什么写操作 / 谁批准 / 哪些被拒 / 审计链是否可验证」，作为 Business-safe 合规证据。
   */
  async getActionReport(
    options: { userId?: string; since?: Date; limit?: number } = {},
    fresh = false,
    reader?: AuditReaderContext,
  ): Promise<ActionReport> {
    // AW-2: the scope is part of the key, so one reader's counts are never served to another.
    // E-3 聚合缓存：60s TTL；证据包导出（fresh）绕缓存直算（hashChain 必须当前）
    // AW-2：范围是键的一部分，故一个读者的计数绝不会发给另一个读者。
    const scope = await resolveAuditReaderScope(reader, this.orgService);
    const sinceDay = options.since ? options.since.toISOString().slice(0, 10) : 'all';
    const cacheKey =
      `audit:report:${auditScopeCacheKey(scope)}:` +
      `${options.userId ?? 'all'}:${sinceDay}:${options.limit ?? 10}`;
    if (!fresh) {
      const cached = await this.cacheService?.get<ActionReport>(cacheKey);
      if (cached) return cached;
    }
    const where: Record<string, unknown> = {};
    if (options.userId) where.userId = options.userId;
    if (options.since) where.createdAt = Between(options.since, new Date());
    applyAuditScopeToWhere(where, scope);
    // E-3 column projection: only the columns the aggregation reads.
    // §internal.16 A-6: `businessEvent` / `evidence` / `agentId` for the decision-evidence chain.
    // C-3: `outcome` and `tool` join the projection — the four counters below read them instead of
    // parsing `detail`.
    //
    // E-3 列投影：只载聚合所需列。
    // §internal.16 A-6 合规：补 businessEvent/evidence/agentId（Decision Evidence + 责任链）。
    // C-3：`outcome` / `tool` 进投影 —— 下面的四个计数按这两列读，不再解析 `detail`。
    const logs = await this.logRepo.find({
      where,
      order: { createdAt: 'DESC' },
      select: {
        id: true, action: true, detail: true, isError: true, errorMessage: true, authorization: true,
        businessEvent: true, evidence: true, agentId: true, createdAt: true,
        outcome: true, tool: true,
        // R-10b: the aggregate reading-kind buckets read this off-chain column as data, exactly as
        // the six-answer export and the evidence packages do. It is not `detail` prose.
        // R-10b：读数种类聚合桶按数据读这条链外列，与六问导出和证据包一样 —— 不解析 `detail` 散文。
        releaseLookups: true,
      },
    });

    let executed = 0;
    let approved = 0;
    let rejected = 0;
    let blocked = 0;
    let refused = 0;
    let errors = 0;
    // R-10b: the explicit aggregate buckets. Each release decision falls in at most one bucket; the
    // classifier is the single source shared with the per-row surfaces, so the count cannot disagree
    // with what the export says about the same row.
    // R-10b：显式聚合桶。每个释放决定至多落进一个桶；分类器与逐行读面共用同一处来源，故计数不会与
    // 导出对同一行的说法相左。
    const readingKinds = { receipt: 0, current_state: 0, not_recorded: 0 };
    const byAction = new Map<string, number>();
    for (const l of logs) {
      byAction.set(l.action, (byAction.get(l.action) ?? 0) + 1);
      // An expired confirmation is `not_executed`, not an error: `countsAsError` keeps the
      // "nobody decided" row out of this tally while every row that really ran and broke stays in.
      // 到期确认是 `not_executed`，不是错误：`countsAsError` 把「没人裁决」的行挡在这格之外，
      // 真正跑过、坏了的行仍计入。
      if (countsAsError(l)) { errors++; }
      // C-3：计数**按列读**。`blocked` 的含义随之收紧了——它此前是「任何带 authorization 的拒绝，
      // 或 errorMessage 里带某一族词」，现在只是「`outcome` 答 blocked」，而那个词只在 `authorization`
      // 点名 `risk_policy` 时才有：那道闸**没到过裁决**，其余拒绝是 `refused`。⇒ 历史数据的 blocked
      // 会变小，这是 `C-3` 存在的理由，不是回归。
      //
      // 确认行的两个计数也从「是不是 isError」改成「说没说那个词」：一次**确认超时**不是一次拒绝，
      // 此前它被计进 rejected——与同一段注释下面防「转审批被计成批准」的顾虑是同一类虚报。
      //
      // `refused` 此前**一桶都不入**：它既不是 executed 也不是 blocked，于是治理/越权拒绝全被并进
      // `errors`，与真正的执行失败混在一起。一份报表把「被闸挡下」和「跑了但坏了」报成同一个数，
      // 正是这张报表要回答的问题答不出来。历史行经 `resolveOutcome` 回落到推导，故口径与列同在。
      const outcome = resolveOutcome(l);
      if (l.action === 'tool_call') {
        if (outcome === 'executed') { executed++; }
        else if (outcome === 'blocked') { blocked++; }
        else if (outcome === 'refused') { refused++; }
      } else if (l.action === 'tool_confirmation') {
        if (outcome === 'approved') { approved++; }
        else if (outcome === 'declined') { rejected++; }
      }
      // A release decision's reading kind is read from the off-chain column. A refusal carries no
      // column, a manual release with no reading copies none, and an unreadable column claims no
      // kind — all three land in no bucket, which is the honest answer rather than a guessed one.
      // 释放决定的读数种类读自链外列。拒绝行没有该列，没有读数的人工释放不拷贝任何东西，读不出的
      // 列也不声称种类 —— 三者都不进任何桶，这是如实作答，而不是猜一个。
      if (l.action === 'claim_release' && l.releaseLookups) {
        const bucket = releaseReadingBucket(parseReleaseReadings(l.releaseLookups));
        if (bucket) { readingKinds[bucket]++; }
      }
    }
    // B3 时间趋势：按 UTC 日聚 5 段（与 getAllStats 共享 _byDayAggregation，避免重复聚合逻辑）
    const byDay = byDayAggregation(logs);

    const effWhere: Record<string, unknown> = {};
    if (options.userId) effWhere.userId = options.userId;
    if (options.since) effWhere.createdAt = Between(options.since, new Date());
    // Side effects are rows too; the same scope narrows the ledger counts and diffs.
    // 副作用行同样是「行」；同一范围也收紧账本计数与字段变更样本。
    applyAuditScopeToWhere(effWhere, scope);
    const effects = await this.effectsRepo.count({ where: effWhere });
    // E-1 字段级变更审计：副作用 before/after 快照示例（证据包人工复核；解析失败降级 null）
    const effectRows = await this.effectsRepo.find({
      where: effWhere,
      order: { createdAt: 'DESC' },
      take: 50,
    });
    const effectDiffs = effectRows.map((e) => ({
      id: e.id,
      toolName: e.toolName,
      resultType: e.resultType,
      resultId: e.resultId,
      createdAt: e.createdAt,
      before: parseSnapshot(e.beforeSnapshot),
      after: parseSnapshot(e.afterSnapshot),
    }));

    const chain = await this.verifyChain();
    const limit = Math.min(options.limit ?? 10, 50);
    const samples = logs.slice(0, limit).map((l) => ({
      id: l.id,
      action: l.action,
      toolName: l.tool ?? null,
      isError: l.isError,
      errorMessage: l.errorMessage,
      businessEvent: l.businessEvent ?? null,
      evidence: l.evidence ?? null,
      agentId: l.agentId ?? null,
      createdAt: l.createdAt,
    }));

    const result = {
      period: { since: options.since ? options.since.toISOString() : null, to: new Date().toISOString() },
      summary: { executed, approved, rejected, blocked, refused, errors, effects },
      readingKinds,
      byAction: Array.from(byAction.entries())
        .map(([action, count]) => ({ action, count }))
        .sort((a, b) => b.count - a.count),
      byDay,
      hashChain: {
        valid: chain.valid,
        checked: chain.checked,
        brokenIndex: chain.brokenIndex ?? null,
        tableRows: chain.tableRows,
      },
      samples,
      effectDiffs,
    };
    if (!fresh) await this.cacheService?.set(cacheKey, result, 60_000);
    return result;
  }

  /** D4 审计证据包导出：ActionReport + 哈希链校验 + 导出时间戳 + 签名（可提交审计机构）。A2：含全量链原始行，可离线机器验证。 */
  async getActionReportExport(
    options: { userId?: string; since?: Date; limit?: number } = {},
    reader?: AuditReaderContext,
  ): Promise<ActionReportExport> {
    // The report half is an aggregate and is scoped; the chain half below stays whole on purpose —
    // a chain verified over a subset of its rows is not a verification, it is a false verdict.
    // 报表那一半是聚合，按范围收窄；下面的链那一半有意保持完整 —— 只取一部分行验出来的链不是校验，
    // 而是一个假结论。
    const report = await this.getActionReport(options, true, reader);
    const exportedAt = new Date().toISOString();
    const signingKey = process.env.AUDIT_HMAC_KEY || process.env.ENCRYPTION_KEY || '';
    // A2：全量链原始行（payload 与写入侧 _payload 一致，供 scripts/verify-evidence.mjs 离线重算）
    // 只取**已入链**的行：`hash` 为 null 的行从未入链（AddAuditHashChain 迁移前的历史行；
    // 以及测试/工具直插的行）。让它们参与校验会让 genesis 检查在**第 1 行**即失败
    // （_matches(null, …) 恒 false）→ 整条链被误判 invalid，而链实际未被破坏。
    // 与副作用链 verifySideEffectChain 的 `filter(r => r.hash)` **同口径**：两条链对
    // 「未入链的行不参与校验」必须一致，否则同一份数据在两条链上会得出相反结论。
    const rows = (await this.logRepo.find({ order: { id: 'ASC' } })).filter((r) => r.hash);
    const chain: EvidenceChainRow[] = rows.map((row, i) => ({
      seq: i + 1,
      id: row.id,
      prevHash: row.prevHash ?? null,
      hash: row.hash ?? '',
      payload: buildPayload(row),
    }));
    // §internal.16 A-6 合规：内存批建（byId/byConv/agentCache，零额外查询）——samples 每条出业务摘要 + 责任链 + 授权依据
    const byId = new Map(rows.map((r) => [r.id, r]));
    const byConv = new Map<string, AiAuditLog[]>();
    for (const r of rows) {
      if (r.conversationId) {
        const list = byConv.get(r.conversationId) ?? [];
        list.push(r);
        byConv.set(r.conversationId, list);
      }
    }
    const agentCache = new Map<string, { name: string; trustLevel: string; purpose?: string | null } | null>();
    const compliance = [];
    for (const s of report.samples ?? []) {
      const row = byId.get(s.id);
      if (!row) {
        compliance.push({ id: s.id, businessEvent: null, evidence: null, summary: null, decisionNote: null, identityChain: null });
        continue;
      }
      const convRows = row.conversationId ? (byConv.get(row.conversationId) ?? []) : [];
      const summary = summarizeAudit(row, convRows);
      compliance.push({
        id: s.id,
        businessEvent: row.businessEvent ?? null,
        evidence: row.evidence ?? null,
        summary: { sentence: summary.sentence, stats: summary.stats },
        // D-3 人读「决策说明」（凭什么允许 / 为何拒绝）；无授权快照为 null
        decisionNote: summary.decisionNote ?? null,
        identityChain: await this._identityChainFromRow(row, agentCache),
      });
    }
    // The reading evidence behind each release decision in the **chain** (the chain half is whole on
    // purpose; this section matches it). Built from a column that `buildPayload` excludes, and
    // **inside** the canonical below since `/5` — so the signature attests this copy, not the column.
    // 链中每次释放决定背后的读数证据（链那一半有意保持完整，本段与之对齐）。它来自 `buildPayload`
    // 排除的列，且自 `/5` 起在下面的 canonical **里面** —— 签名背书的是这份拷贝，不是那一列。
    const releaseReadings = rows
      .filter((r) => r.action === 'claim_release' && r.releaseLookups != null)
      .map((r) => {
        const parsed = parseReleaseReadings(r.releaseLookups);
        return {
          auditRowId: r.id,
          count: parsed?.count ?? null,
          askable: parsed?.askable ?? null,
          askUnrecorded: parsed ? parsed.askUnrecorded : null,
          latest: parsed ? parsed.latest : null,
          readings: parsed ? parsed.readings : null,
          // R-15 signed since `/8`: the decision's frozen statement, projected from the same parsed
          // column. `null` = this row records no statement (manual release / pre-R-15), never «no
          // such fact»; the parser drops a malformed statement rather than echoing it.
          // 自 `/8` 起入签的 R-15 陈述：取自同一份解析结果。`null` = 本行没有记录陈述（人工释放 /
          // 早于 R-15），不是「没有这件事」；畸形陈述被解析器丢弃，不回显。
          warrant: parsed?.warrant ?? null,
          applicability: parsed?.applicability ?? null,
          resolvedAt: parsed?.resolvedAt ?? null,
        };
      });
    // R-16 signed since `/9`: the roles each chain row records about itself, copied from the off-chain
    // columns as stored. `null` is «not recorded on this row» — never backfilled from `userId` here,
    // because the copy has to say what the row says, not what today's entrances happen to imply.
    // R-16 自 `/9` 起入签：每条链行关于自己记录的角色，按存储原样拷贝自链外列。`null` 是「本行未记录」
    // —— 这里绝不拿 `userId` 回填：拷贝要说这一行说了什么，而不是今天的入口恰好意味着什么。
    const rowRoles: ActionReportExport['rowRoles'] = rows.map((r) => ({
      auditRowId: r.id,
      triggerUserId: r.triggerUserId ?? null,
      approverUserId: r.approverUserId ?? null,
      executorKind: (r.executorKind ?? null) as ActionReportExport['rowRoles'][number]['executorKind'],
    }));
    // R-23: the package's own coverage statement, over the **whole chain** it carries. The `report`
    // half is a projection inside this window; the chain half is whole on purpose, so the window is
    // the chain's span, not the request's `since` / `userId`. Facts come from `CoverageService` — the
    // single producer of fact sets — so this section cannot drift from `/audit/coverage`. An empty
    // chain yields a zero-length window at `exportedAt`: the statement still says what it read.
    //
    // Every `CoverageFacts` member applies here as it does to a period statement, because a package
    // **is** a period reading: deployment facts (runtime, host, granularity) read from configuration
    // and the governance policy; the pinned `packageHasExternalAnchor` (no endpoint produces one) and
    // `packageHasIndependentActionCensus` (nothing ingests such a source) stay `false`, as at every
    // assembly point; the rest are counted over the window's rows — effects without a snapshot, open
    // disputes, stalled revokes, chat rows, review assignment, unreviewed and declared-exempt rows,
    // and whether any outbound write target lacks a status query. Each fact's meaning and why it
    // matters is documented where it is defined (`coverage-gaps.ts`); repeating them here would be a
    // second definition of the same fact set.
    //
    // R-23：这份包自己的覆盖声明，口径是它携带的**整条链**。`report` 那一半是该窗口内的投影；链那一半
    // 有意完整，故窗口取链的跨度，而不是请求的 `since` / `userId`。事实由 `CoverageService` 产出 ——
    // 它是事实集的唯一生产者 —— 故本段不会与 `/audit/coverage` 漂移。空链得到 `exportedAt` 上的零长
    // 窗口：声明仍如实说出它读了什么。
    //
    // `CoverageFacts` 的每个成员在这里都像对一份周期声明那样适用，因为包**就是**一次周期读法：部署
    // 事实（runtime、host、粒度）读自配置与治理策略；两条写死的 `packageHasExternalAnchor`（没有端点
    // 产出它）与 `packageHasIndependentActionCensus`（没有源可摄取）保持 `false`，与每个装配点一致；
    // 其余从窗口内的行点出来 —— 无快照的副作用、未了结争议、滞留补偿、对话行、复核指派、未复核与
    // 声明豁免的行，以及是否有出站写目标缺少状态查询。每条事实的含义与它为何要紧写在定义处
    //（`coverage-gaps.ts`）；在这里复述，等于给同一组事实写第二份定义。
    const chainSince = rows.reduce<Date>(
      (min, r) => {
        const at = r.createdAt ? new Date(r.createdAt) : null;
        return at && at < min ? at : min;
      },
      new Date(exportedAt),
    );
    const coverage = await this.coverage.forScope({ since: chainSince, until: new Date(exportedAt) });
    const format = 'keelbase-audit-evidence/10';
    const canonical = JSON.stringify({
      summary: report.summary,
      hashChain: report.hashChain,
      effectDiffs: report.effectDiffs,
      compliance,
      chain,
      // Signed since `/5`: the section is inside the canonical, so the kind cannot be flipped
      // without breaking the signature. The source column stays off-chain, but this copy is now
      // attested by the package signature the same way `compliance` is.
      // 自 `/5` 起入签：本段在 canonical 里，故种类被改动会破签。来源列仍是链外的，但这份拷贝现在
      // 与 `compliance` 一样被证据包签名背书。
      releaseReadings,
      // Signed since `/9` for the same reason: the roles are copies of off-chain columns, and a
      // flipped role must break the signature rather than rest on bytes nobody signed.
      // 自 `/9` 起入签，理由相同：角色是链外列的拷贝，翻转它必须破签，而不是立在没有签过的字节上。
      rowRoles,
      // Signed since `/10`: a coverage statement outside the signed bytes could be rewritten after
      // export into a prettier one, and it would still verify — decoration. Signed, it is evidence.
      // 自 `/10` 起入签：签名之外的覆盖声明可以在导出之后被改写成更漂亮的版本而不破签 —— 那只是装饰。
      // 被签住，它才是证据。
      ...(format === 'keelbase-audit-evidence/10' ? { coverage: coverage } : {}),
      exportedAt,
    });
    const signature = this._buildSignature(canonical, signingKey);
    return {
      exportedAt,
      generator: 'keelbase-audit-export',
      // `/10` = the `/9` shape plus the signed `coverage` statement (R-23). The format namespace is
      // shared with the evidence root, where `/7` is taken by the revoke-state root; `/1`–`/9` keep
      // their historical bytes.
      // `/10` = `/9` 形状 + 入签的 `coverage` 声明（R-23）。格式号与证据根共用，`/7` 已给带撤销态的证据根；
      // `/1`–`/9` 保持其历史字节。
      format,
      report,
      compliance,
      chain,
      releaseReadings,
      rowRoles,
      coverage,
      signature,
    };
  }

  /**
   * ① Evidence root (§internal.17 ①, docs/evidence-root.spec.md): one Business Action
   * (resultType:resultId) → `keelbase-audit-evidence/7`, the cross-chain evidence root — the
   * authorization snapshot (with policy.revision) + Decision Evidence + AI audit chain rows + the
   * side-effect row + operation_audit chain rows + the cross-chain root anchors.
   * Authorization: the owner (effect.userId === viewer) or an administrator; no side effect → 404,
   * neither owner nor admin → 403.
   *
   * ① 证据根（§internal.17 ①，docs/evidence-root.spec.md）：单条 Business Action（resultType:resultId）→
   * `keelbase-audit-evidence/7` 跨链证据根 —— 授权快照(含 policy.revision) + Decision Evidence +
   * AI 审计链行 + 副作用行 + operation_audit 链行 + 跨链根锚。
   * 鉴权：本人（effect.userId===viewer）或管理员；无副作用 404、非本人非 admin 403。
   */
  async getEvidenceRoot(
    resultType: string,
    resultId: number,
    viewerUserId: string,
    isAdmin: boolean,
  ): Promise<EvidenceRootExport> {
    // A8: the same narrowing as the governance view — a non-admin reads only their own row, so
    // "exists but is not yours" is an honest 404 rather than a 403 that would confirm the row exists.
    // `order` keeps the answer deterministic when the pair is not unique (rows written before the
    // proxy identity carried a user dimension can share it across users).
    //
    // A8：与治理视图同一收窄 —— 非管理员只读自己的行，「存在但不属于你」如实落 404，
    // 而不是会确认其存在的 403。`order` 在二元组不唯一时（代理身份带上用户维度之前写入的行
    // 可能跨用户共享它）让答案确定。
    const where: Record<string, unknown> = { resultType, resultId };
    if (!isAdmin) where.userId = viewerUserId;
    const effect = await this.effectsRepo.findOne({ where: where as any, order: { id: 'ASC' } });
    if (!effect) throw new NotFoundException('AI 副作用记录不存在');
    const exportedAt = new Date().toISOString();
    const signingKey = process.env.AUDIT_HMAC_KEY || process.env.ENCRYPTION_KEY || '';

    const convRows: AiAuditLog[] = effect.conversationId
      ? await this.logRepo.find({ where: { conversationId: effect.conversationId }, order: { id: 'ASC' } })
      : [];
    // ACT-2：**配对不唯一时不猜**。
    //
    // 此前是「取会话里第一条 `toolName` 相符的 `tool_call`」，取不到还回落到「最后一条任意
    // `tool_call`」。两条都会把**别人**的授权/意图挂到本条 effect 上：同一会话里对同名工具调用
    // 两次（「给客户 A 建任务，再给客户 B 建任务」）是最常见的触发形态 —— B 的 effect 会拿到
    // A 那次调用的 `businessEvent` / `evidence` / 授权快照，于是证据根指向的是**另一件事**。
    //
    // 现在只在**恰好一条**候选时配对。0 条（工具不同名）与多条（同名重复调用）都如实回 `null`，
    // 即「无法归因」：`decision` / `summary` / `authorization` / `replay` 随之留空，而不是填一个
    // 可能属于别人的。（与本仓 09-25 §6.5 立的规矩一致：未知不得被断言成确定。）
    //
    // **这不是「证据根功能变弱」，是它不再撒谎**：此前那种配对在单次调用的会话里同样工作，
    // 只在多调用时给出错误答案。精确配对要等执行身份（roadmap §2.1.16 ACT-5）落地 —— 在那之前
    // 「拒绝归因」是唯一诚实的选项。
    const candidates = convRows.filter(
      (l) => l.action === 'tool_call' && !l.isError && (l.tool ?? null) === effect.toolName,
    );
    // The effect's compensation group and its idempotency key are the same value when the former is
    // absent; both come from `buildKey`, which is also the lookup table's key. Name it once so the
    // claim lookup and the readings lookup cannot drift onto two different keys.
    // ACT-5（消费者①）：**先问执行身份**。副作用行与占位行由**同一个键**相连 —— 副作用行的
    // `compensationGroup ?? idempotencyKey` 构造上就等于占位行的 `idempotency_key`（两者都出自同一个
    // `buildKey`）—— 而占位行又记着这次调用写下的那条审计行，于是 effect 配到的是**它自己**的触发行。
    // 补偿组缺席时，副作用行的补偿组与幂等键是同一个值；两者都出自 `buildKey`，而 `buildKey` 也是
    // 查询表的键。在这里命名一次，占位查询与读数查询便不会漂到两个不同的键上。
    const writeKey = effect.compensationGroup ?? effect.idempotencyKey;
    const claim = await this.claimsRepo?.findOne({
      where: { idempotencyKey: writeKey },
    });
    let trigger: AiAuditLog | null;
    if (claim) {
      // 占位行在，就以它为准：它指的那条审计行才是这次调用的触发行。**指不到**（行被清掉 / 还没挂上
      // 就被读）⇒ 如实**不归因**，而不是回头去候选里猜 —— 我们明明知道该指哪一条。
      trigger = claim.auditRowId
        ? ((await this.logRepo.findOne({ where: { id: claim.auditRowId } })) ?? null)
        : null;
    } else {
      // 本表之前的写没有占位行（代理写也不占位）⇒ 沿用上面那条保守规则：**恰好一条**才配对。
      trigger = candidates.length === 1 ? candidates[0] : null;
    }
    const agentCache = new Map<string, { name: string; trustLevel: string; purpose?: string | null } | null>();
    const identity = trigger ? await this._identityChainFromRow(trigger, agentCache) : null;

    // AW-17 attached section: the recorded asks for this write key. Read as rows, never by parsing
    // the release prose — release rows carry no conversation and no claim edge, so this key is the
    // precise shared one. `null` when the store is absent (cannot establish); `[]` when it is present
    // and nothing was recorded.
    // AW-17 附段：这个写键上已记录的询问。按行读出，绝不解析释放散文 —— 释放行没有会话、也没有占位
    // 边，故这个键是唯一精确的共同键。存储缺席（无法确证）时为 `null`；在场但没有记录时为 `[]`。
    const lookupRows = this.lookupsRepo
      ? await this.lookupsRepo.find({
          where: { idempotencyKey: writeKey },
          order: { at: 'DESC', id: 'DESC' },
        })
      : null;
    const targetStatusReadings = lookupRows
      ? lookupRows.map((r) => ({
          id: r.id,
          at: r.at.toISOString(),
          conclusion: r.conclusion,
          reason: r.reason ?? null,
          basis: targetStatusBasisView(r.basis),
          lookedUpBy: r.lookedUpBy,
        }))
      : null;

    // v1.25.0 `/7`: the revoke state, as signed bytes. `revokeStatus` is the row's own column;
    // `null` means «no revocation by us», never «still in force». `targetSoftDeleted` is the live
    // signal the list face also reads — `null` when this assembly has no revoker (cannot establish),
    // never a fabricated `false`. A read failure is the same honest `null`.
    //
    // v1.25.0 `/7`：撤销态，作为入签字节。`revokeStatus` 是本行自己的列；`null` 表示「我方没有撤销
    // 过」，绝不是「仍然有效」。`targetSoftDeleted` 是列表读面也读的当下信号 —— 本装配没有撤销器时为
    // `null`（无法确证），绝不编 `false`。读取失败同样是诚实的 `null`。
    const targetSoftDeleted = await this._targetSoftDeleted(effect.resultType, effect.resultId);
    const revokeState: EvidenceRootExport['revokeState'] = {
      revokeStatus: effect.revokeStatus ?? null,
      targetSoftDeleted,
      observedAt: exportedAt,
    };

    const aiChain: EvidenceChainRow[] = convRows.map((row, i) => ({
      seq: i + 1,
      id: row.id,
      prevHash: row.prevHash ?? null,
      hash: row.hash ?? '',
      payload: buildPayload(row),
    }));

    let opChain: EvidenceChainRow[] = [];
    const opPaths = this._evidenceRootRestPaths(resultType);
    if (this.operationAudit && opPaths) {
      opChain = await this.operationAudit.chainRowsByTarget(String(resultId), opPaths);
    }

    // 副作用锚（无链）：bundle 自洽摘要（投影 canonical；JSON.stringify 键序固定）
    const effectProj = {
      id: effect.id,
      toolName: effect.toolName,
      before: parseSnapshot(effect.beforeSnapshot),
      after: parseSnapshot(effect.afterSnapshot),
    };
    const sideHash = createHash('sha256').update(JSON.stringify(effectProj)).digest('hex');

    const anchors = [
      ...(trigger ? [{ kind: 'ai-audit', rowId: trigger.id, hash: trigger.hash ?? '' }] : []),
      { kind: 'side-effect', rowId: effect.id, hash: sideHash },
      ...opChain.filter((r) => r.hash).map((r) => ({ kind: 'op-audit', rowId: r.id, hash: r.hash })),
    ].sort((a, b) => (a.kind + ':' + a.rowId).localeCompare(b.kind + ':' + b.rowId));
    const root = {
      algorithm: 'keelbase-evidence-root/1',
      anchors,
      digest: createHash('sha256').update(JSON.stringify(anchors)).digest('hex'),
    };

    const action = {
      id: `${resultType}:${resultId}`,
      resultType,
      resultId,
      effectId: effect.id,
      userId: effect.userId,
      conversationId: effect.conversationId ?? null,
    };
    const decision = { businessEvent: trigger?.businessEvent ?? null, evidence: trigger?.evidence ?? null };
    const chains = { aiAudit: aiChain, operationAudit: opChain };

    // ① spec 对齐：业务摘要（复用 summarizeAudit，trigger 存在时给「这条 AI 行为做了什么」可读叙事）
    let summary: EvidenceRootExport['summary'] = null;
    if (trigger) {
      try {
        const s = summarizeAudit(
          trigger as unknown as AuditInterpretationRow,
          convRows as unknown as AuditInterpretationRow[],
        );
        summary = { sentence: s.sentence, stats: s.stats };
      } catch {
        summary = null;
      }
    }

    // ① replay wire（装配点，policy-history spec §4）：授权快照携带的 policy.revision 下重放该放行——决策是否仍可复现
    let replay: EvidenceRootExport['replay'] = null;
    const allowedObj = identity?.authorization && typeof identity.authorization === 'object'
      ? (identity.authorization as { allowed?: { tool?: string; checks?: Array<{ name: string }>; policy?: { revision?: string } } }).allowed
      : undefined;
    if (this.governancePolicy && allowedObj && effect.toolName && allowedObj.policy?.revision) {
      try {
        // tool 从副作用行取（授权快照 allowed 未必携带 tool，effect.toolName 是真实触发工具）
        replay = (await this.governancePolicy.replayDecision({
          tool: effect.toolName,
          checks: allowedObj.checks as Array<{ name: string; ok?: boolean }>,
          policyRevision: allowedObj.policy.revision,
        })) as unknown as Record<string, unknown>;
      } catch {
        replay = null;
      }
    }

    // AW-3 /4: what this package cannot show. An action-scoped package already holds its rows (the
    // effect, the trigger, and the two chains' counts), so re-querying would be slower and would make a
    // second definition of the same facts.
    // AW-3 /4：这份包自己看不了什么。单动作包的事实**手上就有**（effect 行 + trigger 行 + 两条链的条数），
    // 故不重查一遍库 —— 那既更慢，又是同一组事实的第二份定义。
    const granularity = this.governancePolicy
      ? await this.governancePolicy.getAuditGranularity()
      : // `governancePolicy` is `@Optional` (degraded assembly in tests/scripts only); Nest always
        // supplies it. The fallback names the deployment default rather than inventing a caveat.
        // `governancePolicy` 是 `@Optional`（只存在于测试/脚本的降级装配）；Nest 恒会注入。这里的回落
        // 说的是**部署默认值**，而不是凭空造一条告诫。
        ('all' as const);
    // AW-17: a deployment fact, taken from the same method `forScope` uses — two statements about one
    // deployment must not disagree about whether its targets can be asked.
    // AW-17：部署事实，取自 `forScope` 用的同一个方法 —— 关于同一个部署的两份声明，不能对「目标能不能问」
    // 给出两个答案。
    const externalWriteTargetWithoutStatusQuery = await this.coverage.hasWriteTargetWithoutStatusQuery();
    // F-70: for one action, the review facts are that row's facts. An exempt class is assigned (no
    // reading is owed) and is neither reviewed nor unreviewed, so it must not add the unknown gap.
    //
    // F-70：单条动作的复核事实就是**那一行**的事实。豁免类算「已指派」（不欠一次阅读），且既非已复核也
    // 非未复核，故不得挂上 unknown 那条缺口。
    const rowNotApplicable = trigger
      ? (this.auditReview?.isNotApplicable(trigger) ?? false)
      : false;
    const recordReviewConfigured = trigger
      ? (this.auditReview?.isAssigned(trigger) ?? false)
      : (this.auditReview?.reviewConfig().configured ?? false);
    const rowCovered = trigger && this.auditReview ? await this.auditReview.isRowCovered(trigger.id) : false;
    const coverage: CoverageStatement = this.coverage.forFacts({
      kind: 'action',
      since: trigger?.createdAt ?? effect.createdAt ?? new Date(exportedAt),
      to: new Date(exportedAt),
      subjectRef: `${resultType}:${resultId}`,
      sources: [
        {
          id: 'ai_audit_chain',
          state: aiChain.length > 0 ? 'complete' : 'absent',
          rows: aiChain.length,
        },
        {
          id: 'operation_audit_chain',
          state: opChain.length > 0 ? 'complete' : 'absent',
          rows: opChain.length,
        },
        { id: 'side_effect_ledger', state: 'complete', rows: 1 },
      ],
      facts: {
        runtime: 'ts',
        host: 'none',
        hostOwnsBusinessWrite: false,
        hostOwnAiPath: false,
        auditGranularity: granularity,
        sharedCacheAcrossDeployments: false,
        nonDiscreteActionSurfacesExposed: false,
        // No external anchor is obtainable today (measured 2026-10-16) — so the verdict says `unknown`
        // rather than pretending the chain is enough.
        // 今天拿不到外部锚（2026-10-16 实测）—— 故结论说 `unknown`，而不是假装链就够了。
        packageHasExternalAnchor: false,
        packageHasEffectWithoutSnapshot: effectProj.before == null || effectProj.after == null,
        packageHasOpenDispute: Boolean(effect.revokeDispute && !effect.revokeAcknowledgedAt),
        packageHasStalledRevoke: effect.revokeStatus === REVOKE_STATUS.COMPENSATING,
        // True only when the packaged action *is* a chat row: that is when "content by reference"
        // applies to this package. Not a guess about whether a conversation exists.
        // 仅当被打包的那条动作**就是** chat 行时为真：那才是「正文靠引用」适用于本包的时候。不是对
        // 「有没有会话」的猜测。
        packageHasChatRow: trigger?.action === 'chat',
        // R-22: one action, packaged from the rows it left — this assembly holds no independent
        // census of the actions that happened, so an action that was never written is outside it.
        // R-22：单条动作，由它留下的行打包而成 —— 这次装配手上没有「发生过哪些动作」的独立清单，
        // 故从未被写入的动作在包外。
        packageHasIndependentActionCensus: false,
        externalWriteTargetWithoutStatusQuery,
        // AW-12: for a single-action package the question is that one row — is it covered by a review
        // receipt? Absent the review service the honest answer is «cannot establish», never «reviewed».
        // AW-12：单条动作的包问的就是**那一行** —— 有没有回执覆盖它？复核服务缺席时诚实的答案是
        // 「无法确证」，绝不是「已复核」。
        recordReviewConfigured,
        packageHasUnreviewedRows: trigger ? !rowCovered && !rowNotApplicable : false,
        packageHasNotApplicableRows: rowNotApplicable,
      },
    });

    // /4 canonical (kept strictly in step with scripts/verify-evidence.mjs): the v3 keys + `coverage`.
    // Signed on purpose — otherwise the coverage statement could be rewritten after the fact without
    // breaking the signature, which would make the section decoration.
    // /4 canonical（与 scripts/verify-evidence.mjs 严格一致）：v3 的键 + coverage。
    // **coverage 进 canonical** 是有意的：否则覆盖声明可以在事后被改写成更漂亮的版本而不破签，
    // 那这一段就是装饰。
    const canonicalObj: Record<string, unknown> = {
      action,
      authorization: identity?.authorization ?? null,
      decision,
      effect: effectProj,
      chains,
      root,
      coverage,
      // Signed since `/6`: the section is inside the canonical, so a flipped kind breaks the
      // signature. Its source is still an off-chain table; this copy is now attested.
      // 自 `/6` 起入签：本段在 canonical 里，故种类被改动会破签。来源仍是链外表；这份拷贝现在被签名背书。
      targetStatusReadings,
      // v1.25.0 `/7`: the revoke state is inside the canonical for the same reason — flipping it
      // must break the signature, or `reversed` would rest on bytes nobody signed.
      // v1.25.0 `/7`：撤销态出于同一理由进 canonical —— 改它必须破签，否则 `reversed` 就立在没有
      // 人签过的字节上。
      revokeState,
      exportedAt,
    };
    if (summary) canonicalObj.summary = summary;
    if (replay) canonicalObj.replay = replay;
    const canonical = JSON.stringify(canonicalObj);
    const signature = this._buildSignature(canonical, signingKey);
    return {
      exportedAt,
      generator: 'keelbase-audit-export',
      // `/7` = the `/6` shape + a signed `revokeState` section. The shared namespace's `/5` and
      // `/8` are the action-report packages, so the evidence root's next version is `/7`.
      // `/7` = `/6` 形状 + 入签的 `revokeState` 段。共用命名空间里的 `/5` 与 `/8` 是 Action Report
      // 证据包，故证据根的下一个版本是 `/7`。
      format: 'keelbase-audit-evidence/7',
      coverage,
      action,
      authorization: identity?.authorization ?? null,
      decision,
      effect: effectProj,
      chains,
      // Signed since `/6`: the section is **inside** `canonicalObj`. Its source is still an off-chain
      // table; this copy is attested by the package signature, like `coverage`.
      // 自 `/6` 起入签：本段在 `canonicalObj` **里面**。来源仍是链外表；这份拷贝像 `coverage` 一样
      // 被证据包签名背书。
      targetStatusReadings,
      // v1.25.0 `/7`: signed inside the canonical, like `targetStatusReadings`.
      // v1.25.0 `/7`：与 `targetStatusReadings` 一样在 canonical 内入签。
      revokeState,
      root,
      summary,
      replay,
      signature,
    };
  }

  /**
   * 证据包签名段（§11 双签）：HMAC（应用内快验）+ SM2（第三方持公钥独立验签）并存，互不替代。
   * 两者皆未配置 → null（与历史「无签名包」行为一致）。SM2 已配置但 openssl 不可用 / 签名失败 → **抛错**，
   * 绝不产出「看起来已签名」的包（执行包 §6.4「缺库不静默」）。
   */
  private _buildSignature(canonical: string, hmacKey: string): EvidenceSignature | null {
    const sm2 = buildSm2Block(canonical, sm2ConfigFromEnv());
    const hmac = hmacKey ? createHmac('sha256', hmacKey).update(canonical).digest('hex') : null;
    if (!hmac && !sm2) return null;
    return { hmac, ...(sm2 ? { sm2 } : {}) };
  }

  /**
   * ① 证据根：resultType → 该业务对象在 operation_audit 里的 path 子串（取自资源注册表
   * `resource-routes.ts` 的单一表；未知类型不反查）。除 REST 资源路径外还须含**补偿锚**
   * `/ai/tool-effects/compensate`——级联补偿行（docs/cascade-compensation.spec.md §6）的
   * targetId 记的是根业务 id，不在此列则证据包会漏掉「这条业务动作被补偿过」这一事实。
   *
   * 这张表此前是本映射的**第四份手抄**（注释自称「对齐 business-history REST_RESOURCE_PATHS」），
   * 而它与那份已经漂移 —— 它有 `pm_project` 而那份没有。现与 operation-audit / business-event /
   * business-history 四处同源。
   */
  /**
   * v1.25.0 `/7`: the live soft-delete signal of the packaged effect's target. Read through the same
   * revoker the list face uses, so the two cannot answer differently. `null` = could not be read
   * (no revoker in this assembly, or the read failed) — never a fabricated `false`.
   *
   * v1.25.0 `/7`：被打包副作用的目标当下软删信号。读的是列表读面所用的同一个撤销器，故两者不会
   * 各答一套。`null` = 读不出（本装配没有撤销器，或读取失败）—— 绝不编 `false`。
   */
  private async _targetSoftDeleted(resultType: string, resultId: number): Promise<boolean | null> {
    if (!this.revoker) return null;
    // `describeTarget` returns a synthetic placeholder for types this revoker cannot handle
    // (external B-path) — that is «no local soft-delete semantics», not «target is alive».
    // `describeTarget` 对无法处理的类型（外部 B 路径）返回合成占位 —— 那是「没有本地软删语义」，
    // 不是「目标还活着」。
    if (!this.revoker.canHandle(resultType)) return null;
    try {
      const target = await this.revoker.describeTarget(resultType, resultId);
      if (!target) return null;
      return target.deletedAt != null;
    } catch {
      return null;
    }
  }

  private _evidenceRootRestPaths(resultType: string): string[] | null {
    const rest = pathsForResultType(resultType);
    return rest.length ? [...rest, '/ai/tool-effects/compensate'] : null;
  }

  /**
   * AI-21 成本看板：按 用户×模型×意图 聚合 tokens（复用 ai_audit_logs）。
   * 不含 error 日志；token 计费近似（prompt 单价低于 completion，此处给出原始量）。
   */
  /** §internal.16 A-4 审计解释器：单行审计 + 同对话上下文 → 业务摘要 + 证据统计（demo 可用，无 LLM 依赖） */
  async getInterpretation(id: number, reader?: AuditReaderContext): Promise<{
    row: AiAuditLog;
    summary: AuditInterpretation;
    conversation: Array<{
      id: number; action: string; detail?: string | null; businessEvent?: string | null;
      evidence?: string | null; isError: boolean; errorMessage?: string | null; createdAt: Date;
    }>;
    /**
     * P0-20 — the single-event explanation's one status, derived once (see `audit-explanation-state`).
     * It is computed here rather than in the view so that two views cannot disagree about the same
     * event, and so the derivation is testable without a browser.
     *
     * P0-20 —— 单事件解释面**那一个**状态，在此算一次（见 `audit-explanation-state`）。在这里算而不是
     * 在视图里算，一是两个视图**不能对同一件事各说各的**，二是这条推导**不必开着浏览器**就能测。
     */
    state: ExplanationState;
    /** The side effect this action produced, when it produced one. */
    effect: {
      id: number;
      toolName: string;
      resultType: string;
      resultId: number;
      revokeClass: string | null;
      revokeStatus: RevokeStatus | null;
      revokeWindow: string | null;
      before: string | null;
      after: string | null;
    } | null;
    /** The operation-audit rows the effect's target produced — the business leg of the same action. */
    operationAudit: EvidenceChainRow[];
    /**
     * Who approved it, when the action went through a confirmation. `approverName` is the name
     * snapshot carried by the approver's own decision row in this same conversation; a record
     * written before that row existed has no name here, and the reader keeps the id.
     *
     * 走过确认时**谁批准**。`approverName` 取**同一会话内**批准人自己那条裁决行携带的姓名快照；
     * 该行存在之前写下的记录这里没有名字，读者仍用 id。
     */
    approval: {
      token: string;
      toolName: string;
      riskLevel: string;
      kind: string | null;
      status: string;
      approverId: string | null;
      approverName: string | null;
      decidedAt: Date | null;
      expiresAt: Date | null;
    } | null;
  }> {
    const row = await this._findRowInReaderScope(id, reader);
    // A row with no conversation has no conversation to return. An empty `where` means "every row",
    // and this array is handed back as `conversation` after the scope was checked on the anchor row
    // only — so the empty predicate would hand the reader the whole audit table.
    // 无会话的行没有「会话」可返回。空 `where` 等于「全部行」，而这段数组会在只对锚点行判过范围后
    // 原样作为 `conversation` 返回 —— 空谓词于是把整张审计表交给了读者。
    const convRows = row.conversationId
      ? await this.logRepo.find({
          where: { conversationId: row.conversationId },
          select: {
            id: true, userId: true, username: true, action: true, detail: true,
            businessEvent: true, evidence: true, isError: true, errorMessage: true, createdAt: true,
            // D-3：带出授权快照 → summary.decisionNote（凭什么允许 / 为何拒绝）
            authorization: true,
            // C-3：叙述层与身份链按这两列读（结局码 + 工具名），不再从 `detail` 反推
            outcome: true, tool: true,
          },
          order: { createdAt: 'ASC' },
        })
      : [];
    const summary = summarizeAudit(row, convRows as unknown as AuditInterpretationRow[]);

    // The claim is the only precise bridge between an audit row and what it caused: it records both
    // `auditRowId` (this row) and `effectId` (what landed), and its `authorizationRef` is the
    // confirmation's token. Every step below degrades to null rather than guessing — an action that
    // produced no effect, or went through no confirmation, is a real answer and not a gap.
    //
    // ── P0-20：把四点接到**这一行**上 ─────────────────────────────────────────
    //
    // 占位行是审计行与「它引起了什么」之间**唯一精确**的桥：它同时记着 `auditRowId`（这一行）与
    // `effectId`（落下去的是什么），而它的 `authorizationRef` 就是确认的 token。下面每一步都**降级为
    // null 而不去猜** —— 一次动作没有产生副作用、或没走过确认，都是**真答案**，不是缺口。
    const claim = this.claimsRepo
      ? await this.claimsRepo.findOne({ where: { auditRowId: id }, order: { id: 'ASC' } })
      : null;

    const effectRow = claim?.effectId
      ? ((await this.effectsRepo.findOne({ where: { id: claim.effectId } })) ?? null)
      : null;
    const window = effectRow
      ? revokeWindow(effectRow.revokeStatus, effectRow.revokeAcknowledgedAt)
      : null;

    const confirmationRow = claim?.authorizationRef
      ? ((await this.confirmationsRepo?.findOne({ where: { token: claim.authorizationRef } })) ?? null)
      : null;

    // The name behind `approverId`, taken from the approver's own decision row in this same
    // conversation — the row `R4ApprovalService.decideApproval` writes with their username
    // snapshot. Never guessed from a tool name plus a timestamp: a record written before that row
    // existed has no such row, so the name is `null` and the read falls back to the id.
    //
    // `approverId` 背后的姓名，取自**同一会话**中批准人自己那条裁决行 —— 即
    // `R4ApprovalService.decideApproval` 带着其用户名快照写下的那一行。不按工具名加时间猜：
    // 该行存在之前写下的记录没有这一行，姓名即 `null`，读面回落到 id。
    const approverName = confirmationRow?.approverId
      ? (convRows.find(
          (r) =>
            r.action === 'tool_confirmation' &&
            r.userId === confirmationRow.approverId &&
            !!r.username,
        )?.username ?? null)
      : null;

    let operationAudit: EvidenceChainRow[] = [];
    const opPaths = effectRow ? this._evidenceRootRestPaths(effectRow.resultType) : null;
    if (effectRow && this.operationAudit && opPaths) {
      operationAudit = await this.operationAudit.chainRowsByTarget(
        String(effectRow.resultId),
        opPaths,
      );
    }

    return {
      row,
      summary,
      conversation: convRows,
      state:
        settleRowState(row) ??
        releaseRowState(row) ??
        explainState({
          outcome: row.outcome,
          isError: row.isError,
          confirmationStatus: confirmationRow?.status ?? null,
          revokeStatus: effectRow?.revokeStatus ?? null,
          revokeWindow: window,
        }),
      effect: effectRow
        ? {
            id: effectRow.id,
            toolName: effectRow.toolName,
            resultType: effectRow.resultType,
            resultId: effectRow.resultId,
            revokeClass: effectRow.revokeClass ?? null,
            revokeStatus: effectRow.revokeStatus ?? null,
            revokeWindow: window,
            // Handed back as the stored **string**, not a parsed object: the view's `FieldDiff` takes
            // JSON strings, and widening a shared component to accept objects would be a larger change
            // than the problem. The snapshots are stored as strings already.
            // 原样回**字符串**（不是解析后的对象）：视图那侧的 `FieldDiff` 契约就是 JSON 串，
            // 为它把共享组件改成收对象是更大的动作；快照本来就以串存着，直接给。
            before: effectRow.beforeSnapshot ?? null,
            after: effectRow.afterSnapshot ?? null,
          }
        : null,
      operationAudit,
      approval: confirmationRow
        ? {
            token: confirmationRow.token,
            toolName: confirmationRow.toolName,
            riskLevel: confirmationRow.riskLevel,
            kind: confirmationRow.kind ?? null,
            status: confirmationRow.status,
            approverId: confirmationRow.approverId ?? null,
            approverName,
            decidedAt: confirmationRow.decidedAt ?? null,
            expiresAt: confirmationRow.expiresAt ?? null,
          }
        : null,
    };
  }

  /** §internal.16 A-5 跨系统身份链：审计行 → Human→Intent→Agent→Tool→Action + 授权依据（拒绝 checks / 放行 explain）+ 同会话工具序列 */
  async getChain(id: number, reader?: AuditReaderContext): Promise<{
    row: { id: number; userId: string; username?: string | null; action: string; createdAt: Date };
    human: { userId: string; username: string | null };
    intent: string | null;
    agent: { agentId: string | null; agentName: string | null; trustLevel: string | null; callerAgentId: string | null };
    tool: { toolName: string | null };
    action: { businessEvent: string | null; evidence: string | null };
    source: string | null;
    authorization: { denied: Array<{ name: string; ok: boolean; note?: string }> | null; allowed: Record<string, unknown> | null };
    chain: Array<{ id: number; action: string; toolName: string | null; businessEvent?: string | null; agentId?: string | null; createdAt: Date }>;
  }> {
    const row = await this._findRowInReaderScope(id, reader);
    const convRows = row.conversationId
      ? await this.logRepo.find({ where: { conversationId: row.conversationId }, order: { createdAt: 'ASC' }, take: 50 })
      : [];
    const identity = await this._identityChainFromRow(row);
    return {
      row: { id: row.id, userId: row.userId, username: row.username ?? null, action: row.action, createdAt: row.createdAt },
      ...identity,
      chain: convRows.map((r) => ({
        id: r.id,
        action: r.action,
        toolName: r.tool ?? null,
        businessEvent: r.businessEvent ?? null,
        agentId: r.agentId ?? null,
        createdAt: r.createdAt,
      })),
    };
  }

  /**
   * Fetch a row only if it is inside the caller's audit scope. Out of scope is reported as **404**,
   * the same answer as "no such row": the gate already passed, and telling a reader that another
   * organisation's row exists is itself a disclosure.
   *
   * The scope is the same one the list uses (`resolveAuditReaderScope`), so the by-id and list paths
   * cannot disagree. A missing org service resolves to `own`, never to "see all".
   *
   * 只在调用者的审计范围内取行。范围外报 **404**，与「没有这一行」同一个答案：闸已经过了，而告诉
   * 读者「另一个组织有这一行」本身就是一次披露。
   *
   * 范围就是列表用的那一个（`resolveAuditReaderScope`），故按 id 与列表两条路径不会各说各的。
   * 组织服务缺席时解析为本人行，绝不是「看全部」。
   */
  private async _findRowInReaderScope(id: number, reader?: AuditReaderContext): Promise<AiAuditLog> {
    const row = await this.logRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('审计记录不存在');
    const scope = await resolveAuditReaderScope(reader, this.orgService);
    if (!scope) return row;
    if (scope.kind === 'own') {
      if (row.userId === String(scope.userId)) return row;
      throw new NotFoundException('审计记录不存在');
    }
    // Non-numeric actor ids (system / bridge rows) belong to no account, hence to no organisation.
    // Ask "is this actor a member of the reader's organisation" — any membership — because that is
    // the predicate the list uses. `getUserOrgContext` answers a different question (earliest
    // membership) and would 404 rows the list shows for a multi-organisation actor.
    // 非数字的行动者 id（系统 / 桥接行）不属于任何账号，因而也不属于任何组织。
    // 这里问的是「该行动者是不是读者组织的一员」——任一成员关系——因为列表用的就是这个谓词。
    // `getUserOrgContext` 回答的是另一个问题（最早加入的组织），对多组织行动者会把列表可见的行判成 404。
    const rowUserId = Number(row.userId);
    const member =
      this.orgService && Number.isFinite(rowUserId)
        ? await this.orgService.isMemberOfOrg(rowUserId, scope.orgId)
        : false;
    if (member) return row;
    throw new NotFoundException('审计记录不存在');
  }

  /** §internal.16 A-6 合规：从行构建身份链（Human→Agent→Tool→Action + 授权依据）；agentCache 供批量复用去重 */
  private async _identityChainFromRow(
    row: AiAuditLog,
    agentCache?: Map<string, { name: string; trustLevel: string; purpose?: string | null } | null>,
  ): Promise<{
    human: { userId: string; username: string | null };
    intent: string | null;
    agent: { agentId: string | null; agentName: string | null; trustLevel: string | null; callerAgentId: string | null };
    tool: { toolName: string | null };
    action: { businessEvent: string | null; evidence: string | null };
    source: string | null;
    authorization: { denied: Array<{ name: string; ok: boolean; note?: string }> | null; allowed: Record<string, unknown> | null };
  }> {
    const toolName = row.tool ?? null;
    // agentCache 可能缓存 null（未知 agent）——用 has() 区分「缓存 miss」与「已缓存 null」，避免每样本重复查库
    const agent = row.agentId
      ? agentCache?.has(row.agentId)
        ? (agentCache.get(row.agentId) ?? null)
        : ((await this.agentService?.findByAgentId(row.agentId)) ?? null)
      : null;
    if (row.agentId && agentCache && !agentCache.has(row.agentId)) agentCache.set(row.agentId, agent ?? null);
    const denied = parseChecks(row.authorization);
    let allowed: Record<string, unknown> | null = null;
    if (!denied) {
      // §internal.16 A-5 事件时点放行快照优先（写入侧已存 allowed:true 对象）——证据包「为什么允许」是事发时真实评估；
      // 历史数据无快照 → 降级为当前策略重算（向后兼容）
      const snap = parseAllowedSnapshot(row.authorization);
      if (snap) {
        // §internal.17 ③ Policy Evidence：快照带策略版本（policy.revision）时，allowed 投影携带（evidence/合规「哪一版规则允许」）；
        // 历史行无版本 → 不注入键（向后兼容，消费端可选）
        allowed = snap.policy
          ? { checks: snap.checks, riskLevel: snap.riskLevel, policy: snap.policy }
          : { checks: snap.checks, riskLevel: snap.riskLevel };
      } else if (toolName) {
        try {
          allowed = (await this.authorizationExplainer?.explainAuthorization(toolName, row.userId)) ?? null;
        } catch {
          allowed = null;
        }
      }
    }
    return {
      human: { userId: row.userId, username: row.username ?? null },
      intent: row.businessIntent ?? null,
      agent: {
        agentId: row.agentId ?? null,
        agentName: agent?.name ?? null,
        trustLevel: agent?.trustLevel ?? null,
        callerAgentId: row.callerAgentId ?? null,
      },
      tool: { toolName },
      action: { businessEvent: row.businessEvent ?? null, evidence: row.evidence ?? null },
      source: row.source ?? null,
      authorization: { denied, allowed },
    };
  }
}

/** §internal.16 A-5：authorization 列 checks[] JSON 安全解析（非法/非数组降级 null） */
function parseChecks(raw?: string | null): Array<{ name: string; ok: boolean; note?: string }> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Array<{ name: string; ok: boolean; note?: string }>) : null;
  } catch {
    return null;
  }
}

/** §internal.16 A-5 放行授权快照解析：对象含 allowed:true（事件时点 checks/riskLevel/policy.revision）；拒绝数组/非放行/非法 → null */
function parseAllowedSnapshot(
  raw?: string | null,
): { checks: unknown; riskLevel?: string; policy?: { revision: string; updatedAt?: string | null } } | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const o = parsed as {
        allowed?: boolean;
        checks?: unknown;
        riskLevel?: string;
        policy?: { revision?: string; updatedAt?: string | null } | null;
      };
      return o.allowed === true
        ? {
            checks: o.checks,
            riskLevel: o.riskLevel,
            ...(o.policy?.revision
              ? { policy: { revision: o.policy.revision, updatedAt: o.policy.updatedAt ?? null } }
              : {}),
          }
        : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** E-1：副作用快照 JSON 安全解析（非法/非对象降级 null） */
function parseSnapshot(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
