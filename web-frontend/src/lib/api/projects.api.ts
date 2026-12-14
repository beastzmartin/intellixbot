import { apiClient, getAccessToken } from './client';
import { API_CONFIG } from './config';

export type ProjectStatus =
  | 'PLANNING'
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'ACTIVE'
  | 'ON_HOLD'
  | 'UNDER_REVIEW'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ARCHIVED';

export type ProjectPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' | 'NONE';
export type ProjectVisibility = 'PUBLIC' | 'WORKSPACE' | 'PRIVATE' | 'RESTRICTED';
export type ProjectRole = 'OWNER' | 'MANAGER' | 'TEAM_LEAD' | 'MEMBER' | 'VIEWER';
export type ProgressMode = 'TASK_COUNT' | 'MILESTONE_BASED' | 'WEIGHTED';
export type ProgressCalculationMode = 'AUTOMATIC' | 'MANUAL';
export type ProjectProgressStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'ON_TRACK'
  | 'AT_RISK'
  | 'DELAYED'
  | 'COMPLETED';
export type TaskAssignmentPolicy =
  | 'ANY_WORKSPACE_MEMBER'
  | 'PROJECT_MEMBERS_ONLY'
  | 'SELECTED_DEPARTMENTS_ONLY'
  | 'SELECTED_EMPLOYEES_ONLY';
export type ContentVisibility = 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';

export interface ProjectUserRef {
  id: string;
  displayName?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  phoneNumber?: string | null;
}

export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  role: ProjectRole;
  isDirect: boolean;
  directRole?: string | null;
  customPermissions?: Record<string, boolean> | null;
  membershipSource?: 'DIRECT' | 'DEPARTMENT' | 'BOTH';
  inheritedDepartmentIds?: string[];
  joinedAt: string;
  user: ProjectUserRef & {
    departmentMemberships?: Array<{
      department: { id: string; name: string; code?: string | null; color?: string | null };
    }>;
  };
  workload?: {
    totalTasks: number;
    activeTasks: number;
    completedTasks: number;
    estimatedHours: number;
  };
}

export interface ProjectDepartmentLink {
  id: string;
  projectId: string;
  departmentId: string;
  defaultRole: string;
  membershipMode?: 'DYNAMIC' | 'SELECTED_ONLY';
  selectedUserIds?: string | null;
  responsibilities?: string | null;
  department: {
    id: string;
    name: string;
    code?: string | null;
    color?: string | null;
    manager?: ProjectUserRef | null;
    _count?: { members: number };
  };
}

export interface ProjectTaskGroup {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
  color: string;
  sortOrder: number;
  isCollapsed: boolean;
  isArchived: boolean;
  taskCount?: number;
  completedTaskCount?: number;
  completionPercentage?: number;
}

export interface ProjectMilestone {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  description?: string | null;
  startDate?: string | null;
  targetDate: string;
  completionDate?: string | null;
  status: string;
  priority: string;
  progress: number;
  sortOrder: number;
  responsibleUserId?: string | null;
  responsibleUser?: ProjectUserRef | null;
  deliverables?: string | null;
  visibility?: ContentVisibility;
  visibleClientIds?: string | null;
  requiresClientApproval?: boolean;
  clientApprovalStatus?: string;
  dependencies?: Array<{ id: string; dependsOnMilestoneId: string; dependsOnMilestone?: { id: string; title: string; status: string } }>;
  isOverdue?: boolean;
  taskStats?: {
    totalTasks: number;
    completedTasks: number;
    pendingTasks: number;
  };
  tasks?: any[];
  attachments?: any[];
}

export interface ProjectAttachment {
  id: string;
  workspaceId: string;
  projectId: string;
  milestoneId?: string | null;
  uploadedBy: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  category?: string | null;
  description?: string | null;
  versionNumber?: number;
  versionGroupId?: string | null;
  visibility?: ContentVisibility;
  visibleClientIds?: string | null;
  downloadEnabled?: boolean;
  createdAt: string;
  source?: 'PROJECT' | 'TASK';
  task?: { id: string; taskKey: string; title: string } | null;
  milestone?: { id: string; title: string } | null;
  uploader?: ProjectUserRef | null;
}

