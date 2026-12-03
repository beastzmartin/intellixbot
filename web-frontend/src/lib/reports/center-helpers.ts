/** Pure helpers of the Reports & Analytics Center. No React, so they are tested directly. */
import type { Cell, ColumnInfo, ColumnType, Drill, FilterOptions, InsightView, ReportConfig, ReportTypeInfo } from '../api/report-center.api';

export const QUICK_PERIODS: Array<[string, string]> = [
  ['TODAY', 'Today'], ['YESTERDAY', 'Yesterday'], ['LAST_7_DAYS', 'Last 7 Days'], ['LAST_14_DAYS', 'Last 14 Days'],
  ['LAST_30_DAYS', 'Last 30 Days'], ['THIS_WEEK', 'This Week'], ['LAST_WEEK', 'Last Week'], ['THIS_MONTH', 'This Month'],
  ['LAST_MONTH', 'Last Month'], ['THIS_QUARTER', 'This Quarter'], ['LAST_QUARTER', 'Last Quarter'], ['THIS_YEAR', 'This Year'],
  ['LAST_YEAR', 'Last Year'], ['ALL_TIME', 'All Time'], ['CUSTOM', 'Custom Period'],
];

export function emptyConfig(): ReportConfig {
  const range = () => ({ min: null, max: null });
  return {
    reportType: 'TASK',
    mode: 'DEFAULT',
    scope: {
      projectIds: [], withoutProject: false, includeArchivedProjects: false, departmentIds: [], includeChildDepartments: true,
      teamIds: [], memberIds: [], unassigned: false, relation: 'ASSIGNED_TO', includePrivateTasks: false,
    },
    filters: {
      statusKeys: [], statusIds: [], priorities: [], kinds: [], labelIds: [], milestoneIds: [], taskGroupIds: [], clientIds: [],
      approvalStatuses: [], recurrenceTypes: [], creationSources: [], titleSearch: '', taskKey: '', completion: range(),
      checklist: range(), overdueDays: range(), estimatedMinutes: range(), actualMinutes: range(), hasAttachment: 'ANY',
      hasProof: 'ANY', hasDueDate: 'ANY', billable: 'ANY', archived: 'EXCLUDE', cancelled: 'INCLUDE', assignedByIds: [], createdByIds: [], overdueBuckets: [], customFields: [],
    },
    period: { preset: 'ALL_TIME', basis: 'CREATED', startDate: null, endDate: null, startTime: null, endTime: null },
    columns: [],
    output: {
      name: '', format: 'XLSX', bom: true, groupBy: 'NONE', aiInsights: false,
      pdf: { orientation: 'LANDSCAPE', detail: 'DETAILED', charts: true, statistics: true, branding: true },
    },
    sharing: { visibility: 'PRIVATE', userIds: [], roleIds: [] },
  };
}

export type Draft = Partial<Omit<ReportConfig, 'scope' | 'filters' | 'period' | 'output' | 'sharing'>> & {
  scope?: Partial<ReportConfig['scope']>;
  filters?: Partial<ReportConfig['filters']>;
  period?: Partial<ReportConfig['period']>;
  output?: Partial<ReportConfig['output']>;
  sharing?: Partial<ReportConfig['sharing']>;
};

export function withDefaults(d: Draft = {}): ReportConfig {
  const e = emptyConfig();
  return {
    ...e,
    ...d,
    scope: { ...e.scope, ...d.scope },
    filters: { ...e.filters, ...d.filters },
    period: { ...e.period, ...d.period },
    output: { ...e.output, ...d.output, pdf: { ...e.output.pdf, ...d.output?.pdf } },
    sharing: { ...e.sharing, ...d.sharing },
    columns: d.columns ?? [],
  };
}

export interface Preset { key: string; label: string; type: string; draft: Draft; hint: string }

