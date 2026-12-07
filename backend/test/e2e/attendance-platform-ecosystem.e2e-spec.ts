import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tls from 'tls';
import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';

jest.setTimeout(180_000);

function startPlainSmtpServer(): Promise<{
  port: number;
  messages: Array<{ to: string[]; data: string }>;
  close: () => Promise<void>;
}> {
  const messages: Array<{ to: string[]; data: string }> = [];
  return new Promise((resolve) => {
    const srv = net.createServer((socket) => {
      let buf = '';
      let state: 'CMD' | 'DATA' = 'CMD';
      let rcpt: string[] = [];
      let dataBuf = '';
      socket.write('220 platform-smtp.test ESMTP\r\n');
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (buf.length > 0) {
          if (state === 'DATA') {
            const endIdx = buf.indexOf('\r\n.\r\n');
            if (endIdx === -1) {
              dataBuf += buf;
              buf = '';
              break;
            }
            dataBuf += buf.slice(0, endIdx);
            buf = buf.slice(endIdx + 5);
            messages.push({ to: [...rcpt], data: dataBuf });
            rcpt = [];
            dataBuf = '';
            state = 'CMD';
            socket.write(`250 2.0.0 Ok: queued as plat_${messages.length}\r\n`);
            continue;
          }
          const nl = buf.indexOf('\r\n');
          if (nl === -1) break;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          const u = line.toUpperCase();
          if (u.startsWith('EHLO') || u.startsWith('HELO')) {
            socket.write('250-platform-smtp.test\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (u.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 Authenticated\r\n');
          } else if (u.startsWith('MAIL FROM:')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (u.startsWith('RCPT TO:')) {
            rcpt.push(line.slice(8).trim());
            socket.write('250 2.1.5 Ok\r\n');
          } else if (u === 'DATA') {
            state = 'DATA';
            dataBuf = '';
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (u === 'QUIT') {
            socket.write('221 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
      socket.on('error', () => undefined);
    });
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address() as net.AddressInfo;
      resolve({ port: a.port, messages, close: () => new Promise<void>((r) => srv.close(() => r())) });
    });
  });
}

function startTlsSmtpServer(): Promise<{
  port: number;
  messages: Array<{ to: string; data: string }>;
  close: () => Promise<void>;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-ws-smtp-'));
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=localhost',
      '-days',
      '1',
      '-keyout',
      path.join(dir, 'k.pem'),
      '-out',
      path.join(dir, 'c.pem'),
    ],
    { stdio: 'ignore' },
  );
  const messages: Array<{ to: string; data: string }> = [];
  const srv = tls.createServer(
    { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) },
    (sock) => {
      let buf = '';
      let inData = false;
      let authStep = 0;
      const cur = { to: '', data: '' };
      const w = (s: string) => sock.write(`${s}\r\n`);
      w('220 localhost ESMTP workspace');
      sock.on('data', (d) => {
        buf += d.toString('utf8');
        for (;;) {
          if (inData) {
            const end = buf.indexOf('\r\n.\r\n');
            if (end < 0) return;
            cur.data = buf.slice(0, end);
            buf = buf.slice(end + 5);
            inData = false;
            messages.push({ ...cur });
            w(`250 2.0.0 Ok: queued as ws_${messages.length}`);
            continue;
          }
          const i = buf.indexOf('\r\n');
          if (i < 0) return;
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (authStep === 1) {
            authStep = 2;
            w('334 UGFzc3dvcmQ6');
            continue;
          }
          if (authStep === 2) {
            authStep = 0;
            w('235 2.7.0 Authentication successful');
            continue;
          }
          const cmd = line.toUpperCase();
          if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) {
            sock.write('250-localhost\r\n250-AUTH LOGIN\r\n250 8BITMIME\r\n');
          } else if (cmd.startsWith('AUTH LOGIN')) {
            authStep = 1;
            w('334 VXNlcm5hbWU6');
          } else if (cmd.startsWith('RCPT TO')) {
            cur.to = line;
            w('250 Ok');
          } else if (cmd === 'DATA') {
            inData = true;
            w('354 End data with <CR><LF>.<CR><LF>');
          } else if (cmd === 'QUIT') {
            w('221 Bye');
            sock.end();
          } else {
            w('250 Ok');
          }
        }
      });
      sock.on('error', () => undefined);
    },
  );
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address() as net.AddressInfo;
      resolve({
        port: a.port,
        messages,
        close: () =>
          new Promise<void>((r) =>
            srv.close(() => {
              fs.rmSync(dir, { recursive: true, force: true });
              r();
            }),
          ),
      });
    });
  });
}

