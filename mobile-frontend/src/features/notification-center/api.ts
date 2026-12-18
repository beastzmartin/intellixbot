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
import {generateUuidV4} from '../../infrastructure/offline';
import type {ConfirmedScope} from '../workspaces/types';


import {
  DeliveryDetailSchema,
  DeliveryListPageSchema,
  NotificationAnalyticsSchema,
  type DeliveryDetail,
  type DeliveryListPage,
  type NotificationAnalytics,
DeliveryPageSchema, OverviewSchema, SenderModesSchema, WalletAlertSchema, type DeliveryPage, type Overview, type SenderMode, type SenderModes, type WalletAlert} from './schemas';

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

// ---------------------------------------------------------------- Delivery center + analytics (Mobile Part 14)

export interface DeliveryFilter {
  readonly status?: string | null;
  readonly channel?: string | null;
  readonly eventPrefix?: string | null;
  readonly search?: string | null;
  readonly page?: number;
  readonly pageSize?: number;
}

/** Server-side filters and pagination; totals come from the server, never from the rows on screen. */
export function deliveryQuery(f: DeliveryFilter): Record<string, string | number> {
  const q: Record<string, string | number> = {page: f.page ?? 1, pageSize: f.pageSize ?? 25};
  if (f.status) {
    q.status = f.status;
  }
  if (f.channel) {
    q.channel = f.channel;
  }
  if (f.eventPrefix) {
    q.eventPrefix = f.eventPrefix;
  }
  if (f.search && f.search.trim() !== '') {
    q.search = f.search.trim();
  }
  return q;
}

export function loadDeliveries(scope: ConfirmedScope, f: DeliveryFilter, signal?: AbortSignal): Promise<ApiResult<DeliveryListPage> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationDeliveries(scope.workspaceId), DeliveryListPageSchema, {signal, query: deliveryQuery(f)});
}

export function loadDeliveryDetail(scope: ConfirmedScope, id: string, signal?: AbortSignal): Promise<ApiResult<DeliveryDetail> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationDelivery(scope.workspaceId, id), DeliveryDetailSchema, {signal});
}

/** Server re-checks notifications.retry and that the delivery is FAILED/EXPIRED (never UNKNOWN_OUTCOME). */
export function retryDelivery(scope: ConfirmedScope, id: string, reason?: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceNotificationDeliveryRetry(scope.workspaceId, id), z.unknown(), {
    method: 'POST',
    idempotencyKey: generateUuidV4(),
    body: reason ? {reason} : {},
  });
}

/** SENT commits the held charge, NOT_SENT releases it (notification-delivery.service.ts resolveUnknownOutcome()). */
export function resolveUnknownDelivery(scope: ConfirmedScope, id: string, outcome: 'SENT' | 'NOT_SENT'): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceNotificationDeliveryResolve(scope.workspaceId, id), z.unknown(), {
    method: 'POST',
    idempotencyKey: generateUuidV4(),
    body: {outcome},
  });
}

export function loadNotificationAnalytics(scope: ConfirmedScope, days: number, signal?: AbortSignal): Promise<ApiResult<NotificationAnalytics> | null> {
  return scopedRead(scope, apiPaths.workspaceNotificationAnalytics(scope.workspaceId), NotificationAnalyticsSchema, {signal, query: {days}});
}
