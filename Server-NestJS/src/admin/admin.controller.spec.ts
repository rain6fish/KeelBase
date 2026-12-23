// SPDX-License-Identifier: Apache-2.0

import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { HeadlessKeysService } from '../headless/headless-keys.service';
import { CHECK_POLICIES_KEY } from '../common/casl/check-policies.decorator';

describe('AdminController', () => {
  let controller: AdminController;
  let adminService: Record<string, jest.Mock>;
  let adminObservability: Record<string, jest.Mock>;
  let headlessKeysService: Record<string, jest.Mock>;

  beforeEach(() => {
    adminService = Object.fromEntries(
      [
        'getOverview', 'getSessions', 'getUserDetail',
        'revokeSession', 'broadcast', 'getAnalytics', 'getTrash', 'restoreTrashItem',
      ].map((m) => [m, jest.fn()]),
    );
    // 平台观测域（阶段 3 第十四刀）：监控/运维摘要已独立
    adminObservability = Object.fromEntries(
      ['getMonitorSummary', 'getOpsSummary'].map((m) => [m, jest.fn()]),
    );
    headlessKeysService = Object.fromEntries(
      ['list', 'create', 'update', 'remove'].map((m) => [m, jest.fn()]),
    );
    controller = new AdminController(
      adminService as unknown as AdminService,
      adminObservability as any,
      headlessKeysService as unknown as HeadlessKeysService,
      { list: jest.fn().mockResolvedValue([]), acknowledge: jest.fn() } as any,
    );
  });

  it('getMonitorSummary 委托 service', () => {
    const summary = { healthy: true };
    adminObservability.getMonitorSummary.mockReturnValue(summary);
    expect(controller.getMonitorSummary()).toBe(summary);
  });

  it('getOpsSummary 委托 service', () => {
    const summary = { alerts: [], errors24h: 3 };
    adminObservability.getOpsSummary.mockReturnValue(summary);
    expect(controller.getOpsSummary()).toBe(summary);
  });

  it('getOverview 把 days 换算成 since 日期', () => {
    const overview = { users: 1 };
    adminService.getOverview.mockReturnValue(overview);
    const since = new Date();
    const result = controller.getOverview(7);
    expect(adminService.getOverview).toHaveBeenCalledWith(expect.any(Date));
    expect(result).toBe(overview);
    // days 被 clamp 到 [1, 90]
    controller.getOverview(999);
    expect(adminService.getOverview.mock.calls[1][0].getTime()).toBeLessThanOrEqual(since.getTime());
  });

  it('getSessions / getUserDetail 委托 service', () => {
    adminService.getSessions.mockReturnValue([]);
    adminService.getUserDetail.mockReturnValue({ user: {} });
    expect(controller.getSessions()).toEqual([]);
    expect(controller.getUserDetail(3)).toEqual({ user: {} });
    expect(adminService.getUserDetail).toHaveBeenCalledWith(3);
  });

  it('revokeSession 返回 null', async () => {
    adminService.revokeSession.mockResolvedValue(undefined);
    await expect(controller.revokeSession(2)).resolves.toBeNull();
    expect(adminService.revokeSession).toHaveBeenCalledWith(2);
  });

  it('broadcast 委托 service', () => {
    const dto = { title: '公告', audience: 'all' };
    adminService.broadcast.mockReturnValue({ sent: 10 });
    expect(controller.broadcast(dto as any)).toEqual({ sent: 10 });
    expect(adminService.broadcast).toHaveBeenCalledWith(dto);
  });

  it('getAnalytics 透传 days', () => {
    adminService.getAnalytics.mockReturnValue({ dau: 1 });
    expect(controller.getAnalytics(30)).toEqual({ dau: 1 });
    expect(adminService.getAnalytics).toHaveBeenCalledWith(30);
  });

  it('getTrash 委托并 clamp limit', () => {
    adminService.getTrash.mockReturnValue({ items: [] });
    controller.getTrash(1, 20);
    expect(adminService.getTrash).toHaveBeenCalledWith(1, 20);
    controller.getTrash(2, 500);
    expect(adminService.getTrash).toHaveBeenCalledWith(2, 100);
  });

  it('restoreTrashItem 委托 service', () => {
    adminService.restoreTrashItem.mockReturnValue({ restored: true });
    expect(controller.restoreTrash('event', 5)).toEqual({ restored: true });
    expect(adminService.restoreTrashItem).toHaveBeenCalledWith('event', 5);
  });

  it('headless key CRUD 委托 headlessKeysService', async () => {
    headlessKeysService.list.mockReturnValue([]);
    headlessKeysService.create.mockReturnValue({ id: 1, key: 'sk-...' });
    headlessKeysService.update.mockReturnValue({ id: 1 });
    headlessKeysService.remove.mockResolvedValue(undefined);

    expect(controller.listHeadlessKeys()).toEqual([]);
    expect(controller.createHeadlessKey({ name: 'x' } as any)).toEqual({ id: 1, key: 'sk-...' });
    expect(controller.updateHeadlessKey(1, { name: 'y' } as any)).toEqual({ id: 1 });
    await expect(controller.deleteHeadlessKey(1)).resolves.toEqual({ deleted: true, id: 1 });

    expect(headlessKeysService.create).toHaveBeenCalledWith({ name: 'x' });
    expect(headlessKeysService.update).toHaveBeenCalledWith(1, { name: 'y' });
    expect(headlessKeysService.remove).toHaveBeenCalledWith(1);
  });

  it('所有管理端点均声明 manage-all 策略（CASL 拒绝非管理员）', () => {
    // 直接 new 实例不经过装饰器执行路径，故从 Reflect metadata 取出策略处理函数并调用，
    // 验证每个端点都要求 ability.can('manage', 'all')。
    const methods = [
      'getMonitorSummary', 'getOpsSummary', 'getOverview', 'getSessions',
      'getUserDetail', 'revokeSession', 'broadcast', 'getAnalytics', 'getTrash',
      'restoreTrash', 'listHeadlessKeys', 'createHeadlessKey',
      'updateHeadlessKey', 'deleteHeadlessKey',
    ];
    for (const m of methods) {
      // SetMetadata 把元数据存在 descriptor.value（方法函数）上，故从原型方法读取
      const handlers = Reflect.getMetadata(
        CHECK_POLICIES_KEY,
        (AdminController.prototype as unknown as Record<string, unknown>)[m] as object,
      ) as Array<(ability: { can: (...args: unknown[]) => boolean }) => boolean>;
      expect(handlers?.length).toBeGreaterThan(0);
      expect(handlers[0]({ can: () => true })).toBe(true);
      expect(handlers[0]({ can: () => false })).toBe(false);
    }
  });
});
