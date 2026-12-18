/**
 * Repo unit 12 bindings: project portfolio, project detail, members,
 * departments, task groups, milestones, files, discussion, folders, task lists
 * and approval structure. Paths come from `apiPaths` and are checked against
 * contracts/api/openapi.json (tests/unit/part12/contract-part12.test.ts).
 *
 * Project-scoped calls are authorised by the server against the project's
 * own workspace and the caller's project role (project-access.service.ts
 * assertProjectAction); a 403 after a control was shown is handled by callers.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import {AckSchema} from '../tasks/api/schemas';
import type {ConfirmedScope} from '../workspaces/types';

import {
  ApprovalStructureSchema,
  BookmarkSchema,
  CreatedProjectCommentSchema,
  EligibleAssigneesSchema,
  FolderSchema,
  FoldersSchema,
  IdSchema,
  MemberHistorySchema,
  MilestoneSchema,
  MilestonesSchema,
  NotificationPrefsSchema,
  PermissionMatrixSchema,
  ProgressHistorySchema,
  ProjectActivityListSchema,
  ProjectCommentsSchema,
  ProjectDepartmentsSchema,
  ProjectDetailSchema,
  ProjectFileSchema,
  ProjectFilesSchema,
  ProjectImpactSchema,
  ProjectListSchema,
  ProjectMembersSchema,
  ProjectOverviewSchema,
  ProjectReportsSchema,
  ProjectSummarySchema,
  ProjectTemplatesSchema,
  ProjectWorkloadSchema,
  ReactionResultSchema,
  TaskGroupSchema,
  TaskGroupsSchema,
  TaskListRowSchema,
  TaskListRowsSchema,
  type ProjectDetail,
  type ProjectRow,
} from './schemas';

type Signal = AbortSignal | undefined;
const P = apiPaths.projectSub;

// ---------------------------------------------------------------- portfolio

/** Server quick filters (ProjectListQueryDto.quickFilter); `on_hold` is sent as status=ON_HOLD. */
export type QuickFilter =
  | 'all'
  | 'my'
  | 'managed'
  | 'active'
  | 'completed'
  | 'overdue'
  | 'archived'
  | 'favorites'
  | 'recent'
  | 'client_projects'
  | 'internal_projects'
  | 'on_hold';

/** The server returns at most this many projects per request (ProjectListQueryDto.limit max 200). */
export const PROJECT_LIST_LIMIT = 100;
export type ProjectSort = 'name' | 'createdAt' | 'updatedAt' | 'startDate' | 'dueDate' | 'priority' | 'status' | 'progress';

/** GET /workspaces/{id}/projects (project.read). Query names from ProjectListQueryDto. */
export function fetchProjects(
  scope: ConfirmedScope,
  q: {search?: string; quickFilter?: QuickFilter; sortBy?: ProjectSort; sortDirection?: 'asc' | 'desc'; includeArchived?: boolean},
  signal: Signal,
): Promise<ApiResult<ProjectRow[]> | null> {
  return scopedRead(scope, apiPaths.workspaceProjects(scope.workspaceId), ProjectListSchema, {
    signal,
    query: {
      search: q.search,
      ...(q.quickFilter === 'on_hold' ? {status: 'ON_HOLD'} : {quickFilter: q.quickFilter}),
      limit: String(PROJECT_LIST_LIMIT),
      sortBy: q.sortBy,
      sortDirection: q.sortDirection,
      includeArchived: q.includeArchived === true ? 'true' : undefined,
    },
  });
}

export function fetchProjectSummary(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceProjectsSummary(scope.workspaceId), ProjectSummarySchema, {signal});
}

export function fetchProjectTemplates(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceProjectTemplates(scope.workspaceId), ProjectTemplatesSchema, {signal});
}

export function fetchPermissionMatrix(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.projectPermissionMatrix(), PermissionMatrixSchema, {signal});
}

export interface ProjectInput {
  name: string;
  description?: string | null;
  identifierPrefix?: string;
  status?: string;
  priority?: string;
  visibility?: string;
  startDate?: string | null;
  dueDate?: string | null;
  templateId?: string;
}

/** POST /workspaces/{id}/projects (project.create). Idempotency: one key per sheet opening (header only; the DTO has none). */
export function createProject(scope: ConfirmedScope, body: ProjectInput, idempotencyKey: string) {
  return scopedWrite(scope, apiPaths.workspaceProjects(scope.workspaceId), ProjectDetailSchema.pick({id: true, name: true}), {
    method: 'POST',
    body,
    idempotencyKey,
  });
}

