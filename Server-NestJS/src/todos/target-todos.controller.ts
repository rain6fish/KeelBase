// SPDX-License-Identifier: Apache-2.0

import { Body, Controller, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/guards/public.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { FeatureFlag } from '../feature-flags/feature-flag.decorator';
import { DelegationTargetGuard } from '../idempotency/delegation-target.guard';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { IdempotentWrite } from '../idempotency/idempotent-write.decorator';
import { CreateTodoDto } from './dto/create-todo.dto';
import { TodosService } from './todos.service';

/**
 * R-11: the **write half** of the self-target channel — where a B-path proxy tool's `path` points when
 * the target is KeelBase itself.
 *
 * Why a separate route rather than letting `POST /api/v1/todos` take delegation tokens: the public route
 * authenticates session JWTs, and teaching the global session guard to also accept a 5-minute delegation
 * would let a delegation substitute for a login on every endpoint. This route carries its own authority
 * (delegation token, fixed audience `keelbase-self`, the user row still existing) and performs the same
 * business write through the same service, so there is one implementation of "create a todo" and two
 * honest ways to authorize it.
 *
 * The idempotency interceptor is attached here too: the proxy tool sends the ledger's `Idempotency-Key`
 * on its write, and this is where that key is accepted and recorded. The guard sets `request.user` from
 * the delegation subject, so the record names the real actor and the operation audit is not anonymous.
 *
 * R-11：自目标通道的**写半边** —— 当目标是 KeelBase 自己时，B 路径代理工具的 `path` 指向这里。
 *
 * 为什么不直接让 `POST /api/v1/todos` 接受委托 token：公开路由认证的是会话 JWT，而教全局会话守卫同时
 * 接受一个 5 分钟的委托，等于让委托在**每一个**端点上替代登录。本路由自带宽窄明确的授权（委托 token、
 * 固定 audience `keelbase-self`、用户行仍存在），并经**同一个服务**完成同一笔业务写 —— 「建待办」只有
 * 一份实现，而授权它有两条诚实的通道。
 *
 * 幂等拦截器同样挂在这里：代理工具在写上携带账本的 `Idempotency-Key`，这里就是受理并记录它的地方。
 * 守卫用委托主体设置 `request.user`，故记录写明真实操作人，操作审计也不会是匿名写。
 */
@ApiTags('幂等受理记录')
@FeatureFlag('todos')
@Controller({ path: 'target/todos', version: '1' })
export class TargetTodosController {
  constructor(private readonly todosService: TodosService) {}

  @Public()
  @UseGuards(DelegationTargetGuard)
  @UseInterceptors(IdempotencyInterceptor)
  @IdempotentWrite({ resultType: 'todo' })
  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: '同键重试不再创建；回放首次响应并带 Idempotency-Replayed: true',
  })
  @ApiOperation({ summary: '自目标写通道：以委托身份建待办（代理工具用）' })
  async create(@Body() dto: CreateTodoDto, @CurrentUser() user: JwtPayload) {
    return this.todosService.create(dto, user.sub);
  }
}
