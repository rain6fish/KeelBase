// SPDX-License-Identifier: Apache-2.0

import { ProxyTool, ProxyToolConfig } from './proxy-tool';
import { ProxyTargetStatusProbe } from './target-status';
import { ToolRegistry } from '../tools/tool-registry';

/**
 * AW-17: the read-only target-status probe.
 *
 * The cases are chosen so that the **two readings the item exists to keep apart** are pinned by
 * assertions rather than by prose:
 *
 * - a target that answers `executed` / `not_executed` produces that conclusion, and the request that
 *   got it was a single `GET` — the write is never re-sent (a `POST` status path or an unfilled
 *   placeholder sends **nothing at all**);
 * - every way of **not** getting an answer (no channel, timeout, unreachable, a non-2xx answer, an
 *   unknown body) concludes `unknown`. If any of them concluded `not_executed`, "we could not ask"
 *   would be recorded as "it did not happen" — the exact misreading this item was raised to prevent;
 *   and within `unknown`, **401/403 has its own cause** (`not_permitted`, F-122): "the target said
 *   no" and "the target broke" must not read as the same value.
 *
 * AW-17：只读目标状态探针。
 *
 * 用例的选择让本项要分开的**两个读数**由断言钉住，而不是靠散文：
 *
 * - 目标答 `executed` / `not_executed` ⇒ 结论就是它，且拿到它的那次请求是**一次 `GET`** —— 写绝不重发
 *   （配成 `POST` 状态路径、或占位没填完，都**一个字节都不发**）；
 * - 每一种**拿不到**答案的情形（没有通道、超时、不可达、非 2xx、认不出的响应）结论都是 `unknown`。
 *   若有任何一种结论成 `not_executed`，「问不到」就会被记成「没发生」—— 正是本项要防的那个误读；
 *   且在 `unknown` 之内，**401/403 自成一个成因**（`not_permitted`，F-122）：「目标说不给看」与
 *   「目标坏了」不得读成同一个值。
 */
const base = 'http://localhost:4000/api';
const audience = 'legacy-erp';

/**
 * R-24: the write attempt's instant the probe compares a disclosed retention start against. It is
 * passed explicitly (never "now") so each case pins one side of the comparison.
 *
 * R-24：探针拿目标披露的保留起点去比较的写尝试时刻。显式传入（绝不取「现在」），每个用例因此钉住比较
 * 的一侧。
 */
const attempt = new Date('2026-11-01T00:00:00.000Z');

const delegation = {
  sign: jest.fn(async (userId: string, aud: string) => ({ token: `jwt-${userId}-${aud}` })),
};

const writeTool = (overrides: Partial<ProxyToolConfig> = {}, timeoutMs?: number): ProxyTool =>
  new ProxyTool(
    {
      name: 'proxy_create_contract',
      description: '建合同',
      method: 'POST',
      path: '/contracts',
      parameters: [],
      // `revokeClass` is not needed: a ProxyTool always *sets* it in the constructor (KB-6's registry
      // guard only fires on an undefined one).
      ...overrides,
    },
    delegation as any,
    base,
    audience,
    timeoutMs,
  );

const probeFor = (...tools: ProxyTool[]): ProxyTargetStatusProbe => {
  const registry = new ToolRegistry();
  for (const t of tools) registry.register(t);
  return new ProxyTargetStatusProbe(registry, delegation as any);
};

type Captured = { url: string; method: string; headers: Record<string, string>; body: unknown };

const stubFetch = (responder: (url: string, init: RequestInit) => Promise<Response>) => {
  const calls: Captured[] = [];
  const orig = global.fetch;
  global.fetch = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: String(init?.method ?? 'GET'),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    });
    return responder(url, init);
  }) as unknown as typeof fetch;
  return {
    calls,
    restore: () => {
      global.fetch = orig;
    },
  };
};

const answer = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => '' }) as any;

