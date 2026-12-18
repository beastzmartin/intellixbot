/**
 * Runtime response schemas for the Part 4 task bindings.
 *
 * The contract declares no response body for any task operation, so every
 * shape below mirrors the backend source named beside it (read-only
 * reference). Parsing strips unknown fields: assignee phone numbers in task
 * detail, raw proof payloads, approval internals and similar never reach app
 * state, caches or logs. Fields the backend may omit are optional.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nbool = z.boolean().nullable().optional();
const nnum = z.number().nullable().optional();

// ---------------------------------------------------------------- shared

/** prisma TaskStatus (task-statuses.service.ts listStatuses). `category` drives lifecycle. */
export const StatusSchema = z.object({
  id: str,
  name: str,
  category: str, // NOT_STARTED | ACTIVE | DONE | CANCELLED (TaskQueryDto.statusCategory enum)
  color: nstr,
  sortOrder: nnum,
  isDefault: nbool,
  projectId: nstr,
});
export type TaskStatus = z.infer<typeof StatusSchema>;

export const UserRefSchema = z.object({id: str, displayName: nstr, avatarUrl: nstr});
export type UserRef = z.infer<typeof UserRefSchema>;

/** Assignment rows: `{userId, user:{id, displayName, avatarUrl}}`. phoneNumber (detail only) is stripped. */
export const AssignmentSchema = z.object({userId: str, user: UserRefSchema.nullable().optional()});

/** prisma Label (labels.service.ts listLabels, ordered by name). */
export const LabelSchema = z.object({id: str, name: str, color: nstr, description: nstr});
export type Label = z.infer<typeof LabelSchema>;
export const LabelsSchema = z.array(LabelSchema);

const TaskLabelLinkSchema = z.object({labelId: nstr, label: LabelSchema.nullable().optional()});

const ProjectRefSchema = z.object({id: str, name: str});
const ListRefSchema = z.object({id: str, name: str});

/** Checklist item (checklists.service.ts normalizeItemShape; submissions/proof payloads stripped). */
export const ChecklistItemSchema = z.object({
  id: str,
  checklistId: nstr,
  title: str,
  instructions: nstr,
  isCompleted: z.boolean(),
  isRequired: nbool,
  sortOrder: nnum,
  approvalRequired: nbool,
  approvalStatus: nstr,
  proofRequired: nbool,
  assignedUserId: nstr,
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const ChecklistSchema = z.object({
  id: str,
  taskId: nstr,
  title: str,
  sortOrder: nnum,
  items: z.array(ChecklistItemSchema),
});
export type Checklist = z.infer<typeof ChecklistSchema>;
export const ChecklistsSchema = z.array(ChecklistSchema);

// ---------------------------------------------------------------- list rows

/**
 * One task as list endpoints return it:
 *  - productivity-views.service.ts getMyTasks()   (status, project, taskList, assignments)
 *  - tasks.service.ts queryTasks() page items     (+ labels, owner, _count)
 *  - tasks.service.ts listRemovedTasks()          (status, project, assignments; deletedAt / isArchived)
 */
export const TaskRowSchema = z.object({
  id: str,
  workspaceId: str,
  taskKey: nstr,
  title: str,
  statusId: nstr,
  status: StatusSchema.nullable().optional(),
  priority: nstr,
  dueDate: nstr,
  isAllDay: nbool,
  dueTimezone: nstr,
  defaultDueTimeApplied: nbool,
  untilDone: nbool,
  isArchived: nbool,
  archivedAt: nstr,
  deletedAt: nstr,
  completedAt: nstr,
  parentTaskId: nstr,
  projectId: nstr,
  project: ProjectRefSchema.nullable().optional(),
  taskList: ListRefSchema.nullable().optional(),
  assignments: z.array(AssignmentSchema).optional(),
  labels: z.array(TaskLabelLinkSchema).optional(),
  _count: z.object({subtasks: nnum, comments: nnum, attachments: nnum}).nullable().optional(),
  checklists: z.array(ChecklistSchema).optional(),
  version: nnum,
  createdAt: nstr,
  updatedAt: nstr,
});
export type TaskRow = z.infer<typeof TaskRowSchema>;

/** GET /me/tasks: plain array, at most 150 rows, no total (productivity-views.service.ts `take: 150`). */
export const MyTasksResponseSchema = z.array(TaskRowSchema);

/** GET /workspaces/{id}/tasks/archived|trash: plain array, at most 200, updatedAt desc. */
export const RemovedTasksResponseSchema = z.array(TaskRowSchema);

/** POST /tasks/query: `{data, meta{total, limit, offset, scopeCounts?, statusCounts?}}`. */
export const TaskQueryResponseSchema = z.object({
  data: z.array(TaskRowSchema),
  meta: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    scopeCounts: z.record(z.number()).optional(),
    statusCounts: z.record(z.number()).optional(),
  }),
});
export type TaskQueryResponse = z.infer<typeof TaskQueryResponseSchema>;

/** GET /workspaces/{id}/inbox: the caller's own quick-capture task list (task-lists.service.ts getOrCreateInbox). */
export const InboxListSchema = z.object({id: str, name: str, workspaceId: nstr, isInbox: nbool});

