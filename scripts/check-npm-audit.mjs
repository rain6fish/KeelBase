#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0

/**
 * `npm audit` gate with a dated exemption list
 *
 * The project runs two dependency-audit lines: `npm audit` over the Server-NestJS production tree,
 * and osv-scanner over every lockfile. The scanner line can accept a recorded finding with a reason,
 * an owner and an expiry; the npm line had no way to accept one, so a single advisory published
 * between two pushes turned the whole `supply-chain` job red while nothing in the tree had changed
 * (measured 2026-12-01, and again on 2026-12-03). This wrapper keeps the npm line's verdict but reads
 * the same exemption list, so the two lines agree on what has been accepted and until when.
 *
 * Three properties matter before changing it.
 *
 * 1. **A failed audit must never look like a clean audit.** `npm audit` can fail for reasons that are
 *    not findings: no registry access, a corrupt lockfile, an npm error object. Those exit 2 (未核),
 *    never 0: the tree was not verified, and an unverified tree must not read as clean.
 * 2. **The key is the same shape the scanner gate uses.** `scope | lockfile | package | GHSA id`.
 *    Scope is part of the key, so a dev-only row cannot accept a production finding. A package with
 *    several advisories needs every one of them recorded.
 * 3. **An exemption is debt with a date.** Every matched row needs a non-empty `reason`, `owner` and
 *    `expiry` (YYYY-MM-DD, +08). A row that is untriaged or past its expiry fails the run even when
 *    no finding fires, so the list cannot quietly become permanent.
 *
 * 带到期日豁免清单的 `npm audit` 门禁
 *
 * 项目有两条依赖审计线：对 Server-NestJS 生产依赖树的 `npm audit`，以及对每一份锁文件的 osv-scanner。
 * 扫描器那条线早已能接受带理由、责任人与到期日的登记；npm 这条线没有任何接受机制，于是两次推送之间
 * 新发布的一条公告，会在树一字节未变的情况下把整个 `supply-chain` job 压红（2026-12-01 实测，12-03 再现）。
 * 本包装保留 npm 线的判定，但读同一份豁免清单，使两条线对「接受过什么、接受至何时」说法一致。
 *
 * 改动之前，有三件事值得知道。
 *
 * 1. **审计失败绝不能被读成审计干净。** `npm audit` 的失败可能根本不是发现：没有 registry 访问、
 *    锁文件损坏、npm 自己的 error 对象。这些一律退出 2（未核），绝不退 0：这棵树没有被核过，
 *    而没核过的树不能被读成干净。
 * 2. **匹配键与扫描器门禁同一形状。** `scope | lockfile | package | GHSA id`。scope 是键的一部分，
 *    所以仅开发期的条目不能接受生产发现；同一个包挂多条公告时，每一条都必须登记。
 * 3. **豁免是带日期的债。** 每条命中的登记都要有非空的 `reason`、`owner`、`expiry`（YYYY-MM-DD，+08）。
 *    缺 triage 或已过期的条目即便当前没有发现触发也判红，免得清单悄悄变成永久。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = path.join(ROOT, 'Server-NestJS');
const LOCKFILE = 'Server-NestJS/package-lock.json';
const BASELINE_FILE = path.join(ROOT, 'scripts', 'dependency-scan-baseline.json');
const TRIAGE_FIELDS = ['reason', 'owner', 'expiry'];
const GATED_BANDS = new Set(['high', 'critical']);
const GHSA_ID = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i;

function log(msg) {
  console.log(`[npm-audit] ${msg}`);
}

function fail(msg) {
  console.error(`[npm-audit] ${msg}`);
}

/** 未核 is its own outcome: neither a pass nor an ordinary finding. */
function unverified(reason) {
  fail(`未核 (unverified) — ${reason}`);
  fail('未核 (unverified) — this run does NOT prove the tree is clean / 本次运行不证明这棵树干净');
  process.exit(2);
}

function todayInShanghai() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function auditInvocation() {
  if (process.platform === 'win32') {
    // Node refuses to spawn a .cmd wrapper without a shell on Windows (EINVAL). Passing the whole
    // line as one string keeps the deprecation warning for (shell, args) out of the output.
    // Windows 上 Node 不给 .cmd 包装脚本开壳就拒绝启动（EINVAL）。整条命令作为一个字符串传入，
    // 免得（shell, args）组合的弃用告警混进输出。
    return { command: 'npm.cmd audit --omit=dev --json', args: [], shell: true };
  }
  return { command: 'npm', args: ['audit', '--omit=dev', '--json'], shell: false };
}

function normalizeId(id) {
  const match = String(id).match(GHSA_ID);
  return match ? match[0].toUpperCase() : String(id);
}

function baselineKey(entry) {
  return `${entry.scope}|${entry.lockfile}|${entry.package}|${normalizeId(entry.id)}`;
}

