// SPDX-License-Identifier: Apache-2.0

/**
 * AW-17: the B-path probe — one **read-only** question to the target, "did you execute this action key?".
 *
 * When an outbound write's outcome is unknown (timeout, reset, or any failure that says nothing about
 * whether the request landed), the honest state is *unknown* until someone asks the target. This probe
 * is that ask, and it is constructed so that it **cannot** become a second write:
 *
 * - **`GET` only.** A configured method other than `GET` is refused as `misconfigured` — never sent.
 * - **One request, no retry.** A retry would turn one query into traffic the target never agreed to.
 * - **Never `not_executed` on silence.** Timeout, unreachable, a non-2xx answer, an unrecognised body
 *   — all conclude `unknown`. Within that, a **401/403 is its own cause** (`not_permitted`): the
 *   target deliberately refused to show the record, which is a different fact from "it is broken"
 *   (F-122). Reading silence as "it did not run" is the mistake this whole item exists to prevent;
 *   the only path to `not_executed` is the target saying so.
 * - **The writer's identity.** The delegation token is signed for the user who issued the write, not
 *   for the administrator who triggered the reconciliation: the target authorizes reading that user's
 *   record, and an admin token would ask in a different scope (or be refused outright).
 *
 * The path convention mirrors `revokePath`: `[METHOD] path`, with `{key}` standing for the write's
 * idempotency key — the one identity both sides already agree on. Any other `{placeholder}` left
 * unfilled means the query would ask about something we do not know, so it is refused rather than sent.
 *
 * A **second mode** reads the target's history (`historyPath`) under the same one-shot rules. The
 * answer must still carry the target's own verdict; the history is disclosure, and a list with no
 * verdict stays `history-no-verdict` — never `not_executed`.
 *
 * AW-17：B 路径探针 —— 向目标问**一个只读**问题：「这个 action key 你执行了吗？」
 *
 * 出站写的结局未知时（超时、重置，或任何「说不清请求到没到」的失败），诚实的账是 *unknown*，直到有人
 * 去问目标。本探针就是那次询问，且构造上**不可能**变成第二次写：
 *
 * - **只发 `GET`**。配了别的方法一律按 `misconfigured` 拒绝 —— **发都不发**。
 * - **一次请求、不重试**。重试等于把一次询问变成目标没答应过的流量。
 * - **沉默绝不判 `not_executed`**。超时、不可达、非 2xx、认不出的响应 —— 结论都是 `unknown`。其中
 *   **401/403 自成一个成因**（`not_permitted`）：目标是**有意拒绝展示**这条记录，这与「目标坏了」是
 *   两件事（F-122）。把沉默读成「它没跑」正是本项要防的那个错；通向 `not_executed` 的唯一路径是目标
 *   **自己这么说**。
 * - **用写入者的身份**。委托 token 签给发起那次写的用户，而不是触发对账的管理员：目标按那个用户的
 *   权限放行读，管理员 token 问的是另一个范围（或被直接拒）。
 *
 * 路径约定与 `revokePath` 同构：`[METHOD] path`，`{key}` 代表这次写的幂等键 —— 两侧已经认同的那一个
 * 身份。代入后若还剩别的 `{占位}`，说明这次查询要问一件我们并不知道的事，故拒绝，而不是发出去。
 *
 * **第二种模式**读目标的历史（`historyPath`），同受一次性规则约束。应答仍须带目标自己的判决；历史只是
 * 披露，没有判决的列表停在 `history-no-verdict` —— 绝不是 `not_executed`。
 */
import { Injectable } from '@nestjs/common';
import { ToolRegistry } from '../tools/tool-registry';
import { DelegationTokenService } from '../../auth/delegation-token.service';
import { ProxyTool } from './proxy-tool';
import { ProxyTimeoutError, proxyFetch } from './proxy-http';
import { NEVER_SENT_CODES, transportCode } from './transport-errors';
import { resolveCapabilities } from '../interfaces/tool.interface';
import {
  TARGET_STATUS,
  TARGET_STATUS_BASIS,
  type TargetStatusBasis,
  type TargetStatusLookup,
} from '../../governance-core/target-status';
import type { TargetStatusProbe } from '../../governance-shared/services/tool-effects.types';

