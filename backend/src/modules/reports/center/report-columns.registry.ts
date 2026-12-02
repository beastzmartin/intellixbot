import { DisplayLookups, FieldShape, displayValue, isEmptyValue, kindOf } from '../../custom-fields/custom-field-types';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { RowSource } from './report-types.registry';

export type ColumnType =
  'text' | 'number' | 'percent' | 'date' | 'datetime' | 'duration' | 'boolean' | 'url';
/** What the loader must fetch for a column. Nothing that no selected column needs is read. */
export type Need =
  | 'labels'
  | 'assignees'
  | 'watchers'
  | 'checklists'
  | 'subtasks'
  | 'attachments'
  | 'comments'
  | 'time'
  | 'approvals'
  | 'proofs'
  | 'activity'
  | 'recurrence'
  | 'departments'
  | 'clients'
  | 'teams'
  | 'employees'
  | 'customFields'
  | 'reminders'
  | 'people';

export type Cell = string | number | boolean | null;

/** One hydrated record. `t` is the task; the others exist only for their own row source. */
/* eslint-disable @typescript-eslint/no-explicit-any -- hydrated Prisma graphs whose shape depends on the selected columns */
export interface ReportRecord {
  t: any;
  entry?: any;
  request?: any;
  submission?: any;
  occurrence?: any;
  rule?: any;
  /** Totals row */
  s?: Record<string, Cell>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface RecordContext {
  now: Date;
  workspaceName: string;
  webBaseUrl: string;
  person: (id: string | null | undefined) => string | null;
  employeeCode: (userId: string) => string | null;
  managerName: (userId: string) => string | null;
  time: (taskId: string) => TimeTotals | null;
  activity: (taskId: string) => { lastActorId: string | null; reopened: number } | null;
}

export interface TimeTotals {
  total: number | null;
  billable: number | null;
  nonBillable: number | null;
  sessions: number;
  first: Date | null;
  last: Date | null;
}

export interface ColumnDefinition {
  key: string;
  label: string;
  group: string;
  type: ColumnType;
  description: string;
  sources: RowSource[];
  /** Refused, not hidden, when the person lacks it */
  permission?: PermissionKey;
  sensitive?: boolean;
  clientVisible?: boolean;
  defaultOn?: boolean;
  sortable: boolean;
  filterable: boolean;
  needs: Need[];
  value: (r: ReportRecord, c: RecordContext) => Cell;
}

export const COLUMN_GROUPS = [
  'Basic Task Information',
  'Organization & Project',
  'People & Assignment',
  'Dates & Deadlines',
  'Time Tracking',
  'Approvals & Completion Proof',
  'Checklists, Subtasks & Collaboration',
  'Recurring Tasks & Audit',
  'Work Session',
  'Approval Request',
  'Totals',
  'Custom Fields',
] as const;

const ANY: RowSource[] = [
  'TASK',
  'OCCURRENCE',
  'RECURRENCE_RULE',
  'TIME_ENTRY',
  'APPROVAL_REQUEST',
  'APPROVAL_ATTEMPT',
];
const TASKS: RowSource[] = ['TASK', 'OCCURRENCE', 'RECURRENCE_RULE'];
const APPROVALS: RowSource[] = ['APPROVAL_REQUEST', 'APPROVAL_ATTEMPT'];

const iso = (d: Date | string | null | undefined): string | null =>
  d ? new Date(d).toISOString() : null;
const list = (values: Array<string | null | undefined>): string | null => {
  const v = Array.from(new Set(values.filter((x): x is string => Boolean(x))));
  return v.length ? v.join(', ') : null;
};
const seconds = (from: Date | string, to: Date | string): number =>
  Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000);
const pct = (done: number, all: number): number | null =>
  all ? Math.round((done / all) * 1000) / 10 : null;
const title = (s: string | null | undefined): string | null =>
  s
    ? s
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/^\w/, (c) => c.toUpperCase())
    : null;

const isOpen = (t: ReportRecord['t']): boolean =>
  t.status?.category !== 'DONE' && t.status?.category !== 'CANCELLED';
/** Currently overdue: past its due date and not finished. */
export const isOverdue = (t: ReportRecord['t'], now: Date): boolean =>
  Boolean(t.dueDate) && isOpen(t) && !t.isArchived && new Date(t.dueDate) < now;
/** Finished after its due date. Never "overdue" once finished. */
export const isDelayed = (t: ReportRecord['t']): boolean =>
  t.status?.category === 'DONE' &&
  Boolean(t.dueDate && t.completedAt) &&
  new Date(t.completedAt) > new Date(t.dueDate);
const items = (t: ReportRecord['t']): Array<{ isCompleted: boolean }> =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
  (t.checklists || []).flatMap((c: any) => c.items || []);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
const decisions = (t: ReportRecord['t']): ReportRecord['t'][] =>
  (t.approvalRequests || []).flatMap((r: ReportRecord['t']) => r.decisions || []);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
const latest = (t: ReportRecord['t']): any => (t.approvalRequests || [])[0] || null;
const assignees = (t: ReportRecord['t']): string[] =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
  Array.from(new Set((t.assignments || []).map((a: any) => a.userId as string)));

