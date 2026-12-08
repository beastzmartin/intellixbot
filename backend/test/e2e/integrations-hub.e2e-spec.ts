/**
 * Integrations Hub over HTTP on a REAL PostgreSQL test database (never the development one).
 *
 * External services are replaced by local stand-ins that speak their real protocols: a Google OAuth/Calendar
 * HTTP server, a Meta Graph API server, an SMTP server over TLS, and Intellix.Bot's own MCP server reached by
 * the MCP client over HTTP. Real Google, Meta, mail and third-party MCP credentials are NOT exercised here.
 */
import { execFileSync } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tls from 'tls';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_integrations_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const REASON = 'Automated test reason';
const WA_PHONE_ID = '109876543210';
const WA_WABA = '209876543210';
const APP_SECRET = 'meta-app-secret-for-tests';

// ---- stand-in for Google, Meta Graph and the platform WhatsApp provider ---------------------------------------
const platformSent: Array<{ to: string; template: string; text: string }> = [];
const waSent: Array<{ to: string; template: string; params: string[] }> = [];
let calendarSeq = 0;
const CAL_CLIENT = 'calendar-app.apps.googleusercontent.com';
const google = {
  calendars: new Map<string, any>(),
  events: new Map<string, any>(),
  calls: [] as string[],
  revoked: [] as string[],
  tokenClients: [] as string[],
  // Change sequence per event key and deleted events, for incremental listing with sync tokens
  seq: 0,
  changedAt: new Map<string, number>(),
  deleted: new Map<string, any>(),
};
const touch = (key: string) => google.changedAt.set(key, ++google.seq);
/** What a person does in Google Calendar: add or edit an event on a calendar. */
const putGoogleEvent = (calendarId: string, ev: any) => {
  google.events.set(`${calendarId}/${ev.id}`, ev);
  google.deleted.delete(`${calendarId}/${ev.id}`);
  touch(`${calendarId}/${ev.id}`);
};
const stub = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const u = new URL(req.url || '/', 'http://stub');
    const send = (code: number, body?: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' }).end(body === undefined ? '' : JSON.stringify(body));
    };
    const p = u.pathname;
    google.calls.push(`${req.method} ${p}`);
    // Google OAuth
    if (p === '/g/token') {
      const f = new URLSearchParams(b);
      google.tokenClients.push(f.get('client_id') || '');
      if (f.get('client_id') !== CAL_CLIENT || f.get('client_secret') !== 'cal-secret-123') return send(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
      if (f.get('grant_type') === 'authorization_code') {
        if (f.get('code') !== 'good-code' || !f.get('code_verifier')) return send(400, { error: 'invalid_grant' });
        return send(200, { access_token: 'g-access-1', refresh_token: 'g-refresh-1', expires_in: 3600, scope: 'openid email https://www.googleapis.com/auth/calendar.app.created' });
      }
      if (f.get('refresh_token') === 'g-refresh-1') return send(200, { access_token: `g-access-${Date.now()}`, expires_in: 3600, scope: 'https://www.googleapis.com/auth/calendar.app.created' });
      return send(400, { error: 'invalid_grant' });
    }
    if (p === '/g/revoke') {
      google.revoked.push(new URLSearchParams(b).get('token') || '');
      return send(200, {});
    }
    if (p === '/g/userinfo') return send(200, { email: 'ana@example.com' });
    if (p.startsWith('/g/cal')) {
      if (!String(req.headers.authorization || '').startsWith('Bearer g-access')) return send(401, { error: { message: 'bad token' } });
      const parts = p.replace('/g/cal', '').split('/').filter(Boolean).map(decodeURIComponent);
      if (parts[0] === 'calendars' && parts.length === 1 && req.method === 'POST') {
        const id = `cal-${++calendarSeq}`;
        google.calendars.set(id, { id, ...JSON.parse(b) });
        return send(200, google.calendars.get(id));
      }
      const cal = google.calendars.get(parts[1]);
      if (!cal) return send(404, { error: { message: 'Not Found', errors: [{ reason: 'notFound' }] } });
      if (parts.length === 2) {
        if (req.method === 'DELETE') {
          google.calendars.delete(parts[1]);
          return send(204);
        }
        if (req.method === 'PATCH') Object.assign(cal, JSON.parse(b));
        return send(200, cal);
      }
      const key = (id: string) => `${parts[1]}/${id}`;
      if (parts[2] === 'events' && parts.length === 3 && req.method === 'GET') {
        const token = u.searchParams.get('syncToken');
        if (token === 'st-expired') return send(410, { error: { message: 'Sync token is no longer valid', errors: [{ reason: 'fullSyncRequired' }] } });
        const since = token ? Number(token.replace('st-', '')) : 0;
        const mine = (m: Map<string, any>) => [...m.entries()].filter(([k]) => k.startsWith(`${parts[1]}/`) && (google.changedAt.get(k) || 0) > since);
        const items = [...mine(google.events).map(([, v]) => v), ...(token ? mine(google.deleted).map(([, v]) => ({ id: v.id, status: 'cancelled', extendedProperties: v.extendedProperties })) : [])];
        return send(200, { items, nextSyncToken: `st-${google.seq}` });
      }
      if (parts[2] === 'events' && parts.length === 3 && req.method === 'POST') {
        const ev = JSON.parse(b);
        if (google.events.has(key(ev.id))) return send(409, { error: { message: 'duplicate', errors: [{ reason: 'duplicate' }] } });
        google.events.set(key(ev.id), ev);
        google.deleted.delete(key(ev.id));
        touch(key(ev.id));
        return send(200, ev);
      }
      const evId = parts[3];
      if (req.method === 'PUT') {
        if (!google.events.has(key(evId))) return send(404, { error: { message: 'Not Found' } });
        google.events.set(key(evId), { ...JSON.parse(b), id: evId });
        touch(key(evId));
        return send(200, { id: evId });
      }
      if (req.method === 'DELETE') {
        const gone = google.events.get(key(evId));
        if (!google.events.delete(key(evId))) return send(410, { error: { message: 'Gone' } });
        google.deleted.set(key(evId), gone);
        touch(key(evId));
        return send(204);
      }
      return send(404, {});
    }
    // Meta Graph API for the workspace's own WhatsApp number
    if (p.startsWith('/graph/v21.0/')) {
      if (req.headers.authorization !== 'Bearer wa-token') return send(401, { error: { message: 'Invalid OAuth access token', code: 190 } });
      const rest = p.replace('/graph/v21.0/', '');
      if (rest === WA_PHONE_ID && req.method === 'GET') return send(200, { display_phone_number: '+1 555-0100', verified_name: 'Alpha Co', quality_rating: 'GREEN' });
      if (rest === WA_WABA) return send(200, { name: 'Alpha WABA' });
      if (rest === `${WA_WABA}/message_templates`) {
        return send(200, {
          data: [
            { id: '1', name: 'alpha_invite', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}} invited you to {{2}} as {{3}}: {{4}}' }] },
            { id: '2', name: 'alpha_short', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello {{1}}' }] },
            { id: '3', name: 'alpha_pending', language: 'en', status: 'PENDING', category: 'UTILITY', components: [{ type: 'BODY', text: 'x' }] },
            { id: '4', name: 'alpha_otp', language: 'en', status: 'APPROVED', category: 'AUTHENTICATION', components: [{ type: 'BODY', text: '{{1}}' }] },
          ],
          paging: { cursors: { after: 'x' } },
        });
      }
      if (rest === `${WA_PHONE_ID}/messages`) {
        const j = JSON.parse(b);
        if (String(j.to).endsWith('9999')) return send(400, { error: { message: 'Recipient not on WhatsApp', code: 131026 } });
        waSent.push({ to: j.to, template: j.template?.name, params: (j.template?.components || []).flatMap((c: any) => (c.parameters || []).map((x: any) => x.text)) });
        return send(200, { messages: [{ id: `wamid.${waSent.length}` }] });
      }
      return send(404, { error: { message: 'unknown' } });
    }
    // Platform WhatsApp provider (OTP and platform messages) and the legacy email API
    const j = b ? JSON.parse(b) : {};
    if (j.messaging_product) {
      platformSent.push({ to: `+${j.to}`, template: j.template?.name, text: (j.template?.components || []).flatMap((c: any) => (c.parameters || []).map((x: any) => x.text)).join(' | ') });
    }
    return send(200, { id: 'm', messages: [{ id: 'platform-msg' }] });
  });
});

