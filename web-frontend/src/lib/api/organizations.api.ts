import { apiClient } from './client';
import type { WorkspaceRole } from './rbac.api';

export const ORGANIZATION_ADMIN_PERMISSION_KEYS = [
  'organization.update',
  'organization.archive',
  'organization.restore',
  'organization.transfer_ownership',
  'organization.members.manage_roles',
  'organization.members.suspend',
  'organization.members.remove',
  'workspace.create',
] as const;

export const ORGANIZATION_ADMIN_ROLE_KEYS = ['OWNER', 'ADMIN', 'MANAGER'] as const;

export interface OrganizationMemberUser {
  id: string;
  displayName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
}

export interface OrganizationMemberRole {
  id: string;
  key: string;
  name: string;
  isSystemRole?: boolean;
}

export interface OrganizationMemberRecord {
  id: string;
  organizationId: string;
  userId: string;
  roleId?: string | null;
  status: 'ACTIVE' | 'SUSPENDED' | 'REMOVED' | string;
  joinedAt?: string;
  updatedAt?: string;
  user: OrganizationMemberUser;
  role: OrganizationMemberRole | null;
}

export interface OrganizationWorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  logoUrl?: string | null;
  type: string;
  status: string;
  visibility?: string;
  ownerId?: string;
  organizationId?: string | null;
  timezone?: string;
  createdAt?: string;
  _count?: {
    members?: number;
    projects?: number;
    teams?: number;
  };
}

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  logoUrl?: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | 'DELETED' | string;
  ownerId: string;
  timezone?: string | null;
  locale?: string | null;
  settings?: Record<string, unknown> | null;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
  members?: OrganizationMemberRecord[];
  workspaces?: OrganizationWorkspaceSummary[];
  _count?: {
    members?: number;
    workspaces?: number;
    teams?: number;
  };
}

export interface CreateOrganizationPayload {
  name: string;
  slug?: string;
  description?: string;
  logoUrl?: string;
  timezone?: string;
  locale?: string;
}

export interface UpdateOrganizationPayload {
  name?: string;
  description?: string;
  logoUrl?: string;
  timezone?: string;
  locale?: string;
  settings?: Record<string, unknown>;
}

export interface CreateOrganizationWorkspacePayload {
  name: string;
  slug?: string;
  description?: string;
  type?: 'TEAM' | 'ORGANIZATION' | 'BUSINESS';
  visibility?: 'PRIVATE' | 'RESTRICTED' | 'ORGANIZATION';
  enabledModules?: string[];
  timezone?: string;
  language?: string;
  currency?: string;
}

/** Mirrors OrganizationsService.previewMembershipReconciliation(). */
export interface OrganizationLifecyclePreview {
  organizationId: string;
  organizationStatus: string;
  staleWorkspaceAccess: Array<{
    membershipId: string;
    workspaceId: string;
    userId: string;
    issue: 'ORG_NOT_ACTIVE' | 'ORG_MEMBER_SUSPENDED' | 'ORG_MEMBER_REMOVED';
  }>;
  ownerConflicts: Array<{
    workspaceId: string;
    userId: string;
    orgMemberStatus: string;
  }>;
  orphanedApprovalSeats: Array<{
    id: string;
    workspaceId: string;
    userId: string;
  }>;
  adminOwnedWorkspaces: Array<{
    workspaceId: string;
    name: string;
    ownerId: string;
    createdBy?: string | null;
    visibility?: string | null;
  }>;
  summary: {
    staleCount: number;
    ownerConflictCount: number;
    orphanedSeatCount: number;
    adminOwnedWorkspaceCount: number;
  };
}

export const ORG_STALE_ISSUE_LABEL: Record<string, string> = {
  ORG_NOT_ACTIVE: 'Organization is not active',
  ORG_MEMBER_SUSPENDED: 'Organization membership suspended',
  ORG_MEMBER_REMOVED: 'Organization membership removed',
};

/** Mirrors OrganizationsService.applyMembershipReconciliation(). */
export interface OrganizationLifecycleApplyResult {
  reconciledCount: number;
  repairedSeatCount: number;
  ownerConflicts: OrganizationLifecyclePreview['ownerConflicts'];
  adminOwnedWorkspaces: OrganizationLifecyclePreview['adminOwnedWorkspaces'];
}

export interface ReactivateOrgMemberResponse extends OrganizationMemberRecord {
  restoredWorkspaceIds?: string[];
  seatBlockedWorkspaceIds?: string[];
}

export interface UserOrganizationSummary {
  id: string;
  name?: string;
  slug?: string;
  isOwner?: boolean;
  role?: string | null;
}

/** Returns true when a user holds org-level administrative authority in at least one org or active workspace role. */
export function canUserAdministerAnyOrganization(input: {
  organizations?: UserOrganizationSummary[] | null;
  isExternalClientOnly?: boolean;
  hasPermission: (key: string) => boolean;
}): boolean {
  if (input.isExternalClientOnly) return false;
  if (ORGANIZATION_ADMIN_PERMISSION_KEYS.some((key) => input.hasPermission(key))) {
    return true;
  }
  const orgs = Array.isArray(input.organizations) ? input.organizations : [];
  return orgs.some((org) => {
    if (org.isOwner) return true;
    const roleKey = (org.role || '').toUpperCase();
    return (ORGANIZATION_ADMIN_ROLE_KEYS as readonly string[]).includes(roleKey);
  });
}

