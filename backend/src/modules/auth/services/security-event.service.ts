import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { SecurityEvent, User } from '@prisma/client';
import { EmailService } from '../../invitations/services/email.service';
import { IntellixService } from '../providers/intellix/intellix.service';
import { SecurityEventType } from '../auth.constants';
import { describeUserAgent } from '../user-agent.util';
import { AuthRepository } from './auth-repository.service';
import { PhoneService } from './phone.service';

const LABELS: Record<SecurityEventType, string> = {
  LOGIN_SUCCESS: 'Signed in',
  LOGIN_FAILED: 'Failed sign-in attempt',
  LOGOUT: 'Signed out',
  NEW_DEVICE_LOGIN: 'New device signed in',
  ACCOUNT_CREATED: 'Account created',
  PASSWORD_CREATED: 'Password created',
  PASSWORD_CHANGED: 'Password changed',
  PASSWORD_REMOVED: 'Password removed',
  PASSWORD_RESET: 'Password reset',
  EMAIL_ADDED: 'Email address added',
  EMAIL_CHANGED: 'Email address changed',
  EMAIL_REMOVED: 'Email address removed',
  PHONE_ADDED: 'Mobile number added',
  PHONE_CHANGED: 'Mobile number changed',
  PHONE_REMOVED: 'Mobile number removed',
  IDENTIFIER_MOVED_AWAY: 'A sign-in identifier was moved to another account',
  LOGIN_METHOD_ENABLED: 'Login method enabled',
  LOGIN_METHOD_DISABLED: 'Login method disabled',
  GOOGLE_CONNECTED: 'Google account connected',
  GOOGLE_DISCONNECTED: 'Google account disconnected',
  PHONE_GATE_VERIFIED: 'Mobile number verified during sign-in',
  REGISTRATION_PHONE_VERIFIED: 'Mobile number verified during registration',
  SUSPICIOUS_LOGIN_BLOCKED: 'Suspicious sign-in blocked',
  MFA_ENABLED: 'Two-factor authentication turned on',
  MFA_DISABLED: 'Two-factor authentication turned off',
  MFA_FAILED: 'Failed two-factor attempt',
  RECOVERY_CODE_USED: 'Recovery code used',
  RECOVERY_CODES_REGENERATED: 'Recovery codes regenerated',
  SESSION_REVOKED: 'Session signed out',
  ALL_SESSIONS_REVOKED: 'All other sessions signed out',
  REFRESH_TOKEN_REUSE: 'Suspicious session activity blocked',
  INVITATION_ACCEPTED: 'Invitation accepted',
  SUPPORT_SIGN_IN: 'Support signed in to your account',
  SUPPORT_SIGN_IN_ENDED: 'Support sign-in ended',
};

const NOTIFY = new Set<SecurityEventType>([
  SecurityEventType.NEW_DEVICE_LOGIN,
  SecurityEventType.PASSWORD_CREATED,
  SecurityEventType.PASSWORD_CHANGED,
  SecurityEventType.PASSWORD_REMOVED,
  SecurityEventType.PASSWORD_RESET,
  SecurityEventType.EMAIL_ADDED,
  SecurityEventType.EMAIL_CHANGED,
  SecurityEventType.EMAIL_REMOVED,
  SecurityEventType.PHONE_ADDED,
  SecurityEventType.PHONE_CHANGED,
  SecurityEventType.PHONE_REMOVED,
  SecurityEventType.IDENTIFIER_MOVED_AWAY,
  SecurityEventType.LOGIN_METHOD_DISABLED,
  SecurityEventType.GOOGLE_CONNECTED,
  SecurityEventType.GOOGLE_DISCONNECTED,
  SecurityEventType.PHONE_GATE_VERIFIED,
  SecurityEventType.SUSPICIOUS_LOGIN_BLOCKED,
  SecurityEventType.MFA_ENABLED,
  SecurityEventType.MFA_DISABLED,
  SecurityEventType.RECOVERY_CODE_USED,
  SecurityEventType.RECOVERY_CODES_REGENERATED,
  SecurityEventType.REFRESH_TOKEN_REUSE,
]);

