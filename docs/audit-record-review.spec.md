# AW-12 记录级复核 — 功能规格说明 (Spec) / AW-12 Record-Level Review — Functional Specification

> 版本：v1.1 / Version: v1.1（F-70：按记录类 / 风险级的绑定 + 带理由的 `not_applicable`）
> 依据：私有 roadmap §2.1.27 AW-12；F-44 / F-47 / F-70（`KeelBase-Private/notes/对外反馈台账.md`）
> Based on: private roadmap §2.1.27 AW-12; F-44 / F-47 / F-70

---

## 1. 概述 / 1. Overview

### 1.1 功能目标 / 1.1 Feature Goals

一张车牌检索日志在库里躺了一年才有人审 —— 那不是「读不到」，是**没有任何人被指派去读，也没有任何东西能证明读发生过**。本特性补三件事：谁负责读、多久读一次（显式配置）；每次复核留下一张**回执**，而回执**本身就是审计链上的一行**（可离线验证）；链上没有被回执覆盖的行，按链算出未复核区间，并在覆盖声明里报 `unknown`。

A licence-plate search sat in the log for a year before anyone looked at it. The gap was not readability — nobody was **assigned** to read, and nothing could **prove** a reading happened. This feature adds three things: who owns the reading and how often (explicit configuration); one **receipt** per review, and that receipt **is a row on the audit chain** (offline-verifiable); and, for rows no receipt covers, the unreviewed intervals computed from the chain, reported as `unknown` in the coverage statement.

### 1.2 与 AW-9 的分工 / 1.2 Boundary with AW-9

AW-9 复核**决策**（复核者 ≠ 操作者）；本项复核**记录本身被谁读过**。

AW-9 reviews **decisions** (reviewer ≠ operator); this item reviews **who read the records**.

---

## 2. 配置 / 2. Configuration

| 变量 | 含义 | 未配置时 |
|---|---|---|
| `AUDIT_REVIEW_OWNER` | 负责读审计记录的账号（用户名）。配置后**只有该账号能签**复核回执 | 覆盖声明报 `record-review-unassigned`（`unknown`） |
| `AUDIT_REVIEW_CADENCE_DAYS` | 复核频度（天，正整数） | 同上；两者都配置才算「已指派」 |
| `AUDIT_REVIEW_BINDINGS` | F-70：按记录类 / 风险级的复核指派，JSON 数组（见下） | 空 = 没有绑定，行为与 F-70 之前一致 |

`AUDIT_REVIEW_BINDINGS` 的每一项至少给一个选择器——`action`（记录类，即审计行的 `action`）或 `riskLevel`（`R0`–`R5`）——并可给 `owner` / `cadenceDays` 覆盖全局那一对：

```json
[
  { "action": "tool_call", "riskLevel": "R4", "owner": "carol", "cadenceDays": 3 },
  { "action": "chat", "owner": "bob" },
  { "action": "navigate", "notApplicable": true, "owner": "alice", "reason": "页面导航不承载业务数据" }
]
```

规则：

- **最具体的匹配胜出**（同时点名动作与风险级 > 只点名动作），同具体度按声明顺序；完全重复的选择器在解析期被拒绝。
- 绑定只覆盖它写出的那一半，另一半取**全局**配置（不会从另一条绑定借）。
- **风险级读自行**：只有写入了 `authorization` 放行快照（含 `riskLevel`）的行能匹配风险级绑定；没记录风险级的行**不猜**，落到按动作 / 全局。
- **`notApplicable` 是类级决定**，必须同时给 `owner`（谁对这项豁免负责）与 `reason`（为什么无需复核）；不得与 `cadenceDays` 或 `riskLevel` 组合。豁免记在配置里（不进链）——它是**部署决定**，不是「有人读过这些行」的证据，覆盖声明会为它单出一条缺口，见 §6。
- 清单写坏（非 JSON、未知键、拼错动作名、未知风险级、缺理由的豁免、重复选择器）**启动即拒绝**（`env.config.ts` 用同一解析器校验），不会静默退化成空绑定。

