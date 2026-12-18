/**
 * Task API operation bindings (Part 4).
 *
 * All paths are verified against contracts/api/openapi.json.
 * Every write is scoped to account + workspaceId + organizationId via the path.
 * Idempotency keys are caller-supplied (UUID v4, stable per-action across retries).
 * No Socket.IO connections, no invented enums, no guessed routes.
 */

import {z} from 'zod';

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import type {AdvancedPayload} from '../editor/advanced/advancedCreate';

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
  TaskDraftSchema,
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

/**
 * POST /tasks/query — paged task list. Repo unit 10 fix: this was
 * `/workspaces/{id}/tasks/query`, a route the backend does not have; the real
 * route takes `workspaceId` in the body (tasks.controller.ts queryTasks).
 */
export async function queryTasks(
  scope: ConfirmedScope,
  body: {
    statusCategory?: string;
    projectId?: string;
    taskListId?: string;
    assigneeId?: string;
    search?: string;
    offset?: number;
    limit?: number;
  },
): Promise<ApiResult<TaskQueryResponse> | null> {
  const {stillCurrent, result} = await scopedWrite(scope, apiPaths.taskQuery(), TaskQueryResponseSchema, {
    method: 'POST',
    body: {...body, workspaceId: scope.workspaceId},
  });
  if (!stillCurrent) {
    return null;
  }
  return result;
}

/**
 * Tasks in the person's inbox list: POST /tasks/query {workspaceId, taskListId}.
 * Repo unit 10 fix: this was a GET to a route that does not exist.
 */
export async function fetchInboxTasks(
  scope: ConfirmedScope,
  taskListId: string,
  offset: number,
  limit: number,
): Promise<ApiResult<TaskQueryResponse> | null> {
  return queryTasks(scope, {taskListId, offset, limit});
}

// ---------------------------------------------------------------- create context

/** GET /api/v1/workspaces/{id}/tasks/create-context */
export async function fetchCreateContext(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<CreateContext> | null> {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/tasks/create-context`, CreateContextSchema, {signal});
}

// ---------------------------------------------------------------- task draft

/** GET /api/v1/workspaces/{id}/task-drafts */
export async function fetchTaskDraft(scope: ConfirmedScope, signal: AbortSignal, contextKey = 'global') {
  return scopedRead(scope, `${BASE}/workspaces/${scope.workspaceId}/task-drafts`, TaskDraftSchema.nullable(), {
    signal,
    query: {contextKey},
  });
}

/** PUT /api/v1/workspaces/{id}/task-drafts */
export async function saveTaskDraft(
  scope: ConfirmedScope,
  body: {contextKey: string; title?: string; draftData: Record<string, unknown> | string},
) {
  return scopedWrite(scope, `${BASE}/workspaces/${scope.workspaceId}/task-drafts`, AckSchema, {method: 'PUT', body});
}

/** DELETE /api/v1/workspaces/{id}/task-drafts */
export async function deleteTaskDraft(scope: ConfirmedScope, contextKey = 'global') {
  return scopedWrite(
    scope,
    `${BASE}/workspaces/${scope.workspaceId}/task-drafts?contextKey=${encodeURIComponent(contextKey)}`,
    AckSchema,
    {method: 'DELETE'},
  );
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
    /** Department the task belongs to (CreateUnifiedTaskDto.departmentIds). */
    departmentIds?: string[];
    estimatedMinutes?: number;
    idempotencyKey: string;
    draftId?: string;
    // Repo unit 11: fields a resolved template carries into the create (CreateUnifiedTaskDto).
    templateId?: string;
    checklists?: Array<{title: string; items?: Array<{title: string}>}>;
    subtasks?: Array<{title: string}>;
    requiresCompletionProof?: boolean;
    completionProofType?: string;
    completionProofPrompt?: string;
    /** Answer to WORKLOAD_CONFIRMATION_REQUIRED after the person confirms (CreateTaskDto). */
    overrideOverloadWarning?: boolean;
  } & Omit<AdvancedPayload, 'checklists' | 'subtasks' | 'estimatedMinutes' | 'requiresCompletionProof' | 'completionProofType' | 'completionProofPrompt'>,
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

/**
 * PATCH /checklist-items/{itemId} {isCompleted}. Repo unit 10 fix: this was
 * `/checklists/{checklistId}/items/{itemId}`, which the backend does not route.
 */
export async function toggleChecklistItem(scope: ConfirmedScope, _checklistId: string, itemId: string, isCompleted: boolean) {
  return scopedWrite(scope, apiPaths.checklistItem(itemId), AckSchema, {
    method: 'PATCH',
    body: {isCompleted},
  });
}

/** POST /api/v1/checklists/{checklistId}/items */
export async function addChecklistItem(scope: ConfirmedScope, checklistId: string, title: string) {
  return scopedWrite(scope, `${BASE}/checklists/${checklistId}/items`, AckSchema, {method: 'POST', body: {title}});
}

// ---------------------------------------------------------------- labels

/**
 * GET /workspaces/{id}/labels. Repo unit 10 fix: the backend returns a plain
 * array (labels.service.ts listLabels), not `{labels}`; the old schema rejected
 * every answer. Kept as an alias of the unit 10 picker read (one binding per operation).
 */
export {fetchLabels as fetchWorkspaceLabels} from './collaboration';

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

/**
 * DELETE /relationships/{relationshipId}. Repo unit 10 fix: `/task-relationships/{id}`
 * is not routed by the backend. Alias of the unit 10 binding (one binding per operation).
 */
export {deleteRelationship as removeRelationship} from './collaboration';

// ---------------------------------------------------------------- dependencies

/** GET /api/v1/tasks/{taskId}/dependencies */
export async function fetchDependencies(scope: ConfirmedScope, taskId: string, signal: AbortSignal): Promise<ApiResult<Dependencies> | null> {
  return scopedRead(scope, `${BASE}/tasks/${taskId}/dependencies`, DependenciesSchema, {signal});
}

/**
 * POST /tasks/{predecessorTaskId}/dependencies {successorTaskId, dependencyType?, lagMinutes?}.
 * Repo unit 10 fix: the path task is the predecessor; `predecessorTaskId` in the body
 * was rejected by the whitelist validator (CreateDependencyDto has no such field).
 */
export async function addDependency(
  scope: ConfirmedScope,
  predecessorTaskId: string,
  body: {successorTaskId: string; dependencyType?: string; lagMinutes?: number},
) {
  return scopedWrite(scope, apiPaths.taskDependencies(predecessorTaskId), TaskIdentitySchema, {method: 'POST', body});
}

/**
 * DELETE /dependencies/{dependencyId}. Repo unit 10 fix: `/task-dependencies/{id}` is
 * not routed by the backend. Alias of the unit 10 binding (one binding per operation).
 */
export {deleteDependency as removeDependency} from './collaboration';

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
