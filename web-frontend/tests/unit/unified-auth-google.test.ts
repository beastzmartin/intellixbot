import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  authErrorMessage,
  detectIdentifier,
  passwordStrength,
  resolvePostLoginRoute,
  safeInternalPath,
  toE164,
} from '../../src/lib/auth/auth-helpers.ts';
import { COUNTRIES, defaultCountryIso } from '../../src/lib/auth/countries.ts';

describe('Unified Authentication & Google Sign-In Helpers', () => {
  it('maps unified authentication error codes to clear, safe messages', () => {
    assert.match(authErrorMessage('GOOGLE_CANCELLED'), /cancelled/i);
    assert.match(authErrorMessage('GOOGLE_EMAIL_UNVERIFIED'), /verified email/i);
    assert.match(authErrorMessage('ACCOUNT_EXISTS_LINK_REQUIRED'), /already uses this email/i);
    assert.match(authErrorMessage('PHONE_VERIFICATION_REQUIRED'), /mobile number/i);
    assert.match(authErrorMessage('LOGIN_METHOD_DISABLED_GLOBALLY'), /disabled/i);
  });

  it('validates dynamic password policy constraints accurately', () => {
    const weak = passwordStrength('short');
    assert.equal(weak.checks.minLengthOk, false);
    assert.equal(weak.score, 1);

    const basicPass = passwordStrength('correct horse battery');
    assert.equal(basicPass.checks.minLengthOk, true);
    assert.equal(basicPass.score, 4);

    const missingUpper = passwordStrength('lowercase1234', {
      minLength: 10,
      requireUppercase: true,
    });
    assert.equal(missingUpper.checks.uppercaseOk, false);
    assert.equal(missingUpper.score, 2);

    const missingSpecial = passwordStrength('ValidUpper1234', {
      minLength: 10,
      requireUppercase: true,
      requireNumber: true,
      requireSpecial: true,
    });
    assert.equal(missingSpecial.checks.specialOk, false);
    assert.equal(missingSpecial.score, 2);

    const fullPolicyPass = passwordStrength('ValidUpper1234!', {
      minLength: 10,
      requireUppercase: true,
      requireNumber: true,
      requireSpecial: true,
    });
    assert.equal(fullPolicyPass.checks.minLengthOk, true);
    assert.equal(fullPolicyPass.checks.uppercaseOk, true);
    assert.equal(fullPolicyPass.checks.numberOk, true);
    assert.equal(fullPolicyPass.checks.specialOk, true);
    assert.equal(fullPolicyPass.score, 4);
  });

  it('normalizes phone numbers with country codes and detects identifiers safely', () => {
    assert.equal(detectIdentifier('user@example.com'), 'EMAIL');
    assert.equal(detectIdentifier('+91 98765 43210'), 'PHONE');
    assert.equal(detectIdentifier('abc'), 'UNKNOWN');
    assert.equal(toE164('9876543210', '+91'), '+919876543210');
    assert.equal(toE164('+1 415 555 0100', '+91'), '+14155550100');
  });

  it('provides searchable country dial codes and safe redirect sanitization', () => {
    assert.ok(COUNTRIES.length >= 20);
    assert.equal(COUNTRIES.find((c) => c.iso === 'IN')?.code, '+91');
    assert.equal(COUNTRIES.find((c) => c.iso === 'US')?.code, '+1');
    assert.ok(COUNTRIES.some((c) => c.iso === defaultCountryIso()));
    assert.equal(safeInternalPath('/projects?view=board'), '/projects?view=board');
    assert.equal(safeInternalPath('https://evil.example.com'), null);
    assert.equal(safeInternalPath('//evil.example.com'), null);

    assert.equal(
      resolvePostLoginRoute(null, { redirect: '/dashboard', onboardingRequired: true }),
      '/onboarding',
    );
    assert.equal(
      resolvePostLoginRoute(null, { redirect: '/settings?tab=security', onboardingRequired: false }),
      '/settings?tab=security',
    );
  });
});
