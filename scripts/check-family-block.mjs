#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * The "KeelBase family" section is generated, and this verifies that the copy in this repository
 * still matches the stamp it was generated with.
 *
 * Each marked region carries `sha256:` of its own body on its BEGIN line. The body comes from
 * `docs/ecosystem.md` in the main repository, so every copy in every repository is byte-identical —
 * which means this file can verify its own repository with no sibling checkout and no network access.
 * That matters: CI checks out one repository, and the family's repositories are on different hosts.
 *
 * This file is itself generated — an identical copy lives in each repository of the family, and the
 * main repository's sync script keeps the copies byte-identical. Run it anywhere; it only ever reads
 * the READMEs at the root of the repository it sits in.
 *
 * 「KeelBase 家族」段是生成的，本脚本校验本仓里那一份是否仍与生成时的戳相符。
 *
 * 每个标记区在 BEGIN 行带自身内容的 `sha256:`。内容来自主仓的 `docs/ecosystem.md`，故各仓里的每一份都
 * 逐字节一致——于是本文件能在**不检出兄弟仓、不联网**的前提下校验本仓。这一点很要紧：CI 只检出本仓，
 * 而家族各仓分布在不同主机上。
 *
 * 本文件自身也是生成的——每个仓里都有一份完全相同的副本，由主仓的同步脚本保持逐字节一致。在任何仓里
 * 都能跑；它只读自己所在仓根目录下的 README。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `--root` exists for the regression tests, which drive the gate against throwaway trees.
// `--root` 供回归测试使用 —— 它拿一次性目录树驱动本闸。
const rootFlag = process.argv.indexOf('--root');
const ROOT = rootFlag === -1 ? DEFAULT_ROOT : path.resolve(process.argv[rootFlag + 1] ?? DEFAULT_ROOT);
const CANDIDATES = ['README.md', 'README.zh-CN.md'];

const BEGIN = '<!-- BEGIN keelbase-family:';
const REGION_RE =
  /<!-- BEGIN keelbase-family:([a-z]{2}) sha256:([0-9a-f]{64}) -->\n([\s\S]*?)\n<!-- END keelbase-family:\1 -->/g;

const failures = [];
let files = 0;
let regions = 0;

for (const file of CANDIDATES) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) continue;
  files += 1;

  const text = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  let found = 0;

  for (const m of text.matchAll(REGION_RE)) {
    found += 1;
    regions += 1;
    const [, region, stamp, body] = m;
    const actual = crypto.createHash('sha256').update(body, 'utf8').digest('hex');
    if (actual !== stamp) {
      failures.push(
        `${file}：「KeelBase 家族」段 :${region} 已被手改` +
          `（标记 ${stamp.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…）`,
      );
    }
  }

  if (found === 0) {
    failures.push(
      text.includes(BEGIN)
        ? `${file}：标记行缺 sha256 戳，需跑一次同步 / region present but unstamped — run the sync script`
        : `${file}：找不到「KeelBase 家族」标记区 / no family-block region found`,
    );
  } else {
    // A malformed BEGIN (bad stamp, mismatched END tag, extra spacing) is invisible to REGION_RE.
    // Count the raw markers so one well-formed region next to a broken one cannot hide the break.
    // 格式坏掉的 BEGIN（戳不对、END 标签不匹配、多余空格）匹配不上 REGION_RE；数一遍原始标记，
    // 免得一个正常区域把旁边坏掉的那个盖住。
    const declared = text.split(BEGIN).length - 1;
    if (declared !== found) {
      failures.push(
        `${file}：${declared - found} 个标记区无法解析（戳格式或 END 标签不匹配）/ unparseable region(s)`,
      );
    }
  }
}

// No README at all means nothing was verified — a trimmed checkout must not read as "all stamps match".
// 一个 README 都没有 = 什么都没校验 —— 裁剪过的检出不能被读成「戳全部相符」。
if (files === 0) {
  failures.push(
    '这个仓根下找不到任何 README —— 本闸什么都没检查，不算通过 / no README at the repository root, so nothing was checked',
  );
}

if (failures.length > 0) {
  console.error(`\n[family-block] ${failures.length} 处 / ${failures.length} problem(s):\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(`\n这一段是生成的：改主仓的 docs/ecosystem.md，再跑同步脚本——不要手改本仓 README 里那一段。`);
  console.error(`This section is generated: edit docs/ecosystem.md in the main repository and sync.\n`);
  process.exit(1);
}

console.log(`[family-block] ${files} 个 README、${regions} 个标记区，戳全部相符 ✓`);
