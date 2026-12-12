#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0

/**
 * Cross-side audit-action gate (W14, option B1).
 *
 * What it guards: the relation between the two runtimes, which neither runtime's own test suite can
 * see. The TypeScript reference writes `claim_settle` on a settle and on a refused settle; the Java
 * runtime accepts the word and writes no row for it. Both suites are green because each tests only
 * itself, and the boundary that explains the difference lives in prose that nothing protects. This
 * gate turns that prose into a declaration file and checks every claim against the code.
 *
 * It compares declarations and vocabularies, never payload bytes: the two runtimes deliberately
 * differ in payload shape, so a byte comparison would redden on intentional differences. The inputs
 * are the contract's action enum (the vendored v5 schema), the TS closed action set, the Java VOCABULARY,
 * the literal action at each production write point on both sides, and one registry
 * (`specs/protocol/action-production.json`) that says which side produces which action and why the
 * other side does not.
 *
 * Fail-closed: a scan that finds nothing exits 2, not 0. Exit 1 means a declaration disagrees with
 * the code (the normal red); exit 2 means the gate itself could not read its inputs. G7 reads the
 * declared record fields off every production write point: a field the declaration pins to null must
 * be absent (one extra is red), a field it pins to a value must carry that value (one missing is red),
 * and a non-literal value is a malfunction (exit 2), not a pass. `source` is pinned on the TS side
 * only — Java's payload has no such column, and demanding one would be a 4J semantic change.
 * `releaseLookups` is pinned null on the settle row, so that row cannot start carrying release
 * evidence; the release row's dynamic evidence in that column is deliberately left unpinned.
 *
 * Usage:
 *   node scripts/check-cross-side-actions.mjs [--java <javaRepoDir>] [--root <repoDir>]
 *   Default Java repo: ../KeelBase4J (or KEELBASE_JAVA_REPO); CI passes `--java java-repo`.
 *   `--root` exists for the regression tests, which drive the gate against throwaway trees.
 *
 * 跨侧审计动作门禁（W14，方案 B1）。
 *
 * 它守的是**两个运行时之间的关系** —— 这一点两侧各自的测试套件都看不见。TypeScript 参照实现在落定与
 * 被拒的落定上各写一行 `claim_settle`；Java 运行时接纳这个词却不写行。两套测试都绿，因为各自只测自己；
 * 解释这个差异的边界住在散文里，没有任何东西保护它。本闸把那段散文变成一份声明文件，并逐条对代码取证。
 *
 * 它比**声明与词表**，不比 payload 字节：两个运行时的 payload 形状**有意不同**，逐字节比会在刻意的
 * 差异上误红。输入是契约的动作枚举（vendored 的 v5 schema）、TS 动作联合类型、Java `VOCABULARY`、
 * 两侧每个生产写入点的字面量动作，以及一份登记表（`specs/protocol/action-production.json`）—— 它写明
 * 哪个侧产出哪个动作、另一侧为什么不产出。
 *
 * **fail-closed**：扫描不到东西退出 2，而不是 0。退出 1 表示声明与代码不符（正常的红）；退出 2 表示
 * 闸自己读不了输入。G7 把声明里的记录字段逐条对每个生产写入点取证：声明钉为 null 的字段必须缺席（多一个
 * 即红），钉了取值的字段必须带上该值（少一个即红），而取值不是字面量属故障（退出 2），不算通过。`source`
 * 只在 TS 侧钉 —— Java 的载荷没有这一列，要求它就得改 4J 语义。`releaseLookups` 在落定行钉为 null，使该行
 * 不会开始携带释放证据；释放行在该列携带的动态证据则有意不钉。
 *
 * 用法：
 *   node scripts/check-cross-side-actions.mjs [--java <javaRepoDir>] [--root <repoDir>]
 *   默认 Java 仓：../KeelBase4J（或 KEELBASE_JAVA_REPO）；CI 传 `--java java-repo`。
 *   `--root` 供回归测试使用 —— 它拿一次性目录树驱动本闸。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const FLOOR = 16;
const VOCAB_FLOOR_MARGIN = 4;

// G7 pins the record-level fields a producing write point must read. The keys are the declaration's
// field names; the write-point names are `action`, `source`, `outcome`, `releaseLookups`. Java's
// hashed payload is `{action, userId, detail}` and has no `source` column at all (the design's §2.4),
// so `source` is only evidenceable on the TS side — requiring it of Java would be a 4J semantic
// change, out of scope for this gate. `releaseLookups` is likewise a TS column, and it is pinned
// only where the design demands absence: the `claim_settle` row must not start reading as a release.
// The `claim_release` row legitimately carries dynamic evidence in that column, so its declaration
// omits the key and G7 skips it — a null pin there would both demand a literal the runtime cannot
// produce and redden a row that is supposed to carry the column.
// G7 钉住产出写入点必须读到的记录级字段。左侧是声明里的字段名，写入点侧是 `action`/`source`/`outcome`/
// `releaseLookups`。Java 的哈希载荷只有 `{action, userId, detail}`，根本没有 `source` 列（设计件 §2.4），
// 故 `source` 只在 TS 侧可取到证 —— 要求 Java 带上它属于改 4J 语义，不在本闸范围。`releaseLookups` 同样
// 是 TS 列，且只在设计件要求「缺席」处才钉：`claim_settle` 行不得开始被读成释放。`claim_release` 行合法地
// 在该列携带动态证据，故其声明省略该键、G7 跳过它 —— 在那里钉 null 既会要求运行时给出它拿不出的字面量，
// 又会把本该带这一列的行打红。
const PIN_FIELDS = [
  { writeKey: 'action', declaredKey: 'action' },
  { writeKey: 'source', declaredKey: 'sourceWhenProduced' },
  { writeKey: 'outcome', declaredKey: 'outcomeWhenProduced' },
  { writeKey: 'releaseLookups', declaredKey: 'releaseLookupsWhenProduced', optional: true },
];
const PIN_WRITE_KEYS = PIN_FIELDS.map((pin) => pin.writeKey);
const SIDE_PIN_WRITE_KEYS = {
  ts: PIN_WRITE_KEYS,
  java: ['action', 'outcome'],
};
const SKIP_DIRS = new Set(['.git', '.claude', 'node_modules', 'target', 'dist', 'coverage', 'build']);
function die(message) {
  console.error(`✗ ${message}`);
  console.error('  gate malfunction (exit 2) — 闸自身故障（退出 2）');
  process.exit(2);
}

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) die(`${name} needs a value — ${name} 需要一个值`);
  return value;
}

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(arg('--root', DEFAULT_ROOT));
const JAVA_REPO = resolve(ROOT, arg('--java', process.env.KEELBASE_JAVA_REPO ?? '../KeelBase4J'));

const TS_SRC_DIR = join(ROOT, 'Server-NestJS/src');
const TS_ACTIONS = join(ROOT, 'Server-NestJS/src/governance-core/audit-action.ts');
const CONTRACT = join(ROOT, 'Server-NestJS/specs/protocol/schemas/v5/audit-payload.schema.json');
const REGISTRY = join(ROOT, 'specs/protocol/action-production.json');
const REL = (file) => file.split(sep).join('/');

function readText(file, label) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    die(`${label} is unreadable: ${file} (${error.message})`);
  }
}

function readJson(file, label) {
  const text = readText(file, label);
  try {
    return JSON.parse(text);
  } catch (error) {
    die(`${label} is not valid JSON: ${file} (${error.message})`);
  }
}

function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) if (source[i] === '\n') line++;
  return line;
}

/**
 * Walk a directory without following into build, dependency or worktree copies. The gate must read
 * the live tree only; a stale worktree under `.claude/` is not the runtime.
 *
 * 遍历目录，不进入构建产物、依赖与工作树副本。闸只读活的树；`.claude/` 下的旧工作树不是运行时。
 */
