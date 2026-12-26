# 治理库迁移基线设计 / Governance Migration Baseline Design（BL-130 · AW-11）

> 本文把两路只读盘点的同一结论写成一份可评审的设计件：**治理控制平面需要一条自己的迁移链**。
> 它给出 8 张共用表的双方言基线、迁移清单与运行器接线、列集守卫、回填与回滚、以及每条可证伪的验收判据。
> 本轮**只写设计，不落代码**；任何「已在 PostgreSQL 上执行」的说法都不在本轮范围内（见 §9）。
>
> This document turns two independent read-only inventories into one reviewable design: **the governance
> control plane needs a migration chain of its own**. It specifies the two-dialect baseline for the eight
> shared tables, the ordered chain and runner wiring, the column-set guard, the backfill and rollback, and
> a falsifiable acceptance criterion for each item. This round is **design only — no code**. Nothing here
> claims to have run on PostgreSQL (§9).
>
> 文档惯例：本仓 `docs/*.spec.md` / `docs/*-design-*.md` 为**中英双语、中文领起**，本文照此（不是「英文整块在前」的
> 发布 / 提交体裁）。提交信息仍按仓规英文整块在前、中文整块在后。

**来源 / Sources**

- `KeelBase-Private/handoff/bl130-aw11-manual-ddl-20261223.md` §6 —— 手工 DDL 清单、A/B 判据、D1–D8 缺陷。
- `KeelBase-Private/handoff/gov-deploy-truth-20261223.md` §4 —— 部署真值与「生产空库健康但全坏」。
- 代码：`Server-NestJS/src/config/governance-data-source.ts`、`src/config/postgres-migrations.ts`、
  `src/config/data-source-parity.spec.ts`、`src/migrations/`（127 个）、`src/governance-shared/entities/`、
  `docs/manual/governance-deploy.md`、`docs/manual/operations.md` §3。
- 本轮基线：`17a7a179`（worktree 分支 `claude/jolly-williams-92ca04`）。

---

## 0. 摘要 / Summary

**结论：采用「治理库自有迁移链」（bl130 §6 的推荐项），不做手工清单的长期方案。**

五项交付，对应任务书的五条：

1. **基线 `0001-GovernanceBaseline`**：对 8 张共用表做 `CREATE TABLE IF NOT EXISTS` + 逐列 `ADD COLUMN IF NOT EXISTS`，
   PostgreSQL 与 SQLite 双方言；列集由实体 metadata **生成一次、人工审、入库冻结**（§3）。
2. **迁移链与运行器**：`src/migrations-governance/` + `src/config/governance-migrations.ts` 有序清单；
   `GovernanceDataSource` 接 `migrations`，生产 `migrationsRun: true`，`synchronize` 仅非生产，两者互斥（§4）。
3. **列集守卫测试**：比对「实体列集」与「基线 + 后续迁移列集」，缺列即红；补上 `data-source-parity.spec.ts`
   结构上看不见的那一半（§6）。
4. **回填随迁移执行**：`outcome` / `tool` 的加列与回填在**同一条迁移**里，发布检查表加一项，回滚方式写明（§5、§7）。
5. **每条判据可证伪**，并列反向用例；单列「未核」，不写任何未发生的执行（§8、§9）。

**Verdict: ship a governance-owned migration chain** (the recommended slice in bl130 §6), not a permanent
manual ledger. The five deliverables are the two-dialect baseline (§3), the ordered chain and runner wiring
(§4), the column-set guard that closes the half `data-source-parity.spec.ts` cannot see (§6), the backfill
folded into one migration with a release-checklist item and a rollback story (§5, §7), and falsifiable
criteria with negative cases (§8), with everything unexecuted listed as such (§9).

---

## 1. 问题与已证事实 / Problem and established facts

### 1.1 两种失败形态 / Two failure modes

**中文.** 治理台是独立进程、独立 `GovernanceDataSource`，注册与业务侧**同一批**实体类，但**没有 migrations**，
`synchronize` 只在非生产开启（`governance-data-source.ts:58`）。于是：

- **全新生产库**：`docker/init/002-create-governance-db.sql` 只建**空库**；生产启动不建表 ⇒ 0 张表。
  治理台健康端点 `GET /api/v1/ai/health` 不碰库、直接回 `{ok:true}`，容器被报健康，sidecar 顺着
  `depends_on: service_healthy` 起来，第一个读表端点才报 `relation "ai_audit_logs" does not exist`。
- **既有生产库**：任何一次发布给共用表加的列都不会落到治理库；同一条查询报
  `column "write_claim_id" does not exist`。这是**运行时失败**，不是降级读。

**English.** The console is a separate process with its own `GovernanceDataSource`, registering the same
entity classes as the business side but **no migrations**, and `synchronize` is on only outside production
(`governance-data-source.ts:58`). A fresh production database gets zero tables while the health endpoint
reports `{ok:true}`, so a green container serves a broken console; an existing database never receives a
release's new columns and fails at query time. Neither is a degraded read.

### 1.2 8 张表与列集（本次离线实跑）/ Eight tables and their column sets (measured offline)

**中文.** 文档与 `data-source-parity.spec.ts` 说「七张共用表」，实际是 **8 张**：7 张 `ai_*` 加
`audit_chain_lock`（bl130 D1）。`audit_chain_lock` 由业务库建出（`1788200000001-AddAuditChainLock`），
治理台写审计时也要锁它（`audit-service.ts:263`），因此它同样会漂移，只是 2026-08-28 之后没改过。

本轮用与本仓 parity 测试相同的离线方式（`buildMetadatas()`，不连库）跑出列集，读数如下：

