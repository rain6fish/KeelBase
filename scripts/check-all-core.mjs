#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * The step runner behind `npm run check:all` — split out so a failing step can be tested without running
 * the whole table.
 *
 * What a failure line must answer: which step, which command, and the child's **own** exit status. The
 * status is printed raw, because the shell that reads the log may not show it raw: Git Bash renders a
 * Windows NTSTATUS such as 0xC0000409 (3221226505) as **127**, which reads exactly like "command not
 * found". `execFileSync` reports the true status, so the log line `[exit 3221226505 = 0xC0000409]` is the
 * evidence the outer wrapper cannot give. (2026-12-25, BL-105: the 12-15 nightly log's `EXIT=127` is the
 * wrapper's rendering of a process that died mid-step — `check:all` itself never exits 127.)
 *
 * `runSteps` and `summarize` print through an injectable `write`, so the test can assert the message
 * without a terminal.
 *
 * `npm run check:all` 背后的步骤执行器 —— 拆出来，于是一个失败的步骤可以被单独测试，而不必跑整张表。
 *
 * 一行失败信息必须回答：哪一步、哪条命令、子进程**自己**的退出状态。状态按**原值**打印，因为读日志的
 * 那层 shell 未必原样显示：Git Bash 会把 Windows NTSTATUS（如 0xC0000409 / 3221226505）显示成 **127**，
 * 与「命令找不到」一模一样。`execFileSync` 拿到的是真实状态，所以 `[exit 3221226505 = 0xC0000409]`
 * 这一行才是外层包装给不出的证据。（2026-12-25，BL-105：12-15 夜跑日志里的 `EXIT=127` 是包装层对
 * 「进程在步骤中途死亡」的渲染 —— `check:all` 自己从不以 127 退出。）
 *
 * `runSteps` 与 `summarize` 通过可注入的 `write` 输出，于是测试不需要终端也能断言信息。
 */
import { execFileSync } from 'node:child_process';

/**
 * Render a child's exit status the way a reader can check it: the raw number, and the 32-bit program's hex
 * form when it is above 255 (that is where Windows NTSTATUS values live).
 *
 * 把子进程的退出状态渲染成可核对的样子：原数；大于 255 时（Windows NTSTATUS 就在这一段）再给 32 位的
 * 十六进制形式。
 */
export function describeExit(err) {
  const parts = [];
  if (err.status != null) {
    parts.push(
      err.status > 255 ? `exit ${err.status} = 0x${(err.status >>> 0).toString(16).toUpperCase().padStart(8, '0')}` : `exit ${err.status}`,
    );
  }
  if (err.signal) parts.push(`signal ${err.signal}`);
  if (err.code) parts.push(`code ${err.code}`);
  return parts.join(', ') || 'no exit status';
}

/**
 * Is this status "the command/process was not there" rather than "the gate judged the tree"? 127 is the
 * POSIX not-found code; ENOENT/EACCES are spawn failures; anything at or above 0xC0000000 is a Windows
 * NTSTATUS (abnormal termination), which an outer Git Bash reports as 127.
 *
 * 这个状态属于「命令 / 进程根本不在」而不是「门禁判了这棵树」吗？127 是 POSIX 的找不到；ENOENT/EACCES 是
 * 起进程失败；0xC0000000 及以上是 Windows NTSTATUS（异常终止），外层 Git Bash 会把它报成 127。
 */
export function isMissingOrAborted(err) {
  if (err.status === 127) return true;
  if (err.code === 'ENOENT' || err.code === 'EACCES') return true;
  return typeof err.status === 'number' && (err.status >>> 0) >= 0xc0000000;
}

/**
 * The one status meaning "this step reached no verdict" — a gate that found no input (an empty commit
 * range, a checkout with no business specs), or one that had input it could not read (the contract release
 * gate when the contract remote is unreachable). It is deliberately a code of its own: 3 used to carry
 * this meaning in two gates and "an unexpected failure" in a third, and the scheduler cannot tell those
 * apart. A not-covered step is neither a pass nor a failure; the summary counts it separately and it never
 * fails the gate.
 *
 * 唯一一个「这一步没有得出结论」的状态 —— 一个没有输入的校验（空提交区间、没有 business spec 的检出），
 * 或输入读不出的校验（契约远端不可达时的契约发版闸）。它刻意自成一码：3 曾在两道门里表示这个意思，
 * 又在第三道门里表示「意外失败」，调度方分不出来。未覆盖的步骤既不是通过，也不是失败；汇总单独计数，
 * 且永远不会让整道门变红。
 */
export const NOT_COVERED_EXIT = 4;

export function isNotCovered(err) {
  return err.status === NOT_COVERED_EXIT;
}

const MISSING_NOTE =
  '    note: 127 / ENOENT / NTSTATUS is "the command was not there" or "the process died abnormally", not a\n' +
  '          gate verdict. An outer Git Bash also prints 0xC0000409 as 127 — the parenthesised status above is\n' +
  '          the true one.\n' +
  '    注：127 / ENOENT / NTSTATUS 表示「命令不在」或「进程被异常终止」，不是门禁判红；外层 Git Bash 也会把\n' +
  '        0xC0000409 显示成 127 —— 以上面括号里的真实状态为准。\n';

/**
 * Run one step per entry, printing a table row for each, and collect the failures apart from the steps
 * that judged nothing. Never throws for a child failure and never re-labels the child's status: that is
 * what the caller prints and what the log must preserve. Returns `{ failures, notCovered }` — the split is
 * the point, because a not-covered step must not reach the exit code.
 *
 * Each step: `{ label, script, cwd, dir }` — `dir` is the cwd as it should read in the log.
 *
 * 逐个跑，打印一行，并把失败与「什么都没判」的步骤分别收集。子进程失败不抛出、也不改写它的状态：那正是
 * 调用方要打印、日志要保留的。返回 `{ failures, notCovered }` —— 这个分组正是要害，因为未覆盖的步骤
 * 绝不能进入退出码。
 *
 * 每步：`{ label, script, cwd, dir }` —— `dir` 是该步 cwd 在日志里应有的写法。
 */
export function runSteps({ steps, write = (s) => process.stdout.write(s) }) {
  const width = Math.max(...steps.map((s) => s.label.length));
  const failures = [];
  const notCovered = [];
  for (const step of steps) {
    write(`▶ ${step.label.padEnd(width)} `);
    const t0 = Date.now();
    const command = `npm run --silent ${step.script}`;
    try {
      // One command string rather than `('npm', [args])`: with `shell: true` Node deprecates the
      // arg-array form (DEP0190) and prints a warning into the same log this file exists to keep tight.
      // 用一条命令字符串而不是 `('npm', [参数])`：配合 `shell: true` 时 Node 已弃用参数数组形式（DEP0190），
      // 会把一条告警打进本文件正要保持干净的同一份日志。
      execFileSync(`npm run --silent ${step.script}`, { cwd: step.cwd, stdio: 'pipe', shell: true });
      write(`✓  ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
    } catch (err) {
      const seconds = ((Date.now() - t0) / 1000).toFixed(1);
      const tail = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim().split('\n').slice(-6).join('\n    ');
      if (isNotCovered(err)) {
        write(`○  ${seconds}s  not covered\n`);
        write(`    → ${command}  (cwd: ${step.dir})\n`);
        if (tail) write(`    ${tail}\n`);
        write(`    [${describeExit(err)}]  未覆盖 / not covered — the step reached no verdict (it judged nothing, or could not read its input); it is counted apart from failures\n`);
        notCovered.push({ label: step.label, command, dir: step.dir, status: describeExit(err) });
        continue;
      }
      write(`✗  ${seconds}s\n`);
      write(`    → ${command}  (cwd: ${step.dir})\n`);
      if (tail) write(`    ${tail}\n`);
      write(`    [${describeExit(err)}]\n`);
      if (isMissingOrAborted(err)) write(MISSING_NOTE);
      failures.push({ label: step.label, command, dir: step.dir, status: describeExit(err) });
    }
  }
  return { failures, notCovered };
}

/**
 * The closing block: one line per failure with its command and true status, so a reader of the last ten
 * lines alone can name the failing step and rerun exactly it. Not-covered steps get their own list under
 * the same block — a run that judged nothing anywhere must not print a bare "all passed".
 *
 * 收尾块：每条失败一行，带命令与真实状态 —— 只读最后十行的人也能点名失败的那一步，并原样复跑。
 * 未覆盖的步骤在同一块下单独成列 —— 一次处处都没判的运往不能只印一句「全过」。
 */
export function summarize({ total, failures, notCovered = [], seconds }) {
  const lines = [];
  const nc = notCovered.length;
  const passed = total - failures.length - nc;
  const notCoveredLines = () => {
    lines.push(`\n  本次 ${nc} 项未覆盖（既不算通过，也不算失败）：`);
    lines.push(`  ${nc} step(s) not covered this run — neither a pass nor a failure:`);
    for (const n of notCovered) lines.push(`  ○ ${n.label}  —  ${n.command}  (cwd: ${n.dir})  [${n.status}]`);
    lines.push('  未覆盖说明这道门这次没有判到结论：没有输入，或输入读不出。给它可读的输入，再读它的结论。');
    lines.push('  Not covered means the gate reached no verdict this run — no input, or input it could not');
    lines.push('  read; give it readable input before reading a verdict out of it.');
  };
  if (failures.length > 0) {
    lines.push(
      `\n[check-all] ${passed}/${total} 通过，${failures.length} 未过${nc ? `，${nc} 项未覆盖` : ''}（${seconds}s）：`,
    );
    for (const f of failures) lines.push(`  ✗ ${f.label}  —  ${f.command}  (cwd: ${f.dir})  [${f.status}]`);
    if (nc) notCoveredLines();
    lines.push('\n逐条单跑看原因：npm run <名字>。\nRun one on its own for the detail: npm run <name>.\n');
  } else if (nc > 0) {
    lines.push(`\n[check-all] ${passed}/${total} 通过，${nc} 项未覆盖（${seconds}s）：`);
    notCoveredLines();
    lines.push(
      '\n本门没有失败项；未覆盖的步骤这次什么都没判。\n' +
        'No failing step; the not-covered steps reached no verdict this run.\n',
    );
  } else {
    lines.push(`\n[check-all] ${total}/${total} 全过（${seconds}s）`);
  }
  return lines.join('\n');
}

/**
 * 0 when every step passed, 1 otherwise. The aggregate code stays 0/1 on purpose — this gate answers "is
 * the tree clean", and a child's code (7, 127, an NTSTATUS) is carried in the printed line, not folded
 * into the exit so that a CI or a wrapper cannot mistake "one step died" for "the whole gate says 7".
 * Not-covered steps are not passed in here at all: a gate that judged nothing fails nothing.
 *
 * 全过为 0，否则 1。汇总码有意维持 0/1 —— 这道门回答的是「这棵树干不干净」，子进程的码（7、127、
 * NTSTATUS）保留在打印行里，不折进退出码，免得 CI 或包装层把「某一步死了」读成「整道门说 7」。
 * 未覆盖的步骤根本不传进来：什么都没判的门不会让任何东西失败。
 */
export function exitCodeFor(failures) {
  return failures.length > 0 ? 1 : 0;
}
