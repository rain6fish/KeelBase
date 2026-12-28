# BL-136 两账号分支内容评估（`claude/bl136-two-account-1225`）

日期：2026-12-26 ｜ 性质：**只读评估**，未改代码、未提交、未推送、未合并、未删分支。

## 结论

- **是什么**：一次独立重写的「两账号 + 真库 + 工具本身」e2e，1 个提交（`0888389b`）、1 个新文件
  `Server-NestJS/test/tool-scope-two-account.e2e-spec.ts`，123 行、3 条用例。
- **是否重复**：**完全重复**。3 条断言逐条能在 main 找到同义或更强的覆盖；main 另有 4 类它没有的用例。
- **推荐**：**不并入**；分支按既有约定**留着**，将来确需清理时先留档分支名 @ 提交号。

## 事实读数

| 项 | 读数 |
|---|---|
| 分支 base | `1ead5d10`（12-25 晚 main） |
| 相对 main | 领先 1 个提交、落后 12 个提交 |
| 变更 | 仅 1 个文件，+123 / −0 |
| 文件 | `Server-NestJS/test/tool-scope-two-account.e2e-spec.ts` |
| 入口 | `ToolRegistry.getTool(name).execute(args, String(userId))` 直调（不经 HTTP） |
| 数据 | 两个账号经公开端点各建一条标签、一个客户 |
| 认领表 §3 | **无 BL-136 行、无 two-account 行**（未被认领；该分支自身也未登记认领行） |
| worktree | `D:/Rain6fish/tmp/keelbase-bl136-1225`，评估前后 `status --porcelain` 均为空 |
| 实跑 | 该文件 `3 passed / 3 total`（套件 68.7s，库落 `os.tmpdir()` 按 pid 隔离） |

## 为什么会出现两份：并行撞车，不是抄袭

- 12-25 13:0x 另一会话在分支 `claude/bl136-scope-1225` 写下 `query-tool-scope.e2e-spec.ts`（6 例）。
- 该分支于 `0aeec7e4`（12-25 23:37:45）并入 main；`950720c3` 随后又补了放宽方向 6 例。
- 目标分支的 base `1ead5d10` **不含**该次合并，提交时间戳 23:37:06 与其相差 39 秒（钩子映射后读数）。
  即：两方在同一个缺口上各补了一遍，目标落后一个合并。

## 逐条覆盖比对

| 目标用例（行号） | main 中的对应覆盖 | 判定 |
|---|---|---|
| `query_tags` 带敌意参数 ⇒ 只回自己（:87） | `query-tool-scope.e2e-spec.ts:122`，同载荷 `{userId, orgId, tenantId:'evil-tenant', role:'admin'}`（:53） | 等价 |
| `query_customers` 带敌意参数 ⇒ 只回自己（:97） | 同文件 `:130`；`query-tool-scope-widening.e2e-spec.ts:172` | 等价 |
| 对方账号看到自己的行、看不到第一个账号的（:108） | `widening:159`（C 只回自己的事件）、`widening:191`（C 只回自己的客户），均为**第二账号的正面断言** | 同义 |

main 另有、目标没有的部分：
`query_notes` 越权（`:138`）、`query_org_members` 伪组织 id 仍读本组织（`:146`）、
无组织账号 C 被拒（`:160`）、**审计归因**记在调用者名下（`:169`）、
放宽/收紧方向（`widening:181/200`）、三账号结构（A、B 同组织 / C 无组织）。

## 为什么「直调工具」不比 main 的「经 MCP 端点」更严

`ToolExposureService.executeToolForExternal`（`src/ai/tools/tool-exposure.service.ts:192-205`）
把 `args` **原样**交给 `toolRegistry.execute(toolName, args, userId)`，`userId` 取自 JWT。
所以两条路径在工具内部是同一段代码；经 MCP 的那条还额外经过权限门控与审计写入。
目标分支的直调反而**少**了两层，不构成新增覆盖。

## 反向判据：若「丢弃」，凭什么说没有能力损失

1. **同载荷、同代码路径**：敌意字段完全一致；`args` 在 MCP 层不被清洗（源码如上），
   直调与经端点落到同一个 `tool.execute`。
2. **覆盖面是超集**：main 的 `query-tool-scope` 6 例 + `widening` 6 例，覆盖 3 个账号、6 个工具面；
   目标只有 2 个账号、2 个工具面、3 例。
3. **变异证伪已在 main 的用例上做过并有记录**（12-25 笔记）：把 `query_tags` 改成读 `args.userId`
   ⇒ 仅第 1 例红；让 `query_org_members` 采信 `args.orgId` ⇒ 仅第 4 例红；复原后全绿。
   目标声称能抓的那类缺陷，main 的用例已经证明抓得到。
4. **目标唯一的「独有」断言不具判别力**：第 3 例（对方账号看到自己的行）。main 已断言 A 侧
   `toContain(own)` + `not.toContain(other)`——能骗过这一对的缺陷必须恰好「只给 A 对、只给 B 错」，
   没有现实机制；且 `widening` 已用 C 账号正面断言了第二个账号看到自己的行（EVENT_C / CUST_C）。
5. **成本**：并入后 CI 多一个 ~60–70s 的 e2e 套件，新增判别断言数为 **0**。

## 若将来仍要并入（仅供参考，本次不执行）

- 无命名冲突，`testRegex ".e2e-spec.ts$"` 会自动纳入 CI；文件本身 3/3 绿。
- 唯一小瑕疵：`ds`（`DataSource`）声明并赋值后未使用，ESLint `no-unused-vars` 仅 warn，不挡门。
- 更合适的用法是把它当「极简两账号冒烟骨架」：不依赖 org/roles/管理员，起一次 app 即可。
  但当前没有这个需要，留着分支即可。

## 操作记录

- 只读：`git log/diff/ls-tree/merge-base/rev-list`、`grep`；读源码 `mcp.controller.ts`、`tool-exposure.service.ts`。
- 唯一一次执行：在 `D:/Rain6fish/tmp/keelbase-bl136-1225/Server-NestJS` 跑
  `jest --config ./test/jest-e2e.json --forceExit test/tool-scope-two-account.e2e-spec.ts`
  （测试库落 `os.tmpdir()`、按 pid 隔离；跑完 `status --porcelain` 仍为空）。
- 本件在 `KeelBase-Private/handoff/` 另有同名副本（内容一致）；私库写锁一度被其它会话持有，
  副本在空档补写。
