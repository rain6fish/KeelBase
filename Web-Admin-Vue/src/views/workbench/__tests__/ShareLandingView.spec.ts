// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createI18n } from 'vue-i18n'
import zh from '@/i18n/zh'
import en from '@/i18n/en'

const { resolveMock, pushMock } = vi.hoisted(() => ({
  resolveMock: vi.fn(),
  pushMock: vi.fn(),
}))

vi.mock('@/api/share', () => ({ shareApi: { resolve: resolveMock } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { token: 'tok-1' } }),
  useRouter: () => ({ push: pushMock }),
}))

import ShareLandingView from '../ShareLandingView.vue'

function mountView() {
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh, en } })
  return mount(ShareLandingView, {
    global: {
      plugins: [i18n, ElementPlus],
      stubs: { PageHeader: { template: '<div class="ph-stub" />' } },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ShareLandingView（H5 深链落地）', () => {
  it('用路由 token 解析，成功后显示标题并可打开落点页', async () => {
    resolveMock.mockResolvedValue({
      objectType: 'event',
      objectId: 42,
      title: '项目周会',
      route: '/workbench/events',
    })

    const wrapper = mountView()
    await flushPromises()

    expect(resolveMock).toHaveBeenCalledWith('tok-1')
    expect(wrapper.text()).toContain('项目周会')

    const button = wrapper.findAll('button').find((b) => b.text().includes('打开'))
    expect(button).toBeTruthy()
    await button!.trigger('click')
    expect(pushMock).toHaveBeenCalledWith('/workbench/events')
  })

  it('解析失败（过期/越权/不存在）→ 中性页，不显示对象信息', async () => {
    resolveMock.mockRejectedValue(new Error('404'))

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('分享不可用')
    expect(wrapper.text()).not.toContain('项目周会')
  })
})
