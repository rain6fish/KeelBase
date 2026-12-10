// SPDX-License-Identifier: Apache-2.0

import { BadRequestException, ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditReviewService, mergeRanges, uncoveredRanges } from './audit-review.service';
import type { AuditService } from './audit.service';

/**
 * AW-12, the parts that are pure or decided before the database is touched:
 *  - the range algebra (merge what a receipt covers, and say what is left),
 *  - the explicit assignment (owner + cadence),
 *  - the write guards (only the assigned reviewer; never a range ahead of the chain).
 *
 * The chain-facing half — deleting a receipt flips its range back to unreviewed, forging one fails
 * verification — needs a real database and lives in `test/audit-record-review.e2e-spec.ts`.
 *
 * AW-12 中**纯函数**与**落库之前**就决定的那一半：区间代数、显式指派（复核人 + 频度）、写入门禁
 * （只有被指派的复核人能签；不得签一个越过链尾的区间）。面对真链的那一半在 e2e 里。
 */
const configOf = (env: Record<string, string>): ConfigService =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

function repoWithMaxId(
  maxId: number | null,
  rows: Array<{ id: number; action: string; authorization?: string | null }> = [],
) {
  const qb = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue({ maxId }),
    getRawMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn().mockResolvedValue(0),
  };
  return {
    createQueryBuilder: jest.fn(() => qb),
    find: jest.fn(async () => rows),
    builder: qb,
  } as never;
}

function build(
  env: Record<string, string>,
  maxId: number | null = 10,
  rows: Array<{ id: number; action: string; authorization?: string | null }> = [],
) {
  const auditService = { log: jest.fn().mockResolvedValue({ id: 11, createdAt: new Date('2026-11-06T00:00:00Z') }) };
  const service = new AuditReviewService(
    repoWithMaxId(maxId, rows),
    auditService as unknown as AuditService,
    configOf(env),
  );
  return { service, auditService };
}

const serviceWith = (repo: unknown, env: Record<string, string> = {}) =>
  new AuditReviewService(repo as never, { log: jest.fn() } as unknown as AuditService, configOf(env));

/** A receipt row as the chain stores it: the claim lives in `detail`, signed as one JSON object. */
const receipt = (id: number, detail: string | null, username: string | null = 'alice') => ({
  id,
  detail,
  userId: '1',
  username,
  createdAt: new Date('2026-11-01T00:00:00Z'),
});
const claimDetail = (fromId: number, throughId: number, cadenceDays: number | null = 7) =>
  JSON.stringify({ cadenceDays, fromId, kind: 'audit_review', throughId });

function statusRepo(opts: {
  receipts: ReturnType<typeof receipt>[];
  maxId: number | null;
  totalRows: number;
  /** Rows the sweep finds inside a given range — the `describeRanges` aggregate. */
  rowsIn: (fromId: number, throughId: number) => number;
  /** Rows inside a merged covered range — the `countInRanges` count. */
  coveredIn: (fromId: number, throughId: number) => number;
  /** F-70: the chain rows of a declared-exempt class, keyed by action. */
  notApplicable?: Record<string, { rows: number; firstRowAt?: string; lastRowAt?: string }>;
}) {
  let rawCalls = 0;
  let pendingRange: { fromId: number; throughId: number } | null = null;
  let pendingNaAction: string | null = null;
  const builder = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockImplementation(function (
      this: unknown,
      _sql: string,
      params?: { action?: string },
    ) {
      if (params?.action) pendingNaAction = params.action;
      return this;
    }),
    andWhere: jest.fn().mockImplementation(function (
      this: unknown,
      sql: string,
      params: { from: number; through: number },
    ) {
      if (sql.includes('BETWEEN')) {
        pendingRange = { fromId: params.from, throughId: params.through };
        pendingNaAction = null;
      }
      return this;
    }),
    groupBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn(async () => []),
    getRawOne: jest.fn(async () => {
      if (rawCalls++ === 0) return { maxId: opts.maxId };
      if (pendingNaAction) {
        const found = opts.notApplicable?.[pendingNaAction];
        return {
          rows: found?.rows ?? 0,
          firstRowAt: found?.firstRowAt ?? null,
          lastRowAt: found?.lastRowAt ?? null,
        };
      }
      const range = pendingRange ?? { fromId: 1, throughId: 1 };
      const rows = opts.rowsIn(range.fromId, range.throughId);
      return rows === 0
        ? { rows: 0, minId: null, maxId: null, firstRowAt: null }
        : { rows, minId: range.fromId, maxId: range.throughId, firstRowAt: '2026-11-01T00:00:00Z' };
    }),
    getCount: jest.fn(async () => {
      const range = pendingRange ?? { fromId: 1, throughId: 1 };
      return opts.coveredIn(range.fromId, range.throughId);
    }),
  };
  return {
    // Honour `take` the way the database does (ASC order, so the oldest N), so a read that
    // silently caps itself at an oldest-N window actually loses the newer rows here too.
    // 像数据库那样兑现 `take`（ASC ⇒ 最旧 N 条），这样「悄悄只取最旧 N 条」的读法在这里也会真的
    // 丢掉较新的行。
    find: jest.fn(async (arg?: { take?: number }) =>
      arg?.take ? opts.receipts.slice(0, arg.take) : opts.receipts,
    ),
    count: jest.fn(async (arg?: unknown) => (arg ? opts.receipts.length : opts.totalRows)),
    createQueryBuilder: jest.fn(() => builder),
    builder,
    opts,
  } as never;
}

