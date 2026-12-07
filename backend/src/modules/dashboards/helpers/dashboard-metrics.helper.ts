export type DashboardDateRangePreset =
  | 'TODAY'
  | 'YESTERDAY'
  | 'THIS_WEEK'
  | 'LAST_WEEK'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'THIS_QUARTER'
  | 'LAST_QUARTER'
  | 'THIS_YEAR'
  | 'LAST_YEAR'
  | 'ALL'
  | 'CUSTOM';

export interface WorkspaceTimeBoundaries {
  timezone: string;
  todayKey: string;
  startOfTodayUtc: Date;
  endOfTodayUtc: Date;
  startOfWeekUtc: Date;
  startOfMonthUtc: Date;
  filterStartUtc: Date | null;
  filterEndUtc: Date | null;
  dateRangeApplied: DashboardDateRangePreset;
  localHour: number;
  localMinute: number;
}

export interface StandardizedTaskMetrics {
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  notStartedTasks: number;
  inProgressTasks: number;
  cancelledTasks: number;
  overdueTasks: number;
  dueTodayTasks: number;
  upcomingTasks: number;
  unassignedTasks: number;
  recurringTasks: number;
  awaitingApprovalTasks: number;
  returnedTasks: number;
  completedWithDue: number;
  onTimeCompleted: number;
  delayedCompleted: number;
  weeklyCompleted: number;
  monthlyCompleted: number;
  completionRate: number | null;
  onTimeCompletionRate: number | null;
  checklistCompletionRate: number | null;
  statusDistribution: Array<{ key: string; label: string; count: number; color: string }>;
  priorityBreakdown: Array<{ key: string; label: string; count: number; color: string }>;
  completionTrend: Array<{ date: string; created: number; completed: number }>;
  upcomingDeadlines: Array<{ bucket: string; label: string; count: number }>;
}

export type ProjectHealthState = 'COMPLETED' | 'ON_HOLD' | 'DELAYED' | 'AT_RISK' | 'ON_TRACK';

/**
 * Resolves exact UTC boundaries corresponding to calendar days in the given workspace IANA timezone.
 */
