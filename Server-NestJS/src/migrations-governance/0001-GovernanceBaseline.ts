// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  GOVERNANCE_BASELINE_TABLES,
  GOVERNANCE_INDEXES,
  addColumnSql,
  createIndexSql,
  createTableSql,
  dialectOf,
  seedChainLockSql,
} from '../config/governance-migrations';

/**
 * `0001-GovernanceBaseline` — the schema the governance console needs, in one re-runnable migration.
 *
 * It emits DDL by iterating `GOVERNANCE_BASELINE_TABLES` / `GOVERNANCE_INDEXES`, so the declaration and
 * the SQL cannot disagree. On a fresh database it creates the eight tables, their twelve index objects
 * and the lock row; on any other database every statement is a no-op that only fills in what is
 * missing:
 *
 * - PostgreSQL: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
 *   `ON CONFLICT DO NOTHING`.
 * - SQLite: `CREATE ... IF NOT EXISTS` for tables and indexes, but `ADD COLUMN` has no `IF NOT EXISTS`
 *   and raises on a duplicate column, so each column is checked against `PRAGMA table_info` first.
 *
 * `down()` refuses. The baseline may run on a database whose tables were created by something else
 * (`synchronize` on staging); it cannot tell those from its own, and dropping them would destroy data.
 *
 * `0001-GovernanceBaseline` —— 治理台所需 schema 的一条**可重复执行**迁移。它遍历常量发出 DDL（声明与
 * SQL 不会分叉）：新库建 8 张表、12 个索引对象与锁行，其它库则每条语句都是补缺的 no-op。SQLite 的
 * `ADD COLUMN` 没有 `IF NOT EXISTS` 且重复列会报错，故先查 `PRAGMA table_info`。`down()` **拒绝**：
 * 基线可能跑在由别的东西（staging 的 `synchronize`）建过表的库上，它分不清哪些是自己建的，删表即灾难。
 */
export class GovernanceBaseline1785000000001 implements MigrationInterface {
  name = 'GovernanceBaseline1785000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const dialect = dialectOf(queryRunner.connection.options.type);

    for (const table of GOVERNANCE_BASELINE_TABLES) {
      await queryRunner.query(createTableSql(table, dialect));
      if (dialect === 'postgres') {
        for (const column of table.columns) {
          await queryRunner.query(addColumnSql(table.table, column, dialect));
        }
        continue;
      }
      const existing = new Set(
        ((await queryRunner.query(`PRAGMA table_info("${table.table}")`)) as Array<{ name: string }>)
          .map((row) => row.name),
      );
      for (const column of table.columns) {
        if (existing.has(column.name)) continue;
        await queryRunner.query(addColumnSql(table.table, column, dialect));
      }
    }

    for (const index of GOVERNANCE_INDEXES) {
      await queryRunner.query(createIndexSql(index));
    }

    await queryRunner.query(seedChainLockSql(dialect));
  }

  public async down(): Promise<void> {
    throw new Error(
      '0001-GovernanceBaseline has no reverse: it may have run on a database whose tables were ' +
        'created elsewhere, so it cannot know which of them it owns. Restore from a backup instead.',
    );
  }
}
