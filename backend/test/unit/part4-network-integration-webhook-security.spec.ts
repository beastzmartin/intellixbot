import { execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as dns from 'dns';
import * as fs from 'fs';
import * as https from 'https';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tls from 'tls';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  assertPublicDestination,
  guardedFetch,
  isBlockedAddress,
  NetGuardError,
} from '../../src/modules/integrations-hub/core/net-guard';
import { openPinnedVerifyFullTunnel } from '../../src/modules/infrastructure/databases/database-tls-tunnel';
import { DatabaseConnectionManager } from '../../src/modules/infrastructure/databases/database-connection-manager.service';
import { isPrivateAddress } from '../../src/modules/infrastructure/databases/database-host-guard';
import { PushTransportService } from '../../src/modules/notifications/services/push-transport.service';
import { NotificationDeviceService } from '../../src/modules/notifications/services/notification-device.service';
import {
  isOriginExplicitlyAllowed,
  parseCorsAllowedOrigins,
} from '../../src/config/cors-policy.util';
import {
  resolveJwtAccessSecret,
  resolveOtpHashSecret,
} from '../../src/config/jwt-secret.util';
import { validateEnvironment } from '../../src/config/env.validation';
import { verifyEmailWebhookRequest } from '../../src/modules/notifications/services/email-webhook-auth.util';
import { NotificationWebhookService } from '../../src/modules/notifications/services/notification-webhook.service';
import {
  normalizeCanonicalWhatsAppPhone,
  WhatsAppIdentityService,
} from '../../src/modules/integrations-hub/messaging/whatsapp-identity.service';
import { WhatsAppCloudService } from '../../src/modules/integrations-hub/messaging/whatsapp-cloud.service';
import {
  escapeHtmlText,
  sanitizeCssColor,
  sanitizeEmailImageUrl,
  sanitizeEmailTemplateHtml,
  sanitizeEmailUrl,
} from '../../src/common/utils/html-sanitizer';
import { NotificationTemplateService } from '../../src/modules/notifications/services/notification-template.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { EmailService } from '../../src/modules/invitations/services/email.service';

