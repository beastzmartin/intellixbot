import { apiClient } from './client';

export type PermissionScope =
  | 'NO_ACCESS'
  | 'OWN'
  | 'ASSIGNED'
  | 'TEAM'
  | 'DEPARTMENT'
  | 'SELECTED_PROJECTS'
  | 'ALL';

export interface PermissionItem {
  id?: string;
  key: string;
  name: string;
  description?: string;
  category: string;
  module?: string;
  action?: string;
}

export interface WorkspaceRole {
  id: string;
  workspaceId?: string | null;
  name: string;
  key: string;
  description?: string | null;
  scope: string;
  isSystemRole: boolean;
  isProtected: boolean;
  permissions: Array<{
    id: string;
    scope: PermissionScope;
    granted: boolean;
    permission: PermissionItem;
  }>;
  _count?: { workspaceMemberships: number };
}

export const rbacApi = {
  listPermissions: async (): Promise<PermissionItem[]> => {
    return apiClient<PermissionItem[]>('/permissions');
  },

  listWorkspaceRoles: async (workspaceId: string): Promise<WorkspaceRole[]> => {
    return apiClient<WorkspaceRole[]>(`/workspaces/${workspaceId}/roles`);
  },

  createWorkspaceRole: async (
    workspaceId: string,
    payload: {
      name: string;
      description?: string;
      permissionConfigs: Array<{ key: string; scope: PermissionScope; granted: boolean }>;
    }
  ): Promise<WorkspaceRole> => {
    return apiClient<WorkspaceRole>(`/workspaces/${workspaceId}/roles`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateWorkspaceRole: async (
    workspaceId: string,
    roleId: string,
    payload: {
      name?: string;
      description?: string;
      permissionConfigs?: Array<{ key: string; scope: PermissionScope; granted: boolean }>;
    }
  ): Promise<WorkspaceRole> => {
    return apiClient<WorkspaceRole>(`/workspaces/${workspaceId}/roles/${roleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  duplicateWorkspaceRole: async (
    workspaceId: string,
    roleId: string,
    payload: { name: string; description?: string }
  ): Promise<WorkspaceRole> => {
    return apiClient<WorkspaceRole>(`/workspaces/${workspaceId}/roles/${roleId}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resetWorkspaceRole: async (workspaceId: string, roleId: string): Promise<WorkspaceRole> => {
    return apiClient<WorkspaceRole>(`/workspaces/${workspaceId}/roles/${roleId}/reset`, {
      method: 'POST',
    });
  },

  deleteWorkspaceRole: async (workspaceId: string, roleId: string) => {
    return apiClient<{ message: string }>(`/workspaces/${workspaceId}/roles/${roleId}`, {
      method: 'DELETE',
    });
  },

  assignRoleToMembers: async (workspaceId: string, roleId: string, membershipIds: string[]) => {
    return apiClient<{ updatedCount: number }>(`/workspaces/${workspaceId}/roles/${roleId}/assign-members`, {
      method: 'POST',
      body: JSON.stringify({ membershipIds }),
    });
  },

  getMemberEffectivePermissions: async (workspaceId: string, memberId: string) => {
    return apiClient<{
      membershipId: string;
      user: any;
      role: any;
      overrides: Array<{
        id: string;
        effect: 'ALLOW' | 'DENY';
        scope: PermissionScope;
        reason?: string | null;
        permission: PermissionItem;
      }>;
      effective: {
        isOwner: boolean;
        permissions: Record<string, { granted: boolean; scope: PermissionScope; source: string }>;
      };
    }>(`/workspaces/${workspaceId}/members/${memberId}/effective-permissions`);
  },

  setMemberPermissionOverrides: async (
    workspaceId: string,
    memberId: string,
    overrides: Array<{
      permissionKey: string;
      effect: 'ALLOW' | 'DENY';
      scope?: PermissionScope;
      reason?: string;
    }>
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/permission-overrides`, {
      method: 'PUT',
      body: JSON.stringify({ overrides }),
    });
  },
};
