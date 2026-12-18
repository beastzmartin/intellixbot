import { isLocalRuntime } from '../../../config/runtime-mode';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common';
import { NotificationRegistryService } from '../../notifications/services/notification-registry.service';
import { NotificationTemplateService } from '../../notifications/services/notification-template.service';
import { hmacSha256Matches, secretsMatch } from '../../../common/utils/constant-time.util';
import type { IntegrationConnection } from '@prisma/client';
import { WHATSAPP_MAPPABLE_EVENTS } from '../catalog';
import { RoutedResult, RoutedWhatsApp } from '../core/channel-router.registry';
import { ConnectionsService } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import { HubJobsService } from '../core/hub-jobs.service';
import { API_PUBLIC_URL, HubActor, maskPhone, parseJson, randomToken, sanitizeIntegrationError } from '../core/hub-util';
import { fieldIssues } from '../core/hub-util';
import { WhatsAppInboundService } from './whatsapp-inbound.service';
import { normalizeCanonicalWhatsAppPhone, WhatsAppIdentityService } from './whatsapp-identity.service';

export interface WhatsAppSettingsInput {
  name?: string;
  wabaId?: string;
  phoneNumberId?: string;
  apiVersion?: string;
  defaultLanguage?: string;
  accessToken?: string | null;
  appSecret?: string | null;
  fallbackToPlatform?: boolean;
}

export interface TemplateMapping {
  name: string;
  language: string;
}

