import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import {
  DEFAULT_FIELD_POLICY_CONFIG,
  FieldPolicyConfig,
  computeFieldTimeBreakdown,
  normalizeFieldPolicyConfig,
} from './field-workforce.domain';
import {
  dateKeyToUtcDate,
  formatDateKeyInTz,
  localDateTimeInTzToUtc,
  parseHhMmMinutes,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';

export interface SplitShiftSegmentConfig {
  id?: string;
  key?: string;
  label?: string;
  name?: string;
  startTime: string;
  endTime: string;
  isPaid?: boolean;
  isOptional?: boolean;
  required?: boolean;
  crossesMidnight?: boolean;
  flexibleStartMinutes?: number;
  flexibleEndMinutes?: number;
  graceMinutes?: number;
}

export interface ResolvedShiftConfig {
  id: string | null;
  code: string | null;
  name: string;
  shiftType: string; // FIXED, FLEXIBLE, ROTATIONAL, OVERNIGHT, SPLIT, PART_TIME, TEMPORARY, CUSTOM
  startTime: string;
  endTime: string;
  flexibleWindowStart?: string | null;
  flexibleWindowEnd?: string | null;
  splitSegments?: SplitShiftSegmentConfig[] | null;
  isOvernight: boolean;
  breakMinutes: number;
  paidBreakMinutes?: number;
  graceMinutes: number;
  earlyDepartureGraceMinutes?: number;
  minWorkMinutes: number;
  halfDayMinutes?: number | null;
  maxDailyWorkMinutes?: number | null;
  flexCoreStart?: string | null;
  flexCoreEnd?: string | null;
  requiredMethods?: Record<string, unknown> | null;
  overtimeThresholdMinutes: number;
  weeklyOffDays: number[];
  workingDays?: number[] | null;
  timezone: string;
  shiftAllowanceAmount: number;
  shiftAllowanceMode: string;
  shiftVersion?: number | null;
}

export interface EffectiveAttendancePolicy {
  policyId: string | null;
  policyCode: string | null;
  policyVersion: number | null;
  policyVersionId?: string | null;
  policyName?: string | null;
  assignmentId?: string | null;
  scopeType: string;
  graceMinutes: number;
  earlyDepartureGraceMinutes?: number;
  halfDayThresholdRatio: number;
  minFullDayMinutes?: number | null;
  minHalfDayMinutes?: number | null;
  minPayableWorkMinutes?: number;
  undertimeThresholdMinutes?: number;
  workModeScheduleType?: 'SHIFT_BASED' | 'FIXED_DURATION' | 'FLEXIBLE';
  fixedDailyExpectedMinutes?: number | null;
  weeklyTargetMinutes?: number | null;
  punchRoundingIntervalMinutes?: 0 | 5 | 10 | 15 | 30 | 60;
  punchRoundingDirection?: 'NONE' | 'NEAREST' | 'UP' | 'DOWN' | 'FAVOR_EMPLOYEE';
  flexibleWindowMinutes?: number;
  flexCoreStart?: string | null;
  flexCoreEnd?: string | null;
  maxSessionDurationMinutes?: number | null;
  maxDailySessions?: number | null;
  paidBreakMinutes?: number;
  unpaidBreakMaxMinutes?: number | null;
  maxBreakCountPerDay?: number | null;
  mandatoryBreakMinimumMinutes?: number;
  mandatoryBreakAfterMinutes?: number | null;
  overtimeEnabled: boolean;
  overtimeRequiresApproval: boolean;
  overtimePreApprovalRequired?: boolean;
  overtimeThresholdMinutes: number | null;
  minOvertimeQualificationMinutes?: number;
  maxDailyOvertimeMinutes?: number | null;
  maxWeeklyOvertimeMinutes?: number | null;
  maxMonthlyOvertimeMinutes?: number | null;
  overtimeAutoApproveBelowMinutes?: number | null;
  overtimeMultipliers?: {
    weekday: number;
    weekend: number;
    holiday: number;
    night: number;
  };
  nightWindowStart?: string;
  nightWindowEnd?: string;
  compOffEnabled?: boolean;
  compOffHalfDayThresholdMinutes?: number;
  compOffFullDayThresholdMinutes?: number;
  compOffExpiryDays?: number | null;
  compOffCompensationPreference?: 'OVERTIME_PAY' | 'COMP_OFF' | 'EMPLOYEE_CHOICE';
  requireCheckoutAfterHours: number;
  missingPunchGraceHours?: number;
  autoCheckoutAfterHours?: number | null;
  geofenceEnforcement: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  geofenceBoundaryToleranceMeters?: number;
  maxGpsAccuracyMeters?: number | null;
  allowedLocationIds?: string[];
  allowRemoteCheckIn: boolean;
  allowWfh: boolean;
  selfieVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  qrVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  gpsMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  biometricMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  manualEntryMode?: 'ALLOWED' | 'APPROVAL_REQUIRED' | 'PROHIBITED';
  verificationCombinations?: Record<string, string[][]>;
  gpsMaxAgeSeconds?: number;
  gpsFutureSkewSeconds?: number;
  mockLocationPolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  checkOutVerificationPolicy?: 'INHERIT' | 'GPS_ONLY' | 'CUSTOM';
  checkOutVerificationCombinations?: Record<string, string[][]>;
  networkVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedNetworkCidrs?: string[];
  branchNetworkCidrs?: Record<string, string[]>;
  networkVpnExceptionModes?: string[];
  networkFailurePolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  deviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
  maxRegisteredDevicesPerEmployee?: number;
  autoTrustFirstDevice?: boolean;
  requireApprovalForNewDevice?: boolean;
  deviceTrustExpiryDays?: number | null;
  selfieChallengeRequired?: boolean;
  selfieChallengeTtlSeconds?: number;
  selfieRequireLiveCapture?: boolean;
  selfieAllowAccessibilityFallback?: boolean;
  selfieRetentionDays?: number | null;
  livenessMode?: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
  livenessMinConfidence?: number;
  livenessInconclusivePolicy?: 'FLAG_REVIEW' | 'BLOCK';
  riskPolicy?: {
    enabled: boolean;
    lowMaxScore: number;
    mediumMaxScore: number;
    highMaxScore: number;
    impossibleTravelSpeedKmh: number;
    impossibleTravelMinDistanceMeters: number;
    repeatedCoordThreshold: number;
    deviceChangeWindowDays: number;
    deviceChangeAlertThreshold: number;
    lowAction: 'PERMIT_AND_LOG' | 'WARN_EMPLOYEE' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_FOR_REVIEW' | 'BLOCK_BY_POLICY';
    mediumAction: 'PERMIT_AND_LOG' | 'WARN_EMPLOYEE' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_FOR_REVIEW' | 'BLOCK_BY_POLICY';
    highAction: 'PERMIT_AND_LOG' | 'WARN_EMPLOYEE' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_FOR_REVIEW' | 'BLOCK_BY_POLICY';
    criticalAction: 'PERMIT_AND_LOG' | 'WARN_EMPLOYEE' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_FOR_REVIEW' | 'BLOCK_BY_POLICY';
  };
  platformRestrictions?: {
    allowedMethods?: string[];
    locationConsentRequired?: boolean;
    maxLocationRetentionDays?: number | null;
    maxSelfieRetentionDays?: number | null;
    defaultOfflineMaxHours?: number | null;
  };
  allowedWorkModes?: string[];
  allowedMethods?: string[];
  fieldPolicy?: FieldPolicyConfig;
  allowOfflineCheckIn?: boolean;
  offlineMaxAgeHours?: number;
  absencePolicy?: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';
  checkoutDuringBreakPolicy?: 'AUTO_CLOSE_BREAK' | 'BLOCK';
  allowMultipleSessionsPerDay?: boolean;
  implicitBreakMinWorkedMinutes?: number | null;
  allowedLateOccurrencesPerPeriod?: number | null;
  repeatedLateThresholdPerMonth?: number | null;
  monthlyLateMinuteAllowance?: number | null;
  progressiveWarningLevels?: Array<{ countThreshold: number; level: string; notifyManager: boolean }>;
  regularizationSubmissionWindowDays?: number | null;
  maxRegularizationRequestsPerMonth?: number | null;
  regularizationRequireReason?: boolean;
  regularizationRequireEvidence?: boolean;
  regularizationRequiresApproval?: boolean;
  repeatedViolationThreshold?: number;
  repeatedViolationWindowDays?: number;
  makerChecker?: {
    enabled: boolean;
    manualEntryRequiresApproval: boolean;
    manualEntryRequiresApprovalOnLockedOrClosingPeriod: boolean;
    bulkActionRequiresApproval: boolean;
    bulkThresholdRecords: number | null;
    bulkThresholdEmployees: number | null;
    importRequiresApproval: boolean;
    importThresholdRows: number | null;
    historicalCorrectionRequiresApprovalDays: number | null;
    workMinutesDeltaApprovalThreshold: number | null;
    overtimeMinutesDeltaApprovalThreshold: number | null;
    payableUnitsDeltaApprovalThreshold: number | null;
    blockSelfApproval: boolean;
    requireReasonForManualAndBulk: boolean;
    requireEvidenceForDisputes: boolean;
    slaDeadlineHours: number;
    slaReminderHours: number;
    slaEscalationHours: number;
    escalationTarget: 'MANAGERS_MANAGER' | 'DEPARTMENT_HEAD' | 'HR_ADMIN' | 'WORKSPACE_OWNER';
    defaultChain: Array<'REPORTING_MANAGER' | 'BRANCH_HEAD' | 'DEPARTMENT_HEAD' | 'HR_MANAGER' | 'WORKSPACE_OWNER'>;
  };
  waiverIds?: string[];
  resolutionTrace?: Array<{
    layer: string;
    scopeType?: string;
    policyId?: string | null;
    policyName?: string | null;
    version?: number | null;
    matched: boolean;
    reason: string;
  }>;
  rulesSnapshot?: Record<string, unknown>;
  lateDeduction: {
    enabled: boolean;
    thresholdMinutes: number;
    latesPerHalfDay: number;
    latesPerFullDay: number;
    requiresApprovalBeforePayrollDeduction?: boolean;
  };
}

export interface AttendanceSessionInput {
  id?: string;
  sessionType: string; // WORK, BREAK, REMOTE, FIELD, TRAVEL, WAITING
  startedAt: Date;
  endedAt: Date | null;
  workMode?: string;
  locationId?: string | null;
  fieldVisitId?: string | null;
  isPayableTravel?: boolean;
  notes?: string | null;
  geofenceStatus?: string | null;
  distanceMeters?: number | null;
  locationFlags?: string | null;
}

export interface ApprovedLeaveSlice {
  id: string;
  leaveType: string;
  isPaid: boolean;
  durationMode: string; // FULL_DAY, HALF_DAY, HOURLY
  halfDaySlot?: string | null; // FIRST_HALF, SECOND_HALF
  totalHours?: Prisma.Decimal.Value | number | null;
  startTime?: string | null;
  endTime?: string | null;
}

export interface LocationEvidenceInput {
  insidePlace?: boolean | null;
  distanceMeters?: number | null;
  flags?: string | null;
  placeId?: string | null;
  placeName?: string | null;
}

export interface CalculateAttendanceInput {
  dateKey: string;
  timeZone?: string | null;
  now?: Date;
  rawCheckInAt: Date | null;
  rawCheckOutAt: Date | null;
  effectiveCheckInAt?: Date | null;
  effectiveCheckOutAt?: Date | null;
  sessions?: AttendanceSessionInput[];
  shift: ResolvedShiftConfig;
  policy: EffectiveAttendancePolicy;
  isHoliday: boolean;
  holidayName?: string | null;
  isWeeklyOff: boolean;
  isWfhApproved?: boolean;
  isOnDutyApproved?: boolean;
  approvedOvertimeMinutes?: number | null;
  isOutsideEmploymentWindow?: boolean;
  workMode?: string | null;
  approvedLeaves?: ApprovedLeaveSlice[];
  locationEvidence?: LocationEvidenceInput | null;
  regularized?: boolean;
  existingDiscrepancyStatus?: string | null;
  existingResolutionNote?: string | null;
  absencePolicyOverride?: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';
}

export type AttendanceLiveState =
  | 'NOT_CHECKED_IN'
  | 'WORKING'
  | 'ON_BREAK'
  | 'CHECKED_OUT'
  | 'MISSING_PUNCH'
  | 'PENDING_VERIFICATION'
  | 'PENDING_OFFLINE_SYNC';

export interface DerivedAttendanceLiveState {
  liveState: AttendanceLiveState;
  verificationPending: boolean;
  verificationFlagged: boolean;
  openWorkSessionId: string | null;
  openBreakSessionId: string | null;
  openSessionType: string | null;
  activeSessionStartedAt: string | null;
  sessionCount: number;
  closedWorkSessionCount: number;
  canCheckIn: boolean;
  canCheckOut: boolean;
  canStartBreak: boolean;
  canEndBreak: boolean;
}

/**
 * How long an open check-in stays usable. Break, check-out and mode switches only accept a check-in younger than
 * this (attendance.service.ts), so an older open check-in must not be shown as "working" either (UIX-026).
 */
export const OPEN_CHECKIN_MAX_AGE_MS = 24 * 3600_000;

/**
 * When a missing punch stops the next check-in.
 * - `BLOCK_SAME_DAY`: only on the day the punch is missing, so nobody can hide it behind a second check-in.
 * - `BLOCK_UNTIL_SUBMITTED`: also on later days, until the person has sent the correct time for review.
 * - `BLOCK_UNTIL_RESOLVED`: also on later days, until the correction is approved.
 */
export const UNRESOLVED_PUNCH_POLICIES = ['BLOCK_SAME_DAY', 'BLOCK_UNTIL_SUBMITTED', 'BLOCK_UNTIL_RESOLVED'] as const;
export type UnresolvedPunchPolicy = (typeof UNRESOLVED_PUNCH_POLICIES)[number];
export function normalizeUnresolvedPunchPolicy(raw: unknown): UnresolvedPunchPolicy {
  const value = String(raw || '').toUpperCase();
  return (UNRESOLVED_PUNCH_POLICIES as readonly string[]).includes(value) ? (value as UnresolvedPunchPolicy) : 'BLOCK_SAME_DAY';
}

export function deriveAttendanceLiveState(params: {
  record?: {
    status?: string | null;
    checkInAt?: Date | string | null;
    checkOutAt?: Date | string | null;
    discrepancyCode?: string | null;
    discrepancyStatus?: string | null;
    verificationStatus?: string | null;
    workMode?: string | null;
  } | null;
  sessions?: Array<{
    id?: string;
    sessionType: string;
    startedAt: Date | string;
    endedAt?: Date | string | null;
    geofenceStatus?: string | null;
  }>;
  pendingOfflineCount?: number;
  checkoutDuringBreakPolicy?: 'AUTO_CLOSE_BREAK' | 'BLOCK';
  allowMultipleSessionsPerDay?: boolean;
  /** When given, an open check-in older than OPEN_CHECKIN_MAX_AGE_MS is reported as a missing punch. */
  now?: Date;
}): DerivedAttendanceLiveState {
  const sessions = params.sessions || [];
  const openBreak = sessions
    .filter((s) => s.sessionType === 'BREAK' && !s.endedAt)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0];
  const openWork = sessions
    .filter((s) => s.sessionType !== 'BREAK' && !s.endedAt)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0];
  const closedWork = sessions.filter((s) => s.sessionType !== 'BREAK' && Boolean(s.endedAt));
  const rec = params.record;
  const allowMultiple = params.allowMultipleSessionsPerDay !== false;
  const allowBreakCheckout = params.checkoutDuringBreakPolicy !== 'BLOCK';

  const verificationStatus = String(rec?.verificationStatus || 'NONE').toUpperCase();
  const verificationFlagged = verificationStatus === 'FLAGGED' || verificationStatus === 'FAILED';
  const verificationPending =
    verificationStatus === 'PENDING' ||
    verificationStatus === 'PENDING_REVIEW' ||
    verificationStatus === 'REVIEW_REQUIRED';
  // A record checked in without work sessions (older data, generated demo data) counts as open from checkInAt;
  // a break taken on it must not end that (only work sessions replace the legacy check-in).
  const workSessionCount = sessions.filter((s) => s.sessionType !== 'BREAK').length;
  const legacyOpenRaw = workSessionCount === 0 && Boolean(rec?.checkInAt) && !rec?.checkOutAt;
  const openSince = openWork
    ? new Date(openWork.startedAt).getTime()
    : legacyOpenRaw
      ? new Date(rec!.checkInAt as Date | string).getTime()
      : null;
  const staleOpen =
    !openBreak &&
    params.now !== undefined &&
    openSince !== null &&
    params.now.getTime() - openSince >= OPEN_CHECKIN_MAX_AGE_MS;
  // Someone already settled the missing punch: the day is over, whatever sessions were left open on it
  const settledPunch =
    rec?.discrepancyCode === 'MISSING_PUNCH' && ['RESOLVED', 'WAIVED'].includes(String(rec?.discrepancyStatus || ''));
  const isMissingPunch =
    !settledPunch && ((rec?.discrepancyCode === 'MISSING_PUNCH' && rec?.discrepancyStatus === 'OPEN') || staleOpen);

  const hasLegacyOpen = legacyOpenRaw && !isMissingPunch && !settledPunch;
  const isWorking = (Boolean(openWork) || hasLegacyOpen) && !isMissingPunch && !settledPunch;
  const isOnBreak = Boolean(openBreak);
  const isCheckedOut =
    !isOnBreak && !isWorking && !isMissingPunch && (settledPunch || closedWork.length > 0 || Boolean(rec?.checkOutAt));

  let liveState: AttendanceLiveState = 'NOT_CHECKED_IN';
  if (isMissingPunch) {
    liveState = 'MISSING_PUNCH';
  } else if (isOnBreak) {
    liveState = 'ON_BREAK';
  } else if (verificationPending && (isWorking || isCheckedOut)) {
    liveState = 'PENDING_VERIFICATION';
  } else if (isWorking) {
    liveState = 'WORKING';
  } else if (isCheckedOut) {
    liveState = 'CHECKED_OUT';
  } else if ((params.pendingOfflineCount ?? 0) > 0) {
    liveState = 'PENDING_OFFLINE_SYNC';
  }

  return {
    liveState,
    verificationPending,
    verificationFlagged,
    openWorkSessionId: openWork?.id ?? null,
    openBreakSessionId: openBreak?.id ?? null,
    openSessionType: openBreak ? 'BREAK' : openWork ? openWork.sessionType : null,
    activeSessionStartedAt: openBreak
      ? new Date(openBreak.startedAt).toISOString()
      : openWork
        ? new Date(openWork.startedAt).toISOString()
        : rec?.checkInAt && !rec?.checkOutAt
          ? new Date(rec.checkInAt).toISOString()
          : null,
    sessionCount: sessions.length,
    closedWorkSessionCount: closedWork.length,
    canCheckIn: !isMissingPunch && !isOnBreak && !isWorking && (!isCheckedOut || allowMultiple),
    canCheckOut: isWorking || (isOnBreak && allowBreakCheckout),
    canStartBreak: isWorking && !isOnBreak,
    canEndBreak: isOnBreak,
  };
}

