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

## E. Fix execution — 2026-12-04

Readings taken 2026-12-04 12:03–12:15 +08 on worktree
`D:/Rain6fish/KeelBase/.claude/worktrees/readme-matrix-1204` (branch `claude/readme-matrix-1204`, tip
`d9551e5a`).

* **The tag has not been rebuilt with the fixes.** Both pull-through mirrors this host can reach —
  `docker.m.daocloud.io` (pulled at 12:05) and `docker.1ms.run` (manifest read at 12:07) — resolve
  `node:22-alpine` to `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a`
  (index digest, built `2026-11-11T18:43Z`). That image is still Alpine 3.24.4 with
  `busybox 1.37.0-r31`, `busybox-binsh 1.37.0-r31`, `ssl_client 1.37.0-r31`,
  `libcrypto3 3.5.9-r0`, `libssl3 3.5.9-r0`, read from `/lib/apk/db/installed` after `docker save`
  (no container was started).
* The pinned digest `0e1754…` (`2026-11-05T19:25Z`) carries the same five package versions, so a
  straight digest refresh would move the pin without removing a single finding.
* The `alpine:3.24` tag the repository also pins is no better: `sha256:f59abe65…`, built
  `2026-11-05T18:00Z`, same `r31` / `3.5.9-r0`.
* The fixed packages **are** published: the official Alpine v3.24 index (`dl-cdn.alpinelinux.org`,
  read 12:09) lists `busybox 1.37.0-r32`, `openssl 3.5.10-r0`, `libcrypto3 3.5.10-r0`,
  `libssl3 3.5.10-r0`. The blocker is the image rebuild, not the package repository.
* Docker Hub itself is unreachable from this host (`registry.hub.docker.com` times out; `WebFetch`
  refused by network policy), so the two mirror readings are all that could be read here.
* Commands run: `docker pull` (daocloud), `docker save` + tar extraction, `docker image inspect`,
  mirror manifest reads (`/v2/…/manifests/22-alpine`, `Docker-Content-Digest`), and
  `node scripts/check-pinned-images.mjs` → `9 images pinned, non-YAML sources reconciled`, exit 0.
  That last one is the gate's baseline reading on an unchanged tree, not a check of a new digest.
* `docker ps -a` after the readings still lists the same eight pre-existing containers (five days to
  two weeks old, two of them the yudao stack); this session created none. The `docker create` +
  `docker export` probe was denied by the guard as a whole before it ran, so nothing was created and
  nothing needs removing.

So, per the task's fallback, **no digest was changed and no image was rebuilt**: a refresh cannot turn
the scan green today. `docker build` is permitted during the guard window, but building the same
vulnerable base only reproduces the same seven findings; `docker run` (Trivy re-scan, smoke) is denied
by the nightly guard until 19:00.

The ten references to change once a fixed digest exists (line numbers verified on this tree):
`Dockerfile:24`, `:64`, `:103`; `Dockerfile.single:37`, `:65`, `:75`;
`.github/workflows/image-scan-weekly.yml:58`; `docs/manual/offline-deploy.md:31`;
`docs/manual/supply-chain.md:248` and `:662` (the two base-image tables). The "Dockerfile:24, :41, :70"
column inside those supply-chain tables is stale against the current Dockerfile (`:24`, `:64`, `:103`);
only the digest cell was in scope here.

**Unverified / follow-ups:** the Docker Hub-side digest (host cannot reach it); whether a rebuild
appears later today; Trivy re-scan and smoke (blocked until 19:00 and meaningless until a fixed base
exists). Re-check procedure: pull `node:22-alpine`, confirm `busybox 1.37.0-r32` /
`libcrypto3 3.5.10-r0` from `/lib/apk/db/installed`, replace all ten references, rebuild `server`, and
re-run Trivy plus `/api/v1/health`, `create-admin`, `seed-demo`.

## F. Re-check — 2026-12-05

Readings taken 2026-12-05 20:23–20:36 +08 (12:23–12:36Z) on worktree
`D:/Rain6fish/KeelBase/.claude/worktrees/compose-scan-fix-1205` (branch
`claude/compose-scan-fix-20261205`, based on `origin/main` `18982a75`).

* **The tag has been rebuilt with the fixes.** `node:22-alpine` now resolves to
  `sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694`, built
  `2026-12-04T17:43Z`. The digest was read twice — `docker pull
  docker.m.daocloud.io/library/node:22-alpine` on this host, and the official
  `registry-1.docker.io` manifest's `Docker-Content-Digest` with an anonymous token; the two
  agree.
* The image is Alpine **3.25.0** (a major base bump from 3.24.4) and carries
  `busybox 1.38.0-r9`, `busybox-binsh 1.38.0-r9`, `ssl_client 1.38.0-r9`,
  `libcrypto3 3.5.10-r0`, `libssl3 3.5.10-r0` (read from `/lib/apk/db/installed` after
  `docker save`), i.e. at or above the fixed `1.37.0-r32` / `3.5.10-r0`.
