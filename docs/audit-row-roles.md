# The four roles of one audit row — as they stand today

> **Status:** migration baseline for R-16 (2026-12-17). Written **before** the fields are split, so
> the split has something to diff against.
> **Companion test:** `Server-NestJS/src/governance-shared/audit-row-roles.spec.ts` pins the
> export-visible column of this table. When R-16 changes the schema, that spec is expected to change
> deliberately — a silent change there is the signal that a role moved.

# 一行审计记录的四个角色 —— 现状

> **状态**：R-16 的迁移基线（2026-12-17）。在拆字段**之前**写下，好让拆分有一份可比对的东西。
> **配套测试**：`Server-NestJS/src/governance-shared/audit-row-roles.spec.ts` 钉住本表的「导出可见」那一列。R-16 改 schema 时，那份 spec 应当被**有意**修改 —— 它悄悄变了，就是某个角色挪了位的信号。

## 1. The table

| Entrance / 入口 | Channel / 频道 | Trigger / 触发者 | Approver / 批准人 | Executor / 执行方 | Owner (read scope) / 归属 |
|---|---|---|---|---|---|
| In-chat confirmation (R3) / 对话内确认 | `web` · `web_sse` · `web_ws` | the operator, `userId` | same person (their own confirmation) / 同一个人（本人确认） | `agentId` when a sub-agent ran it / 子代理执行时有 | `userId` |
| Admin console · headless · MCP · sandbox / 管理台·无头·MCP·沙箱 | `admin` · `headless` · `mcp` · `sandbox` | that identity / 该身份 | same person / 同一个人 | headless: the key name as `agentId` / 无头：key 名进 `agentId` | `userId` |
| R4 decision row / R4 裁决行 | any / 各入口 | the approver, `userId = approverId` | same (it is the decision) / 同一个人（它就是裁决） | — | `userId` (= approver) |
| R4 execution row / R4 执行行 | the entrance it arrived through / 来的那个入口 | the operator, `userId = operatorId` | named in `errorMessage` only / 只在 `errorMessage` 注记里点名 | **not recorded** (`agentId` empty) / **不记** | `userId` (= operator) |
| Sweep expiry row / 清扫到期行 | `automation` | the operator, `userId` (kept for scope) / 操作人（为范围保留） | none — nobody decided / 没有（无人裁决） | none — the scheduler / 无（调度器） | `userId` (= operator) |
| Governance-callback execution / 治理台回调执行 | `governance-callback` | the operator, `userId` | named in `errorMessage` only / 只在注记里点名 | **not recorded** — deliberately not inferred / **不记**（刻意不推断） | `userId` (= operator) |
| Release / settle rows / 释放·落定行 | `claim_release` · `claim_settle` | the account that acted / 动手的那个账号 | — | — | `userId` |
| External report / 外报审计 | `external` | as reported / 上报方给的 `userId` | — | as reported / 上报方给的 `agentId` | `userId` |

## 2. The one assumption the table rests on

**On every path above, the owner and the requester are the same person.** That is not a rule the
code enforces; it is a fact about today's entrances. The moment an entrance writes a row *about*
person A that was *triggered by* person B, the assumption breaks and one column starts lying — the
same failure R-8 fixed for the sweep, one level up.

**上表依赖一条假设：每条路径上「归属」与「触发者」是同一个人。** 这不是代码强制的规则，而是今天这些入口的事实。哪天出现一个入口：写的是**关于 A** 的行、却由 **B** 触发，这条假设就破了，于是有一列开始说谎 —— 与 R-8 修掉的那个错误同型，只是高了一层。

## 3. Where it is pinned today

| What / 钉的是什么 | Where / 在哪 |
|---|---|
| Sweep row keeps the operator's `userId` and writes `source: automation` | `Server-NestJS/src/maintenance-tasks/maintenance-tasks.service.spec.ts` |
| R4 execution row is written for the operator, approver only in the note | `Server-NestJS/src/ai/approvals/r4-approval.service.spec.ts` |
| Callback declares its channel and never infers an executor | `Server-NestJS/src/ai/governance-bridge/internal-governance-callbacks.spec.ts` |
| The channel is a closed set; unknown channels fail closed in the export | `Server-NestJS/scripts/check-audit-sources.mjs`, `audit-export-vocabulary.spec.ts` |
| The per-entrance rendering of this table | `Server-NestJS/src/governance-shared/audit-row-roles.spec.ts` (this baseline) |

## 3.5 Slice 1 — the columns are written (2026-12-17)

Three off-chain columns now exist on `ai_audit_logs` (`trigger_user_id`, `approver_user_id`,
`executor_kind`) and the writers fill them: the trigger defaults to `userId`, the approver is set on
the R4 decision and execution rows, and the executor kind is derived once by `executorKindFor`
(`person` / `agent` / `service` / `scheduler`). **The export does not read them yet** — this slice
records the facts; changing the cell is the next slice. Old rows stay `NULL` (no backfill).

