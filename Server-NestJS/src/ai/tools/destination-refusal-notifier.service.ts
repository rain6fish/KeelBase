// SPDX-License-Identifier: Apache-2.0

import { createHash } from 'crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { SettingsService, SETTING_KEYS } from '../../settings/settings.service';
import { NotificationsService } from '../../notifications/notifications.service';

/**
 * Name of the in-app notification a refused destination binding leaves for the destination owner.
 * The string is stored verbatim in `notifications.type`; readers match on it, so it is a stable word.
 *
 * 目的地绑定被拒时留给目的地所有者的站内通知类型。该字符串原样写入 `notifications.type`，
 * 读侧按它匹配，故它是一个稳定的词。
 */
export const DESTINATION_REFUSAL_NOTIFICATION_TYPE = 'ai.destination_refused';

/** `targetType` of that notification: it points at a confirmation, not at a business row. */
/** 该通知的 `targetType`：它指向一张确认，而不是一条业务行。 */
export const DESTINATION_REFUSAL_TARGET_TYPE = 'ai_confirmation';

export interface DestinationRefusalInput {
  /** The destination recorded on the confirmation artifact. / 确认 artifact 上记下的目的地。 */
  confirmedFor: string;
  /** The destination the tool resolves to now. / 该工具此刻解析出的目的地。 */
  current: string;
  /** The confirmation/approval token; never echoed, only hashed. / 确认/审批 token；绝不回显，只取哈希。 */
  confirmationRef?: string;
}

/**
 * B2 / F-22: tell the named destination owner that a confirmation bound to one destination was
 * pointed at another and therefore refused.
 *
 * The notification is a **separate minimal projection**, never the audit row: the body carries the
 * destination pair, the refusal code, the time and an opaque confirmation reference — no tool
 * arguments, no user or organisation identifiers, no business object ids. The link stays inside the
 * reader's existing audit scope. Missing owner configuration is fail-closed: nothing is sent and the
 * reason is logged.
 *
 * B2 / F-22：把「绑定到某目的地的确认被改指到另一个目的地、因而被拒」告诉具名的目的地所有者。
 *
 * 通知是一份**独立的最小投影**，绝不复用审计行：正文只含目的地对、拒绝码、时间与一个不透明的确认
 * 引用 —— 不含工具参数、用户或组织标识、业务对象 id。链接沿用读者本来就有的审计范围。所有者配置
 * 缺失时 fail-closed：不发任何通知，并留下原因。
 */
@Injectable()
export class DestinationRefusalNotifierService {
  private readonly logger = new Logger(DestinationRefusalNotifierService.name);