```bash
cd Server-NestJS
# $MAIN_SERVER = 任一已装依赖的 Server-NestJS 检出（本工作树无 node_modules 时借它的 ts-node）
NODE_PATH="$MAIN_SERVER/node_modules" "$MAIN_SERVER/node_modules/.bin/ts-node" -T -e "
import 'reflect-metadata';
import { GovernanceDataSource } from './src/config/governance-data-source';
(async () => {
  await (GovernanceDataSource as any).buildMetadatas();
  for (const m of GovernanceDataSource.entityMetadatas)
    console.log(m.tableName, m.columns.map((c:any)=>c.databaseName).join(','));
})();"
```

（读的是**当前检出**的实体。这是本轮唯一实际执行的动作，且只读 metadata，未连任何数据库。）

**English.** The docs and the parity spec say "seven"; there are **eight** — the seven `ai_*` tables plus
`audit_chain_lock` (D1), which the console also locks when writing audit rows. I measured the column sets
offline with `buildMetadatas()` (no connection), using the same approach as the parity spec. That offline
metadata dump is the only thing this round actually executed.

| 表 / Table | 列数 / Columns | 主键 / PK | 列（`databaseName`，按实体顺序）/ Columns in entity order |
|---|---:|---|---|
| `ai_audit_logs` | 43 | `id` SERIAL | id, user_id, conversation_id, username, action, detail, model, provider, agent_id, session_id, parent_action_id, caller_agent_id, delegation_context, business_intent, source, trigger_user_id, approver_user_id, executor_kind, executor_agent_id, owner_user_id, ip, guest_id, device_id, outcome, tool, write_claim_id, confirmation_token, prompt_tokens, completion_tokens, duration_ms, is_error, error_message, authorization, tool_args, business_event, release_lookups, evidence, feedback, feedback_note, prev_hash, hash, payload_version, createdAt |
| `ai_daily_usage` | 4 | `id` SERIAL | id, user_id, usage_date, count |
| `ai_tool_side_effects` | 29 | `id` SERIAL | id, idempotency_key, user_id, conversation_id, run_id, tool_name, args_hash, result_type, result_id, before_snapshot, after_snapshot, prev_hash, hash, revoke_class, revoke_status, compensation_group, parent_effect_id, revoke_dispute, revoke_requested_at, revoke_acknowledged_at, identity_incomplete, identity_incomplete_reason, revoke_claimed_by, revoke_claimed_at, agent_id, undeclared_writes, revoke_comparability, possible_duplicate, created_at |
| `ai_agents` | 9 | `id` SERIAL | id, name, owner_id, purpose, capabilities, trust_level, description, createdAt, updatedAt |
| `ai_confirmation_requests` | 21 | `id` SERIAL | id, token, tool_name, args, operator_id, conversation_id, audience, risk_level, status, kind, run_items, approver_id, decided_at, execution_claimed_at, executed_at, execution_error, expires_at, render_hash, render_version, authorization, created_at |
| `ai_governance_policy` | 3 | `id` integer | id, value, updated_at |
| `ai_governance_policy_history` | 5 | `id` SERIAL | id, revision, value, applied_at, created_at |
| `audit_chain_lock` | 3 | `id` integer | id, holder, touched_at |
| **合计 / Total** | **117** | | |

**约束与索引 / Constraints and indexes（同样来自 metadata）**

| 表 / Table | 唯一 / Unique | 普通索引 / Index |
|---|---|---|
| `ai_audit_logs` | — | `IDX_99dd9a25b4dee7a727982809b7`(conversation_id)、`IDX_4ecf882f40e45cf9a917e2d93b`(user_id,createdAt) |
| `ai_daily_usage` | `UQ_3891edf7df68cc11ab7fe370bdf`(user_id,usage_date) | `IDX_3891edf7df68cc11ab7fe370bd`(user_id,usage_date) |
| `ai_tool_side_effects` | `UQ_57d49869d1eb32fe96b40fa6b69`(idempotency_key) | `IDX_ai_tool_side_effects_compensation_group`(compensation_group)、`IDX_a7fd30a8bc01dcc1cc89f63d83`(conversation_id) |
| `ai_agents` | `UQ_ai_agents_name`(name，唯一索引) | — |
| `ai_confirmation_requests` | `UQ_2d2d4748c94dd7ffb6a4f541226`(token) | `IDX_0501628d59ad564c9e738f4ca2`(status,created_at) |
| `ai_governance_policy_history` | — | `IDX_gph_revision`(revision)、`IDX_gph_applied_at`(applied_at) |
| `ai_governance_policy`、`audit_chain_lock` | — | — |

即 **4 个唯一对象 + 8 个普通索引**。基线必须把它们一起建出来；只建列会让新治理库与业务库不同形
（重复的幂等键不再被拒、同一 token 不再唯一）。

### 1.3 为什么手工 DDL 收不了 / Why the manual ledger cannot close it

**中文.** bl130 把控制平面上线以来共用表的加列逐条核过：32 个迁移、49 条列级语句，全部是单条、可空/带默认、
无外键、无顺序依赖，都可改写成 `IF NOT EXISTS`。手工收不了的是另外三件：**全新库没有建库路径**（B5）、
`1839000000000` 的回填规则在 TypeScript 里（B2）、**没有任何东西记录某部署跑过哪几条**（B4）。所以答案是迁移执行器，
手工清单只作过渡。

**English.** bl130 verified that every shared-table column addition since launch is a single, nullable-or-defaulted,
order-independent statement that can be made idempotent by hand. What hand DDL cannot cover is a fresh database
(B5), the TypeScript-rule backfill in `1839000000000` (B2), and any applied-state record (B4). Hence a migration
runner.

---

## 2. 目标与非目标 / Goals and non-goals

**目标**

