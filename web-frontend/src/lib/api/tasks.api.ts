import { apiClient, apiDownloadBlob, apiUploadWithProgress } from './client';
import { withWorkloadConfirmation } from '../tasks/workload-confirmation';
import type { VoiceTranscriptSegment } from '../voice/transcript';

export type { VoiceTranscriptSegment };

export interface TaskProofAiSummaryResult {
  advisory: boolean;
  humanReviewRequired: boolean;
  notice: string;
  proof: {
    id: string;
    version: number;
    status: string;
    proofType: string;
  };
  analysedFiles: Array<{ attachmentId: string; fileName: string }>;
  notAnalysed: Array<{ fileName: string; reason: string }>;
  status: 'NO_ANALYSABLE_EVIDENCE' | 'READY';
  summary: {
    overview: string;
    visibleElements: string[];
    visibleText: string[];
    relevantObservations: string[];
    potentialInconsistencies: string[];
    missingOrUnclear: string[];
    questionsForReviewer: string[];
  } | null;
  meta: {
    requestId: string;
    model: string;
    cached: boolean;
    latencyMs: number;
  } | null;
}

export interface TaskStatus {
  id: string;
  name: string;
  category: 'NOT_STARTED' | 'ACTIVE' | 'DONE' | 'CANCELLED';
  color: string;
  isDefault?: boolean;
  sortOrder?: number;
}

export interface ChecklistItem {
  id: string;
  checklistId: string;
  title: string;
  instructions?: string | null;
  isRequired?: boolean;
  isCompleted: boolean;
  completedBy?: string | null;
  completedAt?: string | null;
  sortOrder: number;
  assignedUserId?: string | null;
  assignedTo?: string | null;
  dueDate?: string | null;
  approvalRequired?: boolean | null;
  approvalStatus?: string;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  reviewComment?: string | null;
  rejectionReason?: string | null;
  reviewer?: { id: string; displayName: string; avatarUrl?: string | null } | null;
  proofRequired?: boolean | null;
  proofType?: string | null;
  proofTypes?: string[];
  proofPrompt?: string | null;
  attachments?: any;
  isArchived?: boolean;
  archivedAt?: string | null;
  submissions?: any[];
}

export interface Checklist {
  id: string;
  taskId: string;
  title: string;
  sortOrder: number;
  items: ChecklistItem[];
}

export interface TaskDependency {
  id: string;
  predecessorTaskId: string;
  successorTaskId: string;
  dependencyType: 'FINISH_TO_START' | 'START_TO_START' | 'FINISH_TO_FINISH' | 'START_TO_FINISH';
  lagMinutes?: number;
  predecessor?: { id: string; taskKey: string; title: string; status: TaskStatus };
  successor?: { id: string; taskKey: string; title: string; status: TaskStatus };
  predecessorTask?: { id: string; taskKey: string; title: string; status: TaskStatus };
  successorTask?: { id: string; taskKey: string; title: string; status: TaskStatus };
}

export interface TaskWatcher {
  id: string;
  userId: string;
  user: { id: string; displayName: string };
}

export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string;
  startedAt: string;
  endedAt?: string | null;
  durationSeconds: number;
  description?: string | null;
  isBillable: boolean;
  user?: { id: string; displayName: string; avatarUrl?: string | null };
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  content: string;
  contentFormat: string;
  visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds?: string | null;
  createdAt: string;
  updatedAt: string;
  author: { id: string; displayName: string; avatarUrl?: string | null; phoneNumber?: string };
  voiceAttachmentId?: string | null;
  voiceDurationSeconds?: number | null;
  transcript?: string | null;
  transcriptStatus?: 'NONE' | 'PROCESSING' | 'DONE' | 'FAILED' | 'UNAVAILABLE';
  /** Timestamped pieces when the speech model returns them (JSON string from list endpoints). */
  transcriptSegments?: VoiceTranscriptSegment[] | string | null;
  transcriptLanguage?: string | null;
  /** The machine transcript, kept when the author edits `transcript`. */
  transcriptOriginal?: string | null;
  transcriptEditedAt?: string | null;
  replies?: TaskComment[];
  reactions?: Array<{
    id: string;
    emoji: string;
    userId: string;
    user?: { id: string; displayName: string };
  }>;
  mentions?: Array<{
    id: string;
    mentionedUserId: string;
    user?: { id: string; displayName: string };
  }>;
}

export interface TaskAttachment {
  id: string;
  taskId: string;
  uploadedBy: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  downloadUrl?: string;
  checksum?: string | null;
  visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds?: string | null;
  createdAt: string;
  uploader?: { id: string; displayName: string; avatarUrl?: string | null };
}

export interface TaskActivity {
  id: string;
  taskId: string;
  action?: string;
  activityType?: string;
  fieldChanged?: string | null;
  changedField?: string | null;
  oldValue?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  metadata?: string | null;
  createdAt: string;
  actor?: { id: string; displayName: string; phoneNumber?: string };
}

export interface TaskAssignment {
  id?: string;
  userId: string;
  user: {
    id: string;
    displayName: string;
    avatarUrl?: string | null;
    phoneNumber?: string;
  };
}

