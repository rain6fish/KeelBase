// SPDX-License-Identifier: Apache-2.0

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import zh from '@/i18n/zh'
import en from '@/i18n/en'

const { toolsMock, policyMock, savePolicyMock, effectsMock, inFlightMock, releaseMock, revokeMock, claimMock, ackMock, reconcileMock, lookupsMock, takeUpOwnershipMock, putDownOwnershipMock, errorMock, successMock, warningMock } = vi.hoisted(() => ({
  toolsMock: vi.fn(),
  policyMock: vi.fn(),
  savePolicyMock: vi.fn(),
  effectsMock: vi.fn(),
  inFlightMock: vi.fn(),
  releaseMock: vi.fn(),
  revokeMock: vi.fn(),
  claimMock: vi.fn(),
  ackMock: vi.fn(),
  reconcileMock: vi.fn(),
  lookupsMock: vi.fn(),
  takeUpOwnershipMock: vi.fn(),
  putDownOwnershipMock: vi.fn(),
  errorMock: vi.fn(),
  successMock: vi.fn(),
  warningMock: vi.fn(),
}))

vi.mock('@/api/aiTools', () => ({
  aiToolsApi: {
    tools: toolsMock,
    policy: policyMock,
    savePolicy: savePolicyMock,
    effects: effectsMock,
    inFlightClaims: inFlightMock,
    releaseClaim: releaseMock,
    revokeEffect: revokeMock,
    claimEffect: claimMock,
    acknowledgeDispute: ackMock,
    reconcileClaim: reconcileMock,
    claimLookups: lookupsMock,
    takeUpClaimOwnership: takeUpOwnershipMock,
    putDownClaimOwnership: putDownOwnershipMock,
  },
}))
vi.mock('@/stores/snackbar', () => ({
  useSnackbarStore: () => ({ error: errorMock, success: successMock, warning: warningMock }),
}))

// AW-2: the view reads `auth.isAdmin`; default to admin so the existing effects-path assertions still
// exercise the admin UI, and flip it to test the auditor's read-only rendering.
// AW-2：视图读 `auth.isAdmin`；默认 admin 让既有副作用路径断言照旧，翻转后测审计读者的只读渲染。
const authState = vi.hoisted(() => ({ isAdmin: true, isAuditor: false }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => authState }))

import ElementPlus from 'element-plus'
import AiToolsView from '../AiToolsView.vue'
import type { InFlightClaim } from '@/types/admin'

const AppTableStub = defineComponent({
  name: 'AppTable',
  props: ['headers', 'items', 'loading', 'total', 'itemsPerPage'],
  // Render the three slots the assertions actually depend on: actions (buttons), targetTitle
  // (the REV-7/10/11/13 readings) and status (the status chip and the REV-2 window readings).
  // Without any of them the assertions would pass or fail on something that never rendered.
  // 渲染**被测断言所依赖的**三个插槽：actions（按钮）、targetTitle（REV-7/10/11/13 的读数）与
  // status（状态 chip 与 REV-2 窗口读数）。少了任何一个，断言就会在「根本没渲染」的情况下通过或失败，
  // 测的就不是它们要说的事。
  template:
    '<div class="app-table-stub"><template v-for="item in items" :key="item.id">' +
    '<div class="row-stub" :data-id="item.id">' +
    '<div class="cell-title"><slot name="item.targetTitle" :item="item" /></div>' +
    '<div class="cell-status"><slot name="item.status" :item="item" /></div>' +
    '<div class="cell-actions"><slot name="item.actions" :item="item" /></div>' +
    // AW-16 在途调用表用的三格：工具名（无插槽的默认格）、args_hash 与滞留读数
    '<div class="cell-tool">{{ item.toolName }}</div>' +
    '<div class="cell-hash"><slot name="item.argsHash" :item="item" /></div>' +
    '<div class="cell-stale"><slot name="item.stale" :item="item" /></div>' +
    // AW-16 F-64 / AW-15：处置与判定依据三格（只有 claim 行才有这些字段）
    '<div class="cell-decision" v-if="item.decisionState"><slot name="item.decisionState" :item="item" /></div>' +
    '<div class="cell-role" v-if="item.decisionState">{{ item.decidedRole }}</div>' +
    '<div class="cell-policy" v-if="item.decisionState">{{ item.policyRevision }}</div>' +
    '<div class="cell-target-status"><slot name="item.targetStatus" :item="item" /></div>' +
    // R-5 两只时钟（决策年龄 / 读数新鲜度）：断言要读得到行上真正渲染的那两句话
    '<div class="cell-clocks"><slot name="item.clocks" :item="item" /></div>' +
    // R-13：资格格（最近一次继续 + 是否仍成立 + 越限时的依据）
    '<div class="cell-qualification"><slot name="item.qualification" :item="item" /></div>' +
    // R-14：关系 / 限制 / 归属 / 授权四格（分开陈述，断言要读得到每一段实际渲染的读数）
    '<div class="cell-relation"><slot name="item.relation" :item="item" /></div>' +
    '<div class="cell-restriction"><slot name="item.restriction" :item="item" /></div>' +
    '<div class="cell-ownership"><slot name="item.ownership" :item="item" /></div>' +
    '<div class="cell-authorizations"><slot name="item.authorizations" :item="item" /></div>' +
    '</div>' +
    '</template></div>',
})
/** StatusChip stub: renders labelMap as text so assertions read the word the reader actually sees.
 * StatusChip 桩：把 labelMap 渲染成文本，让断言读得到「读者实际看到的是哪个词」 */
const StatusChipStub = defineComponent({
  name: 'StatusChip',
  props: ['status', 'labelMap', 'colorMap'],
  template: '<span class="chip" :data-status="status">{{ labelMap?.[status] ?? status }}</span>',
})
const ConfirmDialogStub = defineComponent({
  name: 'ConfirmDialog',
  props: ['modelValue', 'title', 'content'],
  emits: ['confirm', 'update:modelValue'],
  template:
    '<div class="confirm-stub" v-if="modelValue"><button class="confirm-btn" @click="$emit(\'confirm\')">confirm</button></div>',
})

const tool = {
  name: 'create_event',
  description: '创建事件',
  parameters: [{ name: 'title', type: 'string', required: true }],
  enabled: true,
  requiresConfirmation: true,
  allowedRoles: ['user'],
  riskLevel: 'R3',
  riskStrategy: 'confirmation',
  permissions: null,
}

function mountView() {
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh, en } })
  return mount(AiToolsView, {
    global: {
      plugins: [i18n, ElementPlus],
      stubs: {
        PageHeader: true,
        AppTable: AppTableStub,
        AppPagination: true,
        StatusChip: StatusChipStub,
        ConfirmDialog: ConfirmDialogStub,
        AppIcon: true,
      },
    },
  })
}

/** 与 mountView 相同，但挂到 document.body —— el-dialog 传送到 body，脱离文档时内容不落地。 */
function mountViewAttached() {
  const i18n = createI18n({ legacy: false, locale: 'zh', messages: { zh, en } })
  return mount(AiToolsView, {
    attachTo: document.body,
    global: {
      plugins: [i18n, ElementPlus],
      stubs: {
        PageHeader: true,
        AppTable: AppTableStub,
        AppPagination: true,
        StatusChip: StatusChipStub,
        ConfirmDialog: ConfirmDialogStub,
        AppIcon: true,
      },
    },
  })
}

const emptyClaims = { items: [], total: 0, limit: 100, thresholdMinutes: 60, decisionBoundMinutes: 1440, scope: 'all' as const }

