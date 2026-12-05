# Delivery bootstrap v0 — 2026-12-04 / 交付引导 v0 —— 2026-12-04

> Branch / 分支: `claude/delivery-bootstrap-1204` (worktree `.claude/worktrees/delivery-bootstrap-1204`)
> Commits / 提交: `d0e7f301` (script + tests) · `7943c5c3` (CI guard ordering) — two files, nothing else.
> The four-step reading in §4.1 was taken on the code of `d0e7f301`; the reorder in `7943c5c3` moves a
> guard that run never exercised (no `ci`).
> §4.1 的四步读数取于 `d0e7f301` 的代码；`7943c5c3` 只是挪了一道那一轮从未走到的守卫（未选 `ci`）。
> Nature / 性质: machine run only; evidence ceiling E3, no E4. Nothing pushed, nothing merged, no tag.
> 仅机器运行；证据上限 E3、无 E4。未推送、未合并、未打 tag。

## English

### 1. What shipped

`scripts/delivery-bootstrap.mjs` — one entry point for the preparation the delivery baseline needs, and
`scripts/delivery-bootstrap.test.mjs` — 28 `node --test` cases over the pure functions (argument parsing,
step resolution, pin validation, per-step environment judgement, exit-code mapping) plus three CLI cases
(`--help`, usage error, `--dry-run`).

It does not re-implement the baseline. It resolves the step set, checks the environment against **only
what the selected steps read**, clones the three repositories at their pins, runs `npm run prereqs` inside
the KeelBase clone, then calls **that clone's own** `scripts/delivery-baseline.sh` and returns its exit
code. `--check-only` stops before cloning or running.

Why `node` and not a shell script: the repository's own pairing is a bash baseline plus node helpers
(`delivery-baseline.sh` + `delivery-baseline-ci.mjs`), and every judgement here is a pure function that a
test can pin. The shell stays where it already lives — the baseline itself.

### 2. Usage

```bash
# From an empty machine (or an empty directory): clone → pin → prereqs → four-step baseline.
node scripts/delivery-bootstrap.mjs --dir D:/work/delivery \
  --keelbase-sha <sha> --java-sha <sha> --vuepro-sha <sha>

# An unpushed local tip cannot come from GitHub; name the local path as the source.
node scripts/delivery-bootstrap.mjs --dir D:/work/delivery \
  --keelbase-src D:/Rain6fish/KeelBase --keelbase-sha <sha> \
  --java-src D:/Rain6fish/KeelBase4J --java-sha <sha> \
  --vuepro-src D:/Rain6fish/KeelBase-Vue-Pro --vuepro-sha <sha>

# From prepared checkouts: take the reading only.
node scripts/delivery-bootstrap.mjs --dir D:/work/delivery --check-only \
  --keelbase-sha <sha> --java-sha <sha> --vuepro-sha <sha>
```

Options: `--dir` (required), `--{keelbase,java,vuepro}-src` (URL or local path; defaults are the GitHub
URLs), `--{keelbase,java,vuepro}-sha` (required unless `--check-only`; 7–40 hex, never a branch or tag),
`--steps` (default `checks,e2e,rehearsal,audit`; `all` means exactly those four), `--evidence` (default
`<dir>/evidence-<UTC stamp>`), `--check-only`, `--dry-run`, `--help`.

Exit codes are the baseline's vocabulary plus a usage code: `0` everything the selected steps need is
present, `1` a requirement is missing or a step failed, `2` nothing failed but something could not be
verified (offline, an image pulled at build time), `64` usage error.

**`ci` must be named.** `all` deliberately excludes it: `ci` reads a GitHub workflow run that must already
exist at the pinned commit, so the bootstrap refuses it when the pinned commit is not reachable from any
remote-tracking ref, and warns when no `GITHUB_TOKEN`/`GH_TOKEN` is set (that run would read UNVERIFIED,
exit 2 — never green).

### 3. Environment checks and their criteria

Each rule declares which steps read it; a rule no selected step reads is reported `skip`, never `pass` and
never `fail`. `--dry-run` prints the plan without probing, so tests never depend on this host.

