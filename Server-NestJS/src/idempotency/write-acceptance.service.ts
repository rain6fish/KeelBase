// SPDX-License-Identifier: Apache-2.0

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WriteAcceptanceRow } from './entities/write-acceptance.entity';
import { isUniqueViolation } from '../governance-shared/services/effect-shared';

/**
 * R-11: the target-side answer to "was this key accepted, and did it run?".
 *
 * Three states come out of the same append-only history, and the difference between them is load-bearing
 * for a retry decision:
 *
 * - `not_accepted` — no `accepted` row exists, so no write carrying this key can have executed. This is
 *   the one reading that says "safe to send again", and it comes from the acceptance record itself.
 * - `executed` — the `completed` row exists; the write ran and its reference is on the row.
 * - `pending` / `failed` — the key was accepted but carries no completion. The write may still be running,
 *   or it broke. Neither is "did not happen", so neither may authorize a retry; the key is spent and a
 *   repeat is refused rather than re-executed.
 *
 * R-11：目标侧对「这个键受理过吗、跑过吗」的回答。
 *
 * 三种状态出自同一份只追加历史，且三者之别对重试决定至关重要：
 *
 * - `not_accepted` —— 没有 `accepted` 行，故携带该键的写不可能已执行。这是唯一能说「可以再发一次」的读数，
 *   而且它出自受理记录本身。
 * - `executed` —— `completed` 行在；写跑过，引用就在行上。
 * - `pending` / `failed` —— 键已受理却没有完成行。写可能仍在跑，也可能坏了。两者都不是「没发生」，
 *   故都不能授权重试；键已花掉，重复请求被拒绝而不是再执行一次。
 */
export type AcceptanceState = 'not_accepted' | 'pending' | 'executed' | 'failed';

export interface AcceptanceRecord {
  state: AcceptanceState;
  /** Oldest first — the order the events happened in. / 最早的在前 —— 事件发生的顺序。 */
  events: WriteAcceptanceRow[];
}

/** Everything that identifies the request a key was spent on. / 标识「键花在了哪次请求上」的全部字段。 */
export interface AcceptanceClaimContext {
  endpoint: string;
  actorUserId: string;
  requestHash: string;
}

/** The outcome appended after the handler returns (or throws). / 处理器返回（或抛出）之后追加的结局。 */
export interface AcceptanceCompletion {
  resultType: string | null;
  resultId: string | null;
  responseJson: string | null;
}

/**
 * Pure derivation, so the four states have one definition and a test can pin it without a database.
 *
 * 纯推导：四种状态只有一份定义，测试无需数据库即可钉住。
 */
export function acceptanceState(events: Array<{ event: string }>): AcceptanceState {
  if (events.length === 0) return 'not_accepted';
  if (events.some((e) => e.event === 'completed')) return 'executed';
  if (events.some((e) => e.event === 'failed')) return 'failed';
  return 'pending';
}

@Injectable()
export class WriteAcceptanceService {
  constructor(
    @InjectRepository(WriteAcceptanceRow)
    private readonly repo: Repository<WriteAcceptanceRow>,
  ) {}

  /**
   * Try to become the one execution for this key. `true` means this request owns the write and must run
   * it; `false` means another request already accepted the key (running, finished, or failed) and this
   * one must not run anything.
   *
   * The arbitration is the unique index, not a lock: whichever `accepted` insert wins, the other one
   * throws a driver-level unique violation. Any other error is rethrown — a broken database must not
   * read as "someone else has it".
   *
   * 尝试成为这个键的唯一一次执行。`true` 表示本请求拥有这次写、必须执行；`false` 表示别的请求已经受理了
   * 该键（在跑、已完成或已失败），本请求不得执行任何东西。
   *
   * 仲裁点是唯一索引而非锁：哪一条 `accepted` 插入赢了，另一条就抛驱动级唯一冲突。其余错误原样抛出 ——
   * 数据库坏了不能被读成「有人拿着它」。
   */
  async claim(key: string, context: AcceptanceClaimContext): Promise<boolean> {
    try {
      await this.repo.insert({
        idempotencyKey: key,
        event: 'accepted',
        endpoint: context.endpoint,
        actorUserId: context.actorUserId,
        requestHash: context.requestHash,
      });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }

  /** Append the `completed` event. Only the request that won `claim` reaches this. / 追加 `completed`。 */
  async complete(
    key: string,
    context: AcceptanceClaimContext,
    completion: AcceptanceCompletion,
  ): Promise<void> {
    await this.append(key, context, {
      event: 'completed',
      ...completion,
    });
  }

  /** Append the `failed` event with why. The key stays spent. / 追加 `failed` 并写明原因；键保持已花掉。 */
  async fail(key: string, context: AcceptanceClaimContext, reason: string): Promise<void> {
    await this.append(key, context, {
      event: 'failed',
      detail: reason.slice(0, 512),
    });
  }

  /** The whole history for a key, oldest first. / 某键的全部历史，最早的在前。 */
  async read(key: string): Promise<AcceptanceRecord> {
    const events = await this.repo.find({
      where: { idempotencyKey: key },
      order: { id: 'ASC' },
    });
    return { state: acceptanceState(events), events };
  }

  private async append(
    key: string,
    context: AcceptanceClaimContext,
    extra: Pick<WriteAcceptanceRow, 'event' | 'detail' | 'resultType' | 'resultId' | 'responseJson'>,
  ): Promise<void> {
    try {
      await this.repo.insert({
        idempotencyKey: key,
        endpoint: context.endpoint,
        actorUserId: context.actorUserId,
        requestHash: context.requestHash,
        ...extra,
      });
    } catch (err) {
      // The (key, event) constraint should make this unreachable for one execution; if it is reached,
      // the row already exists and the history is what it is. Never let a bookkeeping duplicate fail a
      // write that already happened.
      // (键, event) 约束下一次执行不该走到这里；真走到了，说明行已在、历史就是这样。已发生的写不能因为
      // 一次记账重复而失败。
      if (!isUniqueViolation(err)) throw err;
    }
  }
}
