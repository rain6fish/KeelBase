// SPDX-License-Identifier: Apache-2.0

/**
 * Date-argument validation shared by the AI write tools.
 *
 * The AI tool entry has no class-validator layer behind it (that layer guards only the HTTP DTOs): an
 * unparseable value reaches `new Date()` as Invalid Date, and a `Date` column accepts it and stores
 * NaN while the business row is still created. Every write tool that takes a date therefore checks
 * the value at the entry, before the repository is touched, and reports a readable error in the shape
 * sibling tools use for input errors (`{ success: false, error }`).
 *
 * AI 写工具共用的日期参数校验。
 *
 * AI 工具入口背后没有 class-validator 那一层（它只守 HTTP DTO）：无法解析的值进 `new Date()` 得到
 * Invalid Date，`Date` 列照收并存成 NaN，业务行依旧创建。凡是接收日期的写工具因此在入口、触达仓储
 * 之前校验该值，并给出可读错误 —— 采用兄弟工具对输入错误的同一形状（`{ success: false, error }`）。
 */

/**
 * A readable error when `value` is present but not a parseable ISO 8601 date/time; `null` when the
 * value is absent or parses. Absent means `undefined` or `null`.
 *
 * 有值但不是可解析的 ISO 8601 日期/时间时返回可读错误；值缺席或可解析时返回 `null`。缺席指
 * `undefined` 或 `null`。
 */
export function dateArgError(field: string, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    return `${field} 无效：需为 ISO 8601 日期/时间字符串（如 2026-08-10T18:00:00Z）`;
  }
  if (Number.isNaN(new Date(value).getTime())) {
    return `${field} 无效：需为可解析的 ISO 8601 日期/时间（如 2026-08-10T18:00:00Z）`;
  }
  return null;
}

/**
 * The first readable error among `fields`, or `null` when every present value parses.
 *
 * 在 `fields` 中返回第一个可读错误；所有有值的字段都能解析时返回 `null`。
 */
export function firstDateArgError(
  args: Record<string, unknown>,
  fields: readonly string[],
): string | null {
  for (const field of fields) {
    const error = dateArgError(field, args[field]);
    if (error) return error;
  }
  return null;
}