export interface CalculatedAttendanceOutcome {
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'HOLIDAY' | 'WEEKLY_OFF' | 'REMOTE';
  workMode: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  workMinutes: number;
  expectedMinutes: number;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
  rawOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  overtimeCategory?: 'HOLIDAY' | 'WEEKEND' | 'NIGHT' | 'WEEKDAY' | 'MIXED' | null;
  weekdayOvertimeMinutes?: number;
  weekendOvertimeMinutes?: number;
  holidayOvertimeMinutes?: number;
  nightOvertimeMinutes?: number;
  nightWorkMinutes?: number;
  paidLeaveMinutes: number;
  unpaidLeaveMinutes: number;
  payableUnits: number;
  fieldWorkMinutes?: number;
  travelMinutes?: number;
  officeMinutes?: number;
  waitingMinutes?: number;
  unclassifiedFieldMinutes?: number;
  isHoliday: boolean;
  isWeeklyOff: boolean;
  isWfh: boolean;
  isOnDuty: boolean;
  reconciledLeaveId: string | null;
  leaveConflictStatus?: 'NONE' | 'DETECTED' | 'RESOLVED' | 'WAIVED';
  leaveConflictSummary?: Record<string, unknown> | null;
  discrepancyCode: string | null;
  discrepancyStatus: 'NONE' | 'OPEN' | 'RESOLVED' | 'WAIVED';
  calculationMeta: Record<string, unknown>;
}

