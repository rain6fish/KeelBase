# 未进 main 分支内容评估 · `claude/eloquent-hofstadter-16ed67`

日期：2026-12-26 ｜ 性质：**只读评估**，未改代码、未提交、未推送、未合并、未删分支。

> 选取口径：按提交时间倒序，这是 `s6-import-1218` 之后最新的一条未合分支（12-16）。

## 结论

- **是什么**：AW-11 可达性读者的 **CI lane 初版**——一个 `audit-reachability` job（148 行）+ 治理部署
  手册两段（+8/−2）；1 个提交、2 个文件、无产品代码。
- **是否重复**：**主体已被 main 的 `aw11-reachability-postgres` 取代，且原样并入会红**。
- **推荐**：**不并入**；分支留着待用。唯一在 main 中找不到对应物的只有一处「不变式守卫」（约 10 行，
  需按 main 的 job 结构改写），价值小、可另行补。

## 事实读数

| 项 | 读数 |
|---|---|
| 分支 tip / base | `b8d9bb71` / `061215df`（12-16） |
| 相对 main | 领先 1、落后 225 |
| 是否 main 祖先 | 否 |
| 变更 | `.github/workflows/ci.yml` +148 · `docs/manual/governance-deploy.md` +8/−2 |
| worktree / archive tag | 无 / 无 |
| 认领表 §3 | 无该分支、无 AW-11 在途认领 |

## 为什么原样并入会红

- 分支 job 把读数写成 `reading-narrow.json` / `reading-full.json` 后**整文件 `JSON.parse`**。
- main 的 `measure-audit-reachability.ts` 自 `2018f951`（12-17）起，`--json` 只打**一行带哨兵**的
  机读行（`AW11_READING {json}`，`measure-audit-reachability.ts:64-71`）；整文件解析必然 `SyntaxError`。
- 分支 job 名与守卫里 grep 的 `audit-reachability:`、`reading-narrow.json`、`reading-full.json`
  在 main 里都不存在（main 的 job 叫 `aw11-reachability-postgres`）。

时间线：分支提交 12-16，哨兵与 `assert-aw11-reachability.mjs` 12-17 进 main —— 这是**前身**，
不是并行撞车。

## 逐项覆盖比对

| 分支内容 | main 对应 | 判定 |
|---|---|---|
| `audit-reachability` job（真 PG + 播种 + 两次读数） | `aw11-reachability-postgres` job：播种 → `--self-test`（负向自测）→ 取读数 → `assert-aw11-reachability.mjs` 断言 | main 更强 |
| 全窗期望：checked 66；claim 14 `no_write_claim_id`；effect 16；confirmation 16；notApplicable 3+3 | `assert-aw11-reachability.mjs` 钉的**同一组数**（`EXPECTED_CHECKED = 66` 等） | 完全相同 |
| 窄窗 `--since 30m` 必须 5 条全 linked | 无独立步骤 | **被全窗精确集蕴含**：窄窗 5 条属于那 66 条，任一条 unlinked 都会把 14/16/16 改数而红；`checked=0` 也与 66 不等 |
| 不截断（`--limit`） | assert 检查 `truncated !== false`、`matched === 66` | 相同 |
| 文档：加列不等于回填、`unlinked(no_write_claim_id)` 是设计 | `docs/manual/operations.md:147` 已写明「旧库缺少该列时，历史审计行如实报 `no_write_claim_id`，这是设计而不是故障」 | 语义已有；分支另加的两句只是指向 `measure:reachability` 与 CI job（且 job 名已过时） |
| `workflow-invariants` 里新增「可达性 lane 保留两次读数」守卫 | **无**（main 的 invariants 只守快照 lane） | **唯一缺口**，但需按 main 结构重写 |

## 反向判据：若「丢弃」，凭什么说没有能力损失

1. **没有失去任何断言**：分支两次读数的数字与 main 的 assert 完全相同；窄窗与截断都被全窗精确集覆盖。
2. **main 的 lane 更严**：多了哨兵定位（读数只能来自哨兵行，尾部日志不能冒充）与 `--self-test`
   （把已知错误读数喂进同一套检查，防止断言日后被改成恒通过）。
3. **守卫的目的部分已被覆盖**：`--self-test` 防的是「断言变成 no-op」；守卫防的是「整段读数从 job 里
   被删掉」。后者确实没覆盖，但其价值是 CI 配置自审的残余，main 在 F-139 注释里已公开承认
   「CI 配置无法当自己的最后一位评审」。
4. 未跑分支 job（它在本机不可跑 CI）；结论基于静态比对，足以判定「原样必红」。

## 若将来要做，最小改动

- 不建议整支并入。若要把唯一缺口补上：在 main 的 `workflow-invariants` 里加一步，grep
  `aw11-reachability-postgres:`、`assert-aw11-reachability.mjs --self-test`、
  `assert-aw11-reachability.mjs /tmp/aw11-reachability.json`；并沿用 F-139 的残余声明。
- 文档两段不必搬（`operations.md:147` 已覆盖语义）；若要加指向，须写 main 的 job 名。

## 操作记录

- 只读：`git log/diff/ls-tree/merge-base/rev-list/worktree/tag`、`grep`、读 main 的 `ci.yml`、
  `assert-aw11-reachability.mjs`、`measure-audit-reachability.ts`、`operations.md`、认领表。
- 未跑任何命令于分支；未提交、未推送、未合并、未删分支。
- 交接件在 `KeelBase-Private/handoff/` 有同名副本（内容一致）。
