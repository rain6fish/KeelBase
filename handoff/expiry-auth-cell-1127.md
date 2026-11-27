# 已收场的确认：授权格由行自己作答（2026-11-27）

- worktree `peaceful-albattani-ce49cf` / 分支 `claude/peaceful-albattani-ce49cf`，基于本地 `main` `e30aa3c1`。
- 未推送、未打 tag、未动私库 `KeelBase-Private`、未改契约仓（子模块仍 pin `015f474` / v1.23.0）、
  **零 schema / 列 / 迁移**。
- 环境：`Server-NestJS/node_modules` 用目录联接指向主检出（未入库）；`specs/protocol` 用
  `git -c protocol.file.allow=always submodule update --init` 拉到 `015f474`。

## 缺口（R-8 报告「相邻发现 2」）

到期行由 `expireStaleConfirmations` 写出：`action='tool_confirmation'`、`outcome='timeout'`，并把签发时停在
确认行上的放行快照（P0-19 ⑧，`buildAllowSnapshot` 的 JSON 对象）原样带到 `authorization` 列。导出只能经
「占位行 → `authorizationRef`」到达确认行，而占位行在**执行时**才建 —— 到期的确认从未执行，故通常**没有**
占位行。于是「授权」格读不到确认行，改读行上的放行快照，答 `Not required (trusted scope)`
（快照缺席时 `Not recorded`）。

那份快照回答的是「凭什么允许这次调用来问」：对一次写，里面的 `risk_policy` 检查记的正是
`write → 需人工确认`。把它读成「不需要授权」，不只是不完整，**与快照本身相反**。

## 选的路：从行自己的 `action` + `outcome` 派生措辞（零联表、零 schema）

R-8 已核对过一条前提陷阱：`tool_confirmation` + `timeout` **不**只由清扫写出 —— 对话内 60s 等待超时
（`ai.service.ts`）与 run 级超时的逐条回放也写同一组合。但对**授权格**而言这不构成障碍，因为这三个写入方
说的是同一件事：确认窗口关闭、无人裁决。`ai.service.ts` 的 `outcome` 只可能是 `approved / declined /
timeout`（`confirmationOutcome`），R4 审批只写 `approved / declined`；`timeout` 这一取值只出现在上述三处，
且三处同义。

（对照 R-8 的发起人格：那里同一组合确实歧义 —— 人在场等 60s 与清扫离线关窗不是一回事 —— 所以 R-8 用
写入方声明的频道 `source` 判别，而不是从 `action` + `outcome` 推。两种做法各自对应事实边界。）

不冲突的理由（任务第 2 条要求先判、判不过就停手）：

- 词表**本来就有**这句话：`productAuthorizationLabel` 在联表取到的确认 `status === 'timeout'` 时返回
  `Window expired without a decision`。派生路径用的是**同一句**，故两条路不会对同一件事各说各的。
- 这一格不声称任何关于某条确认行的细节：它重复的是**这一行**记下的事（动作是确认请求、结局是超时）。
- 联表证据存在时仍以联表为准（分支顺序：确认行 → 行自己的到期事实 → denied → allowed → `Not recorded`）。
  实际数据里 `tool_confirmation` 行不会有占位行（占位行的 `audit_row_id` 是 tool_call 行），故该顺序只是
  防御性的。

## 改了什么

1. **词表** `audit-export-vocabulary.ts`
   - `AuthorizationFacts` 新增 `endedWithoutExecution?: 'expired' | 'declined' | null`
     （双语说明：未经执行就收场的确认通常到不了确认行；`pending` 有意不在其中）。
   - `productAuthorizationLabel` 在确认行分支之后、`denied` / `allowed` 之前：
     `expired` ⇒ `Window expired without a decision`；`declined` ⇒ `Declined by the operator`。
