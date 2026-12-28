# 老分支评估（第三批，剩余 8 条）· 2026-12-26

> 性质：**只读评估**。未改代码、未跑测试或 CI、未合并、未动分支、未推送。
> 读数时点：2026-12-26 10:30–11:0x；`main` 尖端 `84b6e924` 起（**在动**，落后数按当场读数）。
> 范围：上一批（`old-branches-2-20261226.md`）之后，12-11 及更早、未并入 main 的余下 8 条。

## 摘要

| # | 分支 | 内容 | 独有能力 | 结论 |
|---|---|---|---|---|
| 1 | `nice-elbakyan-05b193`（12-01） | 刷新 lockfile 清 critical | 无，目标版本已在 main | **不并入** |
| 2 | `peaceful-albattani-ce49cf`（11-27） | 六问导出「授权」列由行自身作答 | **有**，main 确缺 | **已并入**（`07156e60`；单测 45/45、e2e 11/11） |
| 3 | `wonderful-banach-252d61`（11-27） | F-122 + 释放行动作/结果词 | 无，main 等价实现 | **不并入** |
| 4 | `modest-allen-6396ae`（11-26） | F-122 并入演练 + 并集解冲突 | 无，main 已含 | **不并入** |
| 5 | `elastic-kilby-a52f7a`（11-18） | 发布镜像冒烟 | 无，main 同物且更硬 | **不并入** |
| 6 | `sleepy-hypatia-a5eead`（11-15） | 到期列按方言声明 | 无，main 同日已修 | **不并入** |
| 7 | `wizardly-moore-0ef598`（11-14） | README 4J 行补 `v0.1.18` | 无，已被 `v0.1.25` 行取代 | **不并入** |
| 8 | `pgvector-decision-1112`（11-12） | 手册 §7.1 记「接受 137」 | 无，main 已记 | **不并入** |

8 条均无 worktree、无 archive 标签；认领表无在跑认领（第 3/4/6/7/8 条各有已注销记录）。

---

## 1. `claude/nice-elbakyan-05b193` — 刷新 lockfile 清 critical

**是什么**：1 个提交（`8015b4d7`，12-01），只改 `Server-NestJS/package-lock.json`（+296/−391）。`npm audit fix` 把生产传递依赖升到补丁版：`@hono/node-server 2.1.5 → 2.1.11`、`hono 4.13.13 → 4.13.23`、`cross-spawn 7.0.6 → 7.1.2`（critical，GHSA-ghv9-86vm-4v8m）；同时带进当时的开发依赖更新。`package.json` 未动。

**重复性（逐项 → main）**：

| 分支的断言 | main 对应处 | 判定 |
|---|---|---|
| `cross-spawn` 7.1.2 清掉 critical | `Server-NestJS/package-lock.json:8032-8033`：`node_modules/cross-spawn` 已是 **7.1.2** | 已在 main |
| `hono` 4.13.23 | `package-lock.json:9559-9560`：已是 **4.13.23** | 已在 main |
| `@hono/node-server` 2.1.11 | `package-lock.json:1577-1578`：已是 **2.1.11** | 已在 main |
| 五个 moderate 留在 gcp-metadata 链 | 与 main 当前读数无冲突；生产闭包的带到期日门禁已由 `scripts/check-npm-audit.mjs` 守（见上一批 supply-waiver 评估） | 不需要本分支 |

**结论：不并入**。反向依据：分支的 lockfile 是 12-01 的快照，main 已在其后 25 天继续更新；三个目标版本全部已在 main，把 12-01 的整份 lockfile 并回来只会把大量更新的包降级（+296/−391 的改动面会与 main 的当前锁文件正面冲突）。没有 main 没有的能力。

可证伪：分支相对 main 的 diff 全是 lockfile；若并入，`git diff main -- Server-NestJS/package-lock.json` 会显示被改回的包版本，且 production 依赖不会比现在更新。

---

## 2. `claude/peaceful-albattani-ce49cf` — 六问导出「授权」列由行自身作答

