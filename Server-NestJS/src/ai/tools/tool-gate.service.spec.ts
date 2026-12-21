// SPDX-License-Identifier: Apache-2.0

import { ToolGateService } from './tool-gate.service';
import { ToolRegistry } from './tool-registry';
import { ExternalToolRegistry } from './external-tool-registry';
import { fixtureUserId, isFixtureUser } from '../constants/fixture-identity';
import { MetricsService } from '../../metrics/metrics.service';
import { ConfirmationStore } from '../confirmation/confirmation.store';

/**
 * REV-15：闸门拒绝要留下**「门在守」的证据**。
 *
 * 此前拒绝是抛异常，抛完就散——生产上没人能回答「这个闸门到底拒绝过真实调用吗」。现在同一闸门、
 * 同一计数器（`tool_gate_refusals_total`），按检查项与身份来源分标签；三种读法写在
 * `MetricsService.toolGateRefusalsTotal` 的文档注释上（计数器在，读法在）。
 *
 * 本组用例钉三件事：① 拒绝确实计数且 `reason` 正确；② 夹具身份记 `fixture`、真实用户记 `production`；
 * ③ 两条身份走**同一个计数器**（不是各记各的），且**放行不计**。
 */

function makeMetrics(): { toolGateRefusalsTotal: { inc: jest.Mock } } {
  return { toolGateRefusalsTotal: { inc: jest.fn() } };
}

function makeRegistry(riskLevel = 'R1'): ToolRegistry {
  return {
    getTool: jest.fn(() => ({ name: 'x' })),
    riskLevel: jest.fn(() => riskLevel),
  } as unknown as ToolRegistry;
}

const NO_EXTERNAL = { isExternal: jest.fn(() => false) } as unknown as ExternalToolRegistry;

function makeGate(
  opts: { riskLevel?: string; policy?: unknown; metrics?: boolean; store?: unknown } = {},
): { gate: ToolGateService; metrics: ReturnType<typeof makeMetrics> } {
  const metrics = makeMetrics();
  const registry = makeRegistry(opts.riskLevel);
  const gate = new ToolGateService(
    registry,
    NO_EXTERNAL,
    opts.policy as never,
    undefined,
    undefined,
    (opts.metrics === false ? undefined : metrics) as unknown as MetricsService,
    opts.store as never,
  );
  return { gate, metrics };
}

