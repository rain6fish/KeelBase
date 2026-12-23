// SPDX-License-Identifier: Apache-2.0

import { Injectable, NotFoundException, ForbiddenException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, Like } from 'typeorm';
import { subject } from '@casl/ability';
import { CrmCustomer } from './crm-customer.entity';
import { CrmOrder } from './crm-order.entity';
import { CrmActivity } from './crm-activity.entity';
import { CrmTask } from './crm-task.entity';
import { CrmRisk } from './crm-risk.entity';
import { CrmOpportunity, OPPORTUNITY_STAGES } from './crm-opportunity.entity';
import { CrmContact } from './crm-contact.entity';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/create-customer.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateActivityDto } from './dto/create-activity.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { CreateRiskDto } from './dto/create-risk.dto';
import { CreateOpportunityDto } from './dto/create-opportunity.dto';
import { UpdateOpportunityDto } from './dto/update-opportunity.dto';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import { assertCustomerOwner, assertCustomerReadable } from './customer-ownership';
import { OrgService } from '../org/org.service';
import { DataScopeService } from '../authz/data-scope.service';
import { resolveScopeDescriptor } from '../common/scope/scope-resolution';
import { buildScopeWhere, rowInScope } from '../common/scope/scope-where';
import { paginated } from '../common/dto/paginated';

/** 客户列表筛选 */
export interface CustomerFilter {
  page?: number;
  limit?: number;
  status?: string;
  riskLevel?: string;
  keyword?: string;
}

/**
 * AI CRM：客户 / 订单 / 跟进 / 任务 / 风险 服务。
 * 所有权 = userId（本人 / 管理员经 CASL），AI 工具按同一数据范围运行。
 */
@Injectable()
export class CrmService {
  constructor(
    @InjectRepository(CrmCustomer)
    private readonly customers: Repository<CrmCustomer>,
    @InjectRepository(CrmOrder)
    private readonly orders: Repository<CrmOrder>,
    @InjectRepository(CrmActivity)
    private readonly activities: Repository<CrmActivity>,
    @InjectRepository(CrmTask)
    private readonly tasks: Repository<CrmTask>,
    @InjectRepository(CrmRisk)
    private readonly risks: Repository<CrmRisk>,
    @InjectRepository(CrmOpportunity)
    private readonly opportunities: Repository<CrmOpportunity>,
    @InjectRepository(CrmContact)
    private readonly contacts: Repository<CrmContact>,
    private readonly org: OrgService,
    @Optional() private readonly dataScope?: DataScopeService,
  ) {}

  /**
   * The caller's data scope for CRM customers: role configuration when present, the built-in default
   * (owner-only) otherwise. Missing configuration only ever tightens.
   *
   * 调用方在 CRM 客户上的数据范围：有角色配置用它，否则用内置默认（仅本人）。配置缺失只会收紧。
   */
  private async _scopeFor(userId: number) {
    return resolveScopeDescriptor(userId, 'CrmCustomer', this.org, this.dataScope);
  }

  // ── Customer CRUD ─────────────────────────────────────────

  async createCustomer(
    dto: CreateCustomerDto,
    userId: number,
  ): Promise<CrmCustomer> {
    // 权限-2：写入时盖章 org/dept（供部门/组织数据范围过滤；null = 仅 owner 可见）
    const ctx = await this.org.getUserOrgContext(userId);
    const entity = this.customers.create({
      ...dto,
      userId,
      orgId: ctx?.orgId ?? null,
      deptId: ctx?.deptId ?? null,
    });
    return this.customers.save(entity);
  }

