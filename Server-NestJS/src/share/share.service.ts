// SPDX-License-Identifier: Apache-2.0

import { Injectable, NotFoundException } from '@nestjs/common';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { EventsService } from '../events/events.service';
import { TodosService } from '../todos/todos.service';
import { ShareTokenService, type ShareObjectType } from './share-token.service';

const ROUTES: Record<ShareObjectType, string> = {
  event: '/workbench/events',
  todo: '/workbench/todos',
};

interface SharedObject {
  title: string;
}

export interface ResolvedShare {
  objectType: ShareObjectType;
  objectId: number;
  title: string;
  route: string;
}

/**
 * Shares prove "you were invited here", never "you may read this": issuing checks the sharer's own
 * access, and landing re-runs CASL/row scope for the visitor. Every failure — expired, revoked,
 * out of scope, missing — is the same neutral 404, so the link cannot be used to enumerate objects.
 *
 * 分享只证明「你被邀请来」，从不证明「你可以读」：签发时复核分享者自己的可读性，落地时为访问者
 * 重跑 CASL/行级范围。过期、撤销、越权、不存在一律同一个中性 404，链接不能被用来枚举对象。
 */
@Injectable()
export class ShareService {
  constructor(
    private readonly tokens: ShareTokenService,
    private readonly eventsService: EventsService,
    private readonly todosService: TodosService,
  ) {}

  async createToken(
    objectType: ShareObjectType,
    objectId: number,
    user: JwtPayload,
    ability: AppAbility,
  ): Promise<{ token: string; expiresAt: string }> {
    if (!this.tokens.available) throw new NotFoundException('分享不可用');
    await this._load(objectType, objectId, ability, user.sub);
    const issued = this.tokens.issue({ objectType, objectId, issuerId: user.sub });
    if (!issued) throw new NotFoundException('分享不可用');
    return issued;
  }

  async resolve(token: string, user: JwtPayload, ability: AppAbility): Promise<ResolvedShare> {
    const payload = this.tokens.verify(token);
    if (!payload) throw new NotFoundException('分享不可用');
    const object = await this._load(payload.objectType, payload.objectId, ability, user.sub);
    return {
      objectType: payload.objectType,
      objectId: payload.objectId,
      title: object.title,
      route: ROUTES[payload.objectType],
    };
  }

  private async _load(
    objectType: ShareObjectType,
    objectId: number,
    ability: AppAbility,
    userId: number,
  ): Promise<SharedObject> {
    if (objectType !== 'event' && objectType !== 'todo') {
      throw new NotFoundException('分享不可用');
    }
    try {
      if (objectType === 'event') {
        return await this.eventsService.findOne(objectId, ability, userId);
      }
      return await this.todosService.findOne(objectId, ability, userId);
    } catch {
      throw new NotFoundException('分享不可用');
    }
  }
}
