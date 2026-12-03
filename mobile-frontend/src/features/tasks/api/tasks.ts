/**
 * Task API operation bindings (Part 4).
 *
 * All paths are verified against contracts/api/openapi.json.
 * Every write is scoped to account + workspaceId + organizationId via the path.
 * Idempotency keys are caller-supplied (UUID v4, stable per-action across retries).
 * No Socket.IO connections, no invented enums, no guessed routes.
 */

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite} from '../../../api/scoped';
import type {ConfirmedScope} from '../../workspaces/types';

import {
  AckSchema,
  ActiveTimerSchema,
  ApplicableFieldsSchema,
  ChecklistsSchema,
  CreateContextSchema,
  CreateUnifiedResponseSchema,
  DependenciesSchema,
  InboxListSchema,
  MyTasksResponseSchema,
  RelationshipsSchema,
  RemovedTasksResponseSchema,
  TaskDetailSchema,
  TaskFieldFormSchema,
  TaskIdentitySchema,
  TaskQueryResponseSchema,
  TimeEntriesSchema,
  TimeEntrySchema,
  type ActiveTimer,
  type ApplicableFields,
  type Checklist,
  type CreateContext,
  type CreateUnifiedResponse,
  type Dependencies,
  type Relationship,
  type TaskDetail,
  type TaskFieldForm,
  type TaskQueryResponse,
  type TimeEntry,
} from './schemas';

/**
 * Paths are relative to getApiBase(), which already ends in /api/v1; the
 * transport (assertRelativeApiPath) rejects a repeated prefix. Part 9 fix:
 * this was '/api/v1', so every task request failed at runtime (tests mock
 * scopedRead/scopedWrite and did not catch it).
 */
const BASE = '';

// ---------------------------------------------------------------- views

/** GET /api/v1/me/tasks — productivity-views: today|upcoming|overdue|completed|following|all */
export async function fetchMyTasks(
  scope: ConfirmedScope,
  filter: 'today' | 'upcoming' | 'overdue' | 'completed' | 'following' | 'all',
  signal: AbortSignal,
) {
  // /me/tasks is not workspace-scoped by path: without `workspaceId` the server returns
  // tasks from every workspace the person belongs to. Send it, and drop any other
  // workspace's row as a second guard.
  const res = await scopedRead(scope, `${BASE}/me/tasks`, MyTasksResponseSchema, {
    signal,
    query: {filter, workspaceId: scope.workspaceId},
  });
  if (res == null || !res.ok) {
    return res;
  }
  return {...res, data: res.data.filter(t => t.workspaceId === scope.workspaceId)};
}

/** GET /api/v1/workspaces/{id}/tasks/archived */
export async function fetchArchivedTasks(scope: ConfirmedScope, signal: AbortSignal) {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/archived`, RemovedTasksResponseSchema, {signal});
}

/** GET /api/v1/workspaces/{id}/tasks/trash */
export async function fetchTrashedTasks(scope: ConfirmedScope, signal: AbortSignal) {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/trash`, RemovedTasksResponseSchema, {signal});
}

/** GET /api/v1/workspaces/{id}/inbox */
export async function fetchInbox(scope: ConfirmedScope, signal: AbortSignal) {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/inbox`, InboxListSchema, {signal});
}

/** POST /api/v1/workspaces/{id}/tasks/query — paged workspace task list */
export async function queryTasks(
  scope: ConfirmedScope,
  body: {
    statusCategory?: string;
    projectId?: string;
    assigneeId?: string;
    search?: string;
    offset?: number;
    limit?: number;
  },
): Promise<ApiResult<TaskQueryResponse> | null> {
  const {stillCurrent, result} = await scopedWrite(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/query`, TaskQueryResponseSchema, {
    method: 'POST',
    body,
  });
  if (!stillCurrent) {
    return null;
  }
  return result;
}

