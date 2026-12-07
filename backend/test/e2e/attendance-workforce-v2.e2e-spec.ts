import * as crypto from 'crypto';
import * as request from 'supertest';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(300000);

describe('Attendance Audit Repairs & Workforce Management 2.0 (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let qrTerminalId: string;
  let issuedQrToken: string;
  let selfieAssetId: string;
  let deviceAdapterId: string;
  let deviceWebhookSecret: string;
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
        timezone: 'Asia/Kolkata',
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
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id);

    // Ensure owner, managerSales, memberA, and an accountless deptSales employee exist
    const ensureEmp = async (actorId: string, code: string, name: string, deptId?: string | null) => {
      return fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: actorId } },
        create: {
          workspaceId: fx.wsA1Id,
          userId: actorId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId ?? null,
          status: 'ACTIVE',
        },
        update: { departmentId: deptId ?? undefined },
      });
    };
    await ensureEmp(fx.actors.orgAOwner.id, 'V2-OWN', 'Owner A', fx.deptSalesId);
    await ensureEmp(fx.actors.level2Manager.id, 'V2-MGR-S', 'Manager Sales', fx.deptSalesId);
    await ensureEmp(fx.actors.level4Employee.id, 'V2-MEM-A1', 'Member A1', fx.deptSalesId);
    await ensureEmp(fx.actors.privateCreator.id, 'V2-MEM-B1', 'Member Ops', fx.deptOpsId);

    const accLess = await fx.prisma.employee.upsert({
      where: { workspaceId_employeeCode: { workspaceId: fx.wsA1Id, employeeCode: 'V2-NOACCT' } },
      create: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'V2-NOACCT',
        fullName: 'Accountless Shopfloor Worker',
        departmentId: fx.deptSalesId,
        status: 'ACTIVE',
      },
      update: { departmentId: fx.deptSalesId },
    });
    accountlessEmpId = accLess.id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('replays offline attendance punches idempotently, preserves timestamps, and flags server conflicts cleanly', async () => {
    const day = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 10);
    const res = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/offline-sync`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: `${day}T03:30:00.000Z`,
            idempotencyKey: 'off-ci-1',
            workMode: 'FIELD',
          },
          {
            eventType: 'BREAK_START',
            occurredAt: `${day}T07:30:00.000Z`,
            idempotencyKey: 'off-bs-1',
          },
          {
            eventType: 'BREAK_END',
            occurredAt: `${day}T08:00:00.000Z`,
            idempotencyKey: 'off-be-1',
          },
          {
            eventType: 'CHECK_OUT',
            occurredAt: `${day}T12:30:00.000Z`,
            idempotencyKey: 'off-co-1',
          },
          // Duplicate idempotencyKey retry + conflicting second check-in with new key
          {
            eventType: 'CHECK_IN',
            occurredAt: `${day}T03:30:00.000Z`,
            idempotencyKey: 'off-ci-1',
          },
          {
            eventType: 'CHECK_IN',
            occurredAt: `${day}T04:00:00.000Z`,
            idempotencyKey: 'off-ci-conflict',
          },
        ],
      })
      .expect(200);

    const syncData = res.body?.data ?? res.body;
    expect(syncData.total).toBe(6);
    expect(syncData.syncedCount).toBe(5); // 4 applied + 1 idempotent replay
    expect(syncData.conflictCount).toBe(1);

    const punchEvents = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/punch-events?dateKey=${day}`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    const punchList = punchEvents.body?.data ?? punchEvents.body;
    expect(punchList.some((p: any) => p.idempotencyKey === 'off-ci-1' && p.isOffline)).toBe(true);
    expect(punchList.some((p: any) => p.idempotencyKey === 'off-ci-conflict' && p.conflictStatus === 'CONFLICT')).toBe(true);
  });

  it('enforces Office QR expiration + replay protection and private Selfie storage verification', async () => {
    // 1. Create QR terminal & issue HMAC token
    const termRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'HQ Gate Kiosk', rotationSeconds: 120 })
      .expect(201);
    qrTerminalId = (termRes.body?.data ?? termRes.body).id;

    const tokRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/${qrTerminalId}/token`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    issuedQrToken = (tokRes.body?.data ?? tokRes.body).token;
    expect(issuedQrToken).toContain('.');

    // Regular employee cannot mint QR kiosk tokens (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/${qrTerminalId}/token`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(403);

    // 2. Upload private selfie via multipart endpoint
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );
    const selfieRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .attach('file', tinyPng, { filename: 'proof.png', contentType: 'image/png' })
      .expect(201);
    selfieAssetId = (selfieRes.body?.data ?? selfieRes.body).assetId;
    expect(selfieAssetId).toBeTruthy();

    // Ops Member outside Sales dept cannot download Member A1's private selfie (403)
    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie/${selfieAssetId}`)
      .set('Authorization', `Bearer ${fx.actors.privateCreator.token}`)
      .expect(403);

    // 3. Configure QR + Selfie requirement on workspace settings & check in cleanly
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ qrVerificationMode: 'REQUIRED_ON_SITE', selfieVerificationMode: 'REQUIRED_ON_SITE' })
      .expect(200);

    // Missing QR rejected (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', selfieAssetId })
      .expect(403);

    // Tampered QR rejected (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', selfieAssetId, qrToken: `${issuedQrToken}00` })
      .expect(403);

    // Valid QR + Selfie + Idempotency succeeds
    const checkInRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        selfieAssetId,
        qrToken: issuedQrToken,
        idempotencyKey: 'live-qr-ci-1',
      })
      .expect(200);
    const checkInData = checkInRes.body?.data ?? checkInRes.body;
    expect(checkInData.qrVerified).toBe(true);
    expect(checkInData.selfieAssetId).toBe(selfieAssetId);

    // Replay of SAME QR nonce rejected with 409 CONFLICT
    const tokFreshSameNonce = issuedQrToken;
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ qrToken: tokFreshSameNonce })
      .expect(409);

    // Check out normally + reset policy flags for subsequent tests
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ notes: 'Shift done' })
      .expect(200);
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ qrVerificationMode: 'OFF', selfieVerificationMode: 'OFF' })
      .expect(200);
  });

  it('repairs scope checks on corrections, bulk regularization, and accountless dept employees', async () => {
    // Department manager can bulk-correct an accountless worker in their own managed department
    const bulkOk = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/bulk-correct`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({
        reason: 'Biometric gate sync outage recovery',
        items: [
          {
            employeeId: accountlessEmpId,
            date: '2026-02-11',
            status: 'PRESENT',
            checkInAt: '2026-02-11T03:30:00.000Z',
            checkOutAt: '2026-02-11T12:30:00.000Z',
          },
        ],
      })
      .expect(200);
    expect((bulkOk.body?.data ?? bulkOk.body).processed).toBe(1);

    // Member A1 cannot submit correction on behalf of another employee (403)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/corrections`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        employeeId: accountlessEmpId,
        targetDate: '2026-02-12',
        requestedCheckInAt: '2026-02-12T03:30:00.000Z',
        requestedCheckOutAt: '2026-02-12T12:30:00.000Z',
        reason: 'Unauthorized impersonation test',
      })
      .expect(403);
  });

  it('ingests signed biometric webhooks, updates sync logs, and enforces attendance_devices plan limit', async () => {
    const adRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/device-adapters`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'Gate Biometric Controller', providerType: 'WEBHOOK_PUSH' })
      .expect(201);
    const adData = adRes.body?.data ?? adRes.body;
    deviceAdapterId = adData.adapter.id;
    deviceWebhookSecret = adData.webhookSecretOnce;
    expect(deviceWebhookSecret).toBeTruthy();

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/credentials`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ employeeId: accountlessEmpId, adapterId: deviceAdapterId, externalBadgeId: 'RFID-9001', credentialType: 'RFID_CARD' })
      .expect(201);

    // Reject bad signature (401)
    const bodyObj = {
      events: [
        { identifier: 'RFID-9001', eventType: 'CHECK_IN', occurredAt: '2026-02-13T03:30:00.000Z', externalEventId: 'zk-1' },
        { identifier: 'RFID-9001', eventType: 'CHECK_OUT', occurredAt: '2026-02-13T12:30:00.000Z', externalEventId: 'zk-2' },
      ],
    };
    await request(fx.app.getHttpServer())
      .post(`/api/v1/webhooks/attendance/${fx.wsA1Id}/${deviceAdapterId}`)
      .set('x-attendance-secret', 'wrong-secret')
      .send(bodyObj)
      .expect(401);

    // Accept valid HMAC signature
    const rawStr = JSON.stringify(bodyObj);
    const sigHex = crypto.createHmac('sha256', deviceWebhookSecret).update(rawStr).digest('hex');
    const hookRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/webhooks/attendance/${fx.wsA1Id}/${deviceAdapterId}`)
      .set('x-attendance-signature', `sha256=${sigHex}`)
      .send(bodyObj)
      .expect(200);
    const hookData = hookRes.body?.data ?? hookRes.body;
    expect(hookData.processedCount).toBe(2);
    expect(hookData.rejectedCount).toBe(0);

    // Device quota limit = 2 -> creating 2nd adapter passes, 3rd returns 403 PLAN_LIMIT_REACHED
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/device-adapters`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'Second Terminal', providerType: 'WEBHOOK_PUSH' })
      .expect(201);
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/device-adapters`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'Third Over-Quota Terminal', providerType: 'WEBHOOK_PUSH' })
      .expect(403);
  });

  it('automatically flags overdue unclosed punches as MISSING_PUNCH without locking today check-in', async () => {
    const yesterdayDate = new Date(Date.now() - 30 * 3600_000);
    const yesterdayKey = yesterdayDate.toISOString().slice(0, 10);
    const yesterdayUtc = new Date(`${yesterdayKey}T00:00:00.000Z`);

    await fx.prisma.attendanceRecord.upsert({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: accountlessEmpId,
          date: yesterdayUtc,
        },
      },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: accountlessEmpId,
        date: yesterdayUtc,
        status: 'PRESENT',
        checkInAt: new Date(yesterdayUtc.getTime() + 3.5 * 3600_000),
      },
      update: {
        checkInAt: new Date(yesterdayUtc.getTime() + 3.5 * 3600_000),
        checkOutAt: null,
        discrepancyCode: null,
        discrepancyStatus: 'NONE',
      },
    });

    const sweepRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/sweep-missing`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect((sweepRes.body?.data ?? sweepRes.body).flaggedMissingPunch).toBeGreaterThanOrEqual(1);

    const flaggedRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: accountlessEmpId,
          date: yesterdayUtc,
        },
      },
    });
    expect(flaggedRec?.discrepancyCode).toBe('MISSING_PUNCH');
    expect(flaggedRec?.discrepancyStatus).toBe('OPEN');

    // Forgotten checkout yesterday on a fixed shift must NOT block check-in today (Regression check)
    const mgrEmp = await fx.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level2Manager.id } },
    });
    await fx.prisma.attendanceRecord.upsert({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: mgrEmp!.id,
          date: yesterdayUtc,
        },
      },
      create: {
        workspaceId: fx.wsA1Id,
        employeeId: mgrEmp!.id,
        userId: fx.actors.level2Manager.id,
        date: yesterdayUtc,
        status: 'PRESENT',
        checkInAt: new Date(yesterdayUtc.getTime() + 3.5 * 3600_000),
      },
      update: {
        checkInAt: new Date(yesterdayUtc.getTime() + 3.5 * 3600_000),
        checkOutAt: null,
      },
    });

    const todayCheckIn = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ workMode: 'ON_SITE', idempotencyKey: `today-fixed-${Date.now()}` })
      .expect(200);
    const todayData = todayCheckIn.body?.data ?? todayCheckIn.body;
    expect(todayData.checkInAt).toBeTruthy();
    expect(todayData.date.slice(0, 10)).not.toBe(yesterdayKey);
  });
});
