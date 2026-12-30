#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * A failing step must be attributable: the row names the step, the command and the child's **own** status,
 * and the whole run still exits 1 — never the child's code, never 127.
 *
 * Why this test exists (2026-12-25, BL-105): the 12-15 nightly log ends at `▶ check:contract-release-gate
 * EXIT=127` with no verdict line. `127` reads as "command not found", so the first two attributions blamed
 * a missing command or an operator stop. Neither can be right for a process that had already run ten
 * steps: `check:all` never exits 127, and a crashing child arrives as its raw NTSTATUS (3221226505, which
 * Git Bash renders as 127). What was missing from the log was the child's true status and the command — so
 * that is what these cases pin.
 *
 * A second contract lives here (2026-12-30): a step that judged nothing exits **4**, and the runner counts
 * it as not covered — apart from the failures, out of the exit code, but named in the summary. Exit 3 is
 * another gate's "unexpected failure" and must stay red, so the split is tested in both directions.
 *
 * Each case builds a throwaway package whose only scripts are ones that fail in a known way and drives the
 * real `runSteps` against it, real `npm` included.
 *
 * Run: node --test scripts/check-all.test.mjs
 *
 * 失败的步骤必须可归因：那一行要点名步骤、命令与子进程**自己**的状态，而整条运行仍退出 1 —— 不是子进程
 * 的码，也绝不是 127。
 *
 * 为什么有这条测试（2026-12-25，BL-105）：12-15 夜跑日志停在 `▶ check:contract-release-gate EXIT=127`，
 * 没有判定行。`127` 读作「命令找不到」，于是前两次归因分别怪到「命令缺失」与「操作者中止」头上。对一条
 * 已经跑过十步的进程，两个都不成立：`check:all` 从不以 127 退出，而崩溃的子进程是以原始 NTSTATUS
 * （3221226505，Git Bash 把它显示成 127）到达的。日志缺的正是子进程的真实状态与命令 —— 也就是这些用例
 * 钉住的东西。
 *
 * 这里还有第二份契约（2026-12-30）：什么都没判的步骤退 **4**，执行器把它记作未覆盖 —— 与失败分开、不进
 * 退出码，但要在汇总里点名。3 是另一道门的「意外失败」，必须仍然是红，所以这个分组两个方向都要测。
 *
 * 每个用例造一个一次性包，脚本只做已知会失败的几件事，然后用真实的 `runSteps`（含真实 `npm`）去跑。
 *
 * 运行：node --test scripts/check-all.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSteps, summarize, exitCodeFor, describeExit, isMissingOrAborted } from './check-all-core.mjs';

const COMMIT_ORDER = fileURLToPath(new URL('./check-commit-order.mjs', import.meta.url));

function makePackage(scripts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-all-test-'));
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'check-all-probe', version: '1.0.0', private: true, scripts }),
  );
  return dir;
}

function run(names, dir) {
  const out = [];
  const { failures, notCovered } = runSteps({
    steps: names.map((name) => ({ label: name, script: name, cwd: dir, dir: '.' })),
    write: (s) => out.push(s),
  });
  return { failures, notCovered, text: out.join('') };
}

const dir = makePackage({
  ok: 'node -e "process.exit(0)"',
  bad: 'node -e "process.exit(7)"',
  // 3 is another gate's "unexpected failure": it must stay a failure, never be read as "nothing to judge".
  unexpectedFailure: 'node -e "process.exit(3)"',
  // 4 is the not-covered code a gate prints when it had no input.
  judgedNothing: 'node -e "console.log(\'not covered\'); process.exit(4)"',
  code127: 'node -e "process.exit(127)"',
  crash: 'node -e "process.exit(3221226505)"',
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a passing step: ✓, no failure, overall exit 0', () => {
  const { failures, text } = run(['ok'], dir);
  assert.deepEqual(failures, []);
  assert.match(text, /▶ ok\s+✓/);
  assert.equal(exitCodeFor(failures), 0);
  assert.match(summarize({ total: 1, failures, seconds: '0.1' }), /1\/1 全过/);
});

test('a failing step names the step, the command and the child status', () => {
  const { failures, text } = run(['bad'], dir);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].label, 'bad');
  assert.equal(failures[0].command, 'npm run --silent bad');
  assert.equal(failures[0].status, 'exit 7');
  assert.match(text, /npm run --silent bad\s+\(cwd: \.\)/);
  assert.match(text, /\[exit 7\]/);
  // The aggregate is 1 — not 7, and not the child's code folded into the gate's answer.
  assert.equal(exitCodeFor(failures), 1);
});

test('exit 127 from a child is caught and labelled, and the run still exits 1', () => {
  const { failures, text } = run(['code127'], dir);
  assert.equal(failures.length, 1, 'a 127 child must be a recorded failure, not a crash of the runner');
  assert.equal(failures[0].status, 'exit 127');
  assert.match(text, /\[exit 127\]/);
  // The line must say this is not a gate verdict — that is the misreading the nightly log invited.
  assert.match(text, /不是门禁判红/);
  assert.equal(exitCodeFor(failures), 1);
});