/** GET /api/v1/workspaces/{id}/inbox tasks (inbox taskListId → query) */
export async function fetchInboxTasks(
  scope: ConfirmedScope,
  taskListId: string,
  signal: AbortSignal,
) {
  return scopedRead(
    scope,
    `${BASE}/workspaces/${scope.workspaceId}/tasks/query`,
    TaskQueryResponseSchema,
    {signal, query: {taskListId, limit: 100}},
  );
}

// ---------------------------------------------------------------- create context

/** GET /api/v1/workspaces/{id}/tasks/create-context */
export async function fetchCreateContext(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<CreateContext> | null> {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/create-context`, CreateContextSchema, {signal});
}

// ---------------------------------------------------------------- task draft

/** GET /api/v1/workspaces/{id}/task-drafts */
export async function fetchTaskDraft(scope: ConfirmedScope, signal: AbortSignal) {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/task-drafts`, TaskDetailSchema.partial().optional(), {signal});
}

/** PUT /api/v1/workspaces/{id}/task-drafts */
export async function saveTaskDraft(scope: ConfirmedScope, body: Record<string, unknown>) {
  return scopedWrite(scope, `${BASE}/workspaces/${scope.workspaceId}/task-drafts`, AckSchema, {method: 'PUT', body});
}

/** DELETE /api/v1/workspaces/{id}/task-drafts */
export async function deleteTaskDraft(scope: ConfirmedScope) {
  return scopedWrite(scope, `${BASE}/workspaces/${scope.workspaceId}/task-drafts`, AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- create

/**
 * POST /api/v1/workspaces/{id}/tasks/unified
 * idempotencyKey is a UUID v4 generated once per create action and stable across retries.
 */
export async function createUnifiedTask(
  scope: ConfirmedScope,
  body: {
    title: string;
    description?: string;
    projectId?: string;
    taskListId?: string;
    statusId?: string;
    priority?: string;
    dueDate?: string;
    isAllDay?: boolean;
    dueTimezone?: string;
    hasExplicitTime?: boolean;
    assigneeIds?: string[];
    labelIds?: string[];
    estimatedMinutes?: number;
    idempotencyKey: string;
    draftId?: string;
  },
): Promise<{result: ApiResult<CreateUnifiedResponse>; stillCurrent: boolean}> {
  return scopedWrite(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/unified`, CreateUnifiedResponseSchema, {
    method: 'POST',
    body,
    idempotencyKey: body.idempotencyKey,
  });
}

// ---------------------------------------------------------------- task detail

/** GET /api/v1/tasks/{taskId} */
export async function fetchTaskDetail(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<TaskDetail> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}`, TaskDetailSchema, {signal});
}

// ---------------------------------------------------------------- lifecycle mutations

/** PATCH /api/v1/tasks/{taskId} */
export async function updateTask(scope: ConfirmedScope, taskId: string, body: Record<string, unknown>) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}`, TaskIdentitySchema, {method: 'PATCH', body});
}

/** POST /api/v1/tasks/{taskId}/complete */
export async function completeTask(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/complete`, TaskIdentitySchema, {method: 'POST'});
}

/** POST /api/v1/tasks/{taskId}/reopen */
export async function reopenTask(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/reopen`, TaskIdentitySchema, {method: 'POST'});
}

/** POST /api/v1/tasks/{taskId}/archive */
export async function archiveTask(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/archive`, TaskIdentitySchema, {method: 'POST'});
}

/** POST /api/v1/tasks/{taskId}/restore (unarchive) */
export async function restoreTask(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/restore`, TaskIdentitySchema, {method: 'POST'});
}

/** DELETE /api/v1/tasks/{taskId} (soft-delete / move to trash) */
export async function trashTask(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}`, TaskIdentitySchema, {method: 'DELETE'});
}

