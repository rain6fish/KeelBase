# 到期行的「授权」格说出「窗口到期、无人裁决」（2026-11-27）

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
   - `AuthorizationFacts` 新增 `expiredWithoutDecision?: boolean`（双语说明：到期确认通常到不了确认行）。
   - `productAuthorizationLabel` 在确认行分支之后、`denied` / `allowed` 之前：
     `if (facts.expiredWithoutDecision) return 'Window expired without a decision';`
2. **调用点** `audit-answers.service.ts` 的 `_answer`：
   `expiredWithoutDecision: row.action === 'tool_confirmation' && row.outcome === 'timeout'`。
   只读 `outcome` **列**，不解析 `detail`（历史行 `outcome` 为空时保持原读法，fail-closed）。
3. **文档** `docs/audit-object-search.spec.md`
   - §2 六问表格第 5 行（中英各一处）补上「到期形状由行自己的 `action` + `outcome` 说出」。
   - §2 新增两段（英文一段、中文一段）：为什么联表到不了、为什么放行快照不能当授权答案、
     为什么与联表路径同句、联表存在时仍以联表为准。
4. **测试**
   - `audit-export-vocabulary.spec.ts`：到期事实 ⇒ 该句且不是 `Not required`；带联表确认时联表答案优先
     （`Confirmed by alice`）；没有该事实的行维持既读法（`Not required` / `Refused`）。
   - `audit-answers.service.spec.ts`：到期行（带放行快照、无占位行）⇒ `Window expired without a decision`；
     普通 `tool_call` 行（同快照）⇒ 仍 `Not required (trusted scope)`；已裁决的 `tool_confirmation` 行
     （`approved`）⇒ 一字不动。
   - `test/audit-six-answers.e2e-spec.ts`（真 DI + 真库）：新增到期行夹具（10:15，带放行快照、无占位行），
     断言按期间列表可达、导出「授权」格为该句且不是 `Not required (trusted scope)`，整页仍 0 内部名。

## 读数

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

## 未做 / 相邻发现（留给用户裁）

1. **到期行的「结果」格仍读 `Failed`**（R-8 相邻发现 1，未修）：到期行 `outcome='timeout'` 不在
   `REJECTED_OUTCOMES` 里，`explainState` 落到 `isError` 兜底 ⇒ `failed`。真正该说的是 `not_executed`
   （契约 v1.15.0 为「确认窗口到期、无人裁决」新增的词）。这属于共享推导的口径变更，影响面另算。
2. **`tool_call` 行上同类的「放行快照被读成 `Not required`」**：一次确认被拒（`declined`）或窗口到期
   （`not_executed`）的 `tool_call` 行同样没有占位行，却带着放行快照（`ai.service.ts` 在
   `unconfirmed` / `pendingApproval` 时也写快照）⇒ 授权格同样答 `Not required (trusted scope)`。
   同一形状、同一误读，但动作不是 `tool_confirmation`，本任务明确只改到期形状，故未动。
3. **`tool_confirmation` 行上 `approved` 的授权格**：没有占位行，仍读 `Not required (trusted scope)`；
   严格说它应说「本人（或第二人）已确认」。本任务要求「其余行一字不动」，未动。
4. **导出把 `Not required (trusted scope)` 当作「`authorization` 是 JSON 对象」的通用答案**：这个映射对
   任何带放行快照的行都成立，语义偏窄；上面 2、3 是同一根源。收敛它需要先定义「放行快照回答什么」，
   属于读面语义设计，不是本切片的一行改动。
5. 三份报表（`/audit/action-report`、签名包、证据根）与本次改动无关，未动。