**分段一：列已写入（2026-12-17）**。`ai_audit_logs` 新增三个链外列
（`trigger_user_id` / `approver_user_id` / `executor_kind`），写入点已填：触发者默认等于 `userId`；
R4 裁决行与执行行写批准人；执行方由 `executorKindFor` 算一次（`person` / `agent` / `service` /
`scheduler`）。**导出还不读它们** —— 这一段先把事实记下来，改那一格是下一段。旧行保持 `NULL`（不回填）。

> F-162: the reserved literal is for in-app writers only. The shared write path cannot tell a real id
> from the sentinel, so the external-audit boundary refuses an id equal to `unknown` (400) instead of
> storing it as if someone had looked. / F-162：保留字只给应用内写点当哨兵。共享写路径分不清真实 id
> 与保留字，故外报审计入口把等于 `unknown` 的 id 拒收（400），而不是当成「有人看过」落库。

## 3.6 Slice 2 — the export can carry the roles (2026-12-17)

`GET /audit/answers` takes `includeRoles=1`: the download gains two columns, **Approver** and
**Executor**, and every other download keeps its six. The approver is a name resolved from their own
decision-row snapshot; the executor is the kind written at the write side (`Person` / `AI assistant` /
`Service callback` / `Automated`), and an unknown kind says «Not recorded». The role columns are read
**straight from the table**, not through the list projection, whose key set is bound to the contract
schema (`ai-audit-log-row` v9, `additionalProperties: false`) — surfacing them there would be a wire
contract change.

**分段二：导出可带角色（2026-12-17）**。`GET /audit/answers` 接受 `includeRoles=1`：下载多出两列
**Approver** 与 **Executor**，其余下载仍是六列。批准人是从他自己裁决行快照解析出的姓名；执行方是写入侧
写下的种类（`Person` / `AI assistant` / `Service callback` / `Automated`），认不出即「Not recorded」。
角色列**直接读表**，不走列表投影 —— 投影键集与契约 schema 绑定（v9，`additionalProperties: false`），
在那里透出就是 wire 契约变更。

## 3.7 Slice 3 — the evidence package attests the roles (2026-12-17)

`GET /audit/action-report/export` now emits `keelbase-audit-evidence/9`: the `/8` shape plus a
**required, signed** `rowRoles` section — one entry per row in `chain`, carrying that row's recorded
`triggerUserId` / `approverUserId` / `executorKind` exactly as stored. `null` means «this row records
no such role» (every row written before the columns existed), never «no such role»; nothing is
backfilled from `userId`. The columns stay outside `buildPayload`, so no chain hash moves — what the
signature attests is the copy. An auditor no longer has to read an execution row's approver out of an
`errorMessage` note, or re-derive the executor kind from `source` + `agentId`.

> Since R-23 the export emits `keelbase-audit-evidence/10` (the `/9` shape plus the signed `coverage`
> statement); `rowRoles` travels unchanged in the same frozen position.

**分段三：证据包为角色背书（2026-12-17）**。`GET /audit/action-report/export` 现在产出
`keelbase-audit-evidence/9`：`/8` 形状再加一个**必填、入签**的 `rowRoles` 段 —— `chain` 中每行一条，
原样携带该行记录的 `triggerUserId` / `approverUserId` / `executorKind`。`null` 表示「本行没有记录该
角色」（列存在之前写下的每一行），绝不是「没有这个角色」；不从 `userId` 回填。三列仍在
`buildPayload` 之外，故没有任何链 hash 移动 —— 签名背书的是这份拷贝。审计者不必再从一句
`errorMessage` 注记里读执行行的批准人，也不必由 `source` + `agentId` 重推执行方。

> R-23 起导出产出 `keelbase-audit-evidence/10`（`/9` 形状 + 入签的 `coverage` 声明）；`rowRoles`
> 在同一个冻结位置上原样带走。

## 3.8 Slice 4 — a known automation job is named (2026-12-18)

The Initiated-by cell still says «Automated» for every automated row, but when the row records its
executor (`executorAgentId`), a known job is named: the hourly sweep reads `Automated (expiry sweep)`.
The label is looked up from the recorded executor id, never guessed from the action; an id this
export does not list keeps the bare «Automated», and the token itself never reaches the page. A row
written before the executor column existed keeps «Automated» too — the name is a fact the row
records, not one the export supplies.

**分段四：已知的自动化任务会点名（2026-12-18）**。发起人格对自动行仍说「Automated」，但行上记了执行方
（`executorAgentId`）时，认得的任务会写出名字：整点清扫读作 `Automated (expiry sweep)`。名字从记录的
执行方 id 查表，绝不按动作猜；本导出没登记的 id 只写「Automated」，令牌本身绝不进页面。执行方列
存在之前写下的行同样只说「Automated」—— 名字是行记下的事实，不是导出补上的。

## 4. What R-16 changes here

Each row above will be split from "whatever `userId` happens to mean" into four explicit fields,
**each allowed to read «unknown» instead of being omitted**. This table is the expected diff: every
cell that currently says «not recorded» or «named in a note» should become a field whose value is
«unknown» or a name — not stay implied.