export function resolveWorkspaceTimeBoundaries(
  timezoneInput?: string | null,
  referenceDate: Date = new Date(),
  dateRange: DashboardDateRangePreset = 'THIS_MONTH',
  customStart?: string | null,
  customEnd?: string | null,
): WorkspaceTimeBoundaries {
  let timezone = timezoneInput || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(referenceDate);
  } catch {
    timezone = 'UTC';
  }

  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = fmt.formatToParts(referenceDate);
  const getNum = (type: Intl.DateTimeFormatPartTypes) => {
    const val = parts.find((p) => p.type === type)?.value || '0';
    return parseInt(val, 10);
  };

  const year = getNum('year');
  const month = getNum('month');
  const day = getNum('day');
  const hour = getNum('hour') % 24;
  const minute = getNum('minute');
  const second = getNum('second');

  const todayKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // Offset between local wall-clock in timezone and reference UTC epoch
  const localAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetMs = localAsUtcMs - referenceDate.getTime();

  const startOfTodayUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMs);
  const endOfTodayUtc = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - offsetMs);

  // Start of week (Monday) in local calendar
  const localMidnight = new Date(Date.UTC(year, month - 1, day));
  const dow = localMidnight.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const startOfWeekUtc = new Date(startOfTodayUtc.getTime() + diffToMon * 86400_000);
  const startOfMonthUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - offsetMs);

  const quarterStartMonth = Math.floor((month - 1) / 3) * 3;
  const startOfQuarterUtc = new Date(Date.UTC(year, quarterStartMonth, 1, 0, 0, 0, 0) - offsetMs);
  const startOfYearUtc = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0) - offsetMs);

  let filterStartUtc: Date | null = null;
  let filterEndUtc: Date | null = null;
  const preset = (dateRange || 'THIS_MONTH').toUpperCase() as DashboardDateRangePreset;

  switch (preset) {
    case 'TODAY':
      filterStartUtc = startOfTodayUtc;
      filterEndUtc = endOfTodayUtc;
      break;
    case 'YESTERDAY':
      filterStartUtc = new Date(startOfTodayUtc.getTime() - 86400_000);
      filterEndUtc = new Date(endOfTodayUtc.getTime() - 86400_000);
      break;
    case 'THIS_WEEK':
      filterStartUtc = startOfWeekUtc;
      filterEndUtc = new Date(startOfWeekUtc.getTime() + 7 * 86400_000 - 1);
      break;
    case 'LAST_WEEK':
      filterStartUtc = new Date(startOfWeekUtc.getTime() - 7 * 86400_000);
      filterEndUtc = new Date(startOfWeekUtc.getTime() - 1);
      break;
    case 'THIS_MONTH':
      filterStartUtc = startOfMonthUtc;
      filterEndUtc = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - offsetMs - 1);
      break;
    case 'LAST_MONTH': {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonthIdx = month === 1 ? 11 : month - 2;
      filterStartUtc = new Date(Date.UTC(prevYear, prevMonthIdx, 1, 0, 0, 0, 0) - offsetMs);
      filterEndUtc = new Date(startOfMonthUtc.getTime() - 1);
      break;
    }
    case 'THIS_QUARTER': {
      filterStartUtc = startOfQuarterUtc;
      filterEndUtc = new Date(Date.UTC(year, quarterStartMonth + 3, 1, 0, 0, 0, 0) - offsetMs - 1);
      break;
    }
    case 'LAST_QUARTER': {
      const prevQMonth = quarterStartMonth - 3;
      const qYear = prevQMonth < 0 ? year - 1 : year;
      const qMonthNorm = prevQMonth < 0 ? prevQMonth + 12 : prevQMonth;
      filterStartUtc = new Date(Date.UTC(qYear, qMonthNorm, 1, 0, 0, 0, 0) - offsetMs);
      filterEndUtc = new Date(startOfQuarterUtc.getTime() - 1);
      break;
    }
    case 'THIS_YEAR':
      filterStartUtc = startOfYearUtc;
      filterEndUtc = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0, 0) - offsetMs - 1);
      break;
    case 'LAST_YEAR':
      filterStartUtc = new Date(Date.UTC(year - 1, 0, 1, 0, 0, 0, 0) - offsetMs);
      filterEndUtc = new Date(startOfYearUtc.getTime() - 1);
      break;
    case 'CUSTOM': {
      if (customStart) {
        const s = new Date(customStart);
        if (!Number.isNaN(s.getTime())) filterStartUtc = s;
      }
      if (customEnd) {
        const e = new Date(customEnd);
        if (!Number.isNaN(e.getTime())) {
          // Include entire end date if caller supplied YYYY-MM-DD
          if (/^\d{4}-\d{2}-\d{2}$/.test(customEnd)) {
            e.setUTCHours(23, 59, 59, 999);
          }
          filterEndUtc = e;
        }
      }
      break;
    }
    case 'ALL':
    default:
      filterStartUtc = null;
      filterEndUtc = null;
      break;
  }

  return {
    timezone,
    todayKey,
    startOfTodayUtc,
    endOfTodayUtc,
    startOfWeekUtc,
    startOfMonthUtc,
    filterStartUtc,
    filterEndUtc,
    dateRangeApplied: preset,
    localHour: hour,
    localMinute: minute,
  };
}

export interface GlobalDashboardTaskFilterInput {
  departmentId?: string;
  projectId?: string;
  employeeId?: string;
  clientId?: string;
  status?: string;
  priority?: string;
  approvalStatus?: string;
  tag?: string;
  search?: string;
}

/**
 * Applies validated global dashboard filters consistently across tasks so widget metrics,
 * charts, and drill-downs always reflect identical filtering semantics.
 */