type Options = Partial<
  Pick<
    ColumnDefinition,
    'permission' | 'sensitive' | 'clientVisible' | 'defaultOn' | 'needs' | 'sources' | 'filterable'
  >
>;
function column(
  group: (typeof COLUMN_GROUPS)[number],
  key: string,
  label: string,
  type: ColumnType,
  description: string,
  value: ColumnDefinition['value'],
  o: Options = {},
): ColumnDefinition {
  return {
    key,
    label,
    group,
    type,
    description,
    value,
    sources: o.sources ?? ANY,
    permission: o.permission,
    sensitive: o.sensitive ?? false,
    clientVisible: o.clientVisible ?? false,
    defaultOn: o.defaultOn ?? !o.sensitive,
    sortable: true,
    filterable: o.filterable ?? false,
    needs: o.needs ?? [],
  };
}

const A = COLUMN_GROUPS[0];
const B = COLUMN_GROUPS[1];
const C = COLUMN_GROUPS[2];
const D = COLUMN_GROUPS[3];
const E = COLUMN_GROUPS[4];
const F = COLUMN_GROUPS[5];
const G = COLUMN_GROUPS[6];
const H = COLUMN_GROUPS[7];
const S = COLUMN_GROUPS[8];
const R = COLUMN_GROUPS[9];
const TIME: Options = {
  needs: ['time'],
  permission: PermissionKey.TIME_TRACKING_READ,
  sources: TASKS,
};
const APPROVAL: Options = {
  needs: ['approvals'],
  permission: PermissionKey.APPROVAL_READ,
  sources: TASKS,
};

/** Columns of reports whose rows are people, departments or projects. Keys follow `Totals` of the facts service. */
function totals(): ColumnDefinition[] {
  const M: RowSource[] = ['MEMBER_TOTALS'];
  const DEP: RowSource[] = ['DEPARTMENT_TOTALS'];
  const P: RowSource[] = ['PROJECT_TOTALS'];
  const ALL: RowSource[] = [...M, ...DEP, ...P];
  const t = (
    key: string,
    label: string,
    type: ColumnType,
    sources: RowSource[],
    description: string,
    o: Options = {},
  ): ColumnDefinition =>
    column('Totals', `s_${key}`, label, type, description, (r) => r.s?.[key] ?? null, {
      ...o,
      sources,
    });
  const TIME_READ: Options = { permission: PermissionKey.TIME_TRACKING_READ };
  const APPROVAL_READ: Options = { permission: PermissionKey.APPROVAL_READ };
  return [
    t('label', 'Name', 'text', ALL, 'Person, department or project'),
    t('department', 'Department', 'text', M, 'Department of the person'),
    t('manager', 'Department Manager', 'text', DEP, 'Manager of the department'),
    t('owner', 'Project Owner', 'text', P, 'Owner of the project'),
    t('members', 'Members', 'number', [...DEP, ...P], 'Members'),
    t('departments', 'Departments', 'text', P, 'Departments of the project'),
    t('startDate', 'Start Date', 'date', P, 'Project start'),
    t('dueDate', 'Due Date', 'date', P, 'Project deadline'),
    t('projectStatus', 'Project Status', 'text', P, 'Project status'),
    t('projectPriority', 'Project Priority', 'text', P, 'Project priority'),
    t('progress', 'Project Progress', 'percent', P, 'Progress recorded on the project'),
    t(
      'total',
      'Total Tasks',
      'number',
      ALL,
      'Tasks; shared tasks count for each of their people or departments',
    ),
    t('completed', 'Completed', 'number', ALL, 'Completed tasks'),
    t('pending', 'Pending', 'number', ALL, 'Not started tasks'),
    t('inProgress', 'In Progress', 'number', ALL, 'Tasks in progress'),
    t('open', 'Active', 'number', ALL, 'Tasks not finished or cancelled'),
    t('overdue', 'Overdue', 'number', ALL, 'Not finished and past the deadline'),
    t('onTime', 'Completed On Time', 'number', ALL, 'Completed on or before the deadline'),
    t('delayed', 'Completed Late', 'number', ALL, 'Completed after the deadline'),
    t('dueToday', 'Due Today', 'number', ALL, 'Open tasks due today'),
    t('dueWeek', 'Due This Week', 'number', ALL, 'Open tasks due this week'),
    t('highOpen', 'High Priority', 'number', ALL, 'Open tasks with high or urgent priority'),
    t('unassigned', 'Unassigned', 'number', [...DEP, ...P], 'Tasks without an assignee'),
    t(
      'approvalRequired',
      'Approval Required',
      'number',
      ALL,
      'Tasks that need approval',
      APPROVAL_READ,
    ),
    t(
      'awaitingApproval',
      'Awaiting Approval',
      'number',
      ALL,
      'Tasks whose approval is waiting',
      APPROVAL_READ,
    ),
    t('rejected', 'Rejected', 'number', ALL, 'Tasks whose approval was rejected', APPROVAL_READ),
    t('reopened', 'Reopened', 'number', ALL, 'Tasks that were reopened'),
    t('recurring', 'Recurring', 'number', ALL, 'Recurring tasks and occurrences'),
    t('milestonesDone', 'Completed Milestones', 'number', P, 'Milestones completed'),
    t(
      'milestonesPending',
      'Pending Milestones',
      'number',
      P,
      'Milestones not completed or cancelled',
    ),
    t('completionRate', 'Completion Rate', 'percent', ALL, 'Completed ÷ all except cancelled'),
    t('onTimeRate', 'On-Time Rate', 'percent', ALL, 'On time ÷ completed with a deadline'),
    t('avgCompletion', 'Average Completion Time', 'duration', ALL, 'Creation to completion'),
    t('estimated', 'Estimated Time', 'duration', ALL, 'Sum of estimates'),
    t('actual', 'Recorded Time', 'duration', ALL, 'Finished, not rejected sessions', TIME_READ),
    t(
      'utilization',
      'Capacity Used',
      'percent',
      M,
      'Open estimates ÷ saved working calendar of the period',
    ),
  ];
}