describe('AW-12 review range algebra', () => {
  it('merges overlapping and adjacent ranges; order does not matter', () => {
    expect(
      mergeRanges([
        { fromId: 5, throughId: 8 },
        { fromId: 1, throughId: 4 },
        { fromId: 10, throughId: 12 },
      ]),
    ).toEqual([
      { fromId: 1, throughId: 8 },
      { fromId: 10, throughId: 12 },
    ]);
  });

  it('reports exactly what is left: the ends and the holes', () => {
    expect(uncoveredRanges([{ fromId: 3, throughId: 5 }], 8)).toEqual([
      { fromId: 1, throughId: 2 },
      { fromId: 6, throughId: 8 },
    ]);
  });

  it('nothing covered ⇒ everything is unreviewed; coverage past the end adds no phantom range', () => {
    expect(uncoveredRanges([], 4)).toEqual([{ fromId: 1, throughId: 4 }]);
    expect(uncoveredRanges([{ fromId: 1, throughId: 99 }], 4)).toEqual([]);
  });
});

describe('AW-12 explicit assignment', () => {
  it('is assigned only when BOTH owner and cadence are set', () => {
    expect(build({}).service.reviewConfig()).toEqual({
      configured: false,
      owner: null,
      cadenceDays: null,
      bindings: [],
    });
    expect(build({ AUDIT_REVIEW_OWNER: 'alice' }).service.reviewConfig().configured).toBe(false);
    expect(build({ AUDIT_REVIEW_CADENCE_DAYS: '7' }).service.reviewConfig().configured).toBe(false);
    expect(build({ AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '7' }).service.reviewConfig()).toEqual({
      configured: true,
      owner: 'alice',
      cadenceDays: 7,
      bindings: [],
    });
  });

  it('reads the cadence the validator actually hands over — a number, not the raw string', () => {
    // The env schema declares this key `Joi.number()`, and Nest stores the validated (coerced) value.
    // A string-only reading called `.trim()` on that number and threw on the very configuration this
    // feature exists for; this pins the shape the validator produces.
    // 环境 schema 把该键声明为 `Joi.number()`，Nest 存的是**校验后**的值。只按字符串读会在数字上
    // 调 `.trim()` 并抛错 —— 正是「本功能存在的那一种配置」。此用例钉住校验器实际交出来的形状。
    const validatorEnv = {
      get: (key: string) =>
        key === 'AUDIT_REVIEW_CADENCE_DAYS' ? 7 : key === 'AUDIT_REVIEW_OWNER' ? 'alice' : undefined,
    };
    const service = new AuditReviewService(
      repoWithMaxId(10),
      { log: jest.fn() } as unknown as AuditService,
      validatorEnv as unknown as ConfigService,
    );
    expect(service.reviewConfig()).toEqual({
      configured: true,
      owner: 'alice',
      cadenceDays: 7,
      bindings: [],
    });
  });

  it('rejects a cadence that is not a positive integer', () => {
    expect(
      build({ AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '0' }).service.reviewConfig().cadenceDays,
    ).toBeNull();
    expect(
      build({ AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '7.5' }).service.reviewConfig().cadenceDays,
    ).toBeNull();
  });
});

