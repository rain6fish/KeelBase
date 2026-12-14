# ADR-0019 — Land audit-transaction Level 2: one transaction or a transactional outbox / ADR-0019 —— 落地审计事务第 2 档：同事务还是事务性 outbox

**Status**: accepted (direction 2026-12-10; L2 landed 2026-12-12; this landing record 2026-12-14).
**Scope**: host `KeelBase4J`; this document changes no code, schema, migration, test or deployment.
It records the decision, the two options, their impact and their rollback.

> **The family ADR log lives in the private repository** (`KeelBase-Private/KeelBase4J/docs/adr/`,
> ADR-0001 … ADR-0018). This file is the public landing record the 2026-12-14 week plan asked for; it
> continues that numbering and points at the private log for the full decision history. The L2/L3
> draft it builds on is `handoff/w44-l2l3-adr-1212.md`, committed as `41d1f621d4` and merged as
> `45382cd489` in `KeelBase-Vue-Pro`.

**状态**：已采纳（方向 2026-12-10；第 2 档于 2026-12-12 落地；本落地记录 2026-12-14）。
**范围**：宿主 `KeelBase4J`；本文不改任何代码、schema、迁移、测试或部署。它记录决策、两个方案、影响与回滚。

> **家族 ADR 日志在私库**（`KeelBase-Private/KeelBase4J/docs/adr/`，ADR-0001 … ADR-0018）。本文件是
> 2026-12-14 周计划要求的公开落地记录；它续接那套编号，完整决策史以私库为准。它所依据的 L2/L3 草案是
> `handoff/w44-l2l3-adr-1212.md`（`KeelBase-Vue-Pro` 中提交 `41d1f621d4`、并入 `45382cd489`）。

---

## English

### 1. Context

W17 declared the audit boundary and stopped there: the business write and the audit rows commit in
separate transactions, so a crash can leave a committed write with no terminal audit row. The
runtime was at Level 0 and the W17 document at Level 1. Two levels narrow that boundary:

- **Level 2** — every committed local write carries a durable correlation row with its
  `execution_id`, so the W1 window (business row committed, no effect) becomes joinable and visible.
- **Level 3** — every committed local write also gets its terminal audit row after recovery, so no
  committed write is an unterminated orphan.

There are exactly two ways to reach them: put everything in one transaction, or enqueue a durable
outbox row in the business transaction and let a recovery worker append the terminal row afterwards.

### 2. The two options

#### Option A — one transaction

Wrap `tool.execute` → `sideEffects.record` → `claims.settle` → terminal `audit.append` in one
database transaction (a `TransactionTemplate`; the host service joins because its propagation is
`REQUIRED`). The business row, the effect and the terminal audit row then commit together or not at
all. L2 and L3 arrive in one move for local writes.

**Impact.** No schema change; the engine gains a wrapper and a catch that releases the claim when
the wrapper rolls back; the non-transactional effect-conflict retry must become a savepoint or a
claim-backed pre-check. The global `audit_chain_head` row lock moves into every business
transaction, and the transaction lives as long as the tool — safe only while every write tool is a
fast local write. An audit failure blocks the business write. A remote/MCP write cannot participate,
and a remote success can even be rolled back locally. Mixed tool surfaces produce a mixed guarantee.

**Rollback.** Code only: put the wrapper behind a flag (for example
`keelbase.audit.terminal.mode=inline|transaction`) and default to `inline` until verified. Disabling
it restores today's boundaries on the next host start; there is no schema to undo and no data to
convert, because A writes the same rows in a different order. The urgent case is business
availability, not data repair.

#### Option B — transactional outbox (chosen, staged)

Enqueue a durable outbox row inside the business transaction; a recovery worker appends the terminal
audit row afterwards, with the append and the `dispatched` mark in one short transaction
(at-least-once attempt, exactly-once chain insertion). The effect row and the enqueue join the
business transaction; the terminal row no longer rides the business path.

- **B-Level 2** — the effect row and the outbox row commit with the business write. Every committed
  local write is joinable to its `execution_id`; W1 stops being invisible. Inline terminal append is
  kept, so no terminal row is lost while the drainer does not exist.
- **B-Level 3** — a scheduled drainer (lease, backoff, dead letter, metrics) appends the terminal row
  and marks the outbox row dispatched. Until it ships, Level 3 is **not** delivered.

