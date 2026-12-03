// SPDX-License-Identifier: Apache-2.0

import { notExecutedReleasesHold } from './target-status';
import { declaredDedup, resolveDedupDeclaration } from './tool-dedup';

/**
 * R-9: the three `dedup` values, and what each licenses. This file pins the vocabulary itself; the
 * reconcile path's cases pin that the service consults it.
 *
 * - `yes` — the target drops a repeat of the same key, so a weak reading may release.
 * - `no` — it does not; a weak reading holds.
 * - `unknown` / no declaration — nobody told us; read like `no`, never like `yes`.
 *
 * A receipt releases on any of them: it answers the release question itself.
 *
 * R-9：`dedup` 的三个取值，各授权什么。本文件钉住词表本身；对账路径的用例钉住服务确实按它行事。
 *
 * - `yes` —— 目标会丢掉同一个键的重复，故弱读数可以释放。
 * - `no` —— 不会；弱读数留滞。
 * - `unknown` / 未声明 —— 没人告诉过我们；按 `no` 读，绝不按 `yes` 读。
 *
 * 收据对三者都释放：它回答的正是释放本身要问的问题。
 */
describe('R-9 dedup declaration', () => {
  it('缺席或未声明 ⇒ unknown（不是更弱的 yes）', () => {
    expect(declaredDedup(undefined)).toBe('unknown');
    expect(declaredDedup({})).toBe('unknown');
    expect(declaredDedup({ capabilities: {} })).toBe('unknown');
    expect(declaredDedup({ capabilities: { dedup: 'yes' } })).toBe('yes');
    expect(declaredDedup({ capabilities: { dedup: 'no' } })).toBe('no');
    // A windowed declaration's verdict is `yes`; whether it licenses anything is a second question.
    // 带窗口声明的判定词是 `yes`；它是否授权任何事是另一个问题。
    expect(
      declaredDedup({
        capabilities: { dedup: { target: 'local', windowSeconds: 3600 } },
      }),
    ).toBe('yes');
  });

  /**
   * F-146/F-148: the declaration says **what it is about** and **how long it lasts**. A `yes` outside
   * its window, without a window, or about another target reads exactly like an unknown declaration.
   *
   * F-146/F-148：声明写明**它关于什么**与**它持续多久**。窗口之外、没有窗口、或关于另一个目标的
   * `yes`，与未声明同读。
   */
  describe('resolveDedupDeclaration（目标 + 窗口）', () => {
    const now = new Date('2026-12-03T12:00:00.000Z');
    const written = (minutesAgo: number): Date =>
      new Date(now.getTime() - minutesAgo * 60_000);
    const tool = (dedup?: unknown, audience?: string) => ({
      ...(audience ? { audience } : {}),
      capabilities: dedup === undefined ? {} : { dedup },
    });
    const resolve = (dedup: unknown, minutesAgo: number, actual = 'local', audience?: string) =>
      resolveDedupDeclaration(
        tool(dedup, audience) as never,
        actual,
        written(minutesAgo),
        now,
      );

    it('窗口内、目标一致 ⇒ effective yes', () => {
      const r = resolve({ target: 'local', windowSeconds: 3600 }, 30);
      expect(r.state).toBe('guarantee');
      expect(r.effective).toBe('yes');
      expect(r.declared).toBe('yes');
      expect(r.target).toBe('local');
      expect(r.windowSeconds).toBe(3600);
    });

    it('窗口外 ⇒ effective unknown（过期与未知同读）', () => {
      const r = resolve({ target: 'local', windowSeconds: 3600 }, 61);
      expect(r.state).toBe('window-expired');
      expect(r.effective).toBe('unknown');
    });

    it('裸 yes（没有窗口）⇒ effective unknown', () => {
      const r = resolve('yes', 1);
      expect(r.state).toBe('window-missing');
      expect(r.effective).toBe('unknown');
    });

    it('窗口值不可用（缺失 / 负数 / 非有限）⇒ effective unknown', () => {
      for (const windowSeconds of [undefined, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const r = resolve({ target: 'local', windowSeconds }, 1);
        expect(r.state).toBe('window-missing');
        expect(r.effective).toBe('unknown');
      }
    });

    it('声明目标与实际目标不符 ⇒ effective unknown', () => {
      const r = resolve({ target: 'legacy-erp', windowSeconds: 86400 }, 1, 'contracts-api', 'contracts-api');
      expect(r.state).toBe('target-mismatch');
      expect(r.effective).toBe('unknown');
    });

    it('no / unknown / 缺席各自保留，且都不是 yes', () => {
      expect(resolve('no', 1)).toMatchObject({ declared: 'no', effective: 'no', state: 'declared-no' });
      expect(resolve('unknown', 1)).toMatchObject({ declared: 'unknown', effective: 'unknown' });
      const absent = resolveDedupDeclaration(undefined, 'local', written(1), now);
      expect(absent).toMatchObject({ declared: 'unknown', effective: 'unknown', state: 'undeclared' });
    });
  });

  it('receipt 对任何声明都释放；弱读数只有 dedup=yes 才释放', () => {
    // A receipt settles the release question itself.
    // 收据本身回答释放要问的问题。
    expect(notExecutedReleasesHold('receipt', 'yes')).toBe(true);
    expect(notExecutedReleasesHold('receipt', 'no')).toBe(true);
    expect(notExecutedReleasesHold('receipt', 'unknown')).toBe(true);

    // A current-state sample says only "not there now".
    // 当前状态采样只说了「现在不在」。
    expect(notExecutedReleasesHold('current_state', 'yes')).toBe(true);
    expect(notExecutedReleasesHold('current_state', 'no')).toBe(false);
    expect(notExecutedReleasesHold('current_state', 'unknown')).toBe(false);

    // An undeclared basis is not stronger than a weak one.
    // 未声明种类不比弱读数更强。
    expect(notExecutedReleasesHold(null, 'yes')).toBe(true);
    expect(notExecutedReleasesHold(null, 'no')).toBe(false);
    expect(notExecutedReleasesHold(null, 'unknown')).toBe(false);
  });
});
