#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * A release may only claim contract capabilities that have an implementer.
 *
 * On 2026-10-31 the membership change on the contract repository's `main` (`7a250e5`: v3 of
 * `audit-chain-verification` and `audit-action-report`, adding `tableIds` / `verifiedIds` /
 * `unverifiedIds` / `unaccounted`) was parked until the Java runtime can answer those fields. Two
 * releases since then were cut from the previous tag instead of `main`'s tip precisely to keep the
 * capability out. The rule lived only in prose and in what people remembered: nothing failed a release
 * that claimed it anyway. This gate is that failure.
 *
 * Criteria, each one falsifiable from the tree itself:
 *
 *   C1. The pin commit is reachable on the contract remote (`git ls-remote`). A pin nobody can fetch
 *       is a claim about a tree that may not exist elsewhere; an unreadable remote is UNVERIFIED. When
 *       the only unverifiable criteria are the two remote reads, the run exits 4 — not a pass and not a
 *       verdict on the tree; a release reader treats it as a non-pass all the same.
 *   C2. Both READMEs name the same contract version on the `main` row, that version is a tag in the
 *       contract checkout, and the tag is on the remote.
 *   C3. The pin sits on that tag or descends from it. If it descends, the commits it adds must not
 *       carry a capability that is still parked — pinning `main`'s tip over a parked capability is
 *       how the membership change reached this repository's snapshot on 2026-11-04.
 *   C4. The claimed version descends from the previous release tag: a release is a release line, not
 *       an arbitrary commit that happens to carry a version name.
 *   C5. Every capability whose schema is present in the claimed tree (or in the pin's tree) has an
 *       implementer: the Java vendored snapshot carries the same schema, and one Java source file
 *       declares every field the schema requires. A claimed capability with no implementer is red.
 *
 * The capability list below is the single source of truth; adding a parked capability means adding an
 * entry with its decision. The wording of the decision is evidence, not decoration: a reader of a red
 * run must be able to see why the capability is parked and what would unpark it.
 *
 * 发布只能声称**有实现方**的契约能力。
 *
 * 2026-10-31，契约仓 `main` 上的成员性改动（`7a250e5`：`audit-chain-verification` 与
 * `audit-action-report` 的 v3，新增 `tableIds` / `verifiedIds` / `unverifiedIds` / `unaccounted`）
 * 被压到 Java 运行时能回答这些字段为止。此后两次发布都从上一个 tag 切出、而不是从 `main` 末端切，
 * 正是为了把这能力挡在外面。这条规矩此前只活在散文与记忆里：一个照样声称它的发布**不会失败**。
 * 本闸就是那次失败。
 *
 * 判据逐条可反向证伪：
 *
 *   C1. pin 提交在契约远端可达（`git ls-remote`）。谁也取不到的 pin，是对一棵可能不存在于别处的树
 *       的声称；远端读不出是**未核验**。当全部未核验只来自两处远端读取时，整体退出 4 —— 既不是通过，
 *       也不是对这棵树的判决；发布侧读者照样把它当作非 PASS。
 *   C2. 两版 README 的 `main` 行写着同一个契约版本，该版本是契约检出里的 tag，且该 tag 在远端。
 *   C3. pin 落在该 tag 上、或由它派生。若由它派生，多出来的提交不得携带仍在暂缓中的能力 ——
 *       把 `main` 末端钉进来，正是成员性改动在 2026-11-04 进入本仓快照的方式。
 *   C4. 声称的版本由上一个发布 tag 派生：发布是一条发布线，不是一个恰好带着版本名的任意提交。
 *   C5. 凡是 schema 出现在声称树（或 pin 树）里的能力，都必须有实现方：Java vendored 快照带着同一份
 *       schema，且有一个 Java 源文件声明了该 schema 要求的全部字段。声称了却没有实现方的能力 = 红。
 *
 * 下面的能力清单是单一真源；新增一条暂缓能力 = 加一条带裁决原文的条目。裁决原文是**证据**、不是装饰：
 * 读到红的人必须能看见这能力为何暂缓、以及什么才能解冻它。
 *
 * Usage / 用法:
 *   node scripts/check-contract-release-gate.mjs [--root <dir>] [--contract <dir>] [--java <dir>] [--java-ref <ref>]
 *   Default contract: <root>/Server-NestJS/specs/protocol; default Java: ../KeelBase4J or $KEELBASE_JAVA_REPO.
 *   默认契约目录：<root>/Server-NestJS/specs/protocol；默认 Java 仓：../KeelBase4J 或 $KEELBASE_JAVA_REPO。
 *
 * Exit / 退出码:
 *   0 — every criterion holds. / 判据全过。
 *   1 — a criterion was judged and found false, or a local dependency is missing (contract checkout,
 *       release tags, Java checkout). / 有判据判了不过，或缺本地依赖（契约检出、发布 tag、Java 检出）。
 *   4 — nothing was judged false, and the only unverifiable criteria were the remote reads. Not a pass:
 *       the release precheck, CI and release-gate.sh all treat any non-zero as a failure.
 *       / 没有判据被判不过，且全部未核验只来自远端读取。不是通过：发布预检、CI 与 release-gate.sh
 *       都把任何非零当作失败。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_SUB = 'Server-NestJS/specs/protocol';
const READMES = ['README.md', 'README.zh-CN.md'];
const JAVA_SNAPSHOT_DIR = 'conformance/vectors';
const GIT_TIMEOUT_MS = 30_000;

/**
 * Capabilities that are claimed by a schema in the contract tree and must therefore be implemented.
 * Adding one is deliberate: it is the whole registry, not a sample.
 *
 * Scope is the parked-capability registry, not every capability the contract claims. An entry asserts
 * that the Java runtime must answer the field. Capabilities the consumer runtime itself produces are
 * not entries: `audit-payload` v4's `claim_release` action (AW-16) is written by
 * `write-claim-decision.service.ts` and its sample is checked by `wire-schema.spec.ts`; registering it
 * here would probe Java for a field Java is not meant to declare, turning a correct tree red.
 *
 * 由契约树里的 schema 声称、因而必须有实现方的能力。新增一条是**有意**的动作：这里是全部登记，不是抽样。
 *
 * 这里是**暂缓能力**登记表，不是契约声称的全部能力。一条登记即「Java 运行时必须答得出该字段」。
 * 由消费方运行时自己产出的能力不登记：`audit-payload` v4 的 `claim_release` 动作（AW-16）由
 * `write-claim-decision.service.ts` 写入、样例由 `wire-schema.spec.ts` 校验；登记它等于向 Java 追问
 * 一个它本就不该声明的字段，会把一棵正确的树判红。
 */
const CAPABILITIES = [
  {
    id: 'audit-membership-v3',
    title: 'audit-chain-verification v3 / audit-action-report v3 publish membership',
    decision:
      '2026-10-31 (main repo 0816d423): parked until the Java runtime answers tableIds / verifiedIds / unverifiedIds with a consistency test. v1.17.0 and v1.18.0 were cut from the previous tag to keep it out.',
    decisionZh:
      '2026-10-31（主仓 0816d423）裁决：暂缓，直到 Java 运行时答得出 tableIds / verifiedIds / unverifiedIds 并有一致性测试。v1.17.0 与 v1.18.0 都从上一个 tag 切出以避开它。',
    schemas: [
      {
        path: 'schemas/v3/audit-chain-verification.schema.json',
        fields: ['tableIds', 'verifiedIds', 'unverifiedIds'],
      },
      {
        path: 'schemas/v3/audit-action-report.schema.json',
        fields: ['tableIds', 'verifiedIds', 'unverifiedIds', 'unaccounted'],
      },
    ],
  },
];

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = argv[++i];
    else if (arg === '--contract') opts.contract = argv[++i];
    else if (arg === '--java') opts.java = argv[++i];
    else if (arg === '--java-ref') opts.javaRef = argv[++i];
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/check-contract-release-gate.mjs [--root <dir>] [--contract <dir>] [--java <dir>] [--java-ref <ref>]');
      console.log('用法：node scripts/check-contract-release-gate.mjs [--root <目录>] [--contract <目录>] [--java <目录>] [--java-ref <ref>]');
      process.exit(0);
    } else {
      console.error(`[contract-release-gate] unknown argument: ${arg}`);
      console.error(`[contract-release-gate] 未知参数：${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

function git(cwd, args) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = (r.stdout ?? '').trim();
  const stderr = (r.stderr ?? '').trim();
  if (r.error) {
    return { ok: false, status: null, stdout, stderr: r.error.message };
  }
  return { ok: r.status === 0, status: r.status, stdout, stderr };
}

/** `git cat-file -e <rev>:<path>` — whether the tree at `rev` carries that blob. 该 rev 的树里是否带这个 blob。 */
function treeHas(contract, rev, file) {
  return git(contract, ['cat-file', '-e', `${rev}:${file}`]).ok;
}

/**
 * Whether the schema at `rev` actually declares the capability's fields. The parked capability is
 * identified by its fields, not by a path: the contract's v3 Action Report now carries R-10b's
 * `readingKinds` instead, and a path-only test would report a capability that is no longer claimed
 * there. A schema that cannot be parsed falls back to a word scan, so an unreadable shape is not
 * silently read as «not claimed».
 *
 * 判断该 rev 的 schema 是否真的声明了能力的字段。暂缓能力的身份是**字段**，不是路径：契约的 v3
 * Action Report 现在承载 R-10b 的 `readingKinds`，只按路径判断会报出一个早已不在那里声称的能力。
 * 解析不了的 schema 退回按词扫描，故读不出的形状不会被悄悄读成「未声称」。
 */
function schemaDeclaresFields(contract, rev, schema) {
  if (!treeHas(contract, rev, schema.path)) return false;
  const blob = git(contract, ['show', `${rev}:${schema.path}`]);
  if (!blob.ok) return false;
  try {
    const parsed = JSON.parse(blob.stdout);
    const props = parsed && typeof parsed === 'object' ? parsed.properties : null;
    if (props && typeof props === 'object') {
      return schema.fields.every((f) => Object.prototype.hasOwnProperty.call(props, f));
    }
  } catch {
    // Not JSON: fall through to the word scan. / 不是 JSON：退回按词扫描。
  }
  return schema.fields.every((f) => new RegExp(`\\b${f}\\b`).test(blob.stdout));
}

const failures = [];
const notes = [];
// Criteria that could not be judged because a dependency was missing (no contract checkout, unreadable
// remote, no Java checkout). They never pass — a release must not ship a claim nobody can verify — but the
// closing block names them apart from the criteria that were actually judged and found false, so a reader
// of the last lines can tell "the tree is wrong" from "this machine could not look".
//
// The remote reads are tracked apart from the rest because they are the one outage that says nothing about
// the tree: when every unverifiable criterion is a remote read and nothing was judged false, the run exits
// 4 (not covered) rather than 1. A missing local dependency stays 1 — this machine can fix it, and a gate
// that quietly degraded to "not covered" would hide C5 on any machine without the Java checkout. Every
// release consumer (release-gate.sh, CI, the precheck) still reads any non-zero as a failure.
//
// 因**缺依赖**而判不了的判据（契约检出不在、远端读不出、Java 检出不在）。它们永不通过 —— 发布不得带上
// 一个谁也核验不了的声称 —— 但收尾块把它们与「真判了、且不过」的判据分开点名，于是只读最后几行的人也能
// 分清「树错了」与「这台机器看不了」。
//
// 远端读取单独记一类，因为它是唯一一种「对这棵树什么也没说」的故障：当全部未核验都来自远端读取、且没有
// 判据被判不过时，整体退出 4（未覆盖）而不是 1。缺本地依赖仍退 1 —— 这台机器修得了它，而一道悄悄降级成
// 「未覆盖」的闸会让任何没装 Java 检出的机器看不见 C5。发布侧读者（release-gate.sh、CI、预检）照样把
// 任何非零当作失败。
const unverifiable = [];
const unverifiableRemote = [];

function pass(id, title, evidence = []) {
  console.log(`✓ ${id} ${title}`);
  for (const e of evidence) console.log(`    · ${e}`);
}

function fail(id, title, evidence = [], advice = []) {
  console.log(`✗ ${id} ${title}`);
  for (const e of evidence) console.log(`    · ${e}`);
  for (const a of advice) console.log(`  → ${a}`);
  failures.push(`${id} ${title}`);
}

function unverified(id, title, why, advice = [], kind = 'dependency') {
  unverifiable.push(id);
  if (kind === 'remote') unverifiableRemote.push(id);
  fail(id, `${title} —— 无法核验 / UNVERIFIED`, [why], advice);
}

function readReadmeVersion(root) {
  const found = [];
  for (const file of READMES) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) {
      found.push({ file, version: null, why: '文件不存在 / file missing' });
      continue;
    }
    const text = fs.readFileSync(full, 'utf8');
    const line = text.split('\n').find((l) => l.includes('`main`') && l.includes('KeelBase'));
    if (!line) {
      found.push({ file, version: null, why: '找不到 `main` 行 / no `main` row' });
      continue;
    }
    const m = line.match(/\*\*(v\d+\.\d+\.\d+)\*\*/);
    found.push({ file, version: m ? m[1] : null, why: m ? '' : '`main` 行里没有 **vX.Y.Z**' });
  }
  return found;
}

function parseVersion(v) {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function readRemote(contract) {
  const url = git(contract, ['remote', 'get-url', 'origin']);
  if (!url.ok) {
    // A checkout that cannot even name a remote is a defect in this clone, not an outage: it stays a
    // failure, never "not covered".
    // 连远端都点不出来的检出是本克隆的缺陷，不是断网：它仍是失败，不会变成「未覆盖」。
    return { ok: false, kind: 'dependency', why: '契约检出没有 `origin` 远端 / the contract checkout has no `origin` remote' };
  }
  const r = git(contract, ['ls-remote', 'origin']);
  if (!r.ok) {
    return { ok: false, kind: 'remote', why: `git ls-remote origin 失败：${r.stderr || `exit ${r.status}`}` };
  }
  const refs = r.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, ref] = line.split('\t');
      return { sha, ref };
    });
  return { ok: true, url: url.stdout, refs };
}

/** Commit a remote tag resolves to; annotated tags are read through their peeled line. 远端 tag 指向的提交；附注 tag 读 `^{}` 行。 */
function remoteTagCommit(remote, tag) {
  const plain = remote.refs.find((r) => r.ref === `refs/tags/${tag}`);
  if (!plain) return null;
  const peeled = remote.refs.find((r) => r.ref === `refs/tags/${tag}^{}`);
  return { object: plain.sha, commit: peeled ? peeled.sha : plain.sha };
}

function refsNamingCommit(remote, sha) {
  // `HEAD` is a symbolic alias of the default branch; it names the commit but tells a reader nothing.
  // `HEAD` 是默认分支的符号别名；它能指明提交，却对读者毫无信息。
  return remote.refs.filter((r) => r.sha === sha && r.ref !== 'HEAD').map((r) => r.ref);
}

/** Fields declared together in one Java file — a DTO that carries the capability, not scattered mentions. 同一 Java 文件里一起声明的字段 —— 承载该能力的 DTO，而不是散落各处的提及。 */
function javaImplementation(javaRepo, javaRef, fields) {
  const first = fields[0];
  const hits = git(javaRepo, ['grep', '-l', '-F', '-e', first, javaRef, '--', '*.java']);
  if (hits.status === null || hits.status > 1) {
    return { ok: false, error: hits.stderr || `git grep exit ${hits.status}`, files: [], missing: fields };
  }
  if (hits.status === 1) {
    return { ok: false, files: [], missing: fields };
  }
  // `git grep <pattern> <rev>` prefixes every path with `<rev>:`. Strip it before reading the blob.
  // `git grep <pattern> <rev>` 会给每条路径加 `<rev>:` 前缀；读 blob 前先剥掉。
  const prefix = `${javaRef}:`;
  const files = hits.stdout
    .split('\n')
    .filter(Boolean)
    .map((f) => (f.startsWith(prefix) ? f.slice(prefix.length) : f));
  const missingByFile = [];
  for (const file of files) {
    const text = git(javaRepo, ['show', `${javaRef}:${file}`]);
    if (!text.ok) continue;
    const missing = fields.filter((f) => !new RegExp(`\\b${f}\\b`).test(text.stdout));
    if (missing.length === 0) return { ok: true, files, file, missing: [] };
    missingByFile.push(`${file} 缺 ${missing.join(', ')}`);
  }
  return { ok: false, files, missing: fields, detail: missingByFile };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const root = path.resolve(opts.root ?? ROOT);
  const contract = path.resolve(opts.contract ?? path.join(root, CONTRACT_SUB));
  const javaRepo = path.resolve(
    opts.java ?? process.env.KEELBASE_JAVA_REPO ?? path.join(root, '..', 'KeelBase4J'),
  );

  console.log('[contract-release-gate] 契约成员性发版闸 / contract membership release gate');
  console.log(`  consumer / 消费方: ${root}`);
  console.log(`  contract / 契约:   ${contract}`);
  console.log(`  java / 实现方:     ${javaRepo}`);
  console.log('');

  if (!git(contract, ['rev-parse', '--show-toplevel']).ok) {
    unverified(
      'C0',
      '契约检出可读',
      `${contract} 不是 git 检出 / not a git checkout`,
      ['git submodule update --init Server-NestJS/specs/protocol'],
    );
    return finish();
  }

  const pin = git(contract, ['rev-parse', 'HEAD']);
  if (!pin.ok) {
    unverified('C1', 'pin 在远端可达', '读不出契约检出的 HEAD / cannot read the contract HEAD');
    return finish();
  }

  // Tags in a CI submodule checkout arrive without the tag refs (actions/checkout fetches the pin only).
  // A shallow checkout also lacks the ancestry `tag --merged` needs, so it is unshallowed — the same
  // fallback `check-contract-matrix.mjs` uses. A fetch that still leaves a tag missing is reported below.
  // CI 的 submodule 检出不带 tag ref（actions/checkout 只取 pin）。浅检出还缺 `tag --merged` 需要的
  // 祖先历史，故先 unshallow —— 与 `check-contract-matrix.mjs` 同一套兜底。取完仍缺的 tag 由下面如实报告。
  const shallow = git(contract, ['rev-parse', '--is-shallow-repository']).stdout === 'true';
  git(contract, ['fetch', '--tags', ...(shallow ? ['--unshallow'] : []), 'origin']);

  const remote = readRemote(contract);

  // ── C1 — the pin is reachable on the remote ────────────────────────────────
  if (!remote.ok) {
    unverified('C1', 'pin 在远端可达', remote.why, [
      'git -C Server-NestJS/specs/protocol remote -v',
      'git -C Server-NestJS/specs/protocol fetch --tags origin',
    ], remote.kind);
  } else {
    // Prefer a tag in the evidence: the pin is normally a release, and `refs/heads/release/...` says
    // less to a reader even when it points at the same commit.
    // 证据里优先给 tag：pin 通常是发布，`refs/heads/release/...` 即便指向同一提交，对读者也说明得更少。
    const named = refsNamingCommit(remote, pin.stdout).sort((a, b) =>
      (a.startsWith('refs/tags/') ? 0 : 1) - (b.startsWith('refs/tags/') ? 0 : 1),
    );
    if (named.length === 0) {
      fail(
        'C1',
        'pin 在远端可达',
        [
          `pin ${pin.stdout.slice(0, 12)} 不在 ${remote.url} 的任何 ref 上 / the pin appears on no remote ref`,
          '推 pin 所属的 tag 或分支，再重跑 / push the tag or branch that carries the pin, then re-run',
        ],
      );
    } else {
      pass('C1', 'pin 在远端可达', [`pin ${pin.stdout.slice(0, 12)} = ${named[0]}`]);
    }
  }

  // ── C2 — READMEs agree, and name a tag that exists locally and remotely ────
  const readmeVersions = readReadmeVersion(root);
  const claims = readmeVersions.map((r) => r.version);
  let claimed = null;
  if (claims.some((v) => !v)) {
    fail(
      'C2',
      'README 两版一致、且写着一个契约 tag',
      readmeVersions.map((r) => `${r.file}: ${r.version ?? r.why}`),
      ['在两版 README 的 `main` 行写上 **vX.Y.Z** / name **vX.Y.Z** on both `main` rows'],
    );
  } else if (new Set(claims).size !== 1) {
    fail(
      'C2',
      'README 两版一致、且写着一个契约 tag',
      readmeVersions.map((r) => `${r.file}: ${r.version}`),
      ['把两版 README 改成同一个版本 / make both READMEs name the same version'],
    );
  } else {
    claimed = claims[0];
  }

  let claimCommit = null;
  if (claimed) {
    const localTag = git(contract, ['rev-parse', '--verify', `refs/tags/${claimed}^{commit}`]);
    if (!localTag.ok) {
      fail(
        'C2',
        'README 两版一致、且写着一个契约 tag',
        [`README 声称 ${claimed}，但契约检出里没有这个 tag / no such tag in the contract checkout`],
        ['git -C Server-NestJS/specs/protocol fetch --tags origin'],
      );
      claimed = null;
    } else {
      claimCommit = localTag.stdout;
      if (!remote.ok) {
        unverified('C2', 'README 声称的 tag 在远端', remote.why, [], remote.kind);
      } else {
        const remoteTag = remoteTagCommit(remote, claimed);
        if (!remoteTag) {
          fail(
            'C2',
            'README 声称的 tag 在远端',
            [`${claimed} 只在本地，远端没有 / local only, absent from ${remote.url}`],
            [`git -C Server-NestJS/specs/protocol push origin refs/tags/${claimed}`],
          );
        } else if (remoteTag.commit !== claimCommit) {
          fail(
            'C2',
            'README 声称的 tag 在远端',
            [`本地 ${claimed} = ${claimCommit.slice(0, 12)}，远端 = ${remoteTag.commit.slice(0, 12)}`],
          );
        } else {
          pass('C2', 'README 两版一致、且写着一个远端 tag', [`${claimed} = ${claimCommit.slice(0, 12)}`]);
        }
      }
    }
  }

  // ── C3 — the pin sits on that tag, or descends from it without dragging parked work in ──
  if (claimCommit) {
    // The release baseline is read the way a tagger reads it. A tree whose tags cannot be resolved is
    // UNVERIFIED: "no baseline" is not the same as "a baseline that happens to be the right one".
    // The baseline is the highest release tag the pin descends from — ancestry plus version sort. Not
    // `git describe`: its depth is a commit-date-ordered heuristic, so a commit dated earlier than its
    // parent can make it name an older tag (2026-11-13).
    // 发布基线按打 tag 的人读法来读。解析不出 tag 的树是**未核验**：「没有基线」不等于「基线恰好是对的」。
    // 基线取 pin 祖先中版本号最高的发布 tag —— 用祖先关系加版本排序，而不是 `git describe`：
    // 它的 depth 是按提交日期遍历的启发式，提交日期早于父提交时会把更旧的 tag 说成最近的（2026-11-13）。
    const baseline = git(contract, ['tag', '--merged', pin.stdout, '--list', 'v[0-9]*', '--sort=-v:refname']);
    const baselineTag = baseline.ok ? baseline.stdout.split('\n').filter(Boolean)[0] : '';
    if (!baseline.ok || !baselineTag) {
      unverified(
        'C3',
        'pin 落在声称的版本线上',
        `git tag --merged 读不出发布基线 / cannot read the release baseline: ${baseline.stderr || 'no release tag is an ancestor of the pin'}`,
        ['git -C Server-NestJS/specs/protocol fetch --tags origin'],
      );
    } else {
      const baselineLine = `git tag --merged = ${baselineTag}`;
      const descends = git(contract, ['merge-base', '--is-ancestor', claimCommit, pin.stdout]);
      const ahead = git(contract, ['rev-list', '--count', `${claimCommit}..${pin.stdout}`]);
      // `merge-base --is-ancestor` answers 1 for "not an ancestor" and >1 for a malfunction; only the
      // latter is UNVERIFIED. Conflating them would report the real failure as an unreadable tree.
      // `--is-ancestor` 以 1 回答「不是祖先」、以 >1 表示故障；只有后者是**未核验**。混为一谈会把真实的
      // 失败说成「树读不出」。
      if (descends.status === null || descends.status > 1 || !ahead.ok) {
        unverified(
          'C3',
          'pin 落在声称的版本线上',
          descends.stderr || '算不出 tag 与 pin 的祖先关系 / cannot resolve ancestry',
        );
      } else if (descends.status === 1) {
        fail(
          'C3',
          'pin 落在声称的版本线上',
          [baselineLine, `pin ${pin.stdout.slice(0, 12)} 不在 ${claimed}（${claimCommit.slice(0, 12)}）的线上`],
          [`把 README 改成 pin 的 tag，或把 pin 移回 ${claimed} / name the pin's tag, or move the pin back`],
        );
      } else {
        const aheadCount = Number(ahead.stdout) || 0;
        if (aheadCount === 0) {
          pass('C3', 'pin 落在声称的版本线上', [baselineLine, `pin = ${claimed}`]);
        } else {
          const dragged = [];
          for (const cap of CAPABILITIES) {
            for (const schema of cap.schemas) {
              const pinHas = treeHas(contract, pin.stdout, schema.path);
              const claimHas = treeHas(contract, claimCommit, schema.path);
              if (pinHas && !claimHas && schemaDeclaresFields(contract, pin.stdout, schema)) {
                dragged.push(`${cap.id}: ${schema.path}`);
              }
            }
          }
          if (dragged.length > 0) {
            fail(
              'C3',
              'pin 落在声称的版本线上',
              [
                baselineLine,
                `pin 领先 ${claimed} 有 ${aheadCount} 个提交，且把暂缓能力拖进了快照 / ${aheadCount} ahead, carrying parked capability:`,
                ...dragged,
              ],
              [
                `把 pin 移回 ${claimed} / move the pin back to ${claimed}`,
                '或先实现该能力、再发布 / or implement the capability before releasing it',
              ],
            );
          } else {
            pass('C3', 'pin 落在声称的版本线上', [
              baselineLine,
              `pin 领先 ${claimed} ${aheadCount} 个提交，未引入暂缓能力`,
            ]);
          }
        }
      }
    }
  }

  // ── C4 — the release line descends from the previous release tag ───────────
  if (claimCommit) {
    const tagsOut = git(contract, ['tag', '--list', 'v*', '--sort=version:refname']);
    const tags = tagsOut.ok ? tagsOut.stdout.split('\n').filter(Boolean) : [];
    const claimedV = parseVersion(claimed);
    const previous = tags
      .map((t) => ({ t, v: parseVersion(t) }))
      .filter((x) => x.v && claimedV && compareVersion(x.v, claimedV) < 0)
      .pop();
    if (!tagsOut.ok) {
      unverified('C4', '发布基线是上一个发布 tag', tagsOut.stderr || '读不出 tag 列表');
    } else if (!previous) {
      pass('C4', '发布基线是上一个发布 tag', [`${claimed} 是最早的 tag —— 无上一条基线可核 / first tag, nothing to compare`]);
    } else {
      const based = git(contract, ['merge-base', '--is-ancestor', previous.t, claimCommit]);
      if (based.ok) {
        const onRemote = remote.ok ? remoteTagCommit(remote, previous.t) : null;
        const evidence = [`${previous.t} 是 ${claimed} 的祖先 / ${previous.t} is an ancestor of ${claimed}`];
        if (remote.ok && !onRemote) {
          fail(
            'C4',
            '发布基线是上一个发布 tag',
            [...evidence, `上一条基线 ${previous.t} 不在远端 / previous baseline absent from the remote`],
            [`git -C Server-NestJS/specs/protocol push origin refs/tags/${previous.t}`],
          );
        } else {
          pass('C4', '发布基线是上一个发布 tag', evidence);
        }
      } else if (based.status === 1) {
        fail(
          'C4',
          '发布基线是上一个发布 tag',
          [`${claimed} 不是从 ${previous.t} 切出的 / ${claimed} does not descend from ${previous.t}`],
          ['从上一个 tag 基线切发布线，再打 tag / cut the release from the previous tag, then tag it'],
        );
      } else {
        unverified('C4', '发布基线是上一个发布 tag', based.stderr || `git merge-base exit ${based.status}`);
      }
    }
  }

  // ── C5 — every claimed capability has an implementer ───────────────────────
  if (claimCommit) {
    const claimedCapabilities = [];
    for (const cap of CAPABILITIES) {
      let pathPresent = false;
      for (const schema of cap.schemas) {
        const declaresClaim =
          treeHas(contract, claimCommit, schema.path) &&
          schemaDeclaresFields(contract, claimCommit, schema);
        const declaresPin =
          treeHas(contract, pin.stdout, schema.path) &&
          schemaDeclaresFields(contract, pin.stdout, schema);
        if (declaresClaim || declaresPin) {
          claimedCapabilities.push({
            cap,
            schema,
            where: declaresClaim ? `${claimed} 的契约树` : 'pin 的树（C3 已记）',
          });
        } else if (
          treeHas(contract, claimCommit, schema.path) ||
          treeHas(contract, pin.stdout, schema.path)
        ) {
          pathPresent = true;
        }
      }
      if (!claimedCapabilities.some((c) => c.cap === cap)) {
        notes.push(
          pathPresent
            ? `${cap.id}: 路径存在但未声明其字段 —— 不是该能力 / path present but it does not declare the capability's fields, not claimed`
            : `${cap.id} 不在本版契约树里 —— 未声称 / not present in ${claimed}, not claimed`,
        );
      }
    }

    if (claimedCapabilities.length === 0) {
      pass('C5', '声称的能力都有实现方', ['本版契约树不声称任何登记在册的能力 / no registered capability is claimed']);
    } else if (!git(javaRepo, ['rev-parse', '--show-toplevel']).ok) {
      unverified(
        'C5',
        '声称的能力都有实现方',
        `${javaRepo} 不是 git 检出 / not a git checkout — the capability cannot be verified`,
        [
          'git clone https://github.com/rain6fish/KeelBase4J ../KeelBase4J',
          '或设 KEELBASE_JAVA_REPO 指向同级检出 / or point KEELBASE_JAVA_REPO at the sibling checkout',
        ],
      );
    } else {
      const javaRef =
        opts.javaRef ?? (git(javaRepo, ['rev-parse', '--verify', 'main']).ok ? 'main' : 'HEAD');
      const problems = [];
      const evidence = [`Java 读取的 ref = ${javaRef}`];
      for (const { cap, schema, where } of claimedCapabilities) {
        const snapshotPath = path.posix.join(JAVA_SNAPSHOT_DIR, schema.path);
        const snapshot = git(javaRepo, ['cat-file', '-e', `${javaRef}:${snapshotPath}`]).ok;
        const impl = javaImplementation(javaRepo, javaRef, schema.fields);
        if (snapshot && impl.ok) {
          evidence.push(
            `${cap.id} / ${schema.path} —— 声称位置：${where}；Java 快照有该 schema；${impl.file} 声明了全部字段（${schema.fields.join(', ')}）`,
          );
        } else {
          const why = [];
          why.push(`能力 ${cap.id} 声称位置：${where}；Java 没有实现 / claimed, but Java has no implementation`);
          why.push(`schema: ${schema.path}`);
          why.push(
            snapshot
              ? `Java 快照：有 ${snapshotPath}`
              : `Java 快照：缺 ${snapshotPath} / missing from the vendored snapshot`,
          );
          if (impl.ok) {
            why.push(`Java 实现：${impl.file} 声明了全部字段`);
          } else if (impl.error) {
            why.push(`Java 实现：无法核验 / UNVERIFIED —— ${impl.error}`);
          } else if (impl.files.length === 0) {
            why.push(`Java 实现：*.java 里查无 ${schema.fields.join(' / ')} / no Java file declares these fields`);
          } else {
            why.push(
              `Java 实现：含 ${schema.fields[0]} 的文件里没有一份同时含全部字段 / no file carries all fields`,
              ...(impl.detail ?? []).map((d) => `  - ${d}`),
            );
          }
          why.push(`裁决 / decision: ${cap.decision}`);
          why.push(`裁决（中文）: ${cap.decisionZh}`);
          problems.push(why);
        }
      }
      if (problems.length > 0) {
        fail('C5', '声称的能力都有实现方', [...evidence, ...problems.flat()], [
          '去掉声称，或先实现该能力并加一致性测试 / drop the claim, or implement it with a consistency test',
        ]);
      } else {
        pass('C5', '声称的能力都有实现方', evidence);
      }
    }
  }

  for (const n of notes) console.log(`  · ${n}`);
  return finish();
}

