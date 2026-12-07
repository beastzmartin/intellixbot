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
  if (error.status === 403 && error.problem.code === 'REAUTH_REQUIRED') {
    return {outcome: 'reauth_required'};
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

export async function replayAttendancePunch(
  scope: ConfirmedScope,
  mutation: OutboxMutation,
): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'attendance.punch') {
    return {outcome: 'failed', message: 'Not an attendance punch mutation.'};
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
      qrToken: p.qrToken,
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
    return {outcome: 'succeeded'};
  }
  if (item.outcome === 'CONFLICT') {
    return {
      outcome: 'conflict',
      code: item.code ?? 'ATTENDANCE_CONFLICT',
      message: item.message ?? 'Offline punch conflicts with existing server attendance record.',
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
