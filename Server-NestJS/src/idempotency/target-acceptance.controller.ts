// SPDX-License-Identifier: Apache-2.0

import { Controller, Get, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/guards/public.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { Raw } from '../common/decorators/raw.decorator';
import { TARGET_STATUS, TARGET_STATUS_BASIS } from '../governance-core/target-status';
import { WriteAcceptanceService, type AcceptanceRecord } from './write-acceptance.service';
import { DelegationTargetGuard } from './delegation-target.guard';

/**
 * R-11: the **target-side status route** — the one a B-path tool's `statusPath` points at when KeelBase is
 * the target.
 *
 * The probe asks `GET .../{key}` with the writer's delegation identity and expects
 * `{"status": "executed" | "not_executed", "basis": "receipt"}`. The answer is read from our own
 * acceptance record, never from live objects, so it is honestly a **receipt** (§6.6, R-1).
 *
 * A key that was accepted but has no outcome yet answers `pending`; a failed one answers `failed`. The
 * probe does not recognise either as a verdict — deliberately. Folding them into `not_executed` would
 * license a retry the record does not support, and folding them into `executed` would assert a write that
 * may not have landed.
 *
 * `@Raw()` because this is a machine-to-machine contract: the probe reads `status` and `basis` off the
 * top-level body, and the console envelope would hide the whole answer inside `data`.
 *
 * R-11：**目标侧状态路由** —— 当 KeelBase 是目标时，B 路径工具的 `statusPath` 指向的那条。
 *
 * 探针携带写入者的委托身份询问 `GET .../{key}`，并期待 `{"status": ..., "basis": "receipt"}`。答案读自
 * 我们自己的受理记录、绝不读活对象，故它诚实地是一张**收据**（§6.6、R-1）。
 *
 * 已受理但尚无结局的键答 `pending`；失败过的答 `failed`。探针有意不把二者当成判决 —— 折进
 * `not_executed` 会授权一次记录并不支持的重试；折进 `executed` 则断言一次可能没落地的写。
 *
 * `@Raw()` 是因为这是机器对机器的契约：探针从顶层 body 读 `status` 与 `basis`，而控制台信封会把整个答案
 * 藏进 `data` 里。
 */
@ApiTags('幂等受理记录')
@Controller({ path: 'target/write-acceptances', version: '1' })
export class TargetAcceptanceController {
  constructor(private readonly acceptances: WriteAcceptanceService) {}

  @Public()
  @Raw()
  @UseGuards(DelegationTargetGuard)
  @Get(':key')
  @ApiOperation({ summary: '目标侧读受理记录（探针用，委托身份）' })
  async read(@Param('key') key: string, @CurrentUser() user: JwtPayload) {
    const record = await this.acceptances.read(key);
    const owner = record.events[0]?.actorUserId;
    // A key belongs to the actor who spent it. Saying `not_executed` about someone else's key would be a
    // false reading; a 403 would instead confirm that the key exists — an existence oracle over keys the
    // caller cannot otherwise enumerate. The sibling read face answers 404 for the same reason.
    // 键属于花掉它的主体。对别人的键说 `not_executed` 是假读数；而 403 会确认这个键存在 —— 对调用方
    // 本无法枚举的键构成存在性预言机。旁边的读面出于同一原因答 404。
    if (owner && owner !== String(user.sub)) {
      throw new NotFoundException('No acceptance record you may read for this key / 该键没有你可读的受理记录');
    }
    return this.answer(key, record);
  }

  private answer(key: string, record: AcceptanceRecord) {
    const accepted = record.events.find((e) => e.event === 'accepted');
    const base = { key, basis: TARGET_STATUS_BASIS.RECEIPT, acceptedAt: accepted?.at?.toISOString() };

    if (record.state === 'executed') {
      const completed = record.events.find((e) => e.event === 'completed');
      return {
        status: TARGET_STATUS.EXECUTED,
        ...base,
        resultType: completed?.resultType ?? null,
        resultId: completed?.resultId ?? null,
      };
    }
    if (record.state === 'pending') return { status: 'pending', ...base };
    if (record.state === 'failed') {
      const failed = record.events.find((e) => e.event === 'failed');
      return { status: 'failed', ...base, detail: failed?.detail ?? null };
    }
    // `not_accepted` — no write carrying this key can have executed. This is the one reading that says
    // "safe to send again", and it is the target's own record saying it.
    // `not_accepted` —— 携带该键的写不可能已执行。这是唯一能说「可以再发一次」的读数，且是目标自己的
    // 记录在说。
    return { status: TARGET_STATUS.NOT_EXECUTED, key, basis: TARGET_STATUS_BASIS.RECEIPT };
  }
}
