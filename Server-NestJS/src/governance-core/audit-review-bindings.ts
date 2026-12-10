// SPDX-License-Identifier: Apache-2.0

import { AUDIT_ACTIONS, isAuditAction, type AuditAction } from './audit-action';

/**
 * AW-12 / F-70 — review assignment per record class, not one global pair.
 *
 * `AUDIT_REVIEW_OWNER` + `AUDIT_REVIEW_CADENCE_DAYS` assign **one** reader to **every** audit row. A
 * reorganisation that swaps the name in that pair moves no obligation onto the records themselves:
 * a `tool_call` row and a `navigate` row are still read by the same person on the same beat, or by
 * nobody at all. This module lets a deployment bind an owner/cadence to a record class (the row's
 * `action`) or to a risk level, with the global pair remaining the fallback.
 *
 * Three rules make the binding honest rather than decorative:
 * - **Fail-closed parsing.** Unknown keys, unknown actions, bad risk levels, duplicate selectors, an
 *   exemption without a reason and an exemption with a cadence are all rejected. A binding that could
 *   silently never match would read as «unassigned», which is the state this feature exists to make
 *   visible.
 * - **Risk levels are read from the row, never guessed.** A row's risk level is the one recorded in
 *   its `authorization` snapshot at write time (off-chain column). Rows that recorded none do not
 *   match a risk-level binding — they fall through to the action/default binding. The status read
 *   face reports how many rows were classified that way, so the fallback is visible.
 * - **`not_applicable` is a class-level decision with an accountable owner and a reason.** The
 *   exemption is deliberately *not* expressible per risk level: an exemption that depended on a
 *   per-row value could not be counted in SQL, and the coverage statement must be able to separate
 *   «legally absent» from «unread». The reason and the owner travel on the wire; the exemption is a
 *   configuration decision, **not** evidence that anyone read those rows.
 *
 * AW-12 / F-70 —— 复核指派按**记录类**给，而不是全局一对。
 *
 * `AUDIT_REVIEW_OWNER` + `AUDIT_REVIEW_CADENCE_DAYS` 把**一个**读者指派给**每一条**审计行。一次组织调整
 * 换掉那对配置里的名字，并不会把义务落到记录身上：`tool_call` 行与 `navigate` 行仍然由同一个人按同一节奏
 * 去读，或者根本没人读。本模块让部署把 owner / 频度绑到记录类（行的 `action`）或风险级上，全局那对仍是
 * 回退。
 *
 * 三条规则让绑定**算数**而不是装饰：
 * - **解析 fail-closed。** 未知键、未知动作名、坏风险级、重复选择器、没有理由的豁免、带频度的豁免，一律
 *   拒绝。一条可能静默匹配不到任何行的绑定会被读成「未指派」—— 而那正是本特性要让它可见的状态。
 * - **风险级读自记录，绝不猜。** 行的风险级就是写入时记在 `authorization` 快照里的那个（链外列）。没记
 *   风险级的行**不匹配**风险级绑定 —— 它们落到按动作 / 默认的绑定上。读面会报出这样分类的行有多少，使
 *   回退可见。
 * - **`not_applicable` 是类级决定，须有责任人与理由。** 豁免**有意**不能按风险级表达：依赖逐行取值的
 *   豁免在 SQL 里数不出来，而覆盖声明必须能把「合法缺席」与「漏读」分开。理由与责任人会出现在 wire 上；
 *   豁免是**配置决定**，**不是**「有人读过这些行」的证据。
 */

export const REVIEW_RISK_LEVELS = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5'] as const;
export type ReviewRiskLevel = (typeof REVIEW_RISK_LEVELS)[number];

export interface AuditReviewBinding {
  /** Record class: the audit row's `action`. At least one selector is required. */
  action?: AuditAction;
  /**
   * The risk level recorded on the row's `authorization` snapshot. Only rows that recorded one can
   * match; missing levels fall through, never guessed.
   */
  riskLevel?: ReviewRiskLevel;
  /** Overrides the global owner for matching rows. */
  owner?: string;
  /** Overrides the global cadence (days) for matching rows. */
  cadenceDays?: number;
  /** Declares the class as not subject to review. Requires `owner` + `reason`, forbids a cadence. */
  notApplicable?: true;
  /** Why the class needs no reading — required with `notApplicable`, rejected without it. */
  reason?: string;
}

export interface AuditReviewConfig {
  /** Global fallback: both an owner and a cadence are present. */
  configured: boolean;
  owner: string | null;
  cadenceDays: number | null;
  /** The declared bindings, in declaration order. */
  bindings: AuditReviewBinding[];
}

export interface EffectiveReviewAssignment {
  owner: string | null;
  cadenceDays: number | null;
  notApplicable: boolean;
  reason: string | null;
  /** Index into `config.bindings`; `null` when the global default decided. */
  bindingIndex: number | null;
}

