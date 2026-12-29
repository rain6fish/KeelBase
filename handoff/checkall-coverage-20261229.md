# `check:all` 实际覆盖面盘点（2026-12-29）

仓：`D:/Rain6fish/KeelBase`（主仓，NestJS）· 只读分析，未改任何检查脚本，未跑 `check:all`。

## 0. 结论先行

- `check:all` 共串 **38 步**：35 道根包 `check:*`（排除 `check:all` 自身、`check:tag-lineage`、`check:ci-jobs`）+ `spec:check` + 2 道 Server-NestJS 的（`conformance`、`check:audit-sources`）。
- **确认空转：0 项**。没有发现「扫到的对象全在豁免/基线里、于是必然绿」这种 KDK 式分布。
- **可能空转：9 项**（触发条件都写清，见 §3）。多数是「目录/文件缺席时静默跳过」「解析出 0 条也不设下限」「增量窗口为空即绿」三类。
- 其余 **29 项判为真检查**：要么扫固定清单（缺文件即红），要么显式设了「零命中即失败」的下限，要么是「无法核验即判红」。
- 另一类弱点不算空转但值得记账：`check:gates-wired` 的「已接线」判据是「脚本文本在 workflow 里出现过」，不是「有一条 `run:` 调用它」（见 §4）。

判定口径：**空转** = 在一次正常运行里，检查本应看的对象一个都没看到，却仍然打印通过。

## 1. `check:all` 是怎么组装的

- `scripts/check-all.mjs:54` → `coveredNames(pkg, { exclude: GATE_EXCLUDED })`；`:57-60` 拼步骤。
- `scripts/gate-coverage.mjs:112-117` `coveredNames`：所有 `check:*`，去掉自身与 `GATE_EXCLUDED`，再加 `spec:check`。
- `scripts/gate-coverage.mjs:59` `RELEASE_ONLY = {check:tag-lineage}`（只在 tag 推送上有意义）；`:75` `ON_DEMAND = {check:ci-jobs}`（要 `gh` + 网络，按名手调）。
- `scripts/gate-coverage.mjs:100-103` `EXTRA_STEPS`：`Server-NestJS` 的 `conformance` 与 `check:audit-sources`（住在子包，故不在根 `check:*` 族里）。
- 每步执行方式：`npm run --silent <script>`，cwd 按步骤给（`check-all.mjs:58-59`）。
- 「本门未覆盖」一节与守卫测试共用同一份数据（`gate-coverage.mjs:133-242` + `scripts/gate-coverage.test.mjs`），所以**漏掉一道验证入口会被守卫判红**——这点本身是这套设计最硬的一环。

## 2. 逐项清单（38 步）

