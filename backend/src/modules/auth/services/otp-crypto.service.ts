import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { isLocalDevEnvironment } from '../auth.constants';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';

export interface OtpGenerationResult {
  otp: string; // Plaintext OTP (transiently in memory only)
  otpHash: string; // Keyed HMAC-SHA256 hex digest
  expiresAt: Date;
  resendAvailableAt: Date;
}

@Injectable()
export class OtpCryptoService {
  private readonly hashSecret: string;
  private readonly otpLength: number;
  private readonly expirySeconds: number;
  private readonly resendSeconds: number;
  private readonly defaultTestOtp?: string;

  constructor(
    private readonly configService: ConfigService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {
    this.hashSecret = this.configService.get<string>(
      'auth.otp.hashSecret',
      'dev_test_otp_hash_secret_strictly_32_characters_long',
    );
    this.otpLength = this.configService.get<number>('auth.otp.length', 6);
    this.expirySeconds = this.configService.get<number>('auth.otp.expirySeconds', 300);
    this.resendSeconds = this.configService.get<number>('auth.otp.resendSeconds', 60);
    this.defaultTestOtp = this.configService.get<string>('auth.defaultTestOtp');
  }

  /**
   * The local test code exists only when a developer explicitly sets DEFAULT_TEST_OTP in a
   * development/test environment. It is never implied, and never available in staging/production.
   */
  isDevTestOtpEnabled(): boolean {
    return isLocalDevEnvironment() && Boolean(this.defaultTestOtp?.trim());
  }

  get expiresInSeconds(): number {
    return this.expirySeconds;
  }

  get resendInSeconds(): number {
    return this.resendSeconds;
  }

  async getRuntimeTimings(): Promise<{ expirySeconds: number; resendSeconds: number }> {
    const all = await this.settings?.all().catch(() => null);
    const rawExp = Number(all?.['auth.otp.expirySeconds'] ?? this.expirySeconds);
    const rawResend = Number(all?.['auth.otp.resendCooldownSeconds'] ?? this.resendSeconds);
    return {
      expirySeconds: Number.isFinite(rawExp) ? Math.max(60, Math.min(1800, rawExp)) : this.expirySeconds,
      resendSeconds: Number.isFinite(rawResend) ? Math.max(15, Math.min(600, rawResend)) : this.resendSeconds,
    };
  }

  /**
   * Generates a cryptographically secure random uniform OTP.
   * Preserves leading zeroes by padding to exact otpLength.
   */
  generateSecureOtp(): string {
    const max = Math.pow(10, this.otpLength);
    const randomVal = crypto.randomInt(0, max);
    return randomVal.toString().padStart(this.otpLength, '0');
  }

  /**
   * Computes a keyed HMAC-SHA256 hash over the challenge context.
   * Serializes: challengeId + ":" + phoneNumber + ":" + purpose + ":" + otp
   */
  computeKeyedHash(
    challengeId: string,
    canonicalPhone: string,
    purpose: string,
    otp: string,
  ): string {
    const serializedPayload = `${challengeId}:${canonicalPhone}:${purpose}:${otp}`;
    return crypto.createHmac('sha256', this.hashSecret).update(serializedPayload).digest('hex');
  }

  /**
   * Verifies candidate OTP against stored HMAC hash using constant-time comparison.
   * Prevents timing attacks on the verification routine.
   */
  verifyOtpHash(
    challengeId: string,
    canonicalPhone: string,
    purpose: string,
    candidateOtp: string,
    storedHash: string,
  ): boolean {
    if (!candidateOtp || !storedHash) {
      return false;
    }

    const computedHash = this.computeKeyedHash(
      challengeId,
      canonicalPhone,
      purpose,
      candidateOtp.trim(),
    );

    const computedBuffer = Buffer.from(computedHash, 'hex');
    const storedBuffer = Buffer.from(storedHash, 'hex');

    if (computedBuffer.length !== storedBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(computedBuffer, storedBuffer);
  }

  /**
   * Helper that prepares complete OTP challenge metadata and keyed hash.
   */
  createChallengeCrypto(
    challengeId: string,
    canonicalPhone: string,
    purpose = 'LOGIN',
    options: { useDevTestOtp?: boolean; expirySeconds?: number; resendSeconds?: number } = {},
  ): OtpGenerationResult {
    const otp =
      options.useDevTestOtp && this.isDevTestOtpEnabled()
        ? (this.defaultTestOtp as string)
        : this.generateSecureOtp();
    const otpHash = this.computeKeyedHash(challengeId, canonicalPhone, purpose, otp);
    const now = Date.now();
    const expirySeconds = options.expirySeconds ?? this.expirySeconds;
    const resendSeconds = options.resendSeconds ?? this.resendSeconds;

    return {
      otp,
      otpHash,
      expiresAt: new Date(now + expirySeconds * 1000),
      resendAvailableAt: new Date(now + resendSeconds * 1000),
    };
  }
}
