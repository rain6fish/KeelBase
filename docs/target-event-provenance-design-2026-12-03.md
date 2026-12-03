# 目标状态三事件来源设计 / Target-Event Provenance Design（R-12，F-146 / F-148）

> 本文是外部读者反馈 **F-146 / F-148** 的整改项 **R-12** 的设计件。它先把「接收 / 生效 / 撤销」三个事件
> 定义清楚、把每段的证据来源钉死、把存放方式与契约影响判明，再给出一个**完全可隔离**的推导切片。
> 本轮只做设计 + 该切片；读面接线与（可选的）契约变更留给下一轮。
>
> This document is the design for remediation item **R-12**, from external reader feedback **F-146 /
> F-148**. It defines the three events (accepted / applied / reversed), pins the evidence source of each,
> settles how they are stored and what they cost the frozen contract, then lands one **fully isolatable**
> derivation slice. Read-face wiring and the (optional) contract change are deferred to the next round.
>
> 文档惯例：本仓 `docs/*.spec.md` 为**中英双语、中文领起**，本文照此（不是「英文整块在前」的发布/提交
> 体裁）。提交信息仍按仓规英文整块在前、中文整块在后。

**来源 / Sources**

- 定义与五条验收：`KeelBase-Private/KeelBase4TS/roadmap.md` §2.1.39；开发计划 2026-12-01 节 R-12。
- 台账：`KeelBase-Private/notes/对外反馈台账.md` F-146 / F-148。
- 本轮基线：`d6fbca33`（main），worktree 分支 `claude/r12-events-1203`。

---

## 1. 问题 / The problem

一条目标状态读数（`ai_target_status_lookups` 一行）只记**一个结论**和**一种种类**：

- 结论 `conclusion`：`executed` / `not_executed` / `unknown`（`Server-NestJS/src/governance-core/target-status.ts:30-37`）；
- 种类 `basis`：`current_state` / `receipt`，或 `null` 表示目标没说（同文件 `:63-70`；实体
  `Server-NestJS/src/governance-shared/entities/target-status-lookup.entity.ts:72-95`）。

而**撤销**不在这张表里：它发生在**我方**的撤销路径上，落在副作用行的
`ai_tool_side_effects.revoke_status`（`revoked` / `compensating` / `revoke_failed`，
`Server-NestJS/src/governance-core/revoke-status.ts:19-32`；实体列
`Server-NestJS/src/governance-shared/entities/ai-tool-side-effect.entity.ts:95-96`）。

于是「受理过、后来被撤销」与「受理过、仍然有效」在**读数表**里同形：两次都可能是「一条
`not_executed`（当前状态）读数，后面没有任何读数」。前者的事实是「写过、又撤了」，后者是「写过、仍有效」，
但读数只留下「没找到」+「没撤销记录」两种拼在一起也能得到同一种形状。读者要的是：**把三个事件分开，
各带来源，且目标收据与我方撤销一路是一路**（F-148）。

> **现状核对的小出入**：简报把读数路径写作 `Server-NestJS/src/governance-shared/services/target-status.ts`；
> 实际是两个文件 —— 词表在 `Server-NestJS/src/governance-core/target-status.ts`，探针在
> `Server-NestJS/src/ai/proxy/target-status.ts`，服务侧的查询证据在 `write-claim-decision.service.ts`。
> 本文按实际路径引用。

---

## 2. 事件形状 / Event shapes

三个事件**各自**有取值集与来源。取值集不互相借用（同一事实只住一处）。

### 2.1 `accepted` —— 目标**受理**了这次写 / did the target take the write

| 取值 | 判据 | 来源 |
|---|---|---|
| `accepted` | 最新一条 `receipt` 读数结论为 `executed` | `target-receipt` |
| `not_accepted` | 最新一条 `receipt` 读数结论为 `not_executed` | `target-receipt` |
| `unknown` | 没有 `receipt` 读数（`no-receipt-reading`），或收据自身是 `unknown`（`receipt-was-unknown`） | `none` |

**只有收据能回答受理。** 当前状态快照说的是「对象**现在**在不在」，那是另一个问题：一次受理过、后来被撤销
的写，在快照里不在 —— 但它确实被受理过。故当前状态读数**永不**证明受理。

