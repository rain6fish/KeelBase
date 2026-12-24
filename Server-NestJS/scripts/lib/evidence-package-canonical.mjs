// SPDX-License-Identifier: Apache-2.0

/**
 * The `/1` / `/2` / `/5` / `/8` / `/9` / `/10` evidence-package signature canonical, shared by the
 * offline verifier and the period-report renderer. Both used to carry the same object literal; the export side
 * (`src/governance-shared/services/audit-evidence.service.ts`) still writes it by hand because a Nest service cannot
 * import a script, and `scripts/check-evidence-canonical.mjs` pins that hand-written key order
 * against this module.
 *
 * **This is a fixed key order, not `canonicalJSON`.** The signed bytes have always been produced by
 * plain `JSON.stringify` over this literal; sorting the keys would change every stored signature.
 * Keep the literal shape and order exactly as written. `/5` adds `compliance` (as `/2` does) and
 * the signed `releaseReadings` section; `/8` keeps the same key order and adds the frozen R-15
 * statements **inside** each entry, so the section (not the key list) is what changed; `/9` appends
 * the signed `rowRoles` section after `releaseReadings`; `/10` appends the signed `coverage` section
 * after `rowRoles`, so the package's own "what this reading cannot show" declaration cannot be
 * rewritten after export without breaking the signature. `/1`–`/9` keep their historical bytes.
 *
 * `/1` / `/2` / `/5` / `/8` / `/9` / `/10` 证据包签名的规范串，由离线验证侧与期间报告渲染件共用。两处原本各带一份同样的
 * 对象字面量；导出侧（`src/governance-shared/services/audit-evidence.service.ts`）仍手写一份 —— Nest
 * 服务无法 import 脚本 —— 由 `scripts/check-evidence-canonical.mjs` 把它的手写键序与本模块逐字对账。
 *
 * **这里是固定键序，不是 `canonicalJSON`。** 被签名的字节一直是普通 `JSON.stringify` 按此字面量键序
 * 产出的；排序键会改变所有已存签名。字面量形状与顺序须原样保持。`/5` 与 `/2` 一样含 `compliance`，
 * 并加入入签的 `releaseReadings` 段；`/8` 键序不变，冻结的 R-15 陈述加在**条目内部**（变的是段、不是键表）；
 * `/9` 在 `releaseReadings` 之后追加 `rowRoles`；`/10` 再在 `rowRoles` 之后追加入签的 `coverage` ——
 * 于是这份包自己的「看不了什么」声明无法在导出之后被改写而不破签。`/1`–`/9` 保持其历史字节不变。
 */
export function evidencePackageCanonical(pkg) {
  return JSON.stringify({
    summary: pkg.report?.summary,
    hashChain: pkg.report?.hashChain,
    effectDiffs: pkg.report?.effectDiffs,
    ...(pkg.format === 'keelbase-audit-evidence/1' ? {} : { compliance: pkg.compliance }),
    chain: pkg.chain,
    ...(pkg.format === 'keelbase-audit-evidence/5' || pkg.format === 'keelbase-audit-evidence/8' || pkg.format === 'keelbase-audit-evidence/9' || pkg.format === 'keelbase-audit-evidence/10' ? { releaseReadings: pkg.releaseReadings } : {}),
    // `/9` onward. Written unconditionally: `undefined` drops out of `JSON.stringify`, so a `/1`–`/8`
    // package keeps its historical bytes while the key sits at the same frozen position.
    // 自 `/9` 起。无条件写：`undefined` 会被 `JSON.stringify` 丢掉，故 `/1`–`/8` 包保持其历史字节，
    // 而键仍落在同一个冻结位置上。
    rowRoles: pkg.rowRoles,
    // `/10` only. A declaration that can be rewritten after the fact is decoration; signed here, it is
    // evidence. `undefined` drops out, so `/1`–`/9` keep their bytes.
    // 仅 `/10`。能在事后被改写的声明只是装饰；在这里被签住，它才是证据。`undefined` 会被丢掉，
    // 故 `/1`–`/9` 保持其字节。
    ...(pkg.format === 'keelbase-audit-evidence/10' ? { coverage: pkg.coverage } : {}),
    exportedAt: pkg.exportedAt,
  });
}
