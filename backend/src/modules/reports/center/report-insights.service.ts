import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { Cell, ColumnType } from './report-columns.registry';
import {
  Grouping,
  parseReportConfig,
  ReportConfig,
  ReportMode,
  ReportTypeKey,
} from './report-config';
import {
  Db,
  Fact,
  FactEntry,
  Facts,
  groupBy,
  ReportFactsService,
  tasksBy,
  Totals,
} from './report-facts.service';
import { formatLocal } from './report-exporters';
import {
  DayEdges,
  dayEdges,
  METRIC_HELP as H,
  OVERDUE_BUCKET_LABELS,
  OVERDUE_BUCKETS,
  overdueBucket,
  rate,
  RECURRING,
  taskFlags,
  UNASSIGNED,
} from './report-metrics';
import { resolvePeriod, ResolvedPeriod } from './report-period';
import { PlannedColumn, ReportPlan, ReportQueryService } from './report-query.service';
import {
  and,
  like,
  PRIVATE_TASK,
  ReportActor,
  ReportScopeService,
  textArray,
  utc,
} from './report-scope.service';
import { sumTime } from './report-time';

const sql = Prisma.sql;

export const INSIGHT_VIEWS = [
  'overview',
  'workload',
  'mine',
  'employees',
  'departments',
  'projects',
  'time',
  'approvals',
  'recurring',
  'deadlines',
] as const;
export type InsightView = (typeof INSIGHT_VIEWS)[number];

export interface Drill {
  metric?: string;
  employeeId?: string;
  departmentId?: string;
  projectId?: string;
  milestoneId?: string;
  statusId?: string;
  priority?: string;
  bucket?: string;
  approvalStatus?: string;
  relation?: 'ASSIGNED_TO' | 'ASSIGNED_BY' | 'CREATED_BY';
  from?: string;
  to?: string;
  dateOf?: 'created' | 'completed';
}

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  type: 'number' | 'percent' | 'duration';
  help?: string;
  drill?: Drill;
}
export interface ChartPoint {
  key: string;
  label: string;
  value: number;
  value2?: number;
  drill?: Drill;
}
export interface Chart {
  key: string;
  title: string;
  kind: 'bar' | 'donut' | 'line';
  format: 'number' | 'duration' | 'percent';
  series: string[];
  points: ChartPoint[];
  help?: string;
}
export interface InsightColumn {
  key: string;
  label: string;
  type: ColumnType;
  help?: string;
}
export interface InsightRow {
  id: string;
  label: string;
  avatarUrl?: string | null;
  note?: string | null;
  cells: Cell[];
  drills: Array<Drill | null>;
  link?: { view: InsightView; employeeId?: string; departmentId?: string; projectId?: string };
}
export interface InsightTable {
  title: string;
  labelHeading: string;
  columns: InsightColumn[];
  rows: InsightRow[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}
export interface DetailTable {
  columns: PlannedColumn[];
  rows: Array<{ taskId: string | null; cells: Cell[] }>;
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}
export interface Insight {
  view: InsightView;
  period: { label: string; timezone: string };
  asOf: Date;
  metrics: Metric[];
  charts: Chart[];
  table?: InsightTable;
  detail?: DetailTable;
  notes: string[];
}
export interface InsightOptions {
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
  search?: string;
  groupBy?: Grouping;
  trend?: 'day' | 'week' | 'month';
  section?: 'occurrences' | 'templates' | 'until_done';
}

/** A figure per member, department or project. The same rows feed pages, generated summaries, and files. */
export interface EntityRow {
  id: string;
  label: string;
  avatarUrl: string | null;
  note: string | null;
  values: Record<string, Cell>;
}
export type EntityKind = 'MEMBER' | 'DEPARTMENT' | 'PROJECT';

interface Context {
  a: ReportActor;
  config: ReportConfig;
  plan: ReportPlan;
  period: ResolvedPeriod;
  now: Date;
  edges: DayEdges;
  time: boolean;
  approvals: boolean;
  people: boolean;
  db: Db;
}

const TYPE: Record<InsightView, [ReportTypeKey, ReportMode]> = {
  overview: ['TASK', 'DEFAULT'],
  workload: ['TASK', 'DEFAULT'],
  mine: ['MY_TASKS', 'DEFAULT'],
  employees: ['TASK', 'DEFAULT'],
  departments: ['TASK', 'DEFAULT'],
  projects: ['TASK', 'DEFAULT'],
  time: ['TIME_LOG', 'DEFAULT'],
  approvals: ['APPROVAL', 'REQUESTS'],
  recurring: ['RECURRING', 'OCCURRENCES'],
  deadlines: ['TASK', 'DEFAULT'],
};
const TASK_LIST = [
  'task_key',
  'title',
  'status',
  'priority',
  'project_name',
  'assigned_to',
  'due_at',
  'completed_at',
];
const DETAIL: Partial<Record<InsightView, string[]>> = {
  time: [
    'session_person',
    'task_key',
    'title',
    'project_name',
    'department',
    'session_date',
    'session_start',
    'session_end',
    'session_duration',
    'session_entry_type',
    'session_state',
    'session_notes',
    'session_verification',
  ],
  approvals: [
    'task_key',
    'request_title',
    'title',
    'project_name',
    'department',
    'assigned_to',
    'request_reviewers',
    'approval_required',
    'request_status',
    'request_submitted_at',
    'request_decided_at',
    'request_approved_by',
    'request_rejected_by',
    'request_rejection_reason',
    'request_revisions',
    'request_attempts',
    'request_turnaround',
    'proof_available',
  ],
  recurring: [
    'title',
    'recurrence_template',
    'assigned_to',
    'project_name',
    'department',
    'recurrence_frequency',
    'occurrence_scheduled',
    'occurrence_state',
    'due_at',
    'completed_at',
    'next_occurrence',
    'completion_delay',
  ],
  deadlines: [
    'task_key',
    'title',
    'assigned_to',
    'assigned_by',
    'project_name',
    'department',
    'priority',
    'status',
    'created_at',
    'due_at',
    'completed_at',
    'overdue_duration',
    'completion_delay',
    'approval_status',
  ],
};
const TEMPLATE_COLUMNS = [
  'task_key',
  'title',
  'assigned_to',
  'project_name',
  'recurrence_frequency',
  'recurrence_status',
  'occurrence_count',
  'next_occurrence',
];
const UNTIL_DONE_COLUMNS = [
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
];

const words = (s: string): string =>
  s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());