  constructor(
    private readonly settings: SettingsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Best-effort: every failure is logged and swallowed, because the refusal itself is already
   * decided and counted. The notification must never change the outcome.
   *
   * 尽力而为：任何失败只记日志并吞掉，因为拒绝本身已经成立且已计数。通知绝不得改变结果。
   */
  async notify(input: DestinationRefusalInput): Promise<void> {
    if (!this.notifications) return;
    const { confirmedFor, current, confirmationRef } = input;
    if (!confirmationRef) {
      this.logger.warn(
        `[DestinationRefusal] ${confirmedFor} -> ${current} has no confirmation reference; notification skipped`,
      );
      return;
    }

    const owners = await this._resolveOwners([confirmedFor, current]);
    if (owners.length === 0) {
      this.logger.warn(
        `[DestinationRefusal] no destination owner mapped for ${confirmedFor} -> ${current}; notification skipped`,
      );
      return;
    }

    const confirmation = opaqueConfirmationRef(confirmationRef);
    const reason = 'destination_binding';
    const title = boundTitle(
      `Destination write refused (${reason}): ${confirmedFor} → ${current}`,
    );
    const body = [
      `confirmedFor: ${confirmedFor}`,
      `current: ${current}`,
      `reason: ${reason}`,
      `at: ${new Date().toISOString()}`,
      `confirmation: ${confirmation}`,
    ].join('\n');
    // The audit list already applies the reader's own audit scope. The query string carries only
    // the refusal filter — never arguments, user/organisation ids or business object ids.
    // 审计列表本就按读者自己的审计范围收窄。查询串只带拒绝筛选 —— 绝不带参数、用户/组织标识或业务对象 id。
    const link = '/admin/#/audit?outcome=refused';

    for (const userId of owners) {
      try {
        const exists = await this.notifications.hasTargetNotification({
          userId,
          type: DESTINATION_REFUSAL_NOTIFICATION_TYPE,
          targetType: DESTINATION_REFUSAL_TARGET_TYPE,
          targetId: confirmation,
          title,
        });
        // Dedupe key: (opaque confirmation ref, confirmedFor, current, reason). The ref is the
        // targetId; the pair and the reason are in the title. A retry of the same refusal therefore
        // finds this row and sends nothing.
        // 去重键：(不透明确认引用, confirmedFor, current, reason)。引用即 targetId；目的地对与拒绝码
        // 在标题里。同一次拒绝的重试因此会命中该行，不再发送。
        if (exists) continue;
        await this.notifications.create({
          userId,
          title,
          body,
          type: DESTINATION_REFUSAL_NOTIFICATION_TYPE,
          targetType: DESTINATION_REFUSAL_TARGET_TYPE,
          targetId: confirmation,
          link,
        });
      } catch (err) {
        this.logger.warn(
          `[DestinationRefusal] notification for userId=${userId} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  /**
   * Owners of either destination in the pair, de-duplicated. The event is about the pair — the
   * confirmation was issued for one system and the tool now resolves to another — so both sides may
   * have a named owner. When neither side maps, the single fallback user applies; absent both,
   * owners stay empty (fail-closed).
   *
   * 目的地对两侧的所有者，按用户去重。事件讲的是这对目的地 —— 确认是为一个系统签发的，工具此刻却
   * 解析到另一个 —— 故两侧都可能有具名所有者。两侧都没有映射时取单一兜底用户；兜底也没有则为空
   * （fail-closed）。
   */
  private async _resolveOwners(destinations: string[]): Promise<number[]> {
    const raw = await this.settings.get(SETTING_KEYS.DESTINATION_OWNERS);
    const mapping = parseDestinationOwners(raw);
    const owners = new Set<number>();
    for (const destination of destinations) {
      for (const userId of mapping[destination] ?? []) owners.add(userId);
    }
    if (owners.size === 0) {
      const fallback = parseUserId(await this.settings.get(SETTING_KEYS.DESTINATION_OWNER_FALLBACK));
      if (fallback !== null) owners.add(fallback);
    }
    return [...owners];
  }
}

/**
 * Opaque, stable confirmation reference: the SHA-256 of the token. The raw token would be a live
 * credential to anyone holding the notification; the digest identifies the confirmation without
 * being usable.
 *
 * 不透明且稳定的确认引用：token 的 SHA-256。原始 token 对持通知者是活的凭据；摘要能指认确认，
 * 却不可被拿来使用。
 */
export function opaqueConfirmationRef(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Column bound: `notifications.title` is `varchar(200)`. / 列上限：`notifications.title` 是 `varchar(200)`。 */
function boundTitle(title: string): string {
  return title.length <= 200 ? title : title.slice(0, 200);
}

function parseUserId(value: unknown): number | null {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

/**
 * Parse `{ "<destination>": [userId, ...] }`. Settings may hand back a JSON string or an already
 * parsed object; anything malformed yields an empty map so the caller stays fail-closed.
 *
 * 解析 `{ "<destination>": [userId, ...] }`。Settings 可能返回 JSON 字符串或已解析对象；任何畸形
 * 输入都产出空映射，使调用方保持 fail-closed。
 */
export function parseDestinationOwners(raw: unknown): Record<string, number[]> {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const mapping: Record<string, number[]> = {};
  for (const [destination, ids] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(ids)) continue;
    const parsed = ids
      .map(parseUserId)
      .filter((userId): userId is number => userId !== null);
    if (parsed.length > 0) mapping[destination] = parsed;
  }
  return mapping;
}
