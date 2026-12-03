// SPDX-License-Identifier: Apache-2.0

/**
 * Internal governance callbacks（D2-4 跨服务回调端点）单元测试
 *
 * 覆盖：InternalApprovalsController.execute（审批执行回调）+ InternalEffectsController.revoke（撤销回调）
 * 的入参透传 / 默认值 / 非法 effectId 404 / 记录不存在 404。
 */

import { NotFoundException } from '@nestjs/common';
import { InternalApprovalsController } from './internal-approvals.controller';
import { InternalEffectsController } from './internal-effects.controller';
import { actorContext, type ActorContext } from '../../governance-shared/actor-context';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Internal governance callbacks（D2-4 跨服务回调端点）', () => {
  describe('InternalApprovalsController', () => {
    it('execute 调 decideApproval（approve 决策透传）', async () => {
      const aiService = { decideApproval: jest.fn().mockResolvedValue({ ok: true }) };
      const ctrl = new InternalApprovalsController(aiService as any);
      const out = await ctrl.execute('tok-1', { approverId: '42', decision: 'approve' });
      expect(aiService.decideApproval).toHaveBeenCalledWith('tok-1', '42', 'approve');
      expect(out).toEqual({ ok: true });
    });

    it('缺省 approverId 回退 governance、decision 回退 approve', async () => {
      const aiService = { decideApproval: jest.fn().mockResolvedValue({ ok: true }) };
      const ctrl = new InternalApprovalsController(aiService as any);
      await ctrl.execute('tok-2', undefined);
      expect(aiService.decideApproval).toHaveBeenCalledWith('tok-2', 'governance', 'approve');
    });

    it('R-8 / F-146：回调入口声明自己的频道，执行方不由 userId 或 approverId 推断', async () => {
      // The governance console submits an approved action through this endpoint. The row it leads to
      // belongs to the operator (whose action), and the approver belongs on the decision row — this
      // door must not answer "who executed it" with either id. What it can say is which door it came
      // through, like every other entry point does; that is a channel, not a person and not an agent.
      // 治理台经这个入口提交一次已批准的动作。它写出的行属于 operator（被批准的动作），批准人属于裁决
      // 行 —— 这扇门不得拿这两个 id 中的任何一个回答「谁执行的」。它能说的是自己这个入口，与其它入口
      // 一样；那是频道，不是人，也不是 agent。
      let store: ActorContext | undefined;
      const aiService = {
        decideApproval: jest.fn(async () => {
          store = actorContext.getStore();
          return { ok: true };
        }),
      };
      const ctrl = new InternalApprovalsController(aiService as any);

      await ctrl.execute('tok-ch', { approverId: '42', decision: 'approve' });

      expect(store?.source).toBe('governance-callback');
      // No person and no agent rides on this door: the executor is the service callback itself, and
      // nothing may later fill those fields from `userId` or `approverId`.
      // 这扇门上没有搭着的人、也没有 agent：执行方就是服务回调本身，之后也不得由 `userId` 或
      // `approverId` 去填这两个字段。
      expect(store?.username).toBeUndefined();
      expect(store?.agentId).toBeUndefined();
    });

    it('② 绑定：回调消费字段集 == internal-approvals-execute 冻结契约', async () => {
      const aiService = { decideApproval: jest.fn().mockResolvedValue({ ok: true }) };
      const ctrl = new InternalApprovalsController(aiService as any);
      const props = Object.keys(
        (
          JSON.parse(
            readFileSync(resolve(__dirname, '../../../specs/protocol/schemas/v1/internal-approvals-execute.schema.json'), 'utf8'),
          ) as { properties: Record<string, unknown> }
        ).properties,
      ).sort();
      await ctrl.execute('tok-3', { approverId: 'gov', decision: 'decline' });
      const call = aiService.decideApproval.mock.calls[0];
      // 契约两属性 ↔ 消费者两入参（approverId → 位置1，decision → 位置2；位置0 = path token）
      expect(props).toEqual(['approverId', 'decision']);
      expect(call[0]).toBe('tok-3');
      expect([call[1], call[2]]).toEqual(['gov', 'decline']);
    });
  });

  describe('InternalEffectsController', () => {
    it('revoke 调 toolEffects.revoke(effectId) 并返回结果', async () => {
      const toolEffects = { revoke: jest.fn().mockResolvedValue({ revoked: true, effectId: 7 }) };
      const ctrl = new InternalEffectsController(toolEffects as any);
      const out = await ctrl.revoke({ effectId: 7 });
      expect(toolEffects.revoke).toHaveBeenCalledWith(7);
      expect(out).toEqual({ revoked: true, effectId: 7 });
    });

    it('effectId 缺失或非法 → 404', async () => {
      const ctrl = new InternalEffectsController({ revoke: jest.fn() } as any);
      await expect(ctrl.revoke({})).rejects.toThrow(NotFoundException);
      await expect(ctrl.revoke({ effectId: -1 })).rejects.toThrow(NotFoundException);
    });

    it('副作用记录不存在 → 404', async () => {
      const ctrl = new InternalEffectsController({ revoke: jest.fn().mockResolvedValue(null) } as any);
      await expect(ctrl.revoke({ effectId: 999 })).rejects.toThrow(NotFoundException);
    });
  });
});
