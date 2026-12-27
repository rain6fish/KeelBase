// SPDX-License-Identifier: Apache-2.0

import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { In, Repository } from 'typeorm';
import {
  AiWriteClaim,
  WRITE_CLAIM_DECISION_STATE,
  WRITE_CLAIM_STATUS,
} from '../entities/ai-write-claim.entity';
import { TargetStatusLookupRow } from '../entities/target-status-lookup.entity';
import { AiWriteClaimOwnership } from '../entities/ai-write-claim-ownership.entity';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import type { ClaimOwnershipView } from './tool-effects.types';
import { deriveClaimOwnershipView } from './claim-ownership-view';
import { parseReleaseReadings } from '../../governance-core/release-readings';
import type {
  ReadingApplicability,
  ReadingWarrant,
} from '../../governance-core/reading-warrant';
import type {
  TargetStatusConclusion,
  TargetStatusLookupBasisView,
} from '../../governance-core/target-status';
import { staleThresholdMinutes } from '../../governance-core/revoke-staleness';
import {
  claimReconcilePlan,
  claimReconcileSchedule,
  type ClaimReconcilePlan,
} from '../../governance-core/claim-reconcile-schedule';
import {
  claimClocks,
  claimDecisionBoundMinutes,
  type ClaimEscalation,
} from '../../governance-core/claim-clocks';
import {
  deriveClaimQualification,
  type ClaimQualification,
} from '../../governance-core/claim-qualification';
import {
  auditScopeSql,
  resolveAuditReaderScope,
  type AuditReaderContext,
} from './audit-reader-scope';
import { TARGET_STATUS_PROBE } from './tool-effects.types';
import type { TargetStatusProbe } from './tool-effects.types';
// A **value** import, not `import type`: the DI metadata needs the class at emit time. With a type-only
// import TypeORM/Nest would inject `undefined` and the scope would silently fall back to `own` rows.
// **值**导入，不是 `import type`：DI 元数据在编译期需要这个类。只做类型导入时 Nest 会注入
// `undefined`，行范围就会静默退成「本人行」。
import { OrgService } from '../../org/org.service';

/**
 * AW-16: the read side of "which calls are in flight right now".
 *
 * Before this there was no way to answer that question at an instant: `listStaleClaims` only surfaces
 * the *stale subset*, attached to the side-effect list, and callers cannot ask it about one user, one
 * tool, or a window. Revoking a user's access while a write is still running therefore had no visible
 * list of the executions that access covers. This service is that list — read-only, and the only
 * thing it does is state what the table says at the moment it is asked.
 *
 * What it deliberately does **not** carry:
 * - **No argument plaintext.** The table never stored it (`args_hash` is a 16-hex digest, and the
 *   idempotency key is a sha256), and the projection below does not add a field that could.
 * - **No verdict.** A stale row is not "failed" and not "succeeded": for an external write the truth
 *   lives in the target system, and after a crash it lives in a moment we cannot recover. `stale` is
 *   an age reading, nothing more.
 * - **No release.** R-5 separates the freshness clock from the decision clock so the queue can tell
 *   "ask again" from "a person must decide"; neither clock's expiry is an outcome, and the row says
 *   so in its own fields (`readingStale`, `decisionOverdue`, `escalation`).
 *
 * Row scope follows the audit reader's existing rule: admins see everything, an auditor sees the
 * account's organisation (or their own rows when they belong to none), and a request-side filter can
 * only narrow that — never replace it.
 *
 * AW-16：「此刻哪些调用在途」的读侧。
 *
 * 在此之前，这个瞬间问题没有答案：`listStaleClaims` 只露出**陈旧子集**、挂在副作用列表上，
 * 且无法按某个用户、某个工具或某段时间提问。于是在一次写仍在执行时撤销权限，拿不到「这次权限覆盖的
 * 执行」的清单。本服务就是那张清单 —— 只读，且只陈述被问那一刻表里写着什么。
 *
 * 它有意**不**带的东西：
 * - **参数明文**。表里从未存过（`args_hash` 是 16 位摘要，幂等键是 sha256），下面的投影也不加任何可能
 *   带出明文的字段。
 * - **判决**。陈旧行既不是「失败」也不是「成功」：外部写的真值在目标系统，崩溃之后真值在找不回来的
 *   那一刻。`stale` 只是年龄读数，仅此而已。
 * - **释放**。R-5 把读数新鲜度与决策年龄拆成两只钟，于是队列分得清「该再问一次」与「该由人裁」；
 *   两只钟的到期都不是结论，行用自有字段（`readingStale`、`decisionOverdue`、`escalation`）把这点说出来。
 *
 * 行范围沿用审计读者既有的规则：管理员看全部，审计读者看账号所属组织（不属于任何组织时看本人行），
 * 请求侧过滤只能收紧、不能替换。
 */
@Injectable()
export class WriteClaimQueryService {
  private static readonly DEFAULT_LIMIT = 100;
  private static readonly MAX_LIMIT = 500;

  constructor(
    @InjectRepository(AiWriteClaim) private readonly claimsRepo: Repository<AiWriteClaim>,
    /**
     * AW-17: the lookup evidence trail. **Not optional**: an absent store would force this surface to
     * answer `lastLookup: null` for every row — i.e. "never asked" for rows that were asked about,
     * which is the exact conflation the table exists to remove. A missing repository is a wiring bug,
     * not a degraded mode.
     *
     * AW-17：查询证据历史。**不是可选的**：仓储缺席时本面只能给每一行回 `lastLookup: null` ——
     * 对问过的行也报「从没问过」，正是这张表要消掉的混淆。缺仓储是接线缺陷，不是降级形态。
     */
    @InjectRepository(TargetStatusLookupRow)
    private readonly lookupsRepo: Repository<TargetStatusLookupRow>,
    /**
     * R-14: the participant events ownership is derived from. **Not optional**, for the same reason
     * as `lookupsRepo`: an absent log would report every relation as "nobody holds it", which is a
     * statement about the record rather than about the wiring. A missing repository is a wiring bug.
     *
     * R-14：归属从中推出的参与者事件。**不是可选的**，理由与 `lookupsRepo` 相同：日志缺席会让每一个
     * 关系都报「无人持有」—— 那是关于记录的陈述，而不是关于接线的。缺仓储是接线缺陷。
     */
    @InjectRepository(AiWriteClaimOwnership)
    private readonly ownershipRepo: Repository<AiWriteClaimOwnership>,
    /**
     * R-15: the audit rows that carry a release decision's frozen reading statement. **Not optional**,
     * for the same reason as the two above: an absent repository would report every released row as
     * «no statement recorded», which is a statement about the record rather than about the wiring.
     *
     * The edge is `ai_audit_logs.write_claim_id` — the same stored forward edge AW-11 uses. Release
     * rows are now written with it so this surface can find the decision without parsing `detail`.
     *
     * R-15：携带释放决定冻结陈述的审计行。**不是可选的**，理由与上面两个仓储相同：仓储缺席会让每一条
     * 已释放行都报「未记录陈述」—— 那是关于记录的陈述，而不是关于接线的。
     *
     * 边是 `ai_audit_logs.write_claim_id` —— AW-11 所用的同一条已存储正向边。释放行现在写入它，
     * 于是本面无需解析 `detail` 就能找到那份决定。
     */
    @InjectRepository(AiAuditLog)
    private readonly auditRepo: Repository<AiAuditLog>,
    // Optional like the other staleness readers: a unit test (or a deployment without config) falls
    // back to the Joi default rather than failing construction.
    // 与其余陈旧判定处一样是可选的：单测（或没有配置的部署）回落到 Joi 默认值，而不是构造失败。
    @Optional() private readonly configService?: ConfigService,
    // Optional so a hand-built assembly degrades to the reader's own rows — the narrowest answer.
    // 可选：手工装配时退回读者的本人行 —— 最窄的那个答案。
    @Optional() private readonly orgService?: OrgService,
    /**
     * AW-17: "can this target be asked?" — answered from the tool registry without a request. Optional
     * because the governance process has no outbound targets: there, "cannot ask" is the true reading.
     *
     * AW-17：「这个目标能不能问」—— 由工具注册表回答，不发请求。可选：治理进程没有出站目标，
     * 在那里「问不了」就是真实的读数。
     */
    @Optional()
    @Inject(TARGET_STATUS_PROBE)
    private readonly statusProbe?: TargetStatusProbe,
  ) {}

