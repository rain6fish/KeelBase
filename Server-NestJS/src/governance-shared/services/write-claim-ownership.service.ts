// SPDX-License-Identifier: Apache-2.0

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AiWriteClaim,
  WRITE_CLAIM_STATUS,
} from '../entities/ai-write-claim.entity';
import {
  AiWriteClaimOwnership,
  WRITE_CLAIM_OWNERSHIP_AUTHORITY,
  WRITE_CLAIM_OWNERSHIP_KIND,
} from '../entities/ai-write-claim-ownership.entity';
import type { ClaimOwnershipView } from './tool-effects.types';

/**
 * R-14 (F-150 / F-153 / F-154): the participant lifecycle of a write hold.
 *
 * The hold row already carries two facts that used to be one: the unresolved relation
 * (`decision_state`) and the restriction on its key (`status`). This service adds the third —
 * **who is accountable** — as its own transition, on its own append-only log.
 *
 * The boundaries this file keeps:
 * - Taking a relation up changes **nothing** about the relation or its restriction. It appends one
 *   event and stops. So does putting it down.
 * - What a take-up grants is **investigation** (`authority: 'investigate'`). A redo is not on
 *   offer: the restriction decides that, and only a release that permits a retry moves it.
 * - A relation whose execution has already settled or been released has nothing left to investigate
 *   (`not_claimable`). Putting a relation down is always allowed while someone holds it — a holder
 *   must be able to step out even after the ledger moved, or ownership would leak.
 *
 * Concurrent take-ups are two recorded events, not a silent merge: the newest is the holder, and
 * both actors are visible. A conflict here is visible, not lost.
 *
 * R-14（F-150 / F-153 / F-154）：写占位的参与者生命周期。
 *
 * 占位行已经承载了两件曾挤在一起的事实：未结关系（`decision_state`）与键上的限制（`status`）。
 * 本服务补上第三件 —— **谁负责** —— 它有自己的转移与自己的只追加日志。
 *
 * 本文件守住的边界：
 * - 接手对关系与限制**一字不动**：只追加一条事件，然后停下。放下同样。
 * - 接手授予的是**调查权**（`authority: 'investigate'`）。重做不在其中：那由限制决定，只有允许
 *   重试的释放才会移动它。
 * - 执行已落定或已释放的关系没有可接的调查（`not_claimable`）。放下则在有人持有时永远允许 ——
 *   持有者必须能在账本变动之后退出，否则归属会漏。
 *
 * 并发的接手是两条各记一笔的事件，不是静默合并：最新一条是持有者，两位行动人都看得见。冲突可见，不会丢。
 */
@Injectable()
export class WriteClaimOwnershipService {
  constructor(
    @InjectRepository(AiWriteClaim) private readonly claimsRepo: Repository<AiWriteClaim>,
    @InjectRepository(AiWriteClaimOwnership)
    private readonly eventsRepo: Repository<AiWriteClaimOwnership>,
  ) {}

  /**
   * Take the relation up. Refusals are by kind: `not_found` (no such hold), `not_claimable` (the
   * ledger resolved it — settled or released), `already_held` (someone is accountable already; the
   * current holder is named rather than overwritten).
   *
   * 接过关系。拒绝按种类报：`not_found`（没有这份占位）、`not_claimable`（账已结 —— 落定或释放）、
   * `already_held`（已有人负责；点名现任持有者，而不是覆盖）。
   */
  async takeUp(
    claimId: number,
    actor: { userId: string; username?: string },
    input: { note?: string } = {},
  ): Promise<ClaimOwnershipMutationResult> {
    const claim = await this.claimsRepo.findOne({ where: { id: claimId } });
    if (!claim) {
      return { outcome: 'not_found', claimId, toolName: null, ownership: null, eventId: null };
    }

    const current = this.view(await this.latest(claimId));
    if (claim.status !== WRITE_CLAIM_STATUS.CLAIMED) {
      return {
        outcome: 'not_claimable',
        claimId,
        toolName: claim.toolName,
        ownership: current,
        eventId: null,
      };
    }
    if (current.held) {
      return {
        outcome: 'already_held',
        claimId,
        toolName: claim.toolName,
        ownership: current,
        eventId: null,
      };
    }

    const event = await this.eventsRepo.save(
      this.eventsRepo.create({
        claimId,
        kind: WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP,
        authority: WRITE_CLAIM_OWNERSHIP_AUTHORITY.INVESTIGATE,
        actorUserId: actor.userId,
        actorUsername: actor.username ?? null,
        note: input.note ?? null,
        at: new Date(),
      }),
    );
    return {
      outcome: 'taken_up',
      claimId,
      toolName: claim.toolName,
      ownership: this.view(event),
      eventId: event.id,
    };
  }

