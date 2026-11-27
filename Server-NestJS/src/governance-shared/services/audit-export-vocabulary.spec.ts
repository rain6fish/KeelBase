// SPDX-License-Identifier: Apache-2.0

import {
  ANSWER_AUTHORITY_HEADER,
  ANSWER_HEADERS,
  ANSWER_ROLE_HEADERS,
  productAuthorityCell,
  productExecutorLabel,
  objectTypeOptions,
  productActionLabel,
  productAuthorizationLabel,
  productConfirmationResultLabel,
  productInitiatorLabel,
  productObjectCell,
  productObjectLabel,
  productResultCell,
  productResultLabel,
} from './audit-export-vocabulary';
import { AUDIT_SOURCE } from '../actor-context';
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
    // v1.25.0: the opposite ending, named as such — a settle must not read as a release.
    // v1.25.0：相反的结局，如实点名 —— 落定不得读成释放。
    expect(productActionLabel('create_event', 'claim_settle')).toBe('Write-hold settle');
    expect(productActionLabel('create_event', 'effect_revoke')).toBe('Undo of an AI write');
    expect(productActionLabel('create_event', 'audit_review')).toBe('Audit review receipt');
    // R-8 / F-146: an approval is a decision about `create_event`, not that tool being run — with
    // the tool label here, a click on «approve» exported as `Create event / Executed / <approver>`.
    // R-8 / F-146：一次批准是关于 `create_event` 的决定，不是那个工具在跑 —— 这里印工具标签时，
    // 一次「批准」点击会导出成 `Create event / Executed / <批准人>`。
    expect(productActionLabel('create_event', 'tool_confirmation')).toBe('Approval decision');
  });

  it('an approval decision’s Result says how the decision ended (R-8 / F-146)', () => {
    expect(productConfirmationResultLabel('approved')).toBe('Approved');
    expect(productConfirmationResultLabel('declined')).toBe('Declined');
    expect(productConfirmationResultLabel('pending')).toBe('Awaiting a decision');
    // A retry row is not an outcome; it must not borrow a later row's word.
    // 重试行不是结局；不得借用后面那一行的词。
    expect(productConfirmationResultLabel('attempted')).toBe('Result unknown');
    // `timeout` keeps the shared derivation: «Not executed» is the fact, and it is already pinned on
    // the export side.
    // `timeout` 沿用共享推导：「Not executed」就是那个事实，导出侧已有测试钉住。
    expect(productConfirmationResultLabel('timeout')).toBeNull();
    expect(productConfirmationResultLabel(null)).toBeNull();
    expect(
      scanForInternalNames(
        ['approved', 'declined', 'pending', 'attempted'].map(
          (o) => productConfirmationResultLabel(o) as string,
        ),
      ),
    ).toEqual([]);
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
    // R-12: the cell names the event the release rested on, not only the reading's kind.
    // R-12：这一格点名释放依据的事件，而不只是读数的种类。
    expect(currentState).toContain('the release rested on application');
    expect(receipt).toContain('the release rested on acceptance');
    const kindless = productResultCell('result_unknown', {
      latest: 'unknown',
      askUnrecorded: false,
    });
    expect(kindless).toContain('kind was not recorded');
    // R-12: an unrecorded kind proves neither event, and the cell says so.
    // R-12：种类未记录 ⇒ 两个事件都证明不了，这一格如实写明。
    expect(kindless).toContain('no event is proven');
    expect(productResultCell('executed', null)).toBe('Executed');
    expect(
      scanForInternalNames([currentState, receipt, productResultCell('executed', null)]),
    ).toEqual([]);
  });

  it('F-147: the decision instant rides in the cell, so "newest" cannot read as "now"', () => {
    const reading = { latest: 'receipt' as const, askUnrecorded: false };
    const dated = productResultCell('result_unknown', reading, '2026-12-02 09:15:00 UTC');
    // The phrase and the instant are in the same cell; a copied cell keeps both.
    // 措辞与时刻在同一格内；被复制走的那一格两者都在。
    expect(dated).toContain('at the decision');
    expect(dated).toContain('2026-12-02 09:15:00 UTC');
    // No instant supplied ⇒ no empty parentheses pretending one was recorded.
    // 未给时刻 ⇒ 不留一对空括号假装记下了。
    expect(productResultCell('result_unknown', reading)).not.toContain('()');
    expect(productResultCell('executed', null, '2026-12-02 09:15:00 UTC')).toBe('Executed');
  });

  it('R-15: the Result cell states what the evidence supports and the scope it holds under', () => {
    const warrant = (releaseSupported = true) => ({
      uses: {
        settle: {
          use: 'settle' as const,
          supported: false,
          reason: 'conclusion-not-executed' as const,
          dedupState: null,
        },
        release: {
          use: 'release' as const,
          supported: releaseSupported,
          reason: releaseSupported ? ('receipt-never-accepted' as const) : ('weak-reading' as const),
          dedupState: null,
        },
        retry: {
          use: 'retry' as const,
          supported: releaseSupported,
          reason: releaseSupported
            ? ('release-opened-the-key' as const)
            : ('release-not-opened' as const),
          dedupState: null,
        },
      },
    });
    const applicability = {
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
      purpose: 'resolve-outcome' as const,
    };

    const stated = productResultCell('result_unknown', {
      latest: 'receipt',
      askUnrecorded: false,
      warrant: warrant(),
      applicability,
      resolvedAt: '2026-12-03T10:00:01.000Z',
    });
    expect(stated).toContain('warrant: supports release and retry, not settle');
    expect(stated).toContain(
      'scope: observed 2026-12-03T10:00:00.000Z in the attempt begun 2026-12-03T09:00:00.000Z, ' +
        "resolving this write's outcome",
    );
    // The target identifiers stay out of the cell: the export's acceptance is «zero internal names»,
    // and they travel as data in the frozen column instead.
    // 目标标识符不进这一格：导出的验收是「0 内部名」，它们改以数据留在冻结列里。
    expect(stated).not.toContain('create_followup_task');
    expect(stated).not.toContain('u-writer');

    // A recorded statement that says the release was **not** supported is a conflict, and the cell
    // reports it instead of choosing the side that flatters the row.
    // 记录在案却说自己**不支持**这次释放的陈述是冲突，这一格如实报出，而不是挑对自己有利的一边。
    const conflict = productResultCell('result_unknown', {
      latest: 'receipt',
      askUnrecorded: false,
      warrant: warrant(false),
      applicability,
    });
    expect(conflict).toContain('conflict');
    expect(conflict).not.toContain('supports release');

    // A row that predates the statement says so, so the absence is not read as «nothing to say».
    // 早于这段陈述的行如实说「未记录」，免得把缺席读成「没什么可说」。
    const predates = productResultCell('result_unknown', { latest: 'receipt', askUnrecorded: false });
    expect(predates).toContain('warrant: not recorded (this row predates the statement)');
    // A manual release with no reading has nothing to state a warrant about — the plain word stays.
    // 没有读数的人工释放没有可陈述保证的对象 —— 只留状态词。
    expect(productResultCell('result_unknown', { latest: null, askUnrecorded: false })).toBe(
      'Result unknown',
    );
    expect(scanForInternalNames([stated, conflict, predates])).toEqual([]);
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
    // R-17: a known job recorded by that principal is named with it.
    // 系统主体没有名字、也不会有；人不知道，但主体的种类是知道的。R-17：认得的任务随主体一起点名。
    expect(
      productInitiatorLabel({ username: null, userId: 'system:sweep', action: 'claim_release' }),
    ).toBe('Automated (expiry sweep)');
    expect(productInitiatorLabel({ username: null, userId: '7', action: 'claim_release' })).toBe(
      'Not recorded',
    );
  });

  /**
   * R-16 slice 2a: a recorded trigger wins over the channel; only a row without one (NULL) keeps the
   * pre-slice source reading. A trigger that is not the row's owner has no name to print here.
   *
   * R-16 分段 2a：记下的触发者优先于频道；只有没有触发者（NULL）的行才保留分段前的 source 读法。
   * 触发者不是行归属时，本导出没有名字可印。
   */
  it('initiator: a recorded trigger wins, and NULL keeps the old reading', () => {
    expect(
      productInitiatorLabel({
        username: 'alice',
        userId: '7',
        triggerUserId: '7',
        action: 'tool_call',
        source: 'automation',
      }),
    ).toBe('alice (through the AI assistant)');
    expect(
      productInitiatorLabel({ username: 'alice', userId: '7', triggerUserId: '7', action: 'audit_review' }),
    ).toBe('alice (directly)');
    expect(
      productInitiatorLabel({ username: 'alice', userId: '7', triggerUserId: '9', action: 'tool_call' }),
    ).toBe('Not recorded');
    // NULL trigger: the channel still answers, exactly as it did before slice 2a.
    // NULL 触发者：频道仍作答，与分段 2a 之前完全一致。
    expect(
      productInitiatorLabel({ username: 'alice', userId: '7', action: 'tool_call', source: 'automation' }),
    ).toBe('Automated');
  });

  /**
   * F-159 (jackymenCZ): the record owner and the requester are different people, and the requester is
   * unknown. `UNKNOWN_ROLE` is a **recorded** unknown (`audit-role.ts`), and the cell must say
   * «Not recorded» rather than fall through to the name reading — otherwise the owner gets a visitor
   * badge for someone else's request. Automation keeps its channel reading: the sweep writes
   * `unknown` + `automation`, and there the channel states the fact.
   *
   * F-159（jackymenCZ）：记录归属人与请求人不是同一个人，而请求人未知。`UNKNOWN_ROLE` 是**记录在案**的
   * 未知（`audit-role.ts`）；这一格必须说「未记录」，绝不落回姓名读法 —— 否则归属人就被挂上了别人的
   * 访客牌。自动化频道保留频道读法：清扫写的是 `unknown` + `automation`，那里事实由频道陈述。
   */
  it('initiator: a recorded unknown never borrows the owner’s name', () => {
    const borrowed = productInitiatorLabel({
      username: 'operator-li',
      userId: '1',
      triggerUserId: 'unknown',
      action: 'tool_call',
      source: AUDIT_SOURCE.GOVERNANCE_CALLBACK,
    });
    expect(borrowed).toBe('Not recorded');
    expect(borrowed).not.toContain('operator-li');

    // The sweep's expiry row carries the same literal, and its channel still says «Automated».
    // 清扫的到期行带同一个字面量，频道仍说「自动」。
    expect(
      productInitiatorLabel({
        username: 'alex',
        userId: '7',
        triggerUserId: 'unknown',
        action: 'tool_confirmation',
        source: AUDIT_SOURCE.AUTOMATION,
      }),
    ).toBe('Automated');

    // A pre-split row (NULL) keeps the documented historical reading — that is the assumption the
    // baseline table states, not a claim this cell makes about a new row.
    // 拆字段之前的行（NULL）保留有据可查的旧读法 —— 那是基线表写明的假设，不是这一格对新行的声称。
    expect(
      productInitiatorLabel({ username: 'alice', userId: '7', action: 'tool_call', source: 'web' }),
    ).toBe('alice (through the AI assistant)');
  });

  /**
   * R-17 (F-161): a known automation job is named — «Automated (expiry sweep)» — from the recorded
   * executor id. An unlisted id keeps the bare «Automated»; the token itself never appears.
   *
   * R-17（F-161）：已知的自动化任务凭记录的执行方 id 点名 ——「Automated (expiry sweep)」。未登记的
   * id 只写「Automated」；令牌本身绝不出现。
   */
  it('initiator: a known automation job is named, an unknown one is not guessed', () => {
    const known = productInitiatorLabel({
      username: 'alex',
      userId: '7',
      triggerUserId: 'unknown',
      action: 'tool_confirmation',
      source: AUDIT_SOURCE.AUTOMATION,
      executorAgentId: 'system:sweep',
    });
    expect(known).toBe('Automated (expiry sweep)');
    expect(known).not.toContain('system:');

    expect(
      productInitiatorLabel({
        username: 'alex',
        userId: '7',
        triggerUserId: 'unknown',
        action: 'tool_confirmation',
        source: AUDIT_SOURCE.AUTOMATION,
      }),
    ).toBe('Automated');

    expect(
      productInitiatorLabel({
        username: 'alex',
        userId: '7',
        triggerUserId: 'unknown',
        action: 'tool_confirmation',
        source: AUDIT_SOURCE.AUTOMATION,
        executorAgentId: 'system:unknown-job',
      }),
    ).toBe('Automated');

    // A pre-split automation row with a recorded job also gets the name.
    // 拆字段之前的自动行，只要执行方记着，也同样点名。
    expect(
      productInitiatorLabel({
        username: 'alex',
        userId: '7',
        action: 'tool_confirmation',
        source: AUDIT_SOURCE.AUTOMATION,
        executorAgentId: 'system:sweep',
      }),
    ).toBe('Automated (expiry sweep)');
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
      source: AUDIT_SOURCE.AUTOMATION,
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

  /**
   * R-8's third instance (F-146): the governance console submits an approved action through a service
   * callback. That channel is not «automated» — a person asked for the action and another person
   * approved it; only the submission was mechanical. The cell must keep naming the person whose
   * action it is, and must never read the channel or an id as «who executed it».
   *
   * R-8 的第三个实例（F-146）：治理台经服务回调提交一次已批准的动作。那个频道不是「自动」—— 一个人
   * 要求了这个动作、另一个人批准了它，只有提交是机械的。该格必须继续点名那个「动作属于他」的人，且绝不
   * 把频道或某个 id 读成「谁执行的」。
   */
  it('initiator: a service-callback channel keeps the person, it is not «Automated»', () => {
    expect(
      productInitiatorLabel({
        username: 'operator-li',
        userId: '1',
        action: 'tool_call',
        source: 'governance-callback',
      }),
    ).toBe('operator-li (through the AI assistant)');
    // The approver's own decision row names them — as the decider, from their id and snapshot — and
    // the channel changes neither.
    // 批准人自己那条裁决行点名的是他 —— 作为裁决者，来自他的 id 与快照 —— 频道两边都不改。
    expect(
      productInitiatorLabel({
        username: 'approver-zhao',
        userId: '9',
        action: 'tool_confirmation',
        source: 'governance-callback',
      }),
    ).toBe('approver-zhao (through the AI assistant)');
  });

  /**
   * R-16 prerequisite (F-158): a channel the export does not recognise fails closed. A typo at a
   * call site (`automantion`) must not fall back to the name branch — that would re-print a person
   * for an automated act, the very failure R-8 fixed. Losing a name is the cheaper error.
   *
   * R-16 前置（F-158）：认不出的频道失败关闭。调用点拼错（`automantion`）不能落回姓名分支 ——
   * 那正是 R-8 修掉的错误，会为自动动作重印一个人。少一个名字是更便宜的错。
   */
  it('initiator: an unrecognised channel fails closed — never a person', () => {
    const label = productInitiatorLabel({
      username: 'alice',
      userId: '7',
      action: 'tool_confirmation',
      source: 'automantion',
    });
    expect(label).toBe('Not recorded');
    expect(label).not.toContain('alice');
    expect(scanForInternalNames([label])).toEqual([]);
    // Every value of the closed set still reads; the guard is about values outside it.
    // 闭集里的每个取值照常可读；这道闸只针对集合之外的值。
    for (const source of Object.values(AUDIT_SOURCE)) {
      expect(
        productInitiatorLabel({ username: 'alice', userId: '7', action: 'tool_call', source }),
      ).not.toBe('Not recorded');
    }
  });

  it('the picker and the CSV name the same object the same way', () => {    const options = objectTypeOptions();
    expect(options).toContainEqual({ value: 'crm_customer', label: 'Customer' });
    // Every picker label is a product word, not a token.
    expect(scanForInternalNames(options.map((o) => o.label))).toEqual([]);
  });

  /**
   * R-16: the optional role columns. Their words are product words — a kind like `scheduler` must
   * never reach a cell, and an unknown kind says «Not recorded» rather than guessing.
   *
   * R-16：可选的角色列。用语是产品词 —— `scheduler` 这样的种类绝不能出现在格子里；认不出的种类说
   * 「Not recorded」，不猜。
   */
  it('R-16: executor words are product words; an unknown kind is «Not recorded»', () => {
    expect(ANSWER_ROLE_HEADERS).toEqual(['Approver', 'Executor']);
    expect(['person', 'agent', 'service', 'scheduler'].map((k) => productExecutorLabel(k))).toEqual([
      'Person',
      'AI assistant',
      'Service callback',
      'Automated',
    ]);
    expect(productExecutorLabel(null)).toBe('Not recorded');
    expect(productExecutorLabel(undefined)).toBe('Not recorded');
    expect(productExecutorLabel('mystery')).toBe('Not recorded');
    expect(
      scanForInternalNames([
        ...ANSWER_ROLE_HEADERS,
        ...['person', 'agent', 'service', 'scheduler', null, 'mystery'].map((k) =>
          productExecutorLabel(k),
        ),
      ]),
    ).toEqual([]);
  });

  /**
   * R-19: the authority a row ran under is the revision frozen in its own allow snapshot — never
   * the current policy, which may since have moved on, and never anything that merely sits in a
   * field called `revision`.
   *
   * R-19：一行运行时所依据的权限，是它自己的放行快照里冻结的修订号 —— 绝不读当前策略（它可能早已
   * 变过），也绝不因为某个字段叫 `revision` 就把它印出来。
   */
  it('R-19: the Authority cell names the frozen policy revision, or says «Not recorded»', () => {
    expect(ANSWER_AUTHORITY_HEADER).toBe('Authority');
    const snapshot = (revision: unknown) =>
      JSON.stringify({ allowed: true, checks: [], policy: { revision } });
    const cells = [
      productAuthorityCell(snapshot('a1b2c3d4e5f6')),
      productAuthorityCell(snapshot(undefined)),
      // A malformed or non-hex value is not a revision; it is never echoed.
      // 畸形或非十六进制的值不是修订号，绝不回显。
      productAuthorityCell(snapshot('user:42')),
      productAuthorityCell(snapshot('../../../etc/passwd')),
      productAuthorityCell(snapshot('A1B2C3D4E5F6')),
      // Deny rows carry an array of reasons; rows without a snapshot carry nothing.
      // 拒绝行带的是理由数组；没有快照的行什么都没有。
      productAuthorityCell(JSON.stringify([{ name: 'denied' }])),
      productAuthorityCell(null),
      productAuthorityCell('not json'),
    ];
    expect(cells).toEqual([
      'policy a1b2c3d4e5f6',
      'Not recorded',
      'Not recorded',
      'Not recorded',
      'Not recorded',
      'Not recorded',
      'Not recorded',
      'Not recorded',
    ]);
    expect(
      scanForInternalNames([
        ANSWER_AUTHORITY_HEADER,
        ...cells,
        ...[...ANSWER_HEADERS, ...ANSWER_ROLE_HEADERS, ANSWER_AUTHORITY_HEADER],
      ]),
    ).toEqual([]);
  });
});
