// SPDX-License-Identifier: Apache-2.0

import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DelegationTokenService } from './delegation-token.service';
import { User } from '../common/entities/user.entity';
import { EncryptionService } from '../common/utils/encryption';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('DelegationTokenService（AI Bridge §5 身份桥接）', () => {
  let service: DelegationTokenService;
  let jwt: JwtService;
  const users = new Map<number, Partial<User>>();

  const mockUsersRepo = {
    findOne: jest.fn(async ({ where }: { where: { id: number } }) => users.get(where.id) ?? null),
  };
  const mockConfig = {
    get: jest.fn((key: string, fallback?: string) =>
      key === 'DELEGATION_SECRET' ? 'delegation-secret-0123456789abcdef' : fallback ?? '',
    ),
  };
  /** Only the ciphertext-shaped value decrypts; a plaintext providerId stays as is. */
  const mockEncryption = {
    decrypt: jest.fn((v: string) => {
      if (v === 'v1:encrypted:oidc-subject-abc') return 'oidc-subject-abc';
      throw new Error('not ciphertext');
    }),
  };

  beforeEach(async () => {
    users.clear();
    const moduleRef = await Test.createTestingModule({
      providers: [
        DelegationTokenService,
        { provide: JwtService, useValue: new JwtService({ secret: 'x' }) },
        { provide: ConfigService, useValue: mockConfig },
        { provide: getRepositoryToken(User), useValue: mockUsersRepo },
        { provide: EncryptionService, useValue: mockEncryption },
      ],
    }).compile();
    service = moduleRef.get(DelegationTokenService);
    jwt = moduleRef.get(JwtService);
    jest.spyOn(jwt, 'sign');
  });

  it('② 绑定：委托 claims 键集 ⊆ delegation-token-claims 冻结契约', async () => {
    users.set(1, { id: 1, providerId: 'oidc-subject-abc' });
    await service.sign('1', 'legacy-erp');
    const calls = (jwt.sign as jest.Mock).mock.calls;
    const payload = calls[calls.length - 1][0] as Record<string, unknown>;
    const schema = JSON.parse(
      readFileSync(resolve(__dirname, '../../specs/protocol/schemas/v1/delegation-token-claims.schema.json'), 'utf8'),
    ) as { properties: Record<string, unknown>; required?: string[] };
    expect(Object.keys(payload).filter((k) => !(k in schema.properties))).toEqual([]);
    for (const req of schema.required ?? []) expect(payload).toHaveProperty(req);
  });

  it('签发委托 JWT：OIDC 用户 subject = providerId；本地用户 = local:<userId>', async () => {
    users.set(1, { id: 1, providerId: 'oidc-subject-abc' });
    const r = await service.sign('1', 'legacy-erp');
    expect(r.subject).toBe('oidc-subject-abc');
    expect(r.audience).toBe('legacy-erp');
    expect(r.expiresIn).toBe(300);

    // 解码 payload：sub/oidcSub/aud/iss（sub 与 subject 一致：OIDC → 解密后的 providerId）
    const payload = jwt.verify(r.token, { secret: 'delegation-secret-0123456789abcdef' }) as any;
    expect(payload.sub).toBe('oidc-subject-abc');
    expect(payload.oidcSub).toBe('oidc-subject-abc');
    expect(payload.aud).toBe('legacy-erp');
    expect(payload.iss).toBe('keelbase');

    // 本地用户（无 providerId）→ local:<userId>
    users.set(2, { id: 2 });
    const local = await service.sign('2', 'legacy-erp');
    expect(local.subject).toBe('local:2');
  });

  /**
   * The column is encrypted in production. What the token must carry is the **subject** the claims
   * schema describes — so a ciphertext `providerId` is decrypted here, not copied through. Reverse
   * proof: keep the copy and this assertion reads a `v1:...` ciphertext instead of the subject.
   *
   * 生产库里该列是密文。token 必须携带的是 claims 契约描述的**主体** —— 故密文 `providerId` 在这里解密，
   * 而不是原样抄过去。反向可证：保留原样，这条断言读到的就是 `v1:...` 密文而不是主体。
   */
  it('库内 providerId 是密文 ⇒ token 携带明文 OIDC 主体', async () => {
    users.set(3, { id: 3, providerId: 'v1:encrypted:oidc-subject-abc' });
    const r = await service.sign('3', 'legacy-erp');
    expect(r.subject).toBe('oidc-subject-abc');

    const payload = jwt.verify(r.token, { secret: 'delegation-secret-0123456789abcdef' }) as any;
    expect(payload.sub).toBe('oidc-subject-abc');
    expect(payload.oidcSub).toBe('oidc-subject-abc');
  });

  it('audience 校验：非法 audience 拒绝；ttl 钳制 60-3600', async () => {
    users.set(1, { id: 1 });
    await expect(service.sign('1', '')).rejects.toThrow('audience');
    await expect(service.sign('1', 'bad audience with space')).rejects.toThrow('audience');
    const r = await service.sign('1', 'erp', 30); // <60 → 钳到 300
    expect(r.expiresIn).toBe(300);
    const r2 = await service.sign('1', 'erp', 7200); // >3600 → 钳到 300
    expect(r2.expiresIn).toBe(300);
    const r3 = await service.sign('1', 'erp', 120);
    expect(r3.expiresIn).toBe(120);
  });

  it('verify：有效 token 通过；audience 不匹配拒绝；篡改/过期拒绝', async () => {
    users.set(1, { id: 1, providerId: 'sub-1' });
    const { token } = await service.sign('1', 'erp');

    const payload = service.verify(token, 'erp');
    expect(payload.sub).toBe('sub-1'); // sub 与 subject 一致（历史明文的 providerId 原样使用）

    expect(() => service.verify(token, 'other-system')).toThrow('audience');

    // 篡改签名
    const tampered = token.slice(0, -3) + 'abc';
    expect(() => service.verify(tampered)).toThrow('无效或已过期');
  });
});
