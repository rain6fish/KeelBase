// SPDX-License-Identifier: Apache-2.0

import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import {
  AiWriteClaim,
  WRITE_CLAIM_DECISION_STATE,
  WRITE_CLAIM_STATUS,
} from '../entities/ai-write-claim.entity';
import { staleThresholdMinutes } from '../../governance-core/revoke-staleness';
import { TargetStatusLookupRow } from '../entities/target-status-lookup.entity';
import {
  AiWriteClaimOwnership,
  WRITE_CLAIM_OWNERSHIP_KIND,
} from '../entities/ai-write-claim-ownership.entity';
import type { TargetStatusBasis } from '../../governance-core/target-status';
import type { ResolvedDedupDeclaration } from '../../governance-core/tool-dedup';
import type {
  ApplicabilityMismatch,
  ReadingWarrantStatement,
} from '../../governance-core/reading-warrant';
import {
  eventAReleaseReliedOn,
  TARGET_EVENT,
} from '../../governance-core/target-event-provenance';
import { AuditService } from './audit.service';
import { UNKNOWN_ROLE } from '../audit-role';
import { TARGET_STATUS_PROBE } from './tool-effects.types';
import type { TargetStatusProbe } from './tool-effects.types';

/**
 * AW-16 F-63/F-64: the write side of the governance workflow around a stuck hold.
 *
 * The read side (`WriteClaimQueryService`) states what the table says and never changes it. This
 * service is the only place that moves `decision_state`, and it moves it in exactly two ways:
 *
 * 1. **Expiry** (`sweepOverdue`) — the in-flight window ended. The row enters the pending-decision
 *    queue. `status` is untouched, so the row is still `claimed` and the truth is still unknown. No
 *    audit row: an automatic age transition is not a decision, and writing one hourly would say more
 *    than happened. This is also why expiry can never be read as a release: `released` means
 *    "confirmed not stored", and nothing here has that evidence.
 *
 * 2. **Release** (`release`) — a human closes the handling. The row becomes `closed_unknown`,
 *    `status` stays `claimed`, and the claim's key stays occupied. That is what "release is not
 *    permission to silently retry" means at the arbitration point: `claimWrite` sees `claimed` and
 *    refuses. Evidence (a written note, optionally an external reference) is required, and the act
 *    itself is one chained AI-audit row — no parallel ledger.
 *
 * Both paths are **conditional updates**: a concurrent settle, reconcile or release wins and this
 * service reports the current state instead of overwriting a real result.
 *
 * Beside those two state moves sit recorders: `recordTargetRelease` writes the `claim_release` row
 * for a release the **target's answer** caused (the ledger was already moved by
 * `WriteClaimStore.reconcileClaim`). It changes no state. It exists because the hold row does not keep
 * this decision: a later re-claim reuses that row and clears its release columns, so the chained row is
 * the only place the decision survives. Since `audit-payload` v5 the other ending has its own action:
 * `recordSettleDecision` / `recordSettleRefusal` write `claim_settle` rows, so a settle is never
 * exported as a release.
 *
 * R-4: a release is bound to the **view** the reviewer acted on — the governance disposition and the
 * newest reading the screen showed. If the ledger has moved since, the release is refused with
 * `stale_view` **and the refusal is itself a row**, so the screen and the ledger cannot disagree
 * silently. Where that row lives, and why: the **same chain and the same `claim_release` action** as
 * the release it refused — one act, the opposite ending. Another chain would put one act's two endings
 * on two ledgers; a new action would change the contract's closed enum. `outcome` stays absent (the
 * frozen vocabulary defines no word for this action), so the ending is stated in `detail`, which opens
 * with `release refused (stale_view)`. Filtering by ending from the audit row alone is therefore not
 * offered — a deferred structured change under the same rule the release kinds follow (structure only
 * once a consumer must act on the audit row alone).
 *
 * AW-16 F-63/F-64：滞留占位治理流程的**写侧**。
 *
 * 读侧（`WriteClaimQueryService`）只陈述表里写着什么、从不改它。本服务是唯一移动 `decision_state`
 * 的地方，且只以两种方式移动：
 *
 * 1. **到期**（`sweepOverdue`）—— 在途窗口结束，行进入待裁队列。`status` 一字不动，故行仍是
 *    `claimed`、真相仍未知。**不写审计行**：按年龄自动转换不是一次决定，每小时写一条会说得比发生的多。
 *    这也是到期永远不能被读成释放的原因：`released` 意为「确认未落库」，而这里没有任何这种证据。
 *
 * 2. **释放**（`release`）—— 人关闭处理。行转为 `closed_unknown`，`status` 仍是 `claimed`，占位的键
 *    仍被占住。这就是「释放不等于允许静默重试」在仲裁点的含义：`claimWrite` 看到 `claimed` 就拒绝。
 *    释放须附证据（书面说明，可选外部引用），动作本身写**一条**带链的 AI 审计行 —— 不新造平行账本。
 *
 * 两条路径都是**条件更新**：并发的落定 / 对账 / 释放占先时，本服务如实报当前状态，而不覆盖真实结果。
 *
 * 与那两次状态搬迁并列的还有几个记录器：`recordTargetRelease` 为**目标回答**引起的释放写 `claim_release`
 * 行（账已由 `WriteClaimStore.reconcileClaim` 移过）。它不改任何状态。它存在的理由是占位行留不住这份决定：
 * 后续重占位会复用那一行并清掉它的释放列，故带链的这一行是决定唯一留得住的地方。自 `audit-payload` v5
 * 起，相反的结局有了自己的动作：`recordSettleDecision` / `recordSettleRefusal` 写 `claim_settle` 行，
 * 于是落定永远不会被导出成一次释放。
 *
 * R-4：释放绑定在审阅者当时看到的**视图**上 —— 治理处置与屏幕显示的最近一次读数。若账本此后已变动，
 * 释放以 `stale_view` 拒绝，**且拒绝本身就是一行**，于是屏幕与账本不会静默地各说各话。这一行落在哪里、
 * 为什么：与它拒绝的那次释放**同一条链、同一个 `claim_release` 动作** —— 一次动作、相反的结局。换一条链
 * 会把一次动作的两个结局分到两本账上；新增动作则要改契约的闭合枚举。`outcome` 保持不写（冻结词表没有为
 * 这个动作定义任何词），故结局写在 `detail` 里，开头就是 `release refused (stale_view)`。因此「只读审计行
 * 就按结局筛选」这件事没有提供 —— 那是推迟到有消费者时的结构化改动，与释放种类遵循同一条规则。
 */
@Injectable()
export class WriteClaimDecisionService {
  /**
   * F-85b: how many of the most recent readings the release row carries. Three because the question a
   * reviewer asks of a released hold is "did we ask, and what did it say" — the latest few answer it
   * without turning one audit row into a copy of the whole history (`/lookups` still serves that).
   *
   * F-85b：释放行里带最近几次读数，取三。审阅者对一条已释放占位要问的是「问过没有、它怎么答的」——
   * 最近几次足以回答，又不至于把一条审计行变成整份历史的副本（整份历史仍由 `/lookups` 提供）。
   */
  private static readonly RELEASE_DETAIL_LOOKUPS = 3;

  constructor(
    @InjectRepository(AiWriteClaim) private readonly claimsRepo: Repository<AiWriteClaim>,
    /**
     * AW-17 / F-85b: the lookup evidence trail. **Not optional**, for the same reason the read side
     * made it required: an absent store would make every release row say "never queried", which is a
     * claim about the record rather than about the wiring. A missing repository is a wiring bug.
     *
     * AW-17 / F-85b：查询证据历史。**不是可选的**，理由与读侧相同：仓储缺席会让每条释放行都说
     * 「未查询」—— 那是关于记录的一句话，而不是关于接线的。缺仓储是接线缺陷。
     */
    @InjectRepository(TargetStatusLookupRow)
    private readonly lookupsRepo: Repository<TargetStatusLookupRow>,
    private readonly auditService: AuditService,
    // Optional like every other threshold reader: a hand-built assembly falls back to the Joi default.
    // 与其他阈值读取处一样是可选的：手工装配的场合回落到 Joi 默认值。
    @Optional() private readonly configService?: ConfigService,
    /**
     * R-6: "can this tool be asked at all?" — the same question the in-flight read surface answers as
     * `reconcilable`. Optional for the same reason it is there: the governance process has no outbound
     * targets, so "cannot ask" is its true reading. A hand-built assembly that leaves it out records
     * the count and leaves askability `null`; it never invents either answer.
     *
     * R-6：「这个工具到底能不能问」—— 与在途读面 `reconcilable` 回答的是同一个问题。可选的理由同读面：
     * 治理进程没有出站目标，那里「问不了」就是真实读数。手工装配若不带它，则照记次数、把可问性留作
     * `null`，绝不臆断任一答案。
     */
    @Optional()
    @Inject(TARGET_STATUS_PROBE)
    private readonly statusProbe?: TargetStatusProbe,
    /**
     * R-14: the participant log, read so a release row states **who is accountable** — or says
     * plainly that nobody is. Optional like the other hand-built-assembly dependencies: when absent,
     * the clause is omitted rather than invented. Production wires it; a test that omits it simply
     * does not exercise the clause.
     *
     * R-14：参与者日志。读它是为了让释放行写明**谁负责** —— 或明说无人负责。与其它手工装配的依赖
     * 一样可选：缺席时略去这句，而不是编一句。生产接线总是给它；略去它的测试只是不覆盖这句。
     */
    @Optional()
    @InjectRepository(AiWriteClaimOwnership)
    private readonly ownershipRepo?: Repository<AiWriteClaimOwnership>,
  ) {}