function walk(root, onFile) {
  if (!existsSync(root)) return;
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(join(dir, entry.name));
      } else if (entry.isFile()) {
        onFile(join(dir, entry.name));
      }
    }
  }
}

/**
 * Blank out comments, preserving offsets and newlines, so a call-site regex cannot match prose.
 * Strings are left alone: this only needs to stop `// … this.audit.log( …` in a doc comment from
 * looking like a write point.
 *
 * 把注释抹成空格，保留偏移与换行，于是调用点正则不会命中文档散文。字符串原样保留：这里只需阻止
 * 文档注释里的 `// … this.audit.log( …` 被当成写入点。
 */
function maskComments(source) {
  const out = source.split('');
  let state = 'code';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const n = source[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; out[i] = ' '; out[i + 1] = ' '; i++; }
      else if (c === '/' && n === '*') { state = 'block'; out[i] = ' '; out[i + 1] = ' '; i++; }
      else if (c === "'" || c === '"' || c === '`') state = c === "'" ? 'single' : c === '"' ? 'double' : 'template';
    } else if (state === 'line') {
      if (c === '\n') state = 'code';
      else out[i] = ' ';
    } else if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; out[i] = ' '; out[i + 1] = ' '; i++; }
      else if (c !== '\n') out[i] = ' ';
    } else {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (c === '\\') i++;
      else if (c === quote) state = 'code';
    }
  }
  return out.join('');
}