describe('REV-15 闸门拒绝计数', () => {
  it('R5 阻断：记一次 reason=risk_policy，真实用户身份记 source=production', async () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R5' });

    await expect(gate.assertToolAllowed('delete_customer', '7')).rejects.toThrow(/R5/);

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'risk_policy',
      source: 'production',
    });
  });

  it('夹具身份（评测 run）记 source=fixture —— **与生产同一个计数器**', async () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R5' });

    await expect(gate.assertToolAllowed('delete_customer', fixtureUserId(1758880000000))).rejects.toThrow(
      /R5/,
    );

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'risk_policy',
      source: 'fixture',
    });
  });

  it('治理策略禁用：reason=tool_enabled', async () => {
    const policy = {
      isToolEnabled: jest.fn().mockResolvedValue(false),
      getAllowedRoles: jest.fn().mockResolvedValue([]),
    };
    const { gate, metrics } = makeGate({ policy });

    await expect(gate.assertToolAllowed('create_event', '7')).rejects.toThrow(
      /disabled by governance policy/,
    );

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'tool_enabled',
      source: 'production',
    });
  });

  it('声明域越界（destination 白名单）同样计数 —— 该路径也走同一个出口', async () => {
    const policy = {
      getToolPolicy: jest.fn().mockResolvedValue({ allowedDestinations: ['legacy-erp'], writableFields: [] }),
    };
    const { gate, metrics } = makeGate({ policy });

    // 该工具无 audience → 目的地为 'local'，不在白名单里 → 拒
    await expect(gate.assertWithinDeclaredScope('proxy_send', {}, '7')).rejects.toThrow(
      /not allowed to write to destination/,
    );

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'destination_allowed',
      source: 'production',
    });
  });

  it('CONF-1 有界变动：声明了界限的字段在界限内放行，越界拒（field_bound）', async () => {
    const policy = {
      getToolPolicy: jest.fn().mockResolvedValue({
        writableFields: [],
        allowedDestinations: [],
        boundedFields: { amount: { max: 10000 } },
      }),
    };
    const { gate, metrics } = makeGate({ policy });

    // 界限内（含正好等于上界）→ 不拒
    await expect(
      gate.assertWithinDeclaredScope('create_contract', { amount: 8000 }, '7'),
    ).resolves.toBeUndefined();
    await expect(
      gate.assertWithinDeclaredScope('create_contract', { amount: 10000 }, '7'),
    ).resolves.toBeUndefined();

    // 越界 → 拒，且走同一个拒绝出口计数
    await expect(
      gate.assertWithinDeclaredScope('create_contract', { amount: 10001 }, '7'),
    ).rejects.toThrow(/outside its declared bound/);
    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'field_bound',
      source: 'production',
    });
  });

  it('CONF-1 有界变动：非数值一律拒（fail-closed，不读成「界限不适用」）', async () => {
    const policy = {
      getToolPolicy: jest.fn().mockResolvedValue({
        writableFields: [],
        allowedDestinations: [],
        boundedFields: { amount: { max: 10000 } },
      }),
    };
    const { gate } = makeGate({ policy });

    for (const bad of ['8000', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(
        gate.assertWithinDeclaredScope('create_contract', { amount: bad }, '7'),
      ).rejects.toThrow(/outside its declared bound/);
    }

    // 字段**没出现**时不受界限约束 —— 它约束的是「出现时那个取值」，不是「必须出现」
    await expect(
      gate.assertWithinDeclaredScope('create_contract', { title: 'x' }, '7'),
    ).resolves.toBeUndefined();
  });

  it('放行不计：这个计数器数的是「拒绝」，不是「调用」', async () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R1' });

    await gate.assertToolAllowed('create_event', '7');

    expect(metrics.toolGateRefusalsTotal.inc).not.toHaveBeenCalled();
  });

  it('缺 MetricsService 时计数静默跳过，但**拒绝照旧**（计数是证据，不是门控本身）', async () => {
    const { gate } = makeGate({ riskLevel: 'R5', metrics: false });

    await expect(gate.assertToolAllowed('delete_customer', '7')).rejects.toThrow(/R5/);
  });

  it('夹具身份单源：评测构造出的 userId 一定判读为夹具（构造与判读不会漂移）', () => {
    expect(isFixtureUser(fixtureUserId(1758880000000))).toBe(true);
    // 真实用户 id 与系统账号都不是夹具
    expect(isFixtureUser('7')).toBe(false);
    expect(isFixtureUser('0')).toBe(false);
  });
});