/** Every preset is only a starting configuration of the same builder. */
export const REPORT_PRESETS: Preset[] = [
  { key: 'my-pending', label: 'My Pending Tasks', type: 'MY_TASKS', hint: 'Not finished yet', draft: { filters: { statusKeys: ['PENDING', 'IN_PROGRESS'] } } },
  { key: 'my-completed', label: 'My Completed Tasks', type: 'MY_TASKS', hint: 'Finished this month', draft: { filters: { statusKeys: ['COMPLETED'] }, period: { preset: 'THIS_MONTH', basis: 'COMPLETED' } } },
  { key: 'my-overdue', label: 'My Overdue Tasks', type: 'MY_TASKS', hint: 'Past the due date', draft: { filters: { statusKeys: ['OVERDUE'] } } },
  { key: 'assigned-today', label: "Today's Assigned Tasks", type: 'TASK', hint: 'Assigned today', draft: { period: { preset: 'TODAY', basis: 'ASSIGNED' } } },
  { key: 'weekly', label: 'Weekly Task Report', type: 'TASK', hint: 'Created this week', draft: { period: { preset: 'THIS_WEEK', basis: 'CREATED' } } },
  { key: 'monthly', label: 'Monthly Task Report', type: 'TASK', hint: 'Created this month', draft: { period: { preset: 'THIS_MONTH', basis: 'CREATED' } } },
  { key: 'department', label: 'Department Task Report', type: 'DEPARTMENT_TASK', hint: 'By department', draft: {} },
  { key: 'project', label: 'Project Task Report', type: 'PROJECT_TASK', hint: 'By project', draft: {} },
  { key: 'employee', label: 'Employee Task Report', type: 'TASK', hint: 'Choose people', draft: { period: { preset: 'THIS_MONTH', basis: 'ASSIGNED' } } },
  { key: 'approvals', label: 'Pending Approval Report', type: 'APPROVAL', hint: 'Waiting for a decision', draft: { mode: 'REQUESTS', filters: { approvalStatuses: ['PENDING', 'IN_REVIEW'] } } },
  { key: 'recurring', label: 'Recurring Task Report', type: 'RECURRING', hint: 'Generated occurrences', draft: { mode: 'OCCURRENCES' } },
  { key: 'time', label: 'Time Log Report', type: 'TIME_LOG', hint: 'Sessions this month', draft: { period: { preset: 'THIS_MONTH', basis: 'SESSION' } } },
];

export const PERSONAL_PRESETS: Preset[] = [
  { key: 'p-assigned', label: 'My Assigned Tasks', type: 'MY_TASKS', hint: '', draft: { scope: { relation: 'ASSIGNED_TO' } } },
  { key: 'p-by-me', label: 'Tasks Assigned by Me', type: 'MY_TASKS', hint: '', draft: { scope: { relation: 'ASSIGNED_BY' } } },
  { key: 'p-completed', label: 'My Completed Tasks', type: 'MY_TASKS', hint: '', draft: { filters: { statusKeys: ['COMPLETED'] }, period: { preset: 'THIS_MONTH', basis: 'COMPLETED' } } },
  { key: 'p-overdue', label: 'My Overdue Tasks', type: 'MY_TASKS', hint: '', draft: { filters: { statusKeys: ['OVERDUE'] } } },
  { key: 'p-time', label: 'My Time Logs', type: 'TIME_LOG', hint: '', draft: { scope: { memberIds: ['@me'] }, period: { preset: 'THIS_MONTH', basis: 'SESSION' } } },
  { key: 'p-approvals', label: 'My Approval Requests', type: 'APPROVAL', hint: '', draft: { mode: 'REQUESTS', scope: { memberIds: ['@me'], relation: 'CREATED_BY' } } },
  { key: 'p-recurring', label: 'My Recurring Tasks', type: 'MY_TASKS', hint: '', draft: { filters: { kinds: ['RECURRING'] } } },
  { key: 'p-private', label: 'My Private Tasks', type: 'MY_TASKS', hint: '', draft: { scope: { includePrivateTasks: true, withoutProject: true, relation: 'EITHER' } } },
];

