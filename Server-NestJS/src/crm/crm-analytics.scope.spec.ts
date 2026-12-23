// SPDX-License-Identifier: Apache-2.0

/**
 * Cross-customer CRM aggregates follow the caller's data scope.
 *
 * The point of this file is the WHERE, not the arithmetic: the repositories below actually filter
 * by the `where` they receive, so a count is the number of *visible* rows. If the scope were dropped
 * (an empty `where`), the same assertions would read the full table and fail — that is the reverse
 * proof the dashboard numbers are not "count everything, filter later".
 *
 * Three cases:
 *  - `own` with a member caller → only the caller's own customer enters the aggregate;
 *  - `org` → the colleague's rows enter, so counts *grow*;
 *  - between the two, `org` never lets a third organisation's rows in.
 *
 * 跨客户聚合跟随调用方的数据范围。
 *
 * 本文件测的是 WHERE，不是算术：下面的仓储**真的**按收到的 `where` 过滤，所以计数就是**可见行**的
 * 数量。范围一旦被丢掉（空 `where`），同样的断言会读到整张表并变红 —— 这就是「先全量再过滤」的反证。
 *
 * 三种情形：`own` 且是成员 ⇒ 只有本人的客户进入聚合；`org` ⇒ 同事的行进入、计数**变大**；两者之间，
 * `org` 也绝不让第三个组织的行进得来。
 */
import { Repository, In } from 'typeorm';
import { CrmAnalyticsService } from './crm-analytics.service';

const USER = 5;
const OTHER = 6;
const ORG = 3;
const DAY = 86400000;

type Level = 'own' | 'org' | 'all';

function descriptor(level: Level, userId = USER, orgId: number | null = ORG) {
  return { userId, orgId, deptId: null, level, deptSubtreeIds: [] };
}

/** Equality + `In()` + array-as-OR, enough to make counts depend on the WHERE. */
function matches(row: Record<string, any>, where: any): boolean {
  if (where == null) return true;
  if (Array.isArray(where)) return where.some((w) => matches(row, w));
  return Object.entries(where).every(([key, value]: [string, any]) => {
    if (value && value.type === 'in') return (value.value as any[]).includes(row[key]);
    return row[key] === value;
  });
}

function makeRepo(rows: Array<Record<string, any>>) {
  return {
    find: jest.fn(async (opts: any = {}) =>
      opts.where ? rows.filter((r) => matches(r, opts.where)) : rows,
    ),
    findOne: jest.fn(async (opts: any = {}) => rows.find((r) => matches(r, opts.where)) ?? null),
    findAndCount: jest.fn(async (opts: any = {}) => {
      const hit = opts.where ? rows.filter((r) => matches(r, opts.where)) : rows;
      return [hit, hit.length];
    }),
  } as unknown as jest.Mocked<Repository<any>>;
}

const now = Date.now();

function build(level: Level, opts: { colleagueContactedRecently?: boolean } = {}) {
  const customers = makeRepo([
    { id: 1, userId: USER, orgId: ORG, name: 'C1', status: 'active', riskLevel: 'low', createdAt: new Date(now - 90 * DAY) },
    { id: 2, userId: OTHER, orgId: ORG, name: 'C2', status: 'active', riskLevel: 'high', createdAt: new Date(now - 90 * DAY) },
    { id: 3, userId: 9, orgId: 9, name: 'C3', status: 'active', riskLevel: 'low', createdAt: new Date(now - 90 * DAY) },
  ]);
  const orders = makeRepo([
    { id: 11, customerId: 1, userId: USER, status: 'overdue', amount: 100 },
    { id: 12, customerId: 2, userId: OTHER, status: 'overdue', amount: 200 },
    { id: 13, customerId: 3, userId: 9, status: 'overdue', amount: 400 },
  ]);
  const activities = makeRepo([
    { id: 31, customerId: 1, userId: USER, happenedAt: new Date(now - 40 * DAY) },
    { id: 32, customerId: 2, userId: OTHER, happenedAt: new Date(now - 40 * DAY) },
    { id: 33, customerId: 3, userId: 9, happenedAt: new Date(now - 40 * DAY) },
    ...(opts.colleagueContactedRecently
      ? [{ id: 34, customerId: 2, userId: OTHER, happenedAt: new Date(now - 2 * DAY) }]
      : []),
  ]);
  const tasks = makeRepo([
    { id: 21, customerId: 1, userId: USER, status: 'pending' },
    { id: 22, customerId: 2, userId: OTHER, status: 'pending' },
    { id: 23, customerId: null, userId: USER, status: 'pending' },
    { id: 24, customerId: 3, userId: 9, status: 'pending' },
  ]);
  const risks = makeRepo([
    { id: 41, customerId: 1, userId: USER, resolvedAt: null },
    { id: 42, customerId: 2, userId: OTHER, resolvedAt: null },
    { id: 43, customerId: 3, userId: 9, resolvedAt: null },
  ]);
  const opportunities = makeRepo([
    { id: 51, customerId: 1, userId: USER, stage: 'negotiation', amount: 100, probability: 50, expectedCloseDate: null },
    { id: 52, customerId: 2, userId: OTHER, stage: 'negotiation', amount: 500, probability: 50, expectedCloseDate: null },
    { id: 53, customerId: 3, userId: 9, stage: 'negotiation', amount: 900, probability: 50, expectedCloseDate: null },
  ]);
  const org = { getUserOrgContext: jest.fn(async () => ({ orgId: ORG, deptId: null })) };
  const dataScope = { resolve: jest.fn().mockResolvedValue(descriptor(level)) };
  const service = new CrmAnalyticsService(
    customers as any, orders as any, activities as any, tasks as any, risks as any,
    opportunities as any, org as any, dataScope as any,
  );
  return { service, customers, orders, activities, tasks, risks, opportunities };
}