export interface TaskItem {
  id: string;
  taskKey: string;
  workspaceId?: string;
  projectId?: string | null;
  taskListId?: string;
  taskGroupId?: string | null;
  milestoneId?: string | null;
  parentTaskId?: string | null;
  untilDone?: boolean;
  weight?: number;
  title: string;
  description?: string | null;
  descriptionFormat?: string;
  statusId?: string;
  status: TaskStatus;
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  taskType?: string;
  category?: string | null;
  departmentId?: string | null;
  department?: {
    id: string;
    name: string;
    code: string;
    icon?: string | null;
    color?: string | null;
  } | null;
  ownerId?: string | null;
  owner?: { id: string; displayName: string; avatarUrl?: string | null } | null;
  creator?: { id: string; displayName: string } | null;
  project?: {
    id: string;
    name: string;
    identifierPrefix: string;
    color?: string | null;
  } | null;
  taskList?: {
    id: string;
    name: string;
    icon?: string | null;
    color?: string | null;
  } | null;
  taskGroup?: {
    id: string;
    name: string;
    color?: string | null;
  } | null;
  milestone?: {
    id: string;
    title: string;
    targetDate?: string;
  } | null;
  progress: number;
  startDate?: string | null;
  dueDate?: string | null;
  originalDueDate?: string | null;
  carriedForwardCount?: number;
  carriedForwardDays?: number;
  defaultDueTimeApplied?: boolean;
  completedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  estimatedMinutes?: number | null;
  dueTimezone?: string | null;
  version?: number;
  isArchived?: boolean;
  visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds?: string[] | string | null;
  requiresClientApproval?: boolean;
  clientApprovalStatus?: string;
  requiresApproval?: boolean;
  /** 'CREATION' while the task itself waits for approval: nobody can start, finish or book time on it */
  approvalHold?: string | null;
  approvalStatus?: string;
  approvalWorkflowId?: string | null;
  approvalRequestId?: string | null;
  requiresCompletionProof?: boolean;
  completionProofType?: string | null;
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofTypes?: string[];
  completionProofMinAttachments?: number;
  completionProofStatus?: string;
  completionProofReviewComment?: string | null;
  completionProofReviewedAt?: string | null;
  completionProofPrompt?: string | null;
  completionProofData?: string | null;
  completionProofNotes?: string | null;
  completionProofSubmittedAt?: string | null;
  proofSubmissions?: any[];
  assignmentMode?: 'COLLABORATIVE' | 'INDIVIDUAL';
  primaryAssigneeId?: string | null;
  assignedById?: string | null;
  assignedAt?: string | null;
  instructions?: string | null;
  links?: string | Array<{ label: string; url: string }> | null;
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: string | Record<string, any> | null;
  locationVerificationStatus?: string;
  locationVerifications?: any[];
  isAllDay?: boolean;
  sortOrder?: number;
  progressStrategy?: string;
  recurrenceRule?: any;
  isRecurrenceOccurrence?: boolean;
  recurrenceSeriesId?: string | null;
  reminders?: any[];
  remindersDisabled?: boolean;
  customReminderConfig?: string | null;
  customValues?: Array<{ id?: string; customFieldId: string; value: string; customField?: any }>;
  predecessors?: TaskDependency[];
  successors?: TaskDependency[];
  relationshipsA?: any[];
  relationshipsB?: any[];
  attachments?: TaskAttachment[];
  timeEntries?: TimeEntry[];
  approvalRequests?: any[];
  clientApprovals?: any[];
  _count?: { subtasks?: number; comments?: number; attachments?: number };
  sourceModule?: string | null;
  sourceRecordId?: string | null;
  departments?: Array<{
    departmentId: string;
    department: { id: string; name: string; code: string; color?: string | null };
  }>;
  isClientRequest?: boolean;
  requestedByClientId?: string | null;
  assignments?: TaskAssignment[];
  watchers?: TaskWatcher[];
  checklists?: Checklist[];
  subtasks?: TaskItem[];
  customFields?: Record<string, any>;
  labels?: Array<{ id?: string; labelId?: string; name?: string; color?: string; label?: { id: string; name: string; color: string } }>;
  actionCapabilities?: TaskActionCapabilities;
}

export interface TaskActionCapabilities {
  canView: boolean;
  canUpdate: boolean;
  canAssign: boolean;
  canComplete: boolean;
  canReopen: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canDelete: boolean;
  canDuplicate: boolean;
  canComment: boolean;
  canDeleteOwnComment: boolean;
  canModerateComments: boolean;
  canUploadAttachment: boolean;
  canDeleteOwnAttachment: boolean;
  canModerateAttachments: boolean;
  canManageChecklists: boolean;
  canConfigureChecklists: boolean;
  canCompleteChecklist: boolean;
  canSubmitChecklistProof: boolean;
  canReviewChecklist: boolean;
  canApproveChecklist: boolean;
  canTrackTime: boolean;
  canManageTimeEntries: boolean;
  canApproveTimeEntries: boolean;
  canSubmitApproval: boolean;
  canApproveTask: boolean;
  canSubmitProof: boolean;
  canReviewProof: boolean;
  /** Whether the stored proof, location and client sign-off rules may be changed */
  canChangeCompletionRules?: boolean;
}

export interface CreateUnifiedTaskPayload {
  title: string;
  description?: string;
  descriptionFormat?: 'HTML' | 'MARKDOWN' | 'PLAIN_TEXT';
  instructions?: string;
  links?: Array<{ label: string; url: string }>;
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: Record<string, any> | null;
  priority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE' | string;
  category?: string | null;
  taskType?: 'TASK' | 'BUG' | 'FEATURE' | 'STORY' | 'MILESTONE' | 'REQUEST' | string;
  dueDate?: string | null;
  startDate?: string | null;
  dueTimezone?: string;
  hasExplicitTime?: boolean;
  applyDefaultDueTime?: boolean;
  isAllDay?: boolean;
  ownerId?: string;
  assigneeIds?: string[];
  assignmentMode?: 'COLLABORATIVE' | 'INDIVIDUAL';
  primaryAssigneeId?: string | null;
  watcherIds?: string[];
  departmentId?: string | null;
  departmentIds?: string[];
  assignToDepartmentMembers?: boolean;
  statusId?: string;
  estimatedMinutes?: number | null;
  projectId?: string | null;
  taskListId?: string | null;
  taskGroupId?: string | null;
  milestoneId?: string | null;
  parentTaskId?: string | null;
  weight?: number;
  untilDone?: boolean;
  remindersDisabled?: boolean;
  useSmartReminderDefaults?: boolean;
  reminders?: Array<{
    reminderType: 'AT_DUE_DATE' | 'BEFORE_DUE_DATE' | 'SPECIFIC_TIME' | string;
    offsetMinutes?: number;
    scheduledAt?: string;
    timezone?: string;
    channels?: string[];
  }>;
  checklists?: Array<{
    id?: string;
    title: string;
    items?: Array<{
      id?: string;
      title: string;
      instructions?: string | null;
      isRequired?: boolean;
      assignedUserId?: string | null;
      dueDate?: string | null;
      sortOrder?: number;
      approvalRequired?: boolean | null;
      proofRequired?: boolean | null;
      proofType?: string | null;
      proofTypes?: string[];
      proofPrompt?: string | null;
      attachments?: any[];
    }>;
  }>;
  subtasks?: Array<{
    id?: string;
    title: string;
    priority?: string;
    assigneeId?: string | null;
    dueDate?: string | null;
    statusId?: string;
  }>;
  dependencies?: Array<{
    taskId: string;
    direction?: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO';
    lagHours?: number;
  }>;
  recurrenceRule?: {
    recurrenceType: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
    frequency?: number;
    intervalDays?: number;
    daysOfWeek?: string;
    dayOfMonth?: number;
    monthDayPolicy?: 'CLAMP' | 'LAST_DAY' | 'SKIP';
    behavior?: 'SCHEDULE_BASED' | 'COMPLETION_BASED';
    endMode?: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
    startsAt?: string | null;
    endsAt?: string | null;
    maxOccurrences?: number | null;
    skipMissedOccurrences?: boolean;
    ruleConfiguration?: string | null;
    timezone?: string;
  } | null;
  customFieldValues?: Array<{ customFieldId: string; value: string }>;
  overrideOverloadWarning?: boolean;
  labelIds?: string[];
  inlineTags?: Array<{ name: string; color?: string }>;
  attachments?: Array<{
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey?: string;
    visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  }>;
  attachmentIds?: string[];
  visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds?: string[];
  requiresClientApproval?: boolean;
  isClientRequest?: boolean;
  requestedByClientId?: string | null;
  requiresApproval?: boolean;
  approvalWorkflowId?: string | null;
  submitForApprovalOnCreate?: boolean;
  requiresCompletionProof?: boolean;
  completionProofType?: string;
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofTypes?: string[];
  completionProofMinAttachments?: number;
  completionProofPrompt?: string;
  completionEvidenceRules?: Record<string, unknown> | null;
  idempotencyKey?: string;
  draftId?: string;
  contextKey?: string;
  sourceModule?: string;
  sourceRecordId?: string;
  templateId?: string;
}

