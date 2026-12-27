# Revoke Contract / 撤销契约（AI 写副作用可撤销性）

> KeelBase 把「AI 写操作产生副作用 → 可撤销」当产品卖点（§internal.17 ① Audit & Revoke）。本 spec 把撤销语义形式化为**档位契约 + A–F 验收矩阵**：声明可撤销 ≠ 可撤销，可撤销 = 该工具在当前档位下有可验证的撤销路径。
>
> KeelBase treats "AI writes → revocable" as a product promise. This spec formalizes revocation as a **revoke-class contract + an A–F acceptance matrix**: declaring something reversible is not enough — reversible means the tool, under its declared class, has a verifiable revocation path.

## 1. 撤销档位 / Revoke classes

| 档位 RevokeClass | 语义 | 撤销动作 | 状态落点 |
|---|---|---|---|
| `none` | 不可撤销 / 目标系统无补偿端点 | 拒绝撤销（诚实，不制造"可撤销"假象） | 不写 revoke 状态 |
| `local_compensate` | 本地实体可软删（`DeleteDateColumn`） | `softDelete(resultId)` | 目标软删 → 可经 RG-3 回收站恢复；`revokeStatus=revoked` |
| `governed_external` | B 路径外部系统写（`proxy_call`） | 调用外部补偿端点（`ExternalRevoker`） | 2xx 仅证"已请求" → `revokeStatus=compensating`（终态在目标系统） |

补充事实 / Also true:
- **外部 MCP 写（`resultType=external_call`）落 `revokeClass=none`，即不可撤**：MCP 外部工具（第三方 server，
  经 `admin/mcp/servers` 注册）与 KeelBase 之间**没有补偿通道**，故不得归入 `governed_external`
  —— 那一档的语义是「调目标系统补偿端点」，只对 B 路径（`proxy_call`）成立。登记该行的目的是
  **幂等**（`idempotency_key` 防同一调用重放成一次真实外部写）与**可追溯**，**不是可撤销承诺**。
  <br>External MCP writes register as `external_call` with `revokeClass=none` — there is no compensation
  channel to a third-party MCP server, so they must not be filed under `governed_external` (that tier means
  "call the target's compensation endpoint", which only holds for the B path). The row exists for
  **idempotency** and **traceability**, never as a promise that the action can be taken back.
- 幂等：`idempotency_key` 防重复 create（同会话同工具同参数复用结果）。
- 完整性：副作用表入哈希链（prev_hash/hash）；撤销仅回写 `revoke_status` 运维态，不入哈希链 payload。
- 归责：本人 `my/tool-effects/:id` 撤销带所有权（`revokeOwned`）；管理端 admin 可撤任意；两路都在 AI Action Center / 决策轨迹留痕。
- **级联（B2/G3）**：跨表复合写工具的多个副作用共享一个**补偿组**（组 = 该次调用的幂等基键）；
  撤销组内**任一条**即补偿整组，本地成员落一个事务。组级补偿自身落一行 `action=COMPENSATE` 的
  operation_audit 行（入哈希链），`targetId` 记**根业务 id** → 证据根可按业务对象捞到。
  单目标副作用（无组）行为与本节其余条款**逐字节一致**。

## 2. 工具级撤销契约验收 / Per-tool revocation acceptance

每个 `revokeClass !== 'none'` 的 AI 写工具必须满足对应验收，缺一视为契约破坏：

1. **本地可撤**：目标实体带 `@DeleteDateColumn`（可软删），撤销行可经管理端回收站恢复；给一条 E2E：`工具 create → revoke → 目标 deletedAt 非空 → 回收站可见`。
2. **外部可撤**：工具/导入配置提供 `revokePath` 补偿端点；撤销请求发出且 2xx → 状态 `compensating`；**该状态下任何路径都不得报 `revoked`**（单条 / 组级 / 批量三处同向，见 §5.9）；**同一行的并发撤销只派发一次**（条件认领，见 §5.8）；**目标系统能回读/确认补偿结果**（不长期悬空）。
3. **不可撤必须显式**：`none` 工具不出现误导性撤销入口；UI/API 文案明确"不可撤销 / 外部无补偿"。

## 3. A–F 副作用验收矩阵 / Side-effect acceptance matrix

| Case | 场景 | 通过判据 / Pass criterion | 状态 |
|---|---|---|---|
| A | 单实体：`create event → revoke → 消失` | 软删 + 回收站可恢复；`revokeStatus=revoked` | ✅ 已实现（LocalEntityRevoker + RG-3） |
| B | 多实体 / 同次 run 多写 | 一键批量撤销（会话/run 粒度），结果逐条汇总、部分失败清晰 | ✅ **会话级批量已实现**（`DELETE /ai/tool-effects?conversationId=` admin / `/ai/my/tool-effects?conversationId=` 本人，逐条软删/外部补偿 + 汇总）；⚠️ run 精确粒度待 KB-5 run 落库后按 run_id |
| B2 | 级联：单一复合写工具内部建多行/多表 | 撤销级联清理关联行，或显式声明不可级联并防误删 | ✅ **已实现**（[cascade-compensation.spec.md](cascade-compensation.spec.md)：复合写工具在 `data.effects` 声明多目标 → 按**补偿组**登记 → 撤销**任一条**即补偿整组；本地成员落**一个事务**，全成或全不成） |
| C | 事务 / 部分失败 | 单操作 DB 原子；同批多写部分失败时，已成功部分可被清晰列出并由用户撤销 | 🔶 **级联场景已闭合**：组内本地成员单事务，任一失败整体回滚、零改动（不产生半补偿），逐条结果如实汇总；**跨组**批量仍为逐组独立（一组失败不影响他组），无"自动清扫已成功部分" |
| D | 异步副作用（AI → 队列 job） | `queued/processing` 中间态建模 + 终态收敛 | ⚠️ 本仓 AI 写暂不异步化；未来触发需补状态机 |
| E | 外部 API 补偿 | 补偿已请求（`compensating` 诚实）+ **终态可回读对账**（收敛到 revoked / revoke_failed） | ✅ 补偿请求已实现；✅ **「已发出」与「已确认」可区分**（REV-2 细化：意图在外呼前落库、确认在外呼后独立落库，两种不确定不再折成一个读数）；⚠️ 终态回读依赖目标系统，主库不轮询收敛 |
| F | 不可逆（邮件/短信/支付/物理） | R5 阻断或 `revokeClass=none`，不展示可撤销入口 | ✅ 已实现（R5 block + none 拒绝 + UI 分支） |

## 4. 已知缺口与后续 / Known gaps & follow-ups

- **G1 run/会话级批量撤销**：✅ **会话级 + run 级均已落地**——`DELETE /ai/tool-effects?conversationId=|runId=`（admin）与 `/ai/my/tool-effects?conversationId=|runId=`（本人，owner 过滤）逐条复用档位门控撤销 + 汇总（service `revokeConversation` / `revokeRun`，共用 `_revokeBatch` 循环）。run 精确粒度：KB-5 run 一次授权执行时把 runId（= run 确认 token）挂到成员的副作用行（`ai_tool_side_effects.run_id`，迁移 `1818000000000`；**链外列**，不入 G-3 哈希链 payload 故加列不破历史链），比会话级更细（一个对话可含多次 run）。
- **G2 外部补偿终态收敛**：`compensating` 长期悬空的展示问题——先做 UI/审计面明确"结果在目标系统"，后续可选轮询/回调。✅ **「悬空多久」与「悬在哪个窗口」已可查**（REV-2 + 细化，见 §5）：`revoke_requested_at` 给年龄（`?stale=true` 按阈值过滤），`revoke_acknowledged_at` 分出「可能根本没到达」与「确实到达了但没有回音」；**真值仍在目标系统**，两列都只回答「多久了 / 有没有到达的凭据」，不据此把状态改写成成功或失败。
- **G3 级联副作用边界**：✅ **已闭合**（[cascade-compensation.spec.md](cascade-compensation.spec.md)）——复合写工具出现（`create_project_with_tasks`）时落地了父子引用最小契约：`ai_tool_side_effects` 加 `compensation_group`（= 该次调用的幂等基键，同组即同一业务动作）+ `parent_effect_id`（根成员），两列均为**链外注解列**（不入 G-3 `_chainPayload` 白名单 → 加列不破历史链）；wire 契约升 `side-effect-revoke` v3。
- **G4 每个非 none 工具的撤销 E2E**：✅ **本地可撤档已固化**（`test/revoke-acceptance.e2e-spec.ts`，真实 create→record→本人撤销→软删+回收站 restore→状态回 executed + 所有权 404，6 例）；外部补偿由 `proxy-bridge.e2e-spec.ts` 覆盖、`none` 拒绝由 revoke-conversation.spec 单测兜底。新写工具验收回归时按 §2 清单在此套件扩展。

## 5. 撤销如实性：已闭合的缺口 / Revoke honesty: closed gaps

> 这些缺口都是「撤销可以在一次业务动作仍有部分存活时报告完成」的实例 —— 契约承诺的诚实，在实现上是否成立。
> 由第三篇对外文章《Revocation Is Not a Button》的读者在数轮反馈中提出。
>
> Every gap here is an instance of "a revoke can report complete while part of one business action is
> still live" — whether the honesty this contract promises actually holds in the implementation. They
> were raised by a reader of the third article in the series, across several rounds of feedback.

### 5.1 少记录：声明与持有不一致 / Under-recording: the declaration disagrees

**规则**：复合写工具重试时若在幂等键上冲突，登记层回放既有组 —— 但**不得**在回放前跳过比对。
比对「本次被拒声明」与「已持有组」的成员集合（按目标身份 `resultType + resultId`，**双向**求差，
因为重试也可能声明**更少**）；不一致即：

1. 把被拒声明连同双向差集**留成证据**（`ai_tool_side_effects.revoke_dispute`，JSON；**链外注解列**，
   不入 `_chainPayload` —— 加 key 会使历史链验签失败，同 `run_id` / `parent_effect_id` 先例）；
   证据写在**根行**一处即够（撤销路径按**组**判定；单成员组的唯一一行本来就是根行）——
   逐行复制只会把同一份证据放大成 O(N²) 文本、并在写入失败时留下互相不一致的副本；
2. **撤销路径拒绝报告完成**：`revoked:false` + 说明「已按**持有**的行补偿，而声明与持有不一致」。
   多成员组由组级汇总判定（**撤子行也拦得住**），单成员组与**幂等跳过路径**各由同一条判据拦
   （跳过路径原本会以「幂等成功」的口径把争议重新报成完成）。
3. 批量撤销无组级结论位（wire 契约也不允许新增顶层键）→ 争议组的逐条结果带 `disputed:true` 标记
   （按**组**判定，不按行——标记只在根行上），使 `revoked:N / failed:0` 不被读成全绿。

**两个读数分轴**：行级 `revoke_status` 仍是逐行事实（持有的行确实被补偿了，故 `revokeStatus='revoked'`），
而「这一次业务动作是否已完全撤销」为假 —— `revoked:false` 与 `revokeStatus:'revoked'` 并存是如实，不是矛盾。

#### 5.1.1 判据只认「声明了却未登记」一侧，且标记有**解除路径**（ARC-6）

**判据与危害模型对齐**：危害只在**一侧**——「**声明了却从未登记**」（`onlyDeclared` 非空）的成员撤销**够不到**；
而 `onlyStored`（持有有、声明无）恰恰是**已被登记、会被补偿**的那一批，一次「重试声明更少」并不让它们变得不安全。
此前任一侧差集非空即判「不一致」⇒ 一个**已完全撤销**的组被读成「未完成」——**假警报**。
现在：**证据两侧照旧都留**（REV-1 的「留证」不变），但**裁决只看 `onlyDeclared` 是否非空**。
裁决在**单源判据**里（`_hasOpenDispute`），四处读点共用，免得「同一状态、两条路两个结论」。
**读不懂的标记按 fail-closed 处理**（标记在、内容解析不出来 ⇒ 仍算未了结）：对读不懂的东西放宽比保守更危险。

