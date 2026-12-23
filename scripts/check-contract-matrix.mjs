#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * The compatibility matrix names a contract version for `main`; this checks it is still true.
 *
 * The README says what the submodule pin actually holds, and the pin moves whenever the contract gets a
 * commit — not only at a release. Nothing else reads that row, so it can rot silently: on 2026-10-10 the
 * pin advanced one commit past its tag and the table kept naming the tag with no marker (gate added the
 * same day). This resolves the pin's own tag and compares it with the two READMEs.
 *
 * A pin ahead of its tag by **furniture** is a *warning*, not a failure: the named version is still the
 * newest released one, and the table's reader is not misled about it — they just are not told there is
 * unreleased work. Furniture is the contract repo's own line: documentation and tooling never change what
 * a consumer reproduces, so they take no version number and no tag. A pin ahead by anything else — a
 * schema, a vector, the registry — is a *different tree* than the one the tag names, and fails regardless
 * of `--fail-ahead`. Only a named version that is not the pin's tag at all also fails.
 *
 * Scope: it reads **only the TypeScript `main` row**. The history rows and the `KeelBase4J` row are
 * maintained by hand and are not verified here — a wrong version in one of them is not something this
 * gate will catch.
 *
 *   node scripts/check-contract-matrix.mjs                # warnings allowed (default)
 *   node scripts/check-contract-matrix.mjs --fail-ahead   # a pin ahead of its tag fails too
 *
 * `--fail-ahead` is for the close-out points — a release preparation or the end of an execution stage —
 * where "the pin carries contract commits no tag covers" is a fact to stop on rather than a note. The
 * default stays a warning because between those points it is the normal state (CT-4), and a gate that is
 * red in the normal state is a gate people learn to ignore.
 *
 * 兼容矩阵给 `main` 写的契约版本，本闸核对它是否仍成立。
 *
 * README 说的是 submodule pin **实际持有的**东西，而 pin 在契约**每次**有新提交时都会前进 —— 不只在发版时。
 * 没有别的东西读那一行，所以它会悄悄烂掉：2026-10-10 pin 前进到 tag 之后一个提交，表里仍写着那个 tag、毫无
 * 标记（本闸同日补上）。本闸解析 pin 自身的 tag，与两版 README 比对。
 *
 * **pin 领先 tag 是「告警」而非「失败」** —— **但仅限家具路径**：写着的仍是最新**已发布**的版本，读表的人
 * 不会被误导 —— 只是没被告知还有未发布的活。家具是契约仓自己的界线：文档与工具从不改变消费方复现出的结果，
 * 所以它们不占版本号、也不产生 tag。若 pin 领先的是**别的东西** —— schema、向量、registry —— 那它就与 tag
 * 命名的树**不是同一棵**，无论有没有 `--fail-ahead` 一律判红。只有**写的版本根本不是 pin 的 tag** 也算失败。
 *
 * 射程：它**只读 TypeScript 的 `main` 行**。历史各行与 `KeelBase4J` 行由人工维护，不在这里核验 ——
 * 其中写错一个版本，本闸不会说话。
 *
 *   node scripts/check-contract-matrix.mjs                # 允许告警（默认）
 *   node scripts/check-contract-matrix.mjs --fail-ahead   # pin 领先 tag 也判红
 *
 * `--fail-ahead` 用于收口点 —— 发版准备、或某个执行阶段的收口 —— 在那里「pin 带着没有 tag 覆盖的契约
 * 提交」是要停下来处理的事实，不是一条注记。默认仍是告警，因为在这些时点之间它就是常态（CT-4），
 * 而在常态里变红的闸，是人们学会去无视的闸。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  contractSubmoduleProblem,
  printSubmoduleProblem,
  SUBMODULE_FIX,
} from './require-contract-submodule.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUB = 'Server-NestJS/specs/protocol';
const READMES = ['README.md', 'README.zh-CN.md'];

