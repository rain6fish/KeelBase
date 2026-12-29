# `check:all` 空转口封堵（2026-12-29）

仓：`D:/Rain6fish/KeelBase`（主仓，NestJS）· 盘点依据：`handoff/checkall-coverage-20261229.md` §3。
本批只加「不许空转」判据，不改各检查原本要检查的内容；不推送、不合并。

## 0. 结论

- 六项全部封堵：项 1、3、4、5、6 由本会话完成（提交 `34a884a5`）；**项 2 经源仓 `KeelBase-Vue-Pro@98aea6f1f5`
  重 vendor 落地**，主仓侧 pin 与副本在 `2277385a`（并行会话完成，本会话核对）。
- `check:all` 改动前：**37/38**（唯一红点 `check:contract-release-gate`，C1/C2 远端不可核验 —— 环境性）。
- `check:all` 改动后：**38/38**（142.8s，含并行会话的 `2277385a`；`check:contract-release-gate` 这次远端可达、转绿，
  与本批改动无关，属两次运行间的环境差异）。六项对应步骤改动后均 ✓。
- 新增 6 个 `*.test.mjs`（共 17 个用例），挂在 `cli:test`（`node --test "scripts/*.test.mjs"`，CI `ci.yml:888` 在跑）：
  合并后的树 `npm run cli:test` → **576/576 通过**（含并行会话新增的 `check-mobile-preview` /
  `check-semantic-single-source` 两个测试文件）。

## 1. 逐项

### 项 1 — `check:env-example`（schema 解析 0 条仍报绿）

- 改了什么（`scripts/check-env-example.mjs`）：
  - `schema.size === 0` → 打印「解析出 0 个 schema 变量……本次什么都没检查」并 **exit 1**（:81）。
  - `.required()` 解析出 0 条 → 同样 exit 1（:98）—— 必填那一半否则会零迭代通过。
  - 加 `--root <dir>`（:50-51），供回归测试拿一次性树驱动。
- 现在什么条件会红：`env.config.ts` 的键行形状改动（键加引号、改成构造器）致正则零命中；或没有任何 `.required()`。
- 原仓库：147 个 schema 变量、3 个必填 → **绿**。
- 测试：`scripts/check-env-example.test.mjs`（3 例：0 键→红、有键无 required→红、真仓→绿）。

### 项 2 — `check:commit-order`（空窗口即绿）— **已修，经源仓重 vendor 落地**

> 落地路径：源仓 `KeelBase-Vue-Pro` main 提交 `98aea6f1f5`（同内容先前一版 `87a4847aa1` 被 amend）；
> 主仓重 vendor + 挪 pin 在 `2277385a`（与另两项空转口的封堵同一提交，由并行会话完成，本会话只做核对）。

- ① 这是 **vendored 副本**：源在 `KeelBase-Vue-Pro` 的 `scripts/check-commit-order.mjs`；pin 在
  `scripts/check-commit-order.vendor.json`；钉死它的测试是 `scripts/check-commit-order.test.mjs:231`
  （`the vendored checker matches its pin`），CI 的 `commit-order` job（`.github/workflows/ci.yml:875`）跑它。
  单方面改本仓副本 = 两个来源打架 + pin 测试红，本仓 `check:all` 会变成假红 —— 所以它先在源仓改。
- ② 原空转口：`base..head` **窗口为空**（`HEAD == origin/main`，刚推完的常态）时 `commitsInRange` 返回 0 条，
  `report()` 打印 `0 violation(s) across 0 commit(s) judged` 并 **exit 0**，`check:all` 画成绿。
- ③ 现在的判据（`scripts/check-commit-order.mjs`）：窗口为空 → 打印
  `not covered — the range is empty, 0 commit(s) judged`（中英各一行）并 **exit 3**（:344,:535）；
  `--json` 带 `notCovered: true`（:323）；`--report-only` 仍恒 0。原仓库当前窗口非空 → **绿（exit 0）**；
  推完、`origin/main == HEAD` 时 `check:commit-order` 步骤会以 exit 3 出现在 `check:all` 的未过清单里 —— 这正是要的：
  它不再伪装成「判过且干净」。
- 回归测试：`scripts/check-commit-order.test.mjs` 的 `an empty range is not covered, not a clean pass`（:182，
  含 `--json` 与 `--report-only` 两路）；同批还修了一直空转的 `only commits inside the range are judged`
  （原用例 `--base` 恰好等于 HEAD，区间恒为空）。14/14 通过。
- 附注：源仓那笔提交标题为「中文摘要 —— English」（`98aea6f1f5`），与本仓「英文在前」的标题约定相反；按
  「已推格式瑕疵不改写」的口径未动，仅记录。

