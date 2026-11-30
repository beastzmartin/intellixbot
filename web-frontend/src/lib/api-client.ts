import { apiClient } from '@/lib/api/client';
import { ApiError as SharedApiError } from '@/lib/api/errors';
import {
  Department,
  DepartmentSummaryStats,
  DepartmentMember,
  DepartmentActivity,
  DepartmentReports,
  DepartmentTask,
} from '@/types/department';

export class ApiError extends Error {
  code: string;
  status: number;
  details?: any;

  constructor(message: string, code: string, status: number, details?: any) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Uses the shared client so departments get token refresh, step-up, and cookie handling too. */
async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  try {
    return await apiClient<T>(endpoint, options);
  } catch (err) {
    if (err instanceof SharedApiError) {
      throw new ApiError(err.message, err.code, err.status, err.errors);
    }
    throw new ApiError(err instanceof Error ? err.message : 'Network error', 'NETWORK_ERROR', 0);
  }
}

export const departmentApi = {
  getSummaryStats: (workspaceId: string): Promise<DepartmentSummaryStats> =>
    request<DepartmentSummaryStats>(`/departments/summary-stats?workspaceId=${workspaceId}`),

  listDepartments: (workspaceId: string, params: { search?: string; status?: string; page?: number; limit?: number } = {}) => {
    const query = new URLSearchParams({ workspaceId });
    if (params.search) query.set('search', params.search);
    if (params.status) query.set('status', params.status);
    if (params.page) query.set('page', params.page.toString());
    if (params.limit) query.set('limit', params.limit.toString());
    return request<{ data: Department[]; meta: any }>(`/departments?${query.toString()}`);
  },

  getDepartment: (departmentId: string): Promise<Department> =>
    request<Department>(`/departments/${departmentId}`),

  createDepartment: (workspaceId: string, payload: any): Promise<Department> =>
    request<Department>(`/departments?workspaceId=${workspaceId}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDepartment: (departmentId: string, payload: any): Promise<Department> =>
    request<Department>(`/departments/${departmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  archiveDepartment: (departmentId: string): Promise<{ success: boolean; message: string }> =>
    request(`/departments/${departmentId}/archive`, { method: 'POST' }),

  restoreDepartment: (departmentId: string): Promise<{ success: boolean; message: string }> =>
    request(`/departments/${departmentId}/restore`, { method: 'POST' }),

  deleteDepartment: (departmentId: string): Promise<{ success: boolean; message: string }> =>
    request(`/departments/${departmentId}`, { method: 'DELETE' }),

  listMembers: (departmentId: string): Promise<DepartmentMember[]> =>
    request<DepartmentMember[]>(`/departments/${departmentId}/members`),

  addMember: (departmentId: string, payload: { userId: string; departmentRole?: string }): Promise<DepartmentMember> =>
    request<DepartmentMember>(`/departments/${departmentId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMemberRole: (departmentId: string, targetUserId: string, role: string) =>
    request(`/departments/${departmentId}/members/${targetUserId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  removeMember: (departmentId: string, targetUserId: string) =>
    request(`/departments/${departmentId}/members/${targetUserId}`, {
      method: 'DELETE',
    }),

  assignManager: (departmentId: string, managerId: string | null) =>
    request(`/departments/${departmentId}/manager`, {
      method: 'PATCH',
      body: JSON.stringify({ managerId }),
    }),

  getDepartmentTasks: (departmentId: string, params: any = {}): Promise<DepartmentTask[]> => {
    const query = new URLSearchParams(params);
    return request<DepartmentTask[]>(`/departments/${departmentId}/tasks?${query.toString()}`);
  },

  getDepartmentReports: (departmentId: string): Promise<DepartmentReports> =>
    request<DepartmentReports>(`/departments/${departmentId}/reports`),

  getDepartmentActivity: (departmentId: string): Promise<DepartmentActivity[]> =>
    request<DepartmentActivity[]>(`/departments/${departmentId}/activity`),
};