  /**
   * F-64: move every `claimed` + `open` row whose window has ended into the pending-decision queue.
   *
   * `claimed_at < cut` uses the same threshold as `stale` / `listStaleClaims` — one ruler for the
   * whole screen. A row already in the queue, already closed, or no longer `claimed` is left alone.
   *
   * F-64：把每一行「仍 claimed + open 且窗口已结束」的占位移入待裁队列。
   *
   * `claimed_at < cut` 与 `stale` / `listStaleClaims` 用同一阈值 —— 整块屏只用一把尺子。已在队列、
   * 已关闭、或不再是 `claimed` 的行不动。
   */
  async sweepOverdue(
    thresholdMinutesOverride?: number,
  ): Promise<{ moved: number; thresholdMinutes: number }> {
    const thresholdMinutes =
      thresholdMinutesOverride ??
      staleThresholdMinutes(this.configService?.get<number>('REVOKE_STALE_MINUTES'));
    const cut = new Date(Date.now() - thresholdMinutes * 60_000);
    const res = await this.claimsRepo
      .createQueryBuilder()
      .update(AiWriteClaim)
      .set({ decisionState: WRITE_CLAIM_DECISION_STATE.AWAITING_DECISION })
      .where('status = :status', { status: WRITE_CLAIM_STATUS.CLAIMED })
      .andWhere('decision_state = :open', { open: WRITE_CLAIM_DECISION_STATE.OPEN })
      .andWhere('claimed_at < :cut', { cut })
      .execute();
    return { moved: res.affected ?? 0, thresholdMinutes };
  }

  /**
   * F-63: release a stuck hold, with evidence, and record the act once.
   *
   * Refusals are reported by kind rather than as one `false`, because they mean different things to
   * the person working the queue: `not_found` (no such row), `not_claimable` (already settled or
   * released by the execution path), `not_stale` (still inside its window — nothing to release yet),
   * `already_closed` (a previous release already closed it; no second release row is written), and
   * `stale_view` (R-4: the ledger moved after the reviewer's screen was read — the **refusal itself**
   * is recorded as a row).
   *
   * F-63：释放滞留占位，附证据，并把这次动作记录一次。
   *
   * 拒绝按种类报出，而不是一个 `false` —— 对处理队列的人而言它们含义不同：`not_found`（没有这一行）、
   * `not_claimable`（执行路径已落定或已释放）、`not_stale`（仍在窗口内，还谈不上释放）、
   * `already_closed`（此前已释放；不再写第二条释放行），以及 `stale_view`（R-4：审阅者的屏幕读完之后
   * 账本变动了 —— **拒绝本身**也会记成一行）。
   */
  async release(
    claimId: number,
    actor: { userId: string; username?: string },
    input: ReleaseClaimInput,
  ): Promise<ReleaseClaimResult> {
    const claim = await this.claimsRepo.findOne({ where: { id: claimId } });
    if (!claim) {
      return { outcome: 'not_found', claimId, toolName: null, status: null, decisionState: null, auditRowId: null };
    }

    // F-85b: what was asked of the target, and what it answered, belongs on the decision row itself.
    // Read **before** anything is written: if this read fails, the path leaves nothing half-done —
    // the claim keeps its state and no audit row is missing. Read after the write it would, and the
    // ledger would claim a decision whose record does not exist. R-4 also takes the newest reading's
    // id from here: the view the reviewer froze names that reading, so it is the comparison key.
    //
    // F-85b：问过目标什么、它怎么答的，要落在决定行本身。在任何写入**之前**读取：读失败时这条路径
    // 什么都没留下 —— 占位保持原状、也没有「缺了记录的决定」。放到写入之后，就会留下一条有决定、无记录的账。
    // R-4 也从这里取最近一次读数的 id：审阅者冻结的视图点名了那条读数，故它就是比对键。
    const evidence = await this._releaseEvidence(claim);

    // R-4: the release must still match the view the reviewer acted on. Checked first — once the view
    // no longer describes the row, every later answer would be about a row nobody looked at.
    // R-4：释放必须仍与审阅者当时看到的视图一致。先查这一条 —— 视图一旦不再描述这一行，后面任何答案
    // 说的都是没人看过的那一行。
    const moved = this._movedSinceView(input.view, claim, evidence.latestLookupId);
    if (moved) {
      const auditRowId = await this._writeReleaseRow(
        claim,
        actor,
        this._refusalDetail(claim, input, evidence, moved),
        null,
      );
      return this.refusal('stale_view', claim, auditRowId);
    }

    const thresholdMinutes = staleThresholdMinutes(
      this.configService?.get<number>('REVOKE_STALE_MINUTES'),
    );
    const cutoff = Date.now() - thresholdMinutes * 60_000;

    if (claim.status !== WRITE_CLAIM_STATUS.CLAIMED) {
      return this.refusal('not_claimable', claim);
    }
    if (claim.decisionState === WRITE_CLAIM_DECISION_STATE.CLOSED_UNKNOWN) {
      return this.refusal('already_closed', claim);
    }
    if (claim.claimedAt.getTime() > cutoff) {
      return this.refusal('not_stale', claim);
    }

    // Conditional on the status **and on the disposition the reviewer saw**: a concurrent settle,
    // reconcile or sweep wins this write, and we report what actually happened rather than stamping
    // over it. R-4 narrowed this condition — accepting both `open` and `awaiting_decision` is what let
    // a sweep move the row underneath the screen without the release noticing.
    // 同时以状态与**审阅者看到的处置**为条件：并发的落定 / 对账 / 清扫赢下这次写，我们如实报出实际发生
    // 的事，而不是盖掉它。R-4 收窄了这个条件 —— 原来同时接受 `open` 与 `awaiting_decision`，正是清扫把行
    // 在屏幕下面移走、释放却毫无察觉的原因。
    const res = await this.claimsRepo.update(
      {
        id: claim.id,
        status: WRITE_CLAIM_STATUS.CLAIMED,
        decisionState: input.view.decisionState,
      },
      {
        decisionState: WRITE_CLAIM_DECISION_STATE.CLOSED_UNKNOWN,
        releaseReason: 'manual_release_unknown',
      },
    );
    if ((res.affected ?? 0) === 0) {
      const after = await this.claimsRepo.findOne({ where: { id: claim.id } });
      if (!after) return this.refusal('not_found', claim);
      if (after.decisionState !== input.view.decisionState) {
        // The row moved between the check above and this write. Same meaning as a stale view, so it
        // gets the same answer and the same row — with the readings read **again**, because the
        // earlier read predates the move and the row must state what the ledger holds now.
        // 行在上面的检查与这次写之间动了。含义与陈旧视图相同，故同一个答案、同一行记录 —— 读数**重新**
        // 读一次，因为先前那次读早于这次移动，行里必须写账本现在的事实。
        const now = await this._releaseEvidence(after);
        const auditRowId = await this._writeReleaseRow(
          after,
          actor,
          this._refusalDetail(after, input, now, 'decisionState'),
          null,
        );
        return this.refusal('stale_view', after, auditRowId);
      }
      return this.refusal(
        after.decisionState === WRITE_CLAIM_DECISION_STATE.CLOSED_UNKNOWN
          ? 'already_closed'
          : 'not_claimable',
        after,
      );
    }

    // The act itself is the record. Awaited, and a failure is reported rather than swallowed: the
    // state change already happened, and pretending it was silent would be the worse lie.
    // 动作本身即记录。await 且不吞失败：状态已经改了，假装它没发生过是更糟的谎言。
    const auditRowId = await this._writeReleaseRow(
      claim,
      actor,
      this._detail(claim, input, evidence),
      evidence,
    );

    return {
      outcome: 'released_unknown',
      claimId: claim.id,
      toolName: claim.toolName,
      status: WRITE_CLAIM_STATUS.CLAIMED,
      decisionState: WRITE_CLAIM_DECISION_STATE.CLOSED_UNKNOWN,
      auditRowId,
    };
  }

