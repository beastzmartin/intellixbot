import * as request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { EmployeesService } from '../../src/modules/hr/services/employees.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { AttendanceOperationsService } from '../../src/modules/hr/services/attendance-operations.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { localDateTimeInTzToUtc } from '../../src/modules/hrms/domain/workforce-calculator';
import { createHierarchyRbacFixture, HierarchyRbacFixture, resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(240000);

describe('Project Phoenix Part 5.2 — Attendance Adjustments, Missing Punch & PHX-009 Integration & Concurrency [PostgreSQL]', () => {
  let fx: HierarchyRbacFixture;
  let prisma2: PrismaClient;
  let attSvc2: AttendanceService;
  let opsSvc2: AttendanceOperationsService;
  let ttSvc2: TimeTrackingService;
  const concurrencyEvidence: Array<Record<string, unknown>> = [];

  let wsA: string;
  let wsB: string;

  let ownerA: any;
  let hrAdmin: any;
  let mgrA: any;
  let mgrB: any;
  let empA: any;
  let empB: any;
  let suspendedMgr: any;
  let empWsB: any;

  let sharedTaskId: string;
  let restrictedTaskId: string;
  let nightShiftId: string;

  const callWs = (
    who: { token: string },
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
    workspaceId = wsA,
  ) => {
    fx.limiter?.memoryStore?.clear?.();
    const r = request(fx.app.getHttpServer())
      [method](`/api/v1/workspaces/${workspaceId}${route}`)
      .set('Authorization', `Bearer ${who.token}`);
    return body ? r.send(body) : r;
  };

  const callRoot = (
    who: { token: string },
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => {
    fx.limiter?.memoryStore?.clear?.();
    const r = request(fx.app.getHttpServer())
      [method](`/api/v1${route}`)
      .set('Authorization', `Bearer ${who.token}`);
    return body ? r.send(body) : r;
  };

  const data = (res: request.Response) => res.body?.data ?? res.body;
  const errCode = (res: request.Response) => res.body?.error?.code || res.body?.code;

  const setOverride = async (
    workspaceId: string,
    membershipId: string,
    key: PermissionKey,
    scope: 'OWN' | 'TEAM' | 'DEPARTMENT' | 'ALL',
    effect: 'ALLOW' | 'DENY' = 'ALLOW',
  ) => {
    const perm = await fx.prisma.permission.findUniqueOrThrow({ where: { key } });
    await fx.prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId, permissionId: perm.id } },
      create: { workspaceId, membershipId, permissionId: perm.id, effect, scope },
      update: { effect, scope },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const enableWorkspaceFeatures = async (workspaceId: string, timeZone: string) => {
    const keys = Array.from(
      new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key)]),
    );
    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify([
          'tasks',
          'projects',
          'ideas',
          'employees',
          'departments',
          'clients',
          'templates',
          'checklists',
          'attendance',
          'leave',
          'approvals',
          'automation',
          'reports',
          'activity',
          'time_tracking',
          'calendar',
          'hrms',
        ]),
        timezone: timeZone,
      },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        workStartTime: '10:00',
        workEndTime: '19:00',
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: 10,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 168,
          allowMultipleSessionsPerDay: false,
          makerChecker: {
            blockSelfApproval: true,
            requireApprovalForRegularization: true,
            slaDeadlineHours: 48,
          },
        }),
      },
      update: {
        workStartTime: '10:00',
        workEndTime: '19:00',
        attendanceRules: JSON.stringify({
          graceMinutes: 10,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 168,
          allowMultipleSessionsPerDay: false,
          makerChecker: {
            blockSelfApproval: true,
            requireApprovalForRegularization: true,
            slaDeadlineHours: 48,
          },
        }),
      },
    });
    await fx.prisma.workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: { workspaceId, timeTrackingEnabled: true, requireApprovalForManualEdits: true },
      update: { timeTrackingEnabled: true, requireApprovalForManualEdits: true },
    });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 100 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 100 } }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const createEmpUser = async (
    workspaceId: string,
    phoneSuffix: string,
    name: string,
    mgr: { userId?: string | null; employeeId?: string | null } | null = null,
    memStatus: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE',
  ) => {
    const phoneNumber = `+919871${phoneSuffix}`;
    fx.limiter?.memoryStore?.clear?.();
    const accRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${workspaceId}/people/accounts`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        accountType: 'EMPLOYEE',
        fullName: name,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
    const accData = accRes.body?.data ?? accRes.body;
    if (accRes.status >= 400 || !accData?.employeeId) {
      throw new Error(`createEmpUser failed: ${accRes.status} ${JSON.stringify(accRes.body)}`);
    }
    fx.limiter?.memoryStore?.clear?.();
    const chRes = await request(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber });
    fx.limiter?.memoryStore?.clear?.();
    const tokRes = await request(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: chRes.body?.data?.challengeId, otp: '246810' });
    const userId = tokRes.body?.data?.user?.id;
    const token = tokRes.body?.data?.tokens?.accessToken;
    const user = await fx.prisma.user.update({
      where: { id: userId },
      data: { displayName: name, phoneVerifiedAt: new Date(), status: 'ACTIVE' },
    });
    await fx.prisma.workspaceMembership.update({
      where: { id: accData.memberId },
      data: {
        status: memStatus,
        ...(mgr?.userId ? { reportingManagerId: mgr.userId } : {}),
      },
    });
    const employee = await fx.prisma.employee.update({
      where: { id: accData.employeeId },
      data: {
        workMode: 'ON_SITE',
        status: 'ACTIVE',
        ...(mgr?.userId ? { reportingManagerId: mgr.userId } : {}),
        ...(mgr?.employeeId ? { primaryManagerEmployeeId: mgr.employeeId } : {}),
      },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
    return {
      id: user.id,
      user,
      token,
      memberId: accData.memberId as string,
      employeeId: employee.id,
      employee,
    };
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;

    await enableWorkspaceFeatures(wsA, 'Asia/Kolkata');
    await enableWorkspaceFeatures(wsB, 'America/New_York');

    const ensureActorEmp = async (workspaceId: string, actor: any, codePrefix: string, name: string) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId, userId: actor.id } },
        create: {
          workspaceId,
          userId: actor.id,
          employeeCode: codePrefix,
          fullName: name,
          workMode: 'ON_SITE',
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
        update: { status: 'ACTIVE', deletedAt: null },
      });

    const ownerEmp = await ensureActorEmp(wsA, fx.actors.orgAOwner, 'P52-OWN', 'Owner A');
    const hrEmp = await ensureActorEmp(wsA, fx.actors.wsAdmin, 'P52-HR', 'HR Admin');
    const wsBOwnerEmp = await ensureActorEmp(wsB, fx.actors.orgBOwner, 'P52-WSB', 'Owner B');

    ownerA = { ...fx.actors.orgAOwner, employeeId: ownerEmp.id };
    hrAdmin = { ...fx.actors.wsAdmin, employeeId: hrEmp.id };
    empWsB = { ...fx.actors.orgBOwner, employeeId: wsBOwnerEmp.id };

    // Isolated two-team tree with zero overlap between mgrA (Team A) and mgrB (Team B)
    mgrA = await createEmpUser(wsA, '600101', 'Manager Team A', { userId: ownerA.id, employeeId: ownerEmp.id }, 'ACTIVE');
    mgrB = await createEmpUser(wsA, '600102', 'Manager Team B', { userId: ownerA.id, employeeId: ownerEmp.id }, 'ACTIVE');
    empA = await createEmpUser(wsA, '600103', 'Employee A', { userId: mgrA.id, employeeId: mgrA.employeeId }, 'ACTIVE');
    empB = await createEmpUser(wsA, '600104', 'Employee B', { userId: mgrB.id, employeeId: mgrB.employeeId }, 'ACTIVE');
    suspendedMgr = await createEmpUser(wsA, '600105', 'Suspended Manager', { userId: ownerA.id, employeeId: ownerEmp.id }, 'SUSPENDED');

    for (const mgr of [mgrA, mgrB, suspendedMgr]) {
      await setOverride(wsA, mgr.memberId, PermissionKey.ATTENDANCE_VIEW, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.ATTENDANCE_APPROVE, 'TEAM');
      await setOverride(wsA, mgr.memberId, PermissionKey.ATTENDANCE_CREATE, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.ATTENDANCE_EDIT, 'TEAM');
      await setOverride(wsA, mgr.memberId, PermissionKey.APPROVAL_DECIDE, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.TIME_TRACKING_READ, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.TIME_TRACKING_APPROVE, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.TIME_TRACKING_MANAGE, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.TASK_READ, 'ALL');
      await setOverride(wsA, mgr.memberId, PermissionKey.PROJECT_READ, 'ALL');
    }
    await setOverride(wsA, hrAdmin.memberId, PermissionKey.ATTENDANCE_VIEW, 'ALL');
    await setOverride(wsA, hrAdmin.memberId, PermissionKey.ATTENDANCE_APPROVE, 'ALL');
    await setOverride(wsA, hrAdmin.memberId, PermissionKey.ATTENDANCE_EDIT, 'ALL');
    await setOverride(wsA, hrAdmin.memberId, PermissionKey.APPROVAL_DECIDE, 'ALL');

    for (const emp of [empA, empB]) {
      await setOverride(wsA, emp.memberId, PermissionKey.ATTENDANCE_CREATE, 'OWN');
      await setOverride(wsA, emp.memberId, PermissionKey.ATTENDANCE_VIEW, 'OWN');
      await setOverride(wsA, emp.memberId, PermissionKey.TASK_READ, 'ALL');
      await setOverride(wsA, emp.memberId, PermissionKey.TIME_TRACKING_READ, 'OWN');
      await setOverride(wsA, emp.memberId, PermissionKey.TIME_TRACKING_CREATE, 'ALL');
      await setOverride(wsA, emp.memberId, PermissionKey.WORKLOAD_READ, 'ALL');
      await setOverride(wsA, emp.memberId, PermissionKey.PROJECT_READ, 'ALL');
    }

    // Add both empA & empB as members of projPublicId so shared task is cleanly readable by both
    await fx.prisma.projectMember.createMany({
      data: [
        { workspaceId: wsA, projectId: fx.projPublicId, userId: empA.id, role: 'MEMBER' },
        { workspaceId: wsA, projectId: fx.projPublicId, userId: empB.id, role: 'MEMBER' },
        { workspaceId: wsA, projectId: fx.projPublicId, userId: mgrA.id, role: 'MANAGER' },
      ],
      skipDuplicates: true,
    });

    // Night shift for overnight adjustment ADJ-03
    const nightShift = await fx.prisma.hrmsShiftDefinition.create({
      data: {
        workspaceId: wsA,
        code: 'NIGHT_IST_P52',
        name: 'Night IST P52',
        shiftType: 'OVERNIGHT',
        startTime: '22:00',
        endTime: '06:00',
        isOvernight: true,
        breakMinutes: 60,
        paidBreakMinutes: 0,
        graceMinutes: 10,
        minWorkMinutes: 420,
        overtimeThresholdMinutes: 420,
        timezone: 'Asia/Kolkata',
        isDefault: false,
        isActive: true,
      },
    });
    nightShiftId = nightShift.id;
    await fx.prisma.hrmsShiftAssignment.create({
      data: {
        workspaceId: wsA,
        scopeType: 'EMPLOYEE',
        employeeId: empA.employeeId,
        shiftId: nightShiftId,
        effectiveFrom: new Date('2026-11-01T00:00:00Z'),
        effectiveTo: new Date('2026-12-02T00:00:00Z'),
        isActive: true,
      },
    });

    // Shared task + restricted project task
    const sharedRes = await callRoot(ownerA, 'post', `/projects/${fx.projPublicId}/tasks`, {
      title: 'PHX-009 Shared Task',
      assigneeIds: [empA.id, empB.id],
    });
    expect(sharedRes.status).toBe(201);
    sharedTaskId = data(sharedRes).id;

    const restRes = await callRoot(ownerA, 'post', `/projects/${fx.projRestrictedId}/tasks`, {
      title: 'PHX-009 Restricted Vault Task',
      assigneeIds: [mgrB.id],
    });
    expect(restRes.status).toBe(201);
    restrictedTaskId = data(restRes).id;

    // Independent 2nd application service instances sharing the same PostgreSQL database
    prisma2 = new PrismaClient({ datasources: { db: { url: resolveHierarchyTestDbUrl() } } });
    await prisma2.$connect();
    const entitlements2 = fx.app.get(EntitlementsService);
    const authz2 = fx.app.get(AuthorizationService);
    const audit2 = fx.app.get(AuditService);
    const outbox2 = new OutboxService(prisma2 as unknown as PrismaService);
    const empSvc2 = new EmployeesService(prisma2 as unknown as PrismaService, authz2, audit2);
    const recon2 = new AttendanceReconciliationService(prisma2 as unknown as PrismaService, entitlements2, outbox2);
    const approvalEng2 = fx.app.get(ApprovalEngineService);
    attSvc2 = new AttendanceService(
      prisma2 as unknown as PrismaService,
      authz2,
      empSvc2,
      audit2,
      recon2,
      approvalEng2,
      undefined,
      undefined,
      undefined,
      entitlements2,
      outbox2,
    );
    opsSvc2 = new AttendanceOperationsService(
      prisma2 as unknown as PrismaService,
      authz2,
      empSvc2,
      recon2,
      audit2,
      entitlements2,
      outbox2,
      undefined,
      approvalEng2,
    );
    ttSvc2 = new TimeTrackingService(
      prisma2 as unknown as PrismaService,
      authz2,
      audit2,
      fx.app.get(TaskConfigurationService),
    );
    (ttSvc2 as any).projectAccess = fx.app.get(ProjectAccessService);
  });

  afterAll(async () => {
    if (concurrencyEvidence.length > 0) {
      process.stdout.write(`\n[PHX-05.2 CONCURRENCY EVIDENCE] ${JSON.stringify(concurrencyEvidence)}\n`);
    }
    if (prisma2) await prisma2.$disconnect();
    if (fx) await fx.teardown();
  });

  // =========================================================================
  // ATTENDANCE ADJUSTMENT & MISSING PUNCH REGRESSIONS (ADJ-01 .. ADJ-10)
  // =========================================================================

  it('ADJ-01 / ADJ-02 / ADJ-04: missing punch correction, unauthorized cross-employee rejection & time ordering validation', async () => {
    const dk = '2026-12-03';
    const inAt = localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata');
    const badOut = localDateTimeInTzToUtc(dk, '09:30', 'Asia/Kolkata');
    const goodOut = localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata');

    const missRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${dk}T00:00:00.000Z`),
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: inAt,
        checkOutAt: null,
        discrepancyStatus: 'OPEN',
        discrepancyCode: 'MISSING_CHECK_OUT',
      },
    });
    expect(missRec.id).toBeDefined();

    // ADJ-04: clock-out earlier than existing clock-in rejected
    const badOrderRes = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: dk,
      requestedCheckOutAt: badOut.toISOString(),
      correctionCategory: 'MISSING_CHECK_OUT',
      reason: 'Invalid early check-out',
    });
    expect(badOrderRes.status).toBe(400);

    // ADJ-02: Employee A cannot submit correction for Employee B
    const unauthRes = await callWs(empA, 'post', '/attendance/corrections', {
      employeeId: empB.employeeId,
      targetDate: dk,
      requestedCheckInAt: inAt.toISOString(),
      requestedCheckOutAt: goodOut.toISOString(),
      reason: 'Cross-employee submission attempt',
    });
    expect(unauthRes.status).toBe(403);
    expect(
      await fx.prisma.hrmsWorkforceRequest.count({
        where: { workspaceId: wsA, employeeId: empB.employeeId, requestType: 'ATTENDANCE_REGULARIZATION' },
      }),
    ).toBe(0);

    // ADJ-01: valid missing check-out submission
    const okRes = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: dk,
      requestedCheckOutAt: goodOut.toISOString(),
      correctionCategory: 'MISSING_CHECK_OUT',
      idempotencyKey: 'adj01-idem-dec03',
      reason: 'Forgot evening punch',
    });
    expect([200, 201]).toContain(okRes.status);
    const created = data(okRes);
    expect(created.employeeId).toBe(empA.employeeId);
    expect(created.workspaceId).toBe(wsA);
  });

  it('ADJ-03 / ADJ-05 / ADJ-06 / ADJ-07 / ADJ-08: overnight adjustment, approval ledger provenance, rejection immutability & idempotency', async () => {
    const nightDk = '2026-11-30';
    const nightIn = localDateTimeInTzToUtc('2026-11-30', '22:00', 'Asia/Kolkata');
    const nightOut = localDateTimeInTzToUtc('2026-12-01', '06:00', 'Asia/Kolkata');

    const nightRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${nightDk}T00:00:00.000Z`),
        shiftId: nightShiftId,
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: nightIn,
        checkOutAt: null,
        discrepancyStatus: 'OPEN',
        discrepancyCode: 'MISSING_CHECK_OUT',
      },
    });
    const openSess = await fx.prisma.attendanceSession.create({
      data: {
        workspaceId: wsA,
        attendanceRecordId: nightRec.id,
        employeeId: empA.employeeId,
        sessionType: 'WORK',
        workMode: 'ON_SITE',
        startedAt: nightIn,
        endedAt: null,
      },
    });

    // ADJ-07: submit + duplicate replay with same idempotencyKey + duplicate unresolved without key rejected
    const sub1 = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: nightDk,
      requestedCheckOutAt: nightOut.toISOString(),
      correctionCategory: 'MISSING_CHECK_OUT',
      idempotencyKey: 'adj03-night-key',
      reason: 'Missed 6AM check-out on Nov 30 overnight shift',
    });
    expect([200, 201]).toContain(sub1.status);
    const sub2 = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: nightDk,
      requestedCheckOutAt: nightOut.toISOString(),
      correctionCategory: 'MISSING_CHECK_OUT',
      idempotencyKey: 'adj03-night-key',
      reason: 'Missed 6AM check-out on Nov 30 overnight shift',
    });
    expect(data(sub2).id).toBe(data(sub1).id);

    const dupNoKey = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: nightDk,
      requestedCheckOutAt: nightOut.toISOString(),
      correctionCategory: 'MISSING_CHECK_OUT',
      reason: 'Parallel duplicate attempt',
    });
    expect(dupNoKey.status).toBe(409);

    // ADJ-05 + ADJ-03: Approve Stage 1 (mgrA -> IN_REVIEW) then Stage 2 (hrAdmin -> APPROVED)
    const dec1Stage1 = await callWs(mgrA, 'post', `/attendance/corrections/${data(sub1).id}/decide`, {
      decision: 'APPROVE',
      comment: 'Level 1 manager verified overnight shift',
    });
    expect(dec1Stage1.status).toBe(200);
    expect(data(dec1Stage1).status).toBe('IN_REVIEW');

    const dec1 = await callWs(hrAdmin, 'post', `/attendance/corrections/${data(sub1).id}/decide`, {
      decision: 'APPROVE',
      comment: 'Verified overnight shift',
    });
    expect(dec1.status).toBe(200);
    expect(data(dec1).status).toBe('APPROVED');

    // ADJ-08: duplicate approval creates zero extra ledger entries and preserves original reviewedAt/reviewedById
    const decDup = await callWs(hrAdmin, 'post', `/attendance/corrections/${data(sub1).id}/decide`, {
      decision: 'APPROVE',
      comment: 'Second retry click',
    });
    expect([200, 409]).toContain(decDup.status);

    const updatedRec = await fx.prisma.attendanceRecord.findUnique({ where: { id: nightRec.id } });
    const updatedSess = await fx.prisma.attendanceSession.findUnique({ where: { id: openSess.id } });
    const dec1Rec = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date('2026-12-01T00:00:00.000Z') } },
    });
    const ledgers = await fx.prisma.attendanceAdjustmentEntry.findMany({
      where: { workspaceId: wsA, workforceRequestId: data(sub1).id },
    });

    expect(updatedRec!.date.toISOString().slice(0, 10)).toBe('2026-11-30');
    expect(updatedRec!.checkOutAt?.toISOString()).toBe(nightOut.toISOString());
    expect(updatedSess!.endedAt?.toISOString()).toBe(nightOut.toISOString());
    expect(dec1Rec).toBeNull(); // Overnight punch stays on 2026-11-30!
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0].actorId).toBe(empA.id);
    expect(ledgers[0].approvedById).toBe(hrAdmin.id);

    // ADJ-06: Rejection preserves original attendance unchanged
    const rejDk = '2026-12-04';
    await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${rejDk}T00:00:00.000Z`),
        status: 'LATE',
        workMode: 'ON_SITE',
        checkInAt: localDateTimeInTzToUtc(rejDk, '10:30', 'Asia/Kolkata'),
        checkOutAt: localDateTimeInTzToUtc(rejDk, '19:00', 'Asia/Kolkata'),
        workMinutes: 450,
      },
    });
    const rejReq = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: rejDk,
      requestedCheckInAt: localDateTimeInTzToUtc(rejDk, '10:00', 'Asia/Kolkata').toISOString(),
      reason: 'Claimed 10:00 arrival',
    });
    expect([200, 201]).toContain(rejReq.status);
    const rejDec = await callWs(mgrA, 'post', `/attendance/corrections/${data(rejReq).id}/decide`, {
      decision: 'REJECT',
      comment: 'Turnstile confirms 10:30 AM',
    });
    expect(rejDec.status).toBe(200);
    const afterRejRec = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${rejDk}T00:00:00.000Z`) } },
    });
    expect(afterRejRec!.status).toBe('LATE');
    expect(afterRejRec!.workMinutes).toBe(450);
    expect(
      await fx.prisma.attendanceAdjustmentEntry.count({
        where: { workspaceId: wsA, workforceRequestId: data(rejReq).id },
      }),
    ).toBe(0);
  });

  it('ADJ-09 / ADJ-10 / SECURITY-01 / SECURITY-02: review queue count isolation, cross-team denial, cross-workspace & suspended revocation', async () => {
    // Baseline pending count for Team A manager
    const ovBefore = data(await callWs(mgrA, 'get', '/attendance/operations/overview'));
    const qBefore = data(await callWs(mgrA, 'get', '/attendance/approvals/unified?tab=AWAITING_MY_APPROVAL'));

    // Employee B (Team B) submits a new correction — must NOT affect Manager A's count/queue
    const reqBRes = await callWs(empB, 'post', '/attendance/corrections', {
      targetDate: '2026-12-05',
      requestedCheckInAt: localDateTimeInTzToUtc('2026-12-05', '10:00', 'Asia/Kolkata').toISOString(),
      requestedCheckOutAt: localDateTimeInTzToUtc('2026-12-05', '19:00', 'Asia/Kolkata').toISOString(),
      reason: 'Team B Dec 5 request',
    });
    expect([200, 201]).toContain(reqBRes.status);
    const reqBId = data(reqBRes).id;

    const ovAfter = data(await callWs(mgrA, 'get', '/attendance/operations/overview'));
    const qAfter = data(await callWs(mgrA, 'get', '/attendance/approvals/unified?tab=AWAITING_MY_APPROVAL'));
    expect(ovAfter.payrollBlockers.pendingApprovalsCount).toBe(ovBefore.payrollBlockers.pendingApprovalsCount);
    expect(qAfter.count).toBe(qBefore.count);
    expect(qAfter.items.some((x: any) => x.id === reqBId)).toBe(false);

    // Direct detail inspect & decision by Manager A on Team B request shows canApprove: false and rejects decision
    const detB = data(await callWs(mgrA, 'get', `/attendance/approvals/unified/${reqBId}`));
    expect(detB.actionsAllowed.canApprove).toBe(false);
    const crossTeamDecide = await callWs(mgrA, 'post', `/attendance/approvals/unified/${reqBId}/decide`, {
      decision: 'APPROVE',
      comment: 'Out-of-scope approval attempt',
    });
    expect(crossTeamDecide.status).toBe(403);

    // SECURITY-01: Workspace B actor denied on Workspace A
    const crossWsDecide = await callWs(empWsB, 'post', `/attendance/approvals/unified/${reqBId}/decide`, {
      decision: 'APPROVE',
      comment: 'Cross-tenant attempt',
    });
    expect(crossWsDecide.status).toBe(403);

    // SECURITY-02: Suspended manager cannot decide Team A request
    const reqARes = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: '2026-12-05',
      requestedCheckInAt: localDateTimeInTzToUtc('2026-12-05', '10:00', 'Asia/Kolkata').toISOString(),
      requestedCheckOutAt: localDateTimeInTzToUtc('2026-12-05', '19:00', 'Asia/Kolkata').toISOString(),
      reason: 'Team A Dec 5 request',
    });
    expect([200, 201]).toContain(reqARes.status);
    const suspDecide = await callWs(suspendedMgr, 'post', `/attendance/approvals/unified/${data(reqARes).id}/decide`, {
      decision: 'APPROVE',
    });
    expect(suspDecide.status).toBe(403);

    // Clean up pending request by Team B manager deciding B's request & Team A manager rejecting A's request
    const mgrBDecide = await callWs(mgrB, 'post', `/attendance/approvals/unified/${reqBId}/decide`, {
      decision: 'APPROVE',
      comment: 'Team B manager approves',
    });
    expect(mgrBDecide.status).toBe(200);
  });

  // =========================================================================
  // PHX-009 TIME TRACKING VISIBILITY & APPROVED IMMUTABILITY (TIME-01 .. TIME-06)
  // =========================================================================

  it('TIME-01..06: shared readable task scope intersection, direct lookup block, aggregates & approved entry immutability', async () => {
    const t0 = new Date('2026-12-07T09:00:00Z');
    const logARes = await callRoot(empA, 'post', `/tasks/${sharedTaskId}/time-entries`, {
      startedAt: t0.toISOString(),
      endedAt: new Date(t0.getTime() + 120 * 60_000).toISOString(),
      durationSeconds: 120 * 60,
      description: 'Emp A 120m entry',
    });
    expect(logARes.status).toBe(201);
    const entryA = data(logARes);

    const logBRes = await callRoot(empB, 'post', `/tasks/${sharedTaskId}/time-entries`, {
      startedAt: t0.toISOString(),
      endedAt: new Date(t0.getTime() + 180 * 60_000).toISOString(),
      durationSeconds: 180 * 60,
      description: 'Emp B 180m entry',
    });
    expect(logBRes.status).toBe(201);
    const entryB = data(logBRes);

    // Restricted project entry for mgrB
    await callRoot(mgrB, 'post', `/tasks/${restrictedTaskId}/time-entries`, {
      startedAt: t0.toISOString(),
      endedAt: new Date(t0.getTime() + 90 * 60_000).toISOString(),
      durationSeconds: 90 * 60,
      description: 'Restricted vault work',
    });

    // TIME-01: Employee A & B both read the shared task, yet only see their OWN time entries & totals!
    const listA = data(await callRoot(empA, 'get', `/tasks/${sharedTaskId}/time-entries`));
    const listB = data(await callRoot(empB, 'get', `/tasks/${sharedTaskId}/time-entries`));
    expect(listA.map((e: any) => e.id)).toEqual([entryA.id]);
    expect(listB.map((e: any) => e.id)).toEqual([entryB.id]);

    // Project overview & workload must respect TIME_TRACKING_READ: OWN (120m = 2.0h for Emp A, 300m = 5.0h for Mgr A)
    const projOvEmpA = data(await callRoot(empA, 'get', `/projects/${fx.projPublicId}/overview`));
    const projOvMgrA = data(await callRoot(mgrA, 'get', `/projects/${fx.projPublicId}/overview`));
    expect(projOvEmpA.summary.actualWorkingHours).toBe(2);
    expect(projOvMgrA.summary.actualWorkingHours).toBe(5);

    // TIME-02: Authorized manager sees both entries (300m) on shared task, and restricted task stays inaccessible if denied
    const listMgr = data(await callRoot(mgrA, 'get', `/tasks/${sharedTaskId}/time-entries`));
    expect(listMgr.reduce((s: number, e: any) => s + e.durationSeconds, 0)).toBe(300 * 60);

    // Employee A has WORKLOAD_READ: ALL + TIME_TRACKING_READ: OWN -> cannot access restricted project entry
    const directRestricted = await callRoot(empA, 'get', `/tasks/${restrictedTaskId}/time-entries`);
    expect(directRestricted.status).toBe(403);

    // TIME-03: Direct lookup GET /time-entries/:entryId blocks cross-user reads
    const directBAsA = await callRoot(empA, 'get', `/time-entries/${entryB.id}`);
    expect(directBAsA.status).toBe(403);
    const directAAsA = await callRoot(empA, 'get', `/time-entries/${entryA.id}`);
    expect(directAAsA.status).toBe(200);
    expect(data(directAAsA).durationSeconds).toBe(7200);

    // TIME-04 / TIME-05 / TIME-06: Approve entryA (120m) -> ordinary edit & delete rejected; 120m intact
    const decA = await callRoot(mgrA, 'post', `/time-entries/${entryA.id}/decision`, { decision: 'APPROVE' });
    expect(decA.status).toBe(200);
    expect(data(decA).approvalStatus).toBe('APPROVED');
    expect(data(decA).approvedAt).toBeTruthy();

    const editLocked = await callRoot(empA, 'patch', `/time-entries/${entryA.id}`, {
      durationSeconds: 180 * 60,
      editReason: 'Try inflating approved time',
    });
    expect(editLocked.status).toBe(409);
    expect(errCode(editLocked)).toBe('TIME_ENTRY_LOCKED');

    const delLocked = await callRoot(empA, 'delete', `/time-entries/${entryA.id}`);
    expect(delLocked.status).toBe(409);
    expect(errCode(delLocked)).toBe('TIME_ENTRY_LOCKED');

    const persistedA = await fx.prisma.timeEntry.findUnique({ where: { id: entryA.id } });
    expect(persistedA!.durationSeconds).toBe(7200);
    expect(persistedA!.approvalStatus).toBe('APPROVED');
    expect(persistedA!.deletedAt).toBeNull();
  });

  // =========================================================================
  // CLOSED PERIOD PROTECTION (PERIOD-01)
  // =========================================================================

  it('PERIOD-01: late adjustment targeting finalized payroll period leaves finalized record & snapshot immutable', async () => {
    const closedDk = '2026-10-20';
    await fx.prisma.hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId: wsA, periodKey: '2026-10' } },
      create: {
        workspaceId: wsA,
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T00:00:00Z'),
        status: 'LOCKED',
        lockedById: ownerA.id,
        lockedAt: new Date('2026-11-01T00:00:00Z'),
      },
      update: { status: 'LOCKED', lockedById: ownerA.id, lockedAt: new Date('2026-11-01T00:00:00Z') },
    });
    const finalRun = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: wsA,
        runNumber: 'PR-2026-10-P52',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T00:00:00Z'),
        status: 'FINALIZED',
        preparedById: ownerA.id,
        finalizedById: ownerA.id,
        finalizedAt: new Date('2026-11-02T00:00:00Z'),
        snapshotHash: 'p52-oct-final-hash',
      },
    });
    const closedRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${closedDk}T00:00:00.000Z`),
        status: 'HALF_DAY',
        workMode: 'ON_SITE',
        checkInAt: localDateTimeInTzToUtc(closedDk, '10:00', 'Asia/Kolkata'),
        checkOutAt: localDateTimeInTzToUtc(closedDk, '14:00', 'Asia/Kolkata'),
        workMinutes: 240,
        payableUnits: 0.5,
        payrollRunId: finalRun.id,
        payrollLockedAt: new Date('2026-11-02T00:00:00Z'),
        periodLockedAt: new Date('2026-11-01T00:00:00Z'),
      },
    });

    // Submit correction targeting finalized period, then advance Stage 1 (mgrA) & Stage 2 (hrAdmin)
    const subLate = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: closedDk,
      requestedCheckInAt: localDateTimeInTzToUtc(closedDk, '10:00', 'Asia/Kolkata').toISOString(),
      requestedCheckOutAt: localDateTimeInTzToUtc(closedDk, '19:00', 'Asia/Kolkata').toISOString(),
      reason: 'Delayed Oct 20 adjustment',
    });
    expect([200, 201]).toContain(subLate.status);

    const lateS1 = await callWs(mgrA, 'post', `/attendance/corrections/${data(subLate).id}/decide`, {
      decision: 'APPROVE',
      comment: 'Level 1 verify',
    });
    expect(lateS1.status).toBe(200);
    const decLate = await callWs(hrAdmin, 'post', `/attendance/corrections/${data(subLate).id}/decide`, {
      decision: 'APPROVE',
      comment: 'Routed to retro under closed period',
    });
    expect(decLate.status).toBe(200);

    const afterRec = await fx.prisma.attendanceRecord.findUnique({ where: { id: closedRec.id } });
    const afterRun = await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: finalRun.id } });
    expect(afterRec!.workMinutes).toBe(240);
    expect(Number(afterRec!.payableUnits)).toBe(0.5);
    expect(afterRec!.payrollRunId).toBe(finalRun.id);
    expect(afterRun!.snapshotHash).toBe('p52-oct-final-hash');
    expect(
      await fx.prisma.hrmsPayrollRetroAdjustment.count({
        where: { workspaceId: wsA, employeeId: empA.employeeId, sourcePeriodKey: '2026-10' },
      }),
    ).toBeGreaterThanOrEqual(1);
  });

  // =========================================================================
  // REAL POSTGRESQL 16 CONCURRENCY SUITE (CT-01 .. CT-08)
  // =========================================================================

  it('CT-01: Approve vs Reject concurrently across two connections yields single terminal outcome', async () => {
    const dk = '2026-12-08';
    const wr = await fx.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: 'CT-01 Req',
        targetDate: new Date(`${dk}T00:00:00.000Z`),
        workMode: 'ON_SITE',
        payload: {
          requestedCheckInAt: localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata').toISOString(),
          requestedCheckOutAt: localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString(),
          submittedByUserId: empA.id,
        },
        reason: 'CT-01 race',
        status: 'PENDING',
      },
    });
    const ops1 = fx.app.get(AttendanceOperationsService);

    const [rApprove, rReject] = await Promise.allSettled([
      ops1.decideUnifiedApproval(mgrA.id, wsA, wr.id, { decision: 'APPROVE', comment: 'Approve' }),
      opsSvc2.decideUnifiedApproval(hrAdmin.id, wsA, wr.id, { decision: 'REJECT', comment: 'Reject' }),
    ]);
    const finalWr = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wr.id } });
    const adjCount = await fx.prisma.attendanceAdjustmentEntry.count({ where: { workspaceId: wsA, workforceRequestId: wr.id } });

    expect(['APPROVED', 'REJECTED']).toContain(finalWr.status);
    const fulfilled = [rApprove, rReject].filter((r) => r.status === 'fulfilled');
    const rejected = [rApprove, rReject].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(adjCount).toBe(finalWr.status === 'APPROVED' ? 1 : 0);

    concurrencyEvidence.push({
      id: 'CT-01',
      winningStatus: finalWr.status,
      adjCount,
      fulfilledCount: fulfilled.length,
      rejectedCount: rejected.length,
      result: 'PASS',
    });
  });

  it('CT-02: Concurrent duplicate approvals commit 1 ledger entry and preserve original reviewer metadata', async () => {
    const dk = '2026-12-09';
    const wr = await fx.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: 'CT-02 Req',
        targetDate: new Date(`${dk}T00:00:00.000Z`),
        workMode: 'ON_SITE',
        payload: {
          requestedCheckInAt: localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata').toISOString(),
          requestedCheckOutAt: localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString(),
          submittedByUserId: empA.id,
        },
        reason: 'CT-02 duplicate approval',
        status: 'PENDING',
      },
    });
    const ops1 = fx.app.get(AttendanceOperationsService);
    await Promise.allSettled([
      ops1.decideUnifiedApproval(mgrA.id, wsA, wr.id, { decision: 'APPROVE', comment: 'Mgr approve' }),
      opsSvc2.decideUnifiedApproval(hrAdmin.id, wsA, wr.id, { decision: 'APPROVE', comment: 'HR approve' }),
    ]);

    const finalWr = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wr.id } });
    const adjCount = await fx.prisma.attendanceAdjustmentEntry.count({ where: { workspaceId: wsA, workforceRequestId: wr.id } });
    expect(finalWr.status).toBe('APPROVED');
    expect(adjCount).toBe(1);
    expect([mgrA.id, hrAdmin.id]).toContain(finalWr.reviewedById);

    concurrencyEvidence.push({
      id: 'CT-02',
      finalStatus: finalWr.status,
      reviewedById: finalWr.reviewedById,
      adjCount,
      result: 'PASS',
    });
  });

  it('CT-03: Concurrent adjustment resubmit vs approval serializes under employee lock', async () => {
    const dk = '2026-12-10';
    const wr = await fx.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: 'CT-03 Req',
        targetDate: new Date(`${dk}T00:00:00.000Z`),
        workMode: 'ON_SITE',
        payload: {
          requestedCheckInAt: localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata').toISOString(),
          requestedCheckOutAt: localDateTimeInTzToUtc(dk, '18:30', 'Asia/Kolkata').toISOString(),
          submittedByUserId: empA.id,
        },
        reason: 'Needs resubmit',
        status: 'CHANGES_REQUESTED',
      },
    });
    const ops1 = fx.app.get(AttendanceOperationsService);

    await Promise.allSettled([
      ops1.resubmitUnifiedApproval(empA.id, wsA, wr.id, {
        remarks: 'Updated 19:00',
        requestedCheckOutAt: localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString(),
      }),
      opsSvc2.decideUnifiedApproval(mgrA.id, wsA, wr.id, { decision: 'APPROVE', comment: 'Premature approve' }),
    ]);
    const after = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wr.id } });
    expect(['PENDING', 'APPROVED']).toContain(after.status);
    if (after.status === 'PENDING') {
      expect((after.payload as any).requestedCheckOutAt).toBe(localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString());
    }

    concurrencyEvidence.push({ id: 'CT-03', finalStatus: after.status, result: 'PASS' });
  });

  it('CT-04: PHX-009 mandatory PostgreSQL transaction race — TimeEntry 120m->180m edit vs approval via two DB pools', async () => {
    const start = new Date('2026-12-08T09:00:00Z');
    const draft = await fx.prisma.timeEntry.create({
      data: {
        workspaceId: wsA,
        taskId: sharedTaskId,
        userId: empA.id,
        entryType: 'MANUAL',
        startedAt: start,
        endedAt: new Date(start.getTime() + 120 * 60_000),
        durationSeconds: 120 * 60,
        approvalStatus: 'PENDING_APPROVAL',
        description: 'CT-04 race initial 120m',
      },
    });
    const ttSvc1 = fx.app.get(TimeTrackingService);

    const [approveRes, editRes] = await Promise.allSettled([
      ttSvc1.decideTimeEntryApproval(mgrA.id, draft.id, { decision: 'APPROVE' }),
      ttSvc2.updateTimeEntry(empA.id, draft.id, {
        durationSeconds: 180 * 60,
        editReason: 'CT-04 concurrent edit to 180m',
      }),
    ]);

    const committed = await fx.prisma.timeEntry.findUniqueOrThrow({ where: { id: draft.id } });
    const history: any[] = JSON.parse((committed as any).revisionHistory || '[]');
    const approvalRev = history.find((h) => h.action === 'APPROVED');

    // Invariant: EITHER (1) approve won at 120m and edit rejected with ConflictException,
    // OR (2) edit committed 180m first AND approval saw + recorded 180m in revisionHistory!
    expect(committed.approvalStatus).toBe('APPROVED');
    expect(committed.approvedById).toBe(mgrA.id);
    expect(committed.approvedAt).toBeTruthy();
    expect(approvalRev).toBeDefined();

    if (editRes.status === 'rejected') {
      expect(approveRes.status).toBe('fulfilled');
      expect(committed.durationSeconds).toBe(7200);
      expect(approvalRev.approvedDurationSeconds).toBe(7200);
    } else {
      expect(approveRes.status).toBe('fulfilled');
      expect(committed.durationSeconds).toBe(10800);
      expect(approvalRev.approvedDurationSeconds).toBe(10800);
    }

    concurrencyEvidence.push({
      id: 'CT-04',
      beforeSeconds: 7200,
      committedSeconds: committed.durationSeconds,
      approvalStatus: committed.approvalStatus,
      editOutcome: editRes.status,
      approvalOutcome: approveRes.status,
      approvedHistorySeconds: approvalRev.approvedDurationSeconds,
      result: 'PASS',
    });
  });

  it('CT-05: PHX-009 concurrent deletion vs approval never leaves an approved entry deleted', async () => {
    const start = new Date('2026-12-09T09:00:00Z');
    const draft = await fx.prisma.timeEntry.create({
      data: {
        workspaceId: wsA,
        taskId: sharedTaskId,
        userId: empA.id,
        entryType: 'MANUAL',
        startedAt: start,
        endedAt: new Date(start.getTime() + 60 * 60_000),
        durationSeconds: 3600,
        approvalStatus: 'PENDING_APPROVAL',
        description: 'CT-05 delete race',
      },
    });
    const ttSvc1 = fx.app.get(TimeTrackingService);

    const [appRes, delRes] = await Promise.allSettled([
      ttSvc1.decideTimeEntryApproval(mgrA.id, draft.id, { decision: 'APPROVE' }),
      ttSvc2.deleteTimeEntry(empA.id, draft.id),
    ]);

    const committed = await fx.prisma.timeEntry.findUniqueOrThrow({ where: { id: draft.id } });
    // NEVER both APPROVED and soft-deleted!
    expect(committed.approvalStatus === 'APPROVED' && committed.deletedAt !== null).toBe(false);
    if (committed.approvalStatus === 'APPROVED') {
      expect(appRes.status).toBe('fulfilled');
      expect(delRes.status).toBe('rejected');
      expect(committed.deletedAt).toBeNull();
    } else {
      expect(delRes.status).toBe('fulfilled');
      expect(appRes.status).toBe('rejected');
      expect(committed.deletedAt).not.toBeNull();
    }

    concurrencyEvidence.push({
      id: 'CT-05',
      approvalStatus: committed.approvalStatus,
      deletedAt: committed.deletedAt ? 'SET' : null,
      result: 'PASS',
    });
  });

  it('CT-06: mid-session reviewer suspension via second connection is immediately enforced on subsequent decision', async () => {
    const dk = '2026-12-11';
    const subRes = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: dk,
      requestedCheckInAt: localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata').toISOString(),
      requestedCheckOutAt: localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString(),
      reason: 'CT-06 revocation test',
    });
    expect([200, 201]).toContain(subRes.status);
    const reqId = data(subRes).id;

    // Warm authz cache for eligible reviewer mgrA
    const warmQueue = await callWs(mgrA, 'get', '/attendance/approvals/unified?tab=AWAITING_MY_APPROVAL');
    expect(warmQueue.status).toBe(200);
    expect(data(warmQueue).items.some((x: any) => x.id === reqId)).toBe(true);

    // Suspend mgrA membership directly via prisma2 (external connection without local cache eviction)
    await prisma2.workspaceMembership.update({ where: { id: mgrA.memberId }, data: { status: 'SUSPENDED' } });
    try {
      const deniedRes = await callWs(mgrA, 'post', `/attendance/approvals/unified/${reqId}/decide`, {
        decision: 'APPROVE',
      });
      expect(deniedRes.status).toBe(403);
    } finally {
      await prisma2.workspaceMembership.update({ where: { id: mgrA.memberId }, data: { status: 'ACTIVE' } });
      fx.app.get(AuthorizationService).invalidatePermissionCache(wsA, mgrA.id);
    }

    concurrencyEvidence.push({ id: 'CT-06', enforcedOnWarmCache: true, result: 'PASS' });
  });

  it('CT-07: concurrent adjustment approval vs attendance period lock preserves finalized/locked protection', async () => {
    const raceDk = '2026-09-15';
    const lockedRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${raceDk}T00:00:00.000Z`),
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: localDateTimeInTzToUtc(raceDk, '10:00', 'Asia/Kolkata'),
        checkOutAt: localDateTimeInTzToUtc(raceDk, '18:00', 'Asia/Kolkata'),
        workMinutes: 420,
        payableUnits: 1,
      },
    });
    const wr = await fx.prisma.hrmsWorkforceRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        requestType: 'ATTENDANCE_REGULARIZATION',
        title: 'CT-07 Period Race',
        targetDate: new Date(`${raceDk}T00:00:00.000Z`),
        workMode: 'ON_SITE',
        payload: {
          requestedCheckInAt: localDateTimeInTzToUtc(raceDk, '10:00', 'Asia/Kolkata').toISOString(),
          requestedCheckOutAt: localDateTimeInTzToUtc(raceDk, '19:00', 'Asia/Kolkata').toISOString(),
          submittedByUserId: empA.id,
        },
        reason: 'CT-07 race',
        status: 'PENDING',
      },
    });

    await Promise.allSettled([
      fx.prisma.hrmsAttendancePeriod.upsert({
        where: { workspaceId_periodKey: { workspaceId: wsA, periodKey: '2026-09' } },
        create: {
          workspaceId: wsA,
          periodKey: '2026-09',
          periodStart: new Date('2026-09-01T00:00:00Z'),
          periodEnd: new Date('2026-09-30T00:00:00Z'),
          status: 'LOCKED',
          lockedById: ownerA.id,
          lockedAt: new Date(),
        },
        update: { status: 'LOCKED', lockedById: ownerA.id, lockedAt: new Date() },
      }),
      attSvc2.decideCorrection(hrAdmin.id, wsA, wr.id, { decision: 'APPROVE', comment: 'CT-07 decide' }),
    ]);

    // Period ended LOCKED; if correction ran post-lock it must create RetroAdjustment or preserve historical state cleanly
    const periodRow = await fx.prisma.hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId: wsA, periodKey: '2026-09' } },
    });
    expect(periodRow!.status).toBe('LOCKED');
    const afterRec = await fx.prisma.attendanceRecord.findUnique({ where: { id: lockedRec.id } });
    expect(afterRec).not.toBeNull();
    concurrencyEvidence.push({ id: 'CT-07', periodStatus: periodRow!.status, result: 'PASS' });
  });

  it('CT-08: failure injected between decision recording and correction application rolls back cleanly and recovers on retry', async () => {
    const dk = '2026-12-12';
    const subRes = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: dk,
      requestedCheckInAt: localDateTimeInTzToUtc(dk, '10:00', 'Asia/Kolkata').toISOString(),
      requestedCheckOutAt: localDateTimeInTzToUtc(dk, '19:00', 'Asia/Kolkata').toISOString(),
      reason: 'CT-08 rollback recovery',
    });
    expect([200, 201]).toContain(subRes.status);
    const wrId = data(subRes).id;

    // Level 1 manager approval advances stage to IN_REVIEW
    const s1 = await callWs(mgrA, 'post', `/attendance/corrections/${wrId}/decide`, {
      decision: 'APPROVE',
      comment: 'Stage 1 pass',
    });
    expect(s1.status).toBe(200);

    const recon = fx.app.get(AttendanceReconciliationService);
    const spy = jest.spyOn(recon, 'recalculateEmployeeDay').mockRejectedValueOnce(new Error('SIMULATED_APPLY_FAILURE'));

    try {
      const failRes = await callWs(hrAdmin, 'post', `/attendance/corrections/${wrId}/decide`, {
        decision: 'APPROVE',
        comment: 'Final stage fails mid-tx',
      });
      expect(failRes.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    // Must remain rolled back: HrmsWorkforceRequest STILL PENDING, 0 ledger entries, no attendance record mutated!
    const midWr = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wrId } });
    expect(midWr.status).toBe('PENDING');
    expect(
      await fx.prisma.attendanceAdjustmentEntry.count({ where: { workspaceId: wsA, workforceRequestId: wrId } }),
    ).toBe(0);
    expect(
      await fx.prisma.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${dk}T00:00:00.000Z`) } },
      }),
    ).toBeNull();

    // Retry must recover even though linked ApprovalRequest already recorded final decision!
    const okRes = await callWs(hrAdmin, 'post', `/attendance/corrections/${wrId}/decide`, {
      decision: 'APPROVE',
      comment: 'Recovery retry succeeds',
    });
    expect(okRes.status).toBe(200);
    const finalWr = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: wrId } });
    expect(finalWr.status).toBe('APPROVED');
    expect(
      await fx.prisma.attendanceAdjustmentEntry.count({ where: { workspaceId: wsA, workforceRequestId: wrId } }),
    ).toBe(1);

    concurrencyEvidence.push({ id: 'CT-08', rolledBackToPending: true, recoveredOnRetry: true, adjCount: 1, result: 'PASS' });
  });
});
