# Offline / On-Prem Deployment Guide / 离线·内网部署指南（POV-3）

> For government/enterprise intranets or air-gapped environments. Core tension: `docker pull` and cloud dependencies are unavailable offline.
> 政企内网 / 无外网环境部署 KeelBase。核心矛盾：`docker pull` 与云端依赖在离线环境不可用。
> This guide gives two options: **offline image staging** (recommended, with external-dependency degradation) + **fully on-prem connected** (with an intranet registry).
> 本指南给两套方案：**离线镜像预置**（推荐，含外部依赖降级）+ **纯内网联机**（有内网镜像仓库）。

Related manuals / 相关手册：
- [One-Click Deploy / 一键部署指南](one-click-deploy.md)（联网版 D.7 / online D.7）
- [Operations Manual / 运维手册](operations.md)

---

## 1. Two Gaps in an Offline Environment / 离线环境的两个缺口

| Gap / 缺口 | Description / 说明 | This guide / 本方案 |
|------|------|--------|
| Image pull / 镜像拉取 | `docker pull` needs internet / 需外网 | Stage on a connected machine → load on intranet / registry / 可联网机器预置 → 内网 load / 内网 registry |
| External deps / 外部依赖 | SMTP / push / SMS / OAuth all go to the cloud / 均走云端 | Degraded off by default; intranet alternatives available / 默认降级关闭，可配内网替代 |

## 2. Option A: Offline Image Staging + One-Click Script (Recommended) / 方案 A：离线镜像预置 + 一键脚本（推荐）

### 2.1 Stage Images on a Connected Machine / 在可联网机器预置镜像

```bash
# Pull base images by digest / 按摘要拉取基础镜像
# (digests: docs/manual/supply-chain.md §4; the web base is alpine:3.24 since 2026-09-26, not nginx:alpine)
# （摘要见 docs/manual/supply-chain.md §4；web 基座自 2026-09-26 起是 alpine:3.24，不再是 nginx:alpine）
docker pull pgvector/pgvector:pg17@sha256:7d0a41464797aeb9862dfdc0bbf1526b82cfd324cdd8036df19e3545f4a9ccb8
docker pull redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe
docker pull node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
docker pull alpine:3.24@sha256:3f4d6b32e26703c6082839234f43769d5046b3ac7c910033911d1e71d8cd630a
# Build the base image / 构建本基座镜像
docker compose build
# Export as tar (copy to the intranet machine) / 导出为 tar（拷贝到内网机器）
# Same images as above, saved by tag — a digest pull records both the tag and the digest.
# 与上面同一批镜像，按标签导出 —— 按摘要拉下来的镜像同时带着标签与摘要。
docker save pgvector/pgvector:pg17 redis:7-alpine node:22-alpine alpine:3.24 -o images.tar
```

### 2.2 Load + Deploy on the Intranet Machine / 内网机器 load + 部署

```bash
# 1. Copy code + images.tar to the intranet machine / 拷贝代码 + images.tar 到内网机器
# 2. Load the images / 加载镜像
docker load -i images.tar
# 3. Offline one-click deploy (external deps auto-degrade) / 离线一键部署（外部依赖自动降级）
./deploy/deploy-offline.sh
#    Or point at an intranet registry (requires 2.1 to push + change compose references)
#    或指定内网 registry（需 2.1 改为 push 到内网仓库 + 改 compose 引用）
# IMAGE_REGISTRY=harbor.internal/base ./deploy/deploy-offline.sh
```

`deploy-offline.sh` will / `deploy-offline.sh` 会：
1. Verify the key images exist / 校验关键镜像存在
2. Generate `.env.production` (random secrets + **degraded by default**: `MAIL_ENABLED=false` `PUSH_DRIVER=none` `SMS_DRIVER=none` `OAUTH_ENABLED_PROVIDERS=`)
   生成 `.env.production`（随机密钥 + **默认降级**：`MAIL_ENABLED=false` `PUSH_DRIVER=none` `SMS_DRIVER=none` `OAUTH_ENABLED_PROVIDERS=`）
