// SPDX-License-Identifier: Apache-2.0

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Repository, LessThan, In } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { UserSession } from '../auth/user-session.entity';
import { PhoneVerificationCode } from '../auth/phone-verification-code.entity';
import { User, UserRole } from '../common/entities/user.entity';
import { Event } from '../events/event.entity';
import { Todo } from '../todos/todo.entity';
import { Notification } from '../notifications/notification.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { ConfirmationStore, ExpiredConfirmation } from '../ai/confirmation/confirmation.store';
import { BehaviorBaselineService } from '../ai/behavior-baseline/behavior-baseline.service';
import { AlertWebhookService } from '../alert-webhook/alert-webhook.service';
import { AuditEvidenceService } from '../governance-shared/services/audit-evidence.service';
import { OperationAuditService } from '../operation-audit/operation-audit.service';
import { AuditService } from '../governance-shared/services/audit.service';
import { UNKNOWN_ROLE } from '../governance-shared/audit-role';
import { WriteClaimDecisionService } from '../governance-shared/services/write-claim-decision.service';
import { AiToolEffectsService } from '../governance-shared/services/ai-tool-effects.service';
import { boundedToolArgs } from '../ai/audit/tool-call-audit';
import { ToolResultBodyStore } from '../governance-shared/services/tool-result-body.store';
import { AUDIT_SOURCE } from '../governance-shared/actor-context';

/**
 * 定时任务（PL-7，@nestjs/schedule cron）。
 * 区别于 3.2 BullMQ 延迟任务：这里是周期清理/快照等后台维护任务。
 */
@Injectable()
export class MaintenanceTasksService {
  private readonly logger = new Logger(MaintenanceTasksService.name);
  /** 上轮各链的断链状态（内存；边沿触发用——只在「转为断链」时告警，见 patrolAuditChainIntegrity） */
  private readonly _chainBroken = new Map<'ai' | 'operation', boolean>();

  constructor(
    @InjectRepository(UserSession) private readonly sessionsRepo: Repository<UserSession>,
    @InjectRepository(PhoneVerificationCode) private readonly phoneCodesRepo: Repository<PhoneVerificationCode>,
    @InjectRepository(User) private readonly usersRepo: Repository<User>,
    @InjectRepository(Event) private readonly eventsRepo: Repository<Event>,
    @InjectRepository(Todo) private readonly todosRepo: Repository<Todo>,
    @InjectRepository(Notification) private readonly notificationsRepo: Repository<Notification>,
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService,
    // GA 待我确认中心：离线窗口到期的确认转 timeout（与对话内等待共用同一个 store 实例）
    private readonly confirmationStore: ConfirmationStore,
    // BA 异常行为基线：定时扫描（只读审计与副作用表；不阻断任何动作）
    private readonly behaviorBaseline: BehaviorBaselineService,
    private readonly alertWebhook: AlertWebhookService,
    // HS-11 §22.10 债 3：两条哈希链的读侧校验（AI 审计 + 操作审计），供定期完整性巡检
    private readonly auditEvidence: AuditEvidenceService,
    private readonly operationAudit: OperationAuditService,
    // P0-19 ⑧: the expiry records are written here — the username snapshot they need is only
    // reachable from this service's user repository.
    // P0-19 ⑧：到期清扫的记录写在这里 —— 它要的用户名快照只有本服务手上有 repo
    private readonly auditService: AuditService,
    // AW-16 F-64：占位窗口到期的清扫（只移动 `decision_state`，不碰状态、不写结论）
    private readonly writeClaimDecision: WriteClaimDecisionService,
    // F-79: the bounded automatic re-ask in the same pass. It still goes through `reconcileClaim`, so
    // the guards, evidence and target-side identity are not duplicated here.
    // F-79：同一轮里的**有界自动重问**。走的仍是 `reconcileClaim` 那一处，故守卫、证据、目标侧身份不另起一份。
    private readonly toolEffects: AiToolEffectsService,
    // 0-B: expiry sweep for retained tool-result bodies (clears text, keeps the tombstone; no deletes).
    // 0-B：工具结果留存的到期清理（只清文本、留墓碑；不删行）
    private readonly toolResultBodies: ToolResultBodyStore,
  ) {}

