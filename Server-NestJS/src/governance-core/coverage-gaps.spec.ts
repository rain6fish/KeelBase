// SPDX-License-Identifier: Apache-2.0

import {
  COVERAGE_GAPS,
  CoverageFacts,
  applicableGaps,
  deriveVerdict,
} from './coverage-gaps';

/**
 * What these cases pin is that the verdict is **derived**, and that the registry cannot quietly
 * lose its teeth: the ids stay stable and unique, the wire text stays English (a Chinese `statement`
 * would be rendered to a third party who has no i18n), and only a `high` gap is allowed to say
 * "we cannot even tell what is missing".
 *
 * The last two cases are the ones worth reading twice: **today no package can come back `complete`** —
 * three gaps keep every package off it: `chain-tail-deletion` needs an external anchor the deployment
 * has no endpoint for, `action-never-recorded` needs an independent census of actions that nothing
 * ingests, and `tool-output-not-in-audit-row` holds for every package by construction. All three are
 * intended, not bugs. If someone later "fixes" them by dropping a gap, those cases go red on purpose.
 *
 * 这些用例钉的是「结论是**算出来的**」，以及登记表不会悄悄失去牙齿：id 稳定且唯一；出门的文本保持英文
 * （一份中文 `statement` 会被交给**没有 i18n 的第三方**）；只有 `high` 缺口才允许说「连漏了什么都说不出」。
 *
 * 最后两条案例值得读两遍：**今天没有一份包能判 `complete`** —— 有三条缺口把每一份包都挡在门外：
 * `chain-tail-deletion` 要靠外部锚，而本部署没有外部锚的端点；`action-never-recorded` 要靠一份独立于
 * 治理写入的动作清单，而今天没有摄取这样的源；`tool-output-not-in-audit-row` 则按构造对每一份包都成立。
 * 三者都是**有意的**，不是 bug。若将来有人靠删掉缺口来「修」它，这些用例会**故意变红**。
 */
const CLEAN: CoverageFacts = {
  runtime: 'ts',
  host: 'none',
  hostOwnsBusinessWrite: false,
  hostOwnAiPath: false,
  auditGranularity: 'all',
  sharedCacheAcrossDeployments: false,
  nonDiscreteActionSurfacesExposed: false,
  packageHasExternalAnchor: true,
  packageHasEffectWithoutSnapshot: false,
  packageHasOpenDispute: false,
  packageHasStalledRevoke: false,
  packageHasChatRow: false,
  packageHasIndependentActionCensus: true,
  externalWriteTargetWithoutStatusQuery: false,
  recordReviewConfigured: true,
  packageHasUnreviewedRows: false,
  packageHasNotApplicableRows: false,
};

const facts = (overrides: Partial<CoverageFacts> = {}): CoverageFacts => ({ ...CLEAN, ...overrides });

