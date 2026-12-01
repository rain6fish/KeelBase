#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Generate the Java rows of the compatibility matrix from the 4J release tags' own pins.
 *
 * The Java rows were maintained by hand. The hand table lagged a release: v0.1.22 was published on
 * 2026-11-30 while the row still named v0.1.21. The pin is already written in each tag's
 * `.github/workflows/ci.yml` (the first `ref:` under `repository: rain6fish/keelbase-contract`), so
 * this script reads it from the tag instead of asking a person to copy it.
 *
 * It owns only the top three Java rows: the latest release, `main` (unreleased), and the previous
 * release (superseded). Older rows are kept as written; a version already generated is not duplicated.
 *
 *   node scripts/sync-4j-matrix.mjs --check --4j ../KeelBase4J
 *   node scripts/sync-4j-matrix.mjs --write --4j ../KeelBase4J
 *
 * `--check` is what CI runs; `--write` updates both READMEs. Exit codes: 0 in sync, 1 differs,
 * 2 unreadable inputs (no 4J checkout, no tag, no pin, no Java rows).
 *
 * —— 中文 ——
 * 兼容矩阵的 Java 行由 4J 发布 tag 自身的 pin 生成。
 *
 * Java 行原先靠手维护。手维护的表落后过一个发布：v0.1.22 于 2026-11-30 发布，而行里仍写 v0.1.21。
 * pin 本来就写在每个 tag 的 `.github/workflows/ci.yml` 里（`repository: rain6fish/keelbase-contract`
 * 之下第一个 `ref:`），本脚本从 tag 读它，不再让人去抄。
 *
 * 它只拥有最上面三行 Java：最新发布、`main`（未发布）、上一个发布（已被取代）。更旧的行原样保留；
 * 已经生成过的版本不会重复。
 *
 *   node scripts/sync-4j-matrix.mjs --check --4j ../KeelBase4J
 *   node scripts/sync-4j-matrix.mjs --write --4j ../KeelBase4J
 *
 * CI 跑 `--check`；`--write` 更新两版 README。退出码：0 一致，1 有差异，2 输入读不出（无 4J 检出、
 * 无 tag、无 pin、无 Java 行）。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const READS = ['README.md', 'README.zh-CN.md']
const JAVA_ROW = /^\| \[`KeelBase4J`\]\(https:\/\/github\.com\/rain6fish\/KeelBase4J\)[^|]*\| `(?:v\d+\.\d+\.\d+|main)`/
const PIN_OWNER = 'repository: rain6fish/keelbase-contract'

function value(name, fallback) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim()
}

function stop(code, message) {
  const label = code === 0 ? 'OK' : code === 1 ? 'FAIL' : 'UNKNOWN'
  console.error(`${label} ${message}`)
  process.exit(code)
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('usage: node scripts/sync-4j-matrix.mjs --check|--write --4j <KeelBase4J checkout> [--root DIR]')
  process.exit(0)
}

const root = value('--root', process.cwd())
const fourj = value('--4j', process.env.KEELBASE4J_ROOT || '')
const write = process.argv.includes('--write')
if (!fourj) stop(2, 'no 4J checkout: pass --4j DIR or set KEELBASE4J_ROOT / 未给 4J 检出')

let rawTags
try {
  rawTags = run('git', ['-C', fourj, 'tag', '--list', 'v[0-9]*', '--sort=-v:refname'])
} catch (error) {
  stop(2, `cannot list 4J tags: ${error.message} / 列不出 4J 的 tag`)
}
const tags = rawTags.split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
if (tags.length === 0) stop(2, 'the 4J checkout has no release tag / 4J 检出里没有发布 tag')

function pinAt(ref) {
  let text
  try {
    text = run('git', ['-C', fourj, 'show', `${ref}:.github/workflows/ci.yml`])
  } catch (error) {
    stop(2, `cannot read ci.yml at ${ref}: ${error.message} / 读不出 ${ref} 的 ci.yml`)
  }
  const at = text.indexOf(PIN_OWNER)
  if (at < 0) stop(2, `${ref}: no "${PIN_OWNER}" block in ci.yml / ${ref} 的 ci.yml 里没有该 block`)
  const m = text.slice(at).match(/\n\s*ref:\s*(v\d+\.\d+\.\d+)/)
  if (!m) stop(2, `${ref}: no contract ref after the repository line / ${ref}: repository 行之后没有 ref`)
  return m[1]
}