| # | 步骤 | 实际执行 / 扫描范围 | 判定 | 证据 |
|---|------|--------------------|------|------|
| 1 | check:admin-pages | 扫 `Web-Admin-Vue/src/views/*` 目录 ↔ `CLAUDE.md` §13「**模块**」行反引号名单；目录不可读即抛错 | 真检查 | `scripts/check-admin-pages.mjs:36-49` |
| 2 | check:app-model | `specs/*.json` + `.keelbase/manifest.json` + 各模块 provenance 过 schema | **可能空转** | `scripts/check-app-model.mjs:41-47,51-64,71` |
| 3 | check:app-wiring | 真跑 jest 的 `src/app-wiring.spec.ts`（三个入口模块实例化） | 真检查 | `scripts/check-app-wiring.mjs:43-66` |
| 4 | check:audit-awaited | 扫 `Server-NestJS/src/**/*.ts` 的 `auditService.log(`，要求 await 或内联理由；`MIN_SITES=10` 兜零命中 | 真检查 | `scripts/check-audit-writes-awaited.mjs:46-48,88-92` |
| 5 | check:audit-vocabulary | 工具名/元数据/动作/标签多处对账，各自设下限（20/20/5/5/5），缺口表解析 0 条即 die | 真检查 | `scripts/check-audit-vocabulary.mjs:82-156` |
| 6 | check:audit-write-points | 扫 AI 审计写入点，要求带列或按 (文件, action) 豁免；`MIN_SITES=20`；陈旧豁免反判红 | 真检查 | `scripts/check-audit-write-points.mjs:92,355-365` |
| 7 | check:boundary | 扫 `Server-NestJS/src/**` 的 import + 依赖表；目录不可遍历即红 | 真检查 | `scripts/check-core-boundary.mjs:58-77` |
| 8 | check:commit-order | 判 `origin/main..HEAD` 提交信息中英顺序 | **可能空转** | `scripts/check-commit-order.mjs:500-523` |
| 9 | check:contract-matrix | 读契约 submodule 的 pin/tag/README 矩阵；submodule 空目录/无 tag → 判红 | 真检查 | `scripts/check-contract-matrix.mjs:103-118,125-175` |
| 10 | check:contract-release-gate | C1–C4 发布门禁；读不出远端/tag 一律 UNVERIFIED=红 | 真检查 | `scripts/check-contract-release-gate.mjs:192,304-331,417-435` |
| 11 | check:coverage-gaps | 主仓 `coverage-gaps.ts` ↔ Java 快照逐条比内容；Java 检出缺 → exit 2 | 真检查 | `scripts/check-coverage-gaps-sync.mjs:127-131,169-196` |
| 12 | check:cross-side-actions | TS/Java 两侧动作词表与产出点对账；词表下限、零命中即 die | 真检查 | `scripts/check-cross-side-actions.mjs:314-409` |
| 13 | check:delivery-coverage | 解析 `docs/manual/delivery-recipe.md` §11.2 的空白验收单；哨兵块少于 2 即红 | 真检查 | `scripts/check-delivery-coverage-statement.mjs:138-158` |
| 14 | check:entity-migrations | 实体 ↔ 迁移静态比对；`MIN_ENTITIES=50` / `MIN_CREATED_TABLES=80` / 列数下限兜「什么都没解析到」 | 真检查 | `scripts/check-entity-migrations.mjs:84-91` |
| 15 | check:env-example | schema 变量 ↔ `.env.example` / 三份模板 / `CLAUDE.md` §6.1 | **可能空转** | `scripts/check-env-example.mjs:47-53,66-95,105-107` |
| 16 | check:evidence-canonical | 三处手写 canonical 键序逐字节比对；锚在代码构造，找不到即抛 | 真检查 | `Server-NestJS/scripts/check-evidence-canonical.mjs:101-118` |
| 17 | check:family-block | 校验 README 里「KeelBase 家族」段的 sha256 戳 | **可能空转** | `scripts/check-family-block.mjs:42-45,63-68,91` |
| 18 | check:frontend-boundary | 扫三个前端源码根 + 生成器模板；任一前端根不可遍历即红 | 真检查 | `scripts/check-frontend-boundary.mjs:92-103` |
| 19 | check:gates-wired | 校验每道 `check:*` 被 workflow / release-gate 提到 | 真检查（判据偏弱，见 §4） | `scripts/check-gates-wired.mjs:54-66,80` |
| 20 | check:generated-samples | 按 spec 重渲染样例逐字节比对 + provenance 身份 | **可能空转** | `scripts/check-generated-samples.mjs:90-127,178` |
| 21 | check:governance-imports | `src/governance*` / `src/config` 接线文件的 import 不许指向 `src/ai`；三个扫描根缺一即红；基线已空 | 真检查 | `scripts/check-governance-imports.mjs:144-160` |
| 22 | check:java-vectors | 主仓 `specs/protocol` ↔ Java `conformance/vectors` 逐字节 + schema 比对；目录缺即 exit 2 | 真检查 | `scripts/check-java-vector-sync.mjs:236-252` |
| 23 | check:keelbase-init | `inspect` + `doctor`：manifest 缺失/schema 不符即 exit 1；基座能力目录缺失即 fail | 真检查 | `scripts/keelbase-doctor.mjs:355-367,388-397` |
| 24 | check:mobile-preview | 构建参数 / CSP / 产物 / 字体子集 / nginx 压缩 | **可能空转** | `scripts/check-mobile-preview.mjs:111-146,149-178,182-250,289-291` |
| 25 | check:navigation-parity | 四源路由双向对账，**显式**任一集合解析为空即红 | 真检查 | `scripts/check-navigation-parity.mjs:73-82` |
| 26 | check:pinned-images | 扫 `docker-compose*.yml` + workflows 的镜像引用；两者皆空即红 | 真检查 | `scripts/check-pinned-images.mjs:271-277` |
| 27 | check:pinned-images-tests | `node --test scripts/check-pinned-images.test.mjs` | 真检查 | `package.json:72` |
| 28 | check:protocol-vectors | 先验 submodule，再「重算向量 ↔ 已提交金样本」5 份固定文件，缺一即红 | 真检查 | `Server-NestJS/scripts/generate-protocol-vectors.mjs:381-402` |
| 29 | check:readme-parity | 两版 README 相对链接集合双向比 + 每条落点存在 | **可能空转**（弱） | `scripts/check-readme-parity.mjs:39-50` |
| 30 | check:semantic-single-source | `origin/main...HEAD` + 工作树里「语义源改动须同批落契约」 | **可能空转** | `Server-NestJS/scripts/check-semantic-single-source.mjs:106-115,171-189` |
| 31 | check:terminology | 扫 `docs/**` + `docs/manual/**`，规则命中禁用词；`SCANNED` 登记表缺路径即红 | 真检查 | `Server-NestJS/scripts/check-protocol-language.mjs:74,90,198-204` |
| 32 | check:test-types | 跑 `tsc --noEmit`，只数测试文件类型错误，基线 178 棘轮；tsc 非零却零诊断 = 判红 | 真检查 | `scripts/check-test-types.mjs:97-131,149` |
| 33 | check:tool-labels | 工具名 → i18n key，对管理台 zh/en 与 Flutter 单表；解析 0 条即红 | 真检查 | `scripts/check-tool-label-parity.mjs:64-66,90-92` |
| 34 | check:trivyignore | 逐行校验 `.trivyignore.yaml`；文件缺失即红 | 真检查 | `scripts/check-trivyignore.mjs:247-250` |
| 35 | check:version-parity | 固定成员表：发版线成员、lockfile 根版本、Flutter 显示常量 | 真检查 | `scripts/check-version-parity.mjs:39-82,134-165` |
| 36 | spec:check | 扫 `.keelbase/business-spec/*.json` 过映射器 | **可能空转** | `scripts/check-business-specs.mjs:26-37` |
| 37 | Server-NestJS:conformance | 契约语料回放（固定向量组），`passCount === results.length` 才 exit 0 | 真检查 | `Server-NestJS/specs/protocol/runner/verify-protocol-conformance.mjs:523` |
| 38 | Server-NestJS:check:audit-sources | 扫 `src/**/*.ts` 的 `source:` 字面量对闭集；闭集解析不出即 exit 2 | 真检查 | `Server-NestJS/scripts/check-audit-sources.mjs:29-52,84-89` |

