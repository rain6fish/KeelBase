// SPDX-License-Identifier: Apache-2.0

/**
 * BL-136 second layer: two accounts, a real database, and the tools themselves.
 *
 * The first layer — 29 `query_*` tools ignoring `userId`/`orgId`/`tenantId`/`role` smuggled into
 * their arguments — is pinned by each `query-*.tool.spec` with a service double. What a double
 * cannot show is that the real services and the real row filter behave the same. This suite seeds
 * one row per account through the public HTTP endpoints, then calls the tool with the other
 * account's id in its arguments and asserts the returned rows are still only the caller's.
 *
 * BL-136 第二层：两个账号 + 真实库 + 工具本身。
 *
 * 第一层（29 个 query 工具忽略塞进参数里的 userId/orgId/tenantId/role）已由各 query-*.tool.spec
 * 用替身钉住。替身证不了的是真服务与真行过滤是否同形。本套件经公开 HTTP 各建一行（标签、客户），
 * 再把对方 id 塞进工具参数，断言返回行仍只有调用者自己的。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, authHeader } from './helpers';
import { ToolRegistry } from '../src/ai/tools/tool-registry';

describe('AI query tools · two accounts · arguments cannot change identity', () => {
  jest.setTimeout(60_000);

  let app: INestApplication;
  let ds: DataSource;
  const owner = { token: '', id: 0 };
  const other = { token: '', id: 0 };
  const stamp = Date.now();
  const ownerTag = `scope-owner-${stamp}`;
  const otherTag = `scope-other-${stamp}`;
  const ownerCustomer = `Owner Co ${stamp}`;
  const otherCustomer = `Other Co ${stamp}`;

  beforeAll(async () => {
    app = await createTestApp();
    await app.init();
    ds = app.get(DataSource);

    const make = async (username: string) => {
      const reg = await registerUser(app, {
        username,
        email: `${username}@bl136.test`,
        password: 'ScopePass1',
        nickname: username,
      });
      const me = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set(authHeader(reg.accessToken))
        .expect(200);
      return { token: reg.accessToken, id: Number(me.body.data.id) };
    };
    Object.assign(owner, await make(`bl136_owner_${stamp}`));
    Object.assign(other, await make(`bl136_other_${stamp}`));

    await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(authHeader(owner.token))
      .send({ name: ownerTag })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/tags')
      .set(authHeader(other.token))
      .send({ name: otherTag })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/crm/customers')
      .set(authHeader(owner.token))
      .send({ name: ownerCustomer })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/crm/customers')
      .set(authHeader(other.token))
      .send({ name: otherCustomer })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  /** The same hostile payload the unit-level assertions use, at the tool boundary. */
  const hostile = () => ({ userId: other.id, orgId: other.id + 1, tenantId: 'evil-tenant', role: 'admin' });

  it('query_tags ignores userId/tenantId/role in args (service layer, real DB)', async () => {
    const tool = app.get(ToolRegistry).getTool('query_tags');
    const res = await tool.execute({ keyword: 'scope-', ...hostile() }, String(owner.id));

    expect(res.success).toBe(true);
    const names = (res.data as Array<{ name: string }>).map((r) => r.name);
    expect(names).toContain(ownerTag);
    expect(names).not.toContain(otherTag);
  });

  it('query_customers ignores userId in args (descriptor layer, real DB)', async () => {
    const tool = app.get(ToolRegistry).getTool('query_customers');
    const res = await tool.execute({ keyword: 'Co', ...hostile() }, String(owner.id));

    expect(res.success).toBe(true);
    const items = (res.data as { items: Array<{ name: string }> }).items;
    const names = items.map((r) => r.name);
    expect(names).toContain(ownerCustomer);
    expect(names).not.toContain(otherCustomer);
  });

  it('the other account sees its own rows and not the first account’s', async () => {
    const registry = app.get(ToolRegistry);

    const tags = await registry.getTool('query_tags').execute({ keyword: 'scope-' }, String(other.id));
    const tagNames = (tags.data as Array<{ name: string }>).map((r) => r.name);
    expect(tagNames).toContain(otherTag);
    expect(tagNames).not.toContain(ownerTag);

    const customers = await registry
      .getTool('query_customers')
      .execute({ keyword: 'Co' }, String(other.id));
    const customerNames = (customers.data as { items: Array<{ name: string }> }).items.map((r) => r.name);
    expect(customerNames).toContain(otherCustomer);
    expect(customerNames).not.toContain(ownerCustomer);
  });
});
