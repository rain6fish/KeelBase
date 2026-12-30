# 「未覆盖」独立退出码（2026-12-30）

仓：`D:/Rain6fish/KeelBase` · 前置：`handoff/checkall-coverage-20261229.md`（空转口封堵）留下的副作用。
本批只拆分退出码语义与 `check:all` 的计分，不改各门禁本来判什么；**未推送、未合并**。

## 0. 结论

- **新码 = 4**，全仓此前无占用（`grep` `exit(4)` / `exitCode = 4` 在两目录内 0 命中）。
- 改 **4 个脚本 + 4 个测试 + 1 个 pin 文件**：
  - `scripts/check-business-specs.mjs:39,45` — 两处「未覆盖」改退 `NOT_COVERED_EXIT`（:21 从 `check-all-core` 导入）；
  - `scripts/check-commit-order.mjs:544` — 空区间改退本地常量 `NOT_COVERED_EXIT = 4`（:86；vendored 副本刻意不带本地 import）；
  - `scripts/check-all-core.mjs:73` 新增 `NOT_COVERED_EXIT = 4` / `isNotCovered()`（:75），`runSteps` 返回 `{ failures, notCovered }`（:100-134），`summarize` 单列未覆盖（:137 起）；
  - `scripts/check-all.mjs:159` 把 `notCovered` 传给汇总；退出码仍只由 `failures` 决定（`exitCodeFor` 未变）。
- **`check-dependency-scan.mjs:711` 的 exit 3 原样保留**（`unexpected failure`，真错误）。

## 1. `delivery-baseline-ci.mjs` 的判断：改

它的 exit 3 =「读得到、但钉住提交没有 CI run」= **未观测/未覆盖**，文件头与 `delivery-baseline.sh:246` 都写明
「unverified, never red」—— 与本次要拆的语义同类，不是失败。留在 3 会让「未覆盖」与 dependency-scan 的
「意外失败」继续共用一个码，正是本任务要消除的歧义。故：

- `scripts/delivery-baseline-ci.mjs:152` → `exit(4)`，头注释同步（0/1/2/4）；
- `scripts/delivery-baseline.sh:246` → `4) crit "ci" UNVERIFIED ...`；
- `scripts/delivery-baseline-ci.test.mjs:63-67` 期望码改 4。
- 它**不在** `check:all` 内（只由 `delivery-baseline.sh` 消费），故不影响本门计数，只影响基线脚本的分支。

## 2. `check:all` 的计分（项 2）

- 退出 4 的步骤打印 `○ ... not covered`（不再是 `✗`），进 `notCovered` 列表，**不进 `failures`** ⇒ `exitCodeFor` 返 0。
- 汇总两种形态都会点名未覆盖：只有未覆盖时 `[check-all] N/M 通过，K 项未覆盖`；有失败时 `...，K 项未覆盖` 并单列 `○` 行。绝不静默算通过。

## 3. 判据读数

| 判据 | 怎么造 | 读数 |
|---|---|---|
| 空区间不再红 | 真检查器 + 真执行器（新用例 `an empty commit range reaches check:all as not covered`） | `○ check:commit-order ... [exit 4]`，`exitCode=0`，汇总 `1 项未覆盖` |
| 真错误仍红 | 模拟 dependency-scan 的 exit 3（`node -e "process.exit(3)"` 走真 `runSteps`） | `✗ check:dependency-scan ... [exit 3]`，`exitCode=1`；用例 `exit 3 stays a failure, never not covered` |
| 全量 | `npm run check:all` | 提交前 **38/38 全过（62.0s）**；提交后复跑 **38/38 全过（39.7s）** —— 后者让 `check:commit-order` 判本批提交本身，无 `○` 行即代表它判过且干净 |
| 套件 | `npm run cli:test` | **592/592 通过（36.0s）** |

## 4. 注意（未完成）

- `check-commit-order.mjs` 是 `KeelBase-Vue-Pro` 的 vendored 副本。当天先只改本地副本，期间 pin 用
  `upstreamSha256` + `divergence` 记过一次偏离；随后在上游仓 `KeelBase-Vue-Pro` 本地提交了同一改动
  （空区间退 4；它的 `scripts/gates.mjs` 把 `commit-order` 的 `undecidedExitCode` 声明为 4，`gates.test.mjs` 同步），**尚未推送**。
- **pin 已前移到上游 `3153dfed093d2fac60637ecb7bba3a99080baf2c`**：主仓副本用
  `git show 3153dfed09:scripts/check-commit-order.mjs` 逐字节覆盖，`sha256` = 上游文件摘要
  `fd442ffa…a145`，`upstreamSha256` 与 `divergence` 删除（副本已无偏离）。
  **注意**：该 `sourceCommit` 目前只存在于本机上游仓，**上游推送之前它对别人不可验证**；若上游在推送前被
  rebase/改写，pin 会指向一个不存在的提交（pin 用例只哈希本地副本，仍会绿，所以这条要靠人记住）。
  上游推送后若 SHA 变了，按新 SHA 再前移一次即可。
- `Server-NestJS/specs/protocol/scripts/` 下另有一份更旧的快照（pin 到 `0861e60c`），属协议向量集，不在 `check:all`，本批未动。