### 项 3 — `check:app-model`（`listDir` 吞异常 + 无下限）

- 改了什么（`scripts/check-app-model.mjs`）：
  - `listDir(label, dir)` 读目录失败记入 failures（带 errno），不再当成空（:42-50）。
  - 结尾 `checked === 0` → 失败（:73）。
- 现在什么条件会红：`specs/` 或 `Server-NestJS/src/` 读不到；或一份模型都没找到。
- 原仓库：36 份模型 → **绿**。
- 测试：`scripts/check-app-model.test.mjs`（3 例：缺 `specs/`→红、0 份→红、真仓→绿）。

### 项 4 — `check:generated-samples`（`checked` 无下限）

- 改了什么（`scripts/check-generated-samples.mjs`）：`MIN_CHECKED = 100`（:45，写这时实测 152；下限不是期望值），
  低于即失败（:182-183）；加 `--root`。
- 现在什么条件会红：比对到的生成文件 < 100（所有 spec 被跳过、模块目录改名到扫不到、全豁免）。
- 原仓库：152 → **绿**。
- 测试：`scripts/check-generated-samples.test.mjs`（2 例：空 specs→红、真仓→绿且读数 ≥ 下限）。

### 项 5 — `spec:check`（目录缺失即跳过）

- 改了什么（`scripts/check-business-specs.mjs`）：目录不存在、或目录下没有 `.json` → 打印
  `未覆盖 / NOT COVERED` 并 **exit 3**（:32-41），不再「跳过 + exit 0」。
- 现在什么条件会红/未覆盖：检出里没有 Business Spec。`check:all` 会把 exit 3 画成 ✗（这就是「计入汇总」：
  从此它不再是一条绿线）。
- 原仓库：5 个 spec 全过 → **绿（exit 0）**。
- 测试：`scripts/check-business-specs.test.mjs`（3 例：目录缺→exit 3、空目录→exit 3、真仓→绿）。

### 项 6 — `check:family-block` / `check:readme-parity`（0 对象即绿）

- `check-family-block`：仓根一个 README 都没有 → 失败（:88-92），不再打印「0 个 README、0 个标记区……✓」；加 `--root`。
  原仓库：2 个 README、2 个标记区 → **绿**。
  注意：本文件是「家族各仓同字节副本」的 **canonical 版**（`scripts/sync-family-block.mjs` 向兄弟仓广播并校验一致性），
  改动会在下次 sync 前令兄弟仓副本与主仓不同 —— 这是预期，sync 时一并广播。
- `check-readme-parity`：任一 README 的相对链接 < 10 条（`MIN_LINKS`，:51）→ 失败；加 `--root`。
  原仓库：两版各 54 条 → **绿**。
- 测试：`scripts/check-family-block.test.mjs`、`scripts/check-readme-parity.test.mjs` 各 3 例（空树→红、合规 fixture→绿、真仓→绿）。

## 2. 读数

| | 改动前 | 改动后 |
|---|---|---|
| `check:all` | 37/38（红：`check:contract-release-gate` C1/C2 UNVERIFIED，环境性） | 38/38（最终一次在含 `2277385a` 的干净树上跑，142.8s） |
| `npm run cli:test` | —（未跑） | 576/576（合并后的树） |
| env-example | 147 变量 / 3 必填 ✓ | 同 |
| app-model | 36 份 | 36 份 |
| generated-samples | 152 | 152 |
| spec:check | 5/5 | 5/5 |
| family-block | 2 README / 2 区 | 同 |
| readme-parity | 54 / 54 | 同 |
| commit-order | 绿（窗口非空：6 笔待判） | 绿（窗口非空：4 笔待判）；空窗口起 exit 3 |

## 3. 边界

- 未把新测试挂进 `check:all`（它们是 `cli:test` 的一部分，CI 已在跑）；未新增 `check:*` 步骤，`check:all` 仍是 38 步。
- 项 2 的主仓侧（`check-commit-order.mjs` / 测试 / pin）由并行会话在 `2277385a` 一并提交，本会话只核对了
  「副本字节 == 源仓 `98aea6f1f5`、pin 摘要相符、14/14 测试通过」；同一提交还含 `check:mobile-preview` 与
  `check:semantic-single-source` 两项（本批六项之外，归属那两项目的主责会话）。
- 项 4 的下限只挡「整体扫空」；报告 §3.4 点名的「单个模块目录改名 → 该 spec 被静默跳过」需要按模块计数才能挡住，
  超出本批「加下限」的范围，未做。
- `check:mobile-preview`、`check:semantic-single-source`、`check:gates-wired`（盘点 §3.3/§3.1/§4）不在本批六项内，
  由并行会话处理（前两项已随 `2277385a` 落地）；`check:gates-wired` 未动。
