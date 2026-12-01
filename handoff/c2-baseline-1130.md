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

Head readings taken at 2026-12-01 07:44–08:25 (+08). The rule to satisfy is "three SHAs =
`origin/main`"; each row compares the pinned commit with both remotes.

| Repository | Pinned HEAD | GitHub `main` | Gitee `main` | Meets "= origin/main"? |
|---|---|---|---|---|
| KeelBase | `3b60c1948b2c1bbf29be0ef984a90bb3dd4dbee2` | same | same | yes |
| KeelBase4J | `8e6591fbd2d248d8e848c91976fe39f970a3c5fd` | same | same | yes |
| KeelBase-Vue-Pro | `2765106118aec6a35832d4fd6db74ce297f77912` (runs A–B) / `8756367cc031e07d887d4914d4cf545fd7f0ef73` (runs C–D) | `db2de327dd39b0e9598231ff0155711ae8b9bed0` | same | **no — unpushed** |

The KeelBase and KeelBase4J baselines were pushed on the night of 11-30/12-01 (both remotes read
the same commit as local main). Vue-Pro's local main was **5 commits ahead** of `origin/main` when
runs A–B started and **6 ahead** when runs C–D started; the sixth is `8756367cc0` "chore(deps): pin
the KeelBase runtime to 0.1.22", committed on the shared checkout **during this session** (~08:10
+08). A commit that lands mid-run cannot be part of a pin already taken, so both tips are recorded
and each run names its own; neither equals `origin/main`.

三份 SHA 于 2026-12-01 07:44–08:25（+08）现场读取。判据要求「三 SHA = `origin/main`」，每行与两个远端对照。
KeelBase 与 KeelBase4J 的 main 已在 11-30/12-01 夜间推送（两远端与本地 main 同提交）；Vue-Pro 本地 main
在 A–B 轮开始时**领先 `origin/main` 5 笔**、在 C–D 轮开始时**领先 6 笔** —— 第六笔是 `8756367cc0`
「宿主运行时 pin 抬到 0.1.22」，**在本会话进行中**（约 08:10 +08）提交到共用检出。中途落地的提交不能算进
已取的 pin，故两个 tip 各自记录、每轮注明所用；两者都不等于 `origin/main`。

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

## 3. Runs / 四轮运行

All evidence is under `D:/Rain6fish/.delivery-baseline/c2-1201/` **outside** the repository: the
host's access log records request bodies, so `audit-host.log` contains plaintext demo logins (the
same reason Q5 kept it out). Checkouts were fresh local clones detached at the pins; `node_modules`
was copied from the shared KeelBase checkout (lockfiles unchanged between `ef276e98` and
`3b60c194`), and the contract submodule was initialised at `0d45fa19` (v1.24.0).

| Run | Steps | Vue-Pro pin | Start → End (UTC) | Exit | Evidence |
|---|---|---|---|---|---|
| A | `--steps all` (literal) | `2765106118` | 11-30 23:52:21 → 23:54:20 | **0** | `evidence-00-steps-literal-all/` |
| B | `ci,checks,e2e,rehearsal,audit` | `2765106118` | 11-30 23:55:08 → 12-01 00:09:28 | 1 | `evidence/` |
| C | `ci,checks,e2e,rehearsal,audit` | `8756367cc0` | 12-01 00:11:07 → 00:17:13 | 1 | `evidence-r2/` |
| D | `audit` (isolated Maven repo) | `8756367cc0` | 12-01 00:18:28 → 00:21:45 | 0 | `evidence-r3-audit/` |

Run A is kept because it exposes a script trap (§6.1): passing `--steps all` **literally** matches
no step and the script exits **0** having taken only the two meta readings — a false green. Run B is
the full run on the tip that existed at session start; run C repeats it on the tip that exists now;
run D repeats only the audit half at the current tip against an isolated Maven repository (§6.2).

全部证据在仓外 `D:/Rain6fish/.delivery-baseline/c2-1201/`：宿主访问日志会记请求体，`audit-host.log`
因而有明文演示账号登录（与 Q5 留仓外同理）。检出为本地克隆、detach 在钉住的提交；`node_modules` 从共用
KeelBase 检出复制（`ef276e98`→`3b60c194` 间 lockfile 未变）；契约子模块初始化在 `0d45fa19`（v1.24.0）。

