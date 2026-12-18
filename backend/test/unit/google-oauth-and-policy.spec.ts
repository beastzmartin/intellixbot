import * as crypto from 'crypto';
import { GoogleOAuthService } from '../../src/modules/auth/services/google-oauth.service';
import { safeInternalPath } from '../../src/modules/auth/controllers/google.controller';
import {
  DEFAULT_POLICY,
  WorkspaceAuthPolicyService,
} from '../../src/modules/auth/services/workspace-auth-policy.service';
import { LoginMethod } from '../../src/modules/auth/auth.constants';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { EmailService } from '../../src/modules/invitations/services/email.service';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';
import { OtpCryptoService } from '../../src/modules/auth/services/otp-crypto.service';
import { validateEnvironment } from '../../src/config/env.validation';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const CLIENT = 'client-id';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = (claims: object, opts: { alg?: string; key?: crypto.KeyObject } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: opts.alg || 'RS256', kid: 'k1' })}.${b64({
    iss: 'https://accounts.google.com',
    aud: CLIENT,
    sub: 'g-1',
    exp: now + 600,
    iat: now,
    nonce: 'n',
    ...claims,
  })}`;
  return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), opts.key || privateKey).toString('base64url')}`;
};

function google(
  overrides: {
    existingEmail?: boolean;
    linkedTo?: string | null;
    mode?: string;
    claims?: object;
  } = {},
) {
  const cfg: Record<string, string> = {
    'auth.google.clientId': CLIENT,
    'auth.google.clientSecret': 's',
    'auth.google.redirectUri': 'https://api/cb',
  };
  const repo: any = {
    issueTicket: jest.fn().mockResolvedValue('state-token'),
    findTicket: jest
      .fn()
      .mockResolvedValue({
        id: 't',
        userId: 'me',
        payload: JSON.stringify({
          mode: overrides.mode || 'LOGIN',
          verifier: 'v',
          nonce: 'n',
          redirect: null,
        }),
      }),
    consumeTicket: jest.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
    findOAuth: jest
      .fn()
      .mockResolvedValue(overrides.linkedTo ? { userId: overrides.linkedTo } : null),
    findUserById: jest.fn().mockResolvedValue({ id: overrides.linkedTo }),
    findUserByVerifiedEmail: jest
      .fn()
      .mockResolvedValue(overrides.existingEmail ? { id: 'existing' } : null),
    listOAuth: jest.fn().mockResolvedValue([]),
    linkOAuth: jest.fn(),
    updateOAuthProfile: jest.fn(),
    updateUser: jest.fn(),
    getPassword: jest.fn().mockResolvedValue(null),
    spendTicketAttempt: jest.fn().mockResolvedValue(true),
    upsertAuthMethod: jest.fn(),
  };
  const auth: any = {
    registrationRequired: jest
      .fn()
      .mockResolvedValue({ registrationRequired: true, registrationToken: 'r' }),
  };
  const login: any = {
    assertAccountActive: jest.fn(),
    complete: jest.fn().mockResolvedValue({ mfaRequired: true, mfaToken: 'm' }),
  };
  jest
    .spyOn(global, 'fetch')
    .mockImplementation((async (url: string) =>
      String(url).includes('certs')
        ? { ok: true, json: async () => ({ keys: [jwk] }) }
        : {
          ok: true,
          json: async () => ({
            id_token: token(
              overrides.claims || { email: 'G@Example.com', email_verified: true, name: 'G' },
            ),
          }),
        }) as any);
  const svc = new GoogleOAuthService(
    { get: (k: string, d: unknown) => cfg[k] ?? d } as any,
    repo,
    auth,
    login,
    { record: jest.fn() } as any,
  );
  return { svc, repo, auth, login };
}
const meta = { ipAddress: '1.1.1.1', userAgent: 'x' };
const codeOf = async (p: Promise<unknown>) =>
  p.then(
    () => 'OK',
    (e: any) => e.getResponse?.().code || e.message,
  );