Each entry names at least one selector — `action` (the row's record class) or `riskLevel` (`R0`–`R5`) — and may override the global pair with `owner` / `cadenceDays`. The most specific match wins (both selectors beat one), declaration order breaks ties, and an exact duplicate selector is rejected at parse time. A binding overrides only the half it writes; the other half comes from the **global** pair, never from another binding. A risk level is read from the row's recorded `authorization` snapshot: rows that recorded none fall through, never guessed. `notApplicable` is a class-level decision and requires both an accountable `owner` and a `reason`; it cannot be combined with `cadenceDays` or `riskLevel`, and it lives in configuration rather than on the chain — it is a deployment decision, not evidence that anyone read those rows. A malformed list (bad JSON, unknown keys, a misspelled action, an unknown risk level, an exemption without a reason, a duplicate selector) stops the process at boot instead of silently reading as «no bindings».

配置是**运行时强制**的：owner 配置后别人的签名请求是 403，不是「建议」。签名按**行**判定（F-70）：区间里只要有一行指派给别人，该账号就签不了整段，必须拆区间。

The assignment is enforced at runtime: with an owner configured, another account's signing request is a 403. F-70 decides it **per row**: if any row in the requested range is assigned to someone else, that account cannot sign the run — it has to split the range.

---

## 3. 数据规格 / 3. Data

回执 = `ai_audit_logs` 的一条新行：

- `action = 'audit_review'`（契约 `audit-payload` **v3** 新增的枚举值；它**不是** AI 动作）；
- `detail` = 规范 JSON：`{"cadenceDays":7,"fromId":1201,"kind":"audit_review","throughId":1284}`；
- `outcome` / `tool` 恒 null（`ai-audit-log-outcome` 的 `any-other-action` 已允许）；
- 复核人与时间 = 该行的 `userId` / `username` 快照 / `createdAt`。

为什么范围写在 `detail` 而不另开列：`detail` 在 hash 载荷里，**声明本身被签住**；载荷之外的列可以被改写而不断签 —— 那正是本特性要防的事。`detail` 解析不出来的回执一律当**没有回执**（fail-closed）。

Why the range lives in `detail` rather than a side column: `detail` is inside the hash payload, so the **claim itself is signed**; a column outside the payload could be rewritten without breaking a signature — exactly what this feature exists to prevent. A receipt whose `detail` does not parse is treated as **no receipt** (fail-closed).

区间按**链位置（id）**给，不按 `createdAt`：`createdAt` 不入载荷，按时间写的区间可以事后改写。

Ranges are given by **chain position (id)**, not `createdAt`: `createdAt` is not in the payload, so a time-based range could be rewritten after the fact.

---

## 4. API / 4. API

| Method | Path | 判据 | 说明 |
|---|---|---|---|
| `GET` | `/api/v1/audit/reviews` | `read AuditLog` | 配置 + 回执清单 + 已复核/未复核区间（由链算出，全局，与 `verify` 同理） |
| `POST` | `/api/v1/audit/reviews` | `read AuditLog` | 签回执：`{fromId, throughId}`；区间必须在库里已存在（`throughId ≤ 当前链尾 id`） |

这是审计控制器**唯一的写**：签回执**就是**「我读过」这个断言本身，故授权它的是读者自己的授予。

This is the audit controller's **only write**: signing the receipt **is** the assertion «I read this», so the reader's own grant is what authorises it.

---

## 5. 未复核区间 / 5. Unreviewed intervals

1. 取所有 `audit_review` 行，解析 `detail`（坏的回执丢弃并计入 `malformedReceipts`）；
2. 合并区间；未复核 = `[1, maxId]` 去掉已复核区间（回执行自身不算待复核记录）；
3. 每段给出记录条数与最早时间。

F-70：声明豁免的类**既不是已复核、也不是未复核**。它们按类单独列出（`notApplicableClasses`：`action` + `owner` + `reason` + 行数 + 首末时间），并从 `reviewableRows` / `reviewedRows` / `unreviewedRows` 与未复核区间里一并扣除。合法缺席不是漏读，也不是读过的证据。

回执仍只记一个 `cadenceDays`（已发布的 `detail` 形状不变）：F-70 起取它所覆盖各行中**最紧**的频度；没有行带频度时取全局值。

1. Load every `audit_review` row and parse `detail` (malformed receipts are dropped and counted);
2. Merge the ranges; unreviewed = `[1, maxId]` minus the covered ranges (receipt rows are not reviewable records);
3. Each interval carries its record count and oldest timestamp.

F-70: declared-exempt classes are **neither reviewed nor unreviewed**. They are listed per class (`notApplicableClasses`: `action` + `owner` + `reason` + row count + first/last timestamps) and removed from `reviewableRows` / `reviewedRows` / `unreviewedRows` and from the unreviewed intervals. A legal absence is not a missed reading, and it is not evidence of a reading either.

The receipt still records one `cadenceDays` (the published `detail` shape is unchanged): since F-70 it is the **tightest** cadence among the rows it covers, falling back to the global value when no row carries one.

The read is **not** capped at an oldest-N window: receipts are sparse rows, and reading only the oldest N would silently let a newer genuine receipt fall out of the coverage computation. The returned `receipts` list is capped separately; `receiptsTotal` is the full count of valid receipts the coverage was computed from, and `receiptsTruncated` says whether the returned list was cut. `truncated` keeps its separate meaning: `unreviewedRanges` was cut. Malformed receipts cover nothing, are counted in `malformedReceipts`, and are not «truncation».

读侧**不**按「最旧 N 条」截窗口：回执是稀疏行，只读最旧 N 条会让较新的真实回执悄悄掉出覆盖计算。返回的 `receipts` 清单另有限量；`receiptsTotal` 是参与覆盖计算的**全部有效回执**数，`receiptsTruncated` 说明返回清单是否被截断。`truncated` 保持原义：`unreviewedRanges` 被截断。坏回执不覆盖任何行，计入 `malformedReceipts`，**不算**截断。


---

## 6. 覆盖声明 / 6. Coverage statement

新增事实与三条缺口（`coverage-gaps.ts`）：

| 缺口 id | verdictImpact | 触发 |
|---|---|---|
| `record-review-unassigned` | `unknown` | 本期出现过的记录类**没有**被指派（全局那一对未配齐、也没有覆盖该类的绑定 / 豁免） |
| `record-review-unreviewed-window` | `unknown` | 本期有未复核行（不含豁免类） |
| `record-review-not-applicable` | `partial` | 本期有声明豁免的行（F-70） |

前两条都是 `unknown` 而不是 `partial`：**「有没有人读过」这一层拿不出结论**，把它报成「部分覆盖」等于声称知道漏了什么。空窗口不挂 `record-review-unassigned`（没有可复核的东西）。`packageHasUnreviewedRows` 由逐类绑定之后的窗口事实算出，豁免类不计入。

第三条是 `partial` 而不是 `unknown`：缺什么说得清 —— 这些行按一项**写明理由**的决定不在复核义务内。它有自己的 id，故「合法缺席」与「漏读」在覆盖缺口输出里是两条不同的缺口，永远不会被读成同一种状态。

`recordReviewConfigured` 自 F-70 起问的是**本窗口出现过的类**（`isWindowAssigned`），不再是全局那一对；风险级绑定**不算**作指派（它收窄谁读，不能确立一个类的每一行都有读者）。

Three gaps back the two facts. The first two stay `unknown`: the «did anyone read this» layer has **no conclusion to offer**, and calling it «partially covered» would claim to know what is missing. An empty window does not carry `record-review-unassigned`. `packageHasUnreviewedRows` is computed after per-class binding, with exempt classes excluded.

The third is `partial`, not `unknown`: what is missing is nameable — these rows are outside the obligation by a decision **with a stated reason**. It has its own id, so «legally absent» and «missed reading» are two different gaps in the coverage output and can never be read as one state.

Since F-70, `recordReviewConfigured` asks about the classes **present in this window** (`isWindowAssigned`), not about the global pair; risk-level bindings do **not** count as assigning a class (they narrow who reads it, they cannot establish that every row has a reader).

---

## 7. 反向可证 / 7. Falsifiability

`test/audit-record-review.e2e-spec.ts` 在真实库与真实链上钉住：

- **删掉一条回执** ⇒ 对应区间从「已复核」变回未复核，且链在该处断（后一行的 `prevHash` 指向一个已不在链上的 hash）；
- **伪造一条回执** ⇒ 链校验失败；
- 回执写完后链仍然完整（回执是正常入链的行）；
- 配置缺失/存在时，覆盖声明如实增减缺口。

The e2e pins, on a real database and the real chain: deleting a receipt flips its range back to unreviewed **and** breaks the chain at that point; a forged receipt fails verification; the chain stays valid after a genuine receipt; the coverage gaps appear and clear exactly as the facts change.

F-70 的单元用例钉住（`audit-review-bindings.spec.ts` / `audit-review.service.spec.ts` / `coverage-gaps.spec.ts`）：按类与按风险级的绑定各自生效、未匹配的行回落全局；没记录风险级的行不会被当成某个风险级；缺理由的豁免在解析期被拒绝；豁免类从已复核 / 未复核计数与未复核区间里消失，并在覆盖输出里表现为自己的 `partial` 缺口（与 `unknown` 并列时仍按 unknown 定结论）。

F-70's unit cases pin: class and risk-level bindings each take effect and unmatched rows fall back to the global pair; a row with no recorded risk level is never treated as one; an exemption without a reason is refused at parse time; exempt classes disappear from the reviewed/unreviewed figures and intervals and appear as their own `partial` gap (which still yields `unknown` when a genuine miss is present).

---

## 8. 非目标 / 8. Non-goals

- 不新开管理页面；现有 AI 审计页加一列「复核」。
- 不做按组织/按读者的复核排班；复核人是一个显式配置项。
- 不回填历史行的「已复核」状态 —— 链上只有回执，没有说谎的补写。

- No new console page; the existing AI audit page gains one «Review» column.
- No per-organisation or per-reader rota; the reviewer is one explicit configuration value.
- No backfilling «reviewed» onto historical rows — the chain holds receipts, not convenient lies.
