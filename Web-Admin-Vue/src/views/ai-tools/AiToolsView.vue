<!-- SPDX-License-Identifier: Apache-2.0 -->
<template>
  <div>
    <PageHeader :title="t('navAiTools')" />

    <!-- N-6 AI-23 内容安全配置（Settings ai_content_safety，实时生效） -->
    <el-card v-if="canEdit" shadow="never" class="mb-4">
      <template #header>
        <div class="d-flex align-center justify-space-between">
          <span>{{ t('contentSafetyTitle') }}</span>
          <div>
            <el-button text :disabled="savingSafety" @click="loadContentSafety()">
              <template #icon><AppIcon icon="mdi-restore" /></template>
              {{ t('resetPolicy') }}
            </el-button>
            <el-button type="primary" :loading="savingSafety" @click="onSaveContentSafety()">
              <template #icon><AppIcon icon="mdi-content-save" /></template>
              {{ t('savePolicy') }}
            </el-button>
          </div>
        </div>
      </template>
      <div class="d-flex align-center ga-2 mb-3">
        <el-switch v-model="contentSafety.enabled" />
        <span class="text-caption text-medium-emphasis">{{ t('contentSafetyHint') }}</span>
      </div>
      <div class="mb-3">
        <div class="text-caption font-weight-medium mb-1">{{ t('contentSensitiveWords') }}</div>
        <el-input v-model="contentSafety.sensitiveText" type="textarea" :rows="4" :placeholder="t('contentWordsPlaceholder')" />
      </div>
      <div>
        <div class="text-caption font-weight-medium mb-1">{{ t('contentJailbreakWords') }}</div>
        <el-input v-model="contentSafety.jailbreakText" type="textarea" :rows="3" :placeholder="t('contentWordsPlaceholder')" />
      </div>
    </el-card>

    <el-card shadow="never" class="mb-4">
      <template #header>{{ t('toolInventory') }}</template>
      <div v-if="tools.length">
        <el-row :gutter="16">
          <el-col v-for="tool in tools" :key="tool.name" :xs="24" :md="12" :lg="8">
            <el-card shadow="never" class="mb-4">
              <template #header>
                <div class="text-subtitle-1 d-flex align-center ga-2">
                  <AppIcon
                    :icon="tool.requiresConfirmation ? 'mdi-shield-check-outline' : 'mdi-wrench-outline'"
                    :color="tool.requiresConfirmation ? 'var(--el-color-warning)' : 'var(--el-color-primary)'"
                    size="18"
                  />
                  {{ tool.name }}
                  <el-tag v-if="tool.requiresConfirmation" size="small" type="warning" effect="light">{{ t('requiresConfirmation') }}</el-tag>
                  <el-tag v-if="tool.riskLevel" size="small" :type="riskTag(tool).type" effect="light">{{ tool.riskLevel }} · {{ riskTag(tool).label }}</el-tag>
                  <el-tag v-if="tool.revokeClass" size="small" :type="revokeClassTag(tool.revokeClass, t).type" effect="plain">{{ revokeClassTag(tool.revokeClass, t).label }}</el-tag>
                </div>
              </template>
              <div class="text-caption">
                <div class="text-medium-emphasis mb-1">{{ tool.description }}</div>
                <div v-if="tool.parameters.length">
                  <span class="font-weight-medium">{{ t('parameters') }}:</span>
                  {{ tool.parameters.map((p) => `${p.name}${p.required ? '*' : ''}`).join(', ') }}
                </div>
                <div v-if="tool.permissions?.adminOnly" class="text-error">{{ t('adminOnly') }}</div>
              </div>
            </el-card>
          </el-col>
        </el-row>
      </div>
      <div v-else class="text-medium-emphasis">{{ t('loading') }}</div>
    </el-card>

    <!-- AW-16：此刻哪些调用在途 —— 管理员与审计读者都读得到（服务端判 `read AuditLog`）。
         「在途」= 仍是 claimed；落定/释放后即从列表消失。参数只给摘要，不回显明文。 -->
    <PageHeader v-if="canReadClaims" :title="t('inFlightClaims')">
      <el-button @click="loadInFlight()">
        <template #icon><AppIcon icon="mdi-refresh" /></template>
        {{ t('refresh') }}
      </el-button>
    </PageHeader>

    <el-card v-if="canReadClaims" shadow="never" class="mb-4">
      <div class="d-flex ga-3 align-center">
        <el-input v-model="claimUserId" :placeholder="t('filterByUserId')" clearable style="max-width: 180px" />
        <el-input v-model="claimToolName" :placeholder="t('inFlightFilterByTool')" clearable style="max-width: 220px" />
        <!-- AW-16 F-64：默认读「未关闭」= 在途 + 待裁；已释放的行只有在明确选「已关闭」时才出现 -->
        <el-select v-model="claimDecision" style="max-width: 190px">
          <el-option value="in_flight" :label="t('inFlightDecisionLive')" />
          <el-option value="open" :label="t('inFlightDecisionOpen')" />
          <el-option value="awaiting_decision" :label="t('inFlightDecisionAwaiting')" />
          <el-option value="closed_unknown" :label="t('inFlightDecisionClosed')" />
          <el-option value="all" :label="t('inFlightDecisionAll')" />
        </el-select>
        <!-- R-5：按升级方向筛选 —— 读数陈旧只是「该再问」，决策超期才是「该由人裁」 -->
        <el-select v-model="claimEscalation" style="max-width: 170px">
          <el-option value="" :label="t('inFlightEscalationAll')" />
          <el-option value="reask" :label="t('inFlightEscalateReask')" />
          <el-option value="person" :label="t('inFlightEscalatePerson')" />
        </el-select>
        <el-checkbox v-model="claimStaleOnly">{{ t('inFlightOnlyStale') }}</el-checkbox>
        <!-- R-5：新鲜度筛选（与上面的升级方向筛选正交）—— 只看「最新读数已过重问点」的行 -->
        <el-checkbox v-model="claimReadingStaleOnly">{{ t('inFlightReadingStaleOnly') }}</el-checkbox>
        <el-button type="primary" @click="loadInFlight()">
          <template #icon><AppIcon icon="mdi-filter-variant" /></template>
          {{ t('filter') }}
        </el-button>
      </div>
      <div class="text-caption text-medium-emphasis mt-2">
        {{ t('inFlightHint', { scope: claimScopeLabel, threshold: claimThreshold }) }}
      </div>
      <!-- R-5：队列的主序是决策年龄；重问只刷新读数、不重排。两只钟都不释放占位。 -->
      <div class="text-caption text-medium-emphasis">
        {{ t('inFlightClocksHint', { bound: claimDecisionBound }) }}
      </div>
      <div class="text-caption text-medium-emphasis">
        {{ t('inFlightCount', { shown: visibleClaims.length, total: claimTotal }) }}
      </div>
    </el-card>

    <AppTable v-if="canReadClaims" class="in-flight-claims" :headers="claimHeaders" :items="visibleClaims" :loading="claimsLoading">
      <template #item.argsHash="{ item }"><code class="text-caption">{{ item.argsHash }}</code></template>
      <template #item.claimedAt="{ item }">{{ formatTime(item.claimedAt) }}</template>
      <template #item.ageMinutes="{ item }">{{ item.ageMinutes }} {{ t('inFlightMinutes') }}</template>
      <template #item.stale="{ item }">
        <el-tag v-if="item.stale" size="small" type="warning" effect="light">{{ t('inFlightStale') }}</el-tag>
        <span v-else class="text-caption text-medium-emphasis">{{ t('inFlightRunning') }}</span>
      </template>
      <!-- R-5：两只钟。决策年龄是主序、也是稳定的那只（重问不移动它）；读数新鲜度是筛选与徽标。
           两者都不释放占位 —— 这里只显示「该再问」或「该由人裁」。 -->
      <template #item.clocks="{ item }">
        <template v-if="item.decisionPendingSince || item.readingStale">
          <div v-if="item.decisionPendingSince" class="text-caption">
            {{ t('inFlightDecisionClock', { at: formatTime(item.decisionPendingSince), age: item.decisionAgeMinutes ?? 0 }) }}
            <el-tag v-if="item.decisionOverdue" size="small" type="danger" effect="light" class="escalate-person">
              {{ t('inFlightEscalatePerson') }}
            </el-tag>
          </div>
          <div v-if="item.readingStale" class="text-caption text-warning">
            {{ t('inFlightReadingClock', { at: formatTime(item.readingStaleSince ?? '') }) }}
            <el-tag size="small" type="warning" effect="light" class="escalate-reask">
              {{ t('inFlightEscalateReask') }}
            </el-tag>
          </div>
          <div v-else-if="item.decisionPendingSince" class="text-caption text-medium-emphasis">
            {{ t('inFlightReadingFresh') }}
          </div>
        </template>
        <span v-else class="text-medium-emphasis">—</span>
      </template>
      <!-- R-13：资格 —— 行的「仍在持有」读自最近一次记录在案的继续，而不是「行还没变」；
           越限时另说那一刻是哪份资格撑着（没有则明说没有）。缺字段 = 旧服务端载荷，渲染「—」，
           绝不冒充「无资格记录」。 -->
      <template #item.qualification="{ item }">
        <span v-if="!item.qualification" class="text-medium-emphasis">—</span>
        <template v-else>
          <div v-if="item.qualification.latest" class="text-caption">
            {{ t('inFlightQualificationLine', {
              kind: item.qualification.latest.kind === 'reask-unknown'
                ? t('inFlightQualificationKindReask')
                : t('inFlightQualificationKindWeak'),
              by: item.qualification.latest.by,
              attempt: item.qualification.latest.attempt,
              basis: item.qualification.latest.basis,
            }) }}
          </div>
          <el-tag v-if="item.qualification.latest && item.qualification.fresh" size="small" type="success" effect="light">
            {{ t('inFlightQualificationFresh', { until: formatTime(item.qualification.freshUntil ?? '') }) }}
          </el-tag>
          <el-tag v-else-if="item.qualification.latest" size="small" type="warning" effect="light">
            {{ t('inFlightQualificationLapsed', { until: formatTime(item.qualification.freshUntil ?? '') }) }}
          </el-tag>
          <span v-else class="text-caption text-medium-emphasis">{{ t('inFlightQualificationNone') }}</span>
          <div v-if="item.qualification.escalation.restedOn" class="text-caption">
            {{ item.qualification.escalation.restedOn.fresh
              ? t('inFlightEscalationBasisFresh', { id: item.qualification.escalation.restedOn.lookupId })
              : t('inFlightEscalationBasisLapsed', { id: item.qualification.escalation.restedOn.lookupId }) }}
          </div>
          <div v-else-if="item.qualification.escalation.at" class="text-caption text-error">
            {{ t('inFlightEscalationBasisNone') }}
          </div>
        </template>
      </template>
      <!-- AW-16 F-64：治理处置 —— 「待裁」不是失败，「已关闭」也不是成功：两者都还是未知 -->
      <template #item.decisionState="{ item }">
        <el-tag v-if="item.decisionState === 'awaiting_decision'" size="small" type="warning" effect="dark">
          {{ t('inFlightDecisionAwaiting') }}
        </el-tag>
        <el-tag v-else-if="item.decisionState === 'closed_unknown'" size="small" type="info" effect="plain">
          {{ t('inFlightDecisionClosed') }}
        </el-tag>
        <span v-else class="text-caption text-medium-emphasis">{{ t('inFlightDecisionOpen') }}</span>
      </template>
      <!-- R-14: the three lifecycles, stated apart, plus the two authorisations — relation
           (unresolved / disposition), restriction (key occupied / redo allowed), participant
           (ownership; "nobody holds it" is said, not left blank), authorisations (investigate and redo
           read separately; ownership never grants a redo). An absent segment = an older server
           payload, rendered as "—", never guessed.
           R-14：三条生命周期分开陈述，外加两种授权。关系（未结 / 处置）、限制（键占用 / 可否重做）、
           参与者（归属；无人持有明说，不渲染成空值）、授权（调查与重做分列，归属从不授予重做）。
           缺段 = 旧服务端载荷，渲染「—」，绝不猜。 -->
      <template #item.relation="{ item }">
        <span v-if="!item.relation" class="text-medium-emphasis">—</span>
        <template v-else>
          <div class="text-caption">
            {{ item.relation.unresolved ? t('inFlightRelationUnresolved') : t('inFlightRelationResolved') }}
          </div>
          <div class="text-caption text-medium-emphasis">{{ decisionStateLabel(item.relation.disposition) }}</div>
        </template>
      </template>
      <template #item.restriction="{ item }">
        <span v-if="!item.restriction" class="text-medium-emphasis">—</span>
        <template v-else>
          <div class="text-caption">
            {{ item.restriction.keyOccupied ? t('inFlightKeyOccupied') : t('inFlightKeyFree') }}
          </div>
          <div class="text-caption text-medium-emphasis">
            {{ item.restriction.retryAllowed ? t('inFlightRedoAllowed') : t('inFlightRedoDenied') }}
          </div>
        </template>
      </template>
      <template #item.ownership="{ item }">
        <span v-if="!item.ownership" class="text-medium-emphasis">—</span>
        <template v-else-if="item.ownership.held">
          <div class="text-caption">
            {{ t('inFlightOwnershipHeld', {
              who: item.ownership.ownerUsername || item.ownership.ownerUserId || '-',
              at: formatTime(item.ownership.since ?? ''),
            }) }}
          </div>
          <el-tag v-if="item.ownership.authority === 'investigate'" size="small" type="success" effect="light">
            {{ t('inFlightAuthInvestigate') }}
          </el-tag>
        </template>
        <span v-else class="text-caption text-medium-emphasis ownership-none">{{ t('inFlightOwnershipNone') }}</span>
      </template>
      <template #item.authorizations="{ item }">
        <span v-if="!item.authorizations" class="text-medium-emphasis">—</span>
        <template v-else>
          <div class="text-caption">
            {{ t('inFlightAuthInvestigate') }}:
            {{ item.authorizations.investigate ? t('inFlightAuthGranted') : t('inFlightAuthAbsent') }}
          </div>
          <div class="text-caption">
            {{ t('inFlightAuthRedo') }}:
            {{ item.authorizations.redo ? t('inFlightAuthGranted') : t('inFlightAuthAbsent') }}
          </div>
        </template>
      </template>
      <!-- AW-15 两列：缺读由服务端报 `unknown`，前端不重算、不回填 -->
      <template #item.decidedRole="{ item }">
        <span class="text-caption">{{ item.decidedRole }}</span>
      </template>
      <template #item.policyRevision="{ item }">
        <span class="text-caption">{{ item.policyRevision }}</span>
      </template>
      <!-- AW-17：目标状态读数。「从没问过」如实写「未查询」——它绝不能读成「已执行」；
           无结论的查询是**警示**，不是成功。 -->
      <template #item.targetStatus="{ item }">
        <template v-if="item.lastLookup">
          <el-tag size="small" effect="light" :type="lookupTagType(item.lastLookup)">
            {{ lookupLabel(item.lastLookup) }}
          </el-tag>
          <div class="text-caption text-medium-emphasis">{{ formatTime(item.lastLookup.at) }}</div>
          <!-- R-1：种类随行显示；`unknown` 是「未记录」，不是第四种答案 -->
          <div class="text-caption text-medium-emphasis">{{ lookupBasisLabel(item.lastLookup.basis) }}</div>
          <div v-if="item.lastLookup.reason" class="text-caption text-warning">
            {{ lookupReasonLabel(item.lastLookup.reason) }}
          </div>
        </template>
        <span v-else class="text-caption text-medium-emphasis">{{ t('statusNotLookedUp') }}</span>
      </template>
      <template #item.actions="{ item }">
        <el-button
          v-if="canRelease(item)"
          text
          size="small"
          type="warning"
          class="release-btn"
          :title="t('inFlightRelease')"
          @click="openRelease(item)"
        >
          <AppIcon icon="mdi-lock-open-variant-outline" />
        </el-button>
        <span v-else-if="item.decisionState === 'closed_unknown'" class="text-medium-emphasis text-caption">
          {{ t('inFlightDecisionClosedHint') }}
        </span>
        <span v-else class="text-medium-emphasis text-caption">—</span>
        <!-- 查询是一次写侧治理动作（服务端 `manage all`），故审计读者只读不点 -->
        <el-button
          v-if="canEdit && item.stale && item.reconcilable"
          text
          size="small"
          type="primary"
          class="reconcile-btn"
          :loading="reconcilingId === item.id"
          :title="t('reconcileTargetStatus')"
          @click="onReconcile(item)"
        >
          <AppIcon icon="mdi-magnify-scan" />
        </el-button>
        <span
          v-else-if="item.stale && !item.reconcilable"
          class="text-caption text-medium-emphasis"
          :title="t('targetStatusUnavailable')"
        >{{ t('targetStatusUnavailableShort') }}</span>
        <el-button text size="small" class="lookup-history-btn" :title="t('lookupHistory')" @click="openLookupHistory(item)">
          <AppIcon icon="mdi-history" />
        </el-button>
        <!-- R-14: take-up / put-down — moves only the participant, never the relation or restriction;
             a take-up grants investigation only.
             R-14：接手 / 放下 —— 只移动参与者，不改关系与限制；接手只授予调查权 -->
        <el-button
          v-if="canTakeUp(item)"
          text
          size="small"
          type="primary"
          class="take-up-btn"
          :loading="ownershipPendingId === item.id"
          :title="t('inFlightTakeUp')"
          @click="onTakeUp(item)"
        >
          <AppIcon icon="mdi-account-plus-outline" />
        </el-button>
        <el-button
          v-if="canPutDown(item)"
          text
          size="small"
          type="info"
          class="put-down-btn"
          :loading="ownershipPendingId === item.id"
          :title="t('inFlightPutDown')"
          @click="onPutDown(item)"
        >
          <AppIcon icon="mdi-account-minus-outline" />
        </el-button>
      </template>
    </AppTable>

    <PageHeader v-if="canEdit" :title="t('toolEffects')">
      <el-button @click="loadEffects()">
        <template #icon><AppIcon icon="mdi-refresh" /></template>
        {{ t('refresh') }}
      </el-button>
    </PageHeader>

    <el-card v-if="canEdit" shadow="never" class="mb-4">
      <div class="d-flex ga-3 align-center">
        <el-input v-model="effectUserId" :label="t('filterByUserId')" type="number" style="max-width: 180px" />
        <el-button type="primary" @click="loadEffects(1)">
          <template #icon><AppIcon icon="mdi-filter-variant" /></template>
          {{ t('filter') }}
        </el-button>
      </div>
    </el-card>

    <AppTable v-if="canEdit" class="effects-ledger" :headers="effectHeaders" :items="effects" :loading="effectsLoading" :total="effectTotal" :items-per-page="limit">
      <template #item.resultType="{ item }">
        <StatusChip :status="item.resultType" :label-map="resultTypeMap" />
      </template>
      <template #item.createdAt="{ item }">{{ formatTime(item.createdAt) }}</template>
      <template #item.targetTitle="{ item }">
        <div>{{ item.targetTitle || '-' }}</div>
        <!-- REV-11 / REV-7：两件此前读不出来的事，现在由该行自己回答 -->
        <div class="text-caption text-medium-emphasis">
          <span v-if="item.ownerUserId">{{ t('ownerUserId') }}: {{ item.ownerUserId }}</span>
          <span v-if="item.agentId"> · {{ t('agentId') }}: {{ item.agentId }}</span>
          <!-- REV-11：已认领就写明谁接手了；未认领且滞留则由操作列的认领钮承载 -->
          <span v-if="item.revokeClaimedBy"> · {{ t('claimedBy') }}: {{ item.revokeClaimedBy }}</span>
        </div>
        <!-- REV-6/REV-13：身份缺「变更」那半 —— 四种成因不等价，故障那两种不该被读成设计 -->
        <div v-if="item.identityIncomplete" class="text-caption text-warning">
          {{ t('identityIncomplete') }}
          <span v-if="item.identityIncompleteReason">· {{ item.identityIncompleteReason }}</span>
          <span v-else>· {{ t('identityReasonUnknown') }}</span>
        </div>
        <!-- REV-10：本次调用写了、账上却没有的行 —— **写时**就看得见，不必等撤销时才发现 -->
        <div v-if="item.undeclaredWrites?.length" class="text-caption text-error">
          {{ t('undeclaredWrites', { n: item.undeclaredWrites.length }) }}:
          {{ undeclaredLabel(item) }}
        </div>
      </template>
      <template #item.fieldDiff="{ item }">
        <el-button v-if="item.afterSnapshot" text size="small" type="primary" @click="showDiff(item)">
          {{ diffCount(item) }} {{ t('diffFields') }}
        </el-button>
        <span v-else class="text-medium-emphasis">—</span>
      </template>
      <template #item.status="{ item }">
        <!-- REV-1: when the group's declaration and its held rows disagree, the primary reading must
             not be the green "active" chip — reading a bookkeeping disagreement as "all fine" is
             exactly what this prevents.
             REV-1：该组的「声明」与「持有」在打架时，主读数不得是绿色的「进行中」——
             把两本账不一致读成「一切正常」，正是这条要挡的。 -->
        <StatusChip v-if="item.disputed" status="disputed" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
        <!-- ARC-6: acknowledging means "a human looked and accepted the evidence", not "the
             disagreement went away" — so it is still not green, and it says who acknowledged when.
             ARC-6：确认 = 「有人看过并接受了证据」，不是「不一致消失了」——仍不是绿色，且注明谁在何时确认 -->
        <template v-else-if="item.dispute?.acknowledgedAt">
          <StatusChip status="disputedAck" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
          <div class="text-caption text-medium-emphasis mt-1">
            {{ t('effectDisputedAcknowledged', { by: item.dispute.acknowledgedBy || '-', at: formatTime(item.dispute.acknowledgedAt) }) }}
          </div>
        </template>
        <!-- KB-6 据档位诚实渲染：none 不承诺可撤；governed_external 撤销后显示"已请求补偿/结果未知"而非已撤销 -->
        <StatusChip v-else-if="item.status === 'revoked'" status="cancelled" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
        <StatusChip v-else-if="item.status === 'revoking_external'" status="revoking" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
        <StatusChip v-else-if="item.status === 'revoke_failed'" status="error" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
        <StatusChip v-else status="ok" :label-map="effectStatusMap" :color-map="effectStatusColorMap" />
        <!-- REV-2 refinement: "external revoke pending" splits into two windows — may never have
             reached the target vs. reached it and heard nothing back.
             REV-2 细化：「外部撤销中」再分两窗——可能根本没到达 vs 到达了但没回音 -->
        <div
          v-if="item.revokeWindow"
          class="text-caption mt-1"
          :class="item.revokeWindow === 'unacknowledged' ? 'text-warning' : 'text-medium-emphasis'"
        >
          <span class="font-weight-medium">{{ t('revokeWindowLabel') }}:</span>
          {{ revokeWindowLabel(item.revokeWindow) }}
        </div>
      </template>
      <template #item.actions="{ item }">
        <el-button
          v-if="canRevoke(item)"
          text
          size="small"
          type="danger"
          :title="t('revokeEffect')"
          @click="confirmRevoke(item)"
        >
          <AppIcon icon="mdi-undo-variant" />
        </el-button>
        <span v-else-if="item.status === 'revoking_external'" class="text-medium-emphasis text-caption">{{ t('revokingExternalHint') }}</span>
        <span v-else-if="item.status === 'revoke_failed'" class="text-error text-caption">{{ t('revokeFailed') }}</span>
        <span v-else class="text-medium-emphasis text-caption">—</span>
        <!-- REV-11：滞留且无人接手 ⇒ 可认领。这是**派生**读数（服务端给），不是前端自己算的 -->
        <el-button
          v-if="item.revokeNeedsClaim"
          text
          size="small"
          type="warning"
          :title="t('claimEffect')"
          @click="onClaim(item)"
        >
          <AppIcon icon="mdi-account-arrow-right-outline" />
        </el-button>
        <!-- ARC-6：有争议且**尚未确认** ⇒ 可确认（解除「未了结」，证据仍留） -->
        <el-button
          v-if="item.disputed && !item.dispute?.acknowledgedAt"
          text
          size="small"
          type="info"
          :title="t('acknowledgeDispute')"
          @click="onAcknowledgeDispute(item)"
        >
          <AppIcon icon="mdi-flag-checkered" />
        </el-button>
      </template>
    </AppTable>

    <AppPagination v-if="canEdit" :page="effectPage" :limit="limit" :total="effectTotal" :loading="effectsLoading" @update:page="loadEffects" />

    <ConfirmDialog
      v-if="canEdit"
      v-model="showRevoke"
      :title="t('revokeEffect')"
      :content="t('revokeEffectConfirm', { title: pending?.targetTitle || `#${pending?.resultId}` })"
      @confirm="onRevoke"
    />

    <!-- E-1 字段级变更审计：副作用目标记录 before/after diff -->
    <el-dialog v-if="canEdit" v-model="showDiffDialog" :title="t('fieldChange')" width="600px">
      <FieldDiff v-if="diffTarget" :before="diffTarget.beforeSnapshot" :after="diffTarget.afterSnapshot" />
    </el-dialog>

    <!-- AW-16 F-63：释放滞留占位 —— 必须写说明；释放只关闭「处理」，不改结论，也不会允许静默重试 -->
    <el-dialog v-if="canEdit" v-model="showRelease" :title="t('inFlightReleaseTitle')" width="560px">
      <div class="text-caption text-medium-emphasis mb-3">
        {{ t('inFlightReleaseHint', { tool: releaseTarget?.toolName || '-', id: releaseTarget?.id ?? '-' }) }}
      </div>
      <!-- R-4：写明这次释放绑定的是打开时所见的读数 —— 账本若此后变动，服务端会拒绝并留下记录 -->
      <div class="text-caption text-medium-emphasis mb-3">
        {{
          t('inFlightReleaseViewHint', {
            disposition: releaseViewDisposition,
            lookup: releaseViewLookup,
          })
        }}
      </div>
      <el-input v-model="releaseNote" type="textarea" :rows="3" :placeholder="t('inFlightReleaseNotePlaceholder')" />
      <div v-if="releaseNote.trim().length < 8" class="text-caption text-error mt-1">
        {{ t('inFlightReleaseNoteTooShort') }}
      </div>
      <el-input v-model="releaseEvidence" class="mt-3" :placeholder="t('inFlightReleaseEvidencePlaceholder')" />
      <template #footer>
        <el-button @click="showRelease = false">{{ t('cancel') }}</el-button>
        <el-button
          type="warning"
          :loading="releasing"
          :disabled="releaseNote.trim().length < 8"
          @click="onRelease"
        >
          {{ t('inFlightRelease') }}
        </el-button>
      </template>
    </el-dialog>

    <!-- AW-17：查询历史（只读证据）——「问过什么、回来的是什么」，最近的在前 -->
    <el-dialog v-model="showLookupHistory" :title="t('lookupHistory')" width="720px">
      <div class="text-caption text-medium-emphasis mb-2">
        {{ t('lookupHistoryHint', { tool: lookupHistoryClaim?.toolName ?? '' }) }}
      </div>
      <!-- R-2: the server's coverage statement, computed when the response is built — the stretch before
           the first reading was not observed, and an empty history has observed nothing.
           R-2：覆盖声明（服务端读时现算）—— 首问之前那段没有观测，空历史则全部未观测 -->
      <div v-if="lookupCoverage" class="text-caption mb-2">
        {{ lookupCoverageText(lookupCoverage) }}
      </div>
      <div v-if="lookupHistory.length" class="text-caption mb-2">
        <span class="text-medium-emphasis">{{ t('lookupWriteGap') }}</span>
        <span>{{ formatGap(lookupFirstGap) }}</span>
        <span class="text-medium-emphasis"> · {{ formatTime(lookupClaimedAt ?? '') }}</span>
      </div>
      <div v-if="lookupHistory.length" class="text-caption text-medium-emphasis mb-2">
        {{ t('lookupPairHint') }}
      </div>
      <!-- R-1：种类是「答案基于什么」，不是可信度等级；当前状态读数说不了「从未被接受」 -->
      <div v-if="lookupHistory.length" class="text-caption text-medium-emphasis mb-2">
        {{ t('lookupBasisHint') }}
      </div>
      <el-table v-if="lookupHistory.length" :data="lookupHistory" size="small">
        <el-table-column :label="t('lookupSeq')" width="70">
          <template #default="{ row }">#{{ row.seq }}</template>
        </el-table-column>
        <el-table-column :label="t('lookupAt')">
          <template #default="{ row }">{{ formatTime(row.at) }}</template>
        </el-table-column>
        <el-table-column :label="t('statusCol')">
          <template #default="{ row }">
            <el-tag size="small" effect="light" :type="lookupTagType(row)">{{ lookupLabel(row) }}</el-tag>
            <div v-if="row.reason" class="text-caption text-warning">{{ lookupReasonLabel(row.reason) }}</div>
          </template>
        </el-table-column>
        <el-table-column :label="t('lookupBasisCol')" width="150">
          <template #default="{ row }">
            <span class="text-caption">{{ lookupBasisLabel(row.basis) }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('lookupInterval')" width="110">
          <template #default="{ row }">{{ formatGap(row.intervalSeconds) }}</template>
        </el-table-column>
        <el-table-column prop="lookedUpBy" :label="t('lookupBy')" width="110" />
        <el-table-column prop="queryPath" :label="t('lookupPath')" />
      </el-table>
      <div v-else class="text-caption text-medium-emphasis">{{ t('statusNotLookedUp') }}</div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/PageHeader.vue'
import AppTable from '@/components/AppTable.vue'
import AppPagination from '@/components/AppPagination.vue'
import StatusChip from '@/components/StatusChip.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import FieldDiff from '@/components/FieldDiff.vue'
import { useSnackbarStore } from '@/stores/snackbar'
import { useAuthStore } from '@/stores/auth'
import { aiToolsApi } from '@/api/aiTools'
import { settingsApi } from '@/api/settings'
import { formatTime } from '@/utils/format'
import { revokeClassTag } from '@/utils/revokeClass'
import type {
  AdminAiTool,
  ClaimLookupCoverage,
  ClaimOwnership,
  InFlightClaim,
  TargetStatusLookup,
  TargetStatusLookupPositioned,
  ToolEffect,
} from '@/types/admin'

const { t } = useI18n()
const snackbar = useSnackbarStore()
const auth = useAuthStore()
// AW-2: the auditor reads the tool inventory; the content-safety editor and the effects ledger are
// admin-only on the server, so they do not render for it (an entry that 403s is worse than none).
//
// AW-16: the in-flight claim read is open to the auditor too (server judges `read AuditLog`), so that
// section renders for `isAdmin || isAuditor` — the one part of this page it can actually read.
//
// AW-2：审计读者只读工具清单；内容安全编辑与副作用账本在服务端仍只给管理员，故对它不渲染。
//
// AW-16：在途占位查询对审计读者也开放（服务端判 `read AuditLog`），故那一节对 `isAdmin || isAuditor`
// 渲染 —— 这是本页它真正读得到的那一部分。
const canEdit = computed(() => auth.isAdmin)
const canReadClaims = computed(() => auth.isAdmin || auth.isAuditor)

const tools = ref<AdminAiTool[]>([])
const effects = ref<ToolEffect[]>([])
const effectTotal = ref(0)
const effectPage = ref(1)
const limit = 20
const effectsLoading = ref(false)
const effectUserId = ref<number | undefined>(undefined)

// AW-16：在途调用（服务端只回工具名与 args_hash；参数明文不在返回里，前端也无从显示）
const claims = ref<InFlightClaim[]>([])
const claimsLoading = ref(false)
const claimTotal = ref(0)
const claimThreshold = ref(60)
// R-5：判「决策超期」的决策上限（分钟），随页带出 —— 屏幕显示的就是服务端在用的那个数。
const claimDecisionBound = ref(1440)
const claimScope = ref<'all' | 'org' | 'own'>('all')
const claimUserId = ref('')
const claimToolName = ref('')
const claimStaleOnly = ref(false)
// AW-16 F-64：默认「未关闭」= 在途 + 待裁。已释放的行只在明确选择「已关闭」时出现。
const claimDecision = ref<'in_flight' | 'open' | 'awaiting_decision' | 'closed_unknown' | 'all'>(
  'in_flight',
)
// R-5：按升级方向筛选，筛选对象是当前这一页（服务端仍按决策年龄给序）。
const claimEscalation = ref<'' | 'reask' | 'person'>('')
// R-5：新鲜度筛选 —— 与升级方向正交（一条行可以既读数陈旧、又决策超期）。
const claimReadingStaleOnly = ref(false)
const visibleClaims = computed(() =>
  claims.value
    .filter((c) => !claimEscalation.value || c.escalation === claimEscalation.value)
    .filter((c) => !claimReadingStaleOnly.value || c.readingStale),
)
const claimScopeLabel = computed(() =>
  claimScope.value === 'org'
    ? t('inFlightScopeOrg')
    : claimScope.value === 'own'
      ? t('inFlightScopeOwn')
      : t('inFlightScopeAll'),
)
const claimHeaders = computed(() => [
  { key: 'toolName', title: t('tool') },
  { key: 'userId', title: t('inFlightUserId') },
  { key: 'argsHash', title: 'args_hash' },
  { key: 'claimedAt', title: t('inFlightClaimedAt') },
  { key: 'ageMinutes', title: t('inFlightAge') },
  { key: 'attempts', title: t('inFlightAttempts') },
  { key: 'stale', title: t('statusCol') },
  { key: 'decisionState', title: t('inFlightDecision') },
  { key: 'relation', title: t('inFlightRelation') },
  { key: 'restriction', title: t('inFlightRestriction') },
  { key: 'ownership', title: t('inFlightOwnership') },
  { key: 'authorizations', title: t('inFlightAuthorizations') },
  { key: 'decidedRole', title: t('inFlightDecidedRole') },
  { key: 'policyRevision', title: t('inFlightPolicyRevision') },
  { key: 'targetStatus', title: t('targetStatusCol') },
  { key: 'clocks', title: t('inFlightClocks') },
  { key: 'qualification', title: t('inFlightQualification') },
  { key: 'actions', title: t('actionCol') },
])

/**
 * A release is offered only for a stale, not-yet-closed hold, and only to an admin. The staleness
 * cut is the server's reading (`stale`); the front end only decides whether to show the entry point.
 *
 * AW-16 F-63：可释放 = 滞留（服务端只接受已过阈值的行）且尚未关闭，且当前账号是管理员。
 * 这里不重算「是否滞留」—— `stale` 是服务端的读数；前端只决定要不要放出这个入口。
 */
function canRelease(item: InFlightClaim): boolean {
  return canEdit.value && item.stale && item.decisionState !== 'closed_unknown'
}

/**
 * R-14: disposition words share their source with AW-16 F-64 — awaiting is not a failure, released
 * is not a success.
 *
 * R-14：处置词与 AW-16 F-64 同源 —— 待裁不是失败，已释放也不是成功。
 */
function decisionStateLabel(state: InFlightClaim['decisionState']): string {
  if (state === 'awaiting_decision') return t('inFlightDecisionAwaiting')
  if (state === 'closed_unknown') return t('inFlightDecisionClosed')
  return t('inFlightDecisionOpen')
}

/**
 * R-14: taking up is offered only while the relation is unresolved (the server refuses a settled or
 * released row as `not_claimable`) and nobody holds it. Putting down is offered while someone does —
 * a holder must be able to step out even after the ledger moved, or ownership would leak.
 *
 * R-14：只有在关系未结（服务端对落定/释放的行报 `not_claimable`）且无人持有时才放出「接手」；
 * 「放下」在有人持有时放出 —— 持有者必须能在账本变动之后退出，否则归属会漏。
 */
function canTakeUp(item: InFlightClaim): boolean {
  return canEdit.value && !!item.ownership && !item.ownership.held && item.relation?.unresolved === true
}

function canPutDown(item: InFlightClaim): boolean {
  return canEdit.value && !!item.ownership && item.ownership.held
}

const ownershipPendingId = ref<number | null>(null)

const OWNERSHIP_REFUSAL_KEYS: Record<string, string> = {
  not_found: 'inFlightOwnershipNotFound',
  not_claimable: 'inFlightOwnershipNotClaimable',
  already_held: 'inFlightOwnershipAlreadyHeld',
  not_held: 'inFlightOwnershipNotHeld',
}

/**
 * R-14: `already_held` names the current holder — username first, id when absent.
 *
 * R-14：`already_held` 点名现任持有者 —— 用户名优先，没有则给 id。
 */
function holderLabel(ownership: ClaimOwnership | null): string {
  return ownership?.ownerUsername || ownership?.ownerUserId || '-'
}

/**
 * R-14: taking up only records who investigates; the relation and the key's restriction do not move.
 * Refusals are reported by kind, with `already_held` naming the current holder. On success the same
 * view is reloaded so the row's ownership reading updates.
 *
 * R-14：接手只记下谁负责调查；关系与键限制一字不动。拒绝按种类提示，`already_held` 点名现任持有者。
 * 成功后重拉同一视图，行上的归属读数随之更新。
 */
async function onTakeUp(item: InFlightClaim) {
  ownershipPendingId.value = item.id
  try {
    const res = await aiToolsApi.takeUpClaimOwnership(item.id)
    if (res.outcome === 'taken_up') snackbar.success(t('inFlightTakeUpDone'))
    else if (res.outcome === 'already_held')
      snackbar.warning(t('inFlightOwnershipAlreadyHeldNamed', { who: holderLabel(res.ownership) }))
    else snackbar.warning(t(OWNERSHIP_REFUSAL_KEYS[res.outcome] ?? 'inFlightOwnershipNotClaimable'))
    await loadInFlight()
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    ownershipPendingId.value = null
  }
}

/**
 * R-14: putting down moves only the participant — the record then says nobody holds it, while the
 * key stays occupied and the relation's disposition is unchanged.
 *
 * R-14：放下只移动参与者 —— 记录从此写明无人持有，键仍被占、关系处置不变。
 */
async function onPutDown(item: InFlightClaim) {
  ownershipPendingId.value = item.id
  try {
    const res = await aiToolsApi.putDownClaimOwnership(item.id)
    if (res.outcome === 'put_down') snackbar.success(t('inFlightPutDownDone'))
    else snackbar.warning(t(OWNERSHIP_REFUSAL_KEYS[res.outcome] ?? 'inFlightOwnershipNotHeld'))
    await loadInFlight()
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    ownershipPendingId.value = null
  }
}

/**
 * AW-17: the three readings of a lookup, and their **tones**. `unknown` is a warning, never a
 * success — the target did not answer, and painting that green would assert an outcome it never gave.
 *
 * AW-17：一次查询的三种读数与它们的**色调**。`unknown` 是警示，绝不是成功 —— 目标没有回答，
 * 把它涂成绿色等于断言一个它从未给出的结局。
 */
function lookupTagType(l: TargetStatusLookup): 'primary' | 'info' | 'warning' {
  if (l.conclusion === 'executed') return 'primary'
  if (l.conclusion === 'not_executed') return 'info'
  return 'warning'
}

/** 秒 → 人读；`null` 表示「没有上一次」或「从没问过」，不写 0。 */
function formatGap(seconds: number | null): string {
  if (seconds == null) return '—'
  if (seconds < 60) return `${seconds}s`
  const m = Math.floor(seconds / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const rest = m % 60
  return rest ? `${h}h ${rest}m` : `${h}h`
}

function lookupLabel(l: TargetStatusLookup): string {
  if (l.conclusion === 'executed') return t('lookupExecuted')
  if (l.conclusion === 'not_executed') return t('lookupNotExecuted')
  return t('lookupUnknown')
}

/**
 * R-1: the basis is a separate reading from the conclusion, and `unknown` is not a kind — it says the
 * kind was not recorded. Rendering it as "current state" would be the guess the field exists to stop.
 *
 * R-1：种类与结论是两个读数，且 `unknown` 不是一种种类 —— 它说的是「种类未记录」。把它渲染成
 * 「当前状态」正是这个字段要拦住的那次猜测。
 */
function lookupBasisLabel(basis: TargetStatusLookup['basis']): string {
  if (basis === 'current_state') return t('lookupBasisCurrentState')
  if (basis === 'receipt') return t('lookupBasisReceipt')
  return t('lookupBasisUnknown')
}

/** Every cause means "the target did not tell us" — none of them is "it did not run". */
const LOOKUP_REASON_KEYS: Record<string, string> = {
  'target-status-unavailable': 'lookupReasonUnavailable',
  misconfigured: 'lookupReasonMisconfigured',
  timeout: 'lookupReasonTimeout',
  unreachable: 'lookupReasonUnreachable',
  call_failed: 'lookupReasonCallFailed',
  // F-122: the target refused to show the record — a deliberate "no", distinct from a broken target.
  // F-122：目标拒绝展示这条记录 —— 有意的「不给看」，与「目标坏了」不同。
  not_permitted: 'lookupReasonNotPermitted',
  non_2xx: 'lookupReasonNon2xx',
  unrecognized_answer: 'lookupReasonUnrecognized',
  // History mode (AW-17): the target was asked for its history and did not give a verdict.
  // 历史模式（AW-17）：问了目标的历史，它没有给出判决。
  'history-unavailable': 'lookupReasonHistoryUnavailable',
  // R-25: the target has no such system at all — a different remedy from «has it, keeps no history».
  // R-25：目标侧根本没有这套系统 —— 补救方式与「有系统、但不留历史」不同。
  'history-apparatus-absent': 'lookupReasonHistoryApparatusAbsent',
  'history-does-not-cover': 'lookupReasonHistoryNotCovering',
  // R-24: computed by us — the target's retained window starts after the write attempt, so this is
  // not the target admitting non-coverage but our comparison of the two clocks.
  // R-24：我们算出来的 —— 目标保留窗口晚于写尝试起点，故这不是目标承认不覆盖，而是我们比过两只钟。
  'history-starts-after-attempt': 'lookupReasonHistoryStartsAfter',
  'history-truncated': 'lookupReasonHistoryTruncated',
  'history-no-verdict': 'lookupReasonHistoryNoVerdict',
}

function lookupReasonLabel(reason: string): string {
  const key = LOOKUP_REASON_KEYS[reason]
  return key ? t(key) : reason
}
// E-1 字段级变更审计：查看目标记录 before/after diff
const diffTarget = ref<ToolEffect | null>(null)
const showDiffDialog = ref(false)

// N-6 内容安全配置编辑状态（textarea 用文本，保存时 split）
const contentSafety = ref<{ enabled: boolean; sensitiveText: string; jailbreakText: string }>({ enabled: true, sensitiveText: '', jailbreakText: '' })
const savingSafety = ref(false)

const resultTypeMap = computed(() => ({ event: t('events'), todo: t('todos') }))
// KB-6：副作用归一状态文案 + 色（revoking_external = 已请求外部补偿/结果未知，禁显示 revoked）
const effectStatusMap = computed(() => ({
  ok: t('active'),
  cancelled: t('cancelled'),
  revoking: t('statusRevokingExternal'),
  error: t('statusRevokeFailed'),
  // REV-1 / ARC-6: a dispute is **another reading**, not folded into the four values above — open is
  // red, acknowledged is orange (still not green).
  // REV-1 / ARC-6：争议是**另一种读数**，不混进上面四值——未了结给红，已确认给橙（仍不是绿）
  disputed: t('effectDisputed'),
  disputedAck: t('effectDisputedAckChip'),
}))
const effectStatusColorMap = computed(() => ({
  ok: 'success',
  cancelled: 'warning',
  revoking: 'warning',
  error: 'danger',
  disputed: 'danger',
  disputedAck: 'warning',
}))


/** 撤销可点：服务端单一权威下发 revocable（不再客户端重算档位规则，防与后端漂移） */
function canRevoke(item: ToolEffect): boolean {
  return item.revocable ?? false
}

/**
 * REV-2 refinement: the two window readings of `compensating`. Neither means "revoked", but their
 * uncertainty differs: no acknowledgement = the request may never have arrived; acknowledged =
 * it did arrive and only the final state is missing. The server already computed it
 * (`revokeWindow`); the front end only renders the two values as distinguishable sentences.
 *
 * REV-2 细化：`compensating` 的两个窗口读数。两者都**不是**「已撤销」，但不确定性不同：
 * 无确认凭据 = 请求可能根本没到达；有确认凭据 = 确实到达了、只是没有终态。
 * 服务端已算好（`revokeWindow`），前端只负责把两个值渲染成可区分的一句话。
 */
function revokeWindowLabel(window: string): string {
  return window === 'unacknowledged' ? t('revokeWindowUnacknowledged') : t('revokeWindowAwaitingTarget')
}

/**
 * REV-10：把「账上没有的写」渲染成一行可读文本（`实体#id`）。主键未知时给 `?` ——
 * 「知道写了那张表、不知道哪一行」仍然是「账上没有」，不拿一个假 id 去填。
 */
function undeclaredLabel(item: ToolEffect): string {
  return (item.undeclaredWrites ?? []).map((w) => `${w.entity}#${w.id ?? '?'}`).join(', ')
}

/** E-1：副作用目标记录字段变更数（无快照 0；非法 JSON 0） */
function diffCount(item: ToolEffect): number {
  if (!item.afterSnapshot) return 0
  try {
    const after = JSON.parse(item.afterSnapshot) as Record<string, unknown>
    if (!item.beforeSnapshot) return Object.keys(after).length
    const before = JSON.parse(item.beforeSnapshot) as Record<string, unknown>
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    return [...keys].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).length
  } catch {
    return 0
  }
}

function showDiff(item: ToolEffect) {
  diffTarget.value = item
  showDiffDialog.value = true
}

/** W5 风险级标签：R5 阻断（红）/ R4 人工审批（橙）/ R3 需确认（橙）/ R0-R2 自动（绿） */
function riskTag(tool: AdminAiTool) {
  const lv = tool.riskLevel || ''
  if (lv === 'R5') return { label: t('riskBlocked'), type: 'danger' as const }
  if (lv === 'R4') return { label: t('riskApproval'), type: 'warning' as const }
  if (lv === 'R3') return { label: t('riskConfirm'), type: 'warning' as const }
  return { label: t('riskAuto'), type: 'success' as const }
}

const effectHeaders = computed(() => [
  { key: 'id', title: t('idCol') },
  { key: 'toolName', title: t('tool') },
  { key: 'resultType', title: t('resultType') },
  { key: 'resultId', title: t('resultId') },
  { key: 'targetTitle', title: t('titleLabel') },
  { key: 'fieldDiff', title: t('fieldChange') },
  { key: 'status', title: t('statusCol') },
  { key: 'createdAt', title: t('createdAt') },
  { key: 'actions', title: t('actionCol') },
])

/** 加载工具清单（治理策略编辑已收敛至独立「策略中心」，不在此维护双编辑器）。 */
async function loadTools() {
  try {
    tools.value = await aiToolsApi.tools()
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  }
}

/** N-6 加载内容安全配置（Settings ai_content_safety） */
async function loadContentSafety() {
  try {
    const rows = await settingsApi.list()
    const row = rows.find((r) => r.key === 'ai_content_safety')
    if (row) {
      const parsed = JSON.parse(row.value || '{}') as { enabled?: boolean; sensitive?: string[]; jailbreak?: string[] }
      contentSafety.value = {
        enabled: parsed.enabled !== false,
        sensitiveText: Array.isArray(parsed.sensitive) ? parsed.sensitive.join('\n') : '',
        jailbreakText: Array.isArray(parsed.jailbreak) ? parsed.jailbreak.join('\n') : '',
      }
    } else {
      contentSafety.value = { enabled: true, sensitiveText: '', jailbreakText: '' }
    }
  } catch {
    // 缺省不填（默认表由后端兜底）
  }
}

/** N-6 保存内容安全配置（换行/逗号分隔 → JSON → PUT 实时生效） */
async function onSaveContentSafety() {
  savingSafety.value = true
  try {
    const split = (s: string) => s.split(/\n|,/).map((x) => x.trim()).filter(Boolean)
    await settingsApi.update(
      'ai_content_safety',
      JSON.stringify({
        enabled: contentSafety.value.enabled,
        sensitive: split(contentSafety.value.sensitiveText),
        jailbreak: split(contentSafety.value.jailbreakText),
      }),
    )
    snackbar.success(t('policySaved'))
  } catch {
    snackbar.error(t('loadFailed'))
  } finally {
    savingSafety.value = false
  }
}

/**
 * AW-16: one read-only snapshot of "in flight right now". The server owns both the row scope and the
 * staleness cut; the front end only renders — there is no second definition of "in flight" here, and
 * reading changes nothing (a stale row is neither settled nor released by being looked at).
 *
 * AW-16：拉一次「此刻在途」的只读快照。服务端已经决定了行范围与滞留判据，前端只做渲染 ——
 * 这里没有第二套「哪些算在途」的规则（状态既不落定也不释放，读数不改事实）。
 */
async function loadInFlight() {
  claimsLoading.value = true
  try {
    const res = await aiToolsApi.inFlightClaims({
      userId: claimUserId.value.trim() || undefined,
      toolName: claimToolName.value.trim() || undefined,
      stale: claimStaleOnly.value,
      decisionState: claimDecision.value,
    })
    claims.value = res.items
    claimTotal.value = res.total
    claimThreshold.value = res.thresholdMinutes
    claimDecisionBound.value = res.decisionBoundMinutes
    claimScope.value = res.scope
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    claimsLoading.value = false
  }
}

/**
 * AW-16 F-63: release a stuck hold. The front end collects the **evidence** (note + optional ref) and
 * submits it; whether the row is stale / releasable, and what state follows, are the server's calls.
 * On success the same view is reloaded — a released row disappears from the "not closed" reading.
 *
 * AW-16 F-63：释放滞留占位。前端只收集**证据**（说明 + 可选引用）并提交；「是否滞留 / 是否可释放 /
 * 释放后状态」全由服务端判定。成功后重拉同一视图 —— 已释放的行会从「未关闭」里消失。
 */
const showRelease = ref(false)
const releaseTarget = ref<InFlightClaim | null>(null)
const releaseNote = ref('')
const releaseEvidence = ref('')
const releasing = ref(false)

function openRelease(item: InFlightClaim) {
  releaseTarget.value = item
  releaseNote.value = ''
  releaseEvidence.value = ''
  showRelease.value = true
}

/**
 * R-4: the reading this dialog is bound to — the row as it was rendered when the dialog opened. The
 * dialog is opened from the in-flight list item, so that item **is** what the operator saw; the frozen
 * view is read from it (never re-read at submit time, which would defeat the binding).
 *
 * R-4：本对话框绑定的读数 —— 对话框打开时这一行被渲染成什么样。对话框由在途清单里那一项打开，故那一项
 * **就是**操作者看到的东西；冻结的视图从它取（绝不在提交时重读，那会让绑定失效）。
 */
const releaseViewDisposition = computed(() => {
  const state = releaseTarget.value?.decisionState
  if (state === 'awaiting_decision') return t('inFlightDecisionAwaiting')
  if (state === 'closed_unknown') return t('inFlightDecisionClosed')
  return t('inFlightDecisionOpen')
})
const releaseViewLookup = computed(() => {
  const lookup = releaseTarget.value?.lastLookup
  return lookup ? `#${lookup.id} · ${formatTime(lookup.at)}` : t('inFlightReleaseViewNoLookup')
})

async function onRelease() {
  if (!releaseTarget.value || releaseNote.value.trim().length < 8) return
  releasing.value = true
  try {
    const target = releaseTarget.value
    const res = await aiToolsApi.releaseClaim(target.id, {
      note: releaseNote.value.trim(),
      ...(releaseEvidence.value.trim() ? { evidenceRef: releaseEvidence.value.trim() } : {}),
      view: {
        decisionState: target.decisionState,
        lastLookupId: target.lastLookup?.id ?? null,
      },
    })
    // 服务端按种类报结果：不是每一种都算成功 —— 如实提示，别把「已关闭」说成「释放成功」。
    if (res.outcome === 'released_unknown') {
      snackbar.success(t('inFlightReleaseDone'))
      showRelease.value = false
      loadInFlight()
    } else if (res.outcome === 'stale_view') {
      // R-4：视图过期既不是「失败」也不是「已释放」—— 说清它没成立、已经在审计链上留了记录。
      snackbar.warning(t('inFlightReleaseStaleView'))
      showRelease.value = false
      loadInFlight()
    } else {
      snackbar.warning(t('inFlightReleaseRefused', { outcome: res.outcome }))
      loadInFlight()
    }
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('inFlightReleaseFailed'))
  } finally {
    releasing.value = false
  }
}

