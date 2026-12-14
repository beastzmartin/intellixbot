/**
 * Attendance bindings (hr.controller.ts, attendance.service.ts).
 *
 * Supported by the backend: check-in, check-out, breaks (paid/unpaid), work modes
 * (ON_SITE / HYBRID / REMOTE / FIELD), GPS/geofence verification, expiring office
 * QR verification, private selfie upload, and idempotent offline punch sync.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {serverDayKey} from '../../components/dates';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'REMOTE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF'] as const;

export const AttendanceSessionSchema = z.object({
  id: z.string(),
  sessionType: z.string(),
  breakCategory: nstr,
  startedAt: z.string(),
  endedAt: nstr,
  durationMinutes: z.number().optional(),
  locationId: nstr,
  fieldVisitId: nstr,
  isPayableTravel: z.boolean().optional(),
});
export type AttendanceSession = z.infer<typeof AttendanceSessionSchema>;

/**
 * Attendance records the server creates without a punch (absent, weekly off,
 * leave) keep `riskFlags = null`; read null or a missing field as no flags.
 * Parsing always yields an array; the output type keeps `undefined` so the
 * field stays optional for records built in code (fixtures, offline queue).
 */
export const RiskFlagsSchema = z
  .array(z.string())
  .nullish()
  .transform((flags): string[] | undefined => flags ?? []);

export const AttendanceRecordSchema = z.object({
  id: z.string(),
  userId: nstr,
  date: z.string(),
  status: z.string(),
  workMode: nstr,
  checkInAt: nstr,
  checkOutAt: nstr,
  workMinutes: z.number().nullable().optional(),
  fieldWorkMinutes: z.number().nullable().optional(),
  travelMinutes: z.number().nullable().optional(),
  officeMinutes: z.number().nullable().optional(),
  waitingMinutes: z.number().nullable().optional(),
  activeLocationId: nstr,
  activeLocationName: nstr,
  expectedMinutes: z.number().nullable().optional(),
  breakMinutes: z.number().nullable().optional(),
  paidBreakMinutes: z.number().nullable().optional(),
  unpaidBreakMinutes: z.number().nullable().optional(),
  lateMinutes: z.number().nullable().optional(),
  undertimeMinutes: z.number().nullable().optional(),
  overtimeMinutes: z.number().nullable().optional(),
  rawOvertimeMinutes: z.number().nullable().optional(),
  approvedOvertimeMinutes: z.number().nullable().optional(),
  payableUnits: z.number().nullable().optional(),
  verificationStatus: nstr,
  qrVerified: z.boolean().optional(),
  offlineSynced: z.boolean().optional(),
  riskLevel: nstr,
  riskScore: z.number().nullable().optional(),
  riskFlags: RiskFlagsSchema,
  deviceTrustStatus: nstr,
  networkStatus: nstr,
  verificationSummary: z.any().optional(),
  verificationReviewedAt: nstr,
  discrepancyCode: nstr,
  discrepancyStatus: nstr,
  liveState: z.string().optional(),
  verificationPending: z.boolean().optional(),
  verificationFlagged: z.boolean().optional(),
  canCheckIn: z.boolean().optional(),
  canCheckOut: z.boolean().optional(),
  canStartBreak: z.boolean().optional(),
  canEndBreak: z.boolean().optional(),
  sessionCount: z.number().optional(),
  notes: nstr,
  approvedAt: nstr,
  shift: z.object({id: z.string(), name: z.string(), code: nstr, startTime: z.string(), endTime: z.string()}).nullable().optional(),
  sessions: z.array(AttendanceSessionSchema).optional(),
  employee: z
    .object({
      id: z.string(),
      fullName: nstr,
      designation: nstr,
      department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
    })
    .nullable()
    .optional(),
  user: z.object({id: z.string(), displayName: nstr, avatarUrl: nstr}).nullable().optional(),
});
export type AttendanceRecord = z.infer<typeof AttendanceRecordSchema>;

export const AttendanceListSchema = z.array(AttendanceRecordSchema);

export interface AttendanceQuery {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly userId?: string | undefined;
  readonly departmentId?: string | undefined;
  readonly status?: string | undefined;
}

export function fetchAttendance(
  scope: ConfirmedScope,
  q: AttendanceQuery,
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceRecord[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendance(scope.workspaceId), AttendanceListSchema, {
    signal,
    query: {from: q.from, to: q.to, userId: q.userId, departmentId: q.departmentId, status: q.status},
  });
}

export interface PunchRequestOptions {
  readonly workMode?: 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD' | undefined;
  readonly method?: string | undefined;
  readonly qrToken?: string | undefined;
  readonly selfieAssetId?: string | undefined;
  readonly captureChallengeId?: string | undefined;
  readonly accessibilityFallback?: boolean | undefined;
  readonly accessibilityReason?: string | undefined;
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  readonly accuracyMeters?: number | undefined;
  readonly isMocked?: boolean | undefined;
  readonly clientRecordedAt?: string | undefined;
  readonly deviceId?: string | undefined;
  readonly platform?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly clientEventId?: string | undefined;
  readonly notes?: string | undefined;
}

/** Whitelist only CheckInDto / CheckOutDto properties so client-only flags (e.g. allowOffline) never reach ValidationPipe. */
export function pickPunchRequestBody(opts?: PunchRequestOptions): PunchRequestOptions {
  if (opts == null) {
    return {};
  }
  return {
    ...(opts.workMode !== undefined ? {workMode: opts.workMode} : {}),
    ...(opts.method !== undefined ? {method: opts.method} : {}),
    ...(opts.qrToken !== undefined ? {qrToken: opts.qrToken} : {}),
    ...(opts.selfieAssetId !== undefined ? {selfieAssetId: opts.selfieAssetId} : {}),
    ...(opts.captureChallengeId !== undefined ? {captureChallengeId: opts.captureChallengeId} : {}),
    ...(opts.accessibilityFallback !== undefined ? {accessibilityFallback: opts.accessibilityFallback} : {}),
    ...(opts.accessibilityReason !== undefined ? {accessibilityReason: opts.accessibilityReason} : {}),
    ...(opts.latitude !== undefined ? {latitude: opts.latitude} : {}),
    ...(opts.longitude !== undefined ? {longitude: opts.longitude} : {}),
    ...(opts.accuracyMeters !== undefined ? {accuracyMeters: opts.accuracyMeters} : {}),
    ...(opts.isMocked !== undefined ? {isMocked: opts.isMocked} : {}),
    ...(opts.clientRecordedAt !== undefined ? {clientRecordedAt: opts.clientRecordedAt} : {}),
    ...(opts.deviceId !== undefined ? {deviceId: opts.deviceId} : {}),
    ...(opts.platform !== undefined ? {platform: opts.platform} : {}),
    ...(opts.idempotencyKey !== undefined ? {idempotencyKey: opts.idempotencyKey} : {}),
    ...(opts.clientEventId !== undefined ? {clientEventId: opts.clientEventId} : {}),
    ...(opts.notes !== undefined ? {notes: opts.notes} : {}),
  };
}

function submitPunch(
  scope: ConfirmedScope,
  path: string,
  opts?: PunchRequestOptions,
): Promise<ScopedWriteResult<AttendanceRecord>> {
  const body = pickPunchRequestBody(opts);
  return scopedWrite(scope, path, AttendanceRecordSchema, {
    method: 'POST',
    body,
    ...(body.idempotencyKey ? {idempotencyKey: body.idempotencyKey} : {}),
  });
}

/** Check-in/out answers include `employee` but not `user`; the same schema covers both. */
export function checkIn(scope: ConfirmedScope, opts?: PunchRequestOptions): Promise<ScopedWriteResult<AttendanceRecord>> {
  return submitPunch(scope, apiPaths.workspaceAttendanceCheckIn(scope.workspaceId), opts);
}

export function checkOut(scope: ConfirmedScope, opts?: PunchRequestOptions): Promise<ScopedWriteResult<AttendanceRecord>> {
  return submitPunch(scope, apiPaths.workspaceAttendanceCheckOut(scope.workspaceId), opts);
}

export const OfflineSyncResponseSchema = z.object({
  total: z.number(),
  syncedCount: z.number(),
  conflictCount: z.number(),
  outcomes: z.array(
    z.object({
      idempotencyKey: z.string(),
      eventType: z.string(),
      outcome: z.enum(['SYNCED', 'DUPLICATE_IDEMPOTENT', 'CONFLICT', 'REJECTED', 'RETRY']),
      code: z.string().optional(),
      message: z.string().optional(),
      dateKey: z.string().optional(),
      verificationStatus: z.string().optional(),
    }),
  ),
});

export interface OfflineSyncEventInput {
  readonly eventType:
    | 'CHECK_IN'
    | 'CHECK_OUT'
    | 'BREAK_START'
    | 'BREAK_END'
    | 'WORK_MODE_SWITCH'
    | 'FIELD_VISIT_CHECK_IN'
    | 'FIELD_VISIT_COMPLETE';
  readonly occurredAt: string;
  readonly idempotencyKey: string;
  readonly clientEventId?: string | undefined;
  readonly workMode?: string | undefined;
  readonly breakCategory?: string | undefined;
  readonly notes?: string | undefined;
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  readonly accuracyMeters?: number | undefined;
  readonly isMocked?: boolean | undefined;
  readonly clientRecordedAt?: string | undefined;
  readonly qrToken?: string | undefined;
  readonly selfieAssetId?: string | undefined;
  readonly captureChallengeId?: string | undefined;
  readonly accessibilityFallback?: boolean | undefined;
  readonly accessibilityReason?: string | undefined;
  readonly deviceId?: string | undefined;
  readonly platform?: string | undefined;
  readonly locationId?: string | undefined;
  readonly fieldVisitId?: string | undefined;
  readonly sessionType?: string | undefined;
  readonly isPayableTravel?: boolean | undefined;
  readonly visitOutcome?: string | undefined;
}

export function syncOfflineAttendance(
  scope: ConfirmedScope,
  events: ReadonlyArray<OfflineSyncEventInput>,
): Promise<ScopedWriteResult<z.infer<typeof OfflineSyncResponseSchema>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceOfflineSync(scope.workspaceId), OfflineSyncResponseSchema, {
    method: 'POST',
    body: {events},
  });
}

export const AttendanceGovernanceFeatureSchema = z.object({
  key: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  source: z.string(),
  reason: z.string().nullable().optional(),
});