export function applyGlobalFiltersToTasks(
  tasks: any[],
  filters: GlobalDashboardTaskFilterInput,
  boundaries?: WorkspaceTimeBoundaries,
): any[] {
  const deduped = deduplicateById(tasks || []);
  const startMs = boundaries?.filterStartUtc ? boundaries.filterStartUtc.getTime() : null;
  const endMs = boundaries?.filterEndUtc ? boundaries.filterEndUtc.getTime() : null;
  const searchLower = filters.search ? filters.search.trim().toLowerCase() : null;
  const statusUpper = filters.status ? filters.status.trim().toUpperCase() : null;
  const prioUpper = filters.priority ? filters.priority.trim().toUpperCase() : null;
  const apprUpper = filters.approvalStatus ? filters.approvalStatus.trim().toUpperCase() : null;
  const tagLower = filters.tag ? filters.tag.trim().toLowerCase() : null;

  return deduped.filter((t) => {
    if (filters.departmentId && t.departmentId !== filters.departmentId) {
      const deptMatch = (t.departments || []).some((d: any) => d.departmentId === filters.departmentId);
      if (!deptMatch) return false;
    }
    if (filters.projectId && t.projectId !== filters.projectId) return false;
    if (filters.employeeId) {
      const matchesAssignee =
        t.primaryAssigneeId === filters.employeeId ||
        t.ownerId === filters.employeeId ||
        (t.assignments || []).some((a: any) => a.userId === filters.employeeId);
      if (!matchesAssignee) return false;
    }
    if (filters.clientId && t.requestedByClientId !== filters.clientId) {
      const projClients = t.project?.projectClients || [];
      if (!projClients.some((pc: any) => pc.clientId === filters.clientId)) return false;
    }
    if (statusUpper) {
      const cat = (t.status?.category || '').toUpperCase();
      const sName = (t.status?.name || '').toUpperCase();
      if (t.statusId !== filters.status && cat !== statusUpper && sName !== statusUpper) {
        return false;
      }
    }
    if (prioUpper && (t.priority || 'NONE').toUpperCase() !== prioUpper) return false;
    if (apprUpper && (t.approvalStatus || 'NONE').toUpperCase() !== apprUpper) return false;
    if (tagLower) {
      const taskTags = (t.labels || []).map((l: any) => String(l.label?.name || l.name || '').toLowerCase());
      if (!taskTags.includes(tagLower)) return false;
    }
    if (searchLower) {
      const haystack = `${t.taskKey || ''} ${t.title || ''}`.toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }
    if (startMs !== null || endMs !== null) {
      // Match tasks active or scheduled or completed or created inside the selected reporting window
      const refDate = t.dueDate || t.completedAt || t.createdAt || t.updatedAt;
      if (refDate) {
        const refMs = new Date(refDate).getTime();
        if (startMs !== null && refMs < startMs) return false;
        if (endMs !== null && refMs > endMs) return false;
      }
    }
    return true;
  });
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Deduplicates task records by task ID so multi-assignee or multi-department joins never inflate counts.
 */
export function deduplicateById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Map<string, T>();
  for (const row of rows || []) {
    if (row && row.id && !seen.has(row.id)) {
      seen.set(row.id, row);
    }
  }
  return Array.from(seen.values());
}

/**
 * Formats a Date into YYYY-MM-DD inside the specified workspace timezone.
 */
export function formatDateKeyInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Computes standardized metrics matching ATMP business rules.
 * Never returns 100% completion on empty datasets (returns null instead).
 */