/**
 * Read one `auditService.log(` / `this.audit.log(` argument block and return the literal
 * `action: '<word>'` values inside it, plus the G7 field pins (`action`/`source`/`outcome`/
 * `releaseLookups`) the row object reads. Parentheses are counted outside strings and comments, so a
 * prose parenthesis in `detail` cannot close the block early. A pin key whose value is not a string
 * literal or `null` is recorded as unreadable: the gate cannot corroborate it and must exit 2 rather
 * than guess.
 *
 * 读一个 `auditService.log(` / `this.audit.log(` 的实参块，返回块内字面量 `action: '<word>'`，外加该行
 * 对象读到的 G7 字段钉（`action`/`source`/`outcome`/`releaseLookups`）。括号只在字符串与注释之外计数，故
 * `detail` 散文里的括号不会提前把块收掉。取值不是字符串字面量或 `null` 的字段钉记为「读不出」：闸无法取证，
 * 必须退出 2，不得猜。
 */
function scanCall(source, openIndex) {
  const literals = [];
  const fields = {};
  const unreadable = [];
  let depth = 0;
  let state = 'code';
  for (let i = openIndex; i < source.length; i++) {
    const c = source[i];
    const n = source[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; i++; continue; }
      if (c === '/' && n === '*') { state = 'block'; i++; continue; }
      if (c === "'" || c === '"' || c === '`') { state = c === "'" ? 'single' : c === '"' ? 'double' : 'template'; continue; }
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) return { end: i, literals, fields, unreadable };
      } else if (!/[A-Za-z0-9_$]/.test(source[i - 1] ?? '')) {
        const key = PIN_WRITE_KEYS.find(
          (candidate) => source.startsWith(candidate, i) && !/[A-Za-z0-9_$]/.test(source[i + candidate.length] ?? ''),
        );
        if (key) {
          const tail = source.slice(i + key.length);
          // A value is a string literal (single- or double-quoted) or `null`. `releaseLookups` values
          // are serialised JSON, so the string body is read wholesale rather than narrowed to
          // `[a-z_]+`; for the null pin only presence-versus-null matters.
          // 取值是字符串字面量（单引号或双引号）或 `null`。`releaseLookups` 的取值是序列化 JSON，故整段
          // 读入，不窄化为 `[a-z_]+`；对 null 钉而言只需区分「有值」与「null」。
          const literal = /^\s*:\s*(?:'([^'\\]*)'|"([^"\\]*)"|(null)\b)/.exec(tail);
          if (literal) {
            const value = literal[3] !== undefined ? null : (literal[1] ?? literal[2]);
            if (key === 'action') literals.push({ word: value, line: lineAt(source, i) });
            if (!(key in fields)) fields[key] = value;
            i += key.length + literal[0].length - 1;
          } else if (/^\s*:/.test(tail) && !(key in fields)) {
            fields[key] = undefined;
            unreadable.push({ key, line: lineAt(source, i) });
          }
        }
      }
    } else if (state === 'line') {
      if (c === '\n') state = 'code';
    } else if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; i++; }
    } else {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (c === '\\') i++;
      else if (c === quote) state = 'code';
    }
  }
  return { end: source.length, literals, fields, unreadable };
}

/**
 * Split a Java call's argument list at top-level commas. Strings and nested bracket groups are
 * skipped, so `detail(claim, note, evidence)` stays one argument. Returns the trimmed argument
 * texts; a missing trailing argument is simply absent.
 *
 * 按顶层逗号切 Java 调用的实参表。字符串与嵌套括号组会被跳过，故 `detail(claim, note, evidence)` 仍是
 * 一个实参。返回去掉首尾空白的实参文本；缺的尾参就是不出现。
 */
function readJavaArguments(source, openIndex) {
  const args = [];
  let start = openIndex + 1;
  let depth = 0;
  let state = 'code';
  for (let i = openIndex + 1; i < source.length; i++) {
    const c = source[i];
    const n = source[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; i++; continue; }
      if (c === '/' && n === '*') { state = 'block'; i++; continue; }
      if (c === '"' || c === "'") { state = c === '"' ? 'double' : 'single'; continue; }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (c === ')' && depth === 0) { args.push(source.slice(start, i).trim()); return args; }
        depth--;
      } else if (c === ',' && depth === 0) {
        args.push(source.slice(start, i).trim());
        start = i + 1;
      }
    } else if (state === 'line') {
      if (c === '\n') state = 'code';
    } else if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; i++; }
    } else {
      const quote = state === 'double' ? '"' : "'";
      if (c === '\\') i++;
      else if (c === quote) state = 'code';
    }
  }
  return args;
}

