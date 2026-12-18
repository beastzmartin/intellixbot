/**
 * Replay of queued inventory commands (Master Prompt 05). Each entry is sent to the server's
 * offline sync gateway with its fixed clientCommandId, so a retry after a lost response returns the
 * original outcome instead of applying twice. The server re-checks membership, permissions,
 * feature switches, stock and approval rules on arrival; the device decides nothing.
 */

import type {ApiError} from '../../api/client';
import {invalidateScoped} from '../../api/scoped';
import {outboxQueue, type InventoryCommandOutboxMutation, type OutboxMutation} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../workspaces/types';

import {fetchSyncCommandStatus, submitSyncCommands} from './api';
import {outcomeFromSyncResult} from './logic';

function transportFailure(error: ApiError): SyncHandlerOutcome {
  if (error.isNetworkError || error.isCancelled || error.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  if (error.status === 401 || (error.status === 403 && error.problem.code === 'REAUTH_REQUIRED')) {
    return {outcome: 'reauth_required'};
  }
  if (error.status === 403) {
    return {outcome: 'failed', code: error.problem.code ?? 'FORBIDDEN', message: error.problem.detail ?? 'Inventory is no longer available to you in this workspace.'};
  }
  return {outcome: 'failed', code: error.problem.code, message: error.problem.detail ?? 'The server refused this entry.'};
}

export async function replayInventoryCommand(scope: ConfirmedScope, m: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (m.kind !== 'inventory.command') {
    return {outcome: 'failed', message: 'Not a queued inventory entry.'};
  }
  if (m.accountId !== scope.accountId || m.workspaceId !== scope.workspaceId || m.organizationId !== scope.organizationId) {
    // Never sent from another account or workspace.
    return {outcome: 'retry_later', message: 'This entry belongs to another workspace.'};
  }
  const p = m.payload;
  const sent = await submitSyncCommands(scope, [
    {clientCommandId: p.clientCommandId, commandType: p.commandType, schemaVersion: p.schemaVersion, payload: p.body, capturedAt: p.capturedAt, dependsOn: p.dependsOn},
  ]);
  if (!sent.result.ok) {
    return transportFailure(sent.result);
  }
  const r = sent.result.data.results.find(x => x.clientCommandId === p.clientCommandId.toLowerCase()) ?? sent.result.data.results[0];
  if (r == null) {
    return {outcome: 'retry_later', message: 'The server did not answer for this entry.'};
  }
  if (r.state === 'ACCEPTED') {
    invalidateScoped(['inventory-requests'], scope);
    if (p.requestId) {
      invalidateScoped(['inventory-request', p.requestId], scope);
    }
  }
  return outcomeFromSyncResult(r);
}

/**
 * Discards a queued entry. An entry that was never sent is simply removed. One that may have
 * reached the server is first looked up: if the server accepted it, it is reported as sent (a
 * local discard can never undo a server action); only if the server has no record is it removed.
 */
export async function discardInventoryCommand(
  scope: ConfirmedScope,
  m: InventoryCommandOutboxMutation,
): Promise<'removed' | 'already_sent' | 'needs_connection'> {
  if (m.lastAttemptAt == null) {
    await outboxQueue.remove(m.localMutationId);
    return 'removed';
  }
  const r = await fetchSyncCommandStatus(scope, m.payload.clientCommandId, undefined);
  if (r == null || (!r.ok && (r.isNetworkError || r.isCancelled || r.status >= 500))) {
    return 'needs_connection';
  }
  if (r.ok && r.data.state === 'ACCEPTED') {
    await outboxQueue.remove(m.localMutationId);
    return 'already_sent';
  }
  await outboxQueue.remove(m.localMutationId);
  return 'removed';
}

/** Puts an entry that needed review back in the queue, unchanged (same command id). */
export async function retryInventoryCommand(m: InventoryCommandOutboxMutation): Promise<void> {
  await outboxQueue.updateStatus(m.localMutationId, 'queued', {retryCount: 0, nextRetryAt: undefined, lastError: undefined, conflictCode: undefined});
}

let registered = false;
export function registerInventorySyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('inventory.command', replayInventoryCommand);
}
