/**
 * Team workload (workload.controller.ts GET /workspaces/{id}/workload, workload.read).
 *
 * The server returns each visible member's OPEN tasks (statuses the workspace
 * policy counts as workload), capacity and a policy tier. It does not return
 * completed counts, so the mobile app does not show any. Overdue is counted
 * from the server's own task list for that member (dueDate before now).
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const num = z.number();
const nstr = z.string().nullable().optional();

export const WorkloadTaskSchema = z.object({
  id: z.string(),
  taskKey: nstr,
  title: z.string(),
  priority: nstr,
  dueDate: nstr,
  estimatedMinutes: num,
});
export type WorkloadTask = z.infer<typeof WorkloadTaskSchema>;

export const WorkloadMemberSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  avatarUrl: nstr,
  departmentName: nstr,
  weeklyCapacityHours: num,
  allocatedHours: num,
  remainingHours: num,
  utilizationRate: num,
  taskCount: num,
  loadScore: num,
  calculationMode: z.string(),
  workloadTier: z.string(),
  tasks: z.array(WorkloadTaskSchema),
});
export type WorkloadMember = z.infer<typeof WorkloadMemberSchema>;

export const WorkloadResponseSchema = z.object({
  workspaceId: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  criteria: z
    .object({calculationMode: z.string()})
    .passthrough()
    .optional(),
  members: z.array(WorkloadMemberSchema),
});
export type WorkloadResponse = z.infer<typeof WorkloadResponseSchema>;

export function fetchWorkload(
  scope: ConfirmedScope,
  departmentId: string | null,
  signal?: AbortSignal,
): Promise<ApiResult<WorkloadResponse> | null> {
  return scopedRead(scope, apiPaths.workspaceWorkload(scope.workspaceId), WorkloadResponseSchema, {
    signal,
    query: {departmentId: departmentId ?? undefined},
  });
}

/** Open tasks of this member whose due date has passed. */
export function overdueCount(member: Pick<WorkloadMember, 'tasks'>, now: number = Date.now()): number {
  return member.tasks.filter(t => t.dueDate != null && new Date(t.dueDate).getTime() < now).length;
}

const TIER_LABELS: Record<string, string> = {FREE: 'Free', BALANCED: 'Balanced', BUSY: 'Busy', OVERLOADED: 'Overloaded'};

export function tierLabel(tier: string): string {
  return TIER_LABELS[tier] ?? tier;
}

export function tierSemantic(tier: string): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (tier) {
    case 'FREE':
      return 'success';
    case 'BALANCED':
      return 'info';
    case 'BUSY':
      return 'warning';
    case 'OVERLOADED':
      return 'danger';
    default:
      return 'neutral';
  }
}

/** Case-insensitive name/department match for the local search box. */
export function matchesSearch(member: Pick<WorkloadMember, 'displayName' | 'departmentName'>, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (q === '') {
    return true;
  }
  return member.displayName.toLowerCase().includes(q) || (member.departmentName ?? '').toLowerCase().includes(q);
}
