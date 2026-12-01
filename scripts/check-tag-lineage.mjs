#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Check that a release tag is on main, matches the two release manifests, and that
 * its commit ran a green CI.
 *
 * A tag cannot be taken back, and it can be cut from a branch commit that never
 * reached main, or from a commit whose CI never ran — v1.22.0 was both until its
 * release line was merged. A tag can also name a version the artifacts inside do
 * not: v1.5.1 was tagged while both package.json files still read 1.5.0. This runs
 * on every tag push and fails before any consumer can treat the tag as a release.
 *
 *   node scripts/check-tag-lineage.mjs --tag v1.4.0 --main origin/main --workflow CI
 *
 * Exit codes
 *   0  the tag is on main, matches both package.json files, and has a green CI run
 *   1  the tag is not on main, does not match a package.json version, or has no green CI run
 *   2  the check cannot read its inputs (no tag, no ancestry, no gh, no package.json)
 *
 * —— 中文 ——
 * 检查发布 tag 是否在 main 上、是否与两个发布清单一致、其提交是否有绿的 CI。
 *
 * tag 收不回来，而它可以打在从未进 main 的分支提交上，或打在 CI 从未跑过的提交上——
 * v1.22.0 在发布线并入 main 之前两者都占。tag 也可能写着产物里没有的版本：v1.5.1
 * 打 tag 时两个 package.json 仍写 1.5.0。本检查在每次 tag 推送时运行，任何消费方
 * 把它当发布之前，先让它失败。
 *
 *   node scripts/check-tag-lineage.mjs --tag v1.4.0 --main origin/main --workflow CI
 *
 * 退出码
 *   0  tag 在 main 上、与两个 package.json 一致，且其提交有一次已完成、成功的 CI
 *   1  tag 不在 main 上、与 package.json 版本不一致，或其提交没有绿的 CI
 *   2  输入读不出（无 tag、无祖先关系、无 gh、无 package.json）
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

function value(name, fallback) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8' }).trim()
}

// Test-only seam: KEELBASE_TAG_LINEAGE_GH names a Node script run instead of `gh`, so
// scripts/check-tag-lineage.test.mjs can answer without network or a real `gh`. Production never sets
// it, and unset means `gh` itself is what runs — the default is unchanged.
// 仅测试用：KEELBASE_TAG_LINEAGE_GH 指向一个替代 `gh` 的 Node 脚本，使测试无需联网或真 `gh` 即可作答。
// 生产环境从不设置它；未设置时跑的就是 `gh` 本身 —— 默认行为不变。
function runGh(args) {
  const fixture = process.env.KEELBASE_TAG_LINEAGE_GH
  return fixture ? run(process.execPath, [fixture, ...args]) : run('gh', args)
}

function stop(code, message) {
  const label = code === 0 ? 'OK' : code === 1 ? 'FAIL' : 'UNKNOWN'
  console.error(`${label} ${message}`)
  process.exit(code)
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('usage: node scripts/check-tag-lineage.mjs --tag <tag> [--main origin/main] [--workflow CI] [--root DIR]')
  process.exit(0)
}

const root = value('--root', process.cwd())
const tag = value('--tag', process.env.GITHUB_REF_NAME || '')
if (!tag) stop(2, 'no --tag and GITHUB_REF_NAME is unset / 未给 --tag，且 GITHUB_REF_NAME 为空')

let commit
try {
  commit = run('git', ['-C', root, 'rev-parse', '--verify', `${tag}^{commit}`])
} catch {
  stop(2, `no such tag: ${tag} / 没有这个 tag：${tag}`)
}

const main = value('--main', (() => {
  try {
    run('git', ['-C', root, 'rev-parse', '--verify', 'origin/main'])
    return 'origin/main'
  } catch {
    return 'main'
  }
})())

try {
  run('git', ['-C', root, 'merge-base', '--is-ancestor', commit, main])
} catch (error) {
  if (error.status === 1) {
    stop(1, `${tag} (${commit.slice(0, 12)}) is not on ${main} — tag a commit that is on main / ${tag} 不在 ${main} 上：请给 main 上的提交打 tag`)
  }
  stop(2, `cannot read ancestry of ${commit} against ${main}: ${error.message} / 读不出 ${commit} 与 ${main} 的祖先关系`)
}

// The tag names a version; the two runtime authorities must agree with it. This is checked before
// `gh`: a tag whose manifests carry another version is wrong on its own, and consulting CI for it
// would only obscure that.
// tag 指一个版本；两个运行时权威源必须与它一致。这一步放在 `gh` 之前：清单写着别的版本的 tag 本身
// 就是错的，再去问 CI 只会把这件事盖住。
const MANIFESTS = ['package.json', 'Server-NestJS/package.json']
for (const rel of MANIFESTS) {
  let version
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')).version
  } catch (error) {
    stop(2, `cannot read ${rel}: ${error.message} / 读不出 ${rel}`)
  }
  if (!version) stop(2, `no version in ${rel} / ${rel} 里没有 version`)
  if (`v${version}` !== tag) {
    stop(
      1,
      `tag ${tag} does not match ${rel} version ${version} — bump both manifests before tagging / ` +
        `${tag} 与 ${rel} 的版本 ${version} 不一致：打 tag 前先把两个清单 bump 到该版本`,
    )
  }
}

const workflow = value('--workflow', 'CI')
let raw
try {
  raw = runGh(['run', 'list', '--commit', commit, '--workflow', workflow, '--limit', '20', '--json', 'status,conclusion'])
} catch (error) {
  stop(2, `cannot read CI runs for ${commit}: ${error.message} / 读不出 ${commit} 的 CI 运行记录`)
}

let runs
try {
  runs = JSON.parse(raw)
} catch {
  stop(2, 'gh returned unreadable JSON / gh 返回的 JSON 读不出')
}

if (!runs.some((r) => r.status === 'completed' && r.conclusion === 'success')) {
  stop(1, `no completed successful ${workflow} run for ${commit} — push main, wait for CI, then tag / ${commit} 没有已完成且成功的 ${workflow} 运行：先推 main、等 CI 绿，再打 tag`)
}

stop(0, `${tag} = ${commit.slice(0, 12)} is on ${main} and has a green ${workflow} run / ${tag} 在 ${main} 上，且有绿的 ${workflow} 运行`)
