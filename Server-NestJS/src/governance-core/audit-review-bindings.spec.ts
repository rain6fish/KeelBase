// SPDX-License-Identifier: Apache-2.0

import {
  REVIEW_RISK_LEVELS,
  ReviewBindingError,
  matchReviewBinding,
  notApplicableActions,
  parseAuditReviewBindings,
  recordedRiskLevel,
  resolveReviewAssignment,
  type AuditReviewBinding,
} from './audit-review-bindings';

/**
 * F-70's pure half: the binding list is validated (fail-closed), a row's risk level is read — never
 * guessed — from its recorded authorization snapshot, and the effective assignment prefers the most
 * specific matching binding while falling back to the global pair.
 *
 * The point of these cases is that a deployment cannot get a *quiet* wrong answer: a misspelled
 * action, an exemption without a reason, or a risk level the row never recorded all end in a named
 * refusal or in the documented fallback, never in a binding that silently reads as «assigned».
 *
 * F-70 的纯函数那一半：绑定清单被校验（fail-closed）；行的风险级从**记录下来的**授权快照读出、绝不猜；
 * 有效指派优先选最具体的匹配绑定，缺省回落到全局一对。
 *
 * 这些用例的要点是：部署拿不到**安静的错误答案** —— 拼错的动作名、没有理由的豁免、行上根本没记的风险级，
 * 都以点名拒绝或成文回落收场，绝不会变成一条读起来像「已指派」的绑定。
 */
const encode = (value: unknown) => JSON.stringify(value);
const config = (
  bindings: AuditReviewBinding[],
  owner: string | null = null,
  cadenceDays: number | null = null,
) => ({ owner, cadenceDays, bindings });

