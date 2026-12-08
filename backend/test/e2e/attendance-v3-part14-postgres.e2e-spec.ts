import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';

jest.setTimeout(300_000);

describe('Attendance 3.0 Part 14 — Super Admin & Platform Governance (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let entitlements: EntitlementsService;
  let authz: AuthorizationService;
  let prevMfaOpt: string | undefined;
  let personalWorkspaceId: string;
  let createdPersonalWs = false;

  const grantAttendanceWorkspace = async (workspaceId: string) => {
    const keys = [
      'tasks',
      'projects',
      'departments',
      'employees',
      'attendance',
      'leave',
      'hrms',
      'approvals',
      'automation',
      'reports',
      'hr_reports',
      'integrations',
      'attendance_policies',
      'attendance_shifts',
      'attendance_calendar',
      'attendance_manual',
      'attendance_bulk_import',
      'attendance_field',
      'attendance_corrections',
      'attendance_geofencing',
      'attendance_qr',
      'attendance_selfie',
      'attendance_offline',
      'attendance_overtime',
      'attendance_automation',
    ];
    const plan =
      (await fx.prisma.subscriptionPlan.findFirst({ where: { code: 'ENTERPRISE' } })) ||
      (await fx.prisma.subscriptionPlan.findFirst({ where: { status: 'PUBLISHED' } })) ||
      (await fx.prisma.subscriptionPlan.create({
        data: {
          code: 'ATT_P14_PLAN',
          name: 'Part 14 Governance Plan',
          currency: 'INR',
          monthlyMinor: 10000,
          annualMinor: 100000,
          status: 'PUBLISHED',
        },
      }));
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        billingMode: 'PLAN',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { seats: 50, attendance_devices: 10 } }),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: 50, attendance_devices: 10 } }),
      },
      update: {
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        status: 'ACTIVE',
        billingMode: 'PLAN',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { seats: 50, attendance_devices: 10 } }),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: 50, attendance_devices: 10 } }),
      },
    });
    const enabledModulesJson = JSON.stringify([
      'tasks',
      'projects',
      'departments',
      'employees',
      'attendance',
      'leave',
      'hrms',
      'approvals',
      'automation',
      'reports',
      'integrations',
      'billing',
      'activity',
    ]);
    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: enabledModulesJson },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabledModules: enabledModulesJson },
      update: { enabledModules: enabledModulesJson },
    });
    entitlements.invalidate(workspaceId);
    authz.invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    try {
      prevMfaOpt = process.env.PLATFORM_ADMIN_MFA_OPTIONAL;
      process.env.PLATFORM_ADMIN_MFA_OPTIONAL = 'true';
      fx = await createHierarchyRbacFixture();
      entitlements = fx.app.get(EntitlementsService);
      authz = fx.app.get(AuthorizationService);

      await grantAttendanceWorkspace(fx.wsA1Id);

      // Promote orgAOwner as Platform Owner in this isolated fixture
      const platformOwnerRole = await fx.prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
      await fx.prisma.platformAdmin.upsert({
        where: { userId: fx.actors.orgAOwner.id },
        create: { userId: fx.actors.orgAOwner.id, roleId: platformOwnerRole.id, isPrimaryOwner: true, status: 'ACTIVE' },
        update: { status: 'ACTIVE' },
      });
      await fx.prisma.session.updateMany({
        where: { userId: fx.actors.orgAOwner.id },
        data: { lastAuthenticatedAt: new Date(Date.now() + 3600_000), mfaVerifiedAt: new Date() },
      });

      // Ensure a Personal workspace exists for privacy/isolation verification
      const existingPersonal = await fx.prisma.workspace.findFirst({
        where: { ownerId: fx.actors.orgAOwner.id, type: 'PERSONAL', deletedAt: null },
      });
      if (existingPersonal) {
        personalWorkspaceId = existingPersonal.id;
      } else {
        const createdPersonal = await fx.prisma.workspace.create({
          data: {
            name: 'Private Personal Task WS',
            slug: `p14-personal-${Date.now()}`,
            type: 'PERSONAL',
            ownerId: fx.actors.orgAOwner.id,
            createdBy: fx.actors.orgAOwner.id,
          },
        });
        personalWorkspaceId = createdPersonal.id;
        createdPersonalWs = true;
      }

      // Ensure employee profiles exist in wsA1Id
      for (const [u, code, name] of [
        [fx.actors.orgAOwner.id, 'P14-OWN', 'Owner Governance'],
        [fx.actors.level2Manager.id, 'P14-MGR', 'Manager Governance'],
        [fx.actors.level4Employee.id, 'P14-EMP', 'Employee Governance'],
      ] as const) {
        await fx.prisma.employee.upsert({
          where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: u } },
          create: { workspaceId: fx.wsA1Id, userId: u, employeeCode: code, fullName: name, departmentId: fx.deptSalesId, status: 'ACTIVE' },
          update: { departmentId: fx.deptSalesId, status: 'ACTIVE' },
        });
      }
    } catch (err) {
      console.error('P14_BEFORE_ALL_ERR:', err);
      throw err;
    }
  });

  afterAll(async () => {
    try {
      // Restore safe global defaults so shared dev state stays clean
      if (fx?.actors?.orgAOwner?.token) {
        await fx
          .call(fx.actors.orgAOwner.token, 'put', '/platform/attendance/config', {
            enabled: true,
            allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
            defaultOfflineMaxHours: 72,
            maxOfflineBatchSize: 200,
            maxBulkOperationRecords: 500,
            maxImportRows: 2000,
            maxPoliciesPerWorkspace: 50,
            maxShiftsPerWorkspace: 100,
            maxLocationsPerWorkspace: 200,
            maxTrustedDevicesPerEmployee: 5,
            enforceMockLocationBlock: false,
            minDeviceTrustMode: 'OFF',
            requireSelfieChallenge: false,
            locationConsentRequired: true,
            expiredAccess: 'INHERIT',
            reason: 'Restore clean default Attendance platform settings after Part 14 E2E',
          })
          .catch(() => null);
      }
      if (createdPersonalWs && personalWorkspaceId && fx?.prisma) {
        await fx.prisma.workspace.delete({ where: { id: personalWorkspaceId } }).catch(() => null);
      }
      await fx?.teardown();
    } finally {
      if (prevMfaOpt === undefined) delete process.env.PLATFORM_ADMIN_MFA_OPTIONAL;
      else process.env.PLATFORM_ADMIN_MFA_OPTIONAL = prevMfaOpt;
    }
  });

  it('exposes enriched overview, auto-synced feature flags, and excludes Personal workspaces + PII', async () => {
    const overview = await fx.ok(fx.actors.orgAOwner.token, 'get', '/platform/attendance/overview');
    expect(overview.billingModule?.code).toBe('ATTENDANCE_MANAGEMENT');
    expect(overview.metrics).toBeDefined();
    expect(overview.integrations).toBeDefined();
    const flagKeys = (overview.flags || []).map((f: any) => f.key);
    expect(flagKeys).toEqual(
      expect.arrayContaining([
        'attendance',
        'attendance_policies',
        'attendance_shifts',
        'attendance_calendar',
        'attendance_manual',
        'attendance_bulk_import',
        'attendance_field',
      ]),
    );

    const listRes = await fx.ok(fx.actors.orgAOwner.token, 'get', '/platform/attendance/workspaces');
    expect(Array.isArray(listRes.items)).toBe(true);
    const hasPersonal = listRes.items.some((w: any) => w.workspaceId === personalWorkspaceId || w.workspaceType === 'PERSONAL');
    expect(hasPersonal).toBe(false);
    const sample = listRes.items.find((w: any) => w.workspaceId === fx.wsA1Id);
    expect(sample).toBeDefined();
    expect(sample.fullName).toBeUndefined();
    expect(sample.email).toBeUndefined();
    expect(sample.phoneNumber).toBeUndefined();

    // Inspecting a Personal workspace returns 403 PERSONAL_WORKSPACE_PROTECTED
    const personalDetail = await fx.call(fx.actors.orgAOwner.token, 'get', `/platform/attendance/workspaces/${personalWorkspaceId}`);
    expect(personalDetail.status).toBe(403);
    expect(personalDetail.body?.error?.code).toBe('PERSONAL_WORKSPACE_PROTECTED');

    // Unauthorized workspace user blocked from Super Admin endpoints
    const nonAdmin = await fx.call(fx.actors.level4Employee.token, 'get', '/platform/attendance/workspaces');
    expect(nonAdmin.status).toBe(403);
  });

  it('enforces global platform limits, non-overridable security floors, and capacity caps across Policies, Shifts, Locations & Offline/Bulk', async () => {
    const updatedCfg = await fx.ok(fx.actors.orgAOwner.token, 'put', '/platform/attendance/config', {
      enabled: true,
      allowedMethods: ['WEB', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'], // MOBILE disabled globally!
      defaultOfflineMaxHours: 24,
      maxOfflineBatchSize: 1,
      maxPoliciesPerWorkspace: 1,
      maxShiftsPerWorkspace: 1,
      maxLocationsPerWorkspace: 1,
      maxBulkOperationRecords: 1,
      maxImportRows: 2,
      maxTrustedDevicesPerEmployee: 1,
      enforceMockLocationBlock: true,
      minDeviceTrustMode: 'REQUIRED_EXISTING',
      requireSelfieChallenge: true,
      locationConsentRequired: true,
      expiredAccess: 'READ_ONLY',
      reason: 'Part 14 E2E strict ceilings and floors verification',
    });
    expect(updatedCfg.platformPolicy.maxPoliciesPerWorkspace).toBe(1);
    expect(updatedCfg.platformPolicy.enforceMockLocationBlock).toBe(true);

    // 1. Mobile channel disabled globally -> ANDROID punch blocked while WEB stays available
    const mobileBlocked = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      platform: 'ANDROID',
      workMode: 'ON_SITE',
    });
    expect(mobileBlocked.status).toBe(403);
    expect(mobileBlocked.body?.error?.code).toBe('MOBILE_ATTENDANCE_DISABLED');

    // 2. Non-overridable security floors cannot be loosened at workspace settings
    const weakenMock = await fx.call(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      mockLocationPolicy: 'ALLOW_LOG',
    });
    expect(weakenMock.status).toBe(400);
    expect(weakenMock.body?.error?.code).toBe('MOCK_LOCATION_POLICY_LOCKED_BY_PLATFORM');

    const weakenTrust = await fx.call(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      deviceTrustMode: 'OFF',
    });
    expect(weakenTrust.status).toBe(400);
    expect(weakenTrust.body?.error?.code).toBe('DEVICE_TRUST_FLOOR_VIOLATION');

    const exceedOffline = await fx.call(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      offlineMaxAgeHours: 48,
    });
    expect(exceedOffline.status).toBe(400);
    expect(exceedOffline.body?.error?.code).toBe('OFFLINE_WINDOW_EXCEEDS_PLATFORM_MAX');

    // 3. Read workspace settings includes governance summary + locks
    const wsSettings = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/settings`);
    expect(wsSettings.platformLocks?.mockLocationBlockLocked).toBe(true);
    expect(wsSettings.governance?.channels?.mobileEnabled).toBe(false);
    expect(wsSettings.governance?.channels?.webEnabled).toBe(true);

    // 4. Policy count cap (1) blocks 2nd policy
    const pol1 = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies`, {
      code: 'P14_POL_1',
      name: 'Part 14 Policy 1',
      rules: { graceMinutes: 10 },
    });
    if (pol1.status === 201) {
      const pol2 = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/policies`, {
        code: 'P14_POL_2',
        name: 'Part 14 Policy 2',
        rules: { graceMinutes: 10 },
      });
      expect(pol2.status).toBe(403);
      expect(pol2.body?.error?.code).toBe('PLAN_LIMIT_REACHED');
    }

    // 5. Location count cap (1)
    const existingLocs = await fx.prisma.workspaceLocation.count({ where: { workspaceId: fx.wsA1Id, archivedAt: null } });
    if (existingLocs === 0) {
      await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
        name: 'HQ Office',
        kind: 'OFFICE',
        latitude: 12.9716,
        longitude: 77.5946,
        radiusMeters: 200,
      });
    }
    const locOverCap = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
      name: 'Overflow Branch',
      kind: 'BRANCH',
      latitude: 12.975,
      longitude: 77.599,
      radiusMeters: 200,
    });
    expect(locOverCap.status).toBe(403);
    expect(locOverCap.body?.error?.code).toBe('PLAN_LIMIT_REACHED');

    // 6. Offline batch limit (1) & Bulk records limit (1)
    try {
      const offlineTooBig = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/offline-sync`, {
        events: [
          { idempotencyKey: 'p14-off-1', eventType: 'CHECK_IN', occurredAt: new Date().toISOString() },
          { idempotencyKey: 'p14-off-2', eventType: 'CHECK_OUT', occurredAt: new Date().toISOString() },
        ],
      });
      expect(offlineTooBig.status).toBe(400);
      expect(offlineTooBig.body?.error?.code).toBe('OFFLINE_BATCH_LIMIT_EXCEEDED');

      const empRow = await fx.prisma.employee.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      });
      const bulkTooBig = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/bulk/preview`, {
        actionType: 'CORRECT_PUNCHES',
        reason: 'Part 14 E2E bulk record ceiling validation',
        items: [
          { employeeId: empRow.id, date: '2026-12-01' },
          { employeeId: empRow.id, date: '2026-12-02' },
        ],
      });
      expect(bulkTooBig.status).toBe(400);
      expect(bulkTooBig.body?.error?.code).toBe('BULK_RECORD_LIMIT_EXCEEDED');
    } finally {
      // Relax floors for subsequent workflows while keeping MOBILE re-enabled
      await fx.ok(fx.actors.orgAOwner.token, 'put', '/platform/attendance/config', {
        allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
        enforceMockLocationBlock: false,
        minDeviceTrustMode: 'OFF',
        requireSelfieChallenge: false,
        maxPoliciesPerWorkspace: 50,
        maxShiftsPerWorkspace: 50,
        maxLocationsPerWorkspace: 50,
        maxBulkOperationRecords: 100,
        maxOfflineBatchSize: 100,
        reason: 'Restore standard test limits',
      });
    }
  });

  it('supports per-workspace overrides, suspension, safe maintenance recovery & subscription lifecycle without corrupting open sessions', async () => {
    // Employee checks in normally via WEB (creating an active open session)
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      geofenceEnforcement: 'ALLOW',
      gpsMode: 'OFF',
      qrVerificationMode: 'OFF',
      selfieVerificationMode: 'OFF',
      deviceTrustMode: 'OFF',
    });
    const checkedIn = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      platform: 'WEB',
      workMode: 'REMOTE',
      idempotencyKey: `p14-in-${Date.now()}`,
    });
    expect(checkedIn.checkInAt).toBeDefined();

    // Super Admin revokes `attendance_manual` and suspends Attendance only on wsA1Id
    const detailAfterSuspend = await fx.ok(
      fx.actors.orgAOwner.token,
      'put',
      `/platform/attendance/workspaces/${fx.wsA1Id}/governance`,
      {
        revoke: ['attendance_manual'],
        attendanceRestrictions: {
          suspended: true,
          suspensionReason: 'Audit verification hold',
        },
        reason: 'Verify non-destructive workspace Attendance suspension',
      },
    );
    expect(detailAfterSuspend.governance.available).toBe(false);
    expect(detailAfterSuspend.governance.unavailableCode).toBe('ATTENDANCE_WORKSPACE_SUSPENDED');
    expect(detailAfterSuspend.diagnostics.openSessionsCount).toBeGreaterThanOrEqual(1);

    // Suspended Attendance blocks writes while non-attendance endpoints (tasks) remain working!
    const suspendedPunch = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      platform: 'WEB',
    });
    expect(suspendedPunch.status).toBe(403);
    expect(suspendedPunch.body?.error?.code).toBe('ATTENDANCE_WORKSPACE_SUSPENDED');

    const tasksStillOk = await fx.call(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/projects`);
    expect(tasksStillOk.status).toBe(200);

    // Unsuspend workspace Attendance (keeping `attendance_manual` revoked)
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/platform/attendance/workspaces/${fx.wsA1Id}/governance`, {
      revoke: ['attendance_manual'],
      attendanceRestrictions: { suspended: false, suspensionReason: null },
      reason: 'Lift Attendance hold after audit',
    });

    // `attendance_manual` override denial stays active
    const empRow = await fx.prisma.employee.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
    });
    const manualDenied = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/manual/preview`,
      {
        employeeId: empRow.id,
        date: new Date().toISOString().slice(0, 10),
        status: 'PRESENT',
      },
    );
    expect(manualDenied.status).toBe(403);
    expect(manualDenied.body?.error?.code).toBe('FEATURE_NOT_AVAILABLE');

    // Expire billing subscription cleanly -> READ allowed, WRITE blocked, open session preserved
    await fx.prisma.workspaceSubscription.update({
      where: { workspaceId: fx.wsA1Id },
      data: { status: 'EXPIRED' },
    });
    entitlements.invalidate(fx.wsA1Id);

    const readWhileExpired = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/attendance`);
    expect(Array.isArray(readWhileExpired)).toBe(true);

    const writeWhileExpired = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      platform: 'WEB',
    });
    expect(writeWhileExpired.status).toBe(403);
    expect(writeWhileExpired.body?.error?.code).toBe('WORKSPACE_READ_ONLY');

    // Reactivate subscription & restore full overrides -> open session completes check-out cleanly!
    await fx.prisma.workspaceSubscription.update({
      where: { workspaceId: fx.wsA1Id },
      data: { status: 'ACTIVE' },
    });
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/platform/attendance/workspaces/${fx.wsA1Id}/governance`, {
      revoke: [],
      reason: 'Restore full Attendance access after subscription renewal',
    });

    const checkedOut = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      platform: 'WEB',
      idempotencyKey: `p14-out-${Date.now()}`,
    });
    expect(checkedOut.checkOutAt).toBeDefined();

    // Run Safe Maintenance actions & verify hash-chained Audit Log
    const cacheMaint = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/platform/attendance/workspaces/${fx.wsA1Id}/maintenance`,
      { action: 'INVALIDATE_GOVERNANCE_CACHE', reason: 'Post-renewal cache refresh' },
    );
    expect(cacheMaint.affectedCount).toBe(1);

    const recomputeMaint = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/platform/attendance/workspaces/${fx.wsA1Id}/maintenance`,
      { action: 'RECOMPUTE_ATTENDANCE_SUMMARIES', lookbackDays: 7, reason: 'Post-renewal summary recompute' },
    );
    expect(recomputeMaint.action).toBe('RECOMPUTE_ATTENDANCE_SUMMARIES');

    const auditFeed = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/platform/attendance/audit-logs?workspaceId=${fx.wsA1Id}`,
    );
    expect(auditFeed.items.length).toBeGreaterThanOrEqual(4);
    const verifyRes = await fx.ok(fx.actors.orgAOwner.token, 'get', '/platform/audit-logs/verify');
    expect(verifyRes.intact).toBe(true);
    expect(verifyRes.brokenAt).toBeNull();
  });
});
