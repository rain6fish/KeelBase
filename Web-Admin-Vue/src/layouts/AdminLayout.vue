<!-- SPDX-License-Identifier: Apache-2.0 -->
<template>
  <el-container class="admin-shell">
    <el-aside :width="rail ? '64px' : '240px'" class="admin-aside">
      <div class="brand-item px-3">
        <div class="d-flex align-center ga-2">
          <AppLogo :size="26" />
          <span v-if="!rail" class="text-h6 font-weight-bold">{{ t('appName') }}</span>
        </div>
      </div>

      <div ref="adminNavRef" class="admin-nav" @mouseenter="flashAdminScroll" @scroll.passive="flashAdminScroll">
        <el-menu
          :key="activeGroup"
          :default-active="activeMenu"
          :default-openeds="defaultOpeneds"
          :collapse="rail"
          :collapse-transition="false"
          class="el-menu-nav"
        >
          <el-menu-item v-if="showOverview" index="/" @click="go('/')">
            <AppIcon icon="mdi-view-dashboard-outline" />
            <template #title>{{ t('overview') }}</template>
          </el-menu-item>

          <!-- P0-1 评审路径：admin 控制台壳内一次点击直达 Trust 之旅（六场景/轨迹/治理详情已对 admin 放开） -->
          <el-menu-item v-if="showOverview" index="/workbench/trust-sandbox" @click="go('/workbench/trust-sandbox')">
            <AppIcon icon="mdi-rocket-launch-outline" />
            <template #title>{{ t('trustJourneyNav') }}</template>
          </el-menu-item>

          <!-- Materio 式二级可折叠菜单：一级分组（图标+标题，可展开/折叠），二级子项；组内有激活子项时一级显示浅色 -->
          <el-sub-menu v-for="group in navGroups" :key="group.label" :index="group.label" :class="{ 'is-active-group': group.label === activeGroup }">
            <template #title>
              <AppIcon :icon="group.icon" />
              <span>{{ group.label }}</span>
            </template>
            <el-menu-item
              v-for="item in group.items"
              :key="item.to"
              :index="item.to"
              @click="go(item.to)"
            >
              <AppIcon :icon="item.icon" />
              <template #title>{{ item.label }}</template>
            </el-menu-item>
          </el-sub-menu>
        </el-menu>
      </div>
    </el-aside>

    <el-container class="admin-main">
      <el-header class="admin-topbar d-flex align-center ga-3">
        <el-button circle @click="toggleRail">
          <AppIcon :icon="rail ? 'mdi-menu-open' : 'mdi-menu'" />
        </el-button>
        <el-breadcrumb separator="/" class="flex-grow-1">
          <el-breadcrumb-item v-for="b in breadcrumbs" :key="b.title">{{ b.title }}</el-breadcrumb-item>
        </el-breadcrumb>
        <!-- AI 助手：管理员=系统助手，普通用户=本人数据作用域助手（抽屉内按角色分流） -->
        <el-button class="ai-btn" @click="aiDrawerOpen = true">
          <template #icon><AppIcon icon="mdi-robot-happy-outline" size="18" /></template>
          AI
        </el-button>
        <ThemeSwitcher />
        <LangToggle />
        <el-dropdown trigger="click" @command="onUserCommand">
          <span class="d-flex align-center ga-1 user-menu" tabindex="0">
            <el-avatar :size="26" class="admin-avatar">{{ (auth.user?.username || 'U')[0].toUpperCase() }}</el-avatar>
            <span class="text-body-2 text-medium-emphasis">{{ auth.user?.username || '' }}</span>
            <AppIcon icon="mdi-chevron-down" size="14" />
          </span>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item disabled>
                <span class="text-caption">{{ t('role') }}：{{ auth.user?.role || '-' }}</span>
              </el-dropdown-item>
              <el-dropdown-item divided command="switch-surface">
                <AppIcon icon="mdi-swap-horizontal" size="14" />
                {{ isUserSurface ? t('switchToAdmin') : t('switchToUserConsole') }}
              </el-dropdown-item>
              <el-dropdown-item divided command="logout">
                <AppIcon icon="mdi-logout" size="14" />
                {{ t('logout') }}
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </el-header>

      <el-main class="v-content-pad">
        <router-view />
      </el-main>
    </el-container>

    <AiAssistantDrawer v-model="aiDrawerOpen" />
  </el-container>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useCapabilitiesStore } from '@/stores/capabilities'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import LangToggle from '@/components/LangToggle.vue'
