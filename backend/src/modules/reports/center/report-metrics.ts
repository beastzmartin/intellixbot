import { Prisma } from '@prisma/client';
import { getZonedParts, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';
import { utc } from './report-scope.service';

/**
 * The one definition of every task state. Filters, statistics, charts, drill-downs and files all read it, so two
 * reports can never disagree. The task alias is always `t`.
 */
const sql = Prisma.sql;

export interface DayEdges {
  todayStart: Date;
  todayEnd: Date;
  weekStart: Date;
  weekEnd: Date;
  next7End: Date;
}

export function dayEdges(now: Date, timezone: string, weekStartsOn: number): DayEdges {
  const z = getZonedParts(now, timezone);
  const today = new Date(Date.UTC(z.year, z.month - 1, z.day));
  const at = (days: number): Date => {
    const d = new Date(today.getTime() + days * 86_400_000);
    return zonedWallClockToUtc(
      d.getUTCFullYear(),
      d.getUTCMonth() + 1,
      d.getUTCDate(),
      0,
      0,
      0,
      timezone,
    );
  };
  const back = (today.getUTCDay() - weekStartsOn + 7) % 7;
  return {
    todayStart: at(0),
    todayEnd: at(1),
    weekStart: at(-back),
    weekEnd: at(7 - back),
    next7End: at(8),
  };
}

export const OVERDUE_BUCKETS = ['LT_24H', 'D1_3', 'D4_7', 'D8_14', 'D15_30', 'GT_30'] as const;
export const OVERDUE_BUCKET_LABELS: Record<string, string> = {
  LT_24H: 'Less than 24 hours',
  D1_3: '1–3 days',
  D4_7: '4–7 days',
  D8_14: '8–14 days',
  D15_30: '15–30 days',
  GT_30: 'More than 30 days',
};
/** Lower bound in hours, upper bound exclusive */
const BUCKET_HOURS: Record<string, [number, number | null]> = {
  LT_24H: [0, 24],
  D1_3: [24, 96],
  D4_7: [96, 192],
  D8_14: [192, 360],
  D15_30: [360, 744],
  GT_30: [744, null],
};

export function taskFlags(now: Date, e: DayEdges): Record<string, Prisma.Sql> {
  const category = (c: string): Prisma.Sql =>
    sql`EXISTS (SELECT 1 FROM task_statuses st WHERE st.id = t.status_id AND st.category = ${c})`;
  const open = sql`NOT EXISTS (SELECT 1 FROM task_statuses st WHERE st.id = t.status_id AND st.category IN ('DONE','CANCELLED'))`;
  const dueOpen = (from: Date, to: Date): Prisma.Sql =>
    sql`(t.due_date >= ${utc(from)} AND t.due_date < ${utc(to)} AND NOT t.is_archived AND ${open})`;
  return {
    PENDING: category('NOT_STARTED'),
    IN_PROGRESS: category('ACTIVE'),
    COMPLETED: category('DONE'),
    CANCELLED: category('CANCELLED'),
    OPEN: sql`(${open})`,
    OVERDUE: sql`(t.due_date IS NOT NULL AND t.due_date < ${utc(now)} AND NOT t.is_archived AND ${open})`,
    DELAYED: sql`(t.due_date IS NOT NULL AND t.completed_at IS NOT NULL AND t.completed_at > t.due_date AND ${category('DONE')})`,
    ON_TIME: sql`(t.due_date IS NOT NULL AND t.completed_at IS NOT NULL AND t.completed_at <= t.due_date AND ${category('DONE')})`,
    DUE_TODAY: dueOpen(e.todayStart, e.todayEnd),
    DUE_THIS_WEEK: dueOpen(e.weekStart, e.weekEnd),
    DUE_NEXT_7_DAYS: dueOpen(e.todayEnd, e.next7End),
    AWAITING_APPROVAL: sql`(t.approval_status IN ('PENDING','IN_REVIEW','SUBMITTED') OR t.client_approval_status = 'AWAITING_CLIENT_APPROVAL')`,
    APPROVED: sql`t.approval_status = 'APPROVED'`,
    REJECTED: sql`t.approval_status = 'REJECTED'`,
    CHANGES_REQUESTED: sql`(t.approval_status = 'CHANGES_REQUESTED' OR t.client_approval_status = 'CHANGES_REQUESTED')`,
    ON_HOLD: sql`EXISTS (SELECT 1 FROM task_statuses st WHERE st.id = t.status_id AND st.name ~* '(hold|pause|wait)')`,
    REOPENED: sql`EXISTS (SELECT 1 FROM task_activities fx WHERE fx.task_id = t.id AND fx.activity_type = 'task.reopened')`,
    ARCHIVED: sql`t.is_archived`,
  };
}

export const UNASSIGNED = sql`(t.primary_assignee_id IS NULL AND NOT EXISTS (SELECT 1 FROM task_assignments fa WHERE fa.task_id = t.id))`;
export const RECURRING = sql`(t.recurrence_series_id IS NOT NULL OR t.is_recurrence_occurrence OR EXISTS (SELECT 1 FROM recurrence_rules fr WHERE fr.source_task_id = t.id))`;

export const overdueHours = (now: Date): Prisma.Sql =>
  sql`(EXTRACT(EPOCH FROM (${utc(now)} - t.due_date)) / 3600.0)`;

export function overdueBucket(bucket: string, now: Date): Prisma.Sql {
  const [from, to] = BUCKET_HOURS[bucket];
  const h = overdueHours(now);
  return to === null
    ? sql`(${h} >= ${from}::float8)`
    : sql`(${h} >= ${from}::float8 AND ${h} < ${to}::float8)`;
}

export function bucketOf(seconds: number): string {
  const h = seconds / 3600;
  return OVERDUE_BUCKETS.find(
    (b) => h >= BUCKET_HOURS[b][0] && (BUCKET_HOURS[b][1] === null || h < BUCKET_HOURS[b][1]!),
  )!;
}

/** Null means "Not available": the denominator does not exist. */
export const rate = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

/** Shown beside the figures, so people read them the way they were counted. */
export const METRIC_HELP = {
  total: 'Each task counts once, however many people it is assigned to.',
  completionRate: 'Completed tasks ÷ all tasks except cancelled ones, in this selection.',
  onTimeRate: 'Completed on or before the deadline ÷ completed tasks that had a deadline.',
  overdue: 'Not finished and past the due date and time. Finished tasks are never overdue.',
  delayed: 'Finished after the deadline.',
  avgCompletion: 'Average time from creation to completion of completed tasks.',
  recorded:
    'Finished, not rejected sessions you may see. Overlapping timers of one person on one task count once.',
  estimated: 'Sum of estimates. Tasks without an estimate add nothing.',
  variance: 'Recorded minus estimated, for tasks that have both.',
  approvalDuration: 'Average time from submission to decision of decided attempts.',
  recurringRate: 'Completed occurrences ÷ generated occurrences except cancelled ones.',
  assignments:
    'A task assigned to several people counts for each of them, so people can add up to more than the total.',
  capacity:
    'Open estimated hours ÷ working hours of the configured calendar in the period. Only with a saved calendar and a period.',
  missed: 'Skipped dates are not recorded by the recurring task engine.',
  awaitingApproval: 'Tasks whose approval or client approval is waiting.',
} as const;