  /**
   * List the `claimed` rows matching the filters, ordered by claim time (id breaks ties so page
   * membership is deterministic).
   *
   * 列出符合过滤条件的 `claimed` 行，按占位时间排序（并列以 id 决序，故分页成员确定）。
   */
  async list(
    query: InFlightClaimQuery = {},
    reader?: AuditReaderContext,
  ): Promise<InFlightClaimsResult> {
    const thresholdMinutes = staleThresholdMinutes(
      this.configService?.get<number>('REVOKE_STALE_MINUTES'),
    );
    const limit = Math.min(
      Math.max(Math.trunc(query.limit ?? WriteClaimQueryService.DEFAULT_LIMIT), 1),
      WriteClaimQueryService.MAX_LIMIT,
    );
    const scope = await resolveAuditReaderScope(reader, this.orgService);
    // Same cut as `listStaleClaims`, from the same threshold — one ruler for the whole screen.
    // 与 `listStaleClaims` 同一切点、同一阈值 —— 整块屏只用一把尺子。
    const cut = new Date(Date.now() - thresholdMinutes * 60_000);

    // AW-16 F-64: by default this is the **in-flight** view — a closed hold has been released by a
    // human and is no longer "in flight", while a queued one still is (it is exactly the stuck part
    // of the list). `all` is the only reading that also keeps rows the execution path closed.
    // AW-16 F-64：默认给的是**在途**视图 —— 已关闭的占位由人释放，不再「在途」；待裁的仍在途
    //（它正是列表里卡住的那一段）。只有 `all` 另含被执行路径关闭过的行。
    //
    // R-15: history keeps a target-driven release too. It ends as `released`, and the frozen reading
    // statement lives only on a row this view can reach; a `settled` claim is not a hold any more
    // (its effect carries the outcome), so it stays out.
    // R-15：历史也保留目标驱动的释放 —— 它以 `released` 结束，而冻结的读数陈述只存在于这个视图取得到
    // 的行上；`settled` 占位已不是待办（结局在副作用行上），故不列入。
    const decisionState = query.decisionState ?? 'in_flight';
    const qb = this.claimsRepo.createQueryBuilder('c');
    if (decisionState === 'all') {
      qb.where('c.status != :settled', { settled: WRITE_CLAIM_STATUS.SETTLED });
    } else {
      qb.where('c.status = :status', { status: WRITE_CLAIM_STATUS.CLAIMED });
    }
    if (query.userId) qb.andWhere('c.userId = :userId', { userId: query.userId });
    if (query.toolName) qb.andWhere('c.toolName = :toolName', { toolName: query.toolName });
    // Closed on both ends, like the audit window: `since` and `until` describe the period asked for.
    // 两端闭合，与审计窗口一致：`since` / `until` 描述的就是被问的那段期间。
    if (query.since) qb.andWhere('c.claimedAt >= :since', { since: query.since });
    if (query.until) qb.andWhere('c.claimedAt <= :until', { until: query.until });
    if (query.staleOnly) qb.andWhere('c.claimedAt < :cut', { cut });
    if (decisionState !== 'all') {
      if (decisionState === 'in_flight') {
        qb.andWhere('c.decisionState IN (:...liveStates)', {
          liveStates: [
            WRITE_CLAIM_DECISION_STATE.OPEN,
            WRITE_CLAIM_DECISION_STATE.AWAITING_DECISION,
          ],
        });
      } else {
        qb.andWhere('c.decisionState = :decisionState', { decisionState });
      }
    }
    const scopeFragment = auditScopeSql(scope, 'c');
    if (scopeFragment) qb.andWhere(scopeFragment.sql, scopeFragment.params);

    const total = await qb.getCount();
    // R-5: the primary order is the **decision** clock. `claimedAt` is how the query spells it: the
    // decision clock is a fixed offset from the claim time (`claimedAt + REVOKE_STALE_MINUTES`), so
    // ascending claim time is ascending decision age within one deployment. Freshness deliberately
    // does not participate — a re-ask would otherwise move a row to the bottom and starve it.
    //
    // R-5：主序是**决策**那只钟。查询用 `claimedAt` 拼写它：决策钟是占位时刻的固定偏移
    //（`claimedAt + REVOKE_STALE_MINUTES`），故在同一部署里占位时间升序就是决策年龄升序。新鲜度有意不参与 ——
    // 否则一次重问就会把行推到队尾，把它饿死。
    const rows = await qb
      .orderBy('c.claimedAt', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .limit(limit)
      .getMany();
    const now = new Date();
    // One query for the whole page — the same reason the effects list batches its comparability
    // history: a per-row round trip here would be N+1 on a screen that already lists 500 rows.
    // 整页一次查询 —— 与副作用列表批量取可比性历史的理由相同：这里再按行往返，就是 500 行上的 N+1。
    const lookups = await this.lookupStats(rows.map((c) => c.idempotencyKey));
    // R-14: one query for the page's newest participant event — the owner is a reading of the log,
    // not a column, so a per-row read would be N+1 on a screen that already lists 500 rows.
    // R-14：整页一次取回最新参与者事件 —— 归属是日志的读数、不是列，逐行读会在这张已列 500 行的屏上
    // 变成 N+1。
    const owners = await this.latestOwnership(rows.map((c) => c.id));
    // R-15: the newest release decision per claim — one query for the page, on the stored edge so no
    // prose is parsed and no row is paired by tool name plus time.
    // R-15：每个占位最新的一条释放决定 —— 整页一次查询，走已存储的边，故不解析散文、也不按工具名加
    // 时间配对。
    const releases = await this.latestReleaseRows(rows.map((c) => c.id));
    const plan = this.reconcilePlan();
    const decisionBoundMinutes = claimDecisionBoundMinutes(
      this.configService?.get<number>('CLAIM_DECISION_BOUND_MINUTES'),
    );
    return {
      items: rows.map((c) =>
        this.project(
          c,
          now,
          thresholdMinutes,
          this.canAsk(c.toolName),
          lookups.get(c.idempotencyKey),
          owners.get(c.id),
          releases.get(c.id),
          plan,
          decisionBoundMinutes,
        ),
      ),
      total,
      limit,
      thresholdMinutes,
      // R-5: the decision clock's bound travels with the page, like the stale threshold and the
      // re-ask cap — a reader can tell overdue from on-time without knowing the deployment.
      // R-5：决策钟的上限随页带出，与陈旧阈值、重问上限一样 —— 读者不必知道部署配置就能分出「超期」与「未到期」。
      decisionBoundMinutes,
      // The cap travels with the page so `autoReconcileStopped` / `autoReconcileDueAt` can be read
      // without a second request — and so the screen shows the number the sweep is actually using.
      // 上限随页带出，故不必再发一次请求就能读懂 `autoReconcileStopped` / `autoReconcileDueAt`，
      // 也让屏幕显示的就是清扫真正在用的那个数。
      autoReconcileMaxAttempts: plan.maxAttempts,
      scope: scope === null ? 'all' : scope.kind,
    };
  }

  /**
   * AW-17: the lookup history of one claim — every attempt, newest first.
   *
   * `null` means **there is no such claim in the reader's scope** (the caller answers 404). An
   * out-of-scope claim deliberately gets the same answer as a missing one: a 403 would confirm the
   * row exists, which is itself information the reader is not entitled to.
   *
   * AW-17：一条占位行的查询历史 —— 每次尝试一条，最近的在前。
   *
   * `null` 表示**读者的范围里没有这条占位**（调用方回 404）。范围外的行**有意**与不存在的行同一个
   * 答案：403 会确认「这一行存在」，而那本身就是读者无权得到的信息。
   */
  async lookupsFor(
    claimId: number,
    reader?: AuditReaderContext,
  ): Promise<ClaimLookupsResult | null> {
    const scope = await resolveAuditReaderScope(reader, this.orgService);
    const qb = this.claimsRepo.createQueryBuilder('c').where('c.id = :id', { id: claimId });
    const scopeFragment = auditScopeSql(scope, 'c');
    if (scopeFragment) qb.andWhere(scopeFragment.sql, scopeFragment.params);
    const claim = await qb.getOne();
    if (!claim) return null;

    const rows = await this.lookupsRepo.find({
      where: { idempotencyKey: claim.idempotencyKey },
      order: { at: 'DESC', id: 'DESC' },
    });
    // F-85: what a reviewer reads is the **pair**, not a row. The list keeps its declared newest-first
    // order, but each row carries its chronological position and the gap to the ask before it, and the
    // claim carries when it was written — without the write time, the stretch before the first ask gets
    // read as covered, and nothing covered it.
    //
    // F-85：审阅者读的是**一对**，不是一行。列表保持已声明的「新在前」顺序，但每条带上按时间排的序位、
    // 到上一次询问的间隔，占位再带上写入时刻 —— 少了写入时刻，第一次询问之前那段就会被读成「覆盖过了」，
    // 而它什么都没覆盖。
    const chrono = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
    const positionOf = new Map<
      number,
      { seq: number; intervalSeconds: number | null; fewerThanPrevious: number | null }
    >();
    chrono.forEach((l, i) => {
      const prev = i === 0 ? null : chrono[i - 1];
      const prevCount = prev?.retainedCount ?? null;
      const count = l.retainedCount ?? null;
      positionOf.set(l.id, {
        seq: i + 1,
        intervalSeconds: prev ? Math.round((l.at.getTime() - prev.at.getTime()) / 1000) : null,
        // R-26: «fewer than the previous reading», and only that. It needs **both** rows to carry a
        // count; a gap means no comparison is drawn, because comparing across an unrecorded reading
        // would measure a drop nobody observed. It is never "N records were deleted" — retention
        // trimming produces the same number — and it never feeds a conclusion.
        //
        // R-26：「比上一次读数少了几条」，仅此而已。要求**两行**都带条数；中间缺一行就不作比较，因为
        // 跨越一次未记录的读数去比，量到的是一次没人观测到的减少。它绝不是「删了 N 条」—— 保留期裁剪
        // 会得出同一个数 —— 也绝不参与任何结论。
        fewerThanPrevious:
          prevCount !== null && count !== null && count < prevCount ? prevCount - count : null,
      });
    });
    // A retry of the same key re-claims the row and resets `claimedAt`, so the evidence trail can
    // begin **before** this attempt. A reading taken then answered about the previous attempt; it
    // observed nothing about this one. The coverage window therefore starts at `claimedAt`, and the
    // readings before it are counted separately instead of being read as this attempt's first
    // sample — otherwise a first reading older than the claim clamped `unobservedSeconds` to 0 and
    // the statement called a stretch nobody watched "observed", the very false coverage R-2 exists
    // to prevent.
    //
    // 同一键重试会重占位并重置 `claimedAt`，故证据链可能早于本次尝试开始。那时取得的读数回答的是
    // **上一次**尝试，对本次什么都没观测。故覆盖窗口从 `claimedAt` 起算，早于它的读数单独计数，而不是
    // 被读作本次的首个采样 —— 否则早于占位的首条读数会让 `unobservedSeconds` 被夹到 0，声明于是把
    // 没人看过的一段说成「已观测」，正是 R-2 要防的那种假覆盖。
    const inThisAttempt = chrono.filter((l) => l.at.getTime() >= claim.claimedAt.getTime());
    const readingsBeforeClaim = chrono.length - inThisAttempt.length;
    const first = inThisAttempt[0] ?? null;
    const firstLookupAfterWriteSeconds = first
      ? Math.round((first.at.getTime() - claim.claimedAt.getTime()) / 1000)
      : null;
    // R-2 / F-86 / F-88: state in fields what the numbers above only imply — the stretch from
    // `claimedAt` to the first reading of **this attempt** was not observed, and with no such
    // reading the whole life of the attempt so far was not. The expected first-ask wait comes from
    // the same plan the sweep reads, never a literal here: a deployment that changes the cadence
    // changes this statement with it.
    //
    // R-2 / F-86 / F-88：用可判读的字段把上面那些数字只暗示的事说出来 —— 从 `claimedAt` 到**本次尝试**
    // 第一条读数之间那段没有观测；本次一条读数都没有时，尝试以来全部没有观测。预期的首问等待读自清扫
    // 用的同一份计划，不在这里写成字面量：改了首问节奏的部署，这句话随之改。
    const coverage: ClaimLookupCoverage = {
      basis: first ? 'until-first-lookup' : 'no-lookups-yet',
      unobservedSeconds:
        firstLookupAfterWriteSeconds ??
        Math.max(0, Math.round((Date.now() - claim.claimedAt.getTime()) / 1000)),
      observedFrom: first ? first.at.toISOString() : null,
      readingsBeforeClaim,
      expectedFirstAskAfterMinutes: this.reconcilePlan().backoffMinutes[0],
    };
    return {
      claimId: claim.id,
      toolName: claim.toolName,
      claimStatus: claim.status,
      claimedAt: claim.claimedAt.toISOString(),
      firstLookupAfterWriteSeconds,
      coverage,
      total: rows.length,
      items: rows.map((l) => ({ ...this.projectLookup(l), ...positionOf.get(l.id)! })),
    };
  }

  /** Whether the target has a status query at all — a tool property, never a query. / 目标有没有查询通道。 */
  private canAsk(toolName: string): boolean {
    return this.statusProbe?.canAsk(toolName) === true;
  }

  /**
   * Latest lookup, every lookup, and attempt count per claim key, in one round trip. `DESC` +
   * first-wins = newest per key; the same rows give the count and the history. The count includes
   * manual reconciles — the automatic budget is one number, and this is the number the sweep reads.
   *
   * R-13: the history is kept (not just the newest) because a qualification is derived from the asks
   * — in particular, **which** qualification stood at the instant the decision bound was crossed. That
   * instant is per row and lies inside the already-fetched set, so keeping the arrays costs no second
   * query.
   *
   * 每个键的最近一次查询、全部查询与次数，一次往返取回。`DESC` + 先到者胜 = 每键最新；同一批行顺带
   * 给出次数与历史。次数含人工对账 —— 自动预算只有一个数，而这就是清扫读的那个数。
   *
   * R-13：历史被保留下来（不只是最新一条），因为资格是从询问推出的 —— 尤其是「越限那一刻是哪一份资格
   * 在撑」。那个时刻逐行不同、且落在已经取回的这一批里，故保留数组不多发一次查询。
   */
  private async lookupStats(
    keys: string[],
  ): Promise<
    Map<string, { count: number; latest: TargetStatusLookupRow; readings: TargetStatusLookupRow[] }>
  > {
    const stats = new Map<
      string,
      { count: number; latest: TargetStatusLookupRow; readings: TargetStatusLookupRow[] }
    >();
    const unique = [...new Set(keys)];
    if (unique.length === 0) return stats;
    const rows = await this.lookupsRepo.find({
      where: { idempotencyKey: In(unique) },
      order: { at: 'DESC', id: 'DESC' },
    });
    for (const row of rows) {
      const entry = stats.get(row.idempotencyKey);
      if (entry) {
        entry.count++;
        entry.readings.push(row);
      } else {
        stats.set(row.idempotencyKey, { count: 1, latest: row, readings: [row] });
      }
    }
    return stats;
  }

  /** The automatic re-ask plan the sweep is using — read here from the same place, with the same defaults. */
  private reconcilePlan(): ClaimReconcilePlan {
    return claimReconcilePlan(
      this.configService?.get<number>('CLAIM_RECONCILE_MAX_ATTEMPTS'),
      this.configService?.get<string>('CLAIM_RECONCILE_BACKOFF_MINUTES'),
    );
  }

  /**
   * Field-by-field projection, so a column added to the entity later is **not** silently exposed on
   * this surface. `argsHash` is the argument fingerprint the reader asked for; arguments themselves
   * are absent because they were never stored.
   *
   * 逐字段投影，日后实体新增的列**不会**在这张面上被悄悄带出。`argsHash` 是读者要的参数指纹；
   * 参数本体缺席，因为它从未被保存过。
   */
  private project(
    c: AiWriteClaim,
    now: Date,
    thresholdMinutes: number,
    reconcilable: boolean,
    lookups:
      | { count: number; latest: TargetStatusLookupRow; readings: TargetStatusLookupRow[] }
      | undefined,
    owner: AiWriteClaimOwnership | undefined,
    release: AiAuditLog | undefined,
    plan: ClaimReconcilePlan,
    decisionBoundMinutes: number,
  ): InFlightClaimRow {
    const ageMinutes = Math.max(0, Math.floor((now.getTime() - c.claimedAt.getTime()) / 60_000));
    const lookupCount = lookups?.count ?? 0;
    const schedule = claimReconcileSchedule(c.claimedAt, lookups?.latest.at ?? null, lookupCount, plan, now);
    // A row that is not in the pending-decision queue is not on the automatic schedule yet, and a row
    // whose target cannot be asked has no schedule at all — `null`, not an invented time. "Stopped" is
    // about the budget only, so a converged or released row reads the same way it did.
    //
    // `autoReconcileDueAt` answers **when this row's schedule allows the next ask**, nothing more. A
    // row still due after a pass that spent its `CLAIM_RECONCILE_MAX_PER_PASS` budget keeps a due time
    // in the past — that means "due, not reached this hour", never "not due yet". Do not compute a
    // future time from the cap: which rows wait depends on the queue, and guessing would turn a
    // scheduling fact into a fake promise.
    // 不在待裁队列里的行还没进入自动计划；目标问不了的行根本没有计划 —— 给 `null`，不造一个时刻。
    // 「已停止」只说预算，故已收敛或已释放的行读法与之前一致。
    //
    // `autoReconcileDueAt` 只回答**这一行的计划何时允许下一次询问**。某趟因 `CLAIM_RECONCILE_MAX_PER_PASS`
    // 用尽而没轮到的行，其到期时刻仍停在过去 —— 那读作「已到期、这一趟没轮到」，绝不是「还没到期」。别根据
    // 上限反推一个未来时刻：谁在等取决于队列，猜出来的会是把排期事实换成一句假承诺。
    const eligible =
      c.status === WRITE_CLAIM_STATUS.CLAIMED &&
      c.decisionState === WRITE_CLAIM_DECISION_STATE.AWAITING_DECISION &&
      reconcilable;
    // R-5: two clocks read at this instant. The freshness input is the schedule's existing due
    // moment (the same value `autoReconcileDueAt` carries), so there is one ruler for "may we ask
    // again"; the decision clock is read from the window, never from the latest ask.
    //
    // R-5：在此刻读两只钟。新鲜度的输入就是计划既有的到期时刻（与 `autoReconcileDueAt` 同一个值），
    // 故「可以再问了吗」只有一把尺子；决策钟读自窗口，绝不读自最近一次询问。
    const clocks = claimClocks({
      pendingDecision: c.decisionState === WRITE_CLAIM_DECISION_STATE.AWAITING_DECISION,
      claimedAt: c.claimedAt,
      windowMinutes: thresholdMinutes,
      freshnessDueAt: eligible && !schedule.stopped ? schedule.nextDueAt : null,
      decisionBoundMinutes,
      now,
    });
    // R-13 / F-149: what backs this hold, derived from the asks already on record. The escalation
    // instant comes from the decision clock's own start (`decisionPendingSince`), so the module keeps
    // no second decision clock; `escalationAt` is supplied only once the bound has been crossed —
    // exactly when there is an escalation to explain.
    //
    // R-13 / F-149：支撑这份持有的是什么，从已记录在案的询问推出。升级时刻取自决策钟自己的起点
    //（`decisionPendingSince`），故模块不养第二只决策钟；`escalationAt` 只在越限后给出 —— 那正是有
    // 一次升级需要解释的时候。
    const escalationAt =
      clocks.decisionOverdue && clocks.decisionPendingSince
        ? new Date(clocks.decisionPendingSince.getTime() + decisionBoundMinutes * 60_000)
        : null;
    const qualification = deriveClaimQualification({
      claimedAt: c.claimedAt,
      plan,
      readings: (lookups?.readings ?? []).map((l) => ({
        id: l.id,
        at: l.at,
        conclusion: l.conclusion,
        reason: l.reason ?? null,
        basis: l.basis ?? null,
        lookedUpBy: l.lookedUpBy,
      })),
      escalationAt,
      now,
    });
    return {
      id: c.id,
      userId: c.userId,
      toolName: c.toolName,
      argsHash: c.argsHash,
      status: c.status,
      claimedAt: c.claimedAt.toISOString(),
      ageMinutes,
      stale: ageMinutes >= thresholdMinutes,
      attempts: c.attempts,
      agentId: c.agentId ?? null,
      conversationId: c.conversationId ?? null,
      runId: c.runId ?? null,
      authorizationRef: c.authorizationRef ?? null,
      // AW-15: the decision basis travels with the row. A missing reading is the word `unknown` —
      // the same reading the effects list gives — never a guessed role or policy, never backfilled.
      // AW-15：判定依据随行带出。缺读报 `unknown` —— 与副作用列表同一读数 —— 不猜角色、不猜策略、不回填。
      decidedRole: c.decidedRole ?? 'unknown',
      policyRevision: c.policyRevision ?? 'unknown',
      decisionState: c.decisionState ?? WRITE_CLAIM_DECISION_STATE.OPEN,
      // AW-17: two additive readings. `reconcilable` is the **capability** (a status query exists),
      // `lastLookup` is the **history** (latest attempt). `null` means nobody ever asked — it must
      // not be rendered as "executed", because a missing answer is not an answer.
      // AW-17：两个加性读数。`reconcilable` 是**能力**（有没有状态查询），`lastLookup` 是**历史**
      //（最近一次尝试）。`null` = 从没人问过 —— 不得渲染成「已执行」，因为没答案不是答案。
      reconcilable,
      lastLookup: lookups ? this.projectLookup(lookups.latest) : null,
      // F-79: how many times the target has been asked, and whether the automatic asking is over.
      // These are readings off the evidence rows — no new column, no migration — so "asked four times
      // and parked" is visible instead of living only in a log line.
      // F-79：目标被问过几次、自动询问是否已经结束。读数来自证据行 —— 不加列、不写迁移 —— 于是
      //「问满四次、已搁置」看得见，而不是只活在一行日志里。
      lookupCount,
      autoReconcileStopped: schedule.stopped,
      autoReconcileDueAt: eligible && !schedule.stopped ? (schedule.nextDueAt?.toISOString() ?? null) : null,
      // R-5: the two clocks, visible on the row. `readingStale` is the freshness badge and the
      // filter; `escalation` is where the row is being pushed. Neither can ever say "release" —
      // `ClaimEscalation` has no such value.
      // R-5：两只钟，在行上可见。`readingStale` 是新鲜度的徽标与筛选；`escalation` 说这行正被推向哪边。
      // 两者都不可能说「释放」—— `ClaimEscalation` 没有这个取值。
      readingStale: clocks.readingStale,
      readingStaleSince: clocks.readingStaleSince?.toISOString() ?? null,
      decisionPendingSince: clocks.decisionPendingSince?.toISOString() ?? null,
      decisionAgeMinutes: clocks.decisionAgeMinutes,
      decisionOverdue: clocks.decisionOverdue,
      escalation: clocks.escalation,
      // R-13: the latest recorded continuation (with who asked and on what basis), whether it still
      // stands, and — once the bound was crossed — which qualification supported that escalation.
      // R-13：最近一次记录在案的继续（谁问的、凭什么），它此刻是否仍成立，以及越限时是哪一份资格
      // 撑着那次升级。
      qualification,
      // R-14: the three lifecycles, stated separately instead of being read off one `status` word.
      // The relation is unresolved exactly while the execution's outcome is unknown; the restriction
      // is the occupied key; the participant is whoever the latest event names.
      // R-14：三条生命周期分开陈述，而不是从一个 `status` 词里读。关系在执行结局未知时仍未结；限制
      // 就是被占的键；参与者是最近一条事件点名的人。
      relation: {
        unresolved: c.status === WRITE_CLAIM_STATUS.CLAIMED,
        disposition: c.decisionState ?? WRITE_CLAIM_DECISION_STATE.OPEN,
      },
      restriction: {
        keyOccupied: c.status === WRITE_CLAIM_STATUS.CLAIMED,
        retryAllowed: c.status === WRITE_CLAIM_STATUS.RELEASED,
      },
      // R-15: the deciding reading's frozen statement, beside the runtime restriction — what the
      // evidence supports next to what the ledger permits. `retryAgreement` is the one place the two
      // are compared; absence of a frozen statement reads `not_recorded`, never a re-derived verdict.
      // R-15：决定所依据那条读数的冻结陈述，与运行时的限制并排 —— 证据支持什么，紧挨着账本允许什么。
      // `retryAgreement` 是两者唯一的比较处；没有冻结陈述时读 `not_recorded`，绝不重推一个判决。
      reading: this.projectReading(c, release),
      // Investigation and redo are two authorisations on the relation, not two endpoints read side by
      // side: a reader can see that the relation can be investigated while the same call still may not
      // run again. `redo` follows the restriction — ownership never moves it.
      // 调查与重做是关系上的两种授权，而不是并排的两个端点：读者看得到关系可被调查、而同一调用仍不能
      // 再跑。`redo` 只随限制走 —— 归属永远不会移动它。
      authorizations: {
        investigate: true,
        redo: c.status === WRITE_CLAIM_STATUS.RELEASED,
      },
      ownership: deriveClaimOwnershipView(owner),
    };
  }

  /**
   * R-14: the participant history of one claim — newest first — plus the current holder.
   *
   * Scoped like the lookup history: an absent row and an out-of-scope row are both `null` (the caller
   * answers 404), because a 403 would confirm that the hold exists.
   *
   * R-14：一份占位的参与者历史 —— 最近的在前 —— 外加当前持有者。
   *
   * 范围与查询历史相同：不存在的行与范围外的行都返回 `null`（调用方回 404），因为 403 会确认这份占位存在。
   */
  async ownershipFor(
    claimId: number,
    reader?: AuditReaderContext,
  ): Promise<ClaimOwnershipResult | null> {
    const scope = await resolveAuditReaderScope(reader, this.orgService);
    const qb = this.claimsRepo.createQueryBuilder('c').where('c.id = :id', { id: claimId });
    const scopeFragment = auditScopeSql(scope, 'c');
    if (scopeFragment) qb.andWhere(scopeFragment.sql, scopeFragment.params);
    const claim = await qb.getOne();
    if (!claim) return null;

    const events = await this.ownershipRepo.find({
      where: { claimId },
      order: { at: 'DESC', id: 'DESC' },
    });
    return {
      claimId: claim.id,
      toolName: claim.toolName,
      status: claim.status,
      decisionState: claim.decisionState ?? WRITE_CLAIM_DECISION_STATE.OPEN,
      ownership: deriveClaimOwnershipView(events[0]),
      authorizations: {
        investigate: true,
        redo: claim.status === WRITE_CLAIM_STATUS.RELEASED,
      },
      total: events.length,
      events: events.map((e) => this.projectOwnershipEvent(e)),
    };
  }

  /**
   * R-14: the newest event per claim in one round trip. `DESC` + first-wins is the same shape the
   * lookup stats use; a put-down is kept (it is what makes the reading "nobody holds it").
   *
   * R-14：一次往返取回每个占位的最新事件。`DESC` + 先到者胜与查询统计同形；放下事件也保留（正是它
   * 让读数成为「无人持有」）。
   */
  private async latestOwnership(
    claimIds: number[],
  ): Promise<Map<number, AiWriteClaimOwnership>> {
    const owners = new Map<number, AiWriteClaimOwnership>();
    const unique = [...new Set(claimIds)];
    if (unique.length === 0) return owners;
    const rows = await this.ownershipRepo.find({
      where: { claimId: In(unique) },
      order: { at: 'DESC', id: 'DESC' },
    });
    for (const row of rows) {
      if (!owners.has(row.claimId)) owners.set(row.claimId, row);
    }
    return owners;
  }

  /**
   * R-15: the newest release decision per claim, in one round trip. `DESC` + first-wins is the shape
   * the other page-level lookups use. Only rows that carry the off-chain evidence column qualify: a
   * refusal row is a release act's other ending, not a statement about a deciding reading.
   *
   * The edge is `write_claim_id`, written with every release row. Rows written before it existed have
   * no edge and therefore no statement — the read face says `not_recorded` rather than guessing by
   * tool name and time.
   *
   * R-15：每个占位最新的一条释放决定，一次往返取回。`DESC` + 先到者胜与其余整页取数同形。只有携带
   * 链外证据列的行才算 —— 拒绝行是同一次动作的另一个结局，不是关于决定读数的陈述。
   *
   * 边是 `write_claim_id`，每条释放行都写入。在它存在之前写下的行没有边，因而没有陈述 —— 读面报
   * `not_recorded`，绝不按工具名加时间猜。
   */
  private async latestReleaseRows(claimIds: number[]): Promise<Map<number, AiAuditLog>> {
    const releases = new Map<number, AiAuditLog>();
    const unique = [...new Set(claimIds)];
    if (unique.length === 0) return releases;
    const rows = await this.auditRepo.find({
      where: { writeClaimId: In(unique), action: 'claim_release' },
      order: { id: 'DESC' },
      select: { id: true, writeClaimId: true, releaseLookups: true, createdAt: true },
    });
    for (const row of rows) {
      if (row.writeClaimId == null || !row.releaseLookups) continue;
      if (!releases.has(row.writeClaimId)) releases.set(row.writeClaimId, row);
    }
    return releases;
  }

  /**
   * R-15: the frozen statement, read as data. Two independent statements travel:
   *
   * - **warrant** — what the deciding reading supports, per use;
   * - **applicability** — the target, attempt and purpose it holds under.
   *
   * `retryAgreement` compares the warrant's `retry` verdict with the runtime `retryAllowed`. They are
   * not supposed to disagree, so a disagreement is surfaced as `conflict` instead of being smoothed
   * over; no frozen statement reads `not_recorded` and is never compared.
   *
   * A release decision from an **earlier** attempt is not this attempt's statement: a re-claim resets
   * `claimedAt` and reuses the row, so only a decision written at or after that instant is attached.
   *
   * R-15：冻结陈述按数据读出。两份独立的陈述同行：
   *
   * - **warrant** —— 决定读数逐用途支持什么；
   * - **applicability** —— 它成立在哪个目标、哪次尝试与哪个目的之下。
   *
   * `retryAgreement` 把 warrant 的 `retry` 判决与运行时 `retryAllowed` 作比较。两者本不应不一致，
   * 故不一致以 `conflict` 明报，而不是抹平；没有冻结陈述时读 `not_recorded`，绝不参与比较。
   *
   * 来自**更早一次尝试**的释放决定不是本次的陈述：重占位会重置 `claimedAt` 并复用同一行，故只有
   * 在该时刻及之后写下的决定才挂得上。
   */
  private projectReading(
    claim: AiWriteClaim,
    release: AiAuditLog | undefined,
  ): ClaimReadingStatementView {
    const retryAllowed = claim.status === WRITE_CLAIM_STATUS.RELEASED;
    const parsed =
      release && release.createdAt.getTime() >= claim.claimedAt.getTime()
        ? parseReleaseReadings(release.releaseLookups)
        : null;
    const warrant = parsed?.warrant ?? null;
    if (!warrant) {
      return {
        state: 'not_recorded',
        warrant: null,
        applicability: null,
        resolvedAt: null,
        retryAgreement: 'not_recorded',
      };
    }
    return {
      state: 'recorded',
      warrant,
      applicability: parsed?.applicability ?? null,
      resolvedAt: parsed?.resolvedAt ?? null,
      retryAgreement: warrant.uses.retry.supported === retryAllowed ? 'agree' : 'conflict',
    };
  }

  private projectOwnershipEvent(e: AiWriteClaimOwnership): ClaimOwnershipEventView {
    return {
      id: e.id,
      kind: e.kind as ClaimOwnershipEventView['kind'],
      authority: (e.authority as ClaimOwnershipView['authority']) ?? null,
      actorUserId: e.actorUserId,
      actorUsername: e.actorUsername ?? null,
      note: e.note ?? null,
      at: e.at.toISOString(),
    };
  }

  /**
   * Field-by-field lookup projection: conclusion, cause, when, by whom, and the path actually asked.
   * R-1 adds the basis, mapped to `unknown` when the row has none (target silent, or predates the
   * column) — the read face never returns `null`, so consumers cannot mistake "not recorded" for a
   * fourth kind, and never backfill it into `current_state`.
   *
   * 逐字段的查询投影：结论、成因、时刻、发起人，以及真正请求过的路径。R-1 增加种类：行上没有时映成
   * `unknown`（目标没说，或该行早于本列）—— 读面不返回 `null`，消费者不会把「未记录」误当成第四种
   * 种类，也不会被回填成 `current_state`。
   */
  private projectLookup(l: TargetStatusLookupRow): TargetStatusLookupView {
    return {
      id: l.id,
      conclusion: l.conclusion,
      reason: l.reason ?? null,
      basis: l.basis ?? 'unknown',
      at: l.at.toISOString(),
      queryMethod: l.queryMethod,
      queryPath: l.queryPath,
      lookedUpBy: l.lookedUpBy,
      asUserId: l.asUserId,
      // R-26: the count the target disclosed about its retained history — `null` when it did not say,
      // or the row predates the column. Reported as-is: the read face never fills a number in.
      // R-26：目标就它保留的历史披露的条数 —— 它没说、或该行早于本列时为 `null`。原样报出：读面绝不
      // 替它补一个数。
      retainedCount: l.retainedCount ?? null,
    };
  }
}

export interface InFlightClaimQuery {
  /** Claim owner (`ai_write_claims.user_id`, a numeric string). */
  userId?: string;
  toolName?: string;
  /** Claimed at or after this instant. / 占位时刻不早于它。 */
  since?: Date;
  /** Claimed at or before this instant. / 占位时刻不晚于它。 */
  until?: Date;
  /** Only rows already past the stale threshold. / 只看已过陈旧阈值的行。 */
  staleOnly?: boolean;
  /**
   * Which governance disposition to read: the default in-flight view (`open` + `awaiting_decision`),
   * one state only, or `all` (history, including released holds). Omitted = in-flight.
   *
   * 读哪一种治理处置：默认在途视图（`open` + `awaiting_decision`）、只看某一态、或 `all`（含已释放
   * 占位的历史）。省略 = 在途。
   */
  decisionState?: 'in_flight' | 'open' | 'awaiting_decision' | 'closed_unknown' | 'all';
  limit?: number;
}

export interface InFlightClaimRow {
  id: number;
  userId: string;
  toolName: string;
  /** 16-hex argument digest — the argument identity, not the arguments. / 参数摘要，不是参数。 */
  argsHash: string;
  status: string;
  claimedAt: string;
  ageMinutes: number;
  stale: boolean;
  attempts: number;
  agentId: string | null;
  conversationId: string | null;
  runId: string | null;
  authorizationRef: string | null;
  /** AW-15: role at decision time; `unknown` when the row predates the column. / 判定时的角色；旧行报 unknown。 */
  decidedRole: string;
  /** AW-15: policy revision at decision time; `unknown` when not recorded. / 判定时的策略 revision；未记录报 unknown。 */
  policyRevision: string;
  /** AW-16 F-64: the governance disposition — see `WRITE_CLAIM_DECISION_STATE`. */
  decisionState: string;
  /**
   * AW-17: whether the target offers a status query at all (a `statusPath` is configured and the probe
   * is bound). It does **not** promise an answer — a misconfigured path still reports `unknown`.
   *
   * AW-17：目标有没有状态查询通道（配了 `statusPath` 且探针已绑定）。它**不**承诺一定有答案 ——
   * 配错的路径真去查仍报 `unknown`。
   */
  reconcilable: boolean;
  /** The latest attempt, or `null` when nobody ever asked. / 最近一次尝试；从没问过为 `null`。 */
  lastLookup: TargetStatusLookupView | null;
  /**
   * F-79: how many attempts are on record for this claim — every lookup row, manual and automatic.
   * `/lookups` returns the same rows, so this is a count of evidence, not a separate counter.
   *
   * F-79：这条占位记录在案的询问次数 —— 每一行查询证据，人工与自动都算。`/lookups` 返回的就是同一批行，
   * 故这是一个对证据行的计数，不是另立一个计数器。
   */
  lookupCount: number;
  /**
   * F-79: the automatic re-ask budget is used up — no further hourly query. A person can still ask
   * once by hand; this says only that the sweep has stopped.
   *
   * F-79：自动重问预算已用尽，整点清扫不再问。人仍可手工问一次；这里只说明清扫停了。
   */
  autoReconcileStopped: boolean;
  /**
   * F-79: when the next automatic ask becomes due, or `null` when there is none to wait for (not in
   * the pending-decision queue, target not askable, or budget used up). Never an invented time, and
   * never adjusted for the per-pass cap: a past value means "due — this pass may simply not have
   * reached it yet", not "not due".
   *
   * F-79：下一次自动询问的到期时刻；没有可等的（不在待裁队列、目标问不了、预算已用尽）时为 `null`。
   * 绝不造一个时刻，也不按每趟上限调整：给的是过去时刻，意思是「已到期 —— 只是这一趟可能还没轮到」，
   * 不是「还没到期」。
   */
  autoReconcileDueAt: string | null;
  /**
   * R-5: the latest reading is past the point where another ask became allowed. This is a
   * **permission to re-ask**, never a verdict and never a release. Distinct from `stale` above,
   * which is the claim's age.
   *
   * R-5：最新读数已越过「允许再问」的时刻。这是**再问的许可**，绝不是判决、更不是释放。与上面的
   * `stale`（占位年龄）是两回事。
   */
  readingStale: boolean;
  /**
   * R-5: when the reading went stale — the reconcile plan's due moment. `null` when no ask is due
   * (target not askable, budget used up, or the row is not in the queue).
   *
   * R-5：读数从何时起陈旧 —— 对账计划的到期时刻。没有可问的（目标问不了、预算用尽，或行不在队列）时为
   * `null`。
   */
  readingStaleSince: string | null;
  /**
   * R-5: when the decision came to be pending — the moment the in-flight window closed
   * (`claimedAt + threshold`). `null` for rows not in the pending-decision queue. This is the
   * **stable key**: a re-ask never moves it.
   *
   * R-5：决策从何时起待裁 —— 在途窗口关闭的那一刻（`claimedAt + threshold`）。不在待裁队列的行是
   * `null`。这是**稳定键**：重问永不移动它。
   */
  decisionPendingSince: string | null;
  /** R-5: whole minutes the decision has been pending; `null` when not pending. / 决策已悬的整分钟数。 */
  decisionAgeMinutes: number | null;
  /** R-5: the decision clock has passed `decisionBoundMinutes`. / 决策年龄已超过页上的决策上限。 */
  decisionOverdue: boolean;
  /**
   * R-5: where this row is being pushed — `reask` (a stale reading, ask the target again), `person`
   * (the decision is overdue), or `null` (neither clock has expired). There is **no** release value:
   * an unknown clock cannot conclude anything.
   *
   * R-5：这行正被推向哪边 —— `reask`（读数陈旧，再问目标）、`person`（决策超期），或 `null`
   *（两只钟都未到期）。**没有**释放取值：未知时钟得不出任何结论。
   */
  escalation: ClaimEscalation | null;
  /**
   * R-13: the hold's qualification, derived from the recorded asks — the latest continuation with
   * who asked and on what basis, whether it still stands (`fresh` / `freshUntil`), and, once the
   * decision bound was crossed, the qualification that stood at that instant (`escalation.restedOn`,
   * `null` when there was none). "Still open" is read from this, not from the row having not changed.
   *
   * R-13：这份持有的资格，从记录在案的询问推出 —— 最近一次继续（谁问的、凭什么）、它是否仍成立
   *（`fresh` / `freshUntil`），以及越过决策上限时那一刻撑着它的资格（`escalation.restedOn`，没有则
   *  `null`）。行的「仍在持有」读自这里，而不是读自「行还没变」。
   */
  qualification: ClaimQualification;
  /**
   * R-14: the **unresolved relation** — the write's outcome is still unknown. It survives the
   * operation being released; `disposition` is the governance disposition (`decisionState`), which
   * says how far the handling got, not whether the outcome is known.
   *
   * R-14：**未结关系** —— 这次写的结局仍未知。它会活过「操作已被释放」；`disposition` 是治理处置
   *（`decisionState`），说的是处理走到哪一步，而不是结局是否已知。
   */
  relation: { unresolved: boolean; disposition: string };
  /**
   * R-14: the **restriction** — the occupied key and whether the same call may run again. Separate
   * from the relation: a release closes the handling but leaves the key occupied, so `keyOccupied`
   * stays `true` while `retryAllowed` stays `false`.
   *
   * R-14：**限制** —— 被占的键，以及同一调用能否再跑。与关系分开：释放关闭了处理、却仍占着键，故
   * `keyOccupied` 仍是 `true`、`retryAllowed` 仍是 `false`。
   */
  restriction: { keyOccupied: boolean; retryAllowed: boolean };
  /**
   * R-15: the deciding reading's frozen statement, stated beside the restriction instead of being
   * enforced and left unstated. `warrant` is what the reading supports per use, `applicability` is
   * the target / attempt / purpose it holds under, and `resolvedAt` says when its destination was
   * resolved. All three are read from the decision's frozen `releaseLookups` copy — never re-derived
   * at read time, because a tool re-pointed since then would answer differently.
   *
   * `state` is the honest marker: `not_recorded` covers rows written before R-15, holds that were
   * never released, and releases whose decision had no deciding reading (the manual path). It is
   * not a blank to be filled — a reader must not read it as "supported".
   *
   * `retryAgreement` is the side-by-side comparison the warranty exists for: the warrant's `retry`
   * verdict against `restriction.retryAllowed`. `conflict` is surfaced, never smoothed over;
   * `not_recorded` means there was no frozen statement to compare.
   *
   * R-15：决定读数的冻结陈述，与限制并排陈述，而不是执行了却不说明。`warrant` 是读数逐用途支持
   * 什么，`applicability` 是它成立在哪个目标 / 尝试 / 目的之下，`resolvedAt` 说目的地何时解析。
   * 三者均读自决定冻结的 `releaseLookups` 拷贝 —— 绝不读时重推，因为此后被改指的工具会另答。
   *
   * `state` 是如实标记：`not_recorded` 覆盖 R-15 之前的行、从未释放过的占位，以及没有决定读数的
   * 释放（人工路径）。它不是待填的空白 —— 读者不得把它读成「支持」。
   *
   * `retryAgreement` 正是保证存在的并排比较：warrant 的 `retry` 判决对 `restriction.retryAllowed`。
   * `conflict` 明报，绝不抹平；`not_recorded` 表示没有冻结陈述可比。
   */
  reading: ClaimReadingStatementView;
  /**
   * R-14: the relation's two authorisations, stated as one pair. Investigation is possible while the
   * relation is on this list; a redo is governed by the restriction (only a `released` row opens it),
   * and ownership never grants one.
   *
   * R-14：关系上的两种授权，作为一对陈述。关系在这张清单上时调查可以进行；重做由限制决定（只有
   * `released` 行打开它），归属从不授予重做。
   */
  authorizations: { investigate: true; redo: boolean };
  /**
   * R-14: the **participant** — who is accountable now, or an explicit "nobody", derived from the
   * append-only event log (latest event wins). Vacant participation is not absent accountability:
   * a released hold still names its owner until they put it down.
   *
   * R-14：**参与者** —— 此刻谁负责，或明写「无人」，从只追加的事件日志推出（最新事件胜出）。参与者
   * 空缺不等于责任缺席：已释放的占位仍点名其持有者，直到对方放下。
   */
  ownership: ClaimOwnershipView;
}

/**
 * R-15: the deciding reading's frozen statement as read back, with the one comparison that matters
 * beside the runtime permission.
 *
 * `state` is not a style choice: R-15 is the first round that froze `warrant` / `applicability` /
 * `resolvedAt`, so earlier rows, never-released holds and manual releases genuinely carry no
 * statement. The read face says so in a field instead of letting a consumer mistake silence for
 * support.
 *
 * R-15：决定读数的冻结陈述读形，旁边是那条真正要紧的比较。
 *
 * `state` 不是措辞选择：R-15 是首次冻结 `warrant` / `applicability` / `resolvedAt` 的一轮，故更早的
 * 行、从未释放的占位与人工释放确实没有陈述。读面用字段说出来，而不是让消费方把沉默读成支持。
 */
export interface ClaimReadingStatementView {
  /**
   * `recorded` when the frozen copy carried a warrant; `not_recorded` for pre-R-15 rows, holds that
   * were never released, and releases decided without a reading.
   *
   * 冻结拷贝带 warrant 时为 `recorded`；R-15 之前的行、从未释放的占位、以及没有读数就做出的释放为
   * `not_recorded`。
   */
  state: 'recorded' | 'not_recorded';
  /** What the deciding reading supports, per use; `null` when not recorded. / 决定读数逐用途支持什么；未记录为 null。 */
  warrant: ReadingWarrant | null;
  /** The target / attempt / purpose the reading holds under; `null` when not recorded. / 读数成立的目标 / 尝试 / 目的；未记录为 null。 */
  applicability: ReadingApplicability | null;
  /** When the frozen destination was resolved (ISO 8601); `null` when not recorded. / 冻结目的地解析时刻；未记录为 null。 */
  resolvedAt: string | null;
  /**
   * The frozen `retry` verdict against `restriction.retryAllowed`. `conflict` means the two
   * disagree — a fact about the record, not a verdict this surface gets to resolve.
   *
   * 冻结的 `retry` 判决对 `restriction.retryAllowed`。`conflict` 表示两者不一致 —— 这是关于记录的
   * 事实，不是本面有权裁决的事。
   */
  retryAgreement: 'agree' | 'conflict' | 'not_recorded';
}

/** One recorded attempt to ask the target whether a write happened (AW-17). / 一次目标状态查询的读数。 */
export interface TargetStatusLookupView {
  id: number;
  conclusion: TargetStatusConclusion;
  /** Why it is `unknown`; `null` for a real answer. / 为 `unknown` 的成因；真答案为 `null`。 */
  reason: string | null;
  /**
   * R-1: what the answer is based on. `current_state` and `receipt` are what the target declared;
   * `unknown` means it did not say, or the row predates the column. Never `null` on the read face.
   * Distinct from `ClaimLookupCoverage.basis`, which says which stretch a **coverage statement** is
   * about (`until-first-lookup` / `no-lookups-yet`) — two vocabularies, two objects, never interchangeable.
   *
   * R-1：答案基于什么。`current_state` 与 `receipt` 是目标声明的种类；`unknown` 表示它没说，或该行
   * 早于本列。读面从不为 `null`。与 `ClaimLookupCoverage.basis` 不同：后者说的是**覆盖声明**针对哪一段
   * （`until-first-lookup` / `no-lookups-yet`）—— 两套词表、两个对象，不可互换。
   */
  basis: TargetStatusLookupBasisView;
  /** ISO 8601. / ISO 8601。 */
  at: string;
  queryMethod: string;
  queryPath: string;
  lookedUpBy: string;
  asUserId: string;
  /**
   * R-26: how many records the target said its retained history holds, or `null` when it did not say
   * (or the row predates the column). A stated count is a fact; it is reported as recorded and is
   * never elevated into a verdict — a drop between two readings may be retention trimming or
   * deletion, and this field alone cannot tell them apart.
   *
   * R-26：目标说它保留的历史里有多少条记录；它没说（或该行早于本列）时为 `null`。报出的条数是事实，
   * 原样带出，绝不升格成判决 —— 两次读数之间的下降可能是保留期裁剪，也可能是删除，单凭本字段分不出。
   */
  retainedCount: number | null;
}

/**
 * F-85: one reading as it sits in a **sequence**. The base view answers "what did the target say"; this
 * adds "where in time it sat" and "how long we were blind before it" — the two things that turn a set of
 * rows into a pair a reviewer can read.
 *
 * F-85：一条读数在**序列**里的位置。基础视图回答「目标说了什么」，这一层加上「它在时间上的位置」与
 * 「在它之前我们盲了多久」—— 把一组行变成审阅者读得懂的一对，靠的正是这两样。
 */
export interface TargetStatusLookupPositionedView extends TargetStatusLookupView {
  /** Position in chronological order — 1 is the first ask. / 按时间排的序位 —— 1 是第一次询问。 */
  seq: number;
  /**
   * Seconds since the previous ask; `null` for the first one. Reads as "how long we were blind between
   * the two", not as coverage — nothing between the samples was observed.
   *
   * 距上一次询问的秒数；第一次为 `null`。读法是「两次之间盲了多久」，不是「覆盖了多久」——
   * 两次采样之间什么都没观察到。
   */
  intervalSeconds: number | null;
  /**
   * R-26: «this reading holds N fewer records than the one before it», computed only when **both**
   * readings carry a count and the newer one is smaller; `null` otherwise (first row, a gap on either
   * side, or growth — which is visible by reading the two counts). The wording is deliberately
   * «fewer», never «deleted»: retention trimming produces the same number. It is a reading for a
   * person and never an input to a release or settle decision.
   *
   * R-26：「这次读数比上一次少 N 条」，只在**两行**都带条数、且新的更少时计算；否则为 `null`（首行、
   * 任一侧缺值、或条数增长 —— 增长读两行条数即可）。措辞有意是「少了」，绝不是「删了」：保留期裁剪
   * 会得出同一个数。它是给人看的读数，绝不作为释放或落定决定的输入。
   */
  fewerThanPrevious: number | null;
}

/**
 * R-2 / F-86 / F-88: **what this evidence covers, and what it does not** — computed at read time.
 *
 * Lookups are point samples. Nothing is observed between them, and nothing at all is observed before
 * the first one; without this statement the gap before the first ask reads as coverage. The window is
 * read off the recorded rows (not a schedule literal); only the *expectation* comes from the plan the
 * sweep uses.
 *
 * R-2 / F-86 / F-88：**这份证据覆盖了什么、没覆盖什么** —— 读取时现算。
 *
 * 查询是时间点采样。两次之间什么都没观察到，第一次之前更是什么都没有；少了这句话，首问之前的那段
 * 会被读成覆盖。窗口读自记录在案的行（不是计划里的字面量）；只有**预期**来自清扫所用的那份计划。
 */
export interface ClaimLookupCoverage {
  /**
   * Which stretch the statement is about. `until-first-lookup`: from `claimedAt` to the first reading.
   * `no-lookups-yet`: nothing has been observed; from `claimedAt` to this response.
   *
   * 这句话说的是哪一段。`until-first-lookup`：占位到第一条读数；`no-lookups-yet`：尚无观测，
   * 从占位到本次响应。
   */
  basis: 'until-first-lookup' | 'no-lookups-yet';
  /**
   * Seconds in that stretch with no observation at all. Never `null`: an empty history is still a
   * duration, not a blank.
   *
   * 该段内完全没有观测的秒数。永不为 `null`：空历史也是一段时长，不是空白。
   */
  unobservedSeconds: number;
  /** Start of the observed record; `null` when nothing was observed. / 观测记录的起点；尚无观测时为 `null`。 */
  observedFrom: string | null;
  /**
   * How many readings on the evidence trail predate this claim's `claimedAt`. A retry of the same
   * key re-claims the row and resets the clock, so those readings answer about the **previous**
   * attempt: they stay in `items` as evidence, but they are not this attempt's first sample and say
   * nothing about it. `0` means the trail begins with this attempt.
   *
   * 证据链上有多少条读数早于本次占位的 `claimedAt`。同一键重试会重占位并重置时钟，故这些读数回答的是
   * **上一次**尝试：它们作为证据留在 `items` 里，但不是本次的首个采样，也不说明本次的任何情况。
   * `0` 表示证据链从本次尝试开始。
   */
  readingsBeforeClaim: number;
  /**
   * The plan's first wait, in minutes (`CLAIM_RECONCILE_BACKOFF_MINUTES[0]`, default 60) — what the
   * schedule expects between the write and the first automatic ask, not a figure written here.
   *
   * 计划里的第一档等待（分钟，`CLAIM_RECONCILE_BACKOFF_MINUTES[0]`，默认 60）—— 计划预期写入到首次
   * 自动询问之间的间隔，不是写在这里的数字。
   */
  expectedFirstAskAfterMinutes: number;
}

/** AW-17: one claim's lookup history, newest first. / 一条占位的查询历史，最近的在前。 */
export interface ClaimLookupsResult {
  claimId: number;
  toolName: string;
  /** The claim's status at read time — so a converged row is not read as still in flight. / 读取时的占位状态。 */
  claimStatus: string;
  /**
   * F-85 / F-86: when the write was claimed. Without it the gap between "the write" and "the first ask"
   * is invisible, and a first ask an hour later looks like an hour of coverage.
   *
   * F-85 / F-86：这次写是什么时候占位的。没有它，「写」到「第一次问」之间那段就看不见 ——
   * 而第一次问若在一小时后，看起来就像覆盖了一小时。
   */
  claimedAt: string;
  /** F-85 / F-86: seconds from `claimedAt` to the first ask **of this attempt**; `null` when this attempt was never asked about. / 从占位到**本次尝试**首问的秒数；本次一次都没问过为 `null`。 */
  firstLookupAfterWriteSeconds: number | null;
  /** R-2: what the readings do and do not cover, computed when this response is built. / R-2：这些读数覆盖与未覆盖的范围，构造响应时现算。 */
  coverage: ClaimLookupCoverage;
  items: TargetStatusLookupPositionedView[];
  total: number;
}

export interface InFlightClaimsResult {
  items: InFlightClaimRow[];
  /** Matching rows before `limit`. / 应用 `limit` 前的匹配行数。 */
  total: number;
  limit: number;
  /** The threshold `stale` was judged by (minutes). / 判 `stale` 用的阈值（分钟）。 */
  thresholdMinutes: number;
  /**
   * R-5: the bound `decisionOverdue` was judged by (minutes, `CLAIM_DECISION_BOUND_MINUTES`). Stated
   * once per page because it is a deployment property, not a row's.
   *
   * R-5：判 `decisionOverdue` 用的决策上限（分钟，`CLAIM_DECISION_BOUND_MINUTES`）。每页只说一次，
   * 因为它是部署的属性，不是某一行的。
   */
  decisionBoundMinutes: number;
  /**
   * F-79: the automatic re-ask cap in force (`CLAIM_RECONCILE_MAX_ATTEMPTS`, capped by the length of
   * the backoff table). Stated once per page because it is a property of the deployment, not a row.
   *
   * F-79：生效的自动重问上限（`CLAIM_RECONCILE_MAX_ATTEMPTS`，并受间隔表长度所限）。每页只说一次，
   * 因为它是部署的属性，不是某一行的。
   */
  autoReconcileMaxAttempts: number;
  /** Which row scope was applied — so a short list explains itself. / 实际施加的行范围，短列表因此有解释。 */
  scope: 'all' | 'org' | 'own';
}

/** R-14: one participant transition, as read back. / 一条参与者转移的读形。 */
export interface ClaimOwnershipEventView {
  id: number;
  kind: 'take-up' | 'put-down';
  /** What the event granted; `null` on a put-down. / 该事件授予什么；放下事件为 `null`。 */
  authority: ClaimOwnershipView['authority'];
  actorUserId: string;
  actorUsername: string | null;
  note: string | null;
  /** ISO 8601. / ISO 8601。 */
  at: string;
}

/**
 * R-14: one claim's participant history plus the current holder. The history is kept because "who
 * stepped out, and who took it up again" is the point — a single owner field would lose both.
 *
 * R-14：一份占位的参与者历史与当前持有者。历史被保留，因为「谁退出了、谁又接了过去」正是重点 ——
 * 单个归属字段会把两者都丢掉。
 */
export interface ClaimOwnershipResult {
  claimId: number;
  toolName: string;
  status: string;
  decisionState: string;
  ownership: ClaimOwnershipView;
  authorizations: { investigate: true; redo: boolean };
  /** Newest first. / 最近的在前。 */
  events: ClaimOwnershipEventView[];
  total: number;
}
