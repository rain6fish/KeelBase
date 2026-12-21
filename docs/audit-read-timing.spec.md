<!-- SPDX-License-Identifier: Apache-2.0 -->

# Audit read face — reading timing contract (draft v0) / 审计读面 —— 读数时序契约（草案 v0）

> Status: **draft for BL-10**, 2026-12-14. Not a frozen contract. It describes the audit chain page's
> six-question read face in `KeelBase-Vue-Pro` and any console composing the same sources. It records
> what is already true, what is missing, and the smallest read-face change that would close the gap.
>
> 状态：**BL-10 草案**，2026-12-14。不是冻结契约。它描述 `KeelBase-Vue-Pro` 审计链页的六问读面，
> 以及任何组合同一组来源的控制台。它记下哪些已经成立、哪些还缺、以及补上缺口所需的最小读面改动。

---

## English

### 1. Scope

A **reading** is the six answers one audit row gives when it is expanded: who, when, which business
object, what it became, who confirmed, and what came of it. The same composition also feeds the object
search and both CSV exports, so the rules below apply to the screen and the file alike.

The read face is **client-side composition** over already-existing sources:

| Source | Read face | Used for |
|---|---|---|
| audit rows | `GET /audit/logs` | the row itself; the fifth answer's decision row |
| caller names | `GET /keelbase/caller-names` | the first answer |
| tool inventory | the runtime's tool list | business words for the action and change |
| write ledger | `GET /ai/tool-effects` (newest bounded window) | the third and fourth answers for an executed write |
| confirmation records | `GET /ai/confirmations` (newest bounded window) | the third answer for a held or refused call |
| record name | the host's narrow record-name face | the third answer's name, fetched when a row is opened |
| coverage statement | `GET /audit/coverage` | what this window can and cannot see |

Current implementation: `KeelBase-Vue-Pro/keelbase-ui/host-overlay/src/views/keelbase/governance/AuditChainPage.vue`,
`.../src/keelbase/sixQuestions.mjs`, `.../src/keelbase/auditQuery.mjs`, `.../src/keelbase/callerNames.ts`.

### 2. Definitions

- **Settled source**: the request has returned, or has failed **definitively**. A failure is a known
  gap; it is never the same reading as "the runtime recorded nothing".
- **Forensics complete for a row**: every source that can answer one of the row's cells has settled,
  and the bound of every bounded window is known. Concretely:
  1. the row's list request completed and the row is in the returned page;
  2. the caller-name answer for the row's `userId` settled — a name, or a definitive "not nameable";
  3. the tool inventory settled when the row carries a tool;
  4. the ledger window read settled, and the window's lower bound is known;
  5. the confirmation window read settled, or its refusal is shown as a gap;
  6. for the expanded row, the record-name lookup settled, or the row has no record reference;
  7. the coverage statement for the same window settled, or its failure is shown as a warning.
- **Pending reading**: not forensics-complete. It may render conservative placeholder text; it is not
  a finding and must not be quoted as one.
- **Settled reading**: forensics-complete. `answered: false` / 「未记录」 is then a conclusion about
  what the runtime recorded, not about what the page had not yet fetched.

### 3. Lifecycle: pending → settled, in place

**L1 (stable pending text).** Before completion, every evidence-dependent cell holds the conservative
placeholder. In the current message table these are 「未记录」 / 「姓名未记录」 / 「没有改动」. The
contract fixes that text: a pending reading must not flicker through other conclusions (a guessed
record, a borrowed approver, "no write happened" followed by "a write happened" without a new
reading). The W22 browser reading is the measurement: at ~1.2 s the expanded row read 「姓名未记录
（账号 #1）」 / 「未记录」 / 「没有改动」; the same panel filled in by ~5.2 s without another click.

**L2 (pending is distinguishable).** A pending reading must be distinguishable from a settled
absence. The recommended form is a `settled: boolean` on the reading (or an equivalent `asOf` /
`pending` marker). Minimum acceptable form if a marker is rejected: the pending text is the **same**
conservative text as a settled absence, and every reading used as evidence is taken only after
completion (L4). The minimum form is weaker — it makes an early read look like a finding — and should
not be used for audit conclusions.

**L3 (in-place backfill).** When the last source settles, the same expanded row recomposes in place
without a re-click. Recomposition is a **full** recompute from the settled evidence set, not an
incremental patch of the pending cells; no cell is frozen from the pending state. Today the page
recomputes `sixOf(row)` reactively from its refs, so this holds at the composition level; the probe
`scripts/audit-read-timing.probe.mjs` pins the same-row-before/after reading.