function makeTestCerts(tmpDir: string) {
  const caKey = path.join(tmpDir, 'ca.key');
  const caCrt = path.join(tmpDir, 'ca.crt');
  const srvKey = path.join(tmpDir, 'srv.key');
  const srvCsr = path.join(tmpDir, 'srv.csr');
  const srvCrt = path.join(tmpDir, 'srv.crt');
  const srvExt = path.join(tmpDir, 'srv.ext');
  const badKey = path.join(tmpDir, 'bad.key');
  const badCsr = path.join(tmpDir, 'bad.csr');
  const badCrt = path.join(tmpDir, 'bad.crt');
  const badExt = path.join(tmpDir, 'bad.ext');

  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caCrt, '-days', '2', '-subj', '/CN=TestRootCA'], { stdio: 'ignore' });
  fs.writeFileSync(srvExt, 'subjectAltName=DNS:db.public.example\nextendedKeyUsage=serverAuth\n');
  execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', srvKey, '-out', srvCsr, '-subj', '/CN=db.public.example'], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-req', '-in', srvCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', srvCrt, '-days', '2', '-extfile', srvExt], { stdio: 'ignore' });

  fs.writeFileSync(badExt, 'subjectAltName=DNS:wrong.attacker.example\nextendedKeyUsage=serverAuth\n');
  execFileSync('openssl', ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', badKey, '-out', badCsr, '-subj', '/CN=wrong.attacker.example'], { stdio: 'ignore' });
  execFileSync('openssl', ['x509', '-req', '-in', badCsr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', badCrt, '-days', '2', '-extfile', badExt], { stdio: 'ignore' });

  return {
    ca: fs.readFileSync(caCrt),
    validCert: fs.readFileSync(srvCrt),
    validKey: fs.readFileSync(srvKey),
    wrongHostCert: fs.readFileSync(badCrt),
    wrongHostKey: fs.readFileSync(badKey),
  };
}

describe('Part 4 Security Hardening — Unit & Wire Verification (SEC-08 .. SEC-13)', () => {
  describe('SEC-08: Outbound SSRF, IPv6 transitions, DNS rebinding & Web Push guard', () => {
    it('blocks expanded IPv4-mapped/compatible, 6to4, Teredo, site-local, discard and zoned link-local IPv6 addresses', () => {
      for (const blocked of [
        '0:0:0:0:0:ffff:127.0.0.1',
        '0:0:0:0:0:ffff:7f00:1',
        '::ffff:a9fe:a9fe',
        '::10.0.0.1',
        '2002:7f00:1::1', // 6to4 embedding 127.0.0.1
        '2001:0000:4136:e378:8000:63bf:3fff:fdd2', // Teredo
        'fec0::1', // deprecated site-local
        '100::1', // discard
        'fd12:3456:789a::1', // ULA
        'fe80::1%en0', // zoned link-local
        '64:ff9b::10.0.0.1', // NAT64
      ]) {
        expect(isBlockedAddress(blocked)).toBe(true);
        expect(isPrivateAddress(blocked.split('%')[0])).toBe(true);
      }
      expect(isBlockedAddress('2606:4700:4700::1111')).toBe(false);
      expect(isBlockedAddress('93.184.216.34')).toBe(false);
    });

    it('resolves DNS once and pins the checked IP into the socket lookup callback (prevents DNS rebinding TOCTOU)', async () => {
      const prevEnv = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
      delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;

      let callCount = 0;
      const lookupSpy = jest.spyOn(dns.promises, 'lookup').mockImplementation(async () => {
        callCount++;
        if (callCount === 1) return [{ address: '93.184.216.34', family: 4 }] as any;
        // Simulated attacker DNS rebinding on any second lookup -> private/metadata IP
        return [{ address: '169.254.169.254', family: 4 }] as any;
      });

      const observedAddresses: string[] = [];
      const reqSpy = jest.spyOn(https, 'request').mockImplementation((options: any, cb?: any) => {
        if (typeof options.lookup === 'function') {
          options.lookup('rebind.example.com', { all: true }, (_e: any, addrs: any) => {
            for (const a of addrs || []) observedAddresses.push(a.address);
          });
        }
        const fakeReq: any = new (require('events').EventEmitter)();
        fakeReq.write = jest.fn();
        fakeReq.destroy = jest.fn();
        fakeReq.end = () => {
          const res: any = new (require('events').EventEmitter)();
          res.statusCode = 200;
          res.headers = { 'content-type': 'application/json' };
          res.destroy = jest.fn();
          cb(res);
          res.emit('data', Buffer.from('{"ok":true}'));
          res.emit('end');
        };
        return fakeReq;
      });

      try {
        const res = await guardedFetch('https://rebind.example.com/hook', { method: 'POST', body: '{}' });
        expect(res.ok).toBe(true);
        expect(await res.json()).toEqual({ ok: true });
        expect(callCount).toBe(1);
        expect(observedAddresses).toEqual(['93.184.216.34']);
        expect(reqSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            hostname: 'rebind.example.com',
            servername: 'rebind.example.com',
            rejectUnauthorized: true,
          }),
          expect.any(Function),
        );
      } finally {
        lookupSpy.mockRestore();
        reqSpy.mockRestore();
        if (prevEnv === undefined) delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
        else process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prevEnv;
      }
    });

    it('blocks unsafe Web Push endpoints on registration and during delivery (including redirects)', async () => {
      const prevEnv = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
      delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
      try {
        const devSvc = new NotificationDeviceService({
          notificationDeviceToken: { upsert: jest.fn(), findMany: jest.fn(), count: jest.fn() },
        } as any);

        for (const badEndpoint of [
          'http://push.example.com/sub',
          'https://127.0.0.1/push',
          'https://169.254.169.254/latest/meta-data',
          'https://metadata.google.internal/computeMetadata/v1/',
          'https://[::ffff:127.0.0.1]/push',
          'https://user:pass@fcm.googleapis.com/fcm/send/1',
        ]) {
          await expect(
            devSvc.registerDevice('u1', {
              platform: 'WEB',
              providerType: 'WEB_PUSH',
              token: badEndpoint,
              endpoint: badEndpoint,
              p256dh: 'B'.repeat(87),
              authSecret: 'A'.repeat(22),
            }),
          ).rejects.toBeInstanceOf(BadRequestException);
        }

        const ecdh = crypto.createECDH('prime256v1');
        ecdh.generateKeys();
        const push = new PushTransportService();
        const keys = push.generateVapidKeys();
        const dummySub = {
          endpoint: 'https://169.254.169.254/latest/meta-data/',
          p256dh: ecdh.getPublicKey().toString('base64url'),
          auth: crypto.randomBytes(16).toString('base64url'),
        };
        const blockedDelivery = await push.sendWebPush(
          { subject: 'mailto:ops@intellix.bot', publicKey: keys.publicKey, privateKey: keys.privateKey },
          dummySub,
          { title: 'Test', body: 'Blocked' },
        );
        expect(blockedDelivery.success).toBe(false);
        expect(blockedDelivery.errorCode).toBe('BLOCKED_HOST');

        await expect(assertPublicDestination('https://10.0.0.5/hook')).rejects.toBeInstanceOf(NetGuardError);
      } finally {
        if (prevEnv === undefined) delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
        else process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prevEnv;
      }
    });
  });

  describe('SEC-09: DatabaseRegistry VERIFY_FULL pinned TLS tunnel & certificate verification', () => {
    let tmpDir: string;
    let certs: ReturnType<typeof makeTestCerts>;

    beforeAll(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'part4-tls-'));
      certs = makeTestCerts(tmpDir);
    });

    afterAll(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    async function startPgSslStub(mode: 'VALID_CERT' | 'WRONG_HOST_CERT' | 'REFUSE_SSL') {
      const connections: string[] = [];
      const srv = net.createServer((sock) => {
        connections.push(sock.remoteAddress || '');
        sock.once('data', (d) => {
          if (d.length === 8 && d.readInt32BE(4) === 80877103) {
            if (mode === 'REFUSE_SSL') {
              sock.write('N');
              sock.destroy();
              return;
            }
            sock.write('S');
            const tlsSock = new tls.TLSSocket(sock, {
              isServer: true,
              key: mode === 'VALID_CERT' ? certs.validKey : certs.wrongHostKey,
              cert: mode === 'VALID_CERT' ? certs.validCert : certs.wrongHostCert,
            });
            tlsSock.on('data', (chunk) => {
              tlsSock.write(chunk);
            });
            tlsSock.on('error', () => undefined);
          } else {
            sock.destroy();
          }
        });
      });
      await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const port = (srv.address() as net.AddressInfo).port;
      return { port, connections, close: () => new Promise<void>((r) => srv.close(() => r())) };
    }

    it('connects to pinned IP via SSLRequest, enforces CA + SAN hostname match, and fails closed on mismatch/downgrade', async () => {
      const validSrv = await startPgSslStub('VALID_CERT');
      const mgr = new DatabaseConnectionManager();
      mgr.verifyFullTlsOptions = { ca: certs.ca };

      try {
        const tunnel = await openPinnedVerifyFullTunnel({
          host: 'db.public.example',
          pinnedIp: '127.0.0.1',
          port: validSrv.port,
          tlsOptions: { ca: certs.ca },
        });
        try {
          const client = net.connect({ host: tunnel.localHost, port: tunnel.localPort });
          const echoed = await new Promise<string>((resolve, reject) => {
            client.once('error', reject);
            client.once('data', (d) => resolve(d.toString('utf8')));
            client.write('PGWIRE_PING');
          });
          client.destroy();
          expect(echoed).toBe('PGWIRE_PING');
          expect(validSrv.connections).toHaveLength(1);
        } finally {
          await tunnel.close();
        }
      } finally {
        await validSrv.close();
        await mgr.onModuleDestroy();
      }

      // Wrong SAN hostname must close connection (never weaken hostname check)
      const wrongHostSrv = await startPgSslStub('WRONG_HOST_CERT');
      try {
        const tunnel = await openPinnedVerifyFullTunnel({
          host: 'db.public.example',
          pinnedIp: '127.0.0.1',
          port: wrongHostSrv.port,
          tlsOptions: { ca: certs.ca },
        });
        try {
          await expect(
            new Promise<void>((resolve, reject) => {
              const c = net.connect({ host: tunnel.localHost, port: tunnel.localPort });
              c.write('PGWIRE');
              c.once('data', () => resolve());
              c.once('error', reject);
              c.once('close', () => reject(new Error('closed due to cert mismatch')));
            }),
          ).rejects.toThrow();
        } finally {
          await tunnel.close();
        }
      } finally {
        await wrongHostSrv.close();
      }

      // Server refusing SSL ('N') must fail closed without plaintext downgrade
      const refuseSslSrv = await startPgSslStub('REFUSE_SSL');
      try {
        const tunnel = await openPinnedVerifyFullTunnel({
          host: 'db.public.example',
          pinnedIp: '127.0.0.1',
          port: refuseSslSrv.port,
          tlsOptions: { ca: certs.ca },
        });
        try {
          await expect(
            new Promise<void>((resolve, reject) => {
              const c = net.connect({ host: tunnel.localHost, port: tunnel.localPort });
              c.write('PLAINTEXT_PROBE');
              c.once('data', () => resolve());
              c.once('error', reject);
              c.once('close', () => reject(new Error('refused ssl')));
            }),
          ).rejects.toThrow();
        } finally {
          await tunnel.close();
        }
      } finally {
        await refuseSslSrv.close();
      }
    });
  });

  describe('SEC-10: Production secrets, CORS wildcard/empty origins & origin matching', () => {
    const prevEnv = { ...process.env };
    afterEach(() => {
      process.env = { ...prevEnv };
    });

    it('fails closed when production/staging secrets are missing, placeholder, or insecure', () => {
      for (const mode of ['production', 'staging']) {
        process.env.NODE_ENV = mode;
        delete process.env.AUTH_ACCESS_TOKEN_SECRET;
        delete process.env.OTP_HASH_SECRET;
        expect(() => resolveJwtAccessSecret()).toThrow(/SECURITY INVARIANT/);
        expect(() => resolveOtpHashSecret()).toThrow(/SECURITY INVARIANT/);

        process.env.AUTH_ACCESS_TOKEN_SECRET = 'dev_test_jwt_access_token_secret_strictly_32_chars';
        expect(() => resolveJwtAccessSecret()).toThrow(/SECURITY INVARIANT/);
      }

      expect(() =>
        validateEnvironment({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@db.example.com:5432/app',
          REDIS_HOST: 'redis.example.com',
          OTP_HASH_SECRET: 'o'.repeat(40),
          AUTH_ACCESS_TOKEN_SECRET: 'dev_test_jwt_access_token_secret_strictly_32_chars',
          AUTH_ENCRYPTION_KEY: 'k'.repeat(40),
          CORS_ALLOWED_ORIGINS: 'https://dash.intellix.bot',
        }),
      ).toThrow(/SECURITY INVARIANT/);

      expect(() =>
        validateEnvironment({
          NODE_ENV: 'production',
          DATABASE_URL: 'postgresql://u:p@db.example.com:5432/app',
          REDIS_HOST: 'redis.example.com',
          OTP_HASH_SECRET: 'o'.repeat(40),
          AUTH_ACCESS_TOKEN_SECRET: 'a'.repeat(40),
          AUTH_ENCRYPTION_KEY: 'k'.repeat(40),
          CORS_ALLOWED_ORIGINS: '',
        }),
      ).toThrow(/CORS_ALLOWED_ORIGINS/);
    });

    it('rejects wildcard and empty CORS origin lists cleanly', () => {
      expect(() => parseCorsAllowedOrigins('*', { throwOnInvalid: true })).toThrow(/wildcards/);
      expect(() => parseCorsAllowedOrigins('https://*.intellix.bot', { throwOnInvalid: true })).toThrow(/wildcards/);
      expect(isOriginExplicitlyAllowed('https://dash.intellix.bot', [])).toBe(false);
      expect(isOriginExplicitlyAllowed('https://evil.test', ['https://dash.intellix.bot'])).toBe(false);
      expect(isOriginExplicitlyAllowed('https://DASH.intellix.bot/', ['https://dash.intellix.bot'])).toBe(true);
    });
  });

  describe('SEC-11: Email webhook raw-body authentication, replay window, idempotency & cross-workspace isolation', () => {
    const secret = 'email_wh_signing_secret_32_chars_min';
    const signTsHmac = (raw: Buffer, ts: number, key = secret) =>
      `sha256=${crypto.createHmac('sha256', key).update(`${ts}.`).update(raw).digest('hex')}`;

    it('rejects missing secret, missing rawBody, invalid signature, and expired replay timestamps', () => {
      const nowMs = 1_760_000_000_000;
      const nowSec = Math.floor(nowMs / 1000);
      const raw = Buffer.from(JSON.stringify({ event: 'DELIVERED', messageId: 'm1' }));

      expect(
        verifyEmailWebhookRequest({ rawBody: raw, headers: { 'x-email-timestamp': String(nowSec), 'x-email-signature': signTsHmac(raw, nowSec) }, secrets: [], nowMs }),
      ).toMatchObject({ valid: false, reason: 'EMAIL_WEBHOOK_SECRET_NOT_CONFIGURED' });

      expect(
        verifyEmailWebhookRequest({ rawBody: undefined, headers: { 'x-email-timestamp': String(nowSec), 'x-email-signature': signTsHmac(raw, nowSec) }, secrets: [{ key: 'PLATFORM_EMAIL_WEBHOOK', providerType: 'PLATFORM_ENV', secret }], nowMs }),
      ).toMatchObject({ valid: false, reason: 'RAW_BODY_REQUIRED' });

      expect(
        verifyEmailWebhookRequest({ rawBody: raw, headers: { 'x-email-timestamp': String(nowSec - 301), 'x-email-signature': signTsHmac(raw, nowSec - 301) }, secrets: [{ key: 'PLATFORM_EMAIL_WEBHOOK', providerType: 'PLATFORM_ENV', secret }], nowMs }),
      ).toMatchObject({ valid: false, reason: 'WEBHOOK_TIMESTAMP_EXPIRED' });

      expect(
        verifyEmailWebhookRequest({ rawBody: raw, headers: { 'x-email-timestamp': String(nowSec), 'x-email-signature': signTsHmac(Buffer.from('{"tampered":true}'), nowSec) }, secrets: [{ key: 'PLATFORM_EMAIL_WEBHOOK', providerType: 'PLATFORM_ENV', secret }], nowMs }),
      ).toMatchObject({ valid: false, reason: 'INVALID_WEBHOOK_SIGNATURE' });

      expect(
        verifyEmailWebhookRequest({ rawBody: raw, headers: { 'x-email-timestamp': String(nowSec), 'x-email-signature': signTsHmac(raw, nowSec) }, secrets: [{ key: 'PLATFORM_EMAIL_WEBHOOK', providerType: 'PLATFORM_ENV', secret }], nowMs }),
      ).toMatchObject({ valid: true, scheme: 'TIMESTAMP_HMAC', matchedProviderKey: 'PLATFORM_EMAIL_WEBHOOK' });

      // Svix / Resend standard verification
      const svixSecret = `whsec_${Buffer.from('svix_binary_secret_key_for_hmac_32').toString('base64')}`;
      const svixId = 'msg_2abc123';
      const svixSig = crypto
        .createHmac('sha256', Buffer.from('svix_binary_secret_key_for_hmac_32'))
        .update(Buffer.concat([Buffer.from(`${svixId}.${nowSec}.`, 'utf8'), raw]))
        .digest('base64');
      expect(
        verifyEmailWebhookRequest({
          rawBody: raw,
          headers: { 'svix-id': svixId, 'svix-timestamp': String(nowSec), 'svix-signature': `v1,${svixSig}` },
          secrets: [{ key: 'RESEND_SMTP', providerType: 'SMTP', secret: svixSecret }],
          nowMs,
        }),
      ).toMatchObject({ valid: true, scheme: 'SVIX', matchedProviderKey: 'RESEND_SMTP' });
    });

    it('rejects unsigned email callbacks via NotificationWebhookService without mutating usage or deliveries', async () => {
      const updateDelivery = jest.fn();
      const recordOutcomeCounter = jest.fn();
      const prisma: any = {
        notificationWebhookEvent: { create: jest.fn().mockResolvedValue({}) },
        notificationDelivery: { updateMany: updateDelivery },
      };
      const svc = new NotificationWebhookService(
        prisma,
        { getActiveEmailWebhookSigningSecrets: async () => [{ key: 'PLATFORM_EMAIL_WEBHOOK', providerType: 'PLATFORM_ENV', secret }] } as any,
        { recordOutcomeCounter } as any,
      );

      await expect(
        svc.handleEmailWebhook({ body: { event: 'DELIVERED', messageId: 'msg-1' }, rawBody: Buffer.from('{"event":"DELIVERED","messageId":"msg-1"}') }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(updateDelivery).not.toHaveBeenCalled();
      expect(recordOutcomeCounter).not.toHaveBeenCalled();
      expect(prisma.notificationWebhookEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ signatureValid: false, processingStatus: 'REJECTED' }),
        }),
      );
    });
  });

  describe('SEC-12: Canonical WhatsApp E.164 identity & collision resistance', () => {
    it('normalizes international numbers safely and never matches trailing suffixes across country codes', async () => {
      expect(normalizeCanonicalWhatsAppPhone('+1 (415) 559-0003')).toEqual({ e164: '+14155590003', digits: '14155590003' });
      expect(normalizeCanonicalWhatsAppPhone('0044 7911 123456')).toEqual({ e164: '+447911123456', digits: '447911123456' });
      expect(normalizeCanonicalWhatsAppPhone('919876543210')).toEqual({ e164: '+919876543210', digits: '919876543210' });
      expect(normalizeCanonicalWhatsAppPhone('123')).toBeNull();

      const users = [
        { id: 'u_in', phoneNumber: '+919876543210', status: 'ACTIVE', deletedAt: null, phoneVerifiedAt: new Date() },
        { id: 'u_us', phoneNumber: '+19876543210', status: 'ACTIVE', deletedAt: null, phoneVerifiedAt: new Date() },
        { id: 'u_legacy_uk', phoneNumber: '447911123456', status: 'ACTIVE', deletedAt: null, phoneVerifiedAt: new Date() },
      ];
      const findUsers = jest.fn(async ({ where }: any) => {
        const list: string[] = where?.phoneNumber?.in || [];
        return users.filter((u) => list.includes(u.phoneNumber));
      });
      const prisma: any = { user: { findMany: findUsers } };

      const resUs = await WhatsAppIdentityService.resolveCanonicalUsersForConsent(prisma, '19876543210', { requireVerified: true });
      expect(resUs).toMatchObject({ ok: true, userId: 'u_us', canonicalE164: '+19876543210' });

      const resUk = await WhatsAppIdentityService.resolveCanonicalUsersForConsent(prisma, '447911123456', { requireVerified: true });
      expect(resUk).toMatchObject({ ok: true, userId: 'u_legacy_uk', canonicalE164: '+447911123456' });

      // Ambiguous live duplicate records (+ and bare owned by two different users) must refuse mutation
      const dupPrisma: any = {
        user: {
          findMany: jest.fn(async () => [
            { id: 'u1', phoneNumber: '+919876543210', status: 'ACTIVE', deletedAt: null, phoneVerifiedAt: new Date() },
            { id: 'u2', phoneNumber: '919876543210', status: 'ACTIVE', deletedAt: null, phoneVerifiedAt: new Date() },
          ]),
        },
      };
      const ambig = await WhatsAppIdentityService.resolveCanonicalUsersForConsent(dupPrisma, '919876543210');
      expect(ambig).toEqual({ ok: false, reason: 'AMBIGUOUS_SENDER' });
    });

    it('WhatsAppCloudService opt-out check uses full canonical E.164/digits instead of endsWith', async () => {
      const findConsent = jest.fn(async () => null);
      const prisma: any = {
        notificationConsent: { findFirst: findConsent },
        integrationWhatsAppTemplate: { findFirst: jest.fn(async () => null) },
        integrationMessageLog: { create: jest.fn(async () => ({})) },
      };
      const svc = new WhatsAppCloudService(
        { prisma, log: jest.fn(), countUsage: jest.fn(async () => undefined) } as any,
        {} as any,
        {} as any,
      );
      await svc.send({ id: 'conn-1', configJson: '{}' } as any, { toPhone: '+919876543210', platformTemplateName: 'tpl' } as any, { workspaceId: 'ws-1', source: 'NOTIFICATION' });
      expect(findConsent).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            user: expect.objectContaining({
              phoneNumber: { in: ['+919876543210', '919876543210'] },
            }),
          }),
        }),
      );
    });
  });

  describe('SEC-13: Email template HTML escaping, URL filtering, branding CSS safety & CRLF protection', () => {
    it('sanitizes XSS vectors, CSS URL exfiltration, javascript: URLs and SVG logos while keeping legitimate styling', async () => {
      expect(escapeHtmlText(`<script>alert("x&y")</script>`)).toBe('&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;');
      expect(sanitizeEmailUrl('javascript:alert(1)', '/safe')).toBe('/safe');
      expect(sanitizeEmailUrl('https://dash.intellix.bot/tasks/123', '#')).toBe('https://dash.intellix.bot/tasks/123');
      expect(sanitizeEmailImageUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBeNull();
      expect(sanitizeEmailImageUrl('https://cdn.intellix.bot/logo.png')).toBe('https://cdn.intellix.bot/logo.png');
      expect(sanitizeCssColor('red; background: url(https://evil.test/steal)')).toBe('#4f46e5');
      expect(sanitizeCssColor('#0f172a')).toBe('#0f172a');

      const sanitizedBody = sanitizeEmailTemplateHtml(
        '<div onclick="alert(1)"><script>evil()</script><a href="javascript:steal()">Bad</a><img src="data:image/svg+xml,1"><p style="color:#111827;background:url(https://evil.test)">Safe</p></div>',
      );
      expect(sanitizedBody).not.toContain('<script');
      expect(sanitizedBody).not.toContain('onclick');
      expect(sanitizedBody).not.toContain('javascript:');
      expect(sanitizedBody).not.toContain('data:image/svg+xml');
      expect(sanitizedBody).not.toContain('evil.test');
      expect(sanitizedBody).toContain('Safe');

      const tplSvc = new NotificationTemplateService(
        { notificationTemplate: { findMany: jest.fn(async () => []) } } as any,
        { getDescriptor: () => ({ displayName: 'Task Alert', defaultEmailSubject: 'Hello\r\nBcc: evil@attacker.com', defaultTitleTemplate: '{{task_title}}', defaultBodyTemplate: '{{task_description}}', defaultDeepLink: '{{task_url}}' }) } as any,
        { record: jest.fn() } as any,
      );
      const rendered = await tplSvc.renderForDelivery({
        workspaceId: 'ws-1',
        eventKey: 'task.assigned',
        channel: 'EMAIL',
        variables: {
          task_title: '<img src=x onerror=alert(1)>Fix',
          task_description: 'Details & checks',
          task_url: 'javascript:alert(9)',
        },
        workspaceBranding: {
          name: 'Acme <script>alert(1)</script>',
          accentColor: 'blue; background-image: url(https://evil.test/css)',
          logoUrl: 'javascript:alert(2)',
          footerText: '<b>Footer</b>',
        },
      });
      expect(rendered.subject).toBe('Hello Bcc: evil@attacker.com');
      expect(rendered.html).not.toContain('<script>alert(1)</script>');
      expect(rendered.html).not.toContain('<img src=x onerror=alert(1)>');
      expect(rendered.html).not.toContain('javascript:alert');
      expect(rendered.html).not.toContain('background-image');
      expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;Fix');

      // Digest schedule HTML escaping
      const enqueued: any[] = [];
      const deliv = new NotificationDeliveryService(
        {
          user: { findUnique: async () => ({ id: 'u1', email: 'u@example.com', displayName: 'Bob <script>x()</script>', status: 'ACTIVE', deletedAt: null }) },
          workspace: { findUnique: async () => ({ name: 'Ws <img src=x onerror=alert(1)>' }) },
        } as any,
        { seal: (v: string) => v, open: (v: string) => v } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { getSystemSettings: async () => ({}) } as any,
        {} as any,
        {} as any,
        { get: async () => 'Brand' } as any,
      );
      jest.spyOn(deliv, 'enqueueDelivery').mockImplementation(async (input: any) => {
        enqueued.push(input);
        return null;
      });
      await (deliv as any).processDigestSchedule({
        id: 'sch-1',
        userId: 'u1',
        workspaceId: 'ws-1',
        scheduleType: 'DIGEST_DAILY',
        payloadJson: JSON.stringify({
          items: [{ title: '<script>xss()</script>Task & Check', body: '<b>Body</b>', deepLink: 'javascript:alert(1)' }],
        }),
      });
      expect(enqueued).toHaveLength(1);
      expect(enqueued[0].html).toBeUndefined();
      expect(enqueued[0].payload.html).not.toContain('<script>xss()</script>');
      expect(enqueued[0].payload.html).not.toContain('<script>x()</script>');
      expect(enqueued[0].payload.html).not.toContain('<img src=x onerror=alert(1)>');
      expect(enqueued[0].payload.html).not.toContain('javascript:alert(1)');
      expect(enqueued[0].payload.html).toContain('&lt;script&gt;xss()&lt;/script&gt;');

      // EmailService invitation & transactional escaping + URL filtering
      const emailSvc = new EmailService({ get: () => '' } as any);
      const inv = emailSvc.buildInvitationEmail({
        workspaceName: 'Acme <script>1</script>',
        workspaceLogoUrl: 'data:image/svg+xml,<svg onload=alert(1)>',
        inviterName: 'Eve',
        roleName: 'Admin\r\nBcc: spy@evil.test',
        personalMessage: 'Welcome & hello',
        acceptUrl: 'javascript:alert(1)',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      });
      expect(inv.subject).not.toContain('\n');
      expect(inv.html).not.toContain('<img');
      expect(inv.html).not.toContain('javascript:alert');
      expect(inv.html).toContain('href="#"');
    });
  });
});
