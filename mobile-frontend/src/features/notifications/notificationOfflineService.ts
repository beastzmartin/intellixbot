/**
 * Repo unit 13 — offline inbox writes (DEC-149). Only idempotent actions
 * queue: mark read and archive (repeating either leaves the same result).
 * Unread, restore, snooze, read-all and preferences stay online.
 *
 * Replay posts the same action; 404 (gone or not this account's) counts as
 * done, so a deleted notification never blocks the queue.
 */

import type {OutboxMutation} from '../../infrastructure/offline/outboxQueue';
import {outboxQueue} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../workspaces/types';

import {actOnNotification} from './api';

export async function queueNotificationAction(scope: ConfirmedScope, notificationId: string, action: 'read' | 'archive'): Promise<void> {
  await outboxQueue.enqueueNotificationAction(scope, {notificationId, action});
}

export async function replayNotificationAction(_scope: ConfirmedScope, m: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (m.kind !== 'notification.action') {
    return {outcome: 'failed', message: 'Not a queued inbox action.'};
  }
  const r = await actOnNotification(m.payload.notificationId, m.payload.action);
  if (r.ok || r.status === 404) {
    return {outcome: 'succeeded'};
  }
  if (r.isNetworkError || r.isCancelled || r.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  return {outcome: 'failed', code: r.problem.code, message: r.problem.detail ?? 'The inbox action could not be applied.'};
}

let registered = false;
export function registerNotificationSyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('notification.action', replayNotificationAction);
}
