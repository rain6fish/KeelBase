# 供应链基线 11 条陈旧条目清理评估 — 2026-12-26

> 范围：`scripts/dependency-scan-baseline.json` 中 CI 报「不再触发」的 11 个匹配键（对应 18 条版本级条目），以及清理后的剩余基线。只评估、记录并剪除已证实的陈旧条目；不改门禁判据，不升级依赖，不删除整份基线文件。
> 读数来源：CI run `51876896098` / job `supply-chain`（`160386831888`，2026-12-26 09:23 +08），并用本机钉住的 `osv-scanner 2.7.0`（`D:/Rain6fish/.tools/osv-scanner/osv-scanner.exe`）对 main `8326d94b` 复跑，结果逐字一致：**生产 0 已知 0 新增；仅开发期 5 已知 2 新增；11 个基线键不再触发**。
> 认领核对：`KeelBase-Private/notes/会话认领约定.md` §3 无在途行与供应链基线相关（既有 supply-chain 行均已注销）。

## 结论

- 11 个键**全部属于「可删豁免」**：当前锁文件版本均已带修复，公告区间不再覆盖。
- **应升级 0 条**：没有仍在影响范围内的版本；未做任何依赖升级，锁文件未动。
- **保留 0 条**（指这 11 条中）：唯一曾经「无修复可升」的 `vue-i18n`，其 OSV 区间已修正为 `fixed 11.4.14`，安装版本 11.4.25 已在修复线之上，豁免理由随之失效。
- 清理后基线 **23 条 → 5 条**（去掉 18 条版本级条目）；剩 5 条仍在触发，全部为仅开发期，到期日不变。
- 门禁判据一字未改。门禁当前仍红，红在 **2 条 `parse5@7.3.0` GHSA-wp8c-jm64-5g84**（不属于本次 11 条，由 parse5 会话处理）。

## 11 条逐条判定

| # | scope | 锁文件 | 包@当前版本 | 公告 | 修复版本 | 判定 | 依据 / 动作 |
|---|---|---|---|---|---|---|---|
| 1 | dev | Web-Admin-React | `brace-expansion@1.1.22`、`5.1.2` | GHSA-6j4f-fj2g-mc7p | 1.1.19 / 5.0.10 | 可删豁免 | 两条实例均高于各自修复线（`scripts/dependency-scan-baseline.json:18,29`） |
| 2 | dev | Web-Admin-React | `brace-expansion@1.1.22`、`5.1.2` | GHSA-qhr7-859c-m2p7 | 1.1.20 / 5.0.11 | 可删豁免 | 同上（`:40,51`） |
| 3 | dev | Web-Admin-React | `js-yaml@4.3.2` | GHSA-2883-xcg3-v3hh | 4.3.2 | 可删豁免 | 安装版本恰为修复版本（`:62`） |
| 4 | dev | Web-Admin-React | `vite@6.4.6` | GHSA-587h-7wmj-h5pm | 6.4.4 | 可删豁免 | 高于 6.x 修复线；锁文件已无 5.x 实例（`:95,106`） |
| 5 | dev | Web-Admin-React | `vitest@3.2.7` | GHSA-5xrq-8626-4rwp | 3.2.6 | 可删豁免 | vitest 2.x → 3.2.7 后已修复（`:117`） |
| 6 | dev | Web-Admin-React | `zod@4.6.7` | GHSA-mrhx-c7xc-m3w5 | 4.6.6 | 可删豁免 | 高于修复线（`:128`） |
| 7 | dev | Web-Admin-Vue | `brace-expansion@1.1.22`、`2.1.8`、`5.1.2` | GHSA-6j4f-fj2g-mc7p | 1.1.19 / 2.1.5 / 5.0.10 | 可删豁免 | 三条实例均高于各自修复线（`:139,150,161`） |
| 8 | dev | Web-Admin-Vue | `brace-expansion@1.1.22`、`2.1.8`、`5.1.2` | GHSA-qhr7-859c-m2p7 | 1.1.20 / 2.1.6 / 5.0.11 | 可删豁免 | 同上（`:172,183,194`） |
| 9 | dev | Web-Admin-Vue | `js-yaml@4.3.2` | GHSA-2883-xcg3-v3hh | 4.3.2 | 可删豁免 | 安装版本恰为修复版本（`:205`） |
| 10 | dev | Web-Admin-Vue | `vite@6.4.6` | GHSA-587h-7wmj-h5pm | 6.4.4 | 可删豁免 | 高于 6.x 修复线（`:238`） |
| 11 | production | Web-Admin-Vue | `vue-i18n@11.4.25` | GHSA-mp7h-j8pr-w35w | 11.4.14 | 可删豁免 | OSV 记录已从「无上界」修正为 `fixed 11.4.14`，11.4.25 在修复线之上（`:249`） |

