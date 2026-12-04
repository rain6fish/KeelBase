// SPDX-License-Identifier: Apache-2.0

import {
  READING_PURPOSE,
  READING_WARRANT_REASON,
  READING_WARRANT_USE,
  checkReadingApplicability,
  deriveReadingApplicability,
  deriveReadingWarrant,
  type ProposedUse,
  type ReadingWarrantInput,
} from './reading-warrant';
import { notExecutedReleasesHold } from './target-status';
import type { DedupDeclaration, DedupWindowState } from './tool-dedup';

/**
 * R-15: a reading states what it supports (warrant) and the scope it holds under (applicability).
 *
 * Each block names the acceptance criterion it proves. The last block pins the warrant to the gate
 * itself: the stated release verdict and `notExecutedReleasesHold` must agree on every combination, so
 * the statement can never drift from the rule it describes.
 *
 * R-15：读数陈述它支持什么（保证）与它成立的范围（适用范围）。
 *
 * 每一组都点明它证明的验收判据。最后一组把保证钉在闸本身：陈述的释放判决与 `notExecutedReleasesHold`
 * 必须在每种组合上一致 —— 陈述与它描述的规则不能漂开。
 */

const dedup = (
  effective: DedupDeclaration,
  state: DedupWindowState,
): Pick<ReadingWarrantInput, 'dedup'>['dedup'] => ({ effective, state });

const warrant = (
  conclusion: string,
  basis: 'current_state' | 'receipt' | null,
  d?: ReturnType<typeof dedup>,
) => deriveReadingWarrant({ conclusion, basis, dedup: d ?? null });

describe('R-15 AC1 — 读数以数据陈述它支持什么', () => {
  it('收据上的 not_executed：可释放、可重试，但不落定（理由逐条点名）', () => {
    const w = warrant('not_executed', 'receipt', dedup('unknown', 'undeclared'));
    expect(w.uses.release).toEqual({
      use: 'release',
      supported: true,
      reason: READING_WARRANT_REASON.RECEIPT_NEVER_ACCEPTED,
      dedupState: null,
    });
    expect(w.uses.retry.supported).toBe(true);
    expect(w.uses.retry.reason).toBe(READING_WARRANT_REASON.RELEASE_OPENED_THE_KEY);
    expect(w.uses.settle.supported).toBe(false);
    expect(w.uses.settle.reason).toBe(READING_WARRANT_REASON.NOT_EXECUTED);
  });

  it('当前状态 not_executed + 覆盖本次尝试的去重保证：可释放，理由点名保证', () => {
    const w = warrant('not_executed', 'current_state', dedup('yes', 'guarantee'));
    expect(w.uses.release.supported).toBe(true);
    expect(w.uses.release.reason).toBe(READING_WARRANT_REASON.DEDUP_GUARANTEE);
    expect(w.uses.release.dedupState).toBe('guarantee');
    expect(w.uses.retry.supported).toBe(true);
  });

  it('当前状态 not_executed、无保证：既不支持释放也不支持重试，且说明是哪一种失败', () => {
    for (const state of ['undeclared', 'window-missing', 'target-mismatch', 'window-expired'] as const) {
      const w = warrant('not_executed', 'current_state', dedup('unknown', state));
      expect(w.uses.release).toEqual({
        use: 'release',
        supported: false,
        reason: READING_WARRANT_REASON.WEAK_READING,
        dedupState: state,
      });
      expect(w.uses.retry.supported).toBe(false);
      expect(w.uses.retry.reason).toBe(READING_WARRANT_REASON.RELEASE_NOT_OPENED);
    }
  });

  it('工具声明 no：与无保证同读', () => {
    const w = warrant('not_executed', 'current_state', dedup('no', 'declared-no'));
    expect(w.uses.release.supported).toBe(false);
    expect(w.uses.release.dedupState).toBe('declared-no');
  });

  it('executed：支持落定，不支持释放或重试', () => {
    for (const basis of ['receipt', 'current_state', null] as const) {
      const w = warrant('executed', basis);
      expect(w.uses.settle).toEqual({
        use: 'settle',
        supported: true,
        reason: READING_WARRANT_REASON.EXECUTED,
        dedupState: null,
      });
      expect(w.uses.release.supported).toBe(false);
      expect(w.uses.release.reason).toBe(READING_WARRANT_REASON.CONCLUSION_EXECUTED);
      expect(w.uses.retry.supported).toBe(false);
    }
  });

  it('unknown：什么都不支持（不是一个软性的「是」）', () => {
    const w = warrant('unknown', null);
    for (const use of Object.values(w.uses)) {
      expect(use.supported).toBe(false);
      expect(use.reason).toBe(READING_WARRANT_REASON.NO_ANSWER);
    }
  });

  it('认不出的结论：什么都不支持，且不回显那个词', () => {
    const w = warrant('maybe', 'receipt');
    expect(w.uses.settle.reason).toBe(READING_WARRANT_REASON.UNRECOGNIZED_CONCLUSION);
    expect(w.uses.release.supported).toBe(false);
  });
});

