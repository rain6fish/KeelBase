# KeelBase AI 治理协议 / AI Governance Protocol

> **定位**：语言无关的 AI 治理协议描述（算法 / 格式 / 语义），供任何后端实现（KeelBase-java-starter / Node / Python）对齐，实现「跨系统统一的 AI 可审计、可确认、可撤销」。
> **Positioning**: Language-agnostic protocol description (algorithm / format / semantics) for any backend implementation (KeelBase-java-starter / Node / Python) to align on unified cross-system AI governance (auditable, confirmable, revocable).
>
> **参考实现**：`Server-NestJS`（src/ai、src/auth）。Java 侧参考：`KeelBase-java-starter`。
> **Reference implementation**: `Server-NestJS`. Java side: `KeelBase-java-starter`.
>
> **Protocol version.** What is machine-checkable in this protocol is pinned by the contract repository's
> version line (`rain6fish/keelbase-contract`; the authority is the `version` in its
> `wire-schema-registry.json`, not this file — read it there, since a copy written here would only drift).
> **This document itself takes no version number**: that
> repository's README is explicit that the version line follows the contract and the vectors, and that
> documents and tools are not the contract — they take no version number and produce no tag. Nor does this
> prose use RFC 2119 keywords: normative force lives in that repository's schemas and vectors, and that is
> where to look when deciding whether something is required.
>
> **协议版本。** 本协议**机器可校验的那部分**由契约仓的版本线钉住
> （`rain6fish/keelbase-contract`；**权威是它 `wire-schema-registry.json` 里的 `version`，不是本文件**
> ——去那里读；写在这里只会漂）。
> **本文档本身不占版本号**：契约仓 README 写明版本线只跟契约与向量走、**文档与工具不是契约**
> —— 不占版本号、不产生 tag。正文**也不使用 RFC 2119 关键词**：规范力在契约仓的 schema 与向量里，
> 判断某件事是不是「必须」，去那边看。
>
> **Where the tenant sits.** This document does **not** make the tenant a protocol identity: none of the three protocols it defines (audit chain, delegation token, risk levels) keys on it. What tenant isolation covers and what stays global is stated once in §4.6 and not repeated here.
>
> **租户处在什么位置。** 本文档**不把租户做成协议身份**：它定义的三条协议（审计链 / 委托 token / 风险分级）里没有任何一条以租户为键。租户隔离覆盖什么、什么是全局的，只在 §4.6 陈述一次，不在这里重复。

---

## 1. 协议三件套 / Protocol Suite

| # | 协议 | 解决的问题 | 核心语义 |
|---|---|---|---|
| 1 | **审计哈希链** | AI/操作审计篡改即断链（应用边界内）、可离线验证 | 每条记录 HMAC + `prev_hash` 链式绑定；verify 可验证完整性 |
| 2 | **委托 token** | 跨系统身份桥接（存量系统识别调用者） | 短期 JWT + audience 限定 + 统一身份映射键 |
| 3 | **工具风险分级** | AI 工具执行策略统一（读自动 / 写确认 / 阻断） | R0–R5 + riskStrategy → 执行策略 |

> 审计证据包（§2.5）是**审计哈希链的应用层导出**（链数据 + 合规摘要，离线可复核），不单列为第四协议。

---

## 2. 审计哈希链协议 / Audit Hash Chain

### 2.1 记录结构 / Record Schema

审计表（`ai_audit_logs` / `operation_audit_logs`）每记录含两列：

| 列 | 类型 | 语义 |
|---|---|---|
| `prev_hash` | varchar(64) NULL | 前一条记录的 `hash`；**首条（genesis）为 NULL** |
| `hash` | varchar(64) NULL | 本条内容 HMAC（SHA-256，hex 64 字符） |

### 2.2 哈希算法 / Hashing Algorithm

```
key            = AUDIT_HMAC_KEY                         # 当前签名密钥（64 hex，独立配置）
legacy         = HMAC-SHA256( "keelbase:audit-chain:v1", secret )   # 历史密钥派生（secret = ENCRYPTION_KEY || JWT_SECRET）
candidateKeys  = [ AUDIT_HMAC_KEY, AUDIT_HMAC_KEY_PREVIOUS, legacy ]  # 去重；current 签名、候选集验证
hash           = HMAC-SHA256( key, `${prevHash ?? 'genesis'}|${canonicalJSON(payload)}` )
```

- `prevHash` 为前一条 hash（hex）；**genesis 记录计算时用字面量 `'genesis'`**（DB 存 NULL）——与空串区分。
- 分隔符为单个竖线 `|`（`prevHash` + `|` + canonical）。payload 序列化见 2.3。
- **密钥域分离**：current 用独立 `AUDIT_HMAC_KEY`（64 hex）；legacy 以固定域字符串 `keelbase:audit-chain:v1` 作 HMAC key 对 secret 派生——与数据加密密钥隔离，无密钥者无法伪造合法链。
- **轮换**：`AUDIT_HMAC_KEY_PREVIOUS` 保留旧密钥；verify 用候选密钥集任一匹配即通过——换 key 后旧记录仍可验证，新记录用 current 签名。

