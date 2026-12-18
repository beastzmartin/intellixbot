import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { maskSecret } from '../../integrations/integration-crypto.util';
import {
  AiKeySource,
  AiPlatformConfig,
  AiWorkspaceConfig,
  DEFAULT_PLATFORM_CONFIG,
  DEFAULT_WORKSPACE_CONFIG,
  FEATURE_KEY_PATTERN,
  FEATURE_RULE_PATTERN,
  FeatureModelChoice,
  MODEL_ID_PATTERN,
} from '../core/ai.constants';
import {
  AI_ROUTING_STRATEGIES,
  AiRoutingStrategy,
  AiTransportProvider,
  PROVIDER_LABEL,
} from '../core/ai-provider';

const PLATFORM_ID = 'platform';
const platformAad = 'ai-platform-key:v1';
const workspaceAad = (workspaceId: string) => `ai-workspace-key:${workspaceId}:v1`;
// Groq keys use their own AADs, so a sealed value moved between providers or workspaces does not open
const groqPlatformAad = 'ai-platform-groq-key:v1';
const groqWorkspaceAad = (workspaceId: string) => `ai-workspace-groq-key:${workspaceId}:v1`;

const strategy = (v: unknown, def: AiRoutingStrategy): AiRoutingStrategy =>
  typeof v === 'string' && (AI_ROUTING_STRATEGIES as readonly string[]).includes(v)
    ? (v as AiRoutingStrategy)
    : def;

type Raw = Record<string, unknown>;

function parse(raw: string | null | undefined): Raw {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const int = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const money = (v: unknown, def: number | null): number | null => {
  if (v === null) return null;
  const n = Number(v);
  return v === undefined || !Number.isFinite(n)
    ? def
    : Math.max(0, Math.round(n * 1_000_000) / 1_000_000);
};
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const models = (v: unknown, def: string[]) =>
  Array.isArray(v)
    ? [
        ...new Set(v.filter((m): m is string => typeof m === 'string' && MODEL_ID_PATTERN.test(m))),
      ].slice(0, 20)
    : def;
const slugs = (v: unknown) =>
  Array.isArray(v)
    ? v
        .filter((s): s is string => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(s))
        .slice(0, 20)
    : [];
const model = (v: unknown, def: string | null) =>
  typeof v === 'string' && MODEL_ID_PATTERN.test(v) ? v : def;

function featureModels(v: unknown): Record<string, FeatureModelChoice> {
  const out: Record<string, FeatureModelChoice> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, c] of Object.entries(v as Record<string, Raw | null>)) {
    if (
      !FEATURE_KEY_PATTERN.test(k) ||
      !c ||
      typeof c !== 'object' ||
      !MODEL_ID_PATTERN.test(String(c.model || ''))
    )
      continue;
    out[k] = { model: String(c.model), fallbacks: models(c.fallbacks, []) };
  }
  return out;
}

export function featureRules(v: unknown): string[] {
  return Array.isArray(v)
    ? [
        ...new Set(
          v.filter((r): r is string => typeof r === 'string' && FEATURE_RULE_PATTERN.test(r)),
        ),
      ].slice(0, 50)
    : [];
}

export function featureLimits(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [rule, n] of Object.entries(v as Raw).slice(0, 50)) {
    const limit = Number(n);
    if (!FEATURE_RULE_PATTERN.test(rule) || n === null || !Number.isFinite(limit)) continue;
    out[rule] = Math.min(100_000, Math.max(0, Math.round(limit)));
  }
  return out;
}

const VOICE_CODES = new Set(['auto', 'en', 'hi', 'hinglish', 'as', 'bn']);

/** Known voice language codes only; an empty or invalid list falls back to the default. */
export function voiceLanguageCodes(v: unknown, fallback: string[]): string[] {
  if (!Array.isArray(v)) return [...fallback];
  const out = [
    ...new Set(v.filter((c): c is string => typeof c === 'string' && VOICE_CODES.has(c))),
  ];
  return out.length ? out : [...fallback];
}

