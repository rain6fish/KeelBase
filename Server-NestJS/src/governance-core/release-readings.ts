// SPDX-License-Identifier: Apache-2.0

import {
  targetStatusBasisView,
  type TargetStatusLookupBasisView,
} from './target-status';
import {
  READING_PURPOSE,
  READING_WARRANT_REASON,
  READING_WARRANT_USE,
  type ReadingApplicability,
  type ReadingWarrant,
  type ReadingWarrantReason,
  type ReadingWarrantUse,
  type ReadingWarrantVerdict,
} from './reading-warrant';
import { DEDUP_WINDOW_STATES, type DedupWindowState } from './tool-dedup';

/**
 * The off-chain `releaseLookups` column, parsed as data.
 *
 * <p><b>Why a shared parser.</b> The column is written in one place (`_writeReleaseRow`'s evidence)
 * and read in several: the six-answer export, the action report, and the evidence package. Parsing
 * `detail` prose is forbidden, so the column's JSON is the only source for a release's reading kind —
 * and one parser means the same row cannot be read as `receipt` on one surface and `current_state` on
 * another. A token this vocabulary does not know becomes `unknown` rather than being echoed.
 *
 * <p><b>`latest` is kept separate from `readings`.</b> `latest` follows the six-answer export's rule
 * exactly: `null` when no item was copied, `unknown` when the newest raw item is an object without a
 * declared kind, and the declared kind otherwise. `readings` is the structured list a report can
 * carry; a malformed item is skipped there rather than fabricated. The two are allowed to disagree
 * only for malformed data, which the writer never produces.
 *
 * 链外 `releaseLookups` 列按数据解析。
 *
 * <p><b>为什么共用一个解析器。</b> 这一列只在一处写入（`_writeReleaseRow` 的证据），却有多处读：六问
 * 导出、Action Report、证据包。解析 `detail` 散文是被禁止的，故该列的 JSON 是释放读数种类的唯一来源 ——
 * 一个解析器意味着同一行不会在一个读面上是 `receipt`、在另一个读面上是 `current_state`。本词表不认识的
 * 令牌变成 `unknown`，绝不回显。
 *
 * <p><b>`latest` 与 `readings` 分开保留。</b> `latest` 与六问导出的规则逐字一致：没有拷贝条目时为
 * `null`；最新原始条目是对象但没有声明种类时为 `unknown`；否则是声明的种类。`readings` 是报表可携带的
 * 结构化清单；畸形条目在那里被跳过，而不是被编造。两者只在畸形数据上才可能不一致，而写入方从不产出
 * 畸形数据。
 */
export interface ReleaseReading {
  /** The source row's id (`ai_target_status_lookups.id`) — the copied values' way back. */
  id: number | null;
  /** When the target was asked (ISO 8601). / 目标被问的时刻（ISO 8601）。 */
  at: string | null;
  /** `executed` | `not_executed` | `unknown`, as the target answered. / 目标答的结论。 */
  conclusion: string | null;
  /** Why the conclusion is `unknown`; `null` for a real answer. / 结论为 `unknown` 的成因。 */
  reason: string | null;
  /** What the answer is based on, in the read face's vocabulary. / 答案基于什么（读面词表）。 */
  basis: TargetStatusLookupBasisView;
  /** Who asked. / 谁问的。 */
  lookedUpBy: string | null;
}

export interface ReleaseReadings {
  /**
   * The total number of asks recorded for this write; the column copies only the newest few, so this
   * can exceed `readings.length`. `null` when the column did not carry a number.
   *
   * 这次写记录的询问总次数；该列只拷贝最近几次，故它可能大于 `readings.length`。列里没有数字时为
   * `null`。
   */
  count: number | null;
  /** Whether the target can be asked at all (deployment fact). / 目标是否可问（部署事实）。 */
  askable: boolean | null;
  /**
   * R-6b: this release's own ask left no row, so the copied items are earlier asks — no kind
   * describes this one.
   *
   * R-6b：这一次释放自己的询问没留下读数行，故拷贝条目是更早的问次 —— 没有种类能描述这一次。
   */
  askUnrecorded: boolean;
  /** The newest copied reading's kind, under the six-answer export's rule. / 最新拷贝读数的种类。 */
  latest: TargetStatusLookupBasisView | null;
  /** The copied readings, newest first (the column's own order). / 拷贝读数，最近在前。 */
  readings: ReleaseReading[];
  /**
   * R-15: what the deciding reading supports, frozen at decision time. `null` when the copy carries
   * none — the release had no reading, or the row predates the statement. The read face tells the two
   * apart by `latest`; a malformed statement is dropped rather than echoed.
   *
   * R-15：决定所依据的读数支持什么，在决定时冻结。拷贝里没有时为 `null` —— 这次释放没有读数，或
   * 该行早于这份陈述。读面用 `latest` 区分二者；畸形的陈述被丢弃，不回显。
   */
  warrant: ReadingWarrant | null;
  /** R-15: the scope the deciding reading holds under, frozen beside the warrant. / 决定读数的适用范围。 */
  applicability: ReadingApplicability | null;
  /** R-15: when the frozen destination was resolved (ISO 8601). / 冻结的目的地解析时刻。 */
  resolvedAt: string | null;
}

