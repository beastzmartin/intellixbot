/**
 * Data retention policy (DEC-344). Pure functions only, so the rules are easy to test.
 *
 * Categories:
 *  ATTENDANCE           daily attendance rows (+ selfie files) older than N months → monthly summary kept,
 *                       rows exported to admins, then deleted. Months with an unfinished payroll run are skipped.
 *  TASK_TRASH           tasks in the trash (deletedAt) for more than N months → exported, then deleted.
 *  TASK_ACTIVITY        task activity log entries older than N months → exported, then deleted.
 *  COMPLETED_TASKS      tasks completed more than N months ago → ARCHIVED only (owner decision 2026-12-10), never deleted.
 *  NOTIFICATIONS        notifications, finished deliveries and published outbox events older than 90 days →
 *                       deleted without export (operational data). Platform-wide, not per workspace.
 * Not touched here: open tasks, leave, payroll/payslips/HRMS documents (DEC-231), location data (own job), audit logs.
 */
export type RetentionCategory = 'ATTENDANCE' | 'TASK_TRASH' | 'TASK_ACTIVITY' | 'COMPLETED_TASKS';

export interface RetentionMonths {
  attendanceMonths: number;
  taskTrashMonths: number;
  activityMonths: number;
  completedTaskArchiveMonths: number;
}

export const PLATFORM_DEFAULTS: RetentionMonths = {
  attendanceMonths: 12,
  taskTrashMonths: 12,
  activityMonths: 12,
  completedTaskArchiveMonths: 12,
};

export const NOTIFICATION_RETENTION_DAYS = 90;
/** Days between the notice e-mail (with the export) and the deletion. */
export const NOTICE_DAYS = 14;
/** How long retention export packages stay downloadable (attendance registers: 3 years). */
export const RETENTION_EXPORT_KEEP_MONTHS = 36;
/** How long an "Export now" package stays downloadable. */
export const ON_DEMAND_EXPORT_KEEP_DAYS = 30;
/** One "Export now" per workspace per this many hours. */
export const ON_DEMAND_EXPORT_COOLDOWN_HOURS = 24;
/** The monthly run starts on the 1st at 03:00 IST. */
export const RUN_HOUR_IST = 3;
export const MAX_OVERRIDE_MONTHS = 120;

/** Payroll statuses after which a month's attendance is settled and may be removed. */
export const SETTLED_PAYROLL_STATUSES = ['LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'];

export type RetentionMode = 'REPORT' | 'APPLY';

const IST_OFFSET_MS = 330 * 60 * 1000;

export function istYearMonth(at: Date): { year: number; month: number } {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return { year: ist.getUTCFullYear(), month: ist.getUTCMonth() + 1 };
}

export function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function cycleKeyFor(at: Date): string {
  const { year, month } = istYearMonth(at);
  return monthKey(year, month);
}

/** Midnight IST on the 1st of the month `monthsBack` months before the IST month of `at`, as a UTC instant. */
export function istMonthStart(at: Date, monthsBack: number): Date {
  const { year, month } = istYearMonth(at);
  const idx = year * 12 + (month - 1) - monthsBack;
  const y = Math.floor(idx / 12);
  const m = idx % 12;
  return new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS);
}

/**
 * Attendance `date` is stored as the local calendar day at 00:00 UTC, so its cutoff is the calendar date
 * (YYYY-MM-01 at 00:00 UTC) of the first month that is kept.
 */
export function attendanceDateCutoff(at: Date, monthsBack: number): Date {
  const { year, month } = istYearMonth(at);
  const idx = year * 12 + (month - 1) - monthsBack;
  return new Date(Date.UTC(Math.floor(idx / 12), idx % 12, 1));
}

/** Whether this month's run may start: on or after the 1st at 03:00 IST. */
export function isRunWindowOpen(at: Date): boolean {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return ist.getUTCDate() > 1 || ist.getUTCHours() >= RUN_HOUR_IST;
}

