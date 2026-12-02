# C2 — Full reproducible delivery baseline on main HEAD (2026-12-01) / C2 — main HEAD 全量可复现交付基线（2026-12-01）

**English.** C2 of the 2026-11-29 weekly plan: run `scripts/delivery-baseline.sh` with all five
steps from clean checkouts of the three repositories' main HEAD, and record SHAs, commands, exit
codes and the host's actual JDK. This note reports what was run and what it read. Nothing was pushed,
tagged, released or changed in code or CI; the run is non-human, evidence ceiling E3, no E4.

**中文。** 本周计划 C2：从三仓 main HEAD 的干净检出出发，跑 `scripts/delivery-baseline.sh` 的五步全量，
记 SHA、命令、退出码与宿主实际 JDK。本件报告跑了什么、读到了什么。未推送、未打 tag、未发版、未改代码或
CI；非真人运行，证据上限 E3、无 E4。

---

## 1. Pins and remotes / 钉住的提交与远端

Head readings taken at 2026-12-01 07:44–18:30 (+08). The rule to satisfy is "three SHAs =
`origin/main`"; the table gives every run's actual pins, and the remotes each pin is compared with
follow below it.

| Run | KeelBase | KeelBase4J | KeelBase-Vue-Pro | All three = `origin/main`? |
|---|---|---|---|---|
| A–B | `3b60c1948b2c1bbf29be0ef984a90bb3dd4dbee2` | `8e6591fbd2d248d8e848c91976fe39f970a3c5fd` | `2765106118aec6a35832d4fd6db74ce297f77912` | no — Vue-Pro |
| C–D | `3b60c194` | `8e6591f` | `8756367cc031e07d887d4914d4cf545fd7f0ef73` | no — Vue-Pro |
| E | `3b60c194` | `8e6591f` | `3a5733953843e1c010334c9570b1bab67fe1857d` | no — Vue-Pro |
| F | `e0f62141585f60c63e9a67c41b19c9bee342a3c6` | `651422e337cd0b7a258b2a8f5a6a727cf80cc5aa` | `c01614c21e0dfd005292618e5eedd5a060ff0543` | **no — all three** |

Remotes at the time of writing (verified by `ls-remote`): KeelBase `origin`/`github` =
`3b60c194`; KeelBase4J `origin`(GitHub)/`gitee` = `8e6591f`; Vue-Pro `origin`(GitHub)/`gitee` =
`db2de327dd`. Local mains were `e0f62141` / `651422e3` / `c01614c2` — all three ahead of their
remotes, so run F cannot meet "three SHAs = `origin/main`" on any repository.

The local mains moved on the shared checkouts **during this session** (KeelBase `3b60c194` →
`e0f62141` after run E; 4J `8e6591f` → `651422e3`; Vue-Pro moved four times). A commit that lands
mid-run cannot be part of a pin already taken, so every tip is recorded and each run names its own.

The scheduled-push session (a peer session, "推送预检与执行单") has since **designated this
session's runs a rehearsal**: tonight's 19:14 push sends the three mains, and the **counting C2 run**
is theirs at 20:25 (`c2-1201b/`). It asks that no main receive a commit until that run finishes
(~21:30). This session complies: the report is committed only on `claude/kind-driscoll-f6f943`.

三份 SHA 于 2026-12-01 07:44–18:30（+08）现场读取。判据要求「三 SHA = `origin/main`」；上表列出每轮实际所钉，
钉住时对照的远端见下。

写本件时的远端（`ls-remote` 现场核过）：KeelBase `origin`/`github` = `3b60c194`；KeelBase4J
`origin`(GitHub)/`gitee` = `8e6591f`；Vue-Pro `origin`(GitHub)/`gitee` = `db2de327dd`。本地 main 为
`e0f62141` / `651422e3` / `c01614c2` —— 三仓都领先各自远端，故 F 轮在任何一仓上都不满足「三 SHA =
`origin/main`」。

本地 main 在共用检出上于本会话进行中前移（KeelBase 在 E 轮后 `3b60c194` → `e0f62141`；4J
`8e6591f` → `651422e3`；Vue-Pro 前移了四次）。中途落地的提交不能算进已取的 pin，故每个 tip 各自记录、
每轮注明所用。

定时推送会话（同级会话「推送预检与执行单」）已把本会话各轮**定为彩排**：今晚 19:14 的推送会推三仓 main，
**计数 C2 轮**归它在 20:25 跑（`c2-1201b/`）。它要求在那一轮结束前（约 21:30）不向任何 main 提交；本会话
照办 —— 报告只提交在 `claude/kind-driscoll-f6f943` 分支。

## 2. Environment and JDK / 环境与 JDK

`environment.txt` (written by the script) reads:

```
host: MINGW64_NT-10.0-26300 3.6.7-fb42d713.x86_64 x86_64
node: v24.22.2 · npm: 11.14.1 · maven: 3.9.16 · docker: 29.9.2 · flutter: 3.47.2 · git-bash: 5.3.9
java: openjdk version "17.0.20.1" 2026-08-18
```

