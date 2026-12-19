# S6 迁移与业务规则 — 2026-12-19

## 结果

- **规则已落地**（commit `238673fd`）：`create()` 要求客户与拜访日期；拜访日期须在「今天起 7 天内（含今天）」；同一客户同一自然周（创建时刻、UTC 周一起算）只允许一份计划，按属主收窄。
- **UTC 周工具**：`Server-NestJS/src/common/time/utc-week.ts`（`utcDay` / `utcWeekOf`），`followup_plans.service.ts` 改为复用同一实现。
- **迁移**：`Server-NestJS/src/migrations/1797656856564-AddSiteVisitRequests.ts`（commit `c74f1dcd`），SQLite/PostgreSQL 双方言；`c512383e` 补 postgres 分支并登记到 `POSTGRES_MIGRATION_GLOBS`。
  - 生成方式：先在临时 SQLite 库跑完既有迁移，再 `migration:generate`，只产出 `site_visit_requests` 一张表；空库直接生成会得到整库基线，已弃用。
- **门禁**：`site_visit_requests` 相关 5 套 38 例全过；`npm run build` exit 0；`npm run lint` 0 error（86 条既有 warning）。
- **未推送、未合并 main**。

## 未做 / 缺口

- `attachments` 手写扩展点与客户关联查询未做。
- Vue/Flutter 测试缺口仍在；本模块 HTTP/e2e 未跑。
- 迁移未在真实 PostgreSQL 上 `migration:run` 验证。

## 证据

- 规则：`Server-NestJS/src/site_visit_requests/site_visit_requests.service.ts:33-74`
- 测试：`site_visit_requests.service.spec.ts`（16 例）
- 迁移：`Server-NestJS/src/migrations/1797656856564-AddSiteVisitRequests.ts`
- 清单：`Server-NestJS/src/config/postgres-migrations.ts`
