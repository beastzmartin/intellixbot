import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { DateBasis, ReportMode, ReportTypeKey } from './report-config';

/** What one row of a report is. Each source has one loader in ReportQueryService. */
export type RowSource =
  | 'TASK'
  | 'OCCURRENCE'
  | 'RECURRENCE_RULE'
  | 'TIME_ENTRY'
  | 'APPROVAL_REQUEST'
  | 'APPROVAL_ATTEMPT'
  | 'MEMBER_TOTALS'
  | 'DEPARTMENT_TOTALS'
  | 'PROJECT_TOTALS';

export interface ReportTypeDefinition {
  key: ReportTypeKey;
  label: string;
  description: string;
  icon: string;
  modes: Array<{ key: ReportMode; label: string; source: RowSource; rowMeaning: string }>;
  /** Needed on top of report access */
  permission?: PermissionKey;
  clientAllowed: boolean;
  defaultBasis: DateBasis;
  bases: DateBasis[];
  /** The person's own work only, whatever the request says */
  personal?: boolean;
  requires?: 'PROJECT' | 'DEPARTMENT' | 'OVERDUE' | 'UNTIL_DONE';
  recommended: string[];
}

const TASK_BASES: DateBasis[] = [
  'CREATED',
  'ASSIGNED',
  'START',
  'DUE',
  'COMPLETED',
  'UPDATED',
  'APPROVAL_SUBMITTED',
  'APPROVAL_DECIDED',
  'SESSION',
  'ARCHIVED',
];
const TASK_MODE = [
  {
    key: 'DEFAULT' as const,
    label: 'Tasks',
    source: 'TASK' as const,
    rowMeaning: 'One row per task',
  },
];
const TASK_COLUMNS = [
  'task_key',
  'title',
  'status',
  'priority',
  'project_name',
  'department',
  'assigned_to',
  'assigned_by',
  'created_at',
  'due_at',
  'completed_at',
  'completion_pct',
  'actual_time',
  'approval_status',
  'checklist_pct',
];

