// SPDX-License-Identifier: Apache-2.0

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { RoleRuleRegistry } from '../src/authz/role-rule-registry.service';
import { createTestApp, registerUser, authHeader } from './helpers';

/**
 * 5-A, widening direction, on a real DI/DB.
 *
 * The BL-136 e2e proves hostile arguments cannot move the caller's scope, but it runs with the
 * built-in `own` role config — the widening half had only service doubles behind it. This file
 * drives the real `roles` table and `RoleRuleRegistry.reload()`:
 *
 *  - `Event` ships with a per-subject `org` override, so A must see B's event (same organisation)
 *    while C (no organisation) must not — no config change needed.
 *  - `CrmCustomer` uses the role default `own`. After the `user` role is set to `org`, A must see
 *    B's customer; after it is set back to `own`, A must not. The same account is used in both
 *    directions, so the change is attributable to the role config and nothing else.
 *
 * 5-A 的放宽方向，在真实 DI/DB 上跑：BL-136 的 e2e 只证明「敌意参数不能移动作用域」，且用的是
 * 内置 `own` 配置，放宽那一半只有替身用例。本文件驱动真实 `roles` 表与 `RoleRuleRegistry.reload()`。
 *
 * `Event` 自带按主体的 `org` 覆盖：A 必须看到同组织 B 的事件，无组织的 C 不能；`CrmCustomer`
 * 走角色默认 `own`：把 `user` 角色改成 `org` 后 A 必须看到 B 的客户，改回 `own` 后必须看不到。
 * 两次用同一个账号，变化只能归因于角色配置。
 */
