import { Prisma } from '@prisma/client';
import { AttendanceReconciliationService } from '../../../src/modules/hr/services/attendance-reconciliation.service';
import { calculateAttendanceOutcome, EffectiveAttendancePolicy, ResolvedShiftConfig } from '../../../src/modules/hr/domain/attendance-calculator';
import { computeUnifiedPayableAndLop, evaluateCompOffLotsFifo } from '../../../src/modules/hrms/domain/hrms-attendance-integration.domain';
import { calculateAvailableBalance } from '../../../src/modules/hrms/domain/workforce-calculator';
import { addToAttendanceSummary, AttendanceSummaryRow } from '../../../src/modules/data-retention/data-retention.service';
import { normalizePhx028DecimalResponse } from '../../../src/common/interceptors/decimal-number.interceptor';

describe('PHX-028 & Step 1/4 — Shift Timezone Authority & Decimal Reconciliation', () => {
  it('anchors overnight & early-evening punches to assigned shift timezone rather than workspace timezone', async () => {
    // Workspace is UTC; employee assigned overnight shift 22:00-06:00 in America/New_York (UTC-5 in Jan)
    const nyNightShift = {
      id: 'shift-ny-night',
      workspaceId: 'ws-1',
      code: 'NY_NIGHT',
      name: 'NY Night Ops',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      paidBreakMinutes: 0,
      graceMinutes: 15,
      earlyDepartureGraceMinutes: 0,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
      timezone: 'America/New_York',
      currentVersion: 1,
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
      deletedAt: null,
      isActive: true,
    };

    const prismaMock: any = {
      workspace: {
        findUnique: jest.fn(async () => ({
          id: 'ws-1',
          timezone: 'UTC',
          workspaceSettings: { weeklyHolidays: '[6,7]', workStartTime: '09:00', workEndTime: '18:00' },
        })),
      },
      attendanceRecord: {
        findUnique: jest.fn(async () => null),
      },
      hrmsShiftRosterEntry: {
        findUnique: jest.fn(async () => null),
      },
      hrmsShiftAssignment: {
        findMany: jest.fn(async () => [
          {
            id: 'asg-1',
            workspaceId: 'ws-1',
            scopeType: 'EMPLOYEE',
            employeeId: 'emp-1',
            isActive: true,
            effectiveFrom: new Date('2026-01-01T00:00:00Z'),
            effectiveTo: null,
            shift: nyNightShift,
            rotationPattern: null,
          },
        ]),
      },
      hrmsShiftDefinition: {
        findFirst: jest.fn(async () => nyNightShift),
      },
    };

    const svc = new AttendanceReconciliationService(prismaMock);
    const emp = { id: 'emp-1', departmentId: null, branchId: null, teamId: null, workLocation: null };

    // 1. Early check-in at 2026-01-31 21:30 EST = 2026-02-01T02:30:00Z (UTC date is Feb 1, Shift date is Jan 31!)
    const earlyCheckIn = await svc.resolveOperationalDateKeyForEmployee(
      'ws-1',
      emp,
      new Date('2026-02-01T02:30:00.000Z'),
      'CHECK_IN',
    );
    expect(earlyCheckIn.dateKey).toBe('2026-01-31');
    expect(earlyCheckIn.timeZone).toBe('America/New_York');

    // 2. Check-out next morning at 2026-02-01 06:05 EST = 2026-02-01T11:05:00Z -> must stay on Jan 31!
    const morningCheckOut = await svc.resolveOperationalDateKeyForEmployee(
      'ws-1',
      emp,
      new Date('2026-02-01T11:05:00.000Z'),
      'CHECK_OUT',
    );
    expect(morningCheckOut.dateKey).toBe('2026-01-31');
    expect(morningCheckOut.timeZone).toBe('America/New_York');
  });

  it('keeps Decimal payableUnits exact across attendance outcomes, retention summaries, leave balances, FIFO comp-off, and payroll unification', () => {
    const baseShift: ResolvedShiftConfig = {
      id: 'shift-1',
      code: 'DAY',
      name: 'Day',
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '18:00',
      isOvernight: false,
      breakMinutes: 60,
      graceMinutes: 15,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
      timezone: 'UTC',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };
    const basePolicy: EffectiveAttendancePolicy = {
      policyId: null,
      policyCode: null,
      policyVersion: null,
      scopeType: 'WORKSPACE',
      graceMinutes: 15,
      halfDayThresholdRatio: 0.55,
      overtimeEnabled: true,
      overtimeRequiresApproval: true,
      overtimeThresholdMinutes: null,
      requireCheckoutAfterHours: 14,
      geofenceEnforcement: 'FLAG_DISCREPANCY',
      allowRemoteCheckIn: true,
      allowWfh: true,
      lateDeduction: { enabled: false, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 6 },
    };

    // Hourly 1-hour paid leave accepted cleanly when totalHours is a Prisma.Decimal!
    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-01-12',
      timeZone: 'UTC',
      now: new Date('2026-01-12T18:00:00Z'),
      rawCheckInAt: null,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        {
          id: 'lv-dec',
          leaveType: 'EARNED',
          isPaid: true,
          durationMode: 'HOURLY',
          totalHours: new Prisma.Decimal('1.00'),
          startTime: '09:00',
          endTime: '10:00',
        },
      ],
    });
    expect(outcome.payableUnits).toBe(0.125);

    // Monthly archival summary handles 0.1 + 0.2 + 0.125 + 0.375 with zero binary float drift
    const acc = new Map<string, AttendanceSummaryRow>();
    for (const u of ['0.1000', '0.2000', '0.1250', '0.3750']) {
      addToAttendanceSummary(acc, {
        employeeId: 'e1',
        date: new Date('2026-01-10T00:00:00Z'),
        status: 'HALF_DAY',
        payableUnits: new Prisma.Decimal(u),
      });
    }
    expect(acc.get('e1|2026-01')?.payableUnits).toBe(0.8);

    // Leave balance 10 - 0.125 stays 9.875 instead of rounding up to 9.88
    expect(
      calculateAvailableBalance({
        allocated: new Prisma.Decimal('10.0000'),
        accrued: new Prisma.Decimal('0'),
        carriedForward: new Prisma.Decimal('0'),
        adjusted: new Prisma.Decimal('0'),
        encashed: new Prisma.Decimal('0'),
        used: new Prisma.Decimal('0.1250'),
        pending: new Prisma.Decimal('0'),
        expired: new Prisma.Decimal('0'),
      }),
    ).toBe(9.875);

    // FIFO comp-off evaluates Prisma.Decimal deltaDays without NaN/string errors
    const fifo = evaluateCompOffLotsFifo({
      entries: [
        {
          id: 'c1',
          entryType: 'COMP_OFF_CREDIT',
          deltaDays: new Prisma.Decimal('1.5000'),
          effectiveDate: new Date('2026-01-05T00:00:00Z'),
          expiresAt: new Date('2026-04-05T00:00:00Z'),
        },
        {
          id: 'd1',
          entryType: 'DEBIT_FINAL',
          deltaDays: new Prisma.Decimal('-0.3750'),
          effectiveDate: new Date('2026-01-10T00:00:00Z'),
        },
      ],
      asOfDate: new Date('2026-01-20T00:00:00Z'),
    });
    expect(fifo.activeDays).toBe(1.13);
    expect(fifo.lots[0].remainingDays).toBe(1.125);

    // Unified LOP/payable uses HALF_UP rather than V8 binary toFixed edge drift
    const unified = computeUnifiedPayableAndLop({
      lopDayBasis: 'FIXED_30_DAYS',
      calendarDaysInPeriod: 31,
      activeDaysInPeriod: 31,
      scheduledWorkingDays: 26,
      standardWorkingDays: 26,
      rawCalendarPayableDays: 30.5,
      rawLopDays: 0.5,
      lateDeductionDays: 0,
    });
    expect(unified.payableDays).toBe(29.52);

    // Controller JSON serializer turns Prisma.Decimal PHX-028 fields into clean numbers
    const normalized = normalizePhx028DecimalResponse({
      payableUnits: new Prisma.Decimal('0.3750'),
      nested: {
        payableDays: new Prisma.Decimal('29.52'),
        totalHours: new Prisma.Decimal('1.50'),
        nonPhxMoney: new Prisma.Decimal('50000.00'),
      },
    });
    expect(normalized.payableUnits).toBe(0.375);
    expect(normalized.nested.payableDays).toBe(29.52);
    expect(normalized.nested.totalHours).toBe(1.5);
    expect(normalized.nested.nonPhxMoney instanceof Prisma.Decimal).toBe(true);
  });
});