The criterion "`environment.txt`'s JDK matches the host" **holds**: a live `java -version` on the
host during this session also reads `openjdk 17.0.20.1 2026-08-18 (Temurin-17.0.20.1+1)`. The Java
host build does not use this default: it runs through `scripts/jdk25.sh`, which resolved **Temurin
25.0.4.1** at `/d/Develop/jdk-25`; the built `yudao-server.jar` carries `Build-Jdk-Spec: 25` and its
class files are major version 69 (Java 25). The CI JDK 25 legs are reported, never counted (Q4).

判据「`environment.txt` 的 JDK 与宿主一致」**成立**：本会话现场 `java -version` 同样读出
`openjdk 17.0.20.1 2026-08-18（Temurin-17.0.20.1+1）`。Java 宿主构建不用这个默认 JDK：它走
`scripts/jdk25.sh`，解析到 `/d/Develop/jdk-25` 的 **Temurin 25.0.4.1**；构建出的 `yudao-server.jar`
写着 `Build-Jdk-Spec: 25`、class 文件主版本 69（Java 25）。CI 的 JDK 25 腿只报告、不计入（Q4）。

## 3. Runs / 五轮运行

All evidence is under `D:/Rain6fish/.delivery-baseline/c2-1201/` **outside** the repository: the
host's access log records request bodies, so `audit-host.log` contains plaintext demo logins (the
same reason Q5 kept it out). Checkouts were fresh local clones detached at the pins; `node_modules`
was copied from the shared KeelBase checkout (lockfiles unchanged between `ef276e98` and
`3b60c194`), and the contract submodule was initialised at `0d45fa19` (v1.24.0).

| Run | Steps | Pins (KeelBase · 4J · Vue-Pro) | Start → End (UTC) | Exit | Evidence |
|---|---|---|---|---|---|
| A | `--steps all` (literal) | `3b60c194` · `8e6591f` · `2765106118` | 11-30 23:52:21 → 23:54:20 | **0** | `evidence-00-steps-literal-all/` |
| B | `ci,checks,e2e,rehearsal,audit` | `3b60c194` · `8e6591f` · `2765106118` | 11-30 23:55:08 → 12-01 00:09:28 | 1 | `evidence/` |
| C | `ci,checks,e2e,rehearsal,audit` | `3b60c194` · `8e6591f` · `8756367cc0` | 12-01 00:11:07 → 00:17:13 | 1 | `evidence-r2/` |
| D | `audit` (isolated Maven repo) | `3b60c194` · `8e6591f` · `8756367cc0` | 12-01 00:18:28 → 00:21:45 | 0 | `evidence-r3-audit/` |
| E | `ci,checks,e2e,rehearsal,audit` (default `~/.m2`, after §6.2 fix) | `3b60c194` · `8e6591f` · `3a573395` | 12-01 00:32:04 → 00:42:53 | 1 | `evidence-r4/` |
| F | **`--steps all`** (the §6.1 fix; all five steps ran) | `e0f62141` · `651422e3` · `c01614c2` | 12-01 10:14:04 → 10:22:28 | 1 | `evidence-r5/` |

Run A is kept because it exposes a script trap (§6.1): passing `--steps all` **literally** matches
no step and the script exits **0** having taken only the two meta readings — a false green. Run B is
the full run on the tip that existed at session start; run C repeats it on the next tip; run D
repeats only the audit half against an isolated Maven repository (§6.2); run E is the full run on
`3a573395` **after** the user approved the `~/.m2` fix, so the audit is read in the default
environment on published bytes. Run F is the rehearsal at the current local mains, run with
`--steps all` **as the plan words it**: on `e0f62141` (the §6.1 fix) the driver log shows sections
(a), (b1), (b2), (c) and (d) — the five steps actually ran, so the trap is gone at this pin.

全部证据在仓外 `D:/Rain6fish/.delivery-baseline/c2-1201/`：宿主访问日志会记请求体，`audit-host.log`
因而有明文演示账号登录（与 Q5 留仓外同理）。检出为本地克隆、detach 在钉住的提交；`node_modules` 从共用
KeelBase 检出复制（`ef276e98`→`3b60c194` 间 lockfile 未变）；契约子模块初始化在 `0d45fa19`（v1.24.0）。

A 轮保留是因为它暴露脚本陷阱（§6.1）：字面传 `--steps all` **不匹配任何一步**，脚本只取两条元读数就
**exit 0** —— 假绿。B 轮是会话开始时的 main tip 全量；C 轮在下一个 tip 全量；D 轮在隔离 Maven 库上只复跑
审计半（§6.2）；E 轮是用户批准 `~/.m2` 修复之后、在 `3a573395` 上的全量 —— 审计在默认环境、发布字节上读出；
F 轮在当前本地 main 上、**按周计划原话传 `--steps all`** —— 在 `e0f62141`（§6.1 修复）上驱动日志出现
(a)、(b1)、(b2)、(c)、(d) 五节，五步真跑，该 pin 上陷阱已消失。

