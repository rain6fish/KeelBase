# 读数保证与适用范围设计 / Reading Warrant and Applicability Design（R-15，F-151）

> 本文是外部读者反馈 **F-151** 的整改项 **R-15** 的设计件。它把两件今天「只执行、不陈述」的事
> 写成数据形状：**读数支持什么（warrant）** 与 **读数成立在什么范围里（applicability）**；再给出一个
> **完全可隔离**的纯推导切片。使用点接线与（可选的）契约变更留给下一轮。
>
> This document is the design for remediation item **R-15**, from external reader feedback **F-151**.
> It turns two facts that are today *enforced but not stated* into data shapes — **what a reading
> supports** (warrant) and **the scope it holds under** (applicability) — then lands one **fully
> isolatable** pure-derivation slice. Use-point wiring and the (optional) contract change are deferred.
>
> 文档惯例：本仓 `docs/*.spec.md` 为**中英双语、中文领起**，本文照此（不是「英文整块在前」的发布 /
> 提交体裁，与 R-12 设计件同例）。提交信息仍按仓规英文整块在前、中文整块在后。

**来源 / Sources**

- 定义与四条验收：`KeelBase-Private/KeelBase4TS/roadmap.md` §2.1.42；开发计划 2026-12-04 节 R-15。
- 台账：`KeelBase-Private/notes/对外反馈台账.md` F-151（同读者 F-148 / F-149 / F-150 作上下文）。
- 本轮基线：`650e745b`（main），worktree 分支 `claude/r15-warrant-1204`。

---

## 1. 问题 / The problem

读者 F-151 把证据分成三件事，并逐件对照了我们：

| 三分 | 我们的现状 | 证据 |
|---|---|---|
| **Coverage** —— 这份证据覆盖了什么、没覆盖什么 | ✅ 已算已陈述（R-2） | `write-claim-query.service.ts:307-324` 的 `coverage` |
| **Warrant** —— 这份证据实际支持什么 | 🔶 **只执行、不陈述**：弱读数被拒绝授权释放（R-9），结果对；但行上不写「我支持什么」，消费方必须知道闸在哪 | 闸在 `target-status.ts:137-143`，调用在 `ai-tool-effects.service.ts:575-600` |
| **Applicability** —— 这条读数是否关于这个目标、这段窗口、这个拟议用途 | ❌ **未建模**：读数绑定在它自己的行与决定上，记录不携带可用以判断「另一处使用是否适用」的范围 | 查询行只有 `conclusion` / `reason` / `basis` / `at` / `asUserId` / `queryPath`（`target-status-lookup.entity.ts`），没有一个「这条读数关于什么」的结构 |

他的 Container 形状（答复 F-151 时已认同）：**记录带上证据范围（目标、窗口、用途），让接收方拿它
对自己的拟议用途做比较；记录不携带任何替接收方决定能做什么的权限。** 这正是本设计要落的两半：
warrant 陈述「支持什么」，applicability 陈述「关于什么」，而两者都不是「你可以做什么」。

**两个具体缺口，分开写清：**

1. **行上不写它支持什么。** 一条 `not_executed` + `current_state` 的读数，被 R-9 拒了释放。后来的人
   从行上看到的只有「目标说没执行」，看不出这等于「现在不在」而非「从未发生」，更看不出这次拒绝是因为
   工具没有去重保证。要知道这些，他得去读 `ai-tool-effects.service.ts` 的第 575 行。
2. **记录不带范围。** 同一条读数，若被拿去支持另一段窗口、另一个目标、另一个主体（`asUserId`）的使用，
   没有任何字段能拿来比对。今天代码里只有一处临时防线（覆盖声明的 `readingsBeforeClaim`，
   `write-claim-query.service.ts:301-303`），它说的是覆盖，不是适用性；两者不可互换。

---

## 2. 现状核验 / Current facts（file:line）

**读数行（`ai_target_status_lookups`）** —— `governance-shared/entities/target-status-lookup.entity.ts:30-99`：

