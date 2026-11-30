import { BadRequestException, ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { authDevStore } from '../auth-dev.store';
import {
  ChallengePurpose,
  isDatabaseConnectionError,
  isLocalDevEnvironment,
  LoginMethod,
  RequestMeta,
  SecurityEventType,
  TicketType,
} from '../auth.constants';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { ResendOtpDto } from '../dto/resend-otp.dto';
import { SendOtpDto } from '../dto/send-otp.dto';
import { VerifyOtpDto } from '../dto/verify-otp.dto';
import { AuthRepository } from './auth-repository.service';
import { ChallengeResponse, ChallengeService } from './challenge.service';
import { IdentifierService } from './identifier.service';
import { LoginOptions, LoginResult, LoginService } from './login.service';
import { PasswordService } from './password.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';
import { SecurityEventService } from './security-event.service';

const REGISTRATION_TICKET_TTL = 1800;

export interface RegistrationRequired {
  registrationRequired: true;
  registrationToken: string;
  maskedIdentifier?: string;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === 'P2002';
}

/**
 * Sign-in and registration for every method. All paths resolve to one global account and finish in
 * LoginService, so no method can create a parallel identity or skip account-level protections.
 */
@Injectable()
export class AuthService {
  @Optional() @Inject(PlatformSettingsService)
  private readonly platformSettings?: PlatformSettingsService;
  @Optional() @Inject(PrismaService) private readonly prisma?: PrismaService;

  constructor(
    private readonly repo: AuthRepository,
    private readonly challenges: ChallengeService,
    private readonly login: LoginService,
    private readonly passwords: PasswordService,
    private readonly identifiers: IdentifierService,
    private readonly phones: PhoneService,
    private readonly limiter: RateLimiterService,
    private readonly events: SecurityEventService,
    private readonly config: ConfigService,
  ) {}

  // ------------------------------------------------------- Offline development helpers

  static registerDevAdmin(phone: string, name: string): void {
    if (!isLocalDevEnvironment()) return;
    const now = new Date();
    authDevStore.users.set('admin_dev_id_001', {
      id: 'admin_dev_id_001',
      phoneNumber: phone,
      email: null,
      emailVerifiedAt: null,
      termsAcceptedAt: now,
      accountType: 'INTERNAL',
      displayName: name,
      avatarUrl: null,
      locale: 'en',
      timezone: 'UTC',
      timeFormat: '12H',
      status: 'ACTIVE',
      phoneVerifiedAt: now,
      onboardingCompletedAt: now,
      lastLoginAt: null,
      lastActiveAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null, suspendedAt: null, suspensionReason: null,
    });
  }

  static getDevUser(identifier: string): User | undefined {
    if (!isLocalDevEnvironment()) return undefined;
    return (
      authDevStore.users.get(identifier) ||
      [...authDevStore.users.values()].find((u) => u.phoneNumber === identifier)
    );
  }

  // ------------------------------------------------------- One-time codes (WhatsApp & e-mail)

  async sendOtp(
    dto: SendOtpDto,
    ipAddress = '127.0.0.1',
    userAgent = 'unknown',
    requestId = 'no-id',
  ): Promise<ChallengeResponse> {
    return this.challenges.issue({
      channel: 'WHATSAPP',
      identifier: this.phones.normalizeToE164(dto.phoneNumber, dto.defaultCountryCode),
      purpose: ChallengePurpose.LOGIN,
      meta: { ipAddress, userAgent, requestId },
    });
  }

  async sendEmailOtp(email: string, meta: RequestMeta): Promise<ChallengeResponse> {
    return this.challenges.issue({
      channel: 'EMAIL',
      identifier: email,
      purpose: ChallengePurpose.LOGIN,
      meta,
    });
  }

  async resendOtp(
    dto: ResendOtpDto,
    ipAddress = '127.0.0.1',
    userAgent = 'unknown',
    requestId = 'no-id',
  ): Promise<ChallengeResponse> {
    return this.challenges.resend(dto.challengeId, { ipAddress, userAgent, requestId });
  }

  /**
   * Verifies a login code. WhatsApp keeps its original behaviour (first verified login registers the
   * account). An unknown e-mail must finish registration explicitly, so no e-mail-only account is
   * created before the person has accepted the terms.
   */
  async verifyOtp(
    dto: VerifyOtpDto,
    ipAddress = '127.0.0.1',
    userAgent = 'unknown',
    deviceToken?: string,
  ): Promise<LoginResult | RegistrationRequired> {
    const meta: RequestMeta = { ipAddress, userAgent, deviceToken };
    const challenge = await this.challenges.verify({
      challengeId: dto.challengeId,
      otp: dto.otp || dto.code,
      purposes: [ChallengePurpose.LOGIN],
      identifier: dto.phoneNumber ? this.phones.normalizeToE164(dto.phoneNumber) : undefined,
      meta,
    });
    const options: LoginOptions = {
      rememberMe: dto.rememberMe,
      clientPlatform: dto.clientPlatform,
      deviceId: dto.deviceId,
    };

    if (challenge.channel === 'EMAIL') {
      const user = await this.repo.findUserByVerifiedEmail(challenge.identifier);
      if (user) return this.login.complete(user, LoginMethod.EMAIL_OTP, meta, options);
      return this.registrationRequired({ email: challenge.identifier }, LoginMethod.EMAIL_OTP);
    }

    const adminPhone = this.config.get<string>('auth.admin.phoneNumber', '');
    const isSeedAdmin = Boolean(adminPhone) && challenge.identifier === adminPhone;
    const { user, created } = await this.findOrCreateByPhone(
      challenge.identifier,
      isSeedAdmin
        ? {
            displayName: this.config.get<string>('auth.admin.displayName', 'System Administrator'),
            onboardingCompletedAt: new Date(),
          }
        : {},
      meta,
    );
    return this.login.complete(user, LoginMethod.WHATSAPP_OTP, meta, {
      ...options,
      isNewUser: created,
    });
  }

  /** Resolves a just-proven contact to its account: existing, pending (claimed), or new. */
  async resolveProvenContact(
    channel: 'WHATSAPP' | 'EMAIL',
    contact: string,
    profile: Partial<User>,
    meta: RequestMeta,
  ): Promise<{ user: User; created: boolean }> {
    return channel === 'EMAIL'
      ? this.findOrCreateByEmail(contact, profile, meta)
      : this.findOrCreateByPhone(contact, profile, meta);
  }

  private async findOrCreateByPhone(
    phone: string,
    defaults: Partial<User>,
    meta: RequestMeta,
    passwordHash?: string,
  ): Promise<{ user: User; created: boolean }> {
    const existing = await this.repo.findUserByPhone(phone);
    if (existing) {
      if (existing.phoneVerifiedAt) return { user: existing, created: false };
      return {
        user: await this.repo.updateUser(existing.id, { phoneVerifiedAt: new Date() }),
        created: false,
      };
    }
    return this.createAccount(
      { phoneNumber: phone, phoneVerifiedAt: new Date(), ...defaults },
      meta,
      {
        passwordHash,
        refind: () => this.repo.findUserByPhone(phone),
      },
    );
  }

  private async createAccount(
    data: Partial<User>,
    meta: RequestMeta,
    extras: {
      passwordHash?: string;
      oauth?: { provider: string; providerAccountId: string; email: string | null };
      refind: () => Promise<User | null>;
    },
  ): Promise<{ user: User; created: boolean }> {
    try {
      const pending = data.email
        ? await this.repo.claimPendingAccount('EMAIL', data.email, data)
        : data.phoneNumber
          ? await this.repo.claimPendingAccount('WHATSAPP', data.phoneNumber, data)
          : null;
      if (pending) {
        if (extras.passwordHash) await this.repo.setPassword(pending.id, extras.passwordHash);
        if (extras.oauth) await this.repo.linkOAuth(pending.id, extras.oauth);
        await this.events.record(pending.id, SecurityEventType.ACCOUNT_CREATED, meta);
        return { user: pending, created: true };
      }
      await this.assertPhoneRegistration(Boolean(data.phoneNumber), data.email);
      // People invited by a workspace were handled above and may always finish joining
      if (!(await this.registrationOpen(data))) {
        throw new ForbiddenException({
          code: 'REGISTRATION_DISABLED',
          message: 'New registrations are turned off right now. Ask your workspace for an invitation.',
        });
      }
      const user = await this.repo.createUser(
        { status: 'ACTIVE', ...data },
        { passwordHash: extras.passwordHash, oauth: extras.oauth },
      );
      await this.events.record(user.id, SecurityEventType.ACCOUNT_CREATED, meta);
      return { user, created: true };
    } catch (err) {
      // Two simultaneous first logins: the unique constraint guarantees a single account.
      const winner = isUniqueViolation(err) ? await extras.refind() : null;
      if (winner) return { user: winner, created: false };
      throw err;
    }
  }

  /** New accounts start from a mobile number. Email and Google can still be added to an account later. */
  private async assertPhoneRegistration(hasPhone: boolean, email?: string | null): Promise<void> {
    if (hasPhone) return;
    let only = false;
    try {
      only = (await this.platformSettings?.get('saas.phoneOnlyRegistration')) === true;
      // Someone a workspace invited by email may still join with that email
      if (only && email && (await this.invitedByEmail(email))) return;
    } catch (err) {
      if (!isLocalDevEnvironment() || !isDatabaseConnectionError(err)) throw err;
    }
    if (only) {
      throw new ForbiddenException({
        code: 'PHONE_REGISTRATION_ONLY',
        message: 'Create your account with a mobile number. You can add an email afterwards.',
      });
    }
  }

  private async invitedByEmail(email: string): Promise<boolean> {
    const open = { status: { in: ['PENDING', 'SENT', 'DELIVERED'] }, expiresAt: { gt: new Date() } };
    const [a, b] = await Promise.all([
      this.prisma?.invitation.findFirst({ where: { recipientEmail: email, ...open }, select: { id: true } }),
      this.prisma?.clientInvitation.findFirst({ where: { email, ...open }, select: { id: true } }),
    ]);
    return Boolean(a || b);
  }

  private async registrationOpen(data: Partial<User>): Promise<boolean> {
    try {
      if ((await this.platformSettings?.get('saas.registrationEnabled')) !== false) return true;
      const invited = [
        ...(data.email ? [{ recipientEmail: data.email }] : []),
        ...(data.phoneNumber ? [{ recipientPhoneNumber: data.phoneNumber }] : []),
      ];
      if (!invited.length) return false;
      return Boolean(
        await this.prisma?.invitation.findFirst({
          where: { OR: invited, status: { in: ['PENDING', 'SENT', 'DELIVERED'] }, expiresAt: { gt: new Date() } },
        }),
      );
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return true;
      throw err;
    }
  }

  // ------------------------------------------------------- Password login

  async loginWithPassword(
    input: { identifier: string; defaultCountryCode?: string; password: string } & LoginOptions,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const { channel, value } = this.identifiers.parse(input.identifier, input.defaultCountryCode);
    const invalid = new BadRequestException({
      code: 'INVALID_CREDENTIALS',
      message: 'The email, mobile number, or password is incorrect.',
    });

    // Identical limits whether or not the account exists.
    await this.limiter.consume('pw:ip', meta.ipAddress, 60, 900);
    await this.limiter.assertBelow(
      'pw:fail',
      value,
      5,
      'Too many failed sign-in attempts. Wait 15 minutes, use a one-time code, or reset your password.',
    );

    const user = await this.repo.findUserByIdentifier(channel, value);
    const provenIdentifier = channel === 'EMAIL' ? user?.emailVerifiedAt : user?.phoneVerifiedAt;
    const credential = user && provenIdentifier ? await this.repo.getPassword(user.id) : null;
    const ok = credential
      ? await this.passwords.verify(input.password, credential.passwordHash)
      : await this.passwords.verifyDummy(input.password);

    if (!user || !credential || !ok) {
      if (user) {
        await this.events.record(user.id, SecurityEventType.LOGIN_FAILED, {
          ...meta,
          failed: true,
          metadata: { method: LoginMethod.PASSWORD },
        });
      }
      await this.limiter.consume(
        'pw:fail',
        value,
        5,
        900,
        'Too many failed sign-in attempts. Wait 15 minutes, use a one-time code, or reset your password.',
      );
      throw invalid;
    }
    await this.limiter.reset('pw:fail', value);
    if (this.passwords.needsRehash(credential.passwordHash)) {
      await this.repo.rehashPassword(
        user.id,
        credential.passwordHash,
        await this.passwords.hash(input.password),
      );
    }
    return this.login.complete(user, LoginMethod.PASSWORD, meta, {
      rememberMe: input.rememberMe,
      clientPlatform: input.clientPlatform,
      deviceId: input.deviceId,
    });
  }

  // ------------------------------------------------------- Registration

  /** Sends a verification code. Nothing is created until ownership of the identifier is proven. */
  async startRegistration(
    input: {
      displayName: string;
      identifier: string;
      defaultCountryCode?: string;
      password?: string;
    },
    meta: RequestMeta,
  ): Promise<ChallengeResponse> {
    const { channel, value } = this.identifiers.parse(input.identifier, input.defaultCountryCode);
    this.challenges.assertChannelAvailable(channel);
    await this.limiter.consume('register:ip', meta.ipAddress, 20, 3600);
    if (input.password)
      await this.passwords.assertAcceptable(input.password, [input.displayName, value]);
    return this.challenges.issue({
      channel,
      identifier: value,
      purpose: ChallengePurpose.REGISTER,
      payload: {
        displayName: input.displayName.trim(),
        passwordHash: input.password ? await this.passwords.hash(input.password) : null,
        termsAcceptedAt: new Date().toISOString(),
      },
      meta,
    });
  }

  async verifyRegistration(
    input: { challengeId: string; otp: string } & LoginOptions,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const challenge = await this.challenges.verify({
      challengeId: input.challengeId,
      otp: input.otp,
      purposes: [ChallengePurpose.REGISTER],
      meta,
    });
    const payload = JSON.parse(challenge.payload || '{}') as {
      displayName: string;
      passwordHash: string | null;
      termsAcceptedAt: string;
    };
    const isEmail = challenge.channel === 'EMAIL';
    const method = isEmail ? LoginMethod.EMAIL_OTP : LoginMethod.WHATSAPP_OTP;
    const profile: Partial<User> = {
      displayName: payload.displayName,
      termsAcceptedAt: new Date(payload.termsAcceptedAt),
    };

    // The identifier already has an account: its owner just proved it, so sign them in. The name
    // and password typed into the registration form are deliberately NOT applied to it.
    const { user, created } = isEmail
      ? await this.findOrCreateByEmail(
          challenge.identifier,
          profile,
          meta,
          payload.passwordHash || undefined,
        )
      : await this.findOrCreateByPhone(
          challenge.identifier,
          profile,
          meta,
          payload.passwordHash || undefined,
        );

    return this.login.complete(user, method, meta, {
      rememberMe: input.rememberMe,
      clientPlatform: input.clientPlatform,
      deviceId: input.deviceId,
      isNewUser: created,
      accountAlreadyExisted: !created,
    });
  }

  private async findOrCreateByEmail(
    email: string,
    profile: Partial<User>,
    meta: RequestMeta,
    passwordHash?: string,
  ): Promise<{ user: User; created: boolean }> {
    const existing = await this.repo.findUserByVerifiedEmail(email);
    if (existing) return { user: existing, created: false };
    return this.createAccount({ email, emailVerifiedAt: new Date(), ...profile }, meta, {
      passwordHash,
      refind: () => this.repo.findUserByVerifiedEmail(email),
    });
  }

  async registrationRequired(
    identity: {
      email: string;
      displayName?: string;
      oauth?: { provider: string; providerAccountId: string };
    },
    method: LoginMethod,
  ): Promise<RegistrationRequired> {
    await this.assertPhoneRegistration(false, identity.email);
    const registrationToken = await this.repo.issueTicket(TicketType.REGISTRATION, {
      ttlSeconds: REGISTRATION_TICKET_TTL,
      payload: { ...identity, method },
    });
    return { registrationRequired: true, registrationToken };
  }

  /** Finishes registration for an e-mail proven by one-time code or by Google. */
  async completeRegistration(
    input: { registrationToken: string; displayName: string; password?: string } & LoginOptions,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const ticket = await this.repo.findTicket(TicketType.REGISTRATION, input.registrationToken);
    const expired = () =>
      new BadRequestException({
        code: 'REGISTRATION_EXPIRED',
        message: 'Your verification expired. Please verify your email again.',
      });
    if (!ticket) throw expired();
    const payload = JSON.parse(ticket.payload || '{}') as {
      email: string;
      method: LoginMethod;
      oauth?: { provider: string; providerAccountId: string };
    };
    if (input.password) {
      await this.passwords.assertAcceptable(input.password, [input.displayName, payload.email]);
    }
    const passwordHash = input.password ? await this.passwords.hash(input.password) : undefined;
    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();

    const existing = await this.repo.findUserByVerifiedEmail(payload.email);
    const { user, created } = existing
      ? { user: existing, created: false }
      : await this.createAccount(
          {
            email: payload.email,
            emailVerifiedAt: new Date(),
            displayName: input.displayName.trim(),
            termsAcceptedAt: new Date(),
          },
          meta,
          {
            passwordHash,
            oauth: payload.oauth ? { ...payload.oauth, email: payload.email } : undefined,
            refind: () => this.repo.findUserByVerifiedEmail(payload.email),
          },
        );
    // An account appeared meanwhile: never attach Google to it implicitly.
    if (!created && payload.method === LoginMethod.GOOGLE) {
      throw new BadRequestException({
        code: 'ACCOUNT_EXISTS_LINK_REQUIRED',
        message:
          'An account already uses this email. Sign in to it, then connect Google in settings.',
      });
    }
    return this.login.complete(user, payload.method, meta, {
      rememberMe: input.rememberMe,
      clientPlatform: input.clientPlatform,
      deviceId: input.deviceId,
      isNewUser: created,
      accountAlreadyExisted: !created,
    });
  }
}
