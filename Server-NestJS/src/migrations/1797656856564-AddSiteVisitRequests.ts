// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSiteVisitRequests1797656856564 implements MigrationInterface {
    name = 'AddSiteVisitRequests1797656856564'

    public async up(queryRunner: QueryRunner): Promise<void> {
        if (queryRunner.connection.options.type === 'postgres') {
            await queryRunner.query(`CREATE TABLE "site_visit_requests" ("id" SERIAL NOT NULL, "title" character varying(200) NOT NULL, "visitDate" TIMESTAMP, "note" text, "status" character varying(32) NOT NULL DEFAULT 'planned', "customerId" integer, "user_id" integer, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "version" integer NOT NULL DEFAULT 1, "deleted_at" TIMESTAMP, CONSTRAINT "PK_site_visit_requests" PRIMARY KEY ("id"))`);
            await queryRunner.query(`CREATE INDEX "IDX_d42ec070746dc91466f28fe7cc" ON "site_visit_requests"  ("user_id") `);
            return;
        }
        await queryRunner.query(`CREATE TABLE "site_visit_requests" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar(200) NOT NULL, "visitDate" datetime, "note" text, "status" varchar(32) NOT NULL DEFAULT ('planned'), "customerId" integer, "user_id" integer, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "version" integer NOT NULL DEFAULT (1), "deleted_at" datetime)`);
        await queryRunner.query(`CREATE INDEX "IDX_d42ec070746dc91466f28fe7cc" ON "site_visit_requests" ("user_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        if (queryRunner.connection.options.type === 'postgres') {
            await queryRunner.query(`DROP INDEX "public"."IDX_d42ec070746dc91466f28fe7cc"`);
            await queryRunner.query(`DROP TABLE "site_visit_requests"`);
            return;
        }
        await queryRunner.query(`DROP INDEX "IDX_d42ec070746dc91466f28fe7cc"`);
        await queryRunner.query(`DROP TABLE "site_visit_requests"`);
    }

}
