import { Prisma } from '@prisma/client';
import {
  ApprovedLeaveSlice,
  ResolvedShiftConfig,
} from '../../modules/hr/domain/attendance-calculator';
import { calculateAttendanceOutcomeWithPolicy } from '../../modules/hr/domain/attendance-policy.domain';
import {
  calculateExpectedAccrualYtd,
  calculateLeaveBreakdown,
  calculateProratedQuota,
  dateKeyToUtcDate,
  eachDateKey,
  getIsoWeekdayForKey,
} from '../../modules/hrms/domain/workforce-calculator';
import { TIMEZONE } from './config';
import {
  addDays,
  istAt,
  keyId,
  PlannedEmployee,
  rngFor,
  ShiftRef,
  shiftMinutes,
  WorkspaceContext,
} from './context';
import { IsoDay } from './industry-types';
import { OrgPlan } from './plan-org';
import { TableSet } from './tables';

/** Industries that keep working on public holidays (some staff are rostered on). */
const ROUND_THE_CLOCK = new Set([
  'HOSPITAL',
  'HOSPITALITY',
  'SECURITY_SERVICES',
  'QSR',
  'RETAIL',
  'LOGISTICS',
  'TELECOM_FIELD',
]);

export interface PlannedLeave {
  id: string;
  employee: PlannedEmployee;
  typeCode: string;
  typeId: string;
  isPaid: boolean;
  startKey: string;
  endKey: string;
  durationMode: 'FULL_DAY' | 'HALF_DAY';
  halfDaySlot: 'FIRST_HALF' | 'SECOND_HALF' | null;
  days: number;
  coveredKeys: string[];
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'CANCELLED';
}

export interface TimePlan {
  leaves: PlannedLeave[];
  /** Per employee: date keys with an open (unfinished) day, for the "who is in now" view. */
  attendanceDays: number;
}

/** The shift an employee works on a date. Departments with three or more shifts rotate every 28 days. */
export function shiftFor(org: OrgPlan, e: PlannedEmployee, key: string): ShiftRef {
  const codes = e.shiftCodes;
  const base = e.index % codes.length;
  const rotating = codes.length >= 3 && e.workMode === 'ON_SITE';
  const period = rotating
    ? Math.floor(
        (dateKeyToUtcDate(key).getTime() - dateKeyToUtcDate(org.windowStartKey).getTime()) /
          (28 * 86_400_000),
      )
    : 0;
  const code = codes[(base + Math.max(0, period)) % codes.length];
  const ref = org.shifts.get(code);
  if (!ref) throw new Error(`Shift ${code} is not defined`);
  return ref;
}

export function weeklyOffFor(ref: ShiftRef, e: PlannedEmployee): IsoDay[] {
  return ref.weeklyOff.length ? ref.weeklyOff : e.personalOff ? [e.personalOff] : [];
}

function resolvedShift(ref: ShiftRef, off: IsoDay[]): ResolvedShiftConfig {
  const work = Math.max(240, shiftMinutes(ref.def) - ref.def.breakMinutes);
  return {
    id: ref.id,
    code: ref.def.code,
    name: ref.def.name,
    shiftType: ref.def.overnight ? 'OVERNIGHT' : 'FIXED',
    startTime: ref.def.start,
    endTime: ref.def.end,
    isOvernight: Boolean(ref.def.overnight),
    breakMinutes: ref.def.breakMinutes,
    graceMinutes: 15,
    minWorkMinutes: work,
    halfDayMinutes: Math.round(work / 2),
    overtimeThresholdMinutes: work,
    weeklyOffDays: off,
    timezone: TIMEZONE,
    shiftAllowanceAmount: 0,
    shiftAllowanceMode: 'NONE',
    shiftVersion: 1,
  };
}

