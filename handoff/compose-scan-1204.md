# Compose Image Scan 47094140842 — seven HIGH findings attributed; README matrix rows restored

Scope: (A) restore the two compatibility-matrix rows lost after the 2026-12-02 ruling; (B) attribute the
seven HIGH findings of `Compose Image Scan` run 47094140842. Local commits only — nothing pushed, merged
or tagged. The scan failure is **not** one of the six baseline criteria.

## A. README compatibility matrix

* Worktree `D:/Rain6fish/KeelBase/.claude/worktrees/readme-matrix-1204`, branch
  `claude/readme-matrix-1204`, based on `bf05f6ba` (origin/main).
* Commit `dc323485b79cefbc3b79c6791922bdd8915e6f10` — `README.md` +2/−0, rows 309–310:
  `v1.4.1` → **v1.22.0** and `v1.4.0` → **v1.22.0**, between `v1.4.2` (308) and `v1.3.1` (311).

Evidence for both readings, re-checked on this tree:

* Remote tag `v1.4.1` (`f2a2f87b` → commit `555cad6a`) and remote tag `v1.4.0` (`09066746` → commit
  `970e70a9`) both record gitlink `Server-NestJS/specs/protocol` = `954ff7ca24dd3e005feda8e1af545f0bf8a7bb9e`.
* The contract CHANGELOG at that pin has its newest released section **v1.22.0 (2026-11-08)**.
* `v1.4.1:README.md:302` already recorded `v1.4.0` → v1.22.0, and `v1.4.1:CHANGELOG.md:98` says the
  contract moves to v1.22.0.

A local-tag anomaly was already on record in the claim table's 2026-12-02 row and is confirmed here:
`refs/tags/v1.4.0` locally is an annotated tag whose target `a281fb3b` is a **contract-repository** commit
and is not an ancestor of `main`. The rows above were derived from the **remote** tag targets, not from
that local ref. The local ref was left untouched.

Gate note: `scripts/check-contract-matrix.mjs` verifies only the TypeScript `main` row; history rows are
explicitly out of its scope. It could not run in this worktree because the contract submodule is not
checked out and `git submodule update` is blocked by the nightly guard during the workday. The change
itself is a two-row table edit; no other gate reads these rows.

## B. Attribution of the seven HIGH findings

Run `47094140842` (2026-12-03T11:15Z, head `bf05f6ba`), job `scan-server` `144210513461`. The scanned
image is `keelbase:server-scan`, built from `Dockerfile` target `server`; its base is
`node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202` (Alpine 3.24.4).

| Package | CVE | Installed | Fixed | Layer |
|---|---|---|---|---|
| busybox | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | base image OS layer (`/lib/apk/db`) |
| busybox-binsh | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | base image OS layer |
| ssl_client | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | base image OS layer |
| libcrypto3 | CVE-2026-107494 | 3.5.9-r0 | 3.5.10-r0 | base image OS layer |
| libcrypto3 | CVE-2026-124709 | 3.5.9-r0 | 3.5.9-r2 | base image OS layer |
| libssl3 | CVE-2026-107494 | 3.5.9-r0 | 3.5.10-r0 | base image OS layer |
| libssl3 | CVE-2026-124709 | 3.5.9-r0 | 3.5.9-r2 | base image OS layer |

Titles: CVE-2026-140044 = BusyBox information disclosure via an unconfigured HTTP daemon document root;
CVE-2026-107494 = OpenSSL denial of service via unbounded QUIC frame queueing; CVE-2026-124709 = OpenSSL
denial of service via a memory leak in QUIC stream handling.

Attribution evidence:

1. **All seven are from the pinned base image, none from the application tree.** The scanned image's only
   vulnerability target is `keelbase:server-scan (alpine 3.24.4)`; `Total: 7 (HIGH: 7, CRITICAL: 0)`.
   Extracting the locally present `node:22-alpine` image (`docker save` + APK database) shows exactly
   `busybox 1.37.0-r31`, `busybox-binsh 1.37.0-r31`, `ssl_client 1.37.0-r31`, `libcrypto3 3.5.9-r0`,
   `libssl3 3.5.9-r0` — the same five package rows the scan reports.
2. **The findings appeared because the advisory database moved, not because code or the base changed.**
   The last green run on the same image — `46657310993`, 2026-12-01T13:31Z, Alpine 3.24.4 — reported
   **0** vulnerabilities with Trivy DB `UpdatedAt 2026-12-01T07:10Z`. The red run used Trivy 0.76.2 with
   DB `UpdatedAt 2026-12-03T07:07Z`. The 2026-12-02 run on the same pin was cancelled, so there is no
   reading between the two.
