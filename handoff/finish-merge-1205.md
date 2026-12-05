# Merge of the two 12-04 local branches — 2026-12-05 / 12-04 两条本地分支的合并 —— 2026-12-05

## English

### What was merged

Main started at `27279aef` (pre-merge tip, contains R-15). Both branches were based on `b1973879`, older
than the current tip; merged in this order with `--no-ff`, straight onto local `main`:

| Branch | Branch tip | Merge commit | Files |
|---|---|---|---|
| `claude/r14-console-1204` | `809197ad` | **`ae7e76fe`** | 6, +565/−2 (`Web-Admin-Vue` only) |
| `claude/delivery-bootstrap-1204` | `f0c01910` | **`7a053199`** | 3, +1397 (`scripts/` + `handoff/`) |

The merged range `27279aef..7a053199` touches 9 files (1,962 insertions, 2 deletions) and **no**
`Server-NestJS` file: neither branch carries a backend or migration change.

### Conflicts

None. `main` had changed nothing under `Web-Admin-Vue` or `scripts` since `b1973879`, so both merges
applied by the `ort` strategy with no manual resolution.

### Regression readings

- **Unit suite** (`Server-NestJS`, `jest --forceExit`): `459 of 460` suites passed (1 skipped);
  **4,399 passed / 3 skipped / 4,402 total, 0 failed**, exit 0, 31.7 s.
  The R-15 merge-tree record read 4,388 passed; the +11 difference predates this merge — the merged
  range changes no server file (checked with `git diff --stat 27279aef..HEAD -- Server-NestJS`, empty),
  so it is drift already present at `27279aef`, not something these merges introduced.
- **Static gates** (`npm run check:all` at the repo root): **36/36 passed (68.4 s)**, exit 0. It ran
  concurrently with the jest suite, which likely inflated the wall time against the 38–43 s recorded
  earlier on an idle machine; every gate is green.
