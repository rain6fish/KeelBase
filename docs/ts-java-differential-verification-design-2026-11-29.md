<!-- SPDX-License-Identifier: Apache-2.0 -->

# TS/Java differential verification — DESIGN (Q8, first cut)
# TS/Java 差分验证 —— 设计（Q8，首刀）

> **Status: design only, 2026-11-29, weekly-plan item Q8.** No implementation, no contract change, no
> schema change. The first cut is scoped to the vectors both sides already support (`v1.23.0`), plus
> the neutral replay corpus. Everything below describes what a gate *would* run and how it would decide;
> nothing here is wired into CI.
>
> **状态：只出设计，2026-11-29，周计划 Q8。** 不含实现、不改契约、不改 schema。首刀范围限定在双方都已
> 支持的 `v1.23.0` 向量，外加中性重放语料。下文描述的是这道闸**将会**跑什么、怎么判；**本次不接 CI**。

---

## 0. What this document answers / 本文件回答什么

English:

Q8 asks for a differential-verification design document: inventory what the two implementations
already assert, design one cross-implementation merge check on the common frozen baseline, and make
the design falsifiable. It does **not** ask for the gate, a test suite, or a contract change.

The source of the task is the CTO's ruling of 2026-11-28 (`2026-11-28.md:118`, ruling ⑧): the first
cut uses the `v1.23.0` frozen vectors plus a cross-implementation merge check, conditional on Q2
(the pin raise) landing first. Q2 landed on 2026-11-28.

中文：

Q8 要的是一份差分验证设计文档：盘点两侧**已经**断言了什么，在共同冻结基线上设计一道跨实现 merge
check，并让这个设计可证伪。它**不**要这道闸本身、不要测试套件、不要改契约。

任务来源是 2026-11-28 的 CTO 裁决（`2026-11-28.md:118` 第 ⑧ 条）：首刀用 `v1.23.0` 冻结向量加跨实现
merge check，前提是 Q2（抬 pin）先落地。Q2 已于 2026-11-28 落地。

---

## 1. Inventory / 盘点

English:

Two corpora exist, and it matters which is which. **Protocol vectors** (13 files) live in the contract
repository and are vendored read-only into `KeelBase4J/conformance/vectors/`. **Scenario packs** (6
files + `replay.schema.json`) are *not* part of the contract; they live in `Server-NestJS/specs/scenarios/`
of this repository and are vendored into the same 4J directory. Both sides' copies were byte-compared
on 2026-11-29 after CRLF normalisation.

One fact shapes the whole first cut: **all 13 protocol vectors are byte-identical between contract
`v1.23.0` and `v1.24.0`.** The v1.23.0→v1.24.0 delta is `schemas/v7/evidence-package.schema.json`,
two v7 samples, the registry and the changelog — no vector moved. So naming `v1.23.0` as the baseline
costs nothing today, and each side's actual pin can be recorded alongside it.

中文：

有两套语料，分清它们是哪一套是前提。**协议向量**（13 个文件）住在契约仓，只读 vendored 进
`KeelBase4J/conformance/vectors/`。**场景包**（6 个文件 + `replay.schema.json`）**不属于**契约，住在
本仓 `Server-NestJS/specs/scenarios/`，同样 vendored 进 4J 的同一目录。2026-11-29 对两侧副本做了行尾
归一后的逐字节比对。

有一个事实决定整个首刀的形状：**13 个协议向量在契约 `v1.23.0` 与 `v1.24.0` 之间逐字节相同。**
v1.23.0→v1.24.0 的增量是 `schemas/v7/evidence-package.schema.json`、两份 v7 样例、登记表与 CHANGELOG ——
没有任何向量移动。因此现在把 `v1.23.0` 定名作基线不花任何代价，同时把两侧各自的 pin 一并记下来。

### 1.1 Protocol vectors / 协议向量

English:

"Reads the vector" means the test parses that JSON file. A test that merely mentions the file in a
comment is counted as not reading it — the reference runner in the contract repository
(`runner/verify-protocol-conformance.mjs`) runs on Node but executes the *reference algorithms*, not
the TS application, so it does not stand in for a TS-side assertion.

