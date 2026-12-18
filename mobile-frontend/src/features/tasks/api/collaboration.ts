/**
 * Repo unit 10 bindings: task editing, assignment, structure, watchers,
 * comments, attachments, activity and bulk operations.
 *
 * Every path comes from `apiPaths` (config/api.ts), relative to getApiBase(),
 * and was checked against the backend controller and contracts/api/openapi.json
 * (tests/unit/part10/contract-part10.test.ts). Workspace-scoped reads carry the
 * workspace in the path; task-scoped calls are authorised by the server against
 * the task's own workspace. Reads go through scopedRead (aborted on scope
 * change, late answers dropped); writes through scopedWrite (never aborted once
 * sent, `stillCurrent` reported).
 */

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import type {AdvancedPayload} from '../editor/advanced/advancedCreate';

import {
  AssignmentRowsSchema,
  BulkMoveResultSchema,
  BulkResultSchema,
  CreatedCommentSchema,
  CreatedNamedSchema,
  FileAssetSchema,
  LabelListSchema,
  PresignedUrlSchema,
  UploadedAssetSchema,
  PickerContextSchema,
  ReactionToggleSchema,
  StatusListSchema,
  TaskActivityListSchema,
  TaskAttachmentSchema,
  TaskAttachmentsSchema,
  TaskCommentsSchema,
  TaskIdOnlySchema,
  TaskListListSchema,
  WatchersSchema,
  type BulkMoveResult,
  type BulkResult,
  type FileAsset,
  type PickerContext,
} from './collabSchemas';
import {AckSchema, TaskQueryResponseSchema, TaskIdentitySchema, type TaskQueryResponse} from './schemas';

type Signal = AbortSignal | undefined;

// ---------------------------------------------------------------- picker reads

/**
 * GET /workspaces/{id}/tasks/create-context[?projectId] — projects, eligible members
 * (project policy applied when `projectId` is sent), statuses, labels, and the
 * selected project's task lists. One read serves every picker for a parent selection.
 */
export function fetchPickerContext(
  scope: ConfirmedScope,
  projectId: string | null,
  signal: Signal,
): Promise<ApiResult<PickerContext> | null> {
  return scopedRead(scope, apiPaths.workspaceTaskCreateContext(scope.workspaceId), PickerContextSchema, {
    signal,
    query: {projectId: projectId ?? undefined},
  });
}

/** GET /workspaces/{id}/task-statuses[?projectId] (workspace.read). Read only in this unit. */
export function fetchTaskStatuses(scope: ConfirmedScope, projectId: string | null, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceTaskStatuses(scope.workspaceId), StatusListSchema, {
    signal,
    query: {projectId: projectId ?? undefined},
  });
}

/** GET /workspaces/{id}/labels → plain array ordered by name (labels.service.ts listLabels). */
export function fetchLabels(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceLabels(scope.workspaceId), LabelListSchema, {signal});
}

/** GET /projects/{id}/task-lists (task_list.read). */
export function fetchProjectTaskLists(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.projectTaskLists(projectId), TaskListListSchema, {signal});
}

// ---------------------------------------------------------------- picker creates

/** POST /workspaces/{id}/labels {name, color?} (label.create, falls back to workspace.update on the server). */
export function createLabel(scope: ConfirmedScope, name: string) {
  return scopedWrite(scope, apiPaths.workspaceLabels(scope.workspaceId), CreatedNamedSchema, {
    method: 'POST',
    body: {name},
  });
}

/** PATCH /labels/{id} {name?, color?} (workspace.update). */
export function updateLabel(scope: ConfirmedScope, labelId: string, body: {name?: string; color?: string}) {
  return scopedWrite(scope, apiPaths.label(labelId), AckSchema, {method: 'PATCH', body});
}

/** DELETE /labels/{id} (workspace.update). */
export function deleteLabel(scope: ConfirmedScope, labelId: string) {
  return scopedWrite(scope, apiPaths.label(labelId), AckSchema, {method: 'DELETE'});
}