const latest = tags[0]
const previous = tags[1]
const pins = { [latest]: pinAt(latest), main: pinAt('HEAD') }
if (previous) pins[previous] = pinAt(previous)

function generatedRows(lang) {
  const link = '[`KeelBase4J`](https://github.com/rain6fish/KeelBase4J)'
  const rows = []
  if (lang === 'en') {
    rows.push(`| ${link} (Java) | \`${latest}\` | **${pins[latest]}** — vendored snapshot, taken from the contract repository |`)
    rows.push(`| ${link} (Java) | \`main\`, **unreleased** | **${pins.main}** — vendored snapshot, taken from the contract repository |`)
    if (previous) {
      rows.push(`| ${link} (Java) | \`${previous}\`, superseded | **${pins[previous]}** — vendored snapshot, taken from the contract repository |`)
    }
  } else {
    rows.push(`| ${link}（Java） | \`${latest}\` | **${pins[latest]}**——vendor 快照，取自契约仓 |`)
    rows.push(`| ${link}（Java） | \`main\`，**未发布** | **${pins.main}**——vendor 快照，取自契约仓 |`)
    if (previous) {
      rows.push(`| ${link}（Java） | \`${previous}\`，已被取代 | **${pins[previous]}**——vendor 快照，取自契约仓 |`)
    }
  }
  return rows
}

function versionOf(row) {
  const cells = row.split('|').map((s) => s.trim())
  const m = cells[2]?.match(/`(v\d+\.\d+\.\d+)`|`main`/)
  return m ? m[1] || 'main' : null
}

let failed = false
for (const file of READS) {
  const lang = file.includes('zh-CN') ? 'zh' : 'en'
  const full = path.join(root, file)
  let text
  try {
    text = fs.readFileSync(full, 'utf8')
  } catch (error) {
    stop(2, `cannot read ${file}: ${error.message} / 读不出 ${file}`)
  }
  const lines = text.split('\n')
  const indexes = []
  lines.forEach((line, i) => {
    if (JAVA_ROW.test(line)) indexes.push(i)
  })
  if (indexes.length < 2) stop(2, `${file}: fewer than two Java rows / ${file} 里 Java 行少于两行`)
  const start = indexes[0]
  const end = indexes[indexes.length - 1]
  if (end - start + 1 !== indexes.length) {
    stop(2, `${file}: the Java rows are not contiguous / ${file} 里的 Java 行不连续`)
  }

  const current = lines.slice(start, end + 1)
  const generated = generatedRows(lang)
  const take = new Set([latest, 'main', previous].filter(Boolean))
  const preserved = current.filter((row) => {
    const v = versionOf(row)
    return v !== null && !take.has(v)
  })
  const next = generated.concat(preserved)

  if (current.join('\n') === next.join('\n')) {
    console.log(`[4j-matrix] OK — ${file}: ${latest} / main / ${previous ?? '(no previous)'}`)
    continue
  }

  failed = true
  if (write) {
    lines.splice(start, current.length, ...next)
    fs.writeFileSync(full, lines.join('\n'), 'utf8')
    console.log(`[4j-matrix] wrote ${file}`)
  } else {
    console.error(`[4j-matrix] ${file} differs from the 4J pins (${latest} ${pins[latest]}, main ${pins.main}${previous ? `, ${previous} ${pins[previous]}` : ''}):`)
    for (const row of current) console.error(`  - ${row}`)
    for (const row of next) console.error(`  + ${row}`)
  }
}

if (failed && !write) {
  stop(1, 'the Java matrix rows do not match the 4J release pins — run --write / Java 矩阵行与 4J 发布 pin 不一致：跑 --write')
}

stop(0, `Java matrix rows are generated from ${latest} / main${previous ? ` / ${previous}` : ''}`)