| Vector (cases) | TS side reads it | TS strength | Java side reads it | Java strength | Verdict |
|---|---|---|---|---|---|
| `canonical-json-v1` (10) | yes — `src/common/audit-chain/audit-chain.reproduce.spec.ts:44` | exact, per case | yes — `CanonicalJsonTest` | exact, per case | **both** |
| `audit-hash-v1` (9) | yes — same file `:38,42` | exact hex + chain verify | yes — `AuditChainTest` | exact hex + negative cases | **both** |
| `delegation-token-v1` (5) | **no** — `src/auth/delegation-token.service.spec.ts` reads the *claims schema*, not the vector | subset (claims ⊆ schema) + hardcoded behaviour | yes — `DelegationTokenTest` | exact on `ok` + `sub` | **both, on different objects** |
| `risk-level-v1` (6) | **no** — no implementation test reads it | — (strategy table covered indirectly by `governance-binding-v1.riskStrategy`) | yes — `RiskLevelTest` | exact table + per-case derivation | **Java only** |
| `governance-binding-v1` (gate table, 6 deny, 6 derivation) | yes — `src/ai/governance-binding.spec.ts:15` | exact `RISK_STRATEGY`, plus a **source-substring** check for deny words | yes — `GovernanceBindingTest` | exact (vocabulary, gate outcomes, derivation) | **both, TS partially weak** |
| `confirmation-lifecycle-v1` (3 transitions) | no | — | no | — | **neither** (superseded by v2) |
| `confirmation-lifecycle-v2` (6 transitions) | yes — `src/ai/confirmation/confirmation.store.spec.ts:70` | subset: state/outcome sets + two TTLs | yes — `ConfirmationLifecycleTest` | exact: sets + TTLs + transition table + guards | **both, Java deeper** |
| `failure-semantics-v1` (8 outcomes) | **no** | — | yes — `FailureSemanticsTest` | behavioural, one reproduction per outcome id | **Java only** |
| `failure-semantics-v2` (9 outcomes) | yes — `src/ai/failure-semantics.spec.ts:20` | **metadata only**: id uniqueness, `wireSchema` exists in registry, `failurePath` exists, coverage | **no** — Java reads v1 | — | **version split** |
| `ai-audit-log-outcome-v1` (24 cases) | no (prose references only) | — | yes — `AuditLogReadTest:172` | subset: `legalByAction` membership | **Java only** |
| `ai-audit-log-outcome-v2` (25 cases) | no (comment only) | — | no | — | **neither** |
| `ai-audit-log-outcome-v3` (27 cases) | no | — | yes — `ClaimReleaseTest:162` | subset: `legalByAction` membership | **Java only** |
| `ai-audit-log-release-evidence-v1` (5 cases) | no | — | yes — `ReleaseEvidenceVectorTest` | exact legality per case + readability | **Java only** |

Counts: 4 asserted by both sides on the same corpus file (canonical, audit-hash, governance-binding,
confirmation-v2); 1 by both but on different objects (delegation-token); 5 by Java only (risk-level,
failure-v1, outcome-v1, outcome-v3, release-evidence); 1 by TS only (failure-v2); 2 by neither
(confirmation-v1, outcome-v2).

Assertion-strength distribution, counting the 13 vectors per side:

| Strength | TS | Java |
|---|---|---|
| exact (compute from the vector, compare equality) | 3 (canonical, audit-hash, governance-binding) | 6 (canonical, audit-hash, delegation, risk-level, governance-binding, confirmation-v2) |
| behavioural (one reproduction per outcome id) | 0 | 1 (failure-v1) |
| subset (some fields / membership only) | 2 (delegation-token — on the schema; confirmation-v2) | 3 (outcome-v1, outcome-v3, release-evidence — legality exact, field-limited) |
| parse / binding only (no expected output compared) | 1 (failure-v2) | 0 |
| does not read the file | 7 | 3 (failure-v2, confirmation-v1, outcome-v2) |

Two numbers deserve stating plainly, because they are what the intelligence report predicted:

1. **The strongest assertion on the TS side is weaker than its Java twin in two places** — delegation-token
   (schema subset vs. vector cases) and confirmation-lifecycle-v2 (sets+TTL vs. transitions+guards).
2. **Six vectors are asserted by exactly one implementation.** A green run on either side says nothing
   about the other for those six.

中文：

「读该向量」指测试解析了那个 JSON 文件。只在注释里提到文件名的，算作不读 —— 契约仓的参考 runner
（`runner/verify-protocol-conformance.mjs`）确实跑在 Node 上，但它执行的是**参考算法**、不是 TS 应用，
所以不能替代 TS 侧断言。

| 向量（用例数） | TS 读它 | TS 强度 | Java 读它 | Java 强度 | 判定 |
|---|---|---|---|---|---|
| `canonical-json-v1` (10) | 是 —— `src/common/audit-chain/audit-chain.reproduce.spec.ts:44` | 精确，逐例 | 是 —— `CanonicalJsonTest` | 精确，逐例 | **两侧** |
| `audit-hash-v1` (9) | 是 —— 同文件 `:38,42` | 精确 hex + 链校验 | 是 —— `AuditChainTest` | 精确 hex + 反例 | **两侧** |
| `delegation-token-v1` (5) | **否** —— `src/auth/delegation-token.service.spec.ts` 读的是 *claims schema*，不是向量 | 子集（claims ⊆ schema）+ 硬编码行为 | 是 —— `DelegationTokenTest` | `ok` 与 `sub` 精确 | **两侧，但对象不同** |
| `risk-level-v1` (6) | **否** —— 无实现测试读它 | ——（策略表经 `governance-binding-v1.riskStrategy` 间接覆盖） | 是 —— `RiskLevelTest` | 精确表 + 逐例派生 | **仅 Java** |
| `governance-binding-v1`（门控表、6 条 deny、6 条派生） | 是 —— `src/ai/governance-binding.spec.ts:15` | `RISK_STRATEGY` 精确；deny 词只查**源码子串** | 是 —— `GovernanceBindingTest` | 精确（词表、门控结局、派生） | **两侧，TS 部分偏弱** |
| `confirmation-lifecycle-v1` (3 条迁移) | 否 | —— | 否 | —— | **两侧都没有**（被 v2 取代） |
| `confirmation-lifecycle-v2` (6 条迁移) | 是 —— `src/ai/confirmation/confirmation.store.spec.ts:70` | 子集：状态/结局集合 + 两个 TTL | 是 —— `ConfirmationLifecycleTest` | 精确：集合 + TTL + 迁移表 + 守卫 | **两侧，Java 更深** |
| `failure-semantics-v1` (8 个结局) | **否** | —— | 是 —— `FailureSemanticsTest` | 行为级，每个结局 id 一处复现 | **仅 Java** |
| `failure-semantics-v2` (9 个结局) | 是 —— `src/ai/failure-semantics.spec.ts:20` | **只做元数据**：id 唯一、`wireSchema` 在登记表、`failurePath` 存在、覆盖门 | **否** —— Java 读的是 v1 | —— | **版本分裂** |
| `ai-audit-log-outcome-v1` (24 例) | 否（只有散文引用） | —— | 是 —— `AuditLogReadTest:172` | 子集：`legalByAction` 成员资格 | **仅 Java** |
| `ai-audit-log-outcome-v2` (25 例) | 否（只有注释） | —— | 否 | —— | **两侧都没有** |
| `ai-audit-log-outcome-v3` (27 例) | 否 | —— | 是 —— `ClaimReleaseTest:162` | 子集：`legalByAction` 成员资格 | **仅 Java** |
| `ai-audit-log-release-evidence-v1` (5 例) | 否 | —— | 是 —— `ReleaseEvidenceVectorTest` | 逐例合法性精确 + 可读性 | **仅 Java** |

