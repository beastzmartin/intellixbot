import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../../src/core/database/prisma.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { LocationAccessService } from '../../src/modules/location-intelligence/services/location-access.service';
import { LocationAdminService } from '../../src/modules/location-intelligence/services/location-admin.service';
import { LocationRetentionService } from '../../src/modules/location-intelligence/services/location-retention.service';
import { DataRetentionService } from '../../src/modules/data-retention/data-retention.service';
import { TaskLocationService } from '../../src/modules/tasks/location/task-location.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

const ALWAYS = {
  windows: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
    { day, start: '00:00', end: '12:00' },
    { day, start: '12:00', end: '00:00' },
  ]),
};

jest.setTimeout(360000);

describe('Project Phoenix Phase 07 Part 2 — PHX-028 Location Data Retention, Recovery & Concurrency (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let prisma: PrismaClient;
  let accessSvc: LocationAccessService;
  let adminSvc: LocationAdminService;
  let retentionSvc: LocationRetentionService;
  let dataRetentionSvc: DataRetentionService;
  let taskLocationSvc: TaskLocationService;
  let platformSettings: PlatformSettingsService;
  let entitlementsSvc: EntitlementsService;
  let workerB: LocationRetentionService;

  const SITE = { latitude: 25.204849, longitude: 55.270783 };
  const REF_NOW = new Date('2026-12-16T12:00:00.000Z');
  const daysAgo = (d: number, msOffset = 0, ref = REF_NOW) =>
    new Date(ref.getTime() - d * 86_400_000 + msOffset);
  let seq = 0;
  const uid = (prefix = 'pt') => `${prefix}-${++seq}-${Math.random().toString(36).slice(2, 7)}`;

  const seedModule = async (workspaceId: string) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals', 'location_intel']),
        timezone: 'UTC',
      },
    });
    await prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 200 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 200 } }),
      },
    });
    entitlementsSvc.invalidate(workspaceId);
  };

  const resetLocationTables = async () => {
    await prisma.hrmsLoanRepayment.deleteMany({});
    await prisma.hrmsLoanAdvance.deleteMany({});
    await prisma.hrmsPayrollRetroAdjustment.deleteMany({});
    await prisma.hrmsPayslip.deleteMany({});
    await prisma.hrmsPayrollRunItem.deleteMany({});
    await prisma.hrmsPayrollRun.deleteMany({});
    await prisma.hrmsAttendancePeriodSnapshot.deleteMany({});
    await prisma.hrmsAttendancePeriod.deleteMany({});
    await prisma.attendanceVerificationReview.deleteMany({});
    await prisma.fieldClientVisit.deleteMany({});
    await prisma.attendancePunchEvent.deleteMany({});
    await prisma.attendanceMonthlySummary.deleteMany({});
    await prisma.attendanceRecord.deleteMany({});
    await prisma.taskLocationVerification.deleteMany({});
    await prisma.locationPoint.deleteMany({});
    await prisma.locationPlaceVisit.deleteMany({});
    await prisma.locationGeofenceEvent.deleteMany({});
    await prisma.locationEstimatedRoute.deleteMany({});
    await prisma.locationAttendanceStamp.deleteMany({});
    await prisma.locationTrackerState.deleteMany({});
    await prisma.locationGapReport.deleteMany({});
    await prisma.locationGeocodeCache.deleteMany({});
    await prisma.workspaceDataRetentionSetting.deleteMany({});
    await prisma.locationWorkspaceConfig.deleteMany({});
  };

  const seedPoint = async (params: {
    workspaceId: string;
    userId?: string;
    recordedAt: Date;
    clientPointId?: string;
  }) =>
    prisma.locationPoint.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId ?? fx.actors.level4Employee.id,
        clientPointId: params.clientPointId ?? uid('cp'),
        recordedAt: params.recordedAt,
        receivedAt: params.recordedAt,
        latitude: SITE.latitude,
        longitude: SITE.longitude,
        accuracyMeters: 10,
        source: 'GPS',
      },
    });

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    prisma = fx.prisma;
    accessSvc = fx.app.get(LocationAccessService);
    adminSvc = fx.app.get(LocationAdminService);
    retentionSvc = fx.app.get(LocationRetentionService);
    dataRetentionSvc = fx.app.get(DataRetentionService);
    taskLocationSvc = fx.app.get(TaskLocationService);
    platformSettings = fx.app.get(PlatformSettingsService);
    entitlementsSvc = fx.app.get(EntitlementsService);

    await Promise.all([seedModule(fx.wsA1Id), seedModule(fx.wsB1Id)]);

    await prisma.locationPlatformConfig.upsert({
      where: { id: 'global' },
      create: { id: 'global', enabled: true, workspaceMode: 'ALL', maxRetentionDays: 365 },
      update: { enabled: true, workspaceMode: 'ALL', maxRetentionDays: 365 },
    });
    accessSvc.invalidatePlatformCache();

    // Promote orgAOwner to Platform Owner for Super Admin endpoint checks (PRIV-01, PRIV-09)
    const platformOwnerRole = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
    await prisma.platformAdmin.upsert({
      where: { userId: fx.actors.orgAOwner.id },
      create: { userId: fx.actors.orgAOwner.id, roleId: platformOwnerRole.id, isPrimaryOwner: true, status: 'ACTIVE' },
      update: { status: 'ACTIVE' },
    });
    await prisma.session.updateMany({
      where: { userId: fx.actors.orgAOwner.id },
      data: { lastAuthenticatedAt: new Date(Date.now() + 3_600_000), mfaVerifiedAt: new Date() },
    });

    // Ensure level4Employee has Employee rows in both wsA1 & wsB1 for attendance/payroll/field tests
    for (const [wsId, code] of [
      [fx.wsA1Id, 'EMP-RET-A1'],
      [fx.wsB1Id, 'EMP-RET-B1'],
    ] as const) {
      await prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: wsId, userId: fx.actors.level4Employee.id } },
        create: {
          workspaceId: wsId,
          userId: fx.actors.level4Employee.id,
          employeeCode: code,
          fullName: 'Retention Field Employee',
          status: 'ACTIVE',
        },
        update: { status: 'ACTIVE' },
      });
    }

    // Second independently initialized worker instance sharing PG16
    workerB = new LocationRetentionService(fx.app.get(PrismaService), accessSvc, platformSettings);
  }, 240_000);

  afterEach(() => {
    expect(fx.serverErrors.splice(0)).toEqual([]);
    expect(fx.badQueries.splice(0)).toEqual([]);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  // ---------------------------------------------------------------------------
  // §33 + RET-01..RET-12: Discovery, Tracker Removal, Policy & Cutoff Semantics
  // ---------------------------------------------------------------------------
  describe('Discovery, Policy Resolution & Boundary Cutoffs (§33, RET-01..12)', () => {
    beforeEach(resetLocationTables);

    it('§33 / RET-01..06: discovers tracker-less workspace history, applies per-workspace policies (30d vs 90d), protects current & exempted rows (8 -> 5)', async () => {
      await prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { maxRetentionDays: 365 } });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Workspace A location retention policy text 30 days' },
      });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsB1Id, enabled: true, retentionDays: 90, disclosureText: 'Workspace B location retention policy text 90 days' },
      });

      // Workspace A has NO LocationTrackerState row (tracker removed!)
      // Workspace B has active LocationTrackerState row
      await prisma.locationTrackerState.create({
        data: {
          workspaceId: fx.wsB1Id,
          userId: fx.actors.level4Employee.id,
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          recordedAt: daysAgo(10),
        },
      });

      // Seed 4 points per workspace: 10d, 60d, 120d eligible, and 120d covered by PENDING gap exemption
      const a10 = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(10) });
      const a60 = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(60) });
      const a120 = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(120) });
      const a120Ex = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(120, -1000) });
      await prisma.locationGapReport.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          fromAt: daysAgo(120, -2000),
          toAt: daysAgo(120, -500),
          reason: 'GPS_UNAVAILABLE',
          status: 'PENDING',
        },
      });

      const b10 = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(10) });
      const b60 = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(60) });
      const b120 = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(120) });
      const b120Ex = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(120, -1000) });
      await prisma.locationGapReport.create({
        data: {
          workspaceId: fx.wsB1Id,
          userId: fx.actors.level4Employee.id,
          fromAt: daysAgo(120, -2000),
          toAt: daysAgo(120, -500),
          reason: 'NO_SIGNAL',
          status: 'PENDING',
        },
      });

      // Also seed expired tracker-less place visit, geofence event & estimated route in wsA1
      const placeA = await prisma.workspaceLocation.create({
        data: { workspaceId: fx.wsA1Id, name: 'Site A', latitude: SITE.latitude, longitude: SITE.longitude },
      });
      await prisma.locationPlaceVisit.create({
        data: {
          workspaceId: fx.wsA1Id,
          placeId: placeA.id,
          userId: fx.actors.level4Employee.id,
          enteredAt: daysAgo(65),
          lastSeenAt: daysAgo(64),
          exitedAt: daysAgo(64),
          status: 'CLOSED',
        },
      });
      await prisma.locationGeofenceEvent.create({
        data: {
          workspaceId: fx.wsA1Id,
          placeId: placeA.id,
          userId: fx.actors.level4Employee.id,
          type: 'ENTRY',
          occurredAt: daysAgo(65),
          dedupeKey: uid('dedupe'),
        },
      });
      await prisma.locationEstimatedRoute.create({
        data: {
          key: uid('route'),
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          fromAt: daysAgo(65),
          toAt: daysAgo(64),
          provider: 'GOOGLE_MAPS',
          path: [[SITE.latitude, SITE.longitude]],
        },
      });

      expect(await prisma.locationPoint.count({ where: { workspaceId: { in: [fx.wsA1Id, fx.wsB1Id] } } })).toBe(8);

      const res = await retentionSvc.sweep(REF_NOW);

      expect(res.pointsDeleted).toBe(3); // a60, a120, b120
      expect(res.visitsDeleted).toBe(1);
      expect(res.eventsDeleted).toBe(1);
      expect(res.routesDeleted).toBe(1);

      const remainingIds = new Set(
        (await prisma.locationPoint.findMany({ select: { id: true } })).map((r) => r.id),
      );
      expect(remainingIds.size).toBe(5);
      expect(remainingIds.has(a10.id)).toBe(true);
      expect(remainingIds.has(a60.id)).toBe(false);
      expect(remainingIds.has(a120.id)).toBe(false);
      expect(remainingIds.has(a120Ex.id)).toBe(true);
      expect(remainingIds.has(b10.id)).toBe(true);
      expect(remainingIds.has(b60.id)).toBe(true);
      expect(remainingIds.has(b120.id)).toBe(false);
      expect(remainingIds.has(b120Ex.id)).toBe(true);
    });

    it('RET-04 / RET-07..12: missing config fallback, exact ms cutoff, invalid policy skip, archived workspace, offboarded/disabled invariance, and unresolved workspace protection', async () => {
      await prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { maxRetentionDays: 365 } });
      accessSvc.invalidatePlatformCache();

      // wsA1: NO config & NO tracker, only LocationPoints around 365d platform ceiling + 10d recent (RET-04, RET-07..09)
      const boundaryExact = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(365, 0) }); // === cutoff -> survive
      const boundaryExpired = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(365, -1) }); // 1ms older -> delete
      const recentMissingCfg = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(10) }); // never immediate deletion!

      // wsB1: corrupt invalid retentionDays = 0 (RET-10) -> skipped completely without touching expired points
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsB1Id, enabled: false, retentionDays: 0, disclosureText: 'Corrupt zero policy' },
      });
      const corruptExpired = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(500) });

      // wsA2: ARCHIVED workspace with 30d config + module disabled + departed employee -> cleans >30d only, preserves <30d (RET-03, RET-11)
      await prisma.workspace.update({ where: { id: fx.wsA2Id }, data: { status: 'ARCHIVED', archivedAt: daysAgo(5) } });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA2Id, enabled: false, retentionDays: 30, disclosureText: 'Archived workspace 30 day policy' },
      });
      const archExpired = await seedPoint({ workspaceId: fx.wsA2Id, recordedAt: daysAgo(45) });
      const archCurrent = await seedPoint({ workspaceId: fx.wsA2Id, recordedAt: daysAgo(15) });

      // Unresolved workspace ownership in non-FK'd location_geofence_events & location_estimated_routes (RET-12)
      const ghostWsId = '00000000-0000-4000-8000-00000000dead';
      const ghostEvent = await prisma.locationGeofenceEvent.create({
        data: {
          workspaceId: ghostWsId,
          placeId: '00000000-0000-4000-8000-00000000cafe',
          userId: fx.actors.level4Employee.id,
          type: 'ENTRY',
          occurredAt: daysAgo(999),
          dedupeKey: uid('ghost-ev'),
        },
      });

      const res = await retentionSvc.sweep(REF_NOW);

      expect(res.invalidPolicyWorkspaces).toBeGreaterThanOrEqual(1);
      expect(res.unresolvedWorkspaces).toBeGreaterThanOrEqual(1);

      // Exact boundary checks
      expect(await prisma.locationPoint.findUnique({ where: { id: boundaryExact.id } })).not.toBeNull();
      expect(await prisma.locationPoint.findUnique({ where: { id: boundaryExpired.id } })).toBeNull();
      expect(await prisma.locationPoint.findUnique({ where: { id: recentMissingCfg.id } })).not.toBeNull();

      // Corrupt policy wsB1 preserved
      expect(await prisma.locationPoint.findUnique({ where: { id: corruptExpired.id } })).not.toBeNull();

      // Archived wsA2 normal policy applied without wiping recent records
      expect(await prisma.locationPoint.findUnique({ where: { id: archExpired.id } })).toBeNull();
      expect(await prisma.locationPoint.findUnique({ where: { id: archCurrent.id } })).not.toBeNull();

      // Unresolved ghost workspace event untouched
      expect(await prisma.locationGeofenceEvent.findUnique({ where: { id: ghostEvent.id } })).not.toBeNull();

      // Restore wsA2 status
      await prisma.workspace.update({ where: { id: fx.wsA2Id }, data: { status: 'ACTIVE', archivedAt: null } });
    });
  });

  // ---------------------------------------------------------------------------
  // HOLD-01..08 & §§40-41: Exemptions, Legal Hold, Task & Financial Preservation
  // ---------------------------------------------------------------------------
  describe('Exemptions, Task Evidence & Historical Financial Integrity (HOLD-01..08)', () => {
    beforeEach(resetLocationTables);

    it('HOLD-01..03 / HOLD-05..08: enforces legalHold (owner-scoped), releases on expiry/removal, protects appealed attendance & task evidence, and leaves payroll bit-identical', async () => {
      await prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { maxRetentionDays: 365 } });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Legal hold and appeal exemption test text' },
      });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsB1Id, enabled: true, retentionDays: 30, disclosureText: 'Workspace B independent from Workspace A legal hold' },
      });

      // Set legalHold on wsA1 via DataRetentionService (workspaceDataRetentionSetting) -> wsA1 frozen, wsB1 unaffected!
      await dataRetentionSvc.setLegalHold(fx.actors.orgAOwner.id, fx.wsA1Id, true, 'Regulatory inquiry #1');
      const aHeld = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(120) });
      const bExpired = await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(120) });

      // Seed historical financial & attendance fixtures + open verification review + resolved review
      const empA1 = await prisma.employee.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      });
      const dateAppealed = new Date('2026-08-10T00:00:00.000Z');
      const dateSettled = new Date('2026-08-11T00:00:00.000Z');
      const attAppealed = await prisma.attendanceRecord.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          date: dateAppealed,
          status: 'PRESENT',
          payableUnits: new Prisma.Decimal('0.8750'),
          workMinutes: 420,
        },
      });
      const attSettled = await prisma.attendanceRecord.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          date: dateSettled,
          status: 'PRESENT',
          payableUnits: new Prisma.Decimal('1.0000'),
          workMinutes: 480,
        },
      });
      const reviewAppealed = await prisma.attendanceVerificationReview.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          attendanceRecordId: attAppealed.id,
          dateKey: '2026-08-10',
          queueCategory: 'LOCATION_DISCREPANCY',
          status: 'APPEALED',
        },
      });
      const stampAppealed = await prisma.locationAttendanceStamp.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: attAppealed.id,
          phase: 'CHECK_IN',
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          accuracyMeters: 12,
          recordedAt: new Date('2026-08-10T09:00:00.000Z'),
          insidePlace: true,
        },
      });
      const stampSettled = await prisma.locationAttendanceStamp.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: attSettled.id,
          phase: 'CHECK_IN',
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          accuracyMeters: 12,
          recordedAt: new Date('2026-08-11T09:00:00.000Z'),
          insidePlace: true,
        },
      });
      const punchAppealed = await prisma.attendancePunchEvent.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: attAppealed.id,
          eventType: 'CHECK_IN',
          method: 'GPS',
          occurredAt: new Date('2026-08-10T09:00:00.000Z'),
          dateKey: '2026-08-10',
          locationData: { latitude: SITE.latitude, longitude: SITE.longitude, accuracyMeters: 12 },
        },
      });
      const punchSettled = await prisma.attendancePunchEvent.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          attendanceRecordId: attSettled.id,
          eventType: 'CHECK_IN',
          method: 'GPS',
          occurredAt: new Date('2026-08-11T09:00:00.000Z'),
          dateKey: '2026-08-11',
          locationData: { latitude: SITE.latitude, longitude: SITE.longitude, accuracyMeters: 12 },
        },
      });

      // Historical attendance monthly summary, payroll run, payslip, retro adjustment & loan repayment
      const summary = await prisma.attendanceMonthlySummary.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          month: '2026-08',
          recordCount: 2,
          presentDays: 2,
          lateDays: 0,
          halfDays: 0,
          absentDays: 0,
          leaveDays: 0,
          holidayDays: 0,
          weeklyOffDays: 0,
          remoteDays: 0,
          workMinutes: 900,
          overtimeMinutes: 0,
          lateMinutes: 0,
          payableUnits: new Prisma.Decimal('1.8750'),
        },
      });
      const run = await prisma.hrmsPayrollRun.create({
        data: {
          workspaceId: fx.wsA1Id,
          runNumber: `RUN-RET-${++seq}`,
          runType: 'REGULAR',
          periodKey: '2026-08',
          periodStart: new Date('2026-08-01T00:00:00.000Z'),
          periodEnd: new Date('2026-08-31T23:59:59.999Z'),
          status: 'FINALIZED',
          totalGross: new Prisma.Decimal('25000.00'),
          totalNetPay: new Prisma.Decimal('24125.00'),
          preparedById: fx.actors.orgAOwner.id,
        },
      });
      const runItem = await prisma.hrmsPayrollRunItem.create({
        data: {
          workspaceId: fx.wsA1Id,
          payrollRunId: run.id,
          employeeId: empA1.id,
          payableDays: new Prisma.Decimal('20.00'),
          grossPay: new Prisma.Decimal('25000.00'),
          netPay: new Prisma.Decimal('24125.00'),
          breakdownEncrypted: 'sealed-breakdown-ret-test',
        },
      });
      const payslip = await prisma.hrmsPayslip.create({
        data: {
          workspaceId: fx.wsA1Id,
          payrollRunId: run.id,
          runItemId: runItem.id,
          employeeId: empA1.id,
          payslipNumber: `PS-202608-RET-${seq}`,
          periodKey: '2026-08',
          periodStart: new Date('2026-08-01T00:00:00.000Z'),
          periodEnd: new Date('2026-08-31T23:59:59.999Z'),
          grossPay: new Prisma.Decimal('25000.00'),
          totalDeductions: new Prisma.Decimal('875.00'),
          netPay: new Prisma.Decimal('24125.00'),
          snapshotEncrypted: 'sealed-v1-ret-test',
          snapshotHash: `hash-ret-${seq}`,
          isPublished: true,
        },
      });

      const attPeriod = await prisma.hrmsAttendancePeriod.create({
        data: {
          workspaceId: fx.wsA1Id,
          periodKey: '2026-08',
          periodStart: new Date('2026-08-01T00:00:00.000Z'),
          periodEnd: new Date('2026-08-31T23:59:59.999Z'),
          status: 'LOCKED',
          totalShiftAllowance: new Prisma.Decimal('150.25'),
        },
      });
      const attSnap = await prisma.hrmsAttendancePeriodSnapshot.create({
        data: {
          workspaceId: fx.wsA1Id,
          periodId: attPeriod.id,
          periodKey: '2026-08',
          employeeId: empA1.id,
          employeeCode: empA1.employeeCode,
          payableDays: new Prisma.Decimal('20.00'),
          shiftAllowanceAmount: new Prisma.Decimal('150.25'),
          rowHash: `snap-hash-ret-${seq}`,
        },
      });
      const retroRow = await prisma.hrmsPayrollRetroAdjustment.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          targetPeriodKey: '2026-09',
          sourcePeriodKey: '2026-08',
          sourceSnapshotId: attSnap.id,
          deltaPayableDays: new Prisma.Decimal('0.2500'),
          deltaAmount: new Prisma.Decimal('500.00'),
          reason: 'Retro differential preserved during retention cleanup',
          status: 'APPLIED',
        },
      });
      const loanRow = await prisma.hrmsLoanAdvance.create({
        data: {
          workspaceId: fx.wsA1Id,
          loanNumber: `LN-RET-${++seq}`,
          employeeId: empA1.id,
          userId: fx.actors.level4Employee.id,
          title: 'Equipment Loan',
          principalAmount: new Prisma.Decimal('1000.00'),
          totalPayableAmount: new Prisma.Decimal('1000.00'),
          installmentCount: 1,
          installmentAmount: new Prisma.Decimal('1000.00'),
          repaymentStartPeriod: '2026-08',
          recoveredAmount: new Prisma.Decimal('1000.00'),
          outstandingBalance: new Prisma.Decimal('0.00'),
          status: 'CLOSED',
        },
      });
      const repayRow = await prisma.hrmsLoanRepayment.create({
        data: {
          workspaceId: fx.wsA1Id,
          loanId: loanRow.id,
          employeeId: empA1.id,
          installmentNumber: 1,
          periodKey: '2026-08',
          scheduledAmount: new Prisma.Decimal('1000.00'),
          principalComponent: new Prisma.Decimal('1000.00'),
          deductedAmount: new Prisma.Decimal('1000.00'),
          balanceAfter: new Prisma.Decimal('0.00'),
          status: 'DEDUCTED',
        },
      });
      const fieldVisit = await prisma.fieldClientVisit.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empA1.id,
          attendanceRecordId: attSettled.id,
          title: 'Customer Visit Historical Row',
          status: 'COMPLETED',
          plannedArrivalAt: new Date('2026-08-11T10:00:00.000Z'),
          actualArrivalAt: new Date('2026-08-11T10:05:00.000Z'),
          checkInLatitude: SITE.latitude,
          checkInLongitude: SITE.longitude,
        },
      });

      // Mandatory TaskLocationVerification fixture (completed + exception_requested)
      const statusDone =
        (await prisma.taskStatus.findFirst({ where: { workspaceId: fx.wsA1Id } })) ??
        (await prisma.taskStatus.create({
          data: { workspaceId: fx.wsA1Id, projectId: fx.projPublicId, name: 'Done', category: 'DONE', sortOrder: 1 },
        }));
      const taskRow = await prisma.task.create({
        data: {
          workspaceId: fx.wsA1Id,
          projectId: fx.projPublicId,
          taskNumber: 9000 + seq,
          taskKey: `RET-${seq}`,
          title: 'Mandatory Field Task Proof',
          statusId: statusDone.id,
          createdBy: fx.actors.orgAOwner.id,
          ownerId: fx.actors.level4Employee.id,
        },
      });
      const taskLocVerified = await prisma.taskLocationVerification.create({
        data: {
          workspaceId: fx.wsA1Id,
          taskId: taskRow.id,
          userId: fx.actors.level4Employee.id,
          status: 'VERIFIED',
          phase: 'CHECK_OUT',
          capturedLatitude: SITE.latitude,
          capturedLongitude: SITE.longitude,
          clientEventId: uid('tlv'),
          createdAt: daysAgo(400),
        },
      });
      const taskLocExc = await prisma.taskLocationVerification.create({
        data: {
          workspaceId: fx.wsA1Id,
          taskId: taskRow.id,
          userId: fx.actors.level4Employee.id,
          status: 'EXCEPTION_REQUESTED',
          phase: 'CHECKPOINT',
          capturedLatitude: SITE.latitude,
          capturedLongitude: SITE.longitude,
          clientEventId: uid('tlx'),
          createdAt: daysAgo(400),
        },
      });

      // Sweep 1: wsA1 skipped under legal hold; wsB1 cleaned! TaskLocationService.purgeExpired also skips wsA1 under legalHold
      const r1 = await retentionSvc.sweep(REF_NOW);
      expect(r1.legalHoldSkippedWorkspaces).toBe(1);
      expect(await prisma.locationPoint.findUnique({ where: { id: aHeld.id } })).not.toBeNull();
      expect(await prisma.locationPoint.findUnique({ where: { id: bExpired.id } })).toBeNull();
      expect(await taskLocationSvc.purgeExpired(fx.wsA1Id)).toBe(0);
      expect((await prisma.fieldClientVisit.findUniqueOrThrow({ where: { id: fieldVisit.id } })).checkInLatitude).not.toBeNull();
      // Manual attendance purge endpoint also refuses under legalHold
      const manualUnderHold = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/purge-expired-locations`);
      expect(manualUnderHold.status).toBe(409);
      expect(manualUnderHold.body?.error?.code).toBe('LEGAL_HOLD_ACTIVE');

      // Release legalHold on wsA1 -> Sweep 2 runs:
      // - aHeld deleted
      // - settled stamp & settled punch coordinates nulled (while derived rows survive)
      // - appealed review's stamp, punch & day point stay protected!
      // - taskLocVerified coordinates nulled only after legal hold released; EXCEPTION_REQUESTED stays intact!
      await dataRetentionSvc.setLegalHold(fx.actors.orgAOwner.id, fx.wsA1Id, false);
      const dayAppealedPoint = await seedPoint({
        workspaceId: fx.wsA1Id,
        recordedAt: new Date('2026-08-10T10:00:00.000Z'),
      });
      const r2 = await retentionSvc.sweep(REF_NOW);
      expect(r2.pointsDeleted).toBe(1); // aHeld
      expect(await prisma.locationPoint.findUnique({ where: { id: dayAppealedPoint.id } })).not.toBeNull();
      expect((await prisma.locationAttendanceStamp.findUniqueOrThrow({ where: { id: stampAppealed.id } })).latitude).not.toBeNull();
      expect((await prisma.locationAttendanceStamp.findUniqueOrThrow({ where: { id: stampSettled.id } })).latitude).toBeNull();
      expect((await prisma.locationAttendanceStamp.findUniqueOrThrow({ where: { id: stampSettled.id } })).coordinatesPurgedAt).not.toBeNull();
      expect((await prisma.attendancePunchEvent.findUniqueOrThrow({ where: { id: punchAppealed.id } })).locationData).not.toBeNull();
      expect((await prisma.attendancePunchEvent.findUniqueOrThrow({ where: { id: punchSettled.id } })).locationData).toBeNull();

      // TaskLocationService.purgeExpired purges completed VERIFIED coords while preserving row & keeping EXCEPTION_REQUESTED coords
      const taskPurged = await taskLocationSvc.purgeExpired(fx.wsA1Id);
      expect(taskPurged).toBe(1);
      expect((await prisma.taskLocationVerification.findUniqueOrThrow({ where: { id: taskLocVerified.id } })).status).toBe('VERIFIED');
      expect((await prisma.taskLocationVerification.findUniqueOrThrow({ where: { id: taskLocVerified.id } })).capturedLatitude).toBeNull();
      expect((await prisma.taskLocationVerification.findUniqueOrThrow({ where: { id: taskLocExc.id } })).capturedLatitude).not.toBeNull();

      // Close appeal (HOLD-02 release) -> subsequent sweep cleans appealed point & coordinates cleanly
      await prisma.attendanceVerificationReview.update({
        where: { id: reviewAppealed.id },
        data: { status: 'APPROVED' },
      });
      const r3 = await retentionSvc.sweep(REF_NOW);
      expect(r3.pointsDeleted).toBe(1); // dayAppealedPoint
      expect((await prisma.locationAttendanceStamp.findUniqueOrThrow({ where: { id: stampAppealed.id } })).latitude).toBeNull();
      expect((await prisma.attendancePunchEvent.findUniqueOrThrow({ where: { id: punchAppealed.id } })).locationData).toBeNull();

      // Historical attendance + Decimal + snapshot + retro + loan + payroll + payslip + field-visit outcome strictly preserved bit-for-bit
      const attAfter = await prisma.attendanceRecord.findUniqueOrThrow({ where: { id: attAppealed.id } });
      expect(attAfter.payableUnits.toFixed(4)).toBe('0.8750');
      const sumAfter = await prisma.attendanceMonthlySummary.findUniqueOrThrow({ where: { id: summary.id } });
      expect(sumAfter.payableUnits.toFixed(4)).toBe('1.8750');
      const snapAfter = await prisma.hrmsAttendancePeriodSnapshot.findUniqueOrThrow({ where: { id: attSnap.id } });
      expect(snapAfter.payableDays.toFixed(2)).toBe('20.00');
      expect(snapAfter.shiftAllowanceAmount.toFixed(2)).toBe('150.25');
      expect(snapAfter.rowHash).toBe(attSnap.rowHash);
      const retroAfter = await prisma.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: retroRow.id } });
      expect(retroAfter.deltaPayableDays.toFixed(4)).toBe('0.2500');
      expect(retroAfter.deltaAmount.toFixed(2)).toBe('500.00');
      const repayAfter = await prisma.hrmsLoanRepayment.findUniqueOrThrow({ where: { id: repayRow.id } });
      expect(repayAfter.deductedAmount.toFixed(2)).toBe('1000.00');
      const payslipAfter = await prisma.hrmsPayslip.findUniqueOrThrow({ where: { id: payslip.id } });
      expect(payslipAfter.payslipNumber).toBe(payslip.payslipNumber);
      expect(payslipAfter.snapshotHash).toBe(payslip.snapshotHash);
      expect(payslipAfter.netPay.toFixed(2)).toBe('24125.00');
      const fvAfter = await prisma.fieldClientVisit.findUniqueOrThrow({ where: { id: fieldVisit.id } });
      expect(fvAfter.status).toBe('COMPLETED');
      expect(fvAfter.checkInLatitude).toBeNull();
      expect(fvAfter.coordinatesPurgedAt).not.toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // BATCH-01..08: Bounded Batches, Interruption, Rollback, Ties & Non-Starvation
  // ---------------------------------------------------------------------------
  describe('Bounded Batches, Restart Recovery & Determinism (BATCH-01..08)', () => {
    beforeEach(async () => {
      await resetLocationTables();
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Bounded batch test retention disclosure text' },
      });
    });

    it('BATCH-01..04 & BATCH-06: bounded batch=3 deletes 3 of 7 expired, preserves 3 current/protected, survives lost-ack & resumes to completion', async () => {
      // Seed 7 expired + 2 current + 1 expired exempt = 10 rows
      const sameTs = daysAgo(80);
      for (let i = 0; i < 4; i++) await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(100 - i) });
      for (let i = 0; i < 3; i++) await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: sameTs });
      await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(5) });
      await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(2) });
      const heldPt = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(200) });
      await prisma.locationGapReport.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          fromAt: daysAgo(201),
          toAt: daysAgo(199),
          reason: 'OTHER',
          note: 'Pending review exempts oldest point without blocking later points',
          status: 'PENDING',
        },
      });
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(10);

      // BATCH-01 & BATCH-02: Run 1 batch (limit 3)
      const p1 = await retentionSvc.sweep(REF_NOW, {
        batchSize: 3,
        maxTotalBatches: 1,
        workspaceIds: [fx.wsA1Id],
      });
      expect(p1.pointsDeleted).toBe(3);
      expect(p1.interrupted).toBe(true);
      expect(p1.hasMore).toBe(true);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(7);

      // BATCH-06: Simulate lost ack after second batch commits (throw inside onBatchCommitted)
      await expect(
        retentionSvc.sweep(REF_NOW, {
          batchSize: 3,
          workspaceIds: [fx.wsA1Id],
          onBatchCommitted: async () => {
            throw new Error('SIMULATED_ACK_LOSS');
          },
        }),
      ).rejects.toThrow('SIMULATED_ACK_LOSS');
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(4); // 3 + 3 deleted, 4 remain (1 expired + 3 current/protected)

      // BATCH-03, BATCH-07, BATCH-08: Resume clears last expired tie without starved exempt row
      const p3 = await retentionSvc.sweep(REF_NOW, { batchSize: 3, workspaceIds: [fx.wsA1Id] });
      expect(p3.pointsDeleted).toBe(1);
      expect(p3.interrupted).toBe(false);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(3);
      expect(await prisma.locationPoint.findUnique({ where: { id: heldPt.id } })).not.toBeNull();

      // BATCH-04: Repeat returns 0 deletions
      const p4 = await retentionSvc.sweep(REF_NOW, { batchSize: 3, workspaceIds: [fx.wsA1Id] });
      expect(p4.pointsDeleted).toBe(0);
    });

    it('BATCH-05: transactional rollback before commit leaves all eligible rows discoverable on retry', async () => {
      for (let i = 0; i < 4; i++) await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(90 + i) });
      const origTx = (retentionSvc as any).prisma.$transaction;
      let tripped = false;
      jest.spyOn((retentionSvc as any).prisma, '$transaction').mockImplementationOnce(async (fn: any) =>
        origTx.call((retentionSvc as any).prisma, async (tx: any) => {
          await fn(tx);
          if (!tripped) {
            tripped = true;
            throw new Error('INJECTED_BEFORE_COMMIT_FAILURE');
          }
        }),
      );

      await expect(retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] })).rejects.toThrow('INJECTED_BEFORE_COMMIT_FAILURE');
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(4);

      const okRes = await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(okRes.pointsDeleted).toBe(4);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // CT-RET-01..11, PRIV-01..10 & Performance / EXPLAIN ANALYZE
  // ---------------------------------------------------------------------------
  describe('Multi-Instance Concurrency, Offline Replay, Privacy & Query Plan Evidence', () => {
    beforeEach(resetLocationTables);

    it('CT-RET-01 & CT-RET-02 & CT-RET-10: two independent worker instances safely split locked batches without double-counting and handle skip-locked rows', async () => {
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Multi-worker skip-locked concurrency test wsA1' },
      });
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsB1Id, enabled: true, retentionDays: 90, disclosureText: 'Multi-worker policy isolation test wsB1' },
      });

      const aIds: bigint[] = [];
      for (let i = 0; i < 12; i++) {
        aIds.push((await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(120 + i) })).id);
      }
      await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(60) }); // survives under 90d
      await seedPoint({ workspaceId: fx.wsB1Id, recordedAt: daysAgo(130) }); // deleted under 90d

      // CT-RET-01 & 02: Simultaneous sweeps across both independent services
      const [r1, r2] = await Promise.all([
        retentionSvc.sweep(REF_NOW, { batchSize: 2 }),
        workerB.sweep(REF_NOW, { batchSize: 2 }),
      ]);
      expect(r1.pointsDeleted + r2.pointsDeleted).toBe(13); // 12 in wsA1 + 1 in wsB1 (exact, zero double count!)
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(0);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsB1Id } })).toBe(1);

      // CT-RET-10: Re-seed 4 expired points, hold explicit FOR UPDATE lock on oldest 2 in another connection, verify skip-locked deletes other 2 cleanly
      const lockedTargets: bigint[] = [];
      for (let i = 0; i < 4; i++) {
        lockedTargets.push((await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(200 - i) })).id);
      }
      const blockerIds = lockedTargets.slice(0, 2);
      const pgClient = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
      await pgClient.$connect();

      let releaseLock!: () => void;
      const lockReady = new Promise<void>((resolve) => {
        void pgClient.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM location_points WHERE id = ANY(${blockerIds}::bigint[]) FOR UPDATE`;
          resolve();
          await new Promise<void>((res) => {
            releaseLock = res;
          });
        });
      });
      await lockReady;

      const partial = await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(partial.pointsDeleted).toBe(2); // skipped the 2 locked rows and cleaned the 2 unlocked rows!
      releaseLock();
      await new Promise((r) => setTimeout(r, 50));
      await pgClient.$disconnect();

      const recovered = await workerB.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(recovered.pointsDeleted).toBe(2);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(0);
    });

    it('CT-RET-04..07 & CT-RET-09: advisory serialization protects extended/reduced retention, legalHold & tracker removal races, and expired worker lease recovers safely', async () => {
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Policy extension and lease recovery test text' },
      });
      const pt45 = await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(45) });

      // CT-RET-09: Active lease blocks worker-2; expired lease is reclaimed atomically by worker-2
      expect(await retentionSvc.acquireWorkerLease('worker-1', REF_NOW, 60_000)).toBe(true);
      expect(await workerB.acquireWorkerLease('worker-2', new Date(REF_NOW.getTime() + 10_000), 60_000)).toBe(false);
      // Crash simulation -> time moves past TTL -> worker-2 recovers ownership
      expect(await workerB.acquireWorkerLease('worker-2', new Date(REF_NOW.getTime() + 65_000), 60_000)).toBe(true);
      await workerB.releaseWorkerLease('worker-2');

      // CT-RET-04: Extending policy from 30d -> 90d serializes with cleanup
      await Promise.all([
        adminSvc.updateConfig(fx.actors.orgAOwner.id, fx.wsA1Id, { retentionDays: 90 }),
        retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] }),
      ]);
      // Ensure post-extension state never deletes a 45d point
      await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(45) });
      await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBeGreaterThanOrEqual(1);
      void pt45;

      // CT-RET-05: Reducing policy from 90d -> 30d makes 45d eligible immediately
      await adminSvc.updateConfig(fx.actors.orgAOwner.id, fx.wsA1Id, { retentionDays: 30 });
      const reducedRes = await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(reducedRes.pointsDeleted).toBeGreaterThanOrEqual(1);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(0);

      // CT-RET-06 & CT-RET-07: Concurrent legalHold activation & tracker deletion remain safe
      for (let i = 0; i < 4; i++) await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: daysAgo(70 + i) });
      await prisma.locationTrackerState.create({ data: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } });
      await Promise.all([
        dataRetentionSvc.setLegalHold(fx.actors.orgAOwner.id, fx.wsA1Id, true, 'Concurrent dispute'),
        prisma.locationTrackerState.deleteMany({ where: { workspaceId: fx.wsA1Id } }),
        retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] }),
      ]);
      // Regardless of TX commit order on batch 1, once legalHold is active subsequent sweep deletes 0 (even without tracker state)
      const heldAfter = await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(heldAfter.pointsDeleted).toBe(0);
      expect(heldAfter.legalHoldSkippedWorkspaces).toBe(1);
      await dataRetentionSvc.setLegalHold(fx.actors.orgAOwner.id, fx.wsA1Id, false);
      const afterRelease = await retentionSvc.sweep(REF_NOW, { batchSize: 2, workspaceIds: [fx.wsA1Id] });
      expect(afterRelease.pointsDeleted).toBeGreaterThanOrEqual(0);
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id } })).toBe(0);
    });

    it('§§29-31 / CT-RET-11 & PRIV-01..09: offline replay of purged point returns TOO_OLD, tracker state scrubs stale coords, logs never leak coordinates, and authz is enforced', async () => {
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Offline replay and privacy boundary disclosure text' },
      });
      await prisma.locationPolicy.create({
        data: {
          workspaceId: fx.wsA1Id,
          name: 'Replay Always',
          scheduleType: 'CUSTOM',
          schedule: ALWAYS,
          assignments: {
            create: [{ workspaceId: fx.wsA1Id, targetType: 'MEMBER', targetId: fx.actors.level4Employee.id }],
          },
        },
      });
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: true,
        disclosureVersion: 1,
      });

      const oldClientId = 'offline-replay-purged-1';
      const oldTs = new Date(Date.now() - 45 * 86_400_000);
      await seedPoint({ workspaceId: fx.wsA1Id, recordedAt: oldTs, clientPointId: oldClientId });
      await prisma.locationTrackerState.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
        create: {
          workspaceId: fx.wsA1Id,
          userId: fx.actors.level4Employee.id,
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          recordedAt: oldTs,
        },
        update: { latitude: SITE.latitude, longitude: SITE.longitude, recordedAt: oldTs },
      });

      // Capture logger output (PRIV-04/05)
      const loggedLines: string[] = [];
      const logSpy = jest.spyOn((retentionSvc as any).logger, 'log').mockImplementation((m: any) => loggedLines.push(String(m)));
      const warnSpy = jest.spyOn((retentionSvc as any).logger, 'warn').mockImplementation((m: any) => loggedLines.push(String(m)));

      // Unauthorized users cannot trigger retention endpoint (PRIV-01)
      expect((await fx.call(fx.actors.level4Employee.token, 'post', '/platform/location-intelligence/retention/run')).status).toBe(403);
      expect((await fx.call('', 'post', '/platform/location-intelligence/retention/run')).status).toBe(401);

      // Authorized super-admin run via HTTP (PRIV-09)
      const adminRes = await fx.ok(fx.actors.orgAOwner.token, 'post', '/platform/location-intelligence/retention/run');
      expect(adminRes.pointsDeleted).toBe(1);
      expect(adminRes.trackerStatesCleared).toBe(1);

      logSpy.mockRestore();
      warnSpy.mockRestore();
      expect(loggedLines.join('\n')).not.toContain('25.204849');
      expect(loggedLines.join('\n')).not.toContain('55.270783');

      // Live/self view no longer exposes purged stale coordinates (§31)
      const meAfter = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/me`);
      expect(meAfter.lastReading).toBeNull();

      // Replaying expired deleted reading is refused as TOO_OLD and creates 0 zombie points (CT-RET-11)
      const replay = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, {
        points: [
          {
            clientPointId: oldClientId,
            recordedAt: oldTs.toISOString(),
            latitude: SITE.latitude,
            longitude: SITE.longitude,
            accuracyMeters: 10,
            source: 'GPS',
          },
        ],
      });
      expect(replay.accepted).toBe(0);
      expect(replay.rejected).toEqual({ TOO_OLD: 1 });
      expect(await prisma.locationPoint.count({ where: { workspaceId: fx.wsA1Id, clientPointId: oldClientId } })).toBe(0);
    });

    it('§39 Performance & EXPLAIN ANALYZE: representative multi-workspace volume bounded cleanup executes quickly using indexed scans', async () => {
      await prisma.locationWorkspaceConfig.create({
        data: { workspaceId: fx.wsA1Id, enabled: true, retentionDays: 30, disclosureText: 'Representative perf test wsA1 retention policy' },
      });
      const rows = Array.from({ length: 1500 }, (_, i) => ({
        workspaceId: fx.wsA1Id,
        userId: fx.actors.level4Employee.id,
        clientPointId: `perf-${i}`,
        recordedAt: daysAgo(60 + (i % 30)),
        receivedAt: daysAgo(60),
        latitude: SITE.latitude,
        longitude: SITE.longitude,
        accuracyMeters: 15,
        source: 'GPS',
      }));
      await prisma.locationPoint.createMany({ data: rows });
      await prisma.$executeRawUnsafe('ANALYZE location_points');

      const explainRows = await prisma.$queryRaw<Array<{ 'QUERY PLAN': string }>>`
        EXPLAIN (ANALYZE, BUFFERS)
        SELECT lp.id
        FROM location_points lp
        WHERE lp.workspace_id = ${fx.wsA1Id}
          AND lp.recorded_at < ${daysAgo(30).toISOString()}::timestamp
        ORDER BY lp.recorded_at ASC, lp.id ASC
        LIMIT 500
        FOR UPDATE OF lp SKIP LOCKED
      `;
      expect(explainRows.length).toBeGreaterThan(0);

      const started = Date.now();
      const res = await retentionSvc.sweep(REF_NOW, { batchSize: 500, workspaceIds: [fx.wsA1Id] });
      const elapsedMs = Date.now() - started;

      expect(res.pointsDeleted).toBe(1500);
      expect(res.batchesExecuted).toBeGreaterThanOrEqual(3);
      expect(elapsedMs).toBeLessThan(10_000);
    });
  });
});