**只收据能答「从未受理」。** 这与 R-9 的同一条边界一致：`not_executed` 覆盖「现在不在」与「从未受理」两个
不同问题，只有目标自己声明 `basis=receipt` 时才是后者（`target-status.ts:97-137`）。

### 2.2 `applied` —— 效果**存在于当前状态** / is the effect present in the target's current state

| 取值 | 判据 | 来源 |
|---|---|---|
| `applied` | 最新一条 `current_state` 读数结论为 `executed` | `target-current-state` |
| `not_applied` | 最新一条 `current_state` 读数结论为 `not_executed`（前缀 `current-state-snapshot`：**快照里不在**，不是「从没跑过」） | `target-current-state` |
| `unknown` | 没有 `current_state` 读数（`no-current-state-reading`），或快照自身是 `unknown`（`current-state-was-unknown`） | `none` |

**收据证明受理，不证明仍然有效。** 所以只有收据、没有当前状态读数时，`applied` 是 `unknown`，而不是
`applied` —— 这正是把「受理过」与「受理过且仍有效」分开的地方。`not_applied` 带「快照」前缀，因为一份最终
一致的快照可能漏掉刚发生的写（F-141 / R-9 的同一条警告）。

### 2.3 `reversed` —— **我方**把它撤了 / did **we** undo it

| 取值 | 判据（只读 `revoke_status`） | 来源 |
|---|---|---|
| `reversed` | `revoked` 且目标仍处软删态（或目标状态未知） | `our-revoke` |
| `reversal_undone` | `revoked` 且目标已从回收站恢复（`targetSoftDeleted=false`，A-3 往返） | `our-revoke` |
| `reversal_failed` | `revoke_failed`（补偿跑过、失败，可重试） | `our-revoke` |
| `reversal_pending` | `compensating`（撤销已请求、结局未知） | `our-revoke` |
| `unknown` | `revoke_status` 为 `null`（`no-revocation-by-us`），或取值为词表外的值 | `none` |

**未经我方撤销，`reversed` 保持 `unknown`，绝不推断。** 目标可能自己把效果撤了，或它仍有效 —— 从「账上
没有撤销」读成「仍然有效」正是这个事件拒绝做的推断（验收第 4 条）。撤销后又被恢复也自成一值
（`reversal_undone`），沿用 `restoreState` 的三值口径
（`Server-NestJS/src/governance-shared/services/effect-projection.ts:350-357`），不把它读成「未撤销」。

---

## 3. 每段的证据来源 / Where each event's evidence lives

三段都只读**已有的追加式事实**，不新增存储：

| 段 | 读什么 | 在哪 | 说明 |
|---|---|---|---|
| `accepted` / `applied` | `ai_target_status_lookups` 的 `conclusion` + `basis` + `id` | 实体 `target-status-lookup.entity.ts:30-99`；写入在 `write-claim-decision.service.ts:454-479`（`_releaseEvidence` 的窗口查询） | 表**仅追加**（实体头注 `:6-27`），故一条读数永远指得回它的源 |
| `reversed` | `ai_tool_side_effects.revoke_status` + 目标软删信号 | 实体 `ai-tool-side-effect.entity.ts:95-96`；撤销状态机在 `effect-revoke.ts:1077-1312` | 撤销只在我方路径上写：本地软删 `:1174`、外部补偿 `:1231-1274` |
| 释放决定依据哪一段 | 释放行引用的读数种类（`releaseLookups.latest`） | 写：`write-claim-decision.service.ts:565-590`；读：`governance-core/release-readings.ts:82-127` | 见第 5 节 |

**「目标收据」与「我方撤销」是一路来源，不合并（F-148）。** 推导层把这条写死：`accepted` / `applied`
**只**读目标读数，`reversed` **只**读 `revoke_status`；两者都不借对方的证据。第 8 节的用例逐个证明这一点。

---

## 4. 存放方式 / Storage

**结论：不新增表、不给 `ai_target_status_lookups` 或 `ai_tool_side_effects` 加列。三个事件在读取时从既有
事实推出。**

理由（沿用本仓「同一事实只住一处」的口径，见 `effect-projection.ts:135-140` 对 `revokeNeedsClaim` 的注释）：

