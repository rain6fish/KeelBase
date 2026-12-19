// SPDX-License-Identifier: Apache-2.0

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import zh from '@/i18n/zh'
import en from '@/i18n/en'

const { listMock, removeMock, errorMock, successMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  removeMock: vi.fn(),
  errorMock: vi.fn(),
  successMock: vi.fn(),
}))

vi.mock('@/api/site_visit_requests', () => ({
  site_visit_requestsApi: { list: listMock, remove: removeMock },
}))
vi.mock('@/stores/snackbar', () => ({
  useSnackbarStore: () => ({ error: errorMock, success: successMock }),
}))

import ElementPlus from 'element-plus'
import SiteVisitRequestsView from '../SiteVisitRequestsView.vue'

const AppTableStub = defineComponent({
  name: 'AppTable',
  props: ['headers', 'items', 'loading'],
  template: `<div class="app-table-stub">
    <div v-for="item in items" :key="item.id" class="row">
      <span class="row-title">{{ item.title }}</span>
      <span class="row-visit-date">{{ item.visitDate }}</span>
      <span class="row-status">{{ item.status }}</span>
      <slot name="item.actions" :item="item" />
    </div>
  </div>`,
})
const ConfirmDialogStub = defineComponent({
  name: 'ConfirmDialog',
  props: ['modelValue', 'title', 'content'],
  emits: ['confirm', 'update:modelValue'],
  template:
    '<div class="confirm-stub" v-if="modelValue"><button class="confirm-btn" @click="$emit(\'confirm\')">confirm</button></div>',
})

function mountView() {
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh, en } })
  return mount(SiteVisitRequestsView, {
    global: {
      plugins: [i18n, ElementPlus],
      stubs: {
        PageHeader: true,
        AppTable: AppTableStub,
        ConfirmDialog: ConfirmDialogStub,
        AppIcon: true,
      },
    },
  })
}

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    userId: 7,
    title: '拜访华东客户',
    visitDate: '2026-12-20',
    note: '首次拜访',
    status: 'planned',
    customerId: 42,
    createdAt: '2026-12-19T08:00:00Z',
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SiteVisitRequestsView', () => {
  it('挂载 → 调用 list() 并渲染行', async () => {
    listMock.mockResolvedValue([
      item(),
      item({ id: 2, title: '拜访华南客户', status: 'done', customerId: 43 }),
    ])

    const wrapper = mountView()
    await flushPromises()

    expect(listMock).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.app-table-stub .row')).toHaveLength(2)
    expect(wrapper.text()).toContain('拜访华东客户')
    expect(wrapper.text()).toContain('拜访华南客户')
    expect(wrapper.text()).toContain('2026-12-20')
    expect(wrapper.text()).toContain('done')
  })

  it('空列表 → 表格无行且不报错', async () => {
    listMock.mockResolvedValue([])

    const wrapper = mountView()
    await flushPromises()

    expect(listMock).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('.app-table-stub .row')).toHaveLength(0)
    expect(errorMock).not.toHaveBeenCalled()
  })

  it('加载失败 → snackbar.error 提示', async () => {
    listMock.mockRejectedValue(new Error('网络错误'))

    mountView()
    await flushPromises()

    expect(errorMock).toHaveBeenCalledWith('网络错误')
  })

  it('删除确认 → 调用 remove(id)、提示成功并刷新列表', async () => {
    listMock
      .mockResolvedValueOnce([item({ id: 3, title: '待删除拜访' })])
      .mockResolvedValueOnce([])
    removeMock.mockResolvedValue(undefined)

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--danger').trigger('click')
    await flushPromises()
    expect(wrapper.find('.confirm-stub').exists()).toBe(true)

    await wrapper.find('.confirm-stub .confirm-btn').trigger('click')
    await flushPromises()

    expect(removeMock).toHaveBeenCalledWith(3)
    expect(successMock).toHaveBeenCalledWith('已删除')
    expect(listMock).toHaveBeenCalledTimes(2)
  })

  it('删除失败 → snackbar.error 提示且列表不变', async () => {
    listMock.mockResolvedValue([item({ id: 5, title: '删除失败拜访' })])
    removeMock.mockRejectedValue(new Error('删除失败'))

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--danger').trigger('click')
    await flushPromises()
    await wrapper.find('.confirm-stub .confirm-btn').trigger('click')
    await flushPromises()

    expect(removeMock).toHaveBeenCalledWith(5)
    expect(errorMock).toHaveBeenCalledWith('删除失败')
    expect(listMock).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('删除失败拜访')
    expect(wrapper.find('.confirm-stub').exists()).toBe(false)
  })

  it('该管理页不提供创建入口（创建在移动端页面）', async () => {
    listMock.mockResolvedValue([])

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).not.toContain('新增')
    expect(wrapper.find('.el-button--primary').exists()).toBe(false)
  })
})