// AW-17：查询历史（只读证据）与「查询目标状态」的一次性动作
const reconcilingId = ref<number | null>(null)
const showLookupHistory = ref(false)
const lookupHistory = ref<TargetStatusLookupPositioned[]>([])
const lookupHistoryClaim = ref<InFlightClaim | null>(null)
/** F-85/F-86：写→首问这一段才是盲区上界，和每条之间的间隔分开显示。 */
const lookupClaimedAt = ref<string | null>(null)
const lookupFirstGap = ref<number | null>(null)
/**
 * R-2: the server's coverage statement, computed when the response is built; an empty history still
 * has something to say (nothing was observed), so it is stored apart from `items`.
 *
 * R-2：服务端读时现算的覆盖声明；空历史也有话可说（全部未观测），故与 items 分开存。
 */
const lookupCoverage = ref<ClaimLookupCoverage | null>(null)

/**
 * R-2: render the server's coverage statement in the active language. The durations come from the
 * response; only the wording is local. "No reading yet" is a duration, not a blank. When readings
 * from a previous attempt are on the trail, the server scopes the statement to this claim and
 * counts them separately — say so, or the table below (which keeps every reading) would look like
 * it contradicts the line above it.
 *
 * R-2：把服务端的覆盖声明按当前语言呈现。时长来自响应，这里只负责措辞。「还没有读数」是一段时长，
 * 不是空白。证据链上有上一次尝试留下的读数时，服务端把声明限定在本次占位上并单独计数 —— 这里要把这点
 * 说出来，否则下面那张（保留全部读数的）表看起来会与上一行自相矛盾。
 */
