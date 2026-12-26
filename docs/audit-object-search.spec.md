<!-- SPDX-License-Identifier: Apache-2.0 -->

# Audit search by business object + export the six answers — Functional Specification

> Version: v1.0 (first slice)
> Source: `KeelBase-Private/notes/CTO每周例会/2026-11-07-下周开发计划.md` row **U1**;
> `KeelBase-Private/notes/CTO每周例会/2026-11-07.md` §7.1, §10, §11.
> Scope: **starts, does not finish.** This document and the code it describes are the first slice.

---

## English

### 1. The problem, in the minute's own words

A non-technical audit reader could not locate an operation by its **business object**. The
published surface offered three filters — caller id, start time, status — and a 20-row page.
Without the numeric id there was no way in, and there was no export. The minute's acceptance
test is:

> `audit_reader` fills only "Customer #9005 + a time period" and gets every row; the exported CSV
> has six columns and **zero internal names**; a query with no match says **"no match"**; and
> `common` gets **403** on export.

### 2. The six answers

The minute (§7.1, the AI-simulated audit reader) names six, and this slice follows it:

| # | Column (product words) | Where it comes from |
|---|---|---|
| 1 | **Time (UTC)** | `ai_audit_logs.created_at`, rendered as `YYYY-MM-DD HH:MM:SS UTC` |
| 2 | **Action** | `ai_audit_logs.tool` → its business label; otherwise the action kind in product words |
| 3 | **Result** | the single state already derived by `explainState()` |
| 4 | **Object** | the side-effect row reached through the write claim: `result_type` → business noun, `result_id` → `#id` |
| 5 | **Authorization** | the confirmation row reached through the claim's `authorizationRef`, as a sentence; a confirmation that ended without executing, and a decision row's signer, are stated by the row itself (§2) |
| 6 | **Initiated by** | a background task's channel (`source`) when it wrote the row; otherwise the `username` snapshot + whether the action ran through the AI assistant |

The 2026-10-31 minute names a slightly different six (who / when / object / before-after /
authorization / result). This slice follows **2026-11-07**, because that minute is the source of
U1 and its two hard cases are exactly what these six are asked against (a blocked delete, and an
R4 second-person approval). The difference is recorded here, not silently reconciled. Before/after
values remain out of scope for the same reason the minute gives: the "after" value today is the
host's current record, not a write-time snapshot.

**Initiated by, when no request-level actor existed.** The cell reads the row's channel (`source`)
first and its `username` snapshot after. Work the system does on its own — the hourly sweep that
re-asks a target, or the one that closes an expired confirmation — has no request behind it. The
release row it writes carries a `userId` in the `system:` namespace and no `username`, and the cell
says **"Automated"**: the actor kind is known from the id, so calling it a gap would trade a fact for
a hole. The expiry row cannot do that — its `userId` is what puts it inside the operator's own read
scope (`audit-reader-scope.ts`), and a `system:` id would drop the row out of the very trail that
person reads. So it keeps that id and their name snapshot and declares the **channel** (`source:
automation`) instead; the cell reads the channel first and says **"Automated"** as well. The same
sweep therefore renders the same initiator on both rows, and neither of them claims the person acted.

**Rows written before this reading existed are not backfilled.** The channel travels inside the row's
chained payload, so rewriting a stored row would break the chain. An expiry row written before this
reading carries no `source`, and its Initiated-by cell still names the person
(`<name> (through the AI assistant)`). To tell that such a row is an expired confirmation rather
than something the person did, read `action` and `outcome` — `tool_confirmation` with `timeout` says
the window closed with nobody deciding. That pair does not by itself say which writer produced the
row; this export does not guess, and the stored history stays as written.