  /**
   * Step out of the relation. The relation stays open and the key stays occupied — this moves the
   * participant and nothing else. A put-down with no holder is `not_held` and writes no event.
   *
   * 退出这个关系。关系仍然开着、键仍被占 —— 这只会移动参与者，别的都不动。无人持有时放下是
   * `not_held`，不写事件。
   */
  async putDown(
    claimId: number,
    actor: { userId: string; username?: string },
  ): Promise<ClaimOwnershipMutationResult> {
    const claim = await this.claimsRepo.findOne({ where: { id: claimId } });
    if (!claim) {
      return { outcome: 'not_found', claimId, toolName: null, ownership: null, eventId: null };
    }

    const current = this.view(await this.latest(claimId));
    if (!current.held) {
      return {
        outcome: 'not_held',
        claimId,
        toolName: claim.toolName,
        ownership: current,
        eventId: null,
      };
    }

    const event = await this.eventsRepo.save(
      this.eventsRepo.create({
        claimId,
        kind: WRITE_CLAIM_OWNERSHIP_KIND.PUT_DOWN,
        authority: null,
        actorUserId: actor.userId,
        actorUsername: actor.username ?? null,
        note: null,
        at: new Date(),
      }),
    );
    return {
      outcome: 'put_down',
      claimId,
      toolName: claim.toolName,
      // A put-down ends the holding: the view is built from the event, not from the row's fields.
      // 放下结束了持有：视图由这条事件推出，不读行上的字段。
      ownership: this.view(event),
      eventId: event.id,
    };
  }

  /** The newest participant event, or `null`. / 最新一条参与者事件，或 `null`。 */
  private latest(claimId: number): Promise<AiWriteClaimOwnership | null> {
    return this.eventsRepo.findOne({
      where: { claimId },
      order: { at: 'DESC', id: 'DESC' },
    });
  }

  /**
   * The reading a single event yields. A put-down (or no event at all) is **nobody holds it**, said
   * out loud; a take-up names the holder and what it grants. `authority` is read from the event and
   * never filled in: a row without one does not grant investigation by inference.
   *
   * 单条事件给出的读数。放下（或根本没有事件）就是**无人持有**，明说出来；接手点名持有者与授予。
   * `authority` 读自事件、绝不补值：没有它的行不会因推断而授予调查权。
   */
  private view(event: AiWriteClaimOwnership | null): ClaimOwnershipView {
    if (!event || event.kind !== WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP) {
      return {
        held: false,
        ownerUserId: null,
        ownerUsername: null,
        since: null,
        authority: null,
      };
    }
    return {
      held: true,
      ownerUserId: event.actorUserId,
      ownerUsername: event.actorUsername ?? null,
      since: event.at.toISOString(),
      authority: (event.authority as ClaimOwnershipView['authority']) ?? null,
    };
  }
}

export interface ClaimOwnershipMutationResult {
  outcome: 'taken_up' | 'put_down' | 'not_found' | 'not_claimable' | 'already_held' | 'not_held';
  claimId: number;
  toolName: string | null;
  /**
   * The relation's ownership **after** the call. `null` only when there is no such hold — "nobody
   * holds it" is `held: false`, a reading, not a missing value.
   *
   * 调用之后关系的归属。只有占位不存在时为 `null` ——「无人持有」是 `held: false`，是读数，不是缺值。
   */
  ownership: ClaimOwnershipView | null;
  /** The event this call appended; `null` on every refusal (a refusal appends nothing). / 本次追加的事件；所有拒绝均为 `null`。 */
  eventId: number | null;
}
