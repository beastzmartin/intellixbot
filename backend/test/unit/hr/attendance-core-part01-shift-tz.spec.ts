import { AttendanceReconciliationService } from '../../../src/modules/hr/services/attendance-reconciliation.service';
import {
  buildShiftWindowAnchors,
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../../../src/modules/hr/domain/attendance-calculator';
import { calculateAttendanceOutcomeWithPolicy } from '../../../src/modules/hr/domain/attendance-policy.domain';
import { mergeShiftAndAttendancePolicy } from '../../../src/modules/hrms/domain/scheduling-engine.domain';
import { formatDateKeyInTz, localDateTimeInTzToUtc } from '../../../src/modules/hrms/domain/workforce-calculator';

describe('Project Phoenix Part 5.1 Batch B — Shift, Timezone, DST, Overnight & Grace Boundaries', () => {
  const makeWorkspaceMockPrisma = (opts?: {
    workspaceTz?: string;
    workStartTime?: string;
    workEndTime?: string;
    graceMinutes?: number;
    breakMinutes?: number;
    paidBreakMinutes?: number;
    shifts?: any[];
    assignments?: any[];
    rosterEntries?: Record<string, any>;
    recordsByDateKey?: Record<string, any>;
  }) => {
    const rules: Record<string, unknown> = {};
    if (opts?.graceMinutes !== undefined) rules.graceMinutes = opts.graceMinutes;
    if (opts?.breakMinutes !== undefined) rules.breakMinutes = opts.breakMinutes;
    if (opts?.paidBreakMinutes !== undefined) rules.paidBreakMinutes = opts.paidBreakMinutes;

    return {
      workspace: {
        findUnique: jest.fn(async () => ({
          id: 'ws-a',
          name: 'Workspace A',
          timezone: opts?.workspaceTz ?? 'Asia/Kolkata',
          type: 'ORGANIZATION',
          workspaceSettings: {
            workStartTime: opts?.workStartTime ?? '10:00',
            workEndTime: opts?.workEndTime ?? '19:00',
            weeklyHolidays: '[6,7]',
            workingDays: '[1,2,3,4,5]',
            attendanceRules: Object.keys(rules).length ? JSON.stringify(rules) : null,
          },
        })),
      },
      attendanceRecord: {
        findUnique: jest.fn(async ({ where }: any) => {
          const dk = new Date(where.workspaceId_employeeId_date.date).toISOString().slice(0, 10);
          return opts?.recordsByDateKey?.[dk] ?? null;
        }),
      },
      hrmsShiftRosterEntry: {
        findUnique: jest.fn(async ({ where }: any) => {
          const dk = new Date(where.workspaceId_employeeId_date.date).toISOString().slice(0, 10);
          return opts?.rosterEntries?.[dk] ?? null;
        }),
      },
      hrmsShiftAssignment: {
        findMany: jest.fn(async () => opts?.assignments ?? []),
      },
      hrmsShiftDefinition: {
        findFirst: jest.fn(async ({ where }: any) => {
          const list = opts?.shifts ?? [];
          if (where?.id) return list.find((s) => s.id === where.id) ?? null;
          return list[0] ?? null;
        }),
      },
      hrmsShiftDefinitionVersion: {
        findFirst: jest.fn(async () => null),
      },
      attendancePolicy: {
        findMany: jest.fn(async () => []),
      },
      attendancePolicyAssignment: {
        findMany: jest.fn(async () => []),
      },
      hrmsWorkforcePolicy: {
        findMany: jest.fn(async () => []),
      },
      hrmsAttendancePolicy: {
        findFirst: jest.fn(async () => null),
      },
      hrmsWorkforcePolicyWaiver: {
        findMany: jest.fn(async () => []),
      },
      hrmsEmployeeAttendanceException: {
        findMany: jest.fn(async () => []),
      },
    } as any;
  };

  const baseEmp = {
    id: 'emp-a',
    departmentId: 'dept-1',
    branchId: null,
    teamId: 'team-1',
    workLocation: null,
  };

  const basePolicy: EffectiveAttendancePolicy = {
    policyId: null,
    policyCode: null,
    policyVersion: null,
    scopeType: 'WORKSPACE_SETTINGS',
    graceMinutes: 10,
    halfDayThresholdRatio: 0.55,
    paidBreakMinutes: 0,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    overtimeThresholdMinutes: null,
    requireCheckoutAfterHours: 14,
    geofenceEnforcement: 'FLAG_DISCREPANCY',
    allowRemoteCheckIn: true,
    allowWfh: true,
    lateDeduction: { enabled: false, thresholdMinutes: 15, latesPerHalfDay: 3, latesPerFullDay: 6 },
  };

  it('UT-01: resolves normal same-day workspace timing shift and dateKey in Asia/Kolkata', async () => {
    const prisma = makeWorkspaceMockPrisma({
      workspaceTz: 'Asia/Kolkata',
      workStartTime: '10:00',
      workEndTime: '19:00',
      graceMinutes: 10,
    });
    const svc = new AttendanceReconciliationService(prisma);

    // 2026-11-18 10:05 IST = 2026-11-18T04:35:00Z
    const res = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-11-18T04:35:00.000Z'),
      'CHECK_IN',
    );
    expect(res.dateKey).toBe('2026-11-18');
    expect(res.timeZone).toBe('Asia/Kolkata');
    expect(res.shift.code).toBe('DEFAULT_WS');
    expect(res.shift.startTime).toBe('10:00');
    expect(res.shift.endTime).toBe('19:00');
    expect(res.shift.graceMinutes).toBe(10);
  });

  it('UT-02 / UT-03 / UT-04: resolves overnight, month-end, year-end, midnight boundaries, and prevents stale next-morning misattribution', async () => {
    const nightShift = {
      id: 'shift-night-ist',
      workspaceId: 'ws-a',
      code: 'NIGHT_IST',
      name: 'Night IST',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      paidBreakMinutes: 0,
      graceMinutes: 10,
      earlyDepartureGraceMinutes: 0,
      minWorkMinutes: 420,
      overtimeThresholdMinutes: 420,
      weeklyOffDays: [6, 7],
      timezone: 'Asia/Kolkata',
      currentVersion: 1,
      deletedAt: null,
      isActive: true,
    };
    const prisma = makeWorkspaceMockPrisma({
      workspaceTz: 'Asia/Kolkata',
      assignments: [
        {
          id: 'asg-night',
          workspaceId: 'ws-a',
          scopeType: 'EMPLOYEE',
          employeeId: 'emp-a',
          isActive: true,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveTo: null,
          shift: nightShift,
          rotationPattern: null,
        },
      ],
      shifts: [nightShift],
    });
    const svc = new AttendanceReconciliationService(prisma);

    // Month-end overnight: 2026-11-30 22:00 IST -> 2026-12-01 06:00 IST
    const monthIn = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-11-30T16:30:00.000Z'), // 22:00 IST Nov 30
      'CHECK_IN',
    );
    expect(monthIn.dateKey).toBe('2026-11-30');

    // Exact midnight clock-in during overnight shift (2026-12-01 00:00 IST = 2026-11-30T18:30:00Z)
    const midnightIn = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-11-30T18:30:00.000Z'),
      'CHECK_IN',
    );
    expect(midnightIn.dateKey).toBe('2026-11-30');

    const monthOut = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-12-01T00:30:00.000Z'), // 06:00 IST Dec 1
      'CHECK_OUT',
    );
    expect(monthOut.dateKey).toBe('2026-11-30');

    // Late check-out after overnight end (07:30 IST Dec 1 = 02:00Z Dec 1)
    const lateOut = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-12-01T02:00:00.000Z'),
      'CHECK_OUT',
    );
    expect(lateOut.dateKey).toBe('2026-11-30');

    // Fresh morning check-in with NO open yesterday punch at 07:55 IST Dec 1 must NOT map back to Nov 30!
    const freshMorningIn = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-12-01T02:25:00.000Z'), // 07:55 IST Dec 1
      'CHECK_IN',
    );
    expect(freshMorningIn.dateKey).toBe('2026-12-01');

    // Year-end overnight: 2026-12-31 22:00 IST -> 2027-01-01 06:00 IST
    const yearIn = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-12-31T16:30:00.000Z'),
      'CHECK_IN',
    );
    const yearOut = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2027-01-01T00:30:00.000Z'),
      'CHECK_OUT',
    );
    expect(yearIn.dateKey).toBe('2026-12-31');
    expect(yearOut.dateKey).toBe('2026-12-31');

    // Verify 8h elapsed duration stays unified on Nov 30 (7h net after 60m break)
    const calc = calculateAttendanceOutcome({
      dateKey: '2026-11-30',
      timeZone: 'Asia/Kolkata',
      now: new Date('2026-12-01T00:30:00.000Z'),
      rawCheckInAt: new Date('2026-11-30T16:30:00.000Z'),
      rawCheckOutAt: new Date('2026-12-01T00:30:00.000Z'),
      shift: monthIn.shift,
      policy: basePolicy,
      isHoliday: false,
      isWeeklyOff: false,
    });
    expect(calc.workMinutes).toBe(420); // 480 gross - 60 break
    expect(calc.payableUnits).toBe(1);
    expect(calc.lateMinutes).toBe(0);
  });

  it('UT-02b: preserves open overnight workDate and pinned shift even when Dec 1 roster changes to Day shift', async () => {
    const nightShift = {
      id: 'shift-night',
      code: 'NIGHT',
      name: 'Night',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      paidBreakMinutes: 0,
      graceMinutes: 10,
      earlyDepartureGraceMinutes: 0,
      minWorkMinutes: 420,
      overtimeThresholdMinutes: 420,
      weeklyOffDays: [6, 7],
      timezone: 'Asia/Kolkata',
      currentVersion: 1,
      deletedAt: null,
      isActive: true,
    };
    const dayShift = {
      ...nightShift,
      id: 'shift-day',
      code: 'DAY',
      name: 'Day',
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '18:00',
      isOvernight: false,
    };
    const prisma = makeWorkspaceMockPrisma({
      workspaceTz: 'Asia/Kolkata',
      shifts: [nightShift, dayShift],
      rosterEntries: {
        '2026-11-30': { id: 'r-1', shiftId: 'shift-night', shift: nightShift, publishState: 'PUBLISHED' },
        '2026-12-01': { id: 'r-2', shiftId: 'shift-day', shift: dayShift, publishState: 'PUBLISHED' },
      },
      recordsByDateKey: {
        '2026-11-30': {
          id: 'rec-nov30',
          checkInAt: new Date('2026-11-30T16:30:00.000Z'),
          checkOutAt: null,
          shiftId: 'shift-night',
          shiftVersion: 1,
          sessions: [{ id: 's-1', sessionType: 'WORK', startedAt: new Date('2026-11-30T16:30:00.000Z'), endedAt: null }],
        },
      },
    });
    const svc = new AttendanceReconciliationService(prisma);

    // Late checkout at 06:30 IST Dec 1 after open session on Nov 30 (even though Dec 1 roster is DAY!)
    const outRes = await svc.resolveOperationalDateKeyForEmployee(
      'ws-a',
      baseEmp,
      new Date('2026-12-01T01:00:00.000Z'), // 06:30 IST Dec 1
      'CHECK_OUT',
    );
    expect(outRes.dateKey).toBe('2026-11-30');
    expect(outRes.shift.id).toBe('shift-night');
  });

  it('UT-02c: handles shift ending at exact midnight (16:00-00:00) and midnight-start shift (00:00-08:00)', () => {
    const eveningShift: ResolvedShiftConfig = {
      id: 's-eve',
      code: 'EVE',
      name: 'Evening to Midnight',
      shiftType: 'FIXED',
      startTime: '16:00',
      endTime: '00:00',
      isOvernight: false, // inferred because 00:00 < 16:00
      breakMinutes: 60,
      graceMinutes: 10,
      minWorkMinutes: 420,
      overtimeThresholdMinutes: 420,
      weeklyOffDays: [6, 7],
      timezone: 'Asia/Kolkata',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };
    const eveIn = localDateTimeInTzToUtc('2026-11-30', '16:00', 'Asia/Kolkata');
    const eveMidnightOut = localDateTimeInTzToUtc('2026-12-01', '00:00', 'Asia/Kolkata');
    expect(resolveOperationalDateKey(eveIn, 'Asia/Kolkata', eveningShift)).toBe('2026-11-30');
    expect(resolveOperationalDateKey(eveMidnightOut, 'Asia/Kolkata', eveningShift)).toBe('2026-11-30');

    const midnightStartShift: ResolvedShiftConfig = {
      ...eveningShift,
      id: 's-mid',
      code: 'MID_START',
      name: 'Midnight Start',
      startTime: '00:00',
      endTime: '08:00',
      isOvernight: false,
    };
    const midIn = localDateTimeInTzToUtc('2026-12-01', '00:00', 'Asia/Kolkata');
    const midOut = localDateTimeInTzToUtc('2026-12-01', '08:00', 'Asia/Kolkata');
    expect(resolveOperationalDateKey(midIn, 'Asia/Kolkata', midnightStartShift)).toBe('2026-12-01');
    expect(resolveOperationalDateKey(midOut, 'Asia/Kolkata', midnightStartShift)).toBe('2026-12-01');
  });

  it('UT-05 & UT-06: fixes DST transition localDateTimeInTzToUtc accuracy and keeps workDate invariant under shift/device timezone differences', async () => {
    // 2026-03-08 03:30 America/New_York occurs AFTER spring-forward (UTC-4), NOT UTC-5 (08:30Z)!
    const ny0330 = localDateTimeInTzToUtc('2026-03-08', '03:30', 'America/New_York');
    expect(ny0330.toISOString()).toBe('2026-03-08T07:30:00.000Z');
    // Pre-jump 00:30 EST stays UTC-5
    expect(localDateTimeInTzToUtc('2026-03-08', '00:30', 'America/New_York').toISOString()).toBe('2026-03-08T05:30:00.000Z');
    // Spring-forward missing local time 02:30 advances smoothly to 03:30 EDT
    expect(localDateTimeInTzToUtc('2026-03-08', '02:30', 'America/New_York').toISOString()).toBe('2026-03-08T07:30:00.000Z');
    // Fall-back repeated 01:30 selects deterministic first occurrence (01:30 EDT = 05:30Z)
    expect(localDateTimeInTzToUtc('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z');

    // Night shift across US spring-forward: wall-clock 22:00-06:00 (8h scheduled) has 7h actual elapsed
    const nyNightShift: ResolvedShiftConfig = {
      id: 'ny-night',
      code: 'NY_NIGHT',
      name: 'NY Night',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 0,
      graceMinutes: 10,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
      timezone: 'America/New_York',
      shiftAllowanceAmount: 0,
      shiftAllowanceMode: 'NONE',
    };
    const anchors = buildShiftWindowAnchors(nyNightShift, '2026-03-07');
    expect(anchors.startAnchor.toISOString()).toBe('2026-03-08T03:00:00.000Z'); // 22:00 EST
    expect(anchors.endAnchor.toISOString()).toBe('2026-03-08T10:00:00.000Z'); // 06:00 EDT
    expect(anchors.shiftDurationMinutes).toBe(420); // 7h actual elapsed across spring forward

    // Device TZ / OS TZ invariance: same instant in Asia/Kolkata yields identical workDate
    const punchInstant = new Date('2026-11-30T19:00:00.000Z'); // 2026-12-01 00:30 IST, 2026-11-30 11:00 PST
    expect(formatDateKeyInTz(punchInstant, 'Asia/Kolkata')).toBe('2026-12-01');
    const prisma = makeWorkspaceMockPrisma({ workspaceTz: 'Asia/Kolkata' });
    const svc = new AttendanceReconciliationService(prisma);
    const oldTz = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      const laRes = await svc.resolveOperationalDateKeyForEmployee('ws-a', baseEmp, punchInstant, 'CHECK_IN');
      process.env.TZ = 'UTC';
      const utcRes = await svc.resolveOperationalDateKeyForEmployee('ws-a', baseEmp, punchInstant, 'CHECK_IN');
      expect(laRes.dateKey).toBe('2026-12-01');
      expect(utcRes.dateKey).toBe('2026-12-01');
    } finally {
      if (oldTz === undefined) delete process.env.TZ;
      else process.env.TZ = oldTz;
    }
  });

  it('UT-07: honors workspace-configured 10:00-19:00 with 10m inclusive grace (09:59..10:10 on-time, 10:11 late)', async () => {
    const prisma = makeWorkspaceMockPrisma({
      workspaceTz: 'Asia/Kolkata',
      workStartTime: '10:00',
      workEndTime: '19:00',
      graceMinutes: 10,
      breakMinutes: 60,
    });
    const svc = new AttendanceReconciliationService(prisma);
    const effShift = await svc.resolveEffectiveShift('ws-a', baseEmp, '2026-11-18');
    const merged = mergeShiftAndAttendancePolicy(effShift.shift, basePolicy);
    expect(merged.effectiveShift.graceMinutes).toBe(10);
    expect(merged.fieldOwnership.graceMinutesOwner).toBe('POLICY_OVERRIDE');

    const checkInOutCases = [
      { hhmm: '09:59', expectedStatus: 'PRESENT', expectedLate: 0 },
      { hhmm: '10:00', expectedStatus: 'PRESENT', expectedLate: 0 },
      { hhmm: '10:09', expectedStatus: 'PRESENT', expectedLate: 0 },
      { hhmm: '10:10', expectedStatus: 'PRESENT', expectedLate: 0 }, // inclusive cutoff
      { hhmm: '10:11', expectedStatus: 'LATE', expectedLate: 1 },
    ];
    const outTime = localDateTimeInTzToUtc('2026-11-18', '19:00', 'Asia/Kolkata');

    for (const tc of checkInOutCases) {
      const inTime = localDateTimeInTzToUtc('2026-11-18', tc.hhmm, 'Asia/Kolkata');
      const outcome = calculateAttendanceOutcomeWithPolicy({
        dateKey: '2026-11-18',
        timeZone: 'Asia/Kolkata',
        now: outTime,
        rawCheckInAt: inTime,
        rawCheckOutAt: outTime,
        shift: merged.effectiveShift,
        policy: basePolicy,
        isHoliday: false,
        isWeeklyOff: false,
      });
      expect(outcome.status).toBe(tc.expectedStatus);
      expect(outcome.lateMinutes).toBe(tc.expectedLate);
    }
  });

  it('UT-11: documents and preserves Workspace Standard Hours (DEFAULT_WS) fallback when no HrmsShiftDefinition exists', async () => {
    const prisma = makeWorkspaceMockPrisma({
      workspaceTz: 'Europe/Berlin',
      workStartTime: '08:30',
      workEndTime: '17:00',
      graceMinutes: 12,
      breakMinutes: 30,
      paidBreakMinutes: 15,
    });
    const svc = new AttendanceReconciliationService(prisma);
    const res = await svc.resolveEffectiveShift('ws-a', baseEmp, '2026-11-18');
    expect(res.shift.id).toBeNull();
    expect(res.shift.code).toBe('DEFAULT_WS');
    expect(res.shift.startTime).toBe('08:30');
    expect(res.shift.endTime).toBe('17:00');
    expect(res.shift.graceMinutes).toBe(12);
    expect(res.shift.breakMinutes).toBe(30);
    expect(res.shift.paidBreakMinutes).toBe(15);
    expect(res.shift.timezone).toBe('Europe/Berlin');
  });
});