**L4 (settled readings do not mutate).** A settled reading is immutable as a reading. A refetch or a
new ledger window produces a **new** reading with a new stamp; the UI may replace it in place, but the
two readings are distinguishable by their stamps. A reading without a stamp cannot be used to say
"this was the state at that time".

### 4. Concurrent writers

**C1 (snapshot stamp).** A settled reading carries:

- `readAt` — when the reading was composed;
- per-source watermarks — the maximum `id` and `createdAt` the reading saw for audit rows, ledger
  rows and confirmation rows, and the time of the record-name answer it used.

The reading is **as of the earliest watermark among the sources it used** (the weakest link). A
single "as of" time taken from the newest source would overstate coverage.

**C2 (outside is visible).** An insert whose `id` or `createdAt` is above the stamp is **outside** the
reading. The reader can tell without re-reading. An insert at or below the stamp is inside the window
(or was overwritten; see C5 and F2).

**C3 (fallback matches carry their candidates).** The page matches an audit row to a ledger row by
`executionId` first; only rows written before that key existed fall back to "same tool, within five
seconds, exactly one candidate". That fallback must record the **candidate count** and the window
watermark. A concurrent insert can turn one candidate into two; the reading must then say **ambiguous
under stamp X**, never silently "not recorded". Today it returns `null` and the cell says 「未记录」 —
the same text as a genuine absence.

**C4 (exact key is stable, duplicates are not).** An `executionId` match is stable against inserts
with a different execution. Two ledger rows on the **same** `executionId` are ambiguous and must say
so, not pick one.

**C5 (write-side after value — protocol-adjacent).** An update tool re-reads the row **after** the
commit and stores the result map as `afterSnapshot`. A concurrent writer between the commit and the
re-read is therefore invisible in the snapshot. The contract requires the snapshot to carry its
capture time and, when available, the row's version/`updatedAt`; until it does, the after value must
be labeled as **"re-read after commit; may include a later writer"**, never as "what this operation
produced". This needs a write-path change; **this draft proposes it and does not make it**.

### 5. Failure and bounds

**F1 (failure is not absence).** A failed source yields "evidence unavailable", never 「未记录」.
Today the caller-name lookup falls back to the id and a refused confirmation read leaves an empty
proposal window, so both can be read as absence; that is the gap L2/C1 must close.

**F2 (bounds are stated).** The ledger and confirmation windows and the audit page limit are bounded.
"No row in the bound" is not "no row exists". The reading names the bound and, when it was hit, says
so — the page already does this for the audit scan.

**F3 (older than the window is outside).** A row older than the window's lower bound is outside the
reading; the stamp states that lower bound. A refetch that moves the window produces a new reading.

### 6. Acceptance (testable)

| # | Condition | Status 2026-12-14 |
|---|---|---|
| A1 | Pending composition of a row whose evidence is out reads the conservative placeholder; no cell asserts absence. | **holds** — probe pending block |
| A2 | The same row composed with settled evidence fills the cells in place (name, object, before → after). | **holds** — probe settled block; W22 1.2 s → 5.2 s |
| A3 | A settled reading carries a `settled` flag and a snapshot stamp; an insert above the stamp is visibly outside. | **not supported** |
| A4 | A unique fallback match that becomes ambiguous is reported as ambiguous under a stamp, not as 「未记录」. | **not supported** — probe shows the flip |
| A5 | A failed source is shown as unavailable, not as 「未记录」. | **not supported** — caller names / confirmations fall back to absence |
| A6 | `afterSnapshot` carries capture time / row version, so a later writer is visible. | **not supported** — write-path change |

### 7. Current status and reading rule

- The read face is in `KeelBase-Vue-Pro`; the TS repository has no equivalent six-question page
  (the TS export `audit-answers.service.ts` has no before → after column and joins in one request).
- **Backfill works.** The page recomposes reactively; the probe and the W22 browser reading both show it.
- **Pending is not marked.** Cells are `{key, label, text, answered}` only. The table's `rowsLoading`
  overlay is the only coarse signal, and the expanded panel has none.
- **No snapshot stamp.** Nothing in the reading says which ledger/confirmation/audit snapshot produced
  it; a concurrent insert can flip a unique match to 「未记录」 with no trace.
- **After values are re-read after commit.** The snapshot carries no time/version.
- **Operational rule until A3–A6 are implemented:** take readings only after `rowsLoading` has
  settled and the expanded row's record-name lookup has returned (W22: ~5 s), and never quote an
  early expand as a finding.
