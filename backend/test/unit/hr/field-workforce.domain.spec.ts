import {
  AttendanceSessionInput,
  EffectiveAttendancePolicy,
  ResolvedShiftConfig,
  calculateAttendanceOutcome,
} from '../../../src/modules/hr/domain/attendance-calculator';
import {
  DEFAULT_FIELD_POLICY_CONFIG,
  classifyFieldAvailabilityState,
  computeFieldTimeBreakdown,
  detectFieldVisitAnomalies,
  evaluateTemporaryGeofenceAuthorizations,
  normalizeFieldPolicyConfig,
  subtractMsIntervals,
} from '../../../src/modules/hr/domain/field-workforce.domain';

describe('Field Workforce & Location Attendance Domain Engine (Part 09)', () => {
  const baseShift: ResolvedShiftConfig = {
    id: 'shift-field-1',
    code: 'FLD',
    name: 'Field Shift',
    shiftType: 'FIXED',
    startTime: '09:00',
    endTime: '18:00',
    isOvernight: false,
    breakMinutes: 0,
    graceMinutes: 15,
    minWorkMinutes: 480,
    overtimeThresholdMinutes: 480,
    weeklyOffDays: [0, 6],
    timezone: 'UTC',
    shiftAllowanceAmount: 0,
    shiftAllowanceMode: 'FIXED_DAILY',
  };

  const basePolicy: EffectiveAttendancePolicy = {
    policyId: 'pol-1',
    policyCode: 'POL-FLD',
    policyVersion: 1,
    scopeType: 'WORKSPACE',
    graceMinutes: 15,
    halfDayThresholdRatio: 0.55,
    paidBreakMinutes: 0,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    overtimeThresholdMinutes: 480,
    requireCheckoutAfterHours: 14,
    geofenceEnforcement: 'FLAG_DISCREPANCY',
    allowRemoteCheckIn: true,
    allowWfh: true,
    fieldPolicy: DEFAULT_FIELD_POLICY_CONFIG,
    lateDeduction: {
      enabled: false,
      thresholdMinutes: 15,
      latesPerHalfDay: 3,
      latesPerFullDay: 6,
    },
  };

  it('prevents double-counting across overlapping WORK, FIELD, TRAVEL, WAITING, and BREAK intervals', () => {
    const t = (hhmm: string) => new Date(`2026-06-15T${hhmm}:00.000Z`);
    const sessions: AttendanceSessionInput[] = [
      // 09:00-11:00 Office work (120m), but 09:30-10:00 has a break (30m) => 90m office
      { sessionType: 'WORK', workMode: 'ON_SITE', startedAt: t('09:00'), endedAt: t('11:00') },
      { sessionType: 'BREAK', workMode: 'ON_SITE', startedAt: t('09:30'), endedAt: t('10:00') },
      // 10:45-11:45 Travel (60m total), overlaps 10:45-11:00 with office (15m) => 45m net travel!
      {
        sessionType: 'TRAVEL',
        workMode: 'FIELD',
        startedAt: t('10:45'),
        endedAt: t('11:45'),
        fieldVisitId: 'visit-1',
        isPayableTravel: true,
      },
      // 11:45-12:15 Waiting (30m net)
      { sessionType: 'WAITING', workMode: 'FIELD', startedAt: t('11:45'), endedAt: t('12:15') },
      // 12:15-15:15 On-site field work (180m)
      { sessionType: 'FIELD', workMode: 'FIELD', startedAt: t('12:15'), endedAt: t('15:15') },
    ];

    const breakdown = computeFieldTimeBreakdown({
      sessions,
      fallbackWorkMinutes: 0,
      defaultWorkMode: 'FIELD',
      fieldPolicy: {
        ...DEFAULT_FIELD_POLICY_CONFIG,
        travelTimePayableMode: 'ALL_APPROVED',
        waitingTimePayable: true,
      },
    });

    expect(breakdown.officeMinutes).toBe(90);
    expect(breakdown.fieldWorkMinutes).toBe(180);
    expect(breakdown.rawTravelMinutes).toBe(45);
    expect(breakdown.payableTravelMinutes).toBe(45);
    expect(breakdown.waitingMinutes).toBe(30);
    expect(breakdown.payableWaitingMinutes).toBe(30);
    expect(breakdown.totalPayableAdditionMinutes).toBe(75);
  });

  it('distinguishes initial commute vs inter-site travel and enforces travel caps & overtime exclusion', () => {
    const t = (hhmm: string) => new Date(`2026-06-15T${hhmm}:00.000Z`);
    const sessions: AttendanceSessionInput[] = [
      // Initial commute 08:00-09:00 before first site (must be excluded in BETWEEN_SITES_ONLY)
      { sessionType: 'TRAVEL', workMode: 'FIELD', startedAt: t('08:00'), endedAt: t('09:00'), notes: 'COMMUTE' },
      // First field site 09:00-13:00 (240m)
      { sessionType: 'FIELD', workMode: 'FIELD', startedAt: t('09:00'), endedAt: t('13:00') },
      // Travel between site A and B: 13:00-14:30 (90m)
      {
        sessionType: 'TRAVEL',
        workMode: 'FIELD',
        startedAt: t('13:00'),
        endedAt: t('14:30'),
        fieldVisitId: 'visit-b',
      },
      // Second field site 14:30-18:30 (240m)
      { sessionType: 'FIELD', workMode: 'FIELD', startedAt: t('14:30'), endedAt: t('18:30') },
    ];

    const out = calculateAttendanceOutcome({
      dateKey: '2026-06-15',
      rawCheckInAt: t('08:00'),
      rawCheckOutAt: t('18:30'),
      sessions,
      shift: baseShift,
      policy: {
        ...basePolicy,
        fieldPolicy: normalizeFieldPolicyConfig({
          travelTimePayableMode: 'BETWEEN_SITES_ONLY',
          maxDailyTravelMinutes: 60, // caps 90m inter-site travel at 60m!
          travelOvertimeEligible: false,
          waitingTimePayable: false,
        }),
      },
      isHoliday: false,
      isWeeklyOff: false,
      workMode: 'FIELD',
    });

    // Core field work = 480m; capped payable inter-site travel = 60m -> total workMinutes = 540m
    expect(out.fieldWorkMinutes).toBe(480);
    expect(out.travelMinutes).toBe(60);
    // Raw travel was 60 + 90 = 150m; payable = 60m => unclassified = 90m
    expect(out.unclassifiedFieldMinutes).toBe(90);
    expect(out.workMinutes).toBe(540);
    // travelOvertimeEligible = false => overtime calculated on 540 - 60 = 480 vs threshold 480 => 0 OT!
    expect(out.rawOvertimeMinutes).toBe(0);
  });

  it('keeps initial remote tracking defaulted to false for privacy', () => {
    const cfg = normalizeFieldPolicyConfig({});
    expect(cfg.remoteTrackingRequired).toBe(false);
    expect(cfg.tempGeofenceRequireApproval).toBe(true);
  });

  it('evaluates temporary geofence authorizations across time windows and lifecycle states', () => {
    const center = { latitude: 12.9716, longitude: 77.5946 };
    const evalInsideActive = evaluateTemporaryGeofenceAuthorizations({
      ...center,
      at: new Date('2026-06-15T10:30:00.000Z'),
      timeZone: 'UTC',
      candidates: [
        {
          id: 'auth-pending',
          label: 'Pending site',
          authorizationType: 'TEMPORARY_SITE',
          shape: 'CIRCLE',
          ...center,
          radiusMeters: 200,
          validFrom: '2026-06-15T08:00:00.000Z',
          validTo: '2026-06-15T20:00:00.000Z',
          status: 'PENDING_APPROVAL',
        },
        {
          id: 'auth-active',
          label: 'Approved Client Wharf',
          authorizationType: 'TEMPORARY_SITE',
          shape: 'CIRCLE',
          ...center,
          radiusMeters: 200,
          validFrom: '2026-06-15T08:00:00.000Z',
          validTo: '2026-06-15T20:00:00.000Z',
          dailyWindowStart: '09:00',
          dailyWindowEnd: '18:00',
          status: 'ACTIVE',
        },
      ],
    });
    expect(evalInsideActive.matched).toBe(true);
    expect(evalInsideActive.authorizationId).toBe('auth-active');

    const evalPendingOnly = evaluateTemporaryGeofenceAuthorizations({
      ...center,
      at: new Date('2026-06-15T10:30:00.000Z'),
      timeZone: 'UTC',
      candidates: [
        {
          id: 'auth-pending',
          label: 'Pending site',
          authorizationType: 'TEMPORARY_SITE',
          shape: 'CIRCLE',
          ...center,
          radiusMeters: 200,
          validFrom: '2026-06-15T08:00:00.000Z',
          validTo: '2026-06-15T20:00:00.000Z',
          status: 'PENDING_APPROVAL',
        },
      ],
    });
    expect(evalPendingOnly.matched).toBe(false);
    expect(evalPendingOnly.deniedReason).toBe('PENDING_APPROVAL');

    const evalOutsideHours = evaluateTemporaryGeofenceAuthorizations({
      ...center,
      at: new Date('2026-06-15T19:00:00.000Z'),
      timeZone: 'UTC',
      candidates: [
        {
          id: 'auth-windowed',
          label: 'Evening-closed site',
          authorizationType: 'SCHEDULED_ACCESS',
          shape: 'CIRCLE',
          ...center,
          radiusMeters: 200,
          validFrom: '2026-06-15T08:00:00.000Z',
          validTo: '2026-06-15T23:00:00.000Z',
          dailyWindowStart: '09:00',
          dailyWindowEnd: '18:00',
          status: 'ACTIVE',
        },
      ],
    });
    expect(evalOutsideHours.matched).toBe(false);
    expect(evalOutsideHours.deniedReason).toBe('OUTSIDE_TIME_WINDOW');
  });

  it('classifies live availability states honestly without treating LOCATION_UNAVAILABLE as absent', () => {
    expect(
      classifyFieldAvailabilityState({
        hasCheckedIn: true,
        hasCheckedOut: false,
        openSessionType: 'FIELD',
        workMode: 'FIELD',
        trackingEnabledForEmployee: true,
        locationPermissionState: 'DENIED',
      }),
    ).toBe('LOCATION_UNAVAILABLE');

    expect(
      classifyFieldAvailabilityState({
        hasCheckedIn: true,
        hasCheckedOut: false,
        openSessionType: 'TRAVEL',
        workMode: 'FIELD',
      }),
    ).toBe('TRAVELLING');

    expect(
      classifyFieldAvailabilityState({
        hasCheckedIn: true,
        hasCheckedOut: false,
        openSessionType: 'FIELD',
        workMode: 'FIELD',
        activeVisitStatus: 'CHECKED_IN',
      }),
    ).toBe('WORKING_CLIENT_SITE');

    expect(
      classifyFieldAvailabilityState({
        hasCheckedIn: true,
        hasCheckedOut: false,
        openSessionType: 'REMOTE',
        workMode: 'REMOTE',
      }),
    ).toBe('WORKING_REMOTE');
  });

  it('detects visit timeline overlaps, timestamp conflicts, outside geofences, and pending temp requests', () => {
    const anomalies = detectFieldVisitAnomalies({
      employeeId: 'emp-1',
      now: new Date('2026-06-15T18:00:00.000Z'),
      visits: [
        {
          id: 'v1',
          title: 'Client Alpha',
          status: 'COMPLETED',
          plannedArrivalAt: new Date('2026-06-15T09:00:00.000Z'),
          plannedDepartureAt: new Date('2026-06-15T10:00:00.000Z'),
          actualArrivalAt: new Date('2026-06-15T09:00:00.000Z'),
          actualDepartureAt: new Date('2026-06-15T11:30:00.000Z'),
          checkInInsideGeofence: false,
          attendanceRecordId: 'att-1',
        },
        {
          id: 'v2',
          title: 'Client Beta',
          status: 'COMPLETED',
          plannedArrivalAt: new Date('2026-06-15T11:00:00.000Z'),
          plannedDepartureAt: new Date('2026-06-15T12:00:00.000Z'),
          actualArrivalAt: new Date('2026-06-15T11:00:00.000Z'),
          actualDepartureAt: new Date('2026-06-15T10:30:00.000Z'),
          checkInInsideGeofence: true,
          attendanceRecordId: 'att-1',
        },
      ],
      unapprovedTempAuthCount: 1,
      unreviewedGapCount: 1,
    });

    const codes = anomalies.map((a) => a.code);
    expect(codes).toContain('OUTSIDE_AUTHORIZED_LOCATION');
    expect(codes).toContain('OVERLAPPING_FIELD_VISITS');
    expect(codes).toContain('CONFLICTING_VISIT_TIMESTAMPS');
    expect(codes).toContain('UNAPPROVED_TEMP_LOCATION');
    expect(codes).toContain('TRACKING_GAP');
  });

  it('handles interval subtraction edge cases cleanly', () => {
    const remaining = subtractMsIntervals(
      [{ startMs: 100, endMs: 500 }],
      [
        { startMs: 150, endMs: 250 },
        { startMs: 400, endMs: 600 },
      ],
    );
    expect(remaining).toEqual([
      { startMs: 100, endMs: 150 },
      { startMs: 250, endMs: 400 },
    ]);
  });
});