export function computeStandardizedTaskMetrics(
  rawTasks: any[],
  boundaries: WorkspaceTimeBoundaries,
  now: Date = new Date(),
  trendDays = 14,
): StandardizedTaskMetrics {
  const uniqueActiveRows = deduplicateById(
    (rawTasks || []).filter((t) => !t.deletedAt && !t.isArchived),
  );

  let cancelledTasks = 0;
  const eligibleTasks: any[] = [];
  for (const t of uniqueActiveRows) {
    const cat = (t.status?.category || '').toUpperCase();
    if (cat === 'CANCELLED') {
      cancelledTasks++;
    } else {
      eligibleTasks.push(t);
    }
  }

  let completedTasks = 0;
  let notStartedTasks = 0;
  let inProgressTasks = 0;
  let overdueTasks = 0;
  let dueTodayTasks = 0;
  let upcomingTasks = 0;
  let unassignedTasks = 0;
  let recurringTasks = 0;
  let awaitingApprovalTasks = 0;
  let returnedTasks = 0;
  let completedWithDue = 0;
  let onTimeCompleted = 0;
  let delayedCompleted = 0;
  let weeklyCompleted = 0;
  let monthlyCompleted = 0;

  let totalChecklistItems = 0;
  let completedChecklistItems = 0;

  const prioCounts: Record<string, number> = {
    URGENT: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    NONE: 0,
  };

  let dueNext3Days = 0;
  let dueNext7Days = 0;
  let dueLater = 0;
  const in3DaysMs = boundaries.endOfTodayUtc.getTime() + 3 * 86400_000;
  const in7DaysMs = boundaries.endOfTodayUtc.getTime() + 7 * 86400_000;

  const trendMap = new Map<string, { date: string; created: number; completed: number }>();
  for (let i = trendDays - 1; i >= 0; i--) {
    const d = new Date(boundaries.startOfTodayUtc.getTime() - i * 86400_000);
    const key = formatDateKeyInTimezone(d, boundaries.timezone);
    trendMap.set(key, { date: key, created: 0, completed: 0 });
  }

  for (const t of eligibleTasks) {
    const cat = (t.status?.category || 'NOT_STARTED').toUpperCase();
    const prio = (t.priority || 'NONE').toUpperCase();
    if (prioCounts[prio] !== undefined) prioCounts[prio]++;
    else prioCounts.NONE++;

    if (t.recurrenceSeriesId || t.isRecurrenceOccurrence) recurringTasks++;

    const apprStatus = (t.approvalStatus || '').toUpperCase();
    const hasPendingReq = (t.approvalRequests || []).some(
      (r: any) => r.status === 'PENDING' || r.status === 'IN_REVIEW',
    );
    if (['PENDING', 'IN_REVIEW', 'SUBMITTED'].includes(apprStatus) || hasPendingReq) {
      awaitingApprovalTasks++;
    }
    if (['CHANGES_REQUESTED', 'REJECTED'].includes(apprStatus)) {
      returnedTasks++;
    }

    const assignees = t.assignments || t.assignees || [];
    if (assignees.length === 0 && !t.primaryAssigneeId) {
      unassignedTasks++;
    }

    if (t.createdAt) {
      const ck = formatDateKeyInTimezone(new Date(t.createdAt), boundaries.timezone);
      const bucket = trendMap.get(ck);
      if (bucket) bucket.created++;
    }

    for (const cl of t.checklists || []) {
      for (const item of cl.items || []) {
        totalChecklistItems++;
        if (item.isCompleted) completedChecklistItems++;
      }
    }

    if (cat === 'DONE') {
      completedTasks++;
      if (t.completedAt) {
        const compDate = new Date(t.completedAt);
        const compMs = compDate.getTime();
        if (compMs >= boundaries.startOfWeekUtc.getTime()) weeklyCompleted++;
        if (compMs >= boundaries.startOfMonthUtc.getTime()) monthlyCompleted++;
        const dk = formatDateKeyInTimezone(compDate, boundaries.timezone);
        const bucket = trendMap.get(dk);
        if (bucket) bucket.completed++;
      }
      if (t.dueDate && t.completedAt) {
        completedWithDue++;
        if (new Date(t.completedAt).getTime() <= new Date(t.dueDate).getTime()) {
          onTimeCompleted++;
        } else {
          delayedCompleted++;
        }
      }
    } else {
      if (cat === 'ACTIVE') inProgressTasks++;
      else notStartedTasks++;

      if (t.dueDate) {
        const dueMs = new Date(t.dueDate).getTime();
        if (dueMs < now.getTime()) {
          overdueTasks++;
        }
        if (
          dueMs >= boundaries.startOfTodayUtc.getTime() &&
          dueMs <= boundaries.endOfTodayUtc.getTime()
        ) {
          dueTodayTasks++;
        } else if (dueMs > boundaries.endOfTodayUtc.getTime()) {
          upcomingTasks++;
          if (dueMs <= in3DaysMs) dueNext3Days++;
          else if (dueMs <= in7DaysMs) dueNext7Days++;
          else dueLater++;
        }
      }
    }
  }

  const totalTasks = eligibleTasks.length;
  const pendingTasks = notStartedTasks + inProgressTasks;

  const completionRate = totalTasks > 0 ? round1((completedTasks / totalTasks) * 100) : null;
  const onTimeCompletionRate =
    completedWithDue > 0 ? round1((onTimeCompleted / completedWithDue) * 100) : null;
  const checklistCompletionRate =
    totalChecklistItems > 0 ? round1((completedChecklistItems / totalChecklistItems) * 100) : null;

  return {
    totalTasks,
    completedTasks,
    pendingTasks,
    notStartedTasks,
    inProgressTasks,
    cancelledTasks,
    overdueTasks,
    dueTodayTasks,
    upcomingTasks,
    unassignedTasks,
    recurringTasks,
    awaitingApprovalTasks,
    returnedTasks,
    completedWithDue,
    onTimeCompleted,
    delayedCompleted,
    weeklyCompleted,
    monthlyCompleted,
    completionRate,
    onTimeCompletionRate,
    checklistCompletionRate,
    statusDistribution: [
      { key: 'NOT_STARTED', label: 'To Do', count: notStartedTasks, color: '#64748b' },
      { key: 'ACTIVE', label: 'In Progress', count: inProgressTasks, color: '#6366f1' },
      { key: 'DONE', label: 'Completed', count: completedTasks, color: '#10b981' },
      { key: 'CANCELLED', label: 'Cancelled', count: cancelledTasks, color: '#94a3b8' },
    ],
    priorityBreakdown: [
      { key: 'URGENT', label: 'Urgent', count: prioCounts.URGENT, color: '#ef4444' },
      { key: 'HIGH', label: 'High', count: prioCounts.HIGH, color: '#f97316' },
      { key: 'MEDIUM', label: 'Medium', count: prioCounts.MEDIUM, color: '#3b82f6' },
      { key: 'LOW', label: 'Low', count: prioCounts.LOW, color: '#10b981' },
      { key: 'NONE', label: 'None', count: prioCounts.NONE, color: '#94a3b8' },
    ],
    completionTrend: Array.from(trendMap.values()),
    upcomingDeadlines: [
      { bucket: 'OVERDUE', label: 'Overdue', count: overdueTasks },
      { bucket: 'TODAY', label: 'Due Today', count: dueTodayTasks },
      { bucket: 'NEXT_3_DAYS', label: 'Next 3 Days', count: dueNext3Days },
      { bucket: 'NEXT_7_DAYS', label: 'Next 7 Days', count: dueNext7Days },
      { bucket: 'LATER', label: 'Later', count: dueLater },
    ],
  };
}

