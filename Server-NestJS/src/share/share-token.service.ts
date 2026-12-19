// SPDX-License-Identifier: Apache-2.0

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

const TOKEN_VERSION = 'v1';
const TTL_SECONDS = 7 * 24 * 3600;
const KEY_ENV = 'WECHAT_SHARE_TOKEN_KEY';

export type ShareObjectType = 'event' | 'todo';

export interface ShareTokenInput {
  objectType: ShareObjectType;
  objectId: number;
  issuerId: number;
}

export interface ShareTokenPayload extends ShareTokenInput {
  iat: number;
  exp: number;
}

/**
 * P2-2 share token: an opaque, URL-safe token that carries the object reference encrypted, so the
 * link never exposes an object id or personal data. AES-256-GCM authenticates the payload (the tag is
 * the signature); rotating `WECHAT_SHARE_TOKEN_KEY` invalidates every issued token at once.
 *
 * P2-2 分享 token：不透明、URL 安全的 token，对象引用随载荷加密，链接里不出现对象 id 或个人信息。
 * AES-256-GCM 自带认证（tag 即签名）；轮换 `WECHAT_SHARE_TOKEN_KEY` 即让全部已发 token 失效。
 */
@Injectable()
export class ShareTokenService {
  private readonly key: Buffer | null;

  constructor(configService: ConfigService) {
    const hex = configService.get<string>(KEY_ENV, '');
    this.key = /^[0-9a-fA-F]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
  }

  /** False when the key is absent/malformed — callers fail closed (404), never fall back to plaintext. */
  get available(): boolean {
    return this.key !== null;
  }

  issue(input: ShareTokenInput): { token: string; expiresAt: string } | null {
    if (!this.key) return null;
    const iat = Math.floor(Date.now() / 1000);
    const payload: ShareTokenPayload = { ...input, iat, exp: iat + TTL_SECONDS };
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(payload), 'utf8'),
      cipher.final(),
    ]);
    return {
      token: [TOKEN_VERSION, b64(iv), b64(cipher.getAuthTag()), b64(ciphertext)].join('.'),
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }

  verify(token: string): ShareTokenPayload | null {
    if (!this.key || typeof token !== 'string') return null;
    // A share token is ~120 chars; cap the input so a hostile oversized path cannot burn CPU.
    // 分享 token 约 120 字符；给输入设上限，避免超长路径无谓消耗 CPU。
    if (token.length > 512) return null;
    const parts = token.split('.');
    if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) return null;
    try {
      const iv = unb64(parts[1]);
      const tag = unb64(parts[2]);
      const ciphertext = unb64(parts[3]);
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;

      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const payload = JSON.parse(plain) as ShareTokenPayload;
      if (!isPayload(payload)) return null;
      if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
      return payload;
    } catch {
      return null;
    }
  }
}

function b64(buf: Buffer): string {
  return buf.toString('base64url');
}

function unb64(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}

function isPayload(value: unknown): value is ShareTokenPayload {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  const positiveInt = (v: unknown): boolean => Number.isInteger(v) && (v as number) > 0;
  return (
    (p.objectType === 'event' || p.objectType === 'todo') &&
    positiveInt(p.objectId) &&
    positiveInt(p.issuerId) &&
    Number.isInteger(p.iat) &&
    Number.isInteger(p.exp) &&
    (p.exp as number) > (p.iat as number)
  );
}
