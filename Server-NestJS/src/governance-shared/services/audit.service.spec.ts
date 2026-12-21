// SPDX-License-Identifier: Apache-2.0

import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AiAuditLog } from '../entities/ai-audit-log.entity';
import { AiDailyUsage } from '../entities/ai-daily-usage.entity';
import { AiToolSideEffect } from '../entities/ai-tool-side-effect.entity';
import { AuditService } from './audit.service';
import { AuditStatsService } from './audit-stats.service';
import { AuditChainService } from '../../common/audit-chain/audit-chain.service';
import { AuthorizationExplainerService } from '../../ai/authorization-explainer.service';
import { actorContext } from '../actor-context';
import { requestContext } from '../../common/request-context';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function makeLogRepo() {
  const qb = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(0),
    select: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(null),
  };
  return {
    save: jest.fn((x) => Promise.resolve(x)),
    find: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(qb),
  };
}

function makeUsageRepo() {
  return {
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn((x) => Promise.resolve(x)),
    create: jest.fn((x) => x ?? {}),
    update: jest.fn(async () => ({ affected: 1, raw: {} })),
  };
}

function makeEffectsRepo() {
  return { count: jest.fn().mockResolvedValue(0), find: jest.fn().mockResolvedValue([]) };
}

describe('AuditService', () => {
  let service: AuditService;
  let repo: ReturnType<typeof makeLogRepo>;
  let usageRepo: ReturnType<typeof makeUsageRepo>;
  let effectsRepo: ReturnType<typeof makeEffectsRepo>;
  let chain: jest.Mocked<Pick<AuditChainService, 'computeHash' | 'verifyChain'>>;

  // DB 级串行（internal-roadmap §internal.10 B）：log() 用 DataSource runner 事务 + 锁行，spec 需 mock runner
  let runner: {
    connect: jest.Mock;
    startTransaction: jest.Mock;
    query: jest.Mock;
    manager: { save: jest.Mock };
    commitTransaction: jest.Mock;
    rollbackTransaction: jest.Mock;
    release: jest.Mock;
  };
  let dataSource: { options: { type: string }; createQueryRunner: jest.Mock };

  beforeEach(async () => {
    repo = makeLogRepo();
    usageRepo = makeUsageRepo();
    effectsRepo = makeEffectsRepo();
    chain = {
      computeHash: jest.fn().mockReturnValue('hash-1'),
      verifyChain: jest.fn().mockReturnValue({ valid: true, checked: 0 }),
    };
    const saved: Array<Record<string, unknown>> = [];
    runner = {
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      query: jest.fn().mockResolvedValue([]), // 锁行 + _lastHash 默认返回空（首条 hash null）
      manager: {
        save: jest.fn((_e: unknown, o: Record<string, unknown>) => {
          saved.push(o);
          return Promise.resolve(o);
        }),
      },
      commitTransaction: jest.fn().mockResolvedValue(undefined),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    dataSource = {
      options: { type: 'postgres' }, // 测 DB 级串行锁路径（internal-roadmap §internal.10 B）；sqlite 走 _tail（单写者）
      createQueryRunner: jest.fn().mockReturnValue(runner),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: getRepositoryToken(AiAuditLog), useValue: repo },
        { provide: getRepositoryToken(AiDailyUsage), useValue: usageRepo },
        { provide: getRepositoryToken(AiToolSideEffect), useValue: effectsRepo },
        { provide: AuditChainService, useValue: chain },
        { provide: DataSource, useValue: dataSource },
        // §internal.16 A-5 放行快照：authorizationExplainer 供「无快照降级重算」场景（快照场景不应调用）
        {
          provide: AuthorizationExplainerService,
          useValue: {
            explainAuthorization: jest.fn().mockResolvedValue({
              tool: 'query_customers',
              checks: [{ name: 'RECOMPUTED', ok: true }],
            }),
          },
        },
      ],
    }).compile();
    service = moduleRef.get(AuditService);
    (service as any).__saved = saved;
  });


  describe('log（HS-11 哈希链）', () => {
    it('从 ActorContext 读 sessionId/agentId 接线（Agent Identity）', async () => {
      await actorContext.run({ sessionId: 'sess-1', agentId: 'key-legacy-erp' }, () =>
        service.log({ userId: '1', action: 'chat' }),
      );
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({ sessionId: 'sess-1', agentId: 'key-legacy-erp' }),
      );
    });

    // C-3's two out-of-chain attribution columns: computed since the contract's v5, but they never
    // reached the row, because `log()`'s entity literal names every column except these two. This
    // asserts the saved row (not the constructor's return value) — that is the step that was missing.
    // C-3 的两列链外归因列：契约 v5 起就算得出，却始终到不了行上 —— 因为 `log()` 那个 entity 字面量
    // 点了每一列的名字，**唯独漏了这两列**。这里断言的是**落库的行**（不是构造器的返回值）——
    // 漏掉的正是这一步。
    it('C-3 的两列随行落库，且不入 hash payload（链外归因列）', async () => {
      await service.log({
        userId: '1',
        action: 'tool_call',
        outcome: 'blocked',
        tool: 'delete_customer',
      });

      expect(runner.manager.save).toHaveBeenCalledWith(
        AiAuditLog,
        expect.objectContaining({ outcome: 'blocked', tool: 'delete_customer' }),
      );

      // Out of chain: entering the payload would fork the chain, which is what C-3 ruled out.
      // 链外：进 payload 会把链劈叉，那是 C-3 明确定下的边界。
      const payload = (chain.computeHash as jest.Mock).mock.calls[0][1];
      expect(payload).not.toHaveProperty('outcome');
      expect(payload).not.toHaveProperty('tool');
    });

    it('R-20: confirmationToken 随行落库，且不入 hash payload（链外连接键）', async () => {
      await service.log({
        userId: '1',
        action: 'tool_call',
        confirmationToken: 'c0ffee00-0000-4000-8000-000000000000',
      });

      expect(runner.manager.save).toHaveBeenCalledWith(
        AiAuditLog,
        expect.objectContaining({ confirmationToken: 'c0ffee00-0000-4000-8000-000000000000' }),
      );
      // Out of chain: the token is a join key, not a fact the hash attests.
      // 链外：token 是连接键，不是哈希所要背书的事实。
      const payload = (chain.computeHash as jest.Mock).mock.calls.at(-1)![1];
      expect(payload).not.toHaveProperty('confirmationToken');
    });

    it('R-16: 四个角色默认写全，未知为 unknown，且不入 hash payload', async () => {
      await service.log({ userId: '1', action: 'chat' });

      expect(runner.manager.save).toHaveBeenCalledWith(
        AiAuditLog,
        expect.objectContaining({
          triggerUserId: '1',
          approverUserId: 'unknown',
          executorAgentId: 'unknown',
          ownerUserId: '1',
        }),
      );
      const payload = (chain.computeHash as jest.Mock).mock.calls.at(-1)![1];
      for (const key of ['triggerUserId', 'approverUserId', 'executorAgentId', 'ownerUserId']) {
        expect(payload).not.toHaveProperty(key);
      }
    });

    it('R-16: 显式角色值优先，agentId 作为执行方身份默认值', async () => {
      await actorContext.run({ agentId: 'key-legacy-erp' }, () =>
        service.log({
          userId: '1',
          action: 'tool_call',
          triggerUserId: '2',
          approverUserId: '3',
          ownerUserId: '4',
        }),
      );
      expect(runner.manager.save).toHaveBeenLastCalledWith(
        AiAuditLog,
        expect.objectContaining({
          triggerUserId: '2',
          approverUserId: '3',
          executorAgentId: 'key-legacy-erp',
          ownerUserId: '4',
        }),
      );
    });

    it('D4 从 ActorContext fallback callerAgentId/businessIntent（子 agent 场景自动归责）', async () => {
      await actorContext.run(
        { agentId: 'research-agent', callerAgentId: 'orchestrator', businessIntent: 'sub-agent' },
        () => service.log({ userId: '1', action: 'tool_call' }),
      );
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({
          agentId: 'research-agent',
          callerAgentId: 'orchestrator',
          businessIntent: 'sub-agent',
        }),
      );
    });

    it('AU-6：从 ActorContext fallback source（各入口自动归因；entry 显式传值优先）', async () => {
      // actor 提供 source → 落库（此前 source 无写入方 → 0/316）
      await actorContext.run({ source: 'web' }, () => service.log({ userId: '1', action: 'chat' }));
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({ source: 'web' }),
      );
      // entry 显式 source 优先于 actor（B 路径 bridge 更具体）
      await actorContext.run({ source: 'web' }, () =>
        service.log({ userId: '1', action: 'tool_call', source: 'bridge' }),
      );
      expect(runner.manager.save).toHaveBeenLastCalledWith(AiAuditLog,
        expect.objectContaining({ source: 'bridge' }),
      );
    });

    it('AU-2：从 requestContext 填 ip（客户端来源；链外列）', async () => {
      await requestContext.run({ ip: '203.0.113.7' }, () =>
        service.log({ userId: '1', action: 'chat' }),
      );
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({ ip: '203.0.113.7' }),
      );
      // 无 requestContext（如测试/后台任务）→ ip undefined（不抛）
      await service.log({ userId: '1', action: 'chat' });
      expect(runner.manager.save).toHaveBeenLastCalledWith(AiAuditLog,
        expect.objectContaining({ ip: undefined }),
      );
    });

    it('D4 委托链字段填充（parentActionId/callerAgentId/businessIntent/source）', async () => {
      await service.log({
        userId: '1',
        action: 'tool_call',
        parentActionId: 'action-9',
        callerAgentId: 'sub-agent-2',
        delegationContext: '{"from":"orchestrator"}',
        businessIntent: '跟进高风险客户',
        source: 'headless',
      });
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({
          parentActionId: 'action-9',
          callerAgentId: 'sub-agent-2',
          delegationContext: '{"from":"orchestrator"}',
          businessIntent: '跟进高风险客户',
          source: 'headless',
        }),
      );
    });

    it('log 走 DB 级串行锁事务（锁 audit_chain_lock + 事务内保存，internal-roadmap §internal.10 B）', async () => {
      // DB 级串行：每次 log 事务内锁行 → 读 lastHash → 保存；跨实例分叉 0 由压测脚本 --instances 验证
      await Promise.all(
        Array.from({ length: 5 }, () =>
          service.log({ userId: '1', conversationId: 'c', action: 'chat', isError: false }),
        ),
      );

      expect(dataSource.createQueryRunner).toHaveBeenCalledTimes(5);
      expect(runner.startTransaction).toHaveBeenCalledTimes(5);
      expect(runner.commitTransaction).toHaveBeenCalledTimes(5);
      expect(runner.manager.save).toHaveBeenCalledTimes(5);
      // 锁行查询被调用（postgres SELECT FOR UPDATE）
      expect(runner.query).toHaveBeenCalledWith('SELECT id FROM "audit_chain_lock" WHERE id = 1 FOR UPDATE');
      // 每条都走了 _lastHash 查询（SELECT FROM ai_audit_logs）
      expect(runner.query.mock.calls.some((c) => String(c[0]).includes('FROM "ai_audit_logs"'))).toBe(true);
    });

    it('保存审计条目并写入 prevHash + hash', async () => {
      chain.computeHash.mockReturnValue('computed-hash');
      await service.log({ userId: '1', action: 'chat', provider: 'deepseek' });
      expect(chain.computeHash).toHaveBeenCalledWith(
        null,
        expect.objectContaining({ userId: '1', action: 'chat', provider: 'deepseek' }),
      );
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({ prevHash: null, hash: 'computed-hash' }),
      );
    });

    it('G-2：v2 行链 payload 含链外归责/业务注解列真实值 + payloadVersion=2', async () => {
      chain.computeHash.mockReturnValue('v2-hash');
      await service.log({
        userId: '42',
        action: 'tool_call',
        detail: 'create_followup_task({"customerId":7})',
        conversationId: 'c1',
        agentId: 'agent-1',
        sessionId: 'sess-1',
        parentActionId: '38171',
        callerAgentId: 'research',
        businessIntent: '跟进高风险客户',
        source: 'bridge',
        businessEvent: 'FollowupTaskCreated',
        evidence: JSON.stringify({ decision: 'create', evidence: [], policy: 'p' }),
        isError: false,
      });
      const payload = chain.computeHash.mock.calls[0][1] as Record<string, unknown>;
      expect(payload).toEqual(
        expect.objectContaining({
          businessEvent: 'FollowupTaskCreated',
          evidence: expect.any(String),
          agentId: 'agent-1',
          sessionId: 'sess-1',
          parentActionId: '38171',
          callerAgentId: 'research',
          businessIntent: '跟进高风险客户',
          source: 'bridge',
        }),
      );
      expect(runner.manager.save).toHaveBeenCalledWith(AiAuditLog,
        expect.objectContaining({ payloadVersion: 2, hash: 'v2-hash' }),
      );
    });

    it('取到上一条 hash 后串接（runner.query 在锁事务内读）', async () => {
      runner.query.mockImplementation((sql: string) =>
        String(sql).includes('FROM "ai_audit_logs"')
          ? Promise.resolve([{ hash: 'prev-hash' }])
          : Promise.resolve([]),
      );
      await service.log({ userId: '1', action: 'chat' });
      expect(chain.computeHash).toHaveBeenCalledWith('prev-hash', expect.anything());
    });

  });

  describe('getLogs / getUserLogs（左联用户表带出 username）', () => {
    const rawRow = {
      log_id: 7,
      log_user_id: '5',
      log_conversation_id: 'conv-1',
      log_action: 'chat',
      log_detail: 'd',
      log_model: 'deepseek',
      log_provider: 'deepseek',
      log_prompt_tokens: '100',
      log_completion_tokens: '50',
      log_duration_ms: '200',
      log_is_error: 0,
      log_error_message: null,
      log_feedback: null,
      log_feedback_note: null,
      log_createdAt: '2026-08-15T00:00:00.000Z',
      username: 'alice',
    };

    function mockQueryBuilder() {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([rawRow]),
      };
      repo.createQueryBuilder.mockReturnValue(qb);
      return qb;
    }

  });


});
