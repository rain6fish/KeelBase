// SPDX-License-Identifier: Apache-2.0

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import {
  DelegationTokenService,
  type DelegationPayload,
} from '../auth/delegation-token.service';

/**
 * R-11: the audience this service answers to when it is **itself** the B-path target.
 *
 * A delegation token names the system it was issued for. The probe signs with the tool's configured
 * audience, so the tool that targets KeelBase must be configured with this value — accepting any
 * audience would let a token issued for another system be replayed here.
 *
 * R-11：本服务**自己**作为 B 路径目标时应答的 audience。
 *
 * 委托 token 写明它签给哪个系统。探针按工具配置的 audience 签发，故以 KeelBase 为目标的工具必须配这个值
 * —— 接受任意 audience 会让签给别的系统的 token 在这里被重放。
 */
export const SELF_TARGET_AUDIENCE = 'keelbase-self';

/** What the guard resolves for the route: the local user the delegation token speaks for. */
export interface AcceptanceReader {
  userId: string;
}

export interface AcceptanceReaderRequest extends Request {
  acceptanceReader?: AcceptanceReader;
}

/**
 * R-11: authenticate the **target-side read** with the writer's delegation identity.
 *
 * The route is `@Public()` because the global JWT guard expects a session token (`sub` + `username`);
 * a delegation token is neither, and adding it to the session guard would let a 5-minute delegation
 * substitute for a login everywhere. This guard is scoped to this one route and accepts only a
 * delegation token signed by this service, for {@link SELF_TARGET_AUDIENCE}.
 *
 * Only `local:<userId>` subjects are resolvable here. An OIDC subject would need the encrypted
 * `providerId` lookup the auth service performs; that mapping is deliberately not reproduced, so such a
 * token is refused rather than guessed at — a wrong user id would scope the answer to the wrong record.
 *
 * R-11：用写入者的委托身份认证**目标侧读**。
 *
 * 本路由标 `@Public()`，是因为全局 JWT 守卫要的是会话 token（`sub` + `username`）；委托 token 两者都不是，
 * 把委托 token 加进会话守卫则等于允许一个 5 分钟的委托在所有地方替代登录。本守卫只作用于这一条路由，且只
 * 接受本服务签发、audience 为 {@link SELF_TARGET_AUDIENCE} 的委托 token。
 *
 * 这里只解析 `local:<userId>` 主体。OIDC 主体需要认证服务那套加密 `providerId` 查询；有意不复刻那份映射，
 * 故这类 token 被拒而不是被猜 —— 猜错用户 id 会把答案归到别人的记录上。
 */
@Injectable()
export class DelegationTargetGuard implements CanActivate {
  constructor(private readonly delegation: DelegationTokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AcceptanceReaderRequest>();
    const header = request.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('A delegation token is required / 需要委托 token');
    }

    let payload: DelegationPayload;
    try {
      payload = this.delegation.verify(token, SELF_TARGET_AUDIENCE);
    } catch {
      throw new UnauthorizedException(
        'Invalid delegation token or audience / 委托 token 无效或 audience 不符',
      );
    }

    const local = /^local:(.+)$/.exec(payload.sub);
    if (!local) {
      throw new UnauthorizedException(
        'Only local delegation subjects may read the acceptance record / 仅本地委托主体可读受理记录',
      );
    }

    request.acceptanceReader = { userId: local[1] };
    return true;
  }
}
