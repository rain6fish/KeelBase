# AI Agent 智能助手 — 功能规格说明 (Spec) / AI Agent Assistant — Functional Specification (Spec)

> 版本：v1.0
> Version: v1.0

> 基于：《AI Agent 智能助手 — 需求确认书》
> Based on: "AI Agent Assistant — Requirements Confirmation"

> 关联项目：KeelBase（App 全栈开发平台）
> Related project: KeelBase (App full-stack development platform)

---

## 1. 概述 / 1. Overview

### 1.1 功能目标 / 1.1 Feature Goals

为 App 平台提供 AI Agent 能力——用户可通过自然语言对话与系统交互，获取数据洞察（事件趋势、统计摘要等），无需手动翻查页面。后端采用多 LLM 供应商可插拔架构，首批集成 DeepSeek（日常对话）+ Qwen（数据洞察）。

Provide AI Agent capability to the App platform — users can interact with the system through natural-language chat to obtain data insights (event trends, statistical summaries, etc.) without manually browsing pages. The backend uses a pluggable multi-LLM-provider architecture; the first integrations are DeepSeek (daily chat) + Qwen (data insights).

### 1.2 关联需求 / 1.2 Related Requirements

- 后端：NestJS 11 + TypeScript + TypeORM
  Backend: NestJS 11 + TypeScript + TypeORM
- 前端：Flutter 3.x + Material 3 + Provider + GoRouter
  Frontend: Flutter 3.x + Material 3 + Provider + GoRouter
- 原有导航：4 个底部 Tab（Home / Events / Explore / Profile）+ 1 个「More」按钮
  Existing navigation: 4 bottom tabs (Home / Events / Explore / Profile) + 1 "More" button
- 认证：JWT（全局 JwtAuthGuard）
  Auth: JWT (global JwtAuthGuard)

### 1.3 用户角色 / 1.3 User Roles

| 角色 / Role | 说明 / Description |
|------|------|
| 已认证用户 / Authenticated user | 所有登录用户均可使用 AI 对话和洞察。数据权限与用户现有身份一致，只能查询本人数据 / All logged-in users can use AI chat and insights. Data permissions match the user's existing identity; they can only query their own data |

### 1.4 定位：业务安全的 Agent Harness / 1.4 Positioning: A Business-Safe Agent Harness

KeelBase 的 Agent 不是"玩具助手"，而是可安全作用于**真实业务数据**的运行时（harness）：

KeelBase's Agent is not a "toy assistant" but a runtime (harness) that can safely operate on **real business data**:

- **数据隔离**：每次工具调用都携带登录用户上下文（`ToolRegistry.execute(name, args, userId)`），查询/写入一律限定本人数据
  **Data isolation**: every tool call carries the logged-in user's context (`ToolRegistry.execute(name, args, userId)`); all queries/writes are scoped to the user's own data
- **人工确认**：写操作（创建事件/待办、生成图片等）标记 `requiresConfirmation`，流式对话先发 `confirmation_request`，用户确认后才真正执行
  **Human confirmation**: write operations (create event/todo, generate images, etc.) are marked `requiresConfirmation`; streaming chat first sends a `confirmation_request` and executes only after the user confirms
- **权限约束**：底层实体走 CASL 行级权限，Agent 无法越权访问他人数据或管理端点
  **Permission constraints**: underlying entities go through CASL row-level permissions; the Agent cannot access others' data or admin endpoints beyond its authority
- **全链路审计**：每次对话/工具调用落 `ai_audit_logs`，支持反馈闭环（AI-18）、成本统计（AI-21）与评测（AI-20）
  **End-to-end audit**: every chat/tool call is logged to `ai_audit_logs`, supporting the feedback loop (AI-18), cost statistics (AI-21), and evaluation (AI-20)
- **token 记账口径**：`chat` 行的 `promptTokens`/`completionTokens` 为**整轮对话**开销——一次用户提问若触发意图分类、上下文压缩、任务分解、子代理多轮工具循环、计划、汇总、反思等多次 LLM 调用，各笔用量累加计入同一行（唯一累加规则 = `src/ai/llm-usage.ts` 的 `addLlmUsage`）。流式（`/ai/chat/stream`）、非流式（`/ai/chat`）与知识库问答（`knowledge` 行）同口径。流式请求显式下发 `stream_options.include_usage`，否则 OpenAI 兼容供应商不回传 usage，成本统计会静默偏低；用量只在服务端记账，**不进 SSE 帧**（`done` 事件仍只有 `conversationId`，wire 契约不变）
  **Token accounting**: the `chat` row's `promptTokens`/`completionTokens` cover the **whole turn** — when one user message triggers intent classification, context compaction, task decomposition, sub-agent tool rounds, planning, summarisation or reflection calls, every call's usage is summed into that single row (the one accumulation rule lives in `src/ai/llm-usage.ts`). Streaming (`/ai/chat/stream`), non-streaming (`/ai/chat`) and knowledge-base answers (the `knowledge` row) share this accounting. A tool that calls the LLM **inside itself** (e.g. `summarize_customer_360`) reports its usage on **its own `tool_call` row** instead — tool cost stays with the tool, and that usage never enters the LLM context. Streaming requests explicitly send `stream_options.include_usage`; without it OpenAI-compatible vendors omit usage and cost statistics silently under-report. Usage is recorded server-side only and **never enters an SSE frame** (`done` still carries only `conversationId`, so the wire contract is unchanged)

> 与通用 Agent harness（LangChain/Claude Code 等）的区别：KeelBase 的工具是**有权限边界的业务 API**，而非文件/命令操作——这是"业务安全"的核心。
> Difference from general Agent harnesses (LangChain/Claude Code, etc.): KeelBase's tools are **permission-bounded business APIs**, not file/command operations — this is the core of "business security".

---

## 2. 功能清单 / 2. Feature List

| ID | 名称 / Name | 优先级 / Priority | 简述 / Summary |
|----|------|--------|------|
| F1 | LLM Provider 工厂 | P0 | 支持 DeepSeek + Qwen，可插拔扩展 / Supports DeepSeek + Qwen, pluggable extension |
| F2 | AI 对话 API（REST） | P0 | POST /api/v1/ai/chat，同步响应 / POST /api/v1/ai/chat, synchronous response |
| F3 | AI 对话 API（SSE 流式） | P0 | POST /api/v1/ai/chat/stream，Server-Sent Events / POST /api/v1/ai/chat/stream, Server-Sent Events |
| F4 | Tool Calling 系统 | P0 | 工具注册、执行、结果回传给 LLM / Tool registration, execution, result returned to the LLM |
| F5 | 对话上下文管理 | P0 | 多轮记忆、会话生命周期、过期清理 / Multi-turn memory, session lifecycle, expiry cleanup |
| F6 | 数据洞察 API | P1 | POST /api/v1/ai/insights，结构化分析报告 / POST /api/v1/ai/insights, structured analysis report |
| F7 | 对话历史 API | P1 | GET/DELETE /api/v1/ai/conversations |
| F8 | 前端 AI 聊天页面 | P0 | 消息气泡、流式打字机效果 / Message bubbles, streaming typewriter effect |
| F9 | 底部导航替换 | P0 | Profile Tab 替换为 AI Tab / Replace the Profile tab with the AI tab |
| F10 | Profile 功能迁移 | P0 | 编辑资料、设置、退出移至「更多」菜单 / Edit profile, settings, logout moved to the "More" menu |
| F11 | 权限与限流 | P0 | 数据隔离 + 30 次/分钟限流 / Data isolation + 30 requests/minute rate limit |
| F12 | 模型热切换 | P1 | 前端可选 DeepSeek / Qwen / Frontend can choose DeepSeek / Qwen |
| F13 | Fallback 机制 | P1 | 主模型不可用自动降级 / Auto fallback when the primary model is unavailable |
| F14 | RAG 知识库问答（AI-3） | P1 | 管理员维护知识库，AI 检索知识库基于真实文档回答（全文检索降级） / Admins maintain the knowledge base; AI retrieves it and answers based on real documents (full-text search fallback) |