/**
 * Deterministic Project Health classification (never arbitrary or random).
 */
export function computeProjectHealth(
  project: { status?: string; progress?: number; dueDate?: Date | string | null },
  stats: { overdueTasks: number; totalTasks: number },
  now: Date = new Date(),
): ProjectHealthState {
  const status = (project.status || 'ACTIVE').toUpperCase();
  if (status === 'COMPLETED' || (project.progress || 0) >= 100) return 'COMPLETED';
  if (status === 'ON_HOLD') return 'ON_HOLD';

  const dueMs = project.dueDate ? new Date(project.dueDate).getTime() : null;
  if (dueMs && dueMs < now.getTime()) return 'DELAYED';
  if (stats.overdueTasks > 0) return 'AT_RISK';
  if (dueMs && dueMs - now.getTime() <= 3 * 86400_000 && (project.progress || 0) < 75) {
    return 'AT_RISK';
  }
  return 'ON_TRACK';
}

/**
 * Deterministic Today's Focus scoring using real task attributes (never misrepresented as AI).
 */
export function scoreFocusTask(
  task: any,
  boundaries: WorkspaceTimeBoundaries,
  now: Date = new Date(),
): { score: number; reason: string } {
  let score = 0;
  let reason = 'Scheduled work';
  const appr = (task.approvalStatus || '').toUpperCase();
  const prio = (task.priority || '').toUpperCase();
  const dueMs = task.dueDate ? new Date(task.dueDate).getTime() : null;

  if (appr === 'CHANGES_REQUESTED' || appr === 'REJECTED') {
    score += 120;
    reason = 'Returned for corrections';
  } else if (dueMs && dueMs < now.getTime()) {
    score += 100;
    reason = 'Overdue deadline';
  } else if (
    dueMs &&
    dueMs >= boundaries.startOfTodayUtc.getTime() &&
    dueMs <= boundaries.endOfTodayUtc.getTime()
  ) {
    score += 75;
    reason = 'Due today';
  } else if (dueMs && dueMs <= boundaries.endOfTodayUtc.getTime() + 2 * 86400_000) {
    score += 45;
    reason = 'Upcoming deadline';
  }

  if (prio === 'URGENT') {
    score += 40;
    if (reason === 'Scheduled work') reason = 'Urgent priority';
  } else if (prio === 'HIGH') {
    score += 25;
    if (reason === 'Scheduled work') reason = 'High priority';
  } else if (prio === 'MEDIUM') {
    score += 10;
  }

  if ((task.status?.category || '').toUpperCase() === 'ACTIVE') {
    score += 15;
    if (reason === 'Scheduled work') reason = 'Currently in progress';
  }

  return { score, reason };
}

