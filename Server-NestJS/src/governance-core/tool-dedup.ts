// SPDX-License-Identifier: Apache-2.0

/**
 * A tool's `dedup` declaration, resolved — the one fact R-9 consults before a weak target-status
 * reading may release a write hold.
 *
 * The declaration answers **"does the target honour the `Idempotency-Key` it is sent?"**, not "is the
 * effect idempotent?". Three values, each with its own meaning here:
 *
 * - `yes` — the target drops a repeat of the same key, so re-sending the same logical call cannot
 *   duplicate the effect. A weak reading may release.
 * - `no` — the target does not honour the key. A weak reading may not release.
 * - `unknown` — nobody told us (an undeclared tool lands here). Read exactly like `no`: silence
 *   cannot license a retry.
 *
 * **R-9 follow-up (F-146/F-148): a `yes` is a promise with a place and a duration.** A target that
 * remembers a key for an hour and a target that remembers it for a month are not the same fact, and
 * a refund is exactly where the difference matters. A `yes` therefore licenses a release only when
 * it names the target it is about and a retention window that still covers the time since the write
 * was attempted. Outside that window, with no window at all, or about another target, it reads
 * exactly like `unknown` — never like a softer `yes`. The legacy bare `'yes'` is still accepted so
 * existing declarations fail closed rather than fail to compile: it has no window, so it licenses
 * nothing until it is rewritten to say what it is about and for how long.
 *
 * It lives in `governance-core` because two layers read it and neither may import the other at
 * runtime: the AI tool interface (resolving an absent declaration) and the governance-shared
 * reconcile path (deciding whether to release). Pure — no imports.
 *
 * 工具 `dedup` 声明的解析结果 —— R-9 在弱目标状态读数能否释放写占位之前要问的那一件事。
 *
 * 这个声明回答的是**「目标是否遵守收到的 `Idempotency-Key`」**，不是「效果是否幂等」。三个取值，
 * 在这里各有含义：
 *
 * - `yes` —— 目标会丢掉同一个键的重复，故重发同一逻辑调用不可能重复效果。弱读数可以释放。
 * - `no` —— 目标不遵守该键。弱读数不得释放。
 * - `unknown` —— 没人告诉过我们（未声明的工具落在这里）。按 `no` 一样读：沉默不能授权重试。
 *
 * **R-9 后续（F-146/F-148）：`yes` 是有地点、有期限的承诺。** 目标记一小时与记一个月不是同一个事实，
 * 而退款正是这个差别最要命的地方。故一个 `yes` 只有在写明它关于哪个**目标**、并给出仍覆盖「自写尝试
 * 起已过时长」的**保留窗口**时，才授权释放。窗口之外、完全没有窗口、或关于另一个目标，都与 `unknown`
 * 同读 —— 绝不当作软性的 `yes`。旧的裸 `'yes'` 仍然接受，使既有声明失败关闭而不是编译失败：它没有
 * 窗口，故在改写为「关于谁、持续多久」之前不授权任何事。
 *
 * 它住在 `governance-core`，因为有两层读它，而这两层在运行时都不能 import 对方：AI 的工具接口
 *（解析缺席声明）与 governance-shared 的对账路径（决定是否释放）。纯函数 —— 没有任何 import。
 */
export type DedupDeclaration = 'yes' | 'no' | 'unknown';

/**
 * A dedup guarantee that says **what it is about** and **how long it lasts** (F-146/F-148).
 *
 * `target` must equal the tool's resolved destination (`resolveToolDestination`: `local`, the
 * proxy's `audience`, or `mcp:<server>`). An exact, case-sensitive match; anything else is a
 * declaration about a different system and licenses nothing here.
 *
 * `windowSeconds` is how long the target retains the idempotency key **after receiving the write**.
 * It is measured from the write attempt (`ai_write_claims.claimed_at`, which a re-claim resets to
 * the latest attempt), because that is when the target last saw the key. A value that is not a
 * finite, non-negative number is an unknown window, read like an expired one.
 *
 * 写明**关于什么**与**持续多久**的去重保证（F-146/F-148）。
 *
 * `target` 必须等于工具解析出的目的地（`resolveToolDestination`：`local`、代理的 `audience`、或
 * `mcp:<server>`）。精确、区分大小写；其余都算关于另一个系统的声明，在这里不授权任何事。
 *
 * `windowSeconds` 是目标**收到写之后**保留幂等键的时长。它从写尝试起算（`ai_write_claims.claimed_at`，
 * 重占位会重置为最近一次尝试），因为那是目标最后一次见到这个键的时刻。非有限、负数的取值都是未知窗口，
 * 与过期同读。
 */
export interface DedupGuaranteeDeclaration {
  target: string;
  windowSeconds: number;
}

/** A declaration as it may appear on a tool: the legacy verdict, or the windowed guarantee. */
export type DedupDeclarationInput = DedupDeclaration | DedupGuaranteeDeclaration;

/**
 * Why a declaration does or does not license a release. Everything but `guarantee` and `declared-no`
 * resolves the effective verdict to `unknown`: only a guarantee that is about **this** target and
 * still inside its window can be acted on.
 *
 * - `guarantee` — windowed, same target, inside the window.
 * - `declared-no` — the tool said `no`.
 * - `undeclared` — absent or `unknown`.
 * - `window-missing` — a bare `yes`, or an object without a usable window. **Unknown window reads
 *   like expired**, never like a soft yes.
 * - `target-mismatch` — the guarantee names another system.
 * - `window-expired` — the declared window has passed.
 *
 * 声明是否授权释放的成因。除 `guarantee` 与 `declared-no` 外，生效取值一律为 `unknown`：只有关于
 * **这个**目标、且仍在窗口内的保证才可据以行动。
 */
