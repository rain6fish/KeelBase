// SPDX-License-Identifier: Apache-2.0

import { QueryOrgTasksTool } from './query-org-tasks.tool';

describe('QueryOrgTasksTool (ORG-5)', () => {
  let tool: QueryOrgTasksTool;
  let orgService: { getUserOrgId: jest.Mock };
  // 组织内审批待办统计已拆至 OrgDirectoryService（阶段 3 第十五刀）
  let orgDirectory: { getOrgApprovalTaskStats: jest.Mock };

  beforeEach(() => {
    orgService = {
      getUserOrgId: jest.fn().mockResolvedValue(3),
    };
    orgDirectory = {
      getOrgApprovalTaskStats: jest.fn().mockResolvedValue({
        orgId: 3,
        members: [
          { nickname: 'Alice', deptName: '研发部', pending: 2, processed: 5, total: 7 },
          { nickname: 'Bob', deptName: '市场部', pending: 0, processed: 1, total: 1 },
        ],
      }),
    };
    tool = new QueryOrgTasksTool(orgService as any, orgDirectory as any);
  });

  it('非组织成员 → 错误', async () => {
    orgService.getUserOrgId.mockResolvedValue(null);
    const res = await tool.execute({}, '99');
    expect(res.success).toBe(false);
    expect(res.error).toContain('不是任何组织的成员');
    expect(orgDirectory.getOrgApprovalTaskStats).not.toHaveBeenCalled();
  });

  it('返回组织审批待办统计（组织边界数据）', async () => {
    const res = await tool.execute({}, '1');
    expect(res.success).toBe(true);
    const data = res.data as { orgId: number; members: any[] };
    expect(data.orgId).toBe(3);
    expect(data.members.find((m) => m.nickname === 'Alice').pending).toBe(2);
    expect(data.members.find((m) => m.nickname === 'Alice').total).toBe(7);
    expect(orgDirectory.getOrgApprovalTaskStats).toHaveBeenCalledWith(1);
  });

  it('工具定义含正确 name', () => {
    expect(tool.name).toBe('query_org_tasks');
    const def = tool.toToolDefinition();
    expect(def.function.name).toBe('query_org_tasks');
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {

    const res = await tool.execute({ userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(orgService.getUserOrgId).toHaveBeenCalledWith(7);
    expect(orgDirectory.getOrgApprovalTaskStats).toHaveBeenCalledWith(7);
    const leaked_getUserOrgId = orgService.getUserOrgId.mock.calls.flat(Infinity) as unknown[];
    const leaked_getOrgApprovalTaskStats = orgDirectory.getOrgApprovalTaskStats.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_getUserOrgId).not.toContain(987654);
    expect(leaked_getUserOrgId).not.toContain(987655);
    expect(leaked_getUserOrgId).not.toContain('evil-tenant');
    expect(leaked_getUserOrgId).not.toContain('admin');
    expect(leaked_getOrgApprovalTaskStats).not.toContain(987654);
    expect(leaked_getOrgApprovalTaskStats).not.toContain(987655);
    expect(leaked_getOrgApprovalTaskStats).not.toContain('evil-tenant');
    expect(leaked_getOrgApprovalTaskStats).not.toContain('admin');
  });
});
