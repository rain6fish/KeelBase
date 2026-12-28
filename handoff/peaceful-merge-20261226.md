# peaceful-albattani 并入准备 · 2026-12-26

> 性质：**并入准备**。未合并、未推送、未改契约。分支 `claude/peaceful-merge-1226`
> （worktree `D:/Rain6fish/tmp/peaceful`，从 `claude/peaceful-albattani-ce49cf` = `397d9e97` 起）。
>
> **重要读数：并入在我准备期间已由父会话完成。** `main` 于 2026-12-26 11:28:48 出现合并提交
> `07156e60`（父 `80ec8421` + `397d9e97`），内容与本分支逐字节一致。以下记录的是并入准备的
> 过程与实测读数，可当作对那次合并的独立复核。

## 1. 结论

- **可合（且已合）。** 语义正确、测试与反向证都成立、改动面只在六问这条线。
- 无需再执行的合并命令（当时准备的命令）：
  `git -C D:/Rain6fish/KeelBase merge --no-ff claude/peaceful-merge-1226`
- 本分支与 `main` 逐字节一致（`git diff --stat main` 为空），**只作留档**，可直接删除。

## 2. rebase 与冲突

- 起点落后 main 约 **485 个提交**（rebase 时 main = `80ec8421`）。
- 3 个提交逐一 rebase，**只有 1 个文件冲突**：`docs/audit-object-search.spec.md`，
  英文、中文各一处（共 **2 个 hunk**）。评估件预估的另外 5 个文件均自动合并。
- 解冲突方式：**按并集**。main 在该位置新增的是「本次读法之前写下的行不回填」段（发起人列），
  分支新增的是「授权列由行自己说出已收场的确认」段 —— 两者主题不同、互不替代，故**两段都留**，
  main 段在前、分支段在后。
  - 第二个提交换掉了同一段（`expired` → `ended` 三形状版），按「分支的更新版取代分支自己的旧版」
    处理：保留 main 的「不回填」段，授权段用第二提交的新版。

## 3. rebase 后的两处必要修（main 的合并里同样做了）

| 处 | 为什么 | 怎么修 |
|---|---|---|
| `audit-answers.service.spec.ts` 第 389 行 | 分支写测试时用的是 `AUTOMATION_SOURCE`，main 已改名为 `AUDIT_SOURCE.AUTOMATION`（`../actor-context`）；不改则 `ReferenceError` | 改为 `AUDIT_SOURCE.AUTOMATION`，语义不变 |
| `audit-answers.service.ts` 两段 doc 注释顺序 | 第三提交把 `confirmationEnding` 的注释放到了 `decisionRecord` 之上（并集副作用），注释与函数错位 | 采用 main 合并树的排布（`decisionRecord` 在前、`confirmationEnding` 在后） |

词表一侧按**并集**保留，没有覆盖 main 的既有分支：`productAuthorizationLabel` 里
main 的「联表 `confirmation` → Approved by / Confirmed by / Declined by / Awaiting a decision /
Window expired」**整体不动**，分支的 `endedWithoutExecution`、`decidedBy` 两条派生**排在它之后、
`denied` / `allowed` 之前**。即：联表证据存在时仍以联表为准；`pending` 不推导；只有够不到
确认行的行才由行自身作答。

## 4. 测试读数（worktree `D:/Rain6fish/tmp/peaceful`，树 = main `07156e60`）

| 项 | 读数 |
|---|---|
| `audit-answers.service.spec.ts` + `audit-export-vocabulary.spec.ts` | **45/45 通过**（2 套） |
| `test/audit-six-answers.e2e-spec.ts`（单套真栈） | **11/11 通过**（14.6 s） |
| `tsc -p tsconfig.build.json --noEmit` | **exit 0** |

**反向证**：把 `endedWithoutExecution: confirmationEnding(row)` 去掉后
- 单测：`a confirmation that ended without executing answers the authorization cell itself`
  **红**（1 failed / 21 passed）；
- e2e：`a confirmation that ended without executing states its end in the authorization cell`
  **红**，断言输出 `Expected: "Window expired without a decision"` /
  `Received: "Not required (trusted scope)"` —— 正是评估件要求的「到期行重新读成 Not required」。
- 复原后两项均回绿。

## 5. 改动面（有无夹带）

`git diff --stat 80ec8421..main`（及本分支相对 `397d9e97` 的增量）共 **7 文件 +636/−2**，全部属六问这条线：

- `Server-NestJS/src/governance-shared/services/audit-export-vocabulary.ts`（+52）
- `Server-NestJS/src/governance-shared/services/audit-answers.service.ts`（+49）
- 两份对应 spec（+139 / +119）
- `Server-NestJS/test/audit-six-answers.e2e-spec.ts`（+101）
- `docs/audit-object-search.spec.md`（+40/−2）
- `handoff/expiry-auth-cell-1127.md`（分支本地交接件，+138，随合并带进 main）

无 schema、无迁移、无契约、无查询改动；无其它模块的顺带修改。

## 6. 未做 / 未验

- 未跑**全量**单测与 `test:e2e` 四分片（只跑了两套六问单测与该 e2e 套件，符合评估件的定向口径）。
- 未跑 lint、未跑覆盖率门禁。
- 未推送、未打 tag。
- 未验证预置运行容器/部署实例上的行为（纯派生 + 文案，无 schema，未涉及）。