| 列 | 值域 | 备注 |
|---|---|---|
| `conclusion` | `executed` / `not_executed` / `unknown` | 词表 `governance-core/target-status.ts:30-37` |
| `basis` | `current_state` / `receipt` / `null` | `null` = 目标没说或行早于本列（`target-status.ts:63-70`） |
| `reason` | 12 个 `unknown` 成因 | `target-status.ts:157-213` |
| `idempotency_key` / `tool_name` / `looked_up_by` / `as_user_id` / `query_method` / `query_path` / `at` | 事实 | 表**仅追加**（实体头注） |

**闸（R-9）** —— `target-status.ts:137-143` `notExecutedReleasesHold(basis, dedup)`：收据一律放行；
其余只有 `dedup === 'yes'` 时放行。`dedup` 的生效值由 `tool-dedup.ts:151-198` 解析（目标精配 + 窗口
未过期，否则一律 `unknown`），调用在 `ai-tool-effects.service.ts:937-948`（`_resolveDedup`，目的地由
`tool-destination.ts:57` 单一源解析）。

**释放决定** —— `ai-tool-effects.service.ts:481-656`：

- `not_executed` 分支 `:575-600`：调用闸；不放行 ⇒ `recordWeakReadingRefusal`（`write-claim-decision.service.ts:388-400`），
  账不动、`status` 仍 `claimed`、结果为 `not_released`；放行 ⇒ 条件更新 `:602` + `recordTargetRelease` `:631-645`。
- `executed` 分支：条件更新落 `settled`，无读数闸。
- 拒绝行的散文点名读数（谁问的 / 按什么查 / 结论 / 种类），**不带** `releaseLookups` 列
  （`write-claim-decision.service.ts:362-400` 的注释写明理由：那一列是释放的证据）。

**释放行携带的读数拷贝** —— `write-claim-decision.service.ts:453-556`（`_releaseEvidence`）写进链外
`releaseLookups` 列：`{count, askable, recorded?, items:[{id, at, conclusion, reason, basis, lookedUpBy}]}`；
解析单源在 `governance-core/release-readings.ts:82-127`。

**重试闸** —— `write-claim.store.ts:124-159`：`claimWrite` 见到 `status === 'released'` 就条件更新
重占位，**不查任何读数**。读面上，「是否允许重试」是 R-14 的 `restriction.retryAllowed`
（`write-claim-query.service.ts:535-538` 与类型 `:823`），取值 `status === 'released'`。

**报表与证据包** —— 六问导出的结果格已带最新读数的种类（`audit-answers.service.ts:274-284` →
`audit-export-vocabulary.ts:259` `productResultCell`）；证据包两个入签段 `releaseReadings`
（`audit-evidence.service.ts:176-208`）与 `targetStatusReadings`（`:240-268`）。

结论：**执行链完整、陈述链缺两环。** 缺的都不是新事实，而是同一批事实的**第三种读法**：
「这条读数支持什么」与「它关于什么」。按本仓「同一事实只住一处」的口径，两者都从既有追加式事实推导，
不落库、不加列。

---

## 3. Warrant —— 读数支持什么 / What a reading supports

### 3.1 词表 / The vocabulary

用途是**闭集**，与系统里真实存在的决定一一对应（`governance-core/reading-warrant.ts` 已实现）：

| 用途 `use` | 含义 | 对应决定 |
|---|---|---|
| `settle` | 把占位的结局记为**已执行** | `reconcileClaim` 的 `executed` 分支（`ai-tool-effects.service.ts:602`） |
| `release` | **释放占位**，同键可再被占位 | `reconcileClaim` 的 `not_executed` 分支（`:575-600`） |
| `retry` | 重发同一逻辑调用 | `claimWrite` 的 `released` 重占位（`write-claim.store.ts:124`）；本账本里**释放即开键**，故它跟随 `release` |

判决形状（每条读数三个用途各一条）：

```ts
interface ReadingWarrantVerdict {
  use: 'settle' | 'release' | 'retry';
  supported: boolean;            // 数据，不是散文
  reason: ReadingWarrantReason;  // 闭集：为何是这个判决
  dedupState: DedupWindowState | null; // 只在判决依赖（或因缺）去重声明时填
}
```