describe('getDashboard 只在可见行上聚合', () => {
  it('own 且是组织成员 ⇒ 只算本人客户及其子行（不含同事、不含第三组织）', async () => {
    const { service, customers } = build('own');
    const d = await service.getDashboard(USER);
    expect(d.customers).toBe(1);
    expect(d.overdueOrders).toBe(1);
    expect(d.openRisks).toBe(1);
    expect(d.opportunities).toBe(1);
    // 本人两条任务：挂在本人客户上的 + 无客户的个人跟进；同事在共享客户上的任务不进入
    expect(d.openTasks).toBe(2);
    expect(customers.find).toHaveBeenCalledWith({ where: [{ userId: USER }] });
  });

  it('org ⇒ 同事的客户与子行进入聚合，计数变大', async () => {
    const { service } = build('org');
    const d = await service.getDashboard(USER);
    expect(d.customers).toBe(2);
    expect(d.overdueOrders).toBe(2);
    expect(d.openRisks).toBe(2);
    expect(d.opportunities).toBe(2);
    expect(d.openTasks).toBe(3);
    // 第三个组织（orgId 9）的行一条都不在
    expect(d.customers).toBeLessThan(3);
    expect(d.overdueOrders).toBeLessThan(3);
  });

  it('level all ⇒ 无行级约束（这是唯一该看到全量的级别）', async () => {
    const { service } = build('all');
    const d = await service.getDashboard(USER);
    expect(d.customers).toBe(3);
    expect(d.overdueOrders).toBe(3);
  });
});

describe('listAllOpportunities 按可见客户取', () => {
  it('own ⇒ 只有本人客户的机会', async () => {
    const { service, opportunities } = build('own');
    const rows = await service.listAllOpportunities(USER);
    expect(rows.map((r) => r.id)).toEqual([51]);
    expect(opportunities.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { customerId: In([1]) } }),
    );
  });

  it('org ⇒ 同事客户的机会一并进入（计数变大）', async () => {
    const { service } = build('org');
    const rows = await service.listAllOpportunities(USER);
    expect(rows.map((r) => r.id)).toEqual([51, 52]);
  });
});

describe('detectIdleCustomers 只扫可见客户，且计入同事的联系记录', () => {
  it('own ⇒ 只扫本人客户，同事客户不进入告警集', async () => {
    const { service, activities } = build('own');
    const r = await service.detectIdleCustomers(USER, 30);
    expect(r.items.map((i) => i.customerId)).toEqual([1]);
    expect(activities.find).toHaveBeenCalledWith({ where: { customerId: In([1]) } });
  });

  it('org ⇒ 同事的客户进入扫描（计数变大）', async () => {
    const { service } = build('org');
    const r = await service.detectIdleCustomers(USER, 30);
    expect(r.items.map((i) => i.customerId)).toEqual([1, 2]);
  });

  it('org ⇒ 同事两天前刚联系过的客户不算闲置（联系记录按客户取，不按调用方）', async () => {
    const { service } = build('org', { colleagueContactedRecently: true });
    const r = await service.detectIdleCustomers(USER, 30);
    expect(r.items.map((i) => i.customerId)).toEqual([1]);
  });
});
