# Evidence Root（AUDIT-ID）跨链证据根 — 功能规格 (Spec) / Evidence Root (AUDIT-ID) Cross-Chain Evidence Root — Functional Specification

> 版本 / Version: v0.1（设计，冻结后主项）
> 日期 / Date: 2026-09-04
> 状态 / Status: Draft（只出规格，落地在冻结后）/ Draft (spec only; implementation post-freeze)

> 基于 / Based on：Business Action 证据根 / 跨链锚定 + Policy 历史表；现有证据线 L0/L1/L2 分层（docs/evidence/README.md §1）+ A-6 证据包 v2（keelbase-audit-evidence/2）+ Policy Evidence（docs/audit-authz-snapshot.spec.md §5）。
> Related: docs/evidence/README.md ｜ docs/protocols/ai-governance-protocol.md §2.5 ｜ docs/audit-authz-snapshot.spec.md ｜ docs/ai-action-center.spec.md §5.3（契约锁定）｜ Server-NestJS/scripts/verify-evidence.mjs

---

## 1. 概述 / 1. Overview

### 1.1 问题 / 1.1 Problem

审计链审阅认定的关键缺口：**证据之间还没做成不可分割的强关联**。现状（实证）：
- `ai_audit_logs` 与 `operation_audit_logs` 是**两条独立哈希链**；证据包 v2 的 `chain` 只含 ai_audit_logs 一条（操作审计链、副作用行都不在包内）。
- `ai_tool_side_effects` **没有 hash/prevHash**——副作用行不在任何链里。
- 三表之间**无直接 FK**：现链接靠 `conversationId` / `businessEvent` / REST `path→targetId` 反查（`OperationAuditService.findByTargetId` + `BusinessHistoryService` 三源聚合）。
- 单条证据包目前只有「单链逐行重算 + 整包 HMAC」；没有「一条业务动作跨三表 hash 摘要」的**逐动作取证粒度**。

即：企业审计员问「这条 AI 行为为什么发生、凭什么允许（哪一版规则）、改了哪个对象、走了哪条 REST 写、能否离线整体验」——零件都有，但不是一个可整体验证的证据对象。

### 1.2 目标 / 1.2 Goal

把一条 **Business Action（resultType:resultId，AUDIT-ID）** 的授权快照（含 `policy.revision`）+ Decision Evidence + AI 审计链行 + 副作用行 + 对应 operation_audit 链行，绑成一个 **`keelbase-audit-evidence/3` 单文件证据根**：离线用一条命令**整体验证**（各链行 hash 重算 + 跨链根锚 + 整包 HMAC），可作为信创/等保的逐动作举证材料。沿用既有原语（canonicalJSON / HMAC-SHA256 / 同族 format 命名），**不引入新算法、不新增数据库列、不破坏 v1/v2**。

### 1.3 非目标 / 1.3 Non-goals

- ❌ 给 `ai_tool_side_effects` 加链列（无迁移；副作用以"bundle 自洽摘要 + 整包签名"锚定，见 §5.4 诚实边界）。
- ❌ 导出全量两条链（体积失控）；只导出该动作相关的**定向子链行**。
- ❌ 改 Action Center / B4 前端契约（`effectId`+`resultType:resultId` 不变，见 ai-action-center.spec.md §5.3）。
- ❌ Policy 历史表 / 跨版本真回放（另立 P-③，本规格只承载"当时 `policy.revision`"）。
- ❌ 国密 SM2 / 可信时间戳（另立项）。

---

## 2. 范围 / 2. Scope

- 新增导出端点：`GET /ai/governance/evidence-root/:resultType/:resultId`（本人或管理员，鉴权对齐 B4 `governanceAction`）→ 返回 `keelbase-audit-evidence/3` 单文件证据根。
- `verify-evidence.mjs` 支持 `keelbase-audit-evidence/3`（structure + `--key` full 两模式），v1/v2 行为不变。
- 顶层 Schema 延续 v2 并新增动作根段（见 §3）；整包签名在 v3 分支加入新段，两处（export 侧 + verifier 侧）同步。

---

## 3. 顶层 Schema（v3）/ 3. Top-Level Schema (v3)

