// SPDX-License-Identifier: Apache-2.0

/**
 * The governed action surface must be enumerable, and *enumerated* — not asserted in prose.
 *
 * Audit finding B6 / RISK-A: the surface was a claim ("we know which actions exist") with no
 * checklist and no consistency assertion, so a reviewer could not confirm it. This suite pins the
 * built-in surface against a machine-readable fixture generated from the live registry the AI
 * actually calls. A tool added, removed, renamed, re-leveled, or pointed at a different file turns
 * the suite red.
 *
 * Boundary (deliberate, also recorded in the fixture): the fixture covers built-in tools registered
 * in `ToolRegistry` at boot. B-path proxy tools (loaded asynchronously from Settings `ai_proxy_tools`),
 * external MCP tools (names defined by the target system), and HTTP/plugin routes are outside it.
 * Governance policy can also override enabled / confirmation / approval mode / role allow-list at
 * runtime; the fixture records the declarations the runtime ships with, not a configured policy.
 *
 * 受治理动作面必须**可枚举**，而且是被**枚举出来**的 —— 不是一句散文断言。
 *
 * 审计发现 B6 / RISK-A：动作面此前只是声明（「我们知道有哪些动作」），既没有清单也没有一致性
 * 断言，评审因此无法确认。本套件拿活注册表（AI 真正调用的那批工具）生成的机器可读夹具逐条对拍：
 * 新增 / 删除 / 改名 / 改风险级 / 换实现文件的工具都会让它变红。
 *
 * 边界（有意为之，同样写在夹具里）：只覆盖启动时注册进 `ToolRegistry` 的内置工具。B 路径代理
 * 工具（从 Settings `ai_proxy_tools` 异步加载）、外部 MCP 工具（名字由目标系统定义）、HTTP /
 * 插件路由不在其中。治理策略还能在运行时覆盖启停 / 确认 / 审批档 / 角色白名单；夹具记的是运行时
 * 出厂的声明，不是某份已配置的策略。
 */
import { INestApplication } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { createTestApp } from './helpers';
import { ToolRegistry } from '../src/ai/tools/tool-registry';
import {
  RISK_STRATEGY,
  ToolRiskLevel,
  resolveRevokeClass,
} from '../src/ai/interfaces/tool.interface';

interface SurfaceEntry {
  name: string;
  class: string;
  file: string | null;
  riskLevel: ToolRiskLevel;
  riskStrategy: string;
  requiresConfirmation: boolean;
  requiresApproval: boolean;
  revokeClass: string;
  adminOnly: boolean;
  requireVerifiedEmail: boolean;
  featureFlag: string | null;
}

interface SurfaceFixture {
  version: number;
  source: string;
  boundary: { included: string; excluded: string[]; runtimeOverrides: string };
  count: number;
  tools: SurfaceEntry[];
}

const SERVER_ROOT = path.join(__dirname, '..');
const FIXTURE_PATH = path.join(__dirname, 'fixtures/governed-action-surface.json');
const MODULE_SOURCE = path.join(SERVER_ROOT, 'src/ai/ai.module.ts');

function loadFixture(): SurfaceFixture {
  return JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as SurfaceFixture;
}

function classToFile(): Record<string, string> {
  const src = fs.readFileSync(MODULE_SOURCE, 'utf8');
  const map: Record<string, string> = {};
  const re = /import \{ (\w+) \} from '\.\/tools\/([\w.-]+)';/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    map[m[1]] = `src/ai/tools/${m[2]}.ts`;
  }
  return map;
}

function toSurfaceEntry(
  tool: {
    name: string;
    constructor: { name: string };
    requiresConfirmation?: boolean;
    permissions?: { adminOnly?: boolean; requireVerifiedEmail?: boolean; featureFlag?: string };
    revokeClass?: string;
  },
  riskLevel: ToolRiskLevel,
): Omit<SurfaceEntry, 'file'> {
  return {
    name: tool.name,
    class: tool.constructor.name,
    riskLevel,
    riskStrategy: RISK_STRATEGY[riskLevel],
    requiresConfirmation: tool.requiresConfirmation === true,
    requiresApproval: riskLevel === 'R4',
    revokeClass: resolveRevokeClass(tool as never),
    adminOnly: tool.permissions?.adminOnly === true,
    requireVerifiedEmail: tool.permissions?.requireVerifiedEmail === true,
    featureFlag: tool.permissions?.featureFlag ?? null,
  };
}

