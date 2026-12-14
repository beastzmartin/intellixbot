/**
 * Runtime schemas for repo unit 12 (projects). Shapes were read from the
 * backend services and confirmed against a live isolated API (probe in the
 * Part 12 report). Parsing strips what the app must not keep: file storage
 * keys / providers / checksums, workspace-member internals (login methods,
 * guest permissions, scoped ids), client visibility lists and settings blobs.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const nbool = z.boolean().nullable().optional();

export const UserMiniSchema = z.object({id: str, displayName: nstr, avatarUrl: nstr});

/** Per-project permissions the server computes for the caller (project-access.service.ts). */
export const ProjectPermissionsSchema = z
  .object({
    view: z.boolean(),
    edit_project: z.boolean(),
    assign_tasks: z.boolean(),
    create_edit_tasks: z.boolean(),
    manage_members: z.boolean(),
    manage_milestones: z.boolean(),
    manage_groups: z.boolean(),
    manage_files: z.boolean(),
    view_reports: z.boolean(),
    manage_settings: z.boolean(),
    archive_project: z.boolean(),
    delete_project: z.boolean(),
  })
  .partial();
export type ProjectPermissions = z.infer<typeof ProjectPermissionsSchema>;
export type ProjectAction = keyof ProjectPermissions;

const MilestoneMiniSchema = z.object({id: str, title: str, targetDate: nstr, status: nstr});

/** GET /workspaces/{id}/projects rows (projects.service.ts listProjects, decorated). */
export const ProjectRowSchema = z.object({
  id: str,
  workspaceId: str,
  name: str,
  identifierPrefix: nstr,
  description: nstr,
  icon: nstr,
  color: nstr,
  ownerId: nstr,
  owner: UserMiniSchema.nullable().optional(),
  status: str,
  progressStatus: nstr,
  priority: nstr,
  visibility: nstr,
  taskAssignmentPolicy: nstr,
  startDate: nstr,
  dueDate: nstr,
  progress: nnum,
  progressCalculationMode: nstr,
  progressMode: nstr,
  archivedAt: nstr,
  createdAt: str,
  updatedAt: str,
  taskCount: nnum,
  completedTaskCount: nnum,
  overdueTaskCount: nnum,
  milestoneCount: nnum,
  completedMilestoneCount: nnum,
  nextMilestone: MilestoneMiniSchema.nullable().optional(),
  memberCount: nnum,
  isBookmarked: nbool,
  lastViewedAt: nstr,
  isExplicitMember: nbool,
  membershipPendingRequest: nbool,
  currentUserRole: nstr,
  currentUserPermissions: ProjectPermissionsSchema.optional(),
});
export type ProjectRow = z.infer<typeof ProjectRowSchema>;
export const ProjectListSchema = z.array(ProjectRowSchema);

/** GET /workspaces/{id}/projects/summary. */
export const ProjectSummarySchema = z.object({
  totalProjects: z.number(),
  activeProjects: z.number(),
  completedProjects: z.number(),
  overdueProjects: z.number(),
  onHoldProjects: z.number(),
  upcomingDeadlines: z.number(),
});
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;

/** GET /workspaces/{id}/project-templates. */
export const ProjectTemplateSchema = z.object({id: str, name: str, description: nstr, category: nstr});
export const ProjectTemplatesSchema = z.array(ProjectTemplateSchema);
export type ProjectTemplate = z.infer<typeof ProjectTemplateSchema>;

/** GET /projects/permission-matrix: role → permissions. */
export const PermissionMatrixSchema = z.record(ProjectPermissionsSchema);

/** GET /projects/{id} (projects.service.ts getProject). */
export const ProjectDetailSchema = ProjectRowSchema.extend({
  description: nstr,
  descriptionFormat: nstr,
  estimatedHours: nnum,
  budget: nnum,
  currency: nstr,
  allowedAssigneeUserIds: z.array(str).nullable().optional(),
  allowedAssigneeDeptIds: z.array(str).nullable().optional(),
  counts: z
    .object({tasks: z.number(), members: z.number(), comments: z.number(), unreadComments: z.number(), files: z.number(), milestones: z.number(), activity: z.number()})
    .partial()
    .optional(),
  taskGroups: z.array(z.object({id: str, name: str, sortOrder: nnum})).optional(),
});
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>;

/** GET /projects/{id}/overview. */
export const ProjectOverviewSchema = z.object({
  summary: z.object({
    progress: z.number(),
    progressStatus: str,
    progressCalculationMode: nstr,
    totalTasks: z.number(),
    completedTasks: z.number(),
    pendingTasks: z.number(),
    inProgressTasks: z.number(),
    overdueTasks: z.number(),
    awaitingApprovalTasks: nnum,
    upcomingTasks: nnum,
    totalMilestones: z.number(),
    completedMilestones: z.number(),
    memberCount: z.number(),
    departmentCount: nnum,
    estimatedWorkingHours: nnum,
    actualWorkingHours: nnum,
  }),
  charts: z
    .object({
      statusDistribution: z.array(z.object({status: nstr, name: nstr, label: nstr, count: z.number()}).passthrough()).optional(),
      milestoneProgress: z.array(z.object({id: nstr, title: nstr, progress: nnum}).passthrough()).optional(),
    })
    .partial()
    .optional(),
  upcomingDeadlines: z.array(z.object({id: str, title: str, dueDate: nstr}).passthrough()).optional(),
});
export type ProjectOverview = z.infer<typeof ProjectOverviewSchema>;

