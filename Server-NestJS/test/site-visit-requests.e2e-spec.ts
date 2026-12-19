// SPDX-License-Identifier: Apache-2.0

import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, registerUser, authHeader } from './helpers';

/**
 * S6 生成模块 site_visit_requests 的 HTTP 层验证：鉴权、两条业务规则、附件字段与按客户过滤。
 */
describe('Site visit requests (e2e)', () => {
  let app: INestApplication;
  let user: { accessToken: string };

  const dateOnly = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const daysFromToday = (days: number) => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + days);
    return dateOnly(d);
  };
  const makePlan = (over: Record<string, unknown> = {}) => ({
    title: '拜访计划',
    status: 'planned',
    customerId: 101,
    visitDate: daysFromToday(2),
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp();
    user = await registerUser(app, {
      username: 'sv_user',
      email: 'sv_user@test.com',
      password: 'SvUser123',
      nickname: 'SV',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('未认证 → 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/site_visit_requests').expect(401);
  });

  it('缺少客户或日期 → 400', async () => {
    const { customerId, ...withoutCustomer } = makePlan();
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(withoutCustomer)
      .expect(400);
    const { visitDate, ...withoutDate } = makePlan();
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(withoutDate)
      .expect(400);
  });

  it('日期超出未来 7 天或已过期 → 400', async () => {
    for (const visitDate of [daysFromToday(8), daysFromToday(-1)]) {
      await request(app.getHttpServer())
        .post('/api/v1/site_visit_requests')
        .set(authHeader(user.accessToken))
        .send(makePlan({ customerId: 102, visitDate }))
        .expect(400);
    }
  });

  it('创建成功，附件原样返回并出现在列表中', async () => {
    const attachments = { files: ['quote.pdf'] };
    const created = await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(makePlan({ customerId: 201, attachments }))
      .expect(201);

    expect(created.body.data.customerId).toBe(201);
    expect(created.body.data.attachments).toEqual(attachments);
    expect(created.body.data.userId).toBeDefined();

    const list = await request(app.getHttpServer())
      .get('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .expect(200);
    expect(list.body.data.some((row: any) => row.id === created.body.data.id)).toBe(true);
  });

  it('同客户同周重复创建 → 409', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(makePlan({ customerId: 301 }))
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(makePlan({ customerId: 301, visitDate: daysFromToday(4) }))
      .expect(409);
  });

  it('按 customerId 过滤只返回该客户的行', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(makePlan({ customerId: 401 }))
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/site_visit_requests')
      .set(authHeader(user.accessToken))
      .send(makePlan({ customerId: 402 }))
      .expect(201);

    const filtered = await request(app.getHttpServer())
      .get('/api/v1/site_visit_requests?customerId=401')
      .set(authHeader(user.accessToken))
      .expect(200);
    expect(filtered.body.data.length).toBeGreaterThan(0);
    expect(filtered.body.data.every((row: any) => row.customerId === 401)).toBe(true);
  });
});