  /**
   * AW-16 F-64: end the in-flight window for overdue write holds and put them in the pending-decision
   * queue. Nothing else changes: `status` stays `claimed`, no conclusion is written, and no release
   * happens — a row that is still executing (a slow external call) must keep the ability to settle.
   * If this sweep had moved rows to `released`, a late completion could no longer record itself.
   *
   * Hourly: the window is minute-scale on a backlog nobody watches second by second, and the read
   * surfaces still report `stale` (an age reading) in the meantime.
   *
   * AW-16 F-64：结束到期写占位的在途窗口，把它们放进待裁队列。别的什么都不变：`status` 仍是
   * `claimed`、不写结论、不发生释放 —— 仍在执行的行（慢的外部调用）必须保留落定的能力。若这次清扫把
   * 行改成了 `released`，迟到的完成就再也记不下自己。
   *
   * 每小时一次：窗口是分钟级，而积压不是按秒盯的；这期间读侧仍会报 `stale`（年龄读数）。
   */
  @Cron(CronExpression.EVERY_HOUR)
  async expireInFlightClaimWindows() {
    const { moved, thresholdMinutes } = await this.writeClaimDecision.sweepOverdue();
    if (moved > 0) {
      this.logger.log(
        `写占位窗口到期：${moved} 条 → awaiting_decision（阈值 ${thresholdMinutes} 分钟，仅是处置、未释放）`,
      );
    }
    // F-79: the same sweep also **asks**, not only queues. Queuing was the end of the story before
    // this: the row waited for a person, and nothing asked the target again. Each due row is asked
    // through `reconcileClaim`, at most `CLAIM_RECONCILE_MAX_ATTEMPTS` times on the configured decay
    // schedule; after that it is parked and the read surface reports that. Ordering matters: the
    // expiry above puts rows in the queue this pass, and the ask below may act on them right away.
    //
    // Its own summary line is logged there, where the per-bucket counts live.
    // F-79：同一次清扫也**问**，不只排队。此前排队就是故事的全部：行等人，再没有东西去问目标。每条到期的行
    // 都经 `reconcileClaim` 询问，按配置的衰减计划至多 `CLAIM_RECONCILE_MAX_ATTEMPTS` 次；之后它被搁置，
    // 由读面报出。顺序有意义：上面的到期把行放进本轮队列，下面的询问可以直接对它们动作。
    // 它自己的汇总日志在那边打，逐桶计数就在那里。
    await this.toolEffects.reconcileDueClaims();
  }

  /**
   * Each expiry is then written down as a structured, chained row (P0-19 ⑧). Before this, the sweep's
   * only trace was a sentence in the log — an aggregate, free-text one — so a call whose turn never
   * came back (the process died inside the in-stream wait) ended with nothing a reader could query:
   * the `tool_call` row that would have said why it was allowed and how it ended is written *after*
   * that wait. The record carries the basis parked on the confirmation row at issue time; it is never
   * recomputed here, because recomputing would answer with today's policy.
   *
   * GA：把超过**离线待办窗口**仍 `pending` 的确认转 `timeout`（confirmation-lifecycle v2）。
   * 对话内等待（60s）结束时**不再**改 DB——行的生死由这条清理决定；窗口值取自 store（单源）。
   * 每小时一次：窗口是小时级（默认 24h），无需更密。
   *
   * 随后把每一次到期写下来，成为一条结构化、带链的行（P0-19 ⑧）。此前这条清扫的唯一痕迹是日志里的
   * 一句话 —— 聚合的、自由文本 —— 于是「那一轮再也拿不回来」的调用（进程死在对话内等待里）最后什么
   * 都查不到：本该说明「凭什么放行、怎么收场」的 `tool_call` 行，是在那次等待**之后**才写的。记录里
   * 的依据取自签发时停在确认行上的那份；这里**从不**重算，重算答的是今天的策略。
   */
  @Cron(CronExpression.EVERY_HOUR)
  async expireStaleConfirmations() {
    const ttlMs = await this.confirmationStore.offlineTtlMs();
    const expired = await this.confirmationStore.expireStale(ttlMs);
    if (expired.length === 0) return;
    this.logger.log(`确认离线窗口到期：${expired.length} 条 pending → timeout`);
    await this._recordExpiries(expired);
  }

