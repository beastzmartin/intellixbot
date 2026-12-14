import {
  calculateAttendanceOutcome,
  deriveAttendanceLiveState,
  EffectiveAttendancePolicy,
  resolveAssignedShiftAssignment,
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

  it('prevents break double-counting on overlapping WORK+BREAK sessions and credits paid vs unpaid breaks + undertime', () => {
    const checkIn = new Date('2026-04-13T03:30:00Z'); // 09:00 IST
    const bStart = new Date('2026-04-13T07:30:00Z'); // 13:00 IST
    const bEnd = new Date('2026-04-13T08:30:00Z'); // 14:00 IST (60m overlapping break)
    const checkOut = new Date('2026-04-13T12:00:00Z'); // 17:30 IST (510m total span, expected 480m)

    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-04-13',
      timeZone: 'Asia/Kolkata',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      sessions: [
        // Overlapping WORK covering entire shift while BREAK also runs inside it
        { sessionType: 'WORK', startedAt: checkIn, endedAt: checkOut },
        { sessionType: 'BREAK', startedAt: bStart, endedAt: bEnd },
      ],
      shift: { ...baseShift, paidBreakMinutes: 15 },
      policy: { ...basePolicy, paidBreakMinutes: 15 },
      isHoliday: false,
      isWeeklyOff: false,
    });

    // 510m span - 60m break = 450m net excluding break + 15m paid break = 465m payable work!
    // Unpaid break = 45m, Expected = 480m, Undertime = 15m!
    expect(outcome.breakMinutes).toBe(60);
    expect(outcome.paidBreakMinutes).toBe(15);
    expect(outcome.unpaidBreakMinutes).toBe(45);
    expect(outcome.workMinutes).toBe(465);
    expect(outcome.expectedMinutes).toBe(480);
    expect(outcome.undertimeMinutes).toBe(15);
  });

  it('resolves Attendance 2.0 method modes and offline rules from workspace + scoped policy overrides', () => {
    const resolved = resolveAttendancePolicy({
      employee: { id: 'e1', branchId: 'b1' },
      policies: [
        {
          id: 'p-branch',
          code: 'BR-QR',
          version: 2,
          category: 'ATTENDANCE',
          scopeType: 'BRANCH',
          scopeTargetId: 'b1',
          status: 'ACTIVE',
          effectiveFrom: '2026-01-01',
          rules: {
            qrVerificationMode: 'REQUIRED_ON_SITE',
            selfieVerificationMode: 'REQUIRED_ON_SITE',
            gpsMode: 'REQUIRED_ALL',
            allowOfflineCheckIn: false,
            offlineMaxAgeHours: 24,
            paidBreakMinutes: 20,
          },
        },
      ],
      referenceDate: new Date('2026-06-15T12:00:00Z'),
    });

    expect(resolved.qrVerificationMode).toBe('REQUIRED_ON_SITE');
    expect(resolved.selfieVerificationMode).toBe('REQUIRED_ON_SITE');
    expect(resolved.gpsMode).toBe('REQUIRED_ALL');
    expect(resolved.allowOfflineCheckIn).toBe(false);
    expect(resolved.offlineMaxAgeHours).toBe(24);
    expect(resolved.paidBreakMinutes).toBe(20);
  });

  it('evaluates deterministic rotational shift cycles and ON_DUTY + approved overtime tracking', () => {
    const rotA = {
      id: 'asg-a',
      scopeType: 'DEPARTMENT',
      departmentId: 'dept-1',
      rotationGroup: 'ROT-1',
      rotationCycleDays: 7,
      rotationOrder: 0,
      effectiveFrom: new Date('2026-07-01T00:00:00Z'),
      shift: { id: 'sh-day', code: 'DAY', shiftType: 'ROTATIONAL', isActive: true, deletedAt: null },
    };
    const rotB = {
      id: 'asg-b',
      scopeType: 'DEPARTMENT',
      departmentId: 'dept-1',
      rotationGroup: 'ROT-1',
      rotationCycleDays: 7,
      rotationOrder: 1,
      effectiveFrom: new Date('2026-07-01T00:00:00Z'),
      shift: { id: 'sh-eve', code: 'EVE', shiftType: 'ROTATIONAL', isActive: true, deletedAt: null },
    };

    const emp = { id: 'emp-1', departmentId: 'dept-1' };
    expect(resolveAssignedShiftAssignment([rotA, rotB], emp, new Date('2026-07-02T00:00:00Z'))?.shift.id).toBe('sh-day');
    expect(resolveAssignedShiftAssignment([rotA, rotB], emp, new Date('2026-07-09T00:00:00Z'))?.shift.id).toBe('sh-eve');
    expect(resolveAssignedShiftAssignment([rotA, rotB], emp, new Date('2026-07-16T00:00:00Z'))?.shift.id).toBe('sh-day');

    const onDutyOutcome = calculateAttendanceOutcome({
      dateKey: '2026-07-02',
      timeZone: 'Asia/Kolkata',
      rawCheckInAt: null,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      isOnDutyApproved: true,
      approvedOvertimeMinutes: 90,
    });
    expect(onDutyOutcome.status).toBe('PRESENT');
    expect(onDutyOutcome.workMode).toBe('FIELD');
    expect(onDutyOutcome.isOnDuty).toBe(true);
    expect(onDutyOutcome.payableUnits).toBe(1);
    expect(onDutyOutcome.approvedOvertimeMinutes).toBe(90);

    const preJoinOutcome = calculateAttendanceOutcome({
      dateKey: '2026-07-01',
      timeZone: 'Asia/Kolkata',
      rawCheckInAt: null,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      isOutsideEmploymentWindow: true,
    });
    expect(preJoinOutcome.payableUnits).toBe(0);
    expect(preJoinOutcome.expectedMinutes).toBe(0);
    expect(preJoinOutcome.discrepancyStatus).toBe('NONE');
  });

  it('prevents implicit break deduction discontinuity across 299->300->301 min boundary', () => {
    const start = new Date('2026-08-03T03:30:00Z'); // 09:00 IST
    const out299 = calculateAttendanceOutcome({
      dateKey: '2026-08-03',
      timeZone: 'Asia/Kolkata',
      now: new Date(start.getTime() + 299 * 60_000),
      rawCheckInAt: start,
      rawCheckOutAt: new Date(start.getTime() + 299 * 60_000),
      shift: { ...baseShift, breakMinutes: 60 },
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    const out301 = calculateAttendanceOutcome({
      dateKey: '2026-08-03',
      timeZone: 'Asia/Kolkata',
      now: new Date(start.getTime() + 301 * 60_000),
      rawCheckInAt: start,
      rawCheckOutAt: new Date(start.getTime() + 301 * 60_000),
      shift: { ...baseShift, breakMinutes: 60 },
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    const out360 = calculateAttendanceOutcome({
      dateKey: '2026-08-03',
      timeZone: 'Asia/Kolkata',
      now: new Date(start.getTime() + 360 * 60_000),
      rawCheckInAt: start,
      rawCheckOutAt: new Date(start.getTime() + 360 * 60_000),
      shift: { ...baseShift, breakMinutes: 60 },
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    // Monotonic smooth ramp: working longer never drops net workMinutes by full 60m cliff!
    expect(out301.workMinutes).toBeGreaterThanOrEqual(out299.workMinutes);
    expect(out360.workMinutes).toBeGreaterThan(out301.workMinutes);
    expect(out360.workMinutes).toBe(300);
  });

  it('credits inter-session gaps as already-taken break, zeros out 0-min punches, and prioritizes employment window over holiday', () => {
    // 0-minute checkout produces ABSENT / 0 payable units
    const instant = new Date('2026-08-04T03:30:00Z');
    const zeroPunch = calculateAttendanceOutcome({
      dateKey: '2026-08-04',
      timeZone: 'Asia/Kolkata',
      now: instant,
      rawCheckInAt: instant,
      rawCheckOutAt: instant,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    expect(zeroPunch.status).toBe('ABSENT');
    expect(zeroPunch.payableUnits).toBe(0);

    // Pre-join date even on a holiday stays outside employment window with 0 payableUnits
    const preJoinHoliday = calculateAttendanceOutcome({
      dateKey: '2026-08-15',
      timeZone: 'Asia/Kolkata',
      rawCheckInAt: null,
      rawCheckOutAt: null,
      shift: baseShift,
      policy: basePolicy,
      isHoliday: true,
      holidayName: 'Independence Day',
      isWeeklyOff: false,
      isOutsideEmploymentWindow: true,
    });
    expect(preJoinHoliday.payableUnits).toBe(0);
    expect(preJoinHoliday.expectedMinutes).toBe(0);

    // Inter-session 45m gap counts toward required break (15m remaining implicit out of 60m)
    const s1In = new Date('2026-08-05T03:30:00Z');
    const s1Out = new Date('2026-08-05T07:30:00Z'); // 240m
    const s2In = new Date('2026-08-05T08:15:00Z'); // 45m gap
    const s2Out = new Date('2026-08-05T12:15:00Z'); // 240m -> total span 525m, raw work 480m
    const splitOutcome = calculateAttendanceOutcome({
      dateKey: '2026-08-05',
      timeZone: 'Asia/Kolkata',
      now: s2Out,
      rawCheckInAt: s1In,
      rawCheckOutAt: s2Out,
      sessions: [
        { sessionType: 'WORK', startedAt: s1In, endedAt: s1Out },
        { sessionType: 'WORK', startedAt: s2In, endedAt: s2Out },
      ],
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    expect(splitOutcome.workMinutes).toBeGreaterThanOrEqual(450);

    // HOURLY leave with startTime/endTime computes exact fractional leave units even without totalHours
    const hourlyLeave = calculateAttendanceOutcome({
      dateKey: '2026-08-06',
      timeZone: 'Asia/Kolkata',
      rawCheckInAt: new Date('2026-08-06T03:30:00Z'),
      rawCheckOutAt: new Date('2026-08-06T09:30:00Z'),
      shift: baseShift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
      approvedLeaves: [
        {
          id: 'lv-h1',
          leaveType: 'CASUAL',
          isPaid: true,
          durationMode: 'HOURLY',
          startTime: '15:00',
          endTime: '17:00',
        },
      ],
    });
    expect(hourlyLeave.paidLeaveMinutes).toBe(120);
  });

  it('derives all 7 Attendance 3.0 live states cleanly from sessions and record flags', () => {
    expect(deriveAttendanceLiveState({ record: null, sessions: [] }).liveState).toBe('NOT_CHECKED_IN');
    expect(deriveAttendanceLiveState({ record: null, sessions: [], pendingOfflineCount: 2 }).liveState).toBe(
      'PENDING_OFFLINE_SYNC',
    );
    expect(
      deriveAttendanceLiveState({
        record: { checkInAt: new Date(), checkOutAt: null },
        sessions: [{ id: 'w1', sessionType: 'WORK', startedAt: new Date(), endedAt: null }],
      }).liveState,
    ).toBe('WORKING');
    expect(
      deriveAttendanceLiveState({
        record: { checkInAt: new Date(), checkOutAt: null },
        sessions: [
          { id: 'w1', sessionType: 'WORK', startedAt: new Date(), endedAt: null },
          { id: 'b1', sessionType: 'BREAK', startedAt: new Date(), endedAt: null },
        ],
      }).liveState,
    ).toBe('ON_BREAK');
    expect(
      deriveAttendanceLiveState({
        record: { checkInAt: new Date(), checkOutAt: null, discrepancyCode: 'MISSING_PUNCH', discrepancyStatus: 'OPEN' },
        sessions: [{ id: 'w1', sessionType: 'WORK', startedAt: new Date(), endedAt: null }],
      }).liveState,
    ).toBe('MISSING_PUNCH');
    expect(
      deriveAttendanceLiveState({
        record: { checkInAt: new Date(), checkOutAt: new Date(), verificationStatus: 'PENDING_REVIEW' },
        sessions: [{ id: 'w1', sessionType: 'WORK', startedAt: new Date(), endedAt: new Date() }],
      }).liveState,
    ).toBe('PENDING_VERIFICATION');
    expect(
      deriveAttendanceLiveState({
        record: { checkInAt: new Date(), checkOutAt: new Date() },
        sessions: [{ id: 'w1', sessionType: 'WORK', startedAt: new Date(), endedAt: new Date() }],
      }).liveState,
    ).toBe('CHECKED_OUT');
  });

  // UIX-026: generated demo data checks people in without work sessions; the app showed "Checked in" while
  // break/check-out refused a check-in older than 24 h with NO_ACTIVE_CHECKIN.
  describe('open check-ins without work sessions (UIX-026)', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

    it('treats a recent session-less check-in as working and allows a break', () => {
      const s = deriveAttendanceLiveState({
        record: { checkInAt: hoursAgo(2), checkOutAt: null },
        sessions: [],
        now,
      });
      expect(s.liveState).toBe('WORKING');
      expect(s.canStartBreak).toBe(true);
    });

    it('stays working after a break on a session-less check-in ends', () => {
      const s = deriveAttendanceLiveState({
        record: { checkInAt: hoursAgo(3), checkOutAt: null },
        sessions: [{ id: 'b1', sessionType: 'BREAK', startedAt: hoursAgo(1), endedAt: hoursAgo(0.5) }],
        now,
      });
      expect(s.liveState).toBe('WORKING');
      expect(s.canCheckOut).toBe(true);
    });

    it('reports a check-in older than 24 h as a missing punch, not working', () => {
      for (const sessions of [
        [],
        [{ id: 'w1', sessionType: 'WORK', startedAt: hoursAgo(26), endedAt: null }],
      ]) {
        const s = deriveAttendanceLiveState({
          record: { checkInAt: hoursAgo(26), checkOutAt: null },
          sessions,
          now,
        });
        expect(s.liveState).toBe('MISSING_PUNCH');
        expect(s.canStartBreak).toBe(false);
        expect(s.canCheckOut).toBe(false);
      }
    });
  });
});

describe('missing punch state (DEC-364)', () => {
  const started = new Date('2026-12-10T04:00:00.000Z');
  const record = { checkInAt: started, checkOutAt: null, discrepancyCode: 'MISSING_PUNCH', discrepancyStatus: 'OPEN' };
  const sessions = [{ sessionType: 'WORK', startedAt: started, endedAt: null }];
  const at = (status: string) =>
    deriveAttendanceLiveState({ record: { ...record, discrepancyStatus: status }, sessions, now: new Date('2026-12-12T04:00:00.000Z') });

  it('offers no second check-in while the punch is open', () => {
    expect(at('OPEN')).toMatchObject({ liveState: 'MISSING_PUNCH', canCheckIn: false, canCheckOut: false });
  });
  it.each(['WAIVED', 'RESOLVED'])('is over once it was %s, even with a session left open', (status) => {
    expect(at(status).liveState).toBe('CHECKED_OUT');
  });
});
