# R-10b: the Action Report carries explicit reading-kind buckets (2026-12-08)

- Worktree `.claude/worktrees/relaxed-snyder-5e14c6`, branch `claude/musing-wescoff-29bc74`, based on local `main` `bc613b96`.
- Commit `2bc8c553`. Not pushed, not merged, no tag; the contract repo and the private roadmap were not touched.
- The `specs/protocol` submodule was restored to the recorded pin `6b1059d` (v1.25.0) before the runs.

## Field and values

`GET /api/v1/audit/action-report` (and the embedded `report` in `/action-report/export`) now returns a top-level:

```json
"readingKinds": { "receipt": 0, "current_state": 0, "not_recorded": 0 }
```

- Population: the same scoped rows as `summary` (same `userId` / `since` / reader scope). Only `claim_release` rows that carry the off-chain `releaseLookups` column are classified; other actions never have a release reading.
- Classifier (`releaseReadingBucket`, beside `parseReleaseReadings`): the newest copied reading decides.
  - `askUnrecorded` (R-6b: the target answered, but this ask left no row) ⇒ `not_recorded`, even when older copies carry a kind — those describe earlier asks.
  - `latest = receipt` / `current_state` ⇒ that bucket.
  - `latest = unknown` (a copied reading with no declared kind) ⇒ `not_recorded`.
  - No reading at all (manual release, `count: 0`, empty copy), a refusal with no column, and an unreadable column ⇒ **no bucket**; the report does not guess.
- The section is a count, not an index, and is **not** in the evidence-package canonical. The export carries it inside `report`; no signature bytes change.
- The six-answer export and its vocabulary are unchanged; the report does not list individual readings.

## Contract dependency

- The contract repo is landing this as `schemas/v3/audit-action-report.schema.json` (v1.26.0), with the same field name and the same bucket semantics.
- **Pin `e60d10e`, not `55e24ba`.** `55e24ba` named the field `releaseReadingsByKind` and counted an empty copy as `not_recorded`; `e60d10e` (branch `claude/infallible-gould-0d4374`, local at the time of writing) renames it to `readingKinds` and sends a release with no usable newest reading into no bucket.
- Until the contract commit is published and this repo's `specs/protocol` pointer advances in the same batch, `npm run check:all` reports `check:semantic-single-source` red **by design** (the gate wants the contract move in the same commit). The PC-2 unit test allows exactly `readingKinds` under the pinned v2 schema and pins its shape; point it at v3 and drop the allowance when the pin moves.

## Readings

