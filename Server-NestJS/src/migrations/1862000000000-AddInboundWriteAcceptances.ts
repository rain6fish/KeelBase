// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-11 (F-144): the target-side acceptance record for inbound `Idempotency-Key` headers.
 *
 * KeelBase already sends the header on outbound writes; this table is the other half — what it keeps
 * about the keys **it** accepted. Append-only event rows (`accepted`, then `completed` or `failed`), so
 * "was this key accepted?" and "did it run?" are answered from history, and a status query can honestly
 * declare `basis=receipt`.
 *
 * The unique index on (`idempotency_key`, `event`) is also the concurrency arbiter: a second request with
 * the same key loses on it before it can execute the handler.
 *
 * **No chain concern by construction**: a new table cannot enter `_chainPayload`.
 *
 * Index names follow TypeORM's own scheme, so `migration:generate` against a Postgres database does not
 * want to rename them: `PK_` + sha1 table truncated to 27,
 * `IDX_` + sha1(`<table>_<columns>`) truncated to 26.
 * Timestamp 1862000000000 is later than the newest existing migration (1861000000000).
 *
 * R-11（F-144）：入站 `Idempotency-Key` 的目标侧受理记录。
 *
 * KeelBase 出站写本就发送这个头；本表是另一半 —— 它保留**自己**受理过的键。只追加的事件行（`accepted`，
 * 之后 `completed` 或 `failed`），于是「这个键受理过吗」「跑过吗」都读自历史，状态查询可以诚实地声明
 * `basis=receipt`。
 *
 * (`idempotency_key`, `event`) 上的唯一索引同时是并发仲裁点：携带同键的第二个请求在它上面落败，来不及
 * 执行处理器。
 *
 * **结构上不涉链**：新表进不了 `_chainPayload`。
 *
 * 索引名沿用 TypeORM 自己的口径，使 `migration:generate` 面对 Postgres 库时不想改名。
 */
export class AddInboundWriteAcceptances1862000000000 implements MigrationInterface {
  name = 'AddInboundWriteAcceptances1862000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    const q = (sql: string) => queryRunner.query(sql);

    if (isPg) {
      await q(
        `CREATE TABLE "inbound_write_acceptances" ("id" SERIAL NOT NULL, "idempotency_key" character varying(200) NOT NULL, "event" character varying(16) NOT NULL, "endpoint" character varying(255) NOT NULL, "actor_user_id" character varying(64) NOT NULL, "request_hash" character varying(64) NOT NULL, "result_type" character varying(64), "result_id" character varying(255), "response_json" text, "detail" character varying(512), "at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_5f8f72eeb363e3743321084378f" PRIMARY KEY ("id"))`,
      );
    } else {
      await q(
        `CREATE TABLE "inbound_write_acceptances" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "idempotency_key" varchar(200) NOT NULL, "event" varchar(16) NOT NULL, "endpoint" varchar(255) NOT NULL, "actor_user_id" varchar(64) NOT NULL, "request_hash" varchar(64) NOT NULL, "result_type" varchar(64), "result_id" varchar(255), "response_json" text, "detail" varchar(512), "at" datetime NOT NULL DEFAULT (datetime('now')))`,
      );
    }
    await q(
      `CREATE UNIQUE INDEX "IDX_088080ca55f7735e5b48085dde" ON "inbound_write_acceptances" ("idempotency_key", "event") `,
    );
    await q(
      `CREATE INDEX "IDX_452912592151d4c306f3855c6d" ON "inbound_write_acceptances" ("idempotency_key") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = (sql: string) => queryRunner.query(sql);
    await q(`DROP INDEX "IDX_452912592151d4c306f3855c6d"`);
    await q(`DROP INDEX "IDX_088080ca55f7735e5b48085dde"`);
    await q(`DROP TABLE "inbound_write_acceptances"`);
  }
}