**解除路径 = 管理端显式确认**（`POST /ai/tool-effects/:id/acknowledge-dispute`，ADMIN）：解除「未了结」，
**证据原样保留**（另记 `acknowledgedAt` / `acknowledgedBy`）。为什么**不**自动清除：「声明了却从未登记」的成员
按构造**补不上**（重试撞键只会回放既有组，不补登记），所以「后一次比对一致」并不代表问题解决——自动清除等于
把谎话写进状态；而「有人看过了」是人能给出的真信息。**保存失败必须上抛**（人的动作，报告成功却没落库就是谎报，
故不走对失败只 warn 的运维态回写路径）。确认**幂等**（再确认返回原时刻，不覆盖）。
**缺失集合变了 ⇒ 上一份确认不再适用**：确认指的是**这一批**成员，新的不一致写一份**未确认**的新证据（裁决回来）。

The criterion now reads **one side only**: a member that was *declared but never registered* is the harm (the revoke
cannot reach it), whereas *held but not declared* members are registered and will be compensated — calling that
incomplete was a false alarm. Both differences are still recorded; only the verdict narrows. The verdict lives in a
**single-sourced predicate** (`_hasOpenDispute`) so it cannot differ by path, and an unparseable mark stays disputed
(fail-closed). The **clearing path is an explicit admin acknowledgement**, which lifts the "unsettled" verdict while
keeping the evidence and recording who looked and when: an automatic clearing would be a lie, because a
declared-but-never-registered member cannot be registered retroactively. A changed missing set drops the old
acknowledgement, since it referred to a different set.

### 5.2 两个窗口：意图与确认是两个事件 / Two windows: intent and acknowledgment

**规则**：外部补偿**先写意图、再外呼**（`revoke_requested_at` + `revoke_status=compensating`，
确认列清空）—— 进程若在调用中途死掉，该行留下「可能**根本没到达**外部系统」的读数，而不是**一个字段都不写**
（那会让它读起来像从未请求过补偿，「当前未了结」的聚合里凭空少一条）。外呼**返回后**把确认**单独**记为一个
事件（`revoke_acknowledged_at`）；对方拒绝（非 2xx）同样算**到达**。

两个窗口因此可分：`compensating` + 无确认 = 可能未到达；`compensating` + 有确认 = 确实到达、对方没给终态。
判据单源 `revokeWindow()`；年龄判据仍由 `revokeAge()` 回答。**真值仍在目标系统**，本判据只说「有没有到达的凭据」。

### 5.3 过度分裂：检出与**撤销时的闸门** / Over-splitting: detection and the revoke-time gate

组分键吃的是**调用身份**，其中 `conversationId` 会在工具毫不知情的情况下变（会话 id 缺失或查不到时
`_resolveConversation` **新建**会话；载荷多一个 continuation token 同理）⇒ 同一个 effect 落**两组**，
**两组各自内部自洽完整**、唯一冲突永不触发、幂等回放根本不执行、别处毫无异常信号 —— 比「少记录」更难发现。
撤销其中一组时，活下来的那一组**仍指着刚被撤销的 effect**，而它承载的业务动作并不随本次撤销结束。

检出：`GET /ai/tool-effects/splits` 报出「同一 `resultType + resultId` 横跨哪些补偿组」
（库侧 `GROUP BY … HAVING COUNT(DISTINCT compensation_group) > 1`；超过上限如实报 `truncated`）。
**闸门**：撤销路径**自己**再判一次 —— 对本次要撤销的组内每个成员，问「还有哪个**活着的**组也主张它」；
命中则该次撤销**不得报告完成**（`revoked:false` + 说明是哪个组、主张了哪个对象）。这是 `disputed` 的
第二个入口（第一个是 §5.1 的写时冲突）。为什么只能是撤销时：写时每组各自内部都正确，检查在那里**没有主语**。

**组键不动**：把组键改为吃**主体 effect 身份**（参数降为 `args_hash` 证据）会让两次**合法**调用触碰同一
主体行时被并组 —— 那是把**可恢复**的失败（少记录 / 分裂：撤销可以再跑一次）换成**不可恢复**的失败
（撤销够到没人要求够到的 effect，撤销不能倒着跑）。两把键答不同问题：调用键 = 是否同一请求（幂等留在它
上面），effect 键 = 撤销会碰到什么。

Detection reports the overlaps; the **gate** re-decides inside the revoke: for each member about to be undone,
ask which *other live* group still names that same effect. If one does, that revoke must not report complete.
Writing is not the place for this check — at write time every group is internally correct, so the check has no
subject. The group key stays on the call identity: deriving it from the effect would trade a recoverable
failure (run the revoke again) for an unrecoverable one (a revoke reaching effects nobody asked it to reach).

### 5.4 effect 身份：成组成员必须承载「变更」 / Effect identity: a grouped member must carry the change

effect 身份要**同时**答出**目标**与**变更**。目标由 `result_type` + `result_id` 恒有值地承载；变更其实有捕获
（`before_snapshot` / `after_snapshot`），但**可空** —— 只在接了快照捕获器时填。**身份不能是可选的**：
缺了变更，跨组判定只能答「两组碰了同一行」，答不出「是否做了同一变更」。
恒有值的 `args_hash` 顶不上：它是**请求**指纹、同时是组键输入，工具非确定性时做同一变更的两次调用参数
字节不同（那正是组被拆开的成因）—— 恒有值的字段恰在「是否同一件事」上自相矛盾。

**落地取舍（三选一：拒绝登记 / 回填历史 / 显式豁免并如实标注）取第三条。** 拒绝登记会把**可恢复**换成
**不可恢复**：业务行已经写进目标表，此时拒登只会让这次写**没有任何副作用行**（撤销够不到它）—— 与
「不换组键」同一条取舍。历史行**回填变更**不可能如实：变更当时的样子无法从任何落库列重建，如今重查目标
只会把**后来**的状态写成**当时**的变更。故：成组成员缺变更快照时，该行被**如实标注**为
`identity_incomplete`（链外注解列），管理端列表可读出；迁移对历史成组行按**既存列**回填同一标注（只标
「本来就缺变更」的那些，单目标行不标）。REV-6 **不据此改任何撤销结论** —— 它只让身份可依赖。

A grouped member whose change snapshot is missing is **marked** (`identity_incomplete`, a chain-external
annotation column) rather than silently treated as a complete identity. Rejecting the registration was
ruled out: the business rows are already written, so refusing to record would leave this write with no
side-effect row at all — an effect the revoke can never reach, trading a recoverable failure for an
unrecoverable one. Backfilling the *change* is not honestly possible; the migration backfills only the
annotation, from existing columns. This changes no revoke conclusion.

**REV-13 — the flag now says *why*, and the four reasons are not equivalent.** `identity_incomplete`
answers *that* the change half is missing and says nothing about the cause. Two of the four causes are
design choices (`no_captor`: nothing wired; `no_entity_and_empty_fallback`: an external write whose
fallback carried nothing) and two are faults (`row_missing`: the entity resolves but the row is gone;
`failed`: the capture threw). Collapsed into one bit, "by design" and "something broke" read identically
while calling for opposite responses — so the reason is recorded alongside the flag.
**Two names that used to be listed do not belong here**: `not_declared` is a *before*-path lookup
(`BEFORE_CAPTURE_TOOLS`) with no after-side branch, and `fell_back` is a mechanism rather than a cause —
falling back to a fallback that *returns content* produces a valid snapshot and must not be flagged at
all. **No backfill**: the cause depends on the runtime conditions at capture time and cannot be rebuilt
from any stored column, so historical flagged rows keep `null` and read as "flagged, reason unknown";
writing a default there would turn "not knowable" into "known".

**REV-13 —— 标记现在说得清「为什么」，而四种成因并不等价。** `identity_incomplete` 只说「变更那半缺了」，
不说成因。四种成因里两种是设计选择（`no_captor`：未装配；`no_entity_and_empty_fallback`：外部写且回退
无内容），两种是故障（`row_missing`：实体解析得到而行不在；`failed`：抓取抛错）。压成一个 bit 后，
「设计如此」与「出问题了」读数完全相同，而两者处置相反 —— 故成因与标记并列记录。
**两个曾被列进来的名字不属此处**：`not_declared` 是 **before** 路径（`BEFORE_CAPTURE_TOOLS`）的查表，
after 侧没有这个分支；`fell_back` 是**机制不是成因** —— 回退到 fallback 且**拿得到内容**时快照有效、
本就不该置标。**不回填**：成因取决于捕获当时的运行条件、无法从任何落库列重建，故历史置标行保持
`null`、读作「标了但原因不可考」；在那里写默认值等于把「不可考」变成「已知」。

### 5.2b 滞留态点名责任人 / A stuck compensation names whose work it is

**REV-11（只做「指派与可见」的那半，不动契约）。** `revokeStale` 已答「有没有卡住」，两个窗口已答
「怎么卡住的」（可能没到达 / 到达了没回音），但**都没说是谁的活** —— 而「有的看」与「必须有人看」
是两件事：一个没人被迫去看的状态，慢慢会变回同一个问题。

补的是**责任人**：管理端列表项暴露 `ownerUserId` —— 那次写所代表的那个使用者。它是行上**既有的一列**，
此前只是没被读出来，故**没有新字段、没有迁移、没有契约变更**。本面的**指派对象就是管理端角色本身**
（这张列表只有管理员读得到），因此**不另造一个指派字段**：一个「指派给谁」的列若只可能填同一个值，
那不是记录一个事实，而是把一条规则写进了数据。

**不再造一个同义的「需认领」布尔**：那与 `revokeStale` 是同一事实的两个名字，本仓明令禁止。

English: the stale reading already said whether anything is stuck and how it is stuck; it did not say
whose work it is, and having somewhere to look is not the same as someone having to look. The
accountable party is an existing column, surfaced rather than inferred, so this needed no new field,
no migration and no contract change. The assignee for this surface is the admin role itself — only
admins can read the list — so no assignee column is invented: a column that could only ever hold one
value records a rule, not a fact. And no second boolean is added for "needs claiming", because that
would be one fact under two names.

**未做**：持久的**人工指派**（记下「谁认领了」并留痕）与随后的「认领动作」。要它成为记录事实，需要
一条列**或**一条告警行，而告警行走既有管线**必须动契约**（`rule` / `subject.kind` 是冻结枚举）。
**这一步留待裁决，不在本次发明。**

**补（2026-09-27，裁决后落地 `1831000000000`）**：取**加列**路线（不动契约）。`ai_tool_side_effects`
增两列链外注解 `revoke_claimed_by` / `revoke_claimed_at`，并新增 `POST /ai/tool-effects/:id/claim`
（admin）。三条口径：
1. **「需认领」是派生的**（`stale AND claimed_by IS NULL`），**不落库** —— 同一事实只住一处，
   与两列并列存一份会让 flag 与列互相矛盾而读者无从判断。
2. **认领只陈述「谁在看」**：**不**改写 `revoke_status`、**不**碰目标、**不**声称补偿已完成。
   真值仍在目标系统。
3. **认领是条件更新**（同 `ConfirmationStore.resolve` / ARC-3 的派发认领）：只在行**仍然是**调用者以为的
   那样（`compensating` + 已过阈值 + 无人认领）时成立；`affected === 0` 即**回读并分报**
   `not_stale` / `already_claimed` / `not_found` —— 对运维这是三回事，不压成一个 `false`。
   ⇒ 第二个人认领同一行被拒，且报出的是**先到者**，不是本次调用者。
4. **历史行不回填**：NULL 在语义上就是「确实没人认领过」——与 1830（成因**不可考**）取舍同向、
   理由不同：这里 NULL 本身就是正确答案。

**Added (2026-09-27, landed after the ruling, migration `1831000000000`)**: the column route, which
needs no contract change. Two chain-external columns record who took a stuck compensation on and when,
and `POST /ai/tool-effects/:id/claim` is the action. "Needs claiming" stays derived rather than stored,
because two copies of one fact can disagree while one cannot. A claim states who is looking — never
what happened out there — so it leaves the revoke status and the target untouched, and the truth stays
with the target system. The claim is a conditional update: it holds only while the row is still what
the caller believed, and `affected === 0` re-reads and reports which refusal it was, since "already
claimed" and "not stale" mean different things to whoever works the list.

