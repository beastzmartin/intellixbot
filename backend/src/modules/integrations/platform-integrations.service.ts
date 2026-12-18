import { isLocalRuntime } from '../../config/runtime-mode';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { PrismaService } from '../../core/database/prisma.service';
import { DevFallbackStore } from '../../core/database/dev-fallback.store';
import { SecretBoxService } from '../auth/services/secret-box.service';
import { PlatformActor, PlatformAuditService } from '../saas/core/platform-audit.service';
import {
  maskSecret,
  normalizeR2Endpoint,
  sanitizeIntegrationError,
} from './integration-crypto.util';
import { storageProviderUnavailable } from './storage-errors';
import { CloudflareR2Config, CloudflareR2Driver } from './cloudflare-r2.driver';
import { LocalStorageDriver } from './local-storage.driver';
import { SmtpEncryptionMode, SmtpTransportService } from '../notifications/services/smtp-transport.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../auth/auth.constants';

export const ALLOWED_MANAGED_INTEGRATIONS = [
  'LOCAL_STORAGE',
  'CLOUDFLARE_R2',
  'GOOGLE_MAPS',
  'GOOGLE_OAUTH',
  'GOOGLE_CALENDAR_OAUTH',
  'INTELLIX_WHATSAPP',
  'TRANSACTIONAL_EMAIL_SMTP',
] as const;

export const ALLOWED_GOOGLE_MAPS_SERVICES = [
  'MAPS_JS',
  'GEOCODING',
  'PLACES',
  'ANDROID_SDK',
  'IOS_SDK',
  'ROUTES',
] as const;

export const FUTURE_STORAGE_PROVIDERS = [
  {
    key: 'AMAZON_S3',
    category: 'STORAGE',
    providerType: 'AMAZON_S3',
    name: 'Amazon S3',
    futureReady: true,
    implemented: false,
    description: 'Enterprise AWS S3 object storage connector (schema & driver slot ready; not enabled in this release).',
  },
  {
    key: 'S3_COMPATIBLE',
    category: 'STORAGE',
    providerType: 'S3_COMPATIBLE',
    name: 'Other S3-Compatible Providers',
    futureReady: true,
    implemented: false,
    description: 'Generic S3-compatible object storage slot (MinIO, DigitalOcean Spaces, Wasabi — future-ready).',
  },
];

export interface IntegrationConfigUpdateInput {
  name?: string;
  isEnabled?: boolean;
  config?: Record<string, any>;
  credentials?: Record<string, string | null | undefined>;
  rotateCredentials?: boolean;
  reason: string;
}

@Injectable()
export class PlatformIntegrationsService {
  private readonly logger = new Logger(PlatformIntegrationsService.name);
  private readonly aadPrefix = 'platform-integration:';
  private readonly smtpTransport = new SmtpTransportService();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly platformAudit: PlatformAuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private isDbOffline(err: any): boolean {
    if (!this.devStore?.isDevModeActive()) return false;
    const msg = String(err?.message || '').toLowerCase();
    return err?.code === 'P1001' || msg.includes('database server') || msg.includes("can't reach database");
  }

  private parseJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private sealCredentials(key: string, creds: Record<string, string>): string | null {
    const clean = Object.fromEntries(
      Object.entries(creds).filter(([, v]) => typeof v === 'string' && v.trim().length > 0),
    );
    if (Object.keys(clean).length === 0) return null;
    return this.secretBox.seal(JSON.stringify(clean), `${this.aadPrefix}${key}`);
  }

  private openCredentials(key: string, sealed?: string | null): Record<string, string> {
    if (!sealed) return {};
    try {
      const plain = this.secretBox.open(sealed, `${this.aadPrefix}${key}`);
      return JSON.parse(plain) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private buildHints(creds: Record<string, string>): Record<string, string> {
    const hints: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds)) {
      if (v && v.trim()) hints[k] = maskSecret(v);
    }
    return hints;
  }

