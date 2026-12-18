import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { RuleDefinition, normalizeDefinition } from '../../approvals/engine/definition';

export interface DefaultLeaveTypeSeed {
  code: string;
  name: string;
  category: string;
  description: string;
  isPaid: boolean;
  isSystem: boolean;
  allowHalfDay: boolean;
  allowHourly: boolean;
  requiresDocument: boolean;
  documentRequiredAfterDays: number | null;
  negativeBalanceAllowed: boolean;
  maxNegativeBalance: number;
  sandwichRuleEnabled: boolean;
  color: string;
  sortOrder: number;
  defaultAnnualQuota: number;
  accrualFrequency: 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'UPFRONT' | 'NONE';
}

export const DEFAULT_LEAVE_TYPES: DefaultLeaveTypeSeed[] = [
  {
    code: 'CASUAL',
    name: 'Casual Leave',
    category: 'CASUAL',
    description: 'Short-notice personal or casual time off.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#2563eb',
    sortOrder: 10,
    defaultAnnualQuota: 12,
    accrualFrequency: 'MONTHLY',
  },
  {
    code: 'SICK',
    name: 'Sick Leave',
    category: 'SICK',
    description: 'Medical recovery, appointments, and wellness rest.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: true,
    requiresDocument: true,
    documentRequiredAfterDays: 2,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#dc2626',
    sortOrder: 20,
    defaultAnnualQuota: 10,
    accrualFrequency: 'MONTHLY',
  },
  {
    code: 'EARNED',
    name: 'Earned Leave',
    category: 'EARNED',
    description: 'Privilege / earned annual vacation leave accrued over tenure.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: false,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: true,
    color: '#16a34a',
    sortOrder: 30,
    defaultAnnualQuota: 18,
    accrualFrequency: 'MONTHLY',
  },
  {
    code: 'PAID',
    name: 'Paid Time Off',
    category: 'PAID',
    description: 'General paid leave allowance.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#0891b2',
    sortOrder: 40,
    defaultAnnualQuota: 12,
    accrualFrequency: 'UPFRONT',
  },
  {
    code: 'UNPAID',
    name: 'Loss of Pay (Unpaid)',
    category: 'UNPAID',
    description: 'Unpaid approved absence without consuming paid quotas.',
    isPaid: false,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: true,
    maxNegativeBalance: 365,
    sandwichRuleEnabled: false,
    color: '#6b7280',
    sortOrder: 50,
    defaultAnnualQuota: 0,
    accrualFrequency: 'NONE',
  },
  {
    code: 'COMPENSATORY',
    name: 'Compensatory Off',
    category: 'COMPENSATORY',
    description: 'Credited for approved overtime or holiday/weekend work.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: true,
    allowHourly: true,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#7c3aed',
    sortOrder: 60,
    defaultAnnualQuota: 0,
    accrualFrequency: 'NONE',
  },
  {
    code: 'MATERNITY',
    name: 'Maternity Leave',
    category: 'MATERNITY',
    description: 'Statutory maternity care leave.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: false,
    allowHourly: false,
    requiresDocument: true,
    documentRequiredAfterDays: 1,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#db2777',
    sortOrder: 70,
    defaultAnnualQuota: 182,
    accrualFrequency: 'UPFRONT',
  },
  {
    code: 'PATERNITY',
    name: 'Paternity Leave',
    category: 'PATERNITY',
    description: 'Parental leave for new fathers/co-parents.',
    isPaid: true,
    isSystem: true,
    allowHalfDay: false,
    allowHourly: false,
    requiresDocument: false,
    documentRequiredAfterDays: null,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
    sandwichRuleEnabled: false,
    color: '#4f46e5',
    sortOrder: 80,
    defaultAnnualQuota: 15,
    accrualFrequency: 'UPFRONT',
  },
];

export function resolveTimeZone(tz?: string | null): string {
  const candidate = (tz || 'UTC').trim() || 'UTC';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function formatDateKeyInTz(input: Date | string, timeZone?: string | null): string {
  const tz = resolveTimeZone(timeZone);
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid date value: ${String(input)}`);
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function dateKeyToUtcDate(dateKey: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!m) throw new Error(`Invalid YYYY-MM-DD date key: ${dateKey}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0));
}