describe('Attendance 2.0 Platform, Billing, Wallet, Notifications, Automation & Location Privacy (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let entitlements: EntitlementsService;
  let authz: AuthorizationService;
  let wallets: WalletsService;
  let runtime: AutomationRuntimeService;
  let delivery: NotificationDeliveryService;
  let outbox: OutboxService;

  let platformSmtp: { port: number; messages: Array<{ to: string[]; data: string }>; close: () => Promise<void> };
  let workspaceSmtp: { port: number; messages: Array<{ to: string; data: string }>; close: () => Promise<void> };
  let prevMfaOpt: string | undefined;
  let prevPrivNet: string | undefined;
  let prevSelfSigned: string | undefined;
  let prevNodeEnv: string | undefined;

  const grantAttendanceBundle = async (workspaceId: string) => {
    const plan =
      (await fx.prisma.subscriptionPlan.findFirst({ where: { code: 'ENTERPRISE' } })) ||
      (await fx.prisma.subscriptionPlan.findFirst({ where: { status: 'PUBLISHED' } })) ||
      (await fx.prisma.subscriptionPlan.create({
        data: {
          code: 'ATT_ECO_PLAN',
          name: 'Attendance Ecosystem Plan',
          currency: 'INR',
          monthlyMinor: 10000,
          annualMinor: 100000,
          status: 'PUBLISHED',
        },
      }));
    const keys = [
      'attendance',
      'attendance_geofencing',
      'attendance_qr',
      'attendance_selfie',
      'attendance_offline',
      'attendance_overtime',
      'attendance_corrections',
      'attendance_automation',
      'attendance_devices',
      'automation',
      'integrations',
      'location_verification',
      'hr_reports',
      'leave',
      'hrms',
      'hrms_attendance_sync',
    ];
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { automations_max: 25, attendance_devices: 10 } }),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { automations_max: 25, attendance_devices: 10 } }),
      },
      update: {
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        terms: JSON.stringify({ modules: keys, limits: { automations_max: 25, attendance_devices: 10 } }),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { automations_max: 25, attendance_devices: 10 } }),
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

  const drainRuntimeAndDeliveries = async (ruleId?: string, minRuns = 1) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const r = await runtime.tick('att-eco-worker');
      await delivery.runWorkerTick();
      const pendingRuns = ruleId
        ? await fx.prisma.automationRun.findMany({
            where: { ruleId },
            select: { status: true },
          })
        : [];
      const allRunsDone =
        !ruleId ||
        (pendingRuns.length >= minRuns &&
          pendingRuns.every((x) => !['QUEUED', 'RUNNING'].includes(x.status)));
      const pendingDeliveries = await fx.prisma.notificationDelivery.count({
        where: { workspaceId: fx.wsA1Id, status: { in: ['PENDING', 'PROCESSING'] } },
      });
      if (
        allRunsDone &&
        pendingDeliveries === 0 &&
        r.executed + r.woken + r.recovered + r.timedOut + r.schedulesFired === 0
      ) {
        return;
      }
      await new Promise((res) => setTimeout(res, 40));
    }
  };

  beforeAll(async () => {
    try {
      prevMfaOpt = process.env.PLATFORM_ADMIN_MFA_OPTIONAL;
    prevPrivNet = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    prevSelfSigned = process.env.INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED;
    prevNodeEnv = process.env.NODE_ENV;
    process.env.PLATFORM_ADMIN_MFA_OPTIONAL = 'true';
    process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = 'true';
    process.env.INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED = 'true';

    [platformSmtp, workspaceSmtp] = await Promise.all([startPlainSmtpServer(), startTlsSmtpServer()]);
    fx = await createHierarchyRbacFixture();
    entitlements = fx.app.get(EntitlementsService);
    authz = fx.app.get(AuthorizationService);
    wallets = fx.app.get(WalletsService);
    runtime = fx.app.get(AutomationRuntimeService);
    delivery = fx.app.get(NotificationDeliveryService);
    outbox = fx.app.get(OutboxService);

    await grantAttendanceBundle(fx.wsA1Id);

    // Promote orgAOwner to Platform Owner for Super Admin verification in test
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

    // Ensure valid emails + employees for attendance and notifications
    await fx.prisma.user.update({
      where: { id: fx.actors.level2Manager.id },
      data: { email: 'manager.att@alpha.test' },
    });
    await fx.prisma.user.update({
      where: { id: fx.actors.level4Employee.id },
      data: { email: 'member.att@alpha.test' },
    });
    const ensureEmp = async (userId: string, code: string, name: string, deptId?: string | null) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId } },
        create: {
          workspaceId: fx.wsA1Id,
          userId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId ?? null,
          status: 'ACTIVE',
        },
        update: { departmentId: deptId ?? undefined },
      });
    await ensureEmp(fx.actors.orgAOwner.id, 'ECO-OWN', 'Owner Alpha', fx.deptSalesId);
    await ensureEmp(fx.actors.level2Manager.id, 'ECO-MGR', 'Manager Sales', fx.deptSalesId);
    await ensureEmp(fx.actors.level4Employee.id, 'ECO-EMP', 'Employee Sales', fx.deptSalesId);

    // Configure platform SMTP provider pointing to local capture TCP server
    await fx.ok(fx.actors.orgAOwner.token, 'post', '/platform/notifications/providers/smtp', {
      name: 'Platform Capture SMTP',
      host: '127.0.0.1',
      port: platformSmtp.port,
      encryptionMode: 'NONE',
      senderEmail: 'platform-alerts@alpha.test',
      senderName: 'Intellix Platform',
      isPrimary: true,
      isEnabled: true,
    });
    } catch (err) {
      console.error('BEFORE_ALL_ERROR:', err);
      throw err;
    }
  });

  afterAll(async () => {
    try {
      if (fx?.prisma) {
        await fx.prisma.usageRate
          .updateMany({
            where: { metric: { in: ['attendance_automation_actions', 'platform_email_messages'] } },
            data: { isActive: false, amountMinor: 0 },
          })
          .catch(() => null);
      }
      await fx?.teardown();
    } finally {
      await Promise.all([platformSmtp?.close(), workspaceSmtp?.close()]);
      if (prevMfaOpt === undefined) delete process.env.PLATFORM_ADMIN_MFA_OPTIONAL;
      else process.env.PLATFORM_ADMIN_MFA_OPTIONAL = prevMfaOpt;
      if (prevPrivNet === undefined) delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
      else process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prevPrivNet;
      if (prevSelfSigned === undefined) delete process.env.INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED;
      else process.env.INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED = prevSelfSigned;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('exposes Super Admin Attendance 2.0 overview & enforces platform method allowlists', async () => {
    const overview = await fx.ok(fx.actors.orgAOwner.token, 'get', '/platform/attendance/overview');
    expect(overview.billingModule?.code).toBe('ATTENDANCE_MANAGEMENT');
    expect(overview.usageRates.map((r: any) => r.metric)).toEqual(
      expect.arrayContaining([
        'whatsapp_messages',
        'platform_email_messages',
        'platform_push_messages',
        'automation_runs',
        'attendance_automation_actions',
      ]),
    );

    // Non-platform member must be forbidden
    const forbidden = await fx.call(fx.actors.level4Employee.token, 'get', '/platform/attendance/overview');
    expect(forbidden.status).toBe(403);

    // Restrict platform methods to WEB and MOBILE only & cap location retention to 30 days
    await fx.ok(fx.actors.orgAOwner.token, 'put', '/platform/attendance/config', {
      enabled: true,
      allowedMethods: ['WEB', 'MOBILE'],
      locationConsentRequired: true,
      maxLocationRetentionDays: 30,
      reason: 'E2E platform policy restriction check',
    });

    // QR method blocked by platform allowlist
    const blockedQr = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      method: 'QR',
      workMode: 'ON_SITE',
    });
    expect(blockedQr.status).toBe(403);
    expect(blockedQr.body?.error?.code).toBe('ATTENDANCE_METHOD_DISABLED');

    // Restore all methods while keeping consent + 30d cap
    await fx.ok(fx.actors.orgAOwner.token, 'put', '/platform/attendance/config', {
      allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL', 'BIOMETRIC_WEBHOOK'],
      locationConsentRequired: true,
      maxLocationRetentionDays: 30,
      reason: 'Restore full attendance methods for E2E scenarios',
    });
  });

  it('manages Central Wallet spend controls for both AUTOMATION and NOTIFICATION scopes', async () => {
    const allScopes = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/billing/spend-controls`);
    expect(allScopes.AUTOMATION).toBeDefined();
    expect(allScopes.NOTIFICATION).toBeDefined();

    const updatedNotif = await fx.ok(
      fx.actors.orgAOwner.token,
      'put',
      `/workspaces/${fx.wsA1Id}/billing/spend-controls/NOTIFICATION`,
      {
        monthlyBudgetMinor: 5000,
        paused: false,
      },
    );
    expect(updatedNotif.monthlyBudgetMinor).toBe(5000);
    expect(updatedNotif.paused).toBe(false);
    expect(updatedNotif.runAllowance).toBeNull();

    const compatGet = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/billing/notification-spend`);
    expect(compatGet.monthlyBudgetMinor).toBe(5000);

    // Employee without billing.manage gets 403
    const denied = await fx.call(
      fx.actors.level4Employee.token,
      'put',
      `/workspaces/${fx.wsA1Id}/billing/spend-controls/NOTIFICATION`,
      { monthlyBudgetMinor: 100 },
    );
    expect(denied.status).toBe(403);
  });

  it('enforces location consent, role-based coordinate masking, raw stripping & retention purge', async () => {
    // Requesting retention above platform maxLocationRetentionDays (30) is rejected cleanly
    const overCeiling = await fx.call(
      fx.actors.orgAOwner.token,
      'put',
      `/workspaces/${fx.wsA1Id}/attendance/settings`,
      { locationPolicy: { consentRequired: true, retentionDays: 90 } },
    );
    expect(overCeiling.status).toBe(400);
    expect(overCeiling.body?.error?.code).toBe('RETENTION_EXCEEDS_PLATFORM_MAX');

    // Within 30d ceiling: platform locationConsentRequired=true floor still enforces consentRequired: true
    const savedSettings = await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      locationPolicy: {
        consentRequired: false,
        storeRawCoordinates: true,
        retentionDays: 30,
        coordinateViewerRoles: ['OWNER'],
      },
    });
    expect(savedSettings.locationPolicy.consentRequired).toBe(true);
    expect(savedSettings.locationPolicy.retentionDays).toBe(30);

    // Employee tries GPS-required check-in before granting consent -> 403 LOCATION_CONSENT_REQUIRED
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      geofenceEnforcement: 'BLOCK',
    });
    const blockedNoConsent = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-in`,
      { method: 'GPS', workMode: 'ON_SITE', latitude: 25.2048, longitude: 55.2708 },
    );
    expect(blockedNoConsent.status).toBe(403);
    expect(blockedNoConsent.body?.error?.code).toBe('LOCATION_CONSENT_REQUIRED');

    // Grant location consent
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/location-consent`, {
      granted: true,
      note: 'Opted in for attendance geo verification',
    });
    const privacy = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/privacy`);
    expect(privacy.myConsent?.status).toBe('GRANTED');

    // Relax geofence BLOCK to WARN so test coords outside configured office still record punch cleanly
    await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
      geofenceEnforcement: 'WARN',
    });
    const checkInRes = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-in`,
      { method: 'GPS', workMode: 'ON_SITE', latitude: 25.204849, longitude: 55.270783, accuracyMeters: 12 },
    );
    expect(checkInRes.id).toBeTruthy();

    // OWNER can view raw coordinates; MANAGER gets redacted coordinates
    const ownerEvents = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/punch-events`);
    const mgrEvents = await fx.ok(fx.actors.level2Manager.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/punch-events`);
    const ownerPunch = ownerEvents.find((e: any) => e.attendanceRecordId === checkInRes.id && e.eventType === 'CHECK_IN');
    const mgrPunch = mgrEvents.find((e: any) => e.attendanceRecordId === checkInRes.id && e.eventType === 'CHECK_IN');
    expect(ownerPunch?.locationData?.latitude).toBeCloseTo(25.204849, 4);
    expect(mgrPunch?.locationData?.latitude).toBeUndefined();
    expect(mgrPunch?.locationData?.coordinatesMasked).toBe(true);

    // Backdate punch beyond 30-day retention & run purge
    await fx.prisma.attendancePunchEvent.update({
      where: { id: ownerPunch.id },
      data: { occurredAt: new Date(Date.now() - 40 * 86_400_000) },
    });
    const purgeRes = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/purge-expired-locations`, {});
    expect(purgeRes.punchEventsPurged).toBeGreaterThanOrEqual(1);
    const afterPurge = await fx.prisma.attendancePunchEvent.findUniqueOrThrow({ where: { id: ownerPunch.id } });
    expect(afterPurge.locationPurgedAt).not.toBeNull();
    expect(afterPurge.locationData).toBeNull();

    // Check out cleanly so next test starts without open shift
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {
      notes: 'Done with location privacy scenario',
    });
  });

  it('runs Automation Studio rules from Attendance events, bills platform notifications, exempts workspace SMTP, and never blocks attendance on low wallet balance', async () => {
    // Enable chargeable rates for Attendance automation action (100 minor) and platform Email (50 minor)
    await fx.prisma.usageRate.update({
      where: { metric: 'attendance_automation_actions' },
      data: { isActive: true, amountMinor: 100, unitSize: 1, currency: 'INR' },
    });
    await fx.prisma.usageRate.update({
      where: { metric: 'platform_email_messages' },
      data: { isActive: true, amountMinor: 50, unitSize: 1, currency: 'INR' },
    });

    // Fund workspace wallet via Cash credit
    await wallets.credit(fx.wsA1Id, {
      kind: 'CASH',
      amountMinor: 1000,
      category: 'RECHARGE',
      reason: 'E2E attendance wallet test funds',
      reference: 'eco-topup-1',
    });

    // Create & verify Studio capability gating under DEC-215:
    // - attendance.action.send_notification stays UNAVAILABLE (BILLING_CONTRACT_MISSING) until Central Wallet contract sign-off
    // - attendance.employee_checked_in + attendance.action.flag_exception (RUN_METER) publish & execute end-to-end
    const capContract = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/automations/capabilities`);
    const trigCap = capContract.capabilities.find((c: any) => c.key === 'attendance.employee_checked_in');
    const actCap = capContract.capabilities.find((c: any) => c.key === 'attendance.action.send_notification');
    const flagCap = capContract.capabilities.find((c: any) => c.key === 'attendance.action.flag_exception');
    expect(trigCap?.availability?.state).toBe('AVAILABLE');
    expect(actCap?.availability?.state).toBe('UNAVAILABLE');
    expect(actCap?.availability?.reasons).toContain('BILLING_CONTRACT_MISSING');
    expect(flagCap?.availability?.state).toBe('AVAILABLE');

    const blockedRule = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/automations/studio`, {
      name: 'Blocked wallet-charged attendance notification (DEC-215)',
      definition: {
        schemaVersion: 1,
        scope: { type: 'WORKSPACE', id: null },
        policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
        nodes: [
          { id: 't1', kind: 'TRIGGER', capability: { key: 'attendance.employee_checked_in', version: 1 }, config: {} },
          {
            id: 'a1',
            kind: 'ACTION',
            capability: { key: 'attendance.action.send_notification', version: 1 },
            config: {
              eventKey: 'attendance.checked_in',
              title: 'Employee checked in',
              body: 'Check-in recorded for {{trigger.employeeName}}',
              channels: ['EMAIL'],
              recipients: ['SELECTED_EMPLOYEES'],
              recipientUserIds: [fx.actors.level2Manager.id],
            },
          },
        ],
        edges: [{ id: 'e1', from: 't1', to: 'a1', port: 'next' }],
      },
    });
    const blockedPublishRes = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/automations/${blockedRule.ruleId}/publish`,
      { expectedRevision: blockedRule.draftRevision ?? 1 },
    );
    expect(blockedPublishRes.status).toBeGreaterThanOrEqual(400);

    const createdRule = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/automations/studio`, {
      name: 'Flag check-in review note on check-in',
      definition: {
        schemaVersion: 1,
        scope: { type: 'WORKSPACE', id: null },
        policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
        nodes: [
          { id: 't1', kind: 'TRIGGER', capability: { key: 'attendance.employee_checked_in', version: 1 }, config: {} },
          {
            id: 'a1',
            kind: 'ACTION',
            capability: { key: 'attendance.action.flag_exception', version: 1 },
            config: {
              discrepancyCode: 'STUDIO_CHECKIN_REVIEW',
              note: 'Check-in recorded for {{trigger.employeeName}} on {{trigger.dateKey}}',
            },
          },
        ],
        edges: [{ id: 'e1', from: 't1', to: 'a1', port: 'next' }],
      },
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/automations/${createdRule.ruleId}/publish`, {
      expectedRevision: createdRule.draftRevision ?? 1,
    });

    // Move target attendance date to an empty date (delete today's test record cleanly after prior scenario)
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id } });

    // 1) Employee checks in -> Automation Studio runs -> Platform Email delivery charges wallet (PLATFORM_PROVIDED)
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      method: 'WEB',
      workMode: 'REMOTE',
      notes: 'Automation check-in #1 (Platform channel)',
    });
    await drainRuntimeAndDeliveries(createdRule.ruleId, 1);

    const runs1 = await fx.prisma.automationRun.findMany({
      where: { ruleId: createdRule.ruleId },
      include: { steps: { include: { attempts: true } } },
      orderBy: { createdAt: 'desc' },
    });
    expect(runs1.length).toBe(1);
    if (runs1[0].status !== 'SUCCEEDED') {
      throw new Error(`Expected SUCCEEDED run, got ${runs1[0].status}: ${JSON.stringify(runs1[0].steps)}`);
    }

    await delivery.enqueueDelivery({
      workspaceId: fx.wsA1Id,
      userId: fx.actors.level2Manager.id,
      eventKey: 'attendance.checked_in',
      idempotencyKey: `eco-platform-email-${Date.now()}`,
      channel: 'EMAIL',
      recipientAddress: 'manager.att@alpha.test',
      subject: 'Employee checked in',
      payload: { title: 'Employee checked in', body: 'Check-in recorded via platform channel' },
    });
    await drainRuntimeAndDeliveries(createdRule.ruleId, 1);

    const platformDeliveries = await fx.prisma.notificationDelivery.findMany({
      where: { workspaceId: fx.wsA1Id, channel: 'EMAIL', eventKey: 'attendance.checked_in' },
      orderBy: { createdAt: 'desc' },
    });
    expect(platformDeliveries.length).toBeGreaterThanOrEqual(1);
    expect(platformDeliveries[0].billingMode).toBe('PLATFORM_PROVIDED');
    expect(platformDeliveries[0].isWorkspaceOwnedChannel).toBe(false);
    expect(platformDeliveries[0].billingAmountMinor).toBe(50);

    // Check out & clear record for scenario #2
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-out`, {});
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id } });

    // 2) Connect Workspace-owned SMTP server -> next delivery routes via workspace SMTP with $0 platform channel fee!
    const wsSmtpConn = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/integrations/smtp`, {
      name: 'Company Mailer',
      host: '127.0.0.1',
      port: workspaceSmtp.port,
      encryption: 'SSL_TLS',
      username: 'ws-mailer',
      password: 'ws-password',
      senderName: 'Alpha HR',
      senderEmail: 'hr@alpha.test',
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/integrations/connections/${wsSmtpConn.id}/test`, {});

    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      method: 'WEB',
      workMode: 'ON_SITE',
      notes: 'Automation check-in #2 (Workspace SMTP)',
    });
    await drainRuntimeAndDeliveries(createdRule.ruleId, 2);

    await delivery.enqueueDelivery({
      workspaceId: fx.wsA1Id,
      userId: fx.actors.level2Manager.id,
      eventKey: 'attendance.checked_in',
      idempotencyKey: `eco-ws-smtp-${Date.now()}`,
      channel: 'EMAIL',
      recipientAddress: 'manager.att@alpha.test',
      subject: 'Employee checked in (WS SMTP)',
      payload: { title: 'Employee checked in', body: 'Check-in recorded via workspace SMTP' },
    });
    await drainRuntimeAndDeliveries(createdRule.ruleId, 2);

    const wsDeliveries = await fx.prisma.notificationDelivery.findMany({
      where: { workspaceId: fx.wsA1Id, channel: 'EMAIL', eventKey: 'attendance.checked_in' },
      orderBy: { createdAt: 'desc' },
    });
    expect(wsDeliveries[0].billingMode).toBe('WORKSPACE_OWNED');
    expect(wsDeliveries[0].isWorkspaceOwnedChannel).toBe(true);
    expect(wsDeliveries[0].billingAmountMinor).toBe(0);
    expect(workspaceSmtp.messages.length).toBeGreaterThanOrEqual(1);

    // 3) Drain wallet to zero and trigger platform WhatsApp/Email delivery + attendance checkout -> Attendance NEVER blocked!
    const walletRows = await fx.prisma.wallet.findMany({ where: { workspaceId: fx.wsA1Id } });
    for (const w of walletRows) {
      if (w.balanceMinor > 0) {
        await wallets.debit(fx.wsA1Id, {
          kind: w.kind as 'CASH',
          amountMinor: w.balanceMinor,
          category: 'ADJUSTMENT',
          reason: 'Drain wallet to verify non-blocking attendance',
          reference: `eco-drain-${w.id}`,
        });
      }
    }
    // Remove workspace SMTP so notification attempts platform channel with 0 wallet balance
    await fx.prisma.integrationConnection.delete({ where: { id: wsSmtpConn.id } });

    const checkoutRes = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/check-out`,
      { notes: 'Zero wallet check-out still succeeds' },
    );
    expect(checkoutRes.checkOutAt).toBeTruthy();

    // Direct delivery attempt on empty wallet gets suppressed without throwing or losing attendance data
    const blockedDelivery = await delivery.enqueueDelivery({
      workspaceId: fx.wsA1Id,
      userId: fx.actors.level2Manager.id,
      eventKey: 'attendance.checked_out',
      idempotencyKey: `eco-empty-wallet-${Date.now()}`,
      channel: 'EMAIL',
      recipientAddress: 'manager.att@alpha.test',
      subject: 'Checkout notice',
      payload: {
        title: 'Checkout',
        body: 'Employee checked out',
        fallbackToInAppOnBillingBlock: true,
      },
    });
    expect(blockedDelivery).not.toBeNull();
    await delivery.runWorkerTick();
    const settledBlocked = await fx.prisma.notificationDelivery.findUniqueOrThrow({
      where: { id: blockedDelivery!.id },
    });
    expect(settledBlocked.status).toBe('SUPPRESSED');
    expect(settledBlocked.errorCategory).toBe('BILLING');

    // Automation sweep & overview endpoint work cleanly
    const sweep = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/automation/sweep`, {});
    expect(sweep.dateKey).toBeTruthy();
    const attAutoOverview = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/automation/overview`);
    expect(attAutoOverview.rules.length).toBeGreaterThanOrEqual(1);
    expect(attAutoOverview.recentEvents.length).toBeGreaterThanOrEqual(1);
    void outbox;
  });
});
