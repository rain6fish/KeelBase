// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-business-specs.mjs: "there is nothing to check here" must be
// reported as not covered, not printed as a pass. A checkout without `.keelbase/business-spec/` (or with
// an empty one) used to print "跳过" and exit 0, which `check:all` drew as a green row — a gate that
// judged nothing and looked clean.
//
// scripts/check-business-specs.mjs 的回归测试：「这里没有可检查的东西」必须报成未覆盖，不能打印成通过。
// 没有 `.keelbase/business-spec/`（或目录是空的）的检出此前打印「跳过」并 exit 0，`check:all` 就把它画成
// 一行绿 —— 什么都没判却看着干净。
//
// usage: node --test scripts/check-business-specs.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-business-specs.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(cwd) {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a missing business-spec directory is not covered, not a pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-business-specs-'));
  try {
    const r = run(dir);
    assert.equal(r.status, 4, r.out);
    assert.match(r.out, /not covered|未覆盖/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty business-spec directory is not covered, not a pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-business-specs-'));
  try {
    mkdirSync(join(dir, '.keelbase/business-spec'), { recursive: true });
    const r = run(dir);
    assert.equal(r.status, 4, r.out);
    assert.match(r.out, /not covered|未覆盖/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Business Spec 门禁通过/);
});