/** Coerces stored or submitted settings into a complete, bounded configuration. */
export function normalizePlatformConfig(raw: Raw): AiPlatformConfig {
  const d = DEFAULT_PLATFORM_CONFIG;
  const p: Raw = raw.provider && typeof raw.provider === 'object' ? (raw.provider as Raw) : {};
  return {
    enabled: bool(raw.enabled, d.enabled),
    defaultTextModel: model(raw.defaultTextModel, d.defaultTextModel)!,
    textFallbackModels: models(raw.textFallbackModels, d.textFallbackModels),
    defaultTranscriptionModel: model(raw.defaultTranscriptionModel, d.defaultTranscriptionModel)!,
    transcriptionFallbackModels: models(
      raw.transcriptionFallbackModels,
      d.transcriptionFallbackModels,
    ),
    transcriptionPaidFallback: bool(raw.transcriptionPaidFallback, d.transcriptionPaidFallback),
    transcriptionEnabled: bool(raw.transcriptionEnabled, d.transcriptionEnabled),
    deviceDictationEnabled: bool(raw.deviceDictationEnabled, d.deviceDictationEnabled),
    voiceLanguages: voiceLanguageCodes(raw.voiceLanguages, d.voiceLanguages),
    maxConcurrentTranscriptions: int(
      raw.maxConcurrentTranscriptions,
      d.maxConcurrentTranscriptions,
      1,
      64,
    ),
    transcriptionQueueLimit: int(raw.transcriptionQueueLimit, d.transcriptionQueueLimit, 0, 500),
    allowedTextModels: models(raw.allowedTextModels, []),
    allowedTranscriptionModels: models(raw.allowedTranscriptionModels, []),
    featureModels: featureModels(raw.featureModels),
    provider: {
      order: slugs(p.order),
      ignore: slugs(p.ignore),
      allowFallbacks: bool(p.allowFallbacks, d.provider.allowFallbacks),
      dataCollection: p.dataCollection === 'deny' ? 'deny' : 'allow',
      sort: p.sort === 'price' || p.sort === 'throughput' || p.sort === 'latency' ? p.sort : null,
    },
    requestTimeoutMs: int(raw.requestTimeoutMs, d.requestTimeoutMs, 1_000, 300_000),
    transcriptionTimeoutMs: int(
      raw.transcriptionTimeoutMs,
      d.transcriptionTimeoutMs,
      1_000,
      600_000,
    ),
    maxRetries: int(raw.maxRetries, d.maxRetries, 0, 5),
    retryBaseDelayMs: int(raw.retryBaseDelayMs, d.retryBaseDelayMs, 0, 10_000),
    maxOutputTokens: int(raw.maxOutputTokens, d.maxOutputTokens, 64, 32_000),
    maxInputChars: int(raw.maxInputChars, d.maxInputChars, 500, 400_000),
    cacheTtlSeconds: int(raw.cacheTtlSeconds, d.cacheTtlSeconds, 0, 30 * 86_400),
    perUserPerMinute: int(raw.perUserPerMinute, d.perUserPerMinute, 1, 10_000),
    perWorkspacePerMinute: int(raw.perWorkspacePerMinute, d.perWorkspacePerMinute, 1, 100_000),
    defaultWorkspaceMonthlyBudgetUsd: money(
      raw.defaultWorkspaceMonthlyBudgetUsd,
      d.defaultWorkspaceMonthlyBudgetUsd,
    ),
    platformMonthlyBudgetUsd: money(raw.platformMonthlyBudgetUsd, d.platformMonthlyBudgetUsd),
    maxAudioBytes: int(raw.maxAudioBytes, d.maxAudioBytes, 10_000, 25 * 1024 * 1024),
    maxAudioSeconds: int(raw.maxAudioSeconds, d.maxAudioSeconds, 5, 7_200),
    allowWorkspaceKeys: bool(raw.allowWorkspaceKeys, d.allowWorkspaceKeys),
    allowedPlanCodes: Array.isArray(raw.allowedPlanCodes)
      ? raw.allowedPlanCodes.filter((c: unknown) => typeof c === 'string').slice(0, 50)
      : [],
    catalogRefreshHours: int(raw.catalogRefreshHours, d.catalogRefreshHours, 1, 168),
    disabledFeatures: featureRules(raw.disabledFeatures),
    featureDailyLimits: featureLimits(raw.featureDailyLimits),
    routingStrategy: strategy(raw.routingStrategy, d.routingStrategy),
    providers: providerSwitches(raw.providers, d.providers),
    crossProviderFallback: bool(raw.crossProviderFallback, d.crossProviderFallback),
    textPaidFallback: bool(raw.textPaidFallback, d.textPaidFallback),
    allowWorkspaceProviderChoice: bool(
      raw.allowWorkspaceProviderChoice,
      d.allowWorkspaceProviderChoice,
    ),
    speechEnabled: bool(raw.speechEnabled, d.speechEnabled),
    defaultSpeechModel: model(raw.defaultSpeechModel, d.defaultSpeechModel),
    defaultSpeechVoice:
      typeof raw.defaultSpeechVoice === 'string' &&
      /^[a-z][a-z0-9_-]{0,39}$/i.test(raw.defaultSpeechVoice)
        ? raw.defaultSpeechVoice
        : d.defaultSpeechVoice,
    toolsEnabled: bool(raw.toolsEnabled, d.toolsEnabled),
    visionEnabled: bool(raw.visionEnabled, d.visionEnabled),
    defaultVisionModel: model(raw.defaultVisionModel, d.defaultVisionModel),
    maxImagesPerRequest: int(raw.maxImagesPerRequest, d.maxImagesPerRequest, 1, 10),
    maxImageBytes: int(raw.maxImageBytes, d.maxImageBytes, 64 * 1024, 20 * 1024 * 1024),
    agentDeadlineMs: int(raw.agentDeadlineMs, d.agentDeadlineMs, 5_000, 90_000),
    maxToolHops: int(raw.maxToolHops, d.maxToolHops, 1, 3),
  };
}

