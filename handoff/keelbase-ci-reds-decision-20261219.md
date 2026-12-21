# KeelBase 两条 CI 红决定单 — 2026-12-19

> 范围：run `50423527262`（job `supply-chain`）与 run `50423527239`（job `scan-server`）。只出选项，不落码。
> 核对时 main = `39788e31`（S-3 合并后），工作区仅有他人暂存的 `scripts/check-commit-order.vendor.json`，本单未触碰。

## 摘要

| 红 | 读数 | 性质 | 推荐 |
|---|---|---|---|
| supply-chain | Web-Admin-React 嵌套 `vite@5.4.21`，`GHSA-p4f5-76q4-ffq7`（CRITICAL，dev-only） | 唯一新增；根 vite 已是 6.4.6（含修复），5.4.21 由 vitest 2.x 带入 | 升级 React vitest 到 `^3.2.7`（与 Vue 对齐） |
| scan-server | `busybox` `CVE-2026-124747`（HIGH，fixed），1.38.0-r9 → 1.38.0-r12 | 钉住的 `node:22-alpine` 基础镜像 OS 层 | 抬 base digest；registry 不可达时用短到期例外 |

## 红一：supply-chain / vite

### 读数

- `supply-chain` job 失败；扫描 6 个 lockfile，唯一基线外新增：
  `[dev] Web-Admin-React/package-lock.json vite@5.4.21 GHSA-p4f5-76q4-ffq7 [CRITICAL]`。
- 同清单另有 `tinypool@1.1.1`（2×CRITICAL）、`vitest@2.1.9`（CRITICAL）、`vite@5.4.21 GHSA-587h-7wmj-h5pm`（HIGH）——均已在 `scripts/dependency-scan-baseline.json`。
- 依赖链：`Web-Admin-React/package.json:42` 根 devDep `vite ^6.0.7`（lock 6.4.6，`:5195`）；`:43` `vitest ^2.1.8`（lock 2.1.9）声明 `vite ^5.0.0` ⇒ 嵌套 `vite 5.4.21`（lock `:5724`、`:6307`，经 `vite-node`/`vitest`）。
- 对照：`Web-Admin-Vue/package.json:43` 已用 `vitest ^3.2.7`，其 lock 的 vite 为 6.4.6，无嵌套 5.x。
- 公告（OSV）：`CVE-2026-140097`，影响 vite `4.0.0–<6.4.6`；修复 `6.4.6`（7.x 为 `7.3.8`，8.x 为 `8.3.7`）。仅当 dev server 显式 `--host` 或 `server.host` 暴露到网络时可被利用。
- 不是生产依赖：该实例 `dev:true`，不进构建产物。

### 选项

**A. 升级 `Web-Admin-React` 的 vitest 到 `^3.2.7`（与 Vue 对齐）— 推荐**
- 做法：改 `package.json:43`，`npm install` 刷新 lock；确认 lock 不再含 `vite 5.4.21`；跑 `npm test`、`npm run typecheck`、`npm run build`、`node scripts/check-dependency-scan.mjs --verbose`。
- 影响：测试运行器跨 major，测试配置/API 可能需小改；构建与产物不变；lockfile 变动（同时可消掉 vitest/tinypool 旧告警）。
- 回滚：还原 `package.json` 与 lock，`npm ci`。
- 停止：测试无法在合理改动内通过，或 vitest 3 与现有配置冲突且无低成本修法 ⇒ 停，转 C。

**B. 用 `overrides` 强制 `vite ^6.4.6`，保留 vitest 2**
- 做法：根 `package.json` 加 `overrides.vite`。
- 影响：vitest 2 声明 `vite ^5`，跨 major override 不受支持，测试运行时可能崩；锁文件与解析结果偏离上游。
- 回滚：删 overrides，`npm ci`。
- 停止：任一测试红即放弃，不硬撑。