export const DEDUP_WINDOW_STATES = [
  'guarantee',
  'declared-no',
  'undeclared',
  'window-missing',
  'target-mismatch',
  'window-expired',
] as const;

export type DedupWindowState = (typeof DEDUP_WINDOW_STATES)[number];

/** A declaration resolved against the tool's actual target and the write's age. */
export interface ResolvedDedupDeclaration {
  /** The word the tool literally declared; an object declares `yes`. / 工具字面声明的词；对象即 `yes`。 */
  declared: DedupDeclaration;
  /** What a release may act on — `yes` only for a matching target inside its window. / 释放可据以行动的取值。 */
  effective: DedupDeclaration;
  /** Why `effective` is what it is. / `effective` 为何是这个值。 */
  state: DedupWindowState;
  /** The target this claim actually writes to. / 这条占位实际写到哪个目标。 */
  actualTarget: string;
  /** The target the declaration names, when it names one. / 声明写明的目标（有则记）。 */
  target: string | null;
  /** The window the declaration names, when it names a usable one. / 声明写明的可用窗口（有则记）。 */
  windowSeconds: number | null;
}

type DeclaringTool = { capabilities?: { dedup?: DedupDeclarationInput } };

/**
 * Resolve the declared word only — **not** whether it licenses anything. An object declares `yes`;
 * its target and window still have to be checked with {@link resolveDedupDeclaration}. Kept for
 * capability listings, which report what a tool says, not what a decision may rely on.
 *
 * 只解析字面声明的词 —— **不是**它是否授权任何事。对象声明的是 `yes`；目标与窗口仍须交给
 * {@link resolveDedupDeclaration} 核对。这是给能力清单用的：报告工具说了什么，而不是决定能依据什么。
 */
export function declaredDedup(tool?: DeclaringTool): DedupDeclaration {
  const declared = tool?.capabilities?.dedup;
  if (typeof declared === 'string') return declared;
  if (declared && typeof declared === 'object') return 'yes';
  return 'unknown';
}

/**
 * Resolve a tool's declaration against the target it is actually about and the time since the write
 * was attempted. `writtenAt` is the attempt's timestamp (`ai_write_claims.claimed_at`); `now` is the
 * decision instant. Both are passed in so the rule stays pure and testable.
 *
 * A guarantee is `yes` only when the target matches exactly **and** `windowSeconds` is a finite,
 * non-negative number **and** the elapsed time is within it. Every other path is `unknown` (or the
 * declared `no`), because an unknown horizon and an expired one are the same fact: the target no
 * longer promises to remember this key.
 *
 * 把工具声明对着它真正关于的目标、以及自写尝试起经过的时间来解析。`writtenAt` 是那次尝试的时间
 *（`ai_write_claims.claimed_at`），`now` 是决定时刻。两者都由调用方传入，规则保持纯粹、可测。
 *
 * 只有目标精确一致、`windowSeconds` 是有限非负数、且已过时长在窗口内，保证才是 `yes`。其余每条路径
 * 都归 `unknown`（或声明的 `no`），因为未知期限与已过期是同一件事：目标不再承诺记住这个键。
 */
export function resolveDedupDeclaration(
  tool: DeclaringTool | undefined,
  actualTarget: string,
  writtenAt: Date,
  now: Date,
): ResolvedDedupDeclaration {
  const declared = tool?.capabilities?.dedup;
  if (declared === undefined) {
    return { declared: 'unknown', effective: 'unknown', state: 'undeclared', actualTarget, target: null, windowSeconds: null };
  }
  if (declared === 'unknown') {
    return { declared: 'unknown', effective: 'unknown', state: 'undeclared', actualTarget, target: null, windowSeconds: null };
  }
  if (declared === 'no') {
    return { declared: 'no', effective: 'no', state: 'declared-no', actualTarget, target: null, windowSeconds: null };
  }
  if (declared === 'yes') {
    // A promise with no place and no duration. Fail closed: it is an unknown window.
    // 没有地点、没有期限的承诺。失败关闭：按未知窗口处理。
    return { declared: 'yes', effective: 'unknown', state: 'window-missing', actualTarget, target: null, windowSeconds: null };
  }

  const target = typeof declared.target === 'string' ? declared.target : null;
  const windowSeconds = declared.windowSeconds;
  const usableWindow =
    typeof windowSeconds === 'number' && Number.isFinite(windowSeconds) && windowSeconds >= 0
      ? windowSeconds
      : null;

  if (target === null || target !== actualTarget) {
    return {
      declared: 'yes',
      effective: 'unknown',
      state: 'target-mismatch',
      actualTarget,
      target,
      windowSeconds: usableWindow,
    };
  }
  if (usableWindow === null) {
    return { declared: 'yes', effective: 'unknown', state: 'window-missing', actualTarget, target, windowSeconds: null };
  }
  const elapsedMs = now.getTime() - writtenAt.getTime();
  if (elapsedMs > usableWindow * 1000) {
    return { declared: 'yes', effective: 'unknown', state: 'window-expired', actualTarget, target, windowSeconds: usableWindow };
  }
  return { declared: 'yes', effective: 'yes', state: 'guarantee', actualTarget, target, windowSeconds: usableWindow };
}
