// SPDX-License-Identifier: Apache-2.0

/**
 * Customer access predicates — one home for the rule, reached from both the CRUD and the analytics side.
 *
 * Two paths, deliberately different:
 *  - writes (create/update/delete, and anything that changes a child row) are **owner-only**;
 *  - reads follow the caller's data scope (role configuration first, owner-only default), the same
 *    predicate the list query uses (`buildScopeWhere` / `rowInScope`), so a row that shows up in the
 *    list is never refused on the detail path.
 *
 * Neither distinguishes "missing" from "not yours": both answer 404, so the status code cannot be
 * used to enumerate other people's customers.
 *
 * 客户访问谓词 —— 规则只有这一处，CRUD 与分析两侧都从这里走。
 *
 * 两条路径，刻意不同：
 *  - 写（建/改/删，以及任何改子行动作）**仅限归属人**；
 *  - 读跟随调用方的数据范围（角色配置优先、缺省仅本人），与列表查询**同一判据**
 *    （`buildScopeWhere` / `rowInScope`），故列表里看得见的行，明细上不会被反拒。
 *
 * 两者都不区分「不存在」与「不属于你」：一律 404，状态码不能用来枚举他人客户。
 */
import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { CrmCustomer } from './crm-customer.entity';
import type { ScopeDescriptor } from '../common/scope/scope.types';
import { rowInScope } from '../common/scope/scope-where';

/** Write path: the caller owns the customer. Writes never widen with role-configured scope. */
/* 写路径：客户归调用方所有。写操作绝不随角色配置的数据范围放宽。 */
export async function assertCustomerOwner(
  customers: Repository<CrmCustomer>,
  customerId: number,
  userId: number,
): Promise<CrmCustomer> {
  const customer = await customers.findOne({ where: { id: customerId, userId } });
  if (!customer) throw new NotFoundException('客户不存在或无权访问');
  return customer;
}

/** Read path: the customer is the caller's own, or inside their resolved data scope. */
/* 读路径：客户归调用方本人，或落在其解析后的数据范围内。 */
export async function assertCustomerReadable(
  customers: Repository<CrmCustomer>,
  customerId: number,
  descriptor: ScopeDescriptor,
): Promise<CrmCustomer> {
  const customer = await customers.findOne({ where: { id: customerId } });
  if (
    !customer ||
    !rowInScope(customer as unknown as Record<string, unknown>, descriptor, 'CrmCustomer')
  ) {
    throw new NotFoundException('客户不存在或无权访问');
  }
  return customer;
}