3. Start containers + create the admin account / 起容器 + 建管理员
4. If `.env.production` **already exists**: validate its six critical secrets — empty, or still the template's placeholder (`change-me-…` / `0123456789abcdef…`), **refuses to start** — and add only the *missing* degradation keys (an existing value is never overwritten)
   若 `.env.production` **已存在**：**校验**其中六个关键密钥（空值、或仍是模板占位符 `change-me-…` / `0123456789abcdef…` 一律**拒绝启动**），并**只补缺的**降级键（已设的值不覆盖）

## 3. On-Prem AI (Optional) / 内网 AI（可选）

Point `OLLAMA_BASE_URL` at an intranet Ollama so AI chat / vector search stay fully local (data never leaves the premises)：

配置 `OLLAMA_BASE_URL` 指向内网 Ollama，AI 对话 / 向量检索全走本地（数据不出域）：

```bash
# Install Ollama on the intranet machine and pull models / 内网机器装 Ollama 并拉模型
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:7b
ollama pull bge-m3
# .env.production add: / .env.production 加：
# OLLAMA_BASE_URL=http://localhost:11434
# AI_PROVIDER=ollama
```

## 4. AI Golden Path Verification (Offline) / 离线 AI golden path 验证

> **Status (2026-12-14) / 状态（2026-12-14）**：The steps below are assembled from the deployed offline stack and the existing private-AI smoke path. **They have not been run on a truly disconnected host in this round** — treat this as a checklist, not as a recorded pass. The 2026-10-14 run used a simulated offline stack (images staged, no pull during startup); that is not a substitute for a real air-gap test.
> 下面的步骤依据已部署的离线栈与既有私有 AI 冒烟路径整理。**本轮未在真正断网的主机上实跑** —— 请当作检查清单，而不是一次已通过的记录。2026-10-14 那次跑的是模拟离线栈（镜像预置、起服全程不 pull），不能替代真实断网验收。

What counts as success / 什么叫成功：one user turn returns a reply from the local model, the call leaves an audit row with `provider=ollama`, and `GET /audit/verify` still reports the chain valid. A read tool is enough; write tools additionally require the confirmation flow (see [golden-demo-script.md](golden-demo-script.md) Scenario 1).
一次用户回合返回本地模型的回复、审计里留下 `provider=ollama` 的一行、且 `/audit/verify` 仍判链完整。读工具即可；写工具还要走确认流程（见 [golden-demo-script.md](golden-demo-script.md) 场景 1）。

### 4.1 Prerequisites / 前置

| Item / 项 | Why / 原因 | How / 做法 |
|------|------|------|
| Ollama image / 本地模型镜像 | `docker pull` is unavailable offline / 离线拉不了 | Stage `ollama/ollama:0.40.15` together with the images in §2.1 / 与 §2.1 的镜像一起预置 |
| Model weights / 模型权重 | `ollama pull` needs a registry / `ollama pull` 要联网仓库 | Pull both models on the connected machine, copy the model directory into the container (below) / 在联网机拉好，把模型目录拷进容器（见下） |
| Environment / 环境变量 | The server must route to Ollama / 后端要走本地 | Add the five keys below to `.env.production` and recreate `server` / 在 `.env.production` 加下面五个键并重建 `server` |

```bash
# --- On the connected staging machine / 在可联网预置机 ---
docker pull ollama/ollama:0.40.15@sha256:0e59999e0e8f9fd4e704bd788a89b7e4cad399367fb1365f8c102ac662288761
docker run -d --name ollama-stage ollama/ollama:0.40.15@sha256:0e59999e0e8f9fd4e704bd788a89b7e4cad399367fb1365f8c102ac662288761
docker exec ollama-stage ollama pull qwen2.5:7b
docker exec ollama-stage ollama pull bge-m3
docker cp ollama-stage:/root/.ollama/models ./ollama-models
docker rm -f ollama-stage
tar czf ollama-models.tar.gz -C ollama-models .
# Also add ollama/ollama:0.40.15 to the docker save list in §2.1.
# 同时把 ollama/ollama:0.40.15 加进 §2.1 的 docker save 清单。
```

