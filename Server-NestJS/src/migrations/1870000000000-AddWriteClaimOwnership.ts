// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-14 (F-150 / F-153 / F-154): the third lifecycle of a write hold — who is involved.
 *
 * Append-only participant events (`take-up`, `put-down`). The current owner is derived from the
 * latest row rather than stored on `ai_write_claims`, so the relation's unresolved state, the key's
 * restriction and its participant stay three facts in three places and cannot overwrite each other.
 *
 * Index names follow TypeORM's own scheme so `migration:generate` against Postgres does not want to
 * rename them: `PK_` + sha1(table) truncated to 27, `IDX_` + sha1(`<table>_<column>`) truncated to 26.
 *
 * R-14（F-150 / F-153 / F-154）：写占位的第三条生命周期 —— 谁在参与。
 *
 * 只追加的参与者事件（`take-up`、`put-down`）。当前归属从最近一行推出，不存到 `ai_write_claims`
 * 上，于是关系的未结态、键上的限制与参与者是三处三件事，不会互相覆盖。
 *
 * 索引名沿用 TypeORM 自己的口径，使 `migration:generate` 面对 Postgres 库时不想改名。
 */
export class AddWriteClaimOwnership1870000000000 implements MigrationInterface {
  name = 'AddWriteClaimOwnership1870000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);

    if (isPg) {
      await q(
        `CREATE TABLE "ai_write_claim_ownership_events" ("id" SERIAL NOT NULL, "claim_id" integer NOT NULL, "kind" character varying(16) NOT NULL, "authority" character varying(32), "actor_user_id" character varying(64) NOT NULL, "actor_username" character varying(64), "note" character varying(512), "at" TIMESTAMP NOT NULL, CONSTRAINT "PK_2a9d5ab5687eecae0a1ce9ba357" PRIMARY KEY ("id"))`,
      );
    } else {
      await q(
        `CREATE TABLE "ai_write_claim_ownership_events" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "claim_id" integer NOT NULL, "kind" varchar(16) NOT NULL, "authority" varchar(32), "actor_user_id" varchar(64) NOT NULL, "actor_username" varchar(64), "note" varchar(512), "at" datetime NOT NULL)`,
      );
    }
    await q(
      `CREATE INDEX "IDX_c1202f97a1e11212f0cfba395a" ON "ai_write_claim_ownership_events" ("claim_id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`DROP INDEX "IDX_c1202f97a1e11212f0cfba395a"`);
    await q(`DROP TABLE "ai_write_claim_ownership_events"`);
  }
}
