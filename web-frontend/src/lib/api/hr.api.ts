import { apiClient, apiDownloadBlob } from './client';
import { getWebAttendanceDeviceHeaders } from '../attendance/deviceIdentity';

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
  riskLevel?: string | null;
  riskScore?: number | null;
  riskSignals?: string[];
  deviceId?: string | null;
  deviceTrustStatus?: string | null;
  networkStatus?: string | null;
  verificationResults?: Array<{
    method: string;
    status: string;
    reason?: string;
    evidenceRef?: string;
    verifiedAt?: string;
  }>;
  locationFlags?: string | null;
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
  branch?: { id: string; name: string } | null;
  location?: { id: string; name: string } | null;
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
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string;
  riskScore?: number | null;
  riskFlags?: string[];
  deviceTrustStatus?: string | null;
  networkStatus?: string | null;
  verificationSummary?: any;
  verificationReviewedById?: string | null;
  verificationReviewedAt?: string | null;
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

export interface AttendanceGovernanceFeatureItem {
  key: string;
  name: string;
  enabled: boolean;
  source: string;
  reason?: string | null;
}

export interface AttendanceGovernanceLimitItem {
  key: string;
  label: string;
  unit: string;
  used: number | null;
  limit: number | null;
  source: string;
  utilizationPct?: number | null;
}

export interface AttendanceGovernanceSummary {
  workspaceId: string;
  workspaceName?: string;
  available: boolean;
  readOnly: boolean;
  unavailableCode?: string | null;
  unavailableReason?: string | null;
  subscription?: {
    status: string;
    billingMode: string;
    access: string;
    planCode?: string | null;
    planName?: string | null;
    trialEndsAt?: string | null;
    currentPeriodEnd?: string | null;
    expiredAccessPolicy?: string;
    expiredReadOnlyPreserved?: boolean;
  };
  channels?: {
    webEnabled: boolean;
    mobileEnabled: boolean;
    allowedMethods: string[];
    workspaceDisallowedMethods?: string[];
    effectiveAllowedMethods: string[];
  };
  platformFloors?: {
    enabled: boolean;
    locationConsentRequired: boolean;
    enforceMockLocationBlock: boolean;
    minDeviceTrustMode: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
    requireSelfieChallenge: boolean;
    defaultOfflineMaxHours: number;
    maxOfflineBatchSize: number;
    maxLocationRetentionDays: number;
    maxSelfieRetentionDays: number;
    maxSelfieSizeKb: number;
    maxTrustedDevicesPerEmployee: number;
    maxPoliciesPerWorkspace: number;
    maxShiftsPerWorkspace: number;
    maxLocationsPerWorkspace: number;
    maxBulkOperationRecords: number;
    maxImportRows: number;
  };
  features?: AttendanceGovernanceFeatureItem[];
  limits?: AttendanceGovernanceLimitItem[];
  integrationHealth?: {
    hrms?: { enabled: boolean; activeEmployees: number; linkedEmployees: number; unlinkedEmployees: number };
    locationIntelligence?: { enabled: boolean; trackingEnabled: boolean; activeGeofences: number; consentedEmployees: number };
    approvals?: { enabled: boolean; pendingWorkforceRequests: number };
  };
}

export interface UnresolvedPunches {
  timezone: string;
  policy: 'BLOCK_SAME_DAY' | 'BLOCK_UNTIL_SUBMITTED' | 'BLOCK_UNTIL_RESOLVED';
  blocksCheckIn: boolean;
  items: Array<{
    recordId: string;
    dateKey: string;
    missing: 'CHECK_IN' | 'CHECK_OUT';
    checkInAt: string | null;
    checkOutAt: string | null;
    workMode: string | null;
    pendingRequestId: string | null;
    pendingRequestStatus: string | null;
    blocksCheckIn: boolean;
  }>;
}

type AttendanceGrantState = { allowed: boolean; scope: string };
/** What the signed-in person may do in each part of Attendance. Only for showing and hiding; the server checks again. */
export interface AttendanceCapabilities {
  personal: { allowed: boolean; canPunch: boolean };
  team: { allowed: boolean };
  department: { allowed: boolean };
  workspace: { allowed: boolean };
  reports: AttendanceGrantState;
  operations: AttendanceGrantState;
  fieldWorkforce: AttendanceGrantState;
  settings: AttendanceGrantState;
  approvals: AttendanceGrantState;
  export: AttendanceGrantState;
  evidenceView: AttendanceGrantState;
  evidenceManage: AttendanceGrantState;
  devices: AttendanceGrantState;
}