function planLeaves(ctx: WorkspaceContext, org: OrgPlan, t: TableSet): PlannedLeave[] {
  const def = ctx.industry;
  const w = { workspaceId: ctx.workspaceId };
  const type = (code: string) => ctx.leaveTypes.find((l) => l.code === code);
  const leaves: PlannedLeave[] = [];
  const horizonKey = addDays(org.anchorKey, 30);

  for (const e of org.employees) {
    const r = rngFor(ctx, `leave:${e.index}`);
    const from = e.joinKey > org.windowStartKey ? e.joinKey : org.windowStartKey;
    const to = e.exitKey ? addDays(e.exitKey, -1) : horizonKey;
    if (from >= to) continue;
    const span = eachDateKey(from, to, 400);
    let target = def.attendance.leaveDaysPer180 * (ctx.size.days / 180) * r.around(1, 0.5, 0.2, 2);
    const taken = new Set<string>();
    let guard = 0;
    while (target > 0.4 && guard++ < 40) {
      const startKey = r.pick(span);
      const ref = shiftFor(org, e, startKey);
      const off = new Set<number>(weeklyOffFor(ref, e));
      if (
        off.has(getIsoWeekdayForKey(startKey)) ||
        org.holidays.has(startKey) ||
        taken.has(startKey)
      )
        continue;
      const code = r.weighted([
        ['CASUAL', 0.42],
        ['SICK', 0.3],
        ['EARNED', 0.2],
        ['UNPAID', 0.05],
        ['COMPENSATORY', 0.03],
      ] as const);
      const lt = type(code) || type('CASUAL');
      if (!lt) break;
      const half = code !== 'EARNED' && r.chance(0.16);
      const slot = half ? (r.chance(0.5) ? 'FIRST_HALF' : 'SECOND_HALF') : null;
      const length = half
        ? 1
        : code === 'EARNED'
          ? r.pick([2, 3, 3, 5])
          : code === 'SICK'
            ? r.pick([1, 1, 2, 3])
            : r.pick([1, 1, 1, 2]);
      const endKey = addDays(startKey, length - 1);
      if (endKey > to) continue;
      const breakdown = calculateLeaveBreakdown({
        startDateKey: startKey,
        endDateKey: endKey,
        durationMode: half ? 'HALF_DAY' : 'FULL_DAY',
        halfDaySlot: slot,
        holidayKeys: new Set(org.holidays.keys()),
        weeklyOffDays: off,
      });
      if (!breakdown.valid || breakdown.totalDays <= 0) continue;
      const covered = breakdown.coveredDateKeys.filter(
        (k) => !off.has(getIsoWeekdayForKey(k)) && !org.holidays.has(k),
      );
      if (covered.some((k) => taken.has(k))) continue;
      covered.forEach((k) => taken.add(k));
      const future = startKey > org.anchorKey;
      const recent = !future && startKey >= addDays(org.anchorKey, -6);
      const status: PlannedLeave['status'] = future
        ? r.chance(0.6)
          ? 'PENDING'
          : 'APPROVED'
        : recent && r.chance(0.18)
          ? 'PENDING'
          : r.weighted([
              ['APPROVED', 0.86],
              ['REJECTED', 0.07],
              ['CANCELLED', 0.07],
            ] as const);
      leaves.push({
        id: keyId(ctx, `leave:${e.index}:${startKey}`),
        employee: e,
        typeCode: lt.code,
        typeId: lt.id,
        isPaid: lt.isPaid,
        startKey,
        endKey,
        durationMode: half ? 'HALF_DAY' : 'FULL_DAY',
        halfDaySlot: slot,
        days: breakdown.totalDays,
        coveredKeys: covered,
        status,
      });
      target -= breakdown.totalDays;
    }
  }

  // A leave the balance cannot cover becomes unpaid (the app would refuse it as paid leave)
  const year = Number(org.anchorKey.slice(0, 4));
  const month = Number(org.anchorKey.slice(5, 7));
  const unpaid = type('UNPAID');
  const credit = (lt: WorkspaceContext['leaveTypes'][number], e: PlannedEmployee, y: number) => {
    const joinDate = dateKeyToUtcDate(e.joinKey);
    const upfront = ['UPFRONT', 'YEARLY'].includes(lt.accrualFrequency);
    const allocated = upfront
      ? calculateProratedQuota({
          annualQuotaDays: lt.annualQuota,
          joinDate,
          year: y,
          prorateOnJoin: lt.prorate,
        })
      : 0;
    const accrued =
      upfront || lt.accrualFrequency === 'NONE'
        ? 0
        : calculateExpectedAccrualYtd({
            annualQuotaDays: lt.annualQuota,
            accrualFrequency: lt.accrualFrequency,
            monthIndex1To12: y < year ? 12 : month,
            joinDate,
            year: y,
            prorateOnJoin: lt.prorate,
          });
    return { upfront, allocated, accrued, joinDate };
  };
  for (const e of org.employees) {
    const spent = new Map<string, number>();
    for (const l of leaves
      .filter((x) => x.employee === e && (x.status === 'APPROVED' || x.status === 'PENDING'))
      .sort((a, b) => a.startKey.localeCompare(b.startKey))) {
      const lt = ctx.leaveTypes.find((x) => x.id === l.typeId)!;
      if (lt.code === 'UNPAID' || !unpaid) continue;
      const y = Number(l.startKey.slice(0, 4));
      const c = credit(lt, e, y);
      const k = `${lt.id}:${y}`;
      const already = spent.get(k) || 0;
      if (l.days > c.allocated + c.accrued - already) {
        l.typeCode = unpaid.code;
        l.typeId = unpaid.id;
        l.isPaid = false;
      } else spent.set(k, already + l.days);
    }
  }
  for (const e of org.employees) {
    const mine = leaves.filter((l) => l.employee === e);
    for (const lt of ctx.leaveTypes) {
      for (const y of new Set([Number(org.windowStartKey.slice(0, 4)), year])) {
        if (dateKeyToUtcDate(e.joinKey).getUTCFullYear() > y) continue;
        const { upfront, allocated, accrued, joinDate } = credit(lt, e, y);
        const available = allocated + accrued;
        let used = 0;
        let pending = 0;
        const ledger: Prisma.HrmsLeaveLedgerCreateManyInput[] = [];
        const creditKey = joinDate.getUTCFullYear() === y ? e.joinKey : `${y}-01-01`;
        if (available > 0) {
          ledger.push({
            id: keyId(ctx, `ledger:${e.index}:${lt.code}:${y}:credit`),
            workspaceId: ctx.workspaceId,
            employeeId: e.employeeId,
            leaveTypeId: lt.id,
            year: y,
            entryType: upfront ? 'ALLOCATION' : 'ACCRUAL',
            deltaDays: available,
            balanceAfter: available,
            referenceType: 'POLICY',
            idempotencyKey: `demo:${ctx.seed}:${e.employeeId}:${lt.code}:${y}:credit`,
            effectiveDate: dateKeyToUtcDate(creditKey),
            note: upfront ? 'Annual allocation' : 'Accrued to date',
          });
        }
        for (const l of mine.filter(
          (x) => x.typeId === lt.id && Number(x.startKey.slice(0, 4)) === y,
        )) {
          if (l.status !== 'APPROVED' && l.status !== 'PENDING') continue;
          if (l.status === 'APPROVED') {
            used += l.days;
            ledger.push({
              id: keyId(ctx, `ledger:${l.id}`),
              workspaceId: ctx.workspaceId,
              employeeId: e.employeeId,
              leaveTypeId: lt.id,
              year: y,
              entryType: 'DEBIT_FINAL',
              deltaDays: -l.days,
              balanceAfter: Math.round((available - used) * 100) / 100,
              referenceType: 'LEAVE_REQUEST',
              referenceId: l.id,
              idempotencyKey: `demo:${ctx.seed}:${l.id}:debit`,
              actorId: e.managerUserId,
              effectiveDate: dateKeyToUtcDate(l.startKey),
              note: `${l.days} day(s) ${lt.name}`,
            });
          } else pending += l.days;
        }
        if (!available && !used && !pending) continue;
        t.add('hrmsLeaveBalance', {
          id: keyId(ctx, `balance:${e.index}:${lt.code}:${y}`),
          ...w,
          employeeId: e.employeeId,
          leaveTypeId: lt.id,
          year: y,
          allocated,
          accrued,
          used,
          pending,
          lastAccruedAt: upfront
            ? null
            : dateKeyToUtcDate(`${y}-${String(y < year ? 12 : month).padStart(2, '0')}-01`),
        });
        for (const row of ledger) t.add('hrmsLeaveLedger', row);
      }
    }
  }

  const reasons: Record<string, string[]> = {
    CASUAL: [
      'Family function',
      'Personal work at bank',
      'House shifting',
      'Child’s school event',
      'Visiting parents',
    ],
    SICK: ['Fever and cold', 'Viral infection', 'Doctor appointment', 'Migraine', 'Food poisoning'],
    EARNED: [
      'Family vacation to Kerala',
      'Sister’s wedding',
      'Pilgrimage',
      'Native place visit',
      'Long weekend trip',
    ],
    UNPAID: ['Extended personal leave', 'Family emergency'],
    COMPENSATORY: ['Comp-off for weekend work', 'Comp-off for holiday duty'],
  };
  for (const l of leaves) {
    const r = rngFor(ctx, `leave-row:${l.id}`);
    const created =
      l.typeCode === 'SICK'
        ? istAt(l.startKey, '08:15', r.int(0, 600))
        : istAt(addDays(l.startKey, -r.int(2, 14)), '11:00', r.int(0, 360));
    const decided = l.status === 'APPROVED' || l.status === 'REJECTED';
    t.add('leaveRequest', {
      id: l.id,
      ...w,
      employeeId: l.employee.employeeId,
      userId: l.employee.userId,
      leaveType: l.typeCode,
      leaveTypeId: l.typeId,
      startDate: dateKeyToUtcDate(l.startKey),
      endDate: dateKeyToUtcDate(l.endKey),
      durationMode: l.durationMode,
      halfDaySlot: l.halfDaySlot,
      totalDays: l.days,
      workingDaysCount: l.days,
      reason: r.pick(reasons[l.typeCode] || reasons.CASUAL),
      timezone: TIMEZONE,
      status: l.status,
      reviewedById: decided ? l.employee.managerUserId : null,
      reviewedAt: decided ? new Date(created.getTime() + r.int(2, 30) * 3_600_000) : null,
      reviewComment:
        l.status === 'REJECTED'
          ? r.pick([
              'Team is short-staffed that week',
              'Please reschedule after the audit',
              'Overlaps with month-end closing',
            ])
          : l.status === 'APPROVED'
            ? r.pick(['Approved', 'OK, take care', 'Approved — hand over pending work', null])
            : null,
      cancelledById: l.status === 'CANCELLED' ? l.employee.userId : null,
      cancelledAt: l.status === 'CANCELLED' ? new Date(created.getTime() + 86_400_000) : null,
      cancellationReason: l.status === 'CANCELLED' ? 'Plans changed' : null,
      createdAt: created,
    });
  }
  return leaves;
}

