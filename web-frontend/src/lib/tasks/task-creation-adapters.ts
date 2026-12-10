import type { CreateUnifiedTaskPayload } from '@/lib/api/tasks.api';

export interface IdeaDraftContext {
  id: string;
  title: string;
  description?: string;
  tags?: string[];
  suggestedProjectId?: string;
  suggestedAssigneeIds?: string[];
  priority?: string;
  departmentId?: string;
  assignToDepartmentMembers?: boolean;
  attachments?: Array<{ originalFileName: string; mimeType: string; sizeBytes: number; storageKey?: string }>;
}

export interface AddTaskModalTriggerContext {
  workspaceId?: string;
  defaultProjectId?: string | null;
  defaultTaskListId?: string | null;
  defaultTaskGroupId?: string | null;
  defaultMilestoneId?: string | null;
  defaultDepartmentId?: string | null;
  defaultEmployeeId?: string | null;
  defaultClientId?: string | null;
  defaultTemplateId?: string | null;
  defaultDueDate?: string | null;
  defaultStartDate?: string | null;
  sourceModule?: string;
  sourceRecordId?: string;
  ideaDraft?: IdeaDraftContext;
}

export function createTaskFromProjectContext(
  projectId: string,
  options?: { taskGroupId?: string | null; milestoneId?: string | null; taskListId?: string | null; dueDate?: string | null },
): AddTaskModalTriggerContext {
  return {
    defaultProjectId: projectId,
    defaultTaskGroupId: options?.taskGroupId ?? null,
    defaultMilestoneId: options?.milestoneId ?? null,
    defaultTaskListId: options?.taskListId ?? null,
    defaultDueDate: options?.dueDate ?? null,
    sourceModule: 'PROJECT',
    sourceRecordId: projectId,
  };
}

export function createTaskFromDepartmentContext(departmentId: string): AddTaskModalTriggerContext {
  return {
    defaultDepartmentId: departmentId,
    sourceModule: 'DEPARTMENT',
    sourceRecordId: departmentId,
  };
}

export function createTaskFromEmployeeContext(employeeUserId: string): AddTaskModalTriggerContext {
  return {
    defaultEmployeeId: employeeUserId,
    sourceModule: 'EMPLOYEE',
    sourceRecordId: employeeUserId,
  };
}

export function createTaskFromClientContext(clientId: string): AddTaskModalTriggerContext {
  return {
    defaultClientId: clientId,
    sourceModule: 'CLIENT',
    sourceRecordId: clientId,
  };
}

export function createTaskFromTemplateContext(
  templateId: string,
  projectId?: string | null,
): AddTaskModalTriggerContext {
  return {
    defaultTemplateId: templateId,
    defaultProjectId: projectId ?? null,
    sourceModule: 'TEMPLATE',
    sourceRecordId: templateId,
  };
}

export function createTaskFromCalendarDate(dateIso: string): AddTaskModalTriggerContext {
  return {
    defaultDueDate: dateIso,
    defaultStartDate: dateIso,
    sourceModule: 'CALENDAR',
  };
}

/**
 * Integration contract for converting a promoted Idea into a structured Add Task draft
 * once the Ideas module is introduced.
 */
export function createTaskFromIdeaContext(idea: IdeaDraftContext): AddTaskModalTriggerContext {
  return {
    defaultProjectId: idea.suggestedProjectId ?? null,
    sourceModule: 'IDEA',
    sourceRecordId: idea.id,
    ideaDraft: idea,
  };
}

export interface TaskFormValidationInput {
  title: string;
  startDate?: string;
  startTime?: string;
  dueDate?: string;
  dueTime?: string;
  isAllDay?: boolean;
  estimatedMinutes?: string | number | null;
  visibility?: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds?: string[];
  workloadBlocked?: boolean;
  workloadRequiresConfirm?: boolean;
  confirmOverload?: boolean;
  requiresCompletionProof?: boolean;
  completionProofType?: string;
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofTypes?: string[];
  completionProofMinAttachments?: number;
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: {
    latitude?: number | null;
    longitude?: number | null;
    radiusMeters?: number;
  } | null;
}