describe('受治理动作面清单（B6 / RISK-A：可枚举 + 一致性断言）', () => {
  let app: INestApplication;
  let registry: ToolRegistry;
  let fixture: SurfaceFixture;

  beforeAll(async () => {
    fixture = loadFixture();
    app = await createTestApp();
    registry = app.get(ToolRegistry);
  });

  afterAll(async () => {
    await app.close();
  });

  function actualSurface(): SurfaceEntry[] {
    return registry
      .getAllTools()
      .map((tool) => {
        const riskLevel = registry.riskLevel(tool.name);
        return {
          ...toSurfaceEntry(tool as never, riskLevel),
          file: classToFile()[tool.constructor.name] ?? null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  it('清单非空且计数自洽（否则下面的逐条断言是真空的）', () => {
    expect(fixture.tools.length).toBeGreaterThan(20);
    expect(fixture.count).toBe(fixture.tools.length);
    expect(new Set(fixture.tools.map((t) => t.name)).size).toBe(fixture.tools.length);
  });

  it('运行时注册的工具与清单完全一致（缺一条 / 多一条 ⇒ 红）', () => {
    const live = actualSurface().map((t) => t.name);
    const listed = fixture.tools.map((t) => t.name);
    expect({
      missingFromFixture: live.filter((n) => !listed.includes(n)),
      missingFromRuntime: listed.filter((n) => !live.includes(n)),
    }).toEqual({ missingFromFixture: [], missingFromRuntime: [] });
  });

  it('每条动作的风险级 / 确认 / 审批 / 撤销档 / 权限元数据逐项一致', () => {
    const live = new Map(actualSurface().map((t) => [t.name, t]));
    const mismatches = fixture.tools.flatMap((expected) => {
      const actual = live.get(expected.name);
      if (!actual) return [];
      const fields = [
        'class',
        'file',
        'riskLevel',
        'riskStrategy',
        'requiresConfirmation',
        'requiresApproval',
        'revokeClass',
        'adminOnly',
        'requireVerifiedEmail',
        'featureFlag',
      ] as const;
      const diff = fields.filter((f) => actual[f] !== expected[f]).map((f) => {
        return `${expected.name}.${f}: fixture=${JSON.stringify(expected[f])} runtime=${JSON.stringify(actual[f])}`;
      });
      return diff;
    });
    expect(mismatches).toEqual([]);
  });

  it('实现入口可核：清单里的文件存在，且确实导出该工具类', () => {
    const problems = fixture.tools.flatMap((entry) => {
      if (!entry.file) return [`${entry.name}: no implementation file recorded`];
      const abs = path.join(SERVER_ROOT, entry.file);
      if (!fs.existsSync(abs)) return [`${entry.name}: ${entry.file} does not exist`];
      const src = fs.readFileSync(abs, 'utf8');
      if (!src.includes(`export class ${entry.class}`)) {
        return [`${entry.name}: ${entry.file} does not export class ${entry.class}`];
      }
      return [];
    });
    expect(problems).toEqual([]);
  });

  it('清单内部自洽：风险级 → 策略映射，确认/审批档与风险级相符', () => {
    const bad = fixture.tools.flatMap((entry) => {
      const expectedStrategy = RISK_STRATEGY[entry.riskLevel];
      if (entry.riskStrategy !== expectedStrategy) {
        return [`${entry.name}: strategy ${entry.riskStrategy} ≠ ${expectedStrategy}`];
      }
      const confirmationLevels = ['R3', 'R4'];
      if (entry.requiresConfirmation !== confirmationLevels.includes(entry.riskLevel)) {
        return [
          `${entry.name}: requiresConfirmation=${entry.requiresConfirmation} at ${entry.riskLevel}`,
        ];
      }
      if (entry.requiresApproval !== (entry.riskLevel === 'R4')) {
        return [`${entry.name}: requiresApproval=${entry.requiresApproval} at ${entry.riskLevel}`];
      }
      return [];
    });
    expect(bad).toEqual([]);
  });

  it('R5 阻断工具不得要求确认（确认永远执行不到它）', () => {
    const blocked = fixture.tools.filter((t) => t.riskLevel === 'R5');
    expect(blocked.length).toBeGreaterThan(0);
    expect(blocked.filter((t) => t.requiresConfirmation)).toEqual([]);
  });
});
