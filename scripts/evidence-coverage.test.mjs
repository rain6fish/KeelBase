// SPDX-License-Identifier: Apache-2.0

/**
 * R-23: the `/10` verifier must check the package's own coverage statement, and the canonical must
 * add it for `/10` only.
 *
 * The signature proves the statement was signed; it says nothing about whether the statement is
 * self-consistent or whether it is even present. Each negative case below starts from the contract's
 * v10 sample, breaks exactly one aspect, and requires the verifier to fail — a missing section, a
 * `complete` verdict beside a non-empty gap list, and a gap entry without an id.
 *
 * The last test is the other half: the shared canonical appends `coverage` only for
 * `keelbase-audit-evidence/10`. Replaying it for `/1`–`/9` with a coverage property present must
 * produce bytes without the key — that is what keeps every stored old signature valid.
 *
 * 运行：node --test scripts/*.test.mjs（npm run cli:test）。
 *
 * R-23：`/10` 验证器必须检查这份包自己的覆盖声明，而 canonical 必须只对 `/10` 追加它。
 *
 * 签名证明的是「声明被签过」，对「声明是否自洽、是否存在」什么都没说。下面每个负例都从契约的 v10
 * 样例出发，只破坏一个方面，并要求验证器判 FAIL —— 缺段、`complete` 旁边挂着非空缺口、缺口条目缺 id。
 *
 * 最后一条是另一半：共享 canonical 只对 `keelbase-audit-evidence/10` 追加 `coverage`。拿一份带
 * coverage 属性的输入按 `/1`–`/9` 重放，产出的字节里不能有这个键 —— 已存的旧签名因此保持有效。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { evidencePackageCanonical } from '../Server-NestJS/scripts/lib/evidence-package-canonical.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = resolve(__dirname, '../Server-NestJS/scripts');
const SAMPLE = resolve(
  __dirname,
  '../Server-NestJS/specs/protocol/schemas/v10/samples/evidence-package-v10.json',
);

const sample = () => JSON.parse(readFileSync(SAMPLE, 'utf8'));

/** Run the offline verifier on one package; HTML mode keeps the run from writing benchmark files. */
function run(pkg) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-coverage-'));
  try {
    const pkgPath = join(dir, 'pkg.json');
    const outPath = join(dir, 'report.html');
    writeFileSync(pkgPath, JSON.stringify(pkg));
    const r = spawnSync(
      process.execPath,
      [join(SCRIPTS, 'verify-evidence.mjs'), pkgPath, '--format=html', '--out', outPath],
      { encoding: 'utf8', cwd: dir },
    );
    return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('baseline: the v10 sample passes', () => {
  const r = run(sample());
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /验证结论：PASS/);
  assert.match(r.out, /✓ coverage 段（\/10 必填）/);
});

test('missing coverage section: the verifier fails', () => {
  const pkg = sample();
  delete pkg.coverage;
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ coverage 段（\/10 必填）/);
});

test('verdict complete with gaps: the verifier fails', () => {
  const pkg = sample();
  pkg.coverage.verdict = 'complete';
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ coverage 自洽：complete ⇒ 无缺口/);
});

test('no gaps but a non-complete verdict: the verifier fails', () => {
  const pkg = sample();
  pkg.coverage.gaps = [];
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ coverage 自洽：无缺口 ⇒ complete/);
});

test('a gap entry without an id: the verifier fails', () => {
  const pkg = sample();
  pkg.coverage.gaps[0].id = '';
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ coverage.gaps 每条都有 id/);
});

test('canonical: coverage is appended for /10 only, never for /1–/9', () => {
  const base = {
    report: { summary: { executed: 1 }, hashChain: { valid: true }, effectDiffs: [] },
    compliance: [],
    chain: [],
    releaseReadings: [],
    rowRoles: [],
    coverage: { verdict: 'partial', gaps: [{ id: 'x' }] },
    exportedAt: '2026-12-24T00:00:00.000Z',
  };
  for (const version of ['1', '2', '5', '8', '9']) {
    const bytes = evidencePackageCanonical({ ...base, format: `keelbase-audit-evidence/${version}` });
    assert.equal(bytes.includes('"coverage"'), false, `/${version} must not carry coverage: ${bytes}`);
  }
  const tenth = evidencePackageCanonical({ ...base, format: 'keelbase-audit-evidence/10' });
  assert.equal(tenth.includes('"coverage"'), true, tenth);
  // Position, not only presence: after `rowRoles`, before `exportedAt`.
  assert.ok(
    tenth.indexOf('"rowRoles"') < tenth.indexOf('"coverage"') &&
      tenth.indexOf('"coverage"') < tenth.indexOf('"exportedAt"'),
    tenth,
  );
});
