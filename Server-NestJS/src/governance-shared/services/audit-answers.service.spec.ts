// SPDX-License-Identifier: Apache-2.0

import { AuditAnswersService } from './audit-answers.service';
import { AUDIT_SOURCE } from '../actor-context';
import type { AiAuditLogWithUser } from './audit-query.service';
import { UserRole } from '../../common/entities/user.entity';
import { scanForInternalNames } from '../../../test/answer-vocabulary-scan';

/**
 * The six answers, built from structured columns only, and the acceptance properties around them:
 * object + period is applied before paging, the CSV has six cells per row, a page that was cut
 * short says so, and **no cell carries an internal name**.
 *
 * 六问，只从结构化列推出；以及围绕它们的验收性质：对象 + 期间在分页之前施加，每行六格，被截断的
 * 一页说出来，且**没有一格带内部名**。
 */
describe('AuditAnswersService', () => {
  const reader = { userId: 7, role: UserRole.AUDITOR };

  function build(rowOverrides: Partial<AiAuditLogWithUser>[] = [], evidence?: {
    claims?: Array<Record<string, unknown>>;
    effects?: Array<Record<string, unknown>>;
    confirmations?: Array<Record<string, unknown>>;
    /** Rows the approver-name lookup finds: their own `tool_confirmation` row per conversation. */
    approverRows?: Array<Record<string, unknown>>;
    /** R-16 role-column rows: trigger / approver / executor read for the same page. */
    roleRows?: Array<Record<string, unknown>>;
  }) {
    const getLogs = jest.fn();
    // Two different reads hit the same repository: the approver-name lookup (no `approverUserId`
    // in its select) and R-16's role-column read (which selects exactly that). Branch on the select
    // so each test says which rows it means, instead of one list serving both by accident.
    // 同一个仓储承载两种读：批准人姓名查询（select 里没有 `approverUserId`）与 R-16 的角色列读
    // （专门 select 它）。按 select 分派，测试各自说明自己指的是哪一批行。
    const logsRepo = {
      find: jest.fn().mockImplementation(async (opts?: { select?: Record<string, unknown> }) => {
        const sel = opts?.select ?? {};
        return sel.approverUserId !== undefined || sel.executorKind !== undefined
          ? (evidence?.roleRows ?? [])
          : (evidence?.approverRows ?? []);
      }),
    };
    const service = new AuditAnswersService(
      { getLogs } as never,
      { find: jest.fn().mockResolvedValue(evidence?.claims ?? []) } as never,
      { find: jest.fn().mockResolvedValue(evidence?.effects ?? []) } as never,
      { find: jest.fn().mockResolvedValue(evidence?.confirmations ?? []) } as never,
      logsRepo as never,
    );
    const rows = rowOverrides.map((over) => baseRow(over));
    getLogs.mockResolvedValue(rows);
    return { service, getLogs, logsRepo, rows };
  }

  it('builds six product cells and applies the object ids before paging', async () => {
    const { service, getLogs } = build(
      [{ id: 11, tool: 'create_event', action: 'tool_call', outcome: 'executed' }],
      {
        claims: [{ auditRowId: 11, effectId: 3, authorizationRef: 'tok-1' }],
        effects: [{ id: 3, resultType: 'crm_customer', resultId: 9005, revokeStatus: null }],
        confirmations: [{ token: 'tok-1', status: 'approved', approverId: null }],
      },
    );

    const matrix = await service.export(
      {
        objectType: 'crm_customer',
        objectId: 9005,
        since: new Date('2026-11-05T10:00:00Z'),
        until: new Date('2026-11-05T11:00:00Z'),
        limit: 500,
      },
      [11],
      reader,
    );

    expect(getLogs).toHaveBeenCalledWith(
      expect.objectContaining({
        ids: [11],
        since: new Date('2026-11-05T10:00:00Z'),
        until: new Date('2026-11-05T11:00:00Z'),
        limit: 501,
      }),
      reader,
    );

    expect(matrix.headers).toHaveLength(6);
    expect(matrix.rows[0]).toEqual([
      '2026-11-05 10:00:00 UTC',
      'Create event',
      'Executed',
      'Customer #9005',
      'Confirmed by alice',
      'alice (through the AI assistant)',
    ]);
    expect(matrix.match).toMatchObject({ found: true, count: 1, truncated: false });
    expect(matrix.match.statement).toBe(
      '1 matching record for Customer #9005 in the selected period.',
    );
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('a claim_release row is a decision, not "Create event / Executed"', async () => {
    // The row carries the hold's tool for filtering; the export must still say a release happened.
    // A refused release must not read as an executed `create_event`. The third row is the automatic
    // sweep: no username exists, and the cell names the actor kind instead of «Not recorded».
    // 行带占位的工具名是为筛选；导出仍须说「一次释放发生了」。被拒的释放不得读成一次执行过的
    // `create_event`。第三行是自动清扫：没有用户名，该格说主体的种类，而不是「未记录」。
    const { service } = build([
      {
        id: 31,
        action: 'claim_release',
        tool: 'create_event',
        outcome: null,
        username: 'admin',
        detail: 'release write claim #3 (create_event, as user 1) → closed_unknown; note: …',
        releaseLookups: '{"count":0,"askable":true,"items":[]}',
      },
      {
        id: 32,
        action: 'claim_release',
        tool: 'create_event',
        outcome: null,
        username: 'admin',
        detail: 'release refused (stale_view): write claim #3 …',
        releaseLookups: null,
      },
      {
        id: 33,
        action: 'claim_release',
        tool: 'create_event',
        outcome: null,
        username: null,
        userId: 'system:sweep',
        detail: 'release write claim #4 (create_event, as user 1) → released; origin: …',
        releaseLookups: '{"count":1,"askable":true,"items":[]}',
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows[0].slice(1, 3)).toEqual(['Write-hold release', 'Result unknown']);
    expect(matrix.rows[1].slice(1, 3)).toEqual(['Write-hold release', 'Rejected']);
    expect(matrix.rows[2][5]).toBe('Automated (expiry sweep)');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('a claim_settle row names the settle, never a release, and carries no reading kind', async () => {
    // v1.25.0: the other ending of the same act. It must not be read as a release — the release cell
    // reads the kind from `releaseLookups`, which a settle row never carries. A settle records that
    // the target answered executed, so its Result is «Executed»; a **refused** settle left the hold
    // claimed, so its Result stays unknown — never the same word.
    // v1.25.0：同一次动作的相反结局。它不得被读成释放 —— 释放结果格从 `releaseLookups` 读种类，
    // 而落定行从不带那一列。落定记录目标答了 executed，故结果为「Executed」；**被拒**的落定占位仍是
    // claimed，结果保持未知 —— 两者绝不同词。
    const { service } = build([
      {
        id: 41,
        action: 'claim_settle',
        tool: 'create_event',
        outcome: null,
        username: 'admin',
        detail: 'settle write claim #5 (create_event, as user 1) → settled; origin: …',
      },
      {
        id: 42,
        action: 'claim_settle',
        tool: 'create_event',
        outcome: null,
        username: 'admin',
        detail: 'settle refused (not_applicable): write claim #6 … stays claimed',
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows[0].slice(1, 3)).toEqual(['Write-hold settle', 'Executed']);
    expect(matrix.rows[1].slice(1, 3)).toEqual(['Write-hold settle', 'Result unknown']);
    expect(matrix.rows[0][5]).toBe('admin (directly)');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  /**
   * R-8, the consistency half: one sweep writes both rows, so a reader must not get two different
   * initiators for the same automated act. The expiry row keeps the operator's name and id (scope
   * needs them); the release row carries a `system:` id. Both cells must read «Automated», and the
   * operator's name must not resurface as the initiator of something they did not do.
   *
   * R-8 的一致性那一半：一次清扫写下两行，读者不能对同一件自动动作得到两个不同的发起人。到期行保留
   * 操作人的姓名与 id（范围需要它们）；释放行带 `system:` 的 id。两格都必须读作「自动」，且操作人的
   * 姓名不得作为一件他没做过的事的发起人再次出现。
   */
  it('one sweep, two rows: the expiry and the release name the same automated initiator', async () => {
    const { service } = build(
      [
        {
          id: 41,
          action: 'tool_confirmation',
          outcome: 'timeout',
          isError: true,
          tool: 'create_event',
          username: 'alice',
          userId: '7',
          conversationId: 'conv-41',
          source: AUDIT_SOURCE.AUTOMATION,
        },
        {
          id: 42,
          action: 'claim_release',
          outcome: null,
          tool: 'create_event',
          username: null,
          userId: 'system:sweep',
          detail: 'release write claim #9 (create_event, as user 7) → released; origin: window closed',
        },
      ],
      {
        roleRows: [
          // R-17: the expiry row records the job it ran as; the release row records the sweep as
          // the system principal. Both therefore name the same job, and neither names the operator.
          // R-17：到期行记着自己跑的任务；释放行把清扫记为主体。两行因此点同一个任务，也都不点名操作人。
          {
            id: 41,
            triggerUserId: 'unknown',
            approverUserId: 'unknown',
            executorKind: 'scheduler',
            executorAgentId: 'system:sweep',
          },
        ],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows.map((cells) => cells[5])).toEqual([
      'Automated (expiry sweep)',
      'Automated (expiry sweep)',
    ]);
    expect(matrix.rows[0][5]).not.toContain('alice');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  /**
   * R-8's third instance (F-146): a governance console submits an approved action through the service
   * callback. The two rows that result must answer two different questions — the decision row says who
   * approved, the execution row says whose action ran — and neither may be read as the executor.
   * `userId` and `approverId` are already taken; the callback's own channel is not «automated» either,
   * because a person did ask for this.
   *
   * R-8 的第三个实例（F-146）：治理台经服务回调提交一次已批准的动作。由此产生的两行要回答两个不同问题
   * —— 裁决行说谁批的，执行行说谁的动作 —— 两行都不得被读成「执行方」。`userId` 与 `approverId` 都已
   * 名花有主；回调自己的频道也不是「自动」，因为这件事确是一个人要求的。
   */
  it('a governance-callback execution names whose action and who approved, never who executed', async () => {
    const { service } = build(
      [
        {
          id: 61,
          action: 'tool_confirmation',
          outcome: 'approved',
          isError: false,
          tool: 'create_event',
          username: 'approver-zhao',
          userId: '9',
          conversationId: 'conv-1',
          source: 'governance-callback',
        },
        {
          id: 62,
          action: 'tool_call',
          outcome: 'executed',
          isError: false,
          tool: 'create_event',
          username: 'operator-li',
          userId: '1',
          conversationId: 'conv-1',
          source: 'governance-callback',
        },
      ],
      {
        claims: [{ auditRowId: 62, effectId: 7, authorizationRef: 'tok-r4' }],
        effects: [{ id: 7, resultType: 'event', resultId: 55, revokeStatus: null }],
        confirmations: [{ token: 'tok-r4', status: 'approved', approverId: '9' }],
        approverRows: [{ conversationId: 'conv-1', userId: '9', username: 'approver-zhao' }],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    const decision = matrix.rows[0];
    const execution = matrix.rows[1];

    // The decision row says it is a decision, and how it ended — not that the tool ran, and not
    // that the approver ran it.
    // 裁决行说的是「一次决定」以及它怎么收场 —— 不是工具跑了，也不是批准人跑了它。
    expect(decision[1]).toBe('Approval decision');
    expect(decision[2]).toBe('Approved');
    // The decision row records who approved — the approver, and never the operator.
    // 裁决行记谁批的 —— 是批准人，绝不是 operator。
    expect(decision[5]).toContain('approver-zhao');
    expect(decision[5]).not.toContain('operator-li');
    // The execution row is still the tool call, by the operator.
    // 执行行仍是那次工具调用，由 operator 发起。
    expect(execution[1]).toBe('Create event');
    expect(execution[2]).toBe('Executed');
    // The execution row records whose action ran and who approved it — and nothing about an executor.
    // 执行行记谁的动作、谁批准的 —— 关于执行方一个字都没有。
    expect(execution[5]).toBe('operator-li (through the AI assistant)');
    expect(execution[4]).toBe('Approved by approver-zhao');
    expect(execution[5]).not.toContain('approver-zhao');
    // The callback's channel is a fact about the door, not «automated»: a person asked for this.
    // 回调频道说明的是入口，不是「自动」：这件事是一个人要求的。
    for (const cell of [...decision, ...execution]) {
      expect(cell).not.toBe('Automated');
      expect(cell).not.toMatch(/executed by/i);
    }
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('an expiry row reads “Not executed”, while a real failure still reads “Failed”', async () => {
    // R-8 follow-up: the hourly sweep writes `tool_confirmation` + `timeout` for a window that
    // closed with nobody deciding. That is the `not_executed` shape — one fact per cell — and it
    // must not fall through to the generic error word. A row that really ran and broke keeps its
    // own word, so the two are not flattened into one.
    // R-8 后续：整点清扫为「窗口到期、无人裁决」写 `tool_confirmation` + `timeout`，这正是
    // `not_executed` 的形状 —— 一格一个问题 —— 不得落到通用错误词上。真正跑过、坏了的行保留
    // 自己的词，两者不被压平成同一个。
    const { service } = build([
      {
        id: 51,
        action: 'tool_confirmation',
        outcome: 'timeout',
        isError: true,
        tool: 'create_event',
        username: 'alice',
        source: AUDIT_SOURCE.AUTOMATION,
        detail: 'create_event → timeout (offline window closed with no decision)',
      },
      {
        id: 52,
        action: 'tool_call',
        outcome: 'failed',
        isError: true,
        tool: 'create_event',
        username: 'alice',
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows[0][1]).toBe('Approval decision');
    expect(matrix.rows[0][2]).toBe('Not executed');
    expect(matrix.rows[1][1]).toBe('Create event');
    expect(matrix.rows[1][2]).toBe('Failed');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  /**
   * A confirmation that ended without executing has **no claim** — the claim is created when a write
   * executes, and these calls never did — yet each row carries the allow snapshot parked at issue
   * time. The Authorization cell must answer from the row's own `action` + `outcome` instead of
   * turning that snapshot into «Not required (trusted scope)», which for a write even contradicts it.
   * Four shapes: the sweep's expiry row, the call whose window closed (`not_executed`), the call a
   * person declined, and — deliberately unchanged — the call still `pending` a second approval,
   * which on this row cannot be told apart from one decided since. The executed row is the control.
   *
   * 未经执行就收场的确认**没有占位行** —— 占位行在写执行时才建，而这些调用从未执行 —— 却各自带着
   * 签发时停在行上的放行快照。「授权」列须由行自己的 `action` + `outcome` 作答，而不是把那份快照读成
   * 「Not required (trusted scope)」—— 对一次写，那个读法甚至与快照相反。四种形状：清扫的到期行、
   * 窗口关闭的调用（`not_executed`）、被人拒绝的调用，以及**有意不动**的、仍在等第二人批准的调用
   * （那一行上它与「此后已裁决」分辨不了）。执行过的行是对照。
   */
  it('a confirmation that ended without executing answers the authorization cell itself', async () => {
    const parkedAllowance = JSON.stringify({
      allowed: true,
      tool: 'create_event',
      riskLevel: 'R2',
      checks: [{ name: 'risk_policy', ok: true, note: 'write → requires confirmation' }],
    });
    const { service } = build([
      {
        id: 51,
        action: 'tool_confirmation',
        outcome: 'timeout',
        isError: true,
        tool: 'create_event',
        username: 'alice',
        userId: '7',
        conversationId: 'conv-51',
        source: AUDIT_SOURCE.AUTOMATION,
        authorization: parkedAllowance,
      },
      {
        id: 52,
        action: 'tool_call',
        outcome: 'executed',
        tool: 'create_event',
        authorization: parkedAllowance,
      },
      // A decided confirmation row names who signed it, from its own username snapshot.
      // 已裁决的确认行用行自己的用户名快照点名签下它的人。
      {
        id: 53,
        action: 'tool_confirmation',
        outcome: 'approved',
        tool: 'create_event',
        username: 'audit_admin',
        authorization: parkedAllowance,
      },
      // The call whose window closed with no decision (contract v1.15.0's `not_executed`).
      // 窗口到期、无人裁决的那次调用（契约 v1.15.0 的 `not_executed`）。
      {
        id: 54,
        action: 'tool_call',
        outcome: 'not_executed',
        isError: true,
        tool: 'create_event',
        authorization: parkedAllowance,
      },
      // The call a person declined.
      // 被人拒绝的那次调用。
      {
        id: 55,
        action: 'tool_call',
        outcome: 'declined',
        isError: true,
        tool: 'create_event',
        authorization: parkedAllowance,
      },
      // Still waiting for a second approval: from this row alone it cannot be told whether the
      // approval is outstanding or was decided afterwards, so nothing is inferred.
      // 仍在等第二人批准：单凭这一行分不清批准是尚未发生还是此后已被裁决，故不作推断。
      {
        id: 56,
        action: 'tool_call',
        outcome: 'pending',
        tool: 'create_event',
        authorization: parkedAllowance,
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows[0][4]).toBe('Window expired without a decision');
    expect(matrix.rows[0][4]).not.toBe('Not required (trusted scope)');
    expect(matrix.rows[1][4]).toBe('Not required (trusted scope)');
    expect(matrix.rows[2][4]).toBe('Approved by audit_admin');
    expect(matrix.rows[3][4]).toBe('Window expired without a decision');
    expect(matrix.rows[4][4]).toBe('Declined by the operator');
    expect(matrix.rows[4][4]).not.toBe('Not required (trusted scope)');
    expect(matrix.rows[5][4]).toBe('Not required (trusted scope)');
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['audit_admin'] }),
    ).toEqual([]);
  });

  /**
   * A decision row names the decider from its own username snapshot. Whether that person was the
   * operator or a second person is not on the row, so the cell claims no role; and a decision whose
   * name snapshot is missing keeps its outcome and says the name is missing.
   *
   * 裁决行用行自己的用户名快照点名裁决人。他是操作人本人还是第二个人不在这行上，故这一格不声称角色；
   * 姓名快照缺失的裁决仍说出结局，并明说姓名缺失。
   */
  it('a decision row names who signed it, even though the row records no role', async () => {
    const { service } = build([
      {
        id: 61,
        action: 'tool_confirmation',
        outcome: 'declined',
        isError: true,
        tool: 'create_event',
        username: 'audit_admin',
        userId: '9',
      },
      {
        id: 62,
        action: 'tool_confirmation',
        outcome: 'approved',
        tool: 'create_event',
        username: null,
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    expect(matrix.rows[0][4]).toBe('Declined by audit_admin');
    expect(matrix.rows[1][4]).toBe('Approved (decider name not recorded)');
    // Never the «trusted scope» reading: a decision is an authorization answer, not a snapshot.
    // 绝不是「trusted scope」那个读法：一次裁决就是授权答案，不是快照。
    expect(matrix.rows.map((r) => r[4])).not.toContain('Not required (trusted scope)');
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['audit_admin'] }),
    ).toEqual([]);
  });

  it('a release says what its newest reading was based on — current state versus receipt', async () => {
    // R-10: the kind already reaches the list projection and the claims read face; the export must
    // carry it too, or a CSV taken away loses the difference between "not there now" and "never
    // accepted". It is read from the off-chain column as data, never from `detail` prose.
    // R-10：种类已经进了列表投影与 claims 读面；导出也必须带上，否则带走的一份 CSV 会丢掉「现在不在」
    // 与「从未被接受」的差别。它读自链外列的数据，绝不解析 `detail` 散文。
    const reading = (basis: string) =>
      JSON.stringify({
        count: 1,
        askable: true,
        items: [
          {
            id: 9,
            at: '2026-11-05T10:00:00.000Z',
            conclusion: 'not_executed',
            reason: null,
            basis,
            lookedUpBy: 'admin',
          },
        ],
      });
    const { service } = build([
      { id: 41, action: 'claim_release', outcome: null, releaseLookups: reading('current_state') },
      { id: 42, action: 'claim_release', outcome: null, releaseLookups: reading('receipt') },
      // A kind this vocabulary does not know is reported as unrecorded, never echoed.
      // 本词表不认识的种类报「未记录」，绝不原样回显。
      { id: 43, action: 'claim_release', outcome: null, releaseLookups: reading('event_log') },
      {
        id: 44,
        action: 'claim_release',
        outcome: null,
        releaseLookups: '{"count":0,"askable":true,"recorded":false,"items":[]}',
      },
      {
        id: 45,
        action: 'claim_release',
        outcome: null,
        releaseLookups: JSON.stringify({
          count: 2,
          askable: true,
          recorded: false,
          items: [
            {
              id: 8,
              at: '2026-11-05T09:00:00.000Z',
              conclusion: 'unknown',
              reason: 'timeout',
              basis: 'receipt',
              lookedUpBy: 'admin',
            },
          ],
        }),
      },
      {
        id: 46,
        action: 'claim_release',
        outcome: null,
        releaseLookups: '{"count":0,"askable":true,"items":[]}',
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    // F-147: the decision instant rides in the same cell, so "newest" cannot be read as "now".
    // F-147：裁决时刻在同一格内，于是「最新」不会被读成「现在」。
    expect(matrix.rows[0][2]).toBe(
      'Result unknown — the newest reading at the decision (2026-11-05 10:00:00 UTC) is a current-state reading; ' +
        'the release rested on application; warrant: not recorded (this row predates the statement)',
    );
    expect(matrix.rows[1][2]).toBe(
      'Result unknown — the newest reading at the decision (2026-11-05 10:00:00 UTC) is a receipt reading; ' +
        'the release rested on acceptance; warrant: not recorded (this row predates the statement)',
    );
    // The two readings are distinguishable inside the export itself, not by parsing prose.
    // 两种读数在导出文件内部即可区分，不必解析散文。
    expect(matrix.rows[0][2]).not.toBe(matrix.rows[1][2]);
    // R-12: an unrecorded kind proves neither event, and the cell says so.
    // R-12：种类未记录 ⇒ 两个事件都证明不了，这一格如实写明。
    expect(matrix.rows[2][2]).toBe(
      'Result unknown — the newest reading at the decision (2026-11-05 10:00:00 UTC): ' +
        'kind was not recorded; no event is proven; warrant: not recorded (this row predates the statement)',
    );
    expect(matrix.rows[3][2]).toBe(
      'Result unknown — the target answered; the reading for this ask was not recorded; ' +
        'warrant: not recorded (this row predates the statement)',
    );
    // R-6b residual: the copied item is an earlier ask, so it must not stand in for this one.
    // R-6b 残留：拷贝条目是更早的问次，不得顶替这一次。
    expect(matrix.rows[4][2]).toBe(
      'Result unknown — the newest recorded reading at the decision (2026-11-05 10:00:00 UTC) ' +
        'is a receipt reading; the reading for this ask was not recorded; the release rested on acceptance; ' +
        'warrant: not recorded (this row predates the statement)',
    );
    // A manual release with no reading keeps the plain state word.
    // 没有读数的人工释放保持纯状态词。
    expect(matrix.rows[5][2]).toBe('Result unknown');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  /**
   * R-15: when the decision froze its warrant and scope, the CSV cell carries them as words — what
   * the evidence supports, what it does not, and the window it was observed in. The target
   * identifiers stay out of the cell (the export's acceptance is «zero internal names»); they travel
   * as data in the frozen column.
   *
   * R-15：决定冻结了保证与范围时，CSV 那一格用话说出它们 —— 证据支持什么、不支持什么、在哪个窗口
   * 观测到。目标标识符不进这一格（导出的验收是「0 内部名」）；它们以数据留在冻结列里。
   */
  it('R-15: a release row that froze its warrant says what it supports and when it was observed', async () => {
    const column = JSON.stringify({
      count: 1,
      askable: true,
      warrant: {
        uses: {
          settle: {
            use: 'settle',
            supported: false,
            reason: 'conclusion-not-executed',
            dedupState: null,
          },
          release: {
            use: 'release',
            supported: true,
            reason: 'receipt-never-accepted',
            dedupState: null,
          },
          retry: {
            use: 'retry',
            supported: true,
            reason: 'release-opened-the-key',
            dedupState: null,
          },
        },
      },
      applicability: {
        target: {
          toolName: 'create_followup_task',
          destination: 'local',
          subjectUserId: 'u-writer',
          askedPath: '/api/v1/target/write-acceptances/k-1',
        },
        window: {
          attemptStartedAt: '2026-12-03T09:00:00.000Z',
          observedAt: '2026-12-03T10:00:00.000Z',
        },
        purpose: 'resolve-outcome',
      },
      resolvedAt: '2026-12-03T10:00:01.000Z',
      items: [
        {
          id: 9,
          at: '2026-12-03T10:00:00.000Z',
          conclusion: 'not_executed',
          reason: null,
          basis: 'receipt',
          lookedUpBy: 'admin',
        },
      ],
    });
    const { service } = build([
      { id: 51, action: 'claim_release', outcome: null, releaseLookups: column },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);

    const cell = matrix.rows[0][2];
    expect(cell).toContain('the release rested on acceptance');
    expect(cell).toContain('warrant: supports release and retry, not settle');
    expect(cell).toContain(
      'observed 2026-12-03T10:00:00.000Z in the attempt begun 2026-12-03T09:00:00.000Z',
    );
    expect(cell).not.toContain('create_followup_task');
    expect(cell).not.toContain('u-writer');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('reads a zone-less database instant as UTC, not as the machine’s local time', async () => {
    // SQLite hands back TypeORM's UTC wall clock without a zone. Parsing it as local is how an
    // export ends up eight hours off on a +08 machine.
    // SQLite 交回的是 TypeORM 的无时区 UTC 墙钟。按本地解析，就是导出在 +08 机器上差八小时的来路。
    const { service } = build([{ id: 21, createdAt: '2026-11-05 10:30:00' }]);
    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows[0][0]).toBe('2026-11-05 10:30:00 UTC');
  });

  it('a second-person approval names the approver when their decision row is in the conversation', async () => {
    const { service, logsRepo } = build(
      [
        {
          id: 12,
          tool: 'review_approval_request',
          action: 'tool_call',
          outcome: 'executed',
          conversationId: 'conv-12',
        },
      ],
      {
        claims: [{ auditRowId: 12, effectId: 4, authorizationRef: 'tok-2' }],
        effects: [{ id: 4, resultType: 'approval_request', resultId: 77 }],
        confirmations: [{ token: 'tok-2', status: 'approved', approverId: '9' }],
        approverRows: [{ conversationId: 'conv-12', userId: '9', username: 'audit_admin' }],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows[0][4]).toBe('Approved by audit_admin');
    // A person's account name is not an internal name; the scanner is told which snapshot to allow.
    // 人的账号名不是内部名；扫描器会被告知哪一个是快照姓名。
    expect(
      scanForInternalNames(matrix.rows.flat(), { allowedHumanNames: ['audit_admin'] }),
    ).toEqual([]);
    // One lookup for the whole page, and only the approver's own decision row counts.
    expect(logsRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ action: 'tool_confirmation' }),
      }),
    );
  });

  it('names a second person who declined, from the same decision row', async () => {
    const { service } = build(
      [
        {
          id: 13,
          tool: 'review_approval_request',
          action: 'tool_call',
          outcome: 'not_executed',
          conversationId: 'conv-13',
        },
      ],
      {
        claims: [{ auditRowId: 13, effectId: 6, authorizationRef: 'tok-3' }],
        effects: [{ id: 6, resultType: 'approval_request', resultId: 78 }],
        confirmations: [{ token: 'tok-3', status: 'declined', approverId: '9' }],
        approverRows: [{ conversationId: 'conv-13', userId: '9', username: 'audit_admin' }],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows[0][4]).toBe('Declined by audit_admin');
  });

  it('names no one when the decision row is missing, or belongs to another conversation', async () => {
    const { service } = build(
      [
        {
          id: 12,
          tool: 'review_approval_request',
          action: 'tool_call',
          outcome: 'executed',
          conversationId: 'conv-12',
        },
      ],
      {
        claims: [{ auditRowId: 12, effectId: 4, authorizationRef: 'tok-2' }],
        effects: [{ id: 4, resultType: 'approval_request', resultId: 77 }],
        confirmations: [{ token: 'tok-2', status: 'approved', approverId: '9' }],
        // The same approver's decision row, but in someone else's conversation: not this approval.
        approverRows: [{ conversationId: 'conv-other', userId: '9', username: 'audit_admin' }],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    // The deleted-account / missing-row reading: it still says a **second person** approved. It must
    // never read as «Confirmed by alice», which would turn someone else's decision into self-service.
    // 删号 / 缺行的读法：仍说**是第二个人**批准。它绝不能读成「Confirmed by alice」—— 那会把别人的
    // 决定说成本人自己确认。
    expect(matrix.rows[0][4]).toBe('Second-person approval (approver name not recorded)');
    expect(matrix.rows[0][4]).not.toContain('Confirmed by');
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('a blocked row with no claim answers “Not recorded” for the object — the minute’s answer', async () => {
    const { service } = build([
      {
        id: 13,
        tool: 'delete_customer',
        action: 'tool_call',
        outcome: 'blocked',
        isError: true,
        // The deny-reasons shape: an array.
        authorization: JSON.stringify([{ name: 'risk_policy', ok: false }]),
      },
    ]);

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    const cells = matrix.rows[0];
    expect(cells[2]).toBe('Rejected');
    expect(cells[3]).toBe('Not recorded');
    expect(cells[4]).toBe('Refused (no approval recorded)');
    expect(scanForInternalNames(cells)).toEqual([]);
  });

  it('unknown types and tools fall back to generic words, never to their tokens', async () => {
    const { service } = build(
      [{ id: 14, tool: 'brand_new_tool', action: 'tool_call', outcome: 'failed', isError: true }],
      {
        claims: [{ auditRowId: 14, effectId: 5 }],
        effects: [{ id: 5, resultType: 'expense_claims', resultId: 12 }],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows[0]).toEqual([
      expect.any(String),
      'AI action',
      'Failed',
      'Business record #12',
      'Not recorded',
      'alice (through the AI assistant)',
    ]);
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });

  it('says “no match” in words instead of returning a silent empty page', async () => {
    const { service } = build([]);
    const matrix = await service.export(
      { objectType: 'crm_customer', objectId: 9005, limit: 500 },
      [],
      reader,
    );

    expect(matrix.rows).toEqual([]);
    expect(matrix.match).toMatchObject({ found: false, count: 0 });
    expect(matrix.match.statement).toBe('No matching records for Customer #9005.');
  });

  it('a page cut short says so rather than looking complete', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({ id: i + 1 }));
    const { service, getLogs } = build(rows as Partial<AiAuditLogWithUser>[]);

    const matrix = await service.export({ limit: 2 }, undefined, reader);
    expect(getLogs).toHaveBeenCalledWith(expect.objectContaining({ limit: 3 }), reader);
    expect(matrix.rows).toHaveLength(2);
    expect(matrix.match).toMatchObject({ count: 2, truncated: true });
    expect(matrix.match.statement).toContain('Showing the first 2');
  });

  /**
   * R-16: the role columns are opt-in. The default download stays six cells — the product's
   * fixed question set — and asks for the roles only when the caller does.
   *
   * R-16：角色列是可选带上的。默认下载仍是六格 —— 产品固定的问题集 —— 只有调用方索取时才带。
   */
  it('R-16: includeRoles appends Approver and Executor; the default stays six cells', async () => {
    const { service } = build(
      [
        {
          id: 41,
          userId: '1',
          username: 'operator-li',
          conversationId: 'conv-9',
          action: 'tool_call',
          tool: 'create_event',
          outcome: 'executed',
        },
      ],
      {
        roleRows: [{ id: 41, approverUserId: '9', executorKind: 'service' }],
        approverRows: [
          {
            id: 42,
            conversationId: 'conv-9',
            userId: '9',
            username: 'approver-zhao',
            action: 'tool_confirmation',
          },
        ],
      },
    );
    const six = await service.export({ limit: 500 }, undefined, reader);
    expect(six.headers).toHaveLength(6);
    expect(six.rows[0]).toHaveLength(6);
    const nine = await service.export({ limit: 500, includeRoles: true }, undefined, reader);
    expect(nine.headers).toHaveLength(9);
    expect(nine.headers.slice(6)).toEqual(['Approver', 'Executor', 'Authority']);
    expect(nine.rows[0].slice(6)).toEqual([
      'approver-zhao',
      'Service callback',
      'Not recorded',
    ]);
    expect(scanForInternalNames(nine.rows.flat())).toEqual([]);
  });

  /**
   * R-19: the third opt-in column answers «under which authority did this run» from the revision
   * frozen in the row's own allow snapshot. A row without one says «Not recorded» — it does not
   * borrow the current policy's revision, which may be a later one.
   *
   * R-19：第三列可选列从该行自己放行快照里冻结的修订号回答「这是按哪一版权限跑的」。没有修订号的
   * 行说「Not recorded」—— 不借用当前策略的修订号，它可能已经是更晚的一版。
   */
  it('R-19: Authority reads the frozen policy revision; the default six cells are unchanged', async () => {
    const snapshot = JSON.stringify({
      allowed: true,
      checks: [],
      policy: { revision: 'a1b2c3d4e5f6' },
    });
    const { service } = build([
      { id: 61, action: 'tool_call', authorization: snapshot },
      { id: 62, action: 'tool_call', authorization: null },
      { id: 63, action: 'tool_call', authorization: JSON.stringify([{ name: 'denied' }]) },
    ]);

    const six = await service.export({ limit: 500 }, undefined, reader);
    expect(six.headers).toHaveLength(6);
    expect(six.rows.every((cells) => cells.length === 6)).toBe(true);

    const nine = await service.export({ limit: 500, includeRoles: true }, undefined, reader);
    expect(nine.headers).toHaveLength(9);
    expect(nine.headers[8]).toBe('Authority');
    expect(nine.rows.map((cells) => cells[8])).toEqual([
      'policy a1b2c3d4e5f6',
      'Not recorded',
      'Not recorded',
    ]);
    // The first six cells are identical with and without the opt-in projection.
    // 头六格在带不带可选投影时完全相同。
    expect(nine.rows.map((cells) => cells.slice(0, 6))).toEqual(
      six.rows.map((cells) => cells.slice(0, 6)),
    );
    expect(scanForInternalNames(nine.rows.flat())).toEqual([]);
  });

  /**
   * R-16 slice 2a: the fixed Initiated-by cell reads the recorded trigger when there is one; a row
   * written before the split (NULL trigger) keeps the channel reading it had before.
   *
   * R-16 分段 2a：固定的发起人格在有触发者时读触发者；拆字段之前写的行（NULL）保持原来的频道读法。
   */
  it('R-16 slice 2a: the initiator reads the trigger, and old NULL rows keep the channel reading', async () => {
    const { service } = build(
      [
        {
          id: 51,
          userId: '1',
          username: 'operator-li',
          action: 'tool_call',
          source: 'automation',
          outcome: 'executed',
        },
        {
          id: 52,
          userId: '7',
          username: 'alice',
          action: 'tool_call',
          source: 'automation',
          outcome: 'executed',
        },
      ],
      {
        roleRows: [
          { id: 51, triggerUserId: '1', approverUserId: null, executorKind: 'scheduler' },
          // Row 52 predates the split: no trigger columns, so the channel still answers.
          // 行 52 早于拆字段：没有 trigger 列，故仍由频道作答。
        ],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows.map((cells) => cells[5])).toEqual([
      'operator-li (through the AI assistant)',
      'Automated',
    ]);
  });

  /**
   * R-17 (F-161): a known automation job is named in the initiator cell. The label reads the recorded
   * executor id; an unlisted id keeps the bare «Automated», and the token never reaches the page.
   *
   * R-17（F-161）：已知的自动化任务在发起人格里点名。任务名读记录的执行方 id；未登记的 id 只写
   * 「Automated」，令牌绝不进页面。
   */
  it('R-17: the sweep row names its job; an unknown job stays «Automated»', async () => {
    const { service } = build(
      [
        {
          id: 61,
          userId: '7',
          username: 'alex',
          action: 'tool_confirmation',
          source: 'automation',
          outcome: 'timeout',
        },
        {
          id: 62,
          userId: '7',
          username: 'alex',
          action: 'tool_confirmation',
          source: 'automation',
          outcome: 'timeout',
        },
      ],
      {
        roleRows: [
          {
            id: 61,
            triggerUserId: 'unknown',
            approverUserId: 'unknown',
            executorKind: 'scheduler',
            executorAgentId: 'system:sweep',
          },
          {
            id: 62,
            triggerUserId: 'unknown',
            approverUserId: 'unknown',
            executorKind: 'scheduler',
            executorAgentId: 'system:other',
          },
        ],
      },
    );

    const matrix = await service.export({ limit: 500 }, undefined, reader);
    expect(matrix.rows.map((cells) => cells[5])).toEqual([
      'Automated (expiry sweep)',
      'Automated',
    ]);
    expect(scanForInternalNames(matrix.rows.flat())).toEqual([]);
  });
});

/** A row shaped like the one the list query hands back. */
function baseRow(over: Partial<AiAuditLogWithUser>): AiAuditLogWithUser {
  return {
    id: 1,
    userId: '7',
    action: 'tool_call',
    isError: false,
    createdAt: '2026-11-05T10:00:00.000Z',
    username: 'alice',
    outcome: 'executed',
    tool: 'create_event',
    authorization: null,
    agentId: null,
    ...over,
  } as AiAuditLogWithUser;
}