export interface ResolvedSplitSegmentAnchor {
  index: number;
  id: string;
  label: string;
  startTime: string;
  endTime: string;
  isPaid: boolean;
  isOptional: boolean;
  flexibleStartMinutes: number;
  flexibleEndMinutes: number;
  graceMinutes: number | null;
  startAnchor: Date;
  endAnchor: Date;
  durationMinutes: number;
  crossesMidnight: boolean;
}

export function resolveSplitSegmentAnchors(
  segments: SplitShiftSegmentConfig[] | null | undefined,
  dateKey: string,
  timeZone: string | null | undefined,
): ResolvedSplitSegmentAnchor[] {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const tz = resolveTimeZone(timeZone);
  const out: ResolvedSplitSegmentAnchor[] = [];
  let currentDayOffset = 0;
  let prevEndMinsInDay = -1;
  const firstStartMins = parseHhMmMinutes(segments[0]?.startTime || '09:00');

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const sMins = parseHhMmMinutes(seg.startTime || '09:00');
    const eMins = parseHhMmMinutes(seg.endTime || '13:00');
    if (i > 0 && sMins < prevEndMinsInDay && (sMins < firstStartMins || Boolean(seg.crossesMidnight))) {
      currentDayOffset += 1;
    }
    const startDay = dateKeyToUtcDate(dateKey);
    startDay.setUTCDate(startDay.getUTCDate() + currentDayOffset);
    const startKey = startDay.toISOString().slice(0, 10);

    const segWrapsMidnight = Boolean(seg.crossesMidnight) || eMins <= sMins;
    const endOffset = currentDayOffset + (segWrapsMidnight ? 1 : 0);
    const endDay = dateKeyToUtcDate(dateKey);
    endDay.setUTCDate(endDay.getUTCDate() + endOffset);
    const endKey = endDay.toISOString().slice(0, 10);

    const startAnchor = localDateTimeInTzToUtc(startKey, seg.startTime || '09:00', tz);
    const endAnchor = localDateTimeInTzToUtc(endKey, seg.endTime || '13:00', tz);
    const durationMinutes = Math.max(1, Math.round((endAnchor.getTime() - startAnchor.getTime()) / 60_000));

    out.push({
      index: i,
      id: seg.id || seg.key || `seg_${i + 1}`,
      label: seg.label || seg.name || `Segment ${i + 1}`,
      startTime: seg.startTime,
      endTime: seg.endTime,
      isPaid: seg.isPaid !== false,
      isOptional: seg.isOptional !== undefined ? Boolean(seg.isOptional) : seg.required === false,
      flexibleStartMinutes: Math.max(0, Number(seg.flexibleStartMinutes || 0)),
      flexibleEndMinutes: Math.max(0, Number(seg.flexibleEndMinutes || 0)),
      graceMinutes: seg.graceMinutes !== undefined && seg.graceMinutes !== null ? Math.max(0, Number(seg.graceMinutes)) : null,
      startAnchor,
      endAnchor,
      durationMinutes,
      crossesMidnight: currentDayOffset > 0 || segWrapsMidnight,
    });

    currentDayOffset = endOffset;
    prevEndMinsInDay = eMins;
  }

  return out;
}

export function buildShiftWindowAnchors(shift: ResolvedShiftConfig, dateKey: string): {
  startAnchor: Date;
  endAnchor: Date;
  lateCutoff: Date;
  crossesMidnight: boolean;
  shiftDurationMinutes: number;
  segmentAnchors: ResolvedSplitSegmentAnchor[];
} {
  const tz = resolveTimeZone(shift.timezone);
  const segType = (shift.shiftType || 'FIXED').toUpperCase();
  if (segType === 'SPLIT' && shift.splitSegments?.length) {
    const segmentAnchors = resolveSplitSegmentAnchors(shift.splitSegments, dateKey, tz);
    if (segmentAnchors.length > 0) {
      const mandatory = segmentAnchors.filter((s) => !s.isOptional);
      const primary = mandatory.length > 0 ? mandatory : segmentAnchors;
      const firstSeg = primary[0];
      const lastSeg = segmentAnchors[segmentAnchors.length - 1];
      const segGrace = firstSeg.graceMinutes ?? shift.graceMinutes;
      const lateCutoff = new Date(
        firstSeg.startAnchor.getTime() + (segGrace + firstSeg.flexibleStartMinutes) * 60_000,
      );
      const crossesMidnight = Boolean(shift.isOvernight) || segmentAnchors.some((s) => s.crossesMidnight);
      const totalSegmentMins = primary
        .filter((s) => s.isPaid)
        .reduce((acc, s) => acc + s.durationMinutes, 0);
      return {
        startAnchor: segmentAnchors[0].startAnchor,
        endAnchor: lastSeg.endAnchor,
        lateCutoff,
        crossesMidnight,
        shiftDurationMinutes: Math.max(60, totalSegmentMins || Math.round((lastSeg.endAnchor.getTime() - segmentAnchors[0].startAnchor.getTime()) / 60_000)),
        segmentAnchors,
      };
    }
  }

  const startAnchor = localDateTimeInTzToUtc(dateKey, shift.startTime || '09:00', tz);
  const startMins = parseHhMmMinutes(shift.startTime || '09:00');
  const endMins = parseHhMmMinutes(shift.endTime || '18:00');
  const crossesMidnight = Boolean(shift.isOvernight) || endMins < startMins || (endMins === startMins && Boolean(shift.isOvernight));

  let endDateKey = dateKey;
  if (crossesMidnight) {
    const d = dateKeyToUtcDate(dateKey);
    d.setUTCDate(d.getUTCDate() + 1);
    endDateKey = d.toISOString().slice(0, 10);
  }
  const endAnchor = localDateTimeInTzToUtc(endDateKey, shift.endTime || '18:00', tz);

  let lateCutoff = new Date(startAnchor.getTime() + shift.graceMinutes * 60_000);
  if (segType === 'FLEXIBLE') {
    const flexLimit = shift.flexCoreStart || shift.flexibleWindowEnd;
    if (flexLimit) {
      const flexLimitMins = parseHhMmMinutes(flexLimit);
      let flexKey = dateKey;
      if (crossesMidnight && flexLimitMins < startMins) flexKey = endDateKey;
      const flexAnchor = localDateTimeInTzToUtc(flexKey, flexLimit, tz);
      lateCutoff = shift.flexCoreStart
        ? new Date(flexAnchor.getTime() + shift.graceMinutes * 60_000)
        : flexAnchor;
    }
  }

  const shiftDurationMinutes = Math.max(30, Math.round((endAnchor.getTime() - startAnchor.getTime()) / 60_000));
  return { startAnchor, endAnchor, lateCutoff, crossesMidnight, shiftDurationMinutes, segmentAnchors: [] };
}

/**
 * Resolves the operational attendance dateKey (`YYYY-MM-DD`) when a user punches at `timestamp`.
 * Recognizes explicit overnight shifts, inferred cross-midnight hours (end < start), and overnight split segments.
 */
export function resolveOperationalDateKey(
  timestamp: Date,
  timeZone: string | null | undefined,
  shift: ResolvedShiftConfig,
): string {
  const tz = resolveTimeZone(timeZone || shift.timezone);
  const calendarKey = formatDateKeyInTz(timestamp, tz);
  const d = dateKeyToUtcDate(calendarKey);
  d.setUTCDate(d.getUTCDate() - 1);
  const yesterdayKey = d.toISOString().slice(0, 10);
  const { startAnchor, endAnchor, crossesMidnight } = buildShiftWindowAnchors(shift, yesterdayKey);

  if (!crossesMidnight) {
    return calendarKey;
  }

  // Check if timestamp falls inside yesterday's cross-midnight shift window (start yesterday -> end today + 4h)
  const windowEndWithBuffer = endAnchor.getTime() + 4 * 3600_000;
  if (timestamp.getTime() >= startAnchor.getTime() && timestamp.getTime() <= windowEndWithBuffer) {
    return yesterdayKey;
  }
  return calendarKey;
}

/**
 * Resolves effective attendance policy with deterministic specificity precedence:
 * EMPLOYEE > TEAM > DEPARTMENT > BRANCH > WORKSPACE > WorkspaceSettings fallback.
 */