| Check | Read by | Pass | Otherwise | Source of the criterion |
|---|---|---|---|---|
| `git` | any | `git --version` | fail + install | the script is git-driven |
| `node` | any | major ≥ 22 | fail | `Server-NestJS/package.json` engines; recipe §0 |
| `npm` | any | present | fail | `prereqs` is `npm run prereqs` |
| `network` | any | `registry.npmjs.org` 2xx/3xx | **warn** | `delivery-baseline.sh` probes it; offline ⇒ e2e UNVERIFIED |
| `git-bash` | any (win32) | `uname -s` = MINGW/MSYS/CYGWIN | fail (a WSL `bash` is a real failure) | 2026-12-02 `attempt0` precedent |
| `docker` | rehearsal, audit | daemon answers `docker info` | fail | audit starts PG/Redis; `Dockerfile.single` builds |
| `docker-images` | rehearsal, audit | `node:22-alpine`, `pgvector/pgvector:pg17`, `redis:7-alpine` inspectable | **warn** + exact `docker pull` | `Dockerfile.single`, `delivery-baseline.sh` audit step |
| `flutter` | rehearsal | `flutter --version` | fail | `docker-single.sh` builds the web bundle on the host first |
| `jdk25` | audit | resolves through the same order as `jdk25.sh` (env, `~/.keelbase/jdk25`, `/d/Develop/jdk-25`), never downloads | fail | `scripts/jdk25.sh`; the audit step uses 25 for **build and host run** |
| `maven` | audit | `mvn -v` | fail | audit host build `mvn -pl yudao-server -am` |
| `m2` | audit | `~/.m2/repository` non-empty | **warn** | a cold `~/.m2` works, adds an unmeasured download phase |
| `java17` | audit | — | `info` only | **finding:** no selected step reads JDK 17; both build and run go through `jdk25.sh` |

The last row is a deliberate correction of the 2026-12-04 environment list, which carries JDK 17 as a
precondition. The audit step's two Java calls (`scripts/jdk25.sh mvn …`, `run-server.sh` → `jdk25.sh java`)
both resolve 25. JDK 17 is reported, never counted.

### 4. Measurements

All on this machine, 2026-12-04, Git Bash (MINGW64), node 24.22.2.

| Run | Command | Result | Wall clock |
|---|---|---|---|
| check-only, empty dir | `--dir D:/Rain6fish/delivery-bootstrap-1204 --check-only` | PASS (exit 0), three checkouts reported absent | **16 s** (first version; it probed every rule regardless of step) |
| check-only, prepared workspace | same with `--dir …/workspace` | PASS (exit 0), three checkouts at pins, clean | **6.4 s** |
| check-only, `--steps checks` | same, scoped probes | PASS (exit 0) | **2.1 s** |
| bootstrap → `checks` | empty dir, three local clones, `--steps checks` | **exit 0** | **142 s** total (12:58:17 → 13:00:39): env probes 42 s (unscoped version), three clones 11 s, `prereqs` 40 s, baseline reading 49 s |
| inside that run | `check:all` | **36/36 全过（42.8 s）**, `checkout:clean` PASS, `evidence` PASS | evidence at `workspace/evidence-20261204T045950/` |
| four-step `all` | prepared workspace, `--steps all` | see §4.1 | see §4.1 |

The 40 s of environment probing in the `checks` run was the unscoped version of `observe()` asking Docker,
Flutter, Maven and JDK for answers nothing was going to read; Flutter alone accounts for most of it. After
scoping probes to the selected steps, the same probe set costs 2.1 s. That is the one performance number
this work changed.

#### 4.1 The four-step run

Run from the prepared workspace at `b1973879` / `651422e3` / `da438abe`, `--steps all` (checks, e2e,
rehearsal, audit), evidence `D:/Rain6fish/delivery-bootstrap-1204/evidence-four-step/`:

From the prepared workspace, `--steps all` ran the four steps and exited **0** — all six readings taken:
`checkout:clean` PASS (`dirty=0`), `check:all` PASS (36/36, 38.4 s), `e2e` PASS (4 shards, 50 suites,
486 tests), `release-rehearsal` PASS (image `keelbase:delivery-baseline-20261204050350`,
`sha256:9274152801f7…`, 953,017,281 B, `pushed: no`, `tagged: no`), `audit-reader` PASS (twelve cells
6/6 — `block`, `approve` and `decision` each 6/6 — `/audit/verify valid=true checked=9`, second entry
aligned, R1–R8 read), `evidence` PASS. `run-exit.txt`: `exit-code: 0`, 05:00:51 → 05:10:42 UTC,
**591 s**. The whole bootstrap invocation was 601 s (13:00:45 → 13:10:45 +08); the ~10 s on top of the
baseline is the scoped env probes (2 s), checkout verification and a fast second `prereqs`. No
`delivery-baseline-*` container was left afterwards.

This is the first **all-green four-step** reading at this tip (`b1973879` / `651422e3` / `da438abe`); the
2026-12-04 `tip-1204` reading at `650e745b` had `release-rehearsal` red on container egress. Different
KeelBase SHA — the two are not one series.

### 5. What the measurement exposed (each fixed in `d0e7f301`)