- 一条**可重复执行**的基线：同一个库跑一次或多次，结果一致（既有库补列、新库首建）。
- 一条**顺序确定**的链条：文件、类名、`name`、清单四处一致，新增迁移不能被目录悄悄吞掉。
- 一道**会红的守卫**：实体加列而链条没加 ⇒ 红；链条加了实体没有的列 ⇒ 红。
- 回填**不可被跳过**：加列与回填在同一条迁移里。
- 生产**启动即建/补表**，失败即退出（不再出现「健康但全坏」）。

**非目标**

- 不改业务侧迁移链，不把治理实体放回 `src/migrations/`。
- 不在治理库里建任何业务表（settings、users 等），与「用业务迁移建出治理库」那条路（D8）相反。
- 不引入 TypeORM CLI 的 `migration:generate` 自动生成治理迁移：基线是**生成一次、人工审**的冻结件。
- 不为新增实体写特例：守卫按「治理 DataSource 的全部实体」迭代，新实体（含 `audit_chain_lock`）自动进入比对。

**English.** Goals: an idempotent baseline (existing and fresh databases alike), a deterministic chain with
four-way agreement (file / class / `name` / list), a guard that reddens on both missing and extra columns, a
backfill folded into the column's own migration, and boot-time schema creation that fails loudly. Non-goals:
no changes to the business chain, no business tables in the governance database, no auto-generated governance
migrations, no per-entity allowlist in the guard (it iterates every governance entity).

---

## 3. 基线迁移 `0001-GovernanceBaseline` / The baseline

### 3.1 列集从实体 metadata 生成一次、人工审 / Generated once from metadata, reviewed by a human

**中文.** 基线不手写 117 列。做法是：

1. 用 §1.2 的离线脚本导出 `table → [{databaseName, type, length, nullable, default, primary, generated}]`；
2. 由一张**类型映射表**（§3.2）转成双方言声明，落到 `src/config/governance-migrations.ts` 的
   `GOVERNANCE_BASELINE_TABLES` 常量（**入库、冻结、人工逐列审**）；
3. `0001-GovernanceBaseline.ts` 的 `up()` **遍历这份常量**发出 DDL——声明与 DDL 同源，不存在「常量写了、SQL 忘了」。

人工审的检查单：列名是 `databaseName`（裸 SQL 里实体属性名不生效，`isError` ≠ `is_error`，回填迁移
`1839000000000` 的注释已记过这个坑）、长度、可空、默认值、主键形态、函数默认列（`createdAt` / `updatedAt`）。

**列集的一处刻意拆分**：`ai_audit_logs.outcome` 与 `.tool` **不进基线**，由 `0002` 拥有（§5）。这样每个列只有一个
负责人，且「加列 + 回填」被强制在同一条迁移里。基线因此是 **115 列**（43 − 2 = 41），加上 `0002` 的 2 列 = 117。

**English.** The baseline does not hand-write 117 columns. The offline metadata dump is mapped through a type
table into a frozen `GOVERNANCE_BASELINE_TABLES` constant in `src/config/governance-migrations.ts`, reviewed
column by column; `0001` emits DDL by iterating that constant, so declaration and SQL cannot diverge. Review
checklist: database names (raw SQL ignores property names), length, nullability, defaults, primary-key shape,
function defaults. `outcome` / `tool` are deliberately owned by `0002` (§5), so the baseline is 115 columns and
each column has exactly one owner.

### 3.2 类型映射 / Type map

| 实体 / Entity | PostgreSQL | SQLite |
|---|---|---|
| `@PrimaryGeneratedColumn()` | `SERIAL PRIMARY KEY` | `integer PRIMARY KEY AUTOINCREMENT NOT NULL` |
| `@PrimaryColumn()`（非自增 / non-generated） | `integer PRIMARY KEY` | `integer PRIMARY KEY` |
| `Number` / `int` / `integer` | `integer` | `integer` |
| `String(length)` | `character varying(n)` | `varchar(n)` |
| `String`（无 length / no length） | `character varying` | `varchar` |
| `text` | `text` | `text` |
| `Boolean` / `boolean` | `boolean` | `boolean` |
| `Date` / `datetime` / `timestamp` | `TIMESTAMP` | `datetime` |
| `@CreateDateColumn` / `@UpdateDateColumn` | `TIMESTAMP NOT NULL DEFAULT now()` | `datetime NOT NULL DEFAULT (datetime('now'))` |
| `default: false` | `DEFAULT false` | `DEFAULT (0)` |
| `default: 0` | `DEFAULT 0` | `DEFAULT 0` |
| `default: 'R1'` | `DEFAULT 'R1'` | `DEFAULT ('R1')` |

映射的对照物是业务侧迁移实际建出的列型（`1785800000000-PostgresInitialSchema`、`1786792000000-AddAiDailyUsage`、
`1788000000000-AddAiToolSideEffects`、`1794000000000-AddAiAgents`、`1787396228338-AddAiConfirmationRequests`、
`1789600000002-AddAiGovernancePolicy`、`1812000000000-AddAiGovernancePolicyHistory`、`1788200000001-AddAuditChainLock`），
不是 TypeORM 文档的默认值。两边的差异点见 §3.5。

**一处必须留意的 metadata 陷阱**：`ai_confirmation_requests` 的四个时间列在实体里随 `DB_TYPE` 取型——
`process.env.DB_TYPE === 'postgres' ? 'timestamp' : 'datetime'`（`ai-confirmation-request.entity.ts:100-164`）。
因此离线 dump 的结果**取决于运行时环境**（本轮未设 `DB_TYPE`，读到 `datetime`）。基线常量存**语义类型**
（`date`），由类型映射按方言发出 `TIMESTAMP` / `datetime`，**不照抄 metadata 的 driver 相关字符串**；否则在 sqlite 环境
生成、pg 上发布就会写出 `datetime` 列。这也是 §3.1「人工审」检查单里必须核对的一项。

