# 企业通用交付底座 · 一页能力复用矩阵与验收场景

> 日期：2026-12-07　|　状态：**草案（待 W8 首个项目对象冻结）**
> 用途：把《KeelBase-Vue-Pro + App-X 企业通用交付底座评估》收敛成一张可执行的复用表 + 一条可验收的闭环。
> 边界：本页不是建设排期；不新增模块、不改既有架构。所有"决定"只有三类：**复用 / 补齐 / 延后**。

## 0. 一句话

诊断成立：缺的不是模块数量，是跨模块统一、权限一致与产品级验收。做法不是建五个平台，而是**一个薄 BFF + 一条"一个员工的一天"闭环 + 每个新端点入治理账本**。

## 1. 前置：W8 四项（缺一项则本页只作模板）

- [ ] 项目对象（建议非 CRM、依赖最少：审批 / 工单 / 订单）
- [ ] 用户名单（真实角色：申请人、审批人、审计读者、无权限用户）
- [ ] 人工流程（谁发起、谁批、驳回/转办、异常谁处理）
- [ ] 合规边界（数据范围、留存、脱敏、是否允许 AI 写）

> 12-13 仍无对象：按 12-06 周会降级为"能力包 + 演示"或书面延后 2027-01；不启动底座建设。

## 2. 能力复用矩阵（先覆盖五行）

| 能力 | 现有代码 / 端点（实读） | 部署 | 治理姿态 | 手机侧 | 证据 | 决定 |
|---|---|---|---|---|---|---|
| 流程审批 | `BpmTaskController` `/bpm/task`（`todo-page` L66、`done-page` L85）；`BpmProcessInstanceService`、`BpmOALeaveService` | 是 | `seam`（任务/流程实例/请假） | 待建 BFF | E1；真栈场景未按 current-tip 复跑 | **复用**；BFF 包一层；不建第二流程引擎 |
| 消息通知 | `NotifyMessageController` `/system/notify-message`（`my-page` L57、`update-read` L65、`update-all-read` L73）；`NoticeService` | 是 | `NotifyMessageService`/`NoticeService` = `seam`；`BpmMessageService` = `exempt`（仅出站短信） | 待建 BFF | E1 | **复用**；统一未读/已读；不新建消息表；BPM 短信不并入站内信 |
| 文件与附件 | `OaFileNodeController` `/oa/file-node`（`page` L37、`get` L108、`create` L51、`delete` L99）；`OaFilePermissionController` `/oa/file-permission`；Infra `FileService` | 是 | OA 文件 = `exempt`（自带 ACL，读口 `validateFileNodePermission` 已判层级，收窄口径另定）；Infra 文件 = `seam` | 待建 BFF（上传/预览） | E1 | **复用**；OA ACL + Infra 存储；补"业务对象附件权限"回查；不建独立文件服务 |
| 组织通讯录 | `DeptController` `/system/dept`（`list`、`simple-list` L76）；`PostController` `/system/post`（`simple-list` L84）；`UserController` `/system/user`（`list` L119、`simple-list` L133） | 是 | `exempt`（上游管理面，D4 甲） | 待建 BFF；App-X 已有 `modules/user` | E1；App-X 用户模块有真机验收记录 | **复用**；手机只读通讯录；不把管理端 CRUD 搬上手机 |
| AI 确认 | KeelBase4J Runtime 控制面 `/ai/my/confirmations`；宿主读门 `YudaoAuditReaderWebConfig` | 是（但当前 500） | 运行时门控（确认/执行/审计）；不在这 234 条业务服务账本口径内 | P2，待 BFF | E1；**P0-O 未证**（缺 `mode` 列） | **先修 P0-O**；手机只做只读 + 受控确认；不新增写路径 |

**姿态图例**：`seam` = REST 与工具同享收窄；`tool-only` = 仅工具面收窄；`exempt` = 明确不接（理由 + 复核日期）；`gap` = 未接入已排期。账本：`conformance/governance-coverage.tsv`（234 行：seam 51 / tool-only 5 / exempt 178 / gap 0）。

**矩阵读法：**
- "部署=是"只代表代码在 Server 依赖树，不代表产品级验收。
- `exempt` 不等于"可以给 AI 调用"；若把该能力暴露到工具面，必须重新裁决并登记。
- 手机侧先不追求页面数量；一行能力先做一条最小闭环。

## 3. 验收场景：一个员工的一天

> 目标：不是"页面能开"，而是"同一个人、同一份数据、Web 与 App 读数一致、越权被拒、AI 写恰好一次"。