---

## 3. 界面规格 / 3. UI Specification

### 3.1 底部导航变更 / 3.1 Bottom Navigation Change

**变更前：** / **Before:**

```
[🏠 Home]  [📅 Events]  [⋯ More]  [▦ Explore]  [👤 Profile]
```

**变更后：** / **After:**

```
[🏠 Home]  [📅 Events]  [⋯ More]  [▦ Explore]  [🤖 AI]
```

### 3.2 「更多」菜单新增 Profile 入口 / 3.2 Adding a Profile Entry to the "More" Menu

原有的 `showMoreMenuSheet()` 中新增以下入口：

The following entries are added to the existing `showMoreMenuSheet()`:

```
┌──────────────────────────┐
│  [👤] 个人资料           │
│  [⚙️] 设置              │
│  [ℹ️] 隐私政策           │
│  [ℹ️] 服务条款           │
│  ────────────────────────│
│  ❌ 退出登录（红色）     │
└──────────────────────────┘
```

`/profile` 路由从 `StatefulShellBranch` 中移出，改为独立顶层路由。

The `/profile` route is removed from the `StatefulShellBranch` and becomes a standalone top-level route.

### 3.3 AI 对话页面 / 3.3 AI Chat Page

#### 3.3.1 页面布局 / 3.3.1 Page Layout

```
┌─────────────────────────────────┐
│ ← AI 助手              [⋮]     │
├─────────────────────────────────┤
│  ┌─────────────────────────┐    │
│  │ 你好！我是 AI 助手...   │    │
│  └─────────────────────────┘    │
│           ┌──────────────┐      │
│           │ 帮我看看本周  │      │
│           │ 有哪些事件    │      │
│           └──────────────┘      │
│  ┌─────────────────────────┐    │
│  │ 以下是本周的事件列表... │    │
│  └─────────────────────────┘    │
├─────────────────────────────────┤
│ [输入消息...]               📎  │
└─────────────────────────────────┘
```

#### 3.3.2 状态覆盖 / 3.3.2 State Coverage

| 状态 / State | 展示内容 / Display content |
|------|---------|
| 空状态（首次进入） / Empty state (first entry) | 居中显示欢迎消息 + 2~3 条建议提问 / Centered welcome message + 2-3 suggested questions |
| 加载中（AI 思考） / Loading (AI thinking) | TypingIndicator 三个弹跳圆点 / TypingIndicator with three bouncing dots |
| 流式输出中 / Streaming output | 实时追加文字 / Text appended in real time |
| 错误状态 / Error state | 气泡中显示错误消息 / Error message shown in the bubble |
| 工具调用中 / Tool calling | 灰色提示文字「正在查询数据…」 / Gray hint text "querying data..." |

---

## 4. 数据规格 / 4. Data Specification

### 4.1 核心类型定义 / 4.1 Core Type Definitions

```typescript
interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  name?: string;
}

interface GenerateParams {
  messages: ChatMessage[];
  model?: string;
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
}

interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

interface GenerateResult {
  content: string;
  toolCalls?: ToolCall[];
  usage?: { promptTokens: number; completionTokens: number };
}

interface StreamChunk {
  type: 'text' | 'tool_call' | 'done' | 'error';
  content?: string;
  toolCall?: ToolCall;
  error?: string;
}

interface Conversation {
  id: string;
  userId: string;
  messages: ChatMessage[];
  provider: string;
  model: string;
  createdAt: string;
  lastActivityAt: string;
}
```

### 4.2 知识库表（ai_knowledge_articles） / 4.2 Knowledge Base Table (ai_knowledge_articles)

| 字段 / Field | 类型 / Type | 说明 / Description |
|------|------|------|
| id | integer PK | 自增主键 / Auto-increment primary key |
| title | varchar(200) | 标题 / Title |
| content | text | 正文 / Body |
| category | varchar(64) | 分类（可空） / Category (nullable) |
| createdAt / updatedAt | datetime | 时间戳 / Timestamps |

> 检索当前为全文搜索降级（LIKE 匹配 title/content/category），后续接入 Embedding + 向量数据库时替换 `KnowledgeService.search` 实现。
> Retrieval currently falls back to full-text search (LIKE matching on title/content/category); when Embedding + a vector database are integrated later, replace the `KnowledgeService.search` implementation.

---

## 5. API 规格 / 5. API Specification

所有接口以 `/api/v1` 为前缀，继承全局 JwtAuthGuard。

All endpoints are prefixed with `/api/v1` and inherit the global JwtAuthGuard.

### 5.1 接口列表 / 5.1 Endpoint List

| Method | Path | 说明 / Description | 权限 / Permission |
|--------|------|------|------|
| POST | /ai/chat | 非流式对话 / Non-streaming chat | 登录 / Logged-in |
| POST | /ai/chat/stream | SSE 流式对话 / SSE streaming chat | 登录 / Logged-in |
| POST | /ai/confirmations/:token | 确认 AI 写操作（decision `approve`/`decline`；token 来自流式 `confirmation_request`） / Confirm an AI write op (decision `approve`/`decline`; token comes from the streaming `confirmation_request`) | 本人 / Self |
| GET | /ai/conversations | 对话历史列表 / Conversation history list | 登录 / Logged-in |
| GET | /ai/conversations/:id | 单个对话完整消息 / Full messages of a single conversation | 本人 / Self |
| GET | /ai/conversations/:id/trace | 对话执行轨迹（P0-14：工具调用/确认决策/副作用/结果） / Conversation execution trace (tool calls/confirmations/effects/results) | 本人 / Self |
| DELETE | /ai/my/tool-effects/:id | 撤销本人 AI 创建的记录（P0-15：所有权校验，软删可经回收站恢复） / Revoke own AI-created record (ownership-checked, soft-deleted, restorable from trash) | 本人 / Self |
| DELETE | /ai/conversations/:id | 删除指定对话 / Delete a specified conversation | 本人 / Self |
| DELETE | /ai/conversations | 清空所有对话 / Clear all conversations | 本人 / Self |
| POST | /ai/knowledge | 创建知识条目 / Create knowledge entry | 管理员 / Admin |
| GET | /ai/knowledge | 知识条目列表/搜索（?q=关键词&page&limit） / Knowledge entry list/search (?q=keyword&page&limit) | 管理员 / Admin |
| GET | /ai/knowledge/:id | 知识条目详情 / Knowledge entry details | 管理员 / Admin |
| PATCH | /ai/knowledge/:id | 更新知识条目 / Update knowledge entry | 管理员 / Admin |
| DELETE | /ai/knowledge/:id | 删除知识条目 / Delete knowledge entry | 管理员 / Admin |

