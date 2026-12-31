# 发布前标准程序（Release Precheck）

> 2026-08-21 确立（用户要求，作为 Release Gate 前置标准程序）。每次版本发布前必须执行，通过后才进入发布。

## 标准程序（三步，顺序执行）

### ① 代码审核（三方 + Code Economy，四层）

**四层独立审核 → 整合结果 → 落地改进**：

1. **阿里 code review（OpenCodeReview / `ocr` CLI，v1.13.10）**：**默认只审本次发布区间的 diff**——
   - **默认（省 token 档）**：`npm run review:ocr -- --from <prev-release> --to <release-branch>`
     - 固定 `--effort low`（1 轮；OCR 默认 `medium` 是 2 轮）、`--max-tokens 120000`、`--max-tokens-budget 120000000`；
     - 默认排除 JSON / lock / SCSS / i18n / specs / provenance 等低价值文件；
     - 跑完打印「组 / 文件 / 评论 / token / 估算成本」，摘要写入 `artifacts/ocr/`；退出码 `0=完整`、`2=有文件失败`、`1=整体失败`；
     - 有失败文件时用 `--resume <session-id>` 只补跑，不全量重来；
     - `--max-tools` 不要调：模板默认已是 50，小于默认不生效；
     - **基线**（2026-10-18，`v1.1.0..HEAD`，默认 `medium`）：407 文件 / 70 组 / 4,560 次调用 / 267.4M 输入 + 3.62M 输出 / 45m26s / ≈29.9 元。本档目标 **90–120M 输入 / 10–13 元**。
   - **全量**：`ocr scan`（全文件审查）**须单独说明**（谁要 · 为什么 · 预计成本）—— 2026-10-18 实测：一次全量扫 5 个仓 = **4438 次请求 / 42.54 元一小时**，而大多数文件自上次发版以来没动过（`P1-15`）。确需全量时用 `--path` 限定本次动过的目录，并带 `--max-tokens-budget`；`scan` 没有 `--effort`，省 token 靠 `--no-plan` / `--no-dedup` / `--no-summary` 与范围控制。
   - **脚本入口（强制默认档）**：`./scripts/ocr-review-default.sh`——自动取上一发布 tag 与当前分支、打印区间与改动文件清单后**转调 `npm run review:ocr`**（单轮低耗档、默认排除、跑完打印用量与成本）；`--print-range` 只看范围、不调 OCR；全量必须 `--full --reason "<谁要 / 为什么 / 预计成本>"`，否则退出码 2。
   - 或 Claude Code 会话内 `/open-code-review:delegate-review`（OCR 选文件/规则 + 宿主审查，免 key）
   - **Windows 本机：Smart App Control 拦截时改用 Docker 跑**（2026-11-16 `v1.4.2` 发布前置实测）——原生 `ocr` 报 `Error: spawn UNKNOWN`，是 npm 启动器拉起的 `opencodereview.exe` **未签名**、被 Windows 智能应用控制（强制模式）拦下；升级包无用（`1.13.10` 的二进制同样未签名）。
     - **怎么判断是这个问题**：对全局 npm 包内的 `@alibaba-group/ocr-win32-x64/bin/opencodereview.exe` 跑 `Get-AuthenticodeSignature`，`Status` 为 `NotSigned`；事件查看器的「代码完整性」日志对本次启动记录 **3077 / 3033**（进程「不满足企业签名级别要求」）。两条都对上才是它，别把其它启动失败一并归到这里。
     - **改法**：同一个包在 Linux 容器里原样可跑（智能应用控制管不到容器）。本机已装包装 `~/.keelbase-ocr/ocr-docker`，`%APPDATA%\npm` 下的 `ocr` / `ocr.cmd` / `ocr.ps1` 三个 shim 都指向它——照常跑 `npm run review:ocr -- ...` 或 `ocr review ...` 即在容器内执行，**命令与参数不用改**，`--effort low` / `--max-tokens*` 等默认档一并照旧。先启动 Docker Desktop（未启动时包装直接报错退出）；`ocr --version` 能输出版本即已走容器。
     - **镜像**：`keelbase-ocr:1.13.10`（`node:22-bookworm-slim` + `git` + `ca-certificates` + `npm i -g @alibaba-group/open-code-review@1.13.10`，Dockerfile 在 `~/.keelbase-ocr/Dockerfile`）。OCR 升级后改 Dockerfile 里的版本并 `docker build -t keelbase-ocr:<version> ~/.keelbase-ocr` 重建。
     - **包装不可用时手工起容器**（在主仓根执行；容器内 git 是 2.39.5，OCR 会提示「最低 2.41」但继续）：
       `docker run --rm -i -v <主仓根>:/repo -v ~/.opencodereview:/root/.opencodereview -w /repo -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0='*' keelbase-ocr:1.13.10 ocr review --from <prev-release> --to <release-branch>`
     - **不改范围口径**：这段只回答「Windows 上怎么把 OCR 跑起来」，默认仍是上面 `P1-15` 的「只审发布区间 diff」，全量仍须单独说明。
