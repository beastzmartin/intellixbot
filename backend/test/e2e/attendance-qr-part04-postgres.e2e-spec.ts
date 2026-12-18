import * as crypto from 'node:crypto';
import * as request from 'supertest';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AttendanceChannelsService } from '../../src/modules/hr/services/attendance-channels.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(240000);

describe('Project Phoenix Part 5.4 — Batch B Authoritative QR & Location Verification (QR-07..QR-09) [PG16]', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;
  let wsB: string;
  let empOwner: any;
  let empA: any;
  let empB: any;
  let empWsB: any;
  let terminalAId: string;
  let terminalBId: string;
  let officeLocAId: string;

  const call = (who: { token: string }, method: 'get' | 'post' | 'put' | 'patch', route: string, body?: object, workspaceId = wsA) => {
    const req = (request(fx.app.getHttpServer()) as any)[method](`/api/v1/workspaces/${workspaceId}${route}`);
    if (who?.token) req.set('Authorization', `Bearer ${who.token}`);
    return body ? req.send(body) : req;
  };
  const data = (res: request.Response) => (res.body?.data !== undefined ? res.body.data : res.body);
  const errCode = (res: request.Response) => res.body?.error?.code || res.body?.code;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;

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
            qrVerificationMode: 'REQUIRED_ON_SITE',
            selfieVerificationMode: 'OFF',
            networkVerificationMode: 'OFF',
            deviceTrustMode: 'OFF',
            allowOfflineCheckIn: false,
          }),
        },
        update: {
          attendanceRules: JSON.stringify({
            graceMinutes: 15,
            allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
            gpsMode: 'OPTIONAL',
            qrVerificationMode: 'REQUIRED_ON_SITE',
            selfieVerificationMode: 'OFF',
            networkVerificationMode: 'OFF',
            deviceTrustMode: 'OFF',
            allowOfflineCheckIn: false,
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
        update: { status: 'ACTIVE', deletedAt: null },
      });

    const own = await ensureEmp(wsA, fx.actors.orgAOwner, 'QR-OWN', 'Owner A');
    const ea = await ensureEmp(wsA, fx.actors.level4Employee, 'QR-EA', 'Emp A');
    const eb = await ensureEmp(wsA, fx.actors.level3Lead, 'QR-EB', 'Emp B');
    const wsb = await ensureEmp(wsB, fx.actors.orgBOwner, 'QR-WSB', 'Owner B');

    empOwner = { ...fx.actors.orgAOwner, employeeId: own.id };
    empA = { ...fx.actors.level4Employee, employeeId: ea.id };
    empB = { ...fx.actors.level3Lead, employeeId: eb.id };
    empWsB = { ...fx.actors.orgBOwner, employeeId: wsb.id };

    const locA = await fx.prisma.workspaceLocation.create({
      data: {
        workspaceId: wsA,
        name: 'QR Bound HQ',
        latitude: 12.9716,
        longitude: 77.5946,
        defaultRadiusMeters: 150,
        shape: 'CIRCLE',
      },
    });
    officeLocAId = locA.id;

    const termARes = await call(empOwner, 'post', '/attendance/qr-terminals', {
      name: 'Main Lobby QR Kiosk',
      locationId: officeLocAId,
      rotationSeconds: 120,
    });
    expect(termARes.status).toBe(201);
    terminalAId = data(termARes).id;

    const termBRes = await call(
      empWsB,
      'post',
      '/attendance/qr-terminals',
      { name: 'Workspace B Terminal', rotationSeconds: 120 },
      wsB,
    );
    expect(termBRes.status).toBe(201);
    terminalBId = data(termBRes).id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  const resetEmp = async (workspaceId: string, employeeId: string) => {
    await fx.prisma.attendanceQrNonce.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId, employeeId } });
  };

  it('QR-07 & QR-08: rejects malformed/arbitrary-URL QR, wrong workspace QR, wrong location QR & unverified attempts without mutation', async () => {
    await resetEmp(wsA, empA.employeeId);

    // Arbitrary URL QR must never mutate attendance or be treated as valid
    const urlRes = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: 'https://evil.example/redirect?workspace=ws-1',
    });
    expect(urlRes.status).toBe(400);
    expect(errCode(urlRes)).toBe('INVALID_QR_TOKEN');

    // Tampered HMAC signature
    const issued = await call(empOwner, 'post', `/attendance/qr-terminals/${terminalAId}/token`);
    expect(issued.status).toBe(200);
    const validToken: string = data(issued).token;
    const [b64] = validToken.split('.');
    const badSig = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: `${b64}.${'0'.repeat(64)}`,
    });
    expect(badSig.status).toBe(403);
    expect(errCode(badSig)).toBe('INVALID_QR_SIGNATURE');

    // Wrong workspace QR presented to wsA
    const wsBTok = await call(empWsB, 'post', `/attendance/qr-terminals/${terminalBId}/token`, undefined, wsB);
    expect(wsBTok.status).toBe(200);
    const wrongWs = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: data(wsBTok).token,
    });
    expect(wrongWs.status).toBe(403);
    expect(errCode(wrongWs)).toBe('INVALID_QR_TOKEN');

    // Wrong location coordinates vs bound terminal location -> QR_LOCATION_MISMATCH
    const farRes = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: validToken,
      latitude: 13.5,
      longitude: 78.2,
      accuracyMeters: 25,
    });
    expect(farRes.status).toBe(403);
    expect(errCode(farRes)).toBe('QR_LOCATION_MISMATCH');

    // Missing QR token when required
    const noQr = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'MOBILE',
    });
    expect(noQr.status).toBe(403);

    expect(
      await fx.prisma.attendanceRecord.count({ where: { workspaceId: wsA, employeeId: empA.employeeId } }),
    ).toBe(0);
  });

  it('QR-09: enforces expiration, action constraints, inactive terminals, multi-employee kiosk frame use & per-employee replay block', async () => {
    await resetEmp(wsA, empA.employeeId);
    await resetEmp(wsA, empB.employeeId);

    // 1. Check action-restricted QR: CHECK_OUT token cannot be used for CHECK_IN
    const outOnly = await call(empOwner, 'post', `/attendance/qr-terminals/${terminalAId}/token?action=CHECK_OUT`);
    expect(outOnly.status).toBe(200);
    const mismatchAction = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: data(outOnly).token,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect(mismatchAction.status).toBe(403);
    expect(errCode(mismatchAction)).toBe('QR_ACTION_MISMATCH');

    // 2. Signed but expired QR token rejected with QR_TOKEN_EXPIRED (without mutation)
    const channelsSvc = fx.app.get(AttendanceChannelsService);
    const termRow = await fx.prisma.attendanceQrTerminal.findUniqueOrThrow({ where: { id: terminalAId } });
    const termSecret = (channelsSvc as any).openSecret(termRow.hmacSecretSealed, `qr:${wsA}:${termRow.code}`);
    const expiredB64 = Buffer.from(
      JSON.stringify({
        v: 1,
        wid: wsA,
        tid: terminalAId,
        iat: Math.floor(Date.now() / 1000) - 600,
        exp: Math.floor(Date.now() / 1000) - 60,
        nonce: crypto.randomBytes(8).toString('hex'),
      }),
      'utf8',
    ).toString('base64url');
    const expiredSig = crypto.createHmac('sha256', termSecret).update(expiredB64).digest('hex');
    const expiredRes = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: `${expiredB64}.${expiredSig}`,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect(expiredRes.status).toBe(400);
    expect(errCode(expiredRes)).toBe('QR_TOKEN_EXPIRED');

    // 3. Valid shared kiosk frame allows BOTH empA and empB to check in using same frame, while same employee replay of same frame is blocked (QR_TOKEN_REPLAYED)
    const inTok = await call(empOwner, 'post', `/attendance/qr-terminals/${terminalAId}/token?action=CHECK_IN`);
    expect(inTok.status).toBe(200);
    const frameToken = data(inTok).token;

    const okA = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: frameToken,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect([200, 201]).toContain(okA.status);
    expect(data(okA).qrVerified).toBe(true);

    // Different employee empB can use the shared office kiosk frame on screen
    const okB = await call(empB, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: frameToken,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect([200, 201]).toContain(okB.status);
    expect(data(okB).qrVerified).toBe(true);

    // First check out empA using an allowed CHECK_OUT token
    const outTok = await call(empOwner, 'post', `/attendance/qr-terminals/${terminalAId}/token?action=CHECK_OUT`);
    const outA = await call(empA, 'post', '/attendance/check-out', {
      method: 'QR',
      qrToken: data(outTok).token,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect([200, 201]).toContain(outA.status);

    // Allow multiple sessions temporarily so we can verify empA cannot replay the SAME frameToken nonce
    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: wsA },
      data: {
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['QR'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'REQUIRED_ON_SITE',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowMultipleSessionsPerDay: true,
        }),
      },
    });
    const replayA = await call(empA, 'post', '/attendance/check-in', {
      workMode: 'ON_SITE',
      method: 'QR',
      qrToken: frameToken,
      latitude: 12.9716,
      longitude: 77.5946,
      accuracyMeters: 15,
    });
    expect(replayA.status).toBe(409);
    expect(errCode(replayA)).toBe('QR_TOKEN_REPLAYED');

    // 4. Deactivating terminal blocks new punches even with prior valid signature
    const tog = await call(empOwner, 'patch', `/attendance/qr-terminals/${terminalAId}/toggle`, { isActive: false });
    expect(tog.status).toBe(200);
    const freshTokForInactive = await call(empOwner, 'post', `/attendance/qr-terminals/${terminalAId}/token`);
    expect(freshTokForInactive.status).toBe(404);
  });
});
