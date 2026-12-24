// SPDX-License-Identifier: Apache-2.0

/**
 * The limitations a package must declare about itself, and the rule that turns them into a verdict.
 *
 * Every evidence package answers "what happened"; none of them answered "what is this package *not*
 * able to show". The governance chain's second breakpoint says that out loud — the claim that the
 * recorded rows are a faithful and complete projection of the business actions is an **assumption**,
 * and while it stays unwritten the reader cannot see it. An auditor handed a package that is silent
 * about its own coverage will read that silence as completeness, which is the one failure this line
 * exists to prevent.
 *
 * So the gaps live here once. Each entry is a fact about the system, not a sentence about one
 * deployment: `appliesWhen` is a predicate over a **closed** set of facts, so a package declares the
 * gaps that actually apply to it rather than carrying a hand-copied caveat list that drifts from
 * reality. `verdictImpact` is what makes the verdict **derived** instead of asserted — see
 * `deriveVerdict`. `statement` is the only field that travels on the wire; `origin` stays here.
 *
 * Single home, two runtimes: this file is the one place gap ids are minted, and the Java runtime
 * mirrors the list (the same shape as the protocol vectors, which also live in one repo and are
 * compared across repos). A gap id means the same thing whichever runtime emitted the package.
 *
 * 每个证据包都回答「发生了什么」；没有一个回答「这份包**看不了**什么」。治理链的**断点二**把这件事
 * 说白了：「账上的行集合是业务动作成员的忠实且完整投影」**只是一个假设** —— 只要它不被写下来，读者就
 * 看不见它。一份对自己的覆盖面保持沉默的包，会被读成「完整」，而那正是这条线要防的那件事。
 *
 * 所以缺口只此一份。每条是**关于系统的事实**，不是一句关于某次部署的话：`appliesWhen` 是**闭集**
 * 事实上的谓词 ⇒ 一份包声明的是**真的适用于它**的那些缺口，而不是一份会与事实漂开的手抄告诫清单。
 * `verdictImpact` 让「结论」变成**算出来的**而不是写上去的 —— 见 `deriveVerdict`。`statement` 是唯一
 * 出门的字段；`origin` 留在这里。
 *
 * 单源、两个运行时：缺口 id 只在这一处铸造，Java 运行时**镜像**这份清单（与协议向量同一形状 ——
 * 向量也住在一个仓、跨仓比对）。一个缺口 id 无论由哪个运行时发出，含义相同。
 */

/**
 * The facts a gap predicate may read — closed on purpose. A predicate that can read anything is a
 * predicate nobody can evaluate, and an entry whose condition cannot be evaluated would have to be
 * included always, which is the silent-completeness failure over again.
 *
 * 缺口谓词可读的事实集合 —— **有意闭集**。什么都能读的谓词等于没人能求值的谓词，而条件求不了值的
 * 条目只能永远算「适用」，那就又回到了「沉默即完整」那个失效模式。
 */