## 3. 「可能空转」逐条：触发条件

### 3.1 `check:semantic-single-source`（增量窗口）
- `changedFiles()` 在 `git diff <base>...HEAD` 抛错时返回 `null` → `main()` 打印「无可用 base（首推/shallow）→ 跳过」并 `return 0`（`Server-NestJS/scripts/check-semantic-single-source.mjs:106-115,176-180`）。
- **触发**：本机没有 `origin/main` 这个 ref（新克隆未 fetch、或只有单远端且 ref 名不同）。此时 `--worktree` 也救不回来——因为 `files == null` 在合并工作树改动**之前**就返回了，未提交的语义源改动同样看不见。
- 另：`files.length === 0` 直接 PASS（`:187-189`），即 `HEAD == origin/main` 时窗口为空、照绿。
- 现况（2026-12-29）：`origin/main=44bffe75`、`HEAD=70d64b43`，有 6 笔待判，**当前是真检查**。

### 3.2 `check:commit-order`（增量窗口 + 设计性跳过）
- 基址解析不出 → exit 2（真红，`scripts/check-commit-order.mjs:507-513`）；但**区间为空**时 `commitsInRange` 返回 0 条，报告 `0 violation(s) across 0 commit(s) judged` 并 exit 0（`:272-304,511-523`）。
- **触发**：`HEAD == origin/main`（刚推完、或本地 ref 已包含 HEAD）。
- 另一类：正文没有散文的提交（裸合并、单行提交）被计为 `skipped`，不参与判据（`:288-292`）。这是有意的，但也意味着**单语种单行提交永远不触发双语检查**——`single-language` 本来也只是 warning（`:234`，`--strict` 才升级）。