**English.** The map mirrors what the business migrations actually created for these tables, not TypeORM's
defaults. One metadata trap: four time columns in `ai_confirmation_requests` take their type from `DB_TYPE`, so
the offline dump depends on the environment it ran in. The baseline stores the **semantic** type (`date`) and lets
the map emit `TIMESTAMP` / `datetime`, never copying the driver-dependent metadata string.

### 3.3 DDL 形状与幂等 / DDL shape and idempotency

**PostgreSQL**（同一段可重复执行）：

```sql
CREATE TABLE IF NOT EXISTS "audit_chain_lock" (
  "id" integer PRIMARY KEY NOT NULL,
  "holder" character varying(64),
  "touched_at" TIMESTAMP NOT NULL DEFAULT now()
);
ALTER TABLE "ai_audit_logs" ADD COLUMN IF NOT EXISTS "business_event" character varying(64);
ALTER TABLE "ai_audit_logs" ADD COLUMN IF NOT EXISTS "is_error" boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "IDX_4ecf882f40e45cf9a917e2d93b"
  ON "ai_audit_logs" ("user_id", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_57d49869d1eb32fe96b40fa6b69"
  ON "ai_tool_side_effects" ("idempotency_key");
INSERT INTO "audit_chain_lock" ("id", "holder") VALUES (1, 'seed') ON CONFLICT ("id") DO NOTHING;
```

（完整表 DDL 由 §3.1 的常量逐列发出；上面只示例形状。`is_error` 这类「NOT NULL + 常量默认」的加列在 PG 11+
是 fast default，不重写表。）

**SQLite**：

```sql
CREATE TABLE IF NOT EXISTS "audit_chain_lock" (
  "id" integer PRIMARY KEY NOT NULL,
  "holder" varchar(64),
  "touched_at" datetime NOT NULL DEFAULT (datetime('now'))
);
-- SQLite 不支持 ADD COLUMN IF NOT EXISTS，逐列先查再加：
--   PRAGMA table_info("ai_audit_logs") ⇒ 列不存在才 ALTER TABLE ... ADD COLUMN
ALTER TABLE "ai_audit_logs" ADD COLUMN "business_event" varchar(64);
CREATE INDEX IF NOT EXISTS "IDX_4ecf882f40e45cf9a917e2d93b"
  ON "ai_audit_logs" ("user_id", "createdAt");
INSERT OR IGNORE INTO "audit_chain_lock" ("id", "holder") VALUES (1, 'seed');
```

**两条必须写进实现的方言约束：**

1. **SQLite 的 `ADD COLUMN` 不允许函数默认值**（`DEFAULT (datetime('now'))` 会被拒）。故 SQLite 的 **ALTER 路径**
   对 `createdAt` / `updatedAt` / `updated_at` / `touched_at` 这类函数默认列**去掉 `NOT NULL` 与默认值**，按可空加列；
   `CREATE TABLE` 路径保留完整声明。开发/暂存的 sqlite 库由 `synchronize` 建，几乎不会走到 ALTER 路径；这是一条
   为「半建库」准备的兜底，并且守卫只比列名、不比可空（§6.3），这一处差异被显式承认。
2. **SQLite 重复加列会报 `duplicate column name`**，所以必须 `PRAGMA table_info` 先查；PG 侧则全部 `IF NOT EXISTS`。

**English.** PostgreSQL uses `IF NOT EXISTS` throughout and a `ON CONFLICT DO NOTHING` seed; SQLite uses
`PRAGMA table_info` before each `ADD COLUMN`, `CREATE ... IF NOT EXISTS` for indexes, and `INSERT OR IGNORE`.
Two dialect constraints are part of the design: SQLite rejects a function default in `ADD COLUMN`, so the
ALTER path adds function-default columns as nullable (fresh CREATE TABLE keeps the full declaration); and
SQLite raises on a duplicate column, hence the PRAGMA check.

### 3.4 约束、索引与锁行 / Constraints, indexes, and the lock row

- 12 个索引对象（§1.2 表）在建列之后统一 `CREATE ... INDEX IF NOT EXISTS`，这样**既有表**也能补上唯一性；
  把它们塞进 `CREATE TABLE` 的行内约束只会对新库生效。
- `audit_chain_lock` 的 `id=1` 行用 `ON CONFLICT DO NOTHING` / `INSERT OR IGNORE` 幂等种下。审计服务自己也会
  `ensure` 这一行（`audit.service.ts:263`），基线种它只是让新库与业务库同形、并让第一次写之前行就在。

**English.** All twelve index objects are created after the columns, with `IF NOT EXISTS`, so existing tables
gain uniqueness too; inline constraints would only apply to a fresh table. The `audit_chain_lock` row `id=1`
is seeded idempotently; the audit service also self-heals it, so this is parity rather than a dependency.

### 3.5 边界与已知形态差 / Boundaries and known shape differences

| 项 / Item | 决定 / Decision |
|---|---|
| 表范围 | 只建治理 DataSource 的 8 个实体；明确**不建**业务表（D8 的反面） |
| 唯一性载体 | 业务库的 `ai_daily_usage` 唯一对象是 **constraint**（`UQ_3891…`），基线建成**唯一索引**同名；`pg_constraint` 里看不到它，但唯一性与名字一致。这与 bl130 D7 已记录的「不核约束形态」一致 |
| 列名口径 | 一律 `databaseName`；属性名与列名不同的（`isError`/`is_error`）由常量承载映射，不靠约定 |
| 外键 | 无。8 张表均无 FK |
| 索引名 | 沿用实体 metadata 的名字（hash 名与可读名混用），与业务库同名 |
| 既有库补列 | `CREATE TABLE IF NOT EXISTS` 是 no-op，逐列 `ADD COLUMN IF NOT EXISTS` 补齐缺列，索引 `IF NOT EXISTS` 补齐 |
| 半建库（staging 用 synchronize 建过、后转生产） | 基线对其是幂等 no-op，随后 `migrations` 表记下已应用 |
| 既有库补主键 | 基线只补列（`CREATE TABLE IF NOT EXISTS` 对已有表是 no-op）；已存在但**缺主键**的表由 `0003-RepairSerialPrimaryKeys` 补：PG 专用、以 `pg_constraint` 为闸、幂等（已有主键的表什么都不做） |

