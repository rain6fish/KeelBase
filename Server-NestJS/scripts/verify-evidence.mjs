#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0
/**
 * A2 审计证据包离线机器验证（证据分层 L1 离线复核）：审计机构/第三方不装 KeelBase 即可独立验证证据包。
 *
 * 输入：
 *   - keelbase-audit-evidence/1、/2、/5、/8、/9、/10：GET /audit/action-report/export 导出（单链全量，report+compliance+chain；
 *     /5 另加**入签**的 releaseReadings 段，/8 在释放条目内加冻结的 R-15 陈述，/9 另加**入签**的 rowRoles 段）。
 *   - keelbase-audit-evidence/3、/4、/6（① 证据根 AUDIT-ID）：GET /ai/governance/evidence-root/:resultType/:resultId 导出——
 *     单条业务动作跨链证据根（chains.aiAudit + chains.operationAudit 子链行 + side-effect 锚 + root 根锚；
 *     /4 加入签 coverage，/6 再加入签 targetStatusReadings）。
 *
 * 两种模式：
 *   - 无 --key：结构验证（包 /1 /2 /5：seq 连续 / hash 64hex / prevHash 连续 / 首行 genesis；证据根 /3 /4 /6：
 *     action/effect 存在、anchors hash 64hex、root.digest 可复现自洽）。
 *   - --key <AUDIT_HMAC_KEY[,PREVIOUS...]>：全量重算每条 payload 的 hash（canonicalJSON + HMAC，
 *     对齐协议 §2.2/§2.3）+ 根锚 digest + 证据包签名验证。
 *
 * 签名段（docs/evidence-root.spec.md §11）按形态分派，三种都认：
 *   - null：导出时未配任何密钥；
 *   - 字符串：历史 /1 /2 /3 包，按 HMAC 验（向后兼容）；
 *   - 对象 {hmac, sm2?}：HMAC 分支（需 --key）+ SM2 分支（需 --sm2-pubkey）各自独立断言。
 *   `--sm2-pubkey <hex|pem>` 用**验证方自持的公钥**做国密 SM2 验签（SM2-with-SM3）——这是「第三方持公钥
 *   离线独立验签」的落点；canonical 不含 signature 段自身，故**不**依赖包内 publicKey（仅作展示与一致性比对）。
 *   无 `--sm2-pubkey`：只做结构校验并明确标注「未验签」。**无国密库（宿主无 openssl）时明报「需国密库」
 *   并不判 PASS**——绝不静默降级（§11.2 硬要求）。
 *
 * 只 import Node 内置（crypto/fs/path/child_process/os），独立实现协议算法，与参考实现无关；
 * SM2 经宿主 openssl CLI 完成，**不引第三方国密库**。
 *
 * 用法：
 *   node scripts/verify-evidence.mjs <evidence.json> [--key <key>] [--sm2-pubkey <hex|pem>] [--format=json|html] [--lang zh|en] [--out <file>]
 * 输出：报告打印到标准输出，并写入 docs/benchmark/evidence-verify-<ts>.json 与 .md（默认 json 格式）。
 *   --format=html：由证据包生成**单文件自包含 HTML 报告**（交付物层 D-2，docs/evidence-report.spec.md）——
 *   渲染件复用 scripts/lib/evidence-report-html.mjs；默认 json 行为不变。
 */