function lookupCoverageText(c: ClaimLookupCoverage): string {
  const gap = formatGap(c.unobservedSeconds)
  const plan = formatGap(c.expectedFirstAskAfterMinutes * 60)
  const base =
    c.basis === 'no-lookups-yet'
      ? t('lookupCoverageNone', { gap, plan })
      : t('lookupCoverageGap', { gap, plan })
  return c.readingsBeforeClaim > 0
    ? `${base} ${t('lookupCoverageEarlier', { count: c.readingsBeforeClaim })}`
    : base
}

const RECONCILE_REFUSAL_KEYS: Record<string, string> = {
  // R-9: a real answer that could not release the hold — not a guard refusal, and not a convergence.
  // R-9：拿到了真答案却没能释放占位 —— 既不是守卫拒绝，也不是收敛。
  not_released: 'reconcileNotReleased',
  not_stale: 'reconcileNotStale',
  not_claimable: 'reconcileNotClaimable',
  not_found: 'reconcileNotFound',
}

/**
 * AW-17: perform the one-shot target-status query and report the outcome **by kind**.
 *
 * A refusal (`not_stale` / `not_claimable` / `not_found`), an inconclusive answer (`unresolved`) and
 * a real answer too weak to release the hold (`not_released`, R-9) are four different things, and none
 * of them is a success: the ledger only moves on an answer strong enough to license the release. The
 * two `reconciled` cases name which answer landed, so the operator reads what actually happened.
 *
 * AW-17：执行一次目标状态查询，并按**种类**报出结果。
 *
 * 拒绝（`not_stale` / `not_claimable` / `not_found`）、无结论（`unresolved`）与「真答案但弱到不能
 * 释放占位」（`not_released`，R-9）是四回事，且都不是成功：只有强到足以授权释放的答案才让账动。
 * 两种 `reconciled` 各自写明落地的是哪个答案，操作者读到的是实际发生的事。
 */
