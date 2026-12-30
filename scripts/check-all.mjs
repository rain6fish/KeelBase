#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * Run every repository check in one go and print one summary.
 *
 * The checks are each a CI job of their own — which is right for CI, where you want to see exactly which
 * one broke, and wrong for the moment before a push, where you want "is this tree clean". This is that
 * second thing: it runs each `check:*` script (plus `spec:check` and `conformance`) in sequence and reports
 * a table, so a change that trips one of them is visible locally instead of in CI.
 *
 * A few checks need something this machine may not have (a sibling Java checkout for the vector sync, a
 * headless browser for the mobile preview). Those show as failures too — the summary names the script,
 * so a failure here means "run it yourself and read why", not necessarily "the tree is broken".
 *
 * **What a green run does not mean.** This table is the static half of the verification story: the unit
 * suite, e2e, lint, the Postgres migration consistency check and the adversarial run are not in it, and a
 * green line says nothing about them. Every run ends with a "not covered by this gate" section listing
 * each of those entries with its command and why; the data behind it lives in `scripts/gate-coverage.mjs`,
 * and `scripts/gate-coverage.test.mjs` turns red when a verification script appears without the
 * declaration keeping up (2026-10-31 CTO weekly §13).
 *
 * 一条命令跑完全部仓内门禁、打印一张汇总表。
 *
 * 这些检查在 CI 里各是一个 job —— 对 CI 是对的（要看是哪一个红的），而**推送之前**你想要的其实是
 * 「这棵树干不干净」。本脚本就是后一件事：顺序跑每个 `check:*`（外加 `spec:check` 与 `conformance`）并
 * 汇总成表，于是触到某个门禁的改动在**本地**就看得见，而不是等到 CI。
 *
 * 有几项需要本机未必有的东西（向量同步要同级 Java 检出、移动预览要无头浏览器）——它们同样会显示为失败；
 * 汇总里带着脚本名，所以这里的红意思是「你自己跑一下看原因」，**不必然**是「树坏了」。
 *
 * **全绿不代表什么。** 这张表只是验证故事的**静态那一半**：单元套件、e2e、lint、Postgres 迁移一致性、
 * 对抗实证都不在里面，一行绿对它们**什么也没说**。每次运行都以「本门未覆盖」一节收尾，逐条给出命令与
 * 原因；数据在 `scripts/gate-coverage.mjs`，而 `scripts/gate-coverage.test.mjs` 会在「冒出一个验证脚本、
 * 声明却没跟上」时判红（2026-10-31 CTO 周会 §13）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coveredNames, EXTRA_STEPS, NOT_COVERED, GATE_EXCLUDED } from './gate-coverage.mjs';
import { contractSubmoduleProblem, SUBMODULE_FIX } from './require-contract-submodule.mjs';
import { runSteps, summarize, exitCodeFor } from './check-all-core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// Gates this table deliberately leaves out: tag-only gates (`check:tag-lineage`) and on-demand tools
// that need a network and an authenticated `gh` (`check:ci-jobs`). The set is exported by
// `gate-coverage.mjs` so the filter, the printed "not covered" section and the guard all use one
// definition.
// 本表有意跳过的门禁：只在 tag 推送上有意义的门禁（`check:tag-lineage`），以及需要网络与已认证 `gh`
// 的按名工具（`check:ci-jobs`）。该集合由 `gate-coverage.mjs` 导出，于是本过滤、「未覆盖」打印与守卫
// 用的是同一份定义。
const names = coveredNames(pkg, { exclude: GATE_EXCLUDED });
// One entry per step: `dir` is how the cwd reads in the log, `cwd` is where the child runs.
// 每步一条：`dir` 是该步 cwd 在日志里的写法，`cwd` 是子进程实际所在。
const steps = [
  ...names.map((name) => ({ label: name, script: name, cwd: ROOT, dir: '.' })),
  ...EXTRA_STEPS.map((s) => ({ label: s.label, script: s.npm, cwd: path.join(ROOT, s.cwd), dir: s.cwd })),
];

const started = Date.now();

// The runner identity, once, before anything else: if this log ever stops mid-line, these three facts
// are what say whether `node`/`npm` were even there. `npm_config_user_agent` carries the running npm's
// version and costs no spawn.
//
// 运行环境的自述，一次，放在最前：若这份日志哪天停在半行，这三个事实就是「当时的 node / npm 到底在不在」
// 的答案。`npm_config_user_agent` 自带正在跑的 npm 版本，不必再起一个进程去问。
console.log(
  `\n── runner: node ${process.version} · ${process.platform} ${process.arch} · cwd=${ROOT} · ` +
    `${process.env.npm_config_user_agent ?? '(not started through npm)'} ──\n` +
    '   每步 = 在该目录跑 `npm run --silent <脚本>`。日志若停在半行（步名后什么都没有），说明整条进程在\n' +
    '   那一行所属的步骤里被外部终止 —— 本脚本此后不会再有输出，127 一类读数来自外层 shell，不是门禁。\n' +
    '   Each step runs `npm run --silent <script>` in its cwd. A log that stops mid-line means the whole\n' +
    '   process was killed inside that step; nothing here prints after that, and a 127 from the outer\n' +
    '   shell is not a gate verdict.\n',
);

