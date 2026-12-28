# 老分支评估（第二批）· 2026-12-26

> 性质：**只读评估**。未改代码、未跑测试或 CI、未合并、未动分支、未推送。
> 读数时点：2026-12-26 10:09–10:27；`main` 尖端 `84b6e924`（**在动**：评估期间由 `8326d94b` 前进，落后数按当场读数计）。

## 0. 范围与认领

按提交时间从新到旧，在 `goofy-swanson-c0edae`（12-11）与 `priceless-allen-ba7452`（12-08 19:44）之后，下一条未并入 `main` 的老分支是 `supply-waiver-1203`（12-03 20:45）。同日的 `r10b-integration-1208`（12-08 20:09）提交比 priceless 更晚，内容是两行 README 版本号修正，列在附录，不占本单两节。

认领表 §3：

- `priceless-allen-ba7452` → `:1730`，W25 行 **✅ 已注销（2026-12-08）**，派工当时就写明「不推送」。
- `supply-waiver-1203` → `:1567`，**✅ 已完成（2026-12-03）**，当时结论即「未采纳、未推送、未跑真实 CI」。
- 两条均无在跑会话认领；只读复核不构成认领。

---

## 1. `claude/priceless-allen-ba7452` — W25 宿主 pin 声明

### 是什么

1 个提交（`67787a04`，2026-12-08 19:44），2 文件 **+18 行，纯文档**，无 worktree、无 archive 标签；相对 main 领先 1、落后 291。内容是在两份 README 的契约兼容矩阵下加一段宿主说明：宿主不自己选契约版本，它钉一个 runtime；`KeelBase-Vue-Pro` 钉 `KeelBase4J 0.1.22`，因此只对 `v1.24.0` 行应答、不主张 v1.25 能力（以 `claim_settle` 零命中为证），并给出两条复跑命令。

### 逐条对应（分支的每条断言 → main 的对应处）

| # | 分支断言 | main 对应处 | 判定 |
|---|---|---|---|
| A1 | 宿主不另选契约，它钉 runtime，契约随那次发布走 | `README.md:332` 宿主行：`(host, pins KeelBase4J) \| v0.1.25 \| v1.30.0 — answers through the 4J runtime it pins`；`README.zh-CN.md:321` 同义 | **已被更强形式承接**：机器可读的矩阵行，不绑旧版本号 |
| A2 | `KeelBase-Vue-Pro` 钉 `0.1.22`（三份 pom 共四处声明） | 宿主仓 HEAD 现为 **0.1.25** 四处：`keelbase-codegen/pom.xml:41`、`yudao-module-ai1-springai/pom.xml:44`、`yudao-server/pom.xml:39` 与 `:55`（`git grep` 于宿主 HEAD） | **事实已过时**：pin 从 0.1.22 抬到 0.1.25 |
| A3 | 对应 `v1.24.0` 行，不主张 v1.25（`claim_settle` 零命中） | `README.md:327` 仍保留历史行 `v0.1.22, superseded → v1.24.0`；当前宿主行是 `v1.30.0`（`:332`）。宿主 HEAD 的 `claim_settle` 仍零命中 | **历史值仍在，但作为当前 pin 已过时**；零命中今天不再能证明「不主张 v1.25」 |
| A4 | 复跑命令：`git grep '<version>0.1.22</version>'` 四处、`claim_settle` 零命中 | 命令本身仍可跑，但现在读到的分别是 0.1.25 四处与零命中；矩阵闸已改为「最新三条 4J 行由发布 tag 自身 pin 生成并由同一 workflow 校验」（`README.md:334-336`） | **读数已被更新值取代**；「可复跑」的做法由闸承接 |
| A5 | 抬 pin 是发布动作，不是文档改动 | `README.md:339-340` 通用原则段：落后不是坏，推动 runtime 前进是自觉动作；`README.zh-CN.md:327-328` 同义 | **论点已在，且不绑版本** |
| A6 | 矩阵闸只核 TypeScript main 行，其余各行人工维护、闸不读 | `README.md:334-336`：最新三条 4J 行已由 tag 生成并校验；只有更老各行保留人工维护 | **分支写下的口径也已过时** |

### 结论：**不并入**

反向依据：