import AiAssistantDrawer from '@/components/AiAssistantDrawer.vue'
import AppLogo from '@/components/AppLogo.vue'
import type { Permission } from '@/constants/permissions'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const auth = useAuthStore()
// MOD-4：按 capabilities 隐藏未启用业务模块的导航入口
const caps = useCapabilitiesStore()
caps.load()

const rail = ref(false)
const aiDrawerOpen = ref(false)
function toggleRail() {
  rail.value = !rail.value
}

// 菜单滚动条：浏览器原生（拖动灵敏丝滑），滑块平时隐藏，鼠标滑过/滚动时显示 1.6s 后隐藏
const adminNavRef = ref<HTMLElement | null>(null)
let scrollFlashTimer: number | undefined
function flashAdminScroll() {
  adminNavRef.value?.classList.add('scroll-flash')
  clearTimeout(scrollFlashTimer)
  scrollFlashTimer = window.setTimeout(() => adminNavRef.value?.classList.remove('scroll-flash'), 1600)
}

function go(path: string) {
  router.push(path)
}

async function onLogout() {
  await auth.logout()
  router.replace('/login')
}

/** 右上角用户菜单：切换管理端/用户端（独立构建 /admin/ 与 /user/，token 共享同 localStorage key，跳转保持登录）或登出 */
function onUserCommand(cmd: string) {
  if (cmd === 'switch-surface') {
    const target = isUserSurface ? '/admin/' : '/user/'
    // 目标独立构建可能未部署（dev 默认 base /admin/，无 /user/ 产物）：跳转前检测，避免裸 404
    fetch(target, { method: 'HEAD' })
      .then((res) => {
        if (res.ok) window.location.assign(target)
        else ElMessage.warning(t('surfaceNotDeployed'))
      })
      .catch(() => window.location.assign(target)) // 检测异常（CORS 等）仍尝试跳转
  } else if (cmd === 'logout') {
    void onLogout()
  }
}

const activeMenu = computed(() => route.path)

const breadcrumbs = computed(() => {
  const metaTitle = route.meta?.title as string | undefined
  return [
    { title: t('appName') },
    ...(metaTitle ? [{ title: t(metaTitle) }] : []),
  ]
})

/**
 * 菜单项可见性（WEB-FRONT-2）：模块启用 &&（路由声明了 `meta.permission` 时）能力清单放行。
 * 关键：菜单与路由共用 routes.ts 的同一处声明——不再各写一份（旧实现菜单从不看 meta.roles，两者已经背离）。
 * 清单不可用时不隐藏（服务端仍逐请求裁决，隐藏 ≠ 越权）。
 */
function menuItemVisible(item: { name?: string; module?: string }): boolean {
  if (item.module && !caps.isModuleEnabled(item.module)) return false
  const perm = item.name
    ? (router.resolve({ name: item.name }).meta.permission as Permission | undefined)
    : undefined
  if (!perm || !auth.permissions) return true
  return auth.hasPermission(perm)
}

