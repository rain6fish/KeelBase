<!-- SPDX-License-Identifier: Apache-2.0 -->
<template>
  <div>
    <PageHeader :title="t('opAuditTitle')" :subtitle="t('total', { n: total })">
      <el-button @click="onExport">
        <template #icon><AppIcon icon="mdi-download" /></template>
        {{ t('export') }}
      </el-button>
    </PageHeader>

    <el-card shadow="never" class="mb-4">
      <div class="d-flex ga-3 flex-wrap align-center pa-4">
        <el-input
          v-model="userId"
          :placeholder="t('filterByUserId')"
          type="number"
          clearable
          style="max-width: 180px"
        />
        <RangeFilter v-model="range" @update:model-value="onRange" />
        <el-button type="primary" @click="load(1)">
          <template #icon><AppIcon icon="mdi-filter-variant" /></template>
          {{ t('filter') }}
        </el-button>
        <el-button @click="reset">
          <template #icon><AppIcon icon="mdi-refresh" /></template>
          {{ t('reset') }}
        </el-button>
      </div>
    </el-card>

    <AppTable :headers="headers" :items="logs" :loading="loading" :total="total" :items-per-page="limit">
      <template #item.createdAt="{ item }">{{ formatTime(item.createdAt) }}</template>
      <template #item.businessEvent="{ item }">
        <el-tag v-if="item.businessEvent" size="small" effect="plain">{{ item.businessEvent }}</el-tag>
        <span v-else>-</span>
      </template>
      <template #item.feature="{ item }">{{ tFeature(item.featureKey, item.featureFallback) }}</template>
      <template #item.statusCode="{ item }">
        <span :class="(item.statusCode ?? 200) >= 400 ? 'text-error' : ''">{{ item.statusCode ?? '-' }}</span>
      </template>
      <template #item.actions="{ item }">
        <el-button text size="small" @click="toggleExpand(item.id)">
          <AppIcon icon="mdi-chevron-down" />
        </el-button>
      </template>
    </AppTable>

    <AppPagination :page="page" :limit="limit" :total="total" :loading="loading" @update:page="load" />

    <!-- 展开详情 -->
    <el-card v-if="expanded" shadow="never" class="mt-2">
      <template #header>{{ t('statistics') }}</template>
      <div class="d-flex flex-column ga-3">
        <!-- G-1 event-time authorization basis: why this human write was allowed. What the snapshot
             recorded is what is shown; an unparseable snapshot is printed as-is rather than guessed.

             G-1 事件时点授权依据：这次人类写「凭什么允许」。快照里记了什么就显示什么；解析不了就原样
             给出，不猜、也不藏。 -->
        <div v-if="expanded.authorization" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">{{ t('authzBasis') }}</span>
          <div v-if="authzSnapshot" class="d-flex align-center ga-2 flex-wrap text-body-2">
            <el-tag size="small" effect="plain" :type="authzSnapshot.allowed === false ? 'danger' : 'success'">
              {{ authzSnapshot.allowed === false ? t('authzDeny') : t('authzAllow') }}
            </el-tag>
            <span v-if="authzSnapshot.role">{{ t('authzRole') }}={{ authzSnapshot.role }}</span>
            <span v-if="authzSnapshot.basis" class="text-medium-emphasis">
              {{ t('authzBasisKind') }}={{ basisLabel(authzSnapshot.basis) }}
            </span>
          </div>
          <code v-else class="text-caption">{{ expanded.authorization }}</code>
        </div>
        <!-- A-1 字段级变更留痕（业务语言：字段 X 从 A → B） -->
        <div v-if="changes.length" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">{{ t('changesLabel') }}</span>
          <div class="d-flex flex-column ga-1">
            <div v-for="(c, i) in changes" :key="i" class="d-flex ga-1 align-center">
              <code class="text-body-2">{{ c.field }}</code>
              <span class="text-medium-emphasis">→</span>
              <span class="text-body-2 font-weight-medium">{{ c.after }}</span>
              <span v-if="c.before != null" class="text-caption text-medium-emphasis">({{ t('wasLabel') }} {{ c.before }})</span>
            </div>
          </div>
        </div>
        <!-- HS-11: this row's own chain position. `prevHash === null` is genesis, not «unknown» —
             hiding it would make the first row look like it had no chain entry.
             HS-11：这一行自己的链位。`prevHash === null` 是创世，不是「未知」—— 藏掉会让首条看起来
             没有链位。 -->
        <div class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">{{ t('opAuditPrevHash') }}</span>
          <span v-if="expanded.prevHash == null" class="text-body-2 text-medium-emphasis">{{ t('opAuditFirstRow') }}</span>
          <code v-else class="text-caption">{{ expanded.prevHash }}</code>
        </div>
        <div class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">{{ t('opAuditHash') }}</span>
          <code class="text-caption">{{ expanded.hash ?? '—' }}</code>
          <el-tag v-if="brokenIds.has(expanded.id)" size="small" type="danger" effect="plain">{{ t('opAuditBroken') }}</el-tag>
        </div>
        <!-- L3 技术详情：请求体折叠（业务化原则：技术信息点击详情再查看） -->
        <div v-if="expanded.requestBody" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">requestBody</span>
          <pre class="text-body-2 ma-0">{{ prettyJson(expanded.requestBody) }}</pre>
        </div>
        <!-- AU-3（§22.19 归因层）：访客标识——共享演示账号（alex）下区分不同访客 -->
        <div v-if="expanded.guestId" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">{{ t('guestCol') }}</span>
          <span class="text-body-2">{{ expanded.guestId }}</span>
        </div>
        <div v-if="expanded.ip" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">IP</span>
          <span class="text-body-2">{{ expanded.ip }}</span>
        </div>
        <div v-if="expanded.userAgent" class="d-flex ga-2">
          <span class="text-body-2 text-medium-emphasis" style="min-width: 100px">User-Agent</span>
          <span class="text-body-2">{{ expanded.userAgent }}</span>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/PageHeader.vue'