2. **Claude Code 自带 code review**：对同一 diff 跑 Claude 的多维代码审查（正确性 / 安全 / 性能 / 简化 / 测试覆盖）。
3. **code-review skill（mattpocock，2026-08-28 安装）**：对同一区间跑双轴评审——Standards（是否符合仓库编码规范）与 Spec（是否符合源 issue/spec 要求），两轴并行子代理，结果并排报告。触发方式：`/code-review <commit|branch|tag|merge-base>`。
4. **AI Code Economy Review（`/ai-code-economy-review` skill）**：对同一区间跑 Code Economy 审查（第四层，**不重复**前三层职责）——只检查 Necessity / Reuse / Simplicity / Proportionality / Deletion / Maintainability，重点发现 unnecessary code、reuse opportunity、AI-generated duplication、unnecessary abstraction、speculative engineering、wrapper、dead code、excessive complexity、disproportionate code expansion、deletion opportunity。判断原则：LOC 是信号非质量分（结合 Requirement/Implementation Complexity 判断 Proportionality）；KeelBase 的 Security/Governance/Audit/Transaction/Domain/Plugin/Protocol/External integration 边界 abstraction 不因「单一实现」判垃圾，需具体证据；Finding 必须区分 FACT/SUSPECTED + 给出 Severity/Category/File/Line/Evidence/Reason/Recommendation/Confidence；推荐动作按 `DELETE > REUSE > SIMPLIFY > CONSOLIDATE > REFACTOR > ADD`；默认 review-only 不改码。输出 Verdict：PASS / WARN / REFACTOR / REJECT。
5. **整合**：合并四层意见，去重、分级（阻塞 / 建议 / 风格），阻塞项必须修复；建议项择优落地；改进提交回 main。

> **四层固定（2026-08-31 定案）**：Code Review 只保留这四层——`OpenCodeReview → Claude Review → mattpocock Standards+Spec → AI Code Economy → Consolidated Decision`。**不继续增加第五/第六层 Review**（四层已足够重；Code Economy 是横向判断层，不是第五个垂直检查器）。

#### 四层速查对照（避免混淆）

| 层 | 工具 | 常见误记 / 别名 | 说明 |
|---|---|---|---|
| 1 | OpenCodeReview（阿里 `ocr` CLI） | 「三方代码规范/质量 Review」 | 对发布区间 diff 审查；delegate 模式免 key |
| 2 | Claude 自带 code review | —（常被遗漏） | 正确性 / 安全 / 性能 / 简化 / 测试覆盖多维审查 |
| 3 | code-review skill（mattpocock） | 误拆成「规范 Review + Spec Review 两层」 | **一层的双轴**：Standards（仓库编码规范）‖ Spec（源 issue/spec 符合性），两轴并行子代理并排报告 |
| 4 | AI Code Economy Review | 常被误记为「Fowler Code Smells / 结构性 Review」 | 横向判断层：Necessity / Reuse / Simplicity / Proportionality / Deletion / Maintainability；结构性坏味道（死代码/过度抽象/复杂膨胀）归此层判断，**无单列 Fowler 层** |

