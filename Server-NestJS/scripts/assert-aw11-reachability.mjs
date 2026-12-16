#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * AW-11 criterion #6 — assert the seeded fixture's graph-level reading.
 *
 * `seed-aw11-reachability.ts` writes a fixed fixture with known outcomes; this file turns that
 * fixture into an assertion. It pins the exact gap counts, so a walk that silently stops reporting
 * a row type (or starts guessing an edge) changes a number here instead of quietly changing the
 * story a reader is told.
 *
 * The reading is parsed only from the sentinel line (`AW11_READING {json}`), never from "the last
 * line that happens to parse as JSON": a trailing log line must make this fail loudly instead of
 * being read as the reading. `--self-test` feeds known-bad readings through the same checks, so a
 * later edit that turns the assertion into a no-op fails in CI instead of staying green.
 *
 * Expected, for `--since 7d --limit 200` over a freshly seeded database:
 *   checked 66, matched 66
 *   claim         14  no_write_claim_id
 *   effect        16  claim_unreachable, effect_missing
 *   confirmation  16  claim_unreachable, confirmation_missing
 *   notApplicable effect 3, confirmation 3
 *
 * AW-11 判据 #6 —— 断言播种夹具的图级读数。夹具结局固定，这里把数字钉住：走查若悄悄少报一种
 * row type（或开始猜边），这里会红，而不是数字悄悄变了、故事照讲。
 *
 * 读数只认哨兵行（`AW11_READING {json}`），不再取「最后一条能解析成 JSON 的行」：读数之后多一行
 * 日志必须**响亮地失败**，而不是被当成读数。`--self-test` 把已知错误的读数喂给同一套检查，
 * 于是日后把断言改成恒通过会在 CI 里红，而不是继续绿着。
 */

import { readFileSync } from 'node:fs';

const SENTINEL = 'AW11_READING ';
const EXPECTED_CHECKED = 66;
const EXPECTED_MATCHED = 66;
const EXPECTED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const EXPECTED_UNREACHABLE = [
  { rowType: 'claim', count: 14, reasons: ['no_write_claim_id'] },
  { rowType: 'effect', count: 16, reasons: ['claim_unreachable', 'effect_missing'] },
  { rowType: 'confirmation', count: 16, reasons: ['claim_unreachable', 'confirmation_missing'] },
];

