// SPDX-License-Identifier: Apache-2.0

import {
  Controller,
  Get,
  Query,
  Delete,
  Param,
  ParseIntPipe,
  Post,
  Body,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CheckPolicies } from '../common/casl/check-policies.decorator';
import { Public } from '../auth/guards/public.decorator';
import { GovernanceApprovalService } from './governance-approval.service';
import { GovernancePolicyService } from '../governance-shared/services/governance-policy.service';
import { AiToolEffectsService } from '../governance-shared/services/ai-tool-effects.service';
import { SidecarRegistryService } from './sidecar-registry.service';

/**
 * D2-2 独立治理台：治理端点（读侧）——审批列表 / 策略 / 副作用查询。
 * 复用主应用治理 controller 的路由前缀（/ai/*），独立服务注册本 controller。
 */
/** 探活结果的短 TTL 缓存：本端点是 @Public 且无条件可打，不能每次调用都落到数据库。 */
const HEALTH_PROBE_TTL_MS = 5000;
/** 单次探活的上限：悬住的查询/连接不能把健康检查本身拖成一条被占用的长请求。 */
const HEALTH_PROBE_TIMEOUT_MS = 2000;

@Controller({ path: 'ai', version: '1' })
export class GovernanceController {
  // 最近一次探活结论（含失败——库挂着时不必每次重打，2xx/503 都在缓存窗口内稳定）。
  private healthCache: { at: number; ok: boolean } | null = null;
  // 在途探测：缓存只在完成后写入，否则并发请求会同时穿透去打库（惊群）。共用同一个 Promise。
  private healthInFlight: Promise<boolean> | null = null;

  constructor(
    private readonly approvals: GovernanceApprovalService,
    private readonly governancePolicy: GovernancePolicyService,
    private readonly toolEffects: AiToolEffectsService,
    private readonly sidecars: SidecarRegistryService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * 治理台健康检查（docker 编排用）：真的探治理库，库不可用即 503。
   * 设计取舍：本进程没有治理库就等于什么都做不了，因此这个端点承担 readiness 语义；
   * docker healthcheck（wget --spider 认 2xx）与 sidecar 的 `depends_on: service_healthy`
   * 都只想要「库能用」，故不另立纯 liveness 端点。库不可用时**不**再回 `ok:true`。
   */
  @Get('health')
  @Public()
  async health() {
    const ok = await this.probeGovernanceDb();
    if (!ok) {
      // 中性措辞：不带驱动/连接串/主机等任何底层细节（错误原文可能含 DSN）。
      throw new ServiceUnavailableException('governance database unavailable');
    }
    return { ok: true, service: 'governance', database: 'up' };
  }

  /** 带短 TTL + 在途去重的探活入口：最坏情况把打库频率压到 1 次/5s。 */
  private async probeGovernanceDb(): Promise<boolean> {
    const now = Date.now();
    if (this.healthCache && now - this.healthCache.at < HEALTH_PROBE_TTL_MS) {
      return this.healthCache.ok;
    }
    if (this.healthInFlight) return this.healthInFlight;

    this.healthInFlight = this.queryGovernanceDb()
      .then((ok) => {
        this.healthCache = { at: Date.now(), ok };
        return ok;
      })
      .finally(() => {
        this.healthInFlight = null;
      });
    return this.healthInFlight;
  }

  /** 最小探活：独立 query runner 上跑 SELECT 1；postgres 用驱动级 statement_timeout 兜查询悬停。 */
  private async queryGovernanceDb(): Promise<boolean> {
    const runner = this.dataSource.createQueryRunner();
    const isPostgres = (this.dataSource.options as { type?: string }).type === 'postgres';
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        await runner.connect();
        if (isPostgres) await runner.query(`SET statement_timeout = '2000'`);
        await runner.query('SELECT 1');
      })();
      // 超时先赢时 work 仍在途；它迟到的 reject 必须有人接，否则会变成 unhandledRejection。
      work.catch(() => undefined);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('probe timeout')), HEALTH_PROBE_TIMEOUT_MS);
      });
      await Promise.race([work, timeout]);
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
      // 释放失败不改探活结论（与主应用 HealthController 同口径）
      await runner.release().catch(() => undefined);
    }
  }

  @Get('confirmations/pending')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async listPending(@Query('limit') limit?: string) {
    return this.approvals.listPendingApprovals(Math.min(Number(limit) || 50, 100));
  }

  @Get('confirmations/decided')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async listDecided(@Query('limit') limit?: string) {
    return this.approvals.listDecidedApprovals(Math.min(Number(limit) || 50, 100));
  }

  @Get('governance/policy')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async getPolicy() {
    return this.governancePolicy.getPolicy();
  }

  /** §internal.15 策略模板库：三档预设（金融/政务/通用），治理台读侧 */
  @Get('governance/policy/presets')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async getPolicyPresets() {
    return this.governancePolicy.getPresets();
  }

  /** §internal.15 策略模板库：一键应用预设（写 ai_governance_policy 实时生效） */
  @Post('governance/policy/apply-preset')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async applyPolicyPreset(@Body('presetId') presetId: string) {
    const policy = await this.governancePolicy.applyPreset(presetId);
    // B2：策略变更后向已注册 sidecar 实时推送（秒级生效；失败由 sidecar 60s 轮询兜底）
    void this.sidecars.pushPolicy(policy);
    return policy;
  }

  @Get('tool-effects')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async listEffects(
    @Query('userId') userId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.toolEffects.list({
      userId: userId != null ? Number(userId) : undefined,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
  }

  /** D2-4 approve 回调执行：治理台裁决审批 → 回调业务系统执行端点（approve 后执行业务工具） */
  @Post('confirmations/:token/approve-by')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async approveBy(
    @Param('token') token: string,
    @Body() dto?: { decision?: 'approve' | 'decline' },
  ): Promise<unknown> {
    const target = process.env.GOVERNANCE_TARGET_URL;
    if (!target) throw new BadRequestException('治理台未配置业务系统回调地址（GOVERNANCE_TARGET_URL）');
    const res = await fetch(`${target}/api/v1/internal/approvals/${encodeURIComponent(token)}/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.GOVERNANCE_API_KEY || '',
      },
      body: JSON.stringify({ decision: dto?.decision ?? 'approve', approverId: 'governance' }),
    });
    if (!res.ok) throw new BadRequestException('业务系统审批执行回调失败');
    return await res.json();
  }

  /** D2-4 撤销副作用：优先回调业务系统撤销端点（GOVERNANCE_TARGET_URL）；未配置回退本地 revoker（proxy_call 等） */
  @Delete('tool-effects/:id')
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async revokeEffect(@Param('id', ParseIntPipe) id: number): Promise<unknown> {
    const target = process.env.GOVERNANCE_TARGET_URL;
    if (target) {
      try {
        const res = await fetch(`${target}/api/v1/internal/effects/revoke`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': process.env.GOVERNANCE_API_KEY || '',
          },
          body: JSON.stringify({ effectId: id }),
        });
        if (res.ok) return await res.json();
      } catch {
        // 回调失败回退本地 revoker
      }
    }
    return this.toolEffects.revoke(id);
  }
}
