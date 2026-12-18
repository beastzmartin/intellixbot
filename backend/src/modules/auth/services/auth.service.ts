import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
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
import {
  EmailRegisterStartDto,
  PhoneGateSendDto,
  PhoneGateVerifyDto,
  RegistrationPhoneSendDto,
  RegistrationPhoneVerifyDto,
} from '../dto/multi-login.dto';
import { ResendOtpDto } from '../dto/resend-otp.dto';
import { SendOtpDto } from '../dto/send-otp.dto';
import { VerifyOtpDto } from '../dto/verify-otp.dto';
import { AuthRepository } from './auth-repository.service';
import { ChallengeResponse, ChallengeService, maskEmail } from './challenge.service';
import { IdentifierService, normalizeEmail } from './identifier.service';
import { LoginOptions, LoginResult, LoginService } from './login.service';
import { MfaService } from './mfa.service';
import { PasswordService } from './password.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';
import { SecurityEventService } from './security-event.service';

const REGISTRATION_TICKET_TTL = 1800;

export interface RegistrationRequired {
  registrationRequired: true;
  registrationToken: string;
  maskedIdentifier?: string;
  nextStep?: 'VERIFY_PHONE_OTP' | 'COMPLETE';
  email?: string;
  phoneNumber?: string;
  maskedPhoneNumber?: string;
  maskedEmail?: string;
  emailVerified?: boolean;
  displayName?: string;
  challenge?: ChallengeResponse;
}

interface RegistrationTicketPayload {
  email?: string;
  emailVerified?: boolean;
  phoneNumber?: string;
  displayName?: string;
  avatarUrl?: string | null;
  passwordHash?: string | null;
  termsAcceptedAt?: string;
  method: LoginMethod;
  oauth?: {
    provider: string;
    providerAccountId: string;
    email: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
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
    @Optional() private readonly mfa?: MfaService,
  ) {}

  async isPhoneVerificationRequired(): Promise<boolean> {
    try {
      const val = await this.platformSettings?.get('auth.security.requirePhoneVerification');
      return val !== false;
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return true;
      throw err;
    }
  }