describe('coverage-gaps（缺口登记表单一真源）', () => {
  it('id：唯一、kebab-case（复用一个 id 会改变一份已发出的包的含义）', () => {
    const ids = COVERAGE_GAPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('覆盖面：AW-1 点名的那几处，每一处都能在表里找到它的由来', () => {
    const origins = COVERAGE_GAPS.map((g) => g.origin);
    for (const named of ['ACT-8', 'HS-9', 'REV-6', 'D28④', 'D42']) {
      expect(origins.some((o) => o.includes(named))).toBe(true);
    }
    // D49⑤ is deliberately absent — JV-65 must first settle whether it still holds. An unverified
    // gap is worse than none: it would attach a false caveat to every package.
    // D49⑤（副作用行显示不了「谁」）**有意不在表里** —— JV-65 要先核定它是否仍成立：
    // 本仓 `SideEffect` 实体是带 owner 的，那句读数可能只是「实体有、端点不透」。
    // 一条**未经核实**的缺口比没有更糟：它会给每一份包挂上一句假的告诫。
    expect(origins.some((o) => o.includes('D49'))).toBe(false);
  });

  it('每一条都留由来（origin 不上 wire，但缺了就没法追溯它为什么存在）', () => {
    for (const gap of COVERAGE_GAPS) expect(gap.origin.trim().length).toBeGreaterThan(0);
  });

  it('statement：非空、以句号收尾、**不含中文**（wire 上给的是没有 i18n 的第三方）', () => {
    for (const gap of COVERAGE_GAPS) {
      expect(gap.statement.trim().length).toBeGreaterThan(0);
      expect(gap.statement.endsWith('.')).toBe(true);
      expect(gap.statement).not.toMatch(/[一-鿿]/);
    }
  });

  it('只有 high 才允许判 unknown —— 说「连漏了什么都说不出」是最强的一句话', () => {
    for (const gap of COVERAGE_GAPS) {
      if (gap.verdictImpact === 'unknown') expect(gap.severity).toBe('high');
    }
  });

  it('谓词求值：空 appliesWhen 恒适用；有条件的按事实命中', () => {
    const always = COVERAGE_GAPS.filter((g) => g.appliesWhen.length === 0);
    for (const gap of always) expect(applicableGaps(CLEAN)).toContainEqual(gap);

    // granularity=off and write are two mutually exclusive entries; they must not both fire.
    // granularity=off 与 write 是两条互斥的条目，不该同时出现。
    const off = applicableGaps(facts({ auditGranularity: 'off' })).map((g) => g.id);
    const write = applicableGaps(facts({ auditGranularity: 'write' })).map((g) => g.id);
    expect(off).toContain('audit-granularity-off');
    expect(off).not.toContain('audit-granularity-write-drops-conversation-rows');
    expect(write).toContain('audit-granularity-write-drops-conversation-rows');
    expect(write).not.toContain('audit-granularity-off');
  });

  it('谓词是多条件合取：宿主那两条只在 java + 对应条件同时成立时才出', () => {
    const tsHost = applicableGaps(
      facts({ runtime: 'ts', host: 'yudao', hostOwnsBusinessWrite: true, hostOwnAiPath: true }),
    ).map((g) => g.id);
    expect(tsHost).not.toContain('host-write-not-in-same-transaction');

    const java = applicableGaps(
      facts({ runtime: 'java', hostOwnsBusinessWrite: true, hostOwnAiPath: true }),
    ).map((g) => g.id);
    expect(java).toContain('host-write-not-in-same-transaction');
    expect(java).toContain('host-ai-path-not-governed');
  });

  it('**恒适用的工具出参缺口让任何包都到不了 complete —— 这是有意的**', () => {
    // F-45: the chain proves the call and its arguments, never what came back. The gap is
    // unconditional, so `complete` is unreachable through the registry by design.
    // F-45：链只证明调用与入参，从不证明出参。这条缺口无条件成立，故经登记表判出的结论按设计
    // 永远到不了 `complete`。
    expect(deriveVerdict(CLEAN)).toBe('partial');
  });

  it('结论：只有 partial 类缺口 ⇒ partial', () => {
    expect(deriveVerdict(facts({ packageHasChatRow: true }))).toBe('partial');
  });

  it('结论：partial 与 unknown 并存时取 unknown（更强的那个说了算）', () => {
    expect(deriveVerdict(facts({ packageHasChatRow: true, hostOwnAiPath: true }))).toBe('unknown');
  });

  it('R-22：尾部被删与「动作从未写入」分成两条 —— 后者有自己的 id，前者的含义不变', () => {
    const neverRecorded = COVERAGE_GAPS.find((g) => g.id === 'action-never-recorded');
    expect(neverRecorded).toMatchObject({
      severity: 'high',
      affects: 'this_package',
      verdictImpact: 'unknown',
      appliesWhen: [{ fact: 'packageHasIndependentActionCensus', equals: false }],
    });
    // The tail gap keeps its original meaning: a row that *was* written and then removed. Reading it
    // as «an action was never written» would put two different limitations under one id.
    // 尾部那条保持原义：**写进去了、随后被删掉**。把它读成「动作从未写入」，就是让一个 id 同时承担
    // 两条不同的限制。
    expect(COVERAGE_GAPS.find((g) => g.id === 'chain-tail-deletion')!.statement).toMatch(
      /removed from the tail/,
    );
    expect(neverRecorded!.statement).toMatch(/never reached a governed write point/);
    expect(neverRecorded!.statement).toMatch(/not evidence that nothing occurred/);
  });

  it('R-22：没有独立动作清单 ⇒ 缺口适用、结论 unknown；有清单 ⇒ 这条不出现', () => {
    // No ingested source enumerates actions independently of the governance writes, so the package
    // cannot even name what it is missing.
    // 没有任何已摄取的源能独立于治理写入地枚举动作，故这份包连漏了什么都说不出。
    const without = facts({ packageHasIndependentActionCensus: false });
    expect(applicableGaps(without).map((g) => g.id)).toContain('action-never-recorded');
    expect(deriveVerdict(without)).toBe('unknown');

    // A census closes it — and it is not the anchor: an anchor closes only the tail.
    // 有清单才关得掉它 —— 而且它不是外部锚：锚只关链尾。
    const withCensus = facts({ packageHasIndependentActionCensus: true });
    expect(applicableGaps(withCensus).map((g) => g.id)).not.toContain('action-never-recorded');
    expect(deriveVerdict(withCensus)).toBe('partial');
  });

  it('**今天没有外部锚的包一律判 unknown —— 这是有意的**', () => {
    // A tail deletion is undetectable: the chain cannot close this gap, only an external anchor can.
    // 尾部删除检不出：链本身关不掉这个缺口，只有外部锚能。见 hs11-audit-chain.spec。
    expect(deriveVerdict(facts({ packageHasExternalAnchor: false }))).toBe('unknown');
    // With the anchor present the unknown gap is gone, but the standing tool-output gap still keeps
    // the verdict off `complete`.
    // 带上外部锚后 unknown 类缺口消失，但恒适用的工具出参缺口仍让它到不了 `complete`。
    expect(deriveVerdict(CLEAN)).toBe('partial');
  });

  it('AW-17：有目标问不到 ⇒ 声明 target-status-unavailable，且结论是 partial（不是 unknown）', () => {
    const ids = applicableGaps(facts({ externalWriteTargetWithoutStatusQuery: true })).map((g) => g.id);
    expect(ids).toContain('target-status-unavailable');
    // `partial` 而不是 `unknown`：缺的是什么说得清 —— 目标自己的回答。
    // 把它判成 `unknown` 等于说「连缺什么都叫不出」，那比事实更糟。
    expect(deriveVerdict(facts({ externalWriteTargetWithoutStatusQuery: true }))).toBe('partial');
  });

  it('AW-17 反向：所有目标都能问 ⇒ 这条缺口不出现（不当成常设噪音）', () => {
    const ids = applicableGaps(facts({ externalWriteTargetWithoutStatusQuery: false })).map((g) => g.id);
    expect(ids).not.toContain('target-status-unavailable');
  });

  it('AW-12：没人被指派 + 有未复核行 ⇒ 两条缺口都在，结论 unknown（不得显示为绿色）', () => {
    const ids = applicableGaps(facts({ recordReviewConfigured: false, packageHasUnreviewedRows: true })).map(
      (g) => g.id,
    );
    expect(ids).toContain('record-review-unassigned');
    expect(ids).toContain('record-review-unreviewed-window');
    expect(deriveVerdict(facts({ recordReviewConfigured: false, packageHasUnreviewedRows: true }))).toBe(
      'unknown',
    );
  });

  it('AW-12：有未复核行、但复核人已配置 ⇒ 只报「这一期未复核」，不报「没人负责」', () => {
    const ids = applicableGaps(facts({ recordReviewConfigured: true, packageHasUnreviewedRows: true })).map(
      (g) => g.id,
    );
    expect(ids).toContain('record-review-unreviewed-window');
    expect(ids).not.toContain('record-review-unassigned');
  });

  it('AW-12 反向：配置齐全且没有未复核行 ⇒ 两条都不出现（不当成常设噪音）', () => {
    const ids = applicableGaps(facts({ recordReviewConfigured: true, packageHasUnreviewedRows: false })).map(
      (g) => g.id,
    );
    expect(ids).not.toContain('record-review-unassigned');
    expect(ids).not.toContain('record-review-unreviewed-window');
  });

  it('AW-12 空窗口：没配置复核人、但也没有行 ⇒ 不挂告诫（没有可复核的东西）', () => {
    const ids = applicableGaps(facts({ recordReviewConfigured: false, packageHasUnreviewedRows: false })).map(
      (g) => g.id,
    );
    expect(ids).not.toContain('record-review-unassigned');
  });

  it('F-70：声明豁免的行报自己的 partial 缺口，**不与** unknown 的未复核缺口混同', () => {
    const exempt = facts({ packageHasNotApplicableRows: true });
    const ids = applicableGaps(exempt).map((g) => g.id);
    expect(ids).toContain('record-review-not-applicable');
    expect(ids).not.toContain('record-review-unreviewed-window');
    // `partial`：缺什么说得清（这些行按决定不在义务内）；把它报成 `unknown` 等于说「没人知道」。
    // `partial`: what is missing is nameable; calling it `unknown` would say nobody can tell.
    expect(deriveVerdict(exempt)).toBe('partial');
  });

  it('F-70：豁免与真正的漏读并存时，两条缺口各报各的，后者把结论拉到 unknown', () => {
    const mixed = facts({ packageHasNotApplicableRows: true, packageHasUnreviewedRows: true });
    const ids = applicableGaps(mixed).map((g) => g.id);
    expect(ids).toContain('record-review-not-applicable');
    expect(ids).toContain('record-review-unreviewed-window');
    expect(deriveVerdict(mixed)).toBe('unknown');
  });

  it('F-70 反向：没有豁免行 ⇒ 这条缺口不出现（不当成常设噪音）', () => {
    const ids = applicableGaps(facts({ packageHasNotApplicableRows: false })).map((g) => g.id);
    expect(ids).not.toContain('record-review-not-applicable');
  });

  it('F-45：工具出参不在审计行 —— 链外脱敏留存有其默认口径与过期墓碑，且不得读作「出参已留存」', () => {
    const gap = COVERAGE_GAPS.find((g) => g.id === 'tool-output-not-in-audit-row');
    expect(gap).toBeDefined();
    expect(gap).toMatchObject({
      severity: 'medium',
      affects: 'this_package',
      verdictImpact: 'partial',
      appliesWhen: [],
    });
    // Unconditional: every package's audit row is silent about what the tool returned, whatever the
    // retention settings say.
    // 无条件成立：无论留存怎么配置，每一份包的审计行都对工具返回了什么保持沉默。
    expect(applicableGaps(CLEAN).map((g) => g.id)).toContain('tool-output-not-in-audit-row');

    const statement = gap!.statement;
    expect(statement).toMatch(/not part of the hash-chained audit record/i);
    expect(statement).toMatch(/off-chain/i);
    expect(statement).toMatch(/truncated/i);
    expect(statement).toMatch(/30 days/i);
    expect(statement).toMatch(/256 KB/);
    expect(statement).toMatch(/tombstone/i);
    // The one thing it must never say: that the output itself was retained on the chain.
    // 唯一不许说的是：出参本身被留存进了链上。
    expect(statement).toMatch(/cannot be read as having retained/i);
    expect(statement).not.toMatch(/outputs? (is|are) retained/i);
  });
});