// 工作台（应用侧）导航：普通企业用户；WEB-FRONT-3 子页在此追加
const workspaceNavGroups = computed(() => [
  {
    label: t('navWorkbench'),
    icon: 'mdi-apps',
    items: [
      { name: 'workbench-ai', to: '/workbench/ai', icon: 'mdi-robot-happy-outline', label: t('aiAssistant') },
      { name: 'workbench-home', to: '/workbench', icon: 'mdi-home-outline', label: t('navWorkbench') },
    ],
  },
  {
    label: t('navMy'),
    icon: 'mdi-account-circle-outline',
    items: [
      { name: 'workbench-events', to: '/workbench/events', icon: 'mdi-calendar-blank-outline', label: t('workbenchMyEvents'), module: 'events' },
      { name: 'workbench-todos', to: '/workbench/todos', icon: 'mdi-checkbox-marked-circle-outline', label: t('workbenchMyTodos'), module: 'todos' },
      { name: 'workbench-notifications', to: '/workbench/notifications', icon: 'mdi-bell-outline', label: t('workbenchNotifications') },
      { name: 'workbench-my-access', to: '/workbench/my-access', icon: 'mdi-shield-account-outline', label: t('navMyAccess') },
      { name: 'workbench-ai-trace', to: '/workbench/ai-trace', icon: 'mdi-robot-outline', label: t('aiTraceTitle') },
      { name: 'workbench-trust-sandbox', to: '/workbench/trust-sandbox', icon: 'mdi-flask-outline', label: t('trustSandboxTitle') },
      { name: 'workbench-my-ai-actions', to: '/workbench/my-ai-actions', icon: 'mdi-creation-outline', label: t('aiCenterTitle') },
      { name: 'workbench-org', to: '/workbench/org', icon: 'mdi-account-group-outline', label: t('workbenchOrgDir'), module: 'org' },
      { name: 'workbench-crm-dashboard', to: '/workbench/crm-dashboard', icon: 'mdi-chart-box-outline', label: t('aiIntelligence'), module: 'crm' },
      { name: 'workbench-crm', to: '/workbench/crm', icon: 'mdi-account-star-outline', label: t('crmTitle'), module: 'crm' },
      { name: 'workbench-pm', to: '/workbench/pm', icon: 'mdi-briefcase-outline', label: t('pmTitle'), module: 'pm' },
      { name: 'workbench-my-requests', to: '/workbench/my-requests', icon: 'mdi-check-decagram-outline', label: t('apTitle'), module: 'approval' },
      { name: 'workbench-flows', to: '/workbench/flows', icon: 'mdi-lan-outline', label: t('workbenchFlows') },
    ].filter(menuItemVisible),
  },
])

