// SPDX-License-Identifier: Apache-2.0
// CLI contract tests for the commit-message order checker: exit codes, the range, the warning/strict
// split on a single-language body, and the bare merge that must stay quiet. The fixed samples
// themselves live in `--self-test`, so they are not copied here — these tests drive the built command
// against throwaway repositories.
//
// 提交信息判据的 CLI 契约测试：退出码、区间、单语正文的「默认警告 / `--strict` 违规」两档，以及必须
// 保持安静的裸合并。固定样例本身住在 `--self-test` 里，这里不再抄一遍 —— 这些用例拿临时仓去驱动**真正
// 会跑的那个命令**。
//
// The checker itself is a vendored copy of the one in `KeelBase-Vue-Pro`; the last case asserts its
// digest against `check-commit-order.vendor.json`, so a local edit that does not move the pin is a
// failure rather than a silent second version. `sha256` is this repository's pinned digest; when
// `upstreamSha256` is also present, the copy deliberately diverges from `sourceCommit` and the
// `divergence` note says why (the not-covered exit code, 2026-12-30).
//
// 检查器本身是 `KeelBase-Vue-Pro` 那一份的 vendored 副本；最后一条用例把它的摘要对到
// `check-commit-order.vendor.json`，于是「改了本地副本却没挪 pin」是失败，而不是悄悄多出的第二个版本。
// `sha256` 是本仓钉住的摘要；当文件里同时有 `upstreamSha256` 时，说明本副本有意偏离 `sourceCommit`，
// 由 `divergence` 写明原因（未覆盖的退出码，2026-12-30）。
//
// usage: node --test scripts/check-commit-order.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveUpstreamDir, verifyPin } from './commit-order-pin.mjs'

const SCRIPT = fileURLToPath(new URL('./check-commit-order.mjs', import.meta.url))
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

const MIXED_SUBJECT = 'fix(audit): read the typed object key — 按运行时的判据读带类型对象键'
const EN_FIRST = `${MIXED_SUBJECT}\n\nEnglish prose, one paragraph.\n\n中文段落，独立成块。`
const ZH_FIRST = `${MIXED_SUBJECT}\n\n中文段落，独立成块。\n\nEnglish prose, one paragraph.`
const EN_ONLY = `${MIXED_SUBJECT}\n\nEnglish prose, one paragraph.`
const CO_AUTHORED = `${EN_FIRST}\n\nCo-Authored-By: Someone <someone@example.com>`

function git(cwd, args, env = {}) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout
}

let counter = 0

// Every commit carries exactly the message we hand it, with `--allow-empty` so the shape of the test
// does not depend on writing a file.
function commitMessage(dir, message) {
  const msgFile = path.join(dir, `.msg-${++counter}`)
  fs.writeFileSync(msgFile, message.endsWith('\n') ? message : `${message}\n`, 'utf8')
  git(dir, ['commit', '-q', '--allow-empty', '-F', msgFile])
  fs.rmSync(msgFile, { force: true })
  return git(dir, ['rev-parse', 'HEAD']).trim()
}

function makeRepo(messages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-order-'))
  git(dir, ['-c', 'init.defaultBranch=main', 'init', '-q', '.'])
  git(dir, ['config', 'user.name', 't'])
  git(dir, ['config', 'user.email', 't@t'])
  // A clean root commit, so `HEAD~1` is always a valid base and a range can be just the messages.
  commitMessage(dir, 'chore: initial commit\n\nEnglish prose, one paragraph.\n\n初始提交的中文段落。')
  for (const message of messages) commitMessage(dir, message)
  return dir
}

function run(args, cwd) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

