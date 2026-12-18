import {
  buildShiftWindowAnchors,
  EffectiveAttendancePolicy,
  ResolvedShiftConfig,
  resolveSplitSegmentAnchors,
  SplitShiftSegmentConfig,
} from '../../hr/domain/attendance-calculator';
import {
  dateKeyToUtcDate,
  eachDateKey,
  getIsoWeekdayForKey,
  parseHhMmMinutes,
} from './workforce-calculator';

/**
 * Attendance 3.0 Part 03 — Pure Workforce Scheduling, Rotation, Conflict & Coverage Domain Engine
 *
 * Deterministic, side-effect-free scheduling rules reused across HRMS Shifts/Rosters, Attendance reconciliation,
 * conflict checks, staffing suggestions (no AI billing), and Shift + Policy ownership combination.
 */

export const SUPPORTED_SHIFT_TYPES = [
  'FIXED',
  'FLEXIBLE',
  'ROTATIONAL',
  'OVERNIGHT',
  'SPLIT',
  'PART_TIME',
  'TEMPORARY',
  'CUSTOM',
] as const;
export type SupportedShiftType = (typeof SUPPORTED_SHIFT_TYPES)[number];

export const SHIFT_ALLOWANCE_MODES = ['NONE', 'PER_DAY', 'PER_HOUR', 'PER_MONTH', 'OVERNIGHT_BONUS'] as const;
export const ROTATION_PATTERN_TYPES = ['WEEKLY', 'MONTHLY', 'FOUR_ON_TWO_OFF', 'ALTERNATING_WEEKS', 'CUSTOM'] as const;

export type ConflictEnforcementAction = 'BLOCK' | 'WARN' | 'OFF';

export interface SchedulingComplianceConfig {
  minRestBetweenShiftsMinutes: number;
  maxConsecutiveWorkingDays: number;
  maxWeeklyScheduledMinutes: number;
  maxDailyScheduledMinutes: number;
  allowEmployeeShiftSwap: boolean;
  requirePeerAcceptanceForSwap: boolean;
  swapExpiryHours: number;
  requireScheduleAcknowledgment: boolean;
  conflictEnforcement: {
    overlap: ConflictEnforcementAction;
    leave: ConflictEnforcementAction;
    holiday: ConflictEnforcementAction;
    weeklyOff: ConflictEnforcementAction;
    restGap: ConflictEnforcementAction;
    consecutiveDays: ConflictEnforcementAction;
    maxHours: ConflictEnforcementAction;
    policyCompatibility: ConflictEnforcementAction;
    employmentWindow: ConflictEnforcementAction;
    overnightValidity: ConflictEnforcementAction;
  };
}

export const DEFAULT_SCHEDULING_CONFIG: SchedulingComplianceConfig = {
  minRestBetweenShiftsMinutes: 480,
  maxConsecutiveWorkingDays: 6,
  maxWeeklyScheduledMinutes: 2880,
  maxDailyScheduledMinutes: 720,
  allowEmployeeShiftSwap: true,
  requirePeerAcceptanceForSwap: true,
  swapExpiryHours: 72,
  requireScheduleAcknowledgment: false,
  conflictEnforcement: {
    overlap: 'BLOCK',
    leave: 'BLOCK',
    holiday: 'WARN',
    weeklyOff: 'WARN',
    restGap: 'WARN',
    consecutiveDays: 'WARN',
    maxHours: 'WARN',
    policyCompatibility: 'WARN',
    employmentWindow: 'BLOCK',
    overnightValidity: 'BLOCK',
  },
};

