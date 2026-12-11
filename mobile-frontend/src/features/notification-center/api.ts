/**
 * Notification Command Center bindings (DEC-351). Reads go through
 * `scopedRead` (answers after a workspace switch are dropped); writes are
 * the operational controls an administrator needs away from a desk: sender
 * mode, spend pause/resume and the low-balance threshold. Recharging stays
 * on the web (app-store rules for digital purchases).
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

import {DeliveryPageSchema, OverviewSchema, SenderModesSchema, WalletAlertSchema, type DeliveryPage, type Overview, type SenderMode, type SenderModes, type WalletAlert} from './schemas';

export function loadOverview(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<Overview> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationOverview(scope.workspaceId), OverviewSchema, {signal});
}

export function loadSenderModes(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<SenderModes> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationSenderModes(scope.workspaceId), SenderModesSchema, {signal});
}

export function loadWalletAlert(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<WalletAlert> | null> {
  return scopedRead(scope, apiPaths.workspaceWalletAlert(scope.workspaceId), WalletAlertSchema, {signal});
}

/** The latest failed deliveries (server-side page of five; bodies never leave the server). */
export function loadRecentFailures(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<DeliveryPage> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationDeliveries(scope.workspaceId), DeliveryPageSchema, {signal, query: {status: 'FAILED', pageSize: 5}});
}

export function setSenderMode(
  scope: ConfirmedScope,
  body: {channel: 'EMAIL' | 'WHATSAPP'; mode: SenderMode; acknowledgeCharges?: boolean},
): Promise<ScopedWriteResult<SenderModes>> {
  return scopedWrite(scope, apiPaths.workspaceNotificationSenderModes(scope.workspaceId), SenderModesSchema, {method: 'PUT', body});
}

export function setSpendPaused(scope: ConfirmedScope, paused: boolean): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceNotificationSpend(scope.workspaceId), z.unknown(), {
    method: 'PUT',
    body: paused ? {paused: true, pausedReason: 'Paused from the mobile app'} : {paused: false, pausedReason: null},
  });
}

export function setLowBalanceThreshold(scope: ConfirmedScope, thresholdMinor: number | null): Promise<ScopedWriteResult<WalletAlert>> {
  return scopedWrite(scope, apiPaths.workspaceWalletAlert(scope.workspaceId), WalletAlertSchema, {method: 'PUT', body: {thresholdMinor}});
}