// ---------------------------------------------------------------- detail

const SubtaskSchema = z.object({
  id: str,
  taskKey: nstr,
  title: str,
  statusId: nstr,
  status: StatusSchema.nullable().optional(),
  sortOrder: nnum,
  completedAt: nstr,
  dueDate: nstr,
  isAllDay: nbool,
  dueTimezone: nstr,
  assignments: z.array(AssignmentSchema).optional(),
});
export type Subtask = z.infer<typeof SubtaskSchema>;

/** GET /tasks/{id} (tasks.service.ts getTask). Relations, time entries and field values are read from their own operations. */
export const TaskDetailSchema = TaskRowSchema.extend({
  description: nstr,
  descriptionFormat: nstr,
  taskType: nstr,
  ownerId: nstr,
  owner: UserRefSchema.nullable().optional(),
  createdBy: nstr,
  creator: z.object({id: str, displayName: nstr}).nullable().optional(),
  startDate: nstr,
  estimatedMinutes: nnum,
  departmentId: nstr,
  version: z.number(),
  requiresApproval: nbool,
  approvalStatus: nstr,
  requiresCompletionProof: nbool,
  completionProofSubmittedAt: nstr,
  completionProofPrompt: nstr,
  requiresClientApproval: nbool,
  clientApprovalStatus: nstr,
  // Repo unit 11 (tasks.service.ts getTask returns the full row)
  completionProofStatus: nstr,
  requiresLocationVerification: nbool,
  locationVerificationStatus: nstr,
  /** JSON string or object; read with the location state endpoint, only checked for presence here. */
  locationVerificationConfig: z.unknown().optional(),
  recurrenceSeriesId: nstr,
  isRecurrenceOccurrence: nbool,
  remindersDisabled: nbool,
  subtasks: z.array(SubtaskSchema).optional(),
  checklists: z.array(ChecklistSchema).optional(),
  actionCapabilities: z
    .object({
      canView: z.boolean().optional(),
      canUpdate: z.boolean().optional(),
      canAssign: z.boolean().optional(),
      canComplete: z.boolean().optional(),
      canReopen: z.boolean().optional(),
      canArchive: z.boolean().optional(),
      canRestore: z.boolean().optional(),
      canDelete: z.boolean().optional(),
      canDuplicate: z.boolean().optional(),
      canComment: z.boolean().optional(),
      canDeleteOwnComment: z.boolean().optional(),
      canModerateComments: z.boolean().optional(),
      canUploadAttachment: z.boolean().optional(),
      canDeleteOwnAttachment: z.boolean().optional(),
      canModerateAttachments: z.boolean().optional(),
      canManageChecklists: z.boolean().optional(),
      canConfigureChecklists: z.boolean().optional(),
      canCompleteChecklist: z.boolean().optional(),
      canSubmitChecklistProof: z.boolean().optional(),
      canReviewChecklist: z.boolean().optional(),
      canApproveChecklist: z.boolean().optional(),
      canTrackTime: z.boolean().optional(),
      canManageTimeEntries: z.boolean().optional(),
      canApproveTimeEntries: z.boolean().optional(),
      canSubmitApproval: z.boolean().optional(),
      canApproveTask: z.boolean().optional(),
      canSubmitProof: z.boolean().optional(),
      canReviewProof: z.boolean().optional(),
    })
    .partial()
    .optional(),
});
export type TaskDetail = z.infer<typeof TaskDetailSchema>;

/** Mutations that return a task row (archive, restore, trash, complete, reopen, update, subtask). Only identity is trusted; the app re-reads. */
export const TaskIdentitySchema = z.object({id: str, version: nnum, workspaceId: nstr});

// ---------------------------------------------------------------- create

/** POST /workspaces/{id}/tasks/unified (task-unified.service.ts createTasksBatchForTarget). */
export const CreateUnifiedResponseSchema = z.object({
  mode: z.enum(['COLLABORATIVE', 'INDIVIDUAL']),
  createdCount: z.number(),
  deduplicated: z.boolean(),
  primaryTask: z.object({id: str, title: str, taskKey: nstr, workspaceId: nstr}).nullable(),
  tasks: z.array(z.object({id: str})),
});
export type CreateUnifiedResponse = z.infer<typeof CreateUnifiedResponseSchema>;

const MemberOptionSchema = z.object({userId: str, user: UserRefSchema.nullable().optional()});

/**
 * GET /workspaces/{id}/tasks/create-context (task-unified.service.ts getCreateContext).
 * Only what the mobile create sheet uses; projects/clients/templates/drafts/approval data are stripped.
 */
export const CreateContextSchema = z.object({
  workspaceTimezone: str,
  statuses: z.array(StatusSchema),
  labels: z.array(LabelSchema),
  eligibleMembers: z.array(MemberOptionSchema),
  emptyAssigneesReason: nstr,
  capabilities: z
    .object({canCreateTask: z.boolean(), canAssignTasks: z.boolean(), canCreateLabels: z.boolean()})
    .partial()
    .optional(),
});
export type CreateContext = z.infer<typeof CreateContextSchema>;

