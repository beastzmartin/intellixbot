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
});

export const AttendanceRecordSchema = z.object({
  id: z.string(),
  userId: nstr,
  date: z.string(),
  status: z.string(),
  workMode: nstr,
  checkInAt: nstr,
  checkOutAt: nstr,
  workMinutes: z.number().nullable().optional(),
  expectedMinutes: z.number().nullable().optional(),
  breakMinutes: z.number().nullable().optional(),
  paidBreakMinutes: z.number().nullable().optional(),
  unpaidBreakMinutes: z.number().nullable().optional(),
  lateMinutes: z.number().nullable().optional(),
  undertimeMinutes: z.number().nullable().optional(),
  overtimeMinutes: z.number().nullable().optional(),
  payableUnits: z.number().nullable().optional(),
  verificationStatus: nstr,
  qrVerified: z.boolean().optional(),
  offlineSynced: z.boolean().optional(),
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
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  readonly accuracyMeters?: number | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly clientEventId?: string | undefined;
  readonly notes?: string | undefined;
}

/** Check-in/out answers include `employee` but not `user`; the same schema covers both. */
export function checkIn(scope: ConfirmedScope, opts?: PunchRequestOptions): Promise<ScopedWriteResult<AttendanceRecord>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCheckIn(scope.workspaceId), AttendanceRecordSchema, {
    method: 'POST',
    body: opts ?? {},
  });
}

export function checkOut(scope: ConfirmedScope, opts?: PunchRequestOptions): Promise<ScopedWriteResult<AttendanceRecord>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCheckOut(scope.workspaceId), AttendanceRecordSchema, {
    method: 'POST',
    body: opts ?? {},
  });
}

export const OfflineSyncResponseSchema = z.object({
  total: z.number(),
  syncedCount: z.number(),
  conflictCount: z.number(),
  outcomes: z.array(
    z.object({
      idempotencyKey: z.string(),
      eventType: z.string(),
      outcome: z.enum(['SYNCED', 'DUPLICATE_IDEMPOTENT', 'CONFLICT', 'REJECTED']),
      code: z.string().optional(),
      message: z.string().optional(),
      dateKey: z.string().optional(),
    }),
  ),
});

export interface OfflineSyncEventInput {
  readonly eventType: 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';
  readonly occurredAt: string;
  readonly idempotencyKey: string;
  readonly clientEventId?: string | undefined;
  readonly workMode?: string | undefined;
  readonly notes?: string | undefined;
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  readonly accuracyMeters?: number | undefined;
  readonly qrToken?: string | undefined;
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

export function startAttendanceBreak(scope: ConfirmedScope, breakCategory?: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakStart(scope.workspaceId), z.any(), {
    method: 'POST',
    body: breakCategory ? {breakCategory} : {},
  });
}

export function endAttendanceBreak(scope: ConfirmedScope): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakEnd(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {},
  });
}

export const AttendanceSettingsSchema = z.object({
  workspaceId: z.string(),
  effectiveAllowedMethods: z.array(z.string()).optional(),
  allowedWorkModes: z.array(z.string()).optional(),
  qrVerificationMode: z.string().optional(),
  selfieVerificationMode: z.string().optional(),
  gpsMode: z.string().optional(),
  allowOfflineCheckIn: z.boolean().optional(),
  offlineMaxAgeHours: z.number().optional(),
});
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
      regularizationSubmissionWindowDays: z.number().nullable().optional(),
      regularizationRequireEvidence: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  allowances: z
    .object({
      lateCountThisMonth: z.number(),
      allowedLateOccurrencesPerPeriod: z.number().nullable().optional(),
      cumulativeLateMinutesThisMonth: z.number(),
      monthlyLateMinuteAllowance: z.number().nullable().optional(),
      progressiveWarningLevel: nstr,
      regularizationUsedThisMonth: z.number(),
      maxRegularizationRequestsPerMonth: z.number().nullable().optional(),
      compOffDaysActive: z.number(),
      todayBreaksUsedCount: z.number(),
      maxBreakCountPerDay: z.number().nullable().optional(),
      paidBreakMinutesAllowance: z.number(),
    })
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
  const isOpenRecord = (r: AttendanceRecord): boolean => {
    if (r.liveState === 'WORKING' || r.liveState === 'ON_BREAK' || r.liveState === 'PENDING_VERIFICATION') {
      return true;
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
  if (today.checkInAt == null) {
    // e.g. ON_LEAVE / HOLIDAY / ABSENT entered by an administrator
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
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  HOLIDAY: 'Holiday',
  WEEKLY_OFF: 'Weekly off',
};

export function attendanceStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function attendanceStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'PRESENT':
    case 'REMOTE':
      return 'success';
    case 'LATE':
    case 'HALF_DAY':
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