/** DELETE /tasks/{id}/labels/{labelId} (task.update). */
export function detachTaskLabel(scope: ConfirmedScope, taskId: string, labelId: string) {
  return scopedWrite(scope, apiPaths.taskLabel(taskId, labelId), AckSchema, {method: 'DELETE'});
}

/** POST /workspaces/{id}/projects {name} (project.create). */
export function createProject(scope: ConfirmedScope, name: string) {
  return scopedWrite(scope, apiPaths.workspaceProjects(scope.workspaceId), CreatedNamedSchema, {
    method: 'POST',
    body: {name},
  });
}

/** POST /projects/{id}/task-lists {name} (task_list.create). */
export function createTaskList(scope: ConfirmedScope, projectId: string, name: string) {
  return scopedWrite(scope, apiPaths.projectTaskLists(projectId), CreatedNamedSchema, {method: 'POST', body: {name}});
}

// ---------------------------------------------------------------- creates inside a parent

export interface ParentCreateBody extends AdvancedPayload {
  title: string;
  description?: string;
  statusId?: string;
  priority?: string;
  dueDate?: string;
  isAllDay?: boolean;
  dueTimezone?: string;
  hasExplicitTime?: boolean;
  assigneeIds?: string[];
  labelIds?: string[];
  taskListId?: string;
  idempotencyKey: string;
}

/** POST /projects/{projectId}/tasks (CreateTaskDto; `idempotencyKey` deduplicated by tasks.service.ts createTask). */
export function createTaskInProject(scope: ConfirmedScope, projectId: string, body: ParentCreateBody) {
  return scopedWrite(scope, apiPaths.projectTasks(projectId), TaskIdOnlySchema, {
    method: 'POST',
    body,
    idempotencyKey: body.idempotencyKey,
  });
}

/** POST /task-lists/{taskListId}/tasks (CreateTaskDto). */
export function createTaskInList(scope: ConfirmedScope, taskListId: string, body: ParentCreateBody) {
  // The list is in the path; CreateTaskDto would accept a body taskListId too, so never send a second one.
  const rest: Record<string, unknown> = {...body};
  delete rest.taskListId;
  return scopedWrite(scope, apiPaths.taskListTasks(taskListId), TaskIdOnlySchema, {
    method: 'POST',
    body: rest,
    idempotencyKey: body.idempotencyKey,
  });
}

// ---------------------------------------------------------------- edit

/** PATCH /tasks/{id} with `expectedVersion` (409 TASK_VERSION_CONFLICT carries `currentVersion`). */
export function patchTask(scope: ConfirmedScope, taskId: string, patch: Record<string, unknown>, expectedVersion: number) {
  return scopedWrite(scope, apiPaths.task(taskId), TaskIdentitySchema, {
    method: 'PATCH',
    body: {...patch, expectedVersion},
  });
}

// ---------------------------------------------------------------- assignees

/** POST /tasks/{id}/assignees {userIds} (task.assign; adds, never replaces). */
export function addAssignees(scope: ConfirmedScope, taskId: string, userIds: string[], overrideOverloadWarning = false) {
  return scopedWrite(scope, apiPaths.taskAssignees(taskId), AssignmentRowsSchema, {
    method: 'POST',
    body: overrideOverloadWarning ? {userIds, overrideOverloadWarning: true} : {userIds},
  });
}

