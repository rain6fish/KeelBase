// SPDX-License-Identifier: Apache-2.0

import { QueryOrgAvailabilityTool } from './query-org-availability.tool';

describe('QueryOrgAvailabilityTool (ORG-5)', () => {
  let tool: QueryOrgAvailabilityTool;
  let orgService: { getUserOrgId: jest.Mock };
  // 通讯录视图已拆至 OrgDirectoryService（阶段 3 第十五刀）
  let orgDirectory: { listMyMembers: jest.Mock };
  let eventsService: { getEventsForRange: jest.Mock };

  beforeEach(() => {
    orgService = {
      getUserOrgId: jest.fn().mockResolvedValue(1),
    };
    orgDirectory = {
      listMyMembers: jest.fn().mockResolvedValue([
        { id: 1, nickname: 'Alice', deptName: '研发部', role: 'admin' },
        { id: 2, nickname: 'Bob', deptName: '研发部', role: 'member' },
        { id: 3, nickname: 'Carol', deptName: '市场部', role: 'member' },
      ]),
    };
    eventsService = {
      getEventsForRange: jest.fn().mockResolvedValue([
        { id: 10, title: '周会', userId: 1 },
        { id: 11, title: '评审', userId: 1 },
        { id: 12, title: '客户拜访', userId: 2 },
      ]),
    };
    tool = new QueryOrgAvailabilityTool(orgService as any, orgDirectory as any, eventsService as any);
  });

  it('非组织成员 → 错误', async () => {
    orgService.getUserOrgId.mockResolvedValue(null);
    const res = await tool.execute({}, '99');
    expect(res.success).toBe(false);
    expect(res.error).toContain('不是任何组织的成员');
  });

  it('统计成员事件数（组织边界数据）', async () => {
    const res = await tool.execute({ startDate: '2026-08-01', endDate: '2026-08-31' }, '1');
    expect(res.success).toBe(true);
    const data = res.data as { orgId: number; members: any[] };
    expect(data.orgId).toBe(1);
    expect(data.members.find((m) => m.nickname === 'Alice').eventCount).toBe(2);
    expect(data.members.find((m) => m.nickname === 'Bob').eventCount).toBe(1);
    expect(data.members.find((m) => m.nickname === 'Carol').eventCount).toBe(0);
    expect(eventsService.getEventsForRange).toHaveBeenCalledWith('2026-08-01', '2026-08-31', 1);
  });

  it('未指定日期默认今天', async () => {
    await tool.execute({}, '1');
    const today = new Date();
    const expected = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    expect(eventsService.getEventsForRange).toHaveBeenCalledWith(expected, expected, 1);
  });

  it('工具定义含参数 schema', () => {
    const def = tool.toToolDefinition();
    const params = def.function.parameters as { properties: Record<string, unknown> };
    expect(def.function.name).toBe('query_org_availability');
    expect(params.properties.startDate).toBeDefined();
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {

    const res = await tool.execute({ startDate: '2026-08-01', endDate: '2026-08-31', userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(orgService.getUserOrgId).toHaveBeenCalledWith(7);
    expect(orgDirectory.listMyMembers).toHaveBeenCalledWith(7);
    expect(eventsService.getEventsForRange).toHaveBeenCalledWith('2026-08-01', '2026-08-31', 7);
    const leaked_getUserOrgId = orgService.getUserOrgId.mock.calls.flat(Infinity) as unknown[];
    const leaked_listMyMembers = orgDirectory.listMyMembers.mock.calls.flat(Infinity) as unknown[];
    const leaked_getEventsForRange = eventsService.getEventsForRange.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_getUserOrgId).not.toContain(987654);
    expect(leaked_getUserOrgId).not.toContain(987655);
    expect(leaked_getUserOrgId).not.toContain('evil-tenant');
    expect(leaked_getUserOrgId).not.toContain('admin');
    expect(leaked_listMyMembers).not.toContain(987654);
    expect(leaked_listMyMembers).not.toContain(987655);
    expect(leaked_listMyMembers).not.toContain('evil-tenant');
    expect(leaked_listMyMembers).not.toContain('admin');
    expect(leaked_getEventsForRange).not.toContain(987654);
    expect(leaked_getEventsForRange).not.toContain(987655);
    expect(leaked_getEventsForRange).not.toContain('evil-tenant');
    expect(leaked_getEventsForRange).not.toContain('admin');
  });
});
