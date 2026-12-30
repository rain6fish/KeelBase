// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-generated-samples.mjs: a run that compared zero generated files
// must fail. Before the floor, every spec could be skipped (renamed module directory, all-exempt specs,
// unparseable JSON) and the gate still printed "N 个生成文件与各自 spec 一致 ✓" for whatever was left —
// zero included.
//
// scripts/check-generated-samples.mjs 的回归测试：比对了 0 个生成文件必须失败。加下限之前，所有 spec 都
// 可能被静默跳过（模块目录改名、全在豁免表里、JSON 解析失败），而闸仍对剩下的东西打印「N 个生成文件与
// 各自 spec 一致 ✓」—— 哪怕剩下 0。
//
// usage: node --test scripts/check-generated-samples.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-generated-samples.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/**
 * A tree that is the real one's generated half, copied: every spec, the manifest, and each module the
 * manifest lists. Used to prove the per-module accounting: dropping one module's spec (or renaming its
 * directory) must be red and must name it, where the file floor alone would only say "something is off".
 *
 * 真仓生成那一半的副本：全部 spec、清单、以及清单里的每个模块。用来证明逐个模块的核算 —— 拿掉某个
 * 模块的 spec（或给它的目录改名）必须红且点名它，而只凭文件下限说不出是哪一个。
 */
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'kb-generated-samples-world-'));
  cpSync(join(REPO, 'package.json'), join(dir, 'package.json'));
  cpSync(join(REPO, 'specs'), join(dir, 'specs'), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(REPO, '.keelbase', 'manifest.json'), 'utf8'));
  mkdirSync(join(dir, '.keelbase'));
  writeFileSync(join(dir, '.keelbase', 'manifest.json'), JSON.stringify(manifest));
  for (const module_ of manifest.modules) {
    cpSync(join(REPO, 'Server-NestJS', 'src', module_), join(dir, 'Server-NestJS', 'src', module_), {
      recursive: true,
    });
  }
  // The other three groups the checker compares. / 本闸比对的另外三组。
  cpSync(join(REPO, 'Server-NestJS', 'src', 'ai', 'tools'), join(dir, 'Server-NestJS', 'src', 'ai', 'tools'), {
    recursive: true,
  });
  cpSync(join(REPO, 'Front-Flutter', 'lib', 'features'), join(dir, 'Front-Flutter', 'lib', 'features'), {
    recursive: true,
  });
  cpSync(join(REPO, 'Web-Admin-Vue', 'src', 'api'), join(dir, 'Web-Admin-Vue', 'src', 'api'), { recursive: true });
  cpSync(join(REPO, 'Web-Admin-Vue', 'src', 'views'), join(dir, 'Web-Admin-Vue', 'src', 'views'), {
    recursive: true,
  });
  return dir;
}

test('a tree with no specs compares nothing and fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kb-generated-samples-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '0.0.0' }));
    mkdirSync(join(dir, 'specs'));
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /下限/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes, above the floor', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  const m = r.out.match(/(\d+) 个生成文件/);
  assert.ok(m, r.out);
  assert.ok(Number(m[1]) >= 100, `checked=${m[1]} should be above the floor`);
});

test('a copied world passes, so the negatives below fail for the reason they name', () => {
  const dir = world();
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /152 个生成文件/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one module’s spec removed is red and names that module', () => {
  const dir = world();
  try {
    rmSync(join(dir, 'specs', 'books.json'), { force: true });
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /清单里的生成模块 books 没有核到/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one module directory renamed is red and names that module', () => {
  const dir = world();
  try {
    renameSync(join(dir, 'Server-NestJS', 'src', 'books'), join(dir, 'Server-NestJS', 'src', 'bookstore'));
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /清单里的生成模块 books 没有核到/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a tree whose manifest lists nothing generated is red', () => {
  const dir = world();
  try {
    const manifest = JSON.parse(readFileSync(join(dir, '.keelbase', 'manifest.json'), 'utf8'));
    manifest.modules = [];
    writeFileSync(join(dir, '.keelbase', 'manifest.json'), JSON.stringify(manifest));
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /读不出生成模块清单/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
