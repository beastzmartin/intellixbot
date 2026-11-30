import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../../src/modules/auth/services/auth.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { EmailService } from '../../src/modules/invitations/services/email.service';
import { AuthRepository } from '../../src/modules/auth/services/auth-repository.service';
import { ChallengeService } from '../../src/modules/auth/services/challenge.service';
import { IdentifierService } from '../../src/modules/auth/services/identifier.service';
import { LoginService } from '../../src/modules/auth/services/login.service';
import { MfaService } from '../../src/modules/auth/services/mfa.service';
import { PasswordService } from '../../src/modules/auth/services/password.service';
import { SecurityEventService } from '../../src/modules/auth/services/security-event.service';
import { PhoneService } from '../../src/modules/auth/services/phone.service';
import { OtpCryptoService } from '../../src/modules/auth/services/otp-crypto.service';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';
import { SessionService } from '../../src/modules/auth/services/session.service';
import { RateLimiterService } from '../../src/modules/auth/services/rate-limiter.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { BadRequestException, HttpException } from '@nestjs/common';

const challengeDefaults = { email: null, channel: 'WHATSAPP', userId: null, payload: null, requestIp: null };
let prismaUser: any = null;

describe('AuthService Integration Tests', () => {
  let authService: AuthService;
  let prisma: PrismaService;
  let otpCryptoService: OtpCryptoService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        AuthRepository,
        ChallengeService,
        IdentifierService,
        LoginService,
        PasswordService,
        PhoneService,
        OtpCryptoService,
        { provide: MfaService, useValue: { isEnabled: jest.fn().mockResolvedValue(false) } },
        { provide: SecurityEventService, useValue: { record: jest.fn().mockResolvedValue(undefined) } },
        { provide: EmailService, useValue: { isConfigured: () => false } },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: unknown) => {
              if (key === 'auth.otp.hashSecret')
                return 'dev_test_otp_hash_secret_strictly_32_characters_long';
              if (key === 'auth.otp.length') return 6;
              if (key === 'auth.otp.expirySeconds') return 300;
              if (key === 'auth.otp.resendSeconds') return 60;
              return defaultValue;
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            otpChallenge: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
            },
            user: {
              findUnique: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
            },
            session: {
              create: jest.fn(),
            },
            userAuthMethod: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn().mockResolvedValue({}) },
            $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb((global as any).__authPrisma)),
          },
        },
        {
          provide: IntellixService,
          useValue: {
            isOtpDeliveryConfigured: () => true,
            sendAuthenticationOtp: jest.fn().mockResolvedValue({
              success: true,
              status: 'ACCEPTED',
              providerMessageId: 'msg_test_123',
            }),
          },
        },
        {
          provide: SessionService,
          useValue: {
            createSession: jest.fn().mockResolvedValue({
              session: { id: 'sess_abc' },
              tokens: {
                accessToken: 'jwt_access',
                refreshToken: 'sess_abc.refresh_hex',
                expiresInSeconds: 900,
              },
            }),
          },
        },
        {
          provide: RateLimiterService,
          useValue: {
            checkOtpRequestRateLimits: jest.fn().mockResolvedValue(undefined),
            consume: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: AuditService,
          useValue: {
            logEvent: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: 'ConfigService',
          useValue: {
            get: jest.fn((key: string, def: unknown) => def),
          },
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    prisma = module.get<PrismaService>(PrismaService);
    (global as any).__authPrisma = prisma;
    jest.spyOn(prisma.otpChallenge, 'updateMany').mockResolvedValue({ count: 1 });
    jest.spyOn(prisma.user, 'update').mockImplementation((async () => prismaUser) as never);
    otpCryptoService = module.get<OtpCryptoService>(OtpCryptoService);
  });

  describe('sendOtp', () => {
    it('should normalize phone, persist challenge, dispatch via Intellix, and return challenge details', async () => {
      jest.spyOn(prisma.otpChallenge, 'create').mockResolvedValue({
        ...challengeDefaults,
        id: 'chal_test',
        phoneNumber: '+919876543210',
        otpHash: 'hash_123',
        purpose: 'LOGIN',
        status: 'PENDING_SEND',
        attemptCount: 0,
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 300000),
        resendAvailableAt: new Date(Date.now() + 60000),
        providerMessageId: null,
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      });

      jest.spyOn(prisma.otpChallenge, 'update').mockResolvedValue({} as never);

      const result = await authService.sendOtp({ phoneNumber: '98765 43210' });

      expect(result.challengeId).toBe('chal_test');
      expect(result.expiresIn).toBe(300);
      expect(result.resendAvailableIn).toBe(60);
      expect(result.deliveryChannel).toBe('whatsapp');
      expect(result.maskedPhoneNumber).toBe('+91******3210');
    });
  });

  describe('verifyOtp', () => {
    it('should verify valid OTP, register new user and issue session', async () => {
      const challengeId = 'chal_verify';
      const canonicalPhone = '+919876543210';
      const otp = '123456';
      const otpHash = otpCryptoService.computeKeyedHash(challengeId, canonicalPhone, 'LOGIN', otp);

      jest.spyOn(prisma.otpChallenge, 'findUnique').mockResolvedValue({
        ...challengeDefaults,
        id: challengeId,
        phoneNumber: canonicalPhone,
        otpHash,
        purpose: 'LOGIN',
        status: 'SENT',
        attemptCount: 0,
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 200000),
        resendAvailableAt: new Date(Date.now() + 30000),
        providerMessageId: 'msg_1',
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      });

      jest.spyOn(prisma.otpChallenge, 'update').mockResolvedValue({} as never);
      jest.spyOn(prisma.user, 'findUnique').mockResolvedValue(null); // New user
      jest.spyOn(prisma.user, 'create').mockResolvedValue((prismaUser = {
        id: 'user_new_1',
        phoneNumber: canonicalPhone,
        email: null,
        displayName: null,
        avatarUrl: null,
        locale: 'en',
        timezone: 'UTC',
        timeFormat: '12H',
        status: 'ACTIVE',
        accountType: 'INTERNAL',
        phoneVerifiedAt: new Date(),
        onboardingCompletedAt: null,
        lastLoginAt: null,
        lastActiveAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null, suspendedAt: null, suspensionReason: null,
        emailVerifiedAt: null,
        termsAcceptedAt: null,
      }));

      const result = await authService.verifyOtp({
        challengeId,
        phoneNumber: canonicalPhone,
        otp,
      });

      if (!('tokens' in result)) throw new Error('expected a session');
      expect(result.isNewUser).toBe(true);
      expect(result.onboardingRequired).toBe(true);
      expect(result.user.phoneVerified).toBe(true);
      expect(result.tokens.accessToken).toBe('jwt_access');
    });

    it('should increment attempt count and lock challenge after 5 failed attempts', async () => {
      const challengeId = 'chal_failed';
      const canonicalPhone = '+919876543210';
      const correctOtp = '999999';
      const wrongOtp = '000000';
      const otpHash = otpCryptoService.computeKeyedHash(
        challengeId,
        canonicalPhone,
        'LOGIN',
        correctOtp,
      );

      jest.spyOn(prisma.otpChallenge, 'findUnique').mockResolvedValue({
        ...challengeDefaults,
        id: challengeId,
        phoneNumber: canonicalPhone,
        otpHash,
        purpose: 'LOGIN',
        status: 'SENT',
        attemptCount: 4, // 5th attempt incoming
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 200000),
        resendAvailableAt: new Date(Date.now() + 30000),
        providerMessageId: 'msg_1',
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      });

      const updateSpy = jest.spyOn(prisma.otpChallenge, 'update').mockResolvedValue({} as never);

      await expect(
        authService.verifyOtp({
          challengeId,
          phoneNumber: canonicalPhone,
          otp: wrongOtp,
        }),
      ).rejects.toThrow(BadRequestException);

      // The attempt is spent atomically (bounded by maxAttempts), then the challenge is locked
      expect(prisma.otpChallenge.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ attemptCount: { lt: 5 } }),
          data: { attemptCount: { increment: 1 } },
        }),
      );
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'ATTEMPTS_EXCEEDED' }) }),
      );
    });
  });

  describe('resendOtp', () => {
    it('should reject resend if 60s cooldown is active', async () => {
      jest.spyOn(prisma.otpChallenge, 'findUnique').mockResolvedValue({
        ...challengeDefaults,
        id: 'chal_cooldown',
        phoneNumber: '+919876543210',
        otpHash: 'hash',
        purpose: 'LOGIN',
        status: 'SENT',
        attemptCount: 0,
        maxAttempts: 5,
        expiresAt: new Date(Date.now() + 250000),
        resendAvailableAt: new Date(Date.now() + 45000), // Still 45s left in cooldown!
        providerMessageId: 'msg_1',
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      });

      await expect(
        authService.resendOtp({
          challengeId: 'chal_cooldown',
          phoneNumber: '+919876543210',
        }),
      ).rejects.toThrow(HttpException);
    });
  });
});
