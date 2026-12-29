// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-app-model.mjs: a directory it cannot read is a failure, not an
// empty list, and finding zero models is a failure, not a pass. Before this, `listDir()` swallowed the
// error, so a moved `specs/` (or a spec naming convention that stopped matching `.json`) printed
// "✓ 0 份模型过 schema" — the gate judged nothing and said it was clean.
//
// scripts/check-app-model.mjs 的回归测试：读不到的目录是失败而不是空清单，找到 0 份模型也是失败而不是
// 通过。此前 `listDir()` 吞掉异常，于是 `specs/` 被挪走（或 spec 命名口径不再命中 `.json`）仍会打印
// 「✓ 0 份模型过 schema」—— 闸什么都没判，却说自己干净。
//
// usage: node --test scripts/check-app-model.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-app-model.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMAS = ['module-spec.schema.json', 'manifest.schema.json', 'module-provenance.schema.json'];

function run(cwd) {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function makeTree(shape) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-app-model-'));
  mkdirSync(join(dir, 'scripts/generator/schemas'), { recursive: true });
  for (const name of SCHEMAS) {
    copyFileSync(join(REPO, 'scripts/generator/schemas', name), join(dir, 'scripts/generator/schemas', name));
  }
  for (const rel of shape) mkdirSync(join(dir, rel), { recursive: true });
  return dir;
}

test('a missing specs/ is reported, not read as "no specs"', () => {
  const dir = makeTree(['Server-NestJS/src']);
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /specs/);
    assert.match(r.out, /读不到|不存在|unreadable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('zero models is a failure, not a pass', () => {
  const dir = makeTree(['specs', 'Server-NestJS/src']);
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0 份|一份都没|nothing was checked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /份模型过 schema/);
});
