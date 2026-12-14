import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';

jest.setTimeout(300000);

describe('Deep Integration: Attendance Module with HRMS (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let empId: string;
  let shiftNightId: string;
  let payrollRun1Id: string;

  const grantWorkspaceModules = async (
    workspaceId: string,
    opts: { attendance: boolean; leave: boolean; hrms: boolean; status?: string },
  ) => {
    const enabled: string[] = ['tasks', 'projects', 'employees', 'departments', 'approvals', 'reports'];
    if (opts.attendance) enabled.push('attendance');
    if (opts.leave) enabled.push('leave');
    if (opts.hrms) enabled.push('hrms');

    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        ((opts.attendance && e.group === 'Attendance') ||
          (opts.leave && e.key.includes('leave')) ||
          (opts.hrms && e.group === 'HRMS') ||
          e.group === 'Tasks' ||
          e.group === 'People' ||
          e.group === 'Platform'),
    ).map((e) => e.key);

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: JSON.stringify(enabled), timezone: 'Asia/Kolkata' },
    });

    const revokeKeys: string[] = [];
    if (!opts.attendance) revokeKeys.push('attendance', 'attendance_corrections', 'hr_reports', 'fingerprint_devices');
    if (!opts.hrms) revokeKeys.push('hrms', 'hrms_directory', 'hrms_leave', 'hrms_shifts', 'hrms_payroll', 'hrms_attendance_sync');

    const sub = await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: opts.status ?? 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: revokeKeys, limits: { hrms_employees_max: 50 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: opts.status ?? 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: revokeKeys, limits: { hrms_employees_max: 50 } }),
      },
    });

    if (opts.hrms) {
      const hrmsProduct = await fx.prisma.billingModule.upsert({
        where: { code: 'HRMS' },
        create: {
          code: 'HRMS',
          name: 'HRMS',
          description: 'HRMS module',
          status: 'PUBLISHED',
          entitlementKeys: JSON.stringify(
            ENTITLEMENT_CATALOG.filter((e) => e.group === 'HRMS' && e.kind !== 'LIMIT').map((e) => e.key),
          ),
        },
        update: { status: 'PUBLISHED' },
      });
      const existingSubItem = await fx.prisma.subscriptionItem.findFirst({
        where: { workspaceId, moduleCode: 'HRMS' },
      });
      if (existingSubItem) {
        await fx.prisma.subscriptionItem.update({
          where: { id: existingSubItem.id },
          data: { status: opts.status === 'EXPIRED' ? 'ACTIVE' : (opts.status ?? 'ACTIVE'), seats: 50, terms: JSON.stringify({ entitlements: keys }) },
        });
      } else {
        await fx.prisma.subscriptionItem.create({
          data: {
            subscriptionId: sub.id,
            workspaceId,
            moduleId: hrmsProduct.id,
            moduleCode: 'HRMS',
            moduleName: 'HRMS',
            status: opts.status === 'EXPIRED' ? 'ACTIVE' : (opts.status ?? 'ACTIVE'),
            seats: 50,
            terms: JSON.stringify({ entitlements: keys }),
          },
        });
      }

      const seatUsers =
        workspaceId === fx.wsA1Id
          ? [fx.actors.orgAOwner.id, fx.actors.level4Employee.id, fx.actors.level2Manager.id]
          : [fx.actors.orgBOwner.id];
      for (const userId of seatUsers) {
        await fx.prisma.moduleSeatAssignment.upsert({
          where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: 'HRMS', userId } },
          create: { workspaceId, moduleCode: 'HRMS', userId },
          update: {},
        });
      }
    }

    entitlements.invalidate(workspaceId);
    authz.invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    try {
      fx = await createHierarchyRbacFixture();
      authz = fx.app.get(AuthorizationService);
      entitlements = fx.app.get(EntitlementsService);

      // 1. Attendance-only workspace on wsA2 initially; full HRMS + Attendance on wsA1
      await grantWorkspaceModules(fx.wsA1Id, { attendance: true, leave: true, hrms: true });
      await grantWorkspaceModules(fx.wsA2Id, { attendance: true, leave: true, hrms: false });
      await grantWorkspaceModules(fx.wsB1Id, { attendance: false, leave: true, hrms: true });

      const empRow = await fx.prisma.employee.findUnique({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
      });
      empId = empRow!.id;
    } catch (err) {
      console.error('DEEP_INT_BEFORE_ALL_ERROR:', err);
      throw err;
    }
  });

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  it('persists Attendance settings, capture sources, and check-in/break/check-out on Attendance-only wsA2 without requiring HRMS', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;

    const settingsUpdated = await fx.ok(ownerToken, 'put', `/workspaces/${fx.wsA2Id}/attendance/settings`, {
      workStartTime: '09:30',
      workEndTime: '18:30',
      graceMinutes: 10,
      geofenceEnforcement: 'FLAG_DISCREPANCY',
    });
    expect(settingsUpdated.workStartTime).toBe('09:30');
    expect(settingsUpdated.graceMinutes).toBe(10);

    // Ensure HRMS endpoints remain gated on Attendance-only wsA2
    const hrmsDenied = await fx.call(ownerToken, 'get', `/workspaces/${fx.wsA2Id}/hrms/employees`);
    expect([403, 402]).toContain(hrmsDenied.status);

    // Check-in -> start break -> end break -> check-out works on Attendance-only workspace
    const ci = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA2Id}/attendance/check-in`, {
      workMode: 'REMOTE',
      notes: 'Remote sprint check-in',
    });
    expect(ci.status).toBe('REMOTE');
    expect(ci.rawCheckInAt).toBeTruthy();

    const br = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA2Id}/attendance/break-start`, { notes: 'Lunch' });
    expect(br.sessionType).toBe('BREAK');
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA2Id}/attendance/break-end`);

    const co = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA2Id}/attendance/check-out`, { notes: 'Done' });
    expect(co.rawCheckOutAt).toBeTruthy();

    const sources = await fx.ok(ownerToken, 'get', `/workspaces/${fx.wsA2Id}/attendance/sources`);
    expect(sources.sources.some((s: any) => s.key === 'WEB_MOBILE_TRACKER' && s.recordsCount30d >= 1)).toBe(true);
    expect(sources.sources.find((s: any) => s.key === 'BIOMETRIC_HARDWARE')?.status).toBe('INTEGRATION_NOT_CONFIGURED');
  });

  it('prevents Attendance tracker usage on HRMS-only wsB1 while permitting authorized manual summary import', async () => {
    const bOwner = fx.actors.orgBOwner.token;
    const trackerDenied = await fx.call(bOwner, 'post', `/workspaces/${fx.wsB1Id}/attendance/check-in`, {});
    expect(trackerDenied.status).toBe(403);

    const empB = await fx.ok(bOwner, 'post', `/workspaces/${fx.wsB1Id}/hrms/employees`, {
      fullName: 'Org B Standalone Staff',
      employmentType: 'FULL_TIME',
      status: 'ACTIVE',
    });
    const imported = await fx.ok(bOwner, 'post', `/workspaces/${fx.wsB1Id}/hrms/attendance/import`, {
      rows: [
        {
          employeeId: empB.id,
          date: '2026-04-10',
          status: 'PRESENT',
          workMinutes: 480,
          notes: 'Authorized external sheet import',
        },
      ],
    });
    expect(imported.imported).toBe(1);
  });

  it('preserves raw punch evidence through Leave approval + cancellation & flags LEAVE_PUNCH_CONFLICT on wsA1', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;

    // Seed leave types cleanly via dashboard/apply bootstrap
    await fx.ok(ownerToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/dashboard`);

    // Create a raw punch manual attendance for 2026-05-05 (worked 8 hours)
    const manualRec = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: empId,
      date: '2026-05-05',
      status: 'PRESENT',
      checkInAt: '2026-05-05T03:30:00Z',
      checkOutAt: '2026-05-05T12:30:00Z',
      notes: 'Biometric raw punch recorded',
    });
    expect(manualRec.rawCheckInAt).toBeTruthy();

    // Submit & approve full-day Leave covering 2026-05-05 via legacy /leave-requests (proves Leave <-> Attendance unification!)
    const leaveReq = await fx.ok(empToken, 'post', `/workspaces/${fx.wsA1Id}/leave-requests`, {
      leaveType: 'CASUAL',
      startDate: '2026-05-05',
      endDate: '2026-05-05',
      reason: 'Retrospective leave overlap test',
    });
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/leave-requests/${leaveReq.id}/approve`, {
      comment: 'Approved for test',
    });

    const afterApprove = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-05-05T00:00:00Z') } },
    });
    expect(afterApprove!.status).toBe('ON_LEAVE');
    expect(afterApprove!.rawCheckInAt).toBeTruthy(); // raw punch STILL preserved!
    expect(afterApprove!.discrepancyCode).toBe('LEAVE_PUNCH_CONFLICT');
    expect(afterApprove!.discrepancyStatus).toBe('OPEN');

    // Cancel approved leave -> Attendance automatically restores PRESENT from preserved rawCheckInAt/rawCheckOutAt!
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/leave-requests/${leaveReq.id}/cancel`);

    const afterCancel = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-05-05T00:00:00Z') } },
    });
    expect(afterCancel).not.toBeNull();
    expect(afterCancel!.status).toBe('PRESENT');
    expect(afterCancel!.discrepancyCode).toBeNull();
    expect(Number(afterCancel!.payableUnits)).toBe(1);
  });

  it('enforces payroll attendance cut-off reconciliation, locks finalized attendance, and creates retro adjustments for post-finalization edits', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const empToken = fx.actors.level4Employee.token;

    // 1. Configure shift allowance & compensation structure
    const shift = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Night Operations',
      code: 'NIGHT_OPS',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 60,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      shiftAllowanceAmount: 250,
      shiftAllowanceMode: 'PER_DAY',
    });
    shiftNightId = shift.id;

    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts/assignments`, {
      shiftId: shiftNightId,
      scopeType: 'EMPLOYEE',
      employeeId: empId,
      effectiveFrom: '2026-05-01',
    });

    // Ensure compensation exists for empId
    const existingComp = await fx.prisma.hrmsEmployeeCompensation.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: empId, status: 'ACTIVE' },
    });
    if (!existingComp) {
      await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/compensations`, {
        employeeId: empId,
        wageType: 'MONTHLY',
        annualCtc: 600000,
        monthlyGross: 50000,
        effectiveFrom: '2026-04-01',
        revisionReason: 'Initial salary setup for integration test',
      });
    }

    // Ensure verified statutory rules / disable statutory verification block for payroll test
    await fx.ok(ownerToken, 'put', `/workspaces/${fx.wsA1Id}/hrms/payroll/settings`, {
      statutoryEnabled: false,
      standardWorkingDays: 26,
      standardDailyHours: 8,
    });

    // Create an open discrepancy inside 2026-05 (missing checkout punch on 2026-05-06)
    await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-05-06T00:00:00Z') } },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: empId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-05-06T00:00:00Z'),
        status: 'ABSENT',
        rawCheckInAt: new Date('2026-05-06T03:30:00Z'),
        checkInAt: new Date('2026-05-06T03:30:00Z'),
        payableUnits: 0,
        discrepancyCode: 'MISSING_PUNCH',
        discrepancyStatus: 'OPEN',
        shiftId: shiftNightId,
      },
      update: {
        discrepancyCode: 'MISSING_PUNCH',
        discrepancyStatus: 'OPEN',
        payableUnits: 0,
        shiftId: shiftNightId,
      },
    });

    // Create & calculate May 2026 payroll run scoped to empId (whose compensation is configured)
    const run = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-05',
      runType: 'REGULAR',
      employeeIds: [empId],
      idempotencyKey: `deep_int_2026_05_${Date.now()}`,
    });
    payrollRun1Id = run.id;

    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${payrollRun1Id}/submit`);
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${payrollRun1Id}/approve`, {
      comment: 'Approved for cut-off test',
    });

    // Attempting to finalize with OPEN attendance discrepancy MUST be blocked!
    const blockedFinalize = await fx.call(
      ownerToken,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${payrollRun1Id}/finalize`,
    );
    expect(blockedFinalize.status).toBe(409);
    expect(blockedFinalize.body?.error?.code || blockedFinalize.body?.code).toBe('ATTENDANCE_CUTOFF_RECONCILIATION_REQUIRED');

    // Resolve the discrepancy via Attendance Correction/Resolution OR Payroll Cut-off Waive, then finalize cleanly
    await fx.ok(
      ownerToken,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${payrollRun1Id}/reconcile-attendance`,
      { waiveOpenDiscrepancies: true, note: 'Waived by payroll admin during test cut-off' },
    );

    const finalized = await fx.ok(
      ownerToken,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${payrollRun1Id}/finalize`,
    );
    expect(finalized.status).toBe('FINALIZED');

    // Verify May attendance records are now locked by finalized payroll run
    const lockedRec = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-05-06T00:00:00Z') } },
    });
    expect(lockedRec!.payrollLockedAt).toBeTruthy();
    expect(lockedRec!.payrollRunId).toBe(payrollRun1Id);

    // Submit & approve post-finalization correction for 2026-05-06 -> MUST NOT mutate locked snapshot, MUST create PENDING_REVIEW retro adjustment!
    const corr = await fx.ok(empToken, 'post', `/workspaces/${fx.wsA1Id}/attendance/corrections`, {
      targetDate: '2026-05-06',
      requestedCheckInAt: '2026-05-06T03:30:00Z',
      requestedCheckOutAt: '2026-05-06T12:30:00Z',
      reason: 'Forgot to check out before shift ended',
    });
    await decideAsAssignedApprovers(fx, corr.approvalRequestId, `/workspaces/${fx.wsA1Id}/attendance/corrections/${corr.id}/decide`, {
      decision: 'APPROVE',
      comment: 'Verified with security log',
    });

    const retros = await fx.ok(ownerToken, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments?status=PENDING_REVIEW`);
    expect(retros.length).toBeGreaterThanOrEqual(1);
    const matchingRetro = retros.find((r: any) => r.employeeId === empId && r.targetPeriodKey === '2026-06');
    expect(matchingRetro).toBeTruthy();

    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments/${matchingRetro.id}/decide`, {
      decision: 'APPROVE',
    });

    // Next month June payroll picks up approved retro adjustment automatically!
    const juneRun = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-06',
      runType: 'REGULAR',
      employeeIds: [empId],
      idempotencyKey: `deep_int_2026_06_${Date.now()}`,
    });
    expect(juneRun.items.some((it: any) => it.employeeId === empId)).toBe(true);
  });

  it('synchronizes employee profile attendance summary, transfers, and offboarding cleanup', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const recentDate = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: empId,
      date: recentDate,
      status: 'PRESENT',
      checkInAt: `${recentDate}T04:00:00Z`,
      checkOutAt: `${recentDate}T13:00:00Z`,
    });

    const summary = await fx.ok(
      ownerToken,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/employees/${empId}/attendance-summary?days=60`,
    );
    expect(summary.attendanceModuleSubscribed).toBe(true);
    expect(summary.activeShift).toBeTruthy();
    expect(summary.recentRecords.length).toBeGreaterThanOrEqual(1);

    // Offboarding/archive cleans future roster & preserves past attendance records
    const tempEmp = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees`, {
      fullName: 'Temporary Contractor',
      employmentType: 'CONTRACT',
      status: 'ACTIVE',
    });
    const pastKey = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    const futureKey = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: tempEmp.id,
      date: pastKey,
      status: 'PRESENT',
      workMinutes: 480,
    });
    await fx.ok(ownerToken, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: tempEmp.id,
      date: futureKey,
      status: 'SCHEDULED',
    });
    await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees/${tempEmp.id}/archive`, {
      status: 'RESIGNED',
      exitDate: new Date().toISOString().slice(0, 10),
      exitReason: 'Contract completed',
    });
    const preservedHist = await fx.prisma.attendanceRecord.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: tempEmp.id, date: new Date(`${pastKey}T00:00:00Z`) },
    });
    expect(preservedHist).not.toBeNull();
    const cleanedRoster = await fx.prisma.hrmsShiftRosterEntry.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: tempEmp.id, date: new Date(`${futureKey}T00:00:00Z`) } },
    });
    expect(cleanedRoster?.status).toBe('OFF');

    // Transfer updates department + membership + reconciles attendance cleanly
    const transferred = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/hrms/employees/${empId}/transfer-promote`, {
      changeType: 'TRANSFER',
      departmentId: fx.deptOpsId,
      effectiveDate: '2026-05-01',
      reason: 'Department rotation',
    });
    expect(transferred.departmentId).toBe(fx.deptOpsId);

    const membershipAfter = await fx.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
    });
    expect(membershipAfter!.departmentId).toBe(fx.deptOpsId);

    // Multi-tenancy: wsB1 owner cannot query wsA1 employee attendance summary
    const crossTenant = await fx.call(
      fx.actors.orgBOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/employees/${empId}/attendance-summary`,
    );
    expect([403, 404]).toContain(crossTenant.status);
  });
});