export const AttendanceGovernanceLimitSchema = z.object({
  key: z.string(),
  label: z.string(),
  unit: z.string(),
  used: z.number().nullable().optional(),
  limit: z.number().nullable().optional(),
  source: z.string(),
  utilizationPct: z.number().nullable().optional(),
});

export const AttendanceGovernanceSchema = z.object({
  workspaceId: z.string(),
  workspaceName: z.string().optional(),
  available: z.boolean(),
  readOnly: z.boolean().optional().default(false),
  unavailableCode: z.string().nullable().optional(),
  unavailableReason: z.string().nullable().optional(),
  subscription: z
    .object({
      status: z.string(),
      billingMode: z.string().optional(),
      access: z.string().optional(),
      planName: z.string().nullable().optional(),
      expiredReadOnlyPreserved: z.boolean().optional(),
    })
    .passthrough()
    .optional(),
  channels: z
    .object({
      webEnabled: z.boolean(),
      mobileEnabled: z.boolean(),
      allowedMethods: z.array(z.string()).optional(),
      effectiveAllowedMethods: z.array(z.string()).optional(),
    })
    .passthrough()
    .optional(),
  platformFloors: z
    .object({
      enabled: z.boolean().optional(),
      locationConsentRequired: z.boolean().optional(),
      enforceMockLocationBlock: z.boolean().optional(),
      minDeviceTrustMode: z.string().optional(),
      requireSelfieChallenge: z.boolean().optional(),
      defaultOfflineMaxHours: z.number().optional(),
      maxOfflineBatchSize: z.number().optional(),
      maxLocationRetentionDays: z.number().optional(),
      maxSelfieRetentionDays: z.number().optional(),
      maxTrustedDevicesPerEmployee: z.number().optional(),
    })
    .passthrough()
    .optional(),
  features: z.array(AttendanceGovernanceFeatureSchema).optional(),
  limits: z.array(AttendanceGovernanceLimitSchema).optional(),
}).passthrough();
export type AttendanceGovernance = z.infer<typeof AttendanceGovernanceSchema>;

export function resolveGovernanceFeatureState(
  gov: AttendanceGovernance | null | undefined,
  featureKey: string,
): {enabled: boolean; reason: string | null} {
  if (gov == null) {
    return {enabled: true, reason: null};
  }
  if (!gov.available) {
    return {enabled: false, reason: gov.unavailableReason ?? 'Attendance is unavailable in this workspace.'};
  }
  const match = gov.features?.find(f => f.key === featureKey);
  if (match == null) {
    return {enabled: true, reason: null};
  }
  return {enabled: match.enabled, reason: match.reason ?? null};
}

export function resolveMobilePunchGate(
  gov: AttendanceGovernance | null | undefined,
  platformOs: string,
): {allowed: boolean; code: string | null; reason: string | null} {
  if (gov == null) {
    return {allowed: true, code: null, reason: null};
  }
  if (!gov.available) {
    return {
      allowed: false,
      code: gov.unavailableCode ?? 'ATTENDANCE_UNAVAILABLE',
      reason: gov.unavailableReason ?? 'Attendance module is disabled for this workspace.',
    };
  }
  if (gov.readOnly) {
    return {
      allowed: false,
      code: 'WORKSPACE_READ_ONLY',
      reason: 'Subscription expired — Attendance history is read-only until renewed.',
    };
  }
  const isNativeMobile = platformOs === 'ios' || platformOs === 'android';
  if (isNativeMobile && gov.channels?.mobileEnabled === false) {
    return {
      allowed: false,
      code: 'MOBILE_ATTENDANCE_DISABLED',
      reason: 'Mobile app check-in is disabled by platform or workspace governance policy.',
    };
  }
  if (platformOs === 'web' && gov.channels?.webEnabled === false) {
    return {
      allowed: false,
      code: 'WEB_ATTENDANCE_DISABLED',
      reason: 'Web check-in is disabled by platform or workspace governance policy.',
    };
  }
  return {allowed: true, code: null, reason: null};
}

export function startAttendanceBreak(
  scope: ConfirmedScope,
  breakCategory?: string,
  platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API',
  idempotencyKey?: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakStart(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {
      ...(idempotencyKey ? {idempotencyKey} : {}),
      ...(breakCategory ? {breakCategory} : {}),
      ...(platform ? {platform} : {}),
    },
  });
}

export function endAttendanceBreak(
  scope: ConfirmedScope,
  platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API',
  idempotencyKey?: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakEnd(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {...(platform ? {platform} : {}), ...(idempotencyKey ? {idempotencyKey} : {})},
  });
}

export const UnresolvedPunchesSchema = z.object({
  timezone: z.string(),
  policy: z.string(),
  blocksCheckIn: z.boolean(),
  items: z.array(
    z.object({
      recordId: z.string(),
      dateKey: z.string(),
      missing: z.enum(['CHECK_IN', 'CHECK_OUT']),
      checkInAt: nstr,
      checkOutAt: nstr,
      workMode: nstr,
      pendingRequestId: nstr,
      pendingRequestStatus: nstr,
      blocksCheckIn: z.boolean(),
    }),
  ),
});
export type UnresolvedPunches = z.infer<typeof UnresolvedPunchesSchema>;

/** The person's own days that still miss a punch, with the workspace timezone their times have to be entered in. */
export function fetchUnresolvedPunches(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<UnresolvedPunches> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceUnresolvedPunches(scope.workspaceId), UnresolvedPunchesSchema, {signal});
}

export const AttendanceSettingsSchema = z.object({
  workspaceId: z.string(),
  effectiveAllowedMethods: z.array(z.string()).optional(),
  allowedWorkModes: z.array(z.string()).optional(),
  qrVerificationMode: z.string().optional(),
  selfieVerificationMode: z.string().optional(),
  gpsMode: z.string().optional(),
  checkOutVerificationPolicy: z.string().optional(),
  deviceTrustMode: z.string().optional(),
  networkVerificationMode: z.string().optional(),
  selfieChallengeRequired: z.boolean().optional(),
  selfieRequireLiveCapture: z.boolean().optional(),
  livenessMode: z.string().optional(),
  allowOfflineCheckIn: z.boolean().optional(),
  offlineMaxAgeHours: z.number().optional(),
  verificationCombinations: z.record(z.string(), z.array(z.array(z.string()))).optional(),
  checkOutVerificationCombinations: z.record(z.string(), z.array(z.array(z.string()))).optional(),
  platformLocks: z.record(z.string(), z.unknown()).optional(),
  governance: AttendanceGovernanceSchema.nullable().optional(),
}).passthrough();
export type AttendanceSettingsSummary = z.infer<typeof AttendanceSettingsSchema>;

export const AttendancePrivacySchema = z.object({
  locationPolicy: z.object({
    consentRequired: z.boolean(),
    captureMode: z.string(),
    storeRawCoordinates: z.boolean(),
    retentionDays: z.number(),
  }),
  myConsent: z.object({
    status: z.enum(['GRANTED', 'WITHDRAWN', 'NONE']).or(z.string()),
    disclosureVersion: z.number().nullable().optional(),
    decidedAt: z.string().nullable().optional(),
  }),
  disclosure: z.object({
    version: z.number(),
    text: z.string(),
  }),
});
export type AttendancePrivacySummary = z.infer<typeof AttendancePrivacySchema>;

export function fetchAttendanceSettings(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceSettingsSummary> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceSettings(scope.workspaceId), AttendanceSettingsSchema, {
    signal,
  });
}

export function fetchAttendancePrivacy(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<AttendancePrivacySummary> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendancePrivacy(scope.workspaceId), AttendancePrivacySchema, {
    signal,
  });
}

export function updateAttendanceLocationConsent(
  scope: ConfirmedScope,
  granted: boolean,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceLocationConsent(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {granted},
  });
}

export const MyAttendancePolicyAllowancesSchema = z.object({
  dateKey: z.string().optional(),
  workspaceTimezone: nstr,
  employee: z
    .object({
      id: z.string().optional(),
      employeeCode: nstr,
      fullName: nstr,
      workMode: nstr,
    })
    .passthrough()
    .nullable()
    .optional(),
  shift: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
      startTime: z.string().optional(),
      endTime: z.string().optional(),
      graceMinutes: z.number().optional(),
      expectedMinutes: z.number().optional(),
      isOvernight: z.boolean().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
  effectivePolicy: z
    .object({
      policyId: nstr,
      policyName: nstr,
      policyVersion: z.number().nullable().optional(),
      scopeType: nstr,
      graceMinutes: z.number().optional(),
      workModeScheduleType: nstr,
      punchRoundingIntervalMinutes: z.number().optional(),
      punchRoundingDirection: nstr,
      allowedMethods: z.array(z.string()).optional(),
      allowedWorkModes: z.array(z.string()).optional(),
      gpsMode: nstr,
      qrVerificationMode: nstr,
      selfieVerificationMode: nstr,
      checkOutVerificationPolicy: nstr,
      deviceTrustMode: nstr,
      networkVerificationMode: nstr,
      selfieChallengeRequired: z.boolean().optional(),
      selfieRequireLiveCapture: z.boolean().optional(),
      livenessMode: nstr,
      allowOfflineCheckIn: z.boolean().optional(),
      offlineMaxAgeHours: z.number().optional(),
      verificationCombinations: z.record(z.string(), z.array(z.array(z.string()))).optional(),
      checkOutVerificationCombinations: z.record(z.string(), z.array(z.array(z.string()))).optional(),
      regularizationSubmissionWindowDays: z.number().nullable().optional(),
      regularizationRequireEvidence: z.boolean().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
  policyMeta: z
    .object({
      id: z.string(),
      name: z.string(),
      description: nstr,
      templateKey: nstr,
      effectiveFrom: nstr,
      effectiveTo: nstr,
    })
    .nullable()
    .optional(),
  authorizedLocations: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.string(),
        radiusMeters: z.number(),
        geofenceEnabled: z.boolean(),
        address: nstr,
      }),
    )
    .optional(),
  allowances: z
    .object({
      lateCountThisMonth: z.number(),
      allowedLateOccurrencesPerPeriod: z.number().nullable().optional(),
      remainingLateOccurrences: z.number().nullable().optional(),
      cumulativeLateMinutesThisMonth: z.number(),
      monthlyLateMinuteAllowance: z.number().nullable().optional(),
      remainingLateMinutes: z.number().nullable().optional(),
      progressiveWarningLevel: nstr,
      regularizationUsedThisMonth: z.number(),
      maxRegularizationRequestsPerMonth: z.number().nullable().optional(),
      remainingRegularizationsThisMonth: z.number().nullable().optional(),
      weeklyOvertimeMinutes: z.number().optional(),
      maxWeeklyOvertimeMinutes: z.number().nullable().optional(),
      monthlyOvertimeMinutes: z.number().optional(),
      maxMonthlyOvertimeMinutes: z.number().nullable().optional(),
      compOffDaysActive: z.number(),
      nextCompOffExpiry: nstr,
      compOffNextExpiringDays: z.number().nullable().optional(),
      compOffExpiredUnprocessedDays: z.number().nullable().optional(),
      todayBreaksUsedCount: z.number(),
      maxBreakCountPerDay: z.number().nullable().optional(),
      paidBreakMinutesAllowance: z.number(),
    })
    .passthrough()
    .nullable()
    .optional(),
});
export type MyAttendancePolicyAllowances = z.infer<typeof MyAttendancePolicyAllowancesSchema>;