/** DELETE /tasks/{id}/assignees/{userId} (task.assign). */
export function removeAssignee(scope: ConfirmedScope, taskId: string, userId: string) {
  return scopedWrite(scope, apiPaths.taskAssignee(taskId, userId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- structure

export type AssigneeConflictResolution = 'ABORT' | 'ADD_TO_PROJECT' | 'UNASSIGN_INELIGIBLE' | 'KEEP';

/** POST /tasks/{id}/move (task.move + project access). Online only. */
export function moveTask(
  scope: ConfirmedScope,
  taskId: string,
  body: {
    targetProjectId?: string | null;
    targetTaskListId?: string | null;
    detachFromProject?: boolean;
    assigneeConflictResolution?: AssigneeConflictResolution;
  },
) {
  return scopedWrite(scope, apiPaths.taskMove(taskId), TaskIdOnlySchema, {method: 'POST', body});
}

/** POST /tasks/{id}/reorder {sortOrder} (task.update). */
export function reorderTask(scope: ConfirmedScope, taskId: string, sortOrder: number) {
  return scopedWrite(scope, apiPaths.taskReorder(taskId), TaskIdOnlySchema, {method: 'POST', body: {sortOrder}});
}

/** POST /tasks/{id}/reparent {newParentTaskId: string|null} (null promotes to a root task). */
export function reparentTask(scope: ConfirmedScope, taskId: string, newParentTaskId: string | null) {
  return scopedWrite(scope, apiPaths.taskReparent(taskId), TaskIdOnlySchema, {method: 'POST', body: {newParentTaskId}});
}

/** POST /tasks/{id}/duplicate (task.create). */
export function duplicateTask(
  scope: ConfirmedScope,
  taskId: string,
  /** idempotencyKey names one copy: the same request again returns that copy. */
  body: {title?: string; includeSubtasks?: boolean; includeChecklists?: boolean; includeAssignees?: boolean; idempotencyKey?: string},
) {
  return scopedWrite(scope, apiPaths.taskDuplicate(taskId), TaskIdOnlySchema, {method: 'POST', body});
}

// ---------------------------------------------------------------- bulk

export interface BulkBody {
  taskIds: string[];
  complete?: boolean;
  isArchived?: boolean;
  moveToTrash?: boolean;
  addAssigneeId?: string;
  removeAssigneeId?: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
}

/** POST /tasks/bulk (task.update + per-task checks; all tasks must be in one workspace). Online only. */
export function bulkTasks(scope: ConfirmedScope, body: BulkBody): Promise<ScopedWriteResult<BulkResult>> {
  return scopedWrite(scope, apiPaths.taskBulk(), BulkResultSchema, {method: 'POST', body});
}

/** POST /tasks/bulk-move-project (per-task move; conflicts listed per task). Online only. */
export function bulkMoveProject(
  scope: ConfirmedScope,
  body: {taskIds: string[]; targetProjectId?: string | null; targetTaskListId?: string | null; detachFromProject?: boolean},
): Promise<ScopedWriteResult<BulkMoveResult>> {
  return scopedWrite(scope, apiPaths.taskBulkMoveProject(), BulkMoveResultSchema, {
    method: 'POST',
    body: {...body, assigneeConflictResolution: 'ABORT'},
  });
}

/**
 * POST /tasks/query — the task query engine. `workspaceId` is always sent, so the
 * query never crosses workspaces even where the backend would allow it.
 */
export async function queryWorkspaceTasks(
  scope: ConfirmedScope,
  body: {taskListId?: string; projectId?: string; search?: string; limit?: number; offset?: number; isArchived?: boolean},
): Promise<ApiResult<TaskQueryResponse> | null> {
  const {stillCurrent, result} = await scopedWrite(scope, apiPaths.taskQuery(), TaskQueryResponseSchema, {
    method: 'POST',
    body: {...body, workspaceId: scope.workspaceId},
  });
  if (!stillCurrent) {
    return null;
  }
  if (!result.ok) {
    return result;
  }
  return {...result, data: {...result.data, data: result.data.data.filter(t => t.workspaceId === scope.workspaceId)}};
}

// ---------------------------------------------------------------- watchers

/** GET /tasks/{id}/watchers (task.read). */
export function fetchWatchers(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskWatchers(taskId), WatchersSchema, {signal});
}

/** POST /tasks/{id}/watchers — no body watches yourself (task.read); `{userId}` adds someone else (task.update). */
export function addWatcher(scope: ConfirmedScope, taskId: string, userId?: string) {
  return scopedWrite(scope, apiPaths.taskWatchers(taskId), AckSchema, {
    method: 'POST',
    body: userId != null ? {userId} : {},
  });
}

/** PUT /tasks/{id}/watchers {userIds} — replaces the full list (task.update). */
export function setWatchers(scope: ConfirmedScope, taskId: string, userIds: string[]) {
  return scopedWrite(scope, apiPaths.taskWatchers(taskId), WatchersSchema, {method: 'PUT', body: {userIds}});
}

/** DELETE /tasks/{id}/watchers/{userId} (someone else: task.update). */
export function removeWatcher(scope: ConfirmedScope, taskId: string, userId: string) {
  return scopedWrite(scope, apiPaths.taskWatcher(taskId, userId), AckSchema, {method: 'DELETE'});
}

/** DELETE /tasks/{id}/watchers — stop watching yourself (task.read). */
export function unwatchSelf(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, apiPaths.taskWatchers(taskId), AckSchema, {method: 'DELETE', body: {}});
}

// ---------------------------------------------------------------- comments

/** GET /tasks/{id}/comments (task.read + project view). Unpaged on the server; the app pages locally. */
export function fetchComments(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskComments(taskId), TaskCommentsSchema, {signal});
}