describe('parseAuditReviewBindings', () => {
  it('absent / empty is legal and means «no bindings» (the pre-F-70 shape)', () => {
    expect(parseAuditReviewBindings(undefined)).toEqual([]);
    expect(parseAuditReviewBindings('')).toEqual([]);
    expect(parseAuditReviewBindings('   ')).toEqual([]);
  });

  it('parses selectors, overrides and a reasoned exemption', () => {
    expect(
      parseAuditReviewBindings(
        encode([
          { action: 'tool_call', riskLevel: 'R4', owner: 'carol', cadenceDays: 3 },
          { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
        ]),
      ),
    ).toEqual([
      { action: 'tool_call', riskLevel: 'R4', owner: 'carol', cadenceDays: 3 },
      { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
    ]);
  });

  it.each([
    ['not JSON', '{ not json'],
    ['not an array', encode({ action: 'chat', owner: 'bob' })],
    ['an unknown key', encode([{ action: 'chat', owner: 'bob', ownr: 'bob' }])],
    ['no selector', encode([{ owner: 'bob', cadenceDays: 7 }])],
    ['a misspelled action', encode([{ action: 'tool_cal', owner: 'bob' }])],
    ['an exemption on the receipt action', encode([{ action: 'audit_review', owner: 'bob' }])],
    ['a bad risk level', encode([{ riskLevel: 'R9', owner: 'bob' }])],
    ['an exemption without a reason', encode([{ action: 'navigate', notApplicable: true, owner: 'alice' }])],
    ['an exemption without an owner', encode([{ action: 'navigate', notApplicable: true, reason: 'x' }])],
    [
      'an exemption with a cadence',
      encode([{ action: 'navigate', notApplicable: true, owner: 'alice', reason: 'x', cadenceDays: 7 }]),
    ],
    [
      'an exemption scoped to a risk level',
      encode([{ action: 'navigate', riskLevel: 'R1', notApplicable: true, owner: 'alice', reason: 'x' }]),
    ],
    ['a reason without an exemption', encode([{ action: 'chat', owner: 'bob', reason: 'x' }])],
    ['a non-positive cadence', encode([{ action: 'chat', cadenceDays: 0 }])],
    ['a duplicate selector', encode([{ action: 'chat', owner: 'bob' }, { action: 'chat', owner: 'carol' }])],
  ])('refuses %s — it must not read as «nothing assigned»', (_label, raw) => {
    expect(() => parseAuditReviewBindings(raw)).toThrow(ReviewBindingError);
  });
});

describe('recordedRiskLevel', () => {
  it('reads the level recorded in an allow snapshot', () => {
    expect(recordedRiskLevel(JSON.stringify({ allowed: true, riskLevel: 'R3' }))).toBe('R3');
  });

  it('returns null for missing, unparseable, list-shaped or unknown values — never a guess', () => {
    expect(recordedRiskLevel(null)).toBeNull();
    expect(recordedRiskLevel(undefined)).toBeNull();
    expect(recordedRiskLevel('{not json')).toBeNull();
    expect(recordedRiskLevel(JSON.stringify([{ name: 'role', riskLevel: 'R4' }]))).toBeNull();
    expect(recordedRiskLevel(JSON.stringify({ allowed: true, riskLevel: 'R9' }))).toBeNull();
    expect(recordedRiskLevel(JSON.stringify({ allowed: true }))).toBeNull();
  });
});

describe('resolveReviewAssignment', () => {
  it('falls back to the global pair when nothing matches', () => {
    const assignment = resolveReviewAssignment(
      { action: 'chat' },
      config([{ action: 'navigate', owner: 'bob' }], 'alice', 7),
    );
    expect(assignment).toEqual({
      owner: 'alice',
      cadenceDays: 7,
      notApplicable: false,
      reason: null,
      bindingIndex: null,
    });
  });

  it('the most specific binding wins, and a partial override keeps the other half from the global pair', () => {
    const bindings: AuditReviewBinding[] = [
      { action: 'tool_call', cadenceDays: 30 },
      { action: 'tool_call', riskLevel: 'R4', owner: 'carol' },
    ];
    const assignment = resolveReviewAssignment(
      { action: 'tool_call', authorization: JSON.stringify({ allowed: true, riskLevel: 'R4' }) },
      config(bindings, 'alice', 7),
    );
    // One binding decides; whatever it leaves out comes from the global pair — never from a less
    // specific binding. The R4 binding names no cadence, so the global 7 applies, not the action
    // binding's 30.
    // 由**一条**绑定决定；它没写的部分取全局一对 —— 绝不取自更不具体的另一条绑定。R4 那条没写频度，
    // 故用全局的 7，而不是动作绑定的 30。
    expect(assignment).toEqual({
      owner: 'carol',
      cadenceDays: 7,
      notApplicable: false,
      reason: null,
      bindingIndex: 1,
    });
  });

  it('a risk-level binding cannot match a row that recorded no level', () => {
    const bindings: AuditReviewBinding[] = [
      { action: 'tool_call', riskLevel: 'R4', owner: 'carol' },
      { action: 'tool_call', owner: 'bob' },
    ];
    const assignment = resolveReviewAssignment({ action: 'tool_call' }, config(bindings, 'alice', 7));
    expect(assignment.owner).toBe('bob');
    expect(assignment.bindingIndex).toBe(1);
  });

  it('an exemption carries its reason and erases the cadence', () => {
    const bindings: AuditReviewBinding[] = [
      { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
    ];
    const assignment = resolveReviewAssignment({ action: 'navigate' }, config(bindings, 'bob', 7));
    expect(assignment).toEqual({
      owner: 'alice',
      cadenceDays: null,
      notApplicable: true,
      reason: 'no business data',
      bindingIndex: 0,
    });
  });

  it('declaration order breaks a same-specificity tie — the documented rule', () => {
    const bindings: AuditReviewBinding[] = [
      { riskLevel: 'R4', owner: 'first' },
      { action: 'tool_call', owner: 'second' },
    ];
    const assignment = resolveReviewAssignment(
      { action: 'tool_call', authorization: JSON.stringify({ allowed: true, riskLevel: 'R4' }) },
      config(bindings),
    );
    expect(assignment.owner).toBe('first');
  });

  it('matchReviewBinding is the same decision without the global fallback', () => {
    const bindings: AuditReviewBinding[] = [{ action: 'chat', owner: 'bob' }];
    expect(matchReviewBinding('chat', null, bindings)?.index).toBe(0);
    expect(matchReviewBinding('tool_call', null, bindings)).toBeNull();
  });
});

describe('notApplicableActions', () => {
  it('lists each exempt class once, in declaration order', () => {
    expect(
      notApplicableActions([
        { action: 'navigate', notApplicable: true, owner: 'a', reason: 'x' },
        { action: 'chat', owner: 'b' },
        { action: 'navigate', notApplicable: true, owner: 'c', reason: 'y' },
      ]),
    ).toEqual(['navigate']);
  });

  it('names the closed risk-level vocabulary it validates against', () => {
    expect(REVIEW_RISK_LEVELS).toEqual(['R0', 'R1', 'R2', 'R3', 'R4', 'R5']);
  });
});
