// SPDX-License-Identifier: Apache-2.0

/**
 * One normalization for the contract version string — the rule that
 * `version-normalize-v1-vector.json` in the contract repository pins.
 *
 * A display string (a tag name, a changelog heading, a README row) may keep its `v`. A machine value —
 * anything a program compares against another value — is normalized on both sides first: trim, drop
 * exactly one leading `v`/`V`, then require exactly `X.Y.Z`. Anything else is malformed and compares as
 * `invalid`: never `match`, never `mismatch`.
 *
 * —— 中文 ——
 * 契约版本串的唯一一套归一 —— 契约仓 `version-normalize-v1-vector.json` 钉住的就是这条规则。
 *
 * 展示串（tag 名、CHANGELOG 标题、README 行）可以保留 `v`。机器值 —— 任何会被程序拿去与另一个值
 * 比较的东西 —— 两侧都先归一：去空白、去掉恰好一个前导 `v`/`V`，再要求恰为 `X.Y.Z`。其它都是畸形，
 * 比较结果为 `invalid`：既不是 `match`，也不是 `mismatch`。
 */

export function normalizeContractVersion(value) {
  return String(value ?? '')
    .trim()
    .replace(/^[vV]/, '');
}

export function isContractVersion(value) {
  return /^[0-9]+\.[0-9]+\.[0-9]+$/.test(value);
}

export function compareContractVersions(observed, expected) {
  const left = normalizeContractVersion(observed);
  const right = normalizeContractVersion(expected);
  if (!isContractVersion(left) || !isContractVersion(right)) return 'invalid';
  return left === right ? 'match' : 'mismatch';
}