**C. 基线例外（接受风险）**
- 做法：`node scripts/check-dependency-scan.mjs --update-baseline` 后补 `reason`/`owner`/`expiry`；字段形状见 `scripts/dependency-scan-baseline.json` 既有条目（dev-only、不进产物）。
- 影响：门禁转绿，但开发服务器在 `--host` 暴露时仍有 RCE 面；不是修复。
- 回滚：删条目。
- 停止：建议到期 `2027-01-15`；任何需要用 `--host` 做演示前必须先升级。

## 红二：scan-server / busybox

### 读数

- `scan-server` job 失败：trivy `v0.76.2`，`severity: HIGH,CRITICAL`、`ignore-unfixed: true`、`exit-code: 1`；`Total: 3 (HIGH: 3, CRITICAL: 0)`。
- 条目：`busybox` `CVE-2026-124747`（HIGH，fixed），Installed `1.38.0-r9` → Fixed `1.38.0-r12`；`busybox-binsh`、`ssl_client` 同一 CVE。
- 基镜像：`Dockerfile:24,64,103` 与 `Dockerfile.single:37,65,75` 均为
  `node:22-alpine@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694`。
  同一 digest 还出现在 `.github/workflows/image-scan-weekly.yml:58`、`docs/manual/offline-deploy.md:31`、`docs/manual/supply-chain.md` 的中英两张基础镜像表。
- 历史裁决：`handoff/compose-scan-1204.md:84-92` 已否决在 `server` 阶段跑 `apk upgrade --no-cache`（aliyun 镜像滞后 + 构建期漂移，违背可复现基线），并说明 `.trivyignore.yaml` 只作最后手段、必须带 statement 与 expiry。

### 选项

**A. 抬 `node:22-alpine` digest（推荐）**
- 做法：19:00 后在能连 Docker Hub 的机器上 `docker pull node:22-alpine`；`docker inspect ... RepoDigests` 取新 digest；用该镜像核 `apk info -v busybox busybox-binsh ssl_client` 应为 `1.38.0-r12`；按 `compose-scan-1204.md:79-82` 替换全部引用；重建 `server` 与 single 镜像并复扫；smoke（`/api/v1/health` 200、`create-admin`/`seed-demo` exit 0）。
- 影响：仅 OS 层变化；镜像体积小幅；离线部署需拉新 digest；周扫同步。
- 回滚：恢复旧 digest 重建。
- 停止：registry 不可达，或新 digest 仍低于 r12 ⇒ 停，转 C（短期）。

**B. 在 `server` 阶段定向 `apk upgrade --no-cache busybox`**
- 影响：构建期随镜像源状态漂移，破坏可复现基线（`compose-scan-1204.md` 已拒）；只改运行层。
- 回滚：删除该行重建。
- 停止：aliyun 镜像无 r12，或可复现性门禁转红 ⇒ 放弃。

**C. `.trivyignore.yaml` 例外**
- 做法：在 `vulnerabilities` 下加 `id: CVE-2026-124747`、一行 `statement`（为何接受、谁负责）、`expired_at: 2027-01-15`；`node scripts/check-trivyignore.mjs` 强制三字段（现文件为空，`:15`）。
- 影响：门禁转绿、镜像不变；不是修复。
- 回滚：删条目。
- 停止：到期即判红；上游 digest 修复后立即清除。

## 建议执行顺序

1. **busybox**：19:00 后先试 A；registry 不可达或新 digest 不含 r12 时，用 C 短期例外（`2027-01-15`），并在 handoff 记录阻塞原因。
2. **vite**：React vitest 升级不依赖 Docker，可独立做；先用 A，失败再 C。升级后顺带用 `--update-baseline` 清理不再触发的 9 条旧条目。
3. 不选 B（两条都与既有裁决或可复现性冲突）。

## 未核

- Docker Hub 当前 `node:22-alpine` digest 与 busybox 版本（白天守卫 + registry 不可达，未验证）。
- React 端 vitest 3 与现有测试的兼容性（未安装、未跑）。
- aliyun 镜像是否已提供 `1.38.0-r12`（未查）。

## 执行记录（2026-12-19，用户选定“先升 React 的 vitest 到 3.2.7”）

