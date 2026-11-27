// SPDX-License-Identifier: Apache-2.0

import { Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import { AiConfirmationRequest } from '../entities/ai-confirmation-request.entity';
import { AiToolSideEffect } from '../entities/ai-tool-side-effect.entity';
import { AiWriteClaim } from '../entities/ai-write-claim.entity';
import { revokeWindow } from '../../governance-core/revoke-staleness';
import { parseReleaseReadings } from '../../governance-core/release-readings';
import {
  AuditQueryService,
  type AiAuditLogWithUser,
  type AuditReaderContext,
} from './audit-query.service';
import { explainState, releaseRowState, settleRowState } from './audit-explanation-state';
import {
  ANSWER_AUTHORITY_HEADER,
  ANSWER_HEADERS,
  ANSWER_ROLE_HEADERS,
  productAuthorityCell,
  productExecutorLabel,
  productActionLabel,
  productAuthorizationLabel,
  productConfirmationResultLabel,
  productInitiatorLabel,
  productObjectCell,
  productObjectLabel,
  productResultCell,
  type ReadingKindFacts,
} from './audit-export-vocabulary';

export interface AnswerExportOptions {
  objectType?: string;
  objectId?: number;
  since?: Date;
  until?: Date;
  limit?: number;
  /**
   * R-16 / R-19: append the opt-in columns (Approver, Executor, Authority) to every row. Off by
   * default — the six answers are the product's fixed set; the roles and the authority are for a
   * caller who asks for them.
   *
   * R-16 / R-19：给每一行追加可选列（批准人、执行方、权限）。默认关 —— 六问是产品固定集合；角色与
   * 权限是给开口要的人。
   */
  includeRoles?: boolean;
}

/**
 * What a reader asks the export for: the six column headers (plus the opt-in columns when the
 * caller asks), one row of product words per record, and one plain sentence about whether anything
 * matched.
 *
 * 读者向导出要的东西：六个列头（调用方索取时再加可选列）、每条记录一行产品词，以及一句白话说明
 * 有没有匹配。
 */
export interface AnswerMatrix {
  headers: string[];
  rows: string[][];
  match: {
    objectType: string | null;
    objectId: number | null;
    since: string | null;
    until: string | null;
    count: number;
    found: boolean;
    truncated: boolean;
    statement: string;
  };
}

/**
 * The six answers, derived from structured columns only.
 *
 * <p>Each cell reads a column, not prose: the audit row's `createdAt`, `tool`, `outcome` and
 * `username` snapshot; the effect reached through the claim; the confirmation reached through the
 * claim's `authorizationRef`. `detail` / `errorMessage` are never parsed — that parsing is what the
 * answer set exists to remove. The result cell reuses `explainState`, the same derivation the
 * single-event explanation shows, so the two views cannot disagree. A release row adds the newest
 * reading's kind from the off-chain `releaseLookups` column, so a CSV taken away keeps the
 * current-state / receipt distinction R-1 introduced.
 *
 * <p><b>Bulk by construction.</b> The single-event explanation resolves one row at a time. This
 * export resolves claims, effects and confirmations in three `IN` queries for the whole page, so a
 * 500-row export is five queries rather than 500 × 4.
 *
 * 六问，只从结构化列推出。
 *
 * <p>每一格读的是一列，不是散文：审计行的 `createdAt` / `tool` / `outcome` / `username` 快照；经占位行
 * 到达的副作用行；经占位行 `authorizationRef` 到达的确认行。`detail` / `errorMessage` **从不解析**
 * —— 那正是本题集要消掉的解析。结果列复用 `explainState`，与单事件解释面同一处推导，故两个视图不会
 * 各说各的。释放行在结果列补上最新读数的种类（读自链外 `releaseLookups` 列），于是带走的一份 CSV
 * 仍保留 R-1 引入的「当前状态 / 收据」之分。
 *
 * <p><b>按批装配。</b> 单事件解释一行一行地解析；本导出对整页用三条 `IN` 查询取回占位行、副作用行与
 * 确认行，故 500 行导出是五次查询，而不是 500 × 4 次。
 */
@Injectable()
export class AuditAnswersService {
  constructor(
    private readonly auditQuery: AuditQueryService,
    @Optional()
    @InjectRepository(AiWriteClaim)
    private readonly claimsRepo?: Repository<AiWriteClaim>,
    @Optional()
    @InjectRepository(AiToolSideEffect)
    private readonly effectsRepo?: Repository<AiToolSideEffect>,
    @Optional()
    @InjectRepository(AiConfirmationRequest)
    private readonly confirmationsRepo?: Repository<AiConfirmationRequest>,
    @Optional()
    @InjectRepository(AiAuditLog)
    private readonly logsRepo?: Repository<AiAuditLog>,
  ) {}

  /**
   * Build the matrix. `ids` is the object index's answer and is applied **before** paging, so a
   * page never contains a record the object filter did not select.
   *
   * 组装矩阵。`ids` 是对象索引给出的答案，在**分页之前**施加，故一页里不会有对象筛选没选中的记录。
   */
  async export(
    options: AnswerExportOptions,
    ids: number[] | undefined,
    reader?: AuditReaderContext,
  ): Promise<AnswerMatrix> {
    const limit = options.limit ?? 500;
    // One extra row tells us whether the page was cut short without a second count query.
    // 多取一行即可判断这一页有没有被截断，不必再发一条计数查询。
    const fetched = await this.auditQuery.getLogs(
      {
        ids,
        since: options.since,
        until: options.until,
        limit: limit + 1,
      },
      reader,
    );
    const truncated = fetched.length > limit;
    const rows = truncated ? fetched.slice(0, limit) : fetched;

    // R-16: the role columns are read **directly from the table**, not through the list projection:
    // the projection's key set is bound to the contract schema (`ai-audit-log-row` v9,
    // `additionalProperties: false`), so surfacing new columns there would be a wire-contract
    // change. The export needs them only for its own optional columns, so it asks the table.
    //
    // R-16：角色列**直接读表**，不走列表投影 —— 投影的键集与契约 schema 绑定（v9，`additionalProperties:
    // false`），在那里透出新列就是 wire 契约变更。导出只为自己的可选列需要它们，故直接问表。
    // R-16 slice 2a: the trigger column is also needed by the fixed Initiated-by cell, so the role
    // read happens for every export; `includeRoles` only decides whether the opt-in cells (the two
    // roles and Authority) appear.
    // Old rows keep NULL here, and the label falls back to the source derivation it used before.
    // R-16 分段 2a：固定的发起人格也要 trigger 列，故每次导出都读角色；`includeRoles` 只决定是否多出
    // 可选格（两列角色与权限）。
    // 旧行在这里仍是 NULL，标签回落到此前使用的 source 推导。
    const roles = await this._loadRoleColumns(rows);
    const evidence = await this._loadEvidence(rows);

    const approverNames = await this._loadApproverNames(
      rows,
      evidence.claims,
      evidence.confirmations,
      roles,
    );
    const answers = rows.map((row) =>
      this._answer(
        row,
        { ...evidence, approverNames, roles },
        options.includeRoles === true,
      ),
    );

    return {
      headers: options.includeRoles
        ? [...ANSWER_HEADERS, ...ANSWER_ROLE_HEADERS, ANSWER_AUTHORITY_HEADER]
        : [...ANSWER_HEADERS],
      rows: answers,
      match: {
        objectType: options.objectType ?? null,
        objectId: options.objectId ?? null,
        since: options.since ? options.since.toISOString() : null,
        until: options.until ? options.until.toISOString() : null,
        count: answers.length,
        found: answers.length > 0,
        truncated,
        statement: this._statement(options, answers.length, truncated),
      },
    };
  }

  private async _loadEvidence(rows: AiAuditLogWithUser[]): Promise<{
    claims: Map<number, AiWriteClaim>;
    effects: Map<number, AiToolSideEffect>;
    confirmations: Map<string, AiConfirmationRequest>;
  }> {
    const claims = new Map<number, AiWriteClaim>();
    const effects = new Map<number, AiToolSideEffect>();
    const confirmations = new Map<string, AiConfirmationRequest>();
    if (rows.length === 0) return { claims, effects, confirmations };

    const claimRows = this.claimsRepo
      ? await this.claimsRepo.find({ where: { auditRowId: In(rows.map((r) => r.id)) } })
      : [];
    for (const claim of claimRows) {
      if (claim.auditRowId != null && !claims.has(claim.auditRowId)) {
        claims.set(claim.auditRowId, claim);
      }
    }

    const effectIds = [...new Set(claimRows.map((c) => c.effectId).filter((v): v is number => v != null))];
    if (effectIds.length && this.effectsRepo) {
      for (const effect of await this.effectsRepo.find({ where: { id: In(effectIds) } })) {
        effects.set(effect.id, effect);
      }
    }

    const tokens = [
      ...new Set(claimRows.map((c) => c.authorizationRef).filter((v): v is string => Boolean(v))),
    ];
    if (tokens.length && this.confirmationsRepo) {
      for (const confirmation of await this.confirmationsRepo.find({
        where: { token: In(tokens) },
      })) {
        confirmations.set(confirmation.token, confirmation);
      }
    }

    return { claims, effects, confirmations };
  }

  /**
   * The name behind each second approver, taken from the approver's own decision row in the same
   * conversation — the row `R4ApprovalService.decideApproval` writes with their username snapshot.
   * This is the derivation the single-event read face already uses, moved here in bulk so the export
   * and the read face cannot name the same approval differently. A confirmation whose decision row
   * is absent keeps no name: the cell then says the name was not recorded rather than guessing.
   *
   * 每位第二批准人的姓名，取自**同一会话**中批准人自己那条裁决行 —— 即
   * `R4ApprovalService.decideApproval` 带着其用户名快照写下的那一行。这与单事件读面用的是同一条推导，
   * 只是按批取回，故导出与读面不会把同一次批准叫成两个样子。裁决行不存在的确认没有姓名：那一格如实说
   * 未记录，而不去猜。
   */
  private async _loadApproverNames(
    rows: AiAuditLogWithUser[],
    claims: Map<number, AiWriteClaim>,
    confirmations: Map<string, AiConfirmationRequest>,
    roles?: Map<number, { triggerUserId: string | null; approverUserId: string | null; executorKind: string | null }>,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const wanted = new Set<string>();
    for (const row of rows) {
      const claim = claims.get(row.id);
      const confirmation =
        claim?.authorizationRef != null ? confirmations.get(claim.authorizationRef) : undefined;
      if (confirmation?.approverId && row.conversationId) {
        wanted.add(approverKey(row.conversationId, confirmation.approverId));
      }
      // R-16: an execution row names its approver in its own column; resolve that name from the
      // same decision-row snapshots instead of opening a second lookup path.
      // R-16：执行行把批准人写在自己的列上；用同一条快照查询解析名字，不开第二条路径。
      const roleApprover = roles?.get(row.id)?.approverUserId;
      if (roleApprover && row.conversationId) {
        wanted.add(approverKey(row.conversationId, roleApprover));
      }
    }
    if (wanted.size === 0 || !this.logsRepo) return names;

    const conversationIds = [...new Set([...wanted].map((key) => key.split('\u0000')[0]))];
    const approverIds = [...new Set([...wanted].map((key) => key.split('\u0000')[1]))];
    const decisionRows = await this.logsRepo.find({
      where: {
        conversationId: In(conversationIds),
        userId: In(approverIds),
        action: 'tool_confirmation',
      },
      select: { conversationId: true, userId: true, username: true },
    });
    for (const decision of decisionRows) {
      if (!decision.username || !decision.conversationId) continue;
      const key = approverKey(decision.conversationId, decision.userId);
      // The `IN × IN` query is a cross product: only pairs the page actually asked about count.
      // `IN × IN` 是一次笛卡尔积：只有本页真正问过的那几对算数。
      if (wanted.has(key) && !names.has(key)) names.set(key, decision.username);
    }
    return names;
  }

  private _answer(
    row: AiAuditLogWithUser,
    evidence: {
      claims: Map<number, AiWriteClaim>;
      effects: Map<number, AiToolSideEffect>;
      confirmations: Map<string, AiConfirmationRequest>;
      approverNames: Map<string, string>;
      roles?: Map<
        number,
        {
          triggerUserId: string | null;
          approverUserId: string | null;
          executorKind: string | null;
          executorAgentId: string | null;
        }
      >;
    },
    includeRoles: boolean = false,
  ): string[] {
    const claim = evidence.claims.get(row.id);
    const effect = claim?.effectId != null ? evidence.effects.get(claim.effectId) : undefined;
    const confirmation =
      claim?.authorizationRef != null
        ? evidence.confirmations.get(claim.authorizationRef)
        : undefined;

    // A release row records a decision, not a tool outcome — `releaseRowState` answers for it and
    // everything else keeps the one shared derivation.
    // 释放行记录的是决定、不是工具结局 —— 由 `releaseRowState` 作答，其余动作仍走那条唯一共享推导。
    const state =
      settleRowState(row) ??
      releaseRowState(row) ??
      explainState({
        outcome: row.outcome,
        isError: row.isError,
        confirmationStatus: confirmation?.status ?? null,
        revokeStatus: effect?.revokeStatus ?? null,
        revokeWindow: effect ? revokeWindow(effect.revokeStatus, effect.revokeAcknowledgedAt) : null,
      });

    const authorizationShape = parseAuthorizationShape(row.authorization);
    // A release row's evidence says what its answer was based on; the Result cell carries that kind
    // so the type travels with the file. Other actions have no copied reading.
    // 释放行的证据说明答案基于什么；结果列带上这个种类，于是它随文件一起被带走。其余动作没有拷贝读数。
    const reading =
      row.action === 'claim_release' ? parseReadingKinds(row.releaseLookups) : null;

    // F-147: the same instant as the Time cell, repeated inside the Result cell so a copied cell
    // cannot have "newest" read as "now".
    // F-147：与 Time 列同一时刻，在结果格内重复一次，使被单独复制的那一格不会把「最新」读成「现在」。
    const decidedAt = formatUtc(row.createdAt);
    // A confirmation row is a decision, so its Result cell says how the decision ended. `null` keeps
    // the shared derivation for the cases that have no decision word — an expired window answers
    // «Not executed», which is the fact worth keeping.
    // 确认行是一次决定，故结果格说决定是怎么收场的。`null` 沿用共享推导，覆盖没有决定词的那些情形
    // —— 窗口到期答「Not executed」，那个事实要留着。
    const confirmationResult =
      row.action === 'tool_confirmation'
        ? productConfirmationResultLabel(row.outcome)
        : null;
    return [
      decidedAt,
      productActionLabel(row.tool, row.action),
      confirmationResult ?? productResultCell(state, reading, reading ? decidedAt : undefined),
      productObjectCell(effect ? { resultType: effect.resultType, resultId: effect.resultId } : null),
      productAuthorizationLabel({
        confirmation: confirmation
          ? {
              status: confirmation.status,
              approverId: confirmation.approverId ?? null,
              approverName:
                confirmation.approverId && row.conversationId
                  ? (evidence.approverNames.get(
                      approverKey(row.conversationId, confirmation.approverId),
                    ) ?? null)
                  : null,
            }
          : null,
        // A confirmation that ended without executing has no claim to follow (the claim is created
        // on execution), so the row's own action + outcome are the authorization fact.
        // 未经执行就收场的确认没有可跟的占位行（占位行在执行时创建），故行自己的 action + outcome 就是
        // 那条授权事实。
        endedWithoutExecution: confirmationEnding(row),
        // A decision row names the person who signed it; whether they were the operator or a second
        // person is not on this row, so the cell claims no role.
        // 裁决行点名签下它的那个人；他是操作人本人还是第二个人不在这行上，故这一格不声称角色。
        decidedBy: decisionRecord(row),
        operatorName: row.username ?? null,
        denied: authorizationShape === 'denied',
        allowed: authorizationShape === 'allowed',
      }),
      productInitiatorLabel({
        username: row.username,
        userId: row.userId,
        action: row.action,
        agentId: row.agentId,
        // R-16 slice 2a: the recorded trigger wins; an old row (NULL) keeps the source derivation.
        // R-17: the recorded executor names a known automation job («Automated (expiry sweep)»).
        // R-16 分段 2a：记下的触发者优先；旧行（NULL）沿用 source 推导。
        // R-17：记录的执行方为已知自动化任务时，发起人格写出任务名。
        triggerUserId: evidence.roles?.get(row.id)?.triggerUserId ?? null,
        executorAgentId: evidence.roles?.get(row.id)?.executorAgentId ?? null,
        source: row.source,
      }),
      // R-16: the two role columns, only when asked for. The approver is a name resolved from the
      // snapshot on their own decision row; the executor is the kind written at the write side.
      // A missing name or kind says «Not recorded» rather than falling back to a derivation.
      //
      // R-16：两列角色，只在被索取时出现。批准人是从他自己裁决行上的快照解析出的姓名；执行方是写入侧
      // 写下的种类。缺名字或缺种类都说「Not recorded」，不退回任何推导。
      // R-19: the Authority column reads the revision frozen in this row's allow snapshot — not the
      // current policy, which may be a later revision.
      // R-19：权限列读这一行放行快照里冻结的修订号 —— 不读当前策略，它可能已经是更晚的一版。
      ...(includeRoles
        ? [
            this._approverCell(row, evidence.approverNames, evidence.roles),
            productExecutorLabel(evidence.roles?.get(row.id)?.executorKind ?? null),
            productAuthorityCell(row.authorization),
          ]
        : []),
    ];
  }

  private _approverCell(
    row: AiAuditLogWithUser,
    approverNames: Map<string, string>,
    roles?: Map<number, { triggerUserId: string | null; approverUserId: string | null; executorKind: string | null }>,
  ): string {
    const approverUserId = roles?.get(row.id)?.approverUserId ?? null;
    if (!approverUserId) return 'Not recorded';
    const key =
      row.conversationId != null ? approverKey(row.conversationId, approverUserId) : null;
    return (key ? approverNames.get(key) : undefined) ?? 'Not recorded';
  }

  /** R-16: the role columns for this page, one query, keyed by row id. / 本页角色列，一条查询，按行 id 索引。 */
  private async _loadRoleColumns(
    rows: AiAuditLogWithUser[],
  ): Promise<
    Map<
      number,
      {
        triggerUserId: string | null;
        approverUserId: string | null;
        executorKind: string | null;
        executorAgentId: string | null;
      }
    >
  > {
    const out = new Map<
      number,
      {
        triggerUserId: string | null;
        approverUserId: string | null;
        executorKind: string | null;
        executorAgentId: string | null;
      }
    >();
    if (!this.logsRepo || rows.length === 0) return out;
    const found = await this.logsRepo.find({
      where: { id: In(rows.map((r) => r.id)) },
      select: {
        id: true,
        triggerUserId: true,
        approverUserId: true,
        executorKind: true,
        // R-17: the job label reads this recorded executor id; the token itself never reaches the page.
        // R-17：任务名读这个记录下来的执行方 id；令牌本身绝不进页面。
        executorAgentId: true,
      },
    });
    for (const r of found) {
      out.set(r.id, {
        triggerUserId: r.triggerUserId ?? null,
        approverUserId: r.approverUserId ?? null,
        executorKind: r.executorKind ?? null,
        executorAgentId: r.executorAgentId ?? null,
      });
    }
    return out;
  }

  /**
   * The sentence a reader sees instead of an empty file. "No match" is an answer, so it is said in
   * words; a truncated page says so rather than looking complete.
   *
   * 读者看到的那句话 —— 代替一个空文件。「无匹配」是**答案**，所以用话说出来；被截断的一页也说出来，
   * 不让它看起来像完整的一页。
   */
  private _statement(
    options: AnswerExportOptions,
    count: number,
    truncated: boolean,
  ): string {
    const period = options.since || options.until ? ' in the selected period' : '';
    const subject =
      options.objectType && options.objectId != null
        ? ` for ${productObjectLabel(options.objectType)} #${options.objectId}`
        : '';
    const plural = (n: number) => (n === 1 ? 'record' : 'records');
    const head =
      count === 0
        ? `No matching records${subject}${period}.`
        : `${count} matching ${plural(count)}${subject}${period}.`;
    return truncated
      ? `${head} Showing the first ${options.limit ?? 500}; narrow the period or add an object.`
      : head;
  }
}

/**
 * `authorization` has two shapes and they mean opposite things: a JSON **array** is the deny
 * reasons (refused), a JSON **object** is the allow snapshot. Judged by shape, not by "non-empty"
 * — the same rule the `denied` list filter uses, so the two surfaces cannot disagree.
 *
 * `authorization` 有两种形状，意思相反：JSON **数组**是拒绝理由（被拒），JSON **对象**是放行快照。
 * 按**形状**判，不按「非空」判 —— 与列表 `denied` 滤器同一条规则，故两面不会各说各的。
 */
/**
 * One page can hold several approvals, and the same person may approve in more than one
 * conversation: the key is the pair, never the approver alone.
 *
 * 一页里可能有多笔批准，同一个人也可能在多个会话里批准：键取那一**对**，绝不只看批准人。
 */
function approverKey(conversationId: string, approverId: string): string {
  return `${conversationId}\u0000${approverId}`;
}

/**
 * The reading kinds a release row carries, read from the off-chain `releaseLookups` column as data —
 * never from `detail`. `null` when the column is absent (not a release row, or a refusal) or cannot
 * be read. A kind this vocabulary does not know is reported as `unknown`, never echoed.
 *
 * 释放行携带的读数种类，从链外 `releaseLookups` 列按数据读出 —— 绝不解析 `detail`。列缺席（非释放行，
 * 或一次拒绝）或读不出时为 `null`。本词表不认识的种类报 `unknown`，绝不原样回显。
 */
function parseReadingKinds(raw: string | null | undefined): ReadingKindFacts | null {
  const parsed = parseReleaseReadings(raw);
  if (!parsed) return null;
  return {
    latest: parsed.latest,
    askUnrecorded: parsed.askUnrecorded,
    // R-15: the statement the decision froze beside its copy, if any. The parser drops a malformed
    // or unknown-worded statement instead of echoing it; the cell then says «not recorded».
    // R-15：决定随拷贝冻结的陈述（若有）。解析器丢弃畸形或不认识的陈述而不回显；那一格便说「未记录」。
    warrant: parsed.warrant,
    applicability: parsed.applicability,
    resolvedAt: parsed.resolvedAt,
  };
}

/**
 * How a confirmation ended when no confirmation row is reachable from this row, read from the row's
 * own structured columns: the sweep's expiry row (`tool_confirmation` + `timeout`), the call that
 * never ran because the window closed (`tool_call` + `not_executed`), and the call a person said no
 * to (`tool_call` + `declined`). All three have no write claim — the claim is created on execution —
 * so the join is unavailable and the parked allow snapshot would otherwise answer «not required».
 * A `pending` call is absent on purpose: still waiting and decided-since are identical on that row.
 *
 * 这一行够不到确认行时，确认是如何收场的 —— 只读行自己的结构化列：清扫写的到期行
 * （`tool_confirmation` + `timeout`）、窗口关闭因此从未执行的调用（`tool_call` + `not_executed`）、
 * 以及被人拒绝的调用（`tool_call` + `declined`）。三者都没有占位行 —— 占位行在执行时才建 —— 故联表
 * 取不到，签发时的放行快照便会答「不需要」。`pending` 的调用有意不在其中：那一行上「仍在等」与
 * 「此后已被裁决」长得一模一样。
 */
/**
 * The decision a `tool_confirmation` row records, and who signed it: its structured `outcome` plus
 * the username snapshot the writer left on the row (the chat path gets it from the request's actor
 * context, R4's approver row carries theirs explicitly). The row does not say whether that person
 * was the operator or a second person — the joined answer on the call row is the only place that
 * distinction exists — so the caller names the decider without claiming a role.
 *
 * `tool_confirmation` 行记录的裁决，以及是谁签的：结构化 `outcome` 加上写入方留在行上的用户名快照
 * （对话路径取自请求级 actor 上下文，R4 的批准人行显式携带）。这一行不说那个人是操作人本人还是第二
 * 个人 —— 那个区分只存在于调用行的联表答案里 —— 故调用方点名裁决人，不声称角色。
 */
function decisionRecord(
  row: AiAuditLogWithUser,
): { outcome: 'approved' | 'declined'; name: string | null } | null {
  if (row.action !== 'tool_confirmation') return null;
  if (row.outcome !== 'approved' && row.outcome !== 'declined') return null;
  return { outcome: row.outcome, name: row.username ?? null };
}

function confirmationEnding(row: AiAuditLogWithUser): 'expired' | 'declined' | null {
  if (row.action === 'tool_confirmation' && row.outcome === 'timeout') return 'expired';
  if (row.action === 'tool_call' && row.outcome === 'not_executed') return 'expired';
  if (row.action === 'tool_call' && row.outcome === 'declined') return 'declined';
  return null;
}

function parseAuthorizationShape(raw: string | null | undefined): 'denied' | 'allowed' | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return 'denied';
    if (parsed && typeof parsed === 'object') return 'allowed';
    return null;
  } catch {
    return null;
  }
}