1. 源事实已经齐了：读数表有结论 + 种类 + 行 id；副作用行有撤销态 + 请求/确认时刻 + 目标软删信号。
2. 若再落一张「事件表」，同一事实就有两处，可能互相矛盾，而读者无从判断该信哪个 —— 本仓反复修的就是这类
   缺陷（REV-11「派生的从不落库」、ARC-1「同一状态、两条路两个结论」）。
3. 追加式读数表让「读数是事件」这件事已经成立：每次询问一行，`id` 是水位（F-123–F-127）。

因此本轮**不动 schema**：

- `ai_target_status_lookups`：无新列。
- `ai_tool_side_effects`：无新列。
- 无新迁移。

### 4.1 契约影响 / Contract impact —— 明确结论

仓内运行时应答的契约版本是 **v1.24.0**（README 兼容性表 `v1.5.1` 与 `main` 两行，`README.md:304-313`），
契约仓当前 `CHANGELOG.md` 顶部即 v1.24.0。

**本轮：不需契约变更。** 依据逐条如下：

- `ai-audit-log-row` v8（`keelbase-contract/schemas/v8/ai-audit-log-row.schema.json`）根对象
  `additionalProperties:false`，但 `releaseLookups` 是 `{"type":["string","null"]}` —— 其**内容**没有
  schema。释放决定的「依据哪一段」可写进这个 JSON 字符串（例如加 `reliedOn`），**不改契约**。
- 证据包的 `releaseReadings` / `targetStatusReadings` 两个**已入签**段
  （`keelbase-contract/schemas/v7/evidence-package.schema.json` 的 `releaseReading` /
  `targetStatusReading` 定义，以及 `keelbase-audit-evidence/5` `/6` 两个格式）已经带出
  `conclusion` + `basis` + `lookedUpBy`，**离线即可推出** `accepted` / `applied` 两段及其来源。
- `claim_release` 行的 `detail` 是自由文本（`write-claim-decision.service.ts:673-709`），可加一句点名
  事件，**不改契约**。

**只有一处需要契约变更（且是可选的增强，不是五条判据的前提）**：要让「撤销」这一段的来源也进入**入签**的
证据包、可离线独立验证，需要把副作用行的撤销态（或一条撤销审计行）放进新格式 —— 现在证据根的
`effect` 段只有 `{id, toolName, before, after}`（`audit-evidence.service.ts:235`），**不含 `revokeStatus`**；
`effectProvenance` 式的结构化三元组若要在契约面（`side-effect-revoke` v7 的 `item` / `traceItem`，
两者 `additionalProperties:false`，或证据包）出现，需一次 **MINOR 加性**契约版本（建议 v1.25.0）。
这属于「让证据包可离线证明全部三段」的增强；五条判据在**活动读面**上用推导已可满足。

---

## 5. 释放决定如何点名依据 / How a release names what it relied on

释放问的是「同一个键能否再执行一次」。这个问题由**读数种类**回答：

- **收据** → 依据 **`accepted`** / `not_accepted`：目标自己的受理记录说该键从未被接受，故重发不可能重复一次
  目标从未受理过的写。
- **当前状态快照** → 依据 **`applied`** / `not_applied`：快照说「现在不在」，证明不了非幂等效果从未落地
  （R-9 的弱读数规则，`target-status.ts:131-137`）。
- **无种类** → 两个都证明不了。

推导层用一个桥函数把种类映射到事件（本轮已实现）：

```
eventAReleaseReliedOn('receipt')        // → 'accepted'
eventAReleaseReliedOn('current_state')  // → 'applied'
eventAReleaseReliedOn(null)             // → null（两个都证明不了）
```

释放行本身已经记录了它引用的读数（`releaseLookups`，`write-claim-decision.service.ts:493-514`），其中
`latest` 就是最新读数的种类（`release-readings.ts:100-104`）。六问导出的结果格也已按 F-147 写出「裁决时刻的
最新读数是 current-state / receipt」（`audit-export-vocabulary.ts:212-239`，调用在
`audit-answers.service.ts:274-284`）。

