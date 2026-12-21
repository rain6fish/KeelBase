// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-20 (F-163): the confirmation token as an exact join key on the audit row.
 *
 * The governance console keeps the token (the same UUID it uses) on its own decision record. The
 * business-side execution row did not store it, so readers fell back to approver id plus timestamp —
 * a pairing that is not unique and cannot be verified. This column records the token on the R4
 * decision row and on the execution row it releases. Additive, nullable and off-chain: no backfill
 * (old rows stay `NULL`), no change to the hash payload. The Postgres branch uses `IF NOT EXISTS`
 * so it is re-runnable against a database where the column was added by a pre-release build.
 *
 * R-20（F-163）：把确认 token 作为审计行上的精确连接键。
 *
 * 治理台在自己那份决定记录上保留这个 token（就是它自己用的那个 UUID）。业务侧的执行行此前不存它，
 * 读者只能按批准人 id 加时间戳配对 —— 既不唯一、也无法验证。本列在 R4 裁决行与它释放的执行行上
 * 记下 token。加性、可空、链外：不回填（旧行保持 `NULL`）、不改 hash payload。Postgres 分支带
 * `IF NOT EXISTS`，故对已由预发布构建加过列的库也能重跑。
 */
export class AddAuditConfirmationToken1873000000000 implements MigrationInterface {
  name = 'AddAuditConfirmationToken1873000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    if (isPg) {
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN IF NOT EXISTS "confirmation_token" character varying(64)`);
    } else {
      await q(`ALTER TABLE "ai_audit_logs" ADD COLUMN "confirmation_token" varchar(64)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    await q(
      isPg
        ? `ALTER TABLE "ai_audit_logs" DROP COLUMN IF EXISTS "confirmation_token"`
        : `ALTER TABLE "ai_audit_logs" DROP COLUMN "confirmation_token"`,
    );
  }
}
