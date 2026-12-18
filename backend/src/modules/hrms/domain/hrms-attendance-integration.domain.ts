import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import {
  dateKeyToUtcDate,
  formatDateKeyInTz,
  localDateTimeInTzToUtc,
  parseHhMmMinutes,
  resolveTimeZone,
} from './workforce-calculator';

export type IssueSeverity = 'BLOCKING' | 'REVIEW_REQUIRED' | 'WARNING' | 'INFO';

export function resolveShiftDailyMinutes(
  shiftMinWorkMinutes?: number | null,
  standardDailyHours?: number | null,
): number {
  if (typeof shiftMinWorkMinutes === 'number' && Number.isFinite(shiftMinWorkMinutes) && shiftMinWorkMinutes > 0) {
    return shiftMinWorkMinutes;
  }
  const stdHours =
    typeof standardDailyHours === 'number' && Number.isFinite(standardDailyHours) && standardDailyHours > 0
      ? standardDailyHours
      : 8;
  return Math.round(stdHours * 60);
}

/**
 * Resolves fractional leave days from persisted leave fields and shift/payroll daily minutes.
 * Replaces hardcoded 8-hour divisors across period reconciliation and fallback handlers.
 */
export function resolveLeaveDurationUnits(params: {
  durationMode?: string | null;
  totalHours?: Prisma.Decimal.Value | number | null;
  startTime?: string | null;
  endTime?: string | null;
  shiftMinWorkMinutes?: number | null;
  standardDailyHours?: number | null;
}): number {
  const mode = String(params.durationMode || 'FULL_DAY').toUpperCase();
  if (mode === 'FULL_DAY') return 1;
  if (mode === 'HALF_DAY') return 0.5;
  if (mode === 'HOURLY') {
    const dailyMins = resolveShiftDailyMinutes(params.shiftMinWorkMinutes, params.standardDailyHours);
    let minsDec = dec(0);
    if (params.totalHours != null) {
      const hDec = dec(params.totalHours);
      if (hDec.greaterThan(0)) minsDec = hDec.times(60);
    }
    if (minsDec.lessThanOrEqualTo(0) && params.startTime && params.endTime) {
      const s = parseHhMmMinutes(params.startTime);
      const e = parseHhMmMinutes(params.endTime);
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
        minsDec = dec(e - s);
      }
    }
    if (minsDec.lessThanOrEqualTo(0)) minsDec = dec(60);
    const ratio = minsDec.dividedBy(Math.max(60, dailyMins));
    return roundDec(Prisma.Decimal.min(dec(1), Prisma.Decimal.max(dec(0), ratio)), 4).toNumber();
  }
  return 1;
}

/**
 * Computes exact overlap minutes between [windowStart, windowEnd] and the configured night window
 * (e.g. 22:00..06:00 or 23:00..05:00) in the resolved timezone.
 */
export function computeNightWindowOverlapMinutes(params: {
  windowStart: Date | null | undefined;
  windowEnd: Date | null | undefined;
  nightWindowStart?: string | null;
  nightWindowEnd?: string | null;
  timeZone?: string | null;
}): number {
  const { windowStart, windowEnd } = params;
  if (!windowStart || !windowEnd) return 0;
  const startMs = windowStart.getTime();
  const endMs = windowEnd.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;

  const tz = resolveTimeZone(params.timeZone || 'UTC');
  const nightStartStr = params.nightWindowStart || '22:00';
  const nightEndStr = params.nightWindowEnd || '06:00';
  const nsMins = parseHhMmMinutes(nightStartStr);
  const neMins = parseHhMmMinutes(nightEndStr);
  if (!Number.isFinite(nsMins) || !Number.isFinite(neMins) || nsMins === neMins) return 0;

  const anchorDateKey = formatDateKeyInTz(windowStart, tz);
  const endDateKey = formatDateKeyInTz(windowEnd, tz);
  const prevDate = dateKeyToUtcDate(anchorDateKey);
  prevDate.setUTCDate(prevDate.getUTCDate() - 1);
  const nextDate = dateKeyToUtcDate(endDateKey);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);

  const dayCursor = new Date(prevDate.getTime());
  const intervals: Array<[number, number]> = [];
  let guard = 0;
  while (dayCursor <= nextDate && guard < 8) {
    guard += 1;
    const dk = dayCursor.toISOString().slice(0, 10);
    const nsUtc = localDateTimeInTzToUtc(dk, nightStartStr, tz);
    let neUtc: Date;
    if (neMins > nsMins) {
      neUtc = localDateTimeInTzToUtc(dk, nightEndStr, tz);
    } else {
      const plus1 = dateKeyToUtcDate(dk);
      plus1.setUTCDate(plus1.getUTCDate() + 1);
      neUtc = localDateTimeInTzToUtc(plus1.toISOString().slice(0, 10), nightEndStr, tz);
    }
    intervals.push([nsUtc.getTime(), neUtc.getTime()]);
    dayCursor.setUTCDate(dayCursor.getUTCDate() + 1);
  }

  let overlapMs = 0;
  for (const [nStart, nEnd] of intervals) {
    const s = Math.max(startMs, nStart);
    const e = Math.min(endMs, nEnd);
    if (e > s) overlapMs += e - s;
  }
  return Math.max(0, Math.round(overlapMs / 60_000));
}

export interface CategorizedOvertimeResult {
  category: 'HOLIDAY' | 'WEEKEND' | 'NIGHT' | 'WEEKDAY' | 'MIXED' | null;
  weekdayMinutes: number;
  weekendMinutes: number;
  holidayMinutes: number;
  nightMinutes: number;
  nightWorkMinutes: number;
  effectiveMultiplier: number;
}

/**
 * Classifies approved/qualified overtime minutes without double-counting the same minute across categories.
 */
export function categorizeOvertimeMinutes(params: {
  overtimeMinutes: number;
  workStart: Date | null | undefined;
  workEnd: Date | null | undefined;
  isHoliday: boolean;
  isWeeklyOff: boolean;
  nightWindowStart?: string | null;
  nightWindowEnd?: string | null;
  timeZone?: string | null;
  multipliers?: { weekday: number; weekend: number; holiday: number; night: number };
}): CategorizedOvertimeResult {
  const otMins = Math.max(0, Math.round(params.overtimeMinutes || 0));
  const mult = params.multipliers || { weekday: 1.5, weekend: 2.0, holiday: 2.5, night: 1.75 };
  const nightWorkMinutes = computeNightWindowOverlapMinutes({
    windowStart: params.workStart,
    windowEnd: params.workEnd,
    nightWindowStart: params.nightWindowStart,
    nightWindowEnd: params.nightWindowEnd,
    timeZone: params.timeZone,
  });

  if (otMins <= 0) {
    return {
      category: null,
      weekdayMinutes: 0,
      weekendMinutes: 0,
      holidayMinutes: 0,
      nightMinutes: 0,
      nightWorkMinutes,
      effectiveMultiplier: mult.weekday,
    };
  }

  if (params.isHoliday) {
    return {
      category: 'HOLIDAY',
      weekdayMinutes: 0,
      weekendMinutes: 0,
      holidayMinutes: otMins,
      nightMinutes: 0,
      nightWorkMinutes,
      effectiveMultiplier: mult.holiday,
    };
  }

  if (params.isWeeklyOff) {
    return {
      category: 'WEEKEND',
      weekdayMinutes: 0,
      weekendMinutes: otMins,
      holidayMinutes: 0,
      nightMinutes: 0,
      nightWorkMinutes,
      effectiveMultiplier: mult.weekend,
    };
  }

  let nightOtMins = 0;
  if (params.workEnd && params.workStart && params.workEnd.getTime() > params.workStart.getTime()) {
    const otStart = new Date(Math.max(params.workStart.getTime(), params.workEnd.getTime() - otMins * 60_000));
    nightOtMins = Math.min(
      otMins,
      computeNightWindowOverlapMinutes({
        windowStart: otStart,
        windowEnd: params.workEnd,
        nightWindowStart: params.nightWindowStart,
        nightWindowEnd: params.nightWindowEnd,
        timeZone: params.timeZone,
      }),
    );
  }
  const weekdayOtMins = Math.max(0, otMins - nightOtMins);
  const category = nightOtMins > 0 && weekdayOtMins > 0 ? 'MIXED' : nightOtMins > 0 ? 'NIGHT' : 'WEEKDAY';
  const weightedMultiplier =
    otMins > 0
      ? Number(((weekdayOtMins * mult.weekday + nightOtMins * mult.night) / otMins).toFixed(4))
      : mult.weekday;

  return {
    category,
    weekdayMinutes: weekdayOtMins,
    weekendMinutes: 0,
    holidayMinutes: 0,
    nightMinutes: nightOtMins,
    nightWorkMinutes,
    effectiveMultiplier: weightedMultiplier,
  };
}

