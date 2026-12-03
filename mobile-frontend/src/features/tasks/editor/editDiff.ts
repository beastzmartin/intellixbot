/**
 * Edit model for EditTaskSheet (repo unit 10).
 *
 * A draft starts from the latest detail snapshot. Each field is either
 * untouched (not sent), set to a value, or cleared (sent as `null`, or `''`
 * for text the backend stores as text). `buildEditPatch` sends only the fields
 * the person changed, so a field someone else changed meanwhile is never
 * overwritten with the stale snapshot value.
 *
 * Assignees and labels are not part of the PATCH: they have their own
 * operations (POST/DELETE /tasks/{id}/assignees, PUT /tasks/{id}/labels) so a
 * failure there can be rolled back on its own.
 */

import type {TaskDetail} from '../api/schemas';

/** Fields PATCH /tasks/{id} accepts (UpdateTaskDto) that the mobile editor offers. */
export interface EditableFields {
  title: string;
  description: string | null;
  priority: string | null;
  statusId: string | null;
  dueDate: string | null;
  isAllDay: boolean;
  dueTimezone: string | null;
  startDate: string | null;
  estimatedMinutes: number | null;
  projectId: string | null;
  taskListId: string | null;
}

export type EditableKey = keyof EditableFields;

export const EDITABLE_KEYS: ReadonlyArray<EditableKey> = [
  'title',
  'description',
  'priority',
  'statusId',
  'dueDate',
  'isAllDay',
  'dueTimezone',
  'startDate',
  'estimatedMinutes',
  'projectId',
  'taskListId',
];

/**
 * "Simple" fields: plain value edits that may be queued offline (PATCH with
 * `expectedVersion` is replay-safe: a stale replay answers 409 and is shown,
 * never applied). Project/list changes are moves and stay online.
 */
export const SIMPLE_FIELD_KEYS: ReadonlyArray<EditableKey> = [
  'title',
  'description',
  'priority',
  'statusId',
  'dueDate',
  'isAllDay',
  'dueTimezone',
  'startDate',
  'estimatedMinutes',
];

export function snapshotFromDetail(task: TaskDetail): EditableFields {
  return {
    title: task.title,
    description: task.description ?? null,
    priority: task.priority ?? null,
    statusId: task.statusId ?? task.status?.id ?? null,
    dueDate: task.dueDate ?? null,
    isAllDay: task.isAllDay ?? true,
    dueTimezone: task.dueTimezone ?? null,
    startDate: task.startDate ?? null,
    estimatedMinutes: task.estimatedMinutes ?? null,
    projectId: task.projectId ?? task.project?.id ?? null,
    taskListId: task.taskList?.id ?? null,
  };
}

function normaliseText(v: string | null): string | null {
  if (v == null) {
    return null;
  }
  return v.trim() === '' ? null : v;
}

function same(key: EditableKey, a: EditableFields[EditableKey], b: EditableFields[EditableKey]): boolean {
  if (key === 'description') {
    return normaliseText(a as string | null) === normaliseText(b as string | null);
  }
  if (key === 'title') {
    return String(a).trim() === String(b).trim();
  }
  return a === b;
}

/** The keys whose draft value differs from the base snapshot. */
export function dirtyKeys(base: EditableFields, draft: EditableFields): EditableKey[] {
  return EDITABLE_KEYS.filter(k => !same(k, base[k], draft[k]));
}

export type PatchValue = string | number | boolean | null;

/**
 * The PATCH body for the dirty fields only.
 *  - A field the person emptied is sent as `null` (dueDate, startDate, estimate,
 *    priority→'NONE' is a value, not a clear) or `''` for description, which the
 *    backend stores as text.
 *  - The due-date group travels together: changing any of dueDate / isAllDay /
 *    dueTimezone sends all three plus `hasExplicitTime`, so the server never
 *    combines a new date with an old zone.
 *  - Project and task list are left out: see buildMoveRequest.
 */
export function buildEditPatch(base: EditableFields, draft: EditableFields): Record<string, PatchValue> {
  const dirty = new Set(dirtyKeys(base, draft));
  const patch: Record<string, PatchValue> = {};
  if (dirty.has('title')) {
    patch.title = draft.title.trim();
  }
  if (dirty.has('description')) {
    patch.description = normaliseText(draft.description) ?? '';
  }
  if (dirty.has('priority')) {
    patch.priority = draft.priority ?? 'NONE';
  }
  if (dirty.has('statusId') && draft.statusId != null) {
    patch.statusId = draft.statusId;
  }
  if (dirty.has('dueDate') || dirty.has('isAllDay') || dirty.has('dueTimezone')) {
    patch.dueDate = draft.dueDate;
    if (draft.dueDate != null) {
      patch.isAllDay = draft.isAllDay;
      patch.hasExplicitTime = !draft.isAllDay;
      patch.dueTimezone = draft.dueTimezone;
    }
  }
  if (dirty.has('startDate')) {
    patch.startDate = draft.startDate;
  }
  if (dirty.has('estimatedMinutes')) {
    patch.estimatedMinutes = draft.estimatedMinutes;
  }
  // Project / task list are NOT patched: a move goes through POST /tasks/{id}/move
  // (task.move + project access + assignee eligibility policy). See buildMoveRequest.
  return patch;
}

