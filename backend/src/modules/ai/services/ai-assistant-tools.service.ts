import { Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { RegisteredTool, ToolExecutionContext } from '../core/ai-tools';
import { AiToolRegistryService } from './ai-tool-registry.service';

/** Features that may offer the read-only workspace lookups. */
export const ASSISTANT_TOOL_FEATURES = ['assistant.ask'];

const REPORT_PRESETS = [
  'THIS_WEEK',
  'LAST_WEEK',
  'LAST_7_DAYS',
  'THIS_MONTH',
  'LAST_MONTH',
  'LAST_30_DAYS',
] as const;

/** The fields the lookups read from existing services' results (everything else is ignored). */
interface TaskLike {
  workspaceId?: string;
  taskKey?: string | null;
  title?: unknown;
  dueDate?: string | Date | null;
  priority?: string | null;
  status?: { name?: string | null; category?: string | null } | null;
  project?: { name?: string | null } | null;
}
interface ProjectLike {
  workspaceId?: string;
  name?: unknown;
  status?: string | null;
  progress?: unknown;
  taskCount?: number | null;
  completedTaskCount?: number | null;
  overdueTaskCount?: number | null;
  targetDate?: string | Date | null;
  endDate?: string | Date | null;
}
interface AttendanceLike {
  date?: string | Date | null;
  status?: string | null;
  checkInAt?: string | Date | null;
  checkOutAt?: string | Date | null;
  checkIn?: string | Date | null;
  checkOut?: string | Date | null;
}
interface TasksReader {
  queryTasks(userId: string, dto: Record<string, unknown>): Promise<unknown>;
}
const rowsOf = <T>(r: unknown): T[] => {
  if (Array.isArray(r)) return r as T[];
  const o = (r || {}) as { data?: unknown; items?: unknown };
  return (Array.isArray(o.data) ? o.data : Array.isArray(o.items) ? o.items : []) as T[];
};

const day = (d: Date | null, zone: string): string | null =>
  d
    ? new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(d)
    : null;

/** The few fields a task lookup returns: no descriptions, comments or attachments (they are untrusted text). */
function taskRow(t: TaskLike, zone: string, now: Date) {
  const due = t?.dueDate ? new Date(t.dueDate) : null;
  const category = t?.status?.category ?? null;
  return {
    ref: t?.taskKey ?? null,
    title: String(t?.title ?? '').slice(0, 160),
    status: t?.status?.name ?? null,
    statusCategory: category,
    priority: t?.priority ?? null,
    project: t?.project?.name ?? null,
    due: day(due, zone),
    overdue: Boolean(due && due < now && category !== 'DONE' && category !== 'CANCELLED'),
  };
}

/**
 * The read-only lookups offered to `assistant.ask` (Part 03). Every tool calls an existing application service as
 * the authenticated caller, so the same permission, visibility and workspace rules as the screens apply; the
 * services are resolved lazily (the AI module is global and must not import feature modules). No tool writes.
 */
@Injectable()
export class AiAssistantToolsService implements OnModuleInit {
  constructor(
    private readonly registry: AiToolRegistryService,
    private readonly moduleRef: ModuleRef,
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  private svc<T>(path: string, name: string): T {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return this.moduleRef.get(require(path)[name], { strict: false }) as T;
  }

  private async zone(workspaceId: string): Promise<string> {
    const w = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    return w?.timezone || 'UTC';
  }

  private can(ctx: ToolExecutionContext, permission: PermissionKey) {
    return this.authz
      .can(ctx.userId, permission, { workspaceId: ctx.workspaceId })
      .then((ok) => (ok ? null : 'You do not have permission for this lookup.'));
  }

  private async myTasks(ctx: ToolExecutionContext, statusCategory: string, limit: number) {
    const tasks = this.svc<TasksReader>('../../tasks/services/tasks.service', 'TasksService');
    const r = await tasks.queryTasks(ctx.userId, {
      workspaceId: ctx.workspaceId,
      scope: 'MINE',
      mineMode: 'ASSIGNED_TO_ME',
      statusCategory,
      sortBy: statusCategory === 'DONE' ? 'completedAt' : 'dueDate',
      sortDirection: statusCategory === 'DONE' ? 'desc' : 'asc',
      limit,
    });
    const rows = rowsOf<TaskLike>(r);
    // Defence in depth: nothing from another workspace is ever returned, even if a service misbehaved
    return rows.filter((t) => !t?.workspaceId || t.workspaceId === ctx.workspaceId);
  }

  onModuleInit(): void {
    const tools: RegisteredTool[] = [
      {
        name: 'list_my_tasks',
        description:
          'Tasks assigned to the person asking. filter: OPEN (not finished), TODAY (due today or overdue), OVERDUE, DONE (recently finished).',
        parameters: {
          type: 'object',
          properties: {
            filter: { type: 'string', enum: ['OPEN', 'TODAY', 'OVERDUE', 'DONE'] },
            limit: { type: 'integer', minimum: 1, maximum: 20 },
          },
          required: ['filter'],
          additionalProperties: false,
        },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'PERSONAL',
        timeoutMs: 6_000,
        maxResultChars: 6_000,
        authorize: (ctx) => this.can(ctx, PermissionKey.TASK_READ),
        execute: async (
          ctx,
          args: { filter: 'OPEN' | 'TODAY' | 'OVERDUE' | 'DONE'; limit?: number },
        ) => {
          const limit = args.limit ?? 10;
          const zone = await this.zone(ctx.workspaceId);
          const now = new Date();
          const found =
            args.filter === 'DONE'
              ? await this.myTasks(ctx, 'DONE', limit)
              : (
                  await Promise.all(['ACTIVE', 'NOT_STARTED'].map((c) => this.myTasks(ctx, c, 30)))
                ).flat();
          let rows = found.map((t) => taskRow(t, zone, now));
          if (args.filter === 'OVERDUE') rows = rows.filter((t) => t.overdue);
          if (args.filter === 'TODAY') {
            const today = day(now, zone)!.slice(0, 10);
            rows = rows.filter((t) => t.overdue || (t.due && t.due.slice(0, 10) === today));
          }
          return { timezone: zone, count: rows.length, tasks: rows.slice(0, limit) };
        },
      },
      {
        name: 'upcoming_deadlines',
        description:
          'Unfinished tasks assigned to the person asking that are due within the next N days (1–30).',
        parameters: {
          type: 'object',
          properties: { days: { type: 'integer', minimum: 1, maximum: 30 } },
          required: ['days'],
          additionalProperties: false,
        },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'PERSONAL',
        timeoutMs: 6_000,
        maxResultChars: 6_000,
        authorize: (ctx) => this.can(ctx, PermissionKey.TASK_READ),
        execute: async (ctx, args: { days: number }) => {
          const zone = await this.zone(ctx.workspaceId);
          const now = new Date();
          const until = new Date(now.getTime() + args.days * 86_400_000);
          const found = (
            await Promise.all(['ACTIVE', 'NOT_STARTED'].map((c) => this.myTasks(ctx, c, 30)))
          ).flat();
          const rows = found
            .filter((t) => t?.dueDate && new Date(t.dueDate) <= until)
            .map((t) => taskRow(t, zone, now))
            .slice(0, 15);
          return { timezone: zone, days: args.days, count: rows.length, tasks: rows };
        },
      },
      {
        name: 'find_task_status',
        description:
          'Status of tasks the person may open, found by task key (for example TSK-12) or words of the title. Returns at most 5 matches.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', minLength: 2, maxLength: 120 } },
          required: ['query'],
          additionalProperties: false,
        },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'WORKSPACE',
        timeoutMs: 6_000,
        maxResultChars: 4_000,
        authorize: (ctx) => this.can(ctx, PermissionKey.TASK_READ),
        execute: async (ctx, args: { query: string }) => {
          const tasks = this.svc<TasksReader>('../../tasks/services/tasks.service', 'TasksService');
          const zone = await this.zone(ctx.workspaceId);
          // queryTasks applies the caller's task visibility (project access, department scope, privacy)
          const r = await tasks.queryTasks(ctx.userId, {
            workspaceId: ctx.workspaceId,
            search: args.query,
            limit: 5,
          });
          const rows = rowsOf<TaskLike>(r).filter(
            (t) => !t?.workspaceId || t.workspaceId === ctx.workspaceId,
          );
          return { matches: rows.slice(0, 5).map((t) => taskRow(t, zone, new Date())) };
        },
      },
      {
        name: 'my_attendance',
        description:
          "The person's own attendance: today's record and a summary of the last 7 days. Nobody else's attendance is available.",
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'PERSONAL',
        timeoutMs: 6_000,
        maxResultChars: 4_000,
        // The service enforces self-service access (a 403 there becomes a refusal)
        authorize: async () => null,
        execute: async (ctx) => {
          const svc = this.svc<{
            getMyAttendance(
              userId: string,
              workspaceId: string,
            ): Promise<{
              todayRecord?: AttendanceLike | null;
              recentRecords?: AttendanceLike[];
              scheduleHint?: unknown;
            } | null>;
          }>('../../hrms/services/my-workplace.service', 'MyWorkplaceService');
          const r = await svc.getMyAttendance(ctx.userId, ctx.workspaceId);
          const pick = (rec: AttendanceLike | null | undefined) =>
            rec
              ? {
                  date: rec.date ? new Date(rec.date).toISOString().slice(0, 10) : null,
                  status: rec.status ?? null,
                  checkInAt: rec.checkInAt ?? rec.checkIn ?? null,
                  checkOutAt: rec.checkOutAt ?? rec.checkOut ?? null,
                }
              : null;
          return {
            today: pick(r?.todayRecord) ?? 'No attendance recorded today.',
            last7Days: (r?.recentRecords || []).slice(0, 7).map(pick),
            workHours: r?.scheduleHint ?? null,
          };
        },
      },
      {
        name: 'project_progress',
        description:
          'Progress of projects the person may open, found by project name. Returns at most 5 projects with task counts.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string', minLength: 2, maxLength: 120 } },
          required: ['name'],
          additionalProperties: false,
        },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'WORKSPACE',
        timeoutMs: 8_000,
        maxResultChars: 4_000,
        authorize: (ctx) => this.can(ctx, PermissionKey.PROJECT_READ),
        execute: async (ctx, args: { name: string }) => {
          const projects = this.svc<{
            listProjects(
              userId: string,
              workspaceId: string,
              query: Record<string, unknown>,
            ): Promise<ProjectLike[]>;
          }>('../../projects/services/projects.service', 'ProjectsService');
          // listProjects applies project membership and visibility for this person
          const rows = await projects.listProjects(ctx.userId, ctx.workspaceId, {
            search: args.name,
            limit: 5,
          });
          return {
            projects: (rows || [])
              .filter((p) => !p?.workspaceId || p.workspaceId === ctx.workspaceId)
              .slice(0, 5)
              .map((p) => ({
                name: String(p.name ?? '').slice(0, 120),
                status: p.status ?? null,
                progressPercent: typeof p.progress === 'number' ? p.progress : null,
                tasks: p.taskCount ?? null,
                completedTasks: p.completedTaskCount ?? null,
                overdueTasks: p.overdueTaskCount ?? null,
                targetDate: p.targetDate ?? p.endDate ?? null,
              })),
          };
        },
      },
      {
        name: 'report_metrics',
        description:
          'Task metrics from the Report Center for a period, optionally with the period before it for comparison. Figures only; null means no data, not zero.',
        parameters: {
          type: 'object',
          properties: {
            period: { type: 'string', enum: [...REPORT_PRESETS] },
            compare: { type: 'boolean' },
          },
          required: ['period', 'compare'],
          additionalProperties: false,
        },
        features: ASSISTANT_TOOL_FEATURES,
        sensitivity: 'AGGREGATE',
        timeoutMs: 10_000,
        maxResultChars: 8_000,
        authorize: (ctx) => this.can(ctx, PermissionKey.REPORTS_VIEW),
        execute: async (
          ctx,
          args: { period: (typeof REPORT_PRESETS)[number]; compare: boolean },
        ) => {
          const reports = this.svc<{
            metricsFor(
              workspaceId: string,
              userId: string,
              input: { preset: (typeof REPORT_PRESETS)[number]; compare: boolean },
            ): Promise<unknown>;
          }>('../../reports/ai/report-ai.service', 'ReportAiService');
          return reports.metricsFor(ctx.workspaceId, ctx.userId, {
            preset: args.period,
            compare: args.compare,
          });
        },
      },
    ];
    for (const t of tools) if (!this.registry.has(t.name)) this.registry.register(t);
  }
}