**The Authorization cell states an ended confirmation from the row itself.** A confirmation that
ended without executing has no write claim — the claim is created when a tool executes, and these
calls never did — so there is no `authorizationRef` and no route from the row to the confirmation it
was about. What the row does carry is the allow snapshot parked at issue time (P0-19 ⑧); that
snapshot answers «why was this call allowed to ask» — for a write it even records that a confirmation
*was* required — so reading it as «Not required (trusted scope)» answers a question nobody asked, and
can invert the fact. Three shapes are read from the row's own `action` + `outcome`: the sweep's expiry
row (`tool_confirmation` + `timeout`) and the call whose window closed (`tool_call` + `not_executed`)
answer **"Window expired without a decision"**; the call a person declined (`tool_call` + `declined`)
answers **"Declined by the operator"**. These are the same sentences the joined path gives for a
confirmation whose status is `timeout` or `declined`, so the two routes cannot describe one event
differently, and the cell claims nothing about any particular confirmation row — it repeats what this
row records. A call still `pending` a second approval is deliberately **not** derived: on that row it
is indistinguishable from one decided afterwards, so the cell keeps saying what it said rather than
guess. The decision row itself answers too: `tool_confirmation` + `approved` / `declined` names the
person who signed it from the row's username snapshot (`Approved by <name>` / `Declined by <name>`),
and says the name is not recorded when the snapshot is missing rather than dropping the outcome. That
row does **not** record whether the decider was the operator or a second person — only the call row's
joined answer can tell — so the decision cell names the person and claims no role. Joined evidence,
when it exists, still wins.

**The Result cell says what a release's newest reading was based on.** A release row records a
decision, so its Result word is the state (usually `Result unknown`, or `Rejected` for a refused
release). Its evidence — the newest reading copied into the off-chain `releaseLookups` column — says
whether that answer came from the target's **current state** or from the target's **receipt** (R-1).
The export appends that kind to the Result cell in product words, together with the decision
instant — the row's own time, the same value the Time column shows (`… — the newest reading at the
decision (2026-11-05 10:13:00 UTC) is a current-state reading` / `… — the newest reading at the
decision (…) is a receipt reading`), so a cell lifted out of the file cannot read `newest` as
`now` (F-147). The same cell names the **event** the release rested on: a receipt proves acceptance
(`…; the release rested on acceptance`), a current-state reading proves application (`…; the release
rested on application`), and an unrecorded kind says `no event is proven` (R-12). It also says so
when the kind was not recorded or when this ask's reading is
missing. The distinction therefore travels **inside
the file**: two rows whose answers differ only in what they were based on are not the same exported
row. It stays one column on purpose — the kind is a property of the result's evidence, not a seventh
question, and no new contract field is read. `basis` is read as data from the off-chain column;
`detail` is still never parsed.

**An expiry row reads “Not executed”.** When a confirmation window closes with nobody deciding, the
hourly sweep writes a `tool_confirmation` row with `outcome: 'timeout'`. The derivation reads that
word as `not_executed` — the state the vocabulary gave this shape on 2026-10-28 — so the Result cell
says **Not executed**, not **Failed**. A row that really ran and broke still reads **Failed**:
`timeout` is only ever written on confirmation rows (the sweep and the two in-chat windows), while a
tool call whose confirmation timed out already writes `not_executed`.

### 3. Search semantics

**Object identity is the write claim.** An audit row carries no business object. The only
identity-based bridge is `ai_write_claims`: it records both `audit_row_id` (the row) and
`effect_id` (what landed), and the effect row carries `result_type` + `result_id`. So a search for
`(objectType, objectId)` resolves:

    effects(result_type = :t, result_id = :i) → effect ids
      → claims(effect_id IN …) → audit row ids
        → audit rows (id IN …, AND the requested period, AND the reader's row scope)

No pairing by tool name or by time: that is the "looks alike" rule this repository already
rejected for evidence pairing (ACT-2/ACT-5).

**Boundary.** Rows that never produced a claim — reads, risk-policy `blocked` rows, refusals
before execution, and rows written before the claim table existed — are **not reachable by object
search**. They are still reachable by period, and their Object column answers **"Not recorded"**,
which is the honest answer the minute recorded for the blocked case. Finding those objects would
need a writer-side change, not a read-side guess.

**Index unavailable.** A process that has no write-claim repository (the standalone governance
runtime registers `ai_tool_side_effects` but not `ai_write_claims`) cannot answer an object
query. It must not answer "no match" — that would be a false negative. Such a process answers
**503**, saying the object index is unavailable.

### 4. The zero-internal-names rule

The six cells are built from a **single vocabulary module**. Its rule is fail-closed:

- a known internal token maps to a product word;
- an unknown internal token maps to a **generic product word** (`Business record`, `AI action`),
  never to itself;
- the raw values of `result_type`, `tool`, `action`, `outcome`, `status`, `userId`, `agentId`,
  `hash`, JSON snapshots and ids other than the business object's own `#id` are never emitted.

