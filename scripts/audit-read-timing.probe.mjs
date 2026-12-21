#!/usr/bin/env node

// SPDX-License-Identifier: Apache-2.0

/**
 * BL-10: the audit read face's reading-timing contract — a reproducible probe.
 *
 * The W22 read face is the audit chain page in `KeelBase-Vue-Pro`; this probe imports its **pure**
 * composition modules read-only and drives the page's evidence states by hand. It pins two readings:
 *
 *   1. GREEN — before the evidence joins settle, the six cells read the stable conservative text
 *      (`name not recorded`, `not recorded — this call wrote no record`, `nothing was changed`); once
 *      the same row is composed with the joined evidence, the cells fill in place. Same row, same
 *      module, no re-click: this is the in-place backfill W22 measured in a browser.
 *   2. GAP — a concurrent writer can turn a **unique** ledger match into an **ambiguous** one, and the
 *      composed reading carries no snapshot stamp (no `asOf`, no watermark, no candidate count), so
 *      the reader cannot tell which snapshot produced which answer. The probe prints the flip and the
 *      absence; it does not fail on it, because the fix is a read-face change this task only drafts.
 *
 * It also shows the write-side variant: the update tool re-reads the row **after** the commit, so an
 * `afterSnapshot` can include another writer's change. The snapshot carries no capture time/version;
 * that needs a write-path addition (protocol-adjacent), so it is reported, never asserted away.
 *
 * The probe is deliberately **not** named `*.test.mjs`: it needs a sibling `KeelBase-Vue-Pro` checkout
 * and must not run in this repository's CI. Run it by hand:
 *
 *     node scripts/audit-read-timing.probe.mjs
 *     KEELBASE_VUE_PRO=D:/Rain6fish/KeelBase-Vue-Pro node scripts/audit-read-timing.probe.mjs
 *
 * Exit 0 = the supported behaviour still holds and the gap is still the documented one.
 * Exit 1 = the supported behaviour regressed (the green assertions failed).
 * Exit 0 with `SKIP` = no sibling checkout; nothing was read.
 *
 * BL-10：审计读面的读数时序契约 —— 一条可复现的探针。
 *
 * W22 的读面在 `KeelBase-Vue-Pro` 的审计链页；本探针**只读**导入它的**纯**组合模块，手工驱动页面的
 * 取证状态，钉两件事：
 *
 *   1. 绿 —— 取证汇合完成之前，六格读稳定的保守文字（`姓名未记录`、`未记录 —— 这次调用没有写下记录`、
 *      `没有改动`）；取证到位后，同一行的同一模块就地填上。不换行、不再点：这就是 W22 在浏览器里量到的
 *      就地回填。
 *   2. 缺口 —— 并发写者能把**唯一**的台账配对变成**有歧义**，而组合出的读数不带快照戳（没有 `asOf`、
 *      没有水位、没有候选数），读者分不清哪个答案出自哪份快照。探针打印这次翻转与缺失，但**不因此判红**：
 *      修法是读面改动，本任务只起草。
 *
 * 它还演示写侧那一种：更新工具在提交**之后**重读该行，故 `afterSnapshot` 可能含另一个写者的改动。快照
 * 不带抓取时间/版本；那要动写路径（与协议相邻），故只报告，不把它断言掉。
 *
 * 名称刻意**不是** `*.test.mjs`：它需要并排的 `KeelBase-Vue-Pro` 检出，不能在本仓 CI 里跑。手工运行：
 *
 *     node scripts/audit-read-timing.probe.mjs
 *     KEELBASE_VUE_PRO=D:/Rain6fish/KeelBase-Vue-Pro node scripts/audit-read-timing.probe.mjs
 *
 * 退出 0 = 已支持的行为仍在、缺口仍是记录的那一个。
 * 退出 1 = 已支持的行为回归（绿断言失败）。
 * 退出 0 且打印 `SKIP` = 没有并排检出；什么都没读。
 */

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** First existing candidate wins; the worktree form is `../../../../KeelBase-Vue-Pro`. */
function vueProRoot() {
  const candidates = [
    process.env.KEELBASE_VUE_PRO,
    resolve(REPO_ROOT, '..', 'KeelBase-Vue-Pro'),
    resolve(REPO_ROOT, '..', '..', '..', '..', 'KeelBase-Vue-Pro'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'keelbase-ui/host-overlay/src/keelbase/sixQuestions.mjs'))) {
      return candidate
    }
  }
  return null
}

const VUE_PRO = vueProRoot()
if (!VUE_PRO) {
  console.log('SKIP: no sibling KeelBase-Vue-Pro checkout; set KEELBASE_VUE_PRO to its path.')
  process.exit(0)
}

const six = await import(
  pathToFileURL(join(VUE_PRO, 'keelbase-ui/host-overlay/src/keelbase/sixQuestions.mjs')).href
)
const query = await import(
  pathToFileURL(join(VUE_PRO, 'keelbase-ui/host-overlay/src/keelbase/auditQuery.mjs')).href
)