// ---------------------------------------------------------------- custom fields

const FieldOptionSchema = z.object({key: str, label: str, color: nstr, isActive: nbool});

/** custom-fields.service.ts format(): definitions as the applicable / form operations return them. */
export const FieldDefinitionSchema = z.object({
  id: str,
  name: str,
  fieldType: str, // kept as text: an unknown future type must still parse (see fields/fieldTypes.ts)
  kind: nstr,
  description: nstr,
  placeholder: nstr,
  isRequired: nbool,
  isArchived: nbool,
  sortOrder: nnum,
  config: z.record(z.unknown()).nullable().optional(),
  options: z.array(FieldOptionSchema).optional(),
  canEdit: nbool,
  initialValue: nstr,
});
export type FieldDefinition = z.infer<typeof FieldDefinitionSchema>;

const FieldMemberSchema = z.object({id: str, displayName: nstr});

/** GET /workspaces/{id}/custom-fields/applicable (custom-fields.service.ts applicable). */
export const ApplicableFieldsSchema = z.object({
  fields: z.array(FieldDefinitionSchema),
  members: z.array(FieldMemberSchema),
  timezone: str,
});
export type ApplicableFields = z.infer<typeof ApplicableFieldsSchema>;

/** GET /tasks/{id}/custom-field-form and PUT /tasks/{id}/custom-fields (custom-fields.service.ts getTaskFieldForm). */
export const TaskFieldFormSchema = z.object({
  taskId: str,
  taskVersion: z.number(),
  timezone: str,
  canEdit: z.boolean(),
  fields: z.array(FieldDefinitionSchema.extend({value: z.string(), display: z.string()})),
  history: z.array(z.object({id: str, name: str, fieldType: str, display: z.string(), reason: str})),
  members: z.array(FieldMemberSchema),
});
export type TaskFieldForm = z.infer<typeof TaskFieldFormSchema>;

// ---------------------------------------------------------------- relations

const TaskRefSchema = z.object({
  id: str,
  taskKey: nstr,
  title: str,
  status: StatusSchema.nullable().optional(),
  completedAt: nstr,
});
export type TaskRef = z.infer<typeof TaskRefSchema>;

/** GET /tasks/{id}/relationships (task-relations.service.ts listRelationships, project-access filtered). */
export const RelationshipSchema = z.object({
  id: str,
  sourceTaskId: str,
  targetTaskId: str,
  relationshipType: str,
  sourceTask: TaskRefSchema.nullable().optional(),
  targetTask: TaskRefSchema.nullable().optional(),
});
export type Relationship = z.infer<typeof RelationshipSchema>;
export const RelationshipsSchema = z.array(RelationshipSchema);

const DependencyBase = z.object({
  id: str,
  predecessorTaskId: str,
  successorTaskId: str,
  dependencyType: str,
  lagMinutes: nnum,
});

/** GET /tasks/{id}/dependencies (task-relations.service.ts listDependencies, project-access filtered). */
export const DependenciesSchema = z.object({
  predecessors: z.array(DependencyBase.extend({predecessor: TaskRefSchema.nullable().optional()})),
  successors: z.array(DependencyBase.extend({successor: TaskRefSchema.nullable().optional()})),
});
export type Dependencies = z.infer<typeof DependenciesSchema>;

export const CreatedEdgeSchema = z.object({id: str});

// ---------------------------------------------------------------- time tracking

/** prisma TimeEntry (time-tracking.service.ts). */
export const TimeEntrySchema = z.object({
  id: str,
  taskId: str,
  userId: str,
  workspaceId: nstr,
  startedAt: str,
  endedAt: nstr,
  durationSeconds: nnum,
  entryType: str, // TIMER | AUTO | MANUAL
  description: nstr,
  isBillable: nbool,
  approvalStatus: nstr,
  approvedAt: nstr.optional(),
  approvedById: nstr.optional(),
  user: UserRefSchema.nullable().optional(),
});
export type TimeEntry = z.infer<typeof TimeEntrySchema>;
export const TimeEntriesSchema = z.array(TimeEntrySchema);

/**
 * GET /time-tracking/active: the caller's newest running TIMER/AUTO entry in ANY workspace, or null.
 * `task.workspaceId` lets the app avoid showing another workspace's task title.
 */
export const ActiveTimerSchema = TimeEntrySchema.extend({
  task: z.object({id: str, taskKey: nstr, title: str, workspaceId: nstr}).nullable().optional(),
}).nullable();
export type ActiveTimer = z.infer<typeof ActiveTimerSchema>;

/** GET /workspaces/{id}/task-drafts?contextKey=... (task-unified.service.ts getTaskDraft). */
export const TaskDraftSchema = z.object({
  id: str,
  contextKey: str,
  title: nstr,
  draftData: z.union([str, z.record(z.unknown())]).optional(),
  parsedDraft: z.record(z.unknown()).optional(),
  updatedAt: nstr,
});
export type TaskDraft = z.infer<typeof TaskDraftSchema>;

/** Acknowledgement-only mutations (delete entry, remove edge, reorder): the body is not used; the app re-reads. */
export const AckSchema = z.unknown().transform((): true => true);
