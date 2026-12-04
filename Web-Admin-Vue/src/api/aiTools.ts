// SPDX-License-Identifier: Apache-2.0

import { api, governanceApi } from './client'
import type { AdminAiTool, AiAgent, AiApprovalRequest, GovernanceActionResponse, ToolEffectsResponse, InFlightClaimsResponse, BusinessHistoryResponse, ClaimLookupsResponse, ClaimOwnershipMutationResult, ReconcileClaimResponse, ReleaseClaimResult, ReleaseClaimView } from '@/types/admin'

/**
 * D2-5c：治理数据端点走独立治理台（governanceApi，VITE_GOVERNANCE_URL 配置时指向治理台；
 * 未配置回落主应用）。依赖业务数据/执行链的端点（工具清单、治理视图、approve 决策）留主应用——
 * D2-4 approve 回调完成后 decideApproval 再切治理台。
 */
export const aiToolsApi = {
  /** 工具清单（主应用：工具注册在业务运行时） */
  tools(): Promise<AdminAiTool[]> {
    return api.get<AdminAiTool[]>('/ai/tools')
  },
  /**
   * AW-16：某时刻哪些调用在途（主应用 —— 占位行写在业务库，治理库没有这些行）。
   * 只读；返回工具名与 `args_hash`，**不回显参数明文**。
   *
   * AW-16: which calls are in flight (main app — claims are written to the business database, the
   * governance database holds none of them). Read-only; tool name and `args_hash`, never arguments.
   */
  inFlightClaims(
    params: {
      userId?: string
      toolName?: string
      stale?: boolean
      /** AW-16 F-64：治理处置过滤（默认在途 + 待裁；已释放需显式查询） */
      decisionState?: 'in_flight' | 'open' | 'awaiting_decision' | 'closed_unknown' | 'all'
      limit?: number
    } = {},
  ): Promise<InFlightClaimsResponse> {
    return api.get<InFlightClaimsResponse>('/ai/tool-effects/claims', {
      ...(params.userId ? { userId: params.userId } : {}),
      ...(params.toolName ? { toolName: params.toolName } : {}),
      ...(params.stale ? { stale: 'true' } : {}),
      ...(params.decisionState ? { decisionState: params.decisionState } : {}),
      limit: params.limit ?? 100,
    })
  },
  /**
   * AW-16 F-63: release a stuck write hold (admin; a note is required). The server keeps the
   * conclusion unknown and the key occupied, so the same call is not silently retried. Refusals come
   * back by `outcome` and should be shown as such, not flattened into "failed".
   *
   * R-4: `view` is required — the reading frozen when the screen opened (disposition + newest lookup
   * id). If the ledger moved since, the server refuses with `stale_view` and records the refusal as an
   * audit row.
   *
   * AW-16 F-63：释放滞留的写占位（管理员；须附说明）。服务端保持结论未知、键仍占住，
   * 因而同一次调用不会被静默重试。拒绝按 `outcome` 分报（not_stale / not_claimable / not_found /
   * already_closed / **stale_view**），调用方据此提示，不要压成一句「失败」。
   *
   * R-4：`view` 必填 —— 屏幕打开时冻结的读数（处置 + 最近一次读数 id）。账本此后若变动，服务端以
   * `stale_view` 拒绝，并把拒绝本身记成一条审计行。
   */
  releaseClaim(
    id: number,
    body: { note: string; evidenceRef?: string; view: ReleaseClaimView },
  ): Promise<ReleaseClaimResult> {
    return api.post<ReleaseClaimResult>(`/ai/tool-effects/claims/${id}/release`, body)
  },
  /**
   * AW-17：对一条卡住的外部写做**一次性**只读目标状态查询 —— 不重发写、不重试。
   * 拒绝按种类返回（`not_stale` / `not_claimable` / `not_found`）；没有答案时 `unresolved` +
   * `conclusion: 'unknown'`，调用方据此给警示而不是成功。
   */
  reconcileClaim(id: number): Promise<ReconcileClaimResponse> {
    return api.post<ReconcileClaimResponse>(`/ai/tool-effects/claims/${id}/reconcile`)
  },
  /**
   * AW-17：某条占位的目标状态查询历史（最近的在前）。只读；行里没有参数明文。
   * 范围外与不存在都回 404 —— 前者不确认「这一行存在」。
   */
  claimLookups(id: number): Promise<ClaimLookupsResponse> {
    return api.get<ClaimLookupsResponse>(`/ai/tool-effects/claims/${id}/lookups`)
  },
  /**
   * R-14: take the relation up — record who is accountable for investigating it. It moves **nothing
   * else**: the relation stays unresolved and the key stays occupied, so the same call is still
   * refused. What it grants is investigation, not a redo. Refusals are by kind (`not_found` /
   * `not_claimable` / `already_held`); `already_held` names the current holder rather than
   * overwriting it.
   *
   * R-14：接过关系 —— 记下谁负责调查它。它**别的都不动**：关系仍未结、键仍被占，故同一次调用仍被
   * 拒。它授予的是调查权，不是重做权。拒绝按种类报（`not_found` / `not_claimable` /
   * `already_held`）；`already_held` 点名现任持有者，而不是覆盖。
   */
  takeUpClaimOwnership(id: number, note?: string): Promise<ClaimOwnershipMutationResult> {
    return api.post<ClaimOwnershipMutationResult>(
      `/ai/tool-effects/claims/${id}/ownership`,
      note ? { note } : {},
    )
  },
  /**
   * R-14: step out of the relation — the record then says nobody holds it. The relation stays
   * unresolved and the key stays occupied, so vacating ownership changes no restriction. Refusals:
   * `not_found` / `not_held`.
   *
   * R-14：退出这个关系 —— 记录从此写明无人持有。关系仍未结、键仍被占，故腾出归属不改任何限制。
   * 拒绝：`not_found` / `not_held`。
   */
  putDownClaimOwnership(id: number): Promise<ClaimOwnershipMutationResult> {
    return api.delete<ClaimOwnershipMutationResult>(`/ai/tool-effects/claims/${id}/ownership`)
  },
  /** 副作用列表（治理台） */
  effects(userId?: number, page = 1, limit = 20): Promise<ToolEffectsResponse> {
    return governanceApi.get<ToolEffectsResponse>('/ai/tool-effects', {
      ...(userId != null ? { userId } : {}),
      page,
      limit,
    })
  },
  /** 撤销副作用（治理台 → 回调业务系统软删） */
  revokeEffect(id: number): Promise<{ revoked: boolean; effectId: number }> {
    return governanceApi.delete<{ revoked: boolean; effectId: number }>(`/ai/tool-effects/${id}`)
  },
  /**
   * REV-11：认领一条滞留的 `compensating` 副作用 —— 记下**谁**接手了。
   * 条件更新：只在仍 `compensating` + 已过陈旧阈值 + 无人认领时成立；拒绝按 `not_stale` /
   * `already_claimed` / `not_found` 分报（调用方据此提示，别把它们压成一句「失败」）。
   */
  claimEffect(id: number): Promise<{ outcome: 'claimed' | 'not_stale' | 'already_claimed' | 'not_found'; claimedBy?: string | null; claimedAt?: string | null }> {
    return governanceApi.post(`/ai/tool-effects/${id}/claim`)
  },
  /**
   * ARC-6：确认补偿组的「声明与持有不一致」争议 —— 解除「未了结」，**证据原样保留**。
   * 行无争议 409、行不存在 404；幂等（再确认返回原确认时刻）。
   */
  acknowledgeDispute(id: number): Promise<{ acknowledgedAt?: string; acknowledgedBy?: string }> {
    return governanceApi.post(`/ai/tool-effects/${id}/acknowledge-dispute`)
  },
  /** D1/B4 治理视图：业务动作 → AI 副作用 + 决策轨迹（主应用：轨迹依赖业务对话表） */
  governanceAction(resultType: string, resultId: number): Promise<GovernanceActionResponse> {
    return api.get(`/ai/governance/action/${resultType}/${resultId}`)
  },
  /** ① 证据根（§internal.17 ①）：导出 keelbase-audit-evidence/6 单文件证据包（供 verify-evidence.mjs 离线验） */
  evidenceRoot(resultType: string, resultId: number): Promise<Record<string, unknown>> {
    return api.get(`/ai/governance/evidence-root/${resultType}/${resultId}`)
  },
  /** §internal.16 A-2 业务实体行为史：按实体聚合跨来源行为史 */
  entityHistory(resultType: string, resultId: number): Promise<BusinessHistoryResponse> {
    return api.get(`/ai/governance/entity/${resultType}/${resultId}`)
  },
  /** D5 Agent Registry：已注册 Agent 清单（治理台） */
  agents(): Promise<AiAgent[]> {
    return governanceApi.get('/ai/agents')
  },
  /** D2-1d 治理策略（治理台自有表，JSON 字符串接口保持调用方不变）。 */
  async policy(): Promise<string | undefined> {
    const p = await governanceApi.get<{ tools: Record<string, unknown>; audit: { granularity: string } }>('/ai/governance/policy')
    return JSON.stringify(p)
  },
  /** D2-1d 保存治理策略（治理台 PUT，实时生效）。 */
  savePolicy(value: string): Promise<unknown> {
    return governanceApi.put('/ai/governance/policy', JSON.parse(value))
  },
  /** §internal.15 策略模板库：三档预设（金融/政务/通用，治理台） */
  policyPresets(): Promise<Array<{ id: string; labelKey: string; descriptionKey: string }>> {
    return governanceApi.get('/ai/governance/policy/presets')
  },
  /** §internal.15 策略模板库：一键应用预设（治理台，实时生效） */
  applyPolicyPreset(presetId: string): Promise<unknown> {
    return governanceApi.post('/ai/governance/policy/apply-preset', { presetId })
  },
  /** P-③（§internal.17 ①）策略历史列表（admin） */
  policyHistory(limit = 50): Promise<Array<{ id: number; revision: string; appliedAt: string }>> {
    return governanceApi.get('/ai/governance/policy/history', { limit })
  },
  /** P-③（§internal.17 ①）单版本策略快照（admin，供「当时哪版规则」查看） */
  policyHistoryRevision(revision: string): Promise<{ revision: string; policy: unknown; appliedAt: string | null }> {
    return governanceApi.get(`/ai/governance/policy/history/${encodeURIComponent(revision)}`)
  },
  /** R4 双人审批：待审批列表（治理台） */
  approvals(): Promise<AiApprovalRequest[]> {
    return governanceApi.get('/ai/confirmations/pending')
  },
  /** R4 双人审批：已审批历史（治理台） */
  decidedApprovals(): Promise<AiApprovalRequest[]> {
    return governanceApi.get('/ai/confirmations/decided')
  },
  /** R4 双人审批：approver 决策（主应用：approve → 以 operator 维度执行工具，D2-4 回调后切治理台） */
  decideApproval(token: string, decision: 'approve' | 'decline'): Promise<{ ok: boolean; success?: boolean; resultId?: unknown; message?: string }> {
    return api.post(`/ai/confirmations/${token}/approve-by`, { decision })
  },
  /**
   * P2：重试一条「已批准但未成功执行」的确认。
   * 服务端在租约内（可能仍在执行）或状态不允许时返回 409，调用方据此提示而不是当作失败。
   */
  retryApprovalExecution(token: string): Promise<{ ok: boolean; success?: boolean; resultId?: unknown; message?: string }> {
    return api.post(`/ai/confirmations/${encodeURIComponent(token)}/retry-execution`)
  },
}