### 3.3 `check:mobile-preview`（五处静默 catch）
- 构建命令扫描：`walk()` 目录不可读直接 `return`（`scripts/check-mobile-preview.mjs:111-117`），根文件 `stat` 失败静默跳过（`:127-134`）；若全树没有一行 `flutter build web`，命中 0 条 → 绿。
- CSP 检查整块包在 try 里，`Server-NestJS/src/main.ts` 缺失即跳过（`:137-146`）。
- 产物校验整块包在 try 里，未构建即跳过（`:149-178`）——这条有注释说明是**有意**的。
- **字体 / 界面文案子集检查整块包在一个 try 里**（`:182-250`）：`pubspec.yaml` 或 `Front-Flutter/assets/fonts/…coverage.txt` 任一缺失，**连「界面文案是否越出子集」这道断言一起静默消失**，而成功语仍宣称「盖住界面文案」（`:301-303`）。
- `collect(UI_DIR)` 目录不可读也静默 return（`:223-229`），此时 `uiChars` 为空、子集断言恒过。
- **触发**：裁剪过的检出、文件改名/挪位（coverage txt 路径变了）。这是本仓最接近 KDK 那一类的一处：**绿着，但它说的那件事没被检查**。

### 3.4 `check:generated-samples`（`checked` 无下限）
- 逐个 spec 渲染比对，但：目录不存在 `continue`（`scripts/check-generated-samples.mjs:106`）、`EXEMPT` 8 个模块 `continue`（`:53-70,107`）、JSON 解析失败 `continue`（`:93-97`）。
- 结尾只打印 `checked` 个文件一致，**不检查 `checked > 0`**（`:118,178`）。
- **触发**：`specs/` 里所有模块都进了 EXEMPT、或 `Server-NestJS/src/<plural>` 目录被改名（更现实：改一个模块目录名 → 该 spec 被静默跳过，而不是红）。
- 现况：books/contracts/notes/reports/suppliers/tags 等仍在检查，`checked` 不为 0。

### 3.5 `check:app-model`（`listDir` 吞异常 + 无下限）
- `listDir()` 读不到目录返回 `[]`（`scripts/check-app-model.mjs:41-47`）；manifest 与 provenance 本来就是「存在才校验」。
- 若 `specs/` 不存在或全被 `.openapi.json` 过滤掉，`checked=0` 仍打印「通过：0 份模型过 schema」（`:71`）。
- **触发**：`specs/` 被挪走/改名，或 spec 命名口径改为非 `.json`。

### 3.6 `spec:check`（目录缺失即跳过）
- `.keelbase/business-spec` 不存在、或里面没有 `.json` → 打印「跳过」并 `exit 0`（`scripts/check-business-specs.mjs:26-37`）。
- **触发**：一个没有 Business Spec 的检出/分支——这是设计意图（「无已提交的 spec」），但在 `check:all` 的表格里它照样是一条绿线。

### 3.7 `check:env-example`（schema 解析无下限）
- schema 表由正则从 `env.config.ts` 抽取（`scripts/check-env-example.mjs:47-53`）。若 schema 写法变化（键加引号、改成构造器拼装、换文件），正则抽到 0 条 → 三个循环各自零迭代 → 直接打印通过（`:66-79,105-107`）。
- 对照：同仓 `check:navigation-parity`、`check:audit-vocabulary`、`check:tool-labels` 都对「解析出 0」显式判红；本闸没有。
- **触发**：`env.config.ts` 的键行形状改动。

### 3.8 `check:family-block`（0 README 即通过）
- 两个 CANDIDATE 都不存在时 `files=0, regions=0`，无 failure → 打印「0 个 README、0 个标记区，戳全部相符 ✓」（`scripts/check-family-block.mjs:42-45,91`）。
- 单个文件存在但无标记区是红的（`:63-68`），所以只有「两个文件同时不见」才空转。
- **触发**：裁剪检出（例如只取子目录打包）。

### 3.9 `check:readme-parity`（0 链接即通过，弱）
- 两版 README 都没有相对链接时，双向循环零迭代 → 绿（`scripts/check-readme-parity.mjs:39-50`）。
- **触发**：README 被整体改写为纯外链/纯文本。现实概率低，列出来只为完整。