export function validateTaskCreationForm(input: TaskFormValidationInput): string | null {
  if (!input.title || !input.title.trim()) {
    return 'Task title is required.';
  }
  if (input.startDate && input.dueDate) {
    const startDayMs = new Date(input.startDate).getTime();
    const dueDayMs = new Date(input.dueDate).getTime();
    if (!Number.isNaN(startDayMs) && !Number.isNaN(dueDayMs) && startDayMs > dueDayMs) {
      return 'Due date cannot be earlier than start date.';
    }
    if (!input.isAllDay && input.startTime && input.dueTime) {
      const startMs = new Date(`${input.startDate}T${input.startTime}`).getTime();
      const dueMs = new Date(`${input.dueDate}T${input.dueTime}`).getTime();
      if (!Number.isNaN(startMs) && !Number.isNaN(dueMs) && startMs > dueMs) {
        return 'Due time cannot be earlier than start time.';
      }
    }
  }
  if (input.estimatedMinutes !== undefined && input.estimatedMinutes !== '' && input.estimatedMinutes !== null) {
    const num = Number(input.estimatedMinutes);
    if (Number.isNaN(num) || num < 0) {
      return 'Estimated time cannot be negative.';
    }
  }
  if (input.visibility === 'SELECTED_CLIENTS' && (!input.visibleClientIds || input.visibleClientIds.length === 0)) {
    return 'Select at least one client when visibility is set to Selected Clients.';
  }
  if (
    input.requiresCompletionProof &&
    input.completionProofType === 'NO_PROOF' &&
    (!input.completionProofTypes || input.completionProofTypes.length === 0)
  ) {
    return 'Select at least one proof format (Comment, Photo, Video, File, Voice Note, or Link) when completion proof is required.';
  }
  if (input.workloadBlocked) {
    return 'Workspace workload policy blocks assigning an overloaded employee.';
  }
  if (input.workloadRequiresConfirm && !input.confirmOverload) {
    return 'Confirm the workload overload warning or reassign to a balanced teammate.';
  }
  return null;
}

export function computeExpectedCreatedTaskCount(
  assignmentMode: 'COLLABORATIVE' | 'INDIVIDUAL',
  assigneeCount: number,
): number {
  if (assignmentMode === 'INDIVIDUAL' && assigneeCount > 1) {
    return assigneeCount;
  }
  return 1;
}

