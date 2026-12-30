// SPDX-License-Identifier: Apache-2.0
/**
 * The vendored-checker pin is only worth something if the commit it names is still there upstream, with
 * the same file in it. Hashing the local copy proves neither: a rebase upstream rewrites `sourceCommit`,
 * the local copy keeps its digest, and the suite stays green over a dangling SHA.
 *
 * This module answers three questions against a local upstream checkout, in this order:
 *
 *   1. does `sourceCommit` resolve to a commit? (`git cat-file -e <sha>^{commit}`)
 *   2. does `sourcePath` exist at that commit? (`git cat-file blob <sha>:<path>`)
 *   3. does that blob, LF-normalised, hash to what the pin claims? (`upstreamSha256` when a divergence
 *      is recorded, else `sha256`)
 *
 * It reads local objects only — no remote calls. With no upstream checkout the answer is
 * `not-verified`, which callers must surface (a SKIP with the reason), never fold into a pass.
 *
 * 只有 pin 点名的提交仍在上游、且其中那份文件与我们钉的一致，这条 pin 才有意义。只哈希本地副本两者都证不
 * 了：上游一次 rebase 改写 `sourceCommit`，本地副本摘要不变，套件就对着一枚悬空 SHA 继续绿。
 *
 * 本模块向本地上游检出问三件事，按序：
 *
 *   1. `sourceCommit` 能否解析成提交？（`git cat-file -e <sha>^{commit}`）
 *   2. 该提交下 `sourcePath` 是否存在？（`git cat-file blob <sha>:<path>`）
 *   3. 那个 blob 归一成 LF 后，摘要是否等于 pin 声明的值？（记录了偏离时用 `upstreamSha256`，否则 `sha256`）
 *
 * 只读**本地对象**，不发远程请求。没有上游检出时答复 `not-verified`，调用方必须把它呈现出来（带理由的
 * SKIP），绝不能折成通过。
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const UPSTREAM_ENV = 'KEELBASE_VUE_PRO_DIR'

export function resolveUpstreamDir(root) {
  const override = process.env[UPSTREAM_ENV]
  const dir = override ? path.resolve(override) : path.resolve(root, '..', 'KeelBase-Vue-Pro')
  return fs.existsSync(dir) ? dir : null
}

function git(dir, args) {
  return spawnSync('git', ['-C', dir, ...args], { encoding: 'buffer' })
}

export function verifyPin({ vendor, upstreamDir }) {
  const pinned = `${vendor.sourceRepo}@${vendor.sourceCommit}:${vendor.sourcePath}`

  if (!upstreamDir || !fs.existsSync(upstreamDir)) {
    return {
      state: 'not-verified',
      detail: `NOT VERIFIED: no upstream checkout (${process.env[UPSTREAM_ENV] ?? '../KeelBase-Vue-Pro'}), `
        + `so ${pinned} was not checked. 未核：无上游检出，未校验 ${pinned}。`,
    }
  }

  const commit = git(upstreamDir, ['cat-file', '-e', `${vendor.sourceCommit}^{commit}`])
  if (commit.status !== 0) {
    return {
      state: 'missing-commit',
      detail: `sourceCommit ${vendor.sourceCommit} does not resolve to a commit in ${upstreamDir} `
        + `(${vendor.sourceRepo}). The pin points at a dangling SHA — re-vendor and move the pin. `
        + `sourceCommit 在上游检出里解析不出提交，pin 指向悬空 SHA —— 须重新 vendor 并挪 pin。`,
    }
  }

  const blob = git(upstreamDir, ['cat-file', 'blob', `${vendor.sourceCommit}:${vendor.sourcePath}`])
  if (blob.status !== 0) {
    return {
      state: 'missing-path',
      detail: `${vendor.sourcePath} does not exist at ${vendor.sourceCommit} in ${upstreamDir}. `
        + `该提交下找不到这个文件。`,
    }
  }

  const digest = createHash('sha256')
    .update(blob.stdout.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex')
  const expected = vendor.upstreamSha256 ?? vendor.sha256
  if (digest !== expected) {
    return {
      state: 'content-mismatch',
      detail: `${vendor.sourceCommit}:${vendor.sourcePath} hashes to ${digest}, but the pin says ${expected} `
        + `(sha256${vendor.upstreamSha256 ? ', compared against upstreamSha256' : ''}). `
        + `上游 blob 摘要与 pin 不符。`,
    }
  }

  return { state: 'ok', detail: `${pinned} — commit exists, blob digest ${digest} matches the pin.` }
}
