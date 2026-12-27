# Front Flutter — Full-Stack Base Platform AI Development Guide

> 本项目是一个 **AI 驱动的企业应用工程体系**基座——让 AI 按系统约定快速生成带安全、三端可用的企业应用，以此为基座可快速开发新的全栈应用。
> 定位（Roadmap V2 战略三角）：**Build → Run → Trust → Private Deploy**——
> ① **Build 开发期 AI**：Application Protocol 协议化配置 → AI 生成业务模块（entity/DTO/API/页面/权限/审计）；系统只提供约定，AI 负责生成，**不做内建低代码/代码生成器**；
> ② **Run 运行时 AI**：业务安全的 Agent harness——Agent 工具调用限定用户数据范围、写操作需人工确认、CASL 行级权限 + 全链路审计；
> ③ **Trust / Private Deploy**：数据主权与私有化部署，AI 全程可审计、可撤销。
> **工程哲学（DNA）**：`AI Generates. Architecture Constrains. Runtime Governs. Tests Verify. Humans Decide.`——四核心原则（Runtime over Prompt / Capability ≠ Authority / Trust Verifiable / Design for Recovery）是架构决策检查清单，见 [docs/keelbase-dna.md](docs/keelbase-dna.md)。
> 写代码之前，请先阅读此文件了解架构、约定和安全规则。

> 致谢：本项目由 Claude Code（Anthropic）协助开发，架构设计、代码实现与文档均有 Claude 的贡献。

---

## 1. 技术栈总览

| 层 | 技术 | 说明 |
|----|------|------|
| 前端框架（移动） | Flutter 3.x + Material 3 | iOS / Android / Web 预览三端 |
| 前端框架（Web 宿主） | Vue3 + Element Plus (Vite + Pinia) | 企业应用 Web 端宿主：工作台 + 管理台同一壳；React 19 + MUI 预览版 |
| 状态管理（移动） | Provider (ChangeNotifier) | 轻量、官方推荐 |
| 网络层（移动） | Dio | HTTP 客户端，含 JWT 拦截器 + 自动刷新 |
| 路由（移动） | GoRouter | 声明式路由 + 重定向守卫 |
| 持久化（移动） | SharedPreferences + flutter_secure_storage | 主题偏好 + Token 安全存储 |
| 后端框架 | NestJS 11.x + TypeScript | 模块化、装饰器驱动 |
| ORM | TypeORM | 支持 SQLite (dev) / PostgreSQL (prod) |
| 认证 | JWT (access + refresh token) | 轮换策略 + SHA-256 哈希存储 |
| 校验 | class-validator + Joi | DTO + 环境变量双重校验 |
| 日志 | pino (nestjs-pino) | 结构化 JSON 日志，dev 用 pino-pretty |
| 可观测性 | Prometheus + OpenTelemetry | /metrics 指标端点 + OTLP 链路追踪 |
| API 文档 | Swagger (OpenAPI) | 开发环境自动生成 |
| 容器化 | Docker + Nginx | 生产部署 |

---

## 2. 项目结构

```
KeelBase/
├── Front-Flutter/                 # Flutter 前端
│   ├── lib/
│   │   ├── main.dart              # 入口：依赖注入 + MultiProvider
│   │   ├── app.dart               # App widget：主题 + 路由 + i18n
│   │   ├── core/
│   │   │   ├── api/               # ApiClient (Dio 封装) + ApiResponse
│   │   │   ├── config/            # AppConfig (环境配置加载)
│   │   │   ├── constants/         # 全局常量
│   │   │   ├── errors/            # 异常类型定义
│   │   │   ├── i18n/              # AppLocalizations (zh/en) 国际化
│   │   │   ├── router/            # GoRouter 配置 + 路由守卫
│   │   │   ├── security/          # SecureStorageService (Token 安全存储)
│   │   │   ├── services/          # 主题、连接检测、缓存、分析、日志、Token刷新
│   │   │   ├── theme/             # AppTheme + 深浅色主题
│   │   │   ├── time/              # TimeProvider (可测试的时间抽象)
│   │   │   ├── utils/             # validators 等工具
│   │   │   └── widgets/           # AppShell, Loading, ErrorView, EmptyView, Toast, Skeleton, FormField, PaginatedList
│   │   └── features/              # 功能模块（每个功能独立文件夹，Clean Architecture）
│   │       ├── auth/              # 登录/注册 (data/domain/presentation)
│   │       ├── dashboard/         # 首页概览
│   │       ├── events/            # 日历事件列表 + 表单 (data/domain/presentation)
│   │       ├── explore/           # 发现页（快捷入口）
│   │       ├── legal/             # 隐私政策 + 服务条款
│   │       ├── profile/           # 个人中心
│   │       ├── settings/          # 设置页（主题、语言、版本）
│   │       ├── splash/            # 启动页（自动登录检测）
│   │       ├── upload/            # 文件上传 (data/domain/presentation)
│   │       └── users/             # 用户列表/详情 (data/domain/presentation)
│   └── test/                      # Flutter 测试
│
├── Server-NestJS/                 # NestJS 后端
│   ├── src/
│   │   ├── main.ts                # 启动：OTel 初始化 → Nest → pino → Swagger
│   │   ├── app.module.ts          # 根模块：Config、TypeORM、Throttler、Logger、全局守卫
│   │   ├── config/                # env.config.ts (Joi schema) + logging.ts (pino) + typeorm-data-source.ts
│   │   ├── common/
│   │   │   ├── entities/          # 共享实体 (User)
│   │   │   ├── dto/               # 通用 DTO (PaginationDto)
│   │   │   ├── casl/              # CASL 授权：CaslAbilityFactory + PoliciesGuard + @CheckPolicies/@CurrentAbility
│   │   │   ├── decorators/        # Raw() 等自定义装饰器
│   │   │   ├── filters/           # AllExceptionsFilter (全局异常)
│   │   │   ├── interceptors/      # ResponseInterceptor (统一响应包装，@Raw() 跳过)
│   │   │   ├── interfaces/        # ApiResponse 接口
│   │   │   └── utils/             # file-validator.ts (魔数校验)
│   │   ├── auth/                  # 认证模块 (JWT + bcrypt + 登录锁定 + Token轮换 + MFA/强制改密/SSO OIDC)
│   │   ├── users/                 # 用户模块 (CRUD + 分页 + CASL + 所有权校验)
│   │   ├── events/ + todos/       # 日历事件 + 待办清单
│   │   ├── notifications/         # 站内通知 + SSE + WS 推送
│   │   ├── search/                # 全局搜索
│   │   ├── health/ + metrics/     # 健康检查 + Prometheus 指标
│   │   ├── upload/                # 文件上传（MIME + 魔数 + 扩展名校验）
│   │   ├── ai/                    # AI 助手（对话/工具/RAG/评测/记忆/副作用撤销/MCP 出口）
│   │   ├── crm/ + pm/ + approval/ # 旗舰应用（AI CRM / Project / Approval）
│   │   ├── contracts/ + suppliers/ + tags/ + notes/ + books/ + posts/ + reports/  # 生成/示例业务模块
│   │   ├── org/ + points/ + feedback/ + marketing/ + sms/              # 组织/积分/反馈/运营/短信
│   │   ├── flows/                 # FLOW 工作流引擎
│   │   ├── plugins/ + mcp/ + headless/ + webhooks/                     # 扩展：插件/MCP/无头/Webhook
│   │   ├── admin/ + settings/ + data-import/ + templates/ + form-builder/ + maintenance-tasks/  # 管理侧
│   │   ├── queue/ + push/ + realtime/ + mail/                          # 基础设施：队列/推送/实时/邮件
│   │   ├── feature-flags/ + app-version/ + circuit-breaker/ + alert-webhook/ + operation-audit/  # 开关/版本/熔断/告警/审计
│   │   ├── tracing.ts             # OpenTelemetry 初始化
│   │   └── migrations/            # TypeORM 迁移文件（清单单源 → src/config/postgres-migrations.ts）
│   ├── test/                      # E2E 测试
│   ├── uploads/                   # 上传文件目录
│   └── data/                      # SQLite 数据文件
│
├── Web-Admin-Vue/                     # Web 端宿主（Vue3 + Element Plus，工作台 + 管理台同一壳，独立构建/部署）
│
├── .github/
│   ├── workflows/ci.yml           # CI（GitHub Actions，push 到 GitHub main 自动触发）
│   └── dependabot.yml             # 自动依赖更新 (npm + pub + docker)
├── docker-compose.yml             # 容器编排 (PostgreSQL + NestJS + Nginx)
├── docker-compose.prod.yml        # 生产覆盖 (HTTPS + TLS 证书)
├── Dockerfile                     # 多阶段构建 (NestJS + Flutter web + Nginx)
├── nginx.conf                     # Nginx 开发配置 + 安全头部
├── nginx.https.conf               # Nginx 生产 HTTPS 配置
├── task_plan.md                   # 当前任务的执行计划
└── CLAUDE.md                      # ← 你正在看这个
```

---

## 3. 前端架构与规范

### 3.1 数据流

```
用户操作 → Provider 方法 → Repository 接口 → Remote DataSource → Dio/ApiClient → API 响应 → Model → notifyListeners() → UI 重建
```

- **Provider**: 持有状态+业务逻辑，调用 Repository
- **Repository**: 抽象数据源，通过构造函数注入（无 Fake，直接连接 API）
- **RemoteDataSource**: 封装具体的 HTTP 调用逻辑
- **Model**: 纯 Dart 类（含 `fromJson`/`toJson`）
- **Screen**: StatelessWidget + context.watch\<X\>()
- **Widget**: 哑组件，通过构造函数或 Provider 接收数据

### 3.2 添加新功能的步骤（Clean Architecture 模式）

```
1. 创建文件夹结构: features/<name>/{data,domain,presentation}
2. 定义 Model → features/<name>/data/models/xxx_model.dart
3. 定义 Repository 接口 → features/<name>/domain/repositories/xxx_repository.dart
4. 创建 RemoteDataSource → features/<name>/data/datasources/xxx_remote_datasource.dart
5. 创建 Repository 实现 → features/<name>/data/repositories/xxx_repository_impl.dart
6. 创建 Provider → features/<name>/presentation/providers/xxx_provider.dart
7. 创建 UI → features/<name>/presentation/pages/xxx_page.dart
8. 在 main.dart 注册 Repository + Provider
9. 在 core/i18n/app_localizations.dart 添加 i18n 字符串
10. 在 core/router/app_router.dart 添加路由
```

### 3.3 i18n 规则

所有用户可见文本必须通过 AppLocalizations：

```dart
// 定义（在 AppLocalizations 类中）
String get myLabel => _t('English', '中文');

// 使用（context.l10n 扩展方法）
Text(context.l10n.myLabel)

// 带参数的形式（定义成 getter 返回方法）
String get welcomeTo => (String name) => _t('Welcome to $name', '欢迎来到$name');
// 使用
Text(context.l10n.welcomeTo('KeelBase'))
```

### 3.4 主题规则

```dart
// ✅ 正确：使用 AppTheme
ThemeData light = AppTheme.lightTheme;
ThemeData dark  = AppTheme.darkTheme;

// ✅ 获取主题色
context.colorScheme.primary   // 主色
context.colorScheme.onSurface // 文本色

// ❌ 不要：硬编码颜色值
```

### 3.5 网络层

```dart
// API 调用（自动携带 JWT token）
final res = await ApiClient().get('/events', queryParameters: {...});
final res = await ApiClient().post('/auth/login', data: {...});

// Token 自动刷新：Dio 拦截器自动处理 401 → 调用 /auth/refresh → 重试
// 若 refresh 失败 → onAuthFailure 回调 → authProvider.logout() → 跳转登录
```

### 3.6 文件组织规则

- 每个新功能一个文件夹 `features/<name>/`
- 功能内使用 Clean Architecture 分层：`data/`, `domain/`, `presentation/`
- 禁止在 `core/` 放功能逻辑
- 文件名: `snake_case.dart` | 类名: `PascalCase` | 变量: `camelCase`
- **所有源码文件必须带 `SPDX-License-Identifier: Apache-2.0` 头**（生成器 `keelbase init` 自动加；手写 / AI 生成的新文件需带上，遗漏时用 `node scripts/add-license-headers.mjs` 补齐）

### 3.7 通用组件

| 组件 | 用途 |
|------|------|
| `LoadingWidget(message?)` | 居中加载指示器 |
| `AppErrorView(message, actionLabel?, onRetry?)` | 错误页面 + 重试按钮 |
| `AppEmptyView(icon?, message, actionLabel?, onAction?)` | 空状态页面 |
| `AppToast.show/success/error(context, msg)` | Toast 通知 |
| `AppSkeleton` | 骨架屏加载效果 |
| `AppFormField` | 表单输入组件 |
| `PaginatedListView` | 分页列表组件 |

### 3.8 底部导航

AppShell 提供 5 个底部 Tab（含 More 按钮共 6 槽位）：
1. **Home** (`/dashboard`) — 首页概览
2. **Events** (`/events`) — 日历事件
3. **More** — 更多菜单
4. **Explore** (`/explore`) — 发现页
5. **AI** (`/ai`) — AI 对话
6. **Todos** (`/todos`) — 待办清单

---

## 4. 后端架构与规范

### 4.1 模块结构

每个功能模块遵循：
```
feature/
├── feature.module.ts      # 引入 TypeOrm.forFeature + Controller + Service
├── feature.controller.ts   # @Controller + 路由 + Swagger 装饰器
├── feature.service.ts      # 业务逻辑
├── feature.entity.ts       # TypeORM 实体
└── dto/
    ├── create-feature.dto.ts
    └── update-feature.dto.ts
```

### 4.2 API 设计规范

```
URL 格式: /api/v1/{resources}   （仅名词复数，禁止动词）
方法语义: GET=查询  POST=创建  PUT=全量更新  DELETE=删除
分页:     ?page=1&limit=20&sort=createdAt&order=desc
```

**统一响应结构**（所有接口必须返回此格式）：

```json
{
  "code": 200,
  "message": "操作成功",
  "data": {},
  "timestamp": "2026-07-24T09:12:55Z"
}
```

**排序声明（可选，只出现在返回有序行的读上）**：信封带 `ordering{field, direction, controlledBy, tiebreak, attested}`，由端点上的 `@ResponseOrdering(...)` 声明、`ResponseInterceptor` 写进信封。`controlledBy` 说这个字段由接收方还是产出方提供；`tiebreak` 为 `null` 表示并列无序（分页成员随之不确定）；`attested` 说位置是否被哈希链覆盖（`createdAt` 不入 payload ⇒ `none`）。**声明必须描述查询真正执行的东西**——查不到就别声明，宁可缺也不要写一份替不存在的保证背书的说明。