### 5.6 中间写：撤销前问一句「还是不是我写的那条」 / Mid-write: ask "is it still the record I wrote"

撤销路径原先只读「**是不是软删了**」（`revoke_status` 与目标 `deletedAt`），`after_snapshot` **从不参与判定**
—— 它只被写入（`record` / `recordGroup`）、被展示（列表 / 追踪）、被拿去做人读摘要。⇒ AI 写入之后、撤销之前
若**有人或别的系统改过该目标行**，撤销**照样软删并报成功**：那次改动被一并抹掉，且没有任何提示。

现在在本地软删**之前**重读目标，用**同一个捕获器**（与写入时同一套归一化，否则形状不可比）拿当前内容，
与 `after_snapshot` 比对；不同则**点名变化的字段**，写进那条通路的可见面（单条结果的 `message`；组内成员
逐条带 `message`，并**并进组级摘要**——否则摘要会把逐成员消息遮住）。**两条路径同一处比对**，免得又落进
本仓反复修的那类缺陷（同一状态、两条路两个结论）。

**比对只认内容**：剔除 `createdAt` / `updatedAt` 这两个由 ORM 维护的记账列。留着它们，**任何一次触碰**
都会被读成「目标被改过」，而**用噪音报出来的东西没人会看**——那等于把这次检查关掉。如实写出的边界：某个业务列
若也会为无关原因自行变动（计数器之类），它仍会被读成漂移，那属于**误报**而非漏报，且会点名是哪个字段。

**边界**：只做「**可检出、不静默**」——**不**拒绝、**不**改判定、**不**写争议列。走既有 `message` 而非新增
结构化键，理由不是「契约不许加」，而是**两条路的开放度不同**：单条 `revokeResult` 是
`additionalProperties: true`（加键不破契约），而**批量逐条** `item` 与 `revokeBatch` 是 `false`（加键要升
版本）。漂移两条路都要答，只在单条加键就成了「同一状态、两条路两个形状」——正是本仓反复修的那类缺陷。
**判不了就如实不报**（无捕获器 / 该行本就无 `after_snapshot` / 当前行读不到）：不假装未漂移，也不假装漂移。
**未做**：保留他人改动、只撤 AI 那部分（需字段级回滚，另一个量级）。

The revoke path judged only *whether the target had been soft-deleted*; `after_snapshot` never entered the
decision, so a change made between the AI's write and the revoke was erased with the delete and reported
as a clean success. It now re-reads the target **through the same captor** (same normalisation, or the two
sides are not comparable) before the local soft delete, compares against `after_snapshot`, and names the
fields that moved on the readable surface of that path — the single result's `message`, and for grouped
members their per-member `message` **and** the group summary, which would otherwise hide them. Both paths
share one comparison, so the verdict cannot differ by route.

Only ORM bookkeeping timestamps (`createdAt` / `updatedAt`) are excluded: keeping them would make *any*
touch read as drift, and a check that shouts on everything is a check nobody reads — which is the same as
turning it off. Stated limit: a business column that moves for unrelated reasons still reads as drift; that
is a false positive, not a miss, and it names the column.

Boundary: detectable, not silent — no refusal, no verdict change, no dispute mark, no wire change (the
existing `message` carries it). **Undeterminable cases report nothing** rather than guessing. Not done:
preserving the other party's edit and revoking only the AI's part (field-level rollback, a different order
of work).

### 5.7 已恢复的行再撤销：幂等判据与读侧同源 / A restored row: the idempotency criterion matches the read side

幂等判据此前只看 `revoke_status === 'revoked'`，而读侧 `isRestored` 要求「`revoked` **且** 目标仍未软删」——
**同一条状态、两条路两个结论**：一条撤销后从回收站恢复的行（目标又活了），撤销侧仍报 `already_revoked`
（即 `revoked: true`），而列表侧早已按 `targetSoftDeleted` 把它读成 `executed`。于是用户看到「已撤销」，
而那条业务动作**活着**。而回收站恢复**只清 `deletedAt`、不动 `revoke_status`**（§3 / RG-3），故这个组合是
**真实可达**的，不是假想。

现取**同一判据**：`revoked` **且目标仍在软删态**才算完成；目标已复活 ⇒ 不算完成 ⇒ 走正常撤销路径
（读侧本来就是这么建模的：恢复 ⇒ 这条又活了 ⇒ 可再撤）。**目标读不到**（无撤销器 / 行不存在）⇒
**判不了**，按完成处理——保守方向是「不因读不到就去重复补偿」。

**只在有本地软删语义时**才这么判。`describeTarget` 对**外部**副作用返回的是**占位** `{deletedAt: null}`
（「撤销语义在外部」，不是「目标活着」）；照它判会把外部行读成未完成而**重复外呼补偿**——那正是本仓反复
修的那类「同一状态、两条路两个结论」，只是这次会以真金白银的形式出现。故以 `_classOf === 'local_compensate'`
且撤销器认这个 resultType 为门。

The idempotency criterion read only `revoke_status === 'revoked'` while the read side's `isRestored` requires
the target to *still* be soft-deleted — one state, two verdicts. A row that was revoked and then restored from
the recycle bin has a live target again, yet the revoke side still called it done. The two now share one
criterion: revoked **and** the target still soft-deleted. An unreadable target is treated as done — the
conservative direction is not to compensate again merely because the state could not be read. The check is
gated on local soft-delete semantics: `describeTarget` returns a *placeholder* `{deletedAt: null}` for external
effects, and reading that as "alive" would re-dispatch a real external compensation.

### 5.8 外部补偿派发：先认领再外呼 / Dispatch a compensation only after claiming it

派发此前是**裸 read-modify-write**：无条件写「意图」（`compensating`），再外呼。两次并发撤销会**各自读到
`revoke_status = null`**、各自写意图、**各派发一次**。退款 / 取消订单这类端点若非幂等，那是**真双发**；而且
先成功后失败的那一次会把 `revoke_failed` **覆盖**掉先前的成功读数。

现把「写意图」这一步变成**条件更新（认领）**：只有仍处「未派发」（NULL）或「上次失败、可重试」
（`revoke_failed`）的行才放行派发，命中 0 行 ⇒ **不派发**，如实回报（`skipped` + `reason: 'compensating'`）。
认领落地后，这一轮派发里本行**只有一个写者**，故上面那条覆盖风险随之一并消失——**不需要**再给回写加条件。

条件更新是唯一仲裁点，与 `ConfirmationStore.resolve` / `R4ApprovalService._claimExecution` 同先例。
**谓词必须写成 `revoke_status IS NULL OR revoke_status = 'revoke_failed'`**：SQL 里 `x IN (NULL, …)` 对 NULL
恒不成立，写成 `In([null, 'revoke_failed'])` 会让**首次派发**永远认领不到（本仓用 `Raw` 显式写这条谓词）。

**边界**：只做「不重复派发」。**不**做自动重试（`revoke_failed` 可重试仍走同一入口；`compensating` 的死活
由 REV-2 的年龄/窗口读数交给人判），也**不**因此把任何状态改写成成功或失败。

**fail-closed**：认领判据取 `!claim?.affected` 而**不是** `=== 0` —— `affected` 缺失是「**没读到**」，
不是「读到了许可」。拿不到可判定的结果一律当认领失败、不派发（口径同 `ConfirmationStore.resolve`）。
宁可少派发一次（可重试），也不多执行一次**不可逆**的外部操作。

Dispatch used to be a bare read-modify-write: write the intent unconditionally, then call out. Two concurrent
revokes each read `revoke_status = null`, each wrote the intent, and each dispatched — a real double refund
where the endpoint is not idempotent, with a later `revoke_failed` overwriting an earlier success. The intent
write is now a conditional claim: only a row that is still undispatched (`NULL`) or retryable (`revoke_failed`)
may dispatch; zero rows hit means no dispatch and an honest report. The claim leaves one writer for the row in
that round, which is why the overwrite risk disappears without adding a condition to the outcome write. The
predicate must test `IS NULL` explicitly — `x IN (NULL, …)` is never true in SQL.

### 5.5 落点与验收 / Landing points

| 缺口 | 实现落点 | 证据（**对旧实现为红**） |
|---|---|---|
| 5.1 少记录 | `recordGroup` 冲突分支 + `_markDisputeIfDeclarationDiffers` / `_groupResult` / `_withDisputeNote` / 迁移 `1828000000000` | `revoke-dispute.spec.ts`（旧实现：不写标记、汇总 `revoked:true`） |
| 5.1 少记录（**读侧**） | `MyAiActionCenterView.vue` `onRevokeConversation`：`results[].disputed` → 告警 `aiCenterConvRevokeDisputed`（逐条计数照旧带出）而非无保留成功 | `MyAiActionCenterView.spec.ts`（旧实现：`disputed` 组仍念 `aiCenterConvRevokeDone` 报成功） |
| 5.2 两个窗口 | `_doRevokeSingle` 外部分支（意图→外呼→确认）+ `_patchRevoke` + `revokeWindow()` | `revoke-intent-ack.spec.ts`（旧实现：外呼时零写入、确认列从不写） |
| 5.3 检出 | `findSplitGroups()` + `GET /ai/tool-effects/splits` | `revoke-split-detection.spec.ts`（真 sqlite；旧实现无此能力） |
| 5.3 闸门 | `_crossGroupClaims` + `_concludeSingle` / `_compensateGroup` / `_revokeBatch` / `_disputeNotes` | `revoke-split-gate.spec.ts`（旧实现：汇总恒 `revoked:true`，从不问别的组） |
| 5.4 身份 | `recordGroup` 标注 + `list()` 读出 + 迁移 `1829000000000` | `revoke-identity.spec.ts`（真 sqlite；旧实现连该列都不存在） |
| 5.6 中间写 | `_targetDrift` / `_contentOnly` / `_withDriftNote`（`_doRevokeSingle` 与 `_compensateGroup` 共用）+ `_groupResult` 的漂移车道 | `revoke-content-drift.spec.ts`（真 sqlite + 真捕获器；旧实现从不比对 `after_snapshot`） |
| 5.7 已恢复行 | `_skipReason`（改读目标；三处调用点随之 `await`） | `revoke-restored-row.spec.ts`（真 sqlite；旧实现走跳过 → 报完成而目标仍活） |
| 5.8 派发认领 | `_doRevokeSingle` 外部分支的**条件更新**（`Raw` 写 `IS NULL OR revoke_failed`；判据 `!claim?.affected`，fail-closed） | `revoke-dispatch-claim.spec.ts`（真 sqlite；旧实现并发两次会派发两次；fail-closed 对 `=== 0` 变体为红） |
| 5.9 compensating 计成什么 | `_doRevokeSingle` 外部返回值 + `_compensateGroup` / `_revokeBatch` 计数 | `ai-tool-effects.service.spec.ts` · `revoke-conversation.spec.ts` · `proxy-bridge.e2e-spec.ts`（旧实现：把 `compensating` 算进 `revoked`） |
| 5.4 REV-13 成因 | `captureAfter` 返回 `{json, reason}` + `recordGroup` 落 `identity_incomplete_reason` + 迁移 `1830000000000` | `capture-availability.spec.ts`（真 sqlite；旧实现连该列都不存在） |
| 5.2 REV-11 责任人 | 管理端列表项暴露 `ownerUserId`（既有列） | `revoke-claim.spec.ts`（真 sqlite；旧实现该字段不存在） |
| 5.13 REV-14 承诺 vs 实况 | `_targetDrift`（三态）· `_comparabilityEvidence` / `_recordComparability` / `_parseComparability` · `_compensateGroup` / `_doRevokeSingle` · `list()` · 迁移 `1834000000000` | `revoke-comparability.spec.ts`（真 sqlite + 真捕获器；旧实现该列与读数都不存在） |

十二处均不改 wire 契约：新列是**链外注解列**（`_chainPayload` 白名单不加 key），`revokeResult` 本就是
`additionalProperties: true` 而结论只走 `revoked` + `message`（不新增键），`item` / `traceItem` 的形状未动，
`identity_incomplete` 只出现在管理端列表（不在 `item` / `traceItem` 的同名形状里），§5.13 的
`revokeComparability` 同此；§5.6 的漂移事实也走 `message`，未新增键。

