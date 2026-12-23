# 独立治理控制平面：部署与接入 / Standalone Governance Control Plane: Deploy & Integrate

> KeelBase 的 AI 治理能力（审计 / Agent Registry / 策略 / 审批 / 副作用）可作为**独立治理台**部署，统一管理多个业务系统的 AI 操作。本文是事实性部署/接入说明。
> The AI governance capabilities (audit / Agent Registry / policy / approvals / side effects) can be deployed as a **standalone control plane** that centrally governs AI operations across multiple business systems. This is a factual deploy/integration guide.

---

## 一、治理台部署 / Deploy the Control Plane

### 1.1 本地 / Local

```bash
cd Server-NestJS
GOVERNANCE_PORT=3100 npm run start:governance
# 独立治理库（sqlite）：data/governance.sqlite（开发/暂存：synchronize 建表；生产不建，见 §1.3）；端口默认 3100
```

### 1.2 Docker / Compose

```bash
# 一键：治理控制平面 + sidecar（零代码接入网关）
docker compose up governance sidecar
# governance：复用 Dockerfile server target，独立容器连 postgres 的 governance 库；健康 GET /api/v1/ai/health
#   ⚠ 这条命令只起进程，不建治理库的表 —— NODE_ENV=production 时 synchronize 是关的，迁移开关 `migrationsRun` 也未打开（见 §1.3）
# sidecar：业务系统 LLM base_url → http://sidecar:3200/v1 即零代码接入（审计 + 工具门控）；健康 GET /v1/health
#   env 覆盖：SIDECAR_UPSTREAM_URL/KEY（转发真实 LLM）、SIDECAR_TOOLS（工具风险级清单，默认全 R1 自动）
```

> 治理库连接配置：`GOVERNANCE_DB_PATH`（sqlite）或 `GOVERNANCE_DB_HOST/PORT/NAME`（postgres，默认库名 `governance`）。未配置时回落主库连接信息，但**库名/路径独立**（避免治理台连业务库）。

### 1.3 全新生产治理库：没有谁替你建表 / A Fresh Production Governance Database: Nothing Creates Its Tables

A reachable connection is not a schema. `docker/init/002-create-governance-db.sql` creates the empty `governance` database on a first `pgdata` init and creates no tables in it. The console's own data source sets `synchronize: nodeEnv !== 'production'` (`synchronize:` in `src/config/governance-data-source.ts`), so one development or staging run against that database creates its eight tables and any number of production runs creates none. A governance-owned migration chain does exist — `src/migrations-governance/0001-GovernanceBaseline.ts` and `0002-BackfillAuditOutcomeTool.ts`, listed in `src/config/governance-migrations.ts` — but it is **wired, not enabled**: `migrationsRun` is `false` in the same data source, so a production start runs neither. Until that switch is opened (a PostgreSQL window, since the PostgreSQL branch has not been executed against a real database), the paragraph above stands unchanged. Before the first production start, either run the console once against the database out of process with `NODE_ENV=development` (or `staging`) and stop it once the tables exist, or create the eight tables by hand, mirroring the eight entities registered in `src/config/governance-data-source.ts`: `ai_audit_logs`, `ai_daily_usage`, `ai_tool_side_effects`, `ai_agents`, `ai_confirmation_requests`, `ai_governance_policy`, `ai_governance_policy_history`, `audit_chain_lock`. The business-side migrations do not help: they create the same-named tables in the **business** database, not in the governance one.

What *is* verified is the migration SQL itself on the SQLite branch: `cd Server-NestJS && npx jest src/config/governance-migrations.spec.ts` runs it on an empty `:memory:` database, bypassing the `migrations` bookkeeping, twice — 8 tables / 117 columns / 12 indexes and the lock row, no throw on the second run. The PostgreSQL branch is covered only by the static column-set check and review.

