#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
/**
 * `--worktree` exists because the committed range is the only thing CI can see, but the local run is the
 * look taken *before* a push: a semantic source edited but not yet committed is invisible to
 * `git diff <base>...HEAD`, so the local gate would report PASS on a tree that fails CI minutes later. The
 * flag is opt-in so the gate's default output and exit code stay exactly as they were; the local npm
 * script passes it, CI does not. A working-tree hit cannot be exempted by the trailer — there is no commit
 * to carry it — so the message says to commit (with the contract pin or the trailer) and re-run.
 *
 * 单源规则执行化闸（roadmap CE-1 C1）：**触及 tool/治理/审计/事件语义的实现改动，须同批落契约** ——
 * 即「先落契约再改代码」（CE-1 L3）。「落契约」在**契约出仓前**= 改本仓 `specs/protocol/` 内的向量/金样本/schema；
 * **出仓后**= 契约仓先提交、**本仓同批推进子模块指针**（本仓能观测到的契约动作就这一个，详见 CONTRACT_DIRS 注释）。
 *
 * 只检查机器可判定的「语义源实现文件」；语义清单保守（高信号），宁少报：
 * 命中语义源实现变更、但本批无任何 `specs/protocol` / `schemas` 变更 → 提示并 exit 1；
 * 纯重构/注释/无契约影响的改动可用提交信息 trailer `[no-semantic-change]` 显式豁免（评审可见）。
 *
 * 用法（cd Server-NestJS）：
 *   node scripts/check-semantic-single-source.mjs --base <ref>   # 与 <ref>...HEAD 比对
 *   node scripts/check-semantic-single-source.mjs --base <ref> --worktree  # 再并上工作树未提交改动
 *   node scripts/check-semantic-single-source.mjs --files "a b"  # 直接给变更文件（CI/测试）
 *   node scripts/check-semantic-single-source.mjs --list         # 打印语义源/契约目录清单
 * 无可用 base（首推/shallow/无 git）→ 跳过（exit 0），不误伤。**带 `--worktree` 时不跳过**：base 缺席
 * 只说明已提交区间看不见，工作树仍在眼前 —— 本地那一跑改判未提交改动（2026-12-29 空转封堵）。
 *
 * `--worktree` 的理由：已提交区间是 CI 唯一看得见的东西，而本地这一跑是**推送之前**看的那一眼 ——
 * 语义源改了但还没提交时，`git diff <base>...HEAD` 看不见它，本地闸于是对一棵几分钟后会让 CI 红的树报 PASS。
 * 该开关默认关闭，故闸的默认输出与退出码一字不变；本地 npm 脚本带上它，CI 不带。工作树命中**不能**用
 * trailer 豁免（没有提交可承载它），故提示写的是「先提交 —— 带契约指针或 trailer —— 再复跑」。
 */
import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..'); // Server-NestJS/scripts → 仓库根

/**
 * Semantic-source implementation files (prefix match, relative to the repo root): a change here implies a
 * change to protocol / governance / audit / event semantics, so the contract must move in the same batch.
 *
 * Membership rule — a file is listed only when it **owns** a semantic the contract records: a named
 * vocabulary, a canonical payload, or a wire shape. Readers, projections of already-recorded state,
 * aggregators, label maps, parsers of persisted text, pure helpers and type re-exports stay out: changing
 * them cannot require a contract change, and listing them would make ordinary refactors demand the
 * exemption trailer.
 *
 * 语义源实现文件（前缀匹配，相对仓库根）：改这里即暗示协议/治理/审计/事件语义变了，契约须同批变更。
 *
 * 收录口径 —— 只有当文件**拥有**契约记录的那份语义（具名词表、canonical 载荷或 wire 形状）时才列入。
 * 读取侧、对已记录状态的投影、聚合、标签映射、对已落库文本的解析、纯助手与类型再导出都不收：改它们
 * 不可能要求契约变更，收进来只会让正常重构被迫带豁免 trailer。
 */
