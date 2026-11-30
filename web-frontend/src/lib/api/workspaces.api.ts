import { apiClient, apiUploadWithProgress } from './client';

export interface WorkspaceRoleSummary {
  id: string;
  name: string;
  key: string;
  isSystemRole?: boolean;
}

export interface Workspace {
  /** Non-empty when this session must verify more before entering the workspace. */
  signInRequirements?: Array<{ code: string; message: string }>;
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  logoUrl?: string | null;
  businessName?: string | null;
  industryType?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  businessAddress?: string | null;
  country?: string | null;
  workspaceSize?: string | null;
  enabledModules?: string[];
  brandName?: string | null;
  brandColor?: string | null;
  type: 'PERSONAL' | 'TEAM' | 'ORGANIZATION' | 'BUSINESS';
  visibility?: 'PRIVATE' | 'RESTRICTED' | 'ORGANIZATION';
  status?: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' | 'DELETED';
  /** Platform access state of the workspace's subscription. */
  access?: 'FULL' | 'READ_ONLY' | 'BLOCKED';
  subscriptionStatus?: string | null;
  icon?: string | null;
  color?: string | null;
  timezone?: string;
  language?: string;
  currency?: string;
  dateFormat?: string;
  timeFormat?: string;
  organizationId?: string | null;
  organization?: { id: string; name: string; slug: string } | null;
  ownerId?: string;
  owner?: { id: string; displayName?: string | null; phoneNumber?: string; email?: string | null; avatarUrl?: string | null };
  isOwner?: boolean;
  isPersonal?: boolean;
  memberCount?: number;
  memberType?: string;
  memberModuleAccess?: Record<string, boolean>;
  expiresAt?: string | null;
  isFavorite?: boolean;
  isPinned?: boolean;
  sortOrder?: number;
  lastVisitedAt?: string | null;
  lastModule?: string | null;
  preferredDashboard?: string | null;
  navigationPrefs?: Record<string, any>;
  subscription?: { planCode: string; planName: string; status: string; memberLimit: number } | null;
  role?: WorkspaceRoleSummary | string | null;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
}

export type DashboardPerspectiveKey =
  | 'OWNER_OVERVIEW'
  | 'ADMIN_OVERVIEW'
  | 'MANAGER_OVERVIEW'
  | 'DEPARTMENT_HEAD_OVERVIEW'
  | 'PROJECT_MANAGER_OVERVIEW'
  | 'MY_WORK'
  | 'HR_ATTENDANCE_OVERVIEW'
  | 'CLIENT_PORTAL'
  | 'GUEST_WORKSPACE'
  | 'PERSONAL_OVERVIEW';

export interface DashboardDefinition {
  key: DashboardPerspectiveKey;
  label: string;
  shortLabel: string;
  description: string;
  route: string;
  moduleGroup: 'tasks' | 'attendance' | 'client' | 'personal' | 'guest';
  icon: string;
  priority: number;
}

export interface ResolvedDashboardContext {
  workspaceId: string;
  eligibleDashboards: DashboardDefinition[];
  defaultDashboard: DashboardPerspectiveKey;
  activeDashboard: DashboardPerspectiveKey;
  preferredDashboard: DashboardPerspectiveKey | null;
  redirectPath: string;
}

export interface NavigationRegistryItem {
  id: string;
  label: string;
  href: string;
  icon: string;
  group: string;
  moduleGroup: 'tasks' | 'attendance' | 'client';
  requiredPermissions?: string[];
  requiredAnyPermissions?: string[];
  requiredModule?: string;
  excludeInPersonal?: boolean;
  excludeForGuest?: boolean;
  clientOnly?: boolean;
  order: number;
  badgeSource?: 'notifications' | 'inbox' | 'myTasks' | 'today' | 'upcoming' | 'approvals' | 'projects';
}

export interface NavigationGroupOutput {
  key: string;
  label: string;
  items: NavigationRegistryItem[];
}

export interface UserWorkspaceSecurityContext {
  userId: string;
  workspaceId: string;
  workspaceName: string;
  workspaceType: string;
  workspaceStatus: string;
  workspaceLogoUrl: string | null;
  timezone: string;
  membershipId: string | null;
  membershipStatus: string;
  isOwner: boolean;
  memberType: string;
  role: WorkspaceRoleSummary | null;
  workspaceRoles: WorkspaceRoleSummary[];
  employeeId: string | null;
  designation: string | null;
  departmentIds: string[];
  managedDepartmentIds: string[];
  managedTeamScope: string[];
  projectAccess: Array<{ projectId: string; projectName?: string; role: string }>;
  clientAccess: Array<{ projectId: string; clientId: string; projectRole: string }>;
  guestAccess: {
    isGuest: boolean;
    scopedProjectIds: string[];
    scopedTaskIds: string[];
    expiresAt: string | null;
  };
  enabledModules: string[];
  memberModuleAccess: Record<string, boolean>;
  effectivePermissions: string[];
  permissionScopes: Record<string, string>;
  permissionRevision: number;
}

