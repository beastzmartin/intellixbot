import { BadRequestException, Injectable } from '@nestjs/common';
import { Invitation } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  ChallengeChannel,
  ChallengePurpose,
  LoginMethod,
  RequestMeta,
} from '../../auth/auth.constants';
import { AuthRepository } from '../../auth/services/auth-repository.service';
import { AuthService } from '../../auth/services/auth.service';
import { ChallengeService, maskEmail } from '../../auth/services/challenge.service';
import { LoginService } from '../../auth/services/login.service';
import { PhoneService } from '../../auth/services/phone.service';
import { StartActivationDto, VerifyActivationDto } from '../dto/people.dto';

/**
 * First-time activation of an owner-created account. Holding the link proves nothing (the owner has it
 * too); only a one-time code sent to the invited contact does. The membership itself is activated by
 * the normal invitation acceptance once the person is signed in (and past MFA, if they use it).
 */
@Injectable()
export class AccountActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: AuthRepository,
    private readonly auth: AuthService,
    private readonly login: LoginService,
    private readonly challenges: ChallengeService,
    private readonly phones: PhoneService,
  ) { }

  private async load(token: string): Promise<Invitation> {
    const inv = await this.prisma.invitation.findFirst({
      where: {
        tokenHash: crypto
          .createHash('sha256')
          .update(token || '')
          .digest('hex'),
        kind: 'ACTIVATION',
      },
    });
    if (!inv || inv.status === 'REVOKED') {
      throw new BadRequestException({
        code: 'ACTIVATION_INVALID',
        message: 'This activation link is no longer valid. Ask your workspace for a new one.',
      });
    }
    if (inv.status === 'ACCEPTED') {
      throw new BadRequestException({
        code: 'ACTIVATION_USED',
        message: 'This account is already active. Sign in to continue.',
      });
    }
    if (inv.expiresAt <= new Date()) {
      throw new BadRequestException({
        code: 'ACTIVATION_EXPIRED',
        message: 'This activation link has expired. Ask your workspace for a new one.',
      });
    }
    return inv;
  }

  async preview(token: string) {
    const inv = await this.load(token);
    const [workspace, role, inviter] = await Promise.all([
      this.prisma.workspace.findUnique({
        where: { id: inv.workspaceId as string },
        select: { name: true, logoUrl: true, brandName: true, brandColor: true, status: true },
      }),
      this.prisma.role.findUnique({ where: { id: inv.roleId }, select: { name: true } }),
      this.prisma.user.findUnique({ where: { id: inv.invitedBy }, select: { displayName: true } }),
    ]);
    const channels = [
      ...(inv.recipientPhoneNumber
        ? [
          {
            channel: 'WHATSAPP' as const,
            masked: this.phones.maskPhoneNumber(inv.recipientPhoneNumber),
            available: this.challenges.isChannelAvailable('WHATSAPP'),
          },
        ]
        : []),
      ...(inv.recipientEmail
        ? [
          {
            channel: 'EMAIL' as const,
            masked: maskEmail(inv.recipientEmail),
            available: this.challenges.isChannelAvailable('EMAIL'),
          },
        ]
        : []),
    ];
    return {
      invitationId: inv.id,
      fullName: inv.fullName,
      workspace,
      role: role?.name || 'Member',
      inviter: inviter?.displayName || null,
      personalMessage: inv.personalMessage,
      designation: inv.designation,
      expiresAt: inv.expiresAt,
      setupPassword: inv.activationMethod === 'PASSWORD_SETUP',
      channels,
    };
  }

  async start(dto: StartActivationDto, meta: RequestMeta) {
    const inv = await this.load(dto.token);
    const identifier = dto.channel === 'EMAIL' ? inv.recipientEmail : inv.recipientPhoneNumber;
    if (!identifier) {
      throw new BadRequestException({
        code: 'CHANNEL_NOT_AVAILABLE',
        message: 'This account was not set up with that contact.',
      });
    }
    const challenge = await this.challenges.issue({
      channel: dto.channel,
      identifier,
      purpose: ChallengePurpose.ACTIVATION,
      payload: { invitationId: inv.id },
      meta,
    });
    return challenge;
  }

  async verify(dto: VerifyActivationDto, meta: RequestMeta) {
    const inv = await this.load(dto.token);
    const channel = await this.channelOf(dto.challengeId);
    const contact = channel === 'EMAIL' ? inv.recipientEmail : inv.recipientPhoneNumber;
    const known = contact ? await this.repo.findUserByIdentifier(channel, contact) : null;
    if (!known && dto.acceptTerms !== true) {
      throw new BadRequestException({
        code: 'TERMS_REQUIRED',
        message: 'You must accept the Terms of Service and Privacy Policy.',
      });
    }
    const challenge = await this.challenges.verify({
      challengeId: dto.challengeId,
      otp: dto.otp,
      purposes: [ChallengePurpose.ACTIVATION],
      identifier: contact || undefined,
      meta,
    });
    const payload = JSON.parse(challenge.payload || '{}') as { invitationId?: string };
    if (payload.invitationId !== inv.id) {
      throw new BadRequestException({
        code: 'OTP_CHALLENGE_INVALID',
        message: 'This code belongs to a different activation. Request a new one.',
      });
    }
    const name = dto.displayName?.trim() || inv.fullName || undefined;
    const { user, created } = await this.auth.resolveProvenContact(
      channel,
      challenge.identifier,
      {
        ...(name ? { displayName: name.slice(0, 50) } : {}),
        ...(inv.invitationType === 'GUEST' && !inv.recipientPhoneNumber
          ? { accountType: 'GUEST' }
          : inv.invitationType === 'PROJECT_COLLABORATOR' && !inv.recipientPhoneNumber
            ? { accountType: 'PROJECT_COLLABORATOR' }
            : {}),
        termsAcceptedAt: new Date(),
      },
      meta,
    );
    const result = await this.login.complete(
      user,
      channel === 'EMAIL' ? LoginMethod.EMAIL_OTP : LoginMethod.WHATSAPP_OTP,
      meta,
      { rememberMe: dto.rememberMe, isNewUser: created, accountAlreadyExisted: !created },
    );
    return { result, invitationId: inv.id };
  }

  private async channelOf(challengeId: string): Promise<ChallengeChannel> {
    return (await this.challenges.status(challengeId)).channel as ChallengeChannel;
  }
}
