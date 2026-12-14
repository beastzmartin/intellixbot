/**
 * Replay of queued task writes (repo unit 10, DEC-133).
 *
 * Only two kinds are queued: a comment, and a simple-field PATCH. Both are
 * checked against the server before they are sent, so a replay never creates
 * a second copy or overwrites someone else's newer change:
 *
 *  - task.comment: POST /tasks/{id}/comments has no idempotency key. Before
 *    sending, the executor reads the comments; if the person's own comment with
 *    the same text (and parent) already exists from after the moment it was
 *    queued, the first attempt reached the server and nothing is sent again.
 *  - task.patch: PATCH /tasks/{id} carries the queued `expectedVersion`. If the
 *    task moved on, the change is applied only when the server already holds the
 *    same values (then it is "succeeded"); otherwise it becomes a conflict the
 *    person resolves in the edit sheet. Never last-write-wins.
 */

import type {ApiError} from '../../../api/client';
import {invalidateScoped} from '../../../api/scoped';
import type {OutboxMutation, TaskPatchPayload} from '../../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchComments, patchTask, postComment} from '../api/collaboration';
import type {TaskComment} from '../api/collabSchemas';
import type {TaskDetail} from '../api/schemas';
import {fetchTaskDetail} from '../api/tasks';

const CLOCK_SKEW_MS = 5 * 60_000;

function failureOutcome(error: ApiError, fallback: string): SyncHandlerOutcome {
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

/** True when the person's queued comment is already on the server. */
export function commentAlreadyDelivered(
  comments: ReadonlyArray<Pick<TaskComment, 'authorId' | 'content' | 'parentCommentId' | 'createdAt'>>,
  authorId: string,
  content: string,
  parentCommentId: string | undefined,
  queuedAt: string,
): boolean {
  const since = Date.parse(queuedAt) - CLOCK_SKEW_MS;
  return comments.some(
    c =>
      c.authorId === authorId &&
      c.content === content &&
      (c.parentCommentId ?? undefined) === (parentCommentId ?? undefined) &&
      Date.parse(c.createdAt) >= since,
  );
}

function sameInstant(a: unknown, b: unknown): boolean {
  if (a == null || b == null) {
    return a == null && b == null;
  }
  const ta = Date.parse(String(a));
  const tb = Date.parse(String(b));
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : String(a) === String(b);
}

/** True when the server record already holds every value the queued patch sets. */
export function patchAlreadyApplied(fresh: TaskDetail, patch: TaskPatchPayload['patch']): boolean {
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'title':
        if (fresh.title.trim() !== String(value ?? '').trim()) {
          return false;
        }
        break;
      case 'description':
        if ((fresh.description ?? '') !== (value ?? '')) {
          return false;
        }
        break;
      case 'priority':
        if ((fresh.priority ?? 'NONE') !== (value ?? 'NONE')) {
          return false;
        }
        break;
      case 'statusId':
        if ((fresh.statusId ?? fresh.status?.id ?? null) !== value) {
          return false;
        }
        break;
      case 'dueDate':
      case 'startDate':
        if (!sameInstant(fresh[key], value)) {
          return false;
        }
        break;
      case 'isAllDay':
        if ((fresh.isAllDay ?? true) !== value) {
          return false;
        }
        break;
      case 'dueTimezone':
        if ((fresh.dueTimezone ?? null) !== value) {
          return false;
        }
        break;
      case 'estimatedMinutes':
        if ((fresh.estimatedMinutes ?? null) !== value) {
          return false;
        }
        break;
      case 'hasExplicitTime':
        break; // derived from isAllDay; not returned by GET /tasks/{id}
      default:
        return false;
    }
  }
  return true;
}

export async function replayTaskComment(scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'task.comment') {
    return {outcome: 'failed', message: 'Not a queued comment.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued comment belongs to another workspace.'};
  }
  const {taskId, content, parentCommentId} = mutation.payload;
  const existing = await fetchComments(scope, taskId, undefined);
  if (existing == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!existing.ok) {
    return failureOutcome(existing, 'This task is no longer available.');
  }
  if (commentAlreadyDelivered(existing.data, scope.accountId, content, parentCommentId, mutation.queuedAt)) {
    invalidateScoped(['task-comments', taskId], scope);
    return {outcome: 'succeeded'};
  }
  const sent = await postComment(scope, taskId, {content, ...(parentCommentId != null ? {parentCommentId} : {})});
  if (sent.result.ok) {
    invalidateScoped(['task-comments', taskId], scope);
    return {outcome: 'succeeded'};
  }
  return failureOutcome(sent.result, 'The comment could not be posted.');
}

export async function replayTaskPatch(scope: ConfirmedScope, mutation: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (mutation.kind !== 'task.patch') {
    return {outcome: 'failed', message: 'Not a queued edit.'};
  }
  if (
    mutation.accountId !== scope.accountId ||
    mutation.workspaceId !== scope.workspaceId ||
    mutation.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued edit belongs to another workspace.'};
  }
  const {taskId, expectedVersion, patch} = mutation.payload;
  const fresh = await fetchTaskDetail(scope, taskId, new AbortController().signal);
  if (fresh == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!fresh.ok) {
    return failureOutcome(fresh, 'This task is no longer available.');
  }
  if (patchAlreadyApplied(fresh.data, patch)) {
    invalidateScoped(['task-detail', taskId], scope);
    return {outcome: 'succeeded'};
  }
  if (fresh.data.version !== expectedVersion) {
    invalidateScoped(['task-detail', taskId], scope);
    return {
      outcome: 'conflict',
      code: 'TASK_VERSION_CONFLICT',
      message: 'Someone changed this task while you were offline. Open it to review your edit.',
    };
  }
  const sent = await patchTask(scope, taskId, {...patch}, expectedVersion);
  invalidateScoped(['task-detail', taskId], scope);
  if (sent.result.ok) {
    return {outcome: 'succeeded'};
  }
  return failureOutcome(sent.result, 'The edit could not be saved.');
}

let registered = false;

export function registerTaskSyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('task.comment', replayTaskComment);
  offlineSyncEngine.registerKind('task.patch', replayTaskPatch);
}
