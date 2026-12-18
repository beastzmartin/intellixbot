import { BadRequestException, Injectable } from '@nestjs/common';
import { User } from '@prisma/client';
import {
  ChallengeChannel,
  ChallengePurpose,
  RequestMeta,
  SecurityEventType,
  TicketType,
} from '../auth.constants';
import { AuthRepository } from './auth-repository.service';
import { ChallengeResponse, ChallengeService } from './challenge.service';
import { IdentifierService } from './identifier.service';
import { LoginService } from './login.service';
import { MfaService } from './mfa.service';
import { PasswordService } from './password.service';
import { RateLimiterService } from './rate-limiter.service';
import { SecurityEventService } from './security-event.service';
import { SessionService } from './session.service';

const RESET_TTL_SECONDS = 900;

/**
 * Password recovery. A code is always sent to the identifier that was entered, so the response is
 * the same whether or not an account exists; account state is revealed only after ownership proof.
 */
@Injectable()
export class RecoveryService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly challenges: ChallengeService,
    private readonly identifiers: IdentifierService,
    private readonly passwords: PasswordService,
    private readonly login: LoginService,
    private readonly mfa: MfaService,
    private readonly sessions: SessionService,
    private readonly events: SecurityEventService,
    private readonly limiter: RateLimiterService,
  ) {}

  async start(
    input: { identifier: string; defaultCountryCode?: string },
    meta: RequestMeta,
  ): Promise<ChallengeResponse & { message: string }> {
    const { channel, value } = this.identifiers.parse(input.identifier, input.defaultCountryCode);
    await this.limiter.consume('reset:ip', meta.ipAddress, 20, 3600);
    const challenge = await this.challenges.issue({
      channel,
      identifier: value,
      purpose: ChallengePurpose.PASSWORD_RESET,
      meta,
    });
    return {
      ...challenge,
      message: 'If an account uses this contact, the code lets you reset its password.',
    };
  }

  async verify(input: { challengeId: string; otp: string }, meta: RequestMeta) {
    const challenge = await this.challenges.verify({
      ...input,
      purposes: [ChallengePurpose.PASSWORD_RESET],
      meta,
    });
    const channel = challenge.channel as ChallengeChannel;
    const user = await this.repo.findUserByIdentifier(channel, challenge.identifier);
    if (!user || (channel === 'WHATSAPP' && !user.phoneVerifiedAt)) {
      throw new BadRequestException({
        code: 'NO_ACCOUNT_FOR_IDENTIFIER',
        message: 'You verified this contact, but no account uses it. Create an account instead.',
      });
    }
    this.login.assertAccountActive(user);
    const extra = await this.strongerVerification(user, channel, meta);
    await this.repo.invalidateTickets(user.id, TicketType.PASSWORD_RESET);
    const resetToken = await this.repo.issueTicket(TicketType.PASSWORD_RESET, {
      userId: user.id,
      ttlSeconds: RESET_TTL_SECONDS,
      payload: {
        requirement: extra.type,
        secondChallengeId: extra.challenge?.challengeId || null,
        secondChannel: extra.secondChannel || null,
      },
    });
    return {
      resetToken,
      expiresIn: RESET_TTL_SECONDS,
      additionalVerification: extra.type,
      secondChallenge: extra.challenge || null,
    };
  }

  /**
   * MFA accounts must pass MFA. Privileged accounts without MFA must prove a second verified
   * contact point whenever one exists and can be reached.
   */
  private async strongerVerification(
    user: User,
    used: ChallengeChannel,
    meta: RequestMeta,
  ): Promise<{
    type: 'NONE' | 'MFA' | 'SECOND_CHANNEL';
    challenge?: ChallengeResponse;
    secondChannel?: ChallengeChannel;
  }> {
    if (await this.mfa.isEnabled(user.id)) return { type: 'MFA' };
    const other: ChallengeChannel = used === 'EMAIL' ? 'WHATSAPP' : 'EMAIL';
    const value =
      other === 'EMAIL'
        ? user.emailVerifiedAt && user.email
        : user.phoneVerifiedAt && user.phoneNumber;
    if (
      value &&
      this.challenges.isChannelAvailable(other) &&
      (await this.repo.isPrivilegedAnywhere(user.id))
    ) {
      const challenge = await this.challenges.issue({
        channel: other,
        identifier: value,
        purpose: ChallengePurpose.PASSWORD_RESET,
        userId: user.id,
        meta,
      });
      return { type: 'SECOND_CHANNEL', challenge, secondChannel: other };
    }
    return { type: 'NONE' };
  }

  async reset(
    input: {
      resetToken: string;
      newPassword: string;
      mfaCode?: string;
      recoveryCode?: string;
      secondOtp?: string;
      /** The current second-channel challenge (it changes when the user resends the code). */
      secondChallengeId?: string;
    },
    meta: RequestMeta,
  ): Promise<{ message: string }> {
    const expired = () =>
      new BadRequestException({
        code: 'RESET_EXPIRED',
        message: 'This password reset has expired or was already used. Please start again.',
      });
    const ticket = await this.repo.findTicket(TicketType.PASSWORD_RESET, input.resetToken);
    if (!ticket?.userId) throw expired();
    const user = await this.repo.findUserById(ticket.userId);
    if (!user) throw expired();
    this.login.assertAccountActive(user);
    await this.passwords.assertAcceptable(input.newPassword, [
      user.displayName,
      user.email,
      user.phoneNumber,
    ]);
    if (!(await this.repo.spendTicketAttempt(ticket.id, 6))) throw expired();

    const payload = JSON.parse(ticket.payload || '{}') as {
      requirement: string;
      secondChallengeId: string | null;
      secondChannel?: ChallengeChannel | null;
    };
    if (payload.requirement === 'MFA') {
      const used = await this.mfa.verify(user.id, {
        code: input.mfaCode,
        recoveryCode: input.recoveryCode,
      });
      if (!used) {
        await this.events.record(user.id, SecurityEventType.MFA_FAILED, { ...meta, failed: true });
        throw new BadRequestException({
          code: 'MFA_CODE_INVALID',
          message: 'Enter a valid authenticator or recovery code to reset this password.',
        });
      }
    } else if (payload.requirement === 'SECOND_CHANNEL') {
      // Bound to this user, purpose, and the opposite verified contact channel.
      const secondVerified = await this.challenges.verify({
        challengeId: input.secondChallengeId || payload.secondChallengeId || '',
        otp: input.secondOtp,
        purposes: [ChallengePurpose.PASSWORD_RESET],
        userId: user.id,
        meta,
      });
      if (payload.secondChannel && secondVerified.channel !== payload.secondChannel) {
        throw new BadRequestException({
          code: 'OTP_CHALLENGE_INVALID',
          message: 'Verify using the second contact channel code.',
        });
      }
    }
    const hash = await this.passwords.hash(input.newPassword);
    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();
    await this.repo.setPassword(user.id, hash);
    await this.repo.invalidateTickets(user.id, TicketType.MFA_LOGIN);
    await this.sessions.revokeAllUserSessions(user.id, 'PASSWORD_RESET');
    for (const id of [user.email, user.phoneNumber])
      if (id) await this.limiter.reset('pw:fail', id);
    await this.events.record(user.id, SecurityEventType.PASSWORD_RESET, meta);
    return { message: 'Your password was changed and every device was signed out. Sign in again.' };
  }
}
