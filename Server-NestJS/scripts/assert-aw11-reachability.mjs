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
 * Expected, for `--since 7d --limit 200` over a freshly seeded database:
 *   checked 66
 *   claim         14  no_write_claim_id
 *   effect        16  claim_unreachable, effect_missing
 *   confirmation  16  claim_unreachable, confirmation_missing
 *   notApplicable effect 3, confirmation 3
 *
 * AW-11 判据 #6 —— 断言播种夹具的图级读数。夹具结局固定，这里把数字钉住：走查若悄悄少报一种
 * row type（或开始猜边），这里会红，而不是数字悄悄变了、故事照讲。
 */

import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node scripts/assert-aw11-reachability.mjs <reading.json>');
  process.exit(1);
}

// `--json` prints one line, but a local `.env` loader can print a banner first; take the last
// line that parses as JSON rather than trusting the whole file.
// `--json` 只打一行，但本地 `.env` 加载器可能先打横幅；取最后一条能解析成 JSON 的行。
const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
let reading = null;
for (let i = lines.length - 1; i >= 0 && reading === null; i--) {
  try {
    reading = JSON.parse(lines[i]);
  } catch {
    // keep looking upward
  }
}
if (!reading || typeof reading !== 'object') {
  console.error(`✗ no JSON object found in ${path}`);
  process.exit(1);
}

const fail = (msg) => {
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

if (reading.coverage?.checked !== 66) {
  fail(`expected 66 checked rows, got ${reading.coverage?.checked}`);
}
if (reading.coverage?.truncated !== false) {
  fail('the reading was truncated — raise --limit');
}

const expectedUnreachable = [
  { rowType: 'claim', count: 14, reasons: ['no_write_claim_id'] },
  { rowType: 'effect', count: 16, reasons: ['claim_unreachable', 'effect_missing'] },
  { rowType: 'confirmation', count: 16, reasons: ['claim_unreachable', 'confirmation_missing'] },
];
if (!same(reading.unreachable, expectedUnreachable)) {
  fail(
    `unreachable mismatch:\n  expected ${JSON.stringify(expectedUnreachable)}\n  got      ${JSON.stringify(reading.unreachable)}`,
  );
}

const expectedNotApplicable = [
  { rowType: 'effect', count: 3 },
  { rowType: 'confirmation', count: 3 },
];
if (!same(reading.notApplicable, expectedNotApplicable)) {
  fail(
    `notApplicable mismatch:\n  expected ${JSON.stringify(expectedNotApplicable)}\n  got      ${JSON.stringify(reading.notApplicable)}`,
  );
}

console.log('✓ AW-11 reachability: 66 rows, gaps 14 claim / 16 effect / 16 confirmation as seeded');