**是什么**：3 个提交（`6947ef76`、`56104b81`、`397d9e97`，11-27），7 文件 **+636/−2**：给六问导出的 `AuthorizationFacts` 增加两个来自**行自身**的派生——`endedWithoutExecution`（`tool_confirmation+timeout`、`tool_call+not_executed` → “Window expired without a decision”；`tool_call+declined` → “Declined by the operator”）与 `decidedBy`（`tool_confirmation+approved/declined` → “Approved/Declined by <name>”）——并把它们放在「取不到联表确认」的兜底之前。附 139 行单测、119 行词表单测、101 行 e2e、40 行 spec 文档、138 行交接件。

**为什么 main 确实没有（不是重复）**：

| 分支断言/函数 | main 现状 | 判定 |
|---|---|---|
| `AuthorizationFacts.endedWithoutExecution` / `decidedBy` | `Server-NestJS/src/governance-shared/services/audit-export-vocabulary.ts` 的接口与 `productAuthorizationLabel`（`:413-438`）**没有这两个字段**；`grep` 全仓仅命中分支自身 | **main 缺** |
| `confirmationEnding(row)` / `decisionRecord(row)` | `audit-answers.service.ts` 的 `_answer`（`:290-372`）只在有写占位行时经 `authorizationRef` 联表拿确认；`expired/declined` 调用没有占位行 ⇒ `confirmation: null` ⇒ 落到 `Not required (trusted scope)` | **main 缺** |
| main 已有的「Approved by / Window expired」 | `audit-export-vocabulary.ts:419/427/431` 只覆盖**联表拿到 confirmation** 的路径（`conf.status` 分支） | 不覆盖本分支的三类无占位行 |
| 测试 | 分支新增的两个单测 + e2e 用例断言「无占位行的 expired/declined 行不得读成 Not required」；main 的 `audit-six-answers.e2e-spec.ts` 存在（572 行）但无此用例 | **净新增覆盖** |

结论：这不是重复，而是 main 六问导出的真实缺口——一条到期或被拒、从未执行的确认没有写占位行，授权格却把签发时的放行快照读成「不需要确认」。分支补的正是这三类行；`pending` 有意不推导，联表证据存在时仍优先。

**已执行（2026-12-26）**：并入 main `07156e60`（父链 `80ec8421` + `397d9e97`）。唯一冲突在 `docs/audit-object-search.spec.md`，按并集保留「不回填」段与「授权列」段；分支测试里的旧常量 `AUTOMATION_SOURCE` 改为 `AUDIT_SOURCE.AUTOMATION`；顺手把 `confirmationEnding` 的注释从 `decisionRecord` 上方移到对应函数。复跑：两套单测 45/45、六问 e2e 11/11、eslint 0。未推送。

**并入成本**：

- 3 个提交需 rebase/cherry-pick 过 484 个提交；预计冲突在 6 个文件：`audit-export-vocabulary.ts`（插入接口字段与两段分支）、`audit-answers.service.ts`（`_answer` facts 对象插入两行 + 两个 helper）、两个 spec、`audit-six-answers.e2e-spec.ts`（追加一个用例）、`docs/audit-object-search.spec.md`（插入两段说明）。
- `handoff/expiry-auth-cell-1127.md` 是分支本地交接件，可不带过来。
- 不改 schema、不改契约、不加查询；纯派生 + 文案。
- 复跑：`audit-answers.service.spec.ts`、`audit-export-vocabulary.spec.ts`、`test/e2e` 的 `audit-six-answers`（e2e 按仓内分片方式跑），再跑一次 lint/build。e2e 起真应用与库，属必要成本。

**可证伪断言**（并入后应成立；任一不成立即撤回建议）：