export interface LateDeductionConfigLike {
  enabled?: boolean;
  thresholdMinutes?: number;
  latesPerHalfDay?: number;
  latesPerFullDay?: number;
  requiresApprovalBeforePayrollDeduction?: boolean;
}

export function computeLateDeductionDays(params: {
  records: Array<{ lateMinutes?: number | null; discrepancyStatus?: string | null; status?: string | null }>;
  lateDeduction?: LateDeductionConfigLike | null;
}): { qualifyingLateCount: number; lateDeductionDays: number; waivedOrPendingCount: number } {
  const cfg = params.lateDeduction;
  if (!cfg?.enabled) {
    return { qualifyingLateCount: 0, lateDeductionDays: 0, waivedOrPendingCount: 0 };
  }
  const threshold = Number(cfg.thresholdMinutes ?? 15);
  let qualifying = 0;
  let skipped = 0;
  for (const r of params.records) {
    const lateMins = Number(r.lateMinutes || 0);
    if (lateMins < threshold) continue;
    if (r.discrepancyStatus === 'WAIVED') {
      skipped += 1;
      continue;
    }
    if (cfg.requiresApprovalBeforePayrollDeduction && r.discrepancyStatus === 'OPEN') {
      skipped += 1;
      continue;
    }
    qualifying += 1;
  }

  let deduction = 0;
  const fullDiv = Number(cfg.latesPerFullDay || 0);
  const halfDiv = Number(cfg.latesPerHalfDay || 0);
  if (fullDiv > 0 && qualifying >= fullDiv) {
    const fullUnits = Math.floor(qualifying / fullDiv);
    deduction += fullUnits;
    const remainder = qualifying % fullDiv;
    if (halfDiv > 0 && remainder >= halfDiv) {
      deduction += Math.floor(remainder / halfDiv) * 0.5;
    }
  } else if (halfDiv > 0 && qualifying >= halfDiv) {
    deduction += Math.floor(qualifying / halfDiv) * 0.5;
  }

  return {
    qualifyingLateCount: qualifying,
    lateDeductionDays: Number(deduction.toFixed(2)),
    waivedOrPendingCount: skipped,
  };
}

export interface ShiftAllowanceRuleLike {
  id: string;
  code?: string | null;
  name?: string | null;
  isOvernight?: boolean;
  shiftAllowanceAmount?: number | string | null;
  shiftAllowanceMode?: string | null;
  nightAllowanceAmount?: number | string | null;
  weekendAllowanceAmount?: number | string | null;
  holidayAllowanceAmount?: number | string | null;
  fieldAllowanceAmount?: number | string | null;
}

export interface AllowanceComputationResult {
  shiftAllowanceAmount: number;
  nightAllowanceAmount: number;
  weekendAllowanceAmount: number;
  holidayAllowanceAmount: number;
  fieldAllowanceAmount: number;
  totalAllowances: number;
  explanations: Array<{
    code: string;
    label: string;
    amount: number;
    reason: string;
    units: number;
    rate: number;
  }>;
}