  async listCustomers(
    userId: number,
    filter: CustomerFilter = {},
  ): Promise<{ items: CrmCustomer[]; total: number }> {
    const page = Math.max(1, filter.page ?? 1);
    const limit = Math.min(100, Math.max(1, filter.limit ?? 20));
    // The scope arms are the base of every filter, never a substitute for them: a keyword hit on any
    // column still cannot escape the caller's scope. An empty list is the level-`all` shape (no
    // row-level constraint), and the filters apply there too.
    // 范围分支是每个过滤条件的**基座**，不是它的替代：任何一列命中都逃不出调用方范围。空列表即
    // level-`all` 的形状（无行级约束），过滤在那里同样生效。
    const scopeArms = buildScopeWhere<Record<string, unknown>>(await this._scopeFor(userId), 'CrmCustomer') ?? [{}];
    let where: Array<Record<string, unknown>> = scopeArms.map((arm) => ({ ...arm }));

    if (filter.status) where = where.map((arm) => ({ ...arm, status: filter.status }));
    if (filter.riskLevel) where = where.map((arm) => ({ ...arm, riskLevel: filter.riskLevel }));
    if (filter.keyword) {
      const kw = `%${filter.keyword}%`;
      where = where.flatMap((arm) => [
        { ...arm, name: Like(kw) },
        { ...arm, company: Like(kw) },
        { ...arm, email: Like(kw) },
      ]);
    }

    const [items, total] = await this.customers.findAndCount({
      where: where as never,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return paginated(items, total, page, limit);
  }

  /**
   * Read: the caller's own row (CASL) or a row inside their resolved data scope. Kept in step with
   * `listCustomers`, so a customer that shows up in the list is never refused on the detail path.
   *
   * 读：调用方本人的行（CASL），或落在其数据范围内的行。与 `listCustomers` 保持同一口径，
   * 故列表里看得见的客户，明细路径上不会被反拒。
   */
  async getCustomer(id: number, ability: AppAbility, userId: number): Promise<CrmCustomer> {
    const entity = await this.customers.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('客户不存在');
    if (ability.can('read', subject('CrmCustomer', entity))) return entity;
    const descriptor = await this._scopeFor(userId);
    if (rowInScope(entity as unknown as Record<string, unknown>, descriptor, 'CrmCustomer')) {
      return entity;
    }
    throw new ForbiddenException('无权访问此客户');
  }

  /** Write: owner or admin only — role-configured scope must not grant a write. */
  /* 写：仅归属人或管理员 —— 角色配置的数据范围不得授予写权限。 */
  private async _getCustomerForWrite(id: number, ability: AppAbility): Promise<CrmCustomer> {
    const entity = await this.customers.findOne({ where: { id } });
    if (!entity) throw new NotFoundException('客户不存在');
    if (ability.cannot('manage', subject('CrmCustomer', entity))) {
      throw new ForbiddenException('无权访问此客户');
    }
    return entity;
  }

  async updateCustomer(
    id: number,
    dto: UpdateCustomerDto,
    ability: AppAbility,
  ): Promise<CrmCustomer> {
    const entity = await this._getCustomerForWrite(id, ability);
    Object.assign(entity, dto);
    return this.customers.save(entity);
  }

  async removeCustomer(id: number, ability: AppAbility): Promise<void> {
    const entity = await this._getCustomerForWrite(id, ability);
    await this.customers.softDelete(entity.id);
  }

  /** 客户详情聚合：客户 + 订单 + 跟进 + 任务 + 风险（Flutter 详情页一次请求） */
  async getCustomerDetail(
    id: number,
    ability: AppAbility,
    userId: number,
  ): Promise<{
    customer: CrmCustomer;
    orders: CrmOrder[];
    activities: CrmActivity[];
    tasks: CrmTask[];
    risks: CrmRisk[];
    opportunities: CrmOpportunity[];
    contacts: CrmContact[];
  }> {
    const customer = await this.getCustomer(id, ability, userId);
    // Children follow the parent's access: once the customer is readable, every row filed under it
    // is part of that customer. Filtering by the caller's own id here would hide teammates' rows on
    // a customer they can see — the half-isolation this change removes.
    // 子行跟随父对象的访问：客户可读，则其名下每一行都属于该客户。这里若再按调用方 id 过滤，
    // 会让看得见的客户上、同事建的行消失 —— 正是本次要去掉的那半套隔离。
    const [orders, activities, tasks, risks, opportunities, contacts] = await Promise.all([
      this.orders.find({ where: { customerId: id }, order: { orderDate: 'DESC' } }),
      this.activities.find({ where: { customerId: id }, order: { happenedAt: 'DESC' } }),
      this.tasks.find({ where: { customerId: id }, order: { createdAt: 'DESC' } }),
      this.risks.find({ where: { customerId: id }, order: { detectedAt: 'DESC' } }),
      this.opportunities.find({ where: { customerId: id }, order: { expectedCloseDate: 'ASC' } }),
      this.contacts.find({ where: { customerId: id }, order: { isPrimary: 'DESC' } }),
    ]);
    return { customer, orders, activities, tasks, risks, opportunities, contacts };
  }

  /**
   * Customer 360 全景数据（AI Summary 工具用）：数据范围校验后聚合全部子资源。
   * 与 getCustomerDetail 不同——不依赖 CASL ability，直接以数据范围校验（AI 工具无 ability 对象）。
   */
  async getCustomer360Data(
    customerId: number,
    userId: number,
  ): Promise<{
    customer: CrmCustomer | null;
    orders: CrmOrder[];
    activities: CrmActivity[];
    tasks: CrmTask[];
    risks: CrmRisk[];
    opportunities: CrmOpportunity[];
    contacts: CrmContact[];
  }> {
    const customer = await assertCustomerReadable(
      this.customers,
      customerId,
      await this._scopeFor(userId),
    );
    const [orders, activities, tasks, risks, opportunities, contacts] = await Promise.all([
      this.orders.find({ where: { customerId }, order: { orderDate: 'DESC' } }),
      this.activities.find({ where: { customerId }, order: { happenedAt: 'DESC' } }),
      this.tasks.find({ where: { customerId }, order: { createdAt: 'DESC' } }),
      this.risks.find({ where: { customerId }, order: { detectedAt: 'DESC' } }),
      this.opportunities.find({ where: { customerId }, order: { expectedCloseDate: 'ASC' } }),
      this.contacts.find({ where: { customerId }, order: { isPrimary: 'DESC' } }),
    ]);
    return { customer, orders, activities, tasks, risks, opportunities, contacts };
  }

  // ── Children（订单 / 跟进 / 任务 / 风险）────────────────────

  async listOrders(customerId: number, userId: number): Promise<CrmOrder[]> {
    await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
    return this.orders.find({ where: { customerId }, order: { orderDate: 'DESC' } });
  }

  async createOrder(
    customerId: number,
    dto: CreateOrderDto,
    userId: number,
  ): Promise<CrmOrder> {
    await assertCustomerOwner(this.customers, customerId, userId);
    return this.orders.save(
      this.orders.create({
        ...dto,
        orderDate: dto.orderDate ? new Date(dto.orderDate) : undefined,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        customerId,
        userId,
      }),
    );
  }

  // ── Customer 360：销售机会（P0 §10，Opportunity）──────────────

  async listOpportunities(customerId: number, userId: number): Promise<CrmOpportunity[]> {
    await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
    return this.opportunities.find({ where: { customerId }, order: { expectedCloseDate: 'ASC' } });
  }

  async createOpportunity(
    customerId: number,
    dto: CreateOpportunityDto,
    userId: number,
  ): Promise<CrmOpportunity> {
    await assertCustomerOwner(this.customers, customerId, userId);
    return this.opportunities.save(
      this.opportunities.create({
        ...dto,
        expectedCloseDate: dto.expectedCloseDate ? new Date(dto.expectedCloseDate) : undefined,
        customerId,
        userId,
      }),
    );
  }

  async updateOpportunity(
    customerId: number,
    opportunityId: number,
    dto: UpdateOpportunityDto,
    userId: number,
  ): Promise<CrmOpportunity> {
    await assertCustomerOwner(this.customers, customerId, userId);
    const opp = await this.opportunities.findOne({ where: { id: opportunityId, customerId, userId } });
    if (!opp) throw new NotFoundException('销售机会不存在或无权访问');
    Object.assign(opp, {
      ...dto,
      expectedCloseDate: dto.expectedCloseDate ? new Date(dto.expectedCloseDate) : undefined,
    });
    return this.opportunities.save(opp);
  }

  async removeOpportunity(
    customerId: number,
    opportunityId: number,
    userId: number,
  ): Promise<void> {
    await assertCustomerOwner(this.customers, customerId, userId);
    const opp = await this.opportunities.findOne({ where: { id: opportunityId, customerId, userId } });
    if (!opp) throw new NotFoundException('销售机会不存在或无权访问');
    await this.opportunities.remove(opp);
  }

  // ── Customer 360：联系人（P0 §10，Contact）───────────────

  async listContacts(customerId: number, userId: number): Promise<CrmContact[]> {
    await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
    return this.contacts.find({ where: { customerId }, order: { isPrimary: 'DESC' } });
  }

  async createContact(
    customerId: number,
    dto: CreateContactDto,
    userId: number,
  ): Promise<CrmContact> {
    await assertCustomerOwner(this.customers, customerId, userId);
    return this.contacts.save(this.contacts.create({ ...dto, customerId, userId }));
  }

  async updateContact(
    customerId: number,
    contactId: number,
    dto: UpdateContactDto,
    userId: number,
  ): Promise<CrmContact> {
    await assertCustomerOwner(this.customers, customerId, userId);
    const contact = await this.contacts.findOne({ where: { id: contactId, customerId, userId } });
    if (!contact) throw new NotFoundException('联系人不存在或无权访问');
    Object.assign(contact, dto);
    return this.contacts.save(contact);
  }

  async removeContact(customerId: number, contactId: number, userId: number): Promise<void> {
    await assertCustomerOwner(this.customers, customerId, userId);
    const contact = await this.contacts.findOne({ where: { id: contactId, customerId, userId } });
    if (!contact) throw new NotFoundException('联系人不存在或无权访问');
    await this.contacts.remove(contact);
  }

  async listActivities(customerId: number, userId: number): Promise<CrmActivity[]> {
    await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
    return this.activities.find({ where: { customerId }, order: { happenedAt: 'DESC' } });
  }

  async createActivity(
    customerId: number,
    dto: CreateActivityDto,
    userId: number,
  ): Promise<CrmActivity> {
    await assertCustomerOwner(this.customers, customerId, userId);
    return this.activities.save(
      this.activities.create({
        ...dto,
        customerId,
        userId,
        happenedAt: dto.happenedAt ? new Date(dto.happenedAt) : new Date(),
      }),
    );
  }

  /** 任务列表（可按客户过滤；AI 写工具 create_followup_task 复用） */
  async listTasks(
    userId: number,
    customerId?: number,
  ): Promise<{ items: CrmTask[]; total: number }> {
    // With a customer in hand the list follows that customer's access (parent-based); without one it
    // stays "my tasks", which is a personal to-do view rather than a scoped read.
    // 给了客户时按该客户的访问范围（父对象派生）；没给则是「我的任务」——个人待办视图，不是范围读。
    let where: Record<string, unknown> = { userId };
    if (customerId != null) {
      await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
      where = { customerId };
    }
    const [items, total] = await this.tasks.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      take: 100,
    });
    return { items, total };
  }

