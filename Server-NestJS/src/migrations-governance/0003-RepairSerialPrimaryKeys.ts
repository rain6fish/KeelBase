// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  GOVERNANCE_BASELINE_TABLES,
  dialectOf,
  repairPrimaryKeySql,
} from '../config/governance-migrations';

/**
 * `0003-RepairSerialPrimaryKeys` — give the six serial tables the primary key they were meant to have.
 *
 * `0001` used to emit `SERIAL` without `PRIMARY KEY` on PostgreSQL: the guard that keeps SQLite from
 * repeating its inline key swallowed PostgreSQL's too. The emitter is fixed, but
 * `CREATE TABLE IF NOT EXISTS` cannot repair a table that already exists without a key, so this
 * migration covers those databases. PostgreSQL only (SQLite's serial type carries the key inline) and
 * idempotent: `repairPrimaryKeySql` does nothing where a primary key is already present.
 *
 * `0003-RepairSerialPrimaryKeys` —— 给 6 张 serial 表补上本该有的主键。`0001` 过去在 PostgreSQL 上发
 * `SERIAL` 却不发 `PRIMARY KEY`（为 SQLite 防重复的守卫连 PG 的一起吞了）。发射器已修，但
 * `CREATE TABLE IF NOT EXISTS` 修不了已存在且无键的表，故本迁移覆盖这类库。仅 PostgreSQL
 * （SQLite 的 serial 类型自带主键）、幂等：已有主键的表在 `repairPrimaryKeySql` 里什么都不做。
 */
export class GovernanceRepairSerialPrimaryKeys1785000000003 implements MigrationInterface {
  name = 'GovernanceRepairSerialPrimaryKeys1785000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (dialectOf(queryRunner.connection.options.type) !== 'postgres') return;
    for (const table of GOVERNANCE_BASELINE_TABLES) {
      if (table.primaryKey !== 'serial') continue;
      await queryRunner.query(repairPrimaryKeySql(table));
    }
  }

  public async down(): Promise<void> {
    throw new Error(
      '0003-RepairSerialPrimaryKeys has no reverse: it cannot tell a key it added from one the table ' +
        'already had (0001 now creates it inline), and dropping the wrong one loses row identity.',
    );
  }
}
