// SPDX-License-Identifier: Apache-2.0

/**
 * R-11 (F-144) — the receipt, produced by **KeelBase itself** as the target.
 *
 * F-128 proved the receipt path with a real-HTTP stand-in that kept its own acceptance record. R-11's
 * reader named what that still was not: a stand-in. KeelBase as a target kept no record of the keys it
 * accepted, so it could not answer `basis=receipt` about its own writes. This case pins the first-party
 * path end to end:
 *
 * ① a first-party write endpoint (`POST /api/v1/todos`) accepts `Idempotency-Key`;
 * ② an append-only acceptance record answers "was this key accepted?" read-only;
 * ③ the probe, pointed at our own target route, answers `basis=receipt`;
 * ④ a retry carrying the same key does not execute the write twice (and says so on the wire);
 * ⑤ the record is queryable as structured fields — no prose has to be parsed.
 *
 * The target read route is reached over real HTTP by the production `ProxyTargetStatusProbe`, with the
 * writer's delegation identity, exactly as it reaches an external B-path target. Nothing in this file
 * replaces the probe; the probe is the thing under test.
 *
 * R-11（F-144）—— 收据由 **KeelBase 自己**作为目标产出。
 *
 * F-128 用一个保留自己受理记录的真实 HTTP 替身证明了收据这条路。R-11 的读者点名的正是它还不是的东西：
 * 一个替身。KeelBase 作为目标不保留自己受理过的键，故无法就自己的写回答 `basis=receipt`。本用例把一手
 * 路径端到端钉住：① 本方写端点（`POST /api/v1/todos`）接受 `Idempotency-Key`；② 一份只追加的受理记录
 * 只读地回答「这个键受理过吗」；③ 探针指向我们自己的目标路由时答 `basis=receipt`；④ 同键重试不会执行
 * 两次（并在线上说明）；⑤ 记录以结构化字段可查 —— 不必解析散文。
 *
 * 目标读路由由生产代码里的 `ProxyTargetStatusProbe` 走真实 HTTP 访问，携带写入者的委托身份 —— 与它访问
 * 外部 B 路径目标时完全相同。本文件没有替身取代探针；被测的正是探针。
 *
 * Run it alone: `npx jest --config test/jest-e2e.json test/receipt-first-party.e2e-spec.ts`
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, loginAs, authHeader } from './helpers';
import { ToolRegistry } from '../src/ai/tools/tool-registry';
import { SettingsService } from '../src/settings/settings.service';
import { ProxyTargetStatusProbe } from '../src/ai/proxy/target-status';
import type { ProxyTool } from '../src/ai/proxy/proxy-tool';
import { outboundIdempotencyKey } from '../src/ai/proxy/outbound-idempotency';
import { EncryptionService } from '../src/common/utils/encryption';
import { DelegationTokenService } from '../src/auth/delegation-token.service';

describe('R-11 first-party target: the write endpoint accepts a key, the record answers it', () => {
  let app: INestApplication;
  let ds: DataSource;
  let base: string;
  let admin: { token: string; id: number };
  let writer: { token: string; id: number };
  let intruderToken: string;

  const password = 'ReceiptFirstParty123';
  const TOOL = 'proxy_keelbase_self_create';
  let seq = 0;

  const newKey = () => {
    seq += 1;
    return `r11-${Date.now()}-${seq}-${randomBytes(6).toString('hex')}`;
  };

  const claimsRepo = () => ds.getRepository('ai_write_claims');

  async function waitUntilRegistered(name: string, timeoutMs = 5000): Promise<void> {
    const registry = app.get(ToolRegistry);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        registry.getTool(name);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    throw new Error(`tool ${name} was not registered by the hot reload in ${timeoutMs}ms`);
  }

  /** A hold that is past the staleness threshold and still unknown — the state reconcile accepts. */
  async function seedStaleClaim(key: string): Promise<number> {
    const saved = await claimsRepo().save({
      idempotencyKey: key,
      userId: String(writer.id),
      toolName: TOOL,
      argsHash: '0123456789abcdef',
      status: 'claimed',
      decisionState: 'open',
      claimedAt: new Date(Date.now() - 90 * 60_000),
      attempts: 1,
    });
    return (saved as unknown as { id: number }).id;
  }

  const createTodo = (key: string, body: Record<string, unknown>, token = writer.token) =>
    request(app.getHttpServer())
      .post('/api/v1/todos')
      .set(authHeader(token))
      .set('Idempotency-Key', key)
      .send(body);

  beforeAll(async () => {
    app = await createTestApp();
    // A real wire is required: the probe is an HTTP client, and pointing it at this same process is the
    // whole point — a supertest-only assertion would prove the route exists, not that the probe reads it.
    // 必须是一条真线：探针是 HTTP 客户端，而把它指向本进程正是要点 —— 只用 supertest 断言只证明路由在，
    // 证明不了探针读得到。
    await app.listen(0);
    base = await app.getUrl();
    ds = app.get(DataSource);

    const writerName = `r11_writer_${Date.now()}`;
    const writerReg = await registerUser(app, {
      username: writerName,
      email: `${writerName}@test.com`,
      password,
      nickname: 'R11Writer',
    });
    const writerMe = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(writerReg.accessToken))
      .expect(200);
    writer = { token: writerReg.accessToken, id: (writerMe.body.data as { id: number }).id };

    const intruderName = `r11_intruder_${Date.now()}`;
    intruderToken = (
      await registerUser(app, {
        username: intruderName,
        email: `${intruderName}@test.com`,
        password,
        nickname: 'R11Intruder',
      })
    ).accessToken;

    const adminName = `r11_admin_${Date.now()}`;
    const adminReg = await registerUser(app, {
      username: adminName,
      email: `${adminName}@test.com`,
      password,
      nickname: 'R11Admin',
    });
    const adminMe = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(adminReg.accessToken))
      .expect(200);
    const adminId = (adminMe.body.data as { id: number }).id;
    await ds.getRepository('users').update(adminId, { role: 'admin' });
    admin = { token: (await loginAs(app, adminName, password)).accessToken, id: adminId };

    // The self-target: a B-path tool whose status query is this same service. That is what "KeelBase as
    // the target" means on the wire — the probe does not know or care that the far end is us.
    // 自目标：一个 B 路径工具，其状态查询就是本服务自己。这就是线上「KeelBase 作为目标」的样子 ——
    // 探针不知道、也不关心远端是我们。
    await app.get(SettingsService).set(
      'ai_proxy_tools',
      JSON.stringify({
        baseUrl: base,
        audience: 'keelbase-self',
        tools: [
          {
            name: TOOL,
            description: '建待办（目标是 KeelBase 自己）',
            method: 'POST',
            // The write goes to the self-target channel, which authenticates the delegation identity
            // this tool already sends. The public route stays session-only.
            // 写走自目标通道 —— 它认证的正是本工具携带的委托身份；公开路由仍然只认会话身份。
            path: '/api/v1/target/todos',
            parameters: [],
            riskLevel: 'R3',
            statusPath: 'GET /api/v1/target/write-acceptances/{key}',
          },
        ],
      }),
    );
    await waitUntilRegistered(TOOL);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('①④ 同键重试不执行两次，且重试在线上标为回放', async () => {
    const key = newKey();
    const body = { title: `r11 idempotent ${key}` };

    const first = await createTodo(key, body).expect(201);
    const firstId = (first.body.data as { id: number }).id;
    expect(first.headers['idempotency-replayed']).toBeUndefined();

    const second = await createTodo(key, body).expect(201);
    expect((second.body.data as { id: number }).id).toBe(firstId);
    expect(second.headers['idempotency-replayed']).toBe('true');

    // Only one row exists: the retry did not execute the write again.
    // 只有一行：重试没有把这次写再执行一遍。
    const todos = await request(app.getHttpServer())
      .get('/api/v1/todos')
      .set(authHeader(writer.token))
      .expect(200);
    const mine = (todos.body.data as Array<{ id: number; title: string }>).filter(
      (t) => t.title === body.title,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0].id).toBe(firstId);

    // Same key, different request: not a retry of the same operation — refused, still not executed.
    // 同键、不同的请求：不是同一次操作的重试 —— 拒绝，且仍不执行。
    const different = await createTodo(key, { title: `${body.title} (edited)` });
    expect(different.status).toBe(409);

    // Another user's identical-looking request under the same key gets 409, not the writer's response:
    // the key space is global, so a collision must not hand one user another user's object.
    // 另一个用户用同一个键发一个看起来相同的请求，得到 409 而不是写入者的响应 —— 键空间是全局的，
    // 撞键不能把一个人的对象交给另一个人。
    const hijack = await createTodo(key, body, intruderToken);
    expect(hijack.status).toBe(409);
    expect(hijack.body.data ?? null).toBeNull();
    const after = await request(app.getHttpServer())
      .get('/api/v1/todos')
      .set(authHeader(writer.token))
      .expect(200);
    expect(
      (after.body.data as Array<{ title: string }>).filter((t) => t.title.includes(body.title)),
    ).toHaveLength(1);
  });

  it('②⑤ 只追加的受理记录以结构化字段只读作答', async () => {
    const key = newKey();
    const created = await createTodo(key, { title: `r11 record ${key}` }).expect(201);
    const todoId = (created.body.data as { id: number }).id;

    const read = await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${key}`)
      .set(authHeader(writer.token))
      .expect(200);
    const record = read.body.data as {
      state: string;
      events: Array<Record<string, unknown>>;
    };
    // The state is a field, not a sentence — criterion ⑤.
    // 状态是一个字段，不是一句话 —— 判据 ⑤。
    expect(record.state).toBe('executed');
    expect(record.events.map((e) => e.event)).toEqual(['accepted', 'completed']);
    expect(record.events[0]).toMatchObject({
      endpoint: 'POST /api/v1/todos',
      actorUserId: String(writer.id),
    });
    expect(record.events[1]).toMatchObject({
      event: 'completed',
      resultType: 'todo',
      resultId: String(todoId),
    });
    for (const e of record.events) {
      expect(typeof e.requestHash).toBe('string');
      expect(typeof e.at).toBe('string');
    }

    // A key nobody accepted is answered as such, from the same record.
    // 没人受理过的键同样由这份记录作答。
    const unknown = await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${newKey()}`)
      .set(authHeader(writer.token))
      .expect(200);
    expect(unknown.body.data).toMatchObject({ state: 'not_accepted', events: [] });

    // Someone else's key is not this caller's record; 404 rather than a reading (a fabricated
    // `not_accepted` would be false, and "accepted by someone else" is not theirs to see).
    // 别人的键不是这位调用者的记录；回 404 而不是一份读数（编一个 `not_accepted` 是假话，
    // 「被别人受理了」也不是他该看到的）。
    await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${key}`)
      .set(authHeader(intruderToken))
      .expect(404);
  });

  it('③ 探针指向本方目标：受理过的键答 executed/receipt，并据收据了结占位', async () => {
    const key = newKey();
    await createTodo(key, { title: `r11 probe ${key}` }).expect(201);
    const claimId = await seedStaleClaim(key);

    // The probe on the wire, with the writer's delegated identity.
    // 线上的探针，携带写入者的委托身份。
    const probe = app.get(ProxyTargetStatusProbe);
    const reading = await probe.lookup(TOOL, key, String(writer.id), new Date('2026-11-01T00:00:00.000Z'));
    expect(reading).toMatchObject({ conclusion: 'executed', basis: 'receipt', reason: null });
    expect(reading.queryPath).toBe(`/api/v1/target/write-acceptances/${encodeURIComponent(key)}`);

    const reconciled = await request(app.getHttpServer())
      .post(`/api/v1/ai/tool-effects/claims/${claimId}/reconcile`)
      .set(authHeader(admin.token))
      .expect(200);
    expect(reconciled.body.data).toMatchObject({
      outcome: 'reconciled',
      conclusion: 'executed',
      claimStatus: 'settled',
    });
    expect(reconciled.body.data.evidence).toMatchObject({
      conclusion: 'executed',
      basis: 'receipt',
    });
  });

  /**
   * The whole B-path write, exercised end to end: the production `ProxyTool` sends the request over real
   * HTTP with the writer's delegation token and the ledger's key (taken from the outbound scope), the
   * self-target channel accepts it, and the acceptance record — not a seeded fixture — is what the probe
   * and the auditor read afterwards. A retry inside the same scope gets the stored first response.
   *
   * 整条 B 路径写端到端跑一遍：生产 `ProxyTool` 用写入者的委托 token 与账本的键（取自出站作用域）走真实
   * HTTP 发出请求，自目标通道受理它，随后探针与审计者读到的受理记录 —— 而不是预置夹具 —— 就是这次写留下的。
   * 同一作用域内的重试拿到存下的首次响应。
   */
  it('代理工具经自目标通道写入：键被受理、探针读到 executed/receipt、同键重试回放', async () => {
    const tool = app.get(ToolRegistry).getTool(TOOL) as unknown as ProxyTool;
    const key = newKey();
    const title = `r11 via proxy ${key}`;

    const first = await outboundIdempotencyKey.run(key, () =>
      tool.execute({ title }, String(writer.id)),
    );
    expect(first.success).toBe(true);
    const created = (first.data as { data: { id: number; title: string } }).data;
    expect(created.title).toBe(title);

    const record = await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${key}`)
      .set(authHeader(writer.token))
      .expect(200);
    expect(record.body.data).toMatchObject({ state: 'executed' });
    expect((record.body.data.events as Array<Record<string, unknown>>)[0]).toMatchObject({
      event: 'accepted',
      endpoint: 'POST /api/v1/target/todos',
      actorUserId: String(writer.id),
    });
    expect((record.body.data.events as Array<Record<string, unknown>>)[1]).toMatchObject({
      event: 'completed',
      resultType: 'todo',
      resultId: String(created.id),
    });

    // The machine write is audited under the real actor, not anonymously — the guard's `request.user`.
    // 这次机器写以真实操作人入审计，而不是匿名 —— 来自守卫设置的 `request.user`。
    const auditRows = (await ds.getRepository('operation_audit_logs').find({
      where: { userId: writer.id },
    })) as unknown as Array<{ path: string }>;
    expect(auditRows.some((row) => row.path.includes('/api/v1/target/todos'))).toBe(true);

    // Same key inside the same scope: the stored first response, not a second todo.
    // 同一作用域、同一个键：拿回存下的首次响应，而不是第二条待办。
    const replay = await outboundIdempotencyKey.run(key, () =>
      tool.execute({ title }, String(writer.id)),
    );
    expect(replay.success).toBe(true);
    expect((replay.data as { data: { id: number } }).data.id).toBe(created.id);

    const todos = await request(app.getHttpServer())
      .get('/api/v1/todos')
      .set(authHeader(writer.token))
      .expect(200);
    expect((todos.body.data as Array<{ title: string }>).filter((t) => t.title === title)).toHaveLength(
      1,
    );

    // The probe asks as the same writer and reads the same record.
    // 探针按同一个写入者身份询问，读的是同一份记录。
    const probe = app.get(ProxyTargetStatusProbe);
    const reading = await probe.lookup(TOOL, key, String(writer.id), new Date('2026-11-01T00:00:00.000Z'));
    expect(reading).toMatchObject({ conclusion: 'executed', basis: 'receipt', reason: null });
  });

  /**
   * OIDC identities use the channel too. The row stores `providerId` encrypted, but the signed token
   * carries the **plaintext** subject (what the claims schema defines); the guard resolves it through
   * the same `providerHash` index the OAuth login uses. This case proves it with a real proxy write:
   * the signed token's `sub`, the acceptance record, the probe and the audit all name the OIDC user.
   *
   * OIDC 身份同样能用这条通道。用户行里的 `providerId` 是加密的，但签出的 token 携带的是**明文**主体
   * （claims 契约定义的就是它）；守卫走 OAuth 登录同一套 `providerHash` 索引解析。本用例用一次真实的代理
   * 写证明：签出 token 的 `sub`、受理记录、探针与审计都指向那个 OIDC 用户。
   */
  it('OIDC 委托：token 发明文主体，按 providerHash 解析到用户并可写/可查', async () => {
    const subject = `oidc|r11-${Date.now()}`;
    const encryption = app.get(EncryptionService);
    const oidcUser = (await ds.getRepository('users').save({
      username: `r11_oidc_${Date.now()}`,
      email: `r11_oidc_${Date.now()}@test.com`,
      password: 'not-a-real-password-hash',
      nickname: 'R11OIDC',
      provider: 'oidc',
      providerId: encryption.encrypt(subject),
      providerHash: encryption.hmac(subject),
      emailVerified: true,
      role: 'user',
    })) as unknown as { id: number };

    // The signed token itself carries the plaintext subject — what the claims schema defines.
    // 签出的 token 本身携带明文主体 —— claims 契约定义的就是它。
    const delegation = app.get(DelegationTokenService);
    const signed = await delegation.sign(String(oidcUser.id), 'keelbase-self');
    expect(signed.subject).toBe(subject);
    expect(delegation.verify(signed.token).sub).toBe(subject);

    const tool = app.get(ToolRegistry).getTool(TOOL) as unknown as ProxyTool;
    const key = newKey();
    const title = `r11 oidc ${key}`;
    const result = await outboundIdempotencyKey.run(key, () =>
      tool.execute({ title }, String(oidcUser.id)),
    );
    expect(result.success).toBe(true);

    // Admin may read any key; the actor named is the OIDC user, not an anonymous write.
    // 管理员可读任意键；记录点名的是那个 OIDC 用户，而不是一次匿名写。
    const record = await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${key}`)
      .set(authHeader(admin.token))
      .expect(200);
    expect((record.body.data.events as Array<Record<string, unknown>>)[0]).toMatchObject({
      event: 'accepted',
      endpoint: 'POST /api/v1/target/todos',
      actorUserId: String(oidcUser.id),
    });

    const probe = app.get(ProxyTargetStatusProbe);
    const reading = await probe.lookup(TOOL, key, String(oidcUser.id), new Date('2026-11-01T00:00:00.000Z'));
    expect(reading).toMatchObject({ conclusion: 'executed', basis: 'receipt', reason: null });
  });

  /**
   * The boundary the interceptor's header states: Nest runs pipes inside `next.handle()`, so a request
   * rejected by validation has already spent its key. Retrying the **same operation** with a corrected
   * body is a different request under the same key and is refused (409); the record says `failed`, and
   * nothing was written either time.
   *
   * 拦截器头注写明的边界：Nest 的管道在 `next.handle()` 内部执行，故被校验拒掉的请求已经花掉键。用改正后
   * 的请求体重试**同一次操作**，在同键下就是不同请求，被 409 拒绝；记录为 `failed`，两次都没有写入。
   */
  it('校验失败也花掉键：修正后的同键重试仍是 409，且两次都没写', async () => {
    const key = newKey();
    const bad = await createTodo(key, { description: 'no title' });
    expect(bad.status).toBe(400);

    const fixed = await createTodo(key, { title: `r11 fixed ${key}` });
    expect(fixed.status).toBe(409);

    const todos = await request(app.getHttpServer())
      .get('/api/v1/todos')
      .set(authHeader(writer.token))
      .expect(200);
    expect(
      (todos.body.data as Array<{ title: string }>).filter((t) => t.title === `r11 fixed ${key}`),
    ).toHaveLength(0);

    const record = await request(app.getHttpServer())
      .get(`/api/v1/write-acceptances/${key}`)
      .set(authHeader(writer.token))
      .expect(200);
    expect(record.body.data.state).toBe('failed');
    expect((record.body.data.events as Array<{ event: string }>).map((e) => e.event)).toEqual([
      'accepted',
      'failed',
    ]);
  });

  it('③ 未受理的键答 not_executed/receipt，收据对任何效果都放行重试', async () => {
    const key = newKey();
    const claimId = await seedStaleClaim(key);

    const probe = app.get(ProxyTargetStatusProbe);
    const reading = await probe.lookup(TOOL, key, String(writer.id), new Date('2026-11-01T00:00:00.000Z'));
    expect(reading).toMatchObject({ conclusion: 'not_executed', basis: 'receipt' });

    const reconciled = await request(app.getHttpServer())
      .post(`/api/v1/ai/tool-effects/claims/${claimId}/reconcile`)
      .set(authHeader(admin.token))
      .expect(200);
    expect(reconciled.body.data).toMatchObject({
      outcome: 'reconciled',
      conclusion: 'not_executed',
      claimStatus: 'released',
    });
  });

  it('目标读路由不是公开的：无身份 401', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/target/write-acceptances/${newKey()}`)
      .expect(401);
  });
});
