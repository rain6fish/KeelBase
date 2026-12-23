// SPDX-License-Identifier: Apache-2.0

import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditService } from '../../governance-shared/services/audit.service';
import { AuditStatsService } from '../../governance-shared/services/audit-stats.service';
import { AuditQueryService } from '../../governance-shared/services/audit-query.service';
import { AuditEvidenceService } from '../../governance-shared/services/audit-evidence.service';
import { CoverageService } from '../../governance-shared/services/coverage.service';
import { AuditReviewService } from '../../governance-shared/services/audit-review.service';
import { AuditObjectIndexService } from '../../governance-shared/services/audit-object-index.service';
import { AuditAnswersService } from '../../governance-shared/services/audit-answers.service';
import { CHECK_POLICIES_KEY } from '../../common/casl/check-policies.decorator';
import { UserRole } from '../../common/entities/user.entity';

describe('AuditController', () => {
  let controller: AuditController;
  let auditStats: Record<string, jest.Mock>;
  let auditQuery: Record<string, jest.Mock>;
  let auditEvidence: Record<string, jest.Mock>;
  let auditService: Record<string, jest.Mock>;
  let coverage: Record<string, jest.Mock>;
  let auditReview: Record<string, jest.Mock>;
  let objectIndex: { available: boolean; auditRowIdsFor: jest.Mock };
  let answers: { export: jest.Mock };

  const mockUser = { sub: 1, username: 'alex' };
  // The list projection is role-aware: an admin keeps the full row, everyone else gets the whitelist.
  // 列表投影按角色分流：管理员保留整行，其余一切角色拿白名单。
  const admin = { ...mockUser, role: UserRole.ADMIN };
  const auditor = { ...mockUser, role: UserRole.AUDITOR };

  beforeEach(() => {
    // 证据/报表域已拆到 AuditEvidenceService（阶段 3 第三刀）
    auditEvidence = Object.fromEntries(
      ['verifyChain', 'getActionReport', 'getActionReportExport', 'getChain', 'getInterpretation', 'getToolResultBody'].map((m) => [m, jest.fn()]),
    );
    auditService = Object.fromEntries([].map((m: string) => [m, jest.fn()]));
    // 查询域已拆到 AuditQueryService（阶段 3 第二刀）
    auditQuery = Object.fromEntries(
      ['getLogs', 'getUserLogs', 'submitFeedback'].map((m) => [m, jest.fn()]),
    );
    // 聚合统计已拆到 AuditStatsService（阶段 3）——controller 现在分别委托两个服务
    auditStats = Object.fromEntries(['getStats', 'getAllStats', 'getCostBreakdown'].map((m) => [m, jest.fn()]));
    // AW-3 coverage statement (fifth domain): the controller only delegates, so a `forScope` stub is all
    // this needs.
    // AW-3 覆盖声明（阶段 3 之后的第五个域）：控制器只把它转出去，故这里只要有一个 forScope
    coverage = Object.fromEntries(['forScope'].map((m) => [m, jest.fn()]));
    // AW-12 复核面：控制器只转出去（写回执 / 读状态）
    auditReview = Object.fromEntries(['record', 'status'].map((m) => [m, jest.fn()]));
    // U1: the object index is available here (the main-app shape); the unavailable process is pinned
    // U1：对象索引可用（主应用形态）；不可用的进程由 `audit-object-index.spec.ts` 单独钉。
    // in `audit-object-index.spec.ts`.
    objectIndex = { available: true, auditRowIdsFor: jest.fn() };
    answers = { export: jest.fn() };
    controller = new AuditController(
      auditService as unknown as AuditService,
      auditStats as unknown as AuditStatsService,
      auditQuery as unknown as AuditQueryService,
      auditEvidence as unknown as AuditEvidenceService,
      coverage as unknown as CoverageService,
      auditReview as unknown as AuditReviewService,
      objectIndex as unknown as AuditObjectIndexService,
      answers as unknown as AuditAnswersService,
    );
  });

  it('日志列表委托 service（无 userId 走全量）', async () => {
    auditQuery.getLogs.mockResolvedValue([]);
    await expect(controller.getLogs({ limit: 50, offset: 0 } as any, admin as any)).resolves.toEqual([]);
    expect(auditQuery.getLogs).toHaveBeenCalledWith(
      { limit: 50, offset: 0, since: undefined, until: undefined, ids: undefined },
      { userId: 1, role: UserRole.ADMIN },
    );

    await expect(
      controller.getLogs({ limit: 10, offset: 5, since: '2026-08-01T00:00:00Z' } as any, admin as any),
    ).resolves.toEqual([]);
    expect(auditQuery.getLogs).toHaveBeenLastCalledWith(
      {
        limit: 10,
        offset: 5,
        since: new Date('2026-08-01T00:00:00Z'),
        until: undefined,
        ids: undefined,
      },
      { userId: 1, role: UserRole.ADMIN },
    );
  });

  it('日志列表带 userId 走按用户查询', async () => {
    auditQuery.getUserLogs.mockResolvedValue([]);
    await expect(
      controller.getLogs({ userId: '42', limit: 20, offset: 0 } as any, admin as any),
    ).resolves.toEqual([]);
    expect(auditQuery.getUserLogs).toHaveBeenCalledWith(
      '42',
      { limit: 20, offset: 0, since: undefined, until: undefined, ids: undefined },
      { userId: 1, role: UserRole.ADMIN },
    );
  });

  it('日志列表 denied 过滤透传 service（A-8 越权专门视图）', async () => {
    auditQuery.getLogs.mockResolvedValue([]);
    await expect(
      controller.getLogs({ limit: 50, offset: 0, denied: 'true' } as any, admin as any),
    ).resolves.toEqual([]);
    expect(auditQuery.getLogs).toHaveBeenLastCalledWith(
      {
        limit: 50,
        offset: 0,
        since: undefined,
        until: undefined,
        ids: undefined,
        orgId: undefined,
        agentId: undefined,
        isError: undefined,
        denied: 'true',
      },
      { userId: 1, role: UserRole.ADMIN },
    );
  });

  it('B2：日志列表 outcome 过滤透传 service（通知链接的 ?outcome=refused）', async () => {
    auditQuery.getLogs.mockResolvedValue([]);
    await expect(
      controller.getLogs({ limit: 50, offset: 0, outcome: 'refused' } as any, admin as any),
    ).resolves.toEqual([]);
    expect(auditQuery.getLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ limit: 50, offset: 0, outcome: 'refused' }),
      { userId: 1, role: UserRole.ADMIN },
    );

    // 用户维度那条路同样保留它（两者取 AND）。
    auditQuery.getUserLogs.mockResolvedValue([]);
    await controller.getLogs({ userId: '42', outcome: 'refused' } as any, admin as any);
    expect(auditQuery.getUserLogs).toHaveBeenLastCalledWith(
      '42',
      expect.objectContaining({ outcome: 'refused' }),
      { userId: 1, role: UserRole.ADMIN },
    );
  });

  it('U1：对象 + 区间 → 索引给出的行 id 施加到列表查询上', async () => {
    auditQuery.getLogs.mockResolvedValue([]);
    objectIndex.auditRowIdsFor.mockResolvedValue([7, 9]);
    await controller.getLogs(
      { limit: 50, offset: 0, objectType: 'crm_customer', objectId: 9005 } as any,
      admin as any,
    );
    expect(objectIndex.auditRowIdsFor).toHaveBeenCalledWith('crm_customer', 9005);
    expect(auditQuery.getLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ ids: [7, 9] }),
      { userId: 1, role: UserRole.ADMIN },
    );
  });

  it('U1：半个过滤条件是 400 —— 悄悄放大读数才是要拦的', async () => {
    await expect(
      controller.getLogs({ limit: 50, offset: 0, objectType: 'crm_customer' } as any, admin as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.getLogs({ limit: 50, offset: 0, objectId: 9005 } as any, admin as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('U1：索引不可用的进程答 503，绝不答「无匹配」', async () => {
    objectIndex.available = false;
    await expect(
      controller.getLogs(
        { limit: 50, offset: 0, objectType: 'crm_customer', objectId: 9005 } as any,
        admin as any,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('U1：六问导出委托 service，并沿用读者上下文', async () => {
    answers.export.mockResolvedValue({ headers: [], rows: [], match: { found: false } });
    objectIndex.auditRowIdsFor.mockResolvedValue([1]);
    await controller.getAnswers(
      { objectType: 'crm_customer', objectId: 9005, limit: 500 } as any,
      auditor as any,
    );
    expect(answers.export).toHaveBeenCalledWith(
      {
        objectType: 'crm_customer',
        objectId: 9005,
        since: undefined,
        until: undefined,
        limit: 500,
        includeRoles: false,
      },
      [1],
      { userId: 1, role: UserRole.AUDITOR },
    );
  });


  /**
   * R-16: the role columns are opt-in; the controller forwards the flag unchanged and nothing else
   * about the six answers moves when it is absent.
   *
   * R-16：角色列可选带上；控制器原样转发这个开关，开关缺席时六问其余部分不动。
   */
  it('R-16：includeRoles 原样转发，默认 false', async () => {
    answers.export.mockResolvedValue({ headers: [], rows: [], match: { found: false } });
    objectIndex.auditRowIdsFor.mockResolvedValue(undefined);
    await controller.getAnswers({ limit: 500, includeRoles: true } as any, auditor as any);
    expect(answers.export).toHaveBeenCalledWith(
      expect.objectContaining({ includeRoles: true }),
      undefined,
      { userId: 1, role: UserRole.AUDITOR },
    );
  });

  it('U1：对象类型清单由导出词表给出（选择器与 CSV 同源）', () => {
    const types = controller.getObjectTypes();
    expect(types).toEqual(expect.arrayContaining([{ value: 'crm_customer', label: 'Customer' }]));
  });

  it('AW-2：审计读者拿白名单行，管理员拿整行', async () => {
    const row = {
      id: 1,
      userId: '5',
      username: 'alice',
      action: 'tool_call',
      createdAt: '2026-08-01T00:00:00.000Z',
      guestId: 'visitor-1',
      ip: '10.0.0.1',
      conversationId: 'conv-1',
    };
    auditQuery.getLogs.mockResolvedValue([row]);

    const forAuditor = await controller.getLogs({ limit: 10, offset: 0 } as any, auditor as any);
    expect(forAuditor[0]).toMatchObject({ id: 1, username: 'alice' });
    expect(forAuditor[0]).not.toHaveProperty('guestId');
    expect(forAuditor[0]).not.toHaveProperty('ip');
    expect(forAuditor[0]).not.toHaveProperty('conversationId');

    const forAdmin = await controller.getLogs({ limit: 10, offset: 0 } as any, admin as any);
    expect(forAdmin[0]).toEqual(row);
  });

  it('哈希链校验委托 service', () => {
    auditEvidence.verifyChain.mockReturnValue({ valid: true });
    expect(controller.verify()).toEqual({ valid: true });
    expect(auditEvidence.verifyChain).toHaveBeenCalled();
  });

  it('统计/成本委托 service（since 解析）', () => {
    auditStats.getAllStats.mockReturnValue({ total: 3 });
    auditStats.getCostBreakdown.mockReturnValue({ rows: [] });

    expect(controller.getStats()).toEqual({ total: 3 });
    expect(auditStats.getAllStats).toHaveBeenCalledWith(undefined, undefined);

    expect(controller.getStats('2026-08-01T00:00:00Z')).toEqual({ total: 3 });
    expect(auditStats.getAllStats).toHaveBeenLastCalledWith(new Date('2026-08-01T00:00:00Z'), undefined);

    // AW-2: the caller is forwarded so the service can resolve the organisation scope.
    // AW-2：调用者被一并转发，供服务解析组织范围。
    expect(controller.getStats(undefined, auditor as any)).toEqual({ total: 3 });
    expect(auditStats.getAllStats).toHaveBeenLastCalledWith(undefined, {
      userId: auditor.sub,
      role: UserRole.AUDITOR,
    });

    expect(controller.getCost()).toEqual({ rows: [] });
    expect(auditStats.getCostBreakdown).toHaveBeenCalledWith(undefined, undefined);
  });

  it('提交反馈委托 service', async () => {
    auditQuery.submitFeedback.mockResolvedValue({ ok: true });
    await expect(
      controller.submitFeedback(mockUser as any, { conversationId: 'c1', feedback: 'thumbs_up', note: '有帮助' } as any),
    ).resolves.toEqual({ ok: true });
    expect(auditQuery.submitFeedback).toHaveBeenCalledWith('1', 'c1', 'thumbs_up', '有帮助');
  });

  it('Action Report 委托 service（userId/since/limit 解析）', () => {
    auditEvidence.getActionReport.mockReturnValue({ summary: {}, byDay: [], samples: [] });

    expect(controller.getActionReport('42', '2026-08-01', '20')).toEqual({ summary: {}, byDay: [], samples: [] });
    expect(auditEvidence.getActionReport).toHaveBeenCalledWith(
      {
        userId: '42',
        since: expect.any(Date),
        limit: 20,
      },
      false,
      undefined,
    );
  });

  it('Action Report 缺省参数 → userId/since undefined、limit 默认 10', () => {
    auditEvidence.getActionReport.mockReturnValue({});

    controller.getActionReport();

    expect(auditEvidence.getActionReport).toHaveBeenCalledWith(
      { userId: undefined, since: undefined, limit: 10 },
      false,
      undefined,
    );
  });

  it('0-B：留存正文按行读取，把读者的身份交给同一个范围解析', async () => {
    auditEvidence.getToolResultBody.mockResolvedValue({ auditRowId: 7, bodyState: 'stored' });
    await expect(controller.toolResult(7, auditor as any)).resolves.toMatchObject({ auditRowId: 7 });
    expect(auditEvidence.getToolResultBody).toHaveBeenCalledWith(7, {
      userId: auditor.sub,
      role: UserRole.AUDITOR,
    });
  });

  it('每个读端点都声明了判据，且该判据默认拒（不再是清一色 manage-all）', () => {
    // The title changed: since AW-2 this controller judges `read AuditLog` rather than `manage all`,
    // because an audit reader has to get in. `manage all` implies `read`, so admins are unaffected;
    // what this pins is that there IS a non-trivial handler and that it denies by default.
    //
    // 直接 new 实例不经过装饰器执行路径，从 Reflect metadata 取出策略处理器并调用。
    // 标题改了：自 AW-2 起本控制器的判据是 `read AuditLog` 而不是 `manage all`，因为审计读者要能进来。
    // `manage all` 蕴含 `read`，故管理员不受影响；这里钉的是「有一个**非平凡**判据、且它默认拒」。
    const methods = ['getLogs', 'verify', 'getStats', 'getCost', 'getActionReport', 'getCoverage', 'getReviews', 'createReview', 'toolResult'];
    for (const m of methods) {
      const handlers = Reflect.getMetadata(
        CHECK_POLICIES_KEY,
        (AuditController.prototype as unknown as Record<string, unknown>)[m] as object,
      ) as Array<(ability: { can: (...args: unknown[]) => boolean }) => boolean>;
      expect(handlers?.length).toBeGreaterThan(0);
      expect(handlers[0]({ can: () => true })).toBe(true);
      expect(handlers[0]({ can: () => false })).toBe(false);
    }
  });
});
