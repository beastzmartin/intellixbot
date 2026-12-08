import { ForbiddenException, BadRequestException } from '@nestjs/common';
import {
  ATTENDANCE_AUTO_INHERITED_FEATURE_KEYS,
  CATALOG_BY_KEY,
} from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { AttendanceOperationsService } from '../../src/modules/hr/services/attendance-operations.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceGovernanceService } from '../../src/modules/saas/platform/attendance-governance.service';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

describe('Part 14 — Attendance Super Admin & Platform Governance (Unit)', () => {
  it('registers all granular Part 14 Attendance features and limit keys in ENTITLEMENT_CATALOG', () => {
    for (const key of ATTENDANCE_AUTO_INHERITED_FEATURE_KEYS) {
      const def = CATALOG_BY_KEY.get(key);
      expect(def).toBeDefined();
      expect(def?.available).toBe(true);
      expect(def?.group).toBe('Attendance');
    }
    for (const limitKey of [
      'attendance_policies_max',
      'attendance_shifts_max',
      'attendance_locations_max',
      'attendance_trusted_devices_per_employee_max',
      'attendance_bulk_records_max',
      'attendance_import_rows_max',
    ]) {
      const def = CATALOG_BY_KEY.get(limitKey);
      expect(def).toBeDefined();
      expect(def?.kind).toBe('LIMIT');
    }
  });

  function buildEntitlementsHarness(opts?: {
    workspaceType?: string;
    subStatus?: string;
    billingMode?: string;
    modules?: string[];
    limits?: Record<string, number | null>;
    overrides?: Record<string, any>;
    flags?: Array<{ key: string; mode: string; rules?: string | null }>;
    platformSettings?: Record<string, any>;
    usageCounts?: Record<string, number>;
  }) {
    const subModules = opts?.modules ?? ['tasks', 'attendance', 'hr_reports', 'leave'];
    const subLimits = opts?.limits ?? { seats: 25, attendance_policies_max: 100 };
    const defaultSettings: Record<string, any> = {
      'billing.expiredAccess': 'READ_ONLY',
      'billing.graceDays': 7,
      'attendance.platform.enabled': true,
      'attendance.platform.allowedMethods': ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
      'attendance.platform.defaultOfflineMaxHours': 72,
      'attendance.platform.maxOfflineBatchSize': 50,
      'attendance.platform.locationConsentRequired': true,
      'attendance.platform.maxLocationRetentionDays': 90,
      'attendance.platform.maxSelfieRetentionDays': 60,
      'attendance.platform.maxSelfieSizeKb': 1024,
      'attendance.platform.maxTrustedDevicesPerEmployee': 3,
      'attendance.platform.maxPoliciesPerWorkspace': 12,
      'attendance.platform.maxShiftsPerWorkspace': 20,
      'attendance.platform.maxLocationsPerWorkspace': 40,
      'attendance.platform.maxBulkOperationRecords': 100,
      'attendance.platform.maxImportRows': 500,
      'attendance.platform.enforceMockLocationBlock': true,
      'attendance.platform.minDeviceTrustMode': 'OPTIONAL_REGISTER',
      'attendance.platform.requireSelfieChallenge': true,
      'attendance.platform.trustedProxyCidrs': ['127.0.0.1/32'],
      'attendance.platform.expiredAccess': 'READ_ONLY',
      ...(opts?.platformSettings || {}),
    };

    const prisma: any = {
      workspace: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ws-1',
          name: 'Acme Org',
          type: opts?.workspaceType ?? 'ORGANIZATION',
          createdAt: new Date(),
        }),
      },
      workspaceSubscription: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sub-1',
          workspaceId: 'ws-1',
          status: opts?.subStatus ?? 'ACTIVE',
          billingMode: opts?.billingMode ?? 'PLAN',
          planCode: 'PRO',
          planName: 'Pro Plan',
          seats: 0,
          trialEndsAt: null,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 86_400_000),
          terms: JSON.stringify({ planCode: 'PRO', planName: 'Pro Plan', modules: subModules, limits: subLimits }),
          overrides: opts?.overrides ? JSON.stringify(opts.overrides) : null,
        }),
      },
      subscriptionPlan: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
      featureFlag: {
        findMany: jest.fn().mockResolvedValue(opts?.flags ?? []),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      attendancePolicy: { count: jest.fn().mockResolvedValue(opts?.usageCounts?.attendance_policies_max ?? 0) },
      hrmsShiftDefinition: { count: jest.fn().mockResolvedValue(opts?.usageCounts?.attendance_shifts_max ?? 0) },
      workspaceLocation: { count: jest.fn().mockResolvedValue(opts?.usageCounts?.attendance_locations_max ?? 0) },
      attendanceDeviceAdapter: { count: jest.fn().mockResolvedValue(0) },
      workspaceMembership: { count: jest.fn().mockResolvedValue(opts?.usageCounts?.seats ?? 1) },
      employee: { count: jest.fn().mockResolvedValue(1) },
      storedFileAsset: { aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 1048576 } }) },
      taskAttachment: { aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 0 } }) },
      projectAttachment: { aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 0 } }) },
      attendanceTrustedDevice: { count: jest.fn().mockResolvedValue(1) },
      locationConsent: { count: jest.fn().mockResolvedValue(1) },
      hrmsWorkforceRequest: { count: jest.fn().mockResolvedValue(0) },
      locationWorkspaceConfig: { findUnique: jest.fn().mockResolvedValue(null) },
      usageCounter: { findUnique: jest.fn().mockResolvedValue(null) },
    };

    const settings: any = {
      get: jest.fn(async (key: string) => defaultSettings[key]),
    };
    const subscriptions: any = {
      onChange: jest.fn(),
      effectiveStatus: jest.fn((sub: any) => sub.status),
      ensure: jest.fn(async () => prisma.workspaceSubscription.findUnique()),
      legacyTerms: jest.fn(() => ({ planCode: 'FREE', planName: 'Free', modules: [], limits: {} })),
    };

    const ent = new EntitlementsService(prisma, subscriptions, settings);
    return { ent, prisma, settings };
  }

  it('auto-inherits new Attendance sub-features when base attendance is granted unless explicitly revoked or flagged off', async () => {
    const { ent } = buildEntitlementsHarness({
      modules: ['tasks', 'attendance'],
      overrides: { revoke: ['attendance_manual'] },
      flags: [{ key: 'attendance_field', mode: 'MAINTENANCE', rules: null }],
    });

    const loaded = await ent.forWorkspace('ws-1');
    expect(loaded?.modules.has('attendance')).toBe(true);
    expect(loaded?.modules.has('attendance_policies')).toBe(true);
    expect(loaded?.modules.has('attendance_shifts')).toBe(true);
    expect(loaded?.modules.has('attendance_calendar')).toBe(true);
    expect(loaded?.modules.has('attendance_bulk_import')).toBe(true);
    expect(loaded?.modules.has('attendance_manual')).toBe(false);
    expect(loaded?.denied['attendance_manual']).toBe('NOT_IN_PLAN');
    expect(loaded?.modules.has('attendance_field')).toBe(false);
    expect(loaded?.denied['attendance_field']).toBe('MAINTENANCE');
  });

  it('strictly excludes Personal workspaces and enforces client channel & workspace suspension gates', async () => {
    const { ent: personalEnt } = buildEntitlementsHarness({ workspaceType: 'PERSONAL', modules: ['tasks', 'attendance'] });
    const loadedPersonal = await personalEnt.forWorkspace('ws-1');
    expect(loadedPersonal?.modules.has('attendance')).toBe(false);
    expect(loadedPersonal?.modules.has('attendance_policies')).toBe(false);
    await expect(personalEnt.assertAttendanceAccess('ws-1', 'READ')).rejects.toBeInstanceOf(ForbiddenException);

    const { ent: suspendedWsEnt } = buildEntitlementsHarness({
      overrides: { attendanceRestrictions: { suspended: true, suspensionReason: 'Policy audit hold' } },
    });
    await expect(suspendedWsEnt.assertAttendanceAccess('ws-1', 'READ')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ATTENDANCE_WORKSPACE_SUSPENDED' }),
    });

    const { ent: mobileOffEnt } = buildEntitlementsHarness({
      platformSettings: { 'attendance.platform.allowedMethods': ['WEB', 'GPS', 'MANUAL'] },
    });
    await expect(mobileOffEnt.assertAttendanceAccess('ws-1', 'WRITE', undefined, { clientChannel: 'MOBILE' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MOBILE_ATTENDANCE_DISABLED' }),
    });
    await expect(mobileOffEnt.assertAttendanceAccess('ws-1', 'WRITE', undefined, { clientChannel: 'WEB' })).resolves.toBeUndefined();
  });

  it('caps resource limits at min(planLimit, platformCeiling) and enforces READ_ONLY vs BLOCKED on expired subscriptions', async () => {
    const { ent } = buildEntitlementsHarness({
      limits: { attendance_policies_max: 100 }, // Plan says 100, platform cap is 12
      platformSettings: { 'attendance.platform.maxPoliciesPerWorkspace': 12 },
      usageCounts: { attendance_policies_max: 12 },
    });
    await expect(ent.assertCapacity('ws-1', 'attendance_policies_max', 1)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PLAN_LIMIT_REACHED', limit: 12, used: 12 }),
    });

    const { ent: expiredRo } = buildEntitlementsHarness({
      subStatus: 'EXPIRED',
      platformSettings: { 'attendance.platform.expiredAccess': 'READ_ONLY' },
    });
    await expect(expiredRo.assertAttendanceAccess('ws-1', 'READ')).resolves.toBeUndefined();
    await expect(expiredRo.assertAttendanceAccess('ws-1', 'WRITE')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'WORKSPACE_READ_ONLY' }),
    });
  });

  it('prevents workspace Attendance settings from loosening platform security/privacy floors or exceeding ceilings', async () => {
    const { ent } = buildEntitlementsHarness({
      platformSettings: {
        'attendance.platform.defaultOfflineMaxHours': 48,
        'attendance.platform.maxLocationRetentionDays': 30,
        'attendance.platform.maxSelfieRetentionDays': 14,
        'attendance.platform.maxTrustedDevicesPerEmployee': 2,
        'attendance.platform.locationConsentRequired': true,
        'attendance.platform.enforceMockLocationBlock': true,
        'attendance.platform.minDeviceTrustMode': 'REQUIRED_EXISTING',
        'attendance.platform.requireSelfieChallenge': true,
      },
    });
    const prisma: any = {
      workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', timezone: 'UTC', workStartTime: '09:00', workEndTime: '18:00' }) },
      workspaceSettings: {
        findUnique: jest.fn().mockResolvedValue({
          workspaceId: 'ws-1',
          workStartTime: '09:00',
          workEndTime: '18:00',
          workingDays: '[1,2,3,4,5]',
          weeklyHolidays: '[6,7]',
          attendanceRules: JSON.stringify({}),
        }),
        upsert: jest.fn(),
      },
      hrmsWorkforcePolicy: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const recon = new AttendanceReconciliationService(prisma, ent, undefined);

    const effective = await recon.getAttendanceSettings('ws-1');
    expect(effective.offlineMaxAgeHours).toBeLessThanOrEqual(48);
    expect(effective.locationPolicy.consentRequired).toBe(true);
    expect(effective.mockLocationPolicy).toBe('BLOCK');
    expect(effective.deviceTrustMode).toBe('REQUIRED_EXISTING');
    expect(effective.selfieChallengeRequired).toBe(true);
    expect(effective.maxRegisteredDevicesPerEmployee).toBeLessThanOrEqual(2);

    await expect(recon.updateAttendanceSettings('u-1', 'ws-1', { offlineMaxAgeHours: 72 })).rejects.toThrow(BadRequestException);
    const savedConsentClamped = await recon.updateAttendanceSettings('u-1', 'ws-1', { locationPolicy: { consentRequired: false, retentionDays: 30 } });
    expect(savedConsentClamped.locationPolicy.consentRequired).toBe(true);
    await expect(
      recon.updateAttendanceSettings('u-1', 'ws-1', { mockLocationPolicy: 'ALLOW_LOG' }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'MOCK_LOCATION_POLICY_LOCKED_BY_PLATFORM' }) });
    await expect(
      recon.updateAttendanceSettings('u-1', 'ws-1', { deviceTrustMode: 'OFF' }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'DEVICE_TRUST_FLOOR_VIOLATION' }) });
    await expect(
      recon.updateAttendanceSettings('u-1', 'ws-1', { selfieChallengeRequired: false }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SELFIE_CHALLENGE_LOCKED_BY_PLATFORM' }) });
    await expect(
      recon.updateAttendanceSettings('u-1', 'ws-1', { maxRegisteredDevicesPerEmployee: 4 }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'DEVICE_LIMIT_EXCEEDS_PLATFORM_MAX' }) });
  });

  it('rejects bulk operations and offline batches above platform/workspace limits', async () => {
    const { ent } = buildEntitlementsHarness({
      modules: ['tasks', 'attendance', 'attendance_bulk_import', 'attendance_offline', 'hr_reports'],
      platformSettings: { 'attendance.platform.maxOfflineBatchSize': 2, 'attendance.platform.maxBulkOperationRecords': 2 },
    });

    const prisma: any = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', userId: 'u-1', employeeCode: 'E1', fullName: 'A' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      hrmsAttendancePeriod: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const authz: any = {
      can: jest.fn().mockResolvedValue(true),
      assertPermission: jest.fn().mockResolvedValue(undefined),
      getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
    };
    const ops = new AttendanceOperationsService(
      prisma,
      authz,
      { getVisibleUserIdsForScope: jest.fn().mockResolvedValue(null) } as any,
      { getWorkspaceMeta: jest.fn().mockResolvedValue({ timezone: 'UTC' }), getAttendanceSettings: jest.fn().mockResolvedValue({}) } as any,
      { logEvent: jest.fn() } as any,
      ent,
    );

    await expect(
      ops.previewBulkOperations('u-1', 'ws-1', {
        actionType: 'CORRECT_PUNCHES',
        items: [
          { employeeId: 'emp-1', date: '2026-12-01' },
          { employeeId: 'emp-1', date: '2026-12-02' },
          { employeeId: 'emp-1', date: '2026-12-03' },
        ],
      } as any),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'BULK_RECORD_LIMIT_EXCEEDED' }) });

    const att = new AttendanceService(
      prisma,
      authz,
      { ensureEmployeeForUser: jest.fn() } as any,
      { logEvent: jest.fn() } as any,
      { getAttendanceSettings: jest.fn().mockResolvedValue({ effectiveAllowedMethods: ['WEB', 'OFFLINE_SYNC'] }) } as any,
      undefined,
      undefined,
      undefined,
      undefined,
      ent,
    );
    await expect(
      att.syncOfflineEvents('u-1', 'ws-1', {
        events: [
          { idempotencyKey: 'k1', eventType: 'CHECK_IN', occurredAt: new Date().toISOString() },
          { idempotencyKey: 'k2', eventType: 'CHECK_OUT', occurredAt: new Date().toISOString() },
          { idempotencyKey: 'k3', eventType: 'CHECK_IN', occurredAt: new Date().toISOString() },
        ],
      } as any),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'OFFLINE_BATCH_LIMIT_EXCEEDED' }) });
  });

  it('rejects Personal workspace governance updates and maintenance in Super Admin AttendanceGovernanceService', async () => {
    const prisma: any = {
      workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-personal', type: 'PERSONAL', deletedAt: null }) },
    };
    const gov = new AttendanceGovernanceService(
      prisma,
      { get: jest.fn() } as any,
      { log: jest.fn() } as any,
      {} as any,
      {} as any,
      { get: jest.fn() } as any,
    );

    await expect(
      gov.updateWorkspaceGovernance(
        { userId: 'admin-1', label: 'Owner' } as any,
        'ws-personal',
        { grant: ['attendance'], reason: 'Should fail on personal workspace' },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PERSONAL_WORKSPACE_PROTECTED' }) });
    await expect(
      gov.runWorkspaceMaintenance(
        { userId: 'admin-1', label: 'Owner' } as any,
        'ws-personal',
        { action: 'INVALIDATE_GOVERNANCE_CACHE', reason: 'Should fail on personal workspace' },
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PERSONAL_WORKSPACE_PROTECTED' }) });
  });
});
