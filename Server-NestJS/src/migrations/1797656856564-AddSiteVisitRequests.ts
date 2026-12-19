import { MigrationInterface, QueryRunner } from "typeorm";

export class AddSiteVisitRequests1797656856564 implements MigrationInterface {
    name = 'AddSiteVisitRequests1797656856564'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "site_visit_requests" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar(200) NOT NULL, "visitDate" datetime, "note" text, "status" varchar(32) NOT NULL DEFAULT ('planned'), "customerId" integer, "user_id" integer, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "version" integer NOT NULL DEFAULT (1), "deleted_at" datetime)`);
        await queryRunner.query(`CREATE INDEX "IDX_d42ec070746dc91466f28fe7cc" ON "site_visit_requests" ("user_id") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_d42ec070746dc91466f28fe7cc"`);
        await queryRunner.query(`DROP TABLE "site_visit_requests"`);
    }

}
