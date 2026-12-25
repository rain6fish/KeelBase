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
 * 每个用例造一个一次性包，脚本只做已知会失败的几件事，然后用真实的 `runSteps`（含真实 `npm`）去跑。
 *
 * 运行：node --test scripts/check-all.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSteps, summarize, exitCodeFor, describeExit, isMissingOrAborted } from './check-all-core.mjs';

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
  const failures = runSteps({
    steps: names.map((name) => ({ label: name, script: name, cwd: dir, dir: '.' })),
    write: (s) => out.push(s),
  });
  return { failures, text: out.join('') };
}

const dir = makePackage({
  ok: 'node -e "process.exit(0)"',
  bad: 'node -e "process.exit(7)"',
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
