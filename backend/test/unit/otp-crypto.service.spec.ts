import { ConfigService } from '@nestjs/config';
import { OtpCryptoService } from '../../src/modules/auth/services/otp-crypto.service';

describe('OtpCryptoService Unit Tests', () => {
  let service: OtpCryptoService;

  beforeEach(() => {
    const mockConfig = {
      get: jest.fn((key: string, defaultValue: unknown) => {
        if (key === 'auth.otp.hashSecret') return 'test_secret_for_unit_tests_32chars';
        if (key === 'auth.otp.length') return 6;
        if (key === 'auth.otp.expirySeconds') return 300;
        if (key === 'auth.otp.resendSeconds') return 60;
        return defaultValue;
      }),
    } as unknown as ConfigService;

    service = new OtpCryptoService(mockConfig);
  });

  it('should generate a 6-digit OTP string with leading zeroes supported', () => {
    for (let i = 0; i < 20; i++) {
      const otp = service.generateSecureOtp();
      expect(typeof otp).toBe('string');
      expect(otp).toHaveLength(6);
      expect(/^\d{6}$/.test(otp)).toBe(true);
    }
  });

  it('should compute deterministic keyed HMAC-SHA256 and verify constant-time match', () => {
    const challengeId = 'chal_123';
    const phone = '+919876543210';
    const purpose = 'LOGIN';
    const otp = '482910';

    const hash = service.computeKeyedHash(challengeId, phone, purpose, otp);
    expect(hash).toHaveLength(64); // SHA-256 hex string

    // Correct verification
    const isValid = service.verifyOtpHash(challengeId, phone, purpose, otp, hash);
    expect(isValid).toBe(true);

    // Incorrect OTP
    const isInvalidOtp = service.verifyOtpHash(challengeId, phone, purpose, '000000', hash);
    expect(isInvalidOtp).toBe(false);

    // Mismatched phone context
    const isMismatchedPhone = service.verifyOtpHash(
      challengeId,
      '+919999999999',
      purpose,
      otp,
      hash,
    );
    expect(isMismatchedPhone).toBe(false);

    // Mismatched challenge ID
    const isMismatchedChallenge = service.verifyOtpHash(
      'different_chal',
      phone,
      purpose,
      otp,
      hash,
    );
    expect(isMismatchedChallenge).toBe(false);
  });

  it('should create complete challenge metadata with 300s expiry and 60s cooldown', () => {
    const before = Date.now();
    const result = service.createChallengeCrypto('chal_456', '+919876543210', 'LOGIN');

    expect(result.otp).toHaveLength(6);
    expect(result.otpHash).toHaveLength(64);

    const expiryDiff = result.expiresAt.getTime() - before;
    expect(expiryDiff).toBeGreaterThanOrEqual(300 * 1000 - 100);
    expect(expiryDiff).toBeLessThanOrEqual(300 * 1000 + 1000);

    const resendDiff = result.resendAvailableAt.getTime() - before;
    expect(resendDiff).toBeGreaterThanOrEqual(60 * 1000 - 100);
    expect(resendDiff).toBeLessThanOrEqual(60 * 1000 + 1000);
  });
});