/** A configuration problem, kept free of Nest so the parser can run at boot and in unit tests. */
export class ReviewBindingError extends Error {}

const ALLOWED_KEYS = new Set([
  'action',
  'riskLevel',
  'owner',
  'cadenceDays',
  'notApplicable',
  'reason',
]);
const MAX_OWNER_LENGTH = 64;
const MAX_REASON_LENGTH = 500;

function fail(message: string): never {
  throw new ReviewBindingError(message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate `AUDIT_REVIEW_BINDINGS`. Empty/absent is legal and means «no bindings» — the
 * pre-F-70 behaviour. Everything else is checked strictly; the first problem names the entry index
 * and the field, because a config error the operator cannot locate is a config error they will paper
 * over.
 *
 * 解析并校验 `AUDIT_REVIEW_BINDINGS`。空 / 缺省合法，表示「没有绑定」—— 即 F-70 之前的行为。其余一律严格
 * 校验；第一处问题会点名条目序号与字段 —— 运维定位不到的配置错误，最终只会被糊过去。
 */
export function parseAuditReviewBindings(raw: string | null | undefined): AuditReviewBinding[] {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    fail(`AUDIT_REVIEW_BINDINGS is not valid JSON: ${(err as Error).message}`);
  }
  if (!Array.isArray(parsed)) fail('AUDIT_REVIEW_BINDINGS must be a JSON array of bindings');

  const selectors = new Set<string>();
  return parsed.map((entry, index) => {
    const where = `AUDIT_REVIEW_BINDINGS[${index}]`;
    if (!isPlainObject(entry)) fail(`${where} must be an object`);
    for (const key of Object.keys(entry)) {
      if (!ALLOWED_KEYS.has(key)) fail(`${where} has unknown key "${key}"`);
    }

    const hasAction = entry.action !== undefined;
    const hasRisk = entry.riskLevel !== undefined;
    if (!hasAction && !hasRisk) {
      fail(`${where} needs at least one selector: "action" or "riskLevel"`);
    }

    let action: AuditAction | undefined;
    if (hasAction) {
      if (typeof entry.action !== 'string' || !isAuditAction(entry.action)) {
        fail(
          `${where}.action must be one of ${AUDIT_ACTIONS.join(', ')} (got ${JSON.stringify(entry.action)})`,
        );
      }
      if (entry.action === 'audit_review') {
        fail(`${where}.action cannot be "audit_review": receipts are not reviewable records`);
      }
      action = entry.action;
    }

    let riskLevel: ReviewRiskLevel | undefined;
    if (hasRisk) {
      if (
        typeof entry.riskLevel !== 'string' ||
        !(REVIEW_RISK_LEVELS as readonly string[]).includes(entry.riskLevel)
      ) {
        fail(
          `${where}.riskLevel must be one of ${REVIEW_RISK_LEVELS.join(', ')} (got ${JSON.stringify(entry.riskLevel)})`,
        );
      }
      riskLevel = entry.riskLevel as ReviewRiskLevel;
    }

    let owner: string | undefined;
    if (entry.owner !== undefined) {
      if (typeof entry.owner !== 'string' || !entry.owner.trim()) {
        fail(`${where}.owner must be a non-empty string`);
      }
      owner = entry.owner.trim();
      if (owner.length > MAX_OWNER_LENGTH) {
        fail(`${where}.owner is longer than ${MAX_OWNER_LENGTH} characters`);
      }
    }

    let cadenceDays: number | undefined;
    if (entry.cadenceDays !== undefined) {
      if (typeof entry.cadenceDays !== 'number' || !Number.isInteger(entry.cadenceDays) || entry.cadenceDays < 1) {
        fail(`${where}.cadenceDays must be a positive integer`);
      }
      cadenceDays = entry.cadenceDays;
    }

    let notApplicable: true | undefined;
    let reason: string | undefined;
    if (entry.notApplicable !== undefined) {
      if (entry.notApplicable !== true) fail(`${where}.notApplicable must be true when present`);
      notApplicable = true;
      if (riskLevel) {
        fail(`${where} cannot combine notApplicable with riskLevel: an exemption is per record class`);
      }
      if (cadenceDays !== undefined) {
        fail(`${where} cannot combine notApplicable with cadenceDays: an exemption has no cadence`);
      }
      if (!owner) fail(`${where} declares notApplicable without an owner (who is accountable for it?)`);
      if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
        fail(`${where} declares notApplicable without a reason`);
      }
      reason = entry.reason.trim();
      if (reason.length > MAX_REASON_LENGTH) {
        fail(`${where}.reason is longer than ${MAX_REASON_LENGTH} characters`);
      }
    } else {
      if (entry.reason !== undefined) fail(`${where}.reason is only valid with notApplicable`);
      if (!owner && cadenceDays === undefined) {
        fail(`${where} needs an "owner" and/or "cadenceDays" (or notApplicable + reason)`);
      }
    }

    const selector = `${action ?? '*'}/${riskLevel ?? '*'}`;
    if (selectors.has(selector)) fail(`${where} duplicates the selector ${selector}`);
    selectors.add(selector);

    return { action, riskLevel, owner, cadenceDays, notApplicable, reason };
  });
}

