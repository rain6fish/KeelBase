// SPDX-License-Identifier: Apache-2.0

import {
  WRITE_CLAIM_OWNERSHIP_KIND,
  type AiWriteClaimOwnership,
} from '../entities/ai-write-claim-ownership.entity';
import type { ClaimOwnershipView } from './tool-effects.types';

/**
 * The reading a single ownership event yields. A put-down — or no event at all — is **nobody holds
 * it**, said out loud; a take-up names the holder and what it grants. `authority` is read from the
 * event and never filled in: a row without one does not grant investigation by inference.
 *
 * This lives here, not on either service, because both the ownership writer and the in-flight read
 * project the same event; two copies are how the owner reading would drift between the write face
 * and the read face.
 *
 * 单条归属事件给出的读数。放下 —— 或根本没有事件 —— 就是**无人持有**，明说出来；接手点名持有者与
 * 授予。`authority` 读自事件、绝不补值：没有它的行不会因推断而授予调查权。
 *
 * 它住在这里而不是任一服务上，因为归属写入方与在途读面投影的是同一个事件；两份副本正是归属读数在
 * 写面与读面之间漂开的来路。
 */
export function deriveClaimOwnershipView(
  event: AiWriteClaimOwnership | null | undefined,
): ClaimOwnershipView {
  if (!event || event.kind !== WRITE_CLAIM_OWNERSHIP_KIND.TAKE_UP) {
    return {
      held: false,
      ownerUserId: null,
      ownerUsername: null,
      since: null,
      authority: null,
    };
  }
  return {
    held: true,
    ownerUserId: event.actorUserId,
    ownerUsername: event.actorUsername ?? null,
    since: event.at.toISOString(),
    authority: (event.authority as ClaimOwnershipView['authority']) ?? null,
  };
}
