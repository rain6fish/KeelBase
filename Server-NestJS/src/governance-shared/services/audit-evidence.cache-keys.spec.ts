// SPDX-License-Identifier: Apache-2.0

import { UserRole } from '../../common/entities/user.entity';
import { AuditEvidenceService } from './audit-evidence.service';
import { auditScopeCacheKey, type AuditReaderContext } from './audit-reader-scope';
import type { CacheService } from '../../common/cache/cache.service';
import { BackfillRow, deriveOutcome, deriveTool } from './audit-outcome';

/**
 * B3 / F-40: two organisations asking the same logical question must never read each other's cached
 * answer. The report cache key carries `auditScopeCacheKey(scope)`; this spec pins the **alternation**
 * case — A asks, B asks, A asks again — which a key built without the scope would fail on the second
 * call (B would be served A's aggregate).
 *
 * B3 / F-40：两个组织问同一逻辑问题时，绝不能读到对方缓存的答案。报表缓存键带
 * `auditScopeCacheKey(scope)`；本 spec 钉住**交替**场景 —— A 问、B 问、A 再问 —— 若键里没有范围段，
 * 第二次调用就会读错（B 拿到 A 的聚合）。
 */

/** Minimal in-memory cache with the same surface `CacheService` has when enabled. */
class InMemoryCache {
  readonly store = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }
  async set(key: string, value: unknown): Promise<void> {
    if (value != null) this.store.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
  async delByPrefix(prefix: string): Promise<void> {
    for (const k of [...this.store.keys()]) if (k.startsWith(prefix)) this.store.delete(k);
  }
  get enabled(): boolean {
    return true;
  }
}

/** Rows that a real writer could produce, with the outcome/tool columns derived by the production rules. */
const rows = (rs: Array<Record<string, unknown>>) =>
  rs.map((r) => {
    const shape = r as unknown as BackfillRow;
    return { ...r, outcome: deriveOutcome(shape), tool: deriveTool(shape) };
  });

const executedRow = (id: number, userId: string) =>
  rows([
    {
      id,
      userId,
      action: 'tool_call',
      detail: `create_todo({"id":${id}})`,
      isError: false,
      createdAt: new Date('2026-12-10T08:00:00Z'),
    },
  ])[0];

function buildService(
  orgToUser: Map<number, number>,
  cache: CacheService,
) {
  let dataset: Array<Record<string, unknown>> = [];
  const logRepo = { find: jest.fn().mockImplementation(async () => dataset) };
  const effectsRepo = {
    count: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockResolvedValue([]),
  };
  const chain = {
    computeHash: jest.fn(),
    verifyChain: jest.fn().mockReturnValue({ valid: true, checked: 0, brokenIndex: null }),
  };
  const orgService = {
    getUserOrgContext: jest.fn(async (userId: number) => {
      for (const [orgId, member] of orgToUser) {
        if (member === userId) return { orgId, deptId: null };
      }
      return null;
    }),
  };
  const service = new AuditEvidenceService(
    logRepo as never,
    effectsRepo as never,
    chain as never,
    { forFacts: jest.fn(), hasWriteTargetWithoutStatusQuery: jest.fn(async () => false) } as never,
    cache,
    undefined, // authorizationExplainer
    undefined, // agentService
    undefined, // operationAudit
    undefined, // governancePolicy
    undefined, // claimsRepo
    undefined, // confirmationsRepo
    undefined, // dataSource
    orgService as never,
  );
  return {
    service,
    logRepo,
    useRows: (next: Array<Record<string, unknown>>) => {
      dataset = next;
    },
  };
}

const reader = (userId: number): AuditReaderContext => ({ userId, role: UserRole.AUDITOR });

describe('B3：组织范围的缓存键区分两个组织', () => {
  it('两个 org、own 与 all 各自成键，互不为前缀', () => {
    const orgA = auditScopeCacheKey({ kind: 'org', orgId: 101 });
    const orgB = auditScopeCacheKey({ kind: 'org', orgId: 202 });
    const own = auditScopeCacheKey({ kind: 'own', userId: 1 });

    expect(orgA).toBe('org:101');
    expect(orgB).toBe('org:202');
    expect(orgA).not.toBe(orgB);
    expect(own).not.toBe(orgA);
    expect(auditScopeCacheKey(null)).toBe('all');
    // Prefix invalidation must not span scopes. / 按前缀失效不得跨范围命中。
    expect(orgA.startsWith(orgB)).toBe(false);
    expect(orgB.startsWith(orgA)).toBe(false);
  });
});

describe('B3：两个组织交替读同一逻辑键，缓存不串读', () => {
  it('A → B → A：各自拿到自己的聚合，第三次命中 A 自己的缓存', async () => {
    const cache = new InMemoryCache() as unknown as CacheService;
    // User 1 belongs to org 101, user 2 to org 202. / 用户 1 属于 org 101，用户 2 属于 org 202。
    const { service, logRepo, useRows } = buildService(
      new Map([
        [101, 1],
        [202, 2],
      ]),
      cache,
    );

    useRows([executedRow(1, '1')]);
    const reportA1 = await service.getActionReport({}, false, reader(1));
    expect(reportA1.summary.executed).toBe(1);
    const findsAfterA1 = logRepo.find.mock.calls.length;

    // Same logical question (no userId/since/limit), different organisation.
    // 同一逻辑问题（不带 userId/since/limit），只是换了组织。
    useRows([executedRow(2, '2'), executedRow(3, '2')]);
    const reportB = await service.getActionReport({}, false, reader(2));
    // Against a key without the scope segment this reads A's cached 1 — the red this test pins.
    // 若键里没有范围段，此处会读到 A 缓存的 1 —— 这正是本用例要拦住的红。
    expect(reportB.summary.executed).toBe(2);
    expect(reportB.samples.map((s) => s.id)).toEqual([2, 3]);

    // Back to A: must be A's own cached answer, and no new query may run.
    // 切回 A：必须是 A 自己的缓存答案，且不得再查库。
    useRows([executedRow(4, '1')]);
    const reportA2 = await service.getActionReport({}, false, reader(1));
    expect(reportA2.summary.executed).toBe(1);
    expect(reportA2.samples[0].id).toBe(1);
    expect(logRepo.find.mock.calls.length).toBe(findsAfterA1 + 1); // only B computed; A2 was a cache hit

    // Both report keys exist and differ: one per organisation.
    // 两个报表键都在且不同：每个组织一个。
    const reportKeys = [...(cache as unknown as InMemoryCache).store.keys()]
      .filter((k) => k.startsWith('audit:report:'))
      .sort();
    expect(reportKeys).toEqual([
      'audit:report:org:101:all:all:10',
      'audit:report:org:202:all:all:10',
    ]);
    expect(reportKeys[0]).not.toBe(reportKeys[1]);
  });
});