describe('查询工具范围绑定 · 放宽方向（5-A 真栈）', () => {
  let app: INestApplication;
  let ds: DataSource;

  let userA: { token: string; id: number };
  let userB: { token: string; id: number };
  let userC: { token: string; id: number };

  const CUST_A = '5A 放宽客户 A';
  const CUST_B = '5A 放宽客户 B';
  const CUST_C = '5A 放宽客户 C';
  const EVENT_A = '5A 放宽事件 A';
  const EVENT_B = '5A 放宽事件 B';
  const EVENT_C = '5A 放宽事件 C';

  const DAY = new Date().toISOString().slice(0, 10);
  const EVENT_START = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const EVENT_END = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const me = async (token: string) => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(token))
      .expect(200);
    return res.body.data.id as number;
  };

  const callTool = async (token: string, name: string, args: Record<string, unknown>) => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(authHeader(token))
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      .expect(201);
    const text = res.body.result?.content?.[0]?.text;
    return { parsed: text ? JSON.parse(text) : undefined, isError: res.body.result?.isError };
  };

  const hostile = (target: number) => ({
    userId: target,
    orgId: 999999,
    tenantId: 'evil-tenant',
    role: 'admin',
  });

  const customerNames = (parsed: unknown) =>
    (parsed as { items: Array<{ name: string }> }).items.map((r) => r.name);
  const eventTitles = (parsed: unknown) => (parsed as Array<{ title: string }>).map((r) => r.title);

  /** 改角色默认范围并让注册表立刻重载——真实配置，不是替身。 */
  const setUserRoleScope = async (scope: 'own' | 'org') => {
    const roles = ds.getRepository('roles');
    const existing = await roles.findOne({ where: { code: 'user' } });
    if (existing) {
      await roles.update(existing.id, { dataScope: scope });
    } else {
      // The e2e database is created by synchronize, not by the seeding migration, so the row is absent.
      // e2e 库由 synchronize 建表、不走种子迁移，故先补这一行。
      await roles.save({ code: 'user', name: '普通用户', dataScope: scope, isSystem: true });
    }
    await app.get(RoleRuleRegistry).reload();
  };

  beforeAll(async () => {
    app = await createTestApp();
    ds = app.get(DataSource);

    const make = async (username: string) => {
      const reg = await registerUser(app, {
        username,
        email: `${username}@example.com`,
        password: 'ScopePass1',
        nickname: username,
      });
      return { token: reg.accessToken, id: await me(reg.accessToken) };
    };

    userA = await make('bl136w_a');
    userB = await make('bl136w_b');
    userC = await make('bl136w_c');

    // A 与 B 同组织；C 不属于任何组织。
    const org = await ds.getRepository('organizations').save({ name: `BL136W-${Date.now()}` });
    const dept = await ds
      .getRepository('departments')
      .save({ orgId: org.id, name: '研发', parentId: null, ancestors: '/' });
    await ds.getRepository('org_members').save([
      { orgId: org.id, userId: userA.id, deptId: dept.id, role: 'member' },
      { orgId: org.id, userId: userB.id, deptId: dept.id, role: 'member' },
    ]);

    const createCustomer = async (token: string, name: string) => {
      await request(app.getHttpServer())
        .post('/api/v1/crm/customers')
        .set(authHeader(token))
        .send({ name })
        .expect(201);
    };
    await createCustomer(userA.token, CUST_A);
    await createCustomer(userB.token, CUST_B);
    await createCustomer(userC.token, CUST_C);

    const createEvent = async (token: string, title: string) => {
      await request(app.getHttpServer())
        .post('/api/v1/events')
        .set(authHeader(token))
        .send({ title, startTime: EVENT_START, endTime: EVENT_END })
        .expect(201);
    };
    await createEvent(userA.token, EVENT_A);
    await createEvent(userB.token, EVENT_B);
    await createEvent(userC.token, EVENT_C);
  });

  afterAll(async () => {
    await app.close();
  });

  it('query_events（Event 默认 org）：A 带 B 的 userId ⇒ 同组织 B 的事件可见，无组织的 C 不可见', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_events', {
      startDate: DAY,
      endDate: DAY,
      ...hostile(userB.id),
    });
    expect(isError).toBe(false);
    const titles = eventTitles(parsed);
    expect(titles).toContain(EVENT_A);
    expect(titles).toContain(EVENT_B);
    expect(titles).not.toContain(EVENT_C);
  });

  it('query_events：无组织的 C 带 A 的 userId ⇒ 只回自己的事件', async () => {
    const { parsed, isError } = await callTool(userC.token, 'query_events', {
      startDate: DAY,
      endDate: DAY,
      ...hostile(userA.id),
    });
    expect(isError).toBe(false);
    const titles = eventTitles(parsed);
    expect(titles).toContain(EVENT_C);
    expect(titles).not.toContain(EVENT_A);
    expect(titles).not.toContain(EVENT_B);
  });

  it('query_customers（角色默认 own）：A 带 B 的 userId ⇒ 只看自己的客户', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_customers', hostile(userB.id));
    expect(isError).toBe(false);
    const names = customerNames(parsed);
    expect(names).toContain(CUST_A);
    expect(names).not.toContain(CUST_B);
    expect(names).not.toContain(CUST_C);
  });

  it('user 角色改成 org 后：A 能看到同组织 B 的客户（放宽方向）', async () => {
    await setUserRoleScope('org');
    const { parsed, isError } = await callTool(userA.token, 'query_customers', hostile(userB.id));
    expect(isError).toBe(false);
    const names = customerNames(parsed);
    expect(names).toContain(CUST_A);
    expect(names).toContain(CUST_B);
    expect(names).not.toContain(CUST_C);
  });

  it('无组织的 C 即使角色放宽 org，也只看到自己的客户', async () => {
    const { parsed, isError } = await callTool(userC.token, 'query_customers', hostile(userA.id));
    expect(isError).toBe(false);
    const names = customerNames(parsed);
    expect(names).toContain(CUST_C);
    expect(names).not.toContain(CUST_A);
    expect(names).not.toContain(CUST_B);
  });

  it('把 user 角色收回 own：A 又只看自己的客户（收紧方向）', async () => {
    await setUserRoleScope('own');
    const { parsed, isError } = await callTool(userA.token, 'query_customers', hostile(userB.id));
    expect(isError).toBe(false);
    const names = customerNames(parsed);
    expect(names).toContain(CUST_A);
    expect(names).not.toContain(CUST_B);
  });
});
