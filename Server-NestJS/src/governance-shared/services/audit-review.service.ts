// SPDX-License-Identifier: Apache-2.0

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Repository } from 'typeorm';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import { AuditService } from './audit.service';
import { sortKeys } from '../../common/canonical-json';
import { OrgService } from '../../org/org.service';
import {
  parseAuditReviewBindings,
  resolveReviewAssignment,
  notApplicableActions,
  type AuditReviewBinding,
  type AuditReviewConfig,
  type EffectiveReviewAssignment,
} from '../../governance-core/audit-review-bindings';
import {
  auditScopeSql,
  resolveAuditReaderScope,
  type AuditReaderContext,
} from './audit-reader-scope';

/**
 * AW-12 — record-level review: who is responsible for reading audit records, how often, and whether
 * that reading actually happened.
 *
 * The receipt is **an audit row** (`action: 'audit_review'`), not a side table: a receipt outside the
 * chain can be added later, so «reviewed» would be a claim with no protection. On the same chain it is
 * covered by the same HMAC chain — deleting it breaks the following row's `prevHash`, and forging one
 * fails the row hash — and the unreviewed windows are computed by walking the chain.
 *
 * Which rows are covered is a **claim inside the row**, written into `detail` as canonical JSON, so the
 * claim itself is inside the hash payload. No second copy is stored in a column: a column out of the
 * payload could be rewritten without breaking the signature, which is exactly what this feature exists
 * to prevent. A receipt whose `detail` cannot be parsed is treated as **no receipt** (fail-closed) —
 * a malformed claim must not be read as «everything reviewed».
 *
 * The reviewer and the cadence are **configuration** (`AUDIT_REVIEW_OWNER`, `AUDIT_REVIEW_CADENCE_DAYS`),
 * never an oral convention: when an owner is configured, only that account may sign, and the coverage
 * statement reports an unassigned deployment as `unknown`.
 *
 * AW-12 —— 记录级复核：审计记录由谁负责读、多久读一次、这次读到底发生没有。
 *
 * 回执是**一条审计行**（`action: 'audit_review'`），不是旁表：链外的回执可以事后补写，于是「已复核」会是一个
 * 没有任何保护的说法。在同一条链上，它被同一条 HMAC 链覆盖 —— 删掉它会破掉下一行的 `prevHash`，伪造它会
 * 校验不过 —— 而未复核区间靠走这条链算出来。
 *
 * 「覆盖了哪些行」是**行内的声明**，以规范 JSON 写进 `detail`，故这条声明本身在 hash 载荷里。**不再存第二份
 * 列**：载荷之外的列可以被改写而不断签，而那正是本特性要防的事。`detail` 解析不出来的回执一律当**没有回执**
 * （fail-closed）—— 坏掉的声明绝不能被读成「全都复核过了」。
 *
 * 复核人与频度是**配置**（`AUDIT_REVIEW_OWNER`、`AUDIT_REVIEW_CADENCE_DAYS`），不是口头约定：配置了 owner
 * 时只有该账号能签，而未配置的部署会在覆盖声明里被报成 `unknown`。
 */

export const AUDIT_REVIEW_ACTION = 'audit_review';

/** Re-exported so callers keep one import for the review surface. */
export type { AuditReviewBinding, AuditReviewConfig, EffectiveReviewAssignment };

export interface AuditReviewScopeClaim {
  fromId: number;
  throughId: number;
  cadenceDays: number | null;
}

export interface AuditReviewReceipt extends AuditReviewScopeClaim {
  id: number;
  reviewerId: string;
  reviewerName: string | null;
  signedAt: string;
}

export interface ReviewedRange {
  fromId: number;
  throughId: number;
}

export interface UnreviewedRange extends ReviewedRange {
  rows: number;
  firstRowAt: string | null;
}

/**
 * A record class the deployment declared not subject to review (F-70). The owner and the reason come
 * from configuration; the counts come from the chain, so a declared class with no rows is visible as
 * a declaration rather than mistaken for a reading.
 *
 * 部署声明为**无需复核**的记录类（F-70）。owner 与理由来自配置；计数来自链，故一条没有行的声明会如实
 * 显示为「声明」，不会被误当成一次阅读。
 */
