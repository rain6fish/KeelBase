# HS-11 审计加密链 — 功能规格说明 (Spec) / HS-11 Audit Hash Chain — Functional Specification

> 版本：v1.0
> Version: v1.0

> 基于：业务安全的 Agent harness（审计哈希链）
> Based on: "HS series (business-safe Agent harness)" section of the private roadmap

> 关联项目：KeelBase（App 全栈开发平台）
> Related project: KeelBase (App full-stack development platform)

---

## 1. 概述 / 1. Overview

### 1.1 功能目标 / 1.1 Feature Goals

给 AI 审计（`ai_audit_logs`）与操作审计（`operation_audit_logs`）加**哈希链**：每条记录存 `prev_hash`（前一条的 hash）+ `hash`（本条内容 HMAC）。任一条记录被改、删、换序都会导致重算不一致，管理台可一键校验整条链完整性——对「全链路审计」是实质性增强，企业过审加分项。

Add a **hash chain** to the AI audit (`ai_audit_logs`) and operation audit (`operation_audit_logs`): each record stores `prev_hash` (the previous record's hash) + `hash` (HMAC of this record's content). Any tampering (modify/delete/reorder) breaks the recomputed chain, and admins can verify chain integrity in one call — a substantive enhancement to end-to-end auditing and an enterprise-audit plus.

### 1.2 关联需求 / 1.2 Related Requirements

- PL-2 通用操作审计（OperationAuditLog + 全局拦截器）
- AI 审计（AiAuditLog + AuditService）
- 借鉴 Aegis 等安全控制面的审计完整性设计

---

## 2. 数据规格 / 2. Data Specification

两张审计表各加两列：

Two audit tables each gain two columns:

| 表 Table | 列 Column | 类型 Type | 说明 Description |
|---------|----------|----------|------------------|
| `ai_audit_logs` | `prev_hash` | varchar(64) NULL | 前一条记录的 hash；首条为 NULL。Hash of the previous record; NULL for the first. |
| `ai_audit_logs` | `hash` | varchar(64) NULL | 本条内容 HMAC（sha256）。HMAC (sha256) of this record's content. |
| `operation_audit_logs` | `prev_hash` | varchar(64) NULL | 同上。Same as above. |
| `operation_audit_logs` | `hash` | varchar(64) NULL | 同上。Same as above. |

迁移：`AddAuditHashChain`（纯加列，sqlite 主链；postgres 基线后续随基线更新）。

Migration: `AddAuditHashChain` (purely additive columns, sqlite primary chain; postgres baseline updated with the baseline later).

**Off-chain display columns.** The chain covers `prev_hash` and `hash`; annotation columns stay outside the payload. Since R-21 (F-164), `operation_audit_logs` also carries the editor's `username` as it was at write time, and the read face prefers that snapshot over a users-table join — a rename or deletion must not rewrite history. Rows written before the column existed keep `NULL` and fall back to the join.

**链外展示列。** 链覆盖的是 `prev_hash` 与 `hash`；注解列始终在 payload 之外。自 R-21（F-164）起，`operation_audit_logs` 另带写入当时的操作者 `username` 快照，读面优先用它而不是 users 表联查 —— 改名或删号不得改写历史。该列存在之前写下的行保持 `NULL`，回落到联查。

---

## 3. 接口规格 / 3. API Specification

新增两个 admin 校验端点：

Two new admin verification endpoints:

| Method | Path | Auth | 说明 Description |
|--------|------|------|------------------|
| GET | `/api/v1/audit/verify` | ADMIN | AI 审计哈希链完整性校验。Verify AI audit hash chain integrity. |
| GET | `/api/v1/audit/operations/verify` | ADMIN | 操作审计哈希链完整性校验。Verify operation audit hash chain integrity. |

响应 / Response:

```json
{ "valid": true, "checked": 1250, "tableRows": 1253 }
```