function readBaseline() {
  if (!fs.existsSync(BASELINE_FILE)) return [];
  const parsed = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
  return parsed.findings || [];
}

function runAudit() {
  const invocation = auditInvocation();
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: APP_DIR,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: invocation.shell,
  });
  if (result.error) unverified(`could not run npm audit: ${result.error.message}`);
  const stdout = (result.stdout || '').trim();
  if (!stdout) unverified(`npm audit produced no JSON (exit ${result.status})`);
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    unverified(`npm audit output is not JSON (exit ${result.status})`);
  }
  if (report.error) unverified(`npm audit reported an error: ${JSON.stringify(report.error)}`);
  if (!report.vulnerabilities || typeof report.vulnerabilities !== 'object') {
    unverified('npm audit JSON has no vulnerabilities object');
  }
  return report;
}

function installedVersion(lock, pkg) {
  return (
    lock?.packages?.[`node_modules/${pkg}`]?.version ||
    lock?.dependencies?.[pkg]?.version ||
    'unknown'
  );
}

function readLockfile() {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package-lock.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * High/critical advisories in the production tree. A package whose `via` lists only dependency names
 * is affected through one of them; that dependency has its own entry in the report, so it is not a
 * finding of its own here.
 *
 * 生产树里的高危/严重公告。若某个包的 `via` 只列了依赖名，说明它是由某个依赖带出来的；
 * 那个依赖在报告里有自己的条目，所以这里不把它另算一条发现。
 */
function collectFindings(report, lock) {
  const findings = [];
  for (const [pkg, vuln] of Object.entries(report.vulnerabilities)) {
    const severity = String(vuln.severity || '').toLowerCase();
    if (!GATED_BANDS.has(severity)) continue;
    const advisories = (vuln.via || []).filter((via) => via && typeof via === 'object');
    for (const advisory of advisories) {
      const advisorySeverity = String(advisory.severity || severity).toLowerCase();
      if (!GATED_BANDS.has(advisorySeverity)) continue;
      const url = String(advisory.url || '');
      const match = url.match(GHSA_ID);
      findings.push({
        scope: 'production',
        lockfile: LOCKFILE,
        package: pkg,
        version: installedVersion(lock, pkg),
        id: match ? match[0].toUpperCase() : url || `npm-source-${advisory.source}`,
        severity: advisorySeverity.toUpperCase(),
      });
    }
  }
  const unique = new Map(findings.map((finding) => [baselineKey(finding), finding]));
  return [...unique.values()].sort((a, b) => baselineKey(a).localeCompare(baselineKey(b)));
}

function triageProblems(entries, today) {
  const problems = [];
  for (const entry of entries) {
    const key = baselineKey(entry);
    const missing = TRIAGE_FIELDS.filter(
      (field) => typeof entry[field] !== 'string' || entry[field].trim() === '',
    );
    if (missing.length) {
      problems.push({ key, kind: 'missing', detail: `missing ${missing.join(', ')}` });
      continue;
    }
    const expiry = entry.expiry.trim();
    const parsed = new Date(`${expiry}T00:00:00Z`);
    const wellFormed =
      /^\d{4}-\d{2}-\d{2}$/.test(expiry) &&
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === expiry;
    if (!wellFormed) {
      problems.push({ key, kind: 'invalid-expiry', detail: `expiry "${entry.expiry}" is not YYYY-MM-DD` });
    } else if (expiry < today) {
      problems.push({ key, kind: 'expired', detail: `expired on ${expiry} (today is ${today})` });
    }
  }
  return problems;
}

function evaluate(findings, entries, today = todayInShanghai()) {
  const accepted = new Map(entries.map((entry) => [baselineKey(entry), entry]));
  const relevantEntries = entries.filter(
    (entry) => entry.scope === 'production' && entry.lockfile === LOCKFILE,
  );
  const fresh = findings.filter((finding) => !accepted.has(baselineKey(finding)));
  const baselined = findings.filter((finding) => accepted.has(baselineKey(finding)));
  return { fresh, baselined, problems: triageProblems(relevantEntries, today) };
}

function suggestedRow(finding) {
  return JSON.stringify(
    {
      scope: finding.scope,
      lockfile: finding.lockfile,
      package: finding.package,
      version: finding.version,
      id: finding.id,
      severity: finding.severity,
      reason: '',
      owner: '',
      expiry: '',
    },
    null,
    2,
  );
}

function report(report, evaluation, verbose) {
  const counts = report.metadata?.vulnerabilities || {};
  log(`production closure: high=${counts.high ?? 0} critical=${counts.critical ?? 0} moderate=${counts.moderate ?? 0} low=${counts.low ?? 0}`);
  log(`gated findings: ${evaluation.fresh.length + evaluation.baselined.length} (${evaluation.baselined.length} recorded)`);

  if (verbose) {
    for (const finding of evaluation.baselined) {
      log(`  accepted: ${finding.package}@${finding.version} ${finding.id} ${finding.severity}`);
    }
  }

  if (evaluation.problems.length) {
    fail(`FAIL — ${evaluation.problems.length} production exemption(s) are untriaged, malformed or expired:`);
    for (const problem of evaluation.problems) fail(`  - ${problem.key} — ${problem.detail}`);
    fail('FAIL — 生产依赖的豁免条目缺理由/责任人/到期，或已过期。');
    fail('Give every entry a real reason, an owner, and an expiry (YYYY-MM-DD, +08); re-decide rather than extending a date.');
    fail('每条都要写真实理由、责任人、到期日（+08）；要延期，先重新裁决。');
  }

  if (evaluation.fresh.length) {
    fail(`FAIL — ${evaluation.fresh.length} high/critical finding(s) that the baseline does not record:`);
    for (const finding of evaluation.fresh) {
      fail(`  - ${finding.lockfile} ${finding.package}@${finding.version} ${finding.id} [${finding.severity}]`);
      for (const line of suggestedRow(finding).split('\n')) fail(`    ${line}`);
    }
    fail('Either upgrade the dependency, or record the exception in scripts/dependency-scan-baseline.json with a reason, an owner and an expiry (YYYY-MM-DD, +08).');
    fail('请升级该依赖；确实要保留的，在 scripts/dependency-scan-baseline.json 登记，并补上理由、责任人、到期日（YYYY-MM-DD，+08）。');
  }

  return evaluation.problems.length === 0 && evaluation.fresh.length === 0;
}

function selftest() {
  const today = '2026-12-05';
  const row = (over = {}) => ({
    scope: 'production',
    lockfile: LOCKFILE,
    package: 'glob',
    version: '10.4.5',
    id: 'GHSA-5j98-mcp5-4vw2',
    severity: 'HIGH',
    reason: 'recorded debt',
    owner: 'maintainer',
    expiry: '2027-02-08',
    ...over,
  });
  const report = (packageName, severity, ids) => ({
    vulnerabilities: {
      [packageName]: {
        severity,
        via: ids.map((id) => ({
          severity,
          url: `https://github.com/advisories/${id}`,
        })),
      },
    },
    metadata: { vulnerabilities: { high: 1, critical: 0, moderate: 0, low: 0 } },
  });
  let failures = 0;
  const check = (label, ok, detail) => {
    console.log(`[npm-audit] ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures += 1;
  };

  const lock = { packages: { 'node_modules/glob': { version: '10.4.5' } } };
  const findings = collectFindings(report('glob', 'high', ['GHSA-5j98-mcp5-4vw2']), lock);
  check('collect: one high advisory becomes one finding', findings.length === 1, `${findings.length}`);
  check('collect: GHSA id is keyed without decoration', findings[0]?.id === 'GHSA-5J98-MCP5-4VW2', findings[0]?.id);

  const empty = evaluate(findings, [], today);
  check('red: unrecorded high fails', empty.fresh.length === 1, `${empty.fresh.length} new`);

  const accepted = evaluate(findings, [row()], today);
  check('green: a complete, unexpired row accepts it', accepted.fresh.length === 0 && accepted.problems.length === 0);

  const expired = evaluate(findings, [row({ expiry: '2026-12-04' })], today);
  check('red: an expired row is a failure', expired.problems.some((p) => p.kind === 'expired'));

  const untriaged = evaluate(findings, [row({ reason: '' })], today);
  check('red: a row without a reason is a failure', untriaged.problems.some((p) => p.kind === 'missing'));

  const devScoped = evaluate(findings, [row({ scope: 'dev' })], today);
  check('red: a dev-scoped row does not accept a production finding', devScoped.fresh.length === 1);

  const moderate = collectFindings(report('glob', 'moderate', ['GHSA-5j98-mcp5-4vw2']), lock);
  check('green: moderate findings are not gated', moderate.length === 0);

  const two = collectFindings(
    report('glob', 'high', ['GHSA-5j98-mcp5-4vw2', 'GHSA-aaaa-bbbb-cccc']),
    lock,
  );
  const oneRow = evaluate(two, [row()], today);
  check('red: every advisory on a package needs its own row', oneRow.fresh.length === 1, `${oneRow.fresh.length} new`);

  if (failures) {
    fail(`selftest: ${failures} check(s) failed`);
    process.exit(1);
  }
  log(`selftest: all checks passed`);
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('usage: node scripts/check-npm-audit.mjs [--verbose] [--selftest]');
    return;
  }
  if (args.has('--selftest')) {
    selftest();
    return;
  }
  const reportData = runAudit();
  const findings = collectFindings(reportData, readLockfile());
  const entries = readBaseline();
  const evaluation = evaluate(findings, entries);
  if (!report(reportData, evaluation, args.has('--verbose'))) process.exit(1);
  log('PASS — every high/critical finding in the production tree is recorded or absent');
  log('PASS — 生产树里的高危/严重发现均已登记或不存在');
}

main();
