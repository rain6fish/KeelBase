// SPDX-License-Identifier: Apache-2.0

/**
 * Role-configured data scope on the CRM read face, asserted through `CrmService` itself.
 *
 * Three things are proven here, and each fails differently:
 *  1. the role configuration is actually read — `org` adds the organisation arm, `own` removes it;
 *  2. child rows follow the parent customer — a customer in scope brings its orders, contacts and
 *     opportunities regardless of who created them;
 *  3. writes do NOT widen with the scope — a non-owner is still refused.
 *
 * The reverse is what matters: ignore the descriptor and (1) stays owner-only while (2) keeps the
 * caller's id on every child query; widen the write path and (3) turns green.
 *
 * 角色配置的数据范围，经 `CrmService` 本身断言。
 *
 * 这里证明三件事，各自的失败样子不同：① 角色配置真的被读 —— `org` 多出组织分支、`own` 去掉它；
 * ② 子行跟随父客户 —— 范围内的客户带出它的订单/联系人/销售机会，不管是谁建的；
 * ③ 写不随范围放宽 —— 非归属人仍被拒。
 *
 * 反向证伪才是重点：忽略描述符时 ① 停在仅本人、② 会在每条子查询上继续带调用方 id；
 * 把写路径也放宽时 ③ 转绿。
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AbilityBuilder, createMongoAbility, MongoAbility } from '@casl/ability';
import { CrmService } from './crm.service';
import { QueryCustomersTool } from '../ai/tools/query-customers.tool';

type AppAbility = MongoAbility<['manage' | 'read' | 'update' | 'delete', string | Record<string, any>]>;

function abilityFor(userId: number): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);
  can('manage', 'CrmCustomer', { userId });
  return build();
}

function makeRepo<T>(rows: T[] = []) {
  return {
    create: jest.fn((d: Partial<T>) => d as T),
    save: jest.fn(async (e: any) => e),
    findOne: jest.fn(async ({ where }: any = {}) =>
      rows.find((r: any) => Object.entries(where ?? {}).every(([k, v]) => (r as any)[k] === v)) ?? null,
    ),
    find: jest.fn(async () => rows),
    findAndCount: jest.fn(async () => [rows, rows.length]),
    count: jest.fn(async () => rows.length),
    softDelete: jest.fn(),
    remove: jest.fn(async (e: any) => e),
  } as unknown as jest.Mocked<Repository<any>>;
}

const USER = 5;
const OTHER = 6;
const ORG = 3;

type Level = 'own' | 'org';

function descriptor(level: Level, userId = USER, orgId: number | null = ORG) {
  return { userId, orgId, deptId: null, level, deptSubtreeIds: [] };
}

function build(opts: {
  descriptor?: ReturnType<typeof descriptor>;
  orgContext?: { orgId: number; deptId: number | null } | null;
  customers?: any[];
} = {}) {
  const customers = makeRepo<any>(opts.customers ?? []);
  const orders = makeRepo<any>([]);
  const activities = makeRepo<any>([]);
  const tasks = makeRepo<any>([]);
  const risks = makeRepo<any>([]);
  const opportunities = makeRepo<any>([]);
  const contacts = makeRepo<any>([]);
  const org = { getUserOrgContext: jest.fn(async () => opts.orgContext ?? null) };
  const dataScope = opts.descriptor
    ? { resolve: jest.fn().mockResolvedValue(opts.descriptor) }
    : undefined;
  const service = new CrmService(
    customers as any, orders as any, activities as any, tasks as any,
    risks as any, opportunities as any, contacts as any, org as any, dataScope as any,
  );
  return { service, customers, orders, activities, tasks, risks, opportunities, contacts };
}

describe('CRM 读面跟随角色配置的数据范围', () => {
  it('角色配 org 且无组织上下文 ⇒ 客户列表 where 多出 orgId 分支', async () => {
    const { service, customers } = build({ descriptor: descriptor('org') });
    await service.listCustomers(USER);
    expect((customers.findAndCount.mock.calls[0][0] as any).where).toEqual([
      { userId: USER },
      { orgId: ORG },
    ]);
  });

  it('角色配 own 且调用方是组织成员 ⇒ 客户列表不带 orgId', async () => {
    const { service, customers } = build({
      descriptor: descriptor('own'),
      orgContext: { orgId: ORG, deptId: null },
    });
    await service.listCustomers(USER);
    expect((customers.findAndCount.mock.calls[0][0] as any).where).toEqual([{ userId: USER }]);
  });

  it('无 DataScopeService ⇒ CRM 内置默认仍仅本人（不随组织放宽）', async () => {
    const { service, customers } = build({ orgContext: { orgId: ORG, deptId: null } });
    await service.listCustomers(USER);
    expect((customers.findAndCount.mock.calls[0][0] as any).where).toEqual([{ userId: USER }]);
  });
});

describe('CRM 子资源跟随父客户', () => {
  const colleagueCustomer = () => [{ id: 1, userId: OTHER, orgId: ORG }];

  it('同组织同事的客户可读，订单不再按调用方 id 过滤', async () => {
    const { service, orders } = build({
      descriptor: descriptor('org'),
      customers: colleagueCustomer(),
    });
    orders.find.mockResolvedValue([{ id: 9, customerId: 1, userId: OTHER }]);
    await expect(service.listOrders(1, USER)).resolves.toHaveLength(1);
    expect(orders.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { customerId: 1 } }),
    );
  });

  it('跨组织客户 ⇒ 404（范围外与不存在同答）', async () => {
    const { service, customers } = build({ descriptor: descriptor('org') });
    customers.findOne.mockResolvedValue({ id: 1, userId: OTHER, orgId: 9 });
    await expect(service.listOrders(1, USER)).rejects.toThrow(NotFoundException);
  });

  it('getCustomerDetail：组织内同事的客户可读，子行按 customerId 聚合', async () => {
    const { service, orders } = build({
      descriptor: descriptor('org'),
      customers: colleagueCustomer(),
    });
    orders.find.mockResolvedValue([{ id: 9, customerId: 1, userId: OTHER }]);
    const detail = await service.getCustomerDetail(1, abilityFor(USER), USER);
    expect(detail.customer.id).toBe(1);
    expect(orders.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { customerId: 1 } }),
    );
  });
});

describe('CRM 写路径不随范围放宽', () => {
  it('org 配置下，非归属人仍不能更新客户', async () => {
    const { service } = build({
      descriptor: descriptor('org'),
      customers: [{ id: 1, userId: OTHER, orgId: ORG }],
    });
    await expect(service.updateCustomer(1, {} as any, abilityFor(USER))).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('经工具调用：args 改不了身份，配置照旧生效', () => {
  it('query_customers 收到伪造身份 ⇒ where 仍用运行时 userId，且带组织分支', async () => {
    const { service, customers } = build({ descriptor: descriptor('org') });
    const tool = new QueryCustomersTool(service as any);
    await tool.execute(
      { userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      String(USER),
    );
    expect((customers.findAndCount.mock.calls[0][0] as any).where).toEqual([
      { userId: USER },
      { orgId: ORG },
    ]);
    const leaked = customers.findAndCount.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
    expect(leaked).not.toContain('evil-tenant');
    expect(leaked).not.toContain('admin');
  });
});
