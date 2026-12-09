# R-15 read face — the frozen warrant is now stated beside `retryAllowed` (2026-12-09)

- Repo: `D:\Rain6fish\KeelBase`, worktree `.claude/worktrees/nifty-taussig-36f227`,
  branch `claude/peaceful-mendel-f26117`, starting tip `dcb6d106`.
- Local commit only — not pushed, not merged into `main`, no tag. Contract repository untouched;
  no schema, table, column or migration added.
- Scope: the read face of `GET /api/v1/ai/tool-effects/claims` only. No new UI.

## What changed

1. **One stored edge, so no prose is parsed.** A `claim_release` row now carries
   `write_claim_id` (the AW-11 forward edge, an existing off-chain column). Without an edge the
   read face could only have paired a release with its claim by tool name plus time, which this
   repository forbids. Rows written before the edge have none and therefore read `not_recorded`.

   - `AuditEntry` gained an optional `writeClaimId` (`audit.service.ts`), written to the row and
     **not** into the hash payload.
   - `WriteClaimDecisionService._writeReleaseRow` passes `claim.id` — the single write point for
     manual, target-driven and refused releases, so every path carries the edge.
   - The `AiAuditLog.writeClaimId` comment now says decision rows use the edge too (the row is
     *about* the claim, not *triggered* by it).

2. **The read face states the frozen statement.** `WriteClaimQueryService` injects the audit
   repository (required, like the other two — an absent repository would report every row as
   «no statement», a claim about the record rather than about the wiring) and adds one field per
   row:

   ```ts
   reading: {
     state: 'recorded' | 'not_recorded';
     warrant: ReadingWarrant | null;
     applicability: ReadingApplicability | null;
     resolvedAt: string | null;
     retryAgreement: 'agree' | 'conflict' | 'not_recorded';
   }
   ```

   - `warrant` / `applicability` / `resolvedAt` are read from the decision's frozen
     `releaseLookups` copy via the existing `parseReleaseReadings`, never re-derived at read time.
   - `state: 'not_recorded'` covers pre-R-15 rows, holds never released, and releases decided
     without a reading (the manual path). It is a real reading, not a blank to fill.
   - `retryAgreement` compares the frozen `retry` verdict with `restriction.retryAllowed`.
     `conflict` is named explicitly; there is no prose-only signal.
   - `retryAllowed` itself is unchanged (`status === 'released'`).

3. **A decision from an earlier attempt is not attached.** A re-claim resets `claimedAt` and
   reuses the row, so only a release row written at or after the current `claimedAt` is used.
   Older decisions stay in the audit chain but are not presented as this attempt's statement.

4. **`decisionState: 'all'` now keeps released holds.** Its documented contract already said
   «history, including released holds», but the SQL had always required `status = 'claimed'`.
   A target-driven release ends as `released` and is the only row a frozen statement can live on,
   so the documented reading had been unreachable. `all` now means «status ≠ settled»; `settled`
   claims are not holds (their effect carries the outcome). The default in-flight view is
   unchanged (`claimed` + `open`/`awaiting_decision`).

5. **Type-only follow-up.** `Web-Admin-Vue/src/types/admin.ts` gains an optional `reading` field
   and its shapes. No UI, no i18n, no view changes.

## Readings

Targeted unit tests (`npx jest`):

- `write-claim-query.service.spec.ts` — **48/48**.
- `write-claim-decision.service.spec.ts` — **33/33**.
- Together **81/81**, exit 0.
- Wider related set (`+ write-claim.spec.ts`, `ai-tool-effects.service.spec.ts`) — **181/181**.

`check:test-types`: test-file errors **178 (baseline 178)**, production-file errors **0**.

`Web-Admin-Vue`: `vue-tsc --noEmit` exit **0**.

Affected e2e suite (`NODE_ENV=test npx jest --config test/jest-e2e.json
test/audit-reader-scope.e2e-spec.ts --runInBand`) — **20/20, 85.8 s**. This is the suite whose
field whitelist gained `reading`; the logged 403/404 lines are the negative-path assertions.

Full e2e (`npm run test:e2e`, four shards) — **50 suites / 486 tests, all passed**, exit 0
(13/129 + 13/86 + 12/211 + 12/60).

`npm run check:all` (repo root — note the script lives at the root, not under `Server-NestJS`):
**33/36, 224.1 s**. The three reds are pre-existing and environmental:

- `check:java-vectors` — the sibling Java snapshot is 5 schemas behind (v5/v8 corpus); another
  repository, out of scope.
