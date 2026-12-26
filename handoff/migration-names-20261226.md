# 治理迁移类名缺 13 位时间戳 — 修复交接（2026-12-26）

## 结论

治理库迁移链的三条迁移类名以 `0001/0002/0003` 结尾，不满足 TypeORM 的命名约定，`runMigrations()`
（即 `migrationsRun` 打开后的启动路径）在跑任何 SQL 之前直接抛：

```
GovernanceBaseline0001 migration name is wrong. Migration class name should have a JavaScript timestamp appended.
```

已按**修法①（改类名/`name` 补 13 位时间戳）**修复。**既有库不会因此重复执行**，理由见下。

## 根因（实测）

TypeORM `MigrationExecutor.getMigrations()`：

```
const migrationClassName = migration.name ?? migration.constructor.name;
const migrationTimestamp = parseInt(migrationClassName.slice(-13), 10);
if (!migrationTimestamp || isNaN(migrationTimestamp)) throw new TypeORMError(`${migrationClassName} migration name is wrong...`);
return new Migration(undefined, migrationTimestamp, migrationClassName, migration);
```

- 校验对象是**实例的 `name` 字段**（缺省回落到类名），取其**末 13 位**转数字；
- 同一个 `name` 随后由 `insertExecutedMigration()` 写进 `migrations.name`，待执行集合按
  `executed.name === migration.name` 过滤；
- 这是**命名规则**问题，不是注册方式问题：类正确注册在 `GovernanceDataSource.migrations` 中，仍会在
  `getMigrations()` 阶段抛错，且在任何 DDL 之前。

复现（临时 SQLite 文件库、未改库）：

```
THREW: GovernanceBaseline0001 migration name is wrong. Migration class name should have a JavaScript timestamp appended.
```

## 两个修法评估

**① 改类名/`name` 补时间戳（已采用）**

- 类名与 `name` 改为 `GovernanceBaseline1785000000001` / `GovernanceBackfillAuditOutcomeTool1785000000002` /
  `GovernanceRepairSerialPrimaryKeys1785000000003`；文件名保留 `0001/0002/0003-` 序号（排序按时间戳，不按文件名）。
- 时间戳取固定治理段 `1785000000000 + 序号`，低于业务链基址 `1785800000000`，即便共用一张 `migrations` 表也不会交错。
- **对既有库安全**：旧的 `GovernanceBaseline0001` 这类名字**根本不可能被写入 `migrations` 表** ——
  `getMigrations()` 在 `insertExecutedMigration()` 之前就抛错。因此不存在「旧名已记录、改名后被看成未执行」
  的行；任何带治理表的既有库要么是 `synchronize`/手工 DDL 建的（无迁移台账），要么是带外包装 runner 跑的
  （记录的是包装名）。两条迁移（`0001`）本身幂等，`0002` 只更新 `outcome IS NULL` 的行，不会覆盖已有值。

**② 改注册方式/自定义 runner（不动类名）**

- TypeORM 校验与记账用的是**同一个字符串**（`name`）。要让「旧名记账 + 新名通过校验」同时成立，只能
  猴补 `MigrationExecutor.getMigrations` 或再包一层带时间戳的适配类；前者依赖内部实现，后者照样换掉
  记账名，对「既有库」这一维度**没有收益**，却多一层维护面。**否决**。

## 回滚

- 回滚 = 把三条迁移的类名/`name` 与 `GOVERNANCE_MIGRATIONS[].migration` 改回 `…0001/0002/0003`。
- 回滚后新库/空库**无法** `runMigrations()`（回到本文根因的报错）；已用修复版跑过的库，其 `migrations`
  行不会被删除，回滚后 TypeORM 视为「那三条未执行」并再次尝试执行 → 因校验先行而抛错。故回滚只在
  「尚未在任何库启用 `migrationsRun`」时成立；当前 `migrationsRun` 仍为 `false`，满足。

## 测试与反向

- 新增守卫（`governance-migrations.spec.ts`「TypeORM runner contract」）：
  1. 每条登记的 `migration` 名末 13 位为数字；
  2. 时间戳唯一且按升序；
  3. **走 `runMigrations()`** 在空 `:memory:` 库上应用三条、台账名与清单一致、第二次运行 0 条；
  4. 模拟「表早于迁移台账」的已填充库：带外建表 + 写入一行已填的 `outcome/tool`，`runMigrations()` 应用
     三条且**不覆盖已有值**，第二次 0 条。
- 原有 22 条守卫保持绿；`governance-data-source.spec.ts` 8 条绿；`tsc --noEmit` 0。
- **反向证**：把三个 `name` 改回旧样子 ⇒ 3 条断言变红，`runMigrations()` 两条用例重现原始
  `migration name is wrong`；恢复后 26/26 绿。

## PostgreSQL 实测（临时容器，已清理）

- 容器 `mignames-pg-20261226`（`postgres:17`，宿主 15493，独立库名 `governance` / `governance_existing` / `governance_nopk`）。
- 空库：`runMigrations()` 3 条 → 台账名与时间戳 `1785000000001/2/3`、8 张表；第二次 0 条。
- 已填充库：带外建表 + `outcome='kept'` 行，`runMigrations()` 3 条、值未被覆盖、第二次 0 条。
- 无主键库：按旧 `0001` 形状建 8 表并删掉 6 条 `_pkey`，`0003` 全部补回。
- 结果：`PG VERIFY PASSED`。容器 `docker rm -f` 后 `docker ps -a --filter name=mignames` 计数 0；
  其余容器（`sunrise-crm-*`）未触碰。

## 改动文件

- `Server-NestJS/src/migrations-governance/0001-GovernanceBaseline.ts`
- `Server-NestJS/src/migrations-governance/0002-BackfillAuditOutcomeTool.ts`
- `Server-NestJS/src/migrations-governance/0003-RepairSerialPrimaryKeys.ts`
- `Server-NestJS/src/config/governance-migrations.ts`
- `Server-NestJS/src/config/governance-data-source.ts`
- `Server-NestJS/src/config/governance-migrations.spec.ts`
- `docs/governance-migration-baseline-design-20261223.md`（命名纪律与类名引用同步）

未推送、未合并。`migrationsRun` 仍为 `false`（生产开关不在本项）。

## 残留

- BL-139 当时用带外包装 runner 跑过的那次，记账名不是本仓类名；若那个库要纳入台账，重跑本链即可
  （幂等、不覆盖数据），但会多出三条记录。属预期。
- 治理链与业务链的 `migrations` 表各自独立（不同数据库），本次未改业务链。