export const TeamPolicyOverviewSchema = z.object({
  summary: z.object({
    totalEmployees: z.number(),
    openExceptions: z.number(),
    activeWaivers: z.number(),
  }),
  employees: z.array(
    z.object({
      employee: z.object({id: z.string(), fullName: nstr, employeeCode: nstr}),
      appliedPolicy: z.object({policyName: nstr, policyVersion: z.number().nullable().optional(), scopeType: nstr}),
      stats30d: z.object({lateDays: z.number(), openExceptions: z.number(), policyFlags: z.number()}),
      activeWaivers: z.array(z.object({id: z.string(), waiverType: z.string(), reason: z.string()})),
    }),
  ),
});
export type TeamPolicyOverview = z.infer<typeof TeamPolicyOverviewSchema>;

export function fetchMyAttendancePolicyAllowances(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<MyAttendancePolicyAllowances> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAttendancePolicyAllowances(scope.workspaceId),
    MyAttendancePolicyAllowancesSchema,
    {signal},
  );
}

export function fetchTeamPolicyOverview(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<TeamPolicyOverview> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAttendancePolicyTeamOverview(scope.workspaceId),
    TeamPolicyOverviewSchema,
    {signal},
  );
}

// ------------------------------------------------------------------ Part 04 Verification, Device Trust & Review APIs

export const CaptureChallengeSchema = z.object({
  challengeId: z.string(),
  nonce: z.string(),
  purpose: z.string(),
  livenessMode: z.string(),
  livenessPrompt: nstr,
  accessibilityFallback: z.boolean().optional(),
  expiresAt: z.string(),
  ttlSeconds: z.number(),
});
export type CaptureChallenge = z.infer<typeof CaptureChallengeSchema>;

export const SelfieUploadSchema = z.object({
  assetId: z.string(),
  originalFileName: nstr,
  mimeType: nstr,
  captureSource: nstr,
  challengeId: nstr,
  expiresAt: nstr,
});

export const TrustedDeviceSchema = z.object({
  id: z.string(),
  workspaceId: nstr,
  employeeId: nstr,
  deviceLabel: nstr,
  platform: z.string(),
  status: z.string(),
  firstSeenAt: nstr,
  lastSeenAt: nstr,
  trustExpiresAt: nstr,
  revocationReason: nstr,
  employee: z
    .object({
      id: z.string(),
      employeeCode: nstr,
      firstName: nstr,
      lastName: nstr,
      fullName: nstr,
    })
    .nullable()
    .optional(),
});
export type TrustedDevice = z.infer<typeof TrustedDeviceSchema>;
export const TrustedDeviceListSchema = z.array(TrustedDeviceSchema);

export const VerificationReviewSchema = z.object({
  id: z.string(),
  attendanceRecordId: z.string(),
  punchEventId: nstr,
  employeeId: z.string(),
  queueCategory: z.string(),
  status: z.string(),
  riskLevel: z.string(),
  riskScore: z.number(),
  riskSignals: z.array(z.string()).optional(),
  reasonCodes: z.array(z.string()).optional(),
  decisionReason: nstr,
  appealReason: nstr,
  createdAt: z.string(),
  employee: z
    .object({
      id: z.string(),
      employeeCode: nstr,
      firstName: nstr,
      lastName: nstr,
      fullName: nstr,
    })
    .nullable()
    .optional(),
  attendanceRecord: z
    .object({
      id: z.string(),
      date: z.string(),
      status: z.string(),
      verificationStatus: nstr,
    })
    .nullable()
    .optional(),
});
export type VerificationReview = z.infer<typeof VerificationReviewSchema>;
export const VerificationReviewListSchema = z.array(VerificationReviewSchema);

export const VerificationTimelineSchema = z.object({
  attendanceRecordId: z.string(),
  date: z.string(),
  verificationStatus: nstr,
  riskLevel: nstr,
  riskScore: z.number().nullable().optional(),
  riskFlags: RiskFlagsSchema,
  deviceTrustStatus: nstr,
  networkStatus: nstr,
  timeline: z.array(
    z.object({
      id: z.string(),
      eventType: z.string(),
      method: z.string(),
      workMode: z.string(),
      occurredAt: z.string(),
      geofenceStatus: nstr,
      deviceTrustStatus: nstr,
      networkStatus: nstr,
      isOffline: z.boolean().optional(),
      verificationResults: z.array(z.object({method: z.string(), status: z.string(), reason: nstr})).optional(),
    }),
  ),
  locationStamps: z.array(
    z.object({
      phase: z.string(),
      placeName: nstr,
      insidePlace: z.boolean().nullable().optional(),
      coordinatesRedacted: z.boolean().optional(),
      latitude: z.number().nullable().optional(),
      longitude: z.number().nullable().optional(),
    }),
  ),
  reviews: z.array(VerificationReviewSchema),
});
export type VerificationTimeline = z.infer<typeof VerificationTimelineSchema>;

export function issueCaptureChallenge(
  scope: ConfirmedScope,
  opts?: {purpose?: 'SELFIE' | 'LIVENESS'; accessibilityFallback?: boolean; accessibilityReason?: string},
): Promise<ScopedWriteResult<CaptureChallenge>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCaptureChallenges(scope.workspaceId), CaptureChallengeSchema, {
    method: 'POST',
    body: opts ?? {},
  });
}

export function uploadAttendanceSelfie(
  scope: ConfirmedScope,
  file: {uri?: string; blob?: Blob; name: string; type: string},
  options?: {
    challengeId?: string | undefined;
    challengeNonce?: string | undefined;
    captureSource?: 'LIVE_CAMERA' | 'GALLERY' | 'ACCESSIBILITY_FALLBACK' | undefined;
    accessibilityFallback?: boolean | undefined;
    accessibilityReason?: string | undefined;
  },
): Promise<ScopedWriteResult<z.infer<typeof SelfieUploadSchema>>> {
  const fd = new FormData();
  if (file.blob != null) {
    (fd as unknown as {append: (k: string, v: unknown, filename?: string) => void}).append('file', file.blob, file.name);
  } else if (file.uri != null) {
    fd.append('file', {uri: file.uri, name: file.name, type: file.type} as unknown as Blob);
  }
  if (options?.challengeId) {fd.append('challengeId', options.challengeId);}
  if (options?.challengeNonce) {fd.append('challengeNonce', options.challengeNonce);}
  if (options?.captureSource) {fd.append('captureSource', options.captureSource);}
  if (options?.accessibilityFallback !== undefined) {fd.append('accessibilityFallback', String(options.accessibilityFallback));}
  if (options?.accessibilityReason) {fd.append('accessibilityReason', options.accessibilityReason);}
  return scopedWrite(scope, apiPaths.workspaceAttendanceSelfie(scope.workspaceId), SelfieUploadSchema, {
    method: 'POST',
    body: fd,
  });
}

export function fetchMyTrustedDevices(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<TrustedDevice[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceMyTrustedDevices(scope.workspaceId), TrustedDeviceListSchema, {signal});
}

export function registerMyTrustedDevice(
  scope: ConfirmedScope,
  payload: {
    installationId: string;
    deviceLabel?: string | undefined;
    platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API' | undefined;
    osVersion?: string | undefined;
    replaceDeviceId?: string | undefined;
  },
): Promise<ScopedWriteResult<TrustedDevice>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceMyTrustedDevices(scope.workspaceId), TrustedDeviceSchema, {
    method: 'POST',
    body: payload,
  });
}

export function revokeMyTrustedDevice(
  scope: ConfirmedScope,
  deviceId: string,
  reason?: string,
): Promise<ScopedWriteResult<TrustedDevice>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceRevokeMyDevice(scope.workspaceId, deviceId), TrustedDeviceSchema, {
    method: 'POST',
    body: {reason: reason || 'Lost or replaced by employee'},
  });
}

export function fetchWorkspaceTrustedDevices(
  scope: ConfirmedScope,
  q?: {employeeId?: string; status?: string},
  signal?: AbortSignal,
): Promise<ApiResult<TrustedDevice[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceTrustedDevices(scope.workspaceId), TrustedDeviceListSchema, {
    signal,
    query: {employeeId: q?.employeeId, status: q?.status},
  });
}

export function decideTrustedDevice(
  scope: ConfirmedScope,
  deviceId: string,
  decision: 'APPROVE' | 'REVOKE' | 'BLOCK',
  reason?: string,
): Promise<ScopedWriteResult<TrustedDevice>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceDecideDevice(scope.workspaceId, deviceId), TrustedDeviceSchema, {
    method: 'POST',
    body: {decision, reason},
  });
}

export function fetchVerificationReviews(
  scope: ConfirmedScope,
  q?: {status?: string; queueCategory?: string; riskLevel?: string},
  signal?: AbortSignal,
): Promise<ApiResult<VerificationReview[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceVerificationReviews(scope.workspaceId), VerificationReviewListSchema, {
    signal,
    query: {status: q?.status, queueCategory: q?.queueCategory, riskLevel: q?.riskLevel},
  });
}

