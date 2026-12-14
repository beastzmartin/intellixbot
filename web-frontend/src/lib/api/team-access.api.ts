import { apiClient } from './client';

export type ProjectVisibilityMode = 'ASSIGNED' | 'WORKSPACE';
export type AccessDiagnosisCategory =
  | 'GRANTED'
  | 'PLAN'
  | 'MODULE'
  | 'ADMIN_CONFIG'
  | 'ROLE'
  | 'OVERRIDE'
  | 'PROJECT_MEMBERSHIP'
  | 'GUEST_OR_CLIENT';

export interface AccessDiagnosisItem {
  key: string;
  label: string;
  module?: string | null;
  allowed: boolean;
  category?: AccessDiagnosisCategory;
  reasonCode?: string;
  explanation?: string;
  scope?: string;
}

export interface TeamAccess {
  sections: Array<{ key: string; label: string; description: string; team: boolean; leads: boolean }>;
  projects: { team: ProjectVisibilityMode; leads: ProjectVisibilityMode };
}

export interface TeamAccessRoleTarget {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  isSystemRole: boolean;
}

export interface TeamAccessRolesResponse {
  tiers: Array<{ key: 'team' | 'leads'; label: string; description: string }>;
  leadRoles: TeamAccessRoleTarget[];
  teamRoles: TeamAccessRoleTarget[];
  customRoles: TeamAccessRoleTarget[];
}

export interface MemberAccess {
  subjectType?: 'MEMBER' | 'TIER' | 'ROLE' | 'CUSTOM_ROLE';
  readOnlyPreview?: boolean;
  impersonating?: boolean;
  memberId: string | null;
  userId: string | null;
  displayName: string | null;
  role: { id?: string; key: string; name: string; isSystemRole?: boolean } | null;
  tier: 'full' | 'leads' | 'team';
  policyNote?: string;
  projectPolicy?: { mode: ProjectVisibilityMode; explanation: string };
  sections: AccessDiagnosisItem[];
  features?: AccessDiagnosisItem[];
  projects: Array<{
    id: string;
    name: string;
    color: string | null;
    visibility?: string;
    allowed: boolean;
    reason: string | null;
    reasonCode?: string;
    category?: AccessDiagnosisCategory;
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

  roles: (workspaceId: string) =>
    apiClient<TeamAccessRolesResponse>(`/workspaces/${workspaceId}/team-access/roles`),

  member: (workspaceId: string, memberId: string) =>
    apiClient<MemberAccess>(`/workspaces/${workspaceId}/team-access/members/${memberId}`),

  preview: (
    workspaceId: string,
    params: { subjectType: 'TIER' | 'ROLE' | 'MEMBER'; tier?: 'team' | 'leads'; roleId?: string; memberId?: string },
  ) => {
    const q = new URLSearchParams();
    q.set('subjectType', params.subjectType);
    if (params.tier) q.set('tier', params.tier);
    if (params.roleId) q.set('roleId', params.roleId);
    if (params.memberId) q.set('memberId', params.memberId);
    return apiClient<MemberAccess>(`/workspaces/${workspaceId}/team-access/preview?${q.toString()}`);
  },
};
