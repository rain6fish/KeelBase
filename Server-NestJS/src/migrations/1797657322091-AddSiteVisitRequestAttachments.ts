// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSiteVisitRequestAttachments1797657322091 implements MigrationInterface {
    name = 'AddSiteVisitRequestAttachments1797657322091'

    public async up(queryRunner: QueryRunner): Promise<void> {
        if (queryRunner.connection.options.type === 'postgres') {
            await queryRunner.query(`ALTER TABLE "site_visit_requests" ADD "attachments" text`);
            return;
        }
        await queryRunner.query(`DROP INDEX "IDX_d42ec070746dc91466f28fe7cc"`);
        await queryRunner.query(`CREATE TABLE "temporary_site_visit_requests" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar(200) NOT NULL, "visitDate" datetime, "note" text, "status" varchar(32) NOT NULL DEFAULT ('planned'), "customerId" integer, "user_id" integer, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "version" integer NOT NULL DEFAULT (1), "deleted_at" datetime, "attachments" text)`);
        await queryRunner.query(`INSERT INTO "temporary_site_visit_requests"("id", "title", "visitDate", "note", "status", "customerId", "user_id", "createdAt", "updatedAt", "version", "deleted_at") SELECT "id", "title", "visitDate", "note", "status", "customerId", "user_id", "createdAt", "updatedAt", "version", "deleted_at" FROM "site_visit_requests"`);
        await queryRunner.query(`DROP TABLE "site_visit_requests"`);
        await queryRunner.query(`ALTER TABLE "temporary_site_visit_requests" RENAME TO "site_visit_requests"`);
        await queryRunner.query(`CREATE INDEX "IDX_d42ec070746dc91466f28fe7cc" ON "site_visit_requests" ("user_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        if (queryRunner.connection.options.type === 'postgres') {
            await queryRunner.query(`ALTER TABLE "site_visit_requests" DROP COLUMN "attachments"`);
            return;
        }
        await queryRunner.query(`DROP INDEX "IDX_d42ec070746dc91466f28fe7cc"`);
        await queryRunner.query(`ALTER TABLE "site_visit_requests" RENAME TO "temporary_site_visit_requests"`);
        await queryRunner.query(`CREATE TABLE "site_visit_requests" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar(200) NOT NULL, "visitDate" datetime, "note" text, "status" varchar(32) NOT NULL DEFAULT ('planned'), "customerId" integer, "user_id" integer, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "version" integer NOT NULL DEFAULT (1), "deleted_at" datetime)`);
        await queryRunner.query(`INSERT INTO "site_visit_requests"("id", "title", "visitDate", "note", "status", "customerId", "user_id", "createdAt", "updatedAt", "version", "deleted_at") SELECT "id", "title", "visitDate", "note", "status", "customerId", "user_id", "createdAt", "updatedAt", "version", "deleted_at" FROM "temporary_site_visit_requests"`);
        await queryRunner.query(`DROP TABLE "temporary_site_visit_requests"`);
        await queryRunner.query(`CREATE INDEX "IDX_d42ec070746dc91466f28fe7cc" ON "site_visit_requests" ("user_id") `);
    }

}