export function decideVerificationReview(
  scope: ConfirmedScope,
  reviewId: string,
  decision: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE',
  reason: string,
): Promise<ScopedWriteResult<VerificationReview>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceDecideReview(scope.workspaceId, reviewId), VerificationReviewSchema, {
    method: 'POST',
    body: {decision, reason},
  });
}

export function appealVerificationReview(
  scope: ConfirmedScope,
  reviewId: string,
  reason: string,
): Promise<ScopedWriteResult<VerificationReview>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceAppealReview(scope.workspaceId, reviewId), VerificationReviewSchema, {
    method: 'POST',
    body: {reason},
  });
}

export function fetchVerificationTimeline(
  scope: ConfirmedScope,
  recordId: string,
  signal?: AbortSignal,
): Promise<ApiResult<VerificationTimeline> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceVerificationTimeline(scope.workspaceId, recordId), VerificationTimelineSchema, {
    signal,
  });
}

// ------------------------------------------------------------------ pure helpers

export type TodayState =
  | {kind: 'not-checked-in'}
  | {kind: 'checked-in'; record: AttendanceRecord}
  | {kind: 'checked-out'; record: AttendanceRecord}
  | {kind: 'recorded'; record: AttendanceRecord};

/**
 * Today's state from the person's own records around today. The server keys a
 * record by the WORKSPACE's calendar day, which can differ from the device's
 * near midnight, so: an open record (checked in, not out) in the three-day
 * window is the current one; otherwise the newest record dated today or
 * tomorrow (a workspace ahead of the device) is.
 */
export function deriveTodayState(
  records: ReadonlyArray<AttendanceRecord>,
  todayKey: string,
  yesterdayKey: string,
  tomorrowKey: string = todayKey,
): TodayState {
  const sorted = [...records].sort((a, b) => (serverDayKey(b.date) ?? '').localeCompare(serverDayKey(a.date) ?? ''));
  const window = new Set([yesterdayKey, todayKey, tomorrowKey]);
  const OPEN_LIVE_STATES = new Set(['WORKING', 'ON_BREAK', 'PENDING_VERIFICATION']);
  const isOpenRecord = (r: AttendanceRecord): boolean => {
    // The server's live state is authoritative: it already rules out a check-in too old to break or check out
    // from (reported as MISSING_PUNCH), which the raw fields below would still call open (UIX-026).
    if (r.liveState != null && r.liveState !== '') {
      return OPEN_LIVE_STATES.has(r.liveState);
    }
    if (r.sessions?.some(s => s.endedAt == null)) {
      return true;
    }
    return r.checkInAt != null && r.checkOutAt == null && r.discrepancyCode !== 'MISSING_PUNCH';
  };
  const open = sorted.find(r => {
    const k = serverDayKey(r.date);
    return k != null && window.has(k) && isOpenRecord(r);
  });
  if (open != null) {
    return {kind: 'checked-in', record: open};
  }
  const today = sorted.find(r => {
    const k = serverDayKey(r.date);
    return k === todayKey || k === tomorrowKey;
  });
  if (today == null) {
    return {kind: 'not-checked-in'};
  }
  if (today.checkInAt != null && today.checkOutAt != null) {
    return {kind: 'checked-out', record: today};
  }
  if (today.checkInAt == null || today.liveState === 'MISSING_PUNCH') {
    // e.g. ON_LEAVE / HOLIDAY / ABSENT entered by an administrator, or a check-in left open too long
    return {kind: 'recorded', record: today};
  }
  return {kind: 'checked-in', record: today};
}

/** Counts by server status for a set of records (one row per person per day). */
export function countByStatus(records: ReadonlyArray<Pick<AttendanceRecord, 'status'>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of records) {
    out[r.status] = (out[r.status] ?? 0) + 1;
  }
  return out;
}

const STATUS_LABELS: Record<string, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  REMOTE: 'Remote',
  WFH: 'WFH',
  FIELD: 'Field',
  ON_DUTY: 'On duty',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  HOLIDAY: 'Holiday',
  WEEKLY_OFF: 'Weekly off',
  MISSING_PUNCH: 'Missing punch',
  PENDING_VERIFICATION: 'Pending review',
  PENDING_CORRECTION: 'Correction open',
  UPCOMING_SHIFT: 'Upcoming',
  NOT_CHECKED_IN: 'Awaiting punch',
  NOT_SCHEDULED: 'Unscheduled',
};

export function attendanceStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function attendanceStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'PRESENT':
    case 'REMOTE':
    case 'WFH':
    case 'FIELD':
    case 'ON_DUTY':
      return 'success';
    case 'LATE':
    case 'HALF_DAY':
    case 'MISSING_PUNCH':
    case 'PENDING_VERIFICATION':
    case 'PENDING_CORRECTION':
      return 'warning';
    case 'ABSENT':
      return 'danger';
    case 'ON_LEAVE':
    case 'HOLIDAY':
    case 'WEEKLY_OFF':
      return 'info';
    default:
      return 'neutral';
  }
}

/** Server 400s that mean "already done" — reconcile instead of showing a failure. */
export function isAlreadyRecorded(detail: string | undefined): boolean {
  return detail != null && /already (checked in|checked out)/i.test(detail);
}

// ------------------------------------------------------------------ Part 05 Command Center APIs

export const AttendanceCommandCapabilitiesSchema = z.object({
  experienceMode: z.enum(['EXECUTIVE', 'HR_ADMIN', 'DEPARTMENT_MANAGER', 'REPORTING_MANAGER', 'EMPLOYEE']).or(z.string()),
  canViewTeamOrOrgMetrics: z.boolean(),
  canViewLiveBoard: z.boolean(),
  canViewExceptionInbox: z.boolean(),
  canViewOrgBreakdown: z.boolean(),
  canApproveAttendance: z.boolean(),
  canResolveDiscrepancy: z.boolean(),
  canDecideVerification: z.boolean(),
  canDecideCorrection: z.boolean(),
  isSelfServiceOnly: z.boolean(),
});
export type AttendanceCommandCapabilities = z.infer<typeof AttendanceCommandCapabilitiesSchema>;

export const AttendanceCommandSummarySchema = z.object({
  totalActiveEmployees: z.number(),
  scheduledWorkforce: z.number(),
  presentEmployees: z.number(),
  presentOnTime: z.number(),
  currentlyWorking: z.number(),
  employeesOnBreak: z.number(),
  checkedOutEmployees: z.number(),
  notYetCheckedIn: z.number(),
  awaitingShiftStart: z.number(),
  lateArrivals: z.number(),
  earlyDepartures: z.number(),
  absentEmployees: z.number(),
  halfDayAttendance: z.number(),
  approvedLeave: z.number(),
  remoteAndWfhEmployees: z.number(),
  fieldEmployees: z.number(),
  onDutyEmployees: z.number(),
  missingPunches: z.number(),
  pendingVerification: z.number(),
  attendanceExceptions: z.number(),
  totalExpectedWorkingHours: z.number(),
  totalActualWorkingHours: z.number(),
  approvedOvertimeHours: z.number(),
  attendanceRate: z.number().nullable(),
  scheduleAdherence: z.number().nullable(),
  dateKey: z.string(),
  timezone: z.string(),
  serverTimestamp: z.string(),
});
export type AttendanceCommandSummary = z.infer<typeof AttendanceCommandSummarySchema>;

export const AttendanceCommandCenterOverviewSchema = z.object({
  capabilities: AttendanceCommandCapabilitiesSchema,
  summary: AttendanceCommandSummarySchema,
  liveBoardSummary: z.record(z.string(), z.number()).optional(),
  selfService: z.object({
    hasEmployeeProfile: z.boolean(),
    liveState: z.string(),
    schedule: z
      .object({
        shift: z.object({
          name: z.string(),
          startTime: z.string(),
          endTime: z.string(),
          graceMinutes: z.number(),
          expectedMinutes: z.number(),
          isOvernight: z.boolean(),
        }),
        scheduledToWork: z.boolean(),
        isHoliday: z.boolean(),
        isWeeklyOff: z.boolean(),
      })
      .nullable()
      .optional(),
    weekSummary: z
      .object({
        presentDays: z.number(),
        workMinutes: z.number(),
        workHours: z.number(),
        approvedOvertimeMinutes: z.number(),
        lateDays: z.number(),
      })
      .nullable()
      .optional(),
    upcomingHolidays: z.array(z.object({id: z.string(), name: z.string(), dateKey: z.string(), isOptional: z.boolean()})),
    tomorrowSchedule: z
      .object({
        dateKey: z.string(),
        scheduledToWork: z.boolean(),
        isHoliday: z.boolean(),
        isWeeklyOff: z.boolean(),
        holidayName: nstr,
        shift: z
          .object({
            name: z.string(),
            startTime: z.string(),
            endTime: z.string(),
            expectedMinutes: z.number().optional(),
            isOvernight: z.boolean().optional(),
          })
          .passthrough()
          .nullable()
          .optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    openExceptionsCount: z.number().optional(),
    pendingMyRequestsCount: z.number(),
    trustedDevicesCount: z.number(),
    serverTimestamp: z.string(),
    timezone: z.string(),
  }),
  governance: AttendanceGovernanceSchema.nullable().optional(),
  serverTimestamp: z.string(),
});
export type AttendanceCommandCenterOverview = z.infer<typeof AttendanceCommandCenterOverviewSchema>;

export const AttendanceLiveBoardRowSchema = z.object({
  employeeId: z.string(),
  userId: nstr,
  employeeCode: nstr,
  fullName: z.string(),
  departmentName: nstr,
  branchName: nstr,
  managerName: nstr,
  dailyStatus: z.string(),
  liveState: z.string(),
  workMode: z.string(),
  firstCheckInAt: nstr,
  latestCheckOutAt: nstr,
  activeSessionStartedAt: nstr,
  liveWorkMinutes: z.number(),
  breakDurationMinutes: z.number(),
  lateMinutes: z.number(),
  approvedOvertimeMinutes: z.number(),
  openExceptionCount: z.number(),
  verificationStatus: z.string(),
  assignedShift: z.object({
    name: z.string(),
    startTime: z.string(),
    endTime: z.string(),
  }),
});
export type AttendanceLiveBoardRow = z.infer<typeof AttendanceLiveBoardRowSchema>;

export const AttendanceLiveBoardResponseSchema = z.object({
  dateKey: z.string(),
  timezone: z.string(),
  serverTimestamp: z.string(),
  summary: z.record(z.string(), z.number()),
  items: z.array(AttendanceLiveBoardRowSchema),
  pagination: z.object({page: z.number(), pageSize: z.number(), total: z.number(), totalPages: z.number(), hasMore: z.boolean()}),
});
export type AttendanceLiveBoardResponse = z.infer<typeof AttendanceLiveBoardResponseSchema>;

export const AttendanceOrgBreakdownSchema = z.object({
  groupBy: z.enum(['DEPARTMENT', 'BRANCH', 'TEAM']).or(z.string()),
  dateKey: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      totalEmployees: z.number(),
      scheduledCount: z.number(),
      presentCount: z.number(),
      currentlyWorkingCount: z.number(),
      onBreakCount: z.number(),
      absentCount: z.number(),
      approvedLeaveCount: z.number(),
      lateArrivalsCount: z.number(),
      attendanceRate: z.number().nullable(),
      understaffedShiftsCount: z.number().nullable(),
    }),
  ),
});
export type AttendanceOrgBreakdownResponse = z.infer<typeof AttendanceOrgBreakdownSchema>;

