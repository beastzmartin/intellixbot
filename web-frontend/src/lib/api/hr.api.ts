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
  attendanceCredentials?: Array<{ id: string; credentialType: string; externalBadgeId: string }>;
  shiftAssignments?: Array<{
    id: string;
    shift?: { id: string; name: string; startTime: string; endTime: string; isOvernight?: boolean } | null;
  }>;
}

export interface AttendanceSessionItem {
  id: string;
  sessionType: 'WORK' | 'BREAK' | 'REMOTE' | 'FIELD' | string;
  startedAt: string;
  endedAt?: string | null;
  durationMinutes: number;
  isPaidBreak?: boolean;
  workMode: string;
  method?: string;
  geofenceStatus?: string | null;
  distanceMeters?: number | null;
  locationFlags?: string | null;
}

export interface AttendancePunchEventItem {
  id: string;
  eventType: string;
  method: string;
  workMode: string;
  occurredAt: string;
  receivedAt: string;
  dateKey: string;
  isOffline: boolean;
  conflictStatus: string;
  conflictReason?: string | null;
  geofenceStatus?: string | null;
  distanceMeters?: number | null;
  selfieAssetId?: string | null;
  employee?: { id: string; employeeCode: string; fullName: string } | null;
  qrTerminal?: { id: string; name: string; code: string } | null;
  deviceAdapter?: { id: string; name: string; providerType: string } | null;
}

export interface AttendanceQrTerminalItem {
  id: string;
  workspaceId: string;
  name: string;
  code: string;
  branchId?: string | null;
  locationId?: string | null;
  rotationSeconds: number;
  isActive: boolean;
  lastIssuedAt?: string | null;
  createdAt: string;
}

export interface AttendanceDeviceAdapterItem {
  id: string;
  workspaceId: string;
  name: string;
  providerType: string;
  endpointUrl?: string | null;
  branchId?: string | null;
  employeeMappingField: string;
  isActive: boolean;
  lastSyncAt?: string | null;
  lastSyncStatus?: string | null;
  lastSyncSummary?: { receivedCount?: number; processedCount?: number; rejectedCount?: number } | null;
  _count?: { credentials: number; punchEvents: number };
}

export interface AttendanceEmployeeCredentialItem {
  id: string;
  workspaceId: string;
  employeeId: string;
  adapterId?: string | null;
  externalBadgeId: string;
  credentialType: string;
  status: 'ACTIVE' | 'REVOKED' | string;
  enrolledAt: string;
  employee?: { id: string; employeeCode: string; fullName: string };
  adapter?: { id: string; name: string; providerType: string } | null;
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
  expectedMinutes?: number;
  breakMinutes?: number;
  paidBreakMinutes?: number;
  unpaidBreakMinutes?: number;
  lateMinutes?: number;
  earlyLeaveMinutes?: number;
  undertimeMinutes?: number;
  overtimeMinutes?: number;
  paidLeaveMinutes?: number;
  unpaidLeaveMinutes?: number;
  payableUnits?: number;
  verificationStatus?: string;
  selfieAssetId?: string | null;
  qrVerified?: boolean;
  offlineSynced?: boolean;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  isWfh?: boolean;
  reconciledLeaveId?: string | null;
  discrepancyCode?: string | null;
  discrepancyStatus?: 'NONE' | 'OPEN' | 'RESOLVED' | 'WAIVED' | string;
  discrepancyResolutionNote?: string | null;
  payrollRunId?: string | null;
  payrollLockedAt?: string | null;
  liveState?:
    | 'NOT_CHECKED_IN'
    | 'WORKING'
    | 'ON_BREAK'
    | 'CHECKED_OUT'
    | 'MISSING_PUNCH'
    | 'PENDING_VERIFICATION'
    | 'PENDING_OFFLINE_SYNC';
  verificationPending?: boolean;
  verificationFlagged?: boolean;
  canCheckIn?: boolean;
  canCheckOut?: boolean;
  canStartBreak?: boolean;
  canEndBreak?: boolean;
  sessionCount?: number;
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
  paidBreakMinutes?: number;
  overtimeEnabled: boolean;
  overtimeRequiresApproval: boolean;
  overtimeThresholdMinutes: number | null;
  requireCheckoutAfterHours: number;
  geofenceEnforcement: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  allowRemoteCheckIn: boolean;
  allowWfh: boolean;
  selfieVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  qrVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  gpsMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedWorkModes?: string[];
  allowedMethods?: string[];
  effectiveAllowedMethods?: string[];
  allowOfflineCheckIn?: boolean;
  offlineMaxAgeHours?: number;
  lateDeduction: {
    enabled: boolean;
    thresholdMinutes: number;
    latesPerHalfDay: number;
    latesPerFullDay: number;
  };
  approvalChainConfig?: {
    regularizationAutoCreateFlow?: boolean;
    overtimeAutoApproveBelowMinutes?: number | null;
    closingRequiresApproval?: boolean;
  };
  locationPolicy?: {
    consentRequired: boolean;
    platformConsentEnforced?: boolean;
    captureMode: 'PUNCH_ONLY' | 'CONTINUOUS_POLICY_ONLY';
    storeRawCoordinates: boolean;
    retentionDays: number;
    maxPlatformRetentionDays?: number;
    coordinateViewerRoles: string[];
  };
  platformPolicy?: {
    enabled: boolean;
    allowedMethods: string[];
    defaultOfflineMaxHours: number;
    locationConsentRequired: boolean;
    maxLocationRetentionDays: number;
    expiredAccess: string;
  } | null;
  activePolicyVersion?: { id: string; code: string; version: number; title: string } | null;
}