### 2.3 Canonical Payload / Canonical JSON

写入与校验共用同一 payload，保证两端一致。**本规则是跨实现互操作契约**（任何语言须能据此实现，故不以「某语言的某函数」定义）——且**行为已冻结**：审计链既有 hash 依赖它，只描述、**不得改**。

记 **K** = `{ payload 的键 k | payload[k] !== undefined }`，按键名的 **UTF-16 code unit 升序**（ASCII 键等价字节序；Java `String.compareTo` 即同序）。序列化时**在每个对象层都以 K 作键白名单**：

1. **对象** → `{` + 对 K 中**存在于该对象**的键（按 K 序）输出 `"键":值`（`,` 分隔）+ `}`；对象中不在 K 的键**丢弃**（对象自身声明顺序无关）。
2. **数组** → `[` + 逐元素序列化（元素为对象时同样受 K 约束）+ `]`（`,` 分隔）。
3. **null** → `null`；**布尔** → `true` / `false`。
4. **字符串** → JSON 字符串（仅必需转义：`"`、`\`、控制字符 U+0000–U+001F）。
5. **数字** → 最短可往返十进制（等价 ECMAScript `Number::toString`）：`-0` → `0`；`|x| ≥ 1e21` 或 `0 < |x| < 1e-6` → 指数形（`d.ddde±NN`）；其余 → 十进制。
6. **undefined**：作为对象值时该键已在 K 中剔除（规则 1 不输出）；作为**数组元素**时序列化为 `null`。

- **排除 `id` 与 `createdAt`**（id 为自增、createdAt 由 DB 生成）；链式顺序由 `prevHash` 绑定。
- **与 JS 的关系**：以上规则**等价于** `JSON.stringify(payload, K)`（K 为排序后键数组）在 JS 引擎下的行为——之所以逐条写明，是因为契约不能以「某语言的某函数」定义。金样本 `specs/protocol/canonical-json-v1-vector.json` 逐条覆盖（排序 / undefined / unicode code-unit / 嵌套白名单 / 数组内对象过滤 / 数字边界 / 数组内 undefined→null）。

### 2.4 校验流程 / Verify Procedure

1. 按 **id 升序**遍历记录；
2. 对每条重算 `hash`，并核对 `prevHash` 等于上一条 `hash`；
3. 任一不匹配 → 断链（返回 1 基 `brokenIndex`）；全部匹配 → `valid=true`。

**篡改语义**：改业务字段 → 本条 hash 不匹配；改 hash → 下条 prevHash 不匹配；删 / 换序 → prevHash 连续性断裂。并发写极小概率分叉（两条同 prevHash），verify 标为断链。

**genesis 兼容**：迁移前历史记录 `hash/prev_hash` 为 NULL；verify 将**首个有 hash 的记录**作为新起点校验后续（历史段视为链前）。

### 2.5 审计证据包协议 / Audit Evidence Package

**定位**：审计哈希链（§2）的**应用层导出**——把链数据 + 合规摘要打包成可提交审计机构的证据，**离线机器可验证**（不依赖 KeelBase）。参考实现：`GET /audit/action-report/export` + `Server-NestJS/scripts/verify-evidence.mjs`。

**格式版本 / Format**

**Format progression (English).** `/1` is the base package (summary + hashChain + effectDiffs + chain + signature); `/2` adds the signed `compliance` section; `/3` is the first evidence root (authorization snapshot with `policy.revision` + Decision Evidence + AI audit chain rows + operation-audit chain rows + the side-effect row + the cross-chain root); `/4` adds a required signed `coverage`; `/5` is the package that adds a required signed `releaseReadings`; `/6` is the root that adds a required signed `targetStatusReadings`; `/7` is the current root export, adding a required signed `revokeState`; `/8` is the package whose `releaseReadings` entries also carry signed `warrant` / `applicability` / `resolvedAt`; `/9` is the current package export, adding a required signed `rowRoles` section (one entry per chain row, copying the recorded `triggerUserId` / `approverUserId` / `executorKind` as stored; `null` = not recorded on that row). `/3`–`/8` keep their historical bytes. For `/9`, the offline verifier also asserts that `rowRoles` covers `chain` exactly once — equal counts, unique `auditRowId` values, and the documented chain order — because a signature proves the projection was signed, not that it is complete.

`keelbase-audit-evidence/1`（基础：summary + hashChain + effectDiffs + chain + signature）；`keelbase-audit-evidence/2`（A-6 合规段 `compliance`，签名覆盖）；`keelbase-audit-evidence/3`（§internal.17 ① 证据根 AUDIT-ID——单动作跨链证据包：授权快照含 policy.revision + Decision Evidence + 同会话 AI 审计链行 + operation_audit 链行 + 副作用行 + root 跨链根锚 + v3 固定键序整包 HMAC，经 `GET /ai/governance/evidence-root/:resultType/:resultId` 导出）；`keelbase-audit-evidence/4`（= /3 的键 + **必填** `coverage` 覆盖声明，且 coverage 进整包签名——覆盖声明不能事后改写而不破签）；`keelbase-audit-evidence/5`（= /2 的键 + **必填且入签**的 `releaseReadings` 读数种类段，经 `GET /audit/action-report/export` 导出）；`keelbase-audit-evidence/6`（= /4 的键 + **必填且入签**的 `targetStatusReadings` 读数种类段——/6 现为证据根的历史版本）；`keelbase-audit-evidence/7`（= /6 的键 + **必填且入签**的 `revokeState` 撤销态段）；`keelbase-audit-evidence/8`（= /5 的包形状，`releaseReadings` 条目另带入签的 `warrant` / `applicability` / `resolvedAt`）；`keelbase-audit-evidence/9`（= /8 的包形状 + **必填且入签**的 `rowRoles` 段——每条链行一条，原样拷贝记录的 `triggerUserId` / `approverUserId` / `executorKind`，`null` 表示该行未记录）。格式号与证据根**共用**：当前 Action Report 证据包导出 `/9`（`GET /audit/action-report/export`），证据根导出 `/7`（`GET /ai/governance/evidence-root/:resultType/:resultId`）；`/8` 与 `/5` 是包的前几版、`/6` 是证据根的前一版，属历史。`verify-evidence.mjs` 接受 v1–v9（证据根为 `--key` 全量子链重算 + 副作用摘要 + 签名；包的 `/5` `/8` `/9` 签名覆盖 `releaseReadings`，`/9` 另覆盖 `rowRoles`）向后兼容。对 `/9`，验证器还断言 `rowRoles` 恰好覆盖 `chain` 一次 —— 行数相同、`auditRowId` 唯一、与文档写明的链序一致 —— 签名只证明投影被签过，不证明它完整。

**Authoritative format list.** The authoritative list is the schema set under `specs/protocol/schemas/` together with `wire-schema-registry.json`; this paragraph describes the historical progression and is not a closed enum.

**权威格式清单。** 权威清单是 `specs/protocol/schemas/` 下的 schema 集与 `wire-schema-registry.json`；本段描述历史演进，不是封闭枚举。

**结构 / Schema**：

| 字段 | 类型 | 语义 |
|---|---|---|
| `format` | string | 格式版本 |
| `exportedAt` | ISO 8601 | 导出时间 |
| `generator` | string | 生成工具标识（`keelbase-audit-export`） |
| `report` | object | ActionReport（summary / hashChain / byAction / byDay / samples / effectDiffs） |
| `compliance` | array(opt) | v2：samples 每条的业务摘要 + 责任链 + 授权依据（合规叙事） |
| `coverage` | object | v4：覆盖声明（必填；进入签字节）——这份证据包覆盖了什么、已知缺口 |
| `chain` | array | **全量链行**（见下）——离线重算的原始数据 |
| `signature` | string \| {hmac, sm2?} \| null | 证据包签名（见下）；当前导出为对象 `{hmac}`，配置 SM2 时为 `{hmac, sm2?}`；历史包允许裸字符串；未配密钥时为 null |

**chain 行 / Chain Row**：

| 字段 | 类型 | 语义 |
|---|---|---|
| `seq` | int | 链序号（1 起，沿 id 升序） |
| `id` | int | 审计记录 id |
| `prevHash` | string\|null | 前一条 hash；首条为 null（genesis） |
| `hash` | string | 本条 hash（64 hex，§2.2 算法） |
| `payload` | object | 链 payload（canonical 输入，§2.3）——离线重算用，必须与写入侧一致 |

**Signature / Signed bytes.** `signature.hmac = HMAC-SHA256(key, signedBytes)`, where `signedBytes` is the UTF-8 encoding of a plain JSON serialization with a fixed key order — not the §2.3 canonical form. For `/1`, `/2`, `/5` and `/8` the object is built in exactly this order: `summary, hashChain, effectDiffs, [compliance unless /1], chain, [releaseReadings if /5 or /8], exportedAt`; `summary`, `hashChain` and `effectDiffs` are read from `report.*`, and the `signature` segment is excluded. Do not sort or filter these keys: the order is part of the signed bytes and is frozen. `/8` uses the same construction as `/5` and differs only inside its `releaseReadings` entries. `key = AUDIT_HMAC_KEY || ENCRYPTION_KEY`. Evidence roots `/3` `/4` `/6` `/7` use a different key set; see `docs/evidence-root.spec.md` §3.

**签名 / 入签字节。** `signature.hmac = HMAC-SHA256(key, signedBytes)`；`signedBytes` 是**固定键序的普通 JSON 序列化**的 UTF-8 字节 —— 不是 §2.3 的规范形式。`/1`、`/2`、`/5`、`/8` 按以下顺序构造对象：`summary, hashChain, effectDiffs, [compliance，/1 除外], chain, [releaseReadings，仅 /5 或 /8], exportedAt`；其中 `summary`、`hashChain`、`effectDiffs` 取自 `report.*`，`signature` 段自身不参与。键**不排序、不过滤**：顺序就是入签字节的一部分，且已冻结。`/8` 与 `/5` 构造相同，只在 `releaseReadings` 条目内部不同。`key = AUDIT_HMAC_KEY || ENCRYPTION_KEY`。证据根 `/3` `/4` `/6` `/7` 用另一套键集，见 `docs/evidence-root.spec.md` §3。

**入签的读数种类段 / Signed reading-kind sections**：`/5` packages carry `releaseReadings` (one entry per release decision in `chain`, with the copied readings behind it), and `/6` evidence roots carry `targetStatusReadings` (the recorded target-status asks for the action's write key). Both sections are **inside the signed bytes**, so flipping a kind breaks the signature. Their sources remain off-chain (`releaseLookups` is excluded from `buildPayload`; `ai_target_status_lookups` is a separate table); what the signature attests is the exported copy. The format namespace is shared with the evidence root: the package moved on to `/8` and the evidence root to `/7`; `/5` and `/6` remain their earlier versions.

**入签的读数种类段**：`/5` 包带 `releaseReadings`（`chain` 中每条释放决定一条，附上它背后的拷贝读数），`/6` 证据根带 `targetStatusReadings`（该动作写键上已记录的目标状态询问）。两段都在**入签字节里**，故改一个种类即破签。来源仍是链外的（`releaseLookups` 不进 `buildPayload`；`ai_target_status_lookups` 是独立表）；签名背书的是导出包里的这份拷贝。格式号与证据根共用：包现为 `/8`、证据根现为 `/7`；`/5` 与 `/6` 是各自的前一版。

**离线验证 / Offline Verification**（独立实现，只依赖 §2 算法）：
- **无密钥**：结构验证——`seq` 连续 / `hash` 64 hex / `prevHash` 连续 / 首行 genesis。能检测**删行、换序、断链**。
- **`--key <AUDIT_HMAC_KEY>`**：全量重算每条 `payload` 的 hash（§2.2）+ 证据包验签。能检测**内容篡改**与导出后改动。
- 审计机构持有密钥或部署方提供 verify 报告即可独立复核（合规场景：等保 / 密评配合材料）。

**与 §2 的关系**：`chain` 行即审计链原始数据（id / prevHash / hash / payload），`payload` 复用 §2.3 canonicalJSON——证据包是链的**可导出、可离线复核的应用层**，不引入新算法。

### 2.6 链尾锚 / Chain-tail Anchor

**定位**：审计哈希链（§2）的**链尾承诺**。链只能证明**内部连续性**——被截断的链仍是合法前缀，`verify` 答不出「末尾本来还有没有」。契约仓 v1.22.0 为此新增 wire 对象 `audit-chain-anchor` v1；语义与边界见 [hs11-audit-chain.spec.md](../hs11-audit-chain.spec.md) §6.1。

**记录**：在 `observedAt` 这一刻，对 `aiAudit` 与 `operationAudit` 两条链各记 `rows`（`hash IS NOT NULL` 的已入链行数）、`lastId`、`lastHash`；`rootDigest` 覆盖 `{period, date, observedAt, chains}`，由 SM2 签名。`observedAt` 在签名内（否则「哪一刻」可被挪动），`publishedAt` 在签名外（与证据包锚一致）。

**边界**：只覆盖这两条链，副作用链不在范围内；只数已入链的行（`hash IS NULL` 的遗留行不可见）；`observedAt` 之后的写入要等下一次锚；产出方读的是同一个库，故证明的是「那一刻链看起来如此」，不是「那一刻链是对的」。发布到信任域之外是部署方义务——自持锚是空心承诺。

**校验**：读者把当前链与签名过的链尾对照，结论是**封闭六态**（取值与含义以契约仓 `audit-chain-anchor-v1-vector.json` 为准）：`ok`（原样还在）/ `empty`（锚定时未入链、现在仍没有；锚定时为空、之后有行算 `grew`）/ `grew`（锚后新增，不是删除）/ `tail-missing` / `last-row-changed` / `tail-replaced`。域外第三方可只用公钥离线验签（`Server-NestJS` 下 `npm run verify:chain-anchor -- <file> --public-key <hex>`）。

---

## 3. 委托 token 协议 / Delegation Token

### 3.1 格式 / Format

JWT（**HS256**），用共享密钥 `DELEGATION_SECRET` 签名（缺省回退 `JWT_SECRET`，生产应独立配置）。短时效 + audience 限定。

### 3.2 Claims 表 / Claim Semantics

| Claim | 类型 | 语义 |
|---|---|---|
| `sub` | string | **统一身份映射键**：OIDC subject 或 `local:<userId>`（KeelBase 本地用户前缀） |
| `oidcSub` | string(opt) | OIDC subject（统一身份源映射键）；无 OIDC 时为 `local:<userId>` |
| `aud` | string | **目标系统 audience**（如 `legacy-erp`）；格式 `/^[\w.:-]{1,64}$/` |
| `iss` | string | `keelbase` |
| `iat` / `exp` | number | 签发 / 过期（默认 TTL 300s，合法范围 60–3600s） |

### 3.3 验签流程 / Verification

1. 用共享 `DELEGATION_SECRET` 验签（HS256）；
2. 校验 `aud` 等于目标系统标识（防跨系统冒用）；
3. 校验 `exp` 未过期；
4. 用 `sub`（`oidcSub` 或 `local:<userId>`）**映射本地用户**——映射后按用户自身权限判断，**委托 token 不做提权**。

---

## 4. 工具风险分级协议 / Tool Risk Levels

### 4.1 分级表 / Level Semantics

| 级 | 含义 | riskStrategy | 执行策略 |
|---|---|---|---|
| R0 | Informational | `auto` | 自动执行 |
| R1 | Read | `auto` | 自动执行（读） |
| R2 | Low-risk Write | `policy` | 治理策略决定 |
| R3 | Business-sensitive Write | `confirmation` | **需人工确认**（不确认不执行） |
| R4 | High-impact Action | `human_approval` | **双人审批**（operator ≠ approver） |
| R5 | Irreversible / External Action | `block` | **阻断**（不进确认/执行） |

### 4.2 派生规则 / Derivation

显式声明的 `riskLevel` 优先；未声明时按写语义派生：`requiresConfirmation` 写工具 → **R3**；其余（读）→ **R1**。

### 4.3 与治理管线映射 / Governance Pipeline

```
工具调用 → 风险级（R0-R5）
  → R5 阻断（risk_policy）
  → 治理策略：启用开关 → 角色白名单（实时查库）
  → 数据范围（本人/组织）
  → R3/R4 触发确认（R4 双人审批）→ 批准后执行
  → 副作用登记（可撤销）→ 审计哈希链 + 决策轨迹