/**
 * Parse the column; `null` when it is absent or unreadable. An absent column means «not a release»
 * (a refusal or a non-release action), never «a release with no readings» — the latter is written as
 * `{count: 0, askable: …, items: []}`.
 *
 * 解析该列；缺席或读不出时为 `null`。列缺席意味着「不是一次释放」（拒绝行或非释放动作），绝不是
 * 「一次没有读数的释放」—— 后者写成 `{count: 0, askable: …, items: []}`。
 */
export function parseReleaseReadings(
  raw: string | null | undefined,
): ReleaseReadings | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const column = parsed as Record<string, unknown>;
  const items = Array.isArray(column.items) ? column.items : [];
  // The six-answer export has always judged the **raw** first item: an object without a declared
  // kind is `unknown`; anything that is not an object is as good as no item (`null`). Keep that
  // rule here so the CSV and the reports cannot disagree about the same row.
  // 六问导出一直判的是**原始**首个条目：对象但没有声明种类为 `unknown`；不是对象的当作没有条目
  // （`null`）。这里沿用，于是 CSV 与报表不会对同一行各说各的。
  const first = items[0] as unknown;
  const latest =
    first !== null && typeof first === 'object'
      ? targetStatusBasisView((first as { basis?: unknown }).basis)
      : null;
  const readings: ReleaseReading[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    readings.push({
      id: typeof r.id === 'number' ? r.id : null,
      at: typeof r.at === 'string' ? r.at : null,
      conclusion: typeof r.conclusion === 'string' ? r.conclusion : null,
      reason: typeof r.reason === 'string' ? r.reason : null,
      // A kind is one of the two declared words or `unknown`; a future word is not echoed here.
      // 种类只能是两个已声明的词或 `unknown`；未来的词不会在这里回显。
      basis: targetStatusBasisView(r.basis),
      lookedUpBy: typeof r.lookedUpBy === 'string' ? r.lookedUpBy : null,
    });
  }
  return {
    count: typeof column.count === 'number' ? column.count : null,
    askable: typeof column.askable === 'boolean' ? column.askable : null,
    askUnrecorded: column.recorded === false,
    latest,
    readings,
    // R-15: the frozen statement, validated against the closed vocabularies — a word this module
    // does not know drops the whole statement rather than being echoed as if it meant something.
    // R-15：冻结的陈述，按闭集词表校验 —— 本模块不认识的词会丢掉整份陈述，而不是当作有意义的东西回显。
    warrant: parseWarrant(column.warrant),
    applicability: parseApplicability(column.applicability),
    resolvedAt: typeof column.resolvedAt === 'string' ? column.resolvedAt : null,
  };
}