**English.** The baseline covers exactly the eight governance entities and never creates business tables. Unique
objects are created as uniquely-named indexes (functionally equivalent; `pg_constraint` will not list them,
matching the limitation D7 already recorded). Column names are database names; there are no foreign keys; index
names match the entities; an existing or partially built database is brought forward idempotently. A table that
already exists but lacks its primary key is repaired by `0003` — PostgreSQL only, guarded by `pg_constraint`,
a no-op wherever a key is present.

---

## 4. 迁移链与运行器接线 / Chain and runner wiring

### 4.1 目录与命名 / Directory and naming

```
Server-NestJS/src/migrations-governance/
├── 0001-GovernanceBaseline.ts            # class GovernanceBaseline1785000000001
└── 0002-BackfillAuditOutcomeTool.ts      # class GovernanceBackfillAuditOutcomeTool1785000000002
Server-NestJS/src/config/
├── governance-migrations.ts              # 有序清单 + 基线列常量 + 后续迁移职责
└── governance-migrations.spec.ts         # 守卫（§6）
```

命名纪律：**类名（即 `name` 属性）末 13 位必须是数字时间戳** —— TypeORM 的 `MigrationExecutor` 在跑任何 SQL
之前先 `parseInt(name.slice(-13))`，非数字即抛 `migration name is wrong`；同一个 `name` 还会写进 `migrations.name`
并在下次按名跳过。文件名保留可读的 `NNNN-` 序号，时间戳放进类名，取自固定的治理段
`1785000000000 + 序号`（`0001` → `1785000000001`，依此类推），该段低于业务链基址 `1785800000000`，故即便共用
一张表也不会交错；排序按时间戳而非文件名。守卫 `governance-migrations.spec.ts` 走 `runMigrations()` 钉住这条
（直接调 `up()` 会绕过校验，正是 `0001` 结尾的类名曾漏过去的原因）。后续迁移继续用同一段的下一序号。

### 4.2 有序清单 / The ordered list

`src/config/governance-migrations.ts` 是**单一权威源**（对照 `postgres-migrations.ts` 的定位）：

```ts
// 基线表与列（生成一次、人工审、冻结）
export const GOVERNANCE_BASELINE_TABLES = [
  {
    table: 'ai_audit_logs',
    primaryKey: 'serial',
    // { name, pgType, sqliteType, pgDefault?, sqliteDefault?, sqliteAlterNullable? }
    columns: [/* 41 列 Spec */],
  },
  // ... 其余 7 张
] as const;

// 有序清单：file 是编译产物的文件名（加载用），migration 是类的 name（记账用），
// columns 是这条迁移「负责」的列（守卫用）。加列与回填同属 `0002`。
export const GOVERNANCE_MIGRATIONS = [
  { file: '0001-GovernanceBaseline', migration: 'GovernanceBaseline1785000000001' },
  { file: '0002-BackfillAuditOutcomeTool',
    migration: 'GovernanceBackfillAuditOutcomeTool1785000000002',
    columns: { ai_audit_logs: ['outcome', 'tool'] } },
  { file: '0003-RepairSerialPrimaryKeys',
    migration: 'GovernanceRepairSerialPrimaryKeys1785000000003' },
] as const;
```

`GovernanceDataSource` 由此派生 `migrations`，运行器与守卫读同一份清单。**`file` 与 `migration` 必须成对**：
`migrations` 选项吃的是文件路径，`migrations` 表记的是类的 `name`——把类名当文件名拼路径会得到一个不存在的
`GovernanceBaseline1785000000001.js`（文件实际叫 `0001-GovernanceBaseline.js`）。

### 4.3 `GovernanceDataSource` 接线 / Wiring the data source

```ts
import { GOVERNANCE_MIGRATIONS } from './governance-migrations';

const isProduction = nodeEnv === 'production';

export const GovernanceDataSource = new DataSource({
  // ...连接与 entities 不变
  migrations: GOVERNANCE_MIGRATIONS.map((m) => `dist/migrations-governance/${m.file}.js`),
  migrationsRun: isProduction,      // 生产启动即建/补表
  synchronize: !isProduction,       // 仅开发/暂存；与 migrationsRun 互斥
} as DataSourceOptions);
```

- **互斥**：`synchronize` 与 `migrationsRun` 永不同时为 `true`。开发/暂存继续由 `synchronize` 建表（现有
  `governance-data-source.spec.ts` 锁定的行为不变）；生产只跑迁移。
- **路径**：运行时跑编译产物，故指 `dist/migrations-governance/*.js`。`nest build` 以 `src` 为 `sourceRoot`，
  产物按目录镜像到 `dist/migrations-governance/`（与现有 `dist/migrations/*.js` 同构）。**这条产物路径本轮未核**（§9）。
- **不新增 CLI 脚本（v1）**：生产 `migrationsRun` 在进程启动时应用；要「只迁移不服务」的运维命令留作后续。
- **升级路径**：staging（`synchronize` 建过）转生产时，基线对既有表是幂等 no-op，`migrations` 表开始记录。

**English.** The data source takes its `migrations` array from the single-source list, enables `migrationsRun`
in production only, and keeps `synchronize` in non-production only, so the two never overlap. Runtime paths
point at the compiled `dist/migrations-governance/*.js`. No CLI script in v1; a migrate-without-serving command
is a follow-up.