describe('Google Sign-In', () => {
  afterEach(() => jest.restoreAllMocks());

  it('requests code flow with PKCE, state, and nonce', async () => {
    const { authorizationUrl } = await google().svc.start({ mode: 'LOGIN' });
    const q = new URL(authorizationUrl).searchParams;
    expect([q.get('response_type'), q.get('code_challenge_method'), q.get('state')]).toEqual([
      'code',
      'S256',
      'state-token',
    ]);
    expect(q.get('nonce')).toBeTruthy();
  });

  it('accepts only a correctly signed token for this app', async () => {
    const { svc } = google();
    await expect(svc.verifyIdToken(token({}), 'n')).resolves.toMatchObject({ sub: 'g-1' });
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    for (const bad of [
      token({ aud: 'someone-else' }),
      token({ iss: 'https://evil' }),
      token({ nonce: 'x' }),
      token({ exp: 1 }),
      token({}, { key: other }),
      token({}, { alg: 'none' }),
      'a.b.c',
    ]) {
      expect(await codeOf(svc.verifyIdToken(bad, 'n'))).toBe('GOOGLE_SIGN_IN_FAILED');
    }
  });

  it('binds the callback to the browser that started it and to a single use', async () => {
    const { svc } = google({ linkedTo: 'u1' });
    expect(
      await codeOf(svc.callback({ code: 'c', state: 'a', cookieState: undefined }, meta)),
    ).toBe('OAUTH_STATE_INVALID');
    expect(await codeOf(svc.callback({ code: 'c', state: 'a', cookieState: 'b' }, meta))).toBe(
      'OAUTH_STATE_INVALID',
    );
    expect(await codeOf(svc.callback({ code: 'c', state: 'a', cookieState: 'a' }, meta))).toBe(
      'OK',
    );
    expect(await codeOf(svc.callback({ code: 'c', state: 'a', cookieState: 'a' }, meta))).toBe(
      'OAUTH_STATE_INVALID',
    );
  });

  it('supports cross-origin proxied start and single-use callback code exchange', async () => {
    const { svc, repo } = google({ linkedTo: 'u1' });
    await svc.start({ mode: 'LOGIN', webUrl: 'https://dash.intellix.bot' });
    const issued = repo.issueTicket.mock.calls[0][1];
    expect(issued.payload).toMatchObject({
      webUrl: 'https://dash.intellix.bot',
      crossOriginCallback: true,
    });

    repo.findTicket.mockResolvedValueOnce({
      id: 't-xo',
      userId: 'me',
      payload: JSON.stringify({
        mode: 'LOGIN',
        verifier: 'v',
        nonce: 'n',
        redirect: '/dashboard',
        webUrl: 'https://dash.intellix.bot',
        crossOriginCallback: true,
      }),
    });
    repo.consumeTicket.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    const out: any = await svc.callback({ code: 'c', state: 'a', cookieState: undefined }, meta);
    expect(out.webUrl).toBe('https://dash.intellix.bot');

    const exchangeCode = await svc.createExchangeCode('u1', {
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      expiresInSeconds: 900,
    });
    expect(exchangeCode).toBe('state-token');
    repo.findTicket.mockResolvedValueOnce({
      id: 't-ex',
      userId: 'u1',
      payload: JSON.stringify({
        accessToken: 'at-1',
        refreshToken: 'rt-1',
        expiresInSeconds: 900,
      }),
    });
    await expect(svc.redeemExchangeCode('state-token')).resolves.toEqual({
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      expiresInSeconds: 900,
    });
    repo.findTicket.mockResolvedValueOnce({
      id: 't-ex',
      userId: 'u1',
      payload: JSON.stringify({ accessToken: 'at-1', refreshToken: 'rt-1', expiresInSeconds: 900 }),
    });
    expect(await codeOf(svc.redeemExchangeCode('state-token'))).toBe('GOOGLE_SIGN_IN_FAILED');
  });

  it('signs a linked account in through the shared login path (MFA included)', async () => {
    const { svc, login } = google({ linkedTo: 'u1' });
    const r: any = await svc.callback({ code: 'c', state: 'a', cookieState: 'a' }, meta);
    expect(r.result.mfaRequired).toBe(true);
    expect(login.complete).toHaveBeenCalledWith(expect.anything(), LoginMethod.GOOGLE, meta);
  });

  it('never merges into an existing account because the email matches — issues guided link challenge instead', async () => {
    const { svc, repo } = google({
      existingEmail: true,
      claims: { email: 'G@Example.com', email_verified: true, name: 'G', picture: 'https://pic.test/a.png' },
    });
    const out: any = await svc.callback({ code: 'c', state: 'a', cookieState: 'a' }, meta);
    expect(out).toMatchObject({
      kind: 'LINK_REQUIRED',
      errorCode: 'ACCOUNT_EXISTS_LINK_REQUIRED',
      linkToken: 'state-token',
    });
    expect(repo.linkOAuth).not.toHaveBeenCalled();
  });

  it('supports native mobile ID tokens and extracts picture/name claims', async () => {
    const { svc, auth } = google();
    const out: any = await svc.nativeLogin(
      {
        idToken: token({
          email: 'mobile@example.com',
          email_verified: true,
          name: 'Mobile User',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
        }),
        challengeToken: 'native-challenge',
        clientPlatform: 'ANDROID',
      },
      meta,
    );
    expect(out).toMatchObject({
      kind: 'REGISTER',
      displayName: 'Mobile User',
      email: 'mobile@example.com',
      avatarUrl: 'https://lh3.googleusercontent.com/avatar.png',
    });
    expect(auth.registrationRequired).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'mobile@example.com',
        avatarUrl: 'https://lh3.googleusercontent.com/avatar.png',
      }),
      LoginMethod.GOOGLE,
    );
  });

  it('signs a native client in only with its own single-use challenge (PHX-017)', async () => {
    const good = { email: 'mobile@example.com', email_verified: true, name: 'M' };
    // No challenge: refused even though Google signed the token
    expect(await codeOf(google().svc.nativeLogin({ idToken: token(good) }, meta))).toBe(
      'GOOGLE_CHALLENGE_INVALID',
    );
    // The token was issued for another session's nonce, or carries none
    for (const nonce of ['other-session', undefined]) {
      expect(
        await codeOf(
          google().svc.nativeLogin({ idToken: token({ ...good, nonce }), challengeToken: 'c' }, meta),
        ),
      ).toBe('GOOGLE_SIGN_IN_FAILED');
    }
    // The same token and challenge cannot be used twice
    const { svc } = google();
    const input = { idToken: token(good), challengeToken: 'c' };
    expect(await codeOf(svc.nativeLogin(input, meta))).toBe('OK');
    expect(await codeOf(svc.nativeLogin(input, meta))).toBe('GOOGLE_CHALLENGE_INVALID');
  });

  it('refuses unverified Google emails and sends new people to registration', async () => {
    expect(
      await codeOf(
        google({ claims: { email: 'a@b.co', email_verified: false } }).svc.callback(
          { code: 'c', state: 'a', cookieState: 'a' },
          meta,
        ),
      ),
    ).toBe('GOOGLE_EMAIL_UNVERIFIED');
    const { svc, auth } = google();
    expect(
      ((await svc.callback({ code: 'c', state: 'a', cookieState: 'a' }, meta)) as any).kind,
    ).toBe('REGISTER');
    expect(auth.registrationRequired.mock.calls[0][0].email).toBe('g@example.com');
  });

  it('will not link a Google account that belongs to someone else', async () => {
    expect(
      await codeOf(
        google({ mode: 'LINK', linkedTo: 'other' }).svc.callback(
          { code: 'c', state: 'a', cookieState: 'a' },
          meta,
        ),
      ),
    ).toBe('GOOGLE_ALREADY_LINKED');
  });

  it('allows only internal redirects', () => {
    expect(safeInternalPath('/invitations/accept?token=x')).toBe('/invitations/accept?token=x');
    for (const bad of [
      'https://evil.co',
      '//evil.co',
      '/\\evil.co',
      'javascript:alert(1)',
      '',
      null,
    ])
      expect(safeInternalPath(bad)).toBeNull();
  });
});