export function normalizeSchedulingConfig(raw: unknown): SchedulingComplianceConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const enf = r.conflictEnforcement && typeof r.conflictEnforcement === 'object' ? r.conflictEnforcement : {};
  const mode = (v: unknown, fallback: ConflictEnforcementAction): ConflictEnforcementAction => {
    const s = String(v || '').toUpperCase();
    return s === 'BLOCK' || s === 'WARN' || s === 'OFF' ? s : fallback;
  };
  return {
    minRestBetweenShiftsMinutes: Math.max(0, Math.min(1440, Math.round(Number(r.minRestBetweenShiftsMinutes ?? DEFAULT_SCHEDULING_CONFIG.minRestBetweenShiftsMinutes)))),
    maxConsecutiveWorkingDays: Math.max(1, Math.min(31, Math.round(Number(r.maxConsecutiveWorkingDays ?? DEFAULT_SCHEDULING_CONFIG.maxConsecutiveWorkingDays)))),
    maxWeeklyScheduledMinutes: Math.max(60, Math.min(10080, Math.round(Number(r.maxWeeklyScheduledMinutes ?? DEFAULT_SCHEDULING_CONFIG.maxWeeklyScheduledMinutes)))),
    maxDailyScheduledMinutes: Math.max(60, Math.min(1440, Math.round(Number(r.maxDailyScheduledMinutes ?? DEFAULT_SCHEDULING_CONFIG.maxDailyScheduledMinutes)))),
    allowEmployeeShiftSwap: r.allowEmployeeShiftSwap !== undefined ? Boolean(r.allowEmployeeShiftSwap) : DEFAULT_SCHEDULING_CONFIG.allowEmployeeShiftSwap,
    requirePeerAcceptanceForSwap: r.requirePeerAcceptanceForSwap !== undefined ? Boolean(r.requirePeerAcceptanceForSwap) : DEFAULT_SCHEDULING_CONFIG.requirePeerAcceptanceForSwap,
    swapExpiryHours: Math.max(1, Math.min(720, Math.round(Number(r.swapExpiryHours ?? DEFAULT_SCHEDULING_CONFIG.swapExpiryHours)))),
    requireScheduleAcknowledgment: Boolean(r.requireScheduleAcknowledgment),
    conflictEnforcement: {
      overlap: mode(enf.overlap, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.overlap),
      leave: mode(enf.leave, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.leave),
      holiday: mode(enf.holiday, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.holiday),
      weeklyOff: mode(enf.weeklyOff, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.weeklyOff),
      restGap: mode(enf.restGap, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.restGap),
      consecutiveDays: mode(enf.consecutiveDays, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.consecutiveDays),
      maxHours: mode(enf.maxHours, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.maxHours),
      policyCompatibility: mode(enf.policyCompatibility, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.policyCompatibility),
      employmentWindow: mode(enf.employmentWindow, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.employmentWindow),
      overnightValidity: mode(enf.overnightValidity, DEFAULT_SCHEDULING_CONFIG.conflictEnforcement.overnightValidity),
    },
  };
}

function isValidHhMm(v: string | null | undefined): boolean {
  return Boolean(v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()));
}

/**
 * Validates shift definitions including cross-midnight inference, flex core windows,
 * non-overlapping split segments, and min/half/max duration bounds before activation.
 */