export interface NotApplicableClass {
  action: string;
  owner: string;
  reason: string;
  rows: number;
  firstRowAt: string | null;
  lastRowAt: string | null;
}

export interface AuditReviewStatus {
  config: AuditReviewConfig;
  maxAuditId: number | null;
  totalRows: number;
  /** Rows a receipt can speak about — every audit row except the receipts themselves. */
  reviewableRows: number;
  reviewedRows: number;
  unreviewedRows: number;
  reviewedRanges: ReviewedRange[];
  unreviewedRanges: UnreviewedRange[];
  /**
   * Declared exemptions (F-70), with the accountable owner, the reason and how many chain rows of
   * that class exist. These rows are **not** counted in `reviewableRows`, `reviewedRows` or
   * `unreviewedRows`: a legal absence is not a missed reading. The coverage statement carries its own
   * gap id for the same fact, so the two never read as one state.
   *
   * 已声明的豁免（F-70）：责任人、理由，以及该类在链上有多少行。这些行**不**计入 `reviewableRows` /
   * `reviewedRows` / `unreviewedRows`：合法缺席不是漏读。覆盖声明为同一事实带自己的缺口 id，故两者
   * 永远不会被读成同一个状态。
   */
  notApplicableClasses: NotApplicableClass[];
  /** Total rows in declared-exempt classes. / 声明豁免类的行数合计。 */
  notApplicableRows: number;
  /** Most recent receipts, newest first. */
  receipts: AuditReviewReceipt[];
  /**
   * Valid receipts in the chain — the full set the coverage above was computed from. The returned
   * `receipts` list is capped at `MAX_RECEIPTS_RETURNED`; this count is not.
   * Unreadable receipts are not counted here: they cover nothing and are counted in `malformedReceipts`.
   *
   * 链上的**有效**回执总数 —— 上面覆盖区间就是从这整批算出的。返回的 `receipts` 清单受
   * `MAX_RECEIPTS_RETURNED` 限制，这个计数不受。读不出来的回执不计入此数：它们不覆盖任何行，
   * 单独计入 `malformedReceipts`。
   */
  receiptsTotal: number;
  /**
   * Set when the returned `receipts` list was cut at `MAX_RECEIPTS_RETURNED`. Unreadable receipts are
   * not «truncation» — they are counted in `malformedReceipts` instead.
   *
   * 返回的 `receipts` 清单是否在 `MAX_RECEIPTS_RETURNED` 处被截断。读不出来的回执**不算**截断 ——
   * 它们单独计入 `malformedReceipts`。
   */
  receiptsTruncated: boolean;
  /** Receipts whose claim could not be read; they cover nothing (fail-closed). */
  malformedReceipts: number;
  /** Set when `unreviewedRanges` was cut at `MAX_UNREVIEWED_RANGES`. */
  truncated: boolean;
}

const MAX_RECEIPTS_RETURNED = 50;
const MAX_UNREVIEWED_RANGES = 50;

function parseClaim(detail: string | null | undefined): AuditReviewScopeClaim | null {
  if (!detail) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(detail);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const raw = parsed as Record<string, unknown>;
  if (raw.kind !== AUDIT_REVIEW_ACTION) return null;
  const { fromId, throughId } = raw;
  if (!Number.isInteger(fromId) || !Number.isInteger(throughId)) return null;
  const from = fromId as number;
  const through = throughId as number;
  if (from < 1 || through < from) return null;
  const cadence = raw.cadenceDays;
  return {
    fromId: from,
    throughId: through,
    cadenceDays: typeof cadence === 'number' && Number.isFinite(cadence) ? cadence : null,
  };
}