计数：两侧对**同一语料文件**都有断言的 4 个（canonical、audit-hash、governance-binding、confirmation-v2）；
两侧都有断言但**对象不同**的 1 个（delegation-token）；仅 Java 断言的 5 个（risk-level、failure-v1、
outcome-v1、outcome-v3、release-evidence）；仅 TS 断言的 1 个（failure-v2）；两侧都没有的 2 个
（confirmation-v1、outcome-v2）。

断言强度分布（13 个向量，按侧计）：

| 强度 | TS | Java |
|---|---|---|
| 精确（从向量算，等值比较） | 3（canonical、audit-hash、governance-binding） | 6（canonical、audit-hash、delegation、risk-level、governance-binding、confirmation-v2） |
| 行为级（每个结局 id 一处复现） | 0 | 1（failure-v1） |
| 子集（只比部分字段 / 成员资格） | 2（delegation-token —— 比的是 schema；confirmation-v2） | 3（outcome-v1、outcome-v3、release-evidence 属「合法性子集」） |
| 只解析 / 只做绑定（不比期望输出） | 1（failure-v2） | 0 |
| 不读文件 | 7 | 3（failure-v2、confirmation-v1、outcome-v2） |

有两个数字要直说，它们正是情报预期的形态：

1. **TS 侧最强的断言，在两处弱于它的 Java 对应物** —— delegation-token（schema 子集 vs 向量用例）与
   confirmation-lifecycle-v2（集合+TTL vs 迁移表+守卫）。
2. **6 个向量只有一侧实现断言。** 任一侧的绿，对这 6 个都不说明另一侧的任何事。

### 1.2 Wire schemas, registry and samples / wire schema、登记表与样例

English:

Both sides consume `schemas/**` through `wire-schema-registry-v2.json`: TS in
`src/app-version/capabilities.service.spec.ts:35` and per-object schema tests, Java through
`WireSchemas` (`keelbase4j-protocol/src/test/.../WireSchemas.java:84`), which resolves the registry to
a schema file so a contract change moves the Java test without an edit. That is the good pattern and
the design keeps it.

The asymmetry is in the **samples**: `schemas/v*/samples/*` are run by the `generated-samples` CI job on
the TS side (`scripts/check-generated-samples.mjs`); no Java test walks the sample set (only two
`ChainAnchorTest` reads of one sample). Samples are therefore TS-only coverage today.

中文：

两侧都经 `wire-schema-registry-v2.json` 消费 `schemas/**`：TS 在
`src/app-version/capabilities.service.spec.ts:35` 与各对象的 schema 测试里，Java 经 `WireSchemas`
（`keelbase4j-protocol/src/test/.../WireSchemas.java:84`）把登记表解析到 schema 文件，于是契约一改，
Java 测试自己跟着走、无需改它。这是好模式，本设计保留它。

不对称在**样例**：`schemas/v*/samples/*` 由 TS 侧的 `generated-samples` CI 作业跑
（`scripts/check-generated-samples.mjs`）；没有任何 Java 测试遍历整个样例集（只有 `ChainAnchorTest`
读了一份样例）。所以样例至今只有 TS 覆盖。

### 1.3 Scenario packs and neutral replay / 场景包与中性重放

English:

Six packs, and the *replay* half of each is the Extended-layer neutral corpus (`conformance-profile.md`
§2.4). Both sides run a runner; each asserts the exact set of entries it replayed and the exact set it
recorded as unservable, so neither can silently skip.

