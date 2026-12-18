import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageLogService } from '../../saas/core/message-log.service';
import { PlatformIntegrationsService } from '../../integrations/platform-integrations.service';
import { NotificationProviderService } from '../../notifications/services/notification-provider.service';
import { SmtpEncryptionMode, SmtpTransportService } from '../../notifications/services/smtp-transport.service';
import { RouteMeta, channelRouterRegistry } from '../../integrations-hub/core/channel-router.registry';
import { sanitizeEmailImageUrl, sanitizeEmailUrl } from '../../../common/utils/html-sanitizer';

export interface EmailSendResult {
  success: boolean;
  status: 'SENT' | 'FAILED' | 'CONFIGURATION_ERROR';
  providerMessageId?: string;
  errorMessage?: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly smtpTransport = new SmtpTransportService();

  constructor(
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly messageLog?: MessageLogService,
    @Optional()
    @Inject(forwardRef(() => NotificationProviderService))
    private readonly notificationProviders?: NotificationProviderService,
    @Optional()
    @Inject(forwardRef(() => PlatformIntegrationsService))
    private readonly platformIntegrations?: PlatformIntegrationsService,
  ) {
    this.apiUrl =
      this.configService?.get<string>('intellix.emailApiUrl') || process.env.EMAIL_API_URL || '';
    this.apiKey =
      this.configService?.get<string>('intellix.emailApiKey') || process.env.EMAIL_API_KEY || '';
    this.fromAddress =
      this.configService?.get<string>('intellix.emailFrom') ||
      process.env.EMAIL_FROM ||
      'noreply@taskflow.local';
  }

  /** True when live .env email delivery is possible. */
  isConfigured(): boolean {
    return Boolean(this.apiUrl && this.apiKey);
  }

  /** Checks platform runtime email/SMTP integration, notification providers, and .env configuration. */
  async isConfiguredAsync(): Promise<boolean> {
    if (this.isConfigured()) return true;
    const plat = await this.platformIntegrations
      ?.getInternalProvider('TRANSACTIONAL_EMAIL_SMTP')
      .catch(() => null);
    if (plat?.isEnabled && plat?.isConfigured) return true;
    if (this.notificationProviders) {
      const list = await this.notificationProviders.listProviders?.().catch(() => null);
      if (Array.isArray(list) && list.some((p: any) => p.channel === 'EMAIL' && p.isEnabled && p.isConfigured)) {
        return true;
      }
    }
    return false;
  }