export function resolveAttendancePolicy(params: {
  employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null };
  policies: Array<{
    id: string;
    code: string;
    version: number;
    category: string;
    scopeType: string;
    scopeTargetId?: string | null;
    status: string;
    effectiveFrom: Date | string;
    effectiveTo?: Date | string | null;
    rules?: unknown;
  }>;
  workspaceSettings?: {
    workStartTime?: string | null;
    workEndTime?: string | null;
    attendanceRules?: unknown;
  } | null;
  referenceDate?: Date;
}): EffectiveAttendancePolicy {
  const refTime = (params.referenceDate || new Date()).getTime();
  const wsRulesRaw = parseJsonObj(params.workspaceSettings?.attendanceRules);

  const scopeRank = (scopeType: string, scopeTargetId?: string | null): number => {
    const t = scopeType.toUpperCase();
    if (t === 'EMPLOYEE' && scopeTargetId === params.employee.id) return 1;
    if (t === 'TEAM' && params.employee.teamId && scopeTargetId === params.employee.teamId) return 2;
    if (t === 'DEPARTMENT' && params.employee.departmentId && scopeTargetId === params.employee.departmentId) return 3;
    if (t === 'BRANCH' && params.employee.branchId && scopeTargetId === params.employee.branchId) return 4;
    if (t === 'WORKSPACE') return 5;
    return 999;
  };

  const candidates = params.policies
    .filter((p) => p.status === 'ACTIVE' && (p.category === 'ATTENDANCE' || p.category === 'OVERTIME'))
    .filter((p) => {
      const fromMs = new Date(p.effectiveFrom).getTime();
      const toMs = p.effectiveTo ? new Date(p.effectiveTo).getTime() : Number.POSITIVE_INFINITY;
      return refTime >= fromMs && refTime <= toMs;
    })
    .map((p) => ({ policy: p, rank: scopeRank(p.scopeType, p.scopeTargetId) }))
    .filter((x) => x.rank < 999)
    .sort((a, b) => a.rank - b.rank || b.policy.version - a.policy.version);

  // Merge matched policies lowest-priority first, then highest-priority overrides
  const orderedLowToHigh = [...candidates].reverse();
  const mergedRules: Record<string, unknown> = { ...wsRulesRaw };
  for (const item of orderedLowToHigh) {
    Object.assign(mergedRules, parseJsonObj(item.policy.rules));
  }

  const top = candidates[0]?.policy || null;
  const lateDed = parseJsonObj(mergedRules.lateDeduction);
  const geofenceMode = String(mergedRules.geofenceEnforcement || 'FLAG_DISCREPANCY').toUpperCase();
  const selfieMode = String(mergedRules.selfieVerificationMode || 'OFF').toUpperCase();
  const qrMode = String(mergedRules.qrVerificationMode || 'OFF').toUpperCase();
  const gpsModeRaw = String(mergedRules.gpsMode || 'OPTIONAL').toUpperCase();
  const allowedModesRaw = Array.isArray(mergedRules.allowedWorkModes)
    ? mergedRules.allowedWorkModes.map((m) => String(m).toUpperCase()).filter(Boolean)
    : ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'];

  const absencePolicyRaw = String(mergedRules.absencePolicy || 'AUTO_ABSENT_LOP').toUpperCase();
  const checkoutBreakRaw = String(mergedRules.checkoutDuringBreakPolicy || 'AUTO_CLOSE_BREAK').toUpperCase();

  return {
    policyId: top?.id ?? null,
    policyCode: top?.code ?? null,
    policyVersion: top?.version ?? null,
    scopeType: top?.scopeType ?? 'WORKSPACE_SETTINGS',
    graceMinutes: toFiniteInt(mergedRules.graceMinutes, 15, 0, 180),
    halfDayThresholdRatio: toFiniteFloat(mergedRules.halfDayThresholdRatio, 0.55, 0.2, 0.9),
    paidBreakMinutes: toFiniteInt(mergedRules.paidBreakMinutes, 0, 0, 240),
    overtimeEnabled: mergedRules.overtimeEnabled !== false,
    overtimeRequiresApproval: mergedRules.overtimeRequiresApproval !== false,
    overtimeThresholdMinutes:
      mergedRules.overtimeThresholdMinutes !== undefined && mergedRules.overtimeThresholdMinutes !== null
        ? toFiniteInt(mergedRules.overtimeThresholdMinutes, 480, 60, 1440)
        : null,
    requireCheckoutAfterHours: toFiniteInt(mergedRules.requireCheckoutAfterHours, 14, 4, 24),
    geofenceEnforcement:
      geofenceMode === 'BLOCK' || geofenceMode === 'WARN' ? geofenceMode : 'FLAG_DISCREPANCY',
    allowRemoteCheckIn: mergedRules.allowRemoteCheckIn !== false,
    allowWfh: mergedRules.allowWfh !== false,
    selfieVerificationMode:
      selfieMode === 'OPTIONAL' || selfieMode === 'REQUIRED_ON_SITE' || selfieMode === 'REQUIRED_ALL'
        ? selfieMode
        : 'OFF',
    qrVerificationMode:
      qrMode === 'OPTIONAL' || qrMode === 'REQUIRED_ON_SITE' ? qrMode : 'OFF',
    gpsMode:
      gpsModeRaw === 'OFF' || gpsModeRaw === 'REQUIRED_ON_SITE' || gpsModeRaw === 'REQUIRED_ALL'
        ? gpsModeRaw
        : 'OPTIONAL',
    allowedWorkModes: allowedModesRaw.length ? allowedModesRaw : ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'],
    allowOfflineCheckIn: mergedRules.allowOfflineCheckIn !== false,
    offlineMaxAgeHours: toFiniteInt(mergedRules.offlineMaxAgeHours, 72, 1, 336),
    absencePolicy: absencePolicyRaw === 'FLAG_FOR_REVIEW' ? 'FLAG_FOR_REVIEW' : 'AUTO_ABSENT_LOP',
    checkoutDuringBreakPolicy: checkoutBreakRaw === 'BLOCK' ? 'BLOCK' : 'AUTO_CLOSE_BREAK',
    allowMultipleSessionsPerDay: mergedRules.allowMultipleSessionsPerDay !== false,
    implicitBreakMinWorkedMinutes:
      mergedRules.implicitBreakMinWorkedMinutes !== undefined && mergedRules.implicitBreakMinWorkedMinutes !== null
        ? toFiniteInt(mergedRules.implicitBreakMinWorkedMinutes, 120, 60, 720)
        : null,
    lateDeduction: {
      enabled: Boolean(lateDed.enabled),
      thresholdMinutes: toFiniteInt(lateDed.thresholdMinutes, 15, 1, 240),
      latesPerHalfDay: toFiniteInt(lateDed.latesPerHalfDay, 3, 1, 31),
      latesPerFullDay: toFiniteInt(lateDed.latesPerFullDay, 6, 1, 31),
    },
    fieldPolicy: normalizeFieldPolicyConfig(parseJsonObj(mergedRules.fieldPolicy), DEFAULT_FIELD_POLICY_CONFIG),
  };
}

/**
 * Single authoritative daily attendance calculator preserving raw evidence independently from
 * leave/holiday/regularization outcomes, supporting overnight shifts, breaks, half-day/hourly leaves,
 * conflict detection, and geofence validation.
 */