export function getIsoWeekdayForKey(dateKey: string): number {
  const d = dateKeyToUtcDate(dateKey);
  const day = d.getUTCDay(); // 0=Sun .. 6=Sat
  return day === 0 ? 7 : day; // 1=Mon .. 7=Sun
}

export function eachDateKey(startKey: string, endKey: string, maxDays = 366): string[] {
  const start = dateKeyToUtcDate(startKey);
  const end = dateKeyToUtcDate(endKey);
  if (end.getTime() < start.getTime()) return [];
  const out: string[] = [];
  const cursor = new Date(start.getTime());
  for (let i = 0; i < maxDays && cursor.getTime() <= end.getTime(); i++) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

export function parseHhMmMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

function getTimeZoneLocalParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const getPart = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = getPart('hour') === 24 ? 0 : getPart('hour');
  const minute = getPart('minute');
  return { year, month, day, hour, minute };
}

/** Converts a YYYY-MM-DD local date + HH:mm time in a given IANA timezone to a UTC Date accurately (DST-safe two-pass conversion). */
export function localDateTimeInTzToUtc(dateKey: string, hhmm: string, timeZone?: string | null): Date {
  const tz = resolveTimeZone(timeZone);
  const mins = parseHhMmMinutes(hhmm);
  if (Number.isNaN(mins)) throw new Error(`Invalid HH:mm time: ${hhmm}`);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const base = dateKeyToUtcDate(dateKey);
  const targetY = base.getUTCFullYear();
  const targetM = base.getUTCMonth() + 1;
  const targetD = base.getUTCDate();
  const targetAsUtc = Date.UTC(targetY, targetM - 1, targetD, h, m, 0, 0);
  const guess = new Date(targetAsUtc);
  if (tz === 'UTC') return guess;

  const matchesTarget = (p: ReturnType<typeof getTimeZoneLocalParts>) =>
    p.year === targetY && p.month === targetM && p.day === targetD && p.hour === h && p.minute === m;

  const pickMatched = (cand: Date) => {
    const earlier = new Date(cand.getTime() - 3600_000);
    return matchesTarget(getTimeZoneLocalParts(earlier, tz)) ? earlier : cand;
  };

  // Pass 1: estimate offset at guess
  const p1 = getTimeZoneLocalParts(guess, tz);
  const offset1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, 0, 0) - guess.getTime();
  const c1 = new Date(targetAsUtc - offset1);
  const p2 = getTimeZoneLocalParts(c1, tz);
  if (matchesTarget(p2)) {
    return pickMatched(c1);
  }

  // Pass 2: refine offset at c1 for DST transition dates
  const offset2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, 0, 0) - c1.getTime();
  const c2 = new Date(targetAsUtc - offset2);
  if (matchesTarget(getTimeZoneLocalParts(c2, tz))) {
    return pickMatched(c2);
  }

  // Spring-forward missing local time (DST gap): advance across the skipped transition
  return c1.getTime() >= c2.getTime() ? c1 : c2;
}

export interface BlackoutRangeInput {
  id: string;
  name: string;
  startKey: string;
  endKey: string;
  enforcement: 'BLOCK' | 'REQUIRE_OVERRIDE' | string;
  leaveTypeIds?: string[] | null;
}

export interface LeaveCalculationInput {
  startDateKey: string;
  endDateKey: string;
  durationMode: 'FULL_DAY' | 'HALF_DAY' | 'HOURLY' | string;
  halfDaySlot?: 'FIRST_HALF' | 'SECOND_HALF' | string | null;
  startTime?: string | null;
  endTime?: string | null;
  dailyWorkHours?: number;
  leaveTypeId?: string | null;
  holidayKeys: Set<string>;
  weeklyOffDays: Set<number>;
  includeHolidaysInCount?: boolean;
  includeWeeklyOffsInCount?: boolean;
  sandwichRuleEnabled?: boolean;
  adjacentLeaveKeys?: Set<string>;
  blackoutRanges?: BlackoutRangeInput[];
}