## 4. 不算空转、但判据弱于名字的一处

- `check:gates-wired`：判「已接线」的两条路是「workflow 文本里出现过该脚本路径」**或**「出现过 `run|--silent <脚本名>`」（`scripts/check-gates-wired.mjs:54-66,80`）。前者只要路径出现在任意非注释行（`name:`、`with:`、`echo`、矩阵值）就算接线，不要求真有一条 `run:`。它挡住的是「完全没人提」，挡不住「提到了却没真跑」。
- `check:test-types` 的基线是「不大于 178」；读数**下降**时只提示下调基线、仍然绿（`:158-161`）。这是棘轮的正常行为，但意味着「178」这个数可以长期脱离实际读数。

## 5. 环境依赖（会红，不空转）

三道门需要 `../KeelBase4J` 同级检出：`check:java-vectors`、`check:coverage-gaps`、`check:cross-side-actions`；缺仓时分别 exit 2 / exit 2 / die（`check-java-vector-sync.mjs:236-240`、`check-coverage-gaps-sync.mjs:127-131`、`check-cross-side-actions.mjs:342`）。`check:commit-order` 与 `check:semantic-single-source` 依赖 `origin/main` 的存在——**这一条既是环境依赖，也是 §3.1/§3.2 空转的触发条件**。

## 6. 建议（未执行，供裁）

1. 给 `check:generated-samples` / `check:app-model` / `check:env-example` 补「解析/检查对象数为 0 即失败」的下限——它们旁边已有三道闸这么做了，口径不缺先例。
2. `check:mobile-preview` 把「文件缺失 → 静默跳过」改成「文件缺失 → 红或明确降级声明」，至少让成功语只声称真正跑过的断件。
3. `check:semantic-single-source` 在 `files == null` 时，若带 `--worktree` 就应继续检查未提交改动，而不是整段跳过。
4. `check:commit-order` 在 0 提交可判时打印一句「窗口为空，本门本次没有结论」，避免与「已判且干净」同形。

以上四条均属改动检查逻辑，按本任务边界**未动**。

---

## 7. 后续：四条建议的处理（2026-12-29，已执行）

- **建议 1（无下限的三道闸）**：由并行会话在 `34a884a5` 落地（`check:app-model` / `check:env-example` / `check:generated-samples` 各加「零对象即失败」下限）。本会话复核三闸在真仓仍绿。
- **建议 2（`check:mobile-preview`）**：已修。CSP 文件、`pubspec.yaml`、字体覆盖清单、两份 nginx 配置、至少一条 `flutter build web` 构建命令 —— 缺任一项即判红（此前整组静默跳过）；产物「在而残缺」（有 `index.html` 无 bootstrap/bundle）判红，只有「未构建」才如实写成未判；成功语只点名真正跑过的组。新增 `scripts/check-mobile-preview.test.mjs`（6 例，含空树/缺清单/零构建命令/残缺产物）。
- **建议 3（`check:semantic-single-source`）**：已修。base 解析不出而带 `--worktree` 时，不再整段跳过，改判工作树未提交改动；此时 HEAD 的 `[no-semantic-change]` trailer 不再豁免工作树改动（没有批次就没有批次级豁免）。`scripts/check-semantic-single-source.test.mjs` 新增 4 例。
- **建议 4（`check:commit-order`）**：检查器是 `KeelBase-Vue-Pro` 的 vendored 副本，按 pin 规则先改上游 —— 上游提交 `98aea6f1f5`（空区间退 **3**、文本写「未覆盖 / 0 commit(s) judged」、`--json` 带 `notCovered: true`，`--report-only` 仍退 0），再回钉本仓（`check-commit-order.mjs` + `.vendor.json` 同批前移），本地测试与 pin 用例全绿。
- 校验：`npm run cli:test` → **576/576**；`check:mobile-preview`、`check:semantic-single-source --base origin/main --worktree`、`check:commit-order --base origin/main`（3 笔判、0 违规）三闸真仓均绿。
- 口径变化：`origin/main..HEAD` 为空时（刚推完的常态）`check:commit-order` 现在退 3 —— 在 `check:all` 表里画 ✗ 并写明未覆盖，不再与「已判且干净」同形。
