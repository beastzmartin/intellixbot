import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AttendanceAutomationService } from '../../src/modules/hr/services/attendance-automation.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 02 Advanced Policy & Rules Engine (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let accountlessEmpId: string;
  let empAId: string;
  let mgrAId: string;
  let standAloneWsId: string;

  const enableWorkspaceAttendance = async (workspaceId: string, includeHrms = true) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform' || (includeHrms && e.group === 'HRMS')),
    ).map((e) => e.key);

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

  const errCode = (body: any) => body?.error?.code || body?.code;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id, true);
    standAloneWsId = fx.wsB1Id;
    await enableWorkspaceAttendance(standAloneWsId, false);

    const ensureEmp = async (wsId: string, userId: string, code: string, name: string, deptId?: string | null, workMode = 'ON_SITE') =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: wsId, userId } },
        create: {
          workspaceId: wsId,
          userId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId ?? null,
          workMode,
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
        update: { departmentId: deptId ?? undefined, workMode, joiningDate: new Date('2025-01-01T00:00:00Z') },
      });

    await ensureEmp(fx.wsA1Id, fx.actors.orgAOwner.id, 'P2-OWN', 'Owner A', fx.deptSalesId);
    const mgr = await ensureEmp(fx.wsA1Id, fx.actors.level2Manager.id, 'P2-MGR', 'Manager Sales', fx.deptSalesId);
    mgrAId = mgr.id;
    const worker = await ensureEmp(fx.wsA1Id, fx.actors.level4Employee.id, 'P2-EMP', 'Worker Sales', fx.deptSalesId, 'ON_SITE');
    empAId = worker.id;

    const acctless = await fx.prisma.employee.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'P2-ACCTLESS',
        fullName: 'Field Operator No-Login',
        departmentId: fx.deptOpsId,
        workMode: 'FIELD',
        employmentType: 'CONTRACT',
        joiningDate: new Date('2025-01-01T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    accountlessEmpId = acctless.id;
  });

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  it('auto-initializes default policy preserving workspace settings & works in standalone attendance workspace without HRMS', async () => {
    const listBody = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/policies`);
    expect(Array.isArray(listBody.policies)).toBe(true);
    const defPol = listBody.policies.find((p: any) => p.isDefault);
    expect(defPol).toBeTruthy();
    expect(defPol.code).toBe('DEFAULT_WS');
    expect(defPol.status).toBe('ACTIVE');

    const standBody = await fx.ok(fx.actors.orgBOwner.token, 'get', `/workspaces/${standAloneWsId}/attendance/policies`);
    expect(standBody.policies.some((p: any) => p.isDefault)).toBe(true);

    const createdStandAlone = await fx.call(
      fx.actors.orgBOwner.token,
      'post',
      `/workspaces/${standAloneWsId}/attendance/policies/from-template`,
      { templateKey: 'HYBRID_FLEX', code: 'SA_FLEX', name: 'Standalone Flex', activateImmediately: true },
    );
    expect(createdStandAlone.status).toBe(201);
    expect((createdStandAlone.body.data ?? createdStandAlone.body).status).toBe('ACTIVE');
  });

  it('enforces multi-tenancy & RBAC: cross-tenant inspection returns 403/404 and employee cannot create policies', async () => {
    const crossRes = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/policies`);
    expect([403, 404]).toContain(crossRes.status);

    const empCreate = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies`,
      { code: 'UNAUTH', name: 'Unauthorized Policy' },
    );
    expect(empCreate.status).toBe(403);
  });

  it('detects ambiguous priority overlap conflicts before assignment activation and resolves precedence + accountless workers', async () => {
    const p1Res = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies`,
      {
        code: 'SALES_STD',
        name: 'Sales Standard',
        activateImmediately: true,
        rules: {
          graceMinutes: 10,
          maxBreakCountPerDay: 2,
          regularizationSubmissionWindowDays: 5,
          maxRegularizationRequestsPerMonth: 1,
          regularizationRequireEvidence: true,
          gpsMode: 'OPTIONAL',
          verificationCombinations: {
            FIELD: [['GPS', 'SELFIE']],
          },
        },
      },
    );
    expect(p1Res.status).toBe(201);
    const p1 = p1Res.body.data ?? p1Res.body;

    const p2Res = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies`,
      {
        code: 'SALES_ALT',
        name: 'Sales Alternate',
        activateImmediately: true,
        rules: { graceMinutes: 20 },
      },
    );
    expect(p2Res.status).toBe(201);
    const p2 = p2Res.body.data ?? p2Res.body;

    const a1 = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${p1.id}/assignments`,
      { scopeType: 'DEPARTMENT', scopeTargetId: fx.deptSalesId, priority: 300 },
    );
    expect(a1.status).toBe(201);

    const conflictRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${p2.id}/assignments`,
      { scopeType: 'DEPARTMENT', scopeTargetId: fx.deptSalesId, priority: 300 },
    );
    expect(conflictRes.status).toBe(409);
    expect(errCode(conflictRes.body)).toBe('POLICY_ASSIGNMENT_CONFLICT');

    const pFieldRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies`,
      {
        code: 'FIELD_COMBO',
        name: 'Field GPS+Selfie Policy',
        activateImmediately: true,
        rules: {
          allowedWorkModes: ['FIELD', 'ON_SITE', 'REMOTE', 'HYBRID'],
          gpsMode: 'OPTIONAL',
          verificationCombinations: {
            FIELD: [['GPS', 'SELFIE']],
          },
        },
      },
    );
    expect(pFieldRes.status).toBe(201);
    const pField = pFieldRes.body.data ?? pFieldRes.body;

    const aField = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${pField.id}/assignments`,
      { scopeType: 'WORK_MODE', scopeTargetId: 'FIELD', priority: 400 },
    );
    expect(aField.status).toBe(201);

    const insp = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/attendance/policies/effective/${accountlessEmpId}`,
    );
    expect(insp.effectivePolicy.policyCode).toBe('FIELD_COMBO');
    expect(insp.effectivePolicy.verificationCombinations.FIELD).toEqual([['GPS', 'SELFIE']]);
  });

  it('enforces break category persistence, regularization deadline/quota/evidence, time-bounded waivers & my-allowances view', async () => {
    const myAllow = await fx.ok(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/attendance/policies/my-allowances`,
    );
    expect(myAllow.effectivePolicy.policyCode).toBe('SALES_STD');
    expect(myAllow.allowances.maxRegularizationRequestsPerMonth).toBe(1);

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'ON_SITE',
      method: 'WEB',
    });

    const brk = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/break-start`, {
      breakCategory: 'LUNCH',
      notes: 'Lunch hour',
    });
    expect(brk.breakCategory).toBe('LUNCH');

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/break-end`, {});
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, { method: 'WEB' });

    const staleDate = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
    const deadRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/corrections`,
      { targetDate: staleDate, reason: 'Old missed punch', proofUrl: 'https://example.com/proof.png' },
    );
    expect(deadRes.status).toBe(403);
    expect(errCode(deadRes.body)).toBe('REGULARIZATION_DEADLINE_EXCEEDED');

    const recentDate = new Date(Date.now() - 1 * 86_400_000).toISOString().slice(0, 10);
    const noProofRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/corrections`,
      { targetDate: recentDate, reason: 'Missed yesterday punch' },
    );
    expect(noProofRes.status).toBe(400);
    expect(errCode(noProofRes.body)).toBe('REGULARIZATION_EVIDENCE_REQUIRED');

    const validReg = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/corrections`,
      {
        targetDate: recentDate,
        reason: 'Missed yesterday punch with proof',
        proofUrl: 'https://example.com/ticket-123',
      },
    );
    expect(validReg.status).toBe(201);

    const quotaRes = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/corrections`,
      {
        targetDate: new Date().toISOString().slice(0, 10),
        reason: 'Second request over cap',
        proofUrl: 'https://example.com/ticket-124',
      },
    );
    expect(quotaRes.status).toBe(409);
    expect(errCode(quotaRes.body)).toBe('REGULARIZATION_MONTHLY_QUOTA_EXCEEDED');

    const waiverRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/waivers`,
      {
        employeeId: empAId,
        waiverType: 'GRACE_OVERRIDE',
        overrideRules: { graceMinutes: 45, maxRegularizationRequestsPerMonth: 5 },
        effectiveFrom: new Date(Date.now() - 86_400_000).toISOString(),
        effectiveTo: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        reason: 'Special approved exception',
      },
    );
    expect(waiverRes.status).toBe(201);

    const boostedAllow = await fx.ok(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/attendance/policies/my-allowances`,
    );
    expect(boostedAllow.effectivePolicy.graceMinutes).toBe(45);
    expect(boostedAllow.allowances.maxRegularizationRequestsPerMonth).toBe(5);
  });

  it('preserves historical policy version immutability on past records & skips LOCKED periods + promotes scheduled versions', async () => {
    const polRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies`,
      {
        code: 'VER_TEST',
        name: 'Versioned Policy',
        activateImmediately: true,
        rules: { graceMinutes: 10, overtimeEnabled: false },
      },
    );
    expect(polRes.status).toBe(201);
    const pol = polRes.body.data ?? polRes.body;

    await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${pol.id}/assignments`,
      { scopeType: 'EMPLOYEE', scopeTargetId: mgrAId, priority: 50 },
    );

    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/manual`, {
      employeeId: mgrAId,
      date: '2026-11-10',
      status: 'LATE',
      checkInAt: '2026-11-10T09:20:00.000Z',
      checkOutAt: '2026-11-10T18:00:00.000Z',
    });

    const beforeV2 = await fx.prisma.attendanceRecord.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: mgrAId, date: new Date('2026-11-10T00:00:00Z') },
    });
    expect(beforeV2?.lateMinutes).toBe(10); // 09:20 against 09:00 shift - 10m v1 grace = 10m net late
    const v1Id = (beforeV2?.calculationMeta as any)?.policyVersionId;
    expect(v1Id).toBeTruthy();

    const v2Res = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${pol.id}/versions`,
      {
        rules: { graceMinutes: 30, overtimeEnabled: true },
        changeReason: 'Increase grace to 30m in v2',
        activateImmediately: true,
      },
    );
    expect(v2Res.status).toBe(201);

    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies/recalculate-unlocked`, {
      from: '2026-11-10',
      to: '2026-11-10',
      employeeIds: [mgrAId],
      applyCurrentPolicyVersion: false,
      dryRun: false,
    });

    const stillV1 = await fx.prisma.attendanceRecord.findUnique({ where: { id: beforeV2!.id } });
    expect((stillV1?.calculationMeta as any)?.policyVersionId).toBe(v1Id);
    expect(stillV1?.lateMinutes).toBe(10);

    await fx.prisma.hrmsAttendancePeriod.create({
      data: {
        workspaceId: fx.wsA1Id,
        periodKey: '2026-11',
        periodStart: new Date('2026-11-01T00:00:00Z'),
        periodEnd: new Date('2026-11-30T23:59:59Z'),
        status: 'LOCKED',
        version: 1,
        lockedById: fx.actors.orgAOwner.id,
        lockedAt: new Date(),
      },
    });

    const lockedRecalc = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/recalculate-unlocked`,
      {
        from: '2026-11-10',
        to: '2026-11-10',
        employeeIds: [mgrAId],
        applyCurrentPolicyVersion: true,
        dryRun: false,
      },
    );
    expect(lockedRecalc.lockedSkippedCount).toBeGreaterThanOrEqual(1);
    expect(lockedRecalc.recalculatedCount).toBe(0);

    const schedRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${pol.id}/versions`,
      { rules: { graceMinutes: 35 }, changeReason: 'Scheduled v3' },
    );
    expect(schedRes.status).toBe(201);
    const schedVer = schedRes.body.data ?? schedRes.body;

    await fx.prisma.attendancePolicyVersion.update({
      where: { id: schedVer.id },
      data: { status: 'SCHEDULED', scheduledFor: new Date(Date.now() - 60_000) },
    });

    await fx.app.get(AttendanceAutomationService).triggerWorkspaceSweep(fx.actors.orgAOwner.id, fx.wsA1Id);
    const reloadedVer = await fx.prisma.attendancePolicyVersion.findUnique({ where: { id: schedVer.id } });
    expect(reloadedVer?.status).toBe('ACTIVE');
  });

  it('executes zero-side-effect simulator, enforces live GPS+SELFIE combination, and scopes manager team-overview', async () => {
    const preOutboxCount = await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id } });
    const preRecCount = await fx.prisma.attendanceRecord.count({ where: { workspaceId: fx.wsA1Id } });

    const simBody = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies/simulate`, {
      employeeId: accountlessEmpId,
      date: '2026-12-20',
      checkInAt: '2026-12-20T09:05:00Z',
      checkOutAt: '2026-12-20T18:05:00Z',
      workMode: 'FIELD',
      method: 'GPS',
      hasValidCoords: true,
      hasSelfie: false,
    });
    expect(simBody.baseline.verification.ok).toBe(false);
    expect(simBody.baseline.verification.code).toBe('VERIFICATION_COMBINATION_REQUIRED');

    const postOutboxCount = await fx.prisma.outboxEvent.count({ where: { workspaceId: fx.wsA1Id } });
    const postRecCount = await fx.prisma.attendanceRecord.count({ where: { workspaceId: fx.wsA1Id } });
    expect(postOutboxCount).toBe(preOutboxCount);
    expect(postRecCount).toBe(preRecCount);

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/location-consent`, {
      granted: true,
    });

    const fieldFail = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-in`,
      { workMode: 'FIELD', method: 'GPS', latitude: 37.7749, longitude: -122.4194, accuracyMeters: 15 },
    );
    expect(fieldFail.status).toBe(403);
    expect(errCode(fieldFail.body)).toBe('VERIFICATION_COMBINATION_REQUIRED');

    const teamOv = await fx.ok(
      fx.actors.level2Manager.token,
      'get',
      `/workspaces/${fx.wsA1Id}/attendance/policies/team-overview`,
    );
    expect(teamOv.summary.totalEmployees).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(teamOv.employees)).toBe(true);
  });
});