  /**
   * R-3: record the release a **target's answer** caused. The ledger was already moved
   * (`reconcileClaim` → `released`); this writes the same `claim_release` row a manual release
   * writes, through the same builder, with a `detail` that says who initiated it, what the target
   * answered, and that the hold is released and re-claimable while the effect stays unknown.
   *
   * Why a row at all: a re-claim reuses the hold row and clears `status` / `releaseReason` /
   * `claimedAt`, so without a chained row the decision would vanish with the hold. The row is written
   * **after** the conditional update succeeded — writing it first could record a release that lost a
   * race, and a failure here is loud for the same reason as the manual path.
   *
   * The row's `userId` is the initiator: `system:sweep` for the automatic pass, the administrator's id
   * for a manual reconcile. Whose identity the write itself carried is the original writer, named in
   * the `detail` — the two facts are separate everywhere else in this feature and stay separate here.
   * A person's username is snapshotted beside the id when the caller has one, so the export's
   * Initiated-by cell names them instead of saying «not recorded»; the automatic pass has none, and
   * that cell reads «Automated» from the id's `system:` namespace.
   *
   * R-3：记录一次由**目标回答**引起的释放。账已经移过（`reconcileClaim` → `released`）；这里用与人工
   * 释放**同一个构造器**写同一种 `claim_release` 行，`detail` 写明谁发起、目标答了什么、占位已释放且
   * 可重占位、效果仍未知。
   *
   * 为什么非要一行：重占位会复用占位行并清掉 `status` / `releaseReason` / `claimedAt`，没有带链的行，
   * 这份决定就随占位一起消失。这一行写在条件更新**成功之后** —— 先写可能记下一次输掉竞争的释放；这里
   * 失败要大声，理由与人工路径相同。
   *
   * 行的 `userId` 是发起方：自动清扫记 `system:sweep`，人工对账记管理员 id。这次写本身携带的是原写入者的
   * 身份，名字写在 `detail` 里 —— 本特性别处也把这两件事分开，这里同样分开。调用方手上有发起人的用户名时，
   * 就与 id 并列快照下来，导出里的「发起人」格便能点名而不是说「未记录」；自动清扫没有名字，那一格从
   * id 的 `system:` 命名空间读出「自动」。
   */
  async recordTargetRelease(
    claim: ReleaseClaimRef,
    trigger: TargetReleaseTrigger,
    /**
     * R-6b residual: did **this** ask's lookup row land? Only the writer knows; a zero count alone
     * cannot tell, because older readings outlive the row that went missing.
     *
     * R-6b 残留：**这一次**询问的读数行落库了吗？只有写方知道；只看计数分辨不出来 —— 旧读数会活得比
     * 缺失的那一行久。
     */
    lookupRecorded: boolean,
    /**
     * R-15: what the deciding reading supports and the scope it holds under, frozen beside the copy.
     * A release is only written here when the reading applied and its warrant supported it, so this
     * statement is the one the decision actually rested on — not a re-derivation at read time, which
     * could answer differently once the tool is re-pointed.
     *
     * R-15：决定所依据的读数支持什么、成立在什么范围，冻结在拷贝旁。只有读数适用、且其保证支持释放
     * 时才会走到这里，故这份陈述就是决定实际依据的那一份 —— 不是读时重推，后者在工具被改指后会另答。
     */
    statement?: ReadingWarrantStatement,
  ): Promise<number> {
    // The target answered, so a missing row here is a **missing record**, not "never asked".
    // The target answered ⇒ 这里缺行意味着**记录缺失**，不是「从未问过」。
    const evidence = await this._releaseEvidence(claim, { lookupRecorded, statement });
    return this._writeReleaseRow(
      claim,
      { userId: trigger.byUserId, username: trigger.byUsername },
      this._targetDetail(claim, trigger, evidence),
      evidence,
    );
  }

  /**
   * R-9: record a release the target's answer would have caused but that the reading cannot license.
   *
   * This is the same `claim_release` action and the same chain as a release, because it is the other
   * ending of the same act — the release the answer proposed. It moves no state: `status` stays
   * `claimed`, so the key stays occupied and the same call is not silently retried. The row's `detail`
   * opens `release refused (weak_reading)` and names the reading that could not release the hold — who
   * asked, by which query, what it concluded and its basis — plus the tool's dedup declaration, so a
   * later reader sees why this answer did not open a retry. It carries **no** `releaseLookups` column:
   * that column is the evidence behind a release, and no release decision was made.
   *
   * The readings are named in the prose rather than copied into the column for the same reason: the
   * copy would look like release evidence. They stay in `ai_target_status_lookups`, and each is named
   * here by its row id, so the prose resolves to its source.
   *
   * R-9：记录一次「目标答案本想引发、但读数不足以授权」的释放。
   *
   * 与释放同一个 `claim_release` 动作、同一条链，因为它是同一次动作的另一个结局 —— 答案提出的那次
   * 释放。它不移动任何状态：`status` 仍是 `claimed`，键仍被占住，同一次调用不会被静默重试。行的
   * `detail` 以 `release refused (weak_reading)` 开头，点名那份没能放行的读数 —— 谁问的、按什么查的、
   * 结论与种类 —— 以及工具的去重声明，使后来者看得到这次为什么没有打开重试。它**不带**
   * `releaseLookups` 列：那一列是释放决定背后的证据，而这里没有做出释放决定。
   *
   * 读数写在散文里、不复制进列，理由相同：拷贝会看起来像释放证据。它们仍留在
   * `ai_target_status_lookups`，这里按行 id 逐条点名，故散文能够解析回源头。
   */
  async recordWeakReadingRefusal(
    claim: ReleaseClaimRef,
    trigger: TargetWeakReadingTrigger,
    lookupRecorded: boolean,
  ): Promise<number> {
    const evidence = await this._releaseEvidence(claim, { lookupRecorded });
    return this._writeReleaseRow(
      claim,
      { userId: trigger.byUserId, username: trigger.byUsername },
      this._weakReadingDetail(claim, trigger, evidence),
      null,
    );
  }

  /**
   * R-15 AC3: record a release the target's answer proposed but that the reading cannot support,
   * because the reading does not **apply** to this use — a different tool or destination, another
   * subject's record, an observation from before this attempt began, or another purpose.
   *
   * This is the second refusal of the same act, beside R-9's weak reading, and it is written the same
   * way: the same chain, the same `claim_release` action, no `releaseLookups` column (that column is
   * the evidence behind a release), `status` stays `claimed`. The `detail` opens
   * `release refused (not_applicable)` and names **which segment** disagreed, so the refusal never
   * reads as a weak reading (that one says the answer was too weak; this one says the answer was
   * about something else).
   *
   * 调用方在读数不适用于用途时使用：同一条链、同一个 `claim_release` 动作、不带释放证据列、`status`
   * 仍是 `claimed`；`detail` 以 `release refused (not_applicable)` 开头并点名**哪一段**不符，使这份
   * 拒绝不会被读成弱读数（后者说答案太弱，前者说答案关于别的东西）。
   */
  async recordNotApplicableRefusal(
    claim: ReleaseClaimRef,
    trigger: TargetReleaseTrigger,
    mismatch: ApplicabilityMismatch,
    lookupRecorded: boolean,
  ): Promise<number> {
    const evidence = await this._releaseEvidence(claim, { lookupRecorded });
    return this._writeReleaseRow(
      claim,
      { userId: trigger.byUserId, username: trigger.byUsername },
      this._notApplicableDetail(claim, trigger, evidence, mismatch),
      null,
    );
  }

  /**
   * v1.25.0 (R-15): record a **settle** decision — the target answered `executed`, the reading
   * applied, and the ledger moved to `settled`.
   *
   * Until `audit-payload` v5 there was no action for this, so the settle existed only as a ledger
   * state: `claim_release` is the release act's record, and a settle written under it would enter the
   * release result cell and the signed `releaseReadings` section as a release. The row carries
   * `action: 'claim_settle'`, `source: 'claim_settle'`, **no** `outcome` (the frozen vocabulary
   * defines no word for this action) and **no** `releaseLookups` column (that column is the evidence
   * behind a release). Its `detail` says what settled it, so a reader of the audit row alone can
   * tell it from a release.
   *
   * v1.25.0（R-15）：记录一次**落定**决定 —— 目标答 `executed`、读数适用、账已移到 `settled`。
   *
   * 在 `audit-payload` v5 之前没有这个动作，落定只作为账上状态存在：`claim_release` 是释放动作的
   * 记录，把落定写在它下面会被当成一次释放进释放结果格与入签的 `releaseReadings` 段。本行带
   * `action: 'claim_settle'`、`source: 'claim_settle'`，**不带** `outcome`（冻结词表没有为这个动作
   * 定义任何词）、**不带** `releaseLookups` 列（那一列是释放决定背后的证据）。`detail` 写明是什么
   * 把它落定的，于是只读审计行的读者也能把它与释放分开。
   */
  async recordSettleDecision(
    claim: ReleaseClaimRef,
    trigger: TargetSettleTrigger,
  ): Promise<number> {
    return this._writeSettleRow(
      claim,
      { userId: trigger.byUserId, username: trigger.byUsername },
      this._settleDetail(claim, trigger),
    );
  }

  /**
   * v1.25.0 (R-15 AC3): record a settle the target's answer proposed but that the reading cannot
   * support — it is about another tool or destination, another subject, an observation from before
   * this attempt, or another purpose. The hold stays `claimed`; the row says the ledger did not move,
   * so it cannot be read as a settle or as a release.
   *
   * v1.25.0（R-15 AC3）：记录一次「目标答案本想落定、但读数不足以支持」的落定 —— 读数关于别的工具或
   * 目的地、别人、本次尝试之前的观测、或别的目的。占位仍是 `claimed`；本行明说账没有动，故既不会被
   * 读成落定，也不会被读成释放。
   */
  async recordSettleRefusal(
    claim: ReleaseClaimRef,
    trigger: TargetSettleTrigger,
    mismatch: ApplicabilityMismatch,
  ): Promise<number> {
    return this._writeSettleRow(
      claim,
      { userId: trigger.byUserId, username: trigger.byUsername },
      this._settleRefusalDetail(claim, trigger, mismatch),
    );
  }

