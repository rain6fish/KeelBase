// SPDX-License-Identifier: Apache-2.0

import { Controller, Get, Post, Patch, Delete, Body, Param, HttpCode, HttpStatus, ParseIntPipe, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SiteVisitRequestsService } from './site_visit_requests.service';
import { CreateSiteVisitRequestDto } from './dto/create-site_visit_request.dto';
import { UpdateSiteVisitRequestDto } from './dto/update-site_visit_request.dto';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CurrentAbility } from '../common/casl/current-ability.decorator';
import { CheckPolicies } from '../common/casl/check-policies.decorator';
import { FeatureFlag } from '../feature-flags/feature-flag.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import type { AppAbility } from '../common/casl/casl-ability.factory';

@ApiTags('拜访计划')
@ApiBearerAuth()
@FeatureFlag('site_visit_requests')
@Controller({ path: 'site_visit_requests', version: '1' })
export class SiteVisitRequestsController {
  constructor(private readonly site_visit_requestsService: SiteVisitRequestsService) {}

  // 管理端：全量列表（admin，供 Web-Admin-Vue 管理页）
  @Get('admin/all')
  @ApiOperation({ summary: '管理端：全量拜访计划列表' })
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async findAllForAdmin() {
    return this.site_visit_requestsService.findAllForAdmin();
  }

  // 管理端：删除任意（admin，软删进回收站）
  @Delete('admin/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '管理端：删除任意拜访计划' })
  @CheckPolicies((ability) => ability.can('manage', 'all'))
  async removeAsAdmin(@Param('id', ParseIntPipe) id: number) {
    await this.site_visit_requestsService.removeAsAdmin(id);
    return null;
  }

  @Post()
  @ApiOperation({ summary: '创建拜访计划' })
  async create(@Body() dto: CreateSiteVisitRequestDto, @CurrentUser() user: JwtPayload) {
    return this.site_visit_requestsService.create(dto, user.sub);
  }

  @Get()
  @ApiOperation({ summary: '获取我的拜访计划列表（可按客户收窄）' })
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query('q') q?: string,
    @Query('customerId', new ParseIntPipe({ optional: true })) customerId?: number,
  ) {
    return this.site_visit_requestsService.findAll(user.sub, q, customerId);
  }

  @Patch(':id')
  @ApiOperation({ summary: '更新拜访计划' })
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateSiteVisitRequestDto,
    @CurrentUser() user: JwtPayload,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.site_visit_requestsService.update(id, dto, ability);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '删除拜访计划' })
  async remove(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
    @CurrentAbility() ability: AppAbility,
  ) {
    await this.site_visit_requestsService.remove(id, ability);
    return null;
  }
}