// ---- SMTP server over TLS (implicit TLS, like port 465) ---------------------------------------------------------
const mailbox: Array<{ from: string; to: string; data: string; user: string }> = [];
let smtpServer: tls.Server;
function startSmtp(): Promise<number> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itx-smtp-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-days', '1', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  smtpServer = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (sock) => {
    let buf = '';
    let inData = false;
    let authStep = 0;
    const cur = { from: '', to: '', data: '', user: '' };
    const w = (s: string) => sock.write(`${s}\r\n`);
    w('220 localhost ESMTP test');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end);
          buf = buf.slice(end + 5);
          inData = false;
          mailbox.push({ ...cur });
          w('250 2.0.0 Ok: queued as TEST123');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (authStep === 1) {
          cur.user = Buffer.from(line, 'base64').toString();
          authStep = 2;
          w('334 UGFzc3dvcmQ6');
          continue;
        }
        if (authStep === 2) {
          authStep = 0;
          if (Buffer.from(line, 'base64').toString() !== 'smtp-pass') w('535 5.7.8 Authentication failed');
          else w('235 2.7.0 Authentication successful');
          continue;
        }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO')) sock.write('250-localhost\r\n250-AUTH LOGIN\r\n250 8BITMIME\r\n');
        else if (cmd.startsWith('AUTH LOGIN')) {
          authStep = 1;
          w('334 VXNlcm5hbWU6');
        } else if (cmd.startsWith('MAIL FROM')) {
          cur.from = line;
          w('250 Ok');
        } else if (cmd.startsWith('RCPT TO')) {
          cur.to = line;
          w('250 Ok');
        } else if (cmd === 'DATA') {
          inData = true;
          w('354 End data with <CR><LF>.<CR><LF>');
        } else if (cmd === 'QUIT') {
          w('221 Bye');
          sock.end();
        } else w('250 Ok');
      }
    });
    sock.on('error', () => undefined);
  });
  return new Promise((r) => smtpServer.listen(0, '127.0.0.1', () => r((smtpServer.address() as AddressInfo).port)));
}

jest.setTimeout(120_000);

