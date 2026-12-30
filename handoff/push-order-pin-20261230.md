# 推送顺序 vs 新 pin 的中间态评估（D30，2026-12-30）

任务：主仓 `check-commit-order.vendor.json` 的 `sourceCommit` 现指向 Vue-Pro 的 `3153dfed09`（本地未推）。
推送脚目标表中主仓（第 349 行）先于 Vue-Pro（第 364 行）推送。评估中间态风险、未推盘点、check:all 现状。
只读评估，未改脚本、未推送。

## 结论（先看这个）

**可以接受，不必处置。** 该中间态对 CI 与对本机都没有可受伤的面；剩下一个需要人工核对的点：VP 的 GitHub
远端若整晚推失败（12-23 实证过），窗口会延续到下一次成功推送。想把它压到零，成本最低的是**今晚先手动推
一次 VP**（一条命令），不必动脚本、也不必用 `PUSH_TARGETS`。

## 1 · 中间态有多长

窗口 = `KeelBase|github` 推送完成 → `KeelBase-Vue-Pro|origin` 推送完成（两者之间还隔着 KeelBase|origin
（Gitee）、Private ×2、java-starter ×2、4J ×2 共 7 个目标，每个都先 fetch 再 push）。

近 10 晚日志实测：

| 日期 | 主仓 GitHub OK | VP origin OK | 间隔 |
|------|----------------|--------------|------|
| 12-20 | 19:24:23 | 19:28:11 | 3m48s |
| 12-21 | 19:15:26 | 19:16:07 | 41s |
| 12-22 | 21:11:05 | 21:11:58 | 53s |
| 12-24 | 21:16:28 | 21:17:28 | 1m00s |
| 12-25 | 19:06:50 | 19:07:58 | 1m08s |
| 12-26 | 21:16:09 | 21:23:42 | 7m33s（前面多轮 fetch/push 重试各 60s） |
| 12-28 | 21:11:02 | 21:12:16 | 1m14s |
| 12-29 | 19:43:51 | 19:45:28 | 1m37s |
| 12-30 | 21:11:11 | 21:13:09 | 1m58s（按裁定「一起推」，未预推） |
| **12-23** | 21:18:59 | **整晚 FAIL**（GitHub 443 连不上，3 次重试；Gitee 成功） | 不闭合 |

口径：典型 1–2 分钟，最好 41s；网络差时被 60s 重试撑到 7 分钟量级；**VP 的 GitHub 远端失败时窗口不闭合**，
延续到下一次成功运行（或手动推送）。

## 2 · 谁会在中间态受伤

逐项核过，受伤面基本为空：

1. **CI：不受影响，两道都不查远端存在性。**
   - `.github/workflows/ci.yml:873-875` 的 commit-order job 只跑 `check-commit-order.mjs`（判提交信息）与
     `node --test scripts/check-commit-order.test.mjs`；CI 里没有 VP 检出，真实 pin 用例走 `t.skip()`
     （`scripts/check-commit-order.test.mjs:341-350`，SKIP 文案 `NOT VERIFIED … 未核`），退出 0。
   - cli-test job 跑 `npm run cli:test`（`package.json:35`，glob `scripts/*.test.mjs`），同样无 VP 检出 ⇒ 同一条 SKIP。
2. **本机：永远绿。** 检查器（`scripts/commit-order-pin.mjs:35-42`）读的是**本地** VP 检出的对象，
   而本机 VP 检出里已有 `3153dfed09`；上游远端有没有推不影响本机读数。
3. **`npm run check:all`：不包含这条检查。** 它逐个跑 `package.json` 里的 `check:*`——会跑
   `check:commit-order`（`package.json:65`，只跑检查器本体判提交信息），但**不跑**
   `scripts/check-commit-order.test.mjs`，新增的 pin 用例只在 `cli:test` 里；故 38/38 与这条 pin 无关（见 §4）。
4. **理论受害面只剩**「同时镜像两仓、且在窗口内跑了 `cli:test`」的人：窗口过后就恢复，窗口内会看到
   `missing-commit` 红（文案指向「pin 悬空、须重新 vendor」）。当前这类人只有本机，而本机不受伤；
   若 VP 的 GitHub 推送失败，则任何拉过主仓、VP 克隆又停在旧提交的人会持续红到 VP 推上去为止。