/** GET /projects/{id}/workload. */
export const ProjectWorkloadSchema = z.object({
  employees: z.array(
    z.object({
      userId: str,
      displayName: nstr,
      role: nstr,
      pendingTasks: z.number(),
      completedTasks: z.number(),
      overdueTasks: z.number(),
      estimatedHours: nnum,
      actualHours: nnum,
      utilizationPercent: nnum,
      status: nstr,
    }),
  ),
  unassignedTasks: z.array(z.object({id: str, title: str}).passthrough()).optional(),
});
export type ProjectWorkload = z.infer<typeof ProjectWorkloadSchema>;

/** GET /projects/{id}/reports (json). */
export const ProjectReportsSchema = z.object({
  metrics: z.object({totalTasks: z.number(), completedTasks: z.number(), completionRate: z.number(), overdueTasks: z.number(), totalTrackedHours: z.number()}),
  employeeTaskCompletionReport: z.array(z.object({userId: str, name: nstr, assigned: z.number(), completed: z.number(), completionRate: z.number()})).optional(),
  hoursComparisonReport: z
    .object({projectEstimatedHours: nnum, taskEstimatedHours: nnum, actualHoursLogged: nnum, varianceHours: nnum})
    .partial()
    .optional(),
});
export type ProjectReports = z.infer<typeof ProjectReportsSchema>;

/** GET /projects/{id}/activity. */
export const ProjectActivitySchema = z.object({
  id: str,
  activityType: str,
  entityType: nstr,
  fieldChanged: nstr,
  previousValue: nstr,
  newValue: nstr,
  createdAt: str,
  actor: UserMiniSchema.nullable().optional(),
});
export const ProjectActivityListSchema = z.array(ProjectActivitySchema);
export type ProjectActivity = z.infer<typeof ProjectActivitySchema>;

/** GET /projects/{id}/impact — what deleting would remove. */
export const ProjectImpactSchema = z.object({taskCount: z.number(), memberCount: z.number(), milestoneCount: z.number(), fileCount: z.number()});
export type ProjectImpact = z.infer<typeof ProjectImpactSchema>;

/** GET /projects/{id}/progress/history. */
export const ProgressHistorySchema = z.array(
  z.object({id: str, progress: nnum, previousProgress: nnum, progressStatus: nstr, note: nstr, createdAt: str, changedBy: UserMiniSchema.nullable().optional()}).passthrough().transform(h => ({
    id: h.id,
    progress: h.progress ?? null,
    previousProgress: h.previousProgress ?? null,
    progressStatus: h.progressStatus ?? null,
    note: h.note ?? null,
    createdAt: h.createdAt,
    changedBy: h.changedBy ?? null,
  })),
);

/** GET /projects/{id}/eligible-assignees: project-constrained members (internals dropped). */
export const EligibleAssigneesSchema = z.object({
  policy: str,
  members: z.array(
    z.object({userId: str, user: UserMiniSchema.nullable().optional(), projectRole: nstr, activeTaskCount: nnum, workloadLevel: nstr, isOnLeave: nbool}),
  ),
  emptyReason: nstr,
});
export type EligibleAssignees = z.infer<typeof EligibleAssigneesSchema>;