**跨语言序列化规则**：

| 规则 | 说明 |
|------|------|
| 字段命名 | 统一 camelCase |
| 时间格式 | ISO 8601 字符串 |
| 布尔字段 | 禁止 `is_` 前缀 |
| 空值 | 使用 `null` 而非空字符串 |

### 4.3 权限控制

```typescript
// 所有 Controller 默认需要 JWT 认证（全局 JwtAuthGuard）
// 公开端点加 @Public() 装饰器
@Public()
@Post('login')
async login(@Body() dto: LoginDto) { ... }

// 获取当前用户
@Get('me')
async profile(@CurrentUser() user: JwtPayload) { ... }
```

**CASL 授权**（全局 PoliciesGuard，在 JwtAuthGuard 之后执行）：

```typescript
// 仅管理员可访问的端点（路由级策略）
@CheckPolicies((ability) => ability.can('manage', 'all'))
@Get()
async findAll(...) { ... }

// 行级校验（服务层/控制器用 @CurrentAbility() 取能力）
@Get(':id')
async findOne(@Param('id') id: number, @CurrentAbility() ability: AppAbility) {
  if (ability.cannot('read', subject('Event', event))) {
    throw new ForbiddenException('无权访问');
  }
}
```

**能力规则**（`CaslAbilityFactory`，`src/common/casl/`）：
- `admin` → `can('manage', 'all')`（管理一切资源）
- `user` → `can('manage', 'User', { id: user.sub })`、`can('manage', 'Event', { userId: user.sub })`
- `UserRole` 枚举：`user`（默认）/ `admin`，存于 User 实体 `role` 列
- JWT access token payload 包含 `role` 字段

**所有权规则**：
- Users: 本人或管理员可查看/更新/删除（`@CheckPolicies` + ability 条件）
- Events: 本人或管理员可访问（`userId === user.sub`）
- 实例校验通过 `subject('User'|'Event', obj)` 提供 subject 名

### 4.4 速率限制

- 全局：60 次/分钟
- `POST /auth/login`：20 次/分钟
- `POST /auth/login-phone`：20 次/分钟
- `POST /auth/oauth`：10 次/分钟
- `POST /auth/register`：3 次/分钟
- `POST /auth/forgot-password` / `reset-password` / `verify-email` / `resend-verification`：5 次/分钟
- `POST /auth/send-sms-code`：20 次/分钟
- `GET /health`：60 次/分钟（`?detail=true` 时同样限流，防依赖故障占满 DB 连接池）

### 4.5 文件上传

```typescript
// POST /api/v1/upload
// Content-Type: multipart/form-data
// 支持格式: jpg, png, gif, webp, pdf, zip
// 最大: 10MB
// 安全校验: MIME type + 扩展名白名单 + 魔数头部验证
```

返回值：
```json
{
  "url": "/uploads/123456789-file.jpg",
  "filename": "123456789-file.jpg",
  "originalName": "photo.jpg",
  "size": 102400,
  "mimeType": "image/jpeg"
}
```

---

## 5. 安全规则（必须遵守）

### 5.1 认证安全

| 规则 | 说明 |
|------|------|
| 密码 | 最少 8 位，必须包含字母和数字，bcrypt 12 轮 |
| 登录锁定 | 连续 10 次失败 → 锁定 15 分钟 |
| Token 轮换 | refresh token 每次使用后更新，旧 token 立即失效 |
| Token 存储 | refresh token 存 SHA-256 哈希，非明文 |
| 防枚举 | 用户不存在/密码错误返回相同提示 |
| 防时序 | 认证失败随机延迟 200-500ms |
| 会话清除 | refresh token 不匹配时清除所有会话 |
| 静态加密 | phone / providerId 用 AES-256-GCM 加密存储；providerId 用 HMAC-SHA256 派生 providerHash 供查询 |
| 身份缺失 | 一律 DENY（fail-closed）：身份解析失败/缺席不得回落匿名/默认主体继续执行 |
| 特权哨兵 | 工具门控的系统账号 `'0'`（跳过角色白名单 / adminOnly）只可由受信进程内入口产生；请求侧身份不得映射为它 |

### 5.2 请求安全

| 规则 | 说明 |
|------|------|
| Body 限制 | JSON body ≤ 1MB |
| CORS | 生产环境设为具体域名白名单 |
| Helmet | 安全头部自动注入 |
| Validation | class-validator whitelist（剔除多余字段）|
| Sort 注入防护 | sort 参数白名单校验 |
| 路由守卫 | 未认证自动重定向到登录页 |

### 5.3 文件上传安全

| 规则 | 说明 |
|------|------|
| MIME 校验 | 客户端声明的 MIME type 白名单 |
| 扩展名校验 | 文件名扩展名白名单 |
| 魔数校验 | 读取文件头部字节验证真实格式 |
| 大小限制 | 最大 10MB |
| 失败清理 | 魔数不匹配 → 拒绝上传（memoryStorage 无磁盘残留） |
| 图片处理 | 光栅图（jpeg/png/webp）统一转 WebP（质量 80）+ 宽度上限 1280；gif/pdf/zip 原样 |

### 5.4 部署安全

| 规则 | 说明 |
|------|------|
| Docker | 非 root 用户运行 |
| Swagger | 仅开发环境可用 |
| HSTS | 生产环境启用 HTTPS + HSTS |
| 生产模式 | synchronize: false, migrationsRun: true |

---

## 5.5 产品架构红线（必须遵守）

**全平台只有两个入口：主 App（Front-Flutter）/ Web 端宿主（Web-Admin-Vue，工作台 + 管理台同一壳）；移动端第二形态在独立仓 `KeelBase-App-X`（uni-app x）。**

1. **所有后台管理功能一律并入管理端**，包括但不限于：用户与权限管理、事件/内容管理、监控审计、会话管理、知识库维护、通知广播、系统信息。**禁止**在主 App 或小程序中实现任何面向管理员的 CRUD/权限/审计功能。
2. **管理页面不出现用户填写的个人数据 / 隐私数据**；必须出现时用掩码遮盖：
   - `/users` 等管理端接口在服务端完成脱敏（`sanitizeForAdmin`）：email/phone 掩码，bio/生日/名姓/头像等字段不返回。
   - 审计日志 `requestBody` 中的敏感字段（password/token 等）自动打码（`redactSensitive`）。
   - 主 App 本人路径（`/auth/me`）可返回本人明文，仅管理端接口脱敏。
3. **管理端必须支持双语（中文/英文）**：所有文案走 `src/i18n/`（zh/en + 跟随系统语言 + 顶部切换器），禁止硬编码中文。
4. **审计必须显示用户名 + 功能实际名称**：操作审计/AI 审计列表左联用户表带出 `username`；功能名由 `feature-map.ts` 生成语义 key，前端按语言渲染。

---

## 6. 环境配置

### 6.1 环境变量

```bash
# 核心变量（必填）
JWT_SECRET=           # 最少 32 字符
JWT_REFRESH_SECRET=   # 最少 32 字符
JWT_EXPIRES_IN=15m    # access token 有效期
JWT_REFRESH_EXPIRES_IN=7d  # refresh token 有效期
DELEGATION_SECRET=    # AI Bridge 委托 token 密钥（Java 系统共享验签，缺省回退 JWT_SECRET，生产应独立配置）

# 环境切换
NODE_ENV=development  # development | staging | production | test
PORT=3000
CORS_ORIGINS=*        # 生产环境改为 https://yourdomain.com

# 数据库
DB_TYPE=sqlite        # sqlite (dev) | postgres (prod)；两库不互迁——换库等于从空库起步，旧数据不带走（operations.md §3.2）
DB_HOST=localhost     # postgres 时
DB_PORT=5432
DB_NAME=front
DB_USER=postgres
DB_PASSWORD=postgres
DB_PATH=./data/front.sqlite   # sqlite 时
DB_POOL_MAX=20        # 连接池
DB_POOL_MIN=5
DB_POOL_IDLE_TIMEOUT=30000
DB_POOL_CONNECTION_TIMEOUT=2000

# 限流
THROTTLE_LIMIT=60     # 全局限流（次/分钟，压测/大促可放宽）
THROTTLE_TTL=60000    # 限流窗口（毫秒）

# 安全
LOCKOUT_THRESHOLD=10  # 登录锁定的失败次数阈值
LOCKOUT_DURATION=15   # 锁定时间（分钟）
ENCRYPTION_KEY=       # 敏感数据加密密钥，32 字节 hex（openssl rand -hex 32）
ENCRYPTION_HMAC_KEY=  # providerHash 派生密钥，32 字节 hex（缺省回退用 ENCRYPTION_KEY）
AUDIT_HMAC_KEY=       # 审计哈希链独立密钥，32 字节 hex（缺省回退用 ENCRYPTION_KEY 派生）
AUDIT_HMAC_KEY_PREVIOUS=  # 轮换时的旧密钥（可选）：留旧值于此，verify 才验得了旧记录
AUDIT_REVIEW_OWNER=   # AW-12 记录复核责任人（用户名）：配置后只有该账号能签复核回执；留空 ⇒ 覆盖声明报 record-review-unassigned
AUDIT_REVIEW_CADENCE_DAYS=  # AW-12 复核频度（天）；与 AUDIT_REVIEW_OWNER 同时配置才算「已指派」
AUDIT_REVIEW_BINDINGS=  # F-70 按记录类/风险级绑定的复核指派（JSON 数组）：[{"action":"tool_call","riskLevel":"R4","owner":"carol"}...]；notApplicable 须带 owner+reason；写坏启动即拒

# 可观测性
LOG_LEVEL=info                 # fatal | error | warn | info | debug | trace
OTEL_ENABLED=false             # 是否启用 OpenTelemetry 链路追踪
OTEL_EXPORTER_OTLP_ENDPOINT=   # OTLP 收集器地址，默认 http://localhost:4318
LOKI_ENABLED=false             # 是否把 pino 日志直推 Loki
LOKI_URL=                      # Loki 地址，默认 http://localhost:3100

# OAuth 第三方登录
OAUTH_ENABLED_PROVIDERS=wechat,alipay  # 启用的认证商（逗号分隔；google,apple,wechat,alipay,oidc；qq 预留未实现）
OAUTH_REDIRECT_BASE=     # 原生 OAuth 回调前缀（native flow）
WECHAT_APP_ID=           # 微信开放平台 AppID
WECHAT_APP_SECRET=       # 微信开放平台 AppSecret
WECHAT_REMIND_TEMPLATE_ID=  # MINI-2 微信订阅消息：事件提醒模板 ID（空则不发送）
WECHAT_SHARE_TOKEN_KEY=  # H5 分享 token 密钥（64 hex；未配置 ⇒ 分享端点 404）
WECHAT_SUBSCRIBE_ENABLED=false  # 微信订阅消息发送开关（默认关 ⇒ 零发送）
ALIPAY_APP_ID=           # 支付宝开放平台 AppID
ALIPAY_PUBLIC_KEY=       # 支付宝公钥（验签）
ALIPAY_PRIVATE_KEY=      # 支付宝应用私钥（用于签名）
QQ_APP_ID=               # QQ 开放平台 AppID
QQ_APP_KEY=              # QQ 开放平台 AppKey
GOOGLE_CLIENT_ID=        # Google OAuth Web client ID（国际，如需加）
APPLE_CLIENT_ID=         # Apple Service ID（国际，如需加）

# 企业 SSO（P2-4 通用 OIDC）：三变量配齐后 /auth/oauth/providers 出现 oidc（enterprise 组）
OIDC_ENABLED=false
OIDC_ISSUER=             # OIDC Issuer（动态发现 .well-known）
OIDC_CLIENT_ID=          # OIDC confidential client ID
OIDC_CLIENT_SECRET=      # OIDC client secret

# 邮件服务（SMTP）
MAIL_ENABLED=false       # 是否启用邮件发送（nodemailer）
SMTP_HOST=               # SMTP 服务器地址
SMTP_PORT=465            # 465=SSL / 587=STARTTLS
SMTP_SECURE=true         # 是否使用 TLS
SMTP_USER=               # 发件账号
SMTP_PASS=               # 发件密码
SMTP_FROM=               # 发件人，如 "KeelBase <no-reply@example.com>"
APP_BASE_URL=http://localhost:8080  # 前端地址，拼密码重置链接用

# 对象存储
STORAGE_DRIVER=local     # local（本地磁盘）| s3（S3/MinIO/OSS 兼容）
S3_ENDPOINT=             # 本地 MinIO 时填 http://localhost:9000
S3_REGION=us-east-1
S3_BUCKET=
S3_ACCESS_KEY=
S3_SECRET_KEY=
S3_PUBLIC_URL=           # 可选，对象公网/CDN 前缀；留空用有时效的 presigned URL（bucket 私有，CR-21）
S3_SIGNED_URL_TTL=3600   # presigned GET URL 有效期（秒；S3 SigV4 上限 7 天）

# 推送通知
PUSH_DRIVER=none         # none（降级）| jpush（极光，国内；fcm/apns 预留）
JPUSH_APP_KEY=           # 极光应用标识
JPUSH_MASTER_SECRET=     # 极光服务端密钥（仅服务端保存）

# Redis 缓存
REDIS_URL=redis://localhost:6379   # Redis 地址
CACHE_ENABLED=true                 # 是否启用缓存层（false 降级直查库）
CACHE_TTL=300                      # 默认缓存 TTL（秒）

# 异步队列（BullMQ）——需要 Redis，故默认关闭；有 Redis 的部署置 true。
# ⚠ 关闭时各调用点各自降级，**并非都等价**：事件提醒**没有同步等价物**（直接跳过 = 提醒不触发，
#   启动时会告警，/health?detail=true 的 queue 维也如实反映）。生产要提醒就必须置 true + 有 Redis。
QUEUE_ENABLED=false                # 是否启用队列

# AI 模型配置（可选，不配置则 AI 功能降级不可用；详见 docs/ai-agent.spec.md §环境变量）
AI_PROVIDER=deepseek               # deepseek | qwen | openai | anthropic | gemini
AI_CHAT_MODEL=deepseek-v4-flash    # 默认对话模型
AI_MAX_TOKENS=4096
AI_TEMPERATURE=0.7
CONVERSATION_TTL=3600              # 对话缓存 TTL（秒）
DEEPSEEK_API_KEY=                  # 按 AI_PROVIDER 配置对应模型的 API Key 与 Base URL
DEEPSEEK_BASE_URL=https://api.deepseek.com
QWEN_API_KEY=
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.openai.com/v1
ANTHROPIC_API_KEY=                 # Anthropic Claude（官方 OpenAI 兼容层，tool calling 支持）
ANTHROPIC_BASE_URL=https://api.anthropic.com/v1
GEMINI_API_KEY=                    # Google Gemini（官方 OpenAI 兼容层 /v1beta/openai）
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai

# RAG 向量检索（AI-5，postgres + vector 扩展时可用）
VECTOR_SEARCH_ENABLED=true
EMBEDDING_BASE_URL=                # 本地 Ollama 时填 http://localhost:11434/v1
EMBEDDING_API_KEY=
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536

# 联网搜索（AI-14）
TAVILY_API_KEY=
TAVILY_BASE_URL=https://api.tavily.com/search

# 私有化 AI（POV-1）：本地 Ollama，数据不出域
OLLAMA_BASE_URL=                   # 本地 Ollama，如 http://localhost:11434
OLLAMA_MODEL=qwen2.5:7b
OLLAMA_EMBED_MODEL=bge-m3

# Headless API（AI-19，可选）
HEADLESS_API_KEY=                  # 第三方集成用 API Key（x-api-key 头校验；留空则 /headless 端点 401）

# 独立治理控制平面：治理台独立服务 + 业务系统接入
GOVERNANCE_DB_HOST=                # 治理台独立库连接（sqlite 用 GOVERNANCE_DB_PATH；postgres 用 HOST/PORT/USER/PASSWORD/NAME，默认库名 governance）
GOVERNANCE_DB_PATH=                # 治理台 sqlite 路径（默认 ./data/governance.sqlite，独立于业务库）
GOVERNANCE_DB_PORT=5432            # 治理台 postgres 端口
GOVERNANCE_DB_NAME=governance      # 治理台 postgres 库名
GOVERNANCE_DB_USER=                # 治理台 postgres 用户
GOVERNANCE_DB_PASSWORD=            # 治理台 postgres 密码
REVOKE_STALE_MINUTES=60            # `compensating` 超过多少分钟算「陈旧」（只用于标注，不改写结果）
CLAIM_RECONCILE_MAX_ATTEMPTS=4        # F-79：陈旧占位每小时最多自动对账几次（默认 4）
CLAIM_RECONCILE_BACKOFF_MINUTES=60,360,1440,4320  # F-79：每次之前等多久（+1h/+6h/+24h/+72h）；档位数是次数上限
CLAIM_RECONCILE_MAX_PER_PASS=25       # F-79：每趟（每小时）最多发出多少个询问，跨所有占位行合计
CLAIM_DECISION_BOUND_MINUTES=1440     # R-5：待裁队列的决策上限（默认一天）。超过即升级到人；新鲜度只允许再问，两只钟都不释放
GOVERNANCE_API_KEY=                # 治理台服务身份密钥（业务系统上报/拉策略/撤销/审批回调共享，x-api-key）
GOVERNANCE_URL=                    # 治理台地址（业务系统配置后 AI 审计/副作用双写上报；空则完全本地）
GOVERNANCE_TARGET_URL=             # 治理台回调业务系统地址（撤销/approve 执行回调；空则治理台本地 revoker）
GOVERNANCE_PORT=                   # 治理台独立服务端口（默认 3100）

# 治理 sidecar：AI 网关审计代理 + 工具门控（业务系统 LLM base URL → http://sidecar:3200/v1）
SIDECAR_UPSTREAM_URL=              # sidecar 转发真实 LLM 地址（默认 https://api.deepseek.com）
SIDECAR_UPSTREAM_KEY=              # 上游 LLM API Key（可选）
SIDECAR_PORT=                      # sidecar 端口（默认 3200）
SIDECAR_TOOLS=                     # S-2 工具门控清单（JSON 数组：[{"name":"send_email","riskLevel":"R3"}]；未配置工具默认 R1 自动）
SIDECAR_DEFAULT_TOOL_RISK=         # 未登记工具的默认风险级（默认 R1）
SIDECAR_CONFIRM_TTL_SECONDS=       # R3/R4 确认 hold 的 TTL（默认 300s）
SIDECAR_POLICY_REFRESH_SECONDS=    # 治理台策略拉取间隔（默认 60s）

# 特性开关（PL-8/EASY-3）：FEATURE_<KEY>_ENABLED；未配置由 APP_PRESET 判定
FEATURE_AI_ENABLED=
FEATURE_SEARCH_ENABLED=
FEATURE_PUSH_ENABLED=
FEATURE_SMS_ENABLED=
FEATURE_OAUTH_ENABLED=
FEATURE_UPLOAD_ENABLED=
FEATURE_NOTIFICATIONS_ENABLED=
FEATURE_TODOS_ENABLED=
# 各业务模块的开关（旗舰 + 生成模块）；同样未配置由 APP_PRESET 判定
FEATURE_CRM_ENABLED=
FEATURE_PM_ENABLED=
FEATURE_APPROVAL_ENABLED=
FEATURE_ORG_ENABLED=
FEATURE_POINTS_ENABLED=
FEATURE_BOOKS_ENABLED=
FEATURE_CONTRACTS_ENABLED=
FEATURE_NOTES_ENABLED=
FEATURE_POSTS_ENABLED=
FEATURE_SUPPLIERS_ENABLED=
FEATURE_TAGS_ENABLED=
APP_PRESET=full                    # full（默认全开）| small（关外部集成）| lite（最小可用）
UPLOAD_REQUIRE_SIGN=false          # =1 时强制校验上传签名 URL（渐进模式默认放行裸 URL）

# 反向代理信任（AU-1 §22.19 审计归因）：令 req.ip = 真实客户端 IP（操作审计 ip 列）
#   未设/空 → 默认只信「回环 + 链路本地 + 私有网段」（自带 nginx / 同机反代开箱得真实 IP；
#             公网直连者不在其中 → 伪造 XFF 不被采信）。0/false → 不信任（req.ip 取 socket 地址）；
#             CIDR/子网/具名 = 只信这些代理（最精确）；数字 = 跳数（不校验来源，绕过直连时可伪造）。
#             不得设 true（盲信任意 XFF）；设了会被拒绝并打印告警
TRUST_PROXY=

# 运维
BACKUP_KEEP=7                      # npm run backup 轮转保留份数
NOTIFICATION_RETENTION_DAYS=30     # 已读通知保留天数（定时清理）
TOOL_RESULT_BODY_RETENTION_DAYS=30 # 0-B：工具结果正文保留天数（0 = 关闭留存；过期只清正文留哈希）
TOOL_RESULT_BODY_MAX_BYTES=262144  # 0-B：单条正文上限（字节）；超出只留模型投影 + 哈希/大小
TOOL_RESULT_BODY_SCOPE=truncated   # 0-B：truncated（默认，仅被截断的调用）| all（全部调用）
ALERT_WEBHOOK_ENABLED=false        # 异常告警 Webhook（钉钉/飞书/Slack）
ALERT_WEBHOOK_URL=
ALERT_WEBHOOK_TYPE=dingtalk        # dingtalk | feishu | slack
ALERT_WEBHOOK_MIN_INTERVAL_SECONDS=60

# 短信服务
SMS_DRIVER=console                 # console（控制台打印）| aliyun | none
```