describe('Workspace sign-in policy evaluation', () => {
  const user = { emailVerifiedAt: new Date(), phoneVerifiedAt: null };
  const session = {
    authMethods: '["WHATSAPP_OTP"]',
    mfaVerifiedAt: null,
    lastAuthenticatedAt: new Date(),
  };
  const codes = (p: object, priv = false, s: object = {}) =>
    WorkspaceAuthPolicyService.evaluate(
      { ...DEFAULT_POLICY, ...p },
      user,
      { ...session, ...s } as any,
      priv,
    ).map((r) => r.code);

  it('is open by default and evaluates each rule independently', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ requireVerifiedPhone: true })).toEqual(['VERIFIED_PHONE_REQUIRED']);
    expect(codes({ requireVerifiedEmail: true })).toEqual([]);
    expect(codes({ requireMfaForPrivileged: true }, false)).toEqual([]);
    expect(codes({ requireMfaForPrivileged: true }, true)).toEqual(['MFA_REQUIRED']);
    expect(codes({ allowedMethods: [LoginMethod.PASSWORD] })).toEqual(['LOGIN_METHOD_NOT_ALLOWED']);
    expect(codes({ privilegedAllowedMethods: [LoginMethod.GOOGLE] }, true)).toEqual([
      'LOGIN_METHOD_NOT_ALLOWED',
    ]);
    expect(codes({ privilegedAllowedMethods: [LoginMethod.GOOGLE] }, false)).toEqual([]);
    expect(
      codes({ sessionMaxAgeMinutes: 15 }, false, {
        lastAuthenticatedAt: new Date(Date.now() - 16 * 60_000),
      }),
    ).toEqual(['REAUTHENTICATION_REQUIRED']);
    expect(codes({ allowedMethods: [LoginMethod.PASSWORD] }, false, { authMethods: null })).toEqual(
      ['LOGIN_METHOD_NOT_ALLOWED'],
    ); // legacy session
  });
});