export function computeShiftAndWorkAllowances(params: {
  records: Array<{
    shiftId?: string | null;
    status: string;
    workMode?: string | null;
    workMinutes?: number | null;
    nightWorkMinutes?: number | null;
    fieldWorkMinutes?: number | null;
    isHoliday?: boolean | null;
    isWeeklyOff?: boolean | null;
    isOnDuty?: boolean | null;
    payableUnits?: number | null;
    calculationMeta?: Record<string, any> | null;
  }>;
  shiftsById: Map<string, ShiftAllowanceRuleLike>;
  activeDaysInPeriod: number;
  totalCalendarDaysInPeriod: number;
}): AllowanceComputationResult {
  let shiftAllowanceAmount = 0;
  let nightAllowanceAmount = 0;
  let weekendAllowanceAmount = 0;
  let holidayAllowanceAmount = 0;
  let fieldAllowanceAmount = 0;
  const explanations: AllowanceComputationResult['explanations'] = [];

  const workedStatuses = new Set(['PRESENT', 'LATE', 'REMOTE', 'HALF_DAY', 'HOLIDAY', 'WEEKLY_OFF', 'ON_LEAVE']);
  const eligibleRecs = params.records.filter(
    (r) =>
      workedStatuses.has(r.status) &&
      (Number(r.workMinutes || 0) > 0 || ['PRESENT', 'LATE', 'REMOTE', 'HALF_DAY'].includes(r.status)),
  );

  // Group records by shiftId to preserve per-shift explanation and avoid double monthly allowances
  const recsByShift = new Map<string, typeof eligibleRecs>();
  for (const r of eligibleRecs) {
    if (!r.shiftId) continue;
    const list = recsByShift.get(r.shiftId) || [];
    list.push(r);
    recsByShift.set(r.shiftId, list);
  }

  for (const [shiftId, recs] of recsByShift.entries()) {
    const shift = params.shiftsById.get(shiftId);
    if (!shift) continue;
    const shiftLabel = shift.code ? `${shift.name || shift.code} (${shift.code})` : shift.name || shift.id;

    // 1. Base Shift Allowance (NONE, PER_DAY, PER_HOUR, PER_MONTH, OVERNIGHT_BONUS)
    const baseAmtDec = dec(shift.shiftAllowanceAmount || 0);
    const baseAmt = roundDec(baseAmtDec, 2).toNumber();
    const mode = String(shift.shiftAllowanceMode || 'NONE').toUpperCase();
    if (baseAmtDec.greaterThan(0) && mode !== 'NONE') {
      if (mode === 'PER_DAY') {
        const unitsDec = recs.reduce((s, r) => s.plus(r.status === 'HALF_DAY' ? '0.5' : 1), dec(0));
        const amtDec = roundDec(unitsDec.times(baseAmtDec), 2);
        const amt = amtDec.toNumber();
        if (amtDec.greaterThan(0)) {
          shiftAllowanceAmount = roundDec(dec(shiftAllowanceAmount).plus(amtDec), 2).toNumber();
          const units = roundDec(unitsDec, 4).toNumber();
          explanations.push({
            code: `SHIFT_DAY_${shift.code || shift.id}`,
            label: `Shift Allowance (${shiftLabel})`,
            amount: amt,
            units,
            rate: baseAmt,
            reason: `${units} worked shift day(s) × ${baseAmt}/day`,
          });
        }
      } else if (mode === 'PER_HOUR') {
        const totalWorkMins = recs.reduce((s, r) => s + Number(r.workMinutes || 0), 0);
        const hoursDec = roundDec(dec(totalWorkMins).dividedBy(60), 2);
        const amtDec = roundDec(hoursDec.times(baseAmtDec), 2);
        const amt = amtDec.toNumber();
        if (amtDec.greaterThan(0)) {
          shiftAllowanceAmount = roundDec(dec(shiftAllowanceAmount).plus(amtDec), 2).toNumber();
          const hours = hoursDec.toNumber();
          explanations.push({
            code: `SHIFT_HOUR_${shift.code || shift.id}`,
            label: `Shift Hourly Allowance (${shiftLabel})`,
            amount: amt,
            units: hours,
            rate: baseAmt,
            reason: `${hours} shift hour(s) × ${baseAmt}/hr`,
          });
        }
      } else if (mode === 'PER_MONTH') {
        const prorationDec =
          params.totalCalendarDaysInPeriod > 0
            ? Prisma.Decimal.min(
                dec(1),
                Prisma.Decimal.max(dec(0), dec(params.activeDaysInPeriod).dividedBy(params.totalCalendarDaysInPeriod)),
              )
            : dec(1);
        const amtDec = roundDec(baseAmtDec.times(prorationDec), 2);
        const amt = amtDec.toNumber();
        if (amtDec.greaterThan(0)) {
          shiftAllowanceAmount = roundDec(dec(shiftAllowanceAmount).plus(amtDec), 2).toNumber();
          const proration = roundDec(prorationDec, 4).toNumber();
          explanations.push({
            code: `SHIFT_MONTH_${shift.code || shift.id}`,
            label: `Monthly Shift Allowance (${shiftLabel})`,
            amount: amt,
            units: proration,
            rate: baseAmt,
            reason:
              prorationDec.lessThan(1)
                ? `Prorated monthly shift allowance (${params.activeDaysInPeriod}/${params.totalCalendarDaysInPeriod} active days)`
                : `Fixed monthly shift allowance on active roster`,
          });
        }
      } else if (mode === 'OVERNIGHT_BONUS') {
        const nightUnits = recs.filter(
          (r) =>
            shift.isOvernight ||
            Number(r.nightWorkMinutes || 0) >= 60 ||
            Boolean((r.calculationMeta as any)?.isOvernight),
        ).length;
        const amtDec = roundDec(dec(nightUnits).times(baseAmtDec), 2);
        const amt = amtDec.toNumber();
        if (amtDec.greaterThan(0)) {
          nightAllowanceAmount = roundDec(dec(nightAllowanceAmount).plus(amtDec), 2).toNumber();
          explanations.push({
            code: `OVERNIGHT_${shift.code || shift.id}`,
            label: `Overnight Shift Bonus (${shiftLabel})`,
            amount: amt,
            units: nightUnits,
            rate: baseAmt,
            reason: `${nightUnits} overnight duty day(s) × ${baseAmt}`,
          });
        }
      }
    }

    // 2. Specialized Night / Weekend / Holiday / Field allowances defined on shift
    const nightRateDec = dec(shift.nightAllowanceAmount || 0);
    const nightRate = roundDec(nightRateDec, 2).toNumber();
    if (nightRateDec.greaterThan(0)) {
      const nightDays = recs.filter((r) => {
        const metaNight = Number((r.calculationMeta as any)?.nightWorkMinutes || 0);
        if (typeof r.nightWorkMinutes === 'number') {
          return r.nightWorkMinutes >= 60 || metaNight >= 60;
        }
        return metaNight >= 60 || Boolean(shift.isOvernight || (r.calculationMeta as any)?.isOvernight);
      }).length;
      if (nightDays > 0) {
        const amtDec = roundDec(dec(nightDays).times(nightRateDec), 2);
        const amt = amtDec.toNumber();
        nightAllowanceAmount = roundDec(dec(nightAllowanceAmount).plus(amtDec), 2).toNumber();
        explanations.push({
          code: `NIGHT_ALLOW_${shift.code || shift.id}`,
          label: `Night Duty Allowance (${shiftLabel})`,
          amount: amt,
          units: nightDays,
          rate: nightRate,
          reason: `${nightDays} night-window shift day(s) × ${nightRate}`,
        });
      }
    }

    const wkRateDec = dec(shift.weekendAllowanceAmount || 0);
    const wkRate = roundDec(wkRateDec, 2).toNumber();
    if (wkRateDec.greaterThan(0)) {
      const wkDays = recs.filter((r) => Boolean(r.isWeeklyOff) && Number(r.workMinutes || 0) > 0).length;
      if (wkDays > 0) {
        const amtDec = roundDec(dec(wkDays).times(wkRateDec), 2);
        const amt = amtDec.toNumber();
        weekendAllowanceAmount = roundDec(dec(weekendAllowanceAmount).plus(amtDec), 2).toNumber();
        explanations.push({
          code: `WEEKEND_ALLOW_${shift.code || shift.id}`,
          label: `Weekend Duty Allowance (${shiftLabel})`,
          amount: amt,
          units: wkDays,
          rate: wkRate,
          reason: `${wkDays} worked weekly-off day(s) × ${wkRate}`,
        });
      }
    }

    const holRateDec = dec(shift.holidayAllowanceAmount || 0);
    const holRate = roundDec(holRateDec, 2).toNumber();
    if (holRateDec.greaterThan(0)) {
      const holDays = recs.filter((r) => Boolean(r.isHoliday) && Number(r.workMinutes || 0) > 0).length;
      if (holDays > 0) {
        const amtDec = roundDec(dec(holDays).times(holRateDec), 2);
        const amt = amtDec.toNumber();
        holidayAllowanceAmount = roundDec(dec(holidayAllowanceAmount).plus(amtDec), 2).toNumber();
        explanations.push({
          code: `HOLIDAY_ALLOW_${shift.code || shift.id}`,
          label: `Holiday Duty Allowance (${shiftLabel})`,
          amount: amt,
          units: holDays,
          rate: holRate,
          reason: `${holDays} worked public holiday day(s) × ${holRate}`,
        });
      }
    }

    const fldRateDec = dec(shift.fieldAllowanceAmount || 0);
    const fldRate = roundDec(fldRateDec, 2).toNumber();
    if (fldRateDec.greaterThan(0)) {
      const fldDays = recs.filter(
        (r) =>
          (String(r.workMode || '').toUpperCase() === 'FIELD' || Boolean(r.isOnDuty) || Number(r.fieldWorkMinutes || 0) > 0) &&
          Number(r.workMinutes || 0) > 0,
      ).length;
      if (fldDays > 0) {
        const amtDec = roundDec(dec(fldDays).times(fldRateDec), 2);
        const amt = amtDec.toNumber();
        fieldAllowanceAmount = roundDec(dec(fieldAllowanceAmount).plus(amtDec), 2).toNumber();
        explanations.push({
          code: `FIELD_ALLOW_${shift.code || shift.id}`,
          label: `Field / On-Duty Allowance (${shiftLabel})`,
          amount: amt,
          units: fldDays,
          rate: fldRate,
          reason: `${fldDays} field/on-duty day(s) × ${fldRate}`,
        });
      }
    }
  }

  shiftAllowanceAmount = roundDec(shiftAllowanceAmount, 2).toNumber();
  nightAllowanceAmount = roundDec(nightAllowanceAmount, 2).toNumber();
  weekendAllowanceAmount = roundDec(weekendAllowanceAmount, 2).toNumber();
  holidayAllowanceAmount = roundDec(holidayAllowanceAmount, 2).toNumber();
  fieldAllowanceAmount = roundDec(fieldAllowanceAmount, 2).toNumber();
  const totalAllowances = roundDec(
    dec(shiftAllowanceAmount)
      .plus(dec(nightAllowanceAmount))
      .plus(dec(weekendAllowanceAmount))
      .plus(dec(holidayAllowanceAmount))
      .plus(dec(fieldAllowanceAmount)),
    2,
  ).toNumber();

  return {
    shiftAllowanceAmount,
    nightAllowanceAmount,
    weekendAllowanceAmount,
    holidayAllowanceAmount,
    fieldAllowanceAmount,
    totalAllowances,
    explanations,
  };
}