const EXPECTED_NOT_APPLICABLE = [
  { rowType: 'effect', count: 3 },
  { rowType: 'confirmation', count: 3 },
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Return every problem with a reading; an empty array means it is the seeded fixture.
 *
 * 返回这份读数的全部问题；空数组表示它就是播种夹具的读数。
 */
function verifyReading(reading) {
  const problems = [];
  const coverage = reading?.coverage ?? {};

  if (coverage.checked !== EXPECTED_CHECKED) {
    problems.push(`expected ${EXPECTED_CHECKED} checked rows, got ${coverage.checked}`);
  }
  if (coverage.matched !== EXPECTED_MATCHED) {
    problems.push(
      `expected ${EXPECTED_MATCHED} matched rows (the window before the cap), got ${coverage.matched}`,
    );
  }
  if (coverage.truncated !== false) {
    problems.push('the reading was truncated — raise --limit');
  }

  const range = coverage.auditRowIdRange;
  if (range === null || typeof range !== 'object') {
    problems.push(`expected a non-null auditRowIdRange, got ${JSON.stringify(range)}`);
  } else if (!Number.isInteger(range.from) || !Number.isInteger(range.to) || range.from > range.to) {
    problems.push(`auditRowIdRange is not an ordered integer range: ${JSON.stringify(range)}`);
  }

  const since = Date.parse(reading?.window?.since);
  const until = Date.parse(reading?.window?.until);
  if (!Number.isFinite(since) || !Number.isFinite(until)) {
    problems.push(`window is not two ISO timestamps: ${JSON.stringify(reading?.window)}`);
  } else if (until - since !== EXPECTED_WINDOW_MS) {
    problems.push(
      `expected a 7d window (${EXPECTED_WINDOW_MS} ms), got ${until - since} ms — the claim and the walk disagreed`,
    );
  }

  if (!same(reading?.unreachable, EXPECTED_UNREACHABLE)) {
    problems.push(
      `unreachable mismatch:\n  expected ${JSON.stringify(EXPECTED_UNREACHABLE)}\n  got      ${JSON.stringify(reading?.unreachable)}`,
    );
  }
  if (!same(reading?.notApplicable, EXPECTED_NOT_APPLICABLE)) {
    problems.push(
      `notApplicable mismatch:\n  expected ${JSON.stringify(EXPECTED_NOT_APPLICABLE)}\n  got      ${JSON.stringify(reading?.notApplicable)}`,
    );
  }

  return problems;
}

/**
 * Pick the one sentinel line out of the file. Zero or several sentinel lines are a failure: the
 * point is to know which line was meant, not to guess.
 *
 * 从文件里挑出唯一一条哨兵行。零条或多条都算失败：要的是「知道是哪一行」，不是猜。
 */
function parseSentinel(text) {
  const hits = text.split(/\r?\n/).filter((line) => line.startsWith(SENTINEL));
  if (hits.length !== 1) {
    return { error: `expected exactly one "${SENTINEL.trim()}" line, found ${hits.length}` };
  }
  try {
    const reading = JSON.parse(hits[0].slice(SENTINEL.length));
    if (!reading || typeof reading !== 'object') {
      return { error: 'sentinel line does not carry a JSON object' };
    }
    return { reading };
  } catch (err) {
    return { error: `sentinel line is not valid JSON: ${err.message}` };
  }
}

function expectRejected(label, reading) {
  if (verifyReading(reading).length === 0) {
    console.error(`✗ self-test: a reading with ${label} was accepted`);
    process.exit(1);
  }
}

/**
 * Negative self-test: prove the checks can fail. Each mutation is a regression the assertion is
 * meant to catch; if any of them passes, the assertion has stopped being an assertion.
 *
 * 负向自测：证明这些检查**会失败**。每个突变都是断言本该逮住的一种回归；任何一条若被接受，
 * 断言就不再是断言了。
 */
function selfTest() {
  const generatedAt = new Date('2026-01-01T00:00:00.000Z');
  const good = {
    caveat: 'self-test',
    generatedAt: generatedAt.toISOString(),
    window: {
      since: new Date(generatedAt.getTime() - EXPECTED_WINDOW_MS).toISOString(),
      until: generatedAt.toISOString(),
    },
    coverage: {
      checked: EXPECTED_CHECKED,
      matched: EXPECTED_MATCHED,
      limit: 200,
      truncated: false,
      auditRowIdRange: { from: 1, to: EXPECTED_CHECKED },
    },
    unreachable: EXPECTED_UNREACHABLE,
    notApplicable: EXPECTED_NOT_APPLICABLE,
  };

  const problems = verifyReading(good);
  if (problems.length > 0) {
    console.error(`✗ self-test: the canonical reading was rejected:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }

  const mutations = [
    [
      'checked = 65',
      (r) => {
        r.coverage.checked = 65;
      },
    ],
    [
      'matched = 65 (cap drift the walk itself cannot show)',
      (r) => {
        r.coverage.matched = 65;
      },
    ],
    [
      'truncated = true',
      (r) => {
        r.coverage.truncated = true;
      },
    ],
    [
      'auditRowIdRange = null',
      (r) => {
        r.coverage.auditRowIdRange = null;
      },
    ],
    [
      'a window that is not 7d',
      (r) => {
        r.window.until = new Date(Date.parse(r.window.until) + 1000).toISOString();
      },
    ],
    [
      'claim gap 15',
      (r) => {
        r.unreachable[0].count = 15;
      },
    ],
    [
      'a missing notApplicable row type',
      (r) => {
        r.notApplicable = [EXPECTED_NOT_APPLICABLE[0]];
      },
    ],
  ];
  for (const [label, mutate] of mutations) {
    const copy = structuredClone(good);
    mutate(copy);
    expectRejected(label, copy);
  }

  const wrapped = [
    'banner before the reading',
    '{"level":30,"msg":"a log line before the reading"}',
    `${SENTINEL}${JSON.stringify(good)}`,
    '{"level":30,"msg":"a log line after the reading"}',
  ].join('\n');
  if (parseSentinel(wrapped).reading === undefined) {
    console.error('✗ self-test: a sentinel line followed by a JSON log line was not parsed');
    process.exit(1);
  }
  for (const [label, text] of [
    ['a file with no sentinel line', `banner\n${JSON.stringify(good)}\n`],
    ['two sentinel lines', `${SENTINEL}${JSON.stringify(good)}\n${SENTINEL}${JSON.stringify(good)}\n`],
  ]) {
    if (parseSentinel(text).error === undefined) {
      console.error(`✗ self-test: ${label} was accepted`);
      process.exit(1);
    }
  }

  console.log(
    `✓ assert self-test: ${mutations.length} mutations rejected, sentinel parsing pinned`,
  );
}

const arg = process.argv[2];
if (arg === '--self-test') {
  selfTest();
} else if (!arg) {
  console.error('usage: node scripts/assert-aw11-reachability.mjs <reading.json> | --self-test');
  process.exit(1);
} else {
  const parsed = parseSentinel(readFileSync(arg, 'utf8'));
  if (parsed.error) {
    console.error(`✗ ${parsed.error} in ${arg}`);
    process.exit(1);
  }
  const problems = verifyReading(parsed.reading);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    process.exit(1);
  }
  console.log('✓ AW-11 reachability: 66 rows, gaps 14 claim / 16 effect / 16 confirmation as seeded');
}
