// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-readme-parity.mjs: two READMEs with zero relative links made both
// loops iterate zero times and print "两版各 0 条相对链接、集合一致、且全部解析 ✓". The floor turns that
// into a red, and a fixture above the floor proves the check itself still resolves links.
//
// scripts/check-readme-parity.mjs 的回归测试：两版 README 都是 0 条相对链接时，两个循环都空转，却打印
// 「两版各 0 条相对链接、集合一致、且全部解析 ✓」。下限把那读成红；另一棵高于下限的树证明链接校验本身
// 仍然有效。
//
// usage: node --test scripts/check-readme-parity.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-readme-parity.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function makeTree(enText, zhText, linkFiles = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-readme-parity-'));
  writeFileSync(join(dir, 'README.md'), enText);
  writeFileSync(join(dir, 'README.zh-CN.md'), zhText);
  for (const rel of linkFiles) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), '# doc\n');
  }
  return dir;
}

const LINKS = Array.from({ length: 12 }, (_, i) => `docs/d${i}.md`);
const readme = (links) => `# fixture\n\n${links.map((l) => `- [doc](${l})`).join('\n')}\n`;

test('zero relative links in both READMEs fails instead of passing vacuously', () => {
  const dir = makeTree('# A\n\ntext only\n', '# 甲\n\n只有文字\n');
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /下限|floor/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mirror above the floor still passes', () => {
  const dir = makeTree(readme(LINKS), readme(LINKS), LINKS);
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /条相对链接/);
});