/**
 * R-10b: the bucket a release decision falls in, for the Action Report's aggregate counts.
 *
 * <p>The rule follows the six-answer export: the decision is classified by the **newest copied
 * reading's kind**, the same value that export prints. Three things are not interchangeable:
 * - R-6b's «the target answered, but this ask left no row» is `not_recorded`, even when older
 *   copied readings carry a kind. Those readings describe earlier asks; no kind describes this
 *   decision, and counting it as `receipt` or `current_state` would claim a kind it does not have.
 * - A copied reading whose kind was not declared is `not_recorded` too.
 * - A release with **no** reading at all (a manual release, or a copied set that holds no usable
 *   item) returns `null` and enters **none** of the buckets. An unreadable column is also `null`:
 *   the report must not claim a kind it could not read.
 *
 * R-10b：一次释放决定落在哪个桶，供 Action Report 的聚合计数使用。
 *
 * <p>规则与六问导出一致：按**最新拷贝读数的种类**归类，正是导出印出的那个值。有三件事互不替代：
 * - R-6b 的「目标答了、但这一次没留下读数行」记为 `not_recorded`，即使更早的拷贝读数带有种类。
 *   那些读数描述的是更早的问次；没有种类能描述这一次决定，把它计成 `receipt` 或 `current_state`
 *   等于声称一个它没有的种类。
 * - 有拷贝读数但未声明种类的，同样记为 `not_recorded`。
 * - 完全没有任何读数的释放（人工释放，或拷贝里没有可用条目）返回 `null`，**任何桶都不进**。读不出
 *   的列也返回 `null`：报表不得声称一个它读不出的种类。
 */
export type ReadingKindBucket = 'receipt' | 'current_state' | 'not_recorded';

export function releaseReadingBucket(
  parsed: ReleaseReadings | null,
): ReadingKindBucket | null {
  if (!parsed) return null;
  // The missing ask is judged first: the copied items are earlier asks (R-6b), so their kind does not
  // describe this decision.
  // 先判「这一次询问缺失」：拷贝条目是更早的问次（R-6b），它们的种类描述不了这一次决定。
  if (parsed.askUnrecorded) return 'not_recorded';
  if (parsed.latest === 'receipt') return 'receipt';
  if (parsed.latest === 'current_state') return 'current_state';
  if (parsed.latest === 'unknown') return 'not_recorded';
  return null;
}

const WARRANT_USE_VALUES: readonly string[] = Object.values(READING_WARRANT_USE);
const WARRANT_REASON_VALUES: readonly string[] = Object.values(READING_WARRANT_REASON);
const DEDUP_STATE_VALUES: readonly string[] = DEDUP_WINDOW_STATES;
const PURPOSE_VALUES: readonly string[] = Object.values(READING_PURPOSE);

function parseWarrant(value: unknown): ReadingWarrant | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const uses = (value as { uses?: unknown }).uses;
  if (!uses || typeof uses !== 'object' || Array.isArray(uses)) return null;
  const verdicts = {} as Record<ReadingWarrantUse, ReadingWarrantVerdict>;
  for (const use of WARRANT_USE_VALUES as ReadingWarrantUse[]) {
    const raw = (uses as Record<string, unknown>)[use];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const v = raw as Record<string, unknown>;
    if (v.use !== use) return null;
    if (typeof v.supported !== 'boolean') return null;
    if (typeof v.reason !== 'string' || !WARRANT_REASON_VALUES.includes(v.reason)) return null;
    const dedupState = v.dedupState ?? null;
    if (dedupState !== null) {
      if (typeof dedupState !== 'string' || !DEDUP_STATE_VALUES.includes(dedupState)) return null;
    }
    verdicts[use] = {
      use,
      supported: v.supported,
      reason: v.reason as ReadingWarrantReason,
      dedupState: dedupState as DedupWindowState | null,
    };
  }
  return { uses: verdicts };
}

function parseApplicability(value: unknown): ReadingApplicability | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const target = v.target;
  const window = v.window;
  if (!target || typeof target !== 'object' || Array.isArray(target)) return null;
  if (!window || typeof window !== 'object' || Array.isArray(window)) return null;
  const t = target as Record<string, unknown>;
  const w = window as Record<string, unknown>;
  if (typeof t.toolName !== 'string' || typeof t.subjectUserId !== 'string') return null;
  if (typeof t.askedPath !== 'string') return null;
  if (!(t.destination === null || typeof t.destination === 'string')) return null;
  if (typeof w.attemptStartedAt !== 'string' || typeof w.observedAt !== 'string') return null;
  if (typeof v.purpose !== 'string' || !PURPOSE_VALUES.includes(v.purpose)) return null;
  return {
    target: {
      toolName: t.toolName,
      destination: t.destination as string | null,
      subjectUserId: t.subjectUserId,
      askedPath: t.askedPath,
    },
    window: { attemptStartedAt: w.attemptStartedAt, observedAt: w.observedAt },
    purpose: v.purpose as ReadingApplicability['purpose'],
  };
}