**下一轮在释放行上补的是「事件名」而不是新存储**：在 `releaseLookups` 的 JSON 里加 `reliedOn`（该列内容无
schema，不改契约），并在 `detail` 加一句点名事件；两者都只改**非 R-9 持有**的文件
（`write-claim-decision.service.ts`），但**不是**本轮「只新增文件」的切片，故留待下一轮。

---

## 6. 未经我方撤销如何保持 `unknown` / Keeping `reversed` unknown without our revocation

- `reversed` 的推导**只**接受 `revoke_status`。`revoke_status === null` ⇒ `unknown`，来源 `none`，原因
  `no-revocation-by-us`。
- 目标读数（收据或快照）**永不**进入 `reversed` 的推导。即使目标回 `not_executed`，`reversed` 也不因此变成
  「未撤销」或「已撤销」。
- `compensating`（在途）读作 `reversal_pending`，不是「未撤销」；`revoke_failed` 读作 `reversal_failed`，
  也不是「未撤销」（沿用 `skipReason` / `normalizeStatus` 的既有口径，
  `effect-revoke.ts:302-317`、`effect-projection.ts:404-414`）。
- `revoked` + 目标已恢复 ⇒ `reversal_undone`，不读成「未撤销」。

---

## 7. 目标收据与我方撤销保持独立来源 / Target receipt and our revoke stay separate sources

推导层把 F-148 写成结构约束，而不是注释约定：

- `accepted` / `applied` 的来源集合是 `{target-receipt, target-current-state, none}`；
- `reversed` 的来源集合是 `{our-revoke, none}`；
- 两个集合不相交；`deriveTargetEventProvenance` 的输入分成 `readings`（目标）与 `revokeStatus`（我方）两组，
  任一事件都不会跨组读取。

第 8 节 AC5 的用例分别断言：只有收据时 `applied` 仍 `unknown`；只有快照时 `accepted` 仍 `unknown`；我方撤销
不改变 `accepted` / `applied`；目标读数不改变 `reversed`。

---

## 8. 读面如何呈现 / How the read faces should present it

本轮**只实现推导**，不接线。下面是每个读面的目标形态与所需改动（下一轮）：

| 读面 | 现状 | 目标 | 改动类型 |
|---|---|---|---|
| `/ai/tool-effects` 列表 / 详情（`side-effect-revoke` v7 `item`） | 每行带 `revokeStatus`，但无三事件（`effect-projection.ts:108-118`） | 每行附三元组 + 来源 | 契约面：`item` `additionalProperties:false` ⇒ 需契约 MINOR；或前端按既有 `revokeStatus` + 读数自行推导 |
| 六问导出 `/audit/answers`（结果格） | 结果格写「最新读数的种类」（`audit-export-vocabulary.ts:212-239`） | 结果格补一句事件名（`accepted` / `applied`），散文即可 | 仓内文本，**不改契约、不改列头** |
| 证据包 `releaseReadings` / `targetStatusReadings` | 已入签带 `conclusion`+`basis`+`lookedUpBy` | 消费方/离线工具用同一推导推出 accepted/applied | 读侧推导，不改 schema |
| 证据包 `effect` 段 | 只有 `{id, toolName, before, after}`（`audit-evidence.service.ts:235`） | 要让 `reversed` 可离线证明，需带撤销态 | **需契约 MINOR**（可选增强） |
| 单事件解释面 | 交一个 `state`（`audit-explanation-state.ts:127-186`） | 另附三元组，或由同一推导派生 | 仓内 |

**不要改读数表页面的语义**：`/lookups` 仍逐条列「问过什么、答了什么」，三事件是**上层投影**，不是把读数
表改写成事件表 —— 否则就又把「一次询问」与「一次事件」混为一谈。

---

## 9. 兼容与迁移 / Compatibility and migration

- **无迁移**：不加表、不加列。
- **无回填**：旧读数行照旧（`basis` 可空，读作 `unknown`，见实体 `:79-95`）；旧副作用行的
  `revoke_status` 照旧。推导对旧行给出 `unknown`，不臆造事件。
- **契约**：本轮不动。下一轮若做「证据包可离线证明撤销」，走 MINOR 加性版本；`/1`–`/6` 分支不变、仍合法
  （`evidence-package.schema.json` 的 `oneOf` 现状）。
- **Java 线**：`KeelBase4J` 的契约 v1.24.0 快照不受影响（本轮不动契约）。

