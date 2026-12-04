// SPDX-License-Identifier: Apache-2.0

/**
 * Tests for scripts/delivery-bootstrap.mjs (node:test, zero dependencies).
 *
 * The claims these hold down, each one a place the script could quietly lie:
 *   · `all` does not include `ci` — a CI reading needs a run that already exists at a pushed commit;
 *   · a check no selected step reads is `skip`, never `pass` and never `fail`;
 *   · exit 2 means "nothing failed, something unverified" and is distinct from 0 and 1;
 *   · a pin is a commit id, not a branch;
 *   · `--dry-run` prints the plan without probing the machine, so a test never depends on what this
 *     host happens to have installed.
 *
 * Run: node --test scripts/delivery-bootstrap.test.mjs
 *
 * `scripts/delivery-bootstrap.mjs` 的测试（node:test，零依赖）。
 *
 * 这些用例钉住的主张，每一条都是脚本可能悄悄撒谎的地方：
 *   · `all` 不含 `ci` —— CI 读数需要一次已存在于已推提交上的 run；
 *   · 没有任何选中步骤会读的检查记为 `skip`，既不是 `pass` 也不是 `fail`；
 *   · exit 2 表示「没有不成立、但有东西核验不了」，与 0、1 都不同；
 *   · pin 是提交号，不是分支名；
 *   · `--dry-run` 只打印计划、不探测机器，故测试不依赖本机装了什么。
 *
 * 运行：node --test scripts/delivery-bootstrap.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_STEPS,
  DEFAULT_STEPS,
  exitCodeFor,
  judge,
  parseArgs,
  pinProblem,
  resolveSteps,
} from './delivery-bootstrap.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'delivery-bootstrap.mjs');
const SHA = 'a'.repeat(40);

function cli(...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** A fully passing observation; each case overrides the one field it is about. */
function obs(overrides = {}) {
  return {
    platform: 'linux',
    git: 'git version 2.45.0',
    node: 'v24.22.2',
    npm: '11.14.1',
    bashKind: 'Linux',
    docker: '29.10.1',
    images: Object.fromEntries(['node:22-alpine', 'pgvector/pgvector:pg17', 'redis:7-alpine'].map((i) => [i, true])),
    flutter: 'Flutter 3.47.2',
    jdk25: '/d/Develop/jdk-25',
    maven: 'Apache Maven 3.9.16',
    m2: '~/.m2/repository present (12 top-level group(s))',
    network: true,
    java: 'openjdk version "17.0.13"',
    ...overrides,
  };
}

const verdict = (verdicts, id) => verdicts.find((v) => v.id === id);

// ── parseArgs / 参数解析 ───────────────────────────────────────────────────

test('parseArgs fills defaults and accepts the required set', () => {
  const r = parseArgs(['--dir', '/tmp/d', '--keelbase-sha', SHA, '--java-sha', SHA, '--vuepro-sha', SHA]);
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.opts.dir, '/tmp/d');
  assert.equal(r.opts.steps, DEFAULT_STEPS.join(','));
  assert.equal(r.opts.keelbaseSrc, 'https://github.com/rain6fish/KeelBase.git');
  assert.equal(r.opts.checkOnly, false);
});

test('--dir is required', () => {
  const r = parseArgs(['--keelbase-sha', SHA, '--java-sha', SHA, '--vuepro-sha', SHA]);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /--dir is required/);
});

test('every pin is required when the bootstrap is going to clone', () => {
  const r = parseArgs(['--dir', '/tmp/d']);
  assert.equal(r.ok, false);
  const text = r.errors.join('\n');
  assert.match(text, /--keelbase-sha is required/);
  assert.match(text, /--java-sha is required/);
  assert.match(text, /--vuepro-sha is required/);
});

test('--check-only does not require pins (the checkouts may not exist yet)', () => {
  const r = parseArgs(['--dir', '/tmp/d', '--check-only']);
  assert.equal(r.ok, true, r.errors.join('; '));
});

test('a typo is an error that suggests the real flag', () => {
  const r = parseArgs(['--dir', '/tmp/d', '--step', 'checks']);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /unknown argument: --step.*did you mean/);
});

test('a value flag without a value is an error', () => {
  const r = parseArgs(['--dir']);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /--dir needs a value/);
});

test('--help is accepted without the required flags', () => {
  const r = parseArgs(['--help']);
  assert.equal(r.ok, true);
  assert.equal(r.opts.help, true);
});

// ── resolveSteps / 步骤解析 ────────────────────────────────────────────────

test('the default step set is the four non-CI steps', () => {
  assert.deepEqual(ALL_STEPS, ['checks', 'e2e', 'rehearsal', 'audit']);
});

test('all means the four non-CI steps — ci is never implied', () => {
  const r = resolveSteps('all');
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps, ['checks', 'e2e', 'rehearsal', 'audit']);
  assert.ok(!r.steps.includes('ci'), 'a CI reading needs a run at a pushed commit; it must be named');
});

test('ci can be added explicitly, and the order is canonical', () => {
  assert.deepEqual(resolveSteps('audit,ci,checks').steps, ['ci', 'checks', 'audit']);
  assert.deepEqual(resolveSteps('all,ci').steps, ['ci', 'checks', 'e2e', 'rehearsal', 'audit']);
});

test('an unknown step is a usage error', () => {
  const r = resolveSteps('checks,bogus');
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown step: bogus/);
});

test('an empty selection is a usage error, not a silent empty run', () => {
  const r = resolveSteps(' , ');
  assert.equal(r.ok, false);
  assert.match(r.error, /selected no step/);
});

// ── pins / 钉 ──────────────────────────────────────────────────────────────

