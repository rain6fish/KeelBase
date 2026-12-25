// SPDX-License-Identifier: Apache-2.0

/**
 * 查询拜访计划工具 — query_site_visit_requests（只读）
 *
 * 按 userId 限定数据范围（本人数据）；EASY-2 自动生成。
 */

import { AiTool, ToolDefinition, ToolParameter, ToolResult } from '../interfaces/tool.interface';

interface SiteVisitRequestsServiceLike {
  findAll(userId: number, q?: string, customerId?: number): Promise<any[]>;
}

export class QuerySiteVisitRequestsTool implements AiTool {
  readonly name = 'query_site_visit_requests';
  readonly scopeBasis = 'own' as const;
  readonly description = '查询拜访计划列表（本人数据，可按客户收窄）。用户问"有哪些拜访计划"或"某客户有哪些拜访"时使用。';
  readonly parameters: ToolParameter[] = [
    { name: 'keyword', type: 'string', description: '关键字（可选）', required: false },
    { name: 'customerId', type: 'number', description: '客户 ID（可选，按客户收窄）', required: false },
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
            keyword: { type: 'string', description: '关键字（可选）' },
            customerId: { type: 'number', description: '客户 ID（可选，按客户收窄）' },
          },
        },
      },
    };
  }

  async execute(args: Record<string, unknown>, userId: string): Promise<ToolResult> {
    try {
      const keyword = typeof args.keyword === 'string' ? args.keyword : undefined;
      const customerId =
        typeof args.customerId === 'number' && Number.isInteger(args.customerId) && args.customerId > 0
          ? args.customerId
          : undefined;
      const items = await this.site_visit_requestsService.findAll(Number(userId), keyword, customerId);
      const data = items.map((item) => {
        const o: Record<string, unknown> = { id: item.id };
        o.title = item.title;
        o.visitDate = item.visitDate;
        o.note = item.note;
        o.status = item.status;
        o.customerId = item.customerId;
        o.attachments = item.attachments;
        return o;
      });
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}
