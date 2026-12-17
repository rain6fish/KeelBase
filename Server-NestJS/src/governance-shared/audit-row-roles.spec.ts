// SPDX-License-Identifier: Apache-2.0

/**
 * R-16 baseline (F-158): **the four roles of an audit row, as the export renders them today.**
 *
 * <p>One table, one case per entrance: what the row carries (source, `userId`, username, agentId,
 * action) and what the initiated-by cell says. This is a **characterisation** test, not a spec of
 * intent — it pins today's behaviour so the R-16 schema split has a baseline to diff against. When a
 * role moves, this table is expected to change **on purpose**; a silent change here means a role
 * moved without anyone deciding it.
 *
 * <p>`docs/audit-row-roles.md` carries the same table with the writing-site citations. The
 * assumption the table rests on — *owner == requester on every path* — is stated there; nothing in
 * the code enforces it, which is exactly why the table is pinned rather than assumed.
 *
 * R-16 基线（F-158）：**一行审计记录的四个角色，按今天导出的渲染方式。**
 *
 * <p>一张表、每个入口一例：行上带什么（`source`、`userId`、用户名、`agentId`、动作），发起人格说什么。
 * 这是**表征**测试，不是意图规格 —— 它钉住今天的行为，好让 R-16 拆字段时有一份可比对的基线。角色挪位时，
 * 这张表应当被**有意**改动；它悄悄变了，就是某个角色没经决定就挪了。
 *
 * <p>`docs/audit-row-roles.md` 是同一张表加写入点引用。表依赖的假设 —— *每条路径上归属 == 触发者* ——
 * 写在那里；代码**不强制**它，这正是要把它钉住而不是默认为真的理由。
 */
import { AUDIT_SOURCE, AUDIT_SOURCES } from './actor-context';
import { productInitiatorLabel } from './services/audit-export-vocabulary';

interface RoleCase {
  /** Which entrance wrote the row / 这行是哪个入口写的 */
  entrance: string;
  /** Row fields, as the writing site produces them / 写入点产出的行字段 */
  row: {
    username?: string;
    userId?: string;
    action: string;
    agentId?: string;
    source?: string;
  };
  /** The initiated-by cell this export must produce / 导出必须产出的发起人格 */
  initiator: string;
}

const CASES: RoleCase[] = [
  {
    // ai.controller / ai.service: the user confirms their own write / 用户在对话里确认自己的写
    entrance: 'in-chat R3 confirmation',
    row: { username: 'alice', userId: '1', action: 'tool_confirmation', source: AUDIT_SOURCE.WEB },
    initiator: 'alice (through the AI assistant)',
  },
  {
    // sub-agent-orchestrator: a delegated agent ran it / 子代理执行的
    entrance: 'delegated sub-agent',
    row: {
      username: 'alice',
      userId: '1',
      action: 'tool_call',
      agentId: 'parent-agent',
      source: AUDIT_SOURCE.WEB,
    },
    initiator: 'alice (through the AI assistant, delegated)',
  },
  {
    // r4-approval.service: the decision row is the approver's / R4 裁决行属于批准人
    entrance: 'R4 decision row',
    row: {
      username: 'approver-zhao',
      userId: '9',
      action: 'tool_confirmation',
      source: AUDIT_SOURCE.ADMIN,
    },
    initiator: 'approver-zhao (through the AI assistant)',
  },
  {
    // r4-approval.service executeApprovedTool: the execution row is the operator's; the approver is
    // only named in the note, and no executor is recorded / 执行行属于操作人，批准人只在注记里
    entrance: 'R4 execution row via governance callback',
    row: {
      username: 'operator-li',
      userId: '1',
      action: 'tool_call',
      source: AUDIT_SOURCE.GOVERNANCE_CALLBACK,
    },
    initiator: 'operator-li (through the AI assistant)',
  },
  {
    // maintenance-tasks sweep: the operator's id is kept for scope, the channel says automation /
    // 清扫：为范围保留操作人 id，频道说自动化
    entrance: 'sweep expiry row',
    row: {
      username: 'alice',
      userId: '7',
      action: 'tool_confirmation',
      source: AUDIT_SOURCE.AUTOMATION,
    },
    initiator: 'Automated',
  },
  {
    // write-claim-decision: release / settle rows are human-only actions, stamped with their own
    // row-kind source / 释放与落定是「人的动作」，盖自己的行类 source
    entrance: 'claim release row',
    row: {
      username: 'ops-chen',
      userId: '3',
      action: 'claim_release',
      source: AUDIT_SOURCE.CLAIM_RELEASE,
    },
    initiator: 'ops-chen (directly)',
  },
  {
    entrance: 'claim settle row',
    row: {
      username: 'ops-chen',
      userId: '3',
      action: 'claim_settle',
      source: AUDIT_SOURCE.CLAIM_SETTLE,
    },
    initiator: 'ops-chen (directly)',
  },
  {
    // headless: a machine caller attributed to the key owner / 无头：机器调用，归 key 主人
    entrance: 'headless key call',
    row: {
      username: 'key-owner',
      userId: '5',
      action: 'tool_call',
      agentId: 'ci-key',
      source: AUDIT_SOURCE.HEADLESS,
    },
    initiator: 'key-owner (through the AI assistant, delegated)',
  },
  {
    // external report: as the reporter said / 外报：按上报方给的
    entrance: 'external report',
    row: {
      username: 'ext-reporter',
      userId: '100',
      action: 'tool_call',
      source: AUDIT_SOURCE.EXTERNAL,
    },
    initiator: 'ext-reporter (through the AI assistant)',
  },
];

describe('audit row roles (R-16 baseline)', () => {
  it.each(CASES)('$entrance → $initiator', ({ row, initiator }) => {
    expect(productInitiatorLabel(row)).toBe(initiator);
  });

  it('every case names a channel from the closed set', () => {
    for (const c of CASES) {
      expect(AUDIT_SOURCES.has(String(c.row.source))).toBe(true);
    }
  });

  /**
   * The assumption the table rests on, stated as data: for every entrance except the sweep, the
   * row's `userId` is a person's — never a `system:` principal. The sweep is the one path where the
   * row says «automated» while `userId` still names the operator (for scope), and that pair is what
   * R-8 fixed; it must not drift into «userId is the automation».
   *
   * 表所依赖的假设，写成数据：除清扫外，每个入口的行 `userId` 都是一个人 —— 绝不是 `system:` 主体。
   * 清扫是唯一一条「行说自动、`userId` 仍是操作人（为范围）」的路径，这个配对正是 R-8 修的东西，
   * 不得漂成「`userId` 就是自动化」。
   */
  it('userId is a person on every entrance; the sweep keeps the operator, not a system id', () => {
    for (const c of CASES) {
      expect(String(c.row.userId).startsWith('system:')).toBe(false);
    }
    const sweep = CASES.find((c) => c.entrance === 'sweep expiry row');
    expect(sweep?.row.username).toBe('alice');
    expect(sweep?.row.userId).toBe('7');
  });
});