| Pack | TS runner | Java runner | Verdict |
|---|---|---|---|
| `golden-application-v1` | 6 entries replayed (`test/scenario-replay.e2e-spec.ts`) | 5 replayed + 1 unservable (`governance_view`) | both, coverage differs |
| `trust-proof-v1` | 4 entries replayed | 1 replayed (`revoke_effect`) + 3 unservable | **content differs** (see below) |
| `cross-entry-v1` | 4 replayed | 4 unservable | both (same file, opposite classification) |
| `failure-path-v1` | binding gate (`src/ai/failure-semantics.spec.ts:18`) | — | TS only |
| `security-showcase-v1` | pack drift gate, `replay: null` | — | TS only |
| `demo-intent-v1` | TS machine-copy drift gate | — | TS only |
| `replay.schema.json` | syntax gate (`src/ai/scenarios-pack.spec.ts`) | — | TS only |

**The corpus content differs for `trust-proof-v1`.** The TS copy says
`"format": "keelbase-audit-evidence/6"`; the 4J copy says `"keelbase-audit-evidence/4"` and titles the
step "导出 v3". This is not a coding error on either side: the 4J snapshot is synced from the main
repo at **`v1.2.0`** (`KeelBase4J/.github/workflows/ci.yml:265`, tag dated 2026-10-18), and the `/6`
rewrite landed later. The 4J copy was verified byte-identical to `KeelBase v1.2.0` on 2026-11-29.

That has a sharp consequence for gates: 4J's own `scripts/sync-vectors.sh --check` compares the
snapshot to main-repo `v1.2.0`, so it is **green by construction** and cannot see this staleness. And
the TS-side gate `scripts/check-java-vector-sync.mjs` **does not compare scenarios at all** (no
occurrence of `scenario` in the file). Neither existing gate can see the drift.

中文：

六个包，每个包的 *replay* 部分就是 Extended 层中性语料（`conformance-profile.md` §2.4）。两侧各有
runner；每个 runner 都断言自己**实际重放了哪些条目**、**把哪些记为不可服务**，所以谁都跳不过去。

| 包 | TS runner | Java runner | 判定 |
|---|---|---|---|
| `golden-application-v1` | 重放 6 条（`test/scenario-replay.e2e-spec.ts`） | 重放 5 条 + 不可服务 1 条（`governance_view`） | 两侧，覆盖不同 |
| `trust-proof-v1` | 重放 4 条 | 重放 1 条（`revoke_effect`）+ 不可服务 3 条 | **内容不同**（见下） |
| `cross-entry-v1` | 重放 4 条 | 4 条全不可服务 | 两侧（同一文件，相反的分类） |
| `failure-path-v1` | 绑定门（`src/ai/failure-semantics.spec.ts:18`） | —— | 仅 TS |
| `security-showcase-v1` | 包漂移门，`replay: null` | —— | 仅 TS |
| `demo-intent-v1` | TS 机器副本漂移门 | —— | 仅 TS |
| `replay.schema.json` | 语法门（`src/ai/scenarios-pack.spec.ts`） | —— | 仅 TS |

**`trust-proof-v1` 的内容不同。** TS 副本写 `"format": "keelbase-audit-evidence/6"`；4J 副本写
`"keelbase-audit-evidence/4"`，步骤标题是「导出 v3」。这不是哪一侧写错代码：4J 快照是从主仓
**`v1.2.0`** 同步的（`KeelBase4J/.github/workflows/ci.yml:265`，该 tag 日期 2026-10-18），`/6` 改写在其后。
2026-11-29 已核：4J 副本与 `KeelBase v1.2.0` 逐字节相同。

这对闸有很尖锐的后果：4J 自己的 `scripts/sync-vectors.sh --check` 是拿快照对主仓 `v1.2.0` 比的，于是
**它按构造就是绿的**，看不见这份陈旧。而 TS 侧的闸 `scripts/check-java-vector-sync.mjs` **根本不比场景**
（文件里没有一次 `scenario`）。现有两道闸都看不见这次漂移。

---

## 2. First cut: one cross-implementation merge check / 首刀：一道跨实现 merge check

English:

### 2.1 Baseline

Contract `v1.23.0` for vectors and replay, because (a) both sides support it and (b) its vectors are
byte-identical to `v1.24.0`'s. Each side's actual pin is recorded in the report; a side whose pin is
newer is compared against the baseline on the files that exist in both, and its extra files are listed,
not judged.

### 2.2 Input

1. This repository at the merge commit, contract submodule at its pin.
2. `KeelBase4J` at a ref the run records (today: `main`; the existing `java-vector-drift` job already
   checks it out on the same runner).
3. Four machine-readable artifacts produced by the two test runs:
   - TS: jest `--json` report for the conformance spec subset.
   - TS: the replay runner's classification table (JSON).
   - Java: surefire JUnit XML for the conformance test classes.
   - Java: the replay runner's classification table (JSON).
4. One **claim file** per repository, checked in, declaring per corpus file: `strength` ∈
   `{exact, subset, parse, skip}` and `cases` ∈ `all | [ids]`, plus a `note` for every `skip`.

The claim file is the piece that does not exist today and that makes assertion strength auditable. It
is derived by hand once (from §1), then gated: the test report must show every claimed case actually
ran, and every case that ran must be claimed.

### 2.3 What each side runs

- **TS**: `jest` over the conformance spec subset (the five vector-reading spec files in §1.1) plus
  `test/scenario-replay.e2e-spec.ts`. Not the full e2e suite — this gate judges corpus agreement, not
  the whole application.
