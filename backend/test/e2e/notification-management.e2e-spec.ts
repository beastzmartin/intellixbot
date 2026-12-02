/**
 * End-to-End Centralized Notification Management System Suite (Real PostgreSQL _test DB,
 * Real TCP RFC 5321 SMTP capture servers for Primary/Fallback failover, Real HTTP IntellixAPI server).
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import { AddressInfo } from 'net';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as request from 'supertest';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envFile = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8');
  const m = envFile.match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_test');
}
const DB_URL = testUrl();
if (!/_test(\?|$)/.test(DB_URL)) throw new Error('Refusing to run E2E against a non-test database.');

function startLocalSmtpCaptureServer(): Promise<{
  port: number;
  messages: Array<{ to: string[]; data: string }>;
  close: () => Promise<void>;
}> {
  const messages: Array<{ to: string[]; data: string }> = [];
  return new Promise((resolve) => {
    const srv = net.createServer((socket) => {
      socket.write('220 smtp.capture.local ESMTP Ready\r\n');
      let state: 'CMD' | 'DATA' = 'CMD';
      let buf = '';
      let dataBuf = '';
      let rcpt: string[] = [];

      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (buf.length > 0) {
          if (state === 'DATA') {
            const idx = buf.indexOf('\r\n.\r\n');
            if (idx === -1) {
              dataBuf += buf;
              buf = '';
              break;
            }
            dataBuf += buf.slice(0, idx);
            buf = buf.slice(idx + 5);
            messages.push({ to: [...rcpt], data: dataBuf });
            rcpt = [];
            dataBuf = '';
            state = 'CMD';
            socket.write('250 2.0.0 Ok: queued as smtp_cap_' + messages.length + '\r\n');
            continue;
          }
          const nl = buf.indexOf('\r\n');
          if (nl === -1) break;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          const u = line.toUpperCase();
          if (u.startsWith('EHLO') || u.startsWith('HELO')) {
            socket.write('250-smtp.capture.local\r\n250 AUTH PLAIN LOGIN\r\n');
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
    });
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address() as AddressInfo;
      resolve({ port: a.port, messages, close: () => new Promise<void>((r) => srv.close(() => r())) });
    });
  });
}

const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });

describe('Centralized Notification Management System (E2E PostgreSQL + Real Protocols)', () => {
  let app: INestApplication;
  let limiter: any;
  let deliveryService: any;
  let engineService: any;
  let outboxService: any;
  let ideaCoreService: any;
  let intellixService: any;
  let smtpServer: { port: number; messages: Array<{ to: string[]; data: string }>; close: () => Promise<void> };
  let waServer: http.Server;
  let waRequests: Array<{ url: string; auth?: string; body: any }> = [];
  let waSeq = 0;

  let superAdminToken: string;
  let ownerAToken: string;
  let ownerAId: string;
  let wsA: string;
  let memberAToken: string;
  let memberAId: string;
  let wsB: string;
  let memberBToken: string;
  let memberBId: string;
  let fallbackSmtpId: string;

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    p: string,
    token?: string,
    body?: object,
  ) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };

  const ok = async (r: any) => {
    const res = await r;
    if (![200, 201].includes(res.status)) {
      throw new Error(`${res.req?.method} ${res.req?.path} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body.data;
  };

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);

    smtpServer = await startLocalSmtpCaptureServer();
    waServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const u = req.url || '';
        const json = (obj: any, status = 200) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(obj));
        };
        if (req.method === 'GET' && u.includes('/message_templates')) {
          return json({
            data: [{ name: 'task_assigned_util', language: 'en', category: 'UTILITY', status: 'APPROVED', components: [] }],
          });
        }
        if (req.method === 'GET') {
          return json({ verified_name: 'Acme Notif WA', display_phone_number: '+1 555 010 9999' });
        }
        const parsed = raw ? JSON.parse(raw) : {};
        waRequests.push({ url: u, auth: req.headers.authorization, body: parsed });
        json({ messaging_product: 'whatsapp', messages: [{ id: `wamid.cap_${++waSeq}` }] });
      });
    });
    await new Promise<void>((r) => waServer.listen(0, '127.0.0.1', r));
    const waPort = (waServer.address() as AddressInfo).port;

    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: DB_URL,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      DEFAULT_TEST_OTP: '246810',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_ACCESS_TOKEN: 'env_otp_secret_token_999',
      INTELLIX_API_URL: `http://127.0.0.1:${waPort}/api/meta`,
      INTELLIX_API_VERSION: 'v19.0',
      INTELLIX_PHONE_NUMBER_ID: '9988776655',
      PLATFORM_ADMIN_ALLOWED_IPS: '',
    });

    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { NotificationDeliveryService } = await import('../../src/modules/notifications/services/notification-delivery.service');
    const { NotificationEngineService } = await import('../../src/modules/notifications/services/notification-engine.service');
    const { OutboxService } = await import('../../src/modules/events/services/outbox.service');
    const { IdeaCoreService } = await import('../../src/modules/ideas/services/idea-core.service');
    const { IntellixService } = await import('../../src/modules/auth/providers/intellix/intellix.service');
    const { totpAt } = await import('../../src/modules/auth/services/mfa.service');

    const quiet = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: quiet, error: process.env.E2E_LOG ? console.error : quiet, warn: quiet })
      .compile();

    app = mod.createNestApplication({ bodyParser: false });
    app.use(express.json({ verify: (r: any, _s, buf) => { if (r.originalUrl?.includes('/webhooks/')) r.rawBody = Buffer.from(buf); } }));
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();

    limiter = app.get(RateLimiterService);
    deliveryService = app.get(NotificationDeliveryService);
    engineService = app.get(NotificationEngineService);
    outboxService = app.get(OutboxService);
    ideaCoreService = app.get(IdeaCoreService);
    intellixService = app.get(IntellixService);

    // Helper: create user + onboard workspace using real captured WhatsApp OTP from local Intellix server
    const signup = async (phone: string, displayName: string, workspaceName?: string, email?: string) => {
      const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
      const digits = phone.replace(/\D/g, '');
      const cap = [...waRequests]
        .reverse()
        .find((r) => String(r.body?.to || '').endsWith(digits.slice(-8)) && r.body?.template?.name === 'authentication_template');
      const paramsTxt = (cap?.body?.template?.components || [])
        .flatMap((comp: any) => (comp.parameters || []).map((p: any) => String(p.text || '')))
        .join(' ');
      const otpCode = (paramsTxt.match(/\b\d{6}\b/) || ['246810'])[0];
      const v = await ok(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: otpCode }));
      const token = v.tokens.accessToken as string;
      const userId = v.user.id as string;
      await ok(call('post', '/users/me/onboarding', token, {
        displayName,
        ...(workspaceName ? { workspaceName, workspaceType: 'BUSINESS' } : { skipWorkspaceCreation: true }),
      }));
      if (email) {
        await prisma.user.update({ where: { id: userId }, data: { email, emailVerifiedAt: new Date() } });
      }
      const ctx = await ok(call('get', '/me/context', token));
      const ws = ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string;
      return { token, userId, ws };
    };

    const sa = await signup('+14155590001', 'Platform Admin', undefined, 'sa@notif.test');
    const ownerRole = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
    await prisma.platformAdmin.create({ data: { userId: sa.userId, roleId: ownerRole.id, isPrimaryOwner: true } });
    const totpSetup = await ok(call('post', '/account/mfa/totp', sa.token));
    await ok(call('post', '/account/mfa/totp/confirm', sa.token, {
      code: totpAt(totpSetup.secret, Math.floor(Date.now() / 30000)),
    }));
    superAdminToken = sa.token;

    const ownerA = await signup('+14155590002', 'Alice Owner', 'Workspace Alpha', 'alice@alpha.test');
    ownerAToken = ownerA.token;
    ownerAId = ownerA.userId;
    wsA = ownerA.ws;

    const memA = await signup('+14155590003', 'Bob Assignee', undefined, 'bob@alpha.test');
    memberAToken = memA.token;
    memberAId = memA.userId;
    const empRoleA = await prisma.role.findFirstOrThrow({ where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null } });
    await prisma.workspaceMembership.create({
      data: { workspaceId: wsA, userId: memberAId, roleId: empRoleA.id, status: 'ACTIVE', memberType: 'EMPLOYEE' },
    });

    const ownerB = await signup('+14155590004', 'Cara Beta', 'Workspace Beta', 'cara@beta.test');
    memberBToken = ownerB.token;
    memberBId = ownerB.userId;
    wsB = ownerB.ws;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await smtpServer?.close();
    await new Promise<void>((r) => waServer?.close(() => r()));
    await prisma.$disconnect();
  });

  it('enforces RBAC and multi-tenant isolation across Platform Admin and Workspace APIs', async () => {
    const r1 = await call('get', '/platform/notifications/overview', ownerAToken);
    expect(r1.status).toBe(403);

    const r2 = await call('get', `/workspaces/${wsA}/notifications/settings`, memberAToken);
    expect(r2.status).toBe(403);

    const r3 = await call('get', `/workspaces/${wsA}/notifications/settings`, memberBToken);
    expect(r3.status).toBe(403);

    const r4 = await call('get', `/workspaces/${wsA}/notifications/settings`, ownerAToken);
    expect(r4.status).toBe(200);
  });

  it('configures Primary (dead) + Fallback (live TCP) SMTP & WhatsApp IntellixAPI without leaking secrets', async () => {
    // Primary SMTP -> intentionally closed port to verify controlled failover
    const deadSmtp = await ok(
      call('post', '/platform/notifications/providers/smtp', superAdminToken, {
        name: 'Primary Dead Relay',
        host: '127.0.0.1',
        port: 1,
        encryptionMode: 'NONE',
        senderEmail: 'primary@alpha.test',
        password: 'TOP_SECRET_SMTP_PASS_1',
        isPrimary: true,
        isEnabled: true,
        timeoutMs: 1500,
      }),
    );
    expect(JSON.stringify(deadSmtp)).not.toContain('TOP_SECRET_SMTP_PASS_1');

    // Fallback SMTP -> live TCP server
    const liveSmtp = await ok(
      call('post', '/platform/notifications/providers/smtp', superAdminToken, {
        name: 'Live TCP Capture Relay',
        host: '127.0.0.1',
        port: smtpServer.port,
        encryptionMode: 'NONE',
        username: 'relay@capture.test',
        password: 'TOP_SECRET_SMTP_PASS_2',
        senderEmail: 'alerts@capture.test',
        senderName: 'Alpha Tasks',
        isPrimary: false,
        isFallback: true,
        isEnabled: true,
      }),
    );
    fallbackSmtpId = liveSmtp.id;
    expect(JSON.stringify(liveSmtp)).not.toContain('TOP_SECRET_SMTP_PASS_2');

    // Live SMTP connection test
    const connTest = await ok(call('post', `/platform/notifications/providers/${fallbackSmtpId}/test`, superAdminToken));
    expect(connTest).toMatchObject({ ok: true });

    // Configure WhatsApp IntellixAPI + test connection + sync templates
    const providers = await ok(call('get', '/platform/notifications/providers?channel=WHATSAPP', superAdminToken));
    const waProv = providers[0];
    await ok(
      call('put', `/platform/notifications/providers/${waProv.id}`, superAdminToken, {
        isEnabled: true,
        config: {
          apiBaseUrl: `http://127.0.0.1:${(waServer.address() as AddressInfo).port}/api/meta`,
          apiVersion: 'v19.0',
          phoneNumberId: '9988776655',
          wabaId: '104158',
          businessId: '149078',
          defaultLanguage: 'en',
        },
        credentials: {
          accessToken: 'WA_LIVE_TEST_TOKEN_XYZ',
          webhookVerifyToken: 'wa_verify_123',
          webhookSigningSecret: 'wa_hmac_secret_abc',
        },
      }),
    );

    const waConn = await ok(call('post', `/platform/notifications/providers/${waProv.id}/test`, superAdminToken));
    expect(waConn.ok).toBe(true);

    const synced = await ok(call('post', '/platform/notifications/whatsapp/sync-templates', superAdminToken));
    expect(synced.supported).toBe(true);
    expect(synced.synced).toBeGreaterThanOrEqual(1);

    // Register approved WhatsApp template for task.assigned
    await ok(
      call('post', '/platform/notifications/templates', superAdminToken, {
        eventKey: 'task.assigned',
        channel: 'WHATSAPP',
        language: 'en',
        name: 'Task Assigned Utility WA',
        providerTemplateName: 'task_assigned_util',
        providerCategory: 'UTILITY',
        providerApprovalStatus: 'APPROVED',
        bodyParams: ['{{user_name}}', '{{task_key}}', '{{task_title}}'],
        isLocked: true,
      }),
    );

    // Verify Push guardrails: cannot enable WEB_PUSH globally without credentials
    const pushAttempt = await call('put', '/platform/notifications/channels/WEB_PUSH', superAdminToken, {
      isEnabled: true,
    });
    expect(pushAttempt.status).toBe(400);
  });

  it('enforces 3-level precedence, blocks tampering with approved WhatsApp bodies, and dispatches end-to-end across In-App, SMTP (with failover), and WhatsApp', async () => {
    // Workspace Owner A cannot overwrite locked approved WhatsApp template body
    const wsTamper = await call('post', `/workspaces/${wsA}/notifications/templates`, ownerAToken, {
      eventKey: 'task.assigned',
      channel: 'WHATSAPP',
      name: 'Hacked WA',
      bodyTemplate: 'Freeform spoof text',
    });
    expect(wsTamper.status).toBe(403);

    // Workspace Owner A enables Email & WhatsApp for task.assigned + updates branding
    await ok(
      call('put', `/workspaces/${wsA}/notifications/settings`, ownerAToken, {
        brandingFromName: 'Alpha Branded Mailer',
        brandingAccentColor: '#2563eb',
      }),
    );
    await ok(
      call('put', `/workspaces/${wsA}/notifications/events`, ownerAToken, {
        updates: [
          {
            eventKey: 'task.assigned',
            enabled: true,
            inAppEnabled: true,
            emailEnabled: true,
            whatsappEnabled: true,
            pushEnabled: false,
            recipientTypes: ['TARGET_USER'],
          },
        ],
      }),
    );

    // Create a real project & task in WS_A
    const proj = await ok(call('post', `/workspaces/${wsA}/projects`, ownerAToken, { name: 'Notif Proj', identifierPrefix: 'NP' }));
    const taskRes = await ok(
      call('post', `/workspaces/${wsA}/tasks/unified`, ownerAToken, {
        title: 'Ship centralized notifications',
        projectId: proj.id,
        assigneeIds: [memberAId],
      }),
    );
    const taskId = taskRes.primaryTask?.id || taskRes.tasks?.[0]?.id || taskRes.task?.id || taskRes.id;
    expect(taskId).toBeTruthy();

    // Dispatch explicit event + drive queue worker deterministically
    const dispatchRes = await engineService.dispatch({
      eventKey: 'task.assigned',
      workspaceId: wsA,
      actorId: ownerAId,
      targetUserId: memberAId,
      recipientUserIds: [memberAId],
      resourceType: 'TASK',
      resourceId: taskId,
      occurrenceKey: 'e2e_test_1',
      variables: { task_key: 'NP-1', task_title: 'Ship centralized notifications' },
    });
    expect(dispatchRes.dispatched).toBe(3); // IN_APP + EMAIL + WHATSAPP

    await deliveryService.runWorkerTick();
    for (let i = 0; i < 40; i++) {
      const doneCount = await prisma.notificationDelivery.count({
        where: { id: { in: dispatchRes.deliveryIds }, status: { in: ['ACCEPTED', 'DELIVERED', 'FAILED', 'SUPPRESSED'] } },
      });
      if (doneCount >= 3) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    // 1. In-App Inbox received immediately
    const inbox = await ok(call('get', `/notifications?workspaceId=${wsA}`, memberAToken));
    expect(inbox.data.some((n: any) => n.resourceId === taskId)).toBe(true);

    // 2. Fallback TCP SMTP server received genuine MIME HTML+text email (Primary failed over cleanly!)
    expect(smtpServer.messages.length).toBeGreaterThanOrEqual(1);
    const mailRaw = smtpServer.messages[smtpServer.messages.length - 1].data;
    const decodedMime = mailRaw
      .split(/Content-Transfer-Encoding: base64\r\n\r\n/i)
      .slice(1)
      .map((part) => Buffer.from(part.split('\r\n--')[0].replace(/\s+/g, ''), 'base64').toString('utf8'))
      .join('\n');
    expect(decodedMime).toContain('NP-1');
    expect(decodedMime).toContain('/account?tab=notifications');
    expect(decodedMime).toContain('Alpha Branded Mailer');

    // 3. IntellixAPI HTTP capture received exact approved template & masked token wasn't leaked
    const waCall = waRequests.find((r) => r.body?.template?.name === 'task_assigned_util');
    expect(waCall).toBeDefined();
    expect(waCall!.url).toContain('/v19.0/9988776655/messages');
    expect(waCall!.auth).toBe('Bearer WA_LIVE_TEST_TOKEN_XYZ');

    // 4. Delivery Log checks: Email status MUST be ACCEPTED (never falsely DELIVERED from SMTP 250)
    const delivs = await ok(call('get', `/workspaces/${wsA}/notifications/deliveries`, ownerAToken));
    const emailRow = delivs.items.find((d: any) => d.channel === 'EMAIL');
    const waRow = delivs.items.find((d: any) => d.channel === 'WHATSAPP');
    expect(emailRow?.status).toBe('ACCEPTED');
    expect(waRow?.status).toBe('ACCEPTED');
    expect(emailRow?.recipientAddressEncrypted).toBeUndefined();
    expect(waRow?.providerMessageId).toMatch(/^wamid\.cap_/);
  });

  it('processes signed WhatsApp webhooks monotonically, handles duplicates, handles STOP opt-out, and isolates OTP authentication during emergency kill switches', async () => {
    const waDelivery = await prisma.notificationDelivery.findFirstOrThrow({
      where: { workspaceId: wsA, channel: 'WHATSAPP', providerMessageId: { not: null } },
      orderBy: { createdAt: 'desc' },
    });

    const postSignedWebhook = (payload: object) => {
      const raw = JSON.stringify(payload);
      const sig = 'sha256=' + crypto.createHmac('sha256', 'wa_hmac_secret_abc').update(raw).digest('hex');
      return request(app.getHttpServer())
        .post('/api/v1/webhooks/notifications/whatsapp')
        .set('content-type', 'application/json')
        .set('x-hub-signature-256', sig)
        .send(raw);
    };

    // Valid HMAC GET handshake
    const handshake = await request(app.getHttpServer())
      .get('/api/v1/webhooks/notifications/whatsapp?hub.mode=subscribe&hub.verify_token=wa_verify_123&hub.challenge=xyz999');
    expect(handshake.status).toBe(200);
    expect(handshake.text).toBe('xyz999');

    // Delivered -> Read -> Duplicate Read -> Stale Sent (out-of-order)
    await postSignedWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: waDelivery.providerMessageId, status: 'delivered', timestamp: '1760000100' }] } }] }],
    }).expect(200);
    await postSignedWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: waDelivery.providerMessageId, status: 'read', timestamp: '1760000200' }] } }] }],
    }).expect(200);

    // Duplicate replay
    const dupRes = await postSignedWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: waDelivery.providerMessageId, status: 'read', timestamp: '1760000200' }] } }] }],
    }).expect(200);
    expect(dupRes.body.data.duplicates).toBe(1);

    // Stale out-of-order SENT after READ -> READ preserved
    await postSignedWebhook({
      entry: [{ changes: [{ value: { statuses: [{ id: waDelivery.providerMessageId, status: 'sent', timestamp: '1760000050' }] } }] }],
    }).expect(200);

    const afterWh = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: waDelivery.id } });
    expect(afterWh.status).toBe('READ');

    // Inbound STOP opt-out -> automatically creates OPTED_OUT consent for memberA
    await postSignedWebhook({
      entry: [{ changes: [{ value: { messages: [{ id: 'wamid.in.stop1', from: '14155590003', text: { body: 'STOP' } }] } }] }],
    }).expect(200);

    const consent = await prisma.notificationConsent.findFirst({
      where: { userId: memberAId, channel: 'WHATSAPP', status: 'OPTED_OUT' },
    });
    expect(consent).not.toBeNull();

    // Even Mandatory notifications respect explicit consent opt-out!
    const evalPolicy = await ok(
      call('get', `/workspaces/${wsA}/notifications/preview-effective?eventKey=account.security_alert&targetUserId=${memberAId}`, ownerAToken),
    );
    expect(evalPolicy.allowedChannels).not.toContain('WHATSAPP');

    // Emergency kill switch on WhatsApp notifications MUST NEVER disable WhatsApp OTP authentication
    await ok(
      call('post', '/platform/notifications/channels/WHATSAPP/kill-switch', superAdminToken, {
        disabled: true,
        reason: 'Emergency throttle test',
      }),
    );

    const otpRes = await intellixService.sendAuthenticationOtp('+14155590003', '987654', 'otp-isolated-check');
    expect(otpRes.success).toBe(true);
    expect(otpRes.status).toBe('ACCEPTED');
  });

  it('prevents individual users from disabling mandatory events, resolves escalations on task completion, and tracks private idea visibility', async () => {
    // Individual user CANNOT disable mandatory security alert
    const mandRes = await call('patch', '/notifications/preferences', memberAToken, {
      workspaceId: wsA,
      channel: 'IN_APP',
      category: 'SECURITY',
      eventKey: 'account.security_alert',
      enabled: false,
    });
    expect(mandRes.status).toBe(400);

    // Escalation policy auto-resolves when task completes
    await ok(
      call('post', `/workspaces/${wsA}/notifications/escalations`, ownerAToken, {
        name: 'Overdue Escalation E2E',
        eventKey: 'task.overdue',
        levels: [{ level: 1, delayMinutes: 0, maxAttempts: 2, recipientTypes: ['WORKSPACE_OWNER'], channels: ['IN_APP'] }],
      }),
    );

    const t2 = await ok(
      call('post', `/workspaces/${wsA}/tasks/unified`, ownerAToken, {
        title: 'Escalating overdue task',
        dueDate: new Date(Date.now() - 3_600_000).toISOString(),
        assigneeIds: [memberAId],
      }),
    );
    const t2Id = t2.primaryTask?.id || t2.tasks?.[0]?.id || t2.task?.id || t2.id;
    expect(t2Id).toBeTruthy();
    await engineService.dispatch({
      eventKey: 'task.overdue',
      workspaceId: wsA,
      resourceType: 'TASK',
      resourceId: t2Id,
      priority: 'HIGH',
      occurrenceKey: 'esc_e2e_1',
    });

    const escActive = await prisma.notificationEscalationState.findMany({
      where: { workspaceId: wsA, resourceId: t2Id, status: 'ACTIVE' },
    });
    expect(escActive.length).toBe(1);

    // Resolve escalation on completion
    await outboxService.recordEvent({
      eventType: 'task.completed',
      workspaceId: wsA,
      actorId: memberAId,
      resourceType: 'task',
      resourceId: t2Id,
      resourceVersion: 2,
      data: { taskId: t2Id, title: 'Escalating overdue task' },
    });
    await new Promise((r) => setTimeout(r, 150));

    const escResolved = await prisma.notificationEscalationState.findUniqueOrThrow({ where: { id: escActive[0].id } });
    expect(escResolved.status).toBe('RESOLVED');

    // Private Idea Isolation: non-author member in same workspace MUST NOT receive notifications for PRIVATE ideas
    const privIdea = await prisma.workspaceIdea.create({
      data: {
        workspaceId: wsA,
        authorId: ownerAId,
        title: 'Secret Merger Plan',
        visibility: 'PRIVATE',
      },
    });
    await ideaCoreService.notify(privIdea.id, [memberAId], ownerAId, {
      type: 'IDEA_SHARED',
      title: 'Secret Idea Update',
      body: 'Confidential',
    });
    const leakCount = await prisma.notification.count({
      where: { workspaceId: wsA, recipientUserId: memberAId, resourceId: privIdea.id },
    });
    expect(leakCount).toBe(0);
  });
});
