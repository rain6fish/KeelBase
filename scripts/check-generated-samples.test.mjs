// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-generated-samples.mjs: a run that compared zero generated files
// must fail. Before the floor, every spec could be skipped (renamed module directory, all-exempt specs,
// unparseable JSON) and the gate still printed "N 个生成文件与各自 spec 一致 ✓" for whatever was left —
// zero included.
//
// scripts/check-generated-samples.mjs 的回归测试：比对了 0 个生成文件必须失败。加下限之前，所有 spec 都
// 可能被静默跳过（模块目录改名、全在豁免表里、JSON 解析失败），而闸仍对剩下的东西打印「N 个生成文件与
// 各自 spec 一致 ✓」—— 哪怕剩下 0。
//
// usage: node --test scripts/check-generated-samples.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-generated-samples.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

test('a tree with no specs compares nothing and fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-generated-samples-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '0.0.0' }));
    mkdirSync(join(dir, 'specs'));
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /下限/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes, above the floor', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  const m = r.out.match(/(\d+) 个生成文件/);
  assert.ok(m, r.out);
  assert.ok(Number(m[1]) >= 100, `checked=${m[1]} should be above the floor`);
});