The Object cell keeps the business id the reader already holds (`Customer #9005`); a numeric
business key is not an internal name.

### 5. API

| Method | Path | Gate | Notes |
|---|---|---|---|
| GET | `/api/v1/audit/logs?objectType=&objectId=` | `read AuditLog` | object + closed `since`/`until` window; existing list shape unchanged |
| GET | `/api/v1/audit/answers?objectType=&objectId=&since=&until=&limit=` | `read AuditLog` | returns `{ headers, rows, match }`; `rows` are the six cells, already in product words |
| GET | `/api/v1/audit/object-types` | `read AuditLog` | the selectable `{ value, label }` list, from the same vocabulary |

`common` (a plain `user`) holds no `read AuditLog`, so all three answer **403**. A period with no
match returns `match.found = false` and a plain sentence; the reader surface prints the sentence
instead of downloading an empty file.

The CSV is written by the console from `headers` + `rows` (the existing `downloadCsv` adds the
BOM and the formula-injection guard). The server produces **only** product words, so the
zero-internal-names property is testable without a browser.

### 6. What this slice deliberately does not do

1. **No guess when the name is missing.** `ai_confirmation_requests` records `approver_id` (an
   account id) and never a display name. When the record carries a name, it is the snapshot on the
   approver's own decision row in the same conversation — the derivation the single-event read face
   uses, and still no contract field. When that row does not exist, the Authorization cell says
   `Second-person approval (approver name not recorded)`: a gap is said, not filled.
2. **No localization of the CSV.** Tool labels have exactly one server-side source
   (`tool-metadata.ts`, English). A Chinese label layer exists only in the UI bundles; copying it
   server-side would create a second source that drifts. The export is English.
3. **No object search for rows without a claim** (see §3), and no before/after value.
4. **No new contract field.** The slice reads existing columns only: `ai_audit_logs` (as already
   frozen in `ai-audit-log-row` v7), `ai_write_claims`, `ai_tool_side_effects`,
   `ai_confirmation_requests`. Nothing is added to the wire schema; the contract stop condition is
   **not** triggered.

---

## 中文

### 1. 问题（照纪要说）

非技术的审计读者**无法按业务对象定位一次操作**。已发布的读面只有「调用方 id / 起始时间 /
状态」三个筛选与每页 20 行；不知道数字 id 就没有入口，也没有导出。纪要的验收判据是：

> 以 `audit_reader` 只填「客户 #9005 + 时间区间」即得全部行；导出 CSV 六列且 **0 处内部名**；
> 无匹配明说「无匹配」；`common` 导出 **403**。

### 2. 六问

以 **2026-11-07 纪要** §7.1 为准（AI 模拟审计读者逐项答的那六项）：

| # | 列（产品语言） | 数据来源 |
|---|---|---|
| 1 | **时间（UTC）** | `ai_audit_logs.created_at`，呈现为 `YYYY-MM-DD HH:MM:SS UTC` |
| 2 | **动作** | `ai_audit_logs.tool` → 业务标签；无工具时用动作种类的产品词 |
| 3 | **结果** | 复用 `explainState()` 已算出的那**一个**状态 |
| 4 | **对象** | 经写占位行到达副作用行：`result_type` → 业务名词，`result_id` → `#id` |
| 5 | **授权** | 经占位行 `authorizationRef` 到达确认行，写成句子；未经执行就收场的确认、以及裁决行的签署人，由行自己说出（§2） |
| 6 | **发起人** | 后台任务写下的行走频道（`source`）；其余用 `username` 快照 + 这次动作是否经 AI 助手 |

2026-10-31 纪要点的是另一组六项（谁 / 何时 / 对象 / 改前改后 / 授权 / 结果）。本切片以
**2026-11-07** 为准 —— 那一份才是 U1 的来源，且它的两个硬场景（被拦下的删除、R4 第二人批准）
正好由这六项作答。这处出入**记在这里，不悄悄抹平**。改前/改后继续不做，理由与纪要保持一致：
今天的「改后」是宿主**现在的记录**，不是写入时的快照。

