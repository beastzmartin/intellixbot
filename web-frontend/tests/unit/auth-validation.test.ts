import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('Auth & Phone Validation Logic', () => {
  const sanitizePhoneNumber = (raw: string): string => raw.replace(/\D/g, '');
  const isValidOtp = (otp: string): boolean => /^\d{6}$/.test(otp);

  it('sanitizes input phone numbers removing formatting characters', () => {
    assert.strictEqual(sanitizePhoneNumber('+91 (98765) 432-10'), '919876543210');
    assert.strictEqual(sanitizePhoneNumber('98765-43210'), '9876543210');
  });

  it('strictly validates six-digit OTP codes', () => {
    assert.strictEqual(isValidOtp('123456'), true);
    assert.strictEqual(isValidOtp('000000'), true);
    assert.strictEqual(isValidOtp('12345'), false); // too short
    assert.strictEqual(isValidOtp('1234567'), false); // too long
    assert.strictEqual(isValidOtp('12345a'), false); // non-numeric
  });

  it('masks phone numbers safely for display in UI', () => {
    const maskPhone = (phone: string) => {
      if (!phone || phone.length < 7) return phone;
      const prefix = phone.substring(0, 3);
      const suffix = phone.slice(-4);
      return `${prefix} •••••• ${suffix}`;
    };

    assert.strictEqual(maskPhone('+919876543210'), '+91 •••••• 3210');
    assert.strictEqual(maskPhone('+14155552671'), '+14 •••••• 2671');
  });
});