**Impact.** Host-side: `GovernedExecutionEngine` enqueues in the transaction, a new outbox
service/repository, one additive migration per dialect (`V19`), a mode flag, metrics, tests and
drills. The effect-conflict caveat is shared with A. Published contract: none — `write_claims` and
`audit_terminal_outbox` are internal tables, and `unknown` is already contract `v1.28.0` outcome v4.
Behavioural costs: the terminal row is briefly delayed, so a “only attempted” window appears on the
read face and tests that assert the terminal row immediately after a call must wait or poll; the
chain may append a later execution's row before an earlier one (the hash covers only
`{action, userId, detail}` and `execution_id` sits beside the chain, so it still verifies).

**Rollback.** Flag the writer (`keelbase.audit.terminal.mode=outbox|inline`). Keep the sweeper
running until the backlog is zero, flip the writer to `inline`, then stop the sweeper after a grace
period; disabling the writer with pending rows would lose their terminal rows. The table is
additive and stays; there is no schema rollback and no data conversion. Rows already dispatched are
normal audit rows. A deployment that never enables the flag behaves exactly as before.

### 3. Decision

**Option B, staged: B-Level 2 first, then B-Level 3.** Reasons, in order of weight:

1. **Coverage.** The first delivery project will eventually use an MCP tool or a generated module,
   and those writes may be remote. A cannot cover them and can roll a local transaction back after a
   remote effect already landed. B's durable row is the only record that can cover a write wherever
   it happened; the remote residual is narrowed to “unknown outcome”, which can be stated honestly.
2. **Availability.** A makes the audit store a hard dependency of every governed write. B keeps the
   business path independent: if the chain is down, writes commit and the outbox waits.
3. **The global lock.** A holds the single `audit_chain_head` row inside every business transaction;
   B holds it only in short drain transactions.
4. **Reversibility.** B's schema is additive and the writer is flag-controlled; A's semantic change
   (a write can fail for an audit reason) is discovered in production by a user whose write was
   rejected.
5. **The first step is the same in both options.** Level 2 — a durable correlation row in the
   business transaction — is the cheapest part and closes the W1 blind spot on its own; the drainer
   then upgrades the same table to Level 3 without a second data model.

Three sub-decisions were adopted on 2026-12-11: the guarantee scope is **local only** (remote/MCP
writes keep no outbox row); failure semantics **fail closed only on the local outbox insert**; and
the terminal outcome vocabulary gains **`unknown`** (contract `v1.28.0`, outcome v4, schema v9).

**What L2 landing means, precisely.** A committed local write carries an outbox row with its
`execution_id`; a bookkeeping failure rolls the local write back; `inline` restores the pre-outbox
boundaries. L2 is **not** Level 3: there is no scheduler, so the terminal row is still appended
inline. L2 also does **not** cover remote writes — the 2026-12-13 drill measured that window on the
remote path and found it open (see §6).

### 4. Impact

- **Published contract: none.** No wire vector, protocol object or audit-row shape changes. The new
  table is internal; `V19` is an additive per-dialect migration, not a contract change.
- **Local JPA writes: covered by L2.** The effect and the outbox row join the business transaction;
  the outbox-level-2 branch keeps working as before.
- **Remote/MCP writes: unchanged by L2.** They keep the pre-outbox boundary; a crash can still leave
  a committed remote write with no effect. Closing that needs a separate mechanism or product
  ruling; `unknown` covers only a remote tool that throws while the process is alive.
- **Host callers:** no retry-logic change for local writes. Tests and acceptance scripts that assert
  the terminal row immediately after a call must poll during the brief attempted-only window.
- **Audit granularity `off`:** still writes nothing; no option may claim “every committed write is
  audited” under that policy value.
- **Mixed tool surface:** the guarantee is uniform for local tools; the remote scope is a separate
  decision.

### 5. Rollback

The writer is controlled by `keelbase.audit.terminal.mode`. To go back:

1. Keep the (future) drainer running until its backlog is zero.
2. Flip the writer to `inline`; new writes return to the pre-outbox boundaries on the next start.
3. Stop the drainer after a grace period.

Never disable the writer while pending outbox rows exist — their terminal rows would be lost. No
schema rollback and no data conversion are needed: the table is additive, and every row already
dispatched is a normal audit row. The rollback is exercised once on a test stack before Level 3 is
called ready.

### 6. Evidence and current state (2026-12-14)

- **Direction:** B, staged, accepted 2026-12-10; three sub-decisions adopted 2026-12-11.
- **L2:** implemented on `w44-b-outbox-l2` (`fefbddb`), merged and pushed as `af4e7d8` (tree-identical
  to `57fd2a7`, CI 12/12 on both remotes). Contract `v1.28.0` (`f27300c`) is accepted and pushed.
- **L3:** guards only (`a1ce344`); **no scheduler**, so Level 3 is not delivered. Do not describe it
  as delivered.