  private async trySendViaPlatformIntegration(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<EmailSendResult | null> {
    const plat = await this.platformIntegrations
      ?.getInternalProvider('TRANSACTIONAL_EMAIL_SMTP')
      .catch(() => null);
    if (!plat?.isEnabled || !plat?.isConfigured) return null;

    const cfg = plat.config || {};
    const creds = plat.credentials || {};
    const mode = String(cfg.transportMode || 'SMTP').toUpperCase();
    if (mode === 'HTTP_API') {
      const url = String(cfg.apiUrl || '').trim();
      const key = String(creds.apiKey || '').trim();
      const from = String(cfg.senderEmail || this.fromAddress).trim();
      if (!url || !key) return null;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: cfg.senderName ? `${cfg.senderName} <${from}>` : from,
            to: params.to,
            subject: params.subject,
            html: params.html,
            text: params.text,
          }),
        });
        const body = await res.json().catch(() => null);
        return res.ok
          ? { success: true, status: 'SENT', providerMessageId: body?.id || body?.messageId || `email_${Date.now()}` }
          : { success: false, status: 'FAILED', errorMessage: body?.message || body?.error?.message || res.statusText };
      } catch (err) {
        return { success: false, status: 'FAILED', errorMessage: (err as Error).message };
      }
    }

    const smtpRes = await this.smtpTransport.sendEmail(
      {
        host: String(cfg.smtpHost || ''),
        port: Number(cfg.smtpPort || 587),
        username: String(cfg.username || '') || undefined,
        password: creds.smtpPassword || undefined,
        encryptionMode: (cfg.encryptionMode || 'STARTTLS') as SmtpEncryptionMode,
        senderEmail: String(cfg.senderEmail || this.fromAddress),
        senderName: String(cfg.senderName || '') || undefined,
        replyToEmail: String(cfg.replyToEmail || '') || undefined,
        rejectUnauthorized: cfg.rejectUnauthorized !== false,
      },
      { to: params.to, subject: params.subject, html: params.html, text: params.text },
    );
    return {
      success: smtpRes.success,
      status: smtpRes.success ? 'SENT' : smtpRes.status === 'CONFIGURATION_ERROR' ? 'CONFIGURATION_ERROR' : 'FAILED',
      providerMessageId: smtpRes.providerMessageId,
      errorMessage: smtpRes.errorMessage,
    };
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  buildInvitationEmail(params: {
    workspaceName: string;
    workspaceLogoUrl?: string | null;
    inviterName: string;
    roleName: string;
    personalMessage?: string | null;
    acceptUrl: string;
    expiresAt: Date;
  }) {
    const wsName = this.escapeHtml(params.workspaceName);
    const inviter = this.escapeHtml(params.inviterName);
    const role = this.escapeHtml(params.roleName);
    const msg = params.personalMessage ? this.escapeHtml(params.personalMessage) : '';
    const safeLogoUrl = sanitizeEmailImageUrl(params.workspaceLogoUrl);
    const safeAcceptUrl = sanitizeEmailUrl(params.acceptUrl, '#');
    const expiry = params.expiresAt.toUTCString();
    const subject = `You're invited to join ${params.workspaceName} as ${params.roleName}`.replace(/[\r\n]+/g, ' ').trim();

    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px;background:#ffffff;">
        ${safeLogoUrl ? `<img src="${this.escapeHtml(safeLogoUrl)}" alt="${wsName}" style="height:40px;border-radius:8px;margin-bottom:16px;" />` : ''}
        <h2 style="margin:0 0 8px;color:#111827;font-size:20px;">Join ${wsName}</h2>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">
          <strong>${inviter}</strong> has invited you to join <strong>${wsName}</strong> with the role <strong>${role}</strong>.
        </p>
        ${msg ? `<blockquote style="margin:16px 0;padding:12px 16px;background:#f9fafb;border-left:3px solid #4f46e5;color:#374151;font-size:13px;">${msg}</blockquote>` : ''}
        <div style="margin:24px 0;">
          <a href="${this.escapeHtml(safeAcceptUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:600;font-size:14px;">
            Accept Invitation
          </a>
        </div>
        <p style="color:#6b7280;font-size:12px;">This invitation expires on ${expiry}.</p>
      </div>
    `.trim();

    const text = `Join ${params.workspaceName}\n\n${params.inviterName} invited you as ${params.roleName}.\n${params.personalMessage ? `Message: ${params.personalMessage}\n` : ''}Accept: ${params.acceptUrl}\nExpires: ${expiry}`;

    return { subject, html, text };
  }

  private async logged(category: string, to: string, send: Promise<EmailSendResult>): Promise<EmailSendResult> {
    const r = await send;
    await this.messageLog?.record({
      channel: 'EMAIL',
      category,
      recipient: to,
      status: r.status,
      providerMessageId: r.providerMessageId,
      errorMessage: r.errorMessage,
    });
    return r;
  }

  async sendInvitationEmail(
    params: Parameters<EmailService['deliverInvitationEmail']>[0],
  ): Promise<EmailSendResult> {
    return this.logged('INVITATION', params.toEmail, this.deliverInvitationEmail(params));
  }

  async sendTransactionalEmail(
    params: Parameters<EmailService['deliverTransactionalEmail']>[0] & { category?: string },
  ): Promise<EmailSendResult> {
    return this.logged(params.category || 'NOTICE', params.toEmail, this.deliverTransactionalEmail(params));
  }

  private async deliverInvitationEmail(params: {
    toEmail: string;
    workspaceName: string;
    workspaceLogoUrl?: string | null;
    inviterName: string;
    roleName: string;
    personalMessage?: string | null;
    acceptUrl: string;
    expiresAt: Date;
    /** Lets the workspace's own SMTP server send it, when connected. */
    workspaceId?: string | null;
    source?: RouteMeta['source'];
  }): Promise<EmailSendResult> {
    const built = this.buildInvitationEmail(params);
    const mail = { to: params.toEmail, subject: built.subject, html: built.html, text: built.text };
    return this.viaWorkspaceSmtp(params.workspaceId, params.source || 'INVITATION', mail, async () => {
      const content = this.buildInvitationEmail(params);

      const platformRes = await this.trySendViaPlatformIntegration({
        to: params.toEmail,
        subject: content.subject,
        html: content.html,
        text: content.text,
      });
      if (platformRes && platformRes.status !== 'CONFIGURATION_ERROR') {
        return platformRes;
      }

      if (this.notificationProviders) {
        const smtpRes = await this.notificationProviders
          .sendEmailViaConfiguredProviders({
            to: params.toEmail,
            subject: content.subject,
            html: content.html,
            text: content.text,
          })
          .catch(() => null);
        if (smtpRes && smtpRes.status !== 'CONFIGURATION_ERROR') {
          return {
            success: smtpRes.success,
            status: smtpRes.success ? 'SENT' : 'FAILED',
            providerMessageId: smtpRes.providerMessageId,
            errorMessage: smtpRes.errorMessage,
          };
        }
      }

      if (!this.apiUrl || !this.apiKey) {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorMessage:
            'No enabled SMTP provider or EMAIL_API_URL / EMAIL_API_KEY is configured. Share the invitation link directly or send via WhatsApp.',
        };
      }

      try {
        const response = await fetch(this.apiUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: this.fromAddress,
            to: params.toEmail,
            subject: content.subject,
            html: content.html,
            text: content.text,
          }),
        });
        if (response.status >= 300 && response.status < 400) {
          return {
            success: false,
            status: 'FAILED',
            errorMessage: `Email API unexpected redirect (${response.status}).`,
          };
        }

        const body = await response.json().catch(() => null);
        if (response.ok) {
          return {
            success: true,
            status: 'SENT',
            providerMessageId: body?.id || body?.messageId || `email_${Date.now()}`,
          };
        }
        return {
          success: false,
          status: 'FAILED',
          errorMessage: body?.message || body?.error?.message || response.statusText,
        };
      } catch (err) {
        this.logger.warn(`Email invitation delivery failed: ${(err as Error).message}`);
        return {
          success: false,
          status: 'FAILED',
          errorMessage: (err as Error).message,
        };
      }
    });
  }

  private async deliverTransactionalEmail(params: {
    toEmail: string;
    subject: string;
    title: string;
    bodyText: string;
    actionLabel?: string;
    actionUrl?: string;
    workspaceName?: string;
    /** Lets the workspace's own SMTP server send it, when connected. */
    workspaceId?: string | null;
    source?: RouteMeta['source'];
  }): Promise<EmailSendResult> {
    const safeActionUrl = sanitizeEmailUrl(params.actionUrl, '');
    const safeSubject = String(params.subject || '').replace(/[\r\n]+/g, ' ').trim();
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px;background:#ffffff;">
        ${params.workspaceName ? `<p style="margin:0 0 6px;color:#4f46e5;font-size:12px;font-weight:700;text-transform:uppercase;">${this.escapeHtml(params.workspaceName)}</p>` : ''}
        <h2 style="margin:0 0 10px;color:#111827;font-size:18px;">${this.escapeHtml(params.title)}</h2>
        <p style="color:#4b5563;font-size:14px;line-height:1.6;">${this.escapeHtml(params.bodyText)}</p>
        ${safeActionUrl ? `<div style="margin:20px 0;"><a href="${this.escapeHtml(safeActionUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:10px;font-weight:600;font-size:13px;">${this.escapeHtml(params.actionLabel || 'Open Client Portal')}</a></div>` : ''}
      </div>
    `.trim();
    const text = `${params.title}\n\n${params.bodyText}${safeActionUrl ? `\n\n${params.actionLabel || 'Open'}: ${safeActionUrl}` : ''}`;
    const mail = { to: params.toEmail, subject: safeSubject, html, text };
    return this.viaWorkspaceSmtp(params.workspaceId, params.source || 'OTHER', mail, async () => {

      const platformRes = await this.trySendViaPlatformIntegration({
        to: params.toEmail,
        subject: safeSubject,
        html,
        text,
      });
      if (platformRes && platformRes.status !== 'CONFIGURATION_ERROR') {
        return platformRes;
      }

      if (this.notificationProviders) {
        const smtpRes = await this.notificationProviders
          .sendEmailViaConfiguredProviders({
            to: params.toEmail,
            subject: safeSubject,
            html,
            text,
          })
          .catch(() => null);
        if (smtpRes && smtpRes.status !== 'CONFIGURATION_ERROR') {
          return {
            success: smtpRes.success,
            status: smtpRes.success ? 'SENT' : 'FAILED',
            providerMessageId: smtpRes.providerMessageId,
            errorMessage: smtpRes.errorMessage,
          };
        }
      }

      if (!this.apiUrl || !this.apiKey) {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorMessage: 'No enabled SMTP provider or EMAIL_API_URL / EMAIL_API_KEY is configured.',
        };
      }

      try {
        const response = await fetch(this.apiUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: this.fromAddress,
            to: params.toEmail,
            subject: safeSubject,
            html,
            text,
          }),
        });
        if (response.status >= 300 && response.status < 400) {
          return {
            success: false,
            status: 'FAILED',
            errorMessage: `Email API unexpected redirect (${response.status}).`,
          };
        }
        const body = await response.json().catch(() => null);
        if (response.ok) {
          return {
            success: true,
            status: 'SENT',
            providerMessageId: body?.id || body?.messageId || `email_${Date.now()}`,
          };
        }
        return {
          success: false,
          status: 'FAILED',
          errorMessage: body?.message || body?.error?.message || response.statusText,
        };
      } catch (err) {
        return {
          success: false,
          status: 'FAILED',
          errorMessage: (err as Error).message,
        };
      }
    });
  }

  /**
   * Sends a scheduled analytics/report digest email via configured EMAIL_API_URL/EMAIL_API_KEY.
   */
  async sendScheduledReportEmail(params: {
    toEmail: string;
    workspaceId?: string | null;
    workspaceName: string;
    reportName: string;
    dateRangeLabel: string;
    summaryText: string;
    reportUrl: string;
  }): Promise<EmailSendResult> {
    return this.sendTransactionalEmail({
      toEmail: params.toEmail,
      subject: `[${params.workspaceName}] Scheduled Report: ${params.reportName}`,
      title: `${params.reportName} (${params.dateRangeLabel})`,
      bodyText: params.summaryText,
      actionLabel: 'Open Full Report',
      actionUrl: params.reportUrl,
      workspaceName: params.workspaceName,
      workspaceId: params.workspaceId,
      source: 'REPORT',
    });
  }

  /**
   * A workspace with its own connected SMTP server sends from it. The platform path runs when the workspace has
   * none, or after a failure when the platform's fallback policy allows it.
   */
  private async viaWorkspaceSmtp(
    workspaceId: string | null | undefined,
    source: RouteMeta['source'],
    mail: { to: string; subject: string; html?: string; text: string },
    platformSend: () => Promise<EmailSendResult>,
  ): Promise<EmailSendResult> {
    const router = channelRouterRegistry.router;
    if (!workspaceId || !router) return platformSend();
    const meta: RouteMeta = { workspaceId, source };
    const routed = await router.sendEmail(meta, mail);
    if (routed.handled && routed.result && (routed.result.success || !routed.allowFallback)) {
      const r = routed.result;
      return {
        success: r.success,
        status: r.success ? 'SENT' : r.status === 'CONFIGURATION_ERROR' ? 'CONFIGURATION_ERROR' : 'FAILED',
        providerMessageId: r.providerMessageId,
        errorMessage: r.errorMessage,
      };
    }
    if (!routed.handled && routed.platformBlocked) {
      return { success: false, status: 'CONFIGURATION_ERROR', errorMessage: routed.platformBlocked };
    }
    const res = await platformSend();
    if (routed.handled) {
      await router.recordPlatformFallback(meta, 'EMAIL', mail.to, res.success, { subject: mail.subject, error: res.errorMessage, providerMessageId: res.providerMessageId });
    }
    return res;
  }
}
