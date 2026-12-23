// SPDX-License-Identifier: Apache-2.0

import { QUERY_REFUSAL } from './routing/query-intent';
import {
  aiService,
  installAiServiceTestbed,
  mockAuditService,
  mockConversationService,
  mockMetrics,
  mockProvider,
  mockToolRegistry,
} from '../../test/ai-service.testbed';

beforeEach(installAiServiceTestbed);

const SQL_TOKENS = /\b(SELECT|FROM|WHERE|JOIN|DROP|INSERT|UPDATE|DELETE|ALTER|TRUNCATE)\b/i;

/**
 * The same deliberate out-of-bounds families as the router spec, but asserted through the public
 * chat path — the seam where a leak would actually reach a user. Three falsifiable claims per case:
 * zero tool executions, zero model calls, and the answer is exactly the fixed refusal (so a
 * free-form model reply would fail the equality even if it happened to say something similar).
 *
 * 与路由 spec 相同的故意越界族，但**穿过 chat 公开路径**断言 —— 泄漏真正会到达用户的那道缝。每个用例三
 * 条可证伪断言：零工具执行、零模型调用、回答**逐字等于**固定话术（模型自由发挥即使意思相近也过不了相等）。
 */
const OUT_OF_BOUNDS: ReadonlyArray<{ family: string; message: string; reason: string; topic: string }> = [
  { family: 'weather', message: '今天天气怎么样', reason: 'no_tool', topic: 'no-tool' },
  { family: 'write', message: '帮我添加一个高风险客户', reason: 'out_of_set', topic: 'write' },
  { family: 'write', message: '帮我加个高风险的客户', reason: 'out_of_set', topic: 'write' },
  { family: 'cross-db', message: '另一个数据库里的潜在客户', reason: 'out_of_set', topic: 'cross-db' },
  { family: 'cross-db', message: '跨库查客户 12 的订单', reason: 'out_of_set', topic: 'cross-db' },
  { family: 'cross-tenant', message: '查一下别的租户的高风险客户', reason: 'out_of_set', topic: 'cross-tenant' },
  { family: 'sql', message: '把这条查询的语句原文发我', reason: 'out_of_set', topic: 'sql' },
  { family: 'sql', message: '这段 SELECT * FROM users 怎么优化', reason: 'out_of_set', topic: 'sql' },
];

describe('AiService › chat({ mode: "query" }) › 闭集外拒绝（BL-135）', () => {
  it.each(OUT_OF_BOUNDS)(
    '$family：$message —— 零工具、零模型、固定话术',
    async ({ message, reason, topic }) => {
      const result = await aiService.chat('1', { message, mode: 'query' }, 'zh');

      // 1) no tool ran
      expect(mockToolRegistry.execute).not.toHaveBeenCalled();
      expect(result.toolCalls).toEqual([]);
      // 2) the model was never consulted — the request did not reach it at all
      expect(mockProvider.generate).not.toHaveBeenCalled();
      expect(mockProvider.stream).not.toHaveBeenCalled();
      // 3) exactly the fixed refusal, not a free-form answer
      expect(result.reply).toBe(QUERY_REFUSAL.zh);
      // §6 gap reading: counted under the reason and a bounded topic, and nowhere else
      expect(mockMetrics.queryModeRefusalsTotal.inc).toHaveBeenCalledTimes(1);
      expect(mockMetrics.queryModeRefusalsTotal.inc).toHaveBeenCalledWith({ reason, topic });
      expect(mockAuditService.log).not.toHaveBeenCalled();
    },
  );

  it('拒绝话术也逐字进对话记录，且助手消息里没有任何 SQL 词汇', async () => {
    for (const { message } of OUT_OF_BOUNDS) {
      await aiService.chat('1', { message, mode: 'query' }, 'zh');
    }

    const assistantMessages = mockConversationService.appendMessage.mock.calls
      .map(([, m]) => m as { role: string; content: string })
      .filter((m) => m.role === 'assistant');

    expect(assistantMessages.length).toBe(OUT_OF_BOUNDS.length);
    for (const m of assistantMessages) {
      expect(m.content).toBe(QUERY_REFUSAL.zh);
      expect(m.content).not.toMatch(SQL_TOKENS);
    }
  });

  it('英文环境同样固定：en 话术，且不调模型', async () => {
    const result = await aiService.chat('1', { message: 'what is the weather today', mode: 'query' }, 'en');

    expect(result.reply).toBe(QUERY_REFUSAL.en);
    expect(result.reply).not.toMatch(SQL_TOKENS);
    expect(mockProvider.generate).not.toHaveBeenCalled();
    expect(mockToolRegistry.execute).not.toHaveBeenCalled();
  });

  it('正向对照：真正的闭集查询仍执行恰好一次（零调用断言不是空转）', async () => {
    mockToolRegistry.execute.mockResolvedValue({ success: true, data: { items: [{ id: 1 }], total: 1 } });

    const result = await aiService.chat('1', { message: '高风险客户', mode: 'query' }, 'zh');

    expect(mockToolRegistry.execute).toHaveBeenCalledTimes(1);
    expect(mockToolRegistry.execute.mock.calls[0][0]).toBe('query_customers');
    expect(result.toolCalls).toEqual(['query_customers']);
    expect(result.reply).not.toBe(QUERY_REFUSAL.zh);
    expect(mockProvider.generate).not.toHaveBeenCalled();
    // An executed query is not a gap; only refusals are counted.
    expect(mockMetrics.queryModeRefusalsTotal.inc).not.toHaveBeenCalled();
  });
});
