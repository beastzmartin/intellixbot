import {
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../../../src/modules/hr/domain/attendance-calculator';
import { calculateAttendanceOutcomeWithPolicy } from '../../../src/modules/hr/domain/attendance-policy.domain';
import {
  DEFAULT_SCHEDULING_CONFIG,
  evaluateScheduleConflicts,
  expandRotationPattern,
  mergeShiftAndAttendancePolicy,
  rankSchedulingCandidates,
  validateShiftDefinitionConfig,
} from '../../../src/modules/hrms/domain/scheduling-engine.domain';

const BASE_POLICY: EffectiveAttendancePolicy = {
  policyId: 'pol-1',
  policyCode: 'STD',
  policyVersion: 1,
  scopeType: 'WORKSPACE',
  graceMinutes: 10,
  earlyDepartureGraceMinutes: 5,
  halfDayThresholdRatio: 0.5,
  paidBreakMinutes: 0,
  overtimeEnabled: true,
  overtimeRequiresApproval: false,
  overtimeThresholdMinutes: null,
  requireCheckoutAfterHours: 14,
  geofenceEnforcement: 'WARN',
  allowRemoteCheckIn: true,
  allowWfh: true,
  lateDeduction: { enabled: false, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 6 },
};

describe('Attendance 3.0 Part 03: Shift & Workforce Scheduling Domain Engine', () => {
  it('automatically detects cross-midnight fixed shifts and preserves original operational date across midnight', () => {
    const validation = validateShiftDefinitionConfig({
      shiftType: 'FIXED',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: false,
      minWorkMinutes: 420,
    });
    expect(validation.valid).toBe(true);
    expect(validation.inferredOvernight).toBe(true);

    const nightShift: ResolvedShiftConfig = {
      id: 'sh-n',
      code: 'NIGHT_AUTO',
      name: 'Auto Cross-Midnight',
      shiftType: 'FIXED',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: false, // auto-recognized even when false!
      breakMinutes: 60,
      paidBreakMinutes: 0,
      graceMinutes: 10,
      minWorkMinutes: 420,
      overtimeThresholdMinutes: 420,
      weeklyOffDays: [6, 7],
      timezone: 'Asia/Kolkata',
      shiftAllowanceAmount: 150,
      shiftAllowanceMode: 'OVERNIGHT_BONUS',
    };

    // 05:45 IST on Dec 11 is still part of the Dec 10 22:00 IST night shift!
    const punchOutAt = new Date('2026-12-11T00:15:00Z'); // 05:45 IST (+05:30)
    const opDateKey = resolveOperationalDateKey(punchOutAt, 'Asia/Kolkata', nightShift);
    expect(opDateKey).toBe('2026-12-10');
  });

  it('evaluates multi-segment split shifts (gap exclusion, segment-level lateness/early exit, missing mandatory segment, optional segments)', () => {
    const badSplit = validateShiftDefinitionConfig({
      shiftType: 'SPLIT',
      startTime: '09:00',
      endTime: '21:00',
      splitSegments: [
        { startTime: '09:00', endTime: '14:00', label: 'Morning' },
        { startTime: '13:00', endTime: '18:00', label: 'Overlapping Afternoon' },
      ],
    });
    expect(badSplit.valid).toBe(false);
    expect(badSplit.errors.some((e) => e.toLowerCase().includes('overlap'))).toBe(true);

    const validSplit = validateShiftDefinitionConfig({
      shiftType: 'SPLIT',
      startTime: '09:00',
      endTime: '22:00',
      splitSegments: [
        { startTime: '09:00', endTime: '13:00', label: 'Morning', isPaid: true, isOptional: false },
        { startTime: '17:00', endTime: '21:00', label: 'Evening', isPaid: true, isOptional: false },
        { startTime: '22:00', endTime: '00:00', label: 'Optional Late', isPaid: true, isOptional: true, crossesMidnight: true },
      ],
      minWorkMinutes: 480,
    });
    expect(validSplit.valid).toBe(true);
    expect(validSplit.inferredOvernight).toBe(true);
    expect(validSplit.totalSegmentMinutes).toBe(480);

    const splitShift: ResolvedShiftConfig = {
      id: 'sh-split',
      code: 'SPLIT_PRO',
      name: 'Split Morning + Evening',
      shiftType: 'SPLIT',
      startTime: '09:00',
      endTime: '22:00',
      splitSegments: [
        { id: 's1', startTime: '09:00', endTime: '13:00', label: 'Morning', isPaid: true, isOptional: false, graceMinutes: 5 },
        { id: 's2', startTime: '17:00', endTime: '21:00', label: 'Evening', isPaid: true, isOptional: false, graceMinutes: 10 },
        { id: 's3', startTime: '21:30', endTime: '23:00', label: 'Optional', isPaid: true, isOptional: true },
      ],
      isOvernight: false,
      breakMinutes: 60,
      graceMinutes: 10,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
      timezone: 'UTC',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };

    // Works Segment 1 (09:20-13:00 -> 20m late) and Segment 2 (17:05-20:40 -> within 10m grace, 20m early exit), skips optional Seg 3 cleanly
    const outcome = calculateAttendanceOutcome({
      dateKey: '2026-12-10',
      timeZone: 'UTC',
      now: new Date('2026-12-11T02:00:00Z'),
      rawCheckInAt: new Date('2026-12-10T09:20:00Z'),
      rawCheckOutAt: new Date('2026-12-10T20:40:00Z'),
      sessions: [
        { sessionType: 'WORK', startedAt: new Date('2026-12-10T09:20:00Z'), endedAt: new Date('2026-12-10T13:00:00Z') },
        { sessionType: 'WORK', startedAt: new Date('2026-12-10T17:05:00Z'), endedAt: new Date('2026-12-10T20:40:00Z') },
      ],
      shift: splitShift,
      policy: BASE_POLICY,
      isHoliday: false,
      isWeeklyOff: false,
      isWfhApproved: false,
    });

    expect(outcome.lateMinutes).toBe(20);
    expect(outcome.earlyLeaveMinutes).toBe(20);
    expect(outcome.workMinutes).toBe(435); // 220m + 215m; 4h gap is NOT double-deducted as breakMinutes!
    expect(outcome.breakMinutes).toBe(0);
    expect(outcome.discrepancyCode).toBeNull();
    expect((outcome.calculationMeta as any).splitSegments).toHaveLength(3);
    expect((outcome.calculationMeta as any).splitSegments[2].status).toBe('OPTIONAL_SKIPPED');

    // Missing mandatory Segment 2 triggers segment missing punch!
    const missedSeg2 = calculateAttendanceOutcome({
      dateKey: '2026-12-10',
      timeZone: 'UTC',
      now: new Date('2026-12-11T02:00:00Z'),
      rawCheckInAt: new Date('2026-12-10T09:00:00Z'),
      rawCheckOutAt: new Date('2026-12-10T13:00:00Z'),
      sessions: [
        { sessionType: 'WORK', startedAt: new Date('2026-12-10T09:00:00Z'), endedAt: new Date('2026-12-10T13:00:00Z') },
      ],
      shift: splitShift,
      policy: BASE_POLICY,
      isHoliday: false,
      isWeeklyOff: false,
      isWfhApproved: false,
    });
    expect(missedSeg2.discrepancyCode).toBe('MISSING_SEGMENT_PUNCH');
    expect((missedSeg2.calculationMeta as any).splitSegments[1].status).toBe('MISSED');
  });

  it('enforces flexible core start/end and shift maxDailyWorkMinutes via policy combiner', () => {
    const flexShift: ResolvedShiftConfig = {
      id: 'sh-flex',
      code: 'FLEX_CORE',
      name: 'Flex With Core',
      shiftType: 'FLEXIBLE',
      startTime: '08:00',
      endTime: '20:00',
      flexibleWindowStart: '08:00',
      flexibleWindowEnd: '11:00',
      flexCoreStart: '11:00',
      flexCoreEnd: '15:00',
      isOvernight: false,
      breakMinutes: 60,
      graceMinutes: 10,
      minWorkMinutes: 480,
      maxDailyWorkMinutes: 540,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
      timezone: 'UTC',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };

    const res = calculateAttendanceOutcomeWithPolicy({
      dateKey: '2026-12-10',
      timeZone: 'UTC',
      rawCheckInAt: new Date('2026-12-10T11:30:00Z'),
      rawCheckOutAt: new Date('2026-12-10T14:40:00Z'),
      sessions: [
        { sessionType: 'WORK', startedAt: new Date('2026-12-10T11:30:00Z'), endedAt: new Date('2026-12-10T14:40:00Z') },
      ],
      shift: flexShift,
      policy: BASE_POLICY,
      isHoliday: false,
      isWeeklyOff: false,
      isWfhApproved: false,
    });
    expect(res.lateMinutes).toBeGreaterThanOrEqual(30);
    expect(res.earlyLeaveMinutes).toBeGreaterThanOrEqual(20);
    expect((res.calculationMeta as any).policyFlags).toContain('CORE_HOURS_BREACH');
    expect((res.calculationMeta as any).policyFlags).toContain('CORE_END_EARLY_EXIT');
  });

  it('expands 4-on/2-off and custom rotation cycles deterministically and idempotently with offsets', () => {
    const days = expandRotationPattern({
      pattern: {
        name: 'Plant 4-On 2-Off',
        code: 'ROT_4_2',
        patternType: 'FOUR_ON_TWO_OFF',
        cycleDays: 6,
        effectiveFrom: '2026-12-01',
        sequence: [
          { dayOffset: 0, shiftId: 'day-sh' },
          { dayOffset: 1, shiftId: 'day-sh' },
          { dayOffset: 2, shiftId: 'night-sh' },
          { dayOffset: 3, shiftId: 'night-sh' },
          { dayOffset: 4, isOff: true },
          { dayOffset: 5, isOff: true },
        ],
      },
      fromKey: '2026-12-01',
      toKey: '2026-12-12',
      employeeOffsetDays: 0,
    });
    expect(days).toHaveLength(12);
    expect(days[0]).toMatchObject({ dateKey: '2026-12-01', shiftId: 'day-sh', isOff: false });
    expect(days[2]).toMatchObject({ dateKey: '2026-12-03', shiftId: 'night-sh', isOff: false });
    expect(days[4]).toMatchObject({ dateKey: '2026-12-05', shiftId: null, isOff: true });
    expect(days[6]).toMatchObject({ dateKey: '2026-12-07', shiftId: 'day-sh', isOff: false });

    const shifted = expandRotationPattern({
      pattern: {
        name: 'Plant 4-On 2-Off',
        code: 'ROT_4_2',
        patternType: 'FOUR_ON_TWO_OFF',
        cycleDays: 6,
        effectiveFrom: '2026-12-01',
        sequence: [
          { dayOffset: 0, shiftId: 'day-sh' },
          { dayOffset: 1, shiftId: 'day-sh' },
          { dayOffset: 2, shiftId: 'night-sh' },
          { dayOffset: 3, shiftId: 'night-sh' },
          { dayOffset: 4, isOff: true },
          { dayOffset: 5, isOff: true },
        ],
      },
      fromKey: '2026-12-01',
      toKey: '2026-12-06',
      employeeOffsetDays: 2,
    });
    expect(shifted[0].shiftId).toBe('night-sh');
    expect(shifted[2].isOff).toBe(true);
  });

  it('detects overlapping night->day transitions, insufficient rest gaps, leave conflicts & ranks candidates without AI', () => {
    const nightShift: ResolvedShiftConfig = {
      id: 'n1',
      code: 'NIGHT',
      name: 'Night',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      graceMinutes: 10,
      minWorkMinutes: 420,
      overtimeThresholdMinutes: 420,
      weeklyOffDays: [6, 7],
      timezone: 'UTC',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };
    const morningShift: ResolvedShiftConfig = {
      ...nightShift,
      id: 'm1',
      code: 'MORN',
      name: 'Morning',
      shiftType: 'FIXED',
      startTime: '08:00', // Only 2h rest gap after 06:00 finish!
      endTime: '16:00',
      isOvernight: false,
    };

    const conflicts = evaluateScheduleConflicts({
      employee: { id: 'e1', fullName: 'Asha' },
      dateKey: '2026-12-11',
      candidateShift: morningShift,
      candidateStatus: 'SCHEDULED',
      candidateWorkMode: 'ON_SITE',
      config: DEFAULT_SCHEDULING_CONFIG,
      neighborEntries: [{ dateKey: '2026-12-10', status: 'SCHEDULED', shift: nightShift }],
      approvedLeaves: [{ startKey: '2026-12-11', endKey: '2026-12-11', leaveType: 'CASUAL' }],
      holidays: [],
      effectivePolicy: BASE_POLICY,
    });
    expect(conflicts.blocking.some((c) => c.code === 'APPROVED_LEAVE_CONFLICT')).toBe(true);
    expect(conflicts.warnings.some((c) => c.code === 'INSUFFICIENT_REST_GAP')).toBe(true);

    const ranked = rankSchedulingCandidates([
      {
        employeeId: 'e-busy',
        employeeName: 'Busy Worker',
        employeeCode: 'E1',
        matchesScope: true,
        hasPreferredShift: false,
        isAvailableDay: true,
        overtimeOptIn: false,
        blockingConflicts: 0,
        warningConflicts: 1,
        weeklyScheduledMinutes: 2400,
        maxWeeklyMinutes: 2880,
      },
      {
        employeeId: 'e-ideal',
        employeeName: 'Ideal Worker',
        employeeCode: 'E2',
        matchesScope: true,
        hasPreferredShift: true,
        isAvailableDay: true,
        overtimeOptIn: true,
        blockingConflicts: 0,
        warningConflicts: 0,
        weeklyScheduledMinutes: 1440,
        maxWeeklyMinutes: 2880,
      },
    ]);
    expect(ranked[0].employeeId).toBe('e-ideal');
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);

    const merged = mergeShiftAndAttendancePolicy(nightShift, { ...BASE_POLICY, graceMinutes: 20 });
    expect(merged.effectiveShift.graceMinutes).toBe(20);
    expect(merged.fieldOwnership.scheduleTimingOwner).toBe('SHIFT_DEFINITION');
  });
});