export interface WorkspaceIdea {
  id: string;
  workspaceId: string;
  authorId: string;
  title: string;
  description?: string | null;
  category: string;
  status: 'DRAFT' | 'EXPLORING' | 'PLANNED' | 'CONVERTED' | 'ARCHIVED' | string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' | string;
  tags: string[];
  linkedTaskId?: string | null;
  createdAt: string;
  updatedAt: string;
  author?: { id: string; displayName?: string | null; avatarUrl?: string | null };
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  roleId: string;
  role: WorkspaceRoleSummary | string;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED' | 'DEACTIVATED' | 'REMOVED' | 'EXPIRED' | string;
  memberType?: string;
  moduleAccess?: string | Record<string, boolean> | null;
  scopedProjectIds?: string | null;
  scopedTaskIds?: string | null;
  expiresAt?: string | null;
  taskAssignmentEligible?: boolean;
  departmentId?: string | null;
  designation?: string | null;
  reportingManagerId?: string | null;
  employmentType?: string | null;
  employeeCode?: string | null;
  joinedAt: string;
  lastActiveAt?: string | null;
  assignedTaskCount?: number;
  user: {
    id: string;
    displayName: string | null;
    phoneNumber?: string;
    email?: string | null;
    avatarUrl?: string | null;
    status?: string;
    lastActiveAt?: string | null;
  };
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    email?: string | null;
    designation?: string | null;
    reportingManagerId?: string | null;
    employmentType?: string;
    joiningDate?: string | null;
    status: string;
    department?: { id: string; name: string; code?: string | null; color?: string | null } | null;
  } | null;
}

export interface WorkspaceOverview {
  workspaceId: string;
  totalMembers: number;
  activeMembers: number;
  suspendedMembers: number;
  activeEmployees: number;
  totalDepartments: number;
  activeProjects: number;
  totalProjects: number;
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  overdueTasks: number;
  completionRate: number;
  pendingInvitations: number;
  storageUsageBytes: number;
  storageUsageMb: number;
  priorityBreakdown: {
    urgent: number;
    high: number;
    medium: number;
    low: number;
  };
  recentActivity?: Array<{
    id: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    result: string;
    createdAt: string;
    actor?: { id: string; displayName?: string | null; avatarUrl?: string | null } | null;
  }>;
  subscription?: {
    planCode: string;
    planName: string;
    status: string;
    memberLimit: number;
    storageLimitMb: number;
    billingCycle: string;
  } | null;
}

export interface DashboardSummary {
  metrics: {
    totalTasks: number;
    activeTasks: number;
    completedTasks: number;
    overdueTasks: number;
    completionRate: number;
    activeProjects: number;
    totalProjects: number;
    totalMembers: number;
    priorityBreakdown: {
      urgent: number;
      high: number;
      medium: number;
      low: number;
    };
    workspaceId?: string;
    pendingTasks?: number;
  };
  recentTasks: any[];
  projectWidgets?: {
    myProjects: any[];
    activeProjects: any[];
    projectsDueSoon: any[];
    overdueProjects: any[];
    recentlyUpdatedProjects: any[];
    projectProgressOverview: any[];
    departmentProjects: any[];
    upcomingMilestones: any[];
    employeeWorkload: any[];
    recentProjectActivity: any[];
  };
}