export function calculateAttendanceOutcome(input: CalculateAttendanceInput): CalculatedAttendanceOutcome {
  const tz = resolveTimeZone(input.timeZone || input.shift.timezone);
  const now = input.now || new Date();
  const hasOpenWorkSession = (input.sessions || []).some(
    (s) => s.sessionType !== 'BREAK' && !s.endedAt,
  );
  const checkInAt =
    input.effectiveCheckInAt !== undefined ? input.effectiveCheckInAt : (input.rawCheckInAt ?? null);
  const checkOutAt = hasOpenWorkSession
    ? null
    : input.effectiveCheckOutAt !== undefined
      ? input.effectiveCheckOutAt
      : (input.rawCheckOutAt ?? null);
  const hasRawPunch = Boolean(checkInAt || input.rawCheckInAt);

  const shiftWithPolicy: ResolvedShiftConfig = {
    ...input.shift,
    graceMinutes: input.policy.graceMinutes ?? input.shift.graceMinutes,
    overtimeThresholdMinutes: input.policy.overtimeThresholdMinutes ?? input.shift.overtimeThresholdMinutes,
  };
  const anchors = buildShiftWindowAnchors(shiftWithPolicy, input.dateKey);
  const isSplitShift = (shiftWithPolicy.shiftType || '').toUpperCase() === 'SPLIT' && anchors.segmentAnchors.length > 0;
  const splitMandatoryPaidMins = isSplitShift
    ? anchors.segmentAnchors.filter((s) => !s.isOptional && s.isPaid).reduce((acc, s) => acc + s.durationMinutes, 0)
    : 0;
  const minWorkMinutes = isSplitShift && splitMandatoryPaidMins > 0
    ? splitMandatoryPaidMins
    : Math.max(30, shiftWithPolicy.minWorkMinutes || 480);

  // Interval-safe break & work computation (prevents double-counting overlapping BREAK inside WORK)
  const breakIntervals = mergeTimeIntervals(
    (input.sessions || [])
      .filter((s) => s.sessionType === 'BREAK' && s.endedAt && s.endedAt.getTime() > s.startedAt.getTime())
      .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() })),
  );
  const explicitBreakMinutes = sumIntervalMinutes(breakIntervals);

  const isCoreWorkSessionType = (t: string): boolean => {
    const upper = String(t || 'WORK').toUpperCase();
    return upper !== 'BREAK' && upper !== 'TRAVEL' && upper !== 'WAITING';
  };
  const anyClosedSession = (input.sessions || []).some(
    (s) => s.endedAt && s.endedAt.getTime() > s.startedAt.getTime(),
  );
  const closedWorkSessions = (input.sessions || []).filter(
    (s) => isCoreWorkSessionType(s.sessionType) && s.endedAt && s.endedAt.getTime() > s.startedAt.getTime(),
  );
  const mergedClosedWorkIntervals =
    closedWorkSessions.length > 0
      ? mergeTimeIntervals(
          closedWorkSessions.map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() })),
        )
      : [];
  const rawWorkIntervals =
    mergedClosedWorkIntervals.length > 0
      ? mergedClosedWorkIntervals
      : !anyClosedSession && checkInAt && checkOutAt && checkOutAt.getTime() > checkInAt.getTime()
        ? [{ startMs: checkInAt.getTime(), endMs: checkOutAt.getTime() }]
        : [];

  // Scheduled unpaid gaps inside split shifts must NOT be credited as paid work nor double-deducted as employee breaks
  const scheduledSplitGapIntervals = isSplitShift
    ? anchors.segmentAnchors.slice(1).map((seg, idx) => ({
        startMs: anchors.segmentAnchors[idx].endAnchor.getTime(),
        endMs: seg.startAnchor.getTime(),
      })).filter((g) => g.endMs > g.startMs)
    : [];
  const scheduledSplitGapMinutes = sumIntervalMinutes(scheduledSplitGapIntervals);
  const gapOverlapWorkMinutes =
    isSplitShift && rawWorkIntervals.length > 0 && scheduledSplitGapIntervals.length > 0 && closedWorkSessions.length <= 1
      ? intersectIntervalMinutes(rawWorkIntervals, scheduledSplitGapIntervals)
      : 0;
  const grossWorkUnionMinutes = Math.max(0, sumIntervalMinutes(rawWorkIntervals) - gapOverlapWorkMinutes);
  const overlapBreakMinutes = intersectIntervalMinutes(rawWorkIntervals, breakIntervals);
  const netWorkedExcludingBreaks = Math.max(0, grossWorkUnionMinutes - overlapBreakMinutes);

  // Gaps between split closed work sessions already represent off-clock unpaid breaks
  let interSessionGapMinutes = 0;
  for (let i = 1; i < mergedClosedWorkIntervals.length; i += 1) {
    const gapMs = Math.max(0, mergedClosedWorkIntervals[i].startMs - mergedClosedWorkIntervals[i - 1].endMs);
    interSessionGapMinutes += Math.round(gapMs / 60_000);
  }
  const effectiveOffClockGapMinutes = Math.max(interSessionGapMinutes, gapOverlapWorkMinutes > 0 ? scheduledSplitGapMinutes : 0);

  const paidBreakAllowance = Math.max(
    input.policy.paidBreakMinutes ?? 0,
    shiftWithPolicy.paidBreakMinutes ?? 0,
  );
  const implicitBreakThreshold =
    input.policy.implicitBreakMinWorkedMinutes ?? Math.max(60, shiftWithPolicy.breakMinutes * 2);
  const remainingImplicitBreakTarget = isSplitShift
    ? Math.max(0, shiftWithPolicy.breakMinutes - scheduledSplitGapMinutes - effectiveOffClockGapMinutes)
    : Math.max(0, shiftWithPolicy.breakMinutes - effectiveOffClockGapMinutes);
  // Smooth monotonic ramp so 1 extra minute of work never causes a sudden backward jump in net workMinutes
  const implicitBreakMinutes =
    explicitBreakMinutes > 0 || remainingImplicitBreakTarget === 0
      ? 0
      : Math.min(remainingImplicitBreakTarget, Math.max(0, netWorkedExcludingBreaks - implicitBreakThreshold));
  const breakMinutes = explicitBreakMinutes > 0 ? explicitBreakMinutes : implicitBreakMinutes;
  const paidBreakMinutes = Math.min(breakMinutes, paidBreakAllowance);
  const unpaidBreakMinutes = Math.max(0, breakMinutes - paidBreakMinutes);
  const coreWorkMinutes =
    explicitBreakMinutes > 0
      ? netWorkedExcludingBreaks + paidBreakMinutes
      : Math.max(0, netWorkedExcludingBreaks - unpaidBreakMinutes);

  const effectiveWorkModeHint = Boolean(input.isWfhApproved || (input.workMode || '').toUpperCase() === 'REMOTE')
    ? 'REMOTE'
    : Boolean(input.isOnDutyApproved) && (!input.workMode || input.workMode.toUpperCase() === 'ON_SITE')
      ? 'FIELD'
      : (input.workMode || 'ON_SITE').toUpperCase();

  const fieldBreakdown = computeFieldTimeBreakdown({
    sessions: (input.sessions || []).map((s) => ({
      id: s.id,
      sessionType: s.sessionType,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      workMode: s.workMode ?? effectiveWorkModeHint,
      locationId: s.locationId,
      fieldVisitId: s.fieldVisitId,
      isPayableTravel: s.isPayableTravel,
      notes: s.notes,
    })),
    fallbackWorkMinutes: coreWorkMinutes,
    defaultWorkMode: effectiveWorkModeHint,
    fieldPolicy: input.policy.fieldPolicy ?? DEFAULT_FIELD_POLICY_CONFIG,
  });
  const workMinutes = coreWorkMinutes + fieldBreakdown.totalPayableAdditionMinutes;

  // Leave normalization for dateKey
  const leaves = input.approvedLeaves || [];
  const fullDayLeave = leaves.find((l) => l.durationMode === 'FULL_DAY');
  const halfDayLeaves = leaves.filter((l) => l.durationMode === 'HALF_DAY');
  const hourlyLeaves = leaves.filter((l) => l.durationMode === 'HOURLY');
  const primaryLeave = fullDayLeave || halfDayLeaves[0] || hourlyLeaves[0] || null;

  let paidLeaveMinutes = 0;
  let unpaidLeaveMinutes = 0;
  if (fullDayLeave) {
    if (fullDayLeave.isPaid) paidLeaveMinutes = minWorkMinutes;
    else unpaidLeaveMinutes = minWorkMinutes;
  } else if (halfDayLeaves.length > 0) {
    const halfMins = Math.round(minWorkMinutes / 2);
    for (const hl of halfDayLeaves) {
      if (hl.isPaid) paidLeaveMinutes += halfMins;
      else unpaidLeaveMinutes += halfMins;
    }
  } else if (hourlyLeaves.length > 0) {
    for (const hr of hourlyLeaves) {
      let hoursDec = hr.totalHours != null ? dec(hr.totalHours) : dec(0);
      if (hoursDec.lessThanOrEqualTo(0) && hr.startTime && hr.endTime) {
        const sMins = parseHhMmMinutes(hr.startTime);
        const eMins = parseHhMmMinutes(hr.endTime);
        if (eMins > sMins) {
          hoursDec = dec(eMins - sMins).dividedBy(60);
        }
      }
      if (hoursDec.lessThanOrEqualTo(0)) hoursDec = dec(1);
      const m = Math.round(hoursDec.times(60).toNumber());
      if (hr.isPaid) paidLeaveMinutes += m;
      else unpaidLeaveMinutes += m;
    }
  }

  const isWfh = Boolean(input.isWfhApproved || (input.workMode || '').toUpperCase() === 'REMOTE');
  const isOnDuty = Boolean(input.isOnDutyApproved);
  const effectiveWorkMode = isWfh
    ? 'REMOTE'
    : isOnDuty && (!input.workMode || input.workMode.toUpperCase() === 'ON_SITE')
      ? 'FIELD'
      : (input.workMode || 'ON_SITE').toUpperCase();

  // Preserve WAIVED/RESOLVED status if caller explicitly resolved the same discrepancy without resetting raw punches
  let discrepancyCode: string | null = null;
  let discrepancyStatus: 'NONE' | 'OPEN' | 'RESOLVED' | 'WAIVED' = 'NONE';
  const markDiscrepancy = (code: string) => {
    discrepancyCode = code;
    if (input.existingDiscrepancyStatus === 'WAIVED' || input.existingDiscrepancyStatus === 'RESOLVED') {
      discrepancyStatus = input.existingDiscrepancyStatus;
    } else {
      discrepancyStatus = 'OPEN';
    }
  };

  // Geofence / location integrity check
  const locFlags = (input.locationEvidence?.flags || '').toUpperCase();
  if (locFlags.includes('MOCKED')) {
    markDiscrepancy('MOCK_LOCATION');
  } else if (
    input.locationEvidence?.insidePlace === false &&
    !isWfh &&
    effectiveWorkMode === 'ON_SITE' &&
    input.policy.geofenceEnforcement === 'FLAG_DISCREPANCY'
  ) {
    markDiscrepancy('GEOFENCE_OUTSIDE');
  }

  // Case 1: Full-day approved leave (or two half-day approved leaves covering whole day)
  if (fullDayLeave || halfDayLeaves.length >= 2) {
    const leaveUnits = Prisma.Decimal.min(dec(1), dec(paidLeaveMinutes).dividedBy(minWorkMinutes));
    if (hasRawPunch) {
      markDiscrepancy('LEAVE_PUNCH_CONFLICT');
    }
    return {
      status: 'ON_LEAVE',
      workMode: effectiveWorkMode,
      checkInAt,
      checkOutAt,
      workMinutes,
      expectedMinutes: 0,
      breakMinutes,
      paidBreakMinutes,
      unpaidBreakMinutes,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
      rawOvertimeMinutes: 0,
      approvedOvertimeMinutes: 0,
      overtimeCategory: null,
      weekdayOvertimeMinutes: 0,
      weekendOvertimeMinutes: 0,
      holidayOvertimeMinutes: 0,
      nightOvertimeMinutes: 0,
      nightWorkMinutes: 0,
      paidLeaveMinutes: Math.min(minWorkMinutes, paidLeaveMinutes),
      unpaidLeaveMinutes: Math.min(minWorkMinutes, unpaidLeaveMinutes),
      payableUnits: roundDec(leaveUnits, 4).toNumber(),
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
      isOnDuty,
      reconciledLeaveId: primaryLeave?.id || null,
      leaveConflictStatus: hasRawPunch
        ? input.existingDiscrepancyStatus === 'WAIVED' || input.existingDiscrepancyStatus === 'RESOLVED'
          ? (input.existingDiscrepancyStatus as 'WAIVED' | 'RESOLVED')
          : 'DETECTED'
        : 'NONE',
      leaveConflictSummary: hasRawPunch
        ? {
            code: 'PUNCH_ON_FULL_DAY_LEAVE',
            leaveIds: leaves.map((l) => l.id),
            workMinutes,
            detail: 'Raw attendance punch recorded on full-day approved leave.',
          }
        : null,
      discrepancyCode,
      discrepancyStatus,
      calculationMeta: {
        engine: 'v2',
        tz,
        shiftId: shiftWithPolicy.id,
        shiftCode: shiftWithPolicy.code,
        holidayName: input.holidayName || null,
        hasRawPunchOnLeave: hasRawPunch,
        policyId: input.policy.policyId,
      },
    };
  }

  // Outside employment window takes precedence over holidays/weekly offs when unpunched
  if (!checkInAt && input.isOutsideEmploymentWindow && leaves.length === 0) {
    return {
      status: 'ABSENT',
      workMode: effectiveWorkMode,
      checkInAt: null,
      checkOutAt: null,
      workMinutes: 0,
      expectedMinutes: 0,
      breakMinutes: 0,
      paidBreakMinutes: 0,
      unpaidBreakMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
      rawOvertimeMinutes: 0,
      approvedOvertimeMinutes: 0,
      paidLeaveMinutes: 0,
      unpaidLeaveMinutes: 0,
      payableUnits: 0,
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh: false,
      isOnDuty: false,
      reconciledLeaveId: null,
      discrepancyCode: null,
      discrepancyStatus: 'NONE',
      calculationMeta: { engine: 'v2', tz, outsideEmploymentWindow: true, policyId: input.policy.policyId },
    };
  }

  // Case 2: Holiday or Weekly Off with NO punch
  if ((input.isHoliday || input.isWeeklyOff) && !checkInAt) {
    return {
      status: input.isHoliday ? 'HOLIDAY' : 'WEEKLY_OFF',
      workMode: effectiveWorkMode,
      checkInAt: null,
      checkOutAt: null,
      workMinutes: 0,
      expectedMinutes: 0,
      breakMinutes: 0,
      paidBreakMinutes: 0,
      unpaidBreakMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: 0,
      overtimeMinutes: 0,
      rawOvertimeMinutes: 0,
      approvedOvertimeMinutes: 0,
      paidLeaveMinutes,
      unpaidLeaveMinutes,
      payableUnits: 1,
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
      isOnDuty,
      reconciledLeaveId: primaryLeave?.id || null,
      discrepancyCode: null,
      discrepancyStatus: 'NONE',
      calculationMeta: {
        engine: 'v2',
        tz,
        shiftId: shiftWithPolicy.id,
        holidayName: input.holidayName || null,
        policyId: input.policy.policyId,
      },
    };
  }

  // Case 3: No check-in on a working day
  if (!checkInAt) {
    if (input.isOutsideEmploymentWindow && leaves.length === 0) {
      return {
        status: 'ABSENT',
        workMode: effectiveWorkMode,
        checkInAt: null,
        checkOutAt: null,
        workMinutes: 0,
        expectedMinutes: 0,
        breakMinutes: 0,
        paidBreakMinutes: 0,
        unpaidBreakMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        undertimeMinutes: 0,
        overtimeMinutes: 0,
        rawOvertimeMinutes: 0,
        approvedOvertimeMinutes: 0,
        paidLeaveMinutes: 0,
        unpaidLeaveMinutes: 0,
        payableUnits: 0,
        isHoliday: input.isHoliday,
        isWeeklyOff: input.isWeeklyOff,
        isWfh: false,
        isOnDuty: false,
        reconciledLeaveId: null,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
        calculationMeta: { engine: 'v2', tz, outsideEmploymentWindow: true, policyId: input.policy.policyId },
      };
    }

    if (isOnDuty) {
      return {
        status: isWfh ? 'REMOTE' : 'PRESENT',
        workMode: effectiveWorkMode,
        checkInAt: null,
        checkOutAt: null,
        workMinutes: minWorkMinutes,
        expectedMinutes: minWorkMinutes,
        breakMinutes: 0,
        paidBreakMinutes: 0,
        unpaidBreakMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        undertimeMinutes: 0,
        overtimeMinutes: 0,
        rawOvertimeMinutes: 0,
        approvedOvertimeMinutes: input.policy.overtimeEnabled ? Math.max(0, input.approvedOvertimeMinutes ?? 0) : 0,
        paidLeaveMinutes,
        unpaidLeaveMinutes,
        payableUnits: 1,
        isHoliday: input.isHoliday,
        isWeeklyOff: input.isWeeklyOff,
        isWfh,
        isOnDuty: true,
        reconciledLeaveId: primaryLeave?.id || null,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
        calculationMeta: {
          engine: 'v2',
          tz,
          onDutyApproved: true,
          shiftId: shiftWithPolicy.id,
          policyId: input.policy.policyId,
        },
      };
    }

    // Half-day leave with absent other half
    if (halfDayLeaves.length === 1) {
      const paidHalf = halfDayLeaves[0].isPaid ? 0.5 : 0;
      return {
        status: 'ON_LEAVE',
        workMode: effectiveWorkMode,
        checkInAt: null,
        checkOutAt: null,
        workMinutes: 0,
        expectedMinutes: Math.max(0, minWorkMinutes - paidLeaveMinutes - unpaidLeaveMinutes),
        breakMinutes: 0,
        paidBreakMinutes: 0,
        unpaidBreakMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        undertimeMinutes: Math.max(0, minWorkMinutes - paidLeaveMinutes - unpaidLeaveMinutes),
        overtimeMinutes: 0,
        rawOvertimeMinutes: 0,
        approvedOvertimeMinutes: 0,
        paidLeaveMinutes,
        unpaidLeaveMinutes,
        payableUnits: paidHalf,
        isHoliday: input.isHoliday,
        isWeeklyOff: input.isWeeklyOff,
        isWfh,
        isOnDuty: false,
        reconciledLeaveId: halfDayLeaves[0].id,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
        calculationMeta: {
          engine: 'v2',
          tz,
          halfDayLeaveNoWork: true,
          policyId: input.policy.policyId,
        },
      };
    }

    const effAbsPolicy = input.absencePolicyOverride ?? input.policy.absencePolicy ?? 'AUTO_ABSENT_LOP';
    if (effAbsPolicy === 'FLAG_FOR_REVIEW' && !input.regularized && leaves.length === 0) {
      markDiscrepancy('UNLOGGED_SCHEDULED_DAY');
    }

    return {
      status: 'ABSENT',
      workMode: effectiveWorkMode,
      checkInAt: null,
      checkOutAt: null,
      workMinutes: 0,
      expectedMinutes: minWorkMinutes,
      breakMinutes: 0,
      paidBreakMinutes: 0,
      unpaidBreakMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      undertimeMinutes: minWorkMinutes,
      overtimeMinutes: 0,
      rawOvertimeMinutes: 0,
      approvedOvertimeMinutes: 0,
      paidLeaveMinutes,
      unpaidLeaveMinutes,
      payableUnits: roundDec(dec(paidLeaveMinutes).dividedBy(minWorkMinutes), 4).toNumber(),
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
      isOnDuty: false,
      reconciledLeaveId: primaryLeave?.id || null,
      discrepancyCode,
      discrepancyStatus,
      calculationMeta: {
        engine: 'v2',
        tz,
        policyId: input.policy.policyId,
        absencePolicy: effAbsPolicy,
      },
    };
  }

  // Case 4: Checked in (possibly checked out)
  const shiftEarlyGrace = Math.max(shiftWithPolicy.earlyDepartureGraceMinutes ?? 0, input.policy.earlyDepartureGraceMinutes ?? 0);
  const openWorkSessions = (input.sessions || []).filter((s) => s.sessionType !== 'BREAK' && !s.endedAt);

  // Split-shift multi-segment evaluation (per-segment lateness, early exits, missing segment punch, optional vs mandatory)
  const splitSegmentBreakdown: Array<Record<string, unknown>> = [];
  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  let splitMissingSegmentPunch = false;

  if (isSplitShift && !input.isHoliday && !input.isWeeklyOff) {
    const bufferMs = 120 * 60_000;
    const allWorkIntervals: Array<{ startMs: number; endMs: number | null }> =
      (input.sessions || []).filter((s) => s.sessionType !== 'BREAK').length > 0
        ? (input.sessions || [])
            .filter((s) => s.sessionType !== 'BREAK')
            .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt ? s.endedAt.getTime() : null }))
        : checkInAt
          ? [{ startMs: checkInAt.getTime(), endMs: checkOutAt ? checkOutAt.getTime() : null }]
          : [];

    for (let i = 0; i < anchors.segmentAnchors.length; i += 1) {
      const seg = anchors.segmentAnchors[i];
      const prevSeg = i > 0 ? anchors.segmentAnchors[i - 1] : null;
      const nextSeg = i < anchors.segmentAnchors.length - 1 ? anchors.segmentAnchors[i + 1] : null;
      const segGrace = seg.graceMinutes ?? shiftWithPolicy.graceMinutes;
      const effSegStartCutoffMs = seg.startAnchor.getTime() + (segGrace + seg.flexibleStartMinutes) * 60_000;
      const effSegEndCutoffMs = seg.endAnchor.getTime() - (shiftEarlyGrace + seg.flexibleEndMinutes) * 60_000;
      const preBufferMs = prevSeg
        ? Math.min(30 * 60_000, Math.max(0, Math.floor((seg.startAnchor.getTime() - prevSeg.endAnchor.getTime()) / 2)))
        : 60 * 60_000;
      const postBufferMs = nextSeg
        ? Math.min(30 * 60_000, Math.max(0, Math.floor((nextSeg.startAnchor.getTime() - seg.endAnchor.getTime()) / 2)))
        : 60 * 60_000;
      const winStart = seg.startAnchor.getTime() - preBufferMs;
      const winEnd = seg.endAnchor.getTime() + postBufferMs;

      const overlappingSessions = allWorkIntervals.filter((w) => {
        const wEnd = w.endMs ?? now.getTime();
        return wEnd > winStart && w.startMs < winEnd;
      });
      const closedOverlaps = rawWorkIntervals.filter((w) => w.endMs > winStart && w.startMs < winEnd);
      const segWorkedMins = intersectIntervalMinutes(closedOverlaps, [{ startMs: winStart, endMs: winEnd }]);

      const earliestStart = overlappingSessions.length > 0 ? Math.min(...overlappingSessions.map((w) => w.startMs)) : null;
      const hasOpenSeg = overlappingSessions.some((w) => w.endMs === null);
      const latestEnd = !hasOpenSeg && overlappingSessions.length > 0
        ? Math.max(...overlappingSessions.map((w) => w.endMs ?? 0))
        : null;

      let segLate = 0;
      let segEarly = 0;
      let segMissingPunch = false;
      let segStatus = 'UPCOMING';

      if (earliestStart !== null) {
        if (earliestStart > effSegStartCutoffMs) {
          segLate = Math.max(0, Math.round((earliestStart - (seg.startAnchor.getTime() + seg.flexibleStartMinutes * 60_000)) / 60_000));
        }
        if (hasOpenSeg && now.getTime() > seg.endAnchor.getTime() + 2 * 3600_000 && !input.regularized) {
          segMissingPunch = true;
          splitMissingSegmentPunch = true;
          segStatus = 'MISSING_PUNCH';
        } else if (hasOpenSeg) {
          segStatus = 'IN_PROGRESS';
        } else if (latestEnd !== null) {
          if (latestEnd < effSegEndCutoffMs) {
            segEarly = Math.max(0, Math.round((seg.endAnchor.getTime() - seg.flexibleEndMinutes * 60_000 - latestEnd) / 60_000));
          }
          segStatus = 'COMPLETED';
        }
      } else if (now.getTime() > seg.endAnchor.getTime() + 2 * 3600_000) {
        if (seg.isOptional) {
          segStatus = 'OPTIONAL_SKIPPED';
        } else {
          segStatus = 'MISSED';
          if (!input.regularized) {
            segMissingPunch = true;
            splitMissingSegmentPunch = true;
          }
        }
      }

      if (!seg.isOptional) {
        lateMinutes += segLate;
        earlyLeaveMinutes += segEarly;
      }

      splitSegmentBreakdown.push({
        index: seg.index,
        id: seg.id,
        label: seg.label,
        startTime: seg.startTime,
        endTime: seg.endTime,
        isPaid: seg.isPaid,
        isOptional: seg.isOptional,
        expectedMinutes: seg.isOptional ? 0 : seg.durationMinutes,
        workedMinutes: segWorkedMins,
        lateMinutes: segLate,
        earlyLeaveMinutes: segEarly,
        missingPunch: segMissingPunch,
        status: segStatus,
      });
    }
  } else {
    // Non-split shift late & early exit calculation
    let effectiveLateCutoff = anchors.lateCutoff;
    if (halfDayLeaves.length === 1 && halfDayLeaves[0].halfDaySlot === 'FIRST_HALF') {
      const midMs = anchors.startAnchor.getTime() + Math.round((anchors.endAnchor.getTime() - anchors.startAnchor.getTime()) / 2);
      effectiveLateCutoff = new Date(midMs + shiftWithPolicy.graceMinutes * 60_000);
    }
    lateMinutes =
      input.isHoliday || input.isWeeklyOff
        ? 0
        : Math.max(0, Math.round((checkInAt.getTime() - effectiveLateCutoff.getTime()) / 60_000));

    if (checkOutAt && !input.isHoliday && !input.isWeeklyOff) {
      if ((shiftWithPolicy.shiftType || '').toUpperCase() === 'FLEXIBLE') {
        const targetWork = Math.max(30, minWorkMinutes - paidLeaveMinutes - unpaidLeaveMinutes);
        const rawEarly = Math.max(0, targetWork - workMinutes);
        earlyLeaveMinutes = rawEarly <= shiftEarlyGrace ? 0 : rawEarly - shiftEarlyGrace;
      } else {
        let targetEnd = anchors.endAnchor;
        if (halfDayLeaves.length === 1 && halfDayLeaves[0].halfDaySlot === 'SECOND_HALF') {
          targetEnd = new Date(
            anchors.startAnchor.getTime() + Math.round((anchors.endAnchor.getTime() - anchors.startAnchor.getTime()) / 2),
          );
        }
        const rawEarly = Math.max(0, Math.round((targetEnd.getTime() - checkOutAt.getTime()) / 60_000));
        earlyLeaveMinutes = rawEarly <= shiftEarlyGrace ? 0 : rawEarly - shiftEarlyGrace;
      }
    }
  }

  // Missing checkout or missing split segment punch detection once shift + buffer has elapsed
  const missingPunchDeadlineMs =
    checkInAt.getTime() + input.policy.requireCheckoutAfterHours * 3600_000;
  const shiftEndedMissingOut =
    (!checkOutAt && openWorkSessions.length >= 0 && now.getTime() > Math.max(anchors.endAnchor.getTime() + 4 * 3600_000, missingPunchDeadlineMs)) ||
    splitMissingSegmentPunch;
  if (shiftEndedMissingOut && !input.regularized) {
    markDiscrepancy(splitMissingSegmentPunch && checkOutAt ? 'MISSING_SEGMENT_PUNCH' : 'MISSING_PUNCH');
  }

  const overtimeEligibleWorkMinutes =
    input.policy.fieldPolicy?.travelOvertimeEligible === false
      ? Math.max(0, workMinutes - fieldBreakdown.payableTravelMinutes)
      : workMinutes;
  const rawOvertimeMinutes = input.policy.overtimeEnabled
    ? input.isHoliday || input.isWeeklyOff
      ? overtimeEligibleWorkMinutes
      : Math.max(0, overtimeEligibleWorkMinutes - shiftWithPolicy.overtimeThresholdMinutes)
    : 0;
  const approvedOvertimeMinutes = input.policy.overtimeEnabled
    ? input.policy.overtimeRequiresApproval
      ? Math.max(0, input.approvedOvertimeMinutes ?? 0)
      : rawOvertimeMinutes
    : 0;
  const overtimeMinutes = rawOvertimeMinutes;

  // Payable units & expected vs actual undertime calculation
  const expectedMinutes =
    input.isHoliday || input.isWeeklyOff
      ? 0
      : Math.max(0, minWorkMinutes - paidLeaveMinutes - unpaidLeaveMinutes);
  const undertimeMinutes = checkOutAt ? Math.max(0, expectedMinutes - workMinutes) : 0;
  const halfThresholdMins = shiftWithPolicy.halfDayMinutes || Math.round(minWorkMinutes * input.policy.halfDayThresholdRatio);
  let status: CalculatedAttendanceOutcome['status'] = isWfh ? 'REMOTE' : 'PRESENT';
  let workedUnits = 1;

  if (shiftEndedMissingOut && !input.regularized) {
    workedUnits = 0;
  } else if (checkOutAt && halfDayLeaves.length === 0) {
    if (hourlyLeaves.length === 0 && !input.isHoliday && !input.isWeeklyOff && workMinutes < halfThresholdMins) {
      if (workMinutes === 0 && !input.regularized) {
        status = 'ABSENT';
        workedUnits = 0;
      } else {
        status = 'HALF_DAY';
        workedUnits = 0.5;
      }
    } else if (
      hourlyLeaves.length > 0 &&
      !input.isHoliday &&
      !input.isWeeklyOff &&
      workMinutes + paidLeaveMinutes + unpaidLeaveMinutes < halfThresholdMins
    ) {
      status = 'HALF_DAY';
    } else if (!isWfh && lateMinutes > 0) {
      status = 'LATE';
    }
  } else if (!checkOutAt && !isWfh && lateMinutes > 0) {
    status = 'LATE';
  }

  let leaveConflictStatus: 'NONE' | 'DETECTED' | 'RESOLVED' | 'WAIVED' = 'NONE';
  let leaveConflictSummary: Record<string, unknown> | null = null;

  if (halfDayLeaves.length === 1) {
    status = 'HALF_DAY';
    const expectedOtherHalf = Math.round(minWorkMinutes * 0.4);
    const workedHalfUnit = !checkOutAt || workMinutes >= expectedOtherHalf ? 0.5 : 0;
    const paidLeaveHalfUnit = halfDayLeaves[0].isPaid ? 0.5 : 0;
    workedUnits = Math.min(1, workedHalfUnit + paidLeaveHalfUnit);
    if (checkInAt) {
      const pStartMs = checkInAt.getTime();
      const pEndMs = (checkOutAt || checkInAt).getTime();
      const midMs = Math.round((anchors.startAnchor.getTime() + anchors.endAnchor.getTime()) / 2);
      const slot = String(halfDayLeaves[0].halfDaySlot || 'FIRST_HALF').toUpperCase();
      const lvStartMs = slot === 'SECOND_HALF' ? midMs : anchors.startAnchor.getTime();
      const lvEndMs = slot === 'SECOND_HALF' ? anchors.endAnchor.getTime() : midMs;
      if (Math.min(pEndMs, lvEndMs) > Math.max(pStartMs, lvStartMs) + 15 * 60_000) {
        leaveConflictStatus =
          input.existingDiscrepancyStatus === 'WAIVED' || input.existingDiscrepancyStatus === 'RESOLVED'
            ? (input.existingDiscrepancyStatus as 'WAIVED' | 'RESOLVED')
            : 'DETECTED';
        leaveConflictSummary = {
          code: 'PUNCH_DURING_HALF_DAY_LEAVE',
          halfDaySlot: slot,
          leaveIds: [halfDayLeaves[0].id],
          detail: `Work punch overlapped ${slot} half-day leave window.`,
        };
      }
    }
  } else if (hourlyLeaves.length > 0 && checkOutAt) {
    const leavePaidUnits = dec(paidLeaveMinutes).dividedBy(minWorkMinutes);
    const workedRatio = Prisma.Decimal.min(dec(1), dec(workMinutes).dividedBy(minWorkMinutes));
    workedUnits = roundDec(Prisma.Decimal.min(dec(1), workedRatio.plus(leavePaidUnits)), 4).toNumber();
    if (checkInAt) {
      const pStartMs = checkInAt.getTime();
      const pEndMs = checkOutAt.getTime();
      const overlappingIds: string[] = [];
      for (const hl of hourlyLeaves) {
        if (!hl.startTime || !hl.endTime) continue;
        const hS = localDateTimeInTzToUtc(input.dateKey, hl.startTime, tz).getTime();
        const hE = localDateTimeInTzToUtc(input.dateKey, hl.endTime, tz).getTime();
        if (Math.min(pEndMs, hE) > Math.max(pStartMs, hS) + 5 * 60_000) {
          overlappingIds.push(hl.id);
        }
      }
      if (overlappingIds.length > 0) {
        leaveConflictStatus =
          input.existingDiscrepancyStatus === 'WAIVED' || input.existingDiscrepancyStatus === 'RESOLVED'
            ? (input.existingDiscrepancyStatus as 'WAIVED' | 'RESOLVED')
            : 'DETECTED';
        leaveConflictSummary = {
          code: 'PUNCH_DURING_HOURLY_LEAVE',
          leaveIds: overlappingIds,
          detail: 'Work punch overlapped hourly leave window.',
        };
      }
    }
  }

  return {
    status,
    workMode: effectiveWorkMode,
    checkInAt,
    checkOutAt,
    workMinutes,
    expectedMinutes,
    breakMinutes,
    paidBreakMinutes,
    unpaidBreakMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    undertimeMinutes,
    overtimeMinutes,
    rawOvertimeMinutes,
    approvedOvertimeMinutes,
    paidLeaveMinutes,
    unpaidLeaveMinutes,
    payableUnits: roundDec(workedUnits, 4).toNumber(),
    fieldWorkMinutes: fieldBreakdown.fieldWorkMinutes,
    travelMinutes: fieldBreakdown.payableTravelMinutes,
    officeMinutes: fieldBreakdown.officeMinutes,
    waitingMinutes: fieldBreakdown.payableWaitingMinutes,
    unclassifiedFieldMinutes: fieldBreakdown.unclassifiedFieldMinutes,
    isHoliday: input.isHoliday,
    isWeeklyOff: input.isWeeklyOff,
    isWfh,
    isOnDuty,
    reconciledLeaveId: primaryLeave?.id || null,
    leaveConflictStatus,
    leaveConflictSummary,
    discrepancyCode,
    discrepancyStatus,
    calculationMeta: {
      engine: 'v2',
      tz,
      shiftId: shiftWithPolicy.id,
      shiftCode: shiftWithPolicy.code,
      shiftVersion: shiftWithPolicy.shiftVersion ?? null,
      shiftType: shiftWithPolicy.shiftType,
      isOvernight: anchors.crossesMidnight,
      scheduledSplitGapMinutes: isSplitShift ? scheduledSplitGapMinutes : 0,
      splitSegments: isSplitShift ? splitSegmentBreakdown : null,
      policyId: input.policy.policyId,
      policyVersion: input.policy.policyVersion,
      holidayWork: Boolean(input.isHoliday && checkOutAt),
      weeklyOffWork: Boolean(input.isWeeklyOff && checkOutAt),
      holidayName: input.holidayName || null,
      regularized: Boolean(input.regularized),
      onDutyApproved: isOnDuty,
      geofenceInside: input.locationEvidence?.insidePlace ?? null,
      fieldBreakdown: {
        coreWorkMinutes,
        fieldWorkMinutes: fieldBreakdown.fieldWorkMinutes,
        officeMinutes: fieldBreakdown.officeMinutes,
        rawTravelMinutes: fieldBreakdown.rawTravelMinutes,
        payableTravelMinutes: fieldBreakdown.payableTravelMinutes,
        waitingMinutes: fieldBreakdown.waitingMinutes,
        payableWaitingMinutes: fieldBreakdown.payableWaitingMinutes,
        unclassifiedFieldMinutes: fieldBreakdown.unclassifiedFieldMinutes,
      },
    },
  };
}

