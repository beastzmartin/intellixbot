/**
 * Replays queued offline attendance punches (`attendance.punch`).
 * Uses idempotency keys & original client punch timestamps and surfaces server conflicts cleanly.
 */

import type {ApiError} from '../../api/client';
import {invalidateScoped} from '../../api/scoped';
import type {OutboxMutation} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../workspaces/types';

import {syncOfflineAttendance} from './api';

function mapApiError(error: ApiError): SyncHandlerOutcome {
  if (error.isNetworkError || error.isCancelled || error.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  if (
    error.status === 401 ||
    (error.status === 403 &&
      (error.problem.code === 'REAUTH_REQUIRED' ||
        error.problem.code === 'SESSION_EXPIRED' ||
        error.problem.code === 'TOKEN_EXPIRED'))
  ) {
    return {
      outcome: 'reauth_required',
      message: 'Session authentication expired. Sign in again to resume syncing queued attendance.',
    };
  }
  if (error.status === 409) {
    return {
      outcome: 'conflict',
      code: error.problem.code ?? 'CONFLICT',
      message: error.problem.detail ?? 'Attendance state changed before this offline punch synced.',
    };
  }
  return {
    outcome: 'failed',
    code: error.problem.code,
    message: error.problem.detail ?? 'Offline attendance punch was rejected by policy.',
  };
}

/** Punches queued by older app versions hold `ios` / `android`; the API only knows the upper-case names. */
export function toApiPlatform(value: string | undefined): 'IOS' | 'ANDROID' | 'WEB' | 'API' | undefined {
  const upper = value?.trim().toUpperCase();
  return upper === 'IOS' || upper === 'ANDROID' || upper === 'WEB' || upper === 'API' ? upper : undefined;
}

export async function replayAttendancePunch(
  scope: ConfirmedScope,
  mutation: OutboxMutation,
): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'attendance.punch') {
    return {outcome: 'failed', message: 'Not an attendance punch mutation.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued punch belongs to another workspace.'};
  }

  const p = mutation.payload;
  const sent = await syncOfflineAttendance(scope, [
    {
      eventType: p.eventType,
      occurredAt: p.occurredAt,
      idempotencyKey: mutation.idempotencyKey,
      clientEventId: p.clientEventId,
      workMode: p.workMode,
      notes: p.notes,
      latitude: p.latitude,
      longitude: p.longitude,
      accuracyMeters: p.accuracyMeters,
      isMocked: p.isMocked,
      clientRecordedAt: p.clientRecordedAt,
      qrToken: p.qrToken,
      selfieAssetId: p.selfieAssetId,
      captureChallengeId: p.captureChallengeId,
      accessibilityFallback: p.accessibilityFallback,
      accessibilityReason: p.accessibilityReason,
      deviceId: p.deviceId,
      platform: toApiPlatform(p.platform),
      locationId: p.locationId,
      fieldVisitId: p.fieldVisitId,
      sessionType: p.sessionType,
      isPayableTravel: p.isPayableTravel,
      visitOutcome: p.visitOutcome,
      breakCategory: p.breakCategory,
    },
  ]);

  if (!sent.stillCurrent) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!sent.result.ok) {
    return mapApiError(sent.result);
  }

  invalidateScoped(['attendance'], scope);
  const item = sent.result.data.outcomes[0];
  if (!item || item.outcome === 'SYNCED' || item.outcome === 'DUPLICATE_IDEMPOTENT') {
    const syncOutcome: 'SYNCED' | 'DUPLICATE_IDEMPOTENT' =
      item?.outcome === 'DUPLICATE_IDEMPOTENT' ? 'DUPLICATE_IDEMPOTENT' : 'SYNCED';
    return {
      outcome: 'succeeded',
      syncOutcome,
      serverDateKey: item?.dateKey,
      verificationStatus: item?.verificationStatus,
    };
  }
  if (item.outcome === 'RETRY') {
    // The server could not store it. The punch keeps its idempotency key, so sending it again is safe.
    return {outcome: 'retry_later', message: item.message ?? 'The server could not save this punch yet.'};
  }
  if (item.outcome === 'CONFLICT') {
    return {
      outcome: 'conflict',
      code: item.code ?? 'ATTENDANCE_CONFLICT',
      message: item.message ?? 'Offline punch conflicts with existing server attendance record.',
    };
  }
  if (item.code === 'OFFLINE_EVENT_EXPIRED') {
    return {
      outcome: 'expired',
      code: item.code,
      message: item.message ?? 'Offline capture evidence expired before sync.',
    };
  }
  return {
    outcome: 'failed',
    code: item.code ?? 'ATTENDANCE_REJECTED',
    message: item.message ?? 'Offline punch rejected.',
  };
}

let registered = false;
export function registerAttendanceSyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('attendance.punch', replayAttendancePunch);
}