/**
 * The English message table, the same one `scripts/yd42-six-questions.test.mjs` carries. It is copied
 * rather than imported (that test does not export it), and both sides keeping their own copy is
 * deliberate: a silent message change must show up as a changed reading.
 *
 * 英文词条，与 `scripts/yd42-six-questions.test.mjs` 带走的那一份相同。这里是**复制**而不是导入
 * （那份测试不导出它），两边各存一份是刻意的：词条被改时，读数必须跟着变，而不是悄悄跟着走。
 */
const MESSAGES = {
  'keelbase.sixQ.account': 'account',
  'keelbase.sixQ.someone': 'Someone',
  'keelbase.sixQ.whoUnrecorded': 'not recorded — this row names no caller',
  'keelbase.sixQ.whoUnnamed': 'name not recorded',
  'keelbase.sixQ.confirmNotNeeded': 'No confirmation needed — this tool is set to run on its own',
  'keelbase.sixQ.confirmSelf': 'confirmed it themselves (in-band; client not recorded)',
  'keelbase.sixQ.confirmWaiting': 'has not answered yet — the write is still waiting',
  'keelbase.sixQ.confirmDeclined': 'refused it (in-band; client not recorded)',
  'keelbase.sixQ.confirmApprovalUnrecorded': 'a second person approved it — this row does not record who',
  'keelbase.sixQ.confirmSecondPerson': 'approved it — a second person, not the operator',
  'keelbase.sixQ.confirmSourceRow': 'taken from approval record #{n} of the same operation',
  'keelbase.sixQ.confirmDecisionApproved':
    'approved this write (this row is the decision itself; the approver is the person under Who)',
  'keelbase.sixQ.confirmBlocked': 'no one can — this tool is held at a blocking risk level',
  'keelbase.sixQ.confirmBasis': 'Basis: ',
  'keelbase.sixQ.basisRiskLevel': 'risk level',
  'keelbase.sixQ.basisStrategy': 'strategy',
  'keelbase.sixQ.basisApproverRole': "approver's role",
  'keelbase.sixQ.basisPolicy': 'policy revision',
  'keelbase.sixQ.basisUnrecorded': 'not recorded',
  'keelbase.sixQ.strategyAuto': 'the auto-allow tier',
  'keelbase.sixQ.strategyConfirm': 'the operator-confirms tier',
  'keelbase.sixQ.strategyApproval': 'the second-person tier',
  'keelbase.sixQ.strategyBlock': 'the blocking tier',
  'keelbase.sixQ.objectUnrecorded': 'not recorded — this call wrote no record',
  'keelbase.sixQ.objectUnnamed': 'a business object this console has no name for',
  'keelbase.sixQ.changeNone': 'nothing was changed — no write happened',
  'keelbase.sixQ.changeBlocked': 'A risk policy stopped it, so no write happened and there is no changed field.',
  'keelbase.sixQ.changeNoBefore': 'no before was recorded, and this write itself recorded no field values',
  'keelbase.sixQ.changeBefore': 'Before',
  'keelbase.sixQ.changeAfter': 'After',
  'keelbase.sixQ.changeAfterUnrecorded': 'values the runtime did not record are not filled in here',
  'keelbase.sixQ.hostNow': "the host's record as it stands now, not the snapshot taken at the write",
  'keelbase.sixQ.fieldName': 'Customer name',
  'keelbase.sixQ.fieldLevel': 'Level',
  'keelbase.sixQ.fieldSource': 'Source',
  'keelbase.sixQ.fieldDealStatus': 'Deal closed',
  'keelbase.sixQ.fieldFollowUpStatus': 'Followed up',
  'keelbase.sixQ.fieldNote': 'Note',
  'keelbase.record.crm_customer': 'Customer',
}

