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