  /**
   * F-85b: the evidence a release row carries — how many asks, and the newest three readings, as data
   * for the off-chain column. The prose names the count; the column says which. A reviewer closing the
   * case needs the evidence in the same place as the decision — otherwise "asked and got nothing" and
   * "never asked" read alike from the audit trail. This is a reading, not a gate: a hold is releasable
   * after zero asks (a target without a status endpoint would otherwise never be releasable).
   *
   * R-6: zero asks is **two** facts, not one — "we could have asked and did not" versus "there is no
   * usable status query to ask with". The column carries `askable` beside `count`, so the three cases
   * (asked N / askable but never asked / not askable) are readable and countable without parsing the
   * prose. It is `null` when no probe is wired here: unknown askability is not "not askable".
   *
   * R-3 follow-up (F-123–F-127): the copy is the **boundary** of the history, not the history. Every
   * copied entry carries the reading row's own `id`, so a decision row resolves back to the rows it
   * names; without it the copy restates their values with no way home, and a review-time query would
   * answer what the readings say *now*, not what the decider saw (F-121). Each entry holds only
   * observed fields — no derived value, no grade — so a copy can never compete with its source for
   * authority (F-125). The newest entry's id is the **watermark**: any larger id was written after the
   * decision (F-127). The count and the newest three are read in **one statement** (`COUNT(*) OVER ()`
   * with a `LIMIT`, a single SQL snapshot), because two reads let a concurrent automatic ask land
   * between them and leave the row disagreeing with itself by one.
   *
   * This copy stays honest only while the lookup table is **append-only** — one insert path, no
   * update, delete or retention path (F-126). If pruning is ever added, the rows an audit row names
   * must be retained, or the copied id dangles: a decision row would then point at a reading no one
   * can produce.
   *
   * R-6b: a target-driven row whose lookup row is missing adds `recorded: false` to the column — the
   * target answered but its reading was not recorded, which is neither "never asked" nor "not askable".
   *
   * R-6b：目标驱动的行若读数行缺失，列里多带 `recorded: false` —— 目标答过、但这次读数没记下；
   * 既不是「从未问过」，也不是「问不了」。
   *
   * F-85b：释放行携带的证据 —— 问过几次、最近三次读数是什么，以数据形式进链外列。散文说次数，这一列说
   * 是哪几次。收案的人需要证据与决定在同一处 —— 否则从审计轨迹上看，「问过没答案」与「从没问过」长得一样。
   * 这是读数、不是门槛：一次没问也照样可释放（否则没有状态端点的目标将永远无法释放）。
   *
   * R-6：次数为零是**两件**事，不是一件 ——「本来能问、没去问」与「根本没有可用的状态查询可问」。这一列
   * 在 `count` 旁带 `askable`，于是三态（问过 N 次 / 可问但没问 / 问不了）无需解析散文即可读出与计数。
   * 本进程没接探针时记 `null`：可问性未知不等于「问不了」。
   *
   * R-3 后续（F-123–F-127）：拷贝记的是历史的**边界**，不是历史本身。每条拷贝带上读数行自己的 `id`，
   * 于是决定行能解析回它点名的那些行；没有它，拷贝复述了值却回不去，而审阅时现查答的是读数**现在**说
   * 什么，不是裁决者当时看到的（F-121）。每条拷贝只装观测到的字段 —— 不带派生值、不带等级 —— 于是拷贝
   * 永远无法与它的源争权威（F-125）。最新一条的 id 是**水位**：更大的 id 即决定之后写入（F-127）。次数与
   * 最近三条用**一条语句**读（`COUNT(*) OVER ()` 配 `LIMIT`，单次 SQL 快照）—— 分两次读，并发的自动询问
   * 会落在两者之间，让行与自己差一。
   *
   * 这份拷贝只有在读数表**仅追加**时才保持诚实 —— 一条插入路径、没有 update / delete / 保留期（F-126）。
   * 若日后加了保留期，审计行点名的行必须保留，否则拷贝的 id 悬空：决定行会指向一条没人能拿出来的读数。
   */
  private async _releaseEvidence(
    claim: Pick<AiWriteClaim, 'idempotencyKey' | 'toolName'>,
    options?: {
      /**
       * R-6b residual: whether **this** ask's lookup row landed. Its presence also says the row is
       * target-driven — a release with no ask behind it passes no options at all.
       *
       * R-6b 残留：**这一次**询问的读数行有没有落库。给了这个值也就说明这一行是目标驱动的 ——
       * 背后没有询问的释放根本不传 options。
       */
      lookupRecorded: boolean;
      /** R-15: the decision's frozen warrant and scope. / R-15：决定冻结的保证与范围。 */
      statement?: ReadingWarrantStatement;
    },
  ): Promise<ReleaseEvidence> {
    // F-127: one statement, not two. `count(...)` followed by `find({ take })` reads the table twice;
    // a concurrent automatic ask in between makes the row say "asked N" while listing N+1 readings.
    // A window count with a LIMIT reads both from one result set — the window is evaluated before the
    // LIMIT, so `total` covers the whole set and the rows are its newest tail. No retry loop.
    //
    // F-127：一条语句，不是两条。`count(...)` 后再 `find({ take })` 是两次读表；中间落进一次并发的
    // 自动询问，行就会写着「问过 N 次」却列出 N+1 条读数。窗口计数配 LIMIT 让两者读自同一结果集 ——
    // 窗口在 LIMIT 之前求值，故 `total` 覆盖全集、取回的行是它的最新尾部。不靠重试。
    const { entities: recentLookups, raw } = await this.lookupsRepo
      .createQueryBuilder('lookup')
      .select('lookup.id')
      .addSelect('lookup.at')
      .addSelect('lookup.conclusion')
      .addSelect('lookup.reason')
      // R-1 (merged here): the reading's kind must be selected too — hydration fills only the selected
      // columns, so an unselected `basis` would read as absent and every copy would say `unknown`.
      // R-1（并入）：读数的种类也必须选出来 —— 实体只填被选中的列，漏选 `basis` 会读成「未记录」，
      // 于是每条拷贝都写成 `unknown`。
      .addSelect('lookup.basis')
      .addSelect('lookup.lookedUpBy')
      // R-9: the refusal row names each reading by **what was asked** (method + path) as well as who
      // asked and what it said. These three columns are read here but never copied into
      // `releaseLookups` — that column's shape is fixed to the observed values a release cites.
      // R-9：拒绝行除了「谁问的、说了什么」，还要点名**问的是什么**（方法 + 路径）。这三列在这里读出，
      // 但不复制进 `releaseLookups` —— 那一列的形状固定为释放所引用的观测值。
      .addSelect('lookup.queryMethod')
      .addSelect('lookup.queryPath')
      .addSelect('lookup.asUserId')
      .addSelect('COUNT(*) OVER ()', 'total')
      .where('lookup.idempotencyKey = :key', { key: claim.idempotencyKey })
      .orderBy('lookup.at', 'DESC')
      .addOrderBy('lookup.id', 'DESC')
      .limit(WriteClaimDecisionService.RELEASE_DETAIL_LOOKUPS)
      .getRawAndEntities();
    // One reading, two drivers: SQLite returns the count as a number, Postgres as a bigint string.
    // 同一读数、两种驱动：SQLite 给数字，Postgres 给 bigint 的字符串。
    const lookupCount = recentLookups.length ? Number(raw[0].total) : 0;
    const askable = this._askable(claim.toolName);
    // R-6b residual: the flag is about **this** ask, never about the history. `null` = the question
    // does not arise, because no ask stands behind this release row.
    // R-6b 残留：这个标志说的是**这一次**询问，而不是历史。`null` = 问题不成立 —— 这一行释放背后
    // 没有询问。
    const thisAskRecorded: boolean | null = options ? options.lookupRecorded : null;
    return {
      lookupCount,
      askable,
      thisAskRecorded,
      releaseLookups: JSON.stringify({
        count: lookupCount,
        askable,
        // Written only when this ask's row is missing — `recorded: true` would also vouch for an
        // answer that older readings could hide, and an absent flag says nothing was claimed.
        // Manual releases stay without this flag: there, the question does not arise.
        // 只在这一次询问的行缺失时写 —— `recorded: true` 还会替被旧读数遮住的答案背书，而不写这个
        // 标志就等于什么都没断言。人工释放不带这个标志：那里问题不成立。
        ...(thisAskRecorded === false ? { recorded: false } : {}),
        // R-15: the two statements about the **deciding** reading ride at the top level, beside —
        // not inside — the observed items. The items hold only observed fields (F-125), so a derived
        // verdict never competes with its source; this block is the decision's own statement, made at
        // decision time, and it is what the package/report read instead of re-deriving.
        // R-15：关于**决定所依据**那条读数的两份陈述放在顶层，与观测条目并列、不放进条目里。条目只装
        // 观测到的字段（F-125），故派生判决永远不会与源争权威；这一块是决定自己的陈述，在决定时写下，
        // 报表/证据包读它，而不是重推。
        ...(options?.statement
          ? {
              warrant: options.statement.warrant,
              applicability: options.statement.applicability,
              resolvedAt: options.statement.resolvedAt,
            }
          : {}),
        items: recentLookups.map((l) => ({
          // F-123/F-124: the reading row's own id — the copied values' way back to their source.
          // F-123/F-124：读数行自己的 id —— 所复制的值回到其源头的路。
          id: l.id,
          at: l.at.toISOString(),
          conclusion: l.conclusion,
          reason: l.reason ?? null,
          // R-1: same three values as the lookups read face; `unknown` when not recorded.
          // R-1：与查询读面同三个取值；未记录时为 `unknown`。
          basis: l.basis ?? 'unknown',
          lookedUpBy: l.lookedUpBy,
        })),
      }),
      // R-4: the newest reading, by the same order the read surface uses for `lastLookup` — the id the
      // reviewer's frozen view names. `null` = nobody has asked, which the view must also say.
      // R-3 follow-up: it is also the watermark the copied items record — a larger id came after.
      // R-4：最近一次读数，排序与读面取 `lastLookup` 相同 —— 也就是审阅者冻结视图点名的那个 id。
      // `null` = 没人问过，视图也必须这么说。
      // R-3 后续：它也是拷贝条目记下的水位 —— 更大的 id 出现在其后。
      latestLookupId: recentLookups[0]?.id ?? null,
      // R-9: the same rows, with the query that produced each — internal to the prose of a refusal row,
      // never serialised into the off-chain column.
      // R-9：同样这几行，各自带上产生它的那条查询 —— 只供拒绝行的散文使用，绝不序列化进链外列。
      readings: recentLookups.map((l) => ({
        id: l.id,
        at: l.at,
        conclusion: l.conclusion,
        basis: l.basis ?? 'unknown',
        lookedUpBy: l.lookedUpBy,
        asUserId: l.asUserId,
        queryMethod: l.queryMethod,
        queryPath: l.queryPath,
      })),
    };
  }

