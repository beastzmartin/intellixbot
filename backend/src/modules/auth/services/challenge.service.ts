import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpChallenge } from '@prisma/client';
import * as crypto from 'crypto';
import { AuditService } from '../../audit/audit.service';
import { EmailService } from '../../invitations/services/email.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { IntellixService } from '../providers/intellix/intellix.service';
import { ChallengeChannel, ChallengePurpose, RequestMeta } from '../auth.constants';
import { AuthRepository } from './auth-repository.service';
import { normalizeEmail } from './identifier.service';
import { OtpCryptoService } from './otp-crypto.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';

export interface ChallengeResponse {
  challengeId: string;
  expiresIn: number;
  resendAvailableIn: number;
  deliveryChannel: 'whatsapp' | 'email';
  /** accepted: provider took it. unknown: provider timed out. dev_test_mode: nothing was sent. */
  submissionStatus: 'accepted' | 'unknown' | 'dev_test_mode';
  maskedPhoneNumber?: string;
  maskedEmail?: string;
  maskedIdentifier: string;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, Math.min(2, Math.max(1, local.length - 1)))}***@${domain}`;
}

const SUBJECTS: Record<ChallengePurpose, string> = {
  LOGIN: 'Your sign-in code',
  REGISTER: 'Verify your email to create your account',
  PASSWORD_RESET: 'Your password reset code',
  VERIFY_IDENTIFIER: 'Verify your email address',
  STEP_UP: 'Confirm it is you',
  ACTIVATION: 'Activate your account',
};

/** The single one-time-code engine behind every WhatsApp and e-mail verification. */
@Injectable()
export class ChallengeService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly otpCrypto: OtpCryptoService,
    private readonly phones: PhoneService,
    private readonly limiter: RateLimiterService,
    private readonly intellix: IntellixService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {}

  /** Can this channel verify ownership on this server right now? */
  isChannelAvailable(channel: ChallengeChannel): boolean {
    return channel === 'EMAIL'
      ? this.email.isConfigured()
      : this.intellix.isOtpDeliveryConfigured() || this.otpCrypto.isDevTestOtpEnabled();
  }

  private async isLiveWhatsAppConfigured(): Promise<boolean> {
    return typeof this.intellix.isOtpDeliveryConfiguredAsync === 'function'
      ? await this.intellix.isOtpDeliveryConfiguredAsync()
      : this.intellix.isOtpDeliveryConfigured();
  }

  async isChannelAvailableAsync(channel: ChallengeChannel): Promise<boolean> {
    if (channel === 'EMAIL') {
      return typeof this.email.isConfiguredAsync === 'function'
        ? this.email.isConfiguredAsync()
        : this.email.isConfigured();
    }
    // The platform switch turns WhatsApp off for every flow (sign-in, registration, recovery, re-auth,
    // contact verification), not only the sign-in screen.
    const enabled = await this.settings?.get('auth.methods.whatsappOtpEnabled').catch(() => true);
    if (enabled === false) return false;
    return (await this.isLiveWhatsAppConfigured()) || this.otpCrypto.isDevTestOtpEnabled();
  }

  assertChannelAvailable(channel: ChallengeChannel): void {
    if (this.isChannelAvailable(channel)) return;
    throw this.channelUnavailableError(channel);
  }

  async assertChannelAvailableAsync(channel: ChallengeChannel): Promise<void> {
    if (await this.isChannelAvailableAsync(channel)) return;
    throw this.channelUnavailableError(channel);
  }

  private channelUnavailableError(channel: ChallengeChannel): ServiceUnavailableException {
    return new ServiceUnavailableException(
      channel === 'EMAIL'
        ? {
            code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
            message: 'Email sign-in is not set up on this server yet. Use another method.',
          }
        : {
            code: 'WHATSAPP_PROVIDER_NOT_CONFIGURED',
            message: 'WhatsApp sign-in is not set up on this server yet. Use another method.',
          },
    );
  }

  async issue(params: {
    channel: ChallengeChannel;
    identifier: string;
    purpose: ChallengePurpose;
    userId?: string | null;
    payload?: Record<string, unknown>;
    meta: RequestMeta;
    enforceCooldown?: boolean;
  }): Promise<ChallengeResponse> {
    const { channel, purpose, meta } = params;
    const identifier = channel === 'EMAIL' ? normalizeEmail(params.identifier) : params.identifier;
    const userId = params.userId || null;
    await this.assertChannelAvailableAsync(channel);

    const timings = await this.otpCrypto.getRuntimeTimings();
    if (params.enforceCooldown !== false) {
      await this.enforceCooldown(`${purpose}:${userId || ''}:${identifier}`, timings.resendSeconds);
    }
    await this.limiter.checkOtpRequestRateLimits(identifier, meta.ipAddress);
    await this.repo.invalidateOpenChallenges(channel, identifier, purpose, userId);

    const liveWhatsApp = channel === 'WHATSAPP' ? await this.isLiveWhatsAppConfigured() : false;
    const useDevTestOtp = channel === 'WHATSAPP' && !liveWhatsApp;
    const maxAttemptsRaw = await this.settings?.get('auth.otp.maxAttempts').catch(() => null);
    const maxAttempts =
      typeof maxAttemptsRaw === 'number' && maxAttemptsRaw >= 3 && maxAttemptsRaw <= 15
        ? maxAttemptsRaw
        : this.config.get<number>('auth.otp.maxAttempts', 5);
    const id = crypto.randomUUID();
    const otp = this.otpCrypto.createChallengeCrypto(id, identifier, purpose, {
      useDevTestOtp,
      expirySeconds: timings.expirySeconds,
      resendSeconds: timings.resendSeconds,
    });
    const challenge = await this.repo.createChallenge({
      id,
      channel,
      phoneNumber: channel === 'WHATSAPP' ? identifier : null,
      email: channel === 'EMAIL' ? identifier : null,
      userId,
      payload: params.payload ? JSON.stringify(params.payload) : null,
      requestIp: meta.ipAddress,
      otpHash: otp.otpHash,
      purpose,
      status: 'PENDING_SEND',
      maxAttempts,
      expiresAt: otp.expiresAt,
      resendAvailableAt: otp.resendAvailableAt,
    });

    let submissionStatus: ChallengeResponse['submissionStatus'];
    let providerMessageId: string | null = null;
    if (useDevTestOtp) {
      submissionStatus = 'dev_test_mode';
    } else if (channel === 'WHATSAPP') {
      const r = await this.intellix.sendAuthenticationOtp(
        this.phones.formatForIntellix(identifier),
        otp.otp,
        meta.requestId || 'no-id',
      );
      providerMessageId = r.providerMessageId || null;
      submissionStatus = await this.settle(challenge.id, r.success, r.status === 'UNKNOWN');
    } else {
      const minutes = Math.max(1, Math.round(timings.expirySeconds / 60));
      const r = await this.email.sendTransactionalEmail({
        category: 'OTP',
        toEmail: identifier,
        subject: SUBJECTS[purpose],
        title: SUBJECTS[purpose],
        bodyText: `Your verification code is ${otp.otp}. It expires in ${minutes} minutes and works once. Never share this code. If you did not request it, you can ignore this email.`,
      });
      providerMessageId = r.providerMessageId || null;
      submissionStatus = await this.settle(challenge.id, r.success, false);
    }
    await this.repo.markChallengeSubmitted(challenge.id, {
      status: submissionStatus === 'accepted' ? 'SENT' : 'DELIVERY_UNKNOWN',
      providerMessageId,
    });

    const masked =
      channel === 'EMAIL' ? maskEmail(identifier) : this.phones.maskPhoneNumber(identifier);
    await this.audit.logEvent({
      userId: userId || undefined,
      action: 'auth.otp.requested',
      resourceType: 'otp_challenge',
      resourceId: challenge.id,
      metadata: { recipient: masked, channel, purpose, status: submissionStatus },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      challengeId: challenge.id,
      expiresIn: timings.expirySeconds,
      resendAvailableIn: timings.resendSeconds,
      deliveryChannel: channel === 'EMAIL' ? 'email' : 'whatsapp',
      submissionStatus,
      maskedIdentifier: masked,
      ...(channel === 'EMAIL' ? { maskedEmail: masked } : { maskedPhoneNumber: masked }),
    };
  }

  private async settle(
    challengeId: string,
    success: boolean,
    unknown: boolean,
  ): Promise<'accepted' | 'unknown'> {
    if (success) return 'accepted';
    if (unknown) return 'unknown';
    await this.repo.updateChallenge(challengeId, { status: 'FAILED', invalidatedAt: new Date() });
    await this.audit.logEvent({
      action: 'auth.otp.submission.failed',
      resourceType: 'otp_challenge',
      resourceId: challengeId,
      result: 'FAILURE',
    });
    throw new ServiceUnavailableException({
      code: 'OTP_DELIVERY_FAILED',
      message: 'We could not deliver your code. Please try again or use another sign-in method.',
    });
  }

  private async enforceCooldown(subject: string, resendSeconds: number): Promise<void> {
    try {
      await this.limiter.consume('otp:cooldown', subject, 1, resendSeconds);
    } catch (err) {
      const wait =
        ((err as HttpException).getResponse?.() as { retryAfterSeconds?: number })
          ?.retryAfterSeconds || resendSeconds;
      throw this.cooldownError(wait);
    }
  }

  private cooldownError(seconds: number): HttpException {
    return new HttpException(
      {
        code: 'OTP_RESEND_COOLDOWN',
        message: `Please wait ${seconds} seconds before requesting another code.`,
        retryAfterSeconds: seconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** A challenge can only be refreshed for a bounded time, so a leaked id is not reusable forever. */
  private static readonly RESEND_MAX_AGE_MS = 60 * 60 * 1000;

  /**
   * Replaces a challenge with a fresh code for the same purpose, recipient, and account. Parallel requests for
   * one challenge lead to one new code: the first claims it, the others are told it was replaced.
   */
  async resend(challengeId: string, meta: RequestMeta): Promise<ChallengeResponse> {
    const old = await this.repo.findChallenge(challengeId);
    if (!old || old.status === 'CONSUMED') throw this.unknownChallenge();
    const wait = Math.ceil((old.resendAvailableAt.getTime() - Date.now()) / 1000);
    if (wait > 0) throw this.cooldownError(wait);
    if (Date.now() - old.createdAt.getTime() > ChallengeService.RESEND_MAX_AGE_MS) {
      throw this.unknownChallenge();
    }
    if (!(await this.repo.claimChallengeForResend(old.id, ChallengeService.RESEND_MAX_AGE_MS))) {
      throw this.replacedChallenge();
    }
    try {
      return await this.issue({
        channel: old.channel as ChallengeChannel,
        identifier: (old.channel === 'EMAIL' ? old.email : old.phoneNumber) as string,
        purpose: old.purpose as ChallengePurpose,
        userId: old.userId,
        payload: old.payload ? JSON.parse(old.payload) : undefined,
        meta,
        enforceCooldown: false,
      });
    } catch (err) {
      // No replacement reached the person. FAILED codes cannot be verified, but the person may ask again.
      await this.repo.updateChallenge(old.id, { status: 'FAILED' }).catch(() => undefined);
      throw err;
    }
  }

  private replacedChallenge(): BadRequestException {
    return new BadRequestException({
      code: 'OTP_REPLACED',
      message: 'This code was replaced by a newer one. Use the most recent code.',
    });
  }

  private unknownChallenge(): BadRequestException {
    return new BadRequestException({
      code: 'OTP_CHALLENGE_INVALID',
      message: 'This verification request is no longer valid. Please request a new code.',
    });
  }

  /**
   * Verifies and consumes a code. The caller must state which purposes it accepts, so a code
   * issued for one flow (e.g. password reset) can never be replayed into another (e.g. login).
   */
  async verify(params: {
    challengeId: string;
    otp: string | undefined;
    purposes: ChallengePurpose[];
    identifier?: string;
    userId?: string;
    meta: RequestMeta;
  }): Promise<OtpChallenge & { identifier: string }> {
    const c = await this.repo.findChallenge(params.challengeId);
    const identifier = (c?.channel === 'EMAIL' ? c.email : c?.phoneNumber) || '';
    if (
      !c ||
      !params.purposes.includes(c.purpose as ChallengePurpose) ||
      (c.userId || null) !== (params.userId || null) ||
      (params.identifier && params.identifier !== identifier)
    ) {
      throw this.unknownChallenge();
    }
    if (c.status === 'CONSUMED') {
      throw new BadRequestException({
        code: 'OTP_ALREADY_USED',
        message: 'This code has already been used. Please request a new one.',
      });
    }
    if (c.status === 'INVALIDATED' || c.status === 'FAILED') {
      throw this.replacedChallenge();
    }
    if (new Date() > c.expiresAt || c.status === 'EXPIRED') {
      await this.repo.updateChallenge(c.id, { status: 'EXPIRED' });
      throw new BadRequestException({
        code: 'OTP_EXPIRED',
        message: 'This code has expired. Please request a new one.',
      });
    }
    const otp = params.otp?.trim();
    if (!otp) {
      throw new BadRequestException({
        code: 'OTP_REQUIRED',
        message: 'Enter the verification code.',
      });
    }
    if (
      c.status === 'ATTEMPTS_EXCEEDED' ||
      !(await this.repo.spendChallengeAttempt(c.id, c.maxAttempts))
    ) {
      throw await this.closedWhileVerifying(c.id, this.attemptsExceeded());
    }
    if (!this.otpCrypto.verifyOtpHash(c.id, identifier, c.purpose, otp, c.otpHash)) {
      const remaining = c.maxAttempts - (c.attemptCount + 1);
      if (remaining <= 0) await this.repo.updateChallenge(c.id, { status: 'ATTEMPTS_EXCEEDED' });
      await this.audit.logEvent({
        userId: c.userId || undefined,
        action: remaining <= 0 ? 'auth.otp.attempts_exceeded' : 'auth.otp.verification.failed',
        resourceType: 'otp_challenge',
        resourceId: c.id,
        result: 'FAILURE',
        metadata: { attemptCount: c.attemptCount + 1, purpose: c.purpose },
        ipAddress: params.meta.ipAddress,
        userAgent: params.meta.userAgent,
      });
      if (remaining <= 0) throw this.attemptsExceeded();
      throw new BadRequestException({
        code: 'OTP_INVALID',
        message: `That code is not correct. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`,
        attemptsRemaining: remaining,
      });
    }
    if (!(await this.repo.consumeChallenge(c.id))) {
      throw await this.closedWhileVerifying(
        c.id,
        new BadRequestException({
          code: 'OTP_ALREADY_USED',
          message: 'This code has already been used. Please request a new one.',
        }),
      );
    }
    return { ...c, identifier };
  }

  /**
   * PHX-017 (C03): a resend or a parallel sign-in can close a code after verify() read it. The atomic updates
   * already refuse it; this only tells the person what actually happened.
   */
  private async closedWhileVerifying(
    id: string,
    otherwise: BadRequestException,
  ): Promise<BadRequestException> {
    const now = await this.repo.findChallenge(id).catch(() => null);
    if (now?.status === 'INVALIDATED' || now?.status === 'FAILED') return this.replacedChallenge();
    if (now?.status === 'CONSUMED') {
      return new BadRequestException({
        code: 'OTP_ALREADY_USED',
        message: 'This code has already been used. Please request a new one.',
      });
    }
    return otherwise;
  }

  private attemptsExceeded(): BadRequestException {
    return new BadRequestException({
      code: 'OTP_ATTEMPTS_EXCEEDED',
      message: 'Too many incorrect attempts. Please request a new code.',
    });
  }

  /** Delivery status for the browser that holds the (unguessable) challenge id. */
  async status(challengeId: string) {
    const c = await this.repo.findChallenge(challengeId);
    if (!c) throw this.unknownChallenge();
    const expired = new Date() > c.expiresAt;
    return {
      challengeId: c.id,
      status:
        expired && ['SENT', 'PENDING_SEND', 'DELIVERY_UNKNOWN'].includes(c.status)
          ? 'EXPIRED'
          : c.status,
      channel: c.channel,
      expiresAt: c.expiresAt,
      resendAvailableAt: c.resendAvailableAt,
      attemptsRemaining: Math.max(0, c.maxAttempts - c.attemptCount),
    };
  }
}
