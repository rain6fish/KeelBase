// SPDX-License-Identifier: Apache-2.0

/**
 * Tests for scripts/repin-node22-alpine.mjs (node:test, zero dependencies).
 *
 * Every case builds a throwaway tree holding exactly the five files and ten references the script
 * understands, then runs the real script against it. The replacement case also carries a tiny compose
 * file so the script's post-write run of `check-pinned-images.mjs` really executes and has to pass —
 * the exit code asserted here is the one an operator sees.
 *
 * Run: node --test scripts/repin-node22-alpine.test.mjs
 *
 * `scripts/repin-node22-alpine.mjs` 的测试（node:test，零依赖）。
 *
 * 每个用例搭一棵一次性树，正好放脚本认识的那五个文件与十处引用，然后对它们跑**真脚本**。改写用例还带
 * 一份极小的编排文件，好让脚本在写完后真的去跑 `check-pinned-images.mjs` 并且必须通过 —— 这里断言的
 * 退出码就是操作者看到的那个。
 *
 * 运行：node --test scripts/repin-node22-alpine.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'repin-node22-alpine.mjs');
const OLD = 'sha256:' + '0'.repeat(64);
const NEW = 'sha256:' + '1'.repeat(64);
const ALPINE = 'sha256:' + 'f'.repeat(64);

const from = (digest) =>
  [
    `FROM node:22-alpine@${digest} AS server-build`,
    `FROM node:22-alpine@${digest} AS server`,
    `FROM node:22-alpine@${digest} AS admin-build`,
    '',
  ].join('\n');

function fixture(digest = OLD) {
  return {
    Dockerfile: from(digest),
    'Dockerfile.single': from(digest),
    '.github/workflows/image-scan-weekly.yml': [
      'jobs:',
      '  scan:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: node-22-alpine',
      `        ref: node:22-alpine@${digest}`,
      '',
    ].join('\n'),
    'docs/manual/offline-deploy.md': [
      '# Pull base images by digest',
      `docker pull node:22-alpine@${digest}`,
      '',
    ].join('\n'),
    'docs/manual/supply-chain.md': [
      '### Base images',
      '',
      '| Reference | Digest | Where |',
      '|---|---|---|',
      `| \`node:22-alpine\` | \`${digest}\` | \`Dockerfile:24\` |`,
      `| \`node:22-alpine\` | \`${digest}\` | \`Dockerfile:24\` |`,
      '',
    ].join('\n'),
    'docker-compose.yml': ['services:', '  db:', `    image: alpine:3.24@${ALPINE}`, ''].join('\n'),
  };
}

/** Build a fixture tree and return its dir plus helpers. / 搭夹具树，返回目录与助手函数。 */
function withTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-repin-'));
  try {
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), body);
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, '--root', dir, ...args], { encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return {
    dir,
    run,
    read: (name) => readFileSync(join(dir, name), 'utf8'),
    write: (name, body) => writeFileSync(join(dir, name), body),
  };
}

test('rewrites all ten references and the gate passes', () => {
  const tree = withTree(fixture());
  try {
    const r = tree.run('--digest', NEW);
    assert.equal(r.status, 0, r.out);
    for (const name of [
      'Dockerfile',
      'Dockerfile.single',
      '.github/workflows/image-scan-weekly.yml',
      'docs/manual/offline-deploy.md',
      'docs/manual/supply-chain.md',
    ]) {
      const body = tree.read(name);
      assert.ok(body.includes(NEW), `${name} carries the new digest`);
      assert.ok(!body.includes(OLD), `${name} no longer carries the old digest`);
    }
    assert.match(r.out, /pinned|按摘要钉住/, 'the real gate ran and reported green');
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});

test('rejects a malformed digest before writing', () => {
  const tree = withTree(fixture());
  try {
    const r = tree.run('--digest', 'sha256:not-hex');
    assert.equal(r.status, 1);
    assert.match(r.out, /malformed digest|摘要格式非法/);
    assert.equal(tree.read('Dockerfile'), fixture().Dockerfile);
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});

test('dry run reports the plan and writes nothing', () => {
  const tree = withTree(fixture());
  try {
    const r = tree.run('--digest', NEW, '--dry-run');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /dry run|dry-run/i);
    for (const [name, body] of Object.entries(fixture())) {
      assert.equal(tree.read(name), body, `${name} is untouched`);
    }
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});

test('check lists one digest, and goes red when they disagree', () => {
  const tree = withTree(fixture());
  try {
    const ok = tree.run('--check');
    assert.equal(ok.status, 0, ok.out);
    assert.ok(ok.out.includes(OLD));
    assert.match(ok.out, /10/);

    tree.write('Dockerfile', from(NEW));
    const bad = tree.run('--check');
    assert.equal(bad.status, 1);
    assert.match(bad.out, /different digests|不同摘要/);
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});

test('refuses to write when the default root is not a git worktree', () => {
  const tree = withTree(fixture());
  try {
    // Copy the script into a tree with no .git of its own, then omit --root so the default applies.
    // 把脚本复制进一棵没有自己 .git 的树，再省略 --root，让默认根生效。
    mkdirSync(join(tree.dir, 'scripts'), { recursive: true });
    const copy = join(tree.dir, 'scripts', 'repin-node22-alpine.mjs');
    copyFileSync(SCRIPT, copy);
    const r = spawnSync(process.execPath, [copy, '--digest', NEW], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(`${r.stdout}${r.stderr}`, /not a git worktree|不是 git worktree/);
    assert.equal(tree.read('Dockerfile'), fixture().Dockerfile);
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});

test('refuses to edit when the site count moved', () => {
  const files = fixture();
  files.Dockerfile = from(OLD).replace(/^FROM node:22-alpine.*\n/m, '');
  const tree = withTree(files);
  try {
    const r = tree.run('--digest', NEW);
    assert.equal(r.status, 1);
    assert.match(r.out, /expected 3|期望 3/);
    assert.ok(tree.read('Dockerfile').includes(OLD), 'the file was not rewritten');
  } finally {
    rmSync(tree.dir, { recursive: true, force: true });
  }
});