// 控制台（管理侧）导航：对齐旧 NAV_GROUPS；P3 新增页面在对应组追加
// MOD-4：带 module 的业务模块页按 capabilities 过滤隐藏
const consoleNavGroups = computed(() => [
  {
    label: t('navData'),
    icon: 'mdi-folder-multiple-outline',
    items: [
      { name: 'users', to: '/users', icon: 'mdi-account-group-outline', label: t('navUsers') },
      { name: 'org', to: '/org', icon: 'mdi-sitemap', label: t('navOrg'), module: 'org' },
      { name: 'events', to: '/events', icon: 'mdi-calendar-blank-outline', label: t('navEvents'), module: 'events' },
      { name: 'knowledge', to: '/knowledge', icon: 'mdi-book-open-variant', label: t('navKnowledge') },
      { name: 'notifications', to: '/notifications', icon: 'mdi-bullhorn-outline', label: t('navNotifications') },
      { name: 'trash', to: '/trash', icon: 'mdi-delete-outline', label: t('navTrash') },
      { name: 'data-import', to: '/data-import', icon: 'mdi-upload-multiple', label: t('navDataImport') },
      { name: 'site_visit_requests', to: '/site_visit_requests', icon: 'mdi-database-outline', label: t('navSiteVisitRequests') },
      { name: 'leave_requests', to: '/leave_requests', icon: 'mdi-database-outline', label: t('navLeaveRequests') },
      { name: 'inventory_movements', to: '/inventory_movements', icon: 'mdi-database-outline', label: t('navInventoryMovements') },
      { name: 'asset_loans', to: '/asset_loans', icon: 'mdi-database-outline', label: t('navAssetLoans') },
      { name: 'points_ledgers', to: '/points_ledgers', icon: 'mdi-database-outline', label: t('navPointsLedgers') },
      { name: 'point_records', to: '/point_records', icon: 'mdi-database-outline', label: t('navPointRecords') },
      { name: 'posts', to: '/posts', icon: 'mdi-database-outline', label: t('navPosts') },
      { name: 'books', to: '/books', icon: 'mdi-database-outline', label: t('navBooks') },
      { name: 'reports', to: '/reports', icon: 'mdi-database-outline', label: t('navReports') },
      { name: 'followup_plans', to: '/followup_plans', icon: 'mdi-database-outline', label: t('navFollowupPlans') },
      { name: 'contracts', to: '/contracts', icon: 'mdi-database-outline', label: t('navContracts'), module: 'contracts' },
      { name: 'suppliers', to: '/suppliers', icon: 'mdi-database-outline', label: t('navSuppliers'), module: 'suppliers' },
      { name: 'tags', to: '/tags', icon: 'mdi-database-outline', label: t('navTags'), module: 'tags' },
      { name: 'notes', to: '/notes', icon: 'mdi-database-outline', label: t('navNotes'), module: 'notes' },
    ].filter(menuItemVisible),
  },
  {
    label: t('navGuard'),
    icon: 'mdi-shield-check',
    items: [
      { name: 'guard-overview', to: '/guard-overview', icon: 'mdi-shield-home-outline', label: t('navGuardOverview') },
      { name: 'risk', to: '/risk', icon: 'mdi-shield-alert-outline', label: t('navRisk') },
      { name: 'agent-registry', to: '/agent-registry', icon: 'mdi-robot-outline', label: t('navAgents') },
      { name: 'policy-center', to: '/policy-center', icon: 'mdi-shield-key-outline', label: t('navPolicyCenter') },
      { name: 'security-review', to: '/security-review', icon: 'mdi-shield-search-outline', label: t('navSecurityReview') },
      { name: 'security-showcase', to: '/security-showcase', icon: 'mdi-shield-star-outline', label: t('navSecurityShowcase') },
      { name: 'ai-approvals', to: '/ai-approvals', icon: 'mdi-shield-check-outline', label: t('navAiApprovals') },
      { name: 'audit', to: '/audit', icon: 'mdi-history', label: t('navAiAudit') },
      { name: 'op-audit', to: '/op-audit', icon: 'mdi-clipboard-text-outline', label: t('navOpAudit') },
      { name: 'ai-timeline', to: '/ai-timeline', icon: 'mdi-timeline-clock-outline', label: t('navAiTimeline') },
      { name: 'ai-tools', to: '/ai-tools', icon: 'mdi-tools', label: t('navAiTools') },
      { name: 'ai-eval', to: '/ai-eval', icon: 'mdi-flask-outline', label: t('navAiEval') },
      { name: 'ai-behavior', to: '/ai-behavior', icon: 'mdi-shield-alert', label: t('navAiBehavior') },
      { name: 'mcp', to: '/mcp', icon: 'mdi-connection', label: t('navMcp') },
    ],
  },
  {
    label: t('navMonitor'),
    icon: 'mdi-heart-pulse',
    items: [
      { name: 'monitor', to: '/monitor', icon: 'mdi-heart-pulse', label: t('navMonitorCenter') },
      { name: 'ops', to: '/ops', icon: 'mdi-wrench-outline', label: t('navOps') },
      { name: 'sessions', to: '/sessions', icon: 'mdi-monitor-cellphone', label: t('navSessions') },
      { name: 'analytics', to: '/analytics', icon: 'mdi-chart-areaspline', label: t('navAnalytics') },
    ],
  },
  {
    label: t('navSystem'),
    icon: 'mdi-cog-outline',
    items: [
      { name: 'system-ai-assistant', to: '/system-ai-assistant', icon: 'mdi-robot-outline', label: t('navSystemAssistant') },
      { name: 'observability', to: '/observability', icon: 'mdi-lan', label: t('navObservability') },
      { name: 'system', to: '/system', icon: 'mdi-cog-outline', label: t('navSystemInfo') },
      { name: 'permissions', to: '/permissions', icon: 'mdi-shield-account-outline', label: t('navPermissions') },
      { name: 'templates', to: '/templates', icon: 'mdi-view-grid-plus-outline', label: t('navTemplates') },
    ],
  },
])

