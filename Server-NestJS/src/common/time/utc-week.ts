// SPDX-License-Identifier: Apache-2.0

export const DAY_MS = 24 * 60 * 60 * 1000;

/** 该时刻所在 UTC 日的零点（date-only 入参解析出来就是 UTC 零点，两侧同源）。 */
export function utcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/** 该时刻所在自然周（周一起算，按 UTC 日切）的起点与「下周一零点」（排他上界）。 */
export function utcWeekOf(at: Date): { start: Date; endExclusive: Date } {
  const day = utcDay(at);
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  const start = new Date(day.getTime() - sinceMonday * DAY_MS);
  return { start, endExclusive: new Date(start.getTime() + 7 * DAY_MS) };
}
