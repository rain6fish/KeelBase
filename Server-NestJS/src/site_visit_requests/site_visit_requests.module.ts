// SPDX-License-Identifier: Apache-2.0

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SiteVisitRequestsController } from './site_visit_requests.controller';
import { SiteVisitRequestsService } from './site_visit_requests.service';
import { SiteVisitRequest } from './site_visit_request.entity';

@Module({
  imports: [TypeOrmModule.forFeature([SiteVisitRequest])],
  controllers: [SiteVisitRequestsController],
  providers: [SiteVisitRequestsService],
  exports: [SiteVisitRequestsService],
})
export class SiteVisitRequestsModule {}