const SEMANTIC_SOURCES = [
  'Server-NestJS/src/common/audit-chain/',       // canonical/hash/HMAC（审计链算法）
  'Server-NestJS/src/common/wire-schema/',       // wire Schema 实现
  'Server-NestJS/src/ai/interfaces/tool.interface.ts', // R0-R5 风险级 + 策略表
  // 业务事件命名（语义）
  'Server-NestJS/src/ai/audit/ai-business-event.ts',
  // governance-shared/services/ — swept 2026-10-25; contract-owning files only —
  // 2026-10-25 逐文件核过，只收拥有契约语义的文件。
  'Server-NestJS/src/governance-shared/services/audit-evidence.service.ts', // audit-evidence/5 package and /6 evidence-root formats + action report, whose schema names this file as its source — 证据包 /5 与证据根 /6 格式与 Action Report（其 schema 点名本文件为来源）
  'Server-NestJS/src/governance-shared/services/audit.service.ts', // audit action/outcome vocabulary (frozen by ai-audit-log-outcome-v1) + chain write — 审计 action/outcome 词表（由 ai-audit-log-outcome-v1 冻结）与链写入
  'Server-NestJS/src/governance-shared/services/effect-chain.ts', // side-effect chain canonical payload: which columns the contract's hash covers — 副作用链 canonical 载荷：契约哈希覆盖哪些列
  'Server-NestJS/src/governance-shared/services/effect-composition.ts', // declared shape of a multi-table write: `ToolResult.data.effects[]` decides which rows share one compensation group — 复合写声明的形状：`ToolResult.data.effects[]` 决定哪些行同属一个补偿组
  'Server-NestJS/src/governance-shared/services/effect-projection.ts', // API-visible effect `status` (executed/revoked/revoking_external/revoke_failed) + `revocable` — 对外可见的副作用 `status`（四值冻结）与 `revocable`
  'Server-NestJS/src/governance-shared/services/effect-revoke.ts', // revoke state machine: the writes that set `revokeStatus` (revoked/compensating/revoke_failed) — 撤销状态机：写 `revokeStatus` 三值的那一处
  'Server-NestJS/src/governance-shared/services/governance-policy.service.ts', // governance policy + gate modes (auto/confirm/approval) — 治理策略与门控档位
  'Server-NestJS/src/governance-shared/services/revoke-class.ts', // KB-6 撤销档位（单源；tool.interface 再导出）
  'Server-NestJS/src/governance-shared/services/tool-metadata.ts', // single source of tool business-event names; the listed ai-business-event.ts derives from it — 工具业务事件名单源；已收录的 ai-business-event.ts 由它派生
];

/**
 * 契约真源（任一命中即视为「已落契约」）。两条各管一种形态：
 *
 * 1. `Server-NestJS/specs/protocol/`（**尾斜杠 = 前缀匹配**）—— 覆盖目录内的向量/金样本/schema。这是契约
 *    还在树内时的形态。
 * 2. `Server-NestJS/specs/protocol`（**裸路径 = 精确匹配**）—— **子模块指针本身**。契约出仓后（2026-09-21 起），
 *    本仓能观测到的契约动作就是**指针前进**，而指针变更在 `git diff --name-only` 里正是这条裸路径、
 *    **不以尾斜杠形式出现** —— 只写第 1 条时它匹配不上。
 *
 * 为什么第 2 条非有不可：另一个门 `contract-not-edited-here` **禁止本仓直接改该目录内的文件**，故拆仓后
 * 「已落契约」只剩指针这一条路。缺了它，语义源一改就必然红——**且是假红**（契约其实已随指针落过）。
 * 2026-09-24 实证：一次只碰 `tool.interface.ts` + 指针前进的批次被判 FAIL。
 */
const CONTRACT_DIRS = [
  'Server-NestJS/specs/protocol/', // 目录内文件（向量/金样本/schema）——契约在树内的形态
  'Server-NestJS/specs/protocol', // 子模块指针——契约出仓后本仓唯一的契约动作
];

const EXEMPT_TRAILER = '[no-semantic-change]';

function parseArgs(argv) {
  const out = { base: null, files: null, list: false, worktree: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') out.base = argv[++i];
    else if (a === '--files') out.files = argv[++i];
    else if (a === '--list') out.list = true;
    else if (a === '--worktree') out.worktree = true;
  }
  return out;
}

