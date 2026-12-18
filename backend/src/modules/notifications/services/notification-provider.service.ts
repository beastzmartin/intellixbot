import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as dns from 'dns';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { assertPublicDestination } from '../../integrations-hub/core/net-guard';
import { isLocalRuntime } from '../../../config/runtime-mode';
import { maskSecret, sanitizeIntegrationError } from '../../integrations/integration-crypto.util';
import { NotificationAuditService } from './notification-audit.service';
import { PushTransportService } from './push-transport.service';
import { SmtpConnectionConfig, SmtpMailMessage, SmtpSendResult, SmtpTransportService } from './smtp-transport.service';
import { RouteMeta, channelRouterRegistry } from '../../integrations-hub/core/channel-router.registry';

/** Optional workspace context: lets a workspace's own SMTP server or WhatsApp number carry the message. */
export interface WorkspaceRouting {
  workspaceId?: string | null;
  source?: RouteMeta['source'];
  deliveryId?: string | null;
  eventKey?: string | null;
}

export interface ProviderActor {
  userId?: string;
  label?: string;
  ipAddress?: string;
}

@Injectable()
export class NotificationProviderService implements OnModuleInit {
  private readonly logger = new Logger(NotificationProviderService.name);
  private readonly aadPrefix = 'notification-provider:';

  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly smtpTransport: SmtpTransportService,
    private readonly pushTransport: PushTransportService,
    private readonly audit: NotificationAuditService,
    private readonly config: ConfigService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService,
  ) { }

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureDefaultProviders();
    } catch (err) {
      this.logger.warn(`Deferred notification provider seeding: ${(err as Error).message}`);
    }
  }

  private seal(key: string, creds: Record<string, string>): string | null {
    const clean = Object.fromEntries(
      Object.entries(creds).filter(([, v]) => typeof v === 'string' && v.trim().length > 0),
    );
    if (Object.keys(clean).length === 0) return null;
    return this.secretBox.seal(JSON.stringify(clean), `${this.aadPrefix}${key}`);
  }

  private open(key: string, sealed?: string | null): Record<string, string> {
    if (!sealed) return {};
    try {
      return JSON.parse(this.secretBox.open(sealed, `${this.aadPrefix}${key}`));
    } catch {
      return {};
    }
  }

  private hintsOf(creds: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds)) {
      if (v?.trim()) out[k] = maskSecret(v);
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

  async ensureDefaultProviders(): Promise<void> {
    if (this.devStore?.isDevModeActive()) return;

    const existing = await this.prisma.notificationProvider.findMany({ select: { key: true } });
    const keys = new Set(existing.map((p) => p.key));

    const envToken = this.config.get<string>('intellix.accessToken', '') || '';
    const envApiUrl = this.config.get<string>('intellix.apiUrl', 'https://crmapi.intellixapi.com/api/meta');
    const envApiVersion = this.config.get<string>('intellix.apiVersion', 'v19.0');
    const envPhoneId = this.config.get<string>('intellix.phoneNumberId', '1394502523753822');
    const envWabaId = this.config.get<string>('intellix.wabaId', '1041581705631825');
    const envBusinessId = this.config.get<string>('intellix.businessId', '1490786844110668');
    const envLang = this.config.get<string>('intellix.templateLanguage', 'en');
    const envTimeout = this.config.get<number>('intellix.requestTimeoutMs', 10000);

    const defaults = [
      {
        key: 'SMTP_PRIMARY',
        channel: 'EMAIL',
        providerType: 'SMTP',
        name: 'Primary SMTP Server',
        isEnabled: false,
        isConfigured: false,
        isPrimary: true,
        isFallback: false,
        priorityOrder: 1,
        status: 'DISABLED',
        rateLimitPerMinute: 120,
        dailyLimit: 10000,
        configJson: JSON.stringify({
          host: '',
          port: 587,
          username: '',
          encryptionMode: 'STARTTLS',
          senderEmail: this.config.get<string>('intellix.emailFrom', 'noreply@intellixbot.local'),
          senderName: 'IntellixBot Notifications',
          replyToEmail: '',
          timeoutMs: 10000,
          rejectUnauthorized: true,
        }),
      },
      {
        key: 'WHATSAPP_INTELLIX',
        channel: 'WHATSAPP',
        providerType: 'INTELLIX_WHATSAPP',
        name: 'IntellixAPI WhatsApp Business',
        isEnabled: Boolean(envToken.trim()),
        isConfigured: Boolean(envToken.trim() && envPhoneId),
        isPrimary: true,
        isFallback: false,
        priorityOrder: 1,
        status: envToken.trim() ? 'CONFIGURED' : 'DISABLED',
        rateLimitPerMinute: 60,
        dailyLimit: 5000,
        configJson: JSON.stringify({
          apiBaseUrl: envApiUrl,
          apiVersion: envApiVersion,
          phoneNumberId: envPhoneId,
          wabaId: envWabaId,
          businessId: envBusinessId,
          senderPhoneNumber: '',
          defaultLanguage: envLang,
          timeoutMs: envTimeout,
        }),
        credentialsEncrypted: envToken.trim() ? this.seal('WHATSAPP_INTELLIX', { accessToken: envToken.trim() }) : null,
        credentialHintsJson: JSON.stringify(envToken.trim() ? { accessToken: maskSecret(envToken.trim()) } : {}),
      },
      {
        key: 'WEB_PUSH_VAPID',
        channel: 'WEB_PUSH',
        providerType: 'WEB_PUSH_VAPID',
        name: 'Web Push (VAPID)',
        isEnabled: false,
        isConfigured: false,
        isPrimary: true,
        isFallback: false,
        priorityOrder: 1,
        status: 'DISABLED',
        rateLimitPerMinute: 300,
        dailyLimit: 50000,
        configJson: JSON.stringify({
          subject: 'mailto:support@taskflow.local',
          publicKey: '',
          note: 'Keep Web Push disabled until VAPID keys and client browser push registrations are configured.',
        }),
      },
      {
        key: 'MOBILE_PUSH_FCM',
        channel: 'MOBILE_PUSH',
        providerType: 'FCM',
        name: 'Mobile App Push (FCM / APNs)',
        isEnabled: false,
        isConfigured: false,
        isPrimary: true,
        isFallback: false,
        priorityOrder: 1,
        status: 'DISABLED',
        rateLimitPerMinute: 300,
        dailyLimit: 50000,
        configJson: JSON.stringify({
          providerType: 'FCM',
          credentialMode: 'SERVICE_ACCOUNT',
          environment: 'production',
          projectId: '',
          serviceAccountEmail: '',
          androidChannelId: 'general',
          defaultTtlSeconds: 86400,
          apnsTeamId: '',
          apnsKeyId: '',
          apnsBundleId: '',
          note: 'Mobile push stays disabled until the Firebase project credentials are configured and app builds register devices.',
        }),
      },
    ];

    for (const row of defaults) {
      if (!keys.has(row.key)) {
        await this.prisma.notificationProvider.create({ data: row }).catch(() => null);
      }
    }
  }

  private computeProviderCompleteness(row: any, cfg: Record<string, any>, creds: Record<string, string>) {
    if (row.providerType === 'SMTP') {
      const missing: string[] = [];
      if (!String(cfg.host || '').trim()) missing.push('host');
      if (!Number(cfg.port)) missing.push('port');
      if (!String(cfg.senderEmail || '').trim()) missing.push('senderEmail');
      return { isConfigured: missing.length === 0, missingFields: missing };
    }
    if (row.providerType === 'INTELLIX_WHATSAPP') {
      const missing: string[] = [];
      if (!String(cfg.apiBaseUrl || '').trim()) missing.push('apiBaseUrl');
      if (!String(cfg.apiVersion || '').trim()) missing.push('apiVersion');
      if (!String(cfg.phoneNumberId || '').trim()) missing.push('phoneNumberId');
      if (!String(creds.accessToken || '').trim()) missing.push('accessToken');
      return { isConfigured: missing.length === 0, missingFields: missing };
    }
    if (row.providerType === 'WEB_PUSH_VAPID') {
      const missing: string[] = [];
      if (!String(cfg.subject || '').trim()) missing.push('subject');
      if (!String(cfg.publicKey || '').trim()) missing.push('publicKey');
      if (!String(creds.privateKey || '').trim()) missing.push('privateKey');
      return { isConfigured: missing.length === 0, missingFields: missing };
    }
    if (row.providerType === 'FCM' || row.providerType === 'APNS') {
      const missing: string[] = [];
      if (!String(cfg.projectId || '').trim()) missing.push('projectId');
      if (cfg.credentialMode !== 'ADC_METADATA') {
        if (!String(cfg.serviceAccountEmail || '').trim()) missing.push('serviceAccountEmail');
        if (!String(creds.privateKeyPem || '').trim()) missing.push('privateKeyPem');
      }
      return { isConfigured: missing.length === 0, missingFields: missing };
    }
    return { isConfigured: false, missingFields: ['providerType'] };
  }

  private toSafeProvider(row: any) {
    const config = this.safeJson<Record<string, any>>(row.configJson, {});
    const creds = this.open(row.key, row.credentialsEncrypted);
    const storedHints = this.safeJson<Record<string, string>>(row.credentialHintsJson, {});
    const credentialHints = Object.keys(storedHints).length > 0 ? storedHints : this.hintsOf(creds);
    const completeness = this.computeProviderCompleteness(row, config, creds);
    const hasCredentials: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(credentialHints)) {
      hasCredentials[k] = Boolean(v);
    }

    return {
      id: row.id,
      key: row.key,
      channel: row.channel,
      providerType: row.providerType,
      name: row.name,
      isEnabled: Boolean(row.isEnabled),
      isConfigured: Boolean(row.isConfigured || completeness.isConfigured),
      isPrimary: Boolean(row.isPrimary),
      isFallback: Boolean(row.isFallback),
      priorityOrder: row.priorityOrder,
      status: row.status,
      config,
      credentialHints,
      hasCredentials,
      credentialVersion: row.credentialVersion,
      rateLimitPerMinute: row.rateLimitPerMinute,
      dailyLimit: row.dailyLimit,
      sentTodayCount: row.sentTodayCount,
      sentTodayDate: row.sentTodayDate,
      lastTestedAt: row.lastTestedAt,
      lastConnectedAt: row.lastConnectedAt,
      lastTestStatus: row.lastTestStatus,
      lastError: row.lastError,
      lastFailureAt: row.lastFailureAt,
      consecutiveFailures: row.consecutiveFailures,
      missingFields: completeness.missingFields,
      updatedAt: row.updatedAt,
      createdAt: row.createdAt,
    };
  }

  async listProviders(channel?: string) {
    await this.ensureDefaultProviders();
    const rows = await this.prisma.notificationProvider.findMany({
      where: channel ? { channel } : undefined,
      orderBy: [{ channel: 'asc' }, { isPrimary: 'desc' }, { priorityOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.toSafeProvider(r));
  }

  async getProvider(keyOrId: string) {
    await this.ensureDefaultProviders();
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row) {
      throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Notification provider not found.' });
    }
    return this.toSafeProvider(row);
  }

  async createSmtpProvider(
    actor: ProviderActor,
    input: {
      name: string;
      config: Record<string, any>;
      credentials?: Record<string, string | null | undefined>;
      rateLimitPerMinute?: number;
      dailyLimit?: number;
      isEnabled?: boolean;
      isPrimary?: boolean;
      isFallback?: boolean;
      reason?: string;
    },
  ) {
    const slug = `SMTP_${Date.now().toString(36).toUpperCase()}`;
    const credsClean: Record<string, string> = {};
    if (input.credentials) {
      for (const [k, v] of Object.entries(input.credentials)) {
        if (typeof v === 'string' && v.trim()) credsClean[k] = v.trim();
      }
    }
    const rawBrand = await this.platformSettings?.get('branding.appName').catch(() => null);
    const defaultBrand = typeof rawBrand === 'string' && rawBrand.trim() ? rawBrand.trim() : 'IntellixBot';
    const config = {
      host: String(input.config.host || '').trim(),
      port: Number(input.config.port || 587),
      username: String(input.config.username || '').trim(),
      encryptionMode: input.config.encryptionMode || 'STARTTLS',
      senderEmail: String(input.config.senderEmail || '').trim(),
      senderName: String(input.config.senderName || defaultBrand).trim(),
      replyToEmail: String(input.config.replyToEmail || '').trim(),
      timeoutMs: Math.max(2000, Math.min(60000, Number(input.config.timeoutMs || 10000))),
      rejectUnauthorized: input.config.rejectUnauthorized !== false,
    };

    const row = await this.prisma.notificationProvider.create({
      data: {
        key: slug,
        channel: 'EMAIL',
        providerType: 'SMTP',
        name: input.name.trim(),
        isEnabled: Boolean(input.isEnabled),
        isConfigured: Boolean(config.host && config.port && config.senderEmail),
        isPrimary: Boolean(input.isPrimary),
        isFallback: Boolean(input.isFallback),
        priorityOrder: input.isPrimary ? 1 : input.isFallback ? 2 : 10,
        status: input.isEnabled ? 'CONFIGURED' : 'DISABLED',
        configJson: JSON.stringify(config),
        credentialsEncrypted: this.seal(slug, credsClean),
        credentialHintsJson: JSON.stringify(this.hintsOf(credsClean)),
        rateLimitPerMinute: Math.max(1, Number(input.rateLimitPerMinute || 120)),
        dailyLimit: Math.max(1, Number(input.dailyLimit || 10000)),
        createdBy: actor.userId,
        updatedBy: actor.userId,
      },
    });

    if (row.isPrimary) {
      await this.setPrimaryOrFallback(row.id, 'PRIMARY', actor, 'Initial primary selection');
    } else if (row.isFallback) {
      await this.setPrimaryOrFallback(row.id, 'FALLBACK', actor, 'Initial fallback selection');
    }

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'PROVIDER_CREATED',
      targetType: 'notification_provider',
      targetId: row.key,
      after: { name: row.name, channel: row.channel, config },
      reason: input.reason || 'Created SMTP provider',
      ipAddress: actor.ipAddress,
    });

    return this.getProvider(row.id);
  }

  async updateProvider(
    keyOrId: string,
    actor: ProviderActor,
    input: {
      name?: string;
      isEnabled?: boolean;
      isPrimary?: boolean;
      isFallback?: boolean;
      rateLimitPerMinute?: number;
      dailyLimit?: number;
      config?: Record<string, any>;
      credentials?: Record<string, string | null | undefined>;
      rotateCredentials?: boolean;
      reason?: string;
    },
  ) {
    await this.ensureDefaultProviders();
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row) {
      throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Notification provider not found.' });
    }

    const prevConfig = this.safeJson<Record<string, any>>(row.configJson, {});
    const mergedConfig = { ...prevConfig, ...(input.config || {}) };

    if (row.providerType === 'SMTP') {
      if (mergedConfig.port !== undefined) mergedConfig.port = Number(mergedConfig.port || 587);
      if (mergedConfig.timeoutMs !== undefined) {
        mergedConfig.timeoutMs = Math.max(2000, Math.min(60000, Number(mergedConfig.timeoutMs || 10000)));
      }
      if (mergedConfig.encryptionMode && !['SSL_TLS', 'STARTTLS', 'NONE'].includes(mergedConfig.encryptionMode)) {
        throw new BadRequestException({ code: 'INVALID_ENCRYPTION_MODE', message: 'Encryption mode must be SSL_TLS, STARTTLS, or NONE.' });
      }
    }

    if (row.providerType === 'INTELLIX_WHATSAPP') {
      if (mergedConfig.apiBaseUrl) {
        try {
          const parsed = new URL(String(mergedConfig.apiBaseUrl).trim());
          if (!isLocalRuntime()) {
            if (parsed.protocol !== 'https:') {
              throw new Error('WhatsApp API base URL must use HTTPS outside local development.');
            }
            await assertPublicDestination(parsed.toString());
          }
          mergedConfig.apiBaseUrl = parsed.toString().replace(/\/+$/, '');
        } catch (err: any) {
          throw new BadRequestException({ code: 'INVALID_API_URL', message: err?.message || 'Invalid WhatsApp API Base URL.' });
        }
      }
      if (mergedConfig.timeoutMs !== undefined) {
        mergedConfig.timeoutMs = Math.max(2000, Math.min(60000, Number(mergedConfig.timeoutMs || 10000)));
      }
    }

    if (row.providerType === 'FCM') {
      if (mergedConfig.credentialMode && !['SERVICE_ACCOUNT', 'ADC_METADATA'].includes(mergedConfig.credentialMode)) {
        throw new BadRequestException({ code: 'INVALID_CREDENTIAL_MODE', message: 'Credential mode must be SERVICE_ACCOUNT or ADC_METADATA.' });
      }
      if (mergedConfig.environment && !['development', 'staging', 'production'].includes(mergedConfig.environment)) {
        throw new BadRequestException({ code: 'INVALID_ENVIRONMENT', message: 'Environment must be development, staging or production.' });
      }
      if (mergedConfig.projectId !== undefined) {
        const pid = String(mergedConfig.projectId || '').trim();
        if (pid && !/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(pid)) {
          throw new BadRequestException({ code: 'INVALID_PROJECT_ID', message: 'That does not look like a Firebase project ID.' });
        }
        mergedConfig.projectId = pid;
      }
      if (mergedConfig.defaultTtlSeconds !== undefined) {
        mergedConfig.defaultTtlSeconds = Math.max(0, Math.min(2_419_200, Number(mergedConfig.defaultTtlSeconds) || 86400));
      }
      if (mergedConfig.androidChannelId !== undefined) {
        const ch = String(mergedConfig.androidChannelId || '').trim();
        mergedConfig.androidChannelId = /^[A-Za-z0-9_.-]{1,64}$/.test(ch) ? ch : 'general';
      }
    }

    const existingCreds = this.open(row.key, row.credentialsEncrypted);
    const updatedCreds = { ...existingCreds };
    let credentialsChanged = Boolean(input.rotateCredentials);

    // A pasted Firebase service account key file is split into its parts; the
    // file itself is never stored and the private key never leaves the server.
    if (row.providerType === 'FCM' && typeof input.credentials?.serviceAccountJson === 'string' && input.credentials.serviceAccountJson.trim()) {
      const parsed = parseFirebaseServiceAccount(input.credentials.serviceAccountJson);
      if (mergedConfig.projectId && mergedConfig.projectId !== parsed.projectId) {
        throw new BadRequestException({
          code: 'SERVICE_ACCOUNT_PROJECT_MISMATCH',
          message: `The key belongs to project ${parsed.projectId}, but the provider is set to ${mergedConfig.projectId}.`,
        });
      }
      mergedConfig.projectId = parsed.projectId;
      mergedConfig.serviceAccountEmail = parsed.clientEmail;
      mergedConfig.credentialMode = 'SERVICE_ACCOUNT';
      updatedCreds.privateKeyPem = parsed.privateKeyPem;
      credentialsChanged = true;
      delete (input.credentials as Record<string, unknown>).serviceAccountJson;
    }
    if (row.providerType === 'FCM' && typeof input.credentials?.privateKeyPem === 'string' && input.credentials.privateKeyPem.trim()) {
      if (!/-----BEGIN (RSA )?PRIVATE KEY-----/.test(input.credentials.privateKeyPem)) {
        throw new BadRequestException({ code: 'INVALID_PRIVATE_KEY', message: 'The private key must be a PEM private key.' });
      }
      // Keys copied out of a JSON file often keep literal backslash-n sequences.
      input.credentials.privateKeyPem = input.credentials.privateKeyPem.replace(/\\n/g, '\n');
    }

    if (input.credentials) {
      for (const [k, v] of Object.entries(input.credentials)) {
        if (v === undefined) continue;
        if (v === null) {
          delete updatedCreds[k];
          credentialsChanged = true;
          continue;
        }
        if (typeof v === 'string' && v.trim().length > 0) {
          updatedCreds[k] = v.trim();
          credentialsChanged = true;
        }
      }
    }

    const completeness = this.computeProviderCompleteness(row, mergedConfig, updatedCreds);
    const nextEnabled = input.isEnabled !== undefined ? Boolean(input.isEnabled) : row.isEnabled;

    if (nextEnabled && !completeness.isConfigured) {
      throw new BadRequestException({
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `Cannot enable ${row.name} until required fields are filled: ${completeness.missingFields.join(', ')}.`,
      });
    }

    // Keep push channels disabled when not configured or when mobile app registrations aren't ready unless explicit config saved
    const nextStatus = !nextEnabled
      ? 'DISABLED'
      : completeness.isConfigured
        ? row.status === 'CONNECTED' && !credentialsChanged
          ? 'CONNECTED'
          : 'CONFIGURED'
        : 'DISABLED';

    const nextVersion = credentialsChanged ? row.credentialVersion + 1 : row.credentialVersion;
    const saved = await this.prisma.notificationProvider.update({
      where: { id: row.id },
      data: {
        name: input.name?.trim() || row.name,
        isEnabled: nextEnabled,
        isConfigured: completeness.isConfigured,
        status: nextStatus,
        rateLimitPerMinute:
          input.rateLimitPerMinute !== undefined
            ? Math.max(1, Number(input.rateLimitPerMinute))
            : row.rateLimitPerMinute,
        dailyLimit:
          input.dailyLimit !== undefined ? Math.max(1, Number(input.dailyLimit)) : row.dailyLimit,
        configJson: JSON.stringify(mergedConfig),
        credentialsEncrypted: this.seal(row.key, updatedCreds),
        credentialHintsJson: JSON.stringify(this.hintsOf(updatedCreds)),
        credentialVersion: nextVersion,
        lastError: credentialsChanged ? null : row.lastError,
        updatedBy: actor.userId,
      },
    });

    if (input.isPrimary) {
      await this.setPrimaryOrFallback(saved.id, 'PRIMARY', actor, input.reason);
    } else if (input.isFallback) {
      await this.setPrimaryOrFallback(saved.id, 'FALLBACK', actor, input.reason);
    }

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: credentialsChanged ? 'PROVIDER_CREDENTIALS_ROTATED' : 'PROVIDER_UPDATED',
      targetType: 'notification_provider',
      targetId: saved.key,
      before: { name: row.name, isEnabled: row.isEnabled, config: prevConfig },
      after: { name: saved.name, isEnabled: saved.isEnabled, config: mergedConfig, credentialVersion: nextVersion },
      reason: input.reason || 'Updated notification provider configuration',
      ipAddress: actor.ipAddress,
    });

    return this.getProvider(saved.id);
  }

  async setPrimaryOrFallback(
    keyOrId: string,
    role: 'PRIMARY' | 'FALLBACK',
    actor: ProviderActor,
    reason?: string,
  ) {
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row) throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Provider not found.' });

    if (role === 'PRIMARY') {
      await this.prisma.notificationProvider.updateMany({
        where: { channel: row.channel, id: { not: row.id } },
        data: { isPrimary: false },
      });
      await this.prisma.notificationProvider.update({
        where: { id: row.id },
        data: { isPrimary: true, isFallback: false, priorityOrder: 1, updatedBy: actor.userId },
      });
    } else {
      await this.prisma.notificationProvider.updateMany({
        where: { channel: row.channel, id: { not: row.id } },
        data: { isFallback: false },
      });
      await this.prisma.notificationProvider.update({
        where: { id: row.id },
        data: { isFallback: true, isPrimary: false, priorityOrder: 2, updatedBy: actor.userId },
      });
    }

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: role === 'PRIMARY' ? 'PROVIDER_SET_PRIMARY' : 'PROVIDER_SET_FALLBACK',
      targetType: 'notification_provider',
      targetId: row.key,
      reason: reason || `Set provider as ${role.toLowerCase()}`,
      ipAddress: actor.ipAddress,
    });

    return this.getProvider(row.id);
  }

  async toggleProvider(keyOrId: string, enabled: boolean, actor: ProviderActor, reason?: string) {
    return this.updateProvider(keyOrId, actor, {
      isEnabled: enabled,
      reason: reason || (enabled ? 'Enabled provider' : 'Disabled provider'),
    });
  }

  async deleteProvider(keyOrId: string, actor: ProviderActor, reason?: string) {
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row) throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Provider not found.' });
    if (['SMTP_PRIMARY', 'WHATSAPP_INTELLIX', 'WEB_PUSH_VAPID', 'MOBILE_PUSH_FCM'].includes(row.key)) {
      throw new ConflictException({
        code: 'SYSTEM_PROVIDER_PROTECTED',
        message: 'Built-in provider slots cannot be deleted; disable them instead.',
      });
    }
    await this.prisma.notificationProvider.delete({ where: { id: row.id } });
    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'PROVIDER_DELETED',
      targetType: 'notification_provider',
      targetId: row.key,
      reason: reason || 'Deleted custom SMTP provider',
      ipAddress: actor.ipAddress,
    });
    return { deleted: true, key: row.key };
  }

  async generateAndSaveVapidKeys(actor: ProviderActor) {
    const keys = this.pushTransport.generateVapidKeys();
    return this.updateProvider('WEB_PUSH_VAPID', actor, {
      config: { publicKey: keys.publicKey },
      credentials: { privateKey: keys.privateKey },
      rotateCredentials: true,
      reason: 'Generated new VAPID ECDSA P-256 keypair',
    });
  }

  private buildSmtpConfig(row: any): SmtpConnectionConfig {
    const cfg = this.safeJson<Record<string, any>>(row.configJson, {});
    const creds = this.open(row.key, row.credentialsEncrypted);
    return {
      host: String(cfg.host || '').trim(),
      port: Number(cfg.port || 587),
      username: String(cfg.username || '').trim() || undefined,
      password: creds.password || undefined,
      encryptionMode: (cfg.encryptionMode || 'STARTTLS') as SmtpConnectionConfig['encryptionMode'],
      senderEmail: String(cfg.senderEmail || '').trim(),
      senderName: String(cfg.senderName || '').trim() || undefined,
      replyToEmail: String(cfg.replyToEmail || '').trim() || undefined,
      timeoutMs: Number(cfg.timeoutMs || 10000),
      rejectUnauthorized: cfg.rejectUnauthorized !== false,
    };
  }

  async testConnection(keyOrId: string, actor: ProviderActor) {
    await this.ensureDefaultProviders();
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row) throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Provider not found.' });

    const now = new Date();
    if (row.providerType === 'SMTP') {
      const smtpCfg = this.buildSmtpConfig(row);
      const res = await this.smtpTransport.testConnection(smtpCfg);
      await this.prisma.notificationProvider.update({
        where: { id: row.id },
        data: {
          lastTestedAt: now,
          lastTestStatus: res.ok ? 'SUCCESS' : 'FAILED',
          status: res.ok ? (row.isEnabled ? 'CONNECTED' : 'CONFIGURED') : 'FAILED',
          lastConnectedAt: res.ok ? now : row.lastConnectedAt,
          lastError: res.ok ? null : res.message,
          lastFailureAt: res.ok ? row.lastFailureAt : now,
        },
      });
      await this.audit.record({
        scope: 'PLATFORM',
        actorUserId: actor.userId,
        actorLabel: actor.label,
        action: 'PROVIDER_CONNECTION_TESTED',
        targetType: 'notification_provider',
        targetId: row.key,
        after: { ok: res.ok, latencyMs: res.latencyMs, errorCategory: res.errorCategory },
        reason: 'Tested SMTP connection',
        ipAddress: actor.ipAddress,
      });
      return res;
    }

    if (row.providerType === 'INTELLIX_WHATSAPP') {
      const cfg = this.safeJson<Record<string, any>>(row.configJson, {});
      const creds = this.open(row.key, row.credentialsEncrypted);
      const token = creds.accessToken || this.config.get<string>('intellix.accessToken', '');
      if (!token || !cfg.apiBaseUrl || !cfg.phoneNumberId) {
        return { ok: false, message: 'WhatsApp API base URL, Phone Number ID, and Bearer token are required.' };
      }
      const url = `${String(cfg.apiBaseUrl).replace(/\/+$/, '')}/${cfg.apiVersion || 'v19.0'}/${cfg.phoneNumberId}`;
      const started = Date.now();
      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(Number(cfg.timeoutMs || 10000)),
        });
        const body = await response.json().catch(() => null);
        const ok = response.ok;
        const message = ok
          ? `Connected to IntellixAPI (${body?.verified_name || body?.display_phone_number || cfg.phoneNumberId}).`
          : `Provider rejected request (HTTP ${response.status}): ${body?.error?.message || response.statusText}`;

        await this.prisma.notificationProvider.update({
          where: { id: row.id },
          data: {
            lastTestedAt: now,
            lastTestStatus: ok ? 'SUCCESS' : 'FAILED',
            status: ok ? (row.isEnabled ? 'CONNECTED' : 'CONFIGURED') : 'FAILED',
            lastConnectedAt: ok ? now : row.lastConnectedAt,
            lastError: ok ? null : sanitizeIntegrationError(message, [token]),
            lastFailureAt: ok ? row.lastFailureAt : now,
          },
        });
        await this.audit.record({
          scope: 'PLATFORM',
          actorUserId: actor.userId,
          actorLabel: actor.label,
          action: 'PROVIDER_CONNECTION_TESTED',
          targetType: 'notification_provider',
          targetId: row.key,
          after: { ok, latencyMs: Date.now() - started },
          reason: 'Tested WhatsApp IntellixAPI connection',
          ipAddress: actor.ipAddress,
        });
        return { ok, message, details: ok ? body : undefined, latencyMs: Date.now() - started };
      } catch (err: any) {
        const msg = sanitizeIntegrationError(err, [token]);
        await this.prisma.notificationProvider.update({
          where: { id: row.id },
          data: {
            lastTestedAt: now,
            lastTestStatus: 'FAILED',
            status: 'FAILED',
            lastError: msg,
            lastFailureAt: now,
          },
        });
        return { ok: false, message: msg, latencyMs: Date.now() - started };
      }
    }

    if (row.providerType === 'FCM') {
      const runtime = await this.getActiveMobilePushRuntimeConfig();
      const comp = this.computeProviderCompleteness(row, this.safeJson<Record<string, any>>(row.configJson, {}), this.open(row.key, row.credentialsEncrypted));
      const activeDeviceTokens = await this.prisma.notificationDeviceToken.count({
        where: { status: 'ACTIVE', platform: { in: ['ANDROID', 'IOS'] } },
      });
      if (!comp.isConfigured) {
        return { ok: false, message: `Provider missing credentials: ${comp.missingFields.join(', ')}.`, activeDeviceTokens };
      }
      const res = await this.pushTransport.verifyFcmCredentials(runtime);
      await this.prisma.notificationProvider.update({
        where: { id: row.id },
        data: {
          lastTestedAt: now,
          lastTestStatus: res.ok ? 'SUCCESS' : 'FAILED',
          status: res.ok ? (row.isEnabled ? 'CONNECTED' : 'CONFIGURED') : 'FAILED',
          lastConnectedAt: res.ok ? now : row.lastConnectedAt,
          lastError: res.ok ? null : sanitizeIntegrationError(res.message, [runtime.privateKeyPem]),
          lastFailureAt: res.ok ? row.lastFailureAt : now,
        },
      });
      await this.audit.record({
        scope: 'PLATFORM',
        actorUserId: actor.userId,
        actorLabel: actor.label,
        action: 'PROVIDER_CONNECTION_TESTED',
        targetType: 'notification_provider',
        targetId: row.key,
        after: { ok: res.ok, latencyMs: res.latencyMs },
        reason: 'Verified Firebase Cloud Messaging credentials',
        ipAddress: actor.ipAddress,
      });
      return { ok: res.ok, message: res.message, latencyMs: res.latencyMs, activeDeviceTokens };
    }

    if (row.providerType === 'WEB_PUSH_VAPID' || row.providerType === 'APNS') {
      const cfg = this.safeJson<Record<string, any>>(row.configJson, {});
      const creds = this.open(row.key, row.credentialsEncrypted);
      const comp = this.computeProviderCompleteness(row, cfg, creds);
      const tokenCount = await this.prisma.notificationDeviceToken.count({
        where: {
          status: 'ACTIVE',
          platform: row.providerType === 'WEB_PUSH_VAPID' ? 'WEB' : { in: ['ANDROID', 'IOS'] },
        },
      });
      return {
        ok: comp.isConfigured && tokenCount > 0,
        message: !comp.isConfigured
          ? `Provider missing credentials: ${comp.missingFields.join(', ')}.`
          : tokenCount === 0
            ? 'Provider credentials saved, but zero active client device registrations exist yet.'
            : `Provider configured with ${tokenCount} active device token(s).`,
        activeDeviceTokens: tokenCount,
      };
    }

    return { ok: false, message: 'Unsupported provider type.' };
  }

  async verifySmtpSender(keyOrId: string) {
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row || row.providerType !== 'SMTP') {
      throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'SMTP provider not found.' });
    }
    const cfg = this.buildSmtpConfig(row);
    const domain = cfg.senderEmail.split('@')[1];
    if (!domain) {
      return { ok: false, domain: null, message: 'Sender email address does not contain a valid domain.' };
    }

    const [mx, txt] = await Promise.all([
      dns.promises.resolveMx(domain).catch(() => []),
      dns.promises.resolveTxt(domain).catch(() => []),
    ]);
    const spfRecord = txt.map((parts) => parts.join('')).find((s) => s.toLowerCase().includes('v=spf1')) || null;

    return {
      ok: mx.length > 0,
      domain,
      senderEmail: cfg.senderEmail,
      mxRecords: mx.map((m) => ({ exchange: m.exchange, priority: m.priority })),
      spfPresent: Boolean(spfRecord),
      spfRecord,
      message:
        mx.length > 0
          ? `Domain ${domain} has ${mx.length} MX record(s)${spfRecord ? ' and SPF configured' : ' (no SPF TXT record found)'}.`
          : `No MX records resolved for ${domain}; verify sender domain DNS.`,
    };
  }

  async sendTestEmail(keyOrId: string, toEmail: string, actor: ProviderActor) {
    const row = await this.prisma.notificationProvider.findFirst({
      where: { OR: [{ key: keyOrId }, { id: keyOrId }] },
    });
    if (!row || row.providerType !== 'SMTP') {
      throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'SMTP provider not found.' });
    }
    const cfg = this.buildSmtpConfig(row);
    const result = await this.smtpTransport.sendEmail(cfg, {
      to: toEmail,
      subject: `SMTP Configuration Test — ${row.name}`,
      text: `This is a test notification email sent via ${row.name} (${cfg.host}:${cfg.port}) at ${new Date().toISOString()}.`,
      html: `<div style="font-family:Inter,Arial,sans-serif;padding:24px;border:1px solid #e5e7eb;border-radius:12px;max-width:540px;"><h2 style="margin:0 0 8px;">SMTP Test Succeeded</h2><p style="color:#4b5563;font-size:14px;">This test email was accepted by <strong>${cfg.host}:${cfg.port}</strong> (${cfg.encryptionMode}) using provider <strong>${row.name}</strong>.</p><p style="color:#6b7280;font-size:12px;">Sent at ${new Date().toISOString()}</p></div>`,
    });

    await this.prisma.notificationProvider.update({
      where: { id: row.id },
      data: {
        lastTestedAt: new Date(),
        lastTestStatus: result.success ? 'SUCCESS' : 'FAILED',
        status: result.success ? (row.isEnabled ? 'CONNECTED' : 'CONFIGURED') : 'FAILED',
        lastConnectedAt: result.success ? new Date() : row.lastConnectedAt,
        lastError: result.success ? null : result.errorMessage || 'Test send failed',
        lastFailureAt: result.success ? row.lastFailureAt : new Date(),
      },
    });

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'SMTP_TEST_EMAIL_SENT',
      targetType: 'notification_provider',
      targetId: row.key,
      after: { success: result.success, status: result.status, smtpResponseCode: result.smtpResponseCode },
      reason: `Sent SMTP test email to ${maskSecret(toEmail)}`,
      ipAddress: actor.ipAddress,
    });

    return result;
  }

  /**
   * Sends email through active primary SMTP (with automatic failover to secondary fallback SMTP).
   * Returns provider acceptance status without claiming inbox delivery confirmation.
   */
  async sendEmailViaConfiguredProviders(
    mail: SmtpMailMessage & { preferredProviderId?: string } & WorkspaceRouting & { allowPlatform?: boolean },
  ): Promise<SmtpSendResult & { providerId?: string; providerKey?: string; usedWorkspaceChannel?: boolean }> {
    const { workspaceId, source, deliveryId, eventKey: _eventKey, allowPlatform, ...message } = mail;
    const router = channelRouterRegistry.router;
    const noPlatform = {
      success: false,
      status: 'CONFIGURATION_ERROR' as const,
      errorCategory: 'CONFIG' as const,
      errorMessage: 'PLATFORM_CHARGE_NOT_AUTHORIZED: this delivery may only use the workspace\'s own email account.',
      usedWorkspaceChannel: false,
    };
    if (allowPlatform === false && (!workspaceId || !router)) return noPlatform as never;
    if (!workspaceId || !router) {
      const res = await this.sendEmailViaPlatformProviders(message);
      return { ...res, usedWorkspaceChannel: false };
    }
    const meta: RouteMeta = { workspaceId, source: source || 'OTHER', deliveryId };
    const routed = await router.sendEmail(meta, { to: message.to, subject: message.subject, html: message.html, text: message.text, headers: message.headers });
    if (routed.handled && routed.result && (routed.result.success || !routed.allowFallback)) {
      return {
        ...routed.result,
        smtpResponseCode: routed.result.smtpResponseCode,
        usedWorkspaceChannel: true,
      } as SmtpSendResult & { providerId?: string; providerKey?: string; usedWorkspaceChannel?: boolean };
    }
    if (!routed.handled && routed.platformBlocked) {
      return {
        success: false,
        status: routed.retryable ? 'FAILED' : 'CONFIGURATION_ERROR',
        errorCategory: routed.retryable ? 'NETWORK' : 'CONFIG',
        errorMessage: routed.platformBlocked,
        usedWorkspaceChannel: false,
      };
    }
    if (allowPlatform === false) {
      return (routed.handled && routed.result ? { ...routed.result, usedWorkspaceChannel: true } : noPlatform) as never;
    }
    const res = await this.sendEmailViaPlatformProviders(message);
    if (routed.handled) {
      await router.recordPlatformFallback(meta, 'EMAIL', message.to, res.success, { subject: message.subject, error: res.errorMessage, providerMessageId: res.providerMessageId });
    }
    return { ...res, usedWorkspaceChannel: false };
  }

  private async sendEmailViaPlatformProviders(
    mail: SmtpMailMessage & { preferredProviderId?: string },
  ): Promise<SmtpSendResult & { providerId?: string; providerKey?: string }> {
    const providers = await this.prisma.notificationProvider.findMany({
      where: { channel: 'EMAIL', providerType: 'SMTP', isEnabled: true, isConfigured: true },
      orderBy: [{ isPrimary: 'desc' }, { isFallback: 'asc' }, { priorityOrder: 'asc' }],
    });

    if (providers.length === 0) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        errorCategory: 'CONFIG',
        errorMessage: 'No enabled and configured SMTP provider is available.',
      };
    }

    const ordered = mail.preferredProviderId
      ? [
        ...providers.filter((p) => p.id === mail.preferredProviderId || p.key === mail.preferredProviderId),
        ...providers.filter((p) => p.id !== mail.preferredProviderId && p.key !== mail.preferredProviderId),
      ]
      : providers;

    let lastResult: SmtpSendResult | null = null;
    let lastProvider: any = null;

    for (const provider of ordered) {
      const cfg = this.buildSmtpConfig(provider);
      const res = await this.smtpTransport.sendEmail(cfg, mail);
      await this.recordProviderAttemptTelemetry(provider, res.success, res.errorMessage);
      lastResult = res;
      lastProvider = provider;

      if (res.success) {
        return { ...res, providerId: provider.id, providerKey: provider.key };
      }

      // On TIMEOUT (ambiguous delivery state), do NOT blindly failover-resend to avoid duplicate emails
      if (res.status === 'TIMEOUT') {
        return { ...res, providerId: provider.id, providerKey: provider.key };
      }
    }

    return {
      ...(lastResult || {
        success: false,
        status: 'FAILED',
        errorCategory: 'NETWORK',
        errorMessage: 'All SMTP providers failed.',
      }),
      providerId: lastProvider?.id,
      providerKey: lastProvider?.key,
    };
  }

  async getActiveWhatsAppRuntimeConfig(): Promise<{
    providerId?: string;
    providerKey: string;
    isEnabled: boolean;
    isConfigured: boolean;
    apiBaseUrl: string;
    apiVersion: string;
    phoneNumberId: string;
    wabaId: string;
    businessId: string;
    accessToken: string;
    webhookVerifyToken: string;
    webhookSigningSecret: string;
    defaultLanguage: string;
    timeoutMs: number;
    rateLimitPerMinute: number;
    dailyLimit: number;
  }> {
    await this.ensureDefaultProviders().catch(() => null);
    const row = await this.prisma.notificationProvider
      .findUnique({ where: { key: 'WHATSAPP_INTELLIX' } })
      .catch(() => null);
    const cfg = row ? this.safeJson<Record<string, any>>(row.configJson, {}) : {};
    const creds = row ? this.open(row.key, row.credentialsEncrypted) : {};
    const accessToken =
      creds.accessToken || this.config.get<string>('intellix.accessToken', '') || '';

    return {
      providerId: row?.id,
      providerKey: row?.key || 'WHATSAPP_INTELLIX',
      isEnabled: row ? row.isEnabled : Boolean(accessToken.trim()),
      isConfigured: Boolean(
        accessToken.trim() && (cfg.phoneNumberId || this.config.get<string>('intellix.phoneNumberId', '')),
      ),
      apiBaseUrl:
        cfg.apiBaseUrl ||
        this.config.get<string>('intellix.apiUrl', 'https://crmapi.intellixapi.com/api/meta'),
      apiVersion: cfg.apiVersion || this.config.get<string>('intellix.apiVersion', 'v19.0'),
      phoneNumberId:
        cfg.phoneNumberId || this.config.get<string>('intellix.phoneNumberId', '1394502523753822'),
      wabaId: cfg.wabaId || this.config.get<string>('intellix.wabaId', '1041581705631825'),
      businessId:
        cfg.businessId || this.config.get<string>('intellix.businessId', '1490786844110668'),
      accessToken,
      webhookVerifyToken: creds.webhookVerifyToken || process.env.INTELLIX_WEBHOOK_VERIFY_TOKEN || '',
      webhookSigningSecret: creds.webhookSigningSecret || process.env.INTELLIX_WEBHOOK_SIGNING_SECRET || '',
      defaultLanguage:
        cfg.defaultLanguage || this.config.get<string>('intellix.templateLanguage', 'en'),
      timeoutMs: Number(cfg.timeoutMs || this.config.get<number>('intellix.requestTimeoutMs', 10000)),
      rateLimitPerMinute: row?.rateLimitPerMinute || 60,
      dailyLimit: row?.dailyLimit || 5000,
    };
  }

  async sendWhatsAppTemplateViaProvider(params: {
    toPhone: string;
    templateName: string;
    languageCode?: string;
    headerParameters?: Array<{ type: 'text'; text: string }>;
    bodyParameters?: Array<{ type: 'text'; text: string }>;
    buttonParameters?: Array<{ index?: string; subType?: 'url' | 'quick_reply'; parameters: Array<{ type: 'text'; text: string }> }>;
    correlationId?: string;
    allowPlatform?: boolean;
  } & WorkspaceRouting): Promise<{
    success: boolean;
    status: 'ACCEPTED' | 'FAILED' | 'TIMEOUT' | 'CONFIGURATION_ERROR';
    providerMessageId?: string;
    providerId?: string;
    providerKey?: string;
    errorCategory?: 'CONFIG' | 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'RATE_LIMIT' | 'RECIPIENT_INVALID' | 'PROVIDER_REJECTED';
    errorCode?: string;
    errorMessage?: string;
    usedWorkspaceChannel?: boolean;
  }> {
    const { workspaceId, source, deliveryId, eventKey, allowPlatform, ...message } = params;
    const router = channelRouterRegistry.router;
    const noPlatform = {
      success: false,
      status: 'CONFIGURATION_ERROR' as const,
      errorCategory: 'CONFIG' as const,
      errorCode: 'PLATFORM_CHARGE_NOT_AUTHORIZED',
      errorMessage: 'This delivery may only use the workspace\'s own WhatsApp account.',
      usedWorkspaceChannel: false,
    };
    if (allowPlatform === false && (!workspaceId || !router)) return noPlatform;
    if (!workspaceId || !router) {
      const res = await this.sendWhatsAppViaPlatform(message);
      return { ...res, usedWorkspaceChannel: false };
    }
    const meta: RouteMeta = { workspaceId, source: source || 'OTHER', deliveryId };
    const routed = await router.sendWhatsApp(meta, {
      toPhone: message.toPhone,
      eventKey: eventKey || null,
      platformTemplateName: message.templateName,
      languageCode: message.languageCode,
      headerParameters: message.headerParameters,
      bodyParameters: message.bodyParameters,
      buttonParameters: message.buttonParameters,
    });
    if (routed.handled && routed.result && (routed.result.success || !routed.allowFallback)) {
      return { ...routed.result, usedWorkspaceChannel: true };
    }
    if (!routed.handled && routed.platformBlocked) {
      return {
        success: false,
        status: routed.retryable ? 'FAILED' : 'CONFIGURATION_ERROR',
        errorCategory: routed.retryable ? 'NETWORK' : 'CONFIG',
        errorCode: routed.retryable ? 'ROUTING_UNAVAILABLE' : 'WORKSPACE_CHANNEL_REQUIRED',
        errorMessage: routed.platformBlocked,
        usedWorkspaceChannel: false,
      };
    }
    if (allowPlatform === false) {
      return routed.handled && routed.result ? { ...routed.result, usedWorkspaceChannel: true } : noPlatform;
    }
    const res = await this.sendWhatsAppViaPlatform(message);
    if (routed.handled) {
      await router.recordPlatformFallback(meta, 'WHATSAPP', message.toPhone, res.success, { template: message.templateName, error: res.errorMessage, providerMessageId: res.providerMessageId });
    }
    return { ...res, usedWorkspaceChannel: false };
  }

  private async sendWhatsAppViaPlatform(params: {
    toPhone: string;
    templateName: string;
    languageCode?: string;
    headerParameters?: Array<{ type: 'text'; text: string }>;
    bodyParameters?: Array<{ type: 'text'; text: string }>;
    buttonParameters?: Array<{ index?: string; subType?: 'url' | 'quick_reply'; parameters: Array<{ type: 'text'; text: string }> }>;
    correlationId?: string;
  }): Promise<{
    success: boolean;
    status: 'ACCEPTED' | 'FAILED' | 'TIMEOUT' | 'CONFIGURATION_ERROR';
    providerMessageId?: string;
    providerId?: string;
    providerKey?: string;
    errorCategory?: 'CONFIG' | 'AUTH' | 'NETWORK' | 'TIMEOUT' | 'RATE_LIMIT' | 'RECIPIENT_INVALID' | 'PROVIDER_REJECTED';
    errorCode?: string;
    errorMessage?: string;
  }> {
    const rt = await this.getActiveWhatsAppRuntimeConfig();
    if (!rt.isEnabled || !rt.isConfigured || !rt.accessToken.trim()) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        providerId: rt.providerId,
        providerKey: rt.providerKey,
        errorCategory: 'CONFIG',
        errorCode: 'WHATSAPP_NOT_CONFIGURED',
        errorMessage: 'WhatsApp notification channel is disabled or IntellixAPI credentials are missing.',
      };
    }
    if (!params.templateName?.trim()) {
      return {
        success: false,
        status: 'CONFIGURATION_ERROR',
        providerId: rt.providerId,
        providerKey: rt.providerKey,
        errorCategory: 'CONFIG',
        errorCode: 'WHATSAPP_TEMPLATE_MISSING',
        errorMessage: 'An approved WhatsApp template name is required.',
      };
    }

    const digits = params.toPhone.replace(/\D/g, '');
    if (!digits || digits.length < 8) {
      return {
        success: false,
        status: 'FAILED',
        providerId: rt.providerId,
        providerKey: rt.providerKey,
        errorCategory: 'PROVIDER_REJECTED',
        errorCode: 'INVALID_PHONE',
        errorMessage: 'Recipient has no valid normalized WhatsApp phone number.',
      };
    }

    const components: any[] = [];
    if (params.headerParameters?.length) {
      components.push({ type: 'header', parameters: params.headerParameters });
    }
    if (params.bodyParameters?.length) {
      components.push({ type: 'body', parameters: params.bodyParameters });
    }
    if (params.buttonParameters?.length) {
      for (const btn of params.buttonParameters) {
        components.push({
          type: 'button',
          sub_type: btn.subType || 'url',
          index: btn.index || '0',
          parameters: btn.parameters,
        });
      }
    }

    const endpoint = `${rt.apiBaseUrl.replace(/\/+$/, '')}/${rt.apiVersion}/${rt.phoneNumberId}/messages`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), rt.timeoutMs);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rt.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'template',
          template: {
            name: params.templateName.trim(),
            language: {
              policy: 'deterministic',
              code: params.languageCode || rt.defaultLanguage || 'en',
            },
            ...(components.length > 0 ? { components } : {}),
          },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const body = await response.json().catch(() => null);
      if (response.ok) {
        const providerMessageId = body?.messages?.[0]?.id;
        await this.recordProviderAttemptTelemetryByKey(rt.providerKey, true, null);
        return {
          success: true,
          status: 'ACCEPTED',
          providerMessageId,
          providerId: rt.providerId,
          providerKey: rt.providerKey,
        };
      }

      const rawErr = body?.error?.message || response.statusText || `HTTP_${response.status}`;
      const errMsg = sanitizeIntegrationError(rawErr, [rt.accessToken]);
      const isTimeoutHttp = response.status === 408 || response.status === 504;
      const isRateLimit = response.status === 429;
      const isTransient5xx = response.status >= 500 && response.status < 600 && !isTimeoutHttp;
      const isAuth = response.status === 401 || response.status === 403;
      const metaErrCode = body?.error?.code ? String(body.error.code) : '';
      const isRecipientInvalid = ['131026', '131030', '131051'].includes(metaErrCode);
      await this.recordProviderAttemptTelemetryByKey(rt.providerKey, false, errMsg);
      return {
        success: false,
        status: isTimeoutHttp ? 'TIMEOUT' : isAuth ? 'CONFIGURATION_ERROR' : 'FAILED',
        providerId: rt.providerId,
        providerKey: rt.providerKey,
        errorCategory: isTimeoutHttp
          ? 'TIMEOUT'
          : isRateLimit
            ? 'RATE_LIMIT'
            : isTransient5xx
              ? 'NETWORK'
              : isAuth
                ? 'AUTH'
                : isRecipientInvalid
                  ? 'RECIPIENT_INVALID'
                  : 'PROVIDER_REJECTED',
        errorCode: metaErrCode ? `WA_${metaErrCode}` : `HTTP_${response.status}`,
        errorMessage: errMsg,
      };
    } catch (err: any) {
      clearTimeout(timer);
      const isAbort = err?.name === 'AbortError';
      const errMsg = isAbort
        ? `IntellixAPI request timed out after ${rt.timeoutMs}ms`
        : sanitizeIntegrationError(err, [rt.accessToken]);
      await this.recordProviderAttemptTelemetryByKey(rt.providerKey, false, errMsg);
      return {
        success: false,
        status: isAbort ? 'TIMEOUT' : 'FAILED',
        providerId: rt.providerId,
        providerKey: rt.providerKey,
        errorCategory: isAbort ? 'TIMEOUT' : 'NETWORK',
        errorCode: isAbort ? 'PROVIDER_TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: errMsg,
      };
    }
  }

  async syncWhatsAppTemplates(actor: ProviderActor) {
    const rt = await this.getActiveWhatsAppRuntimeConfig();
    if (!rt.accessToken || !rt.wabaId) {
      return {
        supported: false,
        synced: 0,
        message: 'Access token and WABA ID are required to synchronize templates from IntellixAPI.',
        templates: [],
      };
    }

    const url = `${rt.apiBaseUrl.replace(/\/+$/, '')}/${rt.apiVersion}/${rt.wabaId}/message_templates?limit=100`;
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${rt.accessToken}` },
        signal: AbortSignal.timeout(rt.timeoutMs),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(body?.data)) {
        return {
          supported: false,
          synced: 0,
          message:
            body?.error?.message ||
            `Provider returned HTTP ${response.status}; register approved WhatsApp templates manually.`,
          templates: [],
        };
      }

      const templates = body.data.map((t: any) => ({
        name: t.name,
        language: t.language || 'en',
        category: t.category || 'UTILITY',
        status: t.status || 'APPROVED',
        components: t.components || [],
      }));

      await this.audit.record({
        scope: 'PLATFORM',
        actorUserId: actor.userId,
        actorLabel: actor.label,
        action: 'WHATSAPP_TEMPLATES_SYNCED',
        targetType: 'notification_provider',
        targetId: rt.providerKey,
        after: { count: templates.length },
        reason: 'Synchronized WhatsApp templates from provider',
        ipAddress: actor.ipAddress,
      });

      return {
        supported: true,
        synced: templates.length,
        message: `Synchronized ${templates.length} template(s) from IntellixAPI.`,
        templates,
      };
    } catch (err: any) {
      return {
        supported: false,
        synced: 0,
        message: `Template sync unavailable (${sanitizeIntegrationError(err, [rt.accessToken])}); use manual template registration.`,
        templates: [],
      };
    }
  }

  async sendWhatsAppTestTemplate(
    actor: ProviderActor,
    params: {
      toPhone: string;
      templateName: string;
      languageCode?: string;
      bodyParams?: string[];
    },
  ) {
    const res = await this.sendWhatsAppTemplateViaProvider({
      toPhone: params.toPhone,
      templateName: params.templateName,
      languageCode: params.languageCode,
      bodyParameters: (params.bodyParams || []).map((text) => ({ type: 'text', text })),
      correlationId: `test-${Date.now()}`,
    });

    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'WHATSAPP_TEST_TEMPLATE_SENT',
      targetType: 'notification_provider',
      targetId: 'WHATSAPP_INTELLIX',
      after: { templateName: params.templateName, status: res.status, success: res.success },
      reason: `Sent test WhatsApp template to ${maskSecret(params.toPhone)}`,
      ipAddress: actor.ipAddress,
    });

    return res;
  }

  /**
   * Sends a real test notification to the calling admin's own registered
   * mobile devices. Nobody else is ever targeted.
   */
  async sendTestPush(keyOrId: string, actor: ProviderActor) {
    const row = await this.prisma.notificationProvider.findFirst({ where: { OR: [{ key: keyOrId }, { id: keyOrId }] } });
    if (!row) throw new NotFoundException({ code: 'PROVIDER_NOT_FOUND', message: 'Provider not found.' });
    if (row.providerType !== 'FCM') {
      throw new BadRequestException({ code: 'TEST_PUSH_UNSUPPORTED', message: 'Test pushes are available for Firebase Cloud Messaging only.' });
    }
    if (!actor.userId) throw new BadRequestException({ code: 'ACTOR_REQUIRED', message: 'Sign in to send a test push.' });
    const runtime = await this.getActiveMobilePushRuntimeConfig();
    if (!runtime.isConfigured) {
      throw new BadRequestException({ code: 'PROVIDER_NOT_CONFIGURED', message: 'Save the Firebase credentials first.' });
    }
    const devices = await this.prisma.notificationDeviceToken.findMany({
      where: { userId: actor.userId, status: 'ACTIVE', platform: { in: ['ANDROID', 'IOS'] } },
      take: 10,
    });
    if (devices.length === 0) {
      return {
        ok: false,
        message: 'You have no registered mobile devices. Sign in on the mobile app and turn on notifications, then try again.',
        results: [],
      };
    }
    const results: Array<{ deviceId: string; platform: string; deviceName: string | null; ok: boolean; status: string; message?: string }> = [];
    for (const d of devices) {
      const r = await this.pushTransport.sendMobilePush(runtime, d.token, {
        title: 'Test notification',
        body: 'Push notifications are working on this device.',
        priority: 'HIGH',
        ttlSeconds: 300,
        collapseKey: 'provider-test',
        androidChannelId: runtime.androidChannelId,
        data: { kind: 'PROVIDER_TEST' },
      });
      if (r.status === 'EXPIRED') {
        await this.prisma.notificationDeviceToken.update({ where: { id: d.id }, data: { status: 'EXPIRED' } });
      }
      results.push({
        deviceId: d.id,
        platform: d.platform,
        deviceName: d.deviceName,
        ok: r.success,
        status: r.status,
        message: r.success ? 'Accepted by Firebase' : r.errorMessage,
      });
    }
    await this.audit.record({
      scope: 'PLATFORM',
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'PROVIDER_TEST_PUSH_SENT',
      targetType: 'notification_provider',
      targetId: row.key,
      after: { devices: results.length, accepted: results.filter((r) => r.ok).length },
      reason: 'Sent a test push to the admin\'s own devices',
      ipAddress: actor.ipAddress,
    });
    const accepted = results.filter((r) => r.ok).length;
    return {
      ok: accepted > 0,
      message: accepted
        ? `Firebase accepted the test for ${accepted} of ${results.length} device(s). Check the device to confirm it arrived.`
        : 'Firebase did not accept the test for any device.',
      results,
    };
  }

  async getProviderHealthSummary() {
    const providers = await this.listProviders();
    const recentFailures = await this.prisma.notificationDelivery.findMany({
      where: { status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        channel: true,
        providerKey: true,
        eventKey: true,
        errorCategory: true,
        errorCode: true,
        errorMessage: true,
        createdAt: true,
      },
    });
    return { providers, recentFailures };
  }

  async getActiveWebPushRuntimeConfig(): Promise<{
    providerId?: string;
    providerKey: string;
    isEnabled: boolean;
    isConfigured: boolean;
    subject: string;
    publicKey: string;
    privateKey: string;
  }> {
    await this.ensureDefaultProviders().catch(() => null);
    const row = await this.prisma.notificationProvider
      .findUnique({ where: { key: 'WEB_PUSH_VAPID' } })
      .catch(() => null);
    const cfg = row ? this.safeJson<Record<string, any>>(row.configJson, {}) : {};
    const creds = row ? this.open(row.key, row.credentialsEncrypted) : {};
    const subject = String(cfg.subject || '').trim();
    const publicKey = String(cfg.publicKey || '').trim();
    const privateKey = String(creds.privateKey || '').trim();
    return {
      providerId: row?.id,
      providerKey: row?.key || 'WEB_PUSH_VAPID',
      isEnabled: Boolean(row?.isEnabled),
      isConfigured: Boolean(subject && publicKey && privateKey),
      subject,
      publicKey,
      privateKey,
    };
  }

  async getActiveMobilePushRuntimeConfig(): Promise<{
    providerId?: string;
    providerKey: string;
    isEnabled: boolean;
    isConfigured: boolean;
    providerType: 'FCM' | 'APNS';
    credentialMode: 'SERVICE_ACCOUNT' | 'ADC_METADATA';
    environment: string;
    projectId: string;
    serviceAccountEmail: string;
    privateKeyPem: string;
    androidChannelId: string;
    defaultTtlSeconds: number;
    apnsTeamId: string;
    apnsKeyId: string;
    apnsBundleId: string;
  }> {
    await this.ensureDefaultProviders().catch(() => null);
    const row = await this.prisma.notificationProvider
      .findUnique({ where: { key: 'MOBILE_PUSH_FCM' } })
      .catch(() => null);
    const cfg = row ? this.safeJson<Record<string, any>>(row.configJson, {}) : {};
    const creds = row ? this.open(row.key, row.credentialsEncrypted) : {};
    const projectId = String(cfg.projectId || '').trim();
    const serviceAccountEmail = String(cfg.serviceAccountEmail || '').trim();
    const privateKeyPem = String(creds.privateKeyPem || '').trim();
    const pType: 'FCM' | 'APNS' = cfg.providerType === 'APNS' ? 'APNS' : 'FCM';
    const credentialMode: 'SERVICE_ACCOUNT' | 'ADC_METADATA' = cfg.credentialMode === 'ADC_METADATA' ? 'ADC_METADATA' : 'SERVICE_ACCOUNT';
    return {
      providerId: row?.id,
      providerKey: row?.key || 'MOBILE_PUSH_FCM',
      isEnabled: Boolean(row?.isEnabled),
      isConfigured: Boolean(projectId && (credentialMode === 'ADC_METADATA' || (serviceAccountEmail && privateKeyPem))),
      providerType: pType,
      credentialMode,
      environment: String(cfg.environment || 'production'),
      projectId,
      serviceAccountEmail,
      privateKeyPem,
      androidChannelId: String(cfg.androidChannelId || 'general'),
      defaultTtlSeconds: Number(cfg.defaultTtlSeconds || 86400),
      apnsTeamId: String(cfg.apnsTeamId || '').trim(),
      apnsKeyId: String(cfg.apnsKeyId || '').trim(),
      apnsBundleId: String(cfg.apnsBundleId || '').trim(),
    };
  }

  private async recordProviderAttemptTelemetry(provider: any, success: boolean, errorMessage?: string | null) {
    const today = new Date().toISOString().slice(0, 10);
    const sameDay = provider.sentTodayDate === today;
    await this.prisma.notificationProvider
      .update({
        where: { id: provider.id },
        data: {
          sentTodayDate: today,
          sentTodayCount: success ? (sameDay ? provider.sentTodayCount + 1 : 1) : sameDay ? provider.sentTodayCount : 0,
          status: success ? 'CONNECTED' : provider.consecutiveFailures + 1 >= 5 ? 'DEGRADED' : provider.status,
          lastConnectedAt: success ? new Date() : provider.lastConnectedAt,
          lastError: success ? null : errorMessage?.slice(0, 400) || null,
          lastFailureAt: success ? provider.lastFailureAt : new Date(),
          consecutiveFailures: success ? 0 : provider.consecutiveFailures + 1,
        },
      })
      .catch(() => null);
  }

  private async recordProviderAttemptTelemetryByKey(key: string, success: boolean, errorMessage?: string | null) {
    const row = await this.prisma.notificationProvider.findUnique({ where: { key } }).catch(() => null);
    if (row) {
      await this.recordProviderAttemptTelemetry(row, success, errorMessage);
    }
  }

  /**
   * Returns active email webhook signing secrets from configured EMAIL notification providers
   * and optional platform env (`EMAIL_WEBHOOK_SIGNING_SECRET`). Providers without a secret
   * never accept unsigned email webhook callbacks.
   */
  async getActiveEmailWebhookSigningSecrets(): Promise<
    Array<{ key: string; providerType: string; secret: string }>
  > {
    const out: Array<{ key: string; providerType: string; secret: string }> = [];
    const rows = await this.prisma.notificationProvider
      .findMany({
        where: { channel: 'EMAIL', isEnabled: true },
        select: { key: true, providerType: true, credentialsEncrypted: true },
      })
      .catch(() => []);
    for (const row of rows) {
      const creds = this.open(row.key, row.credentialsEncrypted);
      const sec = String(creds.webhookSigningSecret || '').trim();
      if (sec.length >= 16) {
        out.push({ key: row.key, providerType: row.providerType, secret: sec });
      }
    }
    const envSecret = String(process.env.EMAIL_WEBHOOK_SIGNING_SECRET || '').trim();
    if (envSecret.length >= 16) {
      out.push({
        key: 'PLATFORM_EMAIL_WEBHOOK',
        providerType: 'PLATFORM_ENV',
        secret: envSecret,
      });
    }
    return out;
  }
}

/**
 * Parses a Firebase service account key file (JSON) into the three fields the
 * FCM HTTP v1 OAuth flow needs. Throws a 400 with a plain message on bad input.
 */
export function parseFirebaseServiceAccount(raw: string): { projectId: string; clientEmail: string; privateKeyPem: string } {
  let obj: any;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw new BadRequestException({ code: 'INVALID_SERVICE_ACCOUNT', message: 'The service account key is not valid JSON.' });
  }
  if (!obj || obj.type !== 'service_account') {
    throw new BadRequestException({ code: 'INVALID_SERVICE_ACCOUNT', message: 'This is not a service account key file.' });
  }
  const projectId = String(obj.project_id || '').trim();
  const clientEmail = String(obj.client_email || '').trim();
  const privateKeyPem = String(obj.private_key || '').trim();
  if (!projectId || !clientEmail || !/-----BEGIN (RSA )?PRIVATE KEY-----/.test(privateKeyPem)) {
    throw new BadRequestException({
      code: 'INVALID_SERVICE_ACCOUNT',
      message: 'The key file must contain project_id, client_email and private_key.',
    });
  }
  if (!/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) {
    throw new BadRequestException({ code: 'INVALID_SERVICE_ACCOUNT', message: 'client_email is not a Google service account address.' });
  }
  return { projectId, clientEmail, privateKeyPem };
}
