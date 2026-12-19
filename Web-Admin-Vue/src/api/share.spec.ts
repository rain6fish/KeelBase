// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from 'vitest'

const { getMock, postMock } = vi.hoisted(() => ({ getMock: vi.fn(), postMock: vi.fn() }))

vi.mock('./client', () => ({ api: { get: getMock, post: postMock } }))

import { shareApi } from './share'

describe('shareApi（P2-2 H5 分享/深链）', () => {
  it('签发 token → POST /share-tokens', async () => {
    postMock.mockResolvedValue({ token: 'tok', expiresAt: '2026-12-26T00:00:00.000Z' })

    await expect(shareApi.create({ objectType: 'event', objectId: 42 })).resolves.toEqual({
      token: 'tok',
      expiresAt: '2026-12-26T00:00:00.000Z',
    })
    expect(postMock).toHaveBeenCalledWith('/share-tokens', { objectType: 'event', objectId: 42 })
  })

  it('解析 token → GET /share-tokens/:token（URL 编码）', async () => {
    getMock.mockResolvedValue({ objectType: 'event', objectId: 42, title: '会议', route: '/workbench/events' })

    await shareApi.resolve('a/b')
    expect(getMock).toHaveBeenCalledWith('/share-tokens/a%2Fb')
  })
})