> **对照要点**：① Standards 与 Spec 是第 3 层**同一层的两个轴**，不是两层；② 没有单列的「Fowler Code Smells」层——坏味道判断归 Code Economy 层（Code Economy 是横向判断层，非第五个垂直检查器）；③ 第 1、2 层（OCR + Claude 自带）最常被遗漏，别只记 mattpocock + Code Economy 两层。

### ② 全量测试

| 套件 | 命令 | 门槛 |
|------|------|------|
| 后端单测 + 覆盖率 | `cd Server-NestJS && npm run test:cov` | statements≥86 / branches≥72 / functions≥81 / lines≥86 + 安全模块分档门控（statements≥85） |
| 后端 e2e | `npm run test:e2e` | suite 全过 |
| 前端 vitest（Web-Admin-Vue） | `cd Web-Admin-Vue && npm test` | statements≥32 / branches≥75 / functions≥54 / lines≥32 |
| Flutter 测试 | `cd Front-Flutter && flutter test --coverage` | 行覆盖 ≥45% |
| 生成器/CLI | `node --test scripts/keelbase-init.test.mjs` + `node --test scripts/keelbase-plugin.test.mjs` | 全过 |
| Gate 1 Golden Application | `./scripts/verify-golden-application.sh` | 9 项 PASS（AI CRM 一次跑通闭环 + Build + Provenance）|
| 文档-端点一致性 | `node scripts/verify-endpoint-docs.mjs` | 声明端点（CLAUDE.md §9）全在代码中，0 条缺失 |
| 契约成员性发版闸 | `npm run check:contract-release-gate` | pin 远端可达 · README=pin 的 tag · 由上一发布 tag 切出 · 声称的能力都有实现方（缺一样即红；仅远端读不出时退 4——仍非 PASS，见下「红的两种含义」） |
| Release Gate | `./scripts/release-gate.sh` | 确定性 Gate 全 PASS |
| 发布镜像冒烟 | `bash scripts/image-smoke.test.sh`（自检）· CI job `smoke` 跑 `scripts/image-smoke.sh` | 空密钥与轮询超时两条负向控制各自 fail-loud；真实镜像 exit 0 |
| 治理库迁移一致性 | `cd Server-NestJS && npx jest src/config/governance-migrations.spec.ts` | 本次 diff 若触及 `src/governance-shared/entities/*.ts` 或 `src/common/audit-chain/audit-chain-lock.entity.ts`，必须有对应的 `src/migrations-governance/` 迁移并在 `src/config/governance-migrations.ts` 登记，用例全绿；CHANGELOG 写明治理库迁移状态（当前 `migrationsRun: false` —— 迁移已具备、启动不自动执行） |

> 治理库迁移链已接线但未启用（`migrationsRun: false`）：这一项证明的是「实体 ↔ 迁移链一致、SQLite 分支能在空库上跑」，**不是**生产启动会自动建表。开关打开须单独过 PG 窗口，见 [operations.md](operations.md) §3。

#### 契约闸红的判读（硬规则）

契约成员性发版闸红时，**先读失败判据的原文，再决定怎么办**——两种红的处置相反：

| 判据原文 | 含义 | 处置 |
|---|---|---|
| `pin <sha> 不在 … 的任何 ref 上` | **真漂移**：pin 指向的提交没有被契约远端任何分支/tag 命名 | 停。前移 pin 到契约远端 `main` 的最新尖端，提交、重推、等新 CI；不得对同一 tag 继续 |
| `无法核验 / UNVERIFIED`（网络、代理、超时） | **环境**：判据本身没被读到 | 先 `git ls-remote <契约远端> refs/heads/main` 探活，修网络/代理后重试；**不得因此移动 pin**；仍 UNVERIFIED 就报「无法核验，不是绿」并停 |

动手前先探活一次，并把这次探活读数写进发布记录。把 UNVERIFIED 当绿、或把网络问题当漂移去动 pin，都是把「没读到」伪造成「读到了」。
（2026-11-17 v1.4.2 实测：早间 C1 红是真漂移——契约 `main` 在 CI 启动前 16 秒前进一笔；同一周另一次 C1/C2 红是 UNVERIFIED，复跑即绿。同一条命令、相反处置。）