export function validateShiftDefinitionConfig(input: {
  shiftType?: string;
  startTime?: string;
  endTime?: string;
  isOvernight?: boolean;
  flexibleWindowStart?: string | null;
  flexibleWindowEnd?: string | null;
  flexCoreStart?: string | null;
  flexCoreEnd?: string | null;
  splitSegments?: SplitShiftSegmentConfig[] | null;
  minWorkMinutes?: number;
  halfDayMinutes?: number | null;
  maxDailyWorkMinutes?: number | null;
}): { valid: boolean; errors: string[]; inferredOvernight: boolean; totalSegmentMinutes: number } {
  const errors: string[] = [];
  const type = (input.shiftType || 'FIXED').toUpperCase();
  if (!(SUPPORTED_SHIFT_TYPES as readonly string[]).includes(type)) {
    errors.push(`Unsupported shiftType "${input.shiftType}". Supported types: ${SUPPORTED_SHIFT_TYPES.join(', ')}.`);
  }

  const startTime = input.startTime || '09:00';
  const endTime = input.endTime || '18:00';
  if (!isValidHhMm(startTime)) errors.push('startTime must be HH:mm (00:00–23:59).');
  if (!isValidHhMm(endTime)) errors.push('endTime must be HH:mm (00:00–23:59).');

  const sMins = parseHhMmMinutes(startTime);
  const eMins = parseHhMmMinutes(endTime);
  let inferredOvernight = Boolean(input.isOvernight) || type === 'OVERNIGHT' || eMins < sMins;

  if (input.flexibleWindowStart && !isValidHhMm(input.flexibleWindowStart)) {
    errors.push('flexibleWindowStart must be HH:mm.');
  }
  if (input.flexibleWindowEnd && !isValidHhMm(input.flexibleWindowEnd)) {
    errors.push('flexibleWindowEnd must be HH:mm.');
  }
  if (input.flexCoreStart && !isValidHhMm(input.flexCoreStart)) {
    errors.push('flexCoreStart must be HH:mm.');
  }
  if (input.flexCoreEnd && !isValidHhMm(input.flexCoreEnd)) {
    errors.push('flexCoreEnd must be HH:mm.');
  }
  if (input.flexCoreStart && input.flexCoreEnd && isValidHhMm(input.flexCoreStart) && isValidHhMm(input.flexCoreEnd)) {
    if (parseHhMmMinutes(input.flexCoreEnd) <= parseHhMmMinutes(input.flexCoreStart) && !inferredOvernight) {
      errors.push('flexCoreEnd must follow flexCoreStart on non-overnight shifts.');
    }
  }

  let totalSegmentMinutes = 0;
  if (type === 'SPLIT') {
    const segs = Array.isArray(input.splitSegments) ? input.splitSegments : [];
    if (segs.length < 2) {
      errors.push('SPLIT shifts require at least two non-overlapping work segments.');
    } else {
      for (let i = 0; i < segs.length; i += 1) {
        const seg = segs[i];
        if (!isValidHhMm(seg.startTime) || !isValidHhMm(seg.endTime)) {
          errors.push(`Split segment #${i + 1} has invalid HH:mm timestamps.`);
        }
        if (seg.startTime === seg.endTime) {
          errors.push(`Split segment #${i + 1} cannot have identical startTime and endTime.`);
        }
      }
      if (errors.length === 0) {
        const resolved = resolveSplitSegmentAnchors(segs, '2026-01-05', 'UTC');
        for (let i = 1; i < resolved.length; i += 1) {
          const prev = resolved[i - 1];
          const curr = resolved[i];
          if (curr.startAnchor.getTime() < prev.endAnchor.getTime()) {
            errors.push(`Split segment #${i + 1} overlaps segment #${i}.`);
          }
        }
        const totalSpan = resolved[resolved.length - 1].endAnchor.getTime() - resolved[0].startAnchor.getTime();
        if (totalSpan > 24 * 3600_000) {
          errors.push('Total split shift span from first segment start to last segment end cannot exceed 24 hours.');
        }
        totalSegmentMinutes = resolved.filter((s) => !s.isOptional && s.isPaid).reduce((acc, s) => acc + s.durationMinutes, 0);
        if (resolved.some((s) => s.crossesMidnight)) inferredOvernight = true;
      }
    }
  }

  if (
    input.halfDayMinutes !== undefined &&
    input.halfDayMinutes !== null &&
    input.minWorkMinutes !== undefined &&
    input.halfDayMinutes >= input.minWorkMinutes
  ) {
    errors.push('halfDayMinutes must be strictly less than minWorkMinutes.');
  }
  if (
    input.maxDailyWorkMinutes !== undefined &&
    input.maxDailyWorkMinutes !== null &&
    input.minWorkMinutes !== undefined &&
    input.maxDailyWorkMinutes < input.minWorkMinutes
  ) {
    errors.push('maxDailyWorkMinutes cannot be smaller than minWorkMinutes.');
  }

  return { valid: errors.length === 0, errors, inferredOvernight, totalSegmentMinutes };
}

export interface RotationSequenceSlot {
  dayOffset: number;
  shiftId?: string | null;
  isOff?: boolean;
  workMode?: string;
  notes?: string;
}

export interface RotationPatternInput {
  id?: string;
  name: string;
  code: string;
  patternType: string;
  cycleDays: number;
  sequence: RotationSequenceSlot[];
  effectiveFrom: Date | string;
  effectiveTo?: Date | string | null;
  defaultOffsetDays?: number;
}

/**
 * Deterministically expands a rotation pattern over any `[fromKey..toKey]` window.
 * Idempotent on repeated generation and cleanly handles multi-day/week/4-on-2-off/alternating cycles.
 */