async function onReconcile(item: InFlightClaim) {
  reconcilingId.value = item.id
  try {
    const res = await aiToolsApi.reconcileClaim(item.id)
    if (res.outcome === 'reconciled') {
      snackbar.success(
        res.conclusion === 'executed' ? t('reconcileDoneExecuted') : t('reconcileDoneNotExecuted'),
      )
    } else if (res.outcome === 'unresolved') {
      snackbar.warning(
        t('reconcileUnresolved', {
          reason: res.evidence?.reason ? lookupReasonLabel(res.evidence.reason) : '-',
        }),
      )
    } else {
      snackbar.warning(t(RECONCILE_REFUSAL_KEYS[res.outcome] ?? 'reconcileNotStale'))
    }
    await loadInFlight()
    if (lookupHistoryClaim.value?.id === item.id) await loadLookupHistory(item)
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    reconcilingId.value = null
  }
}

function openLookupHistory(item: InFlightClaim) {
  lookupHistoryClaim.value = item
  showLookupHistory.value = true
  loadLookupHistory(item)
}

/**
 * Read one history. Only the newest request may write the dialog state: opening another claim while
 * this one is still in flight used to let a slow answer land under the other claim's title — the
 * table would show one write's evidence while the header named another. A monotonic token also
 * covers "closed and reopened for the same claim", which comparing ids would not.
 *
 * 读一次历史。只有**最新**那次请求可以写入对话框状态：在途时打开另一条占位，慢响应过去会落到另一个
 * 占位标题下 —— 表里是一次的证据，标题却写着另一次。用单调递增的令牌，也顺带覆盖「关掉后又打开同一条」
 * 的情形，那是比对 id 拦不住的。
 */
