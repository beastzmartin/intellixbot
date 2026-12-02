import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageLogService } from '../../../saas/core/message-log.service';
import { PlatformIntegrationsService } from '../../../integrations/platform-integrations.service';
import { NotificationProviderService } from '../../../notifications/services/notification-provider.service';
import { IntellixSendResult, IntellixWhatsAppTemplateRequest } from './intellix.types';
import { RouteMeta, channelRouterRegistry } from '../../../integrations-hub/core/channel-router.registry';

/** Which workspace notification a direct WhatsApp send represents, for workspace-owned numbers. */
interface WorkspaceRoute {
  eventKey: string;
  source: RouteMeta['source'];
  platformTemplate: string;
  texts: string[];
}

@Injectable()
export class IntellixService {
  private readonly logger = new Logger(IntellixService.name);
  private readonly apiUrl: string;
  private readonly apiVersion: string;
  private readonly phoneNumberId: string;
  private readonly accessToken: string;
  private readonly authTemplate: string;
  private readonly invitationTemplate: string;
  private readonly clientInvitationTemplate: string;
  private readonly projectUpdateTemplate: string;
  private readonly taskReminderTemplate: string;
  private readonly reportTemplate: string;
  private readonly templateLanguage: string;
  private readonly invitationTemplateLanguage: string;
  private readonly timeoutMs: number;

  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly messageLog?: MessageLogService,
    @Optional()
    @Inject(forwardRef(() => NotificationProviderService))
    private readonly notificationProviders?: NotificationProviderService,
    @Optional()
    @Inject(forwardRef(() => PlatformIntegrationsService))
    private readonly platformIntegrations?: PlatformIntegrationsService,
  ) {
    this.apiUrl = this.configService.get<string>(
      'intellix.apiUrl',
      'https://crmapi.intellixapi.com/api/meta',
    );
    this.apiVersion = this.configService.get<string>('intellix.apiVersion', 'v19.0');
    this.phoneNumberId = this.configService.get<string>(
      'intellix.phoneNumberId',
      '1394502523753822',
    );
    this.accessToken = this.configService.get<string>('intellix.accessToken', '');
    this.authTemplate = this.configService.get<string>(
      'intellix.authTemplate',
      'authentication_template',
    );
    this.invitationTemplate = this.configService.get<string>('intellix.invitationTemplate', '');
    this.clientInvitationTemplate = this.configService.get<string>(
      'intellix.clientInvitationTemplate',
      this.invitationTemplate,
    );
    this.projectUpdateTemplate = this.configService.get<string>(
      'intellix.projectUpdateTemplate',
      '',
    );
    this.taskReminderTemplate = this.configService.get<string>('intellix.taskReminderTemplate', '');
    this.reportTemplate = this.configService.get<string>('intellix.reportTemplate', '');
    this.templateLanguage = this.configService.get<string>('intellix.templateLanguage', 'en');
    this.invitationTemplateLanguage = this.configService.get<string>(
      'intellix.invitationTemplateLanguage',
      'en',
    );
    this.timeoutMs = this.configService.get<number>('intellix.requestTimeoutMs', 10000);
  }

  /**
   * Constructs the full endpoint according to IntellixAPI WhatsApp specification:
   * POST https://crmapi.intellixapi.com/api/meta/v19.0/{phone_number_id}/messages
   */
  getEndpointUrl(): string {
    return `${this.apiUrl}/${this.apiVersion}/${this.phoneNumberId}/messages`;
  }

  /** True when live WhatsApp OTP delivery is possible via .env configuration. */
  isOtpDeliveryConfigured(): boolean {
    return Boolean(this.accessToken?.trim());
  }

  /** Checks runtime Platform Integration overrides, .env, and NotificationProvider config. */
  async isOtpDeliveryConfiguredAsync(): Promise<boolean> {
    const rt = await this.resolveOtpRuntimeConfig();
    return Boolean(rt.accessToken?.trim() && rt.phoneNumberId?.trim());
  }

  private async resolveOtpRuntimeConfig(): Promise<{
    endpoint: string;
    accessToken: string;
    authTemplate: string;
    templateLanguage: string;
    timeoutMs: number;
    phoneNumberId: string;
  }> {
    const plat = await this.platformIntegrations?.getInternalProvider('INTELLIX_WHATSAPP').catch(() => null);
    if (plat && plat.isEnabled && plat.isConfigured && plat.credentials.accessToken?.trim()) {
      const apiUrl = String(plat.config.apiUrl || this.apiUrl).replace(/\/+$/, '');
      const apiVersion = String(plat.config.apiVersion || this.apiVersion);
      const phoneNumberId = String(plat.config.phoneNumberId || this.phoneNumberId);
      return {
        endpoint: `${apiUrl}/${apiVersion}/${phoneNumberId}/messages`,
        accessToken: plat.credentials.accessToken.trim(),
        authTemplate: String(plat.config.authTemplate || this.authTemplate),
        templateLanguage: String(plat.config.templateLanguage || this.templateLanguage),
        timeoutMs: Number(plat.config.timeoutMs || this.timeoutMs),
        phoneNumberId,
      };
    }

    if (this.accessToken?.trim()) {
      return {
        endpoint: this.getEndpointUrl(),
        accessToken: this.accessToken.trim(),
        authTemplate: this.authTemplate,
        templateLanguage: this.templateLanguage,
        timeoutMs: this.timeoutMs,
        phoneNumberId: this.phoneNumberId,
      };
    }

    if (this.notificationProviders) {
      const rt = await this.notificationProviders.getActiveWhatsAppRuntimeConfig().catch(() => null);
      if (rt?.accessToken?.trim()) {
        return {
          endpoint: `${rt.apiBaseUrl.replace(/\/+$/, '')}/${rt.apiVersion}/${rt.phoneNumberId}/messages`,
          accessToken: rt.accessToken.trim(),
          authTemplate: this.authTemplate,
          templateLanguage: this.templateLanguage,
          timeoutMs: this.timeoutMs,
          phoneNumberId: rt.phoneNumberId,
        };
      }
    }

    return {
      endpoint: this.getEndpointUrl(),
      accessToken: '',
      authTemplate: this.authTemplate,
      templateLanguage: this.templateLanguage,
      timeoutMs: this.timeoutMs,
      phoneNumberId: this.phoneNumberId,
    };
  }

  /**
   * Account security alert via a dedicated approved template. Never reuses authentication_template.
   */
  sendSecurityAlert(
    recipientPhoneNumber: string,
    title: string,
    detail: string,
    correlationId = 'security-alert',
  ): Promise<IntellixSendResult> {
    return this.sendTitledTemplate(
      'securityAlertTemplate',
      'INTELLIX_SECURITY_ALERT_TEMPLATE',
      recipientPhoneNumber,
      [title, detail],
      correlationId,
    );
  }

  /** Account lifecycle notice (welcome, role, access) via its own approved template. */
  sendAccountNotice(
    recipientPhoneNumber: string,
    title: string,
    detail: string,
    correlationId = 'account-notice',
  ): Promise<IntellixSendResult> {
    return this.sendTitledTemplate(
      'accountNoticeTemplate',
      'INTELLIX_ACCOUNT_NOTICE_TEMPLATE',
      recipientPhoneNumber,
      [title, detail],
      correlationId,
    );
  }

  private async sendTitledTemplate(
    configKey: string,
    envName: string,
    recipientPhoneNumber: string,
    texts: string[],
    correlationId: string,
  ): Promise<IntellixSendResult> {
    const templateName = this.configService.get<string>(`intellix.${configKey}`, '').trim();
    if (!templateName || !this.isOtpDeliveryConfigured()) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCode: 'TEMPLATE_NOT_CONFIGURED',
        errorMessage: `WhatsApp template (${envName}) or access token is not configured.`,
      };
    }
    return this.dispatchTemplateRequest(
      this.getEndpointUrl(),
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipientPhoneNumber,
        type: 'template',
        template: {
          language: { policy: 'deterministic', code: this.templateLanguage },
          name: templateName,
          components: [
            { type: 'body', parameters: texts.map((text) => ({ type: 'text' as const, text })) },
          ],
        },
      },
      recipientPhoneNumber,
      correlationId,
    );
  }

  /**
   * Builds the exact WhatsApp authentication template payload specified in the master prompt.
   * Parameters for both "body" and "button" (url index 0) receive the identical OTP.
   */
  buildTemplatePayload(recipientPhoneNumber: string, otp: string): IntellixWhatsAppTemplateRequest {
    return {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: recipientPhoneNumber,
      type: 'template',
      template: {
        language: {
          policy: 'deterministic',
          code: this.templateLanguage,
        },
        name: this.authTemplate,
        components: [
          {
            type: 'body',
            parameters: [
              {
                type: 'text',
                text: otp,
              },
            ],
          },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [
              {
                type: 'text',
                text: otp,
              },
            ],
          },
        ],
      },
    };
  }

  /**
   * Dispatches WhatsApp authentication template to customer phone number via IntellixAPI.
   * Reports CONFIGURATION_ERROR (never a simulated success) when no token is configured.
   */
  async sendAuthenticationOtp(
    recipientPhoneNumber: string,
    otp: string,
    correlationId = 'no-id',
  ): Promise<IntellixSendResult> {
    const rt = await this.resolveOtpRuntimeConfig();
    if (!rt.accessToken) {
      this.logger.warn(
        `[${correlationId}] INTELLIX_ACCESS_TOKEN is not configured. WhatsApp OTP was NOT sent.`,
      );
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
        errorMessage: 'WhatsApp OTP delivery is not configured on this server.',
      };
    }

    const payload: IntellixWhatsAppTemplateRequest = {
      ...this.buildTemplatePayload(recipientPhoneNumber, otp),
      template: {
        ...this.buildTemplatePayload(recipientPhoneNumber, otp).template,
        language: { policy: 'deterministic', code: rt.templateLanguage },
        name: rt.authTemplate,
      },
    };

    return this.dispatchTemplateRequest(
      rt.endpoint,
      payload,
      recipientPhoneNumber,
      correlationId,
      rt.accessToken,
      rt.timeoutMs,
    );
  }

  /**
   * Dispatches workspace invitation via an approved separate WhatsApp invitation template.
   * Never reuses authentication_template. Returns CONFIGURATION_ERROR if not configured.
   */
  async sendWorkspaceInvitation(
    params: {
      recipientPhoneNumber: string;
      /** Lets the workspace's own WhatsApp number send it, when connected. */
      workspaceId?: string | null;
      workspaceName: string;
      inviterName: string;
      roleName: string;
      acceptUrl: string;
    },
    correlationId = 'invite',
  ): Promise<IntellixSendResult> {
    return this.viaWorkspace(params.workspaceId, params.recipientPhoneNumber, { eventKey: 'workspace.invitation', source: 'INVITATION', platformTemplate: this.invitationTemplate, texts: [params.inviterName, params.workspaceName, params.roleName, params.acceptUrl] }, async () => {
      if (!this.invitationTemplate || this.invitationTemplate.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INVITATION_TEMPLATE_NOT_CONFIGURED',
          errorMessage:
            'WhatsApp invitation template (INTELLIX_INVITATION_TEMPLATE) is not configured. Please share the invitation link or use email invitation.',
        };
      }

      if (!this.accessToken || this.accessToken.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
          errorMessage:
            'INTELLIX_ACCESS_TOKEN is not configured for live WhatsApp invitation delivery. Share the invitation link or use email invitation.',
        };
      }

      const payload: IntellixWhatsAppTemplateRequest = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhoneNumber,
        type: 'template',
        template: {
          language: {
            policy: 'deterministic',
            code: this.invitationTemplateLanguage,
          },
          name: this.invitationTemplate,
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.inviterName },
                { type: 'text', text: params.workspaceName },
                { type: 'text', text: params.roleName },
                { type: 'text', text: params.acceptUrl },
              ],
            },
          ],
        },
      };

      return this.dispatchTemplateRequest(
        this.getEndpointUrl(),
        payload,
        params.recipientPhoneNumber,
        correlationId,
      );
    });
  }

  /**
   * Dispatches a client project invitation using the configured invitation template.
   * Never reuses authentication_template.
   */
  async sendClientInvitation(
    params: {
      recipientPhoneNumber: string;
      /** Lets the workspace's own WhatsApp number send it, when connected. */
      workspaceId?: string | null;
      projectName: string;
      inviterName: string;
      clientName: string;
      acceptUrl: string;
    },
    correlationId = 'client-invite',
  ): Promise<IntellixSendResult> {
    return this.viaWorkspace(params.workspaceId, params.recipientPhoneNumber, { eventKey: 'workspace.invitation', source: 'INVITATION', platformTemplate: this.clientInvitationTemplate || this.invitationTemplate, texts: [params.inviterName, params.projectName, params.clientName, params.acceptUrl] }, async () => {
      const templateName = (this.clientInvitationTemplate || this.invitationTemplate || '').trim();
      if (!templateName) {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'CLIENT_INVITATION_TEMPLATE_NOT_CONFIGURED',
          errorMessage:
            'WhatsApp client invitation template (INTELLIX_CLIENT_INVITATION_TEMPLATE / INTELLIX_INVITATION_TEMPLATE) is not configured. Please share the invitation link or send via email.',
        };
      }

      if (!this.accessToken || this.accessToken.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
          errorMessage:
            'INTELLIX_ACCESS_TOKEN is not configured for live WhatsApp delivery. Please share the invitation link or send via email.',
        };
      }

      const payload: IntellixWhatsAppTemplateRequest = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhoneNumber,
        type: 'template',
        template: {
          language: { policy: 'deterministic', code: this.invitationTemplateLanguage },
          name: templateName,
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.inviterName },
                { type: 'text', text: params.projectName },
                { type: 'text', text: params.clientName },
                { type: 'text', text: params.acceptUrl },
              ],
            },
          ],
        },
      };

      return this.dispatchTemplateRequest(
        this.getEndpointUrl(),
        payload,
        params.recipientPhoneNumber,
        correlationId,
      );
    });
  }

  /**
   * Dispatches authorized project notification via dedicated Intellix project update template.
   */
  async sendProjectNotificationTemplate(
    params: {
      recipientPhoneNumber: string;
      /** Lets the workspace's own WhatsApp number send it, when connected. */
      workspaceId?: string | null;
      projectName: string;
      eventTitle: string;
      eventSummary: string;
      portalUrl: string;
    },
    correlationId = 'project-update',
  ): Promise<IntellixSendResult> {
    return this.viaWorkspace(params.workspaceId, params.recipientPhoneNumber, { eventKey: 'project.status.changed', source: 'PROJECT_UPDATE', platformTemplate: this.projectUpdateTemplate, texts: [params.projectName, params.eventTitle, params.eventSummary, params.portalUrl] }, async () => {
      if (!this.projectUpdateTemplate || this.projectUpdateTemplate.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'PROJECT_UPDATE_TEMPLATE_NOT_CONFIGURED',
          errorMessage:
            'WhatsApp project update template (INTELLIX_PROJECT_UPDATE_TEMPLATE) is not configured.',
        };
      }

      if (!this.accessToken || this.accessToken.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
          errorMessage: 'INTELLIX_ACCESS_TOKEN is not configured for WhatsApp delivery.',
        };
      }

      const payload: IntellixWhatsAppTemplateRequest = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhoneNumber,
        type: 'template',
        template: {
          language: { policy: 'deterministic', code: this.templateLanguage },
          name: this.projectUpdateTemplate,
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.projectName },
                { type: 'text', text: params.eventTitle },
                { type: 'text', text: params.eventSummary },
                { type: 'text', text: params.portalUrl },
              ],
            },
          ],
        },
      };

      return this.dispatchTemplateRequest(
        this.getEndpointUrl(),
        payload,
        params.recipientPhoneNumber,
        correlationId,
      );
    });
  }

  /**
   * Dispatches task deadline reminders strictly via dedicated Intellix task reminder template.
   * NEVER falls back to authentication_template (OTP).
   */
  async sendTaskReminderTemplate(
    params: {
      recipientPhoneNumber: string;
      /** Lets the workspace's own WhatsApp number send it, when connected. */
      workspaceId?: string | null;
      recipientName: string;
      taskKey: string;
      taskTitle: string;
      dueDateFormatted: string;
      intervalLabel: string;
      projectOrWorkspaceName: string;
      taskUrl: string;
    },
    correlationId = 'task-reminder',
  ): Promise<IntellixSendResult> {
    return this.viaWorkspace(params.workspaceId, params.recipientPhoneNumber, { eventKey: 'task.reminder.triggered', source: 'REMINDER', platformTemplate: this.taskReminderTemplate, texts: [params.recipientName, `${params.taskKey}: ${params.taskTitle}`, params.dueDateFormatted, params.intervalLabel, params.projectOrWorkspaceName, params.taskUrl] }, async () => {
      if (!this.taskReminderTemplate || this.taskReminderTemplate.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'TASK_REMINDER_TEMPLATE_NOT_CONFIGURED',
          errorMessage:
            'WhatsApp task reminder template (INTELLIX_TASK_REMINDER_TEMPLATE) is not configured.',
        };
      }

      if (!this.accessToken || this.accessToken.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
          errorMessage: 'INTELLIX_ACCESS_TOKEN is not configured for WhatsApp delivery.',
        };
      }

      const payload: IntellixWhatsAppTemplateRequest = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhoneNumber,
        type: 'template',
        template: {
          language: { policy: 'deterministic', code: this.templateLanguage },
          name: this.taskReminderTemplate,
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.recipientName },
                { type: 'text', text: `${params.taskKey}: ${params.taskTitle}` },
                { type: 'text', text: params.dueDateFormatted },
                { type: 'text', text: params.intervalLabel },
                { type: 'text', text: params.projectOrWorkspaceName },
                { type: 'text', text: params.taskUrl },
              ],
            },
          ],
        },
      };

      return this.dispatchTemplateRequest(
        this.getEndpointUrl(),
        payload,
        params.recipientPhoneNumber,
        correlationId,
      );
    });
  }

  /**
   * Dispatches scheduled report summaries strictly via dedicated INTELLIX_REPORT_TEMPLATE.
   * Never reuses authentication_template (OTP).
   */
  async sendScheduledReportTemplate(
    params: {
      recipientPhoneNumber: string;
      /** Lets the workspace's own WhatsApp number send it, when connected. */
      workspaceId?: string | null;
      recipientName: string;
      workspaceName: string;
      reportName: string;
      dateRangeLabel: string;
      summaryText: string;
      reportUrl: string;
    },
    correlationId = 'scheduled-report',
  ): Promise<IntellixSendResult> {
    return this.viaWorkspace(params.workspaceId, params.recipientPhoneNumber, { eventKey: 'report.ready_for_download', source: 'REPORT', platformTemplate: this.reportTemplate, texts: [params.recipientName, params.workspaceName, params.reportName, params.dateRangeLabel, params.summaryText, params.reportUrl] }, async () => {
      if (!this.reportTemplate || this.reportTemplate.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'REPORT_TEMPLATE_NOT_CONFIGURED',
          errorMessage:
            'WhatsApp scheduled report template (INTELLIX_REPORT_TEMPLATE) is not configured.',
        };
      }

      if (!this.accessToken || this.accessToken.trim() === '') {
        return {
          success: false,
          status: 'CONFIGURATION_ERROR',
          errorCode: 'INTELLIX_ACCESS_TOKEN_MISSING',
          errorMessage: 'INTELLIX_ACCESS_TOKEN is not configured for WhatsApp delivery.',
        };
      }

      const payload: IntellixWhatsAppTemplateRequest = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: params.recipientPhoneNumber,
        type: 'template',
        template: {
          language: { policy: 'deterministic', code: this.templateLanguage },
          name: this.reportTemplate,
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: params.recipientName },
                { type: 'text', text: params.workspaceName },
                { type: 'text', text: params.reportName },
                { type: 'text', text: params.dateRangeLabel },
                { type: 'text', text: params.summaryText },
                { type: 'text', text: params.reportUrl },
              ],
            },
          ],
        },
      };

      return this.dispatchTemplateRequest(
        this.getEndpointUrl(),
        payload,
        params.recipientPhoneNumber,
        correlationId,
      );
    });
  }

  /** What a configured template is used for. Used for usage records, never for delivery decisions. */
  private categoryOf(template: string): string {
    const is = (key: string) => this.configService.get<string>(`intellix.${key}`, '') === template;
    if (template === this.authTemplate) return 'OTP';
    if (is('securityAlertTemplate')) return 'SECURITY';
    if (is('announcementTemplate')) return 'ANNOUNCEMENT';
    if (template === this.invitationTemplate || template === this.clientInvitationTemplate) return 'INVITATION';
    if (template === this.taskReminderTemplate) return 'REMINDER';
    if (template === this.reportTemplate) return 'REPORT';
    if (template === this.projectUpdateTemplate) return 'APPROVAL';
    if (is('accountNoticeTemplate')) return 'NOTICE';
    return 'OTHER';
  }

  /** Configured templates and whether each is set, without exposing any credential. */
  templateStatus(): Array<{ purpose: string; env: string; template: string | null }> {
    const t = (purpose: string, env: string, value: string) => ({ purpose, env, template: value || null });
    const c = (key: string) => this.configService.get<string>(`intellix.${key}`, '');
    return [
      t('OTP', 'INTELLIX_AUTH_TEMPLATE', this.authTemplate),
      t('Invitations', 'INTELLIX_INVITATION_TEMPLATE', this.invitationTemplate),
      t('Client invitations', 'INTELLIX_CLIENT_INVITATION_TEMPLATE', this.clientInvitationTemplate),
      t('Task reminders', 'INTELLIX_TASK_REMINDER_TEMPLATE', this.taskReminderTemplate),
      t('Project and approval updates', 'INTELLIX_PROJECT_UPDATE_TEMPLATE', this.projectUpdateTemplate),
      t('Scheduled reports', 'INTELLIX_REPORT_TEMPLATE', this.reportTemplate),
      t('Account notices', 'INTELLIX_ACCOUNT_NOTICE_TEMPLATE', c('accountNoticeTemplate')),
      t('Security alerts', 'INTELLIX_SECURITY_ALERT_TEMPLATE', c('securityAlertTemplate')),
      t('Announcements', 'INTELLIX_ANNOUNCEMENT_TEMPLATE', c('announcementTemplate')),
    ];
  }

  /** Platform announcement via its own approved template. */
  sendAnnouncement(to: string, title: string, detail: string): Promise<IntellixSendResult> {
    return this.sendTitledTemplate(
      'announcementTemplate',
      'INTELLIX_ANNOUNCEMENT_TEMPLATE',
      to,
      [title, detail],
      'announcement',
    );
  }

  /**
   * A workspace that connected its own WhatsApp Business number sends from it; the platform sender is used when
   * there is none, or after a failure when the fallback policy allows it.
   */
  private async viaWorkspace(
    workspaceId: string | null | undefined,
    to: string,
    route: WorkspaceRoute,
    platformSend: () => Promise<IntellixSendResult>,
  ): Promise<IntellixSendResult> {
    const ws = workspaceId || this.messageLog?.currentWorkspace() || null;
    const router = channelRouterRegistry.router;
    if (!ws || !router) return platformSend();
    const meta: RouteMeta = { workspaceId: ws, source: route.source };
    const routed = await router.sendWhatsApp(meta, {
      toPhone: to,
      eventKey: route.eventKey,
      platformTemplateName: route.platformTemplate || '',
      bodyParameters: route.texts.map((text) => ({ type: 'text' as const, text: String(text ?? '') })),
    });
    if (routed.handled && routed.result && (routed.result.success || !routed.allowFallback)) {
      const r = routed.result;
      return {
        success: r.success,
        status: r.success ? 'ACCEPTED' : r.status === 'TIMEOUT' ? 'UNKNOWN' : r.status === 'CONFIGURATION_ERROR' ? 'CONFIGURATION_ERROR' : 'REJECTED',
        providerMessageId: r.providerMessageId,
        errorCode: r.errorCode,
        errorMessage: r.errorMessage,
      };
    }
    if (!routed.handled && routed.platformBlocked) {
      return { success: false, status: 'CONFIGURATION_ERROR', errorCode: 'WORKSPACE_CHANNEL_REQUIRED', errorMessage: routed.platformBlocked };
    }
    const res = await platformSend();
    if (routed.handled) {
      await router.recordPlatformFallback(meta, 'WHATSAPP', to, res.success, { template: route.platformTemplate, error: res.errorMessage, providerMessageId: res.providerMessageId });
    }
    return res;
  }

  /** Applies plan limits, sends, and records the real outcome. */
  private async dispatchTemplateRequest(
    endpoint: string,
    payload: IntellixWhatsAppTemplateRequest,
    recipientPhoneNumber: string,
    correlationId: string,
    tokenOverride?: string,
    timeoutMsOverride?: number,
  ): Promise<IntellixSendResult> {
    const category = this.categoryOf(payload.template.name);
    const workspaceId = this.messageLog?.currentWorkspace() || null;
    const blocked = await this.messageLog?.blocked(category, workspaceId);
    const result: IntellixSendResult = blocked
      ? {
          success: false,
          status: 'REJECTED',
          errorCode: blocked,
          errorMessage:
            blocked === 'INSUFFICIENT_CREDITS'
              ? 'WhatsApp credits are used up. Recharge the wallet to send more messages.'
              : 'The monthly WhatsApp message limit of this plan is reached.',
        }
      : await this.sendTemplateRequest(
          endpoint,
          payload,
          recipientPhoneNumber,
          correlationId,
          tokenOverride,
          timeoutMsOverride,
        );
    await this.messageLog?.record({
      channel: 'WHATSAPP',
      category,
      recipient: recipientPhoneNumber,
      template: payload.template.name,
      status: blocked ? 'BLOCKED' : result.status === 'REJECTED' ? 'FAILED' : result.status,
      providerMessageId: result.providerMessageId,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      workspaceId,
    });
    return result;
  }

  private async sendTemplateRequest(
    endpoint: string,
    payload: IntellixWhatsAppTemplateRequest,
    recipientPhoneNumber: string,
    correlationId: string,
    tokenOverride?: string,
    timeoutMsOverride?: number,
  ): Promise<IntellixSendResult> {
    const effectiveTimeout = timeoutMsOverride || this.timeoutMs;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      this.logger.log(
        `[${correlationId}] Dispatching WhatsApp template (${payload.template.name}) via IntellixAPI to ${recipientPhoneNumber.slice(0, 4)}...`,
      );

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenOverride || this.accessToken}`,
          'Content-Type': 'application/json',
        },
        // The provider accepts digits only; a leading + is rejected
        body: JSON.stringify({ ...payload, to: payload.to.replace(/\D/g, '') }),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      const responseBody = await response.json().catch(() => null);

      if (response.ok) {
        const messageId = responseBody?.messages?.[0]?.id;
        this.logger.log(
          `[${correlationId}] IntellixAPI accepted WhatsApp message. Provider ID: ${messageId || 'none'}`,
        );
        return {
          success: true,
          status: 'ACCEPTED',
          providerMessageId: messageId,
        };
      } else {
        const errorInfo = responseBody?.error?.message || response.statusText;
        this.logger.warn(
          `[${correlationId}] IntellixAPI rejected request (HTTP ${response.status}): ${errorInfo}`,
        );
        return {
          success: false,
          status: 'REJECTED',
          errorCode: `HTTP_${response.status}`,
          errorMessage: errorInfo,
        };
      }
    } catch (err: unknown) {
      clearTimeout(timeout);
      const isAbort = (err as Error)?.name === 'AbortError';
      const errorMessage = isAbort
        ? `IntellixAPI request timed out after ${this.timeoutMs}ms`
        : (err as Error)?.message;

      this.logger.error(`[${correlationId}] IntellixAPI network dispatch failure: ${errorMessage}`);

      return {
        success: false,
        status: isAbort ? 'UNKNOWN' : 'REJECTED',
        errorCode: isAbort ? 'PROVIDER_TIMEOUT' : 'NETWORK_ERROR',
        errorMessage,
      };
    }
  }
}