export const REPORT_COLUMNS: ColumnDefinition[] = [
  // ---------------------------------------------------------------- A. Basic
  column(
    A,
    'task_key',
    'Task ID',
    'text',
    'The number people use, such as PROJ-101',
    (r) => r.t?.taskKey ?? null,
    { clientVisible: true, filterable: true },
  ),
  column(A, 'title', 'Task Title', 'text', 'Task title', (r) => r.t?.title ?? null, {
    clientVisible: true,
    filterable: true,
  }),
  column(
    A,
    'description',
    'Description',
    'text',
    'Task description',
    (r) => r.t?.description ?? null,
    { defaultOn: false },
  ),
  column(
    A,
    'task_type',
    'Task Type',
    'text',
    'Task, bug, feature and so on',
    (r) => title(r.t?.taskType),
    { filterable: true },
  ),
  column(A, 'status', 'Status', 'text', 'Current status', (r) => r.t?.status?.name ?? null, {
    clientVisible: true,
    filterable: true,
  }),
  column(A, 'priority', 'Priority', 'text', 'Task priority', (r) => title(r.t?.priority), {
    clientVisible: true,
    filterable: true,
  }),
  column(
    A,
    'tags',
    'Tags',
    'text',
    'Labels on the task',
    (r) => list((r.t?.labels || []).map((l: ReportRecord['t']) => l.label?.name)),
    { needs: ['labels'], filterable: true },
  ),
  column(
    A,
    'completion_pct',
    'Completion Percentage',
    'percent',
    'Recorded progress',
    (r) => (r.t ? Math.round((r.t.progress ?? 0) * 10) / 10 : null),
    { clientVisible: true, filterable: true },
  ),
  column(
    A,
    'parent_task_id',
    'Parent Task ID',
    'text',
    'Task this is a subtask of',
    (r) => r.t?.parentTask?.taskKey ?? null,
  ),
  column(
    A,
    'task_url',
    'Task URL',
    'url',
    'Link to the task; opening it checks access again',
    (r, c) => (r.t ? `${c.webBaseUrl}/tasks/${r.t.id}` : null),
    { defaultOn: false },
  ),
  // ---------------------------------------------------------------- B. Organization
  column(B, 'workspace', 'Workspace', 'text', 'Workspace name', (_r, c) => c.workspaceName, {
    defaultOn: false,
  }),
  column(
    B,
    'project_id',
    'Project ID',
    'text',
    'Project prefix',
    (r) => r.t?.project?.identifierPrefix ?? null,
    { defaultOn: false },
  ),
  column(B, 'project_name', 'Project Name', 'text', 'Project', (r) => r.t?.project?.name ?? null, {
    clientVisible: true,
    filterable: true,
  }),
  column(
    B,
    'department',
    'Department',
    'text',
    'Departments of the task',
    (r) =>
      list([
        r.t?.department?.name,
        ...(r.t?.departments || []).map((d: ReportRecord['t']) => d.department?.name),
      ]),
    { needs: ['departments'], filterable: true },
  ),
  column(
    B,
    'team',
    'Team',
    'text',
    'Teams of the assignees',
    (r) =>
      list(
        (r.t?.assignments || []).flatMap((x: ReportRecord['t']) =>
          (x.user?.teamMemberships || []).map((m: ReportRecord['t']) => m.team?.name),
        ),
      ),
    { needs: ['assignees', 'teams'] },
  ),
  column(
    B,
    'milestone',
    'Milestone',
    'text',
    'Project milestone',
    (r) => r.t?.milestone?.title ?? null,
    { clientVisible: true, filterable: true },
  ),
  column(
    B,
    'task_group',
    'Task Group',
    'text',
    'Task group inside the project',
    (r) => r.t?.taskGroup?.name ?? null,
    { filterable: true },
  ),
  column(
    B,
    'client_name',
    'Client Name',
    'text',
    'Clients of the project',
    (r) =>
      list(
        (r.t?.project?.projectClients || []).map(
          (p: ReportRecord['t']) => p.client?.companyName || p.client?.name,
        ),
      ),
    {
      needs: ['clients'],
      permission: PermissionKey.CLIENT_READ,
      sensitive: true,
      filterable: true,
    },
  ),
  // ---------------------------------------------------------------- C. People
  column(
    C,
    'created_by',
    'Created By',
    'text',
    'Person who created the task',
    (r, c) => c.person(r.t?.createdBy),
    { needs: ['people'] },
  ),
  column(
    C,
    'assigned_by',
    'Assigned By',
    'text',
    'Person who assigned the task',
    (r, c) => c.person(r.t?.assignedById),
    { needs: ['people'] },
  ),
  column(
    C,
    'assigned_to',
    'Assigned To',
    'text',
    'Everyone assigned, in one cell',
    (r, c) => list(assignees(r.t || {}).map((id) => c.person(id))),
    { needs: ['assignees', 'people'], filterable: true },
  ),
  column(
    C,
    'assignee_employee_id',
    'Assignee Employee ID',
    'text',
    'Employee codes of the assignees',
    (r, c) => list(assignees(r.t || {}).map((id) => c.employeeCode(id))),
    {
      needs: ['assignees', 'employees'],
      permission: PermissionKey.REPORTS_VIEW_EMPLOYEE,
      sensitive: true,
    },
  ),
  column(
    C,
    'reporting_manager',
    'Reporting Manager',
    'text',
    'Reporting managers of the assignees',
    (r, c) => list(assignees(r.t || {}).map((id) => c.managerName(id))),
    {
      needs: ['assignees', 'employees', 'people'],
      permission: PermissionKey.REPORTS_VIEW_EMPLOYEE,
      sensitive: true,
    },
  ),
  column(
    C,
    'task_reviewer',
    'Task Reviewer',
    'text',
    'People who decided approvals or reviewed proof',
    (r, c) =>
      list([
        ...decisions(r.t || {}).map((d) => c.person(d.approverId)),
        c.person(r.t?.completionProofReviewedById),
      ]),
    { needs: ['approvals', 'people'], permission: PermissionKey.APPROVAL_READ },
  ),
  column(
    C,
    'collaborators',
    'Collaborators',
    'text',
    'People following the task',
    (r, c) => list((r.t?.watchers || []).map((w: ReportRecord['t']) => c.person(w.userId))),
    { needs: ['watchers', 'people'] },
  ),
  column(C, 'assignment_type', 'Assignment Type', 'text', 'Individual or collaborative', (r) =>
    title(r.t?.assignmentMode),
  ),
  // ---------------------------------------------------------------- D. Dates
  column(
    D,
    'created_at',
    'Created Date',
    'datetime',
    'When the task was created',
    (r) => iso(r.t?.createdAt),
    { filterable: true },
  ),
  column(
    D,
    'assigned_at',
    'Assigned Date',
    'datetime',
    'When the task was assigned',
    (r) => iso(r.t?.assignedAt),
    { filterable: true },
  ),
  column(D, 'start_at', 'Start Date', 'datetime', 'Planned start', (r) => iso(r.t?.startDate), {
    clientVisible: true,
    filterable: true,
  }),
  column(D, 'due_at', 'Due Date', 'datetime', 'Deadline', (r) => iso(r.t?.dueDate), {
    clientVisible: true,
    filterable: true,
  }),
  column(
    D,
    'completed_at',
    'Completed Date',
    'datetime',
    'When the task was completed',
    (r) => iso(r.t?.completedAt),
    { clientVisible: true, filterable: true },
  ),
  column(
    D,
    'updated_at',
    'Last Updated',
    'datetime',
    'Last change to the task',
    (r) => iso(r.t?.updatedAt),
    { filterable: true },
  ),
  column(
    D,
    'approval_submitted_at',
    'Approval Submission Date',
    'datetime',
    'Latest approval request',
    (r) => iso(latest(r.t || {})?.requestedAt),
    { ...APPROVAL, filterable: true },
  ),
  column(
    D,
    'approval_decided_at',
    'Approval Decision Date',
    'datetime',
    'Latest approval decision',
    (r) =>
      iso(
        decisions(r.t || {})
          .map((d) => d.decidedAt)
          .sort((a, b) => +new Date(b) - +new Date(a))[0],
      ),
    { ...APPROVAL, filterable: true },
  ),
  column(
    D,
    'archived_at',
    'Archived Date',
    'datetime',
    'When the task was archived',
    (r) => iso(r.t?.archivedAt),
    { defaultOn: false, filterable: true },
  ),
  column(
    D,
    'overdue_state',
    'Overdue State',
    'text',
    'Overdue now, or completed late',
    (r, c) =>
      r.t ? (isOverdue(r.t, c.now) ? 'Overdue' : isDelayed(r.t) ? 'Completed late' : null) : null,
    { filterable: true },
  ),
  column(
    D,
    'overdue_duration',
    'Overdue Duration',
    'duration',
    'How long an unfinished task is past its due date',
    (r, c) => (r.t && isOverdue(r.t, c.now) ? seconds(r.t.dueDate, c.now) : null),
    { filterable: true },
  ),
  column(
    D,
    'completion_delay',
    'Completion Delay',
    'duration',
    'How late a finished task was completed',
    (r) => (r.t && isDelayed(r.t) ? seconds(r.t.dueDate, r.t.completedAt) : null),
  ),
  column(
    D,
    'days_remaining',
    'Days Remaining',
    'number',
    'Days until the due date of an unfinished task',
    (r, c) =>
      r.t?.dueDate && isOpen(r.t) && new Date(r.t.dueDate) >= c.now
        ? Math.floor(seconds(c.now, r.t.dueDate) / 86400)
        : null,
  ),
  // ---------------------------------------------------------------- E. Time
  column(
    E,
    'estimated_time',
    'Estimated Time',
    'duration',
    'Estimate on the task',
    (r) => (r.t?.estimatedMinutes == null ? null : r.t.estimatedMinutes * 60),
    { filterable: true },
  ),
  column(
    E,
    'actual_time',
    'Actual Time Spent',
    'duration',
    'Recorded time you may see. Rejected and unfinished sessions are not counted; overlapping timers are counted once',
    (r, c) => (r.t ? (c.time(r.t.id)?.total ?? null) : null),
    { ...TIME, filterable: true },
  ),
  column(
    E,
    'time_variance',
    'Time Variance',
    'duration',
    'Actual minus estimated',
    (r, c) => {
      const actual = r.t ? c.time(r.t.id)?.total : null;
      return actual == null || r.t.estimatedMinutes == null
        ? null
        : actual - r.t.estimatedMinutes * 60;
    },
    TIME,
  ),
  column(
    E,
    'session_count',
    'Work Session Count',
    'number',
    'Recorded sessions, running ones included',
    (r, c) => (r.t ? (c.time(r.t.id)?.sessions ?? 0) : null),
    TIME,
  ),
  column(
    E,
    'first_session',
    'First Work Session',
    'datetime',
    'Start of the first session',
    (r, c) => iso(r.t ? c.time(r.t.id)?.first : null),
    TIME,
  ),
  column(
    E,
    'last_session',
    'Last Work Session',
    'datetime',
    'Start of the last session',
    (r, c) => iso(r.t ? c.time(r.t.id)?.last : null),
    TIME,
  ),
  column(
    E,
    'billable_time',
    'Billable Time',
    'duration',
    'Time marked billable',
    (r, c) => (r.t ? (c.time(r.t.id)?.billable ?? null) : null),
    { ...TIME, sensitive: true, filterable: true },
  ),
  column(
    E,
    'non_billable_time',
    'Non-Billable Time',
    'duration',
    'Time not marked billable',
    (r, c) => (r.t ? (c.time(r.t.id)?.nonBillable ?? null) : null),
    { ...TIME, sensitive: true },
  ),
  // ---------------------------------------------------------------- F. Approvals and proof
  column(
    F,
    'approval_required',
    'Approval Required',
    'boolean',
    'Task needs approval',
    (r) => r.t?.requiresApproval ?? null,
    { filterable: true },
  ),
  column(
    F,
    'approval_status',
    'Approval Status',
    'text',
    'Current approval state',
    (r) =>
      r.t?.approvalStatus && r.t.approvalStatus !== 'NONE' ? title(r.t.approvalStatus) : null,
    { permission: PermissionKey.APPROVAL_READ, filterable: true },
  ),
  column(
    F,
    'approved_by',
    'Approved By',
    'text',
    'People who approved',
    (r, c) =>
      list(
        decisions(r.t || {})
          .filter((d) => d.decision === 'APPROVE')
          .map((d) => c.person(d.approverId)),
      ),
    { ...APPROVAL, needs: ['approvals', 'people'] },
  ),
  column(
    F,
    'rejected_by',
    'Rejected By',
    'text',
    'People who rejected',
    (r, c) =>
      list(
        decisions(r.t || {})
          .filter((d) => d.decision === 'REJECT')
          .map((d) => c.person(d.approverId)),
      ),
    { ...APPROVAL, needs: ['approvals', 'people'] },
  ),
  column(
    F,
    'rejection_reason',
    'Rejection Reason',
    'text',
    'Reasons given',
    (r) =>
      list([
        ...decisions(r.t || {}).map((d) => d.rejectionReason),
        ...(r.t?.approvalRequests || []).map((q: ReportRecord['t']) => q.rejectionReason),
      ]),
    APPROVAL,
  ),
  column(
    F,
    'revision_count',
    'Revision Count',
    'number',
    'Times changes were requested',
    (r) => decisions(r.t || {}).filter((d) => d.decision === 'REQUEST_CHANGES').length,
    APPROVAL,
  ),
  column(
    F,
    'approval_attempts',
    'Approval Attempts',
    'number',
    'Submissions across all requests',
    (r) =>
      (r.t?.approvalRequests || []).reduce(
        (n: number, q: ReportRecord['t']) => n + (q.submissionVersion || 1),
        0,
      ),
    APPROVAL,
  ),
  column(
    F,
    'approval_turnaround',
    'Approval Turnaround Time',
    'duration',
    'Latest request until it was resolved',
    (r) => {
      const q = latest(r.t || {});
      return q?.resolvedAt ? seconds(q.requestedAt, q.resolvedAt) : null;
    },
    APPROVAL,
  ),
  column(
    F,
    'proof_available',
    'Completion Proof Available',
    'boolean',
    'Proof was submitted',
    (r) => (r.t ? Boolean(r.t.completionProofSubmittedAt || r.t.proofSubmissions?.length) : null),
    { needs: ['proofs'], filterable: true },
  ),
  column(
    F,
    'proof_type',
    'Completion Proof Type',
    'text',
    'Kinds of proof submitted',
    (r) => list((r.t?.proofSubmissions || []).map((p: ReportRecord['t']) => title(p.proofType))),
    { needs: ['proofs'] },
  ),
  column(
    F,
    'proof_submitted_at',
    'Proof Submission Date',
    'datetime',
    'Latest proof submission',
    (r) => iso(r.t?.proofSubmissions?.[0]?.submittedAt ?? r.t?.completionProofSubmittedAt),
    { needs: ['proofs'] },
  ),
  column(
    F,
    'completion_notes',
    'Completion Notes',
    'text',
    'Notes given with the proof',
    (r) => r.t?.completionProofNotes ?? r.t?.proofSubmissions?.[0]?.notes ?? null,
    { needs: ['proofs'], defaultOn: false },
  ),
  // ---------------------------------------------------------------- G. Checklists
  column(
    G,
    'checklist_total',
    'Checklist Item Count',
    'number',
    'Checklist items',
    (r) => (r.t ? items(r.t).length : null),
    { needs: ['checklists'] },
  ),
  column(
    G,
    'checklist_done',
    'Completed Checklist Items',
    'number',
    'Checklist items done',
    (r) => (r.t ? items(r.t).filter((i) => i.isCompleted).length : null),
    { needs: ['checklists'] },
  ),
  column(
    G,
    'checklist_pct',
    'Checklist Completion Percentage',
    'percent',
    'Share of checklist items done; empty without a checklist',
    (r) => (r.t ? pct(items(r.t).filter((i) => i.isCompleted).length, items(r.t).length) : null),
    { needs: ['checklists'], filterable: true },
  ),
  column(
    G,
    'subtask_total',
    'Subtask Count',
    'number',
    'Subtasks',
    (r) => r.t?.subtasks?.length ?? null,
    { needs: ['subtasks'] },
  ),
  column(
    G,
    'subtask_done',
    'Completed Subtasks',
    'number',
    'Subtasks done',
    (r) =>
      r.t?.subtasks
        ? r.t.subtasks.filter((s: ReportRecord['t']) => s.status?.category === 'DONE').length
        : null,
    { needs: ['subtasks'] },
  ),
  column(
    G,
    'attachment_count',
    'Attachment Count',
    'number',
    'Files on the task',
    (r) => r.t?._count?.attachments ?? null,
    { needs: ['attachments'], filterable: true },
  ),
  column(
    G,
    'comment_count',
    'Comment Count',
    'number',
    'Comments on the task',
    (r) => r.t?._count?.comments ?? null,
    { needs: ['comments'] },
  ),
  // ---------------------------------------------------------------- H. Recurring and audit
  column(
    H,
    'is_recurring',
    'Is Recurring',
    'boolean',
    'Task repeats',
    (r) =>
      r.t
        ? Boolean(
            r.rule || r.t.recurrenceRule || r.t.recurrenceSeriesId || r.t.isRecurrenceOccurrence,
          )
        : null,
    { needs: ['recurrence'], filterable: true },
  ),
  column(
    H,
    'recurrence_frequency',
    'Recurrence Frequency',
    'text',
    'How often it repeats',
    (r) => {
      const rule = r.rule ?? r.occurrence?.recurrenceRule ?? r.t?.recurrenceRule;
      return rule
        ? `${title(rule.recurrenceType)}${rule.frequency > 1 ? ` (every ${rule.frequency})` : ''}`
        : null;
    },
    { needs: ['recurrence'], filterable: true },
  ),
  column(
    H,
    'recurrence_template',
    'Recurring Template ID',
    'text',
    'Task the occurrences come from',
    (r) =>
      (r.rule ?? r.occurrence?.recurrenceRule)?.sourceTask?.taskKey ??
      (r.rule ? r.t?.taskKey : null) ??
      null,
    { sources: ['OCCURRENCE', 'RECURRENCE_RULE'] },
  ),
  column(
    H,
    'occurrence_number',
    'Occurrence Number',
    'number',
    'Position in the series',
    (r) => r.occurrence?.occurrenceIndex ?? r.t?.recurrenceOccurrenceIndex ?? null,
    { sources: ['TASK', 'OCCURRENCE'] },
  ),
  column(
    H,
    'occurrence_scheduled',
    'Occurrence Date',
    'datetime',
    'Date the occurrence was scheduled for',
    (r) => iso(r.occurrence?.scheduledFor),
    { sources: ['OCCURRENCE'] },
  ),
  column(
    H,
    'occurrence_count',
    'Occurrences Generated',
    'number',
    'Occurrences generated so far',
    (r) => r.rule?.occurrenceCount ?? null,
    { sources: ['RECURRENCE_RULE'] },
  ),
  column(
    H,
    'next_occurrence',
    'Next Occurrence',
    'datetime',
    'Next scheduled occurrence',
    (r) => iso((r.rule ?? r.occurrence?.recurrenceRule ?? r.t?.recurrenceRule)?.nextOccurrenceAt),
    { needs: ['recurrence'], sources: TASKS },
  ),
  column(
    H,
    'recurrence_status',
    'Recurrence Status',
    'text',
    'Active, paused or finished',
    (r) => title((r.rule ?? r.occurrence?.recurrenceRule)?.status),
    { sources: ['OCCURRENCE', 'RECURRENCE_RULE'] },
  ),
  column(
    H,
    'until_done',
    'Until-Done Enabled',
    'boolean',
    'Carried forward until done',
    (r) => r.t?.untilDone ?? null,
    { filterable: true },
  ),
  column(
    H,
    'visibility',
    'Visibility',
    'text',
    'Who can see the task',
    (r) => title(r.t?.visibility),
    { defaultOn: false },
  ),
  column(
    H,
    'is_archived',
    'Archived Status',
    'boolean',
    'Task is archived',
    (r) => r.t?.isArchived ?? null,
    { filterable: true },
  ),
  column(
    H,
    'last_modified_by',
    'Last Modified By',
    'text',
    'Person behind the latest recorded change',
    (r, c) => (r.t ? c.person(c.activity(r.t.id)?.lastActorId) : null),
    { needs: ['activity', 'people'], sources: TASKS, defaultOn: false },
  ),
  column(
    H,
    'reopened_count',
    'Reopened Count',
    'number',
    'Times the task was reopened',
    (r, c) => (r.t ? (c.activity(r.t.id)?.reopened ?? 0) : null),
    { needs: ['activity'], sources: TASKS },
  ),
  column(
    H,
    'creation_source',
    'Task Creation Source',
    'text',
    'Module the task came from, when recorded',
    (r) => title(r.t?.sourceModule),
    { defaultOn: false, filterable: true },
  ),
  column(
    H,
    'occurrence_state',
    'Occurrence Status',
    'text',
    'Completed, overdue, pending or cancelled',
    (r, c) =>
      !r.t
        ? null
        : r.t.status?.category === 'DONE'
          ? 'Completed'
          : r.t.status?.category === 'CANCELLED'
            ? 'Cancelled'
            : isOverdue(r.t, c.now)
              ? 'Overdue'
              : 'Pending',
    { sources: ['OCCURRENCE'] },
  ),
  column(
    H,
    'reminder_count',
    'Reminder Count',
    'number',
    'Reminders that were processed',
    (r) => r.t?._count?.reminders ?? null,
    { sources: TASKS, needs: ['reminders'] },
  ),
  column(
    H,
    'carried_forward',
    'Times Carried Forward',
    'number',
    'How often the task moved to a later day',
    (r) => r.t?.carriedForwardCount ?? null,
    { sources: TASKS },
  ),
  column(
    H,
    'completion_duration',
    'Total Completion Duration',
    'duration',
    'From creation to completion',
    (r) =>
      r.t?.completedAt && r.t.status?.category === 'DONE'
        ? Math.max(0, seconds(r.t.createdAt, r.t.completedAt))
        : null,
    { sources: TASKS },
  ),
  // ---------------------------------------------------------------- Work session
  column(
    S,
    'session_person',
    'Employee',
    'text',
    'Person who recorded the session',
    (r, c) => c.person(r.entry?.userId),
    { sources: ['TIME_ENTRY'], needs: ['people'] },
  ),
  column(
    S,
    'session_employee_id',
    'Employee ID',
    'text',
    'Employee code',
    (r, c) => c.employeeCode(r.entry?.userId),
    {
      sources: ['TIME_ENTRY'],
      needs: ['employees'],
      permission: PermissionKey.REPORTS_VIEW_EMPLOYEE,
      sensitive: true,
    },
  ),
  column(
    S,
    'session_date',
    'Work Session Date',
    'date',
    'Day the session started',
    (r) => iso(r.entry?.startedAt),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_start',
    'Session Start',
    'datetime',
    'Start of the session',
    (r) => iso(r.entry?.startedAt),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_end',
    'Session End',
    'datetime',
    'End of the session; empty while it runs',
    (r) => iso(r.entry?.endedAt),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_duration',
    'Total Recorded Time',
    'duration',
    'Recorded duration; empty while it runs',
    (r) => (r.entry?.endedAt ? (r.entry.durationSeconds ?? null) : null),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_billable',
    'Billable Duration',
    'duration',
    'Duration when billable',
    (r) => (r.entry?.isBillable && r.entry.endedAt ? (r.entry.durationSeconds ?? null) : null),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_non_billable',
    'Non-Billable Duration',
    'duration',
    'Duration when not billable',
    (r) =>
      r.entry && !r.entry.isBillable && r.entry.endedAt ? (r.entry.durationSeconds ?? null) : null,
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_entry_type',
    'Entry Type',
    'text',
    'Timer, automatic or manual',
    (r) => title(r.entry?.entryType),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_notes',
    'Notes',
    'text',
    'Notes on the session',
    (r) => r.entry?.description ?? null,
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_verification',
    'Verification Status',
    'text',
    'Approval of the session',
    (r) => title(r.entry?.approvalStatus),
    { sources: ['TIME_ENTRY'] },
  ),
  column(
    S,
    'session_state',
    'Session State',
    'text',
    'Finished or running',
    (r) =>
      r.entry
        ? !r.entry.endedAt
          ? 'Running'
          : r.entry.revisionHistory
            ? 'Corrected'
            : 'Completed'
        : null,
    { sources: ['TIME_ENTRY'] },
  ),
  // ---------------------------------------------------------------- Approval request
  column(
    R,
    'request_title',
    'Request',
    'text',
    'Approval request title',
    (r) => r.request?.title ?? r.t?.title ?? null,
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_module',
    'Approval Module',
    'text',
    'What kind of item needed approval',
    (r) => title(r.request?.module),
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_attempt',
    'Attempt',
    'number',
    'Submission attempt of this row',
    (r) => r.submission?.version ?? r.request?.submissionVersion ?? null,
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_attempts',
    'Total Attempts',
    'number',
    'Submissions of the request',
    (r) => r.request?.submissionVersion ?? null,
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_requester',
    'Submitted By',
    'text',
    'Person who submitted',
    (r, c) => c.person(r.submission?.submittedById ?? r.request?.requestedById),
    { sources: APPROVALS, needs: ['people'] },
  ),
  column(
    R,
    'request_reviewers',
    'Reviewers',
    'text',
    'People who decided',
    (r, c) => list(attemptDecisions(r).map((d) => c.person(d.approverId))),
    { sources: APPROVALS, needs: ['people'] },
  ),
  column(
    R,
    'request_submitted_at',
    'Submission Date',
    'datetime',
    'When it was submitted',
    (r) => iso(r.submission?.submittedAt ?? r.request?.requestedAt),
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_status',
    'Approval Status',
    'text',
    'Request status, or the decision of the attempt',
    (r) =>
      r.submission
        ? title(attemptDecisions(r).at(-1)?.decision ?? 'PENDING')
        : title(r.request?.status),
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_decided_at',
    'Decision Date',
    'datetime',
    'When it was decided',
    (r) => iso(r.submission ? attemptDecisions(r).at(-1)?.decidedAt : r.request?.resolvedAt),
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_rejection_reason',
    'Rejection Reason',
    'text',
    'Reason given',
    (r) =>
      list([
        ...attemptDecisions(r).map((d) => d.rejectionReason),
        r.submission ? null : r.request?.rejectionReason,
      ]),
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_comments',
    'Decision Comments',
    'text',
    'Comments of the reviewers',
    (r) => list(attemptDecisions(r).map((d) => d.comment || d.revisionInstructions)),
    { sources: APPROVALS, defaultOn: false },
  ),
  column(
    R,
    'request_turnaround',
    'Review Duration',
    'duration',
    'From submission to decision',
    (r) => {
      const from = r.submission?.submittedAt ?? r.request?.requestedAt;
      const to = r.submission ? attemptDecisions(r).at(-1)?.decidedAt : r.request?.resolvedAt;
      return from && to ? Math.max(0, seconds(from, to)) : null;
    },
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_approved_by',
    'Approved By',
    'text',
    'People who approved this request or attempt',
    (r, c) =>
      list(
        attemptDecisions(r)
          .filter((d) => d.decision === 'APPROVE')
          .map((d) => c.person(d.approverId)),
      ),
    { sources: APPROVALS, needs: ['people'] },
  ),
  column(
    R,
    'request_rejected_by',
    'Rejected By',
    'text',
    'People who rejected this request or attempt',
    (r, c) =>
      list(
        attemptDecisions(r)
          .filter((d) => d.decision === 'REJECT')
          .map((d) => c.person(d.approverId)),
      ),
    { sources: APPROVALS, needs: ['people'] },
  ),
  column(
    R,
    'request_revisions',
    'Revision Count',
    'number',
    'Times changes were requested',
    (r) => attemptDecisions(r).filter((d) => d.decision === 'REQUEST_CHANGES').length,
    { sources: APPROVALS },
  ),
  column(
    R,
    'request_stage',
    'Stage',
    'text',
    'Current stage of the workflow',
    (r) => (r.request ? `${r.request.currentStage} of ${r.request.totalStages}` : null),
    { sources: APPROVALS },
  ),
  // ---------------------------------------------------------------- Totals
  ...totals(),
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
function attemptDecisions(r: ReportRecord): any[] {
  const all = r.request?.decisions || [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- hydrated graph
  return r.submission ? all.filter((d: any) => d.submissionVersion === r.submission.version) : all;
}

export const COLUMN_BY_KEY = new Map(REPORT_COLUMNS.map((c) => [c.key, c]));

/** A workspace custom field as a column. Keys are `cf_<id>`. */
export function customFieldColumn(f: {
  id: string;
  visibility: string;
  shape: FieldShape;
  look: DisplayLookups;
}): ColumnDefinition {
  const kind = kindOf(f.shape.fieldType);
  const type: ColumnType = kind === 'number' ? 'number' : kind === 'datetime' ? 'datetime' : 'text';
  const currency = f.shape.config.currency ? ` (${f.shape.config.currency})` : '';
  return column(
    'Custom Fields',
    `cf_${f.id}`,
    `${f.shape.name}${f.shape.fieldType === 'PERCENTAGE' ? ' (%)' : currency}`,
    type,
    'Custom field',
    (r) => {
      const raw = (r.t?.customValues || []).find(
        (v: ReportRecord['t']) => v.customFieldId === f.id,
      )?.value;
      if (isEmptyValue(f.shape.fieldType, raw)) return null;
      if (kind === 'number') return Number.isFinite(Number(raw)) ? Number(raw) : String(raw);
      if (kind === 'datetime') return iso(new Date(String(raw)));
      return displayValue(f.shape, String(raw), f.look);
    },
    {
      sources: TASKS,
      needs: ['customFields'],
      clientVisible: f.visibility === 'CLIENT_SHARED',
      defaultOn: false,
      filterable: true,
    },
  );
}
