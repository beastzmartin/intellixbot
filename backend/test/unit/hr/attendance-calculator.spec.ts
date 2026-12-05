import {
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  resolveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../../../src/modules/hr/domain/attendance-calculator';

describe('AttendanceCalculator (Authoritative Engine)', () => {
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
    timezone: 'Asia/Kolkata',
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

  it('resolves policy precedence EMPLOYEE > TEAM > DEPARTMENT > BRANCH > WORKSPACE', () => {
    const resolved = resolveAttendancePolicy({
      employee: { id: 'e1', departmentId: 'd1', branchId: 'b1', teamId: 't1' },
      policies: [
        {
          id: 'p-ws',
          code: 'ATT-WS',
          version: 1,
          category: 'ATTENDANCE',
          scopeType: 'WORKSPACE',
          status: 'ACTIVE',
          effectiveFrom: '2026-01-01',
          rules: { graceMinutes: 10, geofenceEnforcement: 'WARN' },
        },
        {
          id: 'p-dept',
          code: 'ATT-DEPT',
          version: 2,
          category: 'ATTENDANCE',
          scopeType: 'DEPARTMENT',
          scopeTargetId: 'd1',
          status: 'ACTIVE',
          effectiveFrom: '2026-01-01',
          rules: { graceMinutes: 20 },
        },
        {
          id: 'p-emp',
          code: 'ATT-EMP',
          version: 1,
          category: 'ATTENDANCE',
          scopeType: 'EMPLOYEE',
          scopeTargetId: 'e1',
          status: 'ACTIVE',
          effectiveFrom: '2026-01-01',
          rules: { graceMinutes: 30, geofenceEnforcement: 'BLOCK' },
        },
      ],
      referenceDate: new Date('2026-06-15T12:00:00Z'),
    });

    expect(resolved.policyId).toBe('p-emp');
    expect(resolved.graceMinutes).toBe(30);
    expect(resolved.geofenceEnforcement).toBe('BLOCK');
  });

  it('handles overnight shift dateKey resolution & elapsed duration across midnight', () => {
    const nightShift: ResolvedShiftConfig = {
      ...baseShift,
      id: 'shift-night',
      code: 'NIGHT',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      shiftAllowanceAmount: 500,
      shiftAllowanceMode: 'OVERNIGHT_BONUS',
    };

    // 2026-03-10 22:05 IST = 2026-03-10T16:35:00Z
    const checkIn = new Date('2026-03-10T16:35:00Z');
    // 2026-03-11 07:10 IST = 2026-03-11T01:40:00Z (9h 05m total -> -1h break = 485m, +5m OT)
    const checkOut = new Date('2026-03-11T01:40:00Z');

    expect(resolveOperationalDateKey(checkIn, 'Asia/Kolkata', nightShift)).toBe('2026-03-10');
    expect(resolveOperationalDateKey(checkOut, 'Asia/Kolkata', nightShift)).toBe('2026-03-10');

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-03-10',
      timeZone: 'Asia/Kolkata',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      shift: nightShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });

    expect(outcome.status).toBe('PRESENT');
    expect(outcome.lateMinutes).toBe(0);
    expect(outcome.breakMinutes).toBe(60);
    expect(outcome.workMinutes).toBe(485);
    expect(outcome.overtimeMinutes).toBe(5);
    expect(outcome.payableUnits).toBe(1);
  });

  it('computes exact elapsed minutes across US DST spring-forward', () => {
    const nyShift: ResolvedShiftConfig = {
      ...baseShift,
      timezone: 'America/New_York',
      startTime: '00:00',
      endTime: '08:00',
    };
    // 2026-03-08 is US DST spring-forward (2:00 AM -> 3:00 AM)
    const checkIn = new Date('2026-03-08T05:00:00Z'); // 00:00 EST
    const checkOut = new Date('2026-03-08T13:00:00Z'); // 09:00 EDT (8 real hours elapsed)

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-03-08',
      timeZone: 'America/New_York',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      shift: nyShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });

    expect(outcome.workMinutes).toBe(420); // 480 elapsed - 60 break
  });

  it('reconciles half-day FIRST_HALF leave without marking afternoon check-in late', () => {
    // Shift 09:00-18:00 IST -> midpoint 13:30 IST = 08:00 UTC
    const checkIn = new Date('2026-04-06T08:05:00Z'); // 13:35 IST (within 15m grace of 13:30)
    const checkOut = new Date('2026-04-06T12:35:00Z'); // 18:05 IST (4h 30m worked)

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-04-06',
      timeZone: 'Asia/Kolkata',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        { id: 'lv-1', leaveType: 'CASUAL', isPaid: true, durationMode: 'HALF_DAY', halfDaySlot: 'FIRST_HALF' },
      ],
    });

    expect(outcome.status).toBe('HALF_DAY');
    expect(outcome.lateMinutes).toBe(0);
    expect(outcome.paidLeaveMinutes).toBe(240);
    expect(outcome.payableUnits).toBe(1);
    expect(outcome.reconciledLeaveId).toBe('lv-1');
  });

  it('flags LEAVE_PUNCH_CONFLICT when raw punch exists on full-day leave while preserving timestamps', () => {
    const checkIn = new Date('2026-04-07T03:30:00Z');
    const checkOut = new Date('2026-04-07T07:30:00Z');

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-04-07',
      timeZone: 'Asia/Kolkata',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [{ id: 'lv-full', leaveType: 'SICK', isPaid: true, durationMode: 'FULL_DAY' }],
    });

    expect(outcome.status).toBe('ON_LEAVE');
    expect(outcome.discrepancyCode).toBe('LEAVE_PUNCH_CONFLICT');
    expect(outcome.discrepancyStatus).toBe('OPEN');
    expect(outcome.checkInAt).toEqual(checkIn);
    expect(outcome.payableUnits).toBe(1);
  });

  it('detects MISSING_PUNCH after checkout window & GEOFENCE_OUTSIDE from Location stamp', () => {
    const checkIn = new Date('2026-04-08T03:30:00Z');
    const farLater = new Date('2026-04-09T04:00:00Z');

    const missing = calculateAttendanceOutcome({
      dateKey: '2026-04-08',
      timeZone: 'Asia/Kolkata',
      now: farLater,
      rawCheckInAt: checkIn,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    expect(missing.discrepancyCode).toBe('MISSING_PUNCH');
    expect(missing.discrepancyStatus).toBe('OPEN');
    expect(missing.payableUnits).toBe(0);

    const outOfFence = calculateAttendanceOutcome({
      dateKey: '2026-04-08',
      timeZone: 'Asia/Kolkata',
      now: new Date('2026-04-08T12:30:00Z'),
      rawCheckInAt: checkIn,
      rawCheckOutAt: new Date('2026-04-08T12:30:00Z'),
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      locationEvidence: { insidePlace: false, distanceMeters: 950, flags: null },
    });
    expect(outOfFence.discrepancyCode).toBe('GEOFENCE_OUTSIDE');
    expect(outOfFence.discrepancyStatus).toBe('OPEN');
  });

  it('deducts explicit BREAK sessions & counts Holiday work as overtime', () => {
    const checkIn = new Date('2026-04-10T03:30:00Z');
    const bStart = new Date('2026-04-10T07:30:00Z');
    const bEnd = new Date('2026-04-10T08:00:00Z'); // 30m explicit break
    const checkOut = new Date('2026-04-10T11:30:00Z');

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-04-10',
      timeZone: 'Asia/Kolkata',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      sessions: [
        { sessionType: 'WORK', startedAt: checkIn, endedAt: bStart },
        { sessionType: 'BREAK', startedAt: bStart, endedAt: bEnd },
        { sessionType: 'WORK', startedAt: bEnd, endedAt: checkOut },
      ],
      shift: baseShift,
      policy: basePolicy,
      isHoliday: true,
      holidayName: 'Founders Day',
      isWeeklyOff: false,
    });

    expect(outcome.breakMinutes).toBe(30);
    expect(outcome.workMinutes).toBe(450); // 7.5h worked
    expect(outcome.overtimeMinutes).toBe(450); // all holiday work counts toward OT
    expect(outcome.isHoliday).toBe(true);
    expect(outcome.payableUnits).toBe(1);
  });
});