/** POST /tasks/{id}/comments {content, parentCommentId?, voiceAttachmentId?, ...} (task.update). */
export function postComment(
  scope: ConfirmedScope,
  taskId: string,
  body: {
    content: string;
    parentCommentId?: string;
    voiceAttachmentId?: string;
    voiceDurationSeconds?: number;
    transcribe?: boolean;
  },
) {
  return scopedWrite(scope, apiPaths.taskComments(taskId), CreatedCommentSchema, {method: 'POST', body});
}

/** POST /tasks/{id}/comments/{commentId}/transcript/retry — author only; one attempt at a time on the server. */
export function retryVoiceTranscript(scope: ConfirmedScope, taskId: string, commentId: string) {
  return scopedWrite(scope, apiPaths.taskCommentTranscriptRetry(taskId, commentId), CreatedCommentSchema, {
    method: 'POST',
  });
}

/** PATCH /tasks/{id}/comments/{commentId}/transcript {transcript} — author only; the machine text is kept. */
export function editVoiceTranscript(scope: ConfirmedScope, taskId: string, commentId: string, transcript: string) {
  return scopedWrite(scope, apiPaths.taskCommentTranscript(taskId, commentId), CreatedCommentSchema, {
    method: 'PATCH',
    body: {transcript},
  });
}

/** POST /tasks/{id}/comments/{commentId}/reactions {emoji} — toggles (task.read). */
export function toggleReaction(scope: ConfirmedScope, taskId: string, commentId: string, emoji: string) {
  return scopedWrite(scope, apiPaths.taskCommentReactions(taskId, commentId), ReactionToggleSchema, {
    method: 'POST',
    body: {emoji},
  });
}

