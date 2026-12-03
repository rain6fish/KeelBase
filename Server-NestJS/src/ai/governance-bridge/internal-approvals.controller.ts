// SPDX-License-Identifier: Apache-2.0

import { Controller, Post, Param, Body, UseGuards } from '@nestjs/common';
import { Public } from '../../auth/guards/public.decorator';
import { GovernanceApiGuard } from '../../governance/governance-api.guard';
import { actorContext } from '../../governance-shared/actor-context';
import { R4ApprovalService } from '../approvals/r4-approval.service';

/**
 * R-8 / F-146: the channel a governance-callback execution arrived through. Written into the audit
 * rows' `source` (free text in the frozen row schema, so no migration), it answers «through which
 * door did this reach the ledger» — and nothing else. It is not the operator's id (their action) and
 * not the approver's (their decision): the submitter is this service callback, which has no person.
 *
 * R-8 / F-146：治理台回调执行所经的频道。它写进审计行的 `source`（冻结行 schema 里是自由文本，故
 * 无需迁移），只回答「这行经哪扇门进来的」—— 不是 operator 的 id（那是他的动作）、也不是批准人的
 * id（那是他的裁决）：提交方是这次服务回调，没有人。
 */
export const GOVERNANCE_CALLBACK_SOURCE = 'governance-callback';

/**
 * D2-4 业务系统审批执行回调端点（服务身份）：独立治理台 approve 后回调本系统，
 * 本端点调 R4ApprovalService.decideApproval（approve → 以 operator 维度执行业务工具，幂等 + 副作用登记 + 审计）。
 * 认证：GOVERNANCE_API_KEY（与治理台共享）。
 */
@Controller({ path: 'internal/approvals', version: '1' })
@UseGuards(GovernanceApiGuard)
export class InternalApprovalsController {
  constructor(private readonly r4Approval: R4ApprovalService) {}

  /** 治理台回调：对审批请求执行决策（approve → 执行业务工具 / decline → 拒绝） */
  @Post(':token/execute')
  @Public()
  async execute(
    @Param('token') token: string,
    @Body() dto?: { approverId?: string; decision?: 'approve' | 'decline' },
  ) {
    // R-8 / F-146: every other entry point declares its channel (web / admin / headless / mcp /
    // sandbox); this one did not, so its rows could not say a service submitted the call. Declaring
    // it here does **not** move attribution: `userId` stays the operator (whose action ran), the
    // approver stays on the decision row, and the `agentId` stays absent — the executor is never
    // read off `userId` or `approverId`.
    //
    // R-8 / F-146：其它每个入口都声明自己的频道（web / admin / headless / mcp / sandbox），只有这里
    // 没有，于是它写出的行说不出「是服务提交的」。在这里声明**不**挪动归属：`userId` 仍是 operator
    // （被执行的是他的动作），批准人仍在裁决行，`agentId` 仍留空 —— 执行方绝不从 `userId` 或
    // `approverId` 读出来。
    return actorContext.run({ source: GOVERNANCE_CALLBACK_SOURCE }, () =>
      this.r4Approval.decideApproval(
        token,
        dto?.approverId ?? 'governance',
        dto?.decision ?? 'approve',
      ),
    );
  }
}
