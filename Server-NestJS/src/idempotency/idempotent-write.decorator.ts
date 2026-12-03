// SPDX-License-Identifier: Apache-2.0

import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_WRITE_KEY = 'idempotent_write';

/**
 * R-11: marks the write handler whose return value an accepted `Idempotency-Key` should record, and names
 * the business object the key produced. The interceptor is attached with `@UseInterceptors` on the same
 * handler; this decorator only supplies what that interceptor cannot infer.
 *
 * R-11：标出「受理的 `Idempotency-Key` 应记录其返回值」的写处理器，并命名该键产出的业务对象。拦截器挂在
 * 同一处理器的 `@UseInterceptors` 上；本装饰器只提供拦截器无从推断的那一点。
 */
export interface IdempotentWriteOptions {
  /** The business object type recorded on the completion row, e.g. `todo`. / 完成行上的业务对象类型。 */
  resultType: string;
}

export const IdempotentWrite = (options: IdempotentWriteOptions) =>
  SetMetadata(IDEMPOTENT_WRITE_KEY, options);