### 4.4 失败即退出 / Fail loud

`src/governance/main.ts` 的 `bootstrap().catch()` 已有「打印并 `process.exit(1)`」。`migrationsRun` 抛错时 Nest 启动失败
⇒ 进程退出，治理台不再以「健康但全坏」的形态留在编排里。sidecar 的 `depends_on: service_healthy` 随之不会放行。

**验收**：故意让基线在一条语句上失败（测试里注入坏 DDL），启动应非 0 退出（单测可验 `bootstrap` 的 catch；
真实容器行为未核）。§8 给出判据。

---

## 5. 回填迁移 `0002`：加列与回填同一条 / Backfill in one migration

### 5.1 规则在 TypeScript，不在 SQL / Rules live in TypeScript

**中文.** `outcome` / `tool` 的取值规则是 `deriveOutcome` / `deriveTool`
（`src/governance-shared/services/audit-outcome.ts:69,152`）。业务侧 `1839000000000-BackfillAiAuditOutcomeAndTool`
已经证明：**只加列不回填不报错，但会静默改掉报表算出的率**；且两类拒绝（失败 / 待批）事后不可区分，只能留 `NULL`。
治理库必须**复用同一对函数**，不另写一套分类（业务规则单源）。

**English.** The classification rules are `deriveOutcome` / `deriveTool`; the business backfill already showed
that adding columns without backfilling silently changes computed rates, and that unclassifiable rows must stay
`NULL`. The governance migration imports the same two functions rather than re-implementing the rules.

### 5.2 同一条迁移里加列 + UPDATE / Add and update in one migration

`GovernanceBackfillAuditOutcomeTool1785000000002.up()`：

1. `ADD COLUMN IF NOT EXISTS "outcome"` / `"tool"`（SQLite 走 PRAGMA 先查；两列普通可空，无函数默认，ALTER 路径安全）；
2. `SELECT id, action, detail, is_error, authorization FROM ai_audit_logs WHERE outcome IS NULL`；
3. 逐行套 `deriveOutcome` / `deriveTool`，按 `(outcome, tool)` 分组，每对一条 `UPDATE`；`(null, null)` 组**跳过**
   （不拿 `NULL` 盖 `NULL`）；按 500 个 id 分批，规避 SQLite 32766 / PG 65535 的绑定参数上限；
4. 占位符按驱动选 `?` / `$n`（与业务迁移同法）。

为什么重复 `ADD COLUMN`（基线若已加过）：让「这条迁移负责这两列」与「加列和回填不可分离」同时成立——运维或半途失败的链条
不可能只拿到列、拿不到值。对全新库，基线**不含**这两列（§3.1），由 `0002` 建出，再回填 0 行。

**English.** The migration adds the two columns idempotently (baseline deliberately excludes them), re-derives
the NULL rows in grouping UPDATEs, skips the unclassifiable group, chunks ids for the driver parameter limits,
and picks placeholders per driver. Repeating the ADD COLUMN means a half-applied chain can never yield the
columns without their values.

### 5.3 `down()` / Rollback semantics

- `0002.down()`：`DROP COLUMN` 两列（与业务 `1838000000000` 的 down 同义）；数据是推导值，重跑 `up()` 可重算。
- `0003.down()`：**抛出并说明「无逆向」**——它分不清主键是自己补的还是表本来就有的（`0001` 现在内联建出），
  删错就是丢行身份；回滚走备份。
- `0001.down()`：**抛出并说明「基线无逆向；请从备份恢复」**，不静默 `DROP TABLE`。理由：基线可能跑在
  **既有**库上，`down()` 无法区分「本基线建的表」与「原本就在的表」，删表即是灾难。

---

## 6. 列集守卫测试 / The column-set guard

### 6.1 `data-source-parity.spec.ts` 看不见的那一半 / The half parity cannot see

**中文.** `data-source-parity.spec.ts` 两侧读的是**同一批实体类**（它还专门断言 `gov.target === biz.target`），
所以它的列比对是**同义反复**：实体怎么改，两边一起改，永远绿。它锁定的是「治理 DataSource 与业务 DataSource
注册了同一组类」，**从不**比较「实体列集」与「数据库里由迁移建出的列集」。一条只加到实体、没加到治理迁移链的列，
在 parity 里完全隐形，在治理库上就是 `column does not exist`。守卫补的正是这一半：

```
parity spec:   实体(治理)  ==  实体(业务)        —— 恒真
新守卫:        实体列集     ==  迁移链产出的列集   —— 会红
```

**English.** The parity spec compares two DataSources that register the same classes (it even asserts the targets
are identical), so its column diff is tautological and always green. It pins entity-side agreement, never that a
migration chain produces those columns in a database. A column added to an entity but not to the governance chain
is invisible there and fatal there. The new guard compares the entity column set against the columns the chain
declares and produces.

### 6.2 静态半边 / Static half: entities vs the chain

```ts
const entityColumns = new Set(
  governanceMetadatas.flatMap((m) => m.columns.map((c) => `${m.tableName}.${c.databaseName}`)),
);
const declared = new Set([
  ...GOVERNANCE_BASELINE_TABLES.flatMap((t) => t.columns.map((c) => `${t.table}.${c.name}`)),
  ...GOVERNANCE_MIGRATIONS.flatMap((m) =>
    Object.entries(m.columns ?? {}).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`))),
]);