2. **调用点** `audit-answers.service.ts`
   - `confirmationEnding(row)`：`tool_confirmation` + `timeout` 与 `tool_call` + `not_executed` ⇒ `expired`；
     `tool_call` + `declined` ⇒ `declined`；其余 `null`。
   - `_answer` 传 `endedWithoutExecution: confirmationEnding(row)`。只读 `action` / `outcome` **列**，
     不解析 `detail`（历史行 `outcome` 为空时保持原读法，fail-closed）。
3. **文档** `docs/audit-object-search.spec.md`
   - §2 六问表格第 5 行（中英各一处）补上「未经执行就收场的确认由行自己的 `action` + `outcome` 说出」。
   - §2 新增两段（英文一段、中文一段）：为什么联表到不了、为什么放行快照不能当授权答案、
     三种形状各答哪一句、`pending` 为何不推导、联表存在时仍以联表为准。
4. **测试**
   - `audit-export-vocabulary.spec.ts`：`expired` / `declined` 各答该句且不是 `Not required`；
     带联表确认时联表答案优先（`Confirmed by alice`）；没有该事实的行维持既读法
     （`Not required` / `Refused`）。
   - `audit-answers.service.spec.ts`：六行覆盖 —— 到期行、`tool_call` + `not_executed`、
     `tool_call` + `declined` 各答该句；`tool_call` 执行过、`tool_confirmation` 已批准、
     `tool_call` + `pending` 三行维持 `Not required (trusted scope)`（对照 + 有意的缺口）。
   - `test/audit-six-answers.e2e-spec.ts`（真 DI + 真库）：新增三个夹具（10:15 到期行、10:16
     `not_executed`、10:17 `declined`，均带放行快照、无占位行），断言按期间列表可达、导出「授权」格为
     对应句子且不是 `Not required (trusted scope)`，整页仍 0 内部名。

## 读数（第一轮：到期行）

- 定向单测：`audit-export-vocabulary.spec.ts` + `audit-answers.service.spec.ts` **25/25**。
- `npx jest src/governance-shared src/maintenance-tasks`：**40 套通过 / 1 套跳过**（pg-snapshot 需活 PG）/
  **584 例通过**（3 例跳过）。
- e2e `test/audit-six-answers.e2e-spec.ts`：**10/10**（含新增 1 例）。
- 改动文件严格 eslint（不加 `--fix`）：**0 error**。
- 根 `KEELBASE_JAVA_REPO=D:/Rain6fish/KeelBase4J npm run check:all`：**36/36**（59.0s）。
- 变异两处，均转红，已还原：
  1. 删掉 `productAuthorizationLabel` 里的派生分支 ⇒ 定向两套 **2 failed**。
  2. 调用点把 `row.action === 'tool_confirmation' && row.outcome === 'timeout'` 放宽成只判 `action`
     ⇒ 已裁决的确认行用例 **1 failed**（证明「其余行一字不动」有断言守着）。

## 第二轮（同日）：同形的两个 `tool_call` 形状

用户裁「接着处理」后，把同一误读的另外两个形状一并修掉（**同一分支，未另开**）：

- `tool_call` + `outcome='not_executed'`（对话内 60s 窗口关闭 / run 级超时回放）⇒
  `Window expired without a decision`（与到期行同一句）。
- `tool_call` + `outcome='declined'`（本人在对话内拒绝 / run 级整批拒绝回放）⇒
  `Declined by the operator`（与联表路径对 `declined` 确认同一句）。

事实边界（已核代码）：这两个 outcome 只由对话路径写出 —— `ai.service.ts` 的 `unconfirmed`
（`declined` / `timeout`，后者在 `tool-call-audit.ts` 落成 `not_executed`）。R4 第二人拒绝**不**写
`tool_call` 行（只写批准人自己的 `tool_confirmation`），故 `tool_call + declined` 的裁决人一定就是
该行的用户本人 ⇒ 「the operator」成立，未点名。

**有意不推导**：`tool_call` + `pending`（R4 待批行）。单凭这一行分不清「仍在等」与「此后已被裁决」
（裁决写在另一行；若已批准执行，占位行会经联表作答），故维持原读法，不去猜。