* All ten references now carry the new digest: `Dockerfile:24`, `:64`, `:103`;
  `Dockerfile.single:37`, `:65`, `:75`; `.github/workflows/image-scan-weekly.yml:58`;
  `docs/manual/offline-deploy.md:31`; `docs/manual/supply-chain.md:252` and `:681` (the two
  base-image tables). The dated prose at `supply-chain.md:50` and `:506` still says `0e17…`;
  it records the 2026-11-10 measurement and was left as written.
* `node scripts/check-pinned-images.mjs` exits 0 (`9 images pinned, non-YAML sources
  reconciled`); its self-test passes 17/17.
* `docker build -f Dockerfile --target server -t keelbase:server-scan .` exits 0; the image
  is `cf17adcd0e68`, 862 MB. The first attempt failed before any layer ran: BuildKit could
  not resolve `docker.io/library/node:22-alpine@sha256:4e5e…` through the configured mirrors
  (`reports content size of zero`). Pulling the image from daocloud and tagging it locally as
  `node:22-alpine` / `docker.io/library/node:22-alpine` let the same Dockerfile build
  without edits.
* Trivy 0.76.2 with CI's parameters (`--severity HIGH,CRITICAL --ignore-unfixed
  --exit-code 1`) reports `alpine 3.25.0 … 0` and exits 0. Because the Trivy container cannot
  see the host Docker daemon from this Windows host, the scan was given the image as a tar
  (`docker save … --input`), which is the same image bytes.
* Smoke on `keelbase:server-scan`: started with three generated 64-hex secrets,
  `GET /api/v1/health` returned 200 in 6 s; `node build-scripts/scripts/create-admin.js`
  exited 0; `node build-scripts/scripts/seed-demo.js` exited 0. The container was removed;
  `docker ps -a` lists only the same six pre-existing exited containers as before.
* Not verified here: `Dockerfile.single` (the published single image) was not built or
  scanned; `docker-publish.yml` and the weekly scan were not run (they need a push); the
  `alpine:3.24` pin at `Dockerfile:125` is untouched; the base-image tables still carry the
  old "`Dockerfile:24`, `:41`, `:70`" line-number column (out of scope here). The base moved
  from Alpine 3.24 to 3.25: the smoke covers start-up, health and the two database scripts,
  not a full application run.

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

## E. 修复执行 —— 2026-12-04

读数时间 2026-12-04 12:03–12:15 +08，worktree
`D:/Rain6fish/KeelBase/.claude/worktrees/readme-matrix-1204`（分支 `claude/readme-matrix-1204`，tip
`d9551e5a`）。

* **该标签尚未带修复重建。** 本机可达的两个镜像站 —— `docker.m.daocloud.io`（12:05 拉取）与
  `docker.1ms.run`（12:07 读清单）—— 都把 `node:22-alpine` 解析为
  `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a`（索引摘要，构建于
  `2026-11-11T18:43Z`）。该镜像仍是 Alpine 3.24.4，内含 `busybox 1.37.0-r31`、
  `busybox-binsh 1.37.0-r31`、`ssl_client 1.37.0-r31`、`libcrypto3 3.5.9-r0`、`libssl3 3.5.9-r0`
  （`docker save` 后读 `/lib/apk/db/installed`，未起容器）。
* 钉住的 `0e1754…`（`2026-11-05T19:25Z`）同样是这五个版本；直接换摘要只会移动钉子，一条 HIGH 也不会消。
* 仓里也钉着的 `alpine:3.24` 同样：`sha256:f59abe65…`，`2026-11-05T18:00Z` 构建，仍是
  `r31` / `3.5.9-r0`。
* 修复包**确已发布**：官方 Alpine v3.24 索引（`dl-cdn.alpinelinux.org`，12:09 读取）已有
  `busybox 1.37.0-r32`、`openssl 3.5.10-r0`、`libcrypto3 3.5.10-r0`、`libssl3 3.5.10-r0`。卡住的是
  镜像重建，不是软件包仓库。
* 本机连不上 Docker Hub（`registry.hub.docker.com` 超时；`WebFetch` 被网络策略拒绝），因此上面的
  两个镜像站读数是本机所能拿到的全部。
* 实际执行的命令：`docker pull`（daocloud）、`docker save` + 解包、`docker image inspect`、
  镜像站清单读取（`/v2/…/manifests/22-alpine` 的 `Docker-Content-Digest`），以及
  `node scripts/check-pinned-images.mjs` → `9 条 image 全部按摘要钉住，另对账 3 处非 YAML 来源`，
  exit 0。最后一项是未改动树上门禁的基线读数，不是对新摘要的核验。
* 读数结束后 `docker ps -a` 仍是此前就存在的 8 个容器（5 天到两周前创建，其中两个是芋道栈）；
  本会话一个也没建。`docker create` + `docker export` 的探查在守卫处整条被拒、未执行，因此既没创建、
  也无需清理。

因此按任务兜底：**未改任何摘要、未重建镜像** —— 今天换摘要无法让扫描转绿。守卫时段内 `docker build`
虽放行，但用同一份带洞的基础镜像只会复现同样 7 条；`docker run`（Trivy 复扫、冒烟）被夜间守卫封到
19:00。

等有带修复的摘要时要改的十处（本树已核行号）：`Dockerfile:24`、`:64`、`:103`；
`Dockerfile.single:37`、`:65`、`:75`；`.github/workflows/image-scan-weekly.yml:58`；
`docs/manual/offline-deploy.md:31`；`docs/manual/supply-chain.md:248` 与 `:662`（两张基础镜像表）。
另：上述 supply-chain 表里「Dockerfile:24, :41, :70」这列行号已与当前 Dockerfile 对不上（现为
`:24`、`:64`、`:103`）；本次只把摘要格纳入射程。

**未验证 / 后续：** Docker Hub 侧摘要（本机到不了）；今天稍后是否会出现重建；Trivy 复扫与冒烟
（19:00 前被守卫拦，且在没有带修复的基础镜像前没有意义）。复查步骤：拉 `node:22-alpine` → 从
`/lib/apk/db/installed` 确认 `busybox 1.37.0-r32` / `libcrypto3 3.5.10-r0` → 把十处引用换成新摘要 →
重建 `server` → 复跑 Trivy 与 `/api/v1/health`、`create-admin`、`seed-demo`。

## F. 重新核查 —— 2026-12-05

读数时间 2026-12-05 20:23–20:36 +08（12:23–12:36Z），worktree
`D:/Rain6fish/KeelBase/.claude/worktrees/compose-scan-fix-1205`（分支
`claude/compose-scan-fix-20261205`，基 `origin/main` `18982a75`）。

* **该标签已带修复重建。** `node:22-alpine` 现解析为
  `sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694`，构建于
  `2026-12-04T17:43Z`。这枚摘要读了两处：本机 `docker pull
  docker.m.daocloud.io/library/node:22-alpine`，以及用匿名 token 读官方
  `registry-1.docker.io` 清单的 `Docker-Content-Digest`；两处一致。
* 镜像为 Alpine **3.25.0**（相对 3.24.4 是基础大版本上调），内含
  `busybox 1.38.0-r9`、`busybox-binsh 1.38.0-r9`、`ssl_client 1.38.0-r9`、
  `libcrypto3 3.5.10-r0`、`libssl3 3.5.10-r0`（`docker save` 后读
  `/lib/apk/db/installed`），均不低于修复版 `1.37.0-r32` / `3.5.10-r0`。
* 十处引用已全部换成新摘要：`Dockerfile:24`、`:64`、`:103`；`Dockerfile.single:37`、
  `:65`、`:75`；`.github/workflows/image-scan-weekly.yml:58`；
  `docs/manual/offline-deploy.md:31`；`docs/manual/supply-chain.md:252` 与 `:681`（两张
  基础镜像表）。`supply-chain.md:50` 与 `:506` 的带日期散文仍写 `0e17…` —— 那是
  2026-11-10 的实测记录，按原文保留。
* `node scripts/check-pinned-images.mjs` exit 0（`9 条 image 全部按摘要钉住，另对账 3 处
  非 YAML 来源`）；其自测 17/17 通过。
* `docker build -f Dockerfile --target server -t keelbase:server-scan .` exit 0；镜像
  `cf17adcd0e68`，862 MB。首次尝试在任何层执行前就失败：BuildKit 经配置的镜像站无法解析
  `docker.io/library/node:22-alpine@sha256:4e5e…`（`reports content size of zero`）。把镜像从
  daocloud 拉下并在本地登记为 `node:22-alpine` / `docker.io/library/node:22-alpine` 后，同一
  份 Dockerfile 未作改动即构建成功。
* Trivy 0.76.2 按 CI 参数（`--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`）
  报 `alpine 3.25.0 … 0` 并 exit 0。因本机为 Windows、Trivy 容器看不到宿主 Docker 守护进程，
  扫描以镜像 tar 为输入（`docker save … --input`），字节与原镜像相同。
* `keelbase:server-scan` 冒烟：以三条随机 64 位十六进制密钥起容器，`GET /api/v1/health`
  6 秒内回 200；`node build-scripts/scripts/create-admin.js` exit 0；
  `node build-scripts/scripts/seed-demo.js` exit 0。容器已删除；`docker ps -a` 只剩此前就有的
  六个已退出容器。
* 本机未验证：`Dockerfile.single`（已发布单容器镜像）未构建、未扫描；`docker-publish.yml` 与
  每周扫描未跑（需推送）；`Dockerfile:125` 的 `alpine:3.24` 钉未动；基础镜像表里
  「`Dockerfile:24`、`:41`、`:70`」那一列行号仍陈旧（本次未纳入射程）。基础从 Alpine 3.24 升到
  3.25：冒烟覆盖启动、健康与两个数据库脚本，不是完整应用跑通。