export interface ProjectCommentRecord {
  id: string;
  workspaceId: string;
  projectId: string;
  authorId: string;
  parentCommentId?: string | null;
  content: string;
  visibility: ContentVisibility;
  visibleClientIds?: string | null;
  isPinned: boolean;
  isEdited?: boolean;
  editedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  author: ProjectUserRef & { accountType?: string };
  replies?: ProjectCommentRecord[];
  reactions?: Array<{ id: string; emoji: string; userId: string; user?: ProjectUserRef }>;
  mentions?: Array<{ id: string; mentionedUserId: string; user?: ProjectUserRef }>;
  attachments?: ProjectAttachment[];
}

export interface ProjectProgressHistoryEntry {
  id: string;
  previousProgress: number;
  newProgress: number;
  previousStatus: string;
  newStatus: string;
  mode: string;
  note?: string | null;
  createdAt: string;
  actor?: ProjectUserRef | null;
}

export interface ProjectNotificationPreference {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  whatsappEnabled: boolean;
  frequency: 'INSTANT' | 'DAILY_SUMMARY' | 'WEEKLY_SUMMARY' | 'IMPORTANT_ONLY' | string;
  events?: Record<string, boolean>;
}

export interface ProjectActivity {
  id: string;
  projectId: string;
  actorId: string;
  activityType: string;
  entityType: string;
  entityId?: string | null;
  fieldChanged?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  metadata?: string | null;
  createdAt: string;
  actor?: ProjectUserRef | null;
}

export interface ProjectTemplate {
  id: string;
  workspaceId: string;
  name: string;
  description?: string | null;
  category: string;
  icon?: string | null;
  color?: string | null;
  templateData: string;
  isSystem: boolean;
  createdAt: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  identifierPrefix: string;
  description?: string | null;
  descriptionFormat?: string;
  icon?: string | null;
  color?: string | null;
  ownerId: string;
  owner?: ProjectUserRef | null;
  status: ProjectStatus;
  priority: ProjectPriority;
  visibility: ProjectVisibility;
  startDate?: string | null;
  dueDate?: string | null;
  estimatedCompletionDate?: string | null;
  estimatedHours?: number | null;
  budget?: number | null;
  currency?: string;
  progress: number;
  progressStatus?: ProjectProgressStatus;
  progressMode?: ProgressMode;
  progressCalculationMode?: ProgressCalculationMode;
  taskAssignmentPolicy?: TaskAssignmentPolicy;
  allowedAssigneeUserIds?: string | null;
  allowedAssigneeDeptIds?: string | null;
  clientPortalEnabled?: boolean;
  autoCompleteOn100?: boolean;
  isBookmarked?: boolean;
  lastViewedAt?: string | null;
  taskCount?: number;
  completedTaskCount?: number;
  activeTaskCount?: number;
  overdueTaskCount?: number;
  pendingApprovalCount?: number;
  memberCount?: number;
  clientCount?: number;
  commentCount?: number;
  fileCount?: number;
  milestoneCount?: number;
  completedMilestoneCount?: number;
  nextMilestone?: (ProjectMilestone & { isOverdue?: boolean }) | null;
  latestActivity?: ProjectActivity | null;
  members?: ProjectMember[];
  departments?: ProjectDepartmentLink[];
  projectClients?: Array<{
    id: string;
    status?: string;
    client?: {
      id: string;
      name: string;
      companyName?: string | null;
      logoUrl?: string | null;
    } | null;
  }>;
  taskGroups?: ProjectTaskGroup[];
  milestones?: Array<ProjectMilestone & { isOverdue?: boolean }>;
  taskLists?: Array<{ id: string; name: string; icon?: string; color?: string; sortOrder: number }>;
  labels?: Array<{ labelId: string; label: { id: string; name: string; color: string } }>;
  accessRoles?: Array<{ roleId: string; role: { id: string; name: string; key: string } }>;
  currentUserRole?: ProjectRole;
  currentUserPermissions?: Record<string, boolean>;
  isExplicitMember?: boolean;
  membershipPendingRequest?: boolean;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
}

export interface ProjectSummaryStats {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  overdueProjects: number;
  onHoldProjects: number;
  upcomingDeadlines: number;
}

export interface ProjectListQuery {
  search?: string;
  ownerId?: string;
  departmentId?: string;
  memberId?: string;
  forTaskCreation?: boolean;
  priority?: string;
  status?: string;
  visibility?: string;
  projectType?: 'ALL' | 'CLIENT' | 'INTERNAL';
  quickFilter?: string;
  minProgress?: number;
  maxProgress?: number;
  startDateFrom?: string;
  dueDateTo?: string;
  includeArchived?: boolean;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  page?: number;
}