export interface LeaveBreakdownResult {
  valid: boolean;
  errors: string[];
  workingDaysCount: number;
  holidayDaysCount: number;
  weeklyOffDaysCount: number;
  sandwichDaysCount: number;
  totalDays: number;
  totalHours: number | null;
  blackoutHits: Array<{ id: string; name: string; enforcement: string; dateKey: string }>;
  coveredDateKeys: string[];
}

export function calculateLeaveBreakdown(input: LeaveCalculationInput): LeaveBreakdownResult {
  const errors: string[] = [];
  const allKeys = eachDateKey(input.startDateKey, input.endDateKey);
  if (!allKeys.length) {
    return {
      valid: false,
      errors: ['End date cannot be earlier than start date.'],
      workingDaysCount: 0,
      holidayDaysCount: 0,
      weeklyOffDaysCount: 0,
      sandwichDaysCount: 0,
      totalDays: 0,
      totalHours: null,
      blackoutHits: [],
      coveredDateKeys: [],
    };
  }

  const dailyWorkHours = Math.max(1, Math.min(24, Number(input.dailyWorkHours || 8)));
  const mode = (input.durationMode || 'FULL_DAY').toUpperCase();

  if (mode === 'HALF_DAY' && allKeys.length !== 1) {
    errors.push('Half-day leave requests must start and end on the same calendar date.');
  }
  if (mode === 'HOURLY' && allKeys.length !== 1) {
    errors.push('Hourly leave requests must be within a single calendar date.');
  }

  const dayFlags = allKeys.map((key) => {
    const isHoliday = input.holidayKeys.has(key);
    const isWeeklyOff = input.weeklyOffDays.has(getIsoWeekdayForKey(key));
    const isNonWorking = isHoliday || isWeeklyOff;
    return { key, isHoliday, isWeeklyOff, isNonWorking };
  });

  const blackoutHits: LeaveBreakdownResult['blackoutHits'] = [];
  for (const b of input.blackoutRanges || []) {
    if (b.leaveTypeIds?.length && input.leaveTypeId && !b.leaveTypeIds.includes(input.leaveTypeId)) continue;
    for (const key of allKeys) {
      if (key >= b.startKey && key <= b.endKey) {
        blackoutHits.push({ id: b.id, name: b.name, enforcement: b.enforcement, dateKey: key });
      }
    }
  }
  if (blackoutHits.some((b) => b.enforcement === 'BLOCK')) {
    const names = [...new Set(blackoutHits.filter((b) => b.enforcement === 'BLOCK').map((b) => b.name))].join(', ');
    errors.push(`Leave falls on blocked blackout date(s): ${names}.`);
  }

  let holidayDaysCount = 0;
  let weeklyOffDaysCount = 0;
  let workingDaysCount = 0;
  for (const d of dayFlags) {
    if (d.isHoliday) holidayDaysCount += 1;
    else if (d.isWeeklyOff) weeklyOffDaysCount += 1;
    else workingDaysCount += 1;
  }

  // Sandwich rule: non-working days (holidays/weekly offs) flanked before & after by leave days
  // (either within this request OR via adjacent approved/pending leave keys bordering the range)
  let sandwichDaysCount = 0;
  const coveredDateKeys: string[] = [];

  if (mode === 'FULL_DAY') {
    const adj = input.adjacentLeaveKeys || new Set<string>();
    const hasWorkingBefore = (idx: number): boolean => {
      for (let i = idx - 1; i >= 0; i--) {
        if (!dayFlags[i].isNonWorking) return true;
      }
      // Check day immediately preceding startDateKey in adjacent leave keys
      const prev = dateKeyToUtcDate(input.startDateKey);
      prev.setUTCDate(prev.getUTCDate() - 1);
      return adj.has(prev.toISOString().slice(0, 10));
    };
    const hasWorkingAfter = (idx: number): boolean => {
      for (let i = idx + 1; i < dayFlags.length; i++) {
        if (!dayFlags[i].isNonWorking) return true;
      }
      const next = dateKeyToUtcDate(input.endDateKey);
      next.setUTCDate(next.getUTCDate() + 1);
      return adj.has(next.toISOString().slice(0, 10));
    };

    for (let i = 0; i < dayFlags.length; i++) {
      const d = dayFlags[i];
      if (!d.isNonWorking) {
        coveredDateKeys.push(d.key);
        continue;
      }
      const countAsConfigured =
        (d.isHoliday && input.includeHolidaysInCount) || (d.isWeeklyOff && input.includeWeeklyOffsInCount);
      const countAsSandwich = Boolean(input.sandwichRuleEnabled) && hasWorkingBefore(i) && hasWorkingAfter(i);
      if (countAsConfigured || countAsSandwich) {
        if (countAsSandwich && !countAsConfigured) sandwichDaysCount += 1;
        coveredDateKeys.push(d.key);
      }
    }

    const totalDays = roundDec(coveredDateKeys.length, 4).toNumber();
    if (totalDays <= 0) {
      errors.push('Selected dates only fall on non-working days or holidays.');
    }
    return {
      valid: errors.length === 0,
      errors,
      workingDaysCount,
      holidayDaysCount,
      weeklyOffDaysCount,
      sandwichDaysCount,
      totalDays,
      totalHours: roundDec(dec(totalDays).times(dailyWorkHours), 2).toNumber(),
      blackoutHits,
      coveredDateKeys,
    };
  }

  if (mode === 'HALF_DAY') {
    if (workingDaysCount === 0 && !input.includeHolidaysInCount && !input.includeWeeklyOffsInCount) {
      errors.push('Cannot apply for half-day leave on a holiday or weekly off.');
    }
    return {
      valid: errors.length === 0,
      errors,
      workingDaysCount: workingDaysCount > 0 ? 0.5 : 0,
      holidayDaysCount,
      weeklyOffDaysCount,
      sandwichDaysCount: 0,
      totalDays: 0.5,
      totalHours: roundDec(dec(dailyWorkHours).dividedBy(2), 2).toNumber(),
      blackoutHits,
      coveredDateKeys: allKeys,
    };
  }

  // HOURLY
  const sMin = parseHhMmMinutes(input.startTime || '');
  const eMin = parseHhMmMinutes(input.endTime || '');
  if (Number.isNaN(sMin) || Number.isNaN(eMin) || eMin <= sMin) {
    errors.push('Hourly leave requires valid startTime and endTime (endTime after startTime).');
    return {
      valid: false,
      errors,
      workingDaysCount: 0,
      holidayDaysCount,
      weeklyOffDaysCount,
      sandwichDaysCount: 0,
      totalDays: 0,
      totalHours: 0,
      blackoutHits,
      coveredDateKeys: allKeys,
    };
  }
  if (workingDaysCount === 0 && !input.includeHolidaysInCount && !input.includeWeeklyOffsInCount) {
    errors.push('Cannot apply for hourly leave on a holiday or weekly off.');
  }
  const exactHours = dec(eMin - sMin).dividedBy(60);
  const hours = roundDec(exactHours, 2).toNumber();
  const fracDays = roundDec(
    Prisma.Decimal.min(dec(1), exactHours.dividedBy(dec(dailyWorkHours))),
    4,
  ).toNumber();
  return {
    valid: errors.length === 0,
    errors,
    workingDaysCount: fracDays,
    holidayDaysCount,
    weeklyOffDaysCount,
    sandwichDaysCount: 0,
    totalDays: fracDays,
    totalHours: hours,
    blackoutHits,
    coveredDateKeys: allKeys,
  };
}