```jsonc
{
  "exportedAt": "2026-09-04T10:30:00.000Z",        // ISO 8601
  "generator": "keelbase-audit-export",
  "format": "keelbase-audit-evidence/3",           // v3 标识
  "action": {                                       // AUDIT-ID 键集（§internal.17 ① / ai-action-center.spec §5.3）
    "id": "crm_task:42",
    "resultType": "crm_task",
    "resultId": 42,
    "effectId": 9281,                               // 副作用行 id（跨引）
    "userId": "42",
    "conversationId": 318
  },
  "summary": { "sentence": "...", "stats": {...} }, // summarizeAudit（复用）
  "authorization": {                                // 投影 _identityChainFromRow.allowed（含 policy.revision）/denied
    "allowed": { "checks": [...], "riskLevel": "R3", "policy": { "revision": "ab12cd34ef56", "updatedAt": "..." } },
    "denied": null
  },
  "decision": { "businessEvent": "FollowupTaskCreated", "evidence": { "decision": "...", "evidence": [], "policy": "..." } },
  "effect": {                                       // ai_tool_side_effects 投影（数据最小化）
    "id": 9281, "toolName": "create_followup_task", "before": null, "after": "{...}", "revoked": false
  },
  "chains": {
    "aiAudit": [ /* EvidenceChainRow[]：同会话/命中该 action 的 AI 审计行 {seq,id,prevHash,hash,payload} */ ],
    "operationAudit": [ /* EvidenceChainRow[]：findByTargetId 命中该业务对象的 REST 写行 */ ]
  },
  "root": {                                         // 跨链根锚（§5）
    "algorithm": "keelbase-evidence-root/1",
    "anchors": [
      { "kind": "ai-audit",   "rowId": 38172, "hash": "<64hex>" },
      { "kind": "op-audit",   "rowId": 512,   "hash": "<64hex>" },
      { "kind": "side-effect","rowId": 9281,  "hash": "<64hex, bundle 自洽摘要>" }
    ],
    "digest": "<64hex = sha256(UTF-8(JSON.stringify(anchors)))>"
  },
  "signature": {                                    // fixed key order, not canonicalJSON; construction below
                                                    // 固定键序，非 canonicalJSON；构造见下
    "hmac": "<HMAC-SHA256(key, signedBytes)>"       // sm2 is added when SM2 signing is configured
                                                    // 配置 SM2 时另加 sm2
  }
}
```

- **复用既有算法原语**：`canonicalJSON`（顶层键排序、undefined 剔除、null 保留）用于链行 payload 与 `chainHash = HMAC-SHA256(key, \`${prevHash ?? 'genesis'}|${canonicalJSON(payload)}\`)`，与 `AuditChainService` / `verify-evidence.mjs` 一致（不新引入）。整包签名与 `root.digest` **不用** `canonicalJSON`，见下。计算 `root.digest` 前，导出器按 `(kind + ':' + rowId).localeCompare(...)` 对 anchors 排序，并按排序后的顺序序列化与入签；上面示例已按该规则排列（`ai-audit` < `op-audit` < `side-effect`）。
- **向后兼容**：`verify-evidence.mjs` 对 `/1` `/2` 分支不变；新增 `/3` 分支（structure 必查 `action`+`root.anchors`；`--key` full 再验 §5.2–5.4）。整包签名使用固定键序的普通 JSON 序列化；`/3`、`/4`、`/6` 的历史字节不变；当前根是 `/7`。

**Evidence-root signed bytes.** `root.digest = sha256(UTF-8(JSON.stringify(root.anchors)))` over the exported anchors array after sorting it by `kind:rowId` ascending (`localeCompare`); the digest covers that sorted order. `signature.hmac = HMAC-SHA256(key, signedBytes)` over a plain JSON serialization with this fixed key order: `action, authorization (null when absent), decision, effect, chains, root, [coverage for /4,/6,/7], [targetStatusReadings for /6,/7], [revokeState for /7], exportedAt, [summary if truthy], [replay if truthy]`. `summary` and `replay` are appended **after** `exportedAt`, and only when truthy in the exporting language (the current exporter writes `null` or a non-empty object). Do not sort or filter these keys: the order is part of the signed bytes and is frozen.

**证据根入签字节。** `root.digest = sha256(UTF-8(JSON.stringify(root.anchors)))`，对导出的 anchors 数组计算：导出前按 `kind:rowId` 升序（`localeCompare`）排序，摘要覆盖排序后的顺序。`signature.hmac = HMAC-SHA256(key, signedBytes)`；入签对象为固定键序的普通 JSON 序列化：`action, authorization（缺失时为 null）, decision, effect, chains, root, [coverage，/4、/6、/7], [targetStatusReadings，/6、/7], [revokeState，/7], exportedAt, [summary，真值时], [replay，真值时]`。`summary` 与 `replay` **追加在 `exportedAt` 之后**，且仅在导出语言里为真值时出现（当前导出器写 `null` 或非空对象）。键**不排序、不过滤**：顺序就是入签字节的一部分，且已冻结。

