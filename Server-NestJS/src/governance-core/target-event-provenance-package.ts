// SPDX-License-Identifier: Apache-2.0

import { TARGET_STATUS_BASIS, type TargetStatusBasis, type TargetStatusConclusion } from './target-status';
import type { RevokeStatus } from './revoke-status';
import {
  TARGET_EVENT_MISSING_EVIDENCE_REASON,
  deriveTargetEventProvenanceFromSources,
  type TargetEventProvenanceReport,
  type TargetEventReading,
} from './target-event-provenance';

/**
 * R-12 (third slice): derive the three target events from the **signed** evidence-package sections.
 *
 * The package already carries what the two target events need — the `releaseReadings` section of
 * `keelbase-audit-evidence/5` and the `targetStatusReadings` section of `/6` each hold `conclusion`,
 * `basis` and `lookedUpBy` for every recorded ask, and both are inside the signed canonical. So a
 * reader holding only the package can run the same derivation the live read faces run, without the
 * database and without parsing prose. No column, table or contract field is added here.
 *
 * `reversed` is the one event these formats cannot prove: the effect section carries
 * `{id, toolName, before, after}` and no revoke state (`audit-evidence.service.ts:235`). The adapter
 * therefore reports it `unknown` with `revoke-status-not-carried` — never `no-revocation-by-us`,
 * which would claim the format's silence as a fact about our revoke path. If a future package
 * version does carry the revoke state, pass it in and the same derivation answers (see the v1.25.0
 * proposal in the hand-off).
 *
 * R-12（第三片）：从**入签**的证据包段推出三个目标事件。
 *
 * 包已经带了两个目标事件所需的字段 —— `keelbase-audit-evidence/5` 的 `releaseReadings` 段与 `/6` 的
 * `targetStatusReadings` 段，每一条已记录的询问都带 `conclusion`、`basis`、`lookedUpBy`，且两段都在
 * 签名 canonical 里。故只拿到包的读者能跑与活动读面同一份推导，不需要数据库、也不解析散文。这里
 * 不加列、不加表、不加契约字段。
 *
 * `reversed` 是这两个格式证不了的那个事件：副作用段只有 `{id, toolName, before, after}`，没有撤销态
 *（`audit-evidence.service.ts:235`）。故适配层把它报成 `unknown` + `revoke-status-not-carried`——绝不是
 * `no-revocation-by-us`，那会把格式的沉默说成我方撤销路径上的事实。未来某个包版本若带上撤销态，
 * 传进来即可，同一推导直接作答（见交接件里的 v1.25.0 提案）。
 */

/** One reading as a signed package section carries it. / 入签段里一条读数的形状。 */
export interface PackageReading {
  id: number | null;
  /** `executed` / `not_executed` / `unknown`, as the target answered (a future word is not echoed). */
  conclusion: string;
  /** `current_state` / `receipt` / `unknown`; anything else is read as "the target did not say". */
  basis: string;
}

export const PACKAGE_EVENT_REASON = {
  /** The section is `null` — the store was unavailable, so this package cannot establish the event. */
  READINGS_NOT_CARRIED: TARGET_EVENT_MISSING_EVIDENCE_REASON.READINGS_NOT_CARRIED,
  /** A release entry's `readings` is `null` — the column was present but unreadable. */
  READINGS_UNREADABLE: 'readings-unreadable',
  /** This format carries no revoke state, so `reversed` is not provable offline. */
  REVOKE_STATUS_NOT_CARRIED: TARGET_EVENT_MISSING_EVIDENCE_REASON.REVOKE_STATUS_NOT_CARRIED,
} as const;

/**
 * A package basis word → the core derivation's vocabulary. `unknown`, an absent value and a word this
 * vocabulary does not recognise all mean "the target did not declare a kind" (`null`), which is what the
 * derivation expects: a reading with no declared kind proves neither acceptance nor application.
 *
 * 包的 `basis` 词 → 核心推导的词表。`unknown`、缺席、以及本词表不认识的词，都表示「目标没声明种类」
 *（`null`），正是推导所期望的：没有声明种类的读数两个事件都证明不了。
 */
function basisOf(raw: string): TargetStatusBasis | null {
  return raw === TARGET_STATUS_BASIS.CURRENT_STATE || raw === TARGET_STATUS_BASIS.RECEIPT
    ? raw
    : null;
}

/** Package readings (newest first, as both sections carry them) → the core derivation's input. */
export function toTargetEventReadings(readings: PackageReading[]): TargetEventReading[] {
  return readings.map((r) => ({
    id: r.id,
    // The derivation compares against the two vocabulary words; a word this build does not know falls
    // through to its `*-unrecognized` branch rather than being echoed.
    // 推导只与两个词表取值比较；本构建不认识的词会落到 `*-unrecognized` 分支，而不是被回显。
    conclusion: r.conclusion as TargetStatusConclusion,
    basis: basisOf(r.basis),
  }));
}

export interface EvidenceRootEventInput {
  /** The `/6` `targetStatusReadings` section; `null` = the lookup store was unavailable. */
  targetStatusReadings: PackageReading[] | null;
  /** `action.effectId` / `effect.id`, carried as the source of `reversed` when it is provable. */
  effectId?: number | null;
  /**
   * Not carried by `/1`–`/6`. `/7` carries it in its signed `revokeState` section — pass those two
   * values through and `reversed` is derived the same way the live faces do it. Omit it for older
   * formats to get the honest `revoke-status-not-carried`.
   *
   * `/1`–`/6` 不携带。`/7` 把它放在入签的 `revokeState` 段里 —— 把这两个值传进来，撤销就与活动读面
   * 同一口径推出。旧格式省略它，得到的便是诚实的 `revoke-status-not-carried`。
   */
  revokeStatus?: RevokeStatus | null;
  targetSoftDeleted?: boolean | null;
}

/** The evidence root (`/6`) → the event triple, offline, from its signed readings. / 证据根 → 事件三元组。 */
export function deriveEvidenceRootEventProvenance(
  input: EvidenceRootEventInput,
): TargetEventProvenanceReport {
  return deriveTargetEventProvenanceFromSources({
    readings: input.targetStatusReadings
      ? toTargetEventReadings(input.targetStatusReadings)
      : null,
    revokeStatus: input.revokeStatus,
    targetSoftDeleted: input.targetSoftDeleted,
    effectId: input.effectId ?? null,
  });
}

export interface ReleaseEventInput {
  /** The `claim_release` audit row the entry joins back to. / 条目连回的那条 `claim_release` 审计行。 */
  auditRowId: number;
  /** The entry's copied readings, newest first; `null` = the column was present but unreadable. */
  readings: PackageReading[] | null;
}

/**
 * One `releaseReadings` entry (`/5`) → the event triple for that release decision. A release row
 * carries no revoke state either, so `reversed` is `unknown` for the same honest reason.
 *
 * `/5` 的一条 `releaseReadings` 条目 → 那条释放决定的事件三元组。释放行同样不带撤销态，故 `reversed`
 * 出于同一个诚实的原因保持 `unknown`。
 */
export function deriveReleaseEventProvenance(
  entry: ReleaseEventInput,
): TargetEventProvenanceReport {
  return deriveTargetEventProvenanceFromSources({
    readings: entry.readings ? toTargetEventReadings(entry.readings) : null,
    readingsMissingReason: PACKAGE_EVENT_REASON.READINGS_UNREADABLE,
  });
}
