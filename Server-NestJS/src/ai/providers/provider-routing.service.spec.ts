// SPDX-License-Identifier: Apache-2.0

import { ProviderRoutingService } from './provider-routing.service';
import { LlmProviderFactory } from './provider-factory';

/**
 * Provider 路由与回退单测（阶段 3 第六刀从 ai.service.spec.ts 整段搬来，**断言一字未改**，
 * 仅调用形改为本服务；resolve 的形参也只留了它真正读的 provider 名）。
 */
describe('ProviderRoutingService（路由与回退）', () => {
  let routing: ProviderRoutingService;
  let mockProviderFactory: jest.Mocked<LlmProviderFactory>;
  let mockProvider: jest.Mocked<{
    name: string;
    displayName: string;
    availableModels: string[];
    isOpenAICompatible: jest.Mock;
    generate: jest.Mock;
    stream: jest.Mock;
  }>;

  beforeEach(() => {
    mockProvider = {
      name: 'deepseek',
      displayName: 'DeepSeek',
      availableModels: ['deepseek-v4-flash'],
      isOpenAICompatible: jest.fn().mockReturnValue(true),
      generate: jest.fn(),
      stream: jest.fn(),
    };
    mockProviderFactory = {
      getProvider: jest.fn().mockReturnValue(mockProvider),
      getAllProviders: jest.fn().mockReturnValue([]),
      register: jest.fn(),
      registerCustom: jest.fn(),
    } as any;
    routing = new ProviderRoutingService(mockProviderFactory as any, 'deepseek');
  });

    it('streamWithProviderFallback：主 provider 未配置回退下一个', async () => {
      mockProviderFactory.getProvider.mockImplementation((name: string) => {
        if (name === 'broken') throw new Error('not configured');
        return mockProvider;
      });
      async function* s() { yield { type: 'text' as const, content: 'ok' }; yield { type: 'done' as const }; }
      mockProvider.stream.mockReturnValue(s());

      const chunks: any[] = [];
      for await (const c of routing.streamWithProviderFallback({
        chain: ['broken', 'deepseek'],
        messages: [{ role: 'user', content: 'x' }],
        tools: [],
        model: 'm',
      })) {
        chunks.push(c);
      }
      expect(chunks.some((c) => c.type === 'text' && c.content === 'ok')).toBe(true);
      expect(mockProvider.stream).toHaveBeenCalledTimes(1); // 只在 deepseek 上调用
    });

    it('streamWithProviderFallback：产出内容后遇 error 透传并停止（不回退）', async () => {
      mockProviderFactory.getProvider.mockReturnValue(mockProvider);
      async function* s() {
        yield { type: 'text' as const, content: 'partial' };
        yield { type: 'error' as const, error: 'boom' };
      }
      mockProvider.stream.mockReturnValue(s());

      const chunks: any[] = [];
      for await (const c of routing.streamWithProviderFallback({
        chain: ['deepseek'],
        messages: [],
        tools: [],
        model: 'm',
      })) {
        chunks.push(c);
      }
      expect(chunks.some((c) => c.type === 'text')).toBe(true);
      expect(chunks.some((c) => c.type === 'error')).toBe(true);
      expect(mockProvider.stream).toHaveBeenCalledTimes(1);
    });

  describe('resolveProvider（Fallback 链）', () => {
    it('默认 provider 可用 → 直接返回', () => {
      const r = routing.resolve();
      expect(r.providerName).toBe('deepseek');
      expect(r.provider).toBe(mockProvider);
    });

    it('主 provider 抛错 → 回退链下一个', () => {
      mockProviderFactory.getProvider.mockImplementation((name: string) => {
        if (name === 'deepseek') throw new Error('not configured');
        return mockProvider;
      });
      const r = routing.resolve('deepseek');
      expect(r.providerName).toBe('qwen');
      expect(r.provider).toBe(mockProvider);
    });

    it('链上全部抛错 → throw 汇总错误', () => {
      mockProviderFactory.getProvider.mockImplementation(() => { throw new Error('down'); });
      let caught: unknown;
      try {
        routing.resolve('openai');
      } catch (e) {
        caught = e;
      }
      expect(caught).toMatchObject({ errorCode: 'LLM_UNAVAILABLE' });
    });

    it('anthropic 可用 → 返回 anthropic（FALLBACK 链含降级）', () => {
      const r = routing.resolve('anthropic');
      expect(r.providerName).toBe('anthropic');
      expect(r.provider).toBe(mockProvider);
    });

    it('gemini 可用 → 返回 gemini', () => {
      const r = routing.resolve('gemini');
      expect(r.providerName).toBe('gemini');
      expect(r.provider).toBe(mockProvider);
    });
});

describe('demo 兜底只在「一个真实模型都没配」时出现（BL-126）', () => {
  const demo = { name: 'demo' } as any;

  it('没有任何真实 provider → 回退链保留 demo', () => {
    expect(routing.fallbackChain('deepseek')).toEqual(['deepseek', 'qwen', 'openai', 'demo']);
  });

  it('已配真实 provider → 回退链去掉 demo（连不上不能回落成「没配」那句话）', () => {
    mockProviderFactory.getAllProviders.mockReturnValue([mockProvider, demo] as any);
    expect(routing.fallbackChain('deepseek')).toEqual(['deepseek', 'qwen', 'openai']);
  });

  it('只注册了 ollama（docker 无条件注入 OLLAMA_BASE_URL）→ 仍保留 demo，零配置演示不受影响', () => {
    mockProviderFactory.getAllProviders.mockReturnValue([{ name: 'ollama' }, demo] as any);
    expect(routing.fallbackChain('deepseek')).toEqual(['deepseek', 'qwen', 'openai', 'demo']);
  });

  it('点名要用 demo → 仍就是 demo 自己，不受真实 provider 影响', () => {
    mockProviderFactory.getAllProviders.mockReturnValue([mockProvider, demo] as any);
    expect(routing.fallbackChain('demo')).toEqual(['demo']);
  });

  it('全部 provider 失败时，客户端拿到的是调用方给的读者话术，不是 provider 名与配置缺口', async () => {
    mockProviderFactory.getProvider.mockImplementation((name: string) => {
      if (name === 'deepseek') throw new Error('Provider "deepseek" is not configured');
      return mockProvider;
    });
    mockProvider.stream.mockReturnValue(
      (async function* () {
        yield { type: 'error' as const, error: 'still down' };
      })(),
    );

    const chunks: any[] = [];
    for await (const c of routing.streamWithProviderFallback({
      chain: ['deepseek'],
      messages: [],
      tools: [],
      model: 'm',
      failureMessage: 'AI 服务暂时连不上，请稍后重试。',
    })) {
      chunks.push(c);
    }
    const last = chunks[chunks.length - 1];
    expect(last.type).toBe('error');
    expect(last.error).toBe('AI 服务暂时连不上，请稍后重试。');
    expect(last.error).not.toMatch(/not configured|未配置|All providers failed/);
  });
});
});