describe('Integrations hub (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let ents: any;
  let jobs: any;
  let calendar: any;
  let unified: any;
  let tasksSvc: any;
  let intellix: any;
  let email: any;
  let authz: any;
  let totpAt: (s: string, step: number) => string;
  let smtpPort = 0;
  let apiBase = '';

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, token?: string, body?: object, headers: Record<string, string> = {}) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set(headers);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const ok = async (r: any) => {
    const res = await r;
    if (![200, 201].includes(res.status)) throw new Error(`${res.req.method} ${res.req.path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const err = async (r: any) => {
    const res = await r;
    return [res.status, res.body.error?.code];
  };
  const code = (to: string) => {
    const m = [...platformSent].reverse().find((s) => s.to === to && /\b\d{6}\b/.test(s.text) && s.template === 'authentication_template');
    if (!m) throw new Error(`no code for ${to}`);
    return (m.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };
  const login = async (phone: string) => {
    const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
    const s = await ok(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) }));
    return { token: s.tokens.accessToken as string, userId: s.user.id as string };
  };
  const customer = async (phone: string, name: string, workspaceName?: string) => {
    const s = await login(phone);
    await ok(call('post', '/users/me/onboarding', s.token, { displayName: name, ...(workspaceName ? { workspaceName, workspaceType: 'BUSINESS' } : { skipWorkspaceCreation: true }) }));
    const ctx = await ok(call('get', '/me/context', s.token));
    return { ...s, ws: ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string };
  };
  const addMember = async (workspaceId: string, userId: string, roleKey = 'MEMBER') => {
    const role = await prisma.role.findFirstOrThrow({ where: { key: roleKey, scope: 'WORKSPACE', workspaceId: null } });
    await prisma.workspaceMembership.create({ data: { workspaceId, userId, roleId: role.id, status: 'ACTIVE', memberType: 'EMPLOYEE' } });
    authz.invalidatePermissionCache(workspaceId, userId, false);
  };
  const hub = (ws: string) => `/workspaces/${ws}/integrations`;

  let owner: any; // platform owner
  let a: any; // workspace owner of Alpha
  let b: any; // owner of another workspace
  let member: any; // plain member of Alpha

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    const s = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    smtpPort = await startSmtp();
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: URL_, REDIS_HOST: '127.0.0.1', REDIS_PORT: '1',
      INTELLIX_API_URL: s, INTELLIX_ACCESS_TOKEN: 'x', INTELLIX_INVITATION_TEMPLATE: 'platform_invite', INTELLIX_ACCOUNT_NOTICE_TEMPLATE: 'notice_tpl',
      EMAIL_API_URL: s, EMAIL_API_KEY: 'x', DEFAULT_TEST_OTP: '', ADMIN_PHONE_NUMBER: '', OTP_RESEND_SECONDS: '10',
      PLATFORM_ADMIN_ALLOWED_IPS: '', PLATFORM_ADMIN_MFA_OPTIONAL: 'false',
      GOOGLE_OAUTH_CLIENT_ID: 'signin-client.apps.googleusercontent.com', GOOGLE_OAUTH_CLIENT_SECRET: 'signin-secret', GOOGLE_CALENDAR_CLIENT_ID: '', GOOGLE_CALENDAR_CLIENT_SECRET: '',
      GOOGLE_OAUTH_TOKEN_URL: `${s}/g/token`, GOOGLE_OAUTH_REVOKE_URL: `${s}/g/revoke`, GOOGLE_OAUTH_USERINFO_URL: `${s}/g/userinfo`,
      GOOGLE_CALENDAR_API_BASE: `${s}/g/cal`, WHATSAPP_GRAPH_API_BASE: `${s}/graph`,
      INTEGRATIONS_ALLOW_PRIVATE_NETWORK: 'true', INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED: 'true', APP_WEB_URL: 'http://web.test',
      CORS_ALLOWED_ORIGINS: 'http://web.test',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { HubJobsService } = await import('../../src/modules/integrations-hub/core/hub-jobs.service');
    const { GoogleCalendarService } = await import('../../src/modules/integrations-hub/google/google-calendar.service');
    const { TaskUnifiedService } = await import('../../src/modules/tasks/services/task-unified.service');
    const { TasksService } = await import('../../src/modules/tasks/services/tasks.service');
    const { IntellixService } = await import('../../src/modules/auth/providers/intellix/intellix.service');
    const { EmailService } = await import('../../src/modules/invitations/services/email.service');
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    ({ totpAt } = await import('../../src/modules/auth/services/mfa.service'));
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: process.env.E2E_LOG ? console.warn : q }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    // Same raw body capture as main.ts, needed for webhook signatures
    app.use(express.json({ verify: (req: any, _res, buf) => { if (req.originalUrl?.includes('/webhooks/')) req.rawBody = Buffer.from(buf); } }));
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0, '127.0.0.1');
    apiBase = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/v1`;
    process.env.API_PUBLIC_URL = apiBase;
    limiter = app.get(RateLimiterService);
    ents = app.get(EntitlementsService);
    jobs = app.get(HubJobsService);
    calendar = app.get(GoogleCalendarService);
    unified = app.get(TaskUnifiedService);
    tasksSvc = app.get(TasksService);
    intellix = app.get(IntellixService);
    email = app.get(EmailService);
    authz = app.get(AuthorizationService);

    const admin = async (phone: string, name: string) => {
      const c = await customer(phone, name);
      const setup = await ok(call('post', '/account/mfa/totp', c.token));
      await ok(call('post', '/account/mfa/totp/confirm', c.token, { code: totpAt(setup.secret, Math.floor(Date.now() / 30000)) }));
      const r = await prisma.platformRole.findUniqueOrThrow({ where: { key: 'PLATFORM_OWNER' } });
      await prisma.platformAdmin.create({ data: { userId: c.userId, roleId: r.id, isPrimaryOwner: true } });
      await prisma.session.updateMany({ where: { userId: c.userId }, data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) } });
      return c;
    };
    owner = await admin('+14155590001', 'Pat Platform');
    a = await customer('+14155590010', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155590020', 'Ben Beta', 'Beta Co');
    member = await customer('+14155590011', 'Mo Member');
    await addMember(a.ws, member.userId);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => stub.close(r));
    await new Promise((r) => smtpServer?.close(r));
  });

  describe('hub catalog and permissions', () => {
    it('lists every integration with availability and the caller rights', async () => {
      const cat = await ok(call('get', `${hub(a.ws)}/catalog`, a.token));
      expect(cat.map((c: any) => c.key)).toEqual(['GOOGLE_CALENDAR', 'WHATSAPP_CLOUD', 'SMTP', 'MCP_CLIENT', 'MCP_SERVER']);
      expect(cat.every((c: any) => c.availability.available)).toBe(true);
      expect(cat.find((c: any) => c.key === 'SMTP').canConfigure).toBe(true);
      const asMember = await ok(call('get', `${hub(a.ws)}/catalog`, member.token));
      expect(asMember.find((c: any) => c.key === 'SMTP').canConfigure).toBe(false);
      expect(asMember.find((c: any) => c.key === 'GOOGLE_CALENDAR').canConfigure).toBe(true);
    });

    it('refuses configuration to members and to other workspaces', async () => {
      const body = { host: '127.0.0.1', port: smtpPort, encryption: 'SSL_TLS', username: 'u', password: 'smtp-pass', senderEmail: 'team@alpha.test' };
      expect(await err(call('post', `${hub(a.ws)}/smtp`, member.token, body))).toEqual([403, 'PERMISSION_DENIED']);
      expect(await err(call('post', `${hub(a.ws)}/smtp`, b.token, body))).toEqual([403, expect.any(String)]);
      expect(await err(call('get', `${hub(a.ws)}/activity`, undefined))).toEqual([401, expect.any(String)]);
    });
  });

  describe('own SMTP', () => {
    let smtpId: string;

    it('validates settings and rejects unencrypted SMTP', async () => {
      const [status, c] = await err(call('post', `${hub(a.ws)}/smtp`, a.token, { host: 'bad host!', port: 0, encryption: 'NONE', senderEmail: 'x' }));
      expect([status, c]).toEqual([400, 'VALIDATION_FAILED']);
    });

    it('connects, masks the password, tests and sends a test email through the workspace server', async () => {
      const created = await ok(call('post', `${hub(a.ws)}/smtp`, a.token, { name: 'Alpha mail', host: '127.0.0.1', port: smtpPort, encryption: 'SSL_TLS', username: 'mailer', password: 'smtp-pass', senderName: 'Alpha Co', senderEmail: 'team@alpha.test', replyTo: 'help@alpha.test' }));
      smtpId = created.id;
      expect(created.status).toBe('PENDING');
      expect(created.credentialHints.password).toMatch(/^•+pass$/);
      expect(JSON.stringify(created)).not.toContain('smtp-pass');
      const raw = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: smtpId } });
      expect(raw.credentialsEncrypted).not.toContain('smtp-pass');

      const t = await ok(call('post', `${hub(a.ws)}/connections/${smtpId}/test`, a.token));
      expect(t.ok).toBe(true);
      expect(t.connection.status).toBe('CONNECTED');
      const mail = await ok(call('post', `${hub(a.ws)}/smtp/${smtpId}/test-email`, a.token, { to: 'ana@example.com' }));
      expect(mail.ok).toBe(true);
      const last = mailbox[mailbox.length - 1];
      expect(last.user).toBe('mailer');
      expect(last.data).toContain('From: Alpha Co <team@alpha.test>');
      expect(last.data).toContain('Reply-To: help@alpha.test');
    });

    it('routes workspace emails (invitations, notifications) through it and records the message', async () => {
      const before = mailbox.length;
      const r = await email.sendTransactionalEmail({ toEmail: 'client@example.com', subject: 'Project update', title: 'Hello', bodyText: 'Body', workspaceId: a.ws, source: 'PROJECT_UPDATE' });
      expect(r.success).toBe(true);
      expect(mailbox.length).toBe(before + 1);
      // Another workspace without its own server keeps using the platform path
      await email.sendTransactionalEmail({ toEmail: 'x@example.com', subject: 'S', title: 'T', bodyText: 'B', workspaceId: b.ws });
      expect(mailbox.length).toBe(before + 1);
      const msgs = await ok(call('get', `${hub(a.ws)}/messages?channel=EMAIL`, a.token));
      expect(msgs.items[0]).toMatchObject({ route: 'WORKSPACE', source: 'PROJECT_UPDATE', status: 'ACCEPTED', recipientMasked: 'cl•••@example.com' });
    });

    it('falls back to the platform when the workspace server fails and the policy allows it', async () => {
      await ok(call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, { password: 'wrong-pass' }));
      await prisma.integrationConnection.update({ where: { id: smtpId }, data: { status: 'CONNECTED' } });
      const r = await email.sendTransactionalEmail({ toEmail: 'c2@example.com', subject: 'S', title: 'T', bodyText: 'B', workspaceId: a.ws });
      expect(r.success).toBe(true); // carried by the platform email API stand-in
      const msgs = await ok(call('get', `${hub(a.ws)}/messages?channel=EMAIL`, a.token));
      expect(msgs.items.slice(0, 2).map((m: any) => [m.route, m.status])).toEqual([['PLATFORM_FALLBACK', 'ACCEPTED'], ['WORKSPACE', 'FAILED']]);
      // With fallback switched off the failure is returned instead
      await ok(call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, { fallbackToPlatform: false }));
      const r2 = await email.sendTransactionalEmail({ toEmail: 'c3@example.com', subject: 'S', title: 'T', bodyText: 'B', workspaceId: a.ws });
      expect(r2.success).toBe(false);
      await ok(call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, { password: 'smtp-pass', fallbackToPlatform: true }));
      await ok(call('post', `${hub(a.ws)}/connections/${smtpId}/test`, a.token));
    });

    it('blocks private addresses when not explicitly allowed', async () => {
      process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = 'false';
      try {
        // The stand-in runs on a random port; production rules only allow SMTP ports, so send one with the host.
        expect(
          await err(
            call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, { host: '10.0.0.5', port: 587 }),
          ),
        ).toEqual([400, 'BLOCKED_HOST']);
        expect(
          await err(
            call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, {
              host: '169.254.169.254',
              port: 587,
            }),
          ),
        ).toEqual([400, 'BLOCKED_HOST']);
        // Part 5A: non-SMTP ports are refused even on a public address
        expect(
          await err(
            call('put', `${hub(a.ws)}/smtp/${smtpId}`, a.token, {
              host: '93.184.216.34',
              port: 6379,
            }),
          ),
        ).toEqual([400, 'VALIDATION_FAILED']);
      } finally {
        process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = 'true';
      }
    });
  });

  describe('own WhatsApp Business', () => {
    let waId: string;

    it('connects, tests against Meta, syncs templates and only maps approved non-authentication templates', async () => {
      const created = await ok(call('post', `${hub(a.ws)}/whatsapp`, a.token, { wabaId: WA_WABA, phoneNumberId: WA_PHONE_ID, apiVersion: 'v21.0', accessToken: 'wa-token', appSecret: APP_SECRET }));
      waId = created.id;
      expect(JSON.stringify(created)).not.toContain('wa-token');
      const t = await ok(call('post', `${hub(a.ws)}/connections/${waId}/test`, a.token));
      expect(t).toMatchObject({ ok: true, connection: { status: 'CONNECTED', externalAccount: '+1 555-0100' } });
      expect(await ok(call('post', `${hub(a.ws)}/whatsapp/${waId}/templates/sync`, a.token))).toEqual({ total: 4, approved: 3, removed: 0 });
      expect(await err(call('put', `${hub(a.ws)}/whatsapp/${waId}/mapping`, a.token, { mappings: [{ eventKey: 'workspace.invitation', templateName: 'alpha_pending' }] }))).toEqual([400, 'TEMPLATE_NOT_APPROVED']);
      expect(await err(call('put', `${hub(a.ws)}/whatsapp/${waId}/mapping`, a.token, { mappings: [{ eventKey: 'workspace.invitation', templateName: 'alpha_otp' }] }))).toEqual([400, 'TEMPLATE_CATEGORY_NOT_ALLOWED']);
      const map = await ok(call('put', `${hub(a.ws)}/whatsapp/${waId}/mapping`, a.token, { mappings: [{ eventKey: 'workspace.invitation', templateName: 'alpha_invite', language: 'en' }, { eventKey: 'task.reminder.triggered', templateName: 'alpha_short' }] }));
      expect(map.find((m: any) => m.key === 'workspace.invitation').mapping).toEqual({ name: 'alpha_invite', language: 'en' });
    });

    it('sends invitations from the workspace number with the mapped template', async () => {
      const platformBefore = platformSent.length;
      const r = await intellix.sendWorkspaceInvitation({ recipientPhoneNumber: '+14155550123', workspaceId: a.ws, workspaceName: 'Alpha Co', inviterName: 'Ana', roleName: 'Member', acceptUrl: 'http://web.test/a' });
      expect(r).toMatchObject({ success: true, status: 'ACCEPTED' });
      expect(waSent[waSent.length - 1]).toEqual({ to: '14155550123', template: 'alpha_invite', params: ['Ana', 'Alpha Co', 'Member', 'http://web.test/a'] });
      expect(platformSent.length).toBe(platformBefore);
    });

    it('refuses a template that needs more values than the message has, then falls back to the platform', async () => {
      await ok(call('put', `${hub(a.ws)}/whatsapp/${waId}/mapping`, a.token, { mappings: [{ eventKey: 'workspace.invitation', templateName: 'alpha_invite' }, { eventKey: 'project.status.changed', templateName: 'alpha_invite' }] }));
      const before = platformSent.length;
      // Project updates send 4 values; mapping them to a 4-value template works, so use the reminder (6 values) with a 1-value template
      const r = await intellix.sendTaskReminderTemplate({ recipientPhoneNumber: '+14155550123', workspaceId: a.ws, recipientName: 'Ana', taskKey: 'A-1', taskTitle: 'T', dueDateFormatted: 'today', intervalLabel: '1h', projectOrWorkspaceName: 'Alpha', taskUrl: 'http://web.test/t' });
      expect(r.success).toBe(true);
      expect(waSent[waSent.length - 1].params).toEqual(['Ana']);
      // A rejected recipient is a permanent failure; the platform takes over
      await intellix.sendWorkspaceInvitation({ recipientPhoneNumber: '+14155559999', workspaceId: a.ws, workspaceName: 'Alpha Co', inviterName: 'Ana', roleName: 'Member', acceptUrl: 'http://web.test/a' });
      expect(platformSent.length).toBe(before + 1);
      const msgs = await ok(call('get', `${hub(a.ws)}/messages?channel=WHATSAPP`, a.token));
      expect(msgs.items.slice(0, 2).map((m: any) => [m.route, m.status])).toEqual([['PLATFORM_FALLBACK', 'ACCEPTED'], ['WORKSPACE', 'FAILED']]);
    });

    it('verifies the webhook handshake and signatures, and applies delivery statuses and opt-outs', async () => {
      const setup = await ok(call('get', `${hub(a.ws)}/whatsapp/${waId}/webhook`, a.token));
      expect(setup.callbackUrl).toBe(`${apiBase}/integrations/webhooks/whatsapp/${waId}`);
      expect(await err(call('get', `${hub(a.ws)}/whatsapp/${waId}/webhook`, member.token))).toEqual([403, 'PERMISSION_DENIED']);
      const verify = await call('get', `/integrations/webhooks/whatsapp/${waId}?hub.mode=subscribe&hub.verify_token=${setup.verifyToken}&hub.challenge=12345`);
      expect([verify.status, verify.text]).toEqual([200, '12345']);
      expect((await call('get', `/integrations/webhooks/whatsapp/${waId}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status).toBe(403);

      const delivered = { entry: [{ changes: [{ value: { metadata: { phone_number_id: WA_PHONE_ID }, statuses: [{ id: 'wamid.1', status: 'read', timestamp: '1700000000' }, { id: 'wamid.1', status: 'delivered', timestamp: '1699999999' }] } }] }] };
      const body = JSON.stringify(delivered);
      const sig = `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
      const bad = await call('post', `/integrations/webhooks/whatsapp/${waId}`, undefined, undefined, { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=00' }).send(body);
      expect(bad.status).toBe(403);
      const good = await call('post', `/integrations/webhooks/whatsapp/${waId}`, undefined, undefined, { 'content-type': 'application/json', 'x-hub-signature-256': sig }).send(body);
      expect(good.status).toBe(200);
      const log = await prisma.integrationMessageLog.findFirstOrThrow({ where: { providerMessageId: 'wamid.1' } });
      expect(log.status).toBe('READ'); // a late "delivered" never moves it back

      await prisma.user.update({ where: { id: member.userId }, data: { phoneNumber: '+14155590011' } });
      const stop = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: WA_PHONE_ID }, messages: [{ from: '14155590011', text: { body: 'STOP' } }] } }] }] });
      await call('post', `/integrations/webhooks/whatsapp/${waId}`, undefined, undefined, { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', APP_SECRET).update(stop).digest('hex')}` }).send(stop);
      const consent = await prisma.notificationConsent.findFirstOrThrow({ where: { userId: member.userId, scopeKey: a.ws, channel: 'WHATSAPP' } });
      expect(consent.status).toBe('OPTED_OUT');
      const sentBefore = waSent.length;
      const r = await intellix.sendWorkspaceInvitation({ recipientPhoneNumber: '+14155590011', workspaceId: a.ws, workspaceName: 'Alpha Co', inviterName: 'Ana', roleName: 'Member', acceptUrl: 'http://web.test/a' });
      expect(r).toMatchObject({ success: false, errorCode: 'RECIPIENT_OPTED_OUT' });
      expect(waSent.length).toBe(sentBefore);
    });
  });

  describe('Intellix.Bot MCP server and MCP client', () => {
    let readToken: string;
    let rwToken: string;
    let mcpId: string;

    const rpc = (token: string | undefined, body: unknown, origin?: string) => {
      let r = request(app.getHttpServer()).post('/api/v1/mcp').set('Content-Type', 'application/json');
      if (token) r = r.set('Authorization', `Bearer ${token}`);
      if (origin) r = r.set('Origin', origin);
      return r.send(body as object);
    };

    it('issues tokens once, stores only hashes, and gates write access by permission', async () => {
      expect(await err(call('post', `${hub(a.ws)}/mcp-server/tokens`, member.token, { name: 'Mine', accessLevel: 'READ' }))).toEqual([403, 'PERMISSION_DENIED']);
      const r = await ok(call('post', `${hub(a.ws)}/mcp-server/tokens`, a.token, { name: 'Claude read', accessLevel: 'READ' }));
      readToken = r.token;
      expect(readToken).toMatch(/^itx_mcp_/);
      expect(await prisma.mcpServerToken.count({ where: { tokenHash: { contains: readToken } } })).toBe(0);
      rwToken = (await ok(call('post', `${hub(a.ws)}/mcp-server/tokens`, a.token, { name: 'Agent write', accessLevel: 'READ_WRITE', expiresInDays: 30 }))).token;
      const list = await ok(call('get', `${hub(a.ws)}/mcp-server/tokens`, a.token));
      expect(list.tokens).toHaveLength(2);
      expect(JSON.stringify(list)).not.toContain(readToken);
    });

    it('speaks MCP: initialize, tools/list, tools/call, with permission and token checks', async () => {
      expect((await rpc(undefined, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).status).toBe(401);
      expect((await rpc(readToken, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, 'https://evil.test')).status).toBe(403);
      const init = await rpc(readToken, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
      expect(init.body.result.protocolVersion).toBe('2025-06-18');
      expect((await rpc(readToken, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
      const tools = (await rpc(readToken, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools.map((t: any) => t.name);
      expect(tools).toEqual(['list_tasks', 'get_task', 'list_projects', 'list_ideas', 'list_reports']);
      const denied = await rpc(readToken, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'x' } } });
      expect(denied.body.error.code).toBe(-32602);
      const created = await rpc(rwToken, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'From MCP', priority: 'HIGH' } } });
      expect(created.body.result.isError).toBe(false);
      const listed = await rpc(readToken, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_tasks', arguments: { search: 'From MCP' } } });
      expect(JSON.parse(listed.body.result.content[0].text).map((t: any) => t.title)).toContain('From MCP');
      const inbound = await prisma.mcpToolExecution.count({ where: { workspaceId: a.ws, direction: 'INBOUND' } });
      expect(inbound).toBeGreaterThanOrEqual(3);
    });

    it('connects the MCP client to a server, discovers tools switched off, and enforces tool permissions', async () => {
      const created = await ok(call('post', `${hub(a.ws)}/mcp`, a.token, { name: 'Intellix (self)', url: `${apiBase}/mcp`, transport: 'STREAMABLE_HTTP', authType: 'BEARER', secret: rwToken }));
      mcpId = created.id;
      const t = await ok(call('post', `${hub(a.ws)}/connections/${mcpId}/test`, a.token));
      expect(t.ok).toBe(true);
      expect(await ok(call('post', `${hub(a.ws)}/mcp/${mcpId}/discover`, a.token))).toEqual({ tools: 8, resources: 0, prompts: 0, removed: 0 });
      const caps = await ok(call('get', `${hub(a.ws)}/mcp/${mcpId}/capabilities`, a.token));
      expect(caps.every((c: any) => !c.isEnabled)).toBe(true);
      const listTasks = caps.find((c: any) => c.name === 'list_tasks');
      const createTask = caps.find((c: any) => c.name === 'create_task');
      expect([listTasks.accessLevel, listTasks.requiresApproval, createTask.accessLevel, createTask.requiresApproval]).toEqual(['READ', false, 'WRITE', true]);

      expect(await err(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, a.token, { tool: 'list_tasks', arguments: {} }))).toEqual([403, 'TOOL_DISABLED']);
      await ok(call('patch', `${hub(a.ws)}/mcp/${mcpId}/capabilities/${listTasks.id}`, a.token, { isEnabled: true }));
      await ok(call('patch', `${hub(a.ws)}/mcp/${mcpId}/capabilities/${createTask.id}`, a.token, { isEnabled: true }));
      expect(await err(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, a.token, { tool: 'list_tasks', arguments: { limit: 'five' } }))).toEqual([400, 'INVALID_ARGUMENTS']);
      const run = await ok(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, a.token, { tool: 'list_tasks', arguments: { search: 'From MCP' } }));
      expect(run.status).toBe('SUCCEEDED');
      expect(run.result.text).toContain('From MCP');

      // A member without integrations.read may not run tools at all
      expect(await err(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, member.token, { tool: 'list_tasks', arguments: {} }))).toEqual([403, 'PERMISSION_DENIED']);
    });

    it('holds write tools for approval and keeps AI behind explicit permission', async () => {
      const pending = await ok(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, a.token, { tool: 'create_task', arguments: { title: 'Approved via MCP' } }));
      expect(pending.status).toBe('PENDING_APPROVAL');
      // The workspace owner may approve their own request
      const done = await ok(call('post', `${hub(a.ws)}/mcp-executions/${pending.id}/decision`, a.token, { approve: true }));
      expect(done.status).toBe('SUCCEEDED');
      expect(await err(call('post', `${hub(a.ws)}/mcp-executions/${pending.id}/decision`, a.token, { approve: true }))).toEqual([400, 'ALREADY_DECIDED']);
      expect(await prisma.task.count({ where: { workspaceId: a.ws, title: 'Approved via MCP' } })).toBe(1);

      expect(await err(call('post', `${hub(a.ws)}/mcp/${mcpId}/ai-invoke`, a.token, { tool: 'list_tasks', arguments: {} }))).toEqual([403, 'TOOL_NOT_ALLOWED_FOR_AI']);
      const caps = await ok(call('get', `${hub(a.ws)}/mcp/${mcpId}/capabilities`, a.token));
      const createTask = caps.find((c: any) => c.name === 'create_task');
      const updated = await ok(call('patch', `${hub(a.ws)}/mcp/${mcpId}/capabilities/${createTask.id}`, a.token, { allowAi: true, requiresApproval: false }));
      expect(updated.requiresApproval).toBe(true); // a write tool AI may call always needs approval
      const aiCall = await ok(call('post', `${hub(a.ws)}/mcp/${mcpId}/ai-invoke`, a.token, { tool: 'create_task', arguments: { title: 'AI suggestion' } }));
      expect(aiCall.status).toBe('PENDING_APPROVAL');
      const aiTools = await ok(call('get', `${hub(a.ws)}/mcp-ai-tools`, a.token));
      expect(aiTools.map((t: any) => [t.name, t.requiresApproval])).toEqual([['create_task', true]]);
      await ok(call('post', `${hub(a.ws)}/mcp-executions/${aiCall.id}/decision`, a.token, { approve: false, note: 'Not now' }));
      expect(await prisma.task.count({ where: { title: 'AI suggestion' } })).toBe(0);
    });

    it('rate limits tools and stops working once the token is revoked', async () => {
      const caps = await ok(call('get', `${hub(a.ws)}/mcp/${mcpId}/capabilities`, a.token));
      const listTasks = caps.find((c: any) => c.name === 'list_tasks');
      await ok(call('patch', `${hub(a.ws)}/mcp/${mcpId}/capabilities/${listTasks.id}`, a.token, { rateLimitPerMinute: 1 }));
      expect(await err(call('post', `${hub(a.ws)}/mcp/${mcpId}/execute`, a.token, { tool: 'list_tasks', arguments: {} }))).toEqual([429, 'TOOL_RATE_LIMITED']);

      const tokens = await ok(call('get', `${hub(a.ws)}/mcp-server/tokens`, a.token));
      const rw = tokens.tokens.find((t: any) => t.name === 'Agent write');
      await ok(call('delete', `${hub(a.ws)}/mcp-server/tokens/${rw.id}`, a.token));
      expect((await rpc(rwToken, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
      const t = await ok(call('post', `${hub(a.ws)}/connections/${mcpId}/test`, a.token));
      expect(t.ok).toBe(false);
    });
  });

  describe('Google Calendar sync', () => {
    let connId: string;
    let taskId: string;
    const events = () => [...google.events.values()];

    it('uses its own OAuth client, set by a platform admin, stored encrypted and separate from Google sign-in', async () => {
      // The sign-in client exists in the environment but is never used for the calendar
      const before = await ok(call('get', '/me/integrations/google-calendar', a.token));
      expect(before.setup).toEqual({ configured: false, redirectUri: `${apiBase}/integrations/oauth/google-calendar/callback`, source: 'NONE' });
      expect(await err(call('post', '/me/integrations/google-calendar/connect', a.token, {}))).toEqual([503, 'GOOGLE_OAUTH_NOT_CONFIGURED']);

      const KEY = '/platform/integrations/managed/GOOGLE_CALENDAR_OAUTH';
      expect(await err(call('put', KEY, a.token, { config: { clientId: CAL_CLIENT }, reason: REASON }))).toEqual([403, expect.any(String)]);
      expect(await err(call('put', KEY, owner.token, { config: { clientId: 'not-a-client-id' }, reason: REASON }))).toEqual([400, 'INVALID_CLIENT_ID']);
      await ok(call('put', KEY, owner.token, { isEnabled: true, config: { clientId: CAL_CLIENT }, credentials: { clientSecret: 'wrong-secret' }, reason: REASON }));
      const bad = await ok(call('post', `${KEY}/test`, owner.token));
      expect(bad.ok).toBe(false);
      expect(bad.message).toMatch(/rejected the client ID or client secret/);
      const saved = await ok(call('put', KEY, owner.token, { isEnabled: true, config: { clientId: CAL_CLIENT }, credentials: { clientSecret: 'cal-secret-123' }, reason: REASON }));
      expect(saved.credentialHints.clientSecret).toMatch(/^•+-123$/);
      expect(JSON.stringify(saved)).not.toContain('cal-secret-123');
      const row = await prisma.platformIntegration.findUniqueOrThrow({ where: { key: 'GOOGLE_CALENDAR_OAUTH' } });
      expect(row.credentialsEncrypted).toBeTruthy();
      expect(row.credentialsEncrypted).not.toContain('cal-secret-123');
      expect((await ok(call('post', `${KEY}/test`, owner.token))).ok).toBe(true);
      // Google sign-in keeps its own, untouched entry
      const signIn = await prisma.platformIntegration.findUnique({ where: { key: 'GOOGLE_OAUTH' } });
      expect(signIn?.configJson || '').not.toContain(CAL_CLIENT);
    });

    it('reports whether Google is configured and starts consent with PKCE and the calendar-only scope', async () => {
      const status = await ok(call('get', '/me/integrations/google-calendar', a.token));
      expect(status).toEqual({ connection: null, setup: { configured: true, redirectUri: `${apiBase}/integrations/oauth/google-calendar/callback`, source: 'PLATFORM' } });
      const { authorizeUrl } = await ok(call('post', '/me/integrations/google-calendar/connect', a.token, { returnPath: '/integrations/connected' }));
      const u = new URL(authorizeUrl);
      expect(u.searchParams.get('client_id')).toBe(CAL_CLIENT);
      expect(u.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/calendar.app.created');
      expect(u.searchParams.get('code_challenge_method')).toBe('S256');
      expect(u.searchParams.get('access_type')).toBe('offline');

      const bad = await call('get', `/integrations/oauth/google-calendar/callback?code=good-code&state=forged`);
      expect(bad.status).toBe(303);
      expect(bad.headers.location).toContain('result=error');

      const done = await call('get', `/integrations/oauth/google-calendar/callback?code=good-code&state=${u.searchParams.get('state')}`);
      expect(done.headers.location).toBe('http://web.test/integrations/connected?provider=google-calendar&result=connected');
      // The state cannot be replayed
      const again = await call('get', `/integrations/oauth/google-calendar/callback?code=good-code&state=${u.searchParams.get('state')}`);
      expect(again.headers.location).toContain('reason=expired');

      const mine = await ok(call('get', '/me/integrations/google-calendar', a.token));
      connId = mine.connection.id;
      expect(mine.connection).toMatchObject({ status: 'CONNECTED', externalAccount: 'ana@example.com', config: { calendarId: 'cal-1', reminders: [30, 1440] } });
      expect(JSON.stringify(mine)).not.toContain('g-refresh-1');
      expect(google.calendars.get('cal-1').summary).toBe('Intellix.Bot');
      // Nothing outside the app's own calendar was touched
      expect(google.calls.filter((c) => c.includes('/g/cal') && !c.includes('cal-1') && c !== 'POST /g/cal/calendars')).toEqual([]);
      // Personal connections are invisible to other people
      expect(await err(call('post', `/me/integrations/connections/${connId}/test`, member.token))).toEqual([404, 'CONNECTION_NOT_FOUND']);
    });

    it('creates, updates and removes events as tasks change, without duplicates', async () => {
      const due = new Date(Date.now() + 3 * 86_400_000);
      const res = await unified.createUnifiedTasks(a.userId, a.ws, { title: 'Ship the report', dueDate: due.toISOString(), assigneeIds: [a.userId], priority: 'HIGH' });
      const created = Array.isArray(res) ? res : res.tasks || res.items || [res];
      taskId = created[0].id;
      await calendar.onTaskChanged(taskId, a.ws);
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      const ev = events().find((e) => e.extendedProperties?.private?.intellixTaskId === taskId);
      expect(ev).toMatchObject({ summary: 'Ship the report', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }, { method: 'popup', minutes: 1440 }] } });
      expect(ev.end.dateTime).toBe(due.toISOString());

      // Same task again: no Google write
      const writesBefore = google.calls.filter((c) => /^(POST|PUT|DELETE) \/g\/cal\/calendars\/cal-1\/events/.test(c)).length;
      const link = await prisma.calendarEventLink.findFirstOrThrow({ where: { taskId } });
      const outcome = await calendar.syncOne(await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connId } }), 'g-access-1', taskId, new Set([a.ws]));
      expect(outcome).toBe('unchanged');
      expect(google.calls.filter((c) => /^(POST|PUT|DELETE) \/g\/cal\/calendars\/cal-1\/events/.test(c)).length).toBe(writesBefore);

      // Title change updates the same event
      await prisma.task.update({ where: { id: taskId }, data: { title: 'Ship the final report' } });
      await calendar.onTaskChanged(taskId, a.ws);
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      expect(google.events.get(`cal-1/${link.externalId}`).summary).toBe('Ship the final report');
      expect(events().filter((e) => e.extendedProperties?.private?.intellixTaskId === taskId)).toHaveLength(1);

      // Completing the task removes the event
      await tasksSvc.completeTask(a.userId, taskId);
      await calendar.onTaskChanged(taskId, a.ws);
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      expect(google.events.has(`cal-1/${link.externalId}`)).toBe(false);
      expect((await prisma.calendarEventLink.findFirstOrThrow({ where: { taskId } })).status).toBe('REMOVED');
    });

    it('removes the event when the person is unassigned, re-creates a calendar deleted in Google, and applies filters', async () => {
      const res = await unified.createUnifiedTasks(a.userId, a.ws, { title: 'Review budget', dueDate: new Date(Date.now() + 86_400_000).toISOString(), assigneeIds: [a.userId], priority: 'LOW' });
      const t2 = (Array.isArray(res) ? res : res.tasks || res.items || [res])[0].id;
      await ok(call('post', `/me/integrations/google-calendar/${connId}/resync`, a.token));
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      expect(events().some((e) => e.extendedProperties.private.intellixTaskId === t2)).toBe(true);

      await tasksSvc.removeAssignee(a.userId, t2, a.userId);
      await new Promise((r) => setTimeout(r, 300)); // the outbox event queues the sync
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      expect(events().some((e) => e.extendedProperties.private.intellixTaskId === t2)).toBe(false);

      // Filter by priority: only HIGH tasks stay on the calendar
      await prisma.taskAssignment.create({ data: { workspaceId: a.ws, taskId: t2, userId: a.userId, assignedBy: a.userId } });
      await ok(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { priorities: ['HIGH'], reminders: [15] }));
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      expect(events().some((e) => e.extendedProperties.private.intellixTaskId === t2)).toBe(false);
      expect(await err(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { workspaceIds: [b.ws] }))).toEqual([400, 'INVALID_WORKSPACE']);

      // The person deletes the calendar in Google: the next full sync creates it again
      await ok(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { priorities: [] }));
      google.calendars.delete('cal-1');
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      const mine = await ok(call('get', '/me/integrations/google-calendar', a.token));
      expect(mine.connection.config.calendarId).toBe('cal-2');
      expect(events().some((e) => e.extendedProperties.private.intellixTaskId === t2)).toBe(true);
      const history = await ok(call('get', `/me/integrations/google-calendar/${connId}/history`, a.token));
      expect(history.jobs.some((j: any) => j.kind === 'CALENDAR_FULL_RESYNC' && j.status === 'SUCCEEDED')).toBe(true);
    });

    it('turns events added in Google into tasks, copies edits back, and never loops or duplicates', async () => {
      const conn = () => prisma.integrationConnection.findUniqueOrThrow({ where: { id: connId } });
      const settle = async () => {
        await new Promise((r) => setTimeout(r, 300)); // the outbox event queues the sync
        await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
        await jobs.drain();
      };
      await settle();
      const calId = (await ok(call('get', '/me/integrations/google-calendar', a.token))).connection.config.calendarId;
      expect((await ok(call('get', '/me/integrations/google-calendar', a.token))).connection.config).toMatchObject({ importFromGoogle: true, importWorkspaceId: null });
      // First look lists everything: the app's own events are matched to their tasks, nothing new is made
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 0, failed: 0 });

      // The person adds an event to the Intellix.Bot calendar in Google
      const start = new Date(Date.now() + 2 * 86_400_000);
      start.setUTCMinutes(0, 0, 0);
      const end = new Date(start.getTime() + 60 * 60_000);
      putGoogleEvent(calId, { id: 'gev1', status: 'confirmed', summary: 'Dentist', description: 'Bring <b>reports</b>', start: { dateTime: start.toISOString(), timeZone: 'UTC' }, end: { dateTime: end.toISOString(), timeZone: 'UTC' } });
      putGoogleEvent(calId, { id: 'gev-weekly', status: 'confirmed', summary: 'Standup', recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() } });
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 1, skipped: 1, failed: 0 });
      const link = await prisma.calendarEventLink.findFirstOrThrow({ where: { connectionId: connId, externalId: 'gev1' } });
      expect(link).toMatchObject({ origin: 'GOOGLE', status: 'SYNCED', workspaceId: a.ws });
      const made = await prisma.task.findUniqueOrThrow({ where: { id: link.taskId }, include: { assignments: true } });
      expect(made).toMatchObject({ title: 'Dentist', description: 'Bring reports', workspaceId: a.ws, estimatedMinutes: 60, isAllDay: false });
      expect(made.dueDate?.toISOString()).toBe(end.toISOString());
      expect(made.assignments.map((x) => x.userId)).toEqual([a.userId]);
      expect(await prisma.task.count({ where: { title: 'Standup' } })).toBe(0);

      // The app then writes the event as a task event, in place: same id, same title and time, no copy
      await settle();
      const ev = google.events.get(`${calId}/gev1`);
      expect(ev).toMatchObject({ summary: 'Dentist', extendedProperties: { private: { intellixTaskId: made.id } } });
      expect(ev.end.dateTime).toBe(end.toISOString());
      expect(ev.start.dateTime).toBe(start.toISOString());
      expect(events().filter((e) => e.extendedProperties?.private?.intellixTaskId === made.id)).toHaveLength(1);
      // Reading that rewrite back changes nothing (no loop)
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 0, updated: 0, failed: 0 });

      // The person renames and moves the event in Google: the task follows, and the event is not bounced back
      const later = new Date(end.getTime() + 86_400_000);
      putGoogleEvent(calId, { ...ev, summary: 'Dentist (moved)', start: { dateTime: new Date(later.getTime() - 30 * 60_000).toISOString(), timeZone: 'UTC' }, end: { dateTime: later.toISOString(), timeZone: 'UTC' } });
      expect(await calendar.importEvents(await conn())).toMatchObject({ updated: 1, failed: 0 });
      const moved = await prisma.task.findUniqueOrThrow({ where: { id: made.id } });
      expect([moved.title, moved.dueDate?.toISOString(), moved.estimatedMinutes]).toEqual(['Dentist (moved)', later.toISOString(), 30]);
      await settle();
      expect(google.events.get(`${calId}/gev1`)).toMatchObject({ summary: 'Dentist (moved)', end: { dateTime: later.toISOString() } });
      expect(await calendar.importEvents(await conn())).toMatchObject({ updated: 0, created: 0 });

      // A task made in the app and then edited in Google follows too
      const res = await unified.createUnifiedTasks(a.userId, a.ws, { title: 'Pay rent', dueDate: new Date(Date.now() + 4 * 86_400_000).toISOString(), assigneeIds: [a.userId] });
      const rent = (Array.isArray(res) ? res : res.tasks || [res])[0].id;
      await settle();
      const rentLink = await prisma.calendarEventLink.findFirstOrThrow({ where: { taskId: rent } });
      putGoogleEvent(calId, { ...google.events.get(`${calId}/${rentLink.externalId}`), summary: 'Pay rent and bills' });
      expect(await calendar.importEvents(await conn())).toMatchObject({ updated: 1 });
      expect((await prisma.task.findUniqueOrThrow({ where: { id: rent } })).title).toBe('Pay rent and bills');

      // Deleting the event in Google keeps the task
      google.deleted.set(`${calId}/gev1`, google.events.get(`${calId}/gev1`));
      google.events.delete(`${calId}/gev1`);
      touch(`${calId}/gev1`);
      await calendar.importEvents(await conn());
      expect((await prisma.task.findUniqueOrThrow({ where: { id: made.id } })).deletedAt).toBeNull();

      // An expired sync token falls back to a full listing without duplicating anything
      await prisma.integrationConnection.update({ where: { id: connId }, data: { syncCursor: JSON.stringify({ calendarId: calId, syncToken: 'st-expired' }) } });
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 0, failed: 0 });
      expect(await prisma.task.count({ where: { title: { startsWith: 'Dentist' } } })).toBe(1);

      // Switching import off stops it; the target workspace must be one of the person's
      expect(await err(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { importWorkspaceId: b.ws }))).toEqual([400, 'INVALID_WORKSPACE']);
      await ok(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { importFromGoogle: false }));
      putGoogleEvent(calId, { id: 'gev2', status: 'confirmed', summary: 'Gym', start: { date: '2031-01-05' }, end: { date: '2031-01-06' } });
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 0, note: 'Import is off' });
      await ok(call('patch', `/me/integrations/google-calendar/${connId}/settings`, a.token, { importFromGoogle: true, importWorkspaceId: a.ws }));
      expect(await calendar.importEvents(await conn())).toMatchObject({ created: 1 });
      const gym = await prisma.task.findFirstOrThrow({ where: { title: 'Gym' } });
      expect(gym.isAllDay).toBe(true);
      await settle();
    });

    it('disconnects securely: deletes the calendar, revokes the token and erases credentials', async () => {
      await ok(call('delete', `/me/integrations/connections/${connId}`, a.token));
      expect(google.calendars.has('cal-2')).toBe(false);
      expect(google.revoked).toContain('g-refresh-1');
      const row = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: connId } });
      expect([row.status, row.credentialsEncrypted]).toEqual(['DISCONNECTED', null]);
      expect(await prisma.calendarEventLink.count({ where: { connectionId: connId } })).toBe(0);
      expect(google.tokenClients.every((c) => c === CAL_CLIENT)).toBe(true);
    });

    it('asks people to reconnect when the platform replaces the calendar OAuth client', async () => {
      const { authorizeUrl } = await ok(call('post', '/me/integrations/google-calendar/connect', a.token, {}));
      await call('get', `/integrations/oauth/google-calendar/callback?code=good-code&state=${new URL(authorizeUrl).searchParams.get('state')}`);
      const mine = await ok(call('get', '/me/integrations/google-calendar', a.token));
      expect(mine.connection.status).toBe('CONNECTED');
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();

      const KEY = '/platform/integrations/managed/GOOGLE_CALENDAR_OAUTH';
      await ok(call('put', KEY, owner.token, { config: { clientId: 'another-app.apps.googleusercontent.com' }, reason: REASON }));
      await ok(call('post', `/me/integrations/google-calendar/${mine.connection.id}/resync`, a.token));
      await prisma.integrationJob.updateMany({ where: { status: 'PENDING' }, data: { runAfter: new Date() } });
      await jobs.drain();
      const after = await ok(call('get', '/me/integrations/google-calendar', a.token));
      expect(after.connection).toMatchObject({ status: 'NEEDS_REAUTH', lastError: 'The platform changed its Google Calendar app. Reconnect Google Calendar.' });
      await ok(call('put', KEY, owner.token, { config: { clientId: CAL_CLIENT }, reason: REASON }));
    });
  });

  describe('activity and super admin controls', () => {
    it('keeps an activity log without secrets', async () => {
      const act = await ok(call('get', `${hub(a.ws)}/activity?pageSize=100`, a.token));
      const actions = act.items.map((i: any) => i.action);
      expect(actions).toEqual(expect.arrayContaining(['CREATED', 'TESTED', 'TEST_EMAIL', 'TEMPLATE_SYNC', 'WEBHOOK', 'DISCOVERY', 'TOOL_EXECUTED', 'TOOL_APPROVED', 'TOKEN_CREATED']));
      const raw = JSON.stringify(act);
      for (const secret of ['smtp-pass', 'wa-token', APP_SECRET, 'g-refresh-1']) expect(raw).not.toContain(secret);
      // A member sees only their own personal activity
      const mine = await ok(call('get', `${hub(a.ws)}/activity`, member.token));
      expect(mine.items.every((i: any) => i.workspaceId === null)).toBe(true);
    });

    it('lets the platform switch an integration off, restrict plans, and see usage and connections', async () => {
      expect(await err(call('get', '/platform/integrations-hub/overview', a.token))).toEqual([403, expect.any(String)]);
      const pol = await ok(call('get', '/platform/integrations-hub/policies', owner.token));
      expect(pol.providers.map((p: any) => p.key)).toHaveLength(5);
      expect(await err(call('put', '/platform/integrations-hub/policies/SMTP', owner.token, { isEnabled: false, reason: 'no' }))).toEqual([400, 'REASON_REQUIRED']);
      await ok(call('put', '/platform/integrations-hub/policies/SMTP', owner.token, { isEnabled: false, reason: REASON }));
      const cat = await ok(call('get', `${hub(a.ws)}/catalog`, a.token));
      expect(cat.find((c: any) => c.key === 'SMTP').availability).toMatchObject({ available: false, reasonCode: 'PLATFORM_DISABLED' });
      // Disabled globally: workspace mail goes through the platform again
      const before = mailbox.length;
      await email.sendTransactionalEmail({ toEmail: 'z@example.com', subject: 'S', title: 'T', bodyText: 'B', workspaceId: a.ws });
      expect(mailbox.length).toBe(before);
      await ok(call('put', '/platform/integrations-hub/policies/SMTP', owner.token, { isEnabled: true, reason: REASON }));

      expect(await err(call('put', '/platform/integrations-hub/policies/WHATSAPP_CLOUD', owner.token, { allowedPlanCodes: ['NO_SUCH_PLAN'], reason: REASON }))).toEqual([400, 'UNKNOWN_PLAN']);

      const overview = await ok(call('get', '/platform/integrations-hub/overview', owner.token));
      const wa = overview.providers.find((p: any) => p.key === 'WHATSAPP_CLOUD');
      expect(wa.active).toBe(1);
      expect(wa.calls).toBeGreaterThan(0);
      const conns = await ok(call('get', '/platform/integrations-hub/connections?providerKey=SMTP', owner.token));
      expect(conns.items[0]).toMatchObject({ workspaceName: 'Alpha Co', providerKey: 'SMTP' });
      expect(conns.items[0].config).toBeUndefined();
      const paused = await ok(call('post', `/platform/integrations-hub/connections/${conns.items[0].id}/pause`, owner.token, { reason: REASON }));
      expect(paused.status).toBe('DISABLED');
      const audit = await prisma.platformAuditLog.count({ where: { action: { startsWith: 'integrations_hub.' } } });
      expect(audit).toBeGreaterThanOrEqual(3);
    });

    it('disconnecting a workspace channel erases its credentials', async () => {
      const list = await ok(call('get', `${hub(a.ws)}/connections`, a.token));
      const wa = list.find((c: any) => c.providerKey === 'WHATSAPP_CLOUD');
      await ok(call('delete', `${hub(a.ws)}/connections/${wa.id}`, a.token));
      const row = await prisma.integrationConnection.findUniqueOrThrow({ where: { id: wa.id } });
      expect([row.status, row.credentialsEncrypted]).toEqual(['DISCONNECTED', null]);
      // A new connection is possible after disconnecting
      const again = await ok(call('post', `${hub(a.ws)}/whatsapp`, a.token, { wabaId: WA_WABA, phoneNumberId: WA_PHONE_ID, accessToken: 'wa-token', appSecret: APP_SECRET }));
      expect(again.status).toBe('PENDING');
    });
  });
});