1. **更强的对应物在 main**：宿主行（`README.md:332` / `README.zh-CN.md:321`）把「宿主钉 runtime、经它应答」写进了矩阵本身；原则段（`README.md:339-340`）承接了分支的道理。
2. **分支 headed 的是旧事实**：0.1.22 / v1.24.0 三个具体点今天都不成立（宿主 HEAD 为 0.1.25 / v1.30.0），原样并入会让同一张表出现两个宿主 pin，自相矛盾。
3. **分支独有内容只剩过时读数**：可复跑的 grep 命令本身没丢，但读的是旧 pin；「抬 pin 是发布动作」已由原则段表达。

可证伪：并入后 `README.md` 兼容矩阵会同时出现「宿主钉 0.1.22」的散文与「宿主行 v0.1.25 → v1.30.0」的表格行；对宿主 HEAD 跑 `git grep '<version>0.1.22</version>' -- '*pom.xml'` 返回 0 处（今天是四处 0.1.25）。

若将来仍想补：只值得保留「给读者一条可复跑命令」这个做法，且必须按当前 pin 重写，放在宿主行附近；不要回到 12-08 的文本。

---

## 2. `claude/supply-waiver-1203` — npm audit 的带到期日豁免清单

### 是什么

1 个提交（`c2a98527`，2026-12-03 20:45），4 文件 **+385/−9**：新增 `scripts/check-npm-audit.mjs`（251 行）与 `scripts/npm-audit-baseline.json`（87 行，7 条），改 `.github/workflows/ci.yml` 的 `npm audit` 步骤，改 `docs/manual/supply-chain.md` §2/§3/§5/§6。无 worktree、无 archive 标签；相对 main 领先 1、落后 382。动机：2026-12-02 公告库漂移让未变的树判红，而原 `npm audit --omit=dev --audit-level=high` 是唯一没有豁免清单的供应链门禁。

### 逐条对应（分支的每个函数/断言 → main 的对应处）

| # | 分支实现 | main 对应处 | 判定 |
|---|---|---|---|
| B1 | 基线文件 `scripts/npm-audit-baseline.json`（`check-npm-audit.mjs:46`、`:77`） | `scripts/check-npm-audit.mjs:51` 读 **`scripts/dependency-scan-baseline.json`**（`:95`），与 OSV 扫描门禁**共用一份** | **main 更强**：单一来源，避免第二份清单漂移 |
| B2 | `GATED_BANDS = high/critical`（`:50`） | `scripts/check-npm-audit.mjs:53` 同集合；`collectFindings:149-172` 只收生产闭包（`:161` `scope: 'production'`） | 等价 |
| B3 | `triageProblems`：缺 reason/owner/expiry、非法日期、已过期判红（`:89`） | `triageProblems:174-198`、`evaluate:200-208`、`report:228-246`；只对 `scope: production` 且 `lockfile: Server-NestJS/package-lock.json` 的行判 triage | **main 更严/更准**：仅开发期条目不会被误当生产豁免 |
| B4 | `advisoryIds` 递归展开 `via` 链，键 `package\|ids`（`:72`、`:129`） | `baselineKey:91` 键为 `scope\|lockfile\|package\|id`，每条公告一行；`selftest:316-321` 断言「同一包的每条公告都要有自己的行」 | **main 更细**：新公告必然生成新键，旧行不会顺带接受它 |
| B5 | `findingsFrom`（`:146`）+ `--report` 离线夹具缝（`:162`） | `collectFindings:149`；`selftest:260-327` 用合成报告覆盖红/绿/过期/未 triage/dev 不冒充生产；CI `ci.yml:1038` 跑 selftest | **main 更强**；分支独有的只有 `--report` 这个读盘缝 |
| B6 | 7 条基线（ws / @nestjs平台 等，均 2027-02-08 到期） | main 无 `npm-audit-baseline.json`；共享基线当前 **5 条、全为 dev、无 production 行**（`docs/manual/supply-chain.md:329-332`）。当前 `ws` 为 **8.23.1**（分支记录的公告范围是 8.0.0–8.22.2），`@nestjs/platform-ws` 为 11.2.3 | **分支条目已过时**：ws 公告已由升级清除，high 两条不再需要豁免 |
| B7 | CI 把 `npm audit --omit=dev --audit-level=high` 换成 `node scripts/check-npm-audit.mjs`（`ci.yml` 该 hunk 原 `:876-888` 附近） | `ci.yml:960` 已是 `node scripts/check-npm-audit.mjs --verbose`（step 名「依赖漏洞审计（带到期日豁免）」），`:1038` 另跑自检 | **同一能力已落地**，且带自检 |
| B8 | 手册 §2/§3/§5/§6 增 npm audit 段 | `docs/manual/supply-chain.md:180`（CI 步骤表）、`:221`（本地复跑）、`:336-341`（与 OSV 共用基线、未核 exit 2）、`:384-385`（停止条件）、`:755-760`（中文同义） | **已写入**；分支里的行号引用（863-956）今天已对不上 |
| B9 | `unverified`：未核 exit 2、绝不算通过（`:62`） | `scripts/check-npm-audit.mjs:65-69`、`runAudit:101-123` | 等价 |
| B10 | Windows `npm.cmd` 处理（`:176-190`） | `auditInvocation:75-84`（win32 开壳、避开 DEP0190） | 等价/更整洁 |
| B11 | 手册停止条件：未登记的 HIGH/CRITICAL 判红、未 triage/过期判红、未核不是通过 | `docs/manual/supply-chain.md:384-385`、`:798` | 等价 |

