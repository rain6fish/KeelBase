// SPDX-License-Identifier: Apache-2.0

import {
  ANSWER_HEADERS,
  AUTOMATION_SOURCE,
  objectTypeOptions,
  productActionLabel,
  productAuthorizationLabel,
  productInitiatorLabel,
  productObjectCell,
  productObjectLabel,
  productResultCell,
  productResultLabel,
} from './audit-export-vocabulary';
import { EXPLANATION_STATES } from './audit-explanation-state';
import { scanForInternalNames } from '../../../test/answer-vocabulary-scan';

/**
 * U1's acceptance is a property of the **whole** export: six columns, and zero internal names in
 * the headers or the values. This spec pins the one module that can break it.
 *
 * U1 的验收是**整份导出**的性质：六列，且列头与取值里 0 处内部名。本 spec 钉住那个唯一能破坏它的
 * 模块。
 */
describe('audit export vocabulary', () => {
  it('six headers, in the minute’s order (时间 / 动作 / 结果 / 对象 / 授权 / 发起人)', () => {
    expect(ANSWER_HEADERS).toEqual([
      'Time (UTC)',
      'Action',
      'Result',
      'Object',
      'Authorization',
      'Initiated by',
    ]);
    expect(scanForInternalNames([...ANSWER_HEADERS])).toEqual([]);
  });

  it('a known object type gets its business noun; an unknown one never echoes itself', () => {
    expect(productObjectLabel('crm_customer')).toBe('Customer');
    expect(productObjectLabel('pm_project')).toBe('Project');
    expect(productObjectLabel('expense_claims')).toBe('Business record');
    expect(productObjectLabel(null)).toBe('Business record');
  });

  it('the Object cell keeps the business id but never the type token', () => {
    expect(productObjectCell({ resultType: 'crm_customer', resultId: 9005 })).toBe(
      'Customer #9005',
    );
    expect(productObjectCell({ resultType: 'expense_claims', resultId: 12 })).toBe(
      'Business record #12',
    );
    expect(productObjectCell(null)).toBe('Not recorded');
  });

  it('a known tool gets its business label; an unknown tool falls back to the action kind', () => {
    expect(productActionLabel('create_event', 'tool_call')).toBe('Create event');
    // The tool name is internal — it must never survive the fallback.
    // 工具名是内部的 —— 回落时绝不能把它带出去。
    expect(productActionLabel('some_new_tool', 'tool_call')).toBe('AI action');
    expect(productActionLabel(null, 'audit_review')).toBe('Audit review receipt');
    expect(productActionLabel(null, 'brand_new_action')).toBe('AI action');
  });

  it('a decision or undo row says what happened, not which tool it was about', () => {
    // The row carries `tool` for filtering; the Action cell answers "what happened". A release is
    // not a `create_event`, and an undo is not the thing it undid.
    // 行带 `tool` 是为筛选；动作列回答的是「发生了什么」。释放不是一次 `create_event`，撤销也不是
    // 它所撤销的那件事。
    expect(productActionLabel('create_event', 'claim_release')).toBe('Write-hold release');
    expect(productActionLabel('create_event', 'effect_revoke')).toBe('Undo of an AI write');
    expect(productActionLabel('create_event', 'audit_review')).toBe('Audit review receipt');
  });

  it('every explanation state has a product word', () => {
    for (const state of EXPLANATION_STATES) {
      const word = productResultLabel(state);
      expect(word).toMatch(/^[A-Z][a-z]/);
      expect(scanForInternalNames([word])).toEqual([]);
    }
    expect(productResultLabel('executed')).toBe('Executed');
    expect(productResultLabel('not_executed')).toBe('Not executed');
  });

  it('the Result cell carries a release reading’s kind in product words (R-10)', () => {
    const currentState = productResultCell('result_unknown', {
      latest: 'current_state',
      askUnrecorded: false,
    });
    const receipt = productResultCell('result_unknown', {
      latest: 'receipt',
      askUnrecorded: false,
    });
    // The two readings differ inside the export itself, and neither leaks the stored token.
    // 两种读数在导出内部即不同，且都没有漏出存储用的令牌。
    expect(currentState).not.toBe(receipt);
    expect(currentState).toContain('current-state reading');
    expect(receipt).toContain('receipt reading');
    expect(
      productResultCell('result_unknown', { latest: 'unknown', askUnrecorded: false }),
    ).toContain('kind was not recorded');
    expect(productResultCell('executed', null)).toBe('Executed');
    expect(
      scanForInternalNames([currentState, receipt, productResultCell('executed', null)]),
    ).toEqual([]);
  });

  it('authorization: names the second person when known, and never invents a name', () => {
    expect(
      productAuthorizationLabel({
        confirmation: { status: 'approved', approverId: '7', approverName: 'audit_admin' },
        operatorName: 'alice',
        denied: false,
        allowed: true,
      }),
    ).toBe('Approved by audit_admin');

    // No name on the decision row ⇒ the gap is said, not filled.
    // 裁决行上没有姓名 ⇒ 说出缺口，不填空。
    expect(
      productAuthorizationLabel({
        confirmation: { status: 'approved', approverId: '7' },
        operatorName: 'alice',
        denied: false,
        allowed: true,
      }),
    ).toBe('Second-person approval (approver name not recorded)');

    // A second person who declined is named the same way, and an unresolvable name keeps saying a
    // second person decided — never «the operator».
    // 第二人拒绝同样点名；姓名解析不出来时仍说是第二个人做的决定 —— 不退回「本人」。
    expect(
      productAuthorizationLabel({
        confirmation: { status: 'declined', approverId: '7', approverName: 'audit_admin' },
        operatorName: 'alice',
        denied: true,
        allowed: false,
      }),
    ).toBe('Declined by audit_admin');

    expect(
      productAuthorizationLabel({
        confirmation: { status: 'declined', approverId: '7' },
        operatorName: 'alice',
        denied: true,
        allowed: false,
      }),
    ).toBe('Declined by a second person');

    expect(
      productAuthorizationLabel({
        confirmation: { status: 'approved', approverId: null },
        operatorName: 'alice',
        denied: false,
        allowed: true,
      }),
    ).toBe('Confirmed by alice');

    expect(
      productAuthorizationLabel({
        confirmation: { status: 'timeout' },
        denied: false,
        allowed: true,
      }),
    ).toBe('Window expired without a decision');

    expect(
      productAuthorizationLabel({ confirmation: null, denied: true, allowed: false }),
    ).toBe('Refused (no approval recorded)');
    expect(
      productAuthorizationLabel({ confirmation: null, denied: false, allowed: true }),
    ).toBe('Not required (trusted scope)');
    expect(
      productAuthorizationLabel({ confirmation: null, denied: false, allowed: false }),
    ).toBe('Not recorded');
  });

  /**
   * A confirmation that ended without executing has no write claim — the claim is created when a
   * tool executes, and this call never did — so the join cannot reach the confirmation row, and the
   * allow snapshot parked at issue time would otherwise answer «Not required (trusted scope)». For a
   * write that snapshot even records that a confirmation *was* required, so that reading inverts the
   * fact. `action` + `outcome` are facts the row carries itself, and the sentences are the ones the
   * joined path already gives for `timeout` and `declined`.
   *
   * 未经执行就收场的确认没有写占位行 —— 占位行在工具执行时才建，而这次调用从未执行 —— 故联表到不了
   * 确认行，签发时停下的放行快照便会被读成「Not required (trusted scope)」。对一次写，那份快照甚至
   * 记着**需要**确认，于是这个读法把事实说反了。`action` + `outcome` 是行自己带着的事实，而这两句话
   * 正是联表路径已对 `timeout` 与 `declined` 给出的那两句。
   */
  it('authorization: a confirmation that ended without executing answers from the row itself', () => {
    const expired = productAuthorizationLabel({
      confirmation: null,
      endedWithoutExecution: 'expired',
      operatorName: 'alice',
      denied: false,
      allowed: true,
    });
    expect(expired).toBe('Window expired without a decision');
    expect(expired).not.toBe('Not required (trusted scope)');
    expect(scanForInternalNames([expired])).toEqual([]);

    // The same words the joined path uses for a declined confirmation.
    // 与联表路径对被拒的确认用的是同一句话。
    const declined = productAuthorizationLabel({
      confirmation: null,
      endedWithoutExecution: 'declined',
      operatorName: 'alice',
      denied: false,
      allowed: true,
    });
    expect(declined).toBe('Declined by the operator');
    expect(declined).not.toBe('Not required (trusted scope)');
    expect(scanForInternalNames([declined])).toEqual([]);

    // Joined evidence is direct and keeps its answer even when the row also looks ended.
    // 联表取到的证据是直接的，即便行上同时像是已收场，也维持它的答案。
    expect(
      productAuthorizationLabel({
        confirmation: { status: 'approved', approverId: null },
        endedWithoutExecution: 'expired',
        operatorName: 'alice',
        denied: false,
        allowed: true,
      }),
    ).toBe('Confirmed by alice');

    // Rows without the fact are untouched.
    // 没有这一事实的行一字不动。
    expect(
      productAuthorizationLabel({ confirmation: null, denied: false, allowed: true }),
    ).toBe('Not required (trusted scope)');
    expect(
      productAuthorizationLabel({ confirmation: null, denied: true, allowed: false }),
    ).toBe('Refused (no approval recorded)');
  });

  /**
   * A decision row is the decision itself: its own `outcome` says approved or declined, and its
   * username snapshot says who signed. The row does not record whether that person was the operator
   * or a second person, so the cell names the decider and claims no role. A decision with no name
   * snapshot keeps its outcome and names the gap instead of dropping the fact.
   *
   * 裁决行就是那次决定：行自己的 `outcome` 说批准或拒绝，用户名快照说谁签的。这一行不记那个人是
   * 操作人本人还是第二个人，故这一格点名裁决人、不声称角色。没有姓名快照的裁决仍说出结局，并明说缺口，
   * 而不是把事实丢掉。
   */
  it('authorization: a decision row names who signed it', () => {
    expect(
      productAuthorizationLabel({
        confirmation: null,
        decidedBy: { outcome: 'approved', name: 'audit_admin' },
        denied: false,
        allowed: false,
      }),
    ).toBe('Approved by audit_admin');
    expect(
      productAuthorizationLabel({
        confirmation: null,
        decidedBy: { outcome: 'declined', name: 'audit_admin' },
        denied: false,
        allowed: false,
      }),
    ).toBe('Declined by audit_admin');
    expect(
      productAuthorizationLabel({
        confirmation: null,
        decidedBy: { outcome: 'approved', name: null },
        denied: false,
        allowed: false,
      }),
    ).toBe('Approved (decider name not recorded)');
    expect(
      productAuthorizationLabel({
        confirmation: null,
        decidedBy: { outcome: 'declined', name: '  ' },
        denied: false,
        allowed: false,
      }),
    ).toBe('Declined (decider name not recorded)');

    // Joined evidence still wins; rows without the fact are untouched.
    // 联表证据仍优先；没有这一事实的行一字不动。
    expect(
      productAuthorizationLabel({
        confirmation: { status: 'declined', approverId: '9', approverName: 'audit_admin' },
        decidedBy: { outcome: 'approved', name: 'alice' },
        denied: true,
        allowed: false,
      }),
    ).toBe('Declined by audit_admin');
    expect(
      productAuthorizationLabel({ confirmation: null, denied: false, allowed: false }),
    ).toBe('Not recorded');
  });

  it('initiator: the AI-or-human distinction the published page could not make', () => {
    expect(productInitiatorLabel({ username: 'alice', action: 'tool_call' })).toBe(
      'alice (through the AI assistant)',
    );
    expect(productInitiatorLabel({ username: 'alice', action: 'audit_review' })).toBe(
      'alice (directly)',
    );
    expect(
      productInitiatorLabel({ username: 'alice', action: 'tool_call', agentId: 'headless:abc' }),
    ).toBe('alice (through the AI assistant, delegated)');
    expect(productInitiatorLabel({ username: null, action: 'tool_call' })).toBe('Not recorded');
    // A system principal has no name and never will; the kind is known even when the person is not.
    // 系统主体没有名字、也不会有；人不知道，但主体的种类是知道的。
    expect(
      productInitiatorLabel({ username: null, userId: 'system:sweep', action: 'claim_release' }),
    ).toBe('Automated');
    expect(productInitiatorLabel({ username: null, userId: '7', action: 'claim_release' })).toBe(
      'Not recorded',
    );
  });

  /**
   * R-8: the hourly sweep's expiry row is written under the operator's id and name — that is what
   * keeps it inside their own read scope (asserted on the read side in
   * `test/audit-reader-scope.e2e-spec.ts`). The person did nothing, though: the channel column says
   * the automation wrote it, and the cell must say so instead of turning the name snapshot into an
   * initiator.
   *
   * R-8：整点清扫的到期行写在操作人的 id 与姓名之下 —— 那正是它留在本人读取范围内的原因（读侧由
   * `test/audit-reader-scope.e2e-spec.ts` 钉住）。但这个人什么都没做：频道列说明是自动化写的，
   * 该格据此作答，而不是把姓名快照读成发起人。
   */
  it('initiator: an automated row says «Automated» even when it carries the operator’s name', () => {
    const automated = productInitiatorLabel({
      username: 'alice',
      userId: '7',
      action: 'tool_confirmation',
      source: AUTOMATION_SOURCE,
    });
    expect(automated).toBe('Automated');
    expect(automated).not.toContain('alice');
    expect(scanForInternalNames([automated])).toEqual([]);

    // The channel is what decides, not the action or the name: the same row arriving through a
    // request channel is still the person's act.
    // 决定的是频道，不是动作或姓名：同一行若来自请求频道，仍是本人的动作。
    expect(
      productInitiatorLabel({
        username: 'alice',
        userId: '7',
        action: 'tool_confirmation',
        source: 'web',
      }),
    ).toBe('alice (through the AI assistant)');
    // No channel at all keeps today's reading — «Automated» is a declaration, never an inference
    // from what the row happens to lack.
    // 完全没有频道时维持既有读法 —— 「自动」是一份声明，绝不从「这行碰巧缺什么」推断出来。
    expect(
      productInitiatorLabel({ username: 'alice', userId: '7', action: 'tool_confirmation' }),
    ).toBe('alice (through the AI assistant)');
  });

  it('the picker and the CSV name the same object the same way', () => {
    const options = objectTypeOptions();
    expect(options).toContainEqual({ value: 'crm_customer', label: 'Customer' });
    // Every picker label is a product word, not a token.
    expect(scanForInternalNames(options.map((o) => o.label))).toEqual([]);
  });
});
