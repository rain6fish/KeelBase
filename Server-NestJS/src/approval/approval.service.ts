// SPDX-License-Identifier: Apache-2.0

import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { subject } from '@casl/ability';
import { ApprovalDecision, ApprovalRequest, ApprovalRiskLevel } from './approval-request.entity';
import { ApprovalPolicy } from './approval-policy.entity';
import { User } from '../common/entities/user.entity';
import { CreateRequestDto, CreatePolicyDto } from './dto/approval.dto';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import { OrgService } from '../org/org.service';
import { DataScopeService } from '../authz/data-scope.service';
import { resolveScopeDescriptor } from '../common/scope/scope-resolution';
import { buildScopeWhere, rowInScope } from '../common/scope/scope-where';
import { paginated } from '../common/dto/paginated';

/**
 * 0-C: this is a **single-person limit check** (the requester submits and confirms). Organizational
 * multi-level approval lives in R4 (`src/ai/approvals/`) and FLOW (`src/flows/`).
 *
 * AI Approval 旗舰应用：审批请求 + 审批政策 服务。
 * AI 预审（reviewRequest）按政策金额阈值分级：低风险自动通过 / 高风险转人工复核。
 * 所有权 = requesterId（请求） / userId（政策）。
 *
 * 0-C：这是**单人额度校验**（本人提交、本人确认），不是组织多级审批。真正的双人审批在 R4
 * （`src/ai/approvals/`）与 FLOW（`src/flows/`）。路由/表名不改，避免破坏既有客户端与数据。
 */
@Injectable()
export class ApprovalService {
  constructor(
    @InjectRepository(ApprovalRequest)
    private readonly requests: Repository<ApprovalRequest>,
    @InjectRepository(ApprovalPolicy)
    private readonly policies: Repository<ApprovalPolicy>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly org: OrgService,
    @Optional() private readonly dataScope?: DataScopeService,
  ) {}

  /**
   * The caller's data scope for approval requests: role configuration when present, owner-only
   * default otherwise. Reads follow it; the decision path does not (see `decideRequest`).
   *
   * 调用方在审批请求上的数据范围：有角色配置用它，否则仅本人。读跟随它；裁决路径不跟随
   * （见 `decideRequest`）。
   */
  private async _scopeFor(userId: number) {
    return resolveScopeDescriptor(userId, 'ApprovalRequest', this.org, this.dataScope);
  }

  // ── Request ───────────────────────────────────────────────

  async createRequest(dto: CreateRequestDto, userId: number): Promise<ApprovalRequest> {
    // 权限-2：写入时盖章 org/dept（供部门/组织数据范围过滤；null = 仅 owner 可见）
    const ctx = await this.org.getUserOrgContext(userId);
    return this.requests.save(
      this.requests.create({
        ...dto,
        requesterId: userId,
        status: 'pending',
        orgId: ctx?.orgId ?? null,
        deptId: ctx?.deptId ?? null,
      }),
    );
  }

