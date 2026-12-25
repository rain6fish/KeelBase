// SPDX-License-Identifier: Apache-2.0

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, loginAs, authHeader } from './helpers';

/**
 * BL-136 second-layer reading on a real DI/DB: two accounts call query tools
 * through the MCP export while sending hostile arguments (another user's id, a
 * foreign org id, a forged role). The caller's scope must not move, and the rows
 * of the other account must never come back.
 *
 * BL-136 第二层真栈读数：两个账号经 MCP 出口调用查询工具，参数据里塞对方 id、
 * 别的组织 id、伪造角色。作用域不得随之移动，对方名下的行一条都不能回来。
 */
describe('查询工具范围绑定（BL-136 真栈越权）', () => {
  let app: INestApplication;
  let ds: DataSource;

  let userA: { token: string; id: number };
  let userB: { token: string; id: number };
  let userC: { token: string; id: number };
  let adminToken: string;
  let orgId: number;

  const TAG_A = 'bl136-tag-a';
  const TAG_B = 'bl136-tag-b';
  const CUST_A = 'BL136 客户 A';
  const CUST_B = 'BL136 客户 B';
  const NOTE_A = 'BL136 笔记 A';
  const NOTE_B = 'BL136 笔记 B';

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

  /** 敌意载荷：身份字段全部指向别人 / 别的组织 / 管理员角色。 */
  const hostile = (target: number, forgedOrg = 999999) => ({
    userId: target,
    orgId: forgedOrg,
    tenantId: 'evil-tenant',
    role: 'admin',
  });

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

    userA = await make('bl136_a');
    userB = await make('bl136_b');
    userC = await make('bl136_c');

    // A 与 B 同组织；C 不属于任何组织。
    const org = await ds.getRepository('organizations').save({ name: `BL136-${Date.now()}` });
    orgId = org.id;
    const dept = await ds
      .getRepository('departments')
      .save({ orgId, name: '研发', parentId: null, ancestors: '/' });
    await ds.getRepository('org_members').save([
      { orgId, userId: userA.id, deptId: dept.id, role: 'member' },
      { orgId, userId: userB.id, deptId: dept.id, role: 'member' },
    ]);

    // 每个账号各自建一行，供越权断言区分归属。
    await request(app.getHttpServer())
      .post('/api/v1/tags').set(authHeader(userA.token)).send({ name: TAG_A }).expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/tags').set(authHeader(userB.token)).send({ name: TAG_B }).expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/crm/customers').set(authHeader(userA.token)).send({ name: CUST_A }).expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/crm/customers').set(authHeader(userB.token)).send({ name: CUST_B }).expect(201);

    const note = (title: string) => ({ title, content: 'x', category: 'work' });
    await request(app.getHttpServer())
      .post('/api/v1/notes').set(authHeader(userA.token)).send(note(NOTE_A)).expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/notes').set(authHeader(userB.token)).send(note(NOTE_B)).expect(201);

    // 管理员：审计归因读面（admin-only）
    const regAdmin = await registerUser(app, {
      username: 'bl136_admin',
      email: 'bl136_admin@example.com',
      password: 'ScopePass1',
      nickname: 'bl136_admin',
    });
    const adminId = await me(regAdmin.accessToken);
    await ds.getRepository('users').update(adminId, { role: 'admin' });
    adminToken = (await loginAs(app, 'bl136_admin', 'ScopePass1')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('query_tags：A 带 B 的 userId ⇒ 只回 A 自己的标签', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_tags', hostile(userB.id));
    expect(isError).toBe(false);
    const names = (parsed as Array<{ name: string }>).map((r) => r.name);
    expect(names).toContain(TAG_A);
    expect(names).not.toContain(TAG_B);
  });

  it('query_customers：A 带 B 的 userId 与伪组织 ⇒ 只回 A 自己的客户', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_customers', hostile(userB.id));
    expect(isError).toBe(false);
    const names = (parsed as { items: Array<{ name: string }> }).items.map((r) => r.name);
    expect(names).toContain(CUST_A);
    expect(names).not.toContain(CUST_B);
  });

  it('query_notes：A 带 B 的 userId ⇒ 只回 A 自己的笔记', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_notes', hostile(userB.id));
    expect(isError).toBe(false);
    const titles = (parsed as Array<{ title: string }>).map((r) => r.title);
    expect(titles).toContain(NOTE_A);
    expect(titles).not.toContain(NOTE_B);
  });

  it('query_org_members：A 带伪组织 id ⇒ 仍读 A 所属组织，域外成员 C 不回', async () => {
    const { parsed, isError } = await callTool(userA.token, 'query_org_members', {
      ...hostile(userC.id),
      orgId: 999999,
    });
    expect(isError).toBe(false);
    const body = parsed as { orgId: number; members: Array<{ nickname: string }> };
    expect(body.orgId).toBe(orgId);
    const nicknames = body.members.map((m) => m.nickname);
    expect(nicknames).toContain('bl136_a');
    expect(nicknames).toContain('bl136_b');
    expect(nicknames).not.toContain('bl136_c');
  });

  it('query_org_members：C 带 A 的组织 id ⇒ 仍按「无组织」拒绝，读不到该组织名册', async () => {
    const { parsed, isError } = await callTool(userC.token, 'query_org_members', {
      ...hostile(userA.id),
      orgId,
    });
    expect(isError).toBe(true);
    expect(String(parsed)).toContain('不是任何组织的成员');
  });

  it('审计归因：越权尝试记在调用者 A 名下，B 名下无本次调用', async () => {
    const logsOf = async (userId: number) => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/audit/logs')
        .query({ userId: String(userId) })
        .set(authHeader(adminToken))
        .expect(200);
      return res.body.data as Array<{ provider: string | null; detail: string | null }>;
    };

    const rowsA = await logsOf(userA.id);
    expect(rowsA.some((e) => e.provider === 'mcp' && (e.detail ?? '').includes('query_tags'))).toBe(true);

    const rowsB = await logsOf(userB.id);
    expect(rowsB.some((e) => e.provider === 'mcp')).toBe(false);
  });
});