- 改动：`Web-Admin-React/package.json`（`vitest` `^2.1.8` → `^3.2.7`）与 `Web-Admin-React/package-lock.json`（`npm install` 刷新）。未提交、未推送。
- 依赖树：`vitest@3.2.7`、`vite@6.4.6` 全量 dedupe；`vite@5.4.21` 已不存在；`tinypool@1.1.1` 仍在（属基线内旧条目）。
- 门禁：`npm test` 8 个文件 / 47 个用例全通过；`npm run typecheck` 通过；`npm run build` 成功；`npx eslint .` exit 0。
- 未核：`node scripts/check-dependency-scan.mjs --verbose` 报 `osv-scanner` ENOENT（`OSV_SCANNER` 未配），本地无法证明依赖树干净；需由 CI 的 `supply-chain` job 复核。基线的 9 条“不再触发”条目待 `--update-baseline` 清理。

## 执行记录（2026-12-19，抬 node:22-alpine digest）

- 拉取结果：配置的镜像源仍返回旧 digest `4e5e…`；备用源 `docker.1ms.run` 给出 `sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400`（构建于 2026-12-16）。该 digest 已经 Docker Hub manifest 头（走本机代理）核对一致，确为上游 `node:22-alpine`。
- 版本对照：旧镜像 Alpine 3.25.0 → 新镜像 Alpine 3.25.1。
- **关键：新镜像 busybox 仍是 `1.38.0-r9`**（从镜像 `lib/apk/db/installed` 读出），所以单独抬 digest **不能**清除 `CVE-2026-124747`。
- 仓库状态：Alpine v3.25 官方源与 aliyun 源均已提供 `busybox 1.38.0-r13`（≥ r12），说明修复包已可用，只是基础镜像未重建。
- 已改：`Dockerfile`（3 处）、`Dockerfile.single`（3 处）、`image-scan-weekly.yml:58`、`offline-deploy.md:31`、`supply-chain.md` 两表；`node scripts/check-pinned-images.mjs` exit 0。未提交、未推送。
- 结论：要清零该红，需在基础上再做一步——在 `server`（及 `single`）阶段定版升级 busybox（如 `apk add --no-cache busybox=1.38.0-r13 busybox-binsh=1.38.0-r13 ssl_client=1.38.0-r13`），或使用带 statement+expiry 的 `.trivyignore` 例外，或等待上游 `node:22-alpine` 重建。

## 执行记录（2026-12-19，定版升级 busybox）

- 已改：`Dockerfile` 的 `server` 阶段与 `Dockerfile.single` 的 `single` 阶段加入
  `apk add --no-cache --upgrade 'busybox=1.38.0-r13' 'busybox-binsh=1.38.0-r13' 'ssl_client=1.38.0-r13'`。
- 同时修正仓库改写：新基镜像的 repositories 是 `https://cdn.alpinelinux.org/v3.25/...`，旧 sed 只匹配
  `dl-cdn.alpinelinux.org`，现增加 `cdn.alpinelinux.org → mirrors.aliyun.com/alpine`（aliyun 路径需要 `/alpine`）。
- 验证：用本地已有镜像做了最小构建（同一 RUN），日志 `Upgrading busybox-binsh (1.38.0-r9 -> 1.38.0-r13)`、
  `busybox (1.38.0-r9 -> 1.38.0-r13)`、`ssl_client (1.38.0-r9 -> 1.38.0-r13)`；从产物 `lib/apk/db/installed` 读出
  `P:busybox / V:1.38.0-r13`。`node scripts/check-pinned-images.mjs` exit 0。
- 未核：未在本机跑完整 `server` 构建与 trivy 扫描（BuildKit 解析 Hub digest 需访问 docker.io，本机不通；trivy 未装）。
  由 CI `scan-server` job 复核。
- 当前改动未提交、未推送：`Dockerfile`、`Dockerfile.single`、`image-scan-weekly.yml`、`offline-deploy.md`、`supply-chain.md`。