export interface UserContextSnapshot {
  user: any;
  accountType?: string;
  isExternalClientOnly?: boolean;
  /** False for team members: they work in the workspaces they were added to and cannot manage workspaces. */
  workspaceSystem?: boolean;
  clientPortalAccess?: Array<{
    projectClientId: string;
    projectRole: string;
    client: { id: string; name: string; companyName?: string | null; logoUrl?: string | null };
    project: {
      id: string;
      name: string;
      icon?: string | null;
      color?: string | null;
      status: string;
      progress: number;
      progressStatus: string;
    };
  }>;
  activeContext: {
    activeWorkspaceId: string | null;
    personalWorkspaceId: string | null;
    defaultWorkspaceId: string | null;
    lastActiveModule?: string | null;
    preferredDashboard?: string | null;
    activeDashboard?: DashboardPerspectiveKey;
    permissionRevision?: number;
  };
  activePermissions: string[];
  activePermissionMatrix: {
    isOwner: boolean;
    workspaceStatus: string;
    workspaceType?: string;
    enabledModules?: string[];
    memberType?: string;
    memberModuleAccess?: Record<string, boolean>;
    scopedProjectIds?: string[];
    scopedTaskIds?: string[];
    guestExpiresAt?: string | null;
    permissionRevision?: number;
    role: WorkspaceRoleSummary | null;
    permissions: Record<string, { granted: boolean; scope: string; source: string }>;
  } | null;
  securityContext?: UserWorkspaceSecurityContext | null;
  dashboardContext?: ResolvedDashboardContext | null;
  navigation?: {
    items: NavigationRegistryItem[];
    groups: NavigationGroupOutput[];
    attendanceAvailable: boolean;
  } | null;
  organizations: any[];
  workspaces: Workspace[];
  pendingInvitationsCount: number;
  pendingInvitations: any[];
}