---

## 10. 测试计划 / Test plan —— 五条验收 → 用例

本轮已落的用例在
`Server-NestJS/src/governance-core/target-event-provenance.spec.ts`（22 例，全过）。

| 验收 | 用例组（describe） | 覆盖点 |
|---|---|---|
| ① 三事件可分辨 | `R-12 AC1` | 三条事件各一条、缺省全 `unknown`；「受理后被撤销」与「受理后仍有效」在 `reversed` 上不同 |
| ② 各带来源 | `R-12 AC2` | 收据→`target-receipt`、快照→`target-current-state`、撤销→`our-revoke`、未证明→`none`+原因 |
| ③ 释放点名依据 | `R-12 AC3` | `receipt→accepted`、`current_state→applied`、`null→null` |
| ④ 未经我方撤销保持 unknown | `R-12 AC4` | 无撤销→`unknown`；`compensating`→`reversal_pending`；`revoke_failed`→`reversal_failed`；恢复→`reversal_undone`；`revoked`→`reversed` |
| ⑤ 收据与撤销不合并 | `R-12 AC5` | 只有收据时 `applied` 仍 `unknown`；只有快照时 `accepted` 仍 `unknown`；撤销不改前两段；目标读数不改 `reversed` |
| 边界 | `值的边界` | `not_accepted` / `not_applied`（带快照前缀）/ 收据自身 `unknown` / 同种取最新 |

下一轮（接线时）应新增：读面快照测试（六问结果格散文、证据包消费者推导）、以及一个 e2e 证明「同一写键，
受理后被撤销 vs 受理后仍有效」在导出的 CSV 上可区分。

---

## 11. 本轮已实现的切片 / The slice landed this round

**完全可隔离**：只新增两个文件，不碰 R-9 持有的 `tool-dedup.ts` / `tool.interface.ts` /
`target-status.ts` / `ai-tool-effects.service.ts`，不碰契约、不改 schema。

- `Server-NestJS/src/governance-core/target-event-provenance.ts` —— 纯推导模块：三个事件的取值集、来源集、
  `deriveTargetEventProvenance(input)`、`eventAReleaseReliedOn(basis)`。只**只读导入**
  `target-status.ts` 与 `revoke-status.ts` 的类型/词表，不修改它们。
- `Server-NestJS/src/governance-core/target-event-provenance.spec.ts` —— 22 例，按五条验收分组。

读数：

- 定向测试：`npx jest src/governance-core/target-event-provenance.spec.ts` → **22 passed / 22**。
- ESLint（两文件）：**通过**。
- `tsc --noEmit -p tsconfig.build.json`（仅 src）：**通过**。
- `npm run check:all`：**31/36 通过**；5 项未过全部因本 worktree 未检出契约 submodule
  （`Server-NestJS/specs/protocol` 被解析到本仓，`check:contract-matrix` / `check:contract-release-gate` /
  `check:java-vectors` / `check:protocol-vectors` / `Server-NestJS:conformance` 因此失败），与本次改动无关。
  本轮未自行初始化 submodule（夜间守卫禁止，且不应动契约仓）。

---

## 12. 未做项与下一轮最小切片 / Not done, and the smallest next slice

未做（本轮有意）：

1. 读面接线（六问结果格散文、证据包消费推导、列表附三元组）。
2. 释放行点名事件（`releaseLookups.${reliedOn}` + `detail` 一句）。
3. 契约提案（若要让 `reversed` 可离线证明 / 结构化三元组入契约面）。

**下一轮最小切片**（按依赖排序）：

1. **仓内、无契约**：让 `releaseLookups` 写入 `reliedOn: eventAReleaseReliedOn(basis)`，并在释放 `detail`
   加一句点名事件。改 `write-claim-decision.service.ts`（非 R-9 文件），配定向测试。
2. **仓内、无契约**：六问结果格在既有种类句后补一句事件名（`audit-export-vocabulary.ts` +
   `audit-answers.service.ts`），配快照测试。
3. **可选、契约**：提案 v1.25.0（MINOR 加性）—— 证据包新格式带 `eventProvenance`（或 `effect` 段带
   `revokeStatus`），使 `reversed` 可离线独立验证；`side-effect-revoke` 新版本给 `item` / `traceItem` 加
   `eventProvenance`。此项**只有**在读者需要「结构化 / 入签」时才做；五条判据不依赖它。