export interface PolicyMatchCandidate {
  id: string;
  leaveTypeId: string;
  name: string;
  scopeType: string;
  departmentId?: string | null;
  branchId?: string | null;
  designationId?: string | null;
  employmentType?: string | null;
  employeeId?: string | null;
  minTenureMonths?: number | null;
  maxTenureMonths?: number | null;
  priority: number;
  annualQuotaDays: Prisma.Decimal.Value | number;
  accrualFrequency: string;
  accrualDayOfMonth: number;
  prorateOnJoin: boolean;
  probationAllowed: boolean;
  probationWaitDays: number;
  carryForwardEnabled: boolean;
  maxCarryForwardDays: Prisma.Decimal.Value | number;
  carryForwardExpiryDays?: number | null;
  encashmentEnabled: boolean;
  maxEncashmentDays: Prisma.Decimal.Value | number;
  maxConsecutiveDays?: Prisma.Decimal.Value | number | null;
  noticeDaysRequired: number;
  allowCancellation: boolean;
  allowExtension: boolean;
  approvalWorkflowId?: string | null;
  approvalChainConfig?: unknown;
  isActive: boolean;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
}

export interface EmployeeMatchContext {
  id: string;
  departmentId?: string | null;
  branchId?: string | null;
  designationId?: string | null;
  employmentType?: string | null;
  categoryId?: string | null;
  status?: string | null;
  joiningDate?: Date | null;
  probationEndDate?: Date | null;
}