export type UpdateTaskPayload = Partial<Omit<TaskItem, 'labels' | 'visibleClientIds' | 'recurrenceRule'>> & {
  expectedVersion?: number;
  assigneeIds?: string[];
  departmentIds?: string[];
  watcherIds?: string[];
  labelIds?: string[];
  inlineTags?: Array<{ name: string; color?: string }>;
  visibleClientIds?: string[];
  customFieldValues?: Array<{ customFieldId: string; value: string }>;
  checklists?: CreateUnifiedTaskPayload['checklists'];
  subtasks?: CreateUnifiedTaskPayload['subtasks'];
  dependencies?: CreateUnifiedTaskPayload['dependencies'];
  recurrenceRule?: CreateUnifiedTaskPayload['recurrenceRule'];
  editScope?: 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES';
  reminders?: CreateUnifiedTaskPayload['reminders'];
  hasExplicitTime?: boolean;
  applyDefaultDueTime?: boolean;
};

export interface MoveTaskPayload {
  targetTaskListId?: string | null;
  targetProjectId?: string | null;
  targetTaskGroupId?: string | null;
  targetMilestoneId?: string | null;
  assigneeConflictResolution?: 'ABORT' | 'ADD_TO_PROJECT' | 'UNASSIGN_INELIGIBLE' | 'KEEP';
  detachFromProject?: boolean;
}

export interface TaskCreateContextResponse {
  workspace: { id: string; name: string; timezone: string; timeFormat: string };
  projects: any[];
  groupedProjects: {
    recent: any[];
    myProjects: any[];
    active: any[];
    otherAccessible: any[];
  };
  selectedProjectContext: {
    project: any;
    taskAssignmentPolicy: string;
    taskGroups: any[];
    milestones: any[];
    taskLists: any[];
  } | null;
  eligibleMembers: any[];
  assignmentPolicy: string;
  emptyAssigneesReason: string | null;
  departments: any[];
  allWorkspaceDepartments: any[];
  allWorkspaceMembers: any[];
  clients: any[];
  statuses: TaskStatus[];
  labels: Array<{ id: string; name: string; color: string }>;
  customFields: any[];
  approvalWorkflows: any[];
  matchedApprovalRule: any | null;
  effectiveSettings: any;
  settingSources: Record<string, string>;
  workspaceTimezone: string;
  templates: any[];
  draft: any | null;
  capabilities: {
    canCreateTask: boolean;
    canAssignTasks: boolean;
    canCreateProject: boolean;
    canManageProjectMembers: boolean;
    canManageDepartments: boolean;
    canConfigureApproval: boolean;
    canManageCustomFields: boolean;
    canCreateLabels: boolean;
  };
}