export interface ShiftAssignmentCandidate {
  id: string;
  scopeType: string;
  employeeId?: string | null;
  teamId?: string | null;
  departmentId?: string | null;
  branchId?: string | null;
  workLocation?: string | null;
  rotationGroup?: string | null;
  rotationCycleDays?: number | null;
  rotationOrder?: number | null;
  effectiveFrom: Date;
  shift?: any;
}

/**
 * Deterministic shift resolver supporting scope hierarchy (Employee -> Team -> Dept -> Branch -> Location)
 * plus multi-assignment rotational cycles (rotationGroup, rotationCycleDays, rotationOrder).
 * Shared across live Attendance reconciliation and HRMS Weekly Roster generation.
 */
export function resolveAssignedShiftAssignment<T extends ShiftAssignmentCandidate>(
  assignments: T[],
  employee: { id: string; teamId?: string | null; departmentId?: string | null; branchId?: string | null; workLocation?: string | null },
  dateUtc: Date,
): T | null {
  const rank = (a: T): number => {
    const t = (a.scopeType || '').toUpperCase();
    if (t === 'EMPLOYEE' && a.employeeId === employee.id) return 1;
    if (t === 'TEAM' && employee.teamId && a.teamId === employee.teamId) return 2;
    if (t === 'DEPARTMENT' && employee.departmentId && a.departmentId === employee.departmentId) return 3;
    if (t === 'BRANCH' && employee.branchId && a.branchId === employee.branchId) return 4;
    if (t === 'LOCATION' && employee.workLocation && a.workLocation === employee.workLocation) return 5;
    return 999;
  };

  const ranked = assignments
    .filter((a) => rank(a) < 999 && a.shift && !a.shift.deletedAt && a.shift.isActive)
    .map((a) => ({ a, r: rank(a) }));
  if (ranked.length === 0) return null;

  const bestRank = Math.min(...ranked.map((x) => x.r));
  const candidates = ranked
    .filter((x) => x.r === bestRank)
    .map((x) => x.a)
    .sort((a, b) => {
      const ordDiff = (a.rotationOrder ?? Number.MAX_SAFE_INTEGER) - (b.rotationOrder ?? Number.MAX_SAFE_INTEGER);
      if (ordDiff !== 0) return ordDiff;
      return new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime();
    });

  const first = candidates[0];
  if (
    candidates.length > 1 &&
    ((first.shift?.shiftType || '').toUpperCase() === 'ROTATIONAL' || candidates.some((c) => Boolean(c.rotationGroup)))
  ) {
    const groupKey = first.rotationGroup || null;
    const pool = groupKey ? candidates.filter((c) => c.rotationGroup === groupKey) : candidates;
    if (pool.length > 1) {
      const cycle = Math.max(1, pool[0].rotationCycleDays || 7);
      const anchorMs = Math.min(...pool.map((c) => dateKeyToUtcDate(new Date(c.effectiveFrom).toISOString().slice(0, 10)).getTime()));
      const dayDiff = Math.max(0, Math.floor((dateUtc.getTime() - anchorMs) / 86_400_000));
      const slot = Math.floor(dayDiff / cycle) % pool.length;
      return pool[slot];
    }
  }
  return first;
}

function mergeTimeIntervals(intervals: Array<{ startMs: number; endMs: number }>): Array<{ startMs: number; endMs: number }> {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return [];
  const merged: Array<{ startMs: number; endMs: number }> = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    if (valid[i].startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, valid[i].endMs);
    } else {
      merged.push({ ...valid[i] });
    }
  }
  return merged;
}

function sumIntervalMinutes(intervals: Array<{ startMs: number; endMs: number }>): number {
  const totalMs = intervals.reduce((sum, i) => sum + Math.max(0, i.endMs - i.startMs), 0);
  return Math.max(0, Math.round(totalMs / 60_000));
}

function intersectIntervalMinutes(
  a: Array<{ startMs: number; endMs: number }>,
  b: Array<{ startMs: number; endMs: number }>,
): number {
  let overlapMs = 0;
  for (const x of a) {
    for (const y of b) {
      const start = Math.max(x.startMs, y.startMs);
      const end = Math.min(x.endMs, y.endMs);
      if (end > start) overlapMs += end - start;
    }
  }
  return Math.max(0, Math.round(overlapMs / 60_000));
}

function parseJsonObj(value: unknown): Record<string, any> {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};
}

function toFiniteInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function toFiniteFloat(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
