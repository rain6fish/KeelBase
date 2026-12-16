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
>
> **Revised 2026-11-30 after independent review (`handoff/q8-review-1129.md`).** Still design only. The
> rework makes criterion 2 hold (Band B2 reddens a weakened assertion), completes the attribution
> table, and refreshes every repository reading to 2026-11-30; §7 answers the review item by item.
>
> **2026-11-30 按独立评审（`handoff/q8-review-1129.md`）返工。** 仍是只出设计。本次重做让判据 2 成立
> （B 段新增 B2，削弱断言即判红）、补齐归因表、把每个仓库读数刷新到 2026-11-30；评审条目逐条处置见 §7。
>
> **Revised again after a second independent review (`handoff/q8-review-1130.md`, also against
> `3d7ba8c5`).** The inventory is corrected where it was wrong (`audit-hash-v1` is `exact` on 4 of its
> 9 cases on the TS side; `delegation-token-v1` is not read by TS at all), and the remaining factual
> fixes are applied; §8 answers that review item by item.
>
> **再按第二份独立评审（`handoff/q8-review-1130.md`，同样针对 `3d7ba8c5`）修订。** 盘点错处已改正
> （`audit-hash-v1` 在 TS 侧只对 9 例中的 4 例精确；`delegation-token-v1` 在 TS 侧根本没读），其余事实性
> 修正一并落上；该评审逐条处置见 §8。
>
> **Revised 2026-11-30 for weekly-plan item C4.** Every ledger row now carries an owner and an expiry,
> a growth rule with caps is written, and V2's residual blind spot is stated as a known blind spot
> (§2.6, §2.7, §9). Design only; no contract field is needed, so C4's stop condition is not reached.
>
> **2026-11-30 按周计划 C4 修订。** 例外台账每行给出负责人与到期，写下带上限的增长规则，并把 V2 的
> 残留盲点写成已知盲点（§2.6、§2.7、§9）。仍是只出设计；不需要契约字段，故未触及 C4 的停止条件。
>
> **Revised 2026-12-16 for weekly-plan R3.** The ledger now names its real file — a repository-local
> `specs/protocol/exception-ledger.json`, next to the machine-read `specs/protocol/action-production.json`,
> not the contract submodule — and says what records it today. Owner, expiry and the growth caps were
> already on every row after C4; this revision verifies them and adds the missing real-location pointer.
> Design only: no ledger file, no gate.
>
> **2026-12-16 按周计划 R3 修订。** 台账现在点名真实文件 —— 本仓的
> `specs/protocol/exception-ledger.json`，与已被脚本读取的 `specs/protocol/action-production.json`
> 同目录，而非契约 submodule —— 并写明今天由什么充当记录。负责人、到期与增长上限在 C4 已逐行落好；
> 本次核对这三项，并补上此前缺的真实位置指针。仍是只出设计：不建台账文件、不做闸。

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
two v7 samples, both registry files, the changelog and `CONTRIBUTING.md` — no vector moved. So naming
`v1.23.0` as the baseline costs nothing today, and each side's actual pin can be recorded alongside it.

中文：

有两套语料，分清它们是哪一套是前提。**协议向量**（13 个文件）住在契约仓，只读 vendored 进
`KeelBase4J/conformance/vectors/`。**场景包**（6 个文件 + `replay.schema.json`）**不属于**契约，住在
本仓 `Server-NestJS/specs/scenarios/`，同样 vendored 进 4J 的同一目录。2026-11-29 对两侧副本做了行尾
归一后的逐字节比对。

有一个事实决定整个首刀的形状：**13 个协议向量在契约 `v1.23.0` 与 `v1.24.0` 之间逐字节相同。**
v1.23.0→v1.24.0 的增量是 `schemas/v7/evidence-package.schema.json`、两份 v7 样例、两份登记表、CHANGELOG
与 `CONTRIBUTING.md` —— 没有任何向量移动。因此现在把 `v1.23.0` 定名作基线不花任何代价，同时把两侧各自的 pin
一并记下来。

### 1.1 Protocol vectors / 协议向量

English:

"Reads the vector" means the test parses that JSON file. A test that merely mentions the file in a
comment is counted as not reading it — the reference runner in the contract repository
(`runner/verify-protocol-conformance.mjs`) runs on Node but executes the *reference algorithms*, not
the TS application, so it does not stand in for a TS-side assertion.

| Vector (cases) | TS side reads it | TS strength | Java side reads it | Java strength | Verdict |
|---|---|---|---|---|---|
| `canonical-json-v1` (10) | yes — `src/common/audit-chain/audit-chain.reproduce.spec.ts:52-56` | exact, per case | yes — `CanonicalJsonTest` | exact, per case | **both** |
| `audit-hash-v1` (9) | yes — same file, **4 of 9 cases named by id** (`:58-89`: `hash-hex-format`, `chain-key-rotation`, `chain-ok`, `chain-tamper-broken2`) | exact on those 4; the other 5 are delegated by the file header (`:11-12`) to the reference runner, which §1.1 does not count | yes — `AuditChainTest` | exact hex + negative cases | **both, TS partial cases** |
| `delegation-token-v1` (5) | **no** — `src/auth/delegation-token.service.spec.ts` reads the *claims schema*, not the vector | — against the vector (it asserts the schema subset) | yes — `DelegationTokenTest` | exact on `ok` + `sub` | **Java only, on the vector** (TS asserts the claims schema) |
| `risk-level-v1` (6) | **no** — no implementation test reads it | — (strategy table covered indirectly by `governance-binding-v1.riskStrategy`) | yes — `RiskLevelTest` | exact table + per-case derivation | **Java only** |
| `governance-binding-v1` (gate table, 6 deny, 6 derivation) | yes — `src/ai/governance-binding.spec.ts:15` | exact `RISK_STRATEGY`, plus a **source-substring** check for deny words | yes — `GovernanceBindingTest` | exact (vocabulary, gate outcomes, derivation) | **both, TS partially weak** |
| `confirmation-lifecycle-v1` (3 transitions) | no | — | no | — | **neither** (superseded by v2) |
| `confirmation-lifecycle-v2` (6 transitions) | yes — `src/ai/confirmation/confirmation.store.spec.ts:70` | subset: state/outcome sets + two TTLs | yes — `ConfirmationLifecycleTest` | exact: sets + TTLs + transition table + guards | **both, Java deeper** |
| `failure-semantics-v1` (8 outcomes) | **no** | — | yes — `FailureSemanticsTest` | behavioural, one reproduction per outcome id | **Java only** |
| `failure-semantics-v2` (9 outcomes) | yes — `src/ai/failure-semantics.spec.ts:20` | **metadata only**: id uniqueness, `wireSchema` exists in registry, `failurePath` exists, coverage | yes — `FailureSemanticsTest` (9 ids) | behavioural — 8 reproduced, 1 declared boundary | **both, Java declares one boundary** |
| `ai-audit-log-outcome-v1` (24 cases) | no (prose references only) | — | yes — `AuditLogReadTest:172` | subset: `legalByAction` membership | **Java only** |
| `ai-audit-log-outcome-v2` (25 cases) | no (comment only) | — | no | — | **neither** |
| `ai-audit-log-outcome-v3` (27 cases) | no | — | yes — `ClaimReleaseTest:162` | subset: `legalByAction` membership | **Java only** |
| `ai-audit-log-release-evidence-v1` (5 cases) | no | — | yes — `ReleaseEvidenceVectorTest` | exact legality per case + readability | **Java only** |

Counts: 5 asserted by both sides on the same corpus file (canonical, audit-hash, governance-binding,
confirmation-v2, failure-v2); 6 by Java only (delegation-token — the TS test reads the claims schema,
not the vector — risk-level, failure-v1, outcome-v1, outcome-v3, release-evidence); 0 by TS only;
2 by neither (confirmation-v1, outcome-v2).

Assertion-strength distribution, counting the 13 vectors per side:

| Strength | TS | Java |
|---|---|---|
| exact on every case (compute from the vector, compare equality) | 2 (canonical, governance-binding) | 6 (canonical, audit-hash, delegation, risk-level, governance-binding, confirmation-v2) |
| exact on the named cases only (`cases = [ids]`) | 1 (audit-hash — 4 of 9) | 0 |
| behavioural (one reproduction per outcome id) | 0 | 2 (failure-v1; failure-v2 — 8 reproduced, 1 declared boundary) |
| subset (some fields / membership only) | 1 (confirmation-v2) | 3 (outcome-v1, outcome-v3, release-evidence — legality exact, field-limited) |
| parse / binding only (no expected output compared) | 1 (failure-v2) | 0 |
| does not read the file | 8 (delegation-token, risk-level, confirmation-v1, failure-v1, outcome-v1, outcome-v2, outcome-v3, release-evidence) | 2 (confirmation-v1, outcome-v2) |

Two labels were tightened after the 2026-11-30 review: `audit-hash-v1` is `exact` only on the four
cases the TS test names, and `delegation-token-v1` is not read by the TS side at all — its `subset`
claim is about the claims schema. Hence 8 unread and six single-sided vectors.

Two numbers deserve stating plainly, because they are what the intelligence report predicted:

1. **The strongest assertion on the TS side is weaker than its Java twin in two places** — delegation-token
   (the TS side never reads the vector; it asserts the claims schema) and confirmation-lifecycle-v2
   (sets+TTL vs. transitions+guards).
2. **Six vectors are asserted by exactly one implementation.** A green run on either side says nothing
   about the other for those six.

中文：

「读该向量」指测试解析了那个 JSON 文件。只在注释里提到文件名的，算作不读 —— 契约仓的参考 runner
（`runner/verify-protocol-conformance.mjs`）确实跑在 Node 上，但它执行的是**参考算法**、不是 TS 应用，
所以不能替代 TS 侧断言。

| 向量（用例数） | TS 读它 | TS 强度 | Java 读它 | Java 强度 | 判定 |
|---|---|---|---|---|---|
| `canonical-json-v1` (10) | 是 —— `src/common/audit-chain/audit-chain.reproduce.spec.ts:52-56` | 精确，逐例 | 是 —— `CanonicalJsonTest` | 精确，逐例 | **两侧** |
| `audit-hash-v1` (9) | 是 —— 同文件，**9 例中 4 例按 id 断言**（`:58-89`：`hash-hex-format`、`chain-key-rotation`、`chain-ok`、`chain-tamper-broken2`） | 这 4 例精确；其余 5 例由文件头（`:11-12`）交给参考 runner，而 §1.1 不计参考 runner | 是 —— `AuditChainTest` | 精确 hex + 反例 | **两侧，TS 只覆盖部分用例** |
| `delegation-token-v1` (5) | **否** —— `src/auth/delegation-token.service.spec.ts` 读的是 *claims schema*，不是向量 | —— 对向量而言不读（它断言的是 schema 子集） | 是 —— `DelegationTokenTest` | `ok` 与 `sub` 精确 | **仅 Java，对向量而言**（TS 断言的是 claims schema） |
| `risk-level-v1` (6) | **否** —— 无实现测试读它 | ——（策略表经 `governance-binding-v1.riskStrategy` 间接覆盖） | 是 —— `RiskLevelTest` | 精确表 + 逐例派生 | **仅 Java** |
| `governance-binding-v1`（门控表、6 条 deny、6 条派生） | 是 —— `src/ai/governance-binding.spec.ts:15` | `RISK_STRATEGY` 精确；deny 词只查**源码子串** | 是 —— `GovernanceBindingTest` | 精确（词表、门控结局、派生） | **两侧，TS 部分偏弱** |
| `confirmation-lifecycle-v1` (3 条迁移) | 否 | —— | 否 | —— | **两侧都没有**（被 v2 取代） |
| `confirmation-lifecycle-v2` (6 条迁移) | 是 —— `src/ai/confirmation/confirmation.store.spec.ts:70` | 子集：状态/结局集合 + 两个 TTL | 是 —— `ConfirmationLifecycleTest` | 精确：集合 + TTL + 迁移表 + 守卫 | **两侧，Java 更深** |
| `failure-semantics-v1` (8 个结局) | **否** | —— | 是 —— `FailureSemanticsTest` | 行为级，每个结局 id 一处复现 | **仅 Java** |
| `failure-semantics-v2` (9 个结局) | 是 —— `src/ai/failure-semantics.spec.ts:20` | **只做元数据**：id 唯一、`wireSchema` 在登记表、`failurePath` 存在、覆盖门 | 是 —— `FailureSemanticsTest`（9 个 id） | 行为级 —— 8 个复现、1 个声明边界 | **两侧，Java 声明一个边界** |
| `ai-audit-log-outcome-v1` (24 例) | 否（只有散文引用） | —— | 是 —— `AuditLogReadTest:172` | 子集：`legalByAction` 成员资格 | **仅 Java** |
| `ai-audit-log-outcome-v2` (25 例) | 否（只有注释） | —— | 否 | —— | **两侧都没有** |
| `ai-audit-log-outcome-v3` (27 例) | 否 | —— | 是 —— `ClaimReleaseTest:162` | 子集：`legalByAction` 成员资格 | **仅 Java** |
| `ai-audit-log-release-evidence-v1` (5 例) | 否 | —— | 是 —— `ReleaseEvidenceVectorTest` | 逐例合法性精确 + 可读性 | **仅 Java** |