- `check:contract-matrix` / `check:contract-release-gate` — the worktree's `specs/protocol` pin
  (`6b1059d`, tag v1.25.0) disagrees with README's `v1.26.0`; that pin was already dirty at
  session start (`M Server-NestJS/specs/protocol`) and is not part of this change.

## Measured output (in-memory SQLite, real service query)

History row (release evidence without a frozen statement):

```json
{"claimId":1,"status":"released","restriction":{"keyOccupied":false,"retryAllowed":true},
 "reading":{"state":"not_recorded","warrant":null,"applicability":null,"resolvedAt":null,
            "retryAgreement":"not_recorded"}}
```

Conflict row (frozen warrant supports retry, the ledger does not):

```json
{"claimId":2,"status":"claimed","restriction":{"keyOccupied":true,"retryAllowed":false},
 "reading":{"state":"recorded",
   "warrant":{"uses":{
     "settle":{"use":"settle","supported":false,"reason":"conclusion-not-executed","dedupState":null},
     "release":{"use":"release","supported":true,"reason":"receipt-never-accepted","dedupState":null},
     "retry":{"use":"retry","supported":true,"reason":"release-opened-the-key","dedupState":null}}},
   "applicability":{"target":{"toolName":"create_followup","destination":"local","subjectUserId":"7","askedPath":"/actions/k"},
                    "window":{"attemptStartedAt":"2026-12-08T22:01:13.496Z","observedAt":"2026-12-08T22:31:13.496Z"},
                    "purpose":"resolve-outcome"},
   "resolvedAt":"2026-12-08T23:31:13.496Z","retryAgreement":"conflict"}}
```

## Not done / limits

- The full four-shard e2e suite passed after this hand-off was first written (50/486). Unit,
  affected e2e and full e2e are all green; nothing in this change remains unverified in this
  worktree.
- The frozen statement is only reachable under `decisionState: 'all'` (default in-flight rows are
  not releases). The console needs no change to read it, but showing it is a future UI decision.
- `write_claim_id` is now written on `claim_release` rows; older release rows remain unlinked and
  read `not_recorded` by design — no backfill is possible or attempted.
- Refusal rows carry no `releaseLookups` and therefore never produce a `reading` statement.

---

# R-15 读面 —— 冻结保证与 `retryAllowed` 并排陈述（2026-12-09）

- 仓库：`D:\Rain6fish\KeelBase`，worktree `.claude/worktrees/nifty-taussig-36f227`，
  分支 `claude/peaceful-mendel-f26117`，起点 tip `dcb6d106`。
- 仅本地提交 —— 未推送、未合入 `main`、未打 tag。契约仓未动；未新增 schema、表、列或迁移。
- 范围仅限 `GET /api/v1/ai/tool-effects/claims` 的读面，未做新 UI。

## 改动点

1. **一条已存储的边，故不解析散文。** `claim_release` 行现在携带 `write_claim_id`（AW-11 的
   正向边，既有链外列）。没有这条边，读面只能按工具名加时间把释放与占位配对 —— 本仓禁止这么做。
   写边之前的历史行没有它，因而读作 `not_recorded`。

   - `AuditEntry` 增加可选的 `writeClaimId`（`audit.service.ts`），写入该行且**不进**哈希 payload。
   - `WriteClaimDecisionService._writeReleaseRow` 传入 `claim.id` —— 人工、目标驱动与拒绝三条
     释放路径的唯一写入点，故每条路径都带这条边。
   - `AiAuditLog.writeClaimId` 的注释补明决定行也使用这条边（那行是**关于**占位，不是**由它触发**）。

2. **读面陈述冻结内容。** `WriteClaimQueryService` 注入审计仓储（必选，与另外两个同理由 ——
   仓储缺席会把每行都报成「没有陈述」，那是关于记录的陈述而不是关于接线的），并为每行新增：

   ```ts
   reading: {
     state: 'recorded' | 'not_recorded';
     warrant: ReadingWarrant | null;
     applicability: ReadingApplicability | null;
     resolvedAt: string | null;
     retryAgreement: 'agree' | 'conflict' | 'not_recorded';
   }
   ```

   - `warrant` / `applicability` / `resolvedAt` 经既有 `parseReleaseReadings` 读自决定冻结的
     `releaseLookups` 拷贝，绝不读时重推。
   - `state: 'not_recorded'` 覆盖 R-15 之前的行、从未释放的占位、以及没有读数就做出的释放
     （人工路径）。它是真实读数，不是待填空白。
   - `retryAgreement` 比较冻结的 `retry` 判决与 `restriction.retryAllowed`；不一致以 `conflict`
     明报，不只留一句散文。
   - `retryAllowed` 本身语义未变（`status === 'released'`）。