export const AttendanceExceptionInboxSchema = z.object({
  items: z.array(
    z.object({
      exceptionKey: z.string(),
      category: z.string(),
      severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).or(z.string()),
      reason: z.string(),
      employeeId: z.string(),
      employeeName: z.string(),
      departmentName: nstr,
      dateKey: z.string(),
      ageHours: z.number(),
      recordId: nstr,
      reviewId: nstr,
      requestId: nstr,
    }),
  ),
  total: z.number(),
});
export type AttendanceExceptionInboxResponse = z.infer<typeof AttendanceExceptionInboxSchema>;

export const AttendanceEmployeeDetailSchema = z.object({
  dateKey: z.string(),
  timezone: z.string(),
  canViewRawCoordinates: z.boolean(),
  employee: z.object({
    id: z.string(),
    fullName: z.string(),
    employeeCode: nstr,
    departmentName: nstr,
    branchName: nstr,
    designation: nstr,
  }),
  schedule: z.object({
    shift: z.object({name: z.string(), startTime: z.string(), endTime: z.string()}),
  }),
  record: z
    .object({
      id: z.string(),
      status: z.string(),
      workMode: z.string().optional(),
      checkInAt: nstr,
      checkOutAt: nstr,
      workMinutes: z.number(),
      lateMinutes: z.number(),
      verificationStatus: z.string(),
    })
    .nullable(),
  recentHistory: z.array(
    z.object({
      id: z.string(),
      dateKey: z.string(),
      status: z.string(),
      workMinutes: z.number(),
    }),
  ),
});
export type AttendanceEmployeeDetail = z.infer<typeof AttendanceEmployeeDetailSchema>;

export function fetchAttendanceCommandCenterOverview(
  scope: ConfirmedScope,
  params?: {period?: string; date?: string},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCommandCenterOverview> | null> {
  const qs = new URLSearchParams();
  if (params?.period) {
    qs.set('period', params.period);
  }
  if (params?.date) {
    qs.set('date', params.date);
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterOverview(scope.workspaceId)}${q ? `?${q}` : ''}`,
    AttendanceCommandCenterOverviewSchema,
    {signal},
  );
}

export function fetchAttendanceCommandCenterLiveBoard(
  scope: ConfirmedScope,
  params?: {date?: string; liveStatus?: string; page?: number; pageSize?: number},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceLiveBoardResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.liveStatus && params.liveStatus !== 'ALL') {
    qs.set('liveStatus', params.liveStatus);
  }
  if (params?.page) {
    qs.set('page', String(params.page));
  }
  if (params?.pageSize) {
    qs.set('pageSize', String(params.pageSize));
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterLiveBoard(scope.workspaceId)}${q ? `?${q}` : ''}`,
    AttendanceLiveBoardResponseSchema,
    {signal},
  );
}

export function fetchAttendanceCommandCenterOrgBreakdown(
  scope: ConfirmedScope,
  params?: {date?: string; groupBy?: 'DEPARTMENT' | 'BRANCH' | 'TEAM'},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceOrgBreakdownResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.groupBy) {
    qs.set('groupBy', params.groupBy);
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterOrgBreakdown(scope.workspaceId)}${q ? `?${q}` : ''}`,
    AttendanceOrgBreakdownSchema,
    {signal},
  );
}

export function fetchAttendanceCommandCenterExceptions(
  scope: ConfirmedScope,
  params?: {severity?: string; pageSize?: number},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceExceptionInboxResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.severity && params.severity !== 'ALL') {
    qs.set('severity', params.severity);
  }
  if (params?.pageSize) {
    qs.set('pageSize', String(params.pageSize));
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterExceptions(scope.workspaceId)}${q ? `?${q}` : ''}`,
    AttendanceExceptionInboxSchema,
    {signal},
  );
}

export function fetchAttendanceCommandCenterEmployeeDetail(
  scope: ConfirmedScope,
  employeeId: string,
  dateKey?: string,
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceEmployeeDetail> | null> {
  const q = dateKey ? `?date=${encodeURIComponent(dateKey)}` : '';
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterEmployeeDetail(scope.workspaceId, employeeId)}${q}`,
    AttendanceEmployeeDetailSchema,
    {signal},
  );
}

export const AttendanceCommandCenterFiltersSchema = z
  .object({
    timezone: z.string().optional(),
    branches: z.array(z.object({id: z.string(), name: z.string(), timezone: nstr})).default([]),
    locations: z.array(z.object({id: z.string(), name: z.string(), kind: nstr})).default([]),
    departments: z.array(z.object({id: z.string(), name: z.string()})).default([]),
    teams: z.array(z.object({id: z.string(), name: z.string()})).default([]),
    shifts: z.array(z.object({id: z.string(), name: z.string(), code: nstr, shiftType: nstr})).default([]),
    policies: z.array(z.object({id: z.string(), name: z.string(), code: nstr})).default([]),
    workModes: z.array(z.string()).default([]),
  })
  .passthrough();
export type AttendanceCommandCenterFilters = z.infer<typeof AttendanceCommandCenterFiltersSchema>;

export const AttendanceCommandCenterRecordItemSchema = z
  .object({
    id: z.string(),
    employeeId: z.string(),
    dateKey: z.string(),
    status: z.string(),
    workMode: nstr,
    checkInAt: nstr,
    checkOutAt: nstr,
    workMinutes: z.number().default(0),
    lateMinutes: z.number().default(0),
    earlyLeaveMinutes: z.number().default(0),
    overtimeMinutes: z.number().default(0),
    approvedOvertimeMinutes: z.number().default(0),
    verificationStatus: nstr,
    policyName: nstr,
    breakSessionCount: z.number().default(0),
    employee: z
      .object({
        id: z.string(),
        employeeCode: nstr,
        fullName: z.string(),
        designation: nstr,
        workMode: nstr,
        department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
        branch: z.object({id: z.string(), name: z.string()}).nullable().optional(),
        team: z.object({id: z.string(), name: z.string()}).nullable().optional(),
      })
      .nullable()
      .optional(),
  })
  .passthrough();
export type AttendanceCommandCenterRecordItem = z.infer<typeof AttendanceCommandCenterRecordItemSchema>;

export const AttendanceCommandCenterRecordsResponseSchema = z
  .object({
    items: z.array(AttendanceCommandCenterRecordItemSchema).default([]),
    pagination: z.object({
      page: z.number(),
      pageSize: z.number(),
      total: z.number(),
      totalPages: z.number(),
      hasMore: z.boolean(),
    }),
    serverTimestamp: z.string(),
  })
  .passthrough();
export type AttendanceCommandCenterRecordsResponse = z.infer<typeof AttendanceCommandCenterRecordsResponseSchema>;

export function fetchAttendanceCommandCenterFilters(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCommandCenterFilters> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAttendanceCommandCenterFilters(scope.workspaceId),
    AttendanceCommandCenterFiltersSchema,
    {signal},
  );
}

export function fetchAttendanceCommandCenterRecords(
  scope: ConfirmedScope,
  params?: {
    date?: string | undefined;
    period?: string | undefined;
    search?: string | undefined;
    branchId?: string | undefined;
    departmentId?: string | undefined;
    teamId?: string | undefined;
    shiftId?: string | undefined;
    workMode?: string | undefined;
    status?: string | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  },
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCommandCenterRecordsResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.date) qs.set('date', params.date);
  if (params?.period) qs.set('period', params.period);
  if (params?.search) qs.set('search', params.search);
  if (params?.branchId) qs.set('branchId', params.branchId);
  if (params?.departmentId) qs.set('departmentId', params.departmentId);
  if (params?.teamId) qs.set('teamId', params.teamId);
  if (params?.shiftId) qs.set('shiftId', params.shiftId);
  if (params?.workMode) qs.set('workMode', params.workMode);
  if (params?.status) qs.set('status', params.status);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCommandCenterRecords(scope.workspaceId)}${q ? `?${q}` : ''}`,
    AttendanceCommandCenterRecordsResponseSchema,
    {signal},
  );
}

// ------------------------------------------------------------------ Part 06 Attendance Calendar, Timeline & Matrix APIs