- **Idempotency fix:** `b74a7f5` (stable key over recursively sorted, lossless JSON) entered
  `KeelBase4J` main through `e906c53`; it is the key every L2 claim/effect derivation uses.
- **Remote-write measurement (2026-12-13):** on H2 and PostgreSQL 17.12, a tool declaring
  `writesWithinTransaction() == false` still reproduces W1 — business 1 / effects 0 / claim
  `claimed` at first visibility, a second business row after retry, no outbox row. Both extra kill
  points (after effect, after settle) were measured; neither writes an outbox row. L2 does not
  cover this path.
- **Separate decision, not merged:** the Option-1 lease-door fix for remote writes (`770ffd7`,
  branch `claude/w17-remote-fix-1213`) would refuse an automatic retry whose outcome is unknown. It
  changes host behaviour at the 409 boundary and is **not** part of this landing; it needs a product
  ruling.

### 7. Acceptance

The W17 gate, restated as the test this landing must pass:

- At every injection point, after recovery: `business_rows = 0` **or**
  `business_rows = 1 and terminal_audit_rows = 1` (Level 3); for Level 2, every committed local
  write is joinable and reported, never a silent orphan.
- `unterminated_executions = 0` after the recovery path runs (Level 3), or every unterminated
  execution is counted and no retry duplicates a business row (Level 2).
- `/audit/verify` remains `valid = true`.
- The rollback in §5 is exercised once on a test stack before Level 3 is called ready.

### 8. What this ADR does not do

- No code, DDL, migration, table, database query, commit, push or host build is part of this
  document.
- No drill was run for A or B here; the L2 readings are the implementation record in §6, and the
  remote-write readings are the 2026-12-13 drills.
- No write-tool inventory was completed; the built-in tools and `McpToolAdapter` were read, a
  generated module's tools were not enumerated.
- Chain-head lock contention was not measured; the argument that A moves the serialization point is
  read from the code, not from a load test.
- No claim of exactly-once remote writes: with only local state and an honest remote, no mechanism
  can both retry automatically and guarantee no duplicate. Choose refusal (Option 1/3) or
  remote-side idempotency (Option 2).

### 9. Sources

- `handoff/w44-w17-l2l3-adr-1210.md`, `handoff/w44-l2l3-adr-1212.md` — the decision draft and its
  record.
- `handoff/w17-idempotency-dupwrite-1211.md` — the stable-key fix and its limits.
- `handoff/w17-remote-write-drill-1212.md`, `handoff/w17-remote-pg-1213.md` — the measured remote
  W1 window and the two extra kill points.
- `handoff/w17-remote-fix-design-1213.md` — the four options for remote writes and the adopted
  Option 1 (not merged).
- `KeelBase-Private/KeelBase4J/docs/adr/` — the family ADR log (ADR-0001 … ADR-0018).

---

## 中文

### 1. 背景

W17 把审计边界声明清楚后就停在那里：业务写与审计行在不同事务中提交，所以崩溃可能留下一次已提交的写、
却没有终局审计行。运行时当时是第 0 档，W17 文档本身是第 1 档。收窄这条边界有两个档位：

- **第 2 档** —— 每一笔已提交的本地写都带一行持久关联记录与它的 `execution_id`，于是 W1 窗口
  （业务行已提交、副作用缺席）变得可连接、可见。
- **第 3 档** —— 每一笔已提交的本地写在恢复后还得到自己的终局审计行，没有已提交的写会变成未终结的孤儿。

通往这两档的路恰好两条：把所有东西放进一个事务，或者在业务事务里入队一行持久 outbox、由恢复端事后补上
终局行。

### 2. 两个方案

#### 方案 A —— 同事务

把 `tool.execute` → `sideEffects.record` → `claims.settle` → 终局 `audit.append` 包进一个数据库事务
（用 `TransactionTemplate`；宿主服务因 `REQUIRED` 传播而加入）。业务行、副作用与终局审计行于是要么一起
提交、要么一起不提交。对本地写，第 2 档与第 3 档一步到位。

**影响。** 无 schema 变更；引擎多一个包装、以及一个在包装回滚时释放写声明的 catch；副作用冲突的非事务
重试必须换成保存点或以写声明为前置的预检。全局 `audit_chain_head` 行锁进入每一笔业务事务，事务与工具
同寿命 —— 只有当每个写工具都是快速的本地写时才安全。审计失败会阻塞业务写。远端/MCP 写无法参与，甚至
可能在远端成功之后被本地回滚。混合工具面会产生混合保证。