5. **另一个会红的格子与 pin 无关（既有行为，顺带记下）**：主仓推完之后、下一笔提交之前，`origin/main..HEAD`
   为空，`check:commit-order` 按「未覆盖」退出（`scripts/check-commit-order.mjs:543`，退出码 4），
   `check-all-core` 把它记为失败 ⇒ 这段时间拉主仓跑 `check:all` 的人看到 37/38，下一笔提交落地即自愈。
   这不是 pin 引入的，也不是推送顺序引入的。

## 3 · 更便宜的办法

- **`PUSH_TARGETS` 能覆盖顺序，但不建议用。** `scripts/push-all-repos.sh:338-341` 写明该变量是
  **测试专用**（生产从不设置）；它覆盖的是**整张表**，要用它换序就得在环境里重写全部 17 行，
  一旦漏行或多行，脚本会把配置错误当正常推送执行——风险远大于窗口本身。
- **成本最低：今晚先手动推 VP 一次**，再让 19:05/21:00 的脚本照常跑（届时 VP 待推为 0，窗口为 0）。
  不推 VP 也可接受；无论选哪条，**都不要改推送脚本**。
- 结构性根治（表里让 VP 排在 KeelBase 之前）不属于本次范围。注意表头已规定
  `keelbase-contract` 必须最前（同一种 pin 依赖，见 `scripts/push-all-repos.sh:333-337`），
  说明「被 pin 的仓先推」是这张表已知的纪律；本次只是主仓的 pin 依赖对象换成了另一行。

**裁定（用户，2026-12-30）：晚上一起推。** 不走「先手推 VP」，按默认表顺序由夜间脚本一次推完；
接受上述窗口（典型 1–2 分钟）与「VP 的 GitHub 推送失败时窗口延续到下一次成功运行」这一残余风险。

## 4 · 未推盘点与 check:all 现状

- 主仓 `git log github/main..HEAD --oneline`：6 笔未推（`32adff57` 收紧接线判据 → `a4d9a92b` 补 pin 的
  sourceCommit 存在性检查），全是当地时间线内的检查/文档提交，无功能面改动。
- VP 侧：5 笔未推（`cc4b5a4e08`、`b977897ca0`、`61d1c80dd9`、`3153dfed09`、`32e8e079c7`），
  `3153dfed09` 在 origin 与 gitee 的远端分支上都不存在（`git branch -r --contains` 为空）。
- `npm run check:all`：**38/38（165.9s，exit 0）**——本次复跑读数；注意 38/38 的前提是 `origin/main..HEAD`
  非空（现在正好有 6 笔），推完之后到下一笔提交之间会红一格（见 §2-5）。
- `node --test scripts/check-commit-order.test.mjs`：19 pass / 0 fail / 0 skipped（本机有 VP 检出，
  真实 pin 用例实际执行）。

## 5 · 推送后核对（2026-12-30 21:57）

按裁定「晚上一起推」执行，未预推 VP。读数：

- **夜间任务**：21:10:22 起跑；主仓 `[github]` 21:11:11 OK（10 笔，**第 1 次尝试**）；VP `[origin]`
  21:13:09 OK（5 笔）、`[gitee]` 21:13:34 OK；21:20:56/21:20:59 `VERIFY OK … = 32e8e079`。
  **窗口 1m58s**，落在预估的 1–2 分钟内。
- **21:57 复核（`git fetch origin` 后）**：VP `HEAD` == `origin/main` == **`32e8e079c7`**；
  `git merge-base --is-ancestor 3153dfed09 origin/main` 返回 0 —— pin 的提交已在上游可达，悬空态闭合。
- **主仓**：`HEAD` == `github/main` == gitee `origin/main` == **`f845e857`**。注意 `f845e857` 不是评估时的
  `422eb18e`：晚上其它会话又落了提交，这批一起推了；这与本评估无关，只说明推上去的是当晚的尖端。
- **21:33 代理重推任务**：七个仓 GitHub 侧 `ls-remote` 与本地逐一相同，未触发补推。当晚日志唯一 FAIL 是
  `KeelBase-App-X [origin]`（连接重置，3 次重试），但该仓远端本就等于本地 `7c59f3cc`，属无损失败。
- **结论**：裁定路径成立——窗口按预期短、按时闭合，无人受害；无需改脚本、无需 `PUSH_TARGETS`。
