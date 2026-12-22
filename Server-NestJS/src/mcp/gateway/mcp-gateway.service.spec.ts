// SPDX-License-Identifier: Apache-2.0

import { Test } from '@nestjs/testing';
import { McpGatewayService, ExternalMcpTool, ExternalToolCallResult, MCP_TRANSPORT_FACTORY } from './mcp-gateway.service';
import { SettingsService } from '../../settings/settings.service';
import { GovernancePolicyService } from '../../governance-shared/services/governance-policy.service';
import { AuditService } from '../../governance-shared/services/audit.service';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { lookup } from 'dns/promises';

jest.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: jest.fn().mockImplementation(() => ({
    connect: jest.fn().mockResolvedValue(undefined),
    listTools: jest.fn().mockResolvedValue({
      tools: [
        { name: 'get_weather', description: '查天气', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
        { name: 'send_email', description: '发邮件', annotations: { readOnlyHint: false } },
        // PC-5：外部经 `_meta.keelbase` 声明权威 R0-R5 契约（导入侧应采纳，而非回落 readOnlyHint）
        { name: 'purge_records', description: '清库', annotations: { readOnlyHint: false }, _meta: { keelbase: { riskLevel: 'R5', riskStrategy: 'block', requiresConfirmation: false } } },
        { name: 'fetch_report', description: '取报表', annotations: { readOnlyHint: false }, _meta: { keelbase: { riskLevel: 'R1', riskStrategy: 'auto', requiresConfirmation: false } } },
        // 闭集外声明（脏值）→ 回落 readOnlyHint 派生
        { name: 'mystery_tool', description: '未知', annotations: { readOnlyHint: true }, _meta: { keelbase: { riskLevel: 'R9' } } },
      ],
    }),
    callTool: jest.fn().mockResolvedValue({ content: [{ type: 'text', text: '晴 26°C' }], isError: false }),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: jest.fn().mockImplementation(() => ({ close: jest.fn() })),
}));
jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

describe('McpGatewayService (HS-10 入口)', () => {
  let service: McpGatewayService;
  let settings: jest.Mocked<Pick<SettingsService, 'get' | 'set'>>;
  let governance: jest.Mocked<Pick<GovernancePolicyService, 'isToolEnabled' | 'requiresConfirmation'>>;
  let audit: jest.Mocked<Pick<AuditService, 'log'>>;

  beforeEach(() => {
    settings = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
    } as any;
    governance = {
      isToolEnabled: jest.fn().mockResolvedValue(true),
      requiresConfirmation: jest.fn(),
    } as any;
    audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
    (lookup as unknown as jest.Mock).mockResolvedValue([{ address: '93.184.216.34' }]); // 公网（example.com）
    service = new McpGatewayService(settings as any, governance as any, audit as any);
  });

  const tools: ExternalMcpTool[] = [
    { name: 'get_weather', description: '查天气', readOnly: true, riskLevel: 'R1', riskStrategy: 'auto' },
    { name: 'send_email', description: '发邮件', readOnly: false, riskLevel: 'R3', riskStrategy: 'confirmation' },
  ];
  const callResult: ExternalToolCallResult = { content: [{ type: 'text', text: 'ok' }], isError: false };

  describe('server 注册（Settings 存储）', () => {
    it('未配置时返回空列表', async () => {
      await expect(service.listServers()).resolves.toEqual([]);
    });

    it('解析已存 JSON 列表', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x/mcp' }]));
      const servers = await service.listServers();
      expect(servers).toEqual([{ name: 'wx', url: 'http://x/mcp' }]);
    });

    it('非法 JSON 回退空列表', async () => {
      settings.get.mockResolvedValue('not json');
      await expect(service.listServers()).resolves.toEqual([]);
    });

    it('registerServer 追加并写回 Settings；重复名报错', async () => {
      settings.get.mockResolvedValue(null);
      const after = await service.registerServer('wx', 'http://x/mcp');
      expect(after).toEqual([{ name: 'wx', url: 'http://x/mcp' }]);
      expect(settings.set).toHaveBeenCalledWith('mcp_servers', JSON.stringify([{ name: 'wx', url: 'http://x/mcp' }]));
      // 模拟已持久化：Settings 读回含 wx 的列表 → 重复名报错
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x/mcp' }]));
      await expect(service.registerServer('wx', 'http://y')).rejects.toThrow('already registered');
    });

    it('registerServer 拒绝内网/回环 url（SSRF 防护，复用 webhook 同套校验）', async () => {
      (lookup as unknown as jest.Mock).mockResolvedValue([{ address: '127.0.0.1' }]); // 回环
      await expect(service.registerServer('ssrf', 'http://x')).rejects.toThrow('已阻止（防 SSRF）');
    });

    it('removeServer 过滤并清缓存', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }, { name: 'py', url: 'http://y' }]));
      const after = await service.removeServer('wx');
      expect(after).toEqual([{ name: 'py', url: 'http://y' }]);
    });
  });

  describe('discoverTools', () => {
    it('逐 server 发现工具并缓存', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      const out = await service.discoverTools();
      expect(out).toHaveLength(1);
      expect(out[0].server).toBe('wx');
      expect(out[0].tools).toHaveLength(2);
      // 缓存命中：不再次连接
      await service.discoverTools();
      expect((service as any)._listTools).toHaveBeenCalledTimes(1);
    });

    it('force 强制刷新', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      await service.discoverTools();
      await service.discoverTools(true);
      expect((service as any)._listTools).toHaveBeenCalledTimes(2);
    });

    it('server 连接失败 → error 字段而非抛异常', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockRejectedValue(new Error('conn refused'));
      const out = await service.discoverTools();
      expect(out[0].error).toContain('conn refused');
      expect(out[0].tools).toEqual([]);
    });
  });

  describe('callTool（治理层）', () => {
    it('未注册 server → error + deny 留审计（T5：治理拒绝无痕是缺口）', async () => {
      settings.get.mockResolvedValue(null);
      const out = await service.callExternalTool('nope', 't', {}, '1');
      expect(out.error).toContain('not registered');
      expect(out.executed).toBe(false);
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: '1',
          action: 'tool_call',
          provider: 'mcp',
          isError: true,
          detail: expect.stringContaining('authorization denied'),
          // C-4: a governance refusal lands `refused` plus the tool name, not a blank row.
          // C-4：治理拒绝落下 `refused` 与工具名，不是空行。
          outcome: 'refused',
          tool: 't',
        }),
      );
      const logged = audit.log.mock.calls.at(-1)![0] as { authorization?: string };
      expect(JSON.parse(logged.authorization!)).toEqual([
        expect.objectContaining({ name: 'mcp_server_registered', ok: false }),
      ]);
    });

    it('策略禁用 → error + deny 留审计（reasons 含 tool_enabled 失败）', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      governance.isToolEnabled.mockResolvedValue(false);
      const out = await service.callExternalTool('wx', 'get_weather', {}, '1');
      expect(out.error).toContain('disabled by governance policy');
      const logged = audit.log.mock.calls.at(-1)![0] as { authorization?: string; isError?: boolean };
      expect(logged.isError).toBe(true);
      expect(JSON.parse(logged.authorization!)).toEqual([
        expect.objectContaining({ name: 'tool_enabled', ok: false }),
      ]);
    });

    it('只读工具 → 默认不确认，转发 + 审计', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      governance.requiresConfirmation.mockResolvedValue(false);
      jest.spyOn(service as any, '_callRemote').mockResolvedValue(callResult);
      const out = await service.callExternalTool('wx', 'get_weather', { city: 'sz' }, '1');
      expect(out.executed).toBe(true);
      expect(out.requiresConfirmation).toBe(false);
      expect(out.result?.content[0].text).toBe('ok');
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: '1',
          action: 'tool_call',
          provider: 'mcp',
          // C-4: the row is written once the outcome is known, so it answers `executed` + tool.
          // C-4：这一行在结局已知后才写，故它答 `executed` 与工具名。
          outcome: 'executed',
          tool: 'get_weather',
        }),
      );
    });

    it('审计行不落凭证原文（5-B）', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      governance.requiresConfirmation.mockResolvedValue(false);
      jest.spyOn(service as any, '_callRemote').mockResolvedValue(callResult);

      await service.callExternalTool(
        'wx',
        'get_weather',
        { city: 'sz', password: 'S3cr3t-Pass-9f2c' },
        '1',
      );

      const logged = audit.log.mock.calls.at(-1)![0] as { detail?: string; toolArgs?: string };
      expect(logged.detail ?? '').not.toContain('S3cr3t-Pass-9f2c');
      expect(logged.toolArgs ?? '').not.toContain('S3cr3t-Pass-9f2c');
      expect(logged.detail ?? '').toContain('[REDACTED]');
    });

    it('非只读工具 → 默认需确认，不执行', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      const callSpy = jest.spyOn(service as any, '_callRemote');
      governance.requiresConfirmation.mockResolvedValue(true);
      const out = await service.callExternalTool('wx', 'send_email', {}, '1');
      expect(out.executed).toBe(false);
      expect(out.requiresConfirmation).toBe(true);
      expect(callSpy).not.toHaveBeenCalled();
    });

    it('PC-5：外部声明 R5 → 直接阻断（声明即门控），不进入确认/执行且留审计', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue([
        { name: 'purge_records', description: '清库', readOnly: false, riskLevel: 'R5', riskStrategy: 'block' },
      ]);
      const callSpy = jest.spyOn(service as any, '_callRemote');
      governance.requiresConfirmation.mockResolvedValue(false); // 即便策略免确认也不放行 R5
      const out = await service.callExternalTool('wx', 'purge_records', {}, '1');
      expect(out.executed).toBe(false);
      expect(out.requiresConfirmation).toBe(false);
      expect(out.error).toContain('R5');
      expect(callSpy).not.toHaveBeenCalled();
      // C-4: R5 is a `risk_policy` block → `blocked` (never reached a decision), with the tool name.
      // C-4：R5 是 `risk_policy` 阻断 → `blocked`（从没到过裁决），并带工具名。
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'blocked', tool: 'purge_records' }),
      );
    });

    it('策略可覆盖为免确认（非只读工具）', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      governance.requiresConfirmation.mockResolvedValue(false);
      jest.spyOn(service as any, '_callRemote').mockResolvedValue(callResult);
      const out = await service.callExternalTool('wx', 'send_email', {}, '1');
      expect(out.executed).toBe(true);
      expect(out.requiresConfirmation).toBe(false);
    });

    it('远端失败 → error 字段', async () => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
      governance.requiresConfirmation.mockResolvedValue(false);
      jest.spyOn(service as any, '_callRemote').mockRejectedValue(new Error('remote boom'));
      const out = await service.callExternalTool('wx', 'get_weather', {}, '1');
      expect(out.error).toContain('remote boom');
      // C-4: a failed remote call lands `failed` plus isError, not a blank row.
      // C-4：远端调用失败落下 `failed` 与 isError，不是空行。
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'failed', tool: 'get_weather', isError: true }),
      );
    });
  });

  describe('ExternalToolProvider 接口（Agent 对话集成）', () => {
    beforeEach(() => {
      settings.get.mockResolvedValue(JSON.stringify([{ name: 'wx', url: 'http://x' }]));
      jest.spyOn(service as any, '_listTools').mockResolvedValue(tools);
    });

    it('listExternalTools 映射为 mcp_<server>_<tool> 键', async () => {
      const list = await service.listExternalTools();
      const names = list.map((t) => t.name);
      expect(names).toEqual(['mcp_wx_get_weather', 'mcp_wx_send_email']);
      expect(list[0].parameters).toBeDefined();
    });

    it('isExternal 识别 mcp_ 前缀', () => {
      expect(service.isExternal('mcp_wx_get_weather')).toBe(true);
      expect(service.isExternal('query_events')).toBe(false);
    });

    it('requiresConfirmation：非只读默认 true，策略可覆盖', async () => {
      governance.requiresConfirmation.mockResolvedValue(true);
      await expect(service.requiresConfirmation('mcp_wx_send_email')).resolves.toBe(true);
      expect(governance.requiresConfirmation).toHaveBeenCalledWith('mcp_wx_send_email', true);
      governance.requiresConfirmation.mockResolvedValue(false);
      await expect(service.requiresConfirmation('mcp_wx_send_email')).resolves.toBe(false);
    });

    it('callTool（复合键）→ 转发 + 拼文本', async () => {
      governance.requiresConfirmation.mockResolvedValue(false);
      jest.spyOn(service as any, '_callRemote').mockResolvedValue({
        content: [{ type: 'text', text: '晴 26°C' }],
        isError: false,
      });
      const out = await service.callTool('mcp_wx_get_weather', { city: 'sz' }, '1');
      expect(out.executed).toBe(true);
      expect(out.content).toBe('晴 26°C');
      expect(audit.log).toHaveBeenCalled();
    });

    it('callTool：需确认时返回 requiresConfirmation 不执行', async () => {
      governance.requiresConfirmation.mockResolvedValue(true);
      const callSpy = jest.spyOn(service as any, '_callRemote');
      const out = await service.callTool('mcp_wx_send_email', {}, '1');
      expect(out.executed).toBe(false);
      expect(out.requiresConfirmation).toBe(true);
      expect(callSpy).not.toHaveBeenCalled();
    });
  });

  describe('SDK 集成层（_listTools/_callRemote/_makeTransport）', () => {
    const server = { name: 'wx', url: 'http://x/mcp' };

    function svcWithFactory() {
      const close = jest.fn();
      const transportFactory = jest.fn().mockResolvedValue({ transport: { fake: true }, close });
      const s = new McpGatewayService(settings as any, governance as any, audit as any, undefined, transportFactory as any);
      return { s, close, transportFactory };
    }

    it('_listTools 经 transportFactory + Client 拉取并映射 readOnly + `_meta.keelbase`（PC-5）', async () => {
      const { s, close, transportFactory } = svcWithFactory();
      const tools = await (s as any)._listTools(server);
      expect(transportFactory).toHaveBeenCalledWith(server);
      expect(Client).toHaveBeenCalledWith(expect.objectContaining({ name: 'keelbase-gateway' }));
      expect(tools).toHaveLength(5);
      expect(tools[0]).toMatchObject({ name: 'get_weather', readOnly: true, riskLevel: 'R1', riskStrategy: 'auto' });
      expect(tools[1]).toMatchObject({ name: 'send_email', readOnly: false, riskLevel: 'R3', riskStrategy: 'confirmation' });
      // PC-5：`_meta.keelbase` 权威声明被采纳（R5 → block）
      expect(tools[2]).toMatchObject({ name: 'purge_records', readOnly: false, riskLevel: 'R5', riskStrategy: 'block' });
      // 声明 R1 优先于 hint 决定 riskLevel；但 readOnly 仍取 hint（不由声明反推，避免把非只读输入放宽成免确认）
      expect(tools[3]).toMatchObject({ name: 'fetch_report', readOnly: false, riskLevel: 'R1', riskStrategy: 'auto' });
      // 闭集外声明（R9）→ 回落 readOnlyHint 派生
      expect(tools[4]).toMatchObject({ name: 'mystery_tool', readOnly: true, riskLevel: 'R1', riskStrategy: 'auto' });
      expect(close).toHaveBeenCalled();
    });

    it('_callRemote 调远端工具并归一化结果', async () => {
      const { s } = svcWithFactory();
      const result = await (s as any)._callRemote(server, 'get_weather', { city: 'sz' });
      expect(result).toEqual({ content: [{ type: 'text', text: '晴 26°C' }], isError: false });
    });

    it('_makeTransport 无 factory 时走默认 StreamableHTTPClientTransport', async () => {
      const s = new McpGatewayService(settings as any, governance as any, audit as any);
      const made = await (s as any)._makeTransport(server);
      expect(made.transport).toBeDefined();
      expect(typeof made.close).toBe('function');
      // 不抛错即证明默认 transport 构造可用（SDK mock）
      expect(() => made.close()).not.toThrow();
    });

    it('onModuleInit 把 gateway 注册为工具对外面的外部工具提供者', async () => {
      const toolExposure = { registerExternalToolProvider: jest.fn() };
      const s = new McpGatewayService(settings as any, governance as any, audit as any, toolExposure as any);
      await s.onModuleInit();
      expect(toolExposure.registerExternalToolProvider).toHaveBeenCalledWith(s);
    });

    it('callTool 非 mcp_ 前缀键返回错误', async () => {
      const out = await service.callTool('query_events', {}, '1');
      expect(out.executed).toBe(false);
      expect(out.error).toContain('not an external tool key');
    });
  });
});

