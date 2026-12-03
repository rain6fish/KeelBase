// SPDX-License-Identifier: Apache-2.0

import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { DelegationTargetGuard, SELF_TARGET_AUDIENCE } from './delegation-target.guard';
import type { DelegationTokenService } from '../auth/delegation-token.service';

describe('R-11 目标侧读的身份守卫', () => {
  function setup(authorization?: string) {
    const request: { headers: Record<string, string>; acceptanceReader?: { userId: string } } = {
      headers: authorization ? { authorization } : {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const delegation = { verify: jest.fn() };
    const guard = new DelegationTargetGuard(delegation as unknown as DelegationTokenService);
    return { request, context, delegation, guard };
  }

  it('无 Bearer ⇒ 401', () => {
    const { guard, context } = setup();
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  it('验签失败 / audience 不符 ⇒ 401，且按自目标的 audience 校验', () => {
    const { guard, context, delegation } = setup('Bearer t');
    delegation.verify.mockImplementation(() => {
      throw new Error('bad');
    });
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    expect(delegation.verify).toHaveBeenCalledWith('t', SELF_TARGET_AUDIENCE);
  });

  it('local 主体 ⇒ 解析出本地用户', () => {
    const { guard, context, request, delegation } = setup('Bearer t');
    delegation.verify.mockReturnValue({ sub: 'local:42', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    expect(guard.canActivate(context)).toBe(true);
    expect(request.acceptanceReader).toEqual({ userId: '42' });
  });

  it('OIDC 主体 ⇒ 401（不复刻加密 providerId 映射，不猜用户）', () => {
    const { guard, context, delegation } = setup('Bearer t');
    delegation.verify.mockReturnValue({ sub: 'oidc|abc', aud: SELF_TARGET_AUDIENCE, iss: 'keelbase' });
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });
});