### 6.2 配置文件层次

```
.env                  # 默认（开发环境）
.env.staging          # NODE_ENV=staging
.env.production       # NODE_ENV=production
```

---

## 7. 部署

### 7.1 Docker 部署（生产）

```bash
# 1. 准备证书（二选一）
#    手动证书：
mkdir certs && cp your-cert.crt certs/server.crt && cp your-key.key certs/server.key
#    Let's Encrypt webroot 自动续期（推荐，nginx.https.conf 已暴露 /.well-known/acme-challenge/）：
mkdir -p certs webroot
certbot certonly --webroot -w ./webroot -d yourdomain.com --non-interactive --agree-tos
cp /etc/letsencrypt/live/yourdomain.com/fullchain.pem certs/server.crt
cp /etc/letsencrypt/live/yourdomain.com/privkey.pem certs/server.key
#   续期：cron 跑 `certbot renew` + deploy hook 复制新证书到 ./certs 并 reload nginx

# 2. 配置生产环境
cp Server-NestJS/.env.production.example Server-NestJS/.env.production
# 编辑 .env.production 填入真实值；CORS_ORIGINS 与 APP_BASE_URL 必须指向实际前端源

# 3. 启动（prod 覆盖会重建 server 且把 CORS_ORIGINS 置为占位符，需显式传真实源）
CORS_ORIGINS=https://yourdomain.com docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

### 7.2 数据库迁移

```bash
# 开发：自动同步（synchronize: true）
# 生产：生成迁移文件后手动执行
npm run migration:generate -- src/migrations/YourMigrationName
npm run migration:run
```

---

## 8. 命令速查

### 后端

| 命令 | 说明 |
|------|------|
| `npm run start:dev` | 开发启动（热重载） |
| `npm run start:governance` | 启动独立治理控制平面（连独立治理库，端口 GOVERNANCE_PORT 默认 3100） |
| `npm run start:sidecar` | 启动治理 sidecar（AI 网关审计代理，零代码接入，端口 SIDECAR_PORT 默认 3200） |
| `npm run build` | 编译 |
| `npm test` | 单元测试 |
| `npm run test:e2e` | 端到端测试（NODE_ENV=test，套件分 4 片跑——规避单进程长跑硬崩；某片崩则自动重试，重试前打印该片的退出码/信号/耗时/最后 20 行输出） |
| `npm run test:e2e:cov` | e2e 覆盖率（同样分 4 片跑，各片独立收集后合并成一份 lcov） |
| `npm run test:cov` | 测试覆盖率（门槛：statements≥86 / branches≥72 / functions≥81 / lines≥86，以 `Server-NestJS/jest.config.ts` 为准）+ `check-security-coverage.mjs` 安全模块分档门控（auth/casl/operation-audit/ai-tools/governance/headless statements≥85） |
| `npm run lint` | 代码检查 |
| `npm run migration:generate` | 生成迁移文件 |
| `npm run migration:run` | 执行迁移 |
| `npm run migration:revert` | 回滚最近迁移 |
| `npm run seed:demo` | 导入演示数据（旗舰 Seed） |
| `npm run create:admin` | 创建管理员账号 |
| `npm run healthcheck` | 健康检查 |
| `npm run backup` | 数据库备份（`data/backups/`，保留 BACKUP_KEEP=7 份） |
| `npm run restore -- <file>` | 数据库恢复（危险，先停应用） |

### 前端

| 命令 | 说明 |
|------|------|
| `flutter run` | 运行（连接设备/模拟器） |
| `flutter run -d chrome` | Web 运行 |
| `flutter test` | 测试（AuthProvider / EventsProvider / login_page，25 用例；CI 已纳入） |
| `flutter analyze` | 静态分析 |

### Docker

| 命令 | 说明 |
|------|------|
| `docker compose up --build` | 构建并启动（开发） |
| `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d` | 生产启动 |
| `docker compose -f docker-compose.observability.yml up -d` | 可观测性栈（Prometheus/Grafana/Jaeger/Loki，本地 server 在宿主机时用） |
| `docker compose up redis` | 单独起 Redis（本地 server 在宿主机时用，缓存层） |
| `docker compose --profile private-ai up -d ollama` | 单独起本地模型 Ollama（P1-3 私有化 AI：server 已配 `OLLAMA_BASE_URL=http://ollama:11434`，`AI_PROVIDER=ollama` 全走本地数据不出域） |
| `docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d --build` | 完整编排 + 监控（server 也在容器，需改 prometheus.yml targets 为 `server:3000`） |

**可观测性栈访问**（详见 `docker-compose.observability.yml` 注释）：
- Grafana `http://localhost:3001`（匿名，含 Prometheus + Loki 数据源；Alerting 页查看告警规则）
- Prometheus `http://localhost:9090`（`/rules` 查看告警规则）
- Jaeger `http://localhost:16686`
- Loki `http://localhost:3100`（需 `LOKI_ENABLED=true LOKI_URL=http://localhost:3100` 时 server 才推日志）

**告警规则**：`infra/observability/prometheus/rules/server-alerts.yml`（ServerDown / 高错误率 / 高延迟 / 高并发）

### 8.1 CI 流水线（GitHub Actions）

**CI 运行在 GitHub Actions**（仓库镜像到 GitHub，push 到 `main` 分支自动触发）。配置：`.github/workflows/ci.yml`（后端 lint + 单元/E2E 测试 + 构建 + 管理台构建 + Flutter analyze/test）。

**推送触发**：
1. 本地提交后执行 `git push github main`
2. 结果在 GitHub Actions 控制台查看

> 曾尝试 Gitee Go，因其免费版 node 版本过老、网页端配置受限已放弃。`.workflow/` 目录已删除。

---

## 9. API 端点汇总