/** DELETE /comments/{id} (task.update + project edit; the server decides). */
export function deleteComment(scope: ConfirmedScope, commentId: string) {
  return scopedWrite(scope, apiPaths.comment(commentId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- attachments

/** GET /tasks/{id}/attachments (task.read), newest first. */
export function fetchAttachments(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskAttachments(taskId), TaskAttachmentsSchema, {signal});
}

/**
 * GET /files/assets/{id}?workspaceId= — server-checked metadata of an existing
 * stored file; the workspace query makes the server refuse another workspace's asset.
 */
export function fetchFileAsset(scope: ConfirmedScope, assetId: string, signal: Signal): Promise<ApiResult<FileAsset> | null> {
  return scopedRead(scope, apiPaths.fileAsset(assetId), FileAssetSchema, {signal, query: {workspaceId: scope.workspaceId}});
}

/**
 * POST /tasks/{id}/attachments — link an existing stored file. The body is built
 * only from the server's own asset metadata (never typed in by the person).
 */
export function linkAssetToTask(scope: ConfirmedScope, taskId: string, asset: FileAsset) {
  return scopedWrite(scope, apiPaths.taskAttachments(taskId), TaskAttachmentSchema, {
    method: 'POST',
    body: {
      originalFileName: asset.originalFileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      storageKey: asset.storageKey,
    },
  });
}

export interface UploadSource {
  uri: string;
  name: string;
  mimeType: string;
}

function multipart(file: UploadSource, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  // React Native's FormData streams a {uri, name, type} part from disk; bytes never enter JS.
  form.append('file', {uri: file.uri, name: file.name, type: file.mimeType} as unknown as Blob);
  for (const [k, v] of Object.entries(extra)) {
    form.append(k, v);
  }
  return form;
}

/**
 * POST /tasks/{id}/attachments/upload (multipart field "file", 25 MB, task.update).
 * Online only. `cancelSignal` is the person's own Cancel; a scope change never aborts it.
 * Upload timeout is longer than the JSON default because the body is a file.
 */
export function uploadTaskAttachment(scope: ConfirmedScope, taskId: string, file: UploadSource, cancelSignal: AbortSignal) {
  return scopedWrite(scope, apiPaths.taskAttachmentUpload(taskId), TaskAttachmentSchema, {
    method: 'POST',
    body: multipart(file, {visibility: 'INTERNAL_ONLY'}),
    timeout: 180_000,
    userCancelSignal: cancelSignal,
  });
}

/** POST /workspaces/{id}/files/upload (multipart, 50 MB, workspace.read) — stored file not yet tied to a task. */
export function uploadWorkspaceFile(scope: ConfirmedScope, file: UploadSource, cancelSignal: AbortSignal) {
  return scopedWrite(scope, apiPaths.workspaceFileUpload(scope.workspaceId), UploadedAssetSchema, {
    method: 'POST',
    body: multipart(file, {entityType: 'GENERAL'}),
    timeout: 180_000,
    userCancelSignal: cancelSignal,
  });
}

/** GET /files/assets/{id}/presigned-url?workspaceId= (workspace.read). Short-lived; never stored. */
export function fetchAssetPresignedUrl(scope: ConfirmedScope, assetId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.fileAssetPresignedUrl(assetId), PresignedUrlSchema, {
    signal,
    query: {workspaceId: scope.workspaceId, expiresSeconds: 300},
  });
}

/** DELETE /files/assets/{id}?workspaceId= (own file, or workspace.update for someone else's). */
export function deleteFileAsset(scope: ConfirmedScope, assetId: string) {
  return scopedWrite(scope, `${apiPaths.fileAsset(assetId)}?workspaceId=${encodeURIComponent(scope.workspaceId)}`, AckSchema, {
    method: 'DELETE',
  });
}

/** DELETE /attachments/{id} (task.update + project edit). */
export function deleteAttachment(scope: ConfirmedScope, attachmentId: string) {
  return scopedWrite(scope, apiPaths.attachment(attachmentId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- activity

/** GET /tasks/{id}/activity (task.read), newest first, unpaged on the server. */
export function fetchActivity(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskActivity(taskId), TaskActivityListSchema, {signal});
}

// ---------------------------------------------------------------- relation cleanup

/** PATCH /dependencies/{id} {dependencyType?, lagMinutes?} (dependency.manage). */
export function updateDependency(scope: ConfirmedScope, dependencyId: string, body: {dependencyType?: string; lagMinutes?: number}) {
  return scopedWrite(scope, apiPaths.dependency(dependencyId), AckSchema, {method: 'PATCH', body});
}

/** DELETE /dependencies/{id} (dependency.manage). */
export function deleteDependency(scope: ConfirmedScope, dependencyId: string) {
  return scopedWrite(scope, apiPaths.dependency(dependencyId), AckSchema, {method: 'DELETE'});
}

/** DELETE /relationships/{id} (task.update). */
export function deleteRelationship(scope: ConfirmedScope, relationshipId: string) {
  return scopedWrite(scope, apiPaths.relationship(relationshipId), AckSchema, {method: 'DELETE'});
}

/** Re-exported for callers that only need identity after a lifecycle write. */
export {TaskIdentitySchema};