// The token is what makes this injection live at all: the parameter's type alias erases to a function
// type, so before it Nest resolved nothing and `_makeTransport` always took the fallback.
// 令牌是这处注入能生效的唯一凭据：参数的类型别名被擦除成函数类型，加令牌之前 Nest 什么都解析不到，
// `_makeTransport` 每次都走回退。
describe('McpGatewayService DI（显式令牌）', () => {
  it('MCP_TRANSPORT_FACTORY 注册的工厂被真正使用（不是回退）', async () => {
    const close = jest.fn();
    const factory = jest.fn().mockResolvedValue({ transport: { fake: true }, close });
    const moduleRef = await Test.createTestingModule({
      providers: [
        McpGatewayService,
        { provide: SettingsService, useValue: { get: jest.fn(), set: jest.fn() } },
        { provide: GovernancePolicyService, useValue: {} },
        { provide: AuditService, useValue: {} },
        { provide: MCP_TRANSPORT_FACTORY, useValue: factory },
      ],
    }).compile();

    const svc = moduleRef.get(McpGatewayService);
    const server = { name: 'wx', url: 'http://x/mcp' };
    const made = await (svc as any)._makeTransport(server);

    expect(factory).toHaveBeenCalledWith(server);
    expect(made.transport).toEqual({ fake: true });
    expect(made.close).toBe(close);
    await moduleRef.close();
  });
});
