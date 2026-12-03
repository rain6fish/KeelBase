// SPDX-License-Identifier: Apache-2.0

import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import { lastValueFrom, Observable, of } from 'rxjs';
import type { Request, Response } from 'express';
import { sortKeys } from '../common/canonical-json';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { IDEMPOTENT_WRITE_KEY, type IdempotentWriteOptions } from './idempotent-write.decorator';
import {
  WriteAcceptanceService,
  type AcceptanceClaimContext,
  type AcceptanceCompletion,
} from './write-acceptance.service';

/** Response header that tells a caller its request was answered from the record, not executed again. */
export const IDEMPOTENCY_REPLAYED_HEADER = 'Idempotency-Replayed';

/** `Idempotency-Key` is printable ASCII, non-empty, and short enough to store whole. / 键的形状。 */
const KEY_PATTERN = /^[\x21-\x7E]{1,200}$/;

/**
 * R-11: the inbound half of the `Idempotency-Key` contract (§6.6 of `docs/ai-agent.spec.md`).
 *
 * An outbound write already carries the ledger's action key; a target that honours it treats two
 * requests with the same key as **one operation**. This interceptor makes one of our own write endpoints
 * such a target:
 *
 * - **No header ⇒ no change.** Requests that never carried a key behave exactly as before.
 * - **The key is claimed before the handler runs**, by inserting the append-only `accepted` event. The
 *   insert is the arbitration — a second request with the same key loses on the unique constraint and
 *   never executes anything.
 * - **A repeat is answered from the record**: the stored first response for an identical request, a 409
 *   for a different one, a key still in flight, or a key whose one attempt failed. None of these re-runs
 *   the write.
 * - **A bookkeeping failure never turns a successful write into a failed one.** If the completion row
 *   cannot be appended, the caller still gets the write's response; the record then reads `pending`,
 *   which is the truthful state ("accepted, outcome not recorded") rather than a claim either way.
 *
 * Boundary, stated where it bites: Nest runs pipes *inside* `next.handle()`, so a request rejected by
 * validation has already spent its key. That is deliberate — the key identifies one operation, and a
 * corrected request is a different one.
 *
 * R-11：`Idempotency-Key` 契约的**入站**半边（`docs/ai-agent.spec.md` §6.6）。
 *
 * 出站写本就携带账本的 action key；认这个头的目标把同键的两次请求当作**同一次操作**。本拦截器让我们
 * 自己的一个写端点成为这样的目标：
 *
 * - **没带这个头 ⇒ 行为不变**。从未携带键的请求与以前完全一致。
 * - **处理器运行之前先认领键**，即插入只追加的 `accepted` 事件。这条插入就是仲裁 —— 携带同键的第二个
 *   请求在唯一约束上落败，什么也不会执行。
 * - **重复请求由记录作答**：同一请求返回存下的首次响应；不同请求、仍在途、唯一一次尝试已失败，一律 409。
 *   没有一种会重跑写。
 * - **记账失败绝不把一次成功的写变成失败的写**。完成行追加不进去时，调用方照样拿到写的响应；记录停在
 *   `pending`，那才是诚实的读数（「已受理、结局未记下」），而不是任何一侧的断言。
 *
 * 边界，说在它真起作用的地方：Nest 的管道在 `next.handle()` **内部**执行，故被校验拒掉的请求已经花掉了
 * 它的键。这是有意的 —— 键标识一次操作，改正后的请求是另一次。
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(
    private readonly acceptances: WriteAcceptanceService,
    private readonly reflector: Reflector,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: JwtPayload }>();
    const raw = request.headers['idempotency-key'];
    const key = Array.isArray(raw) ? raw[0] : raw;
    if (!key) return next.handle();
    if (!KEY_PATTERN.test(key)) {
      throw new BadRequestException(
        'Idempotency-Key must be 1–200 printable ASCII characters / Idempotency-Key 须为 1–200 个可打印 ASCII 字符',
      );
    }

    // An unattributed write has no owner to record against; the guarded routes this is attached to
    // always carry a user, so this is a pass-through rather than a second authorization rule.
    // 无主的写没有可记录的归属；本拦截器所挂的受守卫路由必有用户，故这里只透传，而不是另立一条授权规则。
    const userId = request.user?.sub;
    if (!userId) return next.handle();

    const endpoint = `${request.method} ${request.originalUrl.split('?')[0]}`;
    const requestHash = createHash('sha256')
      .update(`${endpoint}\n${JSON.stringify(sortKeys(request.body ?? {}))}`)
      .digest('hex');
    const claim: AcceptanceClaimContext = {
      endpoint,
      actorUserId: String(userId),
      requestHash,
    };

    const acquired = await this.acceptances.claim(key, claim);
    if (!acquired) return of(await this.replay(http.getResponse<Response>(), key, claim));

    let value: unknown;
    try {
      value = await lastValueFrom(next.handle());
    } catch (err) {
      await this.acceptances
        .fail(key, claim, (err as Error)?.message ?? String(err))
        .catch((bookkeeping: unknown) =>
          this.logger.error(`failed to record the failure of key ${key}: ${String(bookkeeping)}`),
        );
      throw err;
    }
    await this.acceptances
      .complete(key, claim, this.completionOf(value, context))
      .catch((bookkeeping: unknown) =>
        this.logger.error(`failed to record the completion of key ${key}: ${String(bookkeeping)}`),
      );
    return of(value);
  }

  /**
   * The key was already accepted. Answer from the record — never execute again.
   *
   * 键已被受理过。由记录作答 —— 绝不再执行。
   */
  private async replay(
    response: Response,
    key: string,
    claim: AcceptanceClaimContext,
  ): Promise<unknown> {
    const record = await this.acceptances.read(key);
    const accepted = record.events.find((e) => e.event === 'accepted');
    // The keys form one global space, so a colliding key can be *someone else's*. Replaying that
    // request's response to this caller would hand over another user's business object; a mismatch is
    // refused exactly like a different request.
    // 键空间是全局的，故撞上的键可能是**别人的**。把那次请求的响应回放给本调用者，等于交出另一个用户的
    // 业务对象；主体不符与「不同请求」同样拒绝。
    if (accepted && accepted.actorUserId !== claim.actorUserId) {
      throw new ConflictException(
        'This Idempotency-Key was already used by another actor / 该 Idempotency-Key 已被另一个主体使用',
      );
    }
    if (accepted && accepted.requestHash !== claim.requestHash) {
      throw new ConflictException(
        'This Idempotency-Key was already used for a different request / 该 Idempotency-Key 已用于另一个请求',
      );
    }
    if (record.state === 'executed') {
      const completed = record.events.find((e) => e.event === 'completed');
      response.setHeader(IDEMPOTENCY_REPLAYED_HEADER, 'true');
      if (completed?.responseJson) return JSON.parse(completed.responseJson) as unknown;
      // The snapshot is unavailable; the reference is still the truth of what happened.
      // 快照不可用；引用仍是「发生了什么」的真话。
      return { resultType: completed?.resultType ?? null, resultId: completed?.resultId ?? null };
    }
    if (record.state === 'pending') {
      throw new ConflictException(
        'A request with this Idempotency-Key is still in progress / 携带该 Idempotency-Key 的请求仍在进行中',
      );
    }
    const failure = record.events.find((e) => e.event === 'failed');
    throw new ConflictException(
      `The request with this Idempotency-Key failed and the key is spent${failure?.detail ? `: ${failure.detail}` : ''} / 该 Idempotency-Key 的请求已失败，键已用掉`,
    );
  }

  /** What the completion row records about the handler's return value. / 完成行记录处理器返回值的哪些部分。 */
  private completionOf(value: unknown, context: ExecutionContext): AcceptanceCompletion {
    const options = this.reflector.getAllAndOverride<IdempotentWriteOptions>(IDEMPOTENT_WRITE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : undefined;
    return {
      resultType: id === undefined ? null : (options?.resultType ?? null),
      resultId: id === undefined ? null : String(id),
      responseJson: value === undefined ? null : JSON.stringify(value),
    };
  }
}
