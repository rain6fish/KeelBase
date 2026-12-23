// SPDX-License-Identifier: Apache-2.0

/**
 * 创建待办工具 — create_todo
 *
 * 写操作：需用户人工确认后执行（requiresConfirmation = true）。
 */

import { AiTool, ToolDefinition, ToolParameter, ToolResult } from '../interfaces/tool.interface';

interface TodosServiceLike {
  create(dto: any, userId: number): Promise<any>;
}

/**
 * Validate `dueDate` before anything is written. The HTTP endpoint has class-validator behind it, but
 * the AI tool entry has no such layer: an unparseable string becomes an Invalid Date that SQLite
 * accepts and stores as NaN. A value that is present must parse; absent (undefined / null) is fine.
 *
 * 在写入任何东西之前校验 `dueDate`。HTTP 端点背后有 class-validator，AI 工具入口没有这一层：无法
 * 解析的字符串会变成 Invalid Date，SQLite 照收并把它存成 NaN。有值就必须可解析；缺席（undefined /
 * null）不算错误。
 */
function dueDateError(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    return 'dueDate 无效：需为 ISO 8601 日期/时间字符串（如 2026-08-10T18:00:00Z）';
  }
  if (Number.isNaN(new Date(value).getTime())) {
    return 'dueDate 无效：需为可解析的 ISO 8601 日期/时间（如 2026-08-10T18:00:00Z）';
  }
  return null;
}

export class CreateTodoTool implements AiTool {
  readonly name = 'create_todo';
  readonly requiresConfirmation = true;
  readonly permissions = { requireVerifiedEmail: true };
  readonly description =
    '创建待办。用户明确要求"添加/创建待办、任务、TODO"时使用。' +
    '这是写操作，系统会弹出确认框，用户确认后才真正创建。';
  readonly parameters: ToolParameter[] = [
    {
      name: 'title',
      type: 'string',
      description: '待办标题',
      required: true,
    },
    {
      name: 'description',
      type: 'string',
      description: '待办描述（可选）',
      required: false,
    },
    {
      name: 'dueDate',
      type: 'string',
      description: '截止时间，ISO 8601（可选）',
      required: false,
    },
    {
      name: 'completed',
      type: 'boolean',
      description: '是否已完成（可选，默认 false）',
      required: false,
    },
  ];

  constructor(private readonly todosService: TodosServiceLike) {}

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description: this.description,
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '待办标题' },
            description: { type: 'string', description: '待办描述' },
            dueDate: { type: 'string', description: '截止时间 ISO 8601' },
            completed: { type: 'boolean', description: '是否已完成' },
          },
          required: ['title'],
        },
      },
    };
  }

  async execute(
    args: Record<string, unknown>,
    userId: string,
  ): Promise<ToolResult> {
    // Reject bad input at the entry so the repository is never reached; sibling tools report input
    // errors the same way (a readable failure result, not a thrown stack).
    // 在入口拒绝坏输入，仓储因此不会被触达；兄弟工具对输入错误的报法相同（可读的失败结果，而非抛出的堆栈）。
    const badDueDate = dueDateError(args.dueDate);
    if (badDueDate) {
      return { success: false, error: badDueDate };
    }

    try {
      const dto: Record<string, unknown> = {};
      for (const key of ['title', 'description', 'dueDate', 'completed'] as const) {
        if (args[key] !== undefined) {
          dto[key] = args[key];
        }
      }

      const todo = await this.todosService.create(dto, Number(userId));
      return {
        success: true,
        data: { id: todo.id, title: todo.title },
      };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  }
}
