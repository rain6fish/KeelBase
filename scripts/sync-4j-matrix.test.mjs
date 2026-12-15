// SPDX-License-Identifier: Apache-2.0

/**
 * Reverse-proof for scripts/sync-4j-matrix.mjs (node:test, zero dependencies).
 *
 * The generator reads the contract pin from each 4J release tag. These cases copy the real READMEs
 * into a temporary root and build a throwaway 4J checkout with three tags, so the formatting and the
 * row ownership are exercised without touching this repository. The fixture's open-line pin is read
 * from the real README, so a pin bump needs no edit here; whether that pin matches the live 4J head
 * is the separate `--check --4j` step's job.
 *
 * Covered:
 *   0  the real READMEs match the fake 4J pins                 → exit 0
 *   1  one Java row names a pin the tag does not carry          → exit 1, prints the row
 *   0  --write repairs it, and a second --check is green        → exit 0
 *
 * Run: node --test scripts/sync-4j-matrix.test.mjs
 *
 * —— 中文 ——
 * `scripts/sync-4j-matrix.mjs` 的反向证明（node:test，零依赖）。
 *
 * 生成器从每个 4J 发布 tag 读契约 pin。下列用例把真实 README 复制到临时根，并造一个带三个 tag 的
 * 临时 4J 检出，于是格式与「哪些行归生成器所有」都被跑到，又不碰本仓。fixture 的未发布行 pin 读自
 * 真实 README，故抬 pin 不必改这里；这个 pin 是否与 4J 当时的头部一致，归 `--check --4j` 那步管。
 *
 * 覆盖：
 *   0  真实 README 与假 4J 的 pin 一致                         → 退出 0
 *   1  某一 Java 行写了 tag 里没有的 pin                       → 退出 1，打印该行
 *   0  --write 修好，再跑一次 --check 为绿                     → 退出 0
 *
 * 运行：node --test scripts/sync-4j-matrix.test.mjs
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '..')
const SCRIPT = join(HERE, 'sync-4j-matrix.mjs')

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.test',
  GIT_COMMITTER_NAME: 'fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.test',
}

let workDir
let root
let fourj

const git = (args) => {
  const r = spawnSync('git', args, { encoding: 'utf8', env: GIT_ENV })
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout.trim()
}

const workflow = (pin) =>
  [
    'name: fixture',
    'jobs:',
    '  conformance:',
    '    steps:',
    '      - name: Check out the contract',
    '        uses: actions/checkout@v5',
    '        with:',
    '          repository: rain6fish/keelbase-contract',
    `          ref: ${pin}`,
    '      - run: echo done',
    '',
  ].join('\n')

const writePin = (pin) => {
  mkdirSync(join(fourj, '.github', 'workflows'), { recursive: true })
  writeFileSync(join(fourj, '.github', 'workflows', 'ci.yml'), workflow(pin), 'utf8')
}

const OPEN_ROW = /^\| \[`KeelBase4J`\]\([^)]*\)[^|]*\| `main`[^|]*\| \*\*(v\d+\.\d+\.\d+)\*\*/m

const readOpenPin = () => {
  const m = readFileSync(join(REPO, 'README.md'), 'utf8').match(OPEN_ROW)
  assert.ok(m, 'README.md names no pin on the 4J `main` row')
  return m[1]
}

const commit = (message) => {
  git(['-C', fourj, 'add', '--', '.github/workflows/ci.yml'])
  git(['-C', fourj, 'commit', '-q', '-m', message])
}

const runGate = (...extra) =>
  spawnSync(process.execPath, [SCRIPT, '--root', root, '--4j', fourj, ...extra], { encoding: 'utf8' })

before(() => {
  workDir = mkdtempSync(join(tmpdir(), 'kb-4j-matrix-'))
  root = join(workDir, 'main')
  mkdirSync(root)
  copyFileSync(join(REPO, 'README.md'), join(root, 'README.md'))
  copyFileSync(join(REPO, 'README.zh-CN.md'), join(root, 'README.zh-CN.md'))

  fourj = join(workDir, 'KeelBase4J')
  git(['init', '-q', '-b', 'main', fourj])
  writePin('v1.23.0')
  commit('v0.1.21 pin')
  git(['-C', fourj, 'tag', 'v0.1.21'])
  writePin('v1.24.0')
  commit('v0.1.22 pin')
  git(['-C', fourj, 'tag', 'v0.1.22'])
  writePin(readOpenPin())
  commit('open the next line on the README pin')
  git(['-C', fourj, 'tag', 'v0.1.23'])
})

after(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('the real READMEs match the 4J pins — 真实 README 与 4J pin 一致', () => {
  const r = runGate('--check')
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stdout, /OK — README\.md: v0\.1\.23 \/ main \/ v0\.1\.22/)
})

test('a wrong pin in one row is red and is printed — 某行写错 pin 时判红并打印', () => {
  const file = join(root, 'README.md')
  const text = readFileSync(file, 'utf8').replace(
    '| `v0.1.22`, superseded | **v1.24.0** — vendored snapshot',
    '| `v0.1.22`, superseded | **v9.9.9** — vendored snapshot',
  )
  writeFileSync(file, text, 'utf8')
  const r = runGate('--check')
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stderr, /\*\*v9\.9\.9\*\*/)
})

test('--write repairs the row and the next check is green — --write 修好后再查为绿', () => {
  const w = runGate('--write')
  assert.equal(w.status, 0, `${w.stdout}\n${w.stderr}`)
  const r = runGate('--check')
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
})