  /**
   * R-6: whether the tool has a usable status query — a property of its declaration, answered without
   * contacting anything. `null`, not `false`, when this process has no probe: the reading is about the
   * assembly, and a tool is not made unaskable by our wiring.
   *
   * R-6：工具是否有可用的状态查询 —— 这是它声明的性质，回答时不接触任何外部系统。本进程没有探针时记
   * `null` 而不是 `false`：那是关于装配的读数，工具不会因为我们的接线而变得问不了。
   */
  private _askable(toolName: string): boolean | null {
    return this.statusProbe ? this.statusProbe.canAsk(toolName) : null;
  }

  /**
   * The one write point for a `claim_release` row: manual, target-driven, or a refused attempt (R-4).
   * The shape lives here once (R-3): paths of the same act must not grow several spellings of the same
   * record.
   *
   * `evidence` is `null` for a refusal: the contract's `releaseLookups` column is the evidence behind a
   * release decision, and it is absent on rows that are not releases. A refusal's `detail` carries the
   * facts instead (what the screen said versus what the ledger says).
   *
   * `claim_release` 行的唯一写入点：人工、目标驱动、以及被拒的尝试（R-4）。形状只在这里写一遍（R-3）：
   * 同一动作的各条路径不得长出同一份记录的多种写法。
   *
   * 拒绝时 `evidence` 为 `null`：契约里的 `releaseLookups` 是释放决定背后的证据，非释放行为空。拒绝行的
   * 事实写在 `detail` 里（屏幕说的与账本说的各是什么）。
   */
  private async _writeReleaseRow(
    claim: ReleaseClaimRef,
    actor: { userId: string; username?: string },
    detail: string,
    evidence: { releaseLookups: string } | null,
  ): Promise<number> {
    // R-14: every release row says who is accountable, or says nobody is. It is appended here — the
    // one write point for the action — so the manual, target-driven and refused paths cannot drift.
    // R-14：每条释放行都写明谁负责、或明说无人负责。附在这个动作的唯一写入点，于是人工、目标驱动与
    // 被拒三条路径不会长出不同的说法。
    const accountability = await this._ownershipPhrase(claim.id);
    const detailWithOwnership = accountability ? `${detail}; ${accountability}` : detail;
    const audit = await this.auditService.log({
      userId: actor.userId,
      username: actor.username,
      action: 'claim_release',
      // The tool this hold belongs to — so the row can be filtered by tool without parsing `detail`.
      // 这份占位所属的工具 —— 于是按工具筛选不必解析 `detail`。
      tool: claim.toolName,
      // No `outcome`: this row is not a tool verdict, and the conclusion deliberately stays unknown.
      // R-4: that includes a refusal — the frozen vocabulary defines no word for this action, so the
      // ending lives in `detail`, never in a made-up outcome.
      // 不传 `outcome`：这一行不是工具结局，而结论有意保持未知。R-4：拒绝时同样如此 —— 冻结词表没有为
      // 这个动作定义任何词，故结局写在 `detail` 里，绝不编一个 outcome。
      detail: detailWithOwnership,
      // F-85b: the readings as data, off-chain — the prose says how many, this says which.
      // F-85b：读数以数据形式落库、且在链外 —— 散文说几次，这里说哪几次。
      ...(evidence ? { releaseLookups: evidence.releaseLookups } : {}),
      // R-15: the stored edge back to the hold, so the claims read face can state the frozen
      // statement without parsing `detail` or pairing by tool name plus time. Off-chain column.
      // R-15：回到占位的已存储边，故 claims 读面无需解析 `detail`、也无需按工具名加时间配对就能陈述
      // 冻结的保证。链外列。
      writeClaimId: claim.id,
      source: 'claim_release',
      // R-16: nobody approved a release and the executor is not known; record both honestly.
      // R-16：释放没有第二个人批准，执行方未知 —— 两者都如实记下。
      approverUserId: UNKNOWN_ROLE,
      executorAgentId: UNKNOWN_ROLE,
    });
    return audit.id;
  }

  /**
   * v1.25.0: the one write point for a `claim_settle` row. Mirrors `_writeReleaseRow` for the fields
   * that matter and deliberately drops the ones that would read as a release: no `outcome`, no
   * `releaseLookups` column. The ownership clause is not appended either — R-14's question («who is
   * accountable for this relation when the release is recorded») is about a release record, and the
   * settle is not one.
   *
   * v1.25.0：`claim_settle` 行的唯一写入点。关键字段照抄 `_writeReleaseRow`，并有意去掉会被读成
   * 释放的那些：不带 `outcome`、不带 `releaseLookups` 列；也不附归属说明 —— R-14 问的是「记录这次
   * 释放时这个关系由谁负责」，那是释放记录的问题，落定不是释放。
   */
  private async _writeSettleRow(
    claim: ReleaseClaimRef,
    actor: { userId: string; username?: string },
    detail: string,
  ): Promise<number> {
    const audit = await this.auditService.log({
      userId: actor.userId,
      username: actor.username,
      action: 'claim_settle',
      // The hold's tool, carried for filtering — the same reason a release row carries it.
      // 占位所属的工具，供筛选 —— 与释放行同样的理由。
      tool: claim.toolName,
      detail,
      source: 'claim_settle',
      // R-16: a settle has no approver and no known executor either.
      // R-16：落定同样没有批准人、没有已知执行方。
      approverUserId: UNKNOWN_ROLE,
      executorAgentId: UNKNOWN_ROLE,
    });
    return audit.id;
  }

  /**
   * v1.25.0: the prose of a settle. It answers, without a join: what settled the hold, who initiated,
   * and — the distinction the action exists for — that this is a settle, not a release.
   *
   * v1.25.0：落定的散文。它无需联接就回答：是什么让这份占位落定、谁发起，以及这个动作存在的那条
   * 区别 —— 这是一次落定，不是一次释放。
   */
  private _settleDetail(claim: ReleaseClaimRef, trigger: TargetSettleTrigger): string {
    const initiator = trigger.automatic
      ? `${trigger.byUserId} (automatic sweep)`
      : `user ${trigger.byUserId} (manual reconcile)`;
    return (
      `settle write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) → settled; ` +
      `origin: target answered ${trigger.conclusion} (${trigger.queryMethod} ${trigger.queryPath} at ${trigger.queriedAt}); ` +
      `initiated by: ${initiator}; the hold is settled and its key is not re-claimable — ` +
      `this is a settle of the hold, not a release`
    );
  }

  /**
   * v1.25.0: the prose of a refused settle. It names the segment that disagreed and says plainly that
   * the ledger did not move, so it reads neither as a settle nor as a release.
   *
   * v1.25.0：被拒落定的散文。它点名不符的那一段，并明说账没有动，故既读不成落定，也读不成释放。
   */
  private _settleRefusalDetail(
    claim: ReleaseClaimRef,
    trigger: TargetSettleTrigger,
    mismatch: ApplicabilityMismatch,
  ): string {
    const initiator = trigger.automatic
      ? `${trigger.byUserId} (automatic sweep)`
      : `user ${trigger.byUserId} (manual reconcile)`;
    return (
      `settle refused (not_applicable): write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) stays claimed — ` +
      `the reading does not apply to this use: ${this._mismatchPhrase(mismatch)}; ` +
      `the hold stays claimed and its key stays occupied; ` +
      `origin: target answered ${trigger.conclusion} (${trigger.queryMethod} ${trigger.queryPath} at ${trigger.queriedAt}); ` +
      `initiated by: ${initiator}`
    );
  }