const SCOPE_RANK: Record<string, number> = {
  EMPLOYEE: 1,
  SENIORITY: 2,
  DESIGNATION: 3,
  DEPARTMENT: 4,
  BRANCH: 5,
  EMPLOYMENT_TYPE: 6,
  WORKSPACE: 7,
};

export function monthsBetween(earlier: Date, later: Date): number {
  const months =
    (later.getUTCFullYear() - earlier.getUTCFullYear()) * 12 +
    (later.getUTCMonth() - earlier.getUTCMonth());
  return Math.max(0, months - (later.getUTCDate() < earlier.getUTCDate() ? 1 : 0));
}

export function matchLeavePolicy(
  policies: PolicyMatchCandidate[],
  emp: EmployeeMatchContext,
  leaveTypeId: string,
  asOfDate = new Date(),
): PolicyMatchCandidate | null {
  const tenureMonths = emp.joiningDate ? monthsBetween(emp.joiningDate, asOfDate) : 0;
  const matching = policies.filter((p) => {
    if (!p.isActive || p.leaveTypeId !== leaveTypeId) return false;
    if (p.effectiveFrom && p.effectiveFrom > asOfDate) return false;
    if (p.effectiveTo && p.effectiveTo < asOfDate) return false;
    if (p.minTenureMonths != null && tenureMonths < p.minTenureMonths) return false;
    if (p.maxTenureMonths != null && tenureMonths > p.maxTenureMonths) return false;
    switch (p.scopeType) {
      case 'EMPLOYEE':
        return p.employeeId === emp.id;
      case 'SENIORITY':
        return true;
      case 'DESIGNATION':
        return Boolean(emp.designationId && p.designationId === emp.designationId);
      case 'DEPARTMENT':
        return Boolean(emp.departmentId && p.departmentId === emp.departmentId);
      case 'BRANCH':
        return Boolean(emp.branchId && p.branchId === emp.branchId);
      case 'EMPLOYMENT_TYPE':
        return Boolean(emp.employmentType && p.employmentType === emp.employmentType);
      case 'WORKSPACE':
      default:
        return true;
    }
  });
  matching.sort((a, b) => {
    const rankDiff = (SCOPE_RANK[a.scopeType] ?? 99) - (SCOPE_RANK[b.scopeType] ?? 99);
    if (rankDiff !== 0) return rankDiff;
    return a.priority - b.priority;
  });
  return matching[0] || null;
}

export function calculateAvailableBalance(b: {
  allocated: Prisma.Decimal.Value | number;
  accrued: Prisma.Decimal.Value | number;
  carriedForward: Prisma.Decimal.Value | number;
  adjusted: Prisma.Decimal.Value | number;
  encashed: Prisma.Decimal.Value | number;
  used: Prisma.Decimal.Value | number;
  pending: Prisma.Decimal.Value | number;
  expired: Prisma.Decimal.Value | number;
}): number {
  const totalCredits = dec(b.allocated).plus(dec(b.accrued)).plus(dec(b.carriedForward)).plus(dec(b.adjusted));
  const totalDebits = dec(b.used).plus(dec(b.pending)).plus(dec(b.encashed)).plus(dec(b.expired));
  return roundDec(totalCredits.minus(totalDebits), 4).toNumber();
}