### 5.9 `compensating` 被计成什么：四条撤销路径同向 / What `compensating` counts as, on all four paths

ARC-3（派发前先认领）见 §5.8。**剩下两条与它同源**，共同点是**账上的读数比事实更确定**——（ARC-2 / ARC-7）。`compensating` 意为「已请求外部补偿、结果未知」，而：

| 缺口 | 形状 |
|---|---|
| **ARC-2** | 单条外部分支用 `revoked: r.ok`，而组级 `_groupResult` 守卫 `!compensating`：**同一条 `compensating`、同一状态，单条说「已撤销」而组级说「未完成」** |
| **ARC-7** | 批量与级联把 `compensating` 计进 `revoked`（`revoked++` 只看 `it.revoked`），而管理台 toast 念的正是这三个数（`aiCenterConvRevokeDone`）——一次**已请求但未完成**的补偿被显示成「已撤销 N 项」。组级更自相矛盾：`cascade.revoked` 报 2 而 `result.revoked` 报 false |

**修法**：**四条路径同向** —— 新派发不再报 `revoked`，且给出与「本就在 `compensating` 的行」**完全相同**的读数
（`skipped` + `reason: 'compensating'`）；逐条结果把这个读数带进汇总，故批量的 `revoked` 计数与级联的
`cascade.revoked` 都不再含待目标系统的成员。对方**拒绝**（非 2xx）仍是 `revoke_failed`、**不进 `skipped`**
——「失败」与「未完成」在汇总里必须分得开。

**落点与验收**

| 缺口 | 实现落点 | 证据（**对旧实现为红**） |
|---|---|---|
| ARC-2 单条 | `_doRevokeSingle` 外部分支返回值 | `ai-tool-effects.service.spec.ts`（旧实现：`res.revoked === true`）· `revoke-conversation.spec.ts`（旧实现：`r.revoked === 1`）· `proxy-bridge.e2e-spec.ts` |
| ARC-7 级联计数 | `_compensateGroup` 外部队列携带 `skipped` / `reason` | `ai-tool-effects.service.spec.ts`（旧实现：`cascade.revoked === 2` 而组级 `revoked === false`） |
| ARC-7 批量计数 | `_revokeBatch` 非组分支 `else if (r.skipped)` | `revoke-conversation.spec.ts`（旧实现：`r.revoked === 1`、`r.skipped === 0`） |

**不改 wire 契约**：`skipped` / `reason` / `revokeStatus` / `external` 都是 `item` **既有**的字段
（`compensating` 早经 `_skipReason` 的跳过分支返回这一组读数），本次只是让**新派发**与**跳过**同形；
`revokeResult` 的结论仍只走 `revoked` + `message`，未新增键。**变的是这三个数的取值口径**，不是形状。

> **边界（刻意不做的）**：`compensating` 在汇总里落 `skipped` 而**不**新增一个 `pending` 桶 ——
> `RevokeBatchResult` 的顶层键是契约的一部分，加桶要动 wire。**代价**：「跳过」这个词本身不区分
> 「没动」与「已请求、在等」，要区分只能读 `reason`。这是**已知的不精确**，不是遗漏 —— 真正的出口是 §4 G2 的终态收敛。

### 5.10 授权窗口与 agent 身份：两件「记在别处」的事落回它所属的记录 / REV-7

**两件事实都存在，却都读不回它所属的那条记录**，故事后要答「哪个 agent、替哪个用户、在哪个资源上、
依据哪版策略、**是否仍在窗口内**」必须 join 两个结构再近似配对。

**① 窗口（`ai_confirmation_requests.expires_at`）**：此前窗口是**读时**算的 —— `createdAt + 当前的离线
TTL`，而 `confirmation_offline_ttl_seconds` 是**可变的配置**。⇒ **改配置会把账上每一行的窗口追溯性地挪走**，
「当时是否仍在窗口内」没有一个站得住的答案。现在**建行时落定**（用当时的离线 TTL），窗口才成为那次授权的
**事实**，而不是今天配置的函数。**记的是离线窗口**（决定该行能否被裁决的那个），不是对话内那个 60s 窗口。
引入本列之前的行留 `null` ⇒ 读取侧**省略**该字段（配置可能已变，重算等于断言一件我们不知道的事）。
**回归证据**：用例刻意用一个与「createdAt + 当前 TTL」**不相等**的窗口值断言，故对旧实现为红。

**② agent 身份（`ai_tool_side_effects.agent_id`）**：审计行本来就有（`agent_id` / `caller_agent_id` /
`delegation_context`），但住在另一个结构里、**两者无直接外键**，配对只能靠 conversation / run / tool 近似。
现在由 `actorContext`（**与审计行同一来源**）在边界处读一次、随 ctx 传给登记层，落在副作用行上 ⇒
**该行自己**就答得出「谁在替该用户执行」。`null` = 当时没有 agent 参与，或行早于本列（语义为未知，不回填）。

**不新增采集语义**：两条都只是把**已有的事实**记到它所属的记录上；**不改**任何裁决、不新增任何门控。
两列均为**链外注解列**，既有链验签不受影响。

**⚠ 本项仍未完全达成**（如实记）：判据是「给定**一条副作用**，其窗口与 agent 均可从记录单独回答」。
**agent ✅**（就在副作用行上）；**窗口 △** —— 它记在**确认行**上，而副作用行与确认行之间**仍无直接引用**
（run 成员的 `runId` = run 确认 token 可作桥梁；单条确认则只有 conversation）。要单点闭环，需从副作用行
**指回它依据的那次授权**（第三列）。
**已裁决（2026-09-28）：不在此单独加列。** 那条引用与「**执行身份**」（一次执行在落定之前就有稳定标识）
是同一件事的两种说法，而该标识当前正被当作一个整体来建 ⇒ **在此先加一列，会在它落地时被重做**。
**本项按「部分达成」记**，余项归入那项工作。

**English**: two facts that existed but could not be read back from the record they belong to. The window
was derived on read from a mutable setting, so changing the setting retroactively moved the window of
every row on the books; it is now fixed when the row is created, and the offline window is the one
recorded because that is the one a later reader means. The agent identity already lived on the audit
row with no direct key, so the pairing was approximate; it now sits on the side effect, taken from the
same `actorContext` the audit row uses. Nothing new is collected — existing facts are recorded where
they belong — and neither column changes any verdict. Still short of the criterion: the agent is
answerable from the side effect itself, but the window lives on the confirmation row and the two are
not directly linked, so closing that needs the side effect to point back at its authorization.
**Ruled (2026-09-28): no column is added here.** That reference and the *execution identity* — a stable
marker fixed before an execution lands — are two descriptions of one thing, and that marker is being
built as a whole, so a column added now would be redone when it lands. The item stays recorded as
**partially met**, with the remainder belonging to that work.

### 5.11 单目标行为什么不进跨组闸门 / REV-8：**不纳入，且这是设计而非缺口**

`_crossGroupClaims` 问的是「还有哪个**别的活着的组**也主张这条 effect」，它的查询用
`compensationGroup: Not(groupId)` —— 而 SQL 里 `col <> x` 在列为 NULL 时求值为 **NULL（非真）**，
`compensation_group IS NULL` 的**单目标行根本不会被返回**；即便返回，循环里 `if (!r.compensationGroup) continue`
也会跳过。⇒ **单目标行对该闸门完全不可见**（两层排除，都不是「碰巧」）。

**裁决（2026-09-28）：不纳入闸门（候选 b），把理由写进口径。** 主论据是**语义的**，与「窗口是否可达」无关：

> **单目标行只声明了「一条写」，没有声明「一个动作」。** 而闸门要回答的是「**这次业务动作**是否已完全撤销」——
> 那是**围绕一个动作**的问题。让一条只声明了单次写的行去背这个结论，是把「写」当成了「动作」：它既答不出
> 「该动作还有没有别的成员」，也不该替一个它从未声明过的动作签字。故单目标撤销**只**回答它自己那条写。

**佐证（可达性，非主论据）**：要让这个盲区咬人，需一条单目标行与一条组内行共享 `(resultType, resultId)`。
以今天的工具集这也不容易：
1. **外部写永远不会进组** —— `declared = result.success && !isProxyWrite ? declaredEffects(result.data) : null`
   ⇒ `proxy_call` 不可能成为组成员；而那条最容易撞的通道（`proxyResultId` 由 `(userId, toolName, args)` 派生、
   确定性强、同参必同 id）**是关着的**；
2. **本地组成员都是刚创建的行**（id 由库生成、为该次写独有），**本地写工具都是 create 类**。

**⚠ 但我没有把它写成「不可达证明」，因为它不是**：佐证全部压在一条**工具契约属性**上 ——
**「工具只声明它自己创建的行」**，而 `declaredEffects` 读的是 `data.effects`，**并不检查**这一点。
一旦有工具声明了一条**已存在**的行，佐证失效、盲区变活。**这正是 RISK-B 跟踪的同一个假设**
（「账上的行 = 业务动作的成员」）。⇒ **主论据（语义）不依赖它，佐证依赖它** —— 两者分开记，别让前者借后者的力。

**为什么不「顺手纳入」（候选 a）**：闸门的**词汇是按键组织的** —— `CrossGroupClaim` 的形状是
`{ resultType, resultId, groups: string[] }`，而单目标行**没有组名可填**。要纳入就得先给出「非组持有者」的表示
（新的声明形状 + 措辞 + 断言），**不是一个查询条件的事**。若将来真需要，那是一次**新增表示**的改动，不是这次。

**English**: the gate asks which *other live group* also claims an effect, and its query never returns
a NULL-group row — SQL never matches NULL against `<>`. The ruling is **not** to widen the gate, and the
reason is semantic rather than about reachability: a single-target row declares **one write**, not **one
action**, and the gate answers a question about an action. Corroborating the ruling, sharing a
`(resultType, resultId)` is also hard today — proxy writes never join a group, and local group members
are rows the tool itself just created. That corroboration is **deliberately not presented as a proof of
unreachability**: it rests on a tool-contract property ("a tool declares only rows it created") that
`declaredEffects` does not check, which is the same assumption RISK-B tracks. The semantic reason does
not depend on it, so the two are recorded apart. Widening the gate was rejected as more than a query —
the claim vocabulary is keyed by group, so a non-group holder has no name to fill.

### 5.12 声明与实写：把「账上的行 = 业务动作的成员」从**假设**降为**可对差** / REV-10

本契约其余各条都建在一条**假定**上：**账上记的行，就是这次动作写下的行的全部**。此前**没有任何地方观察过**真正
落进表里的是什么（全库零 `EntitySubscriberInterface`），故「工具声明 1 行、实际写 10 行」只能在**事后**——
撤销时、或冲突回放时——才浮现，而那些没被声明的行**按构造就撤不到**。

**裁决（2026-09-28）**：机制取**数据层传感器**（TypeORM 订阅器 + 采集作用域），露出面取**副作用行的链外注解列**
（`undeclared_writes`，管理端列表读出）。**不新增采集语义**：它记的是**已经发生过、只是没人看**的那件事。

**它怎么工作**：`withWriteCapture(fn)` 开一个作用域；订阅器把作用域内**可撤业务行**（带软删列的实体——那也是
`resolveLocalEntity` 能解析到的唯一一类）的 insert 记进去；登记层拿它与**自己要记的目标**对差，多出来的就是
「账上没有的写」，落在**账本有**的那一行上。比配走**归一名字**（小写去下划线），因为订阅器给的是实体类名
（`CrmTask`）而登记层用的是 resultType（`crm_task`）——同一命名空间的不同写法，且**只在一处**归一，免得漂移。

**三个刻意的边界**（写明，不暗示）：
1. **这是发现，不是裁决**：不重写声明、不触发补偿、**不动任何撤销结论**。
2. **传感器看不见什么**（不是「不会发生」）：只采 **insert**（`UpdateEvent` 没有稳定的单一 id 可作键，只按实体
   匹配会把每次更新都报成没记过）；软删也不采（本版 TypeORM 提供的是 `afterSoftRemove`，而撤销器按 id 软删，
   不触发它）；**裸 SQL** 写完全不触发订阅器。