```bash
# --- On the intranet machine / 在内网机器 ---
# Run after §2.2 (the stack is up and .env.production exists).
# 在 §2.2 之后执行（栈已起、.env.production 已存在）。
docker compose --profile private-ai up -d ollama
tar xzf ollama-models.tar.gz
docker compose cp ./ollama-models/. ollama:/root/.ollama/models
docker compose exec ollama ollama list        # qwen2.5:7b and bge-m3 must both appear / 两个模型都要在

# The server reads this file; the compose file already sets OLLAMA_BASE_URL=http://ollama:11434.
# 后端读这个文件；compose 已设 OLLAMA_BASE_URL=http://ollama:11434。
cat >> Server-NestJS/.env.production <<'EOF'
AI_PROVIDER=ollama
OLLAMA_MODEL=qwen2.5:7b
EMBEDDING_BASE_URL=http://ollama:11434/v1
EMBEDDING_API_KEY=ollama
EMBEDDING_MODEL=bge-m3
EOF
docker compose up -d server     # recreate so the new env takes effect / 重建以加载新 env
curl -s http://localhost:3000/api/v1/health?detail=true
```

This section uses the compose-managed `ollama` service. For a host-native Ollama (§3), add a compose override that sets `OLLAMA_BASE_URL=http://host.docker.internal:11434` (Docker Desktop); the compose file otherwise pins it to `http://ollama:11434`.
本节走 compose 里的 `ollama` 服务。若用宿主原生 Ollama（§3），需加一份 compose 覆盖把 `OLLAMA_BASE_URL` 设为 `http://host.docker.internal:11434`（Docker Desktop）；否则 compose 里钉的是 `http://ollama:11434`。

### 4.2 Steps / 步骤

```bash
# 1. Log in as the admin created by deploy-offline.sh / 用脚本建的管理员登录
TOKEN=$(curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"Admin@2026$KeelBase"}' \
  | grep -o '"accessToken":"[^"]*"' | cut -d'"' -f4)

# 2. One turn that should force a read tool / 一个应触发读工具的回合
curl -s -X POST http://localhost:3000/api/v1/ai/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"message":"我这个月有哪些事件安排？"}' | tee chat.json
```

Expected shape / 预期形态：

```json
{"code":200,"message":"...","data":{"conversationId":"...","reply":"...","provider":"ollama","model":"qwen2.5:7b","toolCalls":["query_events"]}}
```

`provider` and `model` must name the local model, not a cloud provider. `toolCalls` proves the tool path ran; an empty database may return an empty list, and that is still a successful tool call. If `toolCalls` is empty, the conversation still proves the local-model path — ask again naming the tool explicitly if you also need the tool evidence.
`provider` 与 `model` 必须是本地模型，不是云端。`toolCalls` 证明工具链跑过；空库可能返回空列表，仍算工具调用成功。若 `toolCalls` 为空，这一轮仍能证明本地模型链路；若还要工具证据，再问一次并点名工具。

```bash
# 3. Audit evidence / 审计证据
curl -s "http://localhost:3000/api/v1/audit/logs?limit=5" \
  -H "Authorization: Bearer $TOKEN" | tee audit.json
jq '.data[] | {id, action, tool, outcome, provider, model}' audit.json
```

Expected / 预期：at least one `tool_call` row (plus the `chat` row) carries `"provider":"ollama"` and `"model":"qwen2.5:7b"`; a successful read tool has `outcome=executed`.
至少一行 `tool_call`（以及 `chat` 行）带 `"provider":"ollama"`、`"model":"qwen2.5:7b"`；成功的读工具 `outcome=executed`。

