// SPDX-License-Identifier: Apache-2.0

import { CreateLeaveRequestTool } from './create-leave_requests.tool';

describe('CreateLeaveRequestTool', () => {
  const mockService = { create: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should have name and require confirmation + verified email', () => {
    const tool = new CreateLeaveRequestTool(mockService as any);
    expect(tool.name).toBe('create_leave_request');
    expect(tool.requiresConfirmation).toBe(true);
    expect(tool.permissions.requireVerifiedEmail).toBe(true);
  });

  it('should build a valid tool definition', () => {
    const tool = new CreateLeaveRequestTool(mockService as any);
    const def = tool.toToolDefinition();
    expect(def.function.name).toBe('create_leave_request');
    expect(def.function.parameters).toBeDefined();
  });

  it('should create and return id + first field', async () => {
    mockService.create.mockResolvedValue({ id: 7, requestNo: 'sample' });
    const tool = new CreateLeaveRequestTool(mockService as any);

    const result = await tool.execute({ requestNo: 'sample' }, '1');

    expect(mockService.create).toHaveBeenCalledWith(expect.objectContaining({ requestNo: 'sample' }), 1);
    expect(result).toEqual({ success: true, data: { id: 7, requestNo: 'sample' } });
  });

  it('should reject an invalid startDate/endDate without calling the service', async () => {
    const tool = new CreateLeaveRequestTool(mockService as any);

    const badStart = await tool.execute(
      { requestNo: 'sample', startDate: 'not-a-date', endDate: '2026-08-10' },
      '1',
    );
    const badEnd = await tool.execute(
      { requestNo: 'sample', startDate: '2026-08-10', endDate: 'not-a-date' },
      '1',
    );

    expect(badStart.success).toBe(false);
    expect(badStart.error).toContain('startDate');
    expect(badEnd.success).toBe(false);
    expect(badEnd.error).toContain('endDate');
    expect(mockService.create).not.toHaveBeenCalled();
  });

  it('should return error when service throws', async () => {
    mockService.create.mockRejectedValue(new Error('boom'));
    const tool = new CreateLeaveRequestTool(mockService as any);

    const result = await tool.execute({}, '1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('boom');
  });
});
