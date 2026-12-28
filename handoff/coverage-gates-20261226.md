# 覆盖率与安全分档门复跑（2026-12-26）

## 一、时点与对象

- 复跑对象：`KeelBase` 主仓 `main` @ `6c0debd7`（工作树干净；仅 `handoff/` 新增件与 `node_modules.stale-20261226/` 为未跟踪）。
- 本地复跑：`D:/Rain6fish/KeelBase/Server-NestJS` `npm run test:cov`（jest --coverage + `check-security-coverage.mjs`），
  日志 `side-session-notes/local_33c8bc6a-…/cov-run-20261226.log`。结果：493/494 套件通过（1 跳过 = PG 快照套件，无 PG 时按设计整套跳过）、
  4847 通过 / 3 跳过，exit 0。
- CI 对照：同一提交 run `51909597009`（2026-12-26 14:32 CST，40/40 全绿）。
- 认领表核对：`KeelBase-Private/notes/会话认领约定.md` §3 无覆盖率/安全分档门条目在跑；
  本条为只读复跑（复核不构成认领），未登记、未改代码、未推送。

## 二、全局四项（jest coverageThreshold）

阈值：statements ≥86 / branches ≥72 / functions ≥81 / lines ≥86。

| 取数点 | statements | branches | functions | lines |
|---|---|---|---|---|
| 阈值 | 86 | 72 | 81 | 86 |
| 本地复跑（6c0debd7） | 95.32 | 80.86 | 91.64 | 96.54 |
| CI 同提交 51909597009 | 95.32 | 80.92 | 91.64 | 96.54 |
| CI 合并前 51876896098（8326d94b，12-26 09:23 CST） | 95.31 | 80.88 | 91.64 | 96.53 |
| CI 更早绿基线 51775234728（fb4a41a6，12-25 19:08 CST） | 95.31 | 80.88 | 91.64 | 96.53 |

- 与合并前基线差：statements **+0.01**、branches **+0.04**、functions **±0**、lines **+0.01**；
  用例数 4834 → 4847（+13），套件数不变（493/494，跳过 1）。
- 判读：本批合并**没有拉低**覆盖，四项均高于阈值，最小余量为 branches 8.86 点（80.86−72）。
- 本地与 CI 的 branches 差 0.06 点：套件/用例数完全相同，差异来自本机 node 24.22.2 vs CI node 22
  的执行环境条件分支（Windows vs Linux）；statements/functions/lines 两位小数完全一致，不构成回退。

## 三、安全模块分档门（statements ≥85）

| 档 | 本地复跑 | CI 同提交 | 合并前基线 | 余量 |
|---|---|---|---|---|
| auth | 97.0 | 97.0 | 97.0 | +12.0 |
| casl | 95.7 | 95.7 | 95.7 | +10.7 |
| operation-audit | 97.0 | 97.0 | 97.0 | +12.0 |
| ai-tools | 93.9 | 93.9 | 93.9 | +8.9 |
| governance | 96.5 | 96.5 | 96.5 | +11.5 |
| headless | 97.8 | 97.8 | 97.8 | +12.8 |

六档本地与 CI、合并前后**逐档一致**，全部 PASS，门控通过；并列最低为 ai-tools 93.9（余量 8.9 点）。
合并前基线 run `51876896098` 的六档读数与之完全相同，故无任何一档被本批合并稀释。

## 四、结论

1. 四项全局覆盖 95.32 / 80.86 / 91.64 / 96.54（本地），全部高于 86/72/81/86；较合并前基线只升不降。
2. 六个安全分档 97.0 / 95.7 / 97.0 / 93.9 / 96.5 / 97.8，全部 ≥85，与合并前逐档相同。
3. 无低于阈值项，无需归因；未排除任何文件，未使用 `--coverage=false`，未改代码、未提交、未推送。

## 五、可复现命令

```powershell
cd D:\Rain6fish\KeelBase\Server-NestJS
npm run test:cov
```

取 CI 读数：

```powershell
gh run view 51909597009 --log | Select-String "All files|PASS +[0-9.]+%"
```