3. **作用域外完全惰性**：订阅器全局注册（否则看不见），但无作用域时只付一次 `getScope()`，不做任何记账。

**English**: every other clause here rests on one assumption — that the rows on the ledger are all the rows the
action wrote. Nothing had ever observed what actually landed (no `EntitySubscriberInterface` anywhere), so "declares
one row, writes ten" could only surface after the fact, and the undeclared rows cannot be revoked by construction.
The ruling takes the **data-layer sensor** (a TypeORM subscriber plus a capture scope) and exposes it as a
chain-external column on the side-effect row, read out by the admin list. Nothing new is collected — this records
something that already happened and had no reader. Three boundaries are stated rather than implied: it is a finding
and moves no verdict; it fires on **inserts of revocable business rows only** (an update event carries no stable
single id, soft-deletes are not raised by the revoker's by-id call, and raw SQL raises nothing at all); and it is
inert outside a scope, since a global subscriber that did bookkeeping unconditionally would tax every write in the
process for a question almost none of them ask.

### 5.13 承诺比对 vs 真的比到了 / REV-14: declared comparable, found not comparable

**A revoke can report complete while part of the check never ran.** REV-9 re-reads the target before the
local soft delete and compares it against `after_snapshot`, but **it reports nothing it cannot determine**
— the target row is gone, the read threw — because guessing would be worse than silence. That silence has
a cost, and this clause pays it off: the member *was* declared comparable, the revoke *did* read the
target, and the verdict still reads `complete`, so nothing anywhere said that part of the check never
happened.

**Shape: a per-reason listing plus a snapshot of the pre-revoke set — not a second row type.** Before the
revoke the path already knows which members it *intends* to compare: the ones the comparison is even
defined for (`after_snapshot` present, captor wired). Running the revoke then decides which of them it
*actually* reached. The difference is written to `revoke_comparability` (a **chain-external annotation
column**) as `{ promised: [{ resultType, resultId }], uncomparable: [{ resultType, resultId, reason }] }`
on the **group's root row** — one copy, because the group is what a revoke concludes about, so the blind
spots of that conclusion belong on one row. `promised` is kept beside the difference rather than only the
difference: a bare `uncomparable` cannot say how large the promise was, so a reader could not tell a small
oversight from a batch that went wholly unchecked.

**A finding, not a verdict.** No refusal, no verdict change, no compensation, no wire change — the same
boundary REV-9 states. The `reason` values are REV-13's capture causes minus `no_captor`, which cannot
occur here: an unwired captor promises nothing, so there is no promise to break.

**The reading tracks the latest comparison pass, and a pass with no difference clears it.** A stale
difference must not outlive the pass that produced it — the rule ARC-6 applies to a changed missing set.
**No backfill**: rows revoked before this column existed did not record the difference and it cannot be
reconstructed, so they read `null`, which means "the latest pass had no such difference, or the row was
never revoked" — never "we looked and found nothing".

**Boundaries stated rather than implied.** Only a member that reaches the comparison can be *promised*, so
an external member is never listed (REV-9 never compares one) and a member skipped as already-revoked is
not listed either: the revoke never intended to check those, and claiming otherwise would overstate the
promise. Conversely, a member that *was* compared counts as reached even when it **drifted** — drift is
REV-9's own reading, not a broken promise, and folding the two together would report the check as missing
when it in fact ran.

**落点与验收**

| 缺口 | 实现落点 | 证据（**对旧实现为红**） |
|---|---|---|
| REV-14 承诺 vs 实况 | `_targetDrift`（改三态返回）· `_comparabilityEvidence` / `_recordComparability` / `_parseComparability` · `_compensateGroup` / `_doRevokeSingle`（补偿落地后才落读数）· `list()` · 迁移 `1834000000000` | `revoke-comparability.spec.ts`（真 sqlite + 真捕获器；旧实现连该列都不存在，且 `list()` 里没有这条读数） |

**不改 wire 契约**：新列是**链外注解列**（`_chainPayload` 白名单不加 key）；`list()` 多一个字段属管理端
列表形状，本就不是冻结的契约面（同 REV-11 的 `ownerUserId`、REV-13 的 `identityIncompleteReason`）。
被拒名单（`_skipReason` 判定为已撤销/补偿中的成员）**不写这条读数**，因为撤销本就没打算比对它们。

---

**REV-14 —— 承诺了可比、结果不可比，此后有地方安放。**

撤销可以在**一部分检查根本没跑过**的情况下读作完成。REV-9 在本地软删之前重读目标、与 `after_snapshot`
比对，但它**判不了就不报**（目标行没了、读取抛错）—— 因为猜测比沉默更糟。这份沉默是有代价的，本条正是
偿付它：那个成员**确实**被声明为可比、撤销**确实**读了目标，而判定照读 `complete`，于是没有任何地方说出
「这部分检查根本没做」。

**形状：按原因列 + 撤销前集合快照，不是第二种行类型。** 撤销之前，这条路径已经知道它**打算**比哪些成员
—— 即比对本身能定义的那些（`after_snapshot` 在、捕获器已装配）；撤销跑起来之后才知道其中哪些**真的比到了**。
两者的差写进 `revoke_comparability`（**链外注解列**），形如
`{ promised: [{ resultType, resultId }], uncomparable: [{ resultType, resultId, reason }] }`，落在**组根行**上
—— 只此一份，因为组才是撤销下结论的单位，故该结论的盲区也归一行。`promised` 与差集并列保留、而不是只留
差集：一个孤零零的 `uncomparable` 说不出「原本该比多少」，读者便无法分辨一次小疏漏与整批没查。

**这是发现，不是裁决。** 不拒绝、不改判定、不触发补偿、不动 wire 契约 —— 与 REV-9 声明的边界同一条。
`reason` 取值就是 REV-13 的四种捕获成因去掉 `no_captor`（此处不可能出现：捕获器没装配 ⇒ 本就什么都没承诺，
也就没有承诺可被打破）。

**读数跟随最近一次比对，且没有差集的那一次会清空它。** 陈旧差集不得活得比产生它的那次比对更久 —— 与
ARC-6 对「缺失集合已变」的处理同一条规则。**不回填**：引入本列之前撤销的行没有记下这个差集、也无法重建，
故读作 `null`，含义是「最近一次比对没有这个差集，或该行从未被撤销」，**从不是**「查了、没有」。

**边界写明，不暗示。** 只有**真的走到比对**的成员才谈得上被**承诺**：外部成员从不入列（REV-9 根本不比它），
被判为「已撤销」而跳过的成员也不入列 —— 撤销本就没打算查它们，说成查了只会把承诺说得比实际更大。反过来，
**比过了**的成员即使发生了**漂移**也算「比到了」—— 漂移是 REV-9 自己的读数，不是承诺被打破，把两者折在一起
就会在检查明明跑过时报「没跑」。

## 6. 滞留占位的处置与对账（AW-16 / AW-17）/ A stuck hold's disposition and its reconciliation

**Reconciliation needs a receipt.** The verb names the act of asking, but the account is settled only when the answer is based on the target's own acceptance record (`basis=receipt`). Against a target that serves current state only, the reading is a sample — which is why the read surface's field is `lastLookup` and not a history, and why every copied reading carries its basis. The verb is not renamed per target; the distinction lives in the data, because the data is what a reader acts on (F-136).

**A `not_executed` releases only when the reading licenses a retry (R-9).** A **receipt**
(`basis=receipt`) answers the release question itself — the target's own acceptance record says this
action key was never accepted — so it releases the hold on **any** effect. A **current-state** reading
(`basis=current_state`) says only "not there now"; a record can be reversed or deleted later, so it
cannot show that a non-idempotent effect never ran. A reading whose basis was not declared is not
stronger: silence is not a receipt. Those weak readings release only when the tool declares a
`dedup` guarantee that is **about this target** and **still inside its retention window** — the
target honours the `Idempotency-Key` the outbound write carries, so a repeat of the same logical call
would be dropped. Since F-146/F-148 the declaration must say `{ target, windowSeconds }`; a bare
`yes`, an unknown window, an expired one, and a guarantee about another target all read as
`unknown`, never as a soft yes. `dedup: no`, `dedup: unknown` and an absent declaration read as
"no guarantee" too, because silence cannot license a retry; `dedup` describes the **target dropping
a repeated key**, not the effect being idempotent, and no declaration says the latter, so it is
never inferred. When a weak reading cannot release, the hold stays `claimed` (its key stays occupied and the
same call is not retried) and the decision is still recorded: one `claim_release` row opening
`release refused (weak_reading)`, naming the reading that could not release it — who asked, by which
query, when it was recorded, its conclusion and its basis — together with the earlier readings on
record, and carrying no `releaseLookups` column (that column is a release's evidence). The result kind
is `not_released`.

**A hold nobody can resolve gets a disposition, not a verdict.** A write claim whose outcome stayed
unknown past `REVOKE_STALE_MINUTES` can be released by an administrator with a written note and an
optional external reference. The note has to name the evidence the release rests on — what was
consulted (the target, a lookup, a receipt, a log, the review screen's frozen view), a concrete
reference (a row or ticket id, a URL, an HTTP call, an `@name`), or an explicit decision to leave
the hold open. A note that names none of these — `queue pressure` is the canonical example — is
refused with a 400 whose message lists the missing kinds. The check is lexical: it does not judge
whether the stated evidence is true. The claim moves to `closed_unknown`; `status` deliberately stays
`claimed`, because nothing has established whether the write landed — writing `released` would assert
"confirmed not stored". The key stays occupied, so the same call is refused by `claimWrite` and is
never silently retried. The act itself is one chained AI-audit row (`action=claim_release`), carrying
the note and reference and **no** outcome word. That row also states **what the asking said**: the
count in prose, written `lookups: N asked (see releaseLookups)` at every count — with one clause
added when the target-driven path could not record this ask's own row, below — and the newest three
readings (`id`, `at`, `conclusion`, `reason`, `basis`, `lookedUpBy`), newest first, in the off-chain
column — the readings are recorded once there and are not restated in the prose. `basis`
(R-1) is `current_state` | `receipt` | `unknown` and says what the answer was based on — a
current-state reading cannot establish "never accepted". Both kinds are answers this repository's own
reference target gives over the wire: an end-to-end case carries a `receipt` reading from the probe
through the stored row into this column, the lookup history and the in-flight `lastLookup`, and keeps
`current_state` a different value on all three (F-128). The six-answer export (U1) reads this column
as data and states the newest reading's kind in the Result cell, so a CSV taken away keeps the same
distinction without parsing prose (R-10). A release with no asks behind it says so
outright rather than leaving a blank that would read as a default — and it says **which kind of
none**: `lookups: none (never queried)` when the tool has a usable status query that nobody used,
`lookups: none (not askable — this tool has no usable status query)` when there is no channel to ask
through at all. The off-chain column carries the same distinction as `askable` (`true` / `false` /
`null` when the writing process cannot tell), so "asked N times", "askable but never asked" and "not
askable" are three countable cases rather than two.

**The copy points back at what it copied.** Each copied reading carries the reading row's own `id`
(`ai_target_status_lookups.id`) alongside the observed values, so a decision row resolves back to the
rows it names instead of restating them with no way home — a review-time query would answer what the
readings say *now*, not what the decider saw (F-121, F-123, F-124). The copy is partial (the count
plus the newest three) and holds only observed fields; a write-time test pins every copied entry equal
to the row it names and forbids a derived value in the copy (F-125). Because the copy is a boundary
rather than the set, the newest copied id is the **watermark**: any larger id was written after the
decision (F-127). The count and the newest three are read in **one statement** — a `COUNT(*) OVER ()`
window with a `LIMIT` — because two reads let a concurrent automatic ask land between them and leave
the row disagreeing with itself by one. This holds only while the lookup table **only ever gains
rows** — one insert path, no update, delete or retention path (F-126). If pruning is ever added, the
rows an audit row names must be retained, or the copied id dangles. That one-statement read is a snapshot only because both supported stores give a statement one consistent view — SQLite runs it serially, Postgres read-committed takes a statement-level snapshot. The shape test pins the statement, not the isolation level; the isolation is a deployment assumption recorded here, and that guard is built, not owed: a Postgres-only case opens two connections on one database — one inserting readings, one reading the release evidence — and every decision row it writes must agree with itself; it runs in CI on the migration-consistency job (`12a987da`). **A run that would skip it must fail** (`PG_SNAPSHOT_REQUIRED=1`); a lane that passes without running does not satisfy this section, and a green lane may be read only as “the property was exercised” (F-133, F-134, F-135). The job carries the flag and a step that refuses to run without it, so deleting the flag fails the job rather than turning the lane quietly green (F-138). The flag and that step are also read by a separate job, so removing them from the postgres job fails outside it (F-139) — deleting that job as well is the same recursion one layer up, and the recursion ends only at a person reading the workflow diff; that layer is named here rather than implied away (F-140). The case covers the isolation the deployment actually uses; it does not assert the isolation level itself, and a green lane must not be read as that assertion. The owner of this assumption is whoever changes the deployment: a change that cannot say why it still holds is the change that extends the test (F-132).

An hourly sweep moves overdue `open` holds to `awaiting_decision`. It changes no status and writes no
conclusion, so a slow external call can still settle; a sweep that released rows would take that
ability away. Reading never mutates: `stale` remains an age reading, not a decision.

**The target may be asked once, read-only.** A B-path tool can declare `statusPath` (`[METHOD] path`,
`{key}` = the write's idempotency key, the same convention as `revokePath`); an administrator can then
reconcile one stale claim with `POST /ai/tool-effects/claims/:id/reconcile`. The query sends **GET
only**, once, never retried, carrying the original writer's delegation identity. Only a target answer
of `{"status":"executed"|"not_executed"}` converges the ledger (`executed` → `settled`;
`not_executed` → `released` only when the reading licenses a retry — see R-9 above — otherwise the
hold stays `claimed` and the refusal is recorded as a decision row); everything else — timeout,
unreachable, non-2xx, an unrecognised body,
no channel at all — concludes `unknown` and leaves the ledger `claimed`. A **401/403** carries its own
cause (`not_permitted`): a deliberate refusal is not "unreachable" (F-122). Each attempt is stored as
evidence. A hold a person already released is **not** reconcilable: the release recorded that the
truth is unknown, and a later query must not overwrite that decision.

**A second mode reads the target's history.** A tool may declare `historyPath` instead of `statusPath`
(same convention; `GET` only, one request, never retried, the writer's identity). The answer still has
to carry the target's verdict — `{"status": ...}` with an optional `basis` — and the probe reads
nothing else: a history list is disclosure, not a decision. When no verdict arrives, what the target
disclosed about its own coverage names the silence: `history.available:false` →
`history-unavailable` (or `history-apparatus-absent` when the target also says
`history.apparatus:"absent"` — R-25), `history.coversActionKey:false` → `history-does-not-cover`,
`history.complete:false` (or `hasMore:true`) → `history-truncated`, a history with no such disclosure
→ `history-no-verdict`, and a body that is not a history object → `unrecognized_answer`. Every one is
`unknown`; in particular an empty history with no disclosure is never `not_executed`, because a list
that does not mention the key is not evidence that nothing ran. A target that discloses where the
window it retains **starts** (`history.historyStartsAt`, ISO 8601) is checked against that window
instead of trusted on `coversActionKey`: if the retained start is **later** than this write attempt
(the hold row's `claimedAt`, never "now"), the kept history cannot reach the key's moment and the
cause is `history-starts-after-attempt` — a value kept distinct from `history-does-not-cover` so a
reader can tell "the target said it does not cover" from "we compared the two clocks and the window
starts after the attempt". A start at or before the attempt leaves the ordinary determination intact;
a target that omits the field behaves exactly as before (coverage is still whatever the target
says), and an unparseable value is read as omitted. This check can only **tighten** — it never turns
an `unknown` into a release, and the target's own `coversActionKey:false` still wins because its
explicit statement needs no computation of ours. A target that keeps the history and
refuses to show it answers 401/403 — a refusal to show, not an unreachable target. Declaring
both `statusPath` and `historyPath` is refused as `misconfigured` before anything is sent: two
declarations are two questions and the probe does not choose. An `unknown` history answer does not
trigger a second query to another endpoint — one reconciliation is one request.

**R-25 split «the target keeps no history» into two facts**, because two different remedies were
sharing one value. `history.available:false` together with `history.apparatus:"absent"` means there is
**no such system on the target side at all** — cause `history-apparatus-absent`, and the remedy is a
different question (or a different integration), not a retention change. `history.available:false`
alone, with `"present"`, or with a word this vocabulary does not know, still means «the system exists
but its retention leaves this kind of record out» — `history-unavailable`, remedy a retention change.
Only the literal `'absent'` moves the reading: a target written before R-25 sends only
`available:false` and keeps the old value, and an unusable word is never guessed into the sharper
cause. Both are `unknown`; neither can release a hold.

**R-26 lets the target state how many records its retained history holds** (`history.retainedCount`, a
non-negative integer). The number is stored per reading — the off-chain `retained_count` column of
`ai_target_status_lookups` — and reported on `/ai/tool-effects/claims/:id/lookups`, so a **later**
reading can be compared with an earlier one; that comparison is the one thing a single sample (or a
single retained window start) cannot support. A **count rather than a digest**: a digest would need an
agreed algorithm, which becomes a contract question for every third-party target, while a count is
trivially reproducible on their side. `/lookups` also reports, per row, `fewerThanPrevious` — «this
reading holds N fewer records than the one before it» — computed only when **both** readings carry a
count and the newer one is smaller. It is deliberately not «N records were deleted»: retention
trimming produces the very same number, and with nothing else recorded the two cannot be told apart.
A missing value on either side draws no comparison at all. The count is a fact, never a verdict: it
never releases a hold, never concludes `not_executed`, and is not read anywhere on the release path
(which reads `basis`). An unusable value (absent, non-numeric, negative, fractional) is stored as
`NULL` — never rounded or clamped into a figure a later reading would compare against.

**A release the target's answer caused leaves a decision, not just a moved ledger.** When the answer
is a `not_executed` that licenses a retry (R-9) the ledger moves to `released`, and the same act is
written as one chained `claim_release` row — the same action and the same row shape a manual release
uses. Its `detail` names
who initiated it (`system:sweep` for the automatic pass, the administrator's id for a manual
reconcile), what the target answered and when, that the hold is released and re-claimable, and that
the effect stays unknown — it is not a record that nothing was attempted. The row is needed because a
later re-claim reuses the hold row and clears its release columns (`status`, `releaseReason`,
`claimedAt`), so the chained row is the only place the decision survives; the readings travel in
`releaseLookups` exactly as they do for a manual release. One further case belongs to this path: if
the target answered but its lookup row could not be recorded, the row says
`lookup record missing — the target was asked, the lookup row was not recorded` instead of claiming
nobody asked, and the column carries `recorded: false`. That flag is about **this** ask, not the
history: when earlier readings are already on record, the count still reports them — it never counts
the answer that went missing — and the prose gains one clause, `lookups: N asked (see
releaseLookups; this ask was not recorded)`, so the copied items are read as earlier asks rather than
as evidence of this one. An absent flag claims nothing either way; the release row never vouches for
an answer it cannot point at.

**The decision row keeps two clocks apart.** In a target-driven row's `detail`, the time inside
`origin: target answered … at <queriedAt>` is when the status query was **issued** — it is stamped
before the request leaves. The `at` of each copied reading in `releaseLookups` is the
`@CreateDateColumn` of its `ai_target_status_lookups` row — when the answer was **recorded**, after
the round trip. On a slow target the two can be seconds apart, so subtracting one from the other
measures the query's latency, not an interval between observations. Read a copy's `at` for when an
answer was recorded; read `detail`'s `queriedAt` for when the question was asked.

**A release is bound to the view the reviewer saw.** The release body carries the review screen's
frozen reading — the governance disposition and the newest target-status reading's id (`null` when the
screen said nobody had asked) — and the write is conditional on the disposition still matching, so a
hold the sweep moved from `open` to `awaiting_decision` underneath the screen can no longer be released
against the state the reviewer believed. When the ledger has moved since (that sweep, a new reading,
another operator's release), the call is refused with `stale_view` and **the refusal itself is a
`claim_release` row**: same chain, same action, `outcome` absent, `detail` opening with
`release refused (stale_view)` and stating what the screen said versus what the ledger says now (the
note is copied verbatim, and the row carries no `releaseLookups` column — that column is the evidence
behind a release decision, and no release decision was made). Same chain and same action because the
two rows are the two endings of one act; another chain would split one act across two ledgers, and a
new action would extend the contract's closed enum. The row makes the refusal legible; filtering by
ending from the audit row alone is **not** offered — the same deferred structured change the release
kinds wait on. A missing view is a `400`, never a silent "do not check".

**Reading the kind from the row, without parsing the prose.** Two facts about a `claim_release` row
are structured. First, `releaseLookups` is present when the row records a release: the contract says
the column is absent on rows that are not releases, so presence is proof of a release. Absence is
proof of a refusal only for rows written after the column existed — the contract is one-way, and a
release written before v1.23.0 carries no column either, so those rows must not be counted as
refusals. Second, an automatic sweep's release carries `userId = system:sweep`, which the log list
selects exactly. Neither fact separates a manual release from a manual reconcile: that distinction
remains in the prose, and it is the one gap a structured kind would close.

**The relation, its restriction and its participant are three facts (R-14).** A hold used to say two
of them with one word: `status = claimed` meant both "the write's outcome is still unknown" and "the
key is still occupied", and who was accountable lived only in the release row. The in-flight read now
states them apart — `relation { unresolved, disposition }`, `restriction { keyOccupied, retryAllowed }`
and `ownership { held, ownerUserId, ownerUsername, since, authority }` — plus `authorizations
{ investigate, redo }`, so a reader can see that a relation can be investigated while the same call
still may not run again. Ownership is derived from an event log that only ever gains rows
(`ai_write_claim_ownership_events`; taken up and put down through
`POST` / `DELETE /ai/tool-effects/claims/:id/ownership`, read back by `GET …/ownership`), not stored
beside `status`: the latest event says who holds the relation, and both transitions keep their
history. Taking a relation up grants **investigation** only; it moves neither the relation nor the
restriction, so `claimWrite` keeps refusing and a retry remains a separately qualified operation.
Putting it down is an explicit reading of "nobody holds this relation", not a blank, and it too
changes no restriction. A release row states the ownership at the moment it is recorded —
`ownership: user <id>` or `ownership: none` — because that was the question the hold row could not
answer. Vacant participation is not absent accountability: a released hold keeps its holder until they
step out.

**Automatic re-asking is bounded, and then it stops.** The hourly sweep also asks the target for every
queued hold that is due, at most `CLAIM_RECONCILE_MAX_ATTEMPTS` times (default 4) on a decaying
schedule — `CLAIM_RECONCILE_BACKOFF_MINUTES`, default `60,360,1440,4320` (+1h, +6h, +24h, +72h after
the previous ask; the first is anchored on `claimed_at`, and with the default 60-minute staleness
threshold that is exactly when the row enters the queue). Every automatic ask goes through the same
reconcile path, so the guards, the evidence row and the original writer's identity are unchanged; what
the evidence adds is **who asked** (`system:sweep`) next to **as whom** it asked. A target with no
usable status query is skipped without an evidence row — that is about our configuration, not about
the write. Once the budget is spent the row is parked, and the in-flight list reports `lookupCount`,
`autoReconcileStopped` and `autoReconcileDueAt`, so "asked four times and stopped" is a reading rather
than a log line. A manual reconcile still works, and counts against the same budget: the budget bounds
how often the target is asked, not which code path did the asking. One pass also sends at most
`CLAIM_RECONCILE_MAX_PER_PASS` queries (default 25), oldest hold first: a per-row cap bounds one row's
traffic, not the burst, and a backlog of a hundred due rows must not become a hundred GETs in one
hour. Rows a pass does not reach stay due and are served next hour. One row that throws while being
reconciled — typically the decision row's audit write failing after the ledger already moved — is
counted and logged with its claim id; it does not stop the pass, so the rest of the queue is still
asked. One pass runs at a time inside a process; there is **no cross-process lease**, so a
horizontally scaled deployment may still overlap two passes — a scale-out concern left open rather
than papered over.

**The queue runs on two clocks, and neither one releases a hold (R-5).** The pending-decision queue
used to be driven by claim age alone, so "the latest reading is old, ask the target again" and "the
decision has been open too long, a person must decide" looked the same there. The in-flight list now
carries both: `readingStale` / `readingStaleSince` (the reconcile plan's due moment has passed — a
licence to ask again, nothing more) and `decisionPendingSince` / `decisionAgeMinutes` /
`decisionOverdue` (pending since the in-flight window closed, judged against
`CLAIM_DECISION_BOUND_MINUTES`, default 1440). `escalation` is `reask`, `person` or `null` and has
**no release value**: freshness expiry only permits another ask, decision expiry only routes the row
to a person, and a release still needs the target's explicit `not_executed` or a recorded decision
at the deadline. Decision age is the stable key and the primary order — a re-ask refreshes the
reading and never moves the row — while freshness only filters and badges.

**A hold's persistence carries its qualification (R-13 / F-149).** Until now a hold stayed open
"because the row had not changed": the automatic re-ask wrote a reading, but nothing said on what
basis the hold was kept. The in-flight row now carries `qualification`, derived from the
lookup evidence — one row per ask, and the table only ever gains rows (no new column, table or
contract field): `latest` names the newest
recorded continuation of this attempt — kind `reask-unknown` (the target answered `unknown`, or
could not be asked) or `weak-reading` (a `not_executed` too weak to release, R-9) — with the lookup
row id, who asked, the attempt number, the conclusion and its basis. `fresh` / `freshUntil` say when
that qualification stops standing: the interval it bought, read from the same reconcile plan the
sweep uses, and never an infinity. Once the decision bound is crossed, `escalation.restedOn` names
the qualification that stood at that instant — `null` when none did, `fresh: false` when one existed
but had already lapsed. So "still open" is read from the latest qualification, not from the row
having not changed. A person keeping the hold without asking the target has no honest record today:
the audit `action` enum is closed and no existing action means "requalified"; the proposal is in the
hand-off (`handoff/r13-qualification-1203.md`).

**对账要有收据。** 这个动词命名的是「去问」这个动作，但账只有在答案基于目标自己的受理记录（`basis=receipt`）时才算对上。对只提供当前状态的目标，读数只是一次采样 —— 所以读面上的字段叫 `lastLookup` 而不是历史，也所以每条被复制的读数都带着自己的种类。动词不按目标改称呼；区分放在数据里，因为读者据以行动的是数据（F-136）。

**`not_executed` 只有在读数足以授权重试时才释放（R-9）。** **收据**（`basis=receipt`）回答的正是
释放本身要问的问题 —— 目标自己的受理记录说这个 action key 从未被接受 —— 故它对**任何**效果都释放
占位。**当前状态**读数（`basis=current_state`）只说了「现在不在」；记录之后可能被撤销或删除，故它
证明不了非幂等效果从未落地。未声明种类的读数也不更强：沉默不是收据。这类弱读数只有在工具声明了
**关于这个目标**、且**仍在保留窗口内**的 `dedup` 保证时才释放 —— 目标遵守出站写携带的
`Idempotency-Key`，同一逻辑调用的重复会被丢掉。自 F-146/F-148 起声明须写 `{ target, windowSeconds }`；
裸 `yes`、未知窗口、已过期、以及关于另一个目标的保证，一律读作 `unknown`，绝不当作软性 yes。
`dedup: no`、`dedup: unknown` 与缺席声明一律读作「没有保证」，因为沉默不能授权重试；`dedup` 说的是
**目标丢掉重复的键**，不是效果幂等，而没有任何声明说后者，故绝不推断。弱读数不能释放时，占位保持
`claimed`（键仍被占住，同一次调用不会被重试），而决定照样记下：一条以
`release refused (weak_reading)` 开头的 `claim_release` 行，点名那份没能放行的读数 —— 谁问的、
按什么查的、何时记下、结论与种类 —— 以及此前在案的读数，并且不带 `releaseLookups` 列（那一列是
释放的证据）。结果种类为 `not_released`。

**滞留的占位得到的是一份处置，不是一句判决。** 结局越过 `REVOKE_STALE_MINUTES` 仍未明的写占位，可由管理员
带书面说明（可选外部引用）释放。说明必须点名释放所依据的证据 —— 查过什么（目标、查询、回执、日志、复核屏幕
冻结的视图）、一个可核对的引用（行号或工单号、URL、一次 HTTP 调用、`@某人`），或明确「维持未知」的决定；
一个证据都不点名的说明 ——「queue pressure」是最典型的例子 —— 以 400 拒绝，文案列出缺的是哪几类。这道校验
是词法的：它不判断写下的证据是否属实。占位转为 `closed_unknown`，而 `status` **有意**保持 `claimed` —— 没有任何
东西证明这次写是否落库，写成 `released` 等于断言「确认未落库」。键仍被占住，故同一次调用会被 `claimWrite`
拒绝，绝不会被静默重试。动作本身是一条带链 AI 审计行（`action=claim_release`），带说明与引用，**不**带
任何结局词。该行同时陈述**询问说了什么**：散文写次数，不论几次都是 `lookups: N asked (see releaseLookups)`
这一句 —— 只有目标驱动路径记不下**这一次**自己的读数行时多带一句（见下文）；最近三次读数（`id`、`at`、`conclusion`、`reason`、`basis`、`lookedUpBy`）最近的在前，记在链外列
里 —— 读数只记那一处，不在散文中复述。
`basis`（R-1）取 `current_state` | `receipt` | `unknown`，说的是答案**基于什么** —— 当前状态读数
确立不了「从未被接受」。两种种类都是本仓参考目标真的从线上给出的答案：一条端到端用例把 `receipt`
读数从探针经落库的行带进这一列、查询历史与在途清单的 `lastLookup`，并让 `current_state` 在三处都保持
另一个取值（F-128）。六问导出（U1）把这一列当数据读，并在「结果」列写出最新读数的种类 —— 于是一份被
带走的 CSV 不必解析散文也保住了同一个区分（R-10）。一次都没问过的释放会明写出来，而不是留空让人当默认值 —— 并且写明是
**哪一种「没有」**：工具有可用的状态查询却没人用过，写作 `lookups: none (never queried)`；根本没有
可问的通道，写作 `lookups: none (not askable — this tool has no usable status query)`。链外列以
`askable` 承载同一区分（`true` / `false` / 写入进程判断不了时的 `null`），于是「问过 N 次」「可问但
没问」「问不了」是三态、可计数，而不是两态。

**拷贝点得回它复制的东西。** 每条被复制的读数在观测值旁带上读数行自己的 `id`
（`ai_target_status_lookups.id`），于是决定行能解析回它点名的那些行，而不是复述了值却回不去 ——
审阅时现查答的是读数**现在**说什么，不是裁决者当时看到的（F-121、F-123、F-124）。拷贝本就不全
（总数加最近三条），只装观测到的字段；写时测试钉住每条拷贝等于它点名的那一行，并禁止拷贝里出现
派生值（F-125）。正因拷贝是边界而非全集，最新的拷贝 id 就是**水位**：更大的 id 都写在此决定之后
（F-127）。次数与最近三条用**一条语句**读出 —— `COUNT(*) OVER ()` 窗口配 `LIMIT` —— 因为两次读会让
并发的自动询问落进缝里，使行与自己差一。这一性质只在读数表**仅追加**时成立：一条插入路径，没有
update / delete / 保留期（F-126）。若日后加了保留期，审计行点名的行必须保留，否则拷贝的 id 悬空。那条单语句读之所以是快照，只因为两种受支持的库都给单条语句一个一致视图 —— sqlite 单语句串行，postgres read-committed 取语句级快照。形状测试钉的是语句，不是隔离级别；隔离是部署假设，记在这里，这道护栏已建好、不再是待办：仅在 Postgres 上运行的用例开两条连接指向同一个库 —— 一条不停插入读数，一条读取释放证据 —— 它写出的每条决定行都必须自洽；该用例跑在 CI 的迁移一致性 job 里（`12a987da`）。本该跑却跳过**必须**判失败（`PG_SNAPSHOT_REQUIRED=1`）；没跑就通过的 lane 不构成本节的满足，lane 绿只能读作「该性质被跑过」（F-133、F-134、F-135）。作业身上带着开关，套件前有一步在没有它时拒绝运行 —— 删掉开关会让作业红，而不是让 lane 悄悄变绿（F-138）。开关与那一步另有一个独立作业从外部读同一份文件，从 postgres 作业里删掉它们会在别处失败（F-139）；连那个作业也删，是同一递归的上一层 —— 递归只终止在有人读 workflow 的 diff，这一层写在这里，不靠暗示（F-140）。该用例覆盖的是部署实际使用的隔离；它本身不断言隔离级别，也不得把 lane 绿当成那一断言。这条假设的所有者就是改部署的人：一次改动能说不出它为何仍成立，那次改动就该把测试扩展上（F-132）。

每小时清扫把到期的 `open` 占位移入 `awaiting_decision`：不改状态、不写结论，故慢的外部调用仍能落定 ——
若清扫把行改成 `released`，那份能力就没了。读永远不改状态：`stale` 仍是年龄读数，不是决定。

**目标可以被问一次，且只读。** B 路径工具可声明 `statusPath`（`[METHOD] path`，`{key}` 为这次写的幂等键，
与 `revokePath` 同一约定）；管理员随后可用 `POST /ai/tool-effects/claims/:id/reconcile` 对一条陈旧占位
做一次对账。查询**只发 GET**、只发一次、不重试，并携带原写入者的委托身份。只有目标答
`{"status":"executed"|"not_executed"}` 才让账收敛（`executed` → `settled`；`not_executed` → `released`
仅当读数足以授权重试 —— 见上文 R-9 —— 否则占位保持 `claimed`，拒绝记成一条决定行）；
其余一切 —— 超时、不可达、非 2xx、认不出的响应体、乃至根本没有通道 —— 都判 `unknown`，账保持 `claimed`。
其中 **401/403 自成一个成因**（`not_permitted`）：有意的拒绝不是「不可达」（F-122）。
每次尝试都留下证据。**人已释放的占位不再可对账**：那次释放记录的正是「真相未知」，后来的查询不得覆盖那份决定。

**第二种模式读目标的历史。** 工具可声明 `historyPath` 代替 `statusPath`（同一约定；只发 GET、一次请求、不重试、
携带写入者身份）。应答仍须带目标的判决 —— `{"status": ...}`，可选 `basis` —— 探针不读别的：历史列表是披露，
不是判决。没有判决时，目标对自己覆盖范围的披露决定这份沉默叫什么：`history.available:false` →
`history-unavailable`（目标同时说 `history.apparatus:"absent"` 时为 `history-apparatus-absent`，R-25），
`history.coversActionKey:false` → `history-does-not-cover`，`history.complete:false`
（或 `hasMore:true`）→ `history-truncated`，有历史但以上都没披露 → `history-no-verdict`，连历史对象都不是 →
`unrecognized_answer`。它们全是 `unknown`；尤其**没有披露的空历史绝不是 `not_executed`** —— 一份没提到这个键
的列表，不构成「什么都没发生」的证据。目标若披露它保留窗口**从哪里开始**（`history.historyStartsAt`，ISO 8601），
我们拿这个窗口去核对，而不是信 `coversActionKey`：起点**晚于**本次写尝试（占位行的 `claimedAt`，绝不是「现在」）时，
保留的历史到不了该键的时刻，成因记 `history-starts-after-attempt` —— 它与 `history-does-not-cover` 分开成值，
读的人便分得清「目标自己说覆盖不到」与「我们比过两只钟，窗口起点在尝试之后」。起点早于等于尝试时，原有判定原封不动；
缺席该字段的目标行为与从前完全一致（覆盖仍来自目标的陈述），解析不出的取值按缺席读。这道检查只能**收紧** —— 绝不把
`unknown` 变成释放，且目标自己说的 `coversActionKey:false` 仍然优先，因为它的明确陈述不需要我们再去算。目标留着历史
却拒绝展示时答 401/403 —— 那是「不给看」，不是不可达。
同时声明 `statusPath` 与 `historyPath` 会在发送前按 `misconfigured` 拒绝：两处声明是两个问题，探针不替人挑。
历史答 `unknown` 时不会再去问另一个端点 —— 一次对账就是一次请求。

**R-25 把「目标不留历史」拆成两件事**，因为两套补救此前共用着一个值。`history.available:false` 加上
`history.apparatus:"absent"`，说的是**目标侧根本没有这套系统** —— 成因 `history-apparatus-absent`，
补救方式是换一个问题（或换一种接入），不是改保留策略。只有 `available:false`、或配 `"present"`、或配
本词表不认识的词，仍是「系统在、但保留策略把这类记录排除在外」—— `history-unavailable`，补救是改保留
策略。只有字面 `'absent'` 会改变读数：R-25 之前写成的目标只发 `available:false`，保持原值；用不了的词
绝不被猜成更锐利的那个成因。两者都是 `unknown`，都释放不了占位。

**R-26 让目标说出它保留的历史里有多少条记录**（`history.retainedCount`，非负整数）。这个数逐次读留存
（`ai_target_status_lookups` 的链外列 `retained_count`），并在 `/ai/tool-effects/claims/:id/lookups`
上报出，好让**后一次**读数能与前一次对照 —— 这正是单个样本（或单个保留起点）支撑不起的那件事。选**条数
而不是摘要**：摘要要约定算法，那对每一个第三方目标都会变成契约问题，而条数在目标侧天然可复算。`/lookups`
还逐行给出 `fewerThanPrevious` —— 「这次读数比上一次少 N 条」—— 只在**两行**都带条数、且新的更少时计算。
它有意不是「删了 N 条」：保留期裁剪会得出同一个数，在别无记录时分不出两者。任一侧缺值就不作任何比较。
条数是事实、不是判决：它不释放占位、不得出 `not_executed`，释放路径上也从不读它（那里读的是 `basis`）。
用不了的值（缺席、非数字、负数、小数）存成 `NULL` —— 绝不取整或夹成一个日后会被拿来比较的数字。

**目标回答引起的释放留下的是一份决定，不只是一个被移过的账。** 答案为足以授权重试的 `not_executed`
（R-9）时账转为 `released`，而同一次动作也写成一条带链的 `claim_release` 行 —— 与人工释放同一动作、
同一行形状。其 `detail` 点名谁发起
（自动清扫记 `system:sweep`，人工对账记管理员 id）、目标答了什么、何时答的、占位已释放且可重占位、效果仍
未知 —— 它不是「什么都没试过」的记录。之所以需要这一行：之后的任一次重占位都会复用占位行并清掉它的释放列
（`status`、`releaseReason`、`claimedAt`），故带链的那一行是这份决定唯一留得住的地方；读数与人工释放一样
进 `releaseLookups`。这条路径还有一种情形：目标答过、但它的读数行没能记下时，行内写
`lookup record missing — the target was asked, the lookup row was not recorded`，而不是声称没人问过；
链外列带 `recorded: false`。这个标志说的是**这一次**询问，不是历史：表里已有更早的读数时，次数照实报
它们 —— 它从不把没记下的那个答案算进去 —— 散文另加一句 `lookups: N asked (see releaseLookups; this
ask was not recorded)`，于是拷贝条目按「更早的问次」来读，而不是这一次的证据。不写这个标志，就什么也
没断言；释放行绝不替一个它指不出来的答案背书。

**决定行把两只时钟分开。** 目标驱动行的 `detail` 里，`origin: target answered … at <queriedAt>` 中的时刻
是状态查询**发出**的时刻 —— 它在请求离开之前就打上。`releaseLookups` 里每条拷贝的 `at` 则是该
`ai_target_status_lookups` 行的 `@CreateDateColumn` —— 答案被**记下**的时刻，在一次往返之后。目标慢时
两者可差出数秒，故拿一个减另一个，量到的是这次查询的往返耗时，不是两次观测之间的间隔。要问答案何时被
记下，读拷贝的 `at`；要问问题何时发出，读 `detail` 的 `queriedAt`。

**释放绑定在审阅者当时看到的视图上。** 释放请求体带上复核屏幕冻结的读数 —— 治理处置与最近一次目标状态读数的
id（屏幕说当时没人问过时为 `null`）—— 且写入以处置仍一致为条件，于是清扫在屏幕下面把行从 `open` 移到
`awaiting_decision` 之后，再也不能按审阅者以为的那个状态释放。账本此后已变动时（那次清扫、一条新读数、
另一位操作者的释放），调用以 `stale_view` 拒绝，**且拒绝本身就是一条 `claim_release` 行**：同一条链、同一个
动作、`outcome` 不写，`detail` 开头即 `release refused (stale_view)`，并写明屏幕说的是什么、账本现在说的是
什么（说明原样抄录；这一行**不带** `releaseLookups` 列 —— 那一列是释放决定背后的证据，而这里没有做出释放
决定）。同链同动作，因为两行是同一次动作的两个结局；换一条链会把一次动作分到两本账上，新增动作则会扩展契约
的闭合枚举。这一行让拒绝可读；**不**提供「只读审计行就按结局筛选」—— 那是与释放种类同样在等的结构化改动。
视图缺席一律 `400`，绝不静默地等于「不检查」。

**不解散文，也能从行里读出种类。** `claim_release` 行有两件结构化事实。其一，`releaseLookups` 有值即说明
这一行记下了一次释放：契约写明该列在非释放行上缺席，故有值就是释放的证据。没有值只对**该列存在之后**写下
的行才等于拒绝 —— 契约只给了一个方向，而 v1.23.0 之前写下的释放同样没有这一列，故那些行不得被算成拒绝。
其二，自动清扫的释放带 `userId = system:sweep`，日志列表可据此精确选出。这两件事实都分不开人工释放与人工
对账：那条界线仍在散文里，也正是结构化种类要补的那一个缺口。

**自动重问是有界的，用尽即停。** 每小时清扫还会对队列里到期的占位再向目标问一次，按衰减计划至多
`CLAIM_RECONCILE_MAX_ATTEMPTS` 次（默认 4）—— 间隔由 `CLAIM_RECONCILE_BACKOFF_MINUTES` 给出，默认
`60,360,1440,4320`（距上一次询问 +1h、+6h、+24h、+72h；第一次以 `claimed_at` 为锚点，而默认 60 分钟的
陈旧阈值下，那正好是它进入队列的时刻）。每一次自动询问都走同一条对账路径，故守卫、证据行与原写入者身份一字
不变；证据里新增的是**谁问的**（`system:sweep`）与**以谁的身份问的**这两件事并列。目标没有可用的状态查询
就跳过、不写证据行 —— 那说的是我们自己的配置，不是那次写。预算用尽后行被搁置，而在途清单报出 `lookupCount`、
`autoReconcileStopped`、`autoReconcileDueAt`，于是「问满四次、已停止」是一个读数，而不是一行日志。人工对账
仍可进行，并计入同一份预算：预算限制的是**问目标的次数**，不是哪条代码路径问的。一趟最多发出
`CLAIM_RECONCILE_MAX_PER_PASS` 个询问（默认 25），最老的先问：每条行的次数上限界的是单行的流量，不是突发，
一百条到期的行不该在一小时里变成一百个 GET。这趟没轮到的行仍然到期，下一趟再问。某一行在对账中抛出
（通常是账已动过、决定行的审计写失败）时，只记一笔失败并把占位 id 写进日志，本趟不停，队列里其余到期
占位照问。同一进程内同一时刻只跑一趟；**跨进程没有租约**，故横向扩展的部署仍可能有两趟重叠 —— 这是
留着未闭合的扩展问题，没有粉饰。

**队列跑着两只钟，且两只都不释放占位（R-5）。** 待裁队列此前只由占位年龄驱动，于是「最新读数旧了，再问
目标一次」与「决策开放太久，该由人裁」在队列里长得一样。在途清单现在两只都带：`readingStale` /
`readingStaleSince`（对账计划的到期时刻已过 —— 再问一次的许可，仅此而已）与 `decisionPendingSince` /
`decisionAgeMinutes` / `decisionOverdue`（自 在途窗口关闭起待裁，按 `CLAIM_DECISION_BOUND_MINUTES` 判定，
默认 1440）。`escalation` 取 `reask`、`person` 或 `null`，**没有释放取值**：新鲜度到期只允许再问一次，
决策到期只把行交给人，而释放仍须目标的明确 `not_executed`，或占位到期时记录在案的裁决。决策年龄是稳定键、
也是主序 —— 重问只刷新读数、永不移动行 —— 新鲜度只做筛选与徽标。

**持有的持续要带着它的资格（R-13 / F-149）。** 此前一条持有「因为行还没变」而继续开放：自动重问写下了
一条读数，但没有任何东西说出这次持有凭什么叫它继续。在途行现在带 `qualification`，从只追加的查询证据推出
（不加列、不加表、不加契约字段）：`latest` 点名本次尝试最近一次记录在案的继续 —— 种类 `reask-unknown`
（目标答 `unknown`，或问不到）或 `weak-reading`（弱到不能释放的 `not_executed`，R-9）—— 并带读数行 id、
谁问的、第几次、结论与种类。`fresh` / `freshUntil` 说明这份资格何时不再成立：它买到的间隔，读自清扫用的
同一份对账计划，绝不无限期。越过决策上限后，`escalation.restedOn` 点名那一刻撑着它的资格 —— 当时没有则
`null`，有但已过期则 `fresh: false`。于是行的「仍在持有」读自最新资格，而不是读自「行还没变」。一个人
**不问目标**就继续持有，今天没有诚实的记录载体：审计 `action` 枚举是闭合的，且没有既有动作表示「重新取得
资格」；提案见交接件（`handoff/r13-qualification-1203.md`）。

**关系、限制与参与者是三件事实（R-14）。** 占位行过去用一个词说两件事：`status = claimed` 既是「这次写
的结局仍未知」，也是「键仍被占」，而谁负责只活在释放行里。在途读面现在分开陈述 —— `relation
{ unresolved, disposition }`、`restriction { keyOccupied, retryAllowed }` 与 `ownership { held,
ownerUserId, ownerUsername, since, authority }` —— 另加 `authorizations { investigate, redo }`，于是
读者看得到关系可被调查、而同一调用仍不能再跑。归属从只追加的事件日志推出
（`ai_write_claim_ownership_events`；写入 `POST` / `DELETE /ai/tool-effects/claims/:id/ownership`，
读回 `GET …/ownership`），不再存到 `status` 旁边：最新一条事件说谁持有，两种转移各自保留历史。接手只授予
**调查权**；关系与限制一概不动，故 `claimWrite` 仍然拒绝，重试仍是另一次需要独立取得资格的操作。放下是
「无人持有这个关系」的明确读数、不是空白，同样不改任何限制。释放行写明记录那一刻的归属 ——
`ownership: user <id>` 或 `ownership: none` —— 因为那正是占位行答不上的问题。参与者空缺不等于责任缺席：
已释放的占位仍保留其持有者，直到对方放下。

## 7. 相关文档 / Related

- [cascade-compensation.spec.md](cascade-compensation.spec.md)（级联撤销 / 业务级补偿——闭合本契约 B2 / C / G3）
- docs/evidence-root.spec.md（授权快照 + 证据根；撤销目标状态在证据包内）
- docs/hs11-audit-chain.spec.md（审计哈希链）· docs/ai-action-center.spec.md（我的 AI 行为/撤销入口）
- docs/audit-lifecycle-elsteps.spec.md（A-3 生命周期；撤销节点显示级联条数、恢复节点据 `restored` 转 finish）
- docs/integrator-kit/java-compensation-example.md（B 路径外部补偿示例）
- docs/manual/code-review-severity.md（把扫描/评审发现分级，本契约归 Trust 核心 P1）
