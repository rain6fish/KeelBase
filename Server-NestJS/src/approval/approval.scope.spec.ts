// SPDX-License-Identifier: Apache-2.0

/**
 * Approval-request reads follow the caller's data scope; decisions do not.
 *
 * The module is a **single-person limit check** (0-C): the requester submits and the same person
 * confirms. Widening the read face therefore means "you can see a teammate's request in the list
 * and open it", not "you can decide it" — `decideRequest` / `reviewRequest` still look the row up by
 * `requesterId`, and the delete path still needs ownership. The last three cases pin that boundary,
 * so a later change that lets the scope grant a decision turns them red.
 *
 * 审批请求的**读**跟随调用方的数据范围；裁决不跟随。
 *
 * 本模块是**单人额度校验**（0-C）：提交人本人确认。因此读面放宽只意味着「列表里看得见同事的请求、
 * 能打开它」，不意味着「能裁决它」—— `decideRequest` / `reviewRequest` 仍按 `requesterId` 查行，
 * 删除路径仍需归属人。最后三条用例钉住这条边界：若日后让范围授予裁决权，它们会变红。
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { AbilityBuilder, createMongoAbility, MongoAbility } from '@casl/ability';
import { ApprovalService } from './approval.service';
import { QueryApprovalRequestsTool } from '../ai/tools/query-approval-requests.tool';

type AppAbility = MongoAbility<['manage' | 'read' | 'update' | 'delete', string | Record<string, any>]>;

function abilityFor(userId: number): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);
  can('manage', 'ApprovalRequest', { requesterId: userId });
  return build();
}

function matches(row: Record<string, any>, where: any): boolean {
  if (where == null) return true;
  if (Array.isArray(where)) return where.some((w) => matches(row, w));
  return Object.entries(where).every(([key, value]: [string, any]) => {
    if (value && value.type === 'in') return (value.value as any[]).includes(row[key]);
    return row[key] === value;
  });
}

function makeRepo(rows: Array<Record<string, any>>) {
  return {
    create: jest.fn((d: any) => d),
    save: jest.fn(async (e: any) => e),
    softDelete: jest.fn(),
    findOne: jest.fn(async (opts: any = {}) => rows.find((r) => matches(r, opts.where)) ?? null),
    find: jest.fn(async (opts: any = {}) => (opts.where ? rows.filter((r) => matches(r, opts.where)) : rows)),
    findAndCount: jest.fn(async (opts: any = {}) => {
      const hit = opts.where ? rows.filter((r) => matches(r, opts.where)) : rows;
      return [hit, hit.length];
    }),
  } as unknown as jest.Mocked<Repository<any>>;
}

const USER = 5;
const OTHER = 6;
const ORG = 3;

type Level = 'own' | 'org';

function descriptor(level: Level, userId = USER, orgId: number | null = ORG) {
  return { userId, orgId, deptId: null, level, deptSubtreeIds: [] };
}

function requestRow(id: number, requesterId: number, orgId: number | null, overrides: Record<string, any> = {}) {
  return {
    id,
    requesterId,
    orgId,
    status: 'pending',
    riskLevel: 'low',
    type: 'reimbursement',
    amount: 500,
    reason: 'r',
    title: `申请${id}`,
    ...overrides,
  };
}

function build(opts: { descriptor?: ReturnType<typeof descriptor>; orgContext?: any } = {}) {
  const requests = makeRepo([
    requestRow(1, USER, ORG),
    requestRow(2, OTHER, ORG),
    requestRow(3, 9, 9),
  ]);
  const policies = makeRepo([]);
  const users = makeRepo([
    { id: USER, username: 'alice' },
    { id: OTHER, username: 'bob' },
  ]);
  const org = { getUserOrgContext: jest.fn(async () => opts.orgContext ?? null) };
  const dataScope = opts.descriptor
    ? { resolve: jest.fn().mockResolvedValue(opts.descriptor) }
    : undefined;
  const service = new ApprovalService(
    requests as any, policies as any, users as any, org as any, dataScope as any,
  );
  return { service, requests, policies, users };
}

describe('审批请求读面跟随角色配置的数据范围', () => {
  it('own 且是成员 ⇒ 列表只含本人请求', async () => {
    const { service, requests } = build({ descriptor: descriptor('own'), orgContext: { orgId: ORG, deptId: null } });
    const r = await service.listRequests(USER);
    expect(r.items.map((i) => i.id)).toEqual([1]);
    expect(requests.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: [{ requesterId: USER }] }),
    );
  });

  it('org ⇒ 同事的请求进入列表（计数变大），第三组织不进入', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    const r = await service.listRequests(USER);
    expect(r.items.map((i) => i.id)).toEqual([1, 2]);
    expect(r.total).toBe(2);
  });

  it('status 过滤分发到每条范围分支', async () => {
    const { service, requests } = build({ descriptor: descriptor('org') });
    await service.listRequests(USER, { status: 'pending' });
    expect(requests.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { requesterId: USER, status: 'pending' },
          { orgId: ORG, status: 'pending' },
        ],
      }),
    );
  });

  it('无 DataScopeService ⇒ 内置默认仍仅本人', async () => {
    const { service, requests } = build({ orgContext: { orgId: ORG, deptId: null } });
    await service.listRequests(USER);
    expect(requests.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: [{ requesterId: USER }] }),
    );
  });
});

describe('明细：范围内可读，范围外 403', () => {
  it('org ⇒ 同事的请求可读（CASL 拒，范围放行）', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    await expect(service.getRequest(2, abilityFor(USER), USER)).resolves.toMatchObject({ id: 2 });
  });

  it('跨组织 ⇒ 403', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    await expect(service.getRequest(3, abilityFor(USER), USER)).rejects.toThrow(ForbiddenException);
  });
});

describe('裁决与删除不随范围放宽（0-C 单人校验）', () => {
  it('org 配置下，非发起人仍不能删除请求', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    await expect(service.removeRequest(2, abilityFor(USER))).rejects.toThrow(ForbiddenException);
  });

  it('org 配置下，非发起人仍不能 AI 预审', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    await expect(service.reviewRequest(2, USER)).rejects.toThrow(NotFoundException);
  });

  it('org 配置下，非发起人仍不能裁决', async () => {
    const { service } = build({ descriptor: descriptor('org') });
    await expect(service.decideRequest(2, 'approved', USER)).rejects.toThrow(NotFoundException);
  });
});

describe('经工具调用：args 改不了身份', () => {
  it('query_approval_requests 收到伪造身份 ⇒ 仍用运行时 userId，且范围分支照旧', async () => {
    const { service, requests } = build({ descriptor: descriptor('org') });
    const tool = new QueryApprovalRequestsTool(service as any);
    await tool.execute(
      { userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      String(USER),
    );
    expect((requests.findAndCount.mock.calls[0][0] as any).where).toEqual([
      { requesterId: USER },
      { orgId: ORG },
    ]);
    const leaked = requests.findAndCount.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
  });
});
