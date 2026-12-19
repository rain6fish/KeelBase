// SPDX-License-Identifier: Apache-2.0

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentAbility } from '../common/casl/current-ability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AppAbility } from '../common/casl/casl-ability.factory';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { CreateShareTokenDto } from './dto/create-share-token.dto';
import { ShareService } from './share.service';

/**
 * P2-2 H5 share/deep-link: authenticated issue + resolve. The surface is gated by configuration,
 * not by a feature flag: without a valid `WECHAT_SHARE_TOKEN_KEY` both endpoints answer 404.
 *
 * P2-2 H5 分享/深链：认证后签发与解析。开关由配置判定，不占通用特性开关：
 * 没有合法 `WECHAT_SHARE_TOKEN_KEY` 时两个端点都答 404。
 */
@ApiTags('分享')
@ApiBearerAuth()
@Controller({ path: 'share-tokens', version: '1' })
export class ShareController {
  constructor(private readonly shareService: ShareService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: '签发分享 token（签发前复核分享者可读）' })
  @ApiCreatedResponse({ description: '签发成功' })
  create(
    @Body() dto: CreateShareTokenDto,
    @CurrentUser() user: JwtPayload,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.shareService.createToken(dto.objectType, dto.objectId, user, ability);
  }

  @Get(':token')
  @ApiOperation({ summary: '解析分享 token（重跑 CASL / 行级范围）' })
  @ApiOkResponse({ description: '解析成功' })
  resolve(
    @Param('token') token: string,
    @CurrentUser() user: JwtPayload,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.shareService.resolve(token, user, ability);
  }
}