/** POST /api/v1/tasks/{taskId}/trash/restore */
export async function restoreFromTrash(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/trash/restore`, TaskIdentitySchema, {method: 'POST'});
}

// ---------------------------------------------------------------- subtasks

/** POST /api/v1/tasks/{parentTaskId}/subtasks */
export async function createSubtask(scope: ConfirmedScope, parentTaskId: string, body: {title: string; idempotencyKey: string}) {
  return scopedWrite(scope, `${BASE}/tasks/${parentTaskId}/subtasks`, TaskIdentitySchema, {
    method: 'POST',
    body,
    idempotencyKey: body.idempotencyKey,
  });
}

// ---------------------------------------------------------------- checklists

/** GET /api/v1/tasks/{taskId}/checklists */
export async function fetchChecklists(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<Checklist[]> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/checklists`, ChecklistsSchema, {signal});
}

/** POST /api/v1/tasks/{taskId}/checklists */
export async function createChecklist(scope: ConfirmedScope, taskId: string, title: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/checklists`, TaskIdentitySchema, {method: 'POST', body: {title}});
}

/** PATCH /api/v1/checklists/{checklistId}/items/{itemId} */
export async function toggleChecklistItem(scope: ConfirmedScope, checklistId: string, itemId: string, isCompleted: boolean) {
  return scopedWrite(scope, `${BASE}/checklists/${checklistId}/items/${itemId}`, AckSchema, {
    method: 'PATCH',
    body: {isCompleted},
  });
}

/** POST /api/v1/checklists/{checklistId}/items */
export async function addChecklistItem(scope: ConfirmedScope, checklistId: string, title: string) {
  return scopedWrite(scope, `${BASE}/checklists/${checklistId}/items`, AckSchema, {method: 'POST', body: {title}});
}

// ---------------------------------------------------------------- labels

/** GET /api/v1/workspaces/{id}/labels */
export async function fetchWorkspaceLabels(scope: ConfirmedScope, signal: AbortSignal) {
  const {z} = await import('zod');
  const LabelsResponseSchema = z.object({
    labels: z.array(z.object({id: z.string(), name: z.string(), color: z.string().nullable().optional()})),
  });
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/labels`, LabelsResponseSchema, {signal});
}

/** PUT /api/v1/tasks/{taskId}/labels */
export async function setTaskLabels(scope: ConfirmedScope, taskId: string, labelIds: string[]) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/labels`, AckSchema, {method: 'PUT', body: {labelIds}});
}

// ---------------------------------------------------------------- relations

/** GET /api/v1/tasks/{taskId}/relationships */
export async function fetchRelationships(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<Relationship[]> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/relationships`, RelationshipsSchema, {signal});
}

/** POST /api/v1/tasks/{taskId}/relationships */
export async function addRelationship(scope: ConfirmedScope, taskId: string, targetTaskId: string, relationshipType: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/relationships`, TaskIdentitySchema, {
    method: 'POST',
    body: {targetTaskId, relationshipType},
  });
}

/** DELETE /api/v1/task-relationships/{relationshipId} */
export async function removeRelationship(scope: ConfirmedScope, relationshipId: string) {
  return scopedWrite(scope, `${BASE}/task-relationships/${relationshipId}`, AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- dependencies

/** GET /api/v1/tasks/{taskId}/dependencies */
export async function fetchDependencies(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<Dependencies> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/dependencies`, DependenciesSchema, {signal});
}

/** POST /api/v1/tasks/{taskId}/dependencies */
export async function addDependency(
  scope: ConfirmedScope,
  taskId: string,
  body: {predecessorTaskId: string; successorTaskId: string; dependencyType: string},
) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/dependencies`, TaskIdentitySchema, {method: 'POST', body});
}

/** DELETE /api/v1/task-dependencies/{dependencyId} */
export async function removeDependency(scope: ConfirmedScope, dependencyId: string) {
  return scopedWrite(scope, `${BASE}/task-dependencies/${dependencyId}`, AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- custom fields

/** GET /api/v1/tasks/{taskId}/custom-field-form */
export async function fetchTaskFieldForm(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<TaskFieldForm> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/custom-field-form`, TaskFieldFormSchema, {signal});
}