**为什么 `release` 与 `retry` 各立一条**：今天它们的谓词相同（释放即开键），但那是账本当下的一条规则，
不是同一件事。写成两条，规则若变一条，另一条不会偷偷跟着变；而且人工关闭（`closed_unknown`）本身
就是「关掉问题、不开键」的实例 —— 它说明这两个用途可以分开。两条判决都写明「今天为何一致」
（`release-opened-the-key`），读的人不需要知道闸在哪。

### 3.2 推导规则 / The rules（与闸同源，不是第二份）

| 结论 | `settle` | `release` | `retry` |
|---|---|---|---|
| `executed` | ✅ `executed` | ❌ `conclusion-executed`（executed 只落定，不释放） | ❌ `release-not-opened` |
| `not_executed` + `receipt` | ❌ `conclusion-not-executed` | ✅ `receipt-never-accepted` | ✅ `release-opened-the-key` |
| `not_executed` + 弱读数 + 有效 `dedup=yes` | ❌ 同上 | ✅ `dedup-guarantee`（带 `dedupState:'guarantee'`） | ✅ 同上 |
| `not_executed` + 弱读数 + 无有效保证 | ❌ 同上 | ❌ `weak-reading`（带 `dedupState`：`undeclared` / `window-missing` / `target-mismatch` / `window-expired` / `declared-no` 之一） | ❌ `release-not-opened`（同一 `dedupState`） |
| `unknown` | ❌ `no-answer` | ❌ `no-answer` | ❌ `no-answer` |
| 词表外的结论 | ❌ `unrecognized-conclusion`（不回显那个词） | 同左 | 同左 |

`release` 的判决直接调用 `notExecutedReleasesHold`（`target-status.ts:137`），**不重写规则**；spec 的最后一组
在 `结论 × 种类 × 声明` 的每一种组合上断言两边一致，故陈述与执行不可能漂开（这也是 AC1 与 AC4 的接合点：
陈述只是把闸已经在做的事说出来，不是另立一套权力）。

---

## 4. Applicability —— 三段范围 / The three segments

读者要的是「目标身份 / 观测窗口 / 用途」三段，且三段都必须**随读数作为数据走**。

| 段 | 字段 | 来源（已存储的事实） |
|---|---|---|
| **目标身份** | `toolName` | 查询行 `tool_name` |
| | `destination` | `resolveToolDestination(toolName, tool)`（`tool-destination.ts:57`）**在检查时解析** —— `local` / 代理 `audience` / `mcp:<server>` |
| | `subjectUserId` | 查询行 `as_user_id` —— 目标侧问的是**谁的记录**（原写入者，不是提问者） |
| | `askedPath` | 查询行 `query_path` —— 被问的端点；身份的一部分，随行携带 |
| **观测窗口** | `attemptStartedAt` | 占位行 `ai_write_claims.claimed_at`（`ai-write-claim.entity.ts:158-159`） |
| | `observedAt` | 查询行 `at` |
| **用途** | `purpose` | 询问点的目的；今天只有一个，`resolve-outcome`（见下） |

**关于 `destination` 的一条限制（如实写）**：读数行**不存**它当时对的是哪个目的地。故推导出的
`destination` 是「**此刻**的工具声明」这一事实，而不是「询问当时」的事实。这在本设计的用法里可接受：
释放闸本来就用此刻的声明（`_resolveDedup` 每次现解析），而决定一旦做出，拷贝就把它冻在 `releaseLookups`
里（下一轮），此后以拷贝为准。若工具被改指过，且一条旧读数被**没有**决定拷贝的情况下重新用于一次新决定，
`destination` 反映新声明 —— 这与闸的行为一致，但读者应当知道它读的是哪一时刻的声明。设计文档在此记下，
读面下一轮应把「解析于何时」写进拷贝（`applicability.resolvedAt`），而不是让读者猜。

**关于 `purpose` 的一条限制（同样如实）**：今天只有**一个**询问点（对账一条卡住的占位），故词表只有一个
成员 `resolve-outcome`。它仍是声明的词表而不是隐含常量：将来若有为别的目的取得的读数（例如为报表、
为调查而问），拿去支持释放时 `checkReadingApplicability` 会报 `purpose` 不符 —— 这是三段中唯一今天
实际恒等的一段，写下来是为了它将来不会悄悄变成恒等。

### 4.1 检查函数 / The check