### 3.1 入签的读数种类段 `targetStatusReadings`（`/6` 起，必填）/ 3.1 Signed reading-kind section `targetStatusReadings` (from `/6`, required)

`/6` packages carry `targetStatusReadings`: the target-status asks recorded for this action's write key, newest first, read from `ai_target_status_lookups` by `effect.compensationGroup ?? effect.idempotencyKey` — the same key the claim row uses, never a prose parse. Each entry is `{id, at, conclusion, reason, basis, lookedUpBy}`; `basis` is the read face's vocabulary (`current_state` / `receipt` / `unknown`). `null` means the lookup store was unavailable (cannot establish); `[]` means it was available and nothing was recorded. A release whose own ask left no row leaves no entry here, because the section lists **recorded** asks, not asks known to have happened.

**This section is inside the signed bytes.** Flipping a kind breaks the signature; that is what makes the current-state / receipt distinction evidence-grade rather than advisory. Its source is still an off-chain table (`releaseLookups` is excluded from `buildPayload`; `ai_target_status_lookups` is separate); the signature attests the exported copy. The format namespace is shared with the action-report package: the evidence root is now `/7`, while `/6` remains its previous version. `/3`, `/4` and `/6` keep their historical signed bytes.

`/6` 包携带 `targetStatusReadings`：这次动作写键上已记录的目标状态询问，最近在前，按 `effect.compensationGroup ?? effect.idempotencyKey` 从 `ai_target_status_lookups` 读出 —— 与占位行用的是同一个键，绝不解析散文。每条为 `{id, at, conclusion, reason, basis, lookedUpBy}`；`basis` 取读面词表（`current_state` / `receipt` / `unknown`）。`null` 表示查询存储不可用（无法确证）；`[]` 表示存储可用且没有任何记录。这次释放自己的询问没留下读数行时，这里不留条目 —— 本段列的是**已记录**的询问，不是我们已知发生过的全部询问。

**本段在入签字节里。** 改一个种类即破签；这正是让「当前状态 / 收据」的区分从仅供参考变成可举证的东西。它的来源仍是链外表（`releaseLookups` 不进 `buildPayload`；`ai_target_status_lookups` 是独立表）；签名背书的是导出包里的这份拷贝。格式号与 Action Report 证据包共用：证据根现为 `/7`，`/6` 是其前一版。`/3`、`/4`、`/6` 保持其历史入签字节不变。

---

## 4. 数据装配（服务端）/ 4. Data Assembly (server)

按 `action.id = resultType:resultId` 装配（复用既有查询，零新表）：

| 段 | 来源 | 取数 |
|---|---|---|
| `effect` | `AiToolEffectsService.findByTarget(resultType, resultId)`（或 effectId）| 单副作用行投影 |
| `authorization`/`decision` | `AiAuditLog` 同 conversation 的 `tool_call` 行（该 effect 的 `conversationId` 内 `deriveAiBusinessEvent`/`resultType` 命中）| 复用 `_identityChainFromRow` 投影（含 policy.revision）+ `evidence`/`businessEvent` 列 |
| `chains.aiAudit` | 上述同 conversation AI 审计行（`logRepo.find({where:{conversationId}})`）| 组装 EvidenceChainRow（payload = `_payload(row)`）|
| `chains.operationAudit` | `OperationAuditService.findByTargetId(String(resultId), pathsForResultType(resultType) + 补偿锚)`（路径取自资源注册表 `resource-routes.ts`） | 命中 REST 写行的链行 |
| `summary` | `AuditInterpreterService.summarizeAudit`（同会话聚合）| 复用 |

鉴权：本人或管理员（对齐 `governanceAction`：`effect.userId === user.sub` 或 `manage all`；无副作用 → 404）。

---

## 5. 离线验证语义 / 5. Offline Verification Semantics

`node scripts/verify-evidence.mjs <evidence-v3.json> [--key <AUDIT_HMAC_KEY>]`

