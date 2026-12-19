// SPDX-License-Identifier: Apache-2.0

import { ConfigService } from '@nestjs/config';
import { ShareTokenService } from './share-token.service';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

function make(key: string): ShareTokenService {
  const cfg = {
    get: jest.fn((k: string, d?: unknown) => (k === 'WECHAT_SHARE_TOKEN_KEY' ? key : d)),
  } as unknown as ConfigService;
  return new ShareTokenService(cfg);
}

describe('ShareTokenService（P2-2 share token）', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('合法密钥 → available；空/过短 → unavailable 且不签 token', () => {
    expect(make(KEY_A).available).toBe(true);
    for (const key of ['', 'abc']) {
      const svc = make(key);
      expect(svc.available).toBe(false);
      expect(svc.issue({ objectType: 'event', objectId: 1, issuerId: 1 })).toBeNull();
    }
  });

  it('签发 → 校验往返，TTL 为 7 天', () => {
    const svc = make(KEY_A);
    const issued = svc.issue({ objectType: 'event', objectId: 42, issuerId: 7 });
    expect(issued).not.toBeNull();
    expect(typeof issued!.expiresAt).toBe('string');

    const payload = svc.verify(issued!.token);
    expect(payload).not.toBeNull();
    expect(payload!.objectType).toBe('event');
    expect(payload!.objectId).toBe(42);
    expect(payload!.issuerId).toBe(7);
    expect(payload!.exp - payload!.iat).toBe(7 * 24 * 3600);
  });

  it('token 不透明：不出现对象类型/对象 id 的明文', () => {
    const token = make(KEY_A).issue({ objectType: 'event', objectId: 424242, issuerId: 7 })!.token;
    expect(token).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(token).not.toContain('event');
    expect(token).not.toContain('objectId');
    for (const part of token.split('.').slice(1)) {
      expect(Buffer.from(part, 'base64url').toString('utf8')).not.toContain('424242');
    }
  });

  it('过期后被拒', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-19T00:00:00Z'));
    const svc = make(KEY_A);
    const token = svc.issue({ objectType: 'todo', objectId: 1, issuerId: 1 })!.token;

    jest.setSystemTime(new Date('2026-12-26T00:00:01Z'));
    expect(svc.verify(token)).toBeNull();
  });

  it('篡改任一字符后被拒（GCM 认证失败）', () => {
    const svc = make(KEY_A);
    const token = svc.issue({ objectType: 'event', objectId: 1, issuerId: 1 })!.token;
    const parts = token.split('.');
    const last = parts[3];
    const idx = Math.floor(last.length / 2);
    const ch = last[idx];
    parts[3] = last.slice(0, idx) + (ch === 'A' ? 'B' : 'A') + last.slice(idx + 1);
    expect(svc.verify(parts.join('.'))).toBeNull();
  });

  it('轮换密钥 → 旧 token 全量失效', () => {
    const oldSvc = make(KEY_A);
    const token = oldSvc.issue({ objectType: 'event', objectId: 1, issuerId: 1 })!.token;
    expect(make(KEY_B).verify(token)).toBeNull();
    expect(oldSvc.verify(token)).not.toBeNull();
  });

  it('畸形 token（段数不对/非 base64）→ 拒，不抛', () => {
    const svc = make(KEY_A);
    for (const bad of ['', 'v1', 'v1.a.b', 'v2.a.b.c', 'v1.!!!.!!!.!!!', 'a'.repeat(600)]) {
      expect(svc.verify(bad)).toBeNull();
    }
  });
});