## 4. The six criteria / 六判据

From run B (Vue-Pro `2765106118`), the full six-criteria reading:

| # | Criterion | Status | Reading | Evidence |
|---|---|---|---|---|
| 1 | checkout:clean | PASS | three checkouts clean at the recorded HEADs | `logs/driver.log` |
| 2 | ci | **FAIL** | KeelBase `3b60c194` CI success (run `46407699190`, event push); 4J `8e6591f` CI success (run `46427745177`, both JDK 25 legs success — reported, not counted); **Vue-Pro `2765106118`: no CI run exists for this commit — not green** | `logs/ci.txt`, `ci.json` |
| 3 | check:all | PASS | `[check-all] 36/36 全过（63.4s）`, exit 0 | `logs/check-all.log` |
| 4 | e2e | PASS | exit 0; 4 shards; 49 suites; **478 tests** (129 + 76 + 210 + 63) | `logs/e2e.log` |
| 5 | release-rehearsal | PASS | image `keelbase:delivery-baseline-20261201000139`, id `sha256:914cba22acbe898c749e4f38fb2698ee58f245ae92b1e6f533a421dd8a2b8a9e`, 910,752,654 bytes; `pushed: no`, `tagged: no` | `logs/rehearsal.log`, `readings.txt` |
| 6 | audit-reader | PASS | two-cases gate **86 ok / 0 failed**; `block`/`approve`/`decision` **6/6 cells each**; acceptance reading EXIT 0: R1/R1b/R2/**R3 `/audit/verify valid=true checked=9`**/**R4 second entry aligned on `crm_customer#1` / `2026-12-01 08:09:14 UTC+08:00` / `#9001`**/R7 PASS, R5/R6/R8 SKIP (no CSVs) | `logs/audit-*.log`, `readings.txt` |
| + | evidence | PASS | environment, readings, ci.json, SUMMARY, logs all present | `evidence/` |

Run C (Vue-Pro `8756367cc0`) repeats the same readings: `check:all` 36/36 (51.8s), e2e exit 0,
rehearsal image `keelbase:delivery-baseline-20261201001510` (`sha256:84dbcb39…`), CI **FAIL** (no
run at `8756367cc0` — unpushed), audit **UNVERIFIED** in the default environment (§6.2), evidence
PASS. Run D reads the audit at `8756367cc0` with published runtime bytes: **PASS** — preflight
"0.1.22 as pinned matches the bytes actually resolved (3 comparisons)"; gate **86 ok / 0 failed**;
`block`/`approve`/`decision` 6/6; `/audit/verify valid=true checked=9`; second entry aligned on
`crm_customer#1` / `2026-12-01 08:21:19 UTC+08:00` / `#9001`; acceptance EXIT 0.

Run E (Vue-Pro `3a573395`, default `~/.m2` after the §6.2 fix) repeats the full set: `check:all`
36/36 (57.2s), e2e exit 0 (49 suites, 478 tests), rehearsal image
`keelbase:delivery-baseline-20261201003726` (`sha256:979ba05f…`), CI **FAIL** (no run at
`3a573395` — unpushed), audit **PASS** in the default environment — preflight equal on all three
comparisons, gate **86 ok / 0 failed**, cells 6/6 each, `/audit/verify valid=true checked=9`, second
entry aligned on `crm_customer#1` / `2026-12-01 08:42:35 UTC+08:00` / `#9001`, acceptance EXIT 0.

Run F (KeelBase `e0f62141` · 4J `651422e3` · Vue-Pro `c01614c2`, `--steps all`) reads: `check:all`
36/36 (52.5s), e2e exit 0 (49 suites, 478 tests), rehearsal image
`keelbase:delivery-baseline-20261201101804` (`sha256:a87c1b95…`, 910,752,081 bytes; `pushed: no`,
`tagged: no`), **CI FAIL — no run exists at any of the three pins** (all three local mains are
unpushed), audit **PASS** in the default environment — preflight equal on all three comparisons,
gate **86 ok / 0 failed**, cells 6/6 each, `/audit/verify valid=true checked=9`, second entry
aligned on `crm_customer#1` / `2026-12-01 18:22:17 UTC+08:00` / `#9001`, acceptance EXIT 0.
`--steps all` selected and ran the five steps (§6.1 fix exercised in situ).

**At these pins the verdict is: not achieved — 未达成.** Five of the six criteria pass; `ci` fails
for one named reason — the pinned commits have no CI run because they are not pushed (in runs B–E
only Vue-Pro failed; in run F all three local mains are unpushed). The failure is not a code or
runner failure; it is a pin-vs-origin deviation. These runs are the rehearsal; the counting run is
§9.