const t = (key, params) => {
  const message = MESSAGES[key] ?? key
  return params ? message.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`)) : message
}
const te = (key) => Object.hasOwn(MESSAGES, key)
const mask = (text) => `${[...String(text)].slice(0, 1).join('')}****`

const row = {
  id: 8,
  userId: '1',
  action: 'tool_call',
  outcome: 'executed',
  tool: 'update_crm_customer',
  createdAt: '2026-12-09T13:04:04.000Z',
  executionId: '909c3db5-0000-4000-8000-000000000001',
  isError: false,
  detail: 'update_crm_customer -> ok',
  authorization:
    '{"tool":"update_crm_customer","riskLevel":"R5","riskStrategy":"confirmation","requiresConfirmation":true,' +
    '"checks":[{"name":"risk_policy","ok":true},{"name":"tool_enabled","ok":true},' +
    '{"name":"role_allowed","ok":true},{"name":"admin_only","ok":true}],"policy":{"revision":"8499adb0271c"}}',
}

const effect = {
  executionId: '909c3db5-0000-4000-8000-000000000001',
  toolName: 'update_crm_customer',
  resultType: 'crm_customer',
  resultId: 1,
  targetTitle: null,
  targetExists: true,
  beforeSnapshot:
    '{"id":1,"name":"新建客户 W22真栈客户","level":null,"source":null,"dealStatus":false,"followUpStatus":false}',
  afterSnapshot: '{"id":2,"name":"修改客户 W22真栈改名","level":null,"source":null}',
  createdAt: '2026-12-09T13:04:05.000Z',
}

/** What the page holds before the joins return: no names, no ledger window, no record names. */
const PENDING = {
  row,
  callerName: '',
  callerId: '1',
  effect: null,
  proposal: null,
  recorded: null,
  hostNowName: '',
  proposalName: '',
  approverName: '',
  approverRowId: null,
  recordState: '',
  mask,
  resultWord: 'Executed',
  resultMeaning: 'It really happened; the write is in the system',
  t,
  te,
}

/** The same row once every join has settled. */
const SETTLED = {
  ...PENDING,
  callerName: '周敏',
  effect,
  hostNowName: '修改客户',
  recordState: 'still there',
}

const compose = (state) => six.composeSix(state)
const cell = (answers, key) => answers.find((a) => a.key === key)
const line = (label, value) => console.log(`  ${label.padEnd(14)} ${value}`)

function dump(title, answers) {
  console.log(title)
  for (const answer of answers) line(answer.key, answer.text)
}

// --- 1. In-place backfill: the supported half ------------------------------------------------

const pending = compose(PENDING)
const settled = compose(SETTLED)

dump('PENDING — evidence not joined yet:', pending)
dump('SETTLED — same row, joins complete:', settled)

assert.match(cell(pending, 'who').text, /name not recorded/i)
assert.equal(cell(pending, 'who').account, '1')
assert.doesNotMatch(cell(pending, 'who').text, /#1/)
assert.equal(cell(pending, 'object').text, 'not recorded — this call wrote no record')
assert.equal(cell(pending, 'change').text, 'nothing was changed — no write happened')

assert.match(cell(settled, 'who').text, /^周敏/)
assert.match(cell(settled, 'object').text, /Customer · #1/)
assert.match(cell(settled, 'object').text, /修\*{4}/)
assert.match(cell(settled, 'change').text, /After/)
assert.match(cell(settled, 'change').text, /修\*{4}/)
assert.doesNotMatch(cell(settled, 'change').text, /nothing was changed/)

const SHAPE = ['account', 'answered', 'key', 'label', 'text']
for (const answer of [...pending, ...settled]) {
  assert.deepEqual(Object.keys(answer).sort(), SHAPE)
}

console.log('GREEN: the same row reads the conservative text while evidence is out, then fills in place.')
console.log('GREEN: the reading carries no pending/settled marker — the cells are {account,key,label,text,answered} only.')

// --- 2. Concurrent writer: the read-side gap ------------------------------------------------

const noExecution = { ...row, executionId: null }
const ledgerA = { ...effect, id: 41, executionId: undefined, createdAt: '2026-12-09T13:04:05.000Z' }
const ledgerB = { ...effect, id: 42, executionId: undefined, createdAt: '2026-12-09T13:04:06.000Z' }

const unique = query.matchEffect(noExecution, [ledgerA])
assert.equal(unique, ledgerA)
const ambiguous = query.matchEffect(noExecution, [ledgerA, ledgerB])
assert.equal(ambiguous, null)

const composeWithMatch = (match) =>
  compose({
    ...SETTLED,
    effect: match,
    hostNowName: match ? '修改客户' : '',
    recordState: match ? 'still there' : '',
  })

dump('BEFORE the concurrent insert (unique candidate):', composeWithMatch(unique))
dump('AFTER the concurrent insert (two candidates ⇒ no match):', composeWithMatch(ambiguous))

assert.match(cell(composeWithMatch(unique), 'object').text, /Customer · #1/)
assert.equal(
  cell(composeWithMatch(ambiguous), 'object').text,
  'not recorded — this call wrote no record',
)

console.log('GAP: an insert inside the five-second fallback window flips a matched row to "not recorded".')
console.log('GAP: the answer carries no snapshot stamp, so it cannot say which ledger read produced it.')

// --- 3. Concurrent writer: the exact-key cases ---------------------------------------------

const withExecution = { ...row, executionId: 'exec-A' }
const exactA = { ...effect, id: 51, executionId: 'exec-A' }
const exactB = { ...effect, id: 52, executionId: 'exec-B' }
const duplicateA = { ...effect, id: 53, executionId: 'exec-A' }

assert.equal(query.matchEffect(withExecution, [exactA]), exactA)
assert.equal(
  query.matchEffect(withExecution, [exactA, exactB]),
  exactA,
  'a different execution does not disturb the exact match',
)
assert.equal(
  query.matchEffect(withExecution, [exactA, duplicateA]),
  null,
  'two rows on the same execution are ambiguous, not guessed',
)
console.log('GAP: two ledger rows on one executionId also collapse the match to "not recorded".')

// --- 4. Write-side after snapshot: the protocol-adjacent gap -------------------------------

const after = JSON.parse(effect.afterSnapshot)
assert.equal(after.id, 2)
assert.equal(after.capturedAt, undefined)
assert.equal(after.updatedAt, undefined)
assert.equal(after.version, undefined)
console.log('GAP: afterSnapshot carries no capture time or row version; a writer between commit and re-read is invisible.')
console.log('')
console.log('SUMMARY: backfill GREEN; snapshot stamp / after-snapshot version GAP (proposal only, no protocol change made).')