1. `tool_confirmation + timeout`、`tool_call + not_executed`、`tool_call + declined` 三类**无占位行**的导出行，Authorization 列分别返回 “Window expired without a decision”、“Window expired without a decision”、“Declined by the operator”，**不得**返回 “Not required (trusted scope)”。
2. `tool_confirmation + approved/declined` 且行上有 username 快照时，返回 “Approved by <name>” / “Declined by <name>”；快照缺失时保留结局并说明姓名缺失。
3. 联表证据存在时仍以联表为准（例如第二人批准返回 “Approved by audit_admin”，而不是行快照）。
4. `pending` 行不推导，维持原答案。

---

## 3. `claude/wonderful-banach-252d61` — F-122 + 释放行动作/结果词

**是什么**：4 个提交（`8c280a5e`、`49a67954`、合并 `a07300c5`、`5dc5499b`，11-25–11-27），11 文件 +201/−24。两块内容：401/403 目标状态查询自成因 `not_permitted`（F-122），以及 `claim_release` 行在动作列/结果列不再读成「Create event / Executed」。

**逐项 → main**：

| 分支改动 | main 对应处 | 判定 |
|---|---|---|
| 401/403 → `not_permitted` | `Server-NestJS/src/ai/proxy/target-status.ts:251`（`res.status === 401 \|\| 403 ? 'not_permitted' : 'non_2xx'`）；词表 `governance-core/target-status.ts:176` | 已在 main（F-122，`42d095cf` 11-26） |
| 控制台中英标签 | `Web-Admin-Vue/src/i18n/en.ts:1318`、`zh.ts:1315`（`lookupReasonNotPermitted`） | 已在 main |
| `claim_release` 动作列显示动作本身 | `audit-export-vocabulary.ts:152-158` 的 `ACTION_FIRST` 含 `claim_release`；`:172-177` 先于工具标签 | 已在 main |
| 释放行结果 `result_unknown` / 拒绝 `Rejected` | `audit-explanation-state.ts:180-186` `releaseRowState`；词表 `:194-195`（`rejected`/`result_unknown`）；`audit-answers.service.ts:321` 调用 | 已在 main |
| 控制台 `claim_release` / `claim_release_refused` 文案 | `Web-Admin-Vue/src/i18n/en.ts:1117-1121`、`zh.ts:1117-1121` | 已在 main |

**结论：不并入**。反向依据：两块内容在 main 都有等价或同一实现（F-122 由 `42d095cf` 独立落地；释放行由 `releaseRowState` + `ACTION_FIRST` + 词表承接），分支自己的 `8c280a5e`/`49a67954` 未被直接合并，但内容等价；`5dc5499b` 的行为已由 main 的共享推导覆盖。合并只会带回旧文件版本与两份重复 handoff。

可证伪：并入后 `productActionLabel('create_event','claim_release')` 仍返回 `Write-hold release`（main 测试 `audit-export-vocabulary.spec.ts:74` 已钉）；释放/拒绝行的结果仍为 `Result unknown`/`Rejected`，与本分支无差异。

---

## 4. `claude/modest-allen-6396ae` — F-122 并入演练

**是什么**：4 个提交（`8c280a5e`、`49a67954`、合并 `c486fb96`、`1797b8d4`，11-25–11-26），15 文件 +243/−20。内容是 F-122 的一份**并入演练**：把 401/403 自成因按并集解进当时的 main，并附交接件。

**逐项 → main**：

| 分支触碰面 | main 对应处 | 判定 |
|---|---|---|
| `ai/proxy/target-status.ts` `not_permitted` | `:251` | 已在 main |
| `governance-core/target-status.ts` 成因联合类型 | `:176` | 已在 main |
| `write-claim-query.service.spec.ts` 读面用例 | `:557`、`:571`（`conclusion: 'unknown', reason: 'not_permitted'`） | 已在 main |
| `AiToolsView.vue` 标签映射 | `:811`（`not_permitted: 'lookupReasonNotPermitted'`）+ i18n `en:1318`/`zh:1315` | 已在 main |
| `CLAUDE.md` / `docs/ai-agent.spec.md` / `docs/revoke-contract.spec.md` / `docs/manual/ai-bridge.md` | `CLAUDE.md:867`；`docs/ai-agent.spec.md:441/474`；`docs/revoke-contract.spec.md:654/855`；`docs/manual/ai-bridge.md:106` | 已在 main |
| 交接件 `f122-land-1126.md` / `f122-refusal-reason-1125.md` | 分支本地文档；main 已有自己的 F-122 记录 | 不需要 |

