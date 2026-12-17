// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-16 (F-158) 2b: the executor's identity and the row's owner as columns of their own.
 *
 * Slice 1 (`1871000000000`) added `trigger_user_id`, `approver_user_id` and `executor_kind`. This
 * migration adds the remaining two roles: `executor_agent_id` (the agent / key / scheduler that
 * carried the row out) and `owner_user_id` (the read-scope owner, written equal to `user_id` on new
 * rows). Both are additive, nullable and off-chain: no backfill, no change to the hash payload.
 * The Postgres branch uses `IF NOT EXISTS` so the migration is re-runnable against a database where
 * the columns were added by a pre-release build.
 *
 * R-16（F-158）2b：执行方身份与行归属各自成列。
 *
 * 第一段（`1871000000000`）已加 `trigger_user_id`、`approver_user_id`、`executor_kind`。本迁移补齐余下
 * 两个角色：`executor_agent_id`（执行这一行的 agent / key / 调度器）与 `owner_user_id`（读取范围的归属；
 * 新行与 `user_id` 同值）。两列均为加性、可空、链外：不回填、不改 hash payload。Postgres 分支带
 * `IF NOT EXISTS`，故对已由预发布构建加过列的库也能重跑。
 */
export class AddAuditRoleIdentityColumns1872000000000 implements MigrationInterface {
  name = 'AddAuditRoleIdentityColumns1872000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    if (isPg) {
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN IF NOT EXISTS "executor_agent_id" character varying(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN IF NOT EXISTS "owner_user_id" character varying(64)`);
    } else {
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "executor_agent_id" varchar(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "owner_user_id" varchar(64)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    const isPg = queryRunner.connection.options.type === 'postgres';
    const drop = (col: string) =>
      q(isPg ? `ALTER TABLE "ai_audit_logs" DROP COLUMN IF EXISTS "${col}"` : `ALTER TABLE "ai_audit_logs" DROP COLUMN "${col}"`);
    await drop('owner_user_id');
    await drop('executor_agent_id');
  }
}