function withRepo(messages, body) {
  const dir = makeRepo(messages)
  try {
    return body(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('--self-test passes, and it is not vacuously green', () => {
  const r = run(['--self-test'])
  assert.equal(r.status, 0, r.stdout)
  // The suite must contain cases that *do* report, or "all green" would only prove it reports nothing.
  assert.match(r.stdout, /ok\s+Chinese-first body is reported as order/)
  assert.match(r.stdout, /ok\s+a Co-Authored-By trailer is reported/)
})

test('an English-first body passes and exits 0', () =>
  withRepo([EN_FIRST], (dir) => {
    const r = run(['--base', 'HEAD~1'], dir)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.doesNotMatch(r.stdout, /\[order\]|\[interleaved\]|\[co-authored-by\]/)
  }))

// A standalone bracket token is metadata, not a third English paragraph. `3a1c1e43` was reported as
// order-late-en only because its trailing `[no-semantic-change]` was read as prose.
test('a bracket metadata line after the Chinese block does not fail', () =>
  withRepo([`${EN_FIRST}\n\n[no-semantic-change]`], (dir) => {
    const r = run(['--base', 'HEAD~1'], dir)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.doesNotMatch(r.stdout, /\[order\]|\[order-late-en\]/)
  }))

test('a Chinese-first body fails by default, and --report-only still exits 0', () =>
  withRepo([ZH_FIRST], (dir) => {
    const soft = run(['--base', 'HEAD~1', '--report-only'], dir)
    assert.equal(soft.status, 0, soft.stderr)
    assert.match(soft.stdout, /\[order\]/)

    const strict = run(['--base', 'HEAD~1'], dir)
    assert.equal(strict.status, 1, strict.stdout)
    assert.match(strict.stdout, /\[order\] FAIL/)
  }))

test('a single-language body warns by default and fails under --strict', () =>
  withRepo([EN_ONLY], (dir) => {
    const soft = run(['--base', 'HEAD~1'], dir)
    assert.equal(soft.status, 0, soft.stdout + soft.stderr)
    assert.match(soft.stdout, /\[single-language\] warn/)
    assert.match(soft.stdout, /1 warning\(s\)/)

    const strict = run(['--base', 'HEAD~1', '--strict'], dir)
    assert.equal(strict.status, 1, strict.stdout)
    assert.match(strict.stdout, /\[single-language\] FAIL/)
  }))

test('a Co-Authored-By trailer fails', () =>
  withRepo([CO_AUTHORED], (dir) => {
    const r = run(['--base', 'HEAD~1'], dir)
    assert.equal(r.status, 1, r.stdout)
    assert.match(r.stdout, /\[co-authored-by\] FAIL/)
  }))

// A bare merge has no body: it must not be reported, not even under --strict. This is the shape the
// 2026-11-20 pre-push review had to read by hand, and a checker that flags it would be noise.
test('a bare merge is not reported and does not fail', () =>
  withRepo([EN_FIRST], (dir) => {
    git(dir, ['checkout', '-q', '-b', 'feature'])
    commitMessage(dir, `${MIXED_SUBJECT}\n\nEnglish on the feature branch.\n\n特性分支上的中文。`)
    git(dir, ['checkout', '-q', 'main'])
    git(dir, ['merge', '-q', '--no-ff', 'feature', '-m', "Merge branch 'feature' into main"])
    const r = run(['--base', 'HEAD~1', '--strict'], dir)
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.doesNotMatch(r.stdout, /Merge branch/)
    assert.match(r.stdout, /skipped \(no body prose\)/)
  }))

test('only commits inside the range are judged', () =>
  withRepo([ZH_FIRST], (dir) => {
    const old = commitMessage(dir, EN_FIRST)
    // Keep the range non-empty (an empty range is "not covered", exit 4, see below): the point here is
    // that the Chinese-first commit sitting at the base is outside `old..HEAD` and is not judged.
    // 区间要保持非空（空区间 = 未覆盖、退 4，见下）：本用例要看的是「基线那笔中文在前不在区间内、不判」。
    commitMessage(dir, 'unrelated: add a note\n\nEnglish only.\n')
    const r = run(['--base', old], dir)
    assert.equal(r.status, 0, r.stdout)
    assert.doesNotMatch(r.stdout, /\[order\]/)
  }))

test('--range and --base agree, and the = spelling works', () =>
  withRepo([ZH_FIRST], (dir) => {
    const spaced = run(['--base', 'HEAD~1', '--json'], dir)
    const joined = run(['--range=HEAD~1..HEAD', '--report-only', '--json'], dir)
    assert.equal(spaced.status, 1, spaced.stdout)
    assert.deepEqual(JSON.parse(joined.stdout), JSON.parse(spaced.stdout))
  }))

test('--json prints JSON and nothing else', () =>
  withRepo([ZH_FIRST], (dir) => {
    const r = run(['--base', 'HEAD~1', '--json'], dir)
    const report = JSON.parse(r.stdout)
    assert.equal(report.violations, 1)
    assert.equal(report.findings[0].rule, 'order')
    assert.equal(report.findings[0].severity, 'violation')
  }))

// An empty range judged nothing, and calling that a clean run is the shape a pre-push reader takes as
// "the messages were checked and are fine". Exit 4 says so; `--report-only` keeps its "always 0".
//
// 空区间什么都没判，把它报成干净通过，正是推前读者会读成「信息查过了、没问题」的形状。退出 4 明说这件事；
// `--report-only` 维持「总是 0」。
test('an empty range is not covered, not a clean pass', () =>
  withRepo([EN_FIRST], (dir) => {
    const r = run(['--base', 'HEAD'], dir)
    assert.equal(r.status, 4, r.stdout)
    assert.match(r.stdout, /NOT COVERED|未覆盖/)
    assert.match(r.stdout, /0 commit\(s\) judged/)

    const json = run(['--base', 'HEAD', '--json'], dir)
    assert.equal(json.status, 4, json.stdout)
    assert.equal(JSON.parse(json.stdout).notCovered, true)

    const reportOnly = run(['--base', 'HEAD', '--report-only'], dir)
    assert.equal(reportOnly.status, 0, reportOnly.stdout)
  }))

test('a base ref that does not resolve is a usage error, never a clean pass', () => {
  const dir = makeRepo([EN_FIRST])
  try {
    // No origin in this repository: the default base cannot resolve.
    const byDefault = run([], dir)
    assert.equal(byDefault.status, 2, byDefault.stdout)
    assert.match(byDefault.stderr, /does not resolve/)

    const explicit = run(['--base', 'origin/main'], dir)
    assert.equal(explicit.status, 2)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('an unknown argument, a missing value and a triple-dot range are usage errors', () => {
  assert.equal(run(['--nope']).status, 2)
  assert.equal(run(['--base']).status, 2)
  assert.equal(run(['--range', 'HEAD~1...HEAD']).status, 2)
})

// A second copy of a checker invites drift: someone fixes the local one and the next repository keeps
// the old judgement. The pin turns that into a red — and, because the pin lives in its own file, a
// *deliberate* re-vendor shows up in the diff as two files, which is the moment to read why.
//
// The digest is over LF-normalised text. This project is developed on Windows, where a checkout can
// carry CRLF even though the index holds LF; hashing the working-tree bytes would fail for a reason
// that has nothing to do with the checker.
//
// 第二份检查器会招来漂移：有人只改本地那份，下一个仓仍用旧的判据。pin 把这件事变成红；而因为 pin 住在
// 自己的文件里，**有意** 重新 vendor 会在 diff 里显示成两个文件 —— 那正是该去看为什么的时刻。
//
// 摘要算的是归一成 LF 之后的文本。本项目在 Windows 上开发，检出可能带 CRLF 而索引里是 LF；直接哈希
// 工作树字节会因与检查器无关的原因失败。
test('the vendored checker matches its pin', () => {
  const vendor = JSON.parse(
    fs.readFileSync(new URL('./check-commit-order.vendor.json', import.meta.url), 'utf8'))
  // A recorded divergence is allowed only when it is stated: the pinned digest must differ from the
  // upstream one and the note must say why.
  // 记录在案的偏离只有写明时才允许：钉住的摘要必须与上游的不同，且备注要说出原因。
  if (vendor.upstreamSha256) {
    assert.notEqual(vendor.sha256, vendor.upstreamSha256, 'a recorded divergence must differ from the upstream digest')
    assert.ok(vendor.divergence, 'a recorded upstreamSha256 must carry the divergence note')
  }
  const normalised = fs.readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n')
  const digest = createHash('sha256').update(normalised, 'utf8').digest('hex')
  assert.equal(
    digest,
    vendor.sha256,
    `this copy no longer matches ${vendor.sourceRepo}@${vendor.sourceCommit}:${vendor.sourcePath} `
      + `(pinned digest ${vendor.sha256}); if the change is intended, re-vendor and move the pin in the `
      + 'same commit',
  )
})

// The digest above only proves what is on *this* disk. If the pin's `sourceCommit` stops existing in the
// upstream checkout — a rebase rewrites it — the local copy still hashes to the same value and this suite
// stays green while the pin names a dangling SHA. The cases below make "the commit exists, and the blob
// there is the one we pinned" a check of its own. They are written against throwaway upstream
// repositories first, so each red is proved rather than assumed.
//
// 上面的摘要只证明**这块盘上**的副本没变。若 pin 的 `sourceCommit` 在上游检出里消失了（一次 rebase 就
// 足以做到），本地副本的摘要照样对得上、套件照样绿，而 pin 已经指着一个悬空 SHA。下面这些用例把
// 「该提交存在、且那里的 blob 就是我们钉的那份」变成独立的一道检查。它们先在临时上游仓上写，红是**证**出来的，
// 不是假定的。

const digestOf = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n'), 'utf8').digest('hex')

function makeUpstreamRepo(relPath, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-order-upstream-'))
  git(dir, ['-c', 'init.defaultBranch=main', 'init', '-q', '.'])
  git(dir, ['config', 'user.name', 't'])
  git(dir, ['config', 'user.email', 't@t'])
  const file = path.join(dir, relPath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
  git(dir, ['add', relPath])
  git(dir, ['commit', '-q', '-m', 'vendor'])
  return { dir, sha: git(dir, ['rev-parse', 'HEAD']).trim() }
}

function withUpstream(relPath, content, body) {
  const up = makeUpstreamRepo(relPath, content)
  try {
    return body(up)
  } finally {
    fs.rmSync(up.dir, { recursive: true, force: true })
  }
}

const UPSTREAM_CONTENT = 'export const x = 1\n'
const PIN_SHAPE = { sourceRepo: 'x/y', sourcePath: 'scripts/check-commit-order.mjs' }

test('a sourceCommit that is not in the upstream checkout is red, never a quiet pass', () =>
  withUpstream(PIN_SHAPE.sourcePath, UPSTREAM_CONTENT, (up) => {
    const vendor = { ...PIN_SHAPE, sourceCommit: 'f'.repeat(40), sha256: digestOf(UPSTREAM_CONTENT) }
    const r = verifyPin({ vendor, upstreamDir: up.dir })
    assert.equal(r.state, 'missing-commit', r.detail)
    assert.match(r.detail, /sourceCommit/)
  }))

test('a blob behind the pinned commit must hash to the pinned digest', () =>
  withUpstream(PIN_SHAPE.sourcePath, UPSTREAM_CONTENT, (up) => {
    const vendor = { ...PIN_SHAPE, sourceCommit: up.sha, sha256: 'a'.repeat(64) }
    const r = verifyPin({ vendor, upstreamDir: up.dir })
    assert.equal(r.state, 'content-mismatch', r.detail)
    assert.match(r.detail, /sha256/)
  }))

test('a recorded divergence is checked against upstreamSha256, not the local sha256', () =>
  withUpstream(PIN_SHAPE.sourcePath, UPSTREAM_CONTENT, (up) => {
    const upstream = digestOf(UPSTREAM_CONTENT)
    const ok = verifyPin({
      vendor: { ...PIN_SHAPE, sourceCommit: up.sha, sha256: 'b'.repeat(64), upstreamSha256: upstream },
      upstreamDir: up.dir,
    })
    assert.equal(ok.state, 'ok', ok.detail)

    const bad = verifyPin({
      vendor: { ...PIN_SHAPE, sourceCommit: up.sha, sha256: 'b'.repeat(64), upstreamSha256: 'c'.repeat(64) },
      upstreamDir: up.dir,
    })
    assert.equal(bad.state, 'content-mismatch', bad.detail)
  }))

test('with no upstream checkout the pin says NOT VERIFIED, it does not pass silently', () => {
  const vendor = { ...PIN_SHAPE, sourceCommit: 'f'.repeat(40), sha256: 'a'.repeat(64) }
  const r = verifyPin({ vendor, upstreamDir: null })
  assert.equal(r.state, 'not-verified', r.detail)
  assert.match(r.detail, /NOT VERIFIED|未核/)
})

// The real pin, against the real upstream checkout when this machine has one. A missing checkout is a
// SKIP carrying the reason, so the test output says the claim was not checked — never a green line that
// reads as if it were.
//
// 真实 pin 对真实上游检出（本机有的时候）。没有检出就带理由 SKIP —— 输出明说这一条**没核过**，
// 而不是一行读起来像核过了的绿。
test('the real pin: sourceCommit resolves upstream and its blob matches the pinned digest', (t) => {
  const vendor = JSON.parse(
    fs.readFileSync(new URL('./check-commit-order.vendor.json', import.meta.url), 'utf8'))
  const upstream = resolveUpstreamDir(REPO_ROOT)
  if (!upstream) {
    t.skip(`${vendor.sourceRepo}@${vendor.sourceCommit} NOT VERIFIED — no upstream checkout found `
      + `(${process.env.KEELBASE_VUE_PRO_DIR ?? '../KeelBase-Vue-Pro'}); the pin's sourceCommit was not checked. `
      + '未核：未找到上游检出，pin 的 sourceCommit 未校验。')
    return
  }
  const r = verifyPin({ vendor, upstreamDir: upstream })
  assert.equal(r.state, 'ok', r.detail)
})