/**
 * `[METHOD] path` → its two halves. A missing method defaults to GET, the same reading `revokePath`
 * gets. One parser for the query and for "can we ask", so the console's button and the probe cannot
 * disagree about the same declaration.
 *
 * `[METHOD] path` → 两半。缺方法时默认 GET，与 `revokePath` 同一读法。查询与「能不能问」共用这一个
 * 解析器，控制台的按钮与探针就不会对同一份声明各说各话。
 */
function splitStatusPath(raw: string): { method: string; path: string } {
  const trimmed = raw.trim();
  const methodMatch = trimmed.match(/^([A-Za-z]+)\s+(.+)$/);
  return {
    method: (methodMatch?.[1] ?? 'GET').toUpperCase(),
    path: (methodMatch?.[2] ?? trimmed).trim(),
  };
}

/**
 * R-1: the basis a target declared, or `null` when it did not say (or said something this vocabulary
 * does not know). Silent means `null` — inferring `current_state` from the method or path would claim
 * something the target never told us, and both kinds are asked with the same single GET.
 *
 * R-1：目标声明的种类；它没说（或说了本词表不认识的话）时为 `null`。沉默就是 `null` —— 按方法或
 * 路径推成 `current_state` 等于替目标声明它没说过的事，而两种种类用的是同一条单次 GET。
 */
function declaredBasis(raw: unknown): TargetStatusBasis | null {
  return raw === TARGET_STATUS_BASIS.CURRENT_STATE || raw === TARGET_STATUS_BASIS.RECEIPT
    ? raw
    : null;
}

/**
 * R-24: the instant the target's retained history begins, read from its optional `historyStartsAt`.
 * A missing value, a non-string, or something that does not parse as a time all read as **absent** —
 * an unusable disclosure cannot prove coverage failed, so it leaves the old behaviour in place. It is
 * never read as "covers everything", because we do not use its absence to conclude anything.
 *
 * R-24：目标保留历史的起点，读自可选的 `historyStartsAt`。缺席、不是字符串、或解析不出时间，一律
 * 读作**缺席** —— 一份用不了的披露证明不了覆盖失败，故留给老行为。它绝不会被读成「全都覆盖」，因为
 * 我们从不拿它的缺席去下任何结论。
 */
