// SPDX-License-Identifier: Apache-2.0

import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Observable, tap } from 'rxjs';
import { Request } from 'express';
import { OperationAuditService } from './operation-audit.service';
import { SKIP_AUDIT_KEY } from './skip-audit.decorator';
import { deriveFeature } from './feature-map';
import { deriveBusinessEvent } from './business-event';
import { APPROVAL_DECISIONS } from '../approval/approval-request.entity';
import { piiFieldsForEntity, resourceEntityFor } from './resource-routes';
import { isSensitiveKey, lowerKeySet, REDACTED, redactSensitive } from '../common/utils/mask';

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Named handles into the shared approval decision vocabulary (see `APPROVAL_DECISIONS`). */
/** 共享审批裁决词表的具名取值（见 `APPROVAL_DECISIONS`）。 */
const [APPROVED_DECISION, REJECTED_DECISION] = APPROVAL_DECISIONS;

/**
 * 全局操作审计拦截器：自动记录所有写方法（POST/PATCH/PUT/DELETE）。
 * 用 @SkipAudit() 排除特定端点；落库失败静默，不阻塞业务。
 */
@Injectable()
export class OperationAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(OperationAuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: OperationAuditService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return next.handle();

    const ctx = context.switchToHttp();
    const req = ctx.getRequest<Request>();
    const method = req.method.toUpperCase();
    if (!WRITE_METHODS.has(method)) return next.handle();

    const path = req.originalUrl || req.url;
    const user = (req as any).user;
    const userId = user?.sub ?? null;
    // R-21 (F-164): the JWT already carries the name, so snapshot it here rather than joining the
    // users table at read time — a later rename or deletion must not rewrite what history says.
    // R-21（F-164）：JWT 本来就带着用户名，在此定格即可，不必读时联 users 表 —— 日后的改名或删号
    // 不得改写历史显示的名字。
    const username = (user as { username?: string } | undefined)?.username ?? null;
    const targetId = this._extractTargetId(req.params);
    const feature = deriveFeature(method, path);
    // approval 审批动作（decide/review）业务事件细分（decision 需读 body）——优先于纯 path+method 派生，避免误记 Created
    const businessEvent = this._deriveApprovalBusinessEvent(path, method, req.body) ?? deriveBusinessEvent(path, method);

    // The resource's declared PII fields: used by both redaction points below.
    // 该资源声明的 PII 字段（按实体类名；无声明为空）——请求体与 changes 两处打码都用它。
    // 声明而不并入全局键集的原因见 `resource-routes.ts`：`name` 这种键到处都在。
    const entity = resourceEntityFor(path);
    const pii = piiFieldsForEntity(entity);

    // §internal.16 A-1 字段级 diff：PATCH/PUT + 可解析资源 → 执行前查 before（变更前状态）；查询失败降级 null
    let before: Record<string, unknown> | null = null;
    if (method === 'PATCH' || method === 'PUT') {
      if (entity && targetId) {
        try {
          const repo = this.dataSource.getRepository(entity);
          const row = await repo.findOne({ where: { id: Number(targetId) } } as any);
          if (row) before = this._snapshotForDiff(row);
        } catch {
          before = null;
        }
      }
    }

    return next.handle().pipe(
      tap(() => {
        const statusCode = ctx.getResponse().statusCode;
        const role = (user as { role?: string } | undefined)?.role ?? null;
        // G-1（§internal.17 ① G-1）：事件时点授权依据快照——「人类这条写凭什么允许/是否成」（CASL 角色作用域 + 行级由 handler 强制）；链外注解
        const authorization = JSON.stringify({
          allowed: statusCode < 400,
          role,
          basis: role === 'admin' ? 'casl:manage-all' : 'casl:own-scope(handler-enforced)',
          feature: feature.key ?? null,
          statusCode,
        });
        // C-4: this is the *operation* audit (`operation_audit_logs`, `OperationAuditEntry`), a table
        // of its own, not the AI audit — it has no `outcome`/`tool` columns, so the two AI attribution
        // columns do not apply here at all. Not a gap; a different row shape.
        // C-4：这是**操作**审计（`operation_audit_logs`、`OperationAuditEntry`），是另一张表、不是 AI
        // 审计 —— 它没有 `outcome`/`tool` 两列，故那两列 AI 归因列在这里根本用不上。不是缺口，是另一种
        // 行形状。
        // ACT-4 余项（2026-09-28）：落库仍**不阻塞响应** —— 这是有意的，且有两层理由：
        // ① 操作审计是尽力而为，不应让审计故障挡住业务写；② 写要过审计链的行锁
        //    （`operation-audit.service.ts` 的 `audit_chain_lock`），把它 await 进响应路径
        //    等于把**每个 REST 写**的吞吐绑在那一把行锁上。
        // 但**失败不再静默**：此前 `.catch(() => undefined)` 让「没写成」与「没发生过」同形，
        // 正是本仓反复立规矩要避免的那种失败（未知不得被断言成确定 / F-10d）。现在如实告警。
        // audit-fire-and-forget: 见上两条理由 —— 不 await 是**有意的**（链锁吞吐），
        // 且失败已改为可见；门禁（ACT-11 第 ① 道）要求这个标记。
        this.auditService.log({
          userId,
          username,
          action: this._deriveAction(method, path),
          method,
          path: path.split('?')[0],
          featureKey: feature.key,
          featureFallback: feature.fallback,
          targetId,
          requestBody: this._safeBody(req.body, pii),
          // §internal.16 A-1 字段级变更留痕：有 before → 真 diff（[{field,before,after}]）；无 before 退化记录 after 值
          changes: this._extractChanges(req.body, before, pii),
          businessEvent,
          authorization,
          ip: req.ip,
          userAgent: req.headers['user-agent'],
          statusCode,
        }).catch((err: Error) => {
          this.logger.warn(
            `[OperationAudit] 操作审计写入失败，该次 ${method} ${path.split('?')[0]} 将无审计行：${err?.message}`,
          );
        });
      }),
    );
  }

  /**
   * The before-snapshot's comparable fields (§internal.16 A-1): id/audit columns and nested objects
   * dropped, the rest kept **raw**.
   *
   * Masking is deliberately not done here — the diff has to compare raw values to tell whether a
   * field changed, and masked-then-compared makes an **unchanged** sensitive field differ from its
   * plaintext `after`, inventing a diff that carries the plain text. Masking happens on output in
   * `_extractChanges`, the one path that reaches the audit row.
   *
   * before 快照的可比字段（§internal.16 A-1）：排除 id/审计列与嵌套对象，其余**保留原值**。
   *
   * 这里刻意不打码。diff 必须拿原值判「变没变」—— 先打码再比较，一个**没变的**敏感字段会与明文的
   * after 不等，凭空产出一条 diff，而那条 diff 里恰好带着明文。打码改在 `_extractChanges` 输出时做，
   * 那是唯一落到审计行的出口。
   */
  private _snapshotForDiff(row: Record<string, unknown>): Record<string, unknown> {
    const SKIP = new Set(['id', 'createdAt', 'updatedAt', 'password', 'loginAttempts', 'lockedUntil', 'prevHash', 'hash']);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (SKIP.has(k) || v == null || typeof v === 'object') continue;
      out[k] = v;
    }
    return out;
  }

  private _extractTargetId(params: Record<string, unknown>): string | null {
    // 常见路径参数：/:id 或 /:id/xxx；取第一个数字/含 id 的参数
    if (!params) return null;
    const idKey = Object.keys(params).find((k) => k === 'id' || k.endsWith('Id'));
    const val = idKey ? params[idKey] : null;
    return val == null ? null : String(val);
  }

  private _deriveAction(method: string, path: string): string {
    const p = path.split('?')[0];
    if (p.endsWith('/auth/login')) return 'LOGIN';
    if (p.endsWith('/auth/logout')) return 'LOGOUT';
    if (p.endsWith('/upload')) return 'UPLOAD';
    // approval / my-requests 决策（decide/review）是业务决策而非资源创建——语义对齐（Approval 入审计）
    if (/(?:\/approval|\/my-requests)\/requests\/\d+\/(decide|review)$/.test(p)) {
      return p.endsWith('/decide') ? 'DECIDE' : 'REVIEW';
    }
    switch (method) {
      case 'POST':
        return 'CREATE';
      case 'PATCH':
      case 'PUT':
        return 'UPDATE';
      case 'DELETE':
        return 'DELETE';
      default:
        // WRITE_METHODS 过滤保证只有 POST/PATCH/PUT/DELETE 会走到这，default 防御性不可达
        /* istanbul ignore next */
        return method;
    }
  }

  /**
   * The approval business-event refinement: `decide` splits on `decision`, `review` is always
   * Reviewed. It reads the body, so the special case lives here rather than in the pure
   * path+method `deriveBusinessEvent`.
   *
   * The accepted values come from `APPROVAL_DECISIONS`, the same constant the DTO validates
   * against. They used to be spelled `approve`/`reject` here and in the tests while the wire
   * contract was `approved`/`rejected`, so every real decision fell through to Decided.
   *
   * approval 审批动作业务事件细分：decide 依 decision 分派；review 恒为 Reviewed。它要读 body，
   * 故特例留在本方法，不污染纯 path+method 的 deriveBusinessEvent。
   *
   * 取值来自 `APPROVAL_DECISIONS`——DTO 校验用的同一个常量。此前这里与测试写的是
   * `approve`/`reject`，而 wire 契约是 `approved`/`rejected` ⇒ 真实决策全部落进 Decided。
   */
  private _deriveApprovalBusinessEvent(path: string, method: string, body: unknown): string | null {
    if (method !== 'POST') return null;
    const p = path.split('?')[0];
    if (/(?:\/approval|\/my-requests)\/requests\/\d+\/decide$/.test(p)) {
      const decision = (body as { decision?: string } | null)?.decision;
      if (decision === APPROVED_DECISION) return 'ApprovalRequestApproved';
      if (decision === REJECTED_DECISION) return 'ApprovalRequestRejected';
      return 'ApprovalRequestDecided';
    }
    if (/(?:\/approval|\/my-requests)\/requests\/\d+\/review$/.test(p)) return 'ApprovalRequestReviewed';
    return null;
  }

  private _safeBody(body: unknown, pii: readonly string[] = []): string | null {
    if (body == null) return null;
    try {
      const json = typeof body === 'string' ? body : JSON.stringify(body);
      // 敏感字段打码（password/token 等）+ 该资源声明的 PII 字段，原则 1：审计不落明文个人数据
      return redactSensitive(json, pii);
    } catch {
      return null;
    }
  }

  /** A-1 字段级变更留痕：从请求体提取「变更字段 → after 值」，生成 [{ field, before, after }] JSON。before 精确值经实体快照增强，首增量标 null。 */
  private _extractChanges(
    body: unknown,
    before?: Record<string, unknown> | null,
    pii: readonly string[] = [],
  ): string | null {
    const extra = lowerKeySet(pii);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const SKIP = new Set(['password', 'refreshToken', 'createdAt', 'updatedAt', 'id']);
    const entries: Array<{ field: string; before: string | null; after: string }> = [];
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (SKIP.has(k)) continue;
      if (v == null || typeof v === 'object') continue; // 忽略 null/嵌套对象（首增量）
      const afterStr = String(v);
      const beforeVal = before?.[k];
      // A sensitive field leaves the fact that it changed, never its values: the change test uses
      // raw values, everything written into `changes` is [REDACTED].
      // 敏感字段留痕不留值：判「变没变」用原值，写进 changes 的一律 [REDACTED]。
      const shown = (s: string) => (isSensitiveKey(k, extra) ? REDACTED : s);
      // §internal.16 A-1：有 before → 仅变化字段（真 diff）；无 before → 记录 after 值（首增量）
      if (before !== null && before !== undefined && beforeVal !== undefined) {
        const beforeStr = String(beforeVal);
        if (beforeStr === afterStr) continue;
        entries.push({ field: k, before: shown(beforeStr), after: shown(afterStr) });
      } else {
        entries.push({ field: k, before: null, after: shown(afterStr) });
      }
    }
    if (!entries.length) return null;
    return JSON.stringify(entries);
  }
}