@Injectable()
export class ReportInsightsService {
  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly query: ReportQueryService,
    private readonly facts: ReportFactsService,
  ) {}

  /** Views this person may open. The same test guards the endpoints. */
  views(a: ReportActor): InsightView[] {
    if (a.audience === 'CLIENT') return [];
    const wide =
      a.createScope !== PermissionScope.OWN && a.createScope !== PermissionScope.NO_ACCESS;
    const has = (p: PermissionKey): boolean => a.permissions.has(p);
    const people = wide && has(PermissionKey.REPORTS_VIEW_EMPLOYEE) && !a.isPersonalWorkspace;
    return INSIGHT_VIEWS.filter((v) => {
      switch (v) {
        case 'mine':
          return true;
        case 'workload':
        case 'employees':
          return people;
        case 'departments':
          return wide && !a.isPersonalWorkspace && has(PermissionKey.DEPARTMENT_VIEW);
        case 'time':
          return has(PermissionKey.TIME_TRACKING_READ);
        case 'approvals':
          return has(PermissionKey.APPROVAL_READ);
        case 'projects':
          return has(PermissionKey.PROJECT_READ);
        default:
          return true;
      }
    });
  }

  private assertView(a: ReportActor, view: InsightView): void {
    if (!this.views(a).includes(view)) {
      throw new ForbiddenException({
        code: 'REPORT_VIEW_DENIED',
        message: 'You do not have access to this report.',
      });
    }
  }

  private async context(
    a: ReportActor,
    view: InsightView,
    input: unknown,
    weekStartsOn: number,
    db: Db,
  ): Promise<Context> {
    const config = parseReportConfig(input);
    [config.reportType, config.mode] = TYPE[view];
    if (a.isPersonalWorkspace) config.scope.includePrivateTasks = true;
    if (view === 'mine') config.scope.relation = 'ANY';
    config.columns = [{ key: 'task_key', label: null }];
    const now = new Date();
    const period = resolvePeriod(config.period, a.timezone, weekStartsOn, now);
    const plan = await this.query.plan(a, config, period, now);
    return {
      a,
      config,
      plan,
      period,
      now,
      edges: dayEdges(now, a.timezone, weekStartsOn),
      time: a.permissions.has(PermissionKey.TIME_TRACKING_READ),
      approvals: a.permissions.has(PermissionKey.APPROVAL_READ),
      people: this.views(a).includes('employees'),
      db,
    };
  }

  async view(
    a: ReportActor,
    view: InsightView,
    input: unknown,
    o: InsightOptions,
    weekStartsOn: number,
  ): Promise<Insight> {
    this.assertView(a, view);
    return this.facts.moment(async (tx) => {
      const c = await this.context(a, view, input, weekStartsOn, tx);
      const base = {
        view,
        period: { label: c.period.label, timezone: c.period.timezone },
        asOf: c.now,
        notes: [] as string[],
      };
      switch (view) {
        case 'time':
          return { ...base, ...(await this.timeView(c, o)) };
        case 'approvals':
          return { ...base, ...(await this.approvalView(c, o)) };
        case 'recurring':
          return { ...base, ...(await this.recurringView(c, o)) };
        default:
      }
      const facts = await this.facts.load(tx, a, c.plan, c.now, c.edges, c.time);
      switch (view) {
        case 'workload':
        case 'employees':
          return { ...base, ...(await this.peopleView(c, facts, view, o)) };
        case 'departments':
          return { ...base, ...(await this.departmentView(c, facts, o)) };
        case 'projects':
          return { ...base, ...(await this.projectView(c, facts, o)) };
        case 'mine':
          return { ...base, ...(await this.mineView(c, facts, o)) };
        case 'deadlines':
          return { ...base, ...(await this.deadlineView(c, facts, o)) };
        default:
          return { ...base, ...(await this.overview(c, facts, o)) };
      }
    });
  }

  /** The tasks behind a figure: the same selection, narrowed by what was clicked. */
  async drill(
    a: ReportActor,
    view: InsightView,
    input: unknown,
    drill: Drill,
    o: InsightOptions,
    weekStartsOn: number,
  ): Promise<DetailTable> {
    this.assertView(a, view);
    return this.facts.moment(async (tx) => {
      const c = await this.context(a, view, input, weekStartsOn, tx);
      if (view === 'mine' && drill.metric === 'PRIVATE') {
        // The private figure is about all of the person's own private tasks, not about the filtered selection
        c.config.scope.includePrivateTasks = true;
        return this.detail(
          c,
          TASK_LIST,
          {
            from: sql`tasks t`,
            where: sql`(t.workspace_id = ${a.workspaceId} AND t.deleted_at IS NULL AND NOT t.is_archived AND t.created_by = ${a.userId} AND ${PRIVATE_TASK})`,
          },
          o,
        );
      }
      const where = and([c.plan.where, ...this.drillSql(c, view, drill)]);
      return this.detail(c, TASK_LIST, { from: c.plan.from, where }, o);
    });
  }

  private drillSql(c: Context, view: InsightView, d: Drill): Prisma.Sql[] {
    const out: Prisma.Sql[] = [];
    const flags = taskFlags(c.now, c.edges);
    const assigned = (id: string): Prisma.Sql =>
      sql`(t.primary_assignee_id = ${id} OR EXISTS (SELECT 1 FROM task_assignments xa WHERE xa.task_id = t.id AND xa.user_id = ${id}))`;
    const extra: Record<string, Prisma.Sql> = {
      ALL: sql`TRUE`,
      ASSIGNED: sql`NOT ${UNASSIGNED}`,
      UNASSIGNED,
      NO_DUE_DATE: sql`t.due_date IS NULL`,
      HIGH_OPEN: sql`(t.priority IN ('HIGH','URGENT') AND ${flags.OPEN})`,
      APPROVAL_REQUIRED: sql`t.requires_approval`,
      RECURRING,
      UNTIL_DONE: sql`t.until_done`,
      OPEN_NOT_OVERDUE: sql`(${flags.OPEN} AND NOT COALESCE(${flags.OVERDUE}, false))`,
      PRIVATE: sql`(t.created_by = ${c.a.userId} AND ${PRIVATE_TASK})`,
      RESUBMITTED: view === 'approvals' ? sql`q.submission_version > 1` : sql`FALSE`,
    };
    if (d.metric) {
      const f = extra[d.metric] ?? flags[d.metric];
      if (!f)
        throw new BadRequestException({ code: 'REPORT_DRILL_INVALID', message: 'Unknown figure.' });
      out.push(f);
    }
    if (d.employeeId) {
      out.push(view === 'time' ? sql`e.user_id = ${d.employeeId}` : assigned(d.employeeId));
    }
    if (d.relation) {
      const u = c.a.userId;
      out.push(
        d.relation === 'ASSIGNED_TO'
          ? assigned(u)
          : d.relation === 'CREATED_BY'
            ? sql`t.created_by = ${u}`
            : sql`(t.assigned_by_id = ${u} OR EXISTS (SELECT 1 FROM task_assignments xb WHERE xb.task_id = t.id AND xb.assigned_by = ${u}))`,
      );
    }
    if (d.departmentId === 'none') {
      out.push(
        sql`(t.department_id IS NULL AND NOT EXISTS (SELECT 1 FROM task_departments xd WHERE xd.task_id = t.id))`,
      );
    } else if (d.departmentId) {
      out.push(
        sql`(t.department_id = ${d.departmentId} OR EXISTS (SELECT 1 FROM task_departments xd WHERE xd.task_id = t.id AND xd.department_id = ${d.departmentId}))`,
      );
    }
    if (d.projectId)
      out.push(
        d.projectId === 'none' ? sql`t.project_id IS NULL` : sql`t.project_id = ${d.projectId}`,
      );
    if (d.milestoneId) out.push(sql`t.milestone_id = ${d.milestoneId}`);
    if (d.statusId) out.push(sql`t.status_id = ${d.statusId}`);
    if (d.priority) out.push(sql`t.priority = ${d.priority}`);
    if (d.bucket) {
      if (!(OVERDUE_BUCKETS as readonly string[]).includes(d.bucket)) {
        throw new BadRequestException({ code: 'REPORT_DRILL_INVALID', message: 'Unknown figure.' });
      }
      out.push(flags.OVERDUE, overdueBucket(d.bucket, c.now));
    }
    if (d.approvalStatus) {
      out.push(
        view === 'approvals'
          ? sql`q.status = ${d.approvalStatus}`
          : sql`t.approval_status = ${d.approvalStatus}`,
      );
    }
    if (d.from && d.to) {
      const column =
        view === 'time'
          ? sql`e.started_at`
          : d.dateOf === 'completed'
            ? sql`t.completed_at`
            : sql`t.created_at`;
      out.push(sql`(${column} >= ${utc(new Date(d.from))} AND ${column} < ${utc(new Date(d.to))})`);
      if (d.dateOf === 'completed') out.push(flags.COMPLETED);
    }
    return out;
  }

  private async detail(
    c: Context,
    keys: string[],
    from: { from: Prisma.Sql; where: Prisma.Sql } | null,
    o: InsightOptions,
    config: ReportConfig = c.config,
  ): Promise<DetailTable> {
    // A drill always lists tasks; a view's own table lists its own records
    const target: ReportConfig = from
      ? { ...c.config, reportType: 'TASK', mode: 'DEFAULT' }
      : config;
    const source = from ? 'TASK' : (await this.query.plan(c.a, target, c.period, c.now)).source;
    const available = new Set((await this.query.availableColumns(c.a, source)).map((x) => x.key));
    const columns = keys.filter((k) => available.has(k)).map((key) => ({ key, label: null }));
    const planned = await this.query.plan(
      c.a,
      {
        ...target,
        columns,
        period: from ? { ...target.period, preset: 'ALL_TIME' } : target.period,
      },
      c.period,
      c.now,
    );
    const parts = [
      from ? sql`t.id IN (SELECT t.id FROM ${from.from} WHERE ${from.where})` : planned.where,
    ];
    if (o.search?.trim()) {
      parts.push(
        sql`(t.title ILIKE ${like(o.search.trim())} OR t.task_key ILIKE ${like(o.search.trim())})`,
      );
    }
    const plan: ReportPlan = { ...planned, where: and(parts) };
    const page = o.page ?? 1;
    const pageSize = o.pageSize ?? 25;
    const total = await this.query.count(plan, 1_000_000, c.db);
    const ids = await this.query.ids(plan, pageSize, c.db, (page - 1) * pageSize);
    const rows = await this.query.rows(c.a, plan, ids, c.now, '', c.db);
    return {
      columns: plan.planned,
      rows: rows.map((r) => ({ taskId: r.taskId, cells: r.cells })),
      meta: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    };
  }

  // ------------------------------------------------------------------ Building blocks

  private metric(
    key: string,
    label: string,
    value: number | null,
    extra: Partial<Metric> = {},
  ): Metric {
    return { key, label, value, type: 'number', ...extra };
  }

  private recorded(entries: FactEntry[]): number | null {
    return sumTime(entries).total;
  }

  private statusChart(tasks: Fact[], drill: Drill = {}): Chart {
    const by = groupBy(tasks, (t) => t.statusId);
    return {
      key: 'status',
      title: 'Task status distribution',
      kind: 'donut',
      format: 'number',
      series: ['Tasks'],
      points: Array.from(by, ([id, list]) => ({
        key: id,
        label: list[0].statusName,
        value: list.length,
        drill: { ...drill, statusId: id },
      })).sort((x, y) => y.value - x.value),
    };
  }

  private priorityChart(tasks: Fact[]): Chart {
    return {
      key: 'priority',
      title: 'Priority distribution',
      kind: 'bar',
      format: 'number',
      series: ['Tasks'],
      points: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'].flatMap((p) => {
        const value = tasks.filter((t) => t.priority === p).length;
        return value ? [{ key: p, label: words(p), value, drill: { priority: p } }] : [];
      }),
    };
  }

  private overdueChart(tasks: Fact[]): Chart {
    return {
      key: 'overdue',
      title: 'Overdue by how long',
      kind: 'bar',
      format: 'number',
      series: ['Tasks'],
      help: H.overdue,
      points: Array.from(this.facts.buckets(tasks), ([k, value]) => ({
        key: k,
        label: OVERDUE_BUCKET_LABELS[k],
        value,
        drill: { bucket: k },
      })),
    };
  }

  private approvalChart(tasks: Fact[]): Chart {
    const by = groupBy(
      tasks.filter((t) => t.approvalStatus && t.approvalStatus !== 'NONE'),
      (t) => t.approvalStatus!,
    );
    return {
      key: 'approval',
      title: 'Approval status',
      kind: 'donut',
      format: 'number',
      series: ['Tasks'],
      points: Array.from(by, ([k, l]) => ({
        key: k,
        label: words(k),
        value: l.length,
        drill: { approvalStatus: k },
      })),
    };
  }

  /** Created and completed per local day, week or month. Long periods use wider steps. */
  private trendChart(
    c: Context,
    tasks: Fact[],
    wanted?: 'day' | 'week' | 'month',
    drill: Drill = {},
  ): Chart {
    const times = tasks.flatMap((t) => [
      +t.created,
      ...(t.COMPLETED && t.completed ? [+t.completed] : []),
    ]);
    const span = times.length
      ? (Math.max(...minmax(times)) - Math.min(...minmax(times))) / 86_400_000
      : 0;
    const step = wanted ?? (span <= 31 ? 'day' : span <= 182 ? 'week' : 'month');
    const keyOf = (d: Date): string => this.dateKey(d, step, c);
    const points = new Map<string, { created: number; completed: number }>();
    const at = (k: string) => points.get(k) ?? points.set(k, { created: 0, completed: 0 }).get(k)!;
    for (const t of tasks) {
      at(keyOf(t.created)).created++;
      if (t.COMPLETED && t.completed) at(keyOf(t.completed)).completed++;
    }
    return {
      key: 'trend',
      title: `Created and completed by ${step}`,
      kind: 'line',
      format: 'number',
      series: ['Created', 'Completed'],
      points: Array.from(points, ([k, v]) => ({
        key: k,
        label: k,
        value: v.created,
        value2: v.completed,
        drill: { ...drill, ...this.keyRange(k, step, c), dateOf: 'completed' as const },
      }))
        .sort((x, y) => x.key.localeCompare(y.key))
        .slice(-60),
    };
  }

  private dateKey(d: Date, step: 'day' | 'week' | 'month', c: Context): string {
    const local = formatLocal(d.toISOString(), 'date', c.period.timezone);
    if (step === 'day') return local;
    if (step === 'month') return local.slice(0, 7);
    const day = new Date(`${local}T00:00:00Z`);
    const back = (day.getUTCDay() - (c.period.weekStartsOn ?? 1) + 7) % 7;
    return new Date(day.getTime() - back * 86_400_000).toISOString().slice(0, 10);
  }

  private keyRange(
    key: string,
    step: 'day' | 'week' | 'month',
    c: Context,
  ): { from: string; to: string } {
    const start = new Date(`${step === 'month' ? `${key}-01` : key}T00:00:00Z`);
    const end = new Date(start);
    if (step === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
    else end.setUTCDate(end.getUTCDate() + (step === 'week' ? 7 : 1));
    const p = (a: Date, b: Date): { from: string; to: string } => {
      const r = resolvePeriod(
        {
          preset: 'CUSTOM',
          basis: 'CREATED',
          startDate: a.toISOString().slice(0, 10),
          endDate: new Date(b.getTime() - 86_400_000).toISOString().slice(0, 10),
          startTime: null,
          endTime: null,
        },
        c.period.timezone,
        1,
      );
      return { from: r.start!.toISOString(), to: r.end!.toISOString() };
    };
    return p(start, end);
  }

  private async namesOf(c: Context, kind: EntityKind): Promise<Map<string, EntityRow>> {
    const out = new Map<string, EntityRow>();
    const w = { workspaceId: c.a.workspaceId };
    if (kind === 'MEMBER') {
      for (const m of await this.scope.selectableMembers(c.a, true)) {
        out.set(m.id, {
          id: m.id,
          label: m.name || 'Member',
          avatarUrl: m.avatarUrl,
          note: m.department,
          values: { active: m.status === 'ACTIVE' },
        });
      }
    } else if (kind === 'DEPARTMENT') {
      const wide = c.a.createScope === PermissionScope.ALL;
      const rows = await this.db.department.findMany({
        where: { ...w, deletedAt: null, ...(wide ? {} : { id: { in: c.a.departmentIds } }) },
        select: {
          id: true,
          name: true,
          manager: { select: { displayName: true } },
          parentDepartmentId: true,
          members: { select: { userId: true } },
        },
        orderBy: { name: 'asc' },
        take: 500,
      });
      for (const d of rows) {
        out.set(d.id, {
          id: d.id,
          label: d.name,
          avatarUrl: null,
          note: d.manager?.displayName ?? null,
          values: {
            manager: d.manager?.displayName ?? null,
            members: d.members.length,
            parentId: d.parentDepartmentId ?? null,
          },
        });
      }
    } else {
      const rows = await this.db.project.findMany({
        where: {
          ...w,
          deletedAt: null,
          id: {
            in: c.config.scope.includeArchivedProjects ? c.a.projectIds : c.a.activeProjectIds,
          },
        },
        select: {
          id: true,
          name: true,
          status: true,
          priority: true,
          progress: true,
          startDate: true,
          dueDate: true,
          estimatedHours: true,
          owner: { select: { displayName: true } },
          members: { select: { userId: true } },
          departments: { select: { department: { select: { name: true } } } },
          milestones: { select: { status: true } },
        },
        orderBy: { name: 'asc' },
        take: 1000,
      });
      for (const p of rows) {
        const done = p.milestones.filter((m) =>
          ['COMPLETED', 'ACHIEVED'].includes(m.status),
        ).length;
        out.set(p.id, {
          id: p.id,
          label: p.name,
          avatarUrl: null,
          note: words(p.status),
          values: {
            owner: p.owner.displayName,
            members: p.members.length,
            departments: p.departments.map((d) => d.department.name).join(', ') || null,
            startDate: p.startDate?.toISOString() ?? null,
            dueDate: p.dueDate?.toISOString() ?? null,
            projectStatus: words(p.status),
            projectPriority: words(p.priority),
            progress: p.progress,
            milestonesDone: done,
            milestonesPending: p.milestones.filter(
              (m) => !['COMPLETED', 'ACHIEVED', 'CANCELLED'].includes(m.status),
            ).length,
          },
        });
      }
    }
    return out;
  }

  /** Working minutes of a saved calendar inside a bounded period, or null. Nothing is assumed. */
  private async capacity(c: Context, userIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!c.period.start || !c.period.end) return out;
    const calendars = await this.db.workingCalendar.findMany({
      where: { workspaceId: c.a.workspaceId },
    });
    const shared = calendars.find((x) => !x.userId);
    const days: Array<{ key: string; weekday: number }> = [];
    for (
      let t = +c.period.start + 43_200_000;
      t < +c.period.end && days.length < 400;
      t += 86_400_000
    ) {
      const key = formatLocal(new Date(t).toISOString(), 'date', c.period.timezone);
      const weekday = new Date(`${key}T00:00:00Z`).getUTCDay() || 7;
      days.push({ key, weekday });
    }
    for (const id of userIds) {
      const cal = calendars.find((x) => x.userId === id) ?? shared;
      if (!cal) continue;
      try {
        const working = new Set<number>(JSON.parse(cal.workingDays));
        const holidays = new Set<string>(
          (JSON.parse(cal.holidays || '[]') as string[]).map((h) => String(h).slice(0, 10)),
        );
        const n = days.filter((d) => working.has(d.weekday) && !holidays.has(d.key)).length;
        if (n) out.set(id, n * cal.dailyCapacityMinutes * 60);
      } catch {
        // An unreadable calendar is no calendar
      }
    }
    return out;
  }

  /** One row per member, department or project of a selection. */
  async entityRows(c: Context, facts: Facts, kind: EntityKind): Promise<EntityRow[]> {
    const names = await this.namesOf(c, kind);
    const keys = (t: Fact): string[] =>
      kind === 'MEMBER'
        ? (facts.people.get(t.id) ?? [])
        : kind === 'DEPARTMENT'
          ? (facts.departments.get(t.id) ?? [])
          : t.projectId
            ? [t.projectId]
            : [];
    const by = tasksBy(facts.tasks, keys);
    const entriesBy =
      kind === 'MEMBER'
        ? groupBy(facts.entries, (e) => e.userId)
        : (() => {
            const taskKeys = new Map(facts.tasks.map((t) => [t.id, keys(t)]));
            const out = new Map<string, FactEntry[]>();
            for (const e of facts.entries) {
              for (const k of taskKeys.get(e.taskId) ?? []) out.set(k, [...(out.get(k) ?? []), e]);
            }
            return out;
          })();
    const capacity =
      kind === 'MEMBER'
        ? await this.capacity(c, Array.from(names.keys()))
        : new Map<string, number>();
    const { scope: s } = c.config;
    const selected =
      kind === 'MEMBER' ? s.memberIds : kind === 'DEPARTMENT' ? s.departmentIds : s.projectIds;
    return Array.from(names.values())
      .filter(
        (r) =>
          !selected.length ||
          selected.includes(r.id) ||
          this.isBelow(r, names, selected, kind === 'DEPARTMENT' && s.includeChildDepartments),
      )
      .filter((r) => kind !== 'MEMBER' || r.values.active === true || by.has(r.id))
      .map((r) => {
        const tasks = by.get(r.id) ?? [];
        const t = this.facts.totals(tasks);
        const openEstimate = tasks
          .filter((x) => x.OPEN && x.estimated !== null)
          .reduce((n, x) => n + x.estimated! * 60, 0);
        const cap = capacity.get(r.id) ?? null;
        return {
          ...r,
          values: {
            ...r.values,
            ...this.numbers(t),
            actual: c.time ? this.recorded(entriesBy.get(r.id) ?? []) : null,
            utilization: cap ? rate(openEstimate, cap) : null,
          },
        };
      });
  }

  /** A department under one of the selected ones. */
  private isBelow(
    r: EntityRow,
    names: Map<string, EntityRow>,
    selected: string[],
    include: boolean,
  ): boolean {
    let parent = include ? r.values.parentId : null;
    for (let n = 0; parent && n < 50; n++) {
      if (selected.includes(String(parent))) return true;
      parent = names.get(String(parent))?.values.parentId ?? null;
    }
    return false;
  }

  private numbers(t: Totals): Record<string, Cell> {
    return { ...t };
  }

  private table(
    c: Context,
    title: string,
    labelHeading: string,
    view: InsightView,
    rows: EntityRow[],
    columns: Array<InsightColumn & { drill?: string }>,
    idKey: 'employeeId' | 'departmentId' | 'projectId',
    o: InsightOptions,
  ): InsightTable {
    const search = o.search?.trim().toLowerCase();
    const list = search
      ? rows.filter((r) => `${r.label} ${r.note ?? ''}`.toLowerCase().includes(search))
      : rows.slice();
    const sort = columns.find((x) => x.key === o.sort);
    const dir = o.direction === 'asc' ? 1 : -1;
    list.sort((x, y) => {
      if (!sort) return x.label.localeCompare(y.label) * (o.sort === 'label' ? dir : 1);
      const a = x.values[sort.key];
      const b = y.values[sort.key];
      if (a === b) return x.label.localeCompare(y.label);
      if (a === null || a === undefined) return 1;
      if (b === null || b === undefined) return -1;
      return (
        (typeof a === 'number' && typeof b === 'number'
          ? a - b
          : String(a).localeCompare(String(b))) * dir
      );
    });
    const page = o.page ?? 1;
    const pageSize = o.pageSize ?? 25;
    return {
      title,
      labelHeading,
      columns: columns.map(({ key, label, type, help }) => ({ key, label, type, help })),
      rows: list.slice((page - 1) * pageSize, page * pageSize).map((r) => ({
        id: r.id,
        label: r.label,
        avatarUrl: r.avatarUrl,
        note: r.note,
        cells: columns.map((x) => r.values[x.key] ?? null),
        drills: columns.map((x) =>
          x.drill && r.values[x.key] ? { [idKey]: r.id, metric: x.drill } : null,
        ),
        link: { view, [idKey]: r.id },
      })),
      meta: {
        total: list.length,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(list.length / pageSize)),
      },
    };
  }

  private topChart(
    key: string,
    title: string,
    rows: EntityRow[],
    value: (r: EntityRow) => number,
    drill: (r: EntityRow) => Drill,
    extra: Partial<Chart> & { second?: (r: EntityRow) => number } = {},
  ): Chart {
    const { second, ...rest } = extra;
    return {
      key,
      title,
      kind: 'bar',
      format: 'number',
      series: ['Tasks'],
      ...rest,
      points: rows
        .map((r) => ({
          key: r.id,
          label: r.label,
          value: value(r),
          ...(second ? { value2: second(r) } : {}),
          drill: drill(r),
        }))
        .filter((p) => p.value > 0 || (p.value2 ?? 0) > 0)
        .sort((x, y) => y.value + (y.value2 ?? 0) - (x.value + (x.value2 ?? 0)))
        .slice(0, 15),
    };
  }

  private hoursChart(
    rows: EntityRow[],
    idKey: 'employeeId' | 'departmentId' | 'projectId',
    c: Context,
  ): Chart[] {
    if (!c.time || !rows.some((r) => r.values.estimated !== null || r.values.actual !== null))
      return [];
    return [
      this.topChart(
        'hours',
        'Estimated and recorded time',
        rows,
        (r) => Number(r.values.estimated ?? 0),
        (r) => ({ [idKey]: r.id }),
        {
          format: 'duration',
          series: ['Estimated', 'Recorded'],
          second: (r) => Number(r.values.actual ?? 0),
          help: H.recorded,
        },
      ),
    ];
  }

  private coreMetrics(c: Context, facts: Facts, t: Totals, d: Drill = {}): Metric[] {
    const m = (key: string, label: string, value: number, metric: string, help?: string): Metric =>
      this.metric(key, label, value, { drill: { ...d, metric }, help });
    return [
      m('total', 'Total tasks', t.total, 'ALL', H.total),
      m('completed', 'Completed', t.completed, 'COMPLETED'),
      m('pending', 'Pending', t.pending, 'PENDING'),
      m('inProgress', 'In progress', t.inProgress, 'IN_PROGRESS'),
      m('overdue', 'Overdue', t.overdue, 'OVERDUE', H.overdue),
      m('delayed', 'Completed late', t.delayed, 'DELAYED', H.delayed),
      ...(c.approvals
        ? [
            m(
              'awaiting',
              'Awaiting approval',
              t.awaitingApproval,
              'AWAITING_APPROVAL',
              H.awaitingApproval,
            ),
          ]
        : []),
      m('unassigned', 'Unassigned', t.unassigned, 'UNASSIGNED'),
      this.metric('completionRate', 'Completion rate', t.completionRate, {
        type: 'percent',
        help: H.completionRate,
      }),
      this.metric('onTimeRate', 'On-time rate', t.onTimeRate, {
        type: 'percent',
        help: H.onTimeRate,
      }),
      this.metric('avgCompletion', 'Average completion time', t.avgCompletion, {
        type: 'duration',
        help: H.avgCompletion,
      }),
      this.metric('estimated', 'Estimated time', t.estimated, {
        type: 'duration',
        help: H.estimated,
      }),
      ...(c.time
        ? [
            this.metric('recorded', 'Recorded time', this.recorded(facts.entries), {
              type: 'duration',
              help: H.recorded,
            }),
            this.metric('variance', 'Time variance', this.facts.variance(facts), {
              type: 'duration',
              help: H.variance,
            }),
          ]
        : []),
    ];
  }

  // ------------------------------------------------------------------ Views

  private async overview(c: Context, facts: Facts, o: InsightOptions) {
    const t = this.facts.totals(facts.tasks);
    const [projects, members, departments] = await Promise.all([
      this.entityRows(c, facts, 'PROJECT'),
      c.people ? this.entityRows(c, facts, 'MEMBER') : [],
      this.views(c.a).includes('departments') ? this.entityRows(c, facts, 'DEPARTMENT') : [],
    ]);
    const total = (r: EntityRow): number => Number(r.values.total);
    return {
      metrics: this.coreMetrics(c, facts, t),
      charts: [
        this.statusChart(facts.tasks),
        this.trendChart(c, facts.tasks, o.trend),
        this.priorityChart(facts.tasks),
        this.overdueChart(facts.tasks),
        ...(c.approvals ? [this.approvalChart(facts.tasks)] : []),
        ...(members.length
          ? [
              this.topChart(
                'employees',
                'Assigned and completed by person',
                members,
                total,
                (r) => ({ employeeId: r.id }),
                {
                  series: ['Assigned', 'Completed'],
                  second: (r) => Number(r.values.completed),
                  help: H.assignments,
                },
              ),
            ]
          : []),
        ...(departments.length
          ? [
              this.topChart('departments', 'Tasks by department', departments, total, (r) => ({
                departmentId: r.id,
              })),
            ]
          : []),
        this.topChart(
          'projects',
          'Project completion',
          projects.filter((p) => p.values.completionRate !== null),
          (r) => Number(r.values.completionRate),
          (r) => ({ projectId: r.id }),
          { format: 'percent', series: ['Completed %'], help: H.completionRate },
        ),
        ...this.hoursChart(projects, 'projectId', c),
      ],
    };
  }

  private async peopleView(
    c: Context,
    facts: Facts,
    view: 'workload' | 'employees',
    o: InsightOptions,
  ) {
    const rows = await this.entityRows(c, facts, 'MEMBER');
    const t = this.facts.totals(facts.tasks);
    const active = rows.filter((r) => r.values.active === true);
    const n = (
      key: string,
      label: string,
      drill?: string,
      help?: string,
      type: ColumnType = 'number',
    ) => ({ key, label, type, help, drill });
    const time = [
      n('estimated', 'Estimated time', undefined, H.estimated, 'duration'),
      ...(c.time ? [n('actual', 'Recorded time', undefined, H.recorded, 'duration')] : []),
    ];
    const capacity = rows.some((r) => r.values.utilization !== null)
      ? [n('utilization', 'Capacity used', undefined, H.capacity, 'percent')]
      : [];
    const columns =
      view === 'workload'
        ? [
            n('total', 'Assigned', 'ALL', H.assignments),
            n('pending', 'Pending', 'PENDING'),
            n('inProgress', 'In progress', 'IN_PROGRESS'),
            n('completed', 'Completed', 'COMPLETED'),
            n('overdue', 'Overdue', 'OVERDUE', H.overdue),
            n('dueToday', 'Due today', 'DUE_TODAY'),
            n('dueWeek', 'Due this week', 'DUE_THIS_WEEK'),
            n('highOpen', 'High priority', 'HIGH_OPEN'),
            ...(c.approvals
              ? [n('awaitingApproval', 'Awaiting approval', 'AWAITING_APPROVAL')]
              : []),
            ...time,
            n('completionRate', 'Completion', undefined, H.completionRate, 'percent'),
            ...capacity,
          ]
        : [
            n('total', 'Assigned', 'ALL', H.assignments),
            n('completed', 'Completed', 'COMPLETED'),
            n('pending', 'Pending', 'PENDING'),
            n('inProgress', 'In progress', 'IN_PROGRESS'),
            n('overdue', 'Overdue', 'OVERDUE', H.overdue),
            n('onTime', 'On time', 'ON_TIME'),
            n('delayed', 'Late', 'DELAYED', H.delayed),
            ...(c.approvals
              ? [
                  n('awaitingApproval', 'Awaiting approval', 'AWAITING_APPROVAL'),
                  n('rejected', 'Rejected', 'REJECTED'),
                ]
              : []),
            n('reopened', 'Reopened', 'REOPENED'),
            n('recurring', 'Recurring', 'RECURRING'),
            ...time,
          ];
    const departments = this.views(c.a).includes('departments')
      ? await this.entityRows(c, facts, 'DEPARTMENT')
      : [];
    const num =
      (k: string) =>
      (r: EntityRow): number =>
        Number(r.values[k] ?? 0);
    const single = c.config.scope.memberIds.length === 1;
    return {
      metrics:
        view === 'workload'
          ? [
              this.metric('members', 'Team members', active.length),
              this.metric(
                'withTasks',
                'With assigned tasks',
                active.filter((r) => Number(r.values.total) > 0).length,
              ),
              this.metric(
                'withoutActive',
                'Without active tasks',
                active.filter((r) => Number(r.values.open) === 0).length,
              ),
              this.metric('assigned', 'Assigned tasks', t.total - t.unassigned, {
                drill: { metric: 'ASSIGNED' },
                help: H.total,
              }),
              this.metric('active', 'Active tasks', t.open, { drill: { metric: 'OPEN' } }),
              this.metric('completed', 'Completed', t.completed, {
                drill: { metric: 'COMPLETED' },
              }),
              this.metric('pending', 'Pending', t.pending, { drill: { metric: 'PENDING' } }),
              this.metric('overdue', 'Overdue', t.overdue, {
                drill: { metric: 'OVERDUE' },
                help: H.overdue,
              }),
              ...(c.approvals
                ? [
                    this.metric('awaiting', 'Awaiting approval', t.awaitingApproval, {
                      drill: { metric: 'AWAITING_APPROVAL' },
                    }),
                  ]
                : []),
              this.metric('unassigned', 'Unassigned', t.unassigned, {
                drill: { metric: 'UNASSIGNED' },
              }),
            ]
          : this.coreMetrics(c, facts, t),
      charts: [
        this.topChart(
          'distribution',
          'Open and completed by person',
          rows,
          num('open'),
          (r) => ({ employeeId: r.id }),
          { series: ['Open', 'Completed'], second: num('completed'), help: H.assignments },
        ),
        this.topChart(
          'overdueBy',
          'Overdue by person',
          rows,
          num('overdue'),
          (r) => ({ employeeId: r.id, metric: 'OVERDUE' }),
          { help: H.overdue },
        ),
        ...(departments.length
          ? [
              this.topChart(
                'departments',
                'Tasks by department',
                departments,
                num('open'),
                (r) => ({ departmentId: r.id }),
                { series: ['Open', 'Completed'], second: num('completed') },
              ),
            ]
          : []),
        ...this.hoursChart(rows, 'employeeId', c),
        ...(single
          ? [this.statusChart(facts.tasks), this.trendChart(c, facts.tasks, o.trend)]
          : []),
      ],
      table: this.table(
        c,
        view === 'workload' ? 'Workload by person' : 'Tasks by person',
        'Person',
        'employees',
        rows,
        columns,
        'employeeId',
        o,
      ),
      notes:
        view === 'workload' && !capacity.length
          ? [
              'Capacity is not shown: it needs a saved working calendar and a reporting period. A high task count alone does not mean someone is overloaded.',
            ]
          : [],
    };
  }

  private async departmentView(c: Context, facts: Facts, o: InsightOptions) {
    const rows = await this.entityRows(c, facts, 'DEPARTMENT');
    const inAny = facts.tasks.filter((t) =>
      (facts.departments.get(t.id) ?? []).some((d) => rows.some((r) => r.id === d)),
    );
    const scoped: Facts = { ...facts, tasks: inAny, entries: entriesOf(facts, inAny) };
    const num =
      (k: string) =>
      (r: EntityRow): number =>
        Number(r.values[k] ?? 0);
    const n = (
      key: string,
      label: string,
      drill?: string,
      type: ColumnType = 'number',
      help?: string,
    ) => ({ key, label, type, drill, help });
    const one = c.config.scope.departmentIds.length === 1;
    const members = one && c.people ? await this.entityRows(c, scoped, 'MEMBER') : [];
    const projects = one ? await this.entityRows(c, scoped, 'PROJECT') : [];
    return {
      metrics: this.coreMetrics(c, scoped, this.facts.totals(inAny)),
      charts: [
        this.statusChart(inAny),
        this.topChart(
          'departments',
          'Open and completed by department',
          rows,
          num('open'),
          (r) => ({ departmentId: r.id }),
          { series: ['Open', 'Completed'], second: num('completed') },
        ),
        this.topChart(
          'overdueBy',
          'Overdue by department',
          rows,
          num('overdue'),
          (r) => ({ departmentId: r.id, metric: 'OVERDUE' }),
          { help: H.overdue },
        ),
        ...this.hoursChart(rows, 'departmentId', c),
        ...(members.length
          ? [
              this.topChart(
                'members',
                'Tasks by person',
                members,
                num('open'),
                (r) => ({ employeeId: r.id }),
                { series: ['Open', 'Completed'], second: num('completed'), help: H.assignments },
              ),
            ]
          : []),
        ...(projects.length
          ? [
              this.topChart('projects', 'Tasks by project', projects, num('total'), (r) => ({
                projectId: r.id,
              })),
            ]
          : []),
      ],
      table: this.table(
        c,
        'Departments',
        'Department',
        'departments',
        rows,
        [
          n('manager', 'Manager', undefined, 'text'),
          n('members', 'Members'),
          n('total', 'Tasks', 'ALL'),
          n('completed', 'Completed', 'COMPLETED'),
          n('pending', 'Pending', 'PENDING'),
          n('open', 'Active', 'OPEN'),
          n('overdue', 'Overdue', 'OVERDUE', 'number', H.overdue),
          n('unassigned', 'Unassigned', 'UNASSIGNED'),
          ...(c.approvals
            ? [
                n('approvalRequired', 'Approval required', 'APPROVAL_REQUIRED'),
                n('awaitingApproval', 'Awaiting approval', 'AWAITING_APPROVAL'),
              ]
            : []),
          n('completionRate', 'Completion', undefined, 'percent', H.completionRate),
          n('estimated', 'Estimated', undefined, 'duration', H.estimated),
          ...(c.time ? [n('actual', 'Recorded', undefined, 'duration', H.recorded)] : []),
        ],
        'departmentId',
        o,
      ),
      notes: ['A task of several departments counts in each of them.'],
    };
  }

  private async projectView(c: Context, facts: Facts, o: InsightOptions) {
    const rows = await this.entityRows(c, facts, 'PROJECT');
    const inAny = facts.tasks.filter((t) => t.projectId);
    const scoped: Facts = { ...facts, tasks: inAny, entries: entriesOf(facts, inAny) };
    const num =
      (k: string) =>
      (r: EntityRow): number =>
        Number(r.values[k] ?? 0);
    const n = (
      key: string,
      label: string,
      drill?: string,
      type: ColumnType = 'number',
      help?: string,
    ) => ({ key, label, type, drill, help });
    const one = c.config.scope.projectIds.length === 1;
    const members = one && c.people ? await this.entityRows(c, scoped, 'MEMBER') : [];
    const departments =
      one && this.views(c.a).includes('departments')
        ? await this.entityRows(c, scoped, 'DEPARTMENT')
        : [];
    const milestones = one
      ? await this.db.milestone.findMany({
          where: { workspaceId: c.a.workspaceId, projectId: c.config.scope.projectIds[0] },
          select: { id: true, title: true },
        })
      : [];
    const byMilestone = groupBy(
      inAny.filter((t) => t.milestoneId),
      (t) => t.milestoneId!,
    );
    return {
      metrics: this.coreMetrics(c, scoped, this.facts.totals(inAny)),
      charts: [
        this.statusChart(inAny),
        this.trendChart(c, inAny, o.trend),
        this.topChart(
          'projects',
          'Project completion',
          rows.filter((r) => r.values.completionRate !== null),
          num('completionRate'),
          (r) => ({ projectId: r.id }),
          { format: 'percent', series: ['Completed %'], help: H.completionRate },
        ),
        this.topChart(
          'overdueBy',
          'Overdue by project',
          rows,
          num('overdue'),
          (r) => ({ projectId: r.id, metric: 'OVERDUE' }),
          { help: H.overdue },
        ),
        ...this.hoursChart(rows, 'projectId', c),
        ...(members.length
          ? [
              this.topChart(
                'members',
                'Tasks by person',
                members,
                num('open'),
                (r) => ({ employeeId: r.id }),
                { series: ['Open', 'Completed'], second: num('completed'), help: H.assignments },
              ),
            ]
          : []),
        ...(departments.length
          ? [
              this.topChart(
                'departments',
                'Tasks by department',
                departments,
                num('total'),
                (r) => ({ departmentId: r.id }),
              ),
            ]
          : []),
        ...(milestones.length
          ? [
              this.topChart(
                'milestones',
                'Tasks by milestone',
                milestones.map((m) => {
                  const list = byMilestone.get(m.id) ?? [];
                  return {
                    id: m.id,
                    label: m.title,
                    avatarUrl: null,
                    note: null,
                    values: {
                      open: list.filter((t) => t.OPEN).length,
                      completed: list.filter((t) => t.COMPLETED).length,
                    },
                  };
                }),
                num('open'),
                (r) => ({ milestoneId: r.id }),
                { series: ['Open', 'Completed'], second: num('completed') },
              ),
            ]
          : []),
      ],
      table: this.table(
        c,
        'Projects',
        'Project',
        'projects',
        rows,
        [
          n('owner', 'Owner', undefined, 'text'),
          n('members', 'Members'),
          n('departments', 'Departments', undefined, 'text'),
          n('startDate', 'Start', undefined, 'date'),
          n('dueDate', 'Due', undefined, 'date'),
          n('projectStatus', 'Status', undefined, 'text'),
          n('projectPriority', 'Priority', undefined, 'text'),
          n('progress', 'Project progress', undefined, 'percent'),
          n('total', 'Tasks', 'ALL'),
          n('completed', 'Completed', 'COMPLETED'),
          n('pending', 'Pending', 'PENDING'),
          n('inProgress', 'In progress', 'IN_PROGRESS'),
          n('overdue', 'Overdue', 'OVERDUE', 'number', H.overdue),
          ...(c.approvals ? [n('awaitingApproval', 'Awaiting approval', 'AWAITING_APPROVAL')] : []),
          n('milestonesDone', 'Milestones done'),
          n('milestonesPending', 'Milestones pending'),
          n('estimated', 'Estimated', undefined, 'duration', H.estimated),
          ...(c.time ? [n('actual', 'Recorded', undefined, 'duration', H.recorded)] : []),
        ],
        'projectId',
        o,
      ),
    };
  }

  private async mineView(c: Context, facts: Facts, o: InsightOptions) {
    const me = c.a.userId;
    const mine = facts.tasks.filter((t) => (facts.people.get(t.id) ?? []).includes(me));
    const own: Facts = {
      ...facts,
      tasks: mine,
      entries: facts.entries.filter((e) => e.userId === me),
    };
    const t = this.facts.totals(mine);
    const assignedByMe = await this.assignedBy(c, me);
    const d = (metric: string): Drill => ({ relation: 'ASSIGNED_TO', metric });
    // Counted apart, so it never mixes into the other figures unless private tasks were included
    const [secret] = await c.db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM tasks t WHERE t.workspace_id = ${c.a.workspaceId} AND t.deleted_at IS NULL AND NOT t.is_archived
        AND t.created_by = ${me} AND ${PRIVATE_TASK}`;
    const recurring = mine.filter((x) => x.recurring && x.category !== 'CANCELLED');
    const pendingApprovals = c.approvals
      ? await this.db.approvalRequest.count({
          where: {
            workspaceId: c.a.workspaceId,
            requestedById: me,
            module: { not: 'IDEA' },
            status: { in: ['PENDING', 'IN_REVIEW'] },
          },
        })
      : null;
    return {
      metrics: [
        this.metric('assignedToMe', 'Assigned to me', mine.length, {
          drill: { relation: 'ASSIGNED_TO' },
        }),
        this.metric('assignedByMe', 'Assigned by me', assignedByMe, {
          drill: { relation: 'ASSIGNED_BY' },
        }),
        this.metric(
          'createdByMe',
          'Created by me',
          facts.tasks.filter((x) => x.createdBy === me).length,
          { drill: { relation: 'CREATED_BY' } },
        ),
        this.metric('pending', 'Pending', t.pending, { drill: d('PENDING') }),
        this.metric('inProgress', 'In progress', t.inProgress, { drill: d('IN_PROGRESS') }),
        this.metric('completed', 'Completed', t.completed, { drill: d('COMPLETED') }),
        this.metric('overdue', 'Overdue', t.overdue, { drill: d('OVERDUE'), help: H.overdue }),
        this.metric('dueToday', 'Due today', t.dueToday, { drill: d('DUE_TODAY') }),
        this.metric('upcoming', 'Due in the next 7 days', t.next7, { drill: d('DUE_NEXT_7_DAYS') }),
        this.metric('awaiting', 'Awaiting approval', t.awaitingApproval, {
          drill: d('AWAITING_APPROVAL'),
        }),
        this.metric('recurring', 'Recurring', t.recurring, { drill: d('RECURRING') }),
        this.metric('private', 'Private tasks', Number(secret?.n ?? 0), {
          drill: { metric: 'PRIVATE' },
          help: 'Only you can see these.',
        }),
        this.metric('completionRate', 'Completion rate', t.completionRate, {
          type: 'percent',
          help: H.completionRate,
        }),
        this.metric('onTimeRate', 'On-time rate', t.onTimeRate, {
          type: 'percent',
          help: H.onTimeRate,
        }),
        this.metric('avgCompletion', 'Average completion time', t.avgCompletion, {
          type: 'duration',
          help: H.avgCompletion,
        }),
        ...(c.time
          ? [
              this.metric('recorded', 'My recorded time', this.recorded(own.entries), {
                type: 'duration',
                help: H.recorded,
              }),
            ]
          : []),
        ...(pendingApprovals !== null
          ? [
              this.metric('pendingApprovals', 'My pending approval requests', pendingApprovals, {
                help: 'All open requests you submitted, whatever the period.',
              }),
            ]
          : []),
        this.metric(
          'recurringRate',
          'Recurring completion',
          rate(recurring.filter((x) => x.COMPLETED).length, recurring.length),
          { type: 'percent', help: H.recurringRate },
        ),
      ],
      charts: [
        this.statusChart(mine, { relation: 'ASSIGNED_TO' }),
        this.trendChart(c, mine, o.trend, { relation: 'ASSIGNED_TO' }),
        {
          ...this.priorityChart(mine),
          points: this.priorityChart(mine).points.map((p) => ({
            ...p,
            drill: { ...p.drill, relation: 'ASSIGNED_TO' as const },
          })),
        },
        {
          ...this.overdueChart(mine),
          points: this.overdueChart(mine).points.map((p) => ({
            ...p,
            drill: { ...p.drill, relation: 'ASSIGNED_TO' as const },
          })),
        },
      ],
    };
  }

  private async assignedBy(c: Context, me: string): Promise<number> {
    const [r] = await c.db.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(DISTINCT t.id) AS n FROM ${c.plan.from} WHERE ${c.plan.where}
        AND (t.assigned_by_id = ${me} OR EXISTS (SELECT 1 FROM task_assignments xb WHERE xb.task_id = t.id AND xb.assigned_by = ${me}))`;
    return Number(r?.n ?? 0);
  }

  private async deadlineView(c: Context, facts: Facts, o: InsightOptions) {
    const t = this.facts.totals(facts.tasks);
    const members = c.people ? await this.entityRows(c, facts, 'MEMBER') : [];
    const explicit =
      c.config.filters.statusKeys.length > 0 ||
      c.config.filters.hasDueDate !== 'ANY' ||
      c.config.filters.overdueBuckets.length > 0;
    return {
      metrics: [
        this.metric('overdue', 'Currently overdue', t.overdue, {
          drill: { metric: 'OVERDUE' },
          help: H.overdue,
        }),
        this.metric('delayed', 'Completed late', t.delayed, {
          drill: { metric: 'DELAYED' },
          help: H.delayed,
        }),
        this.metric('dueToday', 'Due today', t.dueToday, { drill: { metric: 'DUE_TODAY' } }),
        this.metric('next7', 'Due in the next 7 days', t.next7, {
          drill: { metric: 'DUE_NEXT_7_DAYS' },
          help: 'Tomorrow and the six days after it.',
        }),
        this.metric('noDueDate', 'Without a due date', t.noDueDate, {
          drill: { metric: 'NO_DUE_DATE' },
        }),
        this.metric('onTimeRate', 'On-time rate', t.onTimeRate, {
          type: 'percent',
          help: H.onTimeRate,
        }),
      ],
      charts: [
        this.overdueChart(facts.tasks),
        this.priorityChart(facts.tasks.filter((x) => x.OVERDUE)),
        ...(members.length
          ? [
              this.topChart(
                'overdueBy',
                'Overdue by person',
                members,
                (r) => Number(r.values.overdue),
                (r) => ({ employeeId: r.id, metric: 'OVERDUE' }),
                { help: H.assignments },
              ),
            ]
          : []),
      ].map((x) =>
        x.key === 'priority'
          ? {
              ...x,
              title: 'Overdue by priority',
              points: x.points.map((p) => ({ ...p, drill: { ...p.drill, metric: 'OVERDUE' } })),
            }
          : x,
      ),
      detail: await this.detail(c, DETAIL.deadlines!, null, o, {
        ...c.config,
        reportType: explicit ? 'TASK' : 'OVERDUE',
        mode: 'DEFAULT',
      }),
    };
  }

  private async timeView(c: Context, o: InsightOptions) {
    const rows = await c.db.$queryRaw<
      Array<{ id: string }>
    >`SELECT e.id FROM ${c.plan.from} WHERE ${c.plan.where} LIMIT 200000`;
    const entries = await this.facts.entries(
      c.db,
      c.a,
      sql`e.id = ANY(${textArray(rows.map((r) => r.id))})`,
    );
    const taskIds = Array.from(new Set(entries.map((e) => e.taskId)));
    const tasks = await c.db.$queryRaw<
      Array<{
        id: string;
        key: string;
        title: string;
        projectId: string | null;
        estimated: number | null;
      }>
    >`
      SELECT t.id, t.task_key AS key, t.title, t.project_id AS "projectId", t.estimated_minutes AS estimated FROM tasks t WHERE t.id = ANY(${textArray(taskIds)})`;
    const departments = await c.db.$queryRaw<Array<{ t: string; k: string }>>`
      SELECT td.task_id AS t, td.department_id AS k FROM task_departments td WHERE td.task_id = ANY(${textArray(taskIds)})
      UNION SELECT t.id, t.department_id FROM tasks t WHERE t.id = ANY(${textArray(taskIds)}) AND t.department_id IS NOT NULL`;
    const time = sumTime(entries);
    const finished = entries.filter(
      (e) => e.endedAt && e.durationSeconds !== null && e.approvalStatus !== 'REJECTED',
    );
    const estimates = tasks.flatMap((t) => (t.estimated === null ? [] : [t.estimated * 60]));
    const estimated = estimates.length ? estimates.reduce((x, y) => x + y, 0) : null;
    const withEstimate = new Set(tasks.filter((t) => t.estimated !== null).map((t) => t.id));
    const recordedOfEstimated = sumTime(entries.filter((e) => withEstimate.has(e.taskId))).total;
    const grouping = !o.groupBy || o.groupBy === 'NONE' ? 'EMPLOYEE' : o.groupBy;
    const groups = await this.timeGroups(c, entries, tasks, departments, grouping);
    return {
      metrics: [
        this.metric('recorded', 'Recorded time', time.total, {
          type: 'duration',
          help: H.recorded,
        }),
        this.metric('sessions', 'Work sessions', time.sessions),
        this.metric(
          'average',
          'Average session',
          finished.length
            ? Math.round(finished.reduce((n, e) => n + e.durationSeconds!, 0) / finished.length)
            : null,
          { type: 'duration', help: 'Finished, not rejected sessions.' },
        ),
        this.metric('running', 'Running sessions', entries.filter((e) => !e.endedAt).length),
        this.metric('corrected', 'Corrected sessions', entries.filter((e) => e.corrected).length),
        this.metric('estimated', 'Estimated for these tasks', estimated, {
          type: 'duration',
          help: H.estimated,
        }),
        this.metric(
          'variance',
          'Time variance',
          estimated !== null && recordedOfEstimated !== null
            ? recordedOfEstimated - estimated
            : null,
          { type: 'duration', help: H.variance },
        ),
        this.metric('billable', 'Billable', time.billable, { type: 'duration' }),
        this.metric('nonBillable', 'Non-billable', time.nonBillable, { type: 'duration' }),
      ],
      charts: [
        {
          key: 'groups',
          title: `Recorded time by ${grouping.toLowerCase()}`,
          kind: ['DAY', 'WEEK', 'MONTH'].includes(grouping) ? ('line' as const) : ('bar' as const),
          format: 'duration' as const,
          series: ['Recorded'],
          help: H.recorded,
          points: (['DAY', 'WEEK', 'MONTH'].includes(grouping)
            ? groups.slice(-60)
            : groups
                .slice()
                .sort((x, y) => Number(y.values.recorded ?? 0) - Number(x.values.recorded ?? 0))
                .slice(0, 15)
          ).map((g) => ({
            key: g.id,
            label: g.label,
            value: Number(g.values.recorded ?? 0),
            drill: this.timeDrill(g.id, grouping, c),
          })),
        },
      ],
      table: this.timeTable(groups, grouping),
      detail: await this.detail(c, DETAIL.time!, null, {
        ...o,
        page: o.page,
        pageSize: o.pageSize,
      }),
      notes: [
        'Totals of groups can exceed the overall total only where one session belongs to several departments.',
        'Break duration is not recorded by time tracking.',
      ],
    };
  }

  private timeDrill(id: string, g: Grouping, c: Context): Drill | undefined {
    if (g === 'EMPLOYEE') return { employeeId: id };
    if (g === 'DEPARTMENT') return { departmentId: id };
    if (g === 'PROJECT') return { projectId: id };
    if (g === 'DAY' || g === 'WEEK' || g === 'MONTH')
      return this.keyRange(id, g.toLowerCase() as 'day', c);
    return undefined;
  }

  async timeGroups(
    c: Context,
    entries: FactEntry[],
    tasks: Array<{ id: string; key: string; title: string; projectId: string | null }>,
    departments: Array<{ t: string; k: string }>,
    g: Grouping,
  ): Promise<EntityRow[]> {
    const task = new Map(tasks.map((t) => [t.id, t]));
    const dept = new Map<string, string[]>();
    departments.forEach((d) => dept.set(d.t, [...(dept.get(d.t) ?? []), d.k]));
    const labels = new Map<string, string>();
    if (g === 'EMPLOYEE') {
      const users = await this.db.user.findMany({
        where: { id: { in: Array.from(new Set(entries.map((e) => e.userId))) } },
        select: { id: true, displayName: true },
      });
      users.forEach((u) => labels.set(u.id, u.displayName || 'Member'));
    } else if (g === 'PROJECT') {
      const ids = Array.from(
        new Set(tasks.map((t) => t.projectId).filter((x): x is string => Boolean(x))),
      );
      (
        await this.db.project.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })
      ).forEach((p) => labels.set(p.id, p.name));
      labels.set('none', 'Without a project');
    } else if (g === 'DEPARTMENT') {
      (
        await this.db.department.findMany({
          where: { workspaceId: c.a.workspaceId },
          select: { id: true, name: true },
        })
      ).forEach((d) => labels.set(d.id, d.name));
      labels.set('none', 'Without a department');
    } else if (g === 'TASK') tasks.forEach((t) => labels.set(t.id, `${t.key} ${t.title}`));
    const keys = (e: FactEntry): string[] => {
      switch (g) {
        case 'EMPLOYEE':
          return [e.userId];
        case 'TASK':
          return [e.taskId];
        case 'PROJECT':
          return [task.get(e.taskId)?.projectId ?? 'none'];
        case 'DEPARTMENT':
          return dept.get(e.taskId) ?? ['none'];
        case 'NONE':
          return ['all'];
        default:
          return [this.dateKey(e.startedAt, g.toLowerCase() as 'day', c)];
      }
    };
    const by = new Map<string, FactEntry[]>();
    for (const e of entries) for (const k of keys(e)) by.set(k, [...(by.get(k) ?? []), e]);
    const rows = Array.from(by, ([id, list]) => {
      const t = sumTime(list);
      return {
        id,
        label: labels.get(id) ?? id,
        avatarUrl: null,
        note: null,
        values: {
          recorded: t.total,
          sessions: t.sessions,
          billable: t.billable,
          nonBillable: t.nonBillable,
          running: list.filter((e) => !e.endedAt).length,
          corrected: list.filter((e) => e.corrected).length,
        } as Record<string, Cell>,
      };
    });
    return rows.sort((x, y) => x.label.localeCompare(y.label));
  }

  private timeTable(groups: EntityRow[], g: Grouping): InsightTable {
    const columns: InsightColumn[] = [
      { key: 'recorded', label: 'Recorded', type: 'duration', help: H.recorded },
      { key: 'sessions', label: 'Sessions', type: 'number' },
      { key: 'billable', label: 'Billable', type: 'duration' },
      { key: 'nonBillable', label: 'Non-billable', type: 'duration' },
      { key: 'running', label: 'Running', type: 'number' },
      { key: 'corrected', label: 'Corrected', type: 'number' },
    ];
    return {
      title: `Subtotals by ${g.toLowerCase()}`,
      labelHeading: words(g),
      columns,
      rows: groups.slice(0, 500).map((r) => ({
        id: r.id,
        label: r.label,
        cells: columns.map((x) => r.values[x.key] ?? null),
        drills: columns.map(() => null),
      })),
      meta: { total: groups.length, page: 1, pageSize: 500, totalPages: 1 },
    };
  }

  private async approvalView(c: Context, o: InsightOptions) {
    const requests = await c.db.$queryRaw<
      Array<{ status: string; version: number; taskId: string }>
    >`
      SELECT q.status, q.submission_version AS version, q.task_id AS "taskId" FROM ${c.plan.from} WHERE ${c.plan.where} LIMIT 100000`;
    const [review] = await c.db.$queryRaw<
      Array<{ avg: number | null; n: bigint; changes: bigint }>
    >`
      SELECT avg(GREATEST(0, EXTRACT(EPOCH FROM (d.decided_at - COALESCE(s.submitted_at, q.requested_at)))))::float8 AS avg, count(*) AS n,
        count(*) FILTER (WHERE d.decision = 'REQUEST_CHANGES') AS changes
      FROM ${c.plan.from} JOIN approval_decisions d ON d.request_id = q.id
      LEFT JOIN approval_submissions s ON s.request_id = q.id AND s.version = d.submission_version WHERE ${c.plan.where}`;
    const by = groupBy(requests, (r) => r.status);
    const count = (...s: string[]): number => s.reduce((n, k) => n + (by.get(k)?.length ?? 0), 0);
    const m = (key: string, label: string, value: number, status: string): Metric =>
      this.metric(key, label, value, { drill: { approvalStatus: status } });
    return {
      metrics: [
        this.metric('requests', 'Approval requests', requests.length, {
          drill: { metric: 'ALL' },
          help: 'Requests, not tasks: one task can have several.',
        }),
        this.metric('tasks', 'Tasks with requests', new Set(requests.map((r) => r.taskId)).size, {
          drill: { metric: 'ALL' },
          help: 'Each task once.',
        }),
        m('pending', 'Pending', count('PENDING'), 'PENDING'),
        m('inReview', 'In review', count('IN_REVIEW'), 'IN_REVIEW'),
        m('approved', 'Approved', count('APPROVED'), 'APPROVED'),
        m('rejected', 'Rejected', count('REJECTED'), 'REJECTED'),
        m('changes', 'Waiting for changes', count('CHANGES_REQUESTED'), 'CHANGES_REQUESTED'),
        this.metric('revisions', 'Revision decisions', Number(review?.changes ?? 0), {
          help: 'Decisions that asked for changes, across all attempts.',
        }),
        this.metric(
          'resubmitted',
          'Resubmitted requests',
          requests.filter((r) => r.version > 1).length,
          { drill: { metric: 'RESUBMITTED' } },
        ),
        this.metric(
          'attempts',
          'Attempts',
          requests.reduce((n, r) => n + r.version, 0),
          { help: 'Submissions, the first one included.' },
        ),
        this.metric(
          'duration',
          'Average review time',
          review?.avg === null || review?.avg === undefined ? null : Math.round(review.avg),
          { type: 'duration', help: H.approvalDuration },
        ),
      ],
      charts: [
        {
          key: 'approval',
          title: 'Approval status',
          kind: 'donut' as const,
          format: 'number' as const,
          series: ['Requests'],
          points: Array.from(by, ([k, l]) => ({
            key: k,
            label: words(k),
            value: l.length,
            drill: { approvalStatus: k },
          })),
        },
      ],
      detail: await this.detail(c, DETAIL.approvals!, null, o),
    };
  }

  private async recurringView(c: Context, o: InsightOptions) {
    const f = taskFlags(c.now, c.edges);
    const [n] = await c.db.$queryRaw<Array<Record<string, bigint>>>`
      SELECT count(*) AS generated, count(*) FILTER (WHERE ${f.COMPLETED}) AS completed, count(*) FILTER (WHERE ${f.OVERDUE}) AS overdue,
        count(*) FILTER (WHERE ${f.OPEN} AND NOT COALESCE(${f.OVERDUE}, false)) AS pending, count(*) FILTER (WHERE ${f.CANCELLED}) AS cancelled,
        count(*) FILTER (WHERE o.status = 'SKIPPED') AS skipped
      FROM ${c.plan.from} WHERE ${c.plan.where}`;
    const rulesConfig: ReportConfig = {
      ...c.config,
      mode: 'CONFIGURATION',
      period: { ...c.config.period, preset: 'ALL_TIME' },
    };
    const rulesPlan = await this.query.plan(
      c.a,
      rulesConfig,
      { ...c.period, start: null, end: null },
      c.now,
    );
    const [r] = await c.db.$queryRaw<Array<Record<string, bigint>>>`
      SELECT count(*) FILTER (WHERE rr.status = 'ACTIVE') AS active, count(*) FILTER (WHERE rr.status = 'PAUSED') AS paused,
        count(*) FILTER (WHERE rr.status = 'ACTIVE' AND rr.next_occurrence_at > ${utc(c.now)}) AS upcoming
      FROM ${rulesPlan.from} WHERE ${rulesPlan.where}`;
    const untilConfig: ReportConfig = {
      ...c.config,
      reportType: 'UNTIL_DONE',
      mode: 'DEFAULT',
      period: {
        ...c.config.period,
        basis: c.config.period.basis === 'OCCURRENCE' ? 'CREATED' : c.config.period.basis,
      },
    };
    const untilPlan = await this.query.plan(c.a, untilConfig, c.period, c.now);
    const until = this.facts.totals(
      (await this.facts.load(c.db, c.a, untilPlan, c.now, c.edges, false)).tasks,
    );
    const g = (k: string): number => Number(n?.[k] ?? 0);
    const section = o.section ?? 'occurrences';
    return {
      metrics: [
        this.metric('active', 'Active templates', Number(r?.active ?? 0)),
        this.metric('paused', 'Paused templates', Number(r?.paused ?? 0)),
        this.metric('generated', 'Generated occurrences', g('generated'), {
          drill: { metric: 'ALL' },
        }),
        this.metric('completed', 'Completed occurrences', g('completed'), {
          drill: { metric: 'COMPLETED' },
        }),
        this.metric('pending', 'Pending occurrences', g('pending'), {
          drill: { metric: 'OPEN_NOT_OVERDUE' },
          help: 'Not finished and not overdue.',
        }),
        this.metric('overdue', 'Overdue occurrences', g('overdue'), {
          drill: { metric: 'OVERDUE' },
          help: H.overdue,
        }),
        this.metric('missed', 'Missed occurrences', g('skipped') || null, { help: H.missed }),
        this.metric('upcoming', 'Upcoming occurrences', Number(r?.upcoming ?? 0), {
          help: 'Active templates with a next date.',
        }),
        this.metric(
          'rate',
          'Recurring completion rate',
          rate(g('completed'), g('generated') - g('cancelled')),
          { type: 'percent', help: H.recurringRate },
        ),
        this.metric('untilDone', 'Until-done tasks', until.total),
        this.metric('untilOpen', 'Until-done, still open', until.open),
        this.metric('untilOverdue', 'Until-done, overdue', until.overdue),
      ],
      charts: [
        {
          key: 'occurrences',
          title: 'Occurrences',
          kind: 'donut' as const,
          format: 'number' as const,
          series: ['Occurrences'],
          points: [
            ['completed', 'Completed', 'COMPLETED'],
            ['pending', 'Pending', 'OPEN_NOT_OVERDUE'],
            ['overdue', 'Overdue', 'OVERDUE'],
            ['cancelled', 'Cancelled', 'CANCELLED'],
          ]
            .map(([k, label, metric]) => ({ key: k, label, value: g(k), drill: { metric } }))
            .filter((p) => p.value),
        },
      ],
      detail:
        section === 'templates'
          ? await this.detail(c, TEMPLATE_COLUMNS, null, o, rulesConfig)
          : section === 'until_done'
            ? await this.detail(c, UNTIL_DONE_COLUMNS, null, o, untilConfig)
            : await this.detail(c, DETAIL.recurring!, null, o),
    };
  }

  // ------------------------------------------------------------------ Generated reports

  /** Rows of a totals report: one per member, department or project. */
  async totalsRows(kind: EntityKind, s: { facts: Facts; context: Context }): Promise<EntityRow[]> {
    return (await this.entityRows(s.context, s.facts, kind)).sort((x, y) =>
      x.label.localeCompare(y.label),
    );
  }

  /** Statistics of one snapshot, from the moment its rows are read. */
  async snapshot(
    a: ReportActor,
    config: ReportConfig,
    plan: ReportPlan,
    period: ResolvedPeriod,
    now: Date,
    db: Db,
  ): Promise<{
    metrics: Metric[];
    charts: Chart[];
    groups: InsightTable | null;
    facts: Facts;
    context: Context;
  }> {
    const usesTime = plan.requiredPermissions.includes(PermissionKey.TIME_TRACKING_READ);
    const usesApprovals = plan.requiredPermissions.includes(PermissionKey.APPROVAL_READ);
    const c: Context = {
      a,
      config,
      plan,
      period,
      now,
      db,
      edges: dayEdges(now, period.timezone, period.weekStartsOn ?? 1),
      // A summary holds only what the selected columns already allow
      time: usesTime,
      approvals: usesApprovals,
      people:
        a.permissions.has(PermissionKey.REPORTS_VIEW_EMPLOYEE) &&
        this.views(a).includes('employees'),
    };
    const strip = (m: Metric[]): Metric[] => m.map((x) => ({ ...x, drill: undefined }));
    const stripCharts = (l: Chart[]): Chart[] =>
      l.map((x) => ({ ...x, points: x.points.map((p) => ({ ...p, drill: undefined })) }));
    const empty: Facts = { tasks: [], people: new Map(), departments: new Map(), entries: [] };
    if (a.audience === 'CLIENT') {
      const facts = await this.facts.load(db, a, plan, now, c.edges, false);
      const t = this.facts.totals(facts.tasks);
      return {
        metrics: strip(
          this.coreMetrics(c, facts, t).filter((m) =>
            ['total', 'completed', 'pending', 'inProgress', 'overdue', 'completionRate'].includes(
              m.key,
            ),
          ),
        ),
        charts: stripCharts([this.statusChart(facts.tasks)]),
        groups: null,
        facts,
        context: c,
      };
    }
    if (plan.source === 'TIME_ENTRY') {
      const v = await this.timeView(c, { groupBy: config.output.groupBy, page: 1, pageSize: 1 });
      return {
        metrics: strip(v.metrics),
        charts: stripCharts(v.charts),
        groups: config.output.groupBy === 'NONE' ? null : v.table,
        facts: empty,
        context: c,
      };
    }
    if (plan.source === 'APPROVAL_REQUEST' || plan.source === 'APPROVAL_ATTEMPT') {
      const request =
        plan.source === 'APPROVAL_REQUEST'
          ? plan
          : await this.query.plan(
              a,
              { ...config, mode: 'REQUESTS', columns: [{ key: 'task_key', label: null }] },
              period,
              now,
            );
      const v = await this.approvalView({ ...c, plan: request }, { page: 1, pageSize: 1 });
      return {
        metrics: strip(v.metrics),
        charts: stripCharts(v.charts),
        groups: null,
        facts: empty,
        context: c,
      };
    }
    const facts = await this.facts.load(db, a, plan, now, c.edges, c.time);
    const t = this.facts.totals(facts.tasks);
    return {
      metrics: strip(this.coreMetrics(c, facts, t)),
      charts: stripCharts([
        this.statusChart(facts.tasks),
        this.trendChart(c, facts.tasks),
        this.priorityChart(facts.tasks),
        this.overdueChart(facts.tasks),
        ...(c.approvals ? [this.approvalChart(facts.tasks)] : []),
      ]).filter((x) => x.points.some((p) => p.value || p.value2)),
      groups: null,
      facts,
      context: c,
    };
  }
}

function entriesOf(facts: Facts, tasks: Fact[]): FactEntry[] {
  const ids = new Set(tasks.map((t) => t.id));
  return facts.entries.filter((e) => ids.has(e.taskId));
}

/** Math.max over very long lists overflows the call stack. */
function minmax(values: number[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}