/** R-14：一条带四段读数的在途行（默认：未结、键占用、无人持有、无重做权）。 */
function r14Claim(id: number, overrides: Partial<InFlightClaim> = {}): InFlightClaim {
  return {
    id,
    userId: '7',
    toolName: 'proxy_send',
    argsHash: `h${id}`,
    status: 'claimed',
    claimedAt: '2026-11-05T01:00:00Z',
    ageMinutes: 90,
    stale: true,
    attempts: 1,
    agentId: null,
    conversationId: null,
    runId: null,
    authorizationRef: null,
    decidedRole: 'admin',
    policyRevision: 'rev-9',
    decisionState: 'awaiting_decision',
    reconcilable: false,
    lastLookup: null,
    readingStale: false,
    readingStaleSince: null,
    decisionPendingSince: null,
    decisionAgeMinutes: null,
    decisionOverdue: false,
    escalation: null,
    relation: { unresolved: true, disposition: 'awaiting_decision' },
    restriction: { keyOccupied: true, retryAllowed: false },
    ownership: { held: false, ownerUserId: null, ownerUsername: null, since: null, authority: null },
    authorizations: { investigate: true, redo: false },
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  authState.isAdmin = true
  authState.isAuditor = false
  // AW-16：在途调用对管理员与审计读者都发起一次读；默认空列表，个别用例再覆盖。
  inFlightMock.mockResolvedValue(emptyClaims)
})

