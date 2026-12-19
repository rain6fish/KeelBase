// SPDX-License-Identifier: Apache-2.0

/**
 * 查询拜访计划工具 — query_site_visit_requests（只读）
 *
 * 按 userId 限定数据范围（本人数据）；EASY-2 自动生成。
 */

import { AiTool, ToolDefinition, ToolParameter, ToolResult } from '../interfaces/tool.interface';

interface SiteVisitRequestsServiceLike {
  findAll(userId: number, q?: string): Promise<any[]>;
}

export class QuerySiteVisitRequestsTool implements AiTool {
  readonly name = 'query_site_visit_requests';
  readonly description = '查询拜访计划列表（本人数据）。用户问"有哪些拜访计划"时使用。';
  readonly parameters: ToolParameter[] = [
    { name: 'keyword', type: 'string', description: '关键字（可选）', required: false },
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
          },
        },
      },
    };
  }

  async execute(args: Record<string, unknown>, userId: string): Promise<ToolResult> {
    try {
      const keyword = typeof args.keyword === 'string' ? args.keyword : undefined;
      const items = await this.site_visit_requestsService.findAll(Number(userId), keyword);
      const data = items.map((item) => {
        const o: Record<string, unknown> = { id: item.id };
        o.title = item.title;
        o.visitDate = item.visitDate;
        o.note = item.note;
        o.status = item.status;
        o.customerId = item.customerId;
        return o;
      });
      return { success: true, data };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}
