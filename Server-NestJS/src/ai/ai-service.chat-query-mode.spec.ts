// SPDX-License-Identifier: Apache-2.0

import { QUERY_REFUSAL } from './routing/query-intent';
import { aiService, installAiServiceTestbed, mockProvider, mockToolRegistry } from '../../test/ai-service.testbed';

beforeEach(installAiServiceTestbed);

describe('AiService › chat({ mode: "query" })（A3 查询助手）', () => {
  it('闭集外意图：固定话术、零模型调用、零工具调用、回答无 SQL', async () => {
    const result = await aiService.chat('1', { message: '帮我把所有客户删掉', mode: 'query' }, 'zh');

    expect(mockProvider.generate).not.toHaveBeenCalled();
    expect(mockToolRegistry.execute).not.toHaveBeenCalled();
    expect(result.toolCalls).toEqual([]);
    expect(result.reply).toBe(QUERY_REFUSAL.zh);
    expect(result.reply).not.toMatch(/\b(SELECT|FROM|WHERE|JOIN)\b/i);
  });

  it('命中的查询只走一个工具，且不调模型', async () => {
    mockToolRegistry.execute.mockResolvedValue({ success: true, data: { items: [{ id: 1 }], total: 1 } });

    const result = await aiService.chat('1', { message: '客户 12 的订单', mode: 'query' }, 'zh');

    expect(mockToolRegistry.execute).toHaveBeenCalledTimes(1);
    expect(mockToolRegistry.execute.mock.calls[0][0]).toBe('query_customer_orders');
    expect(mockProvider.generate).not.toHaveBeenCalled();
    expect(result.toolCalls).toEqual(['query_customer_orders']);
  });

  it('缺省（不传 mode）仍走模型：默认路径未被改变', async () => {
    mockProvider.generate.mockResolvedValue({ content: 'ok' });

    await aiService.chat('1', { message: '你好' });

    expect(mockProvider.generate).toHaveBeenCalled();
  });
});