- **Java**: `mvn -pl keelbase4j-protocol,keelbase4j-runtime test` limited to the conformance classes in
  §1.1 plus `ScenarioReplayTest`. Read at 4J's own pin, not at this repository's.

Neither side is asked to run the other's suite. The gate compares *artifacts*, so the two runs may be
in different CI jobs as long as the report carries the commit SHA of both repositories.

### 2.4 How the comparison works — three bands

**Band A — corpus identity.** For each vendored file: byte-equal (after EOL normalisation) to the
contract at the side's pin; for scenarios, byte-equal to the main repo at a tag that is **not older
than the release this run is verifying**. This is where `trust-proof-v1`'s `/4` vs `/6` and the
`v1.2.0` scenario pin go red. Reuses `check-java-vector-sync.mjs` for vectors and schemas; adds the
scenario half that neither existing gate covers.

**Band B — claim identity.** For each vector: if one side declares `exact` and the other `skip`, that
is `ONE-SIDED` and red, unless the skip is in the reviewed exception list with a reason. Strength may
**not decrease** versus the previous commit's claim file without an exception entry — that is the rule
that catches "100+ weakened assertions", which no behavioural test can catch by construction.

**Band C — behaviour identity.** For each vector case both sides declare `exact`: run both, compare the
outputs **to each other and to the vector's expected value**. For each replay entry: compare the two
classifications; where both replay, compare the observation projected onto the fields the corpus names.
A difference in a field the corpus does not name is not compared (free text, ordering, identifiers).

Three verdicts, one per corpus item, and they are the whole output:
`AGREE` (both assert, both match, and match each other) · `DIVERGENT` (at least one mismatches the
vector or the two mismatch each other) · `UNASSERTED` (fewer than both sides assert it).

### 2.5 Attribution — which side is at fault

The contract is the oracle, not the other implementation. Attribution follows from that:

| Situation | Attribution |
|---|---|
| A matches the vector, B does not | **B** — B's implementation or B's runner mapping |
| A and B both mismatch the vector, differently | **both**, plus a question for the contract: the vector may be under-specified |
| A asserts, B has no consumer | **B** (as `UNASSERTED`), unless an approved exception covers it |
| A's copy differs from the contract, B's matches | **A** — stale or hand-edited snapshot |
| Scenario copies differ | the side whose copy differs from the current main repo is stale; the pin that caused it is named in the report |
| Both green, but one claim's strength fell | the side whose claim fell — this is a *weakening*, not a divergence |

Every red line in the report names `(vector|pack, case|entry, side, reason)`. A red that cannot be
attributed to a side is itself a gate defect.

### 2.6 Allowed differences and must-be-red

Allowed (never red, listed in the exception file with a reason):

1. **Java produces no evidence package or root** (Q11 boundary, `docs/evidence-package-producer-boundary-2026-11-28.md`).
   `evidence_root` stays unservable on the Java side; the TS side replays it. Reason `q11-boundary`.
2. **Transport and path freedom** — SSE vs JSON, HTTP verbs, `/api/v1` prefix — excluded by
   `conformance-profile.md` §2.4 criterion ①, because the corpus names wire objects, not paths.
3. **Confirmation tokens and decision objects** — out of replay by the N6-b ruling (2026-09-24).
4. **Free text** (`reason`, `basis`) — the schema types it as a string; compared by shape, not by wording.
5. **Application-surface gaps** — tools the pack declares but a runtime does not register (`delete_customer`),
   or an object a runtime does not expose over HTTP (`permission-decision`). The packs' `tools` field
   makes the first machine-readable; the per-repo `docs/wire-object-endpoints.md` tables make the second
   auditable.
6. **Frozen-history files** — `confirmation-lifecycle-v1`, `failure-semantics-v1`, `ai-audit-log-outcome-v1`
   and `-v2` may be asserted by only one side **if** the other side asserts the superseding version and
   the superseding version adds nothing the other side cannot express.

Must be red:

1. A shared corpus file differing from its source without a matching tag.
2. Both sides declaring `exact` on a case and producing different outputs.
3. A replay entry both sides replay producing different observations.
4. A corpus case that is neither asserted nor recorded unservable-with-reason on a side.
5. A superseding vector asserted by one side while the other asserts the frozen predecessor **and the
   newer version adds cases** — this is the `failure-semantics` situation in §1.1 and it must be red,
   not excused by allowed-difference 6.
6. A scenario snapshot older than the release under verification.
7. A claim strength that fell without an exception entry.

中文：

### 2.1 基线

协议向量与重放都用契约 `v1.23.0`，因为 (a) 两侧都支持它，(b) 它的向量与 `v1.24.0` 逐字节相同。报告里
记录两侧各自的真实 pin；pin 更新的那一侧，只在两边都有的文件上与基线比较，多出来的文件**列出、不判**。

### 2.2 输入

1. 本仓在待合提交上，契约 submodule 在其 pin。
2. `KeelBase4J` 在某一个 ref（今天取 `main`；现有 `java-vector-drift` 作业已经在同一 runner 上检出它），
   ref 记入报告。
