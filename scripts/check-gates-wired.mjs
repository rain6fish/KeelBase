#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * Every `check:*` gate must actually be run by something — CI or a runner script.
 *
 * A gate nobody runs is worse than no gate: it reads as coverage and gives none. On 2026-10-11 one was
 * found in exactly that state — `check:java-vectors` exists, is wired to `npm run`, and is invoked by
 * neither the workflow nor the release gate. It had also drifted red in the meantime (the sibling Java
 * checkout's vendored vectors are behind this repository's corpus), which is precisely the drift it was
 * written to catch, sitting invisible. That one is wired now — the `java-vector-drift` job in
 * `.github/workflows/ci.yml` fetches the sibling checkout onto the runner, which is what the
 * exemption said CI could not do (2026-10-15, P1-13).
 *
 * 它后来接上了 —— `.github/workflows/ci.yml` 的 `java-vector-drift` job 把同级检出取到 runner 上，
 * 而那条豁免说的正是「CI 做不到这件事」（2026-10-15，`P1-13`）。
 *
 * The rule: the script a `check:*` entry points at must appear in `.github/workflows/*.yml`, in
 * `scripts/release-gate.sh`, or in `package.json` (for the entries the workflow calls by name). Anything
 * else needs an entry in EXEMPT below **with a reason** — an unexplained exemption is how the next one
 * hides.
 *
 * 每道 `check:*` 门禁都必须真的被某样东西跑起来 —— CI 或某个 runner 脚本。
 *
 * **没人跑的门禁比没有门禁更糟**：它读起来像覆盖、实际一点也没有。2026-10-11 就逮到一道正在这个状态里 ——
 * `check:java-vectors` 存在、挂在 `npm run` 下，却既不在工作流里、也不在 release gate 里；而它**同时已
 * 经漂成了红的**（同级 Java 检出的词向量落后本仓语料）—— 那**正是它被写出来要抓的那个漂移**，一直没人看见。
 *
 * 规则：`check:*` 指向的脚本必须出现在 `.github/workflows/*.yml`、`scripts/release-gate.sh` 或
 * `package.json`（工作流按名字调的那些）里。其余都要在下面的 EXEMPT 里**写明理由** —— 无理由的豁免，
 * 正是下一道藏身之处。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `--root` exists for the regression tests, which drive the gate against throwaway trees.
// `--root` 供回归测试使用 —— 它拿一次性目录树驱动本闸。
const rootFlag = process.argv.indexOf('--root');
const ROOT = rootFlag === -1 ? DEFAULT_ROOT : path.resolve(process.argv[rootFlag + 1] ?? DEFAULT_ROOT);

// Deliberately not run by CI. Each entry says why — no entry, no exemption.
// `check:ci-jobs` is a read-only reader of a CI run: it needs a run id or a commit and an authenticated
// `gh`, and its useful moment is right after a push, when the run exists. Wiring it into CI would make
// the workflow judge a run that has not finished yet. It stays a by-name tool.
//
// 有意不在 CI 里跑的。每条写明**为什么** —— 不写理由就不豁免。
// `check:ci-jobs` 是 CI 运行的只读读数工具：它要一个 run id 或 commit，以及已认证的 `gh`，而它有用的
// 时刻正是推送之后、运行已经存在的时候。接进 CI 会让工作流去判一个还没跑完的自身运行。它保持按名手调。
const EXEMPT = new Map([
  ['check:ci-jobs', 'reads a past CI run via gh; it cannot judge the run that is invoking it'],
]);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// The runners only — NOT package.json, which declares every gate and would therefore make this vacuous.
// 只算 runner —— **不含 package.json**：它声明了每一道闸，放进来就等于空闸。
const WORKFLOW_DIR = path.join(ROOT, '.github/workflows');
const RELEASE_GATE = 'scripts/release-gate.sh';
const runnerFiles = [
  ...(fs.existsSync(WORKFLOW_DIR) ? fs.readdirSync(WORKFLOW_DIR).map((f) => `.github/workflows/${f}`) : []),
  ...(fs.existsSync(path.join(ROOT, RELEASE_GATE)) ? [RELEASE_GATE] : []),
];

const RUN_BLOCK = /^(\s*)(?:-\s+)?run:\s*[|>][+-]?\s*$/;
const RUN_INLINE = /^(\s*)(?:-\s+)?run:\s*\S/;

// Being on a `run:` line is still not the same as being executed: `- run: echo "see scripts/check-foo.mjs"`
// sits on one, and a plain substring test over those lines reads it as wiring (2027-01-01: a throwaway tree
// with that single step passed this gate). So each line is cut at the shell separators into commands, and a
// command whose own first word merely prints its arguments is dropped. Quoted strings are not parsed — a path
// buried inside `node -e '…'` can still fool this, and closing that would need a shell parser; the gain over
// dropping the printers is small and the risk of breaking a real call is not.
//
// 出现在 `run:` 行上仍然不等于被执行：`- run: echo "见 scripts/check-foo.mjs"` 就落在这样一行上，而对这类
// 行做朴素子串匹配会把它读成接线（2027-01-01：只写这一步的一次性树通过了本闸）。所以每行按 shell 分隔符
// 切成若干条命令，凡是「第一个词只是打印参数」的那条丢弃。引号内容不做解析 —— 埋在 `node -e '…'` 里的
// 路径仍可能骗过本闸，要堵死得上真正的 shell 解析器；相比丢弃打印命令，那一步的收益小、误伤真实调用的风险大。
const NON_EXECUTING = new Set(['echo', 'printf', ':', 'true', 'false']);
const ASSIGNMENTS = /^(?:[A-Za-z_]\w*=\S*\s+)+/;
// An inline `run:` line arrives with its YAML key still attached (`- run: node scripts/x.mjs`), so the key is
// stripped before the first word is read — otherwise the first word is `-` and every line looks executable.
// 行内 `run:` 行带着 YAML 键一起过来（`- run: node scripts/x.mjs`），所以读第一个词之前先剥掉键 —— 否则第一个
// 词是 `-`，每一行都会显得可执行。
const RUN_KEY = /^\s*(?:-\s+)?run:\s*/;

