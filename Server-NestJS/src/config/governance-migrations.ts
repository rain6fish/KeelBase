// SPDX-License-Identifier: Apache-2.0

/**
 * The governance database's own migration chain — single source of truth.
 *
 * Why this file exists: the governance console runs on its own `GovernanceDataSource`, registering the
 * same eight entity classes as the business side, but it had no migrations. A fresh production database
 * got zero tables while the health endpoint answered `{ok:true}`; an existing one never received a
 * release's new columns and failed at query time (`relation/column does not exist`). The baseline
 * below is the shape those eight tables must have, emitted by `0001-GovernanceBaseline` by iterating
 * this constant, so the declaration and the DDL cannot drift apart.
 *
 * The column set was generated once from the entity metadata and then reviewed by hand against the
 * business migrations that actually created these tables. Two rules follow from that review:
 *
 * - Names are **database names** (`databaseName`), never property names: raw SQL does not see
 *   `@Column({ name: 'is_error' })`. A migration that wrote `"isError"` failed loudly, and this file
 *   must not repeat it.
 * - Types are **semantic**, not the driver-dependent strings metadata reports. The four time columns
 *   of `ai_confirmation_requests` take `timestamp` or `datetime` depending on `DB_TYPE` at import
 *   time; storing that string would make the baseline's meaning depend on where it was generated.
 *
 * 治理库自有迁移链的**单一权威源**。基线由实体 metadata 生成一次、人工逐列对照业务建表迁移审过，
 * `0001` 遍历本常量发出 DDL，声明与 SQL 因此不会分叉。列名一律 `databaseName`；类型存**语义类型**，
 * 不照抄随 `DB_TYPE` 变化的 metadata 字符串。
 */

export type GovernanceColumnType =
  | 'serial'
  | 'integer'
  | 'varchar'
  | 'text'
  | 'boolean'
  | 'timestamp';

export interface GovernanceColumnSpec {
  readonly name: string;
  readonly type: GovernanceColumnType;
  readonly length?: number;
  readonly nullable: boolean;
  readonly default?: string | number | boolean;
  /** `@PrimaryColumn()` / serial primary key. */
  readonly primary?: boolean;
  /** `@CreateDateColumn` / `@UpdateDateColumn`: `now()` in PostgreSQL, `datetime('now')` in SQLite. */
  readonly now?: boolean;
}

export interface GovernanceTableSpec {
  readonly table: string;
  readonly primaryKey: 'serial' | 'integer';
  readonly columns: readonly GovernanceColumnSpec[];
}