  /**
   * R-14: who is accountable for this relation when the release is recorded. `ownership: none` is a
   * statement, not a blank; a failed read is said out loud rather than omitted, because the release
   * row's job is to answer this, and "could not read" is a different answer from "nobody".
   *
   * R-14：记录释放的那一刻，这个关系由谁负责。`ownership: none` 是陈述、不是空白；读取失败照实说出来、
   * 不略去 —— 释放行的职责就是回答这一问，而「读不到」与「无人」是两个不同的答案。
   */
  private async _ownershipPhrase(claimId: number): Promise<string | null> {
    const repo = this.ownershipRepo;
    // No log wired (hand-built assembly) ⇒ the question cannot be answered here; say nothing rather
    // than assert an absence. 未接日志（手工装配）⇒ 这里答不了这问题；不写，而不是断言一个缺席。
    if (!repo) return null;
    try {
      const latest = await repo.findOne({
        where: { claimId },
        order: { at: 'DESC', id: 'DESC' },
      });
      return latest?.kind === WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP
        ? `ownership: user ${latest.actorUserId}`
        : 'ownership: none';
    } catch {
      return 'ownership: not recorded (the participant log could not be read)';
    }
  }

  private refusal(
    outcome: Exclude<ReleaseClaimOutcome, 'released_unknown'>,
    claim: AiWriteClaim,
    auditRowId: number | null = null,
  ): ReleaseClaimResult {
    return {
      outcome,
      claimId: claim.id,
      toolName: claim.toolName,
      status: claim.status,
      decisionState: claim.decisionState ?? null,
      auditRowId,
    };
  }

  /**
   * R-4: which facts the reviewer's frozen view no longer agrees with — `null` when it still does.
   *
   * Only the two facts the screen actually shows are compared: the governance disposition and the
   * newest reading's id. `status` is deliberately absent — a settle or a reconcile that changes it is
   * answered more precisely by `not_claimable` / `already_closed` once the view itself still matches.
   *
   * R-4：审阅者冻结的视图已与哪些事实不符 —— 仍相符时为 `null`。
   *
   * 只比屏幕真正显示的两件事：治理处置、最近一次读数的 id。`status` **有意**不在其中 —— 落定或对账改了它
   * 时，只要视图本身还对得上，`not_claimable` / `already_closed` 的回答更准确。
   */
  private _movedSinceView(
    view: ReleaseClaimView,
    claim: Pick<AiWriteClaim, 'decisionState'>,
    latestLookupId: number | null,
  ): string | null {
    const moved: string[] = [];
    if (view.decisionState !== claim.decisionState) moved.push('decisionState');
    if ((view.lastLookupId ?? null) !== (latestLookupId ?? null)) moved.push('lastLookup');
    return moved.length ? moved.join('+') : null;
  }

  /**
   * R-4: the refusal row's prose. It must answer, without a join: **what was refused and why**, what
   * the screen said, what the ledger says now, and how many readings are on record — so a reader can
   * tell "the reviewer acted on a screen that had gone stale" from "the reviewer acted and something
   * else happened". The note is copied verbatim, as on a release row.
   *
   * R-4：拒绝行的散文。它必须无需联接就回答：**拒绝了什么、为什么**，屏幕说的是什么、账本现在说的是
   * 什么、记录在案的读数有几条 —— 于是读者能分清「审阅者据一个已经陈旧的屏幕行事」与「审阅者行了事、
   * 之后发生了别的」。说明原样抄录，与释放行一致。
   */
  private _refusalDetail(
    claim: ReleaseClaimRef & Pick<AiWriteClaim, 'status' | 'decisionState'>,
    input: ReleaseClaimInput,
    evidence: { lookupCount: number; latestLookupId: number | null },
    moved: string,
  ): string {
    const reference = input.evidenceRef ? `; evidence: ${input.evidenceRef}` : '';
    const id = (v: number | null) => (v == null ? 'none' : `#${v}`);
    return (
      `release refused (stale_view): write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) was not released — ` +
      `the hold moved after this review view was taken; changed: ${moved}; ` +
      `view: decisionState=${input.view.decisionState}, lastLookup=${id(input.view.lastLookupId)}; ` +
      `ledger now: decisionState=${claim.decisionState}, status=${claim.status}, lastLookup=${id(evidence.latestLookupId)}; ` +
      `lookups on record: ${evidence.lookupCount}; note: ${input.note}${reference}`
    );
  }

  /**
   * F-85b: the decision row carries the readings that justify it — how often the target was asked and
   * what the latest asks said. "Never asked" is written out in words, so an absent history cannot be
   * read as a silent default; every reading names its conclusion, its cause when `unknown`, and who
   * asked, so the row answers "who found out, and how" without a join.
   *
   * R-6: when nothing was asked, the row says **why** nothing was asked — a tool with no usable
   * status query reads "not askable", not "never queried".
   *
   * F-85b：决定行带上支撑它的读数 —— 目标被问过几次、最近几次怎么答的。「从未问过」**明写**出来，
   * 于是空历史不会被当默认值读过去；每条读数都点名结论、`unknown` 时的成因、以及谁问的，于是这一行
   * 不必联接就能回答「谁查清楚、怎么查的」。
   *
   * R-6：一次也没问时，这一行说明**为什么**没问 —— 没有可用状态查询的工具读作「问不了」，而不是
   * 「从未问过」。
   */
  private _detail(
    claim: ReleaseClaimRef,
    input: ReleaseClaimInput,
    evidence: ReleaseEvidence,
  ): string {
    const ref = input.evidenceRef ? `; evidence: ${input.evidenceRef}` : '';
    return `release write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) → closed_unknown; note: ${input.note}${ref}; ${this._lookupPhrase(evidence)}; ${this._restedOnPhrase(evidence)}`;
  }

  /**
   * R-12: which event the release rested on, derived from the newest copied reading's kind. A
   * release with no reading behind it, or with an unrecorded kind, names no event rather than
   * borrowing one (F-146 / F-148).
   *
   * R-12：这次释放依据的是哪个事件，由最新拷贝读数的种类推出。背后没有读数、或种类未记录的释放，
   * 明说没有事件，而不是借一个（F-146 / F-148）。
   */
  private _restedOnPhrase(evidence: ReleaseEvidence): string {
    const newest = evidence.readings[0];
    if (!newest) return 'rested on: no reading';
    const event = eventAReleaseReliedOn(newest.basis as TargetStatusBasis);
    if (event === TARGET_EVENT.ACCEPTED) return 'rested on: acceptance';
    if (event === TARGET_EVENT.APPLIED) return 'rested on: application';
    return 'rested on: no event (the reading kind was not recorded)';
  }

  /**
   * R-3: the target-driven release row. It must answer, without a join and without parsing the
   * evidence column: **who initiated** (the automatic sweep or a person), **what the target
   * answered**, that the hold is **released and re-claimable**, and that the **effect stays unknown** —
   * while ruling out the one wrong reading, "nothing was ever attempted". The readings' times are in
   * `releaseLookups` (`at`), the count is in this prose.
   *
   * R-3：目标驱动的释放行。它必须无需联接、无需解析证据列就能回答：**谁发起**（自动清扫还是人）、
   * **目标答了什么**、占位**已释放且可重占位**、**效果仍未知** —— 同时排除唯一一种误读「什么都没试过」。
   * 读数的时间在 `releaseLookups`（`at`）里，次数在这段散文里。
   */
  private _targetDetail(
    claim: ReleaseClaimRef,
    trigger: TargetReleaseTrigger,
    evidence: ReleaseEvidence,
  ): string {
    // Who initiated and whose identity the write carried are two facts; the detail keeps them apart.
    // 谁发起与这次写携带的是谁的身份是两件事；detail 把它们分开写。
    const initiator = trigger.automatic
      ? `${trigger.byUserId} (automatic sweep)`
      : `user ${trigger.byUserId} (manual reconcile)`;
    return (
      `release write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) → released; ` +
      `origin: target answered ${trigger.conclusion} (${trigger.queryMethod} ${trigger.queryPath} at ${trigger.queriedAt}); ` +
      `initiated by: ${initiator}; ${this._lookupPhrase(evidence)}; ${this._restedOnPhrase(evidence)}; ` +
      `released for re-claim, effect unknown — the write was attempted; this is a release of the hold, not a finding that nothing happened`
    );
  }