/** Workspace overrides can only keep data LONGER than the platform default; anything shorter is ignored. */
export function effectiveMonths(
  overrides: Partial<
    Record<'attendanceMonths' | 'taskTrashMonths' | 'activityMonths', number | null | undefined>
  >,
  defaults: RetentionMonths = PLATFORM_DEFAULTS,
): RetentionMonths {
  const pick = (value: number | null | undefined, floor: number) =>
    typeof value === 'number' && Number.isInteger(value) && value >= floor
      ? Math.min(value, MAX_OVERRIDE_MONTHS)
      : floor;
  return {
    attendanceMonths: pick(overrides.attendanceMonths, defaults.attendanceMonths),
    taskTrashMonths: pick(overrides.taskTrashMonths, defaults.taskTrashMonths),
    activityMonths: pick(overrides.activityMonths, defaults.activityMonths),
    completedTaskArchiveMonths: defaults.completedTaskArchiveMonths,
  };
}

export interface RetentionCutoffs {
  /** Attendance rows with `date` before this (calendar date) are due. */
  attendanceBefore: string;
  /** Tasks with `deletedAt` before this are due. */
  taskTrashBefore: string;
  /** Task activity with `createdAt` before this is due. */
  activityBefore: string;
  /** Completed tasks with `completedAt` before this get archived. */
  completedBefore: string;
}

export function computeCutoffs(at: Date, months: RetentionMonths): RetentionCutoffs {
  return {
    attendanceBefore: attendanceDateCutoff(at, months.attendanceMonths).toISOString(),
    taskTrashBefore: istMonthStart(at, months.taskTrashMonths).toISOString(),
    activityBefore: istMonthStart(at, months.activityMonths).toISOString(),
    completedBefore: istMonthStart(at, months.completedTaskArchiveMonths).toISOString(),
  };
}

export function resolveMode(
  settingValue: string | null | undefined,
  envValue: string | undefined,
): RetentionMode {
  const raw = String(settingValue || envValue || 'report')
    .trim()
    .toLowerCase();
  return raw === 'apply' ? 'APPLY' : 'REPORT';
}

/** Months (YYYY-MM) that may not be purged because a payroll run for them is not settled yet. */
export function blockedPayrollMonths(
  runs: Array<{ periodKey: string; status: string }>,
): Set<string> {
  const blocked = new Set<string>();
  for (const r of runs) if (!SETTLED_PAYROLL_STATUSES.includes(r.status)) blocked.add(r.periodKey);
  return blocked;
}

export interface RetentionItem {
  category: RetentionCategory | 'ATTENDANCE_SELFIES' | 'ATTENDANCE_SUMMARIES';
  due: number;
  exported?: number;
  deleted?: number;
  archived?: number;
  skipped?: number;
  note?: string;
}

export function policyTable(months: RetentionMonths) {
  return [
    {
      category: 'ATTENDANCE',
      label: 'Daily attendance records, selfies, GPS and verification details',
      keptMonths: months.attendanceMonths,
      action: 'Exported to workspace admins, monthly totals kept, then deleted',
      exportKeptMonths: RETENTION_EXPORT_KEEP_MONTHS,
    },
    {
      category: 'TASK_TRASH',
      label: 'Tasks in the trash',
      keptMonths: months.taskTrashMonths,
      action: 'Exported to workspace admins, then deleted with their comments and files',
      exportKeptMonths: RETENTION_EXPORT_KEEP_MONTHS,
    },
    {
      category: 'TASK_ACTIVITY',
      label: 'Task activity history',
      keptMonths: months.activityMonths,
      action: 'Exported to workspace admins, then deleted',
      exportKeptMonths: RETENTION_EXPORT_KEEP_MONTHS,
    },
    {
      category: 'COMPLETED_TASKS',
      label: 'Completed tasks',
      keptMonths: months.completedTaskArchiveMonths,
      action: 'Archived (hidden from active lists, still searchable). Never deleted.',
      exportKeptMonths: null,
    },
    {
      category: 'NOTIFICATIONS',
      label: 'Notifications and delivery logs',
      keptMonths: null,
      keptDays: NOTIFICATION_RETENTION_DAYS,
      action: 'Deleted (no export)',
      exportKeptMonths: null,
    },
    {
      category: 'NOT_AFFECTED',
      label: 'Open tasks, leave, payroll, payslips, HR documents, audit logs',
      keptMonths: null,
      action: 'Not touched by this job',
      exportKeptMonths: null,
    },
  ];
}