/** Merge overlapping or adjacent ranges; input order does not matter. */
export function mergeRanges(ranges: ReviewedRange[]): ReviewedRange[] {
  const sorted = [...ranges].sort((a, b) => a.fromId - b.fromId || a.throughId - b.throughId);
  const merged: ReviewedRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.fromId <= last.throughId + 1) {
      last.throughId = Math.max(last.throughId, range.throughId);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** The parts of [1, maxId] not covered by `covered`. */
export function uncoveredRanges(covered: ReviewedRange[], maxId: number): ReviewedRange[] {
  const gaps: ReviewedRange[] = [];
  let next = 1;
  for (const range of covered) {
    if (range.fromId > next) gaps.push({ fromId: next, throughId: range.fromId - 1 });
    next = Math.max(next, range.throughId + 1);
    if (next > maxId) break;
  }
  if (next <= maxId) gaps.push({ fromId: next, throughId: maxId });
  return gaps;
}

@Injectable()
export class AuditReviewService {
  constructor(
    @InjectRepository(AiAuditLog) private readonly logRepo: Repository<AiAuditLog>,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
    // Same optional dependency and the same tightening rule as the rest of the audit read side: an
    // auditor's window counts only their account's rows; an absent org module falls back to own rows.
    // 与审计读侧其余部分同一个可选依赖、同一条「只收紧」规则：读者的窗口只数本账号的行；没有组织模块时
    // 退回本人行。
    @Optional() private readonly orgService?: OrgService,
  ) {}

  reviewConfig(): AuditReviewConfig {
    const owner = (this.configService.get<string>('AUDIT_REVIEW_OWNER') ?? '').trim();
    // `AUDIT_REVIEW_CADENCE_DAYS` is declared `Joi.number()`: when it is actually configured the
    // validated value is a number, not the raw string. Calling `.trim()` on it would throw on the one
    // configuration this feature exists for, so the reading accepts both shapes.
    // `AUDIT_REVIEW_CADENCE_DAYS` 声明为 `Joi.number()`：真被配置时校验后的值是数字，不是原始字符串。
    // 对它调 `.trim()` 会在「本功能本就是为了这种配置」的那一种配置上抛错，故读数两种形状都接。
    const rawCadence = this.configService.get<string | number>('AUDIT_REVIEW_CADENCE_DAYS');
    const cadence =
      typeof rawCadence === 'number'
        ? rawCadence
        : rawCadence
          ? Number(String(rawCadence).trim())
          : NaN;
    const cadenceDays = Number.isInteger(cadence) && cadence > 0 ? cadence : null;
    // F-70: a malformed binding list is a deployment error, not an empty list. `env.config.ts`
    // validates the same JSON at boot; this second read covers assemblies that bypass the schema
    // (unit tests, hand-built services) and must still fail closed.
    //
    // F-70：绑定清单写坏是**部署错误**，不是空清单。`env.config.ts` 在启动时校验同一份 JSON；这里再读一遍
    // 是为了覆盖绕过 schema 的装配（单测、手工装配）——它们同样必须 fail-closed。
    let bindings: AuditReviewBinding[];
    try {
      bindings = parseAuditReviewBindings(this.configService.get<string>('AUDIT_REVIEW_BINDINGS'));
    } catch (err) {
      throw new InternalServerErrorException(
        `复核绑定配置非法（AUDIT_REVIEW_BINDINGS）/ invalid review bindings: ${(err as Error).message}`,
      );
    }
    return {
      configured: Boolean(owner && cadenceDays),
      owner: owner || null,
      cadenceDays,
      bindings,
    };
  }

  /**
   * The effective assignment for one row (F-70). Pure apart from reading the configuration: no
   * database, no clock — the same decision the write guard and the evidence package use.
   *
   * 一行的**有效**指派（F-70）。除读配置外是纯的：不查库、不读时钟 —— 与写入门禁和证据包用的是同一个
   * 决定。
   */
  assignmentFor(row: { action: string; authorization?: string | null }): EffectiveReviewAssignment {
    return resolveReviewAssignment(row, this.reviewConfig());
  }

  /**
   * Whether this row has an assigned reading: an explicit exemption, or both an owner and a cadence.
   * Used by the single-action evidence package, where the question is that one row.
   *
   * 这一行有没有被指派的阅读：明确的豁免，或 owner 与频度齐全。单条动作的证据包用它 —— 那里问的就是
   * 那一行。
   */
  isAssigned(row: { action: string; authorization?: string | null }): boolean {
    const assignment = this.assignmentFor(row);
    return assignment.notApplicable || Boolean(assignment.owner && assignment.cadenceDays);
  }

  /** Whether this row's class was declared not subject to review (F-70). / 这一行的类是否已声明无需复核。 */
  isNotApplicable(row: { action: string; authorization?: string | null }): boolean {
    return this.assignmentFor(row).notApplicable;
  }

  /**
   * Sign a receipt for rows `[fromId, throughId]`. The range must already exist: a receipt that
   * claims to have read rows nobody wrote yet is not a review, it is a prediction.
   *
   * 为 `[fromId, throughId]` 签一张回执。区间必须在库里已经存在：一张声称读过「还没写下的行」的回执不是
   * 复核，是预言。
   */
  async record(
    reviewer: { id: number; username: string },
    claim: { fromId: number; throughId: number },
  ): Promise<AuditReviewReceipt> {
    const config = this.reviewConfig();
    const { fromId, throughId } = claim;
    if (!Number.isInteger(fromId) || !Number.isInteger(throughId) || fromId < 1 || throughId < fromId) {
      throw new BadRequestException('复核区间非法：需要 1 ≤ fromId ≤ throughId / invalid review range');
    }
    const maxId = await this.maxAuditId();
    if (maxId == null || throughId > maxId) {
      throw new BadRequestException(
        `复核区间越过链尾：throughId=${throughId}，当前最大 id=${maxId ?? 'none'} / review range is ahead of the chain`,
      );
    }

    // F-70: who may sign is decided **per row**, not by one global name. A range is a contiguous run
    // of chain positions and may span several record classes; if any row it covers is assigned to
    // someone else, the receipt would attest a reading this account was not assigned to do.
    //
    // When the range holds no rows (a deleted or empty range), fall back to the global owner check —
    // the same guard this method had before bindings existed.
    //
    // F-70：谁能签**按行**决定，不再由一个全局名字决定。区间是一段连续的链位，可能横跨多个记录类；只要
    // 其中任何一行指派给了别人，这张回执就是在见证一次本账号并未被指派的阅读。
    //
    // 区间里没有行时（已删除或空区间）退回全局 owner 检查 —— 即绑定出现之前这个方法就有的那道门。
    const rows = await this.rowsInRange(fromId, throughId);
    if (rows.length === 0) {
      if (config.owner && reviewer.username !== config.owner) {
        throw new ForbiddenException(
          `记录复核由 ${config.owner} 负责（AUDIT_REVIEW_OWNER）；/ record review is assigned to ${config.owner}`,
        );
      }
    }
    const cadences: number[] = [];
    for (const row of rows) {
      // A receipt is not a record to review: it occupies a chain position but carries no reading
      // obligation, so it must never block a range from being signed by the owner of the records
      // inside it.
      // 回执不是待复核的记录：它占一个链位，但不带阅读义务，故绝不能把区间挡住、让区间内真正记录的
      // 负责人签不了。
      if (row.action === AUDIT_REVIEW_ACTION) continue;
      const assignment = resolveReviewAssignment(row, config);
      if (assignment.notApplicable) continue;
      if (assignment.owner && assignment.owner !== reviewer.username) {
        throw new ForbiddenException(
          `审计行 #${row.id}（${row.action}）的记录复核由 ${assignment.owner} 负责；` +
            ` / record review of row #${row.id} (${row.action}) is assigned to ${assignment.owner}`,
        );
      }
      if (assignment.cadenceDays) cadences.push(assignment.cadenceDays);
    }
    // The receipt keeps one cadence because its `detail` shape is published: the **tightest** cadence
    // among the rows it covers (the shortest beat at which some covered class must be read), falling
    // back to the global cadence when no row carries one. Storing the loosest would understate the
    // obligation; storing each class's cadence would change a published claim shape for no reader.
    //
    // 回执只保留一个频度，因为它的 `detail` 形状已发布：取它所覆盖各行中**最紧**的频度（某个被覆盖的类
    // 必须被读的最短节拍），没有行带频度时退回全局。存最松的会低估义务；逐类存会为一个读者换掉已发布的
    // 声明形状。
    const receiptCadence = cadences.length > 0 ? Math.min(...cadences) : config.cadenceDays;

    const scope: Record<string, unknown> = {
      kind: AUDIT_REVIEW_ACTION,
      fromId,
      throughId,
      cadenceDays: receiptCadence,
    };
    const saved = await this.auditService.log({
      userId: String(reviewer.id),
      username: reviewer.username,
      action: AUDIT_REVIEW_ACTION,
      detail: JSON.stringify(sortKeys(scope)),
    });
    return {
      id: saved.id,
      reviewerId: String(reviewer.id),
      reviewerName: reviewer.username,
      signedAt: new Date(saved.createdAt).toISOString(),
      fromId,
      throughId,
      cadenceDays: receiptCadence,
    };
  }

  /**
   * The review state of the whole chain. Global on purpose, like `GET /audit/verify`: a receipt is an
   * attestation about chain positions and carries no personal data beyond the reviewer's own name.
   *
   * 整条链的复核状态。**有意取全局**，与 `GET /audit/verify` 同理：回执是对链位的事实陈述，除复核人自己的
   * 名字外不含个人数据。
   */
  async status(): Promise<AuditReviewStatus> {
    const config = this.reviewConfig();
    const receiptRows = await this.loadReceiptRows();
    const receipts: AuditReviewReceipt[] = [];
    const covered: ReviewedRange[] = [];
    let malformed = 0;
    for (const row of receiptRows) {
      const claim = parseClaim(row.detail);
      if (!claim) {
        malformed++;
        continue;
      }
      covered.push({ fromId: claim.fromId, throughId: claim.throughId });
      receipts.push({
        id: row.id,
        reviewerId: row.userId,
        reviewerName: row.username ?? null,
        signedAt: new Date(row.createdAt).toISOString(),
        ...claim,
      });
    }
    const reviewedRanges = mergeRanges(covered);
    const maxAuditId = await this.maxAuditId();
    const totalRows = maxAuditId == null ? 0 : await this.logRepo.count();
    const receiptRowsCount = await this.logRepo.count({ where: { action: AUDIT_REVIEW_ACTION } });
    // F-70: rows of a declared-exempt class are not obligations. They are counted here, under their
    // own heading, and removed from every reviewed/unreviewed figure — a legal absence must not be
    // read as a missed reading, nor as a reading that happened.
    //
    // F-70：已声明豁免类的行不是义务。它们在这里单独计数，并从每一个「已复核 / 未复核」数字里扣除 ——
    // 合法缺席既不能被读成漏读，也不能被读成读过。
    const naActions = notApplicableActions(config.bindings);
    const notApplicableClasses = await this.describeNotApplicableClasses(config);
    const notApplicableRows = notApplicableClasses.reduce((sum, c) => sum + c.rows, 0);
    const reviewableRows = Math.max(0, totalRows - receiptRowsCount - notApplicableRows);

    const unreviewedRanges = await this.describeRanges(
      maxAuditId == null ? [] : uncoveredRanges(reviewedRanges, maxAuditId),
      naActions,
    );
    const reviewedRows = await this.countInRanges(reviewedRanges, naActions);

    return {
      config,
      maxAuditId,
      totalRows,
      reviewableRows,
      reviewedRows,
      unreviewedRows: Math.max(0, reviewableRows - reviewedRows),
      reviewedRanges,
      unreviewedRanges: unreviewedRanges.ranges,
      notApplicableClasses,
      notApplicableRows,
      receipts: receipts.slice(-MAX_RECEIPTS_RETURNED).reverse(),
      receiptsTotal: receipts.length,
      receiptsTruncated: receipts.length > MAX_RECEIPTS_RETURNED,
      malformedReceipts: malformed,
      truncated: unreviewedRanges.truncated,
    };
  }

  /**
   * How many rows **in this window** have no receipt covering them. The coverage statement reads this
   * one — the number is scoped like the rows the statement describes (AW-2). Declared-exempt classes
   * are excluded: they are not obligations, so counting them as unreviewed would report a legal
   * absence as a missed reading (F-70).
   *
   * 这个窗口里有多少行**没有被任何回执覆盖**。覆盖声明读的就是它 —— 计数与声明所描述的行同一范围（AW-2）。
   * 已声明豁免的类被排除：它们不是义务，把它们算成未复核等于把合法缺席报成漏读（F-70）。
   */
  async unreviewedRowsInWindow(
    window: { since: Date; until: Date },
    reader?: AuditReaderContext,
  ): Promise<number> {
    const covered = mergeRanges(await this.coveredRanges());
    const scope = auditScopeSql(await resolveAuditReaderScope(reader, this.orgService));
    const naActions = notApplicableActions(this.reviewConfig().bindings);
    const total = await this.countWindow(window, scope, undefined, naActions);
    if (total === 0) return 0;
    let coveredInWindow = 0;
    for (const range of covered) {
      coveredInWindow += await this.countWindow(window, scope, range, naActions);
    }
    return Math.max(0, total - coveredInWindow);
  }

  /**
   * How many rows in this window belong to a declared-exempt class (F-70). The coverage statement
   * needs this as its **own** fact so «legally absent» produces its own gap instead of disappearing
   * into either the green side or the unknown side.
   *
   * 本窗口里有多少行属于已声明豁免的类（F-70）。覆盖声明需要把这一事实**单独**取数，使「合法缺席」产生
   * 自己的缺口，而不是无声地落进绿色或 unknown 任何一侧。
   */
  async notApplicableRowsInWindow(
    window: { since: Date; until: Date },
    reader?: AuditReaderContext,
  ): Promise<number> {
    const naActions = notApplicableActions(this.reviewConfig().bindings);
    if (naActions.length === 0) return 0;
    const scope = auditScopeSql(await resolveAuditReaderScope(reader, this.orgService));
    const qb = this.logRepo
      .createQueryBuilder('log')
      .where('log.action IN (:...naActions)', { naActions })
      .andWhere('log.createdAt >= :since', { since: window.since })
      .andWhere('log.createdAt <= :until', { until: window.until });
    if (scope) qb.andWhere(scope.sql, scope.params);
    return qb.getCount();
  }

  /**
   * Whether every record class present in this window has an assigned reading (owner + cadence, or a
   * declared exemption). This is the fact behind `record-review-unassigned`: with per-class bindings a
   * global pair is no longer the only way to assign a reader, and a deployment whose bindings cover
   * every class that actually occurs must not be reported as unassigned.
   *
   * Risk-level bindings deliberately do **not** count as assignment here: they narrow who reads rows
   * of a class, they cannot establish that every row of the class has a reader. Treating them as
   * assignment would report a partially covered class as covered — the optimistic reading this fact
   * exists to refuse.
   *
   * 本窗口里出现的每个记录类是否都被指派了阅读（owner + 频度，或已声明豁免）。这就是
   * `record-review-unassigned` 背后的事实：有了逐类绑定，全局一对不再是唯一的指派方式，一个由绑定覆盖了
   * 实际出现过的每个类的部署，不能再被报成未指派。
   *
   * 风险级绑定**有意**不算作指派：它们收窄的是「谁读这个类的某些行」，不能确立该类的每一行都有人读。把它们
   * 算作指派，会把只覆盖了一部分的类报成已覆盖 —— 那正是本事实要拒绝的乐观读数。
   */
  async isWindowAssigned(window: { since: Date; until: Date }): Promise<boolean> {
    const config = this.reviewConfig();
    if (config.configured) return true;
    if (config.bindings.length === 0) return false;
    const rows = await this.logRepo
      .createQueryBuilder('log')
      .select('log.action', 'action')
      .addSelect('COUNT(*)', 'rows')
      .where('log.action != :reviewAction', { reviewAction: AUDIT_REVIEW_ACTION })
      .andWhere('log.createdAt >= :since', { since: window.since })
      .andWhere('log.createdAt <= :until', { until: window.until })
      .groupBy('log.action')
      .getRawMany<{ action: string; rows: string | number }>();
    return rows.every((row) => this.actionIsAssigned(config, row.action));
  }

  /**
   * Whether a receipt covers this row. Used by the evidence root, whose package is about **one**
   * action — there the question is that row, not a window.
   *
   * 这一行有没有回执覆盖。证据根用它 —— 那个包只讲**一条**动作，问的是那一行，不是一个窗口。
   */
  async isRowCovered(rowId: number): Promise<boolean> {
    const ranges = mergeRanges(await this.coveredRanges());
    return ranges.some((range) => rowId >= range.fromId && rowId <= range.throughId);
  }

  private actionIsAssigned(
    config: AuditReviewConfig,
    action: string,
  ): boolean {
    // Only a class-level binding (no risk selector) can establish that a class has a reader: a
    // risk-scoped binding covers some rows of the class, not all of them.
    // 只有**类级**绑定（不带风险级选择器）能确立一个类有读者：风险级绑定覆盖的是该类的一部分行，不是全部。
    const binding = config.bindings.find((b) => b.action === action && b.riskLevel === undefined);
    if (!binding) return false;
    if (binding.notApplicable === true) return true;
    const owner = binding.owner ?? config.owner;
    const cadenceDays = binding.cadenceDays ?? config.cadenceDays;
    return Boolean(owner && cadenceDays);
  }

  /** Rows in a chain range, reduced to what per-class assignment needs. / 链位区间内的行，只带逐类指派所需的列。 */
  private async rowsInRange(
    fromId: number,
    throughId: number,
  ): Promise<Array<{ id: number; action: string; authorization: string | null }>> {
    const rows = await this.logRepo.find({
      select: { id: true, action: true, authorization: true },
      where: { id: Between(fromId, throughId) },
      order: { id: 'ASC' },
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      authorization: row.authorization ?? null,
    }));
  }

  private async coveredRanges(): Promise<ReviewedRange[]> {
    const rows = await this.loadReceiptRows();
    const ranges: ReviewedRange[] = [];
    for (const row of rows) {
      const claim = parseClaim(row.detail);
      if (claim) ranges.push({ fromId: claim.fromId, throughId: claim.throughId });
    }
    return ranges;
  }

  /**
   * Every receipt row. Receipts are **sparse** rows, so the whole set is read: reading only the
   * oldest N would drop a newer genuine receipt out of the window and silently shrink what counts
   * as reviewed — the exact failure a read-side integrity claim must not have.
   *
   * 全部回执行。回执是**稀疏**行，故整批读出：只取最旧 N 条会让较新的真实回执落到窗口外，
   * 静默缩小「已复核」的范围 —— 这正是读侧完整性声明绝不能有的失败。
   */
  private async loadReceiptRows(): Promise<AiAuditLog[]> {
    return this.logRepo.find({
      where: { action: AUDIT_REVIEW_ACTION },
      order: { id: 'ASC' },
    });
  }

  /**
   * One entry per declared-exempt class (F-70): its accountable owner, its reason, and how many chain
   * rows of that class exist. A declared class with zero rows is listed with `rows: 0` — the
   * declaration is a fact about the deployment, and hiding it would make an exemption look like it
   * had been applied to real records.
   *
   * 每个已声明豁免的类一条（F-70）：责任人、理由，以及该类在链上有多少行。已声明但零行的类以 `rows: 0`
   * 列出 —— 声明是关于部署的事实，藏起来会让豁免看起来像已经作用在真实记录上了。
   */
  private async describeNotApplicableClasses(
    config: AuditReviewConfig,
  ): Promise<NotApplicableClass[]> {
    const out: NotApplicableClass[] = [];
    for (const binding of config.bindings) {
      if (binding.notApplicable !== true || !binding.action) continue;
      const raw = await this.logRepo
        .createQueryBuilder('log')
        .select('COUNT(*)', 'rows')
        .addSelect('MIN(log.createdAt)', 'firstRowAt')
        .addSelect('MAX(log.createdAt)', 'lastRowAt')
        .where('log.action = :action', { action: binding.action })
        .getRawOne<{
          rows: string | number;
          firstRowAt: string | null;
          lastRowAt: string | null;
        }>();
      out.push({
        action: binding.action,
        owner: binding.owner as string,
        reason: binding.reason as string,
        rows: Number(raw?.rows ?? 0),
        firstRowAt: raw?.firstRowAt ? new Date(raw.firstRowAt).toISOString() : null,
        lastRowAt: raw?.lastRowAt ? new Date(raw.lastRowAt).toISOString() : null,
      });
    }
    return out;
  }

  private async countWindow(
    window: { since: Date; until: Date },
    scope: { sql: string; params: Record<string, unknown> } | null,
    range?: ReviewedRange,
    naActions: string[] = [],
  ): Promise<number> {
    const qb = this.logRepo
      .createQueryBuilder('log')
      .where('log.action != :reviewAction', { reviewAction: AUDIT_REVIEW_ACTION })
      .andWhere('log.createdAt >= :since', { since: window.since })
      .andWhere('log.createdAt <= :until', { until: window.until });
    if (naActions.length > 0) {
      qb.andWhere('log.action NOT IN (:...naActions)', { naActions });
    }
    if (range) qb.andWhere('log.id BETWEEN :rangeFrom AND :rangeThrough', {
      rangeFrom: range.fromId,
      rangeThrough: range.throughId,
    });
    if (scope) qb.andWhere(scope.sql, scope.params);
    return qb.getCount();
  }

  private async countInRanges(ranges: ReviewedRange[], naActions: string[] = []): Promise<number> {
    let total = 0;
    for (const range of ranges) {
      const qb = this.logRepo
        .createQueryBuilder('log')
        .where('log.action != :reviewAction', { reviewAction: AUDIT_REVIEW_ACTION })
        .andWhere('log.id BETWEEN :from AND :through', { from: range.fromId, through: range.throughId });
      if (naActions.length > 0) {
        qb.andWhere('log.action NOT IN (:...naActions)', { naActions });
      }
      total += await qb.getCount();
    }
    return total;
  }

  private async describeRanges(
    ranges: ReviewedRange[],
    naActions: string[] = [],
  ): Promise<{ ranges: UnreviewedRange[]; truncated: boolean }> {
    const limited = ranges.slice(0, MAX_UNREVIEWED_RANGES);
    const out: UnreviewedRange[] = [];
    for (const range of limited) {
      // The chain gap may open on a receipt row (a receipt occupies a position but is not a record
      // to review). Report the span of the **records** inside the gap, not of the positions.
      // 链上的空隙可能从一条回执行开始（回执占一个链位，但它不是待复核的记录）。报空隙里**记录**的
      // 跨距，而不是链位的跨距。
      const qb = this.logRepo
        .createQueryBuilder('log')
        .select('COUNT(*)', 'rows')
        .addSelect('MIN(log.id)', 'minId')
        .addSelect('MAX(log.id)', 'maxId')
        .addSelect('MIN(log.createdAt)', 'firstRowAt')
        .where('log.action != :reviewAction', { reviewAction: AUDIT_REVIEW_ACTION })
        .andWhere('log.id BETWEEN :from AND :through', { from: range.fromId, through: range.throughId });
      if (naActions.length > 0) {
        qb.andWhere('log.action NOT IN (:...naActions)', { naActions });
      }
      const raw = await qb.getRawOne<{
        rows: string | number;
        minId: string | number | null;
        maxId: string | number | null;
        firstRowAt: string | null;
      }>();
      const rows = Number(raw?.rows ?? 0);
      if (rows === 0) continue;
      out.push({
        fromId: Number(raw?.minId),
        throughId: Number(raw?.maxId),
        rows,
        firstRowAt: raw?.firstRowAt ? new Date(raw.firstRowAt).toISOString() : null,
      });
    }
    return { ranges: out, truncated: ranges.length > MAX_UNREVIEWED_RANGES };
  }

  private async maxAuditId(): Promise<number | null> {
    const raw = await this.logRepo
      .createQueryBuilder('log')
      .select('MAX(log.id)', 'maxId')
      .getRawOne<{ maxId: string | number | null }>();
    const value = raw?.maxId;
    return value == null ? null : Number(value);
  }
}