### 5.1 Structure-only / 5.1 structure-only
- format 认 `/3`；`action.id === \`${resultType}:${resultId}\`` 与 `action.effectId` 存在；`root.anchors` 非空；每个锚 hash 匹配 `^[0-9a-f]{64}$`。

### 5.2 AI 审计链行 / 5.2 aiAudit rows（`--key`）
逐行重算 `chainHash(key, prevHash|payload)` === `hash`（任一候选密钥；与 v2 同逻辑）。行间 prevHash 连续性仅在所导行**相邻且含上一行**时校验，否则跳过并标注 `segmentGap`（体积/隐私权衡）。

### 5.3 操作审计链行 / 5.3 operationAudit rows
同上逐行重算。operation-audit 的链 payload 定义（`userId/action/method/path/featureKey/featureFallback/targetId/requestBody/ip/userAgent/statusCode`）为**另一域**——`chainHash` 算法同一，仅 payload 形状不同；包内每行自带 payload，故离线可独立验，**不需导出操作审计全链**。

### 5.4 副作用锚（无链）与跨链根 / 5.4 side-effect anchor (unchained) + root
- side_effect 行无链 → 锚定 `hash = sha256(UTF-8(JSON.stringify(effect)))`，对象是导出的投影 `{id, toolName, before, after}`，按其导出顺序（**bundle 自洽摘要**：由包内投影重算，防行内容被改；行唯一性/存在性由 `id` 锚定）。这是固定键序的普通序列化，不是 §2.3 的规范摘要；早期草案的 10 列 canonical 形式从未实现，差异登记见 §10。
- `root.digest = sha256(UTF-8(JSON.stringify(anchors)))`——任一锚行内容或选择被改 → digest 变。
- 整包签名**含 root.digest 与 anchors** → HMAC 比对失败即整包被改。
- **诚实边界**：side_effect 锚是「自洽 + 整包签名」而非链内 prevHash 防插入；side_effect 行的防删除/防插入由 AI 审计链（tool_call 已记 `argsHash`/detail，链内在案）与包签名共同覆盖。真「防篡改插入副作用」需加链列——记为后续可选（非本规格范围）。

### 5.5 L0/L1/L2 分层对齐 / 5.5 L0/L1/L2
L0 运行时（`/audit/verify`、`/audit/operations/verify`）仍验全链；本 v3 为 L1 离线**逐动作**证据根（定向子链 + 根锚 + 签名）。留档产物沿用 `docs/benchmark/evidence-root-<ts>.json/.md`（L2）。

### 5.6 跨来源交叉校验（AW-13）/ 5.6 Cross-source consistency (AW-13)

Earlier versions verified each section on its own — every row's hash, the anchor digest, the package
signature — and never checked that the sections agree with each other. They are built from different
key spaces: `chains.aiAudit` is read by the effect's conversation, while the `ai-audit` anchor is the
row the write claim (or conservative pairing) attributes the action to. A package can therefore anchor
an audit row it never carried, and every pre-existing assertion still passes.

`scripts/lib/evidence-crosscheck.mjs` (`crossCheckEvidenceRoot`) compares the two readings and is
wired into `verify-evidence.mjs` for `/3` and `/4`, in both structure-only and `--key` modes:

- `onlyDeclared` — an anchor names a row the package does not carry, the carried row's hash differs,
  or the side-effect anchor points at a row other than the packaged effect. The support exists only as
  an assertion.
- `onlyStored` — the package carries a side-effect row without a side-effect anchor, or a chain-section
  row whose `hash` is not 64 hex (carried as chain evidence, but in no chain).

AI-audit rows carried as conversation context and not anchored are **not** reported: the exporter
anchors only the trigger row while `chains.aiAudit` carries the whole conversation, so an unanchored
hashed row is by design. Any finding fails verification.

早期版本把每一段**单独**校验 —— 每行 hash、锚摘要、整包签名 —— 从不检查各段之间是否相互一致。它们
出自不同的键空间：`chains.aiAudit` 按副作用行的会话读，而 `ai-audit` 锚是占位行（或保守配对）把这次
动作归因到的那一行。于是包可以锚定一条它从未携带过的审计行，而既有的每一条断言仍然通过。

`scripts/lib/evidence-crosscheck.mjs`（`crossCheckEvidenceRoot`）对照这两份读数，并接到
`verify-evidence.mjs` 的 `/3`、`/4` 分支，结构模式与 `--key` 模式都跑：