**没有请求级发起人时的「发起人」列。** 这一列先读行上的频道（`source`），再读 `username` 快照。系统
自行做的事 —— 整点清扫代系统再次询问目标，或把到期的确认关掉 —— 背后没有请求。它写下的释放行带
`system:` 命名空间里的 `userId`、不带 `username`，这一列于是写 **`Automated`**（导出词表是英文）：
主体的种类从 id 就知道，把它说成缺口等于拿一个事实换一个窟窿。到期行不能这么做 —— 它的 `userId` 正是
把它放进操作人本人读取范围的东西（`audit-reader-scope.ts`），写成 `system:` 的 id 会把这行挪出那个人
自己读的轨迹。故它保留那个 id 与姓名快照，改为声明**频道**（`source: automation`）；这一列先读频道，
同样写 `Automated`。同一次清扫的两行因此给出同一个发起人，而两行都不再声称这个人动过手。

**本次读法出现之前写下的行，不回填。** 频道属于带链的行载荷，改写已存的行就会破链。早于本次读法
写下的到期行没有 `source`，其「发起人」格仍写作姓名（`<name> (through the AI assistant)`）。要看出
这一行是「确认到期」而非这个人做过什么，读 `action` 与 `outcome` —— `tool_confirmation` 配
`timeout` 表示窗口关上了、无人裁决。这一对并不说明是哪一路写入方产出了该行；本导出不去猜，历史照
原样留着。

**「授权」列对已收场的确认由行自己作答。** 未经执行就收场的确认没有写占位行 —— 占位行在工具执行时
才建，而这些调用从未执行 —— 故没有 `authorizationRef`，也就没有一条从行通往它所问那次确认的路。行上
确实带着的是签发时停下的放行快照（P0-19 ⑧）；那份快照回答的是「凭什么允许这次调用来问」—— 对一次写
它甚至记着**需要**确认 —— 把它读成「Not required (trusted scope)」是在回答没人问的问题，还可能把事实
说反。三种形状读行自己的 `action` + `outcome`：清扫写的到期行（`tool_confirmation` + `timeout`）与
窗口关闭的调用（`tool_call` + `not_executed`）答 **「Window expired without a decision」**；被人拒绝
的调用（`tool_call` + `declined`）答 **「Declined by the operator」**。这两句正是联表路径对 `timeout`
与 `declined` 状态的确认给出的那两句，故两条路不会对同一件事各说各的；这一格也不声称任何关于某条确认行
的细节 —— 它重复的是**这一行**记下的事。仍在等第二人批准的调用（`pending`）**有意不推导**：那一行上
它与「此后已被裁决」分辨不了，故这一格维持原读法，不去猜。裁决行本身也作答：
`tool_confirmation` + `approved` / `declined` 用行自己的用户名快照点名签下它的人
（`Approved by <name>` / `Declined by <name>`），快照缺失时明说姓名未记录，而不是把结局丢掉。这一行
**不**记裁决人是操作人本人还是第二个人 —— 只有调用行的联表答案能分辨 —— 故裁决那一格点名本人、不声称
角色。联表证据存在时，仍以联表为准。

**「结果」列写出释放行最新读数基于什么。** 释放行记的是一次决定，故其结果词是状态（通常是
`Result unknown`，被拒的释放是 `Rejected`）。它的证据 —— 拷进链外 `releaseLookups` 列的最新读数
—— 说明这个答案来自目标的**当前状态**还是目标的**收据**（R-1）。导出把这个种类以产品词接在结果列后
（`… — the newest reading at the decision (2026-11-05 10:13:00 UTC) is a current-state reading` /
`… — the newest reading at the decision (…) is a receipt reading`），裁决时刻就是该行自己的时间（与
Time 列同一取值），一并写进同一格 —— 单独拎出这一格，也不会把「最新」读成「现在」（F-147）；
同一格还点名这次释放依据的**事件**：收据证明受理（`…; the release rested on acceptance`），
当前状态读数证明生效（`…; the release rested on application`），种类未记录则写
`no event is proven`（R-12）；这一次询问的读数缺失时也如实说出来。
于是这个区分**随文件一起走**：两条仅
「基于什么」不同的答案，导出后不是同一行。它有意仍是一列 —— 种类是结果**证据**的性质，不是第七个
问题，也没有读入任何新的契约字段。`basis` 本身从链外列按数据读出；`detail` 仍然从不解析。