export function planTime(ctx: WorkspaceContext, org: OrgPlan, t: TableSet): TimePlan {
  const def = ctx.industry;
  const w = { workspaceId: ctx.workspaceId };
  const leaves = planLeaves(ctx, org, t);
  const approvedByDay = new Map<string, PlannedLeave>();
  for (const l of leaves)
    if (l.status === 'APPROVED')
      for (const k of l.coveredKeys) approvedByDay.set(`${l.employee.index}:${k}`, l);
  // Every calendar day inside an approved or pending full-day leave: the person stays away, holidays
  // and days off included, so the app's leave/attendance conflict check has nothing to flag.
  const awayByDay = new Map<string, PlannedLeave>();
  for (const l of leaves) {
    if ((l.status !== 'APPROVED' && l.status !== 'PENDING') || l.durationMode !== 'FULL_DAY')
      continue;
    for (const k of eachDateKey(l.startKey, l.endKey, 40))
      awayByDay.set(`${l.employee.index}:${k}`, l);
  }
  const pendingHalf = new Map<string, PlannedLeave>();
  for (const l of leaves)
    if (l.status === 'PENDING' && l.durationMode === 'HALF_DAY')
      pendingHalf.set(`${l.employee.index}:${l.startKey}`, l);

  // Shift assignments: one row per employee, or one per 28-day period for rotating rosters
  for (const e of org.employees) {
    const rotating = e.shiftCodes.length >= 3 && e.workMode === 'ON_SITE';
    if (!rotating) {
      const ref = shiftFor(org, e, org.windowStartKey);
      t.add('hrmsShiftAssignment', {
        id: keyId(ctx, `shift-assign:${e.index}`),
        ...w,
        shiftId: ref.id,
        scopeType: 'EMPLOYEE',
        employeeId: e.employeeId,
        effectiveFrom: dateKeyToUtcDate(
          e.joinKey < org.windowStartKey ? org.windowStartKey : e.joinKey,
        ),
        effectiveTo: e.exitKey ? dateKeyToUtcDate(e.exitKey) : null,
        assignedById: ctx.ownerUserId,
      });
      continue;
    }
    for (let p = 0; addDays(org.windowStartKey, p * 28) <= addDays(org.anchorKey, 28); p++) {
      const from = addDays(org.windowStartKey, p * 28);
      const until = addDays(from, 27);
      if (e.exitKey && from > e.exitKey) break;
      if (until < e.joinKey) continue;
      const ref = shiftFor(org, e, from);
      t.add('hrmsShiftAssignment', {
        id: keyId(ctx, `shift-assign:${e.index}:${p}`),
        ...w,
        shiftId: ref.id,
        scopeType: 'EMPLOYEE',
        employeeId: e.employeeId,
        effectiveFrom: dateKeyToUtcDate(from),
        effectiveTo: dateKeyToUtcDate(until),
        rotationGroup: `${e.departmentName} rotation`,
        rotationCycleDays: 28,
        rotationOrder: e.index % e.shiftCodes.length,
        assignedById: ctx.ownerUserId,
      });
    }
  }

  let attendanceDays = 0;
  const rate = def.attendance;
  for (const e of org.employees) {
    const from = e.joinKey > org.windowStartKey ? e.joinKey : org.windowStartKey;
    const to = e.exitKey && e.exitKey < org.anchorKey ? e.exitKey : org.anchorKey;
    if (from > to) continue;
    const location = org.locations[e.branchIndex];
    for (const key of eachDateKey(from, to, 400)) {
      const r = rngFor(ctx, `day:${e.index}:${key}`);
      const ref = shiftFor(org, e, key);
      const off = weeklyOffFor(ref, e);
      const shift = resolvedShift(ref, off);
      const isHoliday = org.holidays.has(key);
      const isWeeklyOff = !isHoliday && off.includes(getIsoWeekdayForKey(key) as IsoDay);
      const leave = approvedByDay.get(`${e.index}:${key}`) || null;
      const away = awayByDay.get(`${e.index}:${key}`) || null;
      const halfLeave =
        leave && leave.durationMode === 'HALF_DAY'
          ? leave
          : pendingHalf.get(`${e.index}:${key}`) || null;
      const isToday = key === org.anchorKey;

      let works: boolean;
      if (away) works = false;
      else if (isHoliday) works = ROUND_THE_CLOCK.has(def.code) && r.chance(0.3);
      else if (isWeeklyOff) works = r.chance(0.025 * e.traits.overtime);
      else if (leave && leave.durationMode === 'FULL_DAY') works = false;
      else works = !r.chance(Math.min(0.35, rate.absentRate * e.traits.absent));

      let rawIn: Date | null = null;
      let rawOut: Date | null = null;
      let workMode = e.workMode === 'FIELD' ? 'FIELD' : 'ON_SITE';
      if (works) {
        const lengthMin = shiftMinutes(ref.def);
        const half = halfLeave ? halfLeave.halfDaySlot : null;
        const late = !half && r.chance(Math.min(0.6, rate.lateRate * e.traits.late));
        const early = !half && r.chance(rate.earlyLeaveRate);
        const ot =
          !half && !early && r.chance(Math.min(0.7, rate.overtimeRate * e.traits.overtime));
        // On a half-day leave the punches stay clear of the leave half
        const startOffset =
          half === 'FIRST_HALF'
            ? Math.round(lengthMin / 2) + r.int(10, 30)
            : late
              ? r.int(16, 75)
              : r.int(-20, 12);
        const endOffset =
          half === 'SECOND_HALF'
            ? -Math.round(lengthMin / 2) - r.int(10, 30)
            : early
              ? -r.int(25, 120)
              : ot
                ? r.int(40, 180)
                : r.int(-5, 25);
        rawIn = istAt(key, ref.def.start, startOffset);
        rawOut = istAt(ref.def.overnight ? addDays(key, 1) : key, ref.def.end, endOffset);
        if (!half && r.chance(rate.missedPunchRate)) rawOut = null;
        if (e.workMode === 'REMOTE' && r.chance(Math.min(0.95, 0.8 * e.traits.wfh)))
          workMode = 'REMOTE';
        if (e.workMode === 'HYBRID' && r.chance(Math.min(0.9, rate.wfhRate * e.traits.wfh)))
          workMode = 'REMOTE';
        if (isToday || rawIn > ctx.anchorAt) {
          if (rawIn > ctx.anchorAt) {
            // Not started yet today: no record until the person checks in
            continue;
          }
          if (rawOut && rawOut > ctx.anchorAt) rawOut = null;
        }
        if (rawOut && rawOut > ctx.anchorAt) rawOut = null;
      } else if (isToday) {
        // Today is still open; the app's sweep decides absence at day end
        continue;
      }

      const slices: ApprovedLeaveSlice[] = leave
        ? [
            {
              id: leave.id,
              leaveType: leave.typeCode,
              isPaid: leave.isPaid,
              durationMode: leave.durationMode,
              halfDaySlot: leave.halfDaySlot,
            },
          ]
        : [];
      const calc = calculateAttendanceOutcomeWithPolicy({
        dateKey: key,
        timeZone: TIMEZONE,
        now: ctx.anchorAt,
        rawCheckInAt: rawIn,
        rawCheckOutAt: rawOut,
        effectiveCheckInAt: rawIn,
        effectiveCheckOutAt: rawOut,
        shift,
        policy: ctx.policy,
        isHoliday,
        holidayName: isHoliday ? org.holidays.get(key) || null : null,
        isWeeklyOff,
        isWfhApproved: workMode === 'REMOTE',
        isOnDutyApproved: workMode === 'FIELD',
        workMode,
        approvedLeaves: slices,
        locationEvidence:
          rawIn && workMode !== 'REMOTE'
            ? {
                insidePlace: workMode === 'FIELD' ? null : !r.chance(0.02),
                placeId: location.id,
                placeName: location.name,
              }
            : null,
      });
      const flagged = Boolean(rawIn && workMode === 'ON_SITE' && r.chance(0.015));
      attendanceDays++;
      t.add('attendanceRecord', {
        id: keyId(ctx, `att:${e.index}:${key}`),
        ...w,
        employeeId: e.employeeId,
        userId: e.userId,
        date: dateKeyToUtcDate(key),
        status: calc.status,
        checkInAt: calc.checkInAt,
        checkOutAt: calc.checkOutAt,
        rawCheckInAt: rawIn,
        rawCheckOutAt: rawOut,
        rawSource: rawIn ? 'TRACKER' : null,
        workMinutes: calc.workMinutes,
        expectedMinutes: calc.expectedMinutes,
        breakMinutes: calc.breakMinutes,
        paidBreakMinutes: calc.paidBreakMinutes,
        unpaidBreakMinutes: calc.unpaidBreakMinutes,
        lateMinutes: calc.lateMinutes,
        earlyLeaveMinutes: calc.earlyLeaveMinutes,
        undertimeMinutes: calc.undertimeMinutes,
        overtimeMinutes: calc.overtimeMinutes,
        rawOvertimeMinutes: calc.rawOvertimeMinutes,
        approvedOvertimeMinutes: calc.approvedOvertimeMinutes,
        overtimeCategory: calc.overtimeCategory ?? null,
        weekdayOvertimeMinutes: calc.weekdayOvertimeMinutes ?? 0,
        weekendOvertimeMinutes: calc.weekendOvertimeMinutes ?? 0,
        holidayOvertimeMinutes: calc.holidayOvertimeMinutes ?? 0,
        nightOvertimeMinutes: calc.nightOvertimeMinutes ?? 0,
        nightWorkMinutes: calc.nightWorkMinutes ?? 0,
        paidLeaveMinutes: calc.paidLeaveMinutes,
        unpaidLeaveMinutes: calc.unpaidLeaveMinutes,
        payableUnits: calc.payableUnits,
        fieldWorkMinutes: calc.fieldWorkMinutes ?? 0,
        travelMinutes: calc.travelMinutes ?? 0,
        officeMinutes: calc.officeMinutes ?? 0,
        verificationStatus: rawIn && workMode !== 'REMOTE' ? 'VERIFIED' : 'NONE',
        riskLevel: flagged ? 'MEDIUM' : 'LOW',
        riskScore: flagged ? r.int(35, 60) : r.int(0, 12),
        riskFlags: flagged ? ['OUTSIDE_GEOFENCE'] : [],
        isHoliday: calc.isHoliday,
        isWeeklyOff: calc.isWeeklyOff,
        isWfh: calc.isWfh,
        isOnDuty: calc.isOnDuty,
        shiftId: ref.id,
        shiftVersion: 1,
        workMode: calc.workMode,
        source: 'TRACKER',
        reconciledLeaveId: calc.reconciledLeaveId,
        discrepancyCode: calc.discrepancyCode,
        discrepancyStatus: calc.discrepancyStatus,
        leaveConflictStatus: calc.leaveConflictStatus ?? 'NONE',
        calculatedAt: ctx.anchorAt,
        calculationMeta: calc.calculationMeta as Prisma.InputJsonValue,
        activeLocationId: rawIn && workMode !== 'REMOTE' ? location.id : null,
        activeLocationName: rawIn && workMode !== 'REMOTE' ? location.name : null,
      });
    }
  }
  return { leaves, attendanceDays };
}