- **Protocol change needed?** No for C1–C4: they are read-face additions (a stamp, a `settled` flag, a
  candidate count). Yes for C5: the write path must record the capture; this draft proposes it only.

---

## 中文

### 1. 范围

**读数**是一条审计行被摊开时给出的六个答案：谁、何时、哪个业务对象、改成什么、谁确认、结果如何。
同一份组合还供对象检索与两份 CSV 导出使用，故下面的规则对屏幕与文件同样生效。

读面是**客户端组合**，来源都是既有的读面：

| 来源 | 读面 | 用在哪一问 |
|---|---|---|
| 审计行 | `GET /audit/logs` | 行本身；第五问的裁决行 |
| 调用方姓名 | `GET /keelbase/caller-names` | 第一问 |
| 工具清单 | 运行时的工具清单 | 动作与改动的业务词 |
| 写入台账 | `GET /ai/tool-effects`（最新有界一窗） | 已执行写的第三、四问 |
| 确认记录 | `GET /ai/confirmations`（最新有界一窗） | 被扣下或被拒调用的第三问 |
| 记录名 | 宿主那条窄记录名读面 | 第三问的名称，摊开时才问 |
| 覆盖声明 | `GET /audit/coverage` | 这个窗口看得到什么、看不到什么 |

当前实现：`KeelBase-Vue-Pro/keelbase-ui/host-overlay/src/views/keelbase/governance/AuditChainPage.vue`、
`.../src/keelbase/sixQuestions.mjs`、`.../src/keelbase/auditQuery.mjs`、`.../src/keelbase/callerNames.ts`。

### 2. 定义

- **已定来源**：请求已返回，或已**确定地失败**。失败是一个已知缺口，绝不等于「运行时没有记下」。
- **这一行的取证完成**：能回答这一行某一格的来源都已定，且每个有界窗口的边界已知。具体是：
  1. 这一行所在的列表请求已完成，且这一行在返回的那一页里；
  2. 这一行 `userId` 的姓名答复已定 —— 一个名字，或一个确定的「配不出名字」；
  3. 行上有工具时，工具清单已定；
  4. 台账窗口已读定，且窗口的下界已知；
  5. 确认窗口已读定，或其被拒一事以缺口形式显示；
  6. 摊开的那一行，记录名查询已定，或该行没有记录引用；
  7. 同一窗口的覆盖声明已定，或其失败以警告显示。
- **待定读数**：尚未取证完成。它可以画保守的占位文字；它不是结论，不得当作结论引用。
- **已定读数**：取证完成。此时 `answered: false` / 「未记录」才是「运行时记了什么」的结论，
  而不是「页面还没取到什么」的读数。

### 3. 生命周期：待定 → 已定，就地完成

**L1（待定文字稳定）。** 取证完成之前，每一格依赖证据的答案都保持保守占位。当前词表里是
「未记录」／「姓名未记录」／「没有改动」。契约把这段文字固定下来：待定读数不得在别的结论之间跳动
（猜一个记录、借一个批准人、先说「没有发生写入」后说「发生了写入」却不是新读数）。W22 的浏览器
读数就是这次测量：约 1.2 秒时摊开的行读「姓名未记录（账号 #1）」／「未记录」／「没有改动」；
不再点击，同一面板在约 5.2 秒时自行填满。

**L2（待定可辨）。** 待定读数必须与「已定的缺失」分得开。推荐形式是读数带一个 `settled: boolean`
（或等价的 `asOf` / `pending` 标记）。若不接受标记，最低形式是：待定文字与已定缺失的文字**相同**，
且所有作为证据的读数只在完成之后抓（L4）。最低形式更弱 —— 它会让早读看起来像结论 —— 不应用于
审计结论。

**L3（就地回填）。** 最后一个来源定下来时，同一条摊开的行就地重算，不再点击。重算必须从**已定的
整套证据**重新算一遍，不是对待定的格子做增量修补；不得把待定时的任何一格冻住。当前页面从 refs
反应式地重算 `sixOf(row)`，故组合层面成立；探针 `scripts/audit-read-timing.probe.mjs` 把
「同一行、前与后」的读数钉住。

**L4（已定读数不变）。** 已定读数作为读数不可变。重新取数或换一窗台账会产生一个带新戳的**新**读数；
界面可以就地替换，但两个读数靠各自的戳分得开。没有戳的读数不能用来断言「当时就是这样」。

### 4. 并发写者

**C1（快照戳）。** 已定读数带：

