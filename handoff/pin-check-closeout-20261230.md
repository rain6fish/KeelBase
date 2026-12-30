# pin 前移 + 新检查的收尾核对（D30，2026-12-30）

任务：核 `f6b10cff`（pin 前移）与 `a4d9a92b`（新检查）的关系、新检查的三种边界、未推盘点、
check:all / cli:test 读数、推送顺序的中间态。只读核对，未改代码、未推送、未合并。
本文件与 `handoff/push-order-pin-20261230.md`（另一会话，未跟踪）同题；结论独立复算，未采信其数字。

## 项 1 · 两个提交的关系

- `f6b10cff`（pin 前移到 `3153dfed09`）是 `a4d9a92b`（新增 `scripts/commit-order-pin.mjs` 与其测试）的**祖先**：
  `git merge-base --is-ancestor f6b10cff a4d9a92b` 成立，反向不成立；`git log --oneline -6` 为线性历史，
  HEAD = `a4d9a92b`，两笔都在 `main` 上（`git branch --contains` 均为 `main`）。
- 即：**不需要 rebase 或补并**——新检查是在前移后的 pin 之上写的，先 pin、后检查，顺序正确。

## 项 2 · 新检查的三种边界（实跑）

检查本体 `scripts/commit-order-pin.mjs`：`UPSTREAM_ENV='KEELBASE_VUE_PRO_DIR'`（:34），
缺省 `../KeelBase-Vue-Pro`（:36-40）；三问：`cat-file -e <sha>^{commit}`（:57）、
`cat-file blob <sha>:<path>`（:67）、LF 归一后比摘要（:76-87）。

1. **无上游检出**（`KEELBASE_VUE_PRO_DIR` 指向不存在路径）：
   `node --test scripts/check-commit-order.test.mjs` → 18 pass / 0 fail / **1 skipped**，exit 0；
   跳过行原文含 `NOT VERIFIED — no upstream checkout found … 未核：未找到上游检出`（`scripts/check-commit-order.test.mjs:345-349`）。
   **不红，也不静默**：SKIP 带理由进日志；但 CI 只读退出码（`.github/workflows/ci.yml:876-877`、`:888`），
   该 job 仍显示绿色——「未核」只存在于日志文本，没有任何聚合计数把它翻成红。这是设计口径（SKIP ≠ pass），
   但只要有人只看颜色而不看日志，就会读成「pin 已核」。
2. **上游检出在、断网**：`GIT_TRACE2_EVENT` 实测，真实 pin 用例只起两条子进程，均为
   `git -C <VP> cat-file …`；trace 中 `connection/transport/fetch` 事件为 **0**。全量克隆下确为纯本地对象读取。
3. **partial clone 且对象只在远端**（理论误红面，已用最小仓实测）：
   - 构造：`git clone --filter=blob:none` 的最小上游，commit 在本地、blob 标 `?`（只在 promisor 端）。
   - **promisor 可达**：`cat-file blob` 会**静默触发一次 `fetch origin --filter=blob:none`**
     （trace 可见 `cat-file → fetch → git-upload-pack`），随后通过。结果 `ok`，但（a）发生了网络请求，与模块
     docstring「reads local objects only — no remote calls」（`scripts/commit-order-pin.mjs:14`）在该形态下不符；
     （b）检查会向被检检出里写对象，有副作用。
   - **promisor 不可达**：`missing-path` **红**，文案「`scripts/pinned.mjs` does not exist at <sha>」——
     文件其实存在、只是对象不在本地，**归因是错的**。这就是误红面：触发条件 = 本机 VP 检出是 partial clone
     （或任何 blob 缺失的克隆）+ 远端取不到；影响 = cli:test 红且提示指向「重新 vendor、挪 pin」，
     会把一次环境问题读成 pin 悬空。
   - 额外边角：`KEELBASE_VUE_PRO_DIR` 指向一个**存在但不是 git 仓**的目录 → `missing-commit` 红，
     文案「pin 指向悬空 SHA」，同样把环境错误说成 pin 错误（实测 exit 1）。
   - 现状：本机 VP 是完整检出（`.git` 291M），两处误红面均不触发。

## 项 3 · 未推盘点（`git log origin/main..HEAD --oneline`，两远端一致）