/**
 * Paths a pin may lead its tag by and still hold exactly the released contract: furniture. The list is
 * the contract repo's own line — its README says documentation and tooling never change what a consumer
 * reproduces, so they take no version number and no tag. Everything else is the version line (schemas,
 * `*-vector.json`, the registries); a pin carrying an unreleased change there is a different tree than
 * the tag names.
 *
 * pin 领先 tag 时仍可视为「就是那棵已发布的树」的路径 —— 家具。清单出自契约仓自己的规则：其 README 写明
 * 文档与工具从不改变消费方复现出的结果，故不占版本号、不产生 tag。其余都属版本线（schema、`*-vector.json`、
 * 两份 registry）；pin 在上面带着未发布改动，就与 tag 命名的树不是同一棵。
 */
const FURNITURE_FILES = ['README.md', 'README.zh-CN.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'LICENSE', '.gitattributes'];
const FURNITURE_DIRS = ['runner/', 'scripts/', '.github/', 'reports/'];
const isFurniture = (file) =>
  FURNITURE_FILES.includes(file) || FURNITURE_DIRS.some((dir) => file.startsWith(dir));

const gitIn = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const sub = path.join(ROOT, SUB);

/**
 * Options this gate accepts. An unknown argument is a usage error (exit 2), not silently ignored: a
 * misspelt `--fail-ahead` would otherwise leave the caller believing it turned the stricter mode on.
 * 本闸接受的选项。未知参数按用法错误处理（退出 2），不静默忽略：拼错的 `--fail-ahead` 若被吞掉，
 * 调用方会以为自己打开了更严的模式。
 */
let FAIL_AHEAD = false;
for (const arg of process.argv.slice(2)) {
  if (arg === '--fail-ahead') FAIL_AHEAD = true;
  else {
    console.error(`contract-matrix: unknown argument '${arg}'`);
    console.error(`  用法 / usage: node scripts/check-contract-matrix.mjs [--fail-ahead]`);
    process.exit(2);
  }
}

// Without this, an uninitialised submodule (an empty directory) makes every `gitIn(sub, …)` below answer
// about the ENCLOSING repository: `describe --tags` returns this repo's own tag, and the gate then reports a
// README/contract mismatch that does not exist — plus a fix that would make the tree wrong.
//
// 少了这一步，未初始化的 submodule（空目录）会让下面每个 `gitIn(sub, …)` 回答**外层仓**的问题：
// `describe --tags` 给出本仓自己的 tag，于是门禁报告一个并不存在的 README/契约不符 —— 还附一条会把树改**错**的修法。
const problem = contractSubmoduleProblem(ROOT);
if (problem) {
  printSubmoduleProblem(problem, 'contract-matrix');
  process.exit(1);
}

/** Resolve the pin's own tag; throws when the checkout carries no tags. 解析 pin 自身的 tag；无 tag 时抛出。 */
function resolvePin() {
  // The highest release tag that is an ancestor of HEAD — ancestry plus version sort, not
  // `git describe`: its depth is a commit-date-ordered heuristic, so a commit dated earlier than its
  // parent can make it name an older tag (2026-11-13: a pin holding v1.22.0 was read as v1.18.0).
  // pin 的版本取 HEAD 祖先中版本号最高的发布 tag —— 用祖先关系加版本排序，而不是 `git describe`：
  // 它的 depth 是按提交日期遍历的启发式，提交日期早于父提交时会把更旧的 tag 说成最近的
  // （2026-11-13：pin 实际含 v1.22.0，它读成 v1.18.0）。
  const tags = gitIn(sub, ['tag', '--merged', 'HEAD', '--list', 'v[0-9]*', '--sort=-v:refname'])
    .split('\n')
    .filter(Boolean);
  if (tags.length === 0) throw new Error('no release tag is an ancestor of HEAD');
  const tag = tags[0];
  const ahead = Number(gitIn(sub, ['rev-list', '--count', `${tag}..HEAD`])) || 0;
  const extra = ahead > 0 ? gitIn(sub, ['log', '--oneline', `${tag}..HEAD`]).split('\n').filter(Boolean) : [];
  // The aggregate diff, not per-commit: what matters is whether the pin's tree differs from the tag's tree
  // anywhere off the furniture paths. `--no-renames` keeps both sides of a rename visible, so a move from
  // `runner/` into `schemas/` cannot slip through as a lone furniture path.
  // 取聚合差分而非逐提交：要看的是 pin 的树与 tag 的树在家具路径之外**是否相同**。`--no-renames` 让改名两侧
  // 都可见，于是从 `runner/` 挪进 `schemas/` 这类改动不会只剩一条家具路径而漏过去。
  const changed = ahead > 0
    ? gitIn(sub, ['diff', '--name-only', '--no-renames', `${tag}..HEAD`]).split('\n').filter(Boolean)
    : [];
  return { tag, ahead, extra, changed };
}

/** Whether `sub` is a git checkout at all — a downloaded archive has none, and needs other advice. */
const subIsGitCheckout = () => {
  try {
    gitIn(sub, ['rev-parse', '--show-toplevel']);
    return true;
  } catch {
    return false;
  }
};

let pin;
try {
  pin = resolvePin();
} catch {
  // A checkout can hold the submodule without its tags: CI checks submodules out with `--depth=1`, so
  // every CI run lands here (the tag list is empty) and only the fetch below gets the tags. Tags alone
  // are not enough in that checkout — `tag --merged` needs the ancestry that connects a tag to the pin,
  // and a `--depth=1` fetch brings the tagged commits without it — so a shallow repository is
  // unshallowed instead. One best-effort fetch stays; if it fails too, the pin's version cannot be read
  // at all — the matrix is UNVERIFIED, not satisfied, so this fails (2026-10-27: "a contract gate
  // reddens when it cannot verify") and names the command that fixes it. Local full clones resolve the
  // tag above and never reach this branch, so nothing here makes a network round-trip a prerequisite
  // for green.
  //
  // 检出里可能带着 submodule 却没有它的 tag：CI 以 `--depth=1` 取 submodule，于是**每次 CI 都走到这里**
  // （tag 列表为空），只有下面这一次 fetch 能拿到 tag。这种检出里光有 tag 还不够 —— `tag --merged`
  // 需要把 tag 与 pin 连起来的祖先历史，而 `--depth=1` 的 fetch 只带来 tag 指向的提交、不带这段历史 ——
  // 故浅仓改为 unshallow。尽力取一次仍不行，就说明 pin 的版本**根本读不出来** —— 此时矩阵是**未核验**、
  // 不是「通过」，故判红（2026-10-27 裁决：「契约门禁在无法核验时判红」）并给出修它的命令。本地完整
  // clone 在上一步就解析到 tag、走不到这里，所以这里不会让「联网」成为变绿的先决条件。
  try {
    const shallow = gitIn(sub, ['rev-parse', '--is-shallow-repository']) === 'true';
    gitIn(sub, ['fetch', '--tags', ...(shallow ? ['--unshallow'] : []), 'origin']);
    pin = resolvePin();
  } catch {
    if (subIsGitCheckout()) {
      console.error(`✗ [contract-matrix] Cannot verify — no tag resolves in ${SUB}, and fetching tags failed.`);
      console.error(`✗ [contract-matrix] 无法核验 —— ${SUB} 里解析不到 tag，取 tags 也失败。`);
      console.error(`  → git -C ${SUB} fetch --tags`);
      console.error(`  → then re-run: npm run check:contract-matrix`);
      console.error(`  → 然后重跑：npm run check:contract-matrix`);
    } else {
      console.error(`✗ [contract-matrix] Cannot verify — ${SUB} is not a git checkout here (a downloaded archive carries no submodule), so the pin's tag cannot be read.`);
      console.error(`✗ [contract-matrix] 无法核验 —— 这里的 ${SUB} 不是 git 检出（下载的压缩包不含 submodule），读不出 pin 的 tag。`);
      console.error(`  → ${SUBMODULE_FIX}`);
      console.error(`  → 这里需要一份把 submodule 初始化过的 git 检出。`);
    }
    process.exit(1);
  }
}
const { tag, ahead, extra, changed } = pin;

const failures = [];
for (const file of READMES) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  // The row a reader uses to answer "which contract is `main` on". Tolerant of the zh table's full-width
  // parentheses and of the em-dash clause that follows the version.
  // 读者用来回答「`main` 落在哪版契约上」的那一行。容忍中文表里的全角括号、以及版本后面的破折号从句。
  const line = text.split('\n').find((l) => l.includes('KeelBase') && l.includes('TypeScript') && l.includes('`main`'));
  if (!line) {
    failures.push(`${file} — 找不到 \`main\` 那一行`);
    continue;
  }
  const m = line.match(/\*\*(v\d+\.\d+\.\d+)\*\*/);
  if (!m) {
    failures.push(`${file} — \`main\` 行里找不到契约版本（\`**vX.Y.Z**\`）`);
    continue;
  }
  if (m[1] !== tag) {
    failures.push(`${file} — 写的是 ${m[1]}，而 pin 的最新 tag 是 ${tag}`);
  }
}

