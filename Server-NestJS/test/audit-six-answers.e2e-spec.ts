// SPDX-License-Identifier: Apache-2.0

/**
 * U1 against a real DI container and a real database: search by business object + closed period,
 * and export the six answers.
 *
 * The acceptance is the minute's own:
 *   - an `audit_reader` fills only "Customer #9005 + a period" and gets **every** linked row;
 *   - the export has **six columns** and **zero internal names**;
 *   - a query with no match says "no match" in words;
 *   - `common` (a plain user) gets **403** on export.
 *
 * The object is reached the only identity-based way: effect → claim → audit row. A blocked row that
 * never produced a claim is still in the period, and its Object cell answers "Not recorded" — the
 * answer the minute recorded for exactly that case.
 *
 * U1 在真实 DI 容器与真实库上：按业务对象 + 闭合期间检索，并导出六问。
 *
 * 验收就是纪要自己的那几条：审计读者只填「客户 #9005 + 时间区间」即得**全部**相连的行；导出**六列**且
 * **0 处内部名**；无匹配用话说「无匹配」；`common`（普通用户）导出 **403**。
 *
 * 对象只按唯一按身份搭的那条路到达：副作用 → 占位行 → 审计行。一笔从未产生占位行的被拦动作仍在期间
 * 内，其「对象」列答「未记录」—— 正是纪要为这一格记下的答案。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, registerUser, loginAs, authHeader } from './helpers';
import { scanForInternalNames } from './answer-vocabulary-scan';

interface AnswerMatrix {
  headers: string[];
  rows: string[][];
  match: {
    objectType: string | null;
    objectId: number | null;
    since: string | null;
    until: string | null;
    count: number;
    found: boolean;
    truncated: boolean;
    statement: string;
  };
}

describe('U1: search by business object + export the six answers', () => {
  let app: INestApplication;
  let ds: DataSource;
  let auditor: { token: string; id: number };
  let admin: { token: string; id: number };
  let userA: { token: string; id: number };

  const password = 'AudPass123';
  const SINCE = '2026-11-05T10:00:00Z';
  const UNTIL = '2026-11-05T11:00:00Z';

  let inObjectId: number;
  let secondApprovalId: number;
  let otherObjectId: number;
  let outOfPeriodId: number;
  let blockedNoClaimId: number;
  let expiryNoClaimId: number;

  async function makeUser(username: string, role?: 'auditor' | 'admin') {
    const reg = await registerUser(app, {
      username,
      email: `${username}@test.com`,
      password,
      nickname: username,
    });
    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set(authHeader(reg.accessToken))
      .expect(200);
    const id = me.body.data.id as number;
    if (!role) return { token: reg.accessToken, id };
    await ds.getRepository('users').update(id, { role });
    const relogin = await loginAs(app, username, password);
    return { token: relogin.accessToken, id };
  }

  async function insertAuditRow(opts: {
    userId: number;
    username: string;
    createdAt: Date;
    tool: string;
    outcome: string | null;
    isError?: boolean;
    authorization?: string | null;
    action?: string;
    conversationId?: string;
    detail?: string;
    releaseLookups?: string | null;
  }): Promise<number> {
    const repo = ds.getRepository('ai_audit_logs');
    const saved = await repo.save({
      userId: String(opts.userId),
      username: opts.username,
      action: opts.action ?? 'tool_call',
      tool: opts.tool,
      outcome: opts.outcome,
      detail: opts.detail ?? `${opts.tool}({})`,
      releaseLookups: opts.releaseLookups ?? null,
      isError: opts.isError ?? false,
      authorization: opts.authorization ?? null,
      conversationId: opts.conversationId ?? `conv-${opts.username}-${opts.tool}`,
    });
    const id = (saved as unknown as { id: number }).id;
    await repo.update(id, { createdAt: opts.createdAt });
    return id;
  }

  async function insertEffect(over: {
    key: string;
    userId: number;
    tool: string;
    resultType: string;
    resultId: number;
  }): Promise<number> {
    const saved = await ds.getRepository('ai_tool_side_effects').save({
      idempotencyKey: over.key,
      userId: String(over.userId),
      conversationId: `conv-${over.key}`,
      toolName: over.tool,
      argsHash: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      resultType: over.resultType,
      resultId: over.resultId,
    });
    return (saved as unknown as { id: number }).id;
  }

  async function insertClaim(over: {
    key: string;
    userId: number;
    tool: string;
    effectId: number;
    auditRowId: number;
    authorizationRef?: string;
  }): Promise<void> {
    await ds.getRepository('ai_write_claims').save({
      idempotencyKey: over.key,
      userId: String(over.userId),
      conversationId: `conv-${over.key}`,
      toolName: over.tool,
      argsHash: 'deadbeefdeadbeef',
      status: 'settled',
      claimedAt: new Date('2026-11-05T10:30:00Z'),
      settledAt: new Date('2026-11-05T10:30:01Z'),
      attempts: 1,
      effectId: over.effectId,
      auditRowId: over.auditRowId,
      authorizationRef: over.authorizationRef ?? null,
    });
  }

  async function insertConfirmation(over: {
    token: string;
    operatorId: number;
    approverId?: string | null;
    status: string;
    decidedAt?: Date | null;
  }): Promise<void> {
    await ds.getRepository('ai_confirmation_requests').save({
      token: over.token,
      toolName: 'create_followup_task',
      args: '{}',
      operatorId: String(over.operatorId),
      conversationId: `conv-${over.token}`,
      riskLevel: 'R4',
      status: over.status,
      approverId: over.approverId ?? null,
      decidedAt: over.decidedAt ?? null,
    });
  }

  beforeAll(async () => {
    app = await createTestApp();
    ds = app.get(DataSource);

    auditor = await makeUser('u1_auditor', 'auditor');
    admin = await makeUser('u1_admin', 'admin');
    userA = await makeUser('u1_user');

    const org = await ds
      .getRepository('organizations')
      .save({ name: `U1-ORG-${Date.now()}` });
    await ds.getRepository('org_members').save([
      { orgId: org.id, userId: auditor.id, deptId: null, role: 'member' },
      { orgId: org.id, userId: userA.id, deptId: null, role: 'member' },
    ]);

    // Customer #9005, executed and self-confirmed by the operator. Its allow snapshot froze the
    // policy revision the run was authorized under (R-19) — the value the opt-in Authority column
    // must read back.
    // 客户 #9005：已执行，由操作人本人确认。它的放行快照冻结了这次运行所依据的策略修订号（R-19）——
    // 可选「权限」列必须读回的值。
    inObjectId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:30:00Z'),
      tool: 'create_event',
      outcome: 'executed',
      authorization: JSON.stringify({
        allowed: true,
        tool: 'create_event',
        riskLevel: 'R3',
        checks: [],
        policy: { revision: 'a1b2c3d4e5f6', updatedAt: '2026-11-05T09:00:00.000Z' },
      }),
    });
    const effect1 = await insertEffect({
      key: `u1-effect-${Date.now()}-1`,
      userId: userA.id,
      tool: 'create_event',
      resultType: 'crm_customer',
      resultId: 9005,
    });
    await insertClaim({
      key: `u1-claim-${Date.now()}-1`,
      userId: userA.id,
      tool: 'create_event',
      effectId: effect1,
      auditRowId: inObjectId,
      authorizationRef: 'u1-tok-self',
    });
    await insertConfirmation({
      token: 'u1-tok-self',
      operatorId: userA.id,
      status: 'approved',
      decidedAt: new Date('2026-11-05T10:30:00Z'),
    });

    // The same customer, R4-approved by a **second person** — the row whose approver name the
    // published page could not state.
    // 同一客户，由**第二个人**按 R4 批准 —— 已发布页面说不出批准人姓名的那一行。
    secondApprovalId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:45:00Z'),
      tool: 'create_followup_task',
      outcome: 'executed',
    });
    const effect2 = await insertEffect({
      key: `u1-effect-${Date.now()}-2`,
      userId: userA.id,
      tool: 'create_followup_task',
      resultType: 'crm_customer',
      resultId: 9005,
    });
    await insertClaim({
      key: `u1-claim-${Date.now()}-2`,
      userId: userA.id,
      tool: 'create_followup_task',
      effectId: effect2,
      auditRowId: secondApprovalId,
      authorizationRef: 'u1-tok-second',
    });
    await insertConfirmation({
      token: 'u1-tok-second',
      operatorId: userA.id,
      approverId: String(admin.id),
      status: 'approved',
      decidedAt: new Date('2026-11-05T10:45:30Z'),
    });
    // The approver's own decision row, in the same conversation — the row the export now takes the
    // name from, the same derivation the single-event read face uses.
    // 批准人自己那条裁决行，同一会话 —— 导出现在从这里取姓名，与单事件读面同一条推导。
    await insertAuditRow({
      userId: admin.id,
      username: 'u1_admin',
      createdAt: new Date('2026-11-05T10:45:30Z'),
      tool: 'create_followup_task',
      outcome: 'executed',
      action: 'tool_confirmation',
      conversationId: 'conv-u1_user-create_followup_task',
    });

    // Another customer, same period — must not appear in #9005's answer.
    // 另一个客户，同一期间 —— 不得出现在 #9005 的答案里。
    otherObjectId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:20:00Z'),
      tool: 'create_event',
      outcome: 'executed',
    });
    const effect3 = await insertEffect({
      key: `u1-effect-${Date.now()}-3`,
      userId: userA.id,
      tool: 'create_event',
      resultType: 'crm_customer',
      resultId: 9006,
    });
    await insertClaim({
      key: `u1-claim-${Date.now()}-3`,
      userId: userA.id,
      tool: 'create_event',
      effectId: effect3,
      auditRowId: otherObjectId,
    });

    // Same customer, outside the period.
    // 同一客户，期间之外。
    outOfPeriodId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T12:30:00Z'),
      tool: 'create_event',
      outcome: 'executed',
    });
    const effect4 = await insertEffect({
      key: `u1-effect-${Date.now()}-4`,
      userId: userA.id,
      tool: 'create_event',
      resultType: 'crm_customer',
      resultId: 9005,
    });
    await insertClaim({
      key: `u1-claim-${Date.now()}-4`,
      userId: userA.id,
      tool: 'create_event',
      effectId: effect4,
      auditRowId: outOfPeriodId,
    });

    // A blocked delete: in the period, no claim, so the object index cannot reach it. Its Object
    // cell must say «Not recorded» — never a guess, never the raw tool name.
    // 一次被拦下的删除：在期间内，没有占位行，故对象索引够不到它。它的「对象」列必须写「未记录」
    // —— 不猜，也不写原始工具名。
    blockedNoClaimId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:10:00Z'),
      tool: 'delete_customer',
      outcome: 'blocked',
      isError: true,
      authorization: JSON.stringify([{ name: 'risk_policy', ok: false }]),
    });

    // An expired confirmation: `tool_confirmation` + `timeout`, the allow snapshot parked at issue
    // time, and no claim — nothing executed, so the join has no route to the confirmation row. Its
    // Authorization cell must state the expiry itself.
    // 一次到期的确认：`tool_confirmation` + `timeout`，签发时的放行快照停在行上，且没有占位行 ——
    // 什么都没执行，故联表没有通往确认行的路。它的「授权」列须自己说出到期。
    expiryNoClaimId = await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:15:00Z'),
      tool: 'create_event',
      action: 'tool_confirmation',
      outcome: 'timeout',
      isError: true,
      authorization: JSON.stringify({
        allowed: true,
        tool: 'create_event',
        riskLevel: 'R2',
        checks: [{ name: 'risk_policy', ok: true, note: 'write → requires confirmation' }],
      }),
    });

    // The same confirmation ending recorded on the call itself: nothing executed, no claim, and the
    // parked allow snapshot is not the answer. `not_executed` is the window closing; `declined` is a
    // person saying no.
    // 同一次确认收场也记在调用行上：什么都没执行、没有占位行，停下的放行快照不是答案。
    // `not_executed` 是窗口关闭，`declined` 是人拒绝。
    const parkedAllowance = JSON.stringify({
      allowed: true,
      tool: 'create_event',
      riskLevel: 'R2',
      checks: [{ name: 'risk_policy', ok: true, note: 'write → requires confirmation' }],
    });
    await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:16:00Z'),
      tool: 'create_event',
      outcome: 'not_executed',
      isError: true,
      authorization: parkedAllowance,
    });
    await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:17:00Z'),
      tool: 'create_event',
      outcome: 'declined',
      isError: true,
      authorization: parkedAllowance,
    });
    // The decision itself: the approval row, named from its own username snapshot. The row does not
    // record whether the decider was the operator or a second person.
    // 裁决本身：批准行，用行自己的用户名快照点名。这一行不记裁决人是本人还是第二个人。
    await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:18:00Z'),
      tool: 'create_event',
      action: 'tool_confirmation',
      outcome: 'approved',
    });

    // R-10: two releases whose newest readings differ only in kind. A CSV taken away must keep the
    // current-state / receipt distinction, so the export reads the off-chain column as data.
    // R-10：两次释放，最新读数仅种类不同。带走的一份 CSV 必须保住「当前状态 / 收据」之分，故导出
    // 把链外列当数据读。
    const reading = (basis: string, id: number) =>
      JSON.stringify({
        count: 1,
        askable: true,
        items: [
          {
            id,
            at: '2026-11-05T10:12:00.000Z',
            conclusion: 'not_executed',
            reason: null,
            basis,
            lookedUpBy: 'u1_admin',
          },
        ],
      });
    await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:13:00Z'),
      tool: 'create_event',
      outcome: null,
      action: 'claim_release',
      detail: 'release write claim #7 (create_event, as user 3) → released; origin: target answered …',
      releaseLookups: reading('current_state', 901),
    });
    await insertAuditRow({
      userId: userA.id,
      username: 'u1_user',
      createdAt: new Date('2026-11-05T10:14:00Z'),
      tool: 'create_event',
      outcome: null,
      action: 'claim_release',
      detail: 'release write claim #8 (create_event, as user 3) → released; origin: target answered …',
      releaseLookups: reading('receipt', 902),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const listAs = (token: string, objectId: number) =>
    request(app.getHttpServer())
      .get(
        `/api/v1/audit/logs?objectType=crm_customer&objectId=${objectId}` +
          `&since=${SINCE}&until=${UNTIL}`,
      )
      .set(authHeader(token));

  const answersAs = (token: string, objectId: number) =>
    request(app.getHttpServer())
      .get(
        `/api/v1/audit/answers?objectType=crm_customer&objectId=${objectId}` +
          `&since=${SINCE}&until=${UNTIL}`,
      )
      .set(authHeader(token));

  const ids = (body: { data?: Array<{ id: number }> }) => (body.data ?? []).map((r) => r.id);

  it('object + period: the audit reader gets every linked row, and only those', async () => {
    const res = await listAs(auditor.token, 9005).expect(200);
    const returned = ids(res.body);
    expect(returned).toEqual(expect.arrayContaining([inObjectId, secondApprovalId]));
    expect(returned).not.toContain(otherObjectId);
    expect(returned).not.toContain(outOfPeriodId);
    expect(returned).not.toContain(blockedNoClaimId);
  });

  it('the same search without the object still finds the blocked row — the period is not lost', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/audit/logs?since=${SINCE}&until=${UNTIL}`)
      .set(authHeader(auditor.token))
      .expect(200);
    expect(ids(res.body)).toContain(blockedNoClaimId);
  });

  it('`common` gets 403 on the export', async () => {
    await answersAs(userA.token, 9005).expect(403);
  });

  it('the export has six columns and zero internal names', async () => {
    const res = await answersAs(auditor.token, 9005).expect(200);
    const matrix = res.body.data as AnswerMatrix;

    expect(matrix.headers).toEqual([
      'Time (UTC)',
      'Action',
      'Result',
      'Object',
      'Authorization',
      'Initiated by',
    ]);
    expect(matrix.rows).toHaveLength(2);
    for (const row of matrix.rows) {
      expect(row).toHaveLength(6);
      // The object is the business noun + the id the reader already holds.
      // 对象是业务名词 + 读者本来就持有的 id。
      expect(row[3]).toBe('Customer #9005');
    }
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['u1_user', 'u1_admin'] }),
    ).toEqual([]);

    // The clock is UTC and says so; a zone-less sqlite instant must not shift by the machine's TZ.
    // 钟面是 UTC 且写明；无时区的 sqlite 时刻不得随机器时区漂移。
    expect(matrix.rows.map((r) => r[0]).sort()).toEqual([
      '2026-11-05 10:30:00 UTC',
      '2026-11-05 10:45:00 UTC',
    ]);

    const authorizations = matrix.rows.map((r) => r[4]).sort();
    expect(authorizations).toEqual([
      'Approved by u1_admin',
      'Confirmed by u1_user',
    ]);
    // The initiator column distinguishes the assistant from the person — the gap the minute records.
    // 发起人列区分助手与人 —— 纪要记下的那个缺口。
    for (const row of matrix.rows) {
      expect(row[5]).toBe('u1_user (through the AI assistant)');
    }
  });

  /**
   * R-19: the opt-in projection adds a ninth column, Authority, that names the revision frozen in
   * the row's own allow snapshot. A row without one says «Not recorded»; the default six cells are
   * byte-identical with and without the flag.
   *
   * R-19：可选投影多出第九列「权限」，写出该行自己放行快照里冻结的修订号。没有修订号的行写
   * 「Not recorded」；带不带开关，头六格逐字节相同。
   */
  it('R-19: includeRoles=1 adds a ninth Authority column; the default six cells are unchanged', async () => {
    const plain = await answersAs(auditor.token, 9005).expect(200);
    const plainMatrix = plain.body.data as AnswerMatrix;

    const res = await request(app.getHttpServer())
      .get(
        `/api/v1/audit/answers?objectType=crm_customer&objectId=9005` +
          `&since=${SINCE}&until=${UNTIL}&includeRoles=1`,
      )
      .set(authHeader(auditor.token))
      .expect(200);
    const matrix = res.body.data as AnswerMatrix;

    expect(plainMatrix.headers).toHaveLength(6);
    expect(matrix.headers).toHaveLength(9);
    expect(matrix.headers.slice(6)).toEqual(['Approver', 'Executor', 'Authority']);
    expect(matrix.rows.every((row) => row.length === 9)).toBe(true);
    expect(matrix.rows.map((row) => row.slice(0, 6))).toEqual(
      plainMatrix.rows.map((row) => row.slice(0, 6)),
    );

    const authorityByTime = Object.fromEntries(matrix.rows.map((row) => [row[0], row[8]]));
    expect(authorityByTime['2026-11-05 10:30:00 UTC']).toBe('policy a1b2c3d4e5f6');
    expect(authorityByTime['2026-11-05 10:45:00 UTC']).toBe('Not recorded');
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['u1_user', 'u1_admin'] }),
    ).toEqual([]);
  });

  it('a query with no match says so in words', async () => {    const res = await answersAs(auditor.token, 12345).expect(200);
    const matrix = res.body.data as AnswerMatrix;
    expect(matrix.rows).toEqual([]);
    expect(matrix.match).toMatchObject({ found: false, count: 0 });
    expect(matrix.match.statement).toBe(
      'No matching records for Customer #12345 in the selected period.',
    );
  });

  it('the blocked row answers “Not recorded” for the object, and “Rejected” for the result', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/audit/answers?since=${SINCE}&until=${UNTIL}`)
      .set(authHeader(auditor.token))
      .expect(200);
    const matrix = res.body.data as AnswerMatrix;
    const blocked = matrix.rows.find((r) => r[1] === 'Delete customer');
    expect(blocked).toBeDefined();
    expect(blocked![2]).toBe('Rejected');
    expect(blocked![3]).toBe('Not recorded');
    expect(blocked![4]).toBe('Refused (no approval recorded)');
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['u1_user', 'u1_admin'] }),
    ).toEqual([]);
  });

  it('a confirmation that ended without executing states its end in the authorization cell', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/audit/answers?since=${SINCE}&until=${UNTIL}`)
      .set(authHeader(auditor.token))
      .expect(200);
    const matrix = res.body.data as AnswerMatrix;
    const at = (time: string) => matrix.rows.find((r) => r[0] === time);
    const expiry = at('2026-11-05 10:15:00 UTC');
    const closedWindow = at('2026-11-05 10:16:00 UTC');
    const declined = at('2026-11-05 10:17:00 UTC');
    expect(expiry).toBeDefined();
    expect(closedWindow).toBeDefined();
    expect(declined).toBeDefined();
    // Reachable by period, not by object: nothing executed, so no claim exists to follow.
    // 按期间可达、按对象不可达：什么都没执行，故没有占位行可跟。
    const list = await request(app.getHttpServer())
      .get(`/api/v1/audit/logs?since=${SINCE}&until=${UNTIL}`)
      .set(authHeader(auditor.token))
      .expect(200);
    expect(ids(list.body)).toContain(expiryNoClaimId);

    expect(expiry![4]).toBe('Window expired without a decision');
    expect(closedWindow![4]).toBe('Window expired without a decision');
    expect(declined![4]).toBe('Declined by the operator');
    // A decision row names who signed it, from its own username snapshot.
    // 裁决行用行自己的用户名快照点名签下它的人。
    expect(at('2026-11-05 10:18:00 UTC')![4]).toBe('Approved by u1_user');
    // The parked issue-time snapshot answers «why was it allowed to ask», not «who decided» — for a
    // write it even records that a confirmation *was* required.
    // 签发时停下的快照回答的是「凭什么允许它来问」，不是「谁决定的」—— 对一次写，它甚至记着需要确认。
    for (const row of [expiry!, closedWindow!, declined!]) {
      expect(row[4]).not.toBe('Not required (trusted scope)');
    }
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['u1_user', 'u1_admin'] }),
    ).toEqual([]);
  });

  it('a release exports what its newest reading was based on — current state versus receipt', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/audit/answers?since=${SINCE}&until=${UNTIL}`)
      .set(authHeader(auditor.token))
      .expect(200);
    const matrix = res.body.data as AnswerMatrix;
    const results = matrix.rows
      .filter((r) => r[1] === 'Write-hold release')
      .map((r) => r[2])
      .sort();
    // The two readings are distinguishable from the exported rows alone — no prose parsing. The
    // decision instant rides in the same cell (F-147), so "newest" cannot be read as "now".
    // 两种读数仅凭导出的行即可区分 —— 不解析散文。裁决时刻在同一格内（F-147），于是「最新」不会被读成「现在」。
    expect(results).toEqual([
      'Result unknown — the newest reading at the decision (2026-11-05 10:13:00 UTC) is a current-state reading; ' +
        'the release rested on application; warrant: not recorded (this row predates the statement)',
      'Result unknown — the newest reading at the decision (2026-11-05 10:14:00 UTC) is a receipt reading; ' +
        'the release rested on acceptance; warrant: not recorded (this row predates the statement)',
    ]);
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['u1_user', 'u1_admin'] }),
    ).toEqual([]);
  });

  it('half an object filter is a 400 — never a silently broader read', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/audit/logs?objectType=crm_customer')
      .set(authHeader(auditor.token))
      .expect(400);
  });

  it('the object picker is the export’s own vocabulary', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/audit/object-types')
      .set(authHeader(auditor.token))
      .expect(200);
    expect(res.body.data).toContainEqual({ value: 'crm_customer', label: 'Customer' });
    expect(scanForInternalNames((res.body.data as Array<{ label: string }>).map((o) => o.label)))
      .toEqual([]);

    await request(app.getHttpServer())
      .get('/api/v1/audit/object-types')
      .set(authHeader(userA.token))
      .expect(403);
  });
});