export interface CoverageFacts {
  /** Producing runtime. / 产出这份包的运行时。 */
  runtime: 'ts' | 'java';
  /** Standalone, or embedded in a host. / 独立部署，还是嵌在某个宿主里。 */
  host: 'none' | 'yudao' | 'ruoyi';
  /** The host, not the runtime, writes the business row. / 业务那一行由**宿主**（不是运行时）写。 */
  hostOwnsBusinessWrite: boolean;
  /** The host runs an AI path of its own. / 宿主自己有一条 AI 路径。 */
  hostOwnAiPath: boolean;
  /** `governance-policy.audit.granularity`. / 治理策略的审计粒度。 */
  auditGranularity: 'all' | 'write' | 'off';
  /** One cache serves more than one deployment. / 一个缓存服务于不止一个部署。 */
  sharedCacheAcrossDeployments: boolean;
  /** Action surfaces exist that are not discrete named tools. / 存在不是离散具名工具的动作面。 */
  nonDiscreteActionSurfacesExposed: boolean;
  /** Produced by an external anchor covering the tail. / 由覆盖尾部的**外部锚**产出。 */
  packageHasExternalAnchor: boolean;
  /** Package holds an effect whose before/after was not captured. / 包里有 before/after 未捕获的副作用。 */
  packageHasEffectWithoutSnapshot: boolean;
  /** Package holds an effect with an open revoke dispute. / 包里有撤销争议未结的副作用。 */
  packageHasOpenDispute: boolean;
  /** Package holds an effect stuck in `compensating`. / 包里有卡在 `compensating` 的副作用。 */
  packageHasStalledRevoke: boolean;
  /** Package holds at least one chat row. / 包里至少有一条 chat 行。 */
  packageHasChatRow: boolean;
  /**
   * The package carries a census of the actions that occurred in its window **independent** of the
   * governance engine having written a row for them (for example a host-side write log), so an action
   * that was never recorded can be noticed rather than merely absent. An external anchor does **not**
   * count: it fixes the tail of the chain, not the set of actions that happened. False in both
   * assemblies today — nothing ingests such a source.
   *
   * 本包带有一份「本窗口发生过哪些动作」的清单，且它**不依赖**治理引擎是否为该动作写过行（例如宿主侧
   * 的写日志），于是「从未被记下来的动作」能被**发现**，而不只是缺席。外部锚**不算**：它固定的是链尾，
   * 不是「发生过哪些动作」这个集合。今天两个装配点都取 `false` —— 没有摄取这样的源。
   */
  packageHasIndependentActionCensus: boolean;
  /**
   * The deployment writes to at least one external target that offers **no status query**, so a
   * timed-out write's outcome cannot be resolved after the fact (AW-17).
   *
   * 该部署至少写向一个**不提供状态查询**的外部目标 —— 超时的写事后收敛不了（AW-17）。
   */
  externalWriteTargetWithoutStatusQuery: boolean;
  /**
   * A reviewer **and** a cadence are configured (`AUDIT_REVIEW_OWNER` + `AUDIT_REVIEW_CADENCE_DAYS`),
   * so the system assigns the reading instead of leaving it to convention (AW-12).
   *
   * 复核人**与**频度都已配置（`AUDIT_REVIEW_OWNER` + `AUDIT_REVIEW_CADENCE_DAYS`），即系统**指派**了这次
   * 阅读，而不是把它留给口头约定（AW-12）。
   */
  recordReviewConfigured: boolean;
  /**
   * The package's window holds rows no review receipt on the chain covers — reading them cannot be
   * established, so the window is not evidence that they were reviewed (AW-12).
   *
   * 本包的窗口里有行没有被链上的复核回执覆盖 —— 无法确证有人读过，故这一期不是「已复核」的证据（AW-12）。
   */
  packageHasUnreviewedRows: boolean;
  /**
   * The package's window holds rows of a record class the deployment declared **not applicable** to
   * review, with an accountable owner and a stated reason (AW-12 / F-70). These rows are neither
   * reviewed nor unreviewed: an exemption is a configuration decision, and it is not evidence that
   * anyone read them.
   *
   * 本包的窗口里有行属于部署声明为**无需复核**的记录类，且带责任人与写明理由（AW-12 / F-70）。这些行既不是
   * 已复核、也不是未复核：豁免是一个配置决定，**不是**有人读过它们的证据。
   */
  packageHasNotApplicableRows: boolean;
}

export type CoverageFact = keyof CoverageFacts;

/** One conjunct of a predicate: `facts[fact] === equals`. / 谓词的一个合取项。 */
export type CoverageCondition = {
  [K in CoverageFact]: { fact: K; equals: CoverageFacts[K] };
}[CoverageFact];

export interface CoverageGap {
  /**
   * Stable, kebab-case, **never reused** — reusing one would change what an already-issued package
   * means. The console renders Chinese from this id; the wire carries `statement` as the fallback.
   *
   * 稳定、kebab-case、**永不复用** —— 复用会改变一份已发出的包的含义。控制台按这个 id 出中文；
   * wire 上带 `statement` 作兜底。
   */
  readonly id: string;
  readonly severity: 'high' | 'medium' | 'low';
  /**
   * Whether the gap limits *this* package's conclusion, or is a standing caveat about the
   * deployment. / 这个缺口限制的是**这份包**的结论，还是关于整个部署的常设告诫。
   */
  readonly affects: 'this_package' | 'whole_deployment';
  /**
   * What the gap does to the verdict when it applies. `unknown` is for gaps where we cannot even say
   * *what* is missing — not a stronger `partial`. / 适用时它对结论的影响。`unknown` 是「连漏了什么
   * 都说不出」，**不是**更强的 `partial`。
   */
  readonly verdictImpact: 'unknown' | 'partial';
  /** AND-ed; empty means "always applies". / 合取；空数组表示恒适用。 */
  readonly appliesWhen: readonly CoverageCondition[];
  /**
   * English, 1–2 sentences. **This is the wire field** — a third party without our i18n can read it.
   * / 英文 1–2 句。**这是上 wire 的字段** —— 没有我方 i18n 的第三方读得到。
   */
  readonly statement: string;
  /** Internal traceability; **not on the wire**. / 内部追溯用；**不上 wire**。 */
  readonly origin: string;
}