export interface GovernanceIndexSpec {
  readonly name: string;
  readonly table: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export interface GovernanceMigrationSpec {
  readonly file: string;
  readonly migration: string;
  /** Columns this migration adds and backfills; the guard reads them (baseline owns none here). */
  readonly columns?: Readonly<Record<string, readonly string[]>>;
}

const col = (
  name: string,
  type: GovernanceColumnType,
  nullable: boolean,
  extra: Partial<GovernanceColumnSpec> = {},
): GovernanceColumnSpec => ({ name, type, nullable, ...extra });

/**
 * The eight tables, in the entity order of `GovernanceDataSource`.
 *
 * `outcome` / `tool` are deliberately absent: `0002` owns them together with their backfill, so a
 * column has exactly one owner and "add column + fill it" cannot be split. That is why the baseline
 * has 115 columns and the chain ends at the entities' 117.
 *
 * 八张表。`outcome` / `tool` **刻意不在基线**：由 `0002` 连同回填一起拥有，故每一列只有一个负责人，
 * 「加列」与「补值」不可分离。故基线 115 列，链条终点 117 列。
 */
export const GOVERNANCE_BASELINE_TABLES: readonly GovernanceTableSpec[] = [
  {
    table: 'ai_audit_logs',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('user_id', 'varchar', false),
      col('conversation_id', 'varchar', true),
      col('username', 'varchar', true, { length: 64 }),
      col('action', 'varchar', false, { length: 32 }),
      col('detail', 'text', true),
      col('model', 'text', true),
      col('provider', 'varchar', true, { length: 64 }),
      col('agent_id', 'varchar', true),
      col('session_id', 'varchar', true),
      col('parent_action_id', 'varchar', true, { length: 64 }),
      col('caller_agent_id', 'varchar', true, { length: 64 }),
      col('delegation_context', 'varchar', true, { length: 512 }),
      col('business_intent', 'varchar', true, { length: 255 }),
      col('source', 'varchar', true, { length: 32 }),
      col('trigger_user_id', 'varchar', true, { length: 64 }),
      col('approver_user_id', 'varchar', true, { length: 64 }),
      col('executor_kind', 'varchar', true, { length: 16 }),
      col('executor_agent_id', 'varchar', true, { length: 64 }),
      col('owner_user_id', 'varchar', true, { length: 64 }),
      col('ip', 'varchar', true, { length: 45 }),
      col('guest_id', 'varchar', true, { length: 64 }),
      col('device_id', 'varchar', true, { length: 64 }),
      col('write_claim_id', 'integer', true),
      col('confirmation_token', 'varchar', true, { length: 64 }),
      col('prompt_tokens', 'integer', true),
      col('completion_tokens', 'integer', true),
      col('duration_ms', 'integer', true),
      col('is_error', 'boolean', false, { default: false }),
      col('error_message', 'text', true),
      col('authorization', 'text', true),
      col('tool_args', 'text', true),
      col('business_event', 'varchar', true, { length: 64 }),
      col('release_lookups', 'text', true),
      col('evidence', 'text', true),
      col('feedback', 'varchar', true, { length: 16 }),
      col('feedback_note', 'text', true),
      col('prev_hash', 'varchar', true, { length: 64 }),
      col('hash', 'varchar', true, { length: 64 }),
      col('payload_version', 'integer', true),
      col('createdAt', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'ai_daily_usage',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('user_id', 'varchar', false),
      col('usage_date', 'varchar', false, { length: 10 }),
      col('count', 'integer', false, { default: 0 }),
    ],
  },
  {
    table: 'ai_tool_side_effects',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('idempotency_key', 'varchar', false, { length: 64 }),
      col('user_id', 'varchar', false),
      col('conversation_id', 'varchar', true),
      col('run_id', 'varchar', true, { length: 64 }),
      col('tool_name', 'varchar', false, { length: 64 }),
      col('args_hash', 'varchar', false, { length: 64 }),
      col('result_type', 'varchar', false, { length: 64 }),
      col('result_id', 'integer', false),
      col('before_snapshot', 'text', true),
      col('after_snapshot', 'text', true),
      col('prev_hash', 'varchar', true, { length: 64 }),
      col('hash', 'varchar', true, { length: 64 }),
      col('revoke_class', 'varchar', true, { length: 32 }),
      col('revoke_status', 'varchar', true, { length: 32 }),
      col('compensation_group', 'varchar', true, { length: 64 }),
      col('parent_effect_id', 'integer', true),
      col('revoke_dispute', 'text', true),
      col('revoke_requested_at', 'timestamp', true),
      col('revoke_acknowledged_at', 'timestamp', true),
      col('identity_incomplete', 'boolean', false, { default: false }),
      col('identity_incomplete_reason', 'varchar', true, { length: 32 }),
      col('revoke_claimed_by', 'varchar', true, { length: 64 }),
      col('revoke_claimed_at', 'timestamp', true),
      col('agent_id', 'varchar', true, { length: 64 }),
      col('undeclared_writes', 'text', true),
      col('revoke_comparability', 'text', true),
      col('possible_duplicate', 'text', true),
      col('created_at', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'ai_agents',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('name', 'varchar', false, { length: 100 }),
      col('owner_id', 'integer', true),
      col('purpose', 'varchar', true, { length: 255 }),
      col('capabilities', 'text', true),
      col('trust_level', 'varchar', false, { length: 8, default: 'R1' }),
      col('description', 'varchar', true, { length: 255 }),
      col('createdAt', 'timestamp', false, { now: true }),
      col('updatedAt', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'ai_confirmation_requests',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('token', 'varchar', false, { length: 64 }),
      col('tool_name', 'varchar', false, { length: 64 }),
      col('args', 'text', false),
      col('operator_id', 'varchar', false),
      col('conversation_id', 'varchar', true),
      col('audience', 'varchar', true, { length: 64 }),
      col('risk_level', 'varchar', false, { length: 4 }),
      col('status', 'varchar', false, { length: 16, default: 'pending' }),
      col('kind', 'varchar', true, { length: 16, default: 'single' }),
      col('run_items', 'text', true),
      col('approver_id', 'varchar', true),
      col('decided_at', 'timestamp', true),
      col('execution_claimed_at', 'timestamp', true),
      col('executed_at', 'timestamp', true),
      col('execution_error', 'text', true),
      col('expires_at', 'timestamp', true),
      col('render_hash', 'varchar', true, { length: 64 }),
      col('render_version', 'varchar', true, { length: 64 }),
      col('authorization', 'text', true),
      col('created_at', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'ai_governance_policy',
    primaryKey: 'integer',
    columns: [
      col('id', 'integer', false, { primary: true }),
      col('value', 'text', false),
      col('updated_at', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'ai_governance_policy_history',
    primaryKey: 'serial',
    columns: [
      col('id', 'serial', false, { primary: true }),
      col('revision', 'varchar', false, { length: 16 }),
      col('value', 'text', false),
      col('applied_at', 'timestamp', false),
      col('created_at', 'timestamp', false, { now: true }),
    ],
  },
  {
    table: 'audit_chain_lock',
    primaryKey: 'integer',
    columns: [
      col('id', 'integer', false, { primary: true }),
      col('holder', 'varchar', true, { length: 64 }),
      col('touched_at', 'timestamp', false, { now: true }),
    ],
  },
];

/**
 * Twelve index objects — four unique, eight plain. They are created separately from the tables, so an
 * existing table gains uniqueness too; inline constraints would only apply to a freshly created one.
 *
 * 十二个索引对象（4 唯一 + 8 普通），建列之后统一创建，既有表也能补上唯一性。
 */
export const GOVERNANCE_INDEXES: readonly GovernanceIndexSpec[] = [
  { name: 'IDX_99dd9a25b4dee7a727982809b7', table: 'ai_audit_logs', columns: ['conversation_id'], unique: false },
  { name: 'IDX_4ecf882f40e45cf9a917e2d93b', table: 'ai_audit_logs', columns: ['user_id', 'createdAt'], unique: false },
  { name: 'UQ_3891edf7df68cc11ab7fe370bdf', table: 'ai_daily_usage', columns: ['user_id', 'usage_date'], unique: true },
  { name: 'IDX_3891edf7df68cc11ab7fe370bd', table: 'ai_daily_usage', columns: ['user_id', 'usage_date'], unique: false },
  { name: 'UQ_57d49869d1eb32fe96b40fa6b69', table: 'ai_tool_side_effects', columns: ['idempotency_key'], unique: true },
  { name: 'IDX_ai_tool_side_effects_compensation_group', table: 'ai_tool_side_effects', columns: ['compensation_group'], unique: false },
  { name: 'IDX_a7fd30a8bc01dcc1cc89f63d83', table: 'ai_tool_side_effects', columns: ['conversation_id'], unique: false },
  { name: 'UQ_ai_agents_name', table: 'ai_agents', columns: ['name'], unique: true },
  { name: 'UQ_2d2d4748c94dd7ffb6a4f541226', table: 'ai_confirmation_requests', columns: ['token'], unique: true },
  { name: 'IDX_0501628d59ad564c9e738f4ca2', table: 'ai_confirmation_requests', columns: ['status', 'created_at'], unique: false },
  { name: 'IDX_gph_revision', table: 'ai_governance_policy_history', columns: ['revision'], unique: false },
  { name: 'IDX_gph_applied_at', table: 'ai_governance_policy_history', columns: ['applied_at'], unique: false },
];

/**
 * Ordered chain. `file` and `migration` must stay paired: the runner records the class `name`, while
 * the file basename is what a directory scan sees. `columns` is what the guard reads.
 *
 * `migration` must satisfy TypeORM's naming contract: the class `name` (what TypeORM both validates
 * and records in `migrations.name`) has to end in 13 digits. The chain therefore keeps its `NNNN-`
 * file ordinals for readability and carries the timestamp in the class name, from a fixed governance
 * block (`1785000000000 + ordinal`) that sits below the business chain's base (`1785800000000`), so
 * the two can never interleave even if a table were shared. Ordering comes from the timestamp, not
 * the filename. See `governance-migrations.spec.ts` for the assertion that pins this.
 *
 * 有序清单：`file`/`migration` 成对；`columns` 供守卫读取。`migration` 必须满足 TypeORM 的命名约定
 * —— 类名（TypeORM 既校验又写入 `migrations.name` 的那个字符串）末 13 位须为数字。链条保留可读的
 * `NNNN-` 文件序号，时间戳放进类名，取自固定治理段（`1785000000000 + 序号`），低于业务链基址
 * （`1785800000000`），故即便共用一张表也不会交错。排序按时间戳，不按文件名。
 */
export const GOVERNANCE_MIGRATIONS: readonly GovernanceMigrationSpec[] = [
  { file: '0001-GovernanceBaseline', migration: 'GovernanceBaseline1785000000001' },
  {
    file: '0002-BackfillAuditOutcomeTool',
    migration: 'GovernanceBackfillAuditOutcomeTool1785000000002',
    columns: { ai_audit_logs: ['outcome', 'tool'] },
  },
  { file: '0003-RepairSerialPrimaryKeys', migration: 'GovernanceRepairSerialPrimaryKeys1785000000003' },
];

export type GovernanceDialect = 'postgres' | 'sqlite';

export function dialectOf(type: string): GovernanceDialect {
  return type === 'postgres' ? 'postgres' : 'sqlite';
}

function sqlType(column: GovernanceColumnSpec, dialect: GovernanceDialect): string {
  switch (column.type) {
    case 'serial':
      return dialect === 'postgres' ? 'SERIAL' : 'integer PRIMARY KEY AUTOINCREMENT';
    case 'integer':
      return 'integer';
    case 'varchar':
      return dialect === 'postgres'
        ? column.length === undefined ? 'character varying' : `character varying(${column.length})`
        : column.length === undefined ? 'varchar' : `varchar(${column.length})`;
    case 'text':
      return 'text';
    case 'boolean':
      return 'boolean';
    case 'timestamp':
      return dialect === 'postgres' ? 'TIMESTAMP' : 'datetime';
  }
}

function defaultSql(column: GovernanceColumnSpec, dialect: GovernanceDialect): string | null {
  if (column.now) {
    // SQLite needs the parentheses around a non-constant default; PostgreSQL takes the bare call.
    return dialect === 'postgres' ? 'now()' : "(datetime('now'))";
  }
  if (column.default === undefined) return null;
  if (typeof column.default === 'boolean') {
    return dialect === 'postgres' ? String(column.default) : column.default ? '1' : '0';
  }
  if (typeof column.default === 'number') return String(column.default);
  return `'${column.default.replace(/'/g, "''")}'`;
}

/** A column as it appears inside `CREATE TABLE`. */
export function columnDefinition(
  column: GovernanceColumnSpec,
  dialect: GovernanceDialect,
  includePrimaryKey = true,
): string {
  const parts = [`"${column.name}"`, sqlType(column, dialect)];
  // SQLite's serial type already contains PRIMARY KEY; PostgreSQL's SERIAL does not.
  // SQLite 的 serial 类型串自带 PRIMARY KEY；PG 的 SERIAL 不带，必须显式补上。
  const keyInsideType = column.type === 'serial' && dialect === 'sqlite';
  if (column.primary && includePrimaryKey && !keyInsideType) parts.push('PRIMARY KEY');
  if (column.type === 'serial' && dialect === 'sqlite') {
    parts.push('NOT NULL');
  } else if (!column.nullable) {
    parts.push('NOT NULL');
  }
  const def = defaultSql(column, dialect);
  if (def !== null) parts.push(`DEFAULT ${def}`);
  return parts.join(' ');
}

export function createTableSql(table: GovernanceTableSpec, dialect: GovernanceDialect): string {
  const columns = table.columns.map((c) => `  ${columnDefinition(c, dialect)}`).join(',\n');
  return `CREATE TABLE IF NOT EXISTS "${table.table}" (\n${columns}\n)`;
}

/**
 * PostgreSQL only: add the primary key a table should already have, guarded by `pg_constraint`.
 *
 * `CREATE TABLE IF NOT EXISTS` cannot repair a table that already exists without a key, so fixing the
 * emitter only covers fresh databases. This statement covers the other case and is idempotent: where a
 * primary key is already present (fresh database, staging database built by `synchronize`) it does nothing.
 *
 * 仅 PostgreSQL：给「该有而还没有」主键的表补上，以 `pg_constraint` 为闸。`CREATE TABLE IF NOT EXISTS`
 * 修不了已存在且无键的表，故发射器的修复只覆盖新库；本语句覆盖另一种，且幂等 —— 表已有主键时
 * （新库、staging 由 `synchronize` 建的库）什么都不做。
 */
export function repairPrimaryKeySql(table: GovernanceTableSpec): string {
  return `DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE t.relname = '${table.table}'
      AND n.nspname = current_schema()
      AND c.contype = 'p'
  ) THEN
    ALTER TABLE "${table.table}" ADD PRIMARY KEY ("id");
  END IF;
END $$`;
}

/**
 * A column as added to an existing table.
 *
 * SQLite rejects a function call as an `ADD COLUMN` default, so the ALTER path adds those columns as
 * nullable with no default. Fresh `CREATE TABLE` keeps the full declaration; the guard compares column
 * names only, so this acknowledged difference cannot hide a missing column.
 *
 * SQLite 的 `ADD COLUMN` 不接受函数默认值，故 ALTER 路径把这类列按可空、无默认加；新建表仍是完整声明。
 */
export function addColumnSql(
  table: string,
  column: GovernanceColumnSpec,
  dialect: GovernanceDialect,
): string {
  // The ALTER path never carries the key: adding a column must not also re-point a table's primary key.
  // ALTER 路径不带主键：加列不兼管键（缺键由 `0003` 负责补）。
  if (dialect === 'postgres') {
    return `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS ${columnDefinition(column, dialect, false)}`;
  }
  const altered: GovernanceColumnSpec = column.now
    ? { ...column, nullable: true, now: false }
    : column;
  return `ALTER TABLE "${table}" ADD COLUMN ${columnDefinition(altered, dialect)}`;
}

export function createIndexSql(index: GovernanceIndexSpec): string {
  const unique = index.unique ? 'UNIQUE ' : '';
  const columns = index.columns.map((c) => `"${c}"`).join(', ');
  return `CREATE ${unique}INDEX IF NOT EXISTS "${index.name}" ON "${index.table}" (${columns})`;
}

/** The lock row `id = 1`; the audit service also self-heals it, this only makes a fresh DB match. */
export function seedChainLockSql(dialect: GovernanceDialect): string {
  return dialect === 'postgres'
    ? `INSERT INTO "audit_chain_lock" ("id", "holder") VALUES (1, 'seed') ON CONFLICT ("id") DO NOTHING`
    : `INSERT OR IGNORE INTO "audit_chain_lock" ("id", "holder") VALUES (1, 'seed')`;
}