export interface AttendancePrivacyOverview {
  locationPolicy: NonNullable<AttendanceSettingsData['locationPolicy']>;
  platformPolicy?: AttendanceSettingsData['platformPolicy'];
  canViewCoordinates: boolean;
  myConsent: {
    status: 'GRANTED' | 'WITHDRAWN' | 'NONE';
    disclosureVersion: number | null;
    decidedAt: string | null;
  };
  disclosure: {
    version: number;
    text: string;
  };
  unpurgedCoordinatesCount: number;
  lastPurgedAt: string | null;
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

  checkIn: async (
    workspaceId: string,
    input?:
      | string
      | {
          notes?: string;
          workMode?: string;
          method?: string;
          qrToken?: string;
          selfieAssetId?: string;
          latitude?: number;
          longitude?: number;
          accuracyMeters?: number;
          idempotencyKey?: string;
        }
  ): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-in`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  checkOut: async (
    workspaceId: string,
    input?:
      | string
      | {
          notes?: string;
          method?: string;
          qrToken?: string;
          selfieAssetId?: string;
          latitude?: number;
          longitude?: number;
          accuracyMeters?: number;
          idempotencyKey?: string;
        }
  ): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-out`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  uploadSelfie: async (workspaceId: string, file: File): Promise<{ assetId: string; originalFileName: string }> => {
    const fd = new FormData();
    fd.append('file', file);
    return apiClient(`/workspaces/${workspaceId}/attendance/selfie`, {
      method: 'POST',
      body: fd,
    });
  },

  listPunchEvents: async (
    workspaceId: string,
    query?: { employeeId?: string; dateKey?: string; limit?: number }
  ): Promise<AttendancePunchEventItem[]> => {
    const params = new URLSearchParams();
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    if (query?.dateKey) params.set('dateKey', query.dateKey);
    if (query?.limit) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiClient<AttendancePunchEventItem[]>(`/workspaces/${workspaceId}/attendance/punch-events${qs ? `?${qs}` : ''}`);
  },

