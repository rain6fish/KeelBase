// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 运行时版本：**单一真源 = package.json**（发版 bump 只需改包版本，不需再"五处同步"）。
 *
 * 历史（2026-09-11 修）：`latestVersion` 曾手写在下方常量里、靠发版时的人工纪律同步——1.0.7 / 1.0.8
 * 两次 bump 均漏更新此处，于是 `GET /app/version`（PL-5 更新决策）、管理台「应用版本」行、AI 评测
 * 与系统 AI 上下文全部对外显示 **1.0.6**（落后两个已发布版本）。改为读 package.json 后结构上不可能再漂
 * （`src/app-version/` 与 `dist/app-version/` 到包根的相对深度一致，同一路径两种运行方式都成立）。
 */
function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Current product version — the **single read point**. The release notes below are keyed by it too,
 *  so the two can never disagree by reading the manifest twice.
 *  当前产品版本 —— **唯一读取点**；下面的更新要点也按它索引，两处不会因各读一次而漂。 */
const PRODUCT_VERSION = readPackageVersion();

/**
 * Release notes keyed by version — the "what's new" the upgrade prompt shows the user.
 *
 * **Why keyed by version**: this used to be a flat array replaced by hand at release time. Both the
 * 1.0.10 and 1.0.11 releases forgot to replace it, so the upgrade prompt kept advertising **1.0.9**
 * features — the same shape of accident as the `latestVersion` one above, only this time the stale
 * part was the prose. With a map, a version that has no entry yields an **empty list** (an honest
 * "no notes"), and an old version's notes can never be presented as the current release's. A unit
 * test pins "the current product version has an entry", so bumping the version without writing notes
 * turns red immediately (see `app-version.service.spec.ts`).
 *
 * Only versions still in service are kept: older notes live in `CHANGELOG.md` (the authoritative
 * history), and unreachable data is dead weight here.
 *
 * 按版本索引的对外更新要点（PL-5 升级提示里给用户看的「这版有什么」）。
 *
 * **为什么按版本索引**：原先是**一个平铺数组**、靠发版时人工替换 —— 1.0.10 与 1.0.11 两次发版都忘了，
 * 于是升级提示一直在讲 **1.0.9** 的功能（与上面 `latestVersion` 那起事故同型，只是漏的是文案）。
 * 改成 map 后：当前版本没有条目 → 返回**空列表**（诚实地「没有要点」），**绝不会把旧版要点当新版展示**。
 * 配套单测卡住「产品版本在 map 里没有条目」，bump 了版本却没写要点会立刻变红。
 *
 * 只保留**当前仍在服务**的版本；更早的要点由 `CHANGELOG.md` 承载（权威历史），此处不留不可达的旧数据。
 */