  private redactConfigForAudit(obj: unknown): unknown {
    if (!obj || typeof obj !== 'object') return obj;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (/secret|key|token|password|credential/i.test(k)) {
        out[k] = v ? '[REDACTED]' : null;
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  private computeCompleteness(key: string, config: Record<string, any>, creds: Record<string, string>): {
    isConfigured: boolean;
    completenessPercent: number;
    missingFields: string[];
  } {
    if (key === 'LOCAL_STORAGE') {
      return { isConfigured: true, completenessPercent: 100, missingFields: [] };
    }
    if (key === 'CLOUDFLARE_R2') {
      const checks: Array<[string, boolean]> = [
        ['accountId', Boolean(String(config.accountId || '').trim())],
        ['bucketName', Boolean(String(config.bucketName || '').trim())],
        ['endpoint', Boolean(String(config.endpoint || '').trim())],
        ['accessKeyId', Boolean(String(creds.accessKeyId || '').trim())],
        ['secretAccessKey', Boolean(String(creds.secretAccessKey || '').trim())],
      ];
      const missingFields = checks.filter(([, ok]) => !ok).map(([name]) => name);
      const completenessPercent = Math.round(((checks.length - missingFields.length) / checks.length) * 100);
      return { isConfigured: missingFields.length === 0, completenessPercent, missingFields };
    }
    if (key === 'GOOGLE_MAPS') {
      const services = Array.isArray(config.enabledServices) ? config.enabledServices : [];
      const checks: Array<[string, boolean]> = [
        ['serverApiKey', Boolean(String(creds.serverApiKey || '').trim())],
        ['enabledServices', services.length > 0],
      ];
      return this.scoreChecks(checks);
    }
    if (key === 'GOOGLE_OAUTH') {
      const checks: Array<[string, boolean]> = [
        ['clientId', Boolean(String(config.clientId || '').trim())],
        ['redirectUri', Boolean(String(config.redirectUri || '').trim())],
        ['clientSecret', Boolean(String(creds.clientSecret || '').trim())],
      ];
      return this.scoreChecks(checks);
    }
    if (key === 'GOOGLE_CALENDAR_OAUTH') {
      const checks: Array<[string, boolean]> = [
        ['clientId', Boolean(String(config.clientId || '').trim())],
        ['clientSecret', Boolean(String(creds.clientSecret || '').trim())],
      ];
      return this.scoreChecks(checks);
    }
    if (key === 'INTELLIX_WHATSAPP') {
      const checks: Array<[string, boolean]> = [
        ['apiUrl', Boolean(String(config.apiUrl || '').trim())],
        ['phoneNumberId', Boolean(String(config.phoneNumberId || '').trim())],
        ['authTemplate', Boolean(String(config.authTemplate || '').trim())],
        ['accessToken', Boolean(String(creds.accessToken || '').trim())],
      ];
      return this.scoreChecks(checks);
    }
    if (key === 'TRANSACTIONAL_EMAIL_SMTP') {
      const mode = String(config.transportMode || 'SMTP').toUpperCase();
      const checks: Array<[string, boolean]> =
        mode === 'HTTP_API'
          ? [
              ['apiUrl', Boolean(String(config.apiUrl || '').trim())],
              ['senderEmail', Boolean(String(config.senderEmail || '').trim())],
              ['apiKey', Boolean(String(creds.apiKey || '').trim())],
            ]
          : [
              ['smtpHost', Boolean(String(config.smtpHost || '').trim())],
              ['smtpPort', Boolean(Number(config.smtpPort || 0) > 0)],
              ['senderEmail', Boolean(String(config.senderEmail || '').trim())],
            ];
      return this.scoreChecks(checks);
    }
    return { isConfigured: false, completenessPercent: 0, missingFields: ['Unsupported provider'] };
  }

  private scoreChecks(checks: Array<[string, boolean]>) {
    const missingFields = checks.filter(([, ok]) => !ok).map(([name]) => name);
    const completenessPercent = Math.round(((checks.length - missingFields.length) / checks.length) * 100);
    return { isConfigured: missingFields.length === 0, completenessPercent, missingFields };
  }

  private defaultSeeds(): Array<{
    key: string;
    category: string;
    providerType: string;
    name: string;
    isEnabled: boolean;
    isConfigured: boolean;
    isDefault: boolean;
    status: string;
    configJson: string;
  }> {
    return [
      {
        key: 'LOCAL_STORAGE',
        category: 'STORAGE',
        providerType: 'LOCAL',
        name: 'Local Server Storage',
        isEnabled: true,
        isConfigured: true,
        isDefault: true,
        status: 'CONNECTED',
        configJson: JSON.stringify({
          pathPrefix: 'uploads',
          maxUploadSizeMb: 25,
          allowedFileTypes: [],
          signedUrlExpirationSeconds: 900,
        }),
      },
      {
        key: 'CLOUDFLARE_R2',
        category: 'STORAGE',
        providerType: 'CLOUDFLARE_R2',
        name: 'Cloudflare R2',
        isEnabled: false,
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({
          accountId: '',
          bucketName: '',
          endpoint: '',
          region: 'auto',
          publicUrl: '',
          pathPrefix: 'atmp',
          maxUploadSizeMb: 25,
          allowedFileTypes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'audio/webm', 'video/mp4', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
          signedUrlExpirationSeconds: 900,
        }),
      },
      {
        key: 'GOOGLE_MAPS',
        category: 'MAPS',
        providerType: 'GOOGLE_MAPS',
        name: 'Google Maps Platform',
        isEnabled: false,
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({
          integrationName: 'Google Maps Platform',
          projectId: '',
          enabledServices: ['GEOCODING', 'MAPS_JS', 'PLACES'],
        }),
      },
      {
        key: 'GOOGLE_OAUTH',
        category: 'AUTH',
        providerType: 'GOOGLE_OAUTH',
        name: 'Google OAuth 2.0 / OpenID Connect',
        isEnabled: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET),
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({
          clientId: '',
          redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI || '',
          androidClientId: process.env.GOOGLE_OAUTH_ANDROID_CLIENT_ID || '',
          iosClientId: process.env.GOOGLE_OAUTH_IOS_CLIENT_ID || '',
          scopes: 'openid email profile',
        }),
      },
      {
        // Separate from Google sign-in: its own OAuth client, consent screen and redirect URI
        key: 'GOOGLE_CALENDAR_OAUTH',
        category: 'CALENDAR',
        providerType: 'GOOGLE_CALENDAR_OAUTH',
        name: 'Google Calendar OAuth client',
        isEnabled: false,
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({ clientId: '', redirectUri: '' }),
      },
      {
        key: 'INTELLIX_WHATSAPP',
        category: 'MESSAGING',
        providerType: 'INTELLIX_WHATSAPP',
        name: 'IntellixAPI WhatsApp OTP',
        isEnabled: true,
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({
          apiUrl: process.env.INTELLIX_API_URL || 'https://crmapi.intellixapi.com/api/meta',
          apiVersion: process.env.INTELLIX_API_VERSION || 'v19.0',
          phoneNumberId: process.env.INTELLIX_PHONE_NUMBER_ID || '1394502523753822',
          authTemplate: process.env.INTELLIX_AUTH_TEMPLATE || 'authentication_template',
          templateLanguage: process.env.INTELLIX_TEMPLATE_LANGUAGE || 'en',
          timeoutMs: 10000,
        }),
      },
      {
        key: 'TRANSACTIONAL_EMAIL_SMTP',
        category: 'MESSAGING',
        providerType: 'TRANSACTIONAL_EMAIL_SMTP',
        name: 'Transactional Email / SMTP',
        isEnabled: false,
        isConfigured: false,
        isDefault: false,
        status: 'DISABLED',
        configJson: JSON.stringify({
          transportMode: 'SMTP',
          smtpHost: '',
          smtpPort: 587,
          encryptionMode: 'STARTTLS',
          username: '',
          senderEmail: process.env.EMAIL_FROM || 'noreply@intellixbot.com',
          senderName: 'IntellixBot',
          replyToEmail: '',
          apiUrl: '',
          rejectUnauthorized: true,
        }),
      },
    ];
  }

  private ensureDevSeeded(): void {
    if (!this.devStore) return;
    const now = new Date();
    for (const seed of this.defaultSeeds()) {
      if (!this.devStore.platformIntegrations.has(seed.key)) {
        this.devStore.platformIntegrations.set(seed.key, {
          id: this.devStore.nextId('pint'),
          ...seed,
          credentialsEncrypted: null,
          credentialHintsJson: '{}',
          credentialVersion: 1,
          lastTestedAt: null,
          lastConnectedAt: seed.status === 'CONNECTED' ? now : null,
          lastTestStatus: null,
          lastError: null,
          createdBy: null,
          updatedBy: null,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }

  private async ensureSeeded(): Promise<'PRISMA' | 'DEV'> {
    try {
      const existing = await this.prisma.platformIntegration.findMany({ select: { key: true } });
      const keys = new Set(existing.map((r) => r.key));
      for (const seed of this.defaultSeeds()) {
        if (!keys.has(seed.key)) {
          await this.prisma.platformIntegration.upsert({
            where: { key: seed.key },
            create: seed,
            update: {},
          });
        }
      }
      return 'PRISMA';
    } catch (err) {
      if (this.isDbOffline(err)) {
        this.ensureDevSeeded();
        return 'DEV';
      }
      throw err;
    }
  }

  async countActiveStorageFiles(providerKey: string): Promise<number> {
    const aliases = providerKey === 'LOCAL_STORAGE' ? ['LOCAL_STORAGE', 'LOCAL'] : [providerKey];
    try {
      const [taskCount, projCount, assetCount] = await Promise.all([
        this.prisma.taskAttachment.count({
          where: { deletedAt: null, storageProvider: { in: aliases } },
        }),
        this.prisma.projectAttachment.count({
          where: { deletedAt: null, storageProvider: { in: aliases } },
        }),
        this.prisma.storedFileAsset.count({
          where: { deletedAt: null, providerKey: { in: aliases } },
        }),
      ]);
      return Math.max(assetCount, taskCount + projCount);
    } catch (err) {
      if (!this.isDbOffline(err) || !this.devStore) return 0;
      let count = 0;
      for (const a of this.devStore.storedFileAssets.values()) {
        if (!a.deletedAt && aliases.includes(a.providerKey)) count++;
      }
      for (const list of this.devStore.taskAttachments.values()) {
        for (const a of list) {
          if (!a.deletedAt && aliases.includes(a.storageProvider || 'LOCAL')) count++;
        }
      }
      for (const list of this.devStore.projectAttachments.values()) {
        for (const a of list) {
          if (!a.deletedAt && aliases.includes(a.storageProvider || 'LOCAL')) count++;
        }
      }
      return count;
    }
  }

  private async toSafeView(row: any) {
    const config = this.parseJson<Record<string, any>>(row.configJson, {});
    const creds = this.openCredentials(row.key, row.credentialsEncrypted);
    const storedHints = this.parseJson<Record<string, string>>(row.credentialHintsJson, {});
    const hints = Object.keys(storedHints).length > 0 ? storedHints : this.buildHints(creds);
    const completeness = this.computeCompleteness(row.key, config, creds);
    const activeFileCount =
      row.category === 'STORAGE' ? await this.countActiveStorageFiles(row.key) : 0;

    // Never return raw encrypted blobs or plaintext credentials
    return {
      id: row.id,
      key: row.key,
      category: row.category,
      providerType: row.providerType,
      name: row.name,
      isEnabled: Boolean(row.isEnabled),
      isConfigured: Boolean(row.isConfigured || completeness.isConfigured),
      isDefault: Boolean(row.isDefault),
      status: row.status,
      config,
      credentialHints: hints,
      hasCredentials: Object.keys(hints).reduce<Record<string, boolean>>((acc, k) => {
        acc[k] = Boolean(hints[k]);
        return acc;
      }, {}),
      credentialVersion: row.credentialVersion || 1,
      completenessPercent: completeness.completenessPercent,
      missingFields: completeness.missingFields,
      activeFileCount,
      lastTestedAt: row.lastTestedAt || null,
      lastConnectedAt: row.lastConnectedAt || null,
      lastTestStatus: row.lastTestStatus || null,
      lastError: row.lastError || null,
      updatedBy: row.updatedBy || null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      futureReady: false,
      implemented: true,
    };
  }

  async listManagedIntegrations() {
    const mode = await this.ensureSeeded();
    const rows =
      mode === 'DEV'
        ? Array.from(this.devStore!.platformIntegrations.values())
        : await this.prisma.platformIntegration.findMany({
            orderBy: [{ category: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
          });
    const active = await Promise.all(rows.map((r) => this.toSafeView(r)));
    const defaultStorage = active.find((r) => r.category === 'STORAGE' && r.isDefault) || active[0] || null;
    return {
      providers: active,
      futureStorageProviders: FUTURE_STORAGE_PROVIDERS,
      summary: {
        totalConfigured: active.filter((p) => p.isConfigured).length,
        totalEnabled: active.filter((p) => p.isEnabled).length,
        totalConnected: active.filter((p) => p.status === 'CONNECTED').length,
        defaultStorageProviderKey: defaultStorage?.key || 'LOCAL_STORAGE',
        defaultStorageProviderName: defaultStorage?.name || 'Local Server Storage',
      },
    };
  }

  async getIntegrationDetail(key: string) {
    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get(key)
        : await this.prisma.platformIntegration.findUnique({ where: { key } });
    if (!row) {
      throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: `Integration "${key}" not found.` });
    }
    const safe = await this.toSafeView(row);
    const logs = await this.listAuditLogs({ integrationKey: key, limit: 20 });
    return { ...safe, recentLogs: logs.items };
  }

  private async recordAudit(params: {
    mode: 'PRISMA' | 'DEV';
    integrationId: string;
    integrationKey: string;
    action: string;
    actor: PlatformActor;
    status: 'SUCCESS' | 'FAILED';
    summary: string;
    changes?: unknown;
    errorMessage?: string | null;
    reason?: string | null;
  }) {
    const changesJson = params.changes
      ? JSON.stringify(this.redactConfigForAudit(params.changes))
      : null;

    if (params.mode === 'DEV') {
      const entry = {
        id: this.devStore!.nextId('pilog'),
        integrationId: params.integrationId,
        integrationKey: params.integrationKey,
        action: params.action,
        actorUserId: params.actor.userId,
        actorLabel: params.actor.label,
        status: params.status,
        summary: params.summary,
        changesJson,
        errorMessage: params.errorMessage || null,
        createdAt: new Date(),
      };
      this.devStore!.platformIntegrationLogs.unshift(entry);
      return;
    }

    await this.prisma.platformIntegrationAuditLog.create({
      data: {
        integrationId: params.integrationId,
        integrationKey: params.integrationKey,
        action: params.action,
        actorUserId: params.actor.userId,
        actorLabel: params.actor.label,
        status: params.status,
        summary: params.summary,
        changesJson,
        errorMessage: params.errorMessage || null,
      },
    });
    await this.platformAudit
      .log(params.actor, {
        action: `integration.${params.action.toLowerCase()}`,
        targetType: 'platform_integration',
        targetId: params.integrationKey,
        updated: params.changes || { summary: params.summary, status: params.status },
        reason: params.reason || params.summary,
      })
      .catch((err) => this.logger.warn(`PlatformAudit log skipped: ${err?.message}`));
  }

  async updateIntegration(key: string, actor: PlatformActor, input: IntegrationConfigUpdateInput) {
    if (!(ALLOWED_MANAGED_INTEGRATIONS as readonly string[]).includes(key)) {
      throw new BadRequestException({
        code: 'INTEGRATION_READ_ONLY_OR_UNKNOWN',
        message: `Integration "${key}" cannot be configured here.`,
      });
    }

    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get(key)
        : await this.prisma.platformIntegration.findUnique({ where: { key } });
    if (!row) {
      throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: `Integration "${key}" not found.` });
    }

    const currentConfig = this.parseJson<Record<string, any>>(row.configJson, {});
    const mergedConfig: Record<string, any> = {
      ...currentConfig,
      ...(input.config || {}),
    };

    if (key === 'CLOUDFLARE_R2') {
      const acct = String(mergedConfig.accountId || '').trim();
      const explicitEp = String(mergedConfig.endpoint || '').trim();
      if (acct || explicitEp) {
        try {
          mergedConfig.endpoint = normalizeR2Endpoint(acct, explicitEp);
        } catch (err: any) {
          throw new BadRequestException({
            code: 'INVALID_STORAGE_ENDPOINT',
            message: err?.message || 'Invalid Cloudflare R2 endpoint.',
          });
        }
      }
      mergedConfig.region = String(mergedConfig.region || 'auto').trim() || 'auto';
      mergedConfig.pathPrefix = String(mergedConfig.pathPrefix || '').replace(/^\/+|\/+$/g, '');
      mergedConfig.maxUploadSizeMb = Math.max(1, Math.min(500, Number(mergedConfig.maxUploadSizeMb || 25)));
      mergedConfig.signedUrlExpirationSeconds = Math.max(
        60,
        Math.min(604800, Number(mergedConfig.signedUrlExpirationSeconds || 900)),
      );
      if (mergedConfig.publicUrl) {
        try {
          const parsedPub = new URL(String(mergedConfig.publicUrl).trim());
          if (parsedPub.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
            throw new Error('Custom domain URL must use HTTPS.');
          }
          mergedConfig.publicUrl = parsedPub.toString().replace(/\/+$/, '');
        } catch (err: any) {
          throw new BadRequestException({
            code: 'INVALID_PUBLIC_URL',
            message: err?.message || 'Invalid custom domain / public URL.',
          });
        }
      }
      if (Array.isArray(mergedConfig.allowedFileTypes)) {
        mergedConfig.allowedFileTypes = mergedConfig.allowedFileTypes
          .map((t: unknown) => String(t).trim().toLowerCase())
          .filter(Boolean);
      }
    }

    if (key === 'GOOGLE_MAPS') {
      const enabledServices = Array.isArray(mergedConfig.enabledServices)
        ? mergedConfig.enabledServices.filter((s: unknown) =>
            (ALLOWED_GOOGLE_MAPS_SERVICES as readonly string[]).includes(String(s)),
          )
        : currentConfig.enabledServices || [];
      mergedConfig.enabledServices = enabledServices;
    }

    if (key === 'GOOGLE_OAUTH') {
      mergedConfig.clientId = String(mergedConfig.clientId || '').trim();
      mergedConfig.androidClientId = String(mergedConfig.androidClientId || '').trim();
      mergedConfig.iosClientId = String(mergedConfig.iosClientId || '').trim();
      mergedConfig.scopes = String(mergedConfig.scopes || 'openid email profile').trim() || 'openid email profile';
      const redirectUri = String(mergedConfig.redirectUri || '').trim();
      if (redirectUri) {
        try {
          const parsed = new URL(redirectUri);
          if (parsed.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
            throw new Error('OAuth callback redirect URI must use HTTPS in production.');
          }
          mergedConfig.redirectUri = redirectUri;
        } catch (err: any) {
          throw new BadRequestException({
            code: 'INVALID_REDIRECT_URI',
            message: err?.message || 'Enter a valid Google OAuth redirect URI.',
          });
        }
      } else {
        mergedConfig.redirectUri = '';
      }
    }

    if (key === 'GOOGLE_CALENDAR_OAUTH') {
      mergedConfig.clientId = String(mergedConfig.clientId || '').trim();
      if (mergedConfig.clientId && !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(mergedConfig.clientId)) {
        throw new BadRequestException({
          code: 'INVALID_CLIENT_ID',
          message: 'Enter the OAuth client ID from Google Cloud. It ends with .apps.googleusercontent.com.',
        });
      }
      const redirectUri = String(mergedConfig.redirectUri || '').trim();
      if (redirectUri) {
        let parsed: URL;
        try {
          parsed = new URL(redirectUri);
        } catch {
          throw new BadRequestException({ code: 'INVALID_REDIRECT_URI', message: 'Enter a full redirect URI, or leave it empty to use the default.' });
        }
        if (parsed.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
          throw new BadRequestException({ code: 'INVALID_REDIRECT_URI', message: 'The redirect URI must use HTTPS in production.' });
        }
      }
      mergedConfig.redirectUri = redirectUri;
    }

    if (key === 'INTELLIX_WHATSAPP') {
      const rawUrl = String(mergedConfig.apiUrl || 'https://crmapi.intellixapi.com/api/meta').trim().replace(/\/+$/, '');
      try {
        const parsed = new URL(rawUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid protocol');
      } catch {
        throw new BadRequestException({ code: 'INVALID_API_URL', message: 'Enter a valid IntellixAPI base URL.' });
      }
      mergedConfig.apiUrl = rawUrl;
      mergedConfig.apiVersion = String(mergedConfig.apiVersion || 'v19.0').trim() || 'v19.0';
      mergedConfig.phoneNumberId = String(mergedConfig.phoneNumberId || '').trim();
      mergedConfig.authTemplate = String(mergedConfig.authTemplate || 'authentication_template').trim() || 'authentication_template';
      mergedConfig.templateLanguage = String(mergedConfig.templateLanguage || 'en').trim() || 'en';
      mergedConfig.timeoutMs = Math.max(2000, Math.min(30000, Number(mergedConfig.timeoutMs || 10000)));
    }

    if (key === 'TRANSACTIONAL_EMAIL_SMTP') {
      const mode = String(mergedConfig.transportMode || 'SMTP').toUpperCase();
      if (!['SMTP', 'HTTP_API'].includes(mode)) {
        throw new BadRequestException({ code: 'INVALID_TRANSPORT_MODE', message: 'Choose SMTP or HTTP_API transport.' });
      }
      mergedConfig.transportMode = mode;
      mergedConfig.smtpHost = String(mergedConfig.smtpHost || '').trim();
      mergedConfig.smtpPort = Math.max(1, Math.min(65535, Number(mergedConfig.smtpPort || 587)));
      const enc = String(mergedConfig.encryptionMode || 'STARTTLS').toUpperCase();
      mergedConfig.encryptionMode = ['SSL_TLS', 'STARTTLS', 'NONE'].includes(enc) ? enc : 'STARTTLS';
      mergedConfig.username = String(mergedConfig.username || '').trim();
      mergedConfig.senderEmail = String(mergedConfig.senderEmail || '').trim();
      mergedConfig.senderName = String(mergedConfig.senderName || 'IntellixBot').trim();
      mergedConfig.replyToEmail = String(mergedConfig.replyToEmail || '').trim();
      mergedConfig.apiUrl = String(mergedConfig.apiUrl || '').trim();
      mergedConfig.rejectUnauthorized = mergedConfig.rejectUnauthorized !== false;
    }

    const existingCreds = this.openCredentials(key, row.credentialsEncrypted);
    const updatedCreds = { ...existingCreds };
    let credentialsChanged = Boolean(input.rotateCredentials);

    if (input.credentials) {
      for (const [credKey, credVal] of Object.entries(input.credentials)) {
        if (credVal === undefined) continue;
        if (credVal === null || credVal === '') {
          // Empty string in edit mode preserves existing stored secret unless explicitly cleared via rotate/null
          if (credVal === null) {
            delete updatedCreds[credKey];
            credentialsChanged = true;
          }
          continue;
        }
        updatedCreds[credKey] = credVal.trim();
        credentialsChanged = true;
      }
    }

    const sealed = this.sealCredentials(key, updatedCreds);
    const hints = this.buildHints(updatedCreds);
    const completeness = this.computeCompleteness(key, mergedConfig, updatedCreds);
    const nextEnabled = input.isEnabled !== undefined ? Boolean(input.isEnabled) : Boolean(row.isEnabled);

    if (row.isDefault && !nextEnabled) {
      throw new ConflictException({
        code: 'CANNOT_DISABLE_DEFAULT_STORAGE',
        message: 'Switch the default storage provider before disabling this provider.',
      });
    }

    const nextStatus = !nextEnabled
      ? 'DISABLED'
      : completeness.isConfigured
        ? row.status === 'CONNECTED' && !credentialsChanged
          ? 'CONNECTED'
          : 'CONFIGURED'
        : 'DISABLED';

    const nextVersion = credentialsChanged ? Number(row.credentialVersion || 1) + 1 : Number(row.credentialVersion || 1);
    const now = new Date();
    const updatedData = {
      name: input.name?.trim() || row.name,
      isEnabled: nextEnabled,
      isConfigured: completeness.isConfigured,
      status: nextStatus,
      configJson: JSON.stringify(mergedConfig),
      credentialsEncrypted: sealed,
      credentialHintsJson: JSON.stringify(hints),
      credentialVersion: nextVersion,
      lastError: credentialsChanged ? null : row.lastError,
      updatedBy: actor.userId,
      updatedAt: now,
    };

    let saved: any;
    if (mode === 'DEV') {
      saved = { ...row, ...updatedData };
      this.devStore!.platformIntegrations.set(key, saved);
    } else {
      saved = await this.prisma.platformIntegration.update({
        where: { key },
        data: updatedData,
      });
    }

    await this.recordAudit({
      mode,
      integrationId: saved.id,
      integrationKey: key,
      action: credentialsChanged ? 'CREDENTIALS_ROTATED' : 'CONFIG_UPDATED',
      actor,
      status: 'SUCCESS',
      summary: credentialsChanged
        ? `Updated ${saved.name} settings and rotated credentials (v${nextVersion}).`
        : `Updated ${saved.name} configuration.`,
      changes: {
        name: saved.name,
        isEnabled: nextEnabled,
        config: mergedConfig,
        credentialKeysUpdated: Object.keys(input.credentials || {}).filter((k) => Boolean(input.credentials?.[k])),
        credentialVersion: nextVersion,
      },
      reason: input.reason,
    });

    return this.toSafeView(saved);
  }

  async toggleIntegration(
    key: string,
    enabled: boolean,
    actor: PlatformActor,
    reason: string,
    force = false,
  ) {
    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get(key)
        : await this.prisma.platformIntegration.findUnique({ where: { key } });
    if (!row) {
      throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: `Integration "${key}" not found.` });
    }

    if (!enabled && row.category === 'STORAGE') {
      if (row.isDefault) {
        throw new ConflictException({
          code: 'CANNOT_DISABLE_DEFAULT_STORAGE',
          message: 'Switch the default storage provider to another provider before disabling this one.',
        });
      }
      // Local files stay readable after LOCAL_STORAGE is disabled (it only stops new uploads), so the
      // active-file safeguard applies to remote providers only.
      const activeFileCount = key === 'LOCAL_STORAGE' ? 0 : await this.countActiveStorageFiles(key);
      if (activeFileCount > 0 && !force) {
        throw new ConflictException({
          code: 'ACTIVE_FILE_DEPENDENCIES',
          message: `Cannot disable "${row.name}" while ${activeFileCount} active file(s) still reference it. Confirm force-disable safeguard or keep it enabled for existing file downloads.`,
          activeFileCount,
        });
      }
    }

    const creds = this.openCredentials(key, row.credentialsEncrypted);
    const config = this.parseJson<Record<string, any>>(row.configJson, {});
    const completeness = this.computeCompleteness(key, config, creds);
    const nextStatus = !enabled
      ? 'DISABLED'
      : row.lastTestStatus === 'SUCCESS'
        ? 'CONNECTED'
        : completeness.isConfigured
          ? 'CONFIGURED'
          : 'FAILED';

    const updateData = {
      isEnabled: enabled,
      status: nextStatus,
      updatedBy: actor.userId,
      updatedAt: new Date(),
    };

    const saved =
      mode === 'DEV'
        ? (() => {
            const next = { ...row, ...updateData };
            this.devStore!.platformIntegrations.set(key, next);
            return next;
          })()
        : await this.prisma.platformIntegration.update({ where: { key }, data: updateData });

    await this.recordAudit({
      mode,
      integrationId: saved.id,
      integrationKey: key,
      action: enabled ? 'ENABLED' : 'DISABLED',
      actor,
      status: 'SUCCESS',
      summary: `${enabled ? 'Enabled' : 'Disabled'} ${saved.name}${force ? ' (force safeguard confirmed)' : ''}.`,
      changes: { isEnabled: enabled, force },
      reason,
    });

    return this.toSafeView(saved);
  }

  async setDefaultStorageProvider(key: string, actor: PlatformActor, reason: string) {
    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get(key)
        : await this.prisma.platformIntegration.findUnique({ where: { key } });
    if (!row || row.category !== 'STORAGE') {
      throw new BadRequestException({
        code: 'INVALID_STORAGE_PROVIDER',
        message: `"${key}" is not a valid active storage provider.`,
      });
    }
    const config = this.parseJson<Record<string, any>>(row.configJson, {});
    const creds = this.openCredentials(key, row.credentialsEncrypted);
    const completeness = this.computeCompleteness(key, config, creds);
    if (!row.isEnabled || !completeness.isConfigured) {
      throw new BadRequestException({
        code: 'STORAGE_PROVIDER_NOT_READY',
        message: `"${row.name}" must be enabled and completely configured before setting it as default storage.`,
      });
    }

    if (mode === 'DEV') {
      for (const [k, v] of this.devStore!.platformIntegrations.entries()) {
        if (v.category === 'STORAGE') {
          this.devStore!.platformIntegrations.set(k, {
            ...v,
            isDefault: k === key,
            updatedBy: actor.userId,
            updatedAt: new Date(),
          });
        }
      }
    } else {
      await this.prisma.$transaction([
        this.prisma.platformIntegration.updateMany({
          where: { category: 'STORAGE' },
          data: { isDefault: false },
        }),
        this.prisma.platformIntegration.update({
          where: { key },
          data: { isDefault: true, updatedBy: actor.userId },
        }),
      ]);
    }

    await this.recordAudit({
      mode,
      integrationId: row.id,
      integrationKey: key,
      action: 'DEFAULT_STORAGE_CHANGED',
      actor,
      status: 'SUCCESS',
      summary: `Set ${row.name} (${key}) as default platform storage provider; existing files remain accessible on their original providers.`,
      changes: { defaultStorageProvider: key },
      reason,
    });

    // Once a remote provider is the default, new uploads must never land on the server disk.
    if (key !== 'LOCAL_STORAGE' && (await this.isLocalUploadAllowed())) {
      await this.toggleIntegration(
        'LOCAL_STORAGE',
        false,
        actor,
        `Local uploads switched off automatically because ${row.name} is now the default storage. ${reason}`.trim(),
      );
    }

    return this.getIntegrationDetail(key);
  }

  async testConnection(key: string, actor: PlatformActor) {
    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get(key)
        : await this.prisma.platformIntegration.findUnique({ where: { key } });
    if (!row) {
      throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: `Integration "${key}" not found.` });
    }

    const config = this.parseJson<Record<string, any>>(row.configJson, {});
    const creds = this.openCredentials(key, row.credentialsEncrypted);
    const completeness = this.computeCompleteness(key, config, creds);
    const secretList = Object.values(creds);
    const now = new Date();
    let ok = false;
    let detail = '';
    let errorMsg: string | null = null;

    try {
      if (!completeness.isConfigured) {
        throw new Error(`Missing required fields: ${completeness.missingFields.join(', ')}.`);
      }

      if (key === 'LOCAL_STORAGE') {
        const driver = new LocalStorageDriver();
        const probeKey = `_healthcheck/atmp-probe-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`;
        await driver.putObject({
          key: probeKey,
          buffer: Buffer.from('atmp-local-storage-ok', 'utf8'),
          contentType: 'text/plain',
        });
        try {
          const head = await driver.headObject(probeKey);
          if (!head.exists) throw new Error('Local storage probe verification failed.');
        } finally {
          await driver.deleteObject(probeKey).catch(() => null);
        }
        ok = true;
        detail = 'Verified read/write/delete probe on local uploads volume.';
      } else if (key === 'CLOUDFLARE_R2') {
        const r2Config = this.buildR2ConfigObject(config, creds);
        const driver = new CloudflareR2Driver(r2Config);
        const probeKey = `${r2Config.pathPrefix ? `${r2Config.pathPrefix}/` : ''}_healthcheck/atmp-r2-test-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`;
        const probePayload = Buffer.from(`atmp-r2-healthcheck-${now.toISOString()}`, 'utf8');
        await driver.putObject({
          key: probeKey,
          buffer: probePayload,
          contentType: 'text/plain',
        });
        try {
          const head = await driver.headObject(probeKey);
          if (!head.exists) {
            throw new Error('Uploaded R2 test object was not found on HEAD verification.');
          }
          const downloaded = await driver.getObject(probeKey);
          if (!downloaded.equals(probePayload)) {
            throw new Error('Downloaded R2 test object content mismatch.');
          }
        } finally {
          await driver.deleteObject(probeKey).catch(() => null);
        }
        ok = true;
        detail = `Verified R2 put, head, get, and isolated cleanup on bucket "${r2Config.bucket}".`;
      } else if (key === 'GOOGLE_MAPS') {
        const serverApiKey = String(creds.serverApiKey || '').trim();
        const services = Array.isArray(config.enabledServices) ? config.enabledServices : [];
        const baseUrl = (process.env.GOOGLE_MAPS_API_BASE_URL || 'https://maps.googleapis.com').replace(/\/+$/, '');
        if (services.includes('ROUTES') && services.length === 1) {
          const res = await fetch(`${baseUrl}/directions/v2:computeRoutes`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Goog-Api-Key': serverApiKey,
              'X-Goog-FieldMask': 'routes.duration',
            },
            body: JSON.stringify({
              origin: { location: { latLng: { latitude: 37.422, longitude: -122.084 } } },
              destination: { location: { latLng: { latitude: 37.423, longitude: -122.086 } } },
            }),
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) {
            const txt = await res.text().catch(() => '');
            throw new Error(`Google Maps Routes API returned HTTP ${res.status}: ${txt}`);
          }
          ok = true;
          detail = 'Google Maps Routes API key verified cleanly.';
        } else {
          const endpoint = services.includes('PLACES') && !services.includes('GEOCODING')
            ? `${baseUrl}/maps/api/place/textsearch/json?query=Googleplex&key=${encodeURIComponent(serverApiKey)}`
            : `${baseUrl}/maps/api/geocode/json?address=1600+Amphitheatre+Parkway,+Mountain+View,+CA&key=${encodeURIComponent(serverApiKey)}`;
          const res = await fetch(endpoint, { signal: AbortSignal.timeout(10_000) });
          const json: any = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(`Google Maps API returned HTTP ${res.status}${json?.error_message ? `: ${json.error_message}` : ''}`);
          }
          if (json?.status && !['OK', 'ZERO_RESULTS'].includes(String(json.status))) {
            throw new Error(`Google Maps API status "${json.status}"${json.error_message ? `: ${json.error_message}` : ''}`);
          }
          ok = true;
          detail = `Google Maps server key verified (${json?.status || 'OK'}).`;
        }
      } else if (key === 'GOOGLE_OAUTH') {
        new URL(String(config.redirectUri || ''));
        const disc = await fetch('https://accounts.google.com/.well-known/openid-configuration', {
          redirect: 'manual',
          signal: AbortSignal.timeout(8_000),
        });
        if (!disc.ok) {
          throw new Error(`Google OIDC discovery returned HTTP ${disc.status}`);
        }
        const meta = (await disc.json().catch(() => ({}))) as { jwks_uri?: string };
        const jwksTarget = meta.jwks_uri || 'https://www.googleapis.com/oauth2/v3/certs';
        const parsedJwks = new URL(jwksTarget);
        if (parsedJwks.protocol !== 'https:' || !parsedJwks.hostname.endsWith('.googleapis.com')) {
          throw new Error('Unexpected Google OIDC JWKS host.');
        }
        const jwksRes = await fetch(jwksTarget, {
          redirect: 'manual',
          signal: AbortSignal.timeout(8_000),
        });
        if (!jwksRes.ok) {
          throw new Error(`Google JWKS endpoint returned HTTP ${jwksRes.status}`);
        }
        ok = true;
        detail = `Google OAuth credentials present (${String(config.clientId).slice(0, 12)}…) and Google OIDC discovery/JWKS reachable.`;
      } else if (key === 'GOOGLE_CALENDAR_OAUTH') {
        // Google checks the client before the code: invalid_grant proves the ID and secret belong together
        const tokenUrl =
          !isLocalRuntime()
            ? 'https://oauth2.googleapis.com/token'
            : process.env.GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';
        const res = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: 'intellix-connection-test',
            client_id: String(config.clientId || ''),
            client_secret: String(creds.clientSecret || ''),
            redirect_uri: String(config.redirectUri || '') || 'https://localhost/unused',
          }).toString(),
          redirect: 'manual',
          signal: AbortSignal.timeout(10_000),
        });
        const body: any = await res.json().catch(() => ({}));
        const err = String(body?.error || '');
        if (err === 'invalid_client' || err === 'unauthorized_client') {
          throw new Error('Google rejected the client ID or client secret. Copy both again from Google Cloud > APIs & Services > Credentials.');
        }
        if (err !== 'invalid_grant' && err !== 'redirect_uri_mismatch') {
          throw new Error(`Google answered unexpectedly (HTTP ${res.status}${err ? `, ${err}` : ''}).`);
        }
        ok = true;
        detail = `Google accepted the client ID and secret (${String(config.clientId).slice(0, 12)}…).`;
      } else if (key === 'INTELLIX_WHATSAPP') {
        const base = String(config.apiUrl || '').replace(/\/+$/, '');
        const parsedBase = new URL(base);
        if (!isLocalRuntime() && parsedBase.protocol !== 'https:') {
          throw new Error('IntellixAPI URL must use HTTPS outside local development.');
        }
        const ver = String(config.apiVersion || 'v19.0').replace(/[^A-Za-z0-9._-]/g, '');
        const pid = String(config.phoneNumberId || '').trim();
        const res = await fetch(`${base}/${ver}/${encodeURIComponent(pid)}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(Number(config.timeoutMs || 10_000)),
        });
        if (res.status === 401 || res.status === 403) {
          throw new Error(`IntellixAPI rejected credentials with HTTP ${res.status}. Verify access token and phoneNumberId.`);
        }
        if (res.status >= 500) {
          throw new Error(`IntellixAPI upstream error (HTTP ${res.status}).`);
        }
        ok = true;
        detail = res.ok
          ? `IntellixAPI WhatsApp phone ID ${pid} verified.`
          : `IntellixAPI endpoint reachable (HTTP ${res.status}) with configured credentials and template "${config.authTemplate}".`;
      } else if (key === 'TRANSACTIONAL_EMAIL_SMTP') {
        const mode = String(config.transportMode || 'SMTP').toUpperCase();
        if (mode === 'HTTP_API') {
          new URL(String(config.apiUrl || ''));
          ok = true;
          detail = `HTTP email endpoint configured for sender "${config.senderEmail}".`;
        } else {
          const smtpRes = await this.smtpTransport.testConnection({
            host: String(config.smtpHost || ''),
            port: Number(config.smtpPort || 587),
            username: String(config.username || '') || undefined,
            password: creds.smtpPassword || undefined,
            encryptionMode: (config.encryptionMode || 'STARTTLS') as SmtpEncryptionMode,
            senderEmail: String(config.senderEmail || ''),
            senderName: String(config.senderName || '') || undefined,
            replyToEmail: String(config.replyToEmail || '') || undefined,
            rejectUnauthorized: config.rejectUnauthorized !== false,
          });
          if (!smtpRes.ok) {
            throw new Error(smtpRes.message);
          }
          ok = true;
          detail = smtpRes.message;
        }
      } else {
        throw new Error(`Connection testing is not implemented for "${key}".`);
      }
    } catch (err) {
      ok = false;
      errorMsg = sanitizeIntegrationError(err, secretList);
    }

    const nextStatus = ok ? (row.isEnabled ? 'CONNECTED' : 'CONFIGURED') : 'FAILED';
    const patch = {
      status: nextStatus,
      isConfigured: completeness.isConfigured,
      lastTestedAt: now,
      lastConnectedAt: ok ? now : row.lastConnectedAt,
      lastTestStatus: ok ? 'SUCCESS' : 'FAILED',
      lastError: ok ? null : errorMsg,
      updatedBy: actor.userId,
      updatedAt: now,
    };

    const updatedRow =
      mode === 'DEV'
        ? (() => {
            const next = { ...row, ...patch };
            this.devStore!.platformIntegrations.set(key, next);
            return next;
          })()
        : await this.prisma.platformIntegration.update({ where: { key }, data: patch });

    await this.recordAudit({
      mode,
      integrationId: updatedRow.id,
      integrationKey: key,
      action: 'CONNECTION_TESTED',
      actor,
      status: ok ? 'SUCCESS' : 'FAILED',
      summary: ok ? detail : `Connection test failed: ${errorMsg}`,
      errorMessage: errorMsg,
      reason: 'Administrator initiated connection test',
    });

    return {
      ok,
      message: ok ? detail : errorMsg,
      integration: await this.toSafeView(updatedRow),
    };
  }

  async listAuditLogs(query: { integrationKey?: string; action?: string; status?: string; limit?: number; page?: number }) {
    const mode = await this.ensureSeeded();
    const limit = Math.max(1, Math.min(100, Number(query.limit || 25)));
    const page = Math.max(1, Number(query.page || 1));

    if (mode === 'DEV') {
      const filtered = this.devStore!.platformIntegrationLogs.filter((l) => {
        if (query.integrationKey && l.integrationKey !== query.integrationKey) return false;
        if (query.action && l.action !== query.action) return false;
        if (query.status && l.status !== query.status) return false;
        return true;
      });
      const start = (page - 1) * limit;
      return {
        items: filtered.slice(start, start + limit),
        meta: {
          total: filtered.length,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        },
      };
    }

    const where: any = {
      ...(query.integrationKey ? { integrationKey: query.integrationKey } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.platformIntegrationAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.platformIntegrationAuditLog.count({ where }),
    ]);
    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /** Server-internal only: builds decrypted Cloudflare R2 configuration when present. */
  buildR2ConfigObject(config: Record<string, any>, creds: Record<string, string>): CloudflareR2Config {
    return {
      endpoint: normalizeR2Endpoint(config.accountId, config.endpoint),
      bucket: String(config.bucketName || '').trim(),
      region: String(config.region || 'auto').trim() || 'auto',
      accessKeyId: String(creds.accessKeyId || '').trim(),
      secretAccessKey: String(creds.secretAccessKey || '').trim(),
      signedUrlExpirationSeconds: Number(config.signedUrlExpirationSeconds || 900),
      pathPrefix: String(config.pathPrefix || '').replace(/^\/+|\/+$/g, ''),
      publicUrl: String(config.publicUrl || '').trim() || undefined,
    };
  }

  /** Server-internal only: returns decrypted provider credentials and config for storage/maps/auth services. */
  async getInternalProvider(key: string): Promise<{
    key: string;
    isEnabled: boolean;
    isConfigured: boolean;
    isDefault: boolean;
    config: Record<string, any>;
    credentials: Record<string, string>;
  } | null> {
    try {
      const mode = await this.ensureSeeded();
      const row =
        mode === 'DEV'
          ? this.devStore!.platformIntegrations.get(key)
          : await this.prisma.platformIntegration.findUnique({ where: { key } });
      if (!row) return null;
      const config = this.parseJson<Record<string, any>>(row.configJson, {});
      const credentials = this.openCredentials(key, row.credentialsEncrypted);
      const completeness = this.computeCompleteness(key, config, credentials);
      return {
        key: row.key,
        isEnabled: Boolean(row.isEnabled),
        isConfigured: completeness.isConfigured,
        isDefault: Boolean(row.isDefault),
        config,
        credentials,
      };
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return null;
      throw err;
    }
  }

  /** Server-internal only: resolves the active default storage provider. */
  /**
   * The provider new uploads go to. Local disk is used only while the LOCAL_STORAGE integration is enabled
   * ("local uploads allowed"). When it is disabled and the default provider (e.g. Cloudflare R2) is missing,
   * disabled or incomplete, this throws STORAGE_PROVIDER_UNAVAILABLE instead of silently writing to disk.
   * Reading files already stored locally does not go through here and keeps working.
   */
  async getDefaultStorageProvider(): Promise<{
    key: string;
    config: Record<string, any>;
    credentials: Record<string, string>;
  }> {
    const localFallback = {
      key: 'LOCAL_STORAGE',
      config: { maxUploadSizeMb: 25, allowedFileTypes: [], signedUrlExpirationSeconds: 900 },
      credentials: {} as Record<string, string>,
    };
    const mode = await this.ensureSeeded();
    const rows =
      mode === 'DEV'
        ? Array.from(this.devStore!.platformIntegrations.values()).filter((r) => r.category === 'STORAGE')
        : await this.prisma.platformIntegration.findMany({ where: { category: 'STORAGE' } });
    if (rows.length === 0) return localFallback;

    const localRow = rows.find((r) => r.key === 'LOCAL_STORAGE');
    const localUploadsAllowed = localRow ? Boolean(localRow.isEnabled) : true;
    const useLocal = () => {
      if (!localUploadsAllowed) {
        this.logger.error(
          'No storage provider can take uploads: the default provider is unavailable and local uploads are disabled.',
        );
        throw storageProviderUnavailable();
      }
      const localConfig = localRow ? this.parseJson<Record<string, any>>(localRow.configJson, {}) : {};
      return { ...localFallback, config: { ...localFallback.config, ...localConfig } };
    };

    const preferred = rows.find((r) => r.isDefault && r.isEnabled);
    if (!preferred || preferred.key === 'LOCAL_STORAGE') {
      if (!preferred && rows.some((r) => r.isDefault)) {
        this.logger.warn('The default storage provider is disabled.');
      }
      return useLocal();
    }
    const config = this.parseJson<Record<string, any>>(preferred.configJson, {});
    const credentials = this.openCredentials(preferred.key, preferred.credentialsEncrypted);
    const completeness = this.computeCompleteness(preferred.key, config, credentials);
    if (!completeness.isConfigured) {
      this.logger.warn(`Default storage provider ${preferred.key} is not completely configured.`);
      return useLocal();
    }
    return { key: preferred.key, config, credentials };
  }

  /**
   * Storage state for Super Admin: where new uploads go, whether local uploads are still allowed, and how many
   * files still live on the server disk (to be moved with `storage:migrate-local-to-r2`). Reads only; the live
   * put/head/get/delete probe is the existing "test connection" action.
   */
  async getStorageStatus() {
    const localUploadsAllowed = await this.isLocalUploadAllowed();
    let uploadTarget: string | null = null;
    let uploadsAvailable = true;
    try {
      uploadTarget = (await this.getDefaultStorageProvider()).key;
    } catch {
      uploadsAvailable = false;
    }
    const r2 = await this.getInternalProvider('CLOUDFLARE_R2').catch(() => null);
    const r2Row =
      this.devStore?.isDevModeActive()
        ? this.devStore.platformIntegrations.get('CLOUDFLARE_R2')
        : await this.prisma.platformIntegration.findUnique({ where: { key: 'CLOUDFLARE_R2' } }).catch(() => null);
    return {
      uploadsAvailable,
      uploadTarget,
      localUploadsAllowed,
      filesStillOnLocalDisk: await this.countActiveStorageFiles('LOCAL_STORAGE'),
      cloudflareR2: {
        isEnabled: Boolean(r2?.isEnabled),
        isConfigured: Boolean(r2?.isConfigured),
        isDefault: Boolean(r2?.isDefault),
        lastTestStatus: r2Row?.lastTestStatus ?? null,
        lastTestedAt: r2Row?.lastTestedAt ? new Date(r2Row.lastTestedAt).toISOString() : null,
      },
    };
  }

  /** Whether new uploads may be written to the server disk (the LOCAL_STORAGE integration is enabled). */
  async isLocalUploadAllowed(): Promise<boolean> {
    const mode = await this.ensureSeeded();
    const row =
      mode === 'DEV'
        ? this.devStore!.platformIntegrations.get('LOCAL_STORAGE')
        : await this.prisma.platformIntegration.findUnique({ where: { key: 'LOCAL_STORAGE' } });
    return row ? Boolean(row.isEnabled) : true;
  }
}