@Injectable()
export class SecurityEventService implements OnModuleDestroy {
  private readonly logger = new Logger(SecurityEventService.name);
  private readonly pendingNotifications = new Set<Promise<void>>();

  constructor(
    private readonly repo: AuthRepository,
    private readonly email: EmailService,
    private readonly intellix: IntellixService,
    private readonly phones: PhoneService,
  ) {}

  /** Records account history. Never fails the calling operation. */
  async record(
    userId: string,
    type: SecurityEventType,
    ctx: {
      ipAddress?: string;
      userAgent?: string;
      sessionId?: string;
      failed?: boolean;
      metadata?: Record<string, string | number | boolean | null>;
      /** Contact points to alert in addition to the account's current verified ones. */
      alsoNotify?: { email?: string | null; phone?: string | null };
    } = {},
  ): Promise<void> {
    try {
      await this.repo.createSecurityEvent({
        userId,
        type,
        result: ctx.failed ? 'FAILURE' : 'SUCCESS',
        sessionId: ctx.sessionId || null,
        ipAddress: ctx.ipAddress || null,
        userAgent: ctx.userAgent || null,
        metadata: ctx.metadata ? JSON.stringify(ctx.metadata) : null,
      });
    } catch (err) {
      this.logger.error(`Could not record security event ${type}: ${(err as Error).message}`);
    }
    if (NOTIFY.has(type)) {
      const task = this.notify(userId, type, ctx)
        .catch((err) => {
          this.logger.warn(`Security notification for ${type} failed: ${(err as Error).message}`);
        })
        .finally(() => {
          this.pendingNotifications.delete(task);
        });
      this.pendingNotifications.add(task);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pendingNotifications.size > 0) {
      await Promise.allSettled([...this.pendingNotifications]);
    }
  }

  private async notify(
    userId: string,
    type: SecurityEventType,
    ctx: {
      ipAddress?: string;
      userAgent?: string;
      alsoNotify?: { email?: string | null; phone?: string | null };
    },
  ): Promise<void> {
    const user: User | null = await this.repo.findUserById(userId);
    if (!user) return;
    const ua = describeUserAgent(ctx.userAgent);
    const title = LABELS[type];
    const detail = `${title} on ${new Date().toUTCString()} from ${ua.browser} on ${ua.os}${
      ctx.ipAddress ? ` (IP ${ctx.ipAddress})` : ''
    }. If this was not you, sign in, review your active sessions, and reset your password.`;

    const emails = new Set(
      [user.emailVerifiedAt ? user.email : null, ctx.alsoNotify?.email].filter(Boolean) as string[],
    );
    const phones = new Set(
      [user.phoneVerifiedAt ? user.phoneNumber : null, ctx.alsoNotify?.phone].filter(
        Boolean,
      ) as string[],
    );
    for (const to of emails) {
      const r = await this.email.sendTransactionalEmail({
        category: 'SECURITY',
        toEmail: to,
        subject: `Security alert: ${title}`,
        title,
        bodyText: detail,
      });
      if (!r.success) this.logger.warn(`Security e-mail for ${type} not sent: ${r.status}`);
    }
    for (const to of phones) {
      const r = await this.intellix.sendSecurityAlert?.(
        this.phones.formatForIntellix(to),
        title,
        detail,
      );
      if (r && !r.success && r.status !== 'CONFIGURATION_ERROR') {
        this.logger.warn(`Security WhatsApp alert for ${type} not sent: ${r.status}`);
      }
    }
  }

  async list(userId: string, page: number, limit: number) {
    const rows = await this.repo.listSecurityEvents(userId, (page - 1) * limit, limit + 1);
    return {
      items: rows.slice(0, limit).map((e) => this.present(e)),
      page,
      hasMore: rows.length > limit,
    };
  }

  private present(e: SecurityEvent) {
    const ua = describeUserAgent(e.userAgent);
    return {
      id: e.id,
      type: e.type,
      label: LABELS[e.type as SecurityEventType] || e.type,
      result: e.result,
      ipAddress: e.ipAddress,
      browser: ua.browser,
      os: ua.os,
      metadata: e.metadata ? JSON.parse(e.metadata) : null,
      createdAt: e.createdAt,
    };
  }
}
