import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { limits } from './report-limits';
import {
  bucketOf,
  DayEdges,
  OVERDUE_BUCKETS,
  rate,
  taskFlags,
  UNASSIGNED,
  RECURRING,
} from './report-metrics';
import { TimedEntry, sumTime } from './report-time';
import { ReportActor, ReportScopeService, textArray } from './report-scope.service';

const sql = Prisma.sql;
export type Db = PrismaService | Prisma.TransactionClient;

/** One task of a selection with every state already decided by the database. */
export interface Fact {
  id: string;
  projectId: string | null;
  priority: string;
  statusId: string;
  statusName: string;
  category: string;
  milestoneId: string | null;
  createdBy: string;
  assignedById: string | null;
  due: Date | null;
  created: Date;
  completed: Date | null;
  estimated: number | null;
  approvalStatus: string | null;
  requiresApproval: boolean;
  unassigned: boolean;
  recurring: boolean;
  untilDone: boolean;
  overdueSeconds: number | null;
  PENDING: boolean;
  IN_PROGRESS: boolean;
  COMPLETED: boolean;
  CANCELLED: boolean;
  OPEN: boolean;
  OVERDUE: boolean;
  DELAYED: boolean;
  ON_TIME: boolean;
  DUE_TODAY: boolean;
  DUE_THIS_WEEK: boolean;
  DUE_NEXT_7_DAYS: boolean;
  AWAITING_APPROVAL: boolean;
  REJECTED: boolean;
  REOPENED: boolean;
}

export interface FactEntry extends TimedEntry {
  id: string;
  taskId: string;
  corrected: boolean;
}

export interface Facts {
  tasks: Fact[];
  /** task id → people, each once */
  people: Map<string, string[]>;
  departments: Map<string, string[]>;
  entries: FactEntry[];
}

export interface Totals {
  total: number;
  eligible: number;
  completed: number;
  pending: number;
  inProgress: number;
  open: number;
  overdue: number;
  delayed: number;
  onTime: number;
  dueToday: number;
  dueWeek: number;
  next7: number;
  noDueDate: number;
  highOpen: number;
  awaitingApproval: number;
  approvalRequired: number;
  rejected: number;
  reopened: number;
  recurring: number;
  unassigned: number;
  cancelled: number;
  completionRate: number | null;
  onTimeRate: number | null;
  avgCompletion: number | null;
  estimated: number | null;
}

