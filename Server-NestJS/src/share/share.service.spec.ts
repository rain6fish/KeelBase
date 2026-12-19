// SPDX-License-Identifier: Apache-2.0

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { ShareService } from './share.service';

const ability = {} as AppAbility;
const user = { sub: 7, username: 'alex', role: 'user' } as JwtPayload;

describe('ShareService（签发与落地解析）', () => {
  let tokens: { available: boolean; issue: jest.Mock; verify: jest.Mock };
  let events: { findOne: jest.Mock };
  let todos: { findOne: jest.Mock };
  let service: ShareService;

  beforeEach(() => {
    tokens = { available: true, issue: jest.fn(), verify: jest.fn() };
    events = { findOne: jest.fn() };
    todos = { findOne: jest.fn() };
    service = new ShareService(tokens as any, events as any, todos as any);
  });

  it('签发事件分享：先复核可读，再签 token', async () => {
    events.findOne.mockResolvedValue({ id: 42, title: '项目周会' });
    tokens.issue.mockReturnValue({ token: 'tok-1', expiresAt: '2026-12-26T00:00:00.000Z' });

    const result = await service.createToken('event', 42, user, ability);

    expect(events.findOne).toHaveBeenCalledWith(42, ability, 7);
    expect(tokens.issue).toHaveBeenCalledWith({ objectType: 'event', objectId: 42, issuerId: 7 });
    expect(result).toEqual({ token: 'tok-1', expiresAt: '2026-12-26T00:00:00.000Z' });
  });

  it('签发时对象不可读/不存在 → 统一 404（中性，不区分越权）', async () => {
    events.findOne.mockRejectedValue(new ForbiddenException('无权访问此事件'));
    await expect(service.createToken('event', 42, user, ability)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    events.findOne.mockRejectedValue(new NotFoundException('Event not found'));
    await expect(service.createToken('event', 42, user, ability)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('配置不可用（无密钥）→ 签发 404', async () => {
    tokens.available = false;
    await expect(service.createToken('event', 1, user, ability)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(events.findOne).not.toHaveBeenCalled();
  });

  it('解析事件 token：重跑可读性后返回标题与落点', async () => {
    tokens.verify.mockReturnValue({
      objectType: 'event',
      objectId: 42,
      issuerId: 7,
      iat: 1,
      exp: 2,
    });
    events.findOne.mockResolvedValue({ id: 42, title: '项目周会' });

    await expect(service.resolve('tok-1', user, ability)).resolves.toEqual({
      objectType: 'event',
      objectId: 42,
      title: '项目周会',
      route: '/workbench/events',
    });
    expect(events.findOne).toHaveBeenCalledWith(42, ability, 7);
  });

  it('解析待办 token → 落点为待办页', async () => {
    tokens.verify.mockReturnValue({
      objectType: 'todo',
      objectId: 9,
      issuerId: 7,
      iat: 1,
      exp: 2,
    });
    todos.findOne.mockResolvedValue({ id: 9, title: '写周报' });

    await expect(service.resolve('tok-2', user, ability)).resolves.toEqual({
      objectType: 'todo',
      objectId: 9,
      title: '写周报',
      route: '/workbench/todos',
    });
  });

  it('解析失败：token 无效/过期/越权/未知类型 → 一律 404', async () => {
    tokens.verify.mockReturnValue(null);
    await expect(service.resolve('bad', user, ability)).rejects.toBeInstanceOf(NotFoundException);

    tokens.verify.mockReturnValue({ objectType: 'event', objectId: 42, issuerId: 7, iat: 1, exp: 2 });
    events.findOne.mockRejectedValue(new ForbiddenException('无权访问此事件'));
    await expect(service.resolve('tok', user, ability)).rejects.toBeInstanceOf(NotFoundException);

    tokens.verify.mockReturnValue({ objectType: 'book', objectId: 1, issuerId: 7, iat: 1, exp: 2 });
    await expect(service.resolve('tok', user, ability)).rejects.toBeInstanceOf(NotFoundException);
    expect(events.findOne).toHaveBeenCalledTimes(1);
  });
});
