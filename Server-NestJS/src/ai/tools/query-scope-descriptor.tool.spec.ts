// SPDX-License-Identifier: Apache-2.0

/**
 * Role-configured data scope, asserted through the query tools that reach it.
 *
 * The tools never read `args` for identity — that is covered by the per-tool specs. What none
 * of them proved is the *other* half: that the caller's role configuration actually decides which
 * rows come back. Those tools delegate to a service that resolves a scope descriptor, so the only
 * honest way to assert it is to drive the real service with a `DataScopeService` double and read the
 * `where` the repository receives.
 *
 * CRM and PM joined this group on 2026-12-23; their assertions live beside the services
 * (`crm.scope.spec.ts` / `pm.scope.spec.ts`) because the change sits there, not in the tool.
 *
 * Both directions are asserted, because they fail differently:
 *  - role config **widens** (`level: 'org'`) while the caller has no organisation context wired →
 *    the where must gain `orgId`. A service that ignored the descriptor would stay owner-only.
 *  - role config **tightens** (`level: 'own'`) while the caller *does* belong to an organisation →
 *    the where must not contain `orgId`. A service that ignored the descriptor would keep the
 *    built-in default (本人或同组织) and leak the org branch.
 *
 * 角色配置的数据范围，经走到它的查询工具断言。
 *
 * 这些工具从不在 `args` 里读身份 —— 那半由各自的 spec 覆盖。它们都没证明的是另一半：调用方的
 * 角色配置是否真的决定了返回哪些行。这些工具委派给解析范围描述符的服务，所以要诚实地断言它，只能
 * 用 `DataScopeService` 替身驱动真实服务，再读仓储收到的 `where`。
 *
 * CRM 与 PM 于 2026-12-23 加入这一组；它们的断言落在服务旁边（`crm.scope.spec.ts` /
 * `pm.scope.spec.ts`），因为改动在服务层、不在工具里。
 *
 * 两个方向都要断言，因为它们失败的样子不同：角色配置**放宽**（`level: 'org'`）而调用方没有接组织
 * 上下文时，`where` 必须多出 `orgId` —— 忽略描述符的服务会停在仅本人；角色配置**收紧**
 * （`level: 'own'`）而调用方**确实**属于某组织时，`where` 必须不含 `orgId` —— 忽略描述符的服务会
 * 沿用内置默认（本人或同组织）而漏出组织那一支。
 */

import { EventsService } from '../../events/events.service';
import { ReportsService } from '../../reports/reports.service';
import { QueryEventsTool } from './query-events.tool';
import { QueryEventsByKeywordTool } from './query-events-by-keyword.tool';
import { QueryUserStatsTool } from './query-user-stats.tool';
import { QueryOrgAvailabilityTool } from './query-org-availability.tool';
import { QueryReportsTool } from './query-reports.tool';

const USER = 5;
const ORG = 3;

const orgDescriptor = {
  userId: USER,
  orgId: ORG,
  deptId: null,
  level: 'org' as const,
  deptSubtreeIds: [],
};
const ownDescriptor = {
  userId: USER,
  orgId: ORG,
  deptId: null,
  level: 'own' as const,
  deptSubtreeIds: [],
};

const dataScopeOf = (descriptor: unknown) => ({
  resolve: jest.fn().mockResolvedValue(descriptor),
});

/** The caller belongs to org 3 — used to prove a tightening role config beats the built-in default. */
const orgServiceInOrg = () => ({
  getUserOrgContext: jest.fn().mockResolvedValue({ orgId: ORG, deptId: null }),
  getUserOrgId: jest.fn().mockResolvedValue(ORG),
});

function buildEvents(dataScope: unknown, orgService?: unknown) {
  const repo = {
    find: jest.fn().mockResolvedValue([]),
    findAndCount: jest.fn().mockResolvedValue([[], 0]),
  };
  const cache = { get: jest.fn().mockResolvedValue(null), set: jest.fn() };
  const service = new EventsService(
    repo as any,
    cache as any,
    null as any,
    orgService as any,
    undefined,
    dataScope as any,
  );
  return { service, repo };
}

function buildReports(dataScope: unknown, orgService?: unknown) {
  const repo = { find: jest.fn().mockResolvedValue([]) };
  const service = new ReportsService(repo as any, orgService as any, dataScope as any);
  return { service, repo };
}

/** The single `where` the repository was handed, as text — enough to see which arms exist. */
function whereText(repo: { find: jest.Mock } | { findAndCount: jest.Mock }, method: 'find' | 'findAndCount') {
  const call = (repo as any)[method].mock.calls[0][0];
  return JSON.stringify(call.where);
}

