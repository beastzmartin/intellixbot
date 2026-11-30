import { apiClient } from './client';

export type InvitationTypePreset =
  | 'EMPLOYEE'
  | 'MANAGER'
  | 'ADMIN'
  | 'DEPARTMENT_MEMBER'
  | 'PROJECT_COLLABORATOR'
  | 'EXTERNAL_CLIENT'
  | 'GUEST';

export interface WorkspaceInvitation {
  id: string;
  workspaceId?: string | null;
  organizationId?: string | null;
  invitationType?: InvitationTypePreset;
  fullName?: string | null;
  recipientPhoneNumber?: string | null;
  recipientEmail?: string | null;
  designation?: string | null;
  departmentId?: string | null;
  departmentIds?: string | null;
  departmentRole?: string | null;
  projectIds?: string | null;
  projectRole?: string | null;
  reportingManagerId?: string | null;
  employmentType?: string | null;
  personalMessage?: string | null;
  isReusableLink?: boolean;
  maxUses?: number | null;
  useCount?: number;
  deliveryChannels?: string;
  deliveryStatus?: string;
  deliveryError?: string | null;
  resendCount?: number;
  status: 'PENDING' | 'SENT' | 'DELIVERED' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'FAILED' | 'DECLINED';
  expiresAt: string;
  createdAt: string;
  role?: { id: string; name: string; key: string };
  inviter?: { id: string; displayName?: string | null; phoneNumber?: string };
  workspace?: { id: string; name: string; slug: string; logoUrl?: string | null; brandColor?: string | null; icon?: string | null };
}

export interface CreateWorkspaceInvitationPayload {
  fullName?: string;
  invitationType?: InvitationTypePreset;
  recipientPhoneNumber?: string;
  recipientEmail?: string;
  roleId?: string;
  departmentId?: string;
  departmentIds?: string[];
  departmentRole?: 'HEAD' | 'MANAGER' | 'MEMBER';
  projectIds?: string[];
  projectRole?: string;
  designation?: string;
  reportingManagerId?: string;
  joiningDate?: string;
  employmentType?: string;
  personalMessage?: string;
  expiresAt?: string;
  sendViaWhatsapp?: boolean;
  sendViaEmail?: boolean;
  allowLinkOnly?: boolean;
  isReusableLink?: boolean;
  maxUses?: number;
  assignDirectlyIfExisting?: boolean;
  moduleAccess?: Record<string, boolean>;
  scopedTaskIds?: string[];
  guestPermissions?: Record<string, boolean>;
  taskAssignmentEligible?: boolean;
  clientId?: string;
  clientName?: string;
  companyName?: string;
  clientRole?: 'EXTERNAL_CLIENT' | 'CLIENT_APPROVER' | 'CLIENT_VIEWER';
  clientPermissions?: Record<string, boolean>;
  customPermissions?: Array<{ permissionKey: string; effect: 'ALLOW' | 'DENY'; scope?: string }>;
}

export const invitationsApi = {
  verifyToken: async (token: string) => {
    return apiClient<any>(`/invitations/token/${encodeURIComponent(token)}`);
  },

  listWorkspaceInvitations: async (workspaceId: string, status?: string): Promise<WorkspaceInvitation[]> => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiClient<WorkspaceInvitation[]>(`/workspaces/${workspaceId}/invitations${qs}`);
  },

  listMyInvitations: async (): Promise<WorkspaceInvitation[]> => {
    return apiClient<WorkspaceInvitation[]>('/me/invitations');
  },

  createWorkspaceInvitation: async (
    workspaceId: string,
    payload: CreateWorkspaceInvitationPayload
  ): Promise<{
    invitation?: WorkspaceInvitation;
    shareToken: string;
    inviteUrl: string;
    automatedDeliveryStatus: string;
    deliveryNote: string;
    directAssignment?: boolean;
    isClientInvitation?: boolean;
    message?: string;
  }> => {
    return apiClient(`/workspaces/${workspaceId}/invitations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  bulkCreateInvitations: async (
    workspaceId: string,
    invitations: CreateWorkspaceInvitationPayload[]
  ) => {
    return apiClient<{ total: number; succeeded: number; failed: number; results: any[] }>(
      `/workspaces/${workspaceId}/invitations/bulk`,
      {
        method: 'POST',
        body: JSON.stringify({ invitations }),
      }
    );
  },

  retryDelivery: async (
    invitationId: string,
    options?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean }
  ) => {
    return apiClient(`/invitations/${invitationId}/retry`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    });
  },

  importCsvInvitations: async (
    workspaceId: string,
    payload: {
      csvContent: string;
      defaultRoleId?: string;
      sendViaWhatsapp?: boolean;
      sendViaEmail?: boolean;
    }
  ) => {
    return apiClient<{ total: number; succeeded: number; failed: number; results: any[] }>(
      `/workspaces/${workspaceId}/invitations/import-csv`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  updateInvitation: async (invitationId: string, payload: Partial<CreateWorkspaceInvitationPayload>) => {
    return apiClient(`/invitations/${invitationId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  resendInvitation: async (
    invitationId: string,
    options?: { sendViaWhatsapp?: boolean; sendViaEmail?: boolean }
  ) => {
    return apiClient<{ invitation: WorkspaceInvitation; shareToken: string; inviteUrl: string; deliveryNote: string }>(
      `/invitations/${invitationId}/resend`,
      {
        method: 'POST',
        body: JSON.stringify(options || {}),
      }
    );
  },

  extendInvitation: async (invitationId: string, extendDays = 7) => {
    return apiClient(`/invitations/${invitationId}/extend`, {
      method: 'POST',
      body: JSON.stringify({ extendDays }),
    });
  },

  revokeInvitation: async (invitationId: string) => {
    return apiClient(`/invitations/${invitationId}/revoke`, { method: 'POST' });
  },

  acceptInvitation: async (invitationId: string, token?: string) => {
    return apiClient<{ message: string; membershipId: string; workspaceId?: string }>(
      `/invitations/${invitationId}/accept`,
      {
        method: 'POST',
        body: JSON.stringify(token ? { token } : {}),
      }
    );
  },

  declineInvitation: async (invitationId: string) => {
    return apiClient(`/invitations/${invitationId}/decline`, { method: 'POST' });
  },
};
