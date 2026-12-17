// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-16 (F-158): the four roles of one audit row, written rather than inferred.
 *
 * `userId` stays the record owner — it is the read-scope predicate, so it cannot be moved. These
 * three columns carry the rest: who asked (`trigger_user_id`), who approved
 * (`approver_user_id`, now on the execution row too), and what executed it (`executor_kind`:
 * `person` / `agent` / `service` / `scheduler`). All three are **off-chain**: they do not enter the
 * hash payload, the same stance as `outcome` / `tool` / `ip`. Old rows stay `NULL` — not backfilled,
 * because the writers never recorded the facts and inventing them is the very error this fixes.
 *
 * R-16（F-158）：一行审计记录的四个角色，写下来而不是推断。
 *
 * `userId` 仍是记录归属 —— 它是读取范围的谓词，挪不动。其余三件由这三列承载：谁要求的
 * （`trigger_user_id`）、谁批准的（`approver_user_id`，执行行上也写）、什么执行的
 * （`executor_kind`：`person` / `agent` / `service` / `scheduler`）。三列都是**链外**：不入 hash
 * payload，与 `outcome` / `tool` / `ip` 同一立场。旧行保持 `NULL` —— 不回填，因为写入点当时没记下这些
 * 事实，把它们编出来正是本条要修的那个错误。
 */
export class AddAuditRoleColumns1871000000000 implements MigrationInterface {
  name = 'AddAuditRoleColumns1871000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    if (isPg) {
      await q(`ALTER TABLE "ai_audit_logs" ADD "trigger_user_id" character varying(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD "approver_user_id" character varying(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD "executor_kind" character varying(16)`);
    } else {
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "trigger_user_id" varchar(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "approver_user_id" varchar(64)`);
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "executor_kind" varchar(16)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    const drop = (col: string) =>
      q(isPg ? `ALTER TABLE "ai_audit_logs" DROP COLUMN "${col}"` : `ALTER TABLE "ai_audit_logs" DROP COLUMN "${col}"`);
    await drop('executor_kind');
    await drop('approver_user_id');
    await drop('trigger_user_id');
  }
}
