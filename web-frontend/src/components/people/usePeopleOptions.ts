'use client';

import { useEffect, useState } from 'react';
import { AccountPreset, peopleApi } from '@/lib/api/people.api';
import { projectsApi } from '@/lib/api/projects.api';
import { PermissionItem, rbacApi, WorkspaceRole } from '@/lib/api/rbac.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import type { Option } from './parts';

export interface PeopleOptions {
  presets: AccountPreset[];
  roles: WorkspaceRole[];
  permissions: PermissionItem[];
  departments: Option[];
  projects: Option[];
  members: Option[];
}

/** Everything the Add Person forms choose from. A list the actor cannot read is simply empty. */
export function usePeopleOptions(workspaceId: string) {
  const [data, setData] = useState<PeopleOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([
      peopleApi.presets(workspaceId),
      rbacApi.listWorkspaceRoles(workspaceId).catch(() => []),
      rbacApi.listPermissions().catch(() => []),
      workspacesApi.getDepartments(workspaceId).catch(() => []),
      projectsApi.getProjects(workspaceId, { limit: 200 }).catch(() => []),
      workspacesApi.getMembersAssignable(workspaceId).catch(() => []),
    ])
      .then(([presets, roles, permissions, departments, projects, members]) => {
        if (!live) return;
        setData({
          presets,
          roles,
          permissions,
          departments: departments.map((d: { id: string; name: string }) => ({ id: d.id, label: d.name })),
          projects: projects.map((p) => ({ id: p.id, label: p.name })),
          members: members
            .filter((m) => !['GUEST', 'PROJECT_COLLABORATOR'].includes(m.memberType || ''))
            .map((m) => ({
              id: m.userId,
              label: m.employee?.fullName || m.user.displayName || 'Member',
              detail: m.employee?.designation || m.designation || undefined,
            })),
        });
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load this form.'));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  return { data, error };
}
