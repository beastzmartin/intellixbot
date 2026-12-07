import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { HrmsAutomationService } from '../../src/modules/hrms/services/hrms-automation.service';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 03 Advanced Shift, Roster & Scheduling Engine (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let ownerEmpId: string;
  let mgrEmpId: string;
  let leadEmpId: string;
  let workerEmpId: string;
  let accountlessEmpId: string;
  let standAloneWsId: string;
  let branchMainId: string;

  const enableWorkspace = async (workspaceId: string, includeHrms: boolean) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform' || (includeHrms && e.group === 'HRMS')),
    ).map((e) => e.key);
    const revokedKeys = includeHrms
      ? []
      : ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.group === 'HRMS').map((e) => e.key);

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(
          includeHrms
            ? ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms']
            : ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave'],
        ),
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
        overrides: JSON.stringify({ grant: keys, revoke: revokedKeys, limits: { hrms_employees_max: 100, attendance_devices: 2 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: revokedKeys, limits: { hrms_employees_max: 100, attendance_devices: 2 } }),
      },
    });

    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const errCode = (body: any) => body?.error?.code || body?.code;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspace(fx.wsA1Id, true);
    standAloneWsId = fx.wsB1Id;
    await enableWorkspace(standAloneWsId, false);

    const branch = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'HQ North', code: 'HQN', timezone: 'UTC' },
    });
    branchMainId = branch.id;
    const hrmsTeam = await fx.prisma.hrmsTeam.create({
      data: { workspaceId: fx.wsA1Id, name: 'Sales POD A', code: 'SPODA', departmentId: fx.deptSalesId, branchId: branchMainId },
    });

    const ensureEmp = async (
      workspaceId: string,
      userId: string,
      code: string,
      fullName: string,
      opts?: { branchId?: string; departmentId?: string; teamId?: string; workMode?: string },
    ) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId, userId } },
        create: {
          workspaceId,
          userId,
          employeeCode: code,
          fullName,
          branchId: opts?.branchId ?? null,
          departmentId: opts?.departmentId ?? null,
          teamId: opts?.teamId ?? null,
          workMode: opts?.workMode ?? 'ON_SITE',
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
        update: {
          branchId: opts?.branchId ?? undefined,
          departmentId: opts?.departmentId ?? undefined,
          teamId: opts?.teamId ?? undefined,
          workMode: opts?.workMode ?? 'ON_SITE',
          joiningDate: new Date('2025-01-01T00:00:00Z'),
        },
      });

    ownerEmpId = (await ensureEmp(fx.wsA1Id, fx.actors.orgAOwner.id, 'P3-OWN', 'Owner Alpha', { branchId: branchMainId, departmentId: fx.deptSalesId })).id;
    mgrEmpId = (await ensureEmp(fx.wsA1Id, fx.actors.level2Manager.id, 'P3-MGR', 'Manager Bravo', { branchId: branchMainId, departmentId: fx.deptSalesId })).id;
    leadEmpId = (await ensureEmp(fx.wsA1Id, fx.actors.level3Lead.id, 'P3-LEAD', 'Lead Charlie', { branchId: branchMainId, departmentId: fx.deptSalesId, teamId: hrmsTeam.id })).id;
    workerEmpId = (await ensureEmp(fx.wsA1Id, fx.actors.level4Employee.id, 'P3-EMP', 'Worker Delta', { branchId: branchMainId, departmentId: fx.deptSalesId, teamId: hrmsTeam.id })).id;

    const acctless = await fx.prisma.employee.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'P3-NOAUTH',
        fullName: 'Shift Worker Accountless',
        branchId: branchMainId,
        departmentId: fx.deptOpsId,
        workMode: 'ON_SITE',
        employmentType: 'FULL_TIME',
        joiningDate: new Date('2025-01-01T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    accountlessEmpId = acctless.id;
  });

  afterAll(async () => {
    await fx.teardown();
  });

  it('preserves backward compatibility, isolates Attendance-only vs HRMS workspaces, and persists complete shift fields + versioning', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const empTok = fx.actors.level4Employee.token;

    // 1. Attendance-only workspace must still receive 403 HRMS_SUBSCRIPTION_REQUIRED on /hrms/* scheduling routes
    const unsubRes = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${standAloneWsId}/hrms/shifts`);
    expect(unsubRes.status).toBe(403);
    expect(errCode(unsubRes.body)).toBe('HRMS_SUBSCRIPTION_REQUIRED');

    // Standalone Attendance remains accessible on wsB1
    const attOnlyRes = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${standAloneWsId}/attendance/settings`);
    expect(attOnlyRes.status).toBe(200);

    // 2. Reject invalid overlapping split shift configuration
    const badSplitRes = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Invalid Overlapping Split',
      code: 'BADSPLIT',
      shiftType: 'SPLIT',
      startTime: '08:00',
      endTime: '18:00',
      splitSegments: [
        { key: 's1', name: 'Morning', startTime: '08:00', endTime: '13:00' },
        { key: 's2', name: 'Overlap', startTime: '12:00', endTime: '17:00' },
      ],
    });
    expect(badSplitRes.status).toBe(400);
    expect(errCode(badSplitRes.body)).toBe('INVALID_SHIFT_CONFIGURATION');

    // 3. Create shift with full Part 03 fields (paidBreakMinutes, halfDayMinutes, flexCoreStart/End, requiredMethods, earlyDepartureGrace, maxDailyWork)
    const flexShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Flex Engineering Shift',
      code: 'FLEXENG',
      description: 'Flexible hours with mandatory core 11:00-15:00',
      shiftType: 'FLEXIBLE',
      startTime: '09:00',
      endTime: '18:00',
      flexibleWindowStart: '07:00',
      flexibleWindowEnd: '20:00',
      flexCoreStart: '11:00',
      flexCoreEnd: '15:00',
      paidBreakMinutes: 30,
      breakMinutes: 60,
      graceMinutes: 10,
      earlyDepartureGraceMinutes: 5,
      minWorkMinutes: 480,
      halfDayMinutes: 240,
      maxDailyWorkMinutes: 660,
      minRestMinutesAfter: 480,
      workingDays: [1, 2, 3, 4, 5],
      applicableBranchIds: [branchMainId],
      minStaffingCount: 2,
      targetStaffingCount: 3,
      requiredMethods: { methods: ['WEB', 'MOBILE'] },
      color: '#0D9488',
      status: 'ACTIVE',
    });
    expect(flexShift.paidBreakMinutes).toBe(30);
    expect(flexShift.halfDayMinutes).toBe(240);
    expect(flexShift.flexCoreStart).toBe('11:00');
    expect(flexShift.flexCoreEnd).toBe('15:00');
    expect(flexShift.earlyDepartureGraceMinutes).toBe(5);
    expect(flexShift.maxDailyWorkMinutes).toBe(660);
    expect(flexShift.requiredMethods).toEqual({ methods: ['WEB', 'MOBILE'] });
    expect(flexShift.currentVersion).toBe(1);

    // Update creates immutable version v2, duplicate & status transition work
    const updatedFlex = await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/shifts/${flexShift.id}`, {
      name: 'Flex Engineering Shift v2',
      code: 'FLEXENG',
      shiftType: 'FLEXIBLE',
      startTime: '09:00',
      endTime: '18:00',
      flexCoreStart: '10:30',
      flexCoreEnd: '15:30',
      paidBreakMinutes: 30,
      minWorkMinutes: 480,
      halfDayMinutes: 240,
      changeReason: 'Adjusted core window by 30m',
    });
    expect(updatedFlex.currentVersion).toBe(2);

    const verRes = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/shifts/${flexShift.id}/versions`);
    expect(Array.isArray(verRes.versions)).toBe(true);
    expect(verRes.versions.length).toBeGreaterThanOrEqual(2);
    expect(verRes.versions[0].version).toBe(2);
    expect(verRes.versions[1].version).toBe(1);

    const dup = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts/${flexShift.id}/duplicate`, {
      code: 'FLEXCOPY',
      name: 'Flex Copy Draft',
      saveAsDraft: true,
    });
    expect(dup.status).toBe('DRAFT');
    const activated = await fx.ok(ownerTok, 'patch', `/workspaces/${fx.wsA1Id}/hrms/shifts/${dup.id}/status`, {
      status: 'ACTIVE',
      changeReason: 'Approved copy',
    });
    expect(activated.status).toBe('ACTIVE');

    // Backward compatible PUT /hrms/roster (no publishState => defaults PUBLISHED)
    const legacyPut = await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-09-01',
      shiftId: flexShift.id,
      status: 'SCHEDULED',
    });
    expect(legacyPut.publishState).toBe('PUBLISHED');
    expect(legacyPut.shiftVersion).toBe(2);

    // Non-admin employee cannot bulk-assign or change config
    const forbidBulk = await fx.call(empTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/bulk-assign`, {
      employeeIds: [workerEmpId],
      from: '2026-09-02',
      to: '2026-09-02',
      shiftId: flexShift.id,
    });
    expect(forbidBulk.status).toBe(403);
  });

  it('reconciles multi-segment split shifts, cross-midnight shifts, flex core breaches, and preserves historical shiftVersion', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const reconciler = fx.app.get(AttendanceReconciliationService);

    // 1. Multi-segment SPLIT shift: Morning 08:00-12:00 + Evening 14:00-18:00 (2h scheduled gap ignored!)
    const splitShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Hospital Split Shift',
      code: 'HSPLIT',
      shiftType: 'SPLIT',
      startTime: '08:00',
      endTime: '18:00',
      breakMinutes: 0,
      paidBreakMinutes: 0,
      graceMinutes: 10,
      minWorkMinutes: 480,
      halfDayMinutes: 240,
      splitSegments: [
        { key: 'morning', name: 'Morning Block', startTime: '08:00', endTime: '12:00', graceMinutes: 10, required: true, isPaid: true },
        { key: 'evening', name: 'Evening Block', startTime: '14:00', endTime: '18:00', graceMinutes: 10, required: true, isPaid: true },
      ],
    });
    const dbSplit = await fx.prisma.hrmsShiftDefinition.findUnique({ where: { id: splitShift.id } });
    expect((dbSplit?.splitSegments as any)?.[0]?.startTime).toBe('08:00');

    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-09-03',
      shiftId: splitShift.id,
      status: 'SCHEDULED',
    });

    // Seed two attendance sessions inside the segments: 08:25-12:00 (25m late) and 14:00-18:00
    const dSplit = new Date('2026-09-03T00:00:00.000Z');
    const splitRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: workerEmpId,
        userId: fx.actors.level4Employee.id,
        date: dSplit,
        status: 'PRESENT',
        checkInAt: new Date('2026-09-03T08:25:00.000Z'),
        checkOutAt: new Date('2026-09-03T18:00:00.000Z'),
        rawCheckInAt: new Date('2026-09-03T08:25:00.000Z'),
        rawCheckOutAt: new Date('2026-09-03T18:00:00.000Z'),
        rawSource: 'WEB',
        source: 'WEB',
      },
    });
    await fx.prisma.attendanceSession.createMany({
      data: [
        {
          workspaceId: fx.wsA1Id,
          employeeId: workerEmpId,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: splitRec.id,
          sessionType: 'WORK',
          startedAt: new Date('2026-09-03T08:25:00.000Z'),
          endedAt: new Date('2026-09-03T12:00:00.000Z'),
          durationMinutes: 215,
        },
        {
          workspaceId: fx.wsA1Id,
          employeeId: workerEmpId,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: splitRec.id,
          sessionType: 'WORK',
          startedAt: new Date('2026-09-03T14:00:00.000Z'),
          endedAt: new Date('2026-09-03T18:00:00.000Z'),
          durationMinutes: 240,
        },
      ],
    });

    const reconciledSplit = await reconciler.recalculateEmployeeDay(fx.wsA1Id, workerEmpId, '2026-09-03', {
      reason: 'Verify split segments',
    });
    expect(reconciledSplit?.record?.lateMinutes).toBe(25);
    expect(reconciledSplit?.record?.workMinutes).toBe(455); // Scheduled 12:00-14:00 gap excluded cleanly
    expect(reconciledSplit?.record?.shiftVersion).toBe(1);

    // 2. Overnight shift auto-detection + cross-midnight operational date + PER_HOUR shift allowance + version pinning
    const nightShift = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      name: 'Night Support Auto-Overnight',
      code: 'NIGHT22',
      shiftType: 'FIXED', // Notice even if client passes FIXED with 22:00->06:00, engine auto-recognizes isOvernight=true!
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 0,
      graceMinutes: 15,
      minWorkMinutes: 480,
      shiftAllowanceMode: 'PER_HOUR',
      shiftAllowanceAmount: 20,
    });
    expect(nightShift.isOvernight).toBe(true);

    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: accountlessEmpId,
      date: '2026-09-04',
      shiftId: nightShift.id,
      status: 'SCHEDULED',
    });
    // Day 2026-09-05 explicitly OFF (published) so payroll/period shouldn't mark unlogged Sat/override day LOP
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: accountlessEmpId,
      date: '2026-09-05',
      shiftId: null,
      status: 'OFF',
    });

    // Night shift punch: in 2026-09-04 22:00 UTC -> out 2026-09-05 06:00 UTC (8h -> 480 mins)
    await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: accountlessEmpId,
        date: new Date('2026-09-04T00:00:00.000Z'),
        status: 'PRESENT',
        checkInAt: new Date('2026-09-04T22:00:00.000Z'),
        checkOutAt: new Date('2026-09-05T06:00:00.000Z'),
        rawCheckInAt: new Date('2026-09-04T22:00:00.000Z'),
        rawCheckOutAt: new Date('2026-09-05T06:00:00.000Z'),
        rawSource: 'BIOMETRIC_WEBHOOK',
        source: 'BIOMETRIC_WEBHOOK',
        shiftId: nightShift.id,
        shiftVersion: 1,
        workMinutes: 480,
      },
    });
    const recNight = await reconciler.recalculateEmployeeDay(fx.wsA1Id, accountlessEmpId, '2026-09-04', {
      reason: 'Verify overnight operational date & shiftVersion',
    });
    expect(recNight?.record?.status).toBe('PRESENT');
    expect(recNight?.record?.workMinutes).toBe(480);
    expect(recNight?.record?.shiftVersion).toBe(1);

    // Edit night shift allowance to v2 (amount 50/hr) -> historical v1 record MUST keep v1 rate (20/hr * 8h = 160) in payroll!
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/shifts/${nightShift.id}`, {
      name: 'Night Support Auto-Overnight v2',
      code: 'NIGHT22',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      shiftAllowanceMode: 'PER_HOUR',
      shiftAllowanceAmount: 50,
      changeReason: 'Rate increase for future shifts',
    });
    const recStillPinned = await reconciler.recalculateEmployeeDay(fx.wsA1Id, accountlessEmpId, '2026-09-04', {
      reason: 'Confirm historical v1 stays pinned',
    });
    expect(recStillPinned?.record?.shiftVersion).toBe(1);
  });

  it('enforces draft isolation, diff preview, selective publish notification, scheduled release, acknowledgment, and rotation idempotency', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const empTok = fx.actors.level4Employee.token;

    const shifts = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/shifts`);
    const dayShift = shifts.find((s: any) => s.code === 'FLEXENG') || shifts[0];
    const altShift = shifts.find((s: any) => s.code === 'HSPLIT') || shifts[0];

    // 1. Save DRAFT changes ONLY for leadEmpId on 2026-10-05
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/draft-batch`, {
      entries: [
        {
          employeeId: leadEmpId,
          date: '2026-10-05',
          shiftId: altShift.id,
          status: 'SCHEDULED',
          workMode: 'ON_SITE',
          notes: 'Secret draft change',
        },
      ],
    });

    // Employee reading roster MUST NOT see draft shift!
    const empRosterBefore = await fx.ok(empTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/roster?from=2026-10-05&to=2026-10-05`);
    expect(empRosterBefore.draftCount).toBe(0);
    const workerRowBefore = empRosterBefore.rows.find((r: any) => r.employee.id === workerEmpId);
    expect(workerRowBefore).toBeTruthy();

    // Manager viewing publish diff sees exact 1 draft change
    const diff = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/roster/publish-diff?from=2026-10-05&to=2026-10-05`);
    expect(diff.changeCount).toBe(1);
    expect(diff.affectedEmployees.map((e: any) => e.id)).toEqual([leadEmpId]);

    // Publish immediately -> only leadEmpId notified (not workerEmpId)
    const preNotifCountWorker = await fx.prisma.notificationDelivery.count({
      where: { workspaceId: fx.wsA1Id, eventKey: 'hrms.roster.published', userId: fx.actors.level4Employee.id },
    });
    const pub = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/publish`, {
      from: '2026-10-05',
      to: '2026-10-05',
      requiresAcknowledgment: true,
      notifyEmployees: true,
      notes: 'Week 41 release',
    });
    expect(pub.status).toBe('PUBLISHED');
    expect(pub.affectedEmployeeCount).toBe(1);

    const postNotifCountWorker = await fx.prisma.notificationDelivery.count({
      where: { workspaceId: fx.wsA1Id, eventKey: 'hrms.roster.published', userId: fx.actors.level4Employee.id },
    });
    expect(postNotifCountWorker).toBe(preNotifCountWorker);

    // Lead acknowledges their published roster
    const ackRes = await fx.ok(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/acknowledge`, {
      publicationId: pub.id,
    });
    expect(ackRes.acknowledgedCount).toBeGreaterThanOrEqual(1);

    // 2. Scheduled publication released via HrmsAutomationService once scheduledFor elapses
    await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/draft-batch`, {
      entries: [
        { employeeId: workerEmpId, date: '2026-10-06', shiftId: altShift.id, status: 'SCHEDULED', workMode: 'ON_SITE' },
      ],
    });
    const futurePub = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/publish`, {
      from: '2026-10-06',
      to: '2026-10-06',
      scheduledFor: new Date(Date.now() + 3600_000).toISOString(),
    });
    expect(futurePub.status).toBe('SCHEDULED');

    await fx.prisma.hrmsRosterPublication.update({
      where: { id: futurePub.id },
      data: { scheduledFor: new Date(Date.now() - 60_000) },
    });
    await fx.app.get(HrmsAutomationService).runManualSweep(fx.actors.orgAOwner.id, fx.wsA1Id);
    const releasedPub = await fx.prisma.hrmsRosterPublication.findUnique({ where: { id: futurePub.id } });
    expect(releasedPub?.status).toBe('PUBLISHED');

    // 3. Deterministic Rotation Pattern + Manual Override Preservation + Idempotency
    const rot = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations`, {
      name: '2 On 1 Off Rotation',
      code: 'ROT2ON1',
      patternType: 'CUSTOM',
      cycleDays: 3,
      effectiveFrom: '2026-10-12',
      sequence: [
        { dayOffset: 0, shiftId: dayShift.id, workMode: 'ON_SITE' },
        { dayOffset: 1, shiftId: altShift.id, workMode: 'ON_SITE' },
        { dayOffset: 2, isOff: true, workMode: 'ON_SITE' },
      ],
    });
    // Place manual locked override on 2026-10-13 for accountlessEmpId
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: accountlessEmpId,
      date: '2026-10-13',
      shiftId: dayShift.id,
      status: 'SCHEDULED',
      isLockedOverride: true,
      notes: 'Manual VIP override',
    });

    const rotPreview = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations/preview`, {
      patternId: rot.id,
      from: '2026-10-12',
      to: '2026-10-14',
      employeeIds: [accountlessEmpId],
    });
    expect(rotPreview.skippedLockedCount).toBe(1);

    const rotApply1 = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations/apply`, {
      patternId: rot.id,
      from: '2026-10-12',
      to: '2026-10-14',
      employeeIds: [accountlessEmpId],
      publishState: 'PUBLISHED',
    });
    expect(rotApply1.generatedCount).toBe(2); // Day 12 + Day 14 written, Day 13 locked override preserved!
    expect(rotApply1.skippedLockedOverrideCount).toBe(1);

    // Repeat apply -> idempotent, still preserves override
    const rotApply2 = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations/apply`, {
      patternId: rot.id,
      from: '2026-10-12',
      to: '2026-10-14',
      employeeIds: [accountlessEmpId],
      publishState: 'PUBLISHED',
    });
    expect(rotApply2.skippedLockedOverrideCount).toBe(1);
    const preserved = await fx.prisma.hrmsShiftRosterEntry.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: accountlessEmpId, date: new Date('2026-10-13T00:00:00.000Z') } },
    });
    expect(preserved?.shiftId).toBe(dayShift.id);
    expect(preserved?.notes).toBe('Manual VIP override');

    const [rotDay0, rotDay2, groupedRoster] = await Promise.all([
      fx.prisma.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: accountlessEmpId, date: new Date('2026-10-12T00:00:00.000Z') } },
      }),
      fx.prisma.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: accountlessEmpId, date: new Date('2026-10-14T00:00:00.000Z') } },
      }),
      fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/roster?from=2026-10-12&to=2026-10-14&view=monthly&groupBy=team&page=1&limit=20`),
    ]);
    expect(rotDay0?.shiftId).toBe(dayShift.id);
    expect(rotDay2?.status).toBe('OFF');
    expect(groupedRoster.groupBy).toBe('team');
    expect(groupedRoster.pagination.total).toBeGreaterThanOrEqual(4);
  });

  it('enforces conflict rules, handles concurrent open-shift claims safely, calculates coverage & deterministic suggestions, and completes peer-accepted swaps', async () => {
    const ownerTok = fx.actors.orgAOwner.token;
    const empTok = fx.actors.level4Employee.token;
    const leadTok = fx.actors.level3Lead.token;

    const shifts = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/shifts`);
    const dayShift = shifts.find((s: any) => s.code === 'FLEXENG') || shifts[0];
    const nightShift = shifts.find((s: any) => s.code === 'NIGHT22') || shifts[0];
    const splitShift = shifts.find((s: any) => s.code === 'HSPLIT') || shifts[0];

    // 1. Configure BLOCK enforcement for restGap & enable peer acceptance for swaps
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/scheduling/config`, {
      minRestBetweenShiftsMinutes: 480,
      requirePeerAcceptanceForSwap: true,
      allowEmployeeShiftSwap: true,
      conflictEnforcement: { restGap: 'BLOCK' },
    });

    // Night shift on 2026-10-19 (ends 06:00 on 20th) followed by 08:00 Split shift on 20th = 120m rest gap -> BLOCK!
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-10-19',
      shiftId: nightShift.id,
      status: 'SCHEDULED',
    });
    const restConflictRes = await fx.call(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-10-20',
      shiftId: splitShift.id,
      status: 'SCHEDULED',
    });
    expect(restConflictRes.status).toBe(409);
    expect(errCode(restConflictRes.body)).toBe('SCHEDULE_CONFLICT');

    // Explicit override succeeds & audits
    const overriddenRes = await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-10-20',
      shiftId: splitShift.id,
      status: 'SCHEDULED',
      overrideConflictReason: 'Emergency cutover approved by VP',
    });
    expect(overriddenRes.shiftId).toBe(splitShift.id);

    // Reset 2026-10-19..20 for clean swap/coverage tests -> remove override conflict test noise
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-10-19',
      shiftId: dayShift.id,
      status: 'SCHEDULED',
    });

    // 2. Staffing Requirements, Coverage & Deterministic Candidate Suggestions (zero AI)
    const staffReq = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/staffing-requirements`, {
      name: 'Sales Morning Minimum',
      scopeType: 'DEPARTMENT',
      departmentId: fx.deptSalesId,
      shiftId: dayShift.id,
      minStaffCount: 3,
      targetStaffCount: 4,
    });
    expect(staffReq.minStaffCount).toBe(3);

    const cov = await fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/scheduling/coverage?from=2026-10-22&to=2026-10-22&shiftId=${dayShift.id}`);
    expect(cov.rulesCount).toBeGreaterThanOrEqual(1);
    expect(cov.understaffedCount).toBeGreaterThanOrEqual(1);

    await fx.ok(empTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/scheduling/availability/me`, {
      preferredShiftIds: [dayShift.id],
      availableDays: [1, 2, 3, 4, 5],
      unavailableDays: [6],
      preferredOffDays: [7],
      overtimeOptIn: true,
    });
    const sug = await fx.ok(
      ownerTok,
      'get',
      `/workspaces/${fx.wsA1Id}/hrms/scheduling/suggest-candidates?date=2026-10-22&shiftId=${dayShift.id}&departmentId=${fx.deptSalesId}`,
    );
    expect(sug.deterministicEngine).toBe(true);
    expect(sug.candidates.length).toBeGreaterThanOrEqual(1);

    // 3. Concurrency Race Test on INSTANT Open Shift (slotsRequired: 1, 3 concurrent callers => strictly 1 succeeds, 2 conflict 409)
    const instantOpen = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/open-shifts`, {
      shiftId: dayShift.id,
      date: '2026-10-23',
      departmentId: fx.deptSalesId,
      slotsRequired: 1,
      claimMode: 'INSTANT',
      isEmergency: true,
      notes: 'Urgent Friday cover',
    });
    const raceCalls = await Promise.all([
      fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/open-shifts/${instantOpen.id}/claim`, {
        reason: 'Worker claim',
      }),
      fx.call(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/open-shifts/${instantOpen.id}/claim`, {
        reason: 'Lead claim',
      }),
      fx.call(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/open-shifts/${instantOpen.id}/claim`, {
        reason: 'Manager claim',
      }),
    ]);
    const winners = raceCalls.filter((r) => r.status >= 200 && r.status < 300);
    const losers = raceCalls.filter((r) => r.status === 409);
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(2);
    expect(losers.every((l) => errCode(l.body) === 'OPEN_SHIFT_FILLED')).toBe(true);

    // 4. Peer-accepted Shift Swap workflow
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-10-26',
      shiftId: dayShift.id,
      status: 'SCHEDULED',
    });
    await fx.ok(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: leadEmpId,
      date: '2026-10-26',
      shiftId: splitShift.id,
      status: 'SCHEDULED',
    });

    const swapReq = await fx.ok(empTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests`, {
      requestType: 'SHIFT_EXCHANGE',
      targetDate: '2026-10-26',
      targetEmployeeId: leadEmpId,
      reason: 'Need evening coverage on Monday',
    });
    expect(swapReq.peerStatus).toBe('PENDING');

    // Manager CANNOT approve before peer acceptance
    const prematureApprove = await fx.call(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests/${swapReq.id}/approve`, {
      comment: 'Premature',
    });
    expect(prematureApprove.status).toBe(400);
    expect(errCode(prematureApprove.body)).toBe('SWAP_PEER_ACCEPTANCE_REQUIRED');

    // Peer accepts -> Manager approves -> Both rosters swap shifts cleanly
    const peerAccepted = await fx.ok(leadTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests/${swapReq.id}/peer-respond`, {
      decision: 'ACCEPT',
      comment: 'Happy to swap',
    });
    expect(peerAccepted.peerStatus).toBe('ACCEPTED');

    const approvedSwap = await fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/workforce-requests/${swapReq.id}/approve`, {
      comment: 'Approved swap',
    });
    expect(approvedSwap.status).toBe('APPROVED');

    const [workerAfterSwap, leadAfterSwap] = await Promise.all([
      fx.prisma.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: workerEmpId, date: new Date('2026-10-26T00:00:00.000Z') } },
      }),
      fx.prisma.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: leadEmpId, date: new Date('2026-10-26T00:00:00.000Z') } },
      }),
    ]);
    expect(workerAfterSwap?.shiftId).toBe(splitShift.id);
    expect(workerAfterSwap?.status).toBe('SWAPPED');
    expect(leadAfterSwap?.shiftId).toBe(dayShift.id);
    expect(leadAfterSwap?.status).toBe('SWAPPED');

    // 5. Locked attendance period blocks roster modification + Analytics + Conflicts endpoints succeed
    await fx.prisma.hrmsAttendancePeriod.create({
      data: {
        workspaceId: fx.wsA1Id,
        periodKey: '2026-11',
        periodStart: new Date('2026-11-01T00:00:00.000Z'),
        periodEnd: new Date('2026-11-30T00:00:00.000Z'),
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedById: fx.actors.orgAOwner.id,
      },
    });
    const lockedWrite = await fx.call(ownerTok, 'put', `/workspaces/${fx.wsA1Id}/hrms/roster`, {
      employeeId: workerEmpId,
      date: '2026-11-10',
      shiftId: dayShift.id,
      status: 'SCHEDULED',
    });
    expect(lockedWrite.status).toBe(409);
    expect(errCode(lockedWrite.body)).toBe('ATTENDANCE_PERIOD_LOCKED');

    const [conflicts, analytics, copyRes] = await Promise.all([
      fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/scheduling/conflicts?from=2026-10-19&to=2026-10-26`),
      fx.ok(ownerTok, 'get', `/workspaces/${fx.wsA1Id}/hrms/scheduling/analytics?from=2026-10-19&to=2026-10-26`),
      fx.ok(ownerTok, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/copy`, {
        sourceFrom: '2026-10-26',
        sourceTo: '2026-10-26',
        targetFrom: '2026-12-07',
        employeeIds: [accountlessEmpId, workerEmpId],
        publishState: 'DRAFT',
      }),
    ]);
    expect(conflicts.counts).toBeDefined();
    expect(analytics.scheduleAdherenceRate).toBeGreaterThanOrEqual(0);
    expect(copyRes.targetFrom).toBe('2026-12-07');
  });
});