#### 契约发版闸：红的两种含义（硬规则）

> 由来：v1.4.2 发布期间（11-16 / 11-17 / 11-18）契约闸红了三次——两次是本机到 GitHub 的 git 通道不可达（C1/C2 `UNVERIFIED`），一次是**真漂移**（pin `954ff7c` 落后契约 main `2c7f229`）。两种红都不是通过（判了不过退 1，仅远端读不出退 4），处置却相反：把 `UNVERIFIED` 当成漂移去前移 pin，会把 pin 指向未推送的提交，让 `actions/checkout submodules: true` 的 job 大面积检出失败。**先读判据原文，再决定动作。**

**运行前先探活**（通道不通时，后面的红项说明不了 pin 的任何事）：

```bash
git -C Server-NestJS/specs/protocol ls-remote --exit-code origin refs/heads/main
```

- 退出码 0 ⇒ 远端可读，继续跑闸；
- 非 0 ⇒ 通道不通：先按下面「环境」行处理，**不要**此时跑闸并据其红项做判断。

**红项按判据原文分流**（`node scripts/check-contract-release-gate.mjs`；判了不过退 1、仅远端读不出退 4，两者都不是 PASS——别把 4 当绿，也别用退出码区分漂移与环境）：

| 判据原文（逐字） | 含义 | 处置 |
|---|---|---|
| `✗ C1 pin 在远端可达`，证据行 `pin <sha> 不在 <url> 的任何 ref 上` | **真漂移**：pin 是一个远端不认识的提交（通常是契约 main 前进了、本仓 pin 没跟上） | **停**。把 pin 前移到契约远端 `main`（`git -C Server-NestJS/specs/protocol ls-remote origin refs/heads/main` 取 sha），随发布分支合并、重推，**等这笔提交在新 CI run 上绿**再继续；不得跳过 CI 直接打 tag。 |
| `✗ C1 pin 在远端可达 —— 无法核验 / UNVERIFIED`（C2 `README 声称的 tag 在远端 —— 无法核验 / UNVERIFIED` 同理） | **环境**：远端读不出（代理 / 网络 / 443 不可达），整体退出 4。pin 是否漂移**没有任何证据** | **先验代理与连通性，可重试；不得移动 pin**。用 `gh api` / `curl` / 裸 `git ls-remote` 三路对照，确认是网络而不是漂移。恢复后**同一棵树**重跑应回 PASS。 |
| 重试后仍 `UNVERIFIED` | 未核验 | 报「**无法核验，不是绿**」并**停**。不得以「其它判据绿了」为由放行，也不得据此前移 pin 或改 README。 |

**重试窗口**：网络红每 5 分钟重跑一次，最多 40 分钟；到点仍 `UNVERIFIED` 按上表最后一行停。

**已知排查手段（环境层，不入仓）**：本机 git 改走 HTTP/1.1 可绕开部分代理 / 中间盒问题。以环境变量方式只影响单条命令，别写进仓库或全局 `git config`：

```bash
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  node scripts/check-contract-release-gate.mjs
```

本机代理目前由环境变量 `HTTPS_PROXY` 提供（`git config` 里没有 `http.proxy`）；换代理 / 直连同样用临时环境变量覆盖。

#### 发布窗口内契约仓冻结 + pin 双时点复核（清单）

> 由来：v1.4.2 的 C1 真漂移，起因是契约仓 main 在本仓 CI 启动前 16 秒前进了一笔；当晚靠人工建 `hold/` 分支才躲过夜间推送。这里把做法写成清单，不靠记得。

- **窗口定义**：**推 main 前 30 分钟**起，至**发布 tag 推完**为止。
- **窗口内契约仓不得前进**：不向契约仓 `main` 推任何提交；自动化推送脚本对契约仓的推送应跳过（脚本侧改动另行落地，本条只约束动作）。
- **两个复核点**，每次都要求 `pin == 契约远端 main`，否则停：

