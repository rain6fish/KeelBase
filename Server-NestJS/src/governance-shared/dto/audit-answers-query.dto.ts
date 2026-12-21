// SPDX-License-Identifier: Apache-2.0

import { IsOptional, IsString, IsInt, Min, Max, IsDateString, MaxLength, IsBoolean } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';

/**
 * The export's own page size, separate from the list's: a list page is read on screen and 200 is
 * generous, while an export is read in a spreadsheet and 200 is a fragment. The cap still exists —
 * an unbounded export is a way to pull the whole table through one request.
 *
 * 导出自己的页大小，与列表分开：列表在屏幕上读，200 已经很宽；导出在表格里读，200 只是一小段。
 * 上限仍然保留 —— 无上限的导出就是一次请求把整张表拉走的办法。
 */
export class AuditAnswersQueryDto {
  @ApiPropertyOptional({ description: '业务对象类型（与 objectId 成对；见 GET /audit/object-types）' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  objectType?: string;

  @ApiPropertyOptional({ description: '业务对象 id（与 objectType 成对）' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  objectId?: number;

  @ApiPropertyOptional({ description: '起始时间（ISO 8601）' })
  @IsOptional()
  @IsDateString()
  since?: string;

  @ApiPropertyOptional({ description: '结束时间（ISO 8601）' })
  @IsOptional()
  @IsDateString()
  until?: string;

  @ApiPropertyOptional({ description: '最多导出的记录数', default: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number = 500;

  /**
   * R-16 / R-19: append the opt-in columns (Approver, Executor, Authority). Off by default so every
   * existing download keeps its six columns; `1` / `true` turns it on.
   *
   * R-16 / R-19：追加可选列（批准人、执行方、权限）。默认关，故每一份已有下载仍是六列；`1` / `true`
   * 打开。
   */
  @ApiPropertyOptional({ description: '追加可选列（Approver / Executor / Authority）', default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === '1' || value === 'true')
  @IsBoolean()
  includeRoles?: boolean;
}
