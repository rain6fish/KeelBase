<!-- SPDX-License-Identifier: Apache-2.0 -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/PageHeader.vue'
import AppTable from '@/components/AppTable.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useSnackbarStore } from '@/stores/snackbar'
import { site_visit_requestsApi, type AdminSiteVisitRequest } from '@/api/site_visit_requests'

const { t } = useI18n()
const snackbar = useSnackbarStore()

const items = ref<AdminSiteVisitRequest[]>([])
const loading = ref(false)
const showDelete = ref(false)
const pendingDelete = ref<AdminSiteVisitRequest | null>(null)

const headers = computed(() => [
  { key: 'id', title: 'ID' },
  { key: 'title', title: 'title' },
  { key: 'visitDate', title: 'visitDate' },
  { key: 'note', title: 'note' },
  { key: 'status', title: 'status' },
  { key: 'customerId', title: 'customerId' },
  { key: 'createdAt', title: t('createdAt') },
  { key: 'actions', title: t('actionCol') },
])

async function load() {
  loading.value = true
  try {
    items.value = await site_visit_requestsApi.list()
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    loading.value = false
  }
}

function confirmDelete(item: AdminSiteVisitRequest) {
  pendingDelete.value = item
  showDelete.value = true
}

async function onDelete() {
  if (!pendingDelete.value) return
  try {
    await site_visit_requestsApi.remove(pendingDelete.value.id)
    snackbar.success(t('deleted'))
    await load()
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('deleteFailed'))
  } finally {
    showDelete.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <PageHeader :title="t('navSiteVisitRequests')" :subtitle="t('site_visit_requestsViewSubtitle')" />
    <AppTable :headers="headers" :items="items" :loading="loading">
      <template #item.actions="{ item }">
        <el-button text size="small" type="danger" @click="confirmDelete(item)">
          <AppIcon icon="mdi-delete-outline" />
        </el-button>
      </template>
    </AppTable>
    <ConfirmDialog
      v-model="showDelete"
      :title="t('site_visit_requestsDeleteTitle')"
      :content="t('site_visit_requestsDeleteContent')"
      @confirm="onDelete"
    />
  </div>
</template>