| 复核点 | 做什么 | 不等时 |
|---|---|---|
| ① **推 main 前** | `git -C Server-NestJS/specs/protocol ls-remote origin refs/heads/main` 取远端 sha，与 `git -C Server-NestJS/specs/protocol rev-parse HEAD` 比对 | 停，按「真漂移」处置（前移 pin、重推、等新 CI），**不推 main** |
| ② **打 tag 前**（CI 绿之后） | 同一比对再做一次 | **停，不打 tag**；先按漂移处置并等新 CI |

- **无法冻结时**（例如定时推送无法暂停）：在契约仓建 hold 分支保留当前尖端、本地契约 `main` 退回复核点（v1.4.2 的实际做法），或**临时不推契约仓**——两者都要让窗口结束前远端 `main` 不变。
- 两个复核点的读数（远端 `main` sha 与 pin）写进发布记录 / Release Precheck 执行记录。

### ③ 提高测试覆盖率

- 全量跑 `test:cov` / `flutter test --coverage` / vitest 覆盖率后，对比上一版：
- **覆盖降级或未达标 → 必须补测试提升**（新增模块/文件的最低覆盖缺口优先）
- 目标：发布时后端 statements ≥ 门槛且不低于上一版；安全模块分档门控通过

### ④ 版本 bump 与版本对账

**两层版本，别混**（2026-09-22 松绑：清单版本与产品版本分开）：

- **产品版本**（一个）= 根 `package.json` 的 `version`，**唯一真源**。它被两处**运行时权威**读取，
  而两者读的是**两个不同清单**：
  - `scripts/generator/manifest.mjs` 的 `generatorVersion()` → 写进生成物
    `.keelbase/manifest.json` / `.keelbase-provenance.json`（来源身份）
  - `Server-NestJS/src/app-version/app-version.config.ts` → `/app/version`、管理台「应用版本」行
- **各端清单版本**（packaging）= 各 `package.json` / `pubspec.yaml` 自带，**可独立于产品号**。

**发版只需 bump 这些**（= 发版线成员，须 == 产品版本）：

| 清单 | 说明 |
|------|------|
| `package.json`（仓库根） | 产品版本真源 + 生成器来源身份读取源 |
| `Server-NestJS/package.json` | 后端运行时版本（`/app/version`） |
| 各 lockfile 根版本字段 | `version` + `packages[""].version`，跟随**其自身清单** |
| 前端**显示**版本常量 | Flutter `app_constants.dart` 的 `appVersion` 跟随产品版本 |

**不必再跟着 bump**：`Web-Admin-Vue` / `Front-Flutter` 的清单版本（各自持版），
以及 `Web-Admin-React`（预览版，未表态转正）。

门禁：`node scripts/check-version-parity.mjs`（CI job `version-parity`）。除了成员与 lockfile，
它还会**直检**两个运行时权威源仍在发版线成员内——防「权威源停更 → 生成物错版 + doctor 自比成假绿」
（2026-09-16 事故的原形），以及前端显示版本常量掉队（原门禁的漏）。

### ⑤ 文档同步（版本线 · 示例版本号 · 状态类）

**触发**：分三档——
- **每版都做**：**「示例 / 样本里的具体版本号」**（下表最后一行）—— 它钉的是产品版本，随每次发版变化。
- **每版都做（顺带，很便宜）**：**「状态类文档」**（自称活清单 / 声明了状态日期者，见下「状态类文档」）—— 其**状态日期距本次发布 ≥ 一个季度** 时逐条复核并更新。
- **仅版本线变更时做**：本次发布**开启新版本线**（如 `1.0.x` → `1.1.x`）或**改变某条线的状态**（转为当前线 / 转为已冻结）时，对**整张表**。**纯 patch 发布（同一线内）只做上面两档。**

把文档的表述对账到已发布实况：

| 文档 | 需核对的表述 |
|------|-------------|
| `docs/versioning.md` | 「版本线」表（哪条是当前线、哪条已被取代）· Current / Superseded 小节 · 「应用协议」本次新增项的描述 |
| `SECURITY.md` | 「受支持的版本」段（当前发布线、是否维护 LTS 分支） |
| 其它引用版本线的文档 | 如 `docs/protocol-trust-proof-card.spec.md` 的代码基线 pin |
| 示例 / 样本里的具体版本号 | 如 `docs/module-protocol.md` 的示例 manifest（`generatorVersion` / `protocol`）——**每版都要对** |

