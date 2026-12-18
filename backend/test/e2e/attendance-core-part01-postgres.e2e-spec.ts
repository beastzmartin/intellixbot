import * as request from 'supertest';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { EmployeesService } from '../../src/modules/hr/services/employees.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { AttendanceOperationsService } from '../../src/modules/hr/services/attendance-operations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { formatDateKeyInTz, localDateTimeInTzToUtc } from '../../src/modules/hrms/domain/workforce-calculator';
import { createHierarchyRbacFixture, HierarchyRbacFixture, resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';
import { PrismaClient } from '@prisma/client';

jest.setTimeout(240000);

describe('Project Phoenix Part 5.1 — Attendance Core Integration (IT-01..IT-10) & Concurrency (CT-01..CT-09) [PostgreSQL]', () => {
  let fx: HierarchyRbacFixture;
  let prisma2: PrismaClient;
  let svc2: AttendanceService;
  const concurrencyEvidence: Array<Record<string, unknown>> = [];
  let wsA: string;
  let wsB: string;

  let empAOwner: any;
  let empAAdmin: any;
  let empA: any;
  let empB: any;
  let empSuspended: any;
  let empNight: any;
  let empPeriod: any;
  let empWsB: any;

  let dayShiftId: string;
  let nightShiftId: string;

  const call = (who: { token: string }, method: 'get' | 'post' | 'put', route: string, body?: object, workspaceId = wsA) => {
    fx.limiter?.memoryStore?.clear?.();
    const r = request(fx.app.getHttpServer())
      [method](`/api/v1/workspaces/${workspaceId}${route}`)
      .set('Authorization', `Bearer ${who.token}`);
    return body ? r.send(body) : r;
  };

  const data = (res: request.Response) => res.body?.data ?? res.body;
  const code = (res: request.Response) => res.body?.error?.code || res.body?.code;

  const enableWorkspaceAttendance = async (workspaceId: string, timeZone: string, workStart = '10:00', workEnd = '19:00', grace = 10) => {
    const keys = Array.from(
      new Set([
        ...GRANTABLE_KEYS,
        ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key),
      ]),
    );

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms']),
        timezone: timeZone,
      },
    });

    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        workStartTime: workStart,
        workEndTime: workEnd,
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: grace,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 168,
          allowMultipleSessionsPerDay: false,
        }),
      },
      update: {
        workStartTime: workStart,
        workEndTime: workEnd,
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: grace,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 168,
          allowMultipleSessionsPerDay: false,
        }),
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

  const resetEmployeeAttendance = async (workspaceId: string, employeeId: string) => {
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId, employeeId } });
  };

  const createMemberUser = async (workspaceId: string, phoneSuffix: string, name: string, _roleKey = 'EMPLOYEE', empStatus = 'ACTIVE', memStatus = 'ACTIVE') => {
    const phoneNumber = `+919870${phoneSuffix}`;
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
      throw new Error(`createMemberUser /people/accounts failed: ${accRes.status} ${JSON.stringify(accRes.body)}`);
    }
    fx.limiter?.memoryStore?.clear?.();
    const chRes = await request(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber });
    fx.limiter?.memoryStore?.clear?.();
    const tokenRes = await request(fx.app.getHttpServer())
      .post('/api/v1/auth/verify-otp')
      .send({ challengeId: chRes.body?.data?.challengeId, otp: '246810' });
    const userId = tokenRes.body?.data?.user?.id;
    const token = tokenRes.body?.data?.tokens?.accessToken;
    const user = await fx.prisma.user.update({
      where: { id: userId },
      data: { displayName: name, phoneVerifiedAt: new Date(), status: 'ACTIVE' },
    });
    if (memStatus !== 'ACTIVE' && accData?.memberId) {
      await fx.prisma.workspaceMembership.update({
        where: { id: accData.memberId },
        data: { status: memStatus },
      });
    }
    const employee = await fx.prisma.employee.update({
      where: { id: accData.employeeId },
      data: { workMode: 'ON_SITE', status: empStatus },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
    return { user, member: { id: accData.memberId }, employee, token, id: user.id, employeeId: employee.id };
  };

  beforeAll(async () => {
   try {
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;

    await enableWorkspaceAttendance(wsA, 'Asia/Kolkata', '10:00', '19:00', 10);
    await enableWorkspaceAttendance(wsB, 'America/New_York', '08:00', '17:00', 5);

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

    const ownerEmpRow = await ensureActorEmp(wsA, fx.actors.orgAOwner, 'PHX-OWN', 'Owner A');
    const adminEmpRow = await ensureActorEmp(wsA, fx.actors.wsAdmin, 'PHX-ADM', 'Admin A');
    const empARow = await ensureActorEmp(wsA, fx.actors.level4Employee, 'PHX-EMPA', 'Employee A');
    const empBRow = await ensureActorEmp(wsA, fx.actors.level3Lead, 'PHX-EMPB', 'Employee B');
    const wsBOwnerEmp = await ensureActorEmp(wsB, fx.actors.orgBOwner, 'PHX-WSB', 'Owner B');

    empAOwner = { ...fx.actors.orgAOwner, employeeId: ownerEmpRow.id };
    empAAdmin = { ...fx.actors.wsAdmin, employeeId: adminEmpRow.id };
    empA = { ...fx.actors.level4Employee, employeeId: empARow.id };
    empB = { ...fx.actors.level3Lead, employeeId: empBRow.id };
    empWsB = { ...fx.actors.orgBOwner, employeeId: wsBOwnerEmp.id };

    empSuspended = await createMemberUser(wsA, '500101', 'Suspended Member', 'MEMBER', 'SUSPENDED', 'SUSPENDED');
    empNight = await createMemberUser(wsA, '500102', 'Night Shift Operator', 'MEMBER', 'ACTIVE', 'ACTIVE');
    empPeriod = await createMemberUser(wsA, '500103', 'Payroll Locked Worker', 'MEMBER', 'ACTIVE', 'ACTIVE');

    const dayShift = await fx.prisma.hrmsShiftDefinition.create({
      data: {
        workspaceId: wsA,
        code: 'DAY_IST',
        name: 'Day IST',
        shiftType: 'FIXED',
        startTime: '10:00',
        endTime: '19:00',
        isOvernight: false,
        breakMinutes: 60,
        paidBreakMinutes: 0,
        graceMinutes: 10,
        minWorkMinutes: 480,
        overtimeThresholdMinutes: 480,
        timezone: 'Asia/Kolkata',
        isDefault: true,
        isActive: true,
      },
    });
    dayShiftId = dayShift.id;

    const nightShift = await fx.prisma.hrmsShiftDefinition.create({
      data: {
        workspaceId: wsA,
        code: 'NIGHT_IST',
        name: 'Night IST',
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
        employeeId: empNight.employeeId,
        shiftId: nightShiftId,
        effectiveFrom: new Date('2025-01-01T00:00:00Z'),
        isActive: true,
      },
    });

    // Initialize an independent second AttendanceService + Prisma connection pool (CT-06) sharing isolated PostgreSQL
    prisma2 = new PrismaClient({ datasources: { db: { url: resolveHierarchyTestDbUrl() } } });
    await prisma2.$connect();
    const outbox2 = new OutboxService(prisma2 as unknown as PrismaService);
    const entitlements2 = fx.app.get(EntitlementsService);
    const recon2 = new AttendanceReconciliationService(prisma2 as unknown as PrismaService, entitlements2, outbox2);
    const authz2 = fx.app.get(AuthorizationService);
    const audit2 = fx.app.get(AuditService);
    const empSvc2 = new EmployeesService(prisma2 as unknown as PrismaService, authz2, audit2);
    svc2 = new AttendanceService(
      prisma2 as unknown as PrismaService,
      authz2,
      empSvc2,
      audit2,
      recon2,
      undefined,
      undefined,
      undefined,
      undefined,
      entitlements2,
      outbox2,
    );
   } catch (err: any) {
     console.error('[PHX05_BEFORE_ALL_ERROR]', err?.stack || err);
     throw err;
   }
  });

  afterAll(async () => {
    if (concurrencyEvidence.length > 0) {
      process.stdout.write(`\n[PHX-05.1 CONCURRENCY EVIDENCE] ${JSON.stringify(concurrencyEvidence)}\n`);
    }
    if (prisma2) await prisma2.$disconnect();
    if (fx) await fx.teardown();
  });

  // =========================================================================
  // DATABASE INTEGRATION TESTS (IT-01 .. IT-10)
  // =========================================================================

  it('IT-01 & IT-02: valid clock-in and clock-out persist expected PostgreSQL records, session, punches & outbox', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);

    const resIn = await call(empA, 'post', '/attendance/check-in', {
      method: 'WEB',
      workMode: 'ON_SITE',
      idempotencyKey: 'it01-in-1',
    });
    expect([200, 201]).toContain(resIn.status);
    const inData = data(resIn);
    expect(inData.liveState).toBe('WORKING');

    const recsAfterIn = await fx.prisma.attendanceRecord.findMany({
      where: { workspaceId: wsA, employeeId: empA.employeeId },
      include: { sessions: true, punchEvents: true },
    });
    expect(recsAfterIn).toHaveLength(1);
    expect(recsAfterIn[0].sessions).toHaveLength(1);
    expect(recsAfterIn[0].sessions[0].endedAt).toBeNull();
    expect(recsAfterIn[0].punchEvents.map((e) => e.eventType)).toEqual(['CHECK_IN']);

    const resOut = await call(empA, 'post', '/attendance/check-out', {
      method: 'WEB',
      idempotencyKey: 'it02-out-1',
    });
    expect([200, 201]).toContain(resOut.status);
    expect(data(resOut).liveState).toBe('CHECKED_OUT');

    const recsAfterOut = await fx.prisma.attendanceRecord.findMany({
      where: { workspaceId: wsA, employeeId: empA.employeeId },
      include: { sessions: true, punchEvents: true },
    });
    expect(recsAfterOut).toHaveLength(1);
    expect(recsAfterOut[0].checkOutAt).not.toBeNull();
    expect(recsAfterOut[0].sessions.every((s) => s.endedAt !== null)).toBe(true);
    expect(recsAfterOut[0].punchEvents.map((e) => e.eventType).sort()).toEqual(['CHECK_IN', 'CHECK_OUT']);
  });

  it('IT-03 & IT-04: sequential duplicate clock-in and duplicate clock-out retries produce 1 logical effect & reject conflicting key reuse', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);

    const in1 = await call(empA, 'post', '/attendance/check-in', {
      method: 'WEB',
      workMode: 'ON_SITE',
      idempotencyKey: 'it03-key-in',
    });
    const in2 = await call(empA, 'post', '/attendance/check-in', {
      method: 'WEB',
      workMode: 'ON_SITE',
      idempotencyKey: 'it03-key-in',
    });
    expect([200, 201]).toContain(in1.status);
    expect([200, 201]).toContain(in2.status);
    expect(data(in2).id).toBe(data(in1).id);

    // Conflicting action with same key -> 409 IDEMPOTENCY_CONFLICT
    const crossAction = await call(empA, 'post', '/attendance/check-out', {
      method: 'WEB',
      idempotencyKey: 'it03-key-in',
    });
    expect(crossAction.status).toBe(409);
    expect(code(crossAction)).toBe('IDEMPOTENCY_CONFLICT');

    const out1 = await call(empA, 'post', '/attendance/check-out', {
      method: 'WEB',
      idempotencyKey: 'it04-key-out',
    });
    const out2 = await call(empA, 'post', '/attendance/check-out', {
      method: 'WEB',
      idempotencyKey: 'it04-key-out',
    });
    expect([200, 201]).toContain(out1.status);
    expect([200, 201]).toContain(out2.status);
    expect(data(out2).workMinutes).toBe(data(out1).workMinutes);

    const punchCount = await fx.prisma.attendancePunchEvent.count({
      where: { workspaceId: wsA, employeeId: empA.employeeId },
    });
    const sessionCount = await fx.prisma.attendanceSession.count({
      where: { workspaceId: wsA, employeeId: empA.employeeId },
    });
    const outboxIn = await fx.prisma.outboxEvent.count({
      where: { workspaceId: wsA, aggregateId: data(in1).id, eventType: 'attendance.checked_in' },
    });
    const outboxOut = await fx.prisma.outboxEvent.count({
      where: { workspaceId: wsA, aggregateId: data(in1).id, eventType: 'attendance.checked_out' },
    });
    expect(punchCount).toBe(2);
    expect(sessionCount).toBe(1);
    expect(outboxIn).toBe(1);
    expect(outboxOut).toBe(1);
  });

  it('IT-05 & IT-06: cross-workspace, wrong-employee, and suspended-member requests are denied without DB mutation', async () => {
    await resetEmployeeAttendance(wsA, empB.employeeId);
    await resetEmployeeAttendance(wsA, empSuspended.employeeId);

    // Employee B from Workspace B cannot touch Workspace A
    const crossWs = await call(empWsB, 'post', '/attendance/check-in', { idempotencyKey: 'it05-wsb' }, wsA);
    expect(crossWs.status).toBe(403);

    // Employee A cannot manually mutate Employee B's attendance without authority
    const opsSvc = fx.app.get(AttendanceOperationsService);
    await expect(
      opsSvc.submitManualAttendanceV3(empA.id, wsA, {
        employeeId: empB.employeeId,
        date: '2026-11-18',
        status: 'PRESENT',
        reason: 'Unauthorized edit',
      } as any),
    ).rejects.toThrow();

    // Suspended member cannot check in via service or HTTP -> 0 rows created
    const suspHttp = await call(empSuspended, 'post', '/attendance/check-in', { idempotencyKey: 'it06-susp' }, wsA);
    expect(suspHttp.status).toBe(403);
    const attSvc = fx.app.get(AttendanceService);
    await expect(attSvc.checkIn(empSuspended.id, wsA, { idempotencyKey: 'it06-susp-svc' })).rejects.toThrow();

    expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(0);
    expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empSuspended.employeeId } })).toBe(0);
  });

  it('IT-07: overnight persistence attaches midnight-spanning clock-in and clock-out to single workDate without splitting across days', async () => {
    await resetEmployeeAttendance(wsA, empNight.employeeId);

    // Use 2 days ago 22:00 IST -> 1 day ago 06:05 IST (always in past < 168h regardless of current time of day)
    const twoDaysAgoKey = formatDateKeyInTz(new Date(Date.now() - 48 * 3600_000), 'Asia/Kolkata');
    const oneDayAgoKey = formatDateKeyInTz(new Date(Date.now() - 24 * 3600_000), 'Asia/Kolkata');
    const nightIn = localDateTimeInTzToUtc(twoDaysAgoKey, '22:00', 'Asia/Kolkata');
    const morningOut = localDateTimeInTzToUtc(oneDayAgoKey, '06:05', 'Asia/Kolkata');

    const syncRes = await call(empNight, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: nightIn.toISOString(), idempotencyKey: 'it07-night-in', workMode: 'ON_SITE' },
        { eventType: 'CHECK_OUT', occurredAt: morningOut.toISOString(), idempotencyKey: 'it07-night-out', workMode: 'ON_SITE' },
      ],
    });
    if (![200, 201].includes(syncRes.status)) {
      throw new Error(`IT-07 offline-sync ${syncRes.status}: ${JSON.stringify(syncRes.body)}`);
    }
    expect([200, 201]).toContain(syncRes.status);
    const outcomes = data(syncRes).outcomes;
    expect(outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);
    expect(outcomes.map((o: any) => o.dateKey)).toEqual([twoDaysAgoKey, twoDaysAgoKey]);

    const recs = await fx.prisma.attendanceRecord.findMany({
      where: { workspaceId: wsA, employeeId: empNight.employeeId },
      include: { sessions: true },
    });
    expect(recs).toHaveLength(1);
    expect(recs[0].date.toISOString().slice(0, 10)).toBe(twoDaysAgoKey);
    expect(recs[0].workMinutes).toBe(425); // 485m elapsed - 60m break
    expect(Number(recs[0].payableUnits)).toBe(1);
  });

  it('IT-08: transaction rollback leaves zero AttendanceRecord, AttendanceSession, or AttendancePunchEvent rows on mid-commit failure', async () => {
    await resetEmployeeAttendance(wsA, empB.employeeId);
    const recon = fx.app.get(AttendanceReconciliationService);
    const spy = jest.spyOn(recon, 'recalculateEmployeeDay').mockRejectedValueOnce(new Error('SIMULATED_TX_FAILURE'));

    try {
      const res = await call(empB, 'post', '/attendance/check-in', {
        method: 'WEB',
        idempotencyKey: 'it08-rollback-key',
      });
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(0);
    expect(await fx.prisma.attendanceSession.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(0);
    expect(await fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(0);
  });

  it('IT-09 & IT-10: closed/finalized payroll periods remain immutable, and duplicate delayed offline events contribute 0 extra payable time', async () => {
    await resetEmployeeAttendance(wsA, empPeriod.employeeId);

    // Seed finalized payroll period for 2026-10
    await fx.prisma.hrmsAttendancePeriod.create({
      data: {
        workspaceId: wsA,
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T00:00:00Z'),
        status: 'LOCKED',
        lockedById: empAOwner.id,
        lockedAt: new Date('2026-11-02T00:00:00Z'),
      },
    });
    const payrollRun = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: wsA,
        runNumber: 'PR-2026-10-FINAL',
        periodKey: '2026-10',
        periodStart: new Date('2026-10-01T00:00:00Z'),
        periodEnd: new Date('2026-10-31T00:00:00Z'),
        status: 'FINALIZED',
        preparedById: empAOwner.id,
        finalizedById: empAOwner.id,
        finalizedAt: new Date('2026-11-02T01:00:00Z'),
        snapshotHash: 'final-hash-oct-2026',
        employeeCount: 1,
      },
    });
    const lockedRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empPeriod.employeeId,
        userId: empPeriod.id,
        date: new Date('2026-10-15T00:00:00Z'),
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: new Date('2026-10-15T04:30:00Z'),
        checkOutAt: new Date('2026-10-15T13:30:00Z'),
        workMinutes: 480,
        payableUnits: 1,
        payrollRunId: payrollRun.id,
        payrollLockedAt: new Date('2026-11-02T01:00:00Z'),
        periodLockedAt: new Date('2026-11-02T00:00:00Z'),
      },
    });

    // Attempt approval/mutation targeting locked period
    const attSvc = fx.app.get(AttendanceService);
    await expect(attSvc.approveAttendance(empAOwner.id, wsA, lockedRec.id)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PAYROLL_PERIOD_LOCKED' }),
    });

    // Verify finalized record and payroll snapshot remain identical
    const afterLockedRec = await fx.prisma.attendanceRecord.findUnique({ where: { id: lockedRec.id } });
    const afterPayrollRun = await fx.prisma.hrmsPayrollRun.findUnique({ where: { id: payrollRun.id } });
    expect(Number(afterLockedRec!.payableUnits)).toBe(1);
    expect(afterLockedRec!.workMinutes).toBe(480);
    expect(afterLockedRec!.approvedById).toBeNull();
    expect(afterPayrollRun!.snapshotHash).toBe('final-hash-oct-2026');

    // IT-10: Delayed eligible offline event + duplicate retry contributes 0 extra payable time
    const twoDaysAgoKey = formatDateKeyInTz(new Date(Date.now() - 48 * 3600_000), 'Asia/Kolkata');
    const inAt = localDateTimeInTzToUtc(twoDaysAgoKey, '10:05', 'Asia/Kolkata');
    const outAt = localDateTimeInTzToUtc(twoDaysAgoKey, '19:05', 'Asia/Kolkata');
    const sync1 = await call(empPeriod, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: inAt.toISOString(), idempotencyKey: 'it10-in', workMode: 'ON_SITE' },
        { eventType: 'CHECK_OUT', occurredAt: outAt.toISOString(), idempotencyKey: 'it10-out', workMode: 'ON_SITE' },
      ],
    });
    expect(data(sync1).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);

    // Retry exact same logical events -> DUPLICATE_IDEMPOTENT
    const sync2 = await call(empPeriod, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: inAt.toISOString(), idempotencyKey: 'it10-in', workMode: 'ON_SITE' },
        { eventType: 'CHECK_OUT', occurredAt: outAt.toISOString(), idempotencyKey: 'it10-out', workMode: 'ON_SITE' },
      ],
    });
    expect(data(sync2).outcomes.map((o: any) => o.outcome)).toEqual(['DUPLICATE_IDEMPOTENT', 'DUPLICATE_IDEMPOTENT']);
    const periodDayRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: wsA,
          employeeId: empPeriod.employeeId,
          date: new Date(`${twoDaysAgoKey}T00:00:00.000Z`),
        },
      },
    });
    expect(periodDayRec!.workMinutes).toBe(480);
    expect(Number(periodDayRec!.payableUnits)).toBe(1);
    expect(
      await fx.prisma.attendancePunchEvent.count({
        where: { workspaceId: wsA, employeeId: empPeriod.employeeId, dateKey: twoDaysAgoKey },
      }),
    ).toBe(2);
  });

  // =========================================================================
  // CONCURRENCY TESTS (CT-01 .. CT-09) WITH PERSISTED EVIDENCE (§27)
  // =========================================================================

  it('CT-01: simultaneous duplicate clock-in (same logical key) commits exactly 1 session, 1 record, 1 punch & 1 outbox', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);

    const [r1, r2, r3] = await Promise.all([
      call(empA, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct01-same-key' }),
      call(empA, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct01-same-key' }),
      call(empA, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct01-same-key' }),
    ]);

    expect([200, 201]).toContain(r1.status);
    expect([200, 201]).toContain(r2.status);
    expect([200, 201]).toContain(r3.status);
    const id = data(r1).id;
    expect(data(r2).id).toBe(id);
    expect(data(r3).id).toBe(id);

    const [recs, sess, evts, outboxIn] = await Promise.all([
      fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } }),
      fx.prisma.attendanceSession.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } }),
      fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } }),
      fx.prisma.outboxEvent.count({ where: { workspaceId: wsA, aggregateId: id, eventType: 'attendance.checked_in' } }),
    ]);
    expect({ recs, sess, evts, outboxIn }).toEqual({ recs: 1, sess: 1, evts: 1, outboxIn: 1 });
    concurrencyEvidence.push({
      id: 'CT-01',
      initial: { recs: 0, sess: 0, evts: 0 },
      final: { recs, sess, evts, outboxIn },
      duplicateContribution: 0,
      result: 'PASS',
    });
  });

  it('CT-02: simultaneous clock-out produces 1 closure effect, 1 duration, and 1 outbox event', async () => {
    // Re-use open session from CT-01
    const [o1, o2] = await Promise.all([
      call(empA, 'post', '/attendance/check-out', { method: 'WEB', idempotencyKey: 'ct02-same-out' }),
      call(empA, 'post', '/attendance/check-out', { method: 'WEB', idempotencyKey: 'ct02-same-out' }),
    ]);
    expect([200, 201]).toContain(o1.status);
    expect([200, 201]).toContain(o2.status);
    expect(data(o2).workMinutes).toBe(data(o1).workMinutes);

    const rec = await fx.prisma.attendanceRecord.findFirst({ where: { workspaceId: wsA, employeeId: empA.employeeId } });
    const [evtsOut, outboxOut] = await Promise.all([
      fx.prisma.attendancePunchEvent.count({
        where: { workspaceId: wsA, employeeId: empA.employeeId, eventType: 'CHECK_OUT' },
      }),
      fx.prisma.outboxEvent.count({ where: { workspaceId: wsA, aggregateId: rec!.id, eventType: 'attendance.checked_out' } }),
    ]);
    expect({ evtsOut, outboxOut }).toEqual({ evtsOut: 1, outboxOut: 1 });
    concurrencyEvidence.push({
      id: 'CT-02',
      final: { evtsOut, outboxOut, workMinutes: rec!.workMinutes },
      duplicateContribution: 0,
      result: 'PASS',
    });
  });

  it('CT-03: competing distinct clock-in requests allow 1 winner and reject loser without overlapping sessions', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);
    const [c1, c2] = await Promise.all([
      call(empA, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct03-distinct-1' }),
      call(empA, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct03-distinct-2' }),
    ]);

    const statuses = [c1.status, c2.status].sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBe(400);
    const openSess = await fx.prisma.attendanceSession.count({
      where: { workspaceId: wsA, employeeId: empA.employeeId, endedAt: null },
    });
    expect(openSess).toBe(1);
    concurrencyEvidence.push({
      id: 'CT-03',
      statuses,
      finalOpenSessions: openSess,
      result: 'PASS',
    });
  });

  it('CT-04: overlapping clock-in vs clock-out serializes cleanly with non-negative duration and valid state', async () => {
    await resetEmployeeAttendance(wsA, empB.employeeId);
    const [rIn, rOut] = await Promise.all([
      call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct04-in' }),
      call(empB, 'post', '/attendance/check-out', { method: 'WEB', idempotencyKey: 'ct04-out' }),
    ]);

    expect([200, 201]).toContain(rIn.status);
    expect([200, 201, 400]).toContain(rOut.status);

    const rec = await fx.prisma.attendanceRecord.findFirst({ where: { workspaceId: wsA, employeeId: empB.employeeId } });
    expect(rec).not.toBeNull();
    expect(rec!.checkInAt).not.toBeNull();
    expect(rec!.workMinutes).toBeGreaterThanOrEqual(0);
    if (rec!.checkOutAt) {
      expect(rec!.checkOutAt.getTime()).toBeGreaterThanOrEqual(rec!.checkInAt!.getTime());
    }
    concurrencyEvidence.push({
      id: 'CT-04',
      statuses: [rIn.status, rOut.status],
      workMinutes: rec!.workMinutes,
      checkedOut: Boolean(rec!.checkOutAt),
      result: 'PASS',
    });
  });

  it('CT-05: employee lock isolation lets Employee B commit while Employee A holds empA advisory lock', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);
    await resetEmployeeAttendance(wsA, empB.employeeId);

    let markLockHeld!: () => void;
    const lockHeld = new Promise<void>((r) => {
      markLockHeld = r;
    });
    let releaseLockA!: () => void;
    const lockReleaseGate = new Promise<void>((r) => {
      releaseLockA = r;
    });

    const lockTxA = fx.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, `att:${wsA}`, empA.employeeId);
      markLockHeld();
      await lockReleaseGate;
    });

    await lockHeld;
    let empBFinishedWhileALocked = false;
    const resB = await call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct05-empB' });
    empBFinishedWhileALocked = [200, 201].includes(resB.status);
    releaseLockA();
    await lockTxA;

    expect(empBFinishedWhileALocked).toBe(true);
    expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(1);
    concurrencyEvidence.push({ id: 'CT-05', empBFinishedWhileALocked, result: 'PASS' });
  });

  it('CT-06: two independent application instances serialize concurrent punches via shared PostgreSQL advisory lock', async () => {
    await resetEmployeeAttendance(wsA, empA.employeeId);
    const svc1 = fx.app.get(AttendanceService);

    const [p1, p2] = await Promise.allSettled([
      svc1.checkIn(empA.id, wsA, { method: 'WEB', idempotencyKey: 'ct06-shared-key' }),
      svc2.checkIn(empA.id, wsA, { method: 'WEB', idempotencyKey: 'ct06-shared-key' }),
    ]);

    expect(p1.status).toBe('fulfilled');
    expect(p2.status).toBe('fulfilled');
    expect((p1 as PromiseFulfilledResult<any>).value.id).toBe((p2 as PromiseFulfilledResult<any>).value.id);
    expect(await fx.prisma.attendanceSession.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } })).toBe(1);
    expect(await fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } })).toBe(1);
    concurrencyEvidence.push({ id: 'CT-06', instances: 2, recs: 1, sess: 1, evts: 1, duplicateContribution: 0, result: 'PASS' });
  });

  it('CT-07: simulated response loss and retry returns existing record with zero additional attendance effect', async () => {
    await resetEmployeeAttendance(wsA, empB.employeeId);

    // Response "lost" before client receives it
    await call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct07-lost-resp' });
    const countAfterFirst = {
      recs: await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
      sess: await fx.prisma.attendanceSession.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
      evts: await fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
    };

    const retry = await call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct07-lost-resp' });
    expect([200, 201]).toContain(retry.status);
    const countAfterRetry = {
      recs: await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
      sess: await fx.prisma.attendanceSession.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
      evts: await fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } }),
    };
    expect(countAfterFirst).toEqual({ recs: 1, sess: 1, evts: 1 });
    expect(countAfterRetry).toEqual(countAfterFirst);
    concurrencyEvidence.push({ id: 'CT-07', countAfterFirst, countAfterRetry, duplicateContribution: 0, result: 'PASS' });
  });

  it('CT-08: advisory lock cleanly releases after transaction failure so subsequent retry recovers and succeeds', async () => {
    await resetEmployeeAttendance(wsA, empB.employeeId);
    const recon = fx.app.get(AttendanceReconciliationService);
    const spy = jest.spyOn(recon, 'recalculateEmployeeDay').mockRejectedValueOnce(new Error('SIMULATED_TX_ABORT'));

    try {
      const failRes = await call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct08-recover-key' });
      expect(failRes.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    const okRes = await call(empB, 'post', '/attendance/check-in', { method: 'WEB', idempotencyKey: 'ct08-recover-key' });
    expect([200, 201]).toContain(okRes.status);
    expect(await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(1);
    expect(await fx.prisma.attendancePunchEvent.count({ where: { workspaceId: wsA, employeeId: empB.employeeId } })).toBe(1);
    concurrencyEvidence.push({ id: 'CT-08', recovered: true, recs: 1, evts: 1, result: 'PASS' });
  });

  it('CT-09: concurrent offline punch vs attendance period lock preserves finalized period immutability', async () => {
    await resetEmployeeAttendance(wsA, empPeriod.employeeId);
    const twoDaysAgoKey = formatDateKeyInTz(new Date(Date.now() - 48 * 3600_000), 'Asia/Kolkata');
    const recentMonthKey = twoDaysAgoKey.slice(0, 7);
    const [rYear, rMon] = recentMonthKey.split('-').map(Number);
    const recentMonthEnd = new Date(Date.UTC(rYear, rMon, 0));
    const recentIn = localDateTimeInTzToUtc(twoDaysAgoKey, '10:00', 'Asia/Kolkata').toISOString();

    // Concurrent race between period locking and offline punch on the same non-expired date
    const [periodLockRow, raceRes] = await Promise.all([
      fx.prisma.hrmsAttendancePeriod.upsert({
        where: { workspaceId_periodKey: { workspaceId: wsA, periodKey: recentMonthKey } },
        create: {
          workspaceId: wsA,
          periodKey: recentMonthKey,
          periodStart: new Date(`${recentMonthKey}-01T00:00:00Z`),
          periodEnd: recentMonthEnd,
          status: 'LOCKED',
          lockedById: empAOwner.id,
          lockedAt: new Date(),
        },
        update: { status: 'LOCKED', lockedById: empAOwner.id, lockedAt: new Date() },
      }),
      call(empPeriod, 'post', '/attendance/offline-sync', {
        events: [{ eventType: 'CHECK_IN', occurredAt: recentIn, idempotencyKey: 'ct09-race-init', workMode: 'ON_SITE' }],
      }),
    ]);

    expect(periodLockRow.status).toBe('LOCKED');
    expect([200, 201]).toContain(raceRes.status);

    // Finalized payroll run now locks the period: subsequent concurrent offline punches must ALL hit CONFLICT
    const finalRunRow = await fx.prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: wsA,
        runNumber: `PR-${recentMonthKey}-CT09`,
        periodKey: recentMonthKey,
        periodStart: new Date(`${recentMonthKey}-01T00:00:00Z`),
        periodEnd: recentMonthEnd,
        status: 'FINALIZED',
        preparedById: empAOwner.id,
        finalizedById: empAOwner.id,
        finalizedAt: new Date(),
        snapshotHash: `ct09-${recentMonthKey}`,
      },
    });

    const beforeCount = await fx.prisma.attendanceRecord.count({
      where: { workspaceId: wsA, employeeId: empPeriod.employeeId, date: new Date(`${twoDaysAgoKey}T00:00:00.000Z`) },
    });

    const [r1, r2] = await Promise.all([
      call(empPeriod, 'post', '/attendance/offline-sync', {
        events: [{ eventType: 'CHECK_IN', occurredAt: recentIn, idempotencyKey: 'ct09-postlock-1', workMode: 'ON_SITE' }],
      }),
      call(empPeriod, 'post', '/attendance/offline-sync', {
        events: [{ eventType: 'CHECK_IN', occurredAt: recentIn, idempotencyKey: 'ct09-postlock-2', workMode: 'ON_SITE' }],
      }),
    ]);

    expect(finalRunRow.status).toBe('FINALIZED');
    expect(data(r1).outcomes[0].outcome).toBe('CONFLICT');
    expect(data(r2).outcomes[0].outcome).toBe('CONFLICT');
    const afterCount = await fx.prisma.attendanceRecord.count({
      where: { workspaceId: wsA, employeeId: empPeriod.employeeId, date: new Date(`${twoDaysAgoKey}T00:00:00.000Z`) },
    });
    expect(afterCount).toBe(beforeCount);
    concurrencyEvidence.push({ id: 'CT-09', beforeCount, afterCount, duplicateContribution: 0, result: 'PASS' });
  });
});