`valid=false` 时带 `brokenIndex`（1 起断链位置）。`valid=false` carries `brokenIndex` (1-based position of the break).

`checked` counts the rows **already in the chain**; `tableRows` counts the table. The difference is the rows verification never looked at (pre-migration rows and rows inserted directly by tools), so a verification rate quoted from `checked` alone has a denominator the reader cannot see. Both numbers travel together for that reason (v2 of `audit-chain-verification`).

`checked` 数的是**已入链**的行，`tableRows` 数的是表里的行。两者之差就是校验**从没看过的**那些行（迁移前的历史行、工具直插的行）—— 故只引用 `checked` 的验证率带着一个读者看不见的分母。两个数之所以一起出门，就是这个原因（`audit-chain-verification` v2）。

---

## 4. 业务规则 / 4. Business Rules

1. **链算法**：`hash = HMAC-SHA256(hmacKey, prevHash|canonicalJSON(payload))`。`hmacKey = sha256('keelbase:audit-chain:v1' + (ENCRYPTION_KEY || JWT_SECRET))`——密钥域分离，改库无密钥者无法伪造合法链。
   **Chain algorithm**: `hash = HMAC-SHA256(hmacKey, prevHash|canonicalJSON(payload))`. `hmacKey = sha256('keelbase:audit-chain:v1' + (ENCRYPTION_KEY || JWT_SECRET))` — domain-separated key; an attacker without the key cannot forge a valid chain.
2. **canonical payload**：字段按名排序、undefined 剔除、JSON 序列化；写入与校验共用同一 `_payload`，保证两端一致。`createdAt`/`id` 不入 payload（createdAt 由 DB 生成），链式顺序由 `prevHash` 绑定。
   **Canonical payload**: fields sorted by name, undefined stripped, JSON-serialized; write and verify share the same `_payload` for consistency. `createdAt`/`id` are excluded (createdAt is DB-generated); chain order is bound by `prevHash`.
2b. **集合不是路径（读数规矩）**：任何「链 / 深度 / 关联」类的读数，**不得**用路径长度代表覆盖广度。相邻两跳的检查通过（每一步的签名者都换了）不构成整条路径上的多样性：一条路径可以只在两三个节点之间兜圈，而每个局部转移都合格。故：
   - 每条路径必须同时给出**去重节点数**（不是边数——边数就是长度，什么也没多说）；
   - 一组路径必须给出**边的并集**——`63 条路径` 与 `31 条边` 是两个差别很大的主张；
   - 引用一组数字前先说清它覆盖的是**哪一类行**：混合人群的分布会把最长的那条尾巴归功于其中话最多的那类记录。分级（按类型分别出分布）优于过滤（只留一类），因为过滤会把「尾部来自另一类」这个发现本身藏起来。
   - 本仓**当前没有**深度类读数（`identityChain` 是单行投影，不走路、不出长度）。`callerAgentId` / `parentActionId` 是**一跳指针**，读面不沿它走路；自 2026-12-25 起 `GET /audit/logs?parentActionId=` 只按它做**同一轮过滤**，仍不做多跳或链深读数；哪天要走，必须先按上面三条出数。

   **A set is not a path (reading rule)**: no chain / depth / linkage reading may use path length as a stand-in for breadth of coverage. An adjacent-pair check passing — the signer changes at every step — establishes nothing about diversity along the whole path: a path can circle two or three nodes while every local transition is valid. Therefore: report the **distinct-node count** per path (edge count is just the length and says nothing extra); report the **union of edges** across a set of paths (`63 paths` and `31 edges` are very different claims); and state **which row population** a figure covers before quoting it — a combined distribution credits its longest tail to whichever record type is the chattiest. Stratifying by type beats filtering to one type, because filtering hides the finding that the tail came from elsewhere. This repository has **no depth reading today** (`identityChain` is a single-row projection: it walks nothing and reports no length). `callerAgentId` / `parentActionId` are **one-hop pointers** the read side does not walk; since 2026-12-25 `GET /audit/logs?parentActionId=` filters to one turn by it, but there is still no multi-hop or depth reading; the day something walks them, it must produce the three figures above first.

