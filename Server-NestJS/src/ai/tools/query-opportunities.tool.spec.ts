// SPDX-License-Identifier: Apache-2.0

import { QueryCustomerOpportunitiesTool } from './query-opportunities.tool';

describe('QueryCustomerOpportunitiesTool', () => {
  const mockService = { listOpportunities: jest.fn() };
  let tool: QueryCustomerOpportunitiesTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryCustomerOpportunitiesTool(mockService as any);
  });

  it('should have correct name and required customerId', () => {
    expect(tool.name).toBe('query_customer_opportunities');
    expect(tool.parameters.find((p) => p.name === 'customerId')?.required).toBe(true);
  });

  it('should build tool definition with required customerId', () => {
    const def = tool.toToolDefinition();
    expect(def.function.name).toBe('query_customer_opportunities');
    expect(def.function.parameters.required).toEqual(['customerId']);
  });

  it('should reject non-numeric customerId', async () => {
    const result = await tool.execute({ customerId: 'abc' }, '1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('customerId 必须是数字');
  });

  it('should list opportunities scoped by userId', async () => {
    mockService.listOpportunities.mockResolvedValue([{ id: 1, name: '大单' }]);

    const result = await tool.execute({ customerId: '42' }, '7');

    expect(mockService.listOpportunities).toHaveBeenCalledWith(42, 7);
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ items: [{ id: 1, name: '大单' }], total: 1 });
  });

  it('should handle service errors gracefully', async () => {
    mockService.listOpportunities.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({ customerId: '42' }, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.listOpportunities.mockResolvedValue([]);
    const res = await tool.execute({ customerId: 42, userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(mockService.listOpportunities).toHaveBeenCalledWith(42, 7);
    const leaked_listOpportunities = mockService.listOpportunities.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_listOpportunities).not.toContain(987654);
    expect(leaked_listOpportunities).not.toContain(987655);
    expect(leaked_listOpportunities).not.toContain('evil-tenant');
    expect(leaked_listOpportunities).not.toContain('admin');
  });
});