计数：两侧对**同一语料文件**都有断言的 5 个（canonical、audit-hash、governance-binding、confirmation-v2、
failure-v2）；仅 Java 断言的 6 个（delegation-token —— TS 测试读的是 claims schema、不是向量 —— 以及
risk-level、failure-v1、outcome-v1、outcome-v3、release-evidence）；仅 TS 断言的 0 个；两侧都没有的
2 个（confirmation-v1、outcome-v2）。

断言强度分布（13 个向量，按侧计）：

| 强度 | TS | Java |
|---|---|---|
| 逐例精确（从向量算，等值比较） | 2（canonical、governance-binding） | 6（canonical、audit-hash、delegation、risk-level、governance-binding、confirmation-v2） |
| 只对点名用例精确（`cases = [ids]`） | 1（audit-hash —— 9 例中的 4 例） | 0 |
| 行为级（每个结局 id 一处复现） | 0 | 2（failure-v1；failure-v2 —— 8 复现、1 声明边界） |
| 子集（只比部分字段 / 成员资格） | 1（confirmation-v2） | 3（outcome-v1、outcome-v3、release-evidence 属「合法性子集」） |
| 只解析 / 只做绑定（不比期望输出） | 1（failure-v2） | 0 |
| 不读文件 | 8（delegation-token、risk-level、confirmation-v1、failure-v1、outcome-v1、outcome-v2、outcome-v3、release-evidence） | 2（confirmation-v1、outcome-v2） |

2026-11-30 的评审之后收紧了两处标签：`audit-hash-v1` 只在 TS 测试点名的那 4 个用例上算精确；
`delegation-token-v1` 在 TS 侧根本不读 —— 它的「子集」说的是 claims schema。于是 TS 不读 8 个、单侧断言
6 个。

有两个数字要直说，它们正是情报预期的形态：

1. **TS 侧最强的断言，在两处弱于它的 Java 对应物** —— delegation-token（TS 侧从不读该向量，只断言 claims
   schema）与 confirmation-lifecycle-v2（集合+TTL vs 迁移表+守卫）。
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

Six packs. The *replay* half of each pack that carries one is the Extended-layer neutral corpus
(`conformance-profile.md` §2.4); `security-showcase-v1` and `failure-path-v1` carry no replay
(`replay: null`) and are TS-only binding and drift gates. Where a replay exists, both sides run a
runner; each asserts the exact set of entries it replayed and the exact set it recorded as unservable,
so neither can silently skip.

| Pack | TS runner | Java runner | Verdict |
|---|---|---|---|
| `golden-application-v1` | 6 entries replayed (`test/scenario-replay.e2e-spec.ts`) | 5 replayed + 1 unservable (`governance_view`) | both, coverage differs |
| `trust-proof-v1` | 4 entries replayed | 1 replayed (`revoke_effect`) + 3 unservable | both, **same content since 4J `060bd13`**; coverage differs (see below) |
| `cross-entry-v1` | 4 replayed | 4 unservable | both (same file, opposite classification) |
| `failure-path-v1` | binding gate (`src/ai/failure-semantics.spec.ts:18`) | — | TS only |
| `security-showcase-v1` | pack drift gate, `replay: null` | — | TS only |
| `demo-intent-v1` | TS machine-copy drift gate | — | TS only |
| `replay.schema.json` | syntax gate (`src/ai/scenarios-pack.spec.ts`) | — | TS only |

**`trust-proof-v1` was the sharp case; since 2026-11-29 it is no longer one.** When this document was
first written (08:17:53), the TS copy said `"format": "keelbase-audit-evidence/6"` and the 4J copy said
`/4`, because the 4J snapshot had been synced from main-repo `v1.2.0` and the `/6` rewrite landed later.
At 10:04:17 the same day, 4J `060bd13` raised the scenario pin to `v1.5.1` and re-synced the snapshot;
both copies now read `/6` (`KeelBase4J/conformance/vectors/scenarios/trust-proof-v1.json:74`,
`Server-NestJS/specs/scenarios/trust-proof-v1.json:74`), re-read on 2026-11-30. The pin lives at
`KeelBase4J/.github/workflows/ci.yml:284-294` (`ref: v1.5.1`); the `ci.yml:265` / `v1.2.0` this document
first cited was already stale when written — 4J `d5cbe59` had raised it to `v1.5.0` nine minutes before.

What survives is structural, and it is why Band A still has to exist: 4J's
`scripts/sync-vectors.sh --check` compares the snapshot to the tag its own `ci.yml` names, so it is
**green by construction** — it cannot see a snapshot that matches its pin while lagging the corpus the
TS side runs. And the TS-side gate `scripts/check-java-vector-sync.mjs` **does not compare scenarios at
all** (no occurrence of `scenario` in the file). Neither existing gate relates the two scenario corpora
to each other.

The coverage split stays real and is now what Band C has to judge: TS replays 4 entries; Java replays 1
and records 3 as unservable.

中文：

六个包。带 *replay* 的包里，其 replay 部分就是 Extended 层中性语料（`conformance-profile.md` §2.4）；
`security-showcase-v1` 与 `failure-path-v1` 没有 replay（`replay: null`），是仅 TS 的绑定门与漂移门。有
replay 的包里两侧各有 runner，各自断言**实际重放了哪些条目**、**把哪些记为不可服务**，所以谁都跳不过去。

| 包 | TS runner | Java runner | 判定 |
|---|---|---|---|
| `golden-application-v1` | 重放 6 条（`test/scenario-replay.e2e-spec.ts`） | 重放 5 条 + 不可服务 1 条（`governance_view`） | 两侧，覆盖不同 |
| `trust-proof-v1` | 重放 4 条 | 重放 1 条（`revoke_effect`）+ 不可服务 3 条 | 两侧，**自 4J `060bd13` 起内容相同**；覆盖不同（见下） |
| `cross-entry-v1` | 重放 4 条 | 4 条全不可服务 | 两侧（同一文件，相反的分类） |
| `failure-path-v1` | 绑定门（`src/ai/failure-semantics.spec.ts:18`） | —— | 仅 TS |
| `security-showcase-v1` | 包漂移门，`replay: null` | —— | 仅 TS |
| `demo-intent-v1` | TS 机器副本漂移门 | —— | 仅 TS |
| `replay.schema.json` | 语法门（`src/ai/scenarios-pack.spec.ts`） | —— | 仅 TS |

**`trust-proof-v1` 曾是那个尖锐的例子；自 2026-11-29 起不再是。** 本文件初写时（08:17:53），TS 副本写
`"format": "keelbase-audit-evidence/6"`、4J 副本写 `/4`，因为 4J 快照是从主仓 `v1.2.0` 同步的、`/6` 改写在其后。
同日 10:04:17，4J `060bd13` 把场景 pin 抬到 `v1.5.1` 并重新同步快照；两侧现在都读 `/6`
（`KeelBase4J/conformance/vectors/scenarios/trust-proof-v1.json:74`、
`Server-NestJS/specs/scenarios/trust-proof-v1.json:74`），2026-11-30 复核。pin 现在在
`KeelBase4J/.github/workflows/ci.yml:284-294`（`ref: v1.5.1`）；本文件初稿引的 `ci.yml:265` / `v1.2.0`
在写作时就已陈旧 —— 4J `d5cbe59` 在此前九分钟已把它抬到 `v1.5.0`。

活下来的是结构性的那一点，也正是 A 段仍须存在的理由：4J 的 `scripts/sync-vectors.sh --check` 拿快照与
**它自己 `ci.yml` 点名的 tag** 比，于是**按构造就是绿的** —— 它看不见一份与自身 pin 相符、却落后 TS 侧
所跑语料的快照。而 TS 侧的闸 `scripts/check-java-vector-sync.mjs` **根本不比场景**（文件里没有一次
`scenario`）。现有两道闸都不能把两套场景语料相互对上。

覆盖分裂仍然真实，现在是 C 段要判的东西：TS 重放 4 条；Java 重放 1 条、另记 3 条不可服务。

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
3. Six machine-readable artifacts produced by the two test runs:
   - TS: jest `--json` report for the conformance spec subset.
   - TS: a **per-case observation record** (`corpus file, case id → computed output`), written by the
     conformance helper that performs each equality comparison.
   - TS: the replay runner's classification table (JSON).
   - Java: surefire JUnit XML for the conformance test classes.
   - Java: the same per-case observation record, written by its conformance helper.
   - Java: the replay runner's classification table (JSON).
4. One **claim file** per repository, checked in, declaring per corpus file: `strength` ∈
   `{exact, subset, parse, skip}`, `cases` ∈ `all | [ids]`, and `supersedes` (the vector id this file
   replaces, `null` if none — what must-be-red 5 and allowed-difference 6 are checked against), plus a
   `note` for every `skip`.

The claim file is the piece that does not exist today and that makes assertion strength auditable. It
is derived by hand once (from §1), then gated against the observation record rather than against
itself: a claim is accepted only if the record shows the same cases with computed values (§2.4 B2).
Jest `--json` and surefire XML carry pass/fail at **test-name** granularity — `canonical`'s 10 cases
sit inside one `it()` — so they answer only "did the spec run". The record is the per-case evidence
that an equality comparison happened.

### 2.3 What each side runs

- **TS**: `jest` over the conformance spec subset (the four vector-reading spec files in §1.1 —
  `audit-chain.reproduce.spec.ts` reads two of the five vectors) plus
  `test/scenario-replay.e2e-spec.ts`. Not the full e2e suite — this gate judges corpus agreement, not
  the whole application.
- **Java**: `mvn -pl keelbase4j-protocol,keelbase4j-runtime test` limited to the conformance classes in
  §1.1 plus `ScenarioReplayTest`. Read at 4J's own pin, not at this repository's.

Neither side is asked to run the other's suite. The gate compares *artifacts*, so the two runs may be
in different CI jobs as long as the report carries the commit SHA of both repositories.

### 2.4 How the comparison works — three bands

**Band A — corpus identity, with one named source per corpus.** For each vendored vector: byte-equal
(after EOL normalisation) to the contract at the side's pin. For scenarios there is **one basis, not
two**: the main-repo tag named in 4J's `ci.yml` (`ref: v1.5.1` today), which must be **not older than
the release this run is verifying**. Both sides' copies are compared to that tag; the side that differs
from it is stale relative to the named source, and the report prints the tag. A hand-edited TS copy is
therefore attributed to TS, not to 4J — while a main-repo copy that differs because it is *newer* than
the tag means the pin lags, and the report attributes that to the repository whose `ci.yml` names the
tag.

Before any case is judged, Band A also checks that the two artifacts **can be related at all**: the 4J
ref must be at or after the commit at which its scenario snapshot matches that tag, and the contract
pin must be a version both sides answer for. A pairing that cannot be related is `INCOMPARABLE` — red,
naming the run rather than a side — and no per-item verdict is issued on it. Reuses
`check-java-vector-sync.mjs` for vectors and schemas; adds the scenario half that neither existing gate
covers.

**Band B — claim identity, backed by an observation.**
*B1 — claim against claim.* For each vector: if one side declares `exact` and the other `skip`, that is
`ONE-SIDED` and red, unless the skip is in the exception ledger with an unexpired entry (§2.6).
Strength may **not decrease** versus the previous commit's claim file without such an entry.
*B2 — claim against record.* A claim is not self-certifying. For every case a side claims `exact`, that
side's per-case observation record must contain the case with a computed value; every case in the
record must be claimed; a case claimed `exact` with no observation is red `CLAIM_UNBACKED`, attributed
to the claiming side. The record is per case even where a test loops over every case inside one
`it()` — jest names the test, the helper names the case. The observation is written by the helper that
performs the comparison, so an assertion that stops comparing stops writing: replacing
`expect(got).toBe(c.expectHex)` with a format
regex leaves the test green but removes the case from the record, and B2 reds. This is the mechanism
behind V2 — the one that lets the band see the "100+ weakened assertions" neither jest `--json` nor
surefire XML can show. B2 does not judge whether the comparison is meaningful, and does not need to:
Band C compares the recorded value to the vector itself. What B2 cannot see — a helper that records
the vector's expected value instead of a computed one — is the blind spot stated in §2.7.

