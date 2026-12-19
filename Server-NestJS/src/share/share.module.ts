// SPDX-License-Identifier: Apache-2.0

import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventsModule } from '../events/events.module';
import { TodosModule } from '../todos/todos.module';
import { ShareController } from './share.controller';
import { ShareService } from './share.service';
import { ShareTokenService } from './share-token.service';

/** P2-2 H5 share/deep-link: issue and resolve reuse the row-level read checks of events/todos.
 * P2-2 H5 分享/深链：签发与解析复用 events/todos 的行级可读性检查。 */
@Module({
  imports: [ConfigModule, EventsModule, TodosModule],
  controllers: [ShareController],
  providers: [ShareTokenService, ShareService],
})
export class ShareModule {}