A missing schema does **not** stop the process. `GET /api/v1/ai/health` answers `{ok: true}` without touching the database (`src/governance/governance.controller.ts:23-29`), so the container is reported healthy, the `sidecar` service starts through `depends_on: service_healthy`, and the first governance endpoint that reads a table fails with `relation "ai_audit_logs" does not exist` (postgres) or `no such table: ai_audit_logs` (sqlite). Writes fail the same way — `external/audit` locks `audit_chain_lock` inside its transaction (`src/governance-shared/services/audit.service.ts:263`). A green health check is not readiness. Verified 2026-12-23 by initializing `GovernanceDataSource` with `NODE_ENV=production` against a fresh sqlite file: zero tables created, both probes failed as above; the same probe with `NODE_ENV=development` created all eight.

连接通了不等于表在了。`docker/init/002-create-governance-db.sql` 只在 `pgdata` 首次初始化时建出**空的** `governance` 库，库里一张表都不建。治理台自己的数据源写死 `synchronize: nodeEnv !== 'production'`（`src/config/governance-data-source.ts` 的 `synchronize:`）：开发/暂存对它跑一次会建出八张表，生产跑多少次都不建。治理库**另有**自己的迁移链 —— `src/migrations-governance/0001-GovernanceBaseline.ts` 与 `0002-BackfillAuditOutcomeTool.ts`，清单在 `src/config/governance-migrations.ts` —— 但它**已接线、未启用**：同一个数据源里 `migrationsRun` 是 `false`，生产启动两条都不跑。在这个开关打开之前（需一个 PostgreSQL 窗口，因为 PG 分支尚未在真实库上执行过），上面那段一字不变。首次生产启动之前，二选一 —— 用 `NODE_ENV=development`（或 `staging`）对这个库把治理台跑一次、看到表建好后停掉；或者按 `src/config/governance-data-source.ts` 登记的八个实体手工建这八张表：`ai_audit_logs`、`ai_daily_usage`、`ai_tool_side_effects`、`ai_agents`、`ai_confirmation_requests`、`ai_governance_policy`、`ai_governance_policy_history`、`audit_chain_lock`。业务侧迁移帮不上忙：它建的是**业务库**里的同名表，不是治理库里的。

已验证的只是迁移 SQL 在 SQLite 分支上的表现：`cd Server-NestJS && npx jest src/config/governance-migrations.spec.ts` 在空 `:memory:` 库上绕开 `migrations` 记账真跑两次 —— 8 张表 / 117 列 / 12 个索引 + 锁行，第二次不抛。PostgreSQL 分支只到静态列集检查与人工审，不在此用例内。

缺表**不会**让进程停住。`GET /api/v1/ai/health` 不碰数据库、直接回 `{ok: true}`（`src/governance/governance.controller.ts:23-29`），于是容器被报成健康，`sidecar` 顺着 `depends_on: service_healthy` 起来，而第一个读表的治理端点会以 `relation "ai_audit_logs" does not exist`（postgres）或 `no such table: ai_audit_logs`（sqlite）失败。写侧同样死：`external/audit` 在事务里要锁 `audit_chain_lock`（`src/governance-shared/services/audit.service.ts:263`）。**健康检查绿不等于能用**。2026-12-23 实测：以 `NODE_ENV=production` 对一份全新 sqlite 文件初始化 `GovernanceDataSource`，建出 0 张表、两次查询按上述报错；同一探针换 `NODE_ENV=development` 建齐八张表。

### 1.4 升级既有的治理库 / Upgrading an Existing Governance Database

