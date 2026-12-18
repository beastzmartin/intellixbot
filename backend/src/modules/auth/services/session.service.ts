import { forwardRef, Inject, Injectable, UnauthorizedException, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveJwtAccessSecret } from '../../../config/jwt-secret.util';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { Session, User } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { NotificationDeviceService } from '../../notifications/services/notification-device.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { authDevStore } from '../auth-dev.store';
import {
  isDatabaseConnectionError,
  isLocalDevEnvironment,
  LoginMethod,
  SecurityEventType,
} from '../auth.constants';
import { describeUserAgent } from '../user-agent.util';
import { SecurityEventService } from './security-event.service';

export interface TokenPair {
  accessToken: string;
  /** Absent when a concurrent request already rotated the token (the newer cookie stays valid). */
  refreshToken?: string;
  expiresInSeconds: number;
}

export interface SessionWithUser extends Session {
  user: User;
}

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);
  private readonly jwtSecret: string;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  private readonly shortRefreshTtlSeconds: number;
  private readonly absoluteTtlSeconds: number;
  /** Two tabs may refresh at once; the just-rotated token is tolerated briefly, never re-issued. */
  private static readonly ROTATION_GRACE_MS = 30_000;

  static getDevSession(id: string): SessionWithUser | undefined {
    const session = authDevStore.sessions.get(id);
    const user = session && authDevStore.users.get(session.userId);
    return session && user ? { ...session, user } : undefined;
  }

  private async run<T>(db: () => Promise<T>, dev: () => T): Promise<T> {
    try {
      return await db();
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return dev();
      throw err;
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    @Optional() private readonly securityEvents?: SecurityEventService,
    @Optional()
    @Inject(forwardRef(() => NotificationDeviceService))
    private readonly notificationDevices?: NotificationDeviceService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {
    this.jwtSecret = resolveJwtAccessSecret(this.configService);
    this.accessTtlSeconds = this.configService.get<number>('auth.jwtTtlSeconds', 900);
    this.refreshTtlSeconds = this.configService.get<number>('auth.refreshTokenTtlSeconds', 2592000);
    this.shortRefreshTtlSeconds = this.configService.get<number>(
      'auth.shortSessionTtlSeconds',
      43200,
    );
    this.absoluteTtlSeconds = this.configService.get<number>(
      'auth.sessionAbsoluteTtlSeconds',
      7776000,
    );
  }

  /**
   * Hashes a raw refresh token using SHA-256 for persistent database storage.
   */
  hashRefreshToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  private async runtimeTtls(): Promise<{
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
    shortTtlSeconds: number;
    absoluteTtlSeconds: number;
    maxConcurrentSessions: number | null;
  }> {
    const all = await this.settings?.all().catch(() => null);
    const num = (key: keyof NonNullable<typeof all>, fallback: number, min: number, max: number) => {
      const v = Number(all?.[key]);
      return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
    };
    const maxConc = all?.['auth.session.maxConcurrentSessions'];
    return {
      accessTtlSeconds: num('auth.session.accessTtlSeconds', this.accessTtlSeconds, 300, 86400),
      refreshTtlSeconds: num('auth.session.refreshTtlSeconds', this.refreshTtlSeconds, 3600, 31536000),
      shortTtlSeconds: num('auth.session.shortTtlSeconds', this.shortRefreshTtlSeconds, 1800, 604800),
      absoluteTtlSeconds: num('auth.session.absoluteTtlSeconds', this.absoluteTtlSeconds, 86400, 31536000),
      maxConcurrentSessions: typeof maxConc === 'number' && maxConc >= 1 ? maxConc : null,
    };
  }

  /**
   * Creates a new authenticated session in database and returns token pair.
   */
  async createSession(
    user: User,
    params: {
      deviceId?: string;
      clientPlatform?: string;
      userAgent?: string;
      ipAddress?: string;
      method?: LoginMethod;
      rememberMe?: boolean;
      mfaVerified?: boolean;
      /** A platform administrator acting as the user: fixed end time, never extended, no device cap. */
      impersonation?: { impersonatorId: string; impersonationId: string; expiresAt: Date };
    },
  ): Promise<{ session: Session; tokens: TokenPair }> {
    const rt = await this.runtimeTtls();
    const rawRefreshToken = crypto.randomBytes(32).toString('hex');
    const imp = params.impersonation;
    const rememberMe = imp ? false : params.rememberMe !== false;
    const now = new Date();
    const ttl = rememberMe ? rt.refreshTtlSeconds : rt.shortTtlSeconds;
    const data = {
      userId: user.id,
      tokenFamilyId: crypto.randomUUID() as string,
      refreshTokenHash: this.hashRefreshToken(rawRefreshToken),
      deviceId: params.deviceId || null,
      clientPlatform: params.clientPlatform || 'WEB',
      userAgent: params.userAgent || null,
      ipAddress: params.ipAddress || null,
      expiresAt: imp ? imp.expiresAt : new Date(now.getTime() + ttl * 1000),
      authMethods: imp ? JSON.stringify(['IMPERSONATION']) : params.method ? JSON.stringify([params.method]) : null,
      rememberMe,
      // An administrator never inherits the user's recent-auth or MFA proof, so sensitive steps stay closed.
      lastAuthenticatedAt: imp ? null : now,
      mfaVerifiedAt: !imp && params.mfaVerified ? now : null,
      impersonatorId: imp?.impersonatorId ?? null,
      impersonationId: imp?.impersonationId ?? null,
    };

    if (!imp && rt.maxConcurrentSessions && rt.maxConcurrentSessions > 0) {
      await this.enforceConcurrentCap(user.id, rt.maxConcurrentSessions - 1);
    }

    const session: Session = await this.run(
      () => this.prisma.session.create({ data }),
      () => {
        const row: Session = {
          ...data,
          id: `sess_dev_${crypto.randomUUID()}`,
          lastActivityAt: now,
          revokedAt: null,
          revocationReason: null,
          createdAt: now,
          previousRefreshTokenHash: null,
          refreshRotatedAt: null,
        };
        authDevStore.sessions.set(row.id, row);
        return row;
      },
    );

    const accessToken = this.generateAccessToken(user, session, rt.accessTtlSeconds);

    await this.auditService.logEvent({
      userId: user.id,
      action: 'auth.session.created',
      resourceType: 'session',
      resourceId: session.id,
      metadata: {
        platform: session.clientPlatform,
        deviceId: session.deviceId,
      },
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });

    return {
      session,
      tokens: {
        accessToken,
        refreshToken: `${session.id}.${rawRefreshToken}`,
        expiresInSeconds: rt.accessTtlSeconds,
      },
    };
  }

  private async enforceConcurrentCap(userId: string, keepCount: number): Promise<void> {
    const active = await this.run(
      () =>
        this.prisma.session.findMany({
          where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { lastActivityAt: 'desc' },
          select: { id: true },
        }),
      () =>
        [...authDevStore.sessions.values()]
          .filter((s) => s.userId === userId && !s.revokedAt && s.expiresAt > new Date())
          .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
          .map((s) => ({ id: s.id })),
    );
    const excessIds = active.slice(Math.max(0, keepCount)).map((s) => s.id);
    if (!excessIds.length) return;
    await this.revokeWhere(
      { id: { in: excessIds }, userId, revokedAt: null },
      (s) => s.userId === userId && excessIds.includes(s.id) && !s.revokedAt,
      'CONCURRENT_SESSION_LIMIT',
    );
  }

  private ttlSeconds(rememberMe: boolean): number {
    return rememberMe ? this.refreshTtlSeconds : this.shortRefreshTtlSeconds;
  }

  findSession(id: string): Promise<SessionWithUser | null> {
    return this.run(
      () =>
        this.prisma.session.findUnique({
          where: { id },
          include: { user: true },
        }) as Promise<SessionWithUser | null>,
      () => SessionService.getDevSession(id) || null,
    );
  }

  private async update(id: string, data: Partial<Session>): Promise<void> {
    await this.run(
      () => this.prisma.session.update({ where: { id }, data }).then(() => undefined),
      () => void Object.assign(authDevStore.sessions.get(id) || {}, data),
    );
  }

  /** Records that the holder of this session just proved a credential (step-up). */
  async markAuthenticated(
    session: Session,
    proof: { method?: LoginMethod; mfa?: boolean; refreshRecentAuth: boolean },
  ): Promise<void> {
    const methods = new Set<string>(session.authMethods ? JSON.parse(session.authMethods) : []);
    if (proof.method) methods.add(proof.method);
    const now = new Date();
    await this.update(session.id, {
      authMethods: JSON.stringify([...methods]),
      ...(proof.refreshRecentAuth ? { lastAuthenticatedAt: now } : {}),
      ...(proof.mfa ? { mfaVerifiedAt: now } : {}),
    });
  }

  /** MFA was turned off: no existing session may keep satisfying an MFA requirement. */
  async clearMfaProof(userId: string): Promise<void> {
    await this.run(
      () =>
        this.prisma.session
          .updateMany({ where: { userId }, data: { mfaVerifiedAt: null } })
          .then(() => undefined),
      () => {
        for (const s of authDevStore.sessions.values())
          if (s.userId === userId) s.mfaVerifiedAt = null;
      },
    );
  }

  /**
   * Generates a signed JWT access token.
   */
  generateAccessToken(user: User, session: Session, ttlSeconds = this.accessTtlSeconds): string {
    const payload = {
      sub: user.id,
      sessionId: session.id,
      tokenFamilyId: session.tokenFamilyId,
      status: user.status,
    };

    return this.jwtService.sign(payload, {
      secret: this.jwtSecret,
      expiresIn: ttlSeconds,
    });
  }

  /**
   * Rotates a refresh token: invalidates old token, creates updated session entry,
   * and verifies against token reuse attacks.
   */
  async rotateSession(
    compositeRefreshToken: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{ session: Session; tokens: TokenPair; user: User }> {
    const [sessionId, rawToken] = compositeRefreshToken.split('.');
    if (!sessionId || !rawToken) {
      throw new UnauthorizedException('Malformed refresh token format.');
    }

    const session = await this.findSession(sessionId);

    if (!session) {
      throw new UnauthorizedException('Session does not exist.');
    }

    // A session the user or an administrator deliberately ended is simply over, not an attack.
    if (session.revokedAt && session.revocationReason && session.revocationReason !== 'ROTATED') {
      throw new UnauthorizedException('Session has been signed out.');
    }

    // Reuse detection: If session was already revoked, an attacker or compromised client is reusing tokens!
    if (session.revokedAt) {
      this.logger.warn(
        `[SECURITY] Compromised refresh token reuse detected for user ${session.userId}, family ${session.tokenFamilyId}!`,
      );

      await this.revokeFamily(session, ipAddress, userAgent);
      throw this.compromised();
    }

    // Verify token hash
    const candidateHash = this.hashRefreshToken(rawToken);
    const isValid = crypto.timingSafeEqual(
      Buffer.from(candidateHash, 'hex'),
      Buffer.from(session.refreshTokenHash, 'hex'),
    );

    const isPrevious =
      !isValid &&
      Boolean(session.previousRefreshTokenHash) &&
      crypto.timingSafeEqual(
        Buffer.from(candidateHash, 'hex'),
        Buffer.from(session.previousRefreshTokenHash as string, 'hex'),
      );

    if (!isValid && !isPrevious) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    // Check expiration
    if (new Date() > session.expiresAt) {
      throw new UnauthorizedException('Session has expired.');
    }

    // Verify user account status
    if (session.user.deletedAt || session.user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        session.user.deletedAt
          ? 'Account is inactive or has been removed.'
          : `Account is ${session.user.status}.`,
      );
    }

    const rt = await this.runtimeTtls();
    const now = Date.now();
    if (now - session.createdAt?.getTime?.() > rt.absoluteTtlSeconds * 1000) {
      throw new UnauthorizedException('Session has reached its maximum lifetime. Sign in again.');
    }

    if (isPrevious) {
      const rotatedAt = session.refreshRotatedAt?.getTime() || 0;
      if (now - rotatedAt > SessionService.ROTATION_GRACE_MS) {
        this.logger.warn(`[SECURITY] Rotated refresh token replayed for session ${session.id}.`);
        await this.revokeFamily(session, ipAddress, userAgent);
        throw this.compromised();
      }
      return this.accessOnly(session, rt.accessTtlSeconds);
    }

    // Rotate: compare-and-set so exactly one concurrent request can mint the next refresh token.
    const newRawRefreshToken = crypto.randomBytes(32).toString('hex');
    const refreshTtl =
      session.rememberMe !== false ? rt.refreshTtlSeconds : rt.shortTtlSeconds;
    const data = {
      refreshTokenHash: this.hashRefreshToken(newRawRefreshToken),
      previousRefreshTokenHash: session.refreshTokenHash,
      refreshRotatedAt: new Date(now),
      lastActivityAt: new Date(now),
      // A "log in as" session keeps the end time the administrator chose.
      expiresAt: session.impersonationId ? session.expiresAt : new Date(now + refreshTtl * 1000),
    };
    const won = await this.run(
      async () => {
        const res = await this.prisma.session.updateMany({
          where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
          data,
        });
        return res.count === 1;
      },
      () => {
        const row = authDevStore.sessions.get(session.id);
        if (!row || row.refreshTokenHash !== session.refreshTokenHash) return false;
        Object.assign(row, data);
        return true;
      },
    );
    if (!won) return this.accessOnly(session, rt.accessTtlSeconds);

    const updatedSession = { ...session, ...data };
    await this.auditService.logEvent({
      userId: session.userId,
      action: 'auth.session.refreshed',
      resourceType: 'session',
      resourceId: session.id,
      ipAddress,
      userAgent,
    });

    return {
      session: updatedSession,
      user: session.user,
      tokens: {
        accessToken: this.generateAccessToken(session.user, updatedSession, rt.accessTtlSeconds),
        refreshToken: `${updatedSession.id}.${newRawRefreshToken}`,
        expiresInSeconds: rt.accessTtlSeconds,
      },
    };
  }

  private accessOnly(session: SessionWithUser, ttlSeconds = this.accessTtlSeconds) {
    return {
      session,
      user: session.user,
      tokens: {
        accessToken: this.generateAccessToken(session.user, session, ttlSeconds),
        expiresInSeconds: ttlSeconds,
      },
    };
  }

  private compromised(): UnauthorizedException {
    return new UnauthorizedException(
      'Session compromise detected. All related sessions have been revoked.',
    );
  }

  private async revokeFamily(
    session: Session,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<void> {
    await this.revokeWhere(
      { tokenFamilyId: session.tokenFamilyId },
      (s) => s.tokenFamilyId === session.tokenFamilyId,
      'REFRESH_TOKEN_REUSE_DETECTED',
    );
    await this.auditService.logEvent({
      userId: session.userId,
      action: 'auth.session.refresh_reuse_detected',
      resourceType: 'session',
      resourceId: session.id,
      metadata: { tokenFamilyId: session.tokenFamilyId },
      ipAddress,
      userAgent,
    });
    await this.securityEvents?.record(session.userId, SecurityEventType.REFRESH_TOKEN_REUSE, {
      ipAddress,
      userAgent,
      sessionId: session.id,
      failed: true,
    });
  }

  private async revokeWhere(
    where: Record<string, unknown>,
    match: (s: Session) => boolean,
    reason: string,
  ): Promise<void> {
    const data = { revokedAt: new Date(), revocationReason: reason };
    await this.run(
      () => this.prisma.session.updateMany({ where, data }).then(() => undefined),
      () => {
        for (const s of authDevStore.sessions.values()) if (match(s)) Object.assign(s, data);
      },
    );
  }

  /**
   * Revokes a specific session.
   */
  async revokeSession(sessionId: string, userId: string, reason = 'USER_LOGOUT'): Promise<void> {
    const session = await this.findSession(sessionId);

    if (!session || session.userId !== userId) {
      throw new UnauthorizedException('Session not found or not owned by current user.');
    }

    await this.update(sessionId, { revokedAt: new Date(), revocationReason: reason });
    await this.notificationDevices?.revokeSessionDevices(userId, sessionId).catch(() => null);

    await this.auditService.logEvent({
      userId,
      action: 'auth.session.revoked',
      resourceType: 'session',
      resourceId: sessionId,
      metadata: { reason },
    });
  }

  /**
   * Revokes all active sessions for a user.
   */
  async revokeAllUserSessions(
    userId: string,
    reason = 'LOGOUT_ALL_DEVICES',
    exceptSessionId?: string,
  ): Promise<void> {
    await this.revokeWhere(
      { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      (s) => s.userId === userId && !s.revokedAt && s.id !== exceptSessionId,
      reason,
    );

    await this.auditService.logEvent({
      userId,
      action: 'auth.user.logged_out_all',
      resourceType: 'user',
      resourceId: userId,
      metadata: { reason },
    });
  }

  /**
   * Lists all non-revoked, unexpired sessions belonging to the user.
   */
  async listUserSessions(userId: string, currentSessionId?: string) {
    const sessions = await this.run(
      () =>
        this.prisma.session.findMany({
          where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { lastActivityAt: 'desc' },
        }),
      () =>
        [...authDevStore.sessions.values()]
          .filter((s) => s.userId === userId && !s.revokedAt && s.expiresAt > new Date())
          .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime()),
    );

    return sessions.map((s) => ({
      id: s.id,
      clientPlatform: s.clientPlatform,
      ...describeUserAgent(s.userAgent),
      authMethods: s.authMethods ? (JSON.parse(s.authMethods) as string[]) : [],
      mfaVerified: Boolean(s.mfaVerifiedAt),
      ipAddress: s.ipAddress,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt,
      expiresAt: s.expiresAt,
      isCurrent: s.id === currentSessionId,
    }));
  }
}