`checkReadingApplicability(applicability, proposed)` 按固定次序比对，返回
`{applicable, mismatch}`，`mismatch` 取值：

| `mismatch` | 何时 |
|---|---|
| `tool` | 工具不同 |
| `destination` | 工具解析到的系统不同（工具被改指） |
| `target-unresolved` | 任一侧的 `destination` 为 `null` —— **失败关闭**，不当成一致 |
| `subject` | 问的是别人的记录（`asUserId` 不同） |
| `window` | `observedAt < attemptStartedAt` —— 读数早于本次尝试，回答的是更早的一次（同 `readingsBeforeClaim` 的规则） |
| `purpose` | 用途不同 |

**怎么用结果**：它是**报告**，不是决定。调用方可拒绝，也可在自己另有依据的决定里把不符记下来 ——
现有的实例就是人工关闭（`closed_unknown`）：读数不必支持释放，人仍可关闭这个案子，但记录必须说
「这次关闭不是读数授权的」。它不得做的是把「不适用」读成「带保留地适用」。

---

## 5. 使用点逐处检查 / The use points

| # | 使用点 | 今天 | 下一轮怎么检查 | 不匹配时 |
|---|---|---|---|---|
| 1 | **释放**（目标驱动） `ai-tool-effects.service.ts:575-600` | 只看 `notExecutedReleasesHold` | 先 `checkReadingApplicability(读数, 本次释放)`；再过 warrant `release`；成功时把 warrant + applicability **冻进** `releaseLookups.items[]` | **拒绝**：账不动、`status` 仍 `claimed`、结果 `not_released`，拒绝写成 `claim_release` 行（`detail` 以 `release refused (not_applicable)` 开头，点名不符的那一段）；与 R-9 的 `weak_reading` 同形、不同因 |
| 2 | **落定**（目标驱动） `ai-tool-effects.service.ts:602` | 只看 `conclusion === executed` | 同样先查 applicability | **拒绝**（账不动），写法同 1 |
| 3 | **重试** `write-claim.store.ts:124-159` | 见到 `released` 即重占位，不查读数 | **本轮不改**（理由见下）；读面已按 R-14 报 `restriction.retryAllowed`；warrant 的 `retry` 判决让「释放时凭什么开键」可在释放行上读到 | — |
| 4 | **报表**（六问导出结果格）`audit-answers.service.ts:274-284` → `audit-export-vocabulary.ts:259` | 只说最新读数的**种类** | 在种类句后补一句 warrant 与 scope（散文 + 数据两处：`releaseLookups` 拷贝里已有数据时以拷贝为准） | 不拒绝（报表是陈述面）；拷贝里 warrant 与种类不符时**如实报冲突**，不挑一个 |
| 5 | **证据包** `audit-evidence.service.ts:176-208`（`releaseReadings`）/ `:240-268`（`targetStatusReadings`） | 已入签带 `conclusion` + `basis` + `lookedUpBy` | `releaseReadings` 可从 `releaseLookups` 拷贝带出 warrant/applicability（**不改契约**，见 §6）；`targetStatusReadings` 加字段需契约 MINOR（**只写提案**，见 §6.1） | 同 4：陈述面，如实报 |

**第 3 条为什么不改（如实）**：`claimWrite` 在重占位时手上没有任何读数 —— 它只看 `status`。一次释放
之所以能开键，原因在**释放那一刻**已经定案（要么本地执行失败确认未落库，`releaseReason=execute_failed`，
要么对账的强读数）。要在这里再查，就得给「已被后续重占位覆盖的占位行」找回那次释放行（只能按键查
`claim_release` 审计行，再与 `releaseReason` 区分），那是一笔比本条更大的改动，且现有链路已经把闸放在
唯一能做对决定的位置上。故本轮的设计结论是：**重试的检查点就是释放点**；`retry` 的 warrant 让这一点
可读，而 `claimWrite` 的「见 `released` 即放行」是**依赖**这一不变式，不是绕过它。把它列为下一轮之后的
可选加固（§10）。

**拒绝与降级的分工（AC3 的两个出口）**：使用点 1、2 是**决定点**，不匹配 ⇒ 拒绝并记录（`claim_release`
拒绝行，同链同动作）；使用点 4、5 是**陈述点**，不匹配 ⇒ 不拒绝使用，而是在导出物里**如实写明**
「这条读数不适用于该用途」（或拷贝内的 warrant 说 not-supported）。人工关闭（`closed_unknown`）是
现成的**降级**实例：决定照做，记录写明它不是读数授权的。

