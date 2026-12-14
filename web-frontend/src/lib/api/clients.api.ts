import { apiClient, API_CONFIG, getAccessToken } from './client';

export type ClientPermissionKey =
  | 'viewOverview'
  | 'viewProgress'
  | 'viewSharedTasks'
  | 'viewMilestones'
  | 'viewDeadlines'
  | 'viewSharedFiles'
  | 'downloadFiles'
  | 'uploadFiles'
  | 'addComments'
  | 'submitTaskRequests'
  | 'submitFeedback'
  | 'approveDeliverables'
  | 'receiveWhatsappUpdates'
  | 'receiveEmailUpdates';

export type ClientPermissionsMap = Record<ClientPermissionKey, boolean>;

export const CLIENT_PERMISSION_LABELS: Record<
  ClientPermissionKey,
  { label: string; description: string }
> = {
  viewOverview: {
    label: 'View Project Overview',
    description: 'Access project summary, dates, and owner information.',
  },
  viewProgress: {
    label: 'View Progress % & Health',
    description: 'See completion percentage and project health indicators.',
  },
  viewSharedTasks: {
    label: 'View Client-Shared Tasks',
    description: 'View tasks marked Client Visible or shared with this client.',
  },
  viewMilestones: {
    label: 'View Milestones',
    description: 'Inspect milestone roadmap and deliverables shared with client.',
  },
  viewDeadlines: {
    label: 'View Deadlines & Dates',
    description: 'See project, milestone, and shared task start/due dates.',
  },
  viewSharedFiles: {
    label: 'View Shared Files',
    description: 'Browse project deliverables and client-visible attachments.',
  },
  downloadFiles: {
    label: 'Download Shared Files',
    description: 'Download deliverables shared in the Client Portal.',
  },
  uploadFiles: {
    label: 'Upload Requested Files',
    description: 'Upload briefs, assets, or feedback documents to the project.',
  },
  addComments: {
    label: 'Add Client Comments',
    description: 'Participate in client-visible discussion threads.',
  },
  submitTaskRequests: {
    label: 'Submit Task Requests',
    description: 'Raise client requests that land as pending project tasks.',
  },
  submitFeedback: {
    label: 'Submit Feedback / Request Changes',
    description: 'Send revision feedback on deliverables and milestones.',
  },
  approveDeliverables: {
    label: 'Approve Deliverables',
    description: 'Formally approve or reject deliverables awaiting client sign-off.',
  },
  receiveWhatsappUpdates: {
    label: 'Receive WhatsApp Updates',
    description: 'Receive configured WhatsApp alerts via IntellixAPI templates.',
  },
  receiveEmailUpdates: {
    label: 'Receive Email Updates',
    description: 'Receive portal summary and approval alerts by email.',
  },
};

export interface ClientContactRecord {
  id: string;
  workspaceId: string;
  clientId: string;
  fullName: string;
  email?: string | null;
  phoneNumber?: string | null;
  designation?: string | null;
  isPrimary: boolean;
  status: 'ACTIVE' | 'INVITED' | 'REVOKED' | string;
  userId?: string | null;
}

export interface WorkspaceClient {
  id: string;
  workspaceId: string;
  clientType: 'INDIVIDUAL' | 'COMPANY';
  name: string;
  companyName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  contactPerson?: string | null;
  designation?: string | null;
  avatarUrl?: string | null;
  logoUrl?: string | null;
  internalNotes?: string | null;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
  contacts?: ClientContactRecord[];
  projects?: Array<{
    id: string;
    projectId: string;
    projectRole: string;
    status: string;
    project: {
      id: string;
      name: string;
      identifierPrefix: string;
      status: string;
      progressStatus?: string;
      progress?: number;
      color?: string | null;
    };
  }>;
  _count?: { contacts: number; projects: number; invitations: number };
}

export interface ProjectClientLink {
  id: string;
  workspaceId: string;
  projectId: string;
  clientId: string;
  contactId?: string | null;
  userId?: string | null;
  projectRole: 'EXTERNAL_CLIENT' | 'CLIENT_APPROVER' | 'CLIENT_VIEWER' | string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  permissions: ClientPermissionsMap;
  notificationFrequency: string;
  receiveWhatsappUpdates: boolean;
  receiveEmailUpdates: boolean;
  lastActiveAt?: string | null;
  createdAt: string;
  client: WorkspaceClient;
  contact?: ClientContactRecord | null;
  user?: {
    id: string;
    displayName?: string | null;
    email?: string | null;
    phoneNumber?: string | null;
    avatarUrl?: string | null;
    lastActiveAt?: string | null;
  } | null;
}