3. **更早一次尝试的决定不挂到本次。** 重占位会重置 `claimedAt` 并复用同一行，故只采用在当前
   `claimedAt` 及之后写下的释放行。更早的决定仍在审计链上，但不被当作本次尝试的陈述。

4. **`decisionState: 'all'` 现在保留已释放占位。** 它的文档一直写着「历史，含已释放占位」，而 SQL
   却恒要求 `status = 'claimed'`。目标驱动的释放以 `released` 结束，而冻结陈述只可能在那样的行上，
   于是文档承诺的读数一直取不到。现在 `all` 意为「status ≠ settled」；`settled` 占位已不是待办
   （结局在副作用行上）。默认在途视图不变（`claimed` + `open`/`awaiting_decision`）。

5. **仅类型层跟进。** `Web-Admin-Vue/src/types/admin.ts` 增加可选 `reading` 字段及其形状。无 UI、
   无 i18n、无视图改动。

## 读数

定向单测（`npx jest`）：

- `write-claim-query.service.spec.ts` —— **48/48**。
- `write-claim-decision.service.spec.ts` —— **33/33**。
- 合计 **81/81**，退出码 0。
- 更大相关集（`+ write-claim.spec.ts`、`ai-tool-effects.service.spec.ts`）—— **181/181**。

`check:test-types`：测试文件错误 **178（基线 178）**，生产文件错误 **0**。

`Web-Admin-Vue`：`vue-tsc --noEmit` 退出码 **0**。

受影响 e2e 套件（`NODE_ENV=test npx jest --config test/jest-e2e.json
test/audit-reader-scope.e2e-spec.ts --runInBand`）—— **20/20，85.8 秒**。正是字段白名单新增
`reading` 的那一套；日志里的 403/404 是负路径断言。

全量 e2e（`npm run test:e2e`，四片）—— **50 套 / 486 例全过**，退出码 0
（13/129 + 13/86 + 12/211 + 12/60）。

`npm run check:all`（在**仓库根**跑 —— 该脚本在根，不在 `Server-NestJS` 下）：
**33/36，224.1 秒**。三个红均为既有环境项：

- `check:java-vectors` —— 兄弟 Java 快照落后主仓 5 份 schema（v5/v8 语料）；属另一仓库，不在本任务范围。
- `check:contract-matrix` / `check:contract-release-gate` —— 本 worktree 的 `specs/protocol` pin
  （`6b1059d`，tag v1.25.0）与 README 所写 `v1.26.0` 不一致；该 pin 在会话开始时已是脏的
  （`M Server-NestJS/specs/protocol`），不属于本次改动。

## 实测输出（内存 SQLite，真实服务查询）

历史行（有释放证据、无冻结陈述）：

```json
{"claimId":1,"status":"released","restriction":{"keyOccupied":false,"retryAllowed":true},
 "reading":{"state":"not_recorded","warrant":null,"applicability":null,"resolvedAt":null,
            "retryAgreement":"not_recorded"}}
```

冲突行（冻结 warrant 支持重试，账本不允许）：

```json
{"claimId":2,"status":"claimed","restriction":{"keyOccupied":true,"retryAllowed":false},
 "reading":{"state":"recorded",
   "warrant":{"uses":{
     "settle":{"use":"settle","supported":false,"reason":"conclusion-not-executed","dedupState":null},
     "release":{"use":"release","supported":true,"reason":"receipt-never-accepted","dedupState":null},
     "retry":{"use":"retry","supported":true,"reason":"release-opened-the-key","dedupState":null}}},
   "applicability":{"target":{"toolName":"create_followup","destination":"local","subjectUserId":"7","askedPath":"/actions/k"},
                    "window":{"attemptStartedAt":"2026-12-08T22:01:13.496Z","observedAt":"2026-12-08T22:31:13.496Z"},
                    "purpose":"resolve-outcome"},
   "resolvedAt":"2026-12-08T23:31:13.496Z","retryAgreement":"conflict"}}
```

## 未做项 / 限制

- 四片全量 e2e 已在交接件初稿之后跑完并通过（50/486）。单测、受影响 e2e 与全量 e2e 均绿；
  本次改动在本 worktree 内已无未验证项。
- 冻结陈述只在 `decisionState: 'all'` 下取得到（默认在途行不是释放）。控制台无需改动即可读，
  但把它展示出来是后续 UI 决定。
- `write_claim_id` 现在写入 `claim_release` 行；更早的释放行保持不链，按设计读 `not_recorded` ——
  既无法回填，也不尝试回填。
- 拒绝行不带 `releaseLookups`，故永不产生 `reading` 陈述。
