import { apiClient } from './client';

export type TeamVisibility = 'ORGANIZATION' | 'WORKSPACE' | 'PRIVATE';
export type TeamMemberRole = 'LEADER' | 'MEMBER';

export interface TeamMemberUser {
  id: string;
  displayName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
}

export interface TeamMemberRecord {
  id: string;
  teamId: string;
  userId: string;
  role: TeamMemberRole;
  joinedAt?: string;
  user: TeamMemberUser;
}

export interface TeamRecord {
  id: string;
  organizationId: string;
  workspaceId?: string | null;
  departmentId?: string | null;
  name: string;
  slug: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  visibility: TeamVisibility;
  status: 'ACTIVE' | 'ARCHIVED' | 'DELETED' | string;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
  workspace?: { id: string; name: string; slug: string } | null;
  department?: { id: string; name: string } | null;
  members?: TeamMemberRecord[];
  _count?: {
    members?: number;
  };
}

export interface CreateTeamPayload {
  name: string;
  slug?: string;
  description?: string;
  icon?: string;
  color?: string;
  visibility?: TeamVisibility;
  workspaceId?: string | null;
  departmentId?: string | null;
}

export interface UpdateTeamPayload {
  name?: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  visibility?: TeamVisibility;
  workspaceId?: string | null;
  departmentId?: string | null;
}

export interface TeamScopePolicyRow {
  domain: string;
  teamScopeIncludes: string;
  departmentScopeIncludes: string;
  excludesByDesign: string;
}

export interface TeamScopePolicySummary {
  organizationId: string;
  matrix: TeamScopePolicyRow[];
  rules: string[];
}

/** Mirrors TeamsService.previewLegacyTeamMigration(). */
export interface TeamMigrationAutoItem {
  teamId: string;
  name: string;
  targetWorkspaceId: string;
  targetWorkspaceName: string;
  inferredDepartmentId: string | null;
  memberCount: number;
}

export type TeamMigrationExceptionReason =
  | 'NO_ACTIVE_MEMBERS'
  | 'NO_MATCHING_WORKSPACE'
  | 'AMBIGUOUS_MULTIPLE_WORKSPACES';

export interface TeamMigrationExceptionItem {
  teamId: string;
  name: string;
  reason: TeamMigrationExceptionReason;
  candidateWorkspaceIds: string[];
  memberCount: number;
}

export const TEAM_MIGRATION_REASON_LABEL: Record<TeamMigrationExceptionReason, string> = {
  NO_ACTIVE_MEMBERS: 'No active team members to infer a workspace',
  NO_MATCHING_WORKSPACE: 'Members do not share a single active workspace',
  AMBIGUOUS_MULTIPLE_WORKSPACES: 'Members belong to multiple candidate workspaces — pick one',
};

export interface TeamMigrationPreview {
  organizationId: string;
  summary: {
    totalTeams: number;
    alreadyWorkspaceLinked: number;
    autoMappableCount: number;
    exceptionCount: number;
  };
  autoMappable: TeamMigrationAutoItem[];
  exceptions: TeamMigrationExceptionItem[];
  alreadyMapped: Array<{
    teamId: string;
    name: string;
    workspaceId: string;
    migrationBatchId: string | null;
  }>;
}

export interface BackfillTeamsPayload {
  batchId?: string;
  mappings?: Array<{
    teamId: string;
    workspaceId: string;
    departmentId?: string;
  }>;
}

export interface TeamBackfillResult {
  batchId: string;
  appliedCount: number;
  applied: Array<{
    teamId: string;
    workspaceId: string;
    departmentId: string | null;
    source: 'EXPLICIT' | 'AUTO';
  }>;
  remainingExceptions: TeamMigrationExceptionItem[];
}

export const teamsApi = {
  listByWorkspace: (workspaceId: string) =>
    apiClient<TeamRecord[]>(`/workspaces/${workspaceId}/teams`),

  createWorkspaceTeam: (workspaceId: string, payload: CreateTeamPayload) =>
    apiClient<TeamRecord>(`/workspaces/${workspaceId}/teams`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listByOrganization: (organizationId: string, workspaceId?: string) => {
    const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return apiClient<TeamRecord[]>(`/organizations/${organizationId}/teams${query}`);
  },

  createOrganizationTeam: (organizationId: string, payload: CreateTeamPayload) =>
    apiClient<TeamRecord>(`/organizations/${organizationId}/teams`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getScopePolicy: (organizationId: string) =>
    apiClient<TeamScopePolicySummary>(`/organizations/${organizationId}/teams/scope-policy`),

  previewLegacyMigration: (organizationId: string) =>
    apiClient<TeamMigrationPreview>(`/organizations/${organizationId}/teams/migration-preview`),

  backfillLegacyMigration: (organizationId: string, payload: BackfillTeamsPayload) =>
    apiClient<TeamBackfillResult>(`/organizations/${organizationId}/teams/migration-backfill`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  rollbackLegacyMigration: (organizationId: string, batchId: string) =>
    apiClient<{ batchId: string; revertedCount: number }>(
      `/organizations/${organizationId}/teams/migration-rollback`,
      {
        method: 'POST',
        body: JSON.stringify({ batchId }),
      },
    ),

  get: (teamId: string) => apiClient<TeamRecord>(`/teams/${teamId}`),

  update: (teamId: string, payload: UpdateTeamPayload) =>
    apiClient<TeamRecord>(`/teams/${teamId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  archive: (teamId: string) =>
    apiClient<TeamRecord>(`/teams/${teamId}/archive`, { method: 'POST', body: '{}' }),

  restore: (teamId: string) =>
    apiClient<TeamRecord>(`/teams/${teamId}/restore`, { method: 'POST', body: '{}' }),

  addMember: (teamId: string, payload: { userId: string; role?: TeamMemberRole }) =>
    apiClient<TeamMemberRecord>(`/teams/${teamId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeMember: (teamId: string, memberId: string) =>
    apiClient<{ removed?: boolean }>(`/teams/${teamId}/members/${memberId}`, {
      method: 'DELETE',
    }),

  updateMemberRole: (teamId: string, memberId: string, role: TeamMemberRole) =>
    apiClient<TeamMemberRecord>(`/teams/${teamId}/members/${memberId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
};
