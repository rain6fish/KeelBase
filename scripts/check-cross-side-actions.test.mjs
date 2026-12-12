// SPDX-License-Identifier: Apache-2.0

/**
 * Regression tests for check-cross-side-actions.mjs (node:test, zero dependencies).
 *
 * The gate exists to be made red. Each case mutates one declaration or one source fact in a
 * throwaway tree and requires the gate to name what changed: dropping a word from the TS union,
 * moving a write point, a Java file that starts writing the absent action, a deleted boundary
 * sentence, a renamed cited test, and a stale declaration. Two cases prove the fail-closed side:
 * a scan that finds no write point, and a contract enum under the floor, must exit 2 rather than 0.
 * G7 cases pin each declared record field against both sides' write points (an extra `outcome` or
 * `releaseLookups`, a missing `source`, a wrong value) and prove a non-literal value exits 2. The B2
 * cases pin the weekly workflow to this suite, to the four TS specs plus `AuditActionTest`, and to the
 * two contract-matrix checks, so the schedule runs more than the static comparison.
 *
 * Run: node --test scripts/check-cross-side-actions.test.mjs
 *
 * 回归测试：check-cross-side-actions.mjs（node:test，零依赖）。
 *
 * 这道闸存在的意义就是能被改红。每个用例在一次性目录树里改掉一条声明或一个源码事实，要求闸点名改了什么：
 * TS 联合类型掉一个词、写入点挪走、Java 文件开始写缺席的动作、边界句子被删、被引测试改名、声明过期。另有
 * 两例证明 fail-closed：扫描零写入点、契约枚举低于下限，都必须退出 2 而不是 0。G7 用例把声明里的每个记录
 * 字段对两侧写入点取证（多写 `outcome` 或 `releaseLookups`、少写 `source`、取值不符），并证明非常量取值退出
 * 2。B2 用例把每周工作流钉到本套测试、钉到四个 TS spec 与 `AuditActionTest`，并钉到两处契约矩阵检查，使
 * 定时运行不止跑静态比较。
 *
 * 运行：node --test scripts/check-cross-side-actions.test.mjs
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./check-cross-side-actions.mjs', import.meta.url));

const WORDS = [
  'chat', 'tool_call', 'navigate', 'error', 'login', 'plan', 'analyze', 'knowledge',
  'delegate', 'tool_confirmation', 'flow_node', 'content_blocked', 'effect_revoke',
  'audit_review', 'claim_release', 'claim_settle',
];

const SETTLE_CASE = '落定：action/source 都是 claim_settle';
const RELEASE_CASE = 'a claim_release row is a decision';
const JAVA_CASE = 'releaseWritesOneRow';
const ANCHOR = '**`claim_settle` is accepted as a word, not produced as a row.**';

const TMP = [];
after(() => {
  for (const dir of TMP) fs.rmSync(dir, { recursive: true, force: true });
});

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function registry() {
  return {
    version: 1,
    scope: ['claim_release', 'claim_settle'],
    rows: [
      {
        action: 'claim_release',
        producedBy: ['ts', 'java'],
        absentOn: {},
        tests: {
          ts: [`src/governance-shared/services/write.spec.ts#${RELEASE_CASE}`],
          java: ['keelbase4j-runtime/src/test/java/cn/com/keelbase/runtime/ClaimReleaseIsOnTheChainTest.java#releaseWrites'],
        },
        fields: { action: 'claim_release', sourceWhenProduced: 'claim_release', outcomeWhenProduced: null },
      },
      {
        action: 'claim_settle',
        producedBy: ['ts'],
        absentOn: {
          java: {
            reason: 'This runtime writes no settle row.\n\n本运行时不写落定行。',
            owner: 'The Java line adopts it on trigger.\n\nJava 线在触发后接纳。',
            trigger: 'The first external write grant.\n\n首个外部写 grant。',
            doc: { repo: 'java', file: 'README.md', mustContain: ANCHOR },
          },
        },
        tests: {
          ts: [`src/governance-shared/services/write.spec.ts#${SETTLE_CASE}`],
          java: [],
        },
        fields: { action: 'claim_settle', sourceWhenProduced: 'claim_settle', outcomeWhenProduced: null, releaseLookupsWhenProduced: null },
      },
    ],
  };
}

function makeFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-side-actions-'));
  TMP.push(base);
  const root = path.join(base, 'main');
  const java = path.join(base, 'java');

  const union = WORDS.map((word) => `'${word}'`).join(' | ');
  write(
    path.join(root, 'Server-NestJS/src/governance-shared/services/audit.service.ts'),
    `export interface AuditEntry {\n  action: ${union};\n}\n`,
  );
  write(
    path.join(root, 'Server-NestJS/src/governance-shared/services/write.ts'),
    [
      'export class WriteClaim {',
      '  async release() {',
      '    const audit = await this.auditService.log({',
      "      userId: '1',",
      "      action: 'claim_release',",
      "      detail: 'released',",
      "      source: 'claim_release',",
      '    });',
      '    return audit.id;',
      '  }',
      '  async settle() {',
      '    const audit = await this.auditService.log({',
      "      userId: '1',",
      "      action: 'claim_settle',",
      "      detail: 'settled (not_applicable)',",
      "      source: 'claim_settle',",
      '    });',
      '    return audit.id;',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  write(
    path.join(root, 'Server-NestJS/src/governance-shared/services/write.spec.ts'),
    `it('${SETTLE_CASE}', () => {});\nit('${RELEASE_CASE}', () => {});\n`,
  );
  write(
    path.join(root, 'Server-NestJS/specs/protocol/schemas/v5/audit-payload.schema.json'),
    JSON.stringify({ properties: { action: { enum: WORDS } } }, null, 2),
  );
  write(path.join(root, 'specs/protocol/action-production.json'), JSON.stringify(registry(), null, 2));

  write(
    path.join(java, 'keelbase4j-protocol/src/main/java/cn/com/keelbase/protocol/AuditAction.java'),
    [
      'package cn.com.keelbase.protocol;',
      'import java.util.List;',
      'public final class AuditAction {',
      '    public static final List<String> VOCABULARY = List.of(',
      `            ${WORDS.map((word) => `"${word}"`).join(', ')});`,
      '}',
      '',
    ].join('\n'),
  );
  write(
    path.join(java, 'keelbase4j-core/src/main/java/cn/com/keelbase/runtime/WriteClaimReleaseService.java'),
    'package cn.com.keelbase.runtime;\nclass WriteClaimReleaseService {\n  void release() {\n    audit.append("claim_release", actor.userId(), detail);\n  }\n}\n',
  );
  write(
    path.join(java, 'keelbase4j-runtime/src/test/java/cn/com/keelbase/runtime/ClaimReleaseIsOnTheChainTest.java'),
    `class ClaimReleaseIsOnTheChainTest {\n  void ${JAVA_CASE}() {}\n}\n`,
  );
  write(path.join(java, 'README.md'), `# Runtime\n\n${ANCHOR}\n`);

  return { root, java };
}

function run(fixture, extra = []) {
  return spawnSync(process.execPath, [SCRIPT, '--root', fixture.root, '--java', fixture.java, ...extra], {
    encoding: 'utf8',
  });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('a clean fixture passes and prints the summary — 干净夹具通过并打印汇总', () => {
  const fixture = makeFixture();
  const result = run(fixture);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /contract 16 · ts-vocab 16 · java-vocab 16 · scope 2 · produced ts=2 java=1 · declarations 2/);
});

test('G1: dropping a word from the TS union is red — TS 联合类型掉一个词 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/audit.service.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(" | 'claim_settle'", ''), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G1 contract has `claim_settle` but ts lacks it/);
});

test('G3: moving the settle write point is red — 落定写入点挪走 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("action: 'claim_settle'", "action: 'claim_release'"), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G3 `claim_settle` is declared produced by ts, but no literal write point was found/);
});

test('G3: Java starting to write the absent action is red — Java 开始写缺席动作 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.java, 'keelbase4j-core/src/main/java/cn/com/keelbase/runtime/WriteClaimReleaseService.java');
  fs.appendFileSync(file, '// audit.append("claim_settle", actor.userId(), detail);\n', 'utf8');
  const stillGreen = run(fixture);
  assert.equal(stillGreen.status, 0, 'a commented-out append must not count — 注释里的 append 不算');

  fs.writeFileSync(
    file,
    'package cn.com.keelbase.runtime;\nclass WriteClaimReleaseService {\n  void settle() {\n    audit.append("claim_settle", actor.userId(), detail);\n  }\n}\n',
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G3 `claim_settle` is declared absent on java, but/);
});

test('G4: a stale absence entry on a two-sided action is red — 两侧都产出却留着缺席条目 ⇒ 红', () => {
  const fixture = makeFixture();
  const registryFile = path.join(fixture.root, 'specs/protocol/action-production.json');
  const data = readJson(registryFile);
  data.rows[1].producedBy = ['ts', 'java'];
  fs.writeFileSync(registryFile, JSON.stringify(data, null, 2), 'utf8');
  const javaFile = path.join(fixture.java, 'keelbase4j-core/src/main/java/cn/com/keelbase/runtime/WriteClaimReleaseService.java');
  fs.appendFileSync(javaFile, 'class S { void s() { audit.append("claim_settle", u, d); } }\n', 'utf8');

  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G4 `claim_settle` is produced by both sides, but absentOn.java remains/);
});

test('G4: a one-sided action without absentOn is red — 单侧产出却没有缺席条目 ⇒ 红', () => {
  const fixture = makeFixture();
  const registryFile = path.join(fixture.root, 'specs/protocol/action-production.json');
  const data = readJson(registryFile);
  data.rows[1].absentOn = {};
  fs.writeFileSync(registryFile, JSON.stringify(data, null, 2), 'utf8');

  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G4 `claim_settle` is produced only by ts, but absentOn.java is missing/);
});

test('G5: renaming a cited case is red — 被引用例改名 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.spec.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(SETTLE_CASE, 'renamed settle case'), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G5 `claim_settle` cites a case .* that is no longer present/);
});

test('G6: deleting the boundary sentence is red — 边界句子被删 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.java, 'README.md');
  fs.writeFileSync(file, '# Runtime\n', 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G6 `claim_settle` anchor java:README.md no longer contains/);
});

test('G2: a declaration for a word outside the contract is red — 声明了契约没有的词 ⇒ 红', () => {
  const fixture = makeFixture();
  const registryFile = path.join(fixture.root, 'specs/protocol/action-production.json');
  const data = readJson(registryFile);
  data.rows[1].action = 'claim_settled';
  fs.writeFileSync(registryFile, JSON.stringify(data, null, 2), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G2 registry declares `claim_settled`, which the contract enum does not have/);
});

test('G0: a production scan with no write point exits 2, not 0 — 产出扫描零命中 ⇒ 退出 2', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/auditService\.log\(/g, 'sink('), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /TS production scan found no audit log call site/);
});

test('G0: a contract enum under the floor exits 2 — 契约枚举低于下限 ⇒ 退出 2', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/specs/protocol/schemas/v5/audit-payload.schema.json');
  fs.writeFileSync(file, JSON.stringify({ properties: { action: { enum: ['chat', 'plan', 'claim_settle'] } } }), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /contract enum has 3 words/);
});

// ── G7: the declaration's fields are read off the production write points ─────────────────────────

test('G7: a settle write point that adds outcome is red — 落定行多写 outcome ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace("source: 'claim_settle',", "source: 'claim_settle',\n      outcome: 'executed',"),
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_settle` ts write point .*one extra.*outcome/);
});

test('G7: a settle write point that drops source is red — 落定行少写 source ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("      source: 'claim_settle',\n", ''), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_settle` ts write point .*one missing.*source/);
});

test('G7: a settle write point with the wrong source value is red — 落定行 source 取值不符 ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("source: 'claim_settle'", "source: 'claim_release'"), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_settle` ts write point .*disagrees with the declaration.*source/);
});

test('G7: a Java release write point that passes an outcome is red — Java 释放行带 outcome ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.java, 'keelbase4j-core/src/main/java/cn/com/keelbase/runtime/WriteClaimReleaseService.java');
  fs.writeFileSync(
    file,
    'package cn.com.keelbase.runtime;\nclass WriteClaimReleaseService {\n  void release() {\n    audit.append("claim_release", actor.userId(), detail, false, "executed");\n  }\n}\n',
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_release` java write point .*one extra.*outcome/);
});

test('G7: a declaration pin with no matching write-point value is red — 声明取值与写入点不符 ⇒ 红', () => {
  const fixture = makeFixture();
  const registryFile = path.join(fixture.root, 'specs/protocol/action-production.json');
  const data = readJson(registryFile);
  data.rows[1].fields.outcomeWhenProduced = 'executed';
  fs.writeFileSync(registryFile, JSON.stringify(data, null, 2), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_settle` ts write point .*one missing.*outcome/);
});

test('G7: a non-literal TS field value exits 2 — TS 字段取值非常量 ⇒ 退出 2', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace("source: 'claim_settle'", 'source: settleSource'), 'utf8');
  const result = run(fixture);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /non-literal value/);
});

test('G7: a non-literal Java outcome exits 2 — Java outcome 非常量 ⇒ 退出 2', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.java, 'keelbase4j-core/src/main/java/cn/com/keelbase/runtime/WriteClaimReleaseService.java');
  fs.appendFileSync(
    file,
    'class S { void s() { audit.append("claim_release", u, d, false, computedOutcome); } }\n',
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /non-literal value/);
});

test('G7: a settle write point that adds releaseLookups is red — 落定行多写 releaseLookups ⇒ 红', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace("source: 'claim_settle',", "source: 'claim_settle',\n      releaseLookups: '{\"count\":0}',"),
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /G7 `claim_settle` ts write point .*one extra.*releaseLookups/);
});

test('G7: a dynamic releaseLookups on the release row is skipped when undeclared — 释放行动态 releaseLookups 未声明则跳过', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace("source: 'claim_release',", "source: 'claim_release',\n      releaseLookups: evidence.releaseLookups,"),
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 0, result.stderr);
});

test('G7: a non-literal releaseLookups on the settle row exits 2 — 落定行 releaseLookups 非常量 ⇒ 退出 2', () => {
  const fixture = makeFixture();
  const file = path.join(fixture.root, 'Server-NestJS/src/governance-shared/services/write.ts');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8').replace("source: 'claim_settle',", "source: 'claim_settle',\n      releaseLookups: settleEvidence,"),
    'utf8',
  );
  const result = run(fixture);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /non-literal value/);
});

// ── B2: the weekly workflow runs this regression suite and the design's wider case set ───────────

test('B2: the weekly workflow runs this suite in the same job — 每周工作流在同作业跑本测试', () => {
  const workflowFile = path.join(path.dirname(SCRIPT), '..', '.github/workflows/cross-side-actions-weekly.yml');
  const workflow = fs.readFileSync(workflowFile, 'utf8');
  assert.match(workflow, /^\s*run:\s*node --test scripts\/check-cross-side-actions\.test\.mjs\s*$/m);
  assert.doesNotMatch(workflow, /continue-on-error/);
});

test('B2: the weekly workflow runs the root CLI suite — 每周工作流跑根 CLI 全量套件', () => {
  const workflowFile = path.join(path.dirname(SCRIPT), '..', '.github/workflows/cross-side-actions-weekly.yml');
  const workflow = fs.readFileSync(workflowFile, 'utf8');
  assert.match(
    workflow,
    /name: Run the root CLI suite in the same job[\s\S]*?\n\s*run: npm run cli:test\s*$/m,
    'weekly workflow must run `npm run cli:test` in the same job — 每周工作流必须在同一作业里跑 `npm run cli:test`',
  );
  assert.doesNotMatch(
    workflow,
    /continue-on-error/,
    'the CLI suite must not be allowed to fail silently — CLI 套件不得静默失败',
  );
});

test('B2: the weekly workflow runs the four named TS specs and AuditActionTest — 每周工作流跑四个 TS spec 与 AuditActionTest', () => {
  const workflowFile = path.join(path.dirname(SCRIPT), '..', '.github/workflows/cross-side-actions-weekly.yml');
  const workflow = fs.readFileSync(workflowFile, 'utf8');
  const specs = [
    'src/governance-shared/services/write-claim-decision.service.spec.ts',
    'src/governance-shared/services/target-status-reconcile.spec.ts',
    'src/governance-shared/services/audit-answers.service.spec.ts',
    'src/governance-shared/services/audit-export-vocabulary.spec.ts',
  ];
  for (const spec of specs) assert.ok(workflow.includes(spec), `weekly workflow must run ${spec}`);
  assert.match(workflow, /npx jest[\s\S]*?--forceExit --silent/);
  assert.match(workflow, /working-directory: java-repo/);
  assert.match(workflow, /mvn -B -ntp -pl keelbase4j-protocol -Dtest=AuditActionTest test/);
  assert.match(workflow, /missing required artifact/);
  assert.doesNotMatch(workflow, /continue-on-error/);
});

test('B2: the weekly workflow runs both contract-matrix checks — 每周工作流跑两处契约矩阵检查', () => {
  const workflowFile = path.join(path.dirname(SCRIPT), '..', '.github/workflows/cross-side-actions-weekly.yml');
  const workflow = fs.readFileSync(workflowFile, 'utf8');
  assert.match(
    workflow,
    /name: The TypeScript main row matches its contract pin\s*\n\s*run: node scripts\/check-contract-matrix\.mjs\s*$/m,
    'weekly workflow must check the TS main row against the contract pin — 每周工作流必须按契约 pin 校验 TS 的 main 行',
  );
  assert.match(
    workflow,
    /name: The Java rows match the 4J release pins\s*\n\s*run: node scripts\/sync-4j-matrix\.mjs --check --4j java-repo\s*$/m,
    'weekly workflow must check the Java rows against the sibling checkout — 每周工作流必须按同级仓检出校验 Java 行',
  );
  // The sibling checkout is shallow unless told otherwise, and a shallow one carries no release tags:
  // `--check` exits 2 on that rather than comparing. Tags and history are what make the step usable.
  // 同级仓检出默认是浅的，而浅检出不带发布 tag：`--check` 会以退出码 2 结束而不是做比较。tag 与历史
  // 正是这一步可用的前提。
  assert.match(
    workflow,
    /repository: rain6fish\/KeelBase4J[\s\S]*?fetch-depth: 0/,
    'the sibling checkout must carry tags and history — 同级仓检出必须带 tag 与历史',
  );
  // Both rows are read off the checkouts on disk, so the checks belong after the artifact check and
  // before any Java/Maven setup — nothing about them depends on the toolchain.
  // 两处行都读自磁盘上的检出，故检查应排在构件检查之后、任何 Java/Maven 装配之前 —— 它们不依赖工具链。
  const artifact = workflow.indexOf('missing required artifact');
  const tsCheck = workflow.indexOf('node scripts/check-contract-matrix.mjs');
  const javaCheck = workflow.indexOf('node scripts/sync-4j-matrix.mjs --check');
  const javaSetup = workflow.indexOf('actions/setup-java');
  assert.ok(artifact >= 0 && tsCheck > artifact, 'matrix checks must come after the artifact check — 矩阵检查必须在构件检查之后');
  assert.ok(javaCheck > artifact, 'matrix checks must come after the artifact check — 矩阵检查必须在构件检查之后');
  assert.ok(tsCheck < javaSetup && javaCheck < javaSetup, 'matrix checks must not depend on the Java toolchain — 矩阵检查不得依赖 Java 工具链');
  assert.doesNotMatch(
    workflow,
    /continue-on-error/,
    'the matrix checks must not fail silently — 矩阵检查不得静默失败',
  );
});