1. **A `--no-checkout` clone reads as dirty.** With no tree materialised, `git status --porcelain` lists
   every tracked file as deleted, so the baseline (and the bootstrap's own guard) refuses the checkout. The
   first two attempts failed exactly there. Fixed by materialising the tree before judging dirtiness, and
   by judging it only for checkouts that existed before the run — a clone the run just made has no work to
   lose.
2. **Git Bash hands `HOME`/env over in MSYS form** (`/c/…`, `/d/…`); Node is a native binary and cannot
   open those. `/d/Develop/jdk-25` silently failed to resolve until converted. Fixed with `nativePath()`
   and by preferring `os.homedir()`.
3. **`java -version` prints to stderr**; the first version read it from stdout and reported "no host java".
4. **`curl -o /dev/null` is not a Windows path** — the egress probe came back "inconclusive". Fixed with
   `os.devNull`.
5. **Probes ran regardless of step.** See §4.

### 6. From a truly empty machine: what is still manual

The honest statement is the same shape as the baseline's: this is one entry point **from a machine that
already has Git, Git Bash, node ≥ 22, Docker Desktop, Maven, JDK 25 and a Flutter SDK** — it checks them
and names the fix, it does not install them.

Three manual steps remain, and one is structural:

1. **The bootstrap lives inside KeelBase.** From a truly empty machine there is no copy of it to run. In
   practice a person starts by cloning (or receiving) a KeelBase checkout at the pin, then runs the
   bootstrap **from that checkout** to get the three clean pinned clones the baseline requires. So "from an
   empty machine" means "from an empty machine plus one KeelBase checkout". Closing that gap needs either a
   published single-file bootstrap or an install path that does not start from the repository — out of
   scope for v0.
2. **Installing the toolchain** (node, Docker Desktop, Maven, Flutter, JDK 25) is a human instalment task;
   the checks print the criterion and the next step ("install node >= 22", `export KEELBASE_JDK25=…`, a
   `docker pull` line) but never install.
3. **Git Bash on Windows.** PowerShell's `bash` here is the WSL forwarder; the bootstrap fails that case on
   purpose with the pointer to Git Bash.

### 7. Not done, not verified

- **`ci` was not exercised.** Its two guards (remote reachability, token presence) are written but never
  run against a real remote: the KeelBase tip is unpushed and has no remote at all, so the guard's refusal
  path is the only one reachable here. The accept path is unverified.
- **No Linux/macOS reading.** Every number is this Windows/Git-Bash machine.
- **Image check reads tags, not digests.** `Dockerfile.single` pins `node:22-alpine` by digest; if the tag
  resolves elsewhere, the build pulls the digest itself. The check is warn-level for that reason.
- **`--dir` must not be the running checkout.** The bootstrap does not detect that case; pointing it at an
  existing KeelBase checkout would clone into a subdirectory rather than use it.
- **No recipe/documentation edit.** `docs/manual/delivery-recipe.md` §0 and the onboarding checklist still
  describe the three clones by hand; wiring the bootstrap into §0 is a follow-up decision, not done here.
- **Leftovers to delete.** The guard blocks `rm -rf` in its work-hours window (05:00–19:00); deletion was
  asked for and attempted at 13:22 and blocked again, so nothing was removed. Mine, and still there:
  `D:/Rain6fish/delivery-bootstrap-1204/{ws, ws-attempt1-no-checkout, ws-attempt2-empty-tree, workspace}`
  (≈1.75 GB of clones). `evidence-four-step/` and the two `bootstrap-*.log` files are the run's record;
  decide separately whether they stay. The rehearsal also left image
  `keelbase:delivery-baseline-20261204050350` (953,017,281 B) in Docker — not a directory, not removed.
  **Update, 2026-12-04 19:03 +08:** the work-hours window had passed and the deletion went through —
  `ws` (86 MB), `ws-attempt1-no-checkout` (150 KB) and `workspace` (1.6 GB) were removed
  (`ws-attempt2-empty-tree` was already absent), freeing ≈1.7 GB. `evidence-four-step/`, `bootstrap-checks.log`
  and `bootstrap-four-step.log` were kept, and the Docker image was not touched.
- **No container survived the run.** The audit step's own trap removes its PG/Redis; `docker ps -a` shows
  no `delivery-baseline-*` container after the four-step run (checked).

### 8. Merge recommendation

The change is two new files under `scripts/`, no shared file touched, existing tests still green
(`scripts/gate-coverage.test.mjs` 8/8; the new suite 28/28). It is safe to merge on its own after the
four-step reading in §4.1 is read. Recommended order: merge the script, then decide separately whether
`docs/manual/delivery-recipe.md` §0 and the onboarding checklist should point at it.

---

## 中文

### 一、交付了什么

`scripts/delivery-bootstrap.mjs` —— 交付基线所需准备的唯一入口；`scripts/delivery-bootstrap.test.mjs` ——
28 个 `node --test` 用例，覆盖纯函数（参数解析、步骤解析、pin 校验、按步骤的环境判定、退出码映射）与三条
命令行用例（`--help`、用法错误、`--dry-run`）。

它**不重写基线**：定下步骤集，只按**选中步骤真正会读的东西**检查环境，把三个仓按钉住的提交克隆下来，在
KeelBase 克隆里跑 `npm run prereqs`，然后调用**那份克隆自己的** `scripts/delivery-baseline.sh` 并返回其
退出码。`--check-only` 在克隆与运行之前停下。

为什么用 node 而不是 shell：本仓自己的搭配就是 bash 基线加 node 帮手（`delivery-baseline.sh` +
`delivery-baseline-ci.mjs`），而这里的每一项判定都是可被测试钉住的纯函数。shell 留在它本来的位置 ——
基线本身。

### 二、用法

命令见英文块（相同）。参数：`--dir`（必填）、`--{keelbase,java,vuepro}-src`（URL 或本地路径，默认 GitHub
地址）、`--{keelbase,java,vuepro}-sha`（`--check-only` 之外必填；7–40 位十六进制，绝不接受分支或 tag）、
`--steps`（默认 `checks,e2e,rehearsal,audit`；`all` 恰指这四个）、`--evidence`（默认
`<dir>/evidence-<UTC 时间戳>`）、`--check-only`、`--dry-run`、`--help`。

退出码沿用基线的词汇再加一个用法码：`0` 选中步骤所需的一切都在；`1` 有要求缺失或步骤失败；`2` 没有不成立、
但有东西核验不了（离线、镜像留待构建时拉取）；`64` 用法错误。

**`ci` 必须点名。** `all` 有意不含它：`ci` 读的是钉住提交上**已存在**的 GitHub workflow run，故当钉住的
提交不在任何远端跟踪引用上时，引导会拒绝；没有 `GITHUB_TOKEN`/`GH_TOKEN` 时给警告（那轮会读成未核验、
exit 2 —— 绝不是绿）。

### 三、环境检查与判据

每条规则声明哪些步骤会读它；没有任何选中步骤读的规则记为 `skip`，既不是 `pass` 也不是 `fail`。
`--dry-run` 只打印计划、不探测，故测试不依赖本机装了什么。逐条判据与出处见英文块表格。

最后一行的 `java17` 是对 2026-12-04 环境清单的一处**有意更正**：那份清单把 JDK 17 记为前置，而审计步骤的
两次 Java 调用（`scripts/jdk25.sh mvn …` 与 `run-server.sh` → `jdk25.sh java`）都解析到 25。JDK 17 只报告、
不计数。

### 四、实测

均在本机、2026-12-04、Git Bash（MINGW64）、node 24.22.2 上取得：

| 轮次 | 命令 | 结果 | 墙钟 |
|---|---|---|---|
| 空目录 check-only | `--dir D:/Rain6fish/delivery-bootstrap-1204 --check-only` | PASS（exit 0），三个检出报「不存在」 | **16 秒**（首版，不分步骤全量探测） |
| 已备好工作区 check-only | 同上，`--dir …/workspace` | PASS（exit 0），三个检出在钉住提交上且干净 | **6.4 秒** |
| `--steps checks` 的 check-only | 同上，按步骤探测 | PASS（exit 0） | **2.1 秒** |
| 空目录 → `checks` | 三个本地克隆，`--steps checks` | **exit 0** | **142 秒**（12:58:17 → 13:00:39）：环境探测 42 秒（未分步骤的旧版）、三个克隆 11 秒、`prereqs` 40 秒、基线读数 49 秒 |
| 该轮内部 | `check:all` | **36/36 全过（42.8 秒）**，`checkout:clean` PASS，`evidence` PASS | 证据在 `workspace/evidence-20261204T045950/` |
| 四步 `all` | 已备好工作区，`--steps all` | 见 §四之一 | 见 §四之一 |

`checks` 那轮里约 40 秒花在**未分步骤**的 `observe()` 上：去问 Docker、Flutter、Maven、JDK 一堆没人要读的
东西，其中 Flutter 占大头。按选中步骤收窄后，同一组探测只要 2.1 秒。这是本次工作唯一改变的性能数字。

#### 四之一、四步那一轮

从已备好的工作区跑 `--steps all`，四步全跑、**exit 0** —— 六条读数全部取到：`checkout:clean` PASS
（`dirty=0`）、`check:all` PASS（36/36，38.4 秒）、`e2e` PASS（4 片、50 套、486 例）、`release-rehearsal`
PASS（镜像 `keelbase:delivery-baseline-20261204050350`，`sha256:9274152801f7…`，953,017,281 字节，
`pushed: no`、`tagged: no`）、`audit-reader` PASS（十二格 6/6 —— `block`、`approve`、`decision` 各 6/6 ——
`/audit/verify valid=true checked=9`、第二入口对上、R1–R8 读满）、`evidence` PASS。`run-exit.txt`：
`exit-code: 0`，05:00:51 → 05:10:42 UTC，**591 秒**。整个引导调用 601 秒（13:00:45 → 13:10:45 +08）；比
基线多出的约 10 秒是收窄后的环境探测（2 秒）、检出核对与一次很快的第二次 `prereqs`。跑完没有留下任何
`delivery-baseline-*` 容器。

这是本尖端（`b1973879` / `651422e3` / `da438abe`）上**第一次四步全绿**的读数；2026-12-04 的 `tip-1204`
是在 `650e745b` 上、彩排因容器出网红。KeelBase SHA 不同 —— 两者不是一条序列。

### 五、实测暴露出什么（均已在 `d0e7f301` 修掉）

1. **`--no-checkout` 的克隆读作「脏」。** 树没铺出来时，`git status --porcelain` 把每个被跟踪文件报成已
   删除，基线与引导自己的守卫都会拒绝这份检出。前两次尝试正是挂在这里。修法：先把树铺出来再判脏，且只对
   本次之前就存在的检出判 —— 本次刚克隆的那份没有会丢的工作。
2. **Git Bash 把 `HOME` 等以 MSYS 形式（`/c/…`、`/d/…`）交给子进程**，而 Node 是原生程序打不开这种路径。
   `/d/Develop/jdk-25` 在转换前一直解析失败。修法：`nativePath()`，并优先用 `os.homedir()`。
3. **`java -version` 打到 stderr**；第一版只读 stdout，于是报「没有宿主 java」。
4. **`curl -o /dev/null` 不是 Windows 路径** —— 出网探测读成「判不了」。修法：用 `os.devNull`。
5. **探测与步骤无关地全跑。** 见 §四。

### 六、从真正空的机器出发：还剩哪些手工步骤

诚实的说法与基线的形状一样：这是一个入口，**从一台已经有 Git、Git Bash、node ≥ 22、Docker Desktop、
Maven、JDK 25 与 Flutter SDK 的机器**出发 —— 它检查这些、给出修法，但不安装。

剩余三步手工，其中一步是结构性的：

1. **引导脚本住在 KeelBase 里。** 真正空的机器上没有这份脚本可跑。实际做法是先拿到一份钉住的 KeelBase
   检出，再从**那份检出**里跑引导，得到基线所需的三个干净、已钉的克隆。故「从空机器出发」准确说是「从空机器
   加一份 KeelBase 检出出发」。补上这一点要么发一个单文件引导，要么做一条不从仓库出发的安装路径 —— 不在 v0。
2. **工具链安装**（node、Docker Desktop、Maven、Flutter、JDK 25）是人的活；检查只打印判据与下一步
   （「install node >= 22」、`export KEELBASE_JDK25=…`、一行 `docker pull`），从不代装。
3. **Windows 上的 Git Bash。** 本机 PowerShell 的 `bash` 是 WSL 转发器；引导有意把它判红，并指向 Git Bash。

### 七、未做、未核验

- **`ci` 没有实跑。** 两道守卫（远端可达、令牌在场）写了但没对着真实远端跑过：KeelBase 尖端未推、且根本
  没有远端，这里只能走到拒绝那一支。放行那支未核验。
- **没有 Linux/macOS 读数。** 每个数字都来自这台 Windows/Git-Bash 机器。
- **镜像检查读 tag、不读摘要。** `Dockerfile.single` 用摘要钉 `node:22-alpine`；若 tag 指向别处，构建会
  自己拉那个摘要 —— 镜像检查故为警告级。
- **`--dir` 不能是正在使用的检出。** 引导不检测这种情况；指到一个既有的 KeelBase 检出会在里面克隆子目录，
  而不是用它。
- **没有改 recipe/文档。** `docs/manual/delivery-recipe.md` §0 与接入清单仍写着手工三次克隆；把引导接进
  §0 是一个后续决定，本次不做。
- **待删残留。** 守卫在 05:00–19:00 窗口内拦截 `rm -rf`；13:22 按要求尝试过一次，仍被拦，故什么都没删。
  我建的、仍在的：`D:/Rain6fish/delivery-bootstrap-1204/{ws, ws-attempt1-no-checkout, ws-attempt2-empty-tree, workspace}`
  （约 1.75 GB 的克隆）。`evidence-four-step/` 与两个 `bootstrap-*.log` 是那一轮的记录，留不留另定。彩排还在
  Docker 里留了镜像 `keelbase:delivery-baseline-20261204050350`（953,017,281 字节）—— 不是目录，未删。
  **更新，2026-12-04 19:03 +08：** 工作时段窗口已过，删除成功 —— `ws`（86 MB）、`ws-attempt1-no-checkout`
  （150 KB）、`workspace`（1.6 GB）已删除（`ws-attempt2-empty-tree` 本就已不在），共释放约 1.7 GB。
  保留了 `evidence-four-step/`、`bootstrap-checks.log` 与 `bootstrap-four-step.log`，未动 Docker 镜像。
- **跑完没有留下容器。** 审计步骤自己的 trap 会删掉它的 PG/Redis；四步那轮之后查看过 `docker ps -a`（见
  §四之一）。

### 八、合并建议

改动是 `scripts/` 下两个新文件，未碰共享文件，既有测试仍绿（`scripts/gate-coverage.test.mjs` 8/8；新套件
28/28）。读完 §四之一 的四步读数后，可独立合并。建议顺序：先合脚本，再单独决定
`docs/manual/delivery-recipe.md` §0 与接入清单是否指向它。

---

*Machine run only; nothing pushed, merged or tagged. No shared checkout, worktree or KeelBase-Private file was touched. — 仅机器运行；未推送、未合并、未打 tag。未碰共用检出、其它 worktree 或 KeelBase-Private 的任何文件。*