依赖：第 1、2 步都依赖本轮的推导模块（已完成）；第 3 步依赖第 1、2 步先落定读面字段名。

---

## 13. 合并建议 / Merge guidance

- 本分支 `claude/r12-events-1203` 仅含设计与一个纯推导切片；**不推送、不合 main**，由父会话决定。
- 切片无外部依赖、无迁移、无契约变更，可独立合入；读面接线另开一轮（建议由同一或后继会话承接，避免与
  R-9 的 `target-status.ts` 改动冲突）。

---

## 14. 第三片落地（2026-12-03）/ The third slice landed

第 12 节列的下一轮切片中，**第 2 步的证据包半边与列表读面**由分支 `claude/r12-evidence-1203` 落地；
释放行与六问结果格（第 1、2 步的另两片）由父会话同期接线，不在本节。

**证据包（读侧推导，不改 schema）。** 新增
`Server-NestJS/src/governance-core/target-event-provenance-package.ts`：把 `/6` 的
`targetStatusReadings` 段、`/5` 的 `releaseReadings[].readings` 映射成同一份核心推导的输入，得到
`accepted` / `applied` / `reversed` 三元组，来源与证据行 `id` 都指回**入签**段里的那一行。两种「说不出来」
分开说：段为 `null`（查询存储缺席、无法确证）是 `readings-not-carried`，条目 `readings: null`（列在场但
读不出）是 `readings-unreadable`，都与「问过、但没记录」（`no-receipt-reading` /
`no-current-state-reading`）不同。离线验证脚本 `Server-NestJS/scripts/verify-evidence.mjs` 在验完签名后
用一份独立实现（`scripts/lib/event-provenance.mjs`，只 import Node 内置）打印同一三元组，并写进 JSON /
Markdown 报告；两份实现由同一组向量钉住（`event-provenance.test.mjs` 与
`target-event-provenance-package.spec.ts`）。

**列表读面（非契约面）。** `GET /ai/tool-effects` 的分页响应在冻结的 `item` 旁新增 `eventProvenance`
（按 `effectId` 连回），三条事件各带 `source` 与 `evidence: {kind, id}`。`item` 与
`side-effect-revoke` v7 保持字节兼容（`additionalProperties:false`），故这是加性的、不改契约；它与既有的
`staleClaims` 兄弟键同一形态。读数按写键（`compensationGroup ?? idempotencyKey`）一页一次查出；查询存储
缺席的装配读 `readings-not-carried`。

**仍未离线可证的那一段。** `/1`–`/6` 的副作用段只有 `{id, toolName, before, after}`，`reversed` 只能报
`unknown` + `revoke-status-not-carried` —— 绝不说成「我方从未撤销」。要让它入签可证，需一次 MINOR 加性
契约版本（建议 v1.25.0：`/7` 证据根增一个入签的 `revokeState` 段，或 `side-effect-revoke` v8 给
`item` / `traceItem` 加 `eventProvenance`）；提案原文见交接件 `handoff/r12-evidence-1203.md`，本轮不动契约。

**The package half of next-slice step 2 and the list read face** land on `claude/r12-evidence-1203`; the
release row and the six-answer result cell are the parent session's two slices, not this section.

The signed sections are read, not changed: a new adapter
(`governance-core/target-event-provenance-package.ts`) maps `/6` `targetStatusReadings` and `/5`
`releaseReadings[].readings` into the same core derivation, with source and evidence row ids pointing
back into the signed bytes. "Cannot establish" (`readings-not-carried` / `readings-unreadable`) stays
distinct from "asked, nothing recorded". `verify-evidence.mjs` prints the same triple from an
independent, Node-built-ins-only implementation and writes it into its JSON/Markdown report; both
implementations are pinned by one vector table.

The admin side-effect list gains an `eventProvenance` array **beside** its frozen `item` objects (joined
by `effectId`), leaving `side-effect-revoke` v7 byte-compatible. `reversed` remains offline-unprovable
until a MINOR additive contract version carries the revoke state (proposal v1.25.0 in the hand-off);
this round does not touch the contract.