function addHit(map, word, file, line, label, fields = {}, unreadable = []) {
  if (!map.has(word)) map.set(word, []);
  const hits = map.get(word);
  const key = `${label}|${line}`;
  if (!hits.some((hit) => `${hit.label}|${hit.line}` === key)) {
    hits.push({ label, line, fields: { ...fields, action: word }, unreadable });
  }
}

// ── Input 1: the contract's action enum ────────────────────────────────────────────────────────
const contractSchema = readJson(CONTRACT, 'contract v5 audit-payload schema');
const contract = contractSchema?.properties?.action?.enum;
if (!Array.isArray(contract) || !contract.every((word) => typeof word === 'string')) {
  die('contract schema has no string array at properties.action.enum — 契约 schema 的 properties.action.enum 不是字符串数组');
}
if (contract.length < FLOOR) die(`contract enum has ${contract.length} words (floor ${FLOOR}) — 契约枚举只有 ${contract.length} 个词（下限 ${FLOOR}）`);

// A side's vocabulary is allowed to differ by a few words so G1 can name the drift; below this
// margin the extraction itself is broken and the gate must exit 2 rather than report a smaller set.
// 某一侧的词表允许差几个词，好让 G1 点名漂移；低于这个余量说明抽取本身坏了，闸必须退出 2，而不是报一张更小的表。
const VOCAB_FLOOR = Math.max(1, contract.length - VOCAB_FLOOR_MARGIN);