- `onlyDeclared` —— 锚声明了一条包内没有携带的行、携带的同 id 行 hash 不同，或副作用锚指向的不是包里
  那条副作用行。这份支撑只作为断言存在。
- `onlyStored` —— 包携带了副作用行却没有副作用锚，或链段里有一行的 `hash` 不是 64 hex（被当作链证据
  携带，却不在任何链里）。

作为会话上下文携带、但未被锚定的 AI 审计行**不报**：导出侧只锚定触发行，而 `chains.aiAudit` 携带整个
会话，故「有 hash 却未入锚」是按设计如此。任何一条命中即判验证失败。

---

## 6. 端点契约 / 6. Endpoint Contract

- `GET /api/v1/ai/governance/evidence-root/:resultType/:resultId`（本人或管理员；**查询按查看者收窄**，故「无副作用」与「有副作用但非本人」同形返回 **404** —— 后者不再是 403：403 会确认该业务动作存在，404 不确认。变更登记见 §10）
- 管理台/证据面入口（后续）：AI Action Report / 审计 Action Detail 加「导出证据根（v3）」按钮；工作台 Action Center **不改**（其「查看证据」仍走 B4，v3 是审计/合规取证的下一层）。

---

## 7. 验收与测试 / 7. Acceptance & Testing

- 单元：装配（findByTarget 无副作用→404/鉴权）；authorization 投影含 `policy.revision`；operation 命中（findByTargetId path 子串正确）；root.digest 计算纯函数。
- verify-evidence v3：structure 误报（缺 action/锚格式坏）；`--key` 正确重算 PASS；篡改任一锚内容/换行/改 digest → FAIL；`--key` 错误键 → FAIL；v1/v2 包仍按旧分支验（向后兼容断言）。
- e2e：seed 一条 AI 写（确认→执行→REST 记录）→ 导出 v3 → `verify-evidence.mjs --key` 全 PASS；改一行后再验 FAIL。**✅ 已实现（2026-09-07，KB-3）**：`test/evidence-root.e2e-spec.ts`（导出 v3 结构 + root.digest 复算 PASS + 非本人 404 + 撬锚检测 FAIL 分支）+ trust-proof S7（造→导→离线 PASS→篡改 FAIL→留档 `docs/benchmark/evidence-root-<ts>.json`，`npm run verify:evidence-root` 一键复现）。
- 文档：docs/evidence/README.md §2.7 加 v3 行；docs/protocols/ai-governance-protocol.md §2.5 补 v3 小节。

---

## 8. 文件改动清单 / 8. File Change List

| 文件 | 改动 |
|------|------|
| `Server-NestJS/src/governance-shared/services/audit.service.ts` | `getEvidenceRoot(resultType,resultId,viewer,isAdmin)`（装配 + v3 入签字节分支）|
| `Server-NestJS/src/governance-shared/controllers/audit.controller.ts`（或 governance 控制器） | `GET /ai/governance/evidence-root/:resultType/:resultId` |
| `Server-NestJS/src/operation-audit/operation-audit.service.ts` | 暴露链行组装（`_payload`/行重算）给证据根（不破坏既有）|
| `Server-NestJS/scripts/verify-evidence.mjs` | 加 `/3` 分支（structure + full），v1/v2 不动 |
| `docs/evidence/README.md` + `docs/protocols/ai-governance-protocol.md` | 登记 v3 |
| 测试 | audit.service spec + verify-evidence（或 node --test 样例包）|

## 9. 关联 / 9. Related

本规格即其设计先行｜Policy 历史表（跨版本真回放，衔接 verifyReproducible）｜SM2/时间锚（v3 包后续加国密签名）｜docs/audit-authz-snapshot.spec.md §5 ｜ docs/ai-action-center.spec.md §5.3 ｜ docs/protocols/ai-governance-protocol.md §2.5

---

## 10. 实现采纳差异登记 / 10. Implemented-delta Notes（v1.0.6 评审后）