3. 两轮测试产出的四份机器可读件：TS 的 jest `--json`（限并发 conform 的 spec 子集）、TS 重放 runner 的
   分类表、Java 的 surefire JUnit XML（限 conform 测试类）、Java 重放 runner 的分类表。
4. 每仓一份**认领文件**（checked in）：逐语料文件声明 `strength` ∈ `{exact, subset, parse, skip}` 与
   `cases` ∈ `all | [ids]`，每个 `skip` 带 `note`。

认领文件是今天不存在的那块拼图，也是断言强度变得可审计的原因。它按 §1 手工推导一次，之后受闸约束：测试
报告里**认领的每个用例必须真跑过**，**跑过的每个用例必须被认领**。

### 2.3 两侧各跑什么

- **TS**：`jest` 跑 §1.1 里五个读向量的 spec 文件，加 `test/scenario-replay.e2e-spec.ts`。不跑全量 e2e ——
  这道闸判的是语料一致性，不是整个应用。
- **Java**：`mvn -pl keelbase4j-protocol,keelbase4j-runtime test`，限 §1.1 的 conform 测试类加
  `ScenarioReplayTest`。按 4J**自己的** pin 读，不按本仓的。

不要求任何一侧跑对方的套件。闸比的是**产物**，所以两轮跑可以在不同 CI 作业里，只要报告带上两仓的提交 SHA。

### 2.4 怎么比 —— 三段

**A 段 · 语料同一性。** 每个 vendored 文件：与「该侧 pin 处的契约」行尾归一后逐字节相同；场景文件则要求与
主仓某个**不早于本次验证版本**的 tag 相同。`trust-proof-v1` 的 `/4` vs `/6`、以及 `v1.2.0` 场景 pin，都在
这里变红。向量与 schema 复用 `check-java-vector-sync.mjs`；补上现有两道闸都没覆盖的场景那一半。

**B 段 · 认领同一性。** 逐向量：一侧 `exact`、另一侧 `skip` ⇒ 判 `ONE-SIDED` 并变红，除非该 skip 在评审过的
例外表里并写明理由。强度**不得**较上一提交的认领文件下降，除非有例外条目 —— 这条规则抓的是「100+ 处被削弱
的断言」，而那类削弱行为测试按构造抓不到。

**C 段 · 行为同一性。** 两侧都声明 `exact` 的每个向量用例：两侧都跑，输出**互比、也比向量的期望值**。每条重放
条目：比两侧的分类；两侧都重放的，把观测投影到语料点名的字段上再比。语料没点名的字段（自由文本、顺序、
标识符）不比。

每个语料项一个判决，判决就是全部输出：`AGREE`（两侧都断言、都与向量一致、且彼此一致）· `DIVERGENT`（至少
一侧与向量不一致，或两侧彼此不一致）· `UNASSERTED`（不足两侧断言）。

### 2.5 归因 —— 算谁的

契约是 oracle，不是另一份实现。归因由此推出：

| 情形 | 归因 |
|---|---|
| A 与向量一致、B 不一致 | **B** —— B 的实现或 B 的 runner 映射 |
| A、B 都与向量不一致，且不一致的方式不同 | **两者**，并向契约提一个问题：向量可能欠规定 |
| A 有断言、B 没有消费者 | **B**（记 `UNASSERTED`），除非有已批准的例外 |
| A 的副本与契约不同、B 的相同 | **A** —— 快照陈旧或被手改 |
| 场景副本不同 | 与当前主仓不同的那一侧陈旧；造成它的 pin 在报告里点名 |
| 两侧都绿，但一侧认领强度下降 | 强度下降的那一侧 —— 这是**削弱**，不是分歧 |

报告里每条红都点名 `(向量|包, 用例|条目, 侧, 理由)`。归不到某一侧的红，本身就是这道闸的缺陷。

### 2.6 允许的差异与必须红

允许（永不红，写进例外表并附理由）：

1. **Java 不产证据包或证据根**（Q11 边界，`docs/evidence-package-producer-boundary-2026-11-28.md`）。
   `evidence_root` 在 Java 侧保持不可服务；TS 侧重放它。理由 `q11-boundary`。
2. **传输与路径自由** —— SSE vs JSON、HTTP 动词、`/api/v1` 前缀 —— 由 `conformance-profile.md` §2.4
   判据 ① 排除，因为语料点名的是 wire 对象、不是路径。
3. **确认令牌与裁决对象** —— 按 N6-b 裁定（2026-09-24）不进重放。
4. **自由文本**（`reason`、`basis`）—— schema 只把它类型化成 string；按形状比，不按措辞比。
5. **应用面差异** —— 包声明了而某运行时没注册的工具（`delete_customer`），或某运行时不经 HTTP 暴露的对象
   （`permission-decision`）。前者由包的 `tools` 字段机读，后者由各仓 `docs/wire-object-endpoints.md` 表可核。
6. **冻结历史文件** —— `confirmation-lifecycle-v1`、`failure-semantics-v1`、`ai-audit-log-outcome-v1`
   与 `-v2` 可以只有一侧断言，**前提是**另一侧断言了取代它的版本，且新版本没有加进对方无法表达的东西。

必须红：

