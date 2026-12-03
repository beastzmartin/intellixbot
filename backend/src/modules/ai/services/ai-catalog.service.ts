import { Injectable, Logger } from '@nestjs/common';
import type { AiModel } from '@prisma/client';
import { AiModelKind } from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import { perMillion, price } from '../core/pricing';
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
    raw: Record<string, string>;
  };
  inputModalities: string[];
  outputModalities: string[];
  supportsStructuredOutput: boolean;
  supportsResponseFormat: boolean;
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
  private memo: { at: number; rows: AiModel[] } | null = null;

  constructor(
    private readonly settings: AiSettingsService,
    private readonly client: OpenRouterClient,
  ) {}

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
          return this.prisma.aiModel.upsert({
            where: { id: r.id },
            create: { ...r, isAvailable: true, lastSeenAt: now },
            update: { ...r, isAvailable: true, lastSeenAt: now },
          });
        }),
      );
    }
    await this.prisma.aiModel.updateMany({
      where: { id: { notIn: [...seen] }, isAvailable: true },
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
        raw,
      },
      inputModalities: list(m.inputModalities),
      outputModalities: list(m.outputModalities),
      supportsStructuredOutput: params.includes('structured_outputs'),
      supportsResponseFormat: params.includes('response_format'),
      isAvailable: m.isAvailable,
      expirationDate: m.expirationDate,
      lastSeenAt: m.lastSeenAt,
    };
  }

  /** Catalog listing with optional filters. */
  async list(
    q: { kind?: AiModelKind; search?: string; availableOnly?: boolean; ids?: string[] } = {},
  ) {
    let rows = await this.all();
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

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
