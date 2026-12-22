// SPDX-License-Identifier: Apache-2.0

/**
 * F-162: the `/9` verifier must prove the role projection covers the chain exactly once.
 *
 * The signature proves the projection was signed; it says nothing about whether the projection is
 * complete or one-to-one with `chain`. Each negative case below starts from the contract's v9 sample,
 * breaks exactly one aspect, and requires the verifier to fail — a missing entry, a duplicated
 * `auditRowId`, an extra entry, and a reorder.
 *
 * 运行：node --test scripts/*.test.mjs（npm run cli:test）。
 *
 * F-162：`/9` 验证器必须证明角色投影恰好覆盖链一次。
 *
 * 签名证明的是「这份投影被签过」，对「它是否完整、是否与 `chain` 一一对应」什么都没说。下面每个
 * 负例都从契约的 v9 样例出发，只破坏一个方面，并要求验证器判 FAIL —— 缺一条、`auditRowId` 重复、
 * 多一条、换序。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = resolve(__dirname, '../Server-NestJS/scripts');
const SAMPLE = resolve(
  __dirname,
  '../Server-NestJS/specs/protocol/schemas/v9/samples/evidence-package-v9.json',
);

const sample = () => JSON.parse(readFileSync(SAMPLE, 'utf8'));

/** Run the offline verifier on one package; HTML mode keeps the run from writing benchmark files. */
function run(pkg) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-rowroles-'));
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

test('baseline: the v9 sample passes', () => {
  const r = run(sample());
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /验证结论：PASS/);
});

test('missing entry: the verifier fails', () => {
  const pkg = sample();
  pkg.rowRoles.pop();
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ rowRoles 与 chain 行数一致/);
  assert.match(r.out, /✗ rowRoles 与 chain 逐行对应/);
});

test('duplicate auditRowId: the verifier fails', () => {
  const pkg = sample();
  pkg.rowRoles[1].auditRowId = pkg.rowRoles[0].auditRowId;
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /✗ rowRoles 的 auditRowId 唯一/);
});

test('extra entry: the verifier fails', () => {
  const pkg = sample();
  pkg.rowRoles.push({ ...pkg.rowRoles[0], auditRowId: 999999 });
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /rowRoles 与 chain 行数一致/);
});

test('reordered entries: the verifier fails', () => {
  const pkg = sample();
  pkg.rowRoles.reverse();
  const r = run(pkg);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /验证结论：FAIL/);
  assert.match(r.out, /rowRoles 与 chain 逐行对应/);
});