// The scope is stated on every run: this instrument answers "is the tree clean before a push", not
// "do the tests pass".
// 射程必须每次都说：这台仪器回答的是「推送前这棵树干不干净」，不是「测试过不过」。
console.log(
  '── This runs the static gates only — it excludes unit tests, e2e tests and the Java test suites, ' +
    'which run in their own CI jobs ──\n' +
    '   本命令只跑仓内静态门禁：不含单元测试 / e2e / Java 测试 —— 那些在各自的 CI job 里跑。\n',
);

/**
 * Prerequisites are reported before the table, once, with the command that fixes each. Four gates below go
 * red when these are missing, and each of them can only describe its own symptom — the contract submodule's
 * absence reads as `ERR_MODULE_NOT_FOUND`, a missing schema directory, or (worst) a bogus README/contract
 * mismatch. Saying it once, at the top, turns four puzzles into one command.
 *
 * This does not stop the run: the gates that do not depend on these prerequisites are still worth reading.
 *
 * 先决条件在表格之前报一次，每条都带上能修好它的命令。缺这些时下面有**四道**门禁会红，而每道只能说出
 * 自己的症状 —— 契约 submodule 缺失会读成 `ERR_MODULE_NOT_FOUND`、schema 目录不存在，甚至（最糟）
 * 一个并不存在的 README/契约不符。在顶部说一次，就把四道谜题变成一条命令。
 *
 * 它不中断运行：不依赖这些前提的门禁仍然值得读。
 */
const prerequisites = [];
{
  const problem = contractSubmoduleProblem(ROOT);
  if (problem) prerequisites.push({ zh: problem.zh, en: problem.en, fix: SUBMODULE_FIX });
}
const serverNodeModules = path.join(ROOT, 'Server-NestJS', 'node_modules');
if (!fs.existsSync(serverNodeModules)) {
  prerequisites.push({
    zh: 'Server-NestJS/node_modules 缺失（check:app-wiring 会因此报「找不到 jest」）',
    en: 'Server-NestJS/node_modules is missing (check:app-wiring will report "cannot find jest")',
    fix: 'cd Server-NestJS && npm ci',
  });
}
if (prerequisites.length > 0) {
  console.log('── 先决条件 / prerequisites ──');
  for (const p of prerequisites) {
    console.log(`  ✗ ${p.zh}`);
    console.log(`    ✗ ${p.en}`);
    console.log(`    → ${p.fix}`);
  }
  console.log(
    '\n  先跑上面每条命令，再复跑 npm run check:all —— 下面传不过的门禁多半就是它们造成的。\n' +
      '  Run the commands above, then re-run npm run check:all — the gates that fail below usually come from these.\n',
  );
}

const { failures, notCovered } = runSteps({ steps });

/**
 * The half this table cannot show. Printed on every run — pass or fail — because the reader who sees a
 * green table is exactly the one about to assume it covered more than it did. Reasons are not restated
 * here: they live next to the data in `scripts/gate-coverage.mjs`, where the guard test can check whether
 * they are still true.
 *
 * 这张表**显示不了**的那一半。每次运行都打印 —— 通过与否都一样 —— 因为看见一张绿表的读者，正是最容易以为
 * 它覆盖得更多的人。原因不在这里复述：它们在 `scripts/gate-coverage.mjs` 里、紧挨着数据，守卫测试才检查得了
 * 它们是否仍然成立。
 */
function printNotCovered() {
  console.log('\n── 本门未覆盖 / not covered by this gate ──');
  console.log('  上面那张表**不跑**下面这些 —— 它全绿，不代表这些也过了。');
  console.log('  The table above does **not** run these — a green table is not a pass for any of them.');
  for (const e of NOT_COVERED) {
    console.log(`\n  ✗ ${e.commands.join('  ·  ')}`);
    if (e.alsoCovers?.length) console.log(`      也含 / also covers: ${e.alsoCovers.join(' · ')}`);
    console.log(`      ${e.reason.zh}`);
    console.log(`      ${e.reason.en}`);
  }
  console.log('\n  清单与原因的单源：scripts/gate-coverage.mjs（守卫测试 node --test scripts/gate-coverage.test.mjs）。');
  console.log('  Single source for this list and its reasons: scripts/gate-coverage.mjs (guard test as above).');
}

printNotCovered();

const total = steps.length;
const secs = ((Date.now() - started) / 1000).toFixed(1);
const summary = summarize({ total, failures, notCovered, seconds: secs });
const exitCode = exitCodeFor(failures);
// `exitCode` rather than `process.exit`: a hard exit can drop the last lines of a pipe on Windows, and
// the summary is exactly what a failure needs to keep. The code is the same 0/1 either way.
//
// 用 `exitCode` 而不是 `process.exit`：硬退出在 Windows 上会丢掉管道末尾几行，而收尾块正是失败时要留下的。
// 两条路径的退出码都是同一个 0/1。
if (exitCode === 0) console.log(summary);
else console.error(summary);
process.exitCode = exitCode;