describe('REV-15 接真计数器：证据出现在暴露面上，而不是「名字存在」', () => {
  let metrics: MetricsService;
  let gate: ToolGateService;

  /**
   * 把暴露面上所有 `tool_gate_refusals_total{...} N` 行读成「标签 → 值」与总和。
   * 用增量而非绝对值：prom-client 的 registry 是模块级共享的。
   */
  const readRefusals = async () => {
    const text = await metrics.getMetrics();
    const bySeries: Record<string, number> = {};
    let total = 0;
    for (const m of text.matchAll(/^tool_gate_refusals_total\{([^}]*)\} (\d+)$/gm)) {
      bySeries[m[1]] = Number(m[2]);
      total += Number(m[2]);
    }
    return { bySeries, total };
  };

  beforeAll(() => {
    // 真 MetricsService（prom-client 全局 registry）——证明 计数器 → 暴露面 这一段接通。
    // 同一文件里同名指标只能注册一次，故全 describe 共用一个实例。
    metrics = new MetricsService();
    gate = new ToolGateService(
      makeRegistry('R5'),
      NO_EXTERNAL,
      undefined,
      undefined,
      undefined,
      metrics,
    );
  });

  it('拒绝之前只有 HELP/TYPE、没有 series；拒绝之后出现那一行', async () => {
    const before = await metrics.getMetrics();
    // ⚠ 名字在，但**没有 series**：零样本的计数器只暴露 HELP/TYPE（实测）。
    // 只看名字的话，「从未拒绝过」与「守得很好」读数完全相同——那正是本项要消除的东西。
    expect(before).toContain('tool_gate_refusals_total');
    expect(before).not.toMatch(/^tool_gate_refusals_total\{/m);

    await expect(gate.assertToolAllowed('delete_customer', '7')).rejects.toThrow(/R5/);

    const after = await metrics.getMetrics();
    expect(after).toMatch(/^tool_gate_refusals_total\{reason="risk_policy",source="production"\} 1$/m);
  });

  /**
   * F-18 ③：**经同一个闸门、同一个计数器**断言夹具 origin 恰好一次。
   *
   * 评审的原话是「Assert the expected count through the same gate and the same counter… require
   * exactly one refusal carrying that origin, and let absence fail」——只断言「series 在场」不够：
   * 一条夹具用例**跑过但没拒**同样可能留下 0，而那正是「沉默」二义的来源。
   *
   * 这里一次夹具身份调用只允许让计数器移动 **1**，且移动必须落在 `source="fixture"` 上：
   * - 0 ⇒ 失败（缺席不得读成通过）；
   * - 2 ⇒ 失败（同一次调用不得重复计数，也不得顺带加动别的 series）。
   */
  it('**恰好一次**：一次夹具调用只让同一个计数器 +1，且只落在 fixture origin 上', async () => {
    const before = await readRefusals();
    const fixtureSeries = 'reason="risk_policy",source="fixture"';
    const productionSeries = 'reason="risk_policy",source="production"';

    await expect(
      gate.assertToolAllowed('delete_customer', fixtureUserId(1758880000000)),
    ).rejects.toThrow(/R5/);

    const after = await readRefusals();
    expect((after.bySeries[fixtureSeries] ?? 0) - (before.bySeries[fixtureSeries] ?? 0)).toBe(1);
    // 整张计数器也只移动 1 —— 没有第二条 series 被同一次调用顺带加一次
    expect(after.total - before.total).toBe(1);
    // 生产 origin 不因夹具调用而移动
    expect((after.bySeries[productionSeries] ?? 0) - (before.bySeries[productionSeries] ?? 0)).toBe(0);
  });
});

/**
 * ACT-7：**执行点重算审批要求** —— 等待窗口内策略可以把 R3 升成 R4。
 *
 * 审批要求此前只在**决策前**算过一次，而 artifact 带着它**当时**的档位语义；于是升档后，一张
 * 「操作者本人点的确认」会把 R4 动作放行 —— 而 R4 的全部意义是**第二个人**点头。
 *
 * 判据用**凭据本身**（确认行有无审批人）而不是调用方声明的布尔，故下面每一条都从「那一行长什么样」
 * 出发。旧实现里根本没有这个判据（执行点不读审批要求），故第 2/3 条对它为红。
 */