**回滚。** 纯代码：把包装放到开关后面（例如 `keelbase.audit.terminal.mode=inline|transaction`），
验证前默认 `inline`。关掉它，下次宿主启动即恢复今天的边界；没有 schema 要撤、没有数据要转，因为 A
写的是同样的行、只是顺序不同。紧急情形下要修的不是数据，是业务可用性。

#### 方案 B —— 事务性 outbox（已选，分两段）

在业务事务里入队一行持久 outbox；恢复端事后补上终局审计行，追加与 `dispatched` 标记在同一个短事务里
完成（至少一次尝试、恰好一次落链）。副作用行与 enqueue 加入业务事务；终局行不再走业务路径。

- **B 第 2 档** —— 副作用行与 outbox 行随业务写一起提交。每一笔已提交的本地写都可与其 `execution_id`
  连接；W1 不再不可见。内联终局追加保留，故排空端不存在时也不会丢终局行。
- **B 第 3 档** —— 定时排空端（租约、退避、死信、指标）补上终局行并把 outbox 行标成已派发。在它上线
  之前，第 3 档**未**交付。

**影响。** 宿主侧：`GovernedExecutionEngine` 在事务里 enqueue、新的 outbox 服务/仓库、每个方言一个加性
迁移（`V19`）、模式开关、指标、测试与演练。副作用冲突那条注意事项与 A 共担。已发布契约：无 ——
`write_claims` 与 `audit_terminal_outbox` 是内部表，且 `unknown` 已属契约 `v1.28.0` 的结局词表 v4。
行为代价：终局行会短暂延迟，读面出现一个「只有 attempted」的窗口，调用返回后立刻断言终局行的测试必须
等待或轮询；链上可能先追加较晚执行的行（哈希只覆盖 `{action, userId, detail}`，`execution_id` 在链
旁边，故仍验得过）。

**回滚。** 给写端加开关（`keelbase.audit.terminal.mode=outbox|inline`）。先让排空端跑到 backlog 归零，
再把写端切回 `inline`，宽限期后停排空端；带着待处理行关掉写端会丢掉它们的终局行。表是加性的，留着即可；
没有 schema 回滚，也没有数据转换。已经派发的行就是普通审计行。从不打开开关的部署，行为与以前完全一致。

### 3. 决策

**方案 B，分两段：先 B 第 2 档，再 B 第 3 档。** 理由按权重排列：

1. **覆盖面。** 首个交付项目迟早会用 MCP 工具或生成模块，而那些写可能是远端的。A 覆盖不了，更糟的是它
   可能在远端副作用已经落地之后回滚本地事务。B 的持久行是唯一无论业务写发生在哪里都成立的记录；远端
   残余被收窄成「结局未知」，可以诚实声明。
2. **可用性。** A 把审计存储变成每一笔受治理写的硬依赖。B 让业务路径保持独立：链挂了，写照常提交，
   outbox 等着。
3. **全局锁。** A 在每笔业务事务里持着唯一的 `audit_chain_head` 行；B 只在短的排空事务里持它。
4. **可逆性。** B 的 schema 是加性的，写端由开关控制；A 的语义变化（写可能因审计原因失败）会在生产里
   由一个写被拒的用户发现。
5. **第一步在两个方案里是同一个。** 第 2 档 —— 在业务事务里放一行持久关联记录 —— 是最便宜的部分，
   且单独就闭合 W1 盲区；排空端随后把同一张表升到第 3 档，不需要第二套数据模型。

2026-12-11 采纳三项子决定：保证范围**只保本地**（远端/MCP 写不写 outbox 行）；失败语义**只对本地
outbox 插入关闭**；终局结局词表新增 **`unknown`**（契约 `v1.28.0`，outcome v4，schema v9）。

**「落地第 2 档」的确切含义。** 一笔已提交的本地写带着一行 outbox 记录与它的 `execution_id`；记账失败
回滚本地写；`inline` 恢复 outbox 之前的边界。第 2 档**不是**第 3 档：没有调度器，终局行仍内联追加。
第 2 档也**不**覆盖远端写 —— 2026-12-13 的演练在远端路径上实测到该窗口仍然开着（见 §6）。

### 4. 影响

- **已发布契约：无。** 线格式向量、协议对象与审计行形状都不变。新表是内部的；`V19` 是按方言的加性
  迁移，不是契约变更。
- **本地 JPA 写：由第 2 档覆盖。** 副作用与 outbox 行加入业务事务；outbox 第 2 档分支照旧工作。
- **远端/MCP 写：第 2 档不改它们。** 它们保持 outbox 之前的边界；崩溃仍可能留下一次已提交的远端写、
  却没有副作用。关闭它需要另一套机制或产品裁决；`unknown` 只覆盖「远端工具抛错、进程存活」。
