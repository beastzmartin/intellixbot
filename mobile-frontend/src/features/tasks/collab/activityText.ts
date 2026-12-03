/**
 * Readable lines for GET /tasks/{id}/activity rows (repo unit 10).
 * Activity types are kept as text from the server; unknown types fall back
 * to a neutral sentence instead of a raw code. Values are shown only when the
 * server sent them (custom-field values are already masked server-side).
 */

import type {TaskActivity} from '../api/collabSchemas';

const FIELD_NAMES: Record<string, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  statusId: 'status',
  status: 'status',
  dueDate: 'due date',
  startDate: 'start date',
  estimatedMinutes: 'estimate',
  projectId: 'project',
  taskListId: 'list',
  assignees: 'assignees',
  labels: 'labels',
};

const TYPE_TEXT: Record<string, string> = {
  'task.created': 'created the task',
  'task.completed': 'completed the task',
  'task.reopened': 'reopened the task',
  'task.archived': 'archived the task',
  'task.restored': 'restored the task',
  'task.deleted': 'moved the task to trash',
  'task.restored_from_trash': 'restored the task from trash',
  'task.moved': 'moved the task',
  'task.reparented': 'changed the parent task',
  'task.duplicated': 'duplicated the task',
  'task.assignee.added': 'added an assignee',
  'task.assignee.removed': 'removed an assignee',
  'task.assignees.updated': 'changed the assignees',
  'task.labels.updated': 'changed the labels',
  'task.attachment.added': 'attached a file',
  'task.attachment.removed': 'removed a file',
  'comment.created': 'commented',
  'comment.deleted': 'deleted a comment',
};

function clip(v: string | null | undefined, max = 60): string | null {
  if (v == null || v === '') {
    return null;
  }
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

export function describeActivity(a: Pick<TaskActivity, 'activityType' | 'changedField' | 'previousValue' | 'newValue' | 'actor'>): string {
  const who = a.actor?.displayName ?? 'Someone';
  const known = TYPE_TEXT[a.activityType];
  if (known != null) {
    return `${who} ${known}`;
  }
  if (a.changedField != null) {
    const field = FIELD_NAMES[a.changedField] ?? 'a field';
    const to = clip(a.newValue);
    const from = clip(a.previousValue);
    if (to != null && from != null) {
      return `${who} changed the ${field} from “${from}” to “${to}”`;
    }
    if (to != null) {
      return `${who} set the ${field} to “${to}”`;
    }
    return `${who} cleared the ${field}`;
  }
  return `${who} updated the task`;
}
