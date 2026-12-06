// SPDX-License-Identifier: Apache-2.0

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TodosController } from './todos.controller';
import { TargetTodosController } from './target-todos.controller';
import { TodosService } from './todos.service';
import { Todo } from './todo.entity';
import { OrgModule } from '../org/org.module';
import { WebhookModule } from '../webhooks/webhook.module';
import { IdempotencyModule } from '../idempotency/idempotency.module';
import { AuthModule } from '../auth/auth.module';
import { User } from '../common/entities/user.entity';

// R-11: `TargetTodosController` references `DelegationTargetGuard` by class in `@UseGuards`, and Nest
// instantiates such enhancers in the **controller's** module — so that module must be able to resolve
// the guard's own dependencies (the delegation service and the user repository), not merely import a
// module that exports the guard. AuthModule and the User repository are listed for that reason only.
// R-11：`TargetTodosController` 在 `@UseGuards` 里按类引用 `DelegationTargetGuard`，而 Nest 会在**控制器
// 所在模块**里实例化这类守卫 —— 故该模块必须能解析守卫自身的依赖（委托服务与用户仓库），只 import 一个
// 「导出该守卫」的模块不够。AuthModule 与 User 仓库仅为这一点而列。
//
// （阶段 4 环根治：该链末端已是叶子模块，普通 import 即可）
@Module({
  imports: [
    TypeOrmModule.forFeature([Todo, User]),
    OrgModule,
    WebhookModule,
    IdempotencyModule,
    AuthModule,
  ],
  controllers: [TodosController, TargetTodosController],
  providers: [TodosService],
  exports: [TodosService],
})
export class TodosModule {}