---

## 6. 存储与契约 / Storage and contract

**结论：不新增表、不加列、无迁移。** 两份陈述都在读取时从既有事实推导（读实体 + 工具声明），
下一轮接线时把这两份陈述**冻进已有自由 JSON 列** `releaseLookups` 的拷贝条目里 —— 那一列是链外、
内容无 schema，故不改契约。

### 6.1 契约影响 / Contract impact

- **`ai-audit-log-row` v8**：`releaseLookups` 是 `{"type":["string","null"]}`，其**内容**无 schema
  （R-12 设计件 §4.1 已核；本 worktree 未检出 `specs/protocol` submodule，故按该结论引用）。在条目的
  JSON 里加 `warrant` / `applicability` **不需契约变更**。
- **证据包**（`keelbase-audit-evidence/5` 的 `releaseReadings`、`/6` 的 `targetStatusReadings`）：
  这两段**入签**。`releaseReadings` 的来源就是 `releaseLookups` 拷贝，故把拷贝里的新键带出来只是
  **读侧展开**；但只要证据包的契约 schema 对条目定义了字段集（`releaseReading` / `targetStatusReading`），
  新增字段就要一次 **MINOR 加性**版本。**本轮不动契约，只写提案**（见 §10 第 3 步）。
- **离线可证性的一个真问题（写进提案）**：`release` 的 warrant 依赖工具的 `dedup` 声明（目标 + 窗口），
  **这两样都不在证据包里**。故一份只带 `conclusion` + `basis` 的包，离线**推不出**当初那次释放的完整
  warrant。若读者要求「warrant 可离线独立验证」，就必须把冻结的 warrant（含 `dedupState`）放进入签段
  —— 这正是那次 MINOR 提案的内容。

### 6.2 兼容 / Compatibility

- **存量读数没有 warrant**：无需回填 —— warrant 由 `conclusion` + `basis` + 工具**当前**声明现推。
  这与闸的行为一致（闸每次也用当前声明）。对**已做出的**决定，权威是它当时写下的 `releaseLookups`
  拷贝（没有 warrant 字段时读面明确说「本行早于 warrant」）；对**尚未做出的**决定，现推的 warrant
  就是下一次决定会依据的那份，无不一致。
- **存量读数没有 applicability**：从既有列（`tool_name` / `as_user_id` / `query_path` / `at` + 占位的
  `claimed_at`）推导，全部自 AW-17 起就在表上，故老行同样可推；`destination` 的时点限制见 §4。
- **无新列 / 无新表 / 无迁移 / 不动契约**；`/1`–`/6` 证据包历史版本不受影响。

---

## 7. 四条验收 → 用例 / Acceptance criteria → tests

本轮已落：`Server-NestJS/src/governance-core/reading-warrant.spec.ts`（**19 例，全过**）。

| 验收 | 用例组 | 覆盖点 |
|---|---|---|
| ① 读数以数据陈述支持什么 | `R-15 AC1` | 收据 not_executed（可释放、可重试、不落定）；弱读数 + 保证（`dedup-guarantee`）；弱读数无保证（`weak-reading` + `dedupState` 四种失败）；`declared-no`；`executed`（只落定）；`unknown`（全否）；词表外结论（不回显） |
| ② 陈述目标 / 窗口 / 用途 | `R-15 AC2` | 三段逐字段核对；日期规范 ISO；`purpose` 默认与显式 |
| ③ 使用点检查适用性 | `R-15 AC3` | 全一致 ⇒ 适用；`tool` / `destination` / `target-unresolved` / `subject` / `window`（早于尝试）/ `purpose` 六种不符各一例 |
| ④ 带范围不带许可 | `R-15 AC4` | warrant 与 applicability 的**键集合闭合**断言 —— 没有行为人 / 角色 / 授予 / 令牌形状的字段 |
| 同源（横跨 ①④） | `保证与闸同源` | `结论 × 种类 × 声明` 全组合上 `release` 判决 == `notExecutedReleasesHold`；`settle` 与 `release` 互斥；`retry` 恒跟随 `release` |