**Band C — behaviour identity.** For each vector case both sides declare `exact`: compare the recorded
outputs **to each other and to the vector's expected value** — the observation records of §2.2 item 3
are what make a computed value available; without them this band would have only pass/fail to compare.
For each replay entry: compare the two classifications; where both replay, compare the observation
projected onto the fields the corpus names. A difference in a field the corpus does not name is not
compared (free text, ordering, identifiers).

Four verdicts, one per corpus item, and they are the whole output:
`AGREE` (both assert, both match, and match each other) · `DIVERGENT` (at least one mismatches the
vector or the two mismatch each other) · `UNASSERTED` (fewer than both sides assert it; **red** unless
the side that does not assert has an approved exception or an unservable record with a
machine-checkable reason) · `INCOMPARABLE` (the run's two artifacts cannot be related; red before
per-item judgment). An excused `UNASSERTED` item is printed with its reason and counted in the exception
ledger's served-deficit total — visible, not silently green.

### 2.5 Attribution — which side is at fault

The contract is the oracle, not the other implementation. Attribution follows from that:

| Situation | Attribution |
|---|---|
| A matches the vector, B does not | **B** — B's implementation or B's runner mapping |
| A and B both mismatch the vector, differently | **both**, plus a question for the contract: the vector may be under-specified |
| A asserts, B has no consumer, no unservable record and no exception | **B** (as `UNASSERTED`, red) |
| A asserts, B records the case unservable with a machine-checkable reason | **no side is at fault on this item**: it prints as `UNASSERTED`, is not red, and is counted in the exception ledger's served-deficit total |
| Neither side asserts, and neither records it unservable | **both** — each side owes a claim or an unservable record (`NEITHER_SIDE`) |
| A's copy differs from the contract, B's matches | **A** — stale or hand-edited snapshot |
| Scenario copies differ | the side whose copy differs from the tag named in 4J's `ci.yml`; if the main-repo copy is merely newer than the tag, the lagging pin, i.e. the repository that names the tag. The tag is printed in the report |
| Both green, but one claim's strength fell | the side whose claim fell — this is a *weakening*, not a divergence |
| A replay entry both sides replay differs | the side that differs from the corpus expectation; if both differ, **both**, plus the contract question |
| One side asserts the superseding version, the other the frozen predecessor, and the newer version adds cases | the side still on the frozen predecessor — it owes the superseding version |
| The named scenario tag lags the release under verification | the repository whose pin names it (4J's `ci.yml`) — a pin raise, not a code fix |
| A frozen case id's body changed in the superseding version | the side that edited the case body |
| A side claims `exact` but its record has no observation for the case | the claiming side (`CLAIM_UNBACKED`) |
| The two runs' artifacts cannot be related (pin or commit relation fails) | **no side — the run** (`INCOMPARABLE`); fixed by pinning, not by code |
| A red is answered by adding an exception entry | **the exception** (`EXCEPTION_GROWTH`) unless the same commit carries the ledger's approval record; owner and expiry named in the report |
| A vector added after the baseline stays unclaimed on a side past its window | the side(s) with no claim (`NEW_VECTOR_UNCLAIMED`, §2.6) |

Every red line in the report names `(vector|pack, case|entry, side|run|exception, reason)`. A red
against a corpus item that cannot be attributed to a side is itself a gate defect; `INCOMPARABLE` is
the one red that deliberately names the run, and it stops per-item judgment rather than answering it.

### 2.6 Allowed differences, the exception ledger, and must-be-red

An allowed difference is never granted in prose; it exists only as an entry in one checked-in
**exception ledger**. The ledger's own location is not left to prose either:

- **The file** is `specs/protocol/exception-ledger.json` in this repository — the sibling of the real,
  machine-read `specs/protocol/action-production.json` that `scripts/check-cross-side-actions.mjs`
  already consumes (the `java-vector-drift` job runs it at `.github/workflows/ci.yml:729`). It is a
  repository file, **not** the contract submodule at `Server-NestJS/specs/protocol`, which CI forbids
  editing (`.github/workflows/ci.yml:611-650`). The differential gate will read it the way the
  cross-side gate reads its registry; 4J is checked out on the same runner (the `java-vector-drift`
  pattern, §2.2), so the ledger is a file of the repository that runs the gate.
- **Today (design only) no ledger file exists.** The allowed differences are recorded by the six-class
  table below and by the private design's initial rows (`KeelBase4TS/Q8-差分验证设计_2026-11-28.md`
  §4.5, already cross-referenced in §9); the first run that creates the file carries them over
  unchanged.

Each entry carries:

- `id`, `reason`, and the exact `(corpus file, case|entry, side)` it covers;
- `requested_by`, `owner` — the named role that opens and keeps the entry — and `approved_by`,
  `approved_on`, where the approver must be a named role **other than `owner`**;
- `answers_red` — the run or commit at which the item first reddened; an entry that answers no red is
  not an exception;