function changedFiles(base) {
  const range = base ? `${base}...HEAD` : 'HEAD~1...HEAD';
  try {
    return execSync(`git diff --name-only ${range}`, { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return null; // 无可用 base（首推/shallow）→ 跳过
  }
}

/**
 * Staged + unstaged edits against HEAD — what the committed range cannot show. Both listings are needed:
 * a staged submodule-pointer move (`--cacheinfo 160000`) has no working-tree counterpart, so plain
 * `git diff HEAD` reports it as deleted again and drops it, while `git diff --cached HEAD` keeps it.
 * Untracked files are not listed: they enter the index as soon as they are `git add`-ed, which a commit
 * requires anyway.
 * 相对 HEAD 的已暂存 + 未暂存改动 —— 已提交区间看不见的那部分。两条清单都要：已暂存的子模块指针前进
 * （`--cacheinfo 160000`）没有工作树对应物，单用 `git diff HEAD` 会把它当「又删了」丢掉，而
 * `git diff --cached HEAD` 留得住它。未跟踪文件未列入：`git add` 之后它就进索引，而提交本来就要 add。
 */
function uncommittedFiles() {
  const run = (args) => {
    try {
      return execSync(`git diff --name-only ${args}`, { cwd: ROOT, encoding: 'utf8' })
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  };
  return [...new Set([...run('HEAD'), ...run('--cached HEAD')])];
}

/**
 * 本批（`base...HEAD`）全部提交信息。**必须扫全区间**：changedFiles 取的是整批 diff，
 * 若只看 HEAD 一条，多提交 PR 里把 trailer 放在非头提交会被静默忽略 → 硬门禁假红。
 * 无 base（`--files` 直给/首推）→ 退化为 HEAD 一条。
 */
function rangeMessages(base) {
  const range = base ? `${base}...HEAD` : '-1';
  try {
    return execSync(`git log ${range} --pretty=%B`, { cwd: ROOT, encoding: 'utf8' });
  } catch {
    return '';
  }
}

function isUnder(file, dirOrFile) {
  return dirOrFile.endsWith('/') ? file.startsWith(dirOrFile) : file === dirOrFile;
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.list) {
    console.log('语义源实现（变更需同批契约）:');
    for (const s of SEMANTIC_SOURCES) console.log('  - ' + s);
    console.log('契约真源目录（任一变更即满足）:');
    for (const c of CONTRACT_DIRS) console.log('  - ' + c);
    return 0;
  }

  let files;
  let uncommitted = [];
  let baseMissing = false;
  if (args.files != null) {
    files = args.files.split(/[\s,]+/).filter(Boolean);
  } else {
    files = changedFiles(args.base);
    if (files == null) {
      // No usable base (first push / shallow / base ref missing). CI can only skip — there is not even
      // a HEAD to compare. The local run asked for `--worktree`, though, and the uncommitted tree is
      // still right there: skipping it would make the pre-push look read nothing at all. Fall back to
      // the working tree alone.
      //
      // 无可用 base（首推 / shallow / base ref 不存在）。CI 只能跳过 —— 那时连可比对的 HEAD 都没有。
      // 但本地这一跑带了 `--worktree`，未提交的树就在眼前：整段跳过等于推送前那一眼什么都没看。
      // 故退化为只看工作树。
      if (!args.worktree) {
        console.log('[semantic-single-source] 无可用 base（首推/shallow）→ 跳过');
        return 0;
      }
      console.log('[semantic-single-source] 无可用 base —— 改判工作树未提交改动（--worktree）');
      baseMissing = true;
      uncommitted = uncommittedFiles();
      files = uncommitted;
    } else if (args.worktree) {
      uncommitted = uncommittedFiles();
      files = [...new Set([...files, ...uncommitted])];
    }
  }

  if (files.length === 0) {
    console.log('[semantic-single-source] 无变更文件 → PASS');
    return 0;
  }

  const touchedSemantic = files.filter((f) => SEMANTIC_SOURCES.some((s) => isUnder(f, s)));
  if (touchedSemantic.length === 0) {
    console.log('[semantic-single-source] 未触及语义源实现 → PASS');
    return 0;
  }

  const touchedContract = files.filter((f) => CONTRACT_DIRS.some((c) => isUnder(f, c)));
  if (touchedContract.length > 0) {
    console.log(`[semantic-single-source] 语义源 + 契约同批变更 → PASS`);
    console.log('  语义源: ' + touchedSemantic.join(', '));
    console.log('  契约:   ' + touchedContract.join(', '));
    return 0;
  }

  // A trailer belongs to a batch of commits. With no base there is no batch, so HEAD's trailer cannot
  // exempt edits that exist only in the working tree.
  // trailer 属于「一批提交」。没有 base 就没有这一批，故 HEAD 的 trailer 豁免不了只活在工作树里的改动。
  if (!baseMissing && rangeMessages(args.base).includes(EXEMPT_TRAILER)) {
    console.log(`[semantic-single-source] 命中豁免 trailer ${EXEMPT_TRAILER} → PASS（评审须可见理由）`);
    console.log('  语义源: ' + touchedSemantic.join(', '));
    return 0;
  }

  console.error(
    '[semantic-single-source] FAIL — 触及语义源实现但本批无 contract 变更（指针前进 / specs/protocol 内文件）',
  );
  console.error('  语义源: ' + touchedSemantic.join(', '));
  const fromWorktree = touchedSemantic.filter((f) => uncommitted.includes(f));
  if (fromWorktree.length > 0) {
    console.error(`  未提交: ${fromWorktree.join(', ')} —— 工作树改动（--worktree），没有提交可承载 trailer；先提交（带契约指针或 trailer）再复跑`);
  }
  console.error('  规则（CE-1 L3 单源）：语义变更须先落契约再改代码——');
  console.error('   · 契约出仓后：先把契约仓的向量/金样本/schema 提交并**推进本仓子模块指针**，同批提交；或');
  console.error(`   · 纯重构/无契约影响 → 提交信息加 trailer "${EXEMPT_TRAILER}"（评审可见）。`);
  return 1;
}

process.exit(main());
