// SPDX-License-Identifier: Apache-2.0

import { QueryFollowupPlansTool } from './query-followup_plans.tool';

describe('QueryFollowupPlansTool', () => {
  const mockService = { findAll: jest.fn() };

  let tool: QueryFollowupPlansTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryFollowupPlansTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_followup_plans');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should build a valid tool definition', () => {
    const def = tool.toToolDefinition();
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('query_followup_plans');
    expect(def.function.parameters).toBeDefined();
  });

  it('should fetch own followup_plans scoped by userId and map fields', async () => {
    mockService.findAll.mockResolvedValue([{ id: 1, title: 'sample' }]);

    const result = await tool.execute({}, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7);
    expect(result.success).toBe(true);
    expect((result.data as any[])[0]).toMatchObject({ id: 1, title: 'sample' });
  });

  it('should return empty data when none found', async () => {
    mockService.findAll.mockResolvedValue([]);

    const result = await tool.execute({}, '7');

    expect(result.success).toBe(true);
    expect(result.data).toEqual([]);
  });

  it('should handle service errors gracefully', async () => {
    mockService.findAll.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({}, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });

  it('should declare no filter and ignore one if passed', async () => {
    const def = tool.toToolDefinition();
    expect(def.function.parameters).toEqual({ type: 'object', properties: {} });
    expect(tool.parameters).toEqual([]);

    mockService.findAll.mockResolvedValue([{ id: 1, title: 'sample' }]);
    await tool.execute({ keyword: 'anything' }, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7);
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.findAll.mockResolvedValue([]);
    const res = await tool.execute({ userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(mockService.findAll).toHaveBeenCalledWith(7);
    const leaked_findAll = mockService.findAll.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_findAll).not.toContain(987654);
    expect(leaked_findAll).not.toContain(987655);
    expect(leaked_findAll).not.toContain('evil-tenant');
    expect(leaked_findAll).not.toContain('admin');
  });
});
