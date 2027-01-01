// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-gates-wired.mjs. Before the 2026-12-30 tightening, a gate counted as
// wired when its script path appeared on any non-comment line — `name:`, `with:`, an `echo` — and the rule
// iterated nothing without complaint when no `check:*` script existed. These cases drive both directions:
// a mention must be red, an actual `run:` line (inline, block scalar, or by npm-script name) must be green,
// and a run that judged no gate at all must be red.
//
// scripts/check-gates-wired.mjs 的回归测试。2026-12-30 收紧之前，脚本路径出现在任意非注释行
// （`name:`、`with:`、`echo`）就算接线；没有任何 `check:*` 脚本时，规则零迭代也不出声。下列用例两个
// 方向都覆盖：提到必须红，真的 `run:` 行（行内 / 块标量 / 按 npm 脚本名）必须绿，「一个门禁都没判」必须红。
//
// usage: node --test scripts/check-gates-wired.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-gates-wired.mjs');

function tree({ scripts, workflow = 'name: ci\n', releaseGate = null }) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-gates-wired-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '0.0.0', scripts }));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, 'scripts', 'check-foo.mjs'), '// fixture\n');
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  writeFileSync(join(dir, '.github/workflows/ci.yml'), workflow);
  if (releaseGate !== null) {
    writeFileSync(join(dir, 'scripts/release-gate.sh'), releaseGate);
  }
  return dir;
}

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

const GATE = { 'check:foo': 'node scripts/check-foo.mjs' };

test('a path that is only mentioned (name:) is not wiring — red', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - name: runs node scripts/check-foo.mjs\n        run: echo done\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /check:foo/);
    assert.match(r.out, /可执行调用/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A path printed by a `run:` line is still a mention, not a call. This was the hole left by the 2026-12-30
// tightening: the rule recognised `name:` and `with:` as mentions but read `- run: echo "…scripts/check-foo.mjs"`
// as wiring, because it only asked whether the path appeared on the line. A throwaway tree with that one step
// passed the gate (2027-01-01). The second case keeps the fix from over-reaching: a real call further along the
// same line must still count.
//
// 被 `run:` 行**打印**出来的路径仍是提到、不是调用。这是 2026-12-30 收紧后留下的洞：判据已认得 `name:` 与
// `with:` 是提到，却把 `- run: echo "…scripts/check-foo.mjs"` 读成接线 —— 它只问路径在不在这一行上。只写这
// 一步的一次性树当时通过了本闸（2027-01-01）。第二条用例防止改过头：同一行后面真有调用时必须仍算数。
test('a path printed by an echo on a run: line is not wiring — red', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - run: echo "we do not run scripts/check-foo.mjs here"\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /check:foo/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an echo followed by a real call on the same run: line is still wiring — green', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - run: echo starting && node scripts/check-foo.mjs\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an inline run: line is wiring — green', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - run: node scripts/check-foo.mjs\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a run: | block scalar body is wiring — green', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - run: |\n          echo before\n          node scripts/check-foo.mjs\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an npm-script name invoked from a run: line is wiring — green', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'jobs:\n  a:\n    steps:\n      - run: npm run check:foo\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a commented-out run: line in the shell runner is not wiring — red', () => {
  const dir = tree({
    scripts: GATE,
    workflow: 'name: empty\n',
    releaseGate: '#!/usr/bin/env bash\n# node scripts/check-foo.mjs\n',
  });
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a tree with no check:* script judges nothing — red', () => {
  const dir = tree({ scripts: { build: 'node scripts/check-foo.mjs' } });
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /没有可查的对象/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a tree with no reader to read is red, not a vacuous pass', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-gates-wired-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '0.0.0', scripts: GATE }));
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'check-foo.mjs'), '// fixture\n');
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /没有 workflow \/ release-gate/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes — every gate is invoked, not merely mentioned', () => {
  const r = run(join(dirname(fileURLToPath(import.meta.url)), '..'));
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /\d+ 道 check:\* 门禁都有东西在跑/);
});
