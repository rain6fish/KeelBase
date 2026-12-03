// SPDX-License-Identifier: Apache-2.0

import { BadRequestException, ConflictException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { IdempotencyInterceptor, IDEMPOTENCY_REPLAYED_HEADER } from './idempotency.interceptor';
import type { WriteAcceptanceService } from './write-acceptance.service';

describe('R-11 入站幂等拦截器', () => {
  const KEY = 'r11-key-1';

  function setup(options: {
    key?: string;
    body?: Record<string, unknown>;
  } = {}) {
    const request = {
      method: 'POST',
      originalUrl: '/api/v1/todos?x=1',
      body: options.body ?? { title: 'buy milk' },
      headers: options.key === undefined ? {} : { 'idempotency-key': options.key },
      user: { sub: 7, username: 'u', role: 'user' },
    };
    const response = { setHeader: jest.fn() };
    const context = {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
      getHandler: () => () => undefined,
      getClass: () => class {},
    } as unknown as ExecutionContext;

    const service = {
      claim: jest.fn(),
      complete: jest.fn().mockResolvedValue(undefined),
      fail: jest.fn().mockResolvedValue(undefined),
      read: jest.fn(),
    };
    const reflector = {
      getAllAndOverride: () => ({ resultType: 'todo' }),
    } as unknown as Reflector;
    const interceptor = new IdempotencyInterceptor(
      service as unknown as WriteAcceptanceService,
      reflector,
    );
    const handler = { handle: jest.fn(() => of({ id: 7, title: 'buy milk' })) };
    return { request, response, context, service, interceptor, handler };
  }

  /** The hash the interceptor computed for this request — read from the claim call. */
  function claimedHash(service: { claim: jest.Mock }): string {
    return (service.claim.mock.calls[0][1] as { requestHash: string }).requestHash;
  }

  it('没带这个头：行为完全不变，不认领也不记账', async () => {
    const { interceptor, context, service, handler } = setup();
    const out$ = await interceptor.intercept(context, handler as never);
    expect(handler.handle).toHaveBeenCalledTimes(1);
    expect(service.claim).not.toHaveBeenCalled();
    await expect(
      new Promise((resolve) => out$.subscribe(resolve as (v: unknown) => void)),
    ).resolves.toEqual({ id: 7, title: 'buy milk' });
  });

  it('键的形状不对：400，且处理器不执行', async () => {
    const { interceptor, context, handler } = setup({ key: 'has space' });
    await expect(interceptor.intercept(context, handler as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('首次：先认领再执行，完成后记下引用与快照', async () => {
    const { interceptor, context, service, handler } = setup({ key: KEY });
    service.claim.mockResolvedValue(true);

    const out$ = await interceptor.intercept(context, handler as never);
    expect(handler.handle).toHaveBeenCalledTimes(1);
    expect(service.claim).toHaveBeenCalledWith(
      KEY,
      expect.objectContaining({ endpoint: 'POST /api/v1/todos', actorUserId: '7' }),
    );
    expect(service.complete).toHaveBeenCalledWith(
      KEY,
      expect.anything(),
      expect.objectContaining({
        resultType: 'todo',
        resultId: '7',
        responseJson: JSON.stringify({ id: 7, title: 'buy milk' }),
      }),
    );
    await new Promise((resolve) => out$.subscribe(resolve as (v: unknown) => void));
  });

  it('同键同请求的重试：不执行处理器，回放首次响应并标为回放', async () => {
    const { interceptor, context, service, handler, response } = setup({ key: KEY });
    service.claim.mockResolvedValue(false);

    // Compute the hash the interceptor will derive, by running a first-time call through a twin.
    const probe = setup({ key: KEY });
    probe.service.claim.mockResolvedValue(true);
    await probe.interceptor.intercept(probe.context, probe.handler as never);
    const realHash = claimedHash(probe.service);

    service.read.mockResolvedValue({
      state: 'executed',
      events: [
        { event: 'accepted', actorUserId: '7', requestHash: realHash },
        { event: 'completed', responseJson: '{"id":7,"title":"buy milk"}' },
      ],
    });

    const out$ = await interceptor.intercept(context, handler as never);
    expect(handler.handle).not.toHaveBeenCalled();
    expect(response.setHeader).toHaveBeenCalledWith(IDEMPOTENCY_REPLAYED_HEADER, 'true');
    await expect(
      new Promise((resolve) => out$.subscribe(resolve as (v: unknown) => void)),
    ).resolves.toEqual({ id: 7, title: 'buy milk' });
  });

  it('同键不同请求 / 仍在途 / 已失败：一律 409，处理器不执行', async () => {
    const cases = [
      { state: 'executed', hashMismatch: true },
      { state: 'pending', hashMismatch: false },
      { state: 'failed', hashMismatch: false },
    ] as const;

    for (const c of cases) {
      const { interceptor, context, service, handler } = setup({ key: KEY });
      const probe = setup({ key: KEY });
      probe.service.claim.mockResolvedValue(true);
      await probe.interceptor.intercept(probe.context, probe.handler as never);
      const realHash = claimedHash(probe.service);

      service.claim.mockResolvedValue(false);
      service.read.mockResolvedValue({
        state: c.state,
        events: [
          { event: 'accepted', actorUserId: '7', requestHash: c.hashMismatch ? 'different' : realHash },
          ...(c.state === 'executed'
            ? [{ event: 'completed', responseJson: '{"id":1}' }]
            : c.state === 'failed'
              ? [{ event: 'failed', detail: 'boom' }]
              : []),
        ],
      });

      await expect(interceptor.intercept(context, handler as never)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(handler.handle).not.toHaveBeenCalled();
    }
  });

  it('撞上别人的键：请求内容相同也不回放别人的响应，409', async () => {
    const { interceptor, context, service, handler } = setup({ key: KEY });
    const probe = setup({ key: KEY });
    probe.service.claim.mockResolvedValue(true);
    await probe.interceptor.intercept(probe.context, probe.handler as never);
    const realHash = claimedHash(probe.service);

    service.claim.mockResolvedValue(false);
    service.read.mockResolvedValue({
      state: 'executed',
      events: [
        { event: 'accepted', actorUserId: '8', requestHash: realHash },
        { event: 'completed', responseJson: '{"id":999}' },
      ],
    });

    await expect(interceptor.intercept(context, handler as never)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('处理器失败：记 failed 并原样抛出', async () => {
    const { interceptor, context, service } = setup({ key: KEY });
    service.claim.mockResolvedValue(true);
    const handler = {
      handle: jest.fn(() => {
        throw new Error('boom');
      }),
    };
    await expect(interceptor.intercept(context, handler as never)).rejects.toThrow('boom');
    expect(service.fail).toHaveBeenCalledWith(KEY, expect.anything(), 'boom');
  });

  it('记账失败不改写一次成功的写：响应照常返回', async () => {
    const { interceptor, context, service, handler } = setup({ key: KEY });
    service.claim.mockResolvedValue(true);
    service.complete.mockRejectedValue(new Error('sqldown'));

    const out$ = await interceptor.intercept(context, handler as never);
    await expect(
      new Promise((resolve) => out$.subscribe(resolve as (v: unknown) => void)),
    ).resolves.toEqual({ id: 7, title: 'buy milk' });
  });
});