expect([...entityColumns].filter((k) => !declared.has(k))).toEqual([]); // 缺列 ⇒ 红 / missing ⇒ red
expect([...declared].filter((k) => !entityColumns.has(k))).toEqual([]); // 多列 ⇒ 红 / extra ⇒ red
```

两侧都比：**缺**说明链条漏了实体要的列；**多**说明链条加了实体没有的列（同样会漂移）。迭代源是
`GovernanceDataSource.entityMetadatas`（全部 8 张），不写死 `ai_*` 前缀，故新增第 9 个实体自动进入比对。

**主键形态也被钉住**：常量的 `primary` ⇔ 实体的 `column.isPrimary`。另有一条**离线**断言补 PG 分支：
`createTableSql` 对每个主键列必须**恰含一个** `PRIMARY KEY`（SQLite 也不得重复），`addColumnSql` 一律不含 ——
`0001` 曾在 PG 上漏发主键（`SERIAL` 不隐含 PK），这是无库环境里能门住它的那一半。

### 6.3 可执行半边 / Executable half: really run the migrations

静态半边只能证明「声明等于实体」；会不会真发出这些列，要靠执行。用 `better-sqlite3` 的 `:memory:`：

```ts
const ds = new DataSource({
  type: 'better-sqlite3', database: ':memory:',
  entities: [/* 8 个治理实体 */],
  migrations: [GovernanceBaseline1785000000001, GovernanceBackfillAuditOutcomeTool1785000000002],
});
await ds.initialize();
await ds.runMigrations();                 // 跑 SQLite 分支（首轮）
const tables = GOVERNANCE_BASELINE_TABLES.map((t) => t.table);
for (const table of tables) {
  const cols = await ds.query(`PRAGMA table_info("${table}")`);
  // 列名集合 == 基线声明 ∪ 后续迁移声明（117）
  // 再查 PRAGMA index_list 断言 4 唯一 + 8 普通索引按名存在
}

