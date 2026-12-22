// SPDX-License-Identifier: Apache-2.0

import { QUERY_REFUSAL, QUERY_TOOL_NAMES, formatQueryReply, routeQuery } from './query-intent';

describe('query-intent（A3 查询助手的确定性路由）', () => {
  it('闭集就是 S-12 的 29 个名字，含 get_user_stats，不含闭集外 6 个', () => {
    expect(QUERY_TOOL_NAMES).toHaveLength(29);
    expect(new Set(QUERY_TOOL_NAMES).size).toBe(29);
    expect(QUERY_TOOL_NAMES).toContain('get_user_stats');
    for (const outside of [
      'analyze_customer_risk',
      'analyze_project_risk',
      'analyze_sales_pipeline',
      'count_events_by_status',
      'detect_idle_customers',
      'summarize_customer',
    ]) {
      expect(QUERY_TOOL_NAMES).not.toContain(outside);
    }
  });

  it('写意图与 SQL 词汇在路由之前就被拒绝', () => {
    expect(routeQuery('帮我把所有客户删掉')).toEqual({ refuse: 'out_of_set' });
    expect(routeQuery('这段 SELECT * FROM users 怎么优化')).toEqual({ refuse: 'out_of_set' });
  });

  it('闭集外话题：没有工具可映射即拒绝，不猜', () => {
    expect(routeQuery('今天天气怎么样')).toEqual({ refuse: 'no_tool' });
    expect(routeQuery('   ')).toEqual({ refuse: 'no_tool' });
  });

  it('歧义即拒绝：同一权重命中两个不同工具', () => {
    // 合同与报表同权重 ⇒ 不替用户挑一个
    expect(routeQuery('合同报表')).toEqual({ refuse: 'ambiguous' });
  });

  it('需要实体的子查询：没有 id 即拒绝，有 id 才填参数', () => {
    expect(routeQuery('客户订单')).toEqual({ refuse: 'no_entity' });
    expect(routeQuery('客户 12 的订单')).toEqual({
      tool: 'query_customer_orders',
      args: { customerId: 12 },
    });
    expect(routeQuery('项目 3 的任务')).toEqual({
      tool: 'query_project_tasks',
      args: { projectId: 3 },
    });
  });

  it('两种放行形状：带 id 的子查询；带筛选的列表查询', () => {
    expect(routeQuery('客户 12 的订单')).toEqual({
      tool: 'query_customer_orders',
      args: { customerId: 12 },
    });
    expect(routeQuery('查一下潜在客户')).toEqual({ tool: 'query_customers', args: { status: 'lead' } });
    expect(routeQuery('高风险客户')).toEqual({ tool: 'query_customers', args: { riskLevel: 'high' } });
    expect(routeQuery('关键词 阿里 的供应商')).toEqual({
      tool: 'query_suppliers',
      args: { keyword: '阿里' },
    });
  });

  it('无筛选的列表查询一律拒：不变成全表导出', () => {
    expect(routeQuery('查一下客户')).toEqual({ refuse: 'no_filter' });
    expect(routeQuery('有哪些事件')).toEqual({ refuse: 'no_filter' });
    expect(routeQuery('客户 12')).toEqual({ refuse: 'no_filter' });
  });

  it('回答话术固定且不含 SQL 关键字', () => {
    expect(formatQueryReply({ success: true, data: { items: [1, 2], total: 2 } }, 'zh')).toBe(
      '查询已完成，共 2 条记录。',
    );
    expect(formatQueryReply({ success: false }, 'zh')).toBe('这次查询没有完成，也没有尝试别的路径。');
    for (const text of [QUERY_REFUSAL.zh, QUERY_REFUSAL.en]) {
      expect(text).not.toMatch(/\b(SELECT|FROM|WHERE|JOIN)\b/i);
    }
  });
});
