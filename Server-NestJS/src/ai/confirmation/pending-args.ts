// SPDX-License-Identifier: Apache-2.0

/**
 * Pending confirmation arguments, sealed at rest.
 *
 * A confirmation must survive a restart and still be executable offline, so its arguments cannot be
 * redacted. They are encrypted instead. Rows written before this change are plaintext; `openPendingArgs`
 * reads both, so a legacy row still decides. The prefix makes the two shapes distinguishable without
 * guessing.
 *
 * 待确认参数在库里加密存放。确认单要跨重启、要能离线执行，故参数不能被抹掉 —— 改为加密。
 * 本改动之前写入的行是明文；`openPendingArgs` 两种都读，旧行照样能裁决。前缀让两种形状无需猜测即可分辨。
 */
import { EncryptionService } from '../../common/utils/encryption';

export const SEALED_ARGS_PREFIX = 'enc:v1:';

export function sealPendingPayload(
  encryption: EncryptionService | undefined,
  json: string,
): string {
  // Direct constructions (unit tests / trimmed assemblies) get the legacy form; every Nest assembly
  // injects the global EncryptionService, so runtime rows are sealed.
  // 直接构造（单测 / 裁剪装配）保留旧形态；每个 Nest 装配都注入全局 EncryptionService，故运行时行是密文。
  if (!encryption) return json;
  return SEALED_ARGS_PREFIX + encryption.encrypt(json);
}

export function openPendingPayload(
  encryption: EncryptionService | undefined,
  payload: string | null | undefined,
): string {
  if (!payload) return '{}';
  if (!payload.startsWith(SEALED_ARGS_PREFIX)) return payload;
  if (!encryption) {
    throw new Error('sealed confirmation arguments require EncryptionService');
  }
  return encryption.decrypt(payload.slice(SEALED_ARGS_PREFIX.length));
}

export function sealPendingArgs(
  encryption: EncryptionService | undefined,
  args: Record<string, unknown>,
): string {
  return sealPendingPayload(encryption, JSON.stringify(args));
}

export function openPendingArgs(
  encryption: EncryptionService | undefined,
  payload: string | null | undefined,
): string {
  return openPendingPayload(encryption, payload);
}

export function parsePendingArgs(
  encryption: EncryptionService | undefined,
  payload: string | null | undefined,
): Record<string, unknown> {
  return JSON.parse(openPendingArgs(encryption, payload)) as Record<string, unknown>;
}
