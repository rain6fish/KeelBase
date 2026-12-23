// SPDX-License-Identifier: Apache-2.0

import { QueryInventoryMovementsTool } from './query-inventory_movements.tool';

describe('QueryInventoryMovementsTool', () => {
  const mockService = { findAll: jest.fn() };

  let tool: QueryInventoryMovementsTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryInventoryMovementsTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_inventory_movements');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should build a valid tool definition', () => {
    const def = tool.toToolDefinition();
    expect(def.type).toBe('function');
    expect(def.function.name).toBe('query_inventory_movements');
    expect(def.function.parameters).toBeDefined();
  });

  it('should fetch own inventory_movements scoped by userId and map fields', async () => {
    mockService.findAll.mockResolvedValue([{ id: 1, documentNo: 'sample' }]);

    const result = await tool.execute({}, '7');

    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined);
    expect(result.success).toBe(true);
    expect((result.data as any[])[0]).toMatchObject({ id: 1, documentNo: 'sample' });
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
    expect(Object.keys((def.function.parameters as any).properties)).toEqual(['keyword']);
    expect(tool.parameters.map((p) => p.name)).toEqual(['keyword']);
  });

  it('should pass the declared keyword filter through and narrow the result', async () => {
    mockService.findAll.mockImplementation((_userId: number, q?: string) =>
      Promise.resolve(q
        ? [{ id: 1, documentNo: 'sample' }]
        : [{ id: 1, documentNo: 'sample' }, { id: 2, documentNo: 'other' }]),
    );

    const unfiltered = await tool.execute({}, '7');
    const filtered = await tool.execute({ keyword: 'sample' }, '7');

    expect(mockService.findAll).toHaveBeenNthCalledWith(1, 7, undefined);
    expect(mockService.findAll).toHaveBeenNthCalledWith(2, 7, 'sample');
    expect((filtered.data as any[]).length).toBeLessThan((unfiltered.data as any[]).length);
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.findAll.mockResolvedValue([]);
    const res = await tool.execute({ userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' }, '7');
    expect(res.success).toBe(true);
    expect(mockService.findAll).toHaveBeenCalledWith(7, undefined);
    const leaked_findAll = mockService.findAll.mock.calls.flat(Infinity) as unknown[];
    expect(leaked_findAll).not.toContain(987654);
    expect(leaked_findAll).not.toContain(987655);
    expect(leaked_findAll).not.toContain('evil-tenant');
    expect(leaked_findAll).not.toContain('admin');
  });
});
