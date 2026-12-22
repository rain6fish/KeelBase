// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { R4ApprovalService } from './r4-approval.service';
import { ToolExecutionService } from '../tools/tool-execution.service';
import { ToolRegistry } from '../tools/tool-registry';
import { ToolGateService } from '../tools/tool-gate.service';
import { ExternalToolRegistry } from '../tools/external-tool-registry';

/**
 * R4 双人审批域单测（阶段 3 第七刀从 `ai.service.spec.ts` 整段搬来，**断言一字未改**；
 * 文末两条为搬迁时新增的护栏，已标注）。
 * 门控用真实 `ToolGateService`、执行用真实 `ToolExecutionService`（与 ai.service.spec 同口径）：
 * mock 掉就丢了被测对象——「批准前工具被禁用 → 批准也不执行」这条断言正是穿过它们成立的。
 */
describe('R4ApprovalService（R4 双人审批域）', () => {
  let r4: R4ApprovalService;
  let mockToolRegistry: jest.Mocked<ToolRegistry>;
  let mockToolGate: ToolGateService;
  let externalTools: ExternalToolRegistry;
  let toolExecution: ToolExecutionService;
  let mockAuditService: { log: jest.Mock };

  const makeService = (
    repo?: unknown,
    users?: unknown,
    audit: { log: jest.Mock } = mockAuditService,
    explainer?: unknown,
    gate?: unknown,
  ): R4ApprovalService =>
    new R4ApprovalService(toolExecution, audit as any, repo as any, users as any, explainer as any, gate as any);

  beforeEach(() => {
    mockToolRegistry = {
      getToolDefinitions: jest.fn().mockReturnValue([]),
      execute: jest.fn(),
      register: jest.fn(),
      getTool: jest.fn(),
      getAllTools: jest.fn(),
      requiresConfirmation: jest.fn().mockReturnValue(false),
      riskLevel: jest.fn().mockReturnValue('R1'),
    } as any;
    externalTools = new ExternalToolRegistry();
    mockToolGate = new ToolGateService(mockToolRegistry as any, externalTools);
    toolExecution = new ToolExecutionService(mockToolRegistry as any, mockToolGate, externalTools);
    mockAuditService = { log: jest.fn().mockResolvedValue(undefined) };
    r4 = makeService();
  });

  describe('审批列表与裁决（管理端审批页）', () => {
    it('KB-5 修复：R4 审批箱排除 kind=run 聚合行（只列单条请求，并保留迁移前 NULL）', async () => {
      const find = jest.fn().mockResolvedValue([]);
      r4 = makeService({ find });

      await r4.listPendingApprovals(50);

      const arg = find.mock.calls[0][0] as { where: Array<Record<string, unknown>> };
      // 两条件 OR：kind='single' 与 kind IS NULL（迁移前旧行）——两者都保留，kind='run' 被排除
      expect(arg.where).toHaveLength(2);
      expect(arg.where[0]).toMatchObject({ status: 'pending', riskLevel: 'R4', kind: 'single' });
      expect(arg.where[1]).toMatchObject({ status: 'pending', riskLevel: 'R4' });
      expect(arg.where[1].kind).toBeDefined(); // IsNull() 操作符（非 'run'）
    });

    it('② 绑定：审批列表项键集 ⊆ governance-confirmation-item 冻结契约（无越界键）', async () => {
      const row = {
        id: 1, token: 't', toolName: 'create_event', args: '{}', operatorId: '5',
        conversationId: null, riskLevel: 'R4', status: 'pending', kind: 'single',
        runItems: null, approverId: null, decidedAt: null, createdAt: new Date(),
        // P2 执行轴三列（租约列是内部并发状态，投影必须把它挡在响应之外）
        executionClaimedAt: null, executedAt: null, executionError: null,
      };
      r4 = makeService(
        { find: jest.fn().mockResolvedValue([row]) },
        { findOne: jest.fn().mockResolvedValue({ username: 'alice' }) },
      );
      const items = await r4.listPendingApprovals(50);
      // 契约已升 v2（P2 加执行轴），绑定断言随之读 v2
      const props = Object.keys(
        (
          JSON.parse(
            readFileSync(resolve(__dirname, '../../../specs/protocol/schemas/v2/governance-confirmation-item.schema.json'), 'utf8'),
          ) as { properties: Record<string, unknown> }
        ).properties,
      );
      expect(Object.keys(items[0]).filter((k) => !props.includes(k))).toEqual([]);
      // 契约 additionalProperties:false：内部租约列绝不外泄
      expect(Object.keys(items[0])).not.toContain('executionClaimedAt');
    });

    it('③ 已审批历史的投影也带执行态（P2）：失败的行如实报 failed，租约列同样不外泄', async () => {
      const row = {
        id: 2, token: 't2', toolName: 'create_event', args: '{}', operatorId: '5',
        conversationId: null, riskLevel: 'R4', status: 'approved', kind: 'single',
        runItems: null, approverId: '9', decidedAt: new Date(), createdAt: new Date(),
        // 认领已过期（> 租约）且无成功 → failed；有错误记录时 UI 可直接显示原因
        executionClaimedAt: new Date(Date.now() - 10 * 60 * 1000),
        executedAt: null,
        executionError: '目标系统不可达',
      };
      r4 = makeService(
        { find: jest.fn().mockResolvedValue([row]) },
        { findOne: jest.fn().mockResolvedValue({ username: 'alice' }) },
      );

      const items = await r4.listDecidedApprovals(50);

      expect(items[0]).toMatchObject({
        id: 2,
        status: 'approved',
        executionState: 'failed',
        executedAt: null,
        executionError: '目标系统不可达',
        approverName: 'alice',
      });
      expect(Object.keys(items[0])).not.toContain('executionClaimedAt');
    });

    it('R4 approve 时拒绝 self-approve（operator === approver）', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't1',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{}',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo);

      const res = await r4.decideApproval('t1', '1', 'approve');

      expect(res).toEqual({ ok: false, message: 'cannot self-approve' });
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('KB-5：run 聚合行（kind=run）不可经审批入口裁决（越权改状态 + 绕 run 语义）', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 'run-1',
          operatorId: '1',
          status: 'pending',
          kind: 'run',
          toolName: 'run',
          args: '[]',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo);

      const res = await r4.decideApproval('run-1', 'admin', 'approve');

      expect(res.ok).toBe(false);
      expect(res.message).toContain('run confirmation cannot be decided');
      expect(repo.update).not.toHaveBeenCalled(); // 未翻状态
    });

    it('§HS-9 执行前门控：审批请求创建后工具被策略禁用 → 批准也不执行（kill-switch 对在途审批生效）', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't2',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{"title":"x"}',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo);
      // 发起审批后、批准前：治理策略把该工具禁用（策略实时生效）
      (mockToolGate as any).governancePolicy = { isToolEnabled: jest.fn().mockResolvedValue(false) };
      mockToolRegistry.execute.mockClear();

      const res = await r4.decideApproval('t2', 'admin', 'approve');

      // 执行点复查命中禁用 → 工具未真正执行（此前只在发起时断言，批准仍会执行）
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
      expect(res.success).toBe(false);
      (mockToolGate as any).governancePolicy = undefined;
    });

    /**
     * AUTHZ-1：确认 artifact 绑的是**目的地**，不只是工具与参数。
     *
     * 观测面（旧实现不可能产出）：旧实现里确认行没有 audience 这一列，执行点也不做比对，
     * 所以「同一个确认 token，在签发之后目的地被改指」这件事**它照做不误**——本用例在旧实现上是绿的
     * 反面：工具会被调用。修复后同一 token 不再跨目标有效，工具一次都不该被调用。
     */
    it('AUTHZ-1 执行点复查目的地：确认行绑 legacy-erp、工具此刻指向 legacy-crm → 拒且不执行', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't4',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_invoice',
          args: '{"amount":1}',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
          // 签发时记下的目的地（artifact 的 audience 绑定）
          audience: 'legacy-erp',
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo);
      // 签发之后、批准之前：该工具被改指到另一个目标系统（Settings 热重载换代理目标的等价形态）
      mockToolRegistry.getTool.mockReturnValue({ name: 'create_invoice', audience: 'legacy-crm' } as any);
      mockToolRegistry.execute.mockClear();

      const res = await r4.decideApproval('t4', 'admin', 'approve');

      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
      expect(res.success).toBe(false);
      expect(res.message).toContain('destination changed since the confirmation was issued');

      // The refusal is not an execution failure: the executor's own row says `refused` and carries
      // the structured deny reasons. Before this fix it said `failed` with no reasons.
      // 这不是执行失败：执行器自己的行写 `refused` 并带结构化拒绝原因。修复前它写 `failed` 且无原因。
      const row = mockAuditService.log.mock.calls.at(-1)![0] as {
        action: string;
        outcome: string;
        authorization?: string;
      };
      expect(row.action).toBe('tool_call');
      expect(row.outcome).toBe('refused');
      expect(JSON.parse(row.authorization!)).toEqual([
        expect.objectContaining({ name: 'destination_binding', ok: false }),
      ]);
    });

    // 回归：原先 findOne + save 读改写 → 双人同时批准时两人都通过 pending 检查 → 写工具执行两次。
    // 现在条件更新是唯一仲裁点：只有 affected=1 的那一方执行。
    it('并发裁决：条件更新未命中（affected=0）→ already decided，且**不执行**写工具', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't3',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{"title":"x"}',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 0 }),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockClear();

      const res = await r4.decideApproval('t3', 'admin', 'approve');

      expect(res.ok).toBe(false);
      expect(res.message).toBe('already decided');
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    });

    /**
     * The second person's decision is audited as **their** row. The operator's `tool_call` row below
     * it names the operator; before this row existed the approver left no record of their own, and
     * the audit read could only show the numeric id on the confirmation row.
     *
     * 第二人的裁决记为**他们自己**的一行。它下面的 `tool_call` 行记的是 operator；这一行存在之前，
     * 批准人不留下自己的记录，审计读面只能给出确认行上的数字 id。
     */
    it('第二人批准：裁决落 tool_confirmation 审计行（带批准人姓名），执行行注记也点名批准人', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't-audit',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{"title":"x"}',
          conversationId: 'conv-1',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const users = {
        findOne: jest.fn(async (id: number) => ({ username: id === 9 ? 'approver-zhao' : 'operator-li' })),
      };
      r4 = makeService(repo, users);
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 7 } });

      const res = await r4.decideApproval('t-audit', '9', 'approve');

      expect(res.ok).toBe(true);
      const entries = mockAuditService.log.mock.calls.map((c) => c[0] as Record<string, unknown>);
      const decisionRow = entries.find((e) => e.action === 'tool_confirmation');
      expect(decisionRow).toMatchObject({
        userId: '9',
        username: 'approver-zhao',
        conversationId: 'conv-1',
        action: 'tool_confirmation',
        detail: 'create_event({"title":"x"}) → approve',
        outcome: 'approved',
        tool: 'create_event',
        isError: false,
      });
      // The execution row still belongs to the operator, but its note now names the approver.
      const callRow = entries.find((e) => e.action === 'tool_call');
      expect(callRow).toMatchObject({ userId: '1', username: 'operator-li' });
      expect(String(callRow?.errorMessage)).toContain('approver-zhao (#9)');
      // R-8 / F-146: «whose action» and «who approved» are the two facts. Neither row may answer
      // «who executed»: the executor is the service callback that submitted this, and `userId` /
      // `approverId` are not it — so `agentId` (the console's 执行方) stays empty on both, instead
      // of being filled from either person.
      // R-8 / F-146：「谁的动作」与「谁批的」才是这两行的事实。两行都不得回答「谁执行的」：执行方是
      // 提交这次动作的服务回调，`userId` / `approverId` 都不是它 —— 故两行的 `agentId`（控制台里的
      // 执行方）都留空，而不是拿这两个人中的任何一个去填。
      expect(decisionRow?.agentId).toBeUndefined();
      expect(callRow?.agentId).toBeUndefined();
      expect(callRow?.userId).not.toBe('9');
    });

    it('第二人拒绝：同样落审计行（declined），且不执行工具', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't-dec',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{"title":"x"}',
          conversationId: null,
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo, { findOne: jest.fn().mockResolvedValue({ username: 'approver-zhao' }) });

      const res = await r4.decideApproval('t-dec', '9', 'decline');

      expect(res).toEqual({ ok: true, success: false });
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: '9',
          username: 'approver-zhao',
          // R-16: the decision row's trigger and approver are the same person; the executor is unknown.
          // R-16：裁决行的触发者与批准人是同一人；执行方未知。
          triggerUserId: '9',
          approverUserId: '9',
          executorAgentId: 'unknown',
          action: 'tool_confirmation',
          outcome: 'declined',
          tool: 'create_event',
          isError: true,
        }),
      );
    });

    it('仲裁未命中（already decided）⇒ 不写裁决审计行', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't-lost',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{}',
          conversationId: null,
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 0 }),
      };
      r4 = makeService(repo, { findOne: jest.fn().mockResolvedValue({ username: 'approver-zhao' }) });
      mockAuditService.log.mockClear();

      await r4.decideApproval('t-lost', '9', 'approve');

      expect(mockAuditService.log).not.toHaveBeenCalled();
    });
  });

  // ── P2 审批执行轴（执行态 + 重试）：批准 ≠ 执行成功 ──

  describe('P2 执行轴：重试入口与执行认领', () => {
    const approvedRow = (extra: Record<string, unknown> = {}) => ({
      token: 't-exec',
      operatorId: '1',
      status: 'approved',
      toolName: 'create_event',
      args: '{"title":"x"}',
      conversationId: 'c',
      approverId: '9',
      decidedAt: new Date(),
      executionClaimedAt: null,
      executedAt: null,
      executionError: null,
      ...extra,
    });

    it('「已批准但执行失败」的行可重试：认领后真的执行，并落 executedAt', async () => {
      const patches: Array<Record<string, unknown>> = [];
      const repo = {
        findOne: jest.fn().mockResolvedValue(approvedRow({ executionError: 'boom' })),
        update: jest.fn(async (_crit: unknown, patch: Record<string, unknown>) => {
          patches.push(patch);
          return { affected: 1 };
        }),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });
      mockToolRegistry.execute.mockClear();

      const res = await r4.retryExecution('t-exec');

      expect(res.ok).toBe(true);
      expect(res.success).toBe(true);
      expect(mockToolRegistry.execute).toHaveBeenCalledTimes(1);
      expect(patches.some((p) => p.executionClaimedAt instanceof Date)).toBe(true);
      expect(patches.some((p) => p.executedAt instanceof Date)).toBe(true);
      expect(patches.some((p) => p.executionError === null && 'executedAt' in p)).toBe(true);
    });

    it('执行成功后把审计行挂到写占位（AW-11 正向边），并写机器可读参数列', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue(approvedRow()),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const audit = { log: jest.fn().mockResolvedValue({ id: 77 }) };
      const toolEffects = { attachAuditRow: jest.fn().mockResolvedValue(undefined) };
      r4 = new R4ApprovalService(
        toolExecution,
        audit as any,
        repo as any,
        undefined,
        undefined,
        undefined,
        toolEffects as any,
      );
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });

      await r4.retryExecution('t-exec');

      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ toolArgs: '{"title":"x"}' }));
      expect(toolEffects.attachAuditRow).toHaveBeenCalledWith(
        { userId: '1', conversationId: 'c', toolName: 'create_event', argsJson: '{"title":"x"}' },
        77,
      );
    });

    it('执行行的 detail 与参数列都不落凭证原文（5-B）', async () => {
      const repo = {
        findOne: jest
          .fn()
          .mockResolvedValue(approvedRow({ args: '{"title":"x","password":"S3cr3t-Pass-9f2c"}' })),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const audit = { log: jest.fn().mockResolvedValue({ id: 78 }) };
      const toolEffects = { attachAuditRow: jest.fn().mockResolvedValue(undefined) };
      r4 = new R4ApprovalService(
        toolExecution,
        audit as any,
        repo as any,
        undefined,
        undefined,
        undefined,
        toolEffects as any,
      );
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });

      await r4.retryExecution('t-exec');

      const row = audit.log.mock.calls.at(-1)![0] as { detail?: string; toolArgs?: string };
      expect(row.detail ?? '').not.toContain('S3cr3t-Pass-9f2c');
      expect(row.toolArgs ?? '').not.toContain('S3cr3t-Pass-9f2c');
      expect(row.detail ?? '').toContain('[REDACTED]');
    });

    it('已成功的行不可重试（不产生第二次执行）', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue(approvedRow({ executedAt: new Date() })),
        update: jest.fn(),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockClear();

      const res = await r4.retryExecution('t-exec');

      expect(res).toMatchObject({ ok: false, reason: 'not_retryable', message: 'already executed' });
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    });

    it('租约仍新鲜（可能正在执行）时拒绝重试，避免与在途执行撞车', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue(approvedRow({ executionClaimedAt: new Date() })),
        update: jest.fn(),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockClear();

      const res = await r4.retryExecution('t-exec');

      expect(res).toMatchObject({ ok: false, reason: 'not_retryable', message: 'execution in progress' });
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    });

    it('未批准的行不可重试；不存在的 token → not_found', async () => {
      const pending = { ...approvedRow(), status: 'pending' };
      r4 = makeService({ findOne: jest.fn().mockResolvedValue(pending), update: jest.fn() });
      mockToolRegistry.execute.mockClear();
      expect((await r4.retryExecution('t-exec')).reason).toBe('not_retryable');

      r4 = makeService({ findOne: jest.fn().mockResolvedValue(null), update: jest.fn() });
      expect((await r4.retryExecution('nope')).reason).toBe('not_found');
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    });

    it('认领未命中（并发裁决 / 重复执行，affected=0）→ **不执行**工具', async () => {
      const repo = {
        findOne: jest.fn(),
        update: jest.fn().mockResolvedValue({ affected: 0 }),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockClear();

      const result = await r4.executeApprovedTool(approvedRow() as never, 'note');

      expect(result.success).toBe(false);
      expect(result.error).toContain('already in progress or already completed');
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    });

    it('未注入仓储（单测/裁剪装配）时降级：重试明确不可用，执行仍按拆分前行为直跑', async () => {
      r4 = makeService(); // 无 repo
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 8 } });
      mockToolRegistry.execute.mockClear();

      expect(await r4.retryExecution('t')).toMatchObject({ ok: false, reason: 'not_retryable' });

      const result = await r4.executeApprovedTool(approvedRow() as never, 'note');
      expect(result.success).toBe(true);
      expect(mockToolRegistry.execute).toHaveBeenCalledTimes(1);
    });

    it('执行失败：落 executionError 且**不**落 executedAt（该行随后可重试）', async () => {
      const patches: Array<Record<string, unknown>> = [];
      const repo = {
        findOne: jest.fn(),
        update: jest.fn(async (_crit: unknown, patch: Record<string, unknown>) => {
          patches.push(patch);
          return { affected: 1 };
        }),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockResolvedValue({ success: false, error: '目标系统不可达' });
      mockToolRegistry.execute.mockClear();

      const result = await r4.executeApprovedTool(approvedRow() as never, 'note');

      expect(result.success).toBe(false);
      expect(patches.some((p) => p.executionError === '目标系统不可达')).toBe(true);
      expect(patches.some((p) => p.executedAt instanceof Date)).toBe(false);

      // A non-destination failure keeps the old spelling: `failed`, no deny reasons.
      // 非目的地失败保持旧说法：`failed`，不带拒绝原因。
      const row = mockAuditService.log.mock.calls.at(-1)![0] as {
        outcome: string;
        authorization?: string;
      };
      expect(row.outcome).toBe('failed');
      expect(row.authorization).toBeUndefined();
    });
  });

  // ── 以下两条为搬迁时**新增**的护栏（原文件无直接覆盖），非迁移代码 ──

  describe('搬迁时新增的护栏', () => {
    it('createR4ApprovalRequest：落 pending R4 行并返回 token（operator 发起，不阻塞对话）', async () => {
      const create = jest.fn((x: unknown) => x);
      const save = jest.fn().mockResolvedValue({ id: 42 });
      r4 = makeService({ create, save });

      const out = await r4.createR4ApprovalRequest('7', 'create_event', { title: 'x' }, 'conv-1');

      expect(out.id).toBe(42);
      expect(out.token).toEqual(expect.any(String));
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          token: out.token,
          toolName: 'create_event',
          args: '{"title":"x"}',
          operatorId: '7',
          riskLevel: 'R4',
          status: 'pending',
          conversationId: 'conv-1',
        }),
      );
    });

    it('未注入 repo 时降级：创建抛错、列表空、裁决 not supported', async () => {
      r4 = makeService();
      await expect(r4.createR4ApprovalRequest('1', 'create_event', {})).rejects.toThrow(
        'Approvals repository not injected',
      );
      await expect(r4.listPendingApprovals()).resolves.toEqual([]);
      await expect(r4.listDecidedApprovals()).resolves.toEqual([]);
      await expect(r4.decideApproval('t', '2', 'approve')).resolves.toEqual({
        ok: false,
        message: 'not supported',
      });
    });
  });

  /**
   * The P0-19 ② gap (2026-10-28): the R4 executor builds its `tool_call` row by hand, so it has to
   * name the attribution column and the allow basis itself — every neighbouring row has them, only
   * this one does not. These two assertions pin the filled-in shape; both were red before the fix.
   *
   * P0-19 ② 的读数缺口（2026-10-28）：R4 执行器**自己拼**它那条 `tool_call` 行，故它得自己点名
   * 归因列与放行依据 —— 相邻各行都有，只有这一行没有。这两条断言钉住填上之后的形状，
   * 在补齐之前都是红的。
   */
  describe('P0-19 ② 读数缺口：执行行自己拼行，得自己点名两列', () => {
    const executedRow = (extra: Record<string, unknown> = {}) => ({
      token: 't-p019',
      operatorId: '1',
      status: 'approved',
      toolName: 'create_event',
      args: '{"title":"x"}',
      conversationId: 'c',
      approverId: '9',
      decidedAt: new Date(),
      executionClaimedAt: null,
      executedAt: null,
      executionError: null,
      ...extra,
    });

    const reasons = {
      tool: 'create_event',
      riskLevel: 'R3',
      riskStrategy: 'confirmation',
      requiresConfirmation: true,
      checks: [{ name: 'tool_enabled', ok: true }],
    };

    it('「谁做的」：执行行带 operator 的 username 快照（D2-1c）', async () => {
      const users = { findOne: jest.fn().mockResolvedValue({ username: 'alice' }) };
      r4 = makeService(undefined, users);
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });

      await r4.executeApprovedTool(executedRow() as never, 'note');

      expect(users.findOne).toHaveBeenCalledWith(1, true);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: '1',
          username: 'alice',
          // R-16: the execution row names the approver and leaves the executor unknown.
          // R-16：执行行点名批准人，执行方记未知。
          approverUserId: '9',
          executorAgentId: 'unknown',
        }),
      );
    });

    it('「为何允许」：成功执行落放行快照，失败不落（与「仅实际放行且成功才写」同一条规则）', async () => {
      const explainer = { getAuthorizationReasons: jest.fn().mockResolvedValue(reasons) };
      r4 = makeService(undefined, { findOne: jest.fn().mockResolvedValue({ username: 'alice' }) }, mockAuditService, explainer);

      mockToolRegistry.execute.mockResolvedValueOnce({ success: true, data: { id: 6 } });
      await r4.executeApprovedTool(executedRow() as never, 'note');
      const ok = mockAuditService.log.mock.calls.at(-1)![0] as { authorization?: string };
      expect(ok.authorization).toBeDefined();
      expect(JSON.parse(ok.authorization!)).toMatchObject({ allowed: true, tool: 'create_event' });

      mockToolRegistry.execute.mockResolvedValueOnce({ success: false, error: '目标系统不可达' });
      await r4.executeApprovedTool(executedRow({ token: 't-p019-fail' }) as never, 'note');
      const failed = mockAuditService.log.mock.calls.at(-1)![0] as { authorization?: string };
      expect(failed.authorization).toBeUndefined();
    });
  });

  /**
   * R-20 (F-163): the console joins its decision record to the business-side row on this token. Only
   * the two rows this callback writes have it in hand — the decision row and the execution row it
   * releases — so both must store it; a reader no longer has to pair on approver id plus timestamp.
   *
   * R-20（F-163）：治理台用这个 token 把决定记录连到业务侧行。只有这次回调写的两行手上握有它 ——
   * 裁决行与它释放的执行行 —— 两行都要存；读者不再需要按批准人 id 加时间戳配对。
   */
  describe('R-20 确认 token 作为连接键', () => {
    it('裁决行记下 token（治理台侧同一值）', async () => {
      const repo = {
        findOne: jest.fn().mockResolvedValue({
          token: 't-r20-decision',
          operatorId: '1',
          status: 'pending',
          toolName: 'create_event',
          args: '{}',
          conversationId: 'c',
          approverId: null,
          decidedAt: null,
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockClear();

      await r4.decideApproval('t-r20-decision', '9', 'decline');

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'tool_confirmation', confirmationToken: 't-r20-decision' }),
      );
    });

    it('执行行记下 token（业务系统上报的那一行）', async () => {
      const repo = { findOne: jest.fn(), update: jest.fn().mockResolvedValue({ affected: 1 }) };
      r4 = makeService(repo);
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });

      await r4.executeApprovedTool(
        {
          token: 't-r20-exec',
          operatorId: '1',
          status: 'approved',
          toolName: 'create_event',
          args: '{"title":"x"}',
          conversationId: 'c',
          approverId: '9',
          decidedAt: new Date(),
          executionClaimedAt: null,
          executedAt: null,
          executionError: null,
        } as never,
        'note',
      );

      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'tool_call', confirmationToken: 't-r20-exec' }),
      );
    });
  });

  /**
   * 0-B retention wiring: the R4 executor is its own door into tool execution, so it has to hand
   * the retention surface the audit row **it** wrote. A service-level test of the retention module
   * cannot see this junction; removing the `capture` call here must turn this red.
   *
   * 0-B 留存接线：R4 执行器是进入工具执行的另一扇门，它必须把自己写的那条审计行交给留存面。
   * 留存模块的服务层测试看不到这个接点；删掉这里的 `capture` 调用必红。
   */
  describe('0-B retention 接线：执行器交出的 auditRowId 就是它刚写的审计行', () => {
    it('审批执行成功后 capture 收到该行 id 与本调用的字段', async () => {
      const row = {
        token: 't-retention',
        operatorId: '1',
        status: 'approved',
        toolName: 'create_event',
        args: '{"title":"x"}',
        conversationId: 'c',
        approverId: '9',
        decidedAt: new Date(),
        executionClaimedAt: null,
        executedAt: null,
        executionError: null,
      };
      const repo = { findOne: jest.fn(), update: jest.fn().mockResolvedValue({ affected: 1 }) };
      const audit = { log: jest.fn().mockResolvedValue({ id: 909 }) };
      const retention = { capture: jest.fn().mockResolvedValue(undefined) };
      r4 = new R4ApprovalService(
        toolExecution,
        audit as any,
        repo as any,
        undefined,
        undefined,
        undefined,
        undefined,
        retention as any,
      );
      mockToolRegistry.execute.mockResolvedValue({ success: true, data: { id: 5 } });

      await r4.executeApprovedTool(row as never, 'note');

      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'tool_call', userId: '1' }),
      );
      expect(retention.capture).toHaveBeenCalledTimes(1);
      expect(retention.capture).toHaveBeenCalledWith(
        expect.objectContaining({
          auditRowId: 909,
          conversationId: 'c',
          userId: '1',
          toolName: 'create_event',
          result: expect.objectContaining({ success: true }),
        }),
      );
      // No model saw this result on the R4 path — `rendered` is absent, so `model_text` stays null.
      // R4 这条路上没有模型看到结果 —— 不传 `rendered`，故 `model_text` 保持 null。
      expect('rendered' in retention.capture.mock.calls[0][0]).toBe(false);
    });
  });
});
