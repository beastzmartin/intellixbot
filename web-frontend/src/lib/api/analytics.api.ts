import { apiClient } from './client';

export interface PersonalAnalytics {
  totalTasks: number;
  completedCount: number;
  activeCount: number;
  overdueCount: number;
  dueTodayCount: number;
  completionRate: number;
  totalTrackedSeconds: number;
  trackedHours: number;
  priorityDistribution: Record<string, number>;
  statusCategoryBreakdown: Record<string, number>;
}

export interface ProjectAnalytics {
  projectId: string;
  projectName: string;
  totalTasks: number;
  completedTasks: number;
  activeTasks: number;
  overdueTasks: number;
  completionRate: number;
  statusBreakdown: Record<string, number>;
  priorityBreakdown: Record<string, number>;
  milestones: Array<{
    id: string;
    title: string;
    status: string;
    targetDate: string;
  }>;
}

export interface DepartmentAnalytics {
  departmentId: string;
  departmentName: string;
  totalTasks: number;
  completedTasks: number;
  unassignedTasks: number;
  pendingApprovals: number;
  completionRate: number;
  members: Array<{
    id: string;
    name: string | null;
    role: string;
    assignedTaskCount: number;
  }>;
}

export interface OrganizationAnalytics {
  organizationId: string;
  totalWorkspaces: number;
  totalProjects: number;
  totalTasks: number;
  completedTasks: number;
  activeMembers: number;
  overallCompletionRate: number;
}

export interface OperationalInsight {
  id: string;
  type: 'DEADLINES_SOON' | 'OVERDUE_URGENT' | 'UNASSIGNED_HIGH' | 'STALE_APPROVALS';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  description: string;
  count: number;
  suggestedAction: string;
  affectedIds: string[];
}

export const analyticsApi = {
  async getMyAnalytics(workspaceId: string, range?: string): Promise<PersonalAnalytics> {
    const url = `/me/analytics?workspaceId=${workspaceId}${range ? `&range=${range}` : ''}`;
    const res = await apiClient.get<PersonalAnalytics>(url);
    return res.data;
  },

  async getProjectAnalytics(projectId: string): Promise<ProjectAnalytics> {
    const res = await apiClient.get<ProjectAnalytics>(`/projects/${projectId}/analytics`);
    return res.data;
  },

  async getDepartmentAnalytics(departmentId: string): Promise<DepartmentAnalytics> {
    const res = await apiClient.get<DepartmentAnalytics>(`/departments/${departmentId}/analytics`);
    return res.data;
  },

  async getOrganizationAnalytics(organizationId: string): Promise<OrganizationAnalytics> {
    const res = await apiClient.get<OrganizationAnalytics>(
      `/organizations/${organizationId}/analytics`,
    );
    return res.data;
  },

  async getOperationalInsights(workspaceId: string): Promise<OperationalInsight[]> {
    const res = await apiClient.get<OperationalInsight[]>(
      `/workspaces/${workspaceId}/analytics/insights`,
    );
    return res.data;
  },
};