| Method | Path | Auth | 所有权校验 | 说明 |
|--------|------|------|-----------|------|
| POST | /api/v1/auth/register | No | — | 注册（限流 3/m，可带 inviteCode 邀请码 G-2） |
| POST | /api/v1/auth/login | No | — | 登录（限流 20/m） |
| POST | /api/v1/auth/refresh | No | — | 刷新 token |
| GET | /api/v1/auth/me | Yes | 当前用户 | 当前用户信息 |
| GET | /api/v1/auth/me/permissions | Yes | 本人 | Explainable Authz：能力清单 + 依据（role + resources scope=all/own，W5⑦） |
| POST | /api/v1/auth/permissions/explain | Yes | 本人 | Explainable Authz：对 action×resource 返回决策 + 依据（管理台 Security Review，W5⑦） |
| POST | /api/v1/auth/permissions/explain/target | Yes (ADMIN) | — | Explainable Authz（管理台，B1）：管理员为目标用户返回决策 + 依据（排查「为何某用户被拒」） |
| POST | /api/v1/auth/oauth | No | — | OAuth 第三方登录（Google/Apple/WeChat/Alipay/OIDC 企业 SSO），新用户自动注册（限流 10/m）；WeChat 加 `providerType: 'miniapp'` 走小程序 code2Session（MINI-3）；OIDC 走 authorization-code flow（动态发现 + JWKS 验签） |
| POST | /api/v1/auth/forgot-password | No | — | 忘记密码：发送重置邮件（防枚举统一响应，限流 5/m） |
| POST | /api/v1/auth/reset-password | No | — | 重置密码（邮件链接 token，限流 5/m） |
| POST | /api/v1/auth/verify-email | No | — | 邮箱验证（提交 6 位验证码，限流 5/m） |
| POST | /api/v1/auth/resend-verification | No | — | 重发邮箱验证码（防枚举统一响应，限流 5/m） |
| POST | /api/v1/auth/send-sms-code | No | — | 发送短信验证码（防枚举统一响应，限流 20/m） |
| POST | /api/v1/auth/bind-phone | Yes | 本人 | 绑定/更新手机号（校验验证码，占用 409） |
| POST | /api/v1/auth/login-phone | No | — | 手机号 + 验证码登录（限流 10/m） |
| POST | /api/v1/auth/deactivate | Yes | 本人 | 注销本人账号（密码确认 + 级联清理） |
| GET | /api/v1/auth/export-data | Yes | 本人 | 导出本人全量数据（数据可携带权） |
| GET | /api/v1/auth/invite | Yes | 本人 | 我的邀请信息：邀请码 + 已邀请用户列表（G-2） |
| GET | /api/v1/auth/oauth/providers | No | — | 获取已启用的 OAuth 提供商列表及元数据 |
| GET | /api/v1/auth/oauth/oidc/url | No | — | 构建 OIDC 授权 URL（企业 SSO 前端跳转 IdP：?redirectUri= 必填，动态发现 authorization_endpoint + 随机 state） |
| POST | /api/v1/auth/delegation-token | Yes | 本人 | 签发短期委托 JWT（AI Bridge §5：Java 系统共享密钥验签映射本地用户；audience 限定目标系统，默认 300s） |
| POST | /api/v1/auth/mfa/setup | Yes | 本人 | 启用 MFA：生成 TOTP 密钥（RFC 6238）与 otpauth URL |
| POST | /api/v1/auth/mfa/verify | Yes | 本人 | 提交 TOTP 验证码启用 MFA |
| POST | /api/v1/auth/mfa/disable | Yes | 本人 | 禁用 MFA |
| POST | /api/v1/auth/change-password | Yes | 本人 | 修改密码（校验当前密码，清除 mustChangePassword 标志） |
| POST | /api/v1/auth/logout | Yes | 当前用户 | 登出当前设备 |
| GET | /api/v1/auth/sessions | Yes | 本人 | 登录设备会话列表（含 isCurrent） |
| DELETE | /api/v1/auth/sessions/:id | Yes | 本人 | 远程登出指定会话 |
| GET | /api/v1/health | No | — | 健康检查（?detail=true 返回 db/redis/queue/storage 状态，60/min 限流） |
| GET | /api/v1/metrics | No | — | Prometheus 指标（跳过限流）|
| GET | /api/v1/app/version | No | — | 应用版本元数据（PL-5，optional/forced 决策） |
| GET | /api/v1/app/capabilities | No | — | 能力清单（businessModules 含模块描述，AI 可消费） |
| GET | /api/v1/app/provenance | No | — | 运行时来源指纹（公开，onboarding）：来源身份（.keelbase/manifest.json）+ 能力清单 + AI 工具指纹（读写分类/风险级分布，不含工具参数权限详情）——与 `keelbase inspect`/`doctor`（Build 侧 CLI）互补，回答「这是什么系统」 |
| GET | /api/v1/app/readiness | No | — | 首次运行就绪清单（NC-3 DX-1，公开 onboarding）：Runtime/DB/AI/Governance/Demo 五维 `{ready,detail,nextStep}`，每维必带可执行下一步；与 `/health?detail=true`（运维探活）分工——本端点给人看的引导 |
| GET | /api/v1/users | Yes (ADMIN) | — | 用户列表（分页） |
| POST | /api/v1/users | Yes (ADMIN) | — | 创建用户 |
| PATCH | /api/v1/users/:id/role | Yes (ADMIN) | — | 修改用户角色 |
| POST | /api/v1/users/:id/must-change-password | Yes (ADMIN) | — | 强制用户下次登录修改密码（WEB-FRONT-4） |
| GET | /api/v1/users/:id | Yes | 本人或管理员 | 用户详情 |
| PUT | /api/v1/users/:id | Yes | 本人或管理员 | 更新用户 |
| DELETE | /api/v1/users/:id | Yes | 本人或管理员 | 删除用户（不能删自己/最后一个 admin） |
| POST | /api/v1/events | Yes | 创建者 | 创建事件 |
| POST | /api/v1/todos | Yes | 创建者 | 创建待办（未验证邮箱 403；组织成员自动带 orgId，同组可见）。可选 `Idempotency-Key` 头（R-11）：同键重试不再创建、回放首次响应并带 `Idempotency-Replayed: true`；同键不同请求 / 仍在途 / 已失败 ⇒ 409 |
| GET | /api/v1/write-acceptances/:key | Yes | 本人或管理员 | R-11 受理记录读面（结构化字段：`state` + 每事件的 endpoint / actorUserId / requestHash / resultType / resultId / at；别人花掉的键 404） |
| GET | /api/v1/target/write-acceptances/:key | 委托 token（audience `keelbase-self`） | — | R-11 目标侧状态路由：探针的 `statusPath` 指向它；`@Raw()` 返回 `{status, basis:"receipt"}`（executed / not_executed；pending / failed 如实作答，不读成判决） |
| POST | /api/v1/target/todos | 委托 token（audience `keelbase-self`） | 本人（由委托主体决定） | R-11 自目标写通道：B 路径代理工具用它建待办（与 `POST /todos` 同一服务实现）；接受 `Idempotency-Key`，同键重试回放；公开路由仍只认会话身份 |
| GET | /api/v1/todos | Yes | 本人或同组 | 待办列表（本人 + 同组成员，ORG-3 v2） |
| PATCH | /api/v1/todos/:id | Yes | 本人或同组或管理员 | 更新待办 |
| PATCH | /api/v1/todos/:id/complete | Yes | 本人或同组或管理员 | 切换待办完成状态 |
| DELETE | /api/v1/todos/:id | Yes | 本人或同组或管理员 | 删除待办 |
| POST | /api/v1/share-tokens | Yes | 分享者可读 | 签发 H5 分享 token（AES-256-GCM，7 天 TTL；未配置 `WECHAT_SHARE_TOKEN_KEY` ⇒ 两个端点均 404） |
| GET | /api/v1/share-tokens/:token | Yes | 访问者按 CASL/行级范围 | 解析分享 token 并返回可打开对象；过期/篡改/越权/不存在统一中性 404 |
| GET | /api/v1/events | Yes | 本人或同组织 | 范围查询事件 |
| GET | /api/v1/events/search | Yes | 本人或同组织 | 事件搜索（title/description LIKE，按数据范围行级限定） |
| GET | /api/v1/events/admin/all | Yes (ADMIN) | — | 全量事件列表（分页） |
| DELETE | /api/v1/events/admin/:id | Yes (ADMIN) | — | 删除任意事件 |
| GET | /api/v1/events/:id | Yes | 本人或同组织或管理员 | 事件详情 |
| PUT | /api/v1/events/:id | Yes | 本人或同组织或管理员 | 更新事件 |
| DELETE | /api/v1/events/:id | Yes | 本人或同组织或管理员 | 删除事件 |
| GET | /api/v1/audit/logs | Yes | 管理员或审计读者 | AI 审计日志（可按 userId / agentId / orgId / 业务对象（objectType+objectId，两者须成对）/ 闭合区间（since+until）过滤，ORG-5 组织维度；审计读者按组织收窄） |
| GET | /api/v1/audit/logs/:id/tool-result | Yes | 管理员或审计读者 | 0-B 工具结果留存正文（链外、脱敏）：`bodyState` = stored / capped / expired；过期正文 200 但文本为空、哈希与大小仍在；非工具行 / 未留存 / 范围外 404 |
| GET | /api/v1/audit/verify | Yes (ADMIN) | — | AI 审计哈希链完整性校验（HS-11）：`checked` 只数已入链的行，`tableRows` 是表内行数（差额即从未参与校验的行） |
| GET | /api/v1/audit/stats | Yes (ADMIN) | — | 全局 AI 用量统计 |
| GET | /api/v1/audit/coverage | Yes | 管理员或审计读者 | 审计覆盖声明：口径 + 已知缺口（AW-3，默认最近 30 天；结论由服务按事实算出） |
| GET | /api/v1/audit/answers | Yes | 管理员或审计读者 | U1 六问导出：对象 + 区间 → 六列产品词（`{headers, rows, match}`；「0 内部名」由服务端词表保证；无匹配给一句白话；对象索引不可用的进程答 503）。R-10: a release row's Result cell states the newest reading's kind, so a carried-away CSV keeps the current-state / receipt distinction without parsing prose (read as data from the off-chain `releaseLookups` column). R-10：释放行的结果列写出最新读数的种类，带走的一份 CSV 无需解析散文即可区分当前状态 / 收据（读自链外 `releaseLookups` 列的数据）。R-16: an optional, additive projection — `?includeRoles=1` appends the Approver and Executor columns; the default six-column response is byte-identical and its header list stays pinned by a test. R-16：可选加性投影——`?includeRoles=1` 追加 Approver / Executor 两列；默认六列的响应逐字节不变，表头清单仍由测试钉死。 |
| GET | /api/v1/audit/object-types | Yes | 管理员或审计读者 | U1 业务对象类型清单（对象检索选择器，与导出词表同源） |
| GET | /api/v1/audit/reviews | Yes | 管理员或审计读者 | AW-12/F-70 记录复核状态：全局/逐类复核配置 + 回执清单 + 已复核/未复核链位 + 豁免类清单（`notApplicableClasses`，带 owner/reason；不计入已复核/未复核） |
| POST | /api/v1/audit/reviews | Yes | 管理员或审计读者 | AW-12 签复核回执：写入审计链（`action=audit_review`，`detail` 带 fromId/throughId/cadenceDays）；配置 `AUDIT_REVIEW_OWNER` 或逐类绑定时按**行**校验（区间含他人负责的行 ⇒ 403）；区间不得超过链尾 |
| GET | /api/v1/audit/cost | Yes (ADMIN) | — | AI 成本看板：按用户×模型×意图聚合 tokens（AI-21） |
| GET | /api/v1/audit/action-report | Yes (ADMIN) | — | AI Action Report 合规证据包（§10 P1）：执行/批准/拒绝/阻断/被治理拒绝 + 副作用计数 + 按日趋势 byDay + 审计哈希链 verify（含表内行数），可按 userId/since/limit。R-10b: `readingKinds` carries explicit aggregate buckets by reading kind (receipt / current_state / not_recorded); a reading whose kind was not recorded is listed separately, and a release with no reading enters none of them. The report still lists no individual reading — the kinds travel per decision in the evidence packages. R-10b：`readingKinds` 按读数种类给出显式聚合桶（receipt / current_state / not_recorded）；种类未记录的读数单独成桶，没有读数的释放不进任何桶。报表仍不列单次读数 —— 逐次决定的种类随证据包带走。 |
| GET | /api/v1/audit/action-report/export | Yes (ADMIN) | — | D4 审计证据包导出：ActionReport + 合规段 + 全量链行 + 签名（`keelbase-audit-evidence/10`，可提交审计机构、离线机器验证）。R-10b: each release decision in `chain` carries its reading kind in the **signed** `releaseReadings` section. R-16: each chain row's recorded roles (`triggerUserId` / `approverUserId` / `executorKind`) travel in the **signed** `rowRoles` section, `null` where nothing was recorded. R-23: a **signed** `coverage` statement declares what the package's chain half cannot show; its window is the whole chain (earliest chained row → `exportedAt`), not the report's narrowed window. R-10b：`chain` 中每次释放决定在**入签**的 `releaseReadings` 段带出读数种类。R-16：每条链行记录的角色（`triggerUserId` / `approverUserId` / `executorKind`）随**入签**的 `rowRoles` 段带走，未记录为 `null`。R-23：一份**入签**的 `coverage` 声明说出包的链那一半看不了什么；窗口是整条链（最早链行 → `exportedAt`），不是报表收窄后的窗口。 |
| POST | /api/v1/audit/feedback | Yes | 本人 | 对话反馈：对某次对话点赞/点踩 + 原因（AI-18） |
| POST | /api/v1/feedback | Yes | 本人 | 应用内反馈：建议/问题/好评 → 通知管理员（G-1） |
| GET | /api/v1/audit/operations/logs | Yes (ADMIN) | — | 操作审计日志（写操作，可按 userId 过滤） |
| GET | /api/v1/audit/operations/verify | Yes (ADMIN) | — | 操作审计哈希链完整性校验（HS-11） |
| GET | /api/v1/audit/operations/stats | Yes (ADMIN) | — | 操作审计统计（按 action 分组） |
| GET | /api/v1/notifications | Yes | 本人 | 通知列表（分页） |
| GET | /api/v1/notifications/unread-count | Yes | 本人 | 未读通知数量 |
| PATCH | /api/v1/notifications/:id/read | Yes | 本人 | 标记单条通知已读 |
| PATCH | /api/v1/notifications/read-all | Yes | 本人 | 全部标记已读 |
| DELETE | /api/v1/notifications/:id | Yes | 本人 | 删除通知 |
| POST | /api/v1/notifications/stream | Yes | 本人 | 通知实时推送（SSE 长连接） |
| WS | /ws?token=&lt;jwt&gt; | 握手 JWT | 本人 | WebSocket 双向通道（RG-6）：握手失败 4401；通知推送（`notification` 事件）+ AI 流式（`ai:chat`/`ai:abort` → `ai:*` 事件）+ 通用双向 `message`；心跳 ping/pong；与 SSE 并存。协议详见 docs/ws-realtime.spec.md |
| POST | /api/v1/ai/chat | Yes | 当前用户 | AI 对话（非流式） |
| POST | /api/v1/ai/chat/stream | Yes | 当前用户 | AI 对话（SSE 流式；含 tool_start/tool_end 过程事件 + confirmation_request/confirmation_decision） |
| GET | /api/v1/ai/tools | Yes (ADMIN) | — | AI 工具清单与权限元数据（HS-2，管理台审计/治理） |
| POST | /api/v1/ai/confirmations/:token | Yes | 本人 | 确认 AI 写操作（create_event/create_todo，approve/reject，未知 token 404） |
| GET | /api/v1/ai/my/confirmations | Yes | 本人 | 本人确认记录（GA 待我确认中心；可按 status 过滤，pending 带离线窗口 `expiresAt` —— REV-7 起该值读自**建行时记录**的窗口，不再按当前配置重算；引入该列之前的行不返回该字段） |
| POST | /api/v1/ai/my/confirmations/:token/decide | Yes | 本人 | 离线裁决本人确认（GA，对话之外；条件更新幂等，不可离线裁决者 404） |
| DELETE | /api/v1/ai/memory | Yes | 本人 | 清除用户长期记忆（隐私） |
| POST | /api/v1/ai/insights | Yes | 当前用户 | 数据洞察报告（结构化统计） |
| GET | /api/v1/ai/conversations | Yes | 本人 | 对话历史列表 |
| GET | /api/v1/ai/conversations/:id | Yes | 本人 | 单个对话完整消息 |
| PATCH | /api/v1/ai/conversations/:id | Yes | 本人或管理员 | 重命名会话（工作账本；空串 = 清除标题，前端回退首条消息预览） |
| GET | /api/v1/ai/conversations/:id/meta | Yes | 本人或管理员 | 会话结构（消息数/时间跨度/归属/模型）；**刻意不返回任何消息文本**（AU-4 引用优先） |
| GET | /api/v1/ai/conversations/:id/trace | Yes | 本人 | 对话执行轨迹（P0-14：工具调用/确认决策/副作用/结果） |
| DELETE | /api/v1/ai/conversations/:id | Yes | 本人 | 删除指定对话 |
| DELETE | /api/v1/ai/conversations | Yes | 本人 | 清空所有对话 |
| POST | /api/v1/ai/knowledge | Yes (ADMIN) | — | 创建知识条目 |
| POST | /api/v1/ai/knowledge/upload | Yes (ADMIN) | — | 上传文档入库（PDF/DOCX，multipart，异步向量化） |
| GET | /api/v1/ai/knowledge | Yes (ADMIN) | — | 知识条目列表/搜索（?q=关键词） |
| GET | /api/v1/ai/knowledge/:id | Yes (ADMIN) | — | 知识条目详情 |
| GET | /api/v1/ai/knowledge/:id/chunks | Yes (ADMIN) | — | 文档切块预览（AI-16） |
| POST | /api/v1/ai/knowledge/debug | Yes (ADMIN) | — | 检索命中调试：结果 + 分数（AI-16） |
| GET | /api/v1/ai/knowledge/stats | Yes (ADMIN) | — | 知识库统计：条目/切块/存储量（AI-16） |
| PATCH | /api/v1/ai/knowledge/:id | Yes (ADMIN) | — | 更新知识条目 |
| DELETE | /api/v1/ai/knowledge/:id | Yes (ADMIN) | — | 删除知识条目 |
| POST | /api/v1/ai/eval/seed | Yes (ADMIN) | — | 补齐内置安全评测用例（越权/PII/注入/写拒绝，幂等，HS-1） |
| GET | /api/v1/ai/eval/cases | Yes (ADMIN) | — | 评测集用例列表（AI-20） |
| POST | /api/v1/ai/eval/cases | Yes (ADMIN) | — | 新增评测用例（AI-20） |
| DELETE | /api/v1/ai/eval/cases/:id | Yes (ADMIN) | — | 删除评测用例（AI-20） |
| POST | /api/v1/ai/eval/run | Yes (ADMIN) | — | 跑评测批（AI-20，逐用例调 LLM） |
| GET | /api/v1/ai/eval/report | Yes (ADMIN) | — | 最近评测报告（AI-20） |
| POST | /api/v1/headless/chat | API Key | — | 无头对话（AI-19/HS-4）：x-api-key 认证（HEADLESS_API_KEY 或管理台创建 key），以 key 归属用户身份执行，复用 Agent 工具/记忆/审计，返回 reply+conversationId |
| POST | /api/v1/mcp | JWT | — | MCP 出口（HS-10）：现有 AI 工具暴露为 MCP server（JSON-RPC：initialize/ping/tools/list/tools/call），工具以调用者身份过同一治理层（权限+确认+审计），写工具返回需确认不自动执行 |
| GET | /api/v1/admin/mcp/servers | Yes (ADMIN) | — | 已注册外部 MCP server 列表（HS-10 入口 gateway） |
| POST | /api/v1/admin/mcp/servers | Yes (ADMIN) | — | 注册外部 MCP server（写入 Settings key mcp_servers） |
| DELETE | /api/v1/admin/mcp/servers/:name | Yes (ADMIN) | — | 移除外部 MCP server |
| GET | /api/v1/admin/mcp/tools | Yes (ADMIN) | — | 发现外部 MCP 工具（缓存 30s；?force=true 刷新；元数据带 riskLevel/riskStrategy 风险声明，A2） |
| POST | /api/v1/admin/mcp/call | Yes (ADMIN) | — | 调用外部 MCP 工具（强制过治理层：HS-9 权限/确认 + 审计） |
| GET | /api/v1/ai/tool-effects | Yes (ADMIN) | — | AI 写操作副作用记录（HS-3，可按 userId 过滤，含目标当前状态）；每行回 `revokePending / revokeAgeMinutes / revokeStale`（REV-2：`compensating` 的年龄）、`revokeAcknowledgedAt / revokeWindow`（REV-2 细化：`unacknowledged`=可能未到达 / `awaiting_target`=已到达无回音）、`disputed / dispute`（REV-1：声明与持有不一致的标记 + 证据）、`identityIncomplete / identityIncompleteReason`（REV-6/REV-13：身份缺变更 + **成因**）、`ownerUserId / revokeNeedsClaim / revokeClaimedBy / revokeClaimedAt`（REV-11：**这是谁的活** + 是否需认领 + 谁认领了）、`agentId`（REV-7：**谁在替该用户执行**，读自本行，不必 join 审计行）；`?stale=true` 只看陈旧未了结，并附带 **`staleClaims`**（卡住的占位行：崩溃残留 / 外部写失败，同一阈值；投影只给「谁的、哪一次、多久了、几次」，不下判决）。**R-12**：响应另带 `eventProvenance` —— 每条副作用的三事件（`accepted` / `applied` / `reversed`）连同来源与证据行 id，按 `effectId` 连回对应 `item`；它读时现推、不进冻结的 `item`（`side-effect-revoke` v7 `additionalProperties:false`），故「受理过后来被撤销」与「受理过仍然有效」在 `reversed` 上不同，而契约面一字节未动。**R-12**: the response also carries `eventProvenance` — each effect's three events (`accepted` / `applied` / `reversed`) with their source and evidence row id, joined back to the `item` by `effectId`; it is derived at read time and stays out of the frozen `item` (`side-effect-revoke` v7 `additionalProperties:false`), so "accepted, then reversed" and "accepted, still in force" differ on `reversed` while the contract surface is byte-for-byte unchanged. |
| GET | /api/v1/ai/tool-effects/claims | Yes（管理员 / 审计读者） | — | AW-16 **在途调用**只读查询：按 `userId` / `toolName` / `since`·`until`（两端闭合）/ `stale=true`（只看滞留）/ `decisionState`（默认在途=open+awaiting_decision；`closed_unknown`=已释放；`all` 含已关闭）列仍是 `claimed` 的占位行，字段含 `toolName` 与 `argsHash`，**不回显参数明文**；每行带 `ageMinutes` / `stale`（与副作用列表同一陈旧阈值，只是年龄读数，不下判决）+ `attempts` / `agentId` / `conversationId` / `runId` / `authorizationRef` + AW-15 的 `decidedRole` / `policyRevision`（缺列报 `unknown`，不回填）+ `decisionState`（open / awaiting_decision / closed_unknown）+ **F-79 的自动重问读数** `lookupCount`（已问几次，数查询证据行，人工对账也计入）/ `autoReconcileStopped`（已问满、不再自动问）/ `autoReconcileDueAt`（下一趟自动问的时点；不在待裁队列、目标问不了、预算用尽时为 `null`，不造时刻）；**R-5 两只时钟**：每行另带 `readingStale` / `readingStaleSince`（最新读数越过重问点 ⇒ 只升级为「重问」，不释放）、`decisionPendingSince`（决策从在途窗口关闭起待裁，稳定键：重问不移它）/ `decisionAgeMinutes` / `decisionOverdue` 与 `escalation`（`reask` \| `person` \| `null`，**没有 release 取值** —— 未知时钟永不释放）；主序是决策年龄（查询以 `claimedAt` 拼写），新鲜度不参与排序；响应再带 `decisionBoundMinutes`（`CLAIM_DECISION_BOUND_MINUTES`，默认 1440）。**R-5 two clocks**: each row also carries `readingStale` / `readingStaleSince` (the latest reading is past its re-ask point — escalates only to a re-ask, never a release), `decisionPendingSince` (pending since the in-flight window closed; the stable key a re-ask never moves) / `decisionAgeMinutes` / `decisionOverdue`, and `escalation` (`reask` \| `person` \| `null`, with **no release value** — an unknown clock never releases); the primary order is decision age (spelled `claimedAt` in the query) and freshness never orders; the response also carries `decisionBoundMinutes` (`CLAIM_DECISION_BOUND_MINUTES`, default 1440). **R-13**: each row also carries `qualification` — the newest recorded continuation of this attempt (`latest`: kind `reask-unknown` \| `weak-reading`, lookup id, who asked, attempt number, conclusion, basis), whether it still stands (`fresh` / `freshUntil`, the interval it bought under the same reconcile plan), and, once the decision bound was crossed, the qualification that stood at that instant (`escalation.restedOn`; `null` when none did, `fresh: false` when it had lapsed) — so "still open" is read from the latest qualification, not from the row not having changed. **R-13**：每行另带 `qualification` —— 本次尝试最近一次记录在案的继续（`latest`：种类 `reask-unknown` \| `weak-reading`、读数行 id、谁问的、第几次、结论与种类）、它是否仍成立（`fresh` / `freshUntil`，读自同一份对账计划的间隔），以及越过决策上限时那一刻撑着它的资格（`escalation.restedOn`；没有则 `null`，已过期则 `fresh: false`）—— 行的「仍在持有」读自最新资格，而不是「行还没变」。 响应带 `total` / `thresholdMinutes` / `autoReconcileMaxAttempts` / `scope`（`all`\|`org`\|`own`，审计读者按账号组织收紧）。判 `read AuditLog`：审计读者 200、普通用户 403；落定/释放后即从列表消失 |
| POST | /api/v1/ai/tool-effects/claims/:id/release | Yes (ADMIN) | — | AW-16 F-63 **释放滞留占位**：body `{note（≥8 字，必填）, evidenceRef?}`，只接受已过阈值的 `claimed` 行；占位转为 `closed_unknown`、**`status` 仍是 `claimed`**（结论保持未知，不写成 `released`）、键仍被占住 ⇒ **释放不等于允许静默重试**（同一次调用被 `claimWrite` 拒）；动作写一条带链 AI 审计行（`action=claim_release`，含说明与引用，**不带 outcome**；**F-85b**：该行 `detail` 写「问过几次」——问过 N 次写 `lookups: N asked (see releaseLookups)`；次数为零按可问性分写：可问但没问 `lookups: none (never queried)`，工具无可用状态查询则 `lookups: none (not askable — this tool has no usable status query)`（**R-6**）；**R-6b**：目标驱动的释放若读数行缺失（count=0），`detail` 改说 `lookup record missing — the target was asked, the lookup row was not recorded`，不再与同一行的 `origin: target answered …` 矛盾；目标驱动行若读数行缺失，其 `release_lookups` 另带 `recorded: false`，使「从未问」「问过且记录了」「问过但记录缺失」三态可区分（人工路径零读数仍是 `never queried`）。**R-6b**: a target-driven release whose lookup row is missing (count = 0) says `lookup record missing — the target was asked, the lookup row was not recorded` instead of "never queried", and its `release_lookups` carries `recorded: false` so the three states stay distinguishable; the manual path keeps "never queried". **R-6b residual**: `recorded: false` speaks about **this** ask alone — it is written even when older readings are already on record (count > 0), where the count keeps reporting them and `detail` carries the same count plus `; this ask was not recorded`, so the copied items read as earlier asks rather than as evidence of this one. **R-6b 残留**：`recorded: false` 只说**这一次**询问 —— 表里已有旧读数（count>0）时同样写；此时次数照实报旧读数，`detail` 的次数不变并多带 `; this ask was not recorded`，拷贝条目便读作更早的问次，而不是这一次的证据。 读数本身进**链外列** `release_lookups`（JSON `{count, askable, items:[{id, at, conclusion, reason, basis, lookedUpBy}]}`，`askable` 取 true/false/null，使「问过 N 次 / 可问但没问 / 问不了」三态可计数；最近 3 次、新在前），不解析 `detail` 即可答「两次都说了什么」（**已在 `/audit/logs` 的线上行透出**：`ai-audit-log-row` 随之升到 **v8**，见契约仓）；**不设「问过几次才能释放」门槛**）；拒绝按 `not_stale`/`not_claimable`/`not_found`/`already_closed`/`stale_view` 分报。**R-4**：body 增必填 `view`（`{decisionState, lastLookupId}` —— 复核屏幕打开时冻结的读数，取自 `GET /ai/tool-effects/claims` 的 `decisionState` 与 `lastLookup.id`；缺席 400）；账本此后已变动（清扫移行 / 新读数 / 他人释放）⇒ 以 `stale_view` 拒绝，且**拒绝本身写成一条 `claim_release` 行**（同链同动作、不带 outcome，`detail` 开头 `release refused (stale_view)` 并写明屏幕说的 vs 账本说的；**不带** `release_lookups` —— 那不是一次释放）。**R-3 follow-up (F-123–F-127)**: each `release_lookups.items[]` entry carries the reading row's `id` (= `ai_target_status_lookups.id`, so a decision row resolves back to the readings it names); the `count` and the newest three come from **one query** (`COUNT(*) OVER ()`, a single SQL statement — one snapshot); the newest entry's id is the **watermark** (a larger id was written after the decision); the copy stays consistent with its source because the lookup table **only ever gains rows** (if pruning is ever added, referenced rows must be retained or the id dangles). **R-3 后续（F-123–F-127）**：`release_lookups.items[]` 每项带读数行 `id`（= `ai_target_status_lookups.id`，决定行由此解析回它引用的读数），`count` 与最近三条出自**一次查询**（`COUNT(*) OVER ()`，单条 SQL ⇒ 同一快照），最新一条的 id 即**水位**（更大的 id = 决定之后写入）；拷贝与源行的一致性靠读数表**仅追加**成立（若日后加保留期，被引用的行须保留，否则 id 悬空）。到期策略（F-64）：每小时把 `open` + 超过 `REVOKE_STALE_MINUTES` 的行移到 `awaiting_decision`（待裁队列），不改状态、不写结论。口径与理由（中英）见 `docs/revoke-contract.spec.md` §6 |
| GET | /api/v1/ai/tool-effects/splits | Yes (ADMIN) | — | 补偿组**过度分裂**检出（REV-3）：同一 `resultType + resultId` 横跨多个补偿组（>1 组）时列出组与承载行，超上限如实标 `truncated`；**只检出不改组键**（根治须先裁决） |
| POST | /api/v1/ai/tool-effects/:id/claim | Yes (ADMIN) | — | 认领滞留的 `compensating` 副作用（REV-11：记下**谁**接手了；条件更新，只在仍 `compensating` + 已过陈旧阈值 + 无人认领时成立；**不改** `revoke_status`/不碰目标/不断言结果；拒绝按 `not_stale`/`already_claimed`/`not_found` 分报） |
| POST | /api/v1/ai/tool-effects/claims/:id/reconcile | Yes (ADMIN) | — | AW-17：对卡住的外部写占位（陈旧 `claimed` = 结局未知）做**一次性只读**目标状态查询，把账收敛为 `executed`（→ `settled`）/ `not_executed`（→ `released`，**仅当读数足以授权重试**）；**不重发写**、只发 `GET`、不重试；目标须答 `{"status":"executed"\\|"not_executed"}`，其余一律 `unknown`（账保持 `claimed`）并留下查询证据；拒绝按 `not_stale`/`not_claimable`/`not_found` 分报。**R-9 弱读数不释放**：`basis=current_state`（或未声明）的 `not_executed` 只有在工具声明了**关于这个目标**、且**保留窗口仍覆盖自写尝试起已过时长**的 `dedup` 保证时**才释放**；裸 `yes`、未知窗口、已过期、关于另一个目标的保证一律按 `unknown` **不释放**占位 —— 账保持 `claimed`、同键不可重试，结果 `not_released`；决定写成一条 `claim_release` 行（`detail` 以 `release refused (weak_reading)` 开头，点名读数：谁问的 / 按什么查 / 何时 / 结论 / 种类，并带此前读数；**不带** `releaseLookups`）。`basis=receipt` 对任何效果都释放；`dedup` 说目标遵守幂等键（重复丢弃），**不是**效果幂等；`no`/`unknown`/缺席一律按无保证处理。`statusPath` 与 `historyPath` 都没配的目标 ⇒ 覆盖声明带 `target-status-unavailable` 缺口。**历史模式**：工具可改声明 `historyPath`（同一 `[METHOD] path`/`{key}`；一次 GET、不重试），应答仍须由目标给 `{"status":...}`；没有判决时按披露记 `history-unavailable`/`history-apparatus-absent`（R-25：目标明说它那边根本没这套系统，与「有系统、但不留历史」分开成值）/`history-does-not-cover`/`history-truncated`/`history-no-verdict`，**空历史 + 无披露绝不读成 `not_executed`**；**R-26**：应答可再带保留窗口条数 `history.retainedCount`，逐次记在读数行上（`/lookups` 每行带出，并给 `fewerThanPrevious`），只作前后对照、绝不参与结论；**R-24**：目标可披露保留窗口起点 `history.historyStartsAt`（ISO 8601），我们拿它与本次写尝试（占位的 `claimedAt`，不是「现在」）比较 —— 起点晚于尝试 ⇒ 记 `history-starts-after-attempt`（这是**我们算出来**的未覆盖，与目标自报的 `history-does-not-cover` 自成一值，读者分得清是谁说的），起点早于等于尝试 ⇒ 照旧判定，缺席 ⇒ 行为与从前完全一致（覆盖仍来自目标陈述）、解析不出的值按缺席读，只能收紧；两条路径同时声明按 `misconfigured` 拒绝（不猜问哪个）。**F-79**：每小时清扫对 `awaiting_decision` 的占位按衰减计划（默认 +1h/+6h/+24h/+72h、至多 4 次）**自动**走同一条对账逻辑，之后停止 |
| GET | /api/v1/ai/tool-effects/claims/:id/lookups | Yes（管理员 / 审计读者） | — | AW-17 目标状态查询历史：按最近在前返回一条占位的全部尝试（结论 + 成因 + `basis`（R-1 读数种类：`current_state`/`receipt`/`unknown`，来自目标响应里的可选 `basis`，缺省不猜）+ `at` + `lookedUpBy` + `asUserId` + `queryPath` + `retainedCount`（R-26：目标所说的保留窗口条数；它没说或该行早于本列为 `null`）），**不回显参数明文**；**F-122 成因自成一值**：401/403 记作 `not_permitted`（目标拒绝展示；与 `non_2xx` 的「目标坏了」不同，读者按字段分流；a 401/403 records its own `not_permitted` cause — a deliberate refusal, not a broken target）；**F-85 成对读数**：每条带按时间排的 `seq` 与到上一次的 `intervalSeconds`，响应带 `claimedAt` 与 `firstLookupAfterWriteSeconds`（采样节奏决定这两段盲区，别把间隔读成覆盖）；**R-2 覆盖声明**：`coverage{basis, unobservedSeconds, observedFrom, readingsBeforeClaim, expectedFirstAskAfterMinutes}` **读时现算** —— `basis=until-first-lookup` 说「首问之前那段未观测」，尚无读数时 `basis=no-lookups-yet` 且 `unobservedSeconds` 为占位至今的全部时长（不留空）；预期首问等待读自 `CLAIM_RECONCILE_BACKOFF_MINUTES[0]`（默认 60 分钟），不是写死的数字；**覆盖窗口以本次 `claimedAt` 为下界** —— 重占位会重置同一行的时钟，早于它的读数计入 `readingsBeforeClaim`（仍留在 `items` 作证据），不算本次首问；范围同在途读面（组织/本人），范围外与不存在同为 404；在途清单行带 `reconcilable`（是否配了状态查询 —— `statusPath` 或 `historyPath`）与 `lastLookup`（最近一次；从没问过为 `null`）。历史模式读数的成因另六个取值从同一 `reason` 字段读出：`history-apparatus-absent`（R-25：目标明说它那边**根本没有这套系统**，区别于「有系统、但这类记录不留历史」） / `history-unavailable` / `history-does-not-cover` / `history-starts-after-attempt`（R-24：我们按 `historyStartsAt` 与写尝试比较算出的未覆盖，区别于目标自报的 `history-does-not-cover`） / `history-truncated` / `history-no-verdict`。**R-26 条数对照**：每行另带 `fewerThanPrevious`（「比上一次读数少 N 条」，仅当两行都带条数且新的更少时计算；它不读作「删了 N 条」—— 保留期裁剪与删除分不出 —— 也绝不参与任何释放 / 未执行结论）。自动重问的发起人记作 `system:sweep`（**谁问的**；而 `asUserId` 仍是原写入者 —— 以谁的身份问的） |
| GET | /api/v1/ai/tool-effects/claims/:id/ownership | Yes（管理员 / 审计读者） | — | **R-14** 参与者历史 + 当前持有者：只追加的 `take-up` / `put-down` 事件（谁、何时、说明、授予），最近在前；`ownership.held:false` 是**无人持有**的明确读数而非空值；`authorizations{investigate,redo}` 把调查权与重做权分开陈述。范围同在途读面，范围外与不存在同为 404 |
| POST | /api/v1/ai/tool-effects/claims/:id/ownership | Yes (ADMIN) | — | **R-14** 接手一条未结占位：body `{note?}`；只追加一条事件，**不改** `status` / `decision_state`（键仍被占、同一次调用仍被 `claimWrite` 拒）；授予的是**调查权**，不是重做权。拒绝按 `not_found` / `not_claimable`（已落定/已释放）/ `already_held`（点名现任持有者）分报；通用操作审计行照记 |
| DELETE | /api/v1/ai/tool-effects/claims/:id/ownership | Yes (ADMIN) | — | **R-14** 放下归属：只追加一条 `put-down` 事件，归属回到「无人持有」；**不改限制**（键仍被占）、不改关系处置。无人持有时拒 `not_held` 且不写事件；关系已结也允许放下，避免归属泄漏 |
| POST | /api/v1/ai/tool-effects/:id/acknowledge-dispute | Yes (ADMIN) | — | 确认补偿组的「声明与持有不一致」争议（ARC-6）：解除「未了结」，**证据原样保留**并记确认人/时刻；行无争议 409、行不存在 404（撤销契约 §5.1.1） |
| DELETE | /api/v1/ai/tool-effects/:id | Yes (ADMIN) | — | 撤销 AI 创建的记录（HS-3，软删可经回收站恢复）；属**跨表复合写组**时自动**级联补偿整组**（docs/cascade-compensation.spec.md） |
| DELETE | /api/v1/ai/tool-effects?conversationId=\|=runId= | Yes (ADMIN) | — | 批量撤销某会话（conversationId）或某次 run 一次性授权（runId）产生的全部 AI 副作用（G1：逐条本地软删/外部补偿 + 汇总；**按补偿组折叠，同组只补偿一次**；docs/revoke-contract.spec.md §3 Case B / §4 G1） |
| DELETE | /api/v1/ai/my/tool-effects/:id | Yes | 本人 | 撤销本人 AI 创建的记录（P0-15，所有权校验，软删可经回收站恢复）；同上级联语义 |
| DELETE | /api/v1/ai/my/tool-effects?conversationId=\|=runId= | Yes | 本人 | 批量撤销本人在某会话（conversationId）或某次 run（runId）产生的全部 AI 副作用（G1，owner 过滤，逐条汇总；按补偿组折叠） |
| GET | /api/v1/ai/governance/action/:resultType/:resultId | Yes | 本人或管理员 | B4 治理视图：从业务动作（如 crm_task:42）反查 AI 副作用 + 决策轨迹（决策轨迹/权限依据/确认/审计，§internal.10 B4）；effect 带 `compensationGroup`/`parentEffectId`/`cascadeSize`/`restored`（A-3 恢复态，服务端单一权威） |
| GET | /api/v1/ai/my/tool-effects | Yes | 本人 | AI Action Center：本人 AI 写副作用清单（状态归一 executed/revoked + 目标富化，数据最小化） |
| GET | /api/v1/ai/my/tool-effects/:id/audit | Yes | 本人 | 单身份六问读面：本人副作用的属主快照 + 同工具 ±60s 窗口内的 `tool_call` 授权行与 `tool_confirmation` 批准行（服务端按调用方收窄；别人的行 404；只回六问字段，不回参数 / detail） |
| GET | /api/v1/ai/governance/evidence-root/:resultType/:resultId | Yes | 本人或管理员 | 证据根：单动作跨链证据包（当前 `keelbase-audit-evidence/6`：授权快照+Decision Evidence+审计链行+副作用行+跨链根锚+coverage+读数种类，离线验；`/3` `/4` 为历史版本）。R-10b: `/6` carries the **signed** `targetStatusReadings` section (the recorded asks for this action's write key). R-10b：`/6` 带**入签**的 `targetStatusReadings` 段（这次动作写键上已记录的询问）。 |
| GET | /api/v1/ai/governance/policy/history | Yes (ADMIN) | — | 治理策略历史快照列表（P-③，跨版本回放决策可复现） |
| GET | /api/v1/ai/governance/policy/history/:revision | Yes (ADMIN) | — | 按 revision 查询单条策略快照（P-③，跨版本回放决策可复现） |
| GET | /api/v1/ai/security-showcase/scenarios | Yes (ADMIN) | — | 安全演示（A2 对抗性证明）：确定性对抗场景清单（注入/越权/R5/确认） |
| POST | /api/v1/ai/security-showcase/run/:scenarioId | Yes (ADMIN) | — | 运行对抗场景，返回 outcome + 决策轨迹（无 LLM，复用 HS-8/CASL/W5 真实逻辑） |
| GET / PUT | /api/v1/ai/governance/policy | Yes (ADMIN) | — | 治理策略读写（D-2：工具开关/确认/角色白名单/**可写字段域 + destination 白名单**/审计粒度，自有表实时生效；AUTHZ-2 声明面见 docs/authorization-architecture.md §7.2） |
| GET | /api/v1/ai/confirmations/pending | Yes (ADMIN) | — | R4 待人工审批列表（治理台读侧） |
| GET | /api/v1/ai/confirmations/decided | Yes (ADMIN) | — | R4 已审批历史（治理台读侧） |
| POST | /api/v1/ai/confirmations/:token/approve-by | Yes (ADMIN) | — | 治理台裁决审批 → 回调业务系统执行工具（D-2 approve 回调） |
| POST | /api/v1/ai/confirmations/:token/retry-execution | Yes (ADMIN) | — | 重试「已批准但未成功执行」的确认（P2 执行轴；租约内拒绝 409，重跑幂等） |
| GET | /api/v1/ai/health | No（@Public） | — | 治理台健康检查（docker 编排用）：真探治理库（SELECT 1，2s 超时），库不可用 → 503；结果短 TTL 缓存（5s）+ 在途去重，避免被当放大器 |
| POST | /api/v1/external/audit | 服务身份 | — | 业务系统上报 AI 审计（GOVERNANCE_API_KEY，落治理库哈希链，source=external） |
| POST | /api/v1/external/effects | 服务身份 | — | 业务系统上报 AI 写副作用（幂等键去重） |
| GET | /api/v1/external/effects/:resultType/:resultId | 服务身份 | — | 服务身份查副作用状态（主应用 external/effects：本地实体 revoked=目标软删；B 路径 proxy_call 诚实 revokeHint「撤销态在 Java 侧」） |
| GET | /api/v1/external/governance/policy | 服务身份 | — | 业务系统拉取实时治理策略 |
| POST | /api/v1/internal/approvals/:token/execute | 服务身份 | — | 治理台 approve 回调 → 业务系统执行业务工具 |
| POST | /api/v1/internal/effects/revoke | 服务身份 | — | 治理台撤销回调 → 业务系统软删副作用目标 |
| GET | /api/v1/admin/headless-keys | Yes (ADMIN) | — | headless API Key 列表（HS-4） |
| POST | /api/v1/admin/headless-keys | Yes (ADMIN) | — | 创建 headless API Key（HS-4，返回明文仅此一次） |
| PATCH | /api/v1/admin/headless-keys/:id | Yes (ADMIN) | — | 更新 headless API Key（HS-4：配额/工具范围/归属/启停） |
| DELETE | /api/v1/admin/headless-keys/:id | Yes (ADMIN) | — | 删除 headless API Key（HS-4） |
| GET | /api/v1/points/me | Yes | 本人 | 我的积分/连签/今日签到状态（GROWTH-3） |
| POST | /api/v1/points/checkin | Yes | 本人 | 每日签到（checkin_date 唯一约束防重复，重复 409） |
| GET | /api/v1/points/leaderboard | Yes | 本人 | 积分排行榜（脱敏：昵称/头像/积分，不含内部 userId） |
| GET | /api/v1/points/achievements | Yes | 本人 | 成就列表（按正分毛累计判定，admin 扣分不回退） |
| POST | /api/v1/webhooks | Yes | 本人 | 订阅 Webhook（PL-14：name/url/events，服务端生成 HMAC secret） |
| GET | /api/v1/webhooks | Yes | 本人 | 我的 Webhook 订阅列表（视图不含 secret） |
| PATCH | /api/v1/webhooks/:id | Yes | 本人 | 启用/停用 Webhook |
| DELETE | /api/v1/webhooks/:id | Yes | 本人 | 删除 Webhook |
| POST | /api/v1/webhooks/test/:id | Yes | 本人 | 测试投递（返回签名与结果） |
| POST | /api/v1/upload | Yes | 上传者 | 上传文件 |
| GET | /api/v1/search | Yes | 本人 | 全局搜索（本人事件 + 公开用户 + 声明 searchable 的生成模块，按本人数据范围） |
| POST | /api/v1/push/tokens | Yes | 本人 | 注册/更新设备推送 token |
| DELETE | /api/v1/push/tokens/:token | Yes | 本人 | 注销设备推送 token |
| GET | /api/v1/settings | Yes (ADMIN) | — | 全部动态配置（RG-2，实时生效） |
| PUT | /api/v1/settings/:key | Yes (ADMIN) | — | 更新/创建动态配置（维护模式/AI 每日限额等，写入 Settings 表即生效） |
| POST | /api/v1/settings/preset | Yes (ADMIN) | — | 首启引导 preset（EASY-5）：应用 full/small/lite → 写 feature_* Settings + 内存覆盖，返回应用后 flags（v1.1 P0-6） |
| GET | /api/v1/admin/ai/behavior-alerts | Yes (ADMIN) | — | AI 异常行为告警列表（BA 基线；?status=open/acknowledged/all，?level=warning/critical） |
| POST | /api/v1/admin/ai/behavior-alerts/:id/acknowledge | Yes (ADMIN) | — | 标记 AI 异常行为告警已处理（BA；人工动作，不自动处置） |
| GET | /api/v1/admin/monitor/summary | Yes (ADMIN) | — | 监控摘要：健康 + 依赖 + 指标 + 计数 |
| GET | /api/v1/admin/ops/summary | Yes (ADMIN) | — | 运维摘要 |
| GET | /api/v1/admin/overview | Yes (ADMIN) | — | 平台总览（计数卡 + 趋势 + 存储） |
| GET | /api/v1/admin/sessions | Yes (ADMIN) | — | 会话管理列表 |
| DELETE | /api/v1/admin/sessions/:id | Yes (ADMIN) | — | 远程登出任意会话 |
| GET | /api/v1/admin/users/:id/detail | Yes (ADMIN) | — | 用户详情聚合（脱敏 + 会话 + 通知 + 统计，AD-6） |
| POST | /api/v1/admin/notifications/broadcast | Yes (ADMIN) | — | 通知广播（全部或指定用户） |
| GET | /api/v1/admin/trash | Yes (ADMIN) | — | 回收站：已软删除的 event / todo / **project / task**（RG-3，均 @DeleteDateColumn 软删，管理台可恢复；users/notifications 硬删）。project/task 覆盖复合写载体——使其「本地可撤」的「可恢复」承诺成立 |
| POST | /api/v1/admin/trash/:type/:id/restore | Yes (ADMIN) | — | 恢复回收站记录（type: event\|todo\|project\|task） |
| GET | /api/v1/admin/templates | Yes (ADMIN) | — | 内置示例模板列表（PL-9） |
| POST | /api/v1/admin/templates/:id/import | Yes (ADMIN) | — | 一键导入模板数据（事件/待办种子，PL-9） |
| POST | /api/v1/admin/marketing/send | Yes (ADMIN) | — | 发送运营邮件（audience=all/admin/user，周报/活动，G-3） |
| GET | /api/v1/admin/analytics | Yes (ADMIN) | — | 平台数据统计：DAU/WAU/MAU/留存/功能漏斗/错误大盘（PL-15） |
| POST | /api/v1/admin/ai/chat | Yes (ADMIN) | — | 系统 AI 助手：平台能力/版本/工具/治理上下文，Explain/Guide/Navigate（AI-22 演进），响应含 navigateTo/toolCalls |
| GET | /api/v1/forms/:slug | Yes | 本人 | 读取表单定义（PL-10，按 slug） |
| POST | /api/v1/forms/:slug/submit | Yes | 本人 | 提交表单数据（按 schema 校验） |
| GET | /api/v1/forms/:slug/submissions | Yes | 本人 | 本人对该表单的提交记录 |
| GET | /api/v1/admin/forms | Yes (ADMIN) | — | 表单定义列表（PL-10） |
| POST | /api/v1/admin/forms | Yes (ADMIN) | — | 创建表单定义（PL-10） |
| PATCH | /api/v1/admin/forms/:id | Yes (ADMIN) | — | 更新表单定义（PL-10） |
| DELETE | /api/v1/admin/forms/:id | Yes (ADMIN) | — | 删除表单定义及提交（PL-10） |
| GET | /api/v1/admin/forms/:id/submissions | Yes (ADMIN) | — | 表单提交列表（PL-10） |
| GET | /api/v1/admin/plugins | Yes (ADMIN) | — | 已加载插件列表（PL-11） |
| POST | /api/v1/plugins/:path | Yes | — | 插件路由统一入口（PL-11，插件 registerRoute 注册） |
| POST | /api/v1/admin/import/users | Yes (ADMIN) | — | 批量导入用户（CSV，POV-2，返回成功/失败明细） |
| POST | /api/v1/admin/import/events | Yes (ADMIN) | — | 批量导入事件（CSV，POV-2，返回成功/失败明细） |
| POST | /api/v1/admin/import/todos | Yes (ADMIN) | — | 批量导入待办（CSV，POV-2，返回成功/失败明细） |
| POST | /api/v1/org/organizations | Yes (ADMIN) | — | 创建组织（ORG-1，创建者成 owner） |
| GET | /api/v1/org/organizations | Yes (ADMIN) | — | 组织列表（含成员/部门数，ORG-1） |
| GET | /api/v1/org/organizations/:id | Yes (ADMIN) | — | 组织详情（ORG-1） |
| PUT | /api/v1/org/organizations/:id | Yes (ADMIN) | — | 更新组织（ORG-1） |
| DELETE | /api/v1/org/organizations/:id | Yes (ADMIN) | — | 删除组织（有成员拒绝，ORG-1） |
| POST | /api/v1/org/organizations/:orgId/departments | Yes (ADMIN) | — | 创建部门（ORG-1） |
| GET | /api/v1/org/organizations/:orgId/departments | Yes (ADMIN) | — | 部门扁平列表（含 parentId，ORG-1） |
| PUT | /api/v1/org/departments/:id | Yes (ADMIN) | — | 更新部门（改名/移动上级，防环，ORG-1） |
| DELETE | /api/v1/org/departments/:id | Yes (ADMIN) | — | 删除部门（子孙上挂、成员脱离，ORG-1） |
| GET | /api/v1/org/organizations/:orgId/members | Yes (ADMIN) | — | 成员列表（脱敏，ORG-1） |
| POST | /api/v1/org/organizations/:orgId/members | Yes (ADMIN) | — | 添加成员（重复 409，ORG-1） |
| PUT | /api/v1/org/members/:id | Yes (ADMIN) | — | 更新成员（改角色/移部门，最后 owner 保护，ORG-1） |
| DELETE | /api/v1/org/members/:id | Yes (ADMIN) | — | 移除成员（最后 owner 拒绝，ORG-1） |
| POST | /api/v1/org/organizations/:orgId/invites | Yes (ADMIN) | — | 生成组织邀请码（ORG-6） |
| GET | /api/v1/org/organizations/:orgId/invites | Yes (ADMIN) | — | 组织邀请列表（ORG-6） |
| DELETE | /api/v1/org/invites/:id | Yes (ADMIN) | — | 撤销邀请（ORG-6） |
| POST | /api/v1/org/requests | Yes | 成员 | 提交组织申请（发起 FLOW 审批流，ORG-4） |
| GET | /api/v1/org/requests | Yes | 本人 | 我的申请列表（ORG-4） |
| GET | /api/v1/org/my | Yes | 成员 | 我的组织信息 + 部门路径（ORG-7） |
| GET | /api/v1/org/my/tree | Yes | 成员 | 我的组织部门树（只读，ORG-7） |
| GET | /api/v1/org/my/members | Yes | 成员 | 我的组织成员（脱敏白名单，ORG-7） |
| GET/POST | /api/v1/crm/customers（及 :id/orders·activities·risks·tasks·opportunities·contacts） | Yes | 本人 | AI CRM：客户 CRUD + 跟进/风险/任务/销售机会/联系人子资源 + `:id/analyze` 风险分析 + `GET /crm/dashboard` 业务洞察聚合（旗舰应用，feature flag: crm；opportunities/contacts/dashboard = Customer 360 + AI Sales Agent §10 P0） |
| GET/POST | /api/v1/pm/projects（及 :id/milestones·tasks·members·risks） | Yes | 本人 | AI Project：项目 CRUD + 里程碑/任务/成员 + `:id/analyze` 延期风险分析（旗舰应用，feature flag: pm） |
| GET/POST | /api/v1/my-requests/requests（及 policies）+ `:id/review`·`:id/decide`（`/api/v1/approval/*` 为兼容别名） | Yes | 本人 | My Requests（原 AI Approval）：单人额度校验 —— 本人提交、本人确认 + AI 预审；不是组织多级审批（feature flag: approval） |
| GET/POST/PATCH/DELETE | /api/v1/{module} | Yes | 本人（`reports` 为本人或同组织） | 生成/示例业务模块：contracts / suppliers / tags / notes / books / posts / reports（`keelbase init` 生成，CASL 所有权 + 审计；`reports` 的 spec 声明了 `scope: ["org"]`，故按行级数据范围返回，见 docs/data-scope.spec.md） |
| GET/POST | /api/v1/flows/... | Yes | 本人 | FLOW 工作流引擎：流程定义/实例/节点（human_task/ai_task/condition） |
---

## 10. 常见模式

### 前端：创建新的底部 Tab

```dart
// 1. app_shell.dart 的 NavigationBar 中添加 NavigationDestination
// 2. 在 _tabIndex 和 _onTabTap 中添加新 Tab 的处理
// 3. 在 app_localizations.dart 添加 tab 名称
// 4. 在 app_router.dart 添加路由
```

### 后端：创建新的 CRUD 模块

```typescript
// 1. nest g module features/xxx && nest g service features/xxx && nest g controller features/xxx
// 2. 创建 entity、dto
// 3. module 中 imports: [TypeOrmModule.forFeature([Xxx])]
// 4. 在 app.module.ts 中引入新模块
// 5. 在 controller 中添加 @CurrentUser() 参数做所有权校验
```

### 从业务需求到模块（Consulting → Build）

业务方只给一句诉求、还没到工程规格时，走这条链（编排 skill：`consulting-to-build`）：

```bash
# 1. 访谈（skill: keelbase-discovery）→ 产出 .keelbase/business-spec/<feature>.json
# 2. 确定性映射（协议表达不了的会进 unmapped 手写清单）
node scripts/generator/business-spec.mjs --in .keelbase/business-spec/<feature>.json --out specs/<module>.json
# 3. 生成（同常规路径）
node scripts/keelbase-init.mjs --spec specs/<module>.json
```

见 [docs/business-spec.md](docs/business-spec.md)。Business Spec 是构建期上游模型，不进 CE-1 wire Schema。

### AI 导航注册

新增功能页面时（无论是底部 Tab、顶层路由还是「更多」菜单），**必须同步注册到 AI 导航工具**，确保用户可以通过 AI 对话跳转到新页面：

```typescript
// src/ai/tools/navigate-page.tool.ts — PAGE_ROUTES 映射表
const PAGE_ROUTES: Record<string, { route: string; description: string }> = {
  // ... 已有页面 ...
  newFeature: { route: '/new-feature', description: '新功能页面描述' },
};
```

规则：
- key 为英文短名，供 LLM 识别
- route 为 GoRouter 定义的路由路径
- description 为中文描述，帮助 LLM 理解页面用途

**管理台页面**同样必须注册到 System AI Assistant 的管理端导航（三处同步，见 `src/ai/constants/admin-pages.ts` 头部注释）：
- `ADMIN_PAGE_ROUTES`（后端映射）+ `ADMIN_SYSTEM_PROMPT` 页面清单（模板生成）+ Web-Admin-Vue `routes.ts` consoleChildren
- 工具：`src/ai/tools/navigate-admin-page.tool.ts`（`navigate_admin_page`，adminOnly）
- **`keelbase init` 生成的管理台页由生成器接线这三处**（`wire.mjs` 的 `wireAdmin`，2026-09-28 起含后端映射这一处）；上面这条规则约束的是**手写**页面。`scripts/check-navigation-parity.mjs` 双向对账，孤页即红

### 页面返回功能

每个独立页面（非底部 Shell Tab 内的页面）**必须提供返回功能**，让用户能回到上一页：

```dart
// 🏗️ 在 CupertinoNavigationBar 中添加 leading 返回按钮
CupertinoNavigationBar(
  leading: CupertinoNavigationBarBackButton(
    previousPageTitle: l10n.back,
    onPressed: () => context.canPop() ? context.pop() : null,
  ),
  middle: Text(l10n.pageTitle),
)
```

规则：
- 底部 Shell 中的页面（Tab 页面）由 Tab Bar 切换，不需要额外返回按钮
- 非 Shell 页面（通过 routes 或 AI 导航跳转的页面）**必须加 leading 返回按钮**
- 导航方式：从 AI 页面跳转时用 `context.push(route)`（保留返回栈），不用 `context.go()`

### 前端：中英文对照填写

```dart
// 在 app_localizations.dart 中添加:
String get newLabel => _t('English Text', '中文文本');

// 使用:
Text(context.l10n.newLabel)
```

---

## 11. 文档管理

### 11.1 文档存放位置

所有设计文档统一放在项目根目录的 `docs/` 下：

```
docs/
├── ai-agent-requirements.md   # 需求确认书
├── ai-agent.spec.md           # 功能规格说明
├── oauth-config.md            # OAuth 第三方登录配置文档
├── architecture-boundary.md   # 架构边界：Core 与 UI 无关 + Renderer 契约 + 前端战略
├── protocol-models.md         # Application/Runtime/Trust 三模型协议
├── module-protocol.md         # 业务模块协议（构建期，keelbase init --spec 的输入）
├── business-spec.md           # 业务规格 → 模块协议（Consulting → Build 中间层）
└── ...                        # 后续功能文档
```

### 11.4 隐私政策与服务条款

文件结构：

```
Front-Flutter/lib/features/legal/
├── data/
│   └── legal_text.dart              # ← 文本数据源（中英文，唯一修改点）
└── presentation/pages/
    ├── privacy_policy_page.dart     # ← 隐私政策页面
    └── terms_of_service_page.dart   # ← 服务条款页面
```

**修改文本**：只需编辑 `legal_text.dart` 中的四个常量：

| 常量 | 内容 |
|------|------|
| `privacyPolicyEN` | 隐私政策英文版 |
| `privacyPolicyZH` | 隐私政策中文版 |
| `termsOfServiceEN` | 服务条款英文版 |
| `termsOfServiceZH` | 服务条款中文版 |

两个页面均从此文件读取，改一处两处自动同步。

**路由注册位置**：`lib/core/router/app_router.dart` 中 `/privacy` 和 `/terms` 两条路由。

**页面调用入口**：`lib/features/auth/presentation/pages/login_page.dart` 中的 `_buildAgreement()` 内通过 `context.push('/privacy')` 和 `context.push('/terms')` 跳转。
### 11.2 文档伴随代码变更

**文档与代码必须保持一致。** 对已有功能的任何改动（新增接口、修改数据模型、调整业务逻辑等），必须同步更新对应的设计文档：

| 变更类型 | 需更新的文档 |
|---------|-------------|
| 新增功能的 API 端点 | Spec 的「API 规格」章节 + API 端点汇总表 |
| 修改数据模型字段 | Spec 的「数据规格」章节 |
| 新增/删除业务规则 | Spec 的「业务规则」章节 |
| 修改前端交互流程 | Spec 的「界面规格」章节 |
| 修改环境变量 | 需求确认书的配置部分 + `.env.example` |

### 11.3 不写无文档的新功能

- **需求确认** → `docs/{feature}-requirements.md`
- **规格设计** → `docs/{feature}.spec.md`
- **架构决策** → `docs/adr/{编号}-{标题}.md`（ADR 记录）

三者至少完成前两者，才进入编码阶段。

### 11.5 Roadmap 维护（必须遵守）

**完整路线图不在本公开仓库（2026-08-13）。每个计划评审/完成后，把计划中未做、标记为「后续/不做」的工作追加到内部路线图对应章节**，供后续按优先级执行。规则：

- 每条目标注：说明、依赖、状态（待办/进行中/已完成）
- 计划执行完毕时，在 roadmap「已完成」表追加一行（阶段 + 内容 + 提交 hash）
- 新增功能若产生新的「未做项」，同样追加；避免遗漏与重复

---

## 12. 演示账号

首次启动后端（development）自动创建：

```
Username: alex
Password: Alex@2026$Demo
Role: user

Username: admin
Password: Admin@2026$KeelBase
Role: admin
```

> `admin` 用于管理台（Web-Admin-Vue）登录。前端默认通过 ApiClient 对接真实后端 API。开发时确保 Server-NestJS 已启动。
>
> **注意**：以上为**首次启动自动创建的默认账号，所有环境（本地开发 / 公网 demo）密码统一**：`alex / Alex@2026$Demo`（工作台）、`admin / Admin@2026$KeelBase`（管理台）。

---

## 13. 企业 Web 端（Web-Admin-Vue：工作台 + 管理台同一壳）

> **技术栈（2026-08-12 决策）**：Web 端为 **PC Web 宿主（Vue3 + Element Plus + Vite + Pinia + TS，MIT 合规）**。已取代并废弃原 Taro-Admin（React H5）。后端 Admin API 完全复用。

**Web 端宿主（Vue3 + Element Plus）**：企业用户工作台与管理员控制台同一壳、两套导航（WEB-FRONT-1）；与 `Front-Flutter`（移动主 App）代码/构建/部署分离，移动端不携带任何管理逻辑或入口。

**架构原则**：
- 独立入口 + 独立登录（`/auth/login`），登录后按角色分流：`role === 'admin'` → 控制台，普通用户 → 工作台（非拒绝）
- 所有管理 API 带 `@CheckPolicies((a) => a.can('manage', 'all'))`（CASL），普通用户 token 返回 403
- `GET /auth/me` 返回 `role` 字段，供管理台判断管理员身份
- 路由 hash 模式（`createWebHashHistory`）——单容器 Nest 静态托管无 SPA fallback，hash 让 nginx + 单容器两套部署链零改动
- 部署建议：独立域名（如 `admin.example.com`）+ 可选 IP 白名单/VPN + MFA

**视觉与交互（2026-08-25 UI 改造）**：
- **三主题可切换**：深蓝（默认，信任蓝 `#1d4ed8`）/ 青绿 / 石墨，各含亮/暗变体；`<html data-theme>` + `dark` class 驱动，侧边栏底部主题切换器持久化（`admin_theme_variant`）
- **二级可折叠菜单**（Materio 式）：一级分组带图标可展开/折叠，当前分组自动展开；选中项左侧贴边、右侧半圆 + 渐变底；二级选中时其一级分组显示浅色
- **AI 助手全角色**：顶栏 AI 按钮全角色可用——管理员 = 系统 AI 助手（`/admin/ai/chat`，平台/治理上下文）；普通用户 = 本人数据作用域 AI（`/ai/chat`，写需确认）
- **一体浅灰底 + 悬浮卡片**：侧边栏/顶栏与内容区同底色（`--el-bg-color-page`），白色卡片分层阴影悬浮；原生滚动条自动隐藏（滑过/滚动显示）
- **Materio 视觉**：圆角（控件 8 / 卡片·按钮 12 / 输入框 16）、卡片柔和阴影、按钮 hover 投影

**开发命令**：
```bash
cd Web-Admin-Vue
npm install
npm run dev           # Vite dev server → http://localhost:10086/admin/（proxy /api → 后端 3000）
npm run build         # 构建静态产物 → dist/（base=/admin/）
npm run typecheck     # vue-tsc 类型检查
```

**模块**（括号内 = `Web-Admin-Vue/src/views/` 下的目录名，逐一对得上）：登录(`login`) / 概览(`dashboard`) / 工作台(`workbench`，普通用户) / **系统 AI 助手**(`ai-assistant`) / 用户管理(`users`：列表·角色·删除·详情) / **组织与部门**(`org`) / **权限**(`permissions`：能力清单 · 授权链) / 事件管理(`events`：全量·删除) / **治理策略**(`policy`) / **风险**(`risk`) / **安全评审**(`security-review`) / **安全演示**(`security-showcase`) / **权限守卫**(`guard`) / 知识库(`knowledge`) / 通知广播(`notifications`) / 监控中心(`monitor`) / **运维**(`ops`) / 可观测性(`observability`) / 会话管理(`sessions`) / 系统信息(`system`) / AI 审计(`audit`) / 操作审计(`op-audit`) / **AI 时间线**(`ai-timeline`) / AI 评测(`ai-eval`) / 工具与副作用(`ai-tools`) / **Agent 注册**(`agents`) / **AI 审批**(`ai-approvals`) / **MCP**(`mcp`) / 平台统计(`analytics`) / 回收站(`trash`) / 数据导入(`data-import`) / 模板市场(`templates`) / **生成与示例模块**(`books` · `contracts` · `notes` · `posts` · `tags` · `suppliers` · `reports` · `followup_plans` · `point_records` · `points_ledgers` · `asset_loans` · `inventory_movements` · `leave_requests` · `site_visit_requests`)
> ⚠ `403`（无权限页）是错误页、不是模块，故不在上表。**新增管理台页面时这三处同步**（后端 `ADMIN_PAGE_ROUTES` + 模板页面清单 + Vue `routes.ts`）见 §10「AI 导航注册」；本清单由 `npm run check:admin-pages` 对账。

### 13.1 Web-Admin-React（预览版 / Preview）

**定位：预览版（Preview）**——前端 UI 与 Vue 版（Web-Admin-Vue）保持一致，用于评估 React 技术方案；**Vue 版仍是主版本**，后续是否更新 React 版由用户单独决定。**2026-12-15 已裁（`决定索引.md` `D90`）：维持预览 + 写明条件**——不追平功能、不接部署、复审 2027-06-30、具名真实国际需求才转正；CI 自 2026-08-26 起跑 typecheck/lint/test/build（`be16fc55`，`.github/workflows/ci.yml:1074`）。

- **技术栈（2026-08-15）**：React 19 + TypeScript（strict）+ Vite 6 + **MUI**（Material UI，视觉对标 Vue 管理台（Element Plus））+ react-router（hash 模式）+ Zustand + axios + i18next。
- **复用面**：API 客户端（统一解包 + 401 自动刷新）、localStorage keys（`admin_access_token/refresh_token/locale/theme`）、i18n 文案均与 Vue 版一致，两控制台共享同一后端会话。
- **模块范围**：与 Vue 版逐页对齐（控制台页 + 工作台 + 登录/403）。
- **构建接线**：**本地 dev 独立**——`cd Web-Admin-React && npm run dev`（端口 10087，base `/admin-react/`，proxy `/api` → 3000）；**CI 已接入**（`.github/workflows/ci.yml:1074` 的 `web-admin-react` job，2026-08-26 `be16fc55`：`npm ci` → typecheck → eslint → test → build，非发布闸）；未接入 Docker/nginx/deploy（转正前保持关闭，`D90`）。
- **命令**：`npm run typecheck` / `npm run lint` / `npm test` / `npm run build`

---

## 14. 行为准则（通用编码规范）

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 14.1 Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 14.2 Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 14.3 Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### 14.4 Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

### 14.5 Git 提交消息规范（必须遵守）

**Commit messages, release notes and code comments are bilingual. English comes first; the Chinese
block follows as its own complete unit. Bodies are never interleaved — the title may be.**

**每次 commit 消息必须中英双语，且英文在前、中文在后，正文各自成完整块（标题允许中英混排）。**
（2026-09-16 定案；v1.0.9 之前的「中文在前 + 英文尾段」写法已作废）格式：

```
<type>(<scope>): <English summary> — <中文摘要>      ← 标题：可中英混排，也可只写英文

<English body: what changed / why>

<中文正文：改了什么 / 为什么>
```

- `type`：`feat` / `fix` / `docs` / `test` / `chore` / `refactor` …
- **标题行**：`type(scope):` + 英文摘要；中文摘要可选，可 ` — ` 或 ` / ` 接在同一行（**混排仅限标题**）。
- **正文必须两段**：先一整段英文，空行后一整段中文。**正文内禁止中英夹杂**——不得英文句子里
  插中文词，也不得中文句子里插英文短语（专有名词、代码标识符、命令除外）。
- **英文在前、中文在后**。
- **不带 `Co-Authored-By`**。
- 提交前自检：标题是 `type(scope):` 打头？有独立英文正文段？空行后有独立中文正文段？
  正文两段各自纯语言、无夹杂？无 Co-Authored-By？

**Release notes / CHANGELOG / tag message（2026-09-22 用户定案）**：参照 **v1.0.9 的发布说明**——
<https://gitee.com/rain6fish/KeelBase/releases/tag/v1.0.9>。版式 = **英文整块在前、中文整块在后**
（**不是**逐条中英配对）；小节一一对应 `Highlights` / `亮点` · `Also` / `其它`；**末尾完整详情链接
中英两段都给**（`Full details:` / `完整详情：`）。**只要是有文字说明的，一律照此**（不限于发版与提交）。
**定稿版式、示例与自查清单 → `~/.claude/CLAUDE.md`**（用户级，**所有仓库 / 项目通用**）。

## 15. AI Coding Rules — Code Economy（反垃圾代码约束）

> 来源：AI Code Economy Review。目标：**AI 生成代码时就知道不能怎么写**，比事后 Review 更有效。核心四动作：**Search Before Create → Detect Duplicate → Detect Unnecessary Abstraction → Delete Before Add**。

### 15.1 Requirement Before Code

先理解 `Requirement → Existing Architecture → Existing Capability → Minimal Implementation`，禁止在没有需求依据的情况下增加功能。

### 15.2 Search Before Create

创建 Service / Utility / Component / Helper / Interface / Type / Adapter / Repository / Guard / Strategy 之前，**必须先搜索仓库**：是否已有可复用的实现？有则优先复用。

### 15.3 Delete Before Add

已有代码无法满足需求时，优先级：`Modify > Reuse > Simplify > Refactor > Add`——不要直接新增平行实现。

### 15.4 No Speculative Abstraction

禁止为「以后可能需要 / 未来扩展 / 保持架构灵活」创建 abstraction，除非当前 Spec 已需要。**一个实际用例不自动需要 Interface + Implementation + Factory + Strategy。**

### 15.5 Avoid Wrapper Layers

如果 class/function 只是 `收参 → 调另一个 → 返回`，不要新增这一层——除非它提供明确的业务逻辑 / 安全边界 / 治理 / 事务 / 架构边界。

### 15.6 Avoid Duplicate Utilities

创建 Utility 前搜索 `utils / helpers / common / shared / services / existing modules`，禁止生成语义相同的多个工具。

### 15.7 Business Rules Single-Sourced

同一业务规则尽量只存在一个权威实现，不要复制到 Controller / Service / Agent Tool / Frontend / Prompt 多处。

### 15.8 Defensive Programming Has a Reason

不要为「安全」无限增加 null check / fallback / try-catch / default / guard——每个额外防御逻辑要有真实风险依据。

### 15.9 Prefer Existing Platform Capability

KeelBase 已有 CASL / Governance / Audit / AI Tools / Protocol / Memory / RAG / MCP / FLOW 等能力——能解决就不要重新实现一套。

### 15.10 Before Finishing a Task（自问清单）

完成前主动自问：

```text
What code did I add?
What code did I duplicate?
What abstraction did I introduce?
What existing code could I reuse?
What code can now be deleted?
Did I implement anything not required by the Spec?
Did the implementation become more complex than the requirement?
```

发现可删除的代码：**优先删除，而不是继续增加**。

### 15.11 DNA 自检（工程哲学，见 [docs/keelbase-dna.md](docs/keelbase-dna.md)）

编码完成前，对改动过 DNA 四问：

```text
1. 边界是 Runtime 强制执行，还是只依赖 Prompt / 文档？（Runtime over Prompt）
2. 新增能力/工具，授权边界是否与能力边界分离？（Capability ≠ Authority）
3. 这个改动的正确性/安全性，是否有可运行的验证？（Trust Verifiable）
4. AI 能产生的副作用，是否可撤销 / 可补偿？（Design for Recovery）
```

任何一问答否，都是**拒绝合并**的理由，而不是"先这样后面补"。生成代码需带 provenance（`keelbase init` 自动写 `.keelbase-provenance.json`，`keelbase inspect` 可查）。
