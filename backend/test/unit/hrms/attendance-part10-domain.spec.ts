import {
  categorizeOvertimeMinutes,
  classifyLeaveAttendanceConflicts,
  computeAttendanceTaskUtilization,
  computeLateDeductionDays,
  computeNightWindowOverlapMinutes,
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  evaluateCompOffLotsFifo,
  evaluatePeriodReadiness,
  resolveLeaveDurationUnits,
} from '../../../src/modules/hrms/domain/hrms-attendance-integration.domain';
import { calculatePayrollItem } from '../../../src/modules/hrms/domain/payroll-calculator';

describe('Attendance 3.0 Part 10 — Pure Domain Integration Engine', () => {
  it('computes night window overlap across midnight in employee timezone without hardcoding 22..06', () => {
    const start = new Date('2026-10-10T16:30:00.000Z'); // 22:00 Asia/Kolkata
    const end = new Date('2026-10-11T01:30:00.000Z'); // 07:00 Asia/Kolkata
    const overlap = computeNightWindowOverlapMinutes({
      windowStart: start,
      windowEnd: end,
      nightWindowStart: '23:00',
      nightWindowEnd: '05:00',
      timeZone: 'Asia/Kolkata',
    });
    expect(overlap).toBe(360);
  });

  it('categorizes overtime minutes without double counting a minute across categories', () => {
    const res = categorizeOvertimeMinutes({
      overtimeMinutes: 120,
      workStart: new Date('2026-10-10T08:30:00.000Z'), // 14:00 IST
      workEnd: new Date('2026-10-10T18:30:00.000Z'), // 00:00 IST (120m OT: 22:00..00:00, 1h inside 23:00..05:00)
      isHoliday: false,
      isWeeklyOff: false,
      nightWindowStart: '23:00',
      nightWindowEnd: '05:00',
      timeZone: 'Asia/Kolkata',
      multipliers: { weekday: 1.5, weekend: 2.0, holiday: 2.5, night: 2.0 },
    });
    expect(res.category).toBe('MIXED');
    expect(res.nightMinutes).toBe(60);
    expect(res.weekdayMinutes).toBe(60);
    expect(res.weekdayMinutes + res.nightMinutes + res.weekendMinutes + res.holidayMinutes).toBe(120);
  });

  it('resolves hourly leave units dynamically from shift/standard daily hours instead of hardcoded / 8', () => {
    expect(
      resolveLeaveDurationUnits({
        durationMode: 'HOURLY',
        totalHours: 3,
        shiftMinWorkMinutes: 360, // 6h part-time shift -> 0.5 day
        standardDailyHours: 8,
      }),
    ).toBe(0.5);

    expect(
      resolveLeaveDurationUnits({
        durationMode: 'HOURLY',
        startTime: '10:00',
        endTime: '12:00',
        shiftMinWorkMinutes: 480,
      }),
    ).toBe(0.25);
  });

  it('evaluates FIFO comp-off lots accurately across consumed debits and expiries', () => {
    const asOf = new Date('2026-10-20T00:00:00.000Z');
    const summary = evaluateCompOffLotsFifo({
      asOfDate: asOf,
      entries: [
        {
          id: 'lot-expired',
          entryType: 'COMP_OFF_CREDIT',
          deltaDays: 1,
          effectiveDate: new Date('2026-07-01T00:00:00.000Z'),
          expiresAt: new Date('2026-09-30T00:00:00.000Z'),
        },
        {
          id: 'lot-soon',
          entryType: 'COMP_OFF_CREDIT',
          deltaDays: 1,
          effectiveDate: new Date('2026-08-01T00:00:00.000Z'),
          expiresAt: new Date('2026-10-30T00:00:00.000Z'),
        },
        {
          id: 'lot-later',
          entryType: 'COMP_OFF_CREDIT',
          deltaDays: 1,
          effectiveDate: new Date('2026-09-01T00:00:00.000Z'),
          expiresAt: new Date('2026-12-01T00:00:00.000Z'),
        },
        {
          id: 'debit-1',
          entryType: 'DEBIT_FINAL',
          deltaDays: -1.5,
          effectiveDate: new Date('2026-10-05T00:00:00.000Z'),
        },
      ],
    });
    expect(summary.activeDays).toBe(1.5);
    expect(summary.expiredUnprocessedDays).toBe(0);
    expect(summary.nextExpiryDate).toBe('2026-10-30T00:00:00.000Z');
    expect(summary.nextExpiringDays).toBe(0.5);
  });

  it('computes itemized shift/night/weekend/holiday/field allowances with PER_MONTH proration', () => {
    const shiftsById = new Map([
      [
        's1',
        {
          id: 's1',
          code: 'NS-1',
          name: 'Night Support',
          isOvernight: true,
          shiftAllowanceAmount: 3000,
          shiftAllowanceMode: 'PER_MONTH',
          nightAllowanceAmount: 200,
          weekendAllowanceAmount: 500,
          holidayAllowanceAmount: 800,
          fieldAllowanceAmount: 350,
        },
      ],
    ]);
    const res = computeShiftAndWorkAllowances({
      shiftsById,
      activeDaysInPeriod: 15,
      totalCalendarDaysInPeriod: 30,
      records: [
        { shiftId: 's1', status: 'PRESENT', workMinutes: 480, nightWorkMinutes: 300, workMode: 'FIELD', fieldWorkMinutes: 120 },
        { shiftId: 's1', status: 'WEEKLY_OFF', workMinutes: 300, isWeeklyOff: true, nightWorkMinutes: 0 },
        { shiftId: 's1', status: 'HOLIDAY', workMinutes: 360, isHoliday: true, nightWorkMinutes: 120 },
      ],
    });
    expect(res.shiftAllowanceAmount).toBe(1500); // prorated 15/30 of 3000
    expect(res.nightAllowanceAmount).toBe(400); // 2 night days * 200
    expect(res.weekendAllowanceAmount).toBe(500);
    expect(res.holidayAllowanceAmount).toBe(800);
    expect(res.fieldAllowanceAmount).toBe(350);
    expect(res.totalAllowances).toBe(3550);
    expect(res.explanations.length).toBeGreaterThanOrEqual(5);
  });

  it('detects full-day, half-day, and hourly leave punch collisions plus WFH/OT conflicts', () => {
    const conflicts = classifyLeaveAttendanceConflicts({
      employeeId: 'e1',
      timeZone: 'UTC',
      shiftStartTime: '09:00',
      shiftEndTime: '18:00',
      leaves: [
        {
          id: 'l-half',
          leaveType: 'CL',
          status: 'APPROVED',
          durationMode: 'HALF_DAY',
          halfDaySlot: 'FIRST_HALF',
          startDate: new Date('2026-10-05T00:00:00.000Z'),
          endDate: new Date('2026-10-05T00:00:00.000Z'),
        },
        {
          id: 'l-hr',
          leaveType: 'SL',
          status: 'APPROVED',
          durationMode: 'HOURLY',
          startTime: '14:00',
          endTime: '16:00',
          startDate: new Date('2026-10-06T00:00:00.000Z'),
          endDate: new Date('2026-10-06T00:00:00.000Z'),
        },
      ],
      records: [
        {
          id: 'a1',
          date: new Date('2026-10-05T00:00:00.000Z'),
          status: 'HALF_DAY',
          checkInAt: new Date('2026-10-05T10:00:00.000Z'),
          checkOutAt: new Date('2026-10-05T17:00:00.000Z'),
          workMinutes: 420,
        },
        {
          id: 'a2',
          date: new Date('2026-10-06T00:00:00.000Z'),
          status: 'PRESENT',
          checkInAt: new Date('2026-10-06T09:00:00.000Z'),
          checkOutAt: new Date('2026-10-06T18:00:00.000Z'),
          workMinutes: 480,
        },
      ],
    });
    expect(conflicts.some((c) => c.code === 'PUNCH_DURING_HALF_DAY_LEAVE')).toBe(true);
    expect(conflicts.some((c) => c.code === 'PUNCH_DURING_HOURLY_LEAVE')).toBe(true);
  });

  it('unifies late deduction and WORKING_DAYS proration consistently into payroll-calculator earnings', () => {
    const lateRes = computeLateDeductionDays({
      records: [
        { lateMinutes: 20, discrepancyStatus: 'NONE' },
        { lateMinutes: 25, discrepancyStatus: 'NONE' },
        { lateMinutes: 30, discrepancyStatus: 'NONE' },
        { lateMinutes: 20, discrepancyStatus: 'WAIVED' },
      ],
      lateDeduction: { enabled: true, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 0 },
    });
    expect(lateRes.qualifyingLateCount).toBe(3);
    expect(lateRes.lateDeductionDays).toBe(0.5);

    const unified = computeUnifiedPayableAndLop({
      lopDayBasis: 'WORKING_DAYS',
      calendarDaysInPeriod: 31,
      activeDaysInPeriod: 31,
      scheduledWorkingDays: 22,
      standardWorkingDays: 26,
      rawCalendarPayableDays: 30,
      rawLopDays: 1,
      lateDeductionDays: lateRes.lateDeductionDays,
      workedOnScheduledDays: 20,
      paidLeaveDays: 1,
    });
    expect(unified.basisDays).toBe(22);
    expect(unified.payableDays).toBe(20.5);
    expect(unified.lopDays).toBe(1.5);

    const payroll = calculatePayrollItem({
      wageType: 'MONTHLY',
      annualCtc: 1200000,
      monthlyGrossTarget: 66000,
      lopDayBasis: 'WORKING_DAYS',
      roundingMode: 'TWO_DECIMALS',
      calendarDays: 31,
      workingDays: 22,
      payableDays: unified.payableDays,
      lopDays: unified.lopDays,
      weekdayOvertimeHours: 2,
      weekendOvertimeHours: 1,
      shiftAllowanceAmount: 500,
      fieldAllowanceAmount: 350,
      overtimeHourlyMultiplier: 1.5,
      weekendOvertimeMultiplier: 2.0,
      components: [
        {
          code: 'BASIC',
          name: 'Basic Pay',
          componentType: 'EARNING',
          subCategory: 'BASIC',
          payNature: 'FIXED',
          calcMethod: 'FIXED_AMOUNT',
          value: 66000,
          isTaxable: true,
          isPfWageEligible: true,
          isEsiWageEligible: true,
          isPtWageEligible: true,
          isProratedOnLop: true,
          includeInCtc: true,
          includeInGross: true,
          includeInNet: true,
          showOnPayslip: true,
        },
      ],
      statutoryEnabled: false,
      calendarMonth: 10,
      empStatutory: {},
    });
    expect(Number(payroll.reconciliationDiff)).toBe(0);
    expect(payroll.earningsLines.some((l) => l.code === 'OVERTIME_WEEKDAY')).toBe(true);
    expect(payroll.earningsLines.some((l) => l.code === 'OVERTIME_WEEKEND')).toBe(true);
    expect(payroll.earningsLines.some((l) => l.code === 'FIELD_ALLOWANCE')).toBe(true);
  });

  it('keeps Attendance vs Task TimeEntry utilization strictly advisory without altering payroll', () => {
    const util = computeAttendanceTaskUtilization({
      employees: [{ id: 'e1', userId: 'u1', employeeCode: 'E01', fullName: 'Asha' }],
      attendanceRecords: [{ employeeId: 'e1', workMinutes: 480, approvedOvertimeMinutes: 0, expectedMinutes: 480 }],
      timeEntries: [
        {
          userId: 'u1',
          durationSeconds: 36000,
          isBillable: true,
          task: { id: 't1', title: 'Audit', projectId: 'p1', project: { id: 'p1', name: 'Core' } },
        },
      ],
    });
    expect(util.payrollImpact).toBe('NONE');
    expect(util.rows[0].utilizationPct).toBe(125);
    expect(util.rows[0].anomalyFlag).toBe('LOGGED_EXCEEDS_ATTENDED');
  });

  it('computes readiness score and closing checklist from blockers and warnings', () => {
    const ready = evaluatePeriodReadiness({
      periodKey: '2026-10',
      attendanceModuleSubscribed: true,
      openDiscrepancyCount: 0,
      missingPunchCount: 0,
      leaveConflictBlockingCount: 0,
      leaveConflictWarningCount: 1,
      pendingLeaveCount: 0,
      pendingWorkforceRequestCount: 0,
      pendingVerificationReviewCount: 0,
      pendingOvertimeApprovalCount: 0,
      compOffInconsistencyCount: 0,
      employeesWithoutCompCount: 0,
      unverifiedStatutoryCount: 0,
      pendingRetroCount: 2,
    });
    expect(ready.canCloseSafely).toBe(true);
    expect(ready.readinessScore).toBe(98);
    expect(ready.checklist).toHaveLength(5);
  });
});
