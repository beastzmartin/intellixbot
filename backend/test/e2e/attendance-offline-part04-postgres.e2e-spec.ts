import * as request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { AttendanceChannelsService } from '../../src/modules/hr/services/attendance-channels.service';
import { AttendanceVerificationService } from '../../src/modules/hr/services/attendance-verification.service';
import { HrmsAttendancePeriodService } from '../../src/modules/hrms/services/hrms-attendance-period.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture, resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(240000);

describe('Project Phoenix Part 5.4 — Batch A Offline Sync, Replay & PG16 Concurrency (OFF-04..12, CT-01..05)', () => {
  let fx: HierarchyRbacFixture;
  let prisma2: PrismaClient;
  let svc2: AttendanceService;
  let periodSvc: HrmsAttendancePeriodService;

  let wsA: string;
  let wsB: string;
  let empOwner: any;
  let empA: any;
  let empB: any;
  let empWsB: any;

  const call = (who: { token: string }, method: 'get' | 'post' | 'put', route: string, body?: object, workspaceId = wsA) => {
    const req = (request(fx.app.getHttpServer()) as any)[method](`/api/v1/workspaces/${workspaceId}${route}`);
    if (who?.token) req.set('Authorization', `Bearer ${who.token}`);
    return body ? req.send(body) : req;
  };
  const data = (res: request.Response) => (res.body?.data !== undefined ? res.body.data : res.body);

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;
    periodSvc = fx.app.get(HrmsAttendancePeriodService);

    const keys = Array.from(
      new Set([
        ...GRANTABLE_KEYS,
        ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key),
      ]),
    );

    for (const workspaceId of [wsA, wsB]) {
      await fx.prisma.workspace.update({
        where: { id: workspaceId },
        data: {
          enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms']),
          timezone: 'UTC',
        },
      });
      await fx.prisma.workspaceSettings.upsert({
        where: { workspaceId },
        create: {
          workspaceId,
          workStartTime: '09:00',
          workEndTime: '17:00',
          weeklyHolidays: '[6,7]',
          workingDays: '[1,2,3,4,5]',
          attendanceRules: JSON.stringify({
            graceMinutes: 15,
            allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
            gpsMode: 'OPTIONAL',
            qrVerificationMode: 'OFF',
            selfieVerificationMode: 'OFF',
            networkVerificationMode: 'OFF',
            deviceTrustMode: 'OFF',
            allowRemoteCheckIn: true,
            allowWfh: true,
            allowOfflineCheckIn: true,
            offlineMaxAgeHours: 720,
            allowMultipleSessionsPerDay: false,
          }),
        },
        update: {
          workStartTime: '09:00',
          workEndTime: '17:00',
          attendanceRules: JSON.stringify({
            graceMinutes: 15,
            allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
            gpsMode: 'OPTIONAL',
            qrVerificationMode: 'OFF',
            selfieVerificationMode: 'OFF',
            networkVerificationMode: 'OFF',
            deviceTrustMode: 'OFF',
            allowRemoteCheckIn: true,
            allowWfh: true,
            allowOfflineCheckIn: true,
            offlineMaxAgeHours: 720,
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
    }

    const ensureEmp = async (workspaceId: string, actor: any, code: string, name: string) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId, userId: actor.id } },
        create: {
          workspaceId,
          userId: actor.id,
          employeeCode: code,
          fullName: name,
          workMode: 'ON_SITE',
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
        },
        update: { status: 'ACTIVE', deletedAt: null, joiningDate: new Date('2025-01-01T00:00:00Z') },
      });

    const ownerEmp = await ensureEmp(wsA, fx.actors.orgAOwner, 'P54-OWN', 'Owner A');
    const empARow = await ensureEmp(wsA, fx.actors.level4Employee, 'P54-EMPA', 'Employee A');
    const empBRow = await ensureEmp(wsA, fx.actors.level3Lead, 'P54-EMPB', 'Employee B');
    const wsBOwner = await ensureEmp(wsB, fx.actors.orgBOwner, 'P54-WSB', 'Owner B');

    empOwner = { ...fx.actors.orgAOwner, employeeId: ownerEmp.id };
    empA = { ...fx.actors.level4Employee, employeeId: empARow.id };
    empB = { ...fx.actors.level3Lead, employeeId: empBRow.id };
    empWsB = { ...fx.actors.orgBOwner, employeeId: wsBOwner.id };

    await fx.ok(empOwner.token, 'post', `/workspaces/${wsA}/hrms/shifts`, {
      name: 'Day 9-17',
      code: `P54-DAY-${Date.now()}`,
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: 0,
      graceMinutes: 15,
      minWorkMinutes: 480,
      weeklyOffDays: [6, 7],
      isDefault: true,
    });

    prisma2 = new PrismaClient({ datasources: { db: { url: resolveHierarchyTestDbUrl() } } });
    await prisma2.$connect();
    svc2 = new AttendanceService(
      prisma2 as any,
      fx.app.get(AuthorizationService),
      fx.app.get(AuditService),
      fx.app.get(OutboxService),
      fx.app.get(AttendanceReconciliationService),
      undefined,
      fx.app.get(EntitlementsService),
      fx.app.get(AttendanceChannelsService),
      fx.app.get(AttendanceVerificationService),
    );
  });

  afterAll(async () => {
    await prisma2?.$disconnect().catch(() => undefined);
    await fx?.teardown();
  });

  const resetEmp = async (workspaceId: string, employeeId: string) => {
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId, employeeId } });
  };

  it('OFF-04, OFF-05, OFF-10 & CT-05: retains original occurredAt, recovers verificationStatus on retry, and guarantees 0 duplicate contribution', async () => {
    await resetEmp(wsA, empA.employeeId);
    const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
    twoDaysAgo.setUTCHours(9, 0, 0, 0);
    const outAt = new Date(twoDaysAgo.getTime() + 8 * 3600_000);
    const dk = twoDaysAgo.toISOString().slice(0, 10);

    const kIn = `p54-in-${Date.now()}`;
    const kOut = `p54-out-${Date.now()}`;

    const first = await call(empA, 'post', '/attendance/offline-sync', {
      events: [
        {
          eventType: 'CHECK_IN',
          occurredAt: twoDaysAgo.toISOString(),
          idempotencyKey: kIn,
          clientEventId: `cli-${kIn}`,
          workMode: 'ON_SITE',
        },
        {
          eventType: 'CHECK_OUT',
          occurredAt: outAt.toISOString(),
          idempotencyKey: kOut,
          clientEventId: `cli-${kOut}`,
          workMode: 'ON_SITE',
        },
      ],
    });
    expect(first.status).toBe(200);
    expect(data(first).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);

    // Repeat lost-response retry (OFF-05 / CT-05)
    const retry = await call(empA, 'post', '/attendance/offline-sync', {
      events: [
        {
          eventType: 'CHECK_IN',
          occurredAt: twoDaysAgo.toISOString(),
          idempotencyKey: kIn,
          clientEventId: `cli-${kIn}`,
          workMode: 'ON_SITE',
        },
        {
          eventType: 'CHECK_OUT',
          occurredAt: outAt.toISOString(),
          idempotencyKey: kOut,
          clientEventId: `cli-${kOut}`,
          workMode: 'ON_SITE',
        },
      ],
    });
    expect(retry.status).toBe(200);
    const retryOutcomes = data(retry).outcomes;
    expect(retryOutcomes.map((o: any) => o.outcome)).toEqual(['DUPLICATE_IDEMPOTENT', 'DUPLICATE_IDEMPOTENT']);
    expect(retryOutcomes[0].verificationStatus).toBeDefined();

    const recs = await fx.prisma.attendanceRecord.findMany({ where: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${dk}T00:00:00Z`) } });
    const sessions = await fx.prisma.attendanceSession.findMany({ where: { workspaceId: wsA, employeeId: empA.employeeId, attendanceRecordId: recs[0].id } });
    const events = await fx.prisma.attendancePunchEvent.findMany({ where: { workspaceId: wsA, employeeId: empA.employeeId, attendanceRecordId: recs[0].id } });

    expect(recs).toHaveLength(1);
    expect(recs[0].checkInAt!.toISOString()).toBe(twoDaysAgo.toISOString());
    expect(recs[0].checkOutAt!.toISOString()).toBe(outAt.toISOString());
    expect(Number(recs[0].workMinutes)).toBe(480);
    expect(Number(recs[0].payableUnits)).toBe(1);
    expect(sessions.filter((s) => s.sessionType === 'WORK')).toHaveLength(1);
    expect(events).toHaveLength(2);
  });

  it('OFF-12: orders out-of-order/same-ms batch deterministically and blocks dependent CHECK_OUT when CHECK_IN is rejected', async () => {
    await resetEmp(wsA, empA.employeeId);
    const yesterday = new Date(Date.now() - 24 * 3600_000);
    const dk = yesterday.toISOString().slice(0, 10);

    // 1. Out-of-order array [CHECK_OUT, CHECK_IN] with identical timestamp still executes CHECK_IN -> CHECK_OUT
    const sameTs = new Date(`${dk}T10:00:00.000Z`).toISOString();
    const resOrder = await call(empA, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_OUT', occurredAt: sameTs, idempotencyKey: `ord-out-${Date.now()}`, clientEventId: 'c-ord-out', workMode: 'ON_SITE' },
        { eventType: 'CHECK_IN', occurredAt: sameTs, idempotencyKey: `ord-in-${Date.now()}`, clientEventId: 'c-ord-in', workMode: 'ON_SITE' },
      ],
    });
    expect(resOrder.status).toBe(200);
    expect(data(resOrder).outcomes.map((o: any) => o.eventType)).toEqual(['CHECK_IN', 'CHECK_OUT']);
    expect(data(resOrder).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);

    // 2. When CHECK_IN is REJECTED (too old > offlineMaxAgeHours), dependent CHECK_OUT fails as PREDECESSOR_PUNCH_FAILED
    await resetEmp(wsA, empB.employeeId);
    const expiredIn = '2025-01-10T09:00:00.000Z';
    const recentOut = new Date(Date.now() - 3600_000).toISOString();
    const depFail = await call(empB, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: expiredIn, idempotencyKey: `dep-in-${Date.now()}`, clientEventId: 'c-dep-in' },
        { eventType: 'CHECK_OUT', occurredAt: recentOut, idempotencyKey: `dep-out-${Date.now()}`, clientEventId: 'c-dep-out' },
      ],
    });
    expect(depFail.status).toBe(200);
    const depOutcomes = data(depFail).outcomes;
    expect(depOutcomes[0].outcome).toBe('REJECTED');
    expect(depOutcomes[0].code).toBe('OFFLINE_EVENT_EXPIRED');
    expect(depOutcomes[1].outcome).toBe('CONFLICT');
    // Must not have manufactured any open check-in
    const bRecs = await fx.prisma.attendanceRecord.findMany({ where: { workspaceId: wsA, employeeId: empB.employeeId } });
    expect(bRecs).toHaveLength(0);

    // Also test same operational day dependent failure (predecessor CHECK_IN fails capture check -> same-day CHECK_OUT blocked)
    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: wsA },
      data: {
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OFF',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: false, // triggers REJECTED on REMOTE workMode
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 720,
          allowMultipleSessionsPerDay: false,
        }),
      },
    });
    const sameDayT0 = new Date(Date.now() - 3 * 3600_000);
    const sameDayT1 = new Date(sameDayT0.getTime() + 2 * 3600_000);
    const sameDayRes = await call(empB, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: sameDayT0.toISOString(), idempotencyKey: `sameday-in-${Date.now()}`, clientEventId: 'sd-in', workMode: 'REMOTE' },
        { eventType: 'CHECK_OUT', occurredAt: sameDayT1.toISOString(), idempotencyKey: `sameday-out-${Date.now()}`, clientEventId: 'sd-out', workMode: 'ON_SITE' },
      ],
    });
    expect(data(sameDayRes).outcomes[0]).toMatchObject({ outcome: 'REJECTED', code: 'REMOTE_CHECKIN_DISABLED' });
    expect(data(sameDayRes).outcomes[1]).toMatchObject({ outcome: 'CONFLICT', code: 'PREDECESSOR_PUNCH_FAILED' });

    // Restore remote enabled for remaining workspace tests
    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: wsA },
      data: {
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 720,
          allowMultipleSessionsPerDay: false,
        }),
      },
    });
  });

  it('CT-01 & CT-02: serializes concurrent duplicate event replay across independent paths & rejects conflicting payload on accepted key', async () => {
    await resetEmp(wsA, empA.employeeId);
    const baseAt = new Date(Date.now() - 36 * 3600_000);
    baseAt.setUTCHours(9, 0, 0, 0);
    const dk = baseAt.toISOString().slice(0, 10);
    const dupKey = `p54-ct1-${Date.now()}`;

    const [r1, r2] = await Promise.all([
      call(empA, 'post', '/attendance/offline-sync', {
        events: [{ eventType: 'CHECK_IN', occurredAt: baseAt.toISOString(), idempotencyKey: dupKey, clientEventId: 'ct1-cli', workMode: 'ON_SITE' }],
      }),
      svc2.syncOfflineEvents(empA.id, wsA, {
        events: [{ eventType: 'CHECK_IN', occurredAt: baseAt.toISOString(), idempotencyKey: dupKey, clientEventId: 'ct1-cli', workMode: 'ON_SITE' }],
      }),
    ]);

    expect(r1.status).toBe(200);
    const outcomeNames = [data(r1).outcomes[0].outcome, r2.outcomes[0].outcome].sort();
    expect(outcomeNames).toEqual(['DUPLICATE_IDEMPOTENT', 'SYNCED']);

    const dbEvts = await fx.prisma.attendancePunchEvent.findMany({ where: { workspaceId: wsA, idempotencyKey: dupKey } });
    const dbSess = await fx.prisma.attendanceSession.findMany({ where: { workspaceId: wsA, employeeId: empA.employeeId, sessionType: 'WORK' } });
    expect(dbEvts).toHaveLength(1);
    expect(dbSess).toHaveLength(1);

    // CT-02: Conflicting payload reusing same key (materially different occurredAt by 5 seconds & conflicting workMode)
    const diffTime = new Date(baseAt.getTime() + 5_000).toISOString();
    const conflictTimeRes = await call(empA, 'post', '/attendance/offline-sync', {
      events: [{ eventType: 'CHECK_IN', occurredAt: diffTime, idempotencyKey: dupKey, clientEventId: 'ct1-cli', workMode: 'ON_SITE' }],
    });
    expect(conflictTimeRes.status).toBe(200);
    expect(data(conflictTimeRes).outcomes[0]).toMatchObject({ outcome: 'CONFLICT', code: 'IDEMPOTENCY_CONFLICT' });

    const conflictModeRes = await call(empA, 'post', '/attendance/offline-sync', {
      events: [{ eventType: 'CHECK_IN', occurredAt: baseAt.toISOString(), idempotencyKey: dupKey, clientEventId: 'ct1-cli', workMode: 'FIELD' }],
    });
    expect(data(conflictModeRes).outcomes[0]).toMatchObject({ outcome: 'CONFLICT', code: 'IDEMPOTENCY_CONFLICT' });

    const recUnchanged = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${dk}T00:00:00Z`) } },
    });
    expect(recUnchanged.checkInAt!.toISOString()).toBe(baseAt.toISOString());
    expect(recUnchanged.workMode).toBe('ON_SITE');
  });

  it('CT-03: coordinates overlapping online check-in + delayed offline replay under employee lock without invalid overlapping sessions', async () => {
    await resetEmp(wsA, empB.employeeId);
    const tDelayed = new Date(Date.now() - 1_200_000).toISOString();
    const [onlineIn, delayedOffline] = await Promise.all([
      call(empB, 'post', '/attendance/check-in', { workMode: 'ON_SITE', idempotencyKey: `ct3-on-${Date.now()}` }),
      svc2.syncOfflineEvents(empB.id, wsA, {
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: tDelayed,
            idempotencyKey: `ct3-off-${Date.now()}`,
            clientEventId: 'ct3-off-cli',
            workMode: 'ON_SITE',
          },
        ],
      }),
    ]);

    expect([200, 201, 400, 409]).toContain(onlineIn.status);
    const openWorkSess = await fx.prisma.attendanceSession.findMany({
      where: { workspaceId: wsA, employeeId: empB.employeeId, sessionType: 'WORK', endedAt: null },
    });
    // Regardless of which committed first, at most one open work session exists (the other failed cleanly as overlapping/already checked in)
    expect(openWorkSess.length).toBe(1);
    if (onlineIn.status < 300) {
      expect(['CONFLICT', 'REJECTED']).toContain(delayedOffline.outcomes[0].outcome);
    }
  });

  it('OFF-11 & CT-04: delayed offline replay vs locked period leaves finalized snapshot immutable', async () => {
    const dk = '2026-02-10';
    const dayDate = new Date(`${dk}T00:00:00Z`);
    const recFeb = await fx.prisma.attendanceRecord.upsert({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: dayDate } },
      create: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: dayDate,
        status: 'HALF_DAY',
        checkInAt: new Date(`${dk}T09:00:00.000Z`),
        checkOutAt: new Date(`${dk}T13:00:00.000Z`),
        rawCheckInAt: new Date(`${dk}T09:00:00.000Z`),
        rawCheckOutAt: new Date(`${dk}T13:00:00.000Z`),
        workMinutes: 240,
        payableUnits: 0.5,
      },
      update: {
        status: 'HALF_DAY',
        checkInAt: new Date(`${dk}T09:00:00.000Z`),
        checkOutAt: new Date(`${dk}T13:00:00.000Z`),
        rawCheckInAt: new Date(`${dk}T09:00:00.000Z`),
        rawCheckOutAt: new Date(`${dk}T13:00:00.000Z`),
        workMinutes: 240,
        payableUnits: 0.5,
        periodLockedAt: null,
        payrollLockedAt: null,
      },
    });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId: wsA, attendanceRecordId: recFeb.id } });
    await fx.prisma.attendanceSession.create({
      data: {
        workspaceId: wsA,
        attendanceRecordId: recFeb.id,
        employeeId: empA.employeeId,
        userId: empA.id,
        sessionType: 'WORK',
        startedAt: new Date(`${dk}T09:00:00.000Z`),
        endedAt: new Date(`${dk}T13:00:00.000Z`),
        durationMinutes: 240,
        workMode: 'ON_SITE',
        source: 'WEB',
      },
    });

    await fx.ok(empOwner.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/prepare`, { periodKey: '2026-02' });
    await fx.ok(empOwner.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-02/submit`, { comment: 'Lock Feb' });
    const periodRow = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({ where: { workspaceId: wsA, periodKey: '2026-02' } });
    if (periodRow.approvalRequestId) {
      await decideAsAssignedApprovers(fx, periodRow.approvalRequestId, `/workspaces/${wsA}/hrms/attendance-periods/2026-02/decide`, {
        decision: 'APPROVE',
        comment: 'OK',
      });
    } else if (periodRow.status !== 'APPROVED' && periodRow.status !== 'LOCKED') {
      await fx.ok(empOwner.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-02/decide`, {
        decision: 'APPROVE',
        comment: 'Direct owner approve for Feb lock',
      });
    }

    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: wsA },
      data: {
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OFF',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 24000,
        }),
      },
    });

    // Race period lock vs delayed offline punch inside Feb
    const [lockRes, offRes] = await Promise.all([
      periodSvc.lockPeriod(empOwner.id, wsA, '2026-02'),
      svc2.syncOfflineEvents(empA.id, wsA, {
        events: [{
          eventType: 'CHECK_OUT',
          occurredAt: `${dk}T17:00:00.000Z`,
          idempotencyKey: `ct4-off-${Date.now()}`,
          clientEventId: 'ct4-cli',
        }],
      }),
    ]);

    expect(lockRes.status).toBe('LOCKED');
    expect(['CONFLICT', 'REJECTED']).toContain(offRes.outcomes[0].outcome);

    const verify = await periodSvc.verifyPeriodSnapshotIntegrity(empOwner.id, wsA, '2026-02');
    expect(verify.integrityPassed).toBe(true);
    const lockedRec = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: dayDate } },
    });
    expect(Number(lockedRec.workMinutes)).toBe(240);
  });
});