function retainedStart(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * R-26: how many records the target said its retained history holds (`history.retainedCount`), or
 * `null` when the field is missing, not a number, or not a non-negative integer. Unusable is read as
 * **absent**, never rounded or clamped into a number: a count we invented would be compared with a
 * real one later and read as records going missing.
 *
 * R-26：目标说它保留的历史里有多少条（`history.retainedCount`）；字段缺席、不是数字、或不是非负整数
 * 时为 `null`。用不了的按**缺席**读，绝不取整或夹到一个数字上：我们编出来的数日后会与一个真实的数
 * 比较，被读成「记录少了」。
 */
function declaredRetainedCount(history: unknown): number | null {
  if (!history || typeof history !== 'object' || Array.isArray(history)) return null;
  const value = (history as Record<string, unknown>).retainedCount;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Why a **history** answer without a verdict is silent. Every branch is something the target said
 * about what it kept, or — since R-24 — a comparison we made ourselves; the fallback is a history it
 * showed without saying what it means, which is material, not a decision. A response that is not a
 * history object at all is a shape we cannot recognise. None of these means "it did not run".
 *
 * **R-24:** when the target discloses the start of its retention window, we compare it with the write
 * attempt (`attemptedAt`, the claim's `claimedAt`) instead of trusting `coversActionKey`. A window that
 * begins **after** the attempt cannot reach the key's moment, so the absence inside the list is outside
 * what was kept — `history-starts-after-attempt`, a value distinct from the target's own
 * `history-does-not-cover` so a reader can tell who said it. A start at or before the attempt leaves the
 * old determination intact. This can only **tighten**: it never turns an `unknown` into a release, and a
 * target that omits `historyStartsAt` behaves exactly as it did before. A target's own
 * `coversActionKey: false` still wins, because its explicit statement is direct evidence and needs no
 * computation of ours.
 *
 * **R-25:** `available: false` is two facts sharing one word. A target that adds `apparatus: 'absent'`
 * says there is no such system on its side at all — a different remedy from «the system exists but
 * keeps no history for this record», so it gets its own cause. Only that exact word moves the reading;
 * a target that sends only `available: false` (every deployment before R-25) keeps the old value, and
 * an unknown word is never guessed into the sharper one.
 *
 * 历史模式**没有判决**时为什么是沉默。每个分支都是目标就「它保留了什么」说过的话，或 —— 自 R-24 起 ——
 * 我们自己做过的一次比较；兜底是它给了历史却没说这意味着什么 —— 那是材料，不是判决。连历史对象都不是
 * 的响应，是认不出的形状。没有一种意思是「它没跑」。
 *
 * **R-24**：目标披露保留窗口起点时，我们拿它与写尝试（`attemptedAt`，即占位行的 `claimedAt`）比较，
 * 而不是信 `coversActionKey`。起点**晚于**尝试的窗口到不了这个键的时刻，故列表里的「没有」落在它保留的
 * 范围之外 —— `history-starts-after-attempt`，与目标自己的 `history-does-not-cover` 分开成值，读的人
 * 便分得清是谁说的。起点早于等于尝试时，原有判定原封不动。这只能**收紧**：绝不会把 `unknown` 变成释放，
 * 缺席 `historyStartsAt` 的目标行为与从前完全一致。目标自己说的 `coversActionKey: false` 仍然优先 ——
 * 它的明确陈述是直接证据，不需要我们再去算。
 *
 * **R-25**：`available: false` 是两个事实共用一个词。加上 `apparatus: 'absent'` 的目标说的是它那边
 * 根本没有这套系统 —— 补救方式与「系统在、这类记录不留历史」不同，故自成一个成因。只有这个确切的词会
 * 改变读数；只发 `available: false` 的目标（R-25 之前的每一次部署）保持原值，认不出的词绝不被猜成更
 * 锐利的那个。
 */
function historySilence(
  body: { history?: unknown } | null,
  attemptedAt: Date,
): TargetStatusLookup['reason'] {
  const history = body?.history;
  if (!history || typeof history !== 'object' || Array.isArray(history)) return 'unrecognized_answer';
  const h = history as Record<string, unknown>;
  if (h.available === false) {
    return h.apparatus === 'absent' ? 'history-apparatus-absent' : 'history-unavailable';
  }
  if (h.coversActionKey === false) return 'history-does-not-cover';
  const startsAt = retainedStart(h.historyStartsAt);
  if (startsAt !== null && startsAt.getTime() > attemptedAt.getTime()) {
    return 'history-starts-after-attempt';
  }
  if (h.complete === false || h.hasMore === true) return 'history-truncated';
  return 'history-no-verdict';
}

/** The evidence for "we could not even ask": no query channel, or a configuration we refuse to send. */
function unanswered(
  reason: TargetStatusLookup['reason'],
  queryMethod = 'GET',
  queryPath = '',
): TargetStatusLookup {
  return {
    queriedAt: new Date().toISOString(),
    queryMethod,
    queryPath,
    conclusion: TARGET_STATUS.UNKNOWN,
    reason,
    basis: null,
    // R-26: the target was never asked, so it disclosed no count.
    // R-26：目标没被问过，也就没披露过条数。
    retainedCount: null,
  };
}

@Injectable()
export class ProxyTargetStatusProbe implements TargetStatusProbe {
  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly delegationService: DelegationTokenService,
  ) {}

  /**
   * One read-only lookup. `attemptedAt` is when **this** write attempt began (the claim's `claimedAt`,
   * not "now"): in history mode it is the instant a target's disclosed retention start must reach, so
   * the comparison is against the attempt rather than the moment of the query (R-24).
   *
   * 一次只读查询。`attemptedAt` 是**本次**写尝试开始的时刻（占位行的 `claimedAt`，不是「现在」）：
   * 历史模式下，目标披露的保留起点必须够得着它，故比较的是尝试时刻而非查询时刻（R-24）。
   */
  async lookup(
    toolName: string,
    actionKey: string,
    userId: string,
    attemptedAt: Date,
  ): Promise<TargetStatusLookup> {
    const tool = this.tool(toolName);
    if (!tool) return unanswered('target-status-unavailable');
    // AW-19: the **declaration** decides whether a query may be attempted, not the incidental shape
    // of the config. `no` and `unknown` both mean "not licensed": an undeclared tool has told us
    // nothing about its target, and silence cannot be read as "it supports this". The reading is the
    // same either way — the target was not asked, and the ledger stays `unknown`.
    // AW-19：允不允许尝试查询由**声明**决定，而不是由配置碰巧长什么样。`no` 与 `unknown` 都表示
    // 「未获许可」：未声明的工具没有告诉我们目标的任何事，沉默不能被读成「它支持」。两种读法相同 ——
    // 目标没被问过，账照样留 `unknown`。
    if (resolveCapabilities(tool).statusLookup !== 'yes') {
      return unanswered('target-status-unavailable', 'GET', tool.historyPath ?? tool.statusPath ?? '');
    }
    // Two declared channels are two questions, and the probe asks one. Choosing for the integrator
    // would be a guess about which reading they meant — refused before anything is sent.
    // 两条通道 = 两个问题，而探针只问一个。替接入方挑一个，等于猜他们想要哪份读数 —— 发送前拒绝。
    if (tool.statusPath && tool.historyPath) {
      return unanswered('misconfigured', 'GET', tool.historyPath);
    }
    // Declared `yes` but with nothing configured to ask: the gap is recorded, never a success.
    // 声明 `yes` 却没有可问的配置：记下这个缺口，绝不报成功。
    const declaration = tool.historyPath ?? tool.statusPath;
    if (!declaration) return unanswered('target-status-unavailable');

    // `[METHOD] path` — a missing method defaults to GET, the same reading `revokePath` gets.
    const { method, path: declaredPath } = splitStatusPath(declaration);
    let path = declaredPath;

    // Read-only by construction: anything but GET is refused before a single byte is sent.
    if (method !== 'GET') return unanswered('misconfigured', method, path);
    // Same SSRF guard as the tool's own execution path: the path must stay relative to `baseUrl`.
    if (path.startsWith('//') || /^https?:\/\//i.test(path)) return unanswered('misconfigured', method, path);
    // We only know the action key. A path that does not name it would ask about something else.
    if (!path.includes('{key}')) return unanswered('misconfigured', method, path);
    path = path.split('{key}').join(encodeURIComponent(actionKey));
    if (/\{[^{}]+\}/.test(path)) return unanswered('misconfigured', method, path);

    let token: string;
    try {
      token = (await this.delegationService.sign(userId, tool.audience)).token;
    } catch {
      // No identity to ask with ⇒ the target was never contacted. Still `unknown`, never `not_executed`.
      return unanswered('misconfigured', method, path);
    }

    const queriedAt = new Date().toISOString();
    try {
      const res = await proxyFetch(
        tool.baseUrl + path,
        {
          method: 'GET',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        },
        tool.timeoutMs,
      );
      if (!res.ok) {
        // F-122: 401/403 is the target **refusing to show** the record — an intentional answer, not
        // "the target is down". Everything else non-2xx keeps the broader `non_2xx`.
        // F-122：401/403 是目标**拒绝展示** —— 有意为之的回答，不是「目标坏了」。其余非 2xx 仍归
        // `non_2xx`。
        const reason = res.status === 401 || res.status === 403 ? 'not_permitted' : 'non_2xx';
        return {
          queriedAt,
          queryMethod: method,
          queryPath: path,
          conclusion: TARGET_STATUS.UNKNOWN,
          reason,
          basis: null,
          retainedCount: null,
        };
      }
      const body = (await res.json().catch(() => null)) as {
        status?: unknown;
        basis?: unknown;
        history?: unknown;
      } | null;
      // R-26: the count the target disclosed about its retained history, if it said one. Read from the
      // same parsed body as the verdict, so a row's count and conclusion cannot come from two answers.
      // R-26：目标就它保留的历史披露的条数（如果说了）。与判决读自同一个已解析的响应，一行上的条数与
      // 结论不会来自两次回答。
      const retained = declaredRetainedCount(body?.history);
      const status = body?.status;
      if (status === TARGET_STATUS.EXECUTED || status === TARGET_STATUS.NOT_EXECUTED) {
        // The basis is recorded only alongside a real answer; an unrecognised value stays `null`.
        // 种类只随真答案记录；认不出的取值保持 `null`。
        return {
          queriedAt,
          queryMethod: method,
          queryPath: path,
          conclusion: status,
          reason: null,
          basis: declaredBasis(body?.basis),
          retainedCount: retained,
        };
      }
      // A target that answers in a shape we do not know is **silent**, not a "no". In history mode
      // the silence is named by what the target disclosed about what it kept; that disclosure never
      // turns the silence into `not_executed`.
      // 认不出形状的回答是**沉默**，不是「没有」。历史模式下，沉默由目标就「它保留了什么」所作的披露来
      // 命名；那份披露永远不会把沉默变成 `not_executed`。
      return {
        queriedAt,
        queryMethod: method,
        queryPath: path,
        conclusion: TARGET_STATUS.UNKNOWN,
        reason: tool.historyPath ? historySilence(body, attemptedAt) : 'unrecognized_answer',
        basis: null,
        retainedCount: retained,
      };
    } catch (err) {
      const reason = err instanceof ProxyTimeoutError
        ? 'timeout'
        : NEVER_SENT_CODES.has(transportCode(err))
          ? 'unreachable'
          : 'call_failed';
      return {
        queriedAt,
        queryMethod: method,
        queryPath: path,
        conclusion: TARGET_STATUS.UNKNOWN,
        reason,
        basis: null,
        retainedCount: null,
      };
    }
  }

  /**
   * AW-17: a property of the tool, not a query — no request leaves this method. It answers exactly
   * the question `lookup` answers before it sends anything: the AW-19 declaration licenses a query,
   * and the configured path is one this probe would actually send. A tool that declares
   * `statusLookup: no` with a path configured must not light up the console's query button.
   *
   * AW-17：这是工具的性质，不是一次查询 —— 本方法不发任何请求。它回答的正是 `lookup` 在发出任何字节
   * 之前要回答的那个问题：AW-19 的声明允许查询，且配置的路径确实是探针会发出的那一条。声明
   * `statusLookup: no` 却配了路径的工具，不该点亮控制台上的查询按钮。
   */
  canAsk(toolName: string): boolean {
    const tool = this.tool(toolName);
    if (!tool) return false;
    if (resolveCapabilities(tool).statusLookup !== 'yes') return false;
    // The same refusal `lookup` makes before it sends: two declarations, one question.
    // 与 `lookup` 发送前作同一处拒绝：两处声明、一个问题。
    if (tool.statusPath && tool.historyPath) return false;
    const declaration = tool.historyPath ?? tool.statusPath;
    if (!declaration) return false;
    const { method, path } = splitStatusPath(declaration);
    return (
      method === 'GET' &&
      !path.startsWith('//') &&
      !/^https?:\/\//i.test(path) &&
      path.includes('{key}')
    );
  }

  /** The registered tool, or `undefined` when it is not a B-path proxy tool (or no longer registered). */
  private tool(toolName: string): ProxyTool | undefined {
    try {
      const t = this.toolRegistry.getTool(toolName);
      return t instanceof ProxyTool ? t : undefined;
    } catch {
      return undefined;
    }
  }
}
