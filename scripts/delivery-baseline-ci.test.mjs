#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * Exit-status contract of scripts/delivery-baseline-ci.mjs.
 *
 * The gap this pins: a pinned commit with **no CI run at all** used to exit 1, the same code as a red
 * run, so `delivery-baseline.sh` printed `ci FAIL` for a commit that was never observed. The reading
 * must say which of the two it is — "not observed" is unverified, never red.
 *
 * 本测试钉住 `scripts/delivery-baseline-ci.mjs` 的退出码契约：**钉住提交根本没有任何 CI run** 原先
 * 与「红」同为 exit 1，于是基线把「从未观测」印成 `ci FAIL`。两种读数必须分开：未观测是未核，不是红。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, 'delivery-baseline-ci.mjs');
const SHA = 'a'.repeat(40);

/** Serve the three repositories' runs; `mode` decides what each repository's run list looks like. */
function startStub(mode) {
  const repoOf = (path) => {
    const m = path.match(/^\/repos\/[^/]+\/([^/]+)\/actions\/runs/);
    return m ? m[1] : null;
  };
  const server = createServer((req, res) => {
    const repo = repoOf(req.url.split('?')[0]);
    if (req.url.includes('/jobs')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobs: [] }));
      return;
    }
    const names = repo === 'KeelBase-Vue-Pro' ? ['CI', 'Real-stack scenario gates'] : ['CI'];
    const runs = repo && mode !== 'none'
      ? names.map((name, i) => ({ id: i + 1, name, status: 'completed', conclusion: mode, html_url: `http://example/${i + 1}`, event: 'push', created_at: '2026-12-22T00:00:00Z', head_sha: SHA }))
      : [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ workflow_runs: runs }));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ server, port: server.address().port });
  }));
}

function run(port) {
  const args = [SCRIPT, '--keelbase', SHA, '--keelbase4j', SHA, '--keelbase-vue-pro', SHA];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, GITHUB_API_BASE: `http://127.0.0.1:${port}`, GITHUB_TOKEN: '', GH_TOKEN: '' },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('no CI run for the pinned commits is unobserved (exit 3), never red', async () => {
  const { server, port } = await startStub('none');
  try {
    const { code, out } = await run(port);
    assert.equal(code, 3, `expected exit 3 (unobserved), got ${code}\n${out}`);
    assert.match(out, /no CI run exists for this commit — not observed/);
    assert.doesNotMatch(out, /not green/);
  } finally { server.close(); }
});

test('a red run is a failure (exit 1)', async () => {
  const { server, port } = await startStub('failure');
  try {
    const { code, out } = await run(port);
    assert.equal(code, 1, `expected exit 1 (red), got ${code}\n${out}`);
    assert.match(out, /CI: failure/);
  } finally { server.close(); }
});

test('a green run is a pass (exit 0)', async () => {
  const { server, port } = await startStub('success');
  try {
    const { code, out } = await run(port);
    assert.equal(code, 0, `expected exit 0 (green), got ${code}\n${out}`);
    assert.doesNotMatch(out, /not observed/);
  } finally { server.close(); }
});
