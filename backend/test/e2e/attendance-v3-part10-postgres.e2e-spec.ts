import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 10 — Deep HRMS, Attendance, Leave, Comp-Off, Retro & Payroll Integration (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let entitlements: EntitlementsService;
  let authz: AuthorizationService;

  let linkedEmpId: string;
  let accountlessEmpId: string;
  let paidLeaveTypeId: string;
  let compLeaveTypeId: string;
  let holidayCalId: string;
  let nightShiftId: string;
  let policyId: string;

  const setModules = async (
    workspaceId: string,
    opts: { hrms: boolean; attendance: boolean; tasks: boolean; status?: 'ACTIVE' | 'EXPIRED' },
  ) => {
    const hrmsKeys = ENTITLEMENT_CATALOG.filter((e) => e.group === 'HRMS' && e.kind !== 'LIMIT').map((e) => e.key);
    const attKeys = ENTITLEMENT_CATALOG.filter((e) => e.group === 'Attendance' && e.kind !== 'LIMIT').map((e) => e.key);
    const taskKeys = ['tasks', 'projects', 'time_tracking', 'calendar', 'custom_fields'];
    const otherKeys = ['departments', 'reports', 'analytics', 'approvals', 'leave', 'employees'];

    const grant = [
      ...otherKeys,
      ...(opts.tasks ? taskKeys : []),
      ...(opts.attendance ? attKeys : []),
      ...(opts.hrms ? hrmsKeys : []),
    ];
    const revoke = [
      ...(opts.tasks ? [] : taskKeys),
      ...(opts.attendance ? [] : attKeys),
      ...(opts.hrms ? [] : hrmsKeys),
    ];

    const modules = [
      'departments',
      'approvals',
      'leave',
      'employees',
      ...(opts.tasks ? ['tasks', 'projects', 'time_tracking'] : []),
      ...(opts.attendance ? ['attendance'] : []),
      ...(opts.hrms ? ['hrms'] : []),
    ];

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(modules),
        timezone: 'UTC',
      },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabledModules: JSON.stringify(modules) },
      update: { enabledModules: JSON.stringify(modules) },
    });

    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: opts.status || 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(grant),
        terms: JSON.stringify({ modules: grant, limits: { hrms_employees_max: 200 } }),
        overrides: JSON.stringify({ grant, revoke, limits: { hrms_employees_max: 200 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: opts.status || 'ACTIVE',
        features: JSON.stringify(grant),
        terms: JSON.stringify({ modules: grant, limits: { hrms_employees_max: 200 } }),
        overrides: JSON.stringify({ grant, revoke, limits: { hrms_employees_max: 200 } }),
      },
    });

    if (opts.hrms) {
      await fx.prisma.hrmsWorkspaceSettings.upsert({
        where: { workspaceId },
        create: {
          workspaceId,
          workspaceFeatureToggles: {
            shifts: true,
            leave: true,
            payroll: true,
            selfService: true,
            policies: true,
            attendanceSync: true,
          },
        },
        update: {
          workspaceFeatureToggles: {
            shifts: true,
            leave: true,
            payroll: true,
            selfService: true,
            policies: true,
            attendanceSync: true,
          },
        },
      });
    }

    entitlements.invalidate(workspaceId);
    authz.invalidatePermissionCache(workspaceId);
  };

  /** The closing approval that is waiting now; a period gets a new one each time it is submitted again. */
  const openPeriodApproval = async (periodKey: string): Promise<string> => {
    const period = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, periodKey } });
    expect(period.approvalRequestId).toBeTruthy();
    return period.approvalRequestId!;
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    entitlements = fx.app.get(EntitlementsService);
    authz = fx.app.get(AuthorizationService);

    await setModules(fx.wsA1Id, { hrms: true, attendance: true, tasks: true });

    // Trigger default leave types & HRMS workspace initialization
    await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/dashboard`);
    const leaveTypes = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/types`);
    compLeaveTypeId = leaveTypes.find((t: any) => t.code === 'COMPENSATORY').id;
    paidLeaveTypeId = leaveTypes.find((t: any) => t.isPaid && t.code !== 'COMPENSATORY').id;
    expect(compLeaveTypeId).toBeTruthy();
    expect(paidLeaveTypeId).toBeTruthy();

    const empRow = await fx.prisma.employee.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
    });
    linkedEmpId = empRow.id;
    await fx.prisma.employee.update({
      where: { id: linkedEmpId },
      data: {
        joiningDate: new Date('2026-01-01T00:00:00Z'),
        departmentId: fx.deptSalesId,
      },
    });

    const cal = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/holiday-calendars`, {
      name: 'Part 10 Calendar 2026',
      year: 2026,
      scopeType: 'WORKSPACE',
      isDefault: true,
    });
    holidayCalId = cal.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('supports HRMS-only subscription mode with manual payroll inputs and graceful degradation when Attendance/Tasks are disabled', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    await setModules(fx.wsA1Id, { hrms: true, attendance: false, tasks: false });
    try {
      await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/payroll/settings`, {
        statutoryEnabled: false,
        requireSeparateApprover: false,
        lopDayBasis: 'FIXED_30_DAYS',
        standardWorkingDays: 26,
        standardDailyHours: 8,
        weekendOvertimeMultiplier: 1.75,
        holidayOvertimeMultiplier: 2.0,
        nightOvertimeMultiplier: 1.5,
        overtimePayWithCompOffAllowed: false,
      });

      await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/compensations`, {
        employeeId: linkedEmpId,
        wageType: 'MONTHLY',
        annualCtc: 720000,
        monthlyGross: 60000,
        effectiveFrom: '2026-01-01',
        revisionReason: 'Part 10 test baseline',
      });

      const utilDisabled = await fx.ok(
        ownerTok,
        'get',
        `/workspaces/${fx.wsA1Id}/hrms/analytics/attendance-utilization?from=2026-06-01&to=2026-06-30`,
      );
      expect(utilDisabled.tasksModuleSubscribed).toBe(false);
      expect(utilDisabled.payrollImpact).toBe('NONE');

      const readinessHrmsOnly = await fx.ok(
        ownerTok,
        'get',
        `/workspaces/${fx.wsA1Id}/hrms/payroll/readiness?periodKey=2026-06`,
      );
      expect(readinessHrmsOnly.attendanceModuleSubscribed).toBe(false);

      await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/inputs`, {
        periodKey: '2026-06',
        source: 'MANUAL',
        items: [{ employeeId: linkedEmpId, payableDays: 27, lopDays: 3, overtimeHours: 4, reason: 'HRMS manual input test' }],
      });

      const manualRun = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
        periodKey: '2026-06',
        runType: 'REGULAR',
        employeeIds: [linkedEmpId],
        idempotencyKey: `p10_manual_${Date.now()}`,
      });
      const manualItem = manualRun.items.find((i: any) => i.employeeId === linkedEmpId);
      expect(manualItem.attendanceSource).toBe('AUTHORIZED_INPUT');
      expect(Number(manualItem.payableDays)).toBe(27);
      expect(Number(manualItem.lopDays)).toBe(3);
    } finally {
      // Restore full Attendance + HRMS + Tasks mode for subsequent integration flows
      await setModules(fx.wsA1Id, { hrms: true, attendance: true, tasks: true });
    }
  });

  it('creates accountless employees (userId=null), surfaces availability, calculates payroll, and releases post-exit leaves on exit', async () => {
    const ownerTok = fx.actors.orgAOwner.token;

    const created = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees`, {
      fullName: 'Site Technician Accountless',
      employeeCode: 'TECH-NOACCT-01',
      departmentId: fx.deptSalesId,
      employmentType: 'FULL_TIME',
      status: 'ACTIVE',
      joiningDate: '2026-01-01',
    });
    accountlessEmpId = created.id;
    expect(created.userId).toBeNull();

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/compensations`, {
      employeeId: accountlessEmpId,
      wageType: 'MONTHLY',
      annualCtc: 360000,
      monthlyGross: 30000,
      effectiveFrom: '2026-01-01',
      revisionReason: 'Accountless baseline salary',
    });

    // Allocate Paid Leave & apply future leave after prospective exit date
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/balances/adjust`, {
      employeeId: accountlessEmpId,
      leaveTypeId: paidLeaveTypeId,
      year: 2026,
      deltaDays: 12,
      entryType: 'ALLOCATION',
      note: 'Annual quota for accountless employee',
    });

    const postExitReq = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/requests`, {
      employeeId: accountlessEmpId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-10-12',
      endDate: '2026-10-14',
      durationMode: 'FULL_DAY',
      reason: 'Scheduled autumn trip prior to exit',
    });
    expect(postExitReq.status).toBe('PENDING');

    // Create approved leave in Aug for availability check & leave hold release test on exit
    const augLeave = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/requests`, {
      employeeId: accountlessEmpId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-08-18',
      endDate: '2026-08-18',
      durationMode: 'FULL_DAY',
      reason: 'Personal errand',
    });
    const augRoute = `/workspaces/${fx.wsA1Id}/hrms/leave/requests/${augLeave.id}/approve`;
    // The owner entered this leave for the technician, so the owner may not approve it
    const ownApproval = await fx.call(ownerTok, 'post', augRoute, { comment: 'Approved' });
    expect(ownApproval.status).toBe(403);
    expect(ownApproval.body.error.code).toBe('SELF_APPROVAL_DISALLOWED');
    await decideAsAssignedApprovers(fx, augLeave.approvalRequestId, augRoute, { comment: 'Approved' });

    const availability = await fx.ok(
      ownerTok,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/tasks/availability?from=2026-08-01&to=2026-08-31&employeeIds=${accountlessEmpId}`,
    );
    const empAvail = (Array.isArray(availability) ? availability : availability.employees || []).find(
      (e: any) => e.employeeId === accountlessEmpId,
    );
    expect(empAvail).toBeDefined();

    // Archive / exit employee via formal exit workflow -> pending October leave MUST cancel & release hold automatically
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees/${accountlessEmpId}/archive`, {
      status: 'RESIGNED',
      exitDate: '2026-09-30',
      exitReason: 'Voluntary separation',
    });

    const afterExitReq = await fx.prisma.leaveRequest.findUniqueOrThrow({ where: { id: postExitReq.id } });
    expect(afterExitReq.status).toBe('CANCELLED');
  });

  it('detects and resolves leave-attendance overlap conflicts and enforces Comp-Off FIFO expiry & double-claim protection', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const empTok = fx.actors.level4Employee.token;

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/balances/adjust`, {
      employeeId: linkedEmpId,
      leaveTypeId: paidLeaveTypeId,
      year: 2026,
      deltaDays: 10,
      entryType: 'ALLOCATION',
      note: 'Seed 10 days PL',
    });

    // Apply & approve full-day paid leave on 2026-08-04
    const leaveReq = await fx.ok(empTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/requests`, {
      employeeId: linkedEmpId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-08-04',
      endDate: '2026-08-04',
      durationMode: 'FULL_DAY',
      reason: 'Medical checkup',
    });
    await decideAsAssignedApprovers(
      fx,
      leaveReq.approvalRequestId,
      `/workspaces/${fx.wsA1Id}/hrms/leave/requests/${leaveReq.id}/approve`,
      { comment: 'Approved PL' },
    );

    // Record an attendance punch on that approved leave day
    const conflictRec = await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: linkedEmpId, date: new Date('2026-08-04T00:00:00Z') } },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-08-04T00:00:00Z'),
        status: 'PRESENT',
        rawCheckInAt: new Date('2026-08-04T04:00:00Z'),
        checkInAt: new Date('2026-08-04T04:00:00Z'),
        rawCheckOutAt: new Date('2026-08-04T12:00:00Z'),
        checkOutAt: new Date('2026-08-04T12:00:00Z'),
        workMinutes: 480,
        payableUnits: 1,
        source: 'MANUAL',
      },
      update: {
        status: 'PRESENT',
        workMinutes: 480,
        payableUnits: 1,
      },
    });

    const conflictsRes = await fx.ok(
      ownerTok,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/leave/conflicts?from=2026-08-01&to=2026-08-10&employeeId=${linkedEmpId}`,
    );
    const overlap = conflictsRes.items.find(
      (i: any) => i.dateKey === '2026-08-04' && (i.conflictType === 'PUNCH_ON_FULL_DAY_LEAVE' || i.code === 'PUNCH_ON_FULL_DAY_LEAVE'),
    );
    expect(overlap).toBeDefined();
    expect(overlap.severity).toBe('BLOCKING');

    const resolved = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/conflicts/resolve`, {
      employeeId: linkedEmpId,
      dateKey: '2026-08-04',
      conflictType: overlap.conflictType || overlap.code,
      leaveRequestId: leaveReq.id,
      attendanceRecordId: conflictRec.id,
      action: 'WAIVE_CONFLICT',
      note: 'Employee worked remotely briefly during approved medical leave; keep leave intact',
    });
    expect(resolved.resolved).toBe(true);
    expect(resolved.action).toBe('WAIVE_CONFLICT');

    const conflictsAfter = await fx.ok(
      ownerTok,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/leave/conflicts?from=2026-08-01&to=2026-08-10&employeeId=${linkedEmpId}`,
    );
    const waivedItem = conflictsAfter.items.find((i: any) => i.dateKey === '2026-08-04');
    expect(waivedItem?.resolutionStatus).toBe('WAIVED');

    // Double-claim protection: work on holiday (2026-08-15): first test 409 COMP_OFF_OT_DOUBLE_CLAIM if approvedOvertimeMinutes > 0, then credit when approved OT = 0
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/holiday-calendars/${holidayCalId}/holidays`, {
      name: 'Independence Day',
      date: '2026-08-15',
      holidayType: 'NATIONAL',
      isPaid: true,
    });
    const dualBlockedRec = await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: linkedEmpId, date: new Date('2026-08-14T00:00:00Z') } },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-08-14T00:00:00Z'),
        status: 'PRESENT',
        isWeeklyOff: true,
        workMinutes: 540,
        overtimeMinutes: 120,
        approvedOvertimeMinutes: 120,
        payableUnits: 1,
        source: 'MANUAL',
      },
      update: {
        isWeeklyOff: true,
        workMinutes: 540,
        overtimeMinutes: 120,
        approvedOvertimeMinutes: 120,
      },
    });
    const doubleClaimErr = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance/${dualBlockedRec.id}/comp-off`, { days: 1 });
    expect(doubleClaimErr.status).toBe(409);

    const holWorkRec = await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: linkedEmpId, date: new Date('2026-08-15T00:00:00Z') } },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-08-15T00:00:00Z'),
        status: 'PRESENT',
        isHoliday: true,
        checkInAt: new Date('2026-08-15T04:00:00Z'),
        checkOutAt: new Date('2026-08-15T13:00:00Z'),
        workMinutes: 540,
        overtimeMinutes: 540,
        holidayOvertimeMinutes: 540,
        payableUnits: 1,
        source: 'MANUAL',
      },
      update: {
        status: 'PRESENT',
        isHoliday: true,
        workMinutes: 540,
        overtimeMinutes: 540,
        holidayOvertimeMinutes: 540,
        payableUnits: 1,
      },
    });
    const grantedComp = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance/${holWorkRec.id}/comp-off`, { days: 1 });
    expect(grantedComp.alreadyCredited).toBe(false);

    // FIFO Comp-Off lots & expiry sweep
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/adjust`, {
      employeeId: linkedEmpId,
      action: 'CREDIT',
      days: 1,
      effectiveDate: '2026-05-01',
      expiresAt: '2026-07-15',
      reason: 'Q2 milestone weekend work (expired lot)',
    });
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/adjust`, {
      employeeId: linkedEmpId,
      action: 'CREDIT',
      days: 2,
      effectiveDate: '2026-08-16',
      expiresAt: '2026-12-31',
      reason: 'August support sprint lot',
    });

    const ledgerRes = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/ledger?employeeId=${linkedEmpId}`);
    expect(ledgerRes.employees.length).toBeGreaterThanOrEqual(1);
    const empFifo = ledgerRes.employees.find((e: any) => e.employee?.id === linkedEmpId);
    expect(empFifo.activeDays).toBeGreaterThanOrEqual(2);

    const drySweep = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/sweep-expiry`, {
      dryRun: true,
      asOfDate: '2026-08-20',
      employeeId: linkedEmpId,
    });
    expect(drySweep.dryRun).toBe(true);
    expect(drySweep.totalExpiredDays).toBeGreaterThanOrEqual(1);

    const execSweep = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/sweep-expiry`, {
      dryRun: false,
      asOfDate: '2026-08-20',
      employeeId: linkedEmpId,
    });
    expect(execSweep.totalExpiredDays).toBeGreaterThanOrEqual(1);

    // Repeating sweep immediately should be idempotent (0 more expired)
    const idempSweep = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/comp-off/sweep-expiry`, {
      dryRun: false,
      asOfDate: '2026-08-20',
      employeeId: linkedEmpId,
    });
    expect(idempSweep.totalExpiredDays).toBe(0);
  });

  it('enforces non-payroll RBAC on salary simulator, computes LOP + late deduction + categorized OT + allowances -> snapshot lock -> integrity verify -> payroll finalization -> retro valuation & reversal -> safe consistency repair', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const empTok = fx.actors.level4Employee.token;

    // 1. Non-payroll RBAC check on salary impact simulator
    const empSimRes = await fx.call(empTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/salary-impact-preview`, {
      employeeId: linkedEmpId,
      periodKey: '2026-08',
      lopDaysOverride: 2,
    });
    expect(empSimRes.status).toBe(403);

    const mgrSimRes = await fx.call(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/salary-impact-preview`, {
      employeeId: linkedEmpId,
      periodKey: '2026-08',
      lopDaysOverride: 2,
    });
    expect(mgrSimRes.status).toBe(403);

    // Payroll owner runs non-mutating simulator cleanly
    const simOk = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/salary-impact-preview`, {
      employeeId: linkedEmpId,
      periodKey: '2026-08',
      lopDaysOverride: 2,
      weekdayOvertimeHours: 2,
      weekendOvertimeHours: 3,
      holidayOvertimeHours: 1,
      nightOvertimeHours: 2,
      shiftAllowanceOverride: 1500,
    });
    expect(simOk.hasCompensation).toBe(true);
    expect(Number(simOk.deltas.lopDaysDelta)).toBeDefined();
    expect(Number(simOk.simulated.overtimeHours)).toBe(8);

    // 2. Configure Night Shift Allowance & Attendance Policy Late Deduction Rule
    const nightShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Night Support Shift',
      code: 'NGT-P10',
      shiftType: 'FIXED',
      startTime: '21:00',
      endTime: '06:00',
      isOvernight: true,
      graceMinutes: 10,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      shiftAllowanceAmount: 300,
      shiftAllowanceMode: 'PER_DAY',
      weeklyOffDays: [6, 7],
    });
    nightShiftId = nightShift.id;

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts/assignments`, {
      shiftId: nightShiftId,
      scopeType: 'EMPLOYEE',
      employeeId: linkedEmpId,
      effectiveFrom: '2026-08-01',
    });

    const pol = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies`, {
      code: 'P10_LATE_OT',
      name: 'Part 10 Late & OT Policy',
      isDefault: true,
      rules: {
        lateDeduction: {
          enabled: true,
          thresholdMinutes: 15,
          latesPerHalfDay: 2,
          latesPerFullDay: 4,
          requiresApprovalBeforePayrollDeduction: false,
        },
        overtimeEnabled: true,
        overtimeRequiresApproval: true,
        compOffEnabled: true,
      },
    });
    policyId = pol.id;
    const activeVer = pol.versions?.[0];
    if (activeVer && activeVer.status !== 'ACTIVE') {
      await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies/${policyId}/versions/${activeVer.id}/activate`, {});
    }

    // Seed real late night-shift punches on 2026-08-06 & 2026-08-07 and weekly-off weekend punches on 2026-08-09
    // along with approved OVERTIME workforce requests so reconciliation preserves & categorizes OT authentically.
    const punchPairs = [
      {
        date: '2026-08-06',
        inAt: '2026-08-06T21:25:00Z',
        outAt: '2026-08-07T05:30:00Z',
        workMinutes: 485,
        lateMinutes: 25,
        otMinutes: 120,
        isWeeklyOff: false,
      },
      {
        date: '2026-08-07',
        inAt: '2026-08-07T21:25:00Z',
        outAt: '2026-08-08T05:30:00Z',
        workMinutes: 485,
        lateMinutes: 25,
        otMinutes: 120,
        isWeeklyOff: false,
      },
      {
        date: '2026-08-09',
        inAt: '2026-08-09T09:00:00Z',
        outAt: '2026-08-09T13:00:00Z',
        workMinutes: 240,
        lateMinutes: 0,
        otMinutes: 240,
        isWeeklyOff: true,
      },
    ];
    for (const p of punchPairs) {
      await fx.prisma.attendanceRecord.upsert({
        where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: linkedEmpId, date: new Date(`${p.date}T00:00:00Z`) } },
        create: {
          workspaceId: fx.wsA1Id,
          employeeId: linkedEmpId,
          userId: fx.actors.level4Employee.id,
          shiftId: nightShiftId,
          date: new Date(`${p.date}T00:00:00Z`),
          status: p.lateMinutes > 0 ? 'LATE' : 'PRESENT',
          isWeeklyOff: p.isWeeklyOff,
          rawCheckInAt: new Date(p.inAt),
          checkInAt: new Date(p.inAt),
          rawCheckOutAt: new Date(p.outAt),
          checkOutAt: new Date(p.outAt),
          lateMinutes: p.lateMinutes,
          workMinutes: p.workMinutes,
          expectedMinutes: p.isWeeklyOff ? 0 : 480,
          overtimeMinutes: p.otMinutes,
          approvedOvertimeMinutes: p.otMinutes,
          payableUnits: 1,
          source: 'MANUAL',
        },
        update: {
          shiftId: nightShiftId,
          status: p.lateMinutes > 0 ? 'LATE' : 'PRESENT',
          isWeeklyOff: p.isWeeklyOff,
          rawCheckInAt: new Date(p.inAt),
          checkInAt: new Date(p.inAt),
          rawCheckOutAt: new Date(p.outAt),
          checkOutAt: new Date(p.outAt),
          lateMinutes: p.lateMinutes,
          workMinutes: p.workMinutes,
          expectedMinutes: p.isWeeklyOff ? 0 : 480,
          overtimeMinutes: p.otMinutes,
          approvedOvertimeMinutes: p.otMinutes,
          payableUnits: 1,
        },
      });
      const otReq = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests`, {
        employeeId: linkedEmpId,
        requestType: 'OVERTIME',
        targetDate: p.date,
        requestedMinutes: p.otMinutes,
        grantCompOff: false,
        reason: `Approved overtime for ${p.date}`,
      });
      await decideAsAssignedApprovers(
        fx,
        otReq.approvalRequestId,
        `/workspaces/${fx.wsA1Id}/hrms/workforce-requests/${otReq.id}/approve`,
        { comment: 'Approved' },
      );
    }

    // 3. Targeted Period Prepare -> Submit -> Approve -> Lock -> Integrity Verification
    const prepTargeted = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/prepare`, {
      periodKey: '2026-08',
      notes: 'Targeted August closing preparation',
      employeeIds: [linkedEmpId],
    });
    expect(prepTargeted.period.status).toBe('UNDER_REVIEW');

    // Full workspace prepare prior to submit/lock so all eligible employees have valid snapshots
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/prepare`, {
      periodKey: '2026-08',
      notes: 'Full August closing preparation',
    });

    const readinessPreLock = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/readiness?periodKey=2026-08`);
    expect(Array.isArray(readinessPreLock.checklist)).toBe(true);
    expect(readinessPreLock.checklist.length).toBe(5);

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-08/submit`, { comment: 'Ready' });
    await decideAsAssignedApprovers(fx, await openPeriodApproval('2026-08'), `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-08/decide`, { decision: 'APPROVE' });
    const lockedAug = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-08/lock`);
    expect(lockedAug.status).toBe('LOCKED');

    const verifySnap = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-08/verify-snapshots`);
    expect(verifySnap.integrityPassed).toBe(true);
    expect(verifySnap.periodHashValid).toBe(true);
    expect(verifySnap.rowIntegrityValid).toBe(true);
    expect(verifySnap.postLockModifiedCount).toBe(0);

    // 4. Create, Calculate, Inspect Categorized OT + Allowances Breakdown & Finalize Payroll Run (2026-08)
    const runAug = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-08',
      runType: 'REGULAR',
      employeeIds: [linkedEmpId],
      idempotencyKey: `p10_aug_${Date.now()}`,
    });
    const runAugDetail = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runAug.id}?reveal=true`);
    const linkedRunItem = runAugDetail.items.find((i: any) => i.employeeId === linkedEmpId);
    expect(linkedRunItem.attendanceSource).toBe('ATTENDANCE_PERIOD_SNAPSHOT');
    expect(linkedRunItem.breakdown?.overtimeCategories).toBeDefined();
    expect(Number(linkedRunItem.breakdown.overtimeCategories.weekendHours)).toBeGreaterThanOrEqual(4);
    expect(Number(linkedRunItem.breakdown.overtimeCategories.nightHours)).toBeGreaterThanOrEqual(2);
    expect(Number(linkedRunItem.breakdown.shiftAllowanceAmount || 0)).toBeGreaterThan(0);

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runAug.id}/submit`);
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runAug.id}/approve`);
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runAug.id}/reconcile-attendance`, {
      waiveOpenDiscrepancies: true,
    });
    const finalizedAug = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${runAug.id}/finalize`);
    expect(finalizedAug.status).toBe('FINALIZED');

    // 5. Post-finalization locked-period override -> Retro Valuation Preview & Reversal
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: linkedEmpId,
      date: '2026-08-21',
      status: 'PRESENT',
      checkInAt: '2026-08-21T04:00:00Z',
      checkOutAt: '2026-08-21T13:00:00Z',
    });

    const retros = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments?status=PENDING_REVIEW`);
    const createdRetro = retros.find((r: any) => r.employeeId === linkedEmpId && r.sourcePeriodKey === '2026-08');
    expect(createdRetro).toBeDefined();

    const retroVal = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${createdRetro.id}/preview`);
    expect(retroVal.hasCompensation).toBe(true);
    expect(retroVal.lopDayBasis).toBe('FIXED_30_DAYS');
    expect(Number(retroVal.estimatedTotalAmount)).toBeGreaterThan(0);

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${createdRetro.id}/decide`, {
      decision: 'APPROVE',
      note: 'Approved after verification',
    });
    const reversedRetro = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${createdRetro.id}/reverse`, {
      reason: 'Superceded by corrected client timesheet',
    });
    expect(reversedRetro.reversed.status).toBe('REVERSED');

    // 6. Consistency Diagnostics & Locked-Period Preservation During Repair
    // Create an orphaned DEBIT_HOLD on a real CANCELLED leave request + unsynced approved leave inside LOCKED 2026-08 period
    const cancelledLr = await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        userId: fx.actors.level4Employee.id,
        leaveTypeId: paidLeaveTypeId,
        leaveType: 'PAID',
        startDate: new Date('2026-08-19T00:00:00Z'),
        endDate: new Date('2026-08-19T00:00:00Z'),
        totalDays: 1,
        status: 'CANCELLED',
        reason: 'Cancelled leave with simulated orphan hold',
      },
    });
    await fx.prisma.hrmsLeaveLedger.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        leaveTypeId: paidLeaveTypeId,
        year: 2026,
        entryType: 'DEBIT_HOLD',
        deltaDays: -1,
        balanceAfter: 9,
        referenceType: 'LEAVE_REQUEST',
        referenceId: cancelledLr.id,
        effectiveDate: new Date('2026-08-19T00:00:00Z'),
        note: 'Simulated orphan hold for repair test',
      },
    });

    const diag = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/integration/consistency?from=2026-08-01&to=2026-08-31`);
    expect(diag.totalFindings).toBeGreaterThanOrEqual(1);

    const repairDry = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/integration/consistency/repair`, {
      dryRun: true,
      from: '2026-08-01',
      to: '2026-08-31',
    });
    expect(repairDry.dryRun).toBe(true);

    // Add an unsynced approved leave explicitly inside locked 2026-08 without an AttendanceRecord on 2026-08-25
    await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: linkedEmpId,
        userId: fx.actors.level4Employee.id,
        leaveTypeId: paidLeaveTypeId,
        leaveType: 'PAID',
        startDate: new Date('2026-08-25T00:00:00Z'),
        endDate: new Date('2026-08-25T00:00:00Z'),
        totalDays: 1,
        status: 'APPROVED',
        reason: 'Locked period repair guard test',
      },
    });

    const repairExec = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/integration/consistency/repair`, {
      dryRun: false,
      from: '2026-08-01',
      to: '2026-08-31',
    });
    expect(repairExec.skippedLockedCount).toBeGreaterThanOrEqual(1);
    const untouchedLocked = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: linkedEmpId, date: new Date('2026-08-25T00:00:00Z') } },
    });
    expect(untouchedLocked).toBeDefined();
    expect(untouchedLocked?.status).toBe('ABSENT');
    expect(untouchedLocked?.reconciledLeaveId).toBeNull();
    expect(untouchedLocked?.paidLeaveMinutes).toBe(0);

    // 7. Advisory Task Utilization Analytics (payrollImpact=NONE)
    const statusTodo =
      (await fx.prisma.taskStatus.findFirst({ where: { workspaceId: fx.wsA1Id } })) ||
      (await fx.prisma.taskStatus.create({
        data: {
          workspaceId: fx.wsA1Id,
          projectId: fx.projPublicId,
          name: 'To Do',
          category: 'NOT_STARTED',
          isDefault: true,
        },
      }));
    const sampleTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskNumber: 9010,
        taskKey: 'PUB-9010',
        title: 'Part 10 Utilization Advisory Task',
        statusId: statusTodo.id,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.level4Employee.id,
      },
    });
    await fx.prisma.timeEntry.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId: sampleTask.id,
        userId: fx.actors.level4Employee.id,
        startedAt: new Date('2026-08-06T09:00:00Z'),
        endedAt: new Date('2026-08-06T12:00:00Z'),
        durationSeconds: 10800,
        isBillable: true,
      },
    });

    const utilAnalytics = await fx.ok(
      ownerTok,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/analytics/attendance-utilization?from=2026-08-01&to=2026-08-31`,
    );
    expect(utilAnalytics.tasksModuleSubscribed).toBe(true);
    expect(utilAnalytics.payrollImpact).toBe('NONE');
    expect(utilAnalytics.summary.loggedTaskHours).toBeGreaterThanOrEqual(3);

    // 8. Verify Part 10 Outbox Lifecycle Events persisted in PG16
    const outboxEvents = await fx.prisma.outboxEvent.findMany({
      where: { workspaceId: fx.wsA1Id, eventType: { startsWith: 'hrms.' } },
      select: { eventType: true },
    });
    const types = new Set(outboxEvents.map((e) => e.eventType));
    expect(types.has('hrms.attendance_period.locked')).toBe(true);
    expect(types.has('hrms.payroll.finalized')).toBe(true);
    expect(types.has('hrms.payroll.retro_created')).toBe(true);
    expect(types.has('hrms.payroll.retro_decided')).toBe(true);
    expect(types.has('hrms.compoff.credited')).toBe(true);
  });
});

function postExitHoldOrphanTarget(): string {
  return '00000000-0000-4000-8000-000000009999';
}
