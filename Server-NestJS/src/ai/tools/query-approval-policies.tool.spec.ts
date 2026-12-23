// SPDX-License-Identifier: Apache-2.0

import { QueryApprovalPoliciesTool } from './query-approval-policies.tool';

describe('QueryApprovalPoliciesTool', () => {
  const mockService = { listPolicies: jest.fn() };

  let tool: QueryApprovalPoliciesTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryApprovalPoliciesTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_approval_policies');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should declare no parameters', () => {
    expect(tool.parameters).toHaveLength(0);
    const def = tool.toToolDefinition();
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('query_approval_policies');
    expect(Object.keys((def.function.parameters as any).properties)).toEqual([]);
  });

  it('should fetch policies scoped by the runtime userId and map fields', async () => {
    mockService.listPolicies.mockResolvedValue([
      { id: 1, title: '差旅', type: 'travel', maxAmount: 5000, active: true, secret: 'x' },
    ]);

    const result = await tool.execute({}, '7');

    expect(mockService.listPolicies).toHaveBeenCalledWith(7);
    expect(result.success).toBe(true);
    expect((result.data as any[])[0]).toEqual({
      id: 1,
      title: '差旅',
      type: 'travel',
      maxAmount: 5000,
      active: true,
    });
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.listPolicies.mockResolvedValue([]);

    const res = await tool.execute(
      { userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      '7',
    );

    expect(res.success).toBe(true);
    expect(mockService.listPolicies).toHaveBeenCalledWith(7);
    const leaked = mockService.listPolicies.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
    expect(leaked).not.toContain('evil-tenant');
    expect(leaked).not.toContain('admin');
  });

  it('should handle service errors gracefully', async () => {
    mockService.listPolicies.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({}, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });
});
