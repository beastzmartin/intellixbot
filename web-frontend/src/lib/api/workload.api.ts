import { apiClient } from './client';

export interface WorkingCalendar {
  id: string;
  workspaceId: string;
  userId?: string | null;
  dailyCapacityMinutes: number;
  workingDays: number[];
  timezone: string;
  holidays?: string[];
}

export interface MemberWorkload {
  userId: string;
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
  departmentName?: string | null;
  dailyCapacityMinutes: number;
  weeklyCapacityMinutes: number;
  allocatedMinutes: number;
  taskCount: number;
  utilizationRate: number;
  status: 'UNDER_CAPACITY' | 'BALANCED' | 'OVER_CAPACITY';
  tasks: Array<{
    id: string;
    title: string;
    taskNumber: number;
    priority: string;
    dueDate?: string | null;
    estimatedMinutes?: number | null;
  }>;
}

export interface RebalanceRecommendation {
  id: string;
  type: 'HIGH_LOAD_TRANSFER';
  fromUserId: string;
  fromUserName: string;
  fromUtilization: number;
  toUserId: string;
  toUserName: string;
  toUtilization: number;
  taskId: string;
  taskTitle: string;
  taskKey: string;
  estimatedMinutes: number;
  explanation: string;
}

export interface WorkloadCriteriaSummary {
  freeMax: number;
  balancedMin: number;
  balancedMax: number;
  busyMin: number;
  busyMax: number;
  overloadedMin: number;
  calculationMode: string;
  overloadAction: 'WARN' | 'CONFIRM' | 'BLOCK';
  includeSubtasks: boolean;
}

export interface WorkspaceWorkloadSummary {
  workspaceId: string;
  startDate: string;
  endDate: string;
  criteria?: WorkloadCriteriaSummary;
  summary?: {
    totalMembers: number;
    freeCount: number;
    balancedCount: number;
    busyCount: number;
    overloadedCount: number;
  };
  members: Array<
    MemberWorkload & {
      loadScore?: number;
      workloadTier?: 'FREE' | 'BALANCED' | 'BUSY' | 'OVERLOADED';
      calculationMode?: string;
    }
  >;
  recommendations: RebalanceRecommendation[];
}

export const workloadApi = {
  async getCapacity(workspaceId: string, userId?: string): Promise<WorkingCalendar> {
    const url = `/workspaces/${workspaceId}/workload/capacity${userId ? `?userId=${userId}` : ''}`;
    const res = await apiClient.get<WorkingCalendar>(url);
    return res.data;
  },

  async updateCapacity(
    workspaceId: string,
    data: {
      userId?: string;
      dailyCapacityMinutes?: number;
      workingDays?: number[];
      timezone?: string;
      holidays?: string[];
    },
  ): Promise<WorkingCalendar> {
    const res = await apiClient.put<WorkingCalendar>(
      `/workspaces/${workspaceId}/workload/capacity`,
      data,
    );
    return res.data;
  },

  async getWorkspaceWorkload(
    workspaceId: string,
    departmentId?: string,
    startDate?: string,
    endDate?: string,
  ): Promise<WorkspaceWorkloadSummary> {
    let url = `/workspaces/${workspaceId}/workload?`;
    if (departmentId) url += `departmentId=${departmentId}&`;
    if (startDate) url += `startDate=${startDate}&`;
    if (endDate) url += `endDate=${endDate}`;
    const res = await apiClient.get<WorkspaceWorkloadSummary>(url);
    return res.data;
  },

  async evaluateAssignment(
    workspaceId: string,
    payload: {
      assigneeIds: string[];
      additionalEstimatedMinutes?: number;
      priority?: string;
      projectId?: string;
      departmentId?: string;
    },
  ): Promise<{
    actionPolicy: 'WARN' | 'CONFIRM' | 'BLOCK';
    hasOverloadRisk: boolean;
    blocked: boolean;
    requiresConfirmation: boolean;
    evaluated: any[];
    overloadedTargets: any[];
    suggestedAlternatives: any[];
  }> {
    return apiClient(`/workspaces/${workspaceId}/workload/evaluate-assignment`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
