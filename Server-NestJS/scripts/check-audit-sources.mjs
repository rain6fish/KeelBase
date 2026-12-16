#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
/**
 * The audit row's `source` is a closed set (`AUDIT_SOURCE`, `src/governance-shared/actor-context.ts`)
 * because the six-answer export reads that channel to decide the initiated-by cell. A typo at any
 * call site — `automantion` — would silently fall back to the name branch and re-print a person for
 * an automated act. The type system catches literals at compile time; this gate re-checks every
 * `source:` literal in the source tree so a string built somewhere the compiler cannot see it still
 * trips.
 *
 * 审计行的 `source` 是闭集（`src/governance-shared/actor-context.ts` 的 `AUDIT_SOURCE`）：六问导出
 * 读这个频道决定发起人格。任何调用点拼错（`automantion`）都会静默落回姓名分支，为自动动作重印一个人。
 * 类型系统在编译期拦字面量；这道闸把源码树里每个 `source:` 字面量再对一遍，编译器看不见的拼接字符串
 * 也会在这里红。
 *
 * 用法（cd Server-NestJS）：node scripts/check-audit-sources.mjs
 * 退出码：0 = 全部在集合内；1 = 有集合外的取值；2 = 集合本身解析不出来（闸坏了，不是代码坏了）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SRC = join(ROOT, 'src');
const CONTEXT_FILE = join(SRC, 'governance-shared', 'actor-context.ts');

function readClosedSet() {
  const text = readFileSync(CONTEXT_FILE, 'utf8');
  const block = text.match(/export const AUDIT_SOURCE = \{([\s\S]*?)\} as const;/);
  if (!block) return null;
  const values = [...block[1].matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]);
  return values.length ? new Set(values) : null;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'coverage') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

const allowed = readClosedSet();
if (!allowed) {
  console.error('[check-audit-sources] could not parse AUDIT_SOURCE from', relative(ROOT, CONTEXT_FILE));
  process.exit(2);
}

/**
 * `source` also names fields on non-audit documents (template provenance, business-history events).
 * They are listed by **exact path** so the exemption cannot quietly widen: any new file with a
 * `source:` literal must either join the closed set or be justified here.
 *
 * 有些文档上的 `source` 字段不是审计行的频道（模板来源、业务历史事件）。按**精确路径**列出，
 * 使豁免不会悄悄扩大：任何新出现 `source:` 字面量的文件，要么进闭集，要么在这里写明理由。
 */
const NON_AUDIT_SOURCES = new Map([
  ['src/templates/templates.ts', 'template provenance.source (official template origin)'],
  ['src/templates/templates.service.ts', 'template provenance.source (official template origin)'],
  ['src/ai/governance-bridge/business-history.service.ts', 'BusinessHistoryEvent.source (event kind)'],
]);

const offenders = [];
const skipped = [];
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file).split('\\').join('/');
  const exempt = NON_AUDIT_SOURCES.has(rel);
  text.split('\n').forEach((line, i) => {
    if (/^\s*(\*|\/\/)/.test(line)) return; // comments describe values, they do not write them
    for (const m of line.matchAll(/\bsource:\s*['"]([^'"]+)['"]/g)) {
      if (allowed.has(m[1])) return;
      const hit = { file: rel, line: i + 1, value: m[1] };
      (exempt ? skipped : offenders).push(hit);
    }
  });
}

if (offenders.length) {
  console.error(`[check-audit-sources] ${offenders.length} source value(s) outside the closed set:`);
  for (const o of offenders) console.error(`  ${o.file}:${o.line}  source: '${o.value}'`);
  console.error('Add the value to AUDIT_SOURCE (actor-context.ts) if it is a real channel; otherwise fix the typo.');
  process.exit(1);
}

if (skipped.length) {
  console.log(`[check-audit-sources] ${skipped.length} non-audit source field(s) exempted by path:`);
  for (const s of skipped) console.log(`  ${s.file}:${s.line}  '${s.value}'`);
}
console.log(`[check-audit-sources] OK — ${allowed.size} values: ${[...allowed].join(', ')}`);