1. 共享语料文件与其来源不符、且没有对应 tag。
2. 两侧都声明 `exact` 的用例产出了不同输出。
3. 两侧都重放的条目产出了不同观测。
4. 某语料用例在一侧既没被断言、也没被记为「不可服务并附理由」。
5. 一侧断言新版本、另一侧断言冻结前身，**且新版本加了用例** —— 这正是 §1.1 里 `failure-semantics` 的现状，
   必须红，不能拿「允许 6」豁免。
6. 场景快照早于本次验证的版本。
7. 认领强度下降且无例外条目。

---

## 3. Falsifiable criteria / 可证伪判据

English:

Each of these is a concrete edit, the expected red, and the reason a green result would mean the gate
is broken. They are written to be executed against the future implementation, not now.

**V1 — mutate an implementation.** Change `CanonicalJson.canonical` in `KeelBase4J` so one case's bytes
differ (e.g. sort keys before serialising). Expected: `CanonicalJsonTest` red naming the case id, and the
gate red with `(canonical-json-v1, <case id>, java, mismatch vs vector)`. If the gate stays green, or
blames TS, Band C is not comparing outputs.

**V2 — weaken an assertion.** In `Server-NestJS/src/common/audit-chain/audit-chain.reproduce.spec.ts`,
replace `expect(got).toBe(c.expectHex)` with `expect(got).toMatch(/^[0-9a-f]{64}$/)`. Expected: the TS
claim for `audit-hash-v1` falls from `exact` to `subset`, Band B reds as a strength regression. If the
gate stays green, it cannot see the failure mode the intelligence report is about — this is the single
most important reverse check.

**V3 — stale corpus.** Change `Server-NestJS/specs/scenarios/trust-proof-v1.json` (`/6` → `/5`) without
re-syncing 4J. Expected: Band A red, attributed to 4J as stale; and 4J's own `sync-vectors --check`
still green, which demonstrates why Band A must exist.

**V4 — the present defect.** Run the gate unchanged against today's `main` and 4J `main`. Expected:
`failure-semantics` red (TS asserts v2 with 9 outcomes, Java reproduces v1 with 8; the added outcome has
no Java reproduction), and `trust-proof-v1` red (Band A). A gate that reports `AGREE` here is not
reading the right files.

中文：

每一条都是一次具体改动、一个预期红、以及「绿了说明闸坏了」的理由。它们是为将来的实现准备的，**现在不执行**。

**V1 —— 改一侧实现。** 改 `KeelBase4J` 的 `CanonicalJson.canonical`，让某个用例的字节不同（例如序列化前
排序键）。预期：`CanonicalJsonTest` 红并点出用例 id，闸红并归因 `(canonical-json-v1, <用例 id>, java,
与向量不一致)`。若闸仍绿、或归因到 TS，则 C 段没有在比输出。

**V2 —— 削弱断言。** 在 `Server-NestJS/src/common/audit-chain/audit-chain.reproduce.spec.ts` 里把
`expect(got).toBe(c.expectHex)` 换成 `expect(got).toMatch(/^[0-9a-f]{64}$/)`。预期：TS 对 `audit-hash-v1`
的认领从 `exact` 降到 `subset`，B 段以「强度回退」判红。若闸仍绿，它看不见情报说的那种失效形态 —— 这是
最重要的一条反向判据。

**V3 —— 语料陈旧。** 把 `Server-NestJS/specs/scenarios/trust-proof-v1.json` 的 `/6` 改成 `/5`、且不重新
同步 4J。预期：A 段红并归因 4J 陈旧；同时 4J 自己的 `sync-vectors --check` 仍是绿的 —— 这正说明 A 段必须存在。

**V4 —— 现有缺陷。** 用今天的 `main` 与 4J `main` 原样跑这道闸。预期：`failure-semantics` 红（TS 断言 v2
共 9 个结局，Java 复现 v1 共 8 个，新增的结局没有 Java 复现），`trust-proof-v1` 红（A 段）。在这里报
`AGREE` 的闸，读错了文件。

---

## 4. Boundaries / 边界

English:

**Not in this cycle.**

1. No gate implementation — no new script, no CI job, no claim files. This document is the deliverable.
2. No fix for the drift found in §1: the `v1.2.0` scenario pin, the `failure-semantics` v1/v2 split, the
   missing TS `risk-level` assertion. Each needs its own item and its own owner; naming them here is the
   contract this document keeps.
3. No full assertion-strength audit of every test in either repository. Q8 designs the differential gate;
   the audit of *non-corpus* assertions is the third leg of the intelligence trio and stays out of scope.
4. No contract or schema change, and no new vector.

**Contract fields: not required now.** The first cut is expressible with what exists: the pack-level
`tools` field, each runner's unservable set, and one claim file per repository. If a later cut needs
"not served" to be decided by the contract instead of declared by each repository, the field would be a
contract-owned per-object declaration — `specs/protocol/conformance-capabilities.json`, mapping wire
object id → `served | not-served` — with the pack-level `tools` field as the precedent. This cycle does
not need it, so under Q8's stop condition the document ends here rather than at a contract request.

**What this note does not decide.** Which side should move first to close the `failure-semantics` split
(Java to v2, or TS back to v1 — the additive rule says Java to v2); whether the 4J scenario pin should
move to the release being verified or to a fixed cadence; and whether the claim files belong in each
repository or in the contract. Those are implementation decisions that follow the gate's first run.

