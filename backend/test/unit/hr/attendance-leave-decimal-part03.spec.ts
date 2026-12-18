import { CallHandler, ExecutionContext } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { lastValueFrom, of } from 'rxjs';
import { DecimalNumberInterceptor } from '../../../src/common/interceptors/decimal-number.interceptor';
import { dec, decToNum, roundDec, serializeDecimalProps, sumDec } from '../../../src/common/utils/decimal.util';
import { addToAttendanceSummary } from '../../../src/modules/data-retention/data-retention.service';
import {
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../../../src/modules/hr/domain/attendance-calculator';
import {
  deriveCalendarDayCell,
  summarizeEmployeeCalendarPeriod,
} from '../../../src/modules/hr/domain/attendance-calendar.domain';
import { NormalizedEmployeeContext } from '../../../src/modules/hr/domain/attendance-command-center.domain';
import { buildBeforeAfterDiff } from '../../../src/modules/hr/domain/attendance-operations.domain';
import {
  normalizeLegacyFloatToDecimal,
  reconcileEmployeePeriodIndependently,
  runBoundedMonthlySummaryReconciliationBatch,
} from '../../../src/modules/hr/domain/attendance-precision-reconciliation';
import { AttendanceReconciliationService } from '../../../src/modules/hr/services/attendance-reconciliation.service';
import { CreateLeaveRequestDto } from '../../../src/modules/hr/dto/hr.dto';
import {
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  resolveLeaveDurationUnits,
} from '../../../src/modules/hrms/domain/hrms-attendance-integration.domain';
import { calculatePayrollItem, D, evaluatePayrollFormula, toMoneyString } from '../../../src/modules/hrms/domain/payroll-calculator';
import {
  calculateAvailableBalance,
  calculateExpectedAccrualYtd,
  calculateLeaveBreakdown,
  calculateProratedQuota,
} from '../../../src/modules/hrms/domain/workforce-calculator';
import { CreateWorkforceRequestDto } from '../../../src/modules/hrms/dto/hrms-workforce.dto';
import { PayrollInputItemDto } from '../../../src/modules/hrms/dto/hrms-payroll.dto';
import { HrmsPayrollRunsService } from '../../../src/modules/hrms/services/hrms-payroll-runs.service';

const baseShift: ResolvedShiftConfig = {
  id: 'shift-day',
  code: 'DAY',
  name: 'Day Shift',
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
  geofenceEnforcement: 'WARN',
  allowRemoteCheckIn: true,
  allowWfh: true,
  lateDeduction: { enabled: false, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 6 },
};

const baseCalendarEmp: NormalizedEmployeeContext = {
  id: 'emp-1',
  userId: 'user-1',
  employeeCode: 'E-001',
  fullName: 'Precision Fixture',
  employmentType: 'FULL_TIME',
  workMode: 'ON_SITE',
  status: 'ACTIVE',
  joiningDate: new Date('2025-01-01T00:00:00Z'),
  exitDate: null,
  departmentId: null,
  departmentName: null,
  branchId: null,
  branchName: null,
  teamId: null,
  teamName: null,
};

const makeSched = (dateKey: string) => ({
  shift: {
    id: 'shift-day',
    name: 'Standard',
    shiftType: 'FIXED',
    startTime: '09:00',
    endTime: '18:00',
    isOvernight: false,
    graceMinutes: 15,
    expectedMinutes: 480,
    weeklyOffDays: [6, 7],
    paidBreakMinutes: 0,
    breakMinutes: 60,
  },
  shiftVersion: 1,
  scheduledToWork: true,
  isHoliday: false,
  isWeeklyOff: false,
  shiftStartUtc: new Date(`${dateKey}T09:00:00Z`),
  shiftEndUtc: new Date(`${dateKey}T18:00:00Z`),
});

const makeCompState = (overrides: Record<string, any> = {}) => ({
  status: 'HALF_DAY',
  workMode: 'ON_SITE',
  checkInAt: null,
  checkOutAt: null,
  workMinutes: 240,
  expectedMinutes: 480,
  breakMinutes: 0,
  paidBreakMinutes: 0,
  unpaidBreakMinutes: 0,
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  undertimeMinutes: 240,
  overtimeMinutes: 0,
  approvedOvertimeMinutes: 0,
  payableUnits: 0.5,
  discrepancyCode: null,
  discrepancyStatus: 'NONE',
  verificationStatus: 'NONE',
  shiftId: 'shift-day',
  ...overrides,
});

describe('Project Phoenix Part 5.3 — Exact Decimal Arithmetic, Fractional Units & Reconciliation (DP-01..DP-12)', () => {
  it('DP-01: computes exact addition 0.1 + 0.2 = 0.3 across Decimal helpers, summary accumulation, and formula AST', () => {
    expect(dec('0.1').plus(dec('0.2')).toString()).toBe('0.3');
    expect(roundDec(sumDec(['0.1', '0.2']), 4).toNumber()).toBe(0.3);
    expect(evaluatePayrollFormula('0.1 + 0.2', {}).toString()).toBe('0.3');

    const acc = new Map<string, any>();
    addToAttendanceSummary(acc, {
      employeeId: 'e1',
      date: new Date('2026-11-01T00:00:00Z'),
      status: 'PRESENT',
      payableUnits: new Prisma.Decimal('0.1'),
    });
    addToAttendanceSummary(acc, {
      employeeId: 'e1',
      date: new Date('2026-11-02T00:00:00Z'),
      status: 'PRESENT',
      payableUnits: new Prisma.Decimal('0.2'),
    });
    expect(acc.get('e1|2026-11')?.payableUnits).toBe(0.3);
  });

  it('DP-02 & DP-03: preserves exact fractional sums (1+0.5+0.25+0.75=2.50 and 100x0.1=10.0) without float drift', () => {
    const fourTerms = sumDec(['1.00', '0.50', '0.25', '0.75'], 4);
    expect(fourTerms.toFixed(2)).toBe('2.50');

    const hundredAcc = new Map<string, any>();
    for (let i = 0; i < 100; i++) {
      addToAttendanceSummary(hundredAcc, {
        employeeId: 'e1',
        date: new Date(Date.UTC(2026, 0, (i % 28) + 1)),
        status: 'PRESENT',
        payableUnits: new Prisma.Decimal('0.1'),
      });
    }
    expect(hundredAcc.get('e1|2026-01')?.payableUnits).toBe(10);
    expect(normalizeLegacyFloatToDecimal(0.1 + 0.2, 4).toString()).toBe('0.3');
  });

  it('DP-04: preserves exact fractional leave breakdown (including 0.125 hourly leave) and balance 10 - 0.50 - 0.25 = 9.25', () => {
    const hourlyOneEighth = calculateLeaveBreakdown({
      startDateKey: '2026-11-05',
      endDateKey: '2026-11-05',
      durationMode: 'HOURLY',
      startTime: '10:00',
      endTime: '11:00',
      dailyWorkHours: 8,
      holidayKeys: new Set(),
      weeklyOffDays: new Set([6, 7]),
    });
    expect(hourlyOneEighth.valid).toBe(true);
    expect(hourlyOneEighth.totalHours).toBe(1);
    expect(hourlyOneEighth.totalDays).toBe(0.125); // Previously truncated/rounded to 0.13!

    // Combined attendance (360m net work after 60m break = 0.75 + 0.125 paid hourly leave = 0.875)
    const mixedOutcome = calculateAttendanceOutcome({
      dateKey: '2026-11-05',
      timeZone: 'UTC',
      now: new Date('2026-11-05T17:00:00Z'),
      rawCheckInAt: new Date('2026-11-05T10:00:00Z'),
      rawCheckOutAt: new Date('2026-11-05T17:00:00Z'),
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        {
          id: 'lv-1h',
          leaveType: 'CASUAL',
          durationMode: 'HOURLY',
          isPaid: true,
          totalHours: 1,
          startTime: '09:00',
          endTime: '10:00',
        },
      ],
    });
    expect(mixedOutcome.payableUnits).toBe(0.875);

    const mixedFull = calculateAttendanceOutcome({
      dateKey: '2026-11-05',
      timeZone: 'UTC',
      now: new Date('2026-11-05T17:00:00Z'),
      rawCheckInAt: new Date('2026-11-05T10:00:00Z'),
      rawCheckOutAt: new Date('2026-11-05T17:00:00Z'),
      shift: { ...baseShift, breakMinutes: 0 },
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        {
          id: 'lv-1h',
          leaveType: 'CASUAL',
          durationMode: 'HOURLY',
          isPaid: true,
          totalHours: 1,
          startTime: '09:00',
          endTime: '10:00',
        },
      ],
    });
    expect(mixedFull.payableUnits).toBe(1);

    // Paid 1h hourly leave on absent work -> exact 0.125
    const leaveOnlyOutcome = calculateAttendanceOutcome({
      dateKey: '2026-11-06',
      timeZone: 'UTC',
      now: new Date('2026-11-06T18:00:00Z'),
      rawCheckInAt: null,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        {
          id: 'lv-1h-only',
          leaveType: 'CASUAL',
          durationMode: 'HOURLY',
          isPaid: true,
          totalHours: 1,
          startTime: '09:00',
          endTime: '10:00',
        },
      ],
    });
    expect(leaveOnlyOutcome.payableUnits).toBe(0.125);

    expect(
      calculateAvailableBalance({
        allocated: new Prisma.Decimal('10.0000'),
        accrued: 0,
        carriedForward: 0,
        adjusted: 0,
        encashed: 0,
        used: new Prisma.Decimal('0.7500'), // 0.50 + 0.25
        pending: 0,
        expired: 0,
      }),
    ).toBe(9.25);
  });

  it('DP-05 & DP-08: preserves exact adjustment differences including 4dp (0.625 - 0.50 = 0.125) and negative deltas (-0.50)', () => {
    const before = makeCompState({ status: 'HALF_DAY', workMinutes: 240, undertimeMinutes: 240, payableUnits: 0.5 });
    const after = makeCompState({ status: 'PRESENT', workMinutes: 360, undertimeMinutes: 120, payableUnits: 0.75 });
    const diff = buildBeforeAfterDiff(before, after);
    expect(diff.deltas.payableUnitsDelta).toBe(0.25);

    const diffNeg = buildBeforeAfterDiff(diff.after, diff.before);
    expect(diffNeg.deltas.payableUnitsDelta).toBe(-0.25);

    const diff4dp = buildBeforeAfterDiff(before, makeCompState({ payableUnits: 0.625 }));
    expect(diff4dp.deltas.payableUnitsDelta).toBe(0.125);
  });

  it('DP-06 & DP-07: preserves distinct 0 and null semantics across Decimal utils and DecimalNumberInterceptor', async () => {
    const row = serializeDecimalProps(
      {
        payableDays: new Prisma.Decimal('0.00'),
        lopDays: null as Prisma.Decimal | null,
        paidHours: new Prisma.Decimal('0'),
        overtimeHours: null as Prisma.Decimal | null,
      },
      ['payableDays', 'lopDays', 'paidHours', 'overtimeHours'],
      4,
    );
    expect(row.payableDays).toBe(0);
    expect(row.lopDays).toBeNull();
    expect(row.paidHours).toBe(0);
    expect(row.overtimeHours).toBeNull();

    const interceptor = new DecimalNumberInterceptor();
    const ctx = {} as ExecutionContext;
    const handler: CallHandler = {
      handle: () =>
        of({
          payableUnits: new Prisma.Decimal('0.0000'),
          totalHours: null,
          deltaPayableDays: new Prisma.Decimal('-0.2500'),
          leaveBalance: {
            allocated: new Prisma.Decimal('10.0000'),
            used: new Prisma.Decimal('0.7500'),
          },
        }),
    };
    const out: any = await lastValueFrom(interceptor.intercept(ctx, handler));
    expect(out.payableUnits).toBe(0);
    expect(out.totalHours).toBeNull();
    expect(out.deltaPayableDays).toBe(-0.25);
    expect(out.leaveBalance).toEqual({ allocated: 10, used: 0.75 });
  });

  it('DP-09, DP-10 & DP-11: supports upper bounds, rejects negative/invalid inputs cleanly, and follows HALF_UP boundaries', () => {
    // Upper bound values representable cleanly in Decimal(10,4) & Decimal(8,4)
    expect(decToNum('9999.9999', 4)).toBe(9999.9999);
    expect(decToNum('999999.9999', 4)).toBe(999999.9999);

    // Invalid decimal string throws cleanly rather than silent corruption
    expect(() => new Prisma.Decimal('NOT_A_NUMBER')).toThrow();

    // DTO rejects negative source values & out-of-range payroll days
    const badLeave = plainToInstance(CreateLeaveRequestDto, {
      startDate: '2026-11-01',
      endDate: '2026-11-01',
      leaveType: 'CASUAL',
      totalDays: -0.5,
    });
    expect(validateSync(badLeave).length).toBeGreaterThan(0);

    const badCompOff = plainToInstance(CreateWorkforceRequestDto, {
      requestType: 'OVERTIME',
      compOffDays: -0.5,
    });
    expect(validateSync(badCompOff).length).toBeGreaterThan(0);

    const badPayrollInput = plainToInstance(PayrollInputItemDto, {
      employeeId: 'e1',
      payableDays: 35,
    });
    expect(validateSync(badPayrollInput).length).toBeGreaterThan(0);

    // Rounding boundaries (HALF_UP)
    expect(roundDec('1.12344', 4).toString()).toBe('1.1234');
    expect(roundDec('1.12345', 4).toString()).toBe('1.1235');
    expect(roundDec('19.124', 2).toString()).toBe('19.12');
    expect(roundDec('19.125', 2).toString()).toBe('19.13');
    expect(calculateProratedQuota({ annualQuotaDays: 10, joinDate: new Date('2026-07-01T00:00:00Z'), year: 2026, prorateOnJoin: true })).toBe(5);
    expect(calculateExpectedAccrualYtd({ annualQuotaDays: 12, accrualFrequency: 'QUARTERLY', monthIndex1To12: 6, year: 2026, prorateOnJoin: false })).toBe(6);
  });

  it('prevents premature per-day 2dp rounding in payroll attendance loops (0.125 + 0.125 = 0.25 exact, not 0.26)', async () => {
    const mockPrisma: any = {
      hrmsPayrollRun: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'run-1',
            workspaceId: 'ws-1',
            periodKey: '2026-11',
            periodStart: new Date('2026-11-01T00:00:00Z'),
            periodEnd: new Date('2026-11-30T23:59:59.999Z'),
            status: 'DRAFT',
            runType: 'REGULAR',
            employeeCount: 1,
          })
          .mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'run-1', runNumber: 'PR-1', ...data })),
      },
      hrmsPayrollRunItem: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}), update: jest.fn().mockResolvedValue({}) },
      hrmsAttendancePeriodSnapshot: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftDefinitionVersion: { findMany: jest.fn().mockResolvedValue([]) },
      attendancePolicyException: { findMany: jest.fn().mockResolvedValue([]) },
      workspace: { findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }) },
      hrmsPayrollSettings: {
        findUnique: jest.fn().mockResolvedValue({
          workspaceId: 'ws-1',
          lopDayBasis: 'CALENDAR_DAYS',
          standardWorkingDays: 26,
          standardDailyHours: 8,
          roundingMode: 'TWO_DECIMALS',
          statutoryEnabled: false,
        }),
      },
      hrmsAttendancePeriod: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      hrmsLoanAdvance: { findMany: jest.fn().mockResolvedValue([]) },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'emp-1',
            employeeCode: 'E-1',
            fullName: 'Decimal Worker',
            status: 'ACTIVE',
            joiningDate: new Date('2025-01-01T00:00:00Z'),
            exitDate: null,
            departmentId: null,
            branchId: null,
            designationId: null,
            branch: null,
            compensations: [
              {
                id: 'comp-1',
                wageType: 'MONTHLY',
                annualCtc: 360000,
                monthlyGross: 30000,
                hourlyRate: null,
                dailyRate: null,
                overtimeHourlyMultiplier: 1.5,
                componentsEncrypted: 'enc',
                statutoryConfig: {},
                taxRegime: 'NEW',
              },
            ],
            leaveBalances: [],
          },
        ]),
      },
      attendanceRecord: {
        findMany: jest.fn().mockImplementation(async () => {
          const rows: any[] = [];
          for (let d = 1; d <= 30; d++) {
            const dk = `2026-11-${String(d).padStart(2, '0')}`;
            // Two days have 1h hourly paid leave + 7h absent -> 0.125 payableUnits (0.875 LOP) OR 0.875 payableUnits (0.125 LOP)
            // 0.875 on Day 1 + Day 2 -> exact sum = 1.75 (0.25 LOP total), NOT 0.13 + 0.13 = 0.26 LOP!
            const isFractionDay = d === 2 || d === 3;
            rows.push({
              id: `att-${d}`,
              employeeId: 'emp-1',
              date: new Date(`${dk}T00:00:00Z`),
              status: 'PRESENT',
              payableUnits: isFractionDay ? new Prisma.Decimal('0.8750') : new Prisma.Decimal('1.0000'),
              paidLeaveMinutes: isFractionDay ? 60 : 0,
              unpaidLeaveMinutes: 0,
              workMinutes: isFractionDay ? 360 : 480,
              overtimeMinutes: 0,
              approvedOvertimeMinutes: 0,
              discrepancyStatus: 'NONE',
              isHoliday: false,
              isWeeklyOff: false,
              shiftId: null,
              shift: null,
            });
          }
          return rows;
        }),
      },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsPayrollInput: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsPayrollAdjustment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsPayrollRetroAdjustment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsExpenseClaim: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsPayrollArrear: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsLoanRepayment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsEmployeeBenefitEnrollment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftDefinition: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      hrmsShiftAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftRosterEntry: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsWorkforceRequest: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsWorkforcePolicy: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsLeavePolicy: { findMany: jest.fn().mockResolvedValue([]) },
      attendancePolicy: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceAttendanceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(async (fn: any) => fn(mockPrisma)),
    };

    const access: any = {
      assertPayrollAccess: jest.fn().mockResolvedValue({
        state: { features: { attendanceModuleSubscribed: true } },
      }),
    };
    const statutory: any = {
      resolveEffectiveStatutoryRules: jest.fn().mockResolvedValue({
        settings: await mockPrisma.hrmsPayrollSettings.findUnique(),
        rules: {},
        snapshot: {},
      }),
    };
    const compensation: any = {
      openCompensationComponents: jest.fn().mockReturnValue([
        {
          code: 'BASIC',
          name: 'Basic',
          componentType: 'EARNING',
          subCategory: 'BASIC',
          payNature: 'FIXED',
          calcMethod: 'FIXED_AMOUNT',
          value: 30000,
          isTaxable: true,
          isPfWageEligible: false,
          isEsiWageEligible: false,
          isPtWageEligible: false,
          isProratedOnLop: true,
          includeInCtc: true,
          includeInGross: true,
          includeInNet: true,
          showOnPayslip: true,
        },
      ]),
    };

    mockPrisma.hrmsPayrollRun.findMany = jest.fn().mockResolvedValue([]);
    const svc = new HrmsPayrollRunsService(
      mockPrisma,
      access,
      { log: jest.fn().mockResolvedValue(undefined) } as any,
      { seal: jest.fn().mockReturnValue('sealed'), open: jest.fn() } as any,
      statutory,
      compensation,
    );
    jest.spyOn(svc, 'getRunDetail').mockImplementation(async () => ({ ok: true }) as any);

    await svc.calculateRun('actor-1', 'ws-1', 'run-1');

    const createdItem = mockPrisma.hrmsPayrollRunItem.create.mock.calls[0][0].data;
    expect(createdItem.payableDays.toFixed(2)).toBe('29.75');
    expect(createdItem.lopDays.toFixed(2)).toBe('0.25'); // 0.125 + 0.125 exact (previously 0.26!)
    expect(createdItem.paidLeaveDays.toFixed(2)).toBe('0.25'); // 0.125 + 0.125 exact (previously 0.26!)
    expect(createdItem.grossPay.toFixed(2)).toBe('29750.00');
  });

  it('reconciles Section 15 mandatory monthly fixture (18*1.00 + 2*0.50 + 1*0.25 + 0.75 = 20.00) & calendar summary 4dp', () => {
    const cells = [
      ...Array.from({ length: 18 }, (_, i) => {
        const dk = `2026-11-${String(i + 1).padStart(2, '0')}`;
        return deriveCalendarDayCell({
          employee: baseCalendarEmp,
          dateKey: dk,
          todayKey: '2026-11-30',
          timezone: 'UTC',
          record: { id: `full-${i}`, status: 'PRESENT', payableUnits: new Prisma.Decimal('1.0000'), workMinutes: 480 },
          schedule: makeSched(dk),
        });
      }),
      ...Array.from({ length: 2 }, (_, i) => {
        const dk = `2026-11-${String(19 + i).padStart(2, '0')}`;
        return deriveCalendarDayCell({
          employee: baseCalendarEmp,
          dateKey: dk,
          todayKey: '2026-11-30',
          timezone: 'UTC',
          record: { id: `half-${i}`, status: 'HALF_DAY', payableUnits: new Prisma.Decimal('0.5000'), workMinutes: 240 },
          schedule: makeSched(dk),
        });
      }),
      deriveCalendarDayCell({
        employee: baseCalendarEmp,
        dateKey: '2026-11-21',
        todayKey: '2026-11-30',
        timezone: 'UTC',
        record: { id: 'qtr-1', status: 'HALF_DAY', payableUnits: new Prisma.Decimal('0.2500'), workMinutes: 120 },
        schedule: makeSched('2026-11-21'),
      }),
      deriveCalendarDayCell({
        employee: baseCalendarEmp,
        dateKey: '2026-11-22',
        todayKey: '2026-11-30',
        timezone: 'UTC',
        record: { id: 'lv-75', status: 'ON_LEAVE', payableUnits: new Prisma.Decimal('0.7500'), workMinutes: 0, paidLeaveMinutes: 360 },
        schedule: makeSched('2026-11-22'),
      }),
    ];

    const summary = summarizeEmployeeCalendarPeriod(cells, '2026-11-01', '2026-11-22');
    expect(summary.payableUnits).toBe(20);

    const unified = computeUnifiedPayableAndLop({
      lopDayBasis: 'CALENDAR_DAYS',
      calendarDaysInPeriod: 22,
      activeDaysInPeriod: 22,
      scheduledWorkingDays: 22,
      standardWorkingDays: 22,
      rawCalendarPayableDays: summary.payableUnits,
      rawLopDays: 2,
    });
    expect(unified.payableDays).toBe(20);
    expect(unified.lopDays).toBe(2);

    const payroll = calculatePayrollItem({
      wageType: 'MONTHLY',
      annualCtc: 264000,
      monthlyGrossTarget: 22000,
      lopDayBasis: 'CALENDAR_DAYS',
      roundingMode: 'TWO_DECIMALS',
      calendarDays: 22,
      workingDays: 22,
      payableDays: unified.payableDays,
      lopDays: unified.lopDays,
      statutoryEnabled: false,
      calendarMonth: 11,
      empStatutory: { taxRegime: 'NEW' },
      components: [
        {
          code: 'BASIC',
          name: 'Basic',
          componentType: 'EARNING',
          subCategory: 'BASIC',
          payNature: 'FIXED',
          calcMethod: 'FIXED_AMOUNT',
          value: 22000,
          isTaxable: true,
          isPfWageEligible: false,
          isEsiWageEligible: false,
          isPtWageEligible: false,
          isProratedOnLop: true,
          includeInCtc: true,
          includeInGross: true,
          includeInNet: true,
          showOnPayslip: true,
        },
      ],
    });
    expect(toMoneyString(payroll.grossPay)).toBe('20000.00');

    const rec = reconcileEmployeePeriodIndependently({
      employeeId: 'emp-1',
      employeeLabel: 'Monthly Fixture',
      periodKey: '2026-11',
      attendanceRecords: cells.map((c, idx) => ({
        id: `r-${idx}`,
        dateKey: c.dateKey,
        status: c.primaryStatus,
        payableUnits: c.payroll.payableUnits,
      })),
      expectedDailyUnitsByRecordId: Object.fromEntries(cells.map((c, idx) => [`r-${idx}`, c.payroll.payableUnits])),
      monthlySummaryPayableUnits: summary.payableUnits,
      periodSnapshotPayableDays: unified.payableDays,
    });
    expect(rec.reconciled).toBe(true);
    expect(rec.expectedTotalUnits).toBe(20);
    expect(rec.actualTotalUnits).toBe(20);
    expect(rec.difference).toBe(0);
  });

  it('reconciles Section 16 overnight month boundary (Nov 30 22:00 -> Dec 1 06:00 stays in 2026-11)', () => {
    const nightShift: ResolvedShiftConfig = {
      ...baseShift,
      id: 'night-1',
      code: 'NIGHT',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 0,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
    };

    const inTs = new Date('2026-11-30T22:00:00Z');
    const outTs = new Date('2026-12-01T06:00:00Z');
    expect(resolveOperationalDateKey(inTs, 'UTC', nightShift)).toBe('2026-11-30');
    expect(resolveOperationalDateKey(outTs, 'UTC', nightShift)).toBe('2026-11-30');

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-11-30',
      timeZone: 'UTC',
      now: outTs,
      rawCheckInAt: inTs,
      rawCheckOutAt: outTs,
      shift: nightShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    expect(outcome.workMinutes).toBe(480);
    expect(outcome.payableUnits).toBe(1);

    const acc = new Map<string, any>();
    addToAttendanceSummary(acc, {
      employeeId: 'e-night',
      date: new Date('2026-11-30T00:00:00Z'),
      status: outcome.status,
      payableUnits: outcome.payableUnits,
      workMinutes: outcome.workMinutes,
    });
    expect(acc.get('e-night|2026-11')?.payableUnits).toBe(1);
    expect(acc.get('e-night|2026-12')).toBeUndefined();
  });

  it('preserves exact retro deltas at scale 4 (0.125 and 19.75-19.50=0.25) and shift allowances in Decimal', async () => {
    const mockRetroUpsert = jest.fn().mockResolvedValue({});
    const mockPrisma: any = {
      employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', workspaceId: 'ws-1', userId: 'u-1', workMode: 'ON_SITE' }) },
      attendanceRecord: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'att-locked',
          employeeId: 'emp-1',
          date: new Date('2026-10-10T00:00:00Z'),
          status: 'HALF_DAY',
          payableUnits: new Prisma.Decimal('0.5000'),
          approvedOvertimeMinutes: 0,
          payrollLockedAt: new Date('2026-10-31T00:00:00Z'),
          calculationVersion: 1,
        }),
      },
      attendanceSession: { findMany: jest.fn().mockResolvedValue([]) },
      attendancePunchEvent: { findMany: jest.fn().mockResolvedValue([]) },
      attendancePolicy: { findMany: jest.fn().mockResolvedValue([]) },
      attendancePolicyException: { findMany: jest.fn().mockResolvedValue([]) },
      workspaceAttendanceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      hrmsHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftDefinition: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsShiftRosterEntry: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsWorkforceRequest: { findMany: jest.fn().mockResolvedValue([]) },
      hrmsAttendancePeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'p-1', status: 'LOCKED', periodKey: '2026-10' }) },
      hrmsPayrollSettings: { findUnique: jest.fn().mockResolvedValue({ overtimePayWithCompOffAllowed: false }) },
      hrmsPayrollRun: { findFirst: jest.fn().mockResolvedValue(null) },
      hrmsPayrollRetroAdjustment: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: mockRetroUpsert,
      },
      hrmsEmployeeCompensation: { findFirst: jest.fn().mockResolvedValue(null) },
      locationAttendanceStamp: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    const svc = new AttendanceReconciliationService(mockPrisma);
    // Simulate 5 hours worked on an 8h (480m) shift -> 300/480 = 0.625 payableUnits -> delta = 0.125 (scale 4!)
    jest.spyOn(svc as any, 'computeDayCalculation').mockResolvedValue({
      db: mockPrisma,
      existing: await mockPrisma.attendanceRecord.findUnique(),
      lockedPeriod: { id: 'p-1', periodKey: '2026-10' },
      calc: {
        status: 'HALF_DAY',
        workMode: 'ON_SITE',
        checkInAt: new Date('2026-10-10T09:00:00Z'),
        checkOutAt: new Date('2026-10-10T14:00:00Z'),
        workMinutes: 300,
        expectedMinutes: 480,
        breakMinutes: 0,
        paidBreakMinutes: 0,
        unpaidBreakMinutes: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        undertimeMinutes: 180,
        overtimeMinutes: 0,
        rawOvertimeMinutes: 0,
        approvedOvertimeMinutes: 0,
        paidLeaveMinutes: 0,
        unpaidLeaveMinutes: 0,
        payableUnits: 0.625,
        isHoliday: false,
        isWeeklyOff: false,
        isWfh: false,
        isOnDuty: false,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
        calculationMeta: {},
      },
    });

    await svc.recalculateEmployeeDay('ws-1', 'emp-1', '2026-10-10', { actorId: 'mgr-1', reason: 'Fix punch' });
    const retroCreated = mockRetroUpsert.mock.calls[0][0].create;
    expect(retroCreated.deltaPayableDays).toBe(0.125); // Previously truncated to 0.13!
    expect(retroCreated.deltaLopDays).toBe(-0.125);

    // Exact shift allowance Decimal math
    const allowRes = computeShiftAndWorkAllowances({
      shiftsById: new Map([
        [
          's1',
          {
            id: 's1',
            code: 'S1',
            name: 'Prorated Shift',
            shiftAllowanceAmount: 100.1,
            shiftAllowanceMode: 'PER_DAY',
          },
        ],
      ]),
      records: [
        { shiftId: 's1', status: 'PRESENT', workMinutes: 480 },
        { shiftId: 's1', status: 'HALF_DAY', workMinutes: 240 },
      ],
      activeDaysInPeriod: 30,
      totalCalendarDaysInPeriod: 30,
    });
    expect(allowRes.shiftAllowanceAmount).toBe(150.15); // 1.5 * 100.10 = 150.15 exact
    expect(resolveLeaveDurationUnits({ durationMode: 'HOURLY', totalHours: 1, standardDailyHours: 8 })).toBe(0.125);
    expect(D('19.75').minus(D('19.50')).toString()).toBe('0.25');
  });

  it('supports bounded restartable cursor backfill and blocks stale concurrent overwrite (MIG-06, MIG-07, MIG-09)', async () => {
    const store = new Map<string, { payableUnits: Prisma.Decimal; updatedAt: Date }>();
    const baseTime = new Date('2026-12-01T10:00:00Z');
    store.set('e2|2026-10', { payableUnits: new Prisma.Decimal('99.0000'), updatedAt: new Date('2026-12-01T12:00:00Z') });

    const records = [
      { id: '1', employeeId: 'e1', userId: 'u1', date: new Date('2026-10-01T00:00:00Z'), payableUnits: '1.0000', updatedAt: baseTime },
      { id: '2', employeeId: 'e1', userId: 'u1', date: new Date('2026-10-02T00:00:00Z'), payableUnits: '0.1250', updatedAt: baseTime },
      { id: '3', employeeId: 'e2', userId: 'u2', date: new Date('2026-10-01T00:00:00Z'), payableUnits: '1.0000', updatedAt: baseTime },
      { id: '4', employeeId: 'e3', userId: 'u3', date: new Date('2026-09-01T00:00:00Z'), payableUnits: '0.5000', updatedAt: baseTime }, // locked month
      { id: '5', employeeId: 'e3', userId: 'u3', date: new Date('2026-10-01T00:00:00Z'), payableUnits: '0.7500', updatedAt: baseTime },
    ];

    let simulateConcurrentWriteOnE2 = true;
    const writeSummaryIfUnchanged = async (
      empId: string,
      _userId: string | null,
      month: string,
      units: Prisma.Decimal,
      expectedPriorUpdatedAt: Date | null,
    ): Promise<'UPDATED' | 'SKIPPED_CONCURRENT'> => {
      const k = `${empId}|${month}`;
      if (empId === 'e2' && simulateConcurrentWriteOnE2) {
        // Simulate newer live write finishing between read and backfill write
        store.set(k, { payableUnits: new Prisma.Decimal('5.5000'), updatedAt: new Date('2026-12-01T13:00:00Z') });
        simulateConcurrentWriteOnE2 = false;
      }
      const cur = store.get(k);
      if (cur && expectedPriorUpdatedAt && cur.updatedAt.getTime() !== expectedPriorUpdatedAt.getTime()) {
        return 'SKIPPED_CONCURRENT';
      }
      store.set(k, { payableUnits: units, updatedAt: new Date('2026-12-01T12:30:00Z') });
      return 'UPDATED';
    };

    // Batch 1 (bounded batchSize=1 -> simulate interruption after 1 key!)
    const pass1 = await runBoundedMonthlySummaryReconciliationBatch({
      records,
      batchSize: 1,
      maxBatches: 1,
      lockedMonths: new Set(['2026-09']),
      getExistingSummary: async (empId, month) => store.get(`${empId}|${month}`) ?? null,
      writeSummaryIfUnchanged,
    });
    expect(pass1.processedKeys).toBe(1);
    expect(pass1.completed).toBe(false);
    expect(store.get('e1|2026-10')?.payableUnits.toFixed(4)).toBe('1.1250');

    // Resume from lastCursorKey
    const pass2 = await runBoundedMonthlySummaryReconciliationBatch({
      records,
      batchSize: 2,
      cursorKey: pass1.lastCursorKey,
      lockedMonths: new Set(['2026-09']),
      getExistingSummary: async (empId, month) => store.get(`${empId}|${month}`) ?? null,
      writeSummaryIfUnchanged,
    });
    expect(pass2.completed).toBe(true);
    expect(pass2.skippedConcurrentRows).toBe(1); // e2 concurrent write preserved!
    expect(pass2.skippedLockedRows).toBe(1); // 2026-09 locked month skipped!
    expect(store.get('e2|2026-10')?.payableUnits.toFixed(4)).toBe('5.5000');
    expect(store.get('e3|2026-10')?.payableUnits.toFixed(4)).toBe('0.7500');
    expect(store.get('e3|2026-09')).toBeUndefined();
  });
});
