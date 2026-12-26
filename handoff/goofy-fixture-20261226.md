# goofy-swanson 并入准备 · 夹具补 63 条并跑绿（2026-12-26）

- 源分支：`claude/goofy-swanson-c0edae`（tip `b4af61b5`，B6 / RISK-A 动作面）。
- 准备分支：`claude/goofy-merge-1226`（worktree `D:/Rain6fish/tmp/goofy-merge`），已 `git rebase main`（`8326d94b`）干净落地，**无冲突**（两个新文件 main 都没有，纯新增）。
- 范围：只改夹具一条文件 + 本交接件；**未改运行时、未改契约、未合并、未推送**。
- 认领：认领表 §3 `:1782` B6 行 2026-12-10 已注销（当时「不合 main」是派工范围限制）；本次开工前查过表上无别的在跑会话碰这个分支。

## 结论：**可合**

补 2 条夹具后 6/6 绿，反向证成立，61 条旧工具零漂移。合并命令见文末（未执行）。

## 补的两条（值全部读自实跑注册表，不手写猜）

做法：临时 spec 起真 DI（`createTestApp`）后 dump `ToolRegistry` 的实跑面 → 填夹具 → 删临时 spec。实跑 `count=63`。

| 字段 | `create_site_visit_request` | `query_site_visit_requests` |
|---|---|---|
| class | `CreateSiteVisitRequestTool` | `QuerySiteVisitRequestsTool` |
| file | `src/ai/tools/create-site_visit_requests.tool.ts` | `src/ai/tools/query-site_visit_requests.tool.ts` |
| riskLevel | `R3`（工具类显式声明） | `R1`（未声明 ⇒ `resolveRiskLevel` 按非确认写派生） |
| riskStrategy | `confirmation` | `auto` |
| requiresConfirmation | `true` | `false` |
| requiresApproval | `false`（=`risk==='R4'` 派生） | `false` |
| revokeClass | `local_compensate`（未显式声明 ⇒ 确认写派生） | `none` |
| adminOnly | `false` | `false` |
| requireVerifiedEmail | `true` | `false` |
| featureFlag | `null` | `null` |

夹具 `count` 同步 61 → 63，两条按名称序插在 `create_report`/`create_supplier` 与 `query_reports`/`query_suppliers` 之间。

## 读数

1. **补前基线**（rebase 后原样跑）：`1 failed, 5 passed` —— 唯一红的是集合对拍，`missingFromFixture: ["create_site_visit_request","query_site_visit_requests"]`，其余 5 条断言已绿（说明 61 条旧工具当时就对得上）。
2. **补后**：`6/6 绿`（`PASS test/governed-action-surface.e2e-spec.ts`）。
3. **反向证**：把 `create_site_visit_request.file` 改成 `create-site_visit_request.tool.ts`（少一个 s）⇒ 两条断言变红：
   - `每条动作的风险级 / 确认 / 审批 / 撤销档 / 权限元数据逐项一致`
   - `实现入口可核：清单里的文件存在，且确实导出该工具类`（报 `does not exist`）

   其余 4 条不受影响；复原后回到 6/6。⇒ 夹具不是自说自话，file 漂移确实会被抓。
4. **相邻闸**：`ai-tool-metadata.e2e-spec.ts` 一并跑，两套合计 `11 passed`，新增工具不影响既有元数据闸。
5. **61 条零漂移（脚本核）**：把实跑面与夹具逐条按 10 字段对拍 —— `missing=0 / drift=0`，`extra-in-live` 恰为上面两条；再逐条核 `file` 存在且文件内确有 `export class <class>` ⇒ `0` 问题。

## 合并命令（父会话执行，本会话不执行）

```bash
git -C D:/Rain6fish/KeelBase merge --no-ff claude/goofy-merge-1226 \
  -m "merge(b6): land the governed action surface inventory at 63 tools — 并入 B6 动作面清单（63 工具）"
```

合并后建议补跑一次同一套件确认落点；推送与 tag 不在本件范围。

## 操作记录

- rebase：`git rebase main`（1/1，成功）。
- 实跑：`npx jest --config test/jest-e2e.json test/governed-action-surface.e2e-spec.ts`（真 DI + 临时 sqlite，约 7–70 秒）；反向证两次跑；复原后复跑。
- 依赖：本 worktree 未 `npm ci`，以 junction 复用主检出 `Server-NestJS/node_modules`（`package.json`/`package-lock.json` 与 main 零 diff）。
- 未推送、未合并、未打 tag、未删分支。
