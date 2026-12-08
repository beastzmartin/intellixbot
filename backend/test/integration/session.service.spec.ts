import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SessionService } from '../../src/modules/auth/services/session.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { UnauthorizedException } from '@nestjs/common';
import { User, Session } from '@prisma/client';

describe('SessionService Integration Tests', () => {
  let sessionService: SessionService;
  let prisma: PrismaService;

  const mockUser: User = {
    id: 'user_123',
    phoneNumber: '+919876543210',
    email: null,
    emailVerifiedAt: null,
    termsAcceptedAt: null,
    displayName: 'Test User',
    avatarUrl: null,
    locale: 'en',
    timezone: 'UTC',
    timeFormat: '12H',
    status: 'ACTIVE',
    accountType: 'INTERNAL',
    phoneVerifiedAt: new Date(),
    onboardingCompletedAt: new Date(),
    lastLoginAt: new Date(),
    lastActiveAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null, suspendedAt: null, suspensionReason: null,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionService,
        {
          provide: PrismaService,
          useValue: {
            session: {
              create: jest.fn(),
              findUnique: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
              findMany: jest.fn(),
            },
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn().mockReturnValue('mocked.jwt.token'),
            verify: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, def: unknown) => def),
          },
        },
        {
          provide: AuditService,
          useValue: {
            logEvent: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    sessionService = module.get<SessionService>(SessionService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it('should create session with SHA-256 hashed refresh token', async () => {
    const mockSession = {
      id: 'sess_123',
      userId: mockUser.id,
      tokenFamilyId: 'family_123',
      refreshTokenHash: 'hash_123',
      deviceId: 'device_iphone',
      clientPlatform: 'IOS',
      userAgent: 'Mozilla',
      ipAddress: '127.0.0.1',
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + 2592000 * 1000),
      revokedAt: null,
      revocationReason: null,
      createdAt: new Date(),
      authMethods: null,
      rememberMe: true,
      lastAuthenticatedAt: new Date(),
      mfaVerifiedAt: null,
      previousRefreshTokenHash: null,
      refreshRotatedAt: null,
      impersonatorId: null,
      impersonationId: null,
    };

    jest.spyOn(prisma.session, 'create').mockResolvedValue(mockSession);

    const result = await sessionService.createSession(mockUser, {
      deviceId: 'device_iphone',
      clientPlatform: 'IOS',
    });

    expect(result.session.id).toBe('sess_123');
    expect(result.tokens.accessToken).toBe('mocked.jwt.token');
    expect(result.tokens.refreshToken).toMatch(/^sess_123\.[a-f0-9]{64}$/);
  });

  it('should rotate session successfully when valid refresh token is submitted', async () => {
    const rawToken = 'a'.repeat(64);
    const tokenHash = sessionService.hashRefreshToken(rawToken);

    const existingSession = {
      id: 'sess_999',
      userId: mockUser.id,
      tokenFamilyId: 'family_999',
      refreshTokenHash: tokenHash,
      expiresAt: new Date(Date.now() + 100000),
      revokedAt: null,
      user: mockUser,
    } as unknown as Session & { user: User };

    jest.spyOn(prisma.session, 'findUnique').mockResolvedValue(existingSession);
    const cas = jest.spyOn(prisma.session, 'updateMany').mockResolvedValue({ count: 1 });

    const rotated = await sessionService.rotateSession(`sess_999.${rawToken}`);
    expect(rotated.tokens.accessToken).toBe('mocked.jwt.token');
    expect(rotated.tokens.refreshToken).toContain('sess_999.');
    // Compare-and-set on the presented hash: only one concurrent refresh can win
    expect(cas.mock.calls[0][0]?.where).toMatchObject({ refreshTokenHash: tokenHash, revokedAt: null });
  });

  it('tolerates a just-rotated token briefly (multi-tab) without minting a new refresh token', async () => {
    const raw = 'c'.repeat(64);
    jest.spyOn(prisma.session, 'findUnique').mockResolvedValue({
      id: 's', userId: mockUser.id, tokenFamilyId: 'f', refreshTokenHash: 'd'.repeat(64),
      previousRefreshTokenHash: sessionService.hashRefreshToken(raw), refreshRotatedAt: new Date(),
      expiresAt: new Date(Date.now() + 1e5), createdAt: new Date(), revokedAt: null, user: mockUser,
    } as never);
    const res = await sessionService.rotateSession(`s.${raw}`);
    expect(res.tokens.accessToken).toBe('mocked.jwt.token');
    expect(res.tokens.refreshToken).toBeUndefined();
  });

  it('revokes the family when a rotated-out token is replayed after the grace window', async () => {
    const raw = 'e'.repeat(64);
    jest.spyOn(prisma.session, 'findUnique').mockResolvedValue({
      id: 's', userId: mockUser.id, tokenFamilyId: 'fam', refreshTokenHash: 'd'.repeat(64),
      previousRefreshTokenHash: sessionService.hashRefreshToken(raw),
      refreshRotatedAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 1e5), createdAt: new Date(), revokedAt: null, user: mockUser,
    } as never);
    const revoke = jest.spyOn(prisma.session, 'updateMany').mockResolvedValue({ count: 1 });
    await expect(sessionService.rotateSession(`s.${raw}`)).rejects.toThrow(UnauthorizedException);
    expect(revoke).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ revocationReason: 'REFRESH_TOKEN_REUSE_DETECTED' }) }),
    );
  });

  it('should detect token reuse and revoke entire token family', async () => {
    const rawToken = 'b'.repeat(64);
    const revokedSession = {
      id: 'sess_revoked',
      userId: mockUser.id,
      tokenFamilyId: 'family_compromised',
      refreshTokenHash: 'old_hash',
      expiresAt: new Date(Date.now() + 100000),
      revokedAt: new Date(), // Already revoked!
      revocationReason: 'ROTATED',
      user: mockUser,
    } as unknown as Session & { user: User };

    jest.spyOn(prisma.session, 'findUnique').mockResolvedValue(revokedSession);
    const updateManySpy = jest.spyOn(prisma.session, 'updateMany').mockResolvedValue({ count: 3 });

    await expect(sessionService.rotateSession(`sess_revoked.${rawToken}`)).rejects.toThrow(
      UnauthorizedException,
    );

    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tokenFamilyId: 'family_compromised' },
        data: expect.objectContaining({
          revocationReason: 'REFRESH_TOKEN_REUSE_DETECTED',
        }),
      }),
    );
  });
});
