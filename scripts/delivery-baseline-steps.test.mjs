// SPDX-License-Identifier: Apache-2.0

/**
 * Tests for the step selection of scripts/delivery-baseline.sh (node:test, zero dependencies).
 *
 * The bug these tests hold down: the usage line said "(default: all)" while `wants()` matched exact
 * comma-list members, so `--steps all` matched no step, the run took only the two meta readings and
 * exited 0 — a green that measured nothing. Each case runs the real script through `--dry-run`, which
 * resolves the selection and exits before any reading is taken.
 *
 * Run: node --test scripts/delivery-baseline-steps.test.mjs
 *
 * `scripts/delivery-baseline.sh` 步骤选择的测试（node:test，零依赖）。
 *
 * 这些用例钉住的缺陷：用法行写着「(default: all)」，而 `wants()` 只匹配逗号列表里的精确成员，于是
 * `--steps all` 匹配不到任何一步，整次运行只取两条元读数就 exit 0 —— 测不到任何东西的绿。每个用例
 * 都通过 `--dry-run` 跑**真脚本**：它解析出选择、在取任何读数之前退出。
 *
 * 运行：node --test scripts/delivery-baseline-steps.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'delivery-baseline.sh');
const DEFAULT_STEPS = 'ci,checks,e2e,rehearsal,audit';
const BASH = process.env.BASH || 'bash';

function run(...args) {
  const r = spawnSync(BASH, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

function selected(out) {
  const m = out.stdout.match(/^steps: (.+)$/m);
  return m ? m[1] : null;
}

test('--steps all selects every one of the five steps', () => {
  const r = run('--dry-run', '--steps', 'all');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(selected(r), DEFAULT_STEPS);
});

test('no --steps still selects every one of the five steps', () => {
  const r = run('--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(selected(r), DEFAULT_STEPS);
});

test('a narrow list selects only the steps it names', () => {
  const r = run('--dry-run', '--steps', 'e2e,audit');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(selected(r), 'e2e,audit');
});

test('an unknown step is a usage error, not a silent empty run', () => {
  const r = run('--dry-run', '--steps', 'ci,bogus');
  assert.equal(r.status, 64);
  assert.match(r.stderr, /unknown step: bogus/);
  assert.equal(selected(r), null, 'nothing may be selected when a step name is wrong');
});

test('an empty selection is a usage error, not a silent empty run', () => {
  const r = run('--dry-run', '--steps', '');
  assert.equal(r.status, 64);
  assert.match(r.stderr, /selected no step/);
  assert.equal(selected(r), null);
});