/** Computes prorated annual quota for a given year & joining date rounded to nearest 0.5 day. */
export function calculateProratedQuota(params: {
  annualQuotaDays: Prisma.Decimal.Value | number;
  joinDate?: Date | null;
  year: number;
  prorateOnJoin: boolean;
}): number {
  const quota = Prisma.Decimal.max(dec(0), dec(params.annualQuotaDays || 0));
  if (!params.prorateOnJoin || !params.joinDate) return roundDec(quota, 4).toNumber();
  const joinYear = params.joinDate.getUTCFullYear();
  if (joinYear < params.year) return roundDec(quota, 4).toNumber();
  if (joinYear > params.year) return 0;
  const remainingMonths = 12 - params.joinDate.getUTCMonth();
  const ratio = Prisma.Decimal.max(dec(0), Prisma.Decimal.min(dec(1), dec(remainingMonths).dividedBy(12)));
  return quota
    .times(ratio)
    .times(2)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .dividedBy(2)
    .toNumber();
}

/** Computes expected YTD accrued days for MONTHLY / QUARTERLY / YEARLY / UPFRONT policies. */
export function calculateExpectedAccrualYtd(params: {
  annualQuotaDays: Prisma.Decimal.Value | number;
  accrualFrequency: string;
  monthIndex1To12: number;
  joinDate?: Date | null;
  year: number;
  prorateOnJoin: boolean;
}): number {
  const effectiveAnnual = calculateProratedQuota({
    annualQuotaDays: params.annualQuotaDays,
    joinDate: params.joinDate,
    year: params.year,
    prorateOnJoin: params.prorateOnJoin,
  });
  if (effectiveAnnual <= 0) return 0;
  const freq = (params.accrualFrequency || 'MONTHLY').toUpperCase();
  const startMonth =
    params.joinDate && params.joinDate.getUTCFullYear() === params.year ? params.joinDate.getUTCMonth() + 1 : 1;
  if (params.monthIndex1To12 < startMonth) return 0;

  if (freq === 'UPFRONT' || freq === 'YEARLY') return effectiveAnnual;
  if (freq === 'NONE') return 0;

  const activeMonthsCount = Math.max(1, 13 - startMonth);
  const elapsedMonths = params.monthIndex1To12 - startMonth + 1;
  if (freq === 'QUARTERLY') {
    const totalQuarters = Math.max(1, Math.ceil(activeMonthsCount / 3));
    const elapsedQuarters = Math.min(totalQuarters, Math.ceil(elapsedMonths / 3));
    return dec(effectiveAnnual)
      .times(elapsedQuarters)
      .dividedBy(totalQuarters)
      .times(2)
      .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
      .dividedBy(2)
      .toNumber();
  }
  // MONTHLY
  return roundDec(dec(effectiveAnnual).times(elapsedMonths).dividedBy(activeMonthsCount), 4).toNumber();
}

export interface ApprovalChainRuleConfig {
  defaultChain?: Array<'REPORTING_MANAGER' | 'SECONDARY_MANAGER' | 'DEPARTMENT_HEAD' | 'HR_MANAGER' | 'HR_ADMIN' | 'WORKSPACE_OWNER'>;
  conditionalRules?: Array<{
    name?: string;
    minDays?: number;
    leaveTypes?: string[];
    categoryIds?: string[];
    departmentIds?: string[];
    levels: Array<{
      name: string;
      approverType: string;
      roleKeys?: string[];
      userIds?: string[];
      deadlineHours?: number;
    }>;
  }>;
}

/**
 * Builds a RuleDefinition compatible with centralized ApprovalEngineService based on leave/request
 * duration, type, employee category, and department.
 */