**7 笔**（盘点开始时为 6 笔；核对期间另一会话提交了第 7 笔 `e770d3ab`，即 `handoff/push-order-pin-20261230.md`），
全部是检查/文档提交，无功能面：

1. `32adff57` fix(scripts): tighten the wiring criterion and count generated modules
2. `788d35e1` fix(checks): give "not covered" its own exit code（exit 4）
3. `ec98997f` docs(handoff): post-commit check:all reading
4. `13ce2f40` docs(handoff): upstream fix committed locally
5. `f6b10cff` chore(checks): move the pin to `3153dfed09`
6. `a4d9a92b` test(checks): sourceCommit existence check
7. `e770d3ab` docs(handoff): push-order window assessment（核对期间另一会话提交，仅文档）

今晚推送会把这 7 笔带上去（`KeelBase|github` 与 `KeelBase|origin` 两行）。同表里 VP 还有 5 笔未推
（`cc4b5a4e08` / `b977897ca0` / `61d1c80dd9` / `3153dfed09` / `32e8e079c7`），
`3153dfed09` 目前**不在任何远端分支**上（`git branch -r --contains` 为空，两远端均试过）。

## 项 4 · 当前 HEAD 读数

读数取自 `a4d9a92b` 的工作树（核对期间 HEAD 前进到 `e770d3ab`，该笔只加一份 handoff 文档，不影响门禁）。

- `npm run check:all`：**38/38 全过，78.4s**，exit 0（临时只读机快于既往 134–150s）。
- `npm run cli:test`：**597 tests / 597 pass / 0 fail / 0 skipped**，exit 0（42.4s，本机有 VP 检出，真实 pin 用例实际执行）。
- 口径更正（相对另一份 handoff）：check:all **确实跑** `check:commit-order`（提交信息门，0.7s 绿），
  只是**不跑** pin 的那条测试——后者只在 cli:test 里（`scripts/check-all.mjs` 走 `coveredNames`；
  `cli:test` 列在「本门未覆盖」一节）。

## 项 5 · 推送顺序的中间态（只评估，未动脚本）

- 顺序：`KeelBase|github` 在 `scripts/push-all-repos.sh:349`，`KeelBase-Vue-Pro|origin` 在 `:364`；
  表中还隔着 `KeelBase|origin`、Private×2、java-starter×2、4J×2。
- 窗口 = 主仓 GitHub 推完 → VP origin 推完。按本机推送日志的 `OK` 行读数：
  - 12-20 19:24:23 → 19:28:11（3m48s）；12-29 21:17:25（第 2 次尝试）→ 21:24:58（第 3 次）**7m33s**；
    其余夜晚多在 1–2 分钟内，最快数十秒。
  - 12-23：VP origin 三次重试全失败，窗口**不闭合**，直到 12-24 21:50:10 VP 推成功才关（约 24h）。
- 谁受害：
  1. CI 不受影响——两类 job 均无 VP 检出，真实 pin 用例走 SKIP（见项 2.1）。
  2. 本机不受影响——检查读本地算法，本机 VP 已有 `3153dfed09`；check:all 不含该测试。
  3. 真正的面：窗口内**新克隆主仓 + VP 停在旧提交**的人跑 cli:test 会红 `missing-commit`，
     文案指向「重新 vendor」；VP 的 GitHub 侧若像 12-23 那样整晚失败，这个面会持续到 VP 推上去。
- 结论：**可以不改脚本**。表头已写明的「被 pin 的仓先推」纪律（契约在 `:339-341` 最前）本身就是正确做法，
  本表只是多了一条同类依赖；把 VP 挪到 KeelBase 之前属于结构改动，不在本任务范围。
  成本最低的处置（若想压到零窗口）：今晚先手动推一次 VP；**不要**用 `PUSH_TARGETS` 换序
  （`:344-346` 注明仅测试用、覆盖整张表，配错会被当正常推送执行）。

## 建议给后续

- 误红面（partial clone / 非 git 目录）的文案归因不准，可在 `missing-path` / `missing-commit` 分支里
  区分「对象不在本地且 promisor 取不到」与「确实不存在」；本次不修（超出任务范围）。
- VP 推上去之前，任何外部消费者都无法验证 `sourceCommit`；推完后本机 `cli:test` 读数应保持 597。