  /**
   * One `tool_confirmation` row per expiry: `timeout` in the contract's own vocabulary, the operator's
   * username snapshotted (the confirmations table stores only the id), the args in a machine-shaped
   * column, and the basis when the row had one. `tool_confirmation` + `timeout` is a legal pair in
   * `ai-audit-log-outcome-v2` — no new action value, so the vocabulary stays frozen.
   *
   * The row also declares the **channel** it came through (`AUDIT_SOURCE.AUTOMATION`): the operator's id
   * and name are there for scope and for the trail, not as a claim that the person acted (R-8).
   *
   * 每次到期写一行 `tool_confirmation`：用契约自己的词 `timeout`，带操作人的用户名快照（确认表里只有
   * id）、机器可读的参数列，以及该行若有就带上依据。`tool_confirmation` 配 `timeout` 是
   * `ai-audit-log-outcome-v2` 里的合法组合 —— 不新增 action 值，词表因此保持冻结。
   *
   * 这一行同时声明它来自**哪个频道**（`AUDIT_SOURCE.AUTOMATION`）：操作人的 id 与姓名是为了范围与轨迹，
   * 不是在说这个人动过手（R-8）。
   */
  private async _recordExpiries(expired: ExpiredConfirmation[]): Promise<void> {
    const ids = [...new Set(expired.map((row) => Number(row.operatorId)).filter(Number.isFinite))];
    const users = ids.length > 0 ? await this.usersRepo.find({ where: { id: In(ids) } }) : [];
    const usernameById = new Map(users.map((user) => [String(user.id), user.username]));
    for (const row of expired) {
      await this.auditService.log({
        userId: row.operatorId,
        username: usernameById.get(row.operatorId),
        conversationId: row.conversationId ?? undefined,
        // R-8: the row belongs to the operator for **scope** — `userId` is the reader's row
        // predicate, and a `system:` id would take this row out of the very person's own trail. It
        // does not make them the initiator: nobody typed this, the sweep wrote it. The channel says
        // so, and the export's initiator cell reads the channel and says «Automated».
        //
        // R-8：这一行的 `userId` 属于操作人，是为了**范围** —— 它正是读者的行谓词，写 `system:` 的
        // id 会把这一行挪出那个人自己的轨迹。但这不使他成为发起人：没有人敲下这一行，是清扫写的。
        // 频道说明了这一点，导出的发起人格读频道、说「自动」。
        source: AUDIT_SOURCE.AUTOMATION,
        // R-16: nobody typed this row and nobody decided it; the sweep is the executor by name.
        // R-16：没有人敲下这一行，也没有人裁决；执行方就是清扫本身。
        triggerUserId: UNKNOWN_ROLE,
        approverUserId: UNKNOWN_ROLE,
        executorAgentId: 'system:sweep',
        action: 'tool_confirmation',
        detail: `${row.toolName} → timeout (offline window closed with no decision)`,
        outcome: 'timeout',
        tool: row.toolName,
        // Every other producer of this column bounds it first; an unbounded value is either rejected
        // by a sized column or stored as a payload nobody said the column holds.
        // 这一列的其余写入者都会先限长；不限长的值要么被有长度的列拒掉，要么存进一份没人说过这列该有的载荷。
        toolArgs: boundedToolArgs(row.args),
        isError: true,
        errorMessage: 'User did not respond within the offline window',
        authorization: row.authorization ?? undefined,
      });
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredData() {
    const now = new Date();

    const sessions = await this.sessionsRepo.delete({ expiresAt: LessThan(now) });
    const phoneCodes = await this.phoneCodesRepo.delete({ expiresAt: LessThan(now) });

    await this.usersRepo
      .createQueryBuilder()
      .update(User)
      .set({ emailVerificationCode: null, emailVerificationExpiresAt: null })
      .where('email_verification_expires_at IS NOT NULL AND email_verification_expires_at < :now', { now })
      .execute();

    await this.usersRepo
      .createQueryBuilder()
      .update(User)
      .set({ resetTokenHash: null, resetTokenExpiresAt: null })
      .where('reset_token_expires_at IS NOT NULL AND reset_token_expires_at < :now', { now })
      .execute();

    // 过期登录锁定 → 重置失败计数
    await this.usersRepo
      .createQueryBuilder()
      .update(User)
      .set({ loginAttempts: 0, lockedUntil: null })
      .where('locked_until IS NOT NULL AND locked_until < :now', { now })
      .execute();

    // 已读通知保留期清理
    const retentionDays = this.configService.get<number>('NOTIFICATION_RETENTION_DAYS', 30);
    const cutoff = new Date(now.getTime() - retentionDays * 24 * 3600 * 1000);
    const notifications = await this.notificationsRepo.delete({
      isRead: true,
      createdAt: LessThan(cutoff),
    });

    // 0-B: expired tool-result bodies lose text only; hashes, sizes and flags stay.
    // 0-B：过期工具结果正文 → 只清文本与模型投影，保留哈希/大小/标记（「过期」≠「从未留存」）
    const expiredBodies = await this.toolResultBodies.expireBefore(now);

    this.logger.log(
      `清理过期数据完成: sessions=${sessions.affected ?? 0} phoneCodes=${phoneCodes.affected ?? 0} readNotifications=${notifications.affected ?? 0} expiredToolResultBodies=${expiredBodies}`,
    );
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async dailyStatsSnapshot() {
    const [users, events, todos, notifications] = await Promise.all([
      this.usersRepo.count(),
      this.eventsRepo.count(),
      this.todosRepo.count(),
      this.notificationsRepo.count(),
    ]);

    const body = `用户 ${users} · 事件 ${events} · 待办 ${todos} · 通知 ${notifications}`;
    this.logger.log(`每日统计快照: ${body}`);

    const admins = await this.usersRepo.find({ where: { role: UserRole.ADMIN } });
    for (const admin of admins) {
      await this.notificationsService.create({
        userId: admin.id,
        title: '每日平台快照',
        body,
        type: 'daily_snapshot',
      });
    }
  }

  /**
   * BA 异常行为基线：定时扫出异常 AI 行为并告警（docs/ai-behavior-baseline.spec.md）。
   *
   * 只**读**审计与副作用表；命中则落库（scan 内部）+ 通知管理员 + webhook。**不阻断任何动作**——
   * 本任务与门控完全分离，跑挂了也不影响 AI 能不能做事。
   * 10 分钟一轮，与扫描窗口（默认 10 分钟）同量级，相邻窗口之间不留大段空白。
   */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async scanAiBehaviorBaseline() {
    const alerts = await this.behaviorBaseline.scan();
    if (alerts.length === 0) return;

    const admins = await this.usersRepo.find({ where: { role: UserRole.ADMIN } });
    for (const alert of alerts) {
      const title = `AI 行为异常（${alert.rule}）`;
      for (const admin of admins) {
        await this.notificationsService.create({
          userId: admin.id,
          title,
          body: alert.detail,
          type: 'ai_anomaly_alert',
        });
      }
      // 对外通道：未配 ALERT_WEBHOOK_URL 时 sendAlert 自带静默跳过
      await this.alertWebhook.sendAlert(title, alert.detail, {
        rule: alert.rule,
        level: alert.level,
        subjectKind: alert.subjectKind,
        subjectId: alert.subjectId,
        conversationId: alert.conversationId ?? null,
      });
    }
  }

  /**
   * Audit-chain integrity patrol (HS-11 §22.10 debt 3). A fork or a tamper makes `verify` answer
   * `valid=false` **only when asked** — nothing announces it, and the broken chain silently poisons
   * every later write. This runs the two chain verdicts on a schedule and, on a break, raises the alarm
   * that otherwise never comes: admins (in-app) + the alert webhook. It belongs to the **Integrity**
   * item of the Trust/Audit box, not to APM — it reads the chains, it does not watch the process.
   *
   * **Edge-triggered**: it alerts on the transition **into** broken, not on every run — a chain that
   * stays broken would otherwise re-page every hour. State is in-memory, so a restart re-alerts once
   * while a chain is currently broken; that one reminder for a standing condition is the intent, not
   * a bug. A *failed check* (exception) is not a clean verdict: it is logged and leaves the last-state
   * untouched, so the true transition is still caught by a later good run.
   *
   * 审计链完整性巡检（HS-11 §22.10 债 3）。分叉或篡改会让 `verify` 在**被问到**时答 `valid=false`
   * ——没有任何东西会主动宣告它，而断掉的链会**静默污染其后的每一次写入**。本任务按期跑两条链的
   * 校验，断了就发出那个「本来不会来」的告警：管理员（站内）+ 告警 webhook。它属 Trust/Audit 那一格的
   * **Integrity** 项、不属 APM——它读的是链，不是进程。
   *
   * **边沿触发**：只在「转为断链」时告警、不是每轮都报——否则一条一直坏着的链会每小时刷一次。状态在
   * 内存里，故进程重启后若当前仍是断链会再告一次；对一种持续状态提醒一次是本意、不是缺陷。**校验失败**
   * （抛异常）不是干净结论：记一笔、且**不动**上轮状态，于是真正的「转断」仍会被之后那次成功的巡检抓到。
   */
  @Cron(CronExpression.EVERY_HOUR)
  async patrolAuditChainIntegrity(): Promise<void> {
    const checks: Array<{
      chain: 'ai' | 'operation';
      label: string;
      verify: () => Promise<{ valid: boolean; checked: number; brokenIndex?: number | null }>;
    }> = [
      { chain: 'ai', label: 'AI 审计链', verify: () => this.auditEvidence.verifyChain() },
      { chain: 'operation', label: '操作审计链', verify: () => this.operationAudit.verifyChain() },
    ];

    for (const { chain, label, verify } of checks) {
      let result: { valid: boolean; checked: number; brokenIndex?: number | null };
      try {
        result = await verify();
      } catch (err) {
        this.logger.error(`审计链巡检（${label}）校验失败：${(err as Error).message}`);
        continue;
      }

      const wasBroken = this._chainBroken.get(chain) ?? false;
      this._chainBroken.set(chain, !result.valid);
      if (result.valid || wasBroken) continue;

      const title = `审计哈希链完整性告警（${label}）`;
      const body = `第 ${result.brokenIndex ?? '?'} 行断链（已校验 ${result.checked} 行）——该链自此不再可信，需人工排查。`;
      this.logger.error(`[integrity] ${title}：${body}`);

      const admins = await this.usersRepo.find({ where: { role: UserRole.ADMIN } });
      for (const admin of admins) {
        await this.notificationsService.create({
          userId: admin.id,
          title,
          body,
          type: 'audit_chain_integrity_alert',
        });
      }
      // 对外通道：未配 ALERT_WEBHOOK_URL 时 sendAlert 自带静默跳过
      await this.alertWebhook.sendAlert(title, body, {
        chain,
        brokenIndex: result.brokenIndex ?? null,
        checked: result.checked,
      });
    }
  }
}
