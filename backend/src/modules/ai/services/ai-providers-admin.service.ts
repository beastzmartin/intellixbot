import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { AiPlatformConfig, MODEL_ID_PATTERN } from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import {
  AI_TRANSPORT_PROVIDERS,
  AiRoutingStrategy,
  AiTransportProvider,
  KeyCheck,
  ModelCapabilities,
  PROVIDER_LABEL,
} from '../core/ai-provider';
import { AiProviderRegistry } from '../providers/ai-provider.registry';
import { definedOnly } from './ai-admin.service';
import { AiCatalogService } from './ai-catalog.service';
import { AiEngineService } from './ai-engine.service';
import {
  AiSettingsService,
  normalizePlatformConfig,
  normalizeWorkspaceConfig,
} from './ai-settings.service';

const hint = (key: string) => `…${key.slice(-4)}`;
/** USD per million tokens → USD per token, as the decimal string the catalog stores. */
const perToken = (perMillion: number | null | undefined): string => {
  if (perMillion === null || perMillion === undefined) return '0';
  if (!Number.isFinite(perMillion) || perMillion < 0 || perMillion > 10_000)
    throw new BadRequestException({
      code: 'AI_PRICE_INVALID',
      message: 'Enter a price per million tokens between 0 and 10,000 USD.',
    });
  return (perMillion / 1_000_000).toFixed(15).replace(/0+$/, '').replace(/\.$/, '') || '0';
};

export interface RoutingPatch {
  routingStrategy?: AiRoutingStrategy;
  crossProviderFallback?: boolean;
  textPaidFallback?: boolean;
  allowWorkspaceProviderChoice?: boolean;
  providers?: Partial<Record<AiTransportProvider, { enabled: boolean }>>;
}

/**
 * Platform administration of AI providers (Groq integration, Part 01): per-provider platform keys, workspace BYOK
 * keys (set by platform administrators, since workspace AI settings are platform-managed), connectivity checks,
 * provider catalog sync, administrator prices for models whose provider publishes none, capability overrides and
 * provider routing policy. Keys are verified before they are saved and are never returned; every change is audited.
 */