export const availablePresets = (presets: Preset[], types: ReportTypeInfo[]): Preset[] =>
  presets.filter((p) => types.some((t) => t.key === p.type));

/**
 * Fills a starting configuration for a type. What the caller asked for comes first, then the person's preferences,
 * then the workspace defaults. The server checks the result like any other request.
 */
export function startConfig(type: ReportTypeInfo, draft: Draft, options?: FilterOptions): ReportConfig {
  const c = withDefaults({ ...draft, reportType: type.key });
  const me = options?.currentUserId;
  const s = options?.settings;
  const mine = options?.preferences ?? {};
  c.scope.memberIds = c.scope.memberIds.flatMap((id) => (id === '@me' ? (me ? [me] : []) : [id]));
  if (!draft.mode) c.mode = type.modes[0].key;
  if (!draft.period?.preset) c.period.preset = (type.personal ? mine.period : undefined) ?? s?.defaultPeriod ?? c.period.preset;
  if (!draft.period?.basis) c.period.basis = s?.defaultBasis && s.defaultBasis !== 'CREATED' ? s.defaultBasis : type.defaultBasis;
  if (!type.bases.some((b) => b.key === c.period.basis)) c.period.basis = type.defaultBasis;
  if (!draft.columns?.length) {
    const wanted = mine.columns?.length ? mine.columns : s?.defaultColumns ?? [];
    c.columns = (wanted.length && type.key === 'TASK' ? wanted : type.recommended).map((key) => ({ key, label: null }));
  }
  if (!draft.filters) {
    if (type.personal && mine.filters) c.filters = { ...c.filters, ...mine.filters };
    if (s?.includeArchived) c.filters.archived = 'INCLUDE';
    if (s && !s.includeCancelled) c.filters.cancelled = 'EXCLUDE';
  }
  if (options) {
    if (!draft.output?.format) {
      c.output.format = [mine.format, s?.defaultFormat, ...options.formats].find((f) => f && options.formats.includes(f)) ?? 'XLSX';
    }
    if (!draft.sharing && s?.defaultVisibility === 'WORKSPACE' && options.visibilities.includes('WORKSPACE') && !c.scope.includePrivateTasks && !type.personal) {
      c.sharing.visibility = 'WORKSPACE';
    }
  }
  return c;
}