下一轮接线时应补：释放点的**行为**测试（不适用 ⇒ `not_released` 拒绝行）、六问结果格的快照测试、
证据包消费者用同一推导的样例，以及一个 e2e：同一写键，读数早于本次尝试 vs 在本次尝试之内，导出可区分。

---

## 8. 本轮已实现的切片 / The slice landed this round

**完全可隔离**：只新增两个文件，不碰 R-9 持有的 `target-status.ts` / `tool-dedup.ts` /
`tool.interface.ts` / `ai-tool-effects.service.ts`，不碰任何读面、不碰契约、不改 schema、无迁移。

- `Server-NestJS/src/governance-core/reading-warrant.ts` —— 纯推导模块：
  - `READING_WARRANT_USE` / `READING_WARRANT_REASON` / `ReadingWarrantVerdict` / `ReadingWarrant`；
  - `deriveReadingWarrant(input)` —— AC1，直接复用小闸 `notExecutedReleasesHold`；
  - `READING_PURPOSE` / `ReadingApplicability` / `deriveReadingApplicability(input)` —— AC2；
  - `ProposedUse` / `ApplicabilityMismatch` / `checkReadingApplicability(...)` —— AC3；
  - 闭集形状（无许可字段）—— AC4。
  - 只**只读导入** `target-status.ts`（词表 + 闸）与 `tool-dedup.ts`（类型），不修改二者。
- `Server-NestJS/src/governance-core/reading-warrant.spec.ts` —— 19 例，按四条验收 + 同源分组。

读数（本 worktree，`node_modules` 以符号链接指向主检出）：

- 定向测试：`npx jest src/governance-core/reading-warrant.spec.ts` → **19 passed / 19**。
- ESLint（两文件）：**通过**（exit 0）。
- `npx tsc --noEmit -p tsconfig.build.json`：**通过**（exit 0）。
- `npm run check:all`：见 §8.1。

### 8.1 `check:all` 读数 / check:all numbers

`npm run check:all`（仓根）→ **31/36 通过，5 未过**（52.7 s）。五项未过全部因本 worktree 未检出契约
submodule（`Server-NestJS/specs/protocol` 被 git 解析到本仓）：`check:contract-matrix` /
`check:contract-release-gate` / `check:java-vectors` / `check:protocol-vectors` /
`Server-NestJS:conformance`，与本次改动无关。本轮**未**自行初始化 submodule（夜间守卫禁止，且不应动契约仓）。

`check:all` (repo root) → **31/36 pass, 5 fail** (52.7 s). All five failures are the known consequence of
the contract submodule not being checked out in this worktree; none is related to this change. The
submodule was deliberately not initialised here.

---

## 9. 与 R-12 / R-13 / R-14 的关系 / Relation to neighbouring items

| 项 | 陈述的事 | 与 R-15 的关系 |
|---|---|---|
| R-2（coverage） | 读数**覆盖**了什么、没覆盖什么 | 同一层的第三件事：coverage 说「看到了多少」，warrant 说「看到的支持什么」，applicability 说「关于什么」。三者都由读时推导，互不替代 |
| R-12（事件来源） | 接收 / 生效 / 撤销三个**事件** | warrant 的 `release` 判决引用的是读数的种类；`eventAReleaseReliedOn`（`target-event-provenance.ts:379-383`）说的是「依据哪个事件」，warrant 说的是「支持哪个用途」——同一批事实的两种投影，各自只读不写 |
| R-13（资格） | 持有**凭什么**继续 | 资格回答「为何仍在持有」；warrant 回答「读数支持什么」。一条 `weak-reading` 资格与一条 warrant `release: not-supported` 必须对同一件事给出同一答案 —— 因为两者都调用同一个闸 |
| R-14（归属） | 关系 / 限制 / 参与者三分离；`retryAllowed` | `restriction.retryAllowed` 是重试用途的**运行时**事实；warrant 的 `retry` 是**证据面**的同一问题。下一轮读面应把两者并排给出，且写明「前者是权限，后者是证据支持」 |

---

## 10. 未做项与下一轮最小切片 / Not done, and the smallest next slice