import { createHmac, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, resolve, basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { renderHtml } from './lib/evidence-report-html.mjs';
import { parseArgs, keysFromFlags, langFromFlags } from './lib/cli-args.mjs';
import { canonicalJSON } from './lib/canonical-json.mjs';
import { evidencePackageCanonical } from './lib/evidence-package-canonical.mjs';
import { crossCheckEvidenceRoot } from './lib/evidence-crosscheck.mjs';
import {
  deriveEvidenceRootEvents,
  deriveReleaseEntryEvents,
  describeEvents,
} from './lib/event-provenance.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const { positional, flags } = parseArgs(process.argv.slice(2));
const fileArg = positional[0];
const keys = keysFromFlags(flags);
const formatOpt = flags.format === 'html' ? 'html' : 'json'; // 默认 json（与现状一致）
const langOpt = langFromFlags(flags);
const outOpt = typeof flags.out === 'string' && flags.out ? flags.out : null;
/** §11.2：第三方持公钥独立验签（不依赖应用内共享密钥）——hex 点或 PEM。 */
const sm2PubkeyOpt = typeof flags['sm2-pubkey'] === 'string' && flags['sm2-pubkey'] ? flags['sm2-pubkey'] : null;
/** §11.3：可选定期根锚文件——校验「本包在该日锚覆盖范围内」+ 锚自洽。 */
const anchorOpt = typeof flags.anchor === 'string' && flags.anchor ? flags.anchor : null;

if (!fileArg) {
  console.error('用法：node scripts/verify-evidence.mjs <evidence.json> [--key <AUDIT_HMAC_KEY[,PREVIOUS...]>] [--sm2-pubkey <hex|pem>] [--anchor <anchor.json>] [--format=json|html] [--lang zh|en] [--out <file>]');
  process.exit(1);
}

/** 链 hash：HMAC(key, `${prevHash ?? 'genesis'}|${canonical}`)（协议 §2.2）。 */
function chainHash(key, prevHash, payload) {
  return createHmac('sha256', key).update(`${prevHash ?? 'genesis'}|${canonicalJSON(payload)}`).digest('hex');
}

// ──────────────── §11 SM2 国密验签（委托宿主 openssl；本脚本保持无第三方依赖）────────────────
/** SM2 公钥 SPKI DER 前缀（26 字节）：id-ecPublicKey + SM2 OID 1.2.156.10197.1.301。 */
const SM2_SPKI_PREFIX = '3059301306072a8648ce3d020106082a811ccf5501822d034200';
const SM2_DEFAULT_USER_ID = '1234567812345678';

/** 结构合规判据（§11.2）：字段存在 + 格式合法；**不做密码学验签**。 */
function sm2StructureIssues(sm2) {
  const issues = [];
  if (sm2.alg !== 'SM2-with-SM3') issues.push(`alg 必须为 SM2-with-SM3（实得 ${JSON.stringify(sm2.alg)}）`);
  if (sm2.encoding !== 'raw' && sm2.encoding !== 'der') issues.push(`encoding 必须为 raw|der（实得 ${JSON.stringify(sm2.encoding)}）`);
  if (typeof sm2.userId !== 'string') issues.push('userId 必须为字符串（如实标注实际所用区分标识）');
  if (typeof sm2.publicKey !== 'string' || !/^(04[0-9a-f]{128}|0[23][0-9a-f]{64})$/.test(sm2.publicKey)) {
    issues.push('publicKey 必须为 04||x||y（130 hex）或 02/03||x（66 hex）');
  }
  const expectLen = sm2.encoding === 'raw' ? 128 : null;
  if (typeof sm2.value !== 'string' || !/^[0-9a-f]+$/.test(sm2.value)) issues.push('value 必须为 hex');
  else if (expectLen && sm2.value.length !== expectLen) issues.push(`encoding=raw 时 value 须为 ${expectLen} hex（实得 ${sm2.value.length}）`);
  return issues;
}

/** raw（r||s 各 32 字节）→ DER；已 DER 则原样返回。 */
function sm2SigToDer(valueHex, encoding) {
  const raw = Buffer.from(valueHex, 'hex');
  if (encoding === 'der') return raw;
  if (raw.length !== 64) throw new Error(`raw 签名须 64 字节（r||s），实得 ${raw.length}`);
  const enc = (v) => {
    let x = v;
    while (x.length > 1 && x[0] === 0) x = x.subarray(1);
    if (x[0] & 0x80) x = Buffer.concat([Buffer.from([0]), x]);
    return Buffer.concat([Buffer.from([0x02, x.length]), x]);
  };
  const body = Buffer.concat([enc(raw.subarray(0, 32)), enc(raw.subarray(32))]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

/**
 * 用 `--sm2-pubkey` 指定的公钥验签（§11.2）。
 * 返回 { ok, error }：ok=false + error=null 表示**验签不通过**；error 非空表示**环境/入参不可用**
 * （缺 openssl、公钥格式错）——两者严格区分，后者绝不降级为 PASS（执行包 §6.4）。
 */
function sm2Verify(canonical, pubkeyArg, sm2) {
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'kb-verify-'));
    const pubPath = join(dir, 'pub.pem');
    const sigPath = join(dir, 'sig.der');
    const keyform = writePubkey(pubkeyArg, pubPath);
    writeFileSync(sigPath, sm2SigToDer(sm2.value, sm2.encoding));
    const out = execFileSync(
      'openssl',
      ['dgst', '-sm3', '-verify', pubPath, '-keyform', keyform, '-signature', sigPath, '-sigopt', `distid:${sm2.userId}`],
      { input: Buffer.from(canonical, 'utf8'), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    return { ok: out.toString().includes('Verified OK'), error: null };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { ok: false, error: '需国密库：未找到 openssl（SM2 验签需宿主 openssl 1.1.1+；本脚本不引第三方依赖，故不降级为 PASS）' };
    }
    if (typeof err?.status === 'number') return { ok: false, error: null }; // openssl 报验签不通过（exit 1）
    return { ok: false, error: `openssl 调用失败：${err?.stderr?.toString().trim() || err?.message || err}` };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

/** 公钥入参（hex 点 / PEM 内容 / PEM 文件路径）→ 写入临时文件，返回 openssl `-keyform`。 */
function writePubkey(arg, pubPath) {
  if (arg.includes('-----BEGIN')) {
    writeFileSync(pubPath, arg);
    return 'PEM';
  }
  if (/^(04[0-9a-fA-F]{128}|0[23][0-9a-fA-F]{64})$/.test(arg)) {
    const hex = arg.toLowerCase();
    if (hex.startsWith('04')) {
      writeFileSync(pubPath, Buffer.from(SM2_SPKI_PREFIX + hex, 'hex'));
      return 'DER';
    }
    throw new Error('压缩公钥需先解压为 04||x||y 未压缩点再验签');
  }
  // 兜底：当作 PEM 文件路径（由调用方保证存在）
  writeFileSync(pubPath, readFileSync(arg));
  return 'PEM';
}

/** 打印可复制的验签命令（无 --sm2-pubkey 时的「未验签」提示，§11.2）。 */
function sm2CopyCommand(sm2) {
  return [
    `      node scripts/verify-evidence.mjs ${fileArg} --sm2-pubkey <你的公钥 hex 或 .pem>`,
    `      # 等价 openssl：openssl dgst -sm3 -verify pub.pem -signature <签名.der> -sigopt distid:${sm2.userId} <canonical 字节>`,
  ].join('\n');
}

/**
 * §11.3 根锚校验：本包是否落在该日锚的覆盖范围内 + 锚自身是否自洽（+ 锚的 SM2 签名，需 --sm2-pubkey）。
 * 返回 true = 校验失败。锚的发布渠道在 KeelBase 信任域之外——本函数只做**接收侧的独立复核**。
 */
function checkAnchorFile(anchorPath, ev) {
  let anchor;
  try {
    anchor = JSON.parse(readFileSync(anchorPath, 'utf8'));
  } catch (e) {
    bad('根锚可读', `无法解析 ${anchorPath}：${e.message}`);
    return true;
  }
  const digest = ev.root?.digest;
  const digests = Array.isArray(anchor.digests) ? anchor.digests : [];
  const inAnchor = typeof digest === 'string' && digests.includes(digest);
  inAnchor
    ? ok('本包 root.digest 在该日锚的覆盖范围内', `date=${anchor.date} count=${anchor.count}`)
    : bad('本包 root.digest 在该日锚的覆盖范围内', digest ? `${String(digest).slice(0, 16)}… 不在锚集合中` : '本包缺 root.digest');

  const expected = createHash('sha256').update(JSON.stringify([...new Set(digests)].sort())).digest('hex');
  const aggOk = expected === anchor.rootDigest;
  aggOk
    ? ok('锚 rootDigest 与 digests 聚合一致（本地复现 sha256(JSON.stringify(sorted))）')
    : bad('锚 rootDigest 与 digests 聚合一致', `期望 ${expected.slice(0, 16)}… 实得 ${String(anchor.rootDigest).slice(0, 16)}…`);

  if (anchor.sm2 && sm2PubkeyOpt) {
    const r = sm2Verify(String(anchor.rootDigest), sm2PubkeyOpt, anchor.sm2);
    if (r.error) {
      bad('锚 SM2 验签', r.error);
      return true;
    }
    r.ok ? ok('锚 SM2 验签（rootDigest 的国密签名）') : bad('锚 SM2 验签', '验签不通过（rootDigest 被改 / 公钥或 userId 不符）');
    return !inAnchor || !aggOk || !r.ok;
  }
  if (anchor.sm2) console.log('  — 未提供 --sm2-pubkey：锚的 SM2 签名未验（仅做覆盖范围与聚合自洽）。');
  return !inAnchor || !aggOk;
}

/**
 * 签名段形态分派与校验（§11.4 向后兼容 + §11.2 SM2）。
 * 形态：null（未配密钥）/ 字符串（历史包 = HMAC）/ 对象 {hmac, sm2?}（双签）。
 * 返回 true = 出现「签名校验失败」或「要求验签却不可用」——调用方据此置 FAIL（绝不静默 PASS）。
 *
 * 安全要点：SM2 的 canonical **不含 signature 段自身**（§11.2 防自签自引用），故包内 `publicKey`
 * 也在 canonical 之外、可被替换。因此验签**必须**用 `--sm2-pubkey` 由验证方独立提供信任公钥；
 * 包内 publicKey 仅作展示与追溯（两者都给出且不一致时，作为独立断言报出）。
 */
function checkSignatureBlock(sig, canonical, label) {
  if (sig == null) {
    console.log(`  — ${label}无 signature（导出时未配 AUDIT_HMAC_KEY/ENCRYPTION_KEY，亦未配 SM2_PRIVATE_KEY）。`);
    return false;
  }

  // 历史形态：字符串 = HMAC（v1/v2/v3 旧包）
  if (typeof sig === 'string') {
    if (keys.length === 0) {
      console.log('  — 未提供 --key，跳过历史字符串签名校验（该形态即 HMAC）。');
      return false;
    }
    const okH = keys.some((k) => createHmac('sha256', k).update(canonical).digest('hex') === sig);
    okH
      ? ok(`${label}签名（HMAC-SHA256 历史字符串形态）`, '导出后未被改动')
      : bad(`${label}签名`, '签名不匹配（导出后被改动或密钥不符）');
    return !okH;
  }

  if (typeof sig !== 'object') {
    bad(`${label}签名段结构`, `形态非法（${typeof sig}）`);
    return true;
  }

  let failed = false;

  // ── HMAC 分支（应用内快验）
  if (!('hmac' in sig)) {
    bad(`${label}签名段结构`, '对象形态缺 hmac 字段');
    failed = true;
  } else if (sig.hmac === null) {
    console.log(`  — ${label}signature.hmac 为 null（导出时未配对称密钥）。`);
  } else if (keys.length === 0) {
    console.log('  — 未提供 --key，跳过 HMAC 分支校验（不影响 SM2 分支）。');
  } else {
    const okH = keys.some((k) => createHmac('sha256', k).update(canonical).digest('hex') === sig.hmac);
    okH ? ok(`${label}签名 HMAC 分支（HMAC-SHA256）`, '应用内对称验通过') : bad(`${label}签名 HMAC 分支`, '签名不匹配');
    if (!okH) failed = true;
  }

  // ── SM2 分支（第三方独立验签）
  const sm2 = sig.sm2;
  if (sm2 == null) {
    console.log(`  — ${label}无 signature.sm2（未配 SM2_PRIVATE_KEY）：本包仅对称可验。`);
    return failed;
  }
  const issues = sm2StructureIssues(sm2);
  if (issues.length) {
    bad(`${label}signature.sm2 结构合规`, issues.join('；'));
    return true;
  }
  ok(`${label}signature.sm2 结构合规`, `alg=${sm2.alg} encoding=${sm2.encoding} userId=${sm2.userId} keyId=${sm2.keyId ?? '—'}`);

  if (!sm2PubkeyOpt) {
    console.log('  — 未提供 --sm2-pubkey：SM2 **仅做结构校验、未验签**（§11.2）。第三方验签：');
    console.log(sm2CopyCommand(sm2));
    return failed;
  }

  // 包内公钥 vs 验证方信任公钥：都给出且均为 hex 时直接比对（防「连公钥一起换掉」的替换包）
  if (typeof sm2.publicKey === 'string' && /^[0-9a-fA-F]+$/.test(sm2PubkeyOpt)) {
    sm2.publicKey.toLowerCase() === sm2PubkeyOpt.toLowerCase()
      ? ok(`${label}包内公钥与信任公钥一致`)
      : bad(`${label}包内公钥与信任公钥一致`, '不一致——包内 publicKey 可能被替换（canonical 不覆盖该字段）');
    if (sm2.publicKey.toLowerCase() !== sm2PubkeyOpt.toLowerCase()) failed = true;
  }

  const r = sm2Verify(canonical, sm2PubkeyOpt, sm2);
  if (r.error) {
    bad(`${label}signature.sm2 验签`, r.error);
    return true;
  }
  r.ok
    ? ok(`${label}signature.sm2 验签（SM2-with-SM3，第三方公钥独立验）`, `userId=${sm2.userId}`)
    : bad(`${label}signature.sm2 验签`, '验签不通过（内容被改 / 公钥或 userId 不符）');
  return failed || !r.ok;
}

const startMs = Date.now();
const cases = [];
const ok = (name, detail = '') => { cases.push({ name, pass: true, detail }); console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`); };
const bad = (name, detail = '') => { cases.push({ name, pass: false, detail }); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); };

let ev;
try { ev = JSON.parse(readFileSync(fileArg, 'utf8')); }
catch (e) { console.error(`✗ 无法读取证据包 JSON：${e.message}`); process.exit(1); }

console.log('═══ A2 审计证据包离线验证（不依赖 KeelBase）═══\n');
console.log(`证据包：${fileArg}`);

/**
 * The format namespace is **shared**: `/1` `/2` `/5` `/8` `/9` `/10` are packages, `/3` `/4` `/6` `/7` are
 * evidence roots. `/5` is the next package version (not `/3` — that number is the evidence root's) and
 * `/6` the next evidence-root version. `/6` adds a required `targetStatusReadings` section to the signed
 * canonical, `/7` adds a signed `revokeState`, `/8` the frozen R-15 statements inside each release
 * entry, `/9` a signed `rowRoles` section (one entry per chain row), and `/10` a signed `coverage`
 * statement — the package's own "what this reading cannot show"; `/3`–`/9` keep their historical bytes.
 *
 * 格式号是**共用**的：`/1` `/2` `/5` `/8` `/9` `/10` 是证据包，`/3` `/4` `/6` `/7` 是证据根。`/5` 是下一个包版本
 * （不是 `/3` —— 那个号属于证据根），`/6` 是下一个证据根版本，`/7` 证据根另带入签的 `revokeState`，
 * `/8` 证据包在释放条目上另带入签的 R-15 陈述，`/9` 证据包另带入签的 `rowRoles` 段（每条链行一条），
 * `/10` 证据包另带入签的 `coverage` 声明 —— 这份包自己的「看不了什么」；`/3`–`/9` 保持其历史字节不变。
 */
const isV7 = ev.format === 'keelbase-audit-evidence/7';
/** `/7` is the `/6` shape plus the signed `revokeState`, so it carries `targetStatusReadings` too. */
const isV6 = isV7 || ev.format === 'keelbase-audit-evidence/6';
const isV4 = isV6 || ev.format === 'keelbase-audit-evidence/4';
/**
 * Evidence-root shape: `/3` `/4` `/6` are the same shape; `/4` and `/6` each add a required section.
 * 证据根形状：/3 /4 /6 **同形**，/4 与 /6 各多一个必填段（coverage / targetStatusReadings）。
 */
const isV3 = isV4 || ev.format === 'keelbase-audit-evidence/3';
if (
  [
    'keelbase-audit-evidence/1',
    'keelbase-audit-evidence/2',
    'keelbase-audit-evidence/3',
    'keelbase-audit-evidence/4',
    'keelbase-audit-evidence/5',
    'keelbase-audit-evidence/6',
    'keelbase-audit-evidence/7',
    'keelbase-audit-evidence/8',
    'keelbase-audit-evidence/9',
    'keelbase-audit-evidence/10',
  ].includes(ev.format)
) {
  ok('格式版本', ev.format);
} else {
  bad('格式版本', ev.format ?? '(缺失)');
}

/**
 * One coverage statement, checked the same way wherever it appears: `/4` (evidence root) and `/10`
 * (period package). The section must exist, the verdict must be one of the three, every gap must
 * carry an id, and the verdict and the gap list must agree — `complete` beside a non-empty gap list,
 * or `partial` / `unknown` beside none, is a declaration that contradicts itself in the one
 * direction a reader cannot check offline.
 *
 * 同一份覆盖声明，出现在哪里都按同一套判：`/4`（证据根）与 `/10`（周期包）。段必须在、结论必须是三者
 * 之一、每条缺口必须有 id，且结论与缺口条数必须一致 —— `complete` 旁边挂着非空缺口，或
 * `partial` / `unknown` 旁边一条缺口也没有，都是拿读者离线查不了的那一面自相矛盾。
 */
function checkCoverageSection(c, label) {
  if (!c || typeof c !== 'object') {
    bad(`coverage 段（${label} 必填）`, '缺失或不是对象');
    return;
  }
  ok(
    `coverage 段（${label} 必填）`,
    `verdict=${c.verdict} · 缺口 ${Array.isArray(c.gaps) ? c.gaps.length : '?'} 条 · 登记表 ${c.registryRevision ?? '(缺失)'}`,
  );
  if (['complete', 'partial', 'unknown'].includes(c.verdict)) ok('coverage.verdict 取值合法', c.verdict);
  else bad('coverage.verdict 取值合法', String(c.verdict));
  let gapsReadable = false;
  if (Array.isArray(c.gaps) && c.gaps.every((g) => typeof g?.id === 'string' && g.id)) {
    ok('coverage.gaps 每条都有 id', `${c.gaps.length} 条`);
    gapsReadable = true;
  } else if (Array.isArray(c.gaps)) {
    bad('coverage.gaps 每条都有 id', '有条目缺 id（消费方无从取词条）');
  } else {
    bad('coverage.gaps 是数组', String(typeof c.gaps));
  }
  // Only judge the pair once the list is readable: a malformed list already failed above, and
  // comparing its length would say a second thing about the same defect.
  // 缺口表可读时才判这一对：畸形表已在上面失败，再拿它的长度作比较，等于对同一个缺陷说两遍。
  if (gapsReadable) {
    if (c.verdict === 'complete' && c.gaps.length > 0) {
      bad('coverage 自洽：complete ⇒ 无缺口', `${c.gaps.length} 条`);
    } else if (c.verdict !== 'complete' && c.gaps.length === 0) {
      bad('coverage 自洽：无缺口 ⇒ complete', `verdict=${c.verdict} 却一条缺口也没有`);
    } else {
      ok('coverage 自洽：结论与缺口条数一致', `verdict=${c.verdict} · ${c.gaps.length} 条`);
    }
  }
}

// `/4` and `/6` exist to state what they cannot show; missing that section means it is not that format.
// /4 与 /6 的整段要点是「一份包**不能**省略它看不了什么」⇒ 缺了就不是那一档，在这里失败而不是放过。
if (isV4) {
  checkCoverageSection(ev.coverage, '/4');
}

// `/7` exists to carry the revoke state: without it the section is not that format. This is the
// divide between «no revocation by us» (`revokeStatus: null`) and «this format does not say»
// (`revoke-status-not-carried`), so a package that lost the section must fail here instead of
// quietly deriving the honest «not carried».
//
// `/7` 的存在理由就是携带撤销态：缺了它就不是那一档。这一道分开「我方没有撤销过」（`revokeStatus: null`）
// 与「这个格式不说」（`revoke-status-not-carried`）—— 所以少了这一段必须在**这里**失败，而不是悄悄退回
// 那句诚实的「格式没带」。
if (ev.targetStatusReadings != null && !Array.isArray(ev.targetStatusReadings)) {
  bad('targetStatusReadings 是数组', String(typeof ev.targetStatusReadings));
}
if (isV7) {
  const r = ev.revokeState;
  if (!r || typeof r !== 'object') {
    bad('revokeState 段（/7 必填）', '缺失或不是对象');
  } else {
    ok(
      'revokeState 段（/7 必填）',
      `revokeStatus=${String(r.revokeStatus)} · targetSoftDeleted=${String(r.targetSoftDeleted)} · observedAt=${r.observedAt ?? '(缺失)'}`,
    );
    if (!['revoked', 'compensating', 'revoke_failed', null].includes(r.revokeStatus)) {
      bad('revokeState.revokeStatus 取值合法', String(r.revokeStatus));
    }
    if (!(r.targetSoftDeleted === true || r.targetSoftDeleted === false || r.targetSoftDeleted === null)) {
      bad('revokeState.targetSoftDeleted 为 true/false/null', String(r.targetSoftDeleted));
    }
    if (typeof r.observedAt !== 'string' || r.observedAt.length === 0 || Number.isNaN(Date.parse(r.observedAt))) {
      bad('revokeState.observedAt 为 ISO 时间串', String(r.observedAt));
    }
  }
}

// `/9` exists to carry the row roles: one entry per chain row, copying the recorded role columns
// (`triggerUserId` / `approverUserId` / `executorKind`) as stored. A package that lost the section
// must fail here instead of letting the absence read as «no roles recorded». `/10` is `/9` plus the
// coverage statement, so it must still carry the roles.
//
// `/9` 的存在理由就是携带行角色：每条链行一条，原样拷贝记录的角色列（`triggerUserId` / `approverUserId` /
// `executorKind`）。少了这一段必须在**这里**失败，而不是让缺席被读成「没有记录角色」。`/10` = `/9` +
// 覆盖声明，故仍必须携带角色。
const carriesRowRoles = ev.format === 'keelbase-audit-evidence/9' || ev.format === 'keelbase-audit-evidence/10';
if (carriesRowRoles) {
  if (!Array.isArray(ev.rowRoles)) {
    bad('rowRoles 段（/9 必填）', '缺失或不是数组');
  } else {
    ok(
      'rowRoles 段（/9 必填）',
      `${ev.rowRoles.length} 条 · chain ${Array.isArray(ev.chain) ? ev.chain.length : '?'} 行`,
    );
    const kinds = new Set(['person', 'agent', 'service', 'scheduler']);
    const badEntry = ev.rowRoles.find(
      (r) =>
        !r ||
        typeof r !== 'object' ||
        typeof r.auditRowId !== 'number' ||
        (r.executorKind !== null && !kinds.has(r.executorKind)),
    );
    badEntry
      ? bad('rowRoles 条目结构（auditRowId + executorKind 闭集）', JSON.stringify(badEntry).slice(0, 80))
      : ok('rowRoles 条目结构（auditRowId + executorKind 闭集）');

    // The signature proves the projection was signed; it does not prove the projection covers every
    // chain row exactly once. One missing entry plus one duplicate passes every per-entry check, so
    // the correspondence is asserted here: same count, unique ids, and the documented chain order.
    //
    // 签名证明的是「这份投影被签过」，不是「它恰好覆盖了每条链行一次」。缺一条再加一条重复，可以
    // 通过上面每一条逐项检查，故一一对应要在这里断言：行数相同、id 唯一、且与文档写明的链序一致。
    const chainRows = Array.isArray(ev.chain) ? ev.chain : [];
    const chainIds = chainRows.map((r) => r && r.id);
    const roleIds = ev.rowRoles.map((r) => (r && typeof r === 'object' ? r.auditRowId : undefined));
    const countsMatch = chainIds.length === roleIds.length;
    countsMatch
      ? ok('rowRoles 与 chain 行数一致', `${roleIds.length}`)
      : bad('rowRoles 与 chain 行数一致', `rowRoles ${roleIds.length} · chain ${chainIds.length}`);
    const uniqueIds = new Set(roleIds).size === roleIds.length;
    uniqueIds
      ? ok('rowRoles 的 auditRowId 唯一')
      : bad('rowRoles 的 auditRowId 唯一', '存在重复');
    const inChainOrder =
      countsMatch && uniqueIds && chainIds.every((id, i) => roleIds[i] === id);
    inChainOrder
      ? ok('rowRoles 与 chain 逐行对应（同序、同集合）', `seq 1–${chainIds.length}`)
      : bad('rowRoles 与 chain 逐行对应（同序、同集合）', '缺行 / 重复 / 多行 / 换序');
  }
}

// R-23: `/10` is `/9` plus a **required, signed** `coverage` statement. The period package is the
// artifact most likely to be read as a total ledger, so its silence is the most likely to be taken
// for completeness — the section must be here, and a package that lost it must not verify as if it
// had said something.
// R-23：`/10` = `/9` + **必填、入签**的 `coverage` 声明。周期包最容易被读成一本完整总账，它的沉默最
// 容易被当成完整 —— 这一段必须在；丢了它的包，不能验成「它已经说了什么」。
if (ev.format === 'keelbase-audit-evidence/10') {
  checkCoverageSection(ev.coverage, '/10');
}

// ────────────────────────── v1 / v2（单链全量，原有逻辑不变）──────────────────────────
let chainValid = false;
let rowsCount = 0;
let recomputed = 0;
let sideAnchorOk = true;
/** 失败定位（供 HTML 报告「断链 @ 行 N」；未失败为 undefined）。 */
let brokenAt;
/** §11 签名校验失败（含 SM2 验签不通过、要求验签却缺国密库）——独立于链判定，出现即 FAIL。 */
let sigFailed = false;
/** §11.3 根锚校验失败（包不在锚覆盖范围内 / 锚聚合不自洽）——出现即 FAIL。 */
let anchorFailed = false;
/** Cross-source check failed (the anchor set and the carried rows disagree) — any finding is a FAIL.
 *  跨来源交叉校验失败（锚集合与包内携带的行各说各的）—— 出现即 FAIL。 */
let crossFailed = false;

if (!isV3) {
  const rows = ev.chain ?? [];
  rowsCount = rows.length;
  if (rows.length > 0) ok('链行数', `${rows.length} 条（seq ${rows[0]?.seq}–${rows[rows.length - 1]?.seq}）`);
  else bad('链行数', '空链');

  // 1. 结构验证（无需密钥）
  let structural = true;
  const seqBad = rows.findIndex((r, i) => r.seq !== i + 1);
  if (seqBad > -1) { structural = false; brokenAt = rows[seqBad]?.seq ?? seqBad + 1; bad('seq 沿 id 升序（1 起连续）', 'seq 断裂'); }
  if (rows.some((r) => !/^[0-9a-f]{64}$/.test(r.hash ?? ''))) { structural = false; bad('每条 hash 为 64 hex', '含非法 hash'); }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].prevHash !== rows[i - 1].hash) { structural = false; brokenAt = rows[i].seq; bad('prevHash 连续', `断链@${rows[i].seq}：${rows[i].prevHash?.slice(0, 12) ?? 'null'} ≠ ${rows[i - 1].hash?.slice(0, 12)}`); break; }
  }
  if (structural) ok('链结构：seq 连续 + hash 64 hex + prevHash 连续', '可检测删行/换序/断链');
  if (rows.length && rows[0].prevHash != null) bad('首行 genesis（prevHash 为 null）', `实得 ${rows[0].prevHash}`);

  // 2. 全量重算（--key）
  if (keys.length === 0) {
    console.log('\n  — 未提供 --key，跳过内容重算（链结构已验证）。加 --key <AUDIT_HMAC_KEY> 全量重算内容。');
  } else {
    let mismatchAt = -1;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const matched = keys.some((k) => chainHash(k, r.prevHash, r.payload) === r.hash);
      if (!matched) { mismatchAt = r.seq; break; }
      recomputed++;
    }
    if (mismatchAt < 0) ok(`内容重算（--key）：${rows.length} 条 payload 重算全部匹配`, `密钥数=${keys.length}`);
    else { brokenAt = mismatchAt; bad('内容重算（--key）', `seq ${mismatchAt} 重算不匹配（内容被篡改或密钥不符）`); }
  }

  // 3. 证据包签名验证（§11 形态分派）。**移出 --key 分支**：SM2 是第三方持公钥独立验签，
  //    与「应用内共享密钥」无关——只给 --sm2-pubkey 而不给 --key 时也必须能验。
  const pkgCanonical = evidencePackageCanonical(ev);
  if (checkSignatureBlock(ev.signature, pkgCanonical, '证据包')) sigFailed = true;
  chainValid = structural && (keys.length === 0 || recomputed === rows.length) && (!rows.length || rows[0].prevHash == null);
}

// ────────────────────────── v3（① 证据根：单条业务动作跨链）──────────────────────────
else {
  const aiRows = Array.isArray(ev.chains?.aiAudit) ? ev.chains.aiAudit : [];
  const opRows = Array.isArray(ev.chains?.operationAudit) ? ev.chains.operationAudit : [];
  const allRows = [...aiRows, ...opRows];
  rowsCount = allRows.length;
  const anchors = Array.isArray(ev.root?.anchors) ? ev.root.anchors : [];

  if (ev.action?.effectId) ok('动作标识（AUDIT-ID）', `${ev.action?.id ?? '(缺失)'}（resultType:resultId → effectId ${ev.action.effectId}）`);
  else bad('动作标识（AUDIT-ID）', ev.action?.id ? '缺 effectId（证据根须锚定具体副作用目标）' : '缺 action 段');
  if (ev.action && ev.action.id === `${ev.action.resultType}:${ev.action.resultId}`) ok('action.id 与 resultType:resultId 一致');
  else bad('action.id 与 resultType:resultId 一致', ev.action?.id ?? '(缺失)');

  // 结构：子链行 hash 格式 + 根锚自洽（无需密钥即可验 digest）
  let structural = true;
  if (allRows.some((r) => !/^[0-9a-f]{64}$/.test(r.hash ?? ''))) { structural = false; bad('子链每条 hash 为 64 hex', '含非法 hash'); }
  if (anchors.length === 0) { structural = false; bad('根锚非空', '无 anchors'); }
  if (anchors.some((a) => !/^[0-9a-f]{64}$/.test(a.hash ?? ''))) { structural = false; bad('每个锚 hash 为 64 hex', '含非法锚 hash'); }
  const digestOk = ev.root?.digest === createHash('sha256').update(JSON.stringify(anchors)).digest('hex');
  digestOk ? ok('root.digest 自洽（sha256(JSON.stringify(anchors)) 可复现）', `anchors=${anchors.length}`) : bad('root.digest 自洽', 'digest 不匹配（anchors 被改动）');
  if (structural && digestOk) ok('证据根结构：锚非空 + hash 64hex + digest 自洽', '可检测换锚/改锚内容');
  else if (structural) ok('证据根结构：锚非空 + hash 64hex', '');

  // AW-13 cross-source check: the anchor set (rows the package says it stands on) and the rows it
  // actually carries have to agree. Until now each section was verified on its own, so a package
  // could anchor an audit row it never carried (anchors by claim/pairing, chain rows by conversation —
  // two key spaces) and still pass. Needs no key, so it runs in both modes.
  //
  // AW-13 跨来源交叉校验：锚集合（包说它立在其上的行）与包内实际携带的行必须互相对得上。
  // 此前各段各验各的 —— 于是包可以锚定一条它从未携带的审计行（锚按占位行/配对取、链段按会话取，
  // 两套键空间）而仍然 PASS。这一条不查密钥，故两种模式下都跑。
  const cross = crossCheckEvidenceRoot(ev);
  if (cross.consistent) {
    ok('跨来源交叉校验：锚集合与包内携带的行一致', `anchors=${anchors.length} · 仅声明 0 · 仅携带 0`);
  } else {
    bad(
      '跨来源交叉校验：锚集合与包内携带的行一致',
      `仅声明 ${cross.onlyDeclared.length} 条 · 仅携带 ${cross.onlyStored.length} 条`,
    );
    for (const finding of [...cross.onlyDeclared, ...cross.onlyStored]) {
      console.log(`      · ${finding.reason} — ${finding.detail}`);
    }
    crossFailed = true;
  }

  if (keys.length === 0) {
    console.log('\n  — 未提供 --key，跳过子链内容重算与整包签名。加 --key <AUDIT_HMAC_KEY> 全量重算。');
    chainValid = structural && digestOk;
  } else {
    // 子链逐行重算（ai + operation 同协议 HMAC）
    let mismatch = -1;
    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      if (!keys.some((k) => chainHash(k, r.prevHash, r.payload) === r.hash)) { mismatch = r.seq ?? i + 1; break; }
      recomputed++;
    }
    if (mismatch < 0) ok(`子链内容重算（--key）：${allRows.length} 行 payload 全部匹配`, 'aiAudit + operationAudit');
    else { brokenAt = mismatch; bad('子链内容重算（--key）', `行 ${mismatch} 重算不匹配（内容被篡改或密钥不符）`); }

    // side-effect anchor: sha256(JSON.stringify(effect)), not canonicalJSON
    // 副作用锚：sha256(JSON.stringify(effect))，不是 canonicalJSON
    const sideAnchor = anchors.find((a) => a.kind === 'side-effect');
    if (sideAnchor) {
      sideAnchorOk = createHash('sha256').update(JSON.stringify(ev.effect)).digest('hex') === sideAnchor.hash;
      sideAnchorOk ? ok('副作用锚自洽（sha256(effect 投影) 复现）', `effectId ${ev.effect?.id}`) : bad('副作用锚自洽', 'effect 内容被改动');
    } else {
      console.log('  — 无 side-effect 锚（副作用缺失或选择不含）。');
    }

    chainValid = structural && digestOk && recomputed === allRows.length && sideAnchorOk;
  }

  // Evidence-root signed bytes: plain JSON.stringify with a fixed key order (not canonicalJSON):
  // action/authorization/decision/effect/chains/root, then coverage/targetStatusReadings/revokeState by
  // format, then exportedAt, then summary/replay when truthy. The order must match
  // audit-evidence.service.ts byte for byte.
  // 证据根入签字节：固定键序的普通 JSON.stringify（不是 canonicalJSON）——
  // action/authorization/decision/effect/chains/root，按格式插入 coverage/targetStatusReadings/revokeState，
  // 再 exportedAt，最后真值时的 summary/replay。键序须与 audit-evidence.service.ts 逐字一致。
  // 移出 --key 分支：SM2 分支只凭第三方公钥即可独立验签（§11.2），不应被「未提供共享密钥」挡掉。
  const rootCanonical = JSON.stringify({
    action: ev.action,
    authorization: ev.authorization ?? null,
    decision: ev.decision,
    effect: ev.effect,
    chains: ev.chains,
    root: ev.root,
    ...(isV4 ? { coverage: ev.coverage } : {}),
    ...(isV6 ? { targetStatusReadings: ev.targetStatusReadings } : {}),
    // `/7`: the revoke state is signed like the sections above — flipping it must break the signature.
    // `/7`：撤销态与上面各段一样入签 —— 改它必须破签。
    ...(isV7 ? { revokeState: ev.revokeState } : {}),
    exportedAt: ev.exportedAt,
    ...(ev.summary ? { summary: ev.summary } : {}),
    ...(ev.replay ? { replay: ev.replay } : {}),
  });
  if (checkSignatureBlock(ev.signature, rootCanonical, '证据根')) sigFailed = true;

  // §11.3 根锚（可选）：本包是否在该日锚覆盖范围内
  if (anchorOpt) {
    if (checkAnchorFile(anchorOpt, ev)) anchorFailed = true;
  }
}

// accepted / applied come straight out of the signed readings (`/6` targetStatusReadings or `/5`
// releaseReadings) — the signature has just proven those bytes, so the derivation is checkable by
// anyone holding the package. `reversed` is the one event these formats cannot prove offline: the
// effect section carries no revoke state, and the derivation says `revoke-status-not-carried` instead
// of claiming "we never revoked it". This is reported, never folded into PASS/FAIL: there is no
// second source in the package to contradict.
//
// ── R-12：由**入签**读数离线推出事件三元组 ──
//
// R-12：accepted / applied 直接出自**入签**读数（`/6` 的 targetStatusReadings 或 `/5` 的
// releaseReadings）—— 签名刚证明了那几个字节，故这份推导任何持包的人都能复核。`reversed` 是这两个
// 格式离线证不了的那个事件：副作用段不携带撤销态，推导说 `revoke-status-not-carried`，而不是声称
//「我方从未撤销」。它只被陈述，不并入 PASS/FAIL：包里没有第二个来源可供对照。
let eventProvenance = null;
// Only bytes the signature actually covers may be presented as «signed readings»: a failed
// signature, or a package with no signature at all, makes the derivation an unproven claim.
// 只有签名真正覆盖到的字节才能说成「入签读数」：验签失败、或包里根本没有签名时，这份推导只是
// 未证实的声称。
const signatureProved = !sigFailed && ev.signature != null;
if (signatureProved && (ev.format === 'keelbase-audit-evidence/6' || isV7)) {
  const triple = deriveEvidenceRootEvents(ev);
  eventProvenance = { evidenceRoot: triple };
  console.log(
    isV7
      ? '\n═══ R-12 事件三元组（由入签 targetStatusReadings + revokeState 离线推出）═══'
      : '\n═══ R-12 事件三元组（由入签 targetStatusReadings 离线推出）═══',
  );
  console.log(`  ${describeEvents(triple)}`);
} else if (
  signatureProved &&
  (ev.format === 'keelbase-audit-evidence/5' ||
    ev.format === 'keelbase-audit-evidence/8' ||
    ev.format === 'keelbase-audit-evidence/9' ||
    ev.format === 'keelbase-audit-evidence/10') &&
  Array.isArray(ev.releaseReadings)
) {
  const entries = ev.releaseReadings
    .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
    .map((entry) => ({
      auditRowId: entry.auditRowId,
      ...deriveReleaseEntryEvents(entry),
    }));
  eventProvenance = { releaseReadings: entries };
  console.log('\n═══ R-12 事件三元组（由入签 releaseReadings 离线推出）═══');
  for (const e of entries) console.log(`  #${e.auditRowId}: ${describeEvents(e)}`);
}

// 结论
const passCount = cases.filter((c) => c.pass).length;
const signatureOk = keys.length === 0 || ev.signature == null || cases.some((c) => c.name.includes('签名') && c.pass);
// Any failed assertion fails the verdict. Section checks (format, coverage, targetStatusReadings,
// revokeState, rowRoles) used to record a ✗ and still print PASS — so "this section must fail here"
// was only a sentence: a `/7` package without its `revokeState` read as PASS while the table showed
// a red row. The verdict and the table now say the same thing.
//
// 任一断言失败即 FAIL。此前段检查（格式、coverage、targetStatusReadings、revokeState、rowRoles）只记一行 ✗
// 而结论照旧 PASS —— 于是「少了这一段必须在这里失败」只是句子：一份缺 `revokeState` 的 `/7` 包会判 PASS，
// 而表里已有红行。现在结论与表说的是同一件事。
const allCasesPass = cases.every((c) => c.pass);
const verdict = chainValid && (signatureOk || keys.length === 0) && !sigFailed && !anchorFailed && !crossFailed && allCasesPass ? 'PASS' : 'FAIL';
console.log(`\n═══ 验证结论：${verdict}（${passCount}/${cases.length} 断言通过）═══`);
console.log(chainValid
  ? (isV3 ? `证据根完整：锚自洽` + (keys.length ? ` + ${recomputed}/${rowsCount} 子链行重算一致` : '（未做内容重算）') : `链完整：结构连续` + (keys.length ? ` + ${recomputed}/${rowsCount} 内容重算一致` : '（未做内容重算）'))
  : '不完整：存在篡改/断链');

// ── 交付物层 D-2（docs/evidence-report.spec.md）：--format=html 生成自包含 HTML 报告（默认 json 路径不变）──
if (formatOpt === 'html') {
  const html = renderHtml(
    ev,
    { ok: verdict === 'PASS', mode: keys.length ? 'full' : 'structure', brokenAt, rowsCount },
    { lang: langOpt, pkgName: basename(fileArg) },
  );
  const outPath = outOpt ?? resolve(dirname(fileArg), `${basename(fileArg).replace(/\.[^.]+$/, '')}.report.html`);
  writeFileSync(outPath, html);
  console.log(`报告：${outPath}`);
  process.exit(verdict === 'PASS' ? 0 : 1);
}

// 报告
const elapsed = Date.now() - startMs;
const ts = new Date().toISOString().replace(/[:.]/g, '-');
const report = {
  gate: 'A2 审计证据包离线验证（证据分层 L1）',
  source: fileArg,
  format: ev.format,
  mode: keys.length ? 'full (structure + content recompute + signature)' : 'structure-only',
  verdict,
  rows: rowsCount,
  recomputed,
  exportedAt: ev.exportedAt,
  cases,
  // R-12: the triple derived from the signed readings (null for formats that carry neither section).
  // R-12：由入签读数推出的事件三元组（两段都不带的格式为 null）。
  eventProvenance,
  elapsedSec: Math.round(elapsed / 1000),
};
mkdirSync(resolve(__dirname, '../docs/benchmark'), { recursive: true });
const base = resolve(__dirname, `../docs/benchmark/evidence-verify-${ts}`);
writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
const md = [
  `# A2 审计证据包离线验证（${ts}）`, '',
  `- **${verdict}** ｜ ${rowsCount} 条链 ｜ 模式：${report.mode} ｜ 导出时间 ${ev.exportedAt}`, '',
  '| # | 断言 | 结果 | 详情 |', '|---|------|------|------|',
  ...cases.map((c, i) => `| ${i + 1} | ${c.name} | ${c.pass ? '✅' : '❌'} | ${c.detail} |`), '',
  ...(eventProvenance
    ? [
        '## R-12 事件三元组（由入签读数离线推出）',
        '',
        ...(eventProvenance.evidenceRoot
          ? [`- evidence root: ${describeEvents(eventProvenance.evidenceRoot)}`]
          : eventProvenance.releaseReadings.map(
              (e) => `- release #${e.auditRowId}: ${describeEvents(e)}`,
            )),
        '',
      ]
    : []),
].join('\n');
writeFileSync(`${base}.md`, md);
console.log(`报告：docs/benchmark/evidence-verify-${ts}.md`);
process.exit(verdict === 'PASS' ? 0 : 1);
