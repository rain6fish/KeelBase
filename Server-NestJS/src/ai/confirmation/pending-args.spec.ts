// SPDX-License-Identifier: Apache-2.0

/**
 * 5-B at rest: pending confirmation arguments are sealed, and legacy plaintext rows still read.
 *
 * 5-B 静态存放：待确认参数加密落库，旧明文行仍可读。
 */
import { EncryptionService } from '../../common/utils/encryption';
import {
  SEALED_ARGS_PREFIX,
  openPendingArgs,
  openPendingPayload,
  parsePendingArgs,
  sealPendingArgs,
  sealPendingPayload,
} from './pending-args';

describe('pending-args（待确认参数的静态加密）', () => {
  const encryption = new EncryptionService({
    get: (key: string, fallback?: string) =>
      key === 'ENCRYPTION_KEY' ? 'a'.repeat(64) : fallback,
  } as never);

  it('旧明文行仍可读（兼容）', () => {
    expect(openPendingArgs(encryption, '{"a":1}')).toBe('{"a":1}');
    expect(parsePendingArgs(encryption, '{"a":1}')).toEqual({ a: 1 });
  });

  it('新行是密文：带前缀、不含原文，可解回', () => {
    const plaintext = JSON.stringify({ password: 'S3cr3t', city: 'sz' });
    const sealed = sealPendingArgs(encryption, { password: 'S3cr3t', city: 'sz' });
    expect(sealed.startsWith(SEALED_ARGS_PREFIX)).toBe(true);
    expect(sealed).not.toContain('S3cr3t');
    // The ciphertext carries a fresh random IV on every seal, so any two-character marker can occur
    // in it by chance (a `sz` check reddened ~2% of runs). The marker is asserted where it is stable:
    // in the plaintext that comes back out.
    // 密文每次封存都带新的随机 IV，任何双字符标记都可能偶然出现在其中（`sz` 校验约 2% 的跑次会红）。
    // 标记改在稳定的那一侧断言：解出来的明文。
    const opened = openPendingArgs(encryption, sealed);
    expect(opened).toBe(plaintext);
    expect(opened).toContain('sz');
    expect(parsePendingArgs(encryption, sealed)).toEqual({ password: 'S3cr3t', city: 'sz' });
  });

  it('没有加密服务时读到密文要报错，而不是把它当 JSON', () => {
    const sealed = sealPendingArgs(encryption, { a: 1 });
    expect(() => openPendingArgs(undefined, sealed)).toThrow(/EncryptionService/);
  });

  it('没有加密服务时写入保留旧形态（仅直接构造的单测 / 裁剪装配）', () => {
    expect(sealPendingArgs(undefined, { a: 1 })).toBe('{"a":1}');
  });

  it('runItems 载荷同样密封：旧数组明文可读，新载荷不含工具名与参数', () => {
    const legacy = '[{"toolName":"create_event","args":{"password":"S3cr3t"}}]';
    expect(openPendingPayload(encryption, legacy)).toBe(legacy);
    const sealed = sealPendingPayload(encryption, legacy);
    expect(sealed.startsWith(SEALED_ARGS_PREFIX)).toBe(true);
    expect(sealed).not.toContain('create_event');
    expect(sealed).not.toContain('S3cr3t');
    expect(openPendingPayload(encryption, sealed)).toBe(legacy);
  });
});
