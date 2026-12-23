// SPDX-License-Identifier: Apache-2.0

import { Injectable, NotFoundException, ForbiddenException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, In, Like } from 'typeorm';
import { subject } from '@casl/ability';
import { PmProject } from './pm-project.entity';
import { PmMember } from './pm-member.entity';
import { PmMilestone } from './pm-milestone.entity';
import { PmTask } from './pm-task.entity';
import { PmRisk } from './pm-risk.entity';
import { CreateProjectDto, CreateMilestoneDto, PmCreateTaskDto, PmCreateRiskDto } from './dto/create-pm.dto';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import { OrgService } from '../org/org.service';
import { DataScopeService } from '../authz/data-scope.service';
import { resolveScopeDescriptor } from '../common/scope/scope-resolution';
import { buildScopeWhere, rowInScope } from '../common/scope/scope-where';
import { paginated } from '../common/dto/paginated';

/** 项目列表筛选 */
export interface ProjectFilter {
  page?: number;
  limit?: number;
  status?: string;
  keyword?: string;
}

export interface ProjectRiskAnalysis {
  level: string;
  score: number;
  reasons: string[];
  dataPoints: {
    taskCount: number;
    overdueTasks: number;
    milestoneCount: number;
    overdueMilestones: number;
    openRisks: number;
  };
}

/**
 * AI Project Management：项目 / 成员 / 里程碑 / 任务 / 风险 服务。
 * 所有权 = userId（owner），AI 工具按同一数据范围运行。
 */
@Injectable()
export class PmService {
  constructor(
    @InjectRepository(PmProject)
    private readonly projects: Repository<PmProject>,
    @InjectRepository(PmMember)
    private readonly members: Repository<PmMember>,
    @InjectRepository(PmMilestone)
    private readonly milestones: Repository<PmMilestone>,
    @InjectRepository(PmTask)
    private readonly tasks: Repository<PmTask>,
    @InjectRepository(PmRisk)
    private readonly risks: Repository<PmRisk>,
    private readonly org: OrgService,
    @Optional() private readonly dataScope?: DataScopeService,
  ) {}

  /**
   * The caller's data scope for projects: role configuration when present, owner-only default
   * otherwise. Missing configuration only ever tightens.
   *
   * 调用方在项目上的数据范围：有角色配置用它，否则仅本人。配置缺失只会收紧。
   */
  private async _scopeFor(userId: number) {
    return resolveScopeDescriptor(userId, 'PmProject', this.org, this.dataScope);
  }

  // ── Project CRUD ──────────────────────────────────────────

  async createProject(dto: CreateProjectDto, userId: number): Promise<PmProject> {
    // 权限-2：写入时盖章 org/dept（供部门/组织数据范围过滤；null = 仅 owner 可见）
    const ctx = await this.org.getUserOrgContext(userId);
    const entity = this.projects.create({
      ...dto,
      userId,
      orgId: ctx?.orgId ?? null,
      deptId: ctx?.deptId ?? null,
    });
    return this.projects.save(entity);
  }

  /**
   * 复合写（docs/cascade-compensation.spec.md）：一次业务动作跨表写 `pm_projects` + N × `pm_tasks`。
   * **单事务**——任一步失败不留「有项目没任务」的半成品，与撤销侧的单事务级联补偿对称。
   * 返回 { project, tasks } 供 AI 工具声明多目标副作用（`ToolResult.data.effects`）：
   * 撤销其中任一条即自动补偿整组（同一次业务动作的多表副作用一次补偿）。
   */
  async createProjectWithTasks(
    dto: CreateProjectDto,
    taskDtos: Array<Omit<PmCreateTaskDto, 'projectId'>>,
    userId: number,
  ): Promise<{ project: PmProject; tasks: PmTask[] }> {
    // 权限-2：写入时盖章 org/dept（与 createProject 同口径）
    const ctx = await this.org.getUserOrgContext(userId);
    // 复用 repository 自带的 manager 起事务——不为一次事务新增 DI 依赖
    return this.projects.manager.transaction(async (em) => {
      const projectRepo = em.getRepository(PmProject);
      const taskRepo = em.getRepository(PmTask);
      const project = await projectRepo.save(
        projectRepo.create({
          ...dto,
          userId,
          orgId: ctx?.orgId ?? null,
          deptId: ctx?.deptId ?? null,
        }),
      );
      const tasks: PmTask[] = [];
      for (const t of taskDtos) {
        tasks.push(
          await taskRepo.save(
            taskRepo.create({
              ...t,
              projectId: project.id,
              ...(t.dueDate ? { dueDate: new Date(t.dueDate) } : {}),
              userId,
            }),
          ),
        );
      }
      return { project, tasks };
    });
  }