/** Keeps a selection valid when the type, the mode or somebody's rights change. */
export function keepAllowedColumns(selected: ReportConfig['columns'], allowed: ColumnInfo[], recommended: string[]): ReportConfig['columns'] {
  const keys = new Set(allowed.map((c) => c.key));
  const kept = selected.filter((c) => keys.has(c.key));
  return kept.length ? kept : recommended.filter((k) => keys.has(k)).map((key) => ({ key, label: null }));
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return list;
  const next = list.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** What is wrong in one step, or null. The server checks everything again. */
export function stepError(step: number, c: ReportConfig, type?: ReportTypeInfo): string | null {
  if (step === 1 && type?.requires === 'PROJECT' && c.scope.withoutProject && !c.scope.projectIds.length) {
    return 'A project report needs at least one project.';
  }
  if (step === 3 && c.period.preset === 'CUSTOM') {
    const { startDate, endDate, startTime, endTime } = c.period;
    if (!startDate || !endDate) return 'Choose a start date and an end date.';
    if (`${startDate}T${startTime || '00:00'}` > `${endDate}T${endTime || '23:59'}`) return 'The start is after the end.';
  }
  if (step === 4 && !c.columns.length) return 'Select at least one column.';
  if (step === 5) {
    if (c.sharing.visibility === 'RESTRICTED' && !c.sharing.userIds.length && !c.sharing.roleIds.length) return 'Select at least one person or role.';
    if (c.sharing.visibility === 'DEPARTMENT' && !c.scope.departmentIds.length) return 'Select departments in step 2 first.';
    if (c.sharing.visibility === 'PROJECT' && !c.scope.projectIds.length) return 'Select projects in step 2 first.';
  }
  return null;
}

/** Private tasks force a private report. */
export function setPrivateTasks(c: ReportConfig, on: boolean): ReportConfig {
  return {
    ...c,
    scope: { ...c.scope, includePrivateTasks: on },
    sharing: on ? { visibility: 'PRIVATE', userIds: [], roleIds: [] } : c.sharing,
  };
}

const minutesOf = (s: number): string => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h.toLocaleString()}h${m ? ` ${m}m` : ''}` : m ? `${m}m` : `${s}s`;
};

/** Working time is counted in hours: a "day" of work is not 24 of them. */
export function duration(seconds: number): string {
  return `${seconds < 0 ? '-' : ''}${minutesOf(Math.abs(Math.round(seconds)))}`;
}

/** Calendar time, such as how long something is overdue. */
export function elapsed(seconds: number): string {
  const s = Math.abs(Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return `${seconds < 0 ? '-' : ''}${d ? `${d}d${h ? ` ${h}h` : ''}` : minutesOf(s)}`;
}

const CALENDAR = new Set([
  'overdue_duration', 'completion_delay', 'completion_duration', 'approval_turnaround', 'request_turnaround', 's_avgCompletion', 'avgCompletion', 'duration',
]);
export const durationOf = (key: string | undefined, seconds: number): string => (key && CALENDAR.has(key) ? elapsed(seconds) : duration(seconds));

export function formatCell(v: Cell, type: ColumnType, timezone: string, key?: string): string {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'duration':
      return typeof v === 'number' ? durationOf(key, v) : String(v);
    case 'percent':
      return `${v}%`;
    case 'number':
      return typeof v === 'number' ? v.toLocaleString() : String(v);
    case 'boolean':
      return v ? 'Yes' : 'No';
    case 'date':
    case 'datetime':
      return formatInstant(String(v), timezone, type === 'datetime');
    default:
      return String(v);
  }
}

export function formatInstant(iso: string, timezone: string, withTime = true): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

export function fileSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export const words = (s: string): string => s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const STAGES: Record<string, string> = {
  QUEUED: 'Waiting for its turn', RETRYING: 'Trying again', RESOLVING: 'Checking access', COLLECTING: 'Collecting records',
  WRITING: 'Writing records', STORING: 'Storing the file', VERIFYING: 'Checking the file',
};

export const BUCKETS: Record<string, string> = {
  LT_24H: 'Less than 24 hours', D1_3: '1–3 days', D4_7: '4–7 days', D8_14: '8–14 days', D15_30: '15–30 days', GT_30: 'More than 30 days',
};
export const STATUS_LABELS: Record<string, string> = {
  DELAYED: 'Completed late', ON_TIME: 'Completed on time', OPEN: 'Open', DUE_TODAY: 'Due today', DUE_THIS_WEEK: 'Due this week', DUE_NEXT_7_DAYS: 'Due in the next 7 days',
};
export const statusLabel = (k: string): string => STATUS_LABELS[k] ?? words(k);

/** The generated report that belongs to each live page. */
export const VIEW_REPORT: Record<InsightView, { type: string; mode?: string }> = {
  overview: { type: 'TASK' }, workload: { type: 'EMPLOYEE_SUMMARY' }, employees: { type: 'EMPLOYEE_SUMMARY' }, departments: { type: 'DEPARTMENT_SUMMARY' },
  projects: { type: 'PROJECT_SUMMARY' }, time: { type: 'TIME_LOG' }, approvals: { type: 'APPROVAL', mode: 'REQUESTS' }, recurring: { type: 'RECURRING', mode: 'OCCURRENCES' },
  deadlines: { type: 'OVERDUE' }, mine: { type: 'MY_TASKS' },
};
export const VIEW_LABELS: Record<InsightView, string> = {
  overview: 'Overview', workload: 'Team Workload', mine: 'My Tasks Report', employees: 'Employees', departments: 'Departments', projects: 'Projects', time: 'Time logs',
  approvals: 'Approvals', recurring: 'Recurring & until done', deadlines: 'Deadlines',
};

/** Filters of a page as the start of a report, so the report holds what the page shows. */
export function reportFromView(view: InsightView, c: ReportConfig, types: ReportTypeInfo[]): { type: string; draft: Draft } | null {
  const target = VIEW_REPORT[view];
  const t = types.find((x) => x.key === target.type);
  if (!t) return null;
  return {
    type: t.key,
    draft: {
      mode: target.mode ?? t.modes[0].key,
      scope: { ...c.scope, relation: view === 'mine' ? 'ASSIGNED_TO' : c.scope.relation },
      filters: c.filters,
      period: { ...c.period, basis: t.bases.some((b) => b.key === c.period.basis) ? c.period.basis : t.defaultBasis },
    },
  };
}

const DRILL_STATUS = new Set(['COMPLETED', 'PENDING', 'IN_PROGRESS', 'OVERDUE', 'DELAYED', 'ON_TIME', 'OPEN', 'DUE_TODAY', 'DUE_THIS_WEEK', 'DUE_NEXT_7_DAYS', 'AWAITING_APPROVAL', 'REJECTED', 'REOPENED', 'CANCELLED']);

/** A clicked figure as report filters, or null when the filters already in use cannot express it exactly. */
export function draftFromDrill(view: InsightView, c: ReportConfig, d: Drill): Draft | null {
  if (view === 'time' || view === 'approvals' || view === 'recurring') return null;
  if (d.from || d.milestoneId || d.dateOf || d.projectId === 'none' || d.departmentId === 'none') return null;
  const filters = { ...c.filters };
  const scope = { ...c.scope };
  const free = !filters.statusKeys.length && !filters.statusIds.length;
  if (d.metric && d.metric !== 'ALL') {
    if (DRILL_STATUS.has(d.metric)) {
      if (!free) return null;
      filters.statusKeys = [d.metric];
    } else if (d.metric === 'NO_DUE_DATE') filters.hasDueDate = 'NO';
    else if (d.metric === 'RECURRING' && !filters.kinds.length) filters.kinds = ['RECURRING'];
    else if (d.metric === 'UNASSIGNED' && !scope.memberIds.length) scope.unassigned = true;
    else if (d.metric === 'APPROVAL_REQUIRED' && !filters.kinds.length) filters.kinds = ['APPROVAL_REQUIRED'];
    else if (d.metric === 'PRIVATE') return { mode: 'DEFAULT', scope: { includePrivateTasks: true, withoutProject: true, relation: 'ANY' } };
    else return null;
  }
  if (d.statusId) { if (!free) return null; filters.statusIds = [d.statusId]; }
  if (d.priority) { if (filters.priorities.length) return null; filters.priorities = [d.priority]; }
  if (d.bucket) filters.overdueBuckets = [d.bucket];
  if (d.approvalStatus) filters.approvalStatuses = [d.approvalStatus];
  if (d.employeeId) { if (scope.memberIds.length > 1) return null; scope.memberIds = [d.employeeId]; scope.relation = 'ASSIGNED_TO'; }
  if (d.projectId) { if (scope.projectIds.length > 1) return null; scope.projectIds = [d.projectId]; }
  if (d.departmentId) { if (scope.departmentIds.length > 1) return null; scope.departmentIds = [d.departmentId]; scope.includeChildDepartments = false; }
  scope.relation = view === 'mine' ? (d.relation ?? 'ANY') : scope.relation;
  return { mode: 'DEFAULT', scope, filters, period: c.period };
}

/** Says what was clicked, as the heading of the list. */
export function drillTitle(d: Drill, label?: string): string {
  return label || [d.metric && d.metric !== 'ALL' ? statusLabel(d.metric) : '', d.priority ? words(d.priority) : '', d.bucket ? BUCKETS[d.bucket] : ''].filter(Boolean).join(', ') || 'Tasks';
}

export function metricText(m: { key?: string; value: number | null; type: string }): string {
  if (m.value === null) return 'Not available';
  return m.type === 'percent' ? `${m.value}%` : m.type === 'duration' ? durationOf(m.key, m.value) : m.value.toLocaleString();
}

export interface FilterChip { label: string; clear: (c: ReportConfig) => ReportConfig }

/** One chip per active filter of the filter step. */
export function filterChips(c: ReportConfig, o?: FilterOptions): FilterChip[] {
  const f = c.filters;
  const e = emptyConfig().filters;
  const chips: FilterChip[] = [];
  const reset = (key: keyof ReportConfig['filters']) => (x: ReportConfig): ReportConfig => ({ ...x, filters: { ...x.filters, [key]: e[key] } });
  const names = (ids: string[], list?: Array<{ id: string; name: string }>) =>
    ids.map((id) => list?.find((x) => x.id === id)?.name).filter(Boolean).slice(0, 3).join(', ') + (ids.length > 3 ? ` +${ids.length - 3}` : '');
  const lists: Array<[keyof ReportConfig['filters'], string, string]> = [
    ['statusKeys', 'Status', f.statusKeys.map(words).join(', ')], ['statusIds', 'Status', names(f.statusIds, o?.statuses)],
    ['priorities', 'Priority', f.priorities.map(words).join(', ')], ['kinds', 'Task type', f.kinds.map(words).join(', ')],
    ['labelIds', 'Tags', names(f.labelIds, o?.labels)], ['milestoneIds', 'Milestones', names(f.milestoneIds, o?.milestones)],
    ['taskGroupIds', 'Task groups', names(f.taskGroupIds, o?.taskGroups)], ['clientIds', 'Clients', names(f.clientIds, o?.clients)],
    ['approvalStatuses', 'Approval', f.approvalStatuses.map(words).join(', ')],
    ['recurrenceTypes', 'Recurrence', f.recurrenceTypes.map(words).join(', ')],
    ['creationSources', 'Created from', f.creationSources.map(words).join(', ')],
    ['customFields', 'Custom fields', String(f.customFields.length || '')],
  ];
  for (const [key, label, value] of lists) if ((f[key] as unknown[]).length) chips.push({ label: `${label}: ${value}`, clear: reset(key) });
  for (const [key, label] of [['titleSearch', 'Title'], ['taskKey', 'Task ID']] as const) {
    if (f[key]) chips.push({ label: `${label}: ${f[key]}`, clear: reset(key) });
  }
  for (const [key, label] of [['completion', 'Completion %'], ['checklist', 'Checklist %'], ['overdueDays', 'Overdue days'], ['estimatedMinutes', 'Estimated min'], ['actualMinutes', 'Actual min']] as const) {
    const r = f[key];
    if (r.min !== null || r.max !== null) chips.push({ label: `${label}: ${r.min ?? 'any'} to ${r.max ?? 'any'}`, clear: reset(key) });
  }
  for (const [key, label] of [['hasAttachment', 'Attachments'], ['hasProof', 'Proof'], ['hasDueDate', 'Due date'], ['billable', 'Billable']] as const) {
    if (f[key] !== 'ANY') chips.push({ label: `${label}: ${words(f[key])}`, clear: reset(key) });
  }
  if (f.cancelled === 'EXCLUDE') chips.push({ label: 'Without cancelled', clear: reset('cancelled') });
  for (const [key, label] of [['assignedByIds', 'Assigned by'], ['createdByIds', 'Created by']] as const) {
    if (f[key].length) {
      chips.push({ label: `${label}: ${names(f[key], o?.members.map((m) => ({ id: m.id, name: m.name || 'Member' })))}`, clear: reset(key) });
    }
  }
  if (f.overdueBuckets.length) chips.push({ label: `Overdue by: ${f.overdueBuckets.map((b) => BUCKETS[b]).join(', ')}`, clear: reset('overdueBuckets') });
  if (f.archived !== 'EXCLUDE') chips.push({ label: `Archived: ${words(f.archived)}`, clear: reset('archived') });
  return chips;
}