function finish() {
  console.log('');
  if (failures.length > 0) {
    const judged = failures.length - unverifiable.length;
    // Nothing was judged false, and every unverifiable criterion is a remote read: this run has no verdict
    // on the tree. Exit 4 says exactly that. Any judged failure, or any missing local dependency, keeps
    // exit 1 — see the comment above `unverifiable`.
    // 没有判据被判不过，且全部未核验都是远端读取：这次运行对树没有任何判决，退出 4 正是这个意思。
    // 只要有一条判了不过、或缺了本地依赖，仍是退出 1 —— 见 `unverifiable` 上方的注释。
    const onlyRemote = judged === 0 && unverifiable.length > 0 && unverifiable.length === unverifiableRemote.length;
    if (onlyRemote) {
      console.error(
        `[contract-release-gate] NOT VERIFIED —— ${unverifiable.length} 条判据无法核验：${unverifiable.join('、')}（远端读不出；没有任何判据被判不过）\n` +
          `    NOT VERIFIED — ${unverifiable.length} unverifiable (${unverifiable.join(', ')}): the remote could not be read and no criterion was judged false. ` +
          'Exit 4 is neither a pass nor a verdict on the tree; every release reader treats it as a non-pass.',
      );
      for (const f of failures) console.error(`  ○ ${f}`);
      process.exit(4);
    }
    const classLine =
      unverifiable.length > 0
        ? `（其中 ${judged} 条判了不过，${unverifiable.length} 条无法核验：${unverifiable.join('、')} —— 缺依赖时它们不判树，但也**不放行**）\n` +
          `    (${judged} judged and failed, ${unverifiable.length} unverifiable: ${unverifiable.join(', ')} — a missing dependency is not a pass either)`
        : '（全部是判了不过 / every one was judged and failed）';
    console.error(`[contract-release-gate] FAIL —— ${failures.length} 条判据未过 ${classLine}`);
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log('[contract-release-gate] PASS —— 判据全过 / all criteria hold');
  process.exit(0);
}

main();