let lookupRequestToken = 0
async function loadLookupHistory(item: InFlightClaim) {
  const token = ++lookupRequestToken
  try {
    const res = await aiToolsApi.claimLookups(item.id)
    if (token !== lookupRequestToken) return
    lookupHistory.value = res.items
    lookupClaimedAt.value = res.claimedAt
    lookupFirstGap.value = res.firstLookupAfterWriteSeconds
    lookupCoverage.value = res.coverage
  } catch (err) {
    if (token !== lookupRequestToken) return
    lookupHistory.value = []
    lookupClaimedAt.value = null
    lookupFirstGap.value = null
    lookupCoverage.value = null
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  }
}

async function loadEffects(p = 1) {
  effectsLoading.value = true
  try {
    const res = await aiToolsApi.effects(effectUserId.value, p, limit)
    effects.value = res.items
    effectTotal.value = res.total
    effectPage.value = p
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  } finally {
    effectsLoading.value = false
  }
}

const showRevoke = ref(false)
const pending = ref<ToolEffect | null>(null)
function confirmRevoke(item: ToolEffect) {
  pending.value = item
  showRevoke.value = true
}
async function onRevoke() {
  if (!pending.value) return
  try {
    await aiToolsApi.revokeEffect(pending.value.id)
    snackbar.success(t('revoked'))
    loadEffects(effectPage.value)
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('revokeFailed'))
  } finally {
    showRevoke.value = false
  }
}

