// SPDX-License-Identifier: Apache-2.0

import { QUERY_REFUSAL } from './routing/query-intent';
import {
  aiService,
  installAiServiceTestbed,
  mockAuditService,
  mockProvider,
  mockTool,
  mockToolRegistry,
} from '../../test/ai-service.testbed';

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
    mockToolRegistry.getTool.mockReturnValue(
      mockTool({ name: 'query_customer_orders', scopeBasis: 'descriptor' }),
    );

    const result = await aiService.chat('1', { message: '客户 12 的订单', mode: 'query' }, 'zh');

    expect(mockToolRegistry.execute).toHaveBeenCalledTimes(1);
    expect(mockToolRegistry.execute.mock.calls[0][0]).toBe('query_customer_orders');
    expect(mockProvider.generate).not.toHaveBeenCalled();
    expect(result.toolCalls).toEqual(['query_customer_orders']);
    expect(result.reply).toContain('范围依据：角色数据范围');
  });

  it('回答里的范围依据取自工具的 scopeBasis 声明，换声明就换词', async () => {
    mockToolRegistry.execute.mockResolvedValue({ success: true, data: { items: [], total: 0 } });
    mockToolRegistry.getTool.mockReturnValue(mockTool({ name: 'query_suppliers', scopeBasis: 'own' }));

    const own = await aiService.chat('1', { message: '供应商 名称：华', mode: 'query' }, 'zh');
    expect(own.reply).toContain('范围依据：本人数据');

    mockToolRegistry.getTool.mockReturnValue(mockTool({ name: 'query_suppliers', scopeBasis: 'org' }));
    const org = await aiService.chat('1', { message: '供应商 名称：华', mode: 'query' }, 'zh');
    expect(org.reply).toContain('范围依据：本组织');
    expect(org.reply).not.toContain('角色数据范围');
  });

  it('范围依据只进回答：审计行不新增 scopeBasis 字段', async () => {
    mockToolRegistry.execute.mockResolvedValue({ success: true, data: { items: [], total: 0 } });
    mockToolRegistry.getTool.mockReturnValue(mockTool({ name: 'query_suppliers', scopeBasis: 'own' }));

    await aiService.chat('1', { message: '供应商 名称：华', mode: 'query' }, 'zh');

    const row = mockAuditService.log.mock.calls.at(-1)?.[0];
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty('scopeBasis');
  });

  it('缺省（不传 mode）仍走模型：默认路径未被改变', async () => {
    mockProvider.generate.mockResolvedValue({ content: 'ok' });

    await aiService.chat('1', { message: '你好' });

    expect(mockProvider.generate).toHaveBeenCalled();
  });
});