export const CalendarDayCellSchema = z.object({
  dateKey: z.string(),
  dayOfMonth: z.number(),
  isoWeekday: z.number(),
  employeeId: z.string(),
  recordId: nstr,
  dataOrigin: z.string(),
  isFuture: z.boolean(),
  isToday: z.boolean(),
  isPast: z.boolean(),
  primaryStatus: z.string(),
  persistedStatus: nstr,
  liveState: nstr,
  workMode: nstr,
  scheduledToWork: z.boolean(),
  isHoliday: z.boolean(),
  holidayName: nstr,
  isWeeklyOff: z.boolean(),
  leave: z.object({
    hasLeave: z.boolean(),
    hasApprovedLeave: z.boolean(),
    hasPendingLeave: z.boolean(),
    status: nstr,
    durationMode: nstr,
    leaveType: nstr,
    isPaid: z.boolean(),
    halfDaySlot: nstr,
    startTime: nstr,
    endTime: nstr,
    totalDays: z.number(),
    totalHours: z.number().nullable().optional(),
  }),
  shift: z.object({
    id: nstr,
    name: z.string(),
    shiftType: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    isOvernight: z.boolean(),
    version: z.number().nullable().optional(),
    hasSplitSegments: z.boolean(),
  }),
  policy: z.object({
    policyId: nstr,
    policyName: nstr,
    versionNumber: z.number().nullable().optional(),
  }),
  hours: z.object({
    expectedMinutes: z.number(),
    grossMinutes: z.number(),
    workMinutes: z.number(),
    paidBreakMinutes: z.number(),
    unpaidBreakMinutes: z.number(),
    rawOvertimeMinutes: z.number(),
    approvedOvertimeMinutes: z.number(),
    undertimeMinutes: z.number(),
    lateMinutes: z.number(),
    earlyDepartureMinutes: z.number(),
  }),
  punches: z.object({
    firstCheckInAt: nstr,
    lastCheckOutAt: nstr,
    rawCheckInAt: nstr,
    rawCheckOutAt: nstr,
    sessionCount: z.number(),
    captureSource: nstr,
    captureMethod: nstr,
  }),
  verification: z.object({
    status: nstr,
    riskLevel: nstr,
    riskScore: z.number().nullable().optional(),
    pendingReviewsCount: z.number(),
    hasIssue: z.boolean(),
  }),
  correction: z.object({
    hasPending: z.boolean(),
    hasApproved: z.boolean(),
    latestRequestId: nstr,
    latestStatus: nstr,
    category: nstr,
  }),
  discrepancy: z.object({
    code: nstr,
    status: nstr,
  }),
  payroll: z.object({
    periodKey: z.string(),
    periodStatus: z.string(),
    isLocked: z.boolean(),
    payableUnits: z.number(),
    hasRetroAdjustment: z.boolean(),
  }),
  indicators: z.record(z.string(), z.boolean()),
});
export type CalendarDayCell = z.infer<typeof CalendarDayCellSchema>;

export const CalendarPeriodSummarySchema = z.object({
  fromKey: z.string(),
  toKey: z.string(),
  calendarDays: z.number(),
  scheduledWorkingDays: z.number(),
  presentDays: z.number(),
  halfDays: z.number(),
  absentDays: z.number(),
  paidLeaveDays: z.number(),
  unpaidLeaveDays: z.number(),
  holidayDays: z.number(),
  weeklyOffDays: z.number(),
  notScheduledDays: z.number(),
  upcomingDays: z.number(),
  remoteAndFieldDays: z.number(),
  onDutyDays: z.number(),
  lateOccurrences: z.number(),
  earlyDepartureOccurrences: z.number(),
  missingPunchCount: z.number(),
  openExceptionsCount: z.number(),
  pendingCorrectionCount: z.number(),
  pendingVerificationCount: z.number(),
  totalExpectedMinutes: z.number(),
  totalActualMinutes: z.number(),
  totalGrossMinutes: z.number(),
  totalPaidBreakMinutes: z.number(),
  totalUnpaidBreakMinutes: z.number(),
  totalRawOvertimeMinutes: z.number(),
  totalApprovedOvertimeMinutes: z.number(),
  totalUndertimeMinutes: z.number(),
  payableUnits: z.number(),
  attendanceRate: z.number().nullable(),
  onTimeRate: z.number().nullable(),
});
export type CalendarPeriodSummary = z.infer<typeof CalendarPeriodSummarySchema>;

export const AttendanceCalendarEmployeeSchema = z.object({
  view: z.string(),
  displayMode: z.string(),
  range: z.object({
    fromKey: z.string(),
    toKey: z.string(),
    anchorDateKey: z.string(),
    todayKey: z.string(),
    year: z.number(),
    month: z.number(),
    daysCount: z.number(),
  }),
  timezone: z.string(),
  capabilities: AttendanceCommandCapabilitiesSchema,
  hrmsAvailable: z.boolean(),
  employee: z.object({
    id: z.string(),
    employeeCode: nstr,
    fullName: z.string(),
    departmentName: nstr,
    branchName: nstr,
    workMode: nstr,
  }),
  cells: z.array(CalendarDayCellSchema),
  matchingDateKeys: z.array(z.string()),
  summary: CalendarPeriodSummarySchema,
  serverTimestamp: z.string(),
});
export type AttendanceCalendarEmployeeResponse = z.infer<typeof AttendanceCalendarEmployeeSchema>;

export const AttendanceCalendarMatrixSchema = z.object({
  view: z.string(),
  displayMode: z.string(),
  matrixGroupBy: z.string(),
  density: z.string(),
  range: z.object({
    fromKey: z.string(),
    toKey: z.string(),
    dateKeys: z.array(z.string()),
    todayKey: z.string(),
    year: z.number(),
    month: z.number(),
  }),
  capabilities: AttendanceCommandCapabilitiesSchema,
  pagination: z.object({page: z.number(), pageSize: z.number(), total: z.number(), totalPages: z.number()}),
  rows: z.array(
    z.object({
      employee: z.object({
        id: z.string(),
        employeeCode: nstr,
        fullName: z.string(),
        departmentName: nstr,
        branchName: nstr,
      }),
      groupLabel: nstr,
      cells: z.array(CalendarDayCellSchema),
      summary: CalendarPeriodSummarySchema,
    }),
  ),
  workforceSummary: z.object({
    totalEmployeesInPage: z.number(),
    totalPresentDays: z.number(),
    totalAbsentDays: z.number(),
    totalLeaveDays: z.number(),
    totalLateOccurrences: z.number(),
    totalOpenExceptions: z.number(),
    totalPayableUnits: z.number(),
  }),
});
export type AttendanceCalendarMatrixResponse = z.infer<typeof AttendanceCalendarMatrixSchema>;

export const DailyTimelineEntrySchema = z.object({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  startAt: nstr,
  endAt: nstr,
  rawStartAt: nstr,
  rawEndAt: nstr,
  durationMinutes: z.number(),
  source: nstr,
  method: nstr,
  workMode: nstr,
  status: nstr,
  crossesMidnight: z.boolean(),
});

export const AttendanceCalendarDayDetailSchema = AttendanceEmployeeDetailSchema.extend({
  calendarCell: CalendarDayCellSchema,
  timeline: z.array(DailyTimelineEntrySchema),
  crossesMidnight: z.boolean(),
  offlinePendingCount: z.number().optional(),
  punchEvents: z.array(z.record(z.unknown())).optional(),
  locationStamps: z.array(z.record(z.unknown())).optional(),
  sessions: z.array(AttendanceSessionSchema).optional(),
  payrollPeriod: z.record(z.string(), z.any()).nullable().optional(),
  correctionPolicy: z.object({
    regularizationSubmissionWindowDays: z.number().nullable().optional(),
    maxRegularizationRequestsPerMonth: z.number().nullable().optional(),
    usedThisMonth: z.number(),
    regularizationRequireEvidence: z.boolean(),
    hasPendingCorrection: z.boolean(),
  }),
  contextualActions: z.object({
    canApproveRecord: z.boolean(),
    canResolveDiscrepancy: z.boolean(),
    canReviewVerification: z.boolean(),
    canRequestCorrection: z.boolean(),
    isPeriodLocked: z.boolean(),
  }),
}).passthrough();
export type AttendanceCalendarDayDetailResponse = z.infer<typeof AttendanceCalendarDayDetailSchema>;

export const AttendanceCorrectionItemSchema = z.object({
  id: z.string(),
  employeeId: z.string(),
  requestType: z.string().optional(),
  status: z.string(),
  targetDate: nstr,
  requestedCheckInAt: nstr,
  requestedCheckOutAt: nstr,
  workMode: nstr,
  reason: nstr,
  payload: z.any().optional(),
  createdAt: z.string(),
});
export type AttendanceCorrectionItem = z.infer<typeof AttendanceCorrectionItemSchema>;
export const AttendanceCorrectionListSchema = z.array(AttendanceCorrectionItemSchema);

export function fetchAttendanceCalendarEmployee(
  scope: ConfirmedScope,
  params?: {
    view?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM' | undefined;
    displayMode?: string | undefined;
    year?: number | undefined;
    month?: number | undefined;
    date?: string | undefined;
    employeeId?: string | undefined;
    status?: string | undefined;
    hasExceptions?: boolean | undefined;
  },
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCalendarEmployeeResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.view) {
    qs.set('view', params.view);
  }
  if (params?.displayMode) {
    qs.set('displayMode', params.displayMode);
  }
  if (params?.year) {
    qs.set('year', String(params.year));
  }
  if (params?.month) {
    qs.set('month', String(params.month));
  }
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.employeeId) {
    qs.set('employeeId', params.employeeId);
  }
  if (params?.status && params.status !== 'ALL') {
    qs.set('status', params.status);
  }
  if (params?.hasExceptions) {
    qs.set('hasExceptions', 'true');
  }
  const q = qs.toString();
  return scopedRead(scope, `${apiPaths.workspaceAttendanceCalendarEmployee(scope.workspaceId)}${q ? `?${q}` : ''}`, AttendanceCalendarEmployeeSchema, {
    signal,
  });
}

export function fetchAttendanceCalendarMatrix(
  scope: ConfirmedScope,
  params?: {
    year?: number | undefined;
    month?: number | undefined;
    date?: string | undefined;
    departmentId?: string | undefined;
    status?: string | undefined;
    hasExceptions?: boolean | undefined;
    page?: number | undefined;
    pageSize?: number | undefined;
  },
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCalendarMatrixResponse> | null> {
  const qs = new URLSearchParams();
  qs.set('view', 'MONTHLY');
  if (params?.year) {
    qs.set('year', String(params.year));
  }
  if (params?.month) {
    qs.set('month', String(params.month));
  }
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.departmentId) {
    qs.set('departmentId', params.departmentId);
  }
  if (params?.status && params.status !== 'ALL') {
    qs.set('status', params.status);
  }
  if (params?.hasExceptions) {
    qs.set('hasExceptions', 'true');
  }
  if (params?.page) {
    qs.set('page', String(params.page));
  }
  if (params?.pageSize) {
    qs.set('pageSize', String(params.pageSize));
  }
  const q = qs.toString();
  return scopedRead(scope, `${apiPaths.workspaceAttendanceCalendarMatrix(scope.workspaceId)}${q ? `?${q}` : ''}`, AttendanceCalendarMatrixSchema, {
    signal,
  });
}

