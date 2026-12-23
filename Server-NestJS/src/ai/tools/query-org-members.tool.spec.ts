// SPDX-License-Identifier: Apache-2.0

import { QueryOrgMembersTool } from './query-org-members.tool';

describe('QueryOrgMembersTool (ORG-5)', () => {
  let tool: QueryOrgMembersTool;
  let orgService: { getUserOrgId: jest.Mock };
  // 通讯录视图已拆至 OrgDirectoryService（阶段 3 第十五刀）
  let orgDirectory: { listMyMembers: jest.Mock };

  beforeEach(() => {
    orgService = {
      getUserOrgId: jest.fn().mockResolvedValue(2),
    };
    orgDirectory = {
      listMyMembers: jest.fn().mockResolvedValue([
        { id: 1, nickname: 'Alice', deptName: '研发部', role: 'admin' },
        { id: 2, nickname: 'Bob', deptName: '市场部', role: 'member' },
      ]),
    };
    tool = new QueryOrgMembersTool(orgService as any, orgDirectory as any);
  });

  it('非组织成员 → 错误', async () => {
    orgService.getUserOrgId.mockResolvedValue(null);
    const res = await tool.execute({}, '99');
    expect(res.success).toBe(false);
    expect(res.error).toContain('不是任何组织的成员');
  });

  it('返回组织成员目录（脱敏字段）', async () => {
    const res = await tool.execute({}, '1');
    expect(res.success).toBe(true);
    const data = res.data as { orgId: number; members: any[] };
    expect(data.orgId).toBe(2);
    expect(data.members).toHaveLength(2);
    expect(data.members[0]).toEqual({ nickname: 'Alice', deptName: '研发部', role: 'admin' });
  });

  it('按部门名筛选', async () => {
    const res = await tool.execute({ deptName: '市场部' }, '1');
    const data = res.data as { members: any[] };
    expect(data.members).toHaveLength(1);
    expect(data.members[0].nickname).toBe('Bob');
  });

  it('工具定义含参数 schema', () => {
    const def = tool.toToolDefinition();
    expect(def.function.name).toBe('query_org_members');
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {

    const res = await tool.execute({ userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(orgService.getUserOrgId).toHaveBeenCalledWith(7);
    expect(orgDirectory.listMyMembers).toHaveBeenCalledWith(7);
    const leaked_getUserOrgId = orgService.getUserOrgId.mock.calls.flat(Infinity) as unknown[];
    const leaked_listMyMembers = orgDirectory.listMyMembers.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_getUserOrgId).not.toContain(987654);
    expect(leaked_getUserOrgId).not.toContain(987655);
    expect(leaked_getUserOrgId).not.toContain('evil-tenant');
    expect(leaked_getUserOrgId).not.toContain('admin');
    expect(leaked_listMyMembers).not.toContain(987654);
    expect(leaked_listMyMembers).not.toContain(987655);
    expect(leaked_listMyMembers).not.toContain('evil-tenant');
    expect(leaked_listMyMembers).not.toContain('admin');
  });
});