  /**
   * R-9: the refusal row's prose. It must answer, without a join: **what was refused and why**, which
   * reading could not release the hold (who asked, by what query, when it was recorded, what it
   * concluded and its basis), what the tool promises about dedup, and that the hold **stays claimed**
   * with its key occupied. It ends by naming the readings previously on record too — so the second ask
   * that is refused says what the first one said, and a reader sees how long the target has been
   * answering weakly rather than reading one sample as the whole story.
   *
   * R-9：拒绝行的散文。它必须无需联接就回答：**拒绝了什么、为什么**，哪份读数没能放行（谁问的、
   * 按什么查的、何时记下、结论与种类），工具对去重承诺了什么，以及占位**保持 claimed**、键仍被占住。
   * 结尾同时点名此前在案的读数 —— 于是第二次被拒的询问说得出第一次说了什么，读者能看到目标弱答了多久，
   * 而不是把一次采样读成全部。
   */
  private _weakReadingDetail(
    claim: ReleaseClaimRef,
    trigger: TargetWeakReadingTrigger,
    evidence: ReleaseEvidence,
  ): string {
    const initiator = trigger.automatic
      ? `${trigger.byUserId} (automatic sweep)`
      : `user ${trigger.byUserId} (manual reconcile)`;
    return (
      `release refused (weak_reading): write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) was not released — ` +
      `the target answered not_executed from ${this._basisLabel(trigger.basis)}; ` +
      `that reading cannot show that a non-idempotent effect never ran, and ${this._dedupPhrase(trigger.dedup)} ` +
      `(only a yes about this target, inside its window, would make a re-send safe by key); ` +
      `the hold stays claimed and its key stays occupied; ` +
      `origin: target answered ${trigger.conclusion} (${trigger.queryMethod} ${trigger.queryPath} at ${trigger.queriedAt}); ` +
      `initiated by: ${initiator}; ${this._readingsPhrase(evidence)}`
    );
  }

  /**
   * R-15 AC3: the prose of a not-applicable refusal. It must name the segment that disagreed, in the
   * reader's terms, and say plainly that the ledger did not move — so this row cannot be read as «the
   * answer was too weak» (R-9's refusal) nor as a release.
   *
   * R-15 AC3：不适用拒绝的散文。它要点名不符的那一段（用读者的语言），并明说账没有动 —— 于是这一行既
   * 不会被读成「答案太弱」（R-9 的拒绝），也不会被读成一次释放。
   */
  private _notApplicableDetail(
    claim: ReleaseClaimRef,
    trigger: TargetReleaseTrigger,
    evidence: ReleaseEvidence,
    mismatch: ApplicabilityMismatch,
  ): string {
    const initiator = trigger.automatic
      ? `${trigger.byUserId} (automatic sweep)`
      : `user ${trigger.byUserId} (manual reconcile)`;
    return (
      `release refused (not_applicable): write claim #${claim.id} (${claim.toolName}, as user ${claim.userId}) was not released — ` +
      `the reading does not apply to this use: ${this._mismatchPhrase(mismatch)}; ` +
      `the hold stays claimed and its key stays occupied; ` +
      `origin: target answered ${trigger.conclusion} (${trigger.queryMethod} ${trigger.queryPath} at ${trigger.queriedAt}); ` +
      `initiated by: ${initiator}; ${this._readingsPhrase(evidence)}`
    );
  }

  /**
   * The segment, in words a reader of the audit trail can act on. Each one names a different fact, so
   * the row never says «not applicable» and leaves the reader to guess which identity or window broke.
   *
   * 不符的那一段，用审计读者能据以行动的话说出。每一种都点名一个不同的事实 —— 行不会只说「不适用」而
   * 留下读者去猜是哪一段错了。
   */
  private _mismatchPhrase(mismatch: ApplicabilityMismatch): string {
    switch (mismatch) {
      case 'tool':
        return 'it is about a different tool';
      case 'destination':
        return 'the tool now resolves to a different destination than the reading was taken against';
      case 'target-unresolved':
        return 'the destination this tool writes to cannot be established, so the reading cannot be tied to a target';
      case 'subject':
        return "it asked about another user's record";
      case 'window':
        return 'it was observed before this attempt began, so it answers about an earlier attempt';
      case 'purpose':
        return 'it was taken for another purpose';
    }
  }

  /**
   * R-9 follow-up: the refusal's words for the dedup declaration. A `yes` that could not license the
   * release says **why** — no window, an expired one, or another target — so the row never reads as
   * if the tool had promised nothing, nor as a soft yes. An undeclared tool keeps the original
   * wording ("the tool's dedup declaration is unknown").
   *
   * R-9 后续：拒绝行对 `dedup` 声明的说法。未能授权释放的 `yes` 要说清**为什么** —— 没有窗口、
   * 已过期、或关于另一个目标 —— 于是这一行既不会被读成「工具什么都没承诺」，也不会被读成软性 yes。
   * 未声明的工具沿用原话（「the tool's dedup declaration is unknown」）。
   */
  private _dedupPhrase(dedup: ResolvedDedupDeclaration): string {
    switch (dedup.state) {
      case 'window-expired':
        return (
          `the tool's dedup declaration is yes for target ${dedup.target} over a ${dedup.windowSeconds}s window, ` +
          `but that window has passed (an expired window is read as no guarantee)`
        );
      case 'window-missing':
        return `the tool declares dedup yes without a retention window (an unknown window is read as no guarantee)`;
      case 'target-mismatch':
        return `the tool's dedup declaration is yes for target ${dedup.target}, not for this claim's target ${dedup.actualTarget}`;
      case 'declared-no':
        return `the tool declares dedup no`;
      case 'guarantee':
        return `the tool's dedup declaration is yes for target ${dedup.target} over a ${dedup.windowSeconds}s window`;
      default:
        return `the tool's dedup declaration is unknown`;
    }
  }

  /** The refusal's own words for a basis — `null` is said, not guessed at. / 拒绝行对种类的说法 —— `null` 也说出来，不猜。 */
  private _basisLabel(basis: TargetStatusBasis | null): string {
    if (basis === 'receipt') return 'a receipt reading';
    if (basis === 'current_state') return 'a current-state reading';
    return 'a reading with no declared basis';
  }

  /**
   * R-9: the readings as prose — each with the ask that produced it (who, when, method + path), its
   * conclusion and its basis, and its row id so it resolves back to the source. `releaseLookups` is
   * deliberately not used: this row is not a release, and that column is the evidence behind one.
   *
   * R-9：以散文列出的读数 —— 每条带上产生它的询问（谁、何时、方法与路径）、结论、种类，以及行 id，
   * 于是它能解析回源头。这里**有意**不用 `releaseLookups`：这一行不是释放，而那一列是释放背后的证据。
   */
  private _readingsPhrase(evidence: ReleaseEvidence): string {
    if (evidence.readings.length === 0) {
      if (evidence.thisAskRecorded !== null) {
        return 'lookup record missing — the target was asked, the lookup row was not recorded';
      }
      return evidence.askable === false
        ? 'lookups: none (not askable — this tool has no usable status query)'
        : 'lookups: none (never queried)';
    }
    const missing = evidence.thisAskRecorded === false ? ', this ask was not recorded' : '';
    const readings = evidence.readings
      .map(
        (r) =>
          `#${r.id} by ${r.lookedUpBy} at ${r.at.toISOString()} (${r.queryMethod} ${r.queryPath}) → ${r.conclusion}, basis=${r.basis}`,
      )
      .join('; ');
    return `lookups on record: ${evidence.lookupCount}${missing}; readings (newest first): ${readings}`;
  }

  /**
   * F-85b: the count stays in prose (a person reading the row needs it), the readings themselves go
   * to the structured column — one place, not two spellings of the same list.
   *
   * R-6: "none" is spelled three ways, not two. Asked-N stays a count; zero asks splits on whether the
   * tool even has a query channel to ask with. `askable === null` (no probe here) falls back to the
   * count-only wording — it does not claim the tool is unaskable.
   *
   * R-6b: on a target-driven row, zero counts mean the target answered but its lookup row is missing.
   * "Never queried" would contradict the same row's `origin: target answered …`; it gets its own
   * wording, while the manual path — where zero really is "never asked" — keeps the old one.
   *
   * F-85b：次数留在散文里（读行的人要先知道问过几次），读数本身进结构化列 —— 一份数据，不写两遍。
   *
   * R-6：「没有」有三种说法，不是两种。问过 N 次仍是计数；次数为零按「工具到底有没有查询通道」一分为
   * 二。`askable === null`（本进程没接探针）回落到只陈述次数的措辞 —— 它不宣称工具问不了。
   *
   * R-6b：目标驱动的行上，计数为零意味着目标答过、而它的读数行缺失。此时「从未问过」会与同一行的
   * `origin: target answered …` 自相矛盾，故自成一言；人工路径（那里的零次确实就是「从未问过」）沿用原措辞。
   *
   * R-6b residual: a non-zero count is the table's history, not this ask's evidence. When the caller
   * says this ask's row is missing, the count stays (it is true) and gains one clause so the older
   * readings cannot be read as this answer's.
   *
   * R-6b 残留：非零计数是这张表的历史，不是这一次询问的证据。调用方说这一次的行缺失时，次数照写（那是
   * 事实），再加一句 —— 旧读数便不会被读成这次答案的。
   */
  private _lookupPhrase(evidence: ReleaseEvidence): string {
    if (evidence.lookupCount > 0) {
      return evidence.thisAskRecorded === false
        ? `lookups: ${evidence.lookupCount} asked (see releaseLookups; this ask was not recorded)`
        : `lookups: ${evidence.lookupCount} asked (see releaseLookups)`;
    }
    if (evidence.thisAskRecorded !== null) {
      return 'lookup record missing — the target was asked, the lookup row was not recorded';
    }
    return evidence.askable === false
      ? 'lookups: none (not askable — this tool has no usable status query)'
      : 'lookups: none (never queried)';
  }
}

