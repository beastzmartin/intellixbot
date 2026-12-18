import { Prisma } from '@prisma/client';
import { dec, decToNum, roundDec } from '../../../common/utils/decimal.util';
import { resolveSplitSegmentAnchors } from './attendance-calculator';
import {
  addDaysToDateKey,
  isEmployeeEligibleOnDateKey,
  NormalizedEmployeeContext,
  parseDateKeyUtc,
} from './attendance-command-center.domain';
import { formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';

export const CALENDAR_VIEW_MODES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'] as const;
export type CalendarViewMode = (typeof CALENDAR_VIEW_MODES)[number];

export const CALENDAR_DISPLAY_MODES = [
  'ATTENDANCE',
  'WORKING_HOURS',
  'SHIFT',
  'LEAVE_HOLIDAY',
  'VERIFICATION',
  'PAYROLL',
] as const;
export type CalendarDisplayMode = (typeof CALENDAR_DISPLAY_MODES)[number];

export const HEATMAP_METRICS = [
  'STATUS',
  'WORK_HOURS',
  'CONSISTENCY',
  'LATE',
  'OVERTIME',
  'ABSENT',
  'LEAVE',
  'EXCEPTIONS',
] as const;
export type HeatmapMetric = (typeof HEATMAP_METRICS)[number];

export const MATRIX_GROUP_BY = ['NONE', 'DEPARTMENT', 'BRANCH', 'TEAM', 'SHIFT'] as const;
export type MatrixGroupBy = (typeof MATRIX_GROUP_BY)[number];

export type CalendarDayStatus =
  | 'PRESENT'
  | 'LATE'
  | 'ABSENT'
  | 'HALF_DAY'
  | 'ON_LEAVE'
  | 'HOLIDAY'
  | 'WEEKLY_OFF'
  | 'WFH'
  | 'REMOTE'
  | 'FIELD'
  | 'ON_DUTY'
  | 'MISSING_PUNCH'
  | 'PENDING_VERIFICATION'
  | 'PENDING_CORRECTION'
  | 'NOT_CHECKED_IN'
  | 'UPCOMING_SHIFT'
  | 'NOT_SCHEDULED';

export type CalendarDataOrigin =
  | 'PERSISTED'
  | 'DERIVED_ABSENT'
  | 'UPCOMING_SHIFT'
  | 'ON_LEAVE'
  | 'HOLIDAY'
  | 'WEEKLY_OFF'
  | 'NOT_SCHEDULED'
  | 'OUTSIDE_EMPLOYMENT';

export interface CalendarScheduleOverlay {
  shift: {
    id: string | null;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    graceMinutes: number;
    expectedMinutes: number;
    weeklyOffDays: number[];
    paidBreakMinutes: number;
    breakMinutes: number;
    splitSegments?: Array<{
      index: number;
      id: string;
      label: string;
      startTime: string;
      endTime: string;
      isPaid: boolean;
      isOptional: boolean;
    }>;
  };
  shiftVersion?: number | null;
  scheduledToWork: boolean;
  isHoliday: boolean;
  holidayName?: string | null;
  isWeeklyOff: boolean;
  hasRosterOverride?: boolean;
  rosterDayType?: string | null;
  shiftStartUtc: Date;
  shiftEndUtc: Date;
}

export interface CalendarCellIndicators {
  hasRemote: boolean;
  hasField: boolean;
  hasWfh: boolean;
  hasOnDuty: boolean;
  hasPartialLeave: boolean;
  hasSplitShift: boolean;
  hasOvernightShift: boolean;
  hasRosterOverride: boolean;
  hasShiftSwap: boolean;
  hasCompOff: boolean;
  hasOvertime: boolean;
  hasUndertime: boolean;
  hasOpenException: boolean;
  hasPendingCorrection: boolean;
  hasApprovedCorrection: boolean;
  hasVerificationIssue: boolean;
  isOfflinePending: boolean;
  isPeriodLocked: boolean;
  hasRetroAdjustment: boolean;
  currentlyWorking: boolean;
  onBreak: boolean;
}

export interface CalendarDayCell {
  dateKey: string;
  dayOfMonth: number;
  isoWeekday: number;
  employeeId: string;
  recordId: string | null;
  dataOrigin: CalendarDataOrigin;
  isFuture: boolean;
  isToday: boolean;
  isPast: boolean;
  primaryStatus: CalendarDayStatus;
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
  indicators: CalendarCellIndicators;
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
  expectedWorkingDaysToDate: number;
  /** Semantic classification note separating mutually exclusive status counts from overlapping indicator counts. */
  semantics: {
    mutuallyExclusiveStatusFields: string[];
    overlappingIndicatorFields: string[];
  };
}

export interface DailyTimelineEntry {
  id: string;
  kind:
    | 'WORK_SESSION'
    | 'PAID_BREAK'
    | 'UNPAID_BREAK'
    | 'PUNCH_EVENT'
    | 'SHIFT_SEGMENT'
    | 'SHIFT_GAP'
    | 'OVERTIME'
    | 'PARTIAL_LEAVE'
    | 'MISSING_PUNCH'
    | 'VERIFICATION_ISSUE'
    | 'MANUAL_ADJUSTMENT'
    | 'OFFLINE_EVENT';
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

function getIsoWeekdayForKey(dateKey: string): number {
  const day = parseDateKeyUtc(dateKey).getUTCDay();
  return day === 0 ? 7 : day;
}

function round2(val: Prisma.Decimal.Value | number): number {
  return roundDec(dec(val), 2).toNumber();
}

export function enumerateDateKeys(fromKey: string, toKey: string, maxDays = 367): string[] {
  const keys: string[] = [];
  let cursor = fromKey;
  let guard = 0;
  while (cursor <= toKey && guard < maxDays) {
    keys.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
    guard += 1;
  }
  return keys;
}

export function deriveCalendarDayCell(params: {
  employee: NormalizedEmployeeContext;
  dateKey: string;
  todayKey: string;
  timezone: string;
  record?: any | null;
  openSessions?: any[];
  leaves?: any[];
  workforceRequests?: any[];
  reviews?: any[];
  offlinePendingCount?: number;
  schedule: CalendarScheduleOverlay;
  policyMeta?: { policyId: string | null; policyName: string | null; versionNumber?: number | null };
  periodInfo?: { id: string; periodKey: string; status: string; version?: number | null } | null;
  hasRetroAdjustment?: boolean;
}): CalendarDayCell {
  const {
    employee,
    dateKey,
    todayKey,
    timezone,
    record,
    openSessions = [],
    leaves = [],
    workforceRequests = [],
    reviews = [],
    offlinePendingCount = 0,
    schedule,
    policyMeta,
    periodInfo,
    hasRetroAdjustment = false,
  } = params;

  const isFuture = dateKey > todayKey;
  const isToday = dateKey === todayKey;
  const isPast = dateKey < todayKey;
  const dayOfMonth = Number(dateKey.slice(8, 10));
  const isoWeekday = getIsoWeekdayForKey(dateKey);
  const eligible = isEmployeeEligibleOnDateKey(employee, dateKey, timezone);

  // Classify leaves overlapping this day cleanly (approved takes precedence over pending)
  const approvedLeaves = leaves.filter((l) => String(l.status).toUpperCase() === 'APPROVED');
  const pendingLeaves = leaves.filter((l) => String(l.status).toUpperCase() === 'PENDING');
  const primaryLeave = approvedLeaves[0] || pendingLeaves[0] || null;
  const approvedLeaveMode = approvedLeaves[0]?.durationMode
    ? String(approvedLeaves[0].durationMode).toUpperCase()
    : approvedLeaves.length > 0
      ? 'FULL_DAY'
      : null;
  const hasApprovedFullLeave = approvedLeaveMode === 'FULL_DAY';
  const hasApprovedHalfLeave = approvedLeaveMode === 'HALF_DAY';
  const hasApprovedHourlyLeave = approvedLeaveMode === 'HOURLY';
  const hasPartialLeave = hasApprovedHalfLeave || hasApprovedHourlyLeave;

  let leaveIsPaid = Boolean(primaryLeave?.leaveTypeConfig?.isPaid ?? primaryLeave?.leaveType !== 'UNPAID');
  if (approvedLeaves.length > 0) {
    leaveIsPaid = approvedLeaves.some((l) => (l.leaveTypeConfig ? l.leaveTypeConfig.isPaid !== false : l.leaveType !== 'UNPAID'));
  }

  // Workforce requests for this day
  const regReqs = workforceRequests.filter((r) => r.requestType === 'ATTENDANCE_REGULARIZATION');
  const pendingRegReq = regReqs.find((r) => r.status === 'PENDING') || null;
  const approvedRegReq = regReqs.find((r) => r.status === 'APPROVED') || null;
  const latestRegReq = regReqs[0] || null;

  const approvedWfh = workforceRequests.some((r) => r.requestType === 'WORK_FROM_HOME' && r.status === 'APPROVED');
  const approvedOnDuty = workforceRequests.some((r) => r.requestType === 'ON_DUTY' && r.status === 'APPROVED');
  const hasShiftSwap = workforceRequests.some((r) =>
    ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT', 'SHIFT_CHANGE', 'EMERGENCY_SHIFT_CHANGE'].includes(r.requestType) &&
    r.status === 'APPROVED',
  );
  const hasCompOff =
    workforceRequests.some((r) => r.requestType === 'COMP_OFF' && r.status === 'APPROVED') ||
    Number(record?.calculationMeta?.compOffEarnedDays || 0) > 0;

  const pendingReviewsCount = reviews.filter((r) => ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'].includes(r.status)).length;
  const failedOrFlaggedVerification =
    pendingReviewsCount > 0 ||
    ['FAILED', 'FLAGGED', 'REVIEW_REQUIRED'].includes(String(record?.verificationStatus || '').toUpperCase());

  const activeWorkSess = openSessions.find((s) => s.sessionType !== 'BREAK' && !s.endedAt);
  const activeBreakSess = openSessions.find((s) => s.sessionType === 'BREAK' && !s.endedAt);

  const periodKey = dateKey.slice(0, 7);
  const periodStatus = periodInfo?.status || (record?.payrollLockedAt ? 'LOCKED' : 'OPEN');
  const isPeriodLocked =
    Boolean(record?.payrollLockedAt || record?.periodLockedAt) ||
    periodStatus === 'LOCKED';

  const shiftVersion =
    record?.shiftVersion != null
      ? Number(record.shiftVersion)
      : schedule.shift
        ? Number((schedule.shift as any).currentVersion ?? 1)
        : null;

  const sessions = Array.isArray(record?.sessions) ? record.sessions : [];
  const recWorkMode = record?.workMode || (approvedWfh ? 'WFH' : schedule.rosterDayType === 'REMOTE' ? 'REMOTE' : null);

  let primaryStatus: CalendarDayStatus = 'NOT_SCHEDULED';
  let dataOrigin: CalendarDataOrigin = 'NOT_SCHEDULED';
  let payableUnits = record?.payableUnits != null ? decToNum(record.payableUnits, 4) : 0;

  if (!eligible) {
    primaryStatus = 'NOT_SCHEDULED';
    dataOrigin = 'OUTSIDE_EMPLOYMENT';
    payableUnits = 0;
  } else if (record) {
    dataOrigin = 'PERSISTED';
    const rawSt = String(record.status || '').toUpperCase();
    const discOpenMissing = record.discrepancyCode === 'MISSING_PUNCH' && record.discrepancyStatus === 'OPEN';

    if (discOpenMissing || rawSt === 'MISSING_PUNCH') {
      primaryStatus = 'MISSING_PUNCH';
    } else if (pendingRegReq && ['ABSENT', 'MISSING_PUNCH', 'NOT_CHECKED_IN'].includes(rawSt)) {
      primaryStatus = 'PENDING_CORRECTION';
    } else if (offlinePendingCount > 0 || (pendingReviewsCount > 0 && ['PENDING', 'UNVERIFIED', 'PENDING_VERIFICATION'].includes(rawSt))) {
      primaryStatus = 'PENDING_VERIFICATION';
    } else if (rawSt === 'LATE' || (record.isLate && ['PRESENT', 'WORK_FROM_HOME', 'WFH', 'REMOTE', 'FIELD'].includes(rawSt))) {
      primaryStatus = 'LATE';
    } else if (rawSt === 'HALF_DAY') {
      primaryStatus = 'HALF_DAY';
    } else if (rawSt === 'ABSENT') {
      primaryStatus = hasApprovedFullLeave ? 'ON_LEAVE' : pendingRegReq ? 'PENDING_CORRECTION' : 'ABSENT';
    } else if (rawSt === 'ON_LEAVE' || (hasApprovedFullLeave && Number(record.workMinutes || 0) === 0)) {
      primaryStatus = 'ON_LEAVE';
    } else if (rawSt === 'HOLIDAY') {
      primaryStatus = 'HOLIDAY';
    } else if (rawSt === 'WEEKLY_OFF' || rawSt === 'WEEK_OFF') {
      primaryStatus = 'WEEKLY_OFF';
    } else if (rawSt === 'ON_DUTY' || (record.isOnDuty && Number(record.workMinutes || 0) >= 0)) {
      primaryStatus = 'ON_DUTY';
    } else if (rawSt === 'WFH' || (rawSt === 'PRESENT' && (record.isWfh || recWorkMode === 'WFH'))) {
      primaryStatus = 'WFH';
    } else if (rawSt === 'REMOTE' || (rawSt === 'PRESENT' && recWorkMode === 'REMOTE')) {
      primaryStatus = 'REMOTE';
    } else if (rawSt === 'FIELD' || (rawSt === 'PRESENT' && recWorkMode === 'FIELD')) {
      primaryStatus = 'FIELD';
    } else if (rawSt === 'PRESENT') {
      primaryStatus = 'PRESENT';
    } else if (schedule.isHoliday) {
      primaryStatus = 'HOLIDAY';
    } else if (schedule.isWeeklyOff) {
      primaryStatus = 'WEEKLY_OFF';
    } else {
      primaryStatus = isFuture ? 'UPCOMING_SHIFT' : isToday ? 'NOT_CHECKED_IN' : 'ABSENT';
    }
  } else {
    // No persisted AttendanceRecord for employee + operationalDateKey
    if (hasApprovedFullLeave) {
      primaryStatus = 'ON_LEAVE';
      dataOrigin = 'ON_LEAVE';
      payableUnits = leaveIsPaid ? 1 : 0;
    } else if (schedule.isHoliday) {
      primaryStatus = 'HOLIDAY';
      dataOrigin = 'HOLIDAY';
      payableUnits = 1;
    } else if (schedule.isWeeklyOff) {
      primaryStatus = 'WEEKLY_OFF';
      dataOrigin = 'WEEKLY_OFF';
      payableUnits = 1;
    } else if (!schedule.scheduledToWork) {
      primaryStatus = 'NOT_SCHEDULED';
      dataOrigin = 'NOT_SCHEDULED';
      payableUnits = 0;
    } else if (pendingRegReq) {
      primaryStatus = 'PENDING_CORRECTION';
      dataOrigin = isPast ? 'DERIVED_ABSENT' : 'UPCOMING_SHIFT';
      payableUnits = hasApprovedHalfLeave ? (leaveIsPaid ? 0.5 : 0) : 0;
    } else if (offlinePendingCount > 0) {
      primaryStatus = 'PENDING_VERIFICATION';
      dataOrigin = 'UPCOMING_SHIFT';
      payableUnits = 0;
    } else if (approvedOnDuty && !isFuture) {
      primaryStatus = 'ON_DUTY';
      dataOrigin = 'UPCOMING_SHIFT';
      payableUnits = 1;
    } else if (hasApprovedHalfLeave && isFuture) {
      primaryStatus = 'ON_LEAVE';
      dataOrigin = 'ON_LEAVE';
      payableUnits = leaveIsPaid ? 0.5 : 0;
    } else if (isFuture) {
      // Never classify future dates as absent
      primaryStatus = 'UPCOMING_SHIFT';
      dataOrigin = 'UPCOMING_SHIFT';
      payableUnits = 0;
    } else if (isToday) {
      // Never classify today while awaiting shift check-in as absent
      primaryStatus = activeBreakSess || activeWorkSess ? 'PRESENT' : 'NOT_CHECKED_IN';
      dataOrigin = 'UPCOMING_SHIFT';
      payableUnits = 0;
    } else {
      primaryStatus = hasApprovedHalfLeave ? 'HALF_DAY' : 'ABSENT';
      dataOrigin = 'DERIVED_ABSENT';
      payableUnits = hasApprovedHalfLeave && leaveIsPaid ? 0.5 : 0;
    }
  }

  const paidBreakMinutes = Number(record?.paidBreakMinutes ?? 0);
  const unpaidBreakMinutes = Number(record?.unpaidBreakMinutes ?? Math.max(0, Number(record?.breakMinutes ?? 0) - paidBreakMinutes));
  const grossMinutes =
    record?.grossMinutes != null
      ? Number(record.grossMinutes)
      : Number(record?.workMinutes ?? 0) + paidBreakMinutes + unpaidBreakMinutes;
  const workMinutes = Number(record?.workMinutes ?? 0);
  const expectedMinutes =
    record?.expectedMinutes != null
      ? Number(record.expectedMinutes)
      : schedule.scheduledToWork && eligible && !hasApprovedFullLeave
        ? hasApprovedHalfLeave
          ? Math.round((schedule.shift?.expectedMinutes ?? 480) / 2)
          : Number(schedule.shift?.expectedMinutes ?? 480)
        : 0;
  const rawOvertimeMinutes = Number(record?.rawOvertimeMinutes ?? record?.overtimeMinutes ?? 0);
  const approvedOvertimeMinutes = Number(record?.approvedOvertimeMinutes ?? 0);
  const undertimeMinutes = Number(record?.undertimeMinutes ?? 0);
  const lateMinutes = Number(record?.lateMinutes ?? 0);
  const earlyDepartureMinutes = Number(record?.earlyDepartureMinutes ?? 0);
  const openException =
    record?.discrepancyStatus === 'OPEN' ||
    primaryStatus === 'MISSING_PUNCH' ||
    pendingReviewsCount > 0;

  return {
    dateKey,
    dayOfMonth,
    isoWeekday,
    employeeId: employee.id,
    recordId: record?.id || null,
    dataOrigin,
    isFuture,
    isToday,
    isPast,
    primaryStatus,
    persistedStatus: record?.status ?? null,
    liveState: isToday
      ? activeBreakSess
        ? 'ON_BREAK'
        : activeWorkSess
          ? 'WORKING'
          : record?.checkOutAt
            ? 'CHECKED_OUT'
            : 'NOT_CHECKED_IN'
      : null,
    workMode: recWorkMode,
    scheduledToWork: eligible && schedule.scheduledToWork,
    isHoliday: Boolean(schedule.isHoliday || record?.isHoliday),
    holidayName: schedule.holidayName ?? null,
    isWeeklyOff: Boolean(schedule.isWeeklyOff || record?.isWeeklyOff),
    leave: {
      hasLeave: Boolean(primaryLeave),
      hasApprovedLeave: approvedLeaves.length > 0,
      hasPendingLeave: approvedLeaves.length === 0 && pendingLeaves.length > 0,
      status: primaryLeave?.status ?? null,
      durationMode: primaryLeave?.durationMode ?? null,
      leaveType: primaryLeave?.leaveType ?? null,
      isPaid: leaveIsPaid,
      halfDaySlot: primaryLeave?.halfDaySlot ?? null,
      startTime: primaryLeave?.startTime ?? null,
      endTime: primaryLeave?.endTime ?? null,
      totalDays: primaryLeave?.totalDays != null ? Number(primaryLeave.totalDays) : hasApprovedHalfLeave ? 0.5 : hasApprovedFullLeave ? 1 : 0,
      totalHours: primaryLeave?.totalHours != null ? Number(primaryLeave.totalHours) : null,
    },
    shift: {
      id: schedule.shift?.id ?? null,
      name: schedule.shift?.name ?? 'Workspace Hours',
      shiftType: schedule.shift?.shiftType ?? 'FIXED',
      startTime: schedule.shift?.startTime ?? '09:00',
      endTime: schedule.shift?.endTime ?? '18:00',
      isOvernight: Boolean(schedule.shift?.isOvernight),
      version: shiftVersion,
      hasSplitSegments: Boolean(schedule.shift?.shiftType === 'SPLIT' || (schedule.shift?.splitSegments && schedule.shift.splitSegments.length > 0)),
    },
    policy: {
      policyId: policyMeta?.policyId ?? record?.calculationMeta?.policyId ?? null,
      policyName: policyMeta?.policyName ?? record?.calculationMeta?.policyName ?? null,
      versionNumber: policyMeta?.versionNumber ?? record?.calculationMeta?.policyVersionNumber ?? null,
    },
    hours: {
      expectedMinutes,
      grossMinutes,
      workMinutes,
      paidBreakMinutes,
      unpaidBreakMinutes,
      rawOvertimeMinutes,
      approvedOvertimeMinutes,
      undertimeMinutes,
      lateMinutes,
      earlyDepartureMinutes,
    },
    punches: {
      firstCheckInAt: record?.checkInAt ? new Date(record.checkInAt).toISOString() : null,
      lastCheckOutAt: record?.checkOutAt ? new Date(record.checkOutAt).toISOString() : null,
      rawCheckInAt: record?.rawCheckInAt ? new Date(record.rawCheckInAt).toISOString() : null,
      rawCheckOutAt: record?.rawCheckOutAt ? new Date(record.rawCheckOutAt).toISOString() : null,
      sessionCount: sessions.length,
      captureSource: record?.rawSource ?? record?.source ?? null,
      captureMethod: sessions[0]?.method ?? null,
    },
    verification: {
      status: record?.verificationStatus ?? null,
      riskLevel: record?.riskLevel ?? null,
      riskScore: record?.riskScore != null ? Number(record.riskScore) : null,
      pendingReviewsCount,
      hasIssue: failedOrFlaggedVerification,
    },
    correction: {
      hasPending: Boolean(pendingRegReq),
      hasApproved: Boolean(approvedRegReq),
      latestRequestId: latestRegReq?.id ?? null,
      latestStatus: latestRegReq?.status ?? null,
      category: latestRegReq?.payload?.correctionCategory ?? null,
    },
    discrepancy: {
      code: record?.discrepancyCode ?? null,
      status: record?.discrepancyStatus ?? null,
    },
    payroll: {
      periodKey,
      periodStatus,
      isLocked: isPeriodLocked,
      payableUnits,
      hasRetroAdjustment,
    },
    indicators: {
      hasRemote: primaryStatus === 'REMOTE' || recWorkMode === 'REMOTE',
      hasField: primaryStatus === 'FIELD' || recWorkMode === 'FIELD',
      hasWfh: primaryStatus === 'WFH' || approvedWfh || recWorkMode === 'WFH',
      hasOnDuty: primaryStatus === 'ON_DUTY' || approvedOnDuty,
      hasPartialLeave,
      hasSplitShift: Boolean(schedule.shift?.shiftType === 'SPLIT' || (schedule.shift?.splitSegments && schedule.shift.splitSegments.length > 0)),
      hasOvernightShift: Boolean(schedule.shift?.isOvernight),
      hasRosterOverride: Boolean(schedule.hasRosterOverride),
      hasShiftSwap,
      hasCompOff,
      hasOvertime: rawOvertimeMinutes > 0 || approvedOvertimeMinutes > 0,
      hasUndertime: undertimeMinutes > 0,
      hasOpenException: openException,
      hasPendingCorrection: Boolean(pendingRegReq),
      hasApprovedCorrection: Boolean(approvedRegReq),
      hasVerificationIssue: failedOrFlaggedVerification,
      isOfflinePending: offlinePendingCount > 0,
      isPeriodLocked,
      hasRetroAdjustment,
      currentlyWorking: Boolean(activeWorkSess && !activeBreakSess),
      onBreak: Boolean(activeBreakSess),
    },
  };
}

export function summarizeEmployeeCalendarPeriod(
  cells: CalendarDayCell[],
  fromKey: string,
  toKey: string,
): CalendarPeriodSummary {
  let scheduledWorkingDays = 0;
  let presentDays = 0;
  let halfDays = 0;
  let absentDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let holidayDays = 0;
  let weeklyOffDays = 0;
  let notScheduledDays = 0;
  let upcomingDays = 0;

  let remoteAndFieldDays = 0;
  let onDutyDays = 0;
  let lateOccurrences = 0;
  let earlyDepartureOccurrences = 0;
  let missingPunchCount = 0;
  let openExceptionsCount = 0;
  let pendingCorrectionCount = 0;
  let pendingVerificationCount = 0;

  let totalExpectedMinutes = 0;
  let totalActualMinutes = 0;
  let totalGrossMinutes = 0;
  let totalPaidBreakMinutes = 0;
  let totalUnpaidBreakMinutes = 0;
  let totalRawOvertimeMinutes = 0;
  let totalApprovedOvertimeMinutes = 0;
  let totalUndertimeMinutes = 0;
  let payableUnits = 0;
  let expectedWorkingDaysToDate = 0;
  let presentFullAndHalfForRate = 0;
  let onTimePresentCount = 0;

  for (const c of cells) {
    if (c.scheduledToWork) {
      scheduledWorkingDays += 1;
      if (!c.isFuture) expectedWorkingDaysToDate += 1;
    }

    // Mutually exclusive primary day classification buckets
    switch (c.primaryStatus) {
      case 'PRESENT':
      case 'LATE':
      case 'WFH':
      case 'REMOTE':
      case 'FIELD':
      case 'ON_DUTY':
        presentDays += 1;
        presentFullAndHalfForRate += 1;
        if (c.primaryStatus !== 'LATE' && c.hours.lateMinutes === 0) onTimePresentCount += 1;
        break;
      case 'HALF_DAY':
        halfDays += 1;
        presentFullAndHalfForRate += 0.5;
        if (c.leave.hasApprovedLeave && c.leave.durationMode === 'HALF_DAY') {
          if (c.leave.isPaid) paidLeaveDays += 0.5;
          else unpaidLeaveDays += 0.5;
        }
        break;
      case 'ABSENT':
        absentDays += 1;
        break;
      case 'ON_LEAVE':
        if (c.leave.hasApprovedLeave && c.leave.durationMode === 'HALF_DAY') {
          if (c.leave.isPaid) paidLeaveDays += 0.5;
          else unpaidLeaveDays += 0.5;
        } else if (c.leave.isPaid) {
          paidLeaveDays += 1;
        } else {
          unpaidLeaveDays += 1;
        }
        break;
      case 'HOLIDAY':
        holidayDays += 1;
        break;
      case 'WEEKLY_OFF':
        weeklyOffDays += 1;
        break;
      case 'MISSING_PUNCH':
        missingPunchCount += 1;
        presentFullAndHalfForRate += c.hours.workMinutes > 0 ? 1 : 0;
        break;
      case 'PENDING_VERIFICATION':
        pendingVerificationCount += 1;
        break;
      case 'PENDING_CORRECTION':
        pendingCorrectionCount += 1;
        break;
      case 'UPCOMING_SHIFT':
      case 'NOT_CHECKED_IN':
        upcomingDays += 1;
        break;
      case 'NOT_SCHEDULED':
      default:
        notScheduledDays += 1;
        break;
    }

    // Overlapping indicators
    if (c.indicators.hasRemote || c.indicators.hasField || c.indicators.hasWfh) {
      remoteAndFieldDays += 1;
    }
    if (c.indicators.hasOnDuty) onDutyDays += 1;
    if (c.hours.lateMinutes > 0 || c.primaryStatus === 'LATE') lateOccurrences += 1;
    if (c.hours.earlyDepartureMinutes > 0) earlyDepartureOccurrences += 1;
    if (c.indicators.hasOpenException) openExceptionsCount += 1;

    totalExpectedMinutes += c.hours.expectedMinutes;
    totalActualMinutes += c.hours.workMinutes;
    totalGrossMinutes += c.hours.grossMinutes;
    totalPaidBreakMinutes += c.hours.paidBreakMinutes;
    totalUnpaidBreakMinutes += c.hours.unpaidBreakMinutes;
    totalRawOvertimeMinutes += c.hours.rawOvertimeMinutes;
    totalApprovedOvertimeMinutes += c.hours.approvedOvertimeMinutes;
    totalUndertimeMinutes += c.hours.undertimeMinutes;
    payableUnits = roundDec(dec(payableUnits).plus(dec(c.payroll.payableUnits)), 4).toNumber();
  }

  const effectiveAttendanceDenominator = Math.max(
    0,
    expectedWorkingDaysToDate - Math.floor(paidLeaveDays + unpaidLeaveDays),
  );
  const attendanceRate =
    effectiveAttendanceDenominator > 0
      ? round2(Math.min(100, (presentFullAndHalfForRate / effectiveAttendanceDenominator) * 100))
      : presentFullAndHalfForRate > 0
        ? 100
        : null;
  const onTimeRate =
    presentDays > 0 ? round2((onTimePresentCount / presentDays) * 100) : null;

  return {
    fromKey,
    toKey,
    calendarDays: cells.length,
    scheduledWorkingDays,
    presentDays,
    halfDays,
    absentDays,
    paidLeaveDays: roundDec(paidLeaveDays, 4).toNumber(),
    unpaidLeaveDays: roundDec(unpaidLeaveDays, 4).toNumber(),
    holidayDays,
    weeklyOffDays,
    notScheduledDays,
    upcomingDays,
    remoteAndFieldDays,
    onDutyDays,
    lateOccurrences,
    earlyDepartureOccurrences,
    missingPunchCount,
    openExceptionsCount,
    pendingCorrectionCount,
    pendingVerificationCount,
    totalExpectedMinutes,
    totalActualMinutes,
    totalGrossMinutes,
    totalPaidBreakMinutes,
    totalUnpaidBreakMinutes,
    totalRawOvertimeMinutes,
    totalApprovedOvertimeMinutes,
    totalUndertimeMinutes,
    payableUnits: roundDec(payableUnits, 4).toNumber(),
    attendanceRate,
    onTimeRate,
    expectedWorkingDaysToDate,
    semantics: {
      mutuallyExclusiveStatusFields: [
        'presentDays',
        'halfDays',
        'absentDays',
        'paidLeaveDays',
        'unpaidLeaveDays',
        'holidayDays',
        'weeklyOffDays',
        'missingPunchCount',
        'pendingVerificationCount',
        'pendingCorrectionCount',
        'upcomingDays',
        'notScheduledDays',
      ],
      overlappingIndicatorFields: [
        'remoteAndFieldDays',
        'onDutyDays',
        'lateOccurrences',
        'earlyDepartureOccurrences',
        'openExceptionsCount',
      ],
    },
  };
}

export function buildYearlyHeatmap(
  cells: CalendarDayCell[],
  year: number,
  metric: HeatmapMetric = 'STATUS',
): {
  year: number;
  isLeapYear: boolean;
  totalDaysInYear: number;
  metric: HeatmapMetric;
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
    primaryStatus: CalendarDayStatus;
    isNonWorkingDay: boolean;
    isApprovedLeave: boolean;
    isHoliday: boolean;
    isFuture: boolean;
    intensity: 0 | 1 | 2 | 3 | 4;
    value: number;
    tone: 'neutral' | 'positive' | 'warning' | 'danger' | 'info' | 'muted';
    tooltip: string;
  }>;
  summary: CalendarPeriodSummary;
} {
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const fromKey = `${year}-01-01`;
  const toKey = `${year}-12-31`;
  const summary = summarizeEmployeeCalendarPeriod(cells, fromKey, toKey);
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const jan1Iso = getIsoWeekdayForKey(fromKey);
  const days = cells.map((cell, idx) => {
    const month = Number(cell.dateKey.slice(5, 7));
    const weekIndex = Math.floor((idx + (jan1Iso - 1)) / 7);
    const isApprovedLeave = cell.leave.hasApprovedLeave;
    const isHoliday = cell.isHoliday;
    const isNonWorkingDay = !cell.scheduledToWork || cell.isHoliday || cell.isWeeklyOff;

    let intensity: 0 | 1 | 2 | 3 | 4 = 0;
    let value = 0;
    let tone: 'neutral' | 'positive' | 'warning' | 'danger' | 'info' | 'muted' = 'neutral';

    if (cell.isFuture) {
      intensity = 0;
      tone = 'muted';
    } else if (isHoliday || cell.isWeeklyOff || cell.primaryStatus === 'NOT_SCHEDULED') {
      intensity = 0;
      tone = 'muted';
    } else if (isApprovedLeave && cell.primaryStatus === 'ON_LEAVE') {
      // Approved leave is informational, never flagged as misconduct or poor performance
      intensity = metric === 'LEAVE' ? 3 : 1;
      value = cell.leave.totalDays || 1;
      tone = 'info';
    } else {
      switch (metric) {
        case 'WORK_HOURS': {
          const hrs = round2(cell.hours.workMinutes / 60);
          value = hrs;
          if (hrs >= 9) { intensity = 4; tone = 'positive'; }
          else if (hrs >= 7.5) { intensity = 3; tone = 'positive'; }
          else if (hrs >= 4) { intensity = 2; tone = 'positive'; }
          else if (hrs > 0) { intensity = 1; tone = 'warning'; }
          else if (cell.primaryStatus === 'ABSENT') { intensity = 0; tone = 'danger'; }
          break;
        }
        case 'CONSISTENCY': {
          if (['PRESENT', 'WFH', 'REMOTE', 'FIELD', 'ON_DUTY'].includes(cell.primaryStatus) && cell.hours.lateMinutes === 0) {
            intensity = 4; value = 100; tone = 'positive';
          } else if (cell.primaryStatus === 'LATE' || cell.hours.lateMinutes > 0) {
            intensity = 2; value = 65; tone = 'warning';
          } else if (cell.primaryStatus === 'HALF_DAY') {
            intensity = 2; value = 50; tone = 'warning';
          } else if (cell.primaryStatus === 'ABSENT') {
            intensity = 1; value = 0; tone = 'danger';
          }
          break;
        }
        case 'LATE': {
          value = cell.hours.lateMinutes;
          if (cell.hours.lateMinutes >= 45) { intensity = 4; tone = 'warning'; }
          else if (cell.hours.lateMinutes >= 20) { intensity = 3; tone = 'warning'; }
          else if (cell.hours.lateMinutes >= 5) { intensity = 2; tone = 'warning'; }
          else if (cell.hours.lateMinutes > 0 || cell.primaryStatus === 'LATE') { intensity = 1; tone = 'warning'; }
          break;
        }
        case 'OVERTIME': {
          const otHrs = round2((cell.hours.approvedOvertimeMinutes || cell.hours.rawOvertimeMinutes) / 60);
          value = otHrs;
          if (otHrs >= 3) { intensity = 4; tone = 'info'; }
          else if (otHrs >= 1.5) { intensity = 3; tone = 'info'; }
          else if (otHrs >= 0.5) { intensity = 2; tone = 'info'; }
          else if (otHrs > 0) { intensity = 1; tone = 'info'; }
          break;
        }
        case 'ABSENT': {
          if (cell.primaryStatus === 'ABSENT') {
            intensity = 4; value = 1; tone = 'danger';
          } else if (cell.primaryStatus === 'MISSING_PUNCH') {
            intensity = 2; value = 0.5; tone = 'warning';
          }
          break;
        }
        case 'LEAVE': {
          if (cell.leave.hasApprovedLeave) {
            value = cell.leave.totalDays || 1;
            intensity = cell.leave.durationMode === 'HALF_DAY' ? 2 : 3;
            tone = 'info';
          } else if (cell.leave.hasPendingLeave) {
            value = 0.5;
            intensity = 1;
            tone = 'warning';
          }
          break;
        }
        case 'EXCEPTIONS': {
          if (cell.indicators.hasOpenException || cell.indicators.hasVerificationIssue) {
            intensity = 4; value = 1; tone = 'danger';
          } else if (cell.indicators.hasPendingCorrection) {
            intensity = 2; value = 1; tone = 'warning';
          }
          break;
        }
        case 'STATUS':
        default: {
          if (cell.primaryStatus === 'ABSENT') {
            intensity = 4; tone = 'danger'; value = 0;
          } else if (cell.primaryStatus === 'MISSING_PUNCH' || cell.primaryStatus === 'PENDING_VERIFICATION') {
            intensity = 3; tone = 'warning'; value = round2(cell.hours.workMinutes / 60);
          } else if (cell.primaryStatus === 'LATE' || cell.primaryStatus === 'HALF_DAY') {
            intensity = 2; tone = 'warning'; value = round2(cell.hours.workMinutes / 60);
          } else if (['PRESENT', 'WFH', 'REMOTE', 'FIELD', 'ON_DUTY'].includes(cell.primaryStatus)) {
            const hrs = cell.hours.workMinutes / 60;
            value = round2(hrs);
            intensity = hrs >= 8 ? 4 : hrs >= 4 ? 3 : 2;
            tone = 'positive';
          }
          break;
        }
      }
    }

    const hrsLabel = round2(cell.hours.workMinutes / 60);
    const tooltip = `${cell.dateKey}: ${cell.primaryStatus.replace(/_/g, ' ')}${cell.holidayName ? ` (${cell.holidayName})` : ''}${hrsLabel > 0 ? ` · ${hrsLabel}h worked` : ''}${cell.hours.lateMinutes > 0 ? ` · ${cell.hours.lateMinutes}m late` : ''}`;

    return {
      dateKey: cell.dateKey,
      month,
      dayOfMonth: cell.dayOfMonth,
      isoWeekday: cell.isoWeekday,
      weekIndex,
      primaryStatus: cell.primaryStatus,
      isNonWorkingDay,
      isApprovedLeave,
      isHoliday,
      isFuture: cell.isFuture,
      intensity,
      value,
      tone,
      tooltip,
    };
  });

  const months = MONTH_NAMES.map((label, idx) => {
    const mNum = idx + 1;
    const mPrefix = `${year}-${String(mNum).padStart(2, '0')}`;
    const mCells = cells.filter((c) => c.dateKey.startsWith(mPrefix));
    const mSum = summarizeEmployeeCalendarPeriod(mCells, `${mPrefix}-01`, mCells[mCells.length - 1]?.dateKey || `${mPrefix}-28`);
    return {
      month: mNum,
      label,
      scheduledDays: mSum.scheduledWorkingDays,
      presentDays: mSum.presentDays + mSum.halfDays * 0.5,
      absentDays: mSum.absentDays,
      leaveDays: round2(mSum.paidLeaveDays + mSum.unpaidLeaveDays),
      holidayAndOffDays: mSum.holidayDays + mSum.weeklyOffDays,
      lateDays: mSum.lateOccurrences,
      overtimeHours: round2((mSum.totalApprovedOvertimeMinutes || mSum.totalRawOvertimeMinutes) / 60),
      workedHours: round2(mSum.totalActualMinutes / 60),
      exceptionDays: mSum.openExceptionsCount + mSum.missingPunchCount + mSum.pendingCorrectionCount,
      attendanceRate: mSum.attendanceRate,
    };
  });

  return {
    year,
    isLeapYear,
    totalDaysInYear: cells.length,
    metric,
    months,
    days,
    summary,
  };
}

export function buildDailyTimelineSegments(params: {
  operationalDateKey: string;
  timezone: string;
  record?: any | null;
  punchEvents?: any[];
  reviews?: any[];
  schedule: CalendarScheduleOverlay;
  rawShiftConfig?: any | null;
  leaves?: any[];
  workforceRequests?: any[];
  canViewRawCoordinates?: boolean;
}): {
  operationalDateKey: string;
  crossesMidnight: boolean;
  timeline: DailyTimelineEntry[];
} {
  const {
    operationalDateKey,
    timezone,
    record,
    punchEvents = [],
    reviews = [],
    schedule,
    rawShiftConfig,
    leaves = [],
    workforceRequests = [],
    canViewRawCoordinates = false,
  } = params;

  const items: DailyTimelineEntry[] = [];
  let crossesMidnight = Boolean(schedule.shift?.isOvernight);

  // 1. Scheduled shift segments & split-shift gaps
  const splitConfigs = Array.isArray(rawShiftConfig?.splitSegments) ? rawShiftConfig.splitSegments : schedule.shift?.splitSegments;
  if (schedule.scheduledToWork && Array.isArray(splitConfigs) && splitConfigs.length > 0) {
    const anchors = resolveSplitSegmentAnchors(splitConfigs, operationalDateKey, timezone);
    for (let i = 0; i < anchors.length; i += 1) {
      const seg = anchors[i];
      if (seg.crossesMidnight) crossesMidnight = true;
      items.push({
        id: `seg:${seg.id}`,
        kind: 'SHIFT_SEGMENT',
        label: `${seg.label} (${seg.startTime}–${seg.endTime})`,
        startAt: seg.startAnchor.toISOString(),
        endAt: seg.endAnchor.toISOString(),
        rawStartAt: seg.startAnchor.toISOString(),
        rawEndAt: seg.endAnchor.toISOString(),
        durationMinutes: seg.durationMinutes,
        source: 'SCHEDULE',
        method: schedule.shift.shiftType,
        workMode: null,
        status: seg.isOptional ? 'OPTIONAL' : 'SCHEDULED',
        crossesMidnight: seg.crossesMidnight,
        metadata: { isPaid: seg.isPaid, isOptional: seg.isOptional },
      });
      if (i + 1 < anchors.length) {
        const nextSeg = anchors[i + 1];
        const gapMins = Math.max(0, Math.round((nextSeg.startAnchor.getTime() - seg.endAnchor.getTime()) / 60_000));
        if (gapMins > 0) {
          items.push({
            id: `gap:${seg.id}:${nextSeg.id}`,
            kind: 'SHIFT_GAP',
            label: `Scheduled split gap (${gapMins}m)`,
            startAt: seg.endAnchor.toISOString(),
            endAt: nextSeg.startAnchor.toISOString(),
            rawStartAt: seg.endAnchor.toISOString(),
            rawEndAt: nextSeg.startAnchor.toISOString(),
            durationMinutes: gapMins,
            source: 'SCHEDULE',
            method: 'SPLIT',
            workMode: null,
            status: 'UNPAID_GAP',
            crossesMidnight: nextSeg.startAnchor.getUTCDate() !== seg.endAnchor.getUTCDate(),
          });
        }
      }
    }
  } else if (schedule.scheduledToWork) {
    const schedMins = Math.max(0, Math.round((schedule.shiftEndUtc.getTime() - schedule.shiftStartUtc.getTime()) / 60_000));
    items.push({
      id: `sched:${operationalDateKey}`,
      kind: 'SHIFT_SEGMENT',
      label: `Scheduled: ${schedule.shift.name} (${schedule.shift.startTime}–${schedule.shift.endTime})`,
      startAt: schedule.shiftStartUtc.toISOString(),
      endAt: schedule.shiftEndUtc.toISOString(),
      rawStartAt: schedule.shiftStartUtc.toISOString(),
      rawEndAt: schedule.shiftEndUtc.toISOString(),
      durationMinutes: schedMins,
      source: 'SCHEDULE',
      method: schedule.shift.shiftType,
      workMode: null,
      status: 'SCHEDULED',
      crossesMidnight: Boolean(schedule.shift.isOvernight),
    });
  }

  // 2. Work & break sessions
  const sessions = Array.isArray(record?.sessions) ? record.sessions : [];
  for (const s of sessions) {
    const sStart = s.startedAt ? new Date(s.startedAt) : null;
    const sEnd = s.endedAt ? new Date(s.endedAt) : null;
    const startKey = sStart ? formatDateKeyInTz(sStart, timezone) : operationalDateKey;
    const endKey = sEnd ? formatDateKeyInTz(sEnd, timezone) : startKey;
    const spansMidnight = startKey !== endKey || startKey > operationalDateKey;
    if (spansMidnight) crossesMidnight = true;

    const kind: DailyTimelineEntry['kind'] =
      s.sessionType === 'BREAK'
        ? s.isPaidBreak
          ? 'PAID_BREAK'
          : 'UNPAID_BREAK'
        : s.isManual
          ? 'MANUAL_ADJUSTMENT'
          : 'WORK_SESSION';

    items.push({
      id: `sess:${s.id}`,
      kind,
      label:
        s.sessionType === 'BREAK'
          ? `${s.isPaidBreak ? 'Paid break' : 'Unpaid break'}${s.breakCategory ? ` (${s.breakCategory})` : ''}`
          : s.isManual
            ? 'Manual adjusted work session'
            : `Work session (${s.workMode || 'ON_SITE'})`,
      startAt: sStart ? sStart.toISOString() : null,
      endAt: sEnd ? sEnd.toISOString() : null,
      rawStartAt: sStart ? sStart.toISOString() : null,
      rawEndAt: sEnd ? sEnd.toISOString() : null,
      durationMinutes: Number(s.durationMinutes || 0),
      source: s.source || null,
      method: s.method || null,
      workMode: s.workMode || null,
      status: sEnd ? 'COMPLETED' : 'ACTIVE',
      crossesMidnight: spansMidnight,
      metadata: {
        geofenceStatus: s.geofenceStatus ?? null,
        distanceMeters: canViewRawCoordinates ? s.distanceMeters ?? null : null,
        notes: s.notes ?? null,
      },
    });
  }

  // 3. Immutable punch events
  for (const p of punchEvents) {
    const occAt = p.occurredAt ? new Date(p.occurredAt) : null;
    const occKey = occAt ? formatDateKeyInTz(occAt, timezone) : operationalDateKey;
    const isAfterMidnight = occKey > operationalDateKey;
    if (isAfterMidnight) crossesMidnight = true;

    const kind: DailyTimelineEntry['kind'] = p.isOffline
      ? 'OFFLINE_EVENT'
      : p.eventType === 'MANUAL_ADJUSTMENT' || p.method === 'MANUAL'
        ? 'MANUAL_ADJUSTMENT'
        : 'PUNCH_EVENT';

    items.push({
      id: `punch:${p.id}`,
      kind,
      label: `${String(p.eventType || 'PUNCH').replace(/_/g, ' ')} via ${p.method || 'WEB'}`,
      startAt: occAt ? occAt.toISOString() : null,
      endAt: null,
      rawStartAt: occAt ? occAt.toISOString() : null,
      rawEndAt: p.receivedAt ? new Date(p.receivedAt).toISOString() : null,
      durationMinutes: 0,
      source: p.qrTerminal?.name || p.deviceAdapter?.name || p.method || null,
      method: p.method || null,
      workMode: p.workMode || null,
      status: p.conflictStatus || (p.isOffline ? 'OFFLINE_RECORDED' : 'RECORDED'),
      crossesMidnight: isAfterMidnight,
      metadata: {
        geofenceStatus: p.geofenceStatus ?? null,
        deviceTrustStatus: p.deviceTrustStatus ?? null,
        networkStatus: p.networkStatus ?? null,
        isOffline: Boolean(p.isOffline),
        conflictReason: p.conflictReason ?? null,
        placeName: p.locationData?.placeName ?? null,
        coordinatesMasked: !canViewRawCoordinates && Boolean(p.locationData),
      },
    });
  }

  // 4. Adjusted vs raw timestamps when record-level correction/rounding occurred
  if (
    record &&
    ((record.rawCheckInAt && record.checkInAt && new Date(record.rawCheckInAt).getTime() !== new Date(record.checkInAt).getTime()) ||
      (record.rawCheckOutAt && record.checkOutAt && new Date(record.rawCheckOutAt).getTime() !== new Date(record.checkOutAt).getTime()))
  ) {
    items.push({
      id: `adj:${record.id}`,
      kind: 'MANUAL_ADJUSTMENT',
      label: record.calculationMeta?.regularizationRequestId
        ? 'Regularized / policy-rounded timestamps applied'
        : 'Derived policy rounding applied (raw evidence preserved)',
      startAt: record.checkInAt ? new Date(record.checkInAt).toISOString() : null,
      endAt: record.checkOutAt ? new Date(record.checkOutAt).toISOString() : null,
      rawStartAt: record.rawCheckInAt ? new Date(record.rawCheckInAt).toISOString() : null,
      rawEndAt: record.rawCheckOutAt ? new Date(record.rawCheckOutAt).toISOString() : null,
      durationMinutes: Number(record.workMinutes || 0),
      source: record.rawSource || 'POLICY',
      method: record.calculationMeta?.regularizationRequestId ? 'REGULARIZATION' : 'ROUNDING',
      workMode: record.workMode || null,
      status: 'DERIVED',
      crossesMidnight,
    });
  }

  // 5. Overtime span
  const otMins = Number(record?.approvedOvertimeMinutes || record?.rawOvertimeMinutes || 0);
  if (otMins > 0 && record?.checkOutAt) {
    const outDt = new Date(record.checkOutAt);
    const otStart = new Date(outDt.getTime() - otMins * 60_000);
    items.push({
      id: `ot:${record.id}`,
      kind: 'OVERTIME',
      label:
        Number(record.approvedOvertimeMinutes || 0) > 0
          ? `Approved overtime (${record.approvedOvertimeMinutes}m)`
          : `Unapproved raw overtime (${otMins}m)`,
      startAt: otStart.toISOString(),
      endAt: outDt.toISOString(),
      rawStartAt: otStart.toISOString(),
      rawEndAt: outDt.toISOString(),
      durationMinutes: otMins,
      source: 'CALCULATOR',
      method: Number(record.approvedOvertimeMinutes || 0) > 0 ? 'APPROVED' : 'RAW',
      workMode: record.workMode || null,
      status: Number(record.approvedOvertimeMinutes || 0) > 0 ? 'APPROVED' : 'PENDING_APPROVAL',
      crossesMidnight: formatDateKeyInTz(outDt, timezone) > operationalDateKey,
    });
  }

  // 6. Approved partial-day / hourly leave overlays
  for (const l of leaves) {
    if (String(l.status).toUpperCase() !== 'APPROVED') continue;
    const mode = String(l.durationMode || 'FULL_DAY').toUpperCase();
    if (mode === 'HALF_DAY' || mode === 'HOURLY') {
      items.push({
        id: `leave:${l.id}`,
        kind: 'PARTIAL_LEAVE',
        label:
          mode === 'HOURLY'
            ? `Hourly leave (${l.startTime || '—'}–${l.endTime || '—'}, ${l.leaveType})`
            : `Half-day leave (${l.halfDaySlot || 'PARTIAL'}, ${l.leaveType})`,
        startAt: l.startTime ? `${operationalDateKey}T${l.startTime}:00.000Z` : schedule.shiftStartUtc.toISOString(),
        endAt: l.endTime ? `${operationalDateKey}T${l.endTime}:00.000Z` : null,
        rawStartAt: null,
        rawEndAt: null,
        durationMinutes: Math.round(Number(l.totalHours || 0) * 60) || Math.round((schedule.shift.expectedMinutes || 480) / 2),
        source: 'LEAVE',
        method: mode,
        workMode: null,
        status: 'APPROVED',
        crossesMidnight: false,
      });
    }
  }

  // 7. Missing punch & verification exceptions
  if (record?.discrepancyCode === 'MISSING_PUNCH' || record?.status === 'MISSING_PUNCH') {
    items.push({
      id: `missing:${record.id}`,
      kind: 'MISSING_PUNCH',
      label: `Missing punch detected (${record.discrepancyStatus || 'OPEN'})`,
      startAt: record.checkInAt ? new Date(record.checkInAt).toISOString() : schedule.shiftEndUtc.toISOString(),
      endAt: null,
      rawStartAt: null,
      rawEndAt: null,
      durationMinutes: 0,
      source: 'RECONCILIATION',
      method: 'SYSTEM',
      workMode: record.workMode || null,
      status: record.discrepancyStatus || 'OPEN',
      crossesMidnight: false,
    });
  }

  for (const rev of reviews) {
    items.push({
      id: `rev:${rev.id}`,
      kind: 'VERIFICATION_ISSUE',
      label: `Verification ${rev.queueCategory || 'REVIEW'} (${rev.status}, ${rev.riskLevel || 'LOW'})`,
      startAt: rev.createdAt ? new Date(rev.createdAt).toISOString() : null,
      endAt: rev.decidedAt ? new Date(rev.decidedAt).toISOString() : null,
      rawStartAt: null,
      rawEndAt: null,
      durationMinutes: 0,
      source: 'VERIFICATION_ENGINE',
      method: null,
      workMode: null,
      status: rev.status,
      crossesMidnight: false,
      metadata: { riskScore: rev.riskScore, decisionReason: rev.decisionReason },
    });
  }

  for (const req of workforceRequests) {
    if (req.requestType === 'ATTENDANCE_REGULARIZATION') {
      items.push({
        id: `req:${req.id}`,
        kind: 'MANUAL_ADJUSTMENT',
        label: `Regularization request (${req.status}): ${req.reason || ''}`,
        startAt: req.payload?.checkInAt || (req.createdAt ? new Date(req.createdAt).toISOString() : null),
        endAt: req.payload?.checkOutAt || null,
        rawStartAt: null,
        rawEndAt: null,
        durationMinutes: 0,
        source: 'REGULARIZATION',
        method: req.payload?.correctionCategory || 'REGULARIZATION',
        workMode: req.workMode || null,
        status: req.status,
        crossesMidnight: false,
      });
    }
  }

  items.sort((a, b) => {
    const am = a.startAt ? new Date(a.startAt).getTime() : 0;
    const bm = b.startAt ? new Date(b.startAt).getTime() : 0;
    return am - bm;
  });

  return { operationalDateKey, crossesMidnight, timeline: items };
}

export function matchesCalendarCellFilters(
  cell: CalendarDayCell,
  filters?: {
    status?: string;
    workMode?: string;
    verificationMethod?: string;
    verificationStatus?: string;
    hasExceptions?: boolean;
    leaveStatus?: string;
    payrollPeriodStatus?: string;
  },
): boolean {
  if (!filters) return true;
  if (filters.status) {
    const target = filters.status.toUpperCase();
    if (cell.primaryStatus !== target && cell.persistedStatus?.toUpperCase() !== target) return false;
  }
  if (filters.workMode) {
    const wm = (cell.workMode || '').toUpperCase();
    const target = filters.workMode.toUpperCase();
    if (wm !== target && !(target === 'WFH' && cell.indicators.hasWfh) && !(target === 'REMOTE' && cell.indicators.hasRemote)) {
      return false;
    }
  }
  if (filters.verificationMethod && (cell.punches.captureMethod || '').toUpperCase() !== filters.verificationMethod.toUpperCase()) {
    return false;
  }
  if (filters.verificationStatus && (cell.verification.status || 'NONE').toUpperCase() !== filters.verificationStatus.toUpperCase()) {
    return false;
  }
  if (filters.hasExceptions === true) {
    if (!cell.indicators.hasOpenException && !cell.indicators.hasPendingCorrection && !cell.indicators.hasVerificationIssue) {
      return false;
    }
  } else if (filters.hasExceptions === false) {
    if (cell.indicators.hasOpenException || cell.indicators.hasPendingCorrection || cell.indicators.hasVerificationIssue) {
      return false;
    }
  }
  if (filters.leaveStatus) {
    const ls = filters.leaveStatus.toUpperCase();
    if (ls === 'APPROVED' && !cell.leave.hasApprovedLeave) return false;
    if (ls === 'PENDING' && !cell.leave.hasPendingLeave) return false;
    if (ls === 'NONE' && cell.leave.hasLeave) return false;
  }
  if (filters.payrollPeriodStatus && cell.payroll.periodStatus.toUpperCase() !== filters.payrollPeriodStatus.toUpperCase()) {
    return false;
  }
  return true;
}

export function escapeCalendarCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  // Protect spreadsheets against formula injection
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildMatrixCalendarCsv(params: {
  dateKeys: string[];
  rows: Array<{
    employee: NormalizedEmployeeContext;
    cells: CalendarDayCell[];
    summary: CalendarPeriodSummary;
  }>;
  fromKey: string;
  toKey: string;
  appliedFilterSummary: string;
}): string {
  const metaLine = [
    escapeCalendarCsvCell(`Attendance Matrix Export (${params.fromKey} to ${params.toKey})`),
    escapeCalendarCsvCell(params.appliedFilterSummary || 'All Scoped Employees'),
  ].join(',');
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'Branch',
    'Shift',
    ...params.dateKeys,
    'Scheduled Days',
    'Present Days',
    'Half Days',
    'Absent Days',
    'Paid Leave',
    'Unpaid Leave',
    'Holidays',
    'Weekly Offs',
    'Worked Hours',
    'Expected Hours',
    'Approved OT Hours',
    'Payable Units',
    'Open Exceptions',
  ];
  const lines = [metaLine, headers.map(escapeCalendarCsvCell).join(',')];

  for (const row of params.rows) {
    const cellByDate = new Map(row.cells.map((c) => [c.dateKey, c]));
    const firstShift = row.cells[0]?.shift?.name || 'Standard';
    const dayCols = params.dateKeys.map((dk) => {
      const c = cellByDate.get(dk);
      if (!c) return '';
      const hrs = round2(c.hours.workMinutes / 60);
      return hrs > 0 ? `${c.primaryStatus} (${hrs}h)` : c.primaryStatus;
    });
    const s = row.summary;
    const cols = [
      row.employee.employeeCode || '',
      row.employee.fullName,
      row.employee.departmentName || '',
      row.employee.branchName || '',
      firstShift,
      ...dayCols,
      s.scheduledWorkingDays,
      s.presentDays,
      s.halfDays,
      s.absentDays,
      s.paidLeaveDays,
      s.unpaidLeaveDays,
      s.holidayDays,
      s.weeklyOffDays,
      round2(s.totalActualMinutes / 60),
      round2(s.totalExpectedMinutes / 60),
      round2(s.totalApprovedOvertimeMinutes / 60),
      s.payableUnits,
      s.openExceptionsCount,
    ];
    lines.push(cols.map(escapeCalendarCsvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

export function buildEmployeeCalendarCsv(params: {
  employee: NormalizedEmployeeContext;
  cells: CalendarDayCell[];
  summary: CalendarPeriodSummary;
  fromKey: string;
  toKey: string;
}): string {
  const { employee, cells, summary, fromKey, toKey } = params;
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'Branch',
    'Date',
    'Day',
    'Primary Status',
    'Data Origin',
    'Shift',
    'Work Mode',
    'Check In',
    'Check Out',
    'Worked Hours',
    'Expected Hours',
    'Late Mins',
    'Approved OT Mins',
    'Leave Type',
    'Payable Units',
    'Verification',
    'Period Status',
  ];
  const lines = [
    [
      escapeCalendarCsvCell(`Employee Attendance Calendar (${fromKey} to ${toKey})`),
      escapeCalendarCsvCell(`${employee.fullName} (${employee.employeeCode || employee.id})`),
    ].join(','),
    headers.map(escapeCalendarCsvCell).join(','),
  ];

  const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  for (const c of cells) {
    lines.push(
      [
        employee.employeeCode || '',
        employee.fullName,
        employee.departmentName || '',
        employee.branchName || '',
        c.dateKey,
        DAYS[c.isoWeekday] || '',
        c.primaryStatus,
        c.dataOrigin,
        c.shift.name,
        c.workMode || '',
        c.punches.firstCheckInAt || '',
        c.punches.lastCheckOutAt || '',
        round2(c.hours.workMinutes / 60),
        round2(c.hours.expectedMinutes / 60),
        c.hours.lateMinutes,
        c.hours.approvedOvertimeMinutes,
        c.leave.leaveType || '',
        c.payroll.payableUnits,
        c.verification.status || '',
        c.payroll.periodStatus,
      ]
        .map(escapeCalendarCsvCell)
        .join(','),
    );
  }

  lines.push(
    [
      'TOTAL',
      employee.fullName,
      '',
      '',
      `${fromKey}..${toKey}`,
      `${summary.scheduledWorkingDays} sched`,
      `${summary.presentDays} present / ${summary.absentDays} absent`,
      '',
      '',
      '',
      '',
      '',
      round2(summary.totalActualMinutes / 60),
      round2(summary.totalExpectedMinutes / 60),
      `${summary.lateOccurrences} lates`,
      summary.totalApprovedOvertimeMinutes,
      `${summary.paidLeaveDays}d paid / ${summary.unpaidLeaveDays}d unpaid`,
      summary.payableUnits,
      `${summary.openExceptionsCount} exceptions`,
      '',
    ]
      .map(escapeCalendarCsvCell)
      .join(','),
  );
  return `${lines.join('\n')}\n`;
}