describe('query tools — role-configured data scope', () => {
  describe('query_events', () => {
    it('角色配置放宽到组织 → 无组织上下文也必须查出 orgId 分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(orgDescriptor));
      const tool = new QueryEventsTool(service as any);

      await tool.execute({ startDate: '2026-07-01', endDate: '2026-07-31' }, String(USER));

      const where = whereText(repo, 'find');
      expect(where).toContain(`"orgId":${ORG}`);
      expect(where).toContain(`"userId":${USER}`);
    });

    it('角色配置收紧到本人 → 组织成员也不得出现 orgId 分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(ownDescriptor), orgServiceInOrg());
      const tool = new QueryEventsTool(service as any);

      await tool.execute({ startDate: '2026-07-01', endDate: '2026-07-31' }, String(USER));

      const where = whereText(repo, 'find');
      expect(where).toContain(`"userId":${USER}`);
      expect(where).not.toContain('orgId');
    });
  });

  describe('query_events_by_keyword', () => {
    it('角色配置放宽到组织 → 搜索分支同样带上 orgId', async () => {
      const { service, repo } = buildEvents(dataScopeOf(orgDescriptor));
      const tool = new QueryEventsByKeywordTool(service as any);

      await tool.execute({ keyword: '预算' }, String(USER));

      const where = whereText(repo, 'findAndCount');
      expect(where).toContain(`"orgId":${ORG}`);
      expect(where).toContain('"title"');
    });

    it('角色配置收紧到本人 → 搜索不得带 orgId', async () => {
      const { service, repo } = buildEvents(dataScopeOf(ownDescriptor), orgServiceInOrg());
      const tool = new QueryEventsByKeywordTool(service as any);

      await tool.execute({ keyword: '预算' }, String(USER));

      expect(whereText(repo, 'findAndCount')).not.toContain('orgId');
    });
  });

  describe('get_user_stats', () => {
    it('角色配置放宽到组织 → 事件计数走 orgId 分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(orgDescriptor));
      const users = { findOne: jest.fn().mockResolvedValue({ id: USER, username: 'u', createdAt: null }) };
      const tool = new QueryUserStatsTool(users as any, service as any);

      await tool.execute({}, String(USER));

      expect(whereText(repo, 'find')).toContain(`"orgId":${ORG}`);
    });

    it('角色配置收紧到本人 → 事件计数不得走 orgId 分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(ownDescriptor), orgServiceInOrg());
      const users = { findOne: jest.fn().mockResolvedValue({ id: USER, username: 'u', createdAt: null }) };
      const tool = new QueryUserStatsTool(users as any, service as any);

      await tool.execute({}, String(USER));

      expect(whereText(repo, 'find')).not.toContain('orgId');
    });
  });

  describe('query_org_availability', () => {
    it('角色配置放宽到组织 → 成员负载统计读的是组织分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(orgDescriptor));
      const orgDirectory = { listMyMembers: jest.fn().mockResolvedValue([{ id: USER, nickname: 'A' }]) };
      const tool = new QueryOrgAvailabilityTool(orgServiceInOrg() as any, orgDirectory as any, service as any);

      await tool.execute({ startDate: '2026-08-01', endDate: '2026-08-31' }, String(USER));

      expect(whereText(repo, 'find')).toContain(`"orgId":${ORG}`);
    });

    it('角色配置收紧到本人 → 成员负载统计不得读组织分支', async () => {
      const { service, repo } = buildEvents(dataScopeOf(ownDescriptor), orgServiceInOrg());
      const orgDirectory = { listMyMembers: jest.fn().mockResolvedValue([{ id: USER, nickname: 'A' }]) };
      const tool = new QueryOrgAvailabilityTool(orgServiceInOrg() as any, orgDirectory as any, service as any);

      await tool.execute({ startDate: '2026-08-01', endDate: '2026-08-31' }, String(USER));

      expect(whereText(repo, 'find')).not.toContain('orgId');
    });
  });

  describe('query_reports', () => {
    it('角色配置放宽到组织 → 无组织上下文也必须多出 orgId 分支', async () => {
      const { service, repo } = buildReports(dataScopeOf(orgDescriptor));
      const tool = new QueryReportsTool(service as any);

      await tool.execute({}, String(USER));

      const where = whereText(repo, 'find');
      expect(where).toContain(`"orgId":${ORG}`);
      expect(where).toContain(`"userId":${USER}`);
    });

    it('角色配置收紧到本人 → 组织成员也只查本人', async () => {
      const { service, repo } = buildReports(dataScopeOf(ownDescriptor), orgServiceInOrg());
      const tool = new QueryReportsTool(service as any);

      await tool.execute({}, String(USER));

      const where = whereText(repo, 'find');
      expect(where).toContain(`"userId":${USER}`);
      expect(where).not.toContain('orgId');
    });
  });

  describe('descriptor 缺席时的回退（不接线 DataScopeService，行为与今天一致）', () => {
    it('query_events：无描述符 + 组织成员 → 内置默认仍给本人或同组织', async () => {
      const { service, repo } = buildEvents(undefined, orgServiceInOrg());
      const tool = new QueryEventsTool(service as any);

      await tool.execute({ startDate: '2026-07-01', endDate: '2026-07-31' }, String(USER));

      expect(whereText(repo, 'find')).toContain(`"orgId":${ORG}`);
    });

    it('query_reports：无描述符 + 非组织成员 → 退回仅本人', async () => {
      const { service, repo } = buildReports(undefined, undefined);
      const tool = new QueryReportsTool(service as any);

      await tool.execute({}, String(USER));

      const where = whereText(repo, 'find');
      expect(where).toContain(`"userId":${USER}`);
      expect(where).not.toContain('orgId');
    });
  });
});
