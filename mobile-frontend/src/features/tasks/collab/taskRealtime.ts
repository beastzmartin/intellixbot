/**
 * Realtime events for an open task (repo unit 10). Events are hints: they
 * only invalidate REST reads, never write state themselves.
 *
 * Verified against the backend (event name → emitter → where the task id is):
 *  - task.updated, task.assignee.added, task.assignee.removed, task.assignees.updated,
 *    task.labels.updated, task.attachment.added, task.moved, task.reparented,
 *    task.completed, task.reopened, task.archived, task.deleted
 *      tasks.service.ts emitTaskEvent → resourceType 'task', resourceId = taskId
 *  - comment.created   emitTaskEvent → resourceType 'task', resourceId = taskId
 *  - comment.reaction.added  toggleCommentReaction → resourceType 'comment', data.taskId
 *  - comment.typing.changed  realtime.gateway.ts typing:start/stop → {taskId, typingUsers[]}
 *  - task.viewers.changed    realtime.gateway.ts viewing:start/stop → {taskId, viewers[]}
 * The last two are sent only to the `task:{id}` room, which the screen joins.
 */

import type {RealtimeDomainEvent} from '../../../infrastructure/realtime/realtimeClient';

export const TASK_EVENT_NAMES = [
  'task.updated',
  'task.assignee.added',
  'task.assignee.removed',
  'task.assignees.updated',
  'task.labels.updated',
  'task.attachment.added',
  'task.moved',
  'task.reparented',
  'task.completed',
  'task.reopened',
  'task.archived',
  'task.deleted',
  'task.viewers.changed',
  'comment.created',
  'comment.reaction.added',
  'comment.typing.changed',
] as const;

export type TaskEventName = (typeof TASK_EVENT_NAMES)[number];

/** The REST reads an event makes stale. */
export type TaskReadKey = 'detail' | 'comments' | 'attachments' | 'activity' | 'watchers';

function isTaskEventName(name: string): name is TaskEventName {
  return (TASK_EVENT_NAMES as ReadonlyArray<string>).includes(name);
}

/** The task id an event is about, from the fields each emitter actually sets. */
export function eventTaskId(event: RealtimeDomainEvent): string | null {
  if (event.resourceType === 'task' && event.resourceId != null) {
    return event.resourceId;
  }
  const fromData = event.data?.taskId;
  return typeof fromData === 'string' ? fromData : null;
}

/**
 * Routes one event for the open task: null when it is unsupported, from
 * another workspace, or about another task; otherwise what to refresh.
 */
export function routeTaskEvent(
  event: RealtimeDomainEvent,
  taskId: string,
  workspaceId: string,
): {name: TaskEventName; refresh: TaskReadKey[]} | null {
  if (!isTaskEventName(event.eventType)) {
    return null;
  }
  if (event.workspaceId != null && event.workspaceId !== workspaceId) {
    return null;
  }
  if (eventTaskId(event) !== taskId) {
    return null;
  }
  switch (event.eventType) {
    case 'comment.created':
      return {name: event.eventType, refresh: ['comments', 'activity']};
    case 'comment.reaction.added':
      return {name: event.eventType, refresh: ['comments']};
    case 'comment.typing.changed':
    case 'task.viewers.changed':
      return {name: event.eventType, refresh: []};
    case 'task.attachment.added':
      return {name: event.eventType, refresh: ['attachments', 'activity']};
    case 'task.assignee.added':
    case 'task.assignee.removed':
    case 'task.assignees.updated':
      return {name: event.eventType, refresh: ['detail', 'activity', 'watchers']};
    default:
      return {name: event.eventType, refresh: ['detail', 'activity']};
  }
}

/** Names from a presence list (`typingUsers` / `viewers`), excluding the signed-in person. */
export function presenceNames(event: RealtimeDomainEvent, field: 'typingUsers' | 'viewers', selfId: string): string[] {
  const raw = event.data?.[field];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: string[] = [];
  for (const u of raw) {
    if (typeof u === 'object' && u !== null) {
      const r = u as Record<string, unknown>;
      if (typeof r.id === 'string' && r.id !== selfId) {
        out.push(typeof r.displayName === 'string' && r.displayName !== '' ? r.displayName : 'Someone');
      }
    }
  }
  return out;
}
