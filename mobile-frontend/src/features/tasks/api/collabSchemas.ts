/**
 * Runtime response schemas for repo unit 10 (task editing & collaboration).
 *
 * The contract declares no response bodies for these operations, so every
 * shape mirrors the backend source named beside it. Parsing strips unknown
 * fields: phone numbers on authors/actors/watchers, attachment storage keys,
 * bucket names and checksums never reach app state, caches, logs or the outbox.
 */

import {z} from 'zod';

import {LabelSchema, StatusSchema, UserRefSchema} from './schemas';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

// ---------------------------------------------------------------- pickers

/** create-context `projects` (projects.service.ts listProjects forTaskCreation; archived/cancelled removed). */
export const PickerProjectSchema = z.object({
  id: str,
  name: str,
  status: nstr,
  identifierPrefix: nstr,
  color: nstr,
});
export type PickerProject = z.infer<typeof PickerProjectSchema>;

/** task-lists.service.ts listTaskLists(projectId) rows. */
export const PickerTaskListSchema = z.object({id: str, name: str, projectId: nstr, isArchived: z.boolean().nullable().optional()});
export type PickerTaskList = z.infer<typeof PickerTaskListSchema>;

/** create-context `eligibleMembers` (workspace members, or the project's eligible assignees when `projectId` is sent). */
export const PickerMemberSchema = z.object({
  userId: str,
  user: UserRefSchema.nullable().optional(),
  workloadLevel: nstr,
  activeTaskCount: nnum,
});
export type PickerMember = z.infer<typeof PickerMemberSchema>;

/**
 * GET /workspaces/{id}/tasks/create-context[?projectId] (task-unified.service.ts getCreateContext).
 * `selectedProjectContext.taskLists` is present only when `projectId` is sent.
 */
export const PickerContextSchema = z.object({
  workspaceTimezone: str,
  projects: z.array(PickerProjectSchema),
  eligibleMembers: z.array(PickerMemberSchema),
  emptyAssigneesReason: nstr,
  statuses: z.array(StatusSchema),
  labels: z.array(LabelSchema),
  selectedProjectContext: z
    .object({
      taskAssignmentPolicy: nstr,
      taskLists: z.array(PickerTaskListSchema).optional(),
    })
    .nullable()
    .optional(),
  capabilities: z
    .object({canAssignTasks: z.boolean(), canCreateLabels: z.boolean(), canCreateProject: z.boolean()})
    .partial()
    .optional(),
});
export type PickerContext = z.infer<typeof PickerContextSchema>;

/** GET /workspaces/{id}/task-statuses and GET /workspaces/{id}/labels return plain arrays. */
export const StatusListSchema = z.array(StatusSchema);
export const LabelListSchema = z.array(LabelSchema);
export const TaskListListSchema = z.array(PickerTaskListSchema);

/** POST /workspaces/{id}/labels, /workspaces/{id}/projects, /projects/{id}/task-lists: identity only; the picker re-reads. */
export const CreatedNamedSchema = z.object({id: str, name: str});

// ---------------------------------------------------------------- assignees & watchers

/** POST /tasks/{id}/assignees returns the task's assignment rows (phone numbers stripped). */
export const AssignmentRowsSchema = z.array(z.object({userId: str, user: UserRefSchema.nullable().optional()}));

/** task-relations.service.ts listWatchers / setWatchers (phone numbers stripped). */
export const WatcherSchema = z.object({id: nstr, userId: str, user: UserRefSchema.nullable().optional()});
export type Watcher = z.infer<typeof WatcherSchema>;
export const WatchersSchema = z.array(WatcherSchema);

// ---------------------------------------------------------------- comments

const ReactionSchema = z.object({
  id: nstr,
  emoji: str,
  userId: str,
  user: z.object({id: str, displayName: nstr}).nullable().optional(),
});
export type CommentReaction = z.infer<typeof ReactionSchema>;

const MentionSchema = z.object({
  mentionedUserId: nstr,
  user: z.object({id: str, displayName: nstr}).nullable().optional(),
});

const CommentBase = z.object({
  id: str,
  taskId: nstr,
  authorId: str,
  author: UserRefSchema.nullable().optional(),
  content: str,
  parentCommentId: nstr,
  visibility: nstr,
  voiceAttachmentId: nstr,
  voiceDurationSeconds: z.number().nullable().optional(),
  transcript: nstr,
  transcriptStatus: nstr,
  /** JSON string from the list endpoint, parsed array from transcript actions. */
  transcriptSegments: z.union([z.string(), z.array(z.object({start: z.number(), end: z.number(), text: z.string()}))]).nullable().optional(),
  transcriptOriginal: nstr,
  transcriptEditedAt: nstr,
  createdAt: str,
  updatedAt: nstr,
  mentions: z.array(MentionSchema).optional(),
  reactions: z.array(ReactionSchema).optional(),
});