  private async isExternalClientInviteOnly(email?: string | null): Promise<boolean> {
    if (!email || !this.prisma) return false;
    try {
      const open = { status: { in: ['PENDING', 'SENT', 'DELIVERED'] }, expiresAt: { gt: new Date() } };
      const [clientInv, wsInv] = await Promise.all([
        this.prisma.clientInvitation.findFirst({ where: { email, ...open }, select: { id: true } }),
        this.prisma.invitation.findFirst({
          where: { recipientEmail: email, workspaceId: { not: null }, ...open },
          select: { id: true },
        }),
      ]);
      return Boolean(clientInv && !wsInv);
    } catch {
      return false;
    }
  }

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
      if (existing.deletedAt || !['ACTIVE', 'PENDING_ACTIVATION'].includes(existing.status)) {
        this.login.assertAccountActive(existing);
      }
      if (existing.status === 'ACTIVE') {
        if (existing.phoneVerifiedAt) return { user: existing, created: false };
        return {
          user: await this.repo.updateUser(existing.id, { phoneVerifiedAt: new Date() }),
          created: false,
        };
      }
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
      oauth?: {
        provider: string;
        providerAccountId: string;
        email: string | null;
        displayName?: string | null;
        avatarUrl?: string | null;
      };
      refind: () => Promise<User | null>;
    },
  ): Promise<{ user: User; created: boolean }> {
    try {
      const pending = await this.repo.claimOrActivatePendingAccount({
        verifiedEmail: data.email || null,
        verifiedPhone: data.phoneNumber || null,
        profile: data,
        passwordHash: extras.passwordHash,
        oauth: extras.oauth,
      });
      if (pending) {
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
    await this.challenges.assertChannelAvailableAsync(channel);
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
  ): Promise<LoginResult | RegistrationRequired> {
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

    if (isEmail) {
      const existing = await this.repo.findUserByVerifiedEmail(challenge.identifier);
      if (existing) {
        return this.login.complete(existing, method, meta, {
          rememberMe: input.rememberMe,
          clientPlatform: input.clientPlatform,
          deviceId: input.deviceId,
          isNewUser: false,
          accountAlreadyExisted: true,
        });
      }
      if (
        (await this.isPhoneVerificationRequired()) &&
        !(await this.isExternalClientInviteOnly(challenge.identifier))
      ) {
        const registrationToken = await this.repo.issueTicket(TicketType.REGISTRATION, {
          ttlSeconds: REGISTRATION_TICKET_TTL,
          payload: {
            email: challenge.identifier,
            emailVerified: true,
            displayName: payload.displayName,
            passwordHash: payload.passwordHash,
            termsAcceptedAt: payload.termsAcceptedAt,
            method: payload.passwordHash ? LoginMethod.PASSWORD : LoginMethod.EMAIL_OTP,
          },
        });
        return {
          registrationRequired: true,
          registrationToken,
          nextStep: 'VERIFY_PHONE_OTP',
          email: challenge.identifier,
          maskedEmail: maskEmail(challenge.identifier),
          maskedIdentifier: maskEmail(challenge.identifier),
          emailVerified: true,
          displayName: payload.displayName,
        };
      }
    }

    const profile: Partial<User> = {
      displayName: payload.displayName,
      termsAcceptedAt: new Date(payload.termsAcceptedAt),
    };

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

  // ------------------------------------------------------- Unified Email+Password + Mandatory Phone Verification

  async startEmailRegistration(
    dto: EmailRegisterStartDto,
    meta: RequestMeta,
  ): Promise<
    ChallengeResponse & {
      nextStep: 'VERIFY_EMAIL_OTP';
      email: string;
      phoneNumber: string;
      maskedPhoneNumber: string;
    }
  > {
    if (dto.confirmPassword !== undefined && dto.confirmPassword !== dto.password) {
      throw new BadRequestException({
        code: 'PASSWORD_MISMATCH',
        message: 'Password and confirm password do not match.',
      });
    }
    const email = normalizeEmail(dto.email);
    const phoneNumber = this.phones.normalizeToE164(dto.phoneNumber, dto.defaultCountryCode);

    if (!(await this.registrationOpen({ email, phoneNumber }))) {
      throw new ForbiddenException({
        code: 'REGISTRATION_DISABLED',
        message: 'New registrations are turned off right now. Ask your workspace for an invitation.',
      });
    }

    await this.challenges.assertChannelAvailableAsync('EMAIL');
    if (await this.isPhoneVerificationRequired()) {
      await this.challenges.assertChannelAvailableAsync('WHATSAPP');
    }
    await this.limiter.consume('register:ip', meta.ipAddress, 20, 3600);

    const [existingByEmail, existingByPhone] = await Promise.all([
      this.repo.findUserByVerifiedEmail(email),
      this.repo.findUserByPhone(phoneNumber),
    ]);
    if (existingByEmail && existingByEmail.status !== 'PENDING_ACTIVATION') {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_EXISTS',
        existingChannel: 'EMAIL',
        message:
          'An account with this email already exists. Sign in with your existing method instead.',
      });
    }
    if (existingByPhone && existingByPhone.status !== 'PENDING_ACTIVATION') {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_EXISTS',
        existingChannel: 'PHONE',
        message:
          'An account with this mobile number already exists. Sign in via WhatsApp OTP or password instead.',
      });
    }

    await this.passwords.assertAcceptable(dto.password, [dto.fullName, email, phoneNumber]);
    const passwordHash = await this.passwords.hash(dto.password);

    const challenge = await this.challenges.issue({
      channel: 'EMAIL',
      identifier: email,
      purpose: ChallengePurpose.REGISTER,
      payload: {
        displayName: dto.fullName.trim(),
        email,
        phoneNumber,
        passwordHash,
        termsAcceptedAt: new Date().toISOString(),
        method: LoginMethod.PASSWORD,
        flow: 'EMAIL_SIGNUP',
      },
      meta,
    });

    return {
      ...challenge,
      nextStep: 'VERIFY_EMAIL_OTP',
      email,
      phoneNumber,
      maskedPhoneNumber: this.phones.maskPhoneNumber(phoneNumber),
    };
  }

  async verifyEmailRegistration(
    dto: { challengeId: string; otp: string },
    meta: RequestMeta,
  ): Promise<RegistrationRequired> {
    const challenge = await this.challenges.verify({
      challengeId: dto.challengeId,
      otp: dto.otp,
      purposes: [ChallengePurpose.REGISTER],
      meta,
    });
    if (challenge.channel !== 'EMAIL') {
      throw new BadRequestException({
        code: 'OTP_CHALLENGE_INVALID',
        message: 'Expected an email verification code.',
      });
    }
    const payload = JSON.parse(challenge.payload || '{}') as RegistrationTicketPayload;
    const email = normalizeEmail(payload.email || challenge.identifier);
    const existing = await this.repo.findUserByVerifiedEmail(email);
    if (existing && existing.status !== 'PENDING_ACTIVATION') {
      throw new ConflictException({
        code: 'ACCOUNT_ALREADY_EXISTS',
        existingChannel: 'EMAIL',
        message: 'An account already uses this email. Sign in with your existing account.',
      });
    }

    const registrationToken = await this.repo.issueTicket(TicketType.REGISTRATION, {
      ttlSeconds: REGISTRATION_TICKET_TTL,
      payload: {
        displayName: payload.displayName || '',
        email,
        emailVerified: true,
        phoneNumber: payload.phoneNumber,
        passwordHash: payload.passwordHash,
        termsAcceptedAt: payload.termsAcceptedAt || new Date().toISOString(),
        method: LoginMethod.PASSWORD,
      },
    });
    const ticket = await this.repo.findTicket(TicketType.REGISTRATION, registrationToken);

    let phoneChallenge: ChallengeResponse | undefined;
    if (payload.phoneNumber && ticket) {
      phoneChallenge = await this.challenges
        .issue({
          channel: 'WHATSAPP',
          identifier: payload.phoneNumber,
          purpose: ChallengePurpose.REGISTER,
          payload: {
            flow: 'REGISTRATION_PHONE',
            ticketId: ticket.id,
          },
          meta,
        })
        .catch(() => undefined);
    }

    return {
      registrationRequired: true,
      registrationToken,
      nextStep: 'VERIFY_PHONE_OTP',
      email,
      maskedEmail: maskEmail(email),
      phoneNumber: payload.phoneNumber,
      maskedPhoneNumber: payload.phoneNumber
        ? this.phones.maskPhoneNumber(payload.phoneNumber)
        : undefined,
      emailVerified: true,
      displayName: payload.displayName,
      challenge: phoneChallenge,
    };
  }

  async sendRegistrationPhoneOtp(
    dto: RegistrationPhoneSendDto,
    meta: RequestMeta,
  ): Promise<ChallengeResponse> {
    const ticket = await this.repo.findTicket(TicketType.REGISTRATION, dto.registrationToken);
    if (!ticket) {
      throw new BadRequestException({
        code: 'REGISTRATION_EXPIRED',
        message: 'Your registration session expired. Please start again.',
      });
    }
    const phoneNumber = this.phones.normalizeToE164(dto.phoneNumber, dto.defaultCountryCode);
    const payload = JSON.parse(ticket.payload || '{}') as RegistrationTicketPayload;
    await this.repo.updateTicketPayload(ticket.id, {
      ...payload,
      phoneNumber,
      ...(dto.displayName?.trim() ? { displayName: dto.displayName.trim() } : {}),
    });

    return this.challenges.issue({
      channel: 'WHATSAPP',
      identifier: phoneNumber,
      purpose: ChallengePurpose.REGISTER,
      payload: {
        flow: 'REGISTRATION_PHONE',
        ticketId: ticket.id,
      },
      meta,
    });
  }

  async verifyRegistrationPhoneOtp(
    dto: RegistrationPhoneVerifyDto,
    meta: RequestMeta,
  ): Promise<LoginResult> {
    const expired = () =>
      new BadRequestException({
        code: 'REGISTRATION_EXPIRED',
        message: 'Your registration session expired. Please start again.',
      });
    const ticket = await this.repo.findTicket(TicketType.REGISTRATION, dto.registrationToken);
    if (!ticket) throw expired();
    if (!(await this.repo.spendTicketAttempt(ticket.id, 8))) throw expired();

    const payload = JSON.parse(ticket.payload || '{}') as RegistrationTicketPayload;
    const challenge = await this.challenges.verify({
      challengeId: dto.challengeId,
      otp: dto.otp,
      purposes: [ChallengePurpose.REGISTER],
      meta,
    });
    if (challenge.channel !== 'WHATSAPP') {
      throw new BadRequestException({
        code: 'OTP_CHALLENGE_INVALID',
        message: 'Please verify using the WhatsApp mobile code.',
      });
    }
    const cPayload = JSON.parse(challenge.payload || '{}') as { ticketId?: string };
    if (cPayload.ticketId && cPayload.ticketId !== ticket.id) {
      throw new BadRequestException({
        code: 'OTP_CHALLENGE_INVALID',
        message: 'Verification code does not match this registration session.',
      });
    }

    const displayName = (dto.displayName || payload.displayName || '').trim();
    if (displayName.length < 2) {
      throw new BadRequestException({
        code: 'DISPLAY_NAME_REQUIRED',
        message: 'Enter your full name to finish creating your account.',
      });
    }
    if (!payload.termsAcceptedAt && dto.acceptTerms !== true) {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'You must accept the Terms of Service and Privacy Policy.',
      });
    }

    let passwordHash = payload.passwordHash || undefined;
    if (dto.password) {
      await this.passwords.assertAcceptable(dto.password, [
        displayName,
        payload.email,
        challenge.identifier,
      ]);
      passwordHash = await this.passwords.hash(dto.password);
    }

    const now = new Date();
    const verifiedPhone = challenge.identifier;
    const verifiedEmail = payload.email ? normalizeEmail(payload.email) : undefined;
    const existingPhoneOwner = await this.repo.findUserByPhone(verifiedPhone);

    let user: User;
    let created = false;
    let accountAlreadyExisted = false;

    if (existingPhoneOwner) {
      // Never mutate or reactivate suspended, disabled, banned, or deleted accounts.
      if (!['ACTIVE', 'PENDING_ACTIVATION'].includes(existingPhoneOwner.status) || existingPhoneOwner.deletedAt) {
        this.login.assertAccountActive(existingPhoneOwner);
      }
      if (
        existingPhoneOwner.email &&
        existingPhoneOwner.emailVerifiedAt &&
        verifiedEmail &&
        existingPhoneOwner.email !== verifiedEmail
      ) {
        throw new ConflictException({
          code: 'PHONE_BELONGS_TO_ANOTHER_ACCOUNT',
          message:
            'This mobile number is already registered with a different email address. Sign in with that mobile number instead.',
        });
      }
      if (this.mfa && (await this.mfa.isEnabled(existingPhoneOwner.id))) {
        const mfaOk = await this.mfa.verify(existingPhoneOwner.id, {
          code: dto.mfaCode,
          recoveryCode: dto.recoveryCode,
        });
        if (!mfaOk) {
          throw new BadRequestException({
            code: 'MFA_CODE_INVALID',
            message:
              'An account with this mobile number has 2FA enabled. Enter your authenticator or recovery code to link.',
          });
        }
      }
      if (!(await this.repo.consumeTicket(ticket.id))) throw expired();

      if (existingPhoneOwner.status === 'PENDING_ACTIVATION') {
        const activated = await this.repo.claimOrActivatePendingAccount({
          existingPendingUserId: existingPhoneOwner.id,
          verifiedEmail: verifiedEmail || null,
          verifiedPhone,
          profile: {
            displayName,
            avatarUrl: payload.avatarUrl || null,
            termsAcceptedAt: payload.termsAcceptedAt ? new Date(payload.termsAcceptedAt) : now,
          },
          passwordHash,
          oauth: payload.oauth ? { ...payload.oauth, email: verifiedEmail || payload.oauth.email } : undefined,
        });
        if (!activated) {
          this.login.assertAccountActive((await this.repo.findUserById(existingPhoneOwner.id)) || existingPhoneOwner);
          throw expired();
        }
        user = activated;
        created = true;
        accountAlreadyExisted = false;
        await Promise.all([
          this.repo.upsertAuthMethod(user.id, LoginMethod.WHATSAPP_OTP, { enabled: true }),
          ...(verifiedEmail
            ? [this.repo.upsertAuthMethod(user.id, LoginMethod.EMAIL_OTP, { enabled: true })]
            : []),
          ...(passwordHash
            ? [this.repo.upsertAuthMethod(user.id, LoginMethod.PASSWORD, { enabled: true })]
            : []),
          ...(payload.oauth
            ? [this.repo.upsertAuthMethod(user.id, LoginMethod.GOOGLE, { enabled: true })]
            : []),
        ]);
      } else {
        if (verifiedEmail && !existingPhoneOwner.emailVerifiedAt) {
          const emailOther = await this.repo.findUserByVerifiedEmail(verifiedEmail);
          if (emailOther && emailOther.id !== existingPhoneOwner.id) {
            throw new ConflictException({
              code: 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT',
              message: 'Another account already holds this verified email address.',
            });
          }
          await this.repo.assignIdentifier(existingPhoneOwner.id, 'EMAIL', verifiedEmail);
          await this.repo.upsertAuthMethod(existingPhoneOwner.id, LoginMethod.EMAIL_OTP, {
            enabled: true,
          });
        }
        if (passwordHash && !(await this.repo.getPassword(existingPhoneOwner.id))) {
          await this.repo.setPassword(existingPhoneOwner.id, passwordHash);
          await this.repo.upsertAuthMethod(existingPhoneOwner.id, LoginMethod.PASSWORD, {
            enabled: true,
          });
        }
        if (payload.oauth) {
          const existingOAuth = await this.repo.findOAuth(
            payload.oauth.provider,
            payload.oauth.providerAccountId,
          );
          if (existingOAuth && existingOAuth.userId !== existingPhoneOwner.id) {
            throw new ConflictException({
              code: 'GOOGLE_ALREADY_LINKED',
              message: 'This Google account is connected to a different account.',
            });
          }
          if (!existingOAuth) {
            const userOAuth = await this.repo.listOAuth(existingPhoneOwner.id);
            if (!userOAuth.some((o) => o.provider === payload.oauth!.provider)) {
              await this.repo.linkOAuth(existingPhoneOwner.id, payload.oauth);
              await this.repo.upsertAuthMethod(existingPhoneOwner.id, LoginMethod.GOOGLE, {
                enabled: true,
              });
            }
          }
        }
        user = await this.repo.updateUser(existingPhoneOwner.id, {
          ...(!existingPhoneOwner.phoneVerifiedAt ? { phoneVerifiedAt: now } : {}),
          ...(!existingPhoneOwner.displayName ? { displayName } : {}),
          ...(!existingPhoneOwner.avatarUrl && payload.avatarUrl
            ? { avatarUrl: payload.avatarUrl }
            : {}),
          ...(!existingPhoneOwner.termsAcceptedAt ? { termsAcceptedAt: now } : {}),
        });
        await this.repo.upsertAuthMethod(user.id, LoginMethod.WHATSAPP_OTP, { enabled: true });
        accountAlreadyExisted = true;
      }
    } else {
      if (verifiedEmail) {
        const existingEmailOwner = await this.repo.findUserByVerifiedEmail(verifiedEmail);
        if (existingEmailOwner && (existingEmailOwner.deletedAt || existingEmailOwner.status !== 'PENDING_ACTIVATION')) {
          if (existingEmailOwner.deletedAt || existingEmailOwner.status !== 'ACTIVE') {
            this.login.assertAccountActive(existingEmailOwner);
          }
          throw new ConflictException({
            code: 'ACCOUNT_EXISTS_LINK_REQUIRED',
            message:
              'An account already uses this email address. Sign in to it, then update your mobile number in Account Settings.',
          });
        }
      }
      if (!(await this.repo.consumeTicket(ticket.id))) throw expired();

      const res = await this.createAccount(
        {
          email: verifiedEmail || null,
          emailVerifiedAt: verifiedEmail ? now : null,
          phoneNumber: verifiedPhone,
          phoneVerifiedAt: now,
          displayName,
          avatarUrl: payload.avatarUrl || null,
          termsAcceptedAt: payload.termsAcceptedAt ? new Date(payload.termsAcceptedAt) : now,
        },
        meta,
        {
          passwordHash,
          oauth: payload.oauth,
          refind: () => this.repo.findUserByPhone(verifiedPhone),
        },
      );
      user = res.user;
      created = res.created;
      accountAlreadyExisted = !res.created;
      await Promise.all([
        this.repo.upsertAuthMethod(user.id, LoginMethod.WHATSAPP_OTP, { enabled: true }),
        ...(verifiedEmail
          ? [this.repo.upsertAuthMethod(user.id, LoginMethod.EMAIL_OTP, { enabled: true })]
          : []),
        ...(passwordHash
          ? [this.repo.upsertAuthMethod(user.id, LoginMethod.PASSWORD, { enabled: true })]
          : []),
        ...(payload.oauth
          ? [this.repo.upsertAuthMethod(user.id, LoginMethod.GOOGLE, { enabled: true })]
          : []),
      ]);
    }

    await this.events.record(user.id, SecurityEventType.REGISTRATION_PHONE_VERIFIED, {
      ...meta,
      metadata: { method: payload.method },
    });

    return this.login.complete(user, payload.method || LoginMethod.WHATSAPP_OTP, meta, {
      rememberMe: dto.rememberMe,
      clientPlatform: dto.clientPlatform,
      deviceId: dto.deviceId,
      isNewUser: created,
      accountAlreadyExisted,
    });
  }

  // ------------------------------------------------------- Returning Unverified-Phone Gate

  async sendPhoneGateOtp(
    dto: PhoneGateSendDto,
    meta: RequestMeta,
  ): Promise<ChallengeResponse & { phoneNumber: string }> {
    const ticket = await this.repo.findTicket(
      TicketType.PHONE_VERIFY_GATE,
      dto.phoneVerificationToken,
    );
    if (!ticket?.userId) {
      throw new BadRequestException({
        code: 'PHONE_GATE_EXPIRED',
        message: 'Your mobile verification session expired. Please sign in again.',
      });
    }
    const user = await this.repo.findUserById(ticket.userId);
    if (!user) {
      throw new BadRequestException({
        code: 'PHONE_GATE_EXPIRED',
        message: 'Your mobile verification session expired. Please sign in again.',
      });
    }
    this.login.assertAccountActive(user);

    const targetPhone = dto.phoneNumber
      ? this.phones.normalizeToE164(dto.phoneNumber, dto.defaultCountryCode)
      : user.phoneNumber;
    if (!targetPhone) {
      throw new BadRequestException({
        code: 'PHONE_REQUIRED',
        message: 'Enter a valid mobile number with country code to receive a WhatsApp verification code.',
      });
    }

    const challenge = await this.challenges.issue({
      channel: 'WHATSAPP',
      identifier: targetPhone,
      purpose: ChallengePurpose.VERIFY_IDENTIFIER,
      userId: user.id,
      meta,
    });
    return { ...challenge, phoneNumber: targetPhone };
  }

  async verifyPhoneGateOtp(dto: PhoneGateVerifyDto, meta: RequestMeta): Promise<LoginResult> {
    const expired = () =>
      new BadRequestException({
        code: 'PHONE_GATE_EXPIRED',
        message: 'Your mobile verification session expired. Please sign in again.',
      });
    const ticket = await this.repo.findTicket(
      TicketType.PHONE_VERIFY_GATE,
      dto.phoneVerificationToken,
    );
    if (!ticket?.userId) throw expired();
    if (!(await this.repo.spendTicketAttempt(ticket.id, 8))) throw expired();

    const user = await this.repo.findUserById(ticket.userId);
    if (!user) throw expired();
    this.login.assertAccountActive(user);

    const challenge = await this.challenges.verify({
      challengeId: dto.challengeId,
      otp: dto.otp,
      purposes: [ChallengePurpose.VERIFY_IDENTIFIER],
      userId: user.id,
      meta,
    });
    if (challenge.channel !== 'WHATSAPP') {
      throw new BadRequestException({
        code: 'OTP_CHALLENGE_INVALID',
        message: 'Verify using the WhatsApp mobile code.',
      });
    }

    const existingOwner = await this.repo.findUserByPhone(challenge.identifier);
    if (existingOwner && existingOwner.id !== user.id) {
      throw new ConflictException({
        code: 'PHONE_BELONGS_TO_ANOTHER_ACCOUNT',
        message:
          'This mobile number is already registered with another account. Use a different mobile number or sign in with that number.',
      });
    }

    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();

    const updatedUser = await this.repo.assignIdentifier(user.id, 'WHATSAPP', challenge.identifier);
    await this.repo.upsertAuthMethod(user.id, LoginMethod.WHATSAPP_OTP, { enabled: true });
    await this.events.record(user.id, SecurityEventType.PHONE_GATE_VERIFIED, {
      ...meta,
      metadata: { channel: 'WHATSAPP' },
    });

    const p = JSON.parse(ticket.payload || '{}') as LoginOptions & {
      method: LoginMethod;
      mfaVerified?: boolean;
    };
    return this.login.finalizeAfterPhoneGate(
      updatedUser,
      p.method || LoginMethod.PASSWORD,
      meta,
      {
        rememberMe: dto.rememberMe ?? p.rememberMe,
        clientPlatform: dto.clientPlatform ?? p.clientPlatform,
        deviceId: dto.deviceId ?? p.deviceId,
        isNewUser: p.isNewUser,
        accountAlreadyExisted: p.accountAlreadyExisted,
      },
      Boolean(p.mfaVerified),
    );
  }

  private async findOrCreateByEmail(
    email: string,
    profile: Partial<User>,
    meta: RequestMeta,
    passwordHash?: string,
  ): Promise<{ user: User; created: boolean }> {
    const existing = await this.repo.findUserByVerifiedEmail(email);
    if (existing) {
      if (existing.deletedAt || !['ACTIVE', 'PENDING_ACTIVATION'].includes(existing.status)) {
        this.login.assertAccountActive(existing);
      }
      if (existing.status === 'ACTIVE') {
        return { user: existing, created: false };
      }
    }
    return this.createAccount({ email, emailVerifiedAt: new Date(), ...profile }, meta, {
      passwordHash,
      refind: () => this.repo.findUserByVerifiedEmail(email),
    });
  }

  async registrationRequired(
    identity: {
      email: string;
      displayName?: string;
      avatarUrl?: string | null;
      oauth?: {
        provider: string;
        providerAccountId: string;
        email: string | null;
        displayName?: string | null;
        avatarUrl?: string | null;
      };
    },
    method: LoginMethod,
  ): Promise<RegistrationRequired> {
    const registrationToken = await this.repo.issueTicket(TicketType.REGISTRATION, {
      ttlSeconds: REGISTRATION_TICKET_TTL,
      payload: { ...identity, emailVerified: true, method },
    });
    return {
      registrationRequired: true,
      registrationToken,
      nextStep: 'VERIFY_PHONE_OTP',
      email: identity.email,
      maskedEmail: maskEmail(identity.email),
      displayName: identity.displayName || '',
      emailVerified: true,
    };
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
    const payload = JSON.parse(ticket.payload || '{}') as RegistrationTicketPayload;
    const email = payload.email ? normalizeEmail(payload.email) : '';
    if (!email) throw expired();

    const isClientInvite = await this.isExternalClientInviteOnly(email);
    if ((await this.isPhoneVerificationRequired()) && !isClientInvite) {
      throw new ForbiddenException({
        code: 'PHONE_VERIFICATION_REQUIRED',
        message: 'Verify your mobile number via WhatsApp OTP to complete registration.',
      });
    }

    if (input.password) {
      await this.passwords.assertAcceptable(input.password, [input.displayName, email]);
    }
    const passwordHash = input.password ? await this.passwords.hash(input.password) : undefined;
    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();

    const existing = await this.repo.findUserByVerifiedEmail(email);
    if (existing && (existing.deletedAt || existing.status !== 'PENDING_ACTIVATION')) {
      this.login.assertAccountActive(existing);
    }
    const activeExisting =
      existing && !existing.deletedAt && existing.status !== 'PENDING_ACTIVATION' ? existing : null;
    const { user, created } = activeExisting
      ? { user: activeExisting, created: false }
      : await this.createAccount(
          {
            email,
            emailVerifiedAt: new Date(),
            displayName: input.displayName.trim(),
            avatarUrl: payload.avatarUrl || null,
            accountType: isClientInvite ? 'EXTERNAL_CLIENT' : 'INTERNAL',
            termsAcceptedAt: new Date(),
          },
          meta,
          {
            passwordHash,
            oauth: payload.oauth ? { ...payload.oauth, email } : undefined,
            refind: () => this.repo.findUserByVerifiedEmail(email),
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
