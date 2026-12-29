// SPDX-License-Identifier: Apache-2.0

import { Injectable, NotFoundException, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Like, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { subject } from '@casl/ability';
import { SiteVisitRequest } from './site_visit_request.entity';
import { CreateSiteVisitRequestDto } from './dto/create-site_visit_request.dto';
import { UpdateSiteVisitRequestDto } from './dto/update-site_visit_request.dto';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import { DAY_MS, utcDay, utcWeekOf } from '../common/time/utc-week';

/** 列表 `?q=` 匹配的列（spec 的 string / text 字段，按声明顺序）。 */
const SITE_VISIT_REQUEST_SEARCH_COLUMNS = ['title', 'note'];

@Injectable()
export class SiteVisitRequestsService {
  constructor(
    @InjectRepository(SiteVisitRequest)
    private readonly site_visit_requestsRepository: Repository<SiteVisitRequest>,
  ) {}


  /**
   * Create. The two Business Spec rules live here because the thin protocol cannot express them
   * (they are `unmapped[]` items, see docs/business-spec.md): a plan must name a customer and a
   * visit date, the date must fall within the next 7 days, and the same customer cannot get a
   * second plan in the same week.
   *
   * 创建。两条 Business Spec 规则落在这里，因为薄协议表达不了业务规则（见 docs/business-spec.md 的
   * `unmapped[]`）：计划必须指明客户与拜访日期，日期须落在未来 7 天内，同一客户同一周内不得重复。
   */
  async create(dto: CreateSiteVisitRequestDto, userId: number): Promise<SiteVisitRequest> {
    if (dto.customerId == null) throw new BadRequestException('拜访计划必须指向一个客户');
    if (dto.visitDate == null) throw new BadRequestException('拜访计划必须写明拜访日期');
    this.assertVisitDateInWindow(dto.visitDate);
    await this.assertNoDuplicateInWeek(dto.customerId, userId);
    this.assertAttachments(dto.attachments);

    const entity = this.site_visit_requestsRepository.create({
      ...dto,
      userId,
    });
    return this.site_visit_requestsRepository.save(entity);
  }

  /** Rule 2: the visit date must fall within the next 7 days, today included. / 规则 2：拜访日期须在未来 7 天内（含今天）。 */
  private assertVisitDateInWindow(visitDate: string): void {
    const visit = new Date(visitDate);
    if (Number.isNaN(visit.getTime())) throw new BadRequestException('拜访日期不是合法日期');
    const today = utcDay(new Date());
    if (visit < today || visit.getTime() >= today.getTime() + 8 * DAY_MS) {
      throw new BadRequestException('拜访日期必须落在未来 7 天内');
    }
  }

  /**
   * Rule 1: one plan per customer per week. The week is the natural week of the creation moment
   * (Monday-based, UTC days), scoped to the owner — the same convention the user ruled for
   * follow-up plans on 2026-09-28, so two salespeople may plan the same customer independently.
   *
   * 规则 1：同一客户同一周内只允许一份计划。「同一周」取创建时刻所在自然周（周一起算、按 UTC 日切），
   * 并按属主收窄 —— 沿用用户 2026-09-28 对跟进计划的裁定，两位销售可各自为同一客户排计划。
   */
  private async assertNoDuplicateInWeek(customerId: number, userId: number): Promise<void> {
    const { start, endExclusive } = utcWeekOf(new Date());
    const existing = await this.site_visit_requestsRepository.findOne({
      where: {
        userId,
        customerId,
        createdAt: Between(start, new Date(endExclusive.getTime() - 1)),
      },
    });
    if (existing) throw new ConflictException('本周已为该客户建立过拜访计划');
  }

  /**
   * `attachments` is the Business Spec `json` field, which the thin protocol cannot express and
   * which AGENTS.md §3 therefore leaves as a hand-written extension. The legacy export uses
   * `{"files":["quote.pdf"]}`; keep that shape checkable instead of storing arbitrary text.
   *
   * `attachments` 是 Business Spec 的 `json` 字段，薄协议表达不了，故按 AGENTS.md §3 手写扩展。
   * 存量导出用 `{"files":["quote.pdf"]}`；这里把该形状校验住，而不是把任意文本直接入库。
   */
  private assertAttachments(value: unknown): void {
    if (value == null) return;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('attachments 必须是 JSON 对象');
    }
    const files = (value as Record<string, unknown>).files;
    if (files === undefined) return;
    if (!Array.isArray(files) || files.some((file) => typeof file !== 'string' || file.trim() === '')) {
      throw new BadRequestException('attachments.files 必须是非空字符串数组');
    }
  }

  async findAll(userId: number, q?: string, customerId?: number): Promise<SiteVisitRequest[]> {
    if (customerId !== undefined && (!Number.isInteger(customerId) || customerId <= 0)) {
      throw new BadRequestException('customerId 必须是正整数');
    }
    const keyword = q?.trim();
    // Every arm carries the ownership condition, so a hit on any column still stays the caller's
    // own rows. `customerId` is the hand-written half of the relation (AGENTS.md §3) and narrows
    // the same owner-scoped set.
    // 每条分支各自带归属条件，故任何一列命中都仍限在调用方自己的行内。`customerId` 是关联字段的
    // 手写半边（AGENTS.md §3），只在同一属主范围内再收窄。
    const scope: Record<string, unknown> = customerId === undefined ? { userId } : { userId, customerId };
    const where = keyword
      ? SITE_VISIT_REQUEST_SEARCH_COLUMNS.map((column) => ({ ...scope, [column]: Like(`%${keyword}%`) }))
      : scope;
    return this.site_visit_requestsRepository.find({
      where,
      order: { createdAt: 'DESC' },
    });
  }

  /** 管理端：全量列表（无 userId 过滤，admin） */
  async findAllForAdmin(): Promise<SiteVisitRequest[]> {
    return this.site_visit_requestsRepository.find({ order: { createdAt: 'DESC' } });
  }

  /** 管理端：删除任意（软删进回收站，admin） */
  async removeAsAdmin(id: number): Promise<void> {
    await this.site_visit_requestsRepository.softDelete(id);
  }

  async findOne(id: number, ability: AppAbility): Promise<SiteVisitRequest> {
    const entity = await this.site_visit_requestsRepository.findOne({ where: { id }, });
    if (!entity) throw new NotFoundException('SiteVisitRequest not found');
    if (ability.cannot('read', subject('SiteVisitRequest', entity))) {
      throw new ForbiddenException('无权访问此拜访计划');
    }
    return entity;
  }

  async update(id: number, dto: UpdateSiteVisitRequestDto, ability: AppAbility): Promise<SiteVisitRequest> {
    const entity = await this.findOne(id, ability);
    const { version, ...fields } = dto;
    if ('attachments' in fields) this.assertAttachments(fields.attachments);
    // TypeORM's DeepPartial cannot describe an open JSON object (`Record<string, unknown>`); the
    // runtime value has already passed assertAttachments and is stored as simple-json.
    //
    // The conditional update is the **only** arbiter: the row is written only while it is still at
    // the version the caller read, so two writers cannot both succeed.
    //
    // Note what is deliberately *not* used: save(). A version column bumps on write but does not
    // guard the write — checked against the SQL the driver actually emits, the UPDATE carries no
    // version predicate — so a stale save silently overwrites. Zero rows affected is the conflict.
    //
    // 条件更新是**唯一**仲裁点：只有当行仍停在调用方读到的那个版本时才写入，故两个写入者不可能都成功。
    //
    // 这里刻意**不用** save()：版本列会在写入时自增，却不为写入设防 —— 按驱动实发的 SQL 核过，
    // 那条 UPDATE 里没有版本判据 —— 于是一次陈旧的保存就是无声覆盖。「影响 0 行」即冲突。
    //
    // TypeORM 的 DeepPartial 描述不了开放式 JSON 对象（`Record<string, unknown>`）；该值在运行时
    // 已过 assertAttachments，并按 simple-json 入库。
    const patch = { ...fields, version: () => 'version + 1' } as QueryDeepPartialEntity<SiteVisitRequest>;
    const result = await this.site_visit_requestsRepository.update(
      { id: entity.id, version },
      patch,
    );
    if (!result.affected) {
      throw new ConflictException('该记录已被他人修改，请刷新后重试');
    }
    return this.findOne(id, ability);
  }

  async remove(id: number, ability: AppAbility): Promise<void> {
    const entity = await this.findOne(id, ability);
    // RG-3 软删除：置 deleted_at，管理台回收站可恢复
    await this.site_visit_requestsRepository.softDelete(entity.id);
  }
}
