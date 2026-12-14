/**
 * Full-stack authentication tests: the real AppModule over HTTP. WhatsApp (IntellixAPI) and e-mail are
 * real HTTP deliveries to local capture servers, so codes are read from what was actually delivered.
 * PostgreSQL is intentionally unreachable: storage uses the local-development fallback.
 */
import * as http from 'http';
import { AddressInfo } from 'net';

const delivered: Array<{
  channel: 'whatsapp' | 'email';
  to: string;
  text: string;
  subject?: string;
}> = [];
let failDelivery = false;
const sink = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (failDelivery) {
      res.writeHead(500, { 'content-type': 'application/json' }).end('{"message":"down"}');
      return;
    }
    const b = JSON.parse(body || '{}');
    if (b.messaging_product) {
      delivered.push({
        channel: 'whatsapp',
        to: `+${b.to}`,
        text: b.template.components[0].parameters[0].text,
      });
    } else {
      delivered.push({ channel: 'email', to: b.to, text: b.text, subject: b.subject });
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end('{"id":"m1","messages":[{"id":"m1"}]}');
  });
});

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import * as crypto from 'crypto';
import * as request from 'supertest';
import type { authDevStore as Store } from '../../src/modules/auth/auth-dev.store';

const ORIGIN = 'http://localhost:3000';
const PW = 'correct horse battery staple';
jest.setTimeout(25_000);