export function expandRotationPattern(params: {
  pattern: RotationPatternInput;
  fromKey: string;
  toKey: string;
  employeeOffsetDays?: number;
}): Array<{
  dateKey: string;
  cycleIndex: number;
  shiftId: string | null;
  isOff: boolean;
  workMode: string;
  notes: string | null;
}> {
  const { pattern, fromKey, toKey } = params;
  const effFromKey = new Date(pattern.effectiveFrom).toISOString().slice(0, 10);
  const effFromUtc = dateKeyToUtcDate(effFromKey).getTime();
  const effToKey = pattern.effectiveTo ? new Date(pattern.effectiveTo).toISOString().slice(0, 10) : null;
  const cycle = Math.max(1, Number(pattern.cycleDays || 7));
  const totalOffset = Math.round(Number(pattern.defaultOffsetDays || 0) + Number(params.employeeOffsetDays || 0));

  const seq = Array.isArray(pattern.sequence) ? [...pattern.sequence] : [];
  const byDay = new Map<number, RotationSequenceSlot>();
  seq.forEach((slot, idx) => {
    const k = Number.isInteger(slot.dayOffset) ? ((slot.dayOffset % cycle) + cycle) % cycle : idx % cycle;
    byDay.set(k, slot);
  });

  const keys = eachDateKey(fromKey, toKey, 93);
  const results: Array<{
    dateKey: string;
    cycleIndex: number;
    shiftId: string | null;
    isOff: boolean;
    workMode: string;
    notes: string | null;
  }> = [];

  for (const dk of keys) {
    if (dk < effFromKey) continue;
    if (effToKey && dk > effToKey) continue;
    const dayMs = dateKeyToUtcDate(dk).getTime();
    const dayDiff = Math.floor((dayMs - effFromUtc) / 86_400_000);
    const cycleIndex = (((dayDiff + totalOffset) % cycle) + cycle) % cycle;
    const slot = byDay.get(cycleIndex) || seq[cycleIndex % Math.max(1, seq.length)];
    if (!slot) continue;
    const isOff = Boolean(slot.isOff || !slot.shiftId);
    results.push({
      dateKey: dk,
      cycleIndex,
      shiftId: isOff ? null : (slot.shiftId ?? null),
      isOff,
      workMode: (slot.workMode || 'ON_SITE').toUpperCase(),
      notes: slot.notes ?? null,
    });
  }

  return results;
}

export interface ScheduleConflictItem {
  code: string;
  severity: 'BLOCK' | 'WARN' | 'INFO';
  dateKey: string;
  employeeId: string;
  employeeName?: string;
  message: string;
  overridable: boolean;
  metadata?: Record<string, unknown>;
}

/**
 * Evaluates a candidate shift schedule slot against employee context, adjacent days (rest gaps, consecutive days,
 * weekly limits), leaves, holidays, employment boundaries, overnight transitions, and Attendance Policy rules.
 */