  async listProjects(
    userId: number,
    filter: ProjectFilter = {},
  ): Promise<{ items: PmProject[]; total: number }> {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 20));
    // Scope arms are the base of every filter: a keyword hit still cannot escape the caller's scope.
    // 范围分支是每个过滤条件的基座：关键词命中同样逃不出调用方范围。
    const scopeArms = buildScopeWhere<Record<string, unknown>>(await this._scopeFor(userId), 'PmProject') ?? [{}];
    let where: Array<Record<string, unknown>> = scopeArms.map((arm) => ({ ...arm }));
    if (filter.status) where = where.map((arm) => ({ ...arm, status: filter.status }));
    if (filter.keyword) {
      const kw = `%${filter.keyword}%`;
      where = where.flatMap((arm) => [
        { ...arm, name: Like(kw) },
        { ...arm, description: Like(kw) },
      ]);
    }
    const [items, total] = await this.projects.findAndCount({
      where: where as never,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(items, total, page, limit);
  }

  /**
   * Read: the caller's own project (CASL) or one inside their data scope — same predicate as
   * `listProjects`, so a listed project is never refused on the detail path.
   *
   * 读：调用方本人的项目（CASL），或落在其数据范围内的项目 —— 与 `listProjects` 同一判据，
   * 故列表里看得见的项目，明细路径上不会被反拒。
   */
  async getProject(id: number, ability: AppAbility, userId: number): Promise<PmProject> {
    const entity = await this.projects.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('项目不存在');
    if (ability.can('read', subject('PmProject', entity))) return entity;
    const descriptor = await this._scopeFor(userId);
    if (rowInScope(entity as unknown as Record<string, unknown>, descriptor, 'PmProject')) {
      return entity;
    }
    throw new ForbiddenException('无权访问此项目');
  }

  /** Write: owner or admin only — role-configured scope must not grant a write. */
  /* 写：仅归属人或管理员 —— 角色配置的数据范围不得授予写权限。 */
  private async _getProjectForWrite(id: number, ability: AppAbility): Promise<PmProject> {
    const entity = await this.projects.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('项目不存在');
    if (ability.cannot('manage', subject('PmProject', entity))) {
      throw new ForbiddenException('无权访问此项目');
    }
    return entity;
  }

  async updateProject(id: number, dto: CreateProjectDto, ability: AppAbility): Promise<PmProject> {
    const entity = await this._getProjectForWrite(id, ability);
    Object.assign(entity, dto);
    return this.projects.save(entity);
  }

  async removeProject(id: number, ability: AppAbility): Promise<void> {
    const entity = await this._getProjectForWrite(id, ability);
    await this.projects.softDelete(entity.id);
  }

  /** 项目详情聚合：项目 + 里程碑 + 任务 + 风险 + 成员数 */
  async getProjectDetail(
    id: number,
    ability: AppAbility,
    userId: number,
  ): Promise<{
    project: PmProject;
    milestones: PmMilestone[];
    tasks: PmTask[];
    risks: PmRisk[];
    memberCount: number;
  }> {
    const project = await this.getProject(id, ability, userId);
    const [milestones, tasks, risks, memberCount] = await Promise.all([
      this.milestones.find({ where: { projectId: id }, order: { dueDate: 'ASC' } }),
      this.tasks.find({ where: { projectId: id }, order: { createdAt: 'DESC' } }),
      this.risks.find({ where: { projectId: id }, order: { detectedAt: 'DESC' } }),
      this.members.count({ where: { projectId: id } }),
    ]);
    return { project, milestones, tasks, risks, memberCount };
  }

  // ── 子资源（成员 / 里程碑 / 任务 / 风险）────────────────────

  /** 写路径：项目归调用方所有（子资源写操作不随数据范围放宽）。 */
  private async _assertProjectOwner(projectId: number, userId: number): Promise<PmProject> {
    const project = await this.projects.findOne({ where: { id: projectId, userId } });
    if (!project) throw new NotFoundException('项目不存在或无权访问');
    return project;
  }

  /** 读路径：项目归调用方本人，或落在其数据范围内（与列表/明细同源）。 */
  private async _assertProjectReadable(projectId: number, userId: number): Promise<PmProject> {
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project) throw new NotFoundException('项目不存在或无权访问');
    const descriptor = await this._scopeFor(userId);
    if (!rowInScope(project as unknown as Record<string, unknown>, descriptor, 'PmProject')) {
      throw new NotFoundException('项目不存在或无权访问');
    }
    return project;
  }

  async listMembers(projectId: number, userId: number): Promise<PmMember[]> {
    await this._assertProjectReadable(projectId, userId);
    return this.members.find({ where: { projectId }, order: { createdAt: 'ASC' } });
  }

  async addMember(projectId: number, targetUserId: number, role: string, userId: number): Promise<PmMember> {
    await this._assertProjectOwner(projectId, userId);
    const existing = await this.members.findOne({ where: { projectId, userId: targetUserId } });
    if (existing) return existing;
    return this.members.save(this.members.create({ projectId, userId: targetUserId, role }));
  }

  async removeMember(projectId: number, memberId: number, userId: number): Promise<void> {
    await this._assertProjectOwner(projectId, userId);
    await this.members.delete({ id: memberId, projectId });
  }

  async listMilestones(projectId: number, userId: number): Promise<PmMilestone[]> {
    await this._assertProjectReadable(projectId, userId);
    return this.milestones.find({ where: { projectId }, order: { dueDate: 'ASC' } });
  }

  async createMilestone(projectId: number, dto: CreateMilestoneDto, userId: number): Promise<PmMilestone> {
    await this._assertProjectOwner(projectId, userId);
    return this.milestones.save(
      this.milestones.create({
        ...dto,
        projectId,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      }),
    );
  }

  /** 任务列表（可按项目过滤；AI 写工具 create_project_task 复用） */
  async listTasks(
    userId: number,
    projectId?: number,
  ): Promise<{ items: PmTask[]; total: number }> {
    const order = { createdAt: 'DESC' } as const;
    if (projectId != null) {
      await this._assertProjectReadable(projectId, userId);
      const [items, total] = await this.tasks.findAndCount({
        where: { projectId },
        order,
        take: 100,
      });
      return { items, total };
    }
    // No project given: tasks of every project the caller can read, derived from the parent project
    // rather than from the task's own owner column — a project the caller can see brings its tasks.
    // 未给项目：调用方可见的每个项目下的任务，按父项目派生而非任务自身的归属列 —— 看得见的项目，
    // 其任务一并可见。
    const visible = await this.projects.find({
      select: { id: true },
      where: (buildScopeWhere<Record<string, unknown>>(await this._scopeFor(userId), 'PmProject') ??
        [{}]) as never,
    });
    if (visible.length === 0) return { items: [], total: 0 };
    const [items, total] = await this.tasks.findAndCount({
      where: { projectId: In(visible.map((p) => p.id)) },
      order,
      take: 100,
    });
    return { items, total };
  }

  /** 创建项目任务（AI 写工具 create_project_task 的目标） */
  async createTask(dto: PmCreateTaskDto, userId: number): Promise<PmTask> {
    await this._assertProjectOwner(Number(dto.projectId), userId);
    return this.tasks.save(
      this.tasks.create({
        ...dto,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        userId,
      }),
    );
  }

  async completeTask(id: number, userId: number): Promise<PmTask> {
    const task = await this.tasks.findOne({ where: { id, userId } });
    if (!task) throw new NotFoundException('任务不存在');
    task.status = 'completed';
    return this.tasks.save(task);
  }

  async listRisks(projectId: number, userId: number): Promise<PmRisk[]> {
    await this._assertProjectReadable(projectId, userId);
    return this.risks.find({ where: { projectId }, order: { detectedAt: 'DESC' } });
  }

  async createRisk(projectId: number, dto: PmCreateRiskDto, userId: number): Promise<PmRisk> {
    await this._assertProjectOwner(projectId, userId);
    return this.risks.save(
      this.risks.create({
        ...dto,
        projectId,
        detectedAt: dto.detectedAt ? new Date(dto.detectedAt) : new Date(),
      }),
    );
  }

  // ── 风险分析（analyze_project_risk 工具核心逻辑）───────────

  /** 计算项目风险：逾期任务/里程碑 + 项目状态 + 未解决风险 */
  async analyzeProjectRisk(projectId: number, userId: number): Promise<ProjectRiskAnalysis> {
    const project = await this._assertProjectReadable(projectId, userId);
    const today = new Date();
    const [tasks, milestones, risks] = await Promise.all([
      this.tasks.find({ where: { projectId } }),
      this.milestones.find({ where: { projectId } }),
      this.risks.find({ where: { projectId, resolvedAt: IsNull() } }),
    ]);

    const overdueTasks = tasks.filter(
      (t) => t.status === 'pending' && t.dueDate != null && new Date(t.dueDate) < today,
    );
    const overdueMilestones = milestones.filter(
      (m) => m.status !== 'completed' && m.dueDate != null && new Date(m.dueDate) < today,
    );

    const reasons: string[] = [];
    let score = 0;

    if (overdueTasks.length > 0) {
      score += overdueTasks.length * 2;
      reasons.push(`${overdueTasks.length} 个任务逾期未完成`);
    }
    if (overdueMilestones.length > 0) {
      score += overdueMilestones.length * 3;
      reasons.push(`${overdueMilestones.length} 个里程碑已延期`);
    }
    if (risks.length > 0) {
      score += 2;
      reasons.push(`${risks.length} 条未解决的风险记录`);
    }
    if (project.status === 'active' && !project.endDate) {
      score += 1;
      reasons.push('进行中但未设项目截止日期');
    } else if (project.status === 'on_hold') {
      score += 2;
      reasons.push('项目处于暂停状态');
    } else if (project.status === 'completed') {
      score = 0;
      reasons.length = 0;
    }

    const level = score >= 8 ? 'critical' : score >= 5 ? 'high' : score >= 2 ? 'medium' : 'low';
    return {
      level,
      score,
      reasons,
      dataPoints: {
        taskCount: tasks.length,
        overdueTasks: overdueTasks.length,
        milestoneCount: milestones.length,
        overdueMilestones: overdueMilestones.length,
        openRisks: risks.length,
      },
    };
  }
}