export interface TaskQueryFilter {
  workspaceId?: string;
  projectId?: string;
  projectIds?: string[];
  taskListId?: string;
  taskGroupId?: string;
  milestoneId?: string;
  departmentId?: string;
  departmentIds?: string[];
  statusIds?: string[];
  statusCategory?: 'NOT_STARTED' | 'ACTIVE' | 'DONE' | 'CANCELLED';
  priorities?: string[];
  taskTypes?: string[];
  labelIds?: string[];
  ownerId?: string;
  assigneeId?: string;
  assigneeIds?: string[];
  assignedByIds?: string[];
  untilDone?: boolean;
  includeUntilDoneCarryForward?: boolean;
  approvalStatuses?: string[];
  checklistProgress?: 'NONE' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  isRecurring?: boolean;
  requiresCompletionProof?: boolean;
  proofStatus?: 'ANY' | 'REQUIRED' | 'SUBMITTED' | 'MISSING';
  requiresLocationVerification?: boolean;
  dueBefore?: string;
  dueAfter?: string;
  startBefore?: string;
  startAfter?: string;
  createdBefore?: string;
  createdAfter?: string;
  completedBefore?: string;
  completedAfter?: string;
  isArchived?: boolean;
  presetKey?: string;
  customFieldFilters?: Array<{ customFieldId: string; operator?: string; value?: string }>;
  scope?: 'ALL' | 'MINE' | 'DEPT';
  mineMode?: 'ALL' | 'MY_WORK' | 'ASSIGNED_TO_ME' | 'ASSIGNED_BY_ME' | 'CREATED_BY_ME' | 'FOLLOWING';
  statusFilter?: string;
  includeSubtasks?: boolean;
  groupBy?: string;
  includeCounts?: boolean;
  search?: string;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface TaskQueryResponse {
  data: TaskItem[];
  groups?: Array<{ key: string; label: string; count: number; tasks: TaskItem[] }>;
  meta: {
    total: number;
    limit: number;
    offset: number;
    workspaceType?: string;
    scopeCounts?: Record<string, number>;
    statusCounts?: Record<string, number>;
  };
}

export const tasksApi = {
  getMyTasks: async (
    filter: 'today' | 'upcoming' | 'overdue' | 'completed' | 'all' | 'following' = 'today',
    workspaceId?: string
  ): Promise<TaskItem[]> => {
    const qs = new URLSearchParams({ filter });
    if (workspaceId) qs.set('workspaceId', workspaceId);
    return apiClient<TaskItem[]>(`/me/tasks?${qs.toString()}`);
  },

  queryTasks: async (payload: TaskQueryFilter): Promise<TaskQueryResponse> => {
    return apiClient<TaskQueryResponse>('/tasks/query', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getTask: async (id: string): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${id}`);
  },

  createTask: async (taskListId: string, payload: CreateUnifiedTaskPayload): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/task-lists/${taskListId}/tasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createProjectTask: async (projectId: string, payload: CreateUnifiedTaskPayload): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/projects/${projectId}/tasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCreateContext: async (
    workspaceId: string,
    params?: {
      projectId?: string;
      departmentId?: string;
      employeeId?: string;
      clientId?: string;
      templateId?: string;
      taskType?: string;
      contextKey?: string;
    },
  ): Promise<TaskCreateContextResponse> => {
    const qs = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') qs.set(k, v);
      });
    }
    const queryStr = qs.toString();
    return apiClient<TaskCreateContextResponse>(
      `/workspaces/${workspaceId}/tasks/create-context${queryStr ? `?${queryStr}` : ''}`,
    );
  },

  createUnifiedTask: async (
    workspaceId: string,
    payload: CreateUnifiedTaskPayload,
  ): Promise<{
    mode: 'COLLABORATIVE' | 'INDIVIDUAL';
    createdCount: number;
    deduplicated: boolean;
    primaryTask: TaskItem;
    tasks: TaskItem[];
  }> => {
    return apiClient(`/workspaces/${workspaceId}/tasks/unified`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTask: async (id: string, payload: UpdateTaskPayload): Promise<TaskItem> => {
    // Assignee changes opt in to the workload confirmation step (DEC-457).
    if (payload.assigneeIds === undefined) {
      return apiClient<TaskItem>(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    }
    return withWorkloadConfirmation((override) =>
      apiClient<TaskItem>(`/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...payload, overrideOverloadWarning: override }),
      }),
    );
  },

  replaceTask: async (id: string, payload: UpdateTaskPayload): Promise<TaskItem> => {
    if (payload.assigneeIds === undefined) {
      return apiClient<TaskItem>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    }
    return withWorkloadConfirmation((override) =>
      apiClient<TaskItem>(`/tasks/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...payload, overrideOverloadWarning: override }),
      }),
    );
  },

  completeTask: async (id: string): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${id}/complete`, { method: 'POST' });
  },

  reopenTask: async (id: string): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${id}/reopen`, { method: 'POST' });
  },

  createSubtask: async (parentTaskId: string, payload: {
    title: string;
    description?: string;
    priority?: string;
    dueDate?: string;
    assigneeIds?: string[];
    statusId?: string;
  }): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${parentTaskId}/subtasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reparentTask: async (id: string, newParentTaskId: string | null): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${id}/reparent`, {
      method: 'POST',
      body: JSON.stringify({ parentTaskId: newParentTaskId, newParentTaskId }),
    });
  },

  assignUsers: async (id: string, userIds: string[]): Promise<{ count: number }> => {
    return withWorkloadConfirmation((override) =>
      apiClient<{ count: number }>(`/tasks/${id}/assignees`, {
        method: 'POST',
        body: JSON.stringify(override ? { userIds, overrideOverloadWarning: true } : { userIds }),
      }),
    );
  },

  removeAssignee: async (taskId: string, userId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${taskId}/assignees/${userId}`, {
      method: 'DELETE',
    });
  },

  moveTask: async (id: string, targetOrPayload: string | MoveTaskPayload): Promise<TaskItem> => {
    const body =
      typeof targetOrPayload === 'string' ? { targetTaskListId: targetOrPayload } : targetOrPayload;
    return apiClient<TaskItem>(`/tasks/${id}/move`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  bulkMoveTasksToProject: async (
    payload: MoveTaskPayload & { taskIds: string[] },
  ): Promise<{ total: number; movedCount: number; failedCount: number; moved: any[]; failures: any[] }> => {
    return apiClient(`/tasks/bulk-move-project`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCompletionReadiness: async (taskId: string): Promise<{
    taskId: string;
    /** Completion Engine 2.0 contract (additive; older servers omit these). */
    completionCycle?: number;
    isCompleted?: boolean;
    readiness?: { state: string; totalRequirements: number; satisfiedRequirements: number };
    requirements?: Array<{ key: string; status: 'SATISFIED' | 'PENDING' | 'BLOCKED' | 'NOT_APPLICABLE' }>;
    proof?: { required: boolean; verificationMode: 'NONE' | 'AUTO_VALIDATE' | 'MANUAL_REVIEW'; status: string; version: number | null };
    approval?: { required: boolean; status: string };
    nextAction?: { type: string; allowed: boolean };
    canComplete: boolean;
    canSubmitForApproval: boolean;
    requiresApprovalFlow: boolean;
    actionRequired: 'COMPLETE' | 'SUBMIT_FOR_APPROVAL' | 'BLOCKED' | 'ALREADY_DONE';
    blockers: Array<{
      code: string;
      category: string;
      title: string;
      message: string;
      nextAction: string;
      metadata?: Record<string, any>;
    }>;
    summary: {
      checklistsRemaining: number;
      checklistApprovalsPending: number;
      blockingDependencies: number;
      locationVerified: boolean;
      proofSatisfied: boolean;
      missingCustomFields: number;
      approvalStatus: string;
      clientApprovalStatus: string;
    };
  }> => {
    return apiClient(`/tasks/${taskId}/completion-readiness`);
  },

  submitCompletionProof: async (
    taskId: string,
    payload: {
      proofType?: string;
      notes?: string;
      externalUrl?: string;
      proofData?: Record<string, any>;
      attachments?: Array<{
        attachmentId?: string;
        originalFileName: string;
        mimeType: string;
        sizeBytes: number;
        storageKey?: string;
        mediaType?: string;
        slot?: string;
        captureSource?: string;
        capturedAt?: string;
      }>;
      evidence?: Record<string, unknown>;
      /** Latest proof version seen in the current cycle (0 = none); newer on the server → 409 PROOF_VERSION_CONFLICT. */
      expectedProofVersion?: number;
      completionCycle?: number;
      /** Same key + same payload returns the stored proof instead of submitting twice. */
      idempotencyKey?: string;
    },
  ): Promise<any> => {
    return apiClient(`/tasks/${taskId}/completion-proof`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listCompletionProofs: async (taskId: string): Promise<any[]> => {
    return apiClient(`/tasks/${taskId}/completion-proofs`);
  },

  reviewCompletionProof: async (
    taskId: string,
    payload: { decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT'; comment?: string; rejectionReason?: string; proofId?: string },
  ): Promise<any> => {
    return apiClient(`/tasks/${taskId}/completion-proofs/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  summarizeCompletionProof: async (
    workspaceId: string,
    taskId: string,
    proofId?: string,
  ): Promise<TaskProofAiSummaryResult> => {
    return apiClient<TaskProofAiSummaryResult>(
      `/workspaces/${encodeURIComponent(workspaceId)}/tasks/${encodeURIComponent(taskId)}/proofs/ai-summary`,
      {
        method: 'POST',
        body: JSON.stringify(proofId ? { proofId } : {}),
        timeoutMs: 120_000,
      },
    );
  },

  verifyTaskLocation: async (
    taskId: string,
    payload: {
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      capturedAt?: string;
      permissionDenied?: boolean;
      failureReason?: string;
      deviceSource?: string;
    },
  ): Promise<any> => {
    return apiClient(`/tasks/${taskId}/location/verify`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  requestLocationException: async (taskId: string, reason: string): Promise<any> => {
    return apiClient(`/tasks/${taskId}/location/exception`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  reviewLocationException: async (
    taskId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; note?: string },
  ): Promise<any> => {
    return apiClient(`/tasks/${taskId}/location/exception/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listLocationVerifications: async (taskId: string): Promise<any[]> => {
    return apiClient(`/tasks/${taskId}/location/verifications`);
  },

  submitTaskApprovalRequest: async (
    taskId: string,
    payload?: { notes?: string; workflowId?: string; evidenceDescription?: string },
  ): Promise<any> => {
    return apiClient(`/tasks/${taskId}/approval-requests`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  duplicateTask: async (id: string, payload: {
    title?: string;
    targetTaskListId?: string;
    includeSubtasks?: boolean;
    includeChecklists?: boolean;
    includeAssignees?: boolean;
    /** Names one copy: sending the same request again returns that copy instead of making another */
    idempotencyKey?: string;
  }): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  archiveTask: async (id: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${id}/archive`, { method: 'POST' });
  },

  restoreTask: async (id: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${id}/restore`, { method: 'POST' });
  },

  moveToTrash: async (id: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${id}`, { method: 'DELETE' });
  },

  listArchived: (workspaceId: string): Promise<TaskItem[]> =>
    apiClient<TaskItem[]>(`/workspaces/${workspaceId}/tasks/archived`),

  listTrash: (workspaceId: string): Promise<TaskItem[]> =>
    apiClient<TaskItem[]>(`/workspaces/${workspaceId}/tasks/trash`),

  restoreFromTrash: async (id: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${id}/trash/restore`, { method: 'POST' });
  },

  bulkOperations: async (payload: {
    taskIds: string[];
    statusId?: string;
    priority?: string;
    departmentId?: string | null;
    departmentIds?: string[];
    addAssigneeId?: string;
    removeAssigneeId?: string;
    addLabelIds?: string[];
    removeLabelIds?: string[];
    addWatcherId?: string;
    dueDate?: string | null;
    isArchived?: boolean;
    complete?: boolean;
    reopen?: boolean;
    duplicate?: boolean;
    moveToTrash?: boolean;
  }): Promise<{ success: boolean; count: number; errors?: Array<{ taskId: string; code?: string; message: string }> }> => {
    return apiClient('/tasks/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getTaskActivity: async (id: string): Promise<TaskActivity[]> => {
    return apiClient<TaskActivity[]>(`/tasks/${id}/activity`);
  },

  // Dependencies
  getDependencies: async (id: string): Promise<{ predecessors: TaskDependency[]; successors: TaskDependency[] }> => {
    return apiClient<{ predecessors: TaskDependency[]; successors: TaskDependency[] }>(`/tasks/${id}/dependencies`);
  },

  addDependency: async (predecessorTaskId: string, payload: {
    successorTaskId: string;
    dependencyType?: string;
    lagMinutes?: number;
  }): Promise<TaskDependency> => {
    return apiClient<TaskDependency>(`/tasks/${predecessorTaskId}/dependencies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateDependency: async (dependencyId: string, payload: { dependencyType?: string; lagMinutes?: number }): Promise<TaskDependency> => {
    return apiClient<TaskDependency>(`/dependencies/${dependencyId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  removeDependency: async (dependencyId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/dependencies/${dependencyId}`, { method: 'DELETE' });
  },

  getTaskRelationships: async (taskId: string): Promise<any[]> => {
    return apiClient(`/tasks/${taskId}/relationships`);
  },

  addTaskRelationship: async (taskId: string, payload: { targetTaskId: string; relationshipType: string }): Promise<any> => {
    return apiClient(`/tasks/${taskId}/relationships`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeTaskRelationship: async (relationshipId: string): Promise<{ success: boolean }> => {
    return apiClient(`/relationships/${relationshipId}`, { method: 'DELETE' });
  },

  // Watchers
  getTaskWatchers: async (taskId: string): Promise<TaskWatcher[]> => {
    return apiClient<TaskWatcher[]>(`/tasks/${taskId}/watchers`);
  },

  setTaskWatchers: async (taskId: string, watcherIds: string[]): Promise<TaskWatcher[]> => {
    return apiClient<TaskWatcher[]>(`/tasks/${taskId}/watchers`, {
      method: 'PUT',
      body: JSON.stringify({ userIds: watcherIds }),
    });
  },

  addWatcher: async (taskId: string, userId?: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${taskId}/watchers`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
    });
  },

  removeWatcher: async (taskId: string, targetUserId?: string): Promise<{ success: boolean }> => {
    const url = targetUserId ? `/tasks/${taskId}/watchers/${targetUserId}` : `/tasks/${taskId}/watchers`;
    return apiClient<{ success: boolean }>(url, { method: 'DELETE' });
  },

  // Checklists & Proof/Review Workflows
  getTaskChecklists: async (taskId: string, includeArchived = false): Promise<Checklist[]> => {
    return apiClient<Checklist[]>(`/tasks/${taskId}/checklists${includeArchived ? '?includeArchived=true' : ''}`);
  },

  getChecklistReviewQueue: async (
    workspaceId: string,
    query?: { status?: string; projectId?: string; departmentId?: string; assigneeId?: string; search?: string },
  ): Promise<{ showPage: boolean; policy: any; items: any[] }> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.projectId) params.set('projectId', query.projectId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    if (query?.assigneeId) params.set('assigneeId', query.assigneeId);
    if (query?.search) params.set('search', query.search);
    const qs = params.toString();
    return apiClient(`/workspaces/${workspaceId}/checklists/review-queue${qs ? `?${qs}` : ''}`);
  },

  createChecklist: async (taskId: string, titleOrPayload: string | { title: string; sortOrder?: number; items?: any[] }): Promise<Checklist> => {
    const body = typeof titleOrPayload === 'string' ? { title: titleOrPayload } : titleOrPayload;
    return apiClient<Checklist>(`/tasks/${taskId}/checklists`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateChecklist: async (checklistId: string, titleOrPayload: string | { title?: string; sortOrder?: number }): Promise<Checklist> => {
    const body = typeof titleOrPayload === 'string' ? { title: titleOrPayload } : titleOrPayload;
    return apiClient<Checklist>(`/checklists/${checklistId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  reorderChecklists: async (taskId: string, orderedChecklistIds: string[]): Promise<Checklist[]> => {
    return apiClient<Checklist[]>(`/tasks/${taskId}/checklists/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ orderedChecklistIds }),
    });
  },

  duplicateChecklist: async (checklistId: string): Promise<Checklist> => {
    return apiClient<Checklist>(`/checklists/${checklistId}/duplicate`, { method: 'POST' });
  },

  deleteChecklist: async (checklistId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/checklists/${checklistId}`, { method: 'DELETE' });
  },

  createChecklistItem: async (
    checklistId: string,
    payload:
      | string
      | {
          title: string;
          instructions?: string;
          isRequired?: boolean;
          assignedUserId?: string;
          dueDate?: string;
          sortOrder?: number;
          approvalRequired?: boolean;
          proofRequired?: boolean;
          proofType?: string;
          proofTypes?: string[];
          proofPrompt?: string;
          attachments?: any[];
        },
  ): Promise<ChecklistItem> => {
    const body = typeof payload === 'string' ? { title: payload } : payload;
    return apiClient<ChecklistItem>(`/checklists/${checklistId}/items`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  reorderChecklistItems: async (checklistId: string, orderedItemIds: string[]): Promise<ChecklistItem[]> => {
    return apiClient<ChecklistItem[]>(`/checklists/${checklistId}/items/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ orderedItemIds }),
    });
  },

  duplicateChecklistItem: async (itemId: string): Promise<ChecklistItem> => {
    return apiClient<ChecklistItem>(`/checklist-items/${itemId}/duplicate`, { method: 'POST' });
  },

  archiveChecklistItem: async (itemId: string): Promise<ChecklistItem> => {
    return apiClient<ChecklistItem>(`/checklist-items/${itemId}/archive`, { method: 'POST' });
  },

  restoreChecklistItem: async (itemId: string): Promise<ChecklistItem> => {
    return apiClient<ChecklistItem>(`/checklist-items/${itemId}/restore`, { method: 'POST' });
  },

  updateChecklistItem: async (itemId: string, payload: any): Promise<ChecklistItem> => {
    return apiClient<ChecklistItem>(`/checklist-items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  submitChecklistItemProof: async (itemId: string, payload: any): Promise<any> => {
    return apiClient(`/checklist-items/${itemId}/submit-proof`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  reviewChecklistItem: async (
    itemId: string,
    payload: { decision: 'APPROVE' | 'REQUEST_CHANGES'; comment?: string; rejectionReason?: string },
  ): Promise<any> => {
    return apiClient(`/checklist-items/${itemId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getChecklistItemSubmissions: async (itemId: string): Promise<any[]> => {
    return apiClient(`/checklist-items/${itemId}/submissions`);
  },

  deleteChecklistItem: async (itemId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/checklist-items/${itemId}`, { method: 'DELETE' });
  },

  // Time Tracking
  startTimer: async (taskId: string, description?: string): Promise<TimeEntry> => {
    return apiClient<TimeEntry>('/time-tracking/start', {
      method: 'POST',
      body: JSON.stringify({ taskId, description }),
    });
  },

  stopTimer: async (entryId?: string): Promise<TimeEntry> => {
    return apiClient<TimeEntry>('/time-tracking/stop', {
      method: 'POST',
      body: JSON.stringify(entryId ? { entryId } : {}),
    });
  },

  getActiveTimer: async (): Promise<TimeEntry | null> => {
    return apiClient<TimeEntry | null>('/time-tracking/active');
  },

  getAllActiveTimers: async (): Promise<TimeEntry[]> => {
    return apiClient<TimeEntry[]>('/time-tracking/active/all');
  },

  getTaskTimeEntries: async (taskId: string): Promise<TimeEntry[]> => {
    return apiClient<TimeEntry[]>(`/tasks/${taskId}/time-entries`);
  },

  getWorkspaceTimeEntries: async (
    workspaceId: string,
    query?: { approvalStatus?: string; userId?: string; entryType?: string },
  ): Promise<any[]> => {
    const params = new URLSearchParams();
    if (query?.approvalStatus) params.set('approvalStatus', query.approvalStatus);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.entryType) params.set('entryType', query.entryType);
    const qs = params.toString();
    return apiClient(`/workspaces/${workspaceId}/time-entries${qs ? `?${qs}` : ''}`);
  },

  createManualTimeEntry: async (taskId: string, payload: {
    durationSeconds: number;
    startedAt?: string;
    description?: string;
    isBillable?: boolean;
  }): Promise<TimeEntry> => {
    return apiClient<TimeEntry>(`/tasks/${taskId}/time-entries`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTimeEntry: async (entryId: string, payload: {
    durationSeconds?: number;
    description?: string;
    isBillable?: boolean;
    editReason?: string;
  }): Promise<any> => {
    return apiClient(`/time-entries/${entryId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  decideTimeEntryApproval: async (
    entryId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; rejectionReason?: string },
  ): Promise<any> => {
    return apiClient(`/time-entries/${entryId}/decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteTimeEntry: async (entryId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/time-entries/${entryId}`, { method: 'DELETE' });
  },

  // Comments
  getTaskComments: async (taskId: string): Promise<TaskComment[]> => {
    return apiClient<TaskComment[]>(`/tasks/${taskId}/comments`);
  },

  /** Transcribe a voice comment again (author only; the server runs at most one attempt at a time). */
  retryVoiceTranscript: async (taskId: string, commentId: string): Promise<TaskComment> => {
    return apiClient<TaskComment>(`/tasks/${taskId}/comments/${commentId}/transcript/retry`, {
      method: 'POST',
    });
  },

  /** Correct a voice comment transcript (author only; the machine transcript is kept). */
  editVoiceTranscript: async (
    taskId: string,
    commentId: string,
    transcript: string,
  ): Promise<TaskComment> => {
    return apiClient<TaskComment>(`/tasks/${taskId}/comments/${commentId}/transcript`, {
      method: 'PATCH',
      body: JSON.stringify({ transcript }),
    });
  },

  createTaskComment: async (
    taskId: string,
    content: string,
    parentCommentId?: string,
    visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS',
    visibleClientIds?: string[],
    voice?: { attachmentId: string; durationSeconds?: number; transcribe?: boolean },
  ): Promise<TaskComment> => {
    return apiClient<TaskComment>(`/tasks/${taskId}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        parentCommentId,
        visibility,
        visibleClientIds,
        ...(voice
          ? {
              voiceAttachmentId: voice.attachmentId,
              ...(voice.durationSeconds ? { voiceDurationSeconds: Math.max(1, Math.round(voice.durationSeconds)) } : {}),
              transcribe: Boolean(voice.transcribe),
            }
          : {}),
      }),
    });
  },

  deleteTaskComment: async (commentId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/comments/${commentId}`, { method: 'DELETE' });
  },

  toggleCommentReaction: async (taskId: string, commentId: string, emoji: string): Promise<{ action: 'ADDED' | 'REMOVED'; emoji: string; reaction?: any }> => {
    return apiClient<{ action: 'ADDED' | 'REMOVED'; emoji: string; reaction?: any }>(`/tasks/${taskId}/comments/${commentId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },

  // Attachments
  getTaskAttachments: async (taskId: string): Promise<TaskAttachment[]> => {
    return apiClient<TaskAttachment[]>(`/tasks/${taskId}/attachments`);
  },

  createTaskAttachment: async (taskId: string, payload: {
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey?: string;
    contentBase64?: string;
    checksumSha256?: string;
    visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
    visibleClientIds?: string[];
  }): Promise<TaskAttachment> => {
    return apiClient<TaskAttachment>(`/tasks/${taskId}/attachments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadTaskAttachment: async (
    taskId: string,
    file: File | Blob,
    options?: {
      fileName?: string;
      visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
      onProgress?: (percent: number) => void;
    },
  ): Promise<TaskAttachment> => {
    const formData = new FormData();
    const fname =
      options?.fileName || (file instanceof File ? file.name : `recording-${Date.now()}.webm`);
    formData.append('file', file, fname);
    if (options?.visibility) formData.append('visibility', options.visibility);
    return apiUploadWithProgress<TaskAttachment>(
      `/tasks/${taskId}/attachments/upload`,
      formData,
      options?.onProgress,
    );
  },

  downloadTaskAttachmentBlob: async (
    attachmentId: string,
    inline = true,
  ): Promise<{ blob: Blob; contentType: string }> => {
    return apiDownloadBlob(`/attachments/${attachmentId}/download?inline=${inline ? '1' : '0'}`);
  },

  deleteTaskAttachment: async (attachmentId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/attachments/${attachmentId}`, { method: 'DELETE' });
  },

  // Workspace-level Task Metadata
  getWorkspaceStatuses: async (workspaceId: string, projectId?: string): Promise<TaskStatus[]> => {
    const url = projectId
      ? `/workspaces/${workspaceId}/task-statuses?projectId=${projectId}`
      : `/workspaces/${workspaceId}/task-statuses`;
    return apiClient<TaskStatus[]>(url);
  },

  getTaskRecurrence: async (taskId: string): Promise<any | null> => {
    return apiClient(`/tasks/${taskId}/recurrence`);
  },

  updateTaskRecurrence: async (taskId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/tasks/${taskId}/recurrence`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getTaskReminders: async (taskId: string): Promise<{ reminders: any[]; deliveryLogs: any[] }> => {
    return apiClient(`/tasks/${taskId}/reminders`);
  },

  updateTaskReminders: async (
    taskId: string,
    payload: { reminders?: any[]; remindersDisabled?: boolean },
  ): Promise<TaskItem> => {
    return apiClient(`/tasks/${taskId}/reminders`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getTaskReminderLogs: async (taskId: string): Promise<any[]> => {
    return apiClient(`/tasks/${taskId}/reminders/logs`);
  },

  deleteTaskRecurrence: async (taskId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${taskId}/recurrence`, { method: 'DELETE' });
  },

  generateNextRecurrenceOccurrence: async (taskId: string): Promise<TaskItem> => {
    return apiClient<TaskItem>(`/tasks/${taskId}/recurrence/next`, { method: 'POST' });
  },

  getWorkspaceLabels: async (workspaceId: string): Promise<Array<{ id: string; name: string; color: string; description?: string }>> => {
    return apiClient<Array<{ id: string; name: string; color: string; description?: string }>>(`/workspaces/${workspaceId}/labels`);
  },

  createWorkspaceLabel: async (workspaceId: string, payload: { name: string; color: string; description?: string }): Promise<any> => {
    return apiClient<any>(`/workspaces/${workspaceId}/labels`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  setTaskLabels: async (taskId: string, labelIds: string[]): Promise<any[]> => {
    return apiClient<any[]>(`/tasks/${taskId}/labels`, {
      method: 'PUT',
      body: JSON.stringify({ labelIds }),
    });
  },

  attachTaskLabels: async (taskId: string, labelIds: string[]): Promise<any[]> => {
    return apiClient<any[]>(`/tasks/${taskId}/labels`, {
      method: 'POST',
      body: JSON.stringify({ labelIds }),
    });
  },

  detachTaskLabel: async (taskId: string, labelId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/tasks/${taskId}/labels/${labelId}`, {
      method: 'DELETE',
    });
  },

  // Project Task Lists & Inbox
  getProjectTaskLists: async (projectId: string): Promise<Array<{ id: string; name: string; icon?: string; color?: string; sortOrder: number }>> => {
    return apiClient<Array<{ id: string; name: string; icon?: string; color?: string; sortOrder: number }>>(`/projects/${projectId}/task-lists`);
  },

  createProjectTaskList: async (projectId: string, payload: { name: string; icon?: string; color?: string }): Promise<any> => {
    return apiClient<any>(`/projects/${projectId}/task-lists`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getOrCreateInbox: async (workspaceId: string): Promise<{ id: string; name: string; isInbox: boolean }> => {
    return apiClient<{ id: string; name: string; isInbox: boolean }>(`/workspaces/${workspaceId}/inbox`);
  },

  // Saved Views & Predefined Filters
  getSavedViews: async (workspaceId: string, projectId?: string): Promise<any[]> => {
    const url = projectId
      ? `/workspaces/${workspaceId}/views?projectId=${projectId}`
      : `/workspaces/${workspaceId}/views`;
    return apiClient<any[]>(url);
  },

  getPredefinedFilterTasks: async (workspaceId: string, presetKey: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/views/preset/${presetKey}`);
  },

  createSavedView: async (workspaceId: string, payload: any): Promise<any> => {
    return apiClient<any>(`/workspaces/${workspaceId}/views`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSavedView: async (viewId: string, payload: any): Promise<any> => {
    return apiClient<any>(`/views/${viewId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  duplicateSavedView: async (viewId: string): Promise<any> => {
    return apiClient<any>(`/views/${viewId}/duplicate`, { method: 'POST' });
  },

  reorderSavedViews: async (workspaceId: string, orderedViewIds: string[]): Promise<any[]> => {
    return apiClient<any[]>(`/workspaces/${workspaceId}/views/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ orderedViewIds }),
    });
  },

  getSavedView: async (viewId: string): Promise<any> => {
    return apiClient<any>(`/views/${viewId}`);
  },

  executeSavedView: async (viewId: string, pagination?: { limit?: number; offset?: number }): Promise<TaskQueryResponse & { view: any }> => {
    const qs = new URLSearchParams();
    if (pagination?.limit) qs.set('limit', String(pagination.limit));
    if (pagination?.offset) qs.set('offset', String(pagination.offset));
    const s = qs.toString();
    return apiClient(`/views/${viewId}/tasks${s ? `?${s}` : ''}`);
  },

  getTaskTablePreference: async (workspaceId: string, contextKey = 'TASKS_HUB'): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-table-preferences?contextKey=${encodeURIComponent(contextKey)}`);
  },

  upsertTaskTablePreference: async (
    workspaceId: string,
    payload: {
      contextKey?: string;
      viewMode?: 'TABLE' | 'LIST' | 'BOARD' | 'CALENDAR';
      visibleColumns?: string[];
      columnOrder?: string[];
      columnWidths?: Record<string, number>;
      sortBy?: string | null;
      sortDirection?: 'asc' | 'desc' | null;
      groupBy?: string | null;
      defaultSavedViewId?: string | null;
    },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-table-preferences`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteSavedView: async (viewId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/views/${viewId}`, { method: 'DELETE' });
  },

  // Persistent Add Task Drafts
  getTaskDraft: async (workspaceId: string, contextKey = 'global'): Promise<any | null> => {
    return apiClient(`/workspaces/${workspaceId}/task-drafts?contextKey=${encodeURIComponent(contextKey)}`);
  },

  saveTaskDraft: async (
    workspaceId: string,
    payload: { contextKey?: string; title?: string; draftData: Record<string, any> | string },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-drafts`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteTaskDraft: async (workspaceId: string, contextKey = 'global'): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(
      `/workspaces/${workspaceId}/task-drafts?contextKey=${encodeURIComponent(contextKey)}`,
      { method: 'DELETE' },
    );
  },

  // Reusable Task Templates
  listTaskTemplates: async (
    workspaceId: string,
    params?: { scopeType?: string; projectId?: string; departmentId?: string },
  ): Promise<any[]> => {
    const qs = new URLSearchParams();
    if (params?.scopeType) qs.set('scopeType', params.scopeType);
    if (params?.projectId) qs.set('projectId', params.projectId);
    if (params?.departmentId) qs.set('departmentId', params.departmentId);
    const s = qs.toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/task-templates${s ? `?${s}` : ''}`);
  },

  createTaskTemplate: async (
    workspaceId: string,
    payload: {
      name: string;
      description?: string;
      scopeType?: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT' | 'PERSONAL';
      departmentId?: string | null;
      projectId?: string | null;
      category?: string;
      icon?: string;
      color?: string;
      templateData: Record<string, any> | string;
    },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTaskTemplate: async (
    templateId: string,
    payload: {
      name?: string;
      description?: string;
      scopeType?: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT' | 'PERSONAL';
      category?: string;
      isActive?: boolean;
      templateData?: Record<string, any> | string;
    },
  ): Promise<any> => {
    return apiClient(`/task-templates/${templateId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteTaskTemplate: async (templateId: string): Promise<{ success: boolean }> => {
    return apiClient<{ success: boolean }>(`/task-templates/${templateId}`, { method: 'DELETE' });
  },

  resolveTaskTemplate: async (
    workspaceId: string,
    templateId: string,
    projectId?: string | null,
  ): Promise<{ template: any; resolvedFields: Record<string, any>; warnings: string[] }> => {
    return apiClient(`/workspaces/${workspaceId}/task-templates/${templateId}/resolve`, {
      method: 'POST',
      body: JSON.stringify(projectId !== undefined ? { projectId } : {}),
    });
  },
};