/** Adding a report type is adding an entry here. Other modules can add their own sources the same way. */
export const REPORT_TYPES: ReportTypeDefinition[] = [
  {
    key: 'TASK',
    label: 'Task Report',
    description: 'One row per task with people, status, dates, time, approvals and proof',
    icon: 'ListChecks',
    modes: TASK_MODE,
    clientAllowed: true,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    recommended: TASK_COLUMNS,
  },
  {
    key: 'TIME_LOG',
    label: 'Time Log Report',
    description: 'One row per recorded work session',
    icon: 'Clock',
    modes: [
      {
        key: 'DEFAULT',
        label: 'Work sessions',
        source: 'TIME_ENTRY',
        rowMeaning: 'One row per work session',
      },
    ],
    permission: PermissionKey.TIME_TRACKING_READ,
    clientAllowed: false,
    defaultBasis: 'SESSION',
    bases: ['SESSION', 'CREATED', 'DUE', 'COMPLETED'],
    recommended: [
      'session_person',
      'task_key',
      'title',
      'project_name',
      'department',
      'session_start',
      'session_end',
      'session_duration',
      'session_billable',
      'session_non_billable',
      'session_entry_type',
      'session_notes',
      'session_verification',
    ],
  },
  {
    key: 'APPROVAL',
    label: 'Approval Report',
    description: 'Approval requests, or every submission and decision attempt',
    icon: 'ShieldCheck',
    modes: [
      {
        key: 'REQUESTS',
        label: 'Requests',
        source: 'APPROVAL_REQUEST',
        rowMeaning: 'One row per approval request',
      },
      {
        key: 'ATTEMPTS',
        label: 'Attempts',
        source: 'APPROVAL_ATTEMPT',
        rowMeaning: 'One row per submission attempt',
      },
    ],
    permission: PermissionKey.APPROVAL_READ,
    clientAllowed: false,
    defaultBasis: 'APPROVAL_SUBMITTED',
    bases: ['APPROVAL_SUBMITTED', 'APPROVAL_DECIDED', 'CREATED', 'DUE', 'COMPLETED'],
    recommended: [
      'request_title',
      'request_attempt',
      'task_key',
      'title',
      'project_name',
      'request_requester',
      'request_reviewers',
      'request_submitted_at',
      'request_status',
      'request_decided_at',
      'request_rejection_reason',
      'request_attempts',
      'request_turnaround',
    ],
  },
  {
    key: 'RECURRING',
    label: 'Recurring Task Report',
    description: 'Recurrence setup, or the occurrences that were actually generated',
    icon: 'Repeat',
    modes: [
      {
        key: 'OCCURRENCES',
        label: 'Occurrences',
        source: 'OCCURRENCE',
        rowMeaning: 'One row per generated occurrence',
      },
      {
        key: 'CONFIGURATION',
        label: 'Setup',
        source: 'RECURRENCE_RULE',
        rowMeaning: 'One row per recurring template',
      },
    ],
    clientAllowed: false,
    defaultBasis: 'OCCURRENCE',
    bases: ['OCCURRENCE', 'CREATED', 'DUE', 'COMPLETED', 'UPDATED'],
    recommended: [
      'task_key',
      'title',
      'status',
      'project_name',
      'assigned_to',
      'recurrence_frequency',
      'recurrence_template',
      'occurrence_number',
      'occurrence_scheduled',
      'next_occurrence',
      'recurrence_status',
      'due_at',
      'completed_at',
    ],
  },
  {
    key: 'OVERDUE',
    label: 'Overdue Task Report',
    description: 'Tasks overdue now, and tasks completed after their deadline',
    icon: 'AlarmClock',
    modes: TASK_MODE,
    clientAllowed: false,
    defaultBasis: 'DUE',
    bases: TASK_BASES,
    requires: 'OVERDUE',
    recommended: [
      'task_key',
      'title',
      'overdue_state',
      'status',
      'priority',
      'project_name',
      'department',
      'assigned_to',
      'due_at',
      'completed_at',
      'overdue_duration',
      'completion_delay',
    ],
  },
  {
    key: 'PROJECT_TASK',
    label: 'Project Task Report',
    description: 'Tasks of one or more projects',
    icon: 'FolderKanban',
    modes: TASK_MODE,
    clientAllowed: true,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    requires: 'PROJECT',
    recommended: [
      'project_name',
      'milestone',
      'task_group',
      ...TASK_COLUMNS.filter((c) => c !== 'project_name'),
    ],
  },
  {
    key: 'DEPARTMENT_TASK',
    label: 'Department Task Report',
    description: 'Tasks of selected departments and teams',
    icon: 'Building2',
    modes: TASK_MODE,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    requires: 'DEPARTMENT',
    recommended: ['department', ...TASK_COLUMNS.filter((c) => c !== 'department')],
  },
  {
    key: 'MY_TASKS',
    label: 'My Tasks Report',
    description: 'Only your own work, whatever your role',
    icon: 'User',
    modes: TASK_MODE,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    personal: true,
    recommended: TASK_COLUMNS.filter((c) => c !== 'assigned_to'),
  },
  {
    key: 'UNTIL_DONE',
    label: 'Until-Done Task Report',
    description: 'Tasks carried forward until they are done, with reminders and durations',
    icon: 'RotateCcw',
    modes: TASK_MODE,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    requires: 'UNTIL_DONE',
    recommended: [
      'task_key',
      'title',
      'assigned_to',
      'start_at',
      'due_at',
      'status',
      'reminder_count',
      'carried_forward',
      'completed_at',
      'overdue_duration',
      'completion_duration',
    ],
  },
  {
    key: 'EMPLOYEE_SUMMARY',
    label: 'Employee & Workload Summary',
    description: 'One row per person with task counts, deadlines and time',
    icon: 'Users',
    modes: [
      {
        key: 'DEFAULT',
        label: 'People',
        source: 'MEMBER_TOTALS',
        rowMeaning: 'One row per person',
      },
    ],
    permission: PermissionKey.REPORTS_VIEW_EMPLOYEE,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    recommended: [
      's_label',
      's_department',
      's_total',
      's_pending',
      's_inProgress',
      's_completed',
      's_overdue',
      's_dueToday',
      's_dueWeek',
      's_highOpen',
      's_onTime',
      's_delayed',
      's_awaitingApproval',
      's_reopened',
      's_recurring',
      's_estimated',
      's_actual',
      's_completionRate',
    ],
  },
  {
    key: 'DEPARTMENT_SUMMARY',
    label: 'Department Summary',
    description: 'One row per department with task counts, deadlines and time',
    icon: 'Building2',
    modes: [
      {
        key: 'DEFAULT',
        label: 'Departments',
        source: 'DEPARTMENT_TOTALS',
        rowMeaning: 'One row per department',
      },
    ],
    permission: PermissionKey.DEPARTMENT_VIEW,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    recommended: [
      's_label',
      's_manager',
      's_members',
      's_total',
      's_completed',
      's_pending',
      's_open',
      's_overdue',
      's_unassigned',
      's_approvalRequired',
      's_awaitingApproval',
      's_completionRate',
      's_estimated',
      's_actual',
    ],
  },
  {
    key: 'PROJECT_SUMMARY',
    label: 'Project Summary',
    description: 'One row per project with progress, milestones, task counts and time',
    icon: 'FolderKanban',
    modes: [
      {
        key: 'DEFAULT',
        label: 'Projects',
        source: 'PROJECT_TOTALS',
        rowMeaning: 'One row per project',
      },
    ],
    permission: PermissionKey.PROJECT_READ,
    clientAllowed: false,
    defaultBasis: 'CREATED',
    bases: TASK_BASES,
    recommended: [
      's_label',
      's_owner',
      's_members',
      's_departments',
      's_startDate',
      's_dueDate',
      's_projectStatus',
      's_projectPriority',
      's_progress',
      's_total',
      's_completed',
      's_pending',
      's_inProgress',
      's_overdue',
      's_awaitingApproval',
      's_milestonesDone',
      's_milestonesPending',
      's_estimated',
      's_actual',
    ],
  },
];

export const TOTALS: Partial<Record<RowSource, 'MEMBER' | 'DEPARTMENT' | 'PROJECT'>> = {
  MEMBER_TOTALS: 'MEMBER',
  DEPARTMENT_TOTALS: 'DEPARTMENT',
  PROJECT_TOTALS: 'PROJECT',
};

const BY_KEY = new Map(REPORT_TYPES.map((t) => [t.key, t]));
export const reportType = (key: ReportTypeKey): ReportTypeDefinition => BY_KEY.get(key)!;

/** The row source a configuration produces. `DEFAULT` means the first mode of the type. */
export function reportMode(key: ReportTypeKey, mode: ReportMode) {
  const t = reportType(key);
  return t.modes.find((m) => m.key === mode) ?? (mode === 'DEFAULT' ? t.modes[0] : undefined);
}