- `lapses_when` — the condition under which the entry stops excusing (e.g. "Java serves
  `evidence_root`") — and `review_by`, no later than the next release after the one that added the
  entry and in no case later than 2027-01-31 (the design's proposed hard stop; an approver may set an
  earlier date, never a later one);
- `evidence` — the path that makes the reason checkable (a document, a pack's `tools` declaration, a
  `wire-object-endpoints.md` row).

Rules the gate applies to the ledger:

1. **Per-row expiry.** An entry past `review_by`, or whose `lapses_when` condition has come true,
   stops excusing; the item reds as if the entry were absent. A condition that has come true deletes
   the entry in that release, never renews it. Renewal is a new approval recorded in the ledger, never
   a silent extension, and no entry may be renewed more than twice; a third renewal needs a written
   CTO ruling recorded as `ruling_ref`.
2. **Growth: admission, caps, review, over-limit.**
   - *Admission.* Only `owner` opens an entry; `approved_by` must name a different role; both and
     `answers_red` land in the same commit as the red. An entry with no `answers_red`, or whose
     `approved_by` is its `owner`, is red `EXCEPTION_GROWTH` — entries are not opened in advance.
   - *Caps.* At most 3 standing entries (one each for allowed differences 2–4), at most 7 case-level
     entries (allowed differences 1, 5 and 6), at most 6 corpus items (vectors plus scenario packs)
     excused at any time with at most 2 of them packs, and at most 2 new case-level entries per
     release cycle.
   - *Review.* Every release, before the tag, each live entry is re-derived against its `lapses_when`
     by its `owner` and re-affirmed by its `approved_by` (rule 1 already requires the two roles to
     differ); the release checklist records both names, and an entry the approver does not re-affirm
     reds the gate.
   - *Net growth.* A net increase across two consecutive releases forces an architecture review,
     recorded as `review_ref`, even when every addition was individually approved.
   - *Over any cap.* `EXCEPTION_GROWTH`, red regardless of approvals. Raising a cap is an amendment
     to this document, not a ledger edit.
3. **Exact scope.** An entry covers the named tuple only and never transfers to another case.
   Re-checking re-derives that the named capability is still the missing one: if Java later serves
   `evidence_root`, allowed-difference 1 lapses and its entry must be deleted, not reinterpreted.
4. **No entry overrides must-be-red 2 or 3** — both sides `exact` and diverging, or both replaying and
   diverging. Those are the gate's reason to exist.

Allowed, each only with its ledger entry — and each with the owner and expiry the entry must carry:

| # | Allowed difference | Covers | Owner (role) | Approver (role, ≠ owner) | Expiry |
|---|---|---|---|---|---|
| 1 | Java produces no evidence package or root (Q11 boundary, `docs/evidence-package-producer-boundary-2026-11-28.md`); reason `q11-boundary` | `evidence_root`, Java side | `java-owner` | `cto` | `lapses_when`: Java serves `evidence_root`; hard stop 2027-01-31 |
| 2 | Transport and path freedom — SSE vs JSON, HTTP verbs, `/api/v1` prefix (profile §2.4 criterion ①) | profile-level, all packs | `contract-owner` | `arch-review` | `lapses_when`: `conformance-profile.md` §2.4 ① is revised; re-affirmed at each contract revision; hard stop 2027-01-31 |
| 3 | Confirmation tokens and decision objects out of replay (N6-b ruling, 2026-09-24) | profile-level | `contract-owner` | `arch-review` | `lapses_when`: the N6-b ruling is revisited; re-affirmed at each contract revision; hard stop 2027-01-31 |
| 4 | Free text (`reason`, `basis`) compared **by shape** — same JSON type as the schema declares, non-empty strings; wording, length and ordering are not compared | definition-level | `contract-owner` | `arch-review` | `lapses_when`: the schema types these fields as something narrower than string; re-affirmed at each contract revision; hard stop 2027-01-31 |
| 5 | Application-surface gaps — a tool the pack declares but a runtime does not register (`delete_customer`), or an object a runtime does not expose over HTTP (`permission-decision`) | one row per named case | the non-serving side (`java-owner` or `ts-owner`) | `cto` | `lapses_when`: the runtime registers or exposes it; hard stop 2027-01-31 |
| 6 | Frozen-history files under the superset rule below | one row per frozen vector | the side still on the predecessor | `cto` | `lapses_when`: every superseding case is asserted on both sides; hard stop 2027-01-31 |

Allowed difference 6 still requires all three of: (a) the other side asserts the superseding version
**and its claim file records the superseded vector in `supersedes`**, (b) the superseding version is a
superset **by case id**, and (c) every frozen case id appears in it with an unchanged case body. (b)
fails with a new case — that is must-be-red 5. (c) fails with a case body changed under the same id —
that is `FROZEN_CASE_CHANGED`, not an allowed difference. The evidence for the machine-readable half
of allowed difference 5 is the pack's `tools` field; the per-repo `docs/wire-object-endpoints.md`
tables make the HTTP half auditable. Allowed difference 1's evidence is the Q11 boundary document.

No class-6 row exists at the time of writing. §1.1 shows no frozen vector where one side asserts the
superseding version while the other asserts only the predecessor with (a)–(c) all holding:
`failure-semantics-v1` fails (b) because v2 adds a case (must-be-red 5), and the TS side asserts no
superseding `ai-audit-log-outcome` version at all. `confirmation-lifecycle-v1` and `outcome-v2` are
asserted by neither side, so what they need is an unservable record on both sides (or a class-6 entry
once a side claims), not a one-sided allowance. The row is written now so the first qualifying case
finds its owner and expiry before it is granted.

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
8. A case claimed `exact` with no observation in that side's record (`CLAIM_UNBACKED`).
9. A run whose two sides' artifacts cannot be related (`INCOMPARABLE`).
10. An exception entry added without its approval record or `answers_red`, self-approved
    (`approved_by` = `owner`), carried over a cap, or used past `review_by` (`EXCEPTION_GROWTH`).
11. A vector added after the baseline with no `exact` claim on both sides and no unexpired entry, one
    release cycle after it lands (`NEW_VECTOR_UNCLAIMED`).
12. A frozen case id whose body changed in the superseding version (`FROZEN_CASE_CHANGED`).

中文：

### 2.1 基线

协议向量与重放都用契约 `v1.23.0`，因为 (a) 两侧都支持它，(b) 它的向量与 `v1.24.0` 逐字节相同。报告里
记录两侧各自的真实 pin；pin 更新的那一侧，只在两边都有的文件上与基线比较，多出来的文件**列出、不判**。

### 2.2 输入

1. 本仓在待合提交上，契约 submodule 在其 pin。
2. `KeelBase4J` 在某一个 ref（今天取 `main`；现有 `java-vector-drift` 作业已经在同一 runner 上检出它），
   ref 记入报告。
3. 两轮测试产出的六份机器可读件：TS 的 jest `--json`（限 conform 的 spec 子集）；TS 的**逐用例观测记录**
   （`语料文件, 用例 id → 计算所得输出`，由做等值比较的 conform 助手写出）；TS 重放 runner 的分类表；
   Java 的 surefire JUnit XML（限 conform 测试类）；Java 的同一份逐用例观测记录（其 conform 助手写出）；
   Java 重放 runner 的分类表。
4. 每仓一份**认领文件**（checked in）：逐语料文件声明 `strength` ∈ `{exact, subset, parse, skip}`、
   `cases` ∈ `all | [ids]`，以及 `supersedes`（本文件取代的向量 id，没有则为 `null` —— 必须红 5 与允许 6
   都拿它来判定），每个 `skip` 带 `note`。

认领文件是今天不存在的那块拼图，也是断言强度变得可审计的原因。它按 §1 手工推导一次，之后不是拿它自证，而是
拿它与观测记录对账：只有记录里出现同样的用例、且带有计算值，认领才算数（§2.4 B2）。jest `--json` 与 surefire
XML 只在**测试名**粒度给通过/失败 —— `canonical` 的 10 例就在一个 `it()` 里 —— 只能回答「这个 spec 跑没跑」；
逐用例的证据是记录，它证明**发生过**一次等值比较。

### 2.3 两侧各跑什么

- **TS**：`jest` 跑 §1.1 里四个读向量的 spec 文件（`audit-chain.reproduce.spec.ts` 读其中两个向量），加
  `test/scenario-replay.e2e-spec.ts`。不跑全量 e2e ——
  这道闸判的是语料一致性，不是整个应用。
- **Java**：`mvn -pl keelbase4j-protocol,keelbase4j-runtime test`，限 §1.1 的 conform 测试类加
  `ScenarioReplayTest`。按 4J**自己的** pin 读，不按本仓的。

不要求任何一侧跑对方的套件。闸比的是**产物**，所以两轮跑可以在不同 CI 作业里，只要报告带上两仓的提交 SHA。

### 2.4 怎么比 —— 三段

**A 段 · 语料同一性，且每套语料只有一个点名来源。** 每个 vendored 向量：与「该侧 pin 处的契约」行尾归一后
逐字节相同。场景文件只有**一个基准、不是两个**：4J `ci.yml` 点名的那个主仓 tag（今天是 `ref: v1.5.1`），它
**不得早于本次验证的版本**。两侧副本都对这个 tag 比；与它不同的那一侧即相对点名来源陈旧，报告打印该 tag。
于是被手改的 TS 副本归因到 TS，而不是 4J；而主仓副本之所以不同、是因为它**比 tag 新**，那意味着 pin 落后，
报告把它归给点名该 tag 的那个仓。

在判任何用例之前，A 段还核两件产物**能不能对上**：4J 的 ref 必须不早于「其场景快照与该 tag 相符」的那个提交，
契约 pin 必须是两侧都作答的版本。对不上的组合判 `INCOMPARABLE` —— 红，点名的是**这一轮跑**而不是某一侧 ——
并且不再出任何逐项判决。向量与 schema 复用 `check-java-vector-sync.mjs`；补上现有两道闸都没覆盖的场景那一半。

**B 段 · 认领同一性，且认领要有观测背书。**
*B1 —— 认领对认领。* 逐向量：一侧 `exact`、另一侧 `skip` ⇒ 判 `ONE-SIDED` 并变红，除非该 skip 在例外台账里
且条目未过期（§2.6）。强度**不得**较上一提交的认领文件下降，除非有同样的条目。
*B2 —— 认领对记录。* 认领不自证。一侧认领 `exact` 的每个用例，必须出现在该侧的逐用例观测记录里并带计算值；
记录里的每个用例都必须被认领；认领了 `exact` 却没有观测的用例判红 `CLAIM_UNBACKED`，归因到认领那一侧。记录
逐用例，即使测试在一个 `it()` 里循环跑完全部用例 —— jest 给的是测试名，助手给的是用例名。观测由做比较的助手
写出，所以**停止比较就停止记录**：把 `expect(got).toBe(c.expectHex)` 换成格式正则，测试照样绿，
但该用例从记录里消失，B2 变红。这就是 V2 背后的机制 —— 它让这一段看得见「100+ 处被削弱断言」那种 jest
`--json` 与 surefire XML 都显示不出的形态。B2 不判比较是否有意义，也不需要：C 段拿记录下来的值与向量本身比。
B2 看不见的是「助手记录的是向量的期望值、而不是计算值」那种削弱 —— 那是 §2.7 写明的盲点。

**C 段 · 行为同一性。** 两侧都声明 `exact` 的每个向量用例：把记录下来的输出**互比、也比向量的期望值** ——
§2.2 第 3 项那份观测记录正是「计算值」的来源；没有它，这一段只有通过/失败可比。每条重放条目：比两侧的分类；
两侧都重放的，把观测投影到语料点名的字段上再比。语料没点名的字段（自由文本、顺序、标识符）不比。

每个语料项一个判决，判决就是全部输出：`AGREE`（两侧都断言、都与向量一致、且彼此一致）· `DIVERGENT`（至少
一侧与向量不一致，或两侧彼此不一致）· `UNASSERTED`（不足两侧断言；**判红**，除非没断言的那一侧有已批准例外、
或有附机读理由的不可服务记录）· `INCOMPARABLE`（两件产物对不上；在逐项判决之前就红）。被豁免的 `UNASSERTED`
项连着理由一起打印，并计入例外台账的「服务缺口」总数 —— 看得见，不是悄悄变绿。

### 2.5 归因 —— 算谁的

契约是 oracle，不是另一份实现。归因由此推出：

| 情形 | 归因 |
|---|---|
| A 与向量一致、B 不一致 | **B** —— B 的实现或 B 的 runner 映射 |
| A、B 都与向量不一致，且不一致的方式不同 | **两者**，并向契约提一个问题：向量可能欠规定 |
| A 有断言、B 没有消费者、也没有不可服务记录与例外 | **B**（记 `UNASSERTED`，红） |
| A 有断言、B 以机读理由记该用例不可服务 | **本项不归咎任何一侧**：打印为 `UNASSERTED`、不红，计入例外台账的「服务缺口」总数 |
| 两侧都没有断言，也都没有记为不可服务 | **两者** —— 每侧都欠一份认领或一条不可服务记录（`NEITHER_SIDE`） |
| A 的副本与契约不同、B 的相同 | **A** —— 快照陈旧或被手改 |
| 场景副本不同 | 与 4J `ci.yml` 点名的 tag 不同的那一侧；若主仓副本只是比 tag 新，则是落后的 pin，即点名该 tag 的那个仓。该 tag 在报告里点名 |
| 两侧都绿，但一侧认领强度下降 | 强度下降的那一侧 —— 这是**削弱**，不是分歧 |
| 两侧都重放的条目观测不同 | 与语料期望不同的那一侧；两侧都不同 ⇒ **两者**，并向契约提问 |
| 一侧断言取代版本、另一侧断言冻结前身，且新版本加了用例 | 仍在冻结前身上的那一侧 —— 它欠取代版本 |
| 点名的场景 tag 落后于本次验证的版本 | pin 点名它的那个仓（4J 的 `ci.yml`）—— 靠抬 pin 解决，不是改代码 |
| 冻结用例 id 的用例体在取代版本里被改 | 改动用例体的那一侧 |
| 一侧认领 `exact`，但其记录里没有该用例的观测 | 认领那一侧（`CLAIM_UNBACKED`） |
| 两轮读数对不上（pin 或提交关系不成立） | **不归咎某一侧，归咎这一轮跑**（`INCOMPARABLE`）；靠钉版解决，不靠改代码 |
| 一条红靠新增例外条目回应 | **归咎例外**（`EXCEPTION_GROWTH`），除非同一提交带着台账里的批准记录；负责人与到期日在报告里点名 |
| 基线之后新增的向量，超过窗口仍在一侧无认领 | 无认领的那一侧（`NEW_VECTOR_UNCLAIMED`，§2.6） |

报告里每条红都点名 `(向量|包, 用例|条目, 侧|跑|例外, 理由)`。针对语料项、却归不到某一侧的红，本身就是这道闸
的缺陷；`INCOMPARABLE` 是唯一故意点名「这一轮跑」的红，它中止逐项判决，而不是替逐项判决作答。

### 2.6 允许的差异、例外台账与必须红

允许的差异从不靠散文授予；它只以**一份**已签入的**例外台账**里的一条条目存在。台账本身的位置同样不靠散文交代：

- **文件**是本仓的 `specs/protocol/exception-ledger.json` —— 与真实存在、已被脚本读取的
  `specs/protocol/action-production.json` 同目录；后者今天已由 `scripts/check-cross-side-actions.mjs`
  消费（`java-vector-drift` 作业在 `.github/workflows/ci.yml:729` 跑它）。它是**本仓文件**，
  **不是**契约 submodule `Server-NestJS/specs/protocol`（CI 明确禁止编辑它，
  `.github/workflows/ci.yml:611-650`）。差分闸读它的方式将与跨侧闸读自己那张登记表相同；4J 由同一
  runner 检出（`java-vector-drift` 的做法，§2.2），故台账是「跑闸的那个仓」的文件。
- **今天（只出设计）台账文件还不存在。** 允许差异由下方六类表与私库设计的初始条目
  （`KeelBase4TS/Q8-差分验证设计_2026-11-28.md` §4.5，§9 已交叉引用）充当记录；首次建文件的运行把
  它们原样搬进去。

每条条目带：

- `id`、`reason`，以及它覆盖的确切 `(语料文件, 用例|条目, 侧)`；
- `requested_by`、`owner`（开条目并守着它的具名角色），以及 `approved_by`、`approved_on` —— 批准人必须是
  **除 `owner` 以外**的具名角色；
- `answers_red` —— 该项首次判红所在的那次运行或提交；回答不了任何一次红的条目不算例外；
- `lapses_when` —— 条目停止豁免的条件（例如「Java 服务了 `evidence_root`」），以及 `review_by` —— 不晚于
  加入该条目那次发布之后的下一版，且任何情况下不晚于 2027-01-31（设计建议的硬到期；批准人可以提前，不得
  推后）；
- `evidence` —— 让理由可核的路径（一份文档、包的 `tools` 声明、`wire-object-endpoints.md` 的一行）。

闸对台账执行四条规则：

1. **逐行到期。** 过了 `review_by`、或 `lapses_when` 条件已成立的条目不再豁免，该项按「条目不存在」判红。
   条件已成立的条目在当次发布里**删除**，不续期。续期是在台账里记一次新的批准，绝不是悄悄延长；同一条目
   至多续期两次，第三次须有书面 CTO 裁定，记为 `ruling_ref`。
2. **增长：准入、上限、复核、超限。**
   - *准入。* 只有 `owner` 能开条目；`approved_by` 必须是另一个具名角色；两者与 `answers_red` 落在同一条
     回答那次红的提交里。没有 `answers_red`、或 `approved_by` 就是 `owner` 的条目判红 `EXCEPTION_GROWTH`
     —— 例外不能提前开。
   - *上限。* 常设条目至多 3 条（允许 2–4 各一条），用例级条目至多 7 条（允许 1、5、6），任一时刻被豁免的
     语料项至多 6 个（向量加场景包），其中场景包至多 2 个，且每个发布周期新增用例级条目至多 2 条。
   - *复核。* 每次发布、打 tag 之前，由 `owner` 逐条按 `lapses_when` 重新推导、由 `approved_by`
     再确认（规则 1 已要求两者是不同角色）；发布清单同时记下这两个角色名；批准人未再确认的条目判红。
   - *净增长。* 连续两个发布周期净增长，即使每一笔都经过批准，也须一次架构评审，记为 `review_ref`。
   - *超限。* 一律 `EXCEPTION_GROWTH`，不论是否批准。抬高上限是修订本文档，不是改台账。
3. **作用域精确。** 条目只覆盖点名的那个三元组，绝不转移到别的用例。复核时重新推导「缺的还是不是那个能力」：
   若 Java 日后服务了 `evidence_root`，允许 1 随之失效，其条目须删除，而不是重新解释。
4. **任何条目都压不过必须红 2 或 3** —— 两侧都 `exact` 却分歧、或两侧都重放却分歧。那是这道闸存在的理由。

允许（每条都必须有它在台账里的条目，且条目必须带上表所列的负责人与到期）：

| # | 允许的差异 | 覆盖 | 负责人（角色） | 批准人（角色，≠ 负责人） | 到期 |
|---|---|---|---|---|---|
| 1 | Java 不产证据包或证据根（Q11 边界，`docs/evidence-package-producer-boundary-2026-11-28.md`）；理由 `q11-boundary` | `evidence_root`，Java 侧 | `java-owner` | `cto` | `lapses_when`：Java 服务了 `evidence_root`；硬到期 2027-01-31 |
| 2 | 传输与路径自由 —— SSE vs JSON、HTTP 动词、`/api/v1` 前缀（profile §2.4 判据 ①） | profile 级，所有包 | `contract-owner` | `arch-review` | `lapses_when`：`conformance-profile.md` §2.4 ① 被修订；每次契约修订时再确认；硬到期 2027-01-31 |
| 3 | 确认令牌与裁决对象不进重放（N6-b 裁定，2026-09-24） | profile 级 | `contract-owner` | `arch-review` | `lapses_when`：N6-b 裁定被重议；每次契约修订时再确认；硬到期 2027-01-31 |
| 4 | 自由文本（`reason`、`basis`）**按形状比** —— 与 schema 声明的 JSON 类型相同、字符串非空；措辞、长度、顺序都不比 | 定义级 | `contract-owner` | `arch-review` | `lapses_when`：schema 把这些字段收窄成比 string 更严的类型；每次契约修订时再确认；硬到期 2027-01-31 |
| 5 | 应用面差异 —— 包声明了而某运行时没注册的工具（`delete_customer`），或某运行时不经 HTTP 暴露的对象（`permission-decision`） | 每个点名用例一行 | 不服务的那一侧（`java-owner` 或 `ts-owner`） | `cto` | `lapses_when`：该运行时注册或暴露了它；硬到期 2027-01-31 |
| 6 | 按下方超集规则的冻结历史文件 | 每个冻结向量一行 | 仍在冻结前身上的那一侧 | `cto` | `lapses_when`：取代版本的全部用例两侧都已断言；硬到期 2027-01-31 |

允许 6 仍须三条同时成立：(a) 另一侧断言了取代它的版本，**且其认领文件在 `supersedes` 里记下被取代的向量**；
(b) 新版本按**用例 id** 是超集；(c) 每个冻结用例 id 在新版本里出现且用例体未变。(b) 不成立即加了新用例 ——
那是必须红 5；(c) 不成立即同一 id 下用例体变了 —— 那是 `FROZEN_CASE_CHANGED`，不是允许的差异。允许 5 的机读
一半由包的 `tools` 字段给出，HTTP 那一半由各仓 `docs/wire-object-endpoints.md` 表可核；允许 1 的证据是 Q11
边界文档。

**写作时没有一条 class-6 的行。** §1.1 里没有任何冻结向量满足「一侧断言取代版本、另一侧只断言前身且
(a)–(c) 全成立」：`failure-semantics-v1` 卡在 (b)，因为 v2 加了用例（必须红 5）；TS 侧根本没有断言任何取代
`ai-audit-log-outcome` 的版本。`confirmation-lifecycle-v1` 与 `outcome-v2` 两侧都没断言，它们需要的是两侧各
记一条不可服务记录（或等某一侧认领后开 class-6 条目），而不是单侧豁免。这一行现在就写出来，是为了让第一个
符合条件的用例在获准时就已经有负责人与到期。

必须红：

1. 共享语料文件与其来源不符、且没有对应 tag。
2. 两侧都声明 `exact` 的用例产出了不同输出。
3. 两侧都重放的条目产出了不同观测。
4. 某语料用例在一侧既没被断言、也没被记为「不可服务并附理由」。
5. 一侧断言新版本、另一侧断言冻结前身，**且新版本加了用例** —— 这正是 §1.1 里 `failure-semantics` 的现状，
   必须红，不能拿「允许 6」豁免。
6. 场景快照早于本次验证的版本。
7. 认领强度下降且无例外条目。
8. 认领 `exact` 却在该侧记录里没有观测（`CLAIM_UNBACKED`）。
9. 两轮读数对不上的跑（`INCOMPARABLE`）。
10. 新增例外条目却没有批准记录或没有 `answers_red`、批准人就是负责人（`approved_by` = `owner`）、条目超出上限，
    或条目已过 `review_by` 仍被使用（`EXCEPTION_GROWTH`）。
11. 基线之后新增的向量，落地一个发布周期后仍无两侧 `exact` 认领、也无未过期条目（`NEW_VECTOR_UNCLAIMED`）。
12. 冻结用例 id 在取代版本里用例体变了（`FROZEN_CASE_CHANGED`）。

### 2.7 Known blind spot: the anti-weakening band cannot see a sophisticated weakening / 已知盲点：防削弱那一段看不见「精装修」的削弱

English:

Band B2 proves that an observation exists for every case a side claims `exact`; Band C compares that
observation to the vector. Neither proves that the **test still compares**. A commit that replaces
`expect(got).toBe(c.expectHex)` with a shape check and, in the same commit, edits the conformance
helper so that it records the vector's expected value (or normalises the computed value before
recording) leaves every case in the record: B2 is green because every claimed case has an
observation, C is green because the observation equals the vector, and jest and surefire are green
because the test passes. V2 therefore falsifies the **naive** weakening only. The sophisticated form
is a known blind spot, registered by the 2026-11-29 CTO ruling (`2026-11-29.md:140` and `:150`) and
not closed by this revision.

