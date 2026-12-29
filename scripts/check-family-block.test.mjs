// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-family-block.mjs: a tree with no README has nothing to stamp and
// must not print "0 个 README、0 个标记区，戳全部相符 ✓". That is the trimmed-checkout shape — the very
// shape that loses the section it was supposed to keep aligned.
//
// scripts/check-family-block.mjs 的回归测试：一个 README 都没有的树没有可校验的戳，不许打印「0 个 README、
// 0 个标记区，戳全部相符 ✓」。这正是一份裁剪过的检出 —— 也正是最该保住这段对齐的那棵树。
//
// usage: node --test scripts/check-family-block.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-family-block.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const stampedReadme = (body) =>
  `# fixture\n\n<!-- BEGIN keelbase-family:en sha256:${createHash('sha256').update(body, 'utf8').digest('hex')} -->\n` +
  `${body}\n<!-- END keelbase-family:en -->\n`;

test('a tree with no README fails instead of reporting 0 of 0 as a pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-family-block-'));
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /什么都没|0 个 README|no README/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a stamped README still passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-family-block-'));
  try {
    writeFileSync(join(dir, 'README.md'), stampedReadme('Architecture diagram.'));
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /个 README/);
});
