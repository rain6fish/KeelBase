// SPDX-License-Identifier: Apache-2.0

import { api } from './client'

export type ShareObjectType = 'event' | 'todo'

export interface CreateShareTokenInput {
  objectType: ShareObjectType
  objectId: number
}

export interface ShareToken {
  token: string
  expiresAt: string
}

export interface ResolvedShare {
  objectType: ShareObjectType
  objectId: number
  title: string
  route: string
}

/** P2-2 H5 分享/深链：签发与解析（服务端仅在有 WECHAT_SHARE_TOKEN_KEY 时可用） */
export const shareApi = {
  create(input: CreateShareTokenInput): Promise<ShareToken> {
    return api.post<ShareToken>('/share-tokens', input)
  },
  resolve(token: string): Promise<ResolvedShare> {
    return api.get<ResolvedShare>(`/share-tokens/${encodeURIComponent(token)}`)
  },
}