**到期行读作「未执行」。** 确认窗口到期、无人裁决时，整点清扫写下 `outcome: 'timeout'` 的
`tool_confirmation` 行。推导把这个词读作 `not_executed` —— 2026-10-28 词表给这个形状的那个状态 ——
故结果列说 **Not executed**，而不是 **Failed**。真正跑过、坏了的行仍读 **Failed**：`timeout` 只写在
确认行上（清扫与对话内两处窗口），而确认超时的工具调用行本就直接写 `not_executed`。

### 3. 检索语义

**对象身份就是写占位行。** 审计行本身不带业务对象。唯一按身份而非「相像」搭起来的桥是
`ai_write_claims`：它同时记着 `audit_row_id`（哪一条审计行）与 `effect_id`（落下去的是什么），
而副作用行带着 `result_type` + `result_id`。故按 `(对象类型, 对象 id)` 检索的解析链是：

    副作用(result_type = :t, result_id = :i) → 副作用 id
      → 占位行(effect_id IN …) → 审计行 id
        → 审计行(id IN …，再叠加请求期间与读者的行范围)

**不**按工具名加时间配对 —— 那正是本仓在证据配对上已经否掉的「相像」规则（ACT-2/ACT-5）。

**边界。** 从未产生占位行的行 —— 只读、风险策略 `blocked`、执行前被拒、以及占位表出现之前写下的行
—— **按对象检索不到**。它们仍可按期间检索，其「对象」列如实答 **「未记录」**，也就是纪要里被拦
那一笔记下的答案。要把这些对象找出来，需要**写入侧**的改动，不是读取侧去猜。

**索引不可用。** 没有写占位仓储的进程（独立治理台注册了 `ai_tool_side_effects`，但没注册
`ai_write_claims`）答不了对象查询。它**不能**答「无匹配」—— 那是假阴性。这种进程答 **503**，
明说对象索引不可用。

### 4. 「0 内部名」规则

六列由一个**唯一的词表模块**拼出，规则是 fail-closed：

- 已知内部令牌 → 产品词；
- 未知内部令牌 → **通用产品词**（`Business record` / `AI action`），绝不原样回显；
- `result_type` / `tool` / `action` / `outcome` / `status` / `userId` / `agentId` / `hash` /
  各类 JSON 快照，以及业务对象自身 `#id` 之外的任何 id，一律不出现。

「对象」列保留读者本来就持有的业务 id（`客户 #9005`）；数字业务键不是内部名。

### 5. API

| Method | Path | 判据 | 说明 |
|---|---|---|---|
| GET | `/api/v1/audit/logs?objectType=&objectId=` | `read AuditLog` | 对象 + 两端闭合的 `since`/`until`；列表既有形状不变 |
| GET | `/api/v1/audit/answers?objectType=&objectId=&since=&until=&limit=` | `read AuditLog` | 返回 `{ headers, rows, match }`；`rows` 就是六格，且已是产品词 |
| GET | `/api/v1/audit/object-types` | `read AuditLog` | 可选 `{ value, label }` 清单，与词表同源 |

`common`（普通 `user`）没有 `read AuditLog`，三个端点一律 **403**。期间无匹配时
`match.found = false` 并给一句白话；读者界面打印这句话，而不是下载一个空文件。

CSV 由控制台用 `headers` + `rows` 写出（既有 `downloadCsv` 负责 BOM 与公式注入防护）。服务端
**只**产出产品词，故「0 内部名」这一性质不打开浏览器就能测。

### 6. 本切片刻意不做的事

1. **姓名缺失时不猜。** `ai_confirmation_requests` 只记 `approver_id`（账号 id），从不记显示名。
   记录里带姓名时，姓名取自**同一会话**中批准人自己那条裁决行的快照 —— 与单事件读面同一条推导，
   仍然不动契约字段。裁决行不存在时，「授权」列写 `Second-person approval (approver name not
   recorded)`：缺口就说成缺口，不填空。
2. **CSV 不做中文化。** 工具标签在服务端只有一个来源（`tool-metadata.ts`，英文）；中文标签只存在于
   UI 包。抄一份到服务端等于制造第二个会漂的来源。故导出为英文。
3. **没有占位行的行不参与对象检索**（见 §3），也不给改前/改后。
4. **不加任何契约字段。** 本切片只读既有列：`ai_audit_logs`（已在 `ai-audit-log-row` v7 冻结）、
   `ai_write_claims`、`ai_tool_side_effects`、`ai_confirmation_requests`。wire schema 一字未动，
   契约停止条件**未触发**。