Why it cannot be measured now:

1. **Nothing exists to measure with.** This cycle ships no gate, no claim file and no observation
   record (§4). jest `--json` and surefire XML report pass/fail at test-name granularity and say
   nothing about assertion form; a source regex catches one flavour and only that one.
2. **The witness lives inside the code under test.** Every value the gate can read was written by the
   same process that runs the weakened test. Checking it independently would mean a second
   implementation of each algorithm — a third oracle, the objection the second review raised against
   V3's three bases.
3. **The baseline predates the witness.** A weakening already in place when the first claim file is
   written has no earlier claim to fall from. Today's baseline rests on the manual read in §1 (E1),
   not on any machine check.

Readings that would close it later — named, not built:

- `WITNESS_CHANGED`, attributed to the side whose helper moved. Every observation names the
  conformance helper's source hash; a run whose helper hash is not the one the claim file names reds.
  This turns a silent helper edit into a named diff for a reviewer; it does not by itself prove the
  helper honest.
- `WITNESS_INSENSITIVE`, attributed to the side whose record does not move. Once per release, run the
  conformance subset against a small set of injected mutants of the implementation; each mutant must
  change at least one observation for the case it touches. A helper that records the expected value
  does not move under mutation and reds. This is the only mechanical proof that observations are
  computed rather than copied; it costs one extra run per release, which is why it is named here and
  not assumed.
- A baseline rule. The first claim file is derived from the first gate run's record and carries §1's
  inventory as its evidence; no claim exceeds what §1 read.

Until those readings exist, V2's status is: **mitigation in place against the naive weakening, a known
blind spot otherwise.** §5 reports criterion 2 accordingly.

中文：

B2 证明一侧认领 `exact` 的每个用例都有一条观测；C 段拿这条观测与向量比。两者都不证明**测试还在比较**。
一次提交把 `expect(got).toBe(c.expectHex)` 换成形状检查、并**在同一次提交里**改 conform 助手，让它记录向量
的期望值（或先把计算值归一化再记录），每个用例仍留在记录里：B2 绿（每个认领的用例都有观测）、C 段绿（观测
等于向量）、jest 与 surefire 也绿（测试通过）。所以 V2 只能证伪**朴素**的削弱。精装修的那种是已知盲点，由
2026-11-29 的 CTO 裁决登记（`2026-11-29.md:140` 与 `:150`），本次修订不关闭它。

为什么现在测不出：

1. **没有可用来测的东西。** 本周期不交付闸、不交付认领文件、不交付观测记录（§4）。jest `--json` 与
   surefire XML 只在测试名粒度报通过/失败，对断言形态一无所知；扫源码的正则只能抓一种写法，且只有那一种。
2. **见证者就在被测代码里。** 闸能读到的每个值，都是跑那次被削弱测试的同一个进程写出来的。要独立核它，
   就得为每个算法再做一份实现 —— 第三个 oracle，正是第二份评审反对 V3「三个基准」时提出的理由。
3. **基线早于见证者。** 第一份认领文件写下时就已经存在的削弱，没有更早的认领可供比较。今天的基线靠 §1
   的手工通读（E1），不靠任何机器检查。

将来用来关闭它的读数 —— 现在只点名，不实现：

- `WITNESS_CHANGED`，归因到助手变动的那一侧。每条观测带 conform 助手的源码哈希；某次运行用的助手哈希
  与认领文件点名的不一致即判红。这把悄悄改助手变成评审看得见的具名 diff；它本身不能证明助手诚实。
- `WITNESS_INSENSITIVE`，归因到记录不动的那一侧。每个发布周期跑一次：拿一小批注入变异体的实现对 conform
  子集跑一遍，每个变异体必须让它触及的用例至少有一条观测发生变化。记录期望值的助手在变异下不动，判红。
  这是「观测是算出来的、不是抄来的」唯一的机械证明；代价是每个发布周期多跑一次，所以点名在此，而不是
  假定它存在。
- 一条基线规则。第一份认领文件由首次闸跑的记录推导，并以 §1 的盘点为证据；任何认领不得超过 §1 读到的范围。

在这些读数存在之前，V2 的状态是：**对朴素削弱已有缓解，其余情形是已知盲点。** §5 据此报告判据 2。

---

## 3. Falsifiable criteria / 可证伪判据

English:

Each of these is a concrete edit, the expected red, and the reason a green result would mean the gate
is broken. They are written to be executed against the future implementation, not now. V4 is anchored
to named commits rather than to "today": the first cut's V4 was pinned to the date and went stale within
two hours of writing.

**V1 — mutate an implementation.** Change `CanonicalJson.canonical` in `KeelBase4J` so one case's bytes
differ (e.g. sort keys before serialising). Expected: `CanonicalJsonTest` red naming the case id, and the
gate red with `(canonical-json-v1, <case id>, java, mismatch vs vector)` — the band that reds is Band C,
on the mutated value in the Java observation record. If the gate stays green, or blames TS, Band C is not
comparing outputs.

**V2 — weaken an assertion.** In `Server-NestJS/src/common/audit-chain/audit-chain.reproduce.spec.ts`,
replace `expect(got).toBe(c.expectHex)` with `expect(got).toMatch(/^[0-9a-f]{64}$/)`. Expected: jest
stays green, the conformance helper no longer writes an equality observation for `audit-hash-v1`'s
cases, and Band B2 reds `(audit-hash-v1, <case id>, ts, CLAIM_UNBACKED)` because the claim still says
`exact`. If the gate stays green, the claim file is self-certifying and the anti-weakening band does not
exist — that was the first cut's defect, and it would mean criterion 2 is unmet again. (A regex scan of
test sources would catch this one edit too, but only this flavour of it; the observation record is the
machine-readable form and is what the gate reads.)

**V3 — stale corpus.** Change `Server-NestJS/specs/scenarios/trust-proof-v1.json` (`/6` → `/5`),
**commit the edit** (the gate reads merge commits, not working trees), and do not re-sync 4J. Expected:
Band A red, attributed to **TS** — the edited copy is the one that differs from the tag named in 4J's
`ci.yml` (`v1.5.1`) — and 4J's own `sync-vectors --check` still green, which demonstrates why Band A
must exist. Before this rework the design compared against two bases and the attribution was not
derivable; Band A now names one.

**V4 — the present state, anchored to commits.** Run against KeelBase `main` and 4J at `060bd13` or any
later `main` commit (today `f7c9314`; facts re-read 2026-11-30; the v2 reading is at `732e3b3`).
Expected:
(a) `failure-semantics` **green** on the vector version — Java now reads v2 and handles all nine
outcomes, with `confirmation_audience_mismatch_rejected` declared as a boundary. The gate must red
instead if the ninth id is unhandled, or if Java neither reproduces it nor records it unservable with
reason (`destination-binding-not-implemented`).
(b) `trust-proof-v1` **green** — both copies read `/6` and both derive from `v1.5.1`. A red here means
Band A is comparing against the wrong source or an archived copy.
The criterion is valid for those commits only; a later run must re-read the facts rather than trust the
date.

中文：

每一条都是一次具体改动、一个预期红、以及「绿了说明闸坏了」的理由。它们是为将来的实现准备的，**现在不执行**。
V4 钉在点名的提交上而不是「今天」：初稿的 V4 钉在日期上，写成后两小时内就过期了。