## 动作与影响面

- 动作：按匹配键 `scope|lockfile|package|id` 删除上述 11 个键下的全部条目（共 18 条，`brace-expansion` 与 `vite` 有同键多版本行），保留其余 5 条及其 `reason` / `owner` / `expiry`。
- 影响面：仅基线 JSON；门禁脚本、匹配键形状、triage 字段要求均未改。锁文件、`package.json` 未动，因此不需要 `npm ci`，也没有产物变化。
- 复跑判据：清理后应读「11 → 0 条不再触发」；仍应有 5 条已知开发期发现与 2 条 `parse5` 新增（后者仍使门禁 exit 1，直到 parse5 会话修复或按规矩登记）。

## 清理后仍保留的 5 条（仍触发，到期日 2027-02-08）

| 基线位置 | scope | 锁文件 | 包@版本 | 公告 | 保留理由 | 复审触发 |
|---|---|---|---|---|---|---|
| `scripts/dependency-scan-baseline.json:7` | dev | 根 `package-lock.json` | `uuid@8.3.2` | GHSA-w5hq-g745-h8pq | 仅开发期，经 autocannon 基准工具到达，不进产物 | 链路升级或公告清除；到期 2027-02-08 |
| `scripts/dependency-scan-baseline.json:18` | dev | Web-Admin-React | `tinypool@1.1.1` | GHSA-5gmw-xhrv-c9v3 | 仅开发期，经 vitest 到达；vitest 3.2.7 仍带此实例 | 升 vitest 或上游修 tinypool；到期 2027-02-08 |
| `scripts/dependency-scan-baseline.json:29` | dev | Web-Admin-React | `tinypool@1.1.1` | GHSA-85c8-ppgw-ccpr | 同上 | 同上；到期 2027-02-08 |
| `scripts/dependency-scan-baseline.json:40` | dev | Web-Admin-Vue | `tinypool@1.1.1` | GHSA-5gmw-xhrv-c9v3 | 仅开发期，经 vitest 到达 | 同上；到期 2027-02-08 |
| `scripts/dependency-scan-baseline.json:51` | dev | Web-Admin-Vue | `tinypool@1.1.1` | GHSA-85c8-ppgw-ccpr | 同上 | 同上；到期 2027-02-08 |

> 行号为清理后文件中的位置。保留条目的字段完整（`reason` / `owner` / `expiry` 均非空），无需改写。

## 复跑读数（2026-12-26，本机扫描器）

| 项目 | 清理前 | 清理后 |
|---|---|---|
| 基线条目数 | 23 | 5 |
| 「不再触发」的匹配键 | 11 | 0 |
| 仅开发期 已知 / 新增 | 5 / 2 | 5 / 2 |
| 生产 已知 / 新增 | 0 / 0 | 0 / 0 |
| 依赖扫描门 | exit 1（parse5 新增） | exit 1（同为 parse5 新增，与本次清理无关） |
| `npm` 审计门 | PASS（生产 high=0 critical=0） | 未重跑（锁文件未动；前值见左） |
| 门自测 `--selftest` | — | exit 0（红/绿/未核三类均符合判据） |

## 未做 / 边界

- 未处理 2 条 `parse5@7.3.0` GHSA-wp8c-jm64-5g84（另一个会话的修复面）；本次清理不会让门禁转绿。
- 未升级任何依赖：11 条中不存在「仍在影响范围」的版本。
- 未运行 `npm ci`：锁文件未变，无可重装的变化。
- 未推送、未合并。
