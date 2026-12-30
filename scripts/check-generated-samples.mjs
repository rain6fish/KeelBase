#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * A committed sample must still be what the generator produces from its spec.
 *
 * The drift this guards against is the quiet kind: a fix applied to the *generated artifact* rather than
 * to the *template*. The artifact looks right, tests pass, and the next regeneration silently drops the
 * fix — that is exactly how the runtime identity guard was lost from `reports` once (main `06f57665`
 * put it in the artifact, `8b894633` put it back into the template). Rendering every sample from its
 * spec and diffing the output turns that into a red gate instead of a manual comparison.
 *
 * All four groups are checked, not just the backend: the same failure has no reason to stay there.
 *
 * 已检入的样例必须仍是生成器按其 spec 产出的那个样子。
 *
 * 本闸拦的是**安静的那一种漂移**：把修法加在**生成物**上，而不是**模板**上。生成物看着对、测试也过，
 * 而下一次重生成会**静默**把修法丢掉 —— 运行时身份守卫正是这样从 `reports` 丢过一次（主仓 `06f57665`
 * 加进生成物、`8b894633` 才补回模板）。把每个样例按其 spec 渲染一遍、与生成物比对，就把这件事从
 * 「人工比对」变成一道会红的闸。
 *
 * 四组都查，不只是后端：同一种失败没有理由只在后端发生。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContext } from './generator/validate.mjs';
import { backendFiles } from './generator/templates-backend.mjs';
import { frontendFiles } from './generator/templates-frontend.mjs';
import { adminFiles } from './generator/templates-admin.mjs';
import { aiFiles } from './generator/templates-ai.mjs';
import { MODULE_PROVENANCE_SCHEMA, MANIFEST_GENERATOR, MANIFEST_PROTOCOL } from './generator/manifest.mjs';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// `--root` exists for the regression tests, which drive the gate against throwaway trees.
// `--root` 供回归测试使用 —— 它拿一次性目录树驱动本闸。
const rootFlag = process.argv.indexOf('--root');
const ROOT = rootFlag === -1 ? DEFAULT_ROOT : path.resolve(process.argv[rootFlag + 1] ?? DEFAULT_ROOT);

// A floor, not an expectation: the tree had 152 generated files when this was written, and the point is
// that "every spec got skipped" cannot read as a pass. 152 → 100 leaves room for modules being added or
// removed, and still refuses a scan that found (almost) nothing.
// 下限，不是期望值：写这条时树里有 152 个生成文件，要挡的是「所有 spec 都被跳过」被读成通过。152 → 100
// 给增删模块留了余地，同时仍拒绝一次（几乎）什么都没扫到的巡检。
const MIN_CHECKED = 100;

// The version the generator stamps into a fresh provenance — read once, so the check below compares
// against the same source the generator does (manifest.mjs reads this same package.json).
// 生成器写进新 provenance 的版本 —— 读一次，使下面的比对与生成器同源（manifest.mjs 读的也是这份 package.json）。
const GENERATOR_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

// Every group a module is generated into — { repo-relative dir, template }.
// 生成物落进的每一组 —— { 仓内相对目录, 模板 }。
const GROUPS = [
  ['Server-NestJS/src/', backendFiles],
  ['Server-NestJS/src/', aiFiles],
  ['Front-Flutter/lib/', frontendFiles],
  ['Web-Admin-Vue/', adminFiles],
];