function providerSwitches(
  v: unknown,
  def: AiPlatformConfig['providers'],
): AiPlatformConfig['providers'] {
  const r = v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {};
  const one = (k: AiTransportProvider) => {
    const x = r[k] && typeof r[k] === 'object' ? (r[k] as Raw) : {};
    return { enabled: bool(x.enabled, def[k].enabled) };
  };
  return { OPENROUTER: one('OPENROUTER'), GROQ: one('GROQ') };
}

export function normalizeWorkspaceConfig(raw: Raw): AiWorkspaceConfig {
  const d = DEFAULT_WORKSPACE_CONFIG;
  return {
    enabled: bool(raw.enabled, d.enabled),
    monthlyBudgetUsd: money(raw.monthlyBudgetUsd, d.monthlyBudgetUsd),
    perUserDailyRequests:
      raw.perUserDailyRequests === null || raw.perUserDailyRequests === undefined
        ? null
        : int(raw.perUserDailyRequests, 0, 0, 100_000),
    textModel: model(raw.textModel, null),
    transcriptionModel: model(raw.transcriptionModel, null),
    featureModels: featureModels(raw.featureModels),
    cacheEnabled: bool(raw.cacheEnabled, d.cacheEnabled),
    requireOwnKey: bool(raw.requireOwnKey, d.requireOwnKey),
    dataCollection:
      raw.dataCollection === 'deny' || raw.dataCollection === 'allow' ? raw.dataCollection : null,
    voiceProcessing: raw.voiceProcessing === 'DEVICE_ONLY' ? 'DEVICE_ONLY' : d.voiceProcessing,
    disabledFeatures: featureRules(raw.disabledFeatures),
    featureDailyLimits: featureLimits(raw.featureDailyLimits),
    providerPreference: strategy(raw.providerPreference, d.providerPreference),
  };
}

export interface ResolvedKey {
  apiKey: string;
  source: AiKeySource;
}

/** Credential for one provider in one workspace, or why there is none. */
export type ProviderCredential =
  | { ok: true; provider: AiTransportProvider; apiKey: string; source: AiKeySource }
  | { ok: false; provider: AiTransportProvider; reason: 'NONE' | 'DISABLED' | 'BYOK_ONLY' };

export type KeyVerification = 'NONE' | 'UNVERIFIED' | 'VERIFIED' | 'FAILED';