// ---------------------------------------------------------------- project

export function fetchProject(scope: ConfirmedScope, projectId: string, signal: Signal): Promise<ApiResult<ProjectDetail> | null> {
  return scopedRead(scope, apiPaths.project(projectId), ProjectDetailSchema, {signal});
}

/** PATCH /projects/{id} (edit_project). */
export function updateProject(scope: ConfirmedScope, projectId: string, body: Partial<ProjectInput> & {progressCalculationMode?: string}) {
  return scopedWrite(scope, apiPaths.project(projectId), IdSchema, {method: 'PATCH', body});
}

/** PATCH /projects/{id}/access (manage_settings). */
export function updateProjectAccess(
  scope: ConfirmedScope,
  projectId: string,
  body: {visibility?: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED'; taskAssignmentPolicy?: string; allowedAssigneeUserIds?: string[]; allowedAssigneeDeptIds?: string[]},
) {
  return scopedWrite(scope, P(projectId, 'access'), IdSchema.partial(), {method: 'PATCH', body});
}

export function fetchOverview(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'overview'), ProjectOverviewSchema, {signal});
}
export function fetchProjectWorkload(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'workload'), ProjectWorkloadSchema, {signal});
}
export function fetchProjectReports(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'reports'), ProjectReportsSchema, {signal, query: {format: 'json'}});
}
export function fetchProjectActivity(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'activity'), ProjectActivityListSchema, {signal, query: {limit: 100}});
}

/**
 * GET /projects/{id}/export — parsed through a summary schema so storage
 * keys and internal fields never leave the server answer; shared as text.
 */
export const ProjectExportSchema = z.object({
  exportedAt: z.string(),
  project: z.object({name: z.string(), status: z.string(), progress: z.number(), dueDate: z.string().nullable().optional()}),
  tasks: z.array(z.object({title: z.string(), taskKey: z.string().nullable().optional(), dueDate: z.string().nullable().optional(), completedAt: z.string().nullable().optional()})).optional(),
  milestones: z.array(z.object({title: z.string(), status: z.string(), targetDate: z.string()})).optional(),
  files: z.array(z.object({originalFileName: z.string(), versionNumber: z.number().optional()})).optional(),
});
export function fetchProjectExport(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'export'), ProjectExportSchema, {signal});
}

/** GET /projects/{id}/impact — read before a destructive confirmation. */
export function fetchProjectImpact(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'impact'), ProjectImpactSchema, {signal});
}

export function bookmarkProject(scope: ConfirmedScope, projectId: string, on: boolean) {
  return scopedWrite(scope, P(projectId, 'bookmark'), BookmarkSchema, {method: on ? 'POST' : 'DELETE'});
}

/** POST /projects/{id}/progress/manual {progress 0–100, progressStatus, note?} (edit_project). */
export function setManualProgress(scope: ConfirmedScope, projectId: string, body: {progress: number; progressStatus: string; note?: string}) {
  return scopedWrite(scope, P(projectId, 'progress/manual'), IdSchema, {method: 'POST', body});
}
export function fetchProgressHistory(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'progress/history'), ProgressHistorySchema, {signal});
}

/** GET /projects/{id}/eligible-assignees — the project's own constrained list. */
export function fetchEligibleAssignees(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'eligible-assignees'), EligibleAssigneesSchema, {signal});
}

export function fetchNotificationPrefs(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'notification-preferences'), NotificationPrefsSchema, {signal});
}
export function saveNotificationPrefs(
  scope: ConfirmedScope,
  projectId: string,
  body: {inAppEnabled?: boolean; emailEnabled?: boolean; whatsappEnabled?: boolean; frequency?: string; events?: Record<string, boolean>},
) {
  return scopedWrite(scope, P(projectId, 'notification-preferences'), NotificationPrefsSchema, {method: 'POST', body});
}