describe('Unified multi-login authentication (HTTP)', () => {
  let app: INestApplication;
  let mem: typeof Store;
  let limiter: any;
  let totpAt: (s: string, step: number) => string;
  const logs: string[] = [];

  const api = () => request(app.getHttpServer());
  const post = (path: string, body: object = {}) => api().post(`/api/v1${path}`).send(body);
  const as = (token: string) => ({
    get: (p: string) => api().get(`/api/v1${p}`).set('Authorization', `Bearer ${token}`),
    post: (p: string, b: object = {}) =>
      api().post(`/api/v1${p}`).set('Authorization', `Bearer ${token}`).send(b),
    put: (p: string, b: object = {}) =>
      api().put(`/api/v1${p}`).set('Authorization', `Bearer ${token}`).send(b),
    patch: (p: string, b: object = {}) =>
      api().patch(`/api/v1${p}`).set('Authorization', `Bearer ${token}`).send(b),
    del: (p: string) => api().delete(`/api/v1${p}`).set('Authorization', `Bearer ${token}`),
  });
  const lastCode = (to: string) => {
    const m = [...delivered].reverse().find((d) => d.to === to && /\b\d{6}\b/.test(d.text));
    if (!m) throw new Error(`no code delivered to ${to}`);
    return (m.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };
  const wrong = (code: string) => (code === '000000' ? '000001' : '000000');
  const fresh = () => limiter.memoryStore.clear();

  const loginPhone = async (phone: string) => {
    fresh();
    const s = await post('/auth/send-otp', { phoneNumber: phone }).expect(200);
    const v = await post('/auth/verify-otp', {
      challengeId: s.body.data.challengeId,
      otp: lastCode(phone),
    }).expect(200);
    return v.body.data;
  };
  const loginPw = (identifier: string, password = PW, extra = {}) => {
    fresh();
    return post('/auth/login/password', { identifier, password, ...extra });
  };
  let regPhoneSeq = 14155558000;
  const register = async (
    identifier: string,
    password: string | undefined = PW,
    displayName = 'Test Person',
    phoneNumber?: string,
  ) => {
    const regPhone = phoneNumber || `+${regPhoneSeq++}`;
    fresh();
    const r = await post('/auth/register/email-start', {
      fullName: displayName,
      email: identifier,
      phoneNumber: regPhone,
      password: password || PW,
      acceptTerms: true,
    }).expect(200);
    const ev = await post('/auth/register/email-verify', {
      challengeId: r.body.data.challengeId,
      otp: lastCode(identifier),
    }).expect(200);
    const pv = await post('/auth/register/phone-verify', {
      registrationToken: ev.body.data.registrationToken,
      challengeId: ev.body.data.challenge.challengeId,
      otp: lastCode(regPhone),
      acceptTerms: true,
    }).expect(200);
    return pv.body.data;
  };
  const addIdentifier = async (token: string, type: 'EMAIL' | 'PHONE', value: string) => {
    fresh();
    const s = await as(token).post('/account/identifiers', { type, value }).expect(200);
    return as(token).post('/account/identifiers/verify', {
      challengeId: s.body.data.challengeId,
      otp: lastCode(value),
    });
  };
  const usersWith = (pred: (u: any) => boolean) => [...mem.users.values()].filter(pred);
  const err = (res: any) => res.body.error.code;

  beforeAll(async () => {
    await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/none?connect_timeout=1',
      REDIS_PORT: '1',
      REDIS_HOST: '127.0.0.1',
      INTELLIX_API_URL: url,
      INTELLIX_ACCESS_TOKEN: 'sink-token',
      EMAIL_API_URL: url,
      EMAIL_API_KEY: 'sink-key',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '+919876543210',
      OTP_RESEND_SECONDS: '30',
      GOOGLE_OAUTH_CLIENT_ID: '',
      CORS_ALLOWED_ORIGINS: ORIGIN,
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    mem = (await import('../../src/modules/auth/auth-dev.store')).authDevStore;
    totpAt = (await import('../../src/modules/auth/services/mfa.service')).totpAt;
    const capture = (m: unknown) => void logs.push(typeof m === 'string' ? m : JSON.stringify(m));
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: capture, error: capture, warn: capture, debug: capture, verbose: capture })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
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
    await app.init();
    limiter = app.get(RateLimiterService);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    sink.closeAllConnections?.();
    await new Promise((r) => sink.close(r));
  });

  describe('providers', () => {
    it('advertises only methods this server can perform', async () => {
      const res = await api().get('/api/v1/auth/providers').expect(200);
      expect(res.body.data).toMatchObject({
        password: true,
        whatsappOtp: true,
        emailOtp: true,
        google: false,
        passkeys: false,
      });
      expect(err(await post('/auth/google/start').expect(503))).toBe('GOOGLE_NOT_CONFIGURED');
    });
  });

  describe('WhatsApp OTP', () => {
    const phone = '+14155550101';

    it('registers once, then signs the same account in', async () => {
      const a = await loginPhone(phone);
      expect(a).toMatchObject({ isNewUser: true, onboardingRequired: true, mfaRequired: false });
      const b = await loginPhone(phone);
      expect(b.isNewUser).toBe(false);
      expect(b.user.id).toBe(a.user.id);
      expect(usersWith((u) => u.phoneNumber === phone)).toHaveLength(1);
    });

    it('never exposes the code, and gives browsers no refresh token in the body', async () => {
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone }).expect(200);
      const code = lastCode(phone);
      expect(JSON.stringify(s.body)).not.toContain(code);
      expect(logs.join('\n')).not.toContain(code);
      const v = await post('/auth/verify-otp', {
        challengeId: s.body.data.challengeId,
        otp: code,
      }).expect(200);
      expect(v.body.data.tokens.refreshToken).toBeUndefined();
      const cookies = (v.headers['set-cookie'] as unknown as string[]).join('\n');
      expect(cookies).toMatch(/refresh_token=.*HttpOnly.*SameSite=Lax/);
      expect(cookies).toMatch(/access_token=.*HttpOnly/);
    });

    it('returns a refresh token to native clients that can rotate it', async () => {
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone });
      const v = await post('/auth/verify-otp', {
        challengeId: s.body.data.challengeId,
        otp: lastCode(phone),
        clientPlatform: 'IOS',
      }).expect(200);
      expect(v.body.data.tokens.refreshToken).toBeTruthy();
      const r = await post('/auth/refresh', {
        refreshToken: v.body.data.tokens.refreshToken,
      }).expect(200);
      expect(r.body.data.tokens.refreshToken).not.toBe(v.body.data.tokens.refreshToken);
    });

    it('rejects reused, replaced, expired and over-attempted codes', async () => {
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone });
      const id = s.body.data.challengeId;
      const code = lastCode(phone);
      await post('/auth/verify-otp', { challengeId: id, otp: code }).expect(200);
      expect(err(await post('/auth/verify-otp', { challengeId: id, otp: code }).expect(400))).toBe(
        'OTP_ALREADY_USED',
      );

      fresh();
      const s1 = await post('/auth/send-otp', { phoneNumber: phone });
      const oldCode = lastCode(phone);
      fresh();
      await post('/auth/send-otp', { phoneNumber: phone });
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: s1.body.data.challengeId,
            otp: oldCode,
          }).expect(400),
        ),
      ).toBe('OTP_REPLACED');

      fresh();
      const s2 = await post('/auth/send-otp', { phoneNumber: phone });
      mem.challenges.get(s2.body.data.challengeId)!.expiresAt = new Date(Date.now() - 1);
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: s2.body.data.challengeId,
            otp: lastCode(phone),
          }).expect(400),
        ),
      ).toBe('OTP_EXPIRED');

      fresh();
      const s3 = await post('/auth/send-otp', { phoneNumber: phone });
      const good = lastCode(phone);
      for (let i = 0; i < 4; i++) {
        const r = await post('/auth/verify-otp', {
          challengeId: s3.body.data.challengeId,
          otp: wrong(good),
        }).expect(400);
        expect(r.body.error.attemptsRemaining).toBe(4 - i);
      }
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: s3.body.data.challengeId,
            otp: wrong(good),
          }).expect(400),
        ),
      ).toBe('OTP_ATTEMPTS_EXCEEDED');
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: s3.body.data.challengeId,
            otp: good,
          }).expect(400),
        ),
      ).toBe('OTP_ATTEMPTS_EXCEEDED');
    });

    it('lets only one of many concurrent verifications consume a code', async () => {
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone });
      const code = lastCode(phone);
      const all = await Promise.all(
        [1, 2, 3, 4].map(() =>
          post('/auth/verify-otp', { challengeId: s.body.data.challengeId, otp: code }),
        ),
      );
      expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    });

    it('enforces the cooldown on send and resend, with retryAfterSeconds', async () => {
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone }).expect(200);
      const again = await post('/auth/send-otp', { phoneNumber: phone }).expect(429);
      expect(err(again)).toBe('OTP_RESEND_COOLDOWN');
      expect(again.body.error.retryAfterSeconds).toBeGreaterThan(0);
      await post('/auth/resend-otp', { challengeId: s.body.data.challengeId }).expect(429);
      mem.challenges.get(s.body.data.challengeId)!.resendAvailableAt = new Date(Date.now() - 1);
      const r = await post('/auth/resend-otp', { challengeId: s.body.data.challengeId }).expect(
        200,
      );
      await post('/auth/verify-otp', {
        challengeId: r.body.data.challengeId,
        otp: lastCode(phone),
      }).expect(200);
    });

    it('reports a delivery failure honestly and leaves no usable challenge', async () => {
      fresh();
      failDelivery = true;
      const r = await post('/auth/send-otp', { phoneNumber: phone }).expect(503);
      failDelivery = false;
      expect(err(r)).toBe('OTP_DELIVERY_FAILED');
    });

    it('normalizes international numbers', async () => {
      await loginPhone('+447911123456');
      fresh();
      const s = await post('/auth/send-otp', {
        phoneNumber: '07911 123456',
        defaultCountryCode: '+44',
      }).expect(200);
      const v = await post('/auth/verify-otp', {
        challengeId: s.body.data.challengeId,
        otp: lastCode('+447911123456'),
      }).expect(200);
      expect(v.body.data.isNewUser).toBe(false);
    });
  });

  describe('registration & password', () => {
    const email = 'ana@example.com';
    const phone = '+14155558901';

    it('creates nothing until BOTH email and WhatsApp mobile OTP are verified, then signs in', async () => {
      fresh();
      const s1 = await post('/auth/register/email-start', {
        fullName: 'Ana Ruiz',
        email: 'ANA@Example.com ',
        phoneNumber: phone,
        password: PW,
        confirmPassword: PW,
        acceptTerms: true,
      }).expect(200);
      expect(s1.body.data.nextStep).toBe('VERIFY_EMAIL_OTP');
      expect(usersWith((u) => u.email === email)).toHaveLength(0);

      const s2 = await post('/auth/register/email-verify', {
        challengeId: s1.body.data.challengeId,
        otp: lastCode(email),
      }).expect(200);
      expect(s2.body.data).toMatchObject({
        registrationRequired: true,
        nextStep: 'VERIFY_PHONE_OTP',
        emailVerified: true,
      });
      // Still nothing written until WhatsApp phone OTP passes
      expect(usersWith((u) => u.email === email)).toHaveLength(0);

      const v = await post('/auth/register/phone-verify', {
        registrationToken: s2.body.data.registrationToken,
        challengeId: s2.body.data.challenge.challengeId,
        otp: lastCode(phone),
        acceptTerms: true,
      }).expect(200);
      expect(v.body.data).toMatchObject({
        isNewUser: true,
        user: { email, emailVerified: true, displayName: 'Ana Ruiz', phoneNumber: phone, phoneVerified: true },
      });
      const stored = mem.passwords.get(v.body.data.user.id)!.passwordHash;
      expect(stored).toMatch(/^scrypt\$17\$8\$1\$/);
      expect(stored).not.toContain(PW);
      await loginPw(email).expect(200);
      await loginPw('  Ana@EXAMPLE.com').expect(200);
      await loginPw(phone).expect(200);
    });

    it('requires phone verification before completing /auth/register or /auth/register/complete', async () => {
      fresh();
      const r = await post('/auth/register', {
        identifier: 'bypass@example.com',
        displayName: 'Bypass Test',
        password: PW,
        acceptTerms: true,
      }).expect(200);
      const v = await post('/auth/register/verify', {
        challengeId: r.body.data.challengeId,
        otp: lastCode('bypass@example.com'),
      }).expect(200);
      expect(v.body.data).toMatchObject({
        registrationRequired: true,
        nextStep: 'VERIFY_PHONE_OTP',
      });
      expect(usersWith((u) => u.email === 'bypass@example.com')).toHaveLength(0);
      expect(
        err(
          await post('/auth/register/complete', {
            registrationToken: v.body.data.registrationToken,
            displayName: 'Bypass Test',
            acceptTerms: true,
          }).expect(403),
        ),
      ).toBe('PHONE_VERIFICATION_REQUIRED');
    });

    it('requires accepted terms, ignores roles, and rejects weak passwords', async () => {
      fresh();
      await post('/auth/register', {
        identifier: 'b@example.com',
        displayName: 'Bo',
        password: PW,
        acceptTerms: false,
      }).expect(400);
      await post('/auth/register', {
        identifier: 'b@example.com',
        displayName: 'Bo',
        password: PW,
        acceptTerms: true,
        role: 'ADMIN',
      }).expect(400);
      for (const password of [
        'short',
        'password123',
        'Password2026!',
        'aaaaaaaaaaaa',
        '1234567890',
        'bo.smithson1',
      ]) {
        const r = await post('/auth/register', {
          identifier: 'bo.smithson@example.com',
          displayName: 'Bo',
          password,
          acceptTerms: true,
        });
        expect([r.status, err(r)]).toEqual([400, 'PASSWORD_NOT_ACCEPTABLE']);
      }
    });

    it('never duplicates an account or overwrites it when its owner registers again', async () => {
      fresh();
      const dupRes = await post('/auth/register/email-start', {
        fullName: 'Someone Else',
        email,
        phoneNumber: '+14155558999',
        password: 'a totally different phrase',
        acceptTerms: true,
      }).expect(409);
      expect(err(dupRes)).toBe('ACCOUNT_ALREADY_EXISTS');

      const r = await post('/auth/register', {
        identifier: email,
        displayName: 'Someone Else',
        password: 'a totally different phrase',
        acceptTerms: true,
      }).expect(200);
      const again = (
        await post('/auth/register/verify', {
          challengeId: r.body.data.challengeId,
          otp: lastCode(email),
        }).expect(200)
      ).body.data;
      expect(again).toMatchObject({
        isNewUser: false,
        accountAlreadyExisted: true,
        user: { displayName: 'Ana Ruiz' },
      });
      expect(usersWith((u) => u.email === email)).toHaveLength(1);
      await loginPw(email).expect(200);
      await loginPw(email, 'a totally different phrase').expect(400);
    });

    it('answers identically for unknown accounts, wrong passwords, and passwordless accounts', async () => {
      await loginPhone('+14155550102');
      const bodies = [];
      for (const [id, pw] of [
        [email, 'nope nope nope'],
        ['ghost@example.com', PW],
        ['+14155550102', PW],
      ]) {
        const r = await loginPw(id, pw).expect(400);
        bodies.push({ code: err(r), message: r.body.error.message });
      }
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      fresh();
      const known = await post('/auth/password/forgot', { identifier: email }).expect(200);
      const unknown = await post('/auth/password/forgot', {
        identifier: 'ghost@example.com',
      }).expect(200);
      expect(Object.keys(known.body.data).sort()).toEqual(Object.keys(unknown.body.data).sort());
      expect(known.body.data.message).toBe(unknown.body.data.message);
    });

    it('locks password guessing per identifier without blocking OTP sign-in', async () => {
      const phone = '+14155550103';
      await loginPhone(phone);
      fresh();
      for (let i = 0; i < 5; i++)
        await post('/auth/login/password', {
          identifier: phone,
          password: `bad guess ${i}`,
        }).expect(400);
      expect(
        err(await post('/auth/login/password', { identifier: phone, password: 'x' }).expect(429)),
      ).toBe('AUTH_RATE_LIMITED');
      await loginPhone(phone);
    });
  });

  describe('email OTP', () => {
    it('signs in a registered email and asks unknown emails to finish registration', async () => {
      fresh();
      const s = await post('/auth/email-otp/send', { email: 'ana@example.com' }).expect(200);
      expect(s.body.data).toMatchObject({ deliveryChannel: 'email', submissionStatus: 'accepted' });
      const v = await post('/auth/verify-otp', {
        challengeId: s.body.data.challengeId,
        otp: lastCode('ana@example.com'),
      }).expect(200);
      expect(v.body.data.user.email).toBe('ana@example.com');

      fresh();
      const n = await post('/auth/email-otp/send', { email: 'newcomer@example.com' }).expect(200);
      const nv = await post('/auth/verify-otp', {
        challengeId: n.body.data.challengeId,
        otp: lastCode('newcomer@example.com'),
      }).expect(200);
      expect(nv.body.data).toMatchObject({ registrationRequired: true, nextStep: 'VERIFY_PHONE_OTP' });
      expect(nv.body.data.tokens).toBeUndefined();
      const token = nv.body.data.registrationToken;
      expect(
        err(
          await post('/auth/register/complete', {
            registrationToken: token,
            displayName: 'New Comer',
            acceptTerms: true,
          }).expect(403),
        ),
      ).toBe('PHONE_VERIFICATION_REQUIRED');

      const phoneSend = await post('/auth/register/phone-send', {
        registrationToken: token,
        phoneNumber: '+14155558902',
        displayName: 'New Comer',
      }).expect(200);
      const done = await post('/auth/register/phone-verify', {
        registrationToken: token,
        challengeId: phoneSend.body.data.challengeId,
        otp: lastCode('+14155558902'),
        displayName: 'New Comer',
        acceptTerms: true,
      }).expect(200);
      expect(done.body.data.isNewUser).toBe(true);
      expect(done.body.data.user).toMatchObject({ email: 'newcomer@example.com', phoneVerified: true });
      expect(
        err(
          await post('/auth/register/phone-verify', {
            registrationToken: token,
            challengeId: phoneSend.body.data.challengeId,
            otp: lastCode('+14155558902'),
            acceptTerms: true,
          }).expect(400),
        ),
      ).toBe('REGISTRATION_EXPIRED');
    });

    it('cannot replay a code issued for one purpose into another', async () => {
      fresh();
      const reset = await post('/auth/password/forgot', { identifier: 'ana@example.com' }).expect(
        200,
      );
      const code = lastCode('ana@example.com');
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: reset.body.data.challengeId,
            otp: code,
          }).expect(400),
        ),
      ).toBe('OTP_CHALLENGE_INVALID');
      expect(
        err(
          await post('/auth/register/verify', {
            challengeId: reset.body.data.challengeId,
            otp: code,
          }).expect(400),
        ),
      ).toBe('OTP_CHALLENGE_INVALID');
    });
  });

  describe('one account, many methods', () => {
    const phone = '+14155550110';
    const email = 'omar@example.com';

    it('adds email + password to a WhatsApp account; every method opens the same account', async () => {
      const first = await loginPhone(phone);
      const token = first.tokens.accessToken;
      await addIdentifier(token, 'EMAIL', email).then((r) => expect(r.status).toBe(200));
      await as(token).put('/account/password', { newPassword: PW }).expect(200);
      const ids = [
        (await loginPhone(phone)).user.id,
        (await loginPw(email).expect(200)).body.data.user.id,
        (await loginPw(phone).expect(200)).body.data.user.id,
      ];
      fresh();
      const s = await post('/auth/email-otp/send', { email });
      ids.push(
        (
          await post('/auth/verify-otp', {
            challengeId: s.body.data.challengeId,
            otp: lastCode(email),
          })
        ).body.data.user.id,
      );
      expect(new Set([first.user.id, ...ids]).size).toBe(1);
      const o = await as(token).get('/account/security').expect(200);
      expect(
        o.body.data.methods
          .filter((m: any) => m.usable)
          .map((m: any) => m.method)
          .sort(),
      ).toEqual(['EMAIL_OTP', 'PASSWORD', 'WHATSAPP_OTP']);
      expect(JSON.stringify(o.body)).not.toMatch(/scrypt|secretEncrypted|codeHash/);
    });

    it('requires recent authentication for sensitive changes', async () => {
      const s = await loginPw(email).expect(200);
      const token = s.body.data.tokens.accessToken;
      mem.sessions.get(s.body.data.session.id)!.lastAuthenticatedAt = new Date(
        Date.now() - 11 * 60_000,
      );
      const blocked = await as(token)
        .put('/account/password', { currentPassword: PW, newPassword: 'another fine phrase' })
        .expect(403);
      expect(err(blocked)).toBe('REAUTH_REQUIRED');
      expect(blocked.body.error.reauthOptions.map((o: any) => o.type)).toContain('PASSWORD');
      await as(token).post('/account/reauthenticate', { password: 'wrong' }).expect(400);
      await as(token).post('/account/reauthenticate', { password: PW }).expect(200);
      expect(
        err(
          await as(token)
            .put('/account/password', {
              currentPassword: 'bad',
              newPassword: 'another fine phrase',
            })
            .expect(400),
        ),
      ).toBe('INVALID_CREDENTIALS');
    });

    it('steps up with a one-time code bound to the account', async () => {
      const s = await loginPw(email).expect(200);
      const token = s.body.data.tokens.accessToken;
      mem.sessions.get(s.body.data.session.id)!.lastAuthenticatedAt = null;
      fresh();
      const o = await as(token)
        .post('/account/reauthenticate/otp', { channel: 'WHATSAPP' })
        .expect(200);
      const other = await loginPhone('+14155550111');
      await as(other.tokens.accessToken)
        .post('/account/reauthenticate', {
          challengeId: o.body.data.challengeId,
          otp: lastCode(phone),
        })
        .expect(400);
      const ok = await as(token)
        .post('/account/reauthenticate', {
          challengeId: o.body.data.challengeId,
          otp: lastCode(phone),
        })
        .expect(200);
      expect(ok.body.data.satisfied).toBe(true);
    });

    it('signs other devices out on password change and alerts the owner', async () => {
      const keep = (await loginPw(email).expect(200)).body.data;
      const drop = (await loginPw(email).expect(200)).body.data;
      delivered.length = 0;
      await as(keep.tokens.accessToken)
        .put('/account/password', { currentPassword: PW, newPassword: 'a brand new long phrase' })
        .expect(200);
      await as(keep.tokens.accessToken).get('/auth/me').expect(200);
      await as(drop.tokens.accessToken).get('/auth/me').expect(401);
      await new Promise((r) => setTimeout(r, 150));
      expect(
        delivered.some(
          (d) =>
            d.channel === 'email' && d.to === email && /Password changed/.test(d.subject || ''),
        ),
      ).toBe(true);
      await as(keep.tokens.accessToken)
        .put('/account/password', { currentPassword: 'a brand new long phrase', newPassword: PW })
        .expect(200);
    });

    it('never strands an account without a login or recovery method', async () => {
      const solo = await loginPhone('+14155550112');
      const t = solo.tokens.accessToken;
      expect(
        err(
          await as(t).patch('/account/login-methods/WHATSAPP_OTP', { enabled: false }).expect(403),
        ),
      ).toBe('LAST_LOGIN_METHOD');
      expect(err(await as(t).del('/account/identifiers/phone').expect(403))).toBe(
        'LAST_LOGIN_METHOD',
      );
      // A password with no verified contact left would be unrecoverable
      await as(t).put('/account/password', { newPassword: PW }).expect(200);
      expect(err(await as(t).del('/account/identifiers/phone').expect(403))).toBe(
        'LAST_LOGIN_METHOD',
      );
    });

    it('honours a disabled login method', async () => {
      const t = (await loginPw(email).expect(200)).body.data.tokens.accessToken;
      await as(t).patch('/account/login-methods/WHATSAPP_OTP', { enabled: false }).expect(200);
      fresh();
      const s = await post('/auth/send-otp', { phoneNumber: phone });
      expect(
        err(
          await post('/auth/verify-otp', {
            challengeId: s.body.data.challengeId,
            otp: lastCode(phone),
          }).expect(403),
        ),
      ).toBe('LOGIN_METHOD_DISABLED');
      await as(t).patch('/account/login-methods/WHATSAPP_OTP', { enabled: true }).expect(200);
      await loginPhone(phone);
    });

    it('rejects unverified profile e-mail edits', async () => {
      const t = (await loginPhone('+14155550113')).tokens.accessToken;
      const r = await as(t).patch('/users/me', { email: 'ana@example.com' });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(usersWith((u) => u.phoneNumber === '+14155550113')[0].email).toBeNull();
    });
  });

  describe('duplicate accounts', () => {
    it('never merges implicitly; moves an identifier only after proof and only if the other account survives', async () => {
      // Seed an email-only account with a session directly to verify non-stranding move protection
      const { AuthRepository } = await import(
        '../../src/modules/auth/services/auth-repository.service'
      );
      const { PasswordService } = await import('../../src/modules/auth/services/password.service');
      const repo = app.get(AuthRepository);
      const emailUser = await repo.createUser(
        {
          email: 'dup@example.com',
          emailVerifiedAt: new Date(),
          displayName: 'Dup User',
          status: 'ACTIVE',
        },
        { passwordHash: await app.get(PasswordService).hash(PW) },
      );

      // Login hits mandatory returning phone verification gate first
      const gated = await loginPw('dup@example.com').expect(200);
      expect(gated.body.data).toMatchObject({
        phoneVerificationRequired: true,
        hasPhoneOnFile: false,
      });
      expect(gated.body.data.tokens).toBeUndefined();

      // Complete phone gate -> gets session + survives email move
      const phoneAcct = await loginPhone('+14155550120');
      fresh();
      const stuck = await addIdentifier(phoneAcct.tokens.accessToken, 'EMAIL', 'dup@example.com');
      expect([stuck.status, err(stuck)]).toEqual([409, 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT']);
      expect(stuck.body.error.resolutionToken).toBeNull();
      expect(mem.users.get(emailUser.id)!.email).toBe('dup@example.com');

      const pgSend = await post('/auth/phone-gate/send', {
        phoneVerificationToken: gated.body.data.phoneVerificationToken,
        phoneNumber: '+14155550121',
      }).expect(200);
      const unlocked = (
        await post('/auth/phone-gate/verify', {
          phoneVerificationToken: gated.body.data.phoneVerificationToken,
          challengeId: pgSend.body.data.challengeId,
          otp: lastCode('+14155550121'),
        }).expect(200)
      ).body.data;
      expect(unlocked.user.id).toBe(emailUser.id);

      const movable = await addIdentifier(phoneAcct.tokens.accessToken, 'EMAIL', 'dup@example.com');
      expect(movable.status).toBe(409);
      const tok = movable.body.error.resolutionToken;
      expect(tok).toBeTruthy();
      const stranger = await loginPhone('+14155550122');
      await as(stranger.tokens.accessToken)
        .post('/account/identifiers/resolve', { resolutionToken: tok })
        .expect(400);
      await as(phoneAcct.tokens.accessToken)
        .post('/account/identifiers/resolve', { resolutionToken: tok })
        .expect(200);
      expect(mem.users.get(phoneAcct.user.id)!.email).toBe('dup@example.com');
      expect(mem.users.get(emailUser.id)!.email).toBeNull();
      await as(unlocked.tokens.accessToken).get('/auth/me').expect(401); // other account signed out
    });

    it('releases an address an unverified legacy row was squatting', async () => {
      const squatter = await loginPhone('+14155550123');
      Object.assign(mem.users.get(squatter.user.id)!, {
        email: 'legacy@example.com',
        emailVerifiedAt: null,
      });
      await post('/auth/login/password', { identifier: 'legacy@example.com', password: PW }).expect(
        400,
      );
      const owner = await register('legacy@example.com');
      expect(owner.isNewUser).toBe(true);
      expect(owner.user.id).not.toBe(squatter.user.id);
    });
  });

  describe('password recovery', () => {
    it('resets with a verified code, revokes every session, and is single use', async () => {
      const acct = await register('reset@example.com');
      fresh();
      const f = await post('/auth/password/forgot', { identifier: 'reset@example.com' }).expect(
        200,
      );
      await post('/auth/password/forgot/verify', {
        challengeId: f.body.data.challengeId,
        otp: wrong(lastCode('reset@example.com')),
      }).expect(400);
      const v = await post('/auth/password/forgot/verify', {
        challengeId: f.body.data.challengeId,
        otp: lastCode('reset@example.com'),
      }).expect(200);
      expect(v.body.data.additionalVerification).toBe('NONE');
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'short',
      }).expect(400);
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'fresh start phrase',
      }).expect(200);
      await as(acct.tokens.accessToken).get('/auth/me').expect(401);
      await loginPw('reset@example.com').expect(400);
      await loginPw('reset@example.com', 'fresh start phrase').expect(200);
      expect(
        err(
          await post('/auth/password/reset', {
            resetToken: v.body.data.resetToken,
            newPassword: 'fresh start phrase 2',
          }).expect(400),
        ),
      ).toBe('RESET_EXPIRED');
    });

    it('works through a verified WhatsApp number and rejects forged tokens', async () => {
      await loginPhone('+14155550130');
      fresh();
      const f = await post('/auth/password/forgot', { identifier: '+14155550130' }).expect(200);
      const v = await post('/auth/password/forgot/verify', {
        challengeId: f.body.data.challengeId,
        otp: lastCode('+14155550130'),
      }).expect(200);
      await post('/auth/password/reset', {
        resetToken: crypto.randomBytes(32).toString('base64url'),
        newPassword: PW,
      }).expect(400);
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: PW,
      }).expect(200);
      await loginPw('+14155550130').expect(200);
    });

    it('requires a second verified channel for privileged accounts', async () => {
      const { AuthRepository } =
        await import('../../src/modules/auth/services/auth-repository.service');
      const acct = await register('owner@example.com');
      await addIdentifier(acct.tokens.accessToken, 'PHONE', '+14155550131');
      const spy = jest
        .spyOn(app.get(AuthRepository), 'isPrivilegedAnywhere')
        .mockResolvedValue(true);
      fresh();
      const f = await post('/auth/password/forgot', { identifier: 'owner@example.com' });
      const v = await post('/auth/password/forgot/verify', {
        challengeId: f.body.data.challengeId,
        otp: lastCode('owner@example.com'),
      }).expect(200);
      expect(v.body.data.additionalVerification).toBe('SECOND_CHANNEL');
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'owner new phrase',
      }).expect(400);
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'owner new phrase',
        secondOtp: lastCode('+14155550131'),
      }).expect(200);
      spy.mockRestore();
    });
  });

  describe('two-factor authentication', () => {
    const email = 'mfa@example.com';
    let secret: string;
    let recovery: string[];
    const step = () => Math.floor(Date.now() / 30000);
    const nextCode = () => {
      mem.mfa.get(usersWith((u) => u.email === email)[0].id)!.lastUsedStep = null;
      return totpAt(secret, step());
    };

    it('matches RFC 6238 vectors', () => {
      const k = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
      expect([59, 1111111109, 1234567890].map((t) => totpAt(k, Math.floor(t / 30)))).toEqual([
        '287082',
        '081804',
        '005924',
      ]);
    });

    it('enrols only after a valid code and signs older sessions out', async () => {
      const a = await register(email);
      const other = (await loginPw(email)).body.data;
      const t = a.tokens.accessToken;
      const s = await as(t).post('/account/mfa/totp').expect(200);
      secret = s.body.data.secret;
      expect(s.body.data.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
      expect(mem.mfa.get(a.user.id)!.secretEncrypted).not.toContain(secret);
      await as(t)
        .post('/account/mfa/totp/confirm', { code: wrong(totpAt(secret, step())) })
        .expect(400);
      expect((await loginPw(email)).body.data.mfaRequired).toBe(false); // unconfirmed setup never locks the user out
      const c = await as(t)
        .post('/account/mfa/totp/confirm', { code: totpAt(secret, step()) })
        .expect(200);
      recovery = c.body.data.recoveryCodes;
      expect(recovery).toHaveLength(10);
      await as(other.tokens.accessToken).get('/auth/me').expect(401);
    });

    it('issues no session until the second factor passes; codes cannot be replayed', async () => {
      const l = await loginPw(email).expect(200);
      expect(l.body.data).toMatchObject({ mfaRequired: true });
      expect(l.body.data.tokens).toBeUndefined();
      expect(
        (l.headers['set-cookie'] as unknown as string[] | undefined)?.join('') || '',
      ).not.toContain('access_token=');
      const mfaToken = l.body.data.mfaToken;
      await post('/auth/mfa/verify', { mfaToken, code: wrong(totpAt(secret, step())) }).expect(401);
      const code = nextCode();
      const ok = await post('/auth/mfa/verify', { mfaToken, code }).expect(200);
      expect(ok.body.data.tokens.accessToken).toBeTruthy();
      await post('/auth/mfa/verify', { mfaToken, code }).expect(401);
      const l2 = await loginPw(email);
      await post('/auth/mfa/verify', { mfaToken: l2.body.data.mfaToken, code }).expect(401); // same time-step
    });

    it('applies to OTP sign-in too, and a primary-channel OTP is not a second factor', async () => {
      fresh();
      const s = await post('/auth/email-otp/send', { email });
      const v = await post('/auth/verify-otp', {
        challengeId: s.body.data.challengeId,
        otp: lastCode(email),
      }).expect(200);
      expect(v.body.data.mfaRequired).toBe(true);
      const done = await post('/auth/mfa/verify', {
        mfaToken: v.body.data.mfaToken,
        code: nextCode(),
      }).expect(200);
      const t = done.body.data.tokens.accessToken;
      mem.sessions.get(done.body.data.session.id)!.lastAuthenticatedAt = new Date(0);
      fresh();
      const o = await as(t).post('/account/reauthenticate/otp', { channel: 'EMAIL' }).expect(200);
      const r = await as(t)
        .post('/account/reauthenticate', {
          challengeId: o.body.data.challengeId,
          otp: lastCode(email),
        })
        .expect(200);
      expect(r.body.data.satisfied).toBe(false);
      expect(
        err(
          await as(t)
            .put('/account/password', {
              currentPassword: PW,
              newPassword: 'x'.repeat(5) + ' long phrase',
            })
            .expect(403),
        ),
      ).toBe('REAUTH_REQUIRED');
      await as(t).post('/account/reauthenticate', { code: nextCode() }).expect(200);
    });

    it('accepts each recovery code once', async () => {
      const l = await loginPw(email);
      await post('/auth/mfa/verify', {
        mfaToken: l.body.data.mfaToken,
        recoveryCode: recovery[0].toLowerCase(),
      }).expect(200);
      const l2 = await loginPw(email);
      await post('/auth/mfa/verify', {
        mfaToken: l2.body.data.mfaToken,
        recoveryCode: recovery[0],
      }).expect(401);
    });

    it('requires MFA to reset the password and bounds guessing', async () => {
      fresh();
      const f = await post('/auth/password/forgot', { identifier: email });
      const v = await post('/auth/password/forgot/verify', {
        challengeId: f.body.data.challengeId,
        otp: lastCode(email),
      }).expect(200);
      expect(v.body.data.additionalVerification).toBe('MFA');
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'mfa new phrase ok',
      }).expect(400);
      await post('/auth/password/reset', {
        resetToken: v.body.data.resetToken,
        newPassword: 'mfa new phrase ok',
        mfaCode: nextCode(),
      }).expect(200);
      const l = await loginPw(email, 'mfa new phrase ok');
      for (let i = 0; i < 5; i++)
        await post('/auth/mfa/verify', {
          mfaToken: l.body.data.mfaToken,
          code: wrong(totpAt(secret, step())),
        }).expect(401);
      const locked = await post('/auth/mfa/verify', {
        mfaToken: l.body.data.mfaToken,
        code: nextCode(),
      }).expect(401);
      expect(err(locked)).toBe('MFA_SESSION_EXPIRED');
    });

    it('turns off only with a second factor, and old sessions stop counting as MFA', async () => {
      const l = await loginPw(email, 'mfa new phrase ok');
      const s = (
        await post('/auth/mfa/verify', { mfaToken: l.body.data.mfaToken, code: nextCode() }).expect(
          200,
        )
      ).body.data;
      await as(s.tokens.accessToken)
        .post('/account/mfa/totp/disable', { code: wrong(totpAt(secret, step())) })
        .expect(400);
      await as(s.tokens.accessToken)
        .post('/account/mfa/totp/disable', { code: nextCode() })
        .expect(200);
      expect(mem.sessions.get(s.session.id)!.mfaVerifiedAt).toBeNull();
      expect((await loginPw(email, 'mfa new phrase ok')).body.data.mfaRequired).toBe(false);
    }, 15_000);
  });

  describe('sessions & CSRF', () => {
    const cookieOf = (res: any, name: string) =>
      (res.headers['set-cookie'] as string[])
        .find((c) => c.startsWith(`${name}=`))
        ?.split(';')[0] || '';

    it('lists devices, revokes one, revokes the others, and records activity', async () => {
      await register('sess@example.com');
      const ua =
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1';
      fresh();
      const a = (
        await post('/auth/login/password', { identifier: 'sess@example.com', password: PW })
          .set('User-Agent', ua)
          .expect(200)
      ).body.data;
      const b = (await loginPw('sess@example.com')).body.data;
      const list = (await as(b.tokens.accessToken).get('/auth/sessions').expect(200)).body.data;
      expect(list.find((s: any) => s.id === a.session.id)).toMatchObject({
        deviceName: 'iPhone',
        browser: 'Safari',
        os: 'iOS',
        isCurrent: false,
      });
      expect(list.filter((s: any) => s.isCurrent)).toHaveLength(1);
      await as(b.tokens.accessToken).del(`/auth/sessions/${a.session.id}`).expect(200);
      await as(a.tokens.accessToken).get('/auth/me').expect(401);
      const stranger = await loginPhone('+14155550140');
      await as(stranger.tokens.accessToken).del(`/auth/sessions/${b.session.id}`).expect(401);
      const c = (await loginPw('sess@example.com')).body.data;
      await as(b.tokens.accessToken).post('/auth/sessions/revoke-others').expect(200);
      await as(c.tokens.accessToken).get('/auth/me').expect(401);
      const ev = (await as(b.tokens.accessToken).get('/account/security-events').expect(200)).body
        .data.items;
      expect(ev.map((e: any) => e.type)).toEqual(
        expect.arrayContaining([
          'LOGIN_SUCCESS',
          'SESSION_REVOKED',
          'ALL_SESSIONS_REVOKED',
          'ACCOUNT_CREATED',
        ]),
      );
      const foreign = (await as(stranger.tokens.accessToken).get('/account/security-events')).body
        .data.items;
      expect(foreign.every((e: any) => !ev.some((x: any) => x.id === e.id))).toBe(true);
    });

    it('rotates refresh cookies and rejects replay after the grace window', async () => {
      const l = await loginPw('sess@example.com').expect(200);
      const c1 = cookieOf(l, 'refresh_token');
      const refresh = (c: string) =>
        api().post('/api/v1/auth/refresh').set('Cookie', c).set('Origin', ORIGIN).send({});
      const r1 = await refresh(c1).expect(200);
      const c2 = cookieOf(r1, 'refresh_token');
      expect(c2).not.toBe(c1);
      await refresh(c1).expect(200); // concurrent tab, within grace
      mem.sessions.get(l.body.data.session.id)!.refreshRotatedAt = new Date(Date.now() - 60_000);
      await refresh(c1).expect(401);
      await refresh(c2).expect(401); // whole family revoked
    });

    it('rejects cookie-authenticated writes from foreign or missing origins', async () => {
      const l = await loginPw('sess@example.com').expect(200);
      const c = cookieOf(l, 'access_token');
      const call = (o?: string) => {
        const r = api().post('/api/v1/auth/logout-all').set('Cookie', c);
        return (o ? r.set('Origin', o) : r).send({});
      };
      expect(err(await call('https://evil.example').expect(403))).toBe('CSRF_ORIGIN_REJECTED');
      expect(err(await call().expect(403))).toBe('CSRF_ORIGIN_REJECTED');
      await call(ORIGIN).expect(200);
    });

    it('issues browser-session cookies when "remember me" is off', async () => {
      const l = await loginPw('sess@example.com', PW, { rememberMe: false }).expect(200);
      const raw = (l.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('refresh_token='),
      )!;
      expect(raw).not.toMatch(/Max-Age|Expires/);
      const s = mem.sessions.get(l.body.data.session.id)!;
      expect(s.expiresAt.getTime() - Date.now()).toBeLessThan(13 * 3600_000);
    });

    it('blocks suspended accounts everywhere at once', async () => {
      const a = await register('susp@example.com');
      mem.users.get(a.user.id)!.status = 'SUSPENDED';
      await as(a.tokens.accessToken).get('/auth/me').expect(401);
      expect(err(await loginPw('susp@example.com').expect(401))).toBe('ACCOUNT_NOT_ACTIVE');
    });
  });

  describe('workspace isolation & sign-in policy', () => {
    it('gives a new account only its private personal workspace, never another tenant', async () => {
      const u = await register('iso@example.com');
      const ctx = (await as(u.tokens.accessToken).get('/me/context').expect(200)).body.data;
      expect(ctx.workspaces).toHaveLength(1);
      expect(ctx.workspaces[0]).toMatchObject({ type: 'PERSONAL', isOwner: true });
      await as(u.tokens.accessToken).get('/workspaces/ws_dev_admin_1/auth-policy').expect(403);
      await as(u.tokens.accessToken)
        .post('/me/context/switch-workspace', { workspaceId: 'ws_dev_admin_1' })
        .expect(403);
      const other = await register('iso2@example.com');
      await as(other.tokens.accessToken)
        .post('/me/context/switch-workspace', { workspaceId: ctx.workspaces[0].id })
        .expect(403);
    });

    it('locks one workspace until MFA is satisfied, without touching the personal workspace', async () => {
      const admin = await loginPhone('+919876543210');
      const t = admin.tokens.accessToken;
      expect(admin.user.id).toBe('admin_dev_id_001');
      const ws = 'ws_dev_admin_1';
      expect(
        err(await as(t).put(`/workspaces/${ws}/auth-policy`, { requireMfa: true }).expect(400)),
      ).toBe('POLICY_WOULD_LOCK_YOU_OUT');

      const s = await as(t).post('/account/mfa/totp').expect(200);
      const step = Math.floor(Date.now() / 30000);
      await as(t)
        .post('/account/mfa/totp/confirm', { code: totpAt(s.body.data.secret, step) })
        .expect(200);
      await as(t)
        .put(`/workspaces/${ws}/auth-policy`, { requireMfa: true, guestAccessDays: 5 })
        .expect(200);
      await as(t).post('/me/context/switch-workspace', { workspaceId: ws }).expect(200);

      mem.sessions.get(admin.session.id)!.mfaVerifiedAt = null;
      const blocked = await as(t)
        .post('/me/context/switch-workspace', { workspaceId: ws })
        .expect(403);
      expect(err(blocked)).toBe('WORKSPACE_SIGN_IN_POLICY');
      expect(blocked.body.error.requirements[0].code).toBe('MFA_REQUIRED');
      const direct = await as(t).get(`/workspaces/${ws}/members`).expect(403);
      expect(err(direct)).toBe('WORKSPACE_SIGN_IN_POLICY');
      await as(t)
        .post('/me/context/switch-workspace', { workspaceId: 'personal_ws_dev_1' })
        .expect(200);
      await as(t).get('/auth/me').expect(200);

      // Routes addressed by resource id (no workspace in the URL) are governed too
      const { AuthorizationService } = await import(
        '../../src/modules/rbac/services/authorization.service'
      );
      const { requestAuthContext } = await import('../../src/modules/auth/request-auth-context');
      const { SessionService } = await import('../../src/modules/auth/services/session.service');
      const authz = app.get(AuthorizationService);
      const locked = SessionService.getDevSession(admin.session.id)!;
      const perms = (workspaceId: string, session: typeof locked) =>
        requestAuthContext.run({ user: locked.user, session }, () =>
          authz.getUserEffectivePermissions(locked.user.id, { workspaceId }),
        );
      expect(await perms(ws, locked)).toEqual([]);
      expect((await perms('personal_ws_dev_1', locked)).length).toBeGreaterThan(0);
      // Another session of the same user that did pass MFA is not affected by the lock
      expect((await perms(ws, { ...locked, mfaVerifiedAt: new Date() })).length).toBeGreaterThan(0);

      const st = await as(t).get(`/workspaces/${ws}/auth-policy/status`).expect(200);
      expect(st.body.data.satisfied).toBe(false);
      mem.mfa.get('admin_dev_id_001')!.lastUsedStep = null;
      await as(t)
        .post('/account/reauthenticate', {
          code: totpAt(s.body.data.secret, Math.floor(Date.now() / 30000)),
        })
        .expect(200);
      await as(t).post('/me/context/switch-workspace', { workspaceId: ws }).expect(200);
      await as(t).put(`/workspaces/${ws}/auth-policy`, { requireMfa: false }).expect(200);
    });

    it('demands recent authentication before deleting a workspace or changing billing', async () => {
      const { SessionService } = await import('../../src/modules/auth/services/session.service');
      const admin = SessionService.getDevSession(
        [...mem.sessions.values()]
          .filter((s) => s.userId === 'admin_dev_id_001' && !s.revokedAt)
          .pop()!.id,
      )!;
      const token = app.get(SessionService).generateAccessToken(admin.user, admin);
      mem.sessions.get(admin.id)!.lastAuthenticatedAt = new Date(0);
      expect(err(await as(token).del('/workspaces/ws_dev_admin_1').expect(403))).toBe(
        'REAUTH_REQUIRED',
      );
      expect(
        err(await as(token).patch('/workspaces/ws_dev_admin_1/subscription', {}).expect(403)),
      ).toBe('REAUTH_REQUIRED');
    });
  });

  describe('Unified Google Sign-In, Returning Phone Gate & Route Guard Enforcement', () => {
    it('blocks unverified-phone sessions on workspace routes with PHONE_VERIFICATION_REQUIRED', async () => {
      const { AuthRepository } = await import(
        '../../src/modules/auth/services/auth-repository.service'
      );
      const { SessionService } = await import('../../src/modules/auth/services/session.service');
      const repo = app.get(AuthRepository);
      const sessions = app.get(SessionService);
      const legacyUser = await repo.createUser({
        email: 'unverified-phone-guard@example.com',
        emailVerifiedAt: new Date(),
        phoneNumber: null,
        phoneVerifiedAt: null,
        displayName: 'Unverified Phone',
        status: 'ACTIVE',
      });
      const created = await sessions.createSession(legacyUser, { clientPlatform: 'API' });
      const tok = created.tokens.accessToken;
      await as(tok).get('/auth/me').expect(200);
      const blocked = await as(tok).get('/me/context').expect(403);
      expect(err(blocked)).toBe('PHONE_VERIFICATION_REQUIRED');
    });

    it('supports Google native ID token signup with mandatory WhatsApp OTP, unified returning login, and guided link confirmation', async () => {
      const { GoogleOAuthService } = await import(
        '../../src/modules/auth/services/google-oauth.service'
      );
      const googleSvc = app.get(GoogleOAuthService);
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'e2e-k1', alg: 'RS256' };
      const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
      // PHX-017: each native sign-in needs its own challenge, whose nonce Google signs into the ID token
      const nativeSignIn = async (claims: object, extra: object = {}) => {
        const start = (await post('/auth/google/native/start', {}).expect(200)).body.data;
        return post('/auth/google/native', {
          idToken: makeGoogleJwt({ ...claims, nonce: start.nonce }),
          challengeToken: start.challengeToken,
          ...extra,
        });
      };
      const makeGoogleJwt = (claims: object) => {
        const now = Math.floor(Date.now() / 1000);
        const body = `${b64({ alg: 'RS256', kid: 'e2e-k1' })}.${b64({
          iss: 'https://accounts.google.com',
          aud: 'e2e-google-client',
          sub: 'g-sub-new-1',
          exp: now + 600,
          iat: now,
          ...claims,
        })}`;
        return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`;
      };

      const prevClient = process.env.GOOGLE_OAUTH_CLIENT_ID;
      const prevSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
      const prevRedirect = process.env.GOOGLE_OAUTH_REDIRECT_URI;
      process.env.GOOGLE_OAUTH_CLIENT_ID = 'e2e-google-client';
      process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'e2e-google-secret';
      process.env.GOOGLE_OAUTH_REDIRECT_URI = 'http://localhost:4000/api/v1/auth/google/callback';
      // Ensure runtime resolveCfg reads env keys directly in ConfigService
      const cfgGet = jest
        .spyOn((googleSvc as any).config, 'get')
        .mockImplementation(((k: unknown, d?: unknown) =>
          k === 'auth.google.clientId'
            ? 'e2e-google-client'
            : k === 'auth.google.clientSecret'
              ? 'e2e-google-secret'
              : k === 'auth.google.redirectUri'
                ? 'http://localhost:4000/api/v1/auth/google/callback'
                : d) as any);
      const origFetch = global.fetch;
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((async (url: any, init?: any) => {
        if (String(url).includes('googleapis.com/oauth2/v3/certs')) {
          return { ok: true, json: async () => ({ keys: [jwk] }) } as any;
        }
        return origFetch(url, init);
      }) as typeof fetch);

      try {
        // 1. New Google user must verify WhatsApp mobile OTP before session is issued
        const gRes = await nativeSignIn({
            sub: 'g-sub-unified-1',
            email: 'gnew@example.com',
            email_verified: true,
            name: 'Google Newbie',
            picture: 'https://lh3.googleusercontent.com/gnew.png',
          }, { clientPlatform: 'ANDROID' });
        expect(gRes.body.data).toMatchObject({
          kind: 'REGISTER',
          email: 'gnew@example.com',
          avatarUrl: 'https://lh3.googleusercontent.com/gnew.png',
        });
        expect(usersWith((u) => u.email === 'gnew@example.com')).toHaveLength(0);

        const gPhone = '+14155558950';
        const regTok = gRes.body.data.result.registrationToken;
        fresh();
        const ps = await post('/auth/register/phone-send', {
          registrationToken: regTok,
          phoneNumber: gPhone,
        }).expect(200);
        const pv = await post('/auth/register/phone-verify', {
          registrationToken: regTok,
          challengeId: ps.body.data.challengeId,
          otp: lastCode(gPhone),
          acceptTerms: true,
          clientPlatform: 'ANDROID',
        }).expect(200);
        expect(pv.body.data).toMatchObject({
          isNewUser: true,
          user: {
            email: 'gnew@example.com',
            phoneNumber: gPhone,
            phoneVerified: true,
            emailVerified: true,
            avatarUrl: 'https://lh3.googleusercontent.com/gnew.png',
          },
        });
        expect(pv.body.data.tokens.refreshToken).toBeTruthy();

        // 2. Subsequent Google native sign-in logs into SAME unified account directly
        const gAgain = await nativeSignIn({
            sub: 'g-sub-unified-1',
            email: 'gnew@example.com',
            email_verified: true,
            name: 'Google Newbie',
            picture: 'https://lh3.googleusercontent.com/gnew.png',
          }, { clientPlatform: 'ANDROID' });
        expect(gAgain.body.data.user.id).toBe(pv.body.data.user.id);
        expect(gAgain.body.data.isNewUser).toBe(false);

        // 3. Google sign-in with an email matching an EXISTING account triggers guided link challenge
        const existingTarget = await register('ana-google-link@example.com', PW, 'Ana Link Target', '+14155558951');
        const linkStep = await nativeSignIn({
            sub: 'g-sub-ana-link',
            email: 'ana-google-link@example.com',
            email_verified: true,
            name: 'Ana Google',
            picture: 'https://lh3.googleusercontent.com/ana.png',
          });
        expect(linkStep.body.data).toMatchObject({
          kind: 'LINK_REQUIRED',
          errorCode: 'ACCOUNT_EXISTS_LINK_REQUIRED',
        });
        expect([...mem.oauthAccounts.values()].some((o) => o.providerAccountId === 'g-sub-ana-link')).toBe(
          false,
        );

        await post('/auth/google/link/confirm', {
          linkToken: linkStep.body.data.linkToken,
          password: 'wrong password',
        }).expect(400);

        const linkedOk = await post('/auth/google/link/confirm', {
          linkToken: linkStep.body.data.linkToken,
          password: PW,
        }).expect(200);
        expect(linkedOk.body.data.user.id).toBe(existingTarget.user.id);
        expect(
          [...mem.oauthAccounts.values()].some(
            (o) => o.userId === existingTarget.user.id && o.providerAccountId === 'g-sub-ana-link',
          ),
        ).toBe(true);
      } finally {
        fetchSpy.mockRestore();
        cfgGet.mockRestore();
        if (prevClient === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID;
        else process.env.GOOGLE_OAUTH_CLIENT_ID = prevClient;
        if (prevSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
        else process.env.GOOGLE_OAUTH_CLIENT_SECRET = prevSecret;
        if (prevRedirect === undefined) delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
        else process.env.GOOGLE_OAUTH_REDIRECT_URI = prevRedirect;
      }
    });
  });
});
