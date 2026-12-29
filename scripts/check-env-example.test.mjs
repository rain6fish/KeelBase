// SPDX-License-Identifier: Apache-2.0
// Regression tests for scripts/check-env-example.mjs: a schema that parses to nothing must not print a
// pass. The check compares three lists (schema keys, required keys, documented keys); if the schema
// regex stops matching after a rewrite of `env.config.ts`, every loop iterates zero times and the old
// script still printed "147 variables, all present ✓" — a green line that compared nothing. Each case
// builds a throwaway tree and runs the real script against it, so the exit code asserted here is the
// exit code CI gets.
//
// scripts/check-env-example.mjs 的回归测试：解析出 0 条 schema 不许打印通过。本闸比对三份清单
// （schema 键、必填键、文档键）；若 `env.config.ts` 改写后正则不再命中，旧脚本三个循环都空转，
// 却照样打印「147 个变量全部都在 ✓」—— 一条什么都没比的绿线。每个用例搭一棵一次性树跑**真脚本**，
// 于是这里断言的退出码就是 CI 拿到的退出码。
//
// usage: node --test scripts/check-env-example.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-env-example.mjs');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

function run(root) {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function makeTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-env-example-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

const TEMPLATE = (keys) => `${keys.map((k) => `${k}=x`).join('\n')}\n`;

// The shape a rewrite could take: the key is quoted or assigned, so `^  FOO: Joi.…` no longer matches.
// 改写可能出现的形状：键带了引号或改成赋值，`^  FOO: Joi.…` 不再命中。
const UNPARSEABLE_SCHEMA = `import * as Joi from 'joi';
export const schema = {
  'JWT_SECRET': Joi.string().required(),
  'LOG_LEVEL': Joi.string().default('info'),
};
`;

const PARSEABLE_BUT_OPTIONAL = `import * as Joi from 'joi';
export const schema = Joi.object({
  JWT_SECRET: Joi.string(),
  LOG_LEVEL: Joi.string().default('info'),
});
`;

function treeWith(schemaSource, docKeys = ['JWT_SECRET', 'LOG_LEVEL']) {
  return makeTree({
    'Server-NestJS/src/config/env.config.ts': schemaSource,
    'Server-NestJS/.env.example': TEMPLATE(['JWT_SECRET', 'LOG_LEVEL']),
    'Server-NestJS/.env.production.example': TEMPLATE(['JWT_SECRET']),
    'Server-NestJS/.env.staging.example': TEMPLATE(['JWT_SECRET']),
    'CLAUDE.md': `### 6.1\n\n${docKeys.join(' ')}\n\n### 6.2\n`,
  });
}

test('a schema that parses to 0 keys fails instead of printing a pass', () => {
  const dir = treeWith(UNPARSEABLE_SCHEMA);
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /0 个 schema 变量|解析出 0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a schema with keys but no .required() fails — the required-variable half would compare nothing', () => {
  const dir = treeWith(PARSEABLE_BUT_OPTIONAL);
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /required|必填/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real repository still passes', () => {
  const r = run(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /schema 变量.*都在/);
});
