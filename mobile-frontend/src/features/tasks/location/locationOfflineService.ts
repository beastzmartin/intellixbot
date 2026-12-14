/**
 * Replays offline location readings (outbox kind `location.reading`).
 *
 * The reading is sent once with its original clientEventId (so a retry returns
 * the same record) and `queuedOffline: true`. Whatever the server decides is
 * final: a late reading becomes PENDING_REVIEW and is never shown as verified.
 */

import type {ApiError} from '../../../api/client';
import {invalidateScoped} from '../../../api/scoped';
import type {OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../../workspaces/types';
import {submitLocationReading} from '../api/unit11';

function failure(error: ApiError): SyncHandlerOutcome {
  if (error.isNetworkError || error.isCancelled || error.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  if (error.status === 403 && error.problem.code === 'REAUTH_REQUIRED') {
    return {outcome: 'reauth_required'};
  }
  if (error.status === 409) {
    return {outcome: 'conflict', code: error.problem.code ?? 'CONFLICT', message: error.problem.detail ?? 'This step changed while you were offline.'};
  }
  return {outcome: 'failed', code: error.problem.code, message: error.problem.detail ?? 'The offline reading could not be recorded.'};
}

export async function replayLocationReading(scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'location.reading') {
    return {outcome: 'failed', message: 'Not a queued location reading.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued location reading belongs to another workspace.'};
  }
  const {taskId, phase, checkpointId, ...reading} = mutation.payload;
  const sent = await submitLocationReading(scope, taskId, phase, {...reading, queuedOffline: true}, checkpointId);
  invalidateScoped(['task-location', taskId], scope);
  invalidateScoped(['task-locations', taskId], scope);
  invalidateScoped(['task-detail', taskId], scope);
  if (!sent.stillCurrent) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  return sent.result.ok ? {outcome: 'succeeded'} : failure(sent.result);
}

let registered = false;
export function registerLocationSyncHandlers(): void {
  if (registered) {return;}
  registered = true;
  offlineSyncEngine.registerKind('location.reading', replayLocationReading);
}