/**
 * REV-11：认领一条滞留补偿。服务端的拒绝**分种类**（`not_stale` / `already_claimed` / `not_found`）——
 * 对看台子的人是三回事，故各自给一句文案，不压成一个「失败」。
 */
const CLAIM_REFUSAL_KEYS: Record<string, string> = {
  not_stale: 'claimNotStale',
  already_claimed: 'claimAlreadyClaimed',
  not_found: 'claimNotFound',
}

async function onClaim(item: ToolEffect) {
  try {
    const res = await aiToolsApi.claimEffect(item.id)
    if (res.outcome === 'claimed') snackbar.success(t('claimDone'))
    else snackbar.warning(t(CLAIM_REFUSAL_KEYS[res.outcome] ?? 'claimNotStale'))
    loadEffects(effectPage.value)
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  }
}

/** ARC-6：确认争议 —— 解除「未了结」，证据仍留。人的动作，故失败要报出来而不是静默。 */
async function onAcknowledgeDispute(item: ToolEffect) {
  try {
    await aiToolsApi.acknowledgeDispute(item.id)
    snackbar.success(t('disputeAcknowledged'))
    loadEffects(effectPage.value)
  } catch (err) {
    snackbar.error(err instanceof Error ? err.message : t('loadFailed'))
  }
}

onMounted(() => {
  loadTools()
  // AW-16：在途调用与工具清单同属两者都可读的那部分；副作用账本与内容安全仍只给管理员。
  if (canReadClaims.value) loadInFlight()
  if (!canEdit.value) return
  loadEffects()
  loadContentSafety()
})
</script>