describe('R-15 AC2 — 陈述取用范围（目标 / 窗口 / 用途）', () => {
  const reading = {
    toolName: 'create_followup_task',
    asUserId: 'u-writer',
    queryPath: '/api/v1/target/write-acceptances/k-1',
    at: '2026-12-03T10:00:00.000Z',
  };
  const claim = { claimedAt: new Date('2026-12-03T09:00:00.000Z') };

  it('三段各自读自已存储的事实，日期规范成 ISO', () => {
    const a = deriveReadingApplicability({ reading, claim, destination: 'local' });
    expect(a).toEqual({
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
      purpose: READING_PURPOSE.RESOLVE_OUTCOME,
    });
  });

  it('目的默认是今天唯一的询问点；也可以显式给出', () => {
    expect(deriveReadingApplicability({ reading, claim, destination: 'mcp:erp' }).purpose).toBe(
      'resolve-outcome',
    );
  });
});

describe('R-15 AC3 — 使用点检查适用性，不匹配即报出', () => {
  const applicability = deriveReadingApplicability({
    reading: {
      toolName: 'create_followup_task',
      asUserId: 'u-writer',
      queryPath: '/api/v1/target/write-acceptances/k-1',
      at: '2026-12-03T10:00:00.000Z',
    },
    claim: { claimedAt: '2026-12-03T09:00:00.000Z' },
    destination: 'local',
  });

  const proposed = (patch: Partial<ProposedUse> = {}): ProposedUse => ({
    use: READING_WARRANT_USE.RELEASE,
    target: { toolName: 'create_followup_task', destination: 'local', subjectUserId: 'u-writer' },
    window: { attemptStartedAt: '2026-12-03T09:00:00.000Z' },
    purpose: READING_PURPOSE.RESOLVE_OUTCOME,
    ...patch,
  });

  it('三段全一致 ⇒ 适用', () => {
    expect(checkReadingApplicability(applicability, proposed())).toEqual({
      applicable: true,
      mismatch: null,
    });
  });

  it('换了工具 ⇒ tool', () => {
    const p = proposed();
    p.target.toolName = 'another_tool';
    expect(checkReadingApplicability(applicability, p)).toEqual({
      applicable: false,
      mismatch: 'tool',
    });
  });

  it('同一工具被改指到另一个目标 ⇒ destination', () => {
    const p = proposed();
    p.target.destination = 'mcp:erp';
    expect(checkReadingApplicability(applicability, p).mismatch).toBe('destination');
  });

  it('目的地定不下来 ⇒ target-unresolved（失败关闭，不当成一致）', () => {
    const p = proposed();
    p.target.destination = null;
    expect(checkReadingApplicability(applicability, p).mismatch).toBe('target-unresolved');
    const unknownReading = deriveReadingApplicability({
      reading: {
        toolName: 'create_followup_task',
        asUserId: 'u-writer',
        queryPath: '/x',
        at: '2026-12-03T10:00:00.000Z',
      },
      claim: { claimedAt: '2026-12-03T09:00:00.000Z' },
      destination: null,
    });
    expect(checkReadingApplicability(unknownReading, proposed()).mismatch).toBe('target-unresolved');
  });

  it('问的是别人的记录 ⇒ subject', () => {
    const p = proposed();
    p.target.subjectUserId = 'u-other';
    expect(checkReadingApplicability(applicability, p).mismatch).toBe('subject');
  });

  it('读数早于本次尝试开始 ⇒ window（它回答的是更早的一次尝试）', () => {
    const p = proposed({ window: { attemptStartedAt: '2026-12-03T10:30:00.000Z' } });
    expect(checkReadingApplicability(applicability, p).mismatch).toBe('window');
  });

  it('用途不同 ⇒ purpose', () => {
    const p = proposed();
    // 词表今天只有一个成员；构造一个同形但不同的目的，证明检查不是恒真。
    (p as { purpose: string }).purpose = 'report';
    expect(checkReadingApplicability(applicability, p).mismatch).toBe('purpose');
  });
});

