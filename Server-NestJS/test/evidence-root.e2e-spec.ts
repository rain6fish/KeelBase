// SPDX-License-Identifier: Apache-2.0

import { HttpStatus, INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import request from 'supertest';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { writeFileSync, rmSync, mkdtempSync, readFileSync } from 'fs';
import { join } from 'path';
import { createTestApp, registerUser, authHeader } from './helpers';
import { TargetStatusLookupRow } from '../src/governance-shared/entities/target-status-lookup.entity';
import { CrmService } from '../src/crm/crm.service';
import { AiToolEffectsService } from '../src/governance-shared/services/ai-tool-effects.service';
import { CreateFollowupTaskTool } from '../src/ai/tools/create-followup-task.tool';
import { AuditService } from '../src/governance-shared/services/audit.service';
import { buildAnchor } from '../src/ai/audit/evidence-anchor';

/**
 * KB-3 证据根契约 e2e（docs/evidence-root.spec.md §7 验收：seed 一条 AI 写 → 导出 /6 → digest 复算 PASS → 撬链 FAIL）。
 * 确定性（无 LLM）：REST 建客户 → CreateFollowupTaskTool 写任务 → AiToolEffectsService.record 登记副作用 →
 * **真实三源装配（1.0.8 review-deferred 1.1）**：REST 写同一 crm_task（operation_audit 链行）+ 真实 AuditService.log
 * 落同 conversationId 的 ai_audit_logs 行（chat + tool_call，真实哈希链）→ 导出三源锚齐（ai-audit/op-audit/side-effect）
 * → root.digest===sha256(anchors)（与 verify-evidence 同算法）；非本人 404；改锚 hash → digest 复算不匹配。
 * ④ verify-evidence --key 离线全量验证：真实 AI/op 链行按 AUDIT_HMAC_KEY（.env.test 显式配置）全量重算 PASS。
 */
describe('证据根契约（KB-3，当前 /6）', () => {
  let app: INestApplication;
  let userA: { accessToken: string };
  let userB: { accessToken: string };
  let userAId: number;
  let effectsService: AiToolEffectsService;
  let customerId: number;
  let taskId: number;
  /** The write key shared by the claim and the target-status lookup table. / 占位行与读数表共用的写键。 */
  let writeKey: string;

  const digestOf = (anchors: Array<{ hash: string }>): string =>
    createHash('sha256').update(JSON.stringify(anchors)).digest('hex');

  beforeAll(async () => {
    app = await createTestApp();
    userA = await registerUser(app, {
      username: 'evroot_a',
      email: 'evroot_a@test.com',
      password: 'EvRootA1234',
      nickname: 'EvRootA',
    });
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(userA.accessToken))
      .expect(200);
    userAId = (me.body.data as { id: number }).id;
    userB = await registerUser(app, {
      username: 'evroot_b',
      email: 'evroot_b@test.com',
      password: 'EvRootB1234',
      nickname: 'EvRootB',
    });
    effectsService = app.get(AiToolEffectsService);

    // 造一条 AI 写动作：REST 建客户 + 工具写任务（镜像确认后执行路径）+ 副作用登记
    const cus = await request(app.getHttpServer())
      .post('/api/v1/crm/customers')
      .set(authHeader(userA.accessToken))
      .send({ name: `evidence-root 客户 ${Date.now()}`, company: 'EvRootCo', status: 'active', riskLevel: 'low' })
      .expect(201);
    customerId = (cus.body.data as { id: number }).id;

    const crmService = app.get(CrmService);
    const tool = new CreateFollowupTaskTool(crmService);
    const res = await tool.execute(
      { customerId, title: '证据根导出用跟进任务', dueDate: '2026-09-10T10:00:00Z' },
      String(userAId),
    );
    taskId = (res.data as { id: number }).id;
    expect(taskId).toBeDefined();

    const effect = await effectsService.record(
      {
        userId: String(userAId),
        conversationId: 'evidence-root-e2e-1',
        toolName: 'create_followup_task',
        args: { customerId, title: '证据根导出用跟进任务' },
      } as never,
      'crm_task',
      taskId,
    );
    writeKey = effect.idempotencyKey;

    // 真实三源装配（1.0.8 review-deferred 1.1）：op 链 = REST 写同一 crm_task（operation_audit 行 targetId=taskId）；
    // ai 链 = 真实 AuditService.log 落 ai_audit_logs（真实哈希链、同 conversationId）——导出不再只有副作用单锚
    await request(app.getHttpServer())
      .post(`/api/v1/crm/tasks/${taskId}/complete`)
      .set(authHeader(userA.accessToken))
      .expect(HttpStatus.OK);
    const audit = app.get(AuditService);
    await audit.log({
      userId: String(userAId),
      conversationId: 'evidence-root-e2e-1',
      action: 'chat',
      detail: '证据根导出：请给该客户建跟进任务',
      isError: false,
    });
    await audit.log({
      userId: String(userAId),
      conversationId: 'evidence-root-e2e-1',
      action: 'tool_call',
      detail: `create_followup_task({"customerId":${customerId},"title":"证据根导出用跟进任务"})`,
      isError: false,
      // The trigger row carries **both columns**, and `tool` is the pairing key: `getEvidenceRoot`'s
      // candidate filter reads the `tool` **column** (`(l.tool ?? null) === effect.toolName`), because
      // C-3's whole point is that the evaluation surface stops parsing free text. A fixture row that
      // only spells the tool name inside `detail` is therefore **not a candidate** — no trigger row, no
      // `ai-audit` anchor. This fixture predated the column read and kept passing until the e2e ran.
      //
      // 触发行带**那两列**，而 `tool` 是配对键：`getEvidenceRoot` 的候选过滤读的是 `tool` **列**
      // （`(l.tool ?? null) === effect.toolName`）—— 因为 `C-3` 的要点正是评估面**不再解析自由文本**。
      // 故只在 `detail` 里写出工具名的夹具行**不再是一个候选**：没有触发行，也就没有 `ai-audit` 锚。
      // 本夹具早于那次按列读，一直跑绿，直到这条 e2e 真的跑起来。
      outcome: 'executed',
      tool: 'create_followup_task',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const exportRoot = (token: string, expectedStatus: number) =>
    request(app.getHttpServer())
      .get(`/api/v1/ai/governance/evidence-root/crm_task/${taskId}`)
      .set(authHeader(token))
      .expect(expectedStatus);

  it('① 本人导出 /7：action/root.anchors 结构 + 真实三源锚齐 + coverage 段 + root.digest 可离线复算（PASS）', async () => {
    const res = await exportRoot(userA.accessToken, 200);
    const pkg = res.body.data as any;
    expect(pkg.format).toBe('keelbase-audit-evidence/7');
    // AW-3：/4 不允许有这句空口 —— 一份包必须交代它读了什么、看不了什么。
    expect(pkg.coverage).toBeDefined();
    expect(['complete', 'partial', 'unknown']).toContain(pkg.coverage.verdict);
    expect(pkg.coverage.scope).toMatchObject({ kind: 'action', subjectRef: `crm_task:${taskId}` });
    expect(pkg.action.id).toBe(`crm_task:${taskId}`);
    expect(pkg.action.effectId).toBeDefined();
    expect(pkg.exportedAt).toBeDefined();
    // v1.25.0 `/7`: the revoke state is carried and read live — the task exists and is not soft-deleted.
    // v1.25.0 `/7`：撤销态随包带走、且是现读的 —— 任务存在且未被软删。
    expect(pkg.revokeState).toEqual({
      revokeStatus: null,
      targetSoftDeleted: false,
      observedAt: pkg.exportedAt,
    });
    const anchors = pkg.root?.anchors ?? [];
    expect(anchors.length).toBeGreaterThan(0);
    anchors.forEach((a: { hash: string }) => expect(a.hash).toMatch(/^[0-9a-f]{64}$/));
    // 与 verify-evidence v3 同算法：digest = sha256(canonical anchors)，免钥可复现
    expect(pkg.root.digest).toBe(digestOf(anchors));
    // 真实三源装配（1.0.8 review-deferred 1.1）：ai-audit + op-audit + side-effect 锚齐，子链非空
    expect(anchors.map((a: { kind?: string }) => a.kind).sort()).toEqual(['ai-audit', 'op-audit', 'side-effect']);
    expect(pkg.chains?.aiAudit?.length).toBeGreaterThan(0);
    expect(pkg.chains?.operationAudit?.length).toBeGreaterThan(0);
  });

  it('② 非本人非 admin → 404（数据隔离；按用户收窄，不确认该动作存在）', async () => {
    const res = await exportRoot(userB.accessToken, 404);
    expect(res.body).toBeDefined();
  });

  it('③ 撬锚检测：改 root.anchors[0].hash 一位 → digest 复算不匹配（离线 FAIL 分支等价）', async () => {
    const res = await exportRoot(userA.accessToken, 200);
    const pkg = res.body.data as any;
    const anchors = [...(pkg.root?.anchors ?? [])];
    expect(anchors.length).toBeGreaterThan(0);
    const flipped = { ...anchors[0], hash: (anchors[0].hash[0] === '0' ? '1' : '0') + anchors[0].hash.slice(1) };
    const tampered = [flipped, ...anchors.slice(1)];
    // 改锚后 digest 不再等于 sha256(tampered)——等于 verify-evidence 的 FAIL 判定
    expect(digestOf(tampered)).not.toBe(pkg.root.digest);
  });

  it('④ 真实 verify-evidence.mjs --key 离线全量验证：整包 canonical HMAC + 真实 AI/op 链行全量重算 PASS，篡改 exportedAt 后 FAIL', async () => {
    // 链签名键 = AUDIT_HMAC_KEY（.env.test 显式配置，W4-②/HS-11）；离线全量重算与写入同 key。
    // 不可回退 ENCRYPTION_KEY：链实际用 legacy 派生键 HMAC('keelbase:audit-chain:v1', ENCRYPTION_KEY)，
    // 回退会把「缺 AUDIT_HMAC_KEY」误报成「子链重算不匹配」而非清晰的配置缺口。
    const key = process.env.AUDIT_HMAC_KEY ?? '';
    expect(key.length).toBe(64); // 配置缺口暴露为失败而非静默跳过
    const res = await exportRoot(userA.accessToken, 200);
    const pkg = res.body.data as any;
    const file = join(tmpdir(), `evroot-key-${Date.now()}.json`);
    const script = join(__dirname, '../scripts/verify-evidence.mjs');
    try {
      writeFileSync(file, JSON.stringify(pkg));
      // PASS：真实离线脚本 --key 全量重算真实三源链行（AI + operationAudit）+ 整包 canonical HMAC 签名验证（exit 0）
      const out = execFileSync(process.execPath, [script, file, '--key', key], { encoding: 'utf8' });
      expect(out).toContain('PASS');
      // 非 vacuous：断言子链确有 ≥1 行被重算（空子链时脚本同样打印「0 行…全部匹配」并 PASS）
      expect(out).toMatch(/子链内容重算（--key）：[1-9]\d* 行 payload 全部匹配/);
      // 篡改 canonical 内 exportedAt → 整包 HMAC 重算不匹配 → FAIL（exit 1；原因须为签名不匹配，而非脚本异常）
      const tampered = { ...pkg, exportedAt: '2999-01-01T00:00:00.000Z' };
      writeFileSync(file, JSON.stringify(tampered));
      let status: number | undefined;
      let stdout = '';
      try {
        execFileSync(process.execPath, [script, file, '--key', key], { encoding: 'utf8' });
      } catch (err) {
        status = (err as { status?: number }).status;
        stdout = String((err as { stdout?: string }).stdout ?? '');
      }
      expect(status).toBe(1);
      expect(stdout).toContain('证据根签名'); // FAIL 原因 = 签名不匹配，而非脚本异常/缺文件
    } finally {
      rmSync(file, { force: true });
    }
  });

  /**
   * ⑤ §11 国密双签（docs/evidence-root.spec.md §11 / 私库《D4 触发执行包》§4 验收）：
   * 配 SM2_PRIVATE_KEY → 导出包 signature 由字符串升为对象（hmac + sm2）；**第三方持公钥离线独立验签 PASS**；
   * 改 canonical 一字节 → 验签 FAIL。这是「技术防篡改 → 可对外举证」的落点，故两个方向都要断。
   */
  it('⑤ SM2 国密双签：signature={hmac,sm2} 且第三方公钥离线验签 PASS，改 canonical 一字节 → FAIL', async () => {
    let priv: string;
    try {
      execFileSync('openssl', ['version'], { stdio: 'ignore' });
      const dir = mkdtempSync(join(tmpdir(), 'evroot-sm2-'));
      const privPath = join(dir, 'k.pem');
      execFileSync('openssl', ['genpkey', '-algorithm', 'SM2', '-out', privPath]);
      priv = readFileSync(privPath, 'utf8');
      rmSync(dir, { recursive: true, force: true });
    } catch {
      console.warn('  — 跳过：宿主无 openssl（SM2 需 openssl 1.1.1+）');
      return;
    }

    const prevPriv = process.env.SM2_PRIVATE_KEY;
    const prevKeyId = process.env.SM2_KEY_ID;
    const file = join(tmpdir(), `evroot-sm2-${Date.now()}.json`);
    const script = join(__dirname, '../scripts/verify-evidence.mjs');

    try {
      process.env.SM2_PRIVATE_KEY = priv;
      process.env.SM2_KEY_ID = 'e2e-sm2-key';
      const res = await exportRoot(userA.accessToken, 200);
      const pkg = res.body.data as any;

      // 形态：双签并存（HMAC 保留于 signature.hmac，SM2 为非对称段）
      expect(typeof pkg.signature).toBe('object');
      expect(pkg.signature.hmac).toMatch(/^[0-9a-f]{64}$/);
      expect(pkg.signature.sm2).toMatchObject({ alg: 'SM2-with-SM3', encoding: 'raw', keyId: 'e2e-sm2-key' });
      expect(pkg.signature.sm2.publicKey).toMatch(/^04[0-9a-f]{128}$/);
      expect(pkg.signature.sm2.value).toMatch(/^[0-9a-f]{128}$/);
      writeFileSync(file, JSON.stringify(pkg));

      // 第三方独立验签：只给公钥（不给共享密钥）也必须 PASS —— 这正是非对称签名的意义
      const out = execFileSync(process.execPath, [script, file, '--sm2-pubkey', pkg.signature.sm2.publicKey], {
        encoding: 'utf8',
      });
      expect(out).toContain('PASS');
      expect(out).toMatch(/signature\.sm2 验签（SM2-with-SM3，第三方公钥独立验）/);

      // 改 canonical 覆盖的字段 → SM2 验签必 FAIL（无 --key，隔离出 SM2 分支，证明失败源自验签而非 HMAC）
      writeFileSync(file, JSON.stringify({ ...pkg, exportedAt: '2999-01-01T00:00:00.000Z' }));
      let status: number | undefined;
      let stdout = '';
      try {
        execFileSync(process.execPath, [script, file, '--sm2-pubkey', pkg.signature.sm2.publicKey], { encoding: 'utf8' });
      } catch (err) {
        status = (err as { status?: number }).status;
        stdout = String((err as { stdout?: string }).stdout ?? '');
      }
      expect(status).toBe(1);
      expect(stdout).toMatch(/signature\.sm2 验签 — 验签不通过/);
    } finally {
      rmSync(file, { force: true });
      if (prevPriv === undefined) delete process.env.SM2_PRIVATE_KEY;
      else process.env.SM2_PRIVATE_KEY = prevPriv;
      if (prevKeyId === undefined) delete process.env.SM2_KEY_ID;
      else process.env.SM2_KEY_ID = prevKeyId;
    }
  });

  /**
   * ⑥ §11.3 定期根锚：当日导出的包 → anchor 覆盖该包 root.digest + 聚合自洽 + 锚签名可独立验。
   * 锚由 `scripts/build-evidence-anchor.ts` 产出；此处用同一份聚合算法在测试内复现，并跑离线脚本的 --anchor 校验。
   */
  it('⑥ 根锚：本包 root.digest 入锚 + 聚合可复现 + --anchor 联合校验通过', async () => {
    let priv: string;
    try {
      execFileSync('openssl', ['version'], { stdio: 'ignore' });
      const dir = mkdtempSync(join(tmpdir(), 'evroot-anchor-'));
      const privPath = join(dir, 'k.pem');
      execFileSync('openssl', ['genpkey', '-algorithm', 'SM2', '-out', privPath]);
      priv = readFileSync(privPath, 'utf8');
      rmSync(dir, { recursive: true, force: true });
    } catch {
      console.warn('  — 跳过：宿主无 openssl（SM2 需 openssl 1.1.1+）');
      return;
    }

    const prevPriv = process.env.SM2_PRIVATE_KEY;
    const file = join(tmpdir(), `evroot-anchor-pkg-${Date.now()}.json`);
    const anchorFile = join(tmpdir(), `evroot-anchor-${Date.now()}.json`);
    const script = join(__dirname, '../scripts/verify-evidence.mjs');

    try {
      process.env.SM2_PRIVATE_KEY = priv;
      const pkg = (await exportRoot(userA.accessToken, 200)).body.data as any;
      writeFileSync(file, JSON.stringify(pkg));

      // 用与 scripts/build-evidence-anchor.ts 相同的聚合算法产锚（同日集合 = 本包 + 另一枚占位 digest）
      const anchor = buildAnchor({ date: pkg.exportedAt.slice(0, 10), digests: [pkg.root.digest, 'f'.repeat(64)] });
      writeFileSync(anchorFile, JSON.stringify(anchor));
      expect(anchor.digests).toContain(pkg.root.digest);
      expect(anchor.count).toBe(2);

      const out = execFileSync(
        process.execPath,
        [script, file, '--sm2-pubkey', anchor.sm2.publicKey, '--anchor', anchorFile],
        { encoding: 'utf8' },
      );
      expect(out).toMatch(/本包 root\.digest 在该日锚的覆盖范围内/);
      expect(out).toMatch(/锚 rootDigest 与 digests 聚合一致（本地复现/);
      expect(out).toMatch(/锚 SM2 验签（rootDigest 的国密签名）/);
      expect(out).toContain('PASS');
    } finally {
      rmSync(file, { force: true });
      rmSync(anchorFile, { force: true });
      if (prevPriv === undefined) delete process.env.SM2_PRIVATE_KEY;
      else process.env.SM2_PRIVATE_KEY = prevPriv;
    }
  });

  /**
   * ⑦ R-10b: the target-status reading kinds travel with the `/6` package and are **inside the
   * signed canonical** — flipping one kind breaks the signature.
   * ⑦ R-10b：目标状态读数的种类随 `/6` 包带走，且**进签名 canonical**——改一个种类即破签。
   */
  it('⑦ 入签附段：/6 带走两次读数及其种类（current_state / receipt），改种类 ⇒ 验签 FAIL', async () => {
    expect(writeKey).toBeTruthy();
    const repo = app.get<Repository<TargetStatusLookupRow>>(getRepositoryToken(TargetStatusLookupRow));
    await repo.save([
      repo.create({
        idempotencyKey: writeKey,
        toolName: 'create_followup_task',
        lookedUpBy: 'admin',
        asUserId: String(userAId),
        queryMethod: 'GET',
        queryPath: `/records/${writeKey}`,
        conclusion: 'not_executed',
        reason: null,
        basis: 'current_state',
      }),
      repo.create({
        idempotencyKey: writeKey,
        toolName: 'create_followup_task',
        lookedUpBy: 'admin',
        asUserId: String(userAId),
        queryMethod: 'GET',
        queryPath: `/records/${writeKey}`,
        conclusion: 'not_executed',
        reason: null,
        basis: 'receipt',
      }),
    ]);

    const pkg = (await exportRoot(userA.accessToken, 200)).body.data as any;
    // The two kinds are distinguishable inside the package; newest first (the later row's id is larger).
    // 两种读数的种类在包本身可区分；最近在前（后插入的行 id 更大）。
    expect(pkg.targetStatusReadings.map((r: any) => r.basis)).toEqual(['receipt', 'current_state']);

    const key = process.env.AUDIT_HMAC_KEY ?? '';
    expect(key.length).toBe(64); // same config requirement as ④; a missing key must be a failure, not a skip
    const file = join(tmpdir(), `evroot-readings-${Date.now()}.json`);
    try {
      writeFileSync(file, JSON.stringify(pkg));
      // PASS: the real verifier recomputes the `/7` canonical, which includes the section (and the
      // signed revoke state).
      // PASS：真实验证器重算 `/7` canonical，而它含本段（与入签撤销态）。
      const out = execFileSync(
        process.execPath,
        [join(__dirname, '../scripts/verify-evidence.mjs'), file, '--key', key],
        { encoding: 'utf8' },
      );
      expect(out).toContain('PASS');

      // Non-vacuous: flip one `basis`; the signature must fail (the section is signed, not advisory).
      // 非空证：改一个 `basis`，签名必须失败（本段入签，不是仅供参考）。
      const tampered = {
        ...pkg,
        targetStatusReadings: pkg.targetStatusReadings.map((r: any, i: number) =>
          i === 0 ? { ...r, basis: 'current_state' } : r,
        ),
      };
      writeFileSync(file, JSON.stringify(tampered));
      let status: number | undefined;
      let stdout = '';
      try {
        execFileSync(process.execPath, [join(__dirname, '../scripts/verify-evidence.mjs'), file, '--key', key], {
          encoding: 'utf8',
        });
      } catch (err) {
        status = (err as { status?: number }).status;
        stdout = String((err as { stdout?: string }).stdout ?? '');
      }
      expect(status).toBe(1);
      expect(stdout).toContain('证据根签名');

      // v1.25.0: flipping the signed `revokeState` must fail too — `reversed` rests on those bytes.
      // v1.25.0：翻转入签的 `revokeState` 同样必须失败 —— `reversed` 立在这几个字节上。
      const flippedRevoke = {
        ...pkg,
        revokeState: { ...pkg.revokeState, targetSoftDeleted: !pkg.revokeState.targetSoftDeleted },
      };
      writeFileSync(file, JSON.stringify(flippedRevoke));
      let revokeStatus: number | undefined;
      let revokeStdout = '';
      try {
        execFileSync(process.execPath, [join(__dirname, '../scripts/verify-evidence.mjs'), file, '--key', key], {
          encoding: 'utf8',
        });
      } catch (err) {
        revokeStatus = (err as { status?: number }).status;
        revokeStdout = String((err as { stdout?: string }).stdout ?? '');
      }
      expect(revokeStatus).toBe(1);
      expect(revokeStdout).toContain('证据根签名');
    } finally {
      rmSync(file, { force: true });
    }
  });
});
