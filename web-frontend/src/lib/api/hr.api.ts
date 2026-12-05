import { apiClient } from './client';

export interface EmployeeProfile {
  id: string;
  workspaceId: string;
  userId?: string | null;
  employeeCode: string;
  fullName: string;
  email?: string | null;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
  departmentId?: string | null;
  designation?: string | null;
  reportingManagerId?: string | null;
  employmentType: string;
  workMode?: string | null;
  joiningDate?: string | null;
  status: string;
  department?: { id: string; name: string; code?: string | null; color?: string | null } | null;
}

export interface AttendanceSessionItem {
  id: string;
  sessionType: 'WORK' | 'BREAK' | 'REMOTE' | 'FIELD' | string;
  startedAt: string;
  endedAt?: string | null;
  durationMinutes: number;
  workMode: string;
  geofenceStatus?: string | null;
  distanceMeters?: number | null;
  locationFlags?: string | null;
}

export interface LocationStampSummary {
  id: string;
  phase: 'CHECK_IN' | 'CHECK_OUT' | string;
  placeName?: string | null;
  insidePlace?: boolean | null;
  distanceMeters?: number | null;
  flags?: string | null;
  recordedAt: string;
}

export interface AttendanceRecord {
  id: string;
  workspaceId: string;
  employeeId: string;
  userId?: string | null;
  date: string;
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'HOLIDAY' | 'WEEKLY_OFF' | 'REMOTE';
  workMode?: string;
  source?: string;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  rawCheckInAt?: string | null;
  rawCheckOutAt?: string | null;
  workMinutes: number;
  breakMinutes?: number;
  lateMinutes?: number;
  earlyLeaveMinutes?: number;
  overtimeMinutes?: number;
  paidLeaveMinutes?: number;
  unpaidLeaveMinutes?: number;
  payableUnits?: number;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  isWfh?: boolean;
  reconciledLeaveId?: string | null;
  discrepancyCode?: string | null;
  discrepancyStatus?: 'NONE' | 'OPEN' | 'RESOLVED' | 'WAIVED' | string;
  discrepancyResolutionNote?: string | null;
  payrollRunId?: string | null;
  payrollLockedAt?: string | null;
  notes?: string | null;
  approvedAt?: string | null;
  shift?: {
    id: string;
    code: string;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight?: boolean;
  } | null;
  sessions?: AttendanceSessionItem[];
  locationStamps?: LocationStampSummary[];
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    designation?: string | null;
    workMode?: string | null;
    department?: { id: string; name: string } | null;
    branch?: { id: string; name: string } | null;
  };
  user?: { id: string; displayName?: string | null; avatarUrl?: string | null } | null;
}

export interface AttendanceSettingsData {
  workspaceId: string;
  timezone: string;
  workStartTime: string;
  workEndTime: string;
  workingDays: number[];
  weeklyHolidays: number[];
  graceMinutes: number;
  halfDayThresholdRatio: number;
  overtimeEnabled: boolean;
  overtimeRequiresApproval: boolean;
  overtimeThresholdMinutes: number | null;
  requireCheckoutAfterHours: number;
  geofenceEnforcement: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  allowRemoteCheckIn: boolean;
  allowWfh: boolean;
  lateDeduction: {
    enabled: boolean;
    thresholdMinutes: number;
    latesPerHalfDay: number;
    latesPerFullDay: number;
  };
  activePolicyVersion?: { id: string; code: string; version: number; title: string } | null;
}

export interface AttendanceCorrectionItem {
  id: string;
  workspaceId: string;
  employeeId: string;
  userId?: string | null;
  requestType: string;
  title: string;
  targetDate?: string | null;
  workMode?: string | null;
  payload?: { checkInAt?: string | null; checkOutAt?: string | null; requestedCheckInAt?: string | null; requestedCheckOutAt?: string | null } | null;
  reason?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | string;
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
}

export interface AttendanceSourceStatus {
  key: string;
  label: string;
  status: string;
  recordsCount30d: number;
  description: string;
}