- **`effect.revoked` 未投影（§3 schema 有）**：副作用实体无 revoked 列，撤销态由目标软删推导；v3 证据根聚焦「链完整性 + 副作用行快照」，撤销态显式表达由 B4 治理视图 / AI Action Center（`/ai/my/tool-effects`）承担，本包不重复。若后续需证据根内显式撤销态，加跨 service target 查询（backlog）。
- **§5.4 副作用锚列集未按 10 列实现**：实现锚用投影 `{id,toolName,before,after}`（`sha256(JSON.stringify(effect))` 自洽 + 整包 HMAC 兜底防篡改；不是 canonicalJSON）；spec 的 10 列集（含 argsHash/snapshot 等）是冗余增强——argsHash/快照内容已隐含于 before/after 摘要，不重复入锚。
- **v1.0.6 补充实现（对齐本 spec）**：导出加 `summary`（复用 summarizeAudit，trigger 存在时业务摘要）+ `replay`（装配点调 `GovernancePolicyService.replayDecision`——授权快照 policy.revision + effect.toolName → 决策可复现重放，衔接 §9 Related 的 P-③）；入签对象动态含真值段，向后兼容已导出的无新段 v3 包。
- **A8（2026-09-25）取副作用行改为按查看者收窄 → 非本人由 403 改 404**：`resultType+resultId` 对**无本地实体**的 resultType（`proxy_call` / `external_call`）本身不唯一 —— 在代理身份带上用户维度之前写入的行可能跨用户共享同一对值。**两个理由分开记，因为分量不同**：
  - **必要（这一半就是修复本身）**：取行用 `findOne` **任取** ⇒ **合法所有者可能被取到他人的碰撞行、吃到 403**，即**拒绝了本应放行的人**。按查看者收窄直接消除它，`order: {id:'ASC'}` 消除「取到哪一行随驱动变」。**没有这一半，本次改动只是偏好。**
  - **可取（安全口径）**：收窄后「无副作用」与「有副作用但非本人」同形，403 不再可能出现 —— 403 会确认该动作存在，404 不确认，与 auth 域既有**防枚举**口径一致。**这一条是加分项，不是本变更的理由。**
  **根因已在写入侧消除**（代理身份现含用户维度、参数序规范）；本登记描述的是**历史行**仍可能的多义。对应用例：`audit-evidence.service.spec.ts` 的非本人用例 + `test/evidence-root.e2e-spec.ts` ②。

---

## 11. SM2 国密签名 + 可信时间锚（规格先行）/ 11. SM2 (GM) Signature + Trusted Timestamp Anchor（spec-first）

> **归属**：支撑件·合规能力：技术防篡改 → 法律级可举证；面向等保 / 密评场景。
> **窗口**：本小节为「规格先行」——**现在只把算法与时间戳格式写进本规格定死，防未来返工**；**不实现**（实现触发 = 密评客户问询 / 首个等保现场）。与 §3 现签名（HMAC-SHA256，对称，仅应用内可验）互补：SM2 是非对称，**第三方持公钥即可离线独立验签**。
>
> **实现状态（2026-09-18）**：**已实现**——原触发条件未出现，用户**显式解冻**提前落地（决策与红线复核见 §11.8「实现采纳差异登记」）。原「规格先行、不实现」的窗口说明保留于此，作为冻结时点的记录。

### 11.1 目标 / Goal
- `verify-evidence.mjs` 除现有 HMAC 分支外，增加**国密 SM2 验签**与**可信时间锚**校验；导出侧证据包可携带 SM2 签名与时间锚。
- 「技术防篡改（现 HMAC + 哈希链）」→「**法律级可举证**」：第三方在无共享密钥前提下可验证「此证据包自某时点起未被改动」。

### 11.2 SM2 签名 / SM2 signature（锁定算法与格式）

落在 §3 顶层 `signature` 的对象形态（当前为 `{hmac, sm2?}`；历史包可为裸字符串，HMAC 保留于 `signature.hmac`）：

```jsonc
"signature": {
  "hmac": "<HMAC-SHA256(key, signedBytes)>",          // 当前形态；历史包可为裸字符串（应用内对称验）
  "sm2": {                                             // 可选（对外非对称验；配置 SM2_PRIVATE_KEY 时写入）
    "alg": "SM2-with-SM3",                             // 固定：SM3 摘要 + SM2 签名（GB/T 32918.2-2016 / GM/T 0003.2-2012）
    "encoding": "raw",                                 // "raw"（r||s，各 32 字节 → 128 hex，默认）| "der"
    "userId": "1234567812345678",                      // SM2 区分标识 Z 的默认值（国标默认；可配置）
    "publicKey": "<04||x||y 非压缩点 hex>",            // 验签公钥（uncompressed；compressed 亦可）
    "keyId": "<可选，KMS/证书指纹>",                    // 便于轮换与追溯
    "certChain": ["<可选，PEM/Base64 X.509>"],          // 有企业 CA 时附链
    "value": "<SM2 签名值 hex>"                          // 对 signedBytes 的签名（见下）
  }
}
```