describe('AW-17 目标状态查询（只读，一次）', () => {
  afterEach(() => jest.clearAllMocks());

  it('没配 statusPath ⇒ 不可问：结论 unknown，绝不猜成 not_executed', async () => {
    const probe = probeFor(writeTool());

    const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);

    expect(r.conclusion).toBe('unknown');
    expect(r.reason).toBe('target-status-unavailable');
  });

  it('目标答 executed ⇒ 结论 executed，且**只发一次 GET**（写不重发）', async () => {
    const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));

    const f = stubFetch(async () => answer({ status: 'executed' }));
    try {
      const r = await probe.lookup('proxy_create_contract', 'key/one', 'u-alice', attempt);
      expect(r.conclusion).toBe('executed');
      expect(r.reason).toBeNull();
      expect(r.queryMethod).toBe('GET');
      expect(r.queryPath).toBe('/contracts/status/key%2Fone');
    } finally {
      f.restore();
    }

    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].method).toBe('GET');
    expect(f.calls[0].body).toBeUndefined();
    expect(f.calls[0].url).toBe(`${base}/contracts/status/key%2Fone`);
    // The writer's identity, not the administrator's: the target authorizes that user's scope.
    expect(f.calls[0].headers.Authorization).toBe('Bearer jwt-u-alice-legacy-erp');
    expect(delegation.sign).toHaveBeenCalledWith('u-alice', audience);
  });

  it('目标答 not_executed ⇒ 结论 not_executed', async () => {
    const probe = probeFor(writeTool({ statusPath: '/contracts/status/{key}' }));

    const f = stubFetch(async () => answer({ status: 'not_executed' }));
    try {
      const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
      expect(r.conclusion).toBe('not_executed');
      expect(r.reason).toBeNull();
    } finally {
      f.restore();
    }
    // A bare path means GET — the same default `revokePath` gets.
    expect(f.calls[0].method).toBe('GET');
  });

  /**
   * R-1: the basis is what the **target** declared, and silence is recorded as silence. Guessing
   * `current_state` from the method or path would claim something the target never said — and both
   * kinds use the same single GET, so there is nothing to guess from.
   *
   * R-1：种类是**目标**声明的，沉默就记沉默。按方法或路径猜成 `current_state` 等于替目标声明它没说过
   * 的事 —— 而两种种类用的是同一条单次 GET，本来也没有可猜的信号。
   */
  it('R-1：目标的 basis 原样记录；缺省或认不出 ⇒ null（不猜种类）', async () => {
    const probe = probeFor(writeTool({ statusPath: '/contracts/status/{key}' }));

    const cases: Array<{ body: unknown; basis: string | null }> = [
      { body: { status: 'not_executed', basis: 'receipt' }, basis: 'receipt' },
      { body: { status: 'not_executed', basis: 'current_state' }, basis: 'current_state' },
      { body: { status: 'executed', basis: 'receipt' }, basis: 'receipt' },
      { body: { status: 'not_executed' }, basis: null },
      { body: { status: 'not_executed', basis: 'event_log' }, basis: null },
      { body: { status: 'not_executed', basis: '' }, basis: null },
      // 没有真答案就没有种类 —— 即便响应里带了 basis。
      { body: { status: 'maybe', basis: 'receipt' }, basis: null },
    ];

    for (const c of cases) {
      const f = stubFetch(async () => answer(c.body));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect({ body: c.body, basis: r.basis }).toEqual({ body: c.body, basis: c.basis });
      } finally {
        f.restore();
      }
    }
  });

  it('**反向对照**：状态路径配成 POST ⇒ **一个字节都不发**（状态查询不能有写的可能）', async () => {
    const probe = probeFor(writeTool({ statusPath: 'POST /contracts/status/{key}' }));

    const f = stubFetch(async () => answer({ status: 'executed' }));
    try {
      const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
      expect(r.conclusion).toBe('unknown');
      expect(r.reason).toBe('misconfigured');
    } finally {
      f.restore();
    }
    expect(f.calls).toHaveLength(0);
  });

  it('路径没有 {key}，或代入后还剩占位 ⇒ 拒绝发送（问的必须是我们知道的那件事）', async () => {
    for (const statusPath of ['GET /contracts/status', 'GET /contracts/{id}/status/{key}']) {
      const probe = probeFor(writeTool({ statusPath }));
      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('misconfigured');
      } finally {
        f.restore();
      }
      expect(f.calls).toHaveLength(0);
    }
  });

  it('超时 ⇒ unknown（timeout），绝不读成 not_executed', async () => {
    // 20ms 上限，避免真的等 30s
    const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }, 20));

    const orig = global.fetch;
    let calls = 0;
    global.fetch = ((_url: unknown, init: RequestInit) => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    }) as unknown as typeof fetch;
    try {
      const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
      expect(r.conclusion).toBe('unknown');
      expect(r.reason).toBe('timeout');
    } finally {
      global.fetch = orig;
    }
    // One attempt. A query that did not answer is not retried — retrying would be traffic the target
    // never agreed to, and it would not make the answer any more knowable.
    expect(calls).toBe(1);
  });

  it('连接没建立（ECONNREFUSED）⇒ unknown（unreachable）', async () => {
    const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
    const orig = global.fetch;
    global.fetch = (async () => {
      throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    }) as unknown as typeof fetch;
    try {
      const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
      expect(r.conclusion).toBe('unknown');
      expect(r.reason).toBe('unreachable');
    } finally {
      global.fetch = orig;
    }
  });

  it('F-122：401 / 403 ⇒ unknown（not_permitted）：拒绝展示不是不可达，也不是「坏了」', async () => {
    for (const status of [401, 403]) {
      const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
      const f = stubFetch(async () => answer({ error: 'denied' }, status));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('not_permitted');
      } finally {
        f.restore();
      }
    }
  });

  it('F-122：401/403 以外（404 / 500）仍归 non_2xx，不扩大细分', async () => {
    for (const status of [404, 500]) {
      const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
      const f = stubFetch(async () => answer({ error: 'boom' }, status));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('non_2xx');
      } finally {
        f.restore();
      }
    }
  });

  it('非 2xx ⇒ unknown（non_2xx）；认不出的响应体 ⇒ unknown（unrecognized_answer）', async () => {
    const probe = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
    const f1 = stubFetch(async () => answer({ status: 'executed' }, 500));
    try {
      const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
      expect(r.conclusion).toBe('unknown');
      expect(r.reason).toBe('non_2xx');
    } finally {
      f1.restore();
    }

    const probe2 = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
    for (const body of [{ ok: true }, { status: 'maybe' }, null, 'executed']) {
      const f2 = stubFetch(async () => answer(body));
      try {
        const r = await probe2.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('unrecognized_answer');
      } finally {
        f2.restore();
      }
    }
  });

  /**
   * AW-17 history mode: the same one-shot `GET`, pointed at a target's history endpoint. The target
   * still has to say what it concluded — events are material, not a verdict. The central case is the
   * empty history with no disclosure: it must stay `unknown`, because "nothing in the list" is not
   * "nothing ran".
   *
   * AW-17 历史模式：同一次 `GET`，指向目标的历史端点。判决仍须由目标自己给出 —— 事件是材料，不是
   * 判决。核心用例是「空历史且没有披露」：它必须停在 `unknown`，因为「列表里没有」不是「没有发生」。
   */
  describe('AW-17 历史模式（historyPath）', () => {
    it('目标在历史端点上答 executed ⇒ 结论与今天同路，且只发一次 GET', async () => {
      const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));

      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u-alice', attempt);
        expect(r.conclusion).toBe('executed');
        expect(r.reason).toBeNull();
        expect(r.queryPath).toBe('/contracts/key-1/history');
      } finally {
        f.restore();
      }
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0].method).toBe('GET');
      expect(f.calls[0].headers.Authorization).toBe('Bearer jwt-u-alice-legacy-erp');
    });

    it('判决与披露同时出现时以判决为准（R-1：种类仍原样记录）', async () => {
      const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));

      const f = stubFetch(async () =>
        answer({ status: 'not_executed', basis: 'receipt', history: { complete: false } }),
      );
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('not_executed');
        expect(r.reason).toBeNull();
        expect(r.basis).toBe('receipt');
      } finally {
        f.restore();
      }
    });

    it('**核心**：空历史且无披露 ⇒ unknown / history-no-verdict，绝不是 not_executed', async () => {
      const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));

      for (const body of [
        { history: {} },
        { history: { events: [] } },
        { history: { retainedFrom: '2026-11-01T00:00:00Z', events: [] } },
      ]) {
        const f = stubFetch(async () => answer(body));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect({ body, conclusion: r.conclusion }).toEqual({ body, conclusion: 'unknown' });
          expect(r.reason).toBe('history-no-verdict');
        } finally {
          f.restore();
        }
      }
    });

    it('披露决定沉默的名字：不保留 / 覆盖不到 / 被截断', async () => {
      const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));

      const cases: Array<{ body: unknown; reason: string }> = [
        { body: { history: { available: false } }, reason: 'history-unavailable' },
        { body: { history: { coversActionKey: false } }, reason: 'history-does-not-cover' },
        { body: { history: { complete: false } }, reason: 'history-truncated' },
        { body: { history: { hasMore: true } }, reason: 'history-truncated' },
        // 优先级：先「不保留」，再「覆盖不到」，再「被截断」。
        { body: { history: { available: false, complete: false } }, reason: 'history-unavailable' },
        { body: { history: { coversActionKey: false, complete: false } }, reason: 'history-does-not-cover' },
      ];

      for (const c of cases) {
        const f = stubFetch(async () => answer(c.body));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect({ body: c.body, reason: r.reason }).toEqual({ body: c.body, reason: c.reason });
          expect(r.conclusion).toBe('unknown');
        } finally {
          f.restore();
        }
      }
    });

    /**
     * R-24: the target discloses **where its retention window starts**; we compare it with the write
     * attempt instead of trusting `coversActionKey`. A start after the attempt means the kept history
     * cannot reach the key — a distinct cause from the target's own admission, so a reader can tell
     * who said it. A start at or before the attempt changes nothing, and a target that omits the field
     * behaves exactly as before.
     *
     * R-24：目标披露**保留窗口从哪里开始**，我们拿它与写尝试比较，而不是信 `coversActionKey`。
     * 起点晚于尝试 ⇒ 保留的历史到不了该键 —— 与目标自己的陈述分开成值，读的人分得清是谁说的。
     * 起点早于等于尝试 ⇒ 什么都不变；缺席该字段的目标行为与从前完全一致。
     */
    describe('R-24 起点晚于尝试 ⇒ 算出来的未覆盖', () => {
      it('起点晚于尝试 ⇒ history-starts-after-attempt（即便目标自称 coversActionKey:true）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const afterAttempt = new Date(attempt.getTime() + 60 * 60_000).toISOString();

        for (const body of [
          { history: { historyStartsAt: afterAttempt } },
          // The exact gap: the target says it covers, but its own window starts after the attempt.
          // 正是那个缺口：目标自称覆盖，但它自己的窗口在尝试之后才开始。
          { history: { coversActionKey: true, historyStartsAt: afterAttempt, events: [] } },
        ]) {
          const f = stubFetch(async () => answer(body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ body, reason: r.reason }).toEqual({ body, reason: 'history-starts-after-attempt' });
            expect(r.conclusion).toBe('unknown');
          } finally {
            f.restore();
          }
        }
      });

      it('起点早于等于尝试 ⇒ 覆盖成立，继续原有判定', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const before = new Date(attempt.getTime() - 86_400_000).toISOString();
        const cases: Array<{ body: unknown; reason: string }> = [
          // Exactly at the attempt still covers it. / 恰在尝试时刻，仍算覆盖。
          { body: { history: { historyStartsAt: attempt.toISOString() } }, reason: 'history-no-verdict' },
          { body: { history: { historyStartsAt: before } }, reason: 'history-no-verdict' },
          // The target's own non-coverage still wins: direct evidence needs no computation of ours.
          // 目标自己说的不覆盖仍然优先：直接证据不需要我们再去算。
          { body: { history: { coversActionKey: false, historyStartsAt: before } }, reason: 'history-does-not-cover' },
          // Truncation remains readable when the window does reach the attempt.
          // 窗口够得着尝试时，截断仍照读。
          { body: { history: { historyStartsAt: before, complete: false } }, reason: 'history-truncated' },
        ];
        for (const c of cases) {
          const f = stubFetch(async () => answer(c.body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ body: c.body, reason: r.reason }).toEqual({ body: c.body, reason: c.reason });
          } finally {
            f.restore();
          }
        }
      });

      it('缺席 historyStartsAt ⇒ 与今天完全一致（覆盖仍来自目标的陈述）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const cases: Array<{ body: unknown; reason: string }> = [
          { body: { history: {} }, reason: 'history-no-verdict' },
          { body: { history: { events: [] } }, reason: 'history-no-verdict' },
          { body: { history: { coversActionKey: true } }, reason: 'history-no-verdict' },
          { body: { history: { coversActionKey: false } }, reason: 'history-does-not-cover' },
          { body: { history: { complete: false } }, reason: 'history-truncated' },
          { body: { history: { available: false } }, reason: 'history-unavailable' },
        ];
        for (const c of cases) {
          const f = stubFetch(async () => answer(c.body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ body: c.body, reason: r.reason }).toEqual({ body: c.body, reason: c.reason });
          } finally {
            f.restore();
          }
        }
      });

      it('无法解析的 historyStartsAt ⇒ 按缺席读，不冒充「覆盖不到」', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        for (const value of ['not-a-time', 42, null]) {
          const body = { history: { historyStartsAt: value } };
          const f = stubFetch(async () => answer(body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ value, reason: r.reason }).toEqual({ value, reason: 'history-no-verdict' });
          } finally {
            f.restore();
          }
        }
      });
    });

    it('连历史对象都不是的响应 ⇒ unrecognized_answer（不猜）', async () => {
      const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));

      for (const body of [{ ok: true }, { history: null }, { history: [1, 2] }, null, 'executed']) {
        const f = stubFetch(async () => answer(body));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect({ body, reason: r.reason }).toEqual({ body, reason: 'unrecognized_answer' });
        } finally {
          f.restore();
        }
      }
    });

    /**
     * R-25: `available: false` used to be two facts under one word — «there is no such system on the
     * target side» and «the system is there but keeps no history for this record». The remedies
     * differ, so a reader branching on `reason` must be able to tell them apart. The target makes the
     * sharper claim explicitly (`history.apparatus: 'absent'`); anything less stays the old value, and
     * a target that sends only `available: false` — every deployment before R-25 — keeps reading as
     * «no history», never as coverage and never as the sharper cause.
     *
     * R-25：`available: false` 此前是两个事实共用一个词 —— 「目标侧根本没有这套系统」与「系统在、但这类
     * 记录不留历史」。补救方式不同，故按 `reason` 分流的读者必须分得清。更锐利的那句话由目标明说
     * （`history.apparatus: 'absent'`）；说得不够就保持原值，只发 `available: false` 的目标
     * （R-25 之前的每一次部署）仍读作「没有历史」，绝不读成覆盖、也绝不读成更锐利的成因。
     */
    describe('R-25 「没有历史」拆成两件事', () => {
      it('目标明说没有这套系统 ⇒ history-apparatus-absent（仍是 unknown）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const f = stubFetch(async () => answer({ history: { available: false, apparatus: 'absent' } }));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect(r.reason).toBe('history-apparatus-absent');
          expect(r.conclusion).toBe('unknown');
        } finally {
          f.restore();
        }
      });

      it('有系统、但这类记录不留历史 ⇒ 仍是 history-unavailable（present 或认不出的值同样）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        for (const apparatus of ['present', 'ABSENT', true, null, '']) {
          const body = { history: { available: false, apparatus } };
          const f = stubFetch(async () => answer(body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ apparatus, reason: r.reason }).toEqual({ apparatus, reason: 'history-unavailable' });
            expect(r.conclusion).toBe('unknown');
          } finally {
            f.restore();
          }
        }
      });

      it('向后兼容：老目标只报 available:false ⇒ history-unavailable（不变成覆盖、不变成新值）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const f = stubFetch(async () => answer({ history: { available: false } }));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect(r.reason).toBe('history-unavailable');
          expect(r.conclusion).toBe('unknown');
        } finally {
          f.restore();
        }
      });
    });

    /**
     * R-26: the target may state how many records its retained history holds. The probe records that
     * number and nothing more — it is a fact about what was kept, not a verdict, and it never reaches
     * the branch that decides a conclusion. A count that is missing or unusable reads as `null`
     * rather than being rounded into a comparable figure.
     *
     * R-26：目标可以说它保留的历史里有多少条记录。探针只记录这个数，不多做——它是关于「保留了什么」的
     * 事实而非判决，也绝不进入决定结论的那个分支。缺值或用不了的值读作 `null`，绝不取整成一个可比的数。
     */
    describe('R-26 保留窗口条数（只记录，不参与结论）', () => {
      it('带条数的历史应答 ⇒ 记下条数，结论仍是 unknown / history-no-verdict', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const f = stubFetch(async () => answer({ history: { events: [], retainedCount: 12 } }));
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect(r.retainedCount).toBe(12);
          expect(r.conclusion).toBe('unknown');
          expect(r.reason).toBe('history-no-verdict');
        } finally {
          f.restore();
        }
      });

      it('条数与真判决并存 ⇒ 判决原样，条数照记（0 是真实答案，不是「未知」）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        const f = stubFetch(async () =>
          answer({ status: 'not_executed', basis: 'receipt', history: { retainedCount: 0 } }),
        );
        try {
          const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
          expect(r).toMatchObject({
            conclusion: 'not_executed',
            reason: null,
            basis: 'receipt',
            retainedCount: 0,
          });
        } finally {
          f.restore();
        }
      });

      it('缺值 / 用不了的取值 ⇒ retainedCount 为 null（不编一个数）', async () => {
        const probe = probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' }));
        for (const retainedCount of [undefined, null, '12', -1, 1.5, Number.NaN]) {
          const body = { history: { events: [], retainedCount } };
          const f = stubFetch(async () => answer(body));
          try {
            const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
            expect({ retainedCount, got: r.retainedCount }).toEqual({ retainedCount, got: null });
          } finally {
            f.restore();
          }
        }
      });
    });

    it('**反向**：两条路径同时声明 ⇒ misconfigured，一个字节都不发（不猜问哪个）', async () => {
      const probe = probeFor(
        writeTool({
          statusPath: 'GET /contracts/status/{key}',
          historyPath: 'GET /contracts/{key}/history',
        }),
      );

      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('misconfigured');
      } finally {
        f.restore();
      }
      expect(f.calls).toHaveLength(0);
    });

    it('canAsk：只配历史端点也可问；两条同时配或历史路径不可读 ⇒ 按钮不亮', () => {
      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        expect(
          probeFor(writeTool({ historyPath: 'GET /contracts/{key}/history' })).canAsk('proxy_create_contract'),
        ).toBe(true);
        expect(
          probeFor(
            writeTool({
              statusPath: 'GET /contracts/status/{key}',
              historyPath: 'GET /contracts/{key}/history',
            }),
          ).canAsk('proxy_create_contract'),
        ).toBe(false);
        expect(
          probeFor(writeTool({ historyPath: 'POST /contracts/{key}/history' })).canAsk('proxy_create_contract'),
        ).toBe(false);
        expect(f.calls).toHaveLength(0);
      } finally {
        f.restore();
      }
    });
  });

  it('工具不在注册表 / 不是代理工具 ⇒ 不可问（unknown），不抛', async () => {
    const probe = probeFor();
    const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
    expect(r.conclusion).toBe('unknown');
    expect(r.reason).toBe('target-status-unavailable');
  });

  /**
   * AW-19: whether a query may be attempted is decided by the tool's **declaration**, not by the
   * incidental shape of the config. Three reverse cases: `yes` → `no` sends nothing and the
   * conclusion stays `unknown`; `yes` with nothing to ask records the gap and never reports success;
   * a tool that declares nothing is not asked either.
   *
   * AW-19：允不允许去问，由工具的**声明**决定，而不是由配置碰巧长什么样。
   *
   * 下面三条是任务书里的反向判据：
   * - `statusLookup: yes` 改成 `no` ⇒ **一个字节都不发**，结论停在 `unknown`；
   * - 声明 `yes` 但目标实际不提供（这里：没有可用的状态端点）⇒ 记成缺口（`target-status-unavailable`），
   *   **不得**报成功；
   * - 什么都没声明 ⇒ 同样不问。
   */
  describe('AW-19 能力声明把门（statusLookup）', () => {
    /** A proxy tool whose config *has* a status endpoint but which declares it must not be used. */
    class DeclaresNoStatusLookup extends ProxyTool {
      override readonly capabilities = { statusLookup: 'no' } as const;
    }

    /** A tool that claims a status lookup the deployment never configured a channel for. */
    class DeclaresLookupWithoutChannel extends ProxyTool {
      override readonly capabilities = { statusLookup: 'yes' } as const;
    }

    it('**反向**：statusLookup: no（即便配了 statusPath）⇒ 不再尝试查询，结论停在 unknown', async () => {
      const tool = new DeclaresNoStatusLookup(
        {
          name: 'proxy_create_contract',
          description: '建合同',
          method: 'POST',
          path: '/contracts',
          parameters: [],
          statusPath: 'GET /contracts/status/{key}',
        },
        delegation as any,
        base,
        audience,
      );
      const probe = probeFor(tool as unknown as ProxyTool);

      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('target-status-unavailable');
      } finally {
        f.restore();
      }
      // 声明说别问，就一个字节都不发 —— 不是「问了但没用」。
      expect(f.calls).toHaveLength(0);
      // 也不去签一张没人要用的委托 token。
      expect(delegation.sign).not.toHaveBeenCalled();
    });

    it('声明 yes 但目标实际不提供查询 ⇒ 记缺口（unknown），绝不报成功', async () => {
      const tool = new DeclaresLookupWithoutChannel(
        {
          name: 'proxy_create_contract',
          description: '建合同',
          method: 'POST',
          path: '/contracts',
          parameters: [],
        },
        delegation as any,
        base,
        audience,
      );
      const probe = probeFor(tool as unknown as ProxyTool);

      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('target-status-unavailable');
      } finally {
        f.restore();
      }
      expect(f.calls).toHaveLength(0);
    });

    it('未声明（capabilities 缺席）⇒ 也读作 unknown：没有声明就不问', async () => {
      // The constructor derives `statusLookup: 'yes'` from a configured `statusPath`, so the honest
      // "nothing declared" tool here is one that overrides the derivation with nothing at all.
      class DeclaresNothing extends ProxyTool {
        override readonly capabilities = {} as const;
      }
      const tool = new DeclaresNothing(
        {
          name: 'proxy_create_contract',
          description: '建合同',
          method: 'POST',
          path: '/contracts',
          parameters: [],
          statusPath: 'GET /contracts/status/{key}',
        },
        delegation as any,
        base,
        audience,
      );
      const probe = probeFor(tool as unknown as ProxyTool);

      const f = stubFetch(async () => answer({ status: 'executed' }));
      try {
        const r = await probe.lookup('proxy_create_contract', 'key-1', 'u1', attempt);
        expect(r.conclusion).toBe('unknown');
        expect(r.reason).toBe('target-status-unavailable');
      } finally {
        f.restore();
      }
      expect(f.calls).toHaveLength(0);
    });
  });

  /**
   * AW-17 read side: "can this target be asked at all?" is a property of the tool, and the read
   * surface needs it **without performing a query** — a list of in-flight calls must be able to say
   * "this one cannot be reconciled" instead of offering an action that would only report
   * `target-status-unavailable`.
   *
   * AW-17 读侧：「这个目标能不能问」是工具的属性，读面必须**不发起查询**就能回答 —— 在途调用清单
   * 要能说「这条对不了账」，而不是给一个只会报 `target-status-unavailable` 的按钮。
   */
  it('canAsk：配了 statusPath 才是可问；没配 / 工具不存在 ⇒ false（不发任何请求）', () => {
    const f = stubFetch(async () => answer({ status: 'executed' }));
    try {
      const configured = probeFor(writeTool({ statusPath: 'GET /contracts/status/{key}' }));
      expect(configured.canAsk('proxy_create_contract')).toBe(true);

      const notConfigured = probeFor(writeTool());
      expect(notConfigured.canAsk('proxy_create_contract')).toBe(false);

      // Unknown tool / non-proxy tool ⇒ cannot ask, and the question itself is not a request.
      // 未知工具 / 非代理工具 ⇒ 问不了；而这个提问本身不构成任何请求。
      expect(configured.canAsk('no_such_tool')).toBe(false);
      expect(f.calls).toHaveLength(0);
    } finally {
      f.restore();
    }
  });

  it('canAsk 与 lookup 问同一组门：声明不是 yes / 路径不可读 ⇒ false（按钮不亮）', () => {
    // `lookup` refuses a declared `no` before it sends anything, and refuses a path it would never
    // send (non-GET, absolute, no `{key}`). `canAsk` drives the console button, so it must answer with
    // the same predicate — otherwise the button offers a query the probe will always refuse.
    // `lookup` 在发出任何字节之前就拒绝声明为 `no` 的工具，也拒绝它绝不会发出的路径（非 GET、绝对、无
    // `{key}`）。`canAsk` 驱动控制台按钮，故必须用同一组判据 —— 否则按钮提供的是一次探针必然拒绝的查询。
    const f = stubFetch(async () => answer({ status: 'executed' }));
    try {
      expect(probeFor(writeTool({ statusPath: 'GET /c/{key}' })).canAsk('proxy_create_contract')).toBe(true);
      expect(probeFor(writeTool({ statusPath: 'POST /c/{key}' })).canAsk('proxy_create_contract')).toBe(false);
      expect(probeFor(writeTool({ statusPath: 'GET /c/no-key' })).canAsk('proxy_create_contract')).toBe(false);
      expect(probeFor(writeTool({ statusPath: 'GET https://elsewhere/{key}' })).canAsk('proxy_create_contract')).toBe(false);
      // The declaration gate is the other half: a configured path on a tool that declares `no` is not
      // a query anyone may run, so the button must stay dark.
      // 另一半是声明门：声明为 `no` 的工具即便配了路径，也不是任何人可以跑的查询 —— 按钮必须不亮。
      const refuses = new (class extends ProxyTool {
        override readonly capabilities = { statusLookup: 'no' } as const;
      })(
        {
          name: 'proxy_create_contract',
          description: '建合同',
          method: 'POST',
          path: '/contracts',
          parameters: [],
          statusPath: 'GET /c/{key}',
        },
        delegation as any,
        base,
        audience,
      );
      expect(probeFor(refuses).canAsk('proxy_create_contract')).toBe(false);
      expect(f.calls).toHaveLength(0);
    } finally {
      f.restore();
    }
  });
});