@Injectable()
export class AiProvidersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly catalog: AiCatalogService,
    private readonly registry: AiProviderRegistry,
    private readonly engine: AiEngineService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  private async recordKeyEvent(input: {
    provider: AiTransportProvider;
    scope: 'PLATFORM' | 'WORKSPACE';
    scopeId?: string | null;
    action: string;
    hint?: string | null;
    outcome?: string | null;
    actorId?: string | null;
  }) {
    await this.prisma.aiKeyEvent
      .create({
        data: {
          provider: input.provider,
          scope: input.scope,
          scopeId: input.scopeId ?? null,
          action: input.action,
          hint: input.hint ?? null,
          outcome: input.outcome ?? null,
          actorId: input.actorId ?? null,
        },
      })
      .catch(() => undefined);
  }

  static parseProvider(raw: string): AiTransportProvider {
    const p = String(raw || '').toUpperCase();
    if (!(AI_TRANSPORT_PROVIDERS as readonly string[]).includes(p))
      throw new BadRequestException({
        code: 'AI_PROVIDER_UNKNOWN',
        message: 'Provider must be openrouter or groq.',
      });
    return p as AiTransportProvider;
  }

  async overview() {
    const [config, creds, openrouter, groq] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.platformCredentialStatus(),
      this.catalog.syncStatus('OPENROUTER'),
      this.catalog.syncStatus('GROQ'),
    ]);
    const sync = { OPENROUTER: openrouter, GROQ: groq };
    return {
      routing: {
        routingStrategy: config.routingStrategy,
        crossProviderFallback: config.crossProviderFallback,
        textPaidFallback: config.textPaidFallback,
        transcriptionPaidFallback: config.transcriptionPaidFallback,
        allowWorkspaceProviderChoice: config.allowWorkspaceProviderChoice,
        allowWorkspaceKeys: config.allowWorkspaceKeys,
      },
      speech: {
        speechEnabled: config.speechEnabled,
        defaultSpeechModel: config.defaultSpeechModel,
        defaultSpeechVoice: config.defaultSpeechVoice,
        // Groq TTS returns WAV, which WhatsApp does not accept; no approved converter exists in this codebase
        whatsappVoiceReplies: 'BLOCKED_NO_APPROVED_AUDIO_CONVERTER',
      },
      intelligence: {
        toolsEnabled: config.toolsEnabled,
        visionEnabled: config.visionEnabled,
        defaultVisionModel: config.defaultVisionModel,
        maxImagesPerRequest: config.maxImagesPerRequest,
        maxImageBytes: config.maxImageBytes,
        agentDeadlineMs: config.agentDeadlineMs,
        maxToolHops: config.maxToolHops,
      },
      circuitBreakers: this.engine.circuitBreakerSnapshot(),
      providers: AI_TRANSPORT_PROVIDERS.map((p) => ({
        provider: p,
        label: PROVIDER_LABEL[p],
        enabled: config.providers[p].enabled,
        credential: creds.find((c) => c.provider === p),
        catalog: sync[p],
        /** Operations implemented now; others are declared for later parts. */
        capabilities: [...this.registry.get(p).capabilities],
        configurationError: p === 'GROQ' ? (this.registry.groq.configurationError ?? null) : null,
      })),
    };
  }

  /** Verifies a key against the provider. Failures carry the engine's sanitised message only. */
  private async verify(provider: AiTransportProvider, apiKey: string): Promise<KeyCheck> {
    try {
      return await this.registry.get(provider).verifyKey(apiKey);
    } catch (err) {
      if (err instanceof ProviderError) {
        if (err.code === 'AI_KEY_INVALID')
          throw new AiException(
            'AI_KEY_INVALID',
            `${PROVIDER_LABEL[provider]} rejected this key. Check that it was copied completely.`,
          );
        throw new AiException(err.code, `The key could not be checked: ${err.message}`);
      }
      throw err;
    }
  }

  // ---- platform keys -----------------------------------------------------------------------------------------

  async setPlatformKey(
    actor: PlatformActor,
    provider: AiTransportProvider,
    apiKey: string,
    reason: string,
  ) {
    let check: KeyCheck;
    try {
      check = await this.verify(provider, apiKey);
    } catch (err) {
      await this.recordKeyEvent({
        provider,
        scope: 'PLATFORM',
        action: 'ROTATE_REJECTED',
        hint: hint(apiKey),
        outcome: (err as { code?: string })?.code || 'FAILED',
        actorId: actor.userId,
      });
      throw err;
    }
    const before = (await this.settings.platformCredentialStatus()).find(
      (c) => c.provider === provider,
    );
    await this.settings.setPlatformProviderKey(provider, apiKey, actor.userId);
    await this.settings.recordPlatformProviderCheck(provider, true);
    this.engine.resetCircuit({ provider });
    await this.recordKeyEvent({
      provider,
      scope: 'PLATFORM',
      action: before?.configured ? 'ROTATED' : 'SAVED',
      hint: hint(apiKey),
      outcome: 'VERIFIED',
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: before?.configured ? 'ai.provider.key.rotated' : 'ai.provider.key.saved',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      reason,
      updated: { keyHint: hint(apiKey), modelCount: check.modelCount },
    });
    if (provider === 'GROQ') this.catalog.refreshGroq().catch(() => undefined);
    return {
      saved: true,
      check: { ok: true, modelCount: check.modelCount },
      status: await this.status(provider),
    };
  }

  async removePlatformKey(actor: PlatformActor, provider: AiTransportProvider, reason: string) {
    const before = await this.status(provider);
    await this.settings.setPlatformProviderKey(provider, null, actor.userId);
    await this.recordKeyEvent({
      provider,
      scope: 'PLATFORM',
      action: 'REMOVED',
      hint: before?.hint ?? null,
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.key.removed',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      reason,
    });
    return { removed: true, status: await this.status(provider) };
  }

  async setPlatformKeyDisabled(
    actor: PlatformActor,
    provider: AiTransportProvider,
    disabled: boolean,
    reason: string,
  ) {
    const before = await this.status(provider);
    await this.settings.setPlatformProviderKeyDisabled(provider, disabled);
    if (!disabled) this.engine.resetCircuit({ provider });
    await this.recordKeyEvent({
      provider,
      scope: 'PLATFORM',
      action: disabled ? 'DISABLED' : 'ENABLED',
      hint: before?.hint ?? null,
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: disabled ? 'ai.provider.key.disabled' : 'ai.provider.key.enabled',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      reason,
    });
    return this.status(provider);
  }

  async testPlatformKey(provider: AiTransportProvider) {
    const key = await this.settings.platformProviderKey(provider);
    if (!key)
      throw new BadRequestException({
        code: 'AI_NO_KEY',
        message: `No usable ${PROVIDER_LABEL[provider]} key is configured for the platform.`,
      });
    try {
      const check = await this.verify(provider, key.apiKey);
      await this.settings.recordPlatformProviderCheck(provider, true);
      await this.recordKeyEvent({
        provider,
        scope: 'PLATFORM',
        action: 'TESTED',
        hint: hint(key.apiKey),
        outcome: 'VERIFIED',
      });
      return { ok: true, origin: key.origin, modelCount: check.modelCount };
    } catch (err) {
      await this.settings
        .recordPlatformProviderCheck(provider, false, (err as Error).message)
        .catch(() => undefined);
      await this.recordKeyEvent({
        provider,
        scope: 'PLATFORM',
        action: 'TEST_FAILED',
        hint: hint(key.apiKey),
        outcome: (err as { code?: string })?.code || 'FAILED',
      });
      throw err;
    }
  }

  private async status(provider: AiTransportProvider) {
    return (await this.settings.platformCredentialStatus()).find((c) => c.provider === provider)!;
  }

  // ---- workspace (BYOK) keys -------------------------------------------------------------------------------

  private async assertWorkspace(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });
    if (!ws)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
  }

  async workspaceStatus(workspaceId: string) {
    await this.assertWorkspace(workspaceId);
    const [credentials, config] = await Promise.all([
      this.settings.workspaceCredentialStatus(workspaceId),
      this.settings.workspaceConfig(workspaceId),
    ]);
    return {
      workspaceId,
      credentials,
      requireOwnKey: config.requireOwnKey,
      providerPreference: config.providerPreference,
    };
  }

  async setWorkspaceKey(
    actor: PlatformActor,
    workspaceId: string,
    provider: AiTransportProvider,
    apiKey: string,
    reason: string,
  ) {
    await this.assertWorkspace(workspaceId);
    const platform = await this.settings.platformConfig();
    if (!platform.allowWorkspaceKeys)
      throw new ForbiddenException({
        code: 'AI_WORKSPACE_KEYS_DISABLED',
        message: 'The platform does not allow workspaces to use their own AI keys.',
      });
    const check = await this.verify(provider, apiKey);
    await this.settings.setWorkspaceProviderKey(workspaceId, provider, apiKey, actor.userId!);
    await this.settings.recordWorkspaceProviderCheck(workspaceId, provider, true);
    this.engine.resetCircuit({ provider, scope: `ws:${workspaceId}` });
    await this.recordKeyEvent({
      provider,
      scope: 'WORKSPACE',
      scopeId: workspaceId,
      action: 'SAVED',
      hint: hint(apiKey),
      outcome: 'VERIFIED',
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.workspace_key.saved',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      workspaceId,
      reason,
      updated: { keyHint: hint(apiKey), modelCount: check.modelCount },
    });
    return this.workspaceStatus(workspaceId);
  }

  async removeWorkspaceKey(
    actor: PlatformActor,
    workspaceId: string,
    provider: AiTransportProvider,
    reason: string,
  ) {
    await this.assertWorkspace(workspaceId);
    await this.settings.setWorkspaceProviderKey(workspaceId, provider, null, actor.userId!);
    await this.recordKeyEvent({
      provider,
      scope: 'WORKSPACE',
      scopeId: workspaceId,
      action: 'REMOVED',
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.workspace_key.removed',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      workspaceId,
      reason,
    });
    return this.workspaceStatus(workspaceId);
  }

  async setWorkspaceKeyDisabled(
    actor: PlatformActor,
    workspaceId: string,
    provider: AiTransportProvider,
    disabled: boolean,
    reason: string,
  ) {
    await this.assertWorkspace(workspaceId);
    const row = await this.settings.workspaceRow(workspaceId);
    if (!(provider === 'GROQ' ? row?.groqKeyEncrypted : row?.apiKeyEncrypted))
      throw new BadRequestException({
        code: 'AI_NO_KEY',
        message: 'This workspace has no key for this provider.',
      });
    await this.settings.setWorkspaceProviderKeyDisabled(workspaceId, provider, disabled);
    if (!disabled) this.engine.resetCircuit({ provider, scope: `ws:${workspaceId}` });
    await this.recordKeyEvent({
      provider,
      scope: 'WORKSPACE',
      scopeId: workspaceId,
      action: disabled ? 'DISABLED' : 'ENABLED',
      hint: provider === 'GROQ' ? row?.groqKeyHint : row?.apiKeyHint,
      actorId: actor.userId,
    });
    await this.platformAudit.log(actor, {
      action: disabled ? 'ai.provider.workspace_key.disabled' : 'ai.provider.workspace_key.enabled',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      workspaceId,
      reason,
    });
    return this.workspaceStatus(workspaceId);
  }

  async testWorkspaceKey(workspaceId: string, provider: AiTransportProvider) {
    await this.assertWorkspace(workspaceId);
    const key = await this.settings.workspaceProviderKey(workspaceId, provider);
    if (!key || !('apiKey' in key))
      throw new BadRequestException({
        code: 'AI_NO_KEY',
        message: `This workspace has no usable ${PROVIDER_LABEL[provider]} key.`,
      });
    try {
      const check = await this.verify(provider, key.apiKey);
      await this.settings.recordWorkspaceProviderCheck(workspaceId, provider, true);
      return { ok: true, modelCount: check.modelCount };
    } catch (err) {
      await this.settings
        .recordWorkspaceProviderCheck(workspaceId, provider, false, (err as Error).message)
        .catch(() => undefined);
      throw err;
    }
  }

  async setWorkspaceProviderPreference(
    actor: PlatformActor,
    workspaceId: string,
    providerPreference: AiRoutingStrategy,
    reason: string,
  ) {
    await this.assertWorkspace(workspaceId);
    const previous = await this.settings.workspaceConfig(workspaceId);
    const next = normalizeWorkspaceConfig({ ...previous, providerPreference });
    await this.settings.saveWorkspaceConfig(workspaceId, next, actor.userId!);
    await this.platformAudit.log(actor, {
      action: 'ai.provider.workspace_preference.updated',
      targetType: 'AI_PROVIDER',
      workspaceId,
      reason,
      previous: { providerPreference: previous.providerPreference },
      updated: { providerPreference: next.providerPreference },
    });
    return this.workspaceStatus(workspaceId);
  }

  // ---- routing policy ----------------------------------------------------------------------------------------

  async updateRouting(actor: PlatformActor, patch: RoutingPatch, reason: string) {
    const previous = await this.settings.platformConfig();
    patch = definedOnly(patch);
    const next: AiPlatformConfig = normalizePlatformConfig({
      ...previous,
      ...patch,
      providers: {
        OPENROUTER: {
          ...previous.providers.OPENROUTER,
          ...definedOnly(patch.providers?.OPENROUTER || {}),
        },
        GROQ: { ...previous.providers.GROQ, ...definedOnly(patch.providers?.GROQ || {}) },
      },
    });
    if (!next.providers.OPENROUTER.enabled && !next.providers.GROQ.enabled)
      throw new BadRequestException({
        code: 'AI_SETTINGS_INVALID',
        message:
          'At least one AI provider must stay switched on. Use the AI kill switch to stop AI.',
      });
    if (next.routingStrategy !== 'AUTO' && !next.providers[next.routingStrategy].enabled)
      throw new BadRequestException({
        code: 'AI_SETTINGS_INVALID',
        message: `Switch ${PROVIDER_LABEL[next.routingStrategy]} on before routing to it.`,
      });
    await this.settings.savePlatformConfig(next, actor.userId);
    const pick = (c: AiPlatformConfig) => ({
      routingStrategy: c.routingStrategy,
      crossProviderFallback: c.crossProviderFallback,
      textPaidFallback: c.textPaidFallback,
      allowWorkspaceProviderChoice: c.allowWorkspaceProviderChoice,
      providers: c.providers,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.routing.updated',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      reason,
      previous: pick(previous),
      updated: pick(next),
    });
    return pick(next);
  }

  // ---- speech synthesis -------------------------------------------------------------------------------------

  /** Switches text-to-speech on or off and picks the model and voice; both are checked against the catalog. */
  async updateSpeech(
    actor: PlatformActor,
    patch: { speechEnabled?: boolean; defaultSpeechModel?: string; defaultSpeechVoice?: string },
    reason: string,
  ) {
    const previous = await this.settings.platformConfig();
    const p = definedOnly(patch);
    const next = normalizePlatformConfig({ ...previous, ...p });
    const bad = (message: string) =>
      new BadRequestException({ code: 'AI_SETTINGS_INVALID', message });
    if (next.defaultSpeechModel) {
      const row = await this.prisma.aiModel.findUnique({ where: { id: next.defaultSpeechModel } });
      if (!row || row.kind !== 'SPEECH' || !row.isAvailable)
        throw bad(`${next.defaultSpeechModel} is not an available speech model.`);
      const caps = this.catalog.capabilities(row);
      if (!caps?.voices?.length) throw bad('This speech model has no documented voices.');
      if (next.defaultSpeechVoice && !caps.voices.includes(next.defaultSpeechVoice))
        throw bad(`Voice "${next.defaultSpeechVoice}" is not offered by ${row.id}.`);
    }
    if (next.speechEnabled && !next.defaultSpeechModel)
      throw bad('Pick a speech model before switching spoken replies on.');
    await this.settings.savePlatformConfig(next, actor.userId);
    const pick = (c: AiPlatformConfig) => ({
      speechEnabled: c.speechEnabled,
      defaultSpeechModel: c.defaultSpeechModel,
      defaultSpeechVoice: c.defaultSpeechVoice,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.speech.updated',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      reason,
      previous: pick(previous),
      updated: pick(next),
    });
    return pick(next);
  }

  // ---- structured intelligence: tools and vision (Part 03) ---------------------------------------------------

  /**
   * Switches tool calling and image input and sets their limits. A default vision model must be an available TEXT
   * model whose capabilities are verified for images (Groq: documented capability; OpenRouter: image input modality).
   */
  async updateIntelligence(
    actor: PlatformActor,
    patch: {
      toolsEnabled?: boolean;
      visionEnabled?: boolean;
      defaultVisionModel?: string;
      maxImagesPerRequest?: number;
      maxImageBytes?: number;
      agentDeadlineMs?: number;
      maxToolHops?: number;
    },
    reason: string,
  ) {
    const previous = await this.settings.platformConfig();
    const next = normalizePlatformConfig({ ...previous, ...definedOnly(patch) });
    const bad = (message: string) =>
      new BadRequestException({ code: 'AI_SETTINGS_INVALID', message });
    if (next.defaultVisionModel) {
      const row = await this.prisma.aiModel.findUnique({ where: { id: next.defaultVisionModel } });
      if (!row || row.kind !== 'TEXT' || !row.isAvailable)
        throw bad(`${next.defaultVisionModel} is not an available text model.`);
      let modalities: unknown = [];
      try {
        modalities = JSON.parse(row.inputModalities || '[]');
      } catch {
        modalities = [];
      }
      const vision =
        row.provider === 'GROQ'
          ? Boolean(this.catalog.capabilities(row)?.vision)
          : Array.isArray(modalities) && modalities.includes('image');
      if (!vision) throw bad(`${row.id} is not verified to read images.`);
    }
    await this.settings.savePlatformConfig(next, actor.userId);
    const pick = (c: AiPlatformConfig) => ({
      toolsEnabled: c.toolsEnabled,
      visionEnabled: c.visionEnabled,
      defaultVisionModel: c.defaultVisionModel,
      maxImagesPerRequest: c.maxImagesPerRequest,
      maxImageBytes: c.maxImageBytes,
      agentDeadlineMs: c.agentDeadlineMs,
      maxToolHops: c.maxToolHops,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.intelligence.updated',
      targetType: 'AI_PLATFORM',
      targetId: 'platform',
      reason,
      previous: pick(previous),
      updated: pick(next),
    });
    return pick(next);
  }

  // ---- catalog ---------------------------------------------------------------------------------------------

  async syncCatalog(actor: PlatformActor, provider: AiTransportProvider) {
    const result =
      provider === 'GROQ'
        ? await this.catalog.refreshGroq()
        : { provider: 'OPENROUTER', ...(await this.catalog.refresh()) };
    await this.platformAudit.log(actor, {
      action: 'ai.provider.catalog.synced',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      reason: 'Manual sync',
      updated: result,
    });
    return { result, status: await this.catalog.syncStatus(provider) };
  }

  async models(provider: AiTransportProvider | undefined, includeUnavailable: boolean) {
    return this.catalog.list({ provider, availableOnly: !includeUnavailable });
  }

  private async modelFor(modelId: string) {
    if (!MODEL_ID_PATTERN.test(modelId))
      throw new BadRequestException({ code: 'AI_INVALID_INPUT', message: 'Unknown model id.' });
    const row = await this.prisma.aiModel.findUnique({ where: { id: modelId } });
    if (!row)
      throw new NotFoundException({
        code: 'AI_MODEL_NOT_FOUND',
        message: 'This model is not in the catalog.',
      });
    return row;
  }

  /**
   * Enters a price for a model whose provider does not publish prices in its API (Groq). The source must say where
   * it was read (e.g. the provider's pricing page) so the figure can be re-checked.
   */
  async setModelPrice(
    actor: PlatformActor,
    input: {
      modelId: string;
      promptPerMillionUsd?: number;
      completionPerMillionUsd?: number;
      perMillionCharactersUsd?: number;
      perRequestUsd?: number | null;
      audioPerHourUsd?: number | null;
      source: string;
      reason: string;
    },
  ) {
    const row = await this.modelFor(input.modelId);
    if (row.provider === 'OPENROUTER')
      throw new BadRequestException({
        code: 'AI_PRICE_PUBLISHED',
        message: 'OpenRouter publishes this price in its catalog; it cannot be entered by hand.',
      });
    const req = input.perRequestUsd ?? 0;
    const hour = input.audioPerHourUsd ?? 0;
    if (
      !Number.isFinite(req) ||
      req < 0 ||
      req > 100 ||
      !Number.isFinite(hour) ||
      hour < 0 ||
      hour > 1_000
    )
      throw new BadRequestException({ code: 'AI_PRICE_INVALID', message: 'Price out of range.' });
    // Each kind is priced in its own unit: tokens (text), audio time (speech-to-text), characters (speech)
    const need = (ok: boolean, message: string) => {
      if (!ok) throw new BadRequestException({ code: 'AI_PRICE_INVALID', message });
    };
    if (row.kind === 'TEXT')
      need(
        input.promptPerMillionUsd !== undefined && input.completionPerMillionUsd !== undefined,
        'Text models need input and output prices per million tokens.',
      );
    if (row.kind === 'TRANSCRIPTION')
      need(
        input.audioPerHourUsd !== undefined && input.audioPerHourUsd !== null,
        'Speech-to-text models need a price per hour of audio.',
      );
    if (row.kind === 'SPEECH')
      need(
        input.perMillionCharactersUsd !== undefined,
        'Speech models need a price per million characters.',
      );
    const chars = input.perMillionCharactersUsd;
    if (chars !== undefined && (!Number.isFinite(chars) || chars < 0 || chars > 100_000))
      throw new BadRequestException({ code: 'AI_PRICE_INVALID', message: 'Price out of range.' });
    const updated = await this.catalog.setAdminPrice(row.id, {
      // SPEECH models keep their per-character price in the prompt field (pricing unit CHARACTER)
      promptPrice:
        row.kind === 'SPEECH'
          ? (chars! / 1_000_000).toFixed(15).replace(/0+$/, '').replace(/\.$/, '') || '0'
          : perToken(input.promptPerMillionUsd),
      completionPrice: row.kind === 'SPEECH' ? '0' : perToken(input.completionPerMillionUsd),
      requestPrice: req ? String(req) : '0',
      // Audio is stored per second, as the catalog stores Whisper prices
      audioPrice: hour ? (hour / 3600).toFixed(12).replace(/0+$/, '').replace(/\.$/, '') : '0',
      source: input.source,
    });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.model.price_set',
      targetType: 'AI_MODEL',
      targetId: row.id,
      reason: input.reason,
      previous: {
        status: row.priceStatus,
        prompt: row.promptPrice,
        completion: row.completionPrice,
      },
      updated: {
        status: updated.priceStatus,
        prompt: updated.promptPrice,
        completion: updated.completionPrice,
        source: input.source,
      },
    });
    return this.catalog.view(updated);
  }

  async clearModelPrice(actor: PlatformActor, modelId: string, reason: string) {
    const row = await this.modelFor(modelId);
    if (row.provider === 'OPENROUTER')
      throw new BadRequestException({
        code: 'AI_PRICE_PUBLISHED',
        message: 'OpenRouter publishes this price in its catalog.',
      });
    const updated = await this.catalog.clearAdminPrice(row.id);
    await this.platformAudit.log(actor, {
      action: 'ai.provider.model.price_cleared',
      targetType: 'AI_MODEL',
      targetId: row.id,
      reason,
    });
    return this.catalog.view(updated);
  }

  async setModelCapabilities(
    actor: PlatformActor,
    modelId: string,
    caps: Omit<ModelCapabilities, 'source' | 'verifiedAt'>,
    reason: string,
  ) {
    const row = await this.modelFor(modelId);
    if (row.provider === 'OPENROUTER')
      throw new BadRequestException({
        code: 'AI_CAPABILITIES_PUBLISHED',
        message: 'OpenRouter publishes supported parameters in its catalog.',
      });
    const updated = await this.catalog.setAdminCapabilities(row.id, caps);
    await this.platformAudit.log(actor, {
      action: 'ai.provider.model.capabilities_set',
      targetType: 'AI_MODEL',
      targetId: row.id,
      reason,
      previous: JSON.parse(row.capabilitiesJson || '{}'),
      updated: caps,
    });
    return this.catalog.view(updated);
  }

  // ---- provider operational health & circuit breakers (§14) ------------------------------------------------

  /**
   * Real 24h operational monitoring per provider from recorded provider invocations (`ai_request_attempts`),
   * distinguishing provider outages, credential failures, rate limits, timeouts, and circuit-breaker scopes.
   */
  async health() {
    const since24h = new Date(Date.now() - 24 * 3_600_000);
    const since1h = new Date(Date.now() - 3_600_000);
    const [overviewData, attemptStats, fallbackCount, recentKeyEvents] = await Promise.all([
      this.overview(),
      this.prisma.$queryRaw<
        Array<{
          provider: string;
          total_24h: number;
          ok_24h: number;
          failed_24h: number;
          uncertain_24h: number;
          rate_limited_24h: number;
          timeouts_24h: number;
          key_errors_24h: number;
          model_errors_24h: number;
          total_1h: number;
          failed_1h: number;
          p50_ms: number | null;
          p95_ms: number | null;
        }>
      >`
        SELECT transport_provider AS provider,
               COUNT(*)::int AS total_24h,
               COUNT(*) FILTER (WHERE status = 'SUCCESS')::int AS ok_24h,
               COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed_24h,
               COUNT(*) FILTER (WHERE status = 'UNCERTAIN')::int AS uncertain_24h,
               COUNT(*) FILTER (WHERE error_code = 'AI_PROVIDER_RATE_LIMITED')::int AS rate_limited_24h,
               COUNT(*) FILTER (WHERE error_code = 'AI_TIMEOUT')::int AS timeouts_24h,
               COUNT(*) FILTER (WHERE error_code IN ('AI_KEY_INVALID', 'AI_PROVIDER_CREDITS'))::int AS key_errors_24h,
               COUNT(*) FILTER (WHERE error_code IN ('AI_MODEL_UNAVAILABLE', 'AI_CAPABILITY_UNSUPPORTED'))::int AS model_errors_24h,
               COUNT(*) FILTER (WHERE created_at >= ${since1h})::int AS total_1h,
               COUNT(*) FILTER (WHERE created_at >= ${since1h} AND status IN ('FAILED', 'UNCERTAIN'))::int AS failed_1h,
               percentile_cont(0.50) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE status = 'SUCCESS' AND latency_ms IS NOT NULL)::float8 AS p50_ms,
               percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE status = 'SUCCESS' AND latency_ms IS NOT NULL)::float8 AS p95_ms
        FROM ai_request_attempts
        WHERE created_at >= ${since24h}
        GROUP BY transport_provider`,
      this.prisma.aiRequest.groupBy({
        by: ['transportProvider'],
        where: { createdAt: { gte: since24h }, fallbackUsed: true },
        _count: { _all: true },
      }),
      this.prisma.aiKeyEvent.findMany({
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);

    const byProvider = new Map(attemptStats.map((r) => [r.provider, r]));
    const fallbacksByProvider = new Map(
      fallbackCount.map((f) => [f.transportProvider, f._count._all]),
    );
    const circuits = this.engine.circuitBreakerSnapshot();

    const providers = overviewData.providers.map((p) => {
      const s = byProvider.get(p.provider);
      const total24h = s?.total_24h ?? 0;
      const failed24h = (s?.failed_24h ?? 0) + (s?.uncertain_24h ?? 0);
      const errorRatePct =
        total24h > 0 ? Math.round((failed24h / total24h) * 10_000) / 100 : null;
      const provCircuits = circuits.filter((c) => c.provider === p.provider);
      const globalOpen = provCircuits.some((c) => c.scope === null && c.state === 'OPEN');
      const credFailed = p.credential?.status === 'FAILED';
      const credMissing = !p.credential?.configured || Boolean(p.credential?.disabledAt);
      // Never label globally healthy from a single call; distinguish disabled/unconfigured/key failure/outage
      const healthState:
        | 'DISABLED'
        | 'UNCONFIGURED'
        | 'CREDENTIAL_FAILURE'
        | 'DEGRADED'
        | 'OPERATIONAL'
        | 'STANDBY' = !p.enabled
        ? 'DISABLED'
        : credMissing
          ? 'UNCONFIGURED'
          : credFailed || Boolean(p.configurationError)
            ? 'CREDENTIAL_FAILURE'
            : globalOpen || ((s?.total_1h ?? 0) >= 3 && (s?.failed_1h ?? 0) * 2 >= (s?.total_1h ?? 0))
              ? 'DEGRADED'
              : total24h >= 3
                ? 'OPERATIONAL'
                : 'STANDBY';
      return {
        ...p,
        healthState,
        metrics24h: {
          invocations: total24h,
          succeeded: s?.ok_24h ?? 0,
          failed: s?.failed_24h ?? 0,
          uncertain: s?.uncertain_24h ?? 0,
          errorRatePct,
          rateLimited: s?.rate_limited_24h ?? 0,
          timeouts: s?.timeouts_24h ?? 0,
          credentialFailures: s?.key_errors_24h ?? 0,
          modelFailures: s?.model_errors_24h ?? 0,
          fallbacksCompletedHere: fallbacksByProvider.get(p.provider) ?? 0,
          p50LatencyMs:
            (s?.ok_24h ?? 0) >= 5 && s?.p50_ms != null ? Math.round(s.p50_ms) : null,
          p95LatencyMs:
            (s?.ok_24h ?? 0) >= 5 && s?.p95_ms != null ? Math.round(s.p95_ms) : null,
        },
        circuitBreakers: provCircuits,
      };
    });

    return {
      ...overviewData,
      providers,
      circuitBreakers: circuits,
      keyEvents: recentKeyEvents,
      checkedAt: new Date().toISOString(),
    };
  }

  async resetCircuit(actor: PlatformActor, provider: AiTransportProvider, reason: string) {
    const cleared = this.engine.resetCircuit({ provider });
    await this.platformAudit.log(actor, {
      action: 'ai.provider.circuit.reset',
      targetType: 'AI_PROVIDER',
      targetId: provider,
      reason,
      updated: { cleared },
    });
    return { cleared, circuitBreakers: this.engine.circuitBreakerSnapshot() };
  }
}