```

### 4.4 MCP 工具声明治理扩展 / MCP Tool Declaration Governance Extension

**目的**：让治理契约跨 MCP 生态可读——任何 MCP 客户端（Agent Framework / Gateway / 工具注册表）在 `tools/list` 即可看到每个工具的风险级与执行策略，从而按治理策略编排。KeelBase 对外 MCP 出口（HS-10）与接入外部 MCP server 的网关（Secure MCP Gateway）共用同一套声明语义。

**KeelBase 出口声明格式**（每个工具的 MCP Tool 对象；SDK `ToolSchema` 无 passthrough，自定义字段必须走标准扩展槽）：

```json
{
  "name": "create_followup_task",
  "description": "...",
  "inputSchema": { "type": "object", "properties": {} },
  "annotations": { "readOnlyHint": false, "destructiveHint": false },
  "_meta": {
    "keelbase": {
      "riskLevel": "R3",
      "riskStrategy": "confirmation",
      "requiresConfirmation": true
    }
  }
}
```

**字段语义 / Field Semantics**：

| 字段 | 类型 | 语义 |
|---|---|---|
| `annotations.readOnlyHint` | boolean | R0–R2（自动/读）→ `true`；R3–R5 → `false`（MCP 标准 hint，粗粒度） |
| `annotations.destructiveHint` | boolean | 仅 R5（不可逆/外部动作）→ `true`；其余 → `false`（R3/R4 为 additive 写，标注非破坏性；权威值以 `_meta.keelbase.riskLevel` 为准） |
| `_meta.keelbase.riskLevel` | string | **权威值**：R0–R5（§4.1 分级表） |
| `_meta.keelbase.riskStrategy` | string | `auto` / `policy` / `confirmation` / `human_approval` / `block`（§4.1） |
| `_meta.keelbase.requiresConfirmation` | boolean | 是否需人工确认（R3/R4） |

**实现要求**：对齐本协议的实现将工具暴露为 MCP server 时，应在 `_meta.keelbase` 携带上述三项（`annotations` 为可选的 MCP 标准提示）；消费外部 MCP server 工具时，若对方声明了 `_meta.keelbase` 或等价风险级，应以其门控；未声明则按 §4.2 派生规则判定（写 → R3，读 → R1）。

### 4.5 治理 sidecar 零代码接入协议 / Sidecar Zero-code Adoption

**定位**（治理能力 2.0 嵌入广度）：业务系统**不改代码**把 AI 调用接进治理——唯一改动 = 把 LLM base URL 指向 sidecar。sidecar 拦截 → 上报治理台审计 + 转发真实 LLM + 工具门控。参考实现：`Server-NestJS/src/governance-sidecar/` + [「30 分钟接入验证」](../manual/adoption-30min.md)。

**端点 / Endpoints**（业务系统 → sidecar；sidecar 默认端口 3200）：

| 端点 | 语义 |
|---|---|
| `POST /v1/chat/completions` | OpenAI 兼容转发（业务系统 LLM 调用原样转发真实上游）+ 上报治理台审计（source=sidecar）+ 工具门控（S-2） |
| `POST /v1/confirmations/:token` | 确认决策：`approve` → 返回含原 `tool_calls` 的响应；`reject` → 返回拒绝响应 |
| `POST /v1/policy` | 接收治理台策略推送（B2，服务身份 `x-api-key` = `GOVERNANCE_API_KEY`），实时覆盖门控策略 |
| `POST /v1/confirmations` | 待确认列表（诊断，服务身份） |

**用户归因**：`x-user-id` 请求头（业务系统可选传；缺省 `sidecar`）——审计归因到调用者。

**门控语义**（对齐 §4.3，在 sidecar 落点）：
- **R5** → `block`：剥离 `tool_calls`，注入阻断说明（该操作被安全策略阻断）。
- **R3/R4** → `confirm`（hold-and-release）：剥离 `tool_calls`，在 `message.confirmation` 携带 `{ token, tools }`；业务系统 `POST /v1/confirmations/:token` 批准后取回**原响应**（含 tool_calls）执行，拒绝则返回拒绝说明。
- **R0-R2** → `auto`：原样放行。
- 策略覆盖：`enabled=false` → block；`requiresConfirmation=true` → confirm（覆盖 R0-R2）；`SIDECAR_TOOLS` 未登记工具用默认风险级（`SIDECAR_DEFAULT_TOOL_RISK`，缺省 R1）。

**审计上报**：每条 chat（请求/响应）与每次工具调用决策（`tool_call`）落治理台审计（`source=sidecar`），含请求摘要（首条 user 内容前 60 字符）、tokens、耗时、门控决策（risk + decision）——入同一哈希链。

**服务身份**：sidecar → 治理台用 `GOVERNANCE_API_KEY`（`x-api-key`）；治理台 → sidecar 策略推送同密钥校验——防未授权篡改策略/枚举确认。

**与 §5 的关系**：sidecar 是「零代码接入」的渠道实现；接入方业务系统本身不实现协议（透明代理），sidecar 作为治理体系的接入端点对齐本协议。

### 4.6 确认生命周期 / Confirmation Lifecycle

R3/R4 写操作的确认是一个**显式状态机**（跨 Runtime 冻结；机器语料 `specs/protocol/confirmation-lifecycle-v2-vector.json`，v1 冻结文本保留在 `confirmation-lifecycle-v1-vector.json` 作历史）：

```text
pending ──approve(owner, in_band | out_of_band)──▶ approved
   │
   ├──── decline(owner, in_band | out_of_band) ──▶ declined
   │
   ├──── wait_ttl_elapsed(sys) ─────────────────▶ pending   （只结束等待，行仍在）
   │
   └──── offline_ttl_elapsed(sys) ──────────────▶ timeout
