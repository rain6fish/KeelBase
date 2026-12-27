// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * R-26: the **count** a target disclosed for its retained history (`history.retainedCount`).
 *
 * Nullable with no default on purpose, the same reading as the `basis` column next to it: `NULL` means
 * "the target did not say" or "this row predates the column", and a default would stamp a value onto
 * every historical row — the very guess this column exists to keep out. There is no backfill: an
 * invented count would later be compared with a real one and read as records going missing.
 *
 * Integer, because it is a count of records, not a piece of prose. No index: nothing filters by it.
 *
 * Timestamp 1875000000000 is later than the newest existing migration (1874000000000). The filename
 * must not fall into another registered Postgres glob: the existing `*AddTargetStatusLookups*` needs
 * the trailing `s` (this name has none) and `*AddTargetStatusLookupBasis*` names another column, so
 * this migration is registered by its own exact substring.
 *
 * R-26：目标为它保留的历史披露的**条数**（`history.retainedCount`）。
 *
 * 有意可空、无默认，读法与旁边的 `basis` 列相同：`NULL` 表示「目标没说」或「该行早于本列」，而默认值会
 * 把值盖到每一行历史数据上 —— 正是本列要挡在外面的那次猜测。不回填：编出来的数日后会与真实的数比较，
 * 被读成「记录少了」。
 *
 * 存整数，因为它是记录条数，不是散文。不加索引：没有任何查询按本列过滤。
 *
 * 时间戳 1875000000000 晚于当前最新迁移（1874000000000）。文件名不得落进其它已注册的 Postgres 通配：
 * 既有 `*AddTargetStatusLookups*` 需要末尾的 `s`（本名没有），`*AddTargetStatusLookupBasis*` 说的是
 * 另一列，故本迁移按自己的精确子串注册。
 */
export class AddTargetStatusLookupRetainedCount1875000000000 implements MigrationInterface {
  name = 'AddTargetStatusLookupRetainedCount1875000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPg = queryRunner.connection.options.type === 'postgres';
    await queryRunner.query(
      isPg
        ? `ALTER TABLE "ai_target_status_lookups" ADD "retained_count" integer`
        : `ALTER TABLE "ai_target_status_lookups" ADD COLUMN "retained_count" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai_target_status_lookups" DROP COLUMN "retained_count"`);
  }
}