const RELEASE_NOTES: Record<string, readonly string[]> = {
  // 1.5.2 opens after v1.5.1; the visible change is that the version the app reports matches its tag.
  // 1.5.2 在 v1.5.1 之后开线；用户可见的变化是应用内报告的产品版本与发布 tag 一致。
  '1.5.2': ['版本标识修正：应用内显示的产品版本与发布 tag 一致'],
  // 1.5.0 records what a lookup's answer was based on, states what a claim could not have seen, and
  // gives a release its own decision.
  // 1.5.0 记下查询答案基于什么、写明占位看不到什么，并让释放留下自己的决定。
  '1.5.0': [
    '每条目标状态查询记下「种类」：按当前对象存储作答记 current_state，按自身受理记录作答记 receipt，缺值一律读作 unknown',
    '查询历史写明它看不到什么：盲区是首问之前那段还是尚无读数时的整段占位，持续多少秒，以及计划里的预期首问等待',
    '目标驱动的释放留下自己的决定行；释放行在链外保留最近三次读数，并随审计行透出',
    '释放绑定审阅者当时看到的视图；账本此后变动则以 stale_view 拒绝，拒绝本身也写成一条审计行',
    '待裁队列拆成读数新鲜度与决策年龄两只时钟，两只都只升级、从不释放占位',
    '覆盖声明以本次占位为起点：重占位前的旧读数作为证据保留，计入 readingsBeforeClaim，不再读作本次的首个采样',
    'Postgres 上审计范围改按文本比较用户 id；一行对账失败不再废掉整趟；镜像冒烟作业先拉取再测试',
  ],
  // 1.4.2 closes the model-facing paths and restores webhook delivery.
  // 1.4.2 补齐喂给模型的路径，并恢复 Webhook 投递。
  '1.4.2': [
    '子代理与 plan 汇总路径现在和主对话路径一样，工具结果先脱敏、再截断后才交给模型',
    '无法解析的输入不再被原样放行：能打码就打码，无法定界时整篇隐去',
    'Webhook 投递恢复：事件、待办、反馈三类订阅重新投递',
  ],
  // 1.4.1 is a patch release: every entry below is a fix to something v1.4.0 shipped, not a new capability.
  // 1.4.1 是补丁版：下面每一条都是对 v1.4.0 已发布内容的修复，不是新能力。
  '1.4.1': [
    '留存正文与喂给模型的工具面收口：姓名/简介/地址在留存副本里按字段名打码，工具可见面同时遵守特性开关与邮箱验证',
    '超长工具结果不再拖住回答：邮箱脱敏改为线性扫描，256 KB 单行从约 56 秒降到毫秒级',
    '管理台留存正文面板补齐 capped 与未留存两种状态的说明，错误句跟随语言切换',
  ],
  // The 1.4.0 release recuts 1.3.2: that release commit (bca61ff0) bumped package.json and CHANGELOG
  // but missed this version-keyed map, and the unit test turned red as soon as main was merged — which
  // is exactly what that test exists to catch: release notes cannot go missing silently.
  // 1.4.0 是 1.3.2 的改记发布：1.3.2 的发布提交（bca61ff0）bump 了 package.json 与 CHANGELOG，却漏了这张
  // 按版本索引的表 —— 合并最新 main 后 `app-version.service.spec` 立刻转红，正是该测试存在的理由：发版要点不能静默缺失。
  '1.4.0': [
    '被截断的工具结果正文在链外留存，可按审计行读回；过期只清正文，哈希与大小仍在',
    '单容器镜像不再内置密钥：缺密钥直接失败，而不是带着一个公开可读的默认值启动',
    'Webhook 投递按事件归属收窄，不再跨租户触达订阅者',
    '截断后的工具结果仍是合法 JSON，并在回注模型前脱敏',
    '审计对象检索写明口径，并标注旧运行时代不回的行',
    'AI Approval 对外改称 My Requests，旧路由保留为兼容别名',
    '喂给模型的工具面按调用主体收窄',
  ],
  '1.3.1': [
    '审计证据根不再把整张审计表交给读者；证据包导出恢复管理员专属',
    '操作审计的列表与统计带上读者的组织范围',
    '按 id 判范围与列表问同一个成员关系，多组织用户不再「列表里有、点进去 404」',
    'R4 与离线裁决把审计行挂到写占位，并写机器可读的参数列',
    '请假创建一律 pending，审批状态只有管理员能改；Flutter 表单与 AI 工具都没有这条通道',
    'Taro 请假/进销存两个垂直模板的表单按服务端必填项采集，「添加」不再必然 400',
    '治理 import 棘轮改为语句级扫描，折行的 import 不再被静默放行',
    '每个有序读在响应信封里声明它实际用的顺序；日志列表以 id 决序',
  ],
  '1.3.0': [
    '审计行与写占位双向挂链，并给出可达性读数：哪些审计行查得到它的那次写入，查不到的有多少',
    '解释面指向真正放行的那次授权，重试后的写入不再把前一次的批准人报成这一次的',
    '被扣下的 MCP 调用留下可裁决的凭据；没发生的调用不再被记成失败，参数单独成一列',
    '读数仪器：七类动作的审计/生命周期读数一条命令复跑，每夜在 CI 里跑、只告警',
    '审计读者按字段白名单与组织/期间范围取行，操作审计页进入其导航',
    '契约钉到 v1.16.0；管理台新增首次信任配置向导与 AI 执行轨迹图',
  ],
  '1.2.0': [
    '授权成为可见的面：能力清单、决策依据、数据权限边界视图',
    '一次 AI 动作一条时间线、一个状态；审计行带上结局',
    '拒绝自带「为什么 + 下一步」，按请求语言本地化',
    '第一份从业务规格端到端交付的模块（asset_loans）',
    '生成模块带生成的前端与受范围约束的身份守卫',
    'S3 对象改为私有，取用走有时效的 presigned URL',
  ],
  '1.1.0': [
    '撤销更诚实：动作只完成了一部分时不再说「已完成」；卡住的补偿可被人认领，并记下是谁认领的',
    '写入台账：每次写入先认领一次，可指回它自己那行审计与是谁授权了它',
    '确认执行轴：批准了但没跑成的动作，在控制台可见、可重试',
    '协议扩充：字段可以是小数、可以引用另一个模块、可以声明为个人数据；模块附件独立成表',
    '移动端界面文案全面双语（工具名、页面弹层、兜底标题等）',
    '更快：nginx 启用 brotli、CanvasKit 的 wasm 压缩、中文字体改为 woff2 子集',
  ],
  '1.0.11': [
    '业务级补偿：确认卡说明「将动到什么、事后能不能收回」，一个业务动作的多表副作用可一次补偿',
    '访客标识：共用同一账号的演示访客，在审计轨迹上也能区分',
    '审计行可下钻到它来自的那次对话（先给结构，正文须再显式请求）',
    '证据包支持国密 SM2 签名，且不使旧包失效',
    'AI 异常行为基线：对异常行为告警但不阻断',
    '「等我处理」中心：待确认的写操作可在对话之外裁决',
  ],
  '1.0.10': [
    '通用数据范围 + 角色数据范围配置化（改配置即生效）',
    '审计归因层：真实客户端 IP 与入口来源可追溯',
    '证据交付物：离线自包含 HTML 报告（单动作 / 期间 / 人读决策说明）',
    'wire 契约收口：CASL 决策、审计查询行、数据范围、MCP 投影等入契约',
  ],
};

/**
 * 应用版本元数据。
 * `latestVersion` 自动取自 package.json（不可手写）；`changelog` 按当前版本自动取（不可手写）；
 * 需强制升级时提升 minRequiredVersion。
 */
export const APP_VERSION = {
  latestVersion: PRODUCT_VERSION,
  minRequiredVersion: '1.0.0',
  updateUrl: 'https://example.com/download',
  changelog: RELEASE_NOTES[PRODUCT_VERSION] ?? [],
};

export type AppVersionInfo = {
  latestVersion: string;
  minRequiredVersion: string;
  updateUrl: string;
  changelog: readonly string[];
};
