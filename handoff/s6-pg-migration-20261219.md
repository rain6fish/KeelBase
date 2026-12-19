# S6 真 PostgreSQL 迁移验证 — 2026-12-19

## 结果

- worktree `KeelBase-wt-s6`，HEAD `d1015e01`，起始工作区干净。
- 首次用 `postgres:17` 失败：`0A000` — 缺 `vector.control`（pgvector 扩展）；改用 `pgvector/pgvector:pg17` 后正常。
- 容器 `s6pg-252718715`，映射 `127.0.0.1:52883`。
- `npm run migration:run`（DB_TYPE=postgres）**exit 0**，全部迁移执行完成。
- 表与索引核对：`site_visit_requests` 存在；索引 `PK_site_visit_requests`、`IDX_d42ec070746dc91466f28fe7cc` 均存在。
- 为专测本条 `down()`：在临时库删除 58 条后续迁移记录后执行 `npm run migration:revert`，**exit 0**，日志为 `DROP INDEX ...` + `DROP TABLE "site_visit_requests"`；复核 `to_regclass` 为空。
- 容器已删除，`docker ps -a` 无 `s6pg*`，端口已释放。

## 边界

- 未改任何产品文件；未启动应用，未跑该模块 HTTP/e2e。
- 生产镜像必须带 pgvector；官方 `postgres:17` 镜像不够。

## 证据

- 迁移：`Server-NestJS/src/migrations/1797656856564-AddSiteVisitRequests.ts`
- 清单：`Server-NestJS/src/config/postgres-migrations.ts`
- 容器与 SQL 读数见本轮命令输出。