A 轮保留是因为它暴露脚本陷阱（§6.1）：字面传 `--steps all` **不匹配任何一步**，脚本只取两条元读数就
**exit 0** —— 假绿。B 轮是会话开始时的 main tip 全量；C 轮是现在的 main tip 全量；D 轮在当前 tip 只复跑
审计半，使用隔离的 Maven 库（§6.2）。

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

**C2 verdict: not achieved — 未达成.** Five of the six criteria pass; `ci` fails for one named
reason — Vue-Pro's main HEAD has no CI run because it is not pushed. The plan's stop condition
applies: record "not achieved", do not lower the criterion. The failure is not a code or runner
failure; it is a pin-vs-origin deviation.

B 轮（Vue-Pro `2765106118`）的六判据全量读数见上表。C 轮（`8756367cc0`）读数相同：`check:all` 36/36
（51.8s）、e2e exit 0、彩排镜像 `…20261201001510`、CI **FAIL**（该提交无运行 —— 未推送）、审计在默认
环境 **UNVERIFIED**（§6.2）、evidence PASS。D 轮以发布字节读 `8756367cc0` 的审计：**PASS** —— 预检
「钉住的 0.1.22 与实际解析到的字节一致（3 处比对）」；两档门 **86 ok / 0 failed**；三档各 6/6；
`/audit/verify valid=true checked=9`；第二入口在 `crm_customer#1` / `2026-12-01 08:21:19 UTC+08:00` /
`#9001` 三处对上；验收读数 EXIT 0。

**C2 结论：未达成。** 六判据中五条成立；`ci` 有一条具名原因不成立 —— Vue-Pro 的 main HEAD 没有 CI
运行，因为它没推送。适用周计划的停止条件：记「未达成」、不降判据。不是代码或 runner 失败，是 pin 与
`origin/main` 的偏差。

## 5. Deviations, stated plainly / 偏差如实列出

