import {
  AttendancePolicyRuleSet,
  calculateAttendanceOutcomeWithPolicy,
  DEFAULT_ATTENDANCE_POLICY_RULESET,
  detectAssignmentConflicts,
  evaluateVerificationRequirements,
  normalizePolicyRuleSet,
  resolveUnifiedAttendancePolicy,
  roundTimestampByPolicy,
  validatePolicyRuleSet,
} from '../../../src/modules/hr/domain/attendance-policy.domain';
import { EffectiveAttendancePolicy, ResolvedShiftConfig } from '../../../src/modules/hr/domain/attendance-calculator';

const BASE_SHIFT: ResolvedShiftConfig = {
  id: 'shift-1',
  code: 'DAY',
  name: 'Standard Day Shift',
  shiftType: 'FIXED',
  startTime: '09:00',
  endTime: '18:00',
  isOvernight: false,
  breakMinutes: 60,
  paidBreakMinutes: 0,
  graceMinutes: 15,
  minWorkMinutes: 480,
  halfDayMinutes: 264,
  overtimeThresholdMinutes: 510,
  weeklyOffDays: [6, 7],
  timezone: 'UTC',
  shiftAllowanceAmount: 0,
  shiftAllowanceMode: 'PER_DAY',
};

const BASE_EFF_POLICY: EffectiveAttendancePolicy = {
  policyId: null,
  policyCode: null,
  policyVersion: null,
  scopeType: 'WORKSPACE_FALLBACK',
  graceMinutes: 15,
  halfDayThresholdRatio: 0.55,
  paidBreakMinutes: 0,
  overtimeEnabled: true,
  overtimeRequiresApproval: true,
  overtimeThresholdMinutes: null,
  requireCheckoutAfterHours: 14,
  geofenceEnforcement: 'FLAG_DISCREPANCY',
  allowRemoteCheckIn: true,
  allowWfh: true,
  allowedWorkModes: ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'],
  lateDeduction: { enabled: false, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 6 },
};