3. **All seven are fixable.** The failing step already runs with `ignore-unfixed true`, and the table's
   status column says `fixed`; the earlier "no fixed version" report printed zero.

So: seven fixable HIGH, all introduced by the pinned base image, all with an available fixed package; the
change that turned the gate red is a vulnerability-database update between 2026-12-01 and 2026-12-03.

## C. Minimal fix

**Primary: refresh the pinned base-image digest**, following the procedure written beside the pins
(`Dockerfile:6-11`, `Dockerfile.single:13-18`):

1. `docker pull node:22-alpine`; read `docker inspect node:22-alpine --format '{{index .RepoDigests 0}}'`.
2. Confirm the new digest already ships `busybox 1.37.0-r32` and `libcrypto3/libssl3 3.5.10-r0`
   (`docker run --rm --entrypoint sh … -c 'cat /etc/alpine-release; apk info -v busybox busybox-binsh ssl_client libcrypto3 libssl3'`).
   Tags move; do not paste a digest from a report.
3. Replace the digest in **all** references: `Dockerfile` lines 24, 64, 103; `Dockerfile.single` lines 37,
   65, 75; `.github/workflows/image-scan-weekly.yml:58`; `docs/manual/offline-deploy.md:31`; and the two
   base-image tables in `docs/manual/supply-chain.md` (§4, English and Chinese).
4. Rebuild `server` and rescan; rebuild the published single image and re-run the weekly scan.

**Rejected alternative: `apk upgrade --no-cache` in the `server` stage.** Two reasons. First, both
Dockerfiles rewrite the APK repositories to `mirrors.aliyun.com`; that mirror's v3.24 index, read today
(2026-12-04 ~08:13 +08), still serves `busybox 1.37.0-r31` and `openssl 3.5.9-r1`, so the upgrade would
not reach the fixed versions in this environment. Second, a build-time upgrade makes image contents drift
with mirror state, against the reproducible-baseline goal. (The official `dl-cdn.alpinelinux.org` index
does already list `1.37.0-r32` and `3.5.10-r0`, so the only blocker is the pinned mirror.)

**Not recommended as a fix:** a `.trivyignore.yaml` entry. It would silence the gate without changing the
image; if it is ever used, it needs a statement and an expiry (`check:trivyignore` enforces both).

Impact on the existing baseline: the image's OS layer changes only (same Node major, same application tree);
smoke checks must be re-run (`/api/v1/health` 200, `create-admin` and `seed-demo` exit 0); the published
single image and the weekly scan inherit the same fix; offline staging must pull the new digest. A delivery
baseline that pins image digests would need a rebuild.

## D. Verification status

Not performed today, and why:

* `docker build/run/pull` are blocked by the nightly guard (weekday 05:00–19:00).
* The Docker Linux engine was not reachable at ~08:25 +08 (`npipe:////./pipe/dockerDesktopLinuxEngine` not
  found), so `docker ps -a` could not be read either. This session started no containers; the only Docker
  action was `docker save` of the already-present `node:22-alpine` image, extracted under `/tmp`.
* `registry.hub.docker.com` and `registry-1.docker.io` were unreachable from this host (curl connect
  timeout; `docker manifest inspect` ping timeout), so a current digest could not be read or verified here.

Follow-up commands (after 19:00, on a host that reaches Docker Hub / the registry):

```
docker pull node:22-alpine
docker inspect node:22-alpine --format '{{index .RepoDigests 0}}'
docker run --rm --entrypoint sh node:22-alpine -c 'cat /etc/alpine-release; apk info -v busybox busybox-binsh ssl_client libcrypto3 libssl3'
```

If the new digest already carries `1.37.0-r32` / `3.5.10-r0`, replace the digest and rebuild; if it does
not, the tag has not been rebuilt yet and the fix must wait (or, with the user's decision, take a
time-boxed ignore entry — not a fix).

```
docker build -f Dockerfile --target server -t keelbase:server-scan .
docker run --rm aquasec/trivy:0.76.2 image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 keelbase:server-scan
```

Expected: `Total: 0`, exit 0. Then re-run `docker-publish.yml`'s scan for the published image and the
weekly scan (`.github/workflows/image-scan-weekly.yml`) to confirm both pinned bases.

---

# Compose Image Scan 47094140842 —— 7 条 HIGH 归因；README 矩阵两行已补回

范围：(A) 补回 2026-12-02 裁定后丢失的兼容矩阵两行；(B) 归因 `Compose Image Scan`
run 47094140842 的 7 条 HIGH。只做本地提交 —— 未推送、未合 main、未打 tag。扫描失败**不属**六判据。