1. **Local-path clones.** The script's checkouts were cloned from the local working copies
   (`git clone /d/Rain6fish/<repo>`), not from a remote, because Vue-Pro's main is not on a remote.
   Impact: the `image-remotes` reading names `D:/Rain6fish/KeelBase` (the clone's origin) instead of
   the public URLs; **the CI criterion is unaffected** — `delivery-baseline-ci.mjs` queries
   `api.github.com` by pinned SHA against fixed repository names, independent of the clone's remotes.
2. **Vue-Pro is not pushed.** The three-SHA condition fails for Vue-Pro only. Until its main is
   pushed and CI runs at the pushed SHA, criterion 2 cannot pass; this is "未达成（未推送）", never
   PASS.
3. **Vue-Pro main moved mid-session.** `2765106118` → `8756367cc0` at ~08:10 +08, committed on the
   shared checkout by a concurrent session while runs A–B were in flight. Each run records its own
   pin; no reading was merged across tips.
4. **The `--steps all` trap (§6.1).** Run A's exit 0 is a false green and is not used as evidence.
5. **Concurrent stack.** Another session's `pdv-pg` / `pdv-redis` containers were up during the
   window; they were left untouched. This run's audit used its own containers and three free ports
   (`delivery-baseline-pg-bl1201000407`, host `127.0.0.1:51842`; run C `…bl1201001545`; run D
   `…bl1201001850`) and cleaned them up.

1. **本地路径克隆。** 脚本的检出从本地工作副本克隆（`git clone /d/Rain6fish/<repo>`），不是从远端 ——
   因为 Vue-Pro 的 main 不在任何远端。影响：`image-remotes` 读数写的是 `D:/Rain6fish/KeelBase`
   （克隆的 origin），不是公开 URL；**CI 判据不受影响** —— `delivery-baseline-ci.mjs` 按钉住的 SHA 向
   `api.github.com` 查询、仓名写死，与克隆的远端无关。
2. **Vue-Pro 未推送。** 三 SHA 条件只对 Vue-Pro 不成立。在它的 main 推送、且 CI 在该 SHA 上跑完之前，
   判据 2 不可能过；这是「未达成（未推送）」，绝不写 PASS。
3. **Vue-Pro main 会话中前移。** `2765106118` → `8756367cc0`（约 08:10 +08），由并发会话在 A–B 轮进行中
   提交到共用检出。每轮记录自己的 pin；没有跨 tip 拼接读数。
4. **`--steps all` 陷阱（§6.1）。** A 轮的 exit 0 是假绿，不作为证据。
5. **并发栈。** 另一会话的 `pdv-pg` / `pdv-redis` 容器在窗口内运行；未动它们。本轮的审计用自己的容器与
   三个空闲端口（`delivery-baseline-pg-bl1201000407`、宿主 `127.0.0.1:51842`；C 轮 `…bl1201001545`；
   D 轮 `…bl1201001850`），跑完已清理。

## 6. Defects found / 发现的缺陷

### 6.1 `--steps all` selects nothing and exits 0 / `--steps all` 不选任何步骤且 exit 0

`scripts/delivery-baseline.sh:26` documents `--steps LIST … (default: all)`; the default value at
line 61 is the expanded list `ci,checks,e2e,rehearsal,audit`, and `wants()` (line 99) matches only
exact comma-list members. A caller who follows the usage text and types `--steps all` gets **no
steps at all**, two meta criteria (`checkout:clean`, `evidence`), and **exit 0** — the operation
looks green while nothing ran. The weekly plan's own wording ("run `delivery-baseline.sh --steps
all`") triggers this. Fix (not applied — no code change this session): accept `all` as a keyword in
`wants()`, or make an unknown token a usage error (exit 64). Evidence: `evidence-00-steps-literal-all/`.

`scripts/delivery-baseline.sh:26` 的用法写 `--steps LIST …（default: all）`；第 61 行的默认值是展开后的
列表 `ci,checks,e2e,rehearsal,audit`；`wants()`（第 99 行）只匹配逗号列表里的精确成员。照用法文字写
`--steps all` 的调用者得到**一步都不跑**、只有两条元判据（`checkout:clean`、`evidence`）、**exit 0** ——
什么都没跑却看着是绿的。周计划原话（「跑 `delivery-baseline.sh --steps all`」）正会触发它。修法（本次
未改代码）：在 `wants()` 里接受 `all` 关键字，或把未知 token 判为用法错误（exit 64）。证据：
`evidence-00-steps-literal-all/`。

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
(e.g. to `0.1.22.shadowed`) and let Maven resolve the published bytes again. **Not applied here** —
`~/.m2` is shared state and another session may still be using it. Run D proves the code path passes
once the published bytes are resolved: the audit step was rerun with `MAVEN_OPTS=-Dmaven.repo.local=`
pointing at an isolated copy of the Maven repository with those three `0.1.22` directories removed
(`m2-repo/`, 4.5 GB copy; the original `~/.m2` was never written). Result: PASS, preflight equal on
all three comparisons, gate 86 ok / 0 failed.

在 Vue-Pro `8756367cc0`（运行时 pin 0.1.22）上，C 轮的宿主**拒绝启动**：宿主自带预检
（`scripts/check-runtime-pin-bytes.mjs`，由 `run-server.sh` 调用）把 boot jar 里的 jar 与发布字节比对，
三件全不同 —— core `0079f74b…` vs `90d53c54…`、protocol `074f387e…` vs `b1f24907…`、springai
`7023fc1f…` vs `9f15fd23…`。`~/.m2/repository/cn/com/keelbase/*/0.1.22/` 里的本地副本安装于 11-30 21:29
（jar mtime），**不是** Central 的字节；本地 core jar 还缺发布 0.1.22 带的 `KeelBase-Contract-Version`
清单行（`v1.24.0`，D 轮下载的构件上已核）。拒绝是**正确的** fail-closed —— 宿主不跑未发布的字节 ——
脚本记 `audit-reader UNVERIFIED`，不判红。

本机修法按本仓自己的惯例（此前会话已把 `~/.m2/.../keelbase4j-core/0.1.20` 改名为 `0.1.20.shadowed`）：
把三个 `0.1.22` 目录移开（例如改为 `0.1.22.shadowed`），让 Maven 重新解析发布字节。**本次未做** ——
`~/.m2` 是共享状态，可能仍有其他会话在用。D 轮证明解析到发布字节后代码路径是通的：审计步以
`MAVEN_OPTS=-Dmaven.repo.local=` 指向一份隔离的 Maven 库副本（`m2-repo/`，4.5 GB 拷贝；原 `~/.m2`
未被写入，副本里那三个 `0.1.22` 目录已删除）重跑。结果：PASS，预检三处均相等，两档门 86 ok / 0 failed。

### 6.3 The §3 host-manifest defect at the older tip / 旧 tip 上的 §3 宿主清单缺陷

At the run-B pin (Vue-Pro `2765106118`, core 0.1.21) the built host embeds
`keelbase4j-core-0.1.21.jar`, whose manifest says `KeelBase-Contract-Version: v1.23.0` while the
contract pin is v1.24.0 — the M-3 defect the CTO minutes §3 names. It is **open at that tip**; at
`8756367cc0` the pin moves to 0.1.22, whose published manifest says `v1.24.0` (so the defect is
closed there once the published bytes are used, per §6.2).

B 轮 pin（Vue-Pro `2765106118`、core 0.1.21）构建的宿主内嵌 `keelbase4j-core-0.1.21.jar`，其清单写
`KeelBase-Contract-Version: v1.23.0`，而契约 pin 是 v1.24.0 —— 即 CTO 纪要 §3 点名的缺陷。**在该 tip 上
仍开着**；在 `8756367cc0` pin 抬到 0.1.22，其发布清单写 `v1.24.0`（用发布字节时该缺陷在此关闭，见 §6.2）。

## 7. What was not done / 未做

- No source, CI or workflow change; no tag, no release, no push, no PR; no contract-repository
  change. The evidence directories are outside the repository, unchanged from what the script wrote.
- No final C2 run after pushing Vue-Pro; C2 is due 12-04 18:00, and its verdict today is "not
  achieved (unpushed)". A final run must be made after Vue-Pro main is pushed and CI is green at the
  pushed SHA, and should also resolve §6.2 on the host first.
- R5/R6/R8 of the acceptance reading were SKIP because no CSVs were supplied (`--csv`, `--check-csv`,
  `--sha256`); that is the gate's documented behaviour when callers give no CSV.

- 未改源码、CI 或工作流；未打 tag、未发版、未推送、未开 PR；未改契约仓。证据目录在仓外，与脚本写下的
  内容一致。
- 未在推送 Vue-Pro 之后做 C2 终轮；C2 截止 12-04 18:00，今天的结论是「未达成（未推送）」。终轮须在
  Vue-Pro main 推送、且 CI 在推送的 SHA 上全绿之后跑，并应先在宿主上解掉 §6.2。
- 验收读数的 R5/R6/R8 因未提供 CSV（`--csv`、`--check-csv`、`--sha256`）而 SKIP；这是该门在没有 CSV
  时写明的行为。

## 8. Rerun / 复跑

```bash
BASE=D:/Rain6fish/.delivery-baseline/c2-1201
GITHUB_TOKEN=$(gh auth token) bash scripts/delivery-baseline.sh \
  --evidence "$BASE/evidence-r4" \
  --keelbase "$BASE/KeelBase" --java "$BASE/KeelBase4J" --vuepro "$BASE/KeelBase-Vue-Pro" \
  --steps ci,checks,e2e,rehearsal,audit --wait-ci 600
```

The audit half alone is `--steps audit`. On this host, resolve §6.2 first (move the three
`~/.m2/.../*/0.1.22` directories to `*.shadowed`, or point `MAVEN_OPTS=-Dmaven.repo.local=` at a
repository holding the published bytes). The clones must be re-detached at any newer main tip, and
`node_modules` re-copied if the lockfiles moved. Offline, the e2e step records "unverified" per N7
and the CI step records the reading it could not take — neither prints as green.

只跑审计半用 `--steps audit`。本机先解 §6.2（把 `~/.m2/.../*/0.1.22` 三个目录改为 `*.shadowed`，或用
`MAVEN_OPTS=-Dmaven.repo.local=` 指向含发布字节的库）。main tip 再前移时须把克隆重新 detach，lockfile
若变动须重拷 `node_modules`。离线时 e2e 按 N7 记「未核验」、CI 记「取不到数」，两者都不打印成绿。