- **签名对象（固定键序入签字节）**：与 §3 的 HMAC 入签字节**完全一致**——按 §3 的固定键序构造对象后 `JSON.stringify`；该对象本身不含 `signature` 键，故无需剔除（防自签自引用）；即 `sm2.value = SM2_Sign(privKey, SM3(signedBytes))`。**不是** `canonicalJSON`，也不做键排序。
- **摘要算法固定 SM3**（非 SHA-256）：`alg` 固定为 `SM2-with-SM3`，避免实现歧义/返工。
- **验签落点**：`verify-evidence.mjs` 加 `--sm2-pubkey <pem|hex>` 分支（structure 分支不做 SM2 校验；无 `--sm2-pubkey` 时仅校验 `signature.sm2` 结构合规）。Node 无内置 SM2 → 验签用独立实现（如 `sm-crypto`）或委托外部（`gmssl`/国密网关）；**保持 verify 脚本无第三方依赖**：默认仅结构校验 + 打印可复制的验签命令，`--sm2-pubkey` 时若依赖不可用则明确报「需国密库」而非静默 PASS。
- **密钥管理**：私钥不落代码库；建议 KMS/HSM 或环境注入，`keyId` 记录指纹；轮换时旧包仍可凭其 `publicKey`/`certChain` 验证。

### 11.3 可信时间锚 / Trusted timestamp anchor

- **包内时间 vs 时间锚**：包内 `exportedAt` 是**声明时间**（可伪造）；时间锚是**第三方可验的时间证明**。
- **时间戳格式**：`timestamp` 一律 **RFC3339 / ISO-8601 UTC**（`2026-09-25T12:00:00.000Z`）——与 §3 `exportedAt` 一致，不引入新格式。
- **定期根锚发布**（可选能力，实现触发后）：`anchor` 记录 = `{ period: "daily", date: "<YYYY-MM-DD>", rootDigest: "<64hex>", sm2: {…对 rootDigest 的 SM2 签名…}, tsa: { tokenUrl?: "<RFC3161 TSA>", token?: "<TimeStampToken base64>" } }`；rootDigest 取自当日每个证据包的 `root.digest`（§5）集合聚合。
- **链尾是另一份承诺**：本锚只覆盖证据包集合，不携带链的最后一行/行数。链尾由独立对象 `audit-chain-anchor` v1 记录（`docs/hs11-audit-chain.spec.md` §6.1），不折进本锚 —— 可选字段可被生产者省略，且会改变 `rootDigest` 的含义、让已发布的锚无法复现。
- **RFC3161 可选**：有合规 TSA 时附 `tsa.token`；无则退化为「自签时间锚 + 对外发布根锚摘要」（弱一档，仍可证「不早于某发布时间」）。

### 11.4 与现 §3 的关系 / Relationship
- **向后兼容**：当前 `signature` 为对象 `{hmac, sm2?}`；`verify-evidence.mjs` 对旧「字符串签名」/ `/1` `/2` `/3` 包保持可验（认字符串=HMAC）。
- **双签策略**：默认 **HMAC（应用内快验）+ SM2（对外独立验）并存**；不强制单签名替换。
- **入签字节不因 SM2 改变**：签名对象仍是 §3 的固定键序 `JSON.stringify` 字节，SM2 只是对同一字节的非对称签名（换算法不换对象）。

### 11.5 非目标 / Non-goals
- ~~现在**不实现**（无密钥生成/签名/验签代码、无 TSA 接入、无 UI）；本小节仅**冻结算法与格式**。~~ **2026-09-18 已解冻并实现**（见 §11.8）；仍**不做**：TSA（RFC3161）实际接入——`tsa` 字段保留，接入需客户自有合规 TSA。
- 不承诺「不可篡改」措辞（对齐不承诺清单 N-x：应用边界内 tamper-evident）；SM2/时间锚提升的是**第三方可验性**，非「物理不可改」。

### 11.6 验收（实现触发后）/ Acceptance（when implemented）
- 单元：`signature.sm2` 结构校验；`--sm2-pubkey` 正/负样例（改一字节入签字节 → 验签 FAIL）。
- 离线：`verify-evidence.mjs --sm2-pubkey <pub>` 对导出包 PASS；篡改锚/digest → FAIL；无 `--sm2-pubkey` 时仅结构校验且明确标注「未验签」。
- 时间锚：`anchor.rootDigest` 与当日包 `root.digest` 聚合一致；RFC3161 token（若配）可独立验。