describe('R-15 AC4 — 带范围、不带许可', () => {
  it('warrant 的键集合是闭合的：只有 uses，判决只有四个字段 —— 没有行为人 / 角色 / 令牌', () => {
    const w = warrant('not_executed', 'receipt');
    expect(Object.keys(w).sort()).toEqual(['uses']);
    expect(Object.keys(w.uses).sort()).toEqual(['release', 'retry', 'settle']);
    for (const v of Object.values(w.uses)) {
      expect(Object.keys(v).sort()).toEqual(['dedupState', 'reason', 'supported', 'use']);
    }
  });

  it('applicability 的键集合同样是闭合的：目标 / 窗口 / 用途，没有授权字段', () => {
    const a = deriveReadingApplicability({
      reading: { toolName: 't', asUserId: 'u', queryPath: '/p', at: '2026-12-03T10:00:00.000Z' },
      claim: { claimedAt: '2026-12-03T09:00:00.000Z' },
      destination: 'local',
    });
    expect(Object.keys(a).sort()).toEqual(['purpose', 'target', 'window']);
    expect(Object.keys(a.target).sort()).toEqual([
      'askedPath',
      'destination',
      'subjectUserId',
      'toolName',
    ]);
    expect(Object.keys(a.window).sort()).toEqual(['attemptStartedAt', 'observedAt']);
  });
});

describe('保证与闸同源 — 陈述不得与 notExecutedReleasesHold 漂开', () => {
  const conclusions = ['not_executed', 'executed', 'unknown'] as const;
  const bases = ['receipt', 'current_state', null] as const;
  const dedups: (ReturnType<typeof dedup> | null)[] = [
    null,
    dedup('yes', 'guarantee'),
    dedup('no', 'declared-no'),
    dedup('unknown', 'undeclared'),
    dedup('unknown', 'window-missing'),
    dedup('unknown', 'target-mismatch'),
    dedup('unknown', 'window-expired'),
  ];

  it('每一种 结论×种类×声明 组合上，release 判决 = 闸的决定', () => {
    for (const conclusion of conclusions) {
      for (const basis of bases) {
        for (const d of dedups) {
          const w = deriveReadingWarrant({ conclusion, basis, dedup: d });
          const gate =
            conclusion === 'not_executed'
              ? notExecutedReleasesHold(basis, d?.effective ?? 'unknown')
              : false;
          // settle 与 release 相互排斥：任何组合下都不会同时为真。
          expect(w.uses.settle.supported && w.uses.release.supported).toBe(false);
          if (conclusion === 'not_executed') {
            expect(w.uses.release.supported).toBe(gate);
            // 本账本里释放即开键：retry 永远跟随 release。
            expect(w.uses.retry.supported).toBe(gate);
          } else {
            expect(w.uses.release.supported).toBe(false);
            expect(w.uses.retry.supported).toBe(false);
          }
        }
      }
    }
  });
});