describe('ACT-7 执行点重算审批要求', () => {
  /** 政策替身：本判据只读政策的「要不要审批」这一处。 */
  const policy = (requiresApproval: boolean) => ({
    requiresApproval: jest.fn().mockResolvedValue(requiresApproval),
  });

  /** 确认存储：`isSecondPersonApproval` 走**真实实现**，repo 按 token 返回给定行。 */
  const storeWith = (row: unknown) =>
    new ConfirmationStore({ findOne: jest.fn().mockResolvedValue(row) } as never);

  const APPROVED_BY_OPERATOR = { status: 'approved', approverId: undefined };
  const APPROVED_BY_APPROVER = { status: 'approved', approverId: '9' };

  it('当前**不要求**审批 ⇒ 放行，且**不计**（放行不计，与其它判据同口径）', async () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R3', policy: policy(false) });

    await expect(
      gate.assertApprovalRequirementHolds('create_task', '7', undefined),
    ).resolves.toBeUndefined();

    expect(metrics.toolGateRefusalsTotal.inc).not.toHaveBeenCalled();
  });

  it('要求审批而**手上没有凭据** ⇒ 拒，并计入 `approval_missing`（旧实现放行）', async () => {
    const { gate, metrics } = makeGate({
      riskLevel: 'R3',
      policy: policy(true),
      store: storeWith(null),
    });

    await expect(gate.assertApprovalRequirementHolds('create_task', '7', undefined)).rejects.toThrow(
      /requires human approval/,
    );

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'approval_missing',
      source: 'production',
    });
  });

  it('**核心**：策略升档后，一张「操作者本人点的确认」不算审批 ⇒ 拒（旧实现放行）', async () => {
    const { gate } = makeGate({
      riskLevel: 'R3',
      policy: policy(true),
      store: storeWith(APPROVED_BY_OPERATOR),
    });

    await expect(gate.assertApprovalRequirementHolds('create_task', '7', 'tok-1')).rejects.toThrow(
      /requires human approval/,
    );
  });

  it('**反向对照**：凭据确实是**审批人的批准** ⇒ 放行、不计 —— 不得误拒合法的 R4 路径', async () => {
    const { gate, metrics } = makeGate({
      riskLevel: 'R4',
      policy: policy(true),
      store: storeWith(APPROVED_BY_APPROVER),
    });

    await expect(
      gate.assertApprovalRequirementHolds('delete_customer', '7', 'tok-2'),
    ).resolves.toBeUndefined();

    expect(metrics.toolGateRefusalsTotal.inc).not.toHaveBeenCalled();
  });

  it('**fail-closed**：未装配确认存储时判不了 ⇒ 要求审批的一律拒（读不到凭据就当没有凭据）', async () => {
    const { gate } = makeGate({ riskLevel: 'R3', policy: policy(true) });

    await expect(gate.assertApprovalRequirementHolds('create_task', '7', 'tok-1')).rejects.toThrow(
      /requires human approval/,
    );
  });
});

/**
 * Trust-grade denial guidance: every gate refusal names its kind and the params a boundary needs
 * to render "why + how to solve" in the request language.
 *
 * 信任化拒绝指引：每道闸的拒绝都带类别与参数，响应边界据此渲染「为什么 + 怎么解决」。
 */
