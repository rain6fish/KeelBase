// SPDX-License-Identifier: Apache-2.0

/**
 * F-156: an expired confirmation has one ending, and three surfaces read it.
 *
 * <p>The sweep writes `tool_confirmation` + `outcome: 'timeout'` + `isError: true`. The six-answer
 * export, the single-event explanation and the error tallies all get that row, and before this
 * spec each was pinned against its own fixture — nothing failed if one of them drifted. This walks
 * the same two rows (an expiry and a real failure) through all three surfaces and asserts they
 * still say the same thing: «Not executed» / not an error versus «Failed» / an error.
 *
 * F-156：一条到期确认只有一个结局，而三个面都在读它。
 *
 * <p>整点清扫写的是 `tool_confirmation` + `outcome: 'timeout'` + `isError: true`。六问导出、
 * 单事件解释与错误计数都会拿到这一行，而此前每一面只对着自己的夹具断言 —— 任何一面漂开都不会转红。
 * 这里把同样的两行（一条到期、一条真失败）依次喂给三个面，断言它们仍然说同一件事：
 * 「未执行」/ 不计错误，对「失败」/ 计错误。
 */
import { explainState } from './audit-explanation-state';
import { productConfirmationResultLabel, productResultCell } from './audit-export-vocabulary';
import { countsAsError } from './audit-outcome';
import { byDayAggregation } from './by-day';
import { aggregateConversation } from './audit-interpreter.service';
import type { AiAuditLog } from '../entities/ai-audit-log.entity';
import type { AuditInterpretationRow } from './audit-interpreter.service';

/** The two rows the sweep and the tool path actually write. */
const expired = {
  id: 1,
  userId: '7',
  username: 'alice',
  action: 'tool_confirmation',
  outcome: 'timeout',
  isError: true,
  tool: 'create_event',
  detail: 'create_event → timeout (offline window closed with no decision)',
  createdAt: new Date('2026-12-16T00:00:00Z'),
};

const failed = {
  id: 2,
  userId: '7',
  username: 'alice',
  action: 'tool_call',
  outcome: 'failed',
  isError: true,
  tool: 'create_event',
  detail: 'create_event({"title":"x"}) → failed',
  createdAt: new Date('2026-12-16T00:01:00Z'),
};

/** Exactly what `AuditAnswersService._answer` composes for these two actions. */
function exportCell(row: { action: string; outcome: string; isError: boolean }): string {
  const decisionWord =
    row.action === 'tool_confirmation' ? productConfirmationResultLabel(row.outcome) : null;
  return decisionWord ?? productResultCell(explainState({ outcome: row.outcome, isError: row.isError }));
}

describe('F-156 — one expiry, three surfaces', () => {
  it('the export cell and the single-event state read the same ending', () => {
    // A decision row has no decision word for `timeout`; both surfaces then fall to `explainState`.
    // 决定行对 `timeout` 没有决定词；两个面都落到 `explainState`。
    expect(productConfirmationResultLabel('timeout')).toBeNull();
    expect(explainState({ outcome: expired.outcome, isError: expired.isError })).toBe('not_executed');
    expect(exportCell(expired)).toBe('Not executed');
    // A row that really ran and broke keeps its own word — the expiry is not flattened with it.
    // 真正跑过、坏了的行保留自己的词 —— 到期行不被压平进它。
    expect(explainState({ outcome: failed.outcome, isError: failed.isError })).toBe('failed');
    expect(exportCell(failed)).toBe('Failed');
  });

  it('the tallies count the expiry as no error and the failure as one', () => {
    expect(countsAsError(expired)).toBe(false);
    expect(countsAsError(failed)).toBe(true);
    expect(byDayAggregation([expired, failed] as unknown as AiAuditLog[])).toEqual([
      { date: '2026-12-16', executed: 0, approved: 0, rejected: 0, blocked: 0, refused: 0, errors: 1 },
    ]);
    const stats = aggregateConversation([expired, failed] as unknown as AuditInterpretationRow[]);
    expect(stats.errors).toBe(1);
    expect(stats.confirmations).toEqual({ approved: 0, declined: 0 });
  });
});
