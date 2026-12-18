import { HttpStatus, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as crypto from 'crypto';
import * as express from 'express';
import helmet from 'helmet';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as request from 'supertest';
import { resolveHierarchyTestDbUrl } from '../fixtures/hierarchy-rbac.fixture';
import { isOriginExplicitlyAllowed, parseCorsAllowedOrigins } from '../../src/config/cors-policy.util';

jest.setTimeout(300000);

describe('Part 4 Security Hardening — Network, Realtime, MCP, Webhooks & WhatsApp Identity (PG HTTP E2E)', () => {
  const ALLOWED_ORIGIN = 'https://app.intellix.test';
  const EMAIL_SECRET = 'part4_email_wh_signing_secret_32_chars';
  const WA_SECRET = 'part4_wa_wh_signing_secret_32_chars_min';
  let dbUrl: string;
  let prisma: PrismaClient;
  let app: any;
  let httpServer: any;
  let port: number;
  let adminToken: string;
  let adminId: string;
  let wsAId: string;
  let wsBId: string;
  let userInId: string;
  let userUsId: string;

  const signEmail = (raw: string, ts: number, secret = EMAIL_SECRET) =>
    `sha256=${crypto.createHmac('sha256', secret).update(`${ts}.`).update(raw).digest('hex')}`;

  const signWa = (raw: string, secret = WA_SECRET) =>
    `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;

  beforeAll(async () => {
    dbUrl = resolveHierarchyTestDbUrl();
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`
      SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'
    `;
    if (tables.length > 0) {
      await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    }

    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: dbUrl,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      CORS_ALLOWED_ORIGINS: ALLOWED_ORIGIN,
      DEFAULT_TEST_OTP: '246810',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_ACCESS_TOKEN: '',
      INTELLIX_WEBHOOK_SIGNING_SECRET: WA_SECRET,
      INTELLIX_WEBHOOK_VERIFY_TOKEN: 'part4_verify_tok',
      EMAIL_WEBHOOK_SIGNING_SECRET: EMAIL_SECRET,
      EMAIL_API_URL: '',
      EMAIL_API_KEY: '',
    });

    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { totpAt } = await import('../../src/modules/auth/services/mfa.service');

    const quiet = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: quiet, error: process.env.E2E_LOG ? console.error : quiet, warn: quiet })
      .compile();

    app = mod.createNestApplication({ bodyParser: false });
    app.use(
      express.json({
        verify: (req: any, _res, buf) => {
          if (buf?.length) req.rawBody = Buffer.from(buf);
        },
      }),
    );
    app.use(cookieParser());
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: [`'self'`],
            scriptSrc: [`'self'`],
            styleSrc: [`'self'`],
            objectSrc: [`'none'`],
            baseUri: [`'self'`],
            frameAncestors: [`'none'`],
          },
        },
        crossOriginEmbedderPolicy: false,
      }),
    );
    app.enableCors({
      origin: (origin: string | undefined, cb: (err: Error | null, ok?: boolean) => void) => {
        if (!origin) return cb(null, true);
        const allowed = parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS, { throwOnInvalid: false });
        if (isOriginExplicitlyAllowed(origin, allowed)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');

    httpServer = app.getHttpServer();
    port = (httpServer.address() as AddressInfo).port;
    const limiter = app.get(RateLimiterService);

    const signup = async (phone: string, displayName: string, email: string, workspaceName?: string) => {
      limiter.memoryStore.clear();
      const challenge = await request(httpServer)
        .post('/api/v1/auth/send-otp')
        .send({ phoneNumber: phone });
      if (challenge.status >= 400) {
        throw new Error(`send-otp failed: ${challenge.status} ${JSON.stringify(challenge.body)}`);
      }
      limiter.memoryStore.clear();
      const verify = await request(httpServer)
        .post('/api/v1/auth/verify-otp')
        .send({
          challengeId: challenge.body.data.challengeId,
          otp: '246810',
        });
      if (verify.status >= 400) {
        throw new Error(`verify-otp failed: ${verify.status} ${JSON.stringify(verify.body)}`);
      }
      const token = verify.body.data.tokens.accessToken as string;
      const userId = verify.body.data.user.id as string;
      const onb = await request(httpServer)
        .post('/api/v1/users/me/onboarding')
        .set('Authorization', `Bearer ${token}`)
        .send({
          displayName,
          ...(workspaceName ? { workspaceName, workspaceType: 'BUSINESS' } : { skipWorkspaceCreation: true }),
        });
      if (onb.status >= 400) {
        throw new Error(`onboarding failed: ${onb.status} ${JSON.stringify(onb.body)}`);
      }
      await prisma.user.update({
        where: { id: userId },
        data: { email, emailVerifiedAt: new Date() },
      });
      let wsId = '';
      if (workspaceName) {
        const ctx = await request(httpServer)
          .get('/api/v1/me/context')
          .set('Authorization', `Bearer ${token}`);
        wsId = ctx.body.data.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id || '';
      }
      return { token, userId, wsId };
    };

    const ownerA = await signup('+14155550101', 'Part4 Owner A', 'p4ownera@example.test', 'Part4 Workspace A');
    adminToken = ownerA.token;
    adminId = ownerA.userId;
    wsAId = ownerA.wsId;

    const ownerRole = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
    await prisma.platformAdmin.create({
      data: { userId: adminId, roleId: ownerRole.id, isPrimaryOwner: true },
    });
    const totpSetup = await request(httpServer)
      .post('/api/v1/account/mfa/totp')
      .set('Authorization', `Bearer ${adminToken}`);
    await request(httpServer)
      .post('/api/v1/account/mfa/totp/confirm')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: totpAt(totpSetup.body.data.secret, Math.floor(Date.now() / 30000)) });

    const ownerB = await signup('+14155550102', 'Part4 Owner B', 'p4ownerb@example.test', 'Part4 Workspace B');
    wsBId = ownerB.wsId;

    // Two distinct verified users in different countries sharing the exact last 10 digits ("9876543210")
    userInId = (await signup('+919876543210', 'India User', 'in@example.test')).userId;
    userUsId = (await signup('+19876543210', 'US User', 'us@example.test')).userId;
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('SEC-10: enforces Helmet CSP, strict credentialed CORS, MCP origin fail-closed when empty, and Socket.IO origin/JWT rules', async () => {
    // 1. Helmet CSP has strict script-src 'self' (no https: or 'unsafe-inline')
    const health = await request(httpServer).get('/api/v1/health/live');
    expect(health.status).toBe(200);
    const csp = String(health.headers['content-security-policy'] || '');
    const scriptDirective = csp.split(';').find((s) => s.trim().startsWith('script-src ')) || '';
    expect(scriptDirective).toContain("'self'");
    expect(scriptDirective).not.toContain('https:');
    expect(scriptDirective).not.toContain('unsafe-inline');

    // 2. Credentialed HTTP CORS rejects unauthorized origin and permits configured origin
    const allowedCors = await request(httpServer)
      .get('/api/v1/health/live')
      .set('Origin', ALLOWED_ORIGIN);
    expect(allowedCors.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(allowedCors.headers['access-control-allow-credentials']).toBe('true');

    const badCors = await request(httpServer)
      .get('/api/v1/health/live')
      .set('Origin', 'https://evil.attacker.test');
    expect(badCors.status).toBe(200);
    expect(badCors.headers['access-control-allow-origin']).toBeUndefined();
    expect(badCors.headers['access-control-allow-credentials']).toBeUndefined();

    // 3. Socket.IO /realtime polling & WebSocket origin rejection
    const wsPollAllowed = await request(httpServer)
      .get('/socket.io/?EIO=4&transport=polling')
      .set('Origin', ALLOWED_ORIGIN);
    expect(wsPollAllowed.status).toBe(200);
    expect(wsPollAllowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);

    const wsPollRejected = await request(httpServer)
      .get('/socket.io/?EIO=4&transport=polling')
      .set('Origin', 'https://evil.attacker.test');
    expect(wsPollRejected.headers['access-control-allow-origin']).toBeUndefined();

    // Verify raw WebSocket upgrade with unauthorized Origin cannot remain connected
    const wsUpgradeRejected = await new Promise<boolean>((resolve) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/socket.io/?EIO=4&transport=websocket',
        method: 'GET',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version': '13',
          Origin: 'https://evil.attacker.test',
        },
      });
      req.on('upgrade', (_res, socket) => {
        // Server either rejects at upgrade or handleConnection immediately disconnects
        socket.once('close', () => resolve(true));
        setTimeout(() => {
          socket.destroy();
          resolve(false);
        }, 1000);
      });
      req.on('response', (res) => {
        res.resume();
        resolve((res.statusCode ?? 0) >= 400);
      });
      req.on('error', () => resolve(true));
      req.end();
    });
    expect(wsUpgradeRejected).toBe(true);

    // 4. MCP origin guard: empty CORS_ALLOWED_ORIGINS MUST still reject browser Origin (403) while keeping Bearer CLI client working
    const tokRes = await request(httpServer)
      .post(`/api/v1/workspaces/${wsAId}/integrations/mcp-server/tokens`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Part4 MCP Client', accessLevel: 'READ' })
      .expect(201);
    const mcpToken = tokRes.body.data.token as string;

    const prevCors = process.env.CORS_ALLOWED_ORIGINS;
    try {
      process.env.CORS_ALLOWED_ORIGINS = '';
      await request(httpServer)
        .post('/api/v1/mcp')
        .set('Authorization', `Bearer ${mcpToken}`)
        .set('Origin', ALLOWED_ORIGIN)
        .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
        .expect(HttpStatus.FORBIDDEN);

      // Non-browser client without Origin header succeeds even with empty CORS_ALLOWED_ORIGINS
      await request(httpServer)
        .post('/api/v1/mcp')
        .set('Authorization', `Bearer ${mcpToken}`)
        .send({
          jsonrpc: '2.0',
          id: 2,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cli', version: '1.0' } },
        })
        .expect(200);
    } finally {
      process.env.CORS_ALLOWED_ORIGINS = prevCors;
    }

    // With explicit CORS_ALLOWED_ORIGINS restored, rogue origin fails 403 while allowed origin passes
    await request(httpServer)
      .post('/api/v1/mcp')
      .set('Authorization', `Bearer ${mcpToken}`)
      .set('Origin', 'https://evil.attacker.test')
      .send({ jsonrpc: '2.0', id: 3, method: 'initialize', params: {} })
      .expect(HttpStatus.FORBIDDEN);

    await request(httpServer)
      .post('/api/v1/mcp')
      .set('Authorization', `Bearer ${mcpToken}`)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ jsonrpc: '2.0', id: 4, method: 'tools/list' })
      .expect(200);
  });

  it('SEC-08: blocks SSRF URLs when registering Web Push subscriptions or devices', async () => {
    for (const badUrl of [
      'http://fcm.googleapis.com/fcm/send/1',
      'https://127.0.0.1/push-sub',
      'https://169.254.169.254/latest/meta-data',
      'https://metadata.google.internal/computeMetadata/v1/',
    ]) {
      await request(httpServer)
        .post('/api/v1/push/subscriptions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          endpoint: badUrl,
          p256dh: Buffer.alloc(65, 1).toString('base64url'),
          auth: Buffer.alloc(16, 2).toString('base64url'),
          platform: 'WEB',
        })
        .expect(HttpStatus.BAD_REQUEST);

      await request(httpServer)
        .post('/api/v1/notifications/devices')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          platform: 'WEB',
          providerType: 'WEB_PUSH',
          token: badUrl,
          endpoint: badUrl,
          p256dh: Buffer.alloc(65, 1).toString('base64url'),
          authSecret: Buffer.alloc(16, 2).toString('base64url'),
        })
        .expect(HttpStatus.BAD_REQUEST);
    }
  });

  it('SEC-11 & Billing Idempotency: authenticates email webhooks via rawBody HMAC, enforces replay window, deduplicates retries, blocks cross-workspace tampering and preserves wallet/usage', async () => {
    const d1 = await prisma.notificationDelivery.create({
      data: {
        workspaceId: wsAId,
        userId: adminId,
        eventKey: 'task.assigned',
        idempotencyKey: 'p4-email-deliv-1',
        channel: 'EMAIL',
        providerKey: 'SMTP_PRIMARY',
        providerMessageId: 'msg-p4-email-001',
        recipientMasked: 'p4***@example.test',
        status: 'ACCEPTED',
        sentAt: new Date(),
      },
    });

    const walletCountBefore = await prisma.walletTransaction.count();
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Unsigned request rejected (403)
    await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ eventId: 'ev-unsigned', event: 'DELIVERED', messageId: d1.providerMessageId }))
      .expect(HttpStatus.FORBIDDEN);

    // 2. Expired timestamp rejected (403)
    const staleTs = nowSec - 600;
    const staleRaw = JSON.stringify({ eventId: 'ev-stale', event: 'DELIVERED', messageId: d1.providerMessageId });
    await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .set('x-email-timestamp', String(staleTs))
      .set('x-email-signature', signEmail(staleRaw, staleTs))
      .send(staleRaw)
      .expect(HttpStatus.FORBIDDEN);

    // 3. Cross-workspace spoofed workspaceId rejected without mutating delivery or usage
    const crossWsRaw = JSON.stringify({
      eventId: 'ev-cross-ws',
      event: 'BOUNCE',
      messageId: d1.providerMessageId,
      workspaceId: wsBId,
    });
    const crossRes = await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .set('x-email-timestamp', String(nowSec))
      .set('x-email-signature', signEmail(crossWsRaw, nowSec))
      .send(crossWsRaw)
      .expect(200);
    expect(crossRes.body.data.rejected).toBe(1);
    const unchanged = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d1.id } });
    expect(unchanged.status).toBe('ACCEPTED');

    // 4. Valid signed DELIVERED transitions delivery & increments deliveredCount once
    const okRaw = JSON.stringify({
      eventId: 'ev-ok-1',
      event: 'DELIVERED',
      messageId: d1.providerMessageId,
      workspaceId: wsAId,
    });
    const okRes = await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .set('x-email-timestamp', String(nowSec))
      .set('x-email-signature', signEmail(okRaw, nowSec))
      .send(okRaw)
      .expect(200);
    expect(okRes.body.data).toMatchObject({ ok: true, processed: 1, duplicates: 0, rejected: 0 });

    // 5. Duplicate replay & out-of-order stale BOUNCE cannot double-count usage or alter DELIVERED
    const dupRes = await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .set('x-email-timestamp', String(nowSec))
      .set('x-email-signature', signEmail(okRaw, nowSec))
      .send(okRaw)
      .expect(200);
    expect(dupRes.body.data.duplicates).toBe(1);

    const lateBounceRaw = JSON.stringify({
      eventId: 'ev-late-bounce',
      event: 'BOUNCED',
      messageId: d1.providerMessageId,
    });
    await request(httpServer)
      .post('/api/v1/webhooks/notifications/email')
      .set('content-type', 'application/json')
      .set('x-email-timestamp', String(nowSec))
      .set('x-email-signature', signEmail(lateBounceRaw, nowSec))
      .send(lateBounceRaw)
      .expect(200);

    const finalDeliv = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d1.id } });
    expect(finalDeliv.status).toBe('DELIVERED');

    const usageDaily = await prisma.notificationUsage.findFirstOrThrow({
      where: { scopeKey: wsAId, periodType: 'DAILY', channel: 'EMAIL' },
    });
    expect(usageDaily.deliveredCount).toBe(1);
    expect(usageDaily.failedCount).toBe(0);
    expect(await prisma.walletTransaction.count()).toBe(walletCountBefore);

    // 6. Super Admin webhook audit endpoint shows both verified and rejected events without exposing secrets
    const logsRes = await request(httpServer)
      .get('/api/v1/platform/notifications/webhooks?channel=EMAIL')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(logsRes.body)).not.toContain(EMAIL_SECRET);
    const dbLogs = await prisma.notificationWebhookEvent.findMany({ where: { channel: 'EMAIL' } });
    expect(dbLogs.some((e) => !e.signatureValid && e.processingStatus === 'REJECTED')).toBe(true);
    expect(dbLogs.some((e) => e.signatureValid && e.processingStatus === 'PROCESSED')).toBe(true);
    expect(dbLogs.some((e) => e.processingStatus === 'IGNORED_OUT_OF_ORDER')).toBe(true);
  });

  it('SEC-12: resolves international WhatsApp STOP/START strictly via canonical E.164 without cross-country suffix collisions', async () => {
    const waPayload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ id: 'wamid.p4.us.stop', from: '19876543210', text: { body: 'STOP' } }],
              },
            },
          ],
        },
      ],
    });

    await request(httpServer)
      .post('/api/v1/webhooks/notifications/whatsapp')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', signWa(waPayload))
      .send(waPayload)
      .expect(200);

    const usConsent = await prisma.notificationConsent.findFirst({
      where: { userId: userUsId, channel: 'WHATSAPP', status: 'OPTED_OUT' },
    });
    const inConsent = await prisma.notificationConsent.findFirst({
      where: { userId: userInId, channel: 'WHATSAPP', status: 'OPTED_OUT' },
    });
    expect(usConsent).not.toBeNull();
    expect(inConsent).toBeNull();
  });
});