2a. **顺序语义（必须声明，不能留给读者猜）**：`id` 是**分配序**（自增，写入方分配时取得），链按 `id ASC` 构建与校验，故 `prevHash` 见证的是**分配序**。分配序**不等于提交序**：并发下先分配的行可能后提交。本仓**不记录提交序**，因此「分配序与提交序是否一致」在本仓**不可检出** —— 这是一条限制，不是一个已核对的相等关系。对外引用「链的顺序」时须同时说这句，否则它读起来像一次可自证的全序。
   **Ordering semantics (declared, not left to the reader)**: `id` is **allocation order** (assigned when the writer allocates it), and the chain is built and verified in `id ASC`, so `prevHash` witnesses allocation order. Allocation order is **not** commit order: under concurrency a row allocated first may commit later. This repository **does not record commit order**, so "did allocation order match commit order" is **not detectable here** — a limitation, not a verified equality. Any external statement about "the chain's order" must carry that sentence, or it reads as a self-proving total order.
3. **校验**：沿 id 升序遍历，重算每条 `hash` 并核对 `prevHash` 连续性；任一不匹配即断链。
   **Verification**: walk by ascending id, recompute each `hash` and check `prevHash` continuity; any mismatch is a break.
4. **完整性**：改业务字段 → 本条 hash 不匹配；改 hash → 下条 prevHash 不匹配；删/换序 → prevHash 连续性断裂。
   **Integrity**: editing a business field breaks this record's hash; editing a hash breaks the next record's prevHash; delete/reorder breaks prevHash continuity.
5. **兼容**：既有历史记录 hash/prev_hash 为 NULL（迁移不反填），verify 会把首条 NULL 前的记录跳过？——不：首条 NULL 视为起点（genesis），其后若出现 hash NULL 即断链。历史记录（迁移前）整段 hash 为 NULL，verify 从第一条有 hash 的记录作为新起点校验后续。见 §6 局限。
   **Compatibility**: existing legacy records have NULL hash/prev_hash (migration does not backfill); verify treats the first hashed record as the new chain start. Legacy segment (pre-migration) is NULL-hashed and skipped as chain start. See §6 limitations.
   These skipped rows are **not** silently dropped from the response: they are the gap between `tableRows` and `checked`, so a reader can see how much of the table the verdict is about.
   这些被跳过的行**不会**从响应里悄悄消失：它们就是 `tableRows` 与 `checked` 的差额，读者由此看得出这个结论覆盖了表里的多少。
6. **降级**：无密钥（ENCRYPTION_KEY 与 JWT_SECRET 均缺）时用固定 dev 密钥，仅开发环境可达；生产必配 JWT_SECRET。
   **Degradation**: with no key (both ENCRYPTION_KEY and JWT_SECRET absent), a fixed dev key is used — reachable only in dev; production must set JWT_SECRET.

---

## 5. 配置与密钥 / 5. Configuration & Key

无新增 env——复用 `ENCRYPTION_KEY` / `JWT_SECRET`。链密钥与数据加密密钥域分离（HMAC 派生）。

No new env — reuses `ENCRYPTION_KEY` / `JWT_SECRET`. The chain key is domain-separated from data-encryption keys (HMAC derivation).

---

## 6. 局限 / 6. Limitations

- 并发写极小概率链分叉（两条记录同 prevHash）：verify 会把分叉当断链标出。审计量低、可接受，后续可用事务+行锁升级。
  Concurrent writes can rarely fork the chain (two records with the same prevHash); verify flags a fork as a break. Audit volume is low; acceptable; can be upgraded with transactions + row locks later.
- 迁移前的历史记录不反填 hash，verify 从首个有 hash 的记录重新起链。
  Pre-migration legacy records are not backfilled; verify restarts the chain from the first hashed record.
