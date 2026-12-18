import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  escapeHtmlText,
  sanitizeCssColor,
  sanitizeEmailImageUrl,
  sanitizeEmailTemplateHtml,
  sanitizeEmailUrl,
} from '../../../common/utils/html-sanitizer';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { NotificationAuditService } from './notification-audit.service';
import { NotificationRegistryService } from './notification-registry.service';

export interface RenderedTemplate {
  templateId?: string;
  templateVersion?: number;
  subject?: string;
  title?: string;
  body?: string;
  html?: string;
  text?: string;
  actionLabel?: string;
  deepLink?: string;
  icon?: string;
  priorityOverride?: string;
  providerTemplateName?: string;
  providerLanguage?: string;
  providerCategory?: string;
  headerParams?: Array<{ type: 'text'; text: string }>;
  bodyParams?: Array<{ type: 'text'; text: string }>;
  buttonParams?: Array<{ index?: string; subType?: 'url' | 'quick_reply'; parameters: Array<{ type: 'text'; text: string }> }>;
}

const MUSTACHE_RE = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

@Injectable()
export class NotificationTemplateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: NotificationRegistryService,
    private readonly audit: NotificationAuditService,
    @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService,
  ) { }

  escapeHtml(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  extractVariables(text: string | null | undefined): string[] {
    if (!text) return [];
    const found = new Set<string>();
    for (const match of text.matchAll(MUSTACHE_RE)) {
      if (match[1]) found.add(match[1]);
    }
    return Array.from(found);
  }

  validateTemplateVariables(eventKey: string, texts: Array<string | null | undefined>): string[] {
    const descriptor = this.registry.getDescriptor(eventKey);
    const allowed = new Set<string>([
      ...(descriptor?.availableVariables || []),
      'user_name',
      'workspace_name',
      'resource_id',
      'action_url',
    ]);
    const used = new Set<string>();
    const invalid: string[] = [];

    for (const t of texts) {
      for (const v of this.extractVariables(t)) {
        used.add(v);
        if (descriptor && !allowed.has(v)) {
          invalid.push(v);
        }
      }
    }
    if (invalid.length > 0) {
      throw new BadRequestException({
        code: 'INVALID_TEMPLATE_VARIABLES',
        message: `Template contains variables not registered for event "${eventKey}": ${Array.from(new Set(invalid)).join(', ')}`,
      });
    }
    return Array.from(used);
  }

  interpolate(
    template: string | null | undefined,
    vars: Record<string, unknown>,
    options: { htmlEscape?: boolean } = {},
  ): string {
    if (!template) return '';
    return template.replace(MUSTACHE_RE, (_, key: string) => {
      const raw = vars[key];
      const str = raw === undefined || raw === null ? '' : String(raw);
      return options.htmlEscape ? this.escapeHtml(str) : str;
    });
  }

  async listTemplates(params: {
    workspaceId?: string | null;
    eventKey?: string;
    channel?: string;
    language?: string;
    includePlatformFallback?: boolean;
  }) {
    const scopeKeys =
      params.workspaceId && params.includePlatformFallback !== false
        ? [params.workspaceId, 'PLATFORM']
        : [params.workspaceId || 'PLATFORM'];

    const rows = await this.prisma.notificationTemplate.findMany({
      where: {
        scopeKey: { in: scopeKeys },
        ...(params.eventKey ? { eventKey: params.eventKey } : {}),
        ...(params.channel ? { channel: params.channel } : {}),
        ...(params.language ? { language: params.language } : {}),
      },
      orderBy: [{ eventKey: 'asc' }, { channel: 'asc' }, { language: 'asc' }],
    });

    return rows.map((r) => this.hydrate(r));
  }

  async getTemplate(id: string, workspaceId?: string) {
    const row = await this.prisma.notificationTemplate.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' }, take: 20 } },
    });
    if (!row) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Notification template not found.' });
    }
    if (workspaceId && row.workspaceId && row.workspaceId !== workspaceId) {
      throw new ForbiddenException({ code: 'TEMPLATE_FORBIDDEN', message: 'Template belongs to another workspace.' });
    }
    return {
      ...this.hydrate(row),
      versions: row.versions.map((v) => ({
        id: v.id,
        version: v.version,
        variablesUsed: this.safeJson(v.variablesUsedJson, []),
        changeReason: v.changeReason,
        createdBy: v.createdBy,
        createdAt: v.createdAt,
        snapshot: this.safeJson(v.snapshotJson, {}),
      })),
    };
  }

  async upsertTemplate(
    actor: { userId?: string; label?: string; ipAddress?: string; isPlatformAdmin?: boolean },
    input: {
      workspaceId?: string | null;
      eventKey: string;
      channel: string;
      language?: string;
      name: string;
      subject?: string | null;
      htmlBody?: string | null;
      textBody?: string | null;
      titleTemplate?: string | null;
      bodyTemplate?: string | null;
      actionLabel?: string | null;
      deepLinkTemplate?: string | null;
      icon?: string | null;
      priorityOverride?: string | null;
      providerTemplateName?: string | null;
      providerCategory?: string | null;
      providerApprovalStatus?: string | null;
      headerParams?: string[];
      bodyParams?: string[];
      buttonParams?: any[];
      brandingConfig?: Record<string, any>;
      isActive?: boolean;
      changeReason?: string;
    },
  ) {
    const event = await this.registry.getEvent(input.eventKey);
    if (!event) {
      throw new BadRequestException({ code: 'UNKNOWN_EVENT_KEY', message: `Unknown notification event "${input.eventKey}".` });
    }

    const scopeKey = input.workspaceId ? input.workspaceId : 'PLATFORM';
    const language = (input.language || 'en').trim();

    if (input.channel === 'WHATSAPP' && input.workspaceId && !actor.isPlatformAdmin) {
      // Workspace owners may NOT create/modify approved WhatsApp template text locally
      const existingPlatform = await this.prisma.notificationTemplate.findFirst({
        where: { scopeKey: 'PLATFORM', eventKey: input.eventKey, channel: 'WHATSAPP', language },
      });
      if (
        input.providerTemplateName &&
        existingPlatform?.providerTemplateName &&
        input.providerTemplateName !== existingPlatform.providerTemplateName
      ) {
        throw new ForbiddenException({
          code: 'WHATSAPP_TEMPLATE_LOCKED',
          message: 'Approved WhatsApp templates are governed at the Platform level and cannot be altered locally.',
        });
      }
      if (input.htmlBody || input.textBody || input.bodyTemplate) {
        throw new ForbiddenException({
          code: 'WHATSAPP_TEMPLATE_CONTENT_LOCKED',
          message: 'Approved WhatsApp template body text cannot be modified at the workspace level.',
        });
      }
    }

    const usedVars = this.validateTemplateVariables(input.eventKey, [
      input.subject,
      input.htmlBody,
      input.textBody,
      input.titleTemplate,
      input.bodyTemplate,
      input.deepLinkTemplate,
      ...(input.headerParams || []),
      ...(input.bodyParams || []),
    ]);

    const existing = await this.prisma.notificationTemplate.findUnique({
      where: {
        scopeKey_eventKey_channel_language: {
          scopeKey,
          eventKey: input.eventKey,
          channel: input.channel,
          language,
        },
      },
    });

    const nextVersion = existing ? existing.activeVersion + 1 : 1;
    const isLocked = input.channel === 'WHATSAPP';

    const dataPayload = {
      scopeKey,
      workspaceId: input.workspaceId || null,
      eventKey: input.eventKey,
      channel: input.channel,
      language,
      name: input.name.trim(),
      activeVersion: nextVersion,
      isActive: input.isActive !== undefined ? input.isActive : true,
      isLocked,
      subject: input.subject ?? existing?.subject ?? null,
      htmlBody: input.htmlBody ?? existing?.htmlBody ?? null,
      textBody: input.textBody ?? existing?.textBody ?? null,
      titleTemplate: input.titleTemplate ?? existing?.titleTemplate ?? null,
      bodyTemplate: input.bodyTemplate ?? existing?.bodyTemplate ?? null,
      actionLabel: input.actionLabel ?? existing?.actionLabel ?? null,
      deepLinkTemplate: input.deepLinkTemplate ?? existing?.deepLinkTemplate ?? null,
      icon: input.icon ?? existing?.icon ?? null,
      priorityOverride: input.priorityOverride ?? existing?.priorityOverride ?? null,
      providerTemplateName: input.providerTemplateName ?? existing?.providerTemplateName ?? null,
      providerCategory: input.providerCategory ?? existing?.providerCategory ?? (input.channel === 'WHATSAPP' ? 'UTILITY' : null),
      providerApprovalStatus: input.providerApprovalStatus ?? existing?.providerApprovalStatus ?? (input.channel === 'WHATSAPP' ? 'MANUAL' : null),
      headerParamsJson:
        input.headerParams !== undefined
          ? input.headerParams.length > 0
            ? JSON.stringify(input.headerParams)
            : null
          : existing?.headerParamsJson ?? null,
      bodyParamsJson:
        input.bodyParams !== undefined
          ? input.bodyParams.length > 0
            ? JSON.stringify(input.bodyParams)
            : null
          : existing?.bodyParamsJson ?? null,
      buttonParamsJson:
        input.buttonParams !== undefined
          ? input.buttonParams.length > 0
            ? JSON.stringify(input.buttonParams)
            : null
          : existing?.buttonParamsJson ?? null,
      brandingConfigJson: input.brandingConfig ? JSON.stringify(input.brandingConfig) : existing?.brandingConfigJson ?? null,
      updatedBy: actor.userId || null,
    };

    const saved = existing
      ? await this.prisma.notificationTemplate.update({
        where: { id: existing.id },
        data: dataPayload,
      })
      : await this.prisma.notificationTemplate.create({
        data: {
          ...dataPayload,
          createdBy: actor.userId || null,
        },
      });

    await this.prisma.notificationTemplateVersion.create({
      data: {
        templateId: saved.id,
        version: nextVersion,
        snapshotJson: JSON.stringify(this.hydrate(saved)),
        variablesUsedJson: JSON.stringify(usedVars),
        changeReason: input.changeReason || (existing ? 'Updated template' : 'Created template'),
        createdBy: actor.userId || null,
      },
    });

    await this.audit.record({
      scope: input.workspaceId ? 'WORKSPACE' : 'PLATFORM',
      workspaceId: input.workspaceId || null,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: existing ? 'TEMPLATE_UPDATED' : 'TEMPLATE_CREATED',
      targetType: 'notification_template',
      targetId: saved.id,
      before: existing ? this.hydrate(existing) : null,
      after: this.hydrate(saved),
      reason: input.changeReason || 'Saved notification template',
      ipAddress: actor.ipAddress,
    });

    return this.getTemplate(saved.id);
  }

  async resetWorkspaceTemplateToDefault(
    workspaceId: string,
    templateId: string,
    actor: { userId?: string; label?: string; ipAddress?: string },
  ) {
    const tpl = await this.prisma.notificationTemplate.findUnique({ where: { id: templateId } });
    if (!tpl || tpl.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Workspace template override not found.' });
    }
    await this.prisma.notificationTemplate.delete({ where: { id: tpl.id } });
    await this.audit.record({
      scope: 'WORKSPACE',
      workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'TEMPLATE_RESET_TO_DEFAULT',
      targetType: 'notification_template',
      targetId: tpl.id,
      before: this.hydrate(tpl),
      reason: 'Reset workspace template override to platform default',
      ipAddress: actor.ipAddress,
    });
    return { reset: true, eventKey: tpl.eventKey, channel: tpl.channel };
  }

  async resolveTemplateForDispatch(params: {
    workspaceId?: string | null;
    eventKey: string;
    channel: string;
    language?: string;
    templateId?: string | null;
  }) {
    if (params.templateId) {
      const explicit = await this.prisma.notificationTemplate
        .findUnique({ where: { id: params.templateId } })
        .catch(() => null);
      if (explicit && explicit.isActive) return this.hydrate(explicit);
    }

    const lang = params.language || 'en';
    const candidates = await this.prisma.notificationTemplate
      .findMany({
        where: {
          eventKey: params.eventKey,
          channel: params.channel,
          isActive: true,
          scopeKey: { in: params.workspaceId ? [params.workspaceId, 'PLATFORM'] : ['PLATFORM'] },
          language: { in: lang === 'en' ? ['en'] : [lang, 'en'] },
        },
      })
      .catch(() => []);

    // Precedence: Workspace+Lang -> Workspace+en -> Platform+Lang -> Platform+en
    const pick =
      candidates.find((c) => c.scopeKey === params.workspaceId && c.language === lang) ||
      candidates.find((c) => c.scopeKey === params.workspaceId && c.language === 'en') ||
      candidates.find((c) => c.scopeKey === 'PLATFORM' && c.language === lang) ||
      candidates.find((c) => c.scopeKey === 'PLATFORM' && c.language === 'en');

    return pick ? this.hydrate(pick) : null;
  }

  async renderForDelivery(params: {
    workspaceId?: string | null;
    eventKey: string;
    channel: string;
    language?: string;
    templateId?: string | null;
    variables: Record<string, unknown>;
    workspaceBranding?: {
      name?: string | null;
      logoUrl?: string | null;
      accentColor?: string | null;
      footerText?: string | null;
    };
    preferencesUrl?: string;
  }): Promise<RenderedTemplate> {
    const desc = this.registry.getDescriptor(params.eventKey);
    const tpl = await this.resolveTemplateForDispatch(params);
    const vars = { ...params.variables };

    const appUrl = (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const rawDeepLink = this.interpolate(tpl?.deepLinkTemplate || desc?.defaultDeepLink || '/notifications', vars).trim();
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawDeepLink);
    const candidateActionUrl = hasScheme
      ? rawDeepLink
      : `${appUrl}${rawDeepLink.startsWith('/') ? '' : '/'}${rawDeepLink}`;
    const fullActionUrl = sanitizeEmailUrl(candidateActionUrl, `${appUrl}/notifications`);
    const prefsUrl = sanitizeEmailUrl(params.preferencesUrl || `${appUrl}/account?tab=notifications`, `${appUrl}/account?tab=notifications`);

    if (params.channel === 'EMAIL') {
      const subject = this.interpolate(
        tpl?.subject || desc?.defaultEmailSubject || desc?.displayName || 'Notification',
        vars,
      )
        .replace(/[\r\n]+/g, ' ')
        .trim();
      const title = this.interpolate(
        tpl?.titleTemplate || desc?.defaultTitleTemplate || desc?.displayName || 'Update',
        vars,
      );
      const bodyPlain = this.interpolate(
        tpl?.bodyTemplate || tpl?.textBody || desc?.defaultBodyTemplate || desc?.description || '',
        vars,
      );
      const rawBrand =
        typeof vars.site_name === 'string' && vars.site_name.trim()
          ? vars.site_name.trim()
          : await this.platformSettings?.get('branding.appName').catch(() => null);
      const siteName = typeof rawBrand === 'string' && rawBrand.trim() ? rawBrand.trim() : 'IntellixBot';
      const actionLabel = tpl?.actionLabel || `Open in ${siteName}`;
      const customHtml = tpl?.htmlBody
        ? sanitizeEmailTemplateHtml(this.interpolate(tpl.htmlBody, vars, { htmlEscape: true }))
        : null;
      const wsName = params.workspaceBranding?.name || String(vars.workspace_name || siteName);
      const accent = sanitizeCssColor(params.workspaceBranding?.accentColor, '#4f46e5');

      const html =
        customHtml ||
        this.wrapResponsiveEmailHtml({
          siteName,
          workspaceName: wsName,
          logoUrl: params.workspaceBranding?.logoUrl || undefined,
          accentColor: accent,
          title,
          body: bodyPlain,
          actionLabel,
          actionUrl: fullActionUrl,
          footerText: params.workspaceBranding?.footerText || undefined,
          preferencesUrl: prefsUrl,
        });

      const text = `${wsName}\n\n${title}\n\n${bodyPlain}\n\n${actionLabel}: ${fullActionUrl}\n\nManage notification preferences: ${prefsUrl}`;
      return {
        templateId: tpl?.id,
        templateVersion: tpl?.activeVersion,
        subject,
        title,
        body: bodyPlain,
        html,
        text,
        actionLabel,
        deepLink: rawDeepLink,
      };
    }

    if (params.channel === 'WHATSAPP') {
      const headerParams = (tpl?.headerParams?.length ? tpl.headerParams : []).map((p: string) => ({
        type: 'text' as const,
        text: this.interpolate(p, vars),
      }));
      const explicitBodyParams = Array.isArray(tpl?.bodyParams) && tpl.bodyParams.length > 0 ? tpl.bodyParams : null;
      let fallbackBodyTemplates: string[];
      if (explicitBodyParams) {
        fallbackBodyTemplates = explicitBodyParams;
      } else if (tpl?.bodyTemplate || tpl?.textBody) {
        const templateVars = this.extractVariables(tpl.bodyTemplate || tpl.textBody);
        fallbackBodyTemplates = templateVars.map((v) => `{{${v}}}`);
      } else if (desc?.defaultBodyTemplate) {
        const descVars = this.extractVariables(desc.defaultBodyTemplate);
        fallbackBodyTemplates =
          descVars.length > 0
            ? descVars.map((v) => `{{${v}}}`)
            : ['{{user_name}}', '{{task_title}}'];
      } else {
        fallbackBodyTemplates = ['{{user_name}}', '{{task_title}}'];
      }
      const bodyParams = fallbackBodyTemplates.map((p: string) => ({
        type: 'text' as const,
        text: this.interpolate(p, vars) || '—',
      }));
      const buttonParams = (tpl?.buttonParams?.length ? tpl.buttonParams : []).map((b: any) => ({
        index: String(b.index ?? '0'),
        subType: (b.subType || 'url') as 'url' | 'quick_reply',
        parameters: (Array.isArray(b.parameters) ? b.parameters : [String(b.urlVar || '{{resource_id}}')]).map(
          (p: string) => ({
            type: 'text' as const,
            text: this.interpolate(p, vars),
          }),
        ),
      }));
      return {
        templateId: tpl?.id,
        templateVersion: tpl?.activeVersion,
        providerTemplateName: tpl?.providerTemplateName || undefined,
        providerLanguage: tpl?.language || 'en',
        providerCategory: tpl?.providerCategory || 'UTILITY',
        headerParams,
        bodyParams,
        buttonParams,
        deepLink: rawDeepLink,
      };
    }

    const title = this.interpolate(
      tpl?.titleTemplate || desc?.defaultTitleTemplate || desc?.displayName || 'Notification',
      vars,
    );
    const body = this.interpolate(
      tpl?.bodyTemplate || desc?.defaultBodyTemplate || desc?.description || '',
      vars,
    );
    return {
      templateId: tpl?.id,
      templateVersion: tpl?.activeVersion,
      title,
      body,
      actionLabel: tpl?.actionLabel || 'View',
      deepLink: rawDeepLink,
      icon: tpl?.icon || undefined,
      priorityOverride: tpl?.priorityOverride || undefined,
    };
  }

  wrapResponsiveEmailHtml(params: {
    siteName?: string;
    workspaceName: string;
    logoUrl?: string;
    accentColor: string;
    title: string;
    body: string;
    actionLabel: string;
    actionUrl: string;
    footerText?: string;
    preferencesUrl: string;
  }): string {
    const ws = escapeHtmlText(params.workspaceName);
    const siteName = escapeHtmlText(params.siteName || 'IntellixBot');
    const title = escapeHtmlText(params.title);
    const body = escapeHtmlText(params.body).replace(/\n/g, '<br/>');
    const actionLabel = escapeHtmlText(params.actionLabel);
    const actionUrl = escapeHtmlText(sanitizeEmailUrl(params.actionUrl, '#'));
    const prefsUrl = escapeHtmlText(sanitizeEmailUrl(params.preferencesUrl, '#'));
    const safeLogoUrl = sanitizeEmailImageUrl(params.logoUrl);
    const safeAccentColor = sanitizeCssColor(params.accentColor, '#4f46e5');
    const footer = params.footerText
      ? escapeHtmlText(params.footerText)
      : `Sent by ${ws} via ${siteName} Centralized Notification Engine.`;

    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:20px 28px;border-bottom:1px solid #f1f5f9;background:#ffffff;">
        ${safeLogoUrl ? `<img src="${escapeHtmlText(safeLogoUrl)}" alt="${ws}" style="height:32px;border-radius:6px;vertical-align:middle;margin-right:10px;" />` : ''}
        <span style="font-size:13px;font-weight:700;color:${safeAccentColor};letter-spacing:0.02em;">${ws}</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;color:#0f172a;">${title}</h1>
        <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">${body}</p>
        <a href="${actionUrl}" style="display:inline-block;background:${safeAccentColor};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:10px;">${actionLabel}</a>
      </td>
    </tr>
    <tr>
      <td style="padding:18px 28px;background:#f8fafc;border-top:1px solid #f1f5f9;font-size:12px;color:#64748b;line-height:1.5;">
        <div>${footer}</div>
        <div style="margin-top:6px;"><a href="${prefsUrl}" style="color:${safeAccentColor};text-decoration:underline;">Manage notification preferences &amp; unsubscribe</a></div>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  sampleVariablesForEvent(eventKey: string): Record<string, string> {
    const desc = this.registry.getDescriptor(eventKey);
    const sample: Record<string, string> = {
      user_name: 'Aarav Sharma',
      task_key: 'TSK-142',
      task_title: 'Finalize Q4 Security Audit Checklist',
      task_description: 'Complete verification proof and submit for review.',
      task_priority: 'HIGH',
      task_status: 'IN_REVIEW',
      task_due_date: '2026-12-05',
      task_due_time: '17:00',
      assigned_by: 'Priya Patel',
      assignee_name: 'Aarav Sharma',
      project_name: 'Enterprise Platform Launch',
      department_name: 'Engineering',
      workspace_name: 'Acme Operations',
      approver_name: 'Vikram Mehta',
      requester_name: 'Aarav Sharma',
      approval_status: 'APPROVED',
      decision_reason: 'All checklist proofs verified.',
      task_url: 'http://localhost:3000/tasks/sample-task-id',
      report_url: 'http://localhost:3000/reports?report=sample-report-id',
      report_name: 'Weekly Execution Summary',
      overdue_duration: '24 hours',
      resource_id: 'sample-resource-id',
      action_url: 'http://localhost:3000/notifications',
    };
    const out: Record<string, string> = {};
    for (const k of desc?.availableVariables || Object.keys(sample)) {
      out[k] = sample[k] || `[${k}]`;
    }
    return out;
  }

  private safeJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private hydrate(row: any) {
    return {
      ...row,
      headerParams: this.safeJson<string[]>(row.headerParamsJson, []),
      bodyParams: this.safeJson<string[]>(row.bodyParamsJson, []),
      buttonParams: this.safeJson<any[]>(row.buttonParamsJson, []),
      brandingConfig: this.safeJson<Record<string, any>>(row.brandingConfigJson, {}),
    };
  }
}
