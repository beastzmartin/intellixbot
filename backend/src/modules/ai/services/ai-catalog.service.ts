import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AiModel } from '@prisma/client';
import { AiModelKind } from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import { perMillion, price } from '../core/pricing';
import {
  AiTransportProvider,
  groqCatalogId,
  ModelCapabilities,
  parseCapabilities,
} from '../core/ai-provider';
import { GroqClient } from '../groq/groq.client';
import {
  groqDocumentedCapabilities,
  groqModelKind,
  supportedParametersFor,
} from '../groq/groq-models';
import { OpenRouterClient, OpenRouterModelRecord } from '../openrouter/openrouter.client';
import { AiSettingsService } from './ai-settings.service';

const list = (raw: string): string[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export interface CatalogView {
  id: string;
  /** Transport provider (OPENROUTER or GROQ) and the id sent to it. */
  provider: string;
  providerModelId: string;
  kind: string;
  name: string;
  contextLength: number | null;
  maxCompletionTokens: number | null;
  pricing: {
    promptPerMillionUsd: number | null;
    completionPerMillionUsd: number | null;
    perRequestUsd: number | null;
    /** Transcription models: USD per second of audio as published. */
    audioPerSecondUsd: number | null;
    /** Transcription models: USD per hour of audio. */
    audioPerHourUsd?: number | null;
    /** Speech synthesis models: USD per million characters. */
    perMillionCharactersUsd?: number | null;
    raw: Record<string, string>;
    /** PUBLISHED (provider catalog), ADMIN (entered from a cited source) or UNKNOWN (never treated as free). */
    status: string;
    source: string | null;
    verifiedAt: Date | null;
  };
  capabilities: ModelCapabilities;
  inputModalities: string[];
  outputModalities: string[];
  supportsStructuredOutput: boolean;
  supportsResponseFormat: boolean;
  supportedParameters?: string[];
  isAvailable: boolean;
  expirationDate: string | null;
  lastSeenAt: Date;
}

/**
 * The live list of OpenRouter models with current prices. Refreshed from OpenRouter on a schedule and on demand;
 * the last good copy is kept in `ai_models` so the engine can keep working if the catalog endpoint is down.
 * Models that disappear from OpenRouter are kept but marked unavailable.
 */
@Injectable()
export class AiCatalogService {
  private readonly logger = new Logger(AiCatalogService.name);
  private refreshing: Promise<{ text: number; transcription: number }> | null = null;
  private groqRefreshing: Promise<GroqSyncResult> | null = null;
  private memo: { at: number; rows: AiModel[] } | null = null;

  constructor(
    private readonly settings: AiSettingsService,
    private readonly client: OpenRouterClient,
    private readonly groq: GroqClient,
  ) {}

  /** Drops the in-process copy (after an administrator changes a row). */
  invalidate() {
    this.memo = null;
  }

  private get prisma() {
    return this.settings.prisma;
  }

  async all(): Promise<AiModel[]> {
    if (this.memo && Date.now() - this.memo.at < 30_000) return this.memo.rows;
    const rows = await this.prisma.aiModel.findMany({ orderBy: { id: 'asc' } });
    this.memo = { at: Date.now(), rows };
    return rows;
  }

  async get(id: string): Promise<AiModel | null> {
    return (await this.all()).find((m) => m.id === id) || null;
  }

  /** True when the catalog has never been loaded or is older than the configured refresh interval. */
  async isStale(): Promise<boolean> {
    const row = await this.settings.platformRow();
    const cfg = await this.settings.platformConfig();
    if (!row.catalogRefreshedAt) return true;
    return Date.now() - row.catalogRefreshedAt.getTime() > cfg.catalogRefreshHours * 3_600_000;
  }

  /** Loads the catalog if it was never loaded. Errors are recorded, not thrown. */
  async ensureLoaded(): Promise<void> {
    const count = await this.prisma.aiModel.count();
    if (count > 0) return;
    await this.refresh().catch((err) =>
      this.logger.warn(`AI model catalog could not be loaded: ${err.message}`),
    );
  }

  /** Fetches text and transcription models from OpenRouter and upserts them. Concurrent calls share one fetch. */
  refresh(): Promise<{ text: number; transcription: number }> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh() {
    const key = (await this.settings.platformKey())?.apiKey || null;
    let text: OpenRouterModelRecord[];
    let stt: OpenRouterModelRecord[];
    try {
      [text, stt] = await Promise.all([
        this.client.listModels(key),
        this.client.listTranscriptionModels(key),
      ]);
    } catch (err) {
      const message =
        err instanceof ProviderError ? err.message : 'The model catalog could not be fetched.';
      await this.settings.updatePlatformRow({ catalogError: message });
      this.settings.invalidate();
      throw new AiException('AI_CATALOG_UNAVAILABLE', message);
    }
    if (!text.length && !stt.length) {
      await this.settings.updatePlatformRow({
        catalogError: 'OpenRouter returned an empty model list.',
      });
      this.settings.invalidate();
      throw new AiException(
        'AI_CATALOG_UNAVAILABLE',
        'OpenRouter returned an empty model list; the previous catalog is kept.',
      );
    }
    const now = new Date();
    const seen = new Set<string>();
    const upserts = [
      ...stt.map((m) => this.toRow(m, 'TRANSCRIPTION')),
      // A model listed in both places is treated as a transcription model
      ...text.filter((m) => !stt.some((s) => s.id === m.id)).map((m) => this.toRow(m, 'TEXT')),
    ].filter(
      (r) =>
        r.kind === 'TRANSCRIPTION' ||
        JSON.parse(r.outputModalities).includes('text') ||
        JSON.parse(r.outputModalities).length === 0,
    );
    for (const chunk of chunks(upserts, 100)) {
      await this.prisma.$transaction(
        chunk.map((r) => {
          seen.add(r.id);
          const row = {
            ...r,
            provider: 'OPENROUTER',
            providerModelId: r.id,
            priceStatus: 'PUBLISHED',
          };
          return this.prisma.aiModel.upsert({
            where: { id: r.id },
            create: { ...row, isAvailable: true, lastSeenAt: now },
            update: { ...row, isAvailable: true, lastSeenAt: now },
          });
        }),
      );
    }
    // Only OpenRouter's own models: other providers are synced (and retired) separately
    await this.prisma.aiModel.updateMany({
      where: { provider: 'OPENROUTER', id: { notIn: [...seen] }, isAvailable: true },
      data: { isAvailable: false },
    });
    await this.settings.updatePlatformRow({ catalogRefreshedAt: now, catalogError: null });
    this.settings.invalidate();
    this.memo = null;
    const counts = {
      text: upserts.filter((u) => u.kind === 'TEXT').length,
      transcription: upserts.filter((u) => u.kind === 'TRANSCRIPTION').length,
    };
    this.logger.log(
      `AI model catalog refreshed: ${counts.text} text, ${counts.transcription} transcription models`,
    );
    return counts;
  }

  /** Synced the Groq catalog when Groq is switched on and a platform Groq key exists; otherwise does nothing. */
  async refreshGroqIfDue(): Promise<GroqSyncResult | null> {
    const cfg = await this.settings.platformConfig();
    if (!cfg.providers.GROQ.enabled) return null;
    const row = await this.settings.platformRow();
    const due =
      !row.groqCatalogRefreshedAt ||
      Date.now() - row.groqCatalogRefreshedAt.getTime() > cfg.catalogRefreshHours * 3_600_000;
    if (!due || !(await this.settings.platformProviderKey('GROQ'))) return null;
    return this.refreshGroq();
  }

  /**
   * Fetches Groq's GET /models with the platform Groq key and upserts provider-namespaced rows. Concurrent calls
   * in this process share one fetch; across instances the catalog id is the primary key, so a parallel sync
   * updates instead of duplicating. Prices are never set here (Groq does not publish them in the API): new rows
   * start UNKNOWN, and an administrator's price or capability entries are kept on every later sync.
   */
  refreshGroq(): Promise<GroqSyncResult> {
    if (!this.groqRefreshing) {
      this.groqRefreshing = this.doRefreshGroq().finally(() => {
        this.groqRefreshing = null;
      });
    }
    return this.groqRefreshing;
  }

  private async doRefreshGroq(): Promise<GroqSyncResult> {
    const fail = async (message: string) => {
      await this.settings.updatePlatformRow({ groqCatalogError: message });
      return new AiException('AI_CATALOG_UNAVAILABLE', message);
    };
    const key = await this.settings.platformProviderKey('GROQ');
    if (!key)
      throw await fail('No platform Groq key is configured, so Groq models cannot be listed.');
    let listed;
    try {
      listed = await this.groq.listModels(key.apiKey);
    } catch (err) {
      const message =
        err instanceof ProviderError ? err.message : 'The Groq model list could not be fetched.';
      await this.settings
        .recordPlatformProviderCheck('GROQ', false, message)
        .catch(() => undefined);
      throw await fail(message);
    }
    if (!listed.length)
      throw await fail('Groq returned an empty model list; the previous catalog is kept.');
    const now = new Date();
    const existing = new Map(
      (await this.prisma.aiModel.findMany({ where: { provider: 'GROQ' } })).map((m) => [m.id, m]),
    );
    const seen = new Set<string>();
    let added = 0;
    for (const m of listed) {
      if (!m.active) continue;
      const id = groqCatalogId(m.providerModelId).slice(0, 200);
      seen.add(id);
      const prev = existing.get(id);
      const prevCaps = prev ? parseCapabilities(prev.capabilitiesJson) : null;
      // An administrator's capability entry wins over the documented hints
      const caps =
        prevCaps?.source === 'ADMIN' ? prevCaps : groqDocumentedCapabilities(m.providerModelId);
      const kind = groqModelKind(m.providerModelId);
      const data = {
        kind,
        name: m.name.slice(0, 200),
        contextLength: m.contextLength,
        maxCompletionTokens: m.maxCompletionTokens,
        inputModalities: JSON.stringify(
          kind === 'TRANSCRIPTION' ? ['audio'] : caps.vision ? ['text', 'image'] : ['text'],
        ),
        outputModalities: JSON.stringify(kind === 'SPEECH' ? ['audio'] : ['text']),
        supportedParameters: JSON.stringify(supportedParametersFor(caps)),
        capabilitiesJson: JSON.stringify(caps),
        isAvailable: true,
        lastSeenAt: now,
      };
      if (prev) {
        await this.prisma.aiModel.update({ where: { id }, data });
        continue;
      }
      try {
        await this.prisma.aiModel.create({
          data: {
            id,
            provider: 'GROQ',
            providerModelId: m.providerModelId,
            priceStatus: 'UNKNOWN',
            ...data,
          },
        });
        added++;
      } catch (err) {
        // Another instance created it a moment ago
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
          await this.prisma.aiModel.update({ where: { id }, data });
        else throw err;
      }
    }
    // Models Groq no longer lists stay in the catalog (history, routes) but are not used
    const retired = await this.prisma.aiModel.updateMany({
      where: { provider: 'GROQ', id: { notIn: [...seen] }, isAvailable: true },
      data: { isAvailable: false },
    });
    await this.settings.updatePlatformRow({ groqCatalogRefreshedAt: now, groqCatalogError: null });
    await this.settings.recordPlatformProviderCheck('GROQ', true).catch(() => undefined);
    this.memo = null;
    const result = { provider: 'GROQ' as const, listed: seen.size, added, retired: retired.count };
    this.logger.log(
      `Groq catalog synced: ${result.listed} models, ${added} new, ${retired.count} retired`,
    );
    return result;
  }

  /** Administrator-entered price for a model whose provider does not publish prices. USD per token as strings. */
  async setAdminPrice(
    modelId: string,
    p: {
      promptPrice: string;
      completionPrice: string;
      requestPrice: string;
      audioPrice: string;
      source: string;
    },
  ) {
    const now = new Date();
    const row = await this.prisma.aiModel.update({
      where: { id: modelId },
      data: {
        promptPrice: p.promptPrice,
        completionPrice: p.completionPrice,
        requestPrice: p.requestPrice,
        audioPrice: p.audioPrice,
        pricingJson: JSON.stringify({
          prompt: p.promptPrice,
          completion: p.completionPrice,
          request: p.requestPrice,
          audio: p.audioPrice,
        }),
        priceStatus: 'ADMIN',
        priceSource: p.source.slice(0, 500),
        priceVerifiedAt: now,
      },
    });
    await this.prisma.aiPriceSnapshot.create({
      data: {
        modelId,
        provider: row.provider,
        source: 'ADMIN',
        sourceNote: p.source.slice(0, 500),
        promptPrice: p.promptPrice,
        completionPrice: p.completionPrice,
        requestPrice: p.requestPrice,
        audioPrice: p.audioPrice,
      },
    });
    this.memo = null;
    return row;
  }

  /** Back to UNKNOWN: the model stops running on platform-funded keys until a price is entered again. */
  async clearAdminPrice(modelId: string) {
    const row = await this.prisma.aiModel.update({
      where: { id: modelId },
      data: {
        promptPrice: '0',
        completionPrice: '0',
        requestPrice: '0',
        audioPrice: '0',
        pricingJson: '{}',
        priceStatus: 'UNKNOWN',
        priceSource: null,
        priceVerifiedAt: null,
      },
    });
    this.memo = null;
    return row;
  }

  async setAdminCapabilities(
    modelId: string,
    caps: Omit<ModelCapabilities, 'source' | 'verifiedAt'>,
  ) {
    const full: ModelCapabilities = {
      ...caps,
      source: 'ADMIN',
      verifiedAt: new Date().toISOString(),
    };
    const row = await this.prisma.aiModel.update({
      where: { id: modelId },
      data: {
        capabilitiesJson: JSON.stringify(full),
        supportedParameters: JSON.stringify(supportedParametersFor(full)),
      },
    });
    this.memo = null;
    return row;
  }

  /** The price is not verified: the model is never free and cannot be priced for platform-funded use. */
  isPriceUnknown(m: AiModel | null | undefined): boolean {
    return !m || m.priceStatus === 'UNKNOWN';
  }

  capabilities(m: AiModel | null | undefined): ModelCapabilities | null {
    return m ? parseCapabilities(m.capabilitiesJson) : null;
  }

  async syncStatus(provider: AiTransportProvider) {
    const row = await this.settings.platformRow();
    const counts = await this.prisma.aiModel.groupBy({
      by: ['isAvailable'],
      where: { provider },
      _count: true,
    });
    return {
      provider,
      lastSyncedAt: provider === 'GROQ' ? row.groqCatalogRefreshedAt : row.catalogRefreshedAt,
      lastError: provider === 'GROQ' ? row.groqCatalogError : row.catalogError,
      available: counts.find((c) => c.isAvailable)?._count ?? 0,
      unavailable: counts.find((c) => !c.isAvailable)?._count ?? 0,
    };
  }

  private toRow(m: OpenRouterModelRecord, kind: AiModelKind) {
    const pricing = Object.fromEntries(
      Object.entries(m.pricing || {})
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .map(([k, v]) => [k, String(v)]),
    );
    return {
      id: m.id.slice(0, 200),
      kind,
      name: String(m.name || m.id).slice(0, 200),
      contextLength: Number.isFinite(Number(m.context_length)) ? Number(m.context_length) : null,
      maxCompletionTokens: Number.isFinite(Number(m.top_provider?.max_completion_tokens))
        ? Number(m.top_provider!.max_completion_tokens)
        : null,
      promptPrice: pricing.prompt || '0',
      completionPrice: pricing.completion || '0',
      requestPrice: pricing.request || '0',
      audioPrice: pricing.audio || '0',
      pricingJson: JSON.stringify(pricing),
      inputModalities: JSON.stringify(m.architecture?.input_modalities || []),
      outputModalities: JSON.stringify(m.architecture?.output_modalities || []),
      supportedParameters: JSON.stringify(
        Array.isArray(m.supported_parameters) ? m.supported_parameters : [],
      ),
      expirationDate: typeof m.expiration_date === 'string' ? m.expiration_date : null,
    };
  }

  isUsable(m: AiModel | null | undefined, kind: AiModelKind): boolean {
    if (!m || !m.isAvailable || m.kind !== kind) return false;
    if (m.expirationDate && Date.parse(m.expirationDate) < Date.now()) return false;
    return true;
  }

  supports(m: AiModel, parameter: string): boolean {
    return list(m.supportedParameters).includes(parameter);
  }

  view(m: AiModel): CatalogView {
    let raw: Record<string, string> = {};
    try {
      raw = JSON.parse(m.pricingJson);
    } catch {
      raw = {};
    }
    const params = list(m.supportedParameters);
    return {
      id: m.id,
      provider: m.provider,
      providerModelId: m.providerModelId || m.id,
      kind: m.kind,
      name: m.name,
      contextLength: m.contextLength,
      maxCompletionTokens: m.maxCompletionTokens,
      pricing: {
        promptPerMillionUsd: m.kind === 'TEXT' ? perMillion(m.promptPrice) : null,
        completionPerMillionUsd: m.kind === 'TEXT' ? perMillion(m.completionPrice) : null,
        perRequestUsd: price(m.requestPrice) || null,
        audioPerSecondUsd:
          m.kind === 'TRANSCRIPTION' ? price(m.promptPrice) || price(m.audioPrice) || null : null,
        audioPerHourUsd:
          m.kind === 'TRANSCRIPTION' && m.priceStatus !== 'UNKNOWN'
            ? Math.round(((price(m.promptPrice) || price(m.audioPrice) || 0) * 3600) * 1_000_000) /
              1_000_000
            : null,
        perMillionCharactersUsd:
          m.kind === 'SPEECH' && m.priceStatus !== 'UNKNOWN' ? perMillion(m.promptPrice) : null,
        raw,
        status: m.priceStatus,
        source: m.priceSource,
        verifiedAt: m.priceVerifiedAt,
      },
      capabilities: parseCapabilities(m.capabilitiesJson),
      inputModalities: list(m.inputModalities),
      outputModalities: list(m.outputModalities),
      supportsStructuredOutput: params.includes('structured_outputs'),
      supportsResponseFormat: params.includes('response_format'),
      supportedParameters: params,
      isAvailable: m.isAvailable,
      expirationDate: m.expirationDate,
      lastSeenAt: m.lastSeenAt,
    };
  }

  /** Catalog listing with optional filters. */
  async list(
    q: {
      kind?: AiModelKind | 'MODERATION';
      search?: string;
      availableOnly?: boolean;
      ids?: string[];
      provider?: AiTransportProvider;
    } = {},
  ) {
    let rows = await this.all();
    if (q.provider) rows = rows.filter((r) => r.provider === q.provider);
    if (q.kind) rows = rows.filter((r) => r.kind === q.kind);
    if (q.availableOnly !== false) rows = rows.filter((r) => r.isAvailable);
    if (q.ids) rows = rows.filter((r) => q.ids!.includes(r.id));
    if (q.search) {
      const s = q.search.toLowerCase();
      rows = rows.filter((r) => r.id.toLowerCase().includes(s) || r.name.toLowerCase().includes(s));
    }
    return rows.map((r) => this.view(r));
  }
}

export interface GroqSyncResult {
  provider: 'GROQ';
  listed: number;
  added: number;
  retired: number;
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
