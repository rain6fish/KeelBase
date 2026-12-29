# KeelBase family — single source / KeelBase 家族——唯一来源

> **This file is the single source for the "KeelBase family" section.** The matching section in each
> repository's README is generated from the two marked regions below by
> [`scripts/sync-family-block.mjs`](../scripts/sync-family-block.mjs) — **edit here, not there.**
> Run `node scripts/sync-family-block.mjs` to propagate, or `--check` to verify without writing.
>
> **本文件是「KeelBase 家族」段的唯一来源。** 各仓 README 里的同名段由
> [`scripts/sync-family-block.mjs`](../scripts/sync-family-block.mjs) 从下面两个标记区推出——
> **不要手改 README 里那一段**，改这里。跑 `node scripts/sync-family-block.mjs` 推送，
> 加 `--check` 只校验不写。

## Why one family / 为什么是一个家族

KeelBase is not a set of parallel products but **one protocol with several implementations and
hosts**. The contract repository defines the protocol semantics — the wire schemas, the
language-neutral conformance vectors, and the single version line they share. Two runtimes consume
that same contract **in parallel**: neither is a translation of the other. The bridge wires
**existing** Java/Spring systems in; the host adapter adds the governance layer to a mature
enterprise platform. Keeping those two apart — *connecting an existing system* versus *adding a
governance layer to a platform* — is the key to reading this family.

Above the platform sits the **delivery kit**: an AI-agent-driven toolchain that turns a customer
requirement interview into a Business Spec, a gated project skeleton and a delivery package. It
consumes the platform read-only and adds no second runtime.

KeelBase 不是几个并列的产品，而是**一套协议 + 多个实现 + 多种宿主**。契约仓定义协议语义——
线缆 schema、语言无关的一致性向量、以及两者共用的那一条版本线。两个 runtime **平行**消费同一份
契约：谁也不是谁的翻译版。桥接层负责把**存量** Java/Spring 系统接进来；宿主适配层把治理层加到成熟的
企业平台上。分清这两件事——*接入存量系统* 与 *给平台加治理层*——是读懂这个家族的钥匙。

平台之上是**交付工具链**：AI Agent 主导，把客户需求访谈变成 Business Spec、受门禁约束的工程骨架
与交付包。它只读地消费平台，不新增第二个 runtime。

## Maintenance rules / 维护约定

1. **The marked regions are the only thing that is synced.** Everything outside them in this file is
   for the reader, not for the READMEs.
   **只有标记区内的内容会被同步。** 本文件里标记区之外的部分是给人读的，不进 README。
2. **Only absolute URLs inside the block.** In particular, no relative links: `check-readme-parity.mjs`
   compares the *relative* link sets of `README.md` and `README.zh-CN.md`, so a relative link that
   exists in the English block but not the Chinese one would fail a gate for no reason.
   **块内只允许绝对 URL。** 尤其是不能有相对链接：`check-readme-parity.mjs` 比对
   `README.md` 与 `README.zh-CN.md` 的**相对**链接集合，英文块里有、中文块里没有的相对链接
   会平白撞红一道门禁。
3. **The `sha256:` stamp on each BEGIN line is the content hash**, computed over the LF-normalised
   region body. It is what lets each repository self-check without the sibling checkouts and without
   network access. It is written by the sync script — never hand-edit it.
   **每行 BEGIN 上的 `sha256:` 戳是内容哈希**，按 LF 归一化后的区内容计算。它让各仓不依赖兄弟
   检出、不联网即可自检。由同步脚本写入——**不要手改**。
4. **No per-repository substitutions.** Deliberately there is no "you are here" marker: the README is
   already the repository's own page. Anything per-repository would break byte-identity.
   **不做按仓替换。** 刻意没有「你在哪」标记：README 本身就是那个仓的页面。任何按仓变量都会破坏逐字节一致。

---

<!-- BEGIN keelbase-family:en sha256:ca57c28188c40a9374acfd016aadea0193f5429af13d620cd5a59757eb5bdf3b -->
## 🧬 The KeelBase family

<p align="center">
  <img src="https://raw.githubusercontent.com/rain6fish/KeelBase/main/docs/branding/keelbase-family-en.svg" alt="The KeelBase family — a delivery kit, a host adapter, two runtimes that are peers, the bridge, and the contract all of them consume" width="880">
</p>

> KeelBase is **one protocol with several implementations and hosts** — not a set of competing
> products. The contract is the source of truth; runtimes and hosts consume it, and none of them
> owns it. On top of them sits the private delivery kit that carries the same protocol into
> customer projects. Every public repository here is **Apache-2.0**.

```text
  delivery kit    KeelBase-Delivery-Kit (KDK, private)
                  └ AI-agent-driven engineering and delivery toolchain — Business Spec in, gated project out

  host adapters   KeelBase-Vue-Pro
                  └ governance added to a mature enterprise platform (yudao)

  runtimes        KeelBase (TypeScript)   ·   KeelBase4J (Java / Spring)
                  └ two carriers of the same protocol — peers, not translations

  bridge          KeelBase-java-starter
                  └ wire an existing Java/Spring system in as governed AI tools

  contract        keelbase-contract
                  └ wire schemas + conformance vectors + the version line they share
```