export interface AttendanceSettingsData {
  workspaceId: string;
  timezone: string;
  unresolvedPunchPolicy?: UnresolvedPunches['policy'];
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
  checkOutVerificationPolicy?: 'GPS_ONLY' | 'INHERIT' | 'CUSTOM';
  networkVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedNetworkCidrs?: string[];
  networkFailurePolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  deviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
  maxRegisteredDevicesPerEmployee?: number;
  requireApprovalForNewDevice?: boolean;
  deviceTrustExpiryDays?: number | null;
  geofenceBoundaryToleranceMeters?: number;
  selfieChallengeRequired?: boolean;
  selfieRequireLiveCapture?: boolean;
  selfieRetentionDays?: number | null;
  livenessMode?: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
  gpsMaxAgeSeconds?: number;
  mockLocationPolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  riskPolicy?: {
    lowMaxScore?: number;
    mediumMaxScore?: number;
    highMaxScore?: number;
    mediumAction?: string;
    highAction?: string;
    criticalAction?: string;
  };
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
    maxOfflineBatchSize?: number;
    locationConsentRequired: boolean;
    maxLocationRetentionDays: number;
    maxSelfieRetentionDays?: number;
    maxSelfieSizeKb?: number;
    maxTrustedDevicesPerEmployee?: number;
    enforceMockLocationBlock?: boolean;
    minDeviceTrustMode?: string;
    requireSelfieChallenge?: boolean;
    expiredAccess: string;
  } | null;
  platformLocks?: {
    locationConsentLocked?: boolean;
    mockLocationBlockLocked?: boolean;
    minDeviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
    selfieChallengeLocked?: boolean;
    maxOfflineMaxHours?: number;
    maxOfflineBatchSize?: number;
    maxLocationRetentionDays?: number;
    maxSelfieRetentionDays?: number;
    maxTrustedDevicesPerEmployee?: number;
    maxBulkOperationRecords?: number;
    maxImportRows?: number;
    maxPoliciesPerWorkspace?: number;
    maxShiftsPerWorkspace?: number;
    maxLocationsPerWorkspace?: number;
    workspaceDisallowedMethods?: string[];
  };
  governance?: AttendanceGovernanceSummary | null;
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
  unpurgedCoordinatesCount: number | null;
  canPurgeEvidence?: boolean;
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
    query?: { from?: string; to?: string; userId?: string; employeeId?: string; departmentId?: string; status?: string; discrepancyStatus?: string; limit?: number }
  ): Promise<AttendanceRecord[]> => {
    const params = new URLSearchParams();
    if (query?.from) params.set('from', query.from);
    if (query?.to) params.set('to', query.to);
    if (query?.userId) params.set('userId', query.userId);
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    if (query?.departmentId) params.set('departmentId', query.departmentId);
    if (query?.status) params.set('status', query.status);
    if (query?.discrepancyStatus) params.set('discrepancyStatus', query.discrepancyStatus);
    if (query?.limit != null) params.set('limit', String(query.limit));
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
          captureChallengeId?: string;
          accessibilityFallback?: boolean;
          accessibilityReason?: string;
          latitude?: number;
          longitude?: number;
          accuracyMeters?: number;
          isMocked?: boolean;
          clientRecordedAt?: string;
          deviceId?: string;
          platform?: string;
          idempotencyKey?: string;
        }
  ): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    const deviceHeaders = getWebAttendanceDeviceHeaders();
    const payload = {
      platform: 'WEB',
      deviceId: body.deviceId || deviceHeaders['X-Device-Id'],
      ...body,
    };
    const headers: Record<string, string> = { ...deviceHeaders };
    if (body.idempotencyKey) headers['Idempotency-Key'] = body.idempotencyKey;
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-in`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  checkOut: async (
    workspaceId: string,
    input?:
      | string
      | {
          notes?: string;
          method?: string;
          workMode?: string;
          qrToken?: string;
          selfieAssetId?: string;
          captureChallengeId?: string;
          accessibilityFallback?: boolean;
          accessibilityReason?: string;
          latitude?: number;
          longitude?: number;
          accuracyMeters?: number;
          isMocked?: boolean;
          clientRecordedAt?: string;
          deviceId?: string;
          platform?: string;
          idempotencyKey?: string;
        }
  ): Promise<AttendanceRecord> => {
    const body = typeof input === 'string' ? { notes: input } : (input || {});
    const deviceHeaders = getWebAttendanceDeviceHeaders();
    const payload = {
      platform: 'WEB',
      deviceId: body.deviceId || deviceHeaders['X-Device-Id'],
      ...body,
    };
    const headers: Record<string, string> = { ...deviceHeaders };
    if (body.idempotencyKey) headers['Idempotency-Key'] = body.idempotencyKey;
    return apiClient<AttendanceRecord>(`/workspaces/${workspaceId}/attendance/check-out`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  uploadSelfie: async (
    workspaceId: string,
    file: File | Blob,
    options?: {
      filename?: string;
      challengeId?: string;
      challengeNonce?: string;
      captureSource?: 'LIVE_CAMERA' | 'GALLERY' | 'ACCESSIBILITY_FALLBACK';
      accessibilityFallback?: boolean;
      accessibilityReason?: string;
    },
  ): Promise<{
    assetId: string;
    originalFileName: string;
    mimeType?: string;
    dimensions?: { width: number; height: number } | null;
    captureSource?: string;
    challengeId?: string | null;
    expiresAt?: string | null;
  }> => {
    const fd = new FormData();
    if (file instanceof File) {
      fd.append('file', file);
    } else {
      fd.append('file', file, options?.filename || 'selfie.jpg');
    }
    if (options?.challengeId) fd.append('challengeId', options.challengeId);
    if (options?.challengeNonce) fd.append('challengeNonce', options.challengeNonce);
    if (options?.captureSource) fd.append('captureSource', options.captureSource);
    if (options?.accessibilityFallback !== undefined) fd.append('accessibilityFallback', String(options.accessibilityFallback));
    if (options?.accessibilityReason) fd.append('accessibilityReason', options.accessibilityReason);
    return apiClient(`/workspaces/${workspaceId}/attendance/selfie`, {
      method: 'POST',
      headers: getWebAttendanceDeviceHeaders(),
      body: fd,
    });
  },

  fetchSelfieObjectUrl: async (workspaceId: string, assetId: string): Promise<string> => {
    const { blob } = await apiDownloadBlob(`/workspaces/${workspaceId}/attendance/selfie/${assetId}`);
    return URL.createObjectURL(blob);
  },

  issueCaptureChallenge: async (
    workspaceId: string,
    payload?: { purpose?: 'SELFIE' | 'LIVENESS'; accessibilityFallback?: boolean; accessibilityReason?: string },
  ): Promise<AttendanceCaptureChallengeItem> => {
    return apiClient<AttendanceCaptureChallengeItem>(`/workspaces/${workspaceId}/attendance/capture-challenges`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  listMyTrustedDevices: async (workspaceId: string): Promise<AttendanceTrustedDeviceItem[]> => {
    return apiClient<AttendanceTrustedDeviceItem[]>(`/workspaces/${workspaceId}/attendance/trusted-devices/me`);
  },

  registerMyTrustedDevice: async (
    workspaceId: string,
    payload: {
      installationId?: string;
      deviceLabel?: string;
      platform?: 'WEB' | 'IOS' | 'ANDROID' | 'API';
      osVersion?: string;
      appVersion?: string;
      replaceDeviceId?: string;
    },
  ): Promise<AttendanceTrustedDeviceItem> => {
    const deviceHeaders = getWebAttendanceDeviceHeaders();
    return apiClient<AttendanceTrustedDeviceItem>(`/workspaces/${workspaceId}/attendance/trusted-devices/me`, {
      method: 'POST',
      headers: deviceHeaders,
      body: JSON.stringify({
        platform: 'WEB',
        installationId: payload.installationId || deviceHeaders['X-Device-Id'],
        ...payload,
      }),
    });
  },

  revokeMyTrustedDevice: async (workspaceId: string, deviceRecordId: string, reason?: string) => {
    return apiClient<AttendanceTrustedDeviceItem>(
      `/workspaces/${workspaceId}/attendance/trusted-devices/me/${encodeURIComponent(deviceRecordId)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason || 'Lost or replaced device' }),
      },
    );
  },

  listWorkspaceTrustedDevices: async (
    workspaceId: string,
    query?: { employeeId?: string; status?: string },
  ): Promise<AttendanceTrustedDeviceItem[]> => {
    const params = new URLSearchParams();
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    if (query?.status) params.set('status', query.status);
    const qs = params.toString();
    return apiClient<AttendanceTrustedDeviceItem[]>(
      `/workspaces/${workspaceId}/attendance/trusted-devices${qs ? `?${qs}` : ''}`,
    );
  },

  decideTrustedDevice: async (
    workspaceId: string,
    deviceId: string,
    payload: { decision: 'APPROVE' | 'REVOKE' | 'BLOCK'; reason?: string },
  ) => {
    return apiClient<AttendanceTrustedDeviceItem>(
      `/workspaces/${workspaceId}/attendance/trusted-devices/${encodeURIComponent(deviceId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  listVerificationReviews: async (
    workspaceId: string,
    query?: { status?: string; queueCategory?: string; riskLevel?: string; employeeId?: string },
  ): Promise<AttendanceVerificationReviewItem[]> => {
    const params = new URLSearchParams();
    if (query?.status) params.set('status', query.status);
    if (query?.queueCategory) params.set('queueCategory', query.queueCategory);
    if (query?.riskLevel) params.set('riskLevel', query.riskLevel);
    if (query?.employeeId) params.set('employeeId', query.employeeId);
    const qs = params.toString();
    return apiClient<AttendanceVerificationReviewItem[]>(
      `/workspaces/${workspaceId}/attendance/verification-reviews${qs ? `?${qs}` : ''}`,
    );
  },

  decideVerificationReview: async (
    workspaceId: string,
    reviewId: string,
    payload: { decision: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE'; reason: string },
  ): Promise<AttendanceVerificationReviewItem> => {
    return apiClient<AttendanceVerificationReviewItem>(
      `/workspaces/${workspaceId}/attendance/verification-reviews/${encodeURIComponent(reviewId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  },

  appealVerificationReview: async (
    workspaceId: string,
    reviewId: string,
    reason: string,
  ): Promise<AttendanceVerificationReviewItem> => {
    return apiClient<AttendanceVerificationReviewItem>(
      `/workspaces/${workspaceId}/attendance/verification-reviews/${encodeURIComponent(reviewId)}/appeal`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      },
    );
  },

  getVerificationTimeline: async (workspaceId: string, recordId: string): Promise<AttendanceVerificationTimeline> => {
    return apiClient<AttendanceVerificationTimeline>(
      `/workspaces/${workspaceId}/attendance/${encodeURIComponent(recordId)}/verification-timeline`,
    );
  },

  purgeExpiredSelfies: async (workspaceId: string): Promise<{ purgedCount: number; preservedHoldCount: number }> => {
    return apiClient<{ purgedCount: number; preservedHoldCount: number }>(
      `/workspaces/${workspaceId}/attendance/purge-expired-selfies`,
      { method: 'POST' },
    );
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
  ): Promise<{ processed: number; status?: string; results: Array<{ employeeId: string; date: string; status: string; lockedByPayroll: boolean }> }> => {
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
    payload: { name: string; code?: string; rotationSeconds?: number; branchId?: string; locationId?: string }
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
  ): Promise<{
    terminalId: string;
    terminalName: string;
    terminalCode: string;
    branchId?: string | null;
    locationId?: string | null;
    token: string;
    expiresAt: string;
    expiresInSeconds?: number;
    rotationSeconds: number;
  }> => {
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

  getQrVerificationHistory: async (
    workspaceId: string,
    query?: { terminalId?: string; limit?: number },
  ): Promise<AttendanceQrVerificationHistoryItem[]> => {
    const params = new URLSearchParams();
    if (query?.terminalId) params.set('terminalId', query.terminalId);
    if (query?.limit != null) params.set('limit', String(query.limit));
    const qs = params.toString();
    return apiClient<AttendanceQrVerificationHistoryItem[]>(
      `/workspaces/${workspaceId}/attendance/qr-terminals/history${qs ? `?${qs}` : ''}`,
    );
  },

  getTrustedDeviceActivity: async (
    workspaceId: string,
    deviceId: string,
    limit = 50,
  ): Promise<AttendanceDeviceActivityResponse> => {
    return apiClient<AttendanceDeviceActivityResponse>(
      `/workspaces/${workspaceId}/attendance/trusted-devices/${encodeURIComponent(deviceId)}/activity?limit=${limit}`,
    );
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

  getUnresolvedPunches: async (workspaceId: string): Promise<UnresolvedPunches> => {
    return apiClient<UnresolvedPunches>(`/workspaces/${workspaceId}/attendance/my/unresolved-punches`);
  },

  getAttendanceCapabilities: async (workspaceId: string): Promise<AttendanceCapabilities> => {
    return apiClient<AttendanceCapabilities>(`/workspaces/${workspaceId}/attendance/capabilities`);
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
      correctionCategory?: string;
    }
  ): Promise<AttendanceCorrectionItem> => {
    return apiClient<AttendanceCorrectionItem>(`/workspaces/${workspaceId}/attendance/corrections`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadCorrectionProof: async (
    workspaceId: string,
    file: File,
  ): Promise<{ id: string; originalFileName?: string }> => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('entityType', 'ATTENDANCE_CORRECTION_PROOF');
    return apiClient<{ id: string; originalFileName?: string }>(`/workspaces/${workspaceId}/files/upload`, {
      method: 'POST',
      body: fd,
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
    return apiClient<{ recentEvents: any[] }>(`/workspaces/${workspaceId}/attendance/automation/overview`);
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

  // --- Attendance 3.0 Part 05: Attendance Command Center API ---

  getAttendanceCommandCenterOverview: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceCommandCenterOverviewResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceCommandCenterOverviewResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/overview${qs}`,
    );
  },

  getAttendanceCommandCenterLiveBoard: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceLiveWorkforceBoardResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceLiveWorkforceBoardResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/live-board${qs}`,
    );
  },

  getAttendanceCommandCenterActivityFeed: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceActivityFeedResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceActivityFeedResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/activity-feed${qs}`,
    );
  },

  getAttendanceCommandCenterOrgBreakdown: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceOrgBreakdownResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceOrgBreakdownResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/org-breakdown${qs}`,
    );
  },

  getAttendanceCommandCenterAnalytics: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceAnalyticsResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceAnalyticsResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/analytics${qs}`,
    );
  },

  getAttendanceCommandCenterExceptions: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceExceptionInboxResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceExceptionInboxResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/exceptions${qs}`,
    );
  },

  getAttendanceCommandCenterRecords: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendancePaginatedRecordsResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendancePaginatedRecordsResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/records${qs}`,
    );
  },

  exportAttendanceCommandCenterCsv: async (
    workspaceId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<{ blob: Blob; contentType: string }> => {
    const params = new URLSearchParams(buildCommandCenterQueryString(query).replace(/^\?/, ''));
    params.set('format', 'csv');
    return apiDownloadBlob(`/workspaces/${workspaceId}/attendance/command-center/export?${params.toString()}`);
  },

  getAttendanceCommandCenterFilterOptions: async (
    workspaceId: string,
  ): Promise<AttendanceCommandCenterFilterOptionsResponse> => {
    return apiClient<AttendanceCommandCenterFilterOptionsResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/filters`,
    );
  },

  getAttendanceCommandCenterEmployeeDetail: async (
    workspaceId: string,
    employeeId: string,
    query?: AttendanceCommandCenterQuery,
  ): Promise<AttendanceEmployeeDetailResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceEmployeeDetailResponse>(
      `/workspaces/${workspaceId}/attendance/command-center/employees/${encodeURIComponent(employeeId)}${qs}`,
    );
  },

  // --- Attendance 3.0 Part 06: Attendance Calendar, Timeline & Matrix API ---

  getAttendanceCalendarEmployee: async (
    workspaceId: string,
    query?: AttendanceCalendarQuery,
  ): Promise<AttendanceCalendarEmployeeResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceCalendarEmployeeResponse>(
      `/workspaces/${workspaceId}/attendance/calendar/employee${qs}`,
    );
  },

  getAttendanceCalendarHeatmap: async (
    workspaceId: string,
    query?: AttendanceCalendarQuery,
  ): Promise<AttendanceCalendarHeatmapResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceCalendarHeatmapResponse>(
      `/workspaces/${workspaceId}/attendance/calendar/heatmap${qs}`,
    );
  },

  getAttendanceCalendarMatrix: async (
    workspaceId: string,
    query?: AttendanceCalendarQuery,
  ): Promise<AttendanceCalendarMatrixResponse> => {
    const qs = buildCommandCenterQueryString(query);
    return apiClient<AttendanceCalendarMatrixResponse>(
      `/workspaces/${workspaceId}/attendance/calendar/matrix${qs}`,
    );
  },

  getAttendanceCalendarDayDetail: async (
    workspaceId: string,
    query?: { employeeId?: string; date?: string },
  ): Promise<AttendanceCalendarDayDetailResponse> => {
    const qs = buildCommandCenterQueryString(query as AttendanceCalendarQuery);
    return apiClient<AttendanceCalendarDayDetailResponse>(
      `/workspaces/${workspaceId}/attendance/calendar/day-detail${qs}`,
    );
  },

  exportAttendanceCalendarCsv: async (
    workspaceId: string,
    query?: AttendanceCalendarQuery,
  ): Promise<{ blob: Blob; contentType: string }> => {
    const params = new URLSearchParams(buildCommandCenterQueryString(query).replace(/^\?/, ''));
    params.set('format', 'csv');
    return apiDownloadBlob(`/workspaces/${workspaceId}/attendance/calendar/export?${params.toString()}`);
  },

  listAttendanceCalendarViews: async (
    workspaceId: string,
  ): Promise<AttendanceCalendarSavedView[]> => {
    return apiClient<AttendanceCalendarSavedView[]>(`/workspaces/${workspaceId}/attendance/calendar/views`);
  },

  createAttendanceCalendarView: async (
    workspaceId: string,
    payload: {
      name: string;
      filters?: Record<string, any>;
      grouping?: Record<string, any>;
      visibleColumns?: string[];
      configuration?: Record<string, any>;
      shareScope?: 'PERSONAL' | 'WORKSPACE' | 'SPECIFIC';
      isDefault?: boolean;
      isPinned?: boolean;
    },
  ): Promise<AttendanceCalendarSavedView> => {
    return apiClient<AttendanceCalendarSavedView>(`/workspaces/${workspaceId}/attendance/calendar/views`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteAttendanceCalendarView: async (workspaceId: string, viewId: string): Promise<{ deleted: boolean; id: string }> => {
    return apiClient<{ deleted: boolean; id: string }>(
      `/workspaces/${workspaceId}/attendance/calendar/views/${encodeURIComponent(viewId)}`,
      { method: 'DELETE' },
    );
  },

  getAttendanceCalendarPreferences: async (workspaceId: string): Promise<AttendanceCalendarPreferences> => {
    return apiClient<AttendanceCalendarPreferences>(`/workspaces/${workspaceId}/attendance/calendar/preferences`);
  },

  updateAttendanceCalendarPreferences: async (
    workspaceId: string,
    payload: Partial<AttendanceCalendarPreferences>,
  ): Promise<AttendanceCalendarPreferences> => {
    return apiClient<AttendanceCalendarPreferences>(`/workspaces/${workspaceId}/attendance/calendar/preferences`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  // ======================== PART 07: WORKFORCE OPERATIONS & APPROVAL CENTER ========================

  getOperationsOverview: async (
    workspaceId: string,
    query?: { from?: string; to?: string },
  ): Promise<AttendanceOperationsOverview> => {
    const qs = new URLSearchParams();
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<AttendanceOperationsOverview>(`/workspaces/${workspaceId}/attendance/operations/overview${suffix}`);
  },

  previewManualAttendanceV3: async (
    workspaceId: string,
    payload: Record<string, any>,
  ): Promise<ManualAttendancePreviewResponse> => {
    return apiClient<ManualAttendancePreviewResponse>(`/workspaces/${workspaceId}/attendance/manual/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitManualAttendanceV3: async (
    workspaceId: string,
    payload: Record<string, any>,
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/manual/v3`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  previewBulkOperations: async (
    workspaceId: string,
    payload: Record<string, any>,
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/bulk/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  executeBulkOperations: async (
    workspaceId: string,
    payload: Record<string, any>,
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/bulk/execute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listBulkOperationJobs: async (workspaceId: string): Promise<any[]> => {
    return apiClient<any[]>(`/workspaces/${workspaceId}/attendance/bulk/jobs`);
  },

  getImportTemplateUrl: (workspaceId: string, format: 'csv' | 'xlsx' = 'xlsx'): string => {
    const base = typeof window !== 'undefined' ? (process.env.NEXT_PUBLIC_API_URL || '/api/v1') : '/api/v1';
    return `${base}/workspaces/${workspaceId}/attendance/import/template?format=${format}`;
  },

  downloadAttendanceImportTemplate: async (
    workspaceId: string,
    format: 'csv' | 'xlsx' = 'xlsx',
    options?: { signal?: AbortSignal },
  ) => {
    return apiDownloadBlob(`/workspaces/${workspaceId}/attendance/import/template?format=${format}`, options);
  },

  downloadImportBatchErrors: async (
    workspaceId: string,
    batchId: string,
    format: 'csv' | 'xlsx' = 'csv',
    options?: { signal?: AbortSignal },
  ) => {
    return apiDownloadBlob(
      `/workspaces/${workspaceId}/attendance/import/batches/${encodeURIComponent(batchId)}/errors?format=${format}`,
      options,
    );
  },

  listImportTemplates: async (workspaceId: string): Promise<any[]> => {
    return apiClient<any[]>(`/workspaces/${workspaceId}/attendance/import/templates`);
  },

  upsertImportTemplate: async (workspaceId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/import/templates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteImportTemplate: async (workspaceId: string, templateId: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/import/templates/${encodeURIComponent(templateId)}`, {
      method: 'DELETE',
    });
  },

  previewAttendanceImport: async (workspaceId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/import/preview`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  executeAttendanceImport: async (workspaceId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/import/execute`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listImportBatches: async (workspaceId: string): Promise<any[]> => {
    return apiClient<any[]>(`/workspaces/${workspaceId}/attendance/import/batches`);
  },

  getImportBatch: async (workspaceId: string, batchId: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/import/batches/${encodeURIComponent(batchId)}`);
  },

  getMissingPunchQueue: async (
    workspaceId: string,
    query?: { from?: string; to?: string; category?: string; departmentId?: string },
  ): Promise<MissingPunchQueueResponse> => {
    const qs = new URLSearchParams();
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.category) qs.set('category', query.category);
    if (query?.departmentId) qs.set('departmentId', query.departmentId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<MissingPunchQueueResponse>(`/workspaces/${workspaceId}/attendance/missing-punches/queue${suffix}`);
  },

  resolveMissingPunch: async (
    workspaceId: string,
    recordId: string,
    payload: Record<string, any>,
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/missing-punches/${encodeURIComponent(recordId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitAttendanceDispute: async (workspaceId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/disputes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listUnifiedApprovals: async (
    workspaceId: string,
    query?: {
      tab?: string;
      requestType?: string;
      status?: string;
      employeeId?: string;
      departmentId?: string;
      from?: string;
      to?: string;
      search?: string;
    },
  ): Promise<UnifiedApprovalsResponse> => {
    const qs = new URLSearchParams();
    if (query?.tab) qs.set('tab', query.tab);
    if (query?.requestType) qs.set('requestType', query.requestType);
    if (query?.status) qs.set('status', query.status);
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    if (query?.departmentId) qs.set('departmentId', query.departmentId);
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.search) qs.set('search', query.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<UnifiedApprovalsResponse>(`/workspaces/${workspaceId}/attendance/approvals/unified${suffix}`);
  },

  getUnifiedApprovalDetail: async (workspaceId: string, requestId: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}`);
  },

  decideUnifiedApproval: async (
    workspaceId: string,
    requestId: string,
    payload: { decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF'; comment?: string; entityKind?: string; idempotencyKey?: string },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  resubmitUnifiedApproval: async (workspaceId: string, requestId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  withdrawUnifiedApproval: async (workspaceId: string, requestId: string, reason?: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/withdraw`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  delegateUnifiedApproval: async (
    workspaceId: string,
    requestId: string,
    payload: { toUserId: string; mode: 'DELEGATE' | 'REASSIGN'; reason?: string },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/delegate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  escalateUnifiedApproval: async (workspaceId: string, requestId: string, reason?: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/escalate`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  addUnifiedApprovalComment: async (
    workspaceId: string,
    requestId: string,
    payload: { comment: string; evidenceUrls?: string[]; attachmentAssetId?: string },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/unified/${encodeURIComponent(requestId)}/comments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runApprovalSlaSweep: async (workspaceId: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/approvals/sla-sweep`, {
      method: 'POST',
    });
  },

  getSupervisorRoster: async (
    workspaceId: string,
    query?: { date?: string; branchId?: string; departmentId?: string; teamId?: string },
  ): Promise<{ dateKey: string; crew: SupervisorCrewMember[] }> => {
    const qs = new URLSearchParams();
    if (query?.date) qs.set('date', query.date);
    if (query?.branchId) qs.set('branchId', query.branchId);
    if (query?.departmentId) qs.set('departmentId', query.departmentId);
    if (query?.teamId) qs.set('teamId', query.teamId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<{ dateKey: string; crew: SupervisorCrewMember[] }>(
      `/workspaces/${workspaceId}/attendance/supervisor/roster${suffix}`,
    );
  },

  markSupervisorCrew: async (workspaceId: string, payload: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/supervisor/mark`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listAdjustmentLedger: async (
    workspaceId: string,
    query?: { employeeId?: string; source?: string; from?: string; to?: string; limit?: string },
  ): Promise<AttendanceAdjustmentLedgerEntry[]> => {
    const qs = new URLSearchParams();
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    if (query?.source) qs.set('source', query.source);
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.limit) qs.set('limit', query.limit);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<AttendanceAdjustmentLedgerEntry[]>(`/workspaces/${workspaceId}/attendance/adjustments${suffix}`);
  },

  exportAdjustmentLedgerCsv: async (
    workspaceId: string,
    query?: { employeeId?: string; source?: string; from?: string; to?: string },
    options?: { signal?: AbortSignal },
  ) => {
    const qs = new URLSearchParams();
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    if (query?.source) qs.set('source', query.source);
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiDownloadBlob(`/workspaces/${workspaceId}/attendance/adjustments/export${suffix}`, options);
  },

  reverseAdjustmentEntry: async (workspaceId: string, entryId: string, reason: string, submitForApproval = false): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/adjustments/${encodeURIComponent(entryId)}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason, submitForApproval }),
    });
  },

  // Attendance 3.0 Part 09: Field Workforce & Location Attendance
  getFieldOverview: async (
    workspaceId: string,
    query?: { date?: string; from?: string; to?: string; departmentId?: string; branchId?: string; projectId?: string; clientId?: string },
  ): Promise<FieldOverviewResponse> => {
    const qs = new URLSearchParams();
    if (query?.date) qs.set('date', query.date);
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.departmentId) qs.set('departmentId', query.departmentId);
    if (query?.branchId) qs.set('branchId', query.branchId);
    if (query?.projectId) qs.set('projectId', query.projectId);
    if (query?.clientId) qs.set('clientId', query.clientId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldOverviewResponse>(`/workspaces/${workspaceId}/attendance/field/overview${suffix}`);
  },

  getFieldBoard: async (
    workspaceId: string,
    query?: { date?: string; departmentId?: string; branchId?: string; workMode?: string; availabilityState?: string; search?: string },
  ): Promise<FieldAvailabilityBoardResponse> => {
    const qs = new URLSearchParams();
    if (query?.date) qs.set('date', query.date);
    if (query?.departmentId) qs.set('departmentId', query.departmentId);
    if (query?.branchId) qs.set('branchId', query.branchId);
    if (query?.workMode) qs.set('workMode', query.workMode);
    if (query?.availabilityState) qs.set('availabilityState', query.availabilityState);
    if (query?.search) qs.set('search', query.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldAvailabilityBoardResponse>(`/workspaces/${workspaceId}/attendance/field/board${suffix}`);
  },

  listFieldLocations: async (
    workspaceId: string,
    query?: { status?: string; search?: string },
  ): Promise<FieldWorkLocationItem[]> => {
    const qs = new URLSearchParams();
    if (query?.status) qs.set('status', query.status);
    if (query?.search) qs.set('search', query.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldWorkLocationItem[]>(`/workspaces/${workspaceId}/attendance/field/locations${suffix}`);
  },

  createFieldLocation: async (workspaceId: string, payload: Record<string, any>): Promise<FieldWorkLocationItem> => {
    return apiClient<FieldWorkLocationItem>(`/workspaces/${workspaceId}/attendance/field/locations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateFieldLocation: async (workspaceId: string, locationId: string, payload: Record<string, any>): Promise<FieldWorkLocationItem> => {
    return apiClient<FieldWorkLocationItem>(`/workspaces/${workspaceId}/attendance/field/locations/${encodeURIComponent(locationId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listFieldAuthorizations: async (
    workspaceId: string,
    query?: { status?: string; employeeId?: string; projectId?: string; taskId?: string },
  ): Promise<FieldLocationAuthorizationItem[]> => {
    const qs = new URLSearchParams();
    if (query?.status) qs.set('status', query.status);
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    if (query?.projectId) qs.set('projectId', query.projectId);
    if (query?.taskId) qs.set('taskId', query.taskId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldLocationAuthorizationItem[]>(`/workspaces/${workspaceId}/attendance/field/authorizations${suffix}`);
  },

  createFieldAuthorization: async (workspaceId: string, payload: Record<string, any>): Promise<FieldLocationAuthorizationItem> => {
    return apiClient<FieldLocationAuthorizationItem>(`/workspaces/${workspaceId}/attendance/field/authorizations`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  decideFieldAuthorization: async (
    workspaceId: string,
    authorizationId: string,
    decision: 'APPROVE' | 'REJECT',
    comment?: string,
  ): Promise<FieldLocationAuthorizationItem> => {
    return apiClient<FieldLocationAuthorizationItem>(
      `/workspaces/${workspaceId}/attendance/field/authorizations/${encodeURIComponent(authorizationId)}/decide`,
      { method: 'POST', body: JSON.stringify({ decision, comment }) },
    );
  },

  revokeFieldAuthorization: async (
    workspaceId: string,
    authorizationId: string,
    reason?: string,
  ): Promise<FieldLocationAuthorizationItem> => {
    return apiClient<FieldLocationAuthorizationItem>(
      `/workspaces/${workspaceId}/attendance/field/authorizations/${encodeURIComponent(authorizationId)}/revoke`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    );
  },

  listFieldVisits: async (
    workspaceId: string,
    query?: { from?: string; to?: string; date?: string; status?: string; employeeId?: string; projectId?: string; clientId?: string; taskId?: string },
  ): Promise<FieldClientVisitItem[]> => {
    const qs = new URLSearchParams();
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.date) qs.set('date', query.date);
    if (query?.status) qs.set('status', query.status);
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    if (query?.projectId) qs.set('projectId', query.projectId);
    if (query?.clientId) qs.set('clientId', query.clientId);
    if (query?.taskId) qs.set('taskId', query.taskId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldClientVisitItem[]>(`/workspaces/${workspaceId}/attendance/field/visits${suffix}`);
  },

  createFieldVisit: async (workspaceId: string, payload: Record<string, any>): Promise<FieldClientVisitItem> => {
    return apiClient<FieldClientVisitItem>(`/workspaces/${workspaceId}/attendance/field/visits`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateFieldVisit: async (workspaceId: string, visitId: string, payload: Record<string, any>): Promise<FieldClientVisitItem> => {
    return apiClient<FieldClientVisitItem>(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  startFieldVisitTravel: async (workspaceId: string, visitId: string, payload?: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}/start-travel`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  checkInFieldVisit: async (workspaceId: string, visitId: string, payload?: Record<string, any>): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}/check-in`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  completeFieldVisit: async (workspaceId: string, visitId: string, payload?: Record<string, any>): Promise<FieldClientVisitItem> => {
    return apiClient<FieldClientVisitItem>(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  linkFieldPlaceVisit: async (workspaceId: string, visitId: string, placeVisitId: string): Promise<FieldClientVisitItem> => {
    return apiClient<FieldClientVisitItem>(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}/link-place-visit`, {
      method: 'POST',
      body: JSON.stringify({ placeVisitId }),
    });
  },

  supervisorVerifyFieldVisit: async (workspaceId: string, visitId: string): Promise<FieldClientVisitItem> => {
    return apiClient<FieldClientVisitItem>(`/workspaces/${workspaceId}/attendance/field/visits/${encodeURIComponent(visitId)}/supervisor-verify`, {
      method: 'POST',
    });
  },

  getEmployeeFieldTimeline: async (
    workspaceId: string,
    employeeId: string,
    query?: { from?: string; to?: string; date?: string },
  ): Promise<FieldTimelineResponse> => {
    const qs = new URLSearchParams();
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.date) qs.set('date', query.date);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldTimelineResponse>(
      `/workspaces/${workspaceId}/attendance/field/timeline/${encodeURIComponent(employeeId)}${suffix}`,
    );
  },

  getFieldExceptions: async (
    workspaceId: string,
    query?: { from?: string; to?: string; date?: string; employeeId?: string },
  ): Promise<FieldExceptionsResponse> => {
    const qs = new URLSearchParams();
    if (query?.from) qs.set('from', query.from);
    if (query?.to) qs.set('to', query.to);
    if (query?.date) qs.set('date', query.date);
    if (query?.employeeId) qs.set('employeeId', query.employeeId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiClient<FieldExceptionsResponse>(`/workspaces/${workspaceId}/attendance/field/exceptions${suffix}`);
  },

  switchWorkMode: async (
    workspaceId: string,
    payload: {
      targetMode: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE';
      locationId?: string;
      fieldVisitId?: string;
      isPayableTravel?: boolean;
      notes?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      idempotencyKey?: string;
    },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/field/work-mode/switch`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  submitWorkModeRequest: async (
    workspaceId: string,
    payload: { date: string; requestedWorkMode: 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD'; reason: string; employeeId?: string },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/attendance/field/work-mode/requests`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};

function buildCommandCenterQueryString(query?: AttendanceCommandCenterQuery): string {
  if (!query) return '';
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, val]) => {
    if (val === undefined || val === null || val === '' || val === 'ALL') return;
    if (typeof val === 'boolean') {
      if (val) params.set(key, 'true');
      return;
    }
    params.set(key, String(val));
  });
  const s = params.toString();
  return s ? `?${s}` : '';
}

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

export interface AttendanceCaptureChallengeItem {
  challengeId: string;
  nonce: string;
  purpose: string;
  livenessMode: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER' | string;
  livenessPrompt?: string | null;
  accessibilityFallback: boolean;
  expiresAt: string;
  ttlSeconds: number;
}

export interface AttendanceTrustedDeviceItem {
  id: string;
  workspaceId?: string;
  employeeId?: string;
  deviceLabel?: string | null;
  label?: string | null;
  platform: 'WEB' | 'IOS' | 'ANDROID' | 'API' | string;
  osVersion?: string | null;
  appVersion?: string | null;
  status: 'PENDING' | 'PENDING_APPROVAL' | 'TRUSTED' | 'REVOKED' | 'BLOCKED' | 'EXPIRED' | string;
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  trustedAt?: string | null;
  trustExpiresAt?: string | null;
  approvedAt?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
  employee?: {
    id: string;
    employeeCode?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    fullName?: string | null;
  } | null;
}

export interface AttendanceQrVerificationHistoryItem {
  id: string;
  terminalId: string;
  action: string;
  noncePrefix: string;
  consumedAt: string;
  expiresAt: string;
  terminal?: { id: string; name: string; code: string; branchId?: string | null; locationId?: string | null } | null;
  employee?: { id: string; employeeCode?: string | null; firstName?: string | null; lastName?: string | null; fullName?: string | null } | null;
}

export interface AttendanceDeviceActivityResponse {
  device: AttendanceTrustedDeviceItem | null;
  events: Array<{
    id: string;
    attendanceRecordId?: string | null;
    eventType: string;
    method: string;
    workMode: string;
    occurredAt: string;
    dateKey: string;
    isOffline: boolean;
    conflictStatus?: string | null;
    geofenceStatus?: string | null;
    distanceMeters?: number | null;
    networkStatus?: string | null;
    deviceTrustStatus?: string | null;
    riskLevel?: string | null;
    riskScore?: number | null;
    location?: { placeId?: string | null; placeName?: string | null; coordinatesRedacted?: boolean } | null;
  }>;
}

export interface AttendanceVerificationReviewItem {
  id: string;
  workspaceId: string;
  attendanceRecordId: string;
  punchEventId?: string | null;
  employeeId: string;
  queueCategory:
    | 'FAILED_VERIFICATION'
    | 'SUSPICIOUS'
    | 'PENDING_OFFLINE'
    | 'DEVICE_TRUST'
    | 'LOCATION_DISCREPANCY'
    | 'SELFIE_FALLBACK'
    | string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'MORE_EVIDENCE_REQUESTED' | 'APPEALED' | string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string;
  riskScore: number;
  riskSignals?: string[];
  reasonCodes?: string[];
  verificationSummary?: Array<{ method: string; status: string; reason?: string; evidenceRef?: string }> | any;
  decisionReason?: string | null;
  appealReason?: string | null;
  appealedAt?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  employee?: {
    id: string;
    employeeCode?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    fullName?: string | null;
  } | null;
  attendanceRecord?: { id: string; date: string; status: string; workMode?: string | null; verificationStatus?: string } | null;
}

export interface AttendanceVerificationTimeline {
  attendanceRecordId: string;
  date: string;
  verificationStatus?: string | null;
  riskLevel?: string | null;
  riskScore?: number | null;
  riskFlags?: string[];
  deviceTrustStatus?: string | null;
  networkStatus?: string | null;
  payrollLockedAt?: string | null;
  employee?: {
    id: string;
    userId?: string | null;
    employeeCode?: string | null;
    firstName?: string | null;
    lastName?: string | null;
  } | null;
  timeline: Array<AttendancePunchEventItem & { hasSelfie?: boolean; location?: any }>;
  locationStamps: Array<
    LocationStampSummary & {
      coordinatesRedacted?: boolean;
      latitude?: number | null;
      longitude?: number | null;
    }
  >;
  reviews: AttendanceVerificationReviewItem[];
}

export type AttendanceExperienceMode =
  | 'EXECUTIVE'
  | 'HR_ADMIN'
  | 'DEPARTMENT_MANAGER'
  | 'REPORTING_MANAGER'
  | 'EMPLOYEE';

export interface AttendanceCommandCapabilities {
  experienceMode: AttendanceExperienceMode;
  canViewTeamOrOrgMetrics: boolean;
  canViewLiveBoard: boolean;
  canViewActivityFeed: boolean;
  canViewExceptionInbox: boolean;
  canViewOrgBreakdown: boolean;
  canViewAnalyticsCharts: boolean;
  canViewRecordsTable: boolean;
  canApproveAttendance: boolean;
  canResolveDiscrepancy: boolean;
  canDecideVerification: boolean;
  canDecideCorrection: boolean;
  canManualEntry: boolean;
  canBulkCorrect: boolean;
  canExportAttendance: boolean;
  canManageSettings: boolean;
  canManageDevices: boolean;
  canManagePolicies: boolean;
  canManageShifts: boolean;
  canViewPayrollReadiness: boolean;
  canCustomizeDashboard: boolean;
  isSelfServiceOnly: boolean;
}

export interface AttendanceCommandCenterQuery {
  period?: string;
  startDate?: string;
  endDate?: string;
  date?: string;
  branchId?: string;
  locationId?: string;
  departmentId?: string;
  teamId?: string;
  employeeId?: string;
  managerId?: string;
  employmentType?: string;
  shiftId?: string;
  policyId?: string;
  workMode?: string;
  status?: string;
  liveStatus?: string;
  verificationMethod?: string;
  verificationStatus?: string;
  captureSource?: string;
  search?: string;
  groupBy?: 'DEPARTMENT' | 'BRANCH' | 'TEAM';
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  limit?: number;
  cursor?: string;
  category?: string;
  severity?: string;
  fresh?: boolean;
}

export interface AttendanceCommandCenterMetricsSummary {
  totalActiveEmployees: number;
  scheduledWorkforce: number;
  presentEmployees: number;
  presentOnTime: number;
  currentlyWorking: number;
  employeesOnBreak: number;
  checkedOutEmployees: number;
  notYetCheckedIn: number;
  awaitingShiftStart: number;
  notScheduled: number;
  lateArrivals: number;
  earlyDepartures: number;
  absentEmployees: number;
  halfDayAttendance: number;
  approvedLeave: number;
  remoteAndWfhEmployees: number;
  fieldEmployees: number;
  onDutyEmployees: number;
  missingPunches: number;
  pendingOfflineSync: number;
  pendingVerification: number;
  attendanceExceptions: number;
  pendingCorrectionsAndApprovals: number;
  totalExpectedWorkingMinutes: number;
  totalExpectedWorkingHours: number;
  totalActualWorkingMinutes: number;
  totalActualWorkingHours: number;
  approvedOvertimeMinutes: number;
  approvedOvertimeHours: number;
  rawOvertimeMinutes: number;
  rawOvertimeHours: number;
  undertimeMinutes: number;
  undertimeHours: number;
  attendanceRate: number | null;
  attendanceRateDenominator: number;
  scheduleAdherence: number | null;
  scheduleAdherenceDenominator: number;
  dateKey: string;
  timezone: string;
  serverTimestamp: string;
  metricSemantics: Record<string, { label: string; category: string; definition: string }>;
}

export interface AttendanceCommandCenterOverviewResponse {
  capabilities: AttendanceCommandCapabilities;
  appliedFilters: Record<string, any>;
  summary: AttendanceCommandCenterMetricsSummary;
  liveBoardSummary: Record<string, number>;
  selfService: {
    hasEmployeeProfile: boolean;
    employee: any | null;
    liveState: string;
    todayRecord: any | null;
    activeSession: any | null;
    activeBreakSession: any | null;
    schedule: any | null;
    effectivePolicy: any | null;
    weekSummary: {
      presentDays: number;
      workMinutes: number;
      workHours: number;
      approvedOvertimeMinutes: number;
      lateDays: number;
    } | null;
    upcomingHolidays: Array<{ id: string; name: string; dateKey: string; isOptional: boolean }>;
    pendingMyRequestsCount: number;
    trustedDevicesCount: number;
    serverTimestamp: string;
    timezone: string;
  };
  deviceAndPayrollHealth: {
    devices: {
      activeQrTerminalsCount: number;
      activeAdaptersCount: number;
      failedAdaptersCount: number;
      failedSyncLogs24h: number;
      offlineConflictsCount: number;
      status: 'HEALTHY' | 'ATTENTION_REQUIRED' | 'INTEGRATION_NOT_CONFIGURED';
      adapters: any[];
      qrTerminals: any[];
    };
    payrollReadiness: {
      currentPeriod: any | null;
      openDiscrepanciesCount: number;
      pendingVerificationsCount: number;
      isReadyToLock: boolean;
    } | null;
  } | null;
  governance?: AttendanceGovernanceSummary | null;
  serverTimestamp: string;
}

export interface AttendanceLiveWorkforceRow {
  employeeId: string;
  userId: string | null;
  employeeCode: string | null;
  fullName: string;
  avatarUrl: string | null;
  designation: string | null;
  employmentType: string;
  departmentId: string | null;
  departmentName: string | null;
  branchId: string | null;
  branchName: string | null;
  teamId: string | null;
  teamName: string | null;
  managerName: string | null;
  assignedShift: {
    id: string | null;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
  };
  scheduledToWork: boolean;
  liveState: string;
  mutuallyExclusiveStatus: string;
  dailyStatus: string;
  recordId: string | null;
  firstCheckInAt: string | null;
  latestCheckOutAt: string | null;
  latestPunchAt: string | null;
  activeSessionId: string | null;
  activeSessionType: string | null;
  activeSessionStartedAt: string | null;
  activeSessionDurationMinutes: number;
  breakDurationMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  totalWorkMinutes: number;
  liveWorkMinutes: number;
  expectedWorkMinutes: number;
  rawOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  undertimeMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  shiftCompletionPct: number | null;
  workMode: string;
  isOnDuty: boolean;
  verificationStatus: string;
  riskLevel: string;
  riskScore: number;
  openExceptionCount: number;
  latestCaptureMethod: string | null;
  latestCaptureSource: string | null;
  geofenceStatus: string | null;
  locationName: string | null;
  policyId: string | null;
  policyName: string | null;
  offlinePendingCount: number;
  serverTimestamp: string;
}

export interface AttendanceLiveWorkforceBoardResponse {
  dateKey: string;
  timezone: string;
  serverTimestamp: string;
  summary: Record<string, number>;
  metricsSummary: AttendanceCommandCenterMetricsSummary;
  items: AttendanceLiveWorkforceRow[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean };
}

export interface AttendanceActivityFeedResponse {
  items: Array<{
    id: string;
    eventType: string;
    method: string;
    workMode: string;
    occurredAt: string;
    receivedAt: string;
    dateKey: string;
    isOffline: boolean;
    conflictStatus: string;
    geofenceStatus: string | null;
    distanceMeters: number | null;
    riskLevel: string | null;
    riskScore: number | null;
    deviceTrustStatus: string | null;
    networkStatus: string | null;
    hasSelfie: boolean;
    locationLabel: string | null;
    coordinatesMasked: boolean;
    employeeId: string;
    employeeName: string;
    employeeCode: string | null;
    departmentName: string | null;
    branchName: string | null;
    terminalName: string | null;
    attendanceRecordId: string | null;
  }>;
  nextCursor: string | null;
  hasMore?: boolean;
  serverTimestamp: string;
}

export interface AttendanceOrgBreakdownResponse {
  groupBy: 'DEPARTMENT' | 'BRANCH' | 'TEAM';
  dateKey: string;
  items: Array<{
    id: string;
    name: string;
    totalEmployees: number;
    scheduledCount: number;
    presentCount: number;
    currentlyWorkingCount: number;
    onBreakCount: number;
    absentCount: number;
    approvedLeaveCount: number;
    lateArrivalsCount: number;
    expectedWorkMinutes: number;
    actualWorkMinutes: number;
    approvedOvertimeMinutes: number;
    pendingExceptionsCount: number;
    leaveExpectedCount: number;
    attendanceRate: number | null;
    punctualityRate: number | null;
    understaffedShiftsCount: number | null;
  }>;
  serverTimestamp: string;
}

export interface AttendanceAnalyticsResponse {
  range: { fromKey: string; toKey: string; timezone: string; bucketType: 'DAY' | 'WEEK' };
  attendanceTrend: Array<{
    dateKey: string;
    label: string;
    present: number;
    late: number;
    halfDay: number;
    onLeave: number;
    absent: number;
    attendanceRate: number | null;
    expectedMinutes: number;
    actualMinutes: number;
  }>;
  presentVsAbsentDistribution: Array<{ key: string; label: string; count: number }>;
  lateArrivalTrend: Array<{ dateKey: string; label: string; lateCount: number; avgLateMinutes: number | null }>;
  checkInTimeDistribution: Array<{ hour: string; count: number }>;
  expectedVsActualHours: Array<{ dateKey: string; label: string; expectedHours: number; actualHours: number }>;
  breakDurationDistribution: {
    buckets: Array<{ label: string; count: number }>;
    byCategory: Array<{ category: string; count: number; totalMinutes: number }>;
  };
  overtimeTrend: Array<{ dateKey: string; label: string; approvedOvertimeHours: number; rawOvertimeHours: number }>;
  departmentComparison: AttendanceOrgBreakdownResponse['items'];
  branchComparison: AttendanceOrgBreakdownResponse['items'];
  methodDistribution: Array<{ method: string; count: number }>;
  verificationOutcomeDistribution: Array<{ status: string; count: number }>;
  exceptionTrends: Array<{ dateKey: string; label: string; openExceptions: number; flaggedReviews: number; offlineConflicts: number }>;
  weeklyHeatmap: Array<{ weekday: number; label: string; present: number; late: number; absent: number; totalRecords: number; attendanceRate: number | null }>;
  hourlyWorkforceAvailability: Array<{ hour: number; label: string; activeCount: number; onBreakCount: number; scheduledCount: number }>;
  pendingReviewsCount: number;
  capabilities: AttendanceCommandCapabilities;
  serverTimestamp: string;
}

export interface AttendanceExceptionItem {
  exceptionKey: string;
  category: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  reason: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  branchName: string | null;
  reportingManagerName: string | null;
  dateKey: string;
  ageHours: number;
  resolutionStatus: string;
  recordId: string | null;
  reviewId: string | null;
  requestId: string | null;
  approvalRequestId: string | null;
  assignedApproverUserId: string | null;
  availableActions: string[];
  deepLink: string;
}

export interface AttendanceExceptionInboxResponse {
  items: AttendanceExceptionItem[];
  countsByCategory: Record<string, number>;
  countsBySeverity: { CRITICAL: number; HIGH: number; MEDIUM: number; LOW: number };
  total: number;
  totalUnfiltered?: number;
  pagination?: { page: number; pageSize: number; total: number; totalPages: number };
  serverTimestamp: string;
}

export interface AttendancePaginatedRecordsResponse {
  items: any[];
  range: { fromKey: string; toKey: string; period: string };
  pagination: { page: number; pageSize: number; total: number; totalPages: number; hasMore: boolean };
  serverTimestamp: string;
}

export interface AttendanceCommandCenterFilterOptionsResponse {
  capabilities: AttendanceCommandCapabilities;
  timezone: string;
  branches: Array<{ id: string; name: string; timezone?: string | null }>;
  locations: Array<{ id: string; name: string; kind: string }>;
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  shifts: Array<{ id: string; name: string; code: string; shiftType: string }>;
  policies: Array<{ id: string; name: string; code: string; isDefault: boolean }>;
  managers: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; employeeCode?: string | null; fullName: string; departmentId?: string | null; branchId?: string | null }>;
  employmentTypes: string[];
  workModes: string[];
  verificationMethods: string[];
  verificationStatuses: string[];
  captureSources: string[];
  datePresets: string[];
}

export interface AttendanceEmployeeDetailResponse {
  dateKey: string;
  timezone: string;
  canViewRawCoordinates: boolean;
  capabilities: AttendanceCommandCapabilities;
  employee: {
    id: string;
    userId: string | null;
    employeeCode: string | null;
    fullName: string;
    designation: string | null;
    avatarUrl: string | null;
    departmentName: string | null;
    branchName: string | null;
    teamName: string | null;
    employmentType: string;
    workMode: string | null;
    primaryManager: { id: string; fullName: string; employeeCode?: string | null } | null;
  };
  schedule: any;
  effectivePolicy: any;
  record: any | null;
  punchEvents: any[];
  verificationReviews: AttendanceVerificationReviewItem[];
  workforceRequests: any[];
  trustedDevices: any[];
  openDiscrepancy: { code: string | null; note: string | null } | null;
  recentHistory: Array<{
    id: string;
    dateKey: string;
    status: string;
    workMode: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    workMinutes: number;
    lateMinutes: number;
    approvedOvertimeMinutes: number;
    verificationStatus: string;
  }>;
  serverTimestamp: string;
}

export type CalendarViewMode = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
export type CalendarDisplayMode = 'ATTENDANCE' | 'WORKING_HOURS' | 'SHIFT' | 'LEAVE_HOLIDAY' | 'VERIFICATION' | 'PAYROLL';
export type CalendarHeatmapMetric = 'STATUS' | 'WORK_HOURS' | 'CONSISTENCY' | 'LATE' | 'OVERTIME' | 'ABSENT' | 'LEAVE' | 'EXCEPTIONS';
export type CalendarMatrixGroupBy = 'NONE' | 'DEPARTMENT' | 'BRANCH' | 'TEAM' | 'SHIFT';

export interface AttendanceCalendarQuery extends AttendanceCommandCenterQuery {
  view?: CalendarViewMode;
  displayMode?: CalendarDisplayMode;
  year?: number;
  month?: number;
  matrixGroupBy?: CalendarMatrixGroupBy;
  density?: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';
  leaveStatus?: string;
  payrollPeriodStatus?: string;
  hasExceptions?: boolean;
  heatmapMetric?: CalendarHeatmapMetric;
  selectedDates?: string;
  selectedEmployeeIds?: string;
}

export interface CalendarDayCell {
  dateKey: string;
  dayOfMonth: number;
  isoWeekday: number;
  employeeId: string;
  recordId: string | null;
  dataOrigin: string;
  isFuture: boolean;
  isToday: boolean;
  isPast: boolean;
  primaryStatus: string;
  persistedStatus: string | null;
  liveState: string | null;
  workMode: string | null;
  scheduledToWork: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  isWeeklyOff: boolean;
  leave: {
    hasLeave: boolean;
    hasApprovedLeave: boolean;
    hasPendingLeave: boolean;
    status: string | null;
    durationMode: string | null;
    leaveType: string | null;
    isPaid: boolean;
    halfDaySlot: string | null;
    startTime: string | null;
    endTime: string | null;
    totalDays: number;
    totalHours: number | null;
  };
  shift: {
    id: string | null;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    version: number | null;
    hasSplitSegments: boolean;
  };
  policy: {
    policyId: string | null;
    policyName: string | null;
    versionNumber: number | null;
  };
  hours: {
    expectedMinutes: number;
    grossMinutes: number;
    workMinutes: number;
    paidBreakMinutes: number;
    unpaidBreakMinutes: number;
    rawOvertimeMinutes: number;
    approvedOvertimeMinutes: number;
    undertimeMinutes: number;
    lateMinutes: number;
    earlyDepartureMinutes: number;
  };
  punches: {
    firstCheckInAt: string | null;
    lastCheckOutAt: string | null;
    rawCheckInAt: string | null;
    rawCheckOutAt: string | null;
    sessionCount: number;
    captureSource: string | null;
    captureMethod: string | null;
  };
  verification: {
    status: string | null;
    riskLevel: string | null;
    riskScore: number | null;
    pendingReviewsCount: number;
    hasIssue: boolean;
  };
  correction: {
    hasPending: boolean;
    hasApproved: boolean;
    latestRequestId: string | null;
    latestStatus: string | null;
    category: string | null;
  };
  discrepancy: {
    code: string | null;
    status: string | null;
  };
  payroll: {
    periodKey: string;
    periodStatus: string;
    isLocked: boolean;
    payableUnits: number;
    hasRetroAdjustment: boolean;
  };
  indicators: Record<string, boolean>;
}

export interface CalendarPeriodSummary {
  fromKey: string;
  toKey: string;
  calendarDays: number;
  scheduledWorkingDays: number;
  presentDays: number;
  halfDays: number;
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
  notScheduledDays: number;
  upcomingDays: number;
  remoteAndFieldDays: number;
  onDutyDays: number;
  lateOccurrences: number;
  earlyDepartureOccurrences: number;
  missingPunchCount: number;
  openExceptionsCount: number;
  pendingCorrectionCount: number;
  pendingVerificationCount: number;
  totalExpectedMinutes: number;
  totalActualMinutes: number;
  totalGrossMinutes: number;
  totalPaidBreakMinutes: number;
  totalUnpaidBreakMinutes: number;
  totalRawOvertimeMinutes: number;
  totalApprovedOvertimeMinutes: number;
  totalUndertimeMinutes: number;
  payableUnits: number;
  attendanceRate: number | null;
  onTimeRate: number | null;
}

export interface AttendanceCalendarEmployeeResponse {
  view: CalendarViewMode;
  displayMode: CalendarDisplayMode;
  availableDisplayModes: CalendarDisplayMode[];
  range: {
    fromKey: string;
    toKey: string;
    anchorDateKey: string;
    todayKey: string;
    year: number;
    month: number;
    daysCount: number;
  };
  timezone: string;
  capabilities: AttendanceCommandCapabilities;
  hrmsAvailable: boolean;
  employee: AttendanceEmployeeDetailResponse['employee'];
  cells: CalendarDayCell[];
  matchingDateKeys: string[];
  summary: CalendarPeriodSummary;
  periods: Array<Record<string, any>>;
  serverTimestamp: string;
}

export interface AttendanceCalendarHeatmapResponse {
  year: number;
  isLeapYear: boolean;
  totalDaysInYear: number;
  metric: CalendarHeatmapMetric;
  timezone: string;
  todayKey: string;
  capabilities: AttendanceCommandCapabilities;
  employee: AttendanceEmployeeDetailResponse['employee'];
  months: Array<{
    month: number;
    label: string;
    scheduledDays: number;
    presentDays: number;
    absentDays: number;
    leaveDays: number;
    holidayAndOffDays: number;
    lateDays: number;
    overtimeHours: number;
    workedHours: number;
    exceptionDays: number;
    attendanceRate: number | null;
  }>;
  days: Array<{
    dateKey: string;
    month: number;
    dayOfMonth: number;
    isoWeekday: number;
    weekIndex: number;
    primaryStatus: string;
    isNonWorkingDay: boolean;
    isApprovedLeave: boolean;
    isHoliday: boolean;
    isFuture: boolean;
    intensity: 0 | 1 | 2 | 3 | 4;
    value: number;
    tone: string;
    tooltip: string;
  }>;
  summary: CalendarPeriodSummary;
}

export interface AttendanceCalendarMatrixResponse {
  view: CalendarViewMode;
  displayMode: CalendarDisplayMode;
  matrixGroupBy: CalendarMatrixGroupBy;
  density: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';
  range: {
    fromKey: string;
    toKey: string;
    dateKeys: string[];
    todayKey: string;
    year: number;
    month: number;
  };
  capabilities: AttendanceCommandCapabilities;
  hrmsAvailable: boolean;
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  periods: Array<Record<string, any>>;
  rows: Array<{
    employee: AttendanceEmployeeDetailResponse['employee'] & {
      departmentId?: string | null;
      branchId?: string | null;
      teamId?: string | null;
    };
    groupLabel: string | null;
    primaryShift: any;
    cells: CalendarDayCell[];
    summary: CalendarPeriodSummary;
  }>;
  columnTotals: Array<{
    dateKey: string;
    presentCount: number;
    lateCount: number;
    absentCount: number;
    leaveCount: number;
    exceptionCount: number;
  }>;
  workforceSummary: {
    totalEmployeesInPage: number;
    totalPresentDays: number;
    totalAbsentDays: number;
    totalLeaveDays: number;
    totalLateOccurrences: number;
    totalOpenExceptions: number;
    totalPayableUnits: number;
  };
}

export interface DailyTimelineEntry {
  id: string;
  kind: string;
  label: string;
  startAt: string | null;
  endAt: string | null;
  rawStartAt: string | null;
  rawEndAt: string | null;
  durationMinutes: number;
  source: string | null;
  method: string | null;
  workMode: string | null;
  status: string | null;
  crossesMidnight: boolean;
  metadata?: Record<string, unknown>;
}

export interface AttendanceCalendarDayDetailResponse extends AttendanceEmployeeDetailResponse {
  calendarCell: CalendarDayCell;
  timeline: DailyTimelineEntry[];
  crossesMidnight: boolean;
  payrollPeriod: Record<string, any>;
  correctionPolicy: {
    regularizationSubmissionWindowDays: number | null;
    maxRegularizationRequestsPerMonth: number | null;
    usedThisMonth: number;
    regularizationRequireEvidence: boolean;
    hasPendingCorrection: boolean;
  };
  contextualActions: {
    canApproveRecord: boolean;
    canResolveDiscrepancy: boolean;
    canReviewVerification: boolean;
    canRequestCorrection: boolean;
    isPeriodLocked: boolean;
  };
}

export interface AttendanceCalendarSavedView {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  viewType: string;
  shareScope: 'PERSONAL' | 'WORKSPACE' | 'SPECIFIC';
  isDefault: boolean;
  isPinned: boolean;
  filters: Record<string, any>;
  grouping: Record<string, any>;
  visibleColumns: string[];
  configuration: Record<string, any>;
  canDelete: boolean;
}

export interface AttendanceCalendarPreferences {
  defaultDisplayMode: CalendarDisplayMode;
  defaultView: CalendarViewMode;
  density: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';
  visibleIndicators: string[];
  lastFilters: Record<string, any>;
}

export interface AttendanceOperationsOverview {
  periodKey: string;
  from: string;
  to: string;
  counts: {
    pendingWorkforceRequests: number;
    verificationExceptions: number;
    missingOrDiscrepancyDays: number;
    overdueSlaCount: number;
    escalatedCount: number;
    importBatchesTotal: number;
    pendingImportApprovals: number;
    bulkJobsTotal: number;
    adjustmentEntriesInRange: number;
    byRequestType: Record<string, number>;
  };
  payrollBlockers: {
    periodKey: string;
    periodStatus: string;
    periodVersion: number | null;
    isLocked: boolean;
    openDiscrepancyCount: number;
    pendingApprovalsCount: number;
    pendingRetroAdjustmentsCount: number;
  };
}

export interface AttendanceComparisonStateDto {
  status: string;
  workMode: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  workMinutes: number;
  expectedMinutes: number;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
  approvedOvertimeMinutes: number;
  payableUnits: number;
  discrepancyCode: string | null;
  discrepancyStatus: string;
  verificationStatus: string;
  shiftId: string | null;
  shiftName?: string | null;
  shiftVersion?: number | null;
  policyId?: string | null;
  policyVersion?: number | null;
  payrollImpactEstimate?: {
    currency: string;
    dailyRate: number;
    estimatedPay: number;
    source: string;
  } | null;
}

export interface ManualAttendancePreviewResponse {
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    departmentId: string | null;
    branchId: string | null;
    isAccountless: boolean;
  };
  preview: {
    dateKey: string;
    employeeId: string;
    existingRecordId: string | null;
    existingSnapshotHash: string;
    diff: {
      before: AttendanceComparisonStateDto;
      after: AttendanceComparisonStateDto;
      deltas: Record<string, any>;
    };
    shift: { id: string | null; name: string | null; code: string | null; version: number | null };
    policy: { id: string | null; name: string | null; code: string | null; version: number | null; makerChecker?: any };
    period: { periodKey: string; status: string; isLocked: boolean; isClosing: boolean; version: number | null };
  };
  makerChecker: {
    requiresApproval: boolean;
    reasons: string[];
    reasonCodes: string[];
    validationErrors: string[];
  };
}

export interface MissingPunchQueueItem {
  recordId: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  isAccountless: boolean;
  dateKey: string;
  status: string;
  workMode: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  discrepancyCode: string | null;
  discrepancyStatus: string;
  hasOpenBreak: boolean;
  hasOverlappingSessions: boolean;
  timezone?: string;
  pendingRequestId?: string | null;
  pendingRequestStatus?: string | null;
  shiftName: string | null;
  suggestion: {
    isSuggestionOnly: true;
    category: string;
    suggestedCheckInAt: string | null;
    suggestedCheckOutAt: string | null;
    confidence: string;
    basis: string;
  };
}

export interface MissingPunchQueueResponse {
  from: string;
  to: string;
  items: MissingPunchQueueItem[];
  offlineConflictsCount: number;
  biometricMappingFailures: any[];
}

export interface UnifiedApprovalItem {
  id: string;
  entityKind: 'WORKFORCE_REQUEST' | 'VERIFICATION_REVIEW';
  requestType: string;
  title: string;
  status: string;
  targetDate: string | null;
  endDate: string | null;
  employee: { id: string; userId?: string | null; fullName: string; employeeCode: string; departmentId?: string | null; branchId?: string | null };
  requestedByUserId: string | null;
  reason: string | null;
  disputeCategory: string | null;
  evidenceUrls: string[];
  attachmentAssetId: string | null;
  beforeSnapshot: any;
  afterSnapshot: any;
  approvalRequestId: string | null;
  currentStage: number;
  totalStages: number;
  pendingApprovers: Array<{ id: string; displayName: string }>;
  slaDueAt: string | null;
  isOverdue: boolean;
  isDelegated: boolean;
  escalationCount: number;
  canAct: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedApprovalsResponse {
  tab: string;
  count: number;
  items: UnifiedApprovalItem[];
}

export interface SupervisorCrewMember {
  id: string;
  userId: string | null;
  employeeCode: string;
  fullName: string;
  departmentId: string | null;
  branchId: string | null;
  teamId: string | null;
  workMode: string;
  isAccountless: boolean;
  attendance: {
    recordId: string;
    status: string;
    workMode: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    workMinutes: number;
    breakMinutes: number;
    onBreak: boolean;
    source: string;
    shiftName: string | null;
  } | null;
}

export interface AttendanceAdjustmentLedgerEntry {
  id: string;
  employeeId: string;
  attendanceRecordId: string | null;
  dateKey: string;
  source: string;
  category: string | null;
  beforeSnapshot: any;
  afterSnapshot: any;
  deltaSummary: any;
  reason: string | null;
  policyId: string | null;
  policyVersionNumber: number | null;
  shiftId: string | null;
  shiftVersion: number | null;
  workforceRequestId: string | null;
  approvalRequestId: string | null;
  importBatchId: string | null;
  bulkJobId: string | null;
  reversalOfId: string | null;
  actorId: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  createdAt: string;
  employee?: { id: string; employeeCode: string; fullName: string; userId?: string | null };
}

export interface FieldModuleCapability {
  moduleActive: boolean;
  canViewLive: boolean;
  canViewHistory: boolean;
  reason?: string | null;
}

export interface FieldOverviewResponse {
  dateRange: { fromKey: string; toKey: string; focusKey: string; timezone: string };
  locationIntelligence: FieldModuleCapability;
  totals: {
    scopedEmployees: number;
    activeLocationsCount: number;
    pendingTempAuthorizations: number;
    openGapReports: number;
    officeMinutes: number;
    fieldWorkMinutes: number;
    travelMinutes: number;
    waitingMinutes: number;
    unclassifiedFieldMinutes: number;
    visitStats: {
      totalPlanned: number;
      scheduled: number;
      inTransit: number;
      checkedIn: number;
      completed: number;
      missed: number;
      cancelled: number;
      outsideGeofenceCheckIns: number;
      averageDurationVarianceMinutes: number;
    };
  };
  byClient: Array<{ clientId: string; clientName: string; visits: number; completed: number }>;
  byProject: Array<{ projectId: string; projectName: string; visits: number; completed: number }>;
  byEmployee: Array<{ employeeId: string; fullName: string; fieldMinutes: number; travelMinutes: number; visitCount: number }>;
}

export interface FieldBoardRow {
  employeeId: string;
  userId?: string | null;
  employeeCode: string;
  fullName: string;
  avatarUrl?: string | null;
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  workMode: string;
  availabilityState: string;
  attendanceRecordId?: string | null;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  activeSessionType?: string | null;
  activeLocationId?: string | null;
  activeLocationName?: string | null;
  fieldWorkMinutes: number;
  travelMinutes: number;
  officeMinutes: number;
  waitingMinutes: number;
  activeVisit?: {
    id: string;
    title: string;
    status: string;
    clientName?: string | null;
    projectName?: string | null;
    taskTitle?: string | null;
    plannedArrivalAt: string;
  } | null;
  todayVisitSummary: { total: number; completed: number; upcoming: number };
  pendingTempAuthCount: number;
  verificationStatus: string;
  locationVisibility: string;
  liveLocation?: { latitude: number; longitude: number; accuracyMeters: number; recordedAt: string } | null;
  lastSyncAt?: string | null;
}

export interface FieldAvailabilityBoardResponse {
  dateKey: string;
  timezone: string;
  locationIntelligence: FieldModuleCapability;
  counts: Record<string, number>;
  rows: FieldBoardRow[];
}

export interface FieldWorkLocationItem {
  id: string;
  workspaceId: string;
  name: string;
  kind: string;
  referenceCode?: string | null;
  status: string;
  address?: string | null;
  shape: 'CIRCLE' | 'POLYGON' | string;
  latitude?: number | null;
  longitude?: number | null;
  radiusMeters: number;
  polygon?: Array<[number, number]> | null;
  geofenceEnabled: boolean;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  permittedMethods?: string[] | null;
  assignedDepartmentIds: string[];
  assignedEmployeeIds: string[];
  projectId?: string | null;
  clientId?: string | null;
  isTemporary: boolean;
  isRemoteAuthorized: boolean;
  notes?: string | null;
  version: number;
}

export interface FieldLocationAuthorizationItem {
  id: string;
  workspaceId: string;
  employeeId?: string | null;
  projectId?: string | null;
  clientId?: string | null;
  taskId?: string | null;
  locationId?: string | null;
  label: string;
  authorizationType: string;
  shape: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  validFrom: string;
  validTo: string;
  dailyWindowStart?: string | null;
  dailyWindowEnd?: string | null;
  status: string;
  reason?: string | null;
  requestedById?: string | null;
  approvedById?: string | null;
  approvedAt?: string | null;
  revokedReason?: string | null;
  employee?: { id: string; fullName: string; employeeCode: string } | null;
  project?: { id: string; name: string } | null;
  client?: { id: string; name: string } | null;
  task?: { id: string; title: string; taskKey: string } | null;
}

export interface FieldClientVisitItem {
  id: string;
  workspaceId: string;
  employeeId?: string | null;
  locationId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  attendanceRecordId?: string | null;
  detectedPlaceVisitId?: string | null;
  title: string;
  purpose?: string | null;
  status: string;
  plannedArrivalAt: string;
  plannedDepartureAt?: string | null;
  expectedDurationMinutes: number;
  travelStartedAt?: string | null;
  actualArrivalAt?: string | null;
  actualDepartureAt?: string | null;
  checkInInsideGeofence?: boolean | null;
  outcome?: string | null;
  notes?: string | null;
  evidenceUrls: string[];
  supervisorVerifiedAt?: string | null;
  employee?: { id: string; fullName: string; employeeCode: string } | null;
  location?: { id: string; name: string; kind: string; address?: string | null; latitude: number; longitude: number } | null;
  client?: { id: string; name: string; companyName?: string | null } | null;
  project?: { id: string; name: string } | null;
  task?: { id: string; title: string; taskKey: string; status?: { name: string; category: string } } | null;
}

export interface FieldTimelineResponse {
  employee: { id: string; userId?: string | null; fullName: string; employeeCode: string; workMode: string };
  dateRange: { fromKey: string; toKey: string; timezone: string };
  locationIntelligence: FieldModuleCapability & { routeHistoryIncluded: boolean; note?: string | null };
  attendanceRecords: any[];
  confirmedWorkVisits: FieldClientVisitItem[];
  detectedPlaceVisits: any[];
  gapReports: any[];
  routeHistory?: any | null;
}

export interface FieldExceptionsResponse {
  dateRange: { fromKey: string; toKey: string };
  findings: Array<{
    code: string;
    severity: 'LOW' | 'MEDIUM' | 'HIGH';
    employeeId: string;
    employeeName?: string | null;
    visitId?: string | null;
    message: string;
  }>;
  pendingAuthorizations: FieldLocationAuthorizationItem[];
  pendingWorkModeRequests: any[];
  pendingGapReports: any[];
  offlineConflicts: any[];
}

