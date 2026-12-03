// SPDX-License-Identifier: Apache-2.0

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { User } from '../common/entities/user.entity';
import { WriteAcceptanceRow } from './entities/write-acceptance.entity';
import { WriteAcceptanceService } from './write-acceptance.service';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { DelegationTargetGuard } from './delegation-target.guard';
import { TargetAcceptanceController } from './target-acceptance.controller';
import { WriteAcceptanceReadController } from './write-acceptance-read.controller';

/**
 * R-11: KeelBase as a **target** — an inbound `Idempotency-Key`, the append-only record of what was
 * accepted, and the two read faces over it (the probe's machine route and the auditor's structured one).
 *
 * Exported so a write endpoint can opt in by importing this module and attaching
 * `IdempotencyInterceptor` — today `POST /api/v1/todos`.
 *
 * R-11：KeelBase 作为**目标** —— 入站 `Idempotency-Key`、只追加的受理记录，以及其上的两个读面（探针的
 * 机器路由与审计者的结构化路由）。
 *
 * 导出本模块，写端点即可通过 import 并挂 `IdempotencyInterceptor` 接入 —— 今日是 `POST /api/v1/todos`。
 */
@Module({
  imports: [TypeOrmModule.forFeature([WriteAcceptanceRow, User]), AuthModule],
  controllers: [TargetAcceptanceController, WriteAcceptanceReadController],
  providers: [WriteAcceptanceService, IdempotencyInterceptor, DelegationTargetGuard],
  exports: [WriteAcceptanceService, IdempotencyInterceptor, DelegationTargetGuard],
})
export class IdempotencyModule {}
