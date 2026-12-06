#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * Move every pinned `node:22-alpine` reference to one new digest, in one command.
 *
 * The same digest is written in ten places across five files. Replacing them by hand is easy to get
 * half-right, and `scripts/check-pinned-images.mjs` only goes red *after* the fact: it compares the
 * `docker pull` line in the manual against the Dockerfile `FROM` lines, so a partial edit fails late,
 * during CI, instead of here. This script edits exactly the ten sites (content-matched, so drift in
 * line numbers does not matter), refuses to touch anything else, then runs that gate against the same
 * tree and fails if it is not green.
 *
 * It does not read the registry and does not decide whether a digest is the fix you want. Read the
 * digest from the registry at pin time and verify its packages first (docs/manual/supply-chain.md §4).
 * Historical records (`handoff/`) are deliberately out of scope: they say what was true when written.
 *
 * Usage:
 *   node scripts/repin-node22-alpine.mjs --check [--root <dir>]
 *   node scripts/repin-node22-alpine.mjs --digest sha256:<64 hex> [--dry-run] [--root <dir>]
 *
 * Exit: 0 = rewritten and the gate passed (or --check found one consistent digest); 1 = anything else.
 *
 * 一条命令把十处钉住的 `node:22-alpine` 引用换到同一枚新摘要。
 *
 * 同一枚摘要写在五个文件的十处。手工换很容易只换一半，而 `scripts/check-pinned-images.mjs` 只会在
 * **事后**判红：它把手册里的 `docker pull` 行与 Dockerfile 的 `FROM` 行对账，于是改漏一处要等到 CI
 * 才发现，而不是在这里。本脚本只改这十处（按内容匹配，行号漂移不影响），拒绝碰其它任何地方，然后对同一
 * 棵树跑那道门禁，不绿即失败。
 *
 * 它不读镜像仓库，也不判断某枚摘要是不是你要的修复。钉之前先从镜像仓库读摘要、核验其软件包版本
 * （docs/manual/supply-chain.md §4）。历史记录（`handoff/`）有意不在射程内：它们说的是写下那一刻的事实。
 *
 * 用法：
 *   node scripts/repin-node22-alpine.mjs --check [--root <dir>]
 *   node scripts/repin-node22-alpine.mjs --digest sha256:<64 位十六进制> [--dry-run] [--root <dir>]
 *
 * 退出码：0 = 已改写且门禁通过（或 --check 读到唯一一致的摘要）；1 = 其它情况。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SELF), '..');
const GATE = path.join(path.dirname(SELF), 'check-pinned-images.mjs');

/** `sha256:` 加 64 位小写十六进制。 / `sha256:` plus 64 lowercase hex digits. */
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/**
 * The ten sites, as (file, pattern, expected count). A pattern captures the part before the digest; the
 * replacement puts that capture back followed by the new digest. A count that differs from `expected`
 * means the tree moved, and the script stops rather than editing a shape it no longer understands.
 * 十处引用，写作（文件、正则、期望条数）。正则捕获摘要之前的那一段，替换时把它原样放回再接新摘要。
 * 实际条数与 `expected` 不符说明树已经变了，脚本停下，而不是去改一个它已不理解的形状。
 */
const SITES = [
  { file: 'Dockerfile', pattern: /([ \t]*FROM[ \t]+node:22-alpine@)sha256:[0-9a-f]{64}/gm, expected: 3 },
  { file: 'Dockerfile.single', pattern: /([ \t]*FROM[ \t]+node:22-alpine@)sha256:[0-9a-f]{64}/gm, expected: 3 },
  {
    file: '.github/workflows/image-scan-weekly.yml',
    pattern: /([ \t]*ref:[ \t]+node:22-alpine@)sha256:[0-9a-f]{64}/gm,
    expected: 1,
  },
  {
    file: 'docs/manual/offline-deploy.md',
    pattern: /([ \t]*docker pull[ \t]+node:22-alpine@)sha256:[0-9a-f]{64}/gm,
    expected: 1,
  },
  {
    file: 'docs/manual/supply-chain.md',
    pattern: /^(\|\s*`node:22-alpine`\s*\|\s*`sha256:)[0-9a-f]{64}(`)/gm,
    expected: 2,
  },
];