// user 构建（/user/）没有控制台路由，任何角色都只显示工作台菜单
const isUserSurface = import.meta.env.MODE === 'user'
const showOverview = computed(() => !isUserSurface && auth.isAdmin)
// Audit reader (AW-2): the nav lists only what it can actually reach — an entry that 403s on click is
// worse than no entry. This allowlist moves with `routes.ts` and the backend gate; the four governance
// read pages are `/policy-center` (policy + history), `/ai-tools` (tool inventory), `/ai-approvals`
// (the queue's two read halves) and `/op-audit` (the operations audit, opened by N3).
// 审计读者（AW-2）：导航只列它**真的到得了**的那几页 —— 列一个点开就 403 的入口，比不列更糟。
// 允许集与 `routes.ts` 的 `AUDITOR_PAGES` 及后端判据三处同步；四个治理读页是 `/policy-center`
// （策略与历史）、`/ai-tools`（工具清单）、`/ai-approvals`（队列的两半读侧）与 `/op-audit`
// （操作审计，N3 放开）。
const AUDITOR_NAV = new Set(['/audit', '/policy-center', '/ai-tools', '/ai-approvals', '/op-audit'])
const auditorNavGroups = computed(() =>
  consoleNavGroups.value
    .map((g) => ({ ...g, items: g.items.filter((i) => AUDITOR_NAV.has(i.to)) }))
    .filter((g) => g.items.length > 0),
)
const navGroups = computed(() => {
  if (isUserSurface) return workspaceNavGroups.value
  if (auth.isAuditor) return auditorNavGroups.value
  return auth.isAdmin ? consoleNavGroups.value : workspaceNavGroups.value
})
// 默认展开当前路由所在的一级分组（Materio 式二级菜单）
const defaultOpeneds = computed(() => {
  const active = navGroups.value.find((g) => g.items.some((i) => route.path.startsWith(i.to) && i.to !== '/'))
  return active ? [active.label] : []
})
// 当前激活路由所属的一级分组（其标题显示浅色底，表示该组有激活子项）
const activeGroup = computed(
  () =>
    navGroups.value.find((g) => g.items.some((i) => route.path.startsWith(i.to) && i.to !== '/'))?.label ?? '',
)
</script>

<style scoped>
.admin-shell {
  height: 100vh;
}
.admin-aside {
  display: flex;
  flex-direction: column;
  /* 与内容区同底色（浅灰），整页一体；菜单激活项/卡片作为悬浮元素 */
  background: var(--el-bg-color-page);
  border-right: none;
  transition: width 0.2s;
  overflow: hidden;
}
.brand-item {
  height: 56px;
  display: flex;
  align-items: center;
}
.admin-nav {
  flex: 1;
  overflow-y: auto;
  /* 自定义滚动条滑块定位参照 */
  position: relative;
}
.el-menu-nav {
  border-right: none;
  width: 100%;
  /* 菜单底色与侧边栏/整体一致（浅灰），由激活项/悬停色块提供悬浮感 */
  background: transparent;
  --el-menu-bg-color: transparent;
  /* 右侧留出滑块空隙（16px），自定义滚动条不覆盖菜单项，避免误点/误选 */
  padding-right: 16px;
}
.nav-group-label {
  padding: 8px 16px 4px;
}
.admin-main {
  min-width: 0;
}
.admin-topbar {
  /* 与内容区同底色（浅灰），一体；不压阴影 */
  background: var(--el-bg-color-page);
  box-shadow: none;
}
/* 登录名左侧头像 */
.admin-avatar {
  background: var(--el-color-primary);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  flex-shrink: 0;
}
</style>