/**
 * The hold fields a release row names. Every release path already holds a full `AiWriteClaim`.
 *
 * 释放行会点名的占位字段。每条释放路径手上本来就有一整条 `AiWriteClaim`。
 */
type ReleaseClaimRef = Pick<AiWriteClaim, 'id' | 'idempotencyKey' | 'toolName' | 'userId'>;

/**
 * R-6: what both release paths state about the asking — the count, whether the tool even has a usable
 * status query (`null` when this process cannot tell), and the off-chain column built from the same
 * two facts. One shape for the prose and the data, so the three cases cannot drift apart.
 *
 * R-6：两条释放路径都陈述的询问读数 —— 次数、工具究竟有没有可用的状态查询（本进程判断不了时为
 * `null`），以及由同两个事实生成的链外列。散文与数据共用一个形状，三态便不会彼此漂移。
 */
interface ReleaseEvidence {
  lookupCount: number;
  askable: boolean | null;
  /**
   * R-6b: whether **this** ask's lookup row landed — `false` when it did not (whatever the count
   * says), `true` when it did, `null` when no ask stands behind the row (manual path). It decides the
   * `recorded: false` flag and, on a zero count, the "lookup record missing" wording — the zero count
   * of a target-driven row is a missing row rather than a "nobody asked". The count itself stays a
   * reading of the table, never of this one ask.
   *
   * R-6b：**这一次**询问的读数行有没有落库 —— 没落为 `false`（不论计数是多少），落了为 `true`，
   * 这一行背后没有询问（人工路径）时为 `null`。它决定 `recorded: false` 标志，并在计数为零时决定
   * 「记录缺失」的措辞 —— 目标驱动的行计数为零是缺了一条读数行，而不是「没人问」。次数本身读的始终
   * 是那张表，而不是这一次询问。
   */
  thisAskRecorded: boolean | null;
  releaseLookups: string;
  /**
   * R-9: the same newest readings as entities — id, when recorded, who asked, whose identity went out,
   * the query that produced it, and its conclusion/basis. Used only by the refusal prose; never
   * serialised, so the fixed shape of `releaseLookups` cannot drift by accident.
   *
   * R-9：与拷贝同源的最近几次读数（实体形状）—— id、记录时刻、谁问的、以谁的身份、产生它的查询、结论与
   * 种类。只供拒绝行散文使用，绝不序列化，故 `releaseLookups` 的固定形状不会意外漂移。
   */
  readings: Array<{
    id: number;
    at: Date;
    conclusion: string;
    basis: string;
    lookedUpBy: string;
    asUserId: string;
    queryMethod: string;
    queryPath: string;
  }>;
  /**
   * R-4: the newest reading's id — the key the reviewer's frozen view compares against. Not part of
   * the prose; it exists so the release can tell whether the screen still describes the row. It is
   * also the watermark the copied items carry (R-3 follow-up): the same id heads `items`, and any
   * larger id was written after the decision.
   *
   * R-4：最近一次读数的 id —— 审阅者冻结视图比对的键。它不进散文；它存在只是为了让释放判断屏幕是否仍在
   * 描述这一行。它也是拷贝条目承载的水位（R-3 后续）：同一个 id 领起 `items`，更大的 id 都写在此决定之后。
   */
  latestLookupId: number | null;
}

/**
 * R-3: the facts a target-driven release row is built from — who initiated, and what the one-shot
 * query answered. `automatic` is decided by the caller that owns the scheduler's identity, so this
 * service never has to know that `system:sweep` means "not a person".
 *
 * R-3：目标驱动释放行所依据的事实 —— 谁发起、那次一次性查询答了什么。`automatic` 由持有调度器身份的
 * 调用方判定，故本服务不必知道 `system:sweep` 意味着「不是人」。
 */
export interface TargetReleaseTrigger {
  /** `system:sweep` for the automatic pass; the administrator's id for a manual reconcile. */
  byUserId: string;
  /**
   * The initiator's username snapshot, when a person initiated. Absent for the automatic pass —
   * nobody typed it, and a made-up name would be worse than none.
   *
   * 发起人的用户名快照（人发起时）。自动清扫没有 —— 没有人在那儿敲字，编一个名字比没有更糟。
   */
  byUsername?: string;
  /** True when the hourly sweep asked. / 每小时清扫发起时为 true。 */
  automatic: boolean;
  /** The answer that converged the ledger — only `not_executed` reaches here. / 让账收敛的答案。 */
  conclusion: 'not_executed';
  /** The query actually sent. / 真正发出的查询。 */
  queryMethod: string;
  queryPath: string;
  /** ISO 8601, from the lookup itself. / 查询自身的时刻（ISO 8601）。 */
  queriedAt: string;
}

/**
 * R-9: the facts a weak-reading refusal is built from — the same trigger as a target-driven release,
 * plus the two facts that made this answer unreleasable: its basis and the tool's dedup declaration.
 *
 * R-9：弱读数拒绝所依据的事实 —— 与目标驱动的释放同一个触发器，另加让这份答案不可放行的两件事：它的
 * 种类与工具的去重声明。
 */
/**
 * v1.25.0: the facts a settle row is built from — the same trigger as a target-driven release, with
 * the one answer that converges the ledger the other way (`executed`).
 *
 * v1.25.0：落定行所依据的事实 —— 与目标驱动的释放同一个触发器，只把让账收敛的答案换成另一个方向
 *（`executed`）。
 */
export interface TargetSettleTrigger extends Omit<TargetReleaseTrigger, 'conclusion'> {
  /** The answer that converges the ledger to settled. / 让账收敛为已落定的答案。 */
  conclusion: 'executed';
}

export interface TargetWeakReadingTrigger extends TargetReleaseTrigger {
  /** `current_state`, `null` (undeclared), or `receipt` — only the last two never reach here. / 种类。 */
  basis: TargetStatusBasis | null;
  /**
   * The tool's `dedup` declaration resolved against this write's target and age. Only
   * `effective = yes` could have licensed the retry, so every row this method writes carries an
   * effective `no` / `unknown` — plus the reason (window missing, expired, or about another target)
   * so the refusal does not read as if the tool had promised nothing at all.
   *
   * 工具的 `dedup` 声明，已对着这次写的目标与年龄解析。只有 `effective = yes` 才可能授权重试，故本
   * 方法写出的每一行都带生效值 `no` / `unknown` —— 外加原因（没有窗口、已过期、或关于另一个目标），
   * 使拒绝不会被读成「工具什么都没承诺」。
   */
  dedup: ResolvedDedupDeclaration;
}

/**
 * R-4: the review screen's frozen reading — the two facts a release is bound to. Both are the read
 * surface's own values (`GET /ai/tool-effects/claims`: `decisionState`, `lastLookup.id`), so the
 * comparison is like for like. `lastLookupId: null` is the screen saying "nobody had asked yet".
 *
 * R-4：复核屏幕冻结的读数 —— 释放所绑定的两件事。两者都是读面自己的值（`GET /ai/tool-effects/claims`
 * 的 `decisionState`、`lastLookup.id`），故比对是同口径的。`lastLookupId: null` 是屏幕在说「当时还没人问过」。
 */
export interface ReleaseClaimView {
  /** The governance disposition the screen showed. / 屏幕当时显示的治理处置。 */
  decisionState: string;
  /** The newest reading's id at the screen's read; `null` = there was none. / 屏幕读取时最近一次读数的 id；`null` = 当时没有。 */
  lastLookupId: number | null;
}

export interface ReleaseClaimInput {
  /** Why the hold is being released — required, recorded verbatim on the audit row. / 为何释放，必填，原样记入审计行。 */
  note: string;
  /** Optional external reference (ticket, lookup id, log URL). / 可选外部引用（工单、对账 id、日志地址）。 */
  evidenceRef?: string;
  /** R-4: what the review screen showed — required; a release that names no view cannot be bound to one. / R-4：复核屏幕当时显示的读数 —— 必填；说不出视图的释放无法绑定到任何视图。 */
  view: ReleaseClaimView;
}

export type ReleaseClaimOutcome =
  | 'released_unknown'
  | 'not_found'
  | 'not_claimable'
  | 'not_stale'
  | 'already_closed'
  /** R-4: the ledger moved after the view was taken. Refused, and the refusal is a row. / R-4：视图取定后账本变动了。拒绝，且拒绝本身是一行。 */
  | 'stale_view';

export interface ReleaseClaimResult {
  outcome: ReleaseClaimOutcome;
  claimId: number;
  toolName: string | null;
  /** The claim's execution status **after** the call — `claimed` for a release (the truth is unknown). */
  status: string | null;
  decisionState: string | null;
  /**
   * The AI-audit row that records the act; `null` when the call was refused **without leaving a
   * record**. R-4: a `stale_view` refusal is itself a row, so it answers an id here.
   *
   * 记录本次动作的 AI 审计行；被拒且**没有留下记录**时为 `null`。R-4：`stale_view` 的拒绝本身就是一行，
   * 故这里会给出 id。
   */
  auditRowId: number | null;
}
