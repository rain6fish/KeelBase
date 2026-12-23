// SPDX-License-Identifier: Apache-2.0

/**
 * Role-configured data scope on the PM read face, asserted through `PmService` itself.
 *
 * Same three properties as the CRM counterpart: the descriptor is read (`org` adds the organisation
 * arm, `own` removes it), child tasks follow the parent project, and writes do not widen. The
 * reverse is what makes this falsifiable: an implementation that ignores the descriptor stays
 * owner-only, one that keeps the task's own `userId` filter turns the child-read cases red, and one
 * that lets the scope grant writes turns the last case green.
 *
 * 角色配置的数据范围，经 `PmService` 本身断言。
 *
 * 与 CRM 侧同样的三条：描述符被读（`org` 多出组织分支、`own` 去掉它）· 子任务跟随父项目 ·
 * 写不放宽。反向证伪才是判据：忽略描述符的实现停在仅本人，继续按任务自身 `userId` 过滤的实现
 * 会让子资源读的用例变红，让范围授予写的实现会让最后一条变绿。
 */
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Repository, In } from 'typeorm';
import { AbilityBuilder, createMongoAbility, MongoAbility } from '@casl/ability';
import { PmService } from './pm.service';
import { QueryProjectsTool } from '../ai/tools/query-projects.tool';

type AppAbility = MongoAbility<['manage' | 'read' | 'update' | 'delete', string | Record<string, any>]>;

function abilityFor(userId: number): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility);
  can('manage', 'PmProject', { userId });
  return build();
}

function makeRepo<T>(rows: T[] = []) {
  return {
    create: jest.fn((d: Partial<T>) => d as T),
    save: jest.fn(async (e: any) => e),
    findOne: jest.fn(async ({ where }: any = {}) =>
      rows.find((r: any) => Object.entries(where ?? {}).every(([k, v]) => (r as any)[k] === v)) ?? null,
    ),
    find: jest.fn(async () => rows),
    findAndCount: jest.fn(async () => [rows, rows.length]),
    count: jest.fn(async () => rows.length),
    softDelete: jest.fn(),
    delete: jest.fn(),
  } as unknown as jest.Mocked<Repository<any>>;
}

const USER = 5;
const OTHER = 6;
const ORG = 3;

type Level = 'own' | 'org';

function descriptor(level: Level, userId = USER, orgId: number | null = ORG) {
  return { userId, orgId, deptId: null, level, deptSubtreeIds: [] };
}

function build(opts: {
  descriptor?: ReturnType<typeof descriptor>;
  orgContext?: { orgId: number; deptId: number | null } | null;
  projects?: any[];
} = {}) {
  const projects = makeRepo<any>(opts.projects ?? []);
  const members = makeRepo<any>([]);
  const milestones = makeRepo<any>([]);
  const tasks = makeRepo<any>([]);
  const risks = makeRepo<any>([]);
  const org = { getUserOrgContext: jest.fn(async () => opts.orgContext ?? null) };
  const dataScope = opts.descriptor
    ? { resolve: jest.fn().mockResolvedValue(opts.descriptor) }
    : undefined;
  const service = new PmService(
    projects as any, members as any, milestones as any, tasks as any, risks as any,
    org as any, dataScope as any,
  );
  return { service, projects, members, milestones, tasks, risks };
}

describe('PM 读面跟随角色配置的数据范围', () => {
  it('角色配 org ⇒ 项目列表 where 多出 orgId 分支', async () => {
    const { service, projects } = build({ descriptor: descriptor('org') });
    await service.listProjects(USER);
    expect((projects.findAndCount.mock.calls[0][0] as any).where).toEqual([
      { userId: USER },
      { orgId: ORG },
    ]);
  });

  it('角色配 own 且是成员 ⇒ 项目列表不带 orgId', async () => {
    const { service, projects } = build({
      descriptor: descriptor('own'),
      orgContext: { orgId: ORG, deptId: null },
    });
    await service.listProjects(USER);
    expect((projects.findAndCount.mock.calls[0][0] as any).where).toEqual([{ userId: USER }]);
  });

  it('无 DataScopeService ⇒ 内置默认仍仅本人', async () => {
    const { service, projects } = build({ orgContext: { orgId: ORG, deptId: null } });
    await service.listProjects(USER);
    expect((projects.findAndCount.mock.calls[0][0] as any).where).toEqual([{ userId: USER }]);
  });
});

describe('PM 子任务跟随父项目', () => {
  it('同组织同事的项目可读，任务不再按调用方 id 过滤', async () => {
    const { service, tasks } = build({
      descriptor: descriptor('org'),
      projects: [{ id: 1, userId: OTHER, orgId: ORG }],
    });
    tasks.findAndCount.mockResolvedValue([[{ id: 9, projectId: 1, userId: OTHER }], 1]);
    await expect(service.listTasks(USER, 1)).resolves.toMatchObject({ total: 1 });
    expect(tasks.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: 1 } }),
    );
  });

  it('跨组织项目 ⇒ 404', async () => {
    const { service } = build({
      descriptor: descriptor('org'),
      projects: [{ id: 1, userId: OTHER, orgId: 9 }],
    });
    await expect(service.listTasks(USER, 1)).rejects.toThrow(NotFoundException);
  });

  it('不带项目：先取可见项目，再按项目集合取任务', async () => {
    const { service, projects, tasks } = build({ descriptor: descriptor('org') });
    projects.find.mockResolvedValue([{ id: 1 }, { id: 2 }]);
    await service.listTasks(USER);
    expect(projects.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: [{ userId: USER }, { orgId: ORG }] }),
    );
    expect(tasks.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: In([1, 2]) } }),
    );
  });
});

describe('PM 写路径不随范围放宽', () => {
  it('org 配置下，非归属人仍不能更新项目', async () => {
    const { service } = build({
      descriptor: descriptor('org'),
      projects: [{ id: 1, userId: OTHER, orgId: ORG }],
    });
    await expect(service.updateProject(1, {} as any, abilityFor(USER))).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('经工具调用：args 改不了身份，配置照旧生效', () => {
  it('query_projects 收到伪造身份 ⇒ where 仍用运行时 userId，且带组织分支', async () => {
    const { service, projects } = build({ descriptor: descriptor('org') });
    const tool = new QueryProjectsTool(service as any);
    await tool.execute(
      { userId: 987654, orgId: 987655, tenantId: 'evil-tenant', role: 'admin' },
      String(USER),
    );
    expect((projects.findAndCount.mock.calls[0][0] as any).where).toEqual([
      { userId: USER },
      { orgId: ORG },
    ]);
    const leaked = projects.findAndCount.mock.calls.flat(Infinity) as unknown[];
    expect(leaked).not.toContain(987654);
    expect(leaked).not.toContain(987655);
  });
});