**V1 —— 改一侧实现。** 改 `KeelBase4J` 的 `CanonicalJson.canonical`，让某个用例的字节不同（例如序列化前
排序键）。预期：`CanonicalJsonTest` 红并点出用例 id，闸红并归因 `(canonical-json-v1, <用例 id>, java,
与向量不一致)` —— 变红的是 C 段，比的是 Java 观测记录里那个被改动的值。若闸仍绿、或归因到 TS，则 C 段没有
在比输出。

**V2 —— 削弱断言。** 在 `Server-NestJS/src/common/audit-chain/audit-chain.reproduce.spec.ts` 里把
`expect(got).toBe(c.expectHex)` 换成 `expect(got).toMatch(/^[0-9a-f]{64}$/)`。预期：jest 仍绿，但 conform
助手不再为 `audit-hash-v1` 的用例写等值观测，而认领仍是 `exact` ⇒ B2 判红
`(audit-hash-v1, <用例 id>, ts, CLAIM_UNBACKED)`。若闸仍绿，说明认领文件在自证、防削弱那一段并不存在 ——
那正是初稿的缺陷，也等于判据 2 再次不成立。（扫测试源码的正则也能抓到这一处改动，但只能抓这一种写法；观测记录
才是机读形态，也是闸真正读的东西。）

**V3 —— 语料陈旧。** 把 `Server-NestJS/specs/scenarios/trust-proof-v1.json` 的 `/6` 改成 `/5`、**提交这次
改动**（闸读的是 merge 提交，不是工作树），且不重新同步 4J。预期：A 段红并归因 **TS** —— 被改的副本才是与
4J `ci.yml` 点名的 tag（`v1.5.1`）不同的那一份 —— 同时 4J 自己的 `sync-vectors --check` 仍是绿的，这正说明
A 段必须存在。返工前设计对照两个基准、归因推不出来；现在 A 段只点名一个。

**V4 —— 现有状态，钉在提交上。** 用 KeelBase `main` 与 4J `060bd13` 或其后任一 `main` 提交（今天
`f7c9314`；2026-11-30 复核读数；v2 读数在 `732e3b3`）原样跑这道闸。预期：
(a) `failure-semantics` **绿** —— Java 已读 v2 并处理全部 9 个结局，`confirmation_audience_mismatch_rejected`
声明为边界。闸应在第 9 个 id 未被处理、或 Java 既不复现也不以 reason（`destination-binding-not-implemented`）
记为 unservable 时才红。
(b) `trust-proof-v1` **绿** —— 两侧副本都是 `/6`，且都源自 `v1.5.1`。这里若红，说明 A 段对错了来源或读了归档副本。
该判据只对这几个提交成立；日后重跑须重新读数，不能信日期。

---

## 4. Boundaries / 边界

English:

**Not in this cycle.**

1. No gate implementation — no new script, no CI job, no claim files. This document is the deliverable.
2. No fix for the drift found in §1 beyond the `failure-semantics` split, which is now closed: 4J
   `732e3b3` reads v2 (9 ids) and declares the destination-binding boundary. The missing TS
   `risk-level` assertion remains; it needs its own item and owner, and naming it here is the contract
   this document keeps. (The scenario pin no longer drifts: 4J `060bd13` raised it to `v1.5.1` and
   re-synced, closing the `/4`–`/6` gap.)
3. No full assertion-strength audit of every test in either repository. Q8 designs the differential gate;
   the audit of *non-corpus* assertions is the third leg of the intelligence trio and stays out of scope.
4. No contract or schema change, and no new vector.
5. **The V2 residue is not closed.** The readings that would close it (`WITNESS_CHANGED`,
   `WITNESS_INSENSITIVE`) are named in §2.7, not implemented; the ledger's growth rule is written, not
   enforced, because the ledger itself is not in this cycle.