| # | 动作 | 通过判据 | 证据 |
|---|---|---|---|
| 1 | 登录 + 冷启动 | 真实账号登录；杀进程重开会话保持；401 自动刷新一次成功；refresh 失败回登录页 | 截图/日志 |
| 2 | 打开工作台 | 待办数 = `todo-page.total`；未读数 = `my-page` 未读；Web 与 App 同账号读数一致 | 两端截图 |
| 3 | 处理一条审批 | 详情含业务字段、附件、审批历史；通过/驳回成功；Web 在 5s 内一致；重复提交同任务不产生二次流转（409/幂等） | 两端截图 + 任务状态 |
| 4 | 消息中心 | 未读列表可读；标记已读后未读数同步；全部已读；无权限用户看不到入口，直接访问 403 | 两端截图 |
| 5 | 文件附件 | 从审批详情打开附件并预览；无权限用户直接拿 URL 访问被拒（403/404，不是 200）；跨部门/跨租户不可见 | HTTP 状态 + 截图 |
| 6 | AI 确认 | 手机看到"谁发起、要做什么、影响哪个对象、风险级"；拒绝→无副作用；批准→恰好执行一次；轨迹/证据可读；重复批准不重复执行 | 确认记录 + 副作用行 + 审计行 |
| 7 | 异常与弱网 | 超时/弱网有可读错误 + 重试；403/409 文案明确；重试不产生重复副作用 | 录屏/日志 |
| 8 | 负向验证 | 跨租户、跨部门数据范围、无权限直连 BFF、文件 URL 绕过、幂等键重放——全部被拒且不泄露对象存在性 | 测试输出 |

**证据等级**：作者在真栈跑通 = E3；非作者在干净环境按 recipe 复现 = E4。未跑到的步骤写"未证"，不引用历史读数顶替。

## 4. 现在做 / 有条件做 / 现在不做

### 现在做（与 W8 绑定，4–8 人日量级）

1. 冻结 W8 四项，选定业务对象。
2. 建 `yudao-module-mobile` 薄 BFF：首页聚合、待办列表/详情/动作、消息列表/已读、组织通讯录；只依赖 `*Api`，不碰 DAO；写操作走既有门控 + 幂等键。
3. 每个新端点入 `governance-coverage.tsv`：写 posture；代理写路径必须有 `seam` 或 `tool-only` 理由。
4. 按第 3 节跑"一个员工的一天"，形成 E3 证据；非作者复现一次。
5. 出一页本矩阵的"实读版"：把 E1 更新为 E3/E4，把"待建"更新为端点。

### 有条件做（首个项目明确需要才做）

- 通知适配层：仅当 System Notify + OA Announcement + BPM Message 语义无法映射时。
- 文件"业务对象附件权限"回调：项目出现"附件跟着业务对象走"的需求时。
- 报表只读聚合：复用 FMS/CRM/PMS 统计；不做报表设计器。
- 外部集成：复用 Webhook / API Key / 定时任务；不建 ESB。
- 多公司/多组织：先修 P0-N，再验证 tenant + dept + data_scope。

### 现在不做

- HRM / ERP / WMS / MES / Mall 的默认启用或产品化。
- 三档"标准产品版本"（Enterprise Base / Business Packs）包装。
- App-X 12 个模块齐上；只做 P1 审批 + 消息、P2 AI 确认、P3 按项目取用。
- 第二套流程 / 消息 / 文件 / 报表引擎。

## 5. 先修的边界阻塞（比建 Work Center 更紧急）

| ID | 事实 | 动作 | 触发 / 反例 |
|---|---|---|---|
| P0-N | 新角色 `data_scope` DB 默认 `1`=ALL，行收束关闭 | 首个项目前：新业务角色默认 SELF 或强制显式 scope + 告警 | 无业务角色创建 → 只登记；不修不得宣称多组织数据权限 |
| P0-O | `/ai/my/confirmations` 500（缺 `mode` 列） | 修列 + 门禁走产品面（W12） | 修好前 AI 确认只记"未证" |
| P0-L | 宿主 MCP 开启路径 `permitAll` | 开启前加认证/统一前置 + 负向测试 | 永不开 → 声明边界 |
| P0-P | 4J 业务写与审计行不同事务 | 项目要求强一致审计时另立设计 | 不要求 → 声明边界 |
| P0-M | 4J `claim_settle` 仅枚举无写路径 | 4J 承接外部写或项目要求时补 | 不承接 → 矩阵写"不实现" |

## 6. 反例与停止条件

- 12-13 仍无 W8 对象 → 降级"能力包 + 演示"或延后 2027-01，不启动底座建设。
- 新聚合端点未入账本 → 不上线。
- BFF 直接访问 DAO → 退回，改为依赖 `*Api`。
- 任何"统一"要求迁移既有业务表/合并业务库 → 停止，先裁决（这会变成第二套产品）。
- App-X 无项目开 M7 → 退回维护档，只做维护与文档。

## 7. 证据与基线

- 本页实读：Vue-Pro `d3f50f12`（2026-12-07），App-X `d825f7c9`（2026-12-01）。
- 部署模块：`yudao-server/pom.xml` 排除注释后 11 个（system / infra / member / bpm / pay / crm / ai / ai1 / fms / pms / oa）。
- 治理账本：`conformance/governance-coverage.tsv` 234 条（seam 51 / tool-only 5 / exempt 178 / gap 0）。
- 评估原文基线：Vue-Pro `fd0e450e`（12-02）、App-X `d825f7c9`（12-01）；CI 为时点读数，引用前按 current-tip 复读。
