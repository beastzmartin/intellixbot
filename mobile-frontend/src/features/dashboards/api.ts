/**
 * Home dashboard bindings.
 *
 *  - GET /workspaces/{id}/dashboard-summary (productivity-views, workspace.read):
 *    task totals within the person's task scope, projects, recent tasks, recent
 *    project activity (activity.view) and team workload (workload.read).
 *  - GET /me/tasks?filter=upcoming (productivity-views getMyTasks).
 *  - Custom dashboards (dashboards.service.ts): list + POST /dashboards/{id}/query.
 *    Only the server's widget types are rendered; the mobile app is read-only
 *    here (no dashboard builder).
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import {MyTasksResponseSchema, type TaskRow} from '../tasks/api/schemas';
import type {ConfirmedScope} from '../workspaces/types';

const num = z.number();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();
const named = z.object({displayName: nstr}).nullable().optional();

export const DashboardSummarySchema = z.object({
  metrics: z.object({
    totalTasks: num,
    activeTasks: num,
    completedTasks: num,
    overdueTasks: num,
    completionRate: num,
    activeProjects: num,
    totalProjects: num,
    totalMembers: num,
    priorityBreakdown: z.object({urgent: num, high: num, medium: num, low: num}),
  }),
  projectWidgets: z.object({
    departmentProjects: z
      .array(z.object({id: z.string(), name: z.string(), projectCount: num, memberCount: num}))
      .optional()
      .default([]),
    employeeWorkload: z
      .array(
        z.object({
          userId: z.string(),
          displayName: z.string(),
          avatarUrl: nstr,
          activeTasks: num,
          overdueTasks: num,
          estimatedHours: num,
        }),
      )
      .optional()
      .default([]),
    recentProjectActivity: z
      .array(
        z.object({
          id: z.string(),
          activityType: z.string(),
          fieldChanged: nstr,
          createdAt: z.string(),
          actor: named,
          project: z.object({name: nstr}).nullable().optional(),
        }),
      )
      .optional()
      .default([]),
  }),
});
export type DashboardSummary = z.infer<typeof DashboardSummarySchema>;

export function fetchDashboardSummary(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<DashboardSummary> | null> {
  return scopedRead(scope, apiPaths.workspaceDashboardSummary(scope.workspaceId), DashboardSummarySchema, {signal});
}

/**
 * /me/tasks is not workspace-scoped by path: the server isolates by the
 * `workspaceId` query, and rows are filtered again here so another
 * workspace's tasks never show on this dashboard.
 */
export async function fetchUpcomingTasks(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<TaskRow[]> | null> {
  const res = await scopedRead(scope, apiPaths.meTasks(), MyTasksResponseSchema, {
    signal,
    query: {filter: 'upcoming', workspaceId: scope.workspaceId},
  });
  if (res == null || !res.ok) {
    return res;
  }
  return {...res, data: res.data.filter(t => t.workspaceId === scope.workspaceId)};
}

// ------------------------------------------------------------------ custom dashboards

export const SUPPORTED_WIDGET_TYPES = [
  'KPI_CARD',
  'TASK_LIST',
  'BAR_CHART',
  'LINE_CHART',
  'DONUT_CHART',
  'WORKLOAD_SUMMARY',
  'APPROVAL_QUEUE',
  'RECENT_ACTIVITY',
] as const;
export type SupportedWidgetType = (typeof SUPPORTED_WIDGET_TYPES)[number];

export const DashboardListSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    isDefault: z.boolean().optional().default(false),
    visibility: nstr,
    widgets: z.array(z.object({id: z.string(), widgetType: z.string(), title: z.string()})).optional().default([]),
  }),
);
export type DashboardListItem = z.infer<typeof DashboardListSchema>[number];

export const DashboardQuerySchema = z.object({
  dashboardId: z.string(),
  refreshedAt: z.string(),
  widgetData: z.record(z.unknown()),
});
export type DashboardQuery = z.infer<typeof DashboardQuerySchema>;

export const KpiWidgetDataSchema = z.object({total: num, completed: num, overdue: num, completionRate: nnum});
export const TaskListWidgetDataSchema = z.array(
  z.object({
    id: z.string(),
    taskKey: nstr,
    title: z.string(),
    priority: nstr,
    dueDate: nstr,
    status: z.object({id: z.string().optional(), name: nstr, category: nstr}).nullable().optional(),
    project: z.object({id: z.string().optional(), name: nstr}).nullable().optional(),
  }),
);
export const DistributionWidgetDataSchema = z.object({priorities: z.record(num), categories: z.record(num)});
export const LineChartWidgetDataSchema = z.object({
  series: z.array(z.object({date: z.string(), created: num, completed: num})),
  totalCreated: num,
  totalCompleted: num,
});
export const WorkloadSummaryWidgetDataSchema = z.object({
  available: z.boolean(),
  reason: nstr,
  members: z
    .array(
      z.object({
        userId: z.string(),
        displayName: z.string(),
        avatarUrl: nstr,
        activeTasks: num,
        overdueTasks: num,
        estimatedHours: nnum,
      }),
    )
    .optional()
    .default([]),
});
export const ApprovalQueueWidgetDataSchema = z.array(
  z.object({
    id: z.string(),
    status: nstr,
    task: z.object({id: z.string(), taskKey: nstr, title: z.string()}).nullable().optional(),
    requester: named,
  }),
);
export const RecentActivityWidgetDataSchema = z.object({
  available: z.boolean(),
  reason: nstr,
  items: z
    .array(
      z.object({
        id: z.string(),
        activityType: z.string(),
        createdAt: nstr,
        actor: named,
        task: z.object({id: z.string().optional(), taskKey: nstr, title: z.string()}).nullable().optional(),
      }),
    )
    .optional()
    .default([]),
});

export function fetchDashboards(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<DashboardListItem[]> | null> {
  return scopedRead(scope, apiPaths.workspaceDashboards(scope.workspaceId), DashboardListSchema, {signal});
}

/** The person's default dashboard, else the first one they can see. */
export function pickDashboard(list: ReadonlyArray<DashboardListItem>): DashboardListItem | null {
  return list.find(d => d.isDefault) ?? list[0] ?? null;
}

/** POST (read-only on the server: it runs the widget queries). */
export async function queryDashboard(scope: ConfirmedScope, dashboardId: string): Promise<ApiResult<DashboardQuery>> {
  const {result} = await scopedWrite(scope, apiPaths.dashboardQuery(dashboardId), DashboardQuerySchema, {method: 'POST', body: {}});
  return result;
}

export function isSupportedWidget(type: string): type is SupportedWidgetType {
  return (SUPPORTED_WIDGET_TYPES as ReadonlyArray<string>).includes(type);
}
