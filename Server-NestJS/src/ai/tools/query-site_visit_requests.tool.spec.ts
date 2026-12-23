// SPDX-License-Identifier: Apache-2.0

import { QuerySiteVisitRequestsTool } from './query-site_visit_requests.tool';

describe('QuerySiteVisitRequestsTool', () => {
  const mockService = { findAll: jest.fn() };

  let tool: QuerySiteVisitRequestsTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QuerySiteVisitRequestsTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_site_visit_requests');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should build a valid tool definition', () => {
    const def = tool.toToolDefinition();
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('query_site_visit_requests');
    expect(def.function.parameters).toBeDefined();
  });

  it('should fetch own site_visit_requests scoped by userId and map fields', async () => {
    mockService.findAll.mockResolvedValue([{ id: 1, title: 'sample' }]);

    const result = await tool.execute({}, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined, undefined);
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

  it('should declare the same filter to the runtime and the model', () => {
    const def = tool.toToolDefinition();
    expect(Object.keys((def.function.parameters as any).properties)).toEqual(['keyword', 'customerId']);
    expect(tool.parameters.map((p) => p.name)).toEqual(['keyword', 'customerId']);
  });

  it('should pass the declared keyword filter through and narrow the result', async () => {
    mockService.findAll.mockImplementation((_userId: number, q?: string) =>
      Promise.resolve(q
        ? [{ id: 1, title: 'sample' }]
        : [{ id: 1, title: 'sample' }, { id: 2, title: 'other' }]),
    );

    const unfiltered = await tool.execute({}, '7');
    const filtered = await tool.execute({ keyword: 'sample' }, '7');

    expect(mockService.findAll).toHaveBeenNthCalledWith(1, 7, undefined, undefined);
    expect(mockService.findAll).toHaveBeenNthCalledWith(2, 7, 'sample', undefined);
    expect((filtered.data as any[]).length).toBeLessThan((unfiltered.data as any[]).length);
  });

  it('should pass customerId through as the hand-written relation filter', async () => {
    mockService.findAll.mockResolvedValue([{ id: 1, title: 'sample', customerId: 9 }]);

    const result = await tool.execute({ customerId: 9 }, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined, 9);
    expect(result.success).toBe(true);
  });

  it('should ignore a malformed customerId instead of querying it', async () => {
    mockService.findAll.mockResolvedValue([]);

    await tool.execute({ customerId: 0 }, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined, undefined);
  });

  it('should carry attachments through the read projection', async () => {
    mockService.findAll.mockResolvedValue([{ id: 1, title: 'sample', attachments: { files: ['quote.pdf'] } }]);

    const result = await tool.execute({}, '7');

    expect((result.data as any[])[0].attachments).toEqual({ files: ['quote.pdf'] });
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.findAll.mockResolvedValue([]);
    const res = await tool.execute({ userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined, undefined);
    const leaked_findAll = mockService.findAll.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_findAll).not.toContain(987654);
    expect(leaked_findAll).not.toContain(987655);
    expect(leaked_findAll).not.toContain('evil-tenant');
    expect(leaked_findAll).not.toContain('admin');
  });
});
