import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  detectIdentifier,
  looksNumeric,
  passwordStrength,
  resolvePostLoginRoute,
  safeInternalPath,
  toE164,
} from '../../src/lib/auth/auth-helpers.ts';
import { COUNTRIES } from '../../src/lib/auth/countries.ts';
import { qrMatrix } from '../../src/lib/auth/qr.ts';

describe('identifiers', () => {
  it('detects email, phone, and neither', () => {
    assert.equal(detectIdentifier(' a@b.co '), 'EMAIL');
    assert.equal(detectIdentifier('+44 7911 123456'), 'PHONE');
    assert.equal(detectIdentifier('98765 43210'), 'PHONE');
    for (const bad of ['', 'abc', 'a@b', '12', 'user name']) assert.equal(detectIdentifier(bad), 'UNKNOWN');
    assert.equal(looksNumeric('98'), true);
    assert.equal(looksNumeric('9a'), false);
  });

  it('builds E.164 numbers', () => {
    assert.equal(toE164('98765 43210', '+91'), '+919876543210');
    assert.equal(toE164('07911 123456', '+44'), '+447911123456');
    assert.equal(toE164('06 1234 5678', '+39'), '+390612345678');
    assert.equal(toE164('+1 (415) 555-0100', '+91'), '+14155550100');
    assert.equal(toE164('0044 7911 123456', '+91'), '+447911123456');
  });

  it('ships a complete, unique country list', () => {
    assert.ok(COUNTRIES.length > 150);
    assert.equal(new Set(COUNTRIES.map((c) => c.iso)).size, COUNTRIES.length);
    assert.ok(COUNTRIES.every((c) => /^\+\d{1,3}$/.test(c.code) && c.name.length > 2));
  });
});

describe('redirects', () => {
  it('allows only internal, non-auth paths', () => {
    assert.equal(safeInternalPath('/invitations/accept?token=x'), '/invitations/accept?token=x');
    for (const bad of ['https://evil.co', '//evil.co', '/\\evil.co', 'javascript:alert(1)', '/login', '/auth/callback', null])
      assert.equal(safeInternalPath(bad), null);
  });

  it('routes each kind of person to their authorized destination', () => {
    const ctx = (redirectPath: string, extra = {}) => ({
      dashboardContext: { redirectPath },
      activeContext: { lastActiveRestored: true },
      workspaces: [{ status: 'ACTIVE' }],
      ...extra,
    });
    assert.equal(resolvePostLoginRoute(ctx('/attendance')), '/attendance');
    assert.equal(resolvePostLoginRoute({ ...ctx('/dashboard'), isExternalClientOnly: true }), '/client-portal');
    assert.equal(
      resolvePostLoginRoute({ ...ctx('/dashboard'), isExternalClientOnly: true }, { redirect: '/people' }),
      '/client-portal',
    );
    assert.equal(resolvePostLoginRoute(ctx('/dashboard'), { onboardingRequired: true }), '/onboarding');
    assert.equal(
      resolvePostLoginRoute(ctx('/dashboard'), { onboardingRequired: true, redirect: '/invitations/accept?token=t' }),
      '/invitations/accept?token=t',
    );
    const many = ctx('/dashboard', { workspaces: [{}, {}], activeContext: { lastActiveRestored: false } });
    assert.equal(resolvePostLoginRoute(many), '/select-workspace');
    assert.equal(resolvePostLoginRoute({ ...many, activeContext: { lastActiveRestored: true } }), '/dashboard');
    assert.equal(resolvePostLoginRoute(ctx('/dashboard'), { redirect: 'https://evil.co' }), '/dashboard');
    assert.equal(resolvePostLoginRoute(null), '/dashboard');
  });
});

describe('password guidance', () => {
  it('rewards length and flags common choices', () => {
    assert.equal(passwordStrength('').score, 0);
    assert.equal(passwordStrength('short1!').score, 1);
    assert.equal(passwordStrength('Password2026!').score, 1);
    assert.equal(passwordStrength('aaaaaaaaaaaa').score, 1);
    assert.equal(passwordStrength('correct horse battery staple').score, 4);
  });
});

describe('QR encoder', () => {
  it('picks the right version and draws finder patterns', () => {
    const m = qrMatrix('otpauth://totp/TaskFlow:a@b.co?secret=JBSWY3DPEHPK3PXP');
    assert.equal(m.length, 33);
    assert.ok(m[0].slice(0, 7).every(Boolean));
    assert.ok(m[6].slice(0, 7).every(Boolean));
    assert.throws(() => qrMatrix('x'.repeat(400)));
  });
});