export const projectsApi = {
  getProjects: async (workspaceId: string, query?: ProjectListQuery): Promise<Project[]> => {
    const params = new URLSearchParams();
    if (query) {
      Object.entries(query).forEach(([key, val]) => {
        if (val !== undefined && val !== '' && val !== null) {
          params.set(key, String(val));
        }
      });
    }
    const qs = params.toString();
    return apiClient<Project[]>(`/workspaces/${workspaceId}/projects${qs ? `?${qs}` : ''}`);
  },

  getWorkspaceSummary: async (workspaceId: string): Promise<ProjectSummaryStats> => {
    return apiClient<ProjectSummaryStats>(`/workspaces/${workspaceId}/projects/summary`);
  },

  getProject: async (id: string): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}`);
  },

  createProject: async (
    workspaceId: string,
    payload: {
      name: string;
      identifierPrefix?: string;
      description?: string;
      descriptionFormat?: string;
      color?: string;
      icon?: string;
      ownerId?: string;
      managerIds?: string[];
      memberIds?: string[];
      departmentIds?: string[];
      accessRoleIds?: string[];
      priority?: string;
      status?: string;
      visibility?: string;
      startDate?: string | null;
      dueDate?: string | null;
      estimatedCompletionDate?: string | null;
      estimatedHours?: number | null;
      budget?: number | null;
      currency?: string;
      progressMode?: string;
      autoCompleteOn100?: boolean;
      labelIds?: string[];
      inlineTags?: Array<{ name: string; color?: string }>;
      templateId?: string;
    },
  ): Promise<Project> => {
    return apiClient<Project>(`/workspaces/${workspaceId}/projects`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateProject: async (id: string, payload: Record<string, any>): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateAccess: async (
    id: string,
    payload: {
      visibility?: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED';
      accessRoleIds?: string[];
      taskAssignmentPolicy?: TaskAssignmentPolicy;
      allowedAssigneeUserIds?: string[];
      allowedAssigneeDeptIds?: string[];
      clientPortalEnabled?: boolean;
    },
  ): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}/access`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  bookmarkProject: async (id: string): Promise<{ bookmarked: boolean }> => {
    return apiClient(`/projects/${id}/bookmark`, { method: 'POST' });
  },

  unbookmarkProject: async (id: string): Promise<{ bookmarked: boolean }> => {
    return apiClient(`/projects/${id}/bookmark`, { method: 'DELETE' });
  },

  updateManualProgress: async (
    id: string,
    payload: { progress: number; progressStatus: ProjectProgressStatus; note?: string },
  ): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}/progress/manual`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProgressHistory: async (id: string): Promise<ProjectProgressHistoryEntry[]> => {
    return apiClient<ProjectProgressHistoryEntry[]>(`/projects/${id}/progress/history`);
  },

  getEligibleAssignees: async (
    id: string,
  ): Promise<{ policy: TaskAssignmentPolicy; members: any[]; departments: any[] }> => {
    return apiClient(`/projects/${id}/eligible-assignees`);
  },

  getNotificationPreferences: async (id: string): Promise<ProjectNotificationPreference> => {
    return apiClient<ProjectNotificationPreference>(`/projects/${id}/notification-preferences`);
  },

  updateNotificationPreferences: async (
    id: string,
    payload: Partial<ProjectNotificationPreference>,
  ): Promise<ProjectNotificationPreference> => {
    return apiClient<ProjectNotificationPreference>(`/projects/${id}/notification-preferences`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  exportProjectData: async (id: string): Promise<any> => {
    return apiClient(`/projects/${id}/export`);
  },

  archiveProject: async (id: string): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}/archive`, { method: 'POST' });
  },

  restoreProject: async (id: string): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}/restore`, { method: 'POST' });
  },

  duplicateProject: async (
    id: string,
    payload?: {
      name?: string;
      includeDetails?: boolean;
      includeTaskGroups?: boolean;
      includeTasks?: boolean;
      includeMilestones?: boolean;
      includeChecklists?: boolean;
      includeTags?: boolean;
      includeDepartments?: boolean;
      includeMembers?: boolean;
    },
  ): Promise<Project> => {
    return apiClient<Project>(`/projects/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  getDeleteImpact: async (
    id: string,
  ): Promise<{ taskCount: number; memberCount: number; milestoneCount: number; fileCount: number }> => {
    return apiClient(`/projects/${id}/impact`);
  },

  deleteProject: async (id: string): Promise<{ message: string }> => {
    return apiClient<{ message: string }>(`/projects/${id}`, { method: 'DELETE' });
  },

  getOverview: async (id: string): Promise<any> => {
    return apiClient(`/projects/${id}/overview`);
  },

  getWorkload: async (id: string, departmentId?: string): Promise<any> => {
    return apiClient(`/projects/${id}/workload${departmentId ? `?departmentId=${departmentId}` : ''}`);
  },

  getReports: async (id: string, params?: Record<string, string>): Promise<any> => {
    const qs = params ? new URLSearchParams(params).toString() : '';
    return apiClient(`/projects/${id}/reports${qs ? `?${qs}` : ''}`);
  },

  downloadReportCsv: async (id: string, filename = 'project-report.csv') => {
    const token = getAccessToken();
    const res = await fetch(`${API_CONFIG.baseUrl}/projects/${id}/reports?format=csv`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Failed to export CSV report');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },

  getActivity: async (
    id: string,
    params?: { actorId?: string; activityType?: string; dateFrom?: string; dateTo?: string; limit?: number },
  ): Promise<ProjectActivity[]> => {
    const qs = new URLSearchParams();
    if (params?.actorId) qs.set('actorId', params.actorId);
    if (params?.activityType) qs.set('activityType', params.activityType);
    if (params?.dateFrom) qs.set('dateFrom', params.dateFrom);
    if (params?.dateTo) qs.set('dateTo', params.dateTo);
    if (params?.limit) qs.set('limit', String(params.limit));
    const s = qs.toString();
    return apiClient<ProjectActivity[]>(`/projects/${id}/activity${s ? `?${s}` : ''}`);
  },

  getPermissionMatrix: async (): Promise<Record<string, Record<string, boolean>>> => {
    return apiClient('/projects/permission-matrix');
  },

  // Members & Departments
  getMembers: async (id: string, params?: { search?: string; role?: string; source?: string }): Promise<ProjectMember[]> => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.role) qs.set('role', params.role);
    if (params?.source) qs.set('source', params.source);
    const s = qs.toString();
    return apiClient<ProjectMember[]>(`/projects/${id}/members${s ? `?${s}` : ''}`);
  },

  addMembers: async (id: string, members: Array<{ userId: string; role?: string }>): Promise<ProjectMember[]> => {
    return apiClient<ProjectMember[]>(`/projects/${id}/members`, {
      method: 'POST',
      body: JSON.stringify({ members }),
    });
  },

  updateMemberRole: async (id: string, userId: string, role: string): Promise<ProjectMember> => {
    return apiClient<ProjectMember>(`/projects/${id}/members/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },

  updateMemberPermissions: async (
    id: string,
    userId: string,
    permissions: Record<string, boolean>,
  ): Promise<ProjectMember> => {
    return apiClient<ProjectMember>(`/projects/${id}/members/${userId}/permissions`, {
      method: 'PATCH',
      body: JSON.stringify({ permissions }),
    });
  },

  removeMember: async (id: string, userId: string, transferTasksToUserId?: string): Promise<{ success: boolean }> => {
    const qs = transferTasksToUserId ? `?transferTasksToUserId=${transferTasksToUserId}` : '';
    return apiClient(`/projects/${id}/members/${userId}${qs}`, { method: 'DELETE' });
  },

  getMemberHistory: async (id: string): Promise<any[]> => {
    return apiClient(`/projects/${id}/members/history`);
  },

  getDepartments: async (id: string): Promise<ProjectDepartmentLink[]> => {
    return apiClient<ProjectDepartmentLink[]>(`/projects/${id}/departments`);
  },

  assignDepartments: async (
    id: string,
    departmentIds: string[],
    defaultRole = 'MEMBER',
    options?: { membershipMode?: 'DYNAMIC' | 'SELECTED_ONLY'; selectedUserIds?: string[]; responsibilities?: string },
  ): Promise<ProjectDepartmentLink[]> => {
    return apiClient<ProjectDepartmentLink[]>(`/projects/${id}/departments`, {
      method: 'POST',
      body: JSON.stringify({
        departmentIds,
        defaultRole,
        ...(options || {}),
      }),
    });
  },

  removeDepartment: async (id: string, departmentId: string): Promise<{ success: boolean }> => {
    return apiClient(`/projects/${id}/departments/${departmentId}`, { method: 'DELETE' });
  },

  // Task Groups / Sections
  getTaskGroups: async (id: string, includeArchived = false): Promise<ProjectTaskGroup[]> => {
    return apiClient<ProjectTaskGroup[]>(`/projects/${id}/task-groups?includeArchived=${includeArchived}`);
  },

  createTaskGroup: async (id: string, payload: { name: string; color?: string }): Promise<ProjectTaskGroup> => {
    return apiClient<ProjectTaskGroup>(`/projects/${id}/task-groups`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTaskGroup: async (
    projectId: string,
    groupId: string,
    payload: { name?: string; color?: string; isCollapsed?: boolean; isArchived?: boolean },
  ): Promise<ProjectTaskGroup> => {
    return apiClient<ProjectTaskGroup>(`/projects/${projectId}/task-groups/${groupId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  reorderTaskGroups: async (projectId: string, groupIds: string[]): Promise<ProjectTaskGroup[]> => {
    return apiClient<ProjectTaskGroup[]>(`/projects/${projectId}/task-groups/reorder`, {
      method: 'POST',
      body: JSON.stringify({ groupIds }),
    });
  },

  deleteTaskGroup: async (projectId: string, groupId: string, moveTasksToGroupId?: string | null) => {
    const qs = moveTasksToGroupId ? `?moveTasksToGroupId=${moveTasksToGroupId}` : '';
    return apiClient<{ success: boolean }>(`/projects/${projectId}/task-groups/${groupId}${qs}`, {
      method: 'DELETE',
    });
  },

  // Milestones
  getMilestones: async (id: string): Promise<ProjectMilestone[]> => {
    return apiClient<ProjectMilestone[]>(`/projects/${id}/milestones`);
  },

  createMilestone: async (
    id: string,
    payload: {
      title: string;
      description?: string;
      startDate?: string | null;
      targetDate: string;
      priority?: string;
      responsibleUserId?: string | null;
      taskIds?: string[];
    },
  ): Promise<ProjectMilestone> => {
    return apiClient<ProjectMilestone>(`/projects/${id}/milestones`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateMilestone: async (
    projectId: string,
    milestoneId: string,
    payload: Record<string, any>,
  ): Promise<ProjectMilestone> => {
    return apiClient<ProjectMilestone>(`/projects/${projectId}/milestones/${milestoneId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  reorderMilestones: async (projectId: string, milestoneIds: string[]): Promise<ProjectMilestone[]> => {
    return apiClient<ProjectMilestone[]>(`/projects/${projectId}/milestones/reorder`, {
      method: 'POST',
      body: JSON.stringify({ milestoneIds }),
    });
  },

  assignTasksToMilestone: async (projectId: string, milestoneId: string, taskIds: string[]) => {
    return apiClient(`/projects/${projectId}/milestones/${milestoneId}/tasks`, {
      method: 'POST',
      body: JSON.stringify({ taskIds }),
    });
  },

  deleteMilestone: async (projectId: string, milestoneId: string) => {
    return apiClient(`/projects/${projectId}/milestones/${milestoneId}`, { method: 'DELETE' });
  },

  // Files
  getFiles: async (
    projectId: string,
    params?: { search?: string; mimePrefix?: string; uploadedBy?: string },
  ): Promise<ProjectAttachment[]> => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.mimePrefix) qs.set('mimePrefix', params.mimePrefix);
    if (params?.uploadedBy) qs.set('uploadedBy', params.uploadedBy);
    const s = qs.toString();
    return apiClient<ProjectAttachment[]>(`/projects/${projectId}/files${s ? `?${s}` : ''}`);
  },

  uploadFile: async (
    projectId: string,
    payload: {
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      contentBase64?: string;
      milestoneId?: string | null;
    },
  ): Promise<ProjectAttachment> => {
    return apiClient<ProjectAttachment>(`/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  downloadFile: async (projectId: string, fileId: string, fileName: string) => {
    const token = getAccessToken();
    const res = await fetch(`${API_CONFIG.baseUrl}/projects/${projectId}/files/${fileId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Download failed or unauthorized');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  },

  deleteFile: async (projectId: string, fileId: string) => {
    return apiClient(`/projects/${projectId}/files/${fileId}`, { method: 'DELETE' });
  },

  // Templates
  getTemplates: async (workspaceId: string): Promise<ProjectTemplate[]> => {
    return apiClient<ProjectTemplate[]>(`/workspaces/${workspaceId}/project-templates`);
  },

  saveAsTemplate: async (
    projectId: string,
    payload: {
      name: string;
      description?: string;
      category?: string;
      includeTasks?: boolean;
      includeMilestones?: boolean;
    },
  ): Promise<ProjectTemplate> => {
    return apiClient<ProjectTemplate>(`/projects/${projectId}/templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Files Metadata, Versioning & Milestone Dependencies
  uploadFileWithMeta: async (
    projectId: string,
    payload: {
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      contentBase64?: string;
      milestoneId?: string | null;
      category?: string;
      description?: string;
      visibility?: ContentVisibility;
      visibleClientIds?: string[];
      downloadEnabled?: boolean;
    },
  ): Promise<ProjectAttachment> => {
    return apiClient<ProjectAttachment>(`/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateFile: async (
    projectId: string,
    fileId: string,
    payload: {
      category?: string;
      description?: string | null;
      visibility?: ContentVisibility;
      visibleClientIds?: string[];
      downloadEnabled?: boolean;
    },
  ): Promise<ProjectAttachment> => {
    return apiClient<ProjectAttachment>(`/projects/${projectId}/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  uploadFileVersion: async (
    projectId: string,
    fileId: string,
    payload: {
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      contentBase64?: string;
      description?: string;
    },
  ): Promise<ProjectAttachment> => {
    return apiClient<ProjectAttachment>(`/projects/${projectId}/files/${fileId}/versions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  addMilestoneDependency: async (projectId: string, milestoneId: string, dependsOnMilestoneId: string) => {
    return apiClient(`/projects/${projectId}/milestones/${milestoneId}/dependencies`, {
      method: 'POST',
      body: JSON.stringify({ dependsOnMilestoneId }),
    });
  },

  removeMilestoneDependency: async (projectId: string, milestoneId: string, dependsOnMilestoneId: string) => {
    return apiClient(`/projects/${projectId}/milestones/${milestoneId}/dependencies/${dependsOnMilestoneId}`, {
      method: 'DELETE',
    });
  },

  // Project Comments & Discussions
  getComments: async (
    projectId: string,
    params?: { search?: string; visibility?: string },
  ): Promise<{ comments: ProjectCommentRecord[]; lastReadAt?: string | null; unreadCount: number }> => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.visibility) qs.set('visibility', params.visibility);
    const s = qs.toString();
    return apiClient(`/projects/${projectId}/comments${s ? `?${s}` : ''}`);
  },

  createComment: async (
    projectId: string,
    payload: {
      content: string;
      parentCommentId?: string;
      visibility?: ContentVisibility;
      visibleClientIds?: string[];
      attachmentIds?: string[];
    },
  ): Promise<ProjectCommentRecord> => {
    return apiClient<ProjectCommentRecord>(`/projects/${projectId}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateComment: async (
    projectId: string,
    commentId: string,
    payload: { content?: string; visibility?: ContentVisibility; visibleClientIds?: string[] },
  ): Promise<ProjectCommentRecord> => {
    return apiClient<ProjectCommentRecord>(`/projects/${projectId}/comments/${commentId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteComment: async (projectId: string, commentId: string) => {
    return apiClient(`/projects/${projectId}/comments/${commentId}`, { method: 'DELETE' });
  },

  toggleCommentReaction: async (projectId: string, commentId: string, emoji: string) => {
    return apiClient(`/projects/${projectId}/comments/${commentId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  },

  togglePinComment: async (projectId: string, commentId: string) => {
    return apiClient(`/projects/${projectId}/comments/${commentId}/pin`, { method: 'POST' });
  },

  markCommentsRead: async (projectId: string) => {
    return apiClient(`/projects/${projectId}/comments/mark-read`, { method: 'POST' });
  },

  requestMembership: async (
    projectId: string,
    payload?: { note?: string; requestedRole?: 'MEMBER' | 'TEAM_LEAD' },
  ): Promise<{ status: string; projectId: string; requestedRole: string; requestedAt: string; alreadyRequested?: boolean }> => {
    return apiClient(`/projects/${projectId}/membership-request`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },
};