/** Credential metadata as administrators see it. Never contains the key. */
export interface CredentialStatus {
  provider: AiTransportProvider;
  owner: 'PLATFORM' | 'WORKSPACE';
  configured: boolean;
  origin: 'DATABASE' | 'ENVIRONMENT' | null;
  hint: string | null;
  status: KeyVerification;
  verifiedAt: Date | null;
  lastError: string | null;
  disabledAt: Date | null;
  rotatedAt: Date | null;
}

/**
 * Platform and workspace AI settings and OpenRouter keys. Keys are sealed with AES-256-GCM; the workspace key is
 * bound to its workspace id (AAD), so a sealed value copied to another workspace does not open.
 */
@Injectable()
export class AiSettingsService {
  private readonly logger = new Logger(AiSettingsService.name);
  private platformCache: {
    at: number;
    row: Awaited<ReturnType<AiSettingsService['loadPlatformRow']>>;
  } | null = null;

  constructor(
    readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
  ) {}

  private async loadPlatformRow() {
    const found = await this.prisma.aiPlatformSettings.findUnique({ where: { id: PLATFORM_ID } });
    if (found) return found;
    try {
      return await this.prisma.aiPlatformSettings.create({ data: { id: PLATFORM_ID } });
    } catch (err) {
      // Two first reads at once on a fresh database: the other one created the row
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        return this.prisma.aiPlatformSettings.findUniqueOrThrow({ where: { id: PLATFORM_ID } });
      throw err;
    }
  }

  /** Writes to the platform row, creating it first if it is missing (fresh or restored database). */
  async updatePlatformRow(data: Prisma.AiPlatformSettingsUpdateInput) {
    await this.prisma.aiPlatformSettings.upsert({
      where: { id: PLATFORM_ID },
      create: { id: PLATFORM_ID, ...(data as Prisma.AiPlatformSettingsCreateInput) },
      update: data,
    });
    this.invalidate();
  }

  async platformRow() {
    if (this.platformCache && Date.now() - this.platformCache.at < 5_000)
      return this.platformCache.row;
    const row = await this.loadPlatformRow();
    this.platformCache = { at: Date.now(), row };
    return row;
  }

  invalidate() {
    this.platformCache = null;
  }

  async platformConfig(): Promise<AiPlatformConfig> {
    return normalizePlatformConfig(parse((await this.platformRow()).configJson));
  }

  async savePlatformConfig(config: AiPlatformConfig, userId: string | null) {
    await this.updatePlatformRow({ configJson: JSON.stringify(config), updatedBy: userId });
    this.invalidate();
  }

  async workspaceRow(workspaceId: string) {
    return this.prisma.aiWorkspaceSettings.findUnique({ where: { workspaceId } });
  }

  async workspaceConfig(workspaceId: string): Promise<AiWorkspaceConfig> {
    return normalizeWorkspaceConfig(parse((await this.workspaceRow(workspaceId))?.configJson));
  }