describe('Attendance Policy Domain Engine (Part 02 Unit)', () => {
  it('resolves hierarchical scopes deterministically with employee waivers and platform ceilings', () => {
    const refDate = new Date('2026-12-10T00:00:00Z');
    const emp = {
      id: 'emp-1',
      departmentId: 'dept-eng',
      branchId: 'branch-nyc',
      teamId: 'team-platform',
      designation: 'Staff Engineer',
      employmentType: 'FULL_TIME',
      workMode: 'HYBRID',
      categoryId: 'cat-r_d',
    };

    const resolved = resolveUnifiedAttendancePolicy({
      basePolicy: BASE_EFF_POLICY,
      employee: emp,
      refDate,
      v3Assignments: [
        {
          id: 'a-ws',
          policyId: 'pol-ws',
          policyName: 'Workspace Default',
          policyCode: 'DEFAULT_WS',
          policyStatus: 'ACTIVE',
          isDefault: true,
          isSystemFallback: true,
          versionId: 'v-ws',
          versionNumber: 1,
          scopeType: 'WORKSPACE',
          scopeTargetId: 'DEFAULT',
          priority: 1000,
          effectiveFrom: null,
          effectiveTo: null,
          rules: { graceMinutes: 10, allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'OFFLINE_SYNC'], offlineMaxAgeHours: 120 },
        },
        {
          id: 'a-dept',
          policyId: 'pol-dept',
          policyName: 'Engineering Hybrid',
          policyCode: 'ENG_HYBRID',
          policyStatus: 'ACTIVE',
          isDefault: false,
          versionId: 'v-dept',
          versionNumber: 2,
          scopeType: 'DEPARTMENT',
          scopeTargetId: 'dept-eng',
          scopeTargetLabel: 'Engineering',
          priority: 300,
          effectiveFrom: null,
          effectiveTo: null,
          rules: { graceMinutes: 25, allowedMethods: ['WEB', 'MOBILE', 'QR', 'OFFLINE_SYNC'], offlineMaxAgeHours: 96 },
        },
        {
          id: 'a-team',
          policyId: 'pol-team',
          policyName: 'Platform Core Flex',
          policyCode: 'PLAT_FLEX',
          policyStatus: 'ACTIVE',
          isDefault: false,
          versionId: 'v-team',
          versionNumber: 3,
          scopeType: 'TEAM',
          scopeTargetId: 'team-platform',
          scopeTargetLabel: 'Platform Team',
          priority: 200,
          effectiveFrom: null,
          effectiveTo: null,
          rules: { graceMinutes: 30, allowedMethods: ['WEB', 'GPS', 'OFFLINE_SYNC'], offlineMaxAgeHours: 96 },
        },
      ],
      waivers: [
        {
          id: 'waiver-1',
          employeeId: 'emp-1',
          policyId: null,
          waiverType: 'GRACE_OVERRIDE',
          overrideRules: { graceMinutes: 45, gpsMode: 'OFF' },
          effectiveFrom: '2026-12-01T00:00:00Z',
          effectiveTo: '2026-12-31T23:59:59Z',
          reason: 'Transit rehab waiver',
          status: 'ACTIVE',
        },
      ],
      platformPolicy: {
        allowedMethods: ['WEB', 'GPS'], // Platform bans OFFLINE_SYNC
        defaultOfflineMaxHours: 48,
      },
    });

    // TEAM beats DEPARTMENT beats WORKSPACE; Waiver overrides grace; Platform clamps allowedMethods & offline window!
    expect(resolved.policyId).toBe('pol-team');
    expect(resolved.policyVersion).toBe(3);
    expect(resolved.scopeType).toBe('TEAM');
    expect(resolved.graceMinutes).toBe(45);
    expect(resolved.waiverIds).toContain('waiver-1');
    expect(resolved.allowedMethods).toEqual(['WEB', 'GPS']);
    expect(resolved.offlineMaxAgeHours).toBe(48);
    expect(resolved.resolutionTrace?.some((t) => t.layer === 'PLATFORM_GUARD')).toBe(true);
  });

  it('detects blocking ambiguous equal-priority overlaps and non-blocking priority shadows', () => {
    const conflicts = detectAssignmentConflicts([
      {
        id: '1',
        policyId: 'p1',
        policyName: 'Policy A',
        scopeType: 'DEPARTMENT',
        scopeTargetId: 'd1',
        priority: 300,
        effectiveFrom: '2026-01-01',
        effectiveTo: '2026-12-31',
      },
      {
        id: '2',
        policyId: 'p2',
        policyName: 'Policy B',
        scopeType: 'DEPARTMENT',
        scopeTargetId: 'd1',
        priority: 300,
        effectiveFrom: '2026-06-01',
        effectiveTo: null,
      },
      {
        id: '3',
        policyId: 'p3',
        policyName: 'Policy C',
        scopeType: 'BRANCH',
        scopeTargetId: 'b1',
        priority: 100,
        effectiveFrom: null,
        effectiveTo: null,
      },
      {
        id: '4',
        policyId: 'p4',
        policyName: 'Policy D',
        scopeType: 'BRANCH',
        scopeTargetId: 'b1',
        priority: 200,
        effectiveFrom: null,
        effectiveTo: null,
      },
    ]);

    expect(conflicts.some((c) => c.severity === 'ERROR' && c.code === 'AMBIGUOUS_PRIORITY_OVERLAP')).toBe(true);
    expect(conflicts.some((c) => c.severity === 'WARNING' && c.code === 'SHADOWED_ASSIGNMENT_OVERLAP')).toBe(true);
  });

  it('validates contradictory rule bounds before activation', () => {
    const bad = normalizePolicyRuleSet({
      minHalfDayMinutes: 400,
      minFullDayMinutes: 360,
      compOffHalfDayThresholdMinutes: 420,
      compOffFullDayThresholdMinutes: 300,
      maxDailyOvertimeMinutes: 240,
      maxWeeklyOvertimeMinutes: 120,
      flexCoreStart: '16:00',
      flexCoreEnd: '10:00',
    });
    const errors = validatePolicyRuleSet(bad);
    expect(errors.length).toBeGreaterThanOrEqual(4);
  });

  it('applies derived punch rounding without overwriting immutable raw check-in/out evidence', () => {
    const rawIn = new Date('2026-12-10T09:07:00Z');
    const rawOut = new Date('2026-12-10T18:08:00Z');

    // Nearest 15m -> 09:00 .. 18:15
    expect(roundTimestampByPolicy(rawIn, 15, 'NEAREST', 'CHECK_IN').toISOString()).toBe('2026-12-10T09:00:00.000Z');
    expect(roundTimestampByPolicy(rawOut, 15, 'NEAREST', 'CHECK_OUT').toISOString()).toBe('2026-12-10T18:15:00.000Z');

    // Favor employee: check-in rounds DOWN (09:00), check-out rounds UP (18:15)
    expect(roundTimestampByPolicy(new Date('2026-12-10T09:12:00Z'), 15, 'FAVOR_EMPLOYEE', 'CHECK_IN').toISOString()).toBe(
      '2026-12-10T09:00:00.000Z',
    );
    expect(roundTimestampByPolicy(new Date('2026-12-10T18:02:00Z'), 15, 'FAVOR_EMPLOYEE', 'CHECK_OUT').toISOString()).toBe(
      '2026-12-10T18:15:00.000Z',
    );

    const outcome = calculateAttendanceOutcomeWithPolicy({
      dateKey: '2026-12-10',
      timeZone: 'UTC',
      now: rawOut,
      rawCheckInAt: rawIn,
      rawCheckOutAt: rawOut,
      effectiveCheckInAt: rawIn,
      effectiveCheckOutAt: rawOut,
      sessions: [
        { sessionType: 'WORK', startedAt: rawIn, endedAt: rawOut },
      ],
      shift: { ...BASE_SHIFT, graceMinutes: 5 },
      policy: {
        ...BASE_EFF_POLICY,
        graceMinutes: 5,
        punchRoundingIntervalMinutes: 15,
        punchRoundingDirection: 'NEAREST',
      },
      isHoliday: false,
      isWeeklyOff: false,
      isWfhApproved: false,
    });

    // Derived rounding puts check-in at 09:00 (0 late mins) and check-out at 18:15 (555 mins), while rounding metadata keeps exact raw timestamps!
    expect(outcome.lateMinutes).toBe(0);
    expect((outcome.calculationMeta as any).rounding.rawCheckInAt).toBe(rawIn.toISOString());
    expect((outcome.calculationMeta as any).rounding.roundedCheckInAt).toBe('2026-12-10T09:00:00.000Z');
  });

  it('tracks break categories, excessive unpaid breaks, missed mandatory breaks, OT categories, caps, and comp-off eligibility without double-deducting', () => {
    const checkIn = new Date('2026-12-10T09:00:00Z');
    const brkStart = new Date('2026-12-10T13:00:00Z');
    const brkEnd = new Date('2026-12-10T13:20:00Z'); // Only 20m explicit unpaid lunch break (< mandatory 30m!)
    const checkOut = new Date('2026-12-10T21:30:00Z'); // 12h30m total span -> worked = 730m!

    const out = calculateAttendanceOutcomeWithPolicy({
      dateKey: '2026-12-10',
      timeZone: 'UTC',
      now: checkOut,
      rawCheckInAt: checkIn,
      rawCheckOutAt: checkOut,
      effectiveCheckInAt: checkIn,
      effectiveCheckOutAt: checkOut,
      sessions: [
        { sessionType: 'WORK', startedAt: checkIn, endedAt: brkStart },
        { sessionType: 'BREAK', breakCategory: 'LUNCH', startedAt: brkStart, endedAt: brkEnd },
        { sessionType: 'WORK', startedAt: brkEnd, endedAt: checkOut },
      ],
      shift: BASE_SHIFT,
      policy: {
        ...BASE_EFF_POLICY,
        mandatoryBreakMinimumMinutes: 30,
        mandatoryBreakAfterMinutes: 300,
        unpaidBreakMaxMinutes: 15,
        implicitBreakMinWorkedMinutes: 300,
        minOvertimeQualificationMinutes: 15,
        maxDailyOvertimeMinutes: 120, // Cap OT at 2h
        overtimeRequiresApproval: false,
        compOffEnabled: true,
        compOffHalfDayThresholdMinutes: 180,
        compOffFullDayThresholdMinutes: 360,
        overtimeMultipliers: { weekday: 1.5, weekend: 2.0, holiday: 2.5, night: 1.75 },
      },
      isHoliday: true,
      isWeeklyOff: false,
      isWfhApproved: false,
    });

    const brkEval = (out.calculationMeta as any).breakEvaluation;
    expect(brkEval.missedMandatoryBreak).toBe(true);
    expect(brkEval.excessiveBreakMinutes).toBe(5); // 20 - 15
    expect(brkEval.categories.LUNCH.minutes).toBe(20);
    // Double deduction check: only explicit 20m deducted OR implicit fallback, never 20 + 60!
    expect(out.breakMinutes).toBeLessThanOrEqual(60);
    // Daily OT cap applied cleanly (120m) with HOLIDAY multiplier (2.5x) & full-day comp-off eligibility!
    expect(out.rawOvertimeMinutes).toBe(120);
    expect((out.calculationMeta as any).overtimeBreakdown.category).toBe('HOLIDAY');
    expect((out.calculationMeta as any).overtimeBreakdown.multiplier).toBe(2.5);
    expect((out.calculationMeta as any).overtimeBreakdown.compOffEligibleDays).toBe(1);
  });

  it('enforces multi-method verification combinations and permitted geofence locations', () => {
    const policy = resolveUnifiedAttendancePolicy({
      basePolicy: BASE_EFF_POLICY,
      employee: { id: 'emp-f' },
      refDate: new Date('2026-12-10T00:00:00Z'),
      v3Assignments: [
        {
          id: 'a-field',
          policyId: 'pol-field',
          policyName: 'Field Ops',
          policyCode: 'FIELD',
          policyStatus: 'ACTIVE',
          isDefault: false,
          versionId: 'v1',
          versionNumber: 1,
          scopeType: 'WORKSPACE',
          scopeTargetId: 'DEFAULT',
          priority: 100,
          effectiveFrom: null,
          effectiveTo: null,
          rules: {
            geofenceEnforcement: 'BLOCK',
            maxGpsAccuracyMeters: 100,
            allowedLocationIds: ['loc-hq'],
            verificationCombinations: {
              FIELD: [['GPS', 'SELFIE']],
            },
            manualEntryMode: 'PROHIBITED',
          },
        },
      ],
    });

    // GPS alone fails FIELD combo (needs GPS + SELFIE)
    const missingSelfie = evaluateVerificationRequirements(policy, {
      workMode: 'FIELD',
      method: 'GPS',
      hasValidCoords: true,
      accuracyMeters: 20,
      hasQr: false,
      hasSelfie: false,
    });
    expect(missingSelfie.ok).toBe(false);
    if (!missingSelfie.ok) expect(missingSelfie.code).toBe('VERIFICATION_COMBINATION_REQUIRED');

    // GPS + Selfie passes!
    const validCombo = evaluateVerificationRequirements(policy, {
      workMode: 'FIELD',
      method: 'GPS',
      hasValidCoords: true,
      accuracyMeters: 25,
      hasQr: false,
      hasSelfie: true,
    });
    expect(validCombo.ok).toBe(true);

    // Wrong ON_SITE office location blocked!
    const wrongLoc = evaluateVerificationRequirements(policy, {
      workMode: 'ON_SITE',
      method: 'GPS',
      hasValidCoords: true,
      accuracyMeters: 20,
      hasQr: false,
      hasSelfie: false,
      matchedLocationId: 'loc-other',
    });
    expect(wrongLoc.ok).toBe(false);

    // Manual punch blocked!
    const blockedManual = evaluateVerificationRequirements(policy, {
      workMode: 'ON_SITE',
      method: 'MANUAL',
      hasValidCoords: false,
      hasQr: false,
      hasSelfie: false,
    });
    expect(blockedManual.ok).toBe(false);
  });
});
