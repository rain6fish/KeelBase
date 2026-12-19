<!-- SPDX-License-Identifier: Apache-2.0 -->
<template>
  <div>
    <PageHeader :title="t('shareLandingTitle')" />
    <el-card v-if="loading" shadow="never">
      <el-skeleton :rows="3" animated />
      <p class="mt-3 text-body-2">{{ t('shareLoading') }}</p>
    </el-card>

    <el-result
      v-else-if="failure"
      status="warning"
      :title="t('shareUnavailable')"
      :sub-title="t('shareUnavailableHint')"
    >
      <template #extra>
        <el-button @click="goHome">{{ t('shareBack') }}</el-button>
      </template>
    </el-result>

    <el-result
      v-else-if="resolved"
      status="success"
      :title="resolved.title"
      :sub-title="t('shareReady')"
    >
      <template #extra>
        <el-button type="primary" @click="open">{{ t('shareOpen') }}</el-button>
      </template>
    </el-result>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/PageHeader.vue'
import { shareApi, type ResolvedShare } from '@/api/share'

// The token itself proves only "you were invited". The server re-runs CASL/row scope for this
// visitor; any failure renders the same neutral page, so the link cannot enumerate objects.
// token 只证明「你被邀请来」；服务端为该访问者重跑 CASL/行级范围，任何失败都渲染同一中性页，
// 链接不能用来枚举对象。
const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const loading = ref(true)
const failure = ref(false)
const resolved = ref<ResolvedShare | null>(null)

onMounted(async () => {
  try {
    resolved.value = await shareApi.resolve(String(route.params.token ?? ''))
  } catch {
    failure.value = true
  } finally {
    loading.value = false
  }
})

function open() {
  if (resolved.value) router.push(resolved.value.route)
}

function goHome() {
  router.push('/workbench')
}
</script>