export function fetchAttendanceCalendarDayDetail(
  scope: ConfirmedScope,
  params: {employeeId?: string | undefined; date: string},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCalendarDayDetailResponse> | null> {
  const qs = new URLSearchParams({date: params.date});
  if (params.employeeId) {
    qs.set('employeeId', params.employeeId);
  }
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceCalendarDayDetail(scope.workspaceId)}?${qs.toString()}`,
    AttendanceCalendarDayDetailSchema,
    {signal},
  );
}

export function fetchAttendanceCorrections(
  scope: ConfirmedScope,
  params?: {status?: string | undefined; employeeId?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceCorrectionItem[]> | null> {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== 'ALL') {
    qs.set('status', params.status);
  }
  if (params?.employeeId) {
    qs.set('employeeId', params.employeeId);
  }
  const q = qs.toString();
  return scopedRead(scope, `${apiPaths.workspaceAttendanceCorrections(scope.workspaceId)}${q ? `?${q}` : ''}`, AttendanceCorrectionListSchema, {
    signal,
  });
}

export function submitAttendanceCorrection(
  scope: ConfirmedScope,
  payload: {
    targetDate: string;
    correctionCategory?: string | undefined;
    requestedCheckInAt?: string | undefined;
    requestedCheckOutAt?: string | undefined;
    workMode?: string | undefined;
    reason: string;
    proofUrl?: string | undefined;
    employeeId?: string | undefined;
  },
): Promise<ScopedWriteResult<AttendanceCorrectionItem>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCorrections(scope.workspaceId), AttendanceCorrectionItemSchema, {
    method: 'POST',
    body: payload,
  });
}

export function buildCalendarMonthGrid<T extends {isoWeekday: number; dateKey: string}>(cells: ReadonlyArray<T>): Array<T | null> {
  if (cells.length === 0) {
    return [];
  }
  const lead = Math.max(0, Math.min(6, (cells[0]?.isoWeekday ?? 1) - 1));
  const padded: Array<T | null> = [...Array.from({length: lead}, () => null), ...cells];
  const remainder = padded.length % 7;
  if (remainder !== 0) {
    for (let i = 0; i < 7 - remainder; i += 1) {
      padded.push(null);
    }
  }
  return padded;
}

// ======================== PART 07: WORKFORCE OPERATIONS & UNIFIED APPROVALS ========================

export const MobileUnifiedApprovalItemSchema = z.object({
  id: z.string(),
  entityKind: z.string(),
  requestType: z.string(),
  title: z.string(),
  status: z.string(),
  targetDate: nstr,
  reason: nstr,
  disputeCategory: nstr,
  isOverdue: z.boolean().optional(),
  escalationCount: z.number().optional(),
  canAct: z.boolean().optional(),
  beforeSnapshot: z.record(z.unknown()).nullable().optional(),
  afterSnapshot: z.record(z.unknown()).nullable().optional(),
  employee: z
    .object({
      id: z.string(),
      fullName: z.string(),
      employeeCode: z.string(),
    })
    .nullable()
    .optional(),
});
export type MobileUnifiedApprovalItem = z.infer<typeof MobileUnifiedApprovalItemSchema>;

export const MobileUnifiedApprovalsResponseSchema = z.object({
  tab: z.string(),
  count: z.number(),
  items: z.array(MobileUnifiedApprovalItemSchema),
});
export type MobileUnifiedApprovalsResponse = z.infer<typeof MobileUnifiedApprovalsResponseSchema>;

export const MobileUnifiedApprovalDetailSchema = z.object({
  request: z.record(z.unknown()),
  comments: z.array(z.record(z.unknown())).optional(),
  comparison: z
    .object({
      savedBefore: z.record(z.unknown()).nullable().optional(),
      savedAfter: z.record(z.unknown()).nullable().optional(),
      livePreview: z.record(z.unknown()).nullable().optional(),
    })
    .optional(),
  staleState: z
    .object({
      isStale: z.boolean(),
    })
    .optional(),
  actionsAllowed: z
    .object({
      canApprove: z.boolean().optional(),
      canReject: z.boolean().optional(),
      canRequestChanges: z.boolean().optional(),
      canResubmit: z.boolean().optional(),
      selfApprovalBlocked: z.boolean().optional(),
    })
    .optional(),
});
export type MobileUnifiedApprovalDetail = z.infer<typeof MobileUnifiedApprovalDetailSchema>;

export const MobileSupervisorRosterSchema = z.object({
  dateKey: z.string(),
  crew: z.array(
    z.object({
      id: z.string(),
      userId: nstr,
      employeeCode: z.string(),
      fullName: z.string(),
      workMode: nstr,
      isAccountless: z.boolean(),
      attendance: z
        .object({
          recordId: z.string(),
          status: z.string(),
          workMode: z.string(),
          checkInAt: nstr,
          checkOutAt: nstr,
          workMinutes: z.number(),
          onBreak: z.boolean(),
        })
        .nullable()
        .optional(),
    }),
  ),
});
export type MobileSupervisorRoster = z.infer<typeof MobileSupervisorRosterSchema>;

export const MobileMissingPunchQueueSchema = z.object({
  from: z.string(),
  to: z.string(),
  timezone: z.string().optional(),
  items: z.array(
    z.object({
      recordId: z.string(),
      employeeId: z.string(),
      employeeCode: z.string(),
      fullName: z.string(),
      isAccountless: z.boolean(),
      dateKey: z.string(),
      checkInAt: nstr,
      checkOutAt: nstr,
      timezone: z.string().optional(),
      pendingRequestStatus: nstr,
      suggestion: z.object({
        isSuggestionOnly: z.boolean(),
        category: z.string(),
        suggestedCheckInAt: nstr,
        suggestedCheckOutAt: nstr,
        basis: z.string(),
      }),
    }),
  ),
});
export type MobileMissingPunchQueue = z.infer<typeof MobileMissingPunchQueueSchema>;

const GenericOpsWriteSchema = z.record(z.unknown());

export function fetchUnifiedAttendanceApprovals(
  scope: ConfirmedScope,
  params?: {tab?: string | undefined; requestType?: string | undefined; search?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileUnifiedApprovalsResponse> | null> {
  const qs = new URLSearchParams();
  if (params?.tab) {
    qs.set('tab', params.tab);
  }
  if (params?.requestType) {
    qs.set('requestType', params.requestType);
  }
  if (params?.search) {
    qs.set('search', params.search);
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceUnifiedApprovals(scope.workspaceId)}${q ? `?${q}` : ''}`,
    MobileUnifiedApprovalsResponseSchema,
    {signal},
  );
}

export function fetchUnifiedAttendanceApprovalDetail(
  scope: ConfirmedScope,
  requestId: string,
  signal?: AbortSignal,
): Promise<ApiResult<MobileUnifiedApprovalDetail> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAttendanceUnifiedApprovalDetail(scope.workspaceId, requestId),
    MobileUnifiedApprovalDetailSchema,
    {signal},
  );
}