export interface ClientApprovalRecord {
  id: string;
  workspaceId: string;
  projectId: string;
  clientId?: string | null;
  entityType: 'TASK' | 'MILESTONE' | 'FILE' | 'DELIVERABLE';
  entityId: string;
  title: string;
  description?: string | null;
  status: 'AWAITING_CLIENT_APPROVAL' | 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
  feedback?: string | null;
  submissionCount?: number;
  requestedAt: string;
  reviewedAt?: string | null;
  requester?: { id: string; displayName?: string | null; avatarUrl?: string | null } | null;
  reviewer?: { id: string; displayName?: string | null; avatarUrl?: string | null } | null;
  client?: { id: string; name: string; companyName?: string | null } | null;
  history?: Array<{
    id: string;
    action: string;
    comment?: string | null;
    createdAt: string;
    actor?: { id: string; displayName?: string | null } | null;
  }>;
}

export interface ProjectClientsOverviewResponse {
  clients: ProjectClientLink[];
  invitations: any[];
  approvals: ClientApprovalRecord[];
}

export const clientsApi = {
  // Workspace Clients Directory
  listWorkspaceClients: async (
    workspaceId: string,
    params?: { search?: string; status?: string; clientType?: string },
  ): Promise<WorkspaceClient[]> => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.status) qs.set('status', params.status);
    if (params?.clientType) qs.set('clientType', params.clientType);
    const s = qs.toString();
    return apiClient<WorkspaceClient[]>(`/workspaces/${workspaceId}/clients${s ? `?${s}` : ''}`);
  },

  getClient: async (workspaceId: string, clientId: string): Promise<WorkspaceClient> => {
    return apiClient<WorkspaceClient>(`/workspaces/${workspaceId}/clients/${clientId}`);
  },

  createClient: async (
    workspaceId: string,
    payload: {
      clientType?: 'INDIVIDUAL' | 'COMPANY';
      name: string;
      companyName?: string;
      email?: string;
      phoneNumber?: string;
      contactPerson?: string;
      designation?: string;
      internalNotes?: string;
      contacts?: Array<{
        fullName: string;
        email?: string;
        phoneNumber?: string;
        designation?: string;
        isPrimary?: boolean;
      }>;
    },
  ): Promise<WorkspaceClient> => {
    return apiClient<WorkspaceClient>(`/workspaces/${workspaceId}/clients`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateClient: async (
    workspaceId: string,
    clientId: string,
    payload: Partial<WorkspaceClient>,
  ): Promise<WorkspaceClient> => {
    return apiClient<WorkspaceClient>(`/workspaces/${workspaceId}/clients/${clientId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  archiveClient: async (workspaceId: string, clientId: string) => {
    return apiClient(`/workspaces/${workspaceId}/clients/${clientId}/archive`, {
      method: 'POST',
    });
  },

  addContact: async (
    workspaceId: string,
    clientId: string,
    payload: {
      fullName: string;
      email?: string;
      phoneNumber?: string;
      designation?: string;
      isPrimary?: boolean;
    },
  ): Promise<ClientContactRecord> => {
    return apiClient<ClientContactRecord>(`/workspaces/${workspaceId}/clients/${clientId}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  removeContact: async (workspaceId: string, clientId: string, contactId: string) => {
    return apiClient(`/workspaces/${workspaceId}/clients/${clientId}/contacts/${contactId}`, {
      method: 'DELETE',
    });
  },

  // Project Clients, Invitations & Approvals
  listProjectClients: async (projectId: string): Promise<ProjectClientsOverviewResponse> => {
    return apiClient<ProjectClientsOverviewResponse>(`/projects/${projectId}/clients`);
  },

  attachClient: async (
    projectId: string,
    payload: {
      clientId: string;
      contactId?: string;
      projectRole?: string;
      permissions?: Partial<ClientPermissionsMap>;
      notificationFrequency?: string;
      receiveWhatsappUpdates?: boolean;
      receiveEmailUpdates?: boolean;
      sendInviteNotification?: boolean;
      sendViaWhatsapp?: boolean;
      sendViaEmail?: boolean;
      personalMessage?: string;
    },
  ) => {
    return apiClient<{ projectClient: ProjectClientLink; invitation: any }>(
      `/projects/${projectId}/clients/attach`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  inviteNewClient: async (
    projectId: string,
    payload: {
      clientType?: 'INDIVIDUAL' | 'COMPANY';
      name: string;
      companyName?: string;
      contactPerson?: string;
      designation?: string;
      email?: string;
      phoneNumber?: string;
      projectRole?: string;
      permissions?: Partial<ClientPermissionsMap>;
      notificationFrequency?: string;
      receiveWhatsappUpdates?: boolean;
      receiveEmailUpdates?: boolean;
      sendViaWhatsapp?: boolean;
      sendViaEmail?: boolean;
      personalMessage?: string;
      expiresInDays?: string;
    },
  ) => {
    return apiClient<{ client: WorkspaceClient; projectClient: ProjectClientLink; invitation: any }>(
      `/projects/${projectId}/clients/invite`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  updateProjectClient: async (
    projectId: string,
    projectClientId: string,
    payload: {
      projectRole?: string;
      status?: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
      permissions?: Partial<ClientPermissionsMap>;
      notificationFrequency?: string;
      receiveWhatsappUpdates?: boolean;
      receiveEmailUpdates?: boolean;
    },
  ): Promise<ProjectClientLink> => {
    return apiClient<ProjectClientLink>(`/projects/${projectId}/clients/${projectClientId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  removeProjectClient: async (projectId: string, projectClientId: string) => {
    return apiClient(`/projects/${projectId}/clients/${projectClientId}`, { method: 'DELETE' });
  },

  resendClientInvitation: async (projectId: string, invitationId: string) => {
    return apiClient(`/projects/${projectId}/client-invitations/${invitationId}/resend`, {
      method: 'POST',
    });
  },

  revokeClientInvitation: async (projectId: string, invitationId: string) => {
    return apiClient(`/projects/${projectId}/client-invitations/${invitationId}/revoke`, {
      method: 'POST',
    });
  },

  requestClientApproval: async (
    projectId: string,
    payload: {
      entityType: 'TASK' | 'MILESTONE' | 'FILE' | 'DELIVERABLE';
      entityId: string;
      clientId?: string;
      title: string;
      description?: string;
      supportingFileIds?: string[];
    },
  ): Promise<ClientApprovalRecord> => {
    return apiClient<ClientApprovalRecord>(`/projects/${projectId}/client-approvals`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resubmitClientApproval: async (
    projectId: string,
    approvalId: string,
    payload: { note?: string; supportingFileIds?: string[] },
  ): Promise<ClientApprovalRecord> => {
    return apiClient<ClientApprovalRecord>(
      `/projects/${projectId}/client-approvals/${approvalId}/resubmit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  // Public/Auth Invitation Acceptance
  verifyClientInvitationToken: async (token: string) => {
    return apiClient<any>(`/client-invitations/token/${encodeURIComponent(token)}`);
  },

  acceptClientInvitation: async (token: string, displayName?: string) => {
    return apiClient<{
      accepted: boolean;
      projectId: string;
      projectClientId: string;
      redirectUrl: string;
    }>(`/client-invitations/token/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: JSON.stringify({ displayName }),
    });
  },

  // Dedicated Client Portal
  listPortalProjects: async (): Promise<any[]> => {
    return apiClient<any[]>('/client-portal/projects');
  },

  getPortalProject: async (projectId: string): Promise<any> => {
    return apiClient<any>(`/client-portal/projects/${projectId}`);
  },

  submitPortalTaskRequest: async (
    projectId: string,
    payload: { title: string; description?: string; priority?: string; dueDate?: string },
  ) => {
    return apiClient<any>(`/client-portal/projects/${projectId}/task-requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  addPortalComment: async (
    projectId: string,
    payload: { content: string; parentCommentId?: string },
  ) => {
    return apiClient<any>(`/client-portal/projects/${projectId}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadPortalFile: async (
    projectId: string,
    payload: {
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      contentBase64?: string;
      description?: string;
    },
  ) => {
    return apiClient<any>(`/client-portal/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  downloadPortalFile: async (projectId: string, fileId: string, fileName: string) => {
    const token = getAccessToken();
    const res = await fetch(
      `${API_CONFIG.baseUrl}/client-portal/projects/${projectId}/files/${fileId}/download`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!res.ok) throw new Error('Download failed or unauthorized');
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return res.json();
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    return null;
  },

  decidePortalApproval: async (
    projectId: string,
    approvalId: string,
    payload: {
      decision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
      /** The version being answered, so a late or repeated answer never lands on a newer one */
      submissionCount?: number;
      feedback?: string;
      supportingFileIds?: string[];
    },
  ): Promise<ClientApprovalRecord> => {
    return apiClient<ClientApprovalRecord>(
      `/client-portal/projects/${projectId}/approvals/${approvalId}/decide`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  updatePortalPreferences: async (
    projectId: string,
    payload: {
      notificationFrequency?: string;
      receiveWhatsappUpdates?: boolean;
      receiveEmailUpdates?: boolean;
    },
  ) => {
    return apiClient<any>(`/client-portal/projects/${projectId}/preferences`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listPortalNotifications: async (): Promise<any[]> => {
    return apiClient<any[]>('/client-portal/notifications');
  },

  getPortalProfile: async () => {
    return apiClient<any>('/client-portal/profile');
  },

  updatePortalProfile: async (payload: {
    displayName?: string;
    email?: string;
    timezone?: string;
  }) => {
    return apiClient<any>('/client-portal/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },
};