export interface MoveRequest {
  targetProjectId?: string | null;
  targetTaskListId?: string | null;
  detachFromProject?: boolean;
}

/**
 * The move to send when project or task list changed, else null. Project and
 * list travel together so the server never combines a new project with the
 * old project's list. Clearing the project detaches the task.
 */
export function buildMoveRequest(base: EditableFields, draft: EditableFields): MoveRequest | null {
  const dirty = new Set(dirtyKeys(base, draft));
  if (!dirty.has('projectId') && !dirty.has('taskListId')) {
    return null;
  }
  if (draft.projectId == null) {
    return {detachFromProject: true};
  }
  return {targetProjectId: draft.projectId, targetTaskListId: draft.taskListId};
}

/** True when the patch only touches simple fields (eligible for the offline outbox). */
export function isSimpleFieldPatch(patch: Record<string, PatchValue>): boolean {
  const allowed = new Set<string>([...SIMPLE_FIELD_KEYS, 'hasExplicitTime']);
  const keys = Object.keys(patch);
  return keys.length > 0 && keys.every(k => allowed.has(k));
}

export function validateDraft(draft: EditableFields): Array<{field: EditableKey; message: string}> {
  const issues: Array<{field: EditableKey; message: string}> = [];
  if (draft.title.trim() === '') {
    issues.push({field: 'title', message: 'Title is required.'});
  } else if (draft.title.trim().length > 255) {
    issues.push({field: 'title', message: 'Title must be 255 characters or fewer.'});
  }
  if (draft.estimatedMinutes != null && (!Number.isInteger(draft.estimatedMinutes) || draft.estimatedMinutes < 0)) {
    issues.push({field: 'estimatedMinutes', message: 'Estimate must be a whole number of minutes.'});
  }
  return issues;
}

// ---------------------------------------------------------------- conflict recovery

export interface ConflictView {
  /** Fields the person changed. */
  mine: EditableKey[];
  /** Fields someone else changed since the draft's base. */
  theirs: EditableKey[];
  /** Fields both changed to different values: the person must choose. */
  overlapping: EditableKey[];
}

/** Compares the draft's base, the person's draft and the refreshed server record after a 409. */
export function describeConflict(base: EditableFields, draft: EditableFields, fresh: EditableFields): ConflictView {
  const mine = dirtyKeys(base, draft);
  const theirs = dirtyKeys(base, fresh);
  const overlapping = mine.filter(k => theirs.includes(k) && !same(k, draft[k], fresh[k]));
  return {mine, theirs, overlapping};
}

/**
 * Explicit reapplication: the person's changed fields on top of the fresh
 * record. The result is a new draft whose base is `fresh`; nothing is sent
 * until the person saves again (against the fresh version).
 */
export function reapplyOnFresh(base: EditableFields, draft: EditableFields, fresh: EditableFields): EditableFields {
  const next: EditableFields = {...fresh};
  for (const k of dirtyKeys(base, draft)) {
    (next as unknown as Record<string, unknown>)[k] = draft[k];
  }
  return next;
}

// ---------------------------------------------------------------- set membership (assignees, labels)

export interface SetDiff {
  add: string[];
  remove: string[];
}

export function diffSets(before: ReadonlyArray<string>, after: ReadonlyArray<string>): SetDiff {
  const b = new Set(before);
  const a = new Set(after);
  return {add: [...a].filter(x => !b.has(x)), remove: [...b].filter(x => !a.has(x))};
}

/**
 * Optimistic set state after some operations failed: start from what the
 * person asked for and undo only the failed parts.
 */
export function rollbackFailed(
  requested: ReadonlyArray<string>,
  diff: SetDiff,
  failed: {add: ReadonlyArray<string>; remove: ReadonlyArray<string>},
): string[] {
  const out = new Set(requested);
  for (const id of failed.add) {
    if (diff.add.includes(id)) {
      out.delete(id);
    }
  }
  for (const id of failed.remove) {
    if (diff.remove.includes(id)) {
      out.add(id);
    }
  }
  return [...out];
}
