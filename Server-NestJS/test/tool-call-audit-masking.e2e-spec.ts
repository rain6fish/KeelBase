// SPDX-License-Identifier: Apache-2.0

/**
 * 5-B, at the behaviour level: a credential in the tool arguments must not reach the audit row.
 *
 * The unit suite proves `buildToolCallAudit` masks; this spec proves the door that builds its own
 * rows does too. It calls the MCP endpoint with `password` / `apiKey` inside the arguments and then
 * reads `ai_audit_logs` back: neither `detail` nor `toolArgs` may contain the plaintext, at least one
 * `[REDACTED]` must be present, and a non-sensitive field must survive.
 *
 * 5-B 的行为级证明：参数里的凭证不得进入审计行。单测证明 `buildToolCallAudit` 会打码；
 * 本 spec 证明**自己组装审计行的那扇门**也会。它经 MCP 端点发起带 `password` / `apiKey` 的调用，
 * 再回读 `ai_audit_logs`：`detail` 与 `toolArgs` 都不得含原文，必须出现至少一个 `[REDACTED]`，
 * 且非敏感字段要留下来。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, authHeader } from './helpers';

interface ToolCallRow {
  id: number;
  userId: string;
  provider: string | null;
  detail: string | null;
  toolArgs: string | null;
}

describe('tool_call 审计行的凭证打码（MCP 门，5-B）', () => {
  let app: INestApplication;
  let token: string;
  let userId: number;

  const PASSWORD = 'S3cr3t-Pass-9f2c';
  const API_KEY = 'AKIA-SECRET-123';

  beforeAll(async () => {
    app = await createTestApp();
    const reg = await registerUser(app, {
      username: 'mask5b',
      email: 'mask5b@example.com',
      password: 'Passw0rd!',
      nickname: 'Mask5B',
    });
    token = reg.accessToken;
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(token))
      .expect(200);
    userId = me.body.data.id;
  });

  afterAll(async () => {
    await app.close();
  });

  const mcpCall = (name: string, args: unknown) =>
    request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(authHeader(token))
      .send({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name, arguments: args },
      });

  async function rowsFor(marker: string): Promise<ToolCallRow[]> {
    const repo = app
      .get(DataSource)
      .getRepository<ToolCallRow>('ai_audit_logs');
    const rows = await repo.find({
      where: { userId: String(userId), provider: 'mcp' },
      order: { id: 'DESC' },
      take: 20,
    });
    return rows.filter((r) => (r.detail ?? '').includes(marker));
  }

  it('放行/扣下路径：detail 与 toolArgs 都不含原文，且非敏感字段仍可读', async () => {
    const marker = `mask-allow-${Date.now()}`;
    await mcpCall('query_events', {
      status: marker,
      password: PASSWORD,
      nested: { apiKey: API_KEY },
    });

    const rows = await rowsFor(marker);
    expect(rows.length).toBeGreaterThan(0);
    const row = rows[0];
    for (const text of [row.detail ?? '', row.toolArgs ?? '']) {
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(API_KEY);
    }
    // Masked, not deleted: the placeholder has to be there, and the benign field survives.
    // 是打码不是删掉：占位符必须在，正常字段也要留下。
    expect(row.detail ?? '').toContain('[REDACTED]');
    expect(row.detail ?? '').toContain(marker);
  });

  it('拒绝路径：被拒那一行同样不得含凭证原文', async () => {
    const marker = `mask-deny-${Date.now()}`;
    await mcpCall('delete_customer', {
      customerId: 1,
      password: PASSWORD,
      note: marker,
    });

    const rows = await rowsFor(marker);
    expect(rows.length).toBeGreaterThan(0);
    const row = rows[0];
    expect(row.detail ?? '').not.toContain(PASSWORD);
    expect(row.toolArgs ?? '').not.toContain(PASSWORD);
    expect(row.detail ?? '').toContain('[REDACTED]');
  });
});
