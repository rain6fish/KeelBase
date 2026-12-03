// SPDX-License-Identifier: Apache-2.0

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { DelegationTargetGuard, SELF_TARGET_AUDIENCE } from './delegation-target.guard';
import type { DelegationTokenService } from '../auth/delegation-token.service';
import type { EncryptionService } from '../common/utils/encryption';

describe('R-11 自目标通道的身份守卫', () => {
  /** One row, resolvable by id, by plaintext-subject hash, or by ciphertext-subject hash. */
  const row = { id: 42, username: 'alex', role: 'user' };

  function setup(
    authorization?: string,
    findOne: (options: { where: Record<string, unknown> }) => Promise<unknown> = async () => null,
  ) {
    const request: { headers: Record<string, string>; user?: unknown } = {
      headers: authorization ? { authorization } : {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const delegation = { verify: jest.fn() };
    const users = { findOne: jest.fn(findOne) };
    const encryption = {
      hmac: jest.fn((v: string) => `h:${v}`),
      decrypt: jest.fn((v: string) => {
        if (v === 'cipher-sub') return 'plain-sub';
        throw new Error('not ciphertext');
      }),
    };
    const guard = new DelegationTargetGuard(
      delegation as unknown as DelegationTokenService,
      users as unknown as Repository<never>,
      encryption as unknown as EncryptionService,
    );
    return { request, context, delegation, users, encryption, guard };
  }

  const hashValues = (where: Record<string, unknown>): string[] => {
    const op = where.providerHash as unknown as { value?: unknown } | undefined;
    return Array.isArray(op?.value) ? (op.value as string[]) : [];
  };

  it('无 Bearer ⇒ 401', async () => {
    const { guard, context } = setup();
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('验签失败 / audience 不符 ⇒ 401，且按自目标的 audience 校验', async () => {
    const { guard, context, delegation } = setup('Bearer t');
    delegation.verify.mockImplementation(() => {
      throw new Error('bad');
    });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    expect(delegation.verify).toHaveBeenCalledWith('t', SELF_TARGET_AUDIENCE);
  });

  it('local 主体 ⇒ 按 id 解析到真实用户并挂上 request.user（供审计与幂等记录）', async () => {
    const { guard, context, request, delegation } = setup('Bearer t', async ({ where }) =>
      where.id === 42 ? row : null,
    );
    delegation.verify.mockReturnValue({ sub: 'local:42', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 42, username: 'alex', role: 'user' });
  });

  it('用户行已不存在 ⇒ 401（过期委托不得行动）', async () => {
    const { guard, context, delegation } = setup('Bearer t', async () => null);
    delegation.verify.mockReturnValue({ sub: 'local:42', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('OIDC 明文主体 ⇒ 按 providerHash 解析（与 OAuth 登录同一索引）', async () => {
    const { guard, context, request, delegation } = setup('Bearer t', async ({ where }) =>
      hashValues(where).includes('h:plain-sub') ? row : null,
    );
    delegation.verify.mockReturnValue({
      sub: 'plain-sub',
      oidcSub: 'plain-sub',
      aud: SELF_TARGET_AUDIENCE,
      iss: 'keelbase',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 42, username: 'alex', role: 'user' });
  });

  /**
   * `DelegationTokenService.sign` copies the row's `providerId`, which is stored encrypted — so a token
   * minted today carries the ciphertext. The guard decrypts it and hashes the plaintext, reaching the
   * same `providerHash` the login uses.
   *
   * `DelegationTokenService.sign` 抄的是用户行的 `providerId`，而它加密存储 —— 故今天签出的 token 携带
   * 密文。守卫解密后对明文求哈希，落到登录用的同一个 `providerHash` 上。
   */
  it('OIDC 密文主体（今天 sign() 的形状）⇒ 解密后按 providerHash 解析', async () => {
    const { guard, context, request, delegation } = setup('Bearer t', async ({ where }) =>
      hashValues(where).includes('h:plain-sub') ? row : null,
    );
    delegation.verify.mockReturnValue({
      sub: 'cipher-sub',
      oidcSub: 'cipher-sub',
      aud: SELF_TARGET_AUDIENCE,
      iss: 'keelbase',
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 42, username: 'alex', role: 'user' });
  });

  it('OIDC 主体查不到用户 ⇒ 401（不猜身份）', async () => {
    const { guard, context, delegation } = setup('Bearer t', async () => null);
    delegation.verify.mockReturnValue({
      sub: 'nobody',
      oidcSub: 'nobody',
      aud: SELF_TARGET_AUDIENCE,
      iss: 'keelbase',
    });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});