/** GET/POST /projects/{id}/notification-preferences. */
export const NotificationPrefsSchema = z.object({
  inAppEnabled: z.boolean(),
  emailEnabled: z.boolean(),
  whatsappEnabled: z.boolean(),
  frequency: str,
  events: z.record(z.boolean()),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefsSchema>;

/** GET /projects/{id}/members. */
export const ProjectMemberSchema = z.object({
  userId: str,
  role: str,
  isDirect: nbool,
  membershipSource: nstr,
  customPermissions: z.record(z.boolean()).nullable().optional(),
  joinedAt: nstr,
  user: UserMiniSchema.nullable().optional(),
  workload: z.object({totalTasks: nnum, activeTasks: nnum, completedTasks: nnum}).partial().nullable().optional(),
});
export const ProjectMembersSchema = z.array(ProjectMemberSchema);
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

export const MemberHistorySchema = z.array(
  z.object({id: str, action: nstr, activityType: nstr, role: nstr, previousRole: nstr, newRole: nstr, createdAt: str, user: UserMiniSchema.nullable().optional(), actor: UserMiniSchema.nullable().optional()}),
);

export const ProjectDepartmentSchema = z.object({
  departmentId: str,
  department: z.object({id: str, name: str}).nullable().optional(),
  defaultRole: nstr,
  membershipMode: nstr,
});
export const ProjectDepartmentsSchema = z.array(ProjectDepartmentSchema);

/** Task groups (project-collaboration.service.ts listTaskGroups). */
export const TaskGroupSchema = z.object({
  id: str,
  name: str,
  color: nstr,
  sortOrder: nnum,
  isCollapsed: nbool,
  isArchived: nbool,
  taskCount: nnum,
  completedTaskCount: nnum,
});
export const TaskGroupsSchema = z.array(TaskGroupSchema);
export type TaskGroup = z.infer<typeof TaskGroupSchema>;

/** Milestones (project-collaboration.service.ts listMilestones). */
export const MilestoneSchema = z.object({
  id: str,
  title: str,
  description: nstr,
  startDate: nstr,
  targetDate: str,
  completionDate: nstr,
  status: str,
  priority: nstr,
  progress: z.number(),
  sortOrder: nnum,
  responsibleUserId: nstr,
  approvalStatus: nstr,
  taskCount: nnum,
  completedTaskCount: nnum,
  dependencies: z.array(z.object({dependsOnMilestoneId: str}).passthrough().transform(d => ({dependsOnMilestoneId: d.dependsOnMilestoneId}))).optional(),
});
export const MilestonesSchema = z.array(MilestoneSchema);
export type Milestone = z.infer<typeof MilestoneSchema>;

/** Project files: storage key / provider / bucket / checksum stripped. */
export const ProjectFileSchema = z.object({
  id: str,
  originalFileName: str,
  mimeType: str,
  sizeBytes: z.number(),
  category: nstr,
  description: nstr,
  versionNumber: z.number(),
  versionGroupId: nstr,
  visibility: nstr,
  downloadEnabled: nbool,
  milestoneId: nstr,
  source: nstr,
  createdAt: str,
  uploader: UserMiniSchema.nullable().optional(),
});
export const ProjectFilesSchema = z.array(ProjectFileSchema);
export type ProjectFile = z.infer<typeof ProjectFileSchema>;

/** Project comments (+ reactions, replies, unread). */
const CommentReactionSchema = z.object({userId: str, emoji: str});
export const ProjectCommentSchema = z.object({
  id: str,
  authorId: str,
  author: UserMiniSchema.nullable().optional(),
  parentCommentId: nstr,
  content: str,
  isPinned: z.boolean(),
  isEdited: nbool,
  createdAt: str,
  updatedAt: nstr,
  isUnread: nbool,
  reactions: z.array(CommentReactionSchema).optional(),
  mentions: z.array(z.object({mentionedUserId: nstr}).passthrough().transform(m => ({mentionedUserId: m.mentionedUserId ?? null}))).optional(),
  replies: z.array(z.object({id: str}).passthrough().transform(r => ({id: r.id}))).optional(),
});
export type ProjectComment = z.infer<typeof ProjectCommentSchema>;
export const ProjectCommentsSchema = z.object({comments: z.array(ProjectCommentSchema), lastReadAt: nstr});
export type ProjectComments = z.infer<typeof ProjectCommentsSchema>;
export const CreatedProjectCommentSchema = ProjectCommentSchema.omit({isUnread: true});

/** Folders and task lists. */
export const FolderSchema = z.object({
  id: str,
  projectId: str,
  parentFolderId: nstr,
  name: str,
  sortOrder: nnum,
  status: nstr,
});
export const FoldersSchema = z.array(FolderSchema);
export type Folder = z.infer<typeof FolderSchema>;

export const TaskListRowSchema = z.object({
  id: str,
  projectId: nstr,
  folderId: nstr,
  name: str,
  sortOrder: z.number(),
  isInbox: nbool,
  status: nstr,
  _count: z.object({tasks: z.number()}).optional(),
});
export const TaskListRowsSchema = z.array(TaskListRowSchema);
export type TaskListRow = z.infer<typeof TaskListRowSchema>;

/** GET /projects/{id}/approval-structure (hierarchy.service.ts getProject). */
export const ApprovalStructureSchema = z.object({
  id: str,
  roles: z.record(z.array(str)),
  approvalWorkflowId: nstr,
  milestones: z.array(z.object({id: str, title: nstr, requiresApproval: nbool, approvalWorkflowId: nstr}).passthrough().transform(m => ({id: m.id, title: m.title ?? null, requiresApproval: m.requiresApproval ?? null, approvalWorkflowId: m.approvalWorkflowId ?? null}))),
  canManage: z.boolean(),
});
export type ApprovalStructure = z.infer<typeof ApprovalStructureSchema>;

export const IdSchema = z.object({id: str});
export const BookmarkSchema = z.object({bookmarked: z.boolean()});
export const ReactionResultSchema = z.object({action: str, emoji: str});