export function archiveProject(scope: ConfirmedScope, projectId: string) {
  return scopedWrite(scope, P(projectId, 'archive'), IdSchema, {method: 'POST'});
}
export function restoreProject(scope: ConfirmedScope, projectId: string) {
  return scopedWrite(scope, P(projectId, 'restore'), IdSchema, {method: 'POST'});
}
export function duplicateProject(
  scope: ConfirmedScope,
  projectId: string,
  body: {name: string; includeTasks?: boolean; includeMilestones?: boolean; includeTaskGroups?: boolean; includeMembers?: boolean},
) {
  return scopedWrite(scope, P(projectId, 'duplicate'), IdSchema.extend({name: z.string()}), {method: 'POST', body});
}
/** POST /projects/{id}/templates — save as a project template. */
export function saveProjectAsTemplate(scope: ConfirmedScope, projectId: string, body: {name: string; includeTasks?: boolean; includeMilestones?: boolean}) {
  return scopedWrite(scope, P(projectId, 'templates'), IdSchema.partial(), {method: 'POST', body});
}
/** DELETE /projects/{id} (delete_project) — only after the impact preview was confirmed. */
export function deleteProject(scope: ConfirmedScope, projectId: string) {
  return scopedWrite(scope, apiPaths.project(projectId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- members & departments

export const PROJECT_ROLES = ['OWNER', 'MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export function fetchMembers(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'members'), ProjectMembersSchema, {signal});
}
export function addMembers(scope: ConfirmedScope, projectId: string, members: Array<{userId: string; role: ProjectRole}>) {
  return scopedWrite(scope, P(projectId, 'members'), AckSchema, {method: 'POST', body: {members}});
}
export function setMemberRole(scope: ConfirmedScope, projectId: string, userId: string, role: ProjectRole) {
  return scopedWrite(scope, apiPaths.projectMemberRole(projectId, userId), AckSchema, {method: 'PATCH', body: {role}});
}
export function setMemberPermissions(scope: ConfirmedScope, projectId: string, userId: string, permissions: Record<string, boolean>) {
  return scopedWrite(scope, apiPaths.projectMemberPermissions(projectId, userId), AckSchema, {method: 'PATCH', body: {permissions}});
}
export function removeMember(scope: ConfirmedScope, projectId: string, userId: string, transferTasksToUserId?: string) {
  const path = apiPaths.projectMember(projectId, userId) + (transferTasksToUserId != null ? `?transferTasksToUserId=${encodeURIComponent(transferTasksToUserId)}` : '');
  return scopedWrite(scope, path, AckSchema, {method: 'DELETE'});
}
export function requestProjectMembership(scope: ConfirmedScope, projectId: string, body?: {note?: string; requestedRole?: 'MEMBER' | 'TEAM_LEAD'}) {
  return scopedWrite(scope, P(projectId, 'membership-request'), z.object({status: z.string()}).passthrough(), {method: 'POST', body: body ?? {}});
}
export function fetchMemberHistory(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'members/history'), MemberHistorySchema, {signal});
}
export function fetchProjectDepartments(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'departments'), ProjectDepartmentsSchema, {signal});
}
export function assignDepartments(scope: ConfirmedScope, projectId: string, departmentIds: string[], defaultRole: 'MEMBER' | 'VIEWER' = 'MEMBER') {
  return scopedWrite(scope, P(projectId, 'departments'), AckSchema, {method: 'POST', body: {departmentIds, defaultRole, membershipMode: 'DYNAMIC'}});
}
export function removeDepartment(scope: ConfirmedScope, projectId: string, departmentId: string) {
  return scopedWrite(scope, apiPaths.projectDepartment(projectId, departmentId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- task groups

export function fetchTaskGroups(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'task-groups'), TaskGroupsSchema, {signal});
}
export function createTaskGroup(scope: ConfirmedScope, projectId: string, name: string) {
  return scopedWrite(scope, P(projectId, 'task-groups'), TaskGroupSchema, {method: 'POST', body: {name}});
}
export function reorderTaskGroups(scope: ConfirmedScope, projectId: string, groupIds: string[]) {
  return scopedWrite(scope, P(projectId, 'task-groups/reorder'), AckSchema, {method: 'POST', body: {groupIds}});
}
export function updateTaskGroup(scope: ConfirmedScope, projectId: string, groupId: string, body: {name?: string; isArchived?: boolean}) {
  return scopedWrite(scope, apiPaths.projectTaskGroup(projectId, groupId), AckSchema, {method: 'PATCH', body});
}
export function deleteTaskGroup(scope: ConfirmedScope, projectId: string, groupId: string, moveTasksToGroupId?: string) {
  const path = apiPaths.projectTaskGroup(projectId, groupId) + (moveTasksToGroupId != null ? `?moveTasksToGroupId=${encodeURIComponent(moveTasksToGroupId)}` : '');
  return scopedWrite(scope, path, AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- milestones

export const MILESTONE_STATUSES = ['UPCOMING', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD', 'CANCELLED'] as const;

export function fetchMilestones(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'milestones'), MilestonesSchema, {signal});
}
export function createMilestone(scope: ConfirmedScope, projectId: string, body: {title: string; targetDate: string; description?: string}) {
  return scopedWrite(scope, P(projectId, 'milestones'), MilestoneSchema.pick({id: true, title: true}), {method: 'POST', body});
}
export function reorderMilestones(scope: ConfirmedScope, projectId: string, milestoneIds: string[]) {
  return scopedWrite(scope, P(projectId, 'milestones/reorder'), AckSchema, {method: 'POST', body: {milestoneIds}});
}
export function updateMilestone(
  scope: ConfirmedScope,
  projectId: string,
  milestoneId: string,
  body: {title?: string; status?: string; targetDate?: string; progress?: number; forceCompleteWithPendingTasks?: boolean},
) {
  return scopedWrite(scope, apiPaths.projectMilestone(projectId, milestoneId), MilestoneSchema.pick({id: true, status: true}), {method: 'PATCH', body});
}
export function deleteMilestone(scope: ConfirmedScope, projectId: string, milestoneId: string) {
  return scopedWrite(scope, apiPaths.projectMilestone(projectId, milestoneId), AckSchema, {method: 'DELETE'});
}
export function assignMilestoneTasks(scope: ConfirmedScope, projectId: string, milestoneId: string, taskIds: string[]) {
  return scopedWrite(scope, apiPaths.projectMilestoneTasks(projectId, milestoneId), AckSchema, {method: 'POST', body: {taskIds}});
}
export function addMilestoneDependency(scope: ConfirmedScope, projectId: string, milestoneId: string, dependsOnMilestoneId: string) {
  return scopedWrite(scope, apiPaths.projectMilestoneDependencies(projectId, milestoneId), AckSchema, {method: 'POST', body: {dependsOnMilestoneId}});
}
export function removeMilestoneDependency(scope: ConfirmedScope, projectId: string, milestoneId: string, dependsOnMilestoneId: string) {
  return scopedWrite(scope, apiPaths.projectMilestoneDependency(projectId, milestoneId, dependsOnMilestoneId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- files

export function fetchProjectFiles(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'files'), ProjectFilesSchema, {signal});
}
export interface ProjectFileUpload {
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  contentBase64: string;
  description?: string;
}
/** POST /projects/{id}/files (JSON + base64, 25 MB, manage_files). Online only. */
export function uploadProjectFile(scope: ConfirmedScope, projectId: string, body: ProjectFileUpload) {
  return scopedWrite(scope, P(projectId, 'files'), ProjectFileSchema, {method: 'POST', body, timeout: 180_000});
}
/** POST /projects/{id}/files/{fileId}/versions — a new version in the same group. */
export function uploadProjectFileVersion(scope: ConfirmedScope, projectId: string, fileId: string, body: ProjectFileUpload) {
  return scopedWrite(scope, apiPaths.projectFileVersions(projectId, fileId), ProjectFileSchema, {method: 'POST', body, timeout: 180_000});
}
export function updateProjectFile(scope: ConfirmedScope, projectId: string, fileId: string, body: {description?: string | null; category?: string; downloadEnabled?: boolean}) {
  return scopedWrite(scope, apiPaths.projectFile(projectId, fileId), AckSchema, {method: 'PATCH', body});
}
export function deleteProjectFile(scope: ConfirmedScope, projectId: string, fileId: string) {
  return scopedWrite(scope, apiPaths.projectFile(projectId, fileId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- discussion

export function fetchProjectComments(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'comments'), ProjectCommentsSchema, {signal});
}
export function postProjectComment(scope: ConfirmedScope, projectId: string, body: {content: string; parentCommentId?: string}) {
  return scopedWrite(scope, P(projectId, 'comments'), CreatedProjectCommentSchema, {method: 'POST', body});
}
export function editProjectComment(scope: ConfirmedScope, projectId: string, commentId: string, content: string) {
  return scopedWrite(scope, apiPaths.projectComment(projectId, commentId), AckSchema, {method: 'PATCH', body: {content}});
}
export function deleteProjectComment(scope: ConfirmedScope, projectId: string, commentId: string) {
  return scopedWrite(scope, apiPaths.projectComment(projectId, commentId), AckSchema, {method: 'DELETE'});
}
export function reactProjectComment(scope: ConfirmedScope, projectId: string, commentId: string, emoji: string) {
  return scopedWrite(scope, apiPaths.projectCommentReactions(projectId, commentId), ReactionResultSchema, {method: 'POST', body: {emoji}});
}
export function pinProjectComment(scope: ConfirmedScope, projectId: string, commentId: string) {
  return scopedWrite(scope, apiPaths.projectCommentPin(projectId, commentId), AckSchema, {method: 'POST'});
}
export function markProjectCommentsRead(scope: ConfirmedScope, projectId: string) {
  return scopedWrite(scope, P(projectId, 'comments/mark-read'), AckSchema, {method: 'POST'});
}

// ---------------------------------------------------------------- folders & task lists

export function fetchFolders(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'folders'), FoldersSchema, {signal});
}
export function fetchFolder(scope: ConfirmedScope, folderId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.folder(folderId), FolderSchema, {signal});
}
export function createFolder(scope: ConfirmedScope, projectId: string, body: {name: string; parentFolderId?: string}) {
  return scopedWrite(scope, P(projectId, 'folders'), FolderSchema, {method: 'POST', body});
}
export function renameFolder(scope: ConfirmedScope, folderId: string, name: string) {
  return scopedWrite(scope, apiPaths.folder(folderId), FolderSchema, {method: 'PATCH', body: {name}});
}
/** POST /folders/{id}/move {targetParentFolderId|null} — the server rejects cycles and depth > 5. */
export function moveFolder(scope: ConfirmedScope, folderId: string, targetParentFolderId: string | null) {
  return scopedWrite(scope, apiPaths.folderMove(folderId), FolderSchema, {method: 'POST', body: {targetParentFolderId}});
}
export function deleteFolder(scope: ConfirmedScope, folderId: string) {
  return scopedWrite(scope, apiPaths.folder(folderId), AckSchema, {method: 'DELETE'});
}
export function fetchTaskLists(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.projectTaskLists(projectId), TaskListRowsSchema, {signal});
}
export function fetchTaskList(scope: ConfirmedScope, taskListId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskList(taskListId), TaskListRowSchema, {signal});
}
export function createTaskListIn(scope: ConfirmedScope, projectId: string, body: {name: string; folderId?: string}) {
  return scopedWrite(scope, apiPaths.projectTaskLists(projectId), TaskListRowSchema, {method: 'POST', body});
}
export function renameTaskList(scope: ConfirmedScope, taskListId: string, name: string) {
  return scopedWrite(scope, apiPaths.taskList(taskListId), TaskListRowSchema, {method: 'PATCH', body: {name}});
}
/** POST /task-lists/{id}/move {targetFolderId|null} — answers the moved row with its new parent. */
export function moveTaskList(scope: ConfirmedScope, taskListId: string, targetFolderId: string | null) {
  return scopedWrite(scope, apiPaths.taskListMove(taskListId), TaskListRowSchema, {method: 'POST', body: {targetFolderId}});
}
/** POST /task-lists/{id}/reorder {sortOrder} — answers the row with the server's order. */
export function reorderTaskList(scope: ConfirmedScope, taskListId: string, sortOrder: number) {
  return scopedWrite(scope, apiPaths.taskListReorder(taskListId), TaskListRowSchema, {method: 'POST', body: {sortOrder}});
}
export function deleteTaskList(scope: ConfirmedScope, taskListId: string) {
  return scopedWrite(scope, apiPaths.taskList(taskListId), AckSchema, {method: 'DELETE'});
}

// ---------------------------------------------------------------- approval structure

export function fetchApprovalStructure(scope: ConfirmedScope, projectId: string, signal: Signal) {
  return scopedRead(scope, P(projectId, 'approval-structure'), ApprovalStructureSchema, {signal});
}
/** PUT /projects/{id}/approval-structure {roles?, approvalWorkflowId?, milestones?} (canManage). */
export function saveApprovalStructure(
  scope: ConfirmedScope,
  projectId: string,
  body: {roles?: Record<string, string[]>; milestones?: Array<{id: string; requiresApproval?: boolean}>},
) {
  return scopedWrite(scope, P(projectId, 'approval-structure'), ApprovalStructureSchema, {method: 'PUT', body});
}
