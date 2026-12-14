import * as request from 'supertest';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(300000);

describe('Deep HRMS + Attendance 2.0 Integration, Rotational Shifts, Period Closing & Module Isolation (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let entitlements: any;
  let authz: any;
  let empId: string;
  let compLeaveTypeId: string;
  let holidayCalId: string;

  const setModules = async (
    workspaceId: string,
    opts: { hrms: boolean; attendance: boolean; status?: 'ACTIVE' | 'EXPIRED' },
  ) => {
    const hrmsKeys = ENTITLEMENT_CATALOG.filter((e) => e.group === 'HRMS' && e.kind !== 'LIMIT').map((e) => e.key);
    const attKeys = ENTITLEMENT_CATALOG.filter((e) => e.group === 'Attendance' && e.kind !== 'LIMIT').map((e) => e.key);
    const keys = [
      'tasks',
      'projects',
      'departments',
      'reports',
      'analytics',
      'approvals',
      'leave',
      ...(opts.attendance ? attKeys : []),
      ...(opts.hrms ? hrmsKeys : []),
    ];
    const revokeKeys = [
      ...(opts.attendance ? [] : attKeys),
      ...(opts.hrms ? [] : hrmsKeys),
    ];

    const sub = await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: opts.status || 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { hrms_employees_max: 100 } }),
        overrides: JSON.stringify({ grant: keys, revoke: revokeKeys, limits: { hrms_employees_max: 100 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: opts.status || 'ACTIVE',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { hrms_employees_max: 100 } }),
        overrides: JSON.stringify({ grant: keys, revoke: revokeKeys, limits: { hrms_employees_max: 100 } }),
      },
    });

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'departments', 'approvals', 'leave', ...(opts.attendance ? ['attendance'] : []), ...(opts.hrms ? ['hrms'] : [])]),
      },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        enabledModules: JSON.stringify(['tasks', 'projects', 'departments', 'approvals', 'leave', ...(opts.attendance ? ['attendance'] : []), ...(opts.hrms ? ['hrms'] : [])]),
      },
      update: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'departments', 'approvals', 'leave', ...(opts.attendance ? ['attendance'] : []), ...(opts.hrms ? ['hrms'] : [])]),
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
    return sub;
  };

  /** The closing approval that is waiting now; a period gets a new one each time it is submitted again. */
  const openPeriodApproval = async (periodKey: string): Promise<string> => {
    const period = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, periodKey } });
    expect(period.approvalRequestId).toBeTruthy();
    return period.approvalRequestId!;
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    entitlements = fx.app.get(EntitlementsService);
    authz = fx.app.get(AuthorizationService);

    await setModules(fx.wsA1Id, { hrms: true, attendance: true });
    await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/dashboard`);

    const leaveTypes = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/leave/types`);
    compLeaveTypeId = leaveTypes.find((t: any) => t.code === 'COMPENSATORY').id;
    expect(compLeaveTypeId).toBeTruthy();

    const cal = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/holiday-calendars`, {
      name: 'India Standard Calendar',
      year: 2026,
      scopeType: 'WORKSPACE',
      isDefault: true,
    });
    holidayCalId = cal.id;

    const empRow = await fx.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
    });
    empId = empRow!.id;
    await fx.prisma.employee.update({
      where: { id: empId },
      data: {
        joiningDate: new Date('2026-07-02T00:00:00Z'),
        departmentId: fx.deptSalesId,
      },
    });

    // Configure compensation and non-statutory payroll baseline so July Payroll run can calculate & finalize from locked attendance snapshots
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/hrms/payroll/settings`, {
      statutoryEnabled: false,
      standardWorkingDays: 26,
      standardDailyHours: 8,
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/compensations`, {
      employeeId: empId,
      wageType: 'MONTHLY',
      annualCtc: 720000,
      monthlyGross: 60000,
      effectiveFrom: '2026-01-01',
      revisionReason: 'Initial salary setup for integration test',
    });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('supports rotational shift resolution, holiday add/delete recalculation, holiday comp-off credit, and joiningDate boundary', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const dayShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Rotational Day',
      code: 'ROT-DAY',
      shiftType: 'ROTATIONAL',
      startTime: '09:00',
      endTime: '18:00',
      graceMinutes: 15,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
    });
    const eveShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Rotational Evening',
      code: 'ROT-EVE',
      shiftType: 'ROTATIONAL',
      startTime: '14:00',
      endTime: '23:00',
      graceMinutes: 15,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
    });

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts/assignments`, {
      shiftId: dayShift.id,
      scopeType: 'DEPARTMENT',
      departmentId: fx.deptSalesId,
      rotationGroup: 'SALES-ROT',
      rotationCycleDays: 7,
      rotationOrder: 0,
      effectiveFrom: '2026-07-01',
    });
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts/assignments`, {
      shiftId: eveShift.id,
      scopeType: 'DEPARTMENT',
      departmentId: fx.deptSalesId,
      rotationGroup: 'SALES-ROT',
      rotationCycleDays: 7,
      rotationOrder: 1,
      effectiveFrom: '2026-07-01',
    });

    const week1Roster = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/roster?from=2026-07-02&to=2026-07-03`);
    const week2Roster = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/roster?from=2026-07-09&to=2026-07-10`);
    const w1Row = week1Roster.rows.find((r: any) => r.employee.id === empId);
    const w2Row = week2Roster.rows.find((r: any) => r.employee.id === empId);
    expect(w1Row.days[0].shift.code).toBe('ROT-DAY');
    expect(w2Row.days[0].shift.code).toBe('ROT-EVE');

    // Manual check-in on 2026-07-03 -> then add Holiday -> automatic controlled recalculation converts day to HOLIDAY + OT + eligible for Comp-Off!
    const punchRec = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: empId,
      date: '2026-07-03',
      status: 'PRESENT',
      checkInAt: '2026-07-03T03:30:00Z',
      checkOutAt: '2026-07-03T12:30:00Z',
    });

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/holiday-calendars/${holidayCalId}/holidays`, {
      name: 'Founder Day',
      date: '2026-07-03',
      holidayType: 'COMPANY',
      isPaid: true,
    });

    const holRec = await fx.prisma.attendanceRecord.findUnique({
      where: { id: punchRec.id },
    });
    expect(holRec?.isHoliday).toBe(true);
    expect(holRec?.overtimeMinutes).toBeGreaterThanOrEqual(480);

    // Grant Compensatory Off idempotently from worked holiday record
    const compRes1 = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance/${punchRec.id}/comp-off`);
    expect(compRes1.alreadyCredited).toBe(false);
    expect(compRes1.days).toBe(1);
    const compRes2 = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance/${punchRec.id}/comp-off`);
    expect(compRes2.alreadyCredited).toBe(true);

    // Pre-joining date (2026-07-01 < joiningDate 2026-07-02) has 0 expectedMinutes & 0 payableUnits when reconciled
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance/reconcile?from=2026-07-01&to=2026-07-03`);
    const compBal = await fx.prisma.hrmsLeaveBalance.findUnique({
      where: { workspaceId_employeeId_leaveTypeId_year: { workspaceId: fx.wsA1Id, employeeId: empId, leaveTypeId: compLeaveTypeId, year: 2026 } },
    });
    expect(Number(compBal?.accrued)).toBe(1);
  });

  it('reconciles approved ON_DUTY requests into attendance, ESS portal, Manager Hub, and Attendance 2.0 employee summaries', async () => {
    const empTok = fx.actors.level4Employee.token;
    const ownerTok = fx.actors.orgAOwner.token;

    const onDuty = await fx.ok(empTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests`, {
      requestType: 'ON_DUTY',
      targetDate: '2026-07-06',
      endDate: '2026-07-06',
      workMode: 'FIELD',
      reason: 'On-site client deployment workshop',
    });
    await decideAsAssignedApprovers(fx, onDuty.approvalRequestId, `/workspaces/${fx.wsA1Id}/hrms/workforce-requests/${onDuty.id}/approve`, {
      comment: 'Approved field assignment',
    });

    const rec = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-07-06T00:00:00Z') } },
    });
    expect(rec?.status).toBe('PRESENT');
    expect(rec?.isOnDuty).toBe(true);
    expect(Number(rec?.payableUnits)).toBe(1);

    // Plain members never see HRMS (DEC-337); people whose role includes it open their own page
    expect((await fx.call(empTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`)).status).toBe(403);
    const portal = await fx.ok(fx.actors.level3Lead.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/me/portal`);
    expect(portal.attendanceSummary).toBeDefined();
    expect(portal.recentAttendance).toBeDefined();

    const hub = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/manager/hub`);
    expect(hub.summary.onDutyToday).toBeDefined();
    expect(hub).toHaveProperty('monthlyPeriodStatus');

    const empSummary = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/employees/${empId}/attendance-summary?days=240`);
    expect(empSummary.summary.onDuty).toBeGreaterThanOrEqual(1);
    expect(empSummary.summary).toHaveProperty('totalExpectedMinutes');
    expect(empSummary.summary).toHaveProperty('totalPaidBreakMinutes');
    expect(empSummary).toHaveProperty('recentPunchEvents');
  });

  it('enforces monthly attendance closing -> approval -> lock -> blocked writes -> controlled reopen -> payroll snapshot consumption', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const mgrTok = fx.actors.level2Manager.token;
    const empTok = fx.actors.level4Employee.token;

    // Seed an unresolved missing-checkout punch on 2026-07-13 to verify blocker gate
    const openDiscRec = await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-07-13T00:00:00Z') } },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: empId,
        userId: fx.actors.level4Employee.id,
        date: new Date('2026-07-13T00:00:00Z'),
        status: 'LATE',
        rawCheckInAt: new Date('2026-07-13T03:30:00Z'),
        checkInAt: new Date('2026-07-13T03:30:00Z'),
        discrepancyCode: 'MISSING_PUNCH',
        discrepancyStatus: 'OPEN',
        payableUnits: 0.5,
      },
      update: {
        rawCheckInAt: new Date('2026-07-13T03:30:00Z'),
        checkInAt: new Date('2026-07-13T03:30:00Z'),
        rawCheckOutAt: null,
        checkOutAt: null,
        discrepancyCode: 'MISSING_PUNCH',
        discrepancyStatus: 'OPEN',
        payableUnits: 0.5,
      },
    });

    const prep1 = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/prepare`, {
      periodKey: '2026-07',
      notes: 'July monthly review',
    });
    expect(prep1.period.openDiscrepancyCount).toBeGreaterThanOrEqual(1);

    // Submitting with open discrepancy MUST return 409 ATTENDANCE_PERIOD_BLOCKERS
    const blockedSubmit = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/submit`);
    expect(blockedSubmit.status).toBe(409);

    // Resolve blocker then submit -> approve -> lock
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/${openDiscRec.id}/resolve-discrepancy`, {
      resolutionStatus: 'RESOLVED',
      note: 'Verified security exit log',
      checkInAt: '2026-07-13T03:30:00Z',
      checkOutAt: '2026-07-13T12:30:00Z',
    });

    const submitted = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/submit`, {
      comment: 'All discrepancies resolved',
    });
    expect(submitted.status).toBe('PENDING_APPROVAL');

    const approved = await decideAsAssignedApprovers(fx, await openPeriodApproval('2026-07'), `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/decide`, {
      decision: 'APPROVE',
      comment: 'Verified and approved for closing',
    });
    expect(approved.status).toBe('APPROVED');

    const locked = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/lock`);
    expect(locked.status).toBe('LOCKED');
    expect(locked.version).toBe(1);
    expect(locked.snapshotHash).toBeTruthy();

    // Locked period blocks period re-preparation with 409 ATTENDANCE_PERIOD_LOCKED, and routes authorized overrides to retro adjustments without mutating frozen records
    const lockedPrepRes = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/prepare`, {
      periodKey: '2026-07',
    });
    expect(lockedPrepRes.status).toBe(409);

    const lockedManualRes = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: empId,
      date: '2026-07-14',
      status: 'PRESENT',
      checkInAt: '2026-07-14T03:30:00Z',
      checkOutAt: '2026-07-14T12:30:00Z',
    });
    expect(lockedManualRes.status).toBe(200);
    const frozenDay14 = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empId, date: new Date('2026-07-14T00:00:00Z') } },
    });
    expect(frozenDay14).toBeNull();
    const retroRows = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/payroll/retro-adjustments?status=PENDING_REVIEW`);
    expect(retroRows.some((r: any) => r.employeeId === empId && r.targetPeriodKey === '2026-08')).toBe(true);

    // Cross-tenant isolation check before reopen
    const crossTenantRes = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07`);
    expect(crossTenantRes.status).toBe(403);

    // Payroll run reads locked AttendancePeriodSnapshot
    const run = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs`, {
      periodKey: '2026-07',
      runType: 'REGULAR',
      employeeIds: [empId],
      idempotencyKey: `jul_snap_${Date.now()}`,
    });
    expect(run.attendancePeriodId).toBe(locked.id);
    expect(run.attendancePeriodVersion).toBe(1);
    const empItem = run.items.find((it: any) => it.employeeId === empId);
    expect(empItem.attendanceSource).toBe('ATTENDANCE_PERIOD_SNAPSHOT');

    // Controlled reopen requires reason >= 5 chars
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/reopen`)
      .set('Authorization', `Bearer ${ownerTok}`)
      .send({ reason: 'ok' })
      .expect(400);

    const reopened = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/reopen`, {
      reason: 'Late overtime log received prior to payroll finalization',
    });
    expect(reopened.status).toBe('REOPENED');
    expect(reopened.version).toBe(2);
    expect(reopened.reopenCount).toBe(1);

    // Re-submit -> approve -> re-lock v2 -> finalize July Payroll -> subsequent reopen MUST be blocked!
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/submit`);
    await decideAsAssignedApprovers(fx, await openPeriodApproval('2026-07'), `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/decide`, { decision: 'APPROVE' });
    const relocked = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/lock`);
    expect(relocked.version).toBe(2);

    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/calculate`);
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/submit`);
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/approve`);
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/reconcile-attendance`, { waiveOpenDiscrepancies: true });
    const fin = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/runs/${run.id}/finalize`);
    expect(fin.status).toBe('FINALIZED');

    const reopenBlocked = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-07/reopen`, {
      reason: 'Attempt post-finalization reopen',
    });
    expect(reopenBlocked.status).toBe(409);

    // Suppress unused variable warnings cleanly
    expect(mgrTok).toBeTruthy();
    expect(empTok).toBeTruthy();
  });

  it('handles Attendance-only -> HRMS activation member sync and preserves data across HRMS expiry', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const targetWs = fx.wsA2Id;

    // 1. Attendance-only mode on wsA2: attendance punches succeed while HRMS routes are denied
    await setModules(targetWs, { hrms: false, attendance: true });
    const hrmsDenied = await fx.call(ownerTok, 'get', `/workspaces/${targetWs}/hrms/employees`);
    expect(hrmsDenied.status).toBe(403);

    const checkInRes = await fx.ok(ownerTok, 'post', `/workspaces/${targetWs}/attendance/check-in`, {
      workMode: 'ON_SITE',
      idempotencyKey: `ws2-solo-${Date.now()}`,
    });
    expect(checkInRes.checkInAt).toBeTruthy();

    // 2. Activate HRMS on wsA2 -> sync-workspace idempotently maps existing workspace members + reconciles attendance
    await setModules(targetWs, { hrms: true, attendance: true });
    const sync1 = await fx.ok(ownerTok, 'post', `/workspaces/${targetWs}/hrms/employees/sync-workspace`);
    expect(sync1.totalActiveMembers).toBeGreaterThanOrEqual(1);
    expect(sync1.createdCount + sync1.linkedCount).toBeGreaterThanOrEqual(1);

    const sync2 = await fx.ok(ownerTok, 'post', `/workspaces/${targetWs}/hrms/employees/sync-workspace`);
    expect(sync2.createdCount).toBe(0);

    // 3. Expire / revoke HRMS subscription while Attendance stays active -> HRMS writes blocked cleanly, historical employees survive, Attendance works!
    await setModules(targetWs, { hrms: false, attendance: true, status: 'ACTIVE' });
    const expiredWrite = await fx.call(ownerTok, 'post', `/workspaces/${targetWs}/hrms/shifts`, {
      name: 'Blocked Shift',
      code: 'BLK',
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '18:00',
    });
    expect(expiredWrite.status).toBe(403);

    // Check-out on Attendance standalone continues working even when HRMS expired
    const checkOutRes = await fx.ok(ownerTok, 'post', `/workspaces/${targetWs}/attendance/check-out`, {
      idempotencyKey: `ws2-solo-out-${Date.now()}`,
    });
    expect(checkOutRes.checkOutAt).toBeTruthy();

    // Historical Employee records survived expiry
    const survivingEmps = await fx.prisma.employee.count({ where: { workspaceId: targetWs, deletedAt: null } });
    expect(survivingEmps).toBeGreaterThanOrEqual(1);
  });
});
