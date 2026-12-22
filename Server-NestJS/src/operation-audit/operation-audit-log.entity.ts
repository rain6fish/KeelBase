// SPDX-License-Identifier: Apache-2.0

import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  CreateDateColumn,
} from 'typeorm';

/**
 * 通用操作审计：记录用户增删改查等写操作（who/when/what）。
 * 由全局 OperationAuditInterceptor 自动写入。
 */
@Entity('operation_audit_logs')
@Index(['userId', 'createdAt'])
export class OperationAuditLog {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int', name: 'user_id', nullable: true })
  userId?: number | null;

  /**
   * R-21 (F-164): the editor's name as it was at write time. Read-time joining the users table let a
   * rename or deletion rewrite what history says, so the row carries its own snapshot and the join is
   * only a fallback for rows written before this column existed. Off-chain, like the other annotation
   * columns: it is display material, not a fact about the write itself.
   *
   * R-21（F-164）：写入当时的操作者用户名。读时联 users 表会让改名或删号改写历史，故本行自带快照，
   * 联表只作为本列存在之前那些旧行的退路。链外列，同其它注解列：它是展示材料，不是写操作本身的事实。
   */
  @Column({ type: 'varchar', length: 64, nullable: true })
  username?: string | null;

  @Column({ length: 32 })
  action!: string;

  @Column({ length: 8 })
  method!: string;

  @Column({ length: 255 })
  path!: string;

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'feature_key' })
  featureKey?: string | null;

  @Column({ type: 'varchar', length: 128, nullable: true, name: 'feature_fallback' })
  featureFallback?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true, name: 'target_id' })
  targetId?: string | null;

  @Column({ type: 'text', nullable: true, name: 'request_body' })
  requestBody?: string | null;

  /** A-1 字段级变更留痕（before/after diff）：JSON 数组 [{ field, before, after }]——「改了什么字段、从什么到什么」 */
  @Column({ type: 'text', nullable: true })
  changes?: string | null;

  /** A-1 业务事件归一化（如 CustomerUpdated / FollowupTaskCreated）——跨系统统一业务语言 */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'business_event' })
  businessEvent?: string | null;

  /** G-1（§internal.17 ① G-1）：事件时点授权依据快照（JSON：{allowed, role, basis, statusCode}）——REST 人类写「凭什么允许/是否成」；链外注解（不入 hash payload 防破链，对齐 changes/businessEvent） */
  @Column({ type: 'text', nullable: true })
  authorization?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip?: string | null;

  /** AU-3（§22.19 归因层）：访客标识（匿名，与账号无关）——区分共享演示账号下的不同访客。链外列（护栏③） */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'guest_id' })
  guestId?: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, name: 'user_agent' })
  userAgent?: string | null;

  @Column({ type: 'int', nullable: true, name: 'status_code' })
  statusCode?: number | null;

  /** HS-11 审计哈希链：前一条记录的 hash（首条为 null） */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'prev_hash' })
  prevHash?: string | null;

  /** HS-11 审计哈希链：本条内容 HMAC（防篡改可验证） */
  @Column({ type: 'varchar', length: 64, nullable: true, name: 'hash' })
  hash?: string | null;

  @CreateDateColumn()
  createdAt!: Date;
}