test('the summary repeats the command and the true status for every failure', () => {
  const { failures } = run(['bad', 'code127'], dir);
  const text = summarize({ total: 3, failures, seconds: '1.2' });
  assert.match(text, /1\/3 通过，2 未过/);
  assert.match(text, /✗ bad\s+—\s+npm run --silent bad\s+\(cwd: \.\)\s+\[exit 7\]/);
  assert.match(text, /✗ code127\s+—\s+npm run --silent code127\s+\(cwd: \.\)\s+\[exit 127\]/);
});

// A step that judged nothing is not a failure: it must not land in the failure list, the aggregate must
// stay 0, and the summary must say how many were not covered rather than print a bare "all passed".
//
// 什么都没判的步骤不是失败：不得进入失败清单、汇总码保持 0，且汇总必须写出未覆盖的条数，而不是只印一句
// 「全过」。
test('a step that judged nothing is not covered: no failure, exit 0, named in the summary', () => {
  const { failures, notCovered, text } = run(['judgedNothing'], dir);
  assert.deepEqual(failures, []);
  assert.equal(notCovered.length, 1);
  assert.equal(notCovered[0].status, 'exit 4');
  assert.match(text, /not covered/);
  assert.equal(exitCodeFor(failures), 0);
  const summary = summarize({ total: 1, failures, notCovered, seconds: '0.1' });
  assert.match(summary, /1 项未覆盖/);
  assert.match(summary, /○ judgedNothing/);
  assert.doesNotMatch(summary, /全过/);
});

// The other direction is the one that matters most: 3 is "unexpected failure" in the dependency scan, so
// it must keep reading as red and never be swept up as "nothing to judge".
//
// 另一个方向最要紧：3 是依赖扫描里的「意外失败」，必须照旧读成红，绝不能被当成「没有可判的东西」收走。
test('exit 3 stays a failure, never not covered', () => {
  const { failures, notCovered } = run(['unexpectedFailure'], dir);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].status, 'exit 3');
  assert.deepEqual(notCovered, []);
  assert.equal(exitCodeFor(failures), 1);
});

test('a failure and a not-covered step are counted apart in one summary', () => {
  const { failures, notCovered } = run(['bad', 'judgedNothing'], dir);
  const text = summarize({ total: 3, failures, notCovered, seconds: '0.1' });
  assert.match(text, /1\/3 通过，1 未过，1 项未覆盖/);
  assert.match(text, /✗ bad\b/);
  assert.match(text, /○ judgedNothing/);
  assert.equal(exitCodeFor(failures), 1);
});

// End to end with the real checker: an empty range (`origin/main..HEAD` right after a push) used to
// redden check:all; it must now come back as not covered, with the summary saying so.
//
// 用真检查器端到端跑：空区间（推完之后的 `origin/main..HEAD`）此前会让 check:all 变红；现在必须作为
// 未覆盖回来，且汇总要说出这件事。
test('an empty commit range reaches check:all as not covered, not as a red', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'check-all-empty-range-'));
  try {
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', '.'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 't@t'], { cwd: repo });
    const script = `node "${COMMIT_ORDER.replace(/\\/g, '/')}" --base HEAD`;
    fs.writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'empty-range-probe', version: '1.0.0', private: true, scripts: { 'commit-order': script } }),
    );
    execFileSync('git', [
      'commit', '-q', '--allow-empty', '-m',
      'chore: seed — 种子\n\nEnglish prose, one paragraph.\n\n中文段落，独立成块。',
    ], { cwd: repo });
    const out = [];
    const { failures, notCovered } = runSteps({
      steps: [{ label: 'check:commit-order', script: 'commit-order', cwd: repo, dir: '.' }],
      write: (s) => out.push(s),
    });
    assert.deepEqual(failures, [], out.join(''));
    assert.equal(notCovered.length, 1, out.join(''));
    assert.equal(notCovered[0].status, 'exit 4');
    const summary = summarize({ total: 1, failures, notCovered, seconds: '0.1' });
    assert.match(summary, /1 项未覆盖/);
    assert.equal(exitCodeFor(failures), 0);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('a Windows NTSTATUS is printed raw with its hex form, so Git Bash cannot collapse it to 127', { skip: process.platform !== 'win32' }, () => {
  const { failures } = run(['crash'], dir);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].status, 'exit 3221226505 = 0xC0000409');
});

test('describeExit / isMissingOrAborted: the readings the log relies on', () => {
  assert.equal(describeExit({ status: 1 }), 'exit 1');
  assert.equal(describeExit({ status: 3221226505 }), 'exit 3221226505 = 0xC0000409');
  assert.equal(describeExit({ signal: 'SIGTERM' }), 'signal SIGTERM');
  assert.equal(describeExit({ code: 'ENOENT' }), 'code ENOENT');
  assert.equal(describeExit({}), 'no exit status');
  assert.equal(isMissingOrAborted({ status: 1 }), false);
  assert.equal(isMissingOrAborted({ status: 127 }), true);
  assert.equal(isMissingOrAborted({ code: 'ENOENT' }), true);
  assert.equal(isMissingOrAborted({ status: 3221226505 }), true);
});