The control plane owns its own database and registers its own migration chain, but the chain is **wired and not enabled**. `src/config/governance-data-source.ts` lists `migrations` from `src/config/governance-migrations.ts` (`0001-GovernanceBaseline` freezes the eight tables' column set, `0002-BackfillAuditOutcomeTool` adds and backfills `outcome`/`tool`), yet carries `migrationsRun: false` — the PostgreSQL branch has not been executed against a real database, so the switch waits for a PostgreSQL window. Until it is opened, **no KeelBase upgrade alters the governance database at startup**, and the column-set guard (`npx jest src/config/governance-migrations.spec.ts`) proves the chain's SQL on SQLite only. A **fresh** database is exactly the case §1.3 covers — a development run creates its tables, a production run does not, and the business-side migrations fill only the business database. An **existing** production governance database is not altered by any KeelBase upgrade. The eight tables it shares with the business database — `ai_audit_logs`, `ai_daily_usage`, `ai_tool_side_effects`, `ai_agents`, `ai_confirmation_requests`, `ai_governance_policy`, `ai_governance_policy_history`, `audit_chain_lock` — must therefore be brought forward by hand whenever a release changes one of them, until `migrationsRun` is opened; from then on this section describes the manual override, not the normal path. Running the business migration is not enough: the console reads those tables through the same entity classes, so a column the business database has and the governance database does not is a runtime failure (`column "write_claim_id" does not exist`), not a degraded read.

Check the two schemas against each other and apply the difference to the governance database **before** starting the console. Since the console's release notes name the change, the statement is one line — for example, the statement added with the audit → claim forward edge (`1845000000000-AddAuditWriteClaimLink`):

```sql
-- postgres and sqlite alike / 两种方言同一条
ALTER TABLE "ai_audit_logs" ADD "write_claim_id" integer;
```

这段要单独写成一条规矩：**治理库自有迁移链已接线、未启用**。`src/config/governance-data-source.ts` 的 `migrations` 取自 `src/config/governance-migrations.ts`（`0001-GovernanceBaseline` 冻结八张表的列集，`0002-BackfillAuditOutcomeTool` 加 `outcome`/`tool` 并回填），但同一份配置里 `migrationsRun` 是 `false` —— PostgreSQL 分支尚未在真实库上执行过，开关等一个 PG 窗口。在它打开之前，**任何 KeelBase 升级都不会在启动时改动治理库**；列集守卫（`npx jest src/config/governance-migrations.spec.ts`）只在 SQLite 上证明链条 SQL。**全新**的库正是 §1.3 说的那种情况 —— 开发态启动建得出表，生产态建不出，业务侧迁移只填业务库；**既有的**生产治理库**不会**被任何 KeelBase 升级改动。因此，只要某个版本改了它与业务库共用的八张表（`ai_audit_logs`、`ai_daily_usage`、`ai_tool_side_effects`、`ai_agents`、`ai_confirmation_requests`、`ai_governance_policy`、`ai_governance_policy_history`、`audit_chain_lock`），在 `migrationsRun` 打开之前就必须**手工**把它们补到同一个形状；打开之后，本节描述的是手工兜底，而不是常规路径。只跑业务侧迁移**不够**：治理台读的是同一批实体类，业务库有、治理库没有的那一列不是「降级读」，而是运行时失败（`column "write_claim_id" does not exist`）。

启动治理台**之前**，先把两边 schema 对一遍，把差集应用到治理库。因为发布说明会点名这一处，语句通常只有一行 —— 例如随「审计行 → 占位行正向边」一起加的那条（`1845000000000-AddAuditWriteClaimLink`）：

```sql
-- 两种方言同一条 / postgres and sqlite alike
ALTER TABLE "ai_audit_logs" ADD "write_claim_id" integer;
```

---

## 二、业务系统接入 / Integrate a Business System

业务系统（KeelBase 主应用 / Java / Node / Python）配两个环境变量即接入：

```bash
GOVERNANCE_URL=http://<governance-host>:3100   # 治理台地址
GOVERNANCE_API_KEY=<shared-key>                 # 与治理台共享的服务身份密钥
```

接入后效果：
- **审计双写**：AI 审计事件写本地库 + 异步上报治理台（`source` 保留业务系统来源）
- **副作用双写**：AI 写副作用写本地 + 上报治理台（幂等键去重）
- **策略下发**：业务系统可拉取治理台实时策略（工具开关 / 确认 / 角色白名单 / 审计粒度）
- **撤销回调**：治理台撤销副作用 → 回调业务系统软删目标（`GOVERNANCE_TARGET_URL` 配置业务系统地址）

> **未配置 `GOVERNANCE_URL` 时完全本地**——默认行为不变，双写是可选的渐进接入。

---

## 三、双向能力矩阵 / Capability Matrix

| 方向 | 端点 | 认证 |
|---|---|---|
| 业务系统 → 治理台 | `POST /api/v1/external/audit`（审计上报）· `POST /api/v1/external/effects`（副作用上报）· `GET /api/v1/external/governance/policy`（策略下发） | `GOVERNANCE_API_KEY`（x-api-key / Bearer） |
| 治理台 → 业务系统 | `POST /api/v1/internal/effects/revoke`（撤销回调） | `GOVERNANCE_API_KEY` |
| 治理台管理 | `/api/v1/audit/*` · `/api/v1/ai/agents` · `/api/v1/ai/governance/policy` · `/api/v1/ai/confirmations/pending\|decided` · `/api/v1/ai/tool-effects` | admin JWT（共享 `JWT_SECRET`） |

治理台管理端认证复用 JWT（与业务系统共享 `JWT_SECRET`，`role: admin` 可访问治理端点）；服务身份（业务系统互调）用 `GOVERNANCE_API_KEY`。

---

## 四、治理 sidecar：零代码接入 / Governance Sidecar: Zero-Code Access

> **S-1（治理能力 2.0 嵌入广度）**：业务系统**不写任何集成代码**，只把 LLM base URL 指向 sidecar，AI 调用即自动上报治理台审计（AI 流量可见性）。语言无关（任意 OpenAI 兼容 client：LangChain / LangChain4j / 自研）。

```bash
# 启动 sidecar（转发真实 LLM + 上报治理台审计）
SIDECAR_UPSTREAM_URL=https://api.deepseek.com SIDECAR_UPSTREAM_KEY=<key> \
GOVERNANCE_URL=http://<governance>:3100 GOVERNANCE_API_KEY=<shared-key> \
npm run start:sidecar          # 默认 :3200
```

**接入**：业务系统 LLM 配置 `base_url = http://<sidecar>:3200/v1`（+ 可选 `x-user-id` 头归因）。AI 调用经 sidecar → 治理台审计（请求消息摘要 + 响应 tokens/耗时，`source=sidecar`）。

**S-2 ✅ 已完成（工具调用门控 / 确认 / 策略应用）**：sidecar 从「审计代理」升级为「策略执行点」——解析 LLM 响应中的 `tool_calls`，按工具风险级（[ai-governance-protocol.md](../protocols/ai-governance-protocol.md) §4.3）门控：
- **R5 阻断**：工具调用被替换为拒绝说明，不落到业务系统；
- **R3/R4 确认**：hold-and-release——响应剥离 tool_calls 并附 `confirmation` token，业务系统 `POST /v1/confirmations/:token { decision: "approve" }` 取回原工具调用，`reject` 得拒绝响应；
- **R0-R2 自动**：原样放行；
- **治理策略实时生效**：sidecar 周期拉取 `GET /external/governance/policy`（enabled / requiresConfirmation 覆盖），治理台改策略 60s 内生效；**B2 实时推送**：配置 `SIDECAR_CALLBACK_URL`（sidecar 可访问地址）后，启动时向治理台注册回调，策略变更（apply-preset / PUT policy）**秒级推送**到 sidecar（`POST /v1/policy`，服务身份），轮询保留作兜底；
- 每次工具调用的风险级 + 决策 + 参数摘要上报治理台审计（`action=tool_call` / `confirmation`）。

```bash
# 业务系统工具清单（name → 风险级，S-2 门控依据；未配置工具默认 R1 自动）
SIDECAR_TOOLS='[{"name":"send_email","riskLevel":"R3"},{"name":"get_weather","riskLevel":"R1"}]' \
SIDECAR_DEFAULT_TOOL_RISK=R1 \
SIDECAR_CALLBACK_URL=http://sidecar:3200 \
npm run start:sidecar
```

> **30 分钟上手**：按 [adoption-30min.md](adoption-30min.md) 5 步接入，配套 `verify-governance-adoption.mjs` 一键验收。
> **多系统演示**：`demo-multi-system.mjs` 一个治理台管两个异构业务系统（统一审计 + 共享门控 + 跨系统哈希链），见 [multi-system-demo.md](multi-system-demo.md)。

## 五、相关 / Related

- [governance-capability.md](../governance-capability.md) — 治理能力与演进方向
- [ai-governance-protocol.md](../protocols/ai-governance-protocol.md) — 治理协议（审计链 / 委托 token / 风险分级）
- [ai-bridge.md](ai-bridge.md) — 存量系统 AI 化接入