/**
 * A stored instant, read without guessing its zone.
 *
 * <p>SQLite raw reads hand back TypeORM's own storage form — a UTC wall clock with **no** zone
 * marker (`2026-11-05 10:30:00`). `new Date(...)` parses that as *local* time, so on a +08 machine
 * every exported time came out eight hours early (observed in the e2e, not theorised). The stored
 * convention is UTC, so a zone-less value is read as UTC; a value that carries a zone is left to
 * the runtime.
 *
 * 一个已存下的时刻，不去猜它的时区。
 *
 * <p>SQLite 的裸读交回的是 TypeORM 自己的存储形式 —— 一个**没有**时区标记的 UTC 墙钟
 * （`2026-11-05 10:30:00`）。`new Date(...)` 会把它当**本地时间**解析，于是在 +08 的机器上，每个导出
 * 时间都早了八小时（e2e 里实测到，不是推想）。存储约定是 UTC，故无时区的值按 UTC 读；自带时区的值
 * 交给运行时。
 */
function parseAuditInstant(value: string | Date): Date {
  if (value instanceof Date) return value;
  const text = String(value).trim();
  const zoneLess = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(text);
  return zoneLess ? new Date(`${zoneLess[1]}T${zoneLess[2]}${zoneLess[3] ?? ''}Z`) : new Date(text);
}

/** `YYYY-MM-DD HH:MM:SS UTC` — readable, and unambiguous about which clock it is. */
function formatUtc(value: string | Date): string {
  const date = parseAuditInstant(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`
  );
}
