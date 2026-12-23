// SPDX-License-Identifier: Apache-2.0

import { QueryApprovalRequestsTool } from './query-approval-requests.tool';

describe('QueryApprovalRequestsTool', () => {
  const mockService = { listRequests: jest.fn() };

  let tool: QueryApprovalRequestsTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryApprovalRequestsTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_approval_requests');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should declare an optional status enum parameter', () => {
    const status = tool.parameters.find((p) => p.name === 'status');
    expect(status).toBeDefined();
    expect(status!.required).toBe(false);
    expect(Array.isArray(status!.enum)).toBe(true);
    const def = tool.toToolDefinition();
    expect(Object.keys((def.function.parameters as any).properties)).toEqual(['status']);
  });

  it('should fetch own requests scoped by the runtime userId and map fields', async () => {
    mockService.listRequests.mockResolvedValue({
      total: 1,
      items: [
        { id: 1, title: '报销', type: 'expense', amount: 100, status: 'pending', riskLevel: 'low' },
      ],
    });

    const result = await tool.execute({ status: 'pending' }, '7');

    expect(mockService.listRequests).toHaveBeenCalledWith(7, { status: 'pending' });
    expect(result.success).toBe(true);
    expect((result.data as any).items[0]).toMatchObject({
      id: 1,
      status: 'pending',
      aiRecommendation: null,
    });
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.listRequests.mockResolvedValue({ total: 0, items: [] });

    const res = await tool.execute(
      { userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      '7',
    );

    expect(res.success).toBe(true);
    expect(mockService.listRequests).toHaveBeenCalledWith(7, { status: undefined });
    const leaked = mockService.listRequests.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
    expect(leaked).not.toContain('evil-tenant');
    expect(leaked).not.toContain('admin');
  });

  it('should handle service errors gracefully', async () => {
    mockService.listRequests.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({}, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });
});