test('a pin must be a commit id, not a branch or tag', () => {
  assert.equal(pinProblem(SHA), null);
  assert.equal(pinProblem('b1973879'), null);
  assert.match(pinProblem('main'), /not a commit id/);
  assert.match(pinProblem('v1.24.0'), /not a commit id/);
});

// ── judge / 环境判定 ───────────────────────────────────────────────────────

test('with only checks selected, docker/flutter/jdk25 are skipped rather than red', () => {
  const v = judge(obs({ docker: null, flutter: null, jdk25: null, maven: null }), ['checks']);
  assert.equal(verdict(v, 'docker').state, 'skip');
  assert.equal(verdict(v, 'flutter').state, 'skip');
  assert.equal(verdict(v, 'jdk25').state, 'skip');
  assert.equal(verdict(v, 'node').state, 'pass');
  assert.equal(exitCodeFor(v), 0, 'a missing thing no selected step reads must not fail the run');
});

test('with rehearsal and audit selected, docker and flutter and jdk25 are read', () => {
  const v = judge(obs({ docker: null, flutter: null, jdk25: null }), ['rehearsal', 'audit']);
  assert.equal(verdict(v, 'docker').state, 'fail');
  assert.equal(verdict(v, 'flutter').state, 'fail');
  assert.equal(verdict(v, 'jdk25').state, 'fail');
  assert.match(verdict(v, 'jdk25').fix, /KEELBASE_JDK25|jdk25\.sh/, 'the fix must be runnable');
  assert.equal(exitCodeFor(v), 1);
});

test('node below 22 is a failure that names the engine floor', () => {
  const v = judge(obs({ node: 'v20.11.0' }), ['checks']);
  assert.equal(verdict(v, 'node').state, 'fail');
  assert.match(verdict(v, 'node').fix, />= 22|22/);
  assert.equal(exitCodeFor(v), 1);
});

test('a missing docker image is a warning with the exact pull command', () => {
  const v = judge(obs({ images: { 'node:22-alpine': false, 'pgvector/pgvector:pg17': true, 'redis:7-alpine': true } }), ['rehearsal']);
  const img = verdict(v, 'docker-images');
  assert.equal(img.state, 'warn');
  assert.match(img.fix, /docker pull node:22-alpine/);
  assert.equal(exitCodeFor(v), 2, 'a pullable image is unverified, not red');
});

test('images named by a step that is not selected are not demanded', () => {
  const v = judge(obs({ images: { 'pgvector/pgvector:pg17': false, 'redis:7-alpine': false } }), ['checks']);
  assert.equal(verdict(v, 'docker-images').state, 'skip');
});

test('a cold ~/.m2 warns, because a cold build still works', () => {
  const v = judge(obs({ m2: null }), ['audit']);
  assert.equal(verdict(v, 'm2').state, 'warn');
  assert.equal(exitCodeFor(v), 2);
});

test('offline is a warning, matching the baseline’s UNVERIFIED e2e', () => {
  const v = judge(obs({ network: false }), ['checks', 'e2e']);
  assert.equal(verdict(v, 'network').state, 'warn');
  assert.equal(exitCodeFor(v), 2);
});

test('on Windows a bash that is the WSL forwarder is a failure, not a pass', () => {
  const bad = judge(obs({ platform: 'win32', bashKind: 'Linux' }), ['checks']);
  assert.equal(verdict(bad, 'git-bash').state, 'fail');
  const good = judge(obs({ platform: 'win32', bashKind: 'MINGW64_NT-10.0' }), ['checks']);
  assert.equal(verdict(good, 'git-bash').state, 'pass');
});

test('the host JDK is reported but never counted', () => {
  const v = judge(obs({ java: null }), ['audit']);
  assert.equal(verdict(v, 'java17').state, 'info');
  assert.equal(exitCodeFor(v), 0, 'an info line is not a verdict');
});

test('the host JDK check is skipped when audit is not selected', () => {
  const v = judge(obs(), ['checks']);
  assert.equal(verdict(v, 'java17').state, 'skip');
});

// ── exit codes / 退出码 ────────────────────────────────────────────────────

test('exit codes: fail beats warn beats pass; info and skip never count', () => {
  assert.equal(exitCodeFor([{ state: 'pass' }, { state: 'skip' }, { state: 'info' }]), 0);
  assert.equal(exitCodeFor([{ state: 'pass' }, { state: 'warn' }]), 2);
  assert.equal(exitCodeFor([{ state: 'warn' }, { state: 'fail' }]), 1);
});

// ── CLI / 命令行 ───────────────────────────────────────────────────────────

test('--help explains both starting points and exits 0', () => {
  const r = cli('--help');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /From an empty machine/);
  assert.match(r.stdout, /From prepared checkouts/);
  assert.match(r.stdout, /--check-only/);
});

test('no arguments is a usage error (64), with the required flag named', () => {
  const r = cli();
  assert.equal(r.status, 64);
  assert.match(r.stderr, /--dir is required/);
});

test('--dry-run prints the plan without probing the machine', () => {
  const r = cli('--dry-run', '--dir', '/tmp/does-not-exist', '--keelbase-sha', SHA, '--java-sha', SHA, '--vuepro-sha', SHA);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /steps: checks,e2e,rehearsal,audit/);
  assert.match(r.stdout, /mode: clone → prereqs → delivery-baseline\.sh/);
  assert.doesNotMatch(r.stdout, /environment \/ 环境/, 'dry-run must not run the probes');
});

test('--dry-run with --check-only says so', () => {
  const r = cli('--dry-run', '--dir', '/tmp/does-not-exist', '--check-only');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /mode: check-only/);
});
