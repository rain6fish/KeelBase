// SPDX-License-Identifier: Apache-2.0

import { QueryProjectTasksTool } from './query-project-tasks.tool';

describe('QueryProjectTasksTool', () => {
  const mockService = { listTasks: jest.fn() };

  let tool: QueryProjectTasksTool;

  beforeEach(() => {
    jest.clearAllMocks();
    tool = new QueryProjectTasksTool(mockService as any);
  });

  it('should have correct name and description', () => {
    expect(tool.name).toBe('query_project_tasks');
    expect(tool.description.length).toBeGreaterThan(0);
  });

  it('should declare a required projectId parameter', () => {
    const projectId = tool.parameters.find((p) => p.name === 'projectId');
    expect(projectId).toBeDefined();
    expect(projectId!.required).toBe(true);
    const def = tool.toToolDefinition();
    expect((def.function.parameters as any).required).toEqual(['projectId']);
  });

  it('should fetch tasks scoped by the runtime userId and map fields', async () => {
    mockService.listTasks.mockResolvedValue({
      total: 1,
      items: [{ id: 9, title: '联调', status: 'todo', dueDate: null, assigneeId: null }],
    });

    const result = await tool.execute({ projectId: 5 }, '7');

    expect(mockService.listTasks).toHaveBeenCalledWith(7, 5);
    expect(result.success).toBe(true);
    expect((result.data as any[])[0]).toEqual({
      id: 9,
      title: '联调',
      status: 'todo',
      dueDate: null,
      assigneeId: null,
    });
  });

  it('非数字 projectId → 错误且不触达服务', async () => {
    const result = await tool.execute({ projectId: 'abc' }, '7');

    expect(result.success).toBe(false);
    expect(mockService.listTasks).not.toHaveBeenCalled();
  });

  it('参数不能改身份：args 中的 userId/orgId/tenantId/role 不改变作用域', async () => {
    mockService.listTasks.mockResolvedValue({ total: 0, items: [] });

    const res = await tool.execute(
      { projectId: 5, userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      '7',
    );

    expect(res.success).toBe(true);
    expect(mockService.listTasks).toHaveBeenCalledWith(7, 5);
    const leaked = mockService.listTasks.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
    expect(leaked).not.toContain('evil-tenant');
    expect(leaked).not.toContain('admin');
  });

  it('should handle service errors gracefully', async () => {
    mockService.listTasks.mockRejectedValue(new Error('db down'));

    const result = await tool.execute({ projectId: 5 }, '7');

    expect(result.success).toBe(false);
    expect(result.error).toBe('db down');
  });
});