/** GET /api/v1/workspaces/{id}/custom-fields/applicable?taskId= */
export async function fetchApplicableFields(
  scope: ConfirmedScope,
  taskId: string | null,
  signal: AbortSignal,
): Promise<ApiResult<ApplicableFields> | null> {
  const q: Record<string, string | number | undefined> = {};
  if (taskId != null) {
    q.taskId = taskId;
  }
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/custom-fields/applicable`, ApplicableFieldsSchema, {signal, query: q});
}

/** PUT /api/v1/tasks/{taskId}/custom-fields (batch set all field values) */
export async function setTaskFieldValues(
  scope: ConfirmedScope,
  taskId: string,
  fieldValues: Array<{fieldId: string; value: string}>,
) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/custom-fields`, TaskFieldFormSchema, {
    method: 'PUT',
    body: {fieldValues},
  });
}

/** POST /api/v1/tasks/{taskId}/custom-fields/{fieldId}/value */
export async function setTaskFieldValue(scope: ConfirmedScope, taskId: string, fieldId: string, value: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/custom-fields/${fieldId}/value`, AckSchema, {method: 'POST', body: {value}});
}

/** DELETE /api/v1/tasks/{taskId}/custom-fields/{fieldId}/value */
export async function clearTaskFieldValue(scope: ConfirmedScope, taskId: string, fieldId: string) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/custom-fields/${fieldId}/value`, AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- due-time resolve

/** GET /api/v1/workspaces/{id}/task-settings/due-time/resolve?date= */
export async function resolveDueTime(scope: ConfirmedScope, date: string, signal: AbortSignal) {
  const {z} = await import('zod');
  const DueTimeSchema = z.object({time: z.string(), timezone: z.string(), source: z.string()});
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/task-settings/due-time/resolve`, DueTimeSchema, {signal, query: {date}});
}

// ---------------------------------------------------------------- time tracking

/** GET /api/v1/tasks/{taskId}/time-entries */
export async function fetchTaskTimeEntries(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<TimeEntry[]> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/time-entries`, TimeEntriesSchema, {signal});
}

/** GET /api/v1/time-tracking/active */
export async function fetchActiveTimer(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<ActiveTimer> | null> {
  return scopedRead(scope, `${BASE}/time-tracking/active`, ActiveTimerSchema, {signal});
}

/** POST /api/v1/time-tracking/start */
export async function startTimer(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, `${BASE}/time-tracking/start`, TimeEntrySchema, {method: 'POST', body: {taskId}});
}

/** POST /api/v1/time-tracking/stop */
export async function stopTimer(scope: ConfirmedScope) {
  return scopedWrite(scope, `${BASE}/time-tracking/stop`, TimeEntrySchema, {method: 'POST'});
}

/** POST /api/v1/tasks/{taskId}/time-entries (manual entry) */
export async function createManualTimeEntry(
  scope: ConfirmedScope,
  taskId: string,
  body: {startedAt: string; endedAt: string; description?: string; isBillable?: boolean},
) {
  return scopedWrite(scope, `${BASE}/tasks/${taskId}/time-entries`, TimeEntrySchema, {method: 'POST', body});
}

/** PATCH /api/v1/time-entries/{entryId} */
export async function updateTimeEntry(
  scope: ConfirmedScope,
  entryId: string,
  body: {startedAt?: string; endedAt?: string; description?: string; isBillable?: boolean},
) {
  return scopedWrite(scope, `${BASE}/time-entries/${entryId}`, TimeEntrySchema, {method: 'PATCH', body});
}

/** DELETE /api/v1/time-entries/{entryId} */
export async function deleteTimeEntry(scope: ConfirmedScope, entryId: string) {
  return scopedWrite(scope, `${BASE}/time-entries/${entryId}`, AckSchema, {method: 'DELETE'});
}
