// SPDX-License-Identifier: Apache-2.0

import { QueryProjectsTool } from './query-projects.tool';

describe('QueryProjectsTool', () => {
  const mockService = { listProjects: jest.fn() };

  let tool: QueryProjectsTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryProjectsTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_projects');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should declare optional status and keyword filters', () => {
    expect(tool.parameters.map((p) => p.name)).toEqual(['status', 'keyword']);
    const def = tool.toToolDefinition();
    expect(Object.keys((def.function.parameters as any).properties)).toEqual(['status', 'keyword']);
  });

  it('should fetch own projects scoped by the runtime userId and map fields', async () => {
    mockService.listProjects.mockResolvedValue({
      total: 1,
      items: [{ id: 5, name: '上线', status: 'active', riskLevel: 'high', endDate: null }],
    });

    const result = await tool.execute({ status: 'active' }, '7');

    expect(mockService.listProjects).toHaveBeenCalledWith(7, {
      status: 'active',
      keyword: undefined,
    });
    expect(result.success).toBe(true);
    expect((result.data as any).items[0]).toEqual({
      id: 5,
      name: '上线',
      status: 'active',
      riskLevel: 'high',
      endDate: null,
    });
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.listProjects.mockResolvedValue({ total: 0, items: [] });

    const res = await tool.execute(
      { status: 'active', userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      '7',
    );

    expect(res.success).toBe(true);
    expect(mockService.listProjects).toHaveBeenCalledWith(7, {
      status: 'active',
      keyword: undefined,
    });
    const leaked = mockService.listProjects.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
    expect(leaked).not.toContain('evil-tenant');
    expect(leaked).not.toContain('admin');
  });

  it('should handle service errors gracefully', async () => {
    mockService.listProjects.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({}, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });
});