B 轮（Vue-Pro `2765106118`）的六判据全量读数见上表。C 轮（`8756367cc0`）读数相同：`check:all` 36/36
（51.8s）、e2e exit 0、彩排镜像 `…20261201001510`、CI **FAIL**（该提交无运行 —— 未推送）、审计在默认
环境 **UNVERIFIED**（§6.2）、evidence PASS。D 轮以发布字节读 `8756367cc0` 的审计：**PASS** —— 预检
「钉住的 0.1.22 与实际解析到的字节一致（3 处比对）」；两档门 **86 ok / 0 failed**；三档各 6/6；
`/audit/verify valid=true checked=9`；第二入口在 `crm_customer#1` / `2026-12-01 08:21:19 UTC+08:00` /
`#9001` 三处对上；验收读数 EXIT 0。

E 轮（Vue-Pro `3a573395`，§6.2 修复后的默认 `~/.m2`）复跑全套：`check:all` 36/36（57.2s）、e2e exit 0
（49 套件、478 例）、彩排镜像 `keelbase:delivery-baseline-20261201003726`（`sha256:979ba05f…`）、CI
**FAIL**（`3a573395` 无运行 —— 未推送）、审计在默认环境 **PASS** —— 预检三处全等、两档门
**86 ok / 0 failed**、三档各 6/6、`/audit/verify valid=true checked=9`、第二入口在
`crm_customer#1` / `2026-12-01 08:42:35 UTC+08:00` / `#9001` 三处对上、验收读数 EXIT 0。

F 轮（KeelBase `e0f62141` · 4J `651422e3` · Vue-Pro `c01614c2`，`--steps all`）：`check:all` 36/36
（52.5s）、e2e exit 0（49 套件、478 例）、彩排镜像 `keelbase:delivery-baseline-20261201101804`
（`sha256:a87c1b95…`，910,752,081 字节；`pushed: no`、`tagged: no`）、**CI FAIL —— 三个 pin 都没有运行**
（三仓本地 main 均未推送）、审计在默认环境 **PASS** —— 预检三处全等、两档门 **86 ok / 0 failed**、
三档各 6/6、`/audit/verify valid=true checked=9`、第二入口在 `crm_customer#1` /
`2026-12-01 18:22:17 UTC+08:00` / `#9001` 三处对上、验收读数 EXIT 0。`--steps all` 选中并跑满五步
（§6.1 修复现场验证）。

**在这些 pin 上的结论是：未达成。** 六判据中五条成立；`ci` 有一条具名原因不成立 —— 钉住的提交没有
CI 运行，因为没推送（B–E 轮只有 Vue-Pro 不成立；F 轮三仓本地 main 都未推）。不是代码或 runner 失败，
是 pin 与 `origin/main` 的偏差。这些轮是彩排；计数轮见 §9。

## 5. Deviations, stated plainly / 偏差如实列出

