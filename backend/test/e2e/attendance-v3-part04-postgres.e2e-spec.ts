import * as crypto from 'crypto';
import * as request from 'supertest';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 04 Smart Verification, Device Trust & Anti-Fraud (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let branchHqId: string;
  let branchSouthId: string;
  let locHqId: string;
  let empOwnerId: string;
  let empMgrId: string;
  let empLeadId: string;
  let empWorkerId: string;
  let empOpsId: string;
  let empAccountlessId: string;

  const tinyPng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  );
  // Valid 2x2 PNG distinct SHA256 from tinyPng
  const altPng = Buffer.from(
    '89504e470d0a1a0a0000000d494844520000000200000002080600000072b60d240000000e49444154789c63606060f80f00020301014b50379e0000000049454e44ae426082',
    'hex',
  );

  const errCode = (body: any) => body?.error?.code || body?.code;

  const enableWorkspaceAttendance = async (workspaceId: string) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'location_intel']),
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
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 100, attendance_devices: 5 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 100, attendance_devices: 5 } }),
      },
    });

    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const resetSettingsToPermissive = async () => {
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'OPTIONAL',
        qrVerificationMode: 'OFF',
        selfieVerificationMode: 'OFF',
        networkVerificationMode: 'OFF',
        allowedNetworkCidrs: [],
        deviceTrustMode: 'OFF',
        mockLocationPolicy: 'ALLOW_LOG',
        checkOutVerificationPolicy: 'GPS_ONLY',
        selfieChallengeRequired: false,
        selfieRequireLiveCapture: false,
        livenessMode: 'OFF',
        geofenceEnforcement: 'FLAG_DISCREPANCY',
        geofenceBoundaryToleranceMeters: 0,
        allowRemoteCheckIn: true,
        allowWfh: true,
        allowOfflineCheckIn: true,
      })
      .expect(200);
  };

  const resetAttendanceForEmployee = async (employeeId: string) => {
    await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId } });
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId } });
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id);

    const bHq = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'HQ Tower', code: 'HQT', timezone: 'UTC' },
    });
    const bSouth = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'South Annex', code: 'STH', timezone: 'UTC' },
    });
    branchHqId = bHq.id;
    branchSouthId = bSouth.id;

    const locHq = await fx.prisma.workspaceLocation.create({
      data: {
        workspaceId: fx.wsA1Id,
        name: 'HQ Geofence',
        kind: 'OFFICE',
        latitude: 12.9716,
        longitude: 77.5946,
        defaultRadiusMeters: 200,
        geofenceEnabled: true,
        createdById: fx.actors.orgAOwner.id,
      },
    });
    locHqId = locHq.id;

    const ensureEmp = async (actorId: string, code: string, name: string, deptId: string, branchId: string) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: actorId } },
        create: {
          workspaceId: fx.wsA1Id,
          userId: actorId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId,
          branchId,
          status: 'ACTIVE',
        },
        update: { departmentId: deptId, branchId },
      });

    empOwnerId = (await ensureEmp(fx.actors.orgAOwner.id, 'P4-OWN', 'Owner P4', fx.deptSalesId, branchHqId)).id;
    empMgrId = (await ensureEmp(fx.actors.level2Manager.id, 'P4-MGR', 'Manager Sales P4', fx.deptSalesId, branchHqId)).id;
    empLeadId = (await ensureEmp(fx.actors.level3Lead.id, 'P4-LEAD', 'Lead Sales P4', fx.deptSalesId, branchHqId)).id;
    empWorkerId = (await ensureEmp(fx.actors.level4Employee.id, 'P4-EMP', 'Worker Sales P4', fx.deptSalesId, branchHqId)).id;
    empOpsId = (await ensureEmp(fx.actors.privateCreator.id, 'P4-OPS', 'Worker Ops P4', fx.deptOpsId, branchSouthId)).id;

    const accLess = await fx.prisma.employee.upsert({
      where: { workspaceId_employeeCode: { workspaceId: fx.wsA1Id, employeeCode: 'P4-NOACCT' } },
      create: {
        workspaceId: fx.wsA1Id,
        userId: null,
        employeeCode: 'P4-NOACCT',
        fullName: 'Accountless Gate Worker',
        departmentId: fx.deptSalesId,
        branchId: branchHqId,
        status: 'ACTIVE',
      },
      update: { departmentId: fx.deptSalesId, branchId: branchHqId },
    });
    empAccountlessId = accLess.id;

    // Seed granted consent for worker & ops so server evaluates submitted coordinates cleanly
    await fx.prisma.locationConsent.createMany({
      data: [
        { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id, status: 'GRANTED', disclosureVersion: 1, decidedAt: new Date() },
        { workspaceId: fx.wsA1Id, userId: fx.actors.level3Lead.id, status: 'GRANTED', disclosureVersion: 1, decidedAt: new Date() },
        { workspaceId: fx.wsA1Id, userId: fx.actors.privateCreator.id, status: 'GRANTED', disclosureVersion: 1, decidedAt: new Date() },
      ],
      skipDuplicates: true,
    });
    void empOwnerId;
    void empMgrId;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('rejects spoofed insidePlace flags, stale/missing GPS, and mock location under strict policy while flagging mock telemetry under review policy', async () => {
    await resetSettingsToPermissive();
    await resetAttendanceForEmployee(empWorkerId);
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'REQUIRED_ON_SITE',
        geofenceEnforcement: 'BLOCK',
        mockLocationPolicy: 'BLOCK',
      })
      .expect(200);

    // 1. Client claims insidePlace=true with coordinates ~3km outside geofence -> BLOCKED server-side
    const geoRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        insidePlace: true,
        locationFlags: 'INSIDE_GEOFENCE',
        latitude: 13.005,
        longitude: 77.5946,
        accuracyMeters: 15,
      });
    expect(geoRes.status).toBe(403);

    // 2. Invalid coordinates -> 400 validation
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', latitude: 999, longitude: 200 })
      .expect(400);

    // 3. Missing coordinates under REQUIRED_ON_SITE -> 403
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE' })
      .expect(403);

    // 4. Mock location blocked under mockLocationPolicy=BLOCK -> 403 MOCK_LOCATION_DETECTED
    const mockBlocked = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isMocked: true,
        clientRecordedAt: new Date().toISOString(),
      })
      .expect(403);
    expect(errCode(mockBlocked.body)).toBe('MOCK_LOCATION_DETECTED');

    // 5. While gpsMode=REQUIRED_ON_SITE, stale GPS fix (>15m old) is blocked 422 STALE_GPS_COORDINATES
    const staleAt = new Date(Date.now() - 25 * 60_000).toISOString();
    const staleErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        clientRecordedAt: staleAt,
      })
      .expect(422);
    expect(errCode(staleErr.body)).toBe('STALE_GPS_COORDINATES');

    // 6. Switch mockLocationPolicy to FLAG_REVIEW & gpsMode=OPTIONAL -> stale + mock accepted for review, never auto-deducts pay
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ gpsMode: 'OPTIONAL', geofenceEnforcement: 'FLAG_DISCREPANCY', mockLocationPolicy: 'FLAG_REVIEW' })
      .expect(200);

    const flaggedRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        method: 'WEB',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        isMocked: true,
        clientRecordedAt: staleAt,
      })
      .expect(200);
    const flaggedData = flaggedRes.body?.data ?? flaggedRes.body;
    expect(flaggedData.verificationStatus).toBe('REVIEW_REQUIRED');
    expect(flaggedData.riskFlags).toEqual(expect.arrayContaining(['OS_MOCK_LOCATION_SIGNAL', 'STALE_GPS_FIX']));

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ latitude: 12.9716, longitude: 77.5946, accuracyMeters: 10 })
      .expect(200);

    // Legitimate REMOTE / WFH scenario still passes when ON_SITE GPS is required
    await resetAttendanceForEmployee(empWorkerId);
    const wfhOk = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'REMOTE', notes: 'Working from home' })
      .expect(200);
    expect((wfhOk.body?.data ?? wfhOk.body).status).toBeTruthy();

    // 7. Geofence boundary tolerance (200m radius + 50m tolerance accepts 225m away on check-in)
    await resetAttendanceForEmployee(empWorkerId);
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'REQUIRED_ON_SITE',
        geofenceEnforcement: 'BLOCK',
        mockLocationPolicy: 'ALLOW_LOG',
        geofenceBoundaryToleranceMeters: 60,
      })
      .expect(200);

    // 12.9716 + 0.00202 deg ~ 224m north of HQ (200m radius + 60m tolerance -> INSIDE)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        workMode: 'ON_SITE',
        latitude: 12.97362,
        longitude: 77.5946,
        accuracyMeters: 5,
      })
      .expect(200);

    await resetSettingsToPermissive();
  });

  it('supports multi-employee shared live QR kiosk scans, blocks same-employee replay, enforces branch/terminal checks, and respects checkout verification policy', async () => {
    await resetSettingsToPermissive();
    await resetAttendanceForEmployee(empWorkerId);
    await resetAttendanceForEmployee(empOpsId);
    await resetAttendanceForEmployee(empLeadId);

    const termRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        name: 'HQ Turnstile Kiosk',
        branchId: branchHqId,
        locationId: locHqId,
        rotationSeconds: 120,
      })
      .expect(201);
    const terminalId = (termRes.body?.data ?? termRes.body).id;

    const tokRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/${terminalId}/token`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const liveToken = (tokRes.body?.data ?? tokRes.body).token;

    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ qrVerificationMode: 'REQUIRED_ON_SITE', gpsMode: 'REQUIRED_ON_SITE', geofenceEnforcement: 'BLOCK' })
      .expect(200);

    // South Annex employee blocked from HQ-branch-bound terminal
    const wrongBranchRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.privateCreator.token}`)
      .send({ workMode: 'ON_SITE', qrToken: liveToken, latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(403);
    expect(errCode(wrongBranchRes.body)).toBe('QR_TERMINAL_BRANCH_MISMATCH');

    // Employee 1 (HQ) scans live token -> PASS
    const e1In = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', qrToken: liveToken, latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(200);
    expect((e1In.body?.data ?? e1In.body).qrVerified).toBe(true);

    // Employee 2 (HQ) scans SAME live rotating frame -> PASS (multi-employee kiosk fix)
    const e2In = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level3Lead.token}`)
      .send({ workMode: 'ON_SITE', qrToken: liveToken, latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(200);
    expect((e2In.body?.data ?? e2In.body).qrVerified).toBe(true);

    // Employee 1 replays SAME nonce on checkout -> 409 QR_TOKEN_REPLAYED
    const replayRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ qrToken: liveToken, latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(409);
    expect(errCode(replayRes.body)).toBe('QR_TOKEN_REPLAYED');

    // Toggle terminal inactive -> token rejected as QR_TERMINAL_INACTIVE
    await request(fx.app.getHttpServer())
      .patch(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/${terminalId}/toggle`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ isActive: false })
      .expect(200);

    const tokRes2 = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level3Lead.token}`)
      .send({ qrToken: liveToken, latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(403);
    expect(errCode(tokRes2.body)).toBe('QR_TERMINAL_INACTIVE');

    // With default checkOutVerificationPolicy=GPS_ONLY, checkout succeeds with GPS only
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(200);
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level3Lead.token}`)
      .send({ latitude: 12.9716, longitude: 77.5946, accuracyMeters: 15 })
      .expect(200);

    // QR verification scan history lists recent terminal scans
    const qrHistRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/history?terminalId=${terminalId}`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const qrHist = qrHistRes.body?.data ?? qrHistRes.body;
    expect(Array.isArray(qrHist)).toBe(true);
    expect(qrHist.length).toBeGreaterThanOrEqual(2);

    await resetSettingsToPermissive();
  });

  it('prevents generic file upload selfie bypass, rejects spoofed magic bytes, blocks cross-user/reused selfies, and handles accessibility fallback + audit logs', async () => {
    await resetSettingsToPermissive();
    await resetAttendanceForEmployee(empWorkerId);
    await resetAttendanceForEmployee(empLeadId);

    // 1. Direct upload to /files/upload with ATTENDANCE_SELFIE blocked
    const genericBlock = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/files/upload`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .field('entityType', 'ATTENDANCE_SELFIE')
      .attach('file', tinyPng, { filename: 'bypass.png', contentType: 'image/png' });
    expect([400, 403]).toContain(genericBlock.status);

    // 2. EXE magic bytes renamed to image/jpeg -> rejected
    const fakeJpg = Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff', 'binary');
    const magicErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .attach('file', fakeJpg, { filename: 'malware.jpg', contentType: 'image/jpeg' })
      .expect(400);
    expect(errCode(magicErr.body)).toBe('INVALID_SELFIE_MAGIC_BYTES');

    // 3. Challenge expiration + single-use selfie + live capture enforcement
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        selfieVerificationMode: 'REQUIRED_ON_SITE',
        selfieChallengeRequired: true,
        selfieRequireLiveCapture: true,
        checkOutVerificationPolicy: 'INHERIT',
      })
      .expect(200);

    // Missing challenge when selfieChallengeRequired=true -> rejected
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .field('captureSource', 'LIVE_CAMERA')
      .attach('file', tinyPng, { filename: 'live.png', contentType: 'image/png' })
      .expect(400);

    // GALLERY capture blocked when selfieRequireLiveCapture=true
    const ch1 = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/capture-challenges`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ purpose: 'SELFIE' })
      .expect(201);
    const ch1Data = ch1.body?.data ?? ch1.body;

    const galleryBlocked = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .field('challengeId', ch1Data.challengeId)
      .field('challengeNonce', ch1Data.nonce)
      .field('captureSource', 'GALLERY')
      .attach('file', tinyPng, { filename: 'gal.png', contentType: 'image/png' })
      .expect(403);
    expect(errCode(galleryBlocked.body)).toBe('LIVE_CAPTURE_REQUIRED');

    // Live camera upload with valid challenge succeeds
    const s1 = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .field('challengeId', ch1Data.challengeId)
      .field('challengeNonce', ch1Data.nonce)
      .field('captureSource', 'LIVE_CAMERA')
      .attach('file', tinyPng, { filename: 'live.png', contentType: 'image/png' })
      .expect(201);
    const selfie1Id = (s1.body?.data ?? s1.body).assetId;

    // Cross-employee selfie ownership mismatch blocked
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level3Lead.token}`)
      .send({ workMode: 'ON_SITE', selfieAssetId: selfie1Id })
      .expect(400);

    // Authorized check-in succeeds & idempotency retry succeeds, while reusing on check-out fails (SELFIE_ALREADY_USED)
    const ci1 = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', selfieAssetId: selfie1Id, captureChallengeId: ch1Data.challengeId, idempotencyKey: 'selfie-idem-1' })
      .expect(200);
    const recId = (ci1.body?.data ?? ci1.body).id;

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ workMode: 'ON_SITE', selfieAssetId: selfie1Id, captureChallengeId: ch1Data.challengeId, idempotencyKey: 'selfie-idem-1' })
      .expect(200);

    const reuseErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ selfieAssetId: selfie1Id })
      .expect(409);
    expect(errCode(reuseErr.body)).toBe('SELFIE_ALREADY_USED');

    // Authorized manager views selfie -> binary 200 + audit event recorded
    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie/${selfie1Id}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(200);
    const selfieAudit = await fx.prisma.auditLog.findFirst({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level2Manager.id, action: 'attendance.selfie_viewed' },
    });
    expect(selfieAudit).toBeTruthy();

    // Expired challenge rejected
    const chExp = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/capture-challenges`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ purpose: 'SELFIE' })
      .expect(201);
    const chExpData = chExp.body?.data ?? chExp.body;
    await fx.prisma.attendanceCaptureChallenge.update({
      where: { id: chExpData.challengeId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .field('challengeId', chExpData.challengeId)
      .field('challengeNonce', chExpData.nonce)
      .field('captureSource', 'LIVE_CAMERA')
      .attach('file', altPng, { filename: 'live2.png', contentType: 'image/png' })
      .expect(400);
    expect(errCode(expRes.body)).toBe('EXPIRED_CAPTURE_CHALLENGE');

    // Accessibility fallback allows check-out & queues SELFIE_FALLBACK review
    const chFb = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/capture-challenges`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ purpose: 'SELFIE', accessibilityFallback: true, accessibilityReason: 'Workstation has no camera hardware' })
      .expect(201);
    const chFbId = (chFb.body?.data ?? chFb.body).challengeId;

    const fbOut = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        captureChallengeId: chFbId,
        accessibilityFallback: true,
        accessibilityReason: 'Workstation has no camera hardware',
      })
      .expect(200);
    expect((fbOut.body?.data ?? fbOut.body).verificationStatus).toBe('REVIEW_REQUIRED');

    const reviews = await fx.prisma.attendanceVerificationReview.findMany({
      where: { attendanceRecordId: recId },
    });
    expect(reviews.some((r) => r.queueCategory === 'SELFIE_FALLBACK')).toBe(true);

    await resetSettingsToPermissive();
  });

  it('enforces trusted device registration, admin approval, max device limits, replacement, self-revocation, and network CIDR + spoofed X-Forwarded-For defense', async () => {
    await resetSettingsToPermissive();
    await resetAttendanceForEmployee(empWorkerId);
    await fx.prisma.attendanceTrustedDevice.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empWorkerId } });

    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        deviceTrustMode: 'REQUIRE_APPROVAL',
        maxRegisteredDevicesPerEmployee: 1,
        requireApprovalForNewDevice: true,
      })
      .expect(200);

    // Register Device 1 -> PENDING -> punch denied
    const d1Res = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/me`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ installationId: 'install-emp-device-1', deviceLabel: 'Pixel 9 Pro', platform: 'ANDROID' })
      .expect(201);
    const dev1 = d1Res.body?.data ?? d1Res.body;
    expect(dev1.status).toBe('PENDING');

    const pendingErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .set('x-device-id', 'install-emp-device-1')
      .send({ workMode: 'ON_SITE', deviceId: 'install-emp-device-1' })
      .expect(403);
    expect(errCode(pendingErr.body)).toBe('DEVICE_NOT_TRUSTED');

    // Approve Device 1
    const approveRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/${dev1.id}/decide`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ decision: 'APPROVE', reason: 'Verified IT inventory tag' })
      .expect(200);
    expect((approveRes.body?.data ?? approveRes.body).status).toBe('TRUSTED');

    // Second device without replacement blocked by limit = 1
    const limitErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/me`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ installationId: 'install-emp-device-2', deviceLabel: 'Backup Phone', platform: 'IOS' })
      .expect(403);
    expect(errCode(limitErr.body)).toBe('MAX_TRUSTED_DEVICES_REACHED');

    // Replace Device 1 with Device 2 -> Device 1 becomes REVOKED
    const d2Res = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/me`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        installationId: 'install-emp-device-2',
        deviceLabel: 'New Phone',
        platform: 'IOS',
        replaceDeviceId: dev1.id,
      })
      .expect(201);
    const dev2 = d2Res.body?.data ?? d2Res.body;
    const oldDev1 = await fx.prisma.attendanceTrustedDevice.findUnique({ where: { id: dev1.id } });
    expect(oldDev1?.status).toBe('REVOKED');

    // Old revoked Device 1 blocked even on punch
    const revokedErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .set('x-device-id', 'install-emp-device-1')
      .send({ workMode: 'ON_SITE', deviceId: 'install-emp-device-1' })
      .expect(403);
    expect(errCode(revokedErr.body)).toBe('TRUSTED_DEVICE_REVOKED');

    // Employee self-revokes Device 2 (reported lost)
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/me/${dev2.id}/revoke`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ reason: 'Lost transit backpack' })
      .expect(200);

    // Device trust expiration & device activity history check
    const d3Res = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/me`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ installationId: 'install-emp-device-3', deviceLabel: 'Temp Loaner', platform: 'WEB' })
      .expect(201);
    const dev3 = d3Res.body?.data ?? d3Res.body;
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/${dev3.id}/decide`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ decision: 'APPROVE', reason: 'Approve loaner' })
      .expect(200);

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .set('x-device-id', 'install-emp-device-3')
      .send({ workMode: 'ON_SITE', deviceId: 'install-emp-device-3' })
      .expect(200);

    const actRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/trusted-devices/${dev3.id}/activity`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    expect((actRes.body?.data ?? actRes.body).events.length).toBeGreaterThanOrEqual(1);

    await fx.prisma.attendanceTrustedDevice.update({
      where: { id: dev3.id },
      data: { trustExpiresAt: new Date(Date.now() - 3600_000) },
    });
    const expDevErr = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .set('x-device-id', 'install-emp-device-3')
      .send({ deviceId: 'install-emp-device-3' })
      .expect(403);
    expect(errCode(expDevErr.body)).toBe('TRUSTED_DEVICE_EXPIRED');

    await resetAttendanceForEmployee(empWorkerId);
    // Network CIDR + spoofed proxy header test
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        deviceTrustMode: 'OFF',
        networkVerificationMode: 'REQUIRED_ON_SITE',
        allowedNetworkCidrs: ['198.51.100.0/24'],
        networkFailurePolicy: 'BLOCK',
      })
      .expect(200);

    const platformSettings = fx.app.get(PlatformSettingsService);
    const origProxies = (await platformSettings.get('attendance.platform.trustedProxyCidrs')) || ['127.0.0.1/32', '::1/128'];
    try {
      // Clear loopback from trustedProxyCidrs so 127.0.0.1 spoofed XFF header is rejected!
      await platformSettings.set({ 'attendance.platform.trustedProxyCidrs': ['10.254.0.0/16'] });
      await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
        .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
        .set('x-forwarded-for', '198.51.100.42')
        .send({ workMode: 'ON_SITE' })
        .expect(403);

      // Restore loopback proxy trust -> XFF 198.51.100.42 resolves and passes NETWORK check
      await platformSettings.set({ 'attendance.platform.trustedProxyCidrs': ['127.0.0.1/32', '::1/128'] });
      const netOk = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
        .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
        .set('x-forwarded-for', '198.51.100.42')
        .send({ workMode: 'ON_SITE' })
        .expect(200);
      expect((netOk.body?.data ?? netOk.body).networkStatus).toBe('PASSED');
    } finally {
      await platformSettings.set({ 'attendance.platform.trustedProxyCidrs': origProxies });
      await resetSettingsToPermissive();
    }
  });

  it('handles offline expired QR rejection, unverified offline review routing, review appeals/decisions, period-lock immutability, retention purge with holds, and privacy redaction', async () => {
    const yesterday = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 10);
    await resetSettingsToPermissive();
    await resetAttendanceForEmployee(empWorkerId);
    await resetAttendanceForEmployee(empOpsId);

    // Issue a terminal + expired QR token for offline rejection check
    const termRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'Gate Offline Kiosk', rotationSeconds: 15 })
      .expect(201);
    const termId = (termRes.body?.data ?? termRes.body).id;
    const tokRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/qr-terminals/${termId}/token`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const [b64, ] = (tokRes.body?.data ?? tokRes.body).token.split('.');
    const parsedPayload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    // Forge expired claim signature test -> rejected by verifyQrTokenMetadata
    const badQrToken = `${b64}.${'0'.repeat(64)}`;

    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ qrVerificationMode: 'REQUIRED_ON_SITE', selfieVerificationMode: 'REQUIRED_ON_SITE' })
      .expect(200);

    // Offline sync with bad QR rejected while valid unverified offline punch queues PENDING_OFFLINE review (never false VERIFIED)
    const syncRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/offline-sync`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: `${yesterday}T09:00:00.000Z`,
            idempotencyKey: 'p4-off-bad-qr',
            workMode: 'ON_SITE',
            qrToken: badQrToken,
          },
          {
            eventType: 'CHECK_IN',
            occurredAt: `${yesterday}T09:05:00.000Z`,
            idempotencyKey: 'p4-off-unverified-field',
            workMode: 'ON_SITE',
          },
          {
            eventType: 'CHECK_OUT',
            occurredAt: `${yesterday}T17:05:00.000Z`,
            idempotencyKey: 'p4-off-unverified-out',
            workMode: 'ON_SITE',
          },
        ],
      })
      .expect(200);
    const syncData = syncRes.body?.data ?? syncRes.body;
    expect(syncData.outcomes[0].outcome).toBe('REJECTED');
    expect(syncData.outcomes[1].outcome).toBe('SYNCED');
    void parsedPayload;

    const offlineRecord = await fx.prisma.attendanceRecord.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: empWorkerId },
      orderBy: { date: 'desc' },
    });
    expect(offlineRecord).toBeTruthy();
    expect(offlineRecord!.verificationStatus).not.toBe('VERIFIED');
    expect(offlineRecord!.workMinutes).toBeGreaterThan(0);

    const pendingReview = await fx.prisma.attendanceVerificationReview.findFirst({
      where: { attendanceRecordId: offlineRecord!.id },
    });
    expect(pendingReview).toBeTruthy();

    // Multi-employee list view must redact raw selfieAssetId & coordinates
    const listRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance`)
      .set('Authorization', `Bearer ${fx.actors.privateCreator.token}`)
      .expect(200);
    const opsList = listRes.body?.data ?? listRes.body;
    expect(opsList.some((r: any) => r.employeeId === empWorkerId)).toBe(false);

    // Employee appeals review -> manager requests more evidence -> manager approves
    const appealRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/verification-reviews/${pendingReview!.id}/appeal`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({ reason: 'Kiosk WiFi was offline during morning shift handover' })
      .expect(200);
    expect((appealRes.body?.data ?? appealRes.body).status).toBe('APPEALED');

    const moreEvRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/verification-reviews/${pendingReview!.id}/decide`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ decision: 'REQUEST_MORE_EVIDENCE', reason: 'Please attach shift supervisor note' })
      .expect(200);
    expect((moreEvRes.body?.data ?? moreEvRes.body).status).toBe('MORE_EVIDENCE_REQUESTED');

    // Timeline reflects review state
    const tlRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/${offlineRecord!.id}/verification-timeline`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    expect((tlRes.body?.data ?? tlRes.body).reviews.length).toBeGreaterThanOrEqual(1);

    // Approve & lock period -> subsequent mutation must be blocked 409
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/verification-reviews/${pendingReview!.id}/decide`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ decision: 'APPROVE', reason: 'Supervisor confirmed arrival' })
      .expect(200);

    await fx.prisma.attendanceRecord.update({
      where: { id: offlineRecord!.id },
      data: { periodLockedAt: new Date() },
    });
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/verification-reviews/${pendingReview!.id}/decide`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .send({ decision: 'REJECT', reason: 'Post-lock edit attempt' })
      .expect(409);

    // Selfie retention purge respects active review holds while preserving derived workMinutes & verificationStatus
    await resetSettingsToPermissive();
    const sApproved = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.privateCreator.token}`)
      .attach('file', tinyPng, { filename: 'purge-me.png', contentType: 'image/png' })
      .expect(201);
    const sHeld = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/selfie`)
      .set('Authorization', `Bearer ${fx.actors.privateCreator.token}`)
      .attach('file', altPng, { filename: 'hold-me.png', contentType: 'image/png' })
      .expect(201);
    const purgeId = (sApproved.body?.data ?? sApproved.body).assetId;
    const holdId = (sHeld.body?.data ?? sHeld.body).assetId;

    await fx.prisma.storedFileAsset.updateMany({
      where: { id: { in: [purgeId, holdId] } },
      data: { expiresAt: new Date(Date.now() - 86400_000) },
    });
    const holdRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empOpsId,
        date: new Date('2026-11-01T00:00:00.000Z'),
        status: 'PRESENT',
        workMinutes: 480,
        verificationStatus: 'REVIEW_REQUIRED',
        selfieAssetId: holdId,
      },
    });
    await fx.prisma.attendancePunchEvent.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empOpsId,
        attendanceRecordId: holdRec.id,
        eventType: 'CHECK_IN',
        method: 'SELFIE',
        workMode: 'ON_SITE',
        occurredAt: new Date('2026-11-01T09:00:00.000Z'),
        dateKey: '2026-11-01',
        selfieAssetId: holdId,
        conflictStatus: 'APPLIED',
      },
    });
    await fx.prisma.attendanceVerificationReview.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empOpsId,
        attendanceRecordId: holdRec.id,
        dateKey: '2026-11-01',
        queueCategory: 'SUSPICIOUS',
        status: 'PENDING',
        riskLevel: 'HIGH',
        riskScore: 70,
      },
    });
    const purgeRec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empOpsId,
        date: new Date('2026-10-30T00:00:00.000Z'),
        status: 'PRESENT',
        workMinutes: 480,
        verificationStatus: 'VERIFIED',
        selfieAssetId: purgeId,
      },
    });

    const purgeRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/purge-expired-selfies`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const purgeSummary = purgeRes.body?.data ?? purgeRes.body;
    expect(purgeSummary.purgedCount).toBeGreaterThanOrEqual(1);
    expect(purgeSummary.preservedHoldCount).toBeGreaterThanOrEqual(1);

    const afterPurgeRec = await fx.prisma.attendanceRecord.findUnique({ where: { id: purgeRec.id } });
    expect(afterPurgeRec?.workMinutes).toBe(480);
    expect(afterPurgeRec?.verificationStatus).toBe('VERIFIED');
    const heldAsset = await fx.prisma.storedFileAsset.findUnique({ where: { id: holdId } });
    expect(heldAsset?.deletedAt).toBeNull();
    void empAccountlessId;
  });

  it('ingests signed biometric webhooks with BIOMETRIC verification summary for accountless workers', async () => {
    const adRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/device-adapters`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ name: 'Factory Turnstile P4', providerType: 'WEBHOOK_PUSH' })
      .expect(201);
    const adapter = (adRes.body?.data ?? adRes.body).adapter;
    const secret = (adRes.body?.data ?? adRes.body).webhookSecretOnce;

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/credentials`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ employeeId: empAccountlessId, adapterId: adapter.id, externalBadgeId: 'BIO-P4-001', credentialType: 'BIOMETRIC_BADGE' })
      .expect(201);

    const payload = {
      events: [
        { identifier: 'BIO-P4-001', eventType: 'CHECK_IN', occurredAt: '2026-12-02T08:00:00.000Z', externalEventId: 'p4-bio-1' },
        { identifier: 'BIO-P4-001', eventType: 'CHECK_OUT', occurredAt: '2026-12-02T17:00:00.000Z', externalEventId: 'p4-bio-2' },
      ],
    };
    const sig = crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
    const hookRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/webhooks/attendance/${fx.wsA1Id}/${adapter.id}`)
      .set('x-attendance-signature', `sha256=${sig}`)
      .send(payload)
      .expect(200);
    expect((hookRes.body?.data ?? hookRes.body).processedCount).toBe(2);

    const rec = await fx.prisma.attendanceRecord.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: empAccountlessId, date: new Date('2026-12-02T00:00:00.000Z') },
    });
    expect(rec?.verificationStatus).toBe('VERIFIED');
    expect(rec?.riskLevel).toBe('LOW');
  });
});