export function decideUnifiedAttendanceApproval(
  scope: ConfirmedScope,
  requestId: string,
  payload: {decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF'; comment?: string | undefined; entityKind?: string | undefined},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceUnifiedApprovalDecide(scope.workspaceId, requestId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function resubmitUnifiedAttendanceApproval(
  scope: ConfirmedScope,
  requestId: string,
  payload: {
    remarks?: string | undefined;
    requestedCheckInAt?: string | undefined;
    requestedCheckOutAt?: string | undefined;
    requestedWorkMode?: string | undefined;
    evidenceUrls?: string[] | undefined;
    attachmentAssetId?: string | undefined;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceUnifiedApprovalResubmit(scope.workspaceId, requestId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function withdrawUnifiedAttendanceApproval(
  scope: ConfirmedScope,
  requestId: string,
  reason?: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceUnifiedApprovalWithdraw(scope.workspaceId, requestId), GenericOpsWriteSchema, {
    method: 'POST',
    body: reason ? {reason} : {},
  });
}

export function addUnifiedApprovalComment(
  scope: ConfirmedScope,
  requestId: string,
  payload: {comment: string; evidenceUrls?: string[] | undefined; attachmentAssetId?: string | undefined},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceUnifiedApprovalComments(scope.workspaceId, requestId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function submitAttendanceDispute(
  scope: ConfirmedScope,
  payload: {
    date: string;
    disputeCategory: string;
    requestedCheckInAt?: string | undefined;
    requestedCheckOutAt?: string | undefined;
    reason: string;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceSubmitDispute(scope.workspaceId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function fetchSupervisorCrewRoster(
  scope: ConfirmedScope,
  params?: {date?: string | undefined; branchId?: string | undefined; departmentId?: string | undefined; teamId?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileSupervisorRoster> | null> {
  const qs = new URLSearchParams();
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.branchId) {
    qs.set('branchId', params.branchId);
  }
  if (params?.departmentId) {
    qs.set('departmentId', params.departmentId);
  }
  if (params?.teamId) {
    qs.set('teamId', params.teamId);
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceSupervisorRoster(scope.workspaceId)}${q ? `?${q}` : ''}`,
    MobileSupervisorRosterSchema,
    {signal},
  );
}

export function markSupervisorCrew(
  scope: ConfirmedScope,
  payload: {
    employeeIds: string[];
    date: string;
    action: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END' | 'MARK_STATUS';
    occurredAt?: string | undefined;
    status?: string | undefined;
    workMode?: string | undefined;
    isPaidBreak?: boolean | undefined;
    breakCategory?: string | undefined;
    reason: string;
    submitForApproval?: boolean | undefined;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceSupervisorMark(scope.workspaceId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function fetchMissingPunchQueueMobile(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<MobileMissingPunchQueue> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendanceMissingPunchQueue(scope.workspaceId), MobileMissingPunchQueueSchema, {signal});
}

export function resolveMissingPunchMobile(
  scope: ConfirmedScope,
  recordId: string,
  payload: {action: 'APPLY_FIX' | 'REQUEST_CLARIFICATION' | 'SUBMIT_REGULARIZATION';
    checkInAt?: string | undefined;
    checkOutAt?: string | undefined;
    note: string;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceResolveMissingPunch(scope.workspaceId, recordId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

// ---------------------------------------------------------------------------
// Attendance 3.0 Part 09: Field Workforce & Location Attendance
// ---------------------------------------------------------------------------

export const FieldOverviewSchema = z.object({
  dateRange: z.object({
    fromKey: z.string(),
    toKey: z.string(),
    focusKey: z.string(),
    timezone: z.string(),
  }),
  locationIntelligence: z.object({
    moduleActive: z.boolean(),
    canViewLive: z.boolean(),
    canViewHistory: z.boolean(),
    reason: nstr,
  }),
  totals: z.object({
    scopedEmployees: z.number(),
    activeLocationsCount: z.number(),
    pendingTempAuthorizations: z.number(),
    openGapReports: z.number(),
    officeMinutes: z.number(),
    fieldWorkMinutes: z.number(),
    travelMinutes: z.number(),
    waitingMinutes: z.number(),
    unclassifiedFieldMinutes: z.number(),
    visitStats: z.object({
      totalPlanned: z.number(),
      completed: z.number(),
      checkedIn: z.number(),
      inTransit: z.number(),
      missed: z.number(),
    }),
  }),
});

export type MobileFieldOverview = z.infer<typeof FieldOverviewSchema>;

export const FieldBoardRowSchema = z.object({
  employeeId: z.string(),
  userId: nstr,
  employeeCode: z.string().nullable().optional(),
  fullName: z.string(),
  workMode: z.string(),
  availabilityState: z.string(),
  activeSessionType: nstr,
  activeLocationName: nstr,
  fieldWorkMinutes: z.number().default(0),
  travelMinutes: z.number().default(0),
  officeMinutes: z.number().default(0),
  waitingMinutes: z.number().default(0),
  activeVisit: z
    .object({
      id: z.string(),
      title: z.string(),
      status: z.string(),
      clientName: nstr,
      projectName: nstr,
      taskTitle: nstr,
    })
    .nullable()
    .optional(),
  locationVisibility: z.string(),
  liveLocation: z
    .object({
      latitude: z.number(),
      longitude: z.number(),
      accuracyMeters: z.number(),
      recordedAt: z.string(),
    })
    .nullable()
    .optional(),
});

export const FieldAvailabilityBoardSchema = z.object({
  dateKey: z.string(),
  timezone: z.string(),
  locationIntelligence: z.object({
    moduleActive: z.boolean(),
    canViewLive: z.boolean(),
  }),
  rows: z.array(FieldBoardRowSchema),
});

export type MobileFieldBoard = z.infer<typeof FieldAvailabilityBoardSchema>;

export const FieldClientVisitSchema = z.object({
  id: z.string(),
  title: z.string(),
  purpose: nstr,
  status: z.string(),
  plannedArrivalAt: z.string(),
  expectedDurationMinutes: z.number().default(60),
  outcome: nstr,
  notes: nstr,
  checkInInsideGeofence: z.boolean().nullable().optional(),
  location: z.object({id: z.string(), name: z.string(), kind: z.string()}).nullable().optional(),
  client: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  project: z.object({id: z.string(), name: z.string()}).nullable().optional(),
  task: z.object({id: z.string(), title: z.string(), taskKey: z.string()}).nullable().optional(),
});

export type MobileFieldVisit = z.infer<typeof FieldClientVisitSchema>;

export const FieldClientVisitListSchema = z.array(FieldClientVisitSchema);

export const FieldLocationAuthorizationSchema = z.object({
  id: z.string(),
  label: z.string(),
  authorizationType: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  radiusMeters: z.number(),
  validFrom: z.string(),
  validTo: z.string(),
  status: z.string(),
  reason: nstr,
  employee: z.object({id: z.string(), fullName: z.string(), employeeCode: nstr}).nullable().optional(),
});

export type MobileFieldAuthorization = z.infer<typeof FieldLocationAuthorizationSchema>;

export const FieldLocationAuthorizationListSchema = z.array(FieldLocationAuthorizationSchema);

export function fetchFieldOverviewMobile(
  scope: ConfirmedScope,
  params?: {date?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldOverview> | null> {
  const qs = params?.date ? `?date=${encodeURIComponent(params.date)}` : '';
  return scopedRead(scope, `${apiPaths.workspaceAttendanceFieldOverview(scope.workspaceId)}${qs}`, FieldOverviewSchema, {
    signal,
  });
}

export function fetchFieldBoardMobile(
  scope: ConfirmedScope,
  params?: {date?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldBoard> | null> {
  const qs = params?.date ? `?date=${encodeURIComponent(params.date)}` : '';
  return scopedRead(scope, `${apiPaths.workspaceAttendanceFieldBoard(scope.workspaceId)}${qs}`, FieldAvailabilityBoardSchema, {
    signal,
  });
}

export function fetchFieldVisitsMobile(
  scope: ConfirmedScope,
  params?: {date?: string | undefined; from?: string | undefined; to?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldVisit[]> | null> {
  const qs = new URLSearchParams();
  if (params?.date) {
    qs.set('date', params.date);
  }
  if (params?.from) {
    qs.set('from', params.from);
  }
  if (params?.to) {
    qs.set('to', params.to);
  }
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceFieldVisits(scope.workspaceId)}${q ? `?${q}` : ''}`,
    FieldClientVisitListSchema,
    {signal},
  );
}

export function transitionFieldVisitMobile(
  scope: ConfirmedScope,
  visitId: string,
  action: 'START_TRAVEL' | 'CHECK_IN' | 'COMPLETE',
  payload?: {
    latitude?: number | undefined;
    longitude?: number | undefined;
    accuracyMeters?: number | undefined;
    outcome?: string | undefined;
    notes?: string | undefined;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  const path =
    action === 'START_TRAVEL'
      ? apiPaths.workspaceAttendanceFieldVisitStartTravel(scope.workspaceId, visitId)
      : action === 'CHECK_IN'
        ? apiPaths.workspaceAttendanceFieldVisitCheckIn(scope.workspaceId, visitId)
        : apiPaths.workspaceAttendanceFieldVisitComplete(scope.workspaceId, visitId);
  return scopedWrite(scope, path, GenericOpsWriteSchema, {
    method: 'POST',
    body: payload ?? {},
  });
}

export function fetchFieldAuthorizationsMobile(
  scope: ConfirmedScope,
  params?: {status?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldAuthorization[]> | null> {
  const qs = params?.status ? `?status=${encodeURIComponent(params.status)}` : '';
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceFieldAuthorizations(scope.workspaceId)}${qs}`,
    FieldLocationAuthorizationListSchema,
    {signal},
  );
}

export function requestFieldAuthorizationMobile(
  scope: ConfirmedScope,
  payload: {
    label: string;
    latitude: number;
    longitude: number;
    radiusMeters?: number | undefined;
    validFrom: string;
    validTo: string;
    reason?: string | undefined;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceFieldAuthorizations(scope.workspaceId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function decideFieldAuthorizationMobile(
  scope: ConfirmedScope,
  authorizationId: string,
  decision: 'APPROVE' | 'REJECT',
  comment?: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceAttendanceFieldAuthorizationDecide(scope.workspaceId, authorizationId),
    GenericOpsWriteSchema,
    {method: 'POST', body: {decision, comment}},
  );
}

export function switchWorkModeMobile(
  scope: ConfirmedScope,
  payload: {
    targetMode: 'OFFICE' | 'FIELD' | 'TRAVEL' | 'WAITING' | 'REMOTE';
    fieldVisitId?: string | undefined;
    notes?: string | undefined;
    latitude?: number | undefined;
    longitude?: number | undefined;
    accuracyMeters?: number | undefined;
  },
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceFieldSwitchWorkMode(scope.workspaceId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export function submitWorkModeCorrectionMobile(
  scope: ConfirmedScope,
  payload: {date: string; requestedWorkMode: 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD'; reason: string},
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceFieldWorkModeRequests(scope.workspaceId), GenericOpsWriteSchema, {
    method: 'POST',
    body: payload,
  });
}

export const FieldLocationSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
    status: z.string().default('ACTIVE'),
    address: nstr,
    shape: nstr,
    latitude: z.number().nullable().optional(),
    longitude: z.number().nullable().optional(),
    radiusMeters: z.number().default(150),
    geofenceEnabled: z.boolean().default(true),
    isTemporary: z.boolean().default(false),
    isRemoteAuthorized: z.boolean().default(false),
  })
  .passthrough();
export type MobileFieldLocation = z.infer<typeof FieldLocationSchema>;

export function fetchFieldLocationsMobile(
  scope: ConfirmedScope,
  params?: {status?: string | undefined; search?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldLocation[]> | null> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.search) qs.set('search', params.search);
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceFieldLocations(scope.workspaceId)}${q ? `?${q}` : ''}`,
    z.array(FieldLocationSchema),
    {signal},
  );
}

export const FieldTimelineSchema = z
  .object({
    employee: z.object({id: z.string(), fullName: z.string(), employeeCode: nstr, workMode: nstr}),
    dateRange: z.object({fromKey: z.string(), toKey: z.string(), timezone: z.string()}),
    locationIntelligence: z
      .object({
        moduleActive: z.boolean(),
        canViewLive: z.boolean().optional(),
        canViewHistory: z.boolean().optional(),
        routeHistoryIncluded: z.boolean().optional(),
        note: nstr,
      })
      .passthrough(),
    attendanceRecords: z.array(z.record(z.unknown())).default([]),
    confirmedWorkVisits: z.array(z.record(z.unknown())).default([]),
    detectedPlaceVisits: z.array(z.record(z.unknown())).default([]),
    gapReports: z.array(z.record(z.unknown())).default([]),
  })
  .passthrough();
export type MobileFieldTimeline = z.infer<typeof FieldTimelineSchema>;

export function fetchFieldTimelineMobile(
  scope: ConfirmedScope,
  employeeId: string,
  params?: {date?: string | undefined; from?: string | undefined; to?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<MobileFieldTimeline> | null> {
  const qs = new URLSearchParams();
  if (params?.date) qs.set('date', params.date);
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  const q = qs.toString();
  return scopedRead(
    scope,
    `${apiPaths.workspaceAttendanceFieldTimeline(scope.workspaceId, employeeId)}${q ? `?${q}` : ''}`,
    FieldTimelineSchema,
    {signal},
  );
}

export function supervisorVerifyFieldVisitMobile(
  scope: ConfirmedScope,
  visitId: string,
): Promise<ScopedWriteResult<Record<string, unknown>>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceAttendanceFieldVisitSupervisorVerify(scope.workspaceId, visitId),
    GenericOpsWriteSchema,
    {method: 'POST', body: {}},
  );
}