1. **Local-path clones.** The script's checkouts were cloned from the local working copies
   (`git clone /d/Rain6fish/<repo>`), not from a remote, because Vue-Pro's main is not on a remote.
   Impact: the `image-remotes` reading names `D:/Rain6fish/KeelBase` (the clone's origin) instead of
   the public URLs; **the CI criterion is unaffected** — `delivery-baseline-ci.mjs` queries
   `api.github.com` by pinned SHA against fixed repository names, independent of the clone's remotes.
2. **Unpushed mains.** At runs B–E only Vue-Pro was unpushed, so the three-SHA condition failed for
   it alone; at run F **all three** local mains are unpushed (`e0f62141` / `651422e3` / `c01614c2`),
   so criterion 2 fails on every repository. Until the mains are pushed and CI runs at the pushed
   SHAs, this criterion cannot pass; this is "未达成（未推送）", never PASS.
3. **Mains moved mid-session.** KeelBase `3b60c194` → `e0f62141`; 4J `8e6591f` → `651422e3`;
   Vue-Pro `2765106118` → `8756367cc0` (~08:10) → `3a573395` (~08:30) → `9c50fd6e` (~09:00) →
   `c01614c2` (~18:00), all committed on the shared checkouts by concurrent sessions. Each run
   records its own pins; no reading was merged across tips.
4. **The `--steps all` trap (§6.1).** Run A's exit 0 is a false green and is not used as evidence.
5. **Concurrent stack.** Another session's `pdv-pg` / `pdv-redis` containers were up during the
   window; they were left untouched. This run's audit used its own containers and three free ports
   (`delivery-baseline-pg-bl1201000407`, host `127.0.0.1:51842`; run C `…bl1201001545`; run D
   `…bl1201001850`; run E `…bl1201003829`, host `127.0.0.1:64634`; run F `…bl1201101950`, host
   `127.0.0.1:59608`) and cleaned them up.
6. **Rehearsal, not the counting run.** The scheduled-push session designated this session's runs a
   rehearsal; the counting C2 run is `c2-1201b` tonight (20:25, after the 19:14 push). Nothing here
   is offered as the C2 counting evidence.

1. **本地路径克隆。** 脚本的检出从本地工作副本克隆（`git clone /d/Rain6fish/<repo>`），不是从远端 ——
   因为 Vue-Pro 的 main 不在任何远端。影响：`image-remotes` 读数写的是 `D:/Rain6fish/KeelBase`
   （克隆的 origin），不是公开 URL；**CI 判据不受影响** —— `delivery-baseline-ci.mjs` 按钉住的 SHA 向
   `api.github.com` 查询、仓名写死，与克隆的远端无关。
2. **main 未推送。** B–E 轮只有 Vue-Pro 未推，故三 SHA 条件只对它不成立；F 轮**三仓本地 main 都未推**
   （`e0f62141` / `651422e3` / `c01614c2`），判据 2 在每一仓上都不成立。在 main 推送、且 CI 在推送的 SHA
   上跑完之前，该判据不可能过；这是「未达成（未推送）」，绝不写 PASS。
3. **main 在会话中前移。** KeelBase `3b60c194` → `e0f62141`；4J `8e6591f` → `651422e3`；Vue-Pro
   `2765106118` → `8756367cc0`（约 08:10）→ `3a573395`（约 08:30）→ `9c50fd6e`（约 09:00）→
   `c01614c2`（约 18:00），均由并发会话提交到共用检出。每轮记录自己的 pin；没有跨 tip 拼接读数。
4. **`--steps all` 陷阱（§6.1）。** A 轮的 exit 0 是假绿，不作为证据。
5. **并发栈。** 另一会话的 `pdv-pg` / `pdv-redis` 容器在窗口内运行；未动它们。本轮的审计用自己的容器与
   三个空闲端口（`delivery-baseline-pg-bl1201000407`、宿主 `127.0.0.1:51842`；C 轮 `…bl1201001545`；
   D 轮 `…bl1201001850`；E 轮 `…bl1201003829`、宿主 `127.0.0.1:64634`；F 轮 `…bl1201101950`、宿主
   `127.0.0.1:59608`），跑完已清理。
6. **彩排，非计数轮。** 定时推送会话把本会话各轮定为彩排；计数轮是今晚的 `c2-1201b`（19:14 推送后
   20:25）。本件不作 C2 计数证据。

## 6. Defects found / 发现的缺陷

### 6.1 `--steps all` selects nothing and exits 0 / `--steps all` 不选任何步骤且 exit 0

`scripts/delivery-baseline.sh:26` documents `--steps LIST … (default: all)`; the default value at
line 61 is the expanded list `ci,checks,e2e,rehearsal,audit`, and `wants()` (line 99) matches only
exact comma-list members. A caller who follows the usage text and types `--steps all` gets **no
steps at all**, two meta criteria (`checkout:clean`, `evidence`), and **exit 0** — the operation
looks green while nothing ran. The weekly plan's own wording ("run `delivery-baseline.sh --steps
all`") triggers this. No code was changed in this session. **Fixed afterwards on KeelBase's local
main**: `ef2400f4` (merged as `e0f62141`, `--no-ff`) resolves the selection once — `all` expands to
the five steps, an unknown name and an empty selection exit 64 with a named error, and `--dry-run`
prints the selection without taking a reading. The fixing session verified it on a tree with the
contract submodule at `0d45fa19`: `scripts/*.test.mjs` **431/431** (the 5 new
`delivery-baseline-steps` cases pass), `--steps all` and no `--steps` both select the five steps
(rc 0), `--steps ci,bogus` reports `unknown step: bogus` (rc 64). Unpushed at the time of this note;
the fix's commit message cites this section. Evidence: `evidence-00-steps-literal-all/`.

`scripts/delivery-baseline.sh:26` 的用法写 `--steps LIST …（default: all）`；第 61 行的默认值是展开后的
列表 `ci,checks,e2e,rehearsal,audit`；`wants()`（第 99 行）只匹配逗号列表里的精确成员。照用法文字写
`--steps all` 的调用者得到**一步都不跑**、只有两条元判据（`checkout:clean`、`evidence`）、**exit 0** ——
什么都没跑却看着是绿的。周计划原话（「跑 `delivery-baseline.sh --steps all`」）正会触发它。本次未改代码。
**之后已在 KeelBase 本地 main 上修好**：`ef2400f4`（以 `e0f62141` `--no-ff` 合并）把步骤选择只解析一次 ——
`all` 展开为五步，未知名字与空选择以 64 退出并点名，`--dry-run` 只打印选择、不取读数。修复会话在契约子模块
检出于 `0d45fa19` 的树上验过：`scripts/*.test.mjs` **431/431**（5 条新增 `delivery-baseline-steps` 全过）、
`--steps all` 与不传 `--steps` 都选中五步（rc 0）、`--steps ci,bogus` 报 `unknown step: bogus`（rc 64）。
写本件时尚未推送；该修复的提交信息引用了本节。证据：`evidence-00-steps-literal-all/`。

### 6.2 Locally installed 0.1.22 shadows the published bytes / 本地装的 0.1.22 遮住发布字节

At Vue-Pro `8756367cc0` (runtime pin 0.1.22), run C's host **refused to start**: the host's own
preflight (`scripts/check-runtime-pin-bytes.mjs`, invoked by `run-server.sh`) compared the jars in
the boot jar against the published bytes and found all three different —
core `0079f74b…` vs `90d53c54…`, protocol `074f387e…` vs `b1f24907…`, springai `7023fc1f…` vs
`9f15fd23…`. The local copies in `~/.m2/repository/cn/com/keelbase/*/0.1.22/` were installed on
11-30 21:29 (jar mtime) and are **not** the Central bytes; the local core jar also lacks the
`KeelBase-Contract-Version` manifest line that the published 0.1.22 carries (`v1.24.0`, verified on
the artifact run D downloaded). The refusal is correct fail-closed behaviour — the host will not run
unpublished bytes — and the script records `audit-reader UNVERIFIED`, not a failure.

Fix on this machine, by the repository's own convention (a previous session already renamed
`~/.m2/.../keelbase4j-core/0.1.20` to `0.1.20.shadowed`): move the three `0.1.22` directories aside
and let Maven resolve the published bytes again. Run D first proved the code path passes once the
published bytes are resolved (isolated `m2-repo/` copy, `~/.m2` untouched; PASS, preflight equal).
The user then approved applying the fix to the shared cache: at 08:35 the three directories
`keelbase4j-{core,protocol,springai}/0.1.22` were renamed to `0.1.22.shadowed` (the bytes are kept,
not deleted). Run E's build re-resolved 0.1.22 through the machine's configured **Aliyun mirror**
(`_remote.repositories` → `aliyunmaven`); the host preflight, however, reads the published `.sha1`
from `repo1.maven.org` by default (`check-runtime-pin-bytes.mjs:80`) and reached it at 08:41, so the
match is **cross-source** — mirror-resolved jar against Central's published sha1, **equal on all
three comparisons** — and the re-downloaded core jar carries the published
`KeelBase-Contract-Version: v1.24.0` line. The audit passed in the default environment. Any later
Java run on `0.1.22` now uses the published bytes.

在 Vue-Pro `8756367cc0`（运行时 pin 0.1.22）上，C 轮的宿主**拒绝启动**：宿主自带预检
（`scripts/check-runtime-pin-bytes.mjs`，由 `run-server.sh` 调用）把 boot jar 里的 jar 与发布字节比对，
三件全不同 —— core `0079f74b…` vs `90d53c54…`、protocol `074f387e…` vs `b1f24907…`、springai
`7023fc1f…` vs `9f15fd23…`。`~/.m2/repository/cn/com/keelbase/*/0.1.22/` 里的本地副本安装于 11-30 21:29
（jar mtime），**不是** Central 的字节；本地 core jar 还缺发布 0.1.22 带的 `KeelBase-Contract-Version`
清单行（`v1.24.0`，D 轮下载的构件上已核）。拒绝是**正确的** fail-closed —— 宿主不跑未发布的字节 ——
脚本记 `audit-reader UNVERIFIED`，不判红。

本机修法按本仓自己的惯例（此前会话已把 `~/.m2/.../keelbase4j-core/0.1.20` 改名为 `0.1.20.shadowed`）：
把三个 `0.1.22` 目录移开，让 Maven 重新解析发布字节。D 轮先在隔离库上证明解析到发布字节后代码路径是通的
（`m2-repo/` 副本、原 `~/.m2` 未写；PASS、预检全等）。**用户随后批准对共享缓存执行**：08:35 把
`keelbase4j-{core,protocol,springai}/0.1.22` 三个目录改名为 `0.1.22.shadowed`（字节保留、未删除）。
E 轮的构建经本机配置的**阿里云镜像**重新解析 0.1.22（`_remote.repositories` → `aliyunmaven`）；宿主预检
则默认从 `repo1.maven.org` 读发布 `.sha1`（`check-runtime-pin-bytes.mjs:80`），08:41 时读到了 —— 故比对是
**跨源**的：镜像解析出的 jar 对 Central 的发布 sha1，**三处全等**；重下的 core jar 带发布端的
`KeelBase-Contract-Version: v1.24.0` 行。审计在默认环境通过。此后任何跑 `0.1.22` 的 Java 构建都用发布字节。

### 6.3 The §3 host-manifest defect at the older tip / 旧 tip 上的 §3 宿主清单缺陷

At the run-B pin (Vue-Pro `2765106118`, core 0.1.21) the built host embeds
`keelbase4j-core-0.1.21.jar`, whose manifest says `KeelBase-Contract-Version: v1.23.0` while the
contract pin is v1.24.0 — the M-3 defect the CTO minutes §3 names. It is **open at that tip**; at
`8756367cc0` and later the pin moves to 0.1.22, whose published manifest says `v1.24.0` — run E
resolved and ran that published copy, so the defect is **closed by run E** on the current tip
(§6.2 for the local-shadowing caveat, now fixed).

B 轮 pin（Vue-Pro `2765106118`、core 0.1.21）构建的宿主内嵌 `keelbase4j-core-0.1.21.jar`，其清单写
`KeelBase-Contract-Version: v1.23.0`，而契约 pin 是 v1.24.0 —— 即 CTO 纪要 §3 点名的缺陷。**在该 tip 上
仍开着**；在 `8756367cc0` 及之后 pin 抬到 0.1.22，其发布清单写 `v1.24.0` —— E 轮解析并运行了那份发布副本，
故该缺陷**在 E 轮、当前 tip 上关闭**（本地遮蔽的前提见 §6.2，已修）。

### 6.4 A bare clone lets `prereqs` rewrite the lock, and the Docker rehearsal then fails / 裸克隆让 prereqs 改写锁文件，随后 Docker 彩排失败

On a clean checkout with no `node_modules`, the driver runs `npm run prereqs` before `check:all`;
`scripts/prereqs.mjs` installs dependencies with `npm install` (not `npm ci`). Under the host's
npm 11 that rewrites `Server-NestJS/package-lock.json` and prunes the nested `chokidar@4.0.3` /
`readdirp@4.1.2` under `@nestjs/schematics`; the Docker rehearsal then runs `npm ci --include=dev`
under npm 10.9.9 (the pinned `node:22-alpine` image) and is refused. The committed lock is correct:
`npm ci` passes under npm 10.9.9 inside that image, and under the host's npm 11 / 10.9.4 with the
lock untouched. This session's runs never hit it — `node_modules` were pre-seeded by copy, so
`prereqs` read "nothing to do" and never touched the lock. The counting session's first run hit it
and is preserved at
`D:/Rain6fish/.delivery-baseline/c2-1201b/evidence-run1-lock-mutated-by-prereqs/` (its
`release-rehearsal` FAILs at `npm ci`; the other six criteria pass). Fix direction (not applied):
`prereqs` should use `npm ci`, or restore the lock after installing, so a run cannot change what the
rehearsal builds.

裸克隆（没有 `node_modules`）上，驱动在 `check:all` 前先跑 `npm run prereqs`；`scripts/prereqs.mjs` 用
`npm install`（不是 `npm ci`）装依赖。在本机 npm 11 下它会改写 `Server-NestJS/package-lock.json`，剪掉
`@nestjs/schematics` 下嵌套的 `chokidar@4.0.3` / `readdirp@4.1.2`；随后 Docker 彩排在 npm 10.9.9
（钉住的 `node:22-alpine` 镜像）里跑 `npm ci --include=dev` 被拒。提交的锁本身是对的：在该镜像里 npm 10.9.9
下 `npm ci` 通过，本机 npm 11 / 10.9.4 在锁未被改动时也通过。本会话各轮没踩到它 —— `node_modules` 是复制
预置的，`prereqs` 读作「无需动作」、没碰锁。计数会话的第一次计数轮踩到了，证据保留在
`D:/Rain6fish/.delivery-baseline/c2-1201b/evidence-run1-lock-mutated-by-prereqs/`（`release-rehearsal`
在 `npm ci` 处 FAIL，其余六项通过）。修法方向（未实施）：`prereqs` 改用 `npm ci`，或装完把锁复原，使一次
运行不能改变彩排所构建的内容。

## 7. What was not done / 未做

- No source, CI or workflow change; no tag, no release, no push, no PR; no contract-repository
  change. The evidence directories are outside the repository, unchanged from what the script wrote.
  (Update 2026-12-02: this note's own branch was then pushed to both remotes — documentation only;
  no source, CI, tag or contract change was pushed.)
- This session did not run the counting round; it is §9, owned by the scheduled-push session. §6.2
  is resolved on this host now (run E).
- R5/R6/R8 of the acceptance reading were SKIP because no CSVs were supplied (`--csv`, `--check-csv`,
  `--sha256`); that is the gate's documented behaviour when callers give no CSV.

- 未改源码、CI 或工作流；未打 tag、未发版、未推送、未开 PR；未改契约仓。（2026-12-02 补记：本件所在的
  分支随后已推送到两个远端 —— 只推文档；源码、CI、tag 与契约均未推送。）证据目录在仓外，与脚本写下的
  内容一致。
- 本会话未跑计数轮；它见 §9，归定时推送会话。§6.2 已在本机解掉（E 轮）。
- 验收读数的 R5/R6/R8 因未提供 CSV（`--csv`、`--check-csv`、`--sha256`）而 SKIP；这是该门在没有 CSV
  时写明的行为。

## 8. Rerun / 复跑

```bash
BASE=D:/Rain6fish/.delivery-baseline/c2-1201
GITHUB_TOKEN=$(gh auth token) bash scripts/delivery-baseline.sh \
  --evidence "$BASE/evidence-r5" \
  --keelbase "$BASE/KeelBase" --java "$BASE/KeelBase4J" --vuepro "$BASE/KeelBase-Vue-Pro" \
  --steps ci,checks,e2e,rehearsal,audit --wait-ci 600
```

The audit half alone is `--steps audit`. On a checkout at `e0f62141` or later, `--steps all` selects
the five steps (§6.1 fix); on older checkouts pass the explicit list above. §6.2 is fixed on this
host (`*.shadowed` in place, run E resolved published bytes). The clones must be re-detached at any
newer main tip, and `node_modules` re-copied if the lockfiles moved. Offline, the e2e step records
"unverified" per N7 and the CI step records the reading it could not take — neither prints as green.

只跑审计半用 `--steps audit`。在 `e0f62141` 及之后的检出上，`--steps all` 会选中五步（§6.1 修复）；
更早的检出须用上面的展开列表。§6.2 已在本机修好（三个 `*.shadowed` 就位，E 轮已解析到发布字节）。
main tip 再前移时须重新 detach 克隆，lockfile 若变动须重拷 `node_modules`。离线时 e2e 按 N7 记
「未核验」、CI 记「取不到数」，两者都不打印成绿。

## 9. The counting round / 计数轮

The counting C2 run belongs to the scheduled-push session ("推送预检与执行单"); this note records
what its evidence says. Window 2026-12-01 14:40:05 → 14:47:55 UTC (22:40–22:48 +08), **exit 0**,
**7/7 rows PASS** (the six criteria plus evidence). Pins, each equal to its GitHub `main` at run
time and re-read after the run:

| Repository | Pin (= `origin/main`) |
|---|---|
| KeelBase | `f6ccd7938e4e9d18b4bb0cb2ff857ec397063b6d` |
| KeelBase4J | `651422e337cd0b7a258b2a8f5a6a727cf80cc5aa` |
| KeelBase-Vue-Pro | `35c13c07ff7bb00230f34e76aae72fd8574ca02b` |

Readings: `check:all` 36/36 (48.6s); e2e 49 suites / 478 tests; image
`keelbase:delivery-baseline-20261201144342` (`sha256:181bd1d7…`, 938,499,451 bytes; `pushed: no`,
`tagged: no`); audit gate **86 ok / 0 failed**, cells 6/6 each, `/audit/verify valid=true checked=9`,
second entry `crm_customer#1` / `2026-12-01 22:47:48 UTC+08:00` / `#9001`, acceptance EXIT 0. The CI
reading is success for every required workflow at every pin (the JDK 25 legs reported, not counted);
`environment.txt` records JDK 17.0.20.1, equal to the host's live `java -version`. Evidence:
`D:/Rain6fish/.delivery-baseline/c2-1201b/evidence/`.

A first counting attempt (6 pass; `release-rehearsal` FAIL from §6.4) is kept at
`…/c2-1201b/evidence-run1-lock-mutated-by-prereqs/` and is not counted. It is not the lock: the
committed lock passes `npm ci` under npm 10.9.9 in the pinned image.

**C2's own success condition is met by this run**: six criteria PASS, three SHAs = `origin/main`,
`environment.txt` JDK = host. Machine run, evidence ceiling E3, no E4. The counting session owns the
record; this note records what the evidence shows.

计数 C2 轮归定时推送会话（「推送预检与执行单」）；本件记录其证据读出。窗口 2026-12-01 14:40:05 →
14:47:55 UTC（22:40–22:48 +08），**exit 0**，**7/7 行 PASS**（六判据加 evidence）。三个 pin 在运行时
均等于各自 GitHub `main`，跑后复读仍相等（见上表）。读数：`check:all` 36/36（48.6s）、e2e 49 套件 /
478 例、彩排镜像 `keelbase:delivery-baseline-20261201144342`（`sha256:181bd1d7…`，938,499,451 字节；
`pushed: no`、`tagged: no`）、审计两档门 **86 ok / 0 failed**、三档各 6/6、`/audit/verify valid=true
checked=9`、第二入口 `crm_customer#1` / `2026-12-01 22:47:48 UTC+08:00` / `#9001`、验收 EXIT 0。
CI 读数在三个 pin 上都是每个必需工作流 success（JDK 25 腿只报告、不计入）；`environment.txt` 记 JDK
17.0.20.1，与宿主现场 `java -version` 相等。证据：`D:/Rain6fish/.delivery-baseline/c2-1201b/evidence/`。

第一次计数尝试（6 过；`release-rehearsal` 因 §6.4 不成立）保留在
`…/c2-1201b/evidence-run1-lock-mutated-by-prereqs/`，不计入。那不是锁的问题：提交的锁在钉住的镜像里
npm 10.9.9 下 `npm ci` 通过。

**本周 C2 的达成条件由这一轮满足**：六判据 PASS、三 SHA = `origin/main`、`environment.txt` 的 JDK 与
宿主一致。机器运行，证据上限 E3、无 E4。记录归计数会话；本件记录证据显示的内容。
