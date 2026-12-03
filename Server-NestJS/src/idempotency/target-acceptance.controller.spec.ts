// SPDX-License-Identifier: Apache-2.0

import { ForbiddenException } from '@nestjs/common';
import { TargetAcceptanceController } from './target-acceptance.controller';
import type { WriteAcceptanceService } from './write-acceptance.service';

describe('R-11 目标侧状态路由：由受理记录作答', () => {
  const at = new Date('2026-12-03T10:00:00.000Z');

  function controller(state: string, events: Array<Record<string, unknown>>, owner = '7') {
    const service = { read: jest.fn().mockResolvedValue({ state, events }) };
    return {
      service,
      controller: new TargetAcceptanceController(service as unknown as WriteAcceptanceService),
      request: { acceptanceReader: { userId: owner } },
    };
  }

  const accepted = { event: 'accepted', actorUserId: '7', at };

  it('未受理：not_executed + receipt（唯一能说「可以再发一次」的读数）', async () => {
    const { controller: c, request } = controller('not_accepted', []);
    await expect(c.read('k', request as never)).resolves.toEqual({
      status: 'not_executed',
      key: 'k',
      basis: 'receipt',
    });
  });

  it('已执行：executed + receipt，带引用', async () => {
    const { controller: c, request } = controller('executed', [
      accepted,
      { event: 'completed', resultType: 'todo', resultId: '9', at },
    ]);
    await expect(c.read('k', request as never)).resolves.toEqual({
      status: 'executed',
      key: 'k',
      basis: 'receipt',
      acceptedAt: at.toISOString(),
      resultType: 'todo',
      resultId: '9',
    });
  });

  /**
   * `pending` and `failed` are answered as themselves. The probe does not know these words, so it
   * records `unknown` — the point is that neither is ever spelled as a verdict: `not_executed` would
   * license a retry the record does not support, and `executed` would assert a write that may not have
   * landed.
   *
   * `pending` 与 `failed` 如实作答。探针不认识这两个词，故记为 `unknown` —— 要点是二者都绝不被拼成判决：
   * `not_executed` 会授权一次记录不支持的重试，`executed` 则断言一次可能没落地的写。
   */
  it('在途 / 已失败：如实作答，不拼成判决', async () => {
    const pending = controller('pending', [accepted]);
    await expect(pending.controller.read('k', pending.request as never)).resolves.toMatchObject({
      status: 'pending',
      basis: 'receipt',
    });

    const failed = controller('failed', [accepted, { event: 'failed', detail: 'boom', at }]);
    await expect(failed.controller.read('k', failed.request as never)).resolves.toMatchObject({
      status: 'failed',
      basis: 'receipt',
      detail: 'boom',
    });
  });

  it('别人的键：403，而不是替它答 not_executed', async () => {
    const { controller: c } = controller('executed', [accepted], '8');
    await expect(c.read('k', { acceptanceReader: { userId: '8' } } as never)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
