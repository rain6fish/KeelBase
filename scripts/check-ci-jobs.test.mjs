// SPDX-License-Identifier: Apache-2.0

/**
 * CLI contract tests for the CI job enumerator: the shapes it must tell apart (all green, a red job, a
 * run still moving, an empty job list), the exit codes, the usage errors, and `--commit` resolving
 * every run of a push. Every case drives the real command through `--from-json` or through a fake
 * `gh` placed first on `PATH`, so no test touches the network.
 *
 * The job names are `.github/workflows/ci.yml`'s own, fourteen of them, with `pinned-images` and
 * `flutter-analyze` at the end: GitHub's page folds after twelve, so those are the rows a table-only
 * reading cannot see.
 *
 * CI 作业枚举器的 CLI 契约测试：它必须分清的形状（全绿、有红、运行未完成、空 job 列表）、退出码、
 * 用法错误，以及 `--commit` 把一次推送的**每个**运行都解析出来。每个用例都通过 `--from-json` 或
 * 放在 `PATH` 最前面的假 `gh` 驱动**真正会跑的那个命令**，因此没有测试碰网络。
 *
 * job 名照抄 `.github/workflows/ci.yml`，取 14 个，最后两个是 `pinned-images` 与 `flutter-analyze`：
 * GitHub 网页在第 12 个之后折起来，它们正是「只看表格」读不到的那两行。
 *
 * usage: node --test scripts/check-ci-jobs.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeRun, exitCodeOf, runsFromList } from './check-ci-jobs.mjs';

const SCRIPT = fileURLToPath(new URL('./check-ci-jobs.mjs', import.meta.url));

const JOB_NAMES = [
  'lint',
  'security-scan',
  'test',
  'migration-consistency',
  'migration-consistency-postgres',
  'workflow-invariants',
  'entity-migrations',
  'build',
  'test-types',
  'core-boundary',
  'navigation-parity',
  'tool-label-parity',
  'pinned-images',
  'flutter-analyze',
];

const jobsWith = (overrides = {}) =>
  JOB_NAMES.map((name) => ({
    name,
    status: 'completed',
    conclusion: 'success',
    ...overrides[name],
  }));

const GREEN = { status: 'completed', conclusion: 'success', jobs: jobsWith() };

const RED = {
  status: 'completed',
  conclusion: 'failure',
  jobs: jobsWith({
    lint: { conclusion: 'failure' },
    'flutter-analyze': { conclusion: 'failure' },
  }),
};

const INCOMPLETE = {
  status: 'in_progress',
  conclusion: null,
  jobs: jobsWith({
    lint: { status: 'in_progress', conclusion: null },
    test: { status: 'queued', conclusion: null },
    'flutter-analyze': { status: 'in_progress', conclusion: null },
  }),
};

const EMPTY = { status: 'completed', conclusion: 'success', jobs: [] };

let counter = 0;

// A fixture is a file the CLI would have received from `gh run view --json …`; writing it to a temp
// directory keeps the repository free of test data.
//
// 夹具就是 CLI 本应从 `gh run view --json …` 收到的文件；写到临时目录，仓库里不留测试数据。
function fixtureFile(payload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-jobs-'));
  const file = path.join(dir, `run-${++counter}.json`);
  fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
  return { dir, file };
}

function run(args, env = process.env) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

function withFixture(payload, check) {
  const { dir, file } = fixtureFile(payload);
  try {
    return check(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A fake `gh` on PATH: `run list --commit` answers from runs.json and `run view` from views.json. The
// Windows shim is a `.cmd` because Node will not execute it without a shell — the same constraint the
// script itself handles. Nothing here can reach the real GitHub.
//
// PATH 上的假 `gh`：`run list --commit` 从 runs.json 回答，`run view` 从 views.json 回答。Windows 上的
// 垫片是 `.cmd`，因为 Node 不开壳就不执行它 —— 与脚本自身处理的约束相同。这里没有任何东西碰得到真
// GitHub。
const FAKE_GH = `import { readFileSync } from 'node:fs'
const dir = new URL('.', import.meta.url)
const read = (name) => JSON.parse(readFileSync(new URL(name, dir), 'utf8'))
const args = process.argv.slice(2)
const fail = (message) => {
  process.stderr.write(message + '\\n')
  process.exit(1)
}
if (args[0] === 'run' && args[1] === 'list') {
  const at = args.indexOf('--commit')
  const commit = at >= 0 ? args[at + 1] : null
  const table = read('runs.json')
  if (!commit || !(commit in table)) fail('fake gh: no runs for ' + commit)
  process.stdout.write(JSON.stringify(table[commit]))
  process.exit(0)
}
if (args[0] === 'run' && args[1] === 'view') {
  const views = read('views.json')
  const payload = views[args[2]]
  if (!payload) fail('fake gh: no run ' + args[2])
  process.stdout.write(JSON.stringify(payload))
  process.exit(0)
}
fail('fake gh: unsupported invocation: ' + args.join(' '))
`;

const RUN_LISTS = {
  // Three green runs: the events this tool exists for — 3 workflows, 3 × 14 jobs, all beyond the fold.
  abcdef0: [
    { databaseId: 7001, workflowName: 'CI' },
    { databaseId: 7002, workflowName: 'CodeQL' },
    { databaseId: 7003, workflowName: 'Contract matrix' },
  ],
  // One red run among two: a commit is red if any of its runs is.
  badc0de: [
    { databaseId: 7001, workflowName: 'CI' },
    { databaseId: 7004, workflowName: 'CodeQL' },
  ],
  // No runs at all: nothing enumerated is never green.
  eeeeeee: [],
};

const RUN_VIEWS = { 7001: GREEN, 7002: GREEN, 7003: GREEN, 7004: RED };

function withFakeGh(check) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-'));
  try {
    fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify(RUN_LISTS), 'utf8');
    fs.writeFileSync(path.join(dir, 'views.json'), JSON.stringify(RUN_VIEWS), 'utf8');
    fs.writeFileSync(path.join(dir, 'fake-gh.mjs'), FAKE_GH, 'utf8');
    const windows = process.platform === 'win32';
    const shim = windows
      ? '@echo off\r\nnode "%~dp0fake-gh.mjs" %*\r\n'
      : '#!/bin/sh\nexec node "$(dirname "$0")/fake-gh.mjs" "$@"\n';
    fs.writeFileSync(path.join(dir, windows ? 'gh.cmd' : 'gh'), shim, windows ? 'utf8' : { mode: 0o755 });

    const basePath = process.env.PATH ?? process.env.Path ?? '';
    const env = { ...process.env, PATH: `${dir}${path.delimiter}${basePath}` };
    return check(env);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('all jobs green exits 0 and prints every job, including the rows below the fold', () =>
  withFixture(GREEN, (file) => {
    const r = run(['--from-json', file]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /GREEN — every job succeeded/);
    assert.match(r.stdout, /jobs=14/);
    assert.match(r.stdout, /pinned-images\s+success/);
    assert.match(r.stdout, /flutter-analyze\s+success/);
    assert.match(r.stdout, /14 succeeded, 0 red, 0 not finished/);
  }));

test('a red job exits 1 and names both failures, the folded rows included', () =>
  withFixture(RED, (file) => {
    const r = run(['--from-json', file]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /RED — red jobs: lint \(failure\), flutter-analyze \(failure\)/);
    assert.match(r.stdout, /FAIL\s+lint/);
    assert.match(r.stdout, /FAIL\s+flutter-analyze/);
  }));

test('a run still moving exits 3, distinct from red', () =>
  withFixture(INCOMPLETE, (file) => {
    const r = run(['--from-json', file]);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /INCOMPLETE — 3 job\(s\) not finished yet/);
  }));

test('an empty job list exits 3 — nothing enumerated is never green', () =>
  withFixture(EMPTY, (file) => {
    const r = run(['--from-json', file]);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /0 job\(s\) reported; refusing to call an empty enumeration green/);
  }));

test('several runs are judged together, and one red run reddens the exit code', () => {
  const green = fixtureFile(GREEN);
  const red = fixtureFile(RED);
  try {
    const r = run(['--from-json', green.file, '--from-json', red.file]);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /1 green, 1 red, 0 incomplete/);
  } finally {
    fs.rmSync(green.dir, { recursive: true, force: true });
    fs.rmSync(red.dir, { recursive: true, force: true });
  }
});

test('--json prints JSON and nothing else', () =>
  withFixture(RED, (file) => {
    const r = run(['--from-json', file, '--json']);
    assert.equal(r.status, 1);
    const report = JSON.parse(r.stdout);
    assert.equal(report.exit, 1);
    assert.equal(report.red, 1);
    assert.deepEqual(report.runs[0].redJobs.map((j) => j.name), ['lint', 'flutter-analyze']);
    assert.equal(report.runs[0].jobs.length, 14);
  }));

test('--commit resolves every run of the commit, not just the first', () =>
  withFakeGh((env) => {
    const r = run(['--commit', 'abcdef0'], env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal((r.stdout.match(/jobs=14/g) ?? []).length, 3, r.stdout);
    assert.match(r.stdout, /run abcdef0:7001 \(CI\)/);
    assert.match(r.stdout, /run abcdef0:7002 \(CodeQL\)/);
    assert.match(r.stdout, /run abcdef0:7003 \(Contract matrix\)/);
    assert.match(r.stdout, /ci jobs \(3 run\(s\)\): 3 green, 0 red, 0 incomplete/);
  }));

test('--commit is red when any of its runs is red', () =>
  withFakeGh((env) => {
    const r = run(['--commit', 'badc0de'], env);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /RED — red jobs: lint \(failure\), flutter-analyze \(failure\)/);
    assert.match(r.stdout, /1 green, 1 red, 0 incomplete/);
  }));

test('--commit with zero runs exits 3 — nothing enumerated is never green', () =>
  withFakeGh((env) => {
    const r = run(['--commit', 'eeeeeee'], env);
    assert.equal(r.status, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /run eeeeeee:no-runs/);
    assert.match(r.stdout, /0 job\(s\) reported/);
    assert.match(r.stdout, /0 green, 0 red, 1 incomplete/);
  }));

test('--json reports every run resolved from --commit', () =>
  withFakeGh((env) => {
    const r = run(['--json', '--commit', 'badc0de'], env);
    assert.equal(r.status, 1);
    const report = JSON.parse(r.stdout);
    assert.equal(report.runs.length, 2);
    assert.deepEqual(report.runs.map((x) => x.label), ['badc0de:7001 (CI)', 'badc0de:7004 (CodeQL)']);
    assert.equal(report.red, 1);
  }));

test('runsFromList takes every listed run and refuses malformed entries', () => {
  const runs = runsFromList(
    [
      { databaseId: 11, workflowName: 'CI' },
      { databaseId: 22, workflowName: 'CodeQL' },
      { databaseId: 33 },
    ],
    'abcdef0',
  );
  assert.deepEqual(runs.map((x) => x.id), ['11', '22', '33']);
  assert.throws(() => runsFromList({ databaseId: 1 }, 'abcdef0'), /did not return an array/);
  assert.throws(() => runsFromList([{ workflowName: 'CI' }], 'abcdef0'), /no numeric databaseId/);
});

test('a red run conclusion with green job rows still counts as red', () => {
  const result = judgeRun({ status: 'completed', conclusion: 'startup_failure', jobs: jobsWith() }, 'x');
  assert.equal(result.verdict, 'red');
  assert.equal(result.redJobs.length, 0);
  assert.equal(result.runRed, true);
  assert.equal(exitCodeOf([result]), 1);
});

test('cancelled and timed_out jobs are red; skipped and neutral are not', () => {
  const result = judgeRun({
    status: 'completed',
    conclusion: 'failure',
    jobs: [
      { name: 'a', status: 'completed', conclusion: 'cancelled' },
      { name: 'b', status: 'completed', conclusion: 'timed_out' },
      { name: 'c', status: 'completed', conclusion: 'skipped' },
      { name: 'd', status: 'completed', conclusion: 'neutral' },
    ],
  }, 'x');
  assert.deepEqual(result.redJobs.map((j) => j.name), ['a', 'b']);
  assert.equal(result.verdict, 'red');
});

test('a completed run with a job still not completed is incomplete, not green', () => {
  const result = judgeRun({
    status: 'completed',
    conclusion: 'success',
    jobs: [
      { name: 'a', status: 'completed', conclusion: 'success' },
      { name: 'b', status: 'in_progress', conclusion: null },
    ],
  }, 'x');
  assert.equal(result.verdict, 'incomplete');
  assert.equal(exitCodeOf([result]), 3);
});

test('a payload without a jobs array is refused', () => {
  assert.throws(() => judgeRun({ status: 'completed', conclusion: 'success' }, 'x'), /no `jobs` array/);
  assert.throws(() => judgeRun([], 'x'), /expected a JSON object/);
});

test('a `gh` call that cannot run exits 2 — nothing was judged', () => {
  const env = { ...process.env, PATH: '' };
  const r = run(['--repo', 'rain6fish/KeelBase', '123'], env);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /gh run view 123[\s\S]*failed:/);
});

test('a non-numeric run id, a malformed --repo, a bad --commit and no arguments are usage errors', () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(['abc']).status, 2);
  assert.equal(run(['--repo', 'not-a-repo', '123']).status, 2);
  assert.equal(run(['--commit']).status, 2);
  assert.equal(run(['--commit', 'zzzzzzz']).status, 2);
  assert.equal(run(['--nope']).status, 2);
  assert.equal(run(['--from-json']).status, 2);
  assert.equal(run(['--from-json', path.join(os.tmpdir(), 'does-not-exist-ci-jobs.json')]).status, 2);
});
