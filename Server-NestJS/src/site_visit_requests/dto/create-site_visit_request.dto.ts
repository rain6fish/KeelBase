// SPDX-License-Identifier: Apache-2.0

import { IsDateString, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSiteVisitRequestDto {
  @ApiProperty({ description: 'title' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ description: 'visitDate' })
  @IsDateString()
  @IsOptional()
  visitDate?: string;

  @ApiPropertyOptional({ description: 'note' })
  @IsString()
  @IsOptional()
  note?: string;

  @ApiProperty({ description: 'status', enum: ['planned', 'done', 'cancelled'] })
  @IsString()
  @IsNotEmpty()
  @IsIn(['planned', 'done', 'cancelled'])
  status!: string;

  @ApiPropertyOptional({ description: 'customerId' })
  @IsInt()
  @IsOptional()
  customerId?: number;

  @ApiPropertyOptional({ description: 'attachments（Business Spec 手写扩展，JSON）', type: Object })
  @IsOptional()
  @IsObject()
  attachments?: Record<string, unknown>;
}