中文：

**本周期不做。**

1. **不实现这道闸** —— 不加脚本、不加 CI 作业、不加认领文件。本文档就是交付物。
2. **不修 §1 里发现的漂移**：`v1.2.0` 场景 pin、`failure-semantics` 的 v1/v2 分裂、TS 缺 `risk-level` 断言。
   每一项都要有自己的条目和负责人；在这里点名，是本文档要守的约。
3. **不做两仓全部测试的断言强度审计**。Q8 设计的是差分闸；对**非语料**断言的审计是情报三件套的第三条腿，
   不在本范围。
4. **不改契约、不改 schema、不加新向量**。

**契约字段：现在不需要。** 首刀用现有的东西就能表达：包级 `tools` 字段、各 runner 的不可服务集合、每仓一份
认领文件。若将来要让「不服务」由**契约**判定而不是各仓自陈，那个字段会是契约持有的逐对象声明 ——
`specs/protocol/conformance-capabilities.json`，把 wire 对象 id 映射到 `served | not-served` —— 以包级
`tools` 字段为先例。本周期不需要它，故按 Q8 的停止条件，文档停在这里，而不是停在一次契约请求上。

**本注记不决定的事。** `failure-semantics` 的分裂先由哪一侧收口（Java 抬到 v2，还是 TS 退回 v1 —— 加性规则
指向 Java 抬）；4J 的场景 pin 是跟到本次验证的版本、还是固定节奏；认领文件放在各仓还是放进契约。这些是实现
决定，等闸第一次跑完再定。

---

## 5. The "three criteria" / 「三条判据」

English:

The Q8 row says acceptance is "reviewed against the three criteria" (`2026-11-28-下周开发计划.md:44` English,
`:107` Chinese). **Those three criteria are not defined anywhere in the authoritative files.** Searched:
the weekly plan (only that one occurrence), the meeting minutes (`2026-11-28.md` — §十一 defines **five**
criteria and they belong to the main goal Q5, not to Q8), the intelligence report, and the conformance
profile. The only "three criteria" in the tree are `conformance-profile.md` §2.4's three rules for the
*replay corpus syntax* (wire objects not paths; literals only; explicit discards recorded) — a different
subject.

Rather than invent three criteria and let them pass as the official ones, this document offers its own
and says so:

1. **Coverage and attribution** — every vector and replay entry is classified per side with a strength,
   and every possible red is attributed to a side, not just reported as "they differ".
2. **Falsifiability** — at least two reverse criteria turn the gate red, one by changing an implementation
   and one by weakening an assertion.
3. **Scope conservation** — no code, no contract, no schema; where a contract field would be required,
   the document stops and names the field.

If the CTO has a different three in mind, they should replace these three; nothing downstream depends on
them except this section's number.

中文：

Q8 行写验收是「按三条判据评审通过」（`2026-11-28-下周开发计划.md:44` 英文、`:107` 中文）。**这三条判据在权威
文件里没有定义。** 已查：周计划（只有那一处出现）、周会纪要（`2026-11-28.md` —— §十一 定义的是**五条**判据，
属于主目标 Q5，不属于 Q8）、情报周报、conformance profile。树里唯一的「三条判据」是
`conformance-profile.md` §2.4 关于**重放语料语法**的三条规则（引 wire 对象不引路径；只允许字面量；显式丢弃
并记录）—— 那是另一个题目。

本文件不编三条冒名顶替，而是给出自己的三条，并明说是自己的：

1. **覆盖与归因** —— 每个向量与重放条目逐侧分类并给出强度；每一种可能的红都归因到某一侧，而不只是报
   「两边不一样」。
2. **可证伪** —— 至少两条反向判据能让闸变红，一条改实现、一条削弱断言。
3. **范围守恒** —— 无代码、无契约、无 schema；需要契约字段时，文档停下并点名该字段。

若 CTO 心里另有三条，应当用它们替换这三条；除本节这个数字外，本文件没有任何东西依赖它们。

---

## 6. Registration / 登记

English: the following are for the private-repository ledger; nothing here edits it.

- Q8 delivered: this document, branch `claude/q8-differential-design-1129`, pushed to `github`, not merged.
- Found and *not* fixed (needs its own item): 4J scenario snapshot pinned at `KeelBase v1.2.0`
  (`KeelBase4J/.github/workflows/ci.yml:265`); `failure-semantics` v1/v2 split; no TS assertion against
  `risk-level-v1`.
- Evidence level: the inventory is E1 (files read on 2026-11-29); the intelligence claims about "100+
  weakened assertions" remain E0/unverified and are used only as motivation, not as a number.

中文：以下供私库台账登记，本文件不去改它。

- Q8 交付：本文件，分支 `claude/q8-differential-design-1129`，已推 `github`，未合 main。
- 已发现、**未修**（需独立条目）：4J 场景快照钉在 `KeelBase v1.2.0`
  （`KeelBase4J/.github/workflows/ci.yml:265`）；`failure-semantics` v1/v2 分裂；TS 对 `risk-level-v1` 无断言。
- 证据等级：盘点为 E1（2026-11-29 读文件所得）；情报里「100+ 处被削弱的断言」仍为 E0/未核，只作动因引用，
  不作为数字使用。