/**
 * The risk level recorded on a row, or `null` when none was recorded. Only the allow snapshot shape
 * carries a top-level `riskLevel`; a deny snapshot is a list of reasons and is not interpreted here.
 * A value outside the closed set is not a level we know — `null`, never a guess.
 *
 * 行上**记录下来的**风险级；没记则为 `null`。只有放行快照形态带顶层 `riskLevel`；拒绝快照是一组理由，
 * 这里不解读。闭集之外的值不是我们知道的风险级 —— 取 `null`，绝不猜。
 */
export function recordedRiskLevel(authorization: string | null | undefined): ReviewRiskLevel | null {
  if (!authorization) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(authorization);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const risk = parsed.riskLevel;
  return typeof risk === 'string' && (REVIEW_RISK_LEVELS as readonly string[]).includes(risk)
    ? (risk as ReviewRiskLevel)
    : null;
}

/**
 * The binding that decides this row, or `null` for the global fallback. The most **specific** match
 * wins (a binding naming both action and risk level beats one naming only the action), and declaration
 * order breaks the remaining ties. Exact duplicate selectors are rejected at parse time, so the only
 * ties left are different selectors with the same specificity — order is the documented rule there.
 *
 * 决定这一行的绑定；`null` 表示走全局回退。**更具体**的匹配胜出（同时点名动作与风险级的绑定胜过只点名
 * 动作的），同级并列按声明顺序。完全重复的选择器在解析期已被拒绝，故剩下的并列只可能是「选择器不同、具体
 * 度相同」—— 那里以声明顺序为**成文**规则。
 */
export function matchReviewBinding(
  action: string,
  riskLevel: ReviewRiskLevel | null,
  bindings: readonly AuditReviewBinding[],
): { binding: AuditReviewBinding; index: number } | null {
  let best: { binding: AuditReviewBinding; index: number } | null = null;
  let bestSpecificity = -1;
  bindings.forEach((binding, index) => {
    if (binding.action !== undefined && binding.action !== action) return;
    if (binding.riskLevel !== undefined) {
      if (riskLevel === null || binding.riskLevel !== riskLevel) return;
    }
    const specificity = (binding.action !== undefined ? 1 : 0) + (binding.riskLevel !== undefined ? 1 : 0);
    if (specificity > bestSpecificity) {
      best = { binding, index };
      bestSpecificity = specificity;
    }
  });
  return best;
}

/**
 * Resolve the effective assignment for one row: binding overrides on top of the global fallback.
 * A binding may override only the owner or only the cadence; whatever it leaves out comes from the
 * global pair — so a narrow binding never silently drops the other half of the assignment.
 *
 * 解析一行的**有效**指派：绑定覆盖在全局回退之上。绑定可以只覆盖 owner、或只覆盖频度；没覆盖的那一半
 * 取全局配置 —— 窄绑定不会悄悄丢掉指派的另一半。
 */
export function resolveReviewAssignment(
  row: { action: string; authorization?: string | null },
  config: Pick<AuditReviewConfig, 'owner' | 'cadenceDays' | 'bindings'>,
): EffectiveReviewAssignment {
  const riskLevel = recordedRiskLevel(row.authorization);
  const matched = matchReviewBinding(row.action, riskLevel, config.bindings);
  if (!matched) {
    return {
      owner: config.owner,
      cadenceDays: config.cadenceDays,
      notApplicable: false,
      reason: null,
      bindingIndex: null,
    };
  }
  const binding = matched.binding;
  const notApplicable = binding.notApplicable === true;
  return {
    owner: binding.owner ?? config.owner,
    cadenceDays: notApplicable ? null : (binding.cadenceDays ?? config.cadenceDays),
    notApplicable,
    reason: notApplicable ? (binding.reason ?? null) : null,
    bindingIndex: matched.index,
  };
}

/** The record classes this deployment declared not subject to review, in declaration order. */
export function notApplicableActions(bindings: readonly AuditReviewBinding[]): string[] {
  const out: string[] = [];
  for (const binding of bindings) {
    if (binding.notApplicable === true && binding.action && !out.includes(binding.action)) {
      out.push(binding.action);
    }
  }
  return out;
}