**结论：不并入**。反向依据：该分支是**同一修复的第二次并入**（认领表 `:1457` 记「内容等价于 `a584a086`，未再并入、未删」）；main 现在在探针、词表、读面测试、控制台、四份文档里都已带 `not_permitted`。分支的合并树是 11-26 的 main，落后今天 480+ 提交，并回来只会重放一次已完成的并集解冲突。

---

## 5. `claude/elastic-kilby-a52f7a` — 发布镜像冒烟

**是什么**：1 个提交（`8ac0045d`，11-18 23:33），3 文件 +190/−1：新增 `scripts/image-smoke.sh`（166 行）、`docker-publish.yml` 加 tag-only `smoke` job、`release-precheck.md` 加一行。三条断言：镜像 `Config.Env` 不含五个密钥名；注入随机密钥后 `/api/v1/health` 200 且运行时值正是注入值、无已公开默认串；无密钥启动非 0 退出并打印拒绝信息（超时按失败）。

**重复性 → main**：

| 分支能力 | main 对应处 | 判定 |
|---|---|---|
| `scripts/image-smoke.sh` 三条断言 | `scripts/image-smoke.sh` 已在 main（`f70ba28a`，11-18 **23:31**，比分支早 2 分钟）；三条断言全有：`:59-67`（secret 名）、`:69-105`（health 200 + 运行时值 + 已知默认串）、`:108-121`（无密钥非 0 + 拒绝信息） | 同物 |
| `docker-publish.yml` tag-only `smoke` job、拉取本次镜像 | `.github/workflows/docker-publish.yml:243-267`（`needs: publish`、`if: refs/tags/v`、`docker pull`、`bash scripts/image-smoke.sh`） | 已在 main |
| `sbom-release` 等 smoke | `docker-publish.yml:270`（`needs: [publish, smoke]`） | 已在 main |
| 发布预检一行 | `docs/manual/release-precheck.md:60` | 已在 main |

**main 更强**：其后两次提交 `45018dfa`（11-19，加固密钥生成与健康轮询封顶）与 `f1455494`（11-19，脚本头与预检指向自检）在分支之上；main 还有 `scripts/image-smoke.test.sh` 作为两条失败路径的负向控制（`release-precheck.md:60`）。

**结论：不并入**。反向依据：同一脚本在 main 已存在且更硬（自检、加固、封顶）；分支是同一晚的并行实现，合并会替换掉 main 的后续加固。没有 main 没有的断言。

可证伪：main 的脚本在 `grep` 下已含三条断言与 `PUBLISHED_DEFAULTS` 检查；分支的 diff 全被 main 覆盖，并入只会产生「同一文件两个版本」的冲突。

---

## 6. `claude/sleepy-hypatia-a5eead` — 到期列按方言声明

**是什么**：1 个提交（`4192d430`，11-15 08:32），2 文件 +24/−1：`ai_tool_result_bodies.expires_at` 从写死 `type: 'datetime'` 改为按 `DB_TYPE` 分支；新增一条「两种方言各构建一次实体 metadata」的单测守卫。迁移 DDL 未动。

**重复性 → main**：

| 分支改动 | main 对应处 | 判定 |
|---|---|---|
| `expiresAt` 按方言声明 | `Server-NestJS/src/governance-shared/entities/ai-tool-result-body.entity.ts:136-142`：现为 `@Column({ type: Date, name: 'expires_at' })`，由 TypeORM 按驱动映射（注释明确 sqlite `datetime` / postgres `timestamp`） | **main 已修**（`60c164a3`，11-15 **08:31**，比分支早 1 分钟） |
| 双方言 metadata 守卫 | `Server-NestJS/src/config/typeorm-data-source.spec.ts:42-72`：`describe.each([sqlite, postgres])` 逐方言 `buildMetadatas()`，注释直接点名 `ai_tool_result_bodies.expires_at` | **main 已有**（`f0bfbf99`，11-15 10:44） |
| 迁移 DDL 不动 | 与 main 一致 | 等价 |