export function evaluateScheduleConflicts(params: {
  employee: {
    id: string;
    fullName: string;
    joiningDate?: Date | string | null;
    exitDate?: Date | string | null;
    branchId?: string | null;
    departmentId?: string | null;
    workMode?: string | null;
  };
  dateKey: string;
  candidateShift: ResolvedShiftConfig | null;
  candidateStatus: string; // SCHEDULED, OFF, SWAPPED, LEAVE, HOLIDAY, REMOTE, ON_DUTY
  candidateWorkMode: string;
  config: SchedulingComplianceConfig;
  neighborEntries: Array<{
    dateKey: string;
    status: string;
    shift: ResolvedShiftConfig | null;
  }>;
  approvedLeaves: Array<{ startKey: string; endKey: string; leaveType: string; durationMode?: string }>;
  holidays: Array<{ dateKey: string; name: string }>;
  effectivePolicy?: EffectiveAttendancePolicy | null;
  compatiblePolicyIds?: string[] | null;
  availability?: {
    preferredShiftIds?: string[];
    availableDays?: number[];
    unavailableDays?: number[];
    preferredOffDays?: number[];
    overtimeOptIn?: boolean;
    temporaryBlocks?: Array<{ fromDate: string; toDate: string; reason?: string }>;
  } | null;
}): {
  blocking: ScheduleConflictItem[];
  warnings: ScheduleConflictItem[];
  hints: ScheduleConflictItem[];
} {
  const {
    employee,
    dateKey,
    candidateShift,
    candidateStatus,
    candidateWorkMode,
    config,
    neighborEntries,
    approvedLeaves,
    holidays,
    effectivePolicy,
    compatiblePolicyIds,
    availability,
  } = params;

  const blocking: ScheduleConflictItem[] = [];
  const warnings: ScheduleConflictItem[] = [];
  const hints: ScheduleConflictItem[] = [];

  const pushIssue = (
    action: ConflictEnforcementAction,
    code: string,
    message: string,
    metadata?: Record<string, unknown>,
    overridable = action !== 'BLOCK',
  ) => {
    if (action === 'OFF') return;
    const item: ScheduleConflictItem = {
      code,
      severity: action === 'BLOCK' ? 'BLOCK' : 'WARN',
      dateKey,
      employeeId: employee.id,
      employeeName: employee.fullName,
      message,
      overridable,
      metadata,
    };
    if (action === 'BLOCK') blocking.push(item);
    else warnings.push(item);
  };

  // 1. Employment date window
  const joinKey = employee.joiningDate ? new Date(employee.joiningDate).toISOString().slice(0, 10) : null;
  const exitKey = employee.exitDate ? new Date(employee.exitDate).toISOString().slice(0, 10) : null;
  if ((joinKey && dateKey < joinKey) || (exitKey && dateKey > exitKey)) {
    pushIssue(
      config.conflictEnforcement.employmentWindow,
      'EMPLOYMENT_WINDOW_CONFLICT',
      `${employee.fullName} is outside active employment dates (${joinKey || 'start'} .. ${exitKey || 'open'}) on ${dateKey}.`,
      { joinKey, exitKey },
      false,
    );
  }

  const isOffDay = candidateStatus === 'OFF' || candidateStatus === 'LEAVE' || candidateStatus === 'HOLIDAY' || !candidateShift;

  // 2. Leave & Holiday conflicts when assigning working shift
  if (!isOffDay) {
    const leaveHit = approvedLeaves.find((l) => l.startKey <= dateKey && l.endKey >= dateKey);
    if (leaveHit) {
      pushIssue(
        config.conflictEnforcement.leave,
        'APPROVED_LEAVE_CONFLICT',
        `${employee.fullName} has approved ${leaveHit.leaveType} leave covering ${dateKey}.`,
        { leaveType: leaveHit.leaveType, durationMode: leaveHit.durationMode },
        config.conflictEnforcement.leave === 'WARN',
      );
    }
    const holidayHit = holidays.find((h) => h.dateKey === dateKey);
    if (holidayHit) {
      pushIssue(
        config.conflictEnforcement.holiday,
        'HOLIDAY_CONFLICT',
        `${dateKey} is holiday "${holidayHit.name}".`,
        { holidayName: holidayHit.name },
        true,
      );
    }
    const weekday = getIsoWeekdayForKey(dateKey);
    const weeklyOffs = candidateShift?.weeklyOffDays || [6, 7];
    if (weeklyOffs.includes(weekday)) {
      pushIssue(
        config.conflictEnforcement.weeklyOff,
        'WEEKLY_OFF_CONFLICT',
        `${dateKey} falls on shift weekly-off day #${weekday}.`,
        { weekday },
        true,
      );
    }
  }

  if (!isOffDay && candidateShift) {
    // 3. Policy compatibility & work-mode enforcement
    if (effectivePolicy) {
      if (effectivePolicy.allowedWorkModes?.length && !effectivePolicy.allowedWorkModes.includes(candidateWorkMode.toUpperCase())) {
        pushIssue(
          config.conflictEnforcement.policyCompatibility,
          'WORK_MODE_INCOMPATIBLE_WITH_POLICY',
          `Work mode ${candidateWorkMode} is restricted by effective Attendance Policy "${effectivePolicy.policyName || 'Default'}".`,
          { policyId: effectivePolicy.policyId, allowedWorkModes: effectivePolicy.allowedWorkModes },
          true,
        );
      }
      if ((candidateShift.shiftType || '').toUpperCase() === 'SPLIT' && effectivePolicy.allowMultipleSessionsPerDay === false) {
        pushIssue(
          config.conflictEnforcement.policyCompatibility,
          'SPLIT_SHIFT_POLICY_INCOMPATIBLE',
          `SPLIT shift "${candidateShift.code}" requires multiple daily sessions, which is disabled by policy "${effectivePolicy.policyName || 'Default'}".`,
          { policyId: effectivePolicy.policyId },
          true,
        );
      }
      if (
        Array.isArray(compatiblePolicyIds) &&
        compatiblePolicyIds.length > 0 &&
        effectivePolicy.policyId &&
        !compatiblePolicyIds.includes(effectivePolicy.policyId)
      ) {
        pushIssue(
          config.conflictEnforcement.policyCompatibility,
          'INCOMPATIBLE_ATTENDANCE_POLICY',
          `Shift "${candidateShift.code}" is marked incompatible with employee policy "${effectivePolicy.policyName || effectivePolicy.policyId}".`,
          { policyId: effectivePolicy.policyId, compatiblePolicyIds },
          true,
        );
      }
    }

    // 4. Rest-gap, overlap & overnight validation against D-1 and D+1
    const candAnchors = buildShiftWindowAnchors(candidateShift, dateKey);
    const candDurationMins = Math.max(0, candidateShift.minWorkMinutes || candAnchors.shiftDurationMinutes);
    if (candDurationMins > config.maxDailyScheduledMinutes) {
      pushIssue(
        config.conflictEnforcement.maxHours,
        'MAX_DAILY_HOURS_EXCEEDED',
        `Scheduled shift duration (${candDurationMins}m) exceeds workspace daily limit (${config.maxDailyScheduledMinutes}m).`,
        { scheduledMinutes: candDurationMins, maxDailyScheduledMinutes: config.maxDailyScheduledMinutes },
        true,
      );
    }

    const prevDay = dateKeyToUtcDate(dateKey);
    prevDay.setUTCDate(prevDay.getUTCDate() - 1);
    const prevKey = prevDay.toISOString().slice(0, 10);

    const nextDay = dateKeyToUtcDate(dateKey);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const nextKey = nextDay.toISOString().slice(0, 10);

    const neighborMap = new Map(neighborEntries.map((n) => [n.dateKey, n]));
    const prevEntry = neighborMap.get(prevKey);
    if (prevEntry && prevEntry.shift && !['OFF', 'LEAVE', 'HOLIDAY'].includes(prevEntry.status)) {
      const prevAnchors = buildShiftWindowAnchors(prevEntry.shift, prevKey);
      const gapMs = candAnchors.startAnchor.getTime() - prevAnchors.endAnchor.getTime();
      const gapMinutes = Math.round(gapMs / 60_000);
      if (gapMinutes < 0) {
        pushIssue(
          config.conflictEnforcement.overlap,
          'OVERLAPPING_SHIFT',
          `Shift on ${dateKey} overlaps previous day's shift (${prevEntry.shift.code} ending ${prevAnchors.endAnchor.toISOString()}).`,
          { prevShiftCode: prevEntry.shift.code, overlapMinutes: Math.abs(gapMinutes) },
          false,
        );
      } else if (gapMinutes < config.minRestBetweenShiftsMinutes) {
        pushIssue(
          config.conflictEnforcement.restGap,
          'INSUFFICIENT_REST_GAP',
          `Only ${gapMinutes}m rest after ${prevKey} (${prevEntry.shift.code}); minimum required is ${config.minRestBetweenShiftsMinutes}m.`,
          { restMinutes: gapMinutes, minRestBetweenShiftsMinutes: config.minRestBetweenShiftsMinutes },
          true,
        );
      }
    }

    const nextEntry = neighborMap.get(nextKey);
    if (nextEntry && nextEntry.shift && !['OFF', 'LEAVE', 'HOLIDAY'].includes(nextEntry.status)) {
      const nextAnchors = buildShiftWindowAnchors(nextEntry.shift, nextKey);
      const gapMinutes = Math.round((nextAnchors.startAnchor.getTime() - candAnchors.endAnchor.getTime()) / 60_000);
      if (gapMinutes < 0) {
        pushIssue(
          config.conflictEnforcement.overlap,
          'OVERLAPPING_SHIFT',
          `Overnight/late shift on ${dateKey} overlaps ${nextKey} shift (${nextEntry.shift.code}).`,
          { nextShiftCode: nextEntry.shift.code, overlapMinutes: Math.abs(gapMinutes) },
          false,
        );
      } else if (gapMinutes < config.minRestBetweenShiftsMinutes) {
        pushIssue(
          config.conflictEnforcement.restGap,
          'INSUFFICIENT_REST_GAP',
          `Only ${gapMinutes}m rest before ${nextKey} (${nextEntry.shift.code}); minimum required is ${config.minRestBetweenShiftsMinutes}m.`,
          { restMinutes: gapMinutes, minRestBetweenShiftsMinutes: config.minRestBetweenShiftsMinutes },
          true,
        );
      }
    }

    // 5. Consecutive working days & 7-day rolling hours
    let streak = 1;
    let cursor = dateKeyToUtcDate(dateKey);
    for (let i = 1; i <= 14; i += 1) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      const k = cursor.toISOString().slice(0, 10);
      const ent = neighborMap.get(k);
      if (!ent || !ent.shift || ['OFF', 'LEAVE', 'HOLIDAY'].includes(ent.status)) break;
      streak += 1;
    }
    cursor = dateKeyToUtcDate(dateKey);
    for (let i = 1; i <= 14; i += 1) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const k = cursor.toISOString().slice(0, 10);
      const ent = neighborMap.get(k);
      if (!ent || !ent.shift || ['OFF', 'LEAVE', 'HOLIDAY'].includes(ent.status)) break;
      streak += 1;
    }
    if (streak > config.maxConsecutiveWorkingDays) {
      pushIssue(
        config.conflictEnforcement.consecutiveDays,
        'CONSECUTIVE_DAYS_EXCEEDED',
        `${employee.fullName} reaches ${streak} consecutive working days (limit ${config.maxConsecutiveWorkingDays}).`,
        { consecutiveDays: streak, limit: config.maxConsecutiveWorkingDays },
        true,
      );
    }

    // Weekly scheduled minutes (ISO week Mon..Sun containing dateKey)
    const wd = getIsoWeekdayForKey(dateKey);
    const mon = dateKeyToUtcDate(dateKey);
    mon.setUTCDate(mon.getUTCDate() - (wd - 1));
    let weeklyMinutes = candDurationMins;
    for (let i = 0; i < 7; i += 1) {
      const d = new Date(mon.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      if (d === dateKey) continue;
      const ent = neighborMap.get(d);
      if (ent?.shift && !['OFF', 'LEAVE', 'HOLIDAY'].includes(ent.status)) {
        weeklyMinutes += Math.max(0, ent.shift.minWorkMinutes || 480);
      }
    }
    if (weeklyMinutes > config.maxWeeklyScheduledMinutes) {
      pushIssue(
        config.conflictEnforcement.maxHours,
        'MAX_WEEKLY_HOURS_EXCEEDED',
        `Weekly scheduled hours (${Math.round(weeklyMinutes / 60)}h) exceed configured cap (${Math.round(config.maxWeeklyScheduledMinutes / 60)}h).`,
        { weeklyMinutes, maxWeeklyScheduledMinutes: config.maxWeeklyScheduledMinutes },
        true,
      );
    }

    // 6. Availability preference soft hints (never block scheduling on preference alone unless conflict)
    if (availability) {
      const availWeekday = getIsoWeekdayForKey(dateKey);
      const tempHit = (availability.temporaryBlocks || []).find((b) => b.fromDate <= dateKey && b.toDate >= dateKey);
      if (tempHit) {
        hints.push({
          code: 'TEMP_AVAILABILITY_BLOCK',
          severity: 'INFO',
          dateKey,
          employeeId: employee.id,
          employeeName: employee.fullName,
          message: `${employee.fullName} marked temporary unavailability (${tempHit.reason || 'Requested off'}) on ${dateKey}.`,
          overridable: true,
        });
      } else if (availability.unavailableDays?.includes(availWeekday)) {
        hints.push({
          code: 'UNAVAILABLE_DAY_PREFERENCE',
          severity: 'INFO',
          dateKey,
          employeeId: employee.id,
          employeeName: employee.fullName,
          message: `${employee.fullName} marks weekday #${availWeekday} as unavailable in preferences.`,
          overridable: true,
        });
      }
      if (
        candidateShift.id &&
        Array.isArray(availability.preferredShiftIds) &&
        availability.preferredShiftIds.length > 0 &&
        !availability.preferredShiftIds.includes(candidateShift.id)
      ) {
        hints.push({
          code: 'NON_PREFERRED_SHIFT',
          severity: 'INFO',
          dateKey,
          employeeId: employee.id,
          employeeName: employee.fullName,
          message: `${candidateShift.name} is outside employee's preferred shift list.`,
          overridable: true,
        });
      }
    }
  }

  return { blocking, warnings, hints };
}

