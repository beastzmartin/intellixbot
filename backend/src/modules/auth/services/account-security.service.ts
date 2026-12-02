import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Session, User } from '@prisma/client';
import { AuditService } from '../../audit/audit.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import {
  ChallengeChannel,
  ChallengePurpose,
  LOGIN_METHODS,
  LoginMethod,
  RECENT_AUTH_WINDOW_MS,
  RequestMeta,
  SecurityEventType,
  TicketType,
} from '../auth.constants';
import { AuthRepository } from './auth-repository.service';
import { ChallengeService, maskEmail } from './challenge.service';
import { GOOGLE, GoogleOAuthService } from './google-oauth.service';
import { IdentifierService } from './identifier.service';
import { MfaService } from './mfa.service';
import { OtpCryptoService } from './otp-crypto.service';
import { PasswordService } from './password.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';
import { SecurityEventService } from './security-event.service';
import { SessionService } from './session.service';

export interface MethodState {
  method: LoginMethod;
  /** The account holds the identity or credential this method needs. */
  configured: boolean;
  enabled: boolean;
  /** This server can currently perform the method. */
  availableOnServer: boolean;
  usable: boolean;
  lastUsedAt: Date | null;
}

@Injectable()
export class AccountSecurityService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly challenges: ChallengeService,
    private readonly passwords: PasswordService,
    private readonly mfa: MfaService,
    private readonly google: GoogleOAuthService,
    private readonly identifiers: IdentifierService,
    private readonly phones: PhoneService,
    private readonly sessions: SessionService,
    private readonly events: SecurityEventService,
    private readonly limiter: RateLimiterService,
    private readonly audit: AuditService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
    @Optional() private readonly otpCrypto?: OtpCryptoService,
  ) {}

  /** What this server can actually do, combining infrastructure readiness and global admin policy. */
  async providers() {
    const [whatsappAvail, emailAvail, googleAvail, all, pwPolicy, otpTimings] = await Promise.all([
      this.challenges.isChannelAvailableAsync('WHATSAPP'),
      this.challenges.isChannelAvailableAsync('EMAIL'),
      this.google.isConfiguredAsync(),
      this.settings?.all().catch(() => null) ?? null,
      this.passwords.getPolicy(),
      this.otpCrypto?.getRuntimeTimings() ?? Promise.resolve({ expirySeconds: 300, resendSeconds: 60 }),
    ]);

    const passwordAllowed = all ? all['auth.methods.passwordEnabled'] !== false : true;
    const whatsappAllowed = all ? all['auth.methods.whatsappOtpEnabled'] !== false : true;
    const emailAllowed = all ? all['auth.methods.emailOtpEnabled'] !== false : true;
    const googleAllowed = all ? all['auth.methods.googleEnabled'] !== false : true;
    const regEnabled = all ? all['saas.registrationEnabled'] !== false : true;
    const whatsapp = whatsappAvail && whatsappAllowed;
    const email = emailAvail && emailAllowed;
    const google = googleAvail && googleAllowed;

    return {
      password: passwordAllowed,
      whatsappOtp: whatsapp,
      emailOtp: email,
      google,
      registration: regEnabled && (whatsapp || email || google),
      registrationEnabled: regEnabled,
      requirePhoneVerification: all ? all['auth.security.requirePhoneVerification'] !== false : true,
      requireEmailVerification: all ? all['auth.security.requireEmailVerification'] !== false : true,
      passwordPolicy: {
        minLength: pwPolicy.minLength,
        maxLength: pwPolicy.maxLength,
        requireUppercase: pwPolicy.requireUppercase,
        requireNumber: pwPolicy.requireNumber,
        requireSpecial: pwPolicy.requireSpecial,
      },
      otpPolicy: {
        expirySeconds: otpTimings.expirySeconds,
        resendCooldownSeconds: otpTimings.resendSeconds,
        maxAttempts: Number(all?.['auth.otp.maxAttempts'] ?? 5),
      },
      termsUrl: String(all?.['legal.termsUrl'] || '') || '/terms',
      privacyUrl: String(all?.['legal.privacyUrl'] || '') || '/privacy',
      passkeys: false,
    };
  }

  // ------------------------------------------------------------- Overview

  private async methodStates(
    user: User,
    override: { password?: boolean; google?: boolean } = {},
  ): Promise<MethodState[]> {
    const [prefs, password, oauth, server] = await Promise.all([
      this.repo.listAuthMethods(user.id),
      this.repo.getPassword(user.id),
      this.repo.listOAuth(user.id),
      this.providers(),
    ]);
    const email = Boolean(user.email && user.emailVerifiedAt);
    const phone = Boolean(user.phoneNumber && user.phoneVerifiedAt);
    const table: Record<LoginMethod, { configured: boolean; availableOnServer: boolean }> = {
      PASSWORD: {
        configured: (override.password ?? Boolean(password)) && (email || phone),
        availableOnServer: server.password,
      },
      WHATSAPP_OTP: { configured: phone, availableOnServer: server.whatsappOtp },
      EMAIL_OTP: { configured: email, availableOnServer: server.emailOtp },
      GOOGLE: {
        configured: override.google ?? oauth.some((a) => a.provider === GOOGLE),
        availableOnServer: server.google,
      },
    };
    return LOGIN_METHODS.map((method) => {
      const pref = prefs.find((p) => p.method === method);
      const enabled = pref?.enabled !== false;
      const t = table[method];
      return {
        method,
        ...t,
        enabled,
        usable: t.configured && enabled && t.availableOnServer,
        lastUsedAt: pref?.lastUsedAt || null,
      };
    });
  }

  async overview(user: User, session: Session) {
    const fresh = (await this.repo.findUserById(user.id)) || user;
    const [methods, password, oauth, mfa, recoveryCodesRemaining, providers, recentAuth] =
      await Promise.all([
        this.methodStates(fresh),
        this.repo.getPassword(user.id),
        this.repo.listOAuth(user.id),
        this.repo.getMfa(user.id),
        this.repo.countRecoveryCodes(user.id),
        this.providers(),
        this.recentAuth(fresh, session),
      ]);
    const g = oauth.find((a) => a.provider === GOOGLE);
    return {
      identities: {
        email: { value: fresh.email, verified: Boolean(fresh.email && fresh.emailVerifiedAt) },
        phone: {
          value: fresh.phoneNumber,
          verified: Boolean(fresh.phoneNumber && fresh.phoneVerifiedAt),
          required: providers.requirePhoneVerification,
        },
      },
      methods,
      password: { set: Boolean(password), changedAt: password?.changedAt || null },
      google: {
        configuredOnServer: providers.google,
        connected: Boolean(g),
        email: g?.email || null,
        displayName: (g as any)?.displayName || null,
        avatarUrl: (g as any)?.avatarUrl || null,
        connectedAt: g?.createdAt || null,
      },
      mfa: {
        enabled: Boolean(mfa?.confirmedAt),
        enabledAt: mfa?.confirmedAt || null,
        recoveryCodesRemaining: mfa?.confirmedAt ? recoveryCodesRemaining : 0,
      },
      passkeys: { available: false },
      recentAuth,
      providers,
    };
  }

  // ------------------------------------------------------------- Step-up

  async recentAuth(user: User, session: Session) {
    const at = session.lastAuthenticatedAt ? new Date(session.lastAuthenticatedAt).getTime() : 0;
    const minsRaw = await this.settings?.get('auth.security.requireRecentAuthMinutes').catch(() => null);
    const windowMs =
      typeof minsRaw === 'number' && minsRaw >= 1 && minsRaw <= 60
        ? minsRaw * 60_000
        : RECENT_AUTH_WINDOW_MS;
    const expiresAt = at + windowMs;
    const mfaOn = await this.mfa.isEnabled(user.id);
    // Accounts with MFA must have passed it: an OTP on the primary login channel is not a factor.
    const satisfied = expiresAt > Date.now() && (!mfaOn || Boolean(session.mfaVerifiedAt));
    return {
      satisfied,
      expiresAt: satisfied ? new Date(expiresAt) : null,
      options: await this.reauthOptions(user, mfaOn),
    };
  }

  private async reauthOptions(user: User, mfaOn: boolean) {
    if (mfaOn) return [{ type: 'TOTP' as const }];
    const states = await this.methodStates(user);
    const usable = (m: LoginMethod) => Boolean(states.find((s) => s.method === m)?.usable);
    return [
      ...(usable(LoginMethod.PASSWORD) ? [{ type: 'PASSWORD' as const }] : []),
      ...(usable(LoginMethod.WHATSAPP_OTP)
        ? [
            {
              type: 'OTP' as const,
              channel: 'WHATSAPP' as const,
              masked: this.phones.maskPhoneNumber(user.phoneNumber as string),
            },
          ]
        : []),
      ...(usable(LoginMethod.EMAIL_OTP)
        ? [
            {
              type: 'OTP' as const,
              channel: 'EMAIL' as const,
              masked: maskEmail(user.email as string),
            },
          ]
        : []),
    ];
  }

  async sendStepUpOtp(user: User, channel: ChallengeChannel, meta: RequestMeta) {
    const identifier =
      channel === 'EMAIL'
        ? user.emailVerifiedAt && user.email
        : user.phoneVerifiedAt && user.phoneNumber;
    if (!identifier) {
      throw new BadRequestException({
        code: 'CHANNEL_NOT_VERIFIED',
        message: 'This contact method is not verified on your account.',
      });
    }
    return this.challenges.issue({
      channel,
      identifier,
      purpose: ChallengePurpose.STEP_UP,
      userId: user.id,
      meta,
    });
  }

  async reauthenticate(
    user: User,
    session: Session,
    input: {
      password?: string;
      challengeId?: string;
      otp?: string;
      code?: string;
      recoveryCode?: string;
    },
    meta: RequestMeta,
  ) {
    const mfaOn = await this.mfa.isEnabled(user.id);
    await this.limiter.assertBelow('reauth:fail', user.id, 8);
    let method: LoginMethod | undefined;
    let mfa = false;

    if (input.code || input.recoveryCode) {
      const used = await this.mfa.verify(user.id, input);
      if (!used) {
        await this.reauthFailed(user.id, SecurityEventType.MFA_FAILED, meta);
        throw new BadRequestException({
          code: 'MFA_CODE_INVALID',
          message: 'That code is not valid. Try the newest code from your authenticator app.',
        });
      }
      mfa = true;
      if (used === 'RECOVERY_CODE') {
        await this.events.record(user.id, SecurityEventType.RECOVERY_CODE_USED, meta);
      }
    } else if (input.password) {
      const cred = await this.repo.getPassword(user.id);
      const ok = cred
        ? await this.passwords.verify(input.password, cred.passwordHash)
        : await this.passwords.verifyDummy(input.password);
      if (!ok) {
        await this.reauthFailed(user.id, SecurityEventType.LOGIN_FAILED, meta);
        throw new BadRequestException({
          code: 'INVALID_CREDENTIALS',
          message: 'That password is incorrect.',
        });
      }
      method = LoginMethod.PASSWORD;
    } else if (input.challengeId) {
      const c = await this.challenges.verify({
        challengeId: input.challengeId,
        otp: input.otp,
        purposes: [ChallengePurpose.STEP_UP],
        userId: user.id,
        meta,
      });
      method = c.channel === 'EMAIL' ? LoginMethod.EMAIL_OTP : LoginMethod.WHATSAPP_OTP;
    } else {
      throw new BadRequestException({
        code: 'REAUTH_PROOF_REQUIRED',
        message: 'Provide a password, verification code, or authenticator code.',
      });
    }
    await this.limiter.reset('reauth:fail', user.id);
    // With MFA on, a first factor alone widens the proven methods but does not unlock sensitive actions.
    await this.sessions.markAuthenticated(session, {
      method,
      mfa,
      refreshRecentAuth: mfa || !mfaOn,
    });
    const updated = (await this.sessions.findSession(session.id)) || session;
    return this.recentAuth(user, updated);
  }

  private async reauthFailed(
    userId: string,
    type: SecurityEventType,
    meta: RequestMeta,
  ): Promise<void> {
    await this.limiter.consume('reauth:fail', userId, 8, 900);
    await this.events.record(userId, type, {
      ...meta,
      failed: true,
      metadata: { context: 'REAUTHENTICATION' },
    });
  }

  // ------------------------------------------------------------- Identifiers

  async startIdentifierChange(
    user: User,
    input: { type: 'EMAIL' | 'PHONE'; value: string; defaultCountryCode?: string },
    meta: RequestMeta,
  ) {
    const parsed = this.identifiers.parse(input.value, input.defaultCountryCode);
    const channel: ChallengeChannel = input.type === 'EMAIL' ? 'EMAIL' : 'WHATSAPP';
    if (parsed.channel !== channel) {
      throw new BadRequestException({
        code: 'INVALID_IDENTIFIER',
        message:
          input.type === 'EMAIL' ? 'Enter a valid email address.' : 'Enter a valid mobile number.',
      });
    }
    const same =
      channel === 'EMAIL'
        ? user.email === parsed.value && user.emailVerifiedAt
        : user.phoneNumber === parsed.value && user.phoneVerifiedAt;
    if (same) {
      throw new BadRequestException({
        code: 'IDENTIFIER_UNCHANGED',
        message: 'This is already verified on your account.',
      });
    }
    return this.challenges.issue({
      channel,
      identifier: parsed.value,
      purpose: ChallengePurpose.VERIFY_IDENTIFIER,
      userId: user.id,
      meta,
    });
  }

  async verifyIdentifierChange(
    user: User,
    input: { challengeId: string; otp: string },
    meta: RequestMeta,
  ) {
    const c = await this.challenges.verify({
      ...input,
      purposes: [ChallengePurpose.VERIFY_IDENTIFIER],
      userId: user.id,
      meta,
    });
    const channel = c.channel as ChallengeChannel;
    const owner = await this.repo.findUserByIdentifier(channel, c.identifier);
    if (owner && owner.id !== user.id) {
      const proven = channel === 'EMAIL' ? owner.emailVerifiedAt : owner.phoneVerifiedAt;
      if (proven) throw await this.conflict(user, owner, channel, c.identifier);
      await this.applyIdentifier(user, channel, c.identifier, meta, owner.id); // never proven by them
    } else {
      await this.applyIdentifier(user, channel, c.identifier, meta);
    }
    return { verified: true, type: channel === 'EMAIL' ? 'EMAIL' : 'PHONE', value: c.identifier };
  }

  private async conflict(
    user: User,
    owner: User,
    channel: ChallengeChannel,
    value: string,
  ): Promise<ConflictException> {
    const movable = this.keepsAnIdentity(owner, channel);
    const otherHasMfa = await this.mfa.isEnabled(owner.id);
    const resolutionToken = movable
      ? await this.repo.issueTicket(TicketType.IDENTIFIER_CONFLICT, {
          userId: user.id,
          ttlSeconds: 600,
          payload: { otherUserId: owner.id, channel, value },
        })
      : null;
    const kind = channel === 'EMAIL' ? 'email address' : 'mobile number';
    return new ConflictException({
      code: 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT',
      message: movable
        ? `You own another account that uses this ${kind}. You can move it to this account.`
        : `Another account uses this ${kind} as its only sign-in identity. Sign in to that account, add a different verified contact, then try again.`,
      resolutionToken,
      requiresMfa: otherHasMfa,
      otherAccount: {
        displayName: owner.displayName,
        createdAt: owner.createdAt,
      },
    });
  }

  private keepsAnIdentity(user: User, removing: ChallengeChannel): boolean {
    return removing === 'EMAIL'
      ? Boolean(user.phoneNumber && user.phoneVerifiedAt)
      : Boolean(user.email && user.emailVerifiedAt);
  }

  /**
   * Explicit duplicate-account resolution. The caller proved ownership of the identifier itself and
   * (when the other account has MFA) must also pass that account's second factor. Workspaces and
   * data are never merged; only the sign-in identifier moves.
   */
  async resolveIdentifierConflict(
    user: User,
    input: { resolutionToken: string; mfaCode?: string; recoveryCode?: string },
    meta: RequestMeta,
  ) {
    const ticket = await this.repo.findTicket(
      TicketType.IDENTIFIER_CONFLICT,
      input.resolutionToken,
    );
    const expired = () =>
      new BadRequestException({
        code: 'RESOLUTION_EXPIRED',
        message: 'This request expired. Verify the contact again.',
      });
    if (!ticket || ticket.userId !== user.id) throw expired();
    if (!(await this.repo.spendTicketAttempt(ticket.id, 5))) throw expired();
    const p = JSON.parse(ticket.payload || '{}') as {
      otherUserId: string;
      channel: ChallengeChannel;
      value: string;
    };
    const other = await this.repo.findUserById(p.otherUserId);
    const stillHolds =
      other && (p.channel === 'EMAIL' ? other.email : other.phoneNumber) === p.value;
    if (!other || !stillHolds || !this.keepsAnIdentity(other, p.channel)) throw expired();
    if (await this.mfa.isEnabled(other.id)) {
      const used = await this.mfa.verify(other.id, {
        code: input.mfaCode,
        recoveryCode: input.recoveryCode,
      });
      if (!used) {
        await this.events.record(other.id, SecurityEventType.MFA_FAILED, { ...meta, failed: true });
        throw new BadRequestException({
          code: 'MFA_CODE_INVALID',
          message: 'Enter a valid authenticator or recovery code for the other account.',
        });
      }
    }
    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();
    await this.applyIdentifier(user, p.channel, p.value, meta, other.id);
    await this.sessions.revokeAllUserSessions(other.id, 'IDENTIFIER_MOVED');
    await this.events.record(other.id, SecurityEventType.IDENTIFIER_MOVED_AWAY, {
      ...meta,
      metadata: { type: p.channel },
    });
    return { verified: true, type: p.channel === 'EMAIL' ? 'EMAIL' : 'PHONE', value: p.value };
  }

  private async applyIdentifier(
    user: User,
    channel: ChallengeChannel,
    value: string,
    meta: RequestMeta,
    fromUserId?: string,
  ): Promise<void> {
    const before = (await this.repo.findUserById(user.id)) || user;
    const previous =
      channel === 'EMAIL'
        ? before.emailVerifiedAt && before.email
        : before.phoneVerifiedAt && before.phoneNumber;
    try {
      await this.repo.assignIdentifier(user.id, channel, value, fromUserId);
    } catch (err) {
      if (['P2002', 'P2034'].includes((err as { code?: string }).code || '')) {
        throw new ConflictException({
          code: 'IDENTIFIER_TAKEN',
          message: 'This contact was just claimed by another account. Please try again.',
        });
      }
      throw err;
    }
    const changed = Boolean(previous && previous !== value);
    const type =
      channel === 'EMAIL'
        ? changed
          ? SecurityEventType.EMAIL_CHANGED
          : SecurityEventType.EMAIL_ADDED
        : changed
          ? SecurityEventType.PHONE_CHANGED
          : SecurityEventType.PHONE_ADDED;
    await this.events.record(user.id, type, {
      ...meta,
      alsoNotify: changed
        ? channel === 'EMAIL'
          ? { email: previous as string }
          : { phone: previous as string }
        : undefined,
    });
    await this.audit.logEvent({
      userId: user.id,
      action: `account.${channel === 'EMAIL' ? 'email' : 'phone'}.${changed ? 'changed' : 'added'}`,
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  async removeIdentifier(user: User, type: 'EMAIL' | 'PHONE', meta: RequestMeta) {
    const fresh = (await this.repo.findUserById(user.id)) || user;
    const value = type === 'EMAIL' ? fresh.email : fresh.phoneNumber;
    if (!value)
      throw new NotFoundException({ code: 'IDENTIFIER_NOT_SET', message: 'Nothing to remove.' });
    const after: User =
      type === 'EMAIL'
        ? { ...fresh, email: null, emailVerifiedAt: null }
        : { ...fresh, phoneNumber: null, phoneVerifiedAt: null };
    await this.assertStillReachable(after);
    if (
      type === 'PHONE' &&
      fresh.accountType !== 'EXTERNAL_CLIENT' &&
      (await this.settings?.get('auth.security.requirePhoneVerification').catch(() => true)) !== false
    ) {
      throw new ForbiddenException({
        code: 'PHONE_VERIFICATION_REQUIRED',
        message: 'A verified mobile number is required. Change your mobile number instead of removing it.',
      });
    }
    const wasVerified = type === 'EMAIL' ? fresh.emailVerifiedAt : fresh.phoneVerifiedAt;
    await this.repo.updateUser(
      user.id,
      type === 'EMAIL'
        ? { email: null, emailVerifiedAt: null }
        : { phoneNumber: null, phoneVerifiedAt: null },
    );
    await this.events.record(
      user.id,
      type === 'EMAIL' ? SecurityEventType.EMAIL_REMOVED : SecurityEventType.PHONE_REMOVED,
      {
        ...meta,
        alsoNotify: wasVerified
          ? type === 'EMAIL'
            ? { email: value }
            : { phone: value }
          : undefined,
      },
    );
    return { removed: true };
  }

  /** Refuses any change that would strand the account without a login or recovery path. */
  private async assertStillReachable(
    after: User,
    override: { password?: boolean; google?: boolean; disabling?: LoginMethod } = {},
  ): Promise<void> {
    const states = await this.methodStates(after, override);
    const usable = states.filter((s) => s.usable && s.method !== override.disabling);
    const recoverable =
      Boolean(after.email && after.emailVerifiedAt) ||
      Boolean(after.phoneNumber && after.phoneVerifiedAt);
    if (usable.length === 0 || !recoverable) {
      throw new ForbiddenException({
        code: 'LAST_LOGIN_METHOD',
        message:
          'Add another verified login method first. Your account must keep a way to sign in and recover.',
      });
    }
  }

  async setMethodEnabled(user: User, method: LoginMethod, enabled: boolean, meta: RequestMeta) {
    const fresh = (await this.repo.findUserById(user.id)) || user;
    const state = (await this.methodStates(fresh)).find((s) => s.method === method);
    if (enabled && !state?.configured) {
      throw new BadRequestException({
        code: 'LOGIN_METHOD_NOT_CONFIGURED',
        message: 'Set this method up before turning it on.',
      });
    }
    if (!enabled) await this.assertStillReachable(fresh, { disabling: method });
    await this.repo.upsertAuthMethod(user.id, method, { enabled });
    await this.events.record(
      user.id,
      enabled ? SecurityEventType.LOGIN_METHOD_ENABLED : SecurityEventType.LOGIN_METHOD_DISABLED,
      { ...meta, metadata: { method } },
    );
    return { method, enabled };
  }

  // ------------------------------------------------------------- Password

  async setPassword(
    user: User,
    session: Session,
    input: { currentPassword?: string; newPassword: string },
    meta: RequestMeta,
  ) {
    const existing = await this.repo.getPassword(user.id);
    if (existing) {
      await this.limiter.assertBelow('reauth:fail', user.id, 8);
      if (
        !input.currentPassword ||
        !(await this.passwords.verify(input.currentPassword, existing.passwordHash))
      ) {
        await this.reauthFailed(user.id, SecurityEventType.LOGIN_FAILED, meta);
        throw new BadRequestException({
          code: 'INVALID_CREDENTIALS',
          message: 'Your current password is incorrect.',
        });
      }
      if (await this.passwords.verify(input.newPassword, existing.passwordHash)) {
        throw new BadRequestException({
          code: 'PASSWORD_UNCHANGED',
          message: 'Choose a password you are not already using.',
        });
      }
    }
    const fresh = (await this.repo.findUserById(user.id)) || user;
    await this.passwords.assertAcceptable(input.newPassword, [
      fresh.displayName,
      fresh.email,
      fresh.phoneNumber,
    ]);
    await this.repo.setPassword(user.id, await this.passwords.hash(input.newPassword));
    if (!existing)
      await this.repo.upsertAuthMethod(user.id, LoginMethod.PASSWORD, { enabled: true });
    await this.repo.invalidateTickets(user.id, TicketType.PASSWORD_RESET);
    // Choosing a password in this session proves it, so password-only workspaces open right away
    await this.sessions.markAuthenticated(session, {
      method: LoginMethod.PASSWORD,
      refreshRecentAuth: false,
    });
    if (existing) {
      await this.sessions.revokeAllUserSessions(user.id, 'PASSWORD_CHANGED', session.id);
    }
    await this.events.record(
      user.id,
      existing ? SecurityEventType.PASSWORD_CHANGED : SecurityEventType.PASSWORD_CREATED,
      { ...meta, sessionId: session.id },
    );
    return {
      message: existing ? 'Password changed. Other devices were signed out.' : 'Password created.',
    };
  }

  async removePassword(user: User, meta: RequestMeta) {
    const fresh = (await this.repo.findUserById(user.id)) || user;
    await this.assertStillReachable(fresh, { password: false });
    await this.repo.deletePassword(user.id);
    await this.events.record(user.id, SecurityEventType.PASSWORD_REMOVED, meta);
    return { message: 'Password removed.' };
  }

  async disconnectGoogle(user: User, meta: RequestMeta) {
    const fresh = (await this.repo.findUserById(user.id)) || user;
    await this.assertStillReachable(fresh, { google: false });
    await this.repo.unlinkOAuth(user.id, GOOGLE);
    await this.events.record(user.id, SecurityEventType.GOOGLE_DISCONNECTED, meta);
    return { message: 'Google account disconnected.' };
  }

  // ------------------------------------------------------------- MFA

  beginMfa(user: User) {
    return this.mfa.beginSetup(
      user.id,
      user.email || user.phoneNumber || user.displayName || 'account',
    );
  }

  async confirmMfa(user: User, session: Session, code: string, meta: RequestMeta) {
    await this.limiter.consume('mfa:setup', user.id, 10, 900);
    const recoveryCodes = await this.mfa.confirmSetup(user.id, code);
    await this.sessions.markAuthenticated(session, { mfa: true, refreshRecentAuth: true });
    // Sessions opened before MFA existed never proved it, so they must sign in again.
    await this.sessions.revokeAllUserSessions(user.id, 'MFA_ENABLED', session.id);
    await this.events.record(user.id, SecurityEventType.MFA_ENABLED, meta);
    return { enabled: true, recoveryCodes };
  }

  async disableMfa(user: User, proof: { code?: string; recoveryCode?: string }, meta: RequestMeta) {
    await this.limiter.assertBelow('reauth:fail', user.id, 8);
    if (!(await this.mfa.verify(user.id, proof))) {
      await this.reauthFailed(user.id, SecurityEventType.MFA_FAILED, meta);
      throw new BadRequestException({
        code: 'MFA_CODE_INVALID',
        message: 'Enter a valid authenticator or recovery code to turn this off.',
      });
    }
    await this.repo.deleteMfa(user.id);
    await this.sessions.clearMfaProof(user.id);
    await this.events.record(user.id, SecurityEventType.MFA_DISABLED, meta);
    return { enabled: false };
  }

  async regenerateRecoveryCodes(user: User, meta: RequestMeta) {
    if (!(await this.mfa.isEnabled(user.id))) {
      throw new BadRequestException({
        code: 'MFA_NOT_ENABLED',
        message: 'Turn on two-factor authentication first.',
      });
    }
    const recoveryCodes = await this.mfa.regenerateRecoveryCodes(user.id);
    await this.events.record(user.id, SecurityEventType.RECOVERY_CODES_REGENERATED, meta);
    return { recoveryCodes };
  }
}
