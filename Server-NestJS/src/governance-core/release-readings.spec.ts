// SPDX-License-Identifier: Apache-2.0

import { parseReleaseReadings, releaseReadingBucket } from './release-readings';

/**
 * The off-chain `releaseLookups` column is the single source for a release's reading kind. These
 * cases pin the parser the six-answer export and the evidence packages share: the newest kind is
 * judged by the export's existing rule, an unrecognised word is never echoed, and a malformed column
 * is «unreadable» rather than «no readings».
 *
 * 链外 `releaseLookups` 列是释放读数种类的唯一来源。这些用例钉住六问导出与证据包共用的解析器：
 * 最新种类沿用导出既有规则，认不出的词绝不回显，畸形列读作「读不出」而不是「没有读数」。
 */
describe('parseReleaseReadings', () => {
  const column = (items: unknown[], extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ count: 2, askable: true, items, ...extra });

  it('returns the newest kind and the structured readings, newest first', () => {
    const parsed = parseReleaseReadings(
      column([
        { id: 12, at: '2026-11-01T10:00:00.000Z', conclusion: 'not_executed', reason: null, basis: 'receipt', lookedUpBy: 'admin' },
        { id: 11, at: '2026-11-01T09:00:00.000Z', conclusion: 'not_executed', reason: null, basis: 'current_state', lookedUpBy: 'admin' },
      ]),
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.count).toBe(2);
    expect(parsed!.askable).toBe(true);
    expect(parsed!.askUnrecorded).toBe(false);
    expect(parsed!.latest).toBe('receipt');
    expect(parsed!.readings.map((r) => [r.id, r.basis])).toEqual([
      [12, 'receipt'],
      [11, 'current_state'],
    ]);
  });

  it('does not echo a kind this vocabulary does not know', () => {
    const parsed = parseReleaseReadings(
      column([{ id: 1, at: '2026-11-01T10:00:00.000Z', conclusion: 'not_executed', basis: 'event_log', lookedUpBy: 'admin' }]),
    );
    expect(parsed!.latest).toBe('unknown');
    expect(parsed!.readings[0].basis).toBe('unknown');
    expect(JSON.stringify(parsed)).not.toContain('event_log');
  });

  it('R-6b: `recorded: false` says this ask left no row', () => {
    const parsed = parseReleaseReadings(
      column([{ id: 1, at: '2026-11-01T10:00:00.000Z', conclusion: 'not_executed', basis: 'receipt', lookedUpBy: 'admin' }], {
        recorded: false,
      }),
    );
    expect(parsed!.askUnrecorded).toBe(true);
  });

  it('no copied items ⇒ latest null, readings empty; the release still has an entry', () => {
    const parsed = parseReleaseReadings(JSON.stringify({ count: 0, askable: true, items: [] }));
    expect(parsed).not.toBeNull();
    expect(parsed!.latest).toBeNull();
    expect(parsed!.readings).toEqual([]);
  });

  it('absent or unreadable ⇒ null (not a release), never a fabricated empty reading', () => {
    expect(parseReleaseReadings(null)).toBeNull();
    expect(parseReleaseReadings(undefined)).toBeNull();
    expect(parseReleaseReadings('')).toBeNull();
    expect(parseReleaseReadings('not-json')).toBeNull();
    expect(parseReleaseReadings('[]')).toBeNull();
  });

  it('the newest raw item decides `latest`, even when malformed items follow the established rule', () => {
    // An object without a kind is `unknown`; a non-object first item is as good as no item (`null`).
    // The structured list skips malformed entries instead of inventing them.
    // 对象但没有种类为 `unknown`；首个条目不是对象则当作没有条目（`null`）。结构化清单跳过畸形条目，
    // 而不是编造它们。
    expect(parseReleaseReadings(column([{ id: 1 }]))!.latest).toBe('unknown');
    expect(parseReleaseReadings(column(['broken', { id: 2, basis: 'receipt' }]))!.latest).toBeNull();
  });

  /**
   * R-15: the decision's frozen warrant and scope are read back as data beside the copied readings —
   * and an unknown word drops the statement rather than being echoed, exactly like the kinds above.
   *
   * R-15：决定冻结的保证与范围随拷贝读数一起按数据读回 —— 认不出的词会丢掉整份陈述，绝不像上面
   * 的种类那样被回显。
   */
  describe('R-15 冻结的 warrant 与 applicability', () => {
    const warrant = (reason: string) => ({
      uses: {
        settle: { use: 'settle', supported: false, reason: 'conclusion-not-executed', dedupState: null },
        release: { use: 'release', supported: true, reason, dedupState: null },
        retry: { use: 'retry', supported: true, reason: 'release-opened-the-key', dedupState: null },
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
      purpose: 'resolve-outcome',
    };

    it('reads both statements and the resolution instant back, verbatim', () => {
      const parsed = parseReleaseReadings(
        column([{ id: 1, at: '2026-12-03T10:00:00.000Z', conclusion: 'not_executed', basis: 'receipt', lookedUpBy: 'admin' }], {
          warrant: warrant('receipt-never-accepted'),
          applicability,
          resolvedAt: '2026-12-03T10:00:01.000Z',
        }),
      );
      expect(parsed!.warrant).toEqual(warrant('receipt-never-accepted'));
      expect(parsed!.applicability).toEqual(applicability);
      expect(parsed!.resolvedAt).toBe('2026-12-03T10:00:01.000Z');
    });

    it('a row written before R-15 has no statements — null, not a re-derivation', () => {
      const parsed = parseReleaseReadings(
        column([{ id: 1, at: '2026-12-03T10:00:00.000Z', conclusion: 'not_executed', basis: 'receipt', lookedUpBy: 'admin' }]),
      );
      expect(parsed!.warrant).toBeNull();
      expect(parsed!.applicability).toBeNull();
      expect(parsed!.resolvedAt).toBeNull();
    });

    it('drops a statement it does not recognise instead of echoing the word', () => {
      const unknownReason = parseReleaseReadings(
        column([], { warrant: warrant('made-up-reason'), applicability, resolvedAt: 'x' }),
      );
      expect(unknownReason!.warrant).toBeNull();
      // The scope is independent of the warrant: a good scope still reads.
      // 范围与保证彼此独立：好的范围照样读得出。
      expect(unknownReason!.applicability).not.toBeNull();

      const unknownPurpose = parseReleaseReadings(
        column([], {
          warrant: warrant('receipt-never-accepted'),
          applicability: { ...applicability, purpose: 'profit-report' },
          resolvedAt: 'x',
        }),
      );
      expect(unknownPurpose!.warrant).not.toBeNull();
      expect(unknownPurpose!.applicability).toBeNull();
      expect(JSON.stringify(unknownPurpose)).not.toContain('profit-report');

      // A destination that is neither a string nor null is not a scope.
      // 既不是字符串也不是 null 的目的地不构成范围。
      expect(
        parseReleaseReadings(
          column([], { applicability: { ...applicability, target: { ...applicability.target, destination: 7 } } }),
        )!.applicability,
      ).toBeNull();
    });
  });
});

/**
 * R-10b: the Action Report buckets. The classifier is the aggregate's only rule, so it gets its own
 * cases: the newest kind decides; R-6b's missing ask is `not_recorded` even when an older copy has a
 * kind; no reading and an unreadable column are in no bucket.
 *
 * R-10b：Action Report 的桶。分类器是聚合唯一的规则，故单独钉住：最新种类说了算；R-6b 的「这一次
 * 询问缺失」记为 `not_recorded`，即使更早的拷贝带有种类；没有读数与读不出的列都不进任何桶。
 */
describe('releaseReadingBucket', () => {
  const column = (items: unknown[], extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ count: 1, askable: true, items, ...extra });

  it('classifies by the newest copied reading kind', () => {
    expect(releaseReadingBucket(parseReleaseReadings(column([{ id: 1, basis: 'receipt' }])))).toBe('receipt');
    expect(
      releaseReadingBucket(parseReleaseReadings(column([{ id: 1, basis: 'current_state' }]))),
    ).toBe('current_state');
  });

  it('a copied reading with no declared kind is not_recorded, never guessed', () => {
    expect(releaseReadingBucket(parseReleaseReadings(column([{ id: 1 }])))).toBe('not_recorded');
    expect(
      releaseReadingBucket(parseReleaseReadings(column([{ id: 1, basis: 'event_log' }]))),
    ).toBe('not_recorded');
  });

  it('R-6b: this ask missing is not_recorded even when older copies carry a kind', () => {
    expect(
      releaseReadingBucket(
        parseReleaseReadings(column([{ id: 1, basis: 'receipt' }], { recorded: false })),
      ),
    ).toBe('not_recorded');
  });

  it('no reading at all, or an unreadable column, enters no bucket', () => {
    expect(
      releaseReadingBucket(parseReleaseReadings(JSON.stringify({ count: 0, askable: true, items: [] }))),
    ).toBeNull();
    expect(releaseReadingBucket(parseReleaseReadings(null))).toBeNull();
    expect(releaseReadingBucket(parseReleaseReadings('not-json'))).toBeNull();
  });
});