- **`scripts/delivery-bootstrap.test.mjs`** (the newly merged script's own `node --test` suite):
  **28/28 passed**, 0.76 s.
- **`git diff --check 27279aef..HEAD`**: clean (exit 0).

### Follow-up: a stale e2e expectation (commit `b40e5052`)

After the merges and the handoff commit, a sibling session pointed out a stale expectation in
`Server-NestJS/test/audit-six-answers.e2e-spec.ts`. It is not caused by these merges (the merged
range touches no `Server-NestJS` file, and the working tree was clean right after `e59f608c`): the
spec still listed the pre-R-15 result strings, while `audit-export-vocabulary.ts:271` — added by
`a7adcf63` (R-15 use points, 2026-12-04 23:38) — appends `; warrant: not recorded (this row predates
the statement)` to release rows with no frozen statement. The unit specs already expected the suffix;
only this e2e file had not followed. The file's mtime (10:01:44) is after this session's commit
(10:00:12), so the working-tree edit arrived later.

Committed on its own as `b40e5052` (2 insertions / 2 deletions, one file). Re-run on the clean tree:
the two affected unit specs (`audit-answers.service.spec.ts`, `audit-export-vocabulary.spec.ts`)
**30/30 passed**, and the affected e2e spec **9/9 passed** (7.3 s). `git status` afterwards shows only
the untracked `handoff/push-preflight-1130.md`.

### Not done / not verified

- **Nothing pushed, no tag.** The two merge commits and the follow-up are local on `main`; the
  nightly 19:05 push will carry them if it runs as scheduled.
- **No branches or worktrees removed.** Both source branches and their worktrees are untouched.
- **No Docker was run**, per the work-hours guard and the task boundary: e2e, Postgres migration
  consistency and the delivery four-step rehearsal are not part of this regression and were not rerun.
- **Front-end tests not rerun here.** The R-14 console change was verified by the sibling session
  (targeted 33/33, full suite 586/8, typecheck and build clean); this merge adds its files without
  conflict and changes no other front-end file.
- `handoff/push-preflight-1130.md` was left untouched (untracked, not part of this work).

---

## 中文

### 合并了什么

main 起点 `27279aef`（合并前尖端，含 R-15）。两条分支都基于 `b1973879`，比当前尖端旧；按下列顺序以
`--no-ff` 直接合入本地 `main`：

| 分支 | 分支尖端 | 合并提交 | 文件 |
|---|---|---|---|
| `claude/r14-console-1204` | `809197ad` | **`ae7e76fe`** | 6 个，+565/−2（仅 `Web-Admin-Vue`） |
| `claude/delivery-bootstrap-1204` | `f0c01910` | **`7a053199`** | 3 个，+1397（`scripts/` + `handoff/`） |

合并区间 `27279aef..7a053199` 共动 9 个文件（1,962 增、2 删），**没有**任何 `Server-NestJS` 文件：
两条分支都不含后端或迁移改动。

### 冲突

无。`main` 自 `b1973879` 以来未改 `Web-Admin-Vue` 或 `scripts` 下的任何文件，两次合并都由 `ort`
strategy 直接完成，没有手工解冲突。

### 回归读数

- **单测套件**（`Server-NestJS`，`jest --forceExit`）：`459 / 460` 套件通过（1 跳过）；**4,399 过 /
  3 跳过 / 共 4,402，0 失败**，exit 0，31.7 秒。R-15 的合并树记录是 4,388 过；多出的 11 例早于本次合并
  —— 合并区间没有改任何服务端文件（`git diff --stat 27279aef..HEAD -- Server-NestJS` 为空），所以那是
  `27279aef` 上已存在的漂移，不是这两次合并带来的。
- **静态门禁**（仓根 `npm run check:all`）：**36/36 全过（68.4 秒）**，exit 0。它与 jest 套件并行跑，
  墙钟大概率因此比之前空闲机器上的 38–43 秒偏高；每一道门都是绿。
- **`scripts/delivery-bootstrap.test.mjs`**（新并入脚本自己的 `node --test` 套件）：**28/28 通过**，
  0.76 秒。
- **`git diff --check 27279aef..HEAD`**：干净（exit 0）。

### 后续：一处过期的 e2e 期望（提交 `b40e5052`）

合并与交接件提交之后，另一会话指出 `Server-NestJS/test/audit-six-answers.e2e-spec.ts` 有一处过期期望。
它不是本次合并造成的（合并区间未碰任何 `Server-NestJS` 文件，且 `e59f608c` 之后工作树是干净的）：该用例
仍写着 R-15 之前的结果串，而 `audit-export-vocabulary.ts:271` —— 由 `a7adcf63`（R-15 使用点，
2026-12-04 23:38）引入 —— 会给没有冻结陈述的释放行追加
「; warrant: not recorded (this row predates the statement)」。单测早已按该后缀断言，只有这份 e2e 没跟上。
文件 mtime（10:01:44）晚于本会话的提交（10:00:12），这处工作树改动是之后才出现的。

单独提交为 `b40e5052`（2 增 / 2 删，一个文件）。干净树复跑：两份受影响的单测
（`audit-answers.service.spec.ts`、`audit-export-vocabulary.spec.ts`）**30/30 通过**；受影响的 e2e
用例 **9/9 通过**（7.3 秒）。之后 `git status` 只剩未跟踪的 `handoff/push-preflight-1130.md`。

### 未做 / 未核验

- **未推送、未打 tag。** 两笔合并提交与这次补提交只在本地 `main`；19:05 的定时推送若按计划执行会把它们带走。
- **未删除任何分支或 worktree。** 两条源分支及其 worktree 原样保留。
- **未跑 Docker**（工作时段守卫与任务边界）：e2e、Postgres 迁移一致性与交付四步彩排不属于本轮回归，
  未复跑。
- **前端测试未在本会话复跑。** R-14 管理台改动由子会话验证过（定向 33/33、全量 586/8、typecheck 与
  构建均干净）；本次合并无冲突地并入其文件，未改其它前端文件。
- `handoff/push-preflight-1130.md` 未动（未跟踪，不属于本次工作）。
