// SPDX-License-Identifier: Apache-2.0

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { Request } from 'express';
import {
  DelegationTokenService,
  type DelegationPayload,
} from '../auth/delegation-token.service';
import { User } from '../common/entities/user.entity';
import { EncryptionService } from '../common/utils/encryption';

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
 * verifies the token with this service's secret and the fixed audience, resolves the subject to the
 * user row, and sets `request.user` so the operation audit and the idempotency interceptor see the real
 * actor rather than an anonymous write. A subject whose user row no longer exists is refused — a stale
 * delegation must not act.
 *
 * Both subject shapes resolve. `local:<userId>` is a direct id lookup; any other subject is treated as
 * the OIDC subject and looked up through the same `providerHash` index the OAuth login uses (see
 * {@link findByOidcSubject} — the token may carry the plaintext subject or the encrypted `providerId`
 * `sign()` copies from the row). `providerHash` is derived from `sub`, not from `email` or `username`:
 * the delegation carries no other identity claim, and the read/write is scoped to the user it names.
 *
 * R-11：用调用者的委托身份认证**自目标通道** —— 状态读与内部写。
 *
 * 这些路由标 `@Public()`，是因为全局 JWT 守卫要的是会话 token（`sub` + `username`）；委托 token 两者都
 * 不是，而让会话守卫接受它，等于允许一个 5 分钟的委托在所有地方替代登录。本守卫只作用于自目标路由：
 * 用本服务密钥与固定 audience 验签，把主体解析到用户行，并设置 `request.user`，使操作审计与幂等拦截器
 * 看到真实主体，而不是一次匿名写。用户行已不存在的 subject 被拒 —— 过期的委托不得行动。
 *
 * 两种主体形状都能解析。`local:<userId>` 直按 id 查；其余一律当作 OIDC 主体，走 OAuth 登录同一套
 * `providerHash` 索引（见 {@link findByOidcSubject} —— token 里可能是明文主体，也可能是 `sign()` 从用户行
 * 抄来的加密 `providerId`）。`providerHash` 由 `sub` 派生，不按 email/username 猜：委托没有别的主体声明，
 * 读/写只归它点名的那个用户。
 *
 * 这里只解析 `local:<userId>` 主体。OIDC 主体需要认证服务那套加密 `providerId` 查询；有意不复刻那份映射，
 * 故这类 token 被拒而不是被猜 —— 猜错用户 id 会把答案（或这次写）归到别人的记录上。
 */
@Injectable()
export class DelegationTargetGuard implements CanActivate {
  constructor(
    private readonly delegation: DelegationTokenService,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly encryption: EncryptionService,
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
    const user = local
      ? await this.users.findOne({ where: { id: Number(local[1]) } })
      : await this.findByOidcSubject(payload);
    if (!user) {
      throw new UnauthorizedException(
        'The delegated user no longer exists / 委托主体已不存在',
      );
    }

    request.user = { sub: user.id, username: user.username, role: user.role };
    return true;
  }

  /**
   * Resolve a non-local subject to the local user, using the same `providerHash` lookup the OAuth login
   * performs: `providerId` is stored AES-encrypted, and `providerHash = HMAC(plaintext providerId)` is
   * the queryable index.
   *
   * `DelegationTokenService.sign` copies the user row's `providerId` into the token verbatim, and that
   * column holds the **ciphertext** — so today's tokens carry the encrypted subject. A token carrying
   * the plaintext subject (the shape the claims comment describes) must also resolve. Both candidates
   * are hashed and matched in one query; a value that is neither decrypts and finds nothing, and the
   * caller gets 401 rather than a guessed identity.
   *
   * 把非本地主体解析到本地用户，用的是 OAuth 登录同一套 `providerHash` 查询：`providerId` 以 AES 加密
   * 存储，`providerHash = HMAC(明文 providerId)` 是可查询的索引。
   *
   * `DelegationTokenService.sign` 原样把用户行的 `providerId` 抄进 token，而该列存的是**密文** —— 故今天
   * 的 token 携带的是加密后的主体。携带明文主体的 token（claims 注释所描述的形状）也必须能解析。两个候选
   * 一起哈希、一条查询匹配；两者都不中的值解不出、查不到，调用方得到 401，而不是一个猜来的身份。
   */
  private async findByOidcSubject(payload: DelegationPayload): Promise<User | null> {
    const candidate = payload.oidcSub ?? payload.sub;
    if (!candidate) return null;
    const hashes = [this.encryption.hmac(candidate)];
    try {
      hashes.push(this.encryption.hmac(this.encryption.decrypt(candidate)));
    } catch {
      // Not ciphertext — the candidate was already the plaintext subject.
      // 不是密文 —— 候选本身就是明文主体。
    }
    return this.users.findOne({ where: { providerHash: In(hashes) } });
  }
}