export function buildUnifiedTaskPayload(params: {
  title: string;
  description?: string;
  priority: string;
  taskType: string;
  category?: string;
  statusId?: string;
  projectId?: string;
  taskListId?: string;
  taskGroupId?: string;
  milestoneId?: string;
  departmentIds: string[];
  assignToDepartmentMembers?: boolean;
  assigneeIds: string[];
  assignmentMode: 'COLLABORATIVE' | 'INDIVIDUAL';
  primaryAssigneeId?: string;
  watcherIds: string[];
  ownerId?: string;
  startDate?: string;
  startTime?: string;
  dueDate?: string;
  dueTime?: string;
  isAllDay?: boolean;
  dueTimezone?: string;
  estimatedMinutes?: string;
  untilDone: boolean;
  instructions?: string;
  links?: Array<{ label: string; url: string }>;
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: Record<string, any> | null;
  remindersDisabled: boolean;
  reminderIntervals: number[];
  specificReminderTimes?: string[];
  reminderChannels: string[];
  useSmartReminderDefaults?: boolean;
  checklists: Array<{
    id?: string;
    title: string;
    items: Array<{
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
  subtasks: Array<{ id?: string; title: string; priority?: string; assigneeId?: string; dueDate?: string; statusId?: string }>;
  dependencies: Array<{ taskId: string; direction: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO'; lagHours?: number }>;
  recurrenceEnabled: boolean;
  recurrenceType?: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
  recurrenceFrequency?: number;
  recurrenceDaysOfWeek?: string[];
  recurrenceDayOfMonth?: number;
  recurrenceMonthDayPolicy?: 'CLAMP' | 'LAST_DAY' | 'SKIP';
  recurrenceCustomUnit?: 'DAY' | 'WEEK' | 'MONTH';
  recurrenceStartsAt?: string;
  recurrenceSkipMissed?: boolean;
  recurrenceBehavior?: 'SCHEDULE_BASED' | 'COMPLETION_BASED';
  recurrenceEndMode?: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  recurrenceEndsAt?: string;
  recurrenceMaxOccurrences?: number;
  customFieldValues: Record<string, string>;
  /** Answers ready to send; used instead of customFieldValues when given */
  customFieldAnswers?: Array<{ customFieldId: string; value: string }>;
  labelIds: string[];
  inlineTags: Array<{ name: string; color?: string }>;
  attachments: Array<{ originalFileName: string; mimeType: string; sizeBytes: number; storageKey?: string }>;
  visibility: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds: string[];
  requiresClientApproval: boolean;
  requestedByClientId?: string;
  requiresApproval: boolean;
  approvalWorkflowId?: string;
  submitForApprovalOnCreate?: boolean;
  requiresCompletionProof: boolean;
  completionProofType?: string;
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofTypes?: string[];
  completionProofMinAttachments?: number;
  completionProofPrompt?: string;
  completionEvidenceRules?: Record<string, unknown> | null;
  confirmOverload: boolean;
  idempotencyKey?: string;
  draftId?: string;
  contextKey?: string;
  sourceModule?: string;
  sourceRecordId?: string;
  templateId?: string;
}): CreateUnifiedTaskPayload {
  const startDateIso = params.startDate
    ? params.startTime && !params.isAllDay
      ? `${params.startDate}T${params.startTime}:00`
      : params.startDate
    : undefined;
  const dueDateIso = params.dueDate
    ? params.dueTime && !params.isAllDay
      ? `${params.dueDate}T${params.dueTime}:00`
      : params.dueDate
    : undefined;

  const cfInputs = params.customFieldAnswers ?? Object.entries(params.customFieldValues || {})
    .filter(([, value]) => value !== '')
    .map(([customFieldId, value]) => ({ customFieldId, value }));

  const validChecklists = (params.checklists || [])
    .filter((cl) => cl.title.trim())
    .map((cl) => ({
      ...(cl.id ? { id: cl.id } : {}),
      title: cl.title.trim(),
      items: (cl.items || [])
        .filter((it) => it.title.trim())
        .map((it, idx) => ({
          ...(it.id ? { id: it.id } : {}),
          title: it.title.trim(),
          ...(it.instructions ? { instructions: it.instructions } : {}),
          isRequired: it.isRequired !== undefined ? it.isRequired : true,
          ...(it.assignedUserId ? { assignedUserId: it.assignedUserId } : {}),
          ...(it.dueDate ? { dueDate: it.dueDate } : {}),
          sortOrder: it.sortOrder ?? (idx + 1) * 10,
          approvalRequired: it.approvalRequired ?? undefined,
          proofRequired: it.proofRequired ?? undefined,
          proofType: it.proofType || it.proofTypes?.[0] || undefined,
          ...(it.proofTypes?.length ? { proofTypes: it.proofTypes } : {}),
          ...(it.proofPrompt ? { proofPrompt: it.proofPrompt } : {}),
          ...(it.attachments?.length ? { attachments: it.attachments } : {}),
        })),
    }));

  const validSubtasks = (params.subtasks || [])
    .filter((s) => s.title.trim())
    .map((s) => ({
      ...(s.id ? { id: s.id } : {}),
      title: s.title.trim(),
      priority: s.priority || 'MEDIUM',
      assigneeId: s.assigneeId || undefined,
      dueDate: s.dueDate || undefined,
      ...(s.statusId ? { statusId: s.statusId } : {}),
    }));

  const deptList = (params.departmentIds || []).filter(Boolean);
  const validLinks = (params.links || []).filter((l) => l.label?.trim() && l.url?.trim());
  const assignees = params.assigneeIds || [];
  const watchers = params.watcherIds || [];
  const remIntervals = params.reminderIntervals || [];
  const remChannels = params.reminderChannels || [];
  const deps = params.dependencies || [];
  const lbls = params.labelIds || [];
  const iTags = params.inlineTags || [];
  const atts = params.attachments || [];

  return {
    title: params.title.trim(),
    description: params.description?.trim() || undefined,
    descriptionFormat: 'MARKDOWN',
    instructions: params.instructions?.trim() || undefined,
    links: validLinks.length > 0 ? validLinks : undefined,
    requiresLocationVerification: Boolean(params.requiresLocationVerification),
    // Informational locations have requiresLocationVerification=false but still carry a config.
    locationVerificationConfig: params.locationVerificationConfig ?? undefined,
    priority: params.priority || 'MEDIUM',
    taskType: params.taskType || 'TASK',
    category: params.category?.trim() || null,
    statusId: params.statusId || undefined,
    projectId: params.projectId || undefined,
    taskListId: params.taskListId || undefined,
    taskGroupId: params.projectId ? params.taskGroupId || null : null,
    milestoneId: params.projectId ? params.milestoneId || null : null,
    departmentId: deptList[0] || undefined,
    departmentIds: deptList.length > 0 ? deptList : undefined,
    assignToDepartmentMembers: Boolean(params.assignToDepartmentMembers && deptList.length > 0),
    assigneeIds: assignees.length > 0 ? assignees : undefined,
    assignmentMode: params.assignmentMode,
    primaryAssigneeId: params.primaryAssigneeId || undefined,
    watcherIds: watchers.length > 0 ? watchers : undefined,
    ownerId: params.ownerId || undefined,
    startDate: startDateIso,
    dueDate: dueDateIso,
    isAllDay: Boolean(params.isAllDay),
    hasExplicitTime: Boolean(params.dueTime && !params.isAllDay),
    applyDefaultDueTime: !params.dueTime && !params.isAllDay,
    dueTimezone: params.dueTimezone || undefined,
    estimatedMinutes:
      params.estimatedMinutes && Number(params.estimatedMinutes) > 0
        ? Math.round(Number(params.estimatedMinutes))
        : undefined,
    untilDone: params.untilDone,
    remindersDisabled: params.remindersDisabled,
    useSmartReminderDefaults: params.useSmartReminderDefaults,
    reminders:
      !params.remindersDisabled &&
      (remIntervals.length > 0 || (params.specificReminderTimes?.length || 0) > 0)
        ? [
            ...remIntervals.map((offsetMinutes) => ({
              reminderType: (offsetMinutes === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE') as any,
              offsetMinutes,
              channels: remChannels.length > 0 ? remChannels : ['IN_APP', 'WHATSAPP'],
            })),
            ...(params.specificReminderTimes || [])
              .filter(Boolean)
              .map((scheduledAt) => ({
                reminderType: 'SPECIFIC_TIME' as const,
                scheduledAt: new Date(scheduledAt).toISOString(),
                channels: remChannels.length > 0 ? remChannels : ['IN_APP', 'WHATSAPP'],
              })),
          ]
        : undefined,
    checklists: validChecklists.length > 0 ? validChecklists : undefined,
    subtasks: validSubtasks.length > 0 ? validSubtasks : undefined,
    dependencies: deps.length > 0 ? deps : undefined,
    recurrenceRule:
      params.recurrenceEnabled && params.recurrenceType
        ? {
            recurrenceType: params.recurrenceType,
            frequency: params.recurrenceFrequency || 1,
            ...(params.recurrenceType === 'WEEKLY' && params.recurrenceDaysOfWeek?.length
              ? { daysOfWeek: params.recurrenceDaysOfWeek.join(',') }
              : {}),
            ...(params.recurrenceType === 'MONTHLY' && params.recurrenceDayOfMonth
              ? {
                  dayOfMonth: params.recurrenceDayOfMonth,
                  monthDayPolicy: params.recurrenceMonthDayPolicy || 'CLAMP',
                }
              : {}),
            ...(params.recurrenceType === 'CUSTOM'
              ? {
                  ruleConfiguration: JSON.stringify({
                    unit: params.recurrenceCustomUnit || 'DAY',
                    interval: params.recurrenceFrequency || 1,
                  }),
                }
              : {}),
            startsAt: params.recurrenceStartsAt
              ? new Date(params.recurrenceStartsAt).toISOString()
              : dueDateIso || undefined,
            skipMissedOccurrences: params.recurrenceSkipMissed ?? true,
            behavior: params.recurrenceBehavior || 'SCHEDULE_BASED',
            endMode: params.recurrenceEndMode || 'NEVER',
            endsAt: params.recurrenceEndsAt || null,
            maxOccurrences: params.recurrenceMaxOccurrences || null,
          }
        : undefined,
    customFieldValues: cfInputs.length > 0 ? cfInputs : undefined,
    labelIds: lbls.length > 0 ? lbls : undefined,
    inlineTags: iTags.length > 0 ? iTags : undefined,
    attachments:
      atts.length > 0
        ? atts.map((att) => ({
            ...att,
            visibility: params.projectId ? params.visibility : 'INTERNAL_ONLY',
          }))
        : undefined,
    visibility: params.projectId ? params.visibility : 'INTERNAL_ONLY',
    visibleClientIds:
      params.projectId && params.visibility === 'SELECTED_CLIENTS' ? params.visibleClientIds : undefined,
    requiresClientApproval: params.projectId ? params.requiresClientApproval : false,
    requestedByClientId: params.requestedByClientId || undefined,
    isClientRequest: Boolean(params.requestedByClientId),
    requiresApproval: params.requiresApproval,
    approvalWorkflowId: params.requiresApproval ? params.approvalWorkflowId || null : null,
    submitForApprovalOnCreate: params.requiresApproval && params.submitForApprovalOnCreate,
    requiresCompletionProof: params.requiresCompletionProof,
    completionProofType: params.requiresCompletionProof
      ? params.completionProofType || params.completionProofTypes?.[0] || 'COMMENT'
      : undefined,
    completionProofMode: params.requiresCompletionProof ? params.completionProofMode || 'ANY_ONE' : undefined,
    completionProofTypes:
      params.requiresCompletionProof && params.completionProofTypes?.length
        ? params.completionProofTypes
        : params.requiresCompletionProof && params.completionProofType && params.completionProofType !== 'NO_PROOF'
          ? [params.completionProofType]
          : undefined,
    completionProofMinAttachments: params.requiresCompletionProof
      ? params.completionProofMinAttachments ?? 1
      : undefined,
    completionProofPrompt: params.requiresCompletionProof ? params.completionProofPrompt?.trim() || undefined : undefined,
    completionEvidenceRules:
      params.requiresCompletionProof && params.completionEvidenceRules ? params.completionEvidenceRules : undefined,
    overrideOverloadWarning: params.confirmOverload,
    idempotencyKey: params.idempotencyKey,
    draftId: params.draftId,
    contextKey: params.contextKey,
    sourceModule: params.sourceModule,
    sourceRecordId: params.sourceRecordId,
    templateId: params.templateId,
  };
}

export function buildTaskUpdatePayload(params: {
  title: string;
  description?: string;
  priority: string;
  taskType: string;
  category?: string;
  statusId?: string;
  projectId?: string;
  taskListId?: string;
  taskGroupId?: string;
  milestoneId?: string;
  departmentIds: string[];
  assigneeIds: string[];
  assignmentMode: 'COLLABORATIVE' | 'INDIVIDUAL';
  primaryAssigneeId?: string;
  watcherIds: string[];
  ownerId?: string;
  startDate?: string;
  startTime?: string;
  dueDate?: string;
  dueTime?: string;
  isAllDay?: boolean;
  dueTimezone?: string;
  estimatedMinutes?: string;
  untilDone: boolean;
  instructions?: string;
  links?: Array<{ label: string; url: string }>;
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: Record<string, any> | null;
  remindersDisabled: boolean;
  reminderIntervals: number[];
  specificReminderTimes?: string[];
  reminderChannels: string[];
  checklists: Array<{
    id?: string;
    title: string;
    items: Array<{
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
  subtasks: Array<{ id?: string; title: string; priority?: string; assigneeId?: string; dueDate?: string; statusId?: string }>;
  dependencies: Array<{ taskId: string; direction: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO'; lagHours?: number }>;
  recurrenceEnabled: boolean;
  recurrenceType?: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
  recurrenceFrequency?: number;
  recurrenceDaysOfWeek?: string[];
  recurrenceDayOfMonth?: number;
  recurrenceMonthDayPolicy?: 'CLAMP' | 'LAST_DAY' | 'SKIP';
  recurrenceCustomUnit?: 'DAY' | 'WEEK' | 'MONTH';
  recurrenceStartsAt?: string;
  recurrenceSkipMissed?: boolean;
  recurrenceBehavior?: 'SCHEDULE_BASED' | 'COMPLETION_BASED';
  recurrenceEndMode?: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  recurrenceEndsAt?: string;
  recurrenceMaxOccurrences?: number;
  editScope?: 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES';
  customFieldValues: Record<string, string>;
  /** Answers ready to send; used instead of customFieldValues when given */
  customFieldAnswers?: Array<{ customFieldId: string; value: string }>;
  labelIds: string[];
  inlineTags: Array<{ name: string; color?: string }>;
  attachments: Array<{ originalFileName: string; mimeType: string; sizeBytes: number; storageKey?: string }>;
  visibility: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  visibleClientIds: string[];
  requiresClientApproval: boolean;
  requiresApproval: boolean;
  approvalWorkflowId?: string;
  requiresCompletionProof: boolean;
  completionProofType?: string;
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofTypes?: string[];
  completionProofMinAttachments?: number;
  completionProofPrompt?: string;
  completionEvidenceRules?: Record<string, unknown> | null;
  expectedVersion?: number;
}): Record<string, any> {
  const startDateIso = params.startDate
    ? params.startTime && !params.isAllDay
      ? `${params.startDate}T${params.startTime}:00`
      : params.startDate
    : null;
  const dueDateIso = params.dueDate
    ? params.dueTime && !params.isAllDay
      ? `${params.dueDate}T${params.dueTime}:00`
      : params.dueDate
    : null;
  const deptList = (params.departmentIds || []).filter(Boolean);
  const validLinks = (params.links || []).filter((l) => l.label?.trim() && l.url?.trim());
  const assignees = params.assigneeIds || [];
  const watchers = params.watcherIds || [];
  const remIntervals = params.reminderIntervals || [];
  const remChannels = params.reminderChannels || [];
  const deps = params.dependencies || [];
  const lbls = params.labelIds || [];
  const iTags = params.inlineTags || [];
  const atts = params.attachments || [];

  const validChecklists = (params.checklists || [])
    .filter((cl) => cl.title.trim())
    .map((cl) => ({
      ...(cl.id ? { id: cl.id } : {}),
      title: cl.title.trim(),
      items: (cl.items || [])
        .filter((it) => it.title.trim())
        .map((it, idx) => ({
          ...(it.id ? { id: it.id } : {}),
          title: it.title.trim(),
          instructions: it.instructions ?? null,
          isRequired: it.isRequired !== undefined ? it.isRequired : true,
          assignedUserId: it.assignedUserId || null,
          dueDate: it.dueDate || null,
          sortOrder: it.sortOrder ?? (idx + 1) * 10,
          approvalRequired: it.approvalRequired ?? false,
          proofRequired: it.proofRequired ?? false,
          proofType: it.proofType || it.proofTypes?.[0] || null,
          proofTypes: it.proofTypes || [],
          proofPrompt: it.proofPrompt ?? null,
          ...(it.attachments?.length ? { attachments: it.attachments } : {}),
        })),
    }));

  const validSubtasks = (params.subtasks || [])
    .filter((s) => s.title.trim())
    .map((s) => ({
      ...(s.id ? { id: s.id } : {}),
      title: s.title.trim(),
      priority: s.priority || 'MEDIUM',
      assigneeId: s.assigneeId || null,
      dueDate: s.dueDate || null,
      ...(s.statusId ? { statusId: s.statusId } : {}),
    }));

  const cfInputs = params.customFieldAnswers ?? Object.entries(params.customFieldValues || {}).map(([customFieldId, value]) => ({
    customFieldId,
    value: value ?? '',
  }));

  return {
    title: params.title.trim(),
    description: params.description ?? '',
    descriptionFormat: 'MARKDOWN',
    instructions: params.instructions?.trim() || null,
    links: validLinks,
    requiresLocationVerification: Boolean(params.requiresLocationVerification),
    locationVerificationConfig: params.locationVerificationConfig ?? null,
    priority: params.priority || 'MEDIUM',
    taskType: params.taskType || 'TASK',
    category: params.category?.trim() || null,
    ...(params.statusId ? { statusId: params.statusId } : {}),
    projectId: params.projectId || null,
    ...(params.taskListId ? { taskListId: params.taskListId } : {}),
    taskGroupId: params.projectId ? params.taskGroupId || null : null,
    milestoneId: params.projectId ? params.milestoneId || null : null,
    departmentId: deptList[0] || null,
    departmentIds: deptList,
    assigneeIds: assignees,
    assignmentMode: params.assignmentMode,
    primaryAssigneeId: params.primaryAssigneeId || assignees[0] || null,
    watcherIds: watchers,
    ...(params.ownerId ? { ownerId: params.ownerId } : {}),
    startDate: startDateIso,
    dueDate: dueDateIso,
    isAllDay: Boolean(params.isAllDay),
    hasExplicitTime: Boolean(params.dueTime && !params.isAllDay),
    applyDefaultDueTime: !params.dueTime && !params.isAllDay,
    dueTimezone: params.dueDate ? params.dueTimezone || undefined : null,
    estimatedMinutes:
      params.estimatedMinutes && Number(params.estimatedMinutes) > 0
        ? Math.round(Number(params.estimatedMinutes))
        : null,
    untilDone: params.untilDone,
    remindersDisabled: params.remindersDisabled,
    reminders: params.remindersDisabled
      ? []
      : [
          ...remIntervals.map((offsetMinutes) => ({
            reminderType: offsetMinutes === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE',
            offsetMinutes,
            channels: remChannels.length > 0 ? remChannels : ['IN_APP', 'WHATSAPP'],
          })),
          ...(params.specificReminderTimes || [])
            .filter(Boolean)
            .map((scheduledAt) => ({
              reminderType: 'SPECIFIC_TIME',
              scheduledAt: new Date(scheduledAt).toISOString(),
              channels: remChannels.length > 0 ? remChannels : ['IN_APP', 'WHATSAPP'],
            })),
        ],
    checklists: validChecklists,
    subtasks: validSubtasks,
    dependencies: deps.map((d) => ({
      taskId: d.taskId,
      direction: d.direction,
      ...(d.lagHours ? { lagHours: d.lagHours } : {}),
    })),
    recurrenceRule:
      params.recurrenceEnabled && params.recurrenceType
        ? {
            recurrenceType: params.recurrenceType,
            frequency: params.recurrenceFrequency || 1,
            ...(params.recurrenceType === 'WEEKLY' && params.recurrenceDaysOfWeek?.length
              ? { daysOfWeek: params.recurrenceDaysOfWeek.join(',') }
              : {}),
            ...(params.recurrenceType === 'MONTHLY' && params.recurrenceDayOfMonth
              ? {
                  dayOfMonth: params.recurrenceDayOfMonth,
                  monthDayPolicy: params.recurrenceMonthDayPolicy || 'CLAMP',
                }
              : {}),
            ...(params.recurrenceType === 'CUSTOM'
              ? {
                  ruleConfiguration: JSON.stringify({
                    unit: params.recurrenceCustomUnit || 'DAY',
                    interval: params.recurrenceFrequency || 1,
                  }),
                }
              : {}),
            startsAt: params.recurrenceStartsAt
              ? new Date(params.recurrenceStartsAt).toISOString()
              : dueDateIso || undefined,
            skipMissedOccurrences: params.recurrenceSkipMissed ?? true,
            behavior: params.recurrenceBehavior || 'SCHEDULE_BASED',
            endMode: params.recurrenceEndMode || 'NEVER',
            endsAt: params.recurrenceEndsAt || null,
            maxOccurrences: params.recurrenceMaxOccurrences || null,
          }
        : null,
    ...(params.editScope ? { editScope: params.editScope } : {}),
    customFieldValues: cfInputs,
    labelIds: lbls,
    ...(iTags.length > 0 ? { inlineTags: iTags } : {}),
    ...(atts.length > 0
      ? {
          attachments: atts.map((att) => ({
            ...att,
            visibility: params.projectId ? params.visibility : 'INTERNAL_ONLY',
          })),
        }
      : {}),
    visibility: params.projectId ? params.visibility : 'INTERNAL_ONLY',
    visibleClientIds:
      params.projectId && params.visibility === 'SELECTED_CLIENTS' ? params.visibleClientIds : [],
    requiresClientApproval: params.projectId ? params.requiresClientApproval : false,
    requiresApproval: params.requiresApproval,
    approvalWorkflowId: params.requiresApproval ? params.approvalWorkflowId || null : null,
    requiresCompletionProof: params.requiresCompletionProof,
    completionProofType: params.requiresCompletionProof
      ? params.completionProofType || params.completionProofTypes?.[0] || 'COMMENT'
      : null,
    completionProofMode: params.requiresCompletionProof ? params.completionProofMode || 'ANY_ONE' : 'ANY_ONE',
    completionProofTypes:
      params.requiresCompletionProof && params.completionProofTypes?.length
        ? params.completionProofTypes
        : params.requiresCompletionProof && params.completionProofType && params.completionProofType !== 'NO_PROOF'
          ? [params.completionProofType]
          : [],
    completionProofMinAttachments: params.requiresCompletionProof
      ? params.completionProofMinAttachments ?? 1
      : 0,
    completionProofPrompt: params.requiresCompletionProof ? params.completionProofPrompt?.trim() || null : null,
    ...(params.completionEvidenceRules !== undefined
      ? { completionEvidenceRules: params.requiresCompletionProof ? params.completionEvidenceRules : null }
      : {}),
    ...(params.expectedVersion !== undefined ? { expectedVersion: params.expectedVersion } : {}),
  };
}