/** Resolves effective per-organization UI capability from authoritative org membership & owner record. */
export function resolveOrganizationCapabilities(
  org: OrganizationRecord | null,
  currentUserId?: string | null,
) {
  if (!org || !currentUserId) {
    return {
      isMember: false,
      isOwner: false,
      roleKey: null as string | null,
      canAdminister: false,
      canUpdate: false,
      canArchiveOrRestore: false,
      canTransferOwnership: false,
      canLeave: false,
      canManageRoles: false,
      canSuspendMembers: false,
      canRemoveMembers: false,
      canCreateWorkspace: false,
    };
  }

  const membership = (org.members || []).find((m) => m.userId === currentUserId);
  const roleKey = (membership?.role?.key || '').toUpperCase() || null;
  const isOwner = org.ownerId === currentUserId || roleKey === 'OWNER';
  const isAdmin = roleKey === 'ADMIN';
  const isManager = roleKey === 'MANAGER';
  const isActiveMember = Boolean(membership && membership.status !== 'REMOVED' && membership.status !== 'SUSPENDED');

  return {
    isMember: isOwner || isActiveMember,
    isOwner,
    roleKey,
    canAdminister: isOwner || (isActiveMember && (isAdmin || isManager)),
    canUpdate: isOwner || (isActiveMember && (isAdmin || isManager)),
    canArchiveOrRestore: isOwner || (isActiveMember && isAdmin),
    canTransferOwnership: isOwner,
    canLeave: isActiveMember && !isOwner,
    canManageRoles: isOwner || (isActiveMember && isAdmin),
    canSuspendMembers: isOwner || (isActiveMember && (isAdmin || isManager)),
    canRemoveMembers: isOwner || (isActiveMember && isAdmin),
    canCreateWorkspace: isOwner || (isActiveMember && isAdmin),
  };
}

export const organizationsApi = {
  list: () => apiClient<OrganizationRecord[]>('/organizations'),

  get: (organizationId: string) =>
    apiClient<OrganizationRecord>(`/organizations/${organizationId}`),

  create: (payload: CreateOrganizationPayload) =>
    apiClient<OrganizationRecord>('/organizations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  update: (organizationId: string, payload: UpdateOrganizationPayload) =>
    apiClient<OrganizationRecord>(`/organizations/${organizationId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  archive: (organizationId: string) =>
    apiClient<OrganizationRecord>(`/organizations/${organizationId}/archive`, {
      method: 'POST',
      body: '{}',
    }),

  restore: (organizationId: string) =>
    apiClient<OrganizationRecord>(`/organizations/${organizationId}/restore`, {
      method: 'POST',
      body: '{}',
    }),

  transferOwnership: (organizationId: string, newOwnerId: string) =>
    apiClient<OrganizationRecord>(`/organizations/${organizationId}/transfer-ownership`, {
      method: 'POST',
      body: JSON.stringify({ newOwnerId }),
    }),

  leave: (organizationId: string) =>
    apiClient<{ left: boolean; organizationId?: string }>(`/organizations/${organizationId}/leave`, {
      method: 'POST',
      body: '{}',
    }),

  listMembers: (organizationId: string) =>
    apiClient<OrganizationMemberRecord[]>(`/organizations/${organizationId}/members`),

  listRoles: (organizationId: string) =>
    apiClient<WorkspaceRole[]>(`/organizations/${organizationId}/roles`),

  updateMemberRole: (organizationId: string, memberId: string, roleId: string) =>
    apiClient<OrganizationMemberRecord>(
      `/organizations/${organizationId}/members/${memberId}/role`,
      {
        method: 'PATCH',
        body: JSON.stringify({ roleId }),
      },
    ),

  suspendMember: (organizationId: string, memberId: string) =>
    apiClient<OrganizationMemberRecord>(
      `/organizations/${organizationId}/members/${memberId}/suspend`,
      { method: 'POST', body: '{}' },
    ),

  reactivateMember: (organizationId: string, memberId: string) =>
    apiClient<ReactivateOrgMemberResponse>(
      `/organizations/${organizationId}/members/${memberId}/reactivate`,
      { method: 'POST', body: '{}' },
    ),

  removeMember: (organizationId: string, memberId: string) =>
    apiClient<{ removed?: boolean }>(
      `/organizations/${organizationId}/members/${memberId}`,
      { method: 'DELETE' },
    ),

  previewReconciliation: (organizationId: string) =>
    apiClient<OrganizationLifecyclePreview>(
      `/organizations/${organizationId}/lifecycle/reconcile-preview`,
    ),

  applyReconciliation: (organizationId: string) =>
    apiClient<OrganizationLifecycleApplyResult>(
      `/organizations/${organizationId}/lifecycle/reconcile`,
      { method: 'POST', body: '{}' },
    ),

  listWorkspaces: (organizationId: string) =>
    apiClient<OrganizationWorkspaceSummary[]>(`/organizations/${organizationId}/workspaces`),

  createWorkspace: (organizationId: string, payload: CreateOrganizationWorkspacePayload) =>
    apiClient<OrganizationWorkspaceSummary>(`/organizations/${organizationId}/workspaces`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