> **写确认流 / Write-confirmation flow**：需人工确认的写操作（`requiresConfirmation`）**只在流式通道发出确认请求**——
> ① 客户端 `POST /ai/chat/stream`；② 服务端发 `confirmation_request` 事件（载荷含 `token` + 工具 + 参数摘要）；③ 客户端**另行** `POST /ai/confirmations/:token`（`decision: approve|decline`）→ 批准后服务端才执行写并登记副作用（可撤销）。
> **非流式 `POST /ai/chat` 不返回确认 token**（同步响应不经确认门控的交互通道）——集成写操作请走流式。
> **Write-confirmation flow**: write ops needing confirmation (`requiresConfirmation`) **emit their confirmation request only on the streaming channel** —
> ① client calls `POST /ai/chat/stream`; ② server emits a `confirmation_request` event (payload carries `token` + tool + args summary); ③ the client **separately** calls `POST /ai/confirmations/:token` (`decision: approve|decline`) → only then does the server execute the write and record a revocable side effect.
> **Non-streaming `POST /ai/chat` does not return a confirmation token** — integrate writes via the streaming channel.
>
> **确认 artifact 绑了什么 / What a confirmation artifact binds**：确认除了工具与**精确参数**，还绑**目的地**
> （`audience`——外部 MCP 工具是其 server 名、B 路径代理工具是其声明的 audience、其余为本地）。签发时记录进
> 确认行，**执行点**再解析一次当前目的地并比对：不一致即拒（`destination_binding`），不写任何目标
> （AUTHZ-1；不变量见 failure-semantics 向量 `confirmation_audience_mismatch_rejected` / 语料 FP-11）。
> 另：治理策略可按工具声明**可写字段域**与 **destination 白名单**，执行点按实际请求校验，越域即拒
> （`field_domain` / `destination_allowed`），与精确绑定**并存**——见 [权限架构 §7.2](authorization-architecture.md)。
> **run 行的边界（如实写明）**：run 确认行**不存** `audience` —— 它没有跨请求执行路径。两个跨请求裁决入口
> 都**明确拒绝** run 行（`decideApproval` / `decideOutOfBand`；治理台回调走的也是前者），故 run 成员**只在
> 签发它的那次请求内执行**；那次请求里每个成员各自带着**自己的**目的地（签发时取、执行点比），
> `destination_binding` 在该路径上可达（`ai-service.*.spec.ts` 的 ARC-5 用例：签发后改指 → 执行被拒）。给 run 行
> 存一个 audience 不会有读者，反而会把「一组工具一个目的地」这个不成立的假设写进数据。
> **A confirmation artifact binds a destination, not only the tool and its exact arguments**: the destination
> (`audience` — the server name for an external MCP tool, the declared audience for a B-path proxy tool, otherwise
> local) is recorded at issue time and re-resolved and compared at the **execution point**; a mismatch is refused
> (`destination_binding`) with nothing written. Governance policy may additionally declare a **writable field domain**
> and a **destination allowlist** per tool, checked against the actual request at the execution point
> (`field_domain` / `destination_allowed`), **coexisting** with exact binding — see
> [Authorization Architecture §7.2](authorization-architecture.md).
> **The run-level boundary, stated rather than implied**: a run confirmation row stores **no** `audience`,
> because it has no cross-request execution path — both cross-request decision entry points **refuse** run rows
> (`decideApproval` / `decideOutOfBand`, and the governance callback goes through the former), so a run's members
> execute **only inside the request that issued them**, each carrying **its own** destination (taken at issue
> time, compared at the execution point). `destination_binding` is reachable on that path (`ai-service.*.spec.ts`,
> the ARC-5 case: re-point the tool after issuance → the execution is refused). Storing an audience on the run row
> would give it no reader and would write an assumption into the data that does not hold — that one group has one
> destination.
>
> **CONF-3 — the row also pins what the user _saw_**: the summary is a deterministic function of tool name + args
> and both clients render the raw args too, so recomputing from a stored row after a renderer/translation change
> would show *today's* rendering rather than the one that was approved. The row therefore records `render_hash`
> (SHA-256 over the canonical payload emitted at issue time: tool name + presentation text + arguments) and
> `render_version` (the renderer generation that produced it). The rendered text itself is **not** stored. A later
> reader recomputes from `toolName` + `args` under the current renderer
> (`ToolPresentationService.verifyStoredRender`): equality reproduces the history; inequality is visible drift.
> Rows written before the columns existed answer "unknown" (`null`), never a guess. Both are chain-external
> annotation columns, so no wire schema version changes.
> **CONF-3 —— 行还要钉住用户当时「看到」的是什么**：摘要是（工具名，参数）的确定性函数，且两个客户端还渲染
> 原始参数；于是在渲染/翻译变更后从存下的行重算，得到的是**今天**的渲染，而不是当时被批准的那份。故行上记录
> `render_hash`（签发时实际下发载荷的 SHA-256：工具名 + 呈现文案 + 参数）与 `render_version`（产生它的渲染
> 代次）。渲染文本本身**不**存。后来人用 `toolName` + `args` 在当前渲染器下重算
> （`ToolPresentationService.verifyStoredRender`）：相等即复现历史，不等即漂移可见。本列出现之前的行答
> 「不可考」（`null`），绝不猜。两列均为链外注解列，故 wire schema 版本不变。

### 5.2 请求/响应示例 / 5.2 Request/Response Examples

```
POST /api/v1/ai/chat
{
  "message": "本月有哪些事件？",
  "provider": "deepseek",
  "model": "deepseek-v4-flash",
  "conversationId": "uuid"
}

→ {
  "code": 200,
  "message": "操作成功",
  "data": {
    "conversationId": "uuid",
    "reply": "本月你有 5 个事件...",
    "provider": "deepseek",
    "model": "deepseek-v4-flash",
    "usage": { "promptTokens": 450, "completionTokens": 120 }
  },
  "timestamp": "2026-07-28T10:00:00Z"
}
```

SSE 流式响应格式：

SSE streaming response format:

```
event: text
data: {"type":"text","content":"以下是"}

event: text
data: {"type":"text","content":"本月的事件列表"}

event: done
data: {"type":"done"}
```

执行轨迹（P0-14，本人）：

Execution trace (P0-14, self):

```
GET /api/v1/ai/conversations/:id/trace

→ {
  "code": 200,
  "message": "操作成功",
  "data": {
    "conversation": { "id": "uuid", "provider": "deepseek", "model": "deepseek-v4-flash", "createdAt": "...", "lastActivityAt": "..." },
    "steps": [
      { "id": "msg-1", "type": "input", "time": "...", "content": "帮我创建明天的事件" },
      { "id": "tool-101", "type": "tool_call", "time": "...", "toolName": "create_event", "args": "{\"title\":\"meeting\"}", "success": true },
      { "id": "conf-102", "type": "confirmation", "time": "...", "toolName": "create_event", "args": "{}", "outcome": "approve", "trusted": false },
      { "id": "effect-9", "type": "effect", "time": "...", "toolName": "create_event", "effect": { "resultType": "event", "resultId": 7, "targetTitle": "meeting", "revocable": true } },
      { "id": "msg-5", "type": "assistant", "time": "...", "content": "已创建事件「meeting」" }
    ]
  },
  "timestamp": "2026-07-28T10:00:00Z"
}
```

> step.type：`input`（用户提问）/ `assistant`（AI 文本回复）/ `tool_call`（工具调用，含 success/errorMessage）/ `confirmation`（写操作确认，outcome=approve|decline|timeout，trusted=本轮免确认）/ `effect`（AI 实际创建的记录，resultType+resultId+targetTitle+revocable）/ `notice`（chat/knowledge/plan/analyze/error 等摘要）。数据来自 ai_messages + ai_audit_logs + ai_tool_side_effects 三表聚合，只读不写库。

---

## 6. 业务规则 / 6. Business Rules

### 6.1 Tool 清单 / 6.1 Tool List

| 工具名 / Tool name | 描述 / Description | 参数 / Parameters | 调用 Service / Called Service |
|--------|------|------|-------------|
| query_events | 按日期范围查询事件列表 / Query event list by date range | startDate, endDate, status?, limit? | EventsService.getEventsForRange() |
| count_events_by_status | 按状态统计事件数量 / Count events by status | startDate?, endDate? | EventsService.getEventsForRange() |
| get_user_stats | 查询当前用户统计 / Query current user statistics | — | UsersService.findOne() + EventsService |
| query_events_by_keyword | 按关键词搜索事件 / Search events by keyword | keyword, startDate?, endDate? | EventsService.search() |