- `createdAt` 不入 payload（DB 生成、精度差异），时间顺序由 id/prevHash 隐含绑定。
  `createdAt` is excluded from the payload (DB-generated, precision differences); temporal order is implicitly bound by id/prevHash.
- **尾部删除检不出**：`verifyChain` 从 `prevHash = null` 起算，故 `A → B → C` 截成 `A → B` 仍是**合法前缀**、校验照样通过 —— 链本身答不出「后面本来还有没有」。防线分三层，见 §6.1。
  **Tail deletion is not detected**: `verifyChain` starts from `prevHash = null`, so truncating `A → B → C` to `A → B` leaves a **valid prefix** that still verifies — the chain alone cannot answer "was there more". The defence has three separate layers; see §6.1.
- **「动作从未写入」也检不出**：链只证明**写进来的行**彼此自洽；动作发生了却从未走到写入点，链上一个字节都不会有。这与「尾部被删」是两件不同的事 —— 前者从来没写过，后者写过又被删掉 —— 却长期共用一个说法。两者都只能由链外的证据回答：前者要一份独立于治理写入的动作清单（本仓今天没有摄取这样的源），后者要外部锚。覆盖声明为此单列一条缺口 `action-never-recorded`（`verdictImpact: unknown`）。治理路径内的写操作先落占位再执行（`tool-execution.service.ts` 调 `claimWrite`），崩在中间会留下一条结局未知的可见行；治理路径之外没有任何兜底。
  **An action that was never written is not detected either**: the chain only proves that the rows that *did* get written are consistent with one another; an action that occurred but never reached a write point leaves not a single byte. That is a different limitation from a removed tail — one was never written, the other was written and then deleted — yet the two long shared one description. Both are answerable only by evidence outside the chain: an independent census of the actions that occurred for the former (nothing ingests such a source here today), an external anchor for the latter. The coverage statement carries this as its own gap, `action-never-recorded` (`verdictImpact: unknown`). Writes on the governed path claim a placeholder before executing (`tool-execution.service.ts` calls `claimWrite`), so a crash mid-call leaves a visible row with an unknown outcome; outside the governed path there is no fallback at all.

### 6.1 三层各证明什么 / 6.1 What each layer proves

The chain proves **internal continuity**: any row that is altered, removed from the middle, or reordered breaks it, and `verify` says where. It does not prove that nothing was removed **from the end** — a truncated chain is a valid chain. That question belongs to a different layer, and there are **two anchors answering two different questions**. `evidence-anchor` (`evidence-anchor.ts`, SM2 daily anchor) aggregates the day's evidence-package `root.digest`s into one signed `rootDigest` and **publishes it outside KeelBase's trust domain**, so a holder of the public key can check that the day's set of packages is the one that was published. That is **package-set** integrity, not chain-tail integrity: a row that belongs to no exported package leaves no trace there. The chain tail is a separate commitment, `audit-chain-anchor` v1 (`chain-anchor.ts`): at `observedAt` it records each chain's **hashed row count** and **last row** (`rows/lastId/lastHash`), signs them with SM2, and a later reader compares the current chain with the signed tails (`verifyChainAnchorAgainst`). Both carry the same two conditions — only days that were anchored, only what was included — and the tail anchor adds its own bounds: only up to `observedAt`, and only hashed rows. Both mean something only with a receiver outside the trust domain (an anchor kept in-house is an empty promise — N-2 puts publication and key custody on the deployer). **Long-term preservation** (WORM / immutable archive) is a third, separate thing, and this repository does not build it. Consequence for wording: the chain does **not** carry "append-only" — that word belongs to the preservation layer, and this spec does not claim it.