describe('Trust-grade denial guidance（explanation 的单一来源）', () => {
  it('R5 阻断 → risk_r5 + 工具名', async () => {
    const { gate } = makeGate({ riskLevel: 'R5' });

    await expect(gate.assertToolAllowed('delete_customer', '7')).rejects.toMatchObject({
      denial: { kind: 'risk_r5', params: { tool: 'delete_customer' } },
    });
  });

  it('治理策略禁用 → tool_disabled + 工具名', async () => {
    const policy = {
      isToolEnabled: jest.fn().mockResolvedValue(false),
      getAllowedRoles: jest.fn().mockResolvedValue([]),
    };
    const { gate } = makeGate({ policy });

    await expect(gate.assertToolAllowed('create_event', '7')).rejects.toMatchObject({
      denial: { kind: 'tool_disabled', params: { tool: 'create_event' } },
    });
  });

  it('角色白名单拒绝 → role_denied，带允许角色与当前角色', async () => {
    const policy = {
      isToolEnabled: jest.fn().mockResolvedValue(true),
      getAllowedRoles: jest.fn().mockResolvedValue(['admin', 'ops']),
    };
    const { gate } = makeGate({ policy });
    (gate as unknown as { usersService: unknown }).usersService = {
      findOne: jest.fn().mockResolvedValue({ id: 7, role: 'user' }),
    };

    await expect(gate.assertToolAllowed('create_event', '7')).rejects.toMatchObject({
      denial: {
        kind: 'role_denied',
        params: {
          tool: 'create_event',
          allowedRoles: 'admin, ops',
          currentRole: 'user',
        },
      },
    });
  });

  it('特性开关关闭 → feature_disabled + 开关名', async () => {
    const { gate } = makeGate();
    (gate as unknown as { featureFlagsService: unknown }).featureFlagsService = {
      isEnabled: jest.fn().mockReturnValue(false),
    };
    (gate as unknown as { toolRegistry: { getTool: jest.Mock } }).toolRegistry.getTool = jest.fn(
      () => ({ name: 'x', permissions: { featureFlag: 'ai' } }),
    );

    await expect(gate.assertToolAllowed('create_event', '7')).rejects.toMatchObject({
      denial: {
        kind: 'feature_disabled',
        params: { tool: 'create_event', featureFlag: 'ai' },
      },
    });
  });

  it('adminOnly 拒绝 → admin_only + 工具名', async () => {
    const { gate } = makeGate();
    (gate as unknown as { usersService: unknown }).usersService = {
      findOne: jest.fn().mockResolvedValue({ id: 7, role: 'user' }),
    };
    (gate as unknown as { toolRegistry: { getTool: jest.Mock } }).toolRegistry.getTool = jest.fn(
      () => ({ name: 'x', permissions: { adminOnly: true } }),
    );

    await expect(gate.assertToolAllowed('navigate_admin_page', '7')).rejects.toMatchObject({
      denial: { kind: 'admin_only', params: { tool: 'navigate_admin_page' } },
    });
  });

  it('字段界限越界 → field_out_of_bound + 字段与上界', async () => {
    const policy = {
      getToolPolicy: jest.fn().mockResolvedValue({
        allowedDestinations: [],
        writableFields: [],
        boundedFields: { amount: { max: 10000 } },
      }),
    };
    const { gate } = makeGate({ policy });

    await expect(
      gate.assertWithinDeclaredScope('create_invoice', { amount: 10001 }, '7'),
    ).rejects.toMatchObject({
      denial: {
        kind: 'field_out_of_bound',
        params: { tool: 'create_invoice', field: 'amount', max: 10000 },
      },
    });
  });

  it('审批凭据不成立 → approval_missing + 工具名', async () => {
    const { gate } = makeGate({ riskLevel: 'R4' });

    await expect(
      gate.assertApprovalRequirementHolds('create_task', '7', 'tok-1'),
    ).rejects.toMatchObject({
      denial: { kind: 'approval_missing', params: { tool: 'create_task' } },
    });
  });

  it('放行不带 denial —— 成功路径没有「为什么被拒」', async () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R1' });

    await expect(gate.assertToolAllowed('query_events', '7')).resolves.toBeUndefined();
    expect(metrics.toolGateRefusalsTotal.inc).not.toHaveBeenCalled();
  });

  /**
   * AUTHZ-1 used to throw from the executor, so this refusal was the one gate with no series on
   * `tool_gate_refusals_total`. These two pin it to the same counter and the same refusal exit.
   *
   * AUTHZ-1 此前由执行器直接抛出，是唯一在 `tool_gate_refusals_total` 上没有序列的闸门。
   * 这两条把它钉到同一计数器与同一拒绝出口上。
   */
  it('目的地绑定不一致 → reason=destination_binding，且消息/检查项/denial 与执行器原样一致', () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R1' });
    (gate as unknown as { toolRegistry: { getTool: jest.Mock } }).toolRegistry.getTool = jest.fn(
      () => ({ name: 'create_invoice', audience: 'legacy-crm' }),
    );

    let err: any;
    try {
      gate.assertDestinationBinding('create_invoice', 'legacy-erp', '7');
    } catch (e) {
      err = e;
    }

    expect(err).toMatchObject({
      message:
        'Tool "create_invoice" destination changed since the confirmation was issued (confirmed for "legacy-erp", now "legacy-crm")',
      reasons: [
        expect.objectContaining({
          name: 'destination_binding',
          ok: false,
          note: '确认绑定目的地 legacy-erp，当前 legacy-crm —— 跨目标复用被拒',
        }),
      ],
      denial: {
        kind: 'destination_changed',
        params: { tool: 'create_invoice', confirmedFor: 'legacy-erp', current: 'legacy-crm' },
      },
    });

    expect(metrics.toolGateRefusalsTotal.inc).toHaveBeenCalledWith({
      reason: 'destination_binding',
      source: 'production',
    });
  });

  it('目的地绑定一致 → 放行且不计拒绝', () => {
    const { gate, metrics } = makeGate({ riskLevel: 'R1' });
    (gate as unknown as { toolRegistry: { getTool: jest.Mock } }).toolRegistry.getTool = jest.fn(
      () => ({ name: 'create_invoice', audience: 'legacy-erp' }),
    );

    expect(gate.assertDestinationBinding('create_invoice', 'legacy-erp', '7')).toBeUndefined();
    expect(metrics.toolGateRefusalsTotal.inc).not.toHaveBeenCalled();
  });
});