> **2026-10-09 教训**：v1.1.0（2026-10-05）发布后，`docs/versioning.md` 仍把 `1.0.x` 列为当前线、`1.1.x` 标为待触发，`SECURITY.md` 仍写 pre-1.0。本条即为此补。
> **2026-10-10 补**：`docs/module-protocol.md` 的示例 manifest 曾停在 `generatorVersion 0.9.1` / `protocol 1.0` ⇒ 增「示例 / 样本里的具体版本号」一行（**每版**都要对，不受线变更触发限制）。

#### 状态类文档（自称「活清单」/ 带状态日期）

这类**最容易烂**：只靠人自觉维护，**停摆几个月也没人报警**。2026-10-10 实测 —— `docs/enterprise-readiness.md` 停摆两月，逐条复核后**四处更正里三处是「早已具备却记成待办 / 押后 / 失败」**（前端 RBAC · K8s 蓝绿 · weapp 构建）。

**规则**：凡**声明了状态日期**或自称**活清单 / 随版本更新**的文档 —— **状态日期距本次发布 ≥ 一个季度** ⇒ 逐条复核并更新（**非 ✅ / 待办行必核，已 ✅ 行抽查证据**），复核后**更新状态日期**；**新增此类文档时在下面登记**。

| 状态类文档 | 状态标记位置（发版时看一眼） |
|---|---|
| `docs/enterprise-readiness.md` | 顶部「状态日期：…」 |
| `docs/manual/codebase-health-audit.md` | 顶部「首次全库体检：…」+ §5「待办（未做项）」 |

### ⑥ 发布窗口纪律（推送 main → tag 推完）

发布窗口 = 推 main 前 30 分钟 → tag 推到远端完成。窗口内三条硬规则：

1. **契约仓冻结推送。** 在 `../release-window.lock` 放锁文件（首行写 `vX.Y.Z TIP=<sha>`）；`KeelBase-Private/scripts/push-all-repos.sh` 见到锁会跳过 `keelbase-contract` 的全部推送目标（推送、核对前快进、推后核对），日志记 `SKIP … 发布窗口锁`。tag 推完后删除锁。契约仓在窗口内前进一笔，就会让父仓 pin 落后、C1 红、CI 失败（2026-11-17 早间实测：CI 启动前 16 秒的前进）。
2. **pin 两时点复核。** 推 main 前 2 分钟与打 tag 前各跑一次 `node scripts/check-contract-release-gate.mjs`（带 `http.version=HTTP/1.1`）；两次都必须 PASS 且输出里的 pin 等于契约远端 `refs/heads/main`。任一次不 PASS 就停，不打 tag。两次读数（pin sha、远端 sha、C1–C5 结论）写进发布记录。
3. **tag 的位置。** tag 必须打在**推送后远端 main 的同一个 sha** 上（显式 TIP）；本地 HEAD 一旦前进就停——`release-1-4-2-tag-1117` 的做法（显式 TIP、HEAD 前进即停、推 tag 前 lineage 预演）。

### ⑦ 发布文本覆盖与同源（打 tag 之前）

两条硬检查，`scripts/check-release-texts.mjs` 一个脚本两种模式，纯本地、不联网。退出码：`0` 通过 · `1` 有问题 · `2` 输入读不出（参数 / git / tag / JSON）。

**1. 覆盖校验——上一 tag 以来的产品提交，条条有交代。**
改动过产品路径（`Server-NestJS/src`、`Web-Admin-Vue/src`、`Front-Flutter/lib`、`Web-Admin-React/src`）的每个非合并提交，都必须在覆盖表里有一笔。仅改测试、文档、`.keelbase-provenance.json` 的提交与合并提交不计入——**由脚本判定，别手工排除**。

覆盖表放 **`handoff/release-coverage-vX.Y.Z.json`**（仓外，随该版发布记录一起归档），每条：

