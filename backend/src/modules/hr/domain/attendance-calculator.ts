import {
  dateKeyToUtcDate,
  formatDateKeyInTz,
  localDateTimeInTzToUtc,
  parseHhMmMinutes,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';

export interface ResolvedShiftConfig {
  id: string | null;
  code: string | null;
  name: string;
  shiftType: string; // FIXED, FLEXIBLE, ROTATIONAL, OVERNIGHT, SPLIT
  startTime: string;
  endTime: string;
  flexibleWindowStart?: string | null;
  flexibleWindowEnd?: string | null;
  splitSegments?: Array<{ startTime: string; endTime: string; label?: string }> | null;
  isOvernight: boolean;
  breakMinutes: number;
  graceMinutes: number;
  minWorkMinutes: number;
  overtimeThresholdMinutes: number;
  weeklyOffDays: number[];
  timezone: string;
  shiftAllowanceAmount: number;
  shiftAllowanceMode: string;
}

export interface EffectiveAttendancePolicy {
  policyId: string | null;
  policyCode: string | null;
  policyVersion: number | null;
  scopeType: string;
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
}

export interface AttendanceSessionInput {
  id?: string;
  sessionType: string; // WORK, BREAK, REMOTE, FIELD
  startedAt: Date;
  endedAt: Date | null;
  workMode?: string;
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
  totalHours?: number | null;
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
  workMode?: string | null;
  approvedLeaves?: ApprovedLeaveSlice[];
  locationEvidence?: LocationEvidenceInput | null;
  regularized?: boolean;
  existingDiscrepancyStatus?: string | null;
  existingResolutionNote?: string | null;
}

export interface CalculatedAttendanceOutcome {
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' | 'ON_LEAVE' | 'HOLIDAY' | 'WEEKLY_OFF' | 'REMOTE';
  workMode: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  workMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  paidLeaveMinutes: number;
  unpaidLeaveMinutes: number;
  payableUnits: number;
  isHoliday: boolean;
  isWeeklyOff: boolean;
  isWfh: boolean;
  reconciledLeaveId: string | null;
  discrepancyCode: string | null;
  discrepancyStatus: 'NONE' | 'OPEN' | 'RESOLVED' | 'WAIVED';
  calculationMeta: Record<string, unknown>;
}

export function buildShiftWindowAnchors(shift: ResolvedShiftConfig, dateKey: string): {
  startAnchor: Date;
  endAnchor: Date;
  lateCutoff: Date;
  crossesMidnight: boolean;
  shiftDurationMinutes: number;
} {
  const tz = resolveTimeZone(shift.timezone);
  const startAnchor = localDateTimeInTzToUtc(dateKey, shift.startTime || '09:00', tz);
  const startMins = parseHhMmMinutes(shift.startTime || '09:00');
  const endMins = parseHhMmMinutes(shift.endTime || '18:00');
  const crossesMidnight = Boolean(shift.isOvernight) || endMins <= startMins;

  let endDateKey = dateKey;
  if (crossesMidnight) {
    const d = dateKeyToUtcDate(dateKey);
    d.setUTCDate(d.getUTCDate() + 1);
    endDateKey = d.toISOString().slice(0, 10);
  }
  const endAnchor = localDateTimeInTzToUtc(endDateKey, shift.endTime || '18:00', tz);

  let lateCutoff = new Date(startAnchor.getTime() + shift.graceMinutes * 60_000);
  if (shift.shiftType === 'FLEXIBLE' && shift.flexibleWindowEnd) {
    lateCutoff = localDateTimeInTzToUtc(dateKey, shift.flexibleWindowEnd, tz);
  } else if (shift.shiftType === 'SPLIT' && shift.splitSegments?.length) {
    const firstStart = localDateTimeInTzToUtc(dateKey, shift.splitSegments[0].startTime, tz);
    lateCutoff = new Date(firstStart.getTime() + shift.graceMinutes * 60_000);
  }

  const shiftDurationMinutes = Math.max(60, Math.round((endAnchor.getTime() - startAnchor.getTime()) / 60_000));
  return { startAnchor, endAnchor, lateCutoff, crossesMidnight, shiftDurationMinutes };
}

/**
 * Resolves the operational attendance dateKey (`YYYY-MM-DD`) when a user punches at `timestamp`.
 * For overnight shifts that started yesterday and haven't ended (within end + buffer), a check-in or
 * check-out after midnight maps to yesterday's shift dateKey.
 */
export function resolveOperationalDateKey(
  timestamp: Date,
  timeZone: string | null | undefined,
  shift: ResolvedShiftConfig,
): string {
  const tz = resolveTimeZone(timeZone || shift.timezone);
  const calendarKey = formatDateKeyInTz(timestamp, tz);
  const startMins = parseHhMmMinutes(shift.startTime || '09:00');
  const endMins = parseHhMmMinutes(shift.endTime || '18:00');
  const crossesMidnight = Boolean(shift.isOvernight) || endMins <= startMins;

  if (!crossesMidnight) {
    return calendarKey;
  }

  // Check if timestamp falls inside yesterday's overnight shift window (start yesterday -> end today + 4h)
  const d = dateKeyToUtcDate(calendarKey);
  d.setUTCDate(d.getUTCDate() - 1);
  const yesterdayKey = d.toISOString().slice(0, 10);
  const { startAnchor, endAnchor } = buildShiftWindowAnchors(shift, yesterdayKey);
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

  return {
    policyId: top?.id ?? null,
    policyCode: top?.code ?? null,
    policyVersion: top?.version ?? null,
    scopeType: top?.scopeType ?? 'WORKSPACE_SETTINGS',
    graceMinutes: toFiniteInt(mergedRules.graceMinutes, 15, 0, 180),
    halfDayThresholdRatio: toFiniteFloat(mergedRules.halfDayThresholdRatio, 0.55, 0.2, 0.9),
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
    lateDeduction: {
      enabled: Boolean(lateDed.enabled),
      thresholdMinutes: toFiniteInt(lateDed.thresholdMinutes, 15, 1, 240),
      latesPerHalfDay: toFiniteInt(lateDed.latesPerHalfDay, 3, 1, 31),
      latesPerFullDay: toFiniteInt(lateDed.latesPerFullDay, 6, 1, 31),
    },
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
  const checkInAt = input.effectiveCheckInAt ?? input.rawCheckInAt ?? null;
  const checkOutAt = input.effectiveCheckOutAt ?? input.rawCheckOutAt ?? null;
  const hasRawPunch = Boolean(checkInAt || input.rawCheckInAt);

  const shiftWithPolicy: ResolvedShiftConfig = {
    ...input.shift,
    graceMinutes: input.policy.graceMinutes ?? input.shift.graceMinutes,
    overtimeThresholdMinutes: input.policy.overtimeThresholdMinutes ?? input.shift.overtimeThresholdMinutes,
  };
  const anchors = buildShiftWindowAnchors(shiftWithPolicy, input.dateKey);
  const minWorkMinutes = Math.max(60, shiftWithPolicy.minWorkMinutes || 480);

  // Explicit break session accumulation vs standard shift break deduction
  const breakSessions = (input.sessions || []).filter((s) => s.sessionType === 'BREAK' && s.endedAt);
  const explicitBreakMinutes = breakSessions.reduce(
    (sum, s) => sum + Math.max(0, Math.round((s.endedAt!.getTime() - s.startedAt.getTime()) / 60_000)),
    0,
  );

  // Sum closed work/remote/field sessions if multi-session split exists, else use span
  const workSessions = (input.sessions || []).filter(
    (s) => s.sessionType !== 'BREAK' && s.endedAt,
  );
  let grossWorkedMinutes = 0;
  if (workSessions.length > 0 && checkInAt && checkOutAt) {
    grossWorkedMinutes = workSessions.reduce(
      (sum, s) => sum + Math.max(0, Math.round((s.endedAt!.getTime() - s.startedAt.getTime()) / 60_000)),
      0,
    );
  } else if (checkInAt && checkOutAt) {
    grossWorkedMinutes = Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60_000));
  }

  const breakMinutes =
    explicitBreakMinutes > 0
      ? explicitBreakMinutes
      : grossWorkedMinutes > shiftWithPolicy.breakMinutes * 2
        ? shiftWithPolicy.breakMinutes
        : 0;
  const workMinutes = Math.max(0, grossWorkedMinutes - (explicitBreakMinutes > 0 ? 0 : breakMinutes));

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
      const m = Math.round((hr.totalHours || 1) * 60);
      if (hr.isPaid) paidLeaveMinutes += m;
      else unpaidLeaveMinutes += m;
    }
  }

  const isWfh = Boolean(input.isWfhApproved || (input.workMode || '').toUpperCase() === 'REMOTE');
  const effectiveWorkMode = isWfh ? 'REMOTE' : (input.workMode || 'ON_SITE').toUpperCase();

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
    const leaveUnits = Math.min(1, paidLeaveMinutes / minWorkMinutes);
    if (hasRawPunch) {
      markDiscrepancy('LEAVE_PUNCH_CONFLICT');
    }
    return {
      status: 'ON_LEAVE',
      workMode: effectiveWorkMode,
      checkInAt,
      checkOutAt,
      workMinutes,
      breakMinutes,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      paidLeaveMinutes: Math.min(minWorkMinutes, paidLeaveMinutes),
      unpaidLeaveMinutes: Math.min(minWorkMinutes, unpaidLeaveMinutes),
      payableUnits: Number(leaveUnits.toFixed(2)),
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
      reconciledLeaveId: primaryLeave?.id || null,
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

  // Case 2: Holiday or Weekly Off with NO punch
  if ((input.isHoliday || input.isWeeklyOff) && !checkInAt) {
    return {
      status: input.isHoliday ? 'HOLIDAY' : 'WEEKLY_OFF',
      workMode: effectiveWorkMode,
      checkInAt: null,
      checkOutAt: null,
      workMinutes: 0,
      breakMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      paidLeaveMinutes,
      unpaidLeaveMinutes,
      payableUnits: 1,
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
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
    // Half-day leave with absent other half
    if (halfDayLeaves.length === 1) {
      const paidHalf = halfDayLeaves[0].isPaid ? 0.5 : 0;
      return {
        status: 'ON_LEAVE',
        workMode: effectiveWorkMode,
        checkInAt: null,
        checkOutAt: null,
        workMinutes: 0,
        breakMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        overtimeMinutes: 0,
        paidLeaveMinutes,
        unpaidLeaveMinutes,
        payableUnits: paidHalf,
        isHoliday: input.isHoliday,
        isWeeklyOff: input.isWeeklyOff,
        isWfh,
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

    return {
      status: 'ABSENT',
      workMode: effectiveWorkMode,
      checkInAt: null,
      checkOutAt: null,
      workMinutes: 0,
      breakMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      paidLeaveMinutes,
      unpaidLeaveMinutes,
      payableUnits: Number((paidLeaveMinutes / minWorkMinutes).toFixed(2)),
      isHoliday: input.isHoliday,
      isWeeklyOff: input.isWeeklyOff,
      isWfh,
      reconciledLeaveId: primaryLeave?.id || null,
      discrepancyCode: null,
      discrepancyStatus: 'NONE',
      calculationMeta: { engine: 'v2', tz, policyId: input.policy.policyId },
    };
  }

  // Case 4: Checked in (possibly checked out)
  // Adjust late anchor if FIRST_HALF approved leave shifts start time to shift midpoint
  let effectiveLateCutoff = anchors.lateCutoff;
  if (halfDayLeaves.length === 1 && halfDayLeaves[0].halfDaySlot === 'FIRST_HALF') {
    const midMs = anchors.startAnchor.getTime() + Math.round((anchors.endAnchor.getTime() - anchors.startAnchor.getTime()) / 2);
    effectiveLateCutoff = new Date(midMs + shiftWithPolicy.graceMinutes * 60_000);
  }
  const lateMinutes =
    input.isHoliday || input.isWeeklyOff
      ? 0
      : Math.max(0, Math.round((checkInAt.getTime() - effectiveLateCutoff.getTime()) / 60_000));

  let earlyLeaveMinutes = 0;
  if (checkOutAt && !input.isHoliday && !input.isWeeklyOff) {
    if (shiftWithPolicy.shiftType === 'FLEXIBLE') {
      const targetWork = Math.max(60, minWorkMinutes - paidLeaveMinutes - unpaidLeaveMinutes);
      earlyLeaveMinutes = Math.max(0, targetWork - workMinutes);
    } else {
      let targetEnd = anchors.endAnchor;
      if (halfDayLeaves.length === 1 && halfDayLeaves[0].halfDaySlot === 'SECOND_HALF') {
        targetEnd = new Date(
          anchors.startAnchor.getTime() + Math.round((anchors.endAnchor.getTime() - anchors.startAnchor.getTime()) / 2),
        );
      }
      earlyLeaveMinutes = Math.max(0, Math.round((targetEnd.getTime() - checkOutAt.getTime()) / 60_000));
    }
  }

  // Missing checkout detection once shift + buffer has elapsed
  const missingPunchDeadlineMs =
    checkInAt.getTime() + input.policy.requireCheckoutAfterHours * 3600_000;
  const shiftEndedMissingOut = !checkOutAt && now.getTime() > Math.max(anchors.endAnchor.getTime() + 4 * 3600_000, missingPunchDeadlineMs);
  if (shiftEndedMissingOut && !input.regularized) {
    markDiscrepancy('MISSING_PUNCH');
  }

  const overtimeMinutes = input.policy.overtimeEnabled
    ? input.isHoliday || input.isWeeklyOff
      ? workMinutes
      : Math.max(0, workMinutes - shiftWithPolicy.overtimeThresholdMinutes)
    : 0;

  // Payable units calculation
  const halfThresholdMins = Math.round(minWorkMinutes * input.policy.halfDayThresholdRatio);
  let status: CalculatedAttendanceOutcome['status'] = isWfh ? 'REMOTE' : 'PRESENT';
  let workedUnits = 1;

  if (shiftEndedMissingOut && !input.regularized) {
    workedUnits = 0;
  } else if (checkOutAt && halfDayLeaves.length === 0) {
    if (workMinutes > 0 && workMinutes < halfThresholdMins) {
      status = 'HALF_DAY';
      workedUnits = 0.5;
    } else if (!isWfh && lateMinutes > 0) {
      status = 'LATE';
    }
  } else if (!checkOutAt && !isWfh && lateMinutes > 0) {
    status = 'LATE';
  }

  if (halfDayLeaves.length === 1) {
    status = 'HALF_DAY';
    const expectedOtherHalf = Math.round(minWorkMinutes * 0.4);
    const workedHalfUnit = !checkOutAt || workMinutes >= expectedOtherHalf ? 0.5 : 0;
    const paidLeaveHalfUnit = halfDayLeaves[0].isPaid ? 0.5 : 0;
    workedUnits = Math.min(1, workedHalfUnit + paidLeaveHalfUnit);
  } else if (hourlyLeaves.length > 0 && checkOutAt) {
    const leavePaidUnits = paidLeaveMinutes / minWorkMinutes;
    const workedRatio = Math.min(1, workMinutes / minWorkMinutes);
    workedUnits = Math.min(1, workedRatio + leavePaidUnits);
  }

  return {
    status,
    workMode: effectiveWorkMode,
    checkInAt,
    checkOutAt,
    workMinutes,
    breakMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    overtimeMinutes,
    paidLeaveMinutes,
    unpaidLeaveMinutes,
    payableUnits: Number(workedUnits.toFixed(2)),
    isHoliday: input.isHoliday,
    isWeeklyOff: input.isWeeklyOff,
    isWfh,
    reconciledLeaveId: primaryLeave?.id || null,
    discrepancyCode,
    discrepancyStatus,
    calculationMeta: {
      engine: 'v2',
      tz,
      shiftId: shiftWithPolicy.id,
      shiftCode: shiftWithPolicy.code,
      policyId: input.policy.policyId,
      policyVersion: input.policy.policyVersion,
      holidayWork: Boolean(input.isHoliday && checkOutAt),
      weeklyOffWork: Boolean(input.isWeeklyOff && checkOutAt),
      holidayName: input.holidayName || null,
      regularized: Boolean(input.regularized),
      geofenceInside: input.locationEvidence?.insidePlace ?? null,
    },
  };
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