## A. README 兼容矩阵

* worktree `D:/Rain6fish/KeelBase/.claude/worktrees/readme-matrix-1204`，分支
  `claude/readme-matrix-1204`，基 `bf05f6ba`（origin/main）。
* 提交 `dc323485b79cefbc3b79c6791922bdd8915e6f10` —— `README.md` +2/−0，第 309–310 行：
  `v1.4.1` → **v1.22.0**、`v1.4.0` → **v1.22.0**，位于 `v1.4.2`（308）与 `v1.3.1`（311）之间。

两个读数的依据，已在本树重核：

* 远端 tag `v1.4.1`（`f2a2f87b` → 提交 `555cad6a`）与远端 tag `v1.4.0`（`09066746` → 提交
  `970e70a9`）的 gitlink `Server-NestJS/specs/protocol` 同为
  `954ff7ca24dd3e005feda8e1af545f0bf8a7bb9e`。
* 该 pin 上的契约 CHANGELOG 最新已发布小节为 **v1.22.0（2026-11-08）**。
* `v1.4.1:README.md:302` 原本就记 `v1.4.0` → v1.22.0；`v1.4.1:CHANGELOG.md:98` 写明契约抬到 v1.22.0。

本地标签的异常此前已记在认领表 2026-12-02 行，本次复核确认：本地 `refs/tags/v1.4.0` 是
annotated tag，其目标 `a281fb3b` 是**契约仓**提交、且不是 `main` 的祖先。上表两行读自**远端** tag
目标，未用这个本地引用；本地引用未改动。

门禁说明：`scripts/check-contract-matrix.mjs` 只核 TypeScript 的 `main` 行，历史行明确不在射程内。
本 worktree 里它跑不起来 —— 契约 submodule 未检出，且 `git submodule update` 被夜间守卫在工作时段拦截。
本次改动就是两行表格，没有别的门禁读这两行。

## B. 7 条 HIGH 的归因

run `47094140842`（2026-12-03T11:15Z，head `bf05f6ba`），job `scan-server` `144210513461`。被扫镜像
`keelbase:server-scan`，由 `Dockerfile` 的 `server` 阶段构建；基础镜像为
`node:22-alpine@sha256:0e1754758c2df4cfa3e68d59e2e1b7374bb7fd9ea6328eaaacf15cc934af8202`（Alpine 3.24.4）。

| 包名 | CVE | 当前版本 | 修复版本 | 所在层 |
|---|---|---|---|---|
| busybox | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | 基础镜像 OS 层（`/lib/apk/db`） |
| busybox-binsh | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | 基础镜像 OS 层 |
| ssl_client | CVE-2026-140044 | 1.37.0-r31 | 1.37.0-r32 | 基础镜像 OS 层 |
| libcrypto3 | CVE-2026-107494 | 3.5.9-r0 | 3.5.10-r0 | 基础镜像 OS 层 |
| libcrypto3 | CVE-2026-124709 | 3.5.9-r0 | 3.5.9-r2 | 基础镜像 OS 层 |
| libssl3 | CVE-2026-107494 | 3.5.9-r0 | 3.5.10-r0 | 基础镜像 OS 层 |
| libssl3 | CVE-2026-124709 | 3.5.9-r0 | 3.5.9-r2 | 基础镜像 OS 层 |

标题：CVE-2026-140044 = BusyBox 因 HTTP 守护进程文档根未配置导致的信息泄露；CVE-2026-107494 =
OpenSSL QUIC 帧排队无上限导致的拒绝服务；CVE-2026-124709 = OpenSSL QUIC 流处理内存泄漏导致的拒绝服务。

归因证据：

1. **7 条全部来自钉住的基础镜像，应用树 0 条。** 被扫镜像的漏洞目标只有
   `keelbase:server-scan (alpine 3.24.4)`，`Total: 7 (HIGH: 7, CRITICAL: 0)`。对本地已有的
   `node:22-alpine` 镜像做 `docker save` 并读 APK 数据库，恰好是 `busybox 1.37.0-r31`、
   `busybox-binsh 1.37.0-r31`、`ssl_client 1.37.0-r31`、`libcrypto3 3.5.9-r0`、`libssl3 3.5.9-r0`
   —— 与扫描报出的五行包完全一致。
2. **出现的原因是指南库前进，不是代码或基础镜像变了。** 同一镜像上一轮绿是 run `46657310993`
   （2026-12-01T13:31Z，Alpine 3.24.4），读数 **0** 条，Trivy DB `UpdatedAt 2026-12-01T07:10Z`；
   红的一轮 Trivy 0.76.2、DB `UpdatedAt 2026-12-03T07:07Z`。2026-12-02 同 pin 的 run 被 cancelled，
   两次读数之间没有别的记录。