```json
{ "sha": "0705a4a8", "kind": "user-visible", "text": "Highlights 5 / 亮点 5" }
{ "sha": "1e673cee", "kind": "internal", "reason": "两处可选注入改显式令牌；树内无 provider 注册，回退值不变" }
```

`kind`：`user-visible`（必填 `text`，写它在 CHANGELOG/发布说明里的定位）· `internal`（必填 `reason`）· `docs`。sha 可用缩写。

```bash
node scripts/check-release-texts.mjs --prev-tag v1.4.1 --tip <打 tag 的提交> --coverage ../handoff/release-coverage-vX.Y.Z.json
```

区间内有提交没归类、覆盖表里有提交不在区间（陈旧）、条目不合规 → 逐条点名并 `exit 1`；有红就停，别打 tag。

**2. 文本同源——tag 正文就是发布说明那份文件。**
打 tag 用 `git tag -a vX.Y.Z -F ../handoff/release-notes-vX.Y.Z.md`，然后在推 tag 前核对：

```bash
node scripts/check-release-texts.mjs --tag vX.Y.Z --notes ../handoff/release-notes-vX.Y.Z.md
```

行尾与末尾换行从宽，其余不一致即 `exit 1` 并报首个差异行。这一条取代「另存一份 `vX-tag-message.txt` 做对照」——两份并存正是 v1.4.2 符号差异的来源。

> **为什么有这一步**：v1.4.2 的 tag 树里带着一笔用户可见的安全修复（`0705a4a8`，非 JSON 兜底的单引号键打码），而当时冻结的 CHANGELOG、发布说明、tag 正文三处都没写——发布文本冻结之后落地的提交，没有任何机制与文本对账。该版复盘 §4 I2 即此条。

## 执行记录

每次发布前执行后，在 CHANGELOG/发布记录记一笔：

```text
Release Precheck（<日期>）：
- 四层 code review：阿里 X 条 + Claude 自带 Y 条 + code-review skill Z 条 + Code Economy K 条 → 修复 W 条阻塞项
- OCR 成本：X 组 / Y 文件 / Z token / ¥N（session <id>，effort low）
- OCR 抽查：<本次改动文件路径> → done（审过）/ failed（未审）
- 全量测试：后端单测/e2e/前端/Flutter/生成器 全过（覆盖率 backend xx% / flutter xx%）
- 覆盖率：较上版 +x.x% / 达标
- 文档同步：版本线文档（versioning.md / SECURITY.md）已同步（仅开新线 / 改线状态时）· 状态类文档已复核（仅其状态日期 ≥ 1 个季度时；未到期记「无需」）
- 发布文本：覆盖表（`handoff/release-coverage-vX.Y.Z.json`）N 笔产品提交全部有交代（user-visible n / internal m）· tag 正文与 `release-notes-vX.Y.Z.md` 一致（`check-release-texts.mjs` exit 0）
```

**Code Economy 观察记录**（v0.1 Observation，2026-08-31 起）：

```text
Release（<版本/日期>）：

Code Economy:
- Findings: N（High X / Medium Y / Low Z）
- 动作分布：Delete D / Reuse R / Simplify S / Consolidate C
- Critical: 0（必须为 0，否则阻塞发布）

Code Expansion Signal:
- AI generated: +X LOC
- Review deleted: -Y LOC
- Net: +Z LOC
- 观察：若长期「generated +1000 / deleted -20」→ AI 已干净；若「generated +1500 / deleted -500」→ 本层价值高（未来可形成 AI Code Waste Ratio，暂不做）

三维评估（观察期重点）：
- False Positive：是否误杀合理架构？（尤其 Audit/Governance/Security/Protocol 边界）
- False Negative：是否漏掉明显 AI Slop？
- Actionability：发现的问题最终是否真的 删除/复用/简化/合并？

连续积累 5～10 个 Release 后，据此决定是否升 v0.2（自动修复 / Score 等）。当前**冻结功能，只观察**。
```

## 相关

- [release-gate.md](release-gate.md) — Release Gate 五维判定
- `scripts/release-gate.sh` — 统一验证入口
