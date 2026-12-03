// SPDX-License-Identifier: Apache-2.0

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { DelegationTargetGuard, SELF_TARGET_AUDIENCE } from './delegation-target.guard';
import type { DelegationTokenService } from '../auth/delegation-token.service';

describe('R-11 自目标通道的身份守卫', () => {
  function setup(authorization?: string, userRow: Record<string, unknown> | null = null) {
    const request: { headers: Record<string, string>; user?: unknown } = {
      headers: authorization ? { authorization } : {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const delegation = { verify: jest.fn() };
    const users = { findOne: jest.fn().mockResolvedValue(userRow) };
    const guard = new DelegationTargetGuard(
      delegation as unknown as DelegationTokenService,
      users as unknown as Repository<never>,
    );
    return { request, context, delegation, users, guard };
  }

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

  it('local 主体 ⇒ 解析到真实用户并挂上 request.user（供审计与幂等记录）', async () => {
    const { guard, context, request, delegation } = setup('Bearer t', {
      id: 42,
      username: 'alex',
      role: 'user',
    });
    delegation.verify.mockReturnValue({ sub: 'local:42', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 42, username: 'alex', role: 'user' });
  });

  it('用户行已不存在 ⇒ 401（过期委托不得行动）', async () => {
    const { guard, context, delegation } = setup('Bearer t', null);
    delegation.verify.mockReturnValue({ sub: 'local:42', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('OIDC 主体 ⇒ 401（不复刻加密 providerId 映射，不猜用户）', async () => {
    const { guard, context, delegation } = setup('Bearer t', { id: 1, username: 'x', role: 'user' });
    delegation.verify.mockReturnValue({ sub: 'oidc|abc', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });
});