const TOTAL = SITES.reduce((sum, s) => sum + s.expected, 0);

/** One line per match, as `{ index, digest }`. / 每个匹配一行，记 `{ index, digest }`。 */
function matchesOf(text, pattern) {
  const out = [];
  for (const m of text.matchAll(pattern)) {
    const digest = /sha256:[0-9a-f]{64}/.exec(m[0]);
    out.push({ index: m.index, digest: digest ? digest[0] : null });
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/**
 * Read every site. `errors` holds anything that makes the tree unwritable: a missing file, a count that
 * no longer matches, or a digest match that cannot be read.
 * 读取每一处。`errors` 收集让这棵树不可写的所有情况：文件缺失、条数已变，或读不出摘要。
 */
function survey(root) {
  const sites = [];
  const errors = [];
  for (const spec of SITES) {
    const full = path.join(root, spec.file);
    if (!fs.existsSync(full)) {
      errors.push(`${spec.file}: file not found / 文件不存在`);
      continue;
    }
    const text = fs.readFileSync(full, 'utf8');
    const matches = matchesOf(text, spec.pattern);
    if (matches.length !== spec.expected) {
      errors.push(
        `${spec.file}: expected ${spec.expected} pinned node:22-alpine reference(s), found ${matches.length} — the tree moved; update SITES first / ` +
          `期望 ${spec.expected} 处，实际 ${matches.length} 处 —— 树变了，先更新 SITES`,
      );
      continue;
    }
    if (matches.some((m) => m.digest === null)) {
      errors.push(`${spec.file}: a match carried no digest / 有一处匹配读不出摘要`);
      continue;
    }
    sites.push({ ...spec, full, text, matches });
  }
  return { sites, errors };
}

/** `--check`: what digest(s) are pinned now, and where. / `--check`：当前钉的是哪枚摘要、分布在哪。 */
function check(root) {
  const { sites, errors } = survey(root);
  for (const e of errors) console.error(`  ✗ ${e}`);
  if (errors.length > 0) return 1;

  const byDigest = new Map();
  for (const site of sites) {
    for (const m of site.matches) {
      byDigest.set(m.digest, (byDigest.get(m.digest) || 0) + 1);
    }
  }

  console.log(`[repin] node:22-alpine — ${TOTAL} references across ${SITES.length} files / ${TOTAL} 处引用，分布在 ${SITES.length} 个文件\n`);
  for (const [digest, count] of [...byDigest].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${digest}  ×${count}`);
  }
  for (const site of sites) {
    const lines = site.matches.map((m) => lineOf(site.text, m.index)).join(', ');
    console.log(`    ${site.file.padEnd(38)} ${site.matches.length}  line ${lines}`);
  }

  if (byDigest.size !== 1) {
    console.error(
      `\n[repin] ${byDigest.size} different digests are pinned; they must all agree / 当前钉了 ${byDigest.size} 枚不同摘要，必须一致`,
    );
    return 1;
  }
  console.log('\n[repin] one digest, %d references ✓ / 唯一摘要，%d 处引用 ✓', TOTAL, TOTAL);
  return 0;
}

/**
 * Refuse to write outside the tree. With an explicit `--root` that tree is the boundary (fixtures and
 * deliberate other checkouts); with the default root the boundary is this git worktree's top level, and
 * a root that is not that top level is refused.
 * 拒绝写到树外。显式 `--root` 时以该树为界（夹具与有意指向的另一份检出）；默认根时以本 git worktree
 * 的顶层为界，根本身不是该顶层就拒绝。
 */
function writableRoot(root, explicit) {
  const real = fs.realpathSync(root);
  if (explicit) return real;
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const top = r.status === 0 ? r.stdout.trim() : '';
  if (!top || fs.realpathSync(top) !== real) {
    throw new Error(
      `refusing to write: ${root} is not a git worktree top level (pass --root to write elsewhere) / ` +
        `拒绝写入：${root} 不是 git worktree 顶层（要写到别处请显式传 --root）`,
    );
  }
  return real;
}

function assertInside(boundary, file) {
  const real = fs.realpathSync(file);
  if (real !== boundary && !real.startsWith(boundary + path.sep)) {
    throw new Error(`refusing to write outside ${boundary}: ${file} / 拒绝写到 ${boundary} 之外：${file}`);
  }
}

function main(argv) {
  const rootAt = argv.indexOf('--root');
  const explicitRoot = rootAt !== -1;
  const root = explicitRoot ? path.resolve(argv[rootAt + 1] ?? '') : REPO_ROOT;
  const checkOnly = argv.includes('--check');
  const dryRun = argv.includes('--dry-run');
  const digestAt = argv.indexOf('--digest');
  const digest = digestAt === -1 ? null : argv[digestAt + 1];

  if (!fs.existsSync(root)) {
    console.error(`[repin] --root 不存在 / --root does not exist: ${root}`);
    return 1;
  }
  if (checkOnly) {
    if (argv.includes('--digest')) console.error('[repin] --check ignores --digest / --check 不接受 --digest');
    return check(root);
  }
  if (digest === null) {
    console.error(
      '[repin] missing --digest sha256:<64 hex> / 缺少 --digest sha256:<64 位十六进制>（或改用 --check 只读列出）',
    );
    return 1;
  }
  if (!DIGEST.test(digest)) {
    console.error(`[repin] malformed digest / 摘要格式非法: ${digest}`);
    return 1;
  }

  const { sites, errors } = survey(root);
  for (const e of errors) console.error(`  ✗ ${e}`);
  if (errors.length > 0) return 1;

  let boundary;
  try {
    if (!dryRun) boundary = writableRoot(root, explicitRoot);
  } catch (err) {
    console.error(`[repin] ${err.message}`);
    return 1;
  }

  const edits = [];
  for (const site of sites) {
    const current = new Set(site.matches.map((m) => m.digest));
    const next = site.text.replace(site.pattern, (_match, ...rest) => {
      // rest = [capture groups..., offset, input]; the table pattern has a closing-backtick group.
      // rest = [各捕获组..., offset, input]；表格正则多一个尾部反引号捕获组。
      const groups = rest.slice(0, -2);
      return `${groups[0]}${digest}${groups[1] ?? ''}`;
    });
    edits.push({ site, current, next, changed: next !== site.text });
  }

  for (const edit of edits) {
    const from = [...edit.current].join(', ');
    const state = edit.changed ? `${from} → ${digest}` : `already ${digest}`;
    const lines = edit.site.matches.map((m) => lineOf(edit.site.text, m.index)).join(', ');
    console.log(`  ${edit.site.file.padEnd(38)} ${edit.site.matches.length}  line ${lines}  ${state}`);
  }

  if (edits.every((e) => !e.changed)) {
    console.log(`\n[repin] already pinned to ${digest}; nothing written / 已是该摘要，未写入`);
    return 0;
  }
  if (dryRun) {
    console.log(`\n[repin] dry run: no file written, gate not run / dry-run：未写文件，未跑门禁`);
    return 0;
  }

  for (const edit of edits) {
    if (!edit.changed) continue;
    assertInside(boundary, edit.site.full);
    fs.writeFileSync(edit.site.full, edit.next, 'utf8');
  }
  console.log(`\n[repin] wrote ${edits.filter((e) => e.changed).length} file(s) / 已写入 ${edits.filter((e) => e.changed).length} 个文件`);

  const gate = spawnSync(process.execPath, [GATE, '--root', root], { encoding: 'utf8' });
  if (gate.stdout) process.stdout.write(gate.stdout);
  if (gate.stderr) process.stderr.write(gate.stderr);
  if (gate.status !== 0) {
    console.error(`[repin] gate failed (exit ${gate.status}) — revert or fix before committing / 门禁失败（退出 ${gate.status}），提交前请回退或修复`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) process.exitCode = main(process.argv.slice(2));