- Targeted: `npx jest src/governance-core/release-readings.spec.ts src/governance-shared/services/audit-evidence.service.spec.ts --runInBand` → **59/59 passed**.
- `npx jest src/governance-shared --runInBand` → **39 suites passed / 1 skipped; 614 tests passed / 3 skipped**, exit 0.
- Strict eslint on the changed backend files (`--max-warnings 0`, no `--fix`) → **0 problems**.
- `Web-Admin-Vue` `npm run typecheck` → pass (deps linked from the main checkout's `node_modules`).
- Full unit suite: `npm test` → **459 suites passed / 1 skipped** (the live-PG one); **4410 tests passed / 3 skipped**, exit 0, 34.4 s.
- Shape check against the contract's `e60d10e` v3 schema (ajv one-off, nothing written): a report carrying `readingKinds` validates; a report missing it, or one with a fourth bucket key, is rejected.
- `KEELBASE_JAVA_REPO=D:/Rain6fish/KeelBase4J npm run check:all` after the commit → **35/36**, 43.2 s: only `check:semantic-single-source` red (the contract pointer must advance in the same batch, see above); `check:contract-matrix` green (its earlier red during the dirty-tree run did not recur).

## Integration (2026-12-08)

- Branch `claude/r10b-integration-1208`, based on `bc613b96`; merge `760d5fc3` brings `2bc8c553` and `1647ce72`.
- Pin commit `dda0e4f7`: `specs/protocol` `6b1059d…` (v1.25.0) → `e60d10e…` (`v1.25.0-2-ge60d10e`). PC-2 now reads `schemas/v3/audit-action-report.schema.json` with no allowance.
- Gate fix `b0f420a3`: `check-contract-release-gate` identifies a parked capability by its declared fields, not its path. The v3 Action Report now carries `readingKinds`, so C3/C5 no longer claim the parked audit-membership capability; 7/7 gate tests pass.
- Readings: full unit suite **459 suites passed / 1 skipped, 4410 tests passed / 3 skipped**; `check:all` **34/36** (64.0 s). Reds: `check:contract-release-gate` **C1 only** (the pin is on no remote ref — the contract branch is local-only) and `check:java-vectors` (the Java snapshot lacks `v3/audit-action-report.schema.json` and its sample).
- Java snapshot: **done** — `KeelBase4J` `2622f60` on `main` (local), via `sync-vectors.sh --bump v1.26.0`; 258 files, no drift; `mvn test` **518 tests / 0 failures / 9 skipped**. `check:java-vectors` is green.
- Push order: push the contract tag `v1.26.0` first (both Java workflows now pin it); then push `KeelBase4J` main; then push this branch. CI cannot check out the pin until the tag is on the contract remote.

### Terminal verification (this branch, `b8761bdc`)

- `KEELBASE_JAVA_REPO=D:/Rain6fish/KeelBase4J npm run check:all` → **35/36** (229.3 s under load). Only red: `check:contract-release-gate` **C1** — `v1.26.0`/`e60d10e` are on no remote ref (contract `origin` and `gitee` mains are still `6b1059d`). C2–C5 pass; `check:semantic-single-source`, `check:java-vectors`, `check:contract-matrix` all green.
- Re-run at `6fa94c55` (before this note was appended) → **35/36** as well (813.7 s — the machine was saturated by another session's Java tests); still only C1.
- Pin resolves locally: `e60d10e` is a commit in the local contract repo (`main` = tag `v1.26.0`). The worktree submodule's `origin` is the main checkout's submodule dir (`D:/Rain6fish/KeelBase/Server-NestJS/specs/protocol`, itself pointing at GitHub), so a local C1 needs the tag fetched into that directory; in CI, C1 reads the real contract remote and passes once pushed.

### Merge plan into `main`

- Precondition 1: push contract `main` + tag `v1.26.0` to `origin`/`gitee` (cross-repo publish — needs the user's approval).
- Precondition 2: push `KeelBase4J` `main` (`2622f60`) — its two workflows now pin `v1.26.0`.
- Merge: `git merge --no-ff claude/r10b-integration-1208` on `main` (matches the repo's `merge(scope): …` style), or `--ff-only` if a linear main is preferred; the branch is a direct descendant of `bc613b96`, so both work.
- Expected after merge: `check:all` **36/36** once the contract tag is on the remote (C1 green); unit suite stays 4410 passed / 3 skipped.
- Files vs `main`: `CLAUDE.md`, `Server-NestJS/specs/protocol` (gitlink), `release-readings.ts` / `.spec.ts`, `audit-evidence.service.ts` / `.spec.ts`, `Web-Admin-Vue/src/types/audit.ts`, `handoff/r10b-action-report-kinds-1208.md`, `scripts/check-contract-release-gate.mjs` / `.test.mjs`.

---

# R-10b：Action Report 带上显式读数种类桶（2026-12-08）

- 工作树 `.claude/worktrees/relaxed-snyder-5e14c6`，分支 `claude/musing-wescoff-29bc74`，基于本地 `main` `bc613b96`。
- 提交 `2bc8c553`。未推送、未合 main、未打 tag；契约仓与私库路线图均未改。
- 运行前已把 `specs/protocol` 子模块复位到记录的 pin `6b1059d`（v1.25.0）。

## 字段与取值

`GET /api/v1/audit/action-report`（以及 `/action-report/export` 内嵌的 `report`）新增顶层：

```json
"readingKinds": { "receipt": 0, "current_state": 0, "not_recorded": 0 }
```

- 口径：与 `summary` 同一批按范围收窄的行（同一 `userId` / `since` / 读者范围）。只归类带链外 `releaseLookups` 列的 `claim_release` 行；其它动作没有释放读数。
- 分类器（`releaseReadingBucket`，与 `parseReleaseReadings` 放在一起）：最新拷贝读数说了算。
  - `askUnrecorded`（R-6b：目标答了、但这一次没留下读数行）⇒ `not_recorded`，即使更早的拷贝带种类 —— 那些描述的是更早的问次。
  - `latest = receipt` / `current_state` ⇒ 对应桶。
  - `latest = unknown`（有拷贝读数但未声明种类）⇒ `not_recorded`。
  - 完全没有读数（人工释放、`count: 0`、空拷贝）、没有该列的拒绝行、读不出的列 ⇒ **不进任何桶**；报表不猜。
- 本段是计数而非索引，且**不在**证据包 canonical 内。导出把它装在 `report` 里带走，签名字节不变。
- 六问导出与其词表未改；报表仍不列单次读数。

## 契约依赖

- 契约仓正以 `schemas/v3/audit-action-report.schema.json`（v1.26.0）落地，字段名与桶语义一致。
- **要 pin `e60d10e`，不要 pin `55e24ba`。** `55e24ba` 把字段叫 `releaseReadingsByKind`、并把空拷贝计为 `not_recorded`；`e60d10e`（分支 `claude/infallible-gould-0d4374`，写作时为本地提交）改名为 `readingKinds`，且最新读数不可用（没有拷贝或读不出）的释放不进任何桶。
- 在契约提交发布、且本仓 `specs/protocol` 指针同批前进之前，`npm run check:all` 的 `check:semantic-single-source` **按设计为红**（该门要求契约动作同批）。PC-2 单测在当前 pin 的 v2 schema 下只放行 `readingKinds` 并钉住其形状；pin 前进后把它指向 v3 并删掉放行。

## 读数

- 定向：`npx jest src/governance-core/release-readings.spec.ts src/governance-shared/services/audit-evidence.service.spec.ts --runInBand` → **59/59 通过**。
- `npx jest src/governance-shared --runInBand` → **39 套通过 / 1 跳过；614 例通过 / 3 跳过**，退出码 0。
- 改动文件的严格 eslint（`--max-warnings 0`，不加 `--fix`）→ **0 problem**。
- `Web-Admin-Vue` `npm run typecheck` → 通过（依赖链自主检出的 `node_modules`）。
- 全量单测：`npm test` → **459 套通过 / 1 跳过**（需活 PG 的那套）；**4410 例通过 / 3 跳过**，退出码 0，34.4 秒。
- 按契约 `e60d10e` 的 v3 schema 验证形状（ajv 一次性，不写文件）：带 `readingKinds` 的报表通过；缺该字段、或桶里多出第四个键的，被拒。
- `KEELBASE_JAVA_REPO=D:/Rain6fish/KeelBase4J npm run check:all`（提交后）→ **35/36**，43.2 秒：只有 `check:semantic-single-source` 红（契约指针须同批前进，见上）；`check:contract-matrix` 绿（脏树那次的瞬时红未复现）。

## 集成（2026-12-08）

- 分支 `claude/r10b-integration-1208`，基于 `bc613b96`；合并提交 `760d5fc3` 并入 `2bc8c553` 与 `1647ce72`。
- pin 提交 `dda0e4f7`：`specs/protocol` `6b1059d…`（v1.25.0）→ `e60d10e…`（`v1.25.0-2-ge60d10e`）。PC-2 改读 `schemas/v3/audit-action-report.schema.json`，不再放行。
- 闸修复 `b0f420a3`：`check-contract-release-gate` 按 schema **声明的字段**识别暂缓能力，不再只看路径。v3 Action Report 现在承载 `readingKinds`，故 C3/C5 不再声称暂缓的 audit-membership 能力；闸的 7/7 用例通过。
- 读数：全量单测 **459 套通过 / 1 跳过，4410 例通过 / 3 跳过**；`check:all` **34/36**（64.0 秒）。红的两项：`check:contract-release-gate` **只剩 C1**（pin 不在任何远端 ref 上 —— 契约分支仍只在本地）与 `check:java-vectors`（Java 快照缺 `v3/audit-action-report.schema.json` 及其样例）。
- Java 快照：**已完成** —— `KeelBase4J` 的 `main` 上提交 `2622f60`（本地），用 `sync-vectors.sh --bump v1.26.0` 同步；258 个文件、无漂移；`mvn test` **518 例 / 0 失败 / 9 跳过**。`check:java-vectors` 已转绿。
- 推送顺序：先把契约 tag `v1.26.0` 推上远端（Java 两个 workflow 现在都钉它），再推 `KeelBase4J` main，最后推本分支。pin 未到契约远端之前，CI 无法检出它。

### 终验（本分支 `b8761bdc`）

- `KEELBASE_JAVA_REPO=D:/Rain6fish/KeelBase4J npm run check:all` → **35/36**（高负载下 229.3 秒）。唯一红：`check:contract-release-gate` **C1** —— `v1.26.0`/`e60d10e` 不在任何远端 ref 上（契约 `origin` 与 `gitee` 的 main 仍是 `6b1059d`）。C2–C5 通过；`check:semantic-single-source`、`check:java-vectors`、`check:contract-matrix` 均绿。
- 在 `6fa94c55` 复跑（本注记追加之前）同样 **35/36**（813.7 秒 —— 机器被另一会话的 Java 测试压满）；仍只有 C1。
- pin 本地可解析：`e60d10e` 在本地契约仓中（`main` = tag `v1.26.0`）。工作树子模块的 `origin` 是主检出的子模块目录（`D:/Rain6fish/KeelBase/Server-NestJS/specs/protocol`，该目录自身指向 GitHub），故本机 C1 需要先把 tag 取进那个目录；CI 里 C1 读真实契约远端，推送后即绿。

### 合入 main 的计划

- 前置一：把契约 `main` 与 tag `v1.26.0` 推到 `origin`/`gitee`（跨仓发布，须用户批准）。
- 前置二：推 `KeelBase4J` `main`（`2622f60`）—— 它的两个 workflow 现已钉 `v1.26.0`。
- 合并方式：在 `main` 上 `git merge --no-ff claude/r10b-integration-1208`（与本仓 `merge(scope): …` 风格一致）；若偏好线性 main，也可 `--ff-only` —— 本分支是 `bc613b96` 的直系后代，两者皆可。
- 合入后预期：契约 tag 到远端后 `check:all` **36/36**（C1 转绿）；单测保持 4410 通过 / 3 跳过。
- 相对 `main` 的改动文件：`CLAUDE.md`、`Server-NestJS/specs/protocol`（gitlink）、`release-readings.ts` / `.spec.ts`、`audit-evidence.service.ts` / `.spec.ts`、`Web-Admin-Vue/src/types/audit.ts`、`handoff/r10b-action-report-kinds-1208.md`、`scripts/check-contract-release-gate.mjs` / `.test.mjs`。