function executedCommands(line) {
  return line
    .replace(RUN_KEY, '')
    .split(/&&|\|\||[;|]/)
    .map((segment) => segment.trim().replace(ASSIGNMENTS, ''))
    .filter((segment) => segment !== '')
    .filter((segment) => !NON_EXECUTING.has(segment.match(/^\S+/)?.[0] ?? ''));
}

/**
 * Only lines that can actually execute count as wiring. In a workflow that is the value of a `run:` key —
 * inline, or the indented body of a `run: |` block. A path sitting in `name:`, `with:`, a matrix value or an
 * `echo` is a mention, and a mention is not a call: the 2026-12-29 inventory (§4) found the old rule
 * counting exactly those. In a shell script every non-comment line can execute.
 *
 * 只有**真能执行**的行才算接线。工作流里是 `run:` 的值 —— 行内的，或 `run: |` 块里缩进的那段；路径出现在
 * `name:`、`with:`、矩阵取值或 `echo` 里只是**提到**，而提到不是调用 —— 2026-12-29 的盘点（§4）正是在说
 * 旧判据把这类也算上了。shell 脚本里每个非注释行都能执行。
 */
function invocationLines(file, text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (/\.sh$/.test(file)) return lines.filter((line) => !/^\s*#/.test(line));
  const out = [];
  let blockIndent = null;
  for (const line of lines) {
    if (blockIndent !== null) {
      const blank = line.trim() === '';
      const indent = line.match(/^\s*/)[0].length;
      if (!blank && indent <= blockIndent) {
        blockIndent = null; // the block ended; judge this line on its own below
      } else {
        if (!blank && !/^\s*#/.test(line)) out.push(line);
        continue;
      }
    }
    const block = line.match(RUN_BLOCK);
    if (block) {
      blockIndent = block[1].length;
      continue;
    }
    if (RUN_INLINE.test(line)) out.push(line);
  }
  return out;
}

const commands = runnerFiles.flatMap((f) =>
  invocationLines(f, fs.readFileSync(path.join(ROOT, f), 'utf8')).flatMap(executedCommands),
);
const runners = commands.join('\n');

const failures = [];
const gates = Object.keys(pkg.scripts).filter((n) => n.startsWith('check:') && n !== 'check:all');

// Two floors, for the same reason every other gate in this batch got one: a rule that iterates nothing
// prints the same ✓ as a rule that passed. Zero `check:*` entries (the family got renamed or moved) and
// zero invocation lines (no workflow and no release gate could be read) are both "this gate looked at
// nothing", not "everything is wired".
// 两条下限，理由与本批其它闸相同：**零迭代**的规则与**全过**的规则打印同一个 ✓。`check:*` 一个都没有
// （这一族被改名或搬走）、或一行可执行的调用都没读到（工作流与 release gate 都读不到），都是「本闸什么也
// 没看」，不是「都接好线了」。
if (gates.length === 0) failures.push('package.json 里没有 check:* 脚本 —— 本闸没有可查的对象 / no check:* script exists to check');
if (runners.trim() === '') failures.push('没有任何可执行的调用行可读 —— 没有 workflow / release-gate 被读到 / no invocation line could be read from any workflow or release gate');

for (const name of gates) {
  if (EXEMPT.has(name)) continue;
  const file = (pkg.scripts[name].match(/scripts\/[\w.-]+/g) ?? []).pop();
  if (!file) {
    failures.push(`${name} — 解析不出它指向的脚本文件`);
    continue;
  }
  // Called either by path, or by its npm script name — and the matching command must be one that runs,
  // not one that prints. 要么按路径调，要么按它的 npm 脚本名调 —— 且命中的那条命令必须是真的执行，而不是打印。
  const byPath = commands.some((command) => command.includes(file));
  const byName = commands.some((command) => new RegExp(`\\b(run|--silent)\\s+${name}\\b`).test(command));
  if (!byPath && !byName) {
    failures.push(`${name}（${file}）—— 不在任何 workflow / release-gate 的可执行调用里`);
  }
}

if (failures.length > 0) {
  console.error(`\n[gates-wired] ${failures.length} 道门禁没人跑：\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(
    `\n把它接进 CI（一个 job）或 release-gate.sh；确实不该跑的，在 ${'scripts/check-gates-wired.mjs'} 的 EXEMPT 里写明理由。\n` +
      `Wire it into the workflow or the release gate — or exempt it in EXEMPT with a reason.\n`,
  );
  process.exit(1);
}
console.log(`[gates-wired] ${gates.length} 道 check:* 门禁都有东西在跑（另有 ${EXEMPT.size} 道按理由豁免）✓`);