| Repository | Role | Stack | Status |
|---|---|---|---|
| [`KeelBase`](https://github.com/rain6fish/KeelBase) | Reference implementation · product documentation · demo | TypeScript · NestJS · Vue · Flutter | active |
| [`KeelBase4J`](https://github.com/rain6fish/KeelBase4J) | The Java carrier of the same protocol | Java 17 · Spring Boot | active |
| [`KeelBase-java-starter`](https://github.com/rain6fish/KeelBase-java-starter) | Wire an existing Java/Spring system in as governed AI tools | Maven · Gradle | v0.2.0 |
| [`KeelBase-Vue-Pro`](https://github.com/rain6fish/KeelBase-Vue-Pro) | Host adapter — the governance layer on a yudao platform | Java · Vue 3 | active |
| [`keelbase-contract`](https://github.com/rain6fish/keelbase-contract) | The protocol itself — schemas, vectors, the version line | JSON Schema | v1.x |
| `KeelBase-Delivery-Kit` (KDK) | AI-agent-driven engineering and delivery toolchain — private | Node.js · Vue 3 · Electron | v0.1 |

**Where to start** — see it run: [`KeelBase`](https://github.com/rain6fish/KeelBase) (60-second
Docker) · make an existing Java system AI-capable:
[`KeelBase-java-starter`](https://github.com/rain6fish/KeelBase-java-starter) · you already run yudao:
[`KeelBase-Vue-Pro`](https://github.com/rain6fish/KeelBase-Vue-Pro) · implement the protocol:
[`keelbase-contract`](https://github.com/rain6fish/keelbase-contract).

**Read the series** — the long-form essays behind these decisions, on AI execution governance and
AI audit evidence: [keelbase.hashnode.dev](https://keelbase.hashnode.dev/).

Which contract version each runtime answers for is maintained **once**, in the main repository — see
[Compatibility](https://github.com/rain6fish/KeelBase#-compatibility). It is not duplicated here.
<!-- END keelbase-family:en -->

<!-- BEGIN keelbase-family:zh sha256:9ea51d5f3c30ce76bd094ed6c2497f8fc108d1a297732ef948e6ca08fe06a9a9 -->
## 🧬 KeelBase 家族

<p align="center">
  <img src="https://raw.githubusercontent.com/rain6fish/KeelBase/main/docs/branding/keelbase-family-zh.svg" alt="KeelBase 家族架构图——交付工具链、宿主适配、两个互为平行的 runtime、桥接，以及它们共同消费的契约" width="880">
</p>

> KeelBase 是**一套协议、多个实现与多种宿主**——不是几个互相竞争的产品。契约是唯一真源，
> 各 runtime 与各宿主消费它，**谁也不拥有它**。在这之上是私有交付工具链，把同一套协议带进
> 客户项目。这里每个公开仓都是 **Apache-2.0**。

```text
  交付工具链 KeelBase-Delivery-Kit（KDK，私有）
             └ AI Agent 主导的研发与交付工具链——从 Business Spec 到受门禁约束的工程骨架

  宿主适配   KeelBase-Vue-Pro
             └ 在成熟企业平台上补治理层（芋道）

  runtime    KeelBase（TypeScript）  ·  KeelBase4J（Java / Spring）
             └ 同一协议的两个载体——互为平行，不是翻译关系

  桥接       KeelBase-java-starter
             └ 把存量 Java/Spring 系统接成受治理的 AI 工具

  契约       keelbase-contract
             └ 线缆 schema + 一致性向量 + 两者共用的版本线
```

| 仓 | 角色 | 技术栈 | 状态 |
|---|---|---|---|
| [`KeelBase`](https://github.com/rain6fish/KeelBase) | 参考实现 · 产品文档 · 演示 | TypeScript · NestJS · Vue · Flutter | 活跃 |
| [`KeelBase4J`](https://github.com/rain6fish/KeelBase4J) | 同一协议的 Java 载体 | Java 17 · Spring Boot | 活跃 |
| [`KeelBase-java-starter`](https://github.com/rain6fish/KeelBase-java-starter) | 把存量 Java/Spring 系统接成受治理的 AI 工具 | Maven · Gradle | v0.2.0 |
| [`KeelBase-Vue-Pro`](https://github.com/rain6fish/KeelBase-Vue-Pro) | 宿主适配——芋道平台上的治理层 | Java · Vue 3 | 活跃 |
| [`keelbase-contract`](https://github.com/rain6fish/keelbase-contract) | 协议本体——schema、向量、版本线 | JSON Schema | v1.x |
| `KeelBase-Delivery-Kit`（KDK） | AI Agent 主导的研发与交付工具链——私有仓 | Node.js · Vue 3 · Electron | v0.1（私有） |

**从哪里开始** —— 想看它跑起来：[`KeelBase`](https://github.com/rain6fish/KeelBase)（60 秒
Docker）· 想让存量 Java 系统具备 AI 能力：
[`KeelBase-java-starter`](https://github.com/rain6fish/KeelBase-java-starter) · 你已经在用芋道：
[`KeelBase-Vue-Pro`](https://github.com/rain6fish/KeelBase-Vue-Pro) · 想实现这个协议：
[`keelbase-contract`](https://github.com/rain6fish/keelbase-contract)。

**系列长文** —— 这些决定背后的长文，分「AI 执行治理」「AI 审计证据」两条线：
[知乎文集](https://www.zhihu.com/people/56-10-10-68/posts)。

每个 runtime 对着哪一版契约应答，**只在主仓维护一处**——见
[兼容矩阵](https://github.com/rain6fish/KeelBase/blob/main/README.zh-CN.md#-兼容矩阵)。此处不重复。
<!-- END keelbase-family:zh -->

> **版本更正（2026-12-29）**：家族表中 `KeelBase-java-starter` 的状态由 `0.1.x` 更正为 `v0.2.0`；依据 = 该仓 `pom.xml:9`（`0.2.0`）与发布 tag `v0.2.0`（2026-10-31，Maven Central 已发布）。
