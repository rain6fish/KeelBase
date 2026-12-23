// SPDX-License-Identifier: Apache-2.0

import { CreateProjectTaskTool } from './create-project-task.tool';

describe('CreateProjectTaskTool', () => {
  const pmService = { createTask: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('declares the write tool metadata', () => {
    const tool = new CreateProjectTaskTool(pmService as any);
    expect(tool.name).toBe('create_project_task');
    expect(tool.requiresConfirmation).toBe(true);
    expect(tool.permissions.requireVerifiedEmail).toBe(true);
  });

  it('creates a task and returns its id', async () => {
    pmService.createTask.mockResolvedValue({ id: 9, title: 'T', projectId: 3, dueDate: null });
    const tool = new CreateProjectTaskTool(pmService as any);

    const result = await tool.execute(
      { projectId: 3, title: 'T', dueDate: '2026-08-25T10:00:00Z' },
      '1',
    );

    expect(pmService.createTask).toHaveBeenCalledWith(
      { projectId: 3, title: 'T', dueDate: '2026-08-25T10:00:00Z' },
      1,
    );
    expect(result.success).toBe(true);
    expect((result.data as { id: number }).id).toBe(9);
  });

  it('rejects an unparseable dueDate without calling the service', async () => {
    const tool = new CreateProjectTaskTool(pmService as any);

    const result = await tool.execute({ projectId: 3, title: 'T', dueDate: 'not-a-date' }, '1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('dueDate');
    expect(pmService.createTask).not.toHaveBeenCalled();
  });

  it('rejects an invalid projectId without calling the service', async () => {
    const tool = new CreateProjectTaskTool(pmService as any);

    const result = await tool.execute({ projectId: 'x', title: 'T' }, '1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('projectId');
    expect(pmService.createTask).not.toHaveBeenCalled();
  });
});