链证明的是**内部连续性**：任何一行被改、被从中间删、或被换序都会断链，且 `verify` 会指出断在哪。它**不**证明「末尾没有被删」—— 被截断的链仍是合法链。那个问题属于另一层，且有**两个锚回答两个不同的问题**。`evidence-anchor`（`evidence-anchor.ts`，SM2 日锚）把某日全部证据包的 digest 聚合成一个签名的 `rootDigest` 并**发布到 KeelBase 信任域之外**，持公钥者据此可比对该日那批包是否仍是发布时那一批 —— 那是**包集合**的完整性，不是链尾的完整性：不属于任何已导出包的行在那里不留痕迹。链尾是另一份承诺，`audit-chain-anchor` v1（`chain-anchor.ts`）：在 `observedAt` 记下每条链的**已入链行数**与**末行**（`rows/lastId/lastHash`），用 SM2 签名；后来的读者拿当前链与签名过的链尾对照（`verifyChainAnchorAgainst`）。两者带同样的两个前提 —— 只覆盖确实锚定过的日子、只覆盖被纳入的部分 —— 链尾锚另有边界：只到 `observedAt`、只数已入链的行。两者都只有在**域外接收方**存在时才有意义（自持锚是空心承诺 —— 发布与密钥托管属部署方义务，见 N-2）。**长期保全**（WORM / 不可变归档）是第三件独立的事，本仓**不做**。落到措辞上的结论：**「链」不承载「只能追加 / append-only」** —— 那个词属于保全层，本规格不主张它。

**Implementation fact.** `evidence-anchor` fixes a set of per-day evidence-package `root.digest`s; it does **not** carry the chain's last row, last hash or row count, and `verifyAnchorCoverage` only sees a deleted row when that row was covered by an anchored package. The chain-tail commitment is a separate wire object, `audit-chain-anchor` v1 (`specs/protocol/schemas/v1/audit-chain-anchor.schema.json`), produced by `scripts/build-chain-anchor.ts`: it records `rows/lastId/lastHash` per chain at `observedAt` and signs `sha256(JSON.stringify(sortKeys({period,date,observedAt,chains})))`. Its limits are explicit: rows deleted after `observedAt` wait for the next anchor; rows with `hash IS NULL` were never in a chain and cannot be detected; and an anchor nobody outside compares proves nothing.

**实现事实。** `evidence-anchor` 固定的是某日一批证据包的 `root.digest` 集合；它**不**携带链的最后一行、最后哈希或行数，`verifyAnchorCoverage` 也只在被删行落在某个锚定包的根锚覆盖内时才看得见。链尾承诺是独立的 wire 对象 `audit-chain-anchor` v1（`specs/protocol/schemas/v1/audit-chain-anchor.schema.json`），由 `scripts/build-chain-anchor.ts` 产出：在 `observedAt` 记下每条链的 `rows/lastId/lastHash`，并对 `sha256(JSON.stringify(sortKeys({period,date,observedAt,chains})))` 签名。它的边界写得很明白：`observedAt` 之后被删的行要等下一次锚；`hash IS NULL` 的行从未入链，检不出；没人从域外对照的锚什么也证明不了。

### 6.2 定期完整性巡检 / 6.2 Periodic integrity patrol

`verify` only answers when asked; nothing announces a break, and a forked chain quietly poisons every later write. The maintenance scheduler therefore runs both verdicts (AI audit + operation audit) hourly and, on a break, raises the alarm that otherwise never comes: an in-app notification to every admin plus the alert webhook (`ALERT_WEBHOOK_*`). It is the **Integrity** item of the Trust/Audit box, not APM — it reads the chains, it does not watch the process. It is **edge-triggered**: it alerts on the transition *into* broken, not on every run, so a chain left broken does not re-page hourly. A failed check (an exception) is not a clean verdict — it is logged and leaves the last judgement untouched, so the true transition is still caught by a later run.