export const workspacesApi = {
  getContext: async (): Promise<UserContextSnapshot> => {
    return apiClient<UserContextSnapshot>('/me/context');
  },

  switchWorkspace: async (
    workspaceId: string,
    lastModule?: string
  ): Promise<{
    success: boolean;
    activeWorkspaceId: string;
    workspace: Workspace;
    effectivePermissions: string[];
    permissionMatrix: UserContextSnapshot['activePermissionMatrix'];
    securityContext?: UserWorkspaceSecurityContext | null;
    dashboardContext?: ResolvedDashboardContext | null;
    navigation?: UserContextSnapshot['navigation'];
  }> => {
    return apiClient('/me/context/switch-workspace', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, ...(lastModule ? { lastModule } : {}) }),
    });
  },

  resolveDashboards: async (workspaceId: string, view?: string) => {
    const params = new URLSearchParams({ workspaceId });
    if (view) params.set('view', view);
    return apiClient<ResolvedDashboardContext & { authorized: boolean; requestedView?: string }>(
      `/me/dashboards/resolve?${params.toString()}`
    );
  },

  updateWorkspacePreference: async (
    workspaceId: string,
    payload: {
      isFavorite?: boolean;
      isPinned?: boolean;
      sortOrder?: number;
      lastModule?: string;
      preferredDashboard?: string;
      navigationPrefs?: Record<string, any>;
    }
  ) => {
    return apiClient(`/me/workspaces/${workspaceId}/preference`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  reorderWorkspaces: async (orderedWorkspaceIds: string[]) => {
    return apiClient('/me/workspaces/reorder', {
      method: 'PUT',
      body: JSON.stringify({ orderedWorkspaceIds }),
    });
  },

  getGlobalMyWork: async (workspaceIds?: string[]) => {
    const qs = workspaceIds?.length ? `?workspaceIds=${encodeURIComponent(workspaceIds.join(','))}` : '';
    return apiClient<{
      workspaces: Array<{ id: string; name: string; type: string; color?: string; icon?: string }>;
      items: Array<{
        id: string;
        taskKey?: string;
        title: string;
        priority?: string;
        dueDate?: string;
        status?: { id: string; name: string; category: string; color?: string };
        project?: { id: string; name: string; color?: string } | null;
        workspace?: { id: string; name: string; type: string; color?: string; icon?: string };
      }>;
    }>(`/me/my-work${qs}`);
  },

  getWorkspaces: async (): Promise<Workspace[]> => {
    return apiClient<Workspace[]>('/workspaces');
  },

  getWorkspace: async (id: string): Promise<Workspace> => {
    return apiClient<Workspace>(`/workspaces/${id}`);
  },

  createWorkspace: async (payload: {
    name: string;
    type?: string;
    organizationId?: string;
    description?: string;
    logoUrl?: string;
    businessName?: string;
    industryType?: string;
    country?: string;
    workspaceSize?: string;
    contactEmail?: string;
    contactPhone?: string;
    businessAddress?: string;
    timezone?: string;
    language?: string;
    currency?: string;
    dateFormat?: string;
    timeFormat?: string;
    color?: string;
    brandColor?: string;
    icon?: string;
    enabledModules?: string[];
  }): Promise<Workspace> => {
    return apiClient<Workspace>('/workspaces', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  duplicateWorkspace: async (
    id: string,
    payload: {
      name: string;
      type?: string;
      copySettings?: boolean;
      copyEnabledModules?: boolean;
      copyRoles?: boolean;
      copyTaskTemplates?: boolean;
      copyProjectTemplates?: boolean;
    }
  ): Promise<Workspace> => {
    return apiClient<Workspace>(`/workspaces/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateWorkspace: async (id: string, payload: Partial<Workspace>): Promise<Workspace> => {
    return apiClient<Workspace>(`/workspaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  archiveWorkspace: async (id: string): Promise<Workspace> => {
    return apiClient<Workspace>(`/workspaces/${id}/archive`, { method: 'POST' });
  },

  restoreWorkspace: async (id: string): Promise<Workspace> => {
    return apiClient<Workspace>(`/workspaces/${id}/restore`, { method: 'POST' });
  },

  permanentDeleteWorkspace: async (id: string, confirmationText: string): Promise<{ message: string }> => {
    return apiClient(`/workspaces/${id}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirmationText }),
    });
  },

  transferOwnership: async (id: string, newOwnerId: string): Promise<{ message: string }> => {
    return apiClient(`/workspaces/${id}/transfer-ownership`, {
      method: 'POST',
      body: JSON.stringify({ newOwnerId }),
    });
  },

  leaveWorkspace: async (id: string): Promise<{ message: string }> => {
    return apiClient(`/workspaces/${id}/leave`, { method: 'POST' });
  },

  getOverview: async (workspaceId: string): Promise<WorkspaceOverview> => {
    return apiClient<WorkspaceOverview>(`/workspaces/${workspaceId}/overview`);
  },

  getDashboardSummary: async (workspaceId: string): Promise<DashboardSummary> => {
    return apiClient<DashboardSummary>(`/workspaces/${workspaceId}/dashboard-summary`);
  },

  getSettings: async (workspaceId: string): Promise<{ workspace: Workspace; settings: any }> => {
    return apiClient(`/workspaces/${workspaceId}/settings`);
  },

  updateSettings: async (workspaceId: string, payload: Record<string, any>) => {
    return apiClient(`/workspaces/${workspaceId}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  checkModuleDisableImpact: async (workspaceId: string, enabledModules: string[]) => {
    return apiClient<{
      turningOff: string[];
      requiresConfirmation: boolean;
      warnings: Array<{ moduleKey: string; message: string; impactedModules: string[] }>;
    }>(`/workspaces/${workspaceId}/settings/module-impact`, {
      method: 'POST',
      body: JSON.stringify({ enabledModules }),
    });
  },

  getSubscription: async (workspaceId: string) => {
    return apiClient<{
      subscription: any;
      usage: {
        activeMembers: number;
        memberLimit: number;
        availableSeats?: number;
        storageUsedMb: number;
        storageLimitMb: number;
      };
      wallet?: {
        balanceCents: number;
        currency: string;
        providerStatus: string;
      };
      availablePlans: Array<{ planCode: string; planName: string; memberLimit: number; storageLimitMb: number; features: string[] }>;
    }>(`/workspaces/${workspaceId}/subscription`);
  },

  getMemberImpact: async (workspaceId: string, memberId: string) => {
    return apiClient<{
      memberId: string;
      userId: string;
      impact: {
        openTasks: number;
        managedProjects: number;
        departmentsManaged: number;
        departmentMemberships: number;
        pendingApprovals: number;
        activeAutomations: number;
        recurringTasks: number;
      };
    }>(`/workspaces/${workspaceId}/members/${memberId}/impact`);
  },

  updateMemberModuleAccess: async (
    workspaceId: string,
    memberId: string,
    moduleAccess: Record<string, boolean>
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/module-access`, {
      method: 'PUT',
      body: JSON.stringify({ moduleAccess }),
    });
  },

  convertGuestToMember: async (
    workspaceId: string,
    memberId: string,
    payload: { roleId?: string; memberType?: 'EMPLOYEE' | 'MANAGER'; departmentId?: string; designation?: string }
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/convert-guest`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listIdeas: async (workspaceId: string, status?: string): Promise<WorkspaceIdea[]> => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiClient<WorkspaceIdea[]>(`/workspaces/${workspaceId}/ideas${qs}`);
  },

  createIdea: async (
    workspaceId: string,
    payload: { title: string; description?: string; category?: string; status?: string; priority?: string; tags?: string[] }
  ): Promise<WorkspaceIdea> => {
    return apiClient<WorkspaceIdea>(`/workspaces/${workspaceId}/ideas`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateIdea: async (
    workspaceId: string,
    ideaId: string,
    payload: Partial<WorkspaceIdea>
  ): Promise<WorkspaceIdea> => {
    return apiClient<WorkspaceIdea>(`/workspaces/${workspaceId}/ideas/${ideaId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteIdea: async (workspaceId: string, ideaId: string) => {
    return apiClient(`/workspaces/${workspaceId}/ideas/${ideaId}`, { method: 'DELETE' });
  },

  updateSubscription: async (
    workspaceId: string,
    payload: { planCode?: string; billingCycle?: string; billingEmail?: string }
  ) => {
    return apiClient(`/workspaces/${workspaceId}/subscription`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getAuditLogs: async (
    workspaceId: string,
    query: { action?: string; resourceType?: string; page?: number; limit?: number } = {}
  ) => {
    const params = new URLSearchParams();
    if (query.action) params.set('action', query.action);
    if (query.resourceType) params.set('resourceType', query.resourceType);
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiClient<{ items: any[]; meta: { total: number; page: number; limit: number; totalPages: number } }>(
      `/workspaces/${workspaceId}/audit-logs${qs ? `?${qs}` : ''}`
    );
  },

  getMembers: async (
    workspaceId: string,
    query?: { status?: string; search?: string; roleId?: string; departmentId?: string }
  ): Promise<WorkspaceMember[]> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.search) params.set('search', query.search);
    if (query?.roleId) params.set('roleId', query.roleId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    const qs = params.toString();
    return apiClient<WorkspaceMember[]>(`/workspaces/${workspaceId}/members${qs ? `?${qs}` : ''}`);
  },

  updateMemberProfile: async (
    workspaceId: string,
    memberId: string,
    payload: {
      fullName?: string;
      email?: string;
      departmentId?: string | null;
      designation?: string | null;
      reportingManagerId?: string | null;
      employmentType?: string;
      employeeCode?: string;
      taskAssignmentEligible?: boolean;
    }
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateMemberRole: async (workspaceId: string, memberId: string, roleId: string) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ roleId }),
    });
  },

  suspendMember: async (workspaceId: string, memberId: string) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/suspend`, { method: 'POST' });
  },

  reactivateMember: async (workspaceId: string, memberId: string) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/reactivate`, { method: 'POST' });
  },

  deactivateMember: async (
    workspaceId: string,
    memberId: string,
    payload?: { reassignTasksToUserId?: string; reassignProjectsToUserId?: string; reason?: string }
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}/deactivate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  removeMember: async (
    workspaceId: string,
    memberId: string,
    payload?: { reassignTasksToUserId?: string; reassignProjectsToUserId?: string; reason?: string }
  ) => {
    return apiClient(`/workspaces/${workspaceId}/members/${memberId}`, {
      method: 'DELETE',
      body: JSON.stringify(payload || {}),
    });
  },

  bulkMemberAction: async (
    workspaceId: string,
    payload: {
      memberIds: string[];
      action: 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'CHANGE_ROLE' | 'CHANGE_DEPARTMENT';
      roleId?: string;
      departmentId?: string | null;
    }
  ) => {
    return apiClient<{ affectedCount: number }>(`/workspaces/${workspaceId}/members/bulk`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getDepartments: async (workspaceId: string): Promise<any[]> => {
    const res = await apiClient<any>(`/workspaces/${workspaceId}/departments`);
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.data)) return res.data;
    return [];
  },

  getMembersAssignable: async (workspaceId: string, search?: string): Promise<WorkspaceMember[]> => {
    const params = new URLSearchParams();
    params.set('status', 'ACTIVE');
    params.set('excludeExternalClients', 'true');
    if (search) params.set('search', search);
    return apiClient<WorkspaceMember[]>(`/workspaces/${workspaceId}/members?${params.toString()}`);
  },

  getRoles: async (workspaceId: string): Promise<WorkspaceRoleSummary[]> => {
    return apiClient<WorkspaceRoleSummary[]>(`/workspaces/${workspaceId}/roles`);
  },

  uploadBrandingLogo: async (
    workspaceId: string,
    file: File,
    onProgress?: (percent: number) => void,
  ): Promise<{ logoUrl: string; asset: any }> => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return apiUploadWithProgress<{ logoUrl: string; asset: any }>(
      `/workspaces/${workspaceId}/branding/logo/upload`,
      formData,
      onProgress,
    );
  },
};
