// SPDX-License-Identifier: Apache-2.0

import { MigrationInterface, QueryRunner } from 'typeorm';
import { BackfillRow, deriveOutcome, deriveTool } from '../governance-shared/services/audit-outcome';
import { addColumnSql } from '../config/governance-migrations';

const TABLE = 'ai_audit_logs';

const COLUMNS = [
  { name: 'outcome', type: 'varchar', length: 32, nullable: true },
  { name: 'tool', type: 'varchar', length: 64, nullable: true },
] as const;

/**
 * `0002-BackfillAuditOutcomeTool` — the two columns and the values they should already hold, in one
 * migration.
 *
 * The baseline does not create `outcome` / `tool` on purpose. Adding the columns without filling them
 * looks harmless and is not: the report's rates are computed from the column, and the old text rule the
 * column replaced disagreed with it exactly where C-3 corrected that rule — so a reader switching over
 * would silently change the numbers rather than leave blanks. Owning both halves here means a
 * half-applied chain cannot produce the column without its values.
 *
 * The classification is **not** re-implemented: it calls the same `deriveOutcome` / `deriveTool` the
 * writers use (business rule, one source). Rows the rules cannot classify stay `NULL` — a failed tool
 * call and one held for approval are identical on disk, and neither is guessed into the other.
 *
 * `0002` —— 两列与它们本该已有的值，同一条迁移。基线刻意不建这两列：只加列不回填会**静默改掉**报表算出的
 * 率（列与它将取代的旧文本规则恰在 C-3 纠正处不一致）。分类**不另写一套**，复用写入侧的
 * `deriveOutcome` / `deriveTool`；推不出来的行保持 `NULL`，不猜。
 */
export class GovernanceBackfillAuditOutcomeTool1785000000002 implements MigrationInterface {
  name = 'GovernanceBackfillAuditOutcomeTool1785000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const dialect = queryRunner.connection.options.type === 'postgres' ? 'postgres' : 'sqlite';

    if (dialect === 'postgres') {
      for (const column of COLUMNS) {
        await queryRunner.query(addColumnSql(TABLE, column, dialect));
      }
    } else {
      const existing = new Set(
        ((await queryRunner.query(`PRAGMA table_info("${TABLE}")`)) as Array<{ name: string }>).map(
          (row) => row.name,
        ),
      );
      for (const column of COLUMNS) {
        if (existing.has(column.name)) continue;
        await queryRunner.query(addColumnSql(TABLE, column, dialect));
      }
    }

    const rows: Array<{
      id: number;
      action: string;
      detail: string | null;
      is_error: boolean | number | null;
      authorization: string | null;
    }> = await queryRunner.query(
      `SELECT "id", "action", "detail", "is_error", "authorization" FROM "${TABLE}" WHERE "outcome" IS NULL`,
    );

    const groups = new Map<string, { outcome: string | null; tool: string | null; ids: number[] }>();
    for (const row of rows) {
      const asRow: BackfillRow = {
        action: row.action,
        detail: row.detail,
        isError: row.is_error,
        authorization: row.authorization,
      };
      const outcome = deriveOutcome(asRow);
      const tool = deriveTool(asRow);
      const key = `${outcome ?? ''}\u0000${tool ?? ''}`;
      const group = groups.get(key) ?? { outcome, tool, ids: [] };
      group.ids.push(row.id);
      groups.set(key, group);
    }

    const placeholder = (n: number) => (dialect === 'postgres' ? `$${n}` : '?');
    for (const { outcome, tool, ids } of groups.values()) {
      // The unclassifiable group stays untouched rather than being written as NULL over NULL.
      if (outcome === null && tool === null) continue;
      // Chunked for the driver bind-parameter limits (SQLite 32766, PostgreSQL 65535).
      const CHUNK = 500;
      for (let offset = 0; offset < ids.length; offset += CHUNK) {
        const batch = ids.slice(offset, offset + CHUNK);
        const idPlaceholders = batch.map((_, i) => placeholder(i + 3)).join(',');
        await queryRunner.query(
          `UPDATE "${TABLE}" SET "outcome" = ${placeholder(1)}, "tool" = ${placeholder(2)} WHERE "id" IN (${idPlaceholders})`,
          [outcome, tool, ...batch],
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // The values are derived, so dropping the columns loses nothing `up()` cannot recompute.
    for (const column of COLUMNS) {
      await queryRunner.query(`ALTER TABLE "${TABLE}" DROP COLUMN "${column.name}"`);
    }
  }
}