**Contract fields: not required now.** The first cut is expressible with what exists: the pack-level
`tools` field, each runner's unservable set, and one claim file per repository. The C4 additions need
no contract field either: the ledger, its caps and the witness hash all live in each repository's own
checked-in files. If a later cut needs "not served" to be decided by the contract instead of declared
by each repository, the field would be a contract-owned per-object declaration —
`specs/protocol/conformance-capabilities.json`, mapping wire object id → `served | not-served` — with
the pack-level `tools` field as the precedent. This cycle does not need it, so under Q8's stop
condition (and C4's) the document ends here rather than at a contract request.

**What this note does not decide.** The `failure-semantics` split is closed (Java moved to v2 at
`732e3b3`); still open are who raises the 4J scenario pin each release and on what schedule (Band A
only requires that the named tag never lag the release being verified), and whether the claim files
belong in each repository or in the contract. Those are implementation decisions that follow the
gate's first run.

中文：

**本周期不做。**

1. **不实现这道闸** —— 不加脚本、不加 CI 作业、不加认领文件。本文档就是交付物。
2. **不修 §1 里发现的漂移，但 `failure-semantics` 分裂已关闭**：4J `732e3b3` 已读 v2（9 个 id），并把目的地
   绑定声明为边界。TS 缺 `risk-level` 断言仍未补；它需要自己的条目与负责人，在这里点名，是本文档要守的约。
   （场景 pin 不再漂移：4J `060bd13` 已抬到 `v1.5.1` 并重新同步，`/4`–`/6` 的缺口已闭合。）
3. **不做两仓全部测试的断言强度审计**。Q8 设计的是差分闸；对**非语料**断言的审计是情报三件套的第三条腿，
   不在本范围。
4. **不改契约、不改 schema、不加新向量**。
5. **不关闭 V2 的残留。** 能关闭它的读数（`WITNESS_CHANGED`、`WITNESS_INSENSITIVE`）只在 §2.7 点名，不实现；
   台账的增长规则只写下、不执行，因为台账本身不在本周期。

**契约字段：现在不需要。** 首刀用现有的东西就能表达：包级 `tools` 字段、各 runner 的不可服务集合、每仓一份
认领文件。C4 新增的三件事同样不需要契约字段：台账、上限与见证者哈希都住在各仓自己的 checked-in 文件里。若将来
要让「不服务」由**契约**判定而不是各仓自陈，那个字段会是契约持有的逐对象声明 ——
`specs/protocol/conformance-capabilities.json`，把 wire 对象 id 映射到 `served | not-served` —— 以包级
`tools` 字段为先例。本周期不需要它，故按 Q8（以及 C4）的停止条件，文档停在这里，而不是停在一次契约请求上。

**本注记不决定的事。** `failure-semantics` 的分裂已关闭（Java 在 `732e3b3` 抬到 v2）；仍未定的是 4J 的场景
pin 每次发布由谁抬、按什么节奏（A 段只要求点名的 tag 不落后于本次验证的版本），以及认领文件放在各仓还是放进
契约。这些是实现决定，等闸第一次跑完再定。

---

## 5. The "three criteria" / 「三条判据」

English:

The Q8 row says acceptance is "reviewed against the three criteria" (`2026-11-28-下周开发计划.md:46` English,
`:136` Chinese). **Those three criteria are not defined anywhere in the authoritative files.** Searched:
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
   and one by weakening an assertion, and the document names for each the band that reddens: V1 through
   Band C (the mutated value in the observation record), V2 through Band B2 (the missing observation
   behind an `exact` claim).
3. **Scope conservation** — no code, no contract, no schema; where a contract field would be required,
   the document stops and names the field.

After the 2026-11-29 review, criterion 2 was the one that failed: V2 could not redden anything, because
a weakened test still passed and jest `--json` does not report assertion form. The rework changes the
mechanism — the claim must now be backed by a machine-written observation — which meets the criterion
for the naive weakening. The 2026-11-29 CTO ruling then narrowed it further: the anti-weakening band
cannot see a silent test edit that keeps writing observations, and that residue is registered as a
known blind spot (§2.7). Criterion 2 is therefore reported as **partly met** — executable against the
naive weakening through Band B2 (V2), blind to the sophisticated form until `WITNESS_CHANGED` and
`WITNESS_INSENSITIVE` exist. §7 and §8 record each review item and its disposition; §9 records this
narrowing.

If the CTO has a different three in mind, they should replace these three; nothing downstream depends on
them except this section's number.

中文：

Q8 行写验收是「按三条判据评审通过」（`2026-11-28-下周开发计划.md:46` 英文、`:136` 中文）。**这三条判据在权威
文件里没有定义。** 已查：周计划（只有那一处出现）、周会纪要（`2026-11-28.md` —— §十一 定义的是**五条**判据，
属于主目标 Q5，不属于 Q8）、情报周报、conformance profile。树里唯一的「三条判据」是
`conformance-profile.md` §2.4 关于**重放语料语法**的三条规则（引 wire 对象不引路径；只允许字面量；显式丢弃
并记录）—— 那是另一个题目。

本文件不编三条冒名顶替，而是给出自己的三条，并明说是自己的：

1. **覆盖与归因** —— 每个向量与重放条目逐侧分类并给出强度；每一种可能的红都归因到某一侧，而不只是报
   「两边不一样」。
2. **可证伪** —— 至少两条反向判据能让闸变红，一条改实现、一条削弱断言；且为每条点名它触发哪一段：V1 走
   C 段（观测记录里被改动的值），V2 走 B2 段（`exact` 认领背后缺了观测）。
3. **范围守恒** —— 无代码、无契约、无 schema；需要契约字段时，文档停下并点名该字段。

2026-11-29 的独立评审判定的正是判据 2 不成立：V2 什么都红不了，因为被削弱的测试照样通过、而 jest `--json`
不报断言形态。本次重做换了机制 —— 认领现在必须有机器写出的观测背书 —— 对**朴素**削弱而言判据成立。随后
2026-11-29 的 CTO 裁决又把它收窄：防削弱那一段看不见「静默改测试、同时继续写观测」的那种削弱，这一残留登记为
已知盲点（§2.7）。因此判据 2 报**部分成立** —— 对朴素削弱可执行（B2 段的 V2），对精装修的那一种，在
`WITNESS_CHANGED` 与 `WITNESS_INSENSITIVE` 落地之前是盲的。评审的每一条及处置见 §7 与 §8；这次收窄记在 §9。

若 CTO 心里另有三条，应当用它们替换这三条；除本节这个数字外，本文件没有任何东西依赖它们。

---

## 6. Registration / 登记

English: the following are for the private-repository ledger; nothing here edits it.

- Q8 first cut: this document, branch `claude/q8-differential-design-1129` (`3d7ba8c5`), pushed to
  `github`, not merged. Rework after the independent review: branch `claude/q8-rework-1130`, one local
  commit, not pushed, not merged.
- C4 revision: branch `claude/blissful-volhard-39a8aa` (an isolated worktree), one local commit
  (`f7e2c852`), merged into `main` locally as `d69c1494` (`--no-ff`), not pushed. It changes this
  document only: ledger rows with owner and expiry, the growth rule, §2.7 and §9.
- C4 addendum: branch `claude/q8-c4-ledger-close-1130` (an isolated worktree), one local commit
  (`a25b7d38`), merged into `main` locally as `d5279ed3` (`--no-ff`), not pushed. It dates
  allowed-difference rows 2–4 (hard stop 2027-01-31) and names the owner and approver as the
  per-release reviewers in §2.6.
- R3 addendum (2026-12-16): branch `claude/clever-cray-6abc02` (an isolated worktree), one local
  commit, not pushed, not merged. It changes this document only: §2.6 names the real ledger file and
  today's record, the header and §9 record the revision. No ledger file is created.
- Reviews: `handoff/q8-review-1129.md` (§7) and `handoff/q8-review-1130.md` (§8, also against
  `3d7ba8c5`); every item and its disposition is in those two sections.
- Found and *not* fixed (needs its own item): the `failure-semantics` v1/v2 split; no TS assertion
  against `risk-level-v1`. The 4J scenario pin was closed upstream (`060bd13` → `v1.5.1`, `/6` on both
  sides) and is no longer a finding.
- Evidence level: the inventory is E1 (files read on 2026-11-29); the repository facts cited in §1.3,
  §3 V4 and §7 were re-read on 2026-11-30. The C4 revision re-read the weekly plan row
  (`2026-11-29-下周开发计划.md:49` English, `:107` Chinese) and the CTO ruling (`2026-11-29.md:140`,
  `:150`); the private design's §4.5 was read on 2026-11-30 for the comparison recorded in §9. The
  intelligence claims about "100+ weakened assertions" remain E0/unverified and are used only as
  motivation, not as a number.

中文：以下供私库台账登记，本文件不去改它。

- Q8 初稿：本文件，分支 `claude/q8-differential-design-1129`（`3d7ba8c5`），已推 `github`，未合 main。
  独立评审后的返工：分支 `claude/q8-rework-1130`，一笔本地提交，未推送、未合 main。
- C4 修订：分支 `claude/blissful-volhard-39a8aa`（独立 worktree），一笔本地提交（`f7e2c852`），已以
  `--no-ff` 本地并入 main（合并提交 `d69c1494`），未推送。只改本文件：带负责人与到期的台账行、增长规则、
  §2.7 与 §9。
- C4 补丁：分支 `claude/q8-c4-ledger-close-1130`（独立 worktree），一笔本地提交（`a25b7d38`），已以
  `--no-ff` 本地并入 main（合并提交 `d5279ed3`），未推送。给 §2.6 的允许差异第 2–4 行加上硬到期
  2027-01-31，并点明每发布复核由负责人重新推导、批准人再确认。
- R3 补丁（2026-12-16）：分支 `claude/clever-cray-6abc02`（独立 worktree），一笔本地提交，未推送、未合
  main。只改本文件：§2.6 点名真实台账文件与今天的记录，抬头与 §9 记下本次修订；不创建台账文件。
- 评审：`handoff/q8-review-1129.md`（§7）与 `handoff/q8-review-1130.md`（§8，同样针对 `3d7ba8c5`）；
  每一条及其处置见这两节。
- 已发现、**未修**（需独立条目）：`failure-semantics` v1/v2 分裂；TS 对 `risk-level-v1` 无断言。4J 场景 pin
  已在上游闭合（`060bd13` → `v1.5.1`，两侧 `/6`），不再列为发现。
- 证据等级：盘点为 E1（2026-11-29 读文件所得）；§1.3、§3 V4 与 §7 引用的仓库读数于 2026-11-30 复核。C4 修订
  重读了周计划行（`2026-11-29-下周开发计划.md:49` 英文、`:107` 中文）与 CTO 裁决（`2026-11-29.md:140`、
  `:150`）；私库设计的 §4.5 于 2026-11-30 读过，用于 §9 记下的对比。情报里「100+ 处被削弱的断言」仍为
  E0/未核，只作动因引用，不作为数字使用。

---

## 7. Disposition of the 2026-11-29 review / 2026-11-29 评审的处置

English:

The independent review (`handoff/q8-review-1129.md`) judged the three criteria as 1 partly met, 2 not
met, 3 met; it named two serious gaps and seven missing criteria. Each item and what this rework does
with it:

| Review item | Disposition | Where |
|---|---|---|
| **Serious gap 1 — the anti-weakening band cannot see weakening** (criterion 2 unmet) | **Fixed by mechanism.** A claim now needs a machine-written observation; a weakened assertion stops writing it and reds `CLAIM_UNBACKED`. V2 is executable and names the band that reddens. | §2.2, §2.4 B2, §3 V2, §5 |
| **Serious gap 2 — the exception list is open-ended, permanent and self-declared** | **Fixed by construction.** Exceptions exist only in a ledger with owner, approver, exact scope and `review_by`; growth without an approval record, use past expiry, and scope drift are red; the frozen-history allowance is now a checkable superset rule. | §2.6, must-be-red 10 and 12 |
| Attribution missing: artifact/pin incomparable | **Added.** New verdict `INCOMPARABLE`; Band A names one scenario basis and requires the two artifacts to be relatable before any per-item judgment. | §2.4 A, §2.5 |
| Attribution missing: both sides skip | **Added.** Neither asserts and neither records unservable ⇒ both sides (`NEITHER_SIDE`); a recorded unservable item prints as `UNASSERTED`, is not red, and is counted rather than silently green. | §2.5, verdicts in §2.4 |
| Attribution missing: exception growth | **Added.** Attributed to the exception (`EXCEPTION_GROWTH`), not to a side. | §2.5, §2.6 |
| V4 stale and tied to a moving target; duplicated V3 | **Replaced.** V4 is anchored to named commits, its `trust-proof-v1` half inverted to must-be-green, its `failure-semantics` half kept. | §3 V4 |
| V3's two comparison bases | **Fixed.** Band A compares to the tag named in 4J's `ci.yml`; the expected attribution (TS) now follows. | §2.4 A, §3 V3 |
| V1's missing per-case output artifact | **Fixed.** The observation record is that artifact and is Band C's input. | §2.2, §2.4 C |
| Missing 1 — no exception expiry or owner | **Fixed.** Ledger fields and rule 1. | §2.6 |
| Missing 2 — exception growth unbounded | **Fixed.** Rule 2 and red 10. | §2.6 |
| Missing 3 — claim strength not tied to test source | **Fixed.** Band B2 ties the claim to the observation the test writes. | §2.4 B2 |
| Missing 4 — new vectors skippable forever | **Fixed.** `NEW_VECTOR_UNCLAIMED`, one-release window. | must-be-red 11 |
| Missing 5 — superseding versions | **Fixed.** Superset by case id, unchanged case bodies; a changed body is red 12. | §2.6 allowed 6, must-be-red 12 |
| Missing 6 — "compared by shape" undefined | **Fixed.** Defined as same JSON type, non-empty strings. | §2.6 allowed 4 |
| Missing 7 — no pin-relation red | **Fixed.** Band A's relatability check and `INCOMPARABLE`. | §2.4 A, must-be-red 9 |
| Review could not count confirmation-v2 transitions or the governance-binding table | **Not adjudicated.** The counts stay as §1.1 states; neither is load-bearing for how the gate decides. | §1.1 |
| Minor — delegation-token labelled `subset` although the TS test reads the claims schema | **Kept and labelled.** The strict count is stated next to the table. | §1.1 |

Criterion 1 after this rework: coverage is unchanged (complete for the 13 vectors and 7 scenario files),
and attribution now has a row for every red code the bands can emit (must-be-red 1–12). Criterion 3 is
unchanged: no code, no contract, no schema. Criterion 2 is the one that moved, and §5 says how.

What this rework does not do: it implements nothing, changes no contract, does not close the
`failure-semantics` split or the missing TS `risk-level` assertion, and does not re-count the two
vectors the review could not judge.

中文：

独立评审（`handoff/q8-review-1129.md`）对三条判据的判定是：1 部分成立、2 不成立、3 成立；并点名两个严重
缺口与七条缺失判据。逐条及其处置如下：

| 评审条目 | 处置 | 落点 |
|---|---|---|
| **严重缺口 1 —— 防削弱那一段看不见削弱**（判据 2 不成立） | **换机制修复。** 认领现在必须有机器写出的观测背书；被削弱的断言停止写观测 ⇒ 判红 `CLAIM_UNBACKED`。V2 可执行，且点名触发哪一段。 | §2.2、§2.4 B2、§3 V2、§5 |
| **严重缺口 2 —— 例外表开放、永久、自陈** | **按构造修复。** 例外只以台账条目存在，带负责人、批准人、精确作用域与 `review_by`；无批准记录的新增、过期仍用、作用域漂移都判红；冻结历史豁免改为可核的超集规则。 | §2.6、必须红 10 与 12 |
| 归因缺：工件与 pin 不可比 | **已补。** 新判决 `INCOMPARABLE`；A 段只点名一个场景基准，并在逐项判决前先核两件产物能否对上。 | §2.4 A、§2.5 |
| 归因缺：两侧都跳过 | **已补。** 两侧都不断言、也都不记不可服务 ⇒ 两者（`NEITHER_SIDE`）；记为不可服务的项打印 `UNASSERTED`、不红、计入总数，而不是悄悄变绿。 | §2.5、§2.4 判决 |
| 归因缺：例外表增长 | **已补。** 归咎例外（`EXCEPTION_GROWTH`），不归咎某一侧。 | §2.5、§2.6 |
| V4 陈旧、钉在移动目标上、与 V3 重叠 | **已替换。** V4 钉在点名提交上，`trust-proof-v1` 那半反转为必须绿，`failure-semantics` 那半保留。 | §3 V4 |
| V3 用了两个对照基准 | **已修。** A 段对照 4J `ci.yml` 点名的 tag；预期归因（TS）随之可推。 | §2.4 A、§3 V3 |
| V1 缺逐用例输出工件 | **已补。** 观测记录就是那份工件，也是 C 段的输入。 | §2.2、§2.4 C |
| 缺 1 —— 例外无到期、无负责人 | **已修。** 台账字段与规则 1。 | §2.6 |
| 缺 2 —— 例外增长无上限 | **已修。** 规则 2 与必须红 10。 | §2.6 |
| 缺 3 —— 认领强度没绑到测试源码 | **已修。** B2 把认领绑到测试写出的观测。 | §2.4 B2 |
| 缺 4 —— 新向量可被永久跳过 | **已修。** `NEW_VECTOR_UNCLAIMED`，一个发布周期窗口。 | 必须红 11 |
| 缺 5 —— 取代版本 | **已修。** 按用例 id 超集 + 用例体不变；用例体变了即红 12。 | §2.6 允许 6、必须红 12 |
| 缺 6 ——「按形状比」未定义 | **已修。** 定义为 JSON 类型相同、字符串非空。 | §2.6 允许 4 |
| 缺 7 —— 没有 pin 关系判红 | **已修。** A 段的可比性检查与 `INCOMPARABLE`。 | §2.4 A、必须红 9 |
| 评审无法点数 confirmation-v2 迁移与 governance-binding 表 | **不裁。** 计数仍按 §1.1；两者都不是闸的判决依据。 | §1.1 |
| 小瑕 —— delegation-token 记作 `subset`，而 TS 测试读的是 claims schema | **保留并标注。** 严格计数写在表旁。 | §1.1 |

返工后的判据 1：覆盖不变（13 个向量与 7 个场景文件仍完整），归因现在对两段能发出的每一种红都有对应行
（必须红 1–12）。判据 3 不变：无代码、无契约、无 schema。真正动了的只有判据 2，怎么动的见 §5。

本次返工不做的事：不实现任何东西、不改契约、不收口 `failure-semantics` 分裂、不补 TS 的 `risk-level` 断言，
也不去补点评审未能点数的那两个向量。

---

## 8. Disposition of the second review (2026-11-30) / 第二份评审（2026-11-30）的处置

English:

`handoff/q8-review-1130.md` reviewed the same `3d7ba8c5` and raised four must-fix and eight suggested
items. The items about V2, V3, V4 and Band C were already addressed by the rework described in §7; the
rest are addressed here. Its overall verdict — criterion 2 only partly met, because V2 and V3 do not
falsify and V4's `trust-proof` half expired — describes `3d7ba8c5`; the branch differs in exactly
those places.

| # | Review item | Disposition |
|---|---|---|
| M1 | `audit-hash-v1` TS strength overstated: 4 of 9 cases asserted, the other 5 delegated to the reference runner | **Fixed.** The vector table names the 4 cases and the header's delegation (`:11-12`); the strength table now splits "exact on every case" from "exact on the named cases only (`cases = [ids]`)" |
| M2 | V2 not falsifiable | **Already fixed** by Band B2 (§7, serious gap 1); V2 names the band that reddens |
| M3 | V3 conflicts with Band A; three oracles | **Already fixed, and V3 tightened.** Band A has one basis (the tag in 4J's `ci.yml`), §2.5 uses the same one, and V3 now commits the edit; a main-repo copy newer than the tag is attributed to the lagging pin |
| M4 | V4's `trust-proof` half expired; §4.2 and §6 still list the `v1.2.0` pin | **Already fixed.** V4 is anchored to commits with that half inverted to must-be-green; §4 and §6 drop the stale finding |
| S5 | Band C cannot compare outputs from the four artifacts | **Already fixed.** The per-case observation record is the fifth artifact and Band C's input; jest/XML are stated to be test-name granularity only |
| S6 | Band B cannot reconcile per case on TS (`canonical` loops in one `it()`) | **Fixed.** B2 reads the per-case record, not jest; the record is per case even inside a loop |
| S7 | Must-be-red 5 and allowed 6 need a supersession map | **Fixed.** The claim file gains `supersedes`; allowed 6 (a) checks it |
| S8 | `delegation-token` category does not match the gate's verdicts | **Fixed.** Counted as Java-only on the vector, verdict renamed; totals updated (6 Java-only, 7 single-sided at the 2026-11-30 rework; 6 single-sided after the 2026-12-15 BL-38 update) |
| S9 | "unread = 7" should be 8 | **Fixed** by the same inventory correction |
| S10 | §5 line references wrong | **Fixed.** Re-read the file: Q8 is at `:46` (English) and `:136` (Chinese); `:44` is Q4, `:107` is blank |
| S11 | "six packs, each with a replay half" imprecise | **Fixed.** `security-showcase-v1` and `failure-path-v1` carry `replay: null` |
| S12 | The delta omits `CONTRIBUTING.md` | **Fixed.** Added, together with "both registry files" |

What did not change, because the second review reproduced it: the 13-vector equality, the per-vector
case counts, the canonical and governance-binding readings, and the replay split (6/4/4 vs 5+1 / 1+3 /
0+4).

中文：

`handoff/q8-review-1130.md` 评审的同样是 `3d7ba8c5`，提出 4 条必须修与 8 条建议修。涉及 V2、V3、V4 与 C 段的
几条，已由 §7 所述的返工处理；其余在此处置。它给出的总判断 —— 判据 2 只部分达成（V2、V3 证伪不了，V4 有一条
已过期）—— 描述的是 `3d7ba8c5`；本分支恰好在这几处不同。

| # | 评审条目 | 处置 |
|---|---|---|
| M1 | `audit-hash-v1` 的 TS 强度说高了：9 例中只断言 4 例，其余 5 例交给参考 runner | **已修。** 向量表点名那 4 例与文件头的转交（`:11-12`）；强度表把「逐例精确」与「只对点名用例精确（`cases = [ids]`）」拆成两行 |
| M2 | V2 证伪不了 | **§7 严重缺口 1 已修**（B2）；V2 点名触发哪一段 |
| M3 | V3 与 A 段冲突；三处 oracle | **已修，并把 V3 收紧。** A 段只有一个基准（4J `ci.yml` 点名的 tag），§2.5 用同一个；V3 现在要求提交改动；主仓副本比 tag 新时归因于落后的 pin |
| M4 | V4 的 `trust-proof` 半条已过期；§4.2 与 §6 仍写 `v1.2.0` | **已修。** V4 钉提交、该半条反转为必须绿；§4 与 §6 去掉陈旧发现 |
| S5 | C 段无法用四份产物比较输出 | **已修。** 逐用例观测记录是第五份工件、也是 C 段的输入；文档写明 jest/XML 只到测试名粒度 |
| S6 | B 段在 TS 侧无法逐例对账（`canonical` 在一个 `it()` 里循环） | **已修。** B2 读逐用例记录而不是 jest；记录在循环里也逐例 |
| S7 | 必须红 5 / 允许 6 需要「取代关系」映射 | **已修。** 认领文件增 `supersedes`；允许 6 (a) 拿它判定 |
| S8 | `delegation-token` 的归类与闸的判决不符 | **已修。** 按「对向量仅 Java」计，判定改名；总数改为 6 个仅 Java、7 个单侧（2026-11-30 返工时；2026-12-15 BL-38 之后单侧为 6） |
| S9 | 「不读 = 7」应为 8 | **已修**，随同一次盘点更正 |
| S10 | §5 行号引用错了 | **已修。** 重读文件：Q8 在 `:46`（英文）与 `:136`（中文）；`:44` 是 Q4，`:107` 是空行 |
| S11 | 「六个包每个都有 replay 部分」不精确 | **已修。** `security-showcase-v1` 与 `failure-path-v1` 是 `replay: null` |
| S12 | 增量漏了 `CONTRIBUTING.md` | **已修。** 补上，并写成「两份登记表」 |

没有改动的部分，是因为第二份评审复现了它们：13 向量相等、各向量用例数、canonical 与 governance-binding 的
读数、以及重放分布（6/4/4 对 5+1 / 1+3 / 0+4）。

---

## 9. C4 revision (2026-11-30) / C4 修订（2026-11-30）

English:

The weekly plan's C4 row (`2026-11-29-下周开发计划.md:49` English, `:107` Chinese) asks for three
things: every exception-ledger row gets an owner and an expiry, a growth rule is written, and the
anti-weakening band's V2 blind spot is stated as a known blind spot. Its source is the 2026-11-29 CTO
ruling (`2026-11-29.md:140`, `:150`), which also ruled that the merged deliverable governs where the
two Q8 designs disagree.

| C4 requirement | What this revision does | Where |
|---|---|---|
| Every ledger row has an owner and an expiry | All six allowed-difference classes are a table with owner, approver (a role other than the owner) and `lapses_when` + `review_by`; the field list now requires `requested_by`, `answers_red` and a distinct approver | §2.6 |
| A growth rule | Admission (only the owner opens; a different role approves; the entry must answer a real red), caps (3 standing + 7 case-level entries; at most 6 corpus items excused, at most 2 of them packs; at most 2 new case-level entries per release), review (every release, re-derive, delete on lapse, no third renewal without a CTO ruling), net growth over two releases forces an architecture review, and any over-cap count reds regardless of approval | §2.6 rule 2 |
| V2 named as a known blind spot | New §2.7: what it is, why it cannot be measured now (no gate exists; the witness sits inside the code under test; the baseline predates the witness), and the readings that would close it (`WITNESS_CHANGED`, `WITNESS_INSENSITIVE`, the baseline rule) | §2.7, §5 |
| Stop condition: a contract field would stop at the document | Not reached. The ledger, its caps and the witness hash are repository-local; the only future contract candidate remains `conformance-capabilities.json` and is still not needed | §4 |

What this revision corrects in earlier text. §5 previously said criterion 2 was "met by construction
rather than by declaration"; the CTO ruling narrowed that to "partly met", and §5 now says so. §7 and
§8 are left as written: they are the record of those reviews at those commits, not a claim about the
gate's power.

On the two texts the CTO compared: the private design (`KeelBase4TS/Q8-差分验证设计_2026-11-28.md`
§4.5) carries `{id, subject|*, side, reason, owner, expires, negativeControl}` and the requirement that
every ledger row has an owner and a live expiry. This revision absorbs the owner/expiry requirement.
It does **not** adopt the private text's per-row `negativeControl`: rule 4 (no entry overrides
must-be-red 2 or 3) plus the per-release `lapses_when` re-derivation are the equivalent control here,
and a per-row control, if the implementation wants one, is an implementation decision. The private
text's initial ledger rows map onto allowed difference 5 (the `cross-entry-v1` tools, the Java-side
objects with no HTTP surface) and allowed difference 1 (`evidence-package`); they are not reproduced
here. The `replay: null` packs need no ledger row in this document, because the pack itself declares
no replay.

