// SPDX-License-Identifier: Apache-2.0

import { Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  DESTINATION_REFUSAL_NOTIFICATION_TYPE,
  DESTINATION_REFUSAL_TARGET_TYPE,
  DestinationRefusalNotifierService,
  opaqueConfirmationRef,
  parseDestinationOwners,
} from './destination-refusal-notifier.service';
import { SETTING_KEYS } from '../../settings/settings.service';

const confirmationRef = 'confirmation-token-1';
const opaque = createHash('sha256').update(confirmationRef).digest('hex');

/**
 * B2 / F-22: a refused destination binding is told to the named destination owner as a minimal
 * in-app notification. These cases pin the owner mapping (including the fallback and fail-closed
 * absence), the minimal body, the opaque confirmation reference, deduplication and failure
 * tolerance.
 *
 * B2 / F-22：目的地绑定被拒时，以最小站内通知告诉具名目的地所有者。本组用例钉住所有者映射
 *（含兜底与 fail-closed 缺失）、最小正文、不透明确认引用、去重与失败容忍。
 */
describe('DestinationRefusalNotifierService', () => {
  const makeService = (settings: Record<string, unknown>) => {
    const get = jest.fn(async (key: string) => settings[key]);
    const hasTargetNotification = jest.fn().mockResolvedValue(false);
    const create = jest.fn().mockResolvedValue({});
    const service = new DestinationRefusalNotifierService(
      { get } as any,
      { hasTargetNotification, create } as any,
    );
    return { service, create, hasTargetNotification, get };
  };

  it('maps both sides of the pair and sends one minimal notification per distinct owner', async () => {
    const { service, create } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: JSON.stringify({
        'legacy-erp': [7],
        'legacy-crm': [7, 8],
      }),
    });

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef });

    expect(create).toHaveBeenCalledTimes(2);
    const first = create.mock.calls[0][0] as Record<string, unknown>;
    expect(first).toMatchObject({
      userId: 7,
      title: 'Destination write refused (destination_binding): legacy-erp → legacy-crm',
      type: DESTINATION_REFUSAL_NOTIFICATION_TYPE,
      targetType: DESTINATION_REFUSAL_TARGET_TYPE,
      targetId: opaque,
      link: '/admin/#/audit?outcome=refused',
    });
    expect(first.body).toMatch(
      /^confirmedFor: legacy-erp\ncurrent: legacy-crm\nreason: destination_binding\nat: \d{4}-\d{2}-\d{2}T[^\n]+\nconfirmation: [0-9a-f]{64}$/,
    );
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ userId: 8 }));
  });

  it('falls back to the single configured owner when neither destination maps', async () => {
    const { service, create } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: { 'other-system': [9] },
      [SETTING_KEYS.DESTINATION_OWNER_FALLBACK]: 42,
    });

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ userId: 42 }));
  });

  it('fail-closed: no mapping and no fallback ⇒ nothing is sent and a warning is left', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, create } = makeService({});

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef });

    expect(create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no destination owner mapped'));
    warn.mockRestore();
  });

  it('deduplicates on the opaque confirmation reference + destination pair + reason', async () => {
    const { service, create, hasTargetNotification } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: { 'legacy-erp': [7] },
    });
    hasTargetNotification.mockResolvedValue(true);

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef });

    expect(hasTargetNotification).toHaveBeenCalledWith({
      userId: 7,
      type: DESTINATION_REFUSAL_NOTIFICATION_TYPE,
      targetType: DESTINATION_REFUSAL_TARGET_TYPE,
      targetId: opaque,
      title: 'Destination write refused (destination_binding): legacy-erp → legacy-crm',
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('never stores the raw confirmation token and never includes arguments or user/organisation ids', async () => {
    const { service, create } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: { 'legacy-erp': [7] },
    });

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef });

    const payload = create.mock.calls[0][0] as { body: string; targetId: string; link: string };
    expect(payload.body).not.toContain(confirmationRef);
    expect(payload.targetId).not.toBe(confirmationRef);
    expect(payload.targetId).toHaveLength(64);
    expect(payload.body).not.toContain('userId');
    expect(payload.body).not.toContain('orgId');
    expect(payload.link).not.toContain('args');
  });

  it('skips with a warning when the refusal carries no confirmation reference', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, create } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: { 'legacy-erp': [7] },
    });

    await service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm' });

    expect(create).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no confirmation reference'));
    warn.mockRestore();
  });

  it('swallows a create failure — the refusal itself is already decided', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, create } = makeService({
      [SETTING_KEYS.DESTINATION_OWNERS]: { 'legacy-erp': [7] },
    });
    create.mockRejectedValue(new Error('db down'));

    await expect(
      service.notify({ confirmedFor: 'legacy-erp', current: 'legacy-crm', confirmationRef }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('notification for userId=7 failed'));
    warn.mockRestore();
  });
});

describe('parseDestinationOwners', () => {
  it('accepts numeric strings and drops malformed entries', () => {
    expect(
      parseDestinationOwners({
        'legacy-erp': ['7', 8],
        'mcp:billing': [0, -1, 'x'],
        broken: 'nope',
      }),
    ).toEqual({ 'legacy-erp': [7, 8] });
  });

  it('accepts a JSON string and returns an empty map on invalid JSON', () => {
    expect(parseDestinationOwners('{"legacy-erp":[7]}')).toEqual({ 'legacy-erp': [7] });
    expect(parseDestinationOwners('{not json')).toEqual({});
  });

  it('opaqueConfirmationRef is a stable SHA-256, not the token', () => {
    expect(opaqueConfirmationRef(confirmationRef)).toBe(opaque);
    expect(opaqueConfirmationRef(confirmationRef)).not.toContain(confirmationRef);
  });
});