// Modules that are deliberately NOT pure generator output, so rendering them is not this check's job.
// Each entry says why — an unexplained exemption is exactly where a real drift hides.
// 有意**不是**纯生成物的模块，渲染它们不是本闸的活儿。每条都写明**为什么** —— 无理由的豁免正是真漂移藏身之处。
const EXEMPT = new Map([
  ['events', '手写服务（不在 .keelbase/manifest.json）；specs/events.json 只是同名'],
  ['todos', '手写服务（不在 .keelbase/manifest.json）；specs/todos.json 只是同名'],
  ['posts', '生成后**手工扩展**（GROWTH-2 社交功能 + 三个实体）⇒ 重生成会毁掉它，见 roadmap'],
  ['followup_plans', '生成后**手工扩展**（`utcDay` / `utcWeekOf` 日期区间读取）⇒ 重生成会毁掉它，见 roadmap'],
  ['asset_loans', '生成后**手工扩展**（Rule 1 同一资产编号未归还期间不得再登记 · Rule 2 计划归还日须在未来 30 天内 —— Business Spec 的 `unmapped[]` 项）⇒ 重生成会毁掉它，见 docs/manual/delivery-recipe.md'],
  // Vertical templates are generator output made into a runnable product: the OA approval vertical
  // adds approval semantics (create is always `pending`, only an admin moves the state) and a form
  // that matches the server DTO; the inventory vertical adds the same DTO-complete form. A plain
  // regeneration would drop both — the generator's generic add bar sends one field, which the server
  // rejects. Moving these into the template is follow-up work; until then the sample is hand-held.
  // 垂直模板是「生成物 + 产品化」：OA 审批加入审批语义（创建一律 `pending`、仅管理员可改）与按服务端
  // DTO 补齐的表单；进销存同样是 DTO 完整表单。直接重生成会把两者抹掉 —— 生成器的通用新增栏只发一个
  // 字段，服务端必然拒绝。把这两项移进模板是后续工作；在此之前样本由手工维护。
  ['leave_requests', '生成后**手工扩展**（OA 审批垂直模板：创建强制 pending、审批仅管理员可改；Flutter 表单按后端 DTO 必填项补齐）⇒ 重生成会毁掉它，见 docs/manual/delivery-recipe.md'],
  ['site_visit_requests', '生成后**手工扩展**（Business Spec 的两条规则：同一客户同一周内不重复、拜访日期限未来 7 天；映射器 fail-closed 进 unmapped，生成器不产出规则）⇒ 重生成会毁掉它，见 handoff/s6-delivery-audit-20261219.md'],
  ['inventory_movements', '生成后**手工扩展**（进销存垂直模板：Flutter 表单按后端 DTO 必填项补齐）⇒ 重生成会毁掉它，见 docs/manual/delivery-recipe.md'],
]);

/**
 * The committed file carries a license header the generator does not emit; drop it (and the blank line
 * after it) before comparing, and normalize line endings so CRLF cannot fake a mismatch.
 * 生成物不带许可头（那是后处理加的），比对前先摘掉；行尾也统一，免得 CRLF 制造假红。
 */
const normalize = (s) => {
  const lines = s.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] && /SPDX-License-Identifier/.test(lines[0])) {
    lines.shift();
    if (lines[0] === '') lines.shift();
  }
  return lines.join('\n');
};

const specDir = path.join(ROOT, 'specs');
const failures = [];
let checked = 0;

// The tree's own list of generated modules. Counting files alone cannot see one module vanish among
// eight: a renamed spec file or module directory was skipped silently (`continue` below), and the floor
// only noticed when the whole scan came up empty. Each expected module must therefore be *accounted for*
// by a spec whose directory exists — that is how "one module was silently dropped" becomes red.
//
// 树自己的生成模块清单。只数文件看不见八个模块里少掉一个：spec 文件或模块目录改名时，下面的循环是
// **静默** `continue` 掉的，而下限只挡得住「整个扫描扫空」。因此清单里的每个模块都必须被**核到** ——
// 有一份 spec 指向它、且目录存在。这样「某个模块被静默丢掉」才会红。
const MANIFEST = path.join(ROOT, '.keelbase', 'manifest.json');
let expectedModules = [];
try {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  if (Array.isArray(manifest.modules)) expectedModules = manifest.modules.filter((m) => typeof m === 'string');
} catch {
  // Recorded below, together with the empty case. / 与「清单为空」一起在下面记为失败。
}
if (expectedModules.length === 0) {
  failures.push(
    '.keelbase/manifest.json — 读不出生成模块清单（或清单为空）—— 逐个核模块这一半无从谈起 / no generated-module list could be read (or it is empty)',
  );
}
const accounted = new Set();