What this revision does not do: implements nothing (no ledger, no gate, no claim file), changes no
contract or schema, closes neither the V2 residue nor the `failure-semantics` split, and sets no real
approval dates — the 2027-01-31 hard stop and the role names in §2.6 are the design's proposed
defaults, to be confirmed when the ledger is created.

中文：

周计划的 C4 行（`2026-11-29-下周开发计划.md:49` 英文、`:107` 中文）要三件事：例外台账每行给出负责人与到期、
写下增长规则、把防削弱那一段的 V2 盲点写成已知盲点。来源是 2026-11-29 的 CTO 裁决（`2026-11-29.md:140`、
`:150`）；同一裁决还定下：两份 Q8 设计不一致时，以并入 main 的交付件为准。

| C4 要求 | 本次修订做了什么 | 落点 |
|---|---|---|
| 每行有负责人与到期 | 六类允许差异改成一张表，列出负责人、批准人（≠ 负责人）与 `lapses_when` + `review_by`；字段表新增 `requested_by`、`answers_red`，并要求批准人与负责人不同 | §2.6 |
| 有增长规则 | 准入（只有负责人能开条目、须由另一角色批准、条目必须回答一次真实的红）、上限（常设 3 条 + 用例级 7 条；被豁免的语料项至多 6 个、其中包至多 2 个；每个发布至多新增 2 条用例级）、复核（每次发布逐条重新推导、条件成立即删除、第三次续期须 CTO 裁定）、连续两周期净增长须架构评审、任何超限一律判红而不论是否批准 | §2.6 规则 2 |
| V2 写成已知盲点 | 新增 §2.7：它是什么、为什么现在测不出（闸还不存在；见证者在被测代码里；基线早于见证者）、将来关闭它要哪些读数（`WITNESS_CHANGED`、`WITNESS_INSENSITIVE` 与基线规则） | §2.7、§5 |
| 停止条件：需契约字段即停在文档 | 未触及。台账、上限与见证者哈希都在各仓本地；唯一的未来契约候选仍是 `conformance-capabilities.json`，仍不需要 | §4 |

本次修订对先前文字的更正。§5 原写判据 2「按构造成立，而不是靠声明成立」；CTO 裁决把它收窄为「部分成立」，
§5 已照改。§7 与 §8 原样保留：它们记录的是那两份评审在那些提交上的判断，不是对这道闸能力的断言。

关于 CTO 对比的两份文本：私库设计（`KeelBase4TS/Q8-差分验证设计_2026-11-28.md` §4.5）带
`{id, subject|*, side, reason, owner, expires, negativeControl}`，并要求每行有 owner 且期限有效。本次修订
吸收了「负责人 + 到期」这一条。**未**采纳私库文本的逐行 `negativeControl`：本文件的规则 4（任何条目都压不过
必须红 2 或 3）加上每发布一次 `lapses_when` 重推导，在这里是等效的控制；若实现时想要逐行负向对照，那是实现
决定。私库文本的初始台账行对应本文件的允许差异 5（`cross-entry-v1` 的工具面、Java 侧无 HTTP 面的对象）与
允许差异 1（`evidence-package`）；此处不重复抄录。`replay: null` 的包在本文件里不需要台账行，因为包自己
声明了没有重放。

本次修订不做的事：不实现任何东西（不建台账、不做闸、不写认领文件）、不改契约与 schema、不关闭 V2 残留、
不收口 `failure-semantics` 分裂、也不定真实的批准日期 —— §2.6 里的 2027-01-31 硬到期与角色名是设计建议的
默认值，建台账时再确认。

### R3 addendum (2026-12-16) / R3 补丁（2026-12-16）

English:

The weekly-plan R3 row (`2026-12-13-下周开发计划.md:154`) asks for three things — an owner, an expiry
and a growth cap — and that the ledger point at its real file. The first three were already on every
row after C4; this revision verifies them rather than restating them, and adds the missing
real-location pointer.

| R3 requirement | Where it stands |
|---|---|
| Owner per row | §2.6 table: owner and a distinct approver for all six allowed-difference classes (C4) |
| Expiry per row | §2.6 fields and table: `lapses_when`, `review_by` and the 2027-01-31 hard stop (C4) |
| Growth cap | §2.6 rule 2: 3 standing + 7 case-level entries; at most 6 corpus items excused with at most 2 packs; at most 2 new case-level entries per release; at most two renewals; net growth over two releases forces an architecture review (C4) |
| Real ledger file | §2.6 ledger location: `specs/protocol/exception-ledger.json`, sibling of the machine-read `specs/protocol/action-production.json`; not the contract submodule |

What this revision does not do: it creates no ledger file, adds no gate, and changes no code, contract
or schema. The 2027-01-31 hard stop and the role names remain the design's proposed defaults, to be
confirmed when the file is created.

中文：

周计划 R3 行（`2026-12-13-下周开发计划.md:154`）要三件事 —— 负责人、到期、增长上限 —— 并要求台账指向
它的真实文件。前三项在 C4 之后已逐行落好；本次是核对而不是重写，并补上此前缺的真实位置指针。

| R3 要求 | 落点 |
|---|---|
| 每行有负责人 | §2.6 表：六类允许差异各列负责人与另一名批准人（C4） |
| 每行有到期 | §2.6 字段与表：`lapses_when`、`review_by` 与 2027-01-31 硬到期（C4） |
| 增长上限 | §2.6 规则 2：常设 3 条 + 用例级 7 条；被豁免的语料项至多 6 个（其中包至多 2 个）；每个发布至多新增 2 条用例级；至多续期两次；连续两周期净增长须架构评审（C4） |
| 真实台账文件 | §2.6 台账位置：`specs/protocol/exception-ledger.json`，与已被脚本读取的 `specs/protocol/action-production.json` 同目录；不是契约 submodule |

本次修订不做的事：不创建台账文件、不做闸、不改代码、契约与 schema。2027-01-31 硬到期与角色名仍是设计
建议的默认值，建文件时再确认。
