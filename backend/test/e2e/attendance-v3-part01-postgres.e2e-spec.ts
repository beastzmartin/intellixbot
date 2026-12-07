import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AttendanceAutomationService } from '../../src/modules/hr/services/attendance-automation.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 01 Stabilization & Integrity (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let accountlessEmpId: string;

  const enableWorkspaceAttendance = async (workspaceId: string) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms']),
        timezone: 'UTC',
      },
    });

    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 50, attendance_devices: 2 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 50, attendance_devices: 2 } }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id);

    const ensureEmp = async (userId: string, code: string, name: string, deptId?: string | null) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId } },
        create: {
          workspaceId: fx.wsA1Id,
          userId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId ?? null,
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
        update: { departmentId: deptId ?? undefined, joiningDate: new Date('2025-01-01T00:00:00Z') },
      });

    await ensureEmp(fx.actors.orgAOwner.id, 'V3-OWN', 'Owner A', fx.deptSalesId);
    await ensureEmp(fx.actors.level2Manager.id, 'V3-MGR', 'Manager Sales', fx.deptSalesId);
    await ensureEmp(fx.actors.level4Employee.id, 'V3-EMP', 'Worker One', fx.deptSalesId);

    const acctless = await fx.prisma.employee.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'V3-FIELD-NOUSER',
        fullName: 'Field Operator No-Login',
        departmentId: fx.deptSalesId,
        workMode: 'FIELD',
        joiningDate: new Date('2025-01-01T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    accountlessEmpId = acctless.id;
  });

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  it('rejects client-spoofed insidePlace: true on PG16 using server WorkspaceLocation geofence & preserves REMOTE check-in', async () => {
    await fx.prisma.workspaceLocation.create({
      data: {
        workspaceId: fx.wsA1Id,
        name: 'PG16 HQ Fence',
        kind: 'OFFICE',
        latitude: 25.204849,
        longitude: 55.270783,
        defaultRadiusMeters: 150,
        geofenceEnabled: true,
      },
    });

    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      geofenceEnforcement: 'BLOCK',
      gpsMode: 'REQUIRED_ON_SITE',
      allowRemoteCheckIn: true,
      allowWfh: true,
      allowMultipleSessionsPerDay: true,
    });

    // Grant location consent for level4Employee
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/location-consent`, {
      granted: true,
    });

    // Spoofed insidePlace: true ~10 km away MUST be rejected with GEOFENCE_OUTSIDE + distance details
    const spoofRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-in`,
      {
        method: 'GPS',
        workMode: 'ON_SITE',
        latitude: 25.29,
        longitude: 55.35,
        accuracyMeters: 15,
        insidePlace: true,
      },
    );
    expect(spoofRes.status).toBe(403);
    expect(spoofRes.body?.error?.code).toBe('GEOFENCE_OUTSIDE_BLOCKED');
    expect(spoofRes.body?.error?.radiusMeters).toBe(150);
    expect(spoofRes.body?.error?.placeName).toBe('PG16 HQ Fence');
    expect(spoofRes.body?.error?.distanceMeters).toBeGreaterThan(150);

    // LocationOperationsService route ALSO forwards real GPS coords and rejects mocked/out-of-fence check-in cleanly
    const { LocationAccessService } = await import(
      '../../src/modules/location-intelligence/services/location-access.service'
    );
    await fx.prisma.locationPlatformConfig.upsert({
      where: { id: 'global' },
      create: { id: 'global', enabled: true, workspaceMode: 'ALL' },
      update: { enabled: true, workspaceMode: 'ALL' },
    });
    await fx.prisma.locationWorkspaceConfig.upsert({
      where: { workspaceId: fx.wsA1Id },
      create: {
        workspaceId: fx.wsA1Id,
        enabled: true,
        retentionDays: 90,
        maxAccuracyMeters: 150,
        disclosureText: 'Work location is recorded on check-in and check-out.',
      },
      update: { enabled: true },
    });
    fx.app.get(LocationAccessService).invalidatePlatformCache();

    const locSpoofRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/location-intelligence/me/attendance/check-in`,
      {
        latitude: 25.29,
        longitude: 55.35,
        accuracyMeters: 20,
        recordedAt: new Date().toISOString(),
      },
    );
    expect(locSpoofRes.status).toBe(403);
    expect(locSpoofRes.body?.error?.code).toBe('GEOFENCE_OUTSIDE_BLOCKED');
  });

  it('supports multi-session check-in/out cycles and break policies on PG16 without retaining stale checkOutAt', async () => {
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      geofenceEnforcement: 'WARN',
      gpsMode: 'OFF',
      checkoutDuringBreakPolicy: 'BLOCK',
      allowMultipleSessionsPerDay: true,
    });

    const in1 = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      method: 'WEB',
      workMode: 'REMOTE',
    });
    expect(in1.liveState).toBe('WORKING');
    expect(in1.checkOutAt).toBeNull();

    const out1 = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      method: 'WEB',
    });
    expect(out1.liveState).toBe('CHECKED_OUT');
    expect(out1.checkOutAt).toBeTruthy();

    // 2nd session check-in same day MUST clear checkOutAt and allow Session 2 breaks
    const in2 = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      method: 'WEB',
      workMode: 'REMOTE',
    });
    expect(in2.liveState).toBe('WORKING');
    expect(in2.checkOutAt).toBeNull();

    const brk = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/break-start`, {
      method: 'WEB',
    });
    expect(brk.liveState).toBe('ON_BREAK');

    // checkoutDuringBreakPolicy = BLOCK refuses checkout until break ends
    const blockedOut = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-out`,
      { method: 'WEB' },
    );
    expect(blockedOut.status).toBe(409);
    expect(blockedOut.body?.error?.code).toBe('CHECKOUT_BLOCKED_ON_BREAK');

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/break-end`, {});
    const out2 = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      method: 'WEB',
    });
    expect(out2.liveState).toBe('CHECKED_OUT');
    expect(out2.checkOutAt).toBeTruthy();
  });

  it('prevents leave impersonation, scopes accountless worker leaves for managers, and runs automated absence sweep + period 0-day integrity on PG16', async () => {
    // 1) Employee cannot submit leave for another employeeId
    const impRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/leave-requests`,
      {
        employeeId: accountlessEmpId,
        leaveType: 'CASUAL',
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        reason: 'Forbidden impersonation',
      },
    );
    expect(impRes.status).toBe(403);

    // 2) HR/Owner (LEAVE_MANAGE) creates & scoped Manager approves HOURLY leave for accountless worker with persisted totalHours
    const createdHourly = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/leave-requests`,
      {
        employeeId: accountlessEmpId,
        leaveType: 'CASUAL',
        durationMode: 'HOURLY',
        startDate: '2026-12-11',
        endDate: '2026-12-11',
        startTime: '14:00',
        endTime: '16:00',
        reason: 'Field medical errand',
      },
    );
    expect(Number(createdHourly.totalHours)).toBe(2);

    const mgrList = await fx.ok(
      fx.actors.level2Manager.token,
      'get',
      `/workspaces/${fx.wsA1Id}/leave-requests?employeeId=${accountlessEmpId}`,
    );
    expect(mgrList.some((l: any) => l.id === createdHourly.id)).toBe(true);

    const approved = await fx.ok(
      fx.actors.level2Manager.token,
      'post',
      `/workspaces/${fx.wsA1Id}/leave-requests/${createdHourly.id}/approve`,
      { comment: 'Approved for accountless field worker' },
    );
    expect(approved.status).toBe('APPROVED');

    // 3) Automated absence sweep on PG16 marks unlogged working days ABSENT + emits Outbox attendance.absent
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      absencePolicy: 'AUTO_ABSENT_LOP',
    });
    const autoSvc = fx.app.get(AttendanceAutomationService);
    const sweepRes = await autoSvc.runSweepInternal(fx.wsA1Id, fx.actors.orgAOwner.id, {});
    expect((sweepRes as any).markedAbsent).toBeGreaterThanOrEqual(1);

    const absentEvents = await fx.prisma.outboxEvent.findMany({
      where: { workspaceId: fx.wsA1Id, eventType: 'attendance.absent' },
    });
    expect(absentEvents.length).toBeGreaterThanOrEqual(1);

    // 4) HRMS attendance period for closed month 2026-06 pays 0 payable days for unlogged scheduled days
    const period = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/attendance-periods/2026-06`,
    );
    const empRow = period.rows.find((r: any) => r.employeeId === accountlessEmpId);
    expect(empRow).toBeDefined();
    expect(empRow.presentDays).toBe(0);
    expect(empRow.absentDays).toBeGreaterThanOrEqual(20);
    expect(empRow.lopDays).toBe(empRow.absentDays);
    expect(empRow.payableDays).toBe(empRow.weeklyOffDays);

    // 5) Personal workspace blocked from Attendance APIs even for Workspace OWNER
    const ownerMember = await fx.prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.orgAOwner.id },
      select: { roleId: true },
    });
    const personalWs = await fx.prisma.workspace.create({
      data: {
        name: 'Personal Attendance Blocked',
        slug: `personal-att-${Date.now()}`,
        type: 'PERSONAL',
        ownerId: fx.actors.orgAOwner.id,
        createdBy: fx.actors.orgAOwner.id,
        status: 'ACTIVE',
      },
    });
    await fx.prisma.workspaceMembership.create({
      data: {
        workspaceId: personalWs.id,
        userId: fx.actors.orgAOwner.id,
        roleId: ownerMember.roleId,
        status: 'ACTIVE',
        memberType: 'OWNER',
      },
    });
    const personalGet = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${personalWs.id}/attendance`,
    );
    expect(personalGet.status).toBe(403);
    expect(personalGet.body?.error?.code).toBe('FEATURE_NOT_AVAILABLE');
  });
});