  bulkCorrect: async (
    workspaceId: string,
    payload: {
      reason: string;
      items: Array<{
        employeeId: string;
        date: string;
        status?: string;
        checkInAt?: string;
        checkOutAt?: string;
        workMode?: string;
        notes?: string;
      }>;
    }
  ): Promise<{ processed: number; results: Array<{ employeeId: string; date: string; status: string; lockedByPayroll: boolean }> }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/bulk-correct`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  sweepMissingPunches: async (workspaceId: string): Promise<{ evaluated: number; flaggedMissingPunch: number }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/sweep-missing`, { method: 'POST' });
  },

  listQrTerminals: async (workspaceId: string): Promise<AttendanceQrTerminalItem[]> => {
    return apiClient<AttendanceQrTerminalItem[]>(`/workspaces/${workspaceId}/attendance/qr-terminals`);
  },

  createQrTerminal: async (
    workspaceId: string,
    payload: { name: string; code?: string; rotationSeconds?: number }
  ): Promise<AttendanceQrTerminalItem> => {
    return apiClient<AttendanceQrTerminalItem>(`/workspaces/${workspaceId}/attendance/qr-terminals`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  toggleQrTerminal: async (workspaceId: string, terminalId: string, isActive: boolean) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/qr-terminals/${terminalId}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
  },

  issueQrToken: async (
    workspaceId: string,
    terminalId: string
  ): Promise<{ terminalId: string; terminalName: string; terminalCode: string; token: string; expiresAt: string; rotationSeconds: number }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/qr-terminals/${terminalId}/token`, {
      method: 'POST',
    });
  },

  listDeviceAdapters: async (
    workspaceId: string
  ): Promise<{ activeCredentialsCount: number; adapters: AttendanceDeviceAdapterItem[] }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/device-adapters`);
  },

  createDeviceAdapter: async (
    workspaceId: string,
    payload: { name: string; providerType?: string; endpointUrl?: string; employeeMappingField?: string }
  ): Promise<{ adapter: AttendanceDeviceAdapterItem; webhookSecretOnce?: string }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/device-adapters`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listCredentials: async (workspaceId: string, employeeId?: string): Promise<AttendanceEmployeeCredentialItem[]> => {
    const qs = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : '';
    return apiClient<AttendanceEmployeeCredentialItem[]>(`/workspaces/${workspaceId}/attendance/credentials${qs}`);
  },

  enrollCredential: async (
    workspaceId: string,
    payload: { employeeId: string; adapterId?: string; externalBadgeId: string; credentialType?: string }
  ): Promise<AttendanceEmployeeCredentialItem> => {
    return apiClient<AttendanceEmployeeCredentialItem>(`/workspaces/${workspaceId}/attendance/credentials`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeCredential: async (workspaceId: string, credentialId: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/credentials/${credentialId}`, { method: 'DELETE' });
  },

  startBreak: async (workspaceId: string, notes?: string, breakCategory?: string) => {
    return apiClient<AttendanceSessionItem>(`/workspaces/${workspaceId}/attendance/break-start`, {
      method: 'POST',
      body: JSON.stringify({ notes, ...(breakCategory ? { breakCategory } : {}) }),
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
      attachmentAssetId?: string;
      proofUrl?: string;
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

  getPrivacyOverview: async (workspaceId: string): Promise<AttendancePrivacyOverview> => {
    return apiClient<AttendancePrivacyOverview>(`/workspaces/${workspaceId}/attendance/privacy`);
  },

  updateLocationConsent: async (workspaceId: string, granted: boolean, note?: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/location-consent`, {
      method: 'POST',
      body: JSON.stringify({ granted, ...(note ? { note } : {}) }),
    });
  },

  purgeExpiredLocations: async (workspaceId: string): Promise<{ retentionDays: number; punchEventsPurged: number; stampsPurged: number }> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/purge-expired-locations`, {
      method: 'POST',
    });
  },

  getAutomationOverview: async (workspaceId: string) => {
    return apiClient<{ capabilities: any[]; rules: any[]; recentEvents: any[] }>(`/workspaces/${workspaceId}/attendance/automation/overview`);
  },

  runAutomationSweep: async (workspaceId: string) => {
    return apiClient<{
      dateKey: string;
      evaluatedMissingPunches: number;
      flaggedMissingPunches: number;
      repeatedExceptionsEmitted: number;
      shiftRemindersEmitted: number;
    }>(`/workspaces/${workspaceId}/attendance/automation/sweep`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  // --- Attendance 3.0 Part 02: Attendance Policy Engine API ---

  listAttendancePolicies: async (
    workspaceId: string,
    query?: { status?: string; search?: string; scopeType?: string },
  ) => {
    const params = new URLSearchParams();
    if (query?.status && query.status !== 'ALL') params.set('status', query.status);
    if (query?.search) params.set('search', query.search);
    if (query?.scopeType && query.scopeType !== 'ALL') params.set('scopeType', query.scopeType);
    const qs = params.toString();
    return apiClient<AttendancePolicyListResponse>(
      `/workspaces/${workspaceId}/attendance/policies${qs ? `?${qs}` : ''}`,
    );
  },

  getAttendancePolicyDetail: async (workspaceId: string, policyId: string) => {
    return apiClient<AttendancePolicyItem>(`/workspaces/${workspaceId}/attendance/policies/${policyId}`);
  },

  listAttendancePolicyTemplates: async (workspaceId: string) => {
    return apiClient<AttendancePolicyTemplate[]>(`/workspaces/${workspaceId}/attendance/policies/templates`);
  },

  getAttendancePolicyMetadata: async (workspaceId: string) => {
    return apiClient<AttendancePolicyMetadata>(`/workspaces/${workspaceId}/attendance/policies/metadata`);
  },

  getMyAttendancePolicyAllowances: async (workspaceId: string) => {
    return apiClient<MyAttendanceAllowancesResponse>(`/workspaces/${workspaceId}/attendance/policies/my-allowances`);
  },

  getTeamAttendancePolicyOverview: async (workspaceId: string) => {
    return apiClient<TeamPolicyOverviewResponse>(`/workspaces/${workspaceId}/attendance/policies/team-overview`);
  },

  createAttendancePolicy: async (
    workspaceId: string,
    payload: {
      code: string;
      name: string;
      description?: string;
      color?: string;
      isDefault?: boolean;
      templateKey?: string;
      rules?: Record<string, any>;
      changeReason?: string;
      effectiveFrom?: string;
      effectiveTo?: string;
      activateImmediately?: boolean;
    },
  ) => {
    return apiClient<AttendancePolicyItem>(`/workspaces/${workspaceId}/attendance/policies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createAttendancePolicyFromTemplate: async (
    workspaceId: string,
    payload: { templateKey: string; code?: string; name?: string; activateImmediately?: boolean },
  ) => {
    return apiClient<AttendancePolicyItem>(`/workspaces/${workspaceId}/attendance/policies/from-template`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  duplicateAttendancePolicy: async (workspaceId: string, policyId: string, payload?: { code?: string; name?: string }) => {
    return apiClient<AttendancePolicyItem>(`/workspaces/${workspaceId}/attendance/policies/${policyId}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  updateAttendancePolicyMeta: async (
    workspaceId: string,
    policyId: string,
    payload: { name?: string; description?: string; color?: string; isDefault?: boolean },
  ) => {
    return apiClient<AttendancePolicyItem>(`/workspaces/${workspaceId}/attendance/policies/${policyId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  archiveAttendancePolicy: async (workspaceId: string, policyId: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/policies/${policyId}/archive`, {
      method: 'POST',
    });
  },

  createAttendancePolicyVersion: async (
    workspaceId: string,
    policyId: string,
    payload: {
      rules: Record<string, any>;
      changeReason?: string;
      effectiveFrom?: string | null;
      effectiveTo?: string | null;
      scheduledFor?: string | null;
      activateImmediately?: boolean;
    },
  ) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/policies/${policyId}/versions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  activateAttendancePolicyVersion: async (
    workspaceId: string,
    policyId: string,
    versionId: string,
    payload?: { effectiveFrom?: string | null; effectiveTo?: string | null; scheduledFor?: string | null; changeReason?: string },
  ) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/policies/${policyId}/versions/${versionId}/activate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  createPolicyAssignment: async (
    workspaceId: string,
    policyId: string,
    payload: {
      scopeType: string;
      scopeTargetId?: string | null;
      scopeTargetLabel?: string | null;
      priority?: number;
      effectiveFrom?: string | null;
      effectiveTo?: string | null;
      isActive?: boolean;
      notes?: string;
    },
  ) => {
    return apiClient<AttendancePolicyAssignment>(`/workspaces/${workspaceId}/attendance/policies/${policyId}/assignments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deletePolicyAssignment: async (workspaceId: string, assignmentId: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/policies/assignments/${assignmentId}`, {
      method: 'DELETE',
    });
  },

  updateScopePriorityOrder: async (workspaceId: string, scopePriorityOrder: string[]) => {
    return apiClient<{ scopePriorityOrder: string[] }>(`/workspaces/${workspaceId}/attendance/policies/priority-order`, {
      method: 'PUT',
      body: JSON.stringify({ scopePriorityOrder }),
    });
  },

  listPolicyWaivers: async (workspaceId: string, employeeId?: string) => {
    const qs = employeeId ? `?employeeId=${encodeURIComponent(employeeId)}` : '';
    return apiClient<AttendancePolicyWaiver[]>(`/workspaces/${workspaceId}/attendance/policies/waivers${qs}`);
  },

  createPolicyWaiver: async (
    workspaceId: string,
    payload: {
      employeeId: string;
      policyId?: string | null;
      waiverType?: string;
      overrideRules: Record<string, any>;
      effectiveFrom: string;
      effectiveTo?: string | null;
      reason: string;
    },
  ) => {
    return apiClient<AttendancePolicyWaiver>(`/workspaces/${workspaceId}/attendance/policies/waivers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokePolicyWaiver: async (workspaceId: string, waiverId: string) => {
    return apiClient(`/workspaces/${workspaceId}/attendance/policies/waivers/${waiverId}/revoke`, {
      method: 'POST',
    });
  },

  inspectEffectivePolicy: async (workspaceId: string, employeeId: string, date?: string) => {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return apiClient<{ dateKey: string; employee: any; shift: any; effectivePolicy: any }>(
      `/workspaces/${workspaceId}/attendance/policies/effective/${employeeId}${qs}`,
    );
  },

  simulateAttendancePolicy: async (
    workspaceId: string,
    payload: Record<string, any>,
  ) => {
    return apiClient<AttendancePolicySimulationResult>(`/workspaces/${workspaceId}/attendance/policies/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  recalculateUnlockedRange: async (
    workspaceId: string,
    payload: { from: string; to: string; employeeIds?: string[]; applyCurrentPolicyVersion?: boolean; dryRun?: boolean },
  ) => {
    return apiClient<{
      dryRun: boolean;
      range: { from: string; to: string };
      totalRecordsInRange?: number;
      unlockedEligibleCount?: number;
      recalculatedCount?: number;
      lockedSkippedCount: number;
    }>(`/workspaces/${workspaceId}/attendance/policies/recalculate-unlocked`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

export interface AttendancePolicyVersion {
  id: string;
  policyId: string;
  version: number;
  status: string;
  rules: Record<string, any>;
  changeReason?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  scheduledFor?: string | null;
  activatedAt?: string | null;
  createdAt: string;
}

export interface AttendancePolicyAssignment {
  id: string;
  policyId: string;
  scopeType: string;
  scopeTargetId?: string | null;
  scopeTargetLabel?: string | null;
  priority: number;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  isActive: boolean;
  notes?: string | null;
  policy?: { id: string; name: string; code: string; status: string; color?: string };
}

export interface AttendancePolicyItem {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  description?: string | null;
  color: string;
  status: 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'ARCHIVED';
  isDefault: boolean;
  isSystemFallback: boolean;
  templateKey?: string | null;
  currentVersionId?: string | null;
  latestVersionNumber: number;
  activeEffectiveFrom?: string | null;
  activeEffectiveTo?: string | null;
  versions: AttendancePolicyVersion[];
  assignments: AttendancePolicyAssignment[];
  currentVersion?: AttendancePolicyVersion | null;
  activeAssignmentCount?: number;
  affectedEmployeeCount?: number;
  conflictCount?: number;
  conflicts?: PolicyConflictItem[];
}

export interface PolicyConflictItem {
  severity: 'ERROR' | 'WARNING';
  code: string;
  message: string;
  assignmentIds: string[];
  policyIds: string[];
  scopeType: string;
  scopeTargetId: string | null;
}

export interface AttendancePolicyListResponse {
  policies: AttendancePolicyItem[];
  conflicts: PolicyConflictItem[];
  totalActiveEmployees: number;
}

export interface AttendancePolicyTemplate {
  key: string;
  name: string;
  description: string;
  color: string;
  rules: Record<string, any>;
}

export interface AttendancePolicyMetadata {
  workspaceId: string;
  timezone: string;
  scopePriorityOrder: string[];
  scopeTypes: string[];
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  branches: Array<{ id: string; name: string; code?: string | null }>;
  designations: Array<{ id: string; name: string; code?: string | null }>;
  categories: Array<{ id: string; name: string; code?: string | null }>;
  locations: Array<{ id: string; name: string; defaultRadiusMeters?: number; geofenceEnabled?: boolean }>;
  employees: Array<{
    id: string;
    userId?: string | null;
    employeeCode: string;
    fullName: string;
    departmentId?: string | null;
    branchId?: string | null;
    teamId?: string | null;
    designation?: string | null;
    employmentType?: string | null;
    workMode?: string | null;
  }>;
  employmentTypes: string[];
  workModes: string[];
  platformPolicy: any;
  conflicts: PolicyConflictItem[];
  templates: AttendancePolicyTemplate[];
}

export interface AttendancePolicyWaiver {
  id: string;
  employeeId: string;
  policyId?: string | null;
  waiverType: string;
  overrideRules: Record<string, any>;
  effectiveFrom: string;
  effectiveTo?: string | null;
  reason: string;
  status: string;
  employee?: { id: string; fullName: string; employeeCode: string } | null;
}

export interface MyAttendanceAllowancesResponse {
  dateKey: string;
  employee: { id: string; fullName: string; employeeCode: string; workMode?: string | null } | null;
  shift: any;
  effectivePolicy: any;
  allowances: {
    lateCountThisMonth: number;
    allowedLateOccurrencesPerPeriod: number | null;
    remainingLateOccurrences: number | null;
    cumulativeLateMinutesThisMonth: number;
    monthlyLateMinuteAllowance: number | null;
    remainingLateMinutes: number | null;
    progressiveWarningLevel: string | null;
    regularizationUsedThisMonth: number;
    maxRegularizationRequestsPerMonth: number | null;
    remainingRegularizationsThisMonth: number | null;
    weeklyOvertimeMinutes: number;
    maxWeeklyOvertimeMinutes: number | null;
    monthlyOvertimeMinutes: number;
    maxMonthlyOvertimeMinutes: number | null;
    compOffDaysActive: number;
    nextCompOffExpiry: string | null;
    todayBreaksUsedCount: number;
    maxBreakCountPerDay: number | null;
    paidBreakMinutesAllowance: number;
  } | null;
}

export interface TeamPolicyOverviewResponse {
  employees: Array<{
    employee: { id: string; employeeCode: string; fullName: string; designation?: string | null; workMode?: string | null };
    appliedPolicy: { policyId: string | null; policyCode: string | null; policyName: string; policyVersion: number | null; scopeType: string };
    stats30d: { lateDays: number; openExceptions: number; policyFlags: number };
    activeWaivers: Array<{ id: string; waiverType: string; reason: string; effectiveTo?: string | null }>;
  }>;
  summary: { totalEmployees: number; openExceptions: number; activeWaivers: number };
}

export interface AttendancePolicySimulationResult {
  dateKey: string;
  employee: any;
  shift: any;
  baseline: { policy: any; outcome: any; verification: { ok: boolean; code?: string; message?: string; flags?: string[] } };
  simulated: { policy: any; outcome: any; verification: { ok: boolean; code?: string; message?: string; flags?: string[] } } | null;
  diff: {
    workMinutesDelta: number;
    lateMinutesDelta: number;
    overtimeMinutesDelta: number;
    payableUnitsDelta: number;
    statusChanged: boolean;
  } | null;
}