  async listRequests(
    userId: number,
    filter: { status?: string; page?: number; limit?: number } = {},
  ): Promise<{ items: ApprovalRequest[]; total: number }> {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 20));
    // Scope arms are the base of the filter, not a substitute for it.
    // 范围分支是过滤条件的基座，不是它的替代。
    const arms = buildScopeWhere<Record<string, unknown>>(await this._scopeFor(userId), 'ApprovalRequest') ?? [{}];
    let where: Array<Record<string, unknown>> = arms.map((arm) => ({ ...arm }));
    if (filter.status) where = where.map((arm) => ({ ...arm, status: filter.status }));
    const [items, total] = await this.requests.findAndCount({
      where: where as never,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(items, total, page, limit);
  }

  /**
   * Read: the caller's own request (CASL) or one inside their data scope — same predicate as
   * `listRequests`. Deciding it is a separate question (see `decideRequest`).
   *
   * 读：调用方本人的请求（CASL），或落在其数据范围内的请求 —— 与 `listRequests` 同一判据。
   * 能不能裁决是另一回事（见 `decideRequest`）。
   */
  async getRequest(id: number, ability: AppAbility, userId: number): Promise<ApprovalRequest> {
    const entity = await this.requests.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('审批请求不存在');
    if (ability.can('read', subject('ApprovalRequest', entity))) {
      return this._withNames(entity);
    }
    const descriptor = await this._scopeFor(userId);
    if (rowInScope(entity as unknown as Record<string, unknown>, descriptor, 'ApprovalRequest')) {
      return this._withNames(entity);
    }
    throw new ForbiddenException('无权访问此审批请求');
  }

  /** Write: owner or admin only — scope must not grant a delete. */
  /* 写：仅归属人或管理员 —— 数据范围不得授予删除权限。 */
  private async _getRequestForWrite(id: number, ability: AppAbility): Promise<ApprovalRequest> {
    const entity = await this.requests.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('审批请求不存在');
    if (ability.cannot('manage', subject('ApprovalRequest', entity))) {
      throw new ForbiddenException('无权访问此审批请求');
    }
    return entity;
  }

  /** A-7 审批链可视化：联用户表带发起人/审批人用户名（「谁」要具体） */
  private async _withNames(entity: ApprovalRequest): Promise<ApprovalRequest> {
    const [requester, reviewer] = await Promise.all([
      entity.requesterId ? this.users.findOne({ where: { id: entity.requesterId } }) : null,
      entity.reviewerId ? this.users.findOne({ where: { id: entity.reviewerId } }) : null,
    ]);
    return {
      ...entity,
      requesterName: requester?.username ?? null,
      reviewerName: reviewer?.username ?? null,
    } as ApprovalRequest;
  }

  async removeRequest(id: number, ability: AppAbility): Promise<void> {
    const entity = await this._getRequestForWrite(id, ability);
    await this.requests.softDelete(entity.id);
  }

  /**
   * AI 预审（review_approval_request 工具核心）：
   * 匹配 type 的启用政策，amount <= maxAmount → 低风险自动通过；否则转人工复核。
   *
   * Owner-only by 0-C: this module is a single-person limit check, so a widened *read* scope must
   * never let one caller pre-review another's request.
   *
   * 按 0-C 口径仅限归属人：本模块是单人额度校验，读面放宽不得让调用方预审别人的请求。
   */
  async reviewRequest(id: number, userId: number): Promise<ApprovalRequest> {
    const req = await this.requests.findOne({ where: { id, requesterId: userId } });
    if (!req) throw new NotFoundException('审批请求不存在或无权访问');
    if (req.status !== 'pending') throw new BadRequestException('仅待处理的请求可预审');

    // 政策归本人所有（createPolicy/listPolicies 均按 userId）：预审只命中本人政策，防跨用户政策泄漏/误判
    const policy = await this.policies.findOne({ where: { type: req.type, active: true, userId } });
    const threshold = policy?.maxAmount ?? 1000;

    let status: string;
    let riskLevel: ApprovalRiskLevel;
    let recommendation: string;
    if (req.amount <= threshold) {
      status = 'auto_approved';
      riskLevel = 'low';
      recommendation = `符合政策「${policy?.title ?? '默认审批政策'}」：金额 ¥${req.amount} ≤ 阈值 ¥${threshold}，自动通过。`;
    } else {
      status = 'needs_review';
      riskLevel = req.amount > threshold * 3 ? 'high' : 'medium';
      recommendation = `超出政策「${policy?.title ?? '默认审批政策'}」阈值（金额 ¥${req.amount} > ¥${threshold}），转人工复核。`;
    }

    req.status = status;
    req.riskLevel = riskLevel;
    req.aiRecommendation = recommendation;
    req.reviewerId = status === 'auto_approved' ? userId : null;
    req.decidedAt = status === 'auto_approved' ? new Date() : null;
    return this.requests.save(req);
  }

  /**
   * 人工复核决定（仅 needs_review 请求）。
   *
   * Also owner-only (0-C): the same person who submitted confirms; a request visible through the
   * data scope is readable but not decidable by someone else.
   *
   * 同样仅限归属人（0-C）：提交人本人确认；经数据范围可见的请求可由他人读取，但不能由他人裁决。
   */
  async decideRequest(id: number, decision: ApprovalDecision, userId: number): Promise<ApprovalRequest> {
    const req = await this.requests.findOne({ where: { id, requesterId: userId } });
    if (!req) throw new NotFoundException('审批请求不存在或无权访问');
    if (req.status !== 'needs_review') throw new BadRequestException('仅待复核的请求可决定');
    req.status = decision;
    req.reviewerId = userId;
    req.decidedAt = new Date();
    return this.requests.save(req);
  }

  // ── Policy ────────────────────────────────────────────────

  async listPolicies(userId: number): Promise<ApprovalPolicy[]> {
    return this.policies.find({ where: { userId }, order: { type: 'ASC' } });
  }

  async createPolicy(dto: CreatePolicyDto, userId: number): Promise<ApprovalPolicy> {
    return this.policies.save(this.policies.create({ ...dto, userId }));
  }

  async updatePolicy(id: number, dto: Partial<CreatePolicyDto>, userId: number): Promise<ApprovalPolicy> {
    const policy = await this.policies.findOne({ where: { id, userId } });
    if (!policy) throw new NotFoundException('审批政策不存在');
    Object.assign(policy, dto);
    return this.policies.save(policy);
  }

  async removePolicy(id: number, userId: number): Promise<void> {
    const policy = await this.policies.findOne({ where: { id, userId } });
    if (!policy) throw new NotFoundException('审批政策不存在');
    await this.policies.delete(policy.id);
  }
}
