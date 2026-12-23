// SPDX-License-Identifier: Apache-2.0

/**
 * 创建拜访计划工具 — create_site_visit_request（写操作，需人工确认）
 *
 * EASY-2 自动生成：requiresConfirmation + requireVerifiedEmail（HS-2/HS-6）；
 * 幂等与撤销由 AiToolEffectsService 处理（resultType: site_visit_request）。
 */

import { AiTool, ToolDefinition, ToolParameter, ToolResult } from '../interfaces/tool.interface';
import { dateArgError } from './date-arg';

interface SiteVisitRequestsServiceLike {
  create(dto: any, userId: number): Promise<any>;
}

export class CreateSiteVisitRequestTool implements AiTool {
  readonly name = 'create_site_visit_request';
  readonly riskLevel = 'R3';
  readonly requiresConfirmation = true;
  readonly permissions = { requireVerifiedEmail: true };
  readonly description = '创建拜访计划（标题、拜访日期、备注、状态、customerId）。这是写操作，系统会弹出确认框，用户确认后才真正创建。';
  readonly parameters: ToolParameter[] = [
    { name: 'title', type: 'string', description: '标题', required: true },
    { name: 'visitDate', type: 'string', description: '拜访日期', required: false },
    { name: 'note', type: 'string', description: '备注', required: false },
    { name: 'status', type: 'string', description: '状态', required: true,
      enum: ['planned', 'done', 'cancelled'] },
    { name: 'customerId', type: 'number', description: 'customerId', required: false },
  ];

  constructor(private readonly site_visit_requestsService: SiteVisitRequestsServiceLike) {}

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description: this.description,
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '标题' },
            visitDate: { type: 'string', description: '拜访日期' },
            note: { type: 'string', description: '备注' },
            status: { type: 'string', description: '状态', enum: ['planned', 'done', 'cancelled'] },
            customerId: { type: 'number', description: 'customerId' },
          },
          required: ['title', 'status'],
        },
      },
    };
  }

  async execute(args: Record<string, unknown>, userId: string): Promise<ToolResult> {
    const badVisitDate = dateArgError('visitDate', args.visitDate);
    if (badVisitDate) return { success: false, error: badVisitDate };

    try {
      const dto: Record<string, unknown> = {};
        if (args.title !== undefined) dto.title = args.title as any;
        if (args.visitDate !== undefined) dto.visitDate = args.visitDate as any;
        if (args.note !== undefined) dto.note = args.note as any;
        if (args.status !== undefined) dto.status = args.status as any;
        if (args.customerId !== undefined) dto.customerId = args.customerId as any;
      const entity = await this.site_visit_requestsService.create(dto, Number(userId));
      return { success: true, data: { id: entity.id, title: entity.title } };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}