实现上把第一轮的 `expiredWithoutDecision?: boolean` 换成
`endedWithoutExecution?: 'expired' | 'declined' | null`（一个字段说两种收场），调用点改为
`confirmationEnding(row)` 一个小函数。

补充读数（第二轮）：定向两套 **25/25**；`src/governance-shared src/maintenance-tasks` **40 套 / 584 例**；
e2e `audit-six-answers` **10/10**（该用例扩成三种形状）；改动文件严格 eslint 0；根 `check:all`
**36/36**（47.4s）。变异两处已还原：删 `not_executed` 分支 ⇒ 1 failed；把 `declined` 分支放宽成只判
`action` ⇒ 3 failed（`executed` / `pending` 对照行转红）。

## 第三轮（同日）：裁决行点名签署人

用户再裁「接着处理」后，把 `tool_confirmation` 行的 `approved` / `declined` 补上：

- 行自己的 `outcome` 说批准或拒绝，`username` 快照说谁签的（对话路径由 `AuditService.log` 从请求级
  actor 上下文补，R4 批准人行显式传）⇒ 授权格答 `Approved by <name>` / `Declined by <name>`。
- 姓名快照缺失时仍说出结局：`Approved (decider name not recorded)` /
  `Declined (decider name not recorded)`，不把结局丢掉、也不填空。
- **不说角色**：这一行不记裁决人是操作人本人还是第二个人（`detail` 形状、`tool`、`conversationId` 都一样；
  R4 的批准人也写在操作人的会话里）。只有**调用行**的联表答案能凭确认上的 `approverId` 分辨
  （`Confirmed by X` vs `Approved by X`）。故裁决格点名到人即止，文档里写明这一点。
- **`pending` 仍不推导**：R4 待批的 `tool_confirmation` 行与「此后已被第二人裁决」在这一行上分辨不了
  （裁决另写一行），维持原读法。

读数（第三轮）：定向两套 **27/27**；`src/governance-shared src/maintenance-tasks` **40 套 / 586 例**；
e2e `audit-six-answers` **10/10**（新增 10:18 批准行，断言 `Approved by u1_user`）；改动文件严格
eslint 0；根 `check:all` **36/36**（38.2s）。变异两处已还原：删 `decidedBy` 分支 ⇒ 3 failed；
`decisionRecord` 不再读 `username` ⇒ 2 failed。

## 未做 / 相邻发现（留给用户裁）

1. **到期行的「结果」格仍读 `Failed`**（R-8 相邻发现 1）：已由同伴会话
   「到期行结果格读作 Failed」（`zealous-lehmann-1ce008`）处理，本会话**未碰** `explainState` /
   结果词映射，避免撞车。
2. **`tool_confirmation` + `pending` 的授权格**：仍维持原读法（`Not recorded`）。它可能是仍在等第二人
   批准，也可能此后已被裁决 —— 裁决另写一行，故这一行上分辨不了。要让这一格回答「还在等」，需要在
   写入侧给它一个可联表的引用（例如把确认 token 落到行上），属 schema/写入侧改动。
3. **导出把 `Not required (trusted scope)` 当作「`authorization` 是 JSON 对象」的通用答案**：这个映射对
   任何带放行快照的行都成立，语义偏窄。收敛它需要先定义「放行快照回答什么」，属于读面语义设计。
4. **同一事实可能出现在两行、用不同的词**：本人确认时，调用行答 `Confirmed by <name>`（联表），裁决行答
   `Approved by <name>`（本行）。两句都为真、且都各自只说自己知道的事；文档里已写明裁决行不声称角色，
   但一份 CSV 里同时出现这两行时，读者仍需知道它们描述的是同一次确认。是否要统一措辞，留用户裁。
5. 三份报表（`/audit/action-report`、签名包、证据根）与本次改动无关，未动。