  /** 创建跟进任务（AI 写工具 create_followup_task 的目标；customerId 可选） */
  async createTask(
    dto: CreateTaskDto,
    userId: number,
  ): Promise<CrmTask> {
    if (dto.customerId != null) {
      await assertCustomerOwner(this.customers, Number(dto.customerId), userId);
    }
    return this.tasks.save(
      this.tasks.create({
        ...dto,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        userId,
      }),
    );
  }

  async completeTask(id: number, userId: number): Promise<CrmTask> {
    const task = await this.tasks.findOne({ where: { id, userId } });
    if (!task) throw new NotFoundException('任务不存在');
    task.status = 'completed';
    return this.tasks.save(task);
  }

  async listRisks(customerId: number, userId: number): Promise<CrmRisk[]> {
    await assertCustomerReadable(this.customers, customerId, await this._scopeFor(userId));
    return this.risks.find({ where: { customerId }, order: { detectedAt: 'DESC' } });
  }

  async createRisk(
    customerId: number,
    dto: CreateRiskDto,
    userId: number,
  ): Promise<CrmRisk> {
    await assertCustomerOwner(this.customers, customerId, userId);
    return this.risks.save(
      this.risks.create({
        ...dto,
        customerId,
        userId,
        detectedAt: dto.detectedAt ? new Date(dto.detectedAt) : new Date(),
        resolvedAt: dto.resolvedAt ? new Date(dto.resolvedAt) : undefined,
      }),
    );
  }

}
