import { apiClient } from './client';

export type ProjectVisibilityMode = 'ASSIGNED' | 'WORKSPACE';

export interface TeamAccess {
  sections: Array<{ key: string; label: string; description: string; team: boolean; leads: boolean }>;
  projects: { team: ProjectVisibilityMode; leads: ProjectVisibilityMode };
}

export interface MemberAccess {
  memberId: string;
  userId: string;
  displayName: string | null;
  role: { key: string; name: string } | null;
  tier: 'full' | 'leads' | 'team';
  sections: Array<{ key: string; label: string; allowed: boolean }>;
  projects: Array<{
    id: string;
    name: string;
    color: string | null;
    allowed: boolean;
    reason: string | null;
    direct: boolean;
    projectRole: string | null;
  }>;
}

export const teamAccessApi = {
  get: (workspaceId: string) => apiClient<TeamAccess>(`/workspaces/${workspaceId}/team-access`),

  update: (
    workspaceId: string,
    body: {
      sections?: Array<{ key: string; team?: boolean; leads?: boolean }>;
      projects?: Partial<TeamAccess['projects']>;
    },
  ) =>
    apiClient<TeamAccess>(`/workspaces/${workspaceId}/team-access`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  member: (workspaceId: string, memberId: string) =>
    apiClient<MemberAccess>(`/workspaces/${workspaceId}/team-access/members/${memberId}`),
};