for (const entry of fs.readdirSync(specDir).sort()) {
  if (!entry.endsWith('.json')) continue;
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(path.join(specDir, entry), 'utf8'));
  } catch {
    continue; // 非协议 JSON（如 OpenAPI 抓取件）
  }
  if (!spec.module || !Array.isArray(spec.fields)) continue;

  // 目录名要**按生成器的口径**解析，不能假设 `spec.module` 就是目录名：生成器把目录命名为
  // `buildContext(name).plural`（`user_profile` → `user_profiles`），而 `--module <单数>` 正是帮助里
  // 写着的用法。此前这里直接找 `src/<spec.module>`，于是「名字不是它自己的复数」的那份协议
  // **匹配不到目录、被静默跳过** —— 门绿着，但它没看这件东西（复制模块实测：第一版 spec 写成单数，
  // 样本门仍是 161，新模块对它不可见）。解析口径与生成器同源，这类漏看就不再可能。
  const ctx = buildContext(spec.module, spec.label ?? spec.module, spec.fields);
  if (!fs.existsSync(path.join(ROOT, 'Server-NestJS', 'src', ctx.plural))) continue;
  // The directory exists, so this module is accounted for — whether it is compared below or exempted.
  // 目录存在，这个模块就算核到了 —— 无论下面是被比对还是被豁免。
  accounted.add(ctx.plural);
  if (EXEMPT.has(ctx.plural)) continue;

  ctx.featureFlag = spec.featureFlag !== false;
  ctx.isTab = spec.tab === true;
  ctx.searchable = spec.searchable === true;
  ctx.scope = spec.scope ?? [];

  for (const [base, files] of GROUPS) {
    for (const out of files(ctx)) {
      const rel = `${base}${out.path}`;
      const disk = path.join(ROOT, rel);
      checked++;
      if (!fs.existsSync(disk)) {
        failures.push(`${rel} — 生成器会写这个文件，仓里没有`);
        continue;
      }
      if (normalize(fs.readFileSync(disk, 'utf8')) !== normalize(out.content)) {
        failures.push(`${rel} — 与生成器产出不一致（生成物被手工改过，或模板变了而样例没重生成）`);
      }
    }
  }

  // The generated module's provenance file must still carry the *identity* the generator would write.
  // Absence = the birth certificate was dropped; a mismatch = it is stale (the spec / version / protocol
  // moved and the module was not regenerated). Both go red here rather than drifting through CI. Only
  // `generatedAt` is excluded: it is a write time, different by construction (and it was the very field
  // that dirtied the tree on a same-spec rerun — see manifest.mjs writeModuleProvenance).
  //
  // Provenance：这个生成模块目录里的 .keelbase-provenance.json 必须仍是生成器会写出的那份**身份**。
  // 缺席 = 出生证明被删；身份不符（版本 / spec / 协议变了却没重生成）= 陈旧 —— 两者都让闸在此先红，
  // 而不是等它悄悄漂过 CI。`generatedAt` 是唯一**不**参与比对的字段：它是写入时刻、天然每次都不同
  // （正是它曾让「重跑同一 spec」把树弄脏，见 manifest.mjs writeModuleProvenance）。
  const provRel = `Server-NestJS/src/${ctx.plural}/.keelbase-provenance.json`;
  checked++;
  let prov = null;
  try {
    prov = JSON.parse(fs.readFileSync(path.join(ROOT, provRel), 'utf8'));
  } catch {
    prov = null;
  }
  if (!prov || typeof prov !== 'object') {
    failures.push(`${provRel} — 缺失或非法 JSON（生成模块应有出生证明，keelbase init 会写）`);
  } else {
    const expect = {
      schema: MODULE_PROVENANCE_SCHEMA,
      module: ctx.plural,
      generator: MANIFEST_GENERATOR,
      generatorVersion: GENERATOR_VERSION,
      protocol: MANIFEST_PROTOCOL,
      source: `spec:specs/${entry}`,
    };
    for (const [k, v] of Object.entries(expect)) {
      if (prov[k] !== v) {
        failures.push(`${provRel} — ${k}=${JSON.stringify(prov[k])} 与生成器不符（应为 ${JSON.stringify(v)}）；陈旧 provenance`);
      }
    }
    if (typeof prov.generatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(prov.generatedAt)) {
      failures.push(`${provRel} — generatedAt 非 ISO 8601（应匹配 ^\\d{4}-\\d{2}-\\d{2}T）`);
    }
  }
}

// A module the manifest lists that no spec accounted for: its spec was moved/renamed, or its module
// directory was — either way the scan no longer sees it, and the file floor alone would not say which.
// 清单列着、却没有 spec 核到它的模块：spec 被移走 / 改名，或模块目录改名 —— 两种情况下扫描都看不见它，
// 而只凭文件下限说不出是哪一个。
for (const module_ of expectedModules) {
  if (accounted.has(module_)) continue;
  failures.push(
    `清单里的生成模块 ${module_} 没有核到 —— 没有一份 spec 指向 Server-NestJS/src/${module_}，或该目录已改名 / the manifest lists ${module_}, but no spec accounted for it (spec moved, or the module directory renamed)`,
  );
}

// A pass that compared (almost) nothing is the failure this floor exists for.
// 「几乎什么都没比」却报通过，正是这条下限要拦的。
if (checked < MIN_CHECKED) {
  failures.push(`只检查了 ${checked} 个生成文件（下限 ${MIN_CHECKED}）—— specs 或生成目录的扫描面写坏了？ / only ${checked} generated file(s) were checked (floor ${MIN_CHECKED}): the scan found nothing`);
}

if (failures.length > 0) {
  console.error(`\n[generated-samples] ${failures.length} 处漂移：\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(
    `\n要么样例该重新生成，要么修法该落在模板 / 生成器里（而不是只落在生成物上）。\n` +
      `Both are fixes: regenerate the sample, or move the change into the template.\n`,
  );
  process.exit(1);
}
console.log(`[generated-samples] ${checked} 个生成文件与各自 spec 一致 ✓`);