// ── Input 2: the TypeScript closed action set ──────────────────────────────────────────────────
// F-70 moved the closed set out of the `AuditEntry.action` type union (a type the review-binding
// parser cannot read at runtime) into `governance-core/audit-action.ts`, which both the writer and
// the parser import. Read the single source here too.
// F-70 把闭集从 `AuditEntry.action` 联合类型（复核绑定解析器在运行时读不到的类型）移到
// `governance-core/audit-action.ts`，写入方与解析器都读它。这里也读同一真源。
const actionSource = readText(TS_ACTIONS, 'audit-action.ts');
const actionStart = actionSource.indexOf('export const AUDIT_ACTIONS');
if (actionStart < 0) die('audit-action.ts has no `export const AUDIT_ACTIONS` — 找不到 AUDIT_ACTIONS');
const actionEnd = actionSource.indexOf('] as const;', actionStart);
if (actionEnd < 0) die('audit-action.ts `AUDIT_ACTIONS` is not closed by `] as const;` — AUDIT_ACTIONS 未以 ] as const; 收尾');
const tsVocab = [...actionSource.slice(actionStart, actionEnd).matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
const tsUnionLine = lineAt(actionSource, actionStart);
if (tsVocab.length < VOCAB_FLOOR) die(`TS action set has ${tsVocab.length} words (floor ${VOCAB_FLOOR}) — TS 动作闭集只有 ${tsVocab.length} 个词（下限 ${VOCAB_FLOOR}）`);

// ── Input 3: the Java closed vocabulary ───────────────────────────────────────────────────────
let javaAuditFiles = [];
walk(JAVA_REPO, (file) => {
  const normalized = REL(file);
  if (normalized.endsWith('/src/main/java/cn/com/keelbase/protocol/AuditAction.java')) javaAuditFiles.push(file);
});
if (javaAuditFiles.length === 0) die(`no AuditAction.java under <java>/src/main in ${JAVA_REPO} — Java 仓里找不到 AuditAction.java`);
if (javaAuditFiles.length > 1) die(`more than one AuditAction.java under src/main: ${javaAuditFiles.map(REL).join(', ')} — src/main 下有多份 AuditAction.java`);
const javaAuditSource = readText(javaAuditFiles[0], 'AuditAction.java');
const javaVocabMatch = javaAuditSource.match(/VOCABULARY\s*=\s*List\.of\(([\s\S]*?)\)\s*;/);
if (!javaVocabMatch) die('AuditAction.java has no `VOCABULARY = List.of(…);` — 找不到 VOCABULARY 清单');
const javaVocab = [...javaVocabMatch[1].matchAll(/"([a-z_]+)"/g)].map((match) => ({
  word: match[1],
  line: lineAt(javaAuditSource, javaVocabMatch.index + javaVocabMatch[0].indexOf(match[1])),
}));
const javaVocabWords = javaVocab.map((entry) => entry.word);
const javaVocabLine = lineAt(javaAuditSource, javaVocabMatch.index);
if (javaVocabWords.length < VOCAB_FLOOR) die(`Java VOCABULARY has ${javaVocabWords.length} words (floor ${VOCAB_FLOOR}) — Java 词表只有 ${javaVocabWords.length} 个词（下限 ${VOCAB_FLOOR}）`);

// ── Input 4: TypeScript production write points ───────────────────────────────────────────────
const tsProduction = new Map();
let tsCallSites = 0;
walk(TS_SRC_DIR, (file) => {
  const normalized = REL(file);
  if (!normalized.endsWith('.ts')) return;
  if (normalized.endsWith('.spec.ts') || normalized.endsWith('.test.ts') || normalized.endsWith('.d.ts')) return;
  const source = readFileSync(file, 'utf8');
  const masked = maskComments(source);
  const callPattern = /(?:auditService|this\.audit)\.log\s*\(/g;
  let call;
  while ((call = callPattern.exec(masked)) !== null) {
    tsCallSites++;
    const openIndex = masked.indexOf('(', call.index + call[0].length - 1);
    const { literals, fields, unreadable } = scanCall(source, openIndex);
    for (const literal of literals) addHit(tsProduction, literal.word, file, literal.line, REL(file), fields, unreadable);
  }
});
if (tsCallSites === 0) die('TS production scan found no audit log call site — TS 产出扫描零命中');

// ── Input 5: Java production write points ────────────────────────────────────────────────────
const javaProduction = new Map();
let javaWritePoints = 0;
walk(JAVA_REPO, (file) => {
  const normalized = REL(file);
  if (!normalized.endsWith('.java') || !normalized.includes('/src/main/')) return;
  const source = readFileSync(file, 'utf8');
  const masked = maskComments(source);
  const appendPattern = /audit\.append\(\s*"([a-z_]+)"/g;
  let append;
  while ((append = appendPattern.exec(masked)) !== null) {
    javaWritePoints++;
    // The outcome is the fifth argument of the seven-argument overload (`action, userId, detail,
    // isError, outcome, tool, conversationId`). A shorter overload defaults it to null; a
    // non-literal expression cannot be corroborated and is recorded as unreadable.
    // outcome 是七参重载的第 5 个实参（`action, userId, detail, isError, outcome, tool, conversationId`）。
    // 更短的重载默认它为 null；非常量表达式无法取证，记为读不出。
    const openIndex = masked.indexOf('(', append.index);
    const args = readJavaArguments(masked, openIndex);
    const outcomeArg = args[4];
    let outcome = null;
    const unreadable = [];
    if (outcomeArg !== undefined && outcomeArg !== 'null') {
      const literal = /^"([a-z_]+)"$/.exec(outcomeArg);
      if (literal) outcome = literal[1];
      else { outcome = undefined; unreadable.push({ key: 'outcome', line: lineAt(source, append.index) }); }
    }
    addHit(javaProduction, append[1], file, lineAt(source, append.index), REL(file), { outcome }, unreadable);
  }
});
if (javaWritePoints === 0) die('Java production scan found no audit.append literal — Java 产出扫描零命中');

// ── Input 6: the declarations registry ───────────────────────────────────────────────────────
const registry = readJson(REGISTRY, 'action production registry');
if (!Array.isArray(registry?.scope) || registry.scope.length === 0) die('registry has no non-empty `scope` — 登记表没有非空 `scope`');
if (!Array.isArray(registry?.rows)) die('registry has no `rows` array — 登记表没有 `rows` 数组');
for (const row of registry.rows) {
  if (typeof row?.action !== 'string' || !Array.isArray(row.producedBy)) {
    die(`registry row is malformed: ${JSON.stringify(row)} — 登记表有一行形状不对`);
  }
  if (!Array.isArray(row.producedBy) || row.producedBy.some((side) => side !== 'ts' && side !== 'java')) {
    die(`registry row ${row.action} has an unknown producer in producedBy — ${row.action} 的 producedBy 有未知的侧`);
  }
  if (row.absentOn !== undefined && (typeof row.absentOn !== 'object' || row.absentOn === null || Array.isArray(row.absentOn))) {
    die(`registry row ${row.action} has a non-object absentOn — ${row.action} 的 absentOn 不是对象`);
  }
  if (row.tests !== undefined && (typeof row.tests !== 'object' || row.tests === null || Array.isArray(row.tests))) {
    die(`registry row ${row.action} has a non-object tests — ${row.action} 的 tests 不是对象`);
  }
}

const problems = [];
const problem = (message) => problems.push(message);
const registryLine = (action) => {
  const index = readFileSync(REGISTRY, 'utf8').indexOf(`"action": "${action}"`);
  return index < 0 ? 1 : lineAt(readFileSync(REGISTRY, 'utf8'), index);
};
const registryRef = (action) => `specs/protocol/action-production.json:${registryLine(action)}`;
const contractRef = (word) => {
  const text = readFileSync(CONTRACT, 'utf8');
  const index = text.indexOf(`"${word}"`);
  return `Server-NestJS/specs/protocol/schemas/v5/audit-payload.schema.json:${index < 0 ? 1 : lineAt(text, index)}`;
};
const tsRef = () => `Server-NestJS/src/governance-core/audit-action.ts:${tsUnionLine}`;
const javaRef = (word) => {
  const entry = javaVocab.find((item) => item.word === word);
  return `java:${REL(javaAuditFiles[0]).replace(/^.*\/src\/main\//, 'src/main/')}:${entry ? entry.line : javaVocabLine}`;
};

// G1: the three vocabularies are equal in both directions.
const vocabBySide = {
  contract: new Set(contract),
  ts: new Set(tsVocab),
  java: new Set(javaVocabWords),
};
const refBySide = {
  contract: contractRef,
  ts: tsRef,
  java: javaRef,
};
for (const [left, right] of [['contract', 'ts'], ['contract', 'java'], ['ts', 'java']]) {
  for (const word of vocabBySide[left]) {
    if (!vocabBySide[right].has(word)) problem(`G1 ${left} has \`${word}\` but ${right} lacks it — ${left} 有 \`${word}\`，${right} 没有（${refBySide[left](word)}）`);
  }
  for (const word of vocabBySide[right]) {
    if (!vocabBySide[left].has(word)) problem(`G1 ${right} has \`${word}\` but ${left} lacks it — ${right} 有 \`${word}\`，${left} 没有（${refBySide[right](word)}）`);
  }
}

// G2: every registry row names an in-scope contract action, once.
const scope = new Set(registry.scope);
const seenRows = new Set();
for (const row of registry.rows) {
  if (seenRows.has(row.action)) problem(`G2 duplicate registry row for \`${row.action}\` — \`${row.action}\` 有重复行（${registryRef(row.action)}）`);
  seenRows.add(row.action);
  if (!vocabBySide.contract.has(row.action)) problem(`G2 registry declares \`${row.action}\`, which the contract enum does not have — 登记表声明了契约没有的 \`${row.action}\`（${registryRef(row.action)}）`);
  if (!scope.has(row.action)) problem(`G2 registry row \`${row.action}\` is outside the declared scope — \`${row.action}\` 不在声明的 scope 内（${registryRef(row.action)}）`);
}

const rowByAction = new Map(registry.rows.map((row) => [row.action, row]));
const productionBySide = { ts: tsProduction, java: javaProduction };
const sideLabel = { ts: 'ts', java: 'java' };

// G3: every claim is corroborated against the extracted production sets.
for (const row of registry.rows) {
  for (const side of ['ts', 'java']) {
    const hits = productionBySide[side].get(row.action) ?? [];
    const claimed = row.producedBy.includes(side);
    if (claimed && hits.length === 0) {
      problem(`G3 \`${row.action}\` is declared produced by ${side}, but no literal write point was found — \`${row.action}\` 声称由 ${side} 产出，但扫描不到字面量写入点（${registryRef(row.action)}）`);
    }
    if (!claimed && hits.length > 0) {
      problem(`G3 \`${row.action}\` is declared absent on ${side}, but ${hits.map((hit) => `${hit.label}:${hit.line}`).join(', ')} writes it — \`${row.action}\` 声称在 ${side} 缺席，但上述位置在写它（${registryRef(row.action)}）`);
    }
  }
}
for (const word of scope) {
  const hits = [
    ...(tsProduction.get(word) ?? []).map((hit) => `ts:${hit.label}:${hit.line}`),
    ...(javaProduction.get(word) ?? []).map((hit) => `java:${hit.label}:${hit.line}`),
  ];
  if (hits.length > 0 && !rowByAction.has(word)) {
    problem(`G3 \`${word}\` is produced (${hits.join(', ')}) but no registry row declares it — \`${word}\` 有产出，但登记表没有对应行`);
  }
}

// G4: an asymmetric action names the absent side's owner, reason and trigger; a symmetric action
// carries no stale absence entry.
for (const row of registry.rows) {
  const absent = row.absentOn ?? {};
  const producedSides = ['ts', 'java'].filter((side) => row.producedBy.includes(side));
  if (producedSides.length === 0) {
    problem(`G4 \`${row.action}\` is in the registry but produced by neither side — \`${row.action}\` 在登记表里却两侧都不产出（${registryRef(row.action)}）`);
    continue;
  }
  if (producedSides.length === 1) {
    const other = producedSides[0] === 'ts' ? 'java' : 'ts';
    const entry = absent[other];
    if (!entry) {
      problem(`G4 \`${row.action}\` is produced only by ${producedSides[0]}, but absentOn.${other} is missing — \`${row.action}\` 只由 ${producedSides[0]} 产出，但缺 absentOn.${other}（${registryRef(row.action)}）`);
    } else {
      for (const field of ['reason', 'owner', 'trigger']) {
        if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
          problem(`G4 \`${row.action}\` absentOn.${other}.${field} is empty — ${row.action} 的 absentOn.${other}.${field} 为空（${registryRef(row.action)}）`);
        }
      }
    }
  } else {
    for (const side of producedSides) {
      if (absent[side]) {
        problem(`G4 \`${row.action}\` is produced by both sides, but absentOn.${side} remains (stale declaration) — \`${row.action}\` 两侧都产出，却仍留着 absentOn.${side}（过期声明）（${registryRef(row.action)}）`);
      }
    }
  }
  for (const side of Object.keys(absent)) {
    if (side !== 'ts' && side !== 'java') {
      problem(`G4 \`${row.action}\` has absentOn.${side}, which is not a known side — \`${row.action}\` 的 absentOn 有未知的侧 \`${side}\`（${registryRef(row.action)}）`);
    }
  }
}

// G5: every cited test exists and still contains the cited case; a producing side cites at least one.
const sideRoot = { ts: join(ROOT, 'Server-NestJS'), java: JAVA_REPO };
for (const row of registry.rows) {
  for (const side of row.producedBy) {
    const tests = row.tests?.[side];
    if (!Array.isArray(tests) || tests.length === 0) {
      problem(`G5 \`${row.action}\` is produced by ${side} but declares no test — \`${row.action}\` 由 ${side} 产出，却没声明测试（${registryRef(row.action)}）`);
    }
  }
  for (const [side, tests] of Object.entries(row.tests ?? {})) {
    if (!Array.isArray(tests)) die(`registry row ${row.action} tests.${side} is not an array — ${row.action} 的 tests.${side} 不是数组`);
    const base = sideRoot[side];
    if (!base) continue;
    for (const pointer of tests) {
      if (typeof pointer !== 'string') die(`registry row ${row.action} has a non-string test pointer — ${row.action} 的测试指针不是字符串`);
      const hash = pointer.lastIndexOf('#');
      if (hash <= 0 || hash === pointer.length - 1) {
        problem(`G5 malformed test pointer \`${pointer}\` on \`${row.action}\` — 测试指针格式不对（${registryRef(row.action)}）`);
        continue;
      }
      const file = pointer.slice(0, hash);
      const caseName = pointer.slice(hash + 1);
      const full = join(base, file);
      if (!existsSync(full)) {
        problem(`G5 \`${row.action}\` cites a missing test file: ${side}:${file} — 被引测试文件不存在（${registryRef(row.action)}）`);
        continue;
      }
      const source = readFileSync(full, 'utf8');
      if (!source.includes(caseName)) {
        problem(`G5 \`${row.action}\` cites a case ${side}:${file}#${caseName} that is no longer present — 被引用例已不在该文件（${registryRef(row.action)}）`);
      }
    }
  }
}

// G6: the prose that is the only evidence of the boundary still says what the registry quotes.
const docRoot = { ts: join(ROOT, 'Server-NestJS'), java: JAVA_REPO };
for (const row of registry.rows) {
  for (const [side, entry] of Object.entries(row.absentOn ?? {})) {
    const doc = entry?.doc;
    if (!doc || typeof doc !== 'object') {
      problem(`G6 \`${row.action}\` absentOn.${side} carries no doc anchor — \`${row.action}\` 的 absentOn.${side} 没有文档锚点（${registryRef(row.action)}）`);
      continue;
    }
    const base = docRoot[doc.repo];
    if (!base) {
      problem(`G6 \`${row.action}\` absentOn.${side} names unknown doc repo \`${doc.repo}\` — 未知的文档仓 \`${doc.repo}\`（${registryRef(row.action)}）`);
      continue;
    }
    const full = join(base, doc.file ?? '');
    if (typeof doc.file !== 'string' || typeof doc.mustContain !== 'string' || doc.mustContain.trim() === '') {
      problem(`G6 \`${row.action}\` absentOn.${side}.doc is incomplete — \`${row.action}\` 的 absentOn.${side}.doc 不完整（${registryRef(row.action)}）`);
      continue;
    }
    if (!existsSync(full)) {
      problem(`G6 \`${row.action}\` anchor file is missing: ${doc.repo}:${doc.file} — 锚点文件不存在（${registryRef(row.action)}）`);
      continue;
    }
    if (!readFileSync(full, 'utf8').includes(doc.mustContain)) {
      problem(`G6 \`${row.action}\` anchor ${doc.repo}:${doc.file} no longer contains \`${doc.mustContain}\` — 锚点句子已改掉（${registryRef(row.action)}）`);
    }
  }
}

// G7: every declared record field is read off each production write point. A field the declaration
// pins to null must not appear (one extra), a field it pins to a value must appear with that value
// (one missing, or a wrong value), and a pin whose value is not a literal is a malfunction, not a
// pass. `action` is checked on both sides; `source` and `releaseLookups` only on TS, whose row
// object carries them. `releaseLookupsWhenProduced` is optional: a row that omits it (the release
// row, whose column is dynamic evidence) is not checked for that field.
for (const row of registry.rows) {
  const declared = row.fields;
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) {
    die(`registry row ${row.action} has no fields object for G7 — ${row.action} 没有供 G7 使用的 fields 对象`);
  }
  const unknown = Object.keys(declared).filter((key) => !PIN_FIELDS.some((pin) => pin.declaredKey === key));
  if (unknown.length > 0) {
    die(`registry row ${row.action} fields has unknown key(s): ${unknown.join(', ')} — ${row.action} 的 fields 有未知键`);
  }
  for (const pin of PIN_FIELDS) {
    if (!(pin.declaredKey in declared) && !pin.optional) {
      die(`registry row ${row.action} fields lacks \`${pin.declaredKey}\` — ${row.action} 的 fields 缺 \`${pin.declaredKey}\``);
    }
  }
  if (declared.action !== row.action) {
    problem(`G7 \`${row.action}\` fields.action pins \`${declared.action}\` — 声明的 fields.action 与行动作不符（${registryRef(row.action)}）`);
  }

  const renderValue = (value) => (value === null || value === undefined ? 'null' : `\`${value}\``);
  for (const pin of PIN_FIELDS) {
    if (!(pin.declaredKey in declared)) continue;
    const expected = declared[pin.declaredKey] ?? null;
    if (expected !== null && !row.producedBy.some((side) => SIDE_PIN_WRITE_KEYS[side].includes(pin.writeKey))) {
      problem(`G7 \`${row.action}\` pins \`${pin.writeKey}\` to ${renderValue(expected)}, but no producing side carries that field — \`${row.action}\` 钉了 \`${pin.writeKey}\`，却没有产出一侧带该字段（${registryRef(row.action)}）`);
    }
    for (const side of row.producedBy) {
      if (!SIDE_PIN_WRITE_KEYS[side].includes(pin.writeKey)) continue;
      for (const hit of productionBySide[side].get(row.action) ?? []) {
        const unreadable = (hit.unreadable ?? []).find((entry) => entry.key === pin.writeKey);
        if (unreadable) {
          die(`${side} write point ${hit.label}:${unreadable.line} gives \`${pin.writeKey}\` a non-literal value — ${side} 写入点 ${hit.label}:${unreadable.line} 的 \`${pin.writeKey}\` 不是字面量，闸读不出`);
        }
        const actual = hit.fields?.[pin.writeKey] ?? null;
        if (actual === expected) continue;
        const kind = expected === null
          ? 'sets a field the declaration pins to null (one extra) — 多一个'
          : actual === null
            ? 'omits a field the declaration pins (one missing) — 少一个'
            : 'disagrees with the declaration — 取值不符';
        problem(`G7 \`${row.action}\` ${side} write point ${hit.label}:${hit.line} ${kind}: \`${pin.writeKey}\` is ${renderValue(actual)}, declaration pins ${renderValue(expected)} — G7 字段钉失败（${registryRef(row.action)}）`);
      }
    }
  }
}

const producedInScope = (side) => [...scope].filter((word) => productionBySide[side].has(word)).length;
const counts = `contract ${contract.length} · ts-vocab ${tsVocab.length} · java-vocab ${javaVocabWords.length} · scope ${scope.size} · produced ts=${producedInScope('ts')} java=${producedInScope('java')} · declarations ${registry.rows.length}`;

if (problems.length > 0) {
  for (const message of problems) console.error(`✗ ${message}`);
  console.error(`✗ ${problems.length} problem(s) — ${problems.length} 处问题`);
  console.error(`   ${counts}`);
  process.exit(1);
}

console.log('✓ cross-side action gate passed — 跨侧动作门禁通过');
console.log(`   ${counts}`);