/** tasks.service.ts getTaskComments: oldest first; replies appear nested AND as their own rows. */
export const TaskCommentSchema = CommentBase.extend({replies: z.array(CommentBase).optional()});
export type TaskComment = z.infer<typeof TaskCommentSchema>;
export const TaskCommentsSchema = z.array(TaskCommentSchema);

/** POST /tasks/{id}/comments returns the created row with its author. */
export const CreatedCommentSchema = CommentBase;

/** POST /tasks/{id}/comments/{commentId}/reactions toggles: `{action: ADDED|REMOVED, emoji}`. */
export const ReactionToggleSchema = z.object({action: z.enum(['ADDED', 'REMOVED']), emoji: str});

// ---------------------------------------------------------------- attachments & files

/** tasks.service.ts getTaskAttachments / createTaskAttachment (storageKey, bucket and checksum stripped). */
export const TaskAttachmentSchema = z.object({
  id: str,
  taskId: nstr,
  uploadedBy: str,
  uploader: UserRefSchema.nullable().optional(),
  originalFileName: str,
  mimeType: str,
  sizeBytes: z.number(),
  visibility: nstr,
  status: nstr,
  downloadEnabled: z.boolean().nullable().optional(),
  createdAt: str,
});
export type TaskAttachment = z.infer<typeof TaskAttachmentSchema>;
export const TaskAttachmentsSchema = z.array(TaskAttachmentSchema);

/**
 * GET /files/assets/{id}?workspaceId= (files.controller.ts getAssetMetadata → platform-storage getAssetById).
 * `storageKey` and `providerKey` are kept only because linking an existing asset to a task
 * (POST /tasks/{id}/attachments) takes the storage key; they never leave the link call.
 */
export const FileAssetSchema = z.object({
  id: str,
  workspaceId: nstr,
  providerKey: str,
  storageKey: str,
  originalFileName: str,
  mimeType: str,
  sizeBytes: z.number(),
  entityType: nstr,
});
export type FileAsset = z.infer<typeof FileAssetSchema>;

/** POST /workspaces/{id}/files/upload (platform-storage uploadFile result). */
export const UploadedAssetSchema = z.object({
  assetId: str,
  providerKey: str,
  originalFileName: str,
  mimeType: str,
  sizeBytes: z.number(),
});

/** GET /files/assets/{id}/presigned-url. */
export const PresignedUrlSchema = z.object({assetId: str, presignedUrl: nstr, fallbackDownloadUrl: nstr});

// ---------------------------------------------------------------- activity

/** tasks.service.ts getTaskActivity (newest first; custom field values masked by the server; actor phone stripped). */
export const TaskActivitySchema = z.object({
  id: str,
  activityType: str,
  changedField: nstr,
  previousValue: nstr,
  newValue: nstr,
  createdAt: str,
  actorId: nstr,
  actor: z.object({id: str, displayName: nstr}).nullable().optional(),
});
export type TaskActivity = z.infer<typeof TaskActivitySchema>;
export const TaskActivityListSchema = z.array(TaskActivitySchema);

// ---------------------------------------------------------------- bulk

/** tasks.service.ts bulkOperations: `{success, count, errors[{taskId, code?, message}]}`. */
export const BulkResultSchema = z.object({
  success: z.boolean(),
  count: z.number(),
  errors: z.array(z.object({taskId: str, code: nstr, message: str})),
});
export type BulkResult = z.infer<typeof BulkResultSchema>;

/** tasks.service.ts bulkMoveTasksToProject: `{movedCount, movedIds, conflictCount, conflicts}`. */
export const BulkMoveResultSchema = z.object({
  movedCount: z.number(),
  movedIds: z.array(str),
  conflictCount: z.number(),
  conflicts: z.array(z.object({taskId: str, code: str, message: str})),
});
export type BulkMoveResult = z.infer<typeof BulkMoveResultSchema>;

/** Duplicate / move / reparent / reorder / create return a task; only identity is trusted, the app re-reads. */
export const TaskIdOnlySchema = z.object({id: str, version: nnum});