describe('Fail-closed configuration', () => {
  const cfg = (v: Record<string, unknown>) =>
    ({ get: (k: string, d: unknown) => v[k] ?? d }) as any;
  const base = {
    DATABASE_URL: 'postgresql://x',
    REDIS_HOST: 'h',
    OTP_HASH_SECRET: 'x'.repeat(40),
    AUTH_ACCESS_TOKEN_SECRET: 'y'.repeat(40),
    AUTH_ENCRYPTION_KEY: 'z'.repeat(40),
    NODE_ENV: 'production',
  };

  it('never simulates WhatsApp or email delivery', async () => {
    const r = await new IntellixService(cfg({})).sendAuthenticationOtp('911', '123456');
    expect(r).toMatchObject({ success: false, status: 'CONFIGURATION_ERROR' });
    expect(new EmailService(cfg({})).isConfigured()).toBe(false);
  });

  it('has no implied test code, and none at all outside development', () => {
    const env = process.env.NODE_ENV;
    expect(new OtpCryptoService(cfg({})).isDevTestOtpEnabled()).toBe(false);
    process.env.NODE_ENV = 'staging';
    expect(
      new OtpCryptoService(cfg({ 'auth.defaultTestOtp': '123456' })).isDevTestOtpEnabled(),
    ).toBe(false);
    process.env.NODE_ENV = env;
    // A configured test code is not a universal bypass for other challenges
    const svc = new OtpCryptoService(cfg({ 'auth.defaultTestOtp': '123456' }));
    const real = svc.createChallengeCrypto('c', '+1', 'LOGIN');
    expect(svc.verifyOtpHash('c', '+1', 'LOGIN', '123456', real.otpHash)).toBe(
      real.otp === '123456',
    );
  });

  it('refuses unsafe production configuration', () => {
    expect(() => validateEnvironment(base)).not.toThrow();
    expect(() => validateEnvironment({ ...base, DEFAULT_TEST_OTP: '123456' })).toThrow(
      /DEFAULT_TEST_OTP/,
    );
    expect(() => validateEnvironment({ ...base, AUTH_ENCRYPTION_KEY: 'short' })).toThrow(
      /AUTH_ENCRYPTION_KEY/,
    );
    expect(() => validateEnvironment({ ...base, CORS_ALLOWED_ORIGINS: '*' })).toThrow(/CORS/);
  });

  it('binds encrypted secrets to their owner', () => {
    const box = new SecretBoxService(cfg({ 'auth.encryptionKey': 'k'.repeat(32) }));
    const sealed = box.seal('SECRET', 'mfa:u1');
    expect(box.open(sealed, 'mfa:u1')).toBe('SECRET');
    expect(() => box.open(sealed, 'mfa:u2')).toThrow();
  });
});