export function buildConditionalApprovalDefinition(params: {
  chainConfig?: ApprovalChainRuleConfig | null;
  leaveTypeCode?: string;
  totalDays?: number;
  categoryId?: string | null;
  departmentId?: string | null;
  hasApproverCandidates?: { reportingManager: boolean; departmentHead: boolean };
  entityType: string;
  entityId: string;
  allowDelegation?: boolean;
}): RuleDefinition {
  const cfg = params.chainConfig || {};
  const matchedRule = (cfg.conditionalRules || []).find((rule) => {
    if (rule.minDays != null && (params.totalDays ?? 0) < rule.minDays) return false;
    if (rule.leaveTypes?.length && params.leaveTypeCode && !rule.leaveTypes.includes(params.leaveTypeCode)) return false;
    if (rule.categoryIds?.length && (!params.categoryId || !rule.categoryIds.includes(params.categoryId))) return false;
    if (rule.departmentIds?.length && (!params.departmentId || !rule.departmentIds.includes(params.departmentId))) return false;
    return rule.levels.length > 0;
  });

  const rawLevels =
    matchedRule?.levels ||
    (cfg.defaultChain?.length
      ? cfg.defaultChain.map((t, idx) => ({
          name: idx === 0 ? 'Manager Review' : `Level ${idx + 1}`,
          approverType: t,
          roleKeys: t === 'HR_MANAGER' || t === 'HR_ADMIN' ? ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'] : undefined,
          deadlineHours: 48,
        }))
      : [
          ...(params.hasApproverCandidates?.reportingManager
            ? [{ name: 'Reporting Manager', approverType: 'REPORTING_MANAGER', deadlineHours: 48 }]
            : []),
          ...((params.totalDays ?? 1) > 3 && params.hasApproverCandidates?.departmentHead
            ? [{ name: 'Department Head', approverType: 'DEPARTMENT_HEAD', deadlineHours: 48 }]
            : []),
          {
            name: 'HR Review',
            approverType: 'ROLE',
            roleKeys: ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'],
            deadlineHours: 48,
          },
        ]);

  const levels = rawLevels.map((lvl, idx) => {
    const isRole = lvl.approverType === 'ROLE' || lvl.approverType === 'HR_MANAGER' || lvl.approverType === 'HR_ADMIN';
    return {
      id: `hrms_lvl_${idx + 1}`,
      name: lvl.name,
      approvers: [
        isRole
          ? { type: 'ROLE' as const, roleKeys: lvl.roleKeys || ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'] }
          : { type: (lvl.approverType as any) || 'REPORTING_MANAGER' },
      ],
      mode: 'FIRST_RESPONSE' as const,
      allowDelegation: params.allowDelegation ?? true,
      allowReassign: true,
      allowEscalate: true,
      allowSelf: false,
      deadlineMinutes: (lvl.deadlineHours || 48) * 60,
      remindAfter: [24 * 60],
      escalations: [{ afterMinutes: (lvl.deadlineHours || 48) * 60, action: 'NOTIFY_ADMIN' as const }],
      // When the owner is the one who submitted it, an administrator or HR decides. Otherwise it could never be decided.
      fallback: [
        { type: 'WORKSPACE_OWNER' as const },
        { type: 'WORKSPACE_ADMIN' as const },
        { type: 'ROLE' as const, roleKeys: ['HR_ADMIN', 'HR_MANAGER'] },
      ],
    };
  });

  return normalizeDefinition({
    builder: 'BASIC',
    trigger: { type: 'STATUS' },
    method: 'APPROVAL',
    chain: 'SEQUENTIAL',
    levels,
    allowBulk: true,
    allowSelf: false,
    actions: {
      approved: [
        {
          type: 'COMPLETE_TASK',
          config: {},
        },
      ].filter(() => false),
      rejected: [],
      changes: [],
      timeout: [],
      cancelled: [],
    },
  });
}

export interface ShiftEvalInput {
  shiftType: string; // FIXED, FLEXIBLE, ROTATIONAL, OVERNIGHT, SPLIT
  startTime: string;
  endTime: string;
  flexibleWindowStart?: string | null;
  flexibleWindowEnd?: string | null;
  splitSegments?: Array<{ startTime: string; endTime: string }> | null;
  isOvernight?: boolean;
  breakMinutes: number;
  graceMinutes: number;
  minWorkMinutes: number;
  overtimeThresholdMinutes: number;
  timeZone: string;
}

export function evaluateShiftTiming(
  shift: ShiftEvalInput,
  dateKey: string,
  checkInAt: Date | null,
  checkOutAt: Date | null,
): {
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT';
  workMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
} {
  if (!checkInAt) {
    return { status: 'ABSENT', workMinutes: 0, lateMinutes: 0, earlyLeaveMinutes: 0, overtimeMinutes: 0 };
  }

  const startAnchor = localDateTimeInTzToUtc(dateKey, shift.startTime, shift.timeZone);
  const startMins = parseHhMmMinutes(shift.startTime);
  const endMins = parseHhMmMinutes(shift.endTime);
  const crossesMidnight = Boolean(shift.isOvernight) || endMins <= startMins;
  let endDateKey = dateKey;
  if (crossesMidnight) {
    const d = dateKeyToUtcDate(dateKey);
    d.setUTCDate(d.getUTCDate() + 1);
    endDateKey = d.toISOString().slice(0, 10);
  }
  const endAnchor = localDateTimeInTzToUtc(endDateKey, shift.endTime, shift.timeZone);

  let lateCutoff = new Date(startAnchor.getTime() + shift.graceMinutes * 60_000);
  if (shift.shiftType === 'FLEXIBLE' && shift.flexibleWindowEnd) {
    lateCutoff = localDateTimeInTzToUtc(dateKey, shift.flexibleWindowEnd, shift.timeZone);
  } else if (shift.shiftType === 'SPLIT' && shift.splitSegments?.length) {
    const firstStart = localDateTimeInTzToUtc(dateKey, shift.splitSegments[0].startTime, shift.timeZone);
    lateCutoff = new Date(firstStart.getTime() + shift.graceMinutes * 60_000);
  }

  const lateMinutes = Math.max(0, Math.round((checkInAt.getTime() - lateCutoff.getTime()) / 60_000));
  const rawMinutes = checkOutAt
    ? Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60_000))
    : 0;
  const workMinutes = Math.max(0, rawMinutes - (rawMinutes > shift.breakMinutes * 2 ? shift.breakMinutes : 0));

  let earlyLeaveMinutes = 0;
  if (checkOutAt && shift.shiftType !== 'FLEXIBLE') {
    earlyLeaveMinutes = Math.max(0, Math.round((endAnchor.getTime() - checkOutAt.getTime()) / 60_000));
  } else if (checkOutAt && shift.shiftType === 'FLEXIBLE') {
    earlyLeaveMinutes = Math.max(0, shift.minWorkMinutes - workMinutes);
  }

  const overtimeMinutes = Math.max(0, workMinutes - shift.overtimeThresholdMinutes);
  let status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT' = 'PRESENT';
  if (checkOutAt && workMinutes > 0 && workMinutes < Math.round(shift.minWorkMinutes * 0.6)) {
    status = 'HALF_DAY';
  } else if (lateMinutes > 0) {
    status = 'LATE';
  }

  return { status, workMinutes, lateMinutes, earlyLeaveMinutes, overtimeMinutes };
}

export function buildIcsCalendar(
  calendarName: string,
  events: Array<{ uid: string; title: string; description?: string | null; startDateKey: string; endDateKeyExclusive: string }>,
): string {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Intellix.Bot//HRMS Workforce//EN',
    `X-WR-CALNAME:${esc(calendarName)}`,
  ];
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  for (const ev of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${esc(ev.uid)}`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${ev.startDateKey.replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${ev.endDateKeyExclusive.replace(/-/g, '')}`,
      `SUMMARY:${esc(ev.title)}`,
      ...(ev.description ? [`DESCRIPTION:${esc(ev.description)}`] : []),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}