export interface LeaveRequestItem {
  id: string;
  workspaceId: string;
  employeeId: string;
  userId?: string | null;
  leaveType: string;
  durationMode?: string;
  halfDaySlot?: string | null;
  startTime?: string | null;
  endTime?: string | null;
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
  user?: { id: string; displayName?: string | null; avatarUrl?: string | null } | null;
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
    query?: { from?: string; to?: string; userId?: string; employeeId?: string; departmentId?: string; status?: string; discrepancyStatus?: string }
  ): Promise<AttendanceRecord[]> => {
    const params = new URLSearchParams();
    if (query?.from) params.set('from', query.from);
    if (query?.to) params.set('to', query.to);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    if (query?.status) params.set('status', query.status);
    if (query?.discrepancyStatus) params.set('discrepancyStatus', query.discrepancyStatus);
    const qs = params.toString();
    return apiClient<AttendanceRecord[]>(`/workspaces/${workspaceId}/attendance${qs ? `?${qs}` : ''}`);
  },

  checkIn: async (workspaceId: string, input?: string | { notes?: string; workMode?: string }): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-in`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  checkOut: async (workspaceId: string, input?: string | { notes?: string }): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-out`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  startBreak: async (workspaceId: string, notes?: string) => {
    return apiClient<AttendanceSessionItem>(`/workspaces/${workspaceId}/attendance/break-start`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    });
  },

  endBreak: async (workspaceId: string) => {
    return apiClient<AttendanceSessionItem>(`/workspaces/${workspaceId}/attendance/break-end`, {
      method: 'POST',
    });
  },

  upsertManualAttendance: async (
    workspaceId: string,
    payload: {
      userId?: string;
      employeeId?: string;
      date: string;
      status: string;
      checkInAt?: string;
      checkOutAt?: string;
      workMinutes?: number;
      workMode?: string;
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

  resolveDiscrepancy: async (
    workspaceId: string,
    recordId: string,
    payload: { resolutionStatus: 'RESOLVED' | 'WAIVED'; note: string; checkInAt?: string; checkOutAt?: string }
  ) => {
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/${recordId}/resolve-discrepancy`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAttendanceSettings: async (workspaceId: string): Promise<AttendanceSettingsData> => {
    return apiClient<AttendanceSettingsData>(`/workspaces/${workspaceId}/attendance/settings`);
  },

  updateAttendanceSettings: async (
    workspaceId: string,
    payload: Partial<AttendanceSettingsData>
  ): Promise<AttendanceSettingsData> => {
    return apiClient<AttendanceSettingsData>(`/workspaces/${workspaceId}/attendance/settings`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getAttendanceSources: async (
    workspaceId: string
  ): Promise<{ windowDays: number; openDiscrepancies: number; sources: AttendanceSourceStatus[] }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/sources`);
  },

  listCorrections: async (
    workspaceId: string,
    query?: { status?: string; employeeId?: string }
  ): Promise<AttendanceCorrectionItem[]> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    const qs = params.toString();
    return apiClient<AttendanceCorrectionItem[]>(`/workspaces/${workspaceId}/attendance/corrections${qs ? `?${qs}` : ''}`);
  },

  submitCorrection: async (
    workspaceId: string,
    payload: {
      targetDate: string;
      title?: string;
      requestedCheckInAt?: string;
      requestedCheckOutAt?: string;
      workMode?: string;
      reason: string;
      employeeId?: string;
    }
  ): Promise<AttendanceCorrectionItem> => {
    return apiClient<AttendanceCorrectionItem>(`/workspaces/${workspaceId}/attendance/corrections`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  decideCorrection: async (
    workspaceId: string,
    requestId: string,
    payload: { decision: 'APPROVE' | 'REJECT'; comment?: string }
  ): Promise<AttendanceCorrectionItem> => {
    return apiClient<AttendanceCorrectionItem>(`/workspaces/${workspaceId}/attendance/corrections/${requestId}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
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
    payload: {
      leaveType: string;
      startDate: string;
      endDate: string;
      durationMode?: string;
      halfDaySlot?: string;
      startTime?: string;
      endTime?: string;
      totalDays?: number;
      reason?: string;
    }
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
