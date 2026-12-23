// SPDX-License-Identifier: Apache-2.0

import { CreateSiteVisitRequestTool } from './create-site_visit_requests.tool';

describe('CreateSiteVisitRequestTool', () => {
  const mockService = { create: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should have name and require confirmation + verified email', () => {
    const tool = new CreateSiteVisitRequestTool(mockService as any);
    expect(tool.name).toBe('create_site_visit_request');
    expect(tool.requiresConfirmation).toBe(true);
    expect(tool.permissions.requireVerifiedEmail).toBe(true);
  });

  it('should build a valid tool definition', () => {
    const tool = new CreateSiteVisitRequestTool(mockService as any);
    const def = tool.toToolDefinition();
    expect(def.function.name).toBe('create_site_visit_request');
    expect(def.function.parameters).toBeDefined();
  });

  it('should create and return id + first field', async () => {
    mockService.create.mockResolvedValue({ id: 7, title: 'sample' });
    const tool = new CreateSiteVisitRequestTool(mockService as any);

    const result = await tool.execute({ title: 'sample' }, '1');

    expect(mockService.create).toHaveBeenCalledWith(expect.objectContaining({ title: 'sample' }), 1);
    expect(result).toEqual({ success: true, data: { id: 7, title: 'sample' } });
  });

  it('should reject an invalid visitDate without calling the service', async () => {
    const tool = new CreateSiteVisitRequestTool(mockService as any);

    const result = await tool.execute({ title: 'sample', visitDate: 'not-a-date' }, '1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('visitDate');
    expect(mockService.create).not.toHaveBeenCalled();
  });

  it('should return error when service throws', async () => {
    mockService.create.mockRejectedValue(new Error('boom'));
    const tool = new CreateSiteVisitRequestTool(mockService as any);

    const result = await tool.execute({}, '1');

    expect(result.success).toBe(false);
    expect(result.error).toBe('boom');
  });
});