### 11.7 关联 / Related
本小节即其设计先行｜§9 Related ①（证据根 v3=SM2 签名对象载体）｜§5 离线验证语义（SM2 分支挂靠 `--key`/structure 分层）｜docs/manual/compliance-mapping.md（等保/密评映射）｜不承诺清单（N-x 防篡改措辞边界）

---

### 11.8 实现采纳差异登记（2026-09-18）/ Implemented-delta Notes

> 触发式红线（D-4「无客户/密评触发不实现」）经**用户显式解冻**后落地；五条红线逐条复核见 ⑦。

**① 实现载体 = 宿主 openssl CLI**（执行包 §3 选项三），**不引第三方国密库**。实证依据：Node 内置 `crypto` 对 SM2 密钥的 `sign('sm3', …)` **不符合 SM2 语义**——自签的名连 `openssl dgst -sm3 -verify` 都验不过，经 PEM 往返后自身亦不一致，故不可用。

**② distid（`userId`）必须显式传，且包内须如实标注**：openssl CLI 的 SM2 默认区分标识是**空串**，与 §11.2 示例的国标默认值 `1234567812345678` **互不兼容**——同一签名换个 ID 即验不过（实测矩阵：空 ID 与国标 ID 两两互斥）。故签名/验签两侧都显式传 `-sigopt distid:<userId>`（默认取国标值），并写入 `signature.sm2.userId`。**标错 = 第三方必验不过**，非形式字段。

**③ 聚合算法补全（§11.3 原文只列字段、未定算法）**：`anchor.rootDigest = sha256(JSON.stringify(digests))`，`digests` 为**升序去重**的 64hex 数组；anchor 因此新增 `digests` 与 `count` 两字段（wire 契约 `specs/protocol/schemas/v1/evidence-anchor.schema.json`）。不补聚合输入则 rootDigest 无法被第三方复现，锚即不可验。

**④ 签名值编码默认 `raw`**（r||s 各 32 字节 → 128 hex，§11.2 默认值）：openssl 原生输出 DER，实现内做 DER↔raw 转换；`encoding: "der"` 亦支持。

**⑤ verify 脚本新增**：`--sm2-pubkey <hex|pem>`（第三方持公钥独立验签）、`--anchor <anchor.json>`（校验「本包在该日锚覆盖范围内」+ 聚合本地复现 + 锚签名）。**缺 openssl 时明报「需国密库」且 verdict=FAIL，绝不静默 PASS**（执行包 §6.4）。签名段按形态分派：`null` / 字符串（历史包，HMAC 向后兼容）/ 对象 `{hmac, sm2?}`。

**⑥ 未做（保持非目标）**：RFC3161 TSA 实际接入（`tsa` 字段保留，需客户自有合规 TSA——信创场景须国内 TSA）；KMS/HSM 托管（当前经环境 `SM2_PRIVATE_KEY` 注入，私钥不落代码库）；`certChain` 透传（字段保留，有企业 CA 时填）。

**⑦ 红线复核（执行包 §6，逐条）**：措辞——不新增「不可抵赖 / 不可篡改」字样 ✅；信任域——本能力只产出并签名锚，发布/接收渠道由部署方选定，且产出时明示「自持锚不构成可举证材料」✅；不触发不实现——**本条经用户显式解冻**，决策已记入执行日志 ✅；缺库不静默——服务端抛错、verify 侧 FAIL，均不降级 ✅；契约先行——wire 先落（`schemas/v3/evidence-package` + `schemas/v1/evidence-anchor`）再改实现 ✅。

**⑧ 落点与验收**：`src/common/crypto/sm2.ts`（openssl 委托 + DER↔raw + 缺库明报）· `src/governance-shared/services/audit-evidence.service.ts#_buildSignature`（双签产出）· `scripts/verify-evidence.mjs`（形态分派 + 两个新参数）· `src/ai/audit/evidence-anchor.ts` + `scripts/build-evidence-anchor.ts`（锚聚合与签名）。验收：单测 `sm2.spec.ts` / `sm2-unavailable.spec.ts` / `evidence-anchor.spec.ts`；e2e `test/evidence-root.e2e-spec.ts` ⑤⑥（真导出 → 第三方公钥离线独立验签 PASS / 改入签字节一字节 FAIL → 锚联合校验）。
