// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-21 (F-164): snapshot the editor's name on the operation-audit row.
 *
 * The list read face resolved `username` by joining the users table, so renaming or deleting an
 * account rewrote what history showed. This column records the name the JWT carried at write time.
 * Additive, nullable and off-chain: no backfill (old rows stay `NULL`, and the read face keeps the
 * join as their fallback), no change to the hash payload. The Postgres branch uses `IF NOT EXISTS`
 * so it is re-runnable against a database where the column was added by a pre-release build.
 *
 * R-21（F-164）：在操作审计行上定格操作者用户名。
 *
 * 列表读面此前靠联 users 表得出 `username`，于是改名或删号会改写历史显示的内容。本列记下写入当时
 * JWT 所带的用户名。加性、可空、链外：不回填（旧行保持 `NULL`，读面保留联查作为它们的退路），
 * 不改 hash payload。Postgres 分支带 `IF NOT EXISTS`，故对已由预发布构建加过列的库也能重跑。
 */
export class AddOperationAuditUsername1874000000000 implements MigrationInterface {
  name = 'AddOperationAuditUsername1874000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    if (isPg) {
      await q(`ALTER TABLE "operation_audit_logs" ADD COLUMN IF NOT EXISTS "username" character varying(64)`);
    } else {
      await q(`ALTER TABLE "operation_audit_logs" ADD COLUMN "username" varchar(64)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);
    await q(
      isPg
        ? `ALTER TABLE "operation_audit_logs" DROP COLUMN IF EXISTS "username"`
        : `ALTER TABLE "operation_audit_logs" DROP COLUMN "username"`,
    );
  }
}