  async saveWorkspaceConfig(workspaceId: string, config: AiWorkspaceConfig, userId: string) {
    const json = JSON.stringify(config);
    await this.prisma.aiWorkspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, configJson: json, updatedBy: userId },
      update: { configJson: json, updatedBy: userId },
    });
  }

  // ---- keys -----------------------------------------------------------------------------------------------

  async setPlatformKey(apiKey: string | null, userId: string | null) {
    await this.updatePlatformRow(
      apiKey
        ? {
            apiKeyEncrypted: this.secretBox.seal(apiKey, platformAad),
            apiKeyHint: maskSecret(apiKey),
            apiKeyVerifiedAt: null,
            updatedBy: userId,
          }
        : { apiKeyEncrypted: null, apiKeyHint: null, apiKeyVerifiedAt: null, updatedBy: userId },
    );
    this.invalidate();
  }

  async markPlatformKeyVerified() {
    await this.updatePlatformRow({ apiKeyVerifiedAt: new Date() });
    this.invalidate();
  }

  async setWorkspaceKey(workspaceId: string, apiKey: string | null, userId: string) {
    const data = apiKey
      ? {
          apiKeyEncrypted: this.secretBox.seal(apiKey, workspaceAad(workspaceId)),
          apiKeyHint: maskSecret(apiKey),
          apiKeyVerifiedAt: null,
          updatedBy: userId,
        }
      : { apiKeyEncrypted: null, apiKeyHint: null, apiKeyVerifiedAt: null, updatedBy: userId };
    await this.prisma.aiWorkspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, ...data },
      update: data,
    });
  }

  async markWorkspaceKeyVerified(workspaceId: string) {
    await this.prisma.aiWorkspaceSettings.update({
      where: { workspaceId },
      data: { apiKeyVerifiedAt: new Date() },
    });
  }

  /** The platform key from the database, else from OPENROUTER_API_KEY. */
  async platformKey(): Promise<{ apiKey: string; origin: 'DATABASE' | 'ENVIRONMENT' } | null> {
    const row = await this.platformRow();
    // Switched off in the control center: no platform key at all (the environment fallback included)
    if (row.apiKeyDisabledAt) return null;
    if (row.apiKeyEncrypted) {
      try {
        return {
          apiKey: this.secretBox.open(row.apiKeyEncrypted, platformAad),
          origin: 'DATABASE',
        };
      } catch {
        this.logger.error(
          'The stored OpenRouter platform key could not be decrypted (encryption key changed?)',
        );
      }
    }
    const env = (process.env.OPENROUTER_API_KEY || '').trim();
    return env ? { apiKey: env, origin: 'ENVIRONMENT' } : null;
  }

  async workspaceKey(workspaceId: string): Promise<string | null> {
    const row = await this.workspaceRow(workspaceId);
    if (!row?.apiKeyEncrypted) return null;
    try {
      return this.secretBox.open(row.apiKeyEncrypted, workspaceAad(workspaceId));
    } catch {
      this.logger.error(`The OpenRouter key of workspace ${workspaceId} could not be decrypted`);
      return null;
    }
  }

  /** Which key a request in this workspace uses: the workspace's own (when allowed) or the platform key. */
  async resolveKey(
    workspaceId: string | null,
    platform: AiPlatformConfig,
    workspace: AiWorkspaceConfig | null,
  ): Promise<ResolvedKey | null> {
    if (workspaceId && platform.allowWorkspaceKeys) {
      const own = await this.workspaceKey(workspaceId);
      if (own) return { apiKey: own, source: 'WORKSPACE' };
    }
    if (workspace?.requireOwnKey) return null;
    const p = await this.platformKey();
    return p ? { apiKey: p.apiKey, source: 'PLATFORM' } : null;
  }

  // ---- multi-provider credentials ---------------------------------------------------------------------------

  private groqEnvKey(): string {
    return (process.env.GROQ_API_KEY || '').trim();
  }

  /** The platform-managed key of a provider (database first, then environment); null when absent or disabled. */
  async platformProviderKey(
    provider: AiTransportProvider,
  ): Promise<{ apiKey: string; origin: 'DATABASE' | 'ENVIRONMENT' } | null> {
    if (provider === 'OPENROUTER') return this.platformKey();
    const row = await this.platformRow();
    if (row.groqKeyDisabledAt) return null;
    if (row.groqKeyEncrypted) {
      try {
        return {
          apiKey: this.secretBox.open(row.groqKeyEncrypted, groqPlatformAad),
          origin: 'DATABASE',
        };
      } catch {
        this.logger.error(
          'The stored Groq platform key could not be decrypted (encryption key changed?)',
        );
        return null;
      }
    }
    const env = this.groqEnvKey();
    return env ? { apiKey: env, origin: 'ENVIRONMENT' } : null;
  }

  /**
   * A workspace's own (BYOK) key for a provider. `disabled` when saved but switched off. A value that does not open
   * (sealed for another workspace, or the encryption key changed) counts as no key, as it always has.
   */
  async workspaceProviderKey(
    workspaceId: string,
    provider: AiTransportProvider,
  ): Promise<{ apiKey: string } | { disabled: true } | null> {
    const row = await this.workspaceRow(workspaceId);
    if (!row) return null;
    if (provider === 'OPENROUTER') {
      if (!row.apiKeyEncrypted) return null;
      const key = await this.workspaceKey(workspaceId);
      if (!key) return null;
      return row.apiKeyDisabledAt ? { disabled: true } : { apiKey: key };
    }
    if (!row.groqKeyEncrypted) return null;
    let key: string;
    try {
      key = this.secretBox.open(row.groqKeyEncrypted, groqWorkspaceAad(workspaceId));
    } catch {
      this.logger.error(`The Groq key of workspace ${workspaceId} could not be decrypted`);
      return null;
    }
    return row.groqKeyDisabledAt ? { disabled: true } : { apiKey: key };
  }

  /** True when the workspace has a usable or switched-off own key for any provider. */
  async workspaceHasByok(workspaceId: string): Promise<boolean> {
    for (const p of ['OPENROUTER', 'GROQ'] as const)
      if (await this.workspaceProviderKey(workspaceId, p)) return true;
    return false;
  }

  /**
   * The credential a request in this workspace uses for a provider. A workspace that brought any own key (or
   * requires its own key) runs only on its own keys: it never falls back to platform-funded credentials.
   */
  async resolveProviderCredential(
    workspaceId: string | null,
    platform: AiPlatformConfig,
    workspace: AiWorkspaceConfig | null,
    provider: AiTransportProvider,
  ): Promise<ProviderCredential> {
    if (workspaceId && platform.allowWorkspaceKeys) {
      const own = await this.workspaceProviderKey(workspaceId, provider);
      if (own && 'apiKey' in own)
        return { ok: true, provider, apiKey: own.apiKey, source: 'WORKSPACE' };
      if (own && 'disabled' in own) return { ok: false, provider, reason: 'DISABLED' };
      if (await this.workspaceHasByok(workspaceId))
        return { ok: false, provider, reason: 'BYOK_ONLY' };
    }
    if (workspace?.requireOwnKey) return { ok: false, provider, reason: 'BYOK_ONLY' };
    const p = await this.platformProviderKey(provider);
    return p
      ? { ok: true, provider, apiKey: p.apiKey, source: 'PLATFORM' }
      : { ok: false, provider, reason: 'NONE' };
  }

  async setPlatformProviderKey(
    provider: AiTransportProvider,
    apiKey: string | null,
    userId: string | null,
  ) {
    if (provider === 'OPENROUTER') {
      await this.setPlatformKey(apiKey, userId);
      if (apiKey) await this.updatePlatformRow({ apiKeyRotatedAt: new Date() });
      return;
    }
    await this.updatePlatformRow(
      apiKey
        ? {
            groqKeyEncrypted: this.secretBox.seal(apiKey, groqPlatformAad),
            groqKeyHint: maskSecret(apiKey),
            groqKeyStatus: 'UNVERIFIED',
            groqKeyVerifiedAt: null,
            groqKeyLastError: null,
            groqKeyRotatedAt: new Date(),
            groqKeyUpdatedBy: userId,
          }
        : {
            groqKeyEncrypted: null,
            groqKeyHint: null,
            groqKeyStatus: 'NONE',
            groqKeyVerifiedAt: null,
            groqKeyLastError: null,
            groqKeyUpdatedBy: userId,
          },
    );
  }

  async setPlatformProviderKeyDisabled(provider: AiTransportProvider, disabled: boolean) {
    await this.updatePlatformRow(
      provider === 'OPENROUTER'
        ? { apiKeyDisabledAt: disabled ? new Date() : null }
        : { groqKeyDisabledAt: disabled ? new Date() : null },
    );
  }

  /** Records a connectivity check. The error text is the engine's sanitised message, never the provider body. */
  async recordPlatformProviderCheck(provider: AiTransportProvider, ok: boolean, error?: string) {
    if (provider === 'OPENROUTER') {
      if (ok) await this.markPlatformKeyVerified();
      return;
    }
    await this.updatePlatformRow(
      ok
        ? { groqKeyStatus: 'VERIFIED', groqKeyVerifiedAt: new Date(), groqKeyLastError: null }
        : { groqKeyStatus: 'FAILED', groqKeyLastError: (error || 'Check failed').slice(0, 300) },
    );
  }

  async setWorkspaceProviderKey(
    workspaceId: string,
    provider: AiTransportProvider,
    apiKey: string | null,
    userId: string,
  ) {
    if (provider === 'OPENROUTER') {
      await this.setWorkspaceKey(workspaceId, apiKey, userId);
      await this.prisma.aiWorkspaceSettings.update({
        where: { workspaceId },
        data: { apiKeyDisabledAt: null, apiKeyRotatedAt: apiKey ? new Date() : null },
      });
      return;
    }
    const data = apiKey
      ? {
          groqKeyEncrypted: this.secretBox.seal(apiKey, groqWorkspaceAad(workspaceId)),
          groqKeyHint: maskSecret(apiKey),
          groqKeyStatus: 'UNVERIFIED',
          groqKeyVerifiedAt: null,
          groqKeyLastError: null,
          groqKeyDisabledAt: null,
          groqKeyRotatedAt: new Date(),
          groqKeyUpdatedBy: userId,
        }
      : {
          groqKeyEncrypted: null,
          groqKeyHint: null,
          groqKeyStatus: 'NONE',
          groqKeyVerifiedAt: null,
          groqKeyLastError: null,
          groqKeyDisabledAt: null,
          groqKeyUpdatedBy: userId,
        };
    await this.prisma.aiWorkspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, ...data },
      update: data,
    });
  }

  async setWorkspaceProviderKeyDisabled(
    workspaceId: string,
    provider: AiTransportProvider,
    disabled: boolean,
  ) {
    await this.prisma.aiWorkspaceSettings.update({
      where: { workspaceId },
      data:
        provider === 'OPENROUTER'
          ? { apiKeyDisabledAt: disabled ? new Date() : null }
          : { groqKeyDisabledAt: disabled ? new Date() : null },
    });
  }

  async recordWorkspaceProviderCheck(
    workspaceId: string,
    provider: AiTransportProvider,
    ok: boolean,
    error?: string,
  ) {
    if (provider === 'OPENROUTER') {
      if (ok) await this.markWorkspaceKeyVerified(workspaceId);
      return;
    }
    await this.prisma.aiWorkspaceSettings.update({
      where: { workspaceId },
      data: ok
        ? { groqKeyStatus: 'VERIFIED', groqKeyVerifiedAt: new Date(), groqKeyLastError: null }
        : { groqKeyStatus: 'FAILED', groqKeyLastError: (error || 'Check failed').slice(0, 300) },
    });
  }

  /** Platform credential metadata for every provider (administrators only). */
  async platformCredentialStatus(): Promise<CredentialStatus[]> {
    const row = await this.platformRow();
    const orEnv = Boolean((process.env.OPENROUTER_API_KEY || '').trim());
    const groqEnv = Boolean(this.groqEnvKey());
    return [
      {
        provider: 'OPENROUTER',
        owner: 'PLATFORM',
        configured: (Boolean(row.apiKeyEncrypted) || orEnv) && !row.apiKeyDisabledAt,
        origin: row.apiKeyEncrypted ? 'DATABASE' : orEnv ? 'ENVIRONMENT' : null,
        hint: row.apiKeyHint,
        status: row.apiKeyVerifiedAt
          ? 'VERIFIED'
          : row.apiKeyEncrypted || orEnv
            ? 'UNVERIFIED'
            : 'NONE',
        verifiedAt: row.apiKeyVerifiedAt,
        lastError: null,
        disabledAt: row.apiKeyDisabledAt,
        rotatedAt: row.apiKeyRotatedAt,
      },
      {
        provider: 'GROQ',
        owner: 'PLATFORM',
        configured: (Boolean(row.groqKeyEncrypted) || groqEnv) && !row.groqKeyDisabledAt,
        origin: row.groqKeyEncrypted ? 'DATABASE' : groqEnv ? 'ENVIRONMENT' : null,
        hint: row.groqKeyHint,
        status: row.groqKeyEncrypted
          ? (row.groqKeyStatus as KeyVerification)
          : groqEnv
            ? 'UNVERIFIED'
            : 'NONE',
        verifiedAt: row.groqKeyVerifiedAt,
        lastError: row.groqKeyLastError,
        disabledAt: row.groqKeyDisabledAt,
        rotatedAt: row.groqKeyRotatedAt,
      },
    ];
  }

  /** A workspace's own credential metadata per provider. Platform credentials are never included. */
  async workspaceCredentialStatus(workspaceId: string): Promise<CredentialStatus[]> {
    const ws = await this.workspaceRow(workspaceId);
    return [
      {
        provider: 'OPENROUTER',
        owner: 'WORKSPACE',
        configured: Boolean(ws?.apiKeyEncrypted) && !ws?.apiKeyDisabledAt,
        origin: ws?.apiKeyEncrypted ? 'DATABASE' : null,
        hint: ws?.apiKeyHint || null,
        status: ws?.apiKeyVerifiedAt ? 'VERIFIED' : ws?.apiKeyEncrypted ? 'UNVERIFIED' : 'NONE',
        verifiedAt: ws?.apiKeyVerifiedAt || null,
        lastError: null,
        disabledAt: ws?.apiKeyDisabledAt || null,
        rotatedAt: ws?.apiKeyRotatedAt || null,
      },
      {
        provider: 'GROQ',
        owner: 'WORKSPACE',
        configured: Boolean(ws?.groqKeyEncrypted) && !ws?.groqKeyDisabledAt,
        origin: ws?.groqKeyEncrypted ? 'DATABASE' : null,
        hint: ws?.groqKeyHint || null,
        status: (ws?.groqKeyStatus as KeyVerification) || 'NONE',
        verifiedAt: ws?.groqKeyVerifiedAt || null,
        lastError: ws?.groqKeyLastError || null,
        disabledAt: ws?.groqKeyDisabledAt || null,
        rotatedAt: ws?.groqKeyRotatedAt || null,
      },
    ];
  }

  /** Human sentence for a missing credential (no key material). */
  static credentialRefusal(c: Extract<ProviderCredential, { ok: false }>): string {
    const label = PROVIDER_LABEL[c.provider];
    if (c.reason === 'DISABLED') return `This workspace's own ${label} key is switched off.`;
    if (c.reason === 'BYOK_ONLY')
      return `This workspace uses its own AI keys, and none is saved for ${label}.`;
    return `AI is not set up yet: no ${label} key is configured.`;
  }

  /** Platform key status for administrators: where the key comes from and its masked hint. */
  async keyStatus() {
    const row = await this.platformRow();
    const envKey = Boolean((process.env.OPENROUTER_API_KEY || '').trim());
    return {
      platform: {
        configured: (Boolean(row.apiKeyEncrypted) || envKey) && !row.apiKeyDisabledAt,
        origin: (row.apiKeyEncrypted ? 'DATABASE' : envKey ? 'ENVIRONMENT' : null) as
          'DATABASE' | 'ENVIRONMENT' | null,
        hint: row.apiKeyHint,
        verifiedAt: row.apiKeyVerifiedAt,
        disabledAt: row.apiKeyDisabledAt,
      },
    };
  }

  /** Key status as a workspace sees it: whether a platform key exists, and its own key's masked hint. */
  async workspaceKeyStatus(workspaceId: string) {
    const { platform } = await this.keyStatus();
    const ws = await this.workspaceRow(workspaceId);
    const row = await this.platformRow();
    const groqPlatform =
      (Boolean(row.groqKeyEncrypted) || Boolean(this.groqEnvKey())) && !row.groqKeyDisabledAt;
    return {
      platform: { configured: platform.configured, groqConfigured: groqPlatform },
      workspace: {
        configured: Boolean(ws?.apiKeyEncrypted),
        hint: ws?.apiKeyHint || null,
        verifiedAt: ws?.apiKeyVerifiedAt || null,
      },
      workspaceGroq: {
        configured: Boolean(ws?.groqKeyEncrypted) && !ws?.groqKeyDisabledAt,
        hint: ws?.groqKeyHint || null,
        status: (ws?.groqKeyStatus as KeyVerification) || 'NONE',
        verifiedAt: ws?.groqKeyVerifiedAt || null,
      },
    };
  }
}