**关键事实**：这条分支的想法在 **2026-12-05** 已由另一条更完整的实现落进 main —— `bc14f4a2`（`feat(ci): dated exemptions for the npm audit gate`，`main` 祖先，带标签 `archive/20261219/claude/supply-chain-exemption-1205`）。main 的版本复用 OSV 门禁的共享基线、加了 CI 自检、并处理了 Windows 与未核语义；本分支是更早、更窄的一版。

### 结论：**不并入**

反向依据：

1. **同等能力已在 main，且更强**：同一条 high/critical、生产闭包的判据，同一套 reason/owner/expiry 与过期判红，已由 `bc14f4a2` 实现；共享基线 + 自检 + CI 接线比分支的双文件方案更完整。
2. **分支的具体豁免已失效**：`ws` 已升到 8.23.1，越过其 8.0.0–8.22.2 的公告范围；main 手册明确记「今天没有 production 行」。把 7 条旧读数并进来只会新增一份过时的第二清单。
3. **两份清单必然漂移**：main 的 `scripts/check-npm-audit.mjs` 已读 `dependency-scan-baseline.json`；并入会让仓库同时存在两个 npm audit 门禁、两份基线。同一条生产 high 若只登记在一边，两道门会给出一绿一红的相反判决。

并入成本（若仍要并）：`ci.yml` 同一段步骤会与现行 `:960` 冲突；需新增 `npm-audit-baseline.json`；需重跑 `supply-chain` job。可证伪断言：并入后 `grep -c 'check-npm-audit.mjs' .github/workflows/ci.yml` 会变成 2（两道门），`ls scripts/*audit*baseline*` 会出现两个文件；只往其中一份清单加一行生产豁免，另一道门仍判红。

唯一值得考虑移植的小点：分支的 `--report <file>` 离线夹具缝（`:162`）能让门禁不联网复现「真实 npm 报告 → 解析 → 判决」这一段；main 的 `--selftest` 用的是合成对象，没盖到读盘/解析路径。价值低，可单独补，不构成并入整条分支的理由。

---

## 附：同日 `claude/r10b-integration-1208` 的归属（不构成第三节）

`2aea6792`（12-08 20:09），2 文件 **+2/−2**，把两份 README 的 TypeScript `main` 行写成契约 `v1.26.0`。main 现在该行已是 **v1.31.0**（`README.md:321`），分支的值被后续发布取代。若轮到它：**不并入**，理由同第 1 节（旧版本号 + 同一行已有更新值）。

## 3. 剩余未评

口径：**12-11 及更早、未并入 main 的 `claude/*` 分支**共 12 条。本单前已评 `goofy-swanson`（12-11）；本单评 `priceless-allen`、`supply-waiver`，附录判 `r10b-integration`，合计已评 4 条。**剩 8 条未评**：`nice-elbakyan`（12-01）、`peaceful-albattani`（11-27）、`wonderful-banach`（11-27）、`modest-allen`（11-26）、`elastic-kilby`（11-18）、`sleepy-hypatia`（11-15）、`wizardly-moore`（11-14）、`pgvector-decision`（11-12）。（若不计附录的 r10b，则为 9 条。）