/**
 * Deterministic candidate ranker for open shifts and understaffed coverage gaps (zero AI calls).
 */
export function rankSchedulingCandidates(candidates: Array<{
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  matchesScope: boolean;
  hasPreferredShift: boolean;
  isAvailableDay: boolean;
  overtimeOptIn: boolean;
  blockingConflicts: number;
  warningConflicts: number;
  weeklyScheduledMinutes: number;
  maxWeeklyMinutes: number;
}>) {
  return candidates
    .map((c) => {
      let score = 0;
      const reasons: string[] = [];
      if (c.blockingConflicts === 0) {
        score += 100;
        reasons.push('Zero blocking conflicts');
      } else {
        score -= 500 * c.blockingConflicts;
        reasons.push(`${c.blockingConflicts} blocking conflict(s)`);
      }
      if (c.matchesScope) {
        score += 20;
        reasons.push('Matches dept/branch/team');
      }
      if (c.isAvailableDay) {
        score += 30;
        reasons.push('Available per preferences');
      }
      if (c.hasPreferredShift) {
        score += 25;
        reasons.push('Preferred shift');
      }
      if (c.warningConflicts === 0) {
        score += 15;
      } else {
        score -= 10 * c.warningConflicts;
        reasons.push(`${c.warningConflicts} warning(s)`);
      }
      const utilization = c.maxWeeklyMinutes > 0 ? c.weeklyScheduledMinutes / c.maxWeeklyMinutes : 0;
      const workloadScore = Math.max(0, Math.round((1 - utilization) * 25));
      score += workloadScore;
      reasons.push(`Current weekly load ${Math.round(c.weeklyScheduledMinutes / 60)}h`);
      if (c.overtimeOptIn) {
        score += 5;
        reasons.push('OT opt-in');
      }
      return {
        ...c,
        score,
        eligible: c.blockingConflicts === 0,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score || a.weeklyScheduledMinutes - b.weeklyScheduledMinutes || a.employeeName.localeCompare(b.employeeName));
}

export interface CombinedShiftPolicyResolution {
  effectiveShift: ResolvedShiftConfig;
  effectivePolicy: EffectiveAttendancePolicy;
  fieldOwnership: {
    scheduleTimingOwner: 'SHIFT_DEFINITION';
    graceMinutesOwner: 'POLICY_OVERRIDE' | 'SHIFT_DEFINITION';
    paidBreakMinutesOwner: 'POLICY_OR_SHIFT_MAX';
    overtimeThresholdOwner: 'POLICY_OVERRIDE' | 'SHIFT_DEFINITION';
    verificationOwner: 'PLATFORM_AND_POLICY_WITH_SHIFT_METHODS';
  };
  combinedRequiredMethods: string[];
}

/**
 * Combines independently resolved Effective Shift and Effective Attendance Policy cleanly
 * using explicit field ownership while ensuring Platform restrictions & Policy controls cannot be weakened.
 */
export function mergeShiftAndAttendancePolicy(
  shift: ResolvedShiftConfig,
  policy: EffectiveAttendancePolicy,
): CombinedShiftPolicyResolution {
  const shiftMethodsRaw =
    shift.requiredMethods && typeof shift.requiredMethods === 'object'
      ? Array.isArray((shift.requiredMethods as any).methods)
        ? ((shift.requiredMethods as any).methods as unknown[]).map((m) => String(m).toUpperCase())
        : []
      : [];
  const allowedSet = new Set((policy.allowedMethods || ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK']).map((m) => m.toUpperCase()));
  const combinedRequiredMethods = shiftMethodsRaw.filter((m) => allowedSet.has(m));

  const policyIsWorkspaceFallback = !policy.policyId || policy.scopeType === 'WORKSPACE_SETTINGS';
  const shiftIsWorkspaceSynthetic = !shift.id || shift.code === 'DEFAULT_WS';
  const graceOwner: 'POLICY_OVERRIDE' | 'SHIFT_DEFINITION' =
    !shiftIsWorkspaceSynthetic && policyIsWorkspaceFallback && shift.graceMinutes !== undefined
      ? 'SHIFT_DEFINITION'
      : 'POLICY_OVERRIDE';
  const otOwner: 'POLICY_OVERRIDE' | 'SHIFT_DEFINITION' = policy.overtimeThresholdMinutes != null ? 'POLICY_OVERRIDE' : 'SHIFT_DEFINITION';

  const effectiveShift: ResolvedShiftConfig = {
    ...shift,
    graceMinutes: graceOwner === 'SHIFT_DEFINITION' ? shift.graceMinutes : (policy.graceMinutes ?? shift.graceMinutes),
    overtimeThresholdMinutes: otOwner === 'POLICY_OVERRIDE' ? Number(policy.overtimeThresholdMinutes) : shift.overtimeThresholdMinutes,
    paidBreakMinutes: Math.max(shift.paidBreakMinutes ?? 0, policy.paidBreakMinutes ?? 0),
    flexCoreStart: shift.flexCoreStart || policy.flexCoreStart || null,
    flexCoreEnd: shift.flexCoreEnd || policy.flexCoreEnd || null,
  };

  return {
    effectiveShift,
    effectivePolicy: policy,
    fieldOwnership: {
      scheduleTimingOwner: 'SHIFT_DEFINITION',
      graceMinutesOwner: graceOwner,
      paidBreakMinutesOwner: 'POLICY_OR_SHIFT_MAX',
      overtimeThresholdOwner: otOwner,
      verificationOwner: 'PLATFORM_AND_POLICY_WITH_SHIFT_METHODS',
    },
    combinedRequiredMethods,
  };
}