### 6.1a 查询模式的范围依据 / 6.1a Scope basis in query mode

`POST /api/v1/ai/chat` with `mode: "query"` runs one tool from the closed set without a model. The fixed answer appends the **scope basis** the executed tool declares (`own` / `org` / `descriptor`); the route layer does not infer it from the caller's role, and no audit column is added for it. The Web chat renders the assistant reply verbatim, so the displayed basis is the tool's own statement rather than a frontend computation.

`POST /api/v1/ai/chat` 的 `mode: "query"` 只跑闭集里的一个工具、不调模型。固定回答会带上**已执行工具自己声明**的范围依据（`own` / `org` / `descriptor`）；路由层不按调用方角色推断，也不为此新增审计列。Web 聊天原样渲染助手回复，故界面上显示的依据是工具自己的声明，不是前端另算。`scopeBasis` 声明见 `Server-NestJS/src/ai/interfaces/tool.interface.ts`，29 个查询工具各自在类上声明；回答格式化在 `src/ai/routing/query-intent.ts`。

### 6.2 Fallback 链 / 6.2 Fallback Chain

```typescript
const FALLBACK_CHAIN = {
  deepseek: ['deepseek', 'qwen', 'openai'],
  qwen:     ['qwen', 'deepseek', 'openai'],
  openai:   ['openai', 'qwen', 'deepseek'],
};
```

### 6.3 对话管理 / 6.3 Conversation Management

- 内存 Map 存储，key 为 `conversationId`
  In-memory Map storage, keyed by `conversationId`
- TTL：3600 秒无活动自动过期
  TTL: expires automatically after 3600 seconds without activity
- 消息上限：50 条，超限裁剪最旧对话对
  Message cap: 50; when exceeded, the oldest turns are trimmed

### 6.4 RAG 知识库问答 / 6.4 RAG Knowledge Base Q&A

- **意图路由**：RouterAgent 新增 `knowledge` 意图。关键词（知识库/政策/规定/手册/指南/文档/说明/规则）优先于 query 匹配；LLM 分类器同步支持。
  **Intent routing**: RouterAgent adds a `knowledge` intent. The keywords (知识库/政策/规定/手册/指南/文档/说明/规则) take precedence over query matching; the LLM classifier is also supported.
- **检索**：`KnowledgeService.search()` 全文检索（LIKE 匹配标题/内容/分类，updatedAt 降序，默认取 5 条）。
  **Retrieval**: `KnowledgeService.search()` full-text search (LIKE matching title/content/category, updatedAt descending, 5 results by default).
- **增强 Prompt**：RagAgent 将命中文档以 `[标题] 正文` 形式注入 system 消息（参考文档），并要求 LLM 标注来源标题；检索为空时退化为标准对话，不注入参考文档。
  **Enhanced prompt**: RagAgent injects matched documents into the system message in `[title] body` form (reference documents) and asks the LLM to cite the source titles; when retrieval is empty it degrades to standard chat without injecting reference documents.
- **历史过滤**：发送给 RAG 的消息剔除 system 与 tool 消息，仅保留用户/助手对话。
  **History filtering**: messages sent to RAG exclude system and tool messages, keeping only user/assistant turns.
- **知识库管理**：CRUD 端点仅管理员（CASL `manage all`）；普通用户通过 AI 对话消费知识库。
  **Knowledge base management**: CRUD endpoints are admin-only (CASL `manage all`); regular users consume the knowledge base via AI chat.

### 6.5 模型热切换（F12 / AI-4） / 6.5 Hot Model Switching (F12 / AI-4)

- **入口**：AI 聊天页导航栏 trailing 显示当前模型名，点击弹出 ActionSheet（DeepSeek / 通义千问，当前选中标记），仿设置页语言选择器。
  **Entry**: the AI chat page nav bar trailing shows the current model name; tapping opens an ActionSheet (DeepSeek / Qwen, marking the current selection), modeled on the settings page language picker.
- **请求**：`AiChatProvider` 维护 `provider` 状态（默认 `deepseek`），`sendMessage` 的 body 携带 `provider`；`model` 不传，后端 `resolveProvider` 按 provider 使用各自默认模型（qwen → qwen-max）。
  **Request**: `AiChatProvider` maintains the `provider` state (default `deepseek`); `sendMessage` carries `provider` in the body; `model` is not passed, and the backend `resolveProvider` uses each provider's default model (qwen → qwen-max).
- **会话一致性**：加载历史会话（`loadConversation`）时同步会话的 `provider`，继续对话使用原模型。
  **Session consistency**: loading a history session (`loadConversation`) syncs the session's `provider`, so continued chat uses the original model.
- **降级**：前端仅硬编码 DeepSeek/Qwen 两选项；若某 provider 未配置 key，后端 FALLBACK_CHAIN 自动降级到可用 provider。
  **Fallback**: the frontend hardcodes only the DeepSeek/Qwen options; if a provider has no key configured, the backend FALLBACK_CHAIN automatically falls back to an available provider.

### 6.6 出站写的幂等键（ACT-9） / 6.6 Idempotency Key on Outbound Writes (ACT-9)

**English**

When KeelBase performs a write against an external target on behalf of a tool, the request **carries** `Idempotency-Key: <action key>`.

The value is the write's idempotency key — the same key the local ledger uses (`sha256(userId : conversationId : toolName : canonical(args))`), so one logical call maps to one key on both sides rather than to two identities that have to be reconciled.

Semantics: a target that honours the header treats two requests carrying the same key as **one operation**, and may replay the first result instead of performing the write a second time. A target that ignores it behaves exactly as it does today.

**Degradation.** For targets that do not honour it, KeelBase cannot tell whether a timed-out write landed. Such an outcome is recorded as **unknown** and the write is **not** retried blindly — a person reconciles it. Guessing either way would be worse than saying so: "it succeeded" hides a write that may not have happened, and "it failed" invites a second one that may duplicate the first.

**Status — emitted (ACT-9b).** `ProxyTool` sends `Idempotency-Key` on **write** requests. The key reaches it through a scope held for the duration of one tool execution (`src/ai/proxy/outbound-idempotency.ts`): the tool interface (`AiTool.execute`) is a hot path shared by every tool in the registry while exactly one implementation reads this value, so widening it would charge every tool for a single writer's need. Two boundaries are deliberate — **reads** do not carry it (the header is a write semantic), and a call that never went through the claim path has **no key to send**, so none is invented. **This covers the B path (`ProxyTool`) only**: outbound calls made by external MCP tools go through a different client and are out of scope here. Emitting the header is not the same as a target honouring it — that is the target's behaviour, and a target that ignores it behaves exactly as it does today.

**Resolving `unknown` — the status query (AW-17).** A write whose outcome is unknown leaves the execution ledger in `claimed`, which means *unknown*: it may be running, it may have crashed, and the target may or may not have received it. When the target exposes a **read-only status query**, that ledger entry can be resolved after the fact. The query is configured per tool as `statusPath` — `[METHOD] path`, with `{key}` standing for the action key, the same convention as `revokePath` (for example `GET /contracts/status/{key}`) — and:

- only `GET` is sent; any other method is refused as misconfigured and **nothing is transmitted**, so a status query can never become a second write;
- it is sent **once**, never retried;
- it carries the **writer's** delegation identity, not the administrator's, because the target authorises reading that user's record;
- it concludes `executed` or `not_executed` **only** when the target answers `{"status":"executed"|"not_executed"}`; a timeout, an unreachable target, a non-2xx answer, an unrecognised body, or no query channel at all all conclude `unknown`. Within `unknown`, a **401/403 is recorded with its own cause `not_permitted`** (F-122): the target deliberately refused to show the record, which is a different fact from "the target is broken" — a reader branches on the cause field instead of parsing prose.

A real answer converges the ledger (`executed` → `settled`; `not_executed` → `released` only when the reading licenses a retry — R-9 below — otherwise the hold stays `claimed`). Every attempt is recorded as evidence — when, by which query, with which conclusion — so "never asked" and "asked, got no answer" are different readings. `POST /api/v1/ai/tool-effects/claims/:id/reconcile` performs one lookup for a stale claim (administrators only; a claim still inside the staleness threshold is refused as `not_stale`, since it may be running).

**Reading the target's history (AW-17, second mode).** A target that keeps a history is read through `historyPath` (`[METHOD] path`, `{key}`, the same convention; one `GET`, never retried, writer's identity). The answer must still carry the target's own verdict — `{"status": ...}` with an optional `basis` — and the probe reads nothing else. What the response discloses about its own coverage names a **missing verdict**: `history.available:false` → `history-unavailable`, `history.coversActionKey:false` → `history-does-not-cover`, `history.complete:false` (or `hasMore:true`) → `history-truncated`, a history with none of those → `history-no-verdict`, and anything that is not a history object → `unrecognized_answer`. Since R-24 a target may instead disclose the **start** of the window it retains (`history.historyStartsAt`, ISO 8601): the probe compares it with the write attempt (the hold's `claimedAt`, never "now"), and a start **after** the attempt is `history-starts-after-attempt` — a computed cause kept distinct from the target's own `history-does-not-cover`; a start at or before it leaves the ordinary determination intact, and a target that omits it behaves exactly as before. Since R-25 «no history» is two facts with different remedies: `history.available:false` with `history.apparatus:"absent"` means there is no such system on the target side at all (`history-apparatus-absent`), while the same `available:false` alone — or with `"present"`, or any unrecognised word — still means «the system exists but keeps no history for this record» (`history-unavailable`); only the literal `'absent'` moves the reading, so a target written before R-25 keeps the old value. Since R-26 the answer may state how many records the target's retained history holds (`history.retainedCount`, a non-negative integer) — a count rather than a digest, because a digest needs an agreed algorithm and that becomes a contract question for every third party — recorded per reading so a later one can be compared with an earlier one; an unusable value is stored as absent, never rounded into a comparable figure. All of them are `unknown`, and an **empty history without a disclosure is `history-no-verdict`** — never `not_executed`, because "not in the list" is not "did not run". A target that keeps history but refuses to show it answers 401/403 — a refusal to show, not an unreachable target. Declaring both `statusPath` and `historyPath` is refused as `misconfigured` before anything is sent: two declarations are two questions, and the probe does not choose. An `unknown` history answer is not followed by a second query to another endpoint — one reconciliation is one request.

**Reading the history (AW-17, surface).** The evidence is not write-only: `GET /api/v1/ai/tool-effects/claims/:id/lookups` returns one claim's attempts newest first, with the conclusion, its cause, its **basis** (R-1: `current_state` | `receipt` | `unknown` — what the answer was based on; `unknown` means the target did not say or the row predates the column, and a current-state reading cannot establish "never accepted"), when it happened, who triggered it, whose identity the query carried, and the path actually requested — and the count the target stated for its retained history, `retainedCount` (R-26; `null` when it said nothing), together with `fewerThanPrevious` — «this reading holds N fewer records than the one before it», computed only when both readings carry a count and the newer one is smaller; a drop may be retention trimming or deletion, so the field never reads as «N were deleted», and it is never an input to a release or settle decision — and no argument plaintext, because the table never stored any. The target declares the basis in an optional `basis` field alongside `status`; an absent or unrecognised value is recorded as absent, never inferred from the method or path. It is judged `read AuditLog` and scoped like the in-flight read, so an audit reader sees their account's organisation (or their own rows) and a plain user is refused; an out-of-scope claim answers the same 404 as a missing one, because a 403 would confirm that the row exists. The in-flight list gains two additive readings per row: `reconcilable` (a status query is configured — a capability, not a promise of an answer) and `lastLookup` (the latest attempt, or `null` when nobody ever asked). The history also carries `coverage`, computed when the response is built, which states what the readings do and do not cover, with `basis` naming which of the two situations applies: `until-first-lookup` — the stretch from `claimedAt` to this claim's first reading was not observed at all, and `unobservedSeconds` is how long that stretch was — or `no-lookups-yet` when this attempt has no reading, where the whole life since `claimedAt` is the unobserved window; either way the duration is stated, never left blank. `observedFrom` is where observation begins (the first reading of this attempt, or `null` before one), `readingsBeforeClaim` counts the readings that predate the claim, and `expectedFirstAskAfterMinutes` is read from the same `CLAIM_RECONCILE_BACKOFF_MINUTES` plan the sweep uses (default 60) rather than written as a literal, so a deployment that changes the cadence changes the statement with it. Because a retry re-claims the same row and resets `claimedAt`, a reading older than the claim answers about the previous attempt — the window starts at `claimedAt`, and `readingsBeforeClaim` counts those earlier rows, which stay in the history as evidence instead of being read as this attempt's first sample. The OpenAPI proxy importer maps `x-keelbase-status-path` to `statusPath`, exactly as it maps `x-keelbase-revoke-path` to `revokePath`.

**A target we control answers with a receipt (F-128).** Where the target is on our side of the line — our own service, or a sidecar we place — the status answer carries `basis: "receipt"`, read from the target's own acceptance record rather than from a live object store. A target outside our control may stay silent: silence is stored as absent and shown as `unknown`. The rule exists because a receipt path with no controlled answer behind it would only ever be read, never exercised. `test/target-status-receipt.e2e-spec.ts` pins the whole path against a real-HTTP target: one read-only `GET` → the reconcile result → the evidence row → the lookup read face → the release decision's off-chain evidence column, all as a structured field, and then the two endings: a receipt releases its hold while a current-state (or undeclared) reading keeps it `claimed`.