describe('AiToolsView', () => {
  it('挂载 → 加载工具清单 + 副作用（治理策略编辑已收敛至策略中心）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })

    mountView()
    await flushPromises()

    expect(toolsMock).toHaveBeenCalledTimes(1)
    expect(policyMock).not.toHaveBeenCalled()
    expect(effectsMock).toHaveBeenCalledWith(undefined, 1, 20)
  })

  it('auditor 只读：工具清单与在途调用照读，内容安全与副作用账本不渲染也不请求', async () => {
    authState.isAdmin = false
    authState.isAuditor = true
    toolsMock.mockResolvedValue([tool])

    const wrapper = mountView()
    await flushPromises()

    expect(toolsMock).toHaveBeenCalledTimes(1)
    // AW-16：审计读者读得到「此刻在途」（服务端判 read AuditLog）
    expect(inFlightMock).toHaveBeenCalledTimes(1)
    expect(effectsMock).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('create_event')
    expect(wrapper.text()).not.toContain('内容安全')
    expect(wrapper.find('.effects-ledger').exists()).toBe(false)
  })

  /**
   * AW-16: the page shows which calls are in flight, with the tool name and the argument **digest**.
   * The row carries no argument text at all — the API has none to give — and a row past the threshold
   * is marked stale without being re-read as a failure.
   *
   * AW-16：页面显示此刻在途的调用，带工具名与参数**摘要**。行里没有参数文本 —— 接口也没有可给的；
   * 超过阈值的行标为滞留，但不被改读成失败。
   */
  it('AW-16：在途调用列出工具名与 args_hash，滞留行标出（无参数明文）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      items: [
        { id: 3, userId: '7', toolName: 'send_email', argsHash: 'deadbeefdeadbeef', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 2, agentId: null, conversationId: 'c1', runId: null, authorizationRef: 'tok-1', decidedRole: 'admin', policyRevision: 'rev-9', decisionState: 'awaiting_decision' },
        { id: 4, userId: '8', toolName: 'create_todo', argsHash: 'cafebabecafebabe', status: 'claimed', claimedAt: '2026-11-05T02:50:00Z', ageMinutes: 1, stale: false, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'open' },
      ],
      total: 2,
      limit: 100,
      thresholdMinutes: 60,
      decisionBoundMinutes: 1440,
      scope: 'all',
    })

    const wrapper = mountView()
    await flushPromises()

    expect(inFlightMock).toHaveBeenCalledWith({
      userId: undefined,
      toolName: undefined,
      stale: false,
      decisionState: 'in_flight',
    })
    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('send_email')
    expect(rows[0].text()).toContain('deadbeefdeadbeef')
    expect(rows[0].text()).toContain('滞留')
    expect(rows[1].text()).toContain('执行中')
    expect(rows[1].text()).not.toContain('滞留')
    // 参数明文（如收件人、标题）不可能出现在这里：接口契约里就没有这一项
    expect(wrapper.text()).not.toContain('@example.com')
  })

  /**
   * AW-16 F-63/F-64 on the page: the disposition is a **separate reading** from the age (`stale`), the
   * AW-15 basis columns are shown as the server reported them (including `unknown`), and the release
   * entry appears only for a stale, not-yet-closed hold — and only for an admin.
   *
   * AW-16 F-63/F-64 页面侧：处置是与年龄（`stale`）**分开**的读数；AW-15 两列按服务端读数显示
   *（含 `unknown`）；释放入口只对「滞留且未关闭」的行出现，且只给管理员。
   */
  it('AW-16：处置与判定依据分列显示；释放入口只给管理员的滞留未关闭行', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      items: [
        { id: 3, userId: '7', toolName: 'send_email', argsHash: 'deadbeefdeadbeef', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 2, agentId: null, conversationId: 'c1', runId: null, authorizationRef: 'tok-1', decidedRole: 'admin', policyRevision: 'rev-9', decisionState: 'awaiting_decision' },
        { id: 5, userId: '7', toolName: 'create_todo', argsHash: 'cafebabecafebabe', status: 'claimed', claimedAt: '2026-11-04T01:00:00Z', ageMinutes: 1200, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'closed_unknown' },
      ],
      total: 2,
      limit: 100,
      thresholdMinutes: 60,
      decisionBoundMinutes: 1440,
      scope: 'all',
    })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows[0].text()).toContain('待裁')
    expect(rows[0].text()).toContain('admin')
    expect(rows[0].text()).toContain('rev-9')
    // 缺读不是空白，也不是猜出来的值
    expect(rows[1].text()).toContain('已释放（未知）')
    expect(rows[1].text()).toContain('unknown')
    // 只有第一行（待裁、未关闭）有释放按钮；已关闭的行不给入口
    // （AW-17 合并后 actions 槽里还有「查询历史」按钮，故按释放钮自己的类断言）
    expect(rows[0].find('.cell-actions .release-btn').exists()).toBe(true)
    expect(rows[1].find('.cell-actions .release-btn').exists()).toBe(false)

    // 审计读者只读：在途列表照常显示，但没有释放按钮
    authState.isAdmin = false
    authState.isAuditor = true
    const auditorView = mountView()
    await flushPromises()
    expect(auditorView.findAll('.in-flight-claims .row-stub')[0].find('.cell-actions .release-btn').exists()).toBe(false)
  })

  /**
   * R-5: the row must show **both** clocks in words — the freshest reading time and the decision's
   * pending age are different facts, and the discrepancy is the whole point. The freshness filter
   * narrows the page; it never reorders it (the server's decision-age order is preserved).
   *
   * R-5：行上要把**两只钟**都写出来 —— 读数的新鲜时刻与决策已悬的时长是两件事，它们不一致正是重点。
   * 新鲜度筛选只收窄当前页，绝不重排（服务端按决策年龄给的顺序原样保留）。
   */
  it('R-5：行上同时显示「读数从 X 起陈旧」与「决策从 Y 起待裁」，并按升级方向筛选', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        // 读数刚刚问过（不陈旧），但决策已悬 30 小时 ⇒ 该由人裁
        { id: 21, userId: '7', toolName: 'proxy_send', argsHash: 'h1', status: 'claimed', claimedAt: '2026-11-04T00:00:00Z', ageMinutes: 1800, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'awaiting_decision', reconcilable: true, lastLookup: null, readingStale: false, readingStaleSince: null, decisionPendingSince: '2026-11-04T01:00:00Z', decisionAgeMinutes: 1740, decisionOverdue: true, escalation: 'person' },
        // 读数已陈旧（该再问），决策只悬 2 小时 ⇒ 该重问
        { id: 22, userId: '7', toolName: 'proxy_send', argsHash: 'h2', status: 'claimed', claimedAt: '2026-11-05T02:00:00Z', ageMinutes: 120, stale: true, attempts: 0, agentId: null, conversationId: null, runId: null, authorizationRef: null, decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'awaiting_decision', reconcilable: true, lastLookup: null, readingStale: true, readingStaleSince: '2026-11-05T02:30:00Z', decisionPendingSince: '2026-11-05T03:00:00Z', decisionAgeMinutes: 120, decisionOverdue: false, escalation: 'reask' },
      ],
      total: 2,
    })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows).toHaveLength(2)
    // 第一行：决策那只钟与「该由人裁」；读数不陈旧，故不出现「读数从…起陈旧」
    expect(rows[0].find('.cell-clocks').text()).toContain('决策从')
    expect(rows[0].find('.cell-clocks').text()).toContain('该由人裁')
    expect(rows[0].find('.cell-clocks .escalate-person').exists()).toBe(true)
    expect(rows[0].find('.cell-clocks').text()).not.toContain('读数从')
    // 第二行：读数陈旧与「该重问」
    expect(rows[1].find('.cell-clocks').text()).toContain('读数从')
    expect(rows[1].find('.cell-clocks').text()).toContain('该重问')
    expect(rows[1].find('.cell-clocks .escalate-reask').exists()).toBe(true)

    // 筛选「该由人裁」⇒ 只剩第一行，且顺序没变
    const selects = wrapper.findAllComponents({ name: 'ElSelect' })
    expect(selects).toHaveLength(2)
    selects[1].vm.$emit('update:modelValue', 'person')
    await flushPromises()
    const filtered = wrapper.findAll('.in-flight-claims .row-stub')
    expect(filtered).toHaveLength(1)
    expect(filtered[0].attributes('data-id')).toBe('21')

    // 新鲜度筛选与升级方向正交：清掉升级筛选，只勾「只看读数陈旧」⇒ 只剩第二行
    selects[1].vm.$emit('update:modelValue', '')
    const checkboxes = wrapper.findAllComponents({ name: 'ElCheckbox' })
    // 0 = 「只看滞留」（服务端筛选），1 = 「只看读数陈旧」
    checkboxes[1].vm.$emit('update:modelValue', true)
    await flushPromises()
    const readingStaleOnly = wrapper.findAll('.in-flight-claims .row-stub')
    expect(readingStaleOnly).toHaveLength(1)
    expect(readingStaleOnly[0].attributes('data-id')).toBe('22')
  })

  /**
   * R-13 / F-149: the row's "still open" must name the latest recorded continuation and its basis,
   * and — once the decision bound was crossed — whether a qualification stood then. "No qualification
   * on record" and "the payload predates the field" are different readings and are rendered as such.
   *
   * R-13 / F-149：行的「仍在持有」必须点名最近一次记录在案的继续及依据；越过决策上限后还要说那一刻
   * 有没有资格撑着。「无资格记录」与「旧载荷没有这个字段」是两个读数，渲染也不同。
   */
  it('R-13：资格格显示最近一次继续、是否仍成立、越限时的依据；缺字段渲染「—」', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    const base = {
      userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed',
      claimedAt: '2026-11-04T00:00:00Z', ageMinutes: 1700, stale: true, attempts: 1,
      agentId: null, conversationId: null, runId: null, authorizationRef: null,
      decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'awaiting_decision',
    }
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        {
          ...base, id: 31,
          qualification: {
            latest: { kind: 'reask-unknown', lookupId: 40, at: '2026-11-05T01:00:00Z', by: 'system:sweep', automatic: true, attempt: 1, conclusion: 'unknown', basis: 'unknown', reason: 'timeout' },
            fresh: true,
            freshUntil: '2026-11-05T07:00:00Z',
            escalation: { at: null, restedOn: null },
          },
        },
        {
          ...base, id: 32,
          qualification: {
            latest: { kind: 'weak-reading', lookupId: 41, at: '2026-11-01T00:00:00Z', by: 'admin-1', automatic: false, attempt: 2, conclusion: 'not_executed', basis: 'current_state', reason: null },
            fresh: false,
            freshUntil: '2026-11-02T00:00:00Z',
            escalation: { at: '2026-12-02T00:00:00Z', restedOn: { lookupId: 41, at: '2026-11-01T00:00:00Z', fresh: false } },
          },
        },
        {
          ...base, id: 33,
          qualification: { latest: null, fresh: false, freshUntil: null, escalation: { at: '2026-12-02T00:00:00Z', restedOn: null } },
        },
        // 旧服务端载荷：没有 qualification 字段 ⇒ 「—」，不是「无资格记录」
        { ...base, id: 34 },
      ],
      total: 4,
    })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    // 第 1 行：自动重问的 unknown，带询问人与次数，仍成立
    expect(rows[0].find('.cell-qualification').text()).toContain('重问答未知')
    expect(rows[0].find('.cell-qualification').text()).toContain('system:sweep')
    expect(rows[0].find('.cell-qualification').text()).toContain('第 1 次')
    expect(rows[0].find('.cell-qualification').text()).toContain('仍成立至')
    // 第 2 行：弱读数留滞、已失效，越限时那份资格也已过期
    expect(rows[1].find('.cell-qualification').text()).toContain('弱读数留滞')
    expect(rows[1].find('.cell-qualification').text()).toContain('admin-1')
    expect(rows[1].find('.cell-qualification').text()).toContain('已失效')
    expect(rows[1].find('.cell-qualification').text()).toContain('越限时读数 #41 已失效')
    // 第 3 行：从没问过 ⇒ 无资格记录；越限时明说没有资格撑着
    expect(rows[2].find('.cell-qualification').text()).toContain('无资格记录')
    expect(rows[2].find('.cell-qualification').text()).toContain('越限时没有任何资格支撑')
    // 第 4 行：旧载荷 ⇒ 「—」，不得冒充「无资格记录」
    expect(rows[3].find('.cell-qualification').text()).toContain('—')
    expect(rows[3].find('.cell-qualification').text()).not.toContain('无资格记录')
  })

  /**
   * AW-17: "never asked" must read as **never asked**, not as "executed". The target-status column
   * therefore says so in words, and a reconcilable row offers the one-shot query button.
   *
   * AW-17：**「从没问过」必须读成「从没问过」**，不能读成「已执行」。故目标状态列如实写出，
   * 可对账的行给出一次性查询按钮。
   */
  it('AW-17：没有查询记录 → 显示「未查询」而不是「已执行」；可对账的行有查询按钮', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 5, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })

    const wrapper = mountView()
    await flushPromises()

    const row = wrapper.find('.in-flight-claims .row-stub')
    expect(row.find('.cell-target-status').text()).toContain('未查询')
    expect(row.find('.cell-target-status').text()).not.toContain('已执行')
    expect(row.find('.cell-actions .reconcile-btn').exists()).toBe(true)
  })

  /**
   * F-85/F-86: the history is read as a **pair** — each reading carries its place in time and the gap
   * to the one before it, and the dialog states when the write was claimed so the stretch before the
   * first ask is visible instead of looking covered.
   *
   * F-85/F-86：历史按**一对**读 —— 每条带它在时间上的位置与到上一条的间隔；对话框写明写入时刻，
   * 让第一次询问之前那段看得见，而不是看起来被覆盖了。
   */
  it('F-85：查询历史给出序位、相邻间隔与「写 → 首问」，列表顺序仍是最近在前', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 7, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 2, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })
    lookupsMock.mockResolvedValue({
      claimId: 7,
      toolName: 'proxy_send',
      claimStatus: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z',
      firstLookupAfterWriteSeconds: 3600,
      coverage: {
        basis: 'until-first-lookup',
        unobservedSeconds: 3600,
        observedFrom: '2026-11-05T02:00:00Z',
        readingsBeforeClaim: 0,
        expectedFirstAskAfterMinutes: 60,
      },
      total: 3,
      items: [
        { id: 3, conclusion: 'executed', reason: null, basis: 'current_state', at: '2026-11-05T02:20:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'admin', asUserId: '7', seq: 3, intervalSeconds: 600 },
        { id: 2, conclusion: 'not_executed', reason: null, basis: 'receipt', at: '2026-11-05T02:10:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'admin', asUserId: '7', seq: 2, intervalSeconds: 600 },
        { id: 1, conclusion: 'unknown', reason: 'not_permitted', basis: 'unknown', at: '2026-11-05T02:00:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'system:sweep', asUserId: '7', seq: 1, intervalSeconds: null },
      ],
    })

    const wrapper = mountViewAttached()
    await flushPromises()
    const btn = wrapper.find('.in-flight-claims .row-stub .lookup-history-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flushPromises()
    expect(lookupsMock).toHaveBeenCalledWith(7)

    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    // el-dialog 传送到 body，故读 document.body 而不是 wrapper
    const dialog = document.body.textContent ?? ''
    expect(dialog).toContain('#2')
    expect(dialog).toContain('#1')
    // 相邻间隔 10 分钟；写 → 首问 1 小时
    expect(dialog).toContain('10m')
    expect(dialog).toContain('1h')
    // 分隔符随标签一起走 i18n（模板里不再硬编码全角冒号）
    expect(dialog).toContain('写 → 首问：')
    // 两次是自动清扫 + 人工，读者要能分辨
    expect(dialog).toContain('system:sweep')
    // F-122：拒绝成因有自己的文案，不是原样漏出 `not_permitted`，也不与「非 2xx」共用一句。
    expect(dialog).toContain('目标拒绝展示（401/403）')
    expect(dialog).not.toContain('not_permitted')
    // R-2：声明直说首问之前那一小时没有观测，预期等待读自服务端给出的计划。
    expect(dialog).toContain('首问之前的 1h 完全没有观测')
    expect(dialog).toContain('计划在占位后 1h 才首次询问')
    // R-1：两条读数都答「未执行/已执行」之外还要说种类 —— 两种种类必须并排可读。
    expect(dialog).toContain('收据读数')
    expect(dialog).toContain('当前状态读数')
    expect(dialog).toContain('当前状态读数只能说明「现在没有」')
  })

  /**
   * AW-17 history mode: its causes are their own sentences, not the raw vocabulary leaking into the
   * dialog. "History gave no verdict" and "history truncated" say different things to an operator.
   *
   * AW-17 历史模式：它的成因各有一句话，不是把词表原样漏进对话框。「历史未给判决」与「历史被截断」
   * 对操作者是两回事。
   */
  it('历史模式的成因经本地化渲染，不把词表原样漏出', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 9, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 2, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })
    lookupsMock.mockResolvedValue({
      claimId: 9,
      toolName: 'proxy_send',
      claimStatus: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z',
      firstLookupAfterWriteSeconds: 3600,
      coverage: {
        basis: 'until-first-lookup',
        unobservedSeconds: 3600,
        observedFrom: '2026-11-05T02:00:00Z',
        readingsBeforeClaim: 0,
        expectedFirstAskAfterMinutes: 60,
      },
      total: 2,
      items: [
        { id: 3, conclusion: 'unknown', reason: 'history-starts-after-attempt', basis: 'unknown', at: '2026-11-05T02:20:00Z', queryMethod: 'GET', queryPath: '/contracts/k/history', lookedUpBy: 'admin', asUserId: '7', seq: 3, intervalSeconds: 600 },
        { id: 2, conclusion: 'unknown', reason: 'history-no-verdict', basis: 'unknown', at: '2026-11-05T02:10:00Z', queryMethod: 'GET', queryPath: '/contracts/k/history', lookedUpBy: 'admin', asUserId: '7', seq: 2, intervalSeconds: 600 },
        { id: 1, conclusion: 'unknown', reason: 'history-truncated', basis: 'unknown', at: '2026-11-05T02:00:00Z', queryMethod: 'GET', queryPath: '/contracts/k/history', lookedUpBy: 'system:sweep', asUserId: '7', seq: 1, intervalSeconds: null },
      ],
    })

    const wrapper = mountViewAttached()
    await flushPromises()
    const btn = wrapper.find('.in-flight-claims .row-stub .lookup-history-btn')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    const dialog = document.body.textContent ?? ''
    expect(dialog).toContain('历史未给判决')
    expect(dialog).toContain('历史被截断')
    // R-24: the computed cause is translated too, not shown as its raw enum value.
    // R-24：算出来的成因同样有译文，而不是把原始枚举值直接显示。
    expect(dialog).toContain('历史保留起点晚于本次尝试')
    expect(dialog).not.toContain('history-no-verdict')
    expect(dialog).not.toContain('history-truncated')
    expect(dialog).not.toContain('history-starts-after-attempt')
  })

  /**
   * R-2: with no reading at all the coverage line must still speak — "everything so far is
   * unobserved" — instead of collapsing to the empty-state text alone.
   *
   * R-2：一条读数都没有时，覆盖声明仍要说话 —— 「占位以来全部未观测」，而不是只剩空状态文字。
   */
  it('R-2：无读数时声明「占位以来全部未观测」，不留空', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 8, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 0, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })
    lookupsMock.mockResolvedValue({
      claimId: 8,
      toolName: 'proxy_send',
      claimStatus: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z',
      firstLookupAfterWriteSeconds: null,
      coverage: {
        basis: 'no-lookups-yet',
        unobservedSeconds: 5400,
        observedFrom: null,
        readingsBeforeClaim: 0,
        expectedFirstAskAfterMinutes: 60,
      },
      total: 0,
      items: [],
    })

    const wrapper = mountViewAttached()
    await flushPromises()
    const btn = wrapper.find('.in-flight-claims .row-stub .lookup-history-btn')
    await btn.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    const dialog = document.body.textContent ?? ''
    expect(dialog).toContain('还没有任何读数')
    expect(dialog).toContain('占位以来的 1h 30m 全部未观测')
  })

  /**
   * R-2 residual: when the evidence trail carries readings from a previous attempt (a re-claim
   * reset the clock), the statement is scoped to this claim — and the dialog must say why the table
   * below still lists those readings, or the two lines look like they contradict each other.
   *
   * R-2 遗留：证据链上有上一次尝试的读数时（重占位重置了时钟），声明限定在本次占位上 —— 对话框必须
   * 说明为什么下面的表仍列着那些读数，否则两行看起来自相矛盾。
   */
  it('R-2 **反向（重占位）**：声明限定在本次占位，并说明有旧读数不说明本次', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 10, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 2, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })
    lookupsMock.mockResolvedValue({
      claimId: 10,
      toolName: 'proxy_send',
      claimStatus: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z',
      firstLookupAfterWriteSeconds: 1800,
      coverage: {
        basis: 'until-first-lookup',
        unobservedSeconds: 1800,
        observedFrom: '2026-11-05T01:30:00Z',
        readingsBeforeClaim: 1,
        expectedFirstAskAfterMinutes: 60,
      },
      total: 2,
      items: [
        { id: 12, conclusion: 'unknown', reason: 'timeout', at: '2026-11-05T01:30:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'admin', asUserId: '7', seq: 2, intervalSeconds: 86400 },
        { id: 11, conclusion: 'not_executed', reason: null, at: '2026-11-04T01:30:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'system:sweep', asUserId: '7', seq: 1, intervalSeconds: null },
      ],
    })

    const wrapper = mountViewAttached()
    await flushPromises()
    await wrapper.find('.in-flight-claims .row-stub .lookup-history-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    const dialog = document.body.textContent ?? ''
    expect(dialog).toContain('首问之前的 30m 完全没有观测')
    expect(dialog).toContain('另有 1 条读数早于本次占位')
  })

  /**
   * AW-17: only the newest history request may fill the dialog. Opening one claim and then another
   * used to let the slow first answer land under the second claim's title — one write's evidence
   * shown as another's. Request ownership is a monotonic token, so reopening the same claim is
   * covered too.
   *
   * AW-17：只有最新的历史请求可以填充对话框。先打开一条占位、再打开另一条时，慢的第一份响应过去会落到
   * 第二条的标题下 —— 一次写的证据被当成另一次的。归属校验用单调递增令牌，故重开同一条也被覆盖。
   */
  it('AW-17 **反向（竞态）**：慢响应的历史不得落到另一条占位的对话框里', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    const claimRow = (id: number, toolName: string) => ({ id, userId: '7', toolName, argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [claimRow(7, 'proxy_send'), claimRow(9, 'create_todo')],
      total: 2,
    })
    const history = (claimId: number, toolName: string, lookupId: number, path: string) => ({
      claimId,
      toolName,
      claimStatus: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z',
      firstLookupAfterWriteSeconds: 60,
      coverage: {
        basis: 'until-first-lookup',
        unobservedSeconds: 60,
        observedFrom: '2026-11-05T01:01:00Z',
        readingsBeforeClaim: 0,
        expectedFirstAskAfterMinutes: 60,
      },
      total: 1,
      items: [
        { id: lookupId, conclusion: 'executed', reason: null, at: '2026-11-05T01:01:00Z', queryMethod: 'GET', queryPath: path, lookedUpBy: 'admin', asUserId: '7', seq: 1, intervalSeconds: null },
      ],
    })
    let releaseSlow: ((value: unknown) => void) | null = null
    lookupsMock.mockImplementation((id: number) =>
      id === 7
        ? new Promise((resolve) => {
            releaseSlow = resolve as (value: unknown) => void
          })
        : Promise.resolve(history(9, 'create_todo', 90, '/status/nine')),
    )

    const wrapper = mountViewAttached()
    await flushPromises()
    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows).toHaveLength(2)
    // 先打开第一条（慢），再打开第二条（快）。
    await rows[0].find('.lookup-history-btn').trigger('click')
    await flushPromises()
    await rows[1].find('.lookup-history-btn').trigger('click')
    await flushPromises()
    // 慢响应此刻才回来 —— 它不属于当前对话框。
    releaseSlow!(history(7, 'proxy_send', 70, '/status/seven'))
    await flushPromises()
    await wrapper.vm.$nextTick()

    const dialog = document.body.textContent ?? ''
    expect(dialog).toContain('create_todo')
    expect(dialog).toContain('/status/nine')
    expect(dialog).not.toContain('/status/seven')
  })

  /**
   * Type fidelity: the in-flight row's `lastLookup` is the server's single-reading shape, which does
   * **not** carry the F-85 position readings. This assignment is the compile-time criterion — if the
   * two shapes were merged back (`seq` / `intervalSeconds` required), `vue-tsc --noEmit` fails here,
   * because the declaration would claim fields the server never projects.
   *
   * 类型忠实：在途行的 `lastLookup` 是服务端的单条读数形状，**不带** F-85 的位置读数。这个赋值就是
   * 编译期判据 —— 若两个形状又被合并回一处（`seq` / `intervalSeconds` 变必填），`vue-tsc --noEmit`
   * 会在这里失败，因为那等于声明了服务端从不投影的字段。
   */
  it('类型：在途 lastLookup 不声明历史项的位置读数（编译期判据）', () => {
    // R-1 makes `basis` part of the shared reading; the in-flight list projects it too, so the
    // fixture carries it. What it must NOT carry is the F-85 sequence.
    // R-1 把 `basis` 变成了共同读数的一部分，在途清单也投影它，故夹具带上；它**不该**带的是 F-85 的序列。
    const reading: InFlightClaim['lastLookup'] = {
      id: 1,
      conclusion: 'unknown',
      reason: 'timeout',
      basis: 'unknown',
      at: '2026-11-05T02:00:00Z',
      queryMethod: 'GET',
      queryPath: '/status/k',
      lookedUpBy: 'system:sweep',
      asUserId: '7',
    }
    expect(Object.keys(reading)).not.toContain('seq')
  })

  /**
   * AW-17: an inconclusive lookup is **not** success. `unknown` renders in the warning tone with its
   * cause, and the row never claims the write ran.
   *
   * AW-17：无结论的查询**不是**成功。`unknown` 以警示色与成因呈现，行里不会声称写执行过。
   */
  it('AW-17：结论 unknown → 显示未知（警示色，不是绿色/成功）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 6, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: { id: 1, conclusion: 'unknown', reason: 'timeout', basis: 'unknown', at: '2026-11-05T02:00:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: '1', asUserId: '7', seq: 1, intervalSeconds: null } },
      ],
      total: 1,
    })

    const wrapper = mountView()
    await flushPromises()

    const cell = wrapper.find('.in-flight-claims .row-stub .cell-target-status')
    expect(cell.text()).toContain('未知')
    expect(cell.text()).toContain('超时')
    expect(cell.text()).not.toContain('已执行')
    // R-1：种类未记录就明说未记录，不得默认渲染成「当前状态读数」。
    expect(cell.text()).toContain('种类未记录')
    expect(cell.text()).not.toContain('当前状态读数')
    const tag = cell.find('.el-tag')
    expect(tag.classes()).toContain('el-tag--warning')
    expect(tag.classes()).not.toContain('el-tag--success')
  })

  /**
   * AW-17: the button performs the existing one-shot reconcile and reports the refusal by kind. An
   * inconclusive query is a warning, never a success toast.
   *
   * AW-17：按钮执行既有的「一次性对账」，拒绝按种类提示。无结论的查询是警示，绝不是成功提示。
   */
  it('AW-17：点查询 → 调用 reconcile；unresolved 只给警示，不报成功', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        { id: 7, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed', claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1, agentId: null, conversationId: null, runId: null, authorizationRef: null, reconcilable: true, lastLookup: null },
      ],
      total: 1,
    })
    reconcileMock.mockResolvedValue({ outcome: 'unresolved', conclusion: 'unknown', claimStatus: 'claimed', evidence: null })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.in-flight-claims .reconcile-btn').trigger('click')
    await flushPromises()

    expect(reconcileMock).toHaveBeenCalledWith(7)
    expect(warningMock).toHaveBeenCalled()
    expect(successMock).not.toHaveBeenCalled()
  })

  it('加载失败 → snackbar.error 提示', async () => {
    toolsMock.mockRejectedValue(new Error('工具服务异常'))

    mountView()
    await flushPromises()

    expect(errorMock).toHaveBeenCalledWith('工具服务异常')
  })

  it('撤销副作用确认 → revokeEffect(id) + success + 刷新', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 9, toolName: 'create_event', conversationId: null, resultType: 'event', resultId: 100, argsHash: 'h', createdAt: '2026-08-21', targetExists: true, targetSoftDeleted: false, targetTitle: '周会', status: 'executed', revokeClass: 'local_compensate', revocable: true },
      ],
    })
    revokeMock.mockResolvedValue({ revoked: true, effectId: 9 })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--danger').trigger('click')
    await flushPromises()
    expect(wrapper.find('.confirm-stub').exists()).toBe(true)

    await wrapper.find('.confirm-stub .confirm-btn').trigger('click')
    await flushPromises()

    expect(revokeMock).toHaveBeenCalledWith(9)
    expect(successMock).toHaveBeenCalledWith('已下线')
    expect(effectsMock).toHaveBeenCalledTimes(2)
  })

  /** REV-11：滞留且无人接手 ⇒ 可认领；认领是记录事实（谁接手了），不是前端自己算的 */
  it('需认领的行显示认领钮 → claimEffect(id) + success + 刷新', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 11, toolName: 'proxy_send', conversationId: null, resultType: 'proxy_call', resultId: 7, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '外部写', status: 'revoking_external', revokeClass: 'governed_external', revocable: false, revokeNeedsClaim: true },
      ],
    })
    claimMock.mockResolvedValue({ outcome: 'claimed', claimedBy: '7' })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--warning').trigger('click')
    await flushPromises()

    expect(claimMock).toHaveBeenCalledWith(11)
    expect(successMock).toHaveBeenCalledWith('已认领——这条记在你名下')
    expect(effectsMock).toHaveBeenCalledTimes(2)
  })

  it('认领被拒（已被他人认领）→ **warning 而不是 success**（服务端分种类，前端不压成一句「失败」也不谎报成功）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 11, toolName: 'proxy_send', conversationId: null, resultType: 'proxy_call', resultId: 7, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '外部写', status: 'revoking_external', revokeClass: 'governed_external', revocable: false, revokeNeedsClaim: true },
      ],
    })
    claimMock.mockResolvedValue({ outcome: 'already_claimed', claimedBy: '9' })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--warning').trigger('click')
    await flushPromises()

    expect(warningMock).toHaveBeenCalledWith('已被他人认领')
    expect(successMock).not.toHaveBeenCalled()
  })

  /** ARC-6：有争议且**尚未确认** ⇒ 可确认；已确认的不再显示（反向对照） */
  it('未确认的争议显示确认钮 → acknowledgeDispute(id) + success + 刷新', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 12, toolName: 'create_project_with_tasks', conversationId: null, resultType: 'pm_project', resultId: 3, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '项目', status: 'executed', revokeClass: 'local_compensate', revocable: false, disputed: true, dispute: { declared: [], stored: [], onlyDeclared: [], onlyStored: [], decidedAt: '2026-09-01T00:00:00Z' } },
      ],
    })
    ackMock.mockResolvedValue({ acknowledgedAt: '2026-09-28T00:00:00Z' })

    const wrapper = mountView()
    await flushPromises()

    await wrapper.find('.app-table-stub .el-button--info').trigger('click')
    await flushPromises()

    expect(ackMock).toHaveBeenCalledWith(12)
    expect(successMock).toHaveBeenCalledWith('已确认——该组不再读作未了结（证据仍在）')
  })

  /** REV-10：账上没有的写**在写时就看得见**，不必等撤销时才发现 */
  it('有「账上没有的写」的行把它渲染出来（主键未知时给 ?，不编一个假 id）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 13, toolName: 'create_event', conversationId: null, resultType: 'event', resultId: 100, argsHash: 'h', createdAt: '2026-09-28', targetExists: true, targetSoftDeleted: false, targetTitle: '周会', status: 'executed', revokeClass: 'local_compensate', revocable: true, undeclaredWrites: [{ entity: 'CrmTask', id: 9, kind: 'insert' }, { entity: 'Todo', id: null, kind: 'insert' }] },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('有 2 处写没有登记')
    expect(text).toContain('CrmTask#9')
    expect(text).toContain('Todo#?') // 主键未知 ⇒ 给 ?，不编数字
  })

  it('反向对照：没有该读数的行不渲染这一块', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 14, toolName: 'create_event', conversationId: null, resultType: 'event', resultId: 101, argsHash: 'h', createdAt: '2026-09-28', targetExists: true, targetSoftDeleted: false, targetTitle: '周会', status: 'executed', revokeClass: 'local_compensate', revocable: true },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).not.toContain('写没有登记')
  })

  it('反向对照：已确认过的争议**不再**显示确认钮（且不显示认领钮）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 12, toolName: 'create_project_with_tasks', conversationId: null, resultType: 'pm_project', resultId: 3, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '项目', status: 'executed', revokeClass: 'local_compensate', revocable: false, disputed: true, dispute: { declared: [], stored: [], onlyDeclared: [], onlyStored: [], decidedAt: '2026-09-01T00:00:00Z', acknowledgedAt: '2026-09-02T00:00:00Z', acknowledgedBy: '7' } },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('.app-table-stub .el-button--info').exists()).toBe(false)
    expect(wrapper.find('.app-table-stub .el-button--warning').exists()).toBe(false)
  })

  /**
   * REV-1: a disputed group's status is not the green "active" chip — when the two ledgers disagree,
   * a green OK reads the disagreement as "all fine". This asserts the reader's primary reading, not
   * the existence of a branch.
   *
   * REV-1：争议组的「状态」不是 green 的「进行中」——两本账在打架时，绿色的 OK 是把
   * 「声明与持有不一致」读成了「一切正常」。这条测的是**读者看到的主读数**，不是分支存在。
   */
  it('未确认的争议 → 状态列读作「有争议」，而不是绿色的「进行中」', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 15, toolName: 'create_project_with_tasks', conversationId: null, resultType: 'pm_project', resultId: 3, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '项目', status: 'executed', revokeClass: 'local_compensate', revocable: false, disputed: true, dispute: { declared: [], stored: [], onlyDeclared: [], onlyStored: [], decidedAt: '2026-09-01T00:00:00Z' } },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    const status = wrapper.find('.row-stub .cell-status').text()
    expect(status).toContain('有争议')
    expect(status).not.toContain('进行中')
  })

  /**
   * ARC-6: acknowledging does not erase the dispute — it only records that a human looked and
   * accepted the evidence. The dispute must stay visible afterwards, naming who acknowledged it and when.
   *
   * ARC-6：确认不是「争议消失了」，只是「有人看过并接受了证据」。确认后必须仍然看得见，
   * 且要说清是谁、何时确认的。
   */
  it('已确认的争议 → 状态列仍显示该争议（谁在何时确认，证据保留）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 1,
      page: 1,
      limit: 20,
      items: [
        { id: 16, toolName: 'create_project_with_tasks', conversationId: null, resultType: 'pm_project', resultId: 3, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '项目', status: 'executed', revokeClass: 'local_compensate', revocable: false, disputed: false, dispute: { declared: [], stored: [], onlyDeclared: [], onlyStored: [], decidedAt: '2026-09-01T00:00:00Z', acknowledgedAt: '2026-09-02T00:00:00Z', acknowledgedBy: '7' } },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    const status = wrapper.find('.row-stub .cell-status').text()
    expect(status).toContain('有争议')
    expect(status).toContain('已确认')
    expect(status).not.toContain('进行中')
  })

  /**
   * REV-2 refinement: one "external revoke pending" splits into two windows — "may never have
   * arrived" and "arrived, no answer" are different uncertainties. They used to render as the same
   * sentence on the row (visually indistinguishable); this asserts the two values produce different readings.
   *
   * REV-2 细化：同一条「外部撤销中」再分两窗——「可能没到达」与「到达了但没回音」是两种不确定性。
   * 它们此前在行上渲染成同一句话（外观不可分），这条测的是**两种取值产生不同读数**。
   */
  it('revokeWindow 的两个取值在行上产生可区分的读数（unacknowledged ≠ awaiting_target）', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({
      total: 2,
      page: 1,
      limit: 20,
      items: [
        { id: 17, toolName: 'proxy_send', conversationId: null, resultType: 'proxy_call', resultId: 7, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '外部写 A', status: 'revoking_external', revokeClass: 'governed_external', revocable: false, revokeStatus: 'compensating', revokeWindow: 'unacknowledged' },
        { id: 18, toolName: 'proxy_send', conversationId: null, resultType: 'proxy_call', resultId: 8, argsHash: 'h', createdAt: '2026-09-01', targetExists: true, targetSoftDeleted: false, targetTitle: '外部写 B', status: 'revoking_external', revokeClass: 'governed_external', revocable: false, revokeStatus: 'compensating', revokeWindow: 'awaiting_target' },
      ],
    })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.row-stub')
    expect(rows).toHaveLength(2)
    const unacknowledged = rows[0].text()
    const awaitingTarget = rows[1].text()
    expect(unacknowledged).toContain('可能未到达外部系统')
    expect(awaitingTarget).toContain('已到达，外部系统尚无终态')
    expect(unacknowledged).not.toBe(awaitingTarget)
  })

  /**
   * R-4: the release dialog is bound to the reading the screen showed. The dialog states that reading,
   * the request carries it (`decisionState` + newest lookup id), and a `stale_view` answer is reported
   * as its own ending — neither "failed" nor "released".
   *
   * R-4：释放对话框绑定在屏幕当时显示的读数上。对话框把它写出来，请求把它带上（`decisionState` +
   * 最近一次读数 id），而 `stale_view` 的回答按其自身含义提示 —— 既不是「失败」，也不是「已释放」。
   */
  it('R-4：释放对话框冻结并提交打开时所见的视图；stale_view 如实提示', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({
      ...emptyClaims,
      items: [
        {
          id: 11, userId: '7', toolName: 'proxy_send', argsHash: 'h', status: 'claimed',
          claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1,
          agentId: null, conversationId: null, runId: null, authorizationRef: null,
          decidedRole: 'admin', policyRevision: 'rev-9', decisionState: 'awaiting_decision',
          reconcilable: true,
          lastLookup: { id: 42, conclusion: 'unknown', reason: 'timeout', at: '2026-11-05T02:00:00Z', queryMethod: 'GET', queryPath: '/status/k', lookedUpBy: 'system:sweep', asUserId: '7', seq: 1, intervalSeconds: null },
        },
      ],
      total: 1,
    })
    releaseMock.mockResolvedValue({ outcome: 'stale_view', claimId: 11, toolName: 'proxy_send', status: 'claimed', decisionState: 'open', auditRowId: 99 })

    const wrapper = mountViewAttached()
    await flushPromises()
    await wrapper.find('.in-flight-claims .row-stub .release-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    // 对话框写明冻结的读数：处置 + 最近一次目标查询（含 id）。
    const opened = document.body.textContent ?? ''
    expect(opened).toContain('本次释放绑定你打开时所见的读数')
    expect(opened).toContain('待裁')
    expect(opened).toContain('#42')

    // 只在**这个**释放对话框里找输入框与按钮：body 里还留着前面用例传送出来的对话框。
    const dialog = Array.from(document.querySelectorAll('.el-dialog')).find((d) =>
      (d.textContent ?? '').includes('本次释放绑定你打开时所见的读数'),
    ) as HTMLElement | undefined
    expect(dialog).toBeTruthy()

    // 填说明并提交。
    const textarea = dialog!.querySelector('textarea') as HTMLTextAreaElement
    textarea.value = '按屏幕上看到的行释放'
    textarea.dispatchEvent(new Event('input'))
    await flushPromises()
    const submit = Array.from(dialog!.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === '释放',
    ) as HTMLButtonElement
    expect(submit).toBeTruthy()
    expect(submit.disabled).toBe(false)
    submit.click()
    await flushPromises()

    // 提交的是打开对话框时那一行的读数，不是提交时重读的值。
    expect(releaseMock).toHaveBeenCalledWith(11, {
      note: '按屏幕上看到的行释放',
      view: { decisionState: 'awaiting_decision', lastLookupId: 42 },
    })
    // stale_view 有自己的提示：没成立、拒绝已在审计链上 —— 不说「失败」，更不说「已释放」。
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining('视图已过期'))
    expect(successMock).not.toHaveBeenCalled()
  })

  /**
   * R-14: the in-flight row states the relation, the restriction, the participant and the two
   * authorisations apart. "Nobody holds it" is written out — `held: false` is a reading, not a blank.
   * Investigation and redo are read separately, and a redo stays refused while the key is occupied.
   *
   * R-14：在途行把关系、限制、参与者与两种授权分开陈述。「无人持有」明写出来 —— `held:false` 是
   * 读数，不是空白。调查与重做分开读；键被占住时重做仍是拒绝。
   */
  it('R-14：行分开显示关系 / 限制 / 归属 / 授权；无人持有明写', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [r14Claim(51)], total: 1 })

    const wrapper = mountView()
    await flushPromises()

    const row = wrapper.findAll('.in-flight-claims .row-stub')[0]
    expect(row.find('.cell-relation').text()).toContain('未结')
    expect(row.find('.cell-relation').text()).toContain('待裁')
    expect(row.find('.cell-restriction').text()).toContain('键占用中')
    expect(row.find('.cell-restriction').text()).toContain('不允许重做')
    // 无人持有是一句读数，不是空格子
    const ownership = row.find('.cell-ownership')
    expect(ownership.text()).toContain('无人持有')
    expect(ownership.text().trim()).not.toBe('')
    // 调查权与重做权分两行读：有调查权，但没有重做权
    const authLines = row.findAll('.cell-authorizations div')
    expect(authLines).toHaveLength(2)
    expect(authLines[0].text()).toContain('调查权')
    expect(authLines[0].text()).toContain('有')
    expect(authLines[1].text()).toContain('重做权')
    expect(authLines[1].text()).toContain('无')
  })

  /**
   * R-14: a held relation names the holder and the authority it grants; a payload from an older
   * server has no R-14 segments at all, and each is rendered as "—" rather than as "nobody holds it".
   *
   * R-14：有人持有时点名持有者与所授予的权力；旧服务端载荷没有 R-14 各段，渲染成「—」，
   * 绝不冒充「无人持有」。
   */
  it('R-14：有人持有时点名持有者；旧载荷缺段渲染「—」', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    const held = r14Claim(61, {
      ownership: { held: true, ownerUserId: '9', ownerUsername: 'ops-9', since: '2026-11-05T02:00:00Z', authority: 'investigate' },
    })
    const legacy = {
      id: 62, userId: '7', toolName: 'proxy_send', argsHash: 'h62', status: 'claimed',
      claimedAt: '2026-11-05T01:00:00Z', ageMinutes: 90, stale: true, attempts: 1,
      agentId: null, conversationId: null, runId: null, authorizationRef: null,
      decidedRole: 'unknown', policyRevision: 'unknown', decisionState: 'open',
    }
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [held, legacy], total: 2 })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows[0].find('.cell-ownership').text()).toContain('ops-9')
    expect(rows[0].find('.cell-ownership').text()).toContain('调查权')
    expect(rows[0].find('.cell-ownership').text()).not.toContain('无人持有')
    // 旧载荷：四个段都渲染「—」，不是「无人持有」
    for (const cls of ['.cell-relation', '.cell-restriction', '.cell-ownership', '.cell-authorizations']) {
      expect(rows[1].find(cls).text()).toBe('—')
    }
  })

  /**
   * R-14: taking up succeeds, records investigation only, and reloads the row. The button is offered
   * only while the relation is unresolved and nobody holds it; a released row gets no take-up.
   *
   * R-14：接手成功后只记调查权，并重拉行。入口只在关系未结且无人持有时出现；已释放的行没有入口。
   */
  it('R-14：接手成功 → 提示只授予调查权并刷新；已释放行不给接手入口', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    const released = r14Claim(71, {
      status: 'released',
      decisionState: 'closed_unknown',
      relation: { unresolved: false, disposition: 'closed_unknown' },
      restriction: { keyOccupied: false, retryAllowed: true },
      authorizations: { investigate: true, redo: true },
    })
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [r14Claim(70), released], total: 2 })
    takeUpOwnershipMock.mockResolvedValue({
      outcome: 'taken_up', claimId: 70, toolName: 'proxy_send', eventId: 9,
      ownership: { held: true, ownerUserId: '1', ownerUsername: 'admin', since: '2026-11-05T03:00:00Z', authority: 'investigate' },
    })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows[0].find('.take-up-btn').exists()).toBe(true)
    expect(rows[0].find('.put-down-btn').exists()).toBe(false)
    // 已释放的行（未结=false）不给接手；它同样无人持有，但入口不该出现
    expect(rows[1].find('.take-up-btn').exists()).toBe(false)
    expect(rows[1].find('.put-down-btn').exists()).toBe(false)

    await rows[0].find('.take-up-btn').trigger('click')
    await flushPromises()

    expect(takeUpOwnershipMock).toHaveBeenCalledWith(70)
    expect(successMock).toHaveBeenCalledWith(expect.stringContaining('已接手'))
    // 成功后重拉同一视图（初次加载 + 刷新）
    expect(inFlightMock).toHaveBeenCalledTimes(2)
  })

  /**
   * R-14: `already_held` names the current holder instead of reporting a generic failure; it appends
   * nothing, so the row is not mistaken for a state change.
   *
   * R-14：`already_held` 点名现任持有者，不压成一句「失败」；它什么都没追加，行不会被误读成已变更。
   */
  it('R-14：接手被拒 already_held → 点名现任持有者', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [r14Claim(72)], total: 1 })
    takeUpOwnershipMock.mockResolvedValue({
      outcome: 'already_held', claimId: 72, toolName: 'proxy_send', eventId: null,
      ownership: { held: true, ownerUserId: '9', ownerUsername: 'ops-9', since: '2026-11-05T02:00:00Z', authority: 'investigate' },
    })

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('.take-up-btn').trigger('click')
    await flushPromises()

    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining('已有人持有：ops-9'))
    expect(successMock).not.toHaveBeenCalled()
  })

  /**
   * R-14: putting down succeeds and says nobody holds it now. With no holder the server refuses with
   * `not_held`, which is its own reading ("nothing to put down"), not a failure.
   *
   * R-14：放下成功后明说此刻无人持有。无人持有时服务端以 `not_held` 拒绝，那是它自己的读数
   *（「没有可放下的」），不是失败。
   */
  it('R-14：放下成功 → 明说无人持有；not_held 单独提示', async () => {
    toolsMock.mockResolvedValue([tool])
    effectsMock.mockResolvedValue({ total: 0, page: 1, limit: 20, items: [] })
    const held = r14Claim(81, {
      ownership: { held: true, ownerUserId: '9', ownerUsername: 'ops-9', since: '2026-11-05T02:00:00Z', authority: 'investigate' },
    })
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [held], total: 1 })
    putDownOwnershipMock.mockResolvedValue({
      outcome: 'put_down', claimId: 81, toolName: 'proxy_send', eventId: 10,
      ownership: { held: false, ownerUserId: null, ownerUsername: null, since: null, authority: null },
    })

    const wrapper = mountView()
    await flushPromises()

    const row = wrapper.findAll('.in-flight-claims .row-stub')[0]
    expect(row.find('.put-down-btn').exists()).toBe(true)
    expect(row.find('.take-up-btn').exists()).toBe(false)

    await row.find('.put-down-btn').trigger('click')
    await flushPromises()
    expect(putDownOwnershipMock).toHaveBeenCalledWith(81)
    expect(successMock).toHaveBeenCalledWith(expect.stringContaining('无人持有'))
    expect(inFlightMock).toHaveBeenCalledTimes(2)

    // 第二例：服务端报 not_held（例如别人先放下了）—— 只提示，不刷新成成功
    successMock.mockClear()
    warningMock.mockClear()
    putDownOwnershipMock.mockResolvedValue({
      outcome: 'not_held', claimId: 81, toolName: 'proxy_send', eventId: null,
      ownership: { held: false, ownerUserId: null, ownerUsername: null, since: null, authority: null },
    })
    await row.find('.put-down-btn').trigger('click')
    await flushPromises()
    expect(warningMock).toHaveBeenCalledWith(expect.stringContaining('无需放下'))
    expect(successMock).not.toHaveBeenCalled()
  })

  /**
   * R-14: the two actions are admin-only (the server judges `manage all`); the auditor reads the
   * segments but gets neither entry point.
   *
   * R-14：两个动作只给管理员（服务端判 `manage all`）；审计读者读得到四段，但两个入口都不出现。
   */
  it('R-14：审计读者看得到四段，但没有接手 / 放下入口', async () => {
    authState.isAdmin = false
    authState.isAuditor = true
    toolsMock.mockResolvedValue([tool])
    const held = r14Claim(91, {
      ownership: { held: true, ownerUserId: '9', ownerUsername: 'ops-9', since: '2026-11-05T02:00:00Z', authority: 'investigate' },
    })
    inFlightMock.mockResolvedValue({ ...emptyClaims, items: [r14Claim(90), held], total: 2 })

    const wrapper = mountView()
    await flushPromises()

    const rows = wrapper.findAll('.in-flight-claims .row-stub')
    expect(rows[0].find('.cell-ownership').text()).toContain('无人持有')
    expect(rows[1].find('.cell-ownership').text()).toContain('ops-9')
    expect(wrapper.find('.take-up-btn').exists()).toBe(false)
    expect(wrapper.find('.put-down-btn').exists()).toBe(false)
  })
})