`verify` 只在被问到时报答；没有任何东西会主动宣告一次断链，而分叉的链会静默污染其后的每一次写入。故维护调度按期跑两条链（AI 审计 + 操作审计）的校验，断了就发出那个「本来不会来」的告警：给每个管理员的站内通知 + 告警 webhook（`ALERT_WEBHOOK_*`）。它属 Trust/Audit 那一格的 **Integrity** 项、不属 APM——它读的是链，不是进程。它是**边沿触发**的：只在「转为断链」时告警、不是每轮都报，故一条被放着不管的断链不会每小时再刷一次。**校验失败**（抛异常）不是干净结论——记一笔、且不动上一轮判断，于是真正的「转断」仍会被之后那次巡检抓到。

### 6.3 运维接线：日产锚 / 6.3 Operating the daily anchor

**When.** Run it after the UTC day has closed: the anchor is a snapshot of `observedAt`, and rows written after that instant wait for the next run. A daily `cron` at 00:05 UTC is the reference schedule (`CRON_TZ=UTC` where the daemon honours it; otherwise convert to the host's zone). Two runs for the same date overwrite `audit-chain-anchor-<date>.json`, so keep only the copy you published, or let the publisher key by `publishedAt`.

**Command.**

```bash
SM2_PRIVATE_KEY="$(cat /run/keelbase/sm2-anchor-key.pem)" \
SM2_KEY_ID=anchor-2026 \
SM2_USER_ID=1234567812345678 \
npm run anchor:chain -- --out /var/lib/keelbase/anchors
```

The key is a PKCS#8 PEM. Without it the producer refuses: an unsigned anchor is not evidence, and one that looks like evidence is worse than none. Key custody belongs to the deployer — never commit it, and never mount it into a container that serves requests. `SM2_KEY_ID` is what makes a rotation visible in the record.

**Publish.** Same day, outside KeelBase's trust domain — object storage the operator does not control alone, a customer portal, or an RFC3161 TSA when one is available. A file left on the host proves nothing; the receiver is what turns an anchor into evidence.

**Verify.** A third party, offline: `npm run verify:chain-anchor -- audit-chain-anchor-2026-11-08.json --public-key <hex>` — question 1 only (was this record signed). The operator, with the database: omit `--no-db`, and the same command also compares the signed tails with the current rows, reporting `ok` / `grew` / `tail-missing` / `tail-replaced` / `last-row-changed`. Exit codes: 0 clean, 1 a negative verdict, 2 usage or environment.

**Boundaries, restated.** Only up to `observedAt`; only hashed rows (`hash IS NULL` legacy rows are invisible); only `aiAudit` + `operationAudit` (the side-effect chain is not covered); and only when someone outside compares. Long-term preservation (WORM / immutable archive) is a separate layer this repository does not build.

**何时跑。** 在 UTC 日切之后跑：锚是 `observedAt` 那一刻的快照，此后写入的行要等下一次。参考排期是每日 UTC 00:05 的 `cron`（守护进程支持时用 `CRON_TZ=UTC`，否则换算成本机时区）。同一天跑两次会覆盖 `audit-chain-anchor-<date>.json`，故只保留你发布出去的那一份，或由发布方按 `publishedAt` 分版本。

**命令。**

```bash
SM2_PRIVATE_KEY="$(cat /run/keelbase/sm2-anchor-key.pem)" \
SM2_KEY_ID=anchor-2026 \
SM2_USER_ID=1234567812345678 \
npm run anchor:chain -- --out /var/lib/keelbase/anchors
```

私钥是 PKCS#8 PEM。没有它生产者会拒产：未签名的锚不构成证据，而一个「看起来像证据」的东西比没有更糟。密钥托管属部署方 —— 不要提交进仓库，也不要挂载进对外提供服务的容器。`SM2_KEY_ID` 是让一次密钥轮换在记录里可见的那个字段。

**发布。** 当天发布到 KeelBase 信任域之外 —— 运维方无法单方面控制的存储、客户门户，或具备 RFC3161 的 TSA。留在主机上的文件什么也证明不了；接收方才是把锚变成证据的那一环。

**校验。** 域外第三方、离线：`npm run verify:chain-anchor -- audit-chain-anchor-2026-11-08.json --public-key <hex>` —— 只回答第一问（这份记录是否被签）。运维方、连着库：去掉 `--no-db`，同一条命令还会把签名过的链尾与当前行对照，报 `ok` / `grew` / `tail-missing` / `tail-replaced` / `last-row-changed`。退出码：0 干净、1 有否定结论、2 用法或环境问题。

**边界重述。** 只到 `observedAt`；只数已入链的行（`hash IS NULL` 的遗留行看不见）；只覆盖 `aiAudit` + `operationAudit`（副作用链不在内）；且必须有域外的人对照。长期保全（WORM / 不可变归档）是另一层，本仓不做。

### 6.4 顺序键的证明：逐行还是锚 / 6.4 Attesting the ordering key: per row or per anchor

The list sorts by `createdAt`, which the server stamps and which sits **outside** the hash payload — the ordering declaration therefore says `attested: none`. Attesting it has two shapes, and the choice is not stylistic.

**Per row** — add `createdAt` to the payload (a new payload version). It covers only rows written afterwards: every row already in the table stays unattested forever, which is most of what a reader would want to check. It also bakes the stamp into the chain, so a clock error becomes permanent and indistinguishable from a correct value.

**Per anchor** — extend the record that already leaves the trust domain. `audit-chain-anchor` is produced daily and published beyond KeelBase's reach; today it binds `rows/lastId/lastHash`. Adding a digest over the `(id, createdAt)` pairs it covers binds the ordering key into the same published record, and it can cover rows that **already exist**. A reader recomputes the digest over the ids they hold and compares — the same fingerprint pattern the id-set work uses. Adding it is a new version of that wire object, not a free field.

For this repository the anchor wins on three counts: it covers history rather than only the future; it reuses a channel that already has a receiver outside the trust domain; and it keeps the clock out of the payload, where a wrong value could never be recognised as wrong. Its costs are explicit: a row is unattested until the next anchor covers it; the anchor reaches only to `observedAt` (`hash IS NULL` rows are invisible); and the digest is checkable only by someone who holds the ids — a single row on its own proves nothing without the anchor.

Neither shape makes the stamp **correct**. Both attest that this party recorded this value. The only honest label is `signed-by-receiver`, carrying the same caveat a producer-signed timestamp carries.

列表按 `createdAt` 排，它由服务端打戳、且**不在**哈希载荷内 —— 排序声明因此写 `attested: none`。给它找证明有两种形状，这个选择不是风格问题。

**逐行** —— 把 `createdAt` 放进 payload（新的一版 payload）。它只覆盖此后写入的行：表里已有的行永远得不到证明，而那些正是读者最想核的部分。它还把时间戳焊进链里，于是一次时钟错误就变成永久的、且与正确值无法区分。

**按锚** —— 扩展那份本来就要离开信任域的记录。`audit-chain-anchor` 每天产出并发布到 KeelBase 够不到的地方；今天它绑定 `rows/lastId/lastHash`。再加一个覆盖范围内 `(id, createdAt)` 对的摘要，就把排序键绑进了同一份已发布记录，而且**能覆盖已经存在的行**。读者拿手上的 id 重算摘要比对即可 —— 与 id 集那套指纹同一形状。需要说明：这是给该 wire 对象出新版本，不是一个免费的字段。

对本仓，锚在三处占优：覆盖历史而不只是未来；复用一条已经有域外接收方的通道；并且把时钟挡在 payload 之外 —— 放进去了，错的值就再也认不出是错的。代价同样明确：一行在下一个锚覆盖它之前没有证明；锚只到 `observedAt`（`hash IS NULL` 的行看不见）；摘要只有**持有那些 id 的人**才核得了 —— 单独一行离了锚什么也证明不了。

两种形状都**不**让时间戳变**正确**。它们都只证明「这一方记下了这个值」。诚实的标签只有 `signed-by-receiver`，并且要带上与「产出方签名的时间戳」同样的那句告诫。

### 6.5 周期证据包的覆盖声明 / 6.5 The period package's coverage statement

Every period export (`GET /audit/action-report/export`) emits `keelbase-audit-evidence/10`: the `/9` shape plus a **signed** `coverage` statement. Outside the signed bytes a declaration can be rewritten after export into a prettier one and still verify — that is decoration, not evidence. The evidence root has carried this since `/4`; the period package — the artifact most easily read as a total ledger — now carries it too. The offline verifier checks the section's shape and its internal consistency (`complete` ⇔ no gaps); a package that lost the section does not verify as if it had said something.

**Window.** The statement describes the **whole chain the package carries**: `since` is the earliest chained row's `createdAt`, `to` is `exportedAt`, and the request's `since` / `userId` do **not** narrow it. The `report` half is a projection inside that window; the chain half is deliberately whole, so a statement about the narrowed half alone would leave the rest of the chain undescribed — exactly the silence this section exists to break.

**Facts.** The fact set is the one `CoverageService` already produces for a period (`coverage.service.ts`); the export defines none of its own, so this statement cannot drift from `GET /audit/coverage`. Each fact is counted over that window. Two are pinned rather than derived, both pessimistic: `packageHasExternalAnchor` is `false` because no endpoint produces an external anchor (AW-1), and `packageHasIndependentActionCensus` is `false` because nothing ingests a source that enumerates actions independently of the governed writes (R-22). The remaining `packageHas…` facts are counted from the window's rows (effects without a snapshot, open disputes, stalled revokes, chat rows, unreviewed and declared-exempt rows); deployment facts come from configuration and the governance policy.

每次周期导出（`GET /audit/action-report/export`）产出 `keelbase-audit-evidence/10`：`/9` 形状再加一个**入签**的 `coverage` 声明。签名之外，声明可以在导出之后被改写成更漂亮的版本而仍然验过 —— 那只是装饰，不是证据。证据根自 `/4` 起就带着它；周期包 —— 最容易被读成一本完整总账的那件产物 —— 现在也带着。离线验证器检查该段的形状与其内部一致性（`complete` ⇔ 无缺口）；丢了这一段的包，不会验成「它已经说了什么」。

**窗口。** 声明描述的是**这份包携带的整条链**：`since` 取最早一条已入链行的 `createdAt`，`to` 取 `exportedAt`，请求的 `since` / `userId` **不**收窄它。`report` 那一半是该窗口内的投影；链那一半有意保持完整，故只描述按范围收窄的那一半，会让链的其余部分无人陈述 —— 恰恰是这一段要打破的那种沉默。

**事实。** 事实集就是 `CoverageService` 已经为周期产出的一组（`coverage.service.ts`）；导出侧不自己定义任何一条，故这份声明不会与 `GET /audit/coverage` 漂移。每条事实都在该窗口内计数。两条写死而非派生，且都取悲观侧：`packageHasExternalAnchor` 取 `false`，因为没有端点产出外部锚（AW-1）；`packageHasIndependentActionCensus` 取 `false`，因为没有任何源能独立于治理写入地枚举动作（R-22）。其余 `packageHas…` 从窗口内的行点出来（无快照的副作用、未了结争议、滞留补偿、对话行、未复核与声明豁免的行）；部署事实读自配置与治理策略。

---

## 7. 测试 / 7. Tests

- `audit-chain.service.spec.ts`：computeHash 稳定性/键序/undefined/链式/密钥隔离 + verifyChain 空链/合法链/篡改检测/断链检测。
- `audit.service.spec.ts` / `operation-audit.service.spec.ts`：log 写入 prev_hash+hash、串接上条 hash、verifyChain 委托。
- `maintenance-tasks.patrol.spec.ts`（§6.2）：临时库上成对读数——健康链静默通过、人为断链被报出（管理员通知 + webhook）、仍断链时不重复告警；拿掉告警块 ⇒ 断链那条变红。
- 全量：850 后端单测 + e2e 全绿。
