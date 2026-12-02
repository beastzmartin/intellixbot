import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { EmailService } from '../../invitations/services/email.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { IntellixService } from '../providers/intellix/intellix.service';
import { PhoneService } from './phone.service';

export type NoticeKind =
  | 'WELCOME'
  | 'ROLE_CHANGED'
  | 'ACCESS_SUSPENDED'
  | 'ACCESS_RESTORED'
  | 'ACCESS_REMOVED'
  | 'PASSWORD_RESET_REQUEST';

export interface ChannelResult {
  channel: 'EMAIL' | 'WHATSAPP' | 'IN_APP';
  status: string;
}

/**
 * Account lifecycle messages to a member's own verified contacts. Never carries credentials or
 * reset tokens, and never uses the WhatsApp authentication (OTP) template.
 */
@Injectable()
export class AccountNoticeService {
  private readonly logger = new Logger(AccountNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly intellix: IntellixService,
    private readonly phones: PhoneService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
  ) {}

  webUrl(path: string): string {
    return `${this.config.get<string>('intellix.appWebUrl', 'http://localhost:3000').replace(/\/$/, '')}${path}`;
  }

  /** Sends on every usable channel and records what actually happened. Never throws. */
  async send(params: {
    kind: NoticeKind;
    userId: string;
    workspaceId: string;
    actorId?: string;
    title: string;
    body: string;
    actionLabel?: string;
    actionPath?: string;
  }): Promise<ChannelResult[]> {
    const results: ChannelResult[] = [];
    try {
      const [user, workspace] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: params.userId } }),
        this.prisma.workspace.findUnique({
          where: { id: params.workspaceId },
          select: { name: true },
        }),
      ]);
      if (!user || user.status === 'PENDING_ACTIVATION') return results;
      const actionUrl = params.actionPath ? this.webUrl(params.actionPath) : undefined;

      if (user.email && user.emailVerifiedAt) {
        const rawBrand = await this.settings?.get('branding.appName').catch(() => null);
        const siteName = typeof rawBrand === 'string' && rawBrand.trim() ? rawBrand.trim() : 'IntellixBot';
        const r = await this.email.sendTransactionalEmail({
          toEmail: user.email,
          subject: `${params.title} - ${workspace?.name || siteName}`,
          title: params.title,
          bodyText: params.body,
          actionLabel: params.actionLabel,
          actionUrl,
          workspaceName: workspace?.name,
        });
        results.push({ channel: 'EMAIL', status: r.status });
      }
      if (user.phoneNumber && user.phoneVerifiedAt) {
        const r = await this.intellix.sendAccountNotice(
          this.phones.formatForIntellix(user.phoneNumber),
          params.title,
          actionUrl ? `${params.body} ${actionUrl}` : params.body,
          `notice-${params.kind.toLowerCase()}`,
        );
        results.push({ channel: 'WHATSAPP', status: r.status });
      }
      if (params.kind !== 'ACCESS_SUSPENDED' && params.kind !== 'ACCESS_REMOVED') {
        await this.prisma.notification.create({
          data: {
            recipientUserId: params.userId,
            workspaceId: params.workspaceId,
            actorId: params.actorId || null,
            type: params.kind,
            category: 'MEMBERSHIP',
            resourceType: 'workspace',
            resourceId: params.workspaceId,
            title: params.title,
            body: params.body,
          },
        });
        results.push({ channel: 'IN_APP', status: 'SENT' });
      }
    } catch (err) {
      this.logger.warn(`Notice ${params.kind} failed: ${(err as Error).message}`);
    }
    await this.audit.logEvent({
      userId: params.actorId,
      workspaceId: params.workspaceId,
      action: 'account.notice.sent',
      resourceType: 'user',
      resourceId: params.userId,
      metadata: { kind: params.kind, delivery: results.map((r) => `${r.channel}:${r.status}`) },
    });
    return results;
  }
}