/**
 * Order carries no meaning — append new entries at the end, and let the console sort for display.
 * The spec pins the ids and the predicate behaviour, not the sequence.
 *
 * 顺序不承载语义 —— 新条目追加在末尾，展示顺序交给控制台去排。spec 钉的是 id 与谓词行为，不是先后。
 */
export const COVERAGE_GAPS: readonly CoverageGap[] = [
  {
    id: 'chain-tail-deletion',
    severity: 'high',
    affects: 'this_package',
    verdictImpact: 'unknown',
    // An external anchor is what closes this — the chain alone cannot, by construction.
    // 关掉它的是**外部锚**；链本身按构造做不到。
    appliesWhen: [{ fact: 'packageHasExternalAnchor', equals: false }],
    statement:
      'A valid hash chain proves the recorded rows are internally consistent; it does not prove that no row was removed from the tail.',
    origin: 'ACT-8 / hs11-audit-chain.spec §边界',
  },
  {
    id: 'audit-granularity-off',
    severity: 'high',
    affects: 'whole_deployment',
    verdictImpact: 'unknown',
    appliesWhen: [{ fact: 'auditGranularity', equals: 'off' }],
    statement:
      'Audit granularity is off, so no AI audit rows are written at all; an absence of AI actions here is not evidence that none occurred.',
    origin: 'HS-9 governance-policy.audit.granularity',
  },
  {
    id: 'audit-granularity-write-drops-conversation-rows',
    severity: 'medium',
    affects: 'whole_deployment',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'auditGranularity', equals: 'write' }],
    statement:
      'Audit granularity is write, so conversation-level rows are not written; only tool-scoped actions appear here.',
    origin: 'HS-9 governance-policy.audit.granularity',
  },
  {
    id: 'effect-change-not-captured',
    severity: 'medium',
    affects: 'this_package',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'packageHasEffectWithoutSnapshot', equals: true }],
    statement:
      'An effect here has no before/after snapshot, so what it changed can neither be shown nor compared; its identity is not fully establishable.',
    origin: 'REV-6',
  },
  {
    id: 'chat-content-by-reference',
    severity: 'low',
    affects: 'this_package',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'packageHasChatRow', equals: true }],
    statement:
      'Chat rows reference the conversation rather than embedding its text; the message content requires a separate, explicitly authorized request.',
    origin: 'AU-4 (by design)',
  },
  {
    id: 'revoke-dispute-never-auto-cleared',
    severity: 'medium',
    affects: 'this_package',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'packageHasOpenDispute', equals: true }],
    statement:
      'An open revoke dispute is cleared only when an administrator acknowledges it; it is never cleared automatically, and re-opens if the set of missing declarations changes.',
    origin: 'ARC-6',
  },
  {
    id: 'revoke-can-stall-indefinitely',
    severity: 'medium',
    affects: 'this_package',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'packageHasStalledRevoke', equals: true }],
    statement:
      'A revoke can remain in compensating indefinitely; staleness is surfaced as a read-only flag and never changes the stored status by itself.',
    origin: 'REV-11',
  },
  {
    id: 'chain-verification-cached-without-deployment-identity',
    severity: 'medium',
    affects: 'whole_deployment',
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'sharedCacheAcrossDeployments', equals: true }],
    statement:
      'Chain verification is cached for 60 seconds under a key that does not identify the deployment, so a shared cache can return another deployment verdict.',
    origin: 'AW-5',
  },
  {
    id: 'risk-level-not-expressible-for-non-discrete-actions',
    severity: 'high',
    affects: 'whole_deployment',
    verdictImpact: 'unknown',
    appliesWhen: [{ fact: 'nonDiscreteActionSurfacesExposed', equals: true }],
    statement:
      'Risk is assigned per declared tool; an action surface that is not a discrete named tool cannot carry a risk level and would not appear here.',
    origin: '治理链断点一（RISK-A）',
  },
  {
    id: 'host-write-not-in-same-transaction',
    severity: 'medium',
    affects: 'this_package',
    verdictImpact: 'partial',
    appliesWhen: [
      { fact: 'runtime', equals: 'java' },
      { fact: 'hostOwnsBusinessWrite', equals: true },
    ],
    statement:
      'Where the runtime is embedded in a host that owns the business write, that write and its audit row are not written in one transaction; a crash between them leaves an executed write unaudited.',
    origin: 'D28④（KeelBase4J）',
  },
  {
    id: 'host-ai-path-not-governed',
    severity: 'high',
    affects: 'this_package',
    verdictImpact: 'unknown',
    appliesWhen: [{ fact: 'hostOwnAiPath', equals: true }],
    statement:
      'The host runs an AI path of its own that does not pass through the governance engine, so its tool calls are outside this package.',
    origin: 'D42 / D44（KeelBase4YuDao）',
  },
  {
    id: 'target-status-unavailable',
    severity: 'high',
    affects: 'whole_deployment',
    // `partial`, not `unknown`: we can say exactly what is missing — the target's own answer. The gap
    // is that we cannot get it, not that we cannot name what we lack.
    // `partial` 而不是 `unknown`：我们说得清缺的是什么 —— 目标自己的回答。缺的是「拿不到」，
    // 不是「连缺什么都叫不出」。
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'externalWriteTargetWithoutStatusQuery', equals: true }],
    statement:
      'An external write target offers no read-only status query, so a timed-out write cannot be resolved after the fact; the ledger keeps it as unknown rather than guessing, and the absence of a recorded effect for such a write is not evidence that it did not happen.',
    origin: 'AW-17',
  },
  {
    id: 'record-review-unassigned',
    severity: 'high',
    affects: 'whole_deployment',
    verdictImpact: 'unknown',
    // Both conjuncts are needed: an empty window has nothing to review, so the standing caveat
    // would be noise there. It fires only when there are rows someone should have read.
    // 两个合取项都必要：空窗口没有可复核的东西，常设告诫在那儿只是噪音。只有存在「本该有人读」的行时才出。
    appliesWhen: [
      { fact: 'recordReviewConfigured', equals: false },
      { fact: 'packageHasUnreviewedRows', equals: true },
    ],
    statement:
      'No reviewer or review cadence is configured, so nothing in this system assigns anyone to read these records; the presence of rows is not evidence that anyone read them.',
    origin: 'AW-12 / F-44 / F-47',
  },
  {
    id: 'record-review-unreviewed-window',
    severity: 'high',
    affects: 'this_package',
    verdictImpact: 'unknown',
    appliesWhen: [{ fact: 'packageHasUnreviewedRows', equals: true }],
    statement:
      'Rows in this window have no review receipt on the audit chain, so whether anyone read them cannot be established; an unreviewed record is not a reviewed one.',
    origin: 'AW-12 / F-47',
  },
  {
    id: 'record-review-not-applicable',
    severity: 'medium',
    affects: 'this_package',
    // `partial`, not `unknown`: what is missing is nameable — these rows are outside the review
    // obligation by a recorded decision with a stated reason. It is not evidence of a reading, and
    // it must not be collapsed into «unreviewed» (which says nobody knows) or into green.
    // `partial` 而不是 `unknown`：缺什么说得清 —— 这些行因一项**记录在案、写明理由**的决定而不在复核义务
    // 之内。它不是读过的证据，也不能被并进「未复核」（那说的是没人知道）或绿色。
    verdictImpact: 'partial',
    appliesWhen: [{ fact: 'packageHasNotApplicableRows', equals: true }],
    statement:
      'Rows in this window belong to a record class the deployment declared not applicable to review, with an accountable owner and a stated reason; the exemption is a configuration decision, not evidence that anyone read those rows.',
    origin: 'AW-12 / F-70',
  },
  {
    id: 'tool-output-not-in-audit-row',
    severity: 'medium',
    affects: 'this_package',
    verdictImpact: 'partial',
    // Always applies: no deployment records a tool's output in the hash-chained audit row. The
    // off-chain retention may be configured, widened or switched off, but that never moves the
    // body onto the chain.
    // 恒适用：没有任何部署把工具出参写进哈希链审计行。链外留存可以开关、可以放宽范围，但都不会
    // 把正文搬上链。
    appliesWhen: [],
    statement:
      'Tool outputs are not part of the hash-chained audit record: a row records the tool and its arguments, not what the tool returned; where retention is enabled, the body is kept off-chain by audit row id after masking and sanitization, and by default only calls whose result was truncated for the model are retained. Bodies expire after 30 days with a 256 KB per-body cap, after which only a tombstone of hashes, sizes and state remains, so this package cannot be read as having retained what the tool returned.',
    origin: 'F-45 / C1（2026-12-12 裁 B，台账 L1249-1250）',
  },
  {
    id: 'action-never-recorded',
    severity: 'high',
    affects: 'this_package',
    // `unknown`, not `partial`: what is missing cannot be named, because an action that was never
    // written leaves nothing to name. This is the other half of `chain-tail-deletion`, which is about
    // a row that *was* written and then removed; this one is about the row that was never written at
    // all. The governed path narrows it — the write guard claims a placeholder before executing
    // (`tool-execution.service.ts` → `claimWrite`), so a crash mid-call leaves a visible row with an
    // unknown outcome — but anything outside the governed path leaves no trace whatsoever.
    // `unknown` 而不是 `partial`：漏了什么**叫不出**，因为从未被写入的动作什么也没留下。这是
    // `chain-tail-deletion` 的**另一半** —— 那条说的是**写过之后被删掉**的行，这条说的是**从来没写过**
    // 的行。受治路径把它收窄了一半 —— 写闸在执行前先落占位（`tool-execution.service.ts` 调 `claimWrite`），
    // 崩在中间会留下一条结局未知的可见行 —— 但治理路径之外的动作不留任何痕迹。
    verdictImpact: 'unknown',
    appliesWhen: [{ fact: 'packageHasIndependentActionCensus', equals: false }],
    statement:
      'A row exists here only because the governance engine wrote it while processing an action; an action that occurred but never reached a governed write point leaves nothing behind. This package carries no independent census of what happened, so what is missing from it cannot even be named, and an absence here is not evidence that nothing occurred.',
    origin: 'R-22（2026-12 dev.to 读者反馈，评论 413lf / 文章 4ekk）',
  },
];

