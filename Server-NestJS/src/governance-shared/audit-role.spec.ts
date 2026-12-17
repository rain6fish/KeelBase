// SPDX-License-Identifier: Apache-2.0

/**
 * R-16 (F-158): the executor kind is written once, from facts the writer has — not inferred by
 * readers from the channel. These cases are the table in `docs/audit-row-roles.md`, executor column.
 *
 * R-16（F-158）：执行方种类由写入方从它真有的两个事实算一次，**不由读面从频道推断**。这些用例就是
 * `docs/audit-row-roles.md` 的「执行方」那一列。
 */
import { AUDIT_SOURCE } from './actor-context';
import { EXECUTOR_KIND, executorKindFor } from './audit-role';

describe('executorKindFor (R-16)', () => {
  it('the sweep is the scheduler, even though the row keeps the operator’s id', () => {
    expect(executorKindFor({ source: AUDIT_SOURCE.AUTOMATION, agentId: null })).toBe(
      EXECUTOR_KIND.SCHEDULER,
    );
  });

  it('a governance callback is a service — the submitter has no person', () => {
    expect(executorKindFor({ source: AUDIT_SOURCE.GOVERNANCE_CALLBACK })).toBe(
      EXECUTOR_KIND.SERVICE,
    );
  });

  it('an agent id makes it an agent, whatever the entry channel', () => {
    expect(executorKindFor({ source: AUDIT_SOURCE.WEB, agentId: 'parent-agent' })).toBe(
      EXECUTOR_KIND.AGENT,
    );
    expect(executorKindFor({ source: AUDIT_SOURCE.HEADLESS, agentId: 'ci-key' })).toBe(
      EXECUTOR_KIND.AGENT,
    );
    expect(executorKindFor({ agentId: 'parent-agent' })).toBe(EXECUTOR_KIND.AGENT);
  });

  it('no agent, a request channel or no channel at all → a person', () => {
    expect(executorKindFor({ source: AUDIT_SOURCE.WEB })).toBe(EXECUTOR_KIND.PERSON);
    expect(executorKindFor({ source: AUDIT_SOURCE.ADMIN })).toBe(EXECUTOR_KIND.PERSON);
    expect(executorKindFor({ source: AUDIT_SOURCE.MCP })).toBe(EXECUTOR_KIND.PERSON);
    expect(executorKindFor({})).toBe(EXECUTOR_KIND.PERSON);
  });

  it('an unknown channel is not read as automation — the default stays a person', () => {
    // The channel is a closed set at the writer (`AUDIT_SOURCE`); a stray value must not be promoted
    // to "scheduler" by this function either.
    // 频道在写入侧是闭集；万一混进别的值，这里也不得把它升格成「调度器」。
    expect(executorKindFor({ source: 'automantion' })).toBe(EXECUTOR_KIND.PERSON);
  });
});