**结论：不并入**。反向依据：main 用 `type: Date` 让 TypeORM 按方言映射，比分支的 `DB_TYPE` 三元表达式更简洁，且守卫测试同日已落；分支是同一修复的并行版本。合并只会用旧写法替换 main 的新写法。

---

## 7. `claude/wizardly-moore-0ef598` — README 4J 行补 `v0.1.18`

**是什么**：1 个提交（`988e307a`，11-14），2 文件 +4/−2：`README.md` / `README.zh-CN.md` 的兼容矩阵当前 4J 行写 `v0.1.18 → v1.22.0`，原 `v0.1.17 → v1.20.0` 降为 superseded。

**重复性 → main**：

| 分支断言 | main 对应处 | 判定 |
|---|---|---|
| 当前 4J 行 `v0.1.18 → v1.22.0` | `README.md:323` 当前 4J 行已是 `v0.1.25 → v1.30.0`；`:324` 另有 `main, unreleased → v1.31.0`；`README.zh-CN.md:312` 同 | **已被更新值取代**；main 现在没有 `v0.1.18` 行 |
| 旧行降为 superseded 的写法 | main 的 4J 历史行仍按同体例保留（`v0.1.22`、`v0.1.21`、`v0.1.20` 等） | 体例已在，值不同 |
| 同笔改动曾进 main | 认领表 `:1307`：分支 `988e307a` 与 `4a326bfc` 产出**同一 blob**，已进 main（`4c629491` / `a8493a1a`） | 内容曾进过，后被后续发布前行覆盖 |

**结论：不并入**。反向依据：分支补的是 11-13 发布的 `v0.1.18`，而 main 当前 4J 行已到 `v0.1.25`；把 `v0.1.18` 作为「当前行」并回会与 `v0.1.25` 行自相矛盾。其同一 blob 曾在 main，现已被更新值取代。

---

## 8. `claude/pgvector-decision-1112` — 手册 §7.1 记「接受 137」

**是什么**：1 个提交（`9c104e9e`，11-12），只改 `docs/manual/supply-chain.md`（+13/−8）：把 §7.1 的 pgvector 处置从「待裁」改为「2026-11-12 决定 A」——137 条 HIGH/CRITICAL 接受为已知读数、不登记 `.trivyignore.yaml` 例外、不换基座；实测 `postgres:17-alpine` + 自装扩展（44 条、CRITICAL 1、无修复 0）留作长期选项。

**重复性 → main**：

| 分支断言 | main 对应处 | 判定 |
|---|---|---|
| 2026-11-12 接受 137 为已知读数 | `docs/manual/supply-chain.md:424-425`（English）：`On 2026-11-12 the maintainer accepted the 137 as a known reading` | 已在 main |
| 不登记例外、不换基座 | 同段 `:425-426`：`no exceptions are registered in .trivyignore.yaml, and the base is not switched` | 已在 main |
| 实测 44 / CRITICAL 1 / 无修复 0 的长期选项 | `:417-423`（English）与 `:813-821`（中文） | 已在 main |
| 中文同义段 | `:818-821` | 已在 main |

**结论：不并入**。反向依据：认领表 `:1275` 记本分支是**重复分支**（同一决定的另一次提交 `9c104e9e`），内容已由 `551db0af` / `3aef6d13` / `c53ca5aa` 进 main；main 的 §7.1 今天已带完整「接受」措辞与 137/44 读数。

---

## 9. 剩余未评

本批 8 条全部评完。以「12-11 及更早、未并入 main」为口径，累计 12 条已全覆盖（上一批 4 条 + 本批 8 条），**该口径剩 0 条**。12-12 及更晚的未合分支不在老分支队列内，另计。