if (failures.length > 0) {
  console.error(`\n[contract-matrix] ${failures.length} 处不符：\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(
    `\n把 \`main\` 那一行改成 pin 的 tag（两版 README 都要改）。\n` +
      `Update the \`main\` row to the pin's tag in both READMEs.\n`,
  );
  process.exit(1);
}

if (ahead > 0) {
  // Only furniture may lead the tag. Anything else means the pin's tree is not the tree the tag names —
  // a contract change nobody has released, which no grader and no `--fail-ahead` should let pass.
  // 只有家具可以领先 tag。其它任何改动都说明 pin 的树不是 tag 命名的那棵 —— 一份没人发布过的契约变更，
  // 无论哪一档都不该放行。
  const offLine = changed.filter((file) => !isFurniture(file));
  if (offLine.length > 0) {
    console.error(
      `\n✗ [contract-matrix] the pin leads ${tag} by ${ahead} commit(s) touching the version line:`,
    );
    for (const file of offLine) console.error(`    · ${file}`);
    console.error(
      `  A pin carrying unreleased contract content is not the released tree. ` +
        `Tag those commits in the contract repo, or move the pin back to ${tag}.`,
    );
    console.error(`✗ [contract-matrix] pin 领先 ${tag} ${ahead} 个提交，其中有落在版本线上的改动（见上）。`);
    console.error(
      `  pin 带着未发布的契约内容，就不再是 ${tag} 命名的那棵树。在契约仓给这些提交打 tag，或把 pin 退回 ${tag}。`,
    );
    process.exit(1);
  }

  console.warn(
    `[contract-matrix] OK —— 但 pin 领先 tag ${tag} 有 ${ahead} 个未发布的提交：`,
  );
  for (const l of extra) console.warn(`    · ${l}`);
  console.warn(
    `  （这些提交只动文档/工具（家具路径），不改变任何消费方复现的结果；写着的 ${tag} 仍是最新已发布的版本。告警不阻塞。）`,
  );
  if (FAIL_AHEAD) {
    // Same facts, one grade stricter: at a close-out point the caller asked for this to stop the run.
    // 同一组事实，严一档：收口点上调用方要求它挡住这次运行。
    console.error(
      `✗ [contract-matrix] --fail-ahead: the pin carries ${ahead} unreleased commit(s) past ${tag}; ` +
        `cut a contract tag (or move the pin back) before closing out.`,
    );
    console.error(
      `✗ [contract-matrix] --fail-ahead：pin 领先 ${tag} ${ahead} 个未发布提交；收口前要么在契约仓打 tag，要么把 pin 退回。`,
    );
    process.exit(1);
  }
} else {
  console.log(`[contract-matrix] OK —— \`main\` 行 = pin 的 tag = ${tag}`);
}