```

- **状态**（`ai_confirmation_requests.status`）：`pending`（初始）→ `approved` / `declined` / `timeout`（终态）；v2 不新增状态值。
- **决策 outcome**（SSE `confirmation_decision`）：`approve` / `decline` / `timeout`；`reject` 为 v1 遗留词，服务端归一为 `decline`。
- **守卫**：仅 **owner** 可 resolve；未知 token / 非 owner 的 resolve **不改变状态**（pending 保留，可被本人继续确认）。离线（`out_of_band`，对话之外）裁决同样只有 owner 本人可做：行已非 pending 的重放是**幂等空操作**，绝不二次执行工具；已过离线窗口的裁决拒绝且不改状态（该行随后由清扫任务转 `timeout`）。
- **TTL（v2 双窗口）**：**对话内等待**默认 **60s**，到期**只结束等待、状态仍 `pending`**；**离线待办**默认 **24h**（86400s），到期才自动 `timeout` + 落库，防 pending 泄漏。协议只钉默认值与语义，覆盖入口由各 runtime 自定：`Server-NestJS` 经 Settings `confirmation_ttl_seconds` / `confirmation_offline_ttl_seconds` 配置；Java 侧（`KeelBase-java-starter`）的对话等待窗口走 `keelbase.chat.stream-wait-ms`，离线窗口取默认值。
- **run 级（KB-5）**：一次授权 = 一计划批（`kind=run` 行）；run 级 decision 关卡先于逐条，`decline` 整批跳过。
- **Tenant and the confirmation chain.** The chain has **no tenant axis**: a confirmation row carries one actor — the user who requested it — and the frozen guard is about that actor alone. Where a host has tenants, an administrator's pending queue is an **audit surface** and lists pending confirmations created in other tenants; **seeing a card is not authority to decide it**. A decision on a confirmation created in another tenant (approve, retry-execution, revoke) is refused before any business row is written, and that refusal belongs to the **host guard** — this protocol does not guarantee it. Audit attribution is read as one stored column plus two derivations: the host operation log stores the acting tenant; the AI audit ledger and the operation audit ledger carry no tenant column and are attributed through their `user_id`.
- **租户与确认链。** 确认链**没有租户轴**：一条确认行只有一个动作人 —— 发起它的那个用户，冻结的守卫也只关于这个动作人。宿主若带租户，管理员的待决队列是**审计面**，会列出其他租户创建的待决确认；**看得见一张卡，不等于有权决定它**。对别的租户创建的确认动手（批准 / 重跑执行 / 撤销），一律在写任何业务行之前被拒绝，而这个拒绝属于**宿主守卫** —— 本协议不保证它。审计归属按一真列 + 两派生读：宿主操作日志记行动租户；AI 审计账本与操作审计账本没有租户列，按 `user_id` 派生。

---

## 5. 兼容实现清单 / Compatible Implementations

**兼容含义**：实现对三大协议（审计链 / 委托 token / 风险分级）中任一协议的算法、格式、语义与本文档一致，即可与 KeelBase 治理体系互操作——进同一审计链、识别同一委托身份、按同一风险策略门控。清单随实现演进维护；新增实现按 §2–§4 对齐后在此登记（✅=对齐，🔶=部分对齐，⬜=待续）。

| 实现 | 语言/形态 | 审计哈希链 | 委托 token | 工具风险分级 | 说明 |
|---|---|---|---|---|---|
| **Server-NestJS**（参考实现） | TypeScript / NestJS | ✅ HS-11 全链 + verify | ✅ 签发 + 验签（ai-bridge §5） | ✅ R0–R5 + 门控/确认/审批（HS-9/R4） | 治理体系权威实现（src/ai、src/auth、src/ai/governance-bridge）；**conformance 日期：2027-01-01**（`verify-protocol-conformance.mjs` 语料驱动复算 103/103） |
| **KeelBase-java-starter** | Java / Spring Boot | 🔶 补偿脚手架幂等账本 + 审计上报（扩展中） | ✅ `DelegationAuthFilter`（HS256 + aud/iss/exp，fail-open + 保护路径 fail-closed） | ✅ `@KeelbaseTool` 类型/风险级口径对齐生成器 | 存量 Java 系统接入层（✅ Maven Central 已发布，v0.2.0）；**conformance 日期：未记录** —— 该实现的合规来自重实现自认证，仓内无向量语料引用（`delegation-token-v1-vector` / `risk-level-v1` 在 `.java/.mjs/.yml/.xml` 上 0 命中），也没有带日期的 §2.2/§2.3/§3/§4 等价复算记录；此字段待按其自身实现跑一遍后补上，**不是不适用** |
| **governance-sidecar** | TypeScript / 独立服务 | ✅ 审计上报治理台（source=sidecar，落治理库链，含工具调用决策） | —（服务身份 `GOVERNANCE_API_KEY`，非委托 token） | ✅ S-2 工具门控/确认/策略应用（§4.3 R5 阻断 / R3-R4 hold-and-release / 策略覆盖） | 零代码接入：业务系统 LLM base URL → sidecar → 治理台 |
| **Secure MCP Gateway** | TypeScript / NestJS | ✅ 每次调用落 AI 审计（provider=mcp 归因） | —（调用者 JWT 身份） | ✅ 工具声明 riskLevel/riskStrategy（A2）+ **§4.4 MCP 声明扩展**（annotations + `_meta.keelbase`）+ 写需确认不自动执行 | MCP 出口，以调用者身份过治理管线 |
| **headless API** | TypeScript / NestJS | ✅ 复用 Agent 审计（key 归属用户身份） | —（API Key 身份，归属 owner 用户） | ✅ 复用 Agent 工具门控（HS-4） | 第三方集成入口（x-api-key 认证） |

**对齐路径**：新实现者按 §2–§4 逐条对齐后在此登记；**合规分层与判据见 [conformance-profile.md](conformance-profile.md)**（Core 底线 / Full = Java Phase-1 最低 / Extended）；可运行 [「30 分钟接入验证」](../manual/adoption-30min.md)（`verify-governance-adoption.mjs`）验收接入闭环。

> **版本更正（2026-12-29）**：上表 `KeelBase-java-starter` 一行的发布版本由 `0.1.2` 更正为 `v0.2.0`；依据 = 该仓 `pom.xml:9`（`0.2.0`）与发布 tag `v0.2.0`（2026-10-31，Maven Central 已发布）。

> **conformance 日期（2027-01-01 补）**：`conformance-profile.md` 的注册段要求「通过后在 §5 兼容清单登记（附 conformance 日期）」，而本表此前**没有一处带日期**。现逐个补齐：`Server-NestJS` 参考实现 = **2027-01-01**（`verify-protocol-conformance.mjs` 语料驱动复算 **103/103**，2027-01-01 20:11 本机实跑，报告 `Server-NestJS/reports/protocol-conformance-2027-01-01T12-11-01-908Z.md`；**§5.1 正文写的 43/43 是 2026-11-20 的旧断言数，已被本行取代**）；`KeelBase-java-starter` = **未记录**——该实现的合规靠**重实现自认证**，不消费契约向量语料（`delegation-token-v1-vector` / `conformance` / `risk-level-v1` 在其仓 `*.java`、`*.mjs`、`*.yml`、`*.xml` 上 0 命中，2027-01-01 复读，仓内 `pom.xml` = `0.2.0`），故本字段暂无可填日期；要补须先按其自身实现对 §2.2 / §2.3 / §3 / §4 跑一遍等价复算并留读数。**外围缺口如实记**：`governance-sidecar`、`Secure MCP Gateway`、`headless API` 三行同样未记日期，本次不代为补填。

> **日期以复跑为准（2027-01-01 同日）**：上一条并列记录写 **2026-11-20 / 43/43**，那是当时的真实读数，不是伪造；同日复跑同一脚本时套件已扩到 103 条、得 **103/103**，故本表 `Server-NestJS` 行的 conformance 日期取 **2027-01-01**。两条读数都真，只是后者更新。

### 5.1 认证 / Certification

**协议合规认证套件（治理能力 2.1 / A1 / CE-1）**：三协议语义以 **`specs/protocol/*-vector.json` 机器语料**锁定——`canonical-json-v1-vector.json`（金样本，含 nested/unicode 边界，§2.3 语义以此为准）/ `audit-hash-v1-vector.json` / `delegation-token-v1-vector.json` / `risk-level-v1-vector.json`，由 `Server-NestJS/scripts/generate-protocol-vectors.mjs` 生成（算法取自契约仓单源，实证优先），`--check` 漂移门禁入 CI。`Server-NestJS/specs/protocol/runner/verify-protocol-conformance.mjs`（契约仓）从同目录 `lib/protocol-algorithms.mjs` 单源 import 独立实现、以语料驱动复现三大协议——canonicalJSON/hash/链校验（§2）、委托 token HS256 验签（§3）、风险分级派生（§4）；篡改 payload / 断链 / aud 不匹配 / 过期 / 签名篡改均必须拒绝，输出机器可读报告（`reports/protocol-conformance-<ts>.json`）。生产实现（`src/common/audit-chain`）由 `audit-chain.reproduce.spec.ts` 跑同一语料，锁「契约参考算法 = 金样本 = 生产实现」三方一致（单源规则机器强制）。

**用法**：`node Server-NestJS/specs/protocol/runner/verify-protocol-conformance.mjs`（确定性、无服务依赖，可 CI）；语义变更先 `node scripts/generate-protocol-vectors.mjs` 升语料版本再改实现（CE-1 L3）。参考实现当前 **43/43 通过**（2026-11-20，语料驱动）。〔2027-01-01 复跑：**103/103 通过**（同一脚本，本机实跑，报告 `Server-NestJS/reports/protocol-conformance-2027-01-01T12-11-01-908Z.md`），断言数此后已增到 103；上文 43/43 是 2026-11-20 时点读数，原文保留。〕**合规分层（Core / Full / Extended）+ 语言中性 runner 判据 + wire 约定（含时间格式）= [conformance-profile.md](conformance-profile.md)**。

**wire 对象 Schema v1 冻结（CE-1，`Server-NestJS/specs/protocol/schemas/v1/`）**：tool 定义 / SSE 事件 / confirmation request·decision / trace step / side-effect·revoke / audit payload（v1·v2·v3·v4）/ 证据包 /1·2·3·4 / 治理策略 / 委托 token claims 各一份 JSON Schema（固化当前形状，含枚举冻结；来源锚见各 schema description）。`wire-schema-registry.json` 登记对象→schema→已提交样例；`wire-schema.spec.ts`（jest，入 `test` job 与 release-gate `Trust(CE-1 …)`）强制「schema 可解析 + 每样例过 schema + 对象清单冻结」——wire 形状增删必须先升 v2（同 CE-1 L3 / C-1 纪律）再改代码。**语义变更评审清单**见 [docs/manual/semantic-change-checklist.md](../manual/semantic-change-checklist.md)；**对外术语单一真源闸** = `Server-NestJS/scripts/check-protocol-language.mjs`（词表 [docs/manual/product-language.md](../manual/product-language.md)，CI job `terminology-guard`）。

**第三方自认证**：声明兼容本协议的实现（java-starter / sidecar / 新实现）可用同一套算法与语料复现——以自身实现复算 §2.2 hash、§3 委托 token 验签、§4 风险派生，与 `specs/protocol` 语料（canonical 金样本含嵌套边界）比对一致即视为通过；通过后在 §5 兼容清单登记并附 conformance 报告日期。

**审计证据包离线验证（A2，治理能力 2.3）**：证据包格式见 **§2.5 审计证据包协议**（`keelbase-audit-evidence/1|2|3|4`）。`Server-NestJS/scripts/verify-evidence.mjs` 独立验证导出的证据包（`GET /audit/action-report/export`）——无密钥验链结构（删行/换序/断链），`--key <AUDIT_HMAC_KEY>` 全量重算每条 payload + 证据包验签（内容篡改检测）。审计机构不依赖 KeelBase 即可复核（见 [compliance-mapping](../manual/compliance-mapping.md)）。

**治理策略实时推送（B2，治理能力 2.2）**：sidecar 启动时向治理台注册回调（`SIDECAR_CALLBACK_URL`，`POST /external/governance/sidecars/register`）；策略变更（apply-preset / PUT policy）后治理台向已注册 sidecar 实时推送（`POST {cb}/v1/policy`，服务身份），秒级生效；60s 轮询保留作兜底（推送失败 / sidecar 重启 / 漏注册）。

---

## 6. 相关 / Related

- [hs11-audit-chain.spec.md](../hs11-audit-chain.spec.md) · [hs9-governance-policy.spec.md](../hs9-governance-policy.spec.md) · [hs10-mcp-adapter.spec.md](../hs10-mcp-adapter.spec.md)
- [ai-bridge.md](../manual/ai-bridge.md)（§5 委托身份）· [governance-capability.md](../governance-capability.md) · [governance-deploy.md](../manual/governance-deploy.md)
