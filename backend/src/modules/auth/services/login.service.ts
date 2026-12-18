import { ForbiddenException, Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { User } from '@prisma/client';
import * as crypto from 'crypto';
import { AuditService } from '../../audit/audit.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { LoginMethod, RequestMeta, SecurityEventType, TicketType } from '../auth.constants';
import { describeUserAgent } from '../user-agent.util';
import { AuthRepository } from './auth-repository.service';
import { MfaService } from './mfa.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';
import { SecurityEventService } from './security-event.service';
import { SessionService, TokenPair } from './session.service';

export interface LoginOptions {
  rememberMe?: boolean;
  clientPlatform?: string;
  deviceId?: string;
  isNewUser?: boolean;
  /** The person tried to register an identifier that already had an account. */
  accountAlreadyExisted?: boolean;
}

export interface LoginSuccess {
  mfaRequired: false;
  user: ReturnType<typeof presentUser>;
  isNewUser: boolean;
  accountAlreadyExisted: boolean;
  onboardingRequired: boolean;
  session: { id: string };
  tokens: TokenPair;
}

export interface LoginMfaRequired {
  mfaRequired: true;
  mfaToken: string;
  mfaMethods: Array<'TOTP' | 'RECOVERY_CODE'>;
  expiresIn: number;
}

export interface LoginPhoneGateRequired {
  mfaRequired: false;
  phoneVerificationRequired: true;
  phoneVerificationToken: string;
  maskedPhoneNumber?: string;
  hasPhoneOnFile: boolean;
  userPreview: {
    displayName: string | null;
    email: string | null;
    avatarUrl: string | null;
  };
  expiresIn: number;
}

export type LoginResult = LoginSuccess | LoginMfaRequired | LoginPhoneGateRequired;

const MFA_TTL_SECONDS = 600;
const PHONE_GATE_TTL_SECONDS = 1800;
const MFA_MAX_ATTEMPTS = 5;

export function presentUser(user: User) {
  return {
    id: user.id,
    phoneNumber: user.phoneNumber,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    locale: user.locale,
    timezone: user.timezone,
    status: user.status,
    phoneVerified: Boolean(user.phoneVerifiedAt),
    emailVerified: Boolean(user.emailVerifiedAt),
    onboardingCompleted: Boolean(user.onboardingCompletedAt && user.displayName),
  };
}

/** The one place where a proven first factor becomes a session, whichever method proved it. */
@Injectable()
export class LoginService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly events: SecurityEventService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiterService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
    @Optional() private readonly phones?: PhoneService,
  ) { }

  assertAccountActive(user: User): void {
    if (user.status !== 'ACTIVE' || user.deletedAt) {
      throw new UnauthorizedException({
        code: 'ACCOUNT_NOT_ACTIVE',
        message: `Your account is ${user.status.toLowerCase()}. Please contact support.`,
      });
    }
  }

  async isMethodEnabled(userId: string, method: LoginMethod): Promise<boolean> {
    const rows = await this.repo.listAuthMethods(userId);
    return rows.find((r) => r.method === method)?.enabled !== false;
  }

  private async isMethodAllowedGlobally(method: LoginMethod): Promise<boolean> {
    const all = await this.settings?.all().catch(() => null);
    if (!all) return true;
    const map: Record<LoginMethod, boolean> = {
      [LoginMethod.GOOGLE]: all['auth.methods.googleEnabled'] !== false,
      [LoginMethod.PASSWORD]: all['auth.methods.passwordEnabled'] !== false,
      [LoginMethod.WHATSAPP_OTP]: all['auth.methods.whatsappOtpEnabled'] !== false,
      [LoginMethod.EMAIL_OTP]: all['auth.methods.emailOtpEnabled'] !== false,
    };
    return map[method] !== false;
  }

  private async shouldRequirePhoneVerification(user: User): Promise<boolean> {
    if (user.phoneVerifiedAt) return false;
    if (['EXTERNAL_CLIENT', 'GUEST', 'PROJECT_COLLABORATOR'].includes(user.accountType || '')) return false;
    const raw = await this.settings?.get('auth.security.requirePhoneVerification').catch(() => true);
    return raw !== false;
  }

  private async issuePhoneGate(
    user: User,
    method: LoginMethod,
    options: LoginOptions,
    mfaVerified: boolean,
  ): Promise<LoginPhoneGateRequired> {
    const phoneVerificationToken = await this.repo.issueTicket(TicketType.PHONE_VERIFY_GATE, {
      userId: user.id,
      ttlSeconds: PHONE_GATE_TTL_SECONDS,
      payload: { method, mfaVerified, ...options },
    });
    return {
      mfaRequired: false,
      phoneVerificationRequired: true,
      phoneVerificationToken,
      hasPhoneOnFile: Boolean(user.phoneNumber),
      maskedPhoneNumber:
        user.phoneNumber && this.phones
          ? this.phones.maskPhoneNumber(user.phoneNumber)
          : undefined,
      userPreview: {
        displayName: user.displayName,
        email: user.email,
        avatarUrl: user.avatarUrl,
      },
      expiresIn: PHONE_GATE_TTL_SECONDS,
    };
  }

  /** Call only after the caller has fully verified the first factor. */
  async complete(
    user: User,
    method: LoginMethod,
    meta: RequestMeta,
    options: LoginOptions = {},
  ): Promise<LoginResult> {
    this.assertAccountActive(user);
    if (!(await this.isMethodAllowedGlobally(method))) {
      await this.events.record(user.id, SecurityEventType.LOGIN_FAILED, {
        ...meta,
        failed: true,
        metadata: { method, reason: 'LOGIN_METHOD_DISABLED_GLOBALLY' },
      });
      throw new ForbiddenException({
        code: 'LOGIN_METHOD_DISABLED_GLOBALLY',
        message: 'This sign-in method has been disabled by platform security policy.',
      });
    }
    if (!(await this.isMethodEnabled(user.id, method))) {
      await this.events.record(user.id, SecurityEventType.LOGIN_FAILED, {
        ...meta,
        failed: true,
        metadata: { method, reason: 'METHOD_DISABLED' },
      });
      throw new ForbiddenException({
        code: 'LOGIN_METHOD_DISABLED',
        message: 'This sign-in method is turned off for your account. Use another method.',
      });
    }
    if (await this.mfa.isEnabled(user.id)) {
      const mfaToken = await this.repo.issueTicket(TicketType.MFA_LOGIN, {
        userId: user.id,
        ttlSeconds: MFA_TTL_SECONDS,
        payload: { method, ...options },
      });
      return {
        mfaRequired: true,
        mfaToken,
        mfaMethods: ['TOTP', 'RECOVERY_CODE'],
        expiresIn: MFA_TTL_SECONDS,
      };
    }
    if (await this.shouldRequirePhoneVerification(user)) {
      return this.issuePhoneGate(user, method, options, false);
    }
    return this.finalize(user, method, meta, options, false);
  }

  async completeMfa(
    mfaToken: string,
    proof: { code?: string; recoveryCode?: string },
    meta: RequestMeta,
  ): Promise<LoginSuccess | LoginPhoneGateRequired> {
    const expired = () =>
      new UnauthorizedException({
        code: 'MFA_SESSION_EXPIRED',
        message: 'Your sign-in expired. Please sign in again.',
      });
    const ticket = await this.repo.findTicket(TicketType.MFA_LOGIN, mfaToken);
    if (!ticket?.userId) throw expired();
    // Bounded per ticket and per account, so restarting the login does not reset the budget.
    await this.limiter.assertBelow('mfa:fail', ticket.userId, 10);
    if (!(await this.repo.spendTicketAttempt(ticket.id, MFA_MAX_ATTEMPTS))) throw expired();

    const user = await this.repo.findUserById(ticket.userId);
    if (!user) throw expired();
    this.assertAccountActive(user);

    const used = await this.mfa.verify(user.id, proof);
    if (!used) {
      await this.limiter.consume('mfa:fail', user.id, 10, 900);
      await this.events.record(user.id, SecurityEventType.MFA_FAILED, { ...meta, failed: true });
      throw new UnauthorizedException({
        code: 'MFA_CODE_INVALID',
        message: 'That code is not valid. Try the newest code from your authenticator app.',
      });
    }
    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();
    await this.limiter.reset('mfa:fail', user.id);
    if (used === 'RECOVERY_CODE') {
      await this.events.record(user.id, SecurityEventType.RECOVERY_CODE_USED, meta);
    }
    const { method, ...options } = JSON.parse(ticket.payload || '{}') as LoginOptions & {
      method: LoginMethod;
    };
    if (await this.shouldRequirePhoneVerification(user)) {
      return this.issuePhoneGate(user, method, options, true);
    }
    return this.finalize(user, method, meta, options, true);
  }

  finalizeAfterPhoneGate(
    user: User,
    method: LoginMethod,
    meta: RequestMeta,
    options: LoginOptions,
    mfaVerified: boolean,
  ): Promise<LoginSuccess> {
    return this.finalize(user, method, meta, options, mfaVerified);
  }

  private async finalize(
    user: User,
    method: LoginMethod,
    meta: RequestMeta,
    options: LoginOptions,
    mfaVerified: boolean,
  ): Promise<LoginSuccess> {
    const fresh = await this.repo.updateUser(user.id, { lastLoginAt: new Date() });
    await this.repo.upsertAuthMethod(user.id, method, { lastUsedAt: new Date() });

    const { session, tokens } = await this.sessions.createSession(fresh, {
      deviceId: options.deviceId,
      clientPlatform: options.clientPlatform || 'WEB',
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
      method,
      rememberMe: options.rememberMe,
      mfaVerified,
    });

    const deviceKey = meta.deviceToken || options.deviceId;
    if (deviceKey) {
      const ua = describeUserAgent(meta.userAgent);
      const device = await this.repo.touchDevice(
        user.id,
        crypto.createHash('sha256').update(deviceKey).digest('hex'),
        `${ua.browser} on ${ua.os}`,
      );
      if (device.isNew && device.hadOthers) {
        await this.events.record(user.id, SecurityEventType.NEW_DEVICE_LOGIN, {
          ...meta,
          sessionId: session.id,
          metadata: { method },
        });
      }
    }
    await this.events.record(user.id, SecurityEventType.LOGIN_SUCCESS, {
      ...meta,
      sessionId: session.id,
      metadata: { method, mfa: mfaVerified },
    });
    await this.audit.logEvent({
      userId: user.id,
      action: options.isNewUser ? 'auth.user.registered' : 'auth.user.logged_in',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { method },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    const presented = presentUser(fresh);
    return {
      mfaRequired: false,
      user: presented,
      isNewUser: Boolean(options.isNewUser),
      accountAlreadyExisted: Boolean(options.accountAlreadyExisted),
      onboardingRequired: !presented.onboardingCompleted,
      session: { id: session.id },
      tokens,
    };
  }
}