export interface LeaveAttendanceConflictItem {
  conflictKey: string;
  code:
    | 'PUNCH_ON_FULL_DAY_LEAVE'
    | 'PUNCH_DURING_HALF_DAY_LEAVE'
    | 'PUNCH_DURING_HOURLY_LEAVE'
    | 'LEAVE_ON_HOLIDAY'
    | 'LEAVE_ON_WEEKLY_OFF'
    | 'WFH_ON_DAY_LEAVE_COLLISION'
    | 'OVERTIME_ON_LEAVE_DAY';
  severity: IssueSeverity;
  employeeId: string;
  dateKey: string;
  leaveRequestId: string | null;
  attendanceRecordId: string | null;
  workforceRequestId: string | null;
  title: string;
  detail: string;
  resolutionStatus: 'OPEN' | 'RESOLVED' | 'WAIVED';
}

export function classifyLeaveAttendanceConflicts(params: {
  employeeId: string;
  timeZone?: string | null;
  shiftStartTime?: string | null;
  shiftEndTime?: string | null;
  leaves: Array<{
    id: string;
    leaveType: string;
    status: string;
    durationMode?: string | null;
    halfDaySlot?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    startDate: Date;
    endDate: Date;
    conflictStatus?: string | null;
  }>;
  records: Array<{
    id: string;
    date: Date;
    status: string;
    checkInAt?: Date | null;
    checkOutAt?: Date | null;
    workMinutes?: number | null;
    approvedOvertimeMinutes?: number | null;
    rawOvertimeMinutes?: number | null;
    isHoliday?: boolean | null;
    isWeeklyOff?: boolean | null;
    isWfh?: boolean | null;
    leaveConflictStatus?: string | null;
  }>;
  holidaysSet?: Set<string>;
  weeklyOffDays?: number[];
  workforceRequests?: Array<{
    id: string;
    requestType: string;
    status: string;
    targetDate: Date | null;
    endDate: Date | null;
  }>;
}): LeaveAttendanceConflictItem[] {
  const tz = resolveTimeZone(params.timeZone || 'UTC');
  const shiftStartMins = parseHhMmMinutes(params.shiftStartTime || '09:00');
  const shiftEndRaw = parseHhMmMinutes(params.shiftEndTime || '18:00');
  const shiftEndMins = shiftEndRaw > shiftStartMins ? shiftEndRaw : shiftStartMins + 480;
  const shiftMidMins = Math.round((shiftStartMins + shiftEndMins) / 2);

  const recByDate = new Map<string, (typeof params.records)[number]>();
  for (const r of params.records) {
    recByDate.set(r.date.toISOString().slice(0, 10), r);
  }

  const conflicts: LeaveAttendanceConflictItem[] = [];
  const seenKeys = new Set<string>();
  const weeklyOffSet = new Set(params.weeklyOffDays || [6, 7]);

  for (const lv of params.leaves) {
    if (!['APPROVED', 'PENDING'].includes(lv.status)) continue;
    const mode = String(lv.durationMode || 'FULL_DAY').toUpperCase();
    const sDk = lv.startDate.toISOString().slice(0, 10);
    const eDk = lv.endDate.toISOString().slice(0, 10);
    const cur = dateKeyToUtcDate(sDk);
    const end = dateKeyToUtcDate(eDk);
    let safety = 0;

    while (cur <= end && safety < 95) {
      safety += 1;
      const dk = cur.toISOString().slice(0, 10);
      const isoDow = ((cur.getUTCDay() + 6) % 7) + 1;
      const rec = recByDate.get(dk) || null;
      const isHol = Boolean(rec?.isHoliday || params.holidaysSet?.has(dk));
      const isOff = Boolean(rec?.isWeeklyOff || weeklyOffSet.has(isoDow));
      const resStatus =
        lv.conflictStatus === 'WAIVED' || rec?.leaveConflictStatus === 'WAIVED'
          ? 'WAIVED'
          : lv.conflictStatus === 'RESOLVED' || rec?.leaveConflictStatus === 'RESOLVED'
            ? 'RESOLVED'
            : 'OPEN';

      if (lv.status === 'APPROVED') {
        if (isHol) {
          const k = `HOL:${lv.id}:${dk}`;
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            conflicts.push({
              conflictKey: k,
              code: 'LEAVE_ON_HOLIDAY',
              severity: 'WARNING',
              employeeId: params.employeeId,
              dateKey: dk,
              leaveRequestId: lv.id,
              attendanceRecordId: rec?.id || null,
              workforceRequestId: null,
              title: 'Approved leave overlaps holiday',
              detail: `${lv.leaveType} leave on ${dk} falls on an official holiday.`,
              resolutionStatus: resStatus,
            });
          }
        } else if (isOff && mode === 'FULL_DAY') {
          // Only warn when full-day leave sits solely on weekly off without multi-day sandwich policy context
          if (sDk === eDk) {
            const k = `WOFF:${lv.id}:${dk}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              conflicts.push({
                conflictKey: k,
                code: 'LEAVE_ON_WEEKLY_OFF',
                severity: 'WARNING',
                employeeId: params.employeeId,
                dateKey: dk,
                leaveRequestId: lv.id,
                attendanceRecordId: rec?.id || null,
                workforceRequestId: null,
                title: 'Leave applied on weekly off',
                detail: `${lv.leaveType} leave on ${dk} falls on a scheduled weekly off.`,
                resolutionStatus: resStatus,
              });
            }
          }
        }
      }

      if (rec && (rec.checkInAt || Number(rec.workMinutes || 0) > 0)) {
        const pStartMs = rec.checkInAt ? rec.checkInAt.getTime() : null;
        const pEndMs = rec.checkOutAt ? rec.checkOutAt.getTime() : pStartMs ? pStartMs + 60_000 : null;

        if (mode === 'FULL_DAY') {
          const k = `FULL_PUNCH:${lv.id}:${dk}`;
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            conflicts.push({
              conflictKey: k,
              code: 'PUNCH_ON_FULL_DAY_LEAVE',
              severity: lv.status === 'APPROVED' ? 'BLOCKING' : 'REVIEW_REQUIRED',
              employeeId: params.employeeId,
              dateKey: dk,
              leaveRequestId: lv.id,
              attendanceRecordId: rec.id,
              workforceRequestId: null,
              title: 'Attendance punch recorded during full-day leave',
              detail: `Employee punched/logged ${rec.workMinutes || 0}m on ${dk} while ${lv.status.toLowerCase()} full-day ${lv.leaveType} leave exists.`,
              resolutionStatus: resStatus,
            });
          }
        } else if (mode === 'HALF_DAY' && pStartMs !== null && pEndMs !== null) {
          const slot = String(lv.halfDaySlot || 'FIRST_HALF').toUpperCase();
          const winStartUtc = localDateTimeInTzToUtc(
            dk,
            slot === 'SECOND_HALF'
              ? `${String(Math.floor(shiftMidMins / 60)).padStart(2, '0')}:${String(shiftMidMins % 60).padStart(2, '0')}`
              : params.shiftStartTime || '09:00',
            tz,
          );
          const winEndUtc = localDateTimeInTzToUtc(
            dk,
            slot === 'SECOND_HALF'
              ? params.shiftEndTime || '18:00'
              : `${String(Math.floor(shiftMidMins / 60)).padStart(2, '0')}:${String(shiftMidMins % 60).padStart(2, '0')}`,
            tz,
          );
          if (Math.min(pEndMs, winEndUtc.getTime()) > Math.max(pStartMs, winStartUtc.getTime()) + 15 * 60_000) {
            const k = `HALF_PUNCH:${lv.id}:${dk}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              conflicts.push({
                conflictKey: k,
                code: 'PUNCH_DURING_HALF_DAY_LEAVE',
                severity: 'REVIEW_REQUIRED',
                employeeId: params.employeeId,
                dateKey: dk,
                leaveRequestId: lv.id,
                attendanceRecordId: rec.id,
                workforceRequestId: null,
                title: 'Punch overlaps half-day leave slot',
                detail: `Work session on ${dk} overlaps the ${slot === 'SECOND_HALF' ? 'second-half' : 'first-half'} leave window.`,
                resolutionStatus: resStatus,
              });
            }
          }
        } else if (mode === 'HOURLY' && lv.startTime && lv.endTime && pStartMs !== null && pEndMs !== null) {
          const hStartUtc = localDateTimeInTzToUtc(dk, lv.startTime, tz);
          const hEndUtc = localDateTimeInTzToUtc(dk, lv.endTime, tz);
          if (Math.min(pEndMs, hEndUtc.getTime()) > Math.max(pStartMs, hStartUtc.getTime()) + 5 * 60_000) {
            const k = `HR_PUNCH:${lv.id}:${dk}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              conflicts.push({
                conflictKey: k,
                code: 'PUNCH_DURING_HOURLY_LEAVE',
                severity: 'REVIEW_REQUIRED',
                employeeId: params.employeeId,
                dateKey: dk,
                leaveRequestId: lv.id,
                attendanceRecordId: rec.id,
                workforceRequestId: null,
                title: 'Punch overlaps hourly leave window',
                detail: `Work session on ${dk} overlaps hourly leave window (${lv.startTime}–${lv.endTime}).`,
                resolutionStatus: resStatus,
              });
            }
          }
        }

        if (Number(rec.approvedOvertimeMinutes || rec.rawOvertimeMinutes || 0) > 0 && mode === 'FULL_DAY') {
          const k = `OT_LV:${lv.id}:${dk}`;
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            conflicts.push({
              conflictKey: k,
              code: 'OVERTIME_ON_LEAVE_DAY',
              severity: 'WARNING',
              employeeId: params.employeeId,
              dateKey: dk,
              leaveRequestId: lv.id,
              attendanceRecordId: rec.id,
              workforceRequestId: null,
              title: 'Overtime recorded on leave day',
              detail: `Overtime minutes present on ${dk} despite full-day leave record.`,
              resolutionStatus: resStatus,
            });
          }
        }
      }

      for (const wr of params.workforceRequests || []) {
        if (!['APPROVED', 'PENDING'].includes(wr.status) || !wr.targetDate) continue;
        if (!['WORK_FROM_HOME', 'ON_DUTY'].includes(wr.requestType) || mode !== 'FULL_DAY') continue;
        const wStart = wr.targetDate.toISOString().slice(0, 10);
        const wEnd = (wr.endDate || wr.targetDate).toISOString().slice(0, 10);
        if (dk >= wStart && dk <= wEnd) {
          const k = `WFH_LV:${lv.id}:${wr.id}:${dk}`;
          if (!seenKeys.has(k)) {
            seenKeys.add(k);
            conflicts.push({
              conflictKey: k,
              code: 'WFH_ON_DAY_LEAVE_COLLISION',
              severity: 'REVIEW_REQUIRED',
              employeeId: params.employeeId,
              dateKey: dk,
              leaveRequestId: lv.id,
              attendanceRecordId: rec?.id || null,
              workforceRequestId: wr.id,
              title: `${wr.requestType} overlaps full-day leave`,
              detail: `${wr.requestType} request (${wr.status}) collides with full-day ${lv.leaveType} leave on ${dk}.`,
              resolutionStatus: resStatus,
            });
          }
        }
      }

      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }

  return conflicts;
}

export interface CompOffFifoSummary {
  activeDays: number;
  expiredUnprocessedDays: number;
  nextExpiryDate: string | null;
  nextExpiringDays: number;
  lots: Array<{
    ledgerId: string;
    creditedDays: number;
    remainingDays: number;
    expiresAt: string | null;
    isExpired: boolean;
    attendanceRecordId: string | null;
    workforceRequestId: string | null;
  }>;
}

/**
 * Evaluates FIFO / FEFO (earliest-expiring-first) compensatory-off credit lots against consumed debits & expiries.
 */
export function evaluateCompOffLotsFifo(params: {
  entries: Array<{
    id: string;
    entryType: string;
    deltaDays: Prisma.Decimal.Value | number;
    effectiveDate: Date;
    expiresAt?: Date | null;
    expiredAt?: Date | null;
    attendanceRecordId?: string | null;
    workforceRequestId?: string | null;
  }>;
  asOfDate?: Date;
}): CompOffFifoSummary {
  const now = params.asOfDate || new Date();
  const creditEntries = params.entries
    .filter((e) => e.entryType === 'COMP_OFF_CREDIT' && dec(e.deltaDays).greaterThan(0))
    .sort((a, b) => {
      const ae = a.expiresAt ? a.expiresAt.getTime() : Number.MAX_SAFE_INTEGER;
      const be = b.expiresAt ? b.expiresAt.getTime() : Number.MAX_SAFE_INTEGER;
      if (ae !== be) return ae - be;
      return a.effectiveDate.getTime() - b.effectiveDate.getTime();
    });

  // Positive manual adjustments / carry-forward can top up pool, debits consume oldest lots first
  const otherCredits = params.entries
    .filter((e) => !['COMP_OFF_CREDIT'].includes(e.entryType) && dec(e.deltaDays).greaterThan(0))
    .reduce((s, e) => s.plus(dec(e.deltaDays)), dec(0));

  const totalDebits = params.entries
    .filter((e) => dec(e.deltaDays).isNegative())
    .reduce((s, e) => s.plus(dec(e.deltaDays).abs()), dec(0));
  let debitsRemaining = Prisma.Decimal.max(dec(0), totalDebits.minus(otherCredits));

  const lots: CompOffFifoSummary['lots'] = [];
  let activeDays = dec(0);
  let expiredUnprocessedDays = dec(0);
  let nextExpiryDate: string | null = null;
  let nextExpiringDays = dec(0);

  for (const c of creditEntries) {
    let rem = dec(c.deltaDays);
    if (debitsRemaining.greaterThan(0)) {
      const usedFromLot = Prisma.Decimal.min(rem, debitsRemaining);
      rem = roundDec(rem.minus(usedFromLot), 4);
      debitsRemaining = roundDec(debitsRemaining.minus(usedFromLot), 4);
    }
    const alreadyExpiredProcessed = Boolean(c.expiredAt);
    const isExpired = Boolean(c.expiresAt && c.expiresAt <= now);

    if (alreadyExpiredProcessed) {
      rem = dec(0);
    } else if (isExpired) {
      expiredUnprocessedDays = roundDec(expiredUnprocessedDays.plus(rem), 4);
    } else if (rem.greaterThan(0)) {
      activeDays = roundDec(activeDays.plus(rem), 4);
      if (c.expiresAt) {
        const iso = c.expiresAt.toISOString();
        if (!nextExpiryDate || iso < nextExpiryDate) {
          nextExpiryDate = iso;
          nextExpiringDays = rem;
        } else if (iso === nextExpiryDate) {
          nextExpiringDays = roundDec(nextExpiringDays.plus(rem), 4);
        }
      }
    }

    lots.push({
      ledgerId: c.id,
      creditedDays: roundDec(c.deltaDays, 4).toNumber(),
      remainingDays: isExpired && !alreadyExpiredProcessed ? rem.toNumber() : isExpired ? 0 : rem.toNumber(),
      expiresAt: c.expiresAt ? c.expiresAt.toISOString() : null,
      isExpired,
      attendanceRecordId: c.attendanceRecordId || null,
      workforceRequestId: c.workforceRequestId || null,
    });
  }

  return {
    activeDays: roundDec(activeDays, 2).toNumber(),
    expiredUnprocessedDays: roundDec(expiredUnprocessedDays, 2).toNumber(),
    nextExpiryDate,
    nextExpiringDays: roundDec(nextExpiringDays, 2).toNumber(),
    lots,
  };
}

export function resolveProrationBasisDays(params: {
  lopDayBasis: string;
  calendarDaysInPeriod: number;
  standardWorkingDays: number;
  scheduledWorkingDays?: number | null;
}): number {
  const basis = String(params.lopDayBasis || 'CALENDAR_DAYS').toUpperCase();
  if (basis === 'FIXED_30_DAYS') return 30;
  if (basis === 'WORKING_DAYS') {
    if (params.scheduledWorkingDays && params.scheduledWorkingDays > 0) return params.scheduledWorkingDays;
    return params.standardWorkingDays > 0 ? params.standardWorkingDays : 26;
  }
  return Math.max(1, params.calendarDaysInPeriod);
}

/**
 * Unifies Attendance Period snapshot payableDays & Payroll Run proration so LOP, WORKING_DAYS,
 * CALENDAR_DAYS, FIXED_30_DAYS, and policy lateDeduction never silently drift apart.
 */
export function computeUnifiedPayableAndLop(params: {
  lopDayBasis: string;
  calendarDaysInPeriod: number;
  activeDaysInPeriod: number;
  scheduledWorkingDays: number;
  standardWorkingDays: number;
  rawCalendarPayableDays: number;
  rawLopDays: number;
  lateDeductionDays?: number;
  workedOnScheduledDays?: number;
  paidLeaveDays?: number;
  paidOffsAndHolidays?: number;
}): {
  basisDays: number;
  payableDays: number;
  lopDays: number;
  lateDeductionDays: number;
} {
  const basis = String(params.lopDayBasis || 'CALENDAR_DAYS').toUpperCase();
  const basisDays = resolveProrationBasisDays({
    lopDayBasis: basis,
    calendarDaysInPeriod: params.calendarDaysInPeriod,
    standardWorkingDays: params.standardWorkingDays,
    scheduledWorkingDays: params.scheduledWorkingDays,
  });

  const lateDed = Prisma.Decimal.max(dec(0), dec(params.lateDeductionDays));

  if (basis === 'WORKING_DAYS') {
    const activeScheduledDec = Prisma.Decimal.min(
      dec(basisDays),
      Prisma.Decimal.max(dec(0), dec(params.scheduledWorkingDays || basisDays)),
    );
    const paidFromWorkAndLeaveDec =
      params.workedOnScheduledDays !== undefined
        ? Prisma.Decimal.min(
            activeScheduledDec,
            Prisma.Decimal.max(dec(0), dec(params.workedOnScheduledDays).plus(dec(params.paidLeaveDays))),
          )
        : Prisma.Decimal.max(
            dec(0),
            Prisma.Decimal.min(activeScheduledDec, dec(params.rawCalendarPayableDays).minus(dec(params.paidOffsAndHolidays))),
          );
    const lop = roundDec(Prisma.Decimal.min(activeScheduledDec, Prisma.Decimal.max(dec(0), dec(params.rawLopDays).plus(lateDed))), 2).toNumber();
    const payable = roundDec(Prisma.Decimal.max(dec(0), Prisma.Decimal.min(dec(basisDays), paidFromWorkAndLeaveDec.minus(lateDed))), 2).toNumber();
    return { basisDays, payableDays: payable, lopDays: lop, lateDeductionDays: roundDec(lateDed, 4).toNumber() };
  }

  if (basis === 'FIXED_30_DAYS') {
    const ratio = params.calendarDaysInPeriod > 0 ? dec(30).dividedBy(params.calendarDaysInPeriod) : dec(1);
    const totalLop = roundDec(Prisma.Decimal.max(dec(0), dec(params.rawLopDays).times(ratio).plus(lateDed)), 2).toNumber();
    const baseCap = Prisma.Decimal.min(dec(30), roundDec(dec(params.activeDaysInPeriod).times(ratio), 2));
    const payable = roundDec(Prisma.Decimal.max(dec(0), Prisma.Decimal.min(baseCap, dec(params.rawCalendarPayableDays).times(ratio).minus(lateDed))), 2).toNumber();
    return { basisDays: 30, payableDays: payable, lopDays: totalLop, lateDeductionDays: roundDec(lateDed, 4).toNumber() };
  }

  const totalLop = roundDec(Prisma.Decimal.min(dec(params.activeDaysInPeriod), Prisma.Decimal.max(dec(0), dec(params.rawLopDays).plus(lateDed))), 2).toNumber();
  const payable = roundDec(Prisma.Decimal.max(dec(0), Prisma.Decimal.min(dec(params.activeDaysInPeriod), dec(params.rawCalendarPayableDays).minus(lateDed))), 2).toNumber();
  return { basisDays, payableDays: payable, lopDays: totalLop, lateDeductionDays: roundDec(lateDed, 4).toNumber() };
}

export interface ReadinessIssueItem {
  code: string;
  category:
    | 'DISCREPANCY'
    | 'MISSING_PUNCH'
    | 'LEAVE_CONFLICT'
    | 'PENDING_QUEUE'
    | 'OVERTIME_COMP_OFF'
    | 'PAYROLL_PREREQUISITE'
    | 'RETRO_ADJUSTMENT';
  severity: IssueSeverity;
  title: string;
  description: string;
  count: number;
  deepLinkPath: string;
}

export interface ClosingChecklistStep {
  key: string;
  title: string;
  status: 'PASSED' | 'BLOCKED' | 'ACTION_NEEDED' | 'WARNING';
  count: number;
  detail: string;
  deepLinkPath: string;
}

export function evaluatePeriodReadiness(params: {
  periodKey: string;
  attendanceModuleSubscribed: boolean;
  openDiscrepancyCount: number;
  missingPunchCount: number;
  leaveConflictBlockingCount: number;
  leaveConflictWarningCount: number;
  pendingLeaveCount: number;
  pendingWorkforceRequestCount: number;
  pendingVerificationReviewCount: number;
  pendingOvertimeApprovalCount: number;
  compOffInconsistencyCount: number;
  employeesWithoutCompCount: number;
  unverifiedStatutoryCount: number;
  pendingRetroCount: number;
}): {
  issues: ReadinessIssueItem[];
  checklist: ClosingChecklistStep[];
  blockerCount: number;
  reviewRequiredCount: number;
  warningCount: number;
  readinessScore: number;
  canCloseSafely: boolean;
} {
  const issues: ReadinessIssueItem[] = [];

  const pushIssue = (item: ReadinessIssueItem) => {
    if (item.count > 0) issues.push(item);
  };

  pushIssue({
    code: 'MISSING_PUNCHES',
    category: 'MISSING_PUNCH',
    severity: 'BLOCKING',
    title: 'Unresolved Missing Punches',
    description: 'Attendance records have check-in without check-out and block accurate daily payable hours.',
    count: params.missingPunchCount,
    deepLinkPath: '/attendance/operations',
  });
  pushIssue({
    code: 'OPEN_DISCREPANCIES',
    category: 'DISCREPANCY',
    severity: 'BLOCKING',
    title: 'Open Attendance Discrepancies',
    description: 'Attendance exceptions remain open or unreviewed for this closing period.',
    count: params.openDiscrepancyCount,
    deepLinkPath: '/attendance/operations',
  });
  pushIssue({
    code: 'LEAVE_ATTENDANCE_CONFLICTS_BLOCKING',
    category: 'LEAVE_CONFLICT',
    severity: 'BLOCKING',
    title: 'Leave vs Punch Blocking Collisions',
    description: 'Employees have raw punches on approved full-day leave dates.',
    count: params.leaveConflictBlockingCount,
    deepLinkPath: '/hrms/leave',
  });
  pushIssue({
    code: 'VERIFICATION_REVIEWS_PENDING',
    category: 'DISCREPANCY',
    severity: 'REVIEW_REQUIRED',
    title: 'Verification Reviews Pending',
    description: 'Selfie, geofence, network, or risk verification reviews await supervisor decision.',
    count: params.pendingVerificationReviewCount,
    deepLinkPath: '/attendance/operations',
  });
  pushIssue({
    code: 'PENDING_LEAVES',
    category: 'PENDING_QUEUE',
    severity: 'REVIEW_REQUIRED',
    title: 'Pending Leave Requests in Period',
    description: 'Leave requests intersecting this payroll month are still PENDING.',
    count: params.pendingLeaveCount,
    deepLinkPath: '/hrms/approvals',
  });
  pushIssue({
    code: 'PENDING_WORKFORCE_REQUESTS',
    category: 'PENDING_QUEUE',
    severity: 'REVIEW_REQUIRED',
    title: 'Pending WFH / On-Duty / Regularization Requests',
    description: 'Workforce attendance modification requests await manager/HR approval.',
    count: params.pendingWorkforceRequestCount,
    deepLinkPath: '/hrms/approvals',
  });
  pushIssue({
    code: 'PENDING_OVERTIME_APPROVALS',
    category: 'OVERTIME_COMP_OFF',
    severity: 'REVIEW_REQUIRED',
    title: 'Unapproved Overtime Candidates',
    description: 'Raw overtime exists on attendance records without overtime payout approval.',
    count: params.pendingOvertimeApprovalCount,
    deepLinkPath: '/hrms/shifts',
  });
  pushIssue({
    code: 'EMPLOYEES_WITHOUT_COMPENSATION',
    category: 'PAYROLL_PREREQUISITE',
    severity: 'BLOCKING',
    title: 'Active Employees Missing Salary Profile',
    description: 'Employees included in the period lack an active HrmsEmployeeCompensation assignment.',
    count: params.employeesWithoutCompCount,
    deepLinkPath: '/hrms/payroll/compensation',
  });
  pushIssue({
    code: 'UNVERIFIED_STATUTORY_RULES',
    category: 'PAYROLL_PREREQUISITE',
    severity: 'WARNING',
    title: 'Unverified Statutory Rule Sets',
    description: 'Active statutory compliance rules have not been marked verified by an administrator.',
    count: params.unverifiedStatutoryCount,
    deepLinkPath: '/hrms/payroll/settings',
  });
  pushIssue({
    code: 'COMP_OFF_INCONSISTENCIES',
    category: 'OVERTIME_COMP_OFF',
    severity: 'WARNING',
    title: 'Comp-Off Expiry or Duplicate Claims',
    description: 'Comp-off credits have expired lots not swept or overlap with paid overtime.',
    count: params.compOffInconsistencyCount,
    deepLinkPath: '/hrms/leave',
  });
  pushIssue({
    code: 'LEAVE_CONFLICTS_WARNING',
    category: 'LEAVE_CONFLICT',
    severity: 'WARNING',
    title: 'Leave / Holiday Warnings',
    description: 'Partial-day punch overlaps or holiday/weekly-off leave warnings need verification.',
    count: params.leaveConflictWarningCount,
    deepLinkPath: '/hrms/leave',
  });
  pushIssue({
    code: 'PENDING_RETRO_ADJUSTMENTS',
    category: 'RETRO_ADJUSTMENT',
    severity: 'INFO',
    title: 'Pending Retroactive Payroll Adjustments',
    description: 'Retroactive adjustments await review for inclusion in payroll.',
    count: params.pendingRetroCount,
    deepLinkPath: '/hrms/payroll/runs',
  });

  const checklist: ClosingChecklistStep[] = [
    {
      key: 'MISSING_PUNCHES',
      title: 'Resolve missing check-outs & open discrepancies',
      status: params.missingPunchCount + params.openDiscrepancyCount > 0 ? 'BLOCKED' : 'PASSED',
      count: params.missingPunchCount + params.openDiscrepancyCount,
      detail: `${params.missingPunchCount} missing punch, ${params.openDiscrepancyCount} open discrepancy`,
      deepLinkPath: '/attendance/operations',
    },
    {
      key: 'LEAVE_AND_WF_APPROVALS',
      title: 'Clear pending leaves, WFH/OD & verification queues',
      status:
        params.pendingLeaveCount + params.pendingWorkforceRequestCount + params.pendingVerificationReviewCount > 0
          ? 'ACTION_NEEDED'
          : 'PASSED',
      count: params.pendingLeaveCount + params.pendingWorkforceRequestCount + params.pendingVerificationReviewCount,
      detail: `${params.pendingLeaveCount} leaves, ${params.pendingWorkforceRequestCount} workforce requests, ${params.pendingVerificationReviewCount} verification reviews`,
      deepLinkPath: '/hrms/approvals',
    },
    {
      key: 'LEAVE_CONFLICTS',
      title: 'Resolve leave & punch collisions',
      status:
        params.leaveConflictBlockingCount > 0
          ? 'BLOCKED'
          : params.leaveConflictWarningCount > 0
            ? 'WARNING'
            : 'PASSED',
      count: params.leaveConflictBlockingCount + params.leaveConflictWarningCount,
      detail: `${params.leaveConflictBlockingCount} blocking, ${params.leaveConflictWarningCount} warnings`,
      deepLinkPath: '/hrms/leave',
    },
    {
      key: 'OVERTIME_COMP_OFF',
      title: 'Finalize overtime approvals & comp-off ledger',
      status:
        params.pendingOvertimeApprovalCount > 0
          ? 'ACTION_NEEDED'
          : params.compOffInconsistencyCount > 0
            ? 'WARNING'
            : 'PASSED',
      count: params.pendingOvertimeApprovalCount + params.compOffInconsistencyCount,
      detail: `${params.pendingOvertimeApprovalCount} unapproved OT days, ${params.compOffInconsistencyCount} comp-off ledger alerts`,
      deepLinkPath: '/hrms/shifts',
    },
    {
      key: 'COMPENSATION_AND_RETRO',
      title: 'Verify salary profiles, statutory rules & retro queue',
      status:
        params.employeesWithoutCompCount > 0
          ? 'BLOCKED'
          : params.unverifiedStatutoryCount > 0 || params.pendingRetroCount > 0
            ? 'WARNING'
            : 'PASSED',
      count: params.employeesWithoutCompCount + params.unverifiedStatutoryCount + params.pendingRetroCount,
      detail: `${params.employeesWithoutCompCount} missing salary profile, ${params.unverifiedStatutoryCount} unverified statutory, ${params.pendingRetroCount} pending retro`,
      deepLinkPath: '/hrms/payroll/compensation',
    },
  ];

  const blockerCount = issues.filter((i) => i.severity === 'BLOCKING').reduce((s, i) => s + i.count, 0);
  const reviewRequiredCount = issues.filter((i) => i.severity === 'REVIEW_REQUIRED').reduce((s, i) => s + i.count, 0);
  const warningCount = issues.filter((i) => i.severity === 'WARNING').reduce((s, i) => s + i.count, 0);

  const penalty = Math.min(100, blockerCount * 15 + reviewRequiredCount * 5 + warningCount * 2);
  const readinessScore = Math.max(0, 100 - penalty);

  return {
    issues,
    checklist,
    blockerCount,
    reviewRequiredCount,
    warningCount,
    readinessScore,
    canCloseSafely: blockerCount === 0,
  };
}

/**
 * Correlates Attendance work hours vs Project/Task TimeEntry logs strictly as read-only utilization metrics.
 * Task logs NEVER alter payableDays, overtime, or salary components.
 */
export function computeAttendanceTaskUtilization(params: {
  employees: Array<{ id: string; userId: string | null; employeeCode: string; fullName: string; departmentName?: string | null }>;
  attendanceRecords: Array<{ employeeId: string; workMinutes: number; approvedOvertimeMinutes: number; expectedMinutes: number }>;
  timeEntries: Array<{
    userId: string;
    durationSeconds: number;
    isBillable: boolean;
    task?: { id: string; title: string; projectId?: string | null; project?: { id: string; name: string } | null } | null;
  }>;
}) {
  const empByUser = new Map<string, string>();
  const rowMap = new Map<
    string,
    {
      employeeId: string;
      employeeCode: string;
      fullName: string;
      departmentName: string | null;
      attendedMinutes: number;
      expectedMinutes: number;
      approvedOvertimeMinutes: number;
      loggedTaskSeconds: number;
      billableTaskSeconds: number;
      nonBillableTaskSeconds: number;
      taskCount: number;
      projectBreakdown: Map<string, { projectId: string; projectName: string; loggedHours: number; billableHours: number }>;
    }
  >();

  for (const e of params.employees) {
    if (e.userId) empByUser.set(e.userId, e.id);
    rowMap.set(e.id, {
      employeeId: e.id,
      employeeCode: e.employeeCode,
      fullName: e.fullName,
      departmentName: e.departmentName || null,
      attendedMinutes: 0,
      expectedMinutes: 0,
      approvedOvertimeMinutes: 0,
      loggedTaskSeconds: 0,
      billableTaskSeconds: 0,
      nonBillableTaskSeconds: 0,
      taskCount: 0,
      projectBreakdown: new Map(),
    });
  }

  for (const r of params.attendanceRecords) {
    const row = rowMap.get(r.employeeId);
    if (!row) continue;
    row.attendedMinutes += Number(r.workMinutes || 0);
    row.expectedMinutes += Number(r.expectedMinutes || 0);
    row.approvedOvertimeMinutes += Number(r.approvedOvertimeMinutes || 0);
  }

  const seenTasksByEmp = new Map<string, Set<string>>();
  for (const te of params.timeEntries) {
    const empId = empByUser.get(te.userId);
    if (!empId) continue;
    const row = rowMap.get(empId);
    if (!row) continue;
    const secs = Math.max(0, Number(te.durationSeconds || 0));
    row.loggedTaskSeconds += secs;
    if (te.isBillable) row.billableTaskSeconds += secs;
    else row.nonBillableTaskSeconds += secs;

    if (te.task?.id) {
      let set = seenTasksByEmp.get(empId);
      if (!set) {
        set = new Set();
        seenTasksByEmp.set(empId, set);
      }
      if (!set.has(te.task.id)) {
        set.add(te.task.id);
        row.taskCount += 1;
      }
    }
    const projId = te.task?.project?.id || te.task?.projectId || 'UNASSIGNED';
    const projName = te.task?.project?.name || 'General Tasks';
    const curProj = row.projectBreakdown.get(projId) || { projectId: projId, projectName: projName, loggedHours: 0, billableHours: 0 };
    curProj.loggedHours = Number((curProj.loggedHours + secs / 3600).toFixed(2));
    if (te.isBillable) curProj.billableHours = Number((curProj.billableHours + secs / 3600).toFixed(2));
    row.projectBreakdown.set(projId, curProj);
  }

  const rows = Array.from(rowMap.values()).map((r) => {
    const attendedHours = Number((r.attendedMinutes / 60).toFixed(2));
    const loggedTaskHours = Number((r.loggedTaskSeconds / 3600).toFixed(2));
    const billableHours = Number((r.billableTaskSeconds / 3600).toFixed(2));
    const nonBillableHours = Number((r.nonBillableTaskSeconds / 3600).toFixed(2));
    const utilizationPct = attendedHours > 0 ? Number(((loggedTaskHours / attendedHours) * 100).toFixed(1)) : 0;
    const billableRatioPct = loggedTaskHours > 0 ? Number(((billableHours / loggedTaskHours) * 100).toFixed(1)) : 0;
    const anomalyFlag =
      loggedTaskHours > attendedHours + 0.5
        ? 'LOGGED_EXCEEDS_ATTENDED'
        : attendedHours >= 16 && loggedTaskHours === 0
          ? 'UNLOGGED_ATTENDED_CAPACITY'
          : null;
    return {
      employeeId: r.employeeId,
      employeeCode: r.employeeCode,
      fullName: r.fullName,
      departmentName: r.departmentName,
      attendedHours,
      expectedHours: Number((r.expectedMinutes / 60).toFixed(2)),
      approvedOvertimeHours: Number((r.approvedOvertimeMinutes / 60).toFixed(2)),
      loggedTaskHours,
      billableHours,
      nonBillableHours,
      unloggedCapacityHours: Number(Math.max(0, attendedHours - loggedTaskHours).toFixed(2)),
      utilizationPct,
      billableRatioPct,
      taskCount: r.taskCount,
      anomalyFlag,
      projects: Array.from(r.projectBreakdown.values()),
    };
  });

  const totals = rows.reduce(
    (acc, r) => {
      acc.attendedHours += r.attendedHours;
      acc.loggedTaskHours += r.loggedTaskHours;
      acc.billableHours += r.billableHours;
      acc.nonBillableHours += r.nonBillableHours;
      if (r.anomalyFlag === 'LOGGED_EXCEEDS_ATTENDED') acc.overLoggedCount += 1;
      if (r.anomalyFlag === 'UNLOGGED_ATTENDED_CAPACITY') acc.unloggedCount += 1;
      return acc;
    },
    { attendedHours: 0, loggedTaskHours: 0, billableHours: 0, nonBillableHours: 0, overLoggedCount: 0, unloggedCount: 0 },
  );

  return {
    payrollImpact: 'NONE' as const,
    advisoryNotice: 'Task time logs measure project utilization only and do not alter payable attendance days or payroll salary.',
    summary: {
      employeeCount: rows.length,
      attendedHours: Number(totals.attendedHours.toFixed(2)),
      loggedTaskHours: Number(totals.loggedTaskHours.toFixed(2)),
      billableHours: Number(totals.billableHours.toFixed(2)),
      nonBillableHours: Number(totals.nonBillableHours.toFixed(2)),
      overallUtilizationPct:
        totals.attendedHours > 0 ? Number(((totals.loggedTaskHours / totals.attendedHours) * 100).toFixed(1)) : 0,
      overLoggedAnomalies: totals.overLoggedCount,
      unloggedCapacityAnomalies: totals.unloggedCount,
    },
    rows,
  };
}