const graphBase = () =>
  (!isLocalRuntime() ? 'https://graph.facebook.com' : process.env.WHATSAPP_GRAPH_API_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');

const ID_RE = /^\d{5,25}$/;
const VERSION_RE = /^v\d{1,2}\.\d$/;

/** Meta error codes that mean the request, not the network, is wrong. */
/**
 * These messages are not built from the notification texts: IntellixService.viaWorkspace() passes a fixed list of values.
 * Keep the numbers equal to its `texts` lists.
 */
const DIRECT_SEND_PARAM_COUNTS: Record<string, number> = {
  'workspace.invitation': 4,
  'project.status.changed': 4,
  'task.reminder.triggered': 6,
  'report.ready_for_download': 6,
};
const PERMANENT_META_CODES = new Set([100, 131008, 131009, 131026, 131047, 131051, 132000, 132001, 132005, 132007, 132012, 132015, 132016, 133010, 470]);

@Injectable()
@Injectable()
export class WhatsAppCloudService implements OnModuleInit {
  private readonly logger = new Logger(WhatsAppCloudService.name);
  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
    private readonly jobs: HubJobsService,
    @Optional() private readonly registry?: NotificationRegistryService,
    @Optional() private readonly templates?: NotificationTemplateService,
    @Optional() private readonly inbound?: WhatsAppInboundService,
    @Optional() private readonly waIdentity?: WhatsAppIdentityService,
  ) {}

  onModuleInit() {
    this.connections.registerHooks('WHATSAPP_CLOUD', {
      test: (c) => this.testConnection(c),
      publicConfig: (cfg, c) => ({
        wabaId: cfg.wabaId || '',
        phoneNumberId: cfg.phoneNumberId || '',
        apiVersion: cfg.apiVersion || 'v21.0',
        defaultLanguage: cfg.defaultLanguage || 'en',
        displayPhoneNumber: cfg.displayPhoneNumber || null,
        verifiedName: cfg.verifiedName || null,
        qualityRating: cfg.qualityRating || null,
        fallbackToPlatform: cfg.fallbackToPlatform !== false,
        templateMap: cfg.templateMap || {},
        webhookUrl: `${API_PUBLIC_URL()}/integrations/webhooks/whatsapp/${c.id}`,
        lastTemplateSyncAt: cfg.lastTemplateSyncAt || null,
      }),
    });
    this.jobs.register('WHATSAPP_TEMPLATE_SYNC', async (job) => {
      const c = await this.core.prisma.integrationConnection.findUnique({ where: { id: job.connectionId || '' } });
      if (!c || c.status === 'DISCONNECTED') return { skipped: true };
      return this.syncTemplatesNow(c, null);
    });
  }

  private get prisma() {
    return this.core.prisma;
  }

  private runtime(c: IntegrationConnection) {
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const creds = this.core.open(c);
    return {
      cfg,
      creds,
      base: `${graphBase()}/${cfg.apiVersion || 'v21.0'}`,
      headers: { Authorization: `Bearer ${creds.accessToken || ''}`, 'Content-Type': 'application/json' },
    };
  }

  private async graph(c: IntegrationConnection, path: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<any> {
    const rt = this.runtime(c);
    if (!rt.creds.accessToken) throw Object.assign(new Error('The access token is missing.'), { metaCode: 190, status: 401 });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${rt.base}${path}`, { ...init, headers: { ...rt.headers, ...(init.headers || {}) }, signal: controller.signal, redirect: 'manual' });
      const body = await res.json().catch(() => null);
      await this.core.countUsage(c, 'API_CALL', res.ok);
      if (!res.ok) {
        const e = body?.error || {};
        throw Object.assign(new Error(sanitizeIntegrationError(e.error_user_msg || e.message || `Meta returned ${res.status}`, [rt.creds.accessToken])), {
          status: res.status,
          metaCode: Number(e.code) || null,
        });
      }
      return body;
    } catch (err: any) {
      if (err?.name === 'AbortError') throw Object.assign(new Error('Meta did not answer in time.'), { status: 0, timeout: true });
      if (err?.status !== undefined) throw err;
      throw Object.assign(new Error('Meta could not be reached.'), { status: 0 });
    } finally {
      clearTimeout(timer);
    }
  }

  async save(actor: HubActor & { userId: string }, workspaceId: string, input: WhatsAppSettingsInput, connectionId?: string) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    await this.core.assertAvailable('WHATSAPP_CLOUD', workspaceId);
    let existing: IntegrationConnection | null = null;
    if (connectionId) {
      existing = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
      if (existing.providerKey !== 'WHATSAPP_CLOUD') throw new BadRequestException({ code: 'WRONG_PROVIDER', message: 'Not a WhatsApp connection.' });
    } else {
      const live = await this.prisma.integrationConnection.findFirst({
        where: { workspaceId, providerKey: 'WHATSAPP_CLOUD', scope: 'WORKSPACE', status: { not: 'DISCONNECTED' } },
      });
      if (live) throw new ConflictException({ code: 'ALREADY_CONNECTED', message: 'This workspace already has a WhatsApp connection. Edit it instead.' });
    }
    const cur = existing ? parseJson<Record<string, any>>(existing.configJson, {}) : {};
    const next = {
      ...cur,
      wabaId: String(input.wabaId ?? cur.wabaId ?? '').trim(),
      phoneNumberId: String(input.phoneNumberId ?? cur.phoneNumberId ?? '').trim(),
      apiVersion: String(input.apiVersion ?? cur.apiVersion ?? 'v21.0').trim(),
      defaultLanguage: String(input.defaultLanguage ?? cur.defaultLanguage ?? 'en').trim(),
      fallbackToPlatform: input.fallbackToPlatform ?? cur.fallbackToPlatform ?? true,
      templateMap: cur.templateMap || {},
    };
    const fields: Record<string, string> = {};
    if (!ID_RE.test(next.wabaId)) fields.wabaId = 'Enter the numeric WhatsApp Business Account ID from Meta Business Suite.';
    if (!ID_RE.test(next.phoneNumberId)) fields.phoneNumberId = 'Enter the numeric phone number ID (not the phone number itself).';
    if (!VERSION_RE.test(next.apiVersion)) fields.apiVersion = 'Use a Graph API version such as v21.0.';
    if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(next.defaultLanguage)) fields.defaultLanguage = 'Use a language code such as en or en_US.';
    const credsNow = existing ? this.core.open(existing) : {};
    if (!existing && !input.accessToken) fields.accessToken = 'Paste a permanent access token for the WhatsApp Business account.';
    if (!existing && !input.appSecret) fields.appSecret = 'Paste the Meta app secret; it is used to verify webhook signatures.';
    if (Object.keys(fields).length) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Check the highlighted WhatsApp settings.', fieldIssues: fieldIssues(fields) });

    const row =
      existing ||
      (await this.prisma.integrationConnection.create({
        data: { scope: 'WORKSPACE', providerKey: 'WHATSAPP_CLOUD', workspaceId, name: input.name?.trim() || 'WhatsApp Business', status: 'PENDING', createdBy: actor.userId },
      }));
    const creds = this.core.mergeCredentials(credsNow, { accessToken: input.accessToken, appSecret: input.appSecret });
    if (!creds.webhookVerifyToken) creds.webhookVerifyToken = randomToken(24);
    const { sealed, hints } = this.core.seal(row.id, creds);
    const transportChanged = !existing || cur.phoneNumberId !== next.phoneNumberId || cur.wabaId !== next.wabaId || input.accessToken !== undefined;
    const updated = await this.prisma.integrationConnection.update({
      where: { id: row.id },
      data: {
        name: input.name?.trim() || row.name,
        configJson: JSON.stringify(next),
        credentialsEncrypted: sealed,
        credentialHintsJson: hints,
        credentialVersion: existing && (input.accessToken !== undefined || input.appSecret !== undefined) ? { increment: 1 } : undefined,
        status: transportChanged ? 'PENDING' : row.status,
        updatedBy: actor.userId,
      },
    });
    await this.core.log({
      connection: updated,
      actor,
      action: existing ? 'CONFIG_UPDATED' : 'CREATED',
      summary: existing ? 'WhatsApp settings changed' : 'WhatsApp Business connection added',
      detail: { wabaId: next.wabaId, phoneNumberId: next.phoneNumberId, apiVersion: next.apiVersion, tokenChanged: input.accessToken !== undefined, secretChanged: input.appSecret !== undefined },
    });
    return this.connections.toSafe(updated);
  }

  /** Reveals the webhook verify token to administrators so they can paste it into Meta. */
  async webhookSetup(actorId: string, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actorId, workspaceId, connectionId, 'manage');
    const creds = this.core.open(c);
    return {
      callbackUrl: `${API_PUBLIC_URL()}/integrations/webhooks/whatsapp/${c.id}`,
      verifyToken: creds.webhookVerifyToken || null,
      fields: ['messages'],
    };
  }

  async testConnection(c: IntegrationConnection) {
    const rt = this.runtime(c);
    try {
      const phone = await this.graph(c, `/${rt.cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`);
      const waba = await this.graph(c, `/${rt.cfg.wabaId}?fields=name,currency`).catch(() => null);
      const next = {
        ...rt.cfg,
        displayPhoneNumber: phone?.display_phone_number || null,
        verifiedName: phone?.verified_name || null,
        qualityRating: phone?.quality_rating || null,
      };
      await this.prisma.integrationConnection.update({
        where: { id: c.id },
        data: {
          configJson: JSON.stringify(next),
          externalAccount: phone?.display_phone_number || null,
          status: c.isEnabled ? 'CONNECTED' : 'DISABLED',
        },
      });
      return {
        ok: true,
        message: `Connected to ${phone?.verified_name || 'your business'} (${phone?.display_phone_number || 'number'})${waba?.name ? ` in ${waba.name}` : ''}.`,
        detail: { qualityRating: phone?.quality_rating || null },
      };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  }

  async syncTemplates(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    return this.syncTemplatesNow(c, actor);
  }

  private async syncTemplatesNow(c: IntegrationConnection, actor: HubActor | null) {
    const rt = this.runtime(c);
    const started = Date.now();
    const all: any[] = [];
    try {
      let after: string | null = null;
      for (let page = 0; page < 20; page++) {
        const q = new URLSearchParams({ fields: 'name,language,status,category,components,id', limit: '100' });
        if (after) q.set('after', after);
        const body = await this.graph(c, `/${rt.cfg.wabaId}/message_templates?${q.toString()}`);
        all.push(...(body?.data || []));
        after = body?.paging?.cursors?.after && body?.paging?.next ? body.paging.cursors.after : null;
        if (!after) break;
      }
    } catch (err: any) {
      await this.core.markHealth(c.id, false, err.message);
      await this.core.log({ connection: c, actor, action: 'TEMPLATE_SYNC', status: 'FAILED', summary: `Template sync failed: ${err.message}` });
      throw new BadRequestException({ code: 'TEMPLATE_SYNC_FAILED', message: err.message });
    }
    const seen = new Set<string>();
    for (const t of all) {
      const name = String(t.name || '');
      const language = String(t.language || '');
      if (!name || !language) continue;
      seen.add(`${name}|${language}`);
      const components = Array.isArray(t.components) ? t.components : [];
      const body = components.find((x: any) => String(x.type).toUpperCase() === 'BODY');
      const bodyParamCount = new Set(String(body?.text || '').match(/\{\{\d+\}\}/g) || []).size;
      await this.prisma.integrationWhatsAppTemplate.upsert({
        where: { connectionId_name_language: { connectionId: c.id, name, language } },
        create: {
          connectionId: c.id,
          workspaceId: c.workspaceId!,
          externalId: t.id ? String(t.id) : null,
          name,
          language,
          category: t.category || null,
          status: String(t.status || 'PENDING').toUpperCase(),
          componentsJson: JSON.stringify(components).slice(0, 20000),
          bodyParamCount,
        },
        update: {
          externalId: t.id ? String(t.id) : null,
          category: t.category || null,
          status: String(t.status || 'PENDING').toUpperCase(),
          componentsJson: JSON.stringify(components).slice(0, 20000),
          bodyParamCount,
          syncedAt: new Date(),
        },
      });
    }
    // Templates deleted in Meta are removed here too
    const stored = await this.prisma.integrationWhatsAppTemplate.findMany({ where: { connectionId: c.id }, select: { id: true, name: true, language: true } });
    const gone = stored.filter((s) => !seen.has(`${s.name}|${s.language}`)).map((s) => s.id);
    if (gone.length) await this.prisma.integrationWhatsAppTemplate.deleteMany({ where: { id: { in: gone } } });
    const cfg = { ...rt.cfg, lastTemplateSyncAt: new Date().toISOString() };
    await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { configJson: JSON.stringify(cfg), lastSyncAt: new Date() } });
    await this.core.markHealth(c.id, true);
    const approved = all.filter((t) => String(t.status).toUpperCase() === 'APPROVED').length;
    await this.core.log({
      connection: c,
      actor,
      action: 'TEMPLATE_SYNC',
      summary: `Synced ${all.length} templates (${approved} approved)${gone.length ? `, ${gone.length} removed` : ''}`,
      durationMs: Date.now() - started,
    });
    return { total: all.length, approved, removed: gone.length };
  }

  async listTemplates(actorId: string, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actorId, workspaceId, connectionId, 'read');
    const rows = await this.prisma.integrationWhatsAppTemplate.findMany({ where: { connectionId: c.id }, orderBy: [{ status: 'asc' }, { name: 'asc' }] });
    return rows.map((r) => ({ ...r, components: parseJson(r.componentsJson, []), componentsJson: undefined }));
  }

  /**
   * Notifications a workspace may send through its own WhatsApp templates: every registered event that supports
   * WhatsApp (P1-3), plus the older keys kept for existing mappings. Authentication/OTP events are excluded:
   * those templates are reserved for one-time codes.
   */
  mappableEvents(): Array<{ key: string; label: string; category: string | null; module: string | null; variables: string[] }> {
    const seen = new Map<string, { key: string; label: string; category: string | null; module: string | null; variables: string[] }>();
    for (const d of this.registry?.listDescriptors(false) || []) {
      if (!d.availableChannels?.includes('WHATSAPP')) continue;
      if (d.category === 'SECURITY' || /otp|verification_code|login_code/i.test(d.eventKey)) continue;
      seen.set(d.eventKey, { key: d.eventKey, label: d.displayName, category: d.category || null, module: d.module || null, variables: d.availableVariables || [] });
    }
    for (const e of WHATSAPP_MAPPABLE_EVENTS) {
      if (!seen.has(e.key)) seen.set(e.key, { key: e.key, label: e.label, category: null, module: null, variables: [] });
    }
    return [...seen.values()].sort((a, b) => (a.category || 'ZZ').localeCompare(b.category || 'ZZ') || a.label.localeCompare(b.label));
  }

  /** How many body values a notification of this event provides to a WhatsApp template (what will be sent). */
  async providedParamCount(workspaceId: string, eventKey: string): Promise<number | null> {
    const direct = DIRECT_SEND_PARAM_COUNTS[eventKey];
    if (direct !== undefined) return direct;
    if (!this.templates) return null;
    const desc = this.registry?.getDescriptor(eventKey);
    const vars = Object.fromEntries((desc?.availableVariables || []).map((v) => [v, 'x']));
    const rendered: Record<string, any> = await this.templates
      .renderForDelivery({ workspaceId, eventKey, channel: 'WHATSAPP', variables: vars })
      .catch(() => ({}));
    const params = rendered.bodyParams || rendered.bodyParameters;
    return Array.isArray(params) ? params.length : null;
  }

  async mappingView(actorId: string, workspaceId: string, connectionId: string) {
    const c = await this.connections.loadInWorkspace(actorId, workspaceId, connectionId, 'read');
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const map = (cfg.templateMap || {}) as Record<string, TemplateMapping>;
    const templates = await this.prisma.integrationWhatsAppTemplate.findMany({
      where: { connectionId: c.id },
      select: { name: true, language: true, status: true, bodyParamCount: true },
    });
    const byKey = new Map(templates.map((t) => [`${t.name}:${t.language}`, t]));
    const out = [];
    for (const e of this.mappableEvents()) {
      const mapping = map[e.key] || null;
      const provided = mapping ? await this.providedParamCount(workspaceId, e.key) : null;
      const tpl = mapping ? byKey.get(`${mapping.name}:${mapping.language}`) : undefined;
      const validation = !mapping
        ? 'UNMAPPED'
        : !tpl
        ? 'TEMPLATE_MISSING'
        : tpl.status !== 'APPROVED'
        ? 'TEMPLATE_NOT_APPROVED'
        : provided !== null && tpl.bodyParamCount > provided
        ? 'PARAMETER_MISMATCH'
        : 'OK';
      out.push({ ...e, mapping, providedParamCount: provided, templateParamCount: tpl?.bodyParamCount ?? null, templateStatus: tpl?.status ?? null, validation });
    }
    return out;
  }

  async saveMapping(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string, mappings: Array<{ eventKey: string; templateName?: string | null; language?: string | null }>) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    const allowed = new Set(this.mappableEvents().map((e) => e.key));
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const map: Record<string, TemplateMapping> = { ...(cfg.templateMap || {}) };
    const issues: Array<{ field: string; code: string; message: string }> = [];
    for (const m of mappings) {
      const field = `mappings.${m.eventKey}`;
      if (!allowed.has(m.eventKey)) {
        issues.push({ field, code: 'UNKNOWN_EVENT', message: `${m.eventKey} cannot be sent on WhatsApp.` });
        continue;
      }
      if (!m.templateName) {
        delete map[m.eventKey];
        continue;
      }
      const tpl = await this.prisma.integrationWhatsAppTemplate.findFirst({
        where: { connectionId: c.id, name: m.templateName, ...(m.language ? { language: m.language } : {}) },
      });
      if (!tpl) {
        issues.push({ field, code: 'TEMPLATE_NOT_FOUND', message: `Template ${m.templateName}${m.language ? ` (${m.language})` : ''} is not synced. Sync templates first.` });
        continue;
      }
      if (tpl.status !== 'APPROVED') {
        issues.push({ field, code: 'TEMPLATE_NOT_APPROVED', message: `Template ${tpl.name} is ${tpl.status.toLowerCase()} in Meta; only approved templates can be used.` });
        continue;
      }
      if ((tpl.category || '').toUpperCase() === 'AUTHENTICATION') {
        issues.push({ field, code: 'TEMPLATE_CATEGORY_NOT_ALLOWED', message: 'Authentication templates are reserved for one-time codes.' });
        continue;
      }
      // Checked now instead of failing every send later (TEMPLATE_PARAMETER_MISMATCH at dispatch)
      const provided = await this.providedParamCount(workspaceId, m.eventKey);
      if (provided !== null && tpl.bodyParamCount > provided) {
        issues.push({
          field,
          code: 'TEMPLATE_PARAMETER_MISMATCH',
          message: `Template ${tpl.name} needs ${tpl.bodyParamCount} values but this notification provides ${provided}. Choose a template with ${provided} or fewer variables.`,
        });
        continue;
      }
      map[m.eventKey] = { name: tpl.name, language: tpl.language };
    }
    if (issues.length) {
      // Nothing is saved when any mapping is invalid, so a half-applied mapping never goes live
      throw new BadRequestException({
        code: issues.length === 1 ? issues[0].code : 'TEMPLATE_MAPPING_INVALID',
        message: issues.length === 1 ? issues[0].message : `${issues.length} mappings need attention.`,
        fieldIssues: issues,
      });
    }
    await this.prisma.integrationConnection.update({ where: { id: c.id }, data: { configJson: JSON.stringify({ ...cfg, templateMap: map }), updatedBy: actor.userId } });
    await this.core.log({ connection: c, actor, action: 'TEMPLATE_MAPPING_UPDATED', summary: `Template mapping saved (${Object.keys(map).length} notifications mapped)`, detail: map });
    return this.mappingView(actor.userId, workspaceId, connectionId);
  }

  /**
   * Sends one approved template from the workspace's own number to a number the administrator enters (P2-3).
   * Goes only through the workspace's Meta account: it never uses or charges the Intellix.Bot official sender.
   * Meta may charge the workspace for the conversation.
   */
  async sendTestMessage(actor: HubActor & { userId: string }, workspaceId: string, connectionId: string, dto: { to: string; eventKey?: string; templateName?: string; language?: string }) {
    const c = await this.connections.loadInWorkspace(actor.userId, workspaceId, connectionId, 'manage');
    const digits = String(dto.to || '').replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) {
      throw new BadRequestException({ code: 'INVALID_PHONE', message: 'Enter the number with country code, for example 919876543210.', fieldIssues: [{ field: 'to', message: 'Enter a valid number with country code.' }] });
    }
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const map = (cfg.templateMap || {}) as Record<string, TemplateMapping>;
    const chosen = dto.templateName ? { name: dto.templateName, language: dto.language || undefined } : dto.eventKey ? map[dto.eventKey] : undefined;
    if (!chosen?.name) {
      throw new BadRequestException({ code: 'TEMPLATE_REQUIRED', message: 'Choose an approved template, or a notification that has one mapped.' });
    }
    const tpl = await this.prisma.integrationWhatsAppTemplate.findFirst({
      where: { connectionId: c.id, name: chosen.name, status: 'APPROVED', ...(chosen.language ? { language: chosen.language } : {}) },
    });
    if (!tpl) throw new BadRequestException({ code: 'TEMPLATE_NOT_APPROVED', message: `Template ${chosen.name} is not an approved, synced template.` });
    // Per-connection cap: at most 5 test messages in 10 minutes (each may cost the workspace a Meta conversation)
    const recent = await this.prisma.integrationMessageLog.count({
      where: { connectionId: c.id, source: 'TEST', createdAt: { gte: new Date(Date.now() - 10 * 60_000) } },
    });
    if (recent >= 5) {
      throw new BadRequestException({ code: 'TEST_LIMIT_REACHED', message: 'Five test messages were sent in the last 10 minutes. Try again shortly.' });
    }
    const started = Date.now();
    const res = await this.send(
      c,
      {
        toPhone: digits,
        eventKey: null,
        platformTemplateName: tpl.name,
        languageCode: tpl.language,
        bodyParameters: Array.from({ length: tpl.bodyParamCount }, (_v, i) => ({ type: 'text' as const, text: `Test ${i + 1}` })),
      },
      { workspaceId, source: 'TEST' },
    );
    await this.core.log({
      connection: c,
      actor,
      action: 'TEST_MESSAGE',
      status: res.success ? 'SUCCESS' : 'FAILED',
      summary: res.success ? `Test message accepted by Meta for ${maskPhone(digits)}` : `Test message failed: ${res.errorMessage}`,
      durationMs: Date.now() - started,
    });
    return {
      ok: res.success,
      // Accepted by Meta is not the same as delivered; the delivery receipt arrives on the webhook
      status: res.success ? 'ACCEPTED' : 'FAILED',
      template: { name: tpl.name, language: tpl.language },
      errorCode: res.errorCode || null,
      message: res.success ? 'Meta accepted the test message. Delivery is confirmed when the webhook reports it.' : res.errorMessage || 'Meta refused the message.',
    };
  }

  /** Chooses the workspace template for a message: explicit mapping, then an approved template of the same name. */
  private async resolveTemplate(c: IntegrationConnection, msg: RoutedWhatsApp) {
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    const map = (cfg.templateMap || {}) as Record<string, TemplateMapping>;
    const mapped = msg.eventKey ? map[msg.eventKey] : undefined;
    const where = mapped
      ? { connectionId: c.id, name: mapped.name, language: mapped.language }
      : { connectionId: c.id, name: msg.platformTemplateName, status: 'APPROVED' };
    const tpl = await this.prisma.integrationWhatsAppTemplate.findFirst({ where, orderBy: { syncedAt: 'desc' } });
    if (!tpl || tpl.status !== 'APPROVED') return null;
    return tpl;
  }

  /** Sends a template message from the workspace number and records it. */
  async send(c: IntegrationConnection, msg: RoutedWhatsApp, meta: { workspaceId: string; source: string; deliveryId?: string | null }): Promise<RoutedResult> {
    const providerKey = `WORKSPACE_WHATSAPP:${c.id}`;
    const canon = normalizeCanonicalWhatsAppPhone(msg.toPhone);
    const digits = canon?.digits ?? '';
    const fail = async (status: RoutedResult['status'], errorCategory: RoutedResult['errorCategory'], errorCode: string, errorMessage: string, template?: string): Promise<RoutedResult> => {
      await this.logMessage(c, meta, msg.toPhone, template || msg.platformTemplateName, 'FAILED', null, errorCode, errorMessage);
      await this.core.countUsage(c, 'MESSAGE_FAILED', false);
      return { success: false, status, providerKey, providerId: c.id, errorCategory, errorCode, errorMessage };
    };
    if (!canon) return fail('FAILED', 'PROVIDER_REJECTED', 'INVALID_PHONE', 'The recipient has no valid WhatsApp number.');
    // Workspace-level and global opt-outs matched strictly on full canonical E.164/digits (never suffix matching)
    const optedOut = await this.prisma.notificationConsent.findFirst({
      where: {
        channel: 'WHATSAPP',
        status: 'OPTED_OUT',
        scopeKey: { in: ['GLOBAL', meta.workspaceId] },
        user: { deletedAt: null, phoneNumber: { in: [canon.e164, canon.digits] } },
      },
      select: { id: true },
    });
    if (optedOut) return fail('CONFIGURATION_ERROR', 'CONFIG', 'RECIPIENT_OPTED_OUT', 'The recipient opted out of WhatsApp messages.');
    const tpl = await this.resolveTemplate(c, msg);
    if (!tpl) {
      return fail('CONFIGURATION_ERROR', 'CONFIG', 'TEMPLATE_NOT_MAPPED', `No approved template is mapped for ${msg.eventKey || msg.platformTemplateName}. Map one in the WhatsApp settings.`);
    }
    const params = msg.bodyParameters || [];
    if (params.length < tpl.bodyParamCount) {
      return fail('CONFIGURATION_ERROR', 'CONFIG', 'TEMPLATE_PARAMETER_MISMATCH', `Template ${tpl.name} expects ${tpl.bodyParamCount} values but this notification provides ${params.length}. Map a template with ${params.length} or fewer variables.`, tpl.name);
    }
    const components: any[] = [];
    if (msg.headerParameters?.length && parseJson<any[]>(tpl.componentsJson, []).some((x) => String(x.type).toUpperCase() === 'HEADER')) {
      components.push({ type: 'header', parameters: msg.headerParameters });
    }
    if (tpl.bodyParamCount > 0) components.push({ type: 'body', parameters: params.slice(0, tpl.bodyParamCount) });
    const hasUrlButton = parseJson<any[]>(tpl.componentsJson, []).some((x) => String(x.type).toUpperCase() === 'BUTTONS' && JSON.stringify(x).includes('{{1}}'));
    if (hasUrlButton && msg.buttonParameters?.length) {
      for (const b of msg.buttonParameters) components.push({ type: 'button', sub_type: b.subType || 'url', index: b.index || '0', parameters: b.parameters });
    }
    const rt = this.runtime(c);
    try {
      const body = await this.graph(c, `/${rt.cfg.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'template',
          template: { name: tpl.name, language: { policy: 'deterministic', code: tpl.language }, ...(components.length ? { components } : {}) },
        }),
      });
      const id = body?.messages?.[0]?.id ? String(body.messages[0].id) : undefined;
      await this.logMessage(c, meta, msg.toPhone, tpl.name, 'ACCEPTED', id || null, null, null);
      await this.core.countUsage(c, 'MESSAGE_SENT');
      await this.core.markHealth(c.id, true);
      return { success: true, status: 'ACCEPTED', providerKey, providerId: c.id, providerMessageId: id };
    } catch (err: any) {
      const permanent = err.status === 400 && PERMANENT_META_CODES.has(Number(err.metaCode));
      const auth = err.status === 401 || err.metaCode === 190;
      await this.core.markHealth(c.id, false, err.message, auth ? { status: 'NEEDS_REAUTH' } : {});
      return fail(
        err.timeout ? 'TIMEOUT' : permanent || auth ? 'CONFIGURATION_ERROR' : 'FAILED',
        err.timeout ? 'TIMEOUT' : auth ? 'AUTH' : permanent ? 'PROVIDER_REJECTED' : 'NETWORK',
        err.metaCode ? `META_${err.metaCode}` : `HTTP_${err.status || 0}`,
        err.message,
        tpl.name,
      );
    }
  }

  /**
   * Sends a free-form session text reply pinned strictly to a verified workspace WhatsApp Cloud connection.
   * Never falls back to the platform sender and never sends templates.
   */
  async sendSessionText(
    c: IntegrationConnection,
    params: {
      toPhone: string;
      text: string;
      workspaceId: string;
      previewUrl?: boolean;
      maxLength?: number;
      /** A ready Meta `interactive` object, sent instead of the text. */
      interactive?: Record<string, unknown>;
      contextMessageId?: string;
    },
  ): Promise<RoutedResult> {
    const providerKey = `WORKSPACE_WHATSAPP:${c.id}`;
    const meta = { workspaceId: params.workspaceId, source: 'ASSISTANT' };
    const fail = async (
      status: RoutedResult['status'],
      errorCategory: RoutedResult['errorCategory'],
      errorCode: string,
      errorMessage: string,
    ): Promise<RoutedResult> => {
      await this.logMessage(c, meta, params.toPhone, 'session_text', 'FAILED', null, errorCode, errorMessage);
      await this.core.countUsage(c, 'MESSAGE_FAILED', false);
      return { success: false, status, providerKey, providerId: c.id, errorCategory, errorCode, errorMessage };
    };

    if (
      c.providerKey !== 'WHATSAPP_CLOUD' ||
      c.scope !== 'WORKSPACE' ||
      c.workspaceId !== params.workspaceId ||
      !c.isEnabled ||
      c.status !== 'CONNECTED'
    ) {
      return fail(
        'CONFIGURATION_ERROR',
        'CONFIG',
        'CONNECTION_UNAVAILABLE',
        'Workspace WhatsApp connection is disabled, disconnected, or does not belong to this workspace.',
      );
    }

    const digits = String(params.toPhone || '').replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      return fail('FAILED', 'PROVIDER_REJECTED', 'INVALID_PHONE', 'The recipient has no valid WhatsApp number.');
    }

    const maxLength = Math.min(4096, Math.max(1, params.maxLength ?? 4096));
    const bodyText = typeof params.text === 'string' ? params.text.trim() : '';
    if (!bodyText) {
      return fail('FAILED', 'PROVIDER_REJECTED', 'EMPTY_TEXT', 'Reply text must be non-empty.');
    }
    if (bodyText.length > maxLength) {
      return fail('FAILED', 'PROVIDER_REJECTED', 'TEXT_TOO_LONG', `Reply text exceeds ${maxLength} characters.`);
    }

    const optedOut = await this.prisma.notificationConsent.findFirst({
      where: {
        channel: 'WHATSAPP',
        status: 'OPTED_OUT',
        scopeKey: { in: ['GLOBAL', params.workspaceId] },
        user: { phoneNumber: { in: [`+${digits}`, digits] } },
      },
      select: { id: true },
    });
    if (optedOut) {
      return fail('CONFIGURATION_ERROR', 'CONFIG', 'RECIPIENT_OPTED_OUT', 'The recipient opted out of WhatsApp messages.');
    }

    const rt = this.runtime(c);
    if (!rt.cfg.phoneNumberId) {
      return fail('CONFIGURATION_ERROR', 'CONFIG', 'PHONE_NUMBER_ID_MISSING', 'Workspace WhatsApp phoneNumberId is missing.');
    }

    try {
      const body = await this.graph(c, `/${rt.cfg.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          ...(params.interactive
            ? { type: 'interactive', interactive: params.interactive }
            : { type: 'text', text: { preview_url: Boolean(params.previewUrl), body: bodyText } }),
          ...(params.contextMessageId ? { context: { message_id: params.contextMessageId } } : {}),
        }),
      });
      const id = body?.messages?.[0]?.id ? String(body.messages[0].id) : undefined;
      await this.logMessage(c, meta, params.toPhone, 'session_text', 'ACCEPTED', id || null, null, null);
      await this.core.countUsage(c, 'MESSAGE_SENT');
      await this.core.markHealth(c.id, true);
      return { success: true, status: 'ACCEPTED', providerKey, providerId: c.id, providerMessageId: id };
    } catch (err: any) {
      const permanent = err.status === 400 && PERMANENT_META_CODES.has(Number(err.metaCode));
      const auth = err.status === 401 || err.metaCode === 190;
      await this.core.markHealth(c.id, false, err.message, auth ? { status: 'NEEDS_REAUTH' } : {});
      return fail(
        err.timeout ? 'TIMEOUT' : permanent || auth ? 'CONFIGURATION_ERROR' : 'FAILED',
        err.timeout ? 'TIMEOUT' : auth ? 'AUTH' : permanent ? 'PROVIDER_REJECTED' : 'NETWORK',
        err.metaCode ? `META_${err.metaCode}` : `HTTP_${err.status || 0}`,
        err.message,
      );
    }
  }

  private async logMessage(c: IntegrationConnection, meta: { workspaceId: string; source: string; deliveryId?: string | null }, phone: string, template: string, status: string, providerMessageId: string | null, errorCode: string | null, errorMessage: string | null) {
    await this.prisma.integrationMessageLog
      .create({
        data: {
          connectionId: c.id,
          workspaceId: meta.workspaceId,
          channel: 'WHATSAPP',
          route: 'WORKSPACE',
          source: meta.source,
          deliveryId: meta.deliveryId || null,
          recipientMasked: maskPhone(phone),
          templateName: template,
          status,
          providerMessageId,
          errorCode,
          errorMessage: errorMessage ? errorMessage.slice(0, 500) : null,
        },
      })
      .catch(() => undefined);
  }

  // ---- webhook -------------------------------------------------------------------------------------------------

  async verifyWebhook(connectionId: string, mode?: string, token?: string, challenge?: string): Promise<string> {
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.providerKey !== 'WHATSAPP_CLOUD' || c.status === 'DISCONNECTED') throw new NotFoundException();
    const creds = this.core.open(c);
    const expected = creds.webhookVerifyToken || '';
    const ok = mode === 'subscribe' && typeof challenge === 'string' && secretsMatch(token, expected);
    await this.core.log({ connection: c, action: 'WEBHOOK_VERIFY', status: ok ? 'SUCCESS' : 'FAILED', summary: ok ? 'Meta verified the webhook' : 'Webhook verification refused (token mismatch)' });
    if (!ok) throw new ForbiddenException({ code: 'WEBHOOK_VERIFY_FAILED', message: 'Verification token does not match.' });
    return challenge as string;
  }

  async receiveWebhook(connectionId: string, rawBody: Buffer | undefined, signature: string | undefined, payload: any) {
    const c = await this.prisma.integrationConnection.findUnique({ where: { id: connectionId } });
    if (!c || c.providerKey !== 'WHATSAPP_CLOUD' || c.status === 'DISCONNECTED') throw new NotFoundException();
    const creds = this.core.open(c);
    if (!creds.appSecret || !rawBody || typeof signature !== 'string' || !signature.startsWith('sha256=')) {
      await this.core.log({ connection: c, action: 'WEBHOOK', status: 'FAILED', summary: 'Webhook refused: missing signature' });
      throw new ForbiddenException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Missing or invalid signature.' });
    }
    // A 64-character non-hex signature used to decode to a shorter buffer and crash timingSafeEqual (HTTP 500)
    if (!hmacSha256Matches(creds.appSecret, rawBody, signature)) {
      await this.core.log({ connection: c, action: 'WEBHOOK', status: 'FAILED', summary: 'Webhook refused: signature mismatch' });
      throw new ForbiddenException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Missing or invalid signature.' });
    }
    const cfg = parseJson<Record<string, any>>(c.configJson, {});
    // Kept first: if storing fails, Meta sees an error and delivers the whole request again
    await this.inbound?.storeWorkspaceMessages(c, cfg, payload);
    let statuses = 0;
    let consents = 0;
    for (const entry of payload?.entry || []) {
      for (const change of entry?.changes || []) {
        const v = change?.value || {};
        // Events for another number of the same Meta app are ignored
        if (v?.metadata?.phone_number_id && String(v.metadata.phone_number_id) !== String(cfg.phoneNumberId)) continue;
        for (const s of v.statuses || []) {
          statuses += await this.applyStatus(c, s);
        }
        for (const m of v.messages || []) {
          consents += await this.applyInbound(c, m);
        }
      }
    }
    await this.core.log({ connection: c, action: 'WEBHOOK', summary: `Webhook processed: ${statuses} status update(s), ${consents} consent change(s)` });
    return { statuses, consents };
  }

  /** Media lookup (GET /{media-id}) with this connection's own token. The token goes nowhere but the caller. */
  async mediaLookup(c: IntegrationConnection, mediaId: string): Promise<{ meta: any; accessToken: string }> {
    const rt = this.runtime(c);
    const meta = await this.graph(c, `/${mediaId}?phone_number_id=${encodeURIComponent(String(rt.cfg.phoneNumberId || ''))}`, {}, 10_000);
    return { meta, accessToken: rt.creds.accessToken };
  }

  private async applyStatus(c: IntegrationConnection, s: any): Promise<number> {
    const id = s?.id ? String(s.id) : null;
    const st = String(s?.status || '').toLowerCase();
    if (!id || !['sent', 'delivered', 'read', 'failed'].includes(st)) return 0;
    const status = st.toUpperCase();
    const err = s.errors?.[0];
    const logs = await this.prisma.integrationMessageLog.findMany({ where: { connectionId: c.id, providerMessageId: id } });
    for (const log of logs) {
      // Statuses may arrive out of order or twice; a receipt never moves a message backwards
      if (!receiptAdvances(log.status, status)) continue;
      await this.prisma.integrationMessageLog.update({
        where: { id: log.id },
        data: { status, errorCode: err?.code ? `META_${err.code}` : log.errorCode, errorMessage: err?.title || err?.message || log.errorMessage },
      });
    }
    const ts = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
    const data: any =
      status === 'DELIVERED' ? { status: 'DELIVERED', deliveredAt: ts } : status === 'READ' ? { status: 'READ', readAt: ts } : status === 'SENT' ? { status: 'SENT' } : { status: 'FAILED', errorCode: err?.code ? `META_${err.code}` : 'WA_FAILED', errorMessage: (err?.title || 'WhatsApp reported the message as failed').slice(0, 500) };
    await this.prisma.notificationDelivery
      .updateMany({ where: { providerMessageId: id, providerKey: `WORKSPACE_WHATSAPP:${c.id}`, status: { notIn: receiptBlockedFrom(status) } }, data })
      .catch(() => undefined);
    return logs.length ? 1 : 0;
  }

  /** STOP / START replies change WhatsApp consent for this workspace strictly for the resolved canonical member. */
  private async applyInbound(c: IntegrationConnection, m: any): Promise<number> {
    if (!c.workspaceId) return 0;
    const text = String(m?.text?.body || m?.button?.text || '').trim().toUpperCase();
    const optOut = ['STOP', 'UNSUBSCRIBE', 'OPTOUT', 'OPT-OUT'].includes(text);
    const optIn = ['START', 'RESUME', 'OPTIN', 'OPT-IN'].includes(text);
    if (!optOut && !optIn) return 0;

    const resolved = this.waIdentity
      ? await this.waIdentity.resolveConsentTarget(m?.from, {
          workspaceId: c.workspaceId,
          requireVerified: true,
        })
      : await WhatsAppIdentityService.resolveCanonicalUsersForConsent(this.prisma, m?.from, {
          workspaceId: c.workspaceId,
          requireVerified: true,
        });

    if (!resolved.ok) {
      if (resolved.reason === 'AMBIGUOUS_SENDER') {
        this.logger.warn(
          `WhatsApp consent change skipped on workspace ${c.workspaceId}: ambiguous phone association`,
        );
      }
      return 0;
    }

    await this.prisma.notificationConsent.upsert({
      where: {
        userId_scopeKey_channel_category: {
          userId: resolved.userId,
          scopeKey: c.workspaceId,
          channel: 'WHATSAPP',
          category: 'ALL',
        },
      },
      update: {
        status: optOut ? 'OPTED_OUT' : 'OPTED_IN',
        source: 'WEBHOOK_STOP',
        revokedAt: optOut ? new Date() : null,
        consentedAt: optIn ? new Date() : undefined,
      },
      create: {
        userId: resolved.userId,
        scopeKey: c.workspaceId,
        workspaceId: c.workspaceId,
        channel: 'WHATSAPP',
        category: 'ALL',
        status: optOut ? 'OPTED_OUT' : 'OPTED_IN',
        source: 'WEBHOOK_STOP',
        consentedAt: optIn ? new Date() : null,
        revokedAt: optOut ? new Date() : null,
      },
    });
    return 1;
  }
}

/** Delivery receipt order: a later receipt may only move a message forward. FAILED only replaces ACCEPTED or SENT. */
const RECEIPT_RANK: Record<string, number> = { PENDING: -1, PROCESSING: -1, ACCEPTED: 0, SENT: 1, DELIVERED: 2, READ: 3 };
export function receiptAdvances(from: string, to: string): boolean {
  if (from === to) return false;
  if (to === 'FAILED') return (RECEIPT_RANK[from] ?? -1) <= 1;
  if (from === 'FAILED') return false;
  return (RECEIPT_RANK[from] ?? -1) < (RECEIPT_RANK[to] ?? -1);
}
/** Current statuses that a receipt of `to` must not overwrite. */
export function receiptBlockedFrom(to: string): string[] {
  return ['ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED'].filter((from) => !receiptAdvances(from, to));
}
