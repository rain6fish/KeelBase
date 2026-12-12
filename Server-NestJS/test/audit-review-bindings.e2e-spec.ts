// SPDX-License-Identifier: Apache-2.0

/**
 * F-70 on a real database and the real chain: a per-record-class / per-risk-level review binding
 * decides **who may sign which row**, and a reasoned exemption is counted apart from both «reviewed»
 * and «unreviewed».
 *
 * The service is built by hand with a configuration stub because the application's `ConfigService` is
 * frozen when the module is loaded; what this file proves is the real SQL and the real rows, not the
 * module wiring (the boot-time validation of `AUDIT_REVIEW_BINDINGS` is pinned in `env.config.spec`).
 *
 * F-70，在真实库与真实链上：按记录类 / 风险级的复核绑定决定**谁能签哪一行**，带理由的豁免既不算
 * 「已复核」也不算「未复核」。
 *
 * 服务手工装配、配置用桩，因为应用的 `ConfigService` 在模块加载时就已冻结；本文件证的是真实 SQL 与真实
 * 行，不是模块接线（`AUDIT_REVIEW_BINDINGS` 的启动期校验由 `env.config.spec` 钉住）。
 */
import { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, authHeader } from './helpers';
import { AuditService } from '../src/governance-shared/services/audit.service';
import { AuditReviewService } from '../src/governance-shared/services/audit-review.service';

const PASSWORD = 'F70Pass123';

const configWith = (env: Record<string, string>) =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

const BINDINGS_CONFIG = configWith({
  AUDIT_REVIEW_OWNER: 'alice',
  AUDIT_REVIEW_CADENCE_DAYS: '7',
  AUDIT_REVIEW_BINDINGS: JSON.stringify([
    { action: 'chat', owner: 'bob' },
    { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
    { action: 'tool_call', riskLevel: 'R4', owner: 'carol' },
  ]),
});

describe('F-70 per-class review bindings (real chain)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let auditService: AuditService;
  let reviewer: { id: number; username: string };

  const reviewService = () =>
    new AuditReviewService(ds.getRepository('ai_audit_logs') as never, auditService, BINDINGS_CONFIG);

  async function writeRow(
    action: 'chat' | 'navigate' | 'tool_call',
    authorization?: string,
  ): Promise<number> {
    const saved = await auditService.log({
      userId: String(reviewer.id),
      username: 'f70_reviewer',
      action,
      detail: `${action}({})`,
      isError: false,
      authorization,
    });
    return saved.id;
  }

  beforeAll(async () => {
    app = await createTestApp();
    await app.init();
    ds = app.get(DataSource);
    auditService = app.get(AuditService);

    const username = 'f70_reviewer';
    const reg = await registerUser(app, {
      username,
      email: `${username}@test.com`,
      password: PASSWORD,
      nickname: username,
    });
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(reg.accessToken))
      .expect(200);
    reviewer = { id: me.body.data.id as number, username };
  });

  afterAll(async () => {
    await app.close();
  });

  it('the exemption is listed with its owner/reason and counted out of the reviewable total', async () => {
    await writeRow('navigate');
    await writeRow('chat');

    const status = await reviewService().status();

    expect(status.notApplicableClasses).toMatchObject([
      { action: 'navigate', owner: 'alice', reason: 'no business data', rows: 1 },
    ]);
    expect(status.notApplicableRows).toBe(1);
    // One of the two chain rows is exempt, so exactly one is reviewable.
    // 两行里一行豁免 ⇒ 恰好一行可复核。
    expect(status.reviewableRows).toBe(1);
    expect(status.unreviewedRows).toBe(1);
  });

  it('the binding decides who may sign: chat → bob, an R4 tool_call → carol, anything else → the global owner', async () => {
    const chat = await writeRow('chat');
    const r4 = await writeRow('tool_call', JSON.stringify({ allowed: true, riskLevel: 'R4' }));
    const unlevelled = await writeRow('tool_call');
    const service = reviewService();

    await expect(
      service.record({ id: reviewer.id, username: 'bob' }, { fromId: chat, throughId: chat }),
    ).resolves.toMatchObject({ fromId: chat, throughId: chat });

    await expect(
      service.record({ id: reviewer.id, username: 'carol' }, { fromId: r4, throughId: r4 }),
    ).resolves.toMatchObject({ fromId: r4, throughId: r4 });

    // bob does not own the R4 call — carol does.
    // R4 那次调用不归 bob —— 归 carol。
    await expect(
      service.record({ id: reviewer.id, username: 'bob' }, { fromId: r4, throughId: r4 }),
    ).rejects.toThrow(/carol/);

    // A tool_call that recorded no risk level never matches the risk binding; the global owner owns it.
    // 没记风险级的 tool_call 不匹配风险级绑定；它归全局 owner。
    await expect(
      service.record({ id: reviewer.id, username: 'bob' }, { fromId: unlevelled, throughId: unlevelled }),
    ).rejects.toThrow(/alice/);
    await expect(
      service.record({ id: reviewer.id, username: 'alice' }, { fromId: unlevelled, throughId: unlevelled }),
    ).resolves.toMatchObject({ fromId: unlevelled, throughId: unlevelled });
  });

  it('a range spanning two owners cannot be signed by either of them — it has to be split', async () => {
    const chat = await writeRow('chat');
    const r4 = await writeRow('tool_call', JSON.stringify({ allowed: true, riskLevel: 'R4' }));
    const service = reviewService();

    await expect(
      service.record({ id: reviewer.id, username: 'bob' }, { fromId: chat, throughId: r4 }),
    ).rejects.toThrow(/carol|alice/);
    await expect(
      service.record({ id: reviewer.id, username: 'carol' }, { fromId: chat, throughId: r4 }),
    ).rejects.toThrow(/bob|alice/);
  });
});