import AppTable from '@/components/AppTable.vue'
import AppPagination from '@/components/AppPagination.vue'
import RangeFilter from '@/components/RangeFilter.vue'
import { useSnackbarStore } from '@/stores/snackbar'
import { auditApi } from '@/api/audit'
import { tFeature } from '@/i18n'
import { downloadCsv } from '@/utils/csv'
import { formatTime } from '@/utils/format'
import type { OperationAuditLog } from '@/types/admin'
import type { ChainVerifyResult } from '@/types/audit'

const { t } = useI18n()
const snackbar = useSnackbarStore()

const logs = ref<OperationAuditLog[]>([])
const total = ref(0)
const page = ref(1)
const limit = 20
const loading = ref(false)
const userId = ref('')
const range = ref('all')
const since = ref<string | undefined>(undefined)
const expanded = ref<OperationAuditLog | null>(null)
const chain = ref<ChainVerifyResult | null>(null)
const brokenIds = computed(() => new Set((chain.value?.chain ?? []).filter((n) => n.broken).map((n) => n.id)))

const headers = computed(() => [
  { key: 'createdAt', title: t('timeCol') },
  { key: 'username', title: t('userCol') },
  { key: 'method', title: t('methodCol') },
  { key: 'businessEvent', title: t('businessEventCol') },
  { key: 'feature', title: t('featureCol') },
  { key: 'path', title: t('pathCol') },
  { key: 'statusCode', title: t('statusCol') },
  { key: 'actions', title: '' },
])

/** A-1 字段级变更留痕：解析 changes JSON 为 [{ field, before, after }] */
const changes = computed<Array<{ field: string; before: string | null; after: string }>>(() => {
  if (!expanded.value?.changes) return []
  try {
    const parsed = JSON.parse(expanded.value.changes)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
})

/**
 * G-1 authorization snapshot (`{allowed, role, basis, feature, statusCode}`). Returns null when it is
 * not an object, and the template then prints the raw string rather than swallowing it.
 *
 * G-1 授权依据快照：解析不出对象返回 null —— 由模板原样显示那一串，而不是吞掉它。
 */
const authzSnapshot = computed<{ allowed?: boolean; role?: string | null; basis?: string | null } | null>(() => {
  const raw = expanded.value?.authorization
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
})

/**
 * The two known bases are translated; every other identifier is printed **as-is** rather than given a
 * prettier-sounding name it does not have.
 *
 * 两条已知依据翻成人话；其余标识符**原样**给出（不编一个更好听的说法）。
 */
function basisLabel(basis: string): string {
  const map: Record<string, string> = {
    'casl:manage-all': t('authzBasisAdmin'),
    'casl:own-scope(handler-enforced)': t('authzBasisOwn'),
  }
  return map[basis] ?? basis
}

async function load(p = 1) {
  loading.value = true
  try {
    const res = await auditApi.opLogs(p, limit, userId.value || undefined, since.value)
    logs.value = res.items
    total.value = res.total
    page.value = p
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadOpAuditFailed'))
  } finally {
    loading.value = false
  }
}

function onRange(key: string, s?: string) {
  range.value = key
  since.value = s
}
function reset() {
  userId.value = ''
  range.value = 'all'
  since.value = undefined
  load(1)
}
/**
 * Ask the whole-chain verifier once, on the first expand. The verifier walks the table, so it is not
 * called on page load; a failed call leaves the rows readable and simply omits the break tag.
 *
 * 首次展开时问一次整链校验器。它会扫全表，故不在页面加载时调用；调用失败时行仍可读，只是不标断点。
 */
async function ensureChain() {
  if (chain.value) return
  try {
    chain.value = await auditApi.opVerify()
  } catch {
    // The row's own prevHash/hash still answer «where is this row on the chain»; only the break
    // verdict is unavailable.
    // 行自己的 prevHash/hash 仍能回答「这一行在链上哪里」；缺的只是断链结论。
  }
}
function toggleExpand(id: number) {
  const log = logs.value.find((l) => l.id === id)
  const next = expanded.value?.id === id ? null : (log ?? null)
  expanded.value = next
  if (next) void ensureChain()
}
function prettyJson(s?: string | null): string {
  if (!s) return '-'
  try {
    return JSON.stringify(JSON.parse(s), null, 2)
  } catch {
    return s
  }
}

function onExport() {
  downloadCsv(
    'op-audit',
    [t('timeCol'), t('userCol'), t('methodCol'), t('featureCol'), t('pathCol'), t('statusCol')],
    logs.value.map((l) => [
      formatTime(l.createdAt),
      l.username || l.userId || '',
      l.method,
      tFeature(l.featureKey, l.featureFallback),
      l.path,
      l.statusCode ?? '',
    ]),
  )
  snackbar.success(t('exportDone'))
}

onMounted(() => load(1))
</script>