- `readAt` —— 组合出这份读数的时间；
- 逐来源水位 —— 这份读数看到的审计行、台账行、确认行的最大 `id` 与最大 `createdAt`，以及它用到的
  记录名答复的时间。

读数是**所用到来源中最早那个水位**的读数（最弱一环）。拿最新来源的时间当单一的「截至」会夸大覆盖。

**C2（界外可见）。** `id` 或 `createdAt` 高于戳的插入在读数**界外**，读者不必重读就能分辨。等于或
低于戳的插入在窗口内（或已被覆盖，见 C5 与 F2）。

**C3（回落配对要带上候选）。** 页面先按 `executionId` 配审计行与台账行；只有写在那根键之前的老行才
回落到「同一工具、五秒之内、恰好一个候选」。该回落必须记下**候选数**与窗口水位。并发插入可以把一个
候选变成两个；此时读数必须说「在戳 X 下**有歧义**」，绝不悄悄说「未记录」。当前实现回 `null`，
格子说「未记录」—— 与真正的缺失是同一段文字。

**C4（精确键稳定，重复不猜）。** `executionId` 配对对「别的执行」的插入稳定。**同一** `executionId`
上有两条台账行则是有歧义，必须说出来，不许挑一条。

**C5（写侧改后值 —— 与协议相邻）。** 更新类工具在提交**之后**重读该行，把结果 map 存成
`afterSnapshot`。故提交与重读之间若有另一个写者，快照里看不见。契约要求快照带上抓取时间，以及在可用
时带上该行的版本 / `updatedAt`；在带上之前，改后值必须标注为「**提交后重读；可能含更晚的写者**」，
绝不标成「这次操作产生的结果」。这需要改写路径；**本草案只提议，不做**。

### 5. 失败与边界

**F1（失败不是缺失）。** 来源失败要说「证据不可得」，绝不说「未记录」。当前姓名查询失败会回落到
id、确认读被拒会留下空提议窗，两者都可能被读成缺失；这正是 L2 / C1 要补的缺口。

**F2（边界要说出来）。** 台账窗、确认窗与审计页 limit 都是有界的。「界内没有行」不等于「不存在这一行」。
读数要写明边界，并在触界时说出来 —— 审计扫描那一块页面已经这样做了。

**F3（比窗口更老的在界外）。** 比窗口下界更老的行在读数界外；戳里写明那个下界。移动窗口的重取会产生
新读数。

### 6. 验收（可测）

| # | 条件 | 2026-12-14 状态 |
|---|---|---|
| A1 | 证据未到齐时，待定组合读保守占位；没有任何一格断言缺失。 | **成立** —— 探针待定块 |
| A2 | 同一行在证据到齐后组合，就地填满（姓名、对象、改前 → 改后）。 | **成立** —— 探针已定块；W22 约 1.2 秒 → 5.2 秒 |
| A3 | 已定读数带 `settled` 标记与快照戳；高于戳的插入可见地落在界外。 | **不支持** |
| A4 | 唯一回落配对变成有歧义时，报告「在戳 X 下有歧义」，不是「未记录」。 | **不支持** —— 探针展示了这次翻转 |
| A5 | 来源失败显示为不可得，不是「未记录」。 | **不支持** —— 姓名 / 确认会回落到缺失 |
| A6 | `afterSnapshot` 带抓取时间 / 行版本，使更晚的写者可见。 | **不支持** —— 需改写路径 |

### 7. 当前状态与读数规则

- 读面在 `KeelBase-Vue-Pro`；TS 主仓没有等价六问页（TS 的导出 `audit-answers.service.ts` 没有
  「改前 → 改后」列，且在一次请求里联结）。
- **回填成立。** 页面反应式重算；探针与 W22 浏览器读数都显示了这一点。
- **待定没有标记。** 格子只有 `{key, label, text, answered}`。表格的 `rowsLoading` 遮罩是唯一的
  粗粒度信号，摊开的面板没有。
- **没有快照戳。** 读数里没有任何东西说明它出自哪一份台账 / 确认 / 审计快照；并发插入可以把唯一配对
  翻成「未记录」而不留痕迹。
- **改后值是提交后重读。** 快照不带时间 / 版本。
- **A3–A6 落地之前的操作规则：** 只在 `rowsLoading` 定下来、且摊开那一行的记录名查询返回之后抓读数
  （W22：约 5 秒），绝不把早展开当结论引用。
- **需要改协议吗？** C1–C4 不需要：它们是读面追加（一个戳、一个 `settled` 标记、一个候选数）。
  C5 需要：写路径必须记下抓取；本草案只提议。