export interface ComputedAttendanceSummary {
  totalEmployees: number;
  presentToday: number;
  lateArrivals: number;
  onLeave: number;
  checkedIn: number;
  checkedOut: number;
  notCheckedIn: number;
  absentToday: number;
  totalWorkMinutesToday: number;
  overtimeMinutesToday: number;
  rows: Array<{
    employeeId: string;
    userId: string;
    fullName: string;
    designation: string | null;
    departmentName: string | null;
    todayStatus: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    workMinutes: number;
    hasException: boolean;
  }>;
}

/**
 * Computes HR Attendance overview respecting work schedule start/end rules:
 * active employees who haven't checked in before shift end are NOT marked absent.
 */
export function computeAttendanceSummary(params: {
  employees: any[];
  todayRecords: any[];
  approvedLeavesToday: any[];
  workEndTime?: string | null;
  standardWorkMinutes?: number;
  boundaries: WorkspaceTimeBoundaries;
}): ComputedAttendanceSummary {
  const { employees, todayRecords, approvedLeavesToday, workEndTime, standardWorkMinutes = 480, boundaries } =
    params;

  const recByEmployee = new Map<string, any>();
  const recByUser = new Map<string, any>();
  for (const r of todayRecords || []) {
    if (r?.employeeId && !recByEmployee.has(r.employeeId)) recByEmployee.set(r.employeeId, r);
    if (r?.userId && !recByUser.has(r.userId)) recByUser.set(r.userId, r);
  }
  const leaveByEmployee = new Set<string>(
    (approvedLeavesToday || []).map((l) => l?.employeeId).filter(Boolean),
  );
  const leaveByUser = new Set<string>(
    (approvedLeavesToday || []).map((l) => l?.userId).filter(Boolean),
  );

  // Determine whether shift end has passed in workspace timezone
  let shiftHasEnded = false;
  if (workEndTime && workEndTime.includes(':')) {
    const [eh, em] = workEndTime.split(':').map((n) => parseInt(n, 10));
    if (!Number.isNaN(eh) && !Number.isNaN(em)) {
      shiftHasEnded =
        boundaries.localHour > eh || (boundaries.localHour === eh && boundaries.localMinute > em);
    }
  }

  let presentToday = 0;
  let lateArrivals = 0;
  let onLeave = 0;
  let checkedIn = 0;
  let checkedOut = 0;
  let notCheckedIn = 0;
  let absentToday = 0;
  let totalWorkMinutesToday = 0;
  let overtimeMinutesToday = 0;

  const rows: ComputedAttendanceSummary['rows'] = [];

  for (const emp of employees || []) {
    const rec =
      (emp?.id ? recByEmployee.get(emp.id) : undefined) ||
      (emp?.userId ? recByUser.get(emp.userId) : undefined);
    const hasLeave =
      (emp?.id ? leaveByEmployee.has(emp.id) : false) ||
      (emp?.userId ? leaveByUser.has(emp.userId) : false);
    let todayStatus = 'PENDING_CHECK_IN';

    if (rec) {
      todayStatus = (rec.status || 'PRESENT').toUpperCase();
      if (rec.checkInAt) checkedIn++;
      if (rec.checkOutAt) checkedOut++;
      if (todayStatus === 'LATE') {
        lateArrivals++;
        presentToday++;
      } else if (todayStatus === 'PRESENT' || todayStatus === 'HALF_DAY' || todayStatus === 'REMOTE') {
        presentToday++;
      } else if (todayStatus === 'ON_LEAVE') {
        onLeave++;
      } else if (todayStatus === 'ABSENT') {
        absentToday++;
      }
      const wm = Number(rec.workMinutes || 0);
      totalWorkMinutesToday += wm;
      if (wm > standardWorkMinutes) {
        overtimeMinutesToday += wm - standardWorkMinutes;
      }
    } else if (hasLeave) {
      todayStatus = 'ON_LEAVE';
      onLeave++;
    } else if (shiftHasEnded) {
      todayStatus = 'ABSENT';
      absentToday++;
    } else {
      todayStatus = 'PENDING_CHECK_IN';
      notCheckedIn++;
    }

    rows.push({
      employeeId: emp.id,
      userId: emp.userId,
      fullName: emp.fullName || emp.user?.displayName || 'Employee',
      designation: emp.designation || null,
      departmentName: emp.department?.name || null,
      todayStatus,
      checkInAt: rec?.checkInAt ? new Date(rec.checkInAt).toISOString() : null,
      checkOutAt: rec?.checkOutAt ? new Date(rec.checkOutAt).toISOString() : null,
      workMinutes: Number(rec?.workMinutes || 0),
      hasException:
        todayStatus === 'LATE' ||
        todayStatus === 'ABSENT' ||
        rec?.discrepancyStatus === 'OPEN' ||
        Boolean(rec?.checkInAt && !rec?.checkOutAt && shiftHasEnded),
    });
  }

  return {
    totalEmployees: (employees || []).length,
    presentToday,
    lateArrivals,
    onLeave,
    checkedIn,
    checkedOut,
    notCheckedIn,
    absentToday,
    totalWorkMinutesToday,
    overtimeMinutesToday,
    rows,
  };
}

/**
 * Overdue and due-today describe the work as it stands now, so the period filter does not apply to them:
 * a task that fell overdue last month is still overdue. Every other filter (project, department, person,
 * status, priority, search) still does.
 */
export function withCurrentDueCounts(
  metrics: StandardizedTaskMetrics,
  rawTasks: any[],
  filters: GlobalDashboardTaskFilterInput,
  boundaries: WorkspaceTimeBoundaries,
  referenceDate: Date = new Date(),
): StandardizedTaskMetrics {
  const now = computeStandardizedTaskMetrics(applyGlobalFiltersToTasks(rawTasks, filters), boundaries, referenceDate);
  return { ...metrics, overdueTasks: now.overdueTasks, dueTodayTasks: now.dueTodayTasks };
}