function conditionHolds(condition: CoverageCondition, facts: CoverageFacts): boolean {
  const actual: unknown = (facts as Record<CoverageFact, unknown>)[condition.fact];
  return actual === condition.equals;
}

/** The gaps whose predicate holds for `facts`. / 谓词在 `facts` 下成立的缺口。 */
export function applicableGaps(facts: CoverageFacts): CoverageGap[] {
  return COVERAGE_GAPS.filter((gap) => gap.appliesWhen.every((c) => conditionHolds(c, facts)));
}

/**
 * The verdict is **computed**, never written by hand: no applicable gap means `complete`; a gap that
 * says "we cannot even tell what is missing" makes the whole thing `unknown`; anything else is
 * `partial`. Reporting `unknown` as `partial` would claim we know what we are missing — which is the
 * one thing that gap says we do not.
 *
 * 结论是**算出来的**，从不手写：没有适用的缺口 ⇒ `complete`；只要有一条缺口说「连漏了什么都说不出」
 * ⇒ 整份 `unknown`；其余 ⇒ `partial`。把 `unknown` 报成 `partial` 等于声称我们知道漏了什么 ——
 * 而那恰恰是那条缺口说我们**不知道**的事。
 */
export function deriveVerdict(facts: CoverageFacts): 'complete' | 'partial' | 'unknown' {
  const gaps = applicableGaps(facts);
  if (gaps.length === 0) return 'complete';
  return gaps.some((gap) => gap.verdictImpact === 'unknown') ? 'unknown' : 'partial';
}