未做（本轮有意）：

1. 使用点接线（§5 第 1、2、4、5 条）。
2. 拷贝冻结（把 warrant + applicability 写进 `releaseLookups.items[]`）。
3. 契约提案（证据包若须离线可证 warrant）。

**下一轮最小切片**（按依赖排序）：

1. **仓内、无契约**：`reconcileClaim` 两条分支接入 applicability + warrant —— 不适用 ⇒ `not_applicable`
   拒绝（同 `claim_release` 链、`detail` 开头，账不动）；适用 ⇒ 行为不变，同时把 warrant/applicability
   写进 `_releaseEvidence` 的拷贝条目。改 `ai-tool-effects.service.ts` + `write-claim-decision.service.ts`
   （均非 R-9 独占文件的**词表**部分；会碰到 R-9 已有的调用点，须与 R-9 的改动协调）。配行为测试。
2. **仓内、无契约**：六问结果格补 warrant 句（`audit-export-vocabulary.ts` + `audit-answers.service.ts`），
   数据取自拷贝（无拷贝时现推并注明）；配快照测试。
3. **可选、契约提案**：证据包 `releaseReadings` / `targetStatusReadings` 条目加冻结的 warrant 与
   applicability（含 `dedupState`、`resolvedAt`），使 warrant 可离线独立验证 —— MINOR 加性版本；编号在
   契约轮统一分配（R-12 已提过 v1.25.0，本条接在其后）。
4. **可选加固（更后）**：`claimWrite` 重占位时核对「这次 `released` 的依据」—— 本地失败
   （`releaseReason=execute_failed`）或带 `retry` warrant 的释放行；无依据的 `released` 视为不可重占位。

依赖：第 1、2 步依赖本轮模块；第 3 步依赖第 1 步先定下拷贝字段名。

---

## 11. 合并建议 / Merge guidance

- 本分支 `claude/r15-warrant-1204` 仅含设计 + 一个纯推导切片；**不推送、不合 main**，由父会话决定。
- 切片无外部依赖、无迁移、无契约变更，可独立合入；使用点接线另开一轮，且**必须**与 R-9 的
  `ai-tool-effects.service.ts` 改动协调（同一函数体）。
- 下一轮接线前应先读本文件 §4 的两条限制（`destination` 的时点、`purpose` 的单成员），不要在接线时
  悄悄把它们当成已解决。

---

## 12. 测试读数 / Test numbers

- 定向 spec：`npx jest src/governance-core/reading-warrant.spec.ts` → **19 passed / 19**。
- ESLint（两文件）：**通过**（exit 0）。`tsc --noEmit -p tsconfig.build.json`：**通过**（exit 0）。
- `check:all`（仓根）：**31/36**（52.7 s）；5 红全因本 worktree 未检出契约 submodule，与改动无关（见 §8.1）。
- 全量单测 `npm test`（本 worktree）：**实测 4299 过 / 41 败 / 3 跳过（4343 例；459/460 套，1 套跳过）**。
  逐条核对：41 条失败**全部**是 `ENOENT … specs/protocol/…`（校验冻结 wire schema / 协议运行时的用例），
  即契约 submodule 未检出这一环境原因；没有任何一条落在本次改动或 `governance-core`。
- **合并树（main `7c5b5dc0`，含契约 submodule）复跑**：全量单测 **459/459 套通过（1 套跳过）、
  4388 例通过 / 3 跳过 / 0 失败（4391）**；`check:all` **36/36**（42.3 s）。与 worktree 的差别仅来自
  契约 submodule 的在场。

- Targeted spec: **19/19 passed**. ESLint and `tsc -p tsconfig.build.json`: clean. `check:all`: **31/36**,
  the five reds being the absent contract submodule. Full `npm test` in this worktree: **4299 passed /
  41 failed / 3 skipped (4343)**, every one of the 41 being `ENOENT … specs/protocol/…` from the same
  cause; none lies in this change or in `governance-core`. Re-run on the merge tree (main `7c5b5dc0`,
  contract submodule present): **459/459 suites passed (1 skipped), 4388 passed / 3 skipped / 0 failed
  (4391)**; `check:all` **36/36** (42.3 s). The difference from the worktree is the contract submodule.
