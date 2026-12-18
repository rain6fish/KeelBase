// SPDX-License-Identifier: Apache-2.0

/**
 * Reverse-proof for scripts/sync-4j-matrix.mjs (node:test, zero dependencies).
 *
 * The generator reads the contract pin from each 4J release tag. These cases copy the real READMEs
 * into a temporary root and build a throwaway 4J checkout with four tags, so the formatting and the
 * row ownership are exercised without touching this repository. The fixture's open-line pin is read
 * from the real README, so a tag/pin bump needs no edit here; whether those rows match the live 4J
 * head is the separate `--check --4j` step's job.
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
 * 生成器从每个 4J 发布 tag 读契约 pin。下列用例把真实 README 复制到临时根，并造一个带四个 tag 的
 * 临时 4J 检出，于是格式与「哪些行归生成器所有」都被跑到，又不碰本仓。fixture 的未发布行 pin 读自
 * 真实 README，故抬 tag/pin 不必改这里；这些行是否与 4J 当时的头部一致，归 `--check --4j` 那步管。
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

const JAVA_ROW =
  /^\| \[`KeelBase4J`\]\([^)]*\)[^|]*\| `([^`]+)`[^|]*\| \*\*(v\d+\.\d+\.\d+)\*\*/gm

// The fixture follows the three rows the generator owns in the real README, so a tag/pin bump needs
// no edit here; only a change to the row shape does.
// fixture 跟随真实 README 里生成器拥有的三行，故抬 tag/pin 不必改这里；只有行形状变化才要改。
const JAVA_ROWS = [...readFileSync(join(REPO, 'README.md'), 'utf8').matchAll(JAVA_ROW)].map((m) => ({
  version: m[1],
  pin: m[2],
}))
const latestRow = JAVA_ROWS[0]
const openRow = JAVA_ROWS[1]
const previousRow = JAVA_ROWS[2]
assert.ok(latestRow && openRow && previousRow, 'README.md names fewer than three Java rows')
assert.equal(openRow.version, 'main', 'README.md row 2 is not the 4J `main` row')

const commit = (message) => {
  git(['-C', fourj, 'add', '--', '.github/workflows/ci.yml'])
  git(['-C', fourj, 'commit', '-q', '--allow-empty', '-m', message])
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
  const tagAt = (tag, pin, message) => {
    writePin(pin)
    commit(message)
    git(['-C', fourj, 'tag', tag])
  }
  tagAt('v0.1.20', 'v1.20.0', 'older pin')
  tagAt(previousRow.version, previousRow.pin, 'previous pin')
  tagAt(latestRow.version, latestRow.pin, 'latest pin')
  writePin(openRow.pin)
  commit('open the next line on the README pin')
})

after(() => {
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('the real READMEs match the 4J pins — 真实 README 与 4J pin 一致', () => {
  const r = runGate('--check')
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.ok(
    r.stdout.includes(`OK — README.md: ${latestRow.version} / main / ${previousRow.version}`),
    r.stdout,
  )
})

test('a wrong pin in one row is red and is printed — 某行写错 pin 时判红并打印', () => {
  const file = join(root, 'README.md')
  const original = readFileSync(file, 'utf8')
  const oldRow = `| \`${previousRow.version}\`, superseded | **${previousRow.pin}** — vendored snapshot`
  const wrongRow = `| \`${previousRow.version}\`, superseded | **v9.9.9** — vendored snapshot`
  const text = original.replace(oldRow, wrongRow)
  assert.notEqual(text, original, 'the wrong-pin fixture did not match the previous Java row')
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
