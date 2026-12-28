# 未进 main 分支内容评估 · `claude/goofy-swanson-c0edae`（B6 / RISK-A 动作面）

日期：2026-12-26 ｜ 性质：**只读评估**，未改代码、未提交、未推送、未合并、未删分支。

> 选取口径：按提交时间倒序，这是 `jolly-lumiere-1f0347`（12-12）之后最新的一条未合分支（12-11）。

## 结论

- **是什么**：审计发现 B6 / RISK-A 的落地——用一份机器可读夹具（61 个内置工具 × 10 个字段）
  + 一个 6 条断言的 e2e 把「受治理动作面」变成可枚举、可对拍的东西；1 个提交、2 个新文件、+1021 行，
  不改运行时、不改契约。
- **是否重复**：**不重复，是 main 里没有的能力**。main 的 `ai-tool-metadata.e2e-spec.ts` +
  `TOOL_METADATA` 只钉「标签 + 业务事件」；没有对风险级 / 确认 / 审批 / 撤销档 / 权限元数据 /
  实现文件的跨工具对拍。
- **推荐**：**保留待用并建议并入**。并入只差一步：夹具补 2 条（12-11 后新增的两个 site_visit 工具），
  然后跑绿。不建议丢弃——丢了 B6 就退回「押注」。

## 事实读数

| 项 | 读数 |
|---|---|
| 分支 tip / 提交日期 | `b4af61b5` / 2026-12-11 |
| base | `489054ad`（相对 main 落后 270） |
| 变更 | `Server-NestJS/test/fixtures/governed-action-surface.json`（809 行）· `test/governed-action-surface.e2e-spec.ts`（212 行） |
| worktree / archive tag | 无 / 无 |
| 认领表 §3 | `:1782` B6 行 **✅ 已注销（2026-12-10）**，当时派工约束是「不推送、不合 main」——是范围限制，不是否决 |
| 原始交接件 | `D:/Rain6fish/handoff/b6-surface-enum-1210.md`：6/6 绿、全量 e2e 4 片 51 套件 / 492 用例绿、两次反向证伪 |

## 六条断言覆盖什么（main 没有）

1. 清单非空且计数自洽（防真空断言）。
2. 运行时注册集合 == 清单集合（多一条 / 少一条都红）。
3. 每条动作的**风险级 / 是否需确认 / 审批档 / 撤销档 / adminOnly / 需验证邮箱 / 特性开关**逐项一致。
4. 实现入口可核：清单里的文件存在，且确实导出该工具类。
5. 清单内部自洽：风险级 → 策略映射、确认/审批档与风险级相符。
6. R5 阻断工具不得要求确认（确认永远执行不到它）。

对照 main：`TOOL_METADATA` 只有 `label` / `event` / `external` 三个字段，
`governance-binding.spec.ts` 只钉策略枚举与协议语料，二者都不逐工具覆盖风险与确认面。

## 并入需要什么（已静态核过）

1. **夹具补 2 条**（main 当前 63 个非 external 工具，夹具 61 条；差集正好是两个 site_visit 工具）：
   - `create_site_visit_request`：`CreateSiteVisitRequestTool`，`src/ai/tools/create-site_visit_requests.tool.ts`，
     `riskLevel R3`、`requiresConfirmation true`、`permissions.requireVerifiedEmail true`；`requiresApproval` 派生为 false。
   - `query_site_visit_requests`：`QuerySiteVisitRequestsTool`，`src/ai/tools/query-site_visit_requests.tool.ts`，
     未声明风险级 ⇒ 派生 R1 / 不需确认。
   - `revokeClass` 由 `resolveRevokeClass` 运行时派生，**应按实跑读数填**，不要手猜。
2. **旧 61 条仍然对得上**：逐条核过——61 个 `file` 在 main 全部存在、61 个类名全部在对应文件里；
   自 `489054ad` 以来这 61 个文件的元数据字段（风险级/确认/审批/撤销/权限/文件名）**零改动**（逐文件 diff 核过）。
3. **无冲突**：两个文件在 main 都不存在，属纯新增。
4. **跑绿**：`npx jest --config test/jest-e2e.json test/governed-action-surface.e2e-spec.ts`；它起真 DI（临时 sqlite），
   不需要 Docker 栈，进 e2e 分片后约 20–30 秒。
5. 维护成本（已由原作者写明并接受）：新增/删除内置工具后夹具必须同步，否则红——这正是要的断言。
   可顺带加一个「按注册表重写夹具」的小脚本，但不是并入的前提。

## 反向判据：若「丢弃」，会损失什么

- 丢掉**唯一**一道跨工具的动作面对拍：成员集合、风险级、确认/审批档、权限元数据、实现文件。
- 审计发现 B6 / RISK-A 退回原状（「我们知道有哪些动作」的口头声明），main 的元数据闸补不上这一块。
- 因此**不建议丢弃**；合并成本只是两条夹具 + 一次跑绿。

## 操作记录

- 只读：`git log/diff/merge-base/rev-list/worktree/tag`、`git grep`；读 `tool.interface.ts`、
  `tool-registry.ts`、`tool-metadata.ts`、`ai-tool-metadata.e2e-spec.ts`、`governance-binding.spec.ts`、
  分支的两份新文件、B6 原始交接件、认领表 `:1782`。
- 静态核过：61 条 `file`/`class` 在 main 均存在；61 个文件的元数据字段自 12-11 起无改动；
  当前工具集 = 63（夹具 + 2）。
- 未跑该 e2e（结论不依赖它；若并入须先跑绿）、未提交、未推送、未合并、未删分支。
- 交接件在 `KeelBase-Private/handoff/` 有同名副本（内容一致）。
