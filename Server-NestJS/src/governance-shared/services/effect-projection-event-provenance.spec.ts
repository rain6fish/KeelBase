// SPDX-License-Identifier: Apache-2.0

import { Test } from '@nestjs/testing';
import type { Provider } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AiToolSideEffect } from '../../governance-shared/entities/ai-tool-side-effect.entity';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import { TargetStatusLookupRow } from '../../governance-shared/entities/target-status-lookup.entity';
import { AiToolEffectsService } from './ai-tool-effects.service';
import { SIDE_EFFECT_REVOKER } from '../../governance-shared/services/side-effect-revoker';
import {
  ACCEPTED_VALUE,
  APPLIED_VALUE,
  REVERSED_VALUE,
  TARGET_EVENT_SOURCE,
} from '../../governance-core/target-event-provenance';
import { PACKAGE_EVENT_REASON } from '../../governance-core/target-event-provenance-package';

/**
 * R-12 (F-146 / F-148): the side-effect list is the read face that carries both halves of the
 * question — the target's readings (the lookup table) and **our** revoke state (the effect row). This
 * spec pins the triple it attaches beside its frozen `item` objects: the item stays byte-compatible
 * with `side-effect-revoke` v7 (`additionalProperties:false`), while `eventProvenance` lets a reader
 * tell "accepted, then reversed" from "accepted, still in force" without parsing prose.
 *
 * R-12（F-146 / F-148）：副作用列表是同时带两半答案的读面 —— 目标的读数（查询表）与**我方**撤销态
 *（副作用行）。本用例钉死它在冻结的 `item` 旁附上的三元组：`item` 与 `side-effect-revoke` v7 保持
 * 字节兼容（`additionalProperties:false`），而 `eventProvenance` 让读者不必解析散文即可分清
 *「受理过、后来被撤销」与「受理过、仍然有效」。
 */
describe('R-12 副作用列表 —— 事件三元组作为 item 旁的结构化字段', () => {
  let service: AiToolEffectsService;
  let repo: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    findAndCount: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  let lookups: { find: jest.Mock };
  let revoker: { describeTarget: jest.Mock };

  const effect = (over: Record<string, unknown>) => ({
    userId: '7',
    toolName: 'proxy_send',
    argsHash: '0123456789abcdef',
    resultType: 'proxy_call',
    resultId: 1,
    revokeClass: 'governed_external',
    revokeStatus: null,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    ...over,
  });

  const build = async (withLookupStore: boolean) => {
    const providers: Provider[] = [
      AiToolEffectsService,
      { provide: getRepositoryToken(AiToolSideEffect), useValue: repo },
      { provide: getRepositoryToken(AiAuditLog), useValue: { createQueryBuilder: jest.fn() } },
      { provide: SIDE_EFFECT_REVOKER, useValue: revoker },
    ];
    if (withLookupStore) {
      providers.push({ provide: getRepositoryToken(TargetStatusLookupRow), useValue: lookups });
    }
    const module = await Test.createTestingModule({ providers }).compile();
    service = module.get(AiToolEffectsService);
  };

  beforeEach(() => {
    repo = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
      findAndCount: jest.fn(),
      create: jest.fn((d: unknown) => d),
      update: jest.fn(),
    };
    lookups = { find: jest.fn().mockResolvedValue([]) };
    // 目标 2 仍在回收站（撤销后未恢复）；目标 1 没有软删信号。
    revoker = {
      describeTarget: jest.fn(async (_type: string, id: number) =>
        id === 2 ? { title: '已撤目标', deletedAt: new Date() } : null,
      ),
    };
  });

  it('「受理后仍有效」与「受理后被撤销」在两个值上分开，且 item 不多出任何键', async () => {
    repo.findAndCount.mockResolvedValue([
      [
        effect({ id: 10, idempotencyKey: 'k1', resultId: 1, revokeStatus: null }),
        effect({ id: 11, idempotencyKey: 'k2', resultId: 2, revokeStatus: 'revoked' }),
      ],
      2,
    ]);
    lookups.find.mockImplementation(async (opts: { where: { idempotencyKey: unknown } }) => {
      const where = opts.where.idempotencyKey as { _value?: string[]; value?: string[] };
      const keys = where?._value ?? where?.value ?? [];
      const rows = [
        { id: 22, idempotencyKey: 'k1', conclusion: 'executed', basis: 'current_state', at: new Date('2026-12-01T10:05:00Z') },
        { id: 21, idempotencyKey: 'k1', conclusion: 'executed', basis: 'receipt', at: new Date('2026-12-01T10:04:00Z') },
        { id: 30, idempotencyKey: 'k2', conclusion: 'executed', basis: 'receipt', at: new Date('2026-12-01T10:06:00Z') },
      ];
      return rows.filter((r) => keys.includes(r.idempotencyKey));
    });
    await build(true);

    const res = await service.list({});

    const itemKeys = Object.keys(res.items[0] as object).sort();
    expect(itemKeys).not.toContain('eventProvenance');
    expect(itemKeys).not.toContain('accepted');

    const byEffect = new Map(
      (res as unknown as { eventProvenance: Array<Record<string, any>> }).eventProvenance.map((p) => [
        p.effectId,
        p,
      ]),
    );
    const inForce = byEffect.get(10)!;
    expect(inForce.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(inForce.accepted.source).toBe(TARGET_EVENT_SOURCE.TARGET_RECEIPT);
    expect(inForce.accepted.evidence).toEqual({ kind: 'lookup', id: 21 });
    expect(inForce.applied.value).toBe(APPLIED_VALUE.APPLIED);
    expect(inForce.applied.evidence).toEqual({ kind: 'lookup', id: 22 });
    // 我方账上从未撤销 ⇒ 撤销仍 unknown（目标可能自己撤了它）。
    expect(inForce.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
    expect(inForce.reversed.reason).toBe('no-revocation-by-us');

    const reversed = byEffect.get(11)!;
    expect(reversed.accepted.value).toBe(ACCEPTED_VALUE.ACCEPTED);
    expect(reversed.applied.value).toBe(APPLIED_VALUE.UNKNOWN);
    expect(reversed.applied.reason).toBe('no-current-state-reading');
    expect(reversed.reversed.value).toBe(REVERSED_VALUE.REVERSED);
    expect(reversed.reversed.source).toBe(TARGET_EVENT_SOURCE.OUR_REVOKE);
    expect(reversed.reversed.evidence).toEqual({ kind: 'effect', id: 11 });

    // 一页一次查询，键是副作用行的写键（补偿组优先，否则幂等键）。
    expect(lookups.find).toHaveBeenCalledTimes(1);
  });

  it('查询存储缺席（降级装配）⇒ 三事件如实说「读数没带」，不冒充「问过、没有」', async () => {
    repo.findAndCount.mockResolvedValue([[effect({ id: 10, idempotencyKey: 'k1', resultId: 1 })], 1]);
    await build(false);

    const res = await service.list({});

    const [entry] = (res as unknown as { eventProvenance: Array<Record<string, any>> }).eventProvenance;
    expect(entry.accepted.value).toBe(ACCEPTED_VALUE.UNKNOWN);
    expect(entry.accepted.reason).toBe(PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED);
    expect(entry.applied.value).toBe(APPLIED_VALUE.UNKNOWN);
    expect(entry.applied.reason).toBe(PACKAGE_EVENT_REASON.READINGS_NOT_CARRIED);
    expect(entry.reversed.value).toBe(REVERSED_VALUE.UNKNOWN);
  });
});
