/**
 * Analytics bindings (analytics.controller.ts, dashboards filter options).
 *
 * Every figure is computed by the server. Note what the server applies a date
 * range to (analytics.service.ts getPersonalAnalytics()): only the time-tracked
 * total; task counts cover the person's current, non-archived tasks. The UI says so.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const num = z.number();
const nnum = z.number().nullable().optional();
const nstr = z.string().nullable().optional();
const counts = z.record(z.number());

export const ANALYTICS_RANGES = ['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'CUSTOM'] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];

export const PersonalAnalyticsSchema = z.object({
  totalTasks: num,
  completedCount: num,
  activeCount: num,
  overdueCount: num,
  dueTodayCount: num,
  completionRate: num,
  onTimeRate: nnum,
  totalTrackedHours: num,
  priorityBreakdown: counts,
  statusCategoryBreakdown: counts,
});
export type PersonalAnalytics = z.infer<typeof PersonalAnalyticsSchema>;

export const ProjectAnalyticsSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  totalTasks: num,
  completedTasks: num,
  activeTasks: num,
  overdueTasks: num,
  completionRate: num,
  milestones: z.array(z.object({id: z.string(), title: z.string(), status: nstr, targetDate: nstr})),
});
export type ProjectAnalytics = z.infer<typeof ProjectAnalyticsSchema>;

export const DepartmentAnalyticsSchema = z.object({
  departmentId: z.string(),
  departmentName: z.string(),
  totalMembers: num,
  totalTasks: num,
  completedTasks: num,
  activeTasks: num,
  overdueTasks: num,
  unassignedTasks: num,
  pendingApprovals: num,
  completionRate: num,
  members: z.array(z.object({id: z.string(), name: nstr, role: nstr, assignedTaskCount: num})),
});
export type DepartmentAnalytics = z.infer<typeof DepartmentAnalyticsSchema>;

export const OrganizationAnalyticsSchema = z.object({
  organizationId: z.string(),
  organizationName: z.string(),
  totalWorkspaces: num,
  totalDepartments: num,
  activeProjects: num,
  totalTasks: num,
  completedTasks: num,
  overdueTasks: num,
  openApprovals: num,
  completionRate: num,
  departments: z.array(z.object({id: z.string(), name: z.string(), memberCount: num, taskCount: num})),
});
export type OrganizationAnalytics = z.infer<typeof OrganizationAnalyticsSchema>;

/** GET /workspaces/{id}/dashboards/filters/options — the departments and projects this person may filter by. */
export const FilterOptionsSchema = z.object({
  options: z.object({
    departments: z.array(z.object({id: z.string(), name: z.string()})),
    projects: z.array(z.object({id: z.string(), name: z.string(), color: nstr})),
  }),
});
export type FilterOptions = z.infer<typeof FilterOptionsSchema>;

export interface PersonalAnalyticsQuery {
  readonly range: AnalyticsRange;
  readonly startDate?: string | undefined;
  readonly endDate?: string | undefined;
}

/** Server preset for a UI range; CUSTOM is sent as startDate/endDate (start of first day, end of last day, device time). */
export function personalAnalyticsParams(q: PersonalAnalyticsQuery): Record<string, string | undefined> {
  if (q.range === 'CUSTOM' && q.startDate != null && q.endDate != null) {
    return {
      startDate: new Date(`${q.startDate}T00:00:00`).toISOString(),
      endDate: new Date(`${q.endDate}T23:59:59.999`).toISOString(),
    };
  }
  return {range: q.range === 'CUSTOM' ? 'THIS_MONTH' : q.range};
}

export function fetchPersonalAnalytics(
  scope: ConfirmedScope,
  q: PersonalAnalyticsQuery,
  signal?: AbortSignal,
): Promise<ApiResult<PersonalAnalytics> | null> {
  return scopedRead(scope, apiPaths.meAnalytics(), PersonalAnalyticsSchema, {
    signal,
    query: {workspaceId: scope.workspaceId, ...personalAnalyticsParams(q)},
  });
}

export function fetchProjectAnalytics(
  scope: ConfirmedScope,
  projectId: string,
  signal?: AbortSignal,
): Promise<ApiResult<ProjectAnalytics> | null> {
  return scopedRead(scope, apiPaths.projectAnalytics(projectId), ProjectAnalyticsSchema, {signal});
}

export function fetchDepartmentAnalytics(
  scope: ConfirmedScope,
  departmentId: string,
  signal?: AbortSignal,
): Promise<ApiResult<DepartmentAnalytics> | null> {
  return scopedRead(scope, apiPaths.departmentAnalytics(departmentId), DepartmentAnalyticsSchema, {signal});
}

export function fetchOrganizationAnalytics(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<OrganizationAnalytics> | null> {
  if (scope.organizationId == null) {
    return Promise.resolve(null);
  }
  return scopedRead(scope, apiPaths.organizationAnalytics(scope.organizationId), OrganizationAnalyticsSchema, {signal});
}

export function fetchFilterOptions(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<FilterOptions> | null> {
  return scopedRead(scope, apiPaths.workspaceDashboardFilterOptions(scope.workspaceId), FilterOptionsSchema, {signal});
}

const PRIORITY_LABELS: Record<string, string> = {URGENT: 'Urgent', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', NONE: 'None'};
const CATEGORY_LABELS: Record<string, string> = {NOT_STARTED: 'Not started', ACTIVE: 'In progress', DONE: 'Done', CANCELLED: 'Cancelled'};

/** Server breakdown objects as chart data, in a fixed, readable order. */
export function priorityData(b: Record<string, number>): Array<{label: string; value: number}> {
  return ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE']
    .filter(k => b[k] != null)
    .map(k => ({label: PRIORITY_LABELS[k] ?? k, value: b[k] ?? 0}));
}

export function categoryData(b: Record<string, number>): Array<{label: string; value: number}> {
  return ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED']
    .filter(k => b[k] != null)
    .map(k => ({label: CATEGORY_LABELS[k] ?? k, value: b[k] ?? 0}));
}
