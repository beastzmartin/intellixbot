import { apiClient } from './client';

export interface EmployeeProfile {
  id: string;
  workspaceId: string;
  userId: string;
  employeeCode: string;
  fullName: string;
  email?: string | null;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
  departmentId?: string | null;
  designation?: string | null;
  reportingManagerId?: string | null;
  employmentType: string;
  joiningDate?: string | null;
  status: string;
  department?: { id: string; name: string; code?: string | null; color?: string | null } | null;
}

export interface AttendanceRecord {
  id: string;
  workspaceId: string;
  employeeId: string;
  userId: string;
  date: string;
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'HOLIDAY';
  checkInAt?: string | null;
  checkOutAt?: string | null;
  workMinutes: number;
  notes?: string | null;
  approvedAt?: string | null;
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    designation?: string | null;
    department?: { id: string; name: string } | null;
  };
  user?: { id: string; displayName?: string | null; avatarUrl?: string | null };
}

export interface LeaveRequestItem {
  id: string;
  workspaceId: string;
  employeeId: string;
  userId: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  reviewComment?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    designation?: string | null;
    department?: { id: string; name: string } | null;
  };
  user?: { id: string; displayName?: string | null; avatarUrl?: string | null };
}

export const hrApi = {
  listEmployees: async (
    workspaceId: string,
    query?: { status?: string; departmentId?: string; search?: string }
  ): Promise<EmployeeProfile[]> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    if (query?.search) params.set('search', query.search);
    const qs = params.toString();
    return apiClient<EmployeeProfile[]>(`/workspaces/${workspaceId}/employees${qs ? `?${qs}` : ''}`);
  },

  listAttendance: async (
    workspaceId: string,
    query?: { from?: string; to?: string; userId?: string; departmentId?: string; status?: string }
  ): Promise<AttendanceRecord[]> => {
    const params = new URLSearchParams();
    if (query?.from) params.set('from', query.from);
    if (query?.to) params.set('to', query.to);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    if (query?.status) params.set('status', query.status);
    const qs = params.toString();
    return apiClient<AttendanceRecord[]>(`/workspaces/${workspaceId}/attendance${qs ? `?${qs}` : ''}`);
  },

  checkIn: async (workspaceId: string, notes?: string): Promise<AttendanceRecord> => {
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-in`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    });
  },

  checkOut: async (workspaceId: string, notes?: string): Promise<AttendanceRecord> => {
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-out`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    });
  },

  upsertManualAttendance: async (
    workspaceId: string,
    payload: {
      userId: string;
      date: string;
      status: string;
      workMinutes?: number;
      notes?: string;
    }
  ): Promise<AttendanceRecord> => {
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/manual`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  approveAttendance: async (workspaceId: string, recordId: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/${recordId}/approve`, {
      method: 'POST',
    });
  },

  listLeaveRequests: async (
    workspaceId: string,
    query?: { status?: string; userId?: string; departmentId?: string }
  ): Promise<LeaveRequestItem[]> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    const qs = params.toString();
    return apiClient<LeaveRequestItem[]>(`/workspaces/${workspaceId}/leave-requests${qs ? `?${qs}` : ''}`);
  },

  createLeaveRequest: async (
    workspaceId: string,
    payload: { leaveType: string; startDate: string; endDate: string; totalDays?: number; reason?: string }
  ): Promise<LeaveRequestItem> => {
    return apiClient<LeaveRequestItem>(`/workspaces/${workspaceId}/leave-requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  approveLeaveRequest: async (workspaceId: string, leaveId: string, comment?: string) => {
    return apiClient(`/workspaces/${workspaceId}/leave-requests/${leaveId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    });
  },

  rejectLeaveRequest: async (workspaceId: string, leaveId: string, comment?: string) => {
    return apiClient(`/workspaces/${workspaceId}/leave-requests/${leaveId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    });
  },

  cancelLeaveRequest: async (workspaceId: string, leaveId: string) => {
    return apiClient(`/workspaces/${workspaceId}/leave-requests/${leaveId}/cancel`, {
      method: 'POST',
    });
  },
};