@Injectable()
export class ReportFactsService {
  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
  ) {}

  /** Everything in one read of one moment, so figures of a page always agree with each other. */
  moment<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    timeoutMs = limits.queryTimeoutMs(),
  ): Promise<T> {
    return this.db.$transaction(work, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: timeoutMs,
      maxWait: 10_000,
    });
  }

  async load(
    db: Db,
    a: ReportActor,
    plan: { from: Prisma.Sql; where: Prisma.Sql },
    now: Date,
    edges: DayEdges,
    withTime: boolean,
  ): Promise<Facts> {
    const f = taskFlags(now, edges);
    const cap = limits.insightTasks();
    await db.$executeRaw`SELECT set_config('statement_timeout', ${String(limits.queryTimeoutMs())}, true)`;
    const tasks = await db.$queryRaw<Fact[]>`
      SELECT t.id, t.project_id AS "projectId", t.priority, t.status_id AS "statusId", s.name AS "statusName", s.category,
        t.milestone_id AS "milestoneId", t.created_by AS "createdBy", t.assigned_by_id AS "assignedById", t.due_date AS due,
        t.created_at AS created, t.completed_at AS completed, t.estimated_minutes AS estimated, t.approval_status AS "approvalStatus",
        t.requires_approval AS "requiresApproval", ${UNASSIGNED} AS unassigned, ${RECURRING} AS recurring, t.until_done AS "untilDone",
        (CASE WHEN ${f.OVERDUE} THEN EXTRACT(EPOCH FROM (${now.toISOString()}::text::timestamptz AT TIME ZONE 'UTC' - t.due_date))::float8 END) AS "overdueSeconds",
        (s.category = 'NOT_STARTED') AS "PENDING", (s.category = 'ACTIVE') AS "IN_PROGRESS", (s.category = 'DONE') AS "COMPLETED",
        (s.category = 'CANCELLED') AS "CANCELLED", ${f.OPEN} AS "OPEN", ${f.OVERDUE} AS "OVERDUE", ${f.DELAYED} AS "DELAYED",
        ${f.ON_TIME} AS "ON_TIME", COALESCE(${f.DUE_TODAY}, false) AS "DUE_TODAY", COALESCE(${f.DUE_THIS_WEEK}, false) AS "DUE_THIS_WEEK",
        COALESCE(${f.DUE_NEXT_7_DAYS}, false) AS "DUE_NEXT_7_DAYS", COALESCE(${f.AWAITING_APPROVAL}, false) AS "AWAITING_APPROVAL",
        COALESCE(${f.REJECTED}, false) AS "REJECTED", ${f.REOPENED} AS "REOPENED"
      FROM tasks t JOIN task_statuses s ON s.id = t.status_id
      WHERE t.id IN (SELECT t.id FROM ${plan.from} WHERE ${plan.where}) ORDER BY t.id LIMIT ${cap + 1}`;
    if (tasks.length > cap) {
      throw new HttpException(
        {
          code: 'REPORT_SELECTION_TOO_LARGE',
          message: `This selection has more than ${cap.toLocaleString('en')} tasks. Narrow the filters or the period.`,
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const ids = textArray(tasks.map((t) => t.id));
    const people = await db.$queryRaw<Array<{ t: string; k: string }>>`
      SELECT ta.task_id AS t, ta.user_id AS k FROM task_assignments ta WHERE ta.task_id = ANY(${ids})
      UNION SELECT t.id, t.primary_assignee_id FROM tasks t WHERE t.id = ANY(${ids}) AND t.primary_assignee_id IS NOT NULL`;
    const departments = await db.$queryRaw<Array<{ t: string; k: string }>>`
      SELECT td.task_id AS t, td.department_id AS k FROM task_departments td JOIN departments d ON d.id = td.department_id AND d.deleted_at IS NULL WHERE td.task_id = ANY(${ids})
      UNION SELECT t.id, t.department_id FROM tasks t JOIN departments d ON d.id = t.department_id AND d.deleted_at IS NULL WHERE t.id = ANY(${ids})`;
    const entries = withTime ? await this.entries(db, a, sql`e.task_id = ANY(${ids})`) : [];
    return { tasks, people: group(people), departments: group(departments), entries };
  }

  /** Only sessions this person may see. */
  entries(
    db: Db,
    a: ReportActor,
    where: Prisma.Sql,
    from: Prisma.Sql = sql`time_entries e`,
  ): Promise<FactEntry[]> {
    const own = this.scope.ownTimeOnly(a) ? sql`AND e.user_id = ${a.userId}` : Prisma.empty;
    return db.$queryRaw<FactEntry[]>`
      SELECT e.id, e.task_id AS "taskId", e.user_id AS "userId", e.started_at AS "startedAt", e.ended_at AS "endedAt",
        e.duration_seconds AS "durationSeconds", e.entry_type AS "entryType", e.is_billable AS "isBillable",
        e.approval_status AS "approvalStatus", (e.revision_history IS NOT NULL) AS corrected
      FROM ${from} WHERE e.workspace_id = ${a.workspaceId} AND e.deleted_at IS NULL AND ${where} ${own} LIMIT ${limits.insightTasks() * 4}`;
  }

  totals(tasks: Fact[]): Totals {
    const n = (p: (t: Fact) => boolean): number => tasks.reduce((c, t) => c + (p(t) ? 1 : 0), 0);
    const completed = n((t) => t.COMPLETED);
    const cancelled = n((t) => t.CANCELLED);
    const onTime = n((t) => t.ON_TIME);
    const delayed = n((t) => t.DELAYED);
    const durations = tasks.flatMap((t) =>
      t.COMPLETED && t.completed ? [Math.max(0, +t.completed - +t.created) / 1000] : [],
    );
    const estimates = tasks.flatMap((t) => (t.estimated === null ? [] : [t.estimated * 60]));
    const eligible = tasks.length - cancelled;
    return {
      total: tasks.length,
      eligible,
      completed,
      cancelled,
      pending: n((t) => t.PENDING),
      inProgress: n((t) => t.IN_PROGRESS),
      open: n((t) => t.OPEN),
      overdue: n((t) => t.OVERDUE),
      delayed,
      onTime,
      dueToday: n((t) => t.DUE_TODAY),
      dueWeek: n((t) => t.DUE_THIS_WEEK),
      next7: n((t) => t.DUE_NEXT_7_DAYS),
      noDueDate: n((t) => !t.due),
      highOpen: n((t) => t.OPEN && (t.priority === 'HIGH' || t.priority === 'URGENT')),
      awaitingApproval: n((t) => t.AWAITING_APPROVAL),
      approvalRequired: n((t) => t.requiresApproval),
      rejected: n((t) => t.REJECTED),
      reopened: n((t) => t.REOPENED),
      recurring: n((t) => t.recurring),
      unassigned: n((t) => t.unassigned),
      completionRate: rate(completed, eligible),
      onTimeRate: rate(onTime, onTime + delayed),
      avgCompletion: durations.length
        ? Math.round(durations.reduce((x, y) => x + y, 0) / durations.length)
        : null,
      estimated: estimates.length ? estimates.reduce((x, y) => x + y, 0) : null,
    };
  }

  /** Recorded minus estimated over the tasks that have both, so missing data never looks like a saving. */
  variance(facts: Facts): number | null {
    const byTask = groupBy(facts.entries, (e) => e.taskId);
    let sum = 0;
    let any = false;
    for (const t of facts.tasks) {
      const actual = t.estimated === null ? null : sumTime(byTask.get(t.id) ?? []).total;
      if (actual === null || t.estimated === null) continue;
      any = true;
      sum += actual - t.estimated * 60;
    }
    return any ? sum : null;
  }

  buckets(tasks: Fact[]): Map<string, number> {
    const out = new Map<string, number>(OVERDUE_BUCKETS.map((b) => [b, 0]));
    for (const t of tasks) {
      if (t.overdueSeconds === null) continue;
      const b = bucketOf(t.overdueSeconds);
      out.set(b, out.get(b)! + 1);
    }
    return out;
  }
}

export function groupBy<T>(list: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const at = out.get(k);
    if (at) at.push(x);
    else out.set(k, [x]);
  }
  return out;
}

function group(rows: Array<{ t: string; k: string }>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.t, [...(out.get(r.t) ?? []), r.k]);
  return out;
}

/** key → its tasks; a task is listed under each of its keys once. */
export function tasksBy(tasks: Fact[], keys: (t: Fact) => string[]): Map<string, Fact[]> {
  const out = new Map<string, Fact[]>();
  for (const t of tasks) {
    for (const k of new Set(keys(t))) {
      const at = out.get(k);
      if (at) at.push(t);
      else out.set(k, [t]);
    }
  }
  return out;
}
