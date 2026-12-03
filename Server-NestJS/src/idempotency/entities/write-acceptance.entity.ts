// SPDX-License-Identifier: Apache-2.0

import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * R-11: **one row per event about an accepted `Idempotency-Key`** — the target-side record this service
 * keeps about the writes it received.
 *
 * Append-only by construction. A key produces an `accepted` row before the write runs, then one
 * `completed` or `failed` row; nothing is updated and nothing is deleted. That is what lets the status
 * answer be read from history rather than from a mutable snapshot: "was this key accepted?" is
 * `accepted` exists, and "did it run?" is `completed` exists. A row that is later corrected would erase
 * the very thing an auditor is asking about.
 *
 * The unique index on (`idempotency_key`, `event`) is also the concurrency arbiter: two requests
 * carrying the same key race to insert their `accepted` row, and the second insert fails on the
 * constraint — the loser can therefore never execute the handler a second time, without any locking
 * primitive or in-process mutex.
 *
 * `request_hash` binds the key to one request. A retry of the same operation hashes to the same value
 * and is replayed; the same key with a different body is a different operation and is refused rather
 * than served a result that was never computed for it.
 *
 * R-11：**每个已受理 `Idempotency-Key` 的每个事件一行** —— 本服务为收到的写保留的目标侧记录。
 *
 * 结构上只追加：一个键在写执行**之前**留下 `accepted` 行，之后一行 `completed` 或 `failed`；没有更新、
 * 没有删除。正因如此，状态答案读自历史而不是可变快照：「这个键受理过吗」= `accepted` 存在；「跑过吗」
 * = `completed` 存在。事后改写一行，会抹掉审计者正在追问的那件事本身。
 *
 * (`idempotency_key`, `event`) 上的唯一索引同时是并发仲裁点：两个携带同一键的请求争着插入自己的
 * `accepted` 行，后到者在约束上失败 —— 于是输家不可能再执行一次处理器，无需任何锁原语或进程内互斥。
 *
 * `request_hash` 把键绑到一次请求：同一操作的重试哈希相同、被回放；同键不同请求体是另一次操作，被拒绝，
 * 而不是被塞一个从未为它算过的结果。
 */
@Index(['idempotencyKey', 'event'], { unique: true })
@Index(['idempotencyKey'])
@Entity('inbound_write_acceptances')
export class WriteAcceptanceRow {
  @PrimaryGeneratedColumn()
  id!: number;

  /** The inbound `Idempotency-Key` header value. / 入站 `Idempotency-Key` 头的值。 */
  @Column({ length: 200, name: 'idempotency_key' })
  idempotencyKey!: string;

  /**
   * `accepted` | `completed` | `failed`. Explicit `varchar` because a TS union reflects as `Object`,
   * which sqlite refuses.
   *
   * `accepted` | `completed` | `failed`。显式 `varchar`：TS 联合类型会被反射成 `Object`，sqlite 拒绝。
   */
  @Column({ type: 'varchar', length: 16 })
  event!: string;

  /** The first-party endpoint that received the key — `POST /api/v1/todos`. / 收到该键的本方端点。 */
  @Column({ length: 255 })
  endpoint!: string;

  /** The authenticated user the write belongs to. / 这次写归属的已认证用户。 */
  @Column({ length: 64, name: 'actor_user_id' })
  actorUserId!: string;

  /** sha256 of method + path + canonical body — what the key was spent on. / 键花在了什么上。 */
  @Column({ length: 64, name: 'request_hash' })
  requestHash!: string;

  /** The business object the write produced (`todo`), on the `completed` row only. / 写产出的业务对象。 */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'result_type' })
  resultType?: string | null;

  /** The object's id, as the first response carried it. / 对象的 id，与首次响应一致。 */
  @Column({ type: 'varchar', length: 255, nullable: true, name: 'result_id' })
  resultId?: string | null;

  /**
   * The first response, kept verbatim so a retry can be answered without re-running anything. Internal:
   * the read faces project the reference (`resultType`/`resultId`), not this column.
   *
   * 首次响应原样保留，使重试无需重跑即可作答。内部列：读面只投影 `resultType`/`resultId`，不暴露正文。
   */
  @Column({ type: 'text', nullable: true, name: 'response_json' })
  responseJson?: string | null;

  /** Why the write failed, on the `failed` row only. / 写为何失败（仅 `failed` 行）。 */
  @Column({ type: 'varchar', length: 512, nullable: true })
  detail?: string | null;

  @CreateDateColumn({ name: 'at' })
  at!: Date;
}
