/**
 * Replay of queued checklist writes (repo unit 11, DEC-137). Each replay
 * re-reads the task's checklists first and only sends when the queued change
 * still fits the canonical list (checklistOrder.ts). Proof, review, location
 * and recurrence are never queued.
 */

import type {ApiError} from '../../../api/client';
import {invalidateScoped} from '../../../api/scoped';
import type {OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchChecklistsFull, reorderChecklistItems, updateChecklistItem} from '../api/unit11';

import {decideReorderReplay, decideToggleReplay} from './checklistOrder';

function failure(error: ApiError, fallback: string): SyncHandlerOutcome {
  if (error.isNetworkError || error.isCancelled || error.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  if (error.status === 403 && error.problem.code === 'REAUTH_REQUIRED') {
    return {outcome: 'reauth_required'};
  }
  if (error.status === 409) {
    return {outcome: 'conflict', code: error.problem.code ?? 'CONFLICT', message: error.problem.detail ?? fallback};
  }
  return {outcome: 'failed', code: error.problem.code, message: error.problem.detail ?? fallback};
}

async function canonical(scope: ConfirmedScope, taskId: string) {
  return fetchChecklistsFull(scope, taskId, false, undefined);
}

export async function replayChecklistToggle(scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'checklist.toggle') {
    return {outcome: 'failed', message: 'Not a queued checklist toggle.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued checklist toggle belongs to another workspace.'};
  }
  const {taskId, checklistId, itemId, isCompleted} = mutation.payload;
  const r = await canonical(scope, taskId);
  if (r == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!r.ok) {
    return failure(r, 'This checklist is no longer available.');
  }
  const item = r.data.find(c => c.id === checklistId)?.items.find(i => i.id === itemId) ?? null;
  const decision = decideToggleReplay(isCompleted, item);
  invalidateScoped(['task-checklists', taskId], scope);
  if (decision === 'already_done') {
    return {outcome: 'succeeded'};
  }
  if (decision === 'gone') {
    return {outcome: 'failed', code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'This checklist item was removed or archived.'};
  }
  if (decision === 'conflict') {
    return {outcome: 'conflict', code: 'CHECKLIST_PROOF_REQUIRED', message: 'This item needs proof or review now. Open the task to finish it.'};
  }
  const sent = await updateChecklistItem(scope, itemId, {isCompleted});
  return sent.result.ok ? {outcome: 'succeeded'} : failure(sent.result, 'The checklist item could not be updated.');
}

export async function replayChecklistReorder(scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'checklist.reorder') {
    return {outcome: 'failed', message: 'Not a queued checklist reorder.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued checklist reorder belongs to another workspace.'};
  }
  const {taskId, checklistId, orderedItemIds} = mutation.payload;
  const r = await canonical(scope, taskId);
  if (r == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!r.ok) {
    return failure(r, 'This checklist is no longer available.');
  }
  const current = r.data.find(c => c.id === checklistId);
  const active = current == null ? null : current.items.filter(i => i.isArchived !== true).map(i => i.id);
  const decision = decideReorderReplay(orderedItemIds, active);
  invalidateScoped(['task-checklists', taskId], scope);
  if (decision === 'already_done') {
    return {outcome: 'succeeded'};
  }
  if (decision === 'gone') {
    return {outcome: 'failed', code: 'CHECKLIST_NOT_FOUND', message: 'This checklist was removed.'};
  }
  if (decision === 'conflict') {
    return {outcome: 'conflict', code: 'CHECKLIST_CHANGED', message: 'Items were added or removed meanwhile; your order was not applied.'};
  }
  const sent = await reorderChecklistItems(scope, checklistId, [...orderedItemIds]);
  return sent.result.ok ? {outcome: 'succeeded'} : failure(sent.result, 'The order could not be saved.');
}

let registered = false;

export function registerChecklistSyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('checklist.toggle', replayChecklistToggle);
  offlineSyncEngine.registerKind('checklist.reorder', replayChecklistReorder);
}
