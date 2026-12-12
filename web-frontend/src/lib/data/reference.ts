'use client';

import { workspacesApi, type WorkspaceMember } from '@/lib/api/workspaces.api';
import type { Department } from '@/types/department';
import { useWorkspaceQuery } from './useWorkspaceQuery';

/**
 * Reference lists most work pages and the task composer need. Loaded once per workspace and shared,
 * instead of every page and modal requesting them again. Five minutes fresh; invalidate with
 * `invalidateWorkspaceQueries(ws, ['ref'])` after adding a member or department.
 */
const REFERENCE_STALE_MS = 5 * 60_000;

export function useWorkspaceMembers(options: { enabled?: boolean } = {}) {
  return useWorkspaceQuery<WorkspaceMember[]>(['ref', 'members'], (ws) => workspacesApi.getMembers(ws), {
    enabled: options.enabled,
    staleMs: REFERENCE_STALE_MS,
  });
}

export function useWorkspaceDepartments(options: { enabled?: boolean } = {}) {
  return useWorkspaceQuery<Department[]>(['ref', 'departments'], (ws) => workspacesApi.getDepartments(ws) as Promise<Department[]>, {
    enabled: options.enabled,
    staleMs: REFERENCE_STALE_MS,
  });
}
