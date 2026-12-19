// SPDX-License-Identifier: Apache-2.0

import { IsIn, IsInt, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import type { ShareObjectType } from '../share-token.service';

export class CreateShareTokenDto {
  @ApiProperty({ description: '分享对象类型', enum: ['event', 'todo'], example: 'event' })
  @IsIn(['event', 'todo'])
  objectType!: ShareObjectType;

  @ApiProperty({ description: '分享对象 id', example: 42 })
  @IsInt()
  @Min(1)
  objectId!: number;
}