**The first-party target answers from its own record (R-11).** The F-128 target was a stand-in; R-11 is the real thing. One of our own write endpoints — `POST /api/v1/todos` — accepts `Idempotency-Key`. The key is claimed **before** the handler runs by appending an `accepted` event to `inbound_write_acceptances`, a table that only ever gains rows; a request with the same key loses on the unique `(key, event)` index and therefore never executes the write a second time. The first response is kept verbatim and a retry of the same request is answered from it (`Idempotency-Replayed: true`); the same key with a different request, a key still in flight, and a key whose one attempt failed are all refused with 409 rather than re-run. The status route `GET /api/v1/target/write-acceptances/{key}` is what a B-path tool's `statusPath` points at when the target is KeelBase itself (that tool's audience must be `keelbase-self`); it is authenticated with the writer's delegation token, is `@Raw()` because the probe reads `status`/`basis` off the top level, and answers `{"status":"executed"|"not_executed","basis":"receipt"}` — `pending` and `failed` are answered as such and the probe does not read them as verdicts. The write half is `POST /api/v1/target/todos`: the same business write through the same service, authorized by the delegation identity instead of a session token (the guard resolves the subject to its user row so the record and the operation audit name the real actor) and carrying the same idempotency interceptor, so a proxy tool's key is claimed and recorded on this channel. Both subject shapes resolve: `local:<userId>` directly, and an OIDC subject through the same `providerHash` index the OAuth login uses — the signer emits the plaintext subject (the claims schema's `sub`), and the guard also accepts the encrypted `providerId` older instances wrote there, so a token issued before a rolling upgrade still resolves — both are hashed and matched in one lookup. The public route keeps session-only authentication; a 5-minute delegation is not taught to the global session guard. The auditor's face is `GET /api/v1/write-acceptances/{key}`: the same record as structured fields (`state`, and per event `endpoint` / `actorUserId` / `requestHash` / `resultType` / `resultId` / `at`), with no prose to parse. `test/receipt-first-party.e2e-spec.ts` runs the production probe against this same process.

**The kind also decides whether a release is allowed (R-9).** A `receipt` `not_executed` releases any effect: the target's own acceptance record says the key was never accepted, so re-sending cannot duplicate an effect that never happened. A `current_state` reading — or one whose basis was not declared — says only "not there now"; a record can be reversed or deleted later, so it cannot show that a non-idempotent effect never ran. Those weak readings release only when the tool declares a `dedup` guarantee that names **this target** and a retention **window still covering the time since the write attempt** (the target honours the `Idempotency-Key` the outbound write carries and drops a repeat of the same logical call). Since F-146/F-148 the declaration is `{ target, windowSeconds }`; a bare `yes`, an unknown window, an expired one, and a guarantee about another target all read as `unknown`, never as a soft yes. `dedup: no`, `dedup: unknown` and an absent declaration read as "no guarantee" too, because silence cannot license a retry; `dedup` is about the target dropping a repeated key, not about the effect being idempotent, and nothing declares the latter, so it is never inferred. When a weak reading cannot release, the hold stays `claimed` and its key stays occupied — the same call is not retried — and the decision is still recorded: one `claim_release` row opening `release refused (weak_reading)` names the reading (who asked, by which query, when, its conclusion and basis) together with the earlier readings on record, and carries no `releaseLookups` column. The reconcile result kind is `not_released`.

**Targets that cannot be asked.** Where no query channel exists — neither `statusPath` nor `historyPath`, or an external MCP server, which offers no such channel — the ledger **stays `unknown`** and the coverage statement declares the `target-status-unavailable` gap. That sentence is the point: **a missing recorded effect is not evidence that the write did not happen**, and the package says so about itself instead of leaving the reader to assume it.

**中文**

KeelBase 代工具对**外部目标**执行写时，请求**携带** `Idempotency-Key: <action key>`。

该值就是这次写的幂等键 —— 与本地账本所用**同一个**键（`sha256(userId : conversationId : toolName : canonical(args))`），故**一次逻辑调用在两侧是同一个键**，而不是两个需要事后对账的身份。

语义：**认这个头的目标**把携带同一键的两次请求当作**同一次操作**，可以回放第一次的结果而不再写一遍；忽略它的目标行为与今天完全一致。

**降级**：对不认这个头的目标，KeelBase **无从判断**超时的那次写是否落了地。这类结果记为 **unknown**，且**不盲目重试** —— 由人来对账。往任何一边猜都比直说更糟：「成功了」会掩盖一次可能没发生的写，「失败了」则会招来第二次、可能把第一次重复一遍。

**状态 —— 已发出（ACT-9b）**：`ProxyTool` 在**写**请求上发送 `Idempotency-Key`。键通过一个**一次工具执行期间**的作用域送到它手上（`src/ai/proxy/outbound-idempotency.ts`）—— 工具接口（`AiTool.execute`）是注册表里**每一个**工具共用的热路径，而读这个值的只有**一个**实现；为一个写出方加宽它，等于让所有工具替它付账。两条边界是有意的：**读**请求不带（这个头是写语义），**没走过认领路径**的调用**没有键可发**，故不发明一个。**只覆盖 B 路径（`ProxyTool`）**：外部 MCP 工具的出站调用走另一个客户端，不在本项范围内。发出这个头**不等于**目标会认它 —— 那取决于目标，而忽略它的目标行为与今天完全一致。

**消解 `unknown` —— 状态查询（AW-17）**：结局未知的写会让执行占位留在 `claimed`，其含义就是**未知** —— 它可能仍在跑、可能崩溃了、目标也可能收到也可能没收到。当目标提供**只读状态查询**时，这条账可以事后消解。查询按工具配置为 `statusPath` —— `[METHOD] path`、`{key}` 代表 action key，与 `revokePath` 同一约定（例如 `GET /contracts/status/{key}`）—— 并且：

- **只发 `GET`**；配成别的方法一律按 misconfigured 拒绝、**一个字节都不发**，故状态查询不可能变成第二次写；
- **只发一次**，不重试；
- 携带**写入者**的委托身份，不是管理员的 —— 目标按那个用户的权限放行读；
- 只有目标答 `{"status":"executed"|"not_executed"}` 时才判 `executed` / `not_executed`；超时、不可达、非 2xx、认不出的响应体、乃至根本没有查询通道，结论都是 `unknown`。在 `unknown` 之内，**401/403 自成一个成因 `not_permitted`**（F-122）：目标是**有意拒绝展示**这条记录，这与「目标坏了」是两件事 —— 读者按成因字段分流，不必去读哪句散文是哪一句。

真答案会让账收敛（`executed` → `settled`；`not_executed` → `released` 仅当读数足以授权重试 —— 见下文 R-9 —— 否则占位保持 `claimed`）。每次尝试都留下证据 —— 何时、按哪个查询、结论是什么 —— 于是「从没问过」与「问了没答案」是两个读数。`POST /api/v1/ai/tool-effects/claims/:id/reconcile` 对一条陈旧占位执行一次查询（仅管理员；仍在陈旧阈值内的占位按 `not_stale` 拒绝，因为它可能正在跑）。

**读目标的历史（AW-17 第二种模式）**：保留历史的目标通过 `historyPath` 读取（`[METHOD] path`、`{key}`，同一约定；一次 `GET`、不重试、用写入者身份）。应答仍须带目标自己的判决 —— `{"status": ...}`，可选 `basis` —— 探针不读别的。响应对自己覆盖范围的披露，决定一份**缺失的判决**叫什么：`history.available:false` → `history-unavailable`，`history.coversActionKey:false` → `history-does-not-cover`，`history.complete:false`（或 `hasMore:true`）→ `history-truncated`，有历史但以上都没披露 → `history-no-verdict`，连历史对象都不是 → `unrecognized_answer`。自 R-24 起，目标也可改为披露它保留窗口的**起点**（`history.historyStartsAt`，ISO 8601）：探针拿它与写尝试（占位的 `claimedAt`，绝不是「现在」）比较，起点**晚于**尝试 ⇒ `history-starts-after-attempt` —— 这是算出来的成因，与目标自报的 `history-does-not-cover` 分开成值；起点早于等于尝试 ⇒ 原有判定原封不动，缺席该字段的目标行为与从前完全一致。自 R-25 起，「没有历史」是两个事实、两套补救：`history.available:false` 搭配 `history.apparatus:"absent"` 表示目标侧根本没有这套系统（`history-apparatus-absent`），而只有 `available:false`、或配 `"present"`、或配认不出的词，仍是「系统在、但这类记录不留历史」（`history-unavailable`）；只有字面 `'absent'` 会改变读数，R-25 之前写成的目标保持原值。自 R-26 起，应答可以说出目标保留的历史里有多少条记录（`history.retainedCount`，非负整数）—— 选条数而不是摘要，因为摘要要约定算法、那对每一个第三方都会变成契约问题 —— 这个数逐次留存，好让后一次读数能对照前一次；用不了的值存成缺席，绝不取整成一个可比的数字。它们全是 `unknown`，且**没有披露的空历史是 `history-no-verdict`** —— 绝不是 `not_executed`，因为「不在列表里」不是「没发生」。目标留着历史却拒绝展示时答 401/403 —— 那是「不给看」，不是不可达。同时声明 `statusPath` 与 `historyPath` 会在发送前按 `misconfigured` 拒绝：两处声明是两个问题，探针不替人挑。历史答 `unknown` 时不会再去问另一个端点 —— 一次对账就是一次请求。

**读历史（AW-17 读面）**：证据不是只写不读的：`GET /api/v1/ai/tool-effects/claims/:id/lookups` 按最近的在前返回一条占位的全部尝试，带结论、成因、**种类**（R-1：`current_state` | `receipt` | `unknown` —— 答案基于什么；`unknown` 表示目标没说，或该行早于本列，且当前状态读数确立不了「从未被接受」）、时刻、发起人、查询携带的身份，以及真正请求过的路径，以及目标为它保留的历史说出的条数 `retainedCount`（R-26；目标没说时为 `null`）与 `fewerThanPrevious` —— 「这次读数比上一次少 N 条」，只在两行都带条数、且新的更少时计算；下降可能是保留期裁剪，也可能是删除，故它绝不读作「删了 N 条」，也绝不作为释放或落定决定的输入 —— 且没有参数明文，因为表里从未存过。种类由目标在 `status` 旁的可选 `basis` 字段声明；缺省或认不出的取值一律记为未声明，**不按方法或路径反推**。判 `read AuditLog`、范围同在途读面：审计读者看到账号所属组织（或本人行），普通用户被拒；范围外的占位与不存在的占位回同一个 404，因为 403 会确认这一行存在。在途清单每行加两个加性读数：`reconcilable`（配了状态查询 —— 是能力，不承诺有答案）与 `lastLookup`（最近一次尝试；从没人问过为 `null`）。历史响应还带 `coverage`，在构造响应时现算，说明这些读数覆盖与未覆盖什么；`basis` 点名是两种情形中的哪一种：`until-first-lookup` —— 从 `claimedAt` 到本次首条读数之间那段完全没有观测，`unobservedSeconds` 就是那段的长度 —— 或本次一条读数都没有时的 `no-lookups-yet`，此时自 `claimedAt` 以来全部是未观测窗口；两种情形都给出时长，绝不留空。`observedFrom` 是观测起点（本次首条读数；还没有则为 `null`），`readingsBeforeClaim` 计入早于本次占位的读数，`expectedFirstAskAfterMinutes` 读自清扫所用的同一份 `CLAIM_RECONCILE_BACKOFF_MINUTES` 计划（默认 60），而不是写死在代码里 —— 改了节奏的部署，这句声明随之改。由于重试会重占位同一行并重置 `claimedAt`，早于占位的读数回答的是上一次尝试 —— 窗口从 `claimedAt` 起算，`readingsBeforeClaim` 计入那些更早的行，它们仍作为证据留在历史里，而不会被读作本次的首个采样。OpenAPI 代理导入器把 `x-keelbase-status-path` 映射为 `statusPath`，与 `x-keelbase-revoke-path` → `revokePath` 同法。

**我们控制的目标用收据作答（F-128）**：当目标在我们一侧 —— 自有服务，或我们放下的 sidecar —— 状态应答带 `basis: "receipt"`，读自目标自己的受理记录，而不是活的对象存储。不在我们控制内的目标仍可沉默：沉默存为缺省、显示为 `unknown`。这条规则存在的理由是：背后没有一个受控答案的收据路径，只会被读、永不被跑。`test/target-status-receipt.e2e-spec.ts` 用真实 HTTP 目标钉住整条路：一次只读 `GET` → 对账结果 → 证据行 → 查询读面 → 释放决定的链外证据列，全部以结构化字段呈现，随后是两种结局：收据释放它的占位，而当前状态（或未声明种类）的读数让占位保持 `claimed`。

**本方目标用自己的记录作答（R-11）。** F-128 的目标是个替身；R-11 是真东西。本方的一个写端点 —— `POST /api/v1/todos` —— 接受 `Idempotency-Key`。键在处理器运行**之前**被认领：向只增不改的 `inbound_write_acceptances` 追加一条 `accepted` 事件；携带同键的请求在唯一索引 `(key, event)` 上落败，故绝不会把这次写执行第二遍。首次响应原样留存，同一请求的重试由它作答（`Idempotency-Replayed: true`）；同键不同请求、仍在途的键、唯一一次尝试已失败的键，一律 409 拒绝而不是重跑。状态路由 `GET /api/v1/target/write-acceptances/{key}` 就是「目标是 KeelBase 自己」时 B 路径工具的 `statusPath` 所指向的端点（该工具的 audience 必须配 `keelbase-self`）；它以写入者的委托 token 认证，标 `@Raw()`（探针从顶层读 `status`/`basis`），并答 `{"status":"executed"|"not_executed","basis":"receipt"}` —— `pending` 与 `failed` 如实作答，探针不把它们读成判决。写半边是 `POST /api/v1/target/todos`：同一笔业务写、经同一个服务，授权凭的是委托身份而不是会话 token（守卫把主体解析到用户行，故记录与操作审计写明真实操作人），并携带同一个幂等拦截器 —— 代理工具的键在这条通道上被受理并记录。两种主体形状都能解析：`local:<userId>` 直查；OIDC 主体走 OAuth 登录同一套 `providerHash` 索引 —— 签发方现在发的是明文主体（claims 契约里的 `sub`），守卫也接受旧实例写进去的加密 `providerId`，故滚动升级之前签出的 token 仍能解析；两者一起哈希、一次查询匹配。公开路由保持只认会话身份；5 分钟的委托不会被教给全局会话守卫。审计者的读面是 `GET /api/v1/write-acceptances/{key}`：同一份记录以结构化字段呈现（`state`，以及每条事件的 `endpoint` / `actorUserId` / `requestHash` / `resultType` / `resultId` / `at`），没有散文要解析。`test/receipt-first-party.e2e-spec.ts` 让生产探针对着同一个进程跑完整条路。

**种类也决定能否放行（R-9）。** `receipt` 的 `not_executed` 对任何效果都释放：目标自己的受理记录说这个键从未被接受，故重发不可能重复一个从未发生的效果。`current_state` 读数 —— 或没有声明种类的读数 —— 只说了「现在不在」；记录之后可能被撤销或删除，故它证明不了非幂等效果从未落地。这类弱读数只有在工具声明了**关于这个目标**、且**保留窗口仍覆盖自写尝试起已过时长**的 `dedup` 保证（目标遵守出站写携带的 `Idempotency-Key`，会丢掉同一逻辑调用的重复）时才释放。自 F-146/F-148 起声明为 `{ target, windowSeconds }`；裸 `yes`、未知窗口、已过期、以及关于另一个目标的保证，一律读作 `unknown`，绝不当作软性 yes。`dedup: no`、`dedup: unknown` 与缺席声明一律读作「没有保证」，因为沉默不能授权重试；`dedup` 说的是目标丢掉重复的键，不是效果幂等，而没有任何声明说后者，故绝不推断。弱读数不能释放时，占位保持 `claimed`、键仍被占住 —— 同一次调用不会被重试 —— 而决定照样记下：一条以 `release refused (weak_reading)` 开头的 `claim_release` 行，点名那份读数（谁问的、按什么查的、何时、结论与种类）以及在案的更早读数，且不带 `releaseLookups` 列。对账结果种类为 `not_released`。

**问不到的目标**：没有查询通道时 —— `statusPath` 与 `historyPath` 都没配，或是外部 MCP server（那条路径不提供这种通道）—— 账**保持 `unknown`**，覆盖声明带上 `target-status-unavailable` 缺口。那句话才是要点：**没有记录下来的副作用，不是「这次写没发生」的证据**；包自己把这件事说出来，而不是留给读者去假设。

**What a tool declares about its target (AW-19).** `AiTool.capabilities` carries three declarations — `statusLookup`, `cancellation`, `dedup`; `statusLookup` and `cancellation` are `yes` / `no` / `unknown`, while `dedup` is either that verdict or, since F-146/F-148, a `{ target, windowSeconds }` guarantee (a bare `yes` is a promise with no horizon and licenses nothing). An absent field is `unknown`. **`unknown` is not a weaker `yes`**: every gate reads `no` and `unknown` the same way (no attempt), because "we were never told" cannot license acting as though we were.

The status query is gated on `statusLookup`: only a literal `yes` lets the reconciliation attempt a lookup. `no` and `unknown` send nothing, conclude `unknown`, and leave the `target-status-unavailable` gap — never a success. `ProxyTool` derives `statusLookup` from the configured `statusPath` or `historyPath` (either configured endpoint is the target offering a query; neither means *we* have no channel, which is not the same as the target having none, so it stays `unknown`). `cancellation` is a declaration only today: the proxy config has no target-side cancel channel, so a `yes` there licenses nothing. `dedup` is consumed by the reconcile release gate (R-9 and its F-146/F-148 follow-up), but not by the executor, which has no retry path for an unknown external outcome — a `dedup` guarantee does not itself produce a re-send. A test pins the second point.

**工具对目标的声明（AW-19）。** `AiTool.capabilities` 带三项声明 —— `statusLookup` / `cancellation` / `dedup`；前两项是 `yes` / `no` / `unknown`，`dedup` 则可以是该判定词，或自 F-146/F-148 起的 `{ target, windowSeconds }` 保证（裸 `yes` 是没有期限的承诺，不授权任何事）。缺席的字段是 `unknown`。**`unknown` 不是弱一些的 `yes`**：每一道闸都按 `no` 读它（不尝试），因为「没人告诉过我们」不能授权我们当作被告知过。

状态查询由 `statusLookup` 把关：只有字面 `yes` 才让对账去尝试查询。`no` 与 `unknown` 一个字节都不发、结论 `unknown`，并留下 `target-status-unavailable` 缺口 —— 绝不报成功。`ProxyTool` 由配置的 `statusPath` 或 `historyPath` 派生 `statusLookup`（配了任一端点即目标提供了查询；都没配意味着**我们**没有通道，这不等于目标没有，故留 `unknown`）。`cancellation` 今天只是声明：代理配置里没有目标侧的取消通道，故那里 `yes` 不授权任何事。`dedup` 由对账释放闸消费（R-9 及其 F-146/F-148 后续），但执行器不消费它 —— 执行器对结局未知的外部调用没有重试路径，故一个 `dedup` 保证本身不会产生一次重发。这一点由测试钉住。

**The basis a write was decided on (AW-15).** A write claim records *what* was authorized (`authorization_ref`) and *when* (`claimed_at`), but not *under which grant*. Two nullable columns freeze that reading at decision time — `decided_role`, read from the user row, and `policy_revision`, the same content fingerprint the authorization snapshot records — so a record can still answer "which role and which policy revision let this through" after the role has been revoked. Both are resolved by the gate that already owns those sources, and a re-claim replaces them because the row describes the latest attempt. A missing value reads `unknown` and is never backfilled: the stored facts cannot prove it. The in-flight read surface carries both columns, and a row written before they existed reports the same word a reader would use for "nobody can tell".

**一次写当时依据的是哪一份授予（AW-15）。** 占位行记下了授权**是什么**（`authorization_ref`）与**何时**（`claimed_at`），却没记**依据哪一份授予**。两个可空列在判定那一刻冻结这个读数 —— `decided_role` 读自用户行，`policy_revision` 与授权快照记录的是同一个内容指纹 —— 于是角色被撤销之后，记录仍答得出「当时哪个角色、哪一版策略放行的」。两者都由本来就持有这些来源的门控解析，且重占位会替换它们，因为这一行描述的是最近一次尝试。缺失值读作 `unknown`，绝不回填：已存的事实证不了它。在途读面带出这两列；引入它们之前的行，与读者说「没人能说」时用的是同一个词 —— 既不是「没有角色」，也不是「没有策略」。

**Operation identity arbitrates retries (AW-20).** The per-conversation idempotency key cannot answer "has this *operation* already started somewhere else", because the conversation is part of the key. `operationKeyOf = sha256(userId, toolName, canonicalised arguments)` names that identity, and a partial unique index on `ai_write_claims` (rows where `status = 'claimed'`) makes it the arbitration point: a retry from another session or worker stops instead of sending a second real write. The index binds in-flight rows only, so the same parameters can still be a second, legitimate operation once the first has settled; that repeat is recorded and annotated `possible_duplicate` rather than silently treated as new. This is a discovery, not a verdict — nothing is rejected, rewritten or compensated on the strength of it.

**操作身份成为重试的仲裁点（AW-20）。** 按会话划分的幂等键答不了「这个**操作**是不是已经在别处开始过」，因为会话就在键里。`operationKeyOf = sha256(用户, 工具, 规范化参数)` 把这个身份命名出来，而 `ai_write_claims` 上一个**只覆盖 `claimed` 行**的部分唯一索引使它成为仲裁点：来自另一会话或 worker 的重试会停下，而不是发出第二次真实外部写。该索引只绑在途行，故第一个操作落定之后，相同参数仍可作为另一次合法操作执行；那次重复会被登记并标注 `possible_duplicate`，而不是静默当作新操作。这是发现，不是判决 —— 不因此拒绝、不改写、不触发补偿。

---

## 7. 环境变量 / 7. Environment Variables

```bash
AI_PROVIDER=deepseek
AI_CHAT_MODEL=deepseek-v4-flash
AI_MAX_TOKENS=4096
AI_TEMPERATURE=0.7
CONVERSATION_TTL=3600

DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com

QWEN_API_KEY=sk-...
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1

OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1
```

---

## 8. 测试规格 / 8. Test Specification

### 单元测试覆盖 / Unit Test Coverage

| 模块 / Module | 测试数 / Test count | 关键场景 / Key scenarios |
|------|--------|---------|
| ProviderFactory | 8 | 注册/获取/重复/未找到 / Register/get/duplicate/not-found |
| OpenAICompatibleProvider | 15 | generate/stream/tools/错误 / generate/stream/tools/errors |
| ToolRegistry | 14 | 注册/查找/执行/参数校验 / Register/lookup/execute/argument validation |
| 4 个具体 Tool | 29 | 正常/空/错误/参数过滤 / Normal/empty/error/argument filtering |
| ConversationService | 18 | CRUD/过期/裁剪/权限 / CRUD/expiry/trimming/permissions |
| AiService | 14 | 对话/工具循环/Fallback/SSE/RAG 分支 / Chat/tool loop/Fallback/SSE/RAG branches |
| KnowledgeService | 8 | CRUD/全文检索/分页 / CRUD/full-text search/pagination |
| RagAgent | 4 | 注入检索结果/空检索降级/过滤 tool 消息 / Inject retrieval results/empty-retrieval fallback/filter tool messages |

### 端到端测试 / End-to-End Tests

- 完整 AI 对话流程
  Complete AI chat flow
- 数据隔离验证
  Data isolation verification
- 限流验证
  Rate limit verification
- 导航切换状态保持
  Navigation switch state preservation
- Profile 迁移验证
  Profile migration verification
- 退出登录验证
  Logout verification
- 知识库 CRUD（管理员增查改删 + 普通用户 403）
  Knowledge base CRUD (admin create/read/update/delete + regular user 403)
