// SPDX-License-Identifier: Apache-2.0

import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../common/entities/user.entity';
import { WriteAcceptanceService, type AcceptanceRecord } from './write-acceptance.service';
import type { WriteAcceptanceRow } from './entities/write-acceptance.entity';

/**
 * R-11 criterion ⑤: the acceptance record as an **auditor reads it** — structured fields, no prose.
 *
 * Every event is projected onto the same columns with the same names; `state` is one of four words. A
 * reader (or a report) answers "was this key accepted, by whom, through which endpoint, and what did it
 * produce" without parsing a sentence. The response body is intentionally not projected here: it is the
 * replay payload, not evidence, and it may carry business data.
 *
 * Keys belong to the user who spent them; an administrator may read any. A non-owner asking about a key
 * someone else spent gets 404 rather than a reading — "not accepted" would be false, and "accepted by
 * someone else" is not this caller's business.
 *
 * R-11 判据 ⑤：**审计者读到**的受理记录 —— 结构化字段，没有散文。
 *
 * 每个事件投到同名列上；`state` 是四个词之一。读者（或报表）无需解析任何一句话，就能回答「这个键受理过吗、
 * 谁、经哪个端点、产出了什么」。响应正文有意不投影：它是回放载荷、不是证据，且可能带业务数据。
 *
 * 键属于花掉它的用户；管理员可读任意键。非属主询问别人花掉的键得到 404 而不是一份读数 —— 「未受理」是假话，
 * 而「被别人受理了」不是这位调用者的事。
 */
@ApiTags('幂等受理记录')
@ApiBearerAuth()
@Controller({ path: 'write-acceptances', version: '1' })
export class WriteAcceptanceReadController {
  constructor(private readonly acceptances: WriteAcceptanceService) {}

  @Get(':key')
  @ApiOperation({ summary: '查受理记录（本人或管理员；结构化字段）' })
  async read(@Param('key') key: string, @CurrentUser() user: JwtPayload) {
    const record: AcceptanceRecord = await this.acceptances.read(key);
    const owner = record.events[0]?.actorUserId;
    if (owner && owner !== String(user.sub) && user.role !== UserRole.ADMIN) {
      throw new NotFoundException('No acceptance record you may read for this key / 该键没有你可读的受理记录');
    }
    return {
      key,
      state: record.state,
      events: record.events.map((event) => this.project(event)),
    };
  }

  private project(event: WriteAcceptanceRow) {
    return {
      event: event.event,
      endpoint: event.endpoint,
      actorUserId: event.actorUserId,
      requestHash: event.requestHash,
      resultType: event.resultType ?? null,
      resultId: event.resultId ?? null,
      detail: event.detail ?? null,
      at: event.at,
    };
  }
}
