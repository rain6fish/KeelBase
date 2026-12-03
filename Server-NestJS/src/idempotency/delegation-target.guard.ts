// SPDX-License-Identifier: Apache-2.0

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Request } from 'express';
import {
  DelegationTokenService,
  type DelegationPayload,
} from '../auth/delegation-token.service';
import { User } from '../common/entities/user.entity';

/**
 * R-11: the audience this service answers to when it is **itself** the B-path target.
 *
 * A delegation token names the system it was issued for. The probe and the proxy tool sign with the
 * tool's configured audience, so a tool that targets KeelBase must be configured with this value —
 * accepting any audience would let a token issued for another system be replayed here.
 *
 * R-11：本服务**自己**作为 B 路径目标时应答的 audience。
 *
 * 委托 token 写明它签给哪个系统。探针与代理工具按工具配置的 audience 签发，故以 KeelBase 为目标的工具
 * 必须配这个值 —— 接受任意 audience 会让签给别的系统的 token 在这里被重放。
 */
export const SELF_TARGET_AUDIENCE = 'keelbase-self';

/**
 * R-11: authenticate the **self-target channel** — the status read and the internal write — with the
 * caller's delegation identity.
 *
 * The routes are `@Public()` because the global JWT guard expects a session token (`sub` + `username`);
 * a delegation token is neither, and teaching the session guard to accept it would let a 5-minute
 * delegation substitute for a login everywhere. This guard is scoped to the self-target routes only: it
 * verifies the token with this service's secret and the fixed audience, resolves `local:<userId>` to the
 * user row, and sets `request.user` so the operation audit and the idempotency interceptor see the real
 * actor rather than an anonymous write. A subject whose user row no longer exists is refused — a stale
 * delegation must not act.
 *
 * Only `local:<userId>` subjects are resolvable. An OIDC subject would need the encrypted `providerId`
 * lookup the auth service performs; that mapping is deliberately not reproduced, so such a token is
 * refused rather than guessed at — a wrong user id would scope the answer (or the write) to the wrong
 * record.
 *
 * R-11：用调用者的委托身份认证**自目标通道** —— 状态读与内部写。
 *
 * 这些路由标 `@Public()`，是因为全局 JWT 守卫要的是会话 token（`sub` + `username`）；委托 token 两者都
 * 不是，而让会话守卫接受它，等于允许一个 5 分钟的委托在所有地方替代登录。本守卫只作用于自目标路由：
 * 用本服务密钥与固定 audience 验签，把 `local:<userId>` 解析到用户行，并设置 `request.user`，使操作审计
 * 与幂等拦截器看到真实主体，而不是一次匿名写。用户行已不存在的 subject 被拒 —— 过期的委托不得行动。
 *
 * 这里只解析 `local:<userId>` 主体。OIDC 主体需要认证服务那套加密 `providerId` 查询；有意不复刻那份映射，
 * 故这类 token 被拒而不是被猜 —— 猜错用户 id 会把答案（或这次写）归到别人的记录上。
 */
@Injectable()
export class DelegationTargetGuard implements CanActivate {
  constructor(
    private readonly delegation: DelegationTokenService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: unknown }>();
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

    const local = /^local:(\d+)$/.exec(payload.sub);
    if (!local) {
      throw new UnauthorizedException(
        'Only local delegation subjects may use the self-target channel / 仅本地委托主体可使用自目标通道',
      );
    }

    const user = await this.users.findOne({ where: { id: Number(local[1]) } });
    if (!user) {
      throw new UnauthorizedException(
        'The delegated user no longer exists / 委托主体已不存在',
      );
    }

    request.user = { sub: user.id, username: user.username, role: user.role };
    return true;
  }
}
