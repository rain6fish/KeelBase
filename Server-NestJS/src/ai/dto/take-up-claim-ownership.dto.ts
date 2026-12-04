// SPDX-License-Identifier: Apache-2.0

import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * R-14: the note a take-up may carry. It is optional — taking a relation up is a complete act on its
 * own, and the event already records who and when. What it may **not** carry is an authority: a
 * take-up grants investigation only, and a redo is not the participant's to grant.
 *
 * R-14：接手可附带的说明。它是可选的 —— 接过关系本身就是一次完整的动作，事件已记下谁、何时。
 * 它**不能**携带的是授权：接手只授予调查，而重做不是参与者能给的东西。
 */
export class TakeUpClaimOwnershipDto {
  @ApiPropertyOptional({ description: '接手说明（可选，原样记入归属事件）', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