describe('AW-12 signing guards', () => {
  it('only the assigned reviewer may sign when an owner is configured', async () => {
    const { service, auditService } = build({ AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '7' });
    await expect(
      service.record({ id: 2, username: 'bob' }, { fromId: 1, throughId: 5 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auditService.log).not.toHaveBeenCalled();

    await expect(
      service.record({ id: 1, username: 'alice' }, { fromId: 1, throughId: 5 }),
    ).resolves.toMatchObject({ fromId: 1, throughId: 5, cadenceDays: 7 });
  });

  it('any audit reader may sign when nobody is assigned (and the statement says so)', async () => {
    const { service } = build({});
    await expect(
      service.record({ id: 2, username: 'bob' }, { fromId: 1, throughId: 5 }),
    ).resolves.toMatchObject({ fromId: 1, throughId: 5, cadenceDays: null });
  });

  it('refuses an inverted or non-positive range', async () => {
    const { service, auditService } = build({});
    await expect(service.record({ id: 1, username: 'a' }, { fromId: 5, throughId: 4 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.record({ id: 1, username: 'a' }, { fromId: 0, throughId: 4 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('refuses a range ahead of the chain — a review cannot cover rows nobody wrote', async () => {
    const { service, auditService } = build({}, 10);
    await expect(service.record({ id: 1, username: 'a' }, { fromId: 1, throughId: 11 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('writes the scope into the attested detail, as canonical JSON', async () => {
    const { service, auditService } = build({ AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '7' });
    await service.record({ id: 1, username: 'alice' }, { fromId: 3, throughId: 9 });

    const entry = auditService.log.mock.calls[0][0] as { action: string; detail: string; userId: string };
    expect(entry.action).toBe('audit_review');
    expect(entry.userId).toBe('1');
    expect(JSON.parse(entry.detail)).toEqual({
      cadenceDays: 7,
      fromId: 3,
      kind: 'audit_review',
      throughId: 9,
    });
  });
});

/**
 * The chain-facing half of `status()` decided against a fake repository: which receipts are read,
 * which of them are malformed, and what is left unreviewed once their ranges are merged.
 *
 * `status()` 在假仓储上判的那一半：读回哪些回执、其中哪些读不出来，以及区间合并后还剩什么没复核。
 */
describe('AW-12 review status', () => {
  it('merges what receipts cover, reports the holes, and counts receipts out of the reviewable total', async () => {
    const repo = statusRepo({
      receipts: [receipt(2, claimDetail(1, 5)), receipt(7, claimDetail(9, 9))],
      maxId: 10,
      totalRows: 10,
      rowsIn: (from, through) => (from === 6 && through === 8 ? 3 : 0),
      coveredIn: () => 0,
    });

    const status = await serviceWith(repo).status();

    expect(status.maxAuditId).toBe(10);
    expect(status.totalRows).toBe(10);
    // Two of the ten positions are receipts, so eight rows are what a receipt could speak about.
    expect(status.reviewableRows).toBe(8);
    expect(status.reviewedRanges).toEqual([
      { fromId: 1, throughId: 5 },
      { fromId: 9, throughId: 9 },
    ]);
    expect(status.unreviewedRanges).toEqual([
      { fromId: 6, throughId: 8, rows: 3, firstRowAt: '2026-11-01T00:00:00.000Z' },
    ]);
    expect(status.malformedReceipts).toBe(0);
    expect(status.receiptsTotal).toBe(2);
    expect(status.receiptsTruncated).toBe(false);
    // Newest first — the list is for a reader scanning recent attestations.
    // 最近的在前 —— 这份清单是给扫最近一次见证的读者看的。
    expect(status.receipts.map((r) => [r.fromId, r.throughId])).toEqual([
      [9, 9],
      [1, 5],
    ]);
  });

  it('caps the returned list but says so, while coverage still uses every receipt', async () => {
    // 60 receipts — above MAX_RECEIPTS_RETURNED (50), each covering one separated position.
    // 60 张回执 —— 超过 MAX_RECEIPTS_RETURNED（50），每张覆盖一个不相邻的链位。
    const receipts = Array.from({ length: 60 }, (_, i) =>
      receipt(i + 1, claimDetail(i * 2 + 1, i * 2 + 1)),
    );
    const repo = statusRepo({
      receipts,
      maxId: 120,
      totalRows: 120,
      rowsIn: () => 0,
      coveredIn: () => 0,
    });

    const status = await serviceWith(repo).status();

    expect(status.receiptsTotal).toBe(60);
    expect(status.receiptsTruncated).toBe(true);
    expect(status.receipts).toHaveLength(50);
    // Newest first: positions 60 down to 11; the oldest ten are the ones not listed.
    // 最近的在前：链位 60 到 11；最旧的十张不在清单里。
    expect(status.receipts[0].id).toBe(60);
    expect(status.receipts[status.receipts.length - 1].id).toBe(11);
    // All 60 still contribute to coverage — the cap is on the list, not on the computation.
    // 60 张全都参与覆盖计算 —— 上限只管清单，不管计算。
    expect(status.reviewedRanges).toHaveLength(60);
    expect(status.reviewedRanges).toContainEqual({ fromId: 119, throughId: 119 });
    expect(status.unreviewedRanges).toEqual([]);
  });

  it('reads past the oldest 2000 receipts: a newer receipt still covers its rows', async () => {
    // The old read took the oldest 2000 rows, so receipt 2001 — the one covering the tail — never
    // entered the computation. This fake honours `take`, so that reading loses it here as well.
    // 旧读法只取最旧 2000 条，于是覆盖链尾的第 2001 张回执根本没参与计算。这个假仓储兑现 `take`，
    // 故旧读法在这里同样会丢掉它。
    const receipts = [
      ...Array.from({ length: 2000 }, (_, i) => receipt(i + 1, claimDetail(1, 5))),
      receipt(2001, claimDetail(2000, 2100)),
    ];
    const repo = statusRepo({
      receipts,
      maxId: 2100,
      totalRows: 2100,
      rowsIn: () => 0,
      coveredIn: () => 0,
    });
    const service = serviceWith(repo);

    const status = await service.status();

    expect(status.reviewedRanges).toEqual([
      { fromId: 1, throughId: 5 },
      { fromId: 2000, throughId: 2100 },
    ]);
    expect(status.receiptsTotal).toBe(2001);
    expect(status.receiptsTruncated).toBe(true);
    expect(status.receipts[0]).toMatchObject({ id: 2001, fromId: 2000, throughId: 2100 });
    // The same «read every receipt» rule backs the per-row question.
    // 「读全部回执」这条规则同样支撑按行的问题。
    await expect(service.isRowCovered(2100)).resolves.toBe(true);
  });

  it('a receipt whose claim cannot be read covers nothing and is counted, not guessed', async () => {
    const repo = statusRepo({
      receipts: [receipt(1, '{not json'), receipt(2, null), receipt(3, claimDetail(4, 4))],
      maxId: 4,
      totalRows: 4,
      rowsIn: (from, through) => (from === 1 && through === 3 ? 2 : 0),
      coveredIn: (from, through) => (from === 4 ? 1 : 0),
    });

    const status = await serviceWith(repo).status();

    expect(status.malformedReceipts).toBe(2);
    expect(status.reviewedRanges).toEqual([{ fromId: 4, throughId: 4 }]);
    expect(status.receipts).toHaveLength(1);
    // Only the valid receipt counts as a receipt; the unreadable rows are no receipt (fail-closed),
    // and their absence from the list is not «truncation».
    // 只有有效回执才算回执；读不出来的行等于没有回执（fail-closed），它们不在清单里**不算**截断。
    expect(status.receiptsTotal).toBe(1);
    expect(status.receiptsTruncated).toBe(false);
    // Four positions, three consumed by (unreadable) receipts, one record reviewed ⇒ two left.
    expect(status.reviewableRows).toBe(1);
    expect(status.reviewedRows).toBe(1);
    expect(status.unreviewedRows).toBe(0);
  });

  it('"is this row covered" answers from the receipts, not from a window', async () => {
    const repo = statusRepo({
      receipts: [receipt(2, claimDetail(1, 5)), receipt(7, claimDetail(9, 9))],
      maxId: 10,
      totalRows: 10,
      rowsIn: () => 0,
      coveredIn: () => 0,
    });
    const service = serviceWith(repo);

    await expect(service.isRowCovered(3)).resolves.toBe(true);
    await expect(service.isRowCovered(5)).resolves.toBe(true);
    await expect(service.isRowCovered(6)).resolves.toBe(false);
    await expect(service.isRowCovered(9)).resolves.toBe(true);
  });

  it('the window reading subtracts what the receipts cover; an empty window answers zero', async () => {
    const window = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-11-02T00:00:00Z') };
    const repoAnswering = (counts: number[]) => {
      let i = 0;
      const builder = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getCount: jest.fn(async () => counts[i++] ?? 0),
      };
      return {
        find: jest.fn(async () => [receipt(2, claimDetail(1, 5))]),
        count: jest.fn(async () => 0),
        createQueryBuilder: jest.fn(() => builder),
      } as never;
    };

    // Ten rows in the window, four of them inside the reviewed range ⇒ six are unreviewed.
    // 窗口内 10 行，其中 4 行落在已复核区间内 ⇒ 6 行未复核。
    await expect(
      serviceWith(repoAnswering([10, 4])).unreviewedRowsInWindow(window),
    ).resolves.toBe(6);

    // No rows at all ⇒ zero, and the per-range counts are not asked (there is nothing to subtract).
    // 一行都没有 ⇒ 零，且不再去问各区间计数（没有可减的东西）。
    const empty = repoAnswering([0]);
    await expect(serviceWith(empty).unreviewedRowsInWindow(window)).resolves.toBe(0);
    expect((empty as unknown as { createQueryBuilder: jest.Mock }).createQueryBuilder).toHaveBeenCalledTimes(1);
  });

  it('an empty chain reports nothing reviewed and nothing unreviewed', async () => {
    const repo = statusRepo({
      receipts: [],
      maxId: null,
      totalRows: 0,
      rowsIn: () => 0,
      coveredIn: () => 0,
    });

    const status = await serviceWith(repo).status();

    expect(status.maxAuditId).toBeNull();
    expect(status.totalRows).toBe(0);
    expect(status.unreviewedRanges).toEqual([]);
    expect(status.receipts).toEqual([]);
    expect(status.receiptsTotal).toBe(0);
    expect(status.receiptsTruncated).toBe(false);
    expect(status.truncated).toBe(false);
  });
});

/**
 * F-70: assignment is per record class / per risk level, with a **reasoned** exemption that is kept
 * apart from `unknown`. These cases pin the three things the ledger asked for: the binding decides
 * who signs, an unconfigured deployment keeps the old global behaviour, and an exemption is neither a
 * reading nor a miss.
 *
 * F-70：指派按记录类 / 风险级给，并有一条**带理由**的豁免，与 `unknown` 分开。这些用例钉住台账要的
 * 三件事：绑定决定谁能签；未配置的部署保持旧的全局行为；豁免既不是一次阅读，也不是一次漏读。
 */
describe('F-70 per-class review bindings', () => {
  const encode = (bindings: unknown[]) => JSON.stringify(bindings);

  it('reads the binding list into the config — an absent list keeps the pre-F-70 shape', () => {
    expect(build({}).service.reviewConfig().bindings).toEqual([]);
    const env = {
      AUDIT_REVIEW_BINDINGS: encode([{ action: 'chat', owner: 'bob', cadenceDays: 3 }]),
    };
    expect(build(env).service.reviewConfig().bindings).toEqual([
      { action: 'chat', owner: 'bob', cadenceDays: 3 },
    ]);
    // A binding assigns a class without making the *global* pair configured: the two are separate
    // facts, and the window-level question is answered by `isWindowAssigned`.
    // 绑定指派了一个类，但不会让**全局**那一对变成「已配置」：两者是不同事实，窗口级的问题由
    // `isWindowAssigned` 回答。
    expect(build(env).service.reviewConfig().configured).toBe(false);
  });

  it('a class binding overrides the global owner for its rows — and only for its rows', async () => {
    const env = {
      AUDIT_REVIEW_OWNER: 'alice',
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([{ action: 'chat', owner: 'bob' }]),
    };
    const chatOnly = build(env, 10, [
      { id: 1, action: 'chat' },
      { id: 2, action: 'chat' },
    ]);
    await expect(
      chatOnly.service.record({ id: 2, username: 'bob' }, { fromId: 1, throughId: 2 }),
    ).resolves.toMatchObject({ fromId: 1, throughId: 2, cadenceDays: 7 });

    // bob's grant is the chat class only: the global owner still owns everything else.
    // bob 的授予只覆盖 chat 类：其余行仍归全局 owner。
    const mixed = build(env, 10, [
      { id: 1, action: 'chat' },
      { id: 2, action: 'tool_call' },
    ]);
    await expect(
      mixed.service.record({ id: 2, username: 'bob' }, { fromId: 1, throughId: 2 }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // And the global owner cannot sign the class that was handed to bob.
    // 反过来，全局 owner 也不能签已经交给 bob 的那个类。
    const chatOnlyAgain = build(env, 10, [{ id: 1, action: 'chat' }]);
    await expect(
      chatOnlyAgain.service.record({ id: 1, username: 'alice' }, { fromId: 1, throughId: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a risk-level binding matches only rows whose authorization recorded that level; the rest fall through', () => {
    const env = {
      AUDIT_REVIEW_OWNER: 'alice',
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([{ action: 'tool_call', riskLevel: 'R4', owner: 'carol' }]),
    };
    const { service } = build(env);
    const r4 = JSON.stringify({ allowed: true, riskLevel: 'R4' });
    const r1 = JSON.stringify({ allowed: true, riskLevel: 'R1' });

    expect(service.assignmentFor({ action: 'tool_call', authorization: r4 }).owner).toBe('carol');
    // A row that recorded another level is not silently promoted to R4.
    // 记了别的风险级的行，不会被悄悄当成 R4。
    expect(service.assignmentFor({ action: 'tool_call', authorization: r1 }).owner).toBe('alice');
    // No recorded level ⇒ no guess: the global fallback decides.
    // 没记风险级 ⇒ 不猜：由全局回退决定。
    expect(service.assignmentFor({ action: 'tool_call' }).owner).toBe('alice');
  });

  it('the receipt records the tightest cadence among the rows it covers', async () => {
    const env = {
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'chat', cadenceDays: 3 },
        { action: 'tool_call', cadenceDays: 9 },
      ]),
    };
    const { service, auditService } = build(env, 10, [
      { id: 1, action: 'chat' },
      { id: 2, action: 'tool_call' },
    ]);
    await service.record({ id: 1, username: 'anyone' }, { fromId: 1, throughId: 2 });

    const entry = auditService.log.mock.calls[0][0] as { detail: string };
    expect(JSON.parse(entry.detail)).toEqual({ cadenceDays: 3, fromId: 1, kind: 'audit_review', throughId: 2 });
  });

  it('an exemption is listed with owner + reason and excluded from every reviewed/unreviewed figure', async () => {
    const env = {
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'page navigation carries no business data' },
      ]),
    };
    const repo = statusRepo({
      receipts: [receipt(2, JSON.stringify({ cadenceDays: 7, fromId: 1, kind: 'audit_review', throughId: 1 }))],
      maxId: 3,
      totalRows: 3,
      // Two of the three rows are exempt; nothing is counted inside the covered range either.
      // 三行里有两行豁免；已覆盖区间里也不计任何行。
      rowsIn: () => 0,
      coveredIn: () => 0,
      notApplicable: { navigate: { rows: 2, firstRowAt: '2026-11-01T00:00:00Z', lastRowAt: '2026-11-02T00:00:00Z' } },
    });

    const status = await serviceWith(repo, env).status();

    expect(status.notApplicableClasses).toEqual([
      {
        action: 'navigate',
        owner: 'alice',
        reason: 'page navigation carries no business data',
        rows: 2,
        firstRowAt: '2026-11-01T00:00:00.000Z',
        lastRowAt: '2026-11-02T00:00:00.000Z',
      },
    ]);
    expect(status.notApplicableRows).toBe(2);
    // Three positions, one of them the receipt itself, two exempt ⇒ nothing reviewable.
    // 三个链位，其中一个是回执本身、两个豁免 ⇒ 没有可复核的记录。
    expect(status.reviewableRows).toBe(0);
    expect(status.reviewedRows).toBe(0);
    expect(status.unreviewedRows).toBe(0);
  });

  it('isAssigned treats an exemption as assigned and otherwise needs both owner and cadence', () => {
    const env = {
      AUDIT_REVIEW_OWNER: 'alice',
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
        { action: 'chat', owner: 'bob' },
      ]),
    };
    const { service } = build(env);
    expect(service.isAssigned({ action: 'chat' })).toBe(true);
    expect(service.isAssigned({ action: 'navigate' })).toBe(true);
    expect(service.isNotApplicable({ action: 'navigate' })).toBe(true);

    // An owner without any cadence is not an assignment: reading has no beat.
    // 只有 owner、任何频度都没有，不算指派：这次阅读没有节拍。
    const noCadence = build({
      AUDIT_REVIEW_OWNER: 'alice',
      AUDIT_REVIEW_BINDINGS: encode([{ action: 'chat', owner: 'bob' }]),
    }).service;
    expect(noCadence.isAssigned({ action: 'chat' })).toBe(false);
  });

  it('counts exempt rows in a window on their own query, and asks nothing when no class is exempt', async () => {
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getCount: jest.fn(async () => 4),
    };
    const repo = {
      createQueryBuilder: jest.fn(() => qb),
      find: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    };
    const env = {
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
      ]),
    };
    const window = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-11-02T00:00:00Z') };

    await expect(serviceWith(repo, env).notApplicableRowsInWindow(window)).resolves.toBe(4);
    expect(qb.where).toHaveBeenCalledWith('log.action IN (:...naActions)', { naActions: ['navigate'] });

    const untouched = { createQueryBuilder: jest.fn() };
    await expect(serviceWith(untouched, {}).notApplicableRowsInWindow(window)).resolves.toBe(0);
    expect(untouched.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('a receipt row inside the range does not block the owner of the records around it', async () => {
    const env = {
      AUDIT_REVIEW_OWNER: 'alice',
      AUDIT_REVIEW_CADENCE_DAYS: '7',
      AUDIT_REVIEW_BINDINGS: encode([{ action: 'chat', owner: 'bob' }]),
    };
    const { service } = build(env, 10, [
      { id: 1, action: 'audit_review' },
      { id: 2, action: 'chat' },
    ]);

    await expect(
      service.record({ id: 2, username: 'bob' }, { fromId: 1, throughId: 2 }),
    ).resolves.toMatchObject({ fromId: 1, throughId: 2, cadenceDays: 7 });
  });

  it('a malformed binding list fails closed instead of reading as «no bindings»', () => {
    const env = {
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'navigate', notApplicable: true, owner: 'alice' },
      ]),
    };
    expect(() => build(env).service.reviewConfig()).toThrow(InternalServerErrorException);
  });

  it('isWindowAssigned asks the classes actually present — bindings or exemptions may assign them', async () => {
    const envNoGlobal = {
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'chat', owner: 'bob', cadenceDays: 3 },
        { action: 'navigate', notApplicable: true, owner: 'alice', reason: 'no business data' },
      ]),
    };
    const repo = {
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(async () => [
          { action: 'chat', rows: 2 },
          { action: 'navigate', rows: 1 },
        ]),
      })),
      find: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    };

    const window = { since: new Date('2026-11-01T00:00:00Z'), until: new Date('2026-11-02T00:00:00Z') };
    await expect(serviceWith(repo, envNoGlobal).isWindowAssigned(window)).resolves.toBe(true);

    // A class with no binding and no global pair is unassigned, and the fact says so.
    // 一个既无绑定、也无全局配置的类就是未指派，事实如实作答。
    const repoWithTool = {
      ...repo,
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(async () => [
          { action: 'chat', rows: 2 },
          { action: 'tool_call', rows: 1 },
        ]),
      })),
    };
    await expect(serviceWith(repoWithTool, envNoGlobal).isWindowAssigned(window)).resolves.toBe(false);

    // A risk-scoped binding alone does not assign the class, but a class-level binding beside it does.
    // 只有风险级绑定不足以指派这个类；旁边有一条类级绑定则可以。
    const envMixed = {
      AUDIT_REVIEW_BINDINGS: encode([
        { action: 'tool_call', riskLevel: 'R4', owner: 'carol' },
        { action: 'tool_call', owner: 'bob', cadenceDays: 7 },
      ]),
    };
    const repoToolOnly = {
      ...repo,
      createQueryBuilder: jest.fn(() => ({
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn(async () => [{ action: 'tool_call', rows: 3 }]),
      })),
    };
    await expect(serviceWith(repoToolOnly, envMixed).isWindowAssigned(window)).resolves.toBe(true);
    // The global pair short-circuits: every row is assigned regardless of class.
    // 全局那一对会短路：无论什么类，每一行都已指派。
    await expect(
      serviceWith(repoWithTool, { ...envNoGlobal, AUDIT_REVIEW_OWNER: 'alice', AUDIT_REVIEW_CADENCE_DAYS: '7' }).isWindowAssigned(window),
    ).resolves.toBe(true);
  });
});