- **宿主调用方：** 本地写的重试逻辑不变。调用返回后立刻断言终局行的测试与验收脚本，必须在短暂的
  attempted-only 窗口内轮询。
- **审计粒度 `off`：** 仍然什么都不写；任何方案都不能在该策略值下声称「每一笔已提交的写都被审计」。
- **混合工具面：** 本地工具的保证是统一的；远端范围是另一个决定。

### 5. 回滚

写端由 `keelbase.audit.terminal.mode` 控制。退回步骤：

1. 让（将来的）排空端跑到 backlog 归零。
2. 把写端切到 `inline`；新写在下次启动后回到 outbox 之前的边界。
3. 宽限期后停排空端。

绝不要在还有待处理 outbox 行时关掉写端 —— 那些行的终局行会丢。不需要 schema 回滚，也不需要数据转换：
表是加性的，已经派发的每一行都是普通审计行。在把第 3 档称作就绪之前，回滚要在测试栈上实际走过一次。

### 6. 证据与当前状态（2026-12-14）

- **方向：** B，分两段，2026-12-10 采纳；三项子决定 2026-12-11 采纳。
- **第 2 档：** 在 `w44-b-outbox-l2`（`fefbddb`）实现，合并并推送为 `af4e7d8`（树与 `57fd2a7` 完全
  一致，两远端 CI 均 12/12）。契约 `v1.28.0`（`f27300c`）已接受并推送。
- **第 3 档：** 只有守卫（`a1ce344`）；**没有调度器**，故第 3 档未交付。不得描述成已交付。
- **幂等修法：** `b74a7f5`（对递归排序、无损 JSON 求稳定键）经 `e906c53` 进入 `KeelBase4J` main；
  第 2 档的每一处写声明/副作用推导用的就是这把键。
- **远端写实测（2026-12-13）：** 在 H2 与 PostgreSQL 17.12 上，声明
  `writesWithinTransaction() == false` 的工具仍复现 W1 —— 首次可见时业务 1 / 副作用 0 / 写声明
  `claimed`，重试后写下第二行业务数据，无 outbox 行。两个额外杀点（副作用后、settle 后）也已实测；
  两者都不写 outbox 行。第 2 档不覆盖这条路径。
- **另一个决定，未合并：** 远端写的方案 1 租约门修法（`770ffd7`，分支
  `claude/w17-remote-fix-1213`）会拒绝一次结局未知的自动重试。它在 409 边界上改变宿主行为，**不**属于
  本次落地，需要产品裁决。

### 7. 验收

把 W17 的闸改写成这次落地必须通过的测试：

- 在每一个注入点，恢复之后：`business_rows = 0` **或**
  `business_rows = 1 and terminal_audit_rows = 1`（第 3 档）；对第 2 档，每一笔已提交的本地写都可
  连接、被报出，绝不是无声孤儿。
- 恢复路径跑完后 `unterminated_executions = 0`（第 3 档）；或每一笔未终结执行都被计数，且重试不重复
  任何业务行（第 2 档）。
- `/audit/verify` 仍为 `valid = true`。
- 在把第 3 档称作就绪之前，§5 的回滚要在测试栈上实际走过一次。

### 8. 本文不做什么

- 本文不含任何代码、DDL、迁移、建表、数据库查询、提交、推送或宿主构建。
- 本文没有为 A 或 B 跑演练；第 2 档读数见 §6 的实现记录，远端写读数是 2026-12-13 的演练。
- 写工具盘点不完整；读了内置工具与 `McpToolAdapter`，未逐一枚举生成模块的工具。
- 链头锁争用未测；「A 搬动串行点」的论据读自代码，不是压测。
- 不宣称远端写恰好一次：只有本地状态、且远端诚实时，没有任何机制能同时做到自动重试与保证不重复。
  只能二选一：拒绝重试（方案 1/3）或让远端幂等（方案 2）。

### 9. 来源

- `handoff/w44-w17-l2l3-adr-1210.md`、`handoff/w44-l2l3-adr-1212.md` —— 决策草案与记录。
- `handoff/w17-idempotency-dupwrite-1211.md` —— 稳定键修法及其边界。
- `handoff/w17-remote-write-drill-1212.md`、`handoff/w17-remote-pg-1213.md` —— 实测的远端 W1 窗口与
  两个额外杀点。
- `handoff/w17-remote-fix-design-1213.md` —— 远端写的四个方案与已采纳的方案 1（未合并）。
- `KeelBase-Private/KeelBase4J/docs/adr/` —— 家族 ADR 日志（ADR-0001 … ADR-0018）。