// 幂等用例**不能**再跑 runMigrations：第二轮会被 migrations 表挡掉、根本不执行 SQL。
// 直接对同一连接再调一次 up()，才测得到 SQL 本身。
const qr = ds.createQueryRunner();
await new GovernanceBaseline1785000000001().up(qr);              // 不抛
await new GovernanceBackfillAuditOutcomeTool1785000000002().up(qr); // 不抛，且不重复写值
await qr.release();
```

这同时验证两件事：**SQLite 分支真能建出 117 列与 12 个索引对象**，以及**SQL 本身重复执行安全**
（绕开 `migrations` 表的记账，直接见证 `IF NOT EXISTS` / PRAGMA 检查 / `INSERT OR IGNORE` 是否成立）。
PG 分支无法在本机执行（§9），只能靠静态半边 + 人工审；这条限制写成一句测试注释，不冒充已核。

### 6.4 清单完整性 / List completeness

照 `postgres-migrations.spec.ts` 的做法：

- `src/migrations-governance/` 下每个 `.ts`（除 `.spec.ts`）的**文件基名**都必须在 `GOVERNANCE_MIGRATIONS` 的 `file` 里；
- 清单每一项的 `file` 都对应真实文件，`migration` 等于该文件的类 `name`；
- `name` 后缀时间戳唯一且严格递增；
- 每个迁移的 `columns` 键都在当前治理表集合内（拼错表名会让守卫只报「多列」而看不出根因；日后若某条迁移
  新建表，该迁移须同时登记该表名，守卫据此更新集合）。

### 6.5 反向用例 / Negative cases

| 反向用例 / Negative case | 期望 / Expected |
|---|---|
| 实体加一列，链条不加 | 静态半边报「缺列」，消息带 `table.column` |
| 链条加一列，实体没有 | 静态半边报「多列」 |
| 基线常量删一列，DDL 循环仍在 | 若 DDL 由常量发出则不可能同时发生；测试改成手写 DDL 时，:memory: 执行半边红（PRAGMA 少列） |
| 新建迁移文件不登记 | §6.4 红 |
| 把 PG 的 `IF NOT EXISTS` 去掉 | SQLite 分支测不出来（PG 专属）；人工审 + PG 窗口（§9） |
| `0002` 的 `(null,null)` 组写成 `UPDATE ... SET outcome=NULL` | 回填用例红：不可分类行必须保持 `NULL` 且不被第二条语句触碰 |
| `0002` 跑两次 | 第二次 no-op，不重复写值（幂等用例） |
| 基线跑在已有 8 张表的库上 | 全 no-op，不抛（幂等用例） |

---

## 7. 发布检查表与回滚 / Release checklist and rollback

### 7.1 发布检查表新增项 / One new release-checklist item

落点三处（实现 PR 一并改）：

| 文件 / File | 改动 / Change |
|---|---|
| `docs/manual/release-precheck.md` ② 全量测试 | 新增一行：**治理库迁移** —— 本次 diff 若触及 `Server-NestJS/src/governance-shared/entities/*.ts` 或 `src/common/audit-chain/audit-chain-lock.entity.ts`，必须有一条 `src/migrations-governance/` 迁移并在 `governance-migrations.ts` 登记；`npx jest src/config/governance-migrations.spec.ts` 绿；CHANGELOG 写明「治理库启动时自动执行」 |
| `docs/manual/operations.md` §3 | 把「治理库没有迁移执行器 … 手工 DDL」改为「治理库自有迁移链；生产 `migrationsRun` 启动即执行；既有库由基线幂等补齐」 |
| `docs/manual/governance-deploy.md` §1.3 / §1.4 | 把「开发态跑一次建表 / 手工建八张表」改为「生产启动即跑迁移建表」；保留「health 绿不等于能用」，改为「迁移失败进程退出」 |

### 7.2 回滚方式 / Rollback

| 场景 / Scenario | 方式 / How |
|---|---|
| 基线在既有库上出问题 | **从备份恢复**（`npm run backup` 的产物）；不支持 `migration:revert` 越过 `0001` |
| 后续加列迁移出错 | `migration:revert` 回退该条（`down()` 删它加的列）；生产优先仍用备份恢复 |
| 回填写错 | `0002.down()` 删两列后重跑 `up()` 重算；或按备份恢复 |
| 迁移失败导致启动退出 | 编排层表现为容器退出、sidecar 不启动 —— 这是设计行为（fail loud），不是故障 |

---

## 8. 验收判据汇总（逐条可证伪）/ Acceptance criteria (falsifiable)

| # | 判据 / Criterion | 反向用例（应当失败）/ Falsifier |
|---|---|---|
| 1a | `:memory:` sqlite 跑完链条后，8 张表列名集合 = 117，且 `CREATE TABLE` 未建任何业务表 | 删任一列声明 ⇒ PRAGMA 少列 ⇒ 红 |
| 1b | 12 个索引对象按名存在（4 唯一 + 8 普通） | 删一个 `CREATE UNIQUE INDEX` ⇒ `PRAGMA index_list` 少项 ⇒ 红 |
| 1c | 对同一 `:memory:` 库**直接再调一次 `up()`**（绕开 `migrations` 表记账）不抛 | 把 SQLite 的 PRAGMA 检查去掉 ⇒ 第二次 `duplicate column name` ⇒ 红 |
| 1d | 基线常量 115 列 + `0002` 2 列 = 实体 117 列 | 任一侧改动不更新另一侧 ⇒ §6.2 红 |
| 1e | PG 的 `createTableSql` 对 8 张表的主键列都发 `PRIMARY KEY`（恰一个），`addColumnSql` 一律不发 | 去掉 `columnDefinition` 的 PG 放行 ⇒ 6 张 serial 表读到 0 ⇒ 红 |
| 2a | `GovernanceDataSource.options.migrations.length === GOVERNANCE_MIGRATIONS.length` | 清单加项不建文件 ⇒ 加载失败/§6.4 红 |
| 2b | `NODE_ENV=production` ⇒ `migrationsRun === true && synchronize === false` | 两者同真 ⇒ 单测红（新 spec 断言互斥） |
| 2c | `NODE_ENV=development` 或 `staging` ⇒ `migrationsRun === false && synchronize === true` | 生产语义泄漏到开发 ⇒ 红 |
| 3a | 实体加列、链条不加 ⇒ 守卫红，且同一次运行里 `data-source-parity.spec.ts` 仍绿（证明两把尺不同） | 两把尺同时红 ⇒ 说明守卫没测到「实体↔链条」这一维 |
| 3b | 链条加列、实体没有 ⇒ 守卫红 | 只报缺列不报多列 ⇒ 反向污染漏检 |
| 4a | 造一行 `outcome IS NULL` 的可分类行，跑 `0002` 后得到推导值；再跑一次不变 | 跳过回填 ⇒ 用例红 |
| 4b | 造一行不可分类行（如在途失败/待批），跑 `0002` 后仍为 `NULL` | 被写成 `blocked`/`refused` ⇒ 红 |
| 5 | 发布检查表三项文档已改（本设计 PR 不落，实现 PR 落） | 未改 ⇒ 检查表项缺席，发布审查可见 |

本轮的「已成立」只到判据的文字与反向用例；判据本身的执行属实现轮（§9）。

---

## 9. 未核 / Not verified

- **没有可连的 PostgreSQL 治理库**：本设计中的任何 PG DDL 都**未执行**。§3 的类型与语句来自静态读业务迁移
  （`1785800000000` 等）与离线 metadata，不是执行结果。
- **`0003` 的 DO 块也未在 PG 上执行**：目前只有离线字符串断言（6 张表名、`pg_constraint` 闸、
  `ADD PRIMARY KEY ("id")`）与 SQLite 上的 no-op 用例。
- **未跑 `migration:run` / `runMigrations`**：`:memory:` 方案是设计，不是已跑过的用例。
- **未跑 `nest build`**：`dist/migrations-governance/*.js` 的产物路径按目录镜像推断，未实测。
- **未起 Docker**：compose 中治理台健康与退出行为按代码与文档推断，未对新库实测。
- **约束形态**：基线建唯一索引而非 PG constraint，未在 PG 上比对 `pg_constraint` 与业务库。
- **本轮唯一实际执行**：§1.2 的离线 `buildMetadatas()` 列集 dump（只读 metadata，未连库）。

**English.** No PostgreSQL was available: every PG statement here is static and unexecuted; the `:memory:` test,
`migration:run`, `nest build`, and Docker behaviour are design only; `0003`'s repair statement is pinned by an
offline string assertion and a SQLite no-op test, nothing more; the only thing actually run this round is
the offline metadata dump. No row above may be reported as "done" without a PG window.

---

## 10. 影响面、工作量与依赖 / Blast radius, effort, dependencies

| 项 / Item | 估计 / Estimate |
|---|---|
| 新增文件 | `0001`、`0002`、`0003`、`governance-migrations.ts`、`governance-migrations.spec.ts`（5 个） |
| 改动文件 | `governance-data-source.ts`（+`migrations`/`migrationsRun`）、`governance-data-source.spec.ts`（互斥断言）、三处文档、`release-precheck.md` |
| 代码量 | 基线以常量 + 循环表达，不手写 117 条 SQL；净增约 500–800 行（含常量与测试） |
| 风险 | 基线误建业务表（已用实体迭代而非手写表名规避）；SQLite 函数默认列（§3.3 已写）；PG 未核（§9） |
| 依赖 | 无新增外部依赖；复用 `better-sqlite3` 做执行半边 |

**建议落地顺序**：① `governance-migrations.ts` + 守卫（先让红出现）；② `0001`；③ `0002`；④ DataSource 接线；
⑤ 文档与检查表；⑥ 有 PG 的窗口补跑 §8 的 1a–1d、2a–2c 与 §9 的未核项。
