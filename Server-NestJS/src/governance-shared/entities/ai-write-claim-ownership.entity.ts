// SPDX-License-Identifier: Apache-2.0

import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * R-14: the participant lifecycle of a write hold, as an **append-only event log**.
 *
 * The hold row answers two questions today — the unresolved relation (`status` / `decision_state`)
 * and the restriction on its key (`status`). It carried the third one, who is involved, only in an
 * audit row written by whoever released it, and nothing at all for who is working the case now.
 *
 * Ownership is derived from these events rather than stored beside `status`: the latest event says
 * whether the relation is held and by whom, and both take-up and put-down keep their own history.
 * One fact, one place — a `owner_user_id` column would be a second copy of the latest event, and the
 * two could disagree.
 *
 * What a take-up grants is **investigation** (`authority`), never a redo: the redo right is governed
 * by the restriction, and taking the relation up moves nothing about it (`claimWrite` still refuses).
 *
 * R-14：写占位的**参与者**生命周期，以只追加的事件记录。
 *
 * 占位行今天回答两件事 —— 未结关系（`status` / `decision_state`）与键上的限制（`status`）。第三件
 * 「谁在管」此前只活在释放者写的那条审计行里，而「此刻谁在跟进」则完全没有记录。
 *
 * 归属从这些事件推出，不另存到 `status` 旁边：最近一条事件说关系是否被持有、被谁持有，接手与放下
 * 各自留下历史。**同一事实只住一处** —— 再加一个 `owner_user_id` 列就是最近事件的第二份拷贝，两者
 * 可能互相矛盾。
 *
 * 接手授予的是**调查权**（`authority`），绝不是重做：重做权由限制决定，而接手对限制一字不动
 *（`claimWrite` 仍然拒绝）。
 */
@Entity('ai_write_claim_ownership_events')
@Index(['claimId'])
export class AiWriteClaimOwnership {
  @PrimaryGeneratedColumn()
  id!: number;

  /** The hold this event is about (`ai_write_claims.id`). */
  @Column({ type: 'integer', name: 'claim_id' })
  claimId!: number;

  /** `take-up` | `put-down` — see `WRITE_CLAIM_OWNERSHIP_KIND`. / 见 `WRITE_CLAIM_OWNERSHIP_KIND`。 */
  @Column({ length: 16 })
  kind!: string;

  /**
   * What this event grants. `investigate` on a take-up; absent on a put-down, which grants nothing.
   *
   * 这次事件授予什么。接手时为 `investigate`；放下事件为空 —— 它不授予任何东西。
   */
  @Column({ type: 'varchar', length: 32, nullable: true })
  authority?: string | null;

  /** Who took the relation up or put it down. / 接手或放下的人。 */
  @Column({ length: 64, name: 'actor_user_id' })
  actorUserId!: string;

  /**
   * The actor's username **at the time**, when the caller had one. A snapshot, not a join: the
   * export must name the person even after the account is renamed.
   *
   * 当时的用户名，调用方有则记。这是**快照**、不是联接：账号改名之后，记录仍要点得出这个人。
   */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'actor_username' })
  actorUsername?: string | null;

  /** Optional note from the actor. / 可选的说明。 */
  @Column({ type: 'varchar', length: 512, nullable: true })
  note?: string | null;

  @Column({ type: Date, name: 'at' })
  at!: Date;
}

/** The two participant transitions. / 参与者的两种转移。 */
export const WRITE_CLAIM_OWNERSHIP_KIND = {
  /** Someone takes the relation up — accountable for investigating it. / 有人接过关系，负责调查。 */
  TAKE_UP: 'take-up',
  /** The holder steps out; the relation stays open. / 持有者退出；关系仍然存在。 */
  PUT_DOWN: 'put-down',
} as const;

export type WriteClaimOwnershipKind =
  (typeof WRITE_CLAIM_OWNERSHIP_KIND)[keyof typeof WRITE_CLAIM_OWNERSHIP_KIND];

/**
 * What ownership can grant. `investigate` is the only value: a redo is not a participant right — it
 * is governed by the restriction and can only be opened by a release that permits a retry.
 *
 * 归属能授予什么。只有 `investigate` 一个取值：重做不是参与者的权利 —— 它由限制决定，只能由一次
 * 允许重试的释放打开。
 */
export const WRITE_CLAIM_OWNERSHIP_AUTHORITY = {
  INVESTIGATE: 'investigate',
} as const;

export type WriteClaimOwnershipAuthority =
  (typeof WRITE_CLAIM_OWNERSHIP_AUTHORITY)[keyof typeof WRITE_CLAIM_OWNERSHIP_AUTHORITY];