```bash
# 4. The hash chain is still valid / 哈希链仍完整
curl -s http://localhost:3000/api/v1/audit/verify \
  -H "Authorization: Bearer $TOKEN" | tee verify.json
jq '{valid, checked}' verify.json
```

Expected / 预期：`{"valid":true,"checked":N}` with `N > 0`. Keep `chat.json`, `audit.json` and `verify.json` together — they are the evidence for this acceptance item.
预期 `{"valid":true,"checked":N}` 且 `N > 0`。把 `chat.json`、`audit.json`、`verify.json` 一并留档，即本项的验收证据。

### 4.3 Minimal Triage / 失败时的最小排查

| Symptom / 现象 | Check / 检查 | Likely cause / 多半是 |
|------|------|------|
| `Provider 未配置 / no provider` | `docker compose exec server printenv AI_PROVIDER OLLAMA_BASE_URL OLLAMA_MODEL` | Env not loaded — the container was not recreated / env 没加载，容器没重建 |
| Connection refused to `ollama:11434` | `docker compose --profile private-ai ps ollama`；`docker compose exec server wget -qO- http://ollama:11434/api/tags` | Ollama container not started (profile not passed) / ollama 没起（没带 profile） |
| Model not found / 模型不存在 | `docker compose exec ollama ollama list` | Weights not copied, or `OLLAMA_MODEL` does not match a listed tag / 模型没拷入，或名字与列表不符 |
| Reply arrives, but audit has no `provider=ollama` | `docker compose logs server \| tail -50` | A cloud fallback handled the turn / 走了云端回退 |
| `/audit/verify` returns `valid:false` | Re-run and keep the output before changing anything / 先复跑并保留输出，别急着改 | A pre-existing chain issue, not caused by this run / 既有链问题，与本轮无关 |

For the full data-never-leaves-premises checks (RAG, embeddings, tool calls), see [private-ai-verification.md](private-ai-verification.md). For provider configuration details, see [operations.md](operations.md).
数据不出域的完整检查（RAG、embedding、工具调用）见 [private-ai-verification.md](private-ai-verification.md)；provider 配置细节见 [operations.md](operations.md)。

## 5. Intranet Alternatives for External Dependencies / 外部依赖的内网替代

| Dependency / 依赖 | Offline default / 离线默认 | Intranet alternative / 内网替代 |
|------|---------|---------|
| Email SMTP / 邮件 SMTP | Off (`MAIL_ENABLED=false`) / 关闭 | Intranet SMTP server, set `SMTP_HOST` etc. / 内网 SMTP 服务器，配 `SMTP_HOST` 等 |
| Push / 推送 | `PUSH_DRIVER=none` | Keep off without an intranet channel (in-app + SSE still work) / 无内网推送通道则保持关闭（站内通知 + SSE 仍可用） |
| SMS / 短信 | `SMS_DRIVER=none` | Intranet SMS gateway / console driver (codes printed to log) / 内网短信网关 / console 驱动（验证码打印日志） |
| OAuth login / OAuth 第三方登录 | Off / 关闭 | Custom provider via `OAUTH_ENABLED_PROVIDERS` (reserved) / 内网 IdP 需自定义 provider（预留 OAUTH_ENABLED_PROVIDERS） |
| File storage / 文件存储 | `STORAGE_DRIVER=local` | Local disk; S3-compatible (MinIO) intranet object storage / 本地磁盘；可配 S3 兼容（MinIO）内网对象存储 |

## 6. Troubleshooting / 故障排查

```bash
docker compose logs server | tail -50        # backend logs (confirm no external calls fail) / 后端日志（确认无外网调用报错）
docker compose exec postgres psql -U postgres -d front_production -c '\dt'   # check tables / 检查表
curl http://localhost:3000/api/v1/health     # health check / 健康检查
```