3. **7 条都有修复版本。** 判红那一步本就带 `ignore-unfixed true`，表格的 status 列是 `fixed`，前一步的
   「无修复版本」报告为 0。

结论：7 条可修复 HIGH 全部由钉住的基础镜像引入，且都有可用修复包；让门禁翻红的是 2026-12-01 与
2026-12-03 之间的一次漏洞库更新。

## C. 最小修复方案

**首选：刷新钉住的基础镜像摘要**，按钉子旁边的做法（`Dockerfile:6-11`、`Dockerfile.single:13-18`）：

1. `docker pull node:22-alpine`；`docker inspect node:22-alpine --format '{{index .RepoDigests 0}}'` 读摘要。
2. 确认新摘要里已是 `busybox 1.37.0-r32` 与 `libcrypto3/libssl3 3.5.10-r0`
   （`docker run --rm --entrypoint sh … -c 'cat /etc/alpine-release; apk info -v busybox busybox-binsh ssl_client libcrypto3 libssl3'`）。
   标签会移动，不要把报告里的摘要抄过来。
3. 替换**所有**引用：`Dockerfile` 第 24、64、103 行；`Dockerfile.single` 第 37、65、75 行；
   `.github/workflows/image-scan-weekly.yml:58`；`docs/manual/offline-deploy.md:31`；
   `docs/manual/supply-chain.md` §4 的两张基础镜像表（中英各一）。
4. 重建 `server` 并复扫；重建已发布的单容器镜像，并复跑每周扫描。

**已否决的替代方案：在 `server` 阶段加 `apk upgrade --no-cache`。** 两条理由。其一，两个 Dockerfile
都把 APK 源改写成 `mirrors.aliyun.com`；今天（2026-12-04 ~08:13 +08）读到该镜像的 v3.24 索引仍只有
`busybox 1.37.0-r31` 与 `openssl 3.5.9-r1`，升级到不了修复版本。其二，构建期升级会让镜像内容随镜像站
状态漂移，与可复现基线目标相悖。（官方 `dl-cdn.alpinelinux.org` 索引已有 `1.37.0-r32` 与
`3.5.10-r0`，唯一的阻塞就是钉住的镜像站。）

**不推荐当修复用：** 往 `.trivyignore.yaml` 加条目 —— 只让门禁闭嘴，镜像没变；真要用，必须带理由与
到期日（`check:trivyignore` 强制两者）。

对现有基线的影响：只改镜像的 OS 层（Node 大版本不变、应用树不变）；冒烟要复跑（`/api/v1/health`
回 200、`create-admin` 与 `seed-demo` exit 0）；已发布的单容器镜像与每周扫描继承同一修复；离线预置要
按新摘要拉取。若某份交付基线钉了镜像摘要，需要重建。

## D. 验证状态

今天未做，原因：

* `docker build/run/pull` 被夜间守卫拦截（工作日 05:00–19:00）。
* ~08:25 +08 时 Docker Linux 引擎不可达（`npipe:////./pipe/dockerDesktopLinuxEngine` 不存在），
  因此 `docker ps -a` 也读不到。本会话没有起过容器；唯一的 Docker 动作是对本地已有的
  `node:22-alpine` 做 `docker save`，解包在 `/tmp`。
* 本机连不上 `registry.hub.docker.com` 与 `registry-1.docker.io`（curl 连接超时、
  `docker manifest inspect` ping 超时），当前摘要无法在这里读出或核验。

后续可执行命令（19:00 后，在能连镜像仓库的机器上）：

```
docker pull node:22-alpine
docker inspect node:22-alpine --format '{{index .RepoDigests 0}}'
docker run --rm --entrypoint sh node:22-alpine -c 'cat /etc/alpine-release; apk info -v busybox busybox-binsh ssl_client libcrypto3 libssl3'
```

若新摘要已是 `1.37.0-r32` / `3.5.10-r0`，替换摘要并重建；若还不是，说明该标签尚未重建，修复要等
（或经用户决定加一条限时忽略 —— 那不是修复）。

```
docker build -f Dockerfile --target server -t keelbase:server-scan .
docker run --rm aquasec/trivy:0.76.2 image --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 keelbase:server-scan
```

预期：`Total: 0`、exit 0。随后复跑 `docker-publish.yml` 对已发布镜像的扫描与每周扫描
（`.github/workflows/image-scan-weekly.yml`），确认两个钉住的基础镜像都已修复。
