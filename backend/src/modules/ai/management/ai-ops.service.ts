import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { AiModelKind, featureKind, usdToNanos } from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import { validateImage } from '../core/image';
import {
  AiTransportProvider,
  PROVIDER_LABEL,
  providerModelId,
  providerOfModel,
} from '../core/ai-provider';
import {
  JsonSchema,
  extractJson,
  stripNullOptionals,
  toStrictSchema,
  validateJson,
} from '../core/json-schema';
import {
  estimateAudioCostNanos,
  estimateSpeechCostNanos,
  estimateTextCostNanos,
  estimateTokens,
} from '../core/pricing';
import { isFreeModel } from '../core/voice-routing';
import { OpenRouterClient } from '../openrouter/openrouter.client';
import { checkTemplate, renderTemplate } from '../prompts/prompt-templates';
import { AiProviderRegistry } from '../providers/ai-provider.registry';
import { AiCatalogService } from '../services/ai-catalog.service';
import { AiEngineService } from '../services/ai-engine.service';
import { AiLedgerService } from '../services/ai-ledger.service';
import { AiPromptsService } from '../services/ai-prompts.service';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiAlertsService } from './ai-alerts.service';
import { AiControlStore } from './ai-control-store.service';
import { AiCreditsService } from './ai-credits.service';
import { nanosToUsdNumber, redact } from './control.core';

/** A one-second, 16 kHz mono WAV of a quiet tone, for the transcription smoke test. */
export function smokeTestWav(seconds = 1): Buffer {
  const rate = 16_000;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++)
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export interface SmokeStep {
  name: string;
  ok: boolean;
  skipped?: boolean;
  model?: string | null;
  latencyMs?: number;
  costUsd?: number;
  detail: string;
}

const SMOKE_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 120 },
    priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
  },
  required: ['title', 'priority'],
  additionalProperties: false,
};

/**
 * Operations for the AI Management & Control Center: key lifecycle, health, catalog sync with price history,
 * smoke tests and the prompt playground, and periodic upkeep. Calls here are real OpenRouter calls made with the
 * platform key; each is written to the request ledger as platform usage (no workspace).
 */
@Injectable()
export class AiOpsService {
  private readonly logger = new Logger(AiOpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly catalog: AiCatalogService,
    private readonly prompts: AiPromptsService,
    private readonly ledger: AiLedgerService,
    private readonly client: OpenRouterClient,
    private readonly registry: AiProviderRegistry,
    private readonly engine: AiEngineService,
    private readonly store: AiControlStore,
    private readonly alerts: AiAlertsService,
    private readonly credits: AiCreditsService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  private async keyEvent(
    action: string,
    hint: string | null,
    outcome: string | null,
    actorId: string | null,
    provider: AiTransportProvider = 'OPENROUTER',
  ) {
    await this.prisma.aiKeyEvent.create({
      data: { provider, scope: 'PLATFORM', action, hint, outcome, actorId },
    });
  }

  private async requireKey(): Promise<string> {
    const k = await this.settings.platformKey();
    if (!k)
      throw new AiException(
        'AI_NOT_CONFIGURED',
        'No active OpenRouter platform key. Add or enable one first.',
      );
    return k.apiKey;
  }

  // ---- keys --------------------------------------------------------------------------------------------------

  /** Verifies the new key with OpenRouter first; only a working key replaces the current one. */
  async rotateKey(actor: PlatformActor, apiKey: string, reason: string) {
    const key = apiKey.trim();
    if (!/^sk-or-[A-Za-z0-9_-]{8,}$/.test(key))
      throw new BadRequestException({
        code: 'AI_KEY_FORMAT',
        message: 'That does not look like an OpenRouter key (sk-or-…).',
      });
    const before = await this.settings.keyStatus();
    let info;
    try {
      info = await this.client.keyInfo(key);
    } catch (err) {
      const code = err instanceof ProviderError ? err.code : 'AI_NETWORK';
      await this.keyEvent('ROTATE_REJECTED', maskKey(key), code, actor.userId);
      throw new AiException(
        code === 'AI_KEY_INVALID' ? 'AI_KEY_INVALID' : 'AI_PROVIDER_UNAVAILABLE',
        code === 'AI_KEY_INVALID'
          ? 'OpenRouter rejected this key. The current key was kept.'
          : 'OpenRouter could not be reached to check the key. The current key was kept.',
      );
    }
    await this.settings.setPlatformKey(key, actor.userId);
    await this.settings.markPlatformKeyVerified();
    await this.settings.updatePlatformRow({ apiKeyDisabledAt: null });
    const action = before.platform.hint ? 'ROTATED' : 'SAVED';
    await this.keyEvent(action, maskKey(key), 'VERIFIED', actor.userId);
    await this.platformAudit.log(actor, {
      action: `ai.key.${action.toLowerCase()}`,
      targetType: 'AI_KEY',
      targetId: 'platform',
      reason,
      previous: { hint: before.platform.hint },
      updated: { hint: maskKey(key) },
    });
    await this.alerts.resolve('key:');
    return {
      ...(await this.settings.keyStatus()).platform,
      limitRemainingUsd: info.limitRemainingUsd,
    };
  }

  async setKeyDisabled(actor: PlatformActor, disabled: boolean, reason: string) {
    const row = await this.settings.platformRow();
    if (!row.apiKeyEncrypted && !(process.env.OPENROUTER_API_KEY || '').trim())
      throw new BadRequestException({
        code: 'AI_NOT_CONFIGURED',
        message: 'There is no key to switch.',
      });
    await this.settings.updatePlatformRow({ apiKeyDisabledAt: disabled ? new Date() : null });
    await this.keyEvent(disabled ? 'DISABLED' : 'ENABLED', row.apiKeyHint, null, actor.userId);
    await this.platformAudit.log(actor, {
      action: disabled ? 'ai.key.disabled' : 'ai.key.enabled',
      targetType: 'AI_KEY',
      targetId: 'platform',
      reason,
    });
    return (await this.settings.keyStatus()).platform;
  }

  async keyHistory() {
    return this.prisma.aiKeyEvent.findMany({
      where: { scope: 'PLATFORM' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** Key validity, limit and credits from OpenRouter, plus request health from the ledger (last hour / day). */
  async health() {
    const status = (await this.settings.keyStatus()).platform;
    const platformRow = await this.settings.platformRow();
    const key = await this.settings.platformKey();
    let connection: Record<string, unknown> = {
      state: key ? 'UNKNOWN' : status.disabledAt ? 'DISABLED' : 'NOT_CONFIGURED',
    };
    if (key) {
      const started = Date.now();
      try {
        const info = await this.client.keyInfo(key.apiKey);
        connection = {
          state: 'CONNECTED',
          latencyMs: Date.now() - started,
          label: info.label,
          limitUsd: info.limitUsd,
          usageUsd: info.usageUsd,
          limitRemainingUsd: info.limitRemainingUsd,
          isFreeTier: info.isFreeTier,
        };
        try {
          const c = await this.client.credits(key.apiKey);
          connection.creditsTotalUsd = c.totalUsd;
          connection.creditsUsedUsd = c.usedUsd;
          connection.creditsRemainingUsd =
            c.totalUsd !== null && c.usedUsd !== null ? c.totalUsd - c.usedUsd : null;
        } catch {
          connection.creditsTotalUsd = null; // this key cannot read account credits; shown as "not available"
        }
      } catch (err) {
        connection = {
          state:
            err instanceof ProviderError && err.code === 'AI_KEY_INVALID'
              ? 'KEY_REJECTED'
              : 'UNREACHABLE',
          latencyMs: Date.now() - started,
          error: err instanceof ProviderError ? err.code : 'AI_NETWORK',
        };
      }
    }
    const window = await this.prisma.$queryRaw<
      Array<{
        period: string;
        total: number;
        ok: number;
        failed: number;
        p95: number | null;
        avg: number | null;
      }>
    >`
      SELECT p.period,
             COUNT(r.id)::int AS total,
             COUNT(r.id) FILTER (WHERE r.status = 'SUCCESS')::int AS ok,
             COUNT(r.id) FILTER (WHERE r.status = 'FAILED')::int AS failed,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::float8 AS p95,
             AVG(r.latency_ms) FILTER (WHERE r.status IN ('SUCCESS','FAILED'))::float8 AS avg
      FROM (VALUES ('hour', now() - interval '1 hour'), ('day', now() - interval '1 day')) p(period, since)
      LEFT JOIN ai_requests r ON r.created_at >= p.since
      GROUP BY p.period`;
    const lastFailure = await this.prisma.aiRequest.findFirst({
      where: { status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
      select: { errorCode: true, model: true, requestedModel: true, createdAt: true },
    });
    return {
      key: status,
      connection,
      catalog: { refreshedAt: platformRow.catalogRefreshedAt, error: platformRow.catalogError },
      requests: Object.fromEntries(
        window.map((w) => [
          w.period,
          {
            total: w.total,
            succeeded: w.ok,
            failed: w.failed,
            successRate:
              w.ok + w.failed ? Math.round((w.ok / (w.ok + w.failed)) * 10_000) / 100 : null,
            p95LatencyMs: w.p95 === null ? null : Math.round(w.p95),
            avgLatencyMs: w.avg === null ? null : Math.round(w.avg),
          },
        ]),
      ),
      lastFailure,
      checkedAt: new Date(),
    };
  }

  // ---- catalog -----------------------------------------------------------------------------------------------

  /** Syncs the catalog from OpenRouter, then records a price snapshot for every model whose price changed. */
  async syncCatalog(actor: PlatformActor | null) {
    const counts = await this.catalog.refresh();
    const snapshots = await this.snapshotPrices();
    if (actor)
      await this.platformAudit.log(actor, {
        action: 'ai.catalog.synced',
        targetType: 'AI_CATALOG',
        reason: 'Manual sync',
        updated: { ...counts, priceChanges: snapshots },
      });
    await this.checkModels();
    return { ...counts, priceChanges: snapshots };
  }

  async snapshotPrices(): Promise<number> {
    // A model without a verified price has no price to record: "0" there means unknown, not free
    const models = await this.prisma.aiModel.findMany({
      where: { isAvailable: true, priceStatus: { not: 'UNKNOWN' } },
    });
    const latest = await this.prisma.$queryRaw<
      Array<{
        model_id: string;
        prompt_price: string;
        completion_price: string;
        request_price: string;
        audio_price: string;
      }>
    >`SELECT DISTINCT ON (model_id) model_id, prompt_price, completion_price, request_price, audio_price
      FROM ai_price_snapshots ORDER BY model_id, captured_at DESC`;
    const last = new Map(latest.map((l) => [l.model_id, l]));
    const changed = models.filter((m) => {
      const l = last.get(m.id);
      return (
        !l ||
        l.prompt_price !== m.promptPrice ||
        l.completion_price !== m.completionPrice ||
        l.request_price !== m.requestPrice ||
        l.audio_price !== m.audioPrice
      );
    });
    if (changed.length)
      await this.prisma.aiPriceSnapshot.createMany({
        data: changed.map((m) => ({
          modelId: m.id,
          promptPrice: m.promptPrice,
          completionPrice: m.completionPrice,
          requestPrice: m.requestPrice,
          audioPrice: m.audioPrice,
          provider: m.provider,
          source: m.priceStatus === 'ADMIN' ? 'ADMIN' : 'CATALOG',
          sourceNote: m.priceSource,
        })),
      });
    return changed.length;
  }

  async priceHistory(modelId: string) {
    return this.prisma.aiPriceSnapshot.findMany({
      where: { modelId },
      orderBy: { capturedAt: 'desc' },
      take: 50,
    });
  }

  /**
   * Models in use (defaults, fallbacks, feature routes) that are unavailable, expired or switched off raise an
   * alert; the alert closes when the model is usable again.
   */
  async checkModels() {
    const platform = await this.settings.platformConfig();
    const routes = await this.store.routes();
    const overrides = await this.store.overrides();
    const used = new Map<string, { kind: AiModelKind; where: string[] }>();
    const add = (id: string | null | undefined, kind: AiModelKind, where: string) => {
      if (!id) return;
      const e = used.get(id) || { kind, where: [] };
      e.where.push(where);
      used.set(id, e);
    };
    add(platform.defaultTextModel, 'TEXT', 'default text model');
    platform.textFallbackModels.forEach((m) => add(m, 'TEXT', 'text fallback'));
    add(platform.defaultTranscriptionModel, 'TRANSCRIPTION', 'default speech-to-text model');
    platform.transcriptionFallbackModels.forEach((m) =>
      add(m, 'TRANSCRIPTION', 'speech-to-text fallback'),
    );
    if (platform.speechEnabled && platform.defaultSpeechModel)
      add(platform.defaultSpeechModel, 'SPEECH', 'default speech model');
    if (platform.visionEnabled && platform.defaultVisionModel)
      add(platform.defaultVisionModel, 'TEXT', 'default vision model');
    for (const r of routes.values()) {
      const kind: AiModelKind = featureKind(r.feature.includes('.') ? r.feature : `${r.feature}.x`);
      add(r.primaryModel, kind, `${r.feature} primary`);
      r.fallbackModels.forEach((m) => add(m, kind, `${r.feature} fallback`));
    }
    if (!(await this.prisma.aiModel.count())) return { unavailable: [] };
    const unavailable: string[] = [];
    for (const [id, u] of used) {
      const row = await this.catalog.get(id);
      const off = overrides.get(id)?.enabled === false;
      if (this.catalog.isUsable(row, u.kind) && !off) {
        await this.alerts.resolve(`model:${id}`);
        continue;
      }
      unavailable.push(id);
      const provLabel =
        (row?.provider || providerOfModel(id)) === 'GROQ' ? 'Groq' : 'OpenRouter';
      await this.alerts.raise({
        kind: 'MODEL_UNAVAILABLE',
        severity: u.where.some((w) => w.includes('default') || w.includes('primary'))
          ? 'CRITICAL'
          : 'WARNING',
        dedupeKey: `model:${id}`,
        message: `${id} is ${off ? 'switched off' : row ? `not available on ${provLabel}` : `not in the ${provLabel} catalog`}; used as ${u.where.join(', ')}. Requests fall back to the next model.`,
        data: { model: id, provider: row?.provider || providerOfModel(id), usedAs: u.where },
      });
    }
    return { unavailable };
  }

  // ---- smoke tests -------------------------------------------------------------------------------------------

  private async tracked<T>(
    feature: string,
    model: string,
    estimate: bigint,
    run: () => Promise<{
      value: T;
      costUsd: number | null;
      promptTokens: number;
      completionTokens: number;
      audioSeconds?: number;
      provider?: string | null;
      generationId?: string | null;
      providerRequestId?: string | null;
      timings?: {
        queueMs: number | null;
        promptMs: number | null;
        completionMs: number | null;
        totalMs: number | null;
      } | null;
    }>,
  ) {
    const transportProvider = providerOfModel(model);
    const started = Date.now();
    const row = await this.ledger.reserve({
      workspaceId: null,
      userId: null,
      feature,
      operation: 'TEST',
      requestedModel: model,
      keySource: 'PLATFORM',
      transportProvider,
      estimatedCostNanos: estimate,
      workspaceBudgetNanos: null,
      // Admin tests count against the platform's monthly budget like any other platform-key request
      platformBudgetNanos: await this.settings
        .platformConfig()
        .then((c) =>
          c.platformMonthlyBudgetUsd === null ? null : usdToNanos(c.platformMonthlyBudgetUsd),
        ),
      perUserDailyRequests: null,
    });
    try {
      const r = await run();
      const cost = r.costUsd !== null ? usdToNanos(r.costUsd) : estimate;
      await this.ledger.complete(row.id, {
        status: 'SUCCESS',
        model,
        provider: r.provider ?? null,
        transportProvider,
        providerRequestId: r.providerRequestId ?? null,
        generationId: r.generationId ?? null,
        attempts: 1,
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        audioSeconds: r.audioSeconds ?? 0,
        costNanos: cost,
        costSource: r.costUsd !== null ? 'PROVIDER' : estimate > 0n ? 'ESTIMATED' : 'NONE',
        latencyMs: Date.now() - started,
        queueMs: r.timings?.queueMs ?? null,
        promptMs: r.timings?.promptMs ?? null,
        completionMs: r.timings?.completionMs ?? null,
        providerTotalMs: r.timings?.totalMs ?? null,
      });
      return {
        ok: true as const,
        value: r.value,
        latencyMs: Date.now() - started,
        costUsd: nanosToUsdNumber(cost),
        requestId: row.id,
      };
    } catch (err) {
      const code = err instanceof ProviderError ? err.code : 'INTERNAL';
      await this.ledger.complete(row.id, {
        status: 'FAILED',
        model,
        errorCode: code,
        errorMessage: (err as Error).message,
        attempts: 1,
        latencyMs: Date.now() - started,
      });
      return {
        ok: false as const,
        error: `${code}: ${(err as Error).message}`,
        latencyMs: Date.now() - started,
        costUsd: 0,
        requestId: row.id,
      };
    }
  }

  /**
   * Real end-to-end checks with the platform key: key, catalog, a text answer, a structured answer validated
   * against a schema, and speech-to-text. Steps that cannot run say why; nothing is simulated.
   */
  async runSmokeTests(
    actor: PlatformActor,
    opts: {
      provider?: 'OPENROUTER' | 'GROQ';
      includeTranscription?: boolean;
      textModel?: string | null;
      transcriptionModel?: string | null;
    },
  ) {
    if (opts.provider === 'GROQ') {
      return this.runGroqSmokeTests(actor, opts);
    }
    const steps: SmokeStep[] = [];
    const key = await this.settings.platformKey();
    if (!key) {
      steps.push({
        name: 'OpenRouter key',
        ok: false,
        detail: 'No active platform key: add or enable one under API Connections.',
      });
      return this.saveRun('SMOKE', steps, actor);
    }
    const t0 = Date.now();
    try {
      const info = await this.client.keyInfo(key.apiKey);
      steps.push({
        name: 'OpenRouter key',
        ok: true,
        latencyMs: Date.now() - t0,
        detail: `Accepted${info.limitRemainingUsd !== null ? `; ${info.limitRemainingUsd.toFixed(2)} USD left on its limit` : ''}.`,
      });
    } catch (err) {
      steps.push({
        name: 'OpenRouter key',
        ok: false,
        latencyMs: Date.now() - t0,
        detail: (err as Error).message,
      });
      return this.saveRun('SMOKE', steps, actor);
    }
    const t1 = Date.now();
    try {
      const c = await this.syncCatalog(null);
      steps.push({
        name: 'Model catalog',
        ok: c.text > 0,
        latencyMs: Date.now() - t1,
        detail: `${c.text} text and ${c.transcription} speech-to-text models, ${c.priceChanges} price changes recorded.`,
      });
    } catch (err) {
      steps.push({
        name: 'Model catalog',
        ok: false,
        latencyMs: Date.now() - t1,
        detail: (err as Error).message,
      });
    }
    const platform = await this.settings.platformConfig();
    const textModel = opts.textModel || platform.defaultTextModel;
    const textRow = await this.catalog.get(textModel);
    const text = await this.tracked(
      'admin.smoke_text',
      textModel,
      estimateTextCostNanos(textRow, 40, 30),
      async () => {
        const r = await this.client.chat(
          key.apiKey,
          {
            model: textModel,
            messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
            max_completion_tokens: 30,
            temperature: 0,
          },
          platform.requestTimeoutMs,
        );
        return {
          value: r.content,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.promptTokens,
          completionTokens: r.usage.completionTokens,
          provider: r.provider,
          generationId: r.generationId,
        };
      },
    );
    steps.push({
      name: 'Text answer',
      ok: text.ok && Boolean(String((text as { value?: unknown }).value || '').trim()),
      model: textModel,
      latencyMs: text.latencyMs,
      costUsd: text.costUsd,
      detail: text.ok ? `Answered: "${String(text.value).trim().slice(0, 60)}"` : text.error,
    });
    const strict = toStrictSchema(SMOKE_SCHEMA);
    const structured = await this.tracked(
      'admin.smoke_structured',
      textModel,
      estimateTextCostNanos(textRow, 120, 80),
      async () => {
        const supports = !textRow || this.catalog.supports(textRow, 'structured_outputs');
        const r = await this.client.chat(
          key.apiKey,
          {
            model: textModel,
            messages: [
              {
                role: 'user',
                content: supports
                  ? 'Turn this into a task: "call the bank about the invoice, it is urgent".'
                  : `Turn this into a task: "call the bank about the invoice, it is urgent". Reply with JSON only matching: ${JSON.stringify(strict)}`,
              },
            ],
            max_completion_tokens: 200,
            temperature: 0,
            ...(supports
              ? {
                  response_format: {
                    type: 'json_schema' as const,
                    json_schema: { name: 'smoke_task', strict: true, schema: strict },
                  },
                  provider: { require_parameters: true },
                }
              : {}),
          },
          platform.requestTimeoutMs,
        );
        return {
          value: r.content,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.promptTokens,
          completionTokens: r.usage.completionTokens,
          provider: r.provider,
          generationId: r.generationId,
        };
      },
    );
    if (structured.ok) {
      const parsed = tryJson(String(structured.value));
      const problems =
        parsed === undefined
          ? ['not JSON']
          : validateJson(stripNullOptionals(parsed, SMOKE_SCHEMA), SMOKE_SCHEMA);
      steps.push({
        name: 'Structured output',
        ok: problems.length === 0,
        model: textModel,
        latencyMs: structured.latencyMs,
        costUsd: structured.costUsd,
        detail: problems.length
          ? `Answer failed validation: ${problems.slice(0, 3).join('; ')}`
          : `Valid JSON: ${JSON.stringify(parsed).slice(0, 100)}`,
      });
    } else {
      steps.push({
        name: 'Structured output',
        ok: false,
        model: textModel,
        latencyMs: structured.latencyMs,
        detail: structured.error,
      });
    }
    if (opts.includeTranscription === false) {
      steps.push({
        name: 'Speech-to-text',
        ok: true,
        skipped: true,
        detail: 'Skipped by request.',
      });
    } else {
      const sttModel = opts.transcriptionModel || platform.defaultTranscriptionModel;
      const wav = smokeTestWav(1);
      const stt = await this.tracked('admin.smoke_voice', sttModel, 0n, async () => {
        const r = await this.client.transcribe(
          key.apiKey,
          { model: sttModel, audioBase64: wav.toString('base64'), format: 'wav', language: 'en' },
          platform.transcriptionTimeoutMs,
        );
        return {
          value: r.text,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.inputTokens,
          completionTokens: r.usage.outputTokens,
          audioSeconds: r.usage.seconds ?? 1,
          generationId: r.generationId,
        };
      });
      steps.push({
        name: 'Speech-to-text',
        ok: stt.ok,
        model: sttModel,
        latencyMs: stt.latencyMs,
        costUsd: stt.costUsd,
        detail: stt.ok
          ? `Transcribed a 1-second test tone${String(stt.value).trim() ? `: "${String(stt.value).trim().slice(0, 40)}"` : ' (no words, as expected)'}.`
          : stt.error,
      });
    }
    return this.saveRun('SMOKE', steps, actor, 'OPENROUTER');
  }

  private async runGroqSmokeTests(
    actor: PlatformActor,
    opts: {
      includeTranscription?: boolean;
      textModel?: string | null;
      transcriptionModel?: string | null;
    },
  ) {
    const steps: SmokeStep[] = [];
    const key = await this.settings.platformProviderKey('GROQ');
    if (!key) {
      steps.push({
        name: 'Groq key',
        ok: false,
        detail: 'No active Groq platform key: add and verify one under Providers & Credentials.',
      });
      return this.saveRun('SMOKE', steps, actor, 'GROQ');
    }
    const t0 = Date.now();
    try {
      const check = await this.registry.get('GROQ').verifyKey(key.apiKey);
      steps.push({
        name: 'Groq key',
        ok: true,
        latencyMs: Date.now() - t0,
        detail: `Accepted (${check.modelCount ?? 0} models visible).`,
      });
    } catch (err) {
      steps.push({
        name: 'Groq key',
        ok: false,
        latencyMs: Date.now() - t0,
        detail: (err as Error).message,
      });
      return this.saveRun('SMOKE', steps, actor, 'GROQ');
    }
    const t1 = Date.now();
    try {
      const sync = await this.catalog.refreshGroq();
      steps.push({
        name: 'Model catalog',
        ok: sync.listed > 0,
        latencyMs: Date.now() - t1,
        detail: `${sync.listed} active Groq models synced (${sync.added} added, ${sync.retired} retired).`,
      });
    } catch (err) {
      steps.push({
        name: 'Model catalog',
        ok: false,
        latencyMs: Date.now() - t1,
        detail: (err as Error).message,
      });
    }
    const platform = await this.settings.platformConfig();
    const groqTextModels = await this.catalog.list({ provider: 'GROQ', kind: 'TEXT' });
    const textModel =
      opts.textModel ||
      groqTextModels.find((m) => m.pricing.status !== 'UNKNOWN')?.id ||
      groqTextModels[0]?.id ||
      'groq:llama-3.1-8b-instant';
    const textRow = await this.catalog.get(textModel);
    const text = await this.tracked(
      'admin.smoke_text',
      textModel,
      this.catalog.isPriceUnknown(textRow) ? 0n : estimateTextCostNanos(textRow, 40, 30),
      async () => {
        const r = await this.registry.get('GROQ').chat(
          key.apiKey,
          {
            model: providerModelId(textModel),
            messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
            maxCompletionTokens: 30,
            temperature: 0,
          },
          platform.requestTimeoutMs,
        );
        return {
          value: r.content,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.promptTokens,
          completionTokens: r.usage.completionTokens,
          provider: r.provider,
          providerRequestId: r.providerRequestId,
          timings: r.timings,
        };
      },
    );
    steps.push({
      name: 'Text answer',
      ok: text.ok && Boolean(String((text as { value?: unknown }).value || '').trim()),
      model: textModel,
      latencyMs: text.latencyMs,
      costUsd: text.costUsd,
      detail: text.ok ? `Answered: "${String(text.value).trim().slice(0, 60)}"` : text.error,
    });
    const strict = toStrictSchema(SMOKE_SCHEMA);
    const caps = this.catalog.capabilities(textRow);
    const structured = await this.tracked(
      'admin.smoke_structured',
      textModel,
      this.catalog.isPriceUnknown(textRow) ? 0n : estimateTextCostNanos(textRow, 120, 80),
      async () => {
        const r = await this.registry.get('GROQ').chat(
          key.apiKey,
          {
            model: providerModelId(textModel),
            messages: [
              {
                role: 'user',
                content: caps?.structuredOutputs
                  ? 'Turn this into a task: "call the bank about the invoice, it is urgent".'
                  : `Turn this into a task: "call the bank about the invoice, it is urgent". Reply with JSON only matching: ${JSON.stringify(strict)}`,
              },
            ],
            maxCompletionTokens: 200,
            temperature: 0,
            responseFormat: caps?.structuredOutputs
              ? {
                  type: 'json_schema',
                  json_schema: { name: 'smoke_task', strict: true, schema: strict },
                }
              : caps?.jsonObject
                ? { type: 'json_object' }
                : undefined,
          },
          platform.requestTimeoutMs,
        );
        return {
          value: r.content,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.promptTokens,
          completionTokens: r.usage.completionTokens,
          provider: r.provider,
          providerRequestId: r.providerRequestId,
          timings: r.timings,
        };
      },
    );
    if (structured.ok) {
      const parsed = tryJson(String(structured.value));
      const problems =
        parsed === undefined
          ? ['not JSON']
          : validateJson(stripNullOptionals(parsed, SMOKE_SCHEMA), SMOKE_SCHEMA);
      steps.push({
        name: 'Structured output',
        ok: problems.length === 0,
        model: textModel,
        latencyMs: structured.latencyMs,
        costUsd: structured.costUsd,
        detail: problems.length
          ? `Answer failed validation: ${problems.slice(0, 3).join('; ')}`
          : `Valid JSON: ${JSON.stringify(parsed).slice(0, 100)}`,
      });
    } else {
      steps.push({
        name: 'Structured output',
        ok: false,
        model: textModel,
        latencyMs: structured.latencyMs,
        detail: structured.error,
      });
    }
    if (opts.includeTranscription === false) {
      steps.push({
        name: 'Speech-to-text',
        ok: true,
        skipped: true,
        detail: 'Skipped by request.',
      });
    } else {
      const groqStt = await this.catalog.list({ provider: 'GROQ', kind: 'TRANSCRIPTION' });
      const sttModel =
        opts.transcriptionModel || groqStt[0]?.id || 'groq:whisper-large-v3-turbo';
      const wav = smokeTestWav(1);
      const stt = await this.tracked('admin.smoke_voice', sttModel, 0n, async () => {
        const r = await this.registry
          .transcriber('GROQ')
          .transcribeFile(
            key.apiKey,
            { model: providerModelId(sttModel), audio: wav, format: 'wav', language: 'en' },
            platform.transcriptionTimeoutMs,
          );
        return {
          value: r.text,
          costUsd: r.usage.costUsd,
          promptTokens: r.usage.inputTokens,
          completionTokens: r.usage.outputTokens,
          audioSeconds: r.usage.seconds ?? 1,
          providerRequestId: r.providerRequestId,
        };
      });
      steps.push({
        name: 'Speech-to-text',
        ok: stt.ok,
        model: sttModel,
        latencyMs: stt.latencyMs,
        costUsd: stt.costUsd,
        detail: stt.ok
          ? `Transcribed 1-second test tone${String(stt.value).trim() ? `: "${String(stt.value).trim().slice(0, 40)}"` : ' (silent/tone)'}.`
          : stt.error,
      });
    }
    return this.saveRun('SMOKE', steps, actor, 'GROQ');
  }

  private async saveRun(
    kind: 'SMOKE' | 'PLAYGROUND' | 'CONTROLLED',
    steps: unknown[],
    actor: PlatformActor,
    provider?: string | null,
  ) {
    const list = steps as Array<{ ok: boolean; skipped?: boolean; costUsd?: number }>;
    const failed = list.filter((s) => !s.ok).length;
    const status = failed === 0 ? 'PASSED' : failed === list.length ? 'FAILED' : 'PARTIAL';
    const cost = list.reduce((s, x) => s + (x.costUsd || 0), 0);
    const run = await this.prisma.aiTestRun.create({
      data: {
        kind,
        status,
        provider: provider ?? null,
        resultsJson: JSON.stringify(steps),
        costNanos: usdToNanos(cost),
        startedBy: actor.userId,
      },
    });
    return {
      id: run.id,
      kind,
      status,
      provider: run.provider,
      steps,
      costUsd: cost,
      createdAt: run.createdAt,
    };
  }

  async testRuns(kind?: string) {
    const rows = await this.prisma.aiTestRun.findMany({
      where: kind ? { kind } : {},
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      provider: r.provider,
      steps: JSON.parse(r.resultsJson),
      costUsd: nanosToUsdNumber(r.costNanos),
      startedBy: r.startedBy,
      createdAt: r.createdAt,
    }));
  }

  // ---- prompt playground -------------------------------------------------------------------------------------

  /**
   * Runs a template (a stored version or an unsaved draft) with sample variables on up to three models side by
   * side, and validates each answer against an optional JSON Schema.
   */
  async playground(
    actor: PlatformActor,
    input: {
      templateKey: string;
      version?: number | null;
      draft?: { system: string; user: string } | null;
      variables: Record<string, string>;
      models: string[];
      schema?: JsonSchema | null;
      maxOutputTokens?: number;
      temperature?: number;
    },
  ) {
    const all = await this.prompts.list();
    const tpl = all.find((t) => t.key === input.templateKey);
    if (!tpl)
      throw new NotFoundException({
        code: 'AI_TEMPLATE_NOT_FOUND',
        message: 'Unknown prompt template.',
      });
    let system: string;
    let user: string;
    let label: string;
    if (input.draft) {
      const problems = checkTemplate({
        required: tpl.required,
        optional: tpl.optional,
        system: input.draft.system,
        user: input.draft.user,
      });
      if (problems.length)
        throw new BadRequestException({
          code: 'AI_TEMPLATE_INVALID',
          message: problems.join('. '),
        });
      ({ system, user } = input.draft);
      label = 'draft';
    } else {
      const v = input.version ?? tpl.activeVersion;
      const stored = tpl.versions.find((x) => x.version === v);
      if (stored) ({ system, user } = stored);
      else if (v === tpl.builtin.version) ({ system, user } = tpl.builtin);
      else
        throw new NotFoundException({
          code: 'AI_TEMPLATE_VERSION_NOT_FOUND',
          message: `Version ${v} does not exist.`,
        });
      label = `v${v}`;
    }
    let rendered: { system: string; user: string };
    try {
      rendered = renderTemplate(
        { key: tpl.key, required: tpl.required, optional: tpl.optional, system, user },
        input.variables,
      );
    } catch (err) {
      throw new BadRequestException({ code: 'AI_INVALID_INPUT', message: (err as Error).message });
    }
    const platform = await this.settings.platformConfig();
    const models = [...new Set(input.models)].slice(0, 3);
    if (!models.length)
      throw new BadRequestException({
        code: 'AI_INVALID_INPUT',
        message: 'Choose at least one model.',
      });
    const orKey = models.some((m) => providerOfModel(m) === 'OPENROUTER')
      ? await this.requireKey()
      : null;
    const groqKey = models.some((m) => providerOfModel(m) === 'GROQ')
      ? (await this.settings.platformProviderKey('GROQ'))?.apiKey || null
      : null;
    if (models.some((m) => providerOfModel(m) === 'GROQ') && !groqKey) {
      throw new AiException(
        'AI_NOT_CONFIGURED',
        'No active Groq platform key. Add and enable one under Providers & Credentials first.',
      );
    }
    const strict = input.schema ? toStrictSchema(input.schema) : null;
    const maxOut = Math.min(4_000, input.maxOutputTokens || 800);
    const results = [];
    for (const model of models) {
      const row = await this.catalog.get(model);
      if (!this.catalog.isUsable(row, 'TEXT')) {
        results.push({
          name: model,
          model,
          ok: false,
          detail: 'Not an available text model in the catalog.',
        });
        continue;
      }
      const prov = providerOfModel(model);
      const caps = prov === 'GROQ' ? this.catalog.capabilities(row!) : null;
      const supportsJsonSchema =
        prov === 'OPENROUTER'
          ? this.catalog.supports(row!, 'structured_outputs')
          : Boolean(caps?.structuredOutputs);
      const messages = [
        ...(rendered.system ? [{ role: 'system' as const, content: rendered.system }] : []),
        {
          role: 'user' as const,
          content:
            strict && !supportsJsonSchema
              ? `${rendered.user}\n\nReply with JSON only matching: ${JSON.stringify(strict)}`
              : rendered.user,
        },
      ];
      const est = this.catalog.isPriceUnknown(row)
        ? 0n
        : estimateTextCostNanos(
            row,
            estimateTokens(messages.map((m) => m.content).join('\n')),
            maxOut,
          );
      const r = await this.tracked('admin.playground', model, est, async () => {
        if (prov === 'GROQ') {
          const res = await this.registry.get('GROQ').chat(
            groqKey!,
            {
              model: providerModelId(model),
              messages,
              maxCompletionTokens: row?.maxCompletionTokens
                ? Math.min(maxOut, row.maxCompletionTokens)
                : maxOut,
              temperature: input.temperature ?? 0.3,
              responseFormat:
                strict && supportsJsonSchema
                  ? {
                      type: 'json_schema',
                      json_schema: { name: 'playground', strict: true, schema: strict },
                    }
                  : strict && caps?.jsonObject
                    ? { type: 'json_object' }
                    : undefined,
            },
            platform.requestTimeoutMs,
          );
          return {
            value: { content: res.content, usage: res.usage },
            costUsd: res.usage.costUsd,
            promptTokens: res.usage.promptTokens,
            completionTokens: res.usage.completionTokens,
            provider: res.provider,
            providerRequestId: res.providerRequestId,
            timings: res.timings,
          };
        }
        const res = await this.client.chat(
          orKey!,
          {
            model,
            messages,
            max_completion_tokens: row?.maxCompletionTokens
              ? Math.min(maxOut, row.maxCompletionTokens)
              : maxOut,
            temperature: input.temperature ?? 0.3,
            ...(strict && supportsJsonSchema
              ? {
                  response_format: {
                    type: 'json_schema' as const,
                    json_schema: { name: 'playground', strict: true, schema: strict },
                  },
                }
              : {}),
          },
          platform.requestTimeoutMs,
        );
        return {
          value: { content: res.content, usage: res.usage },
          costUsd: res.usage.costUsd,
          promptTokens: res.usage.promptTokens,
          completionTokens: res.usage.completionTokens,
          provider: res.provider,
          generationId: res.generationId,
        };
      });
      if (!r.ok) {
        results.push({ name: model, model, ok: false, latencyMs: r.latencyMs, detail: r.error });
        continue;
      }
      const out = r.value as {
        content: string;
        usage: { promptTokens: number; completionTokens: number };
      };
      let validation: string[] | null = null;
      if (input.schema) {
        const parsed = tryJson(out.content);
        validation =
          parsed === undefined
            ? ['The answer is not JSON.']
            : validateJson(stripNullOptionals(parsed, input.schema), input.schema);
      }
      results.push({
        name: model,
        model,
        ok: validation ? validation.length === 0 : true,
        latencyMs: r.latencyMs,
        costUsd: r.costUsd,
        promptTokens: out.usage.promptTokens,
        completionTokens: out.usage.completionTokens,
        output: out.content.slice(0, 6_000),
        validation,
        detail:
          validation === null
            ? 'Answered.'
            : validation.length
              ? `Invalid: ${validation.slice(0, 3).join('; ')}`
              : 'Valid against the schema.',
      });
    }
    const run = await this.saveRun('PLAYGROUND', results, actor);
    return { ...run, template: `${tpl.key} ${label}`, rendered };
  }

  // ---- controlled multi-modal testing playground & security audit (§15, §16) --------------------------------

  private async resolvePlaygroundWorkspaceActor(actor: PlatformActor, workspaceId: string) {
    const ws = await this.prisma.workspace.findFirst({
      where: { id: workspaceId, deletedAt: null },
      select: { id: true, name: true, ownerId: true },
    });
    if (!ws)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    const ownMembership = actor.userId
      ? await this.prisma.workspaceMembership.findFirst({
          where: { workspaceId: ws.id, userId: actor.userId, status: 'ACTIVE' },
          select: { userId: true },
        })
      : null;
    const testUserId =
      actor.userId === ws.ownerId || ownMembership ? (actor.userId as string) : ws.ownerId;
    return { workspace: ws, actor: { userId: testUserId, workspaceId: ws.id } };
  }

  private defaultFeatureForMode(
    mode:
      | 'TEXT'
      | 'STRUCTURED_JSON'
      | 'TRANSCRIPTION'
      | 'TRANSLATION'
      | 'SPEECH'
      | 'VISION'
      | 'ROUTE_CHECK',
    requestedFeature?: string,
  ): { feature: string; kind: AiModelKind } {
    if (requestedFeature && mode === 'ROUTE_CHECK') {
      return { feature: requestedFeature, kind: featureKind(requestedFeature) };
    }
    switch (mode) {
      case 'TRANSCRIPTION':
        return { feature: requestedFeature || 'audio.transcribe', kind: 'TRANSCRIPTION' };
      case 'TRANSLATION':
        return { feature: requestedFeature || 'audio.translate', kind: 'TRANSCRIPTION' };
      case 'SPEECH':
        return { feature: requestedFeature || 'audio.synthesize', kind: 'SPEECH' };
      case 'VISION':
        return { feature: requestedFeature || 'text.generate', kind: 'TEXT' };
      case 'STRUCTURED_JSON':
        return { feature: requestedFeature || 'text.extract', kind: 'TEXT' };
      case 'TEXT':
      default:
        return { feature: requestedFeature || 'text.generate', kind: 'TEXT' };
    }
  }

  /**
   * Pre-flight check for the Controlled AI Testing Playground: resolves the production model chain, funding source
   * and billing mode, and clearly reports whether running the test will consume paid usage.
   */
  async controlledTestPreflight(
    actor: PlatformActor,
    input: {
      mode:
        | 'TEXT'
        | 'STRUCTURED_JSON'
        | 'TRANSCRIPTION'
        | 'TRANSLATION'
        | 'SPEECH'
        | 'VISION'
        | 'ROUTE_CHECK';
      workspaceId: string;
      feature?: string;
      model?: string;
    },
  ) {
    const { workspace, actor: wsActor } = await this.resolvePlaygroundWorkspaceActor(
      actor,
      input.workspaceId,
    );
    const { feature, kind } = this.defaultFeatureForMode(input.mode, input.feature);
    const [platform, wsConfig, availabilityMap, chain, billingMode] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.workspaceConfig(workspace.id),
      this.engine.availability(wsActor, [feature]),
      this.engine.modelChain(wsActor, feature, kind).catch(() => []),
      this.credits.mode(workspace.id, null).catch(() => 'BUDGET'),
    ]);
    const targetId = input.model || chain[0]?.id || null;
    const targetRow = targetId ? await this.catalog.get(targetId) : null;
    const provider = targetId ? providerOfModel(targetId) : 'OPENROUTER';
    const cred = await this.settings.resolveProviderCredential(
      workspace.id,
      platform,
      wsConfig,
      provider,
    );
    const fundingSource = cred.ok ? cred.source : 'UNCONFIGURED';
    const isRouteOnly = input.mode === 'ROUTE_CHECK';
    const free = targetRow ? isFreeModel({ id: targetRow.id, row: targetRow }) : false;
    const paidUsage = !isRouteOnly && !free;
    const estNanos =
      isRouteOnly || !targetRow || this.catalog.isPriceUnknown(targetRow)
        ? 0n
        : kind === 'TRANSCRIPTION'
          ? estimateAudioCostNanos(targetRow, 2)
          : kind === 'SPEECH'
            ? estimateSpeechCostNanos(targetRow, 80)
            : estimateTextCostNanos(targetRow, 180, 120);
    return {
      workspace: { id: workspace.id, name: workspace.name },
      mode: input.mode,
      feature,
      kind,
      available: Boolean(availabilityMap[feature]?.available),
      refusalReason: availabilityMap[feature]?.reason ?? null,
      resolvedModel: targetId,
      provider,
      chain,
      fundingSource,
      billingMode,
      paidUsage,
      priceStatus: targetRow?.priceStatus ?? 'UNKNOWN',
      estimatedCostUsd: nanosToUsdNumber(estNanos),
      warning: isRouteOnly
        ? 'Route simulation only — no provider call or paid usage will occur.'
        : paidUsage
          ? fundingSource === 'WORKSPACE'
            ? `This test invokes ${PROVIDER_LABEL[provider]} using ${workspace.name}'s BYOK credential and may incur provider charges.`
            : `This test runs through the production pipeline on platform credentials (${billingMode}) and will consume paid usage / workspace quotas.`
          : 'This model is verified free ($0); workspace request quotas and rate limits still apply.',
    };
  }

  /**
   * Executes a controlled test through `AiEngineService` (same production routing, authorization, privacy rules,
   * rate limits, quotas and credit ledger). Never exposes an arbitrary tool-execution endpoint and never reads
   * workspace business records.
   */
  async runControlledTest(
    actor: PlatformActor,
    input: {
      mode:
        | 'TEXT'
        | 'STRUCTURED_JSON'
        | 'TRANSCRIPTION'
        | 'TRANSLATION'
        | 'SPEECH'
        | 'VISION'
        | 'ROUTE_CHECK';
      workspaceId: string;
      feature?: string;
      model?: string;
      prompt?: string;
      schema?: Record<string, unknown>;
      audioBase64?: string;
      imageBase64?: string;
      imageMimeType?: string;
      language?: string;
      voice?: string;
      maxOutputTokens?: number;
      temperature?: number;
    },
  ) {
    const preflight = await this.controlledTestPreflight(actor, input);
    const { actor: wsActor } = await this.resolvePlaygroundWorkspaceActor(actor, input.workspaceId);
    const started = Date.now();

    if (input.mode === 'ROUTE_CHECK') {
      const step = {
        name: `Route check (${preflight.feature})`,
        ok: preflight.available && preflight.chain.length > 0,
        model: preflight.resolvedModel,
        latencyMs: Date.now() - started,
        costUsd: 0,
        detail:
          preflight.chain.length > 0
            ? `Chain: ${preflight.chain.map((c) => c.id).join(' → ')} (${preflight.fundingSource})`
            : preflight.refusalReason || 'No eligible models resolved for this feature.',
      };
      const saved = await this.saveRun('CONTROLLED', [step], actor, preflight.provider);
      return {
        ...saved,
        preflight,
        paidUsage: false,
        sanitizedOutput: step.detail,
        usage: null,
        timings: null,
        error: step.ok ? null : step.detail,
      };
    }

    try {
      const promptText =
        (input.prompt || '').trim() ||
        (input.mode === 'STRUCTURED_JSON'
          ? 'Prepare quarterly board tasks for Friday with high priority.'
          : input.mode === 'SPEECH'
            ? 'Intellix AI speech synthesis verification is operational.'
            : input.mode === 'VISION'
              ? 'Describe the main shapes or colours visible in this test image in one sentence.'
              : 'Summarise in one concise sentence why atomic credit reservations prevent overspending.');

      let sanitizedOutput = '';
      let meta: Awaited<ReturnType<AiEngineService['complete']>>['meta'] | null = null;
      let extra: Record<string, unknown> = {};

      if (input.mode === 'TEXT') {
        const r = await this.engine.complete({
          actor: wsActor,
          feature: preflight.feature,
          operation: 'GENERATE',
          template: 'text.generate',
          variables: {
            instruction: promptText,
            context: '',
            tone: '',
            format: 'Concise plain text under 60 words',
            languageInstruction: 'Answer in English.',
          },
          inputText: promptText,
          model: input.model || null,
          maxOutputTokens: input.maxOutputTokens ?? 250,
          temperature: input.temperature ?? 0.2,
          cache: false,
        });
        sanitizedOutput = redact(r.text, 1_500) || '';
        meta = r.meta;
      } else if (input.mode === 'STRUCTURED_JSON') {
        const schema = (input.schema as JsonSchema) || SMOKE_SCHEMA;
        const r = await this.engine.structured({
          actor: wsActor,
          feature: preflight.feature,
          operation: 'EXTRACT',
          template: 'text.extract',
          variables: {
            text: promptText,
            instructions: 'Extract structured JSON fields matching the schema.',
            languageInstruction: 'Use English.',
            referenceDate: new Date().toISOString().slice(0, 10),
            timezone: 'UTC',
          },
          inputText: promptText,
          schema,
          schemaName: 'controlled_playground',
          model: input.model || null,
          maxOutputTokens: input.maxOutputTokens ?? 400,
          temperature: input.temperature ?? 0,
          cache: false,
        });
        sanitizedOutput = redact(JSON.stringify(r.data, null, 2), 1_500) || '';
        meta = r.meta;
        extra = { outputStrategy: r.meta.outputStrategy ?? null };
      } else if (input.mode === 'TRANSCRIPTION' || input.mode === 'TRANSLATION') {
        const audio = input.audioBase64
          ? Buffer.from(input.audioBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
          : smokeTestWav(1);
        const r =
          input.mode === 'TRANSLATION'
            ? await this.engine.translateAudio({
                actor: wsActor,
                feature: preflight.feature,
                audio,
                model: input.model || null,
                cache: false,
              })
            : await this.engine.transcribe({
                actor: wsActor,
                feature: preflight.feature,
                audio,
                language: input.language || 'en',
                model: input.model || null,
                cache: false,
              });
        sanitizedOutput =
          redact(r.text, 1_500) || '(1-second synthetic test tone transcribed cleanly with no words)';
        meta = r.meta;
        extra = {
          detectedLanguage: r.language,
          sourceLanguage: r.sourceLanguage ?? null,
          durationSeconds: r.durationSeconds,
          segmentCount: r.segments.length,
        };
      } else if (input.mode === 'SPEECH') {
        const r = await this.engine.synthesizeSpeech({
          actor: wsActor,
          feature: preflight.feature,
          text: promptText.slice(0, 200),
          voice: input.voice || null,
          language: input.language || 'en',
          model: input.model || null,
        });
        sanitizedOutput = `Synthesized ${r.audio.length.toLocaleString('en')} bytes (${r.contentType}, voice "${r.voice}", ${r.characters} chars).`;
        meta = r.meta;
        extra = {
          contentType: r.contentType,
          voice: r.voice,
          characters: r.characters,
          audioBytes: r.audio.length,
          audioBase64: r.audio.length <= 512_000 ? r.audio.toString('base64') : null,
        };
      } else if (input.mode === 'VISION') {
        const rawImg = input.imageBase64
          ? Buffer.from(input.imageBase64.replace(/^data:[^;]+;base64,/, ''), 'base64')
          : syntheticTestPng32();
        const platform = await this.settings.platformConfig();
        const validated = validateImage(
          rawImg,
          input.imageBase64 ? input.imageMimeType || null : 'image/png',
          platform.maxImageBytes,
        );
        const r = await this.engine.complete({
          actor: wsActor,
          feature: preflight.feature,
          operation: 'GENERATE',
          template: 'text.generate',
          variables: {
            instruction: promptText,
            context: '',
            tone: '',
            format: 'One concise sentence',
            languageInstruction: 'Answer in English.',
          },
          inputText: promptText,
          images: [validated],
          model: input.model || null,
          maxOutputTokens: input.maxOutputTokens ?? 250,
          temperature: input.temperature ?? 0.2,
          cache: false,
        });
        sanitizedOutput = redact(r.text, 1_500) || '';
        meta = r.meta;
        extra = {
          imageFormat: validated.format,
          dimensions: `${validated.width}x${validated.height}`,
          metadataRemoved: validated.metadataRemoved,
        };
      }

      const reqRow = meta
        ? await this.prisma.aiRequest.findUnique({ where: { id: meta.requestId } })
        : null;
      const step = {
        name: `Controlled ${input.mode}`,
        ok: true,
        model: meta?.model ?? preflight.resolvedModel,
        latencyMs: meta?.latencyMs ?? Date.now() - started,
        costUsd: meta?.costUsd ?? 0,
        detail: sanitizedOutput.slice(0, 240),
      };
      const saved = await this.saveRun(
        'CONTROLLED',
        [step],
        actor,
        meta?.transportProvider ?? preflight.provider,
      );
      return {
        ...saved,
        preflight,
        paidUsage: preflight.paidUsage,
        requestId: meta?.requestId ?? null,
        sanitizedOutput,
        extra,
        usage: meta
          ? {
              model: meta.model,
              transportProvider: meta.transportProvider,
              keySource: meta.keySource,
              fallbackUsed: meta.fallbackUsed,
              attempts: meta.attempts,
              promptTokens: meta.promptTokens,
              completionTokens: meta.completionTokens,
              audioSeconds: meta.audioSeconds,
              speechChars: meta.speechChars ?? reqRow?.speechChars ?? 0,
              costUsd: meta.costUsd,
              costSource: meta.costSource,
              chargedUsd:
                reqRow?.chargedNanos != null ? nanosToUsdNumber(reqRow.chargedNanos) : null,
              billingMode: reqRow?.billingMode ?? preflight.billingMode,
            }
          : null,
        timings: {
          latencyMs: meta?.latencyMs ?? Date.now() - started,
          queueMs: meta?.timings?.queueMs ?? reqRow?.queueMs ?? null,
          promptMs: meta?.timings?.promptMs ?? reqRow?.promptMs ?? null,
          completionMs: meta?.timings?.completionMs ?? reqRow?.completionMs ?? null,
          providerTotalMs: meta?.timings?.providerTotalMs ?? reqRow?.providerTotalMs ?? null,
        },
        error: null,
      };
    } catch (err) {
      const code = (err as { code?: string })?.code || 'AI_TEST_FAILED';
      const message = redact((err as Error)?.message || 'Test failed.', 400) || 'Test failed.';
      const step = {
        name: `Controlled ${input.mode}`,
        ok: false,
        model: preflight.resolvedModel,
        latencyMs: Date.now() - started,
        costUsd: 0,
        detail: `${code}: ${message}`,
      };
      const saved = await this.saveRun('CONTROLLED', [step], actor, preflight.provider);
      return {
        ...saved,
        preflight,
        paidUsage: false,
        requestId: null,
        sanitizedOutput: null,
        extra: {},
        usage: null,
        timings: {
          latencyMs: Date.now() - started,
          queueMs: null,
          promptMs: null,
          completionMs: null,
          providerTotalMs: null,
        },
        error: { code, message },
      };
    }
  }

  /**
   * AI configuration, routing, policy and credential audit trail. Raw secrets are never stored and all metadata is
   * additionally passed through `redact()` as defense in depth.
   */
  async auditHistory(q: {
    targetType?: string;
    provider?: 'OPENROUTER' | 'GROQ';
    workspaceId?: string;
    limit?: number;
  }) {
    const take = Math.min(200, Math.max(1, q.limit || 60));
    const where: Prisma.PlatformAuditLogWhereInput = {
      OR: [{ action: { startsWith: 'ai.' } }, { targetType: { startsWith: 'AI_' } }],
      ...(q.targetType ? { targetType: q.targetType } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(q.provider ? { targetId: q.provider } : {}),
    };
    const [logs, keyEvents] = await Promise.all([
      this.prisma.platformAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
      }),
      this.prisma.aiKeyEvent.findMany({
        where: {
          ...(q.provider ? { provider: q.provider } : {}),
          ...(q.workspaceId ? { scope: 'WORKSPACE', scopeId: q.workspaceId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(take, 60),
      }),
    ]);
    const actorIds = [
      ...new Set(
        [...logs.map((l) => l.adminUserId), ...keyEvents.map((k) => k.actorId)].filter(
          (x): x is string => Boolean(x),
        ),
      ),
    ];
    const actors = actorIds.length
      ? new Map(
          (
            await this.prisma.user.findMany({
              where: { id: { in: actorIds } },
              select: { id: true, displayName: true, email: true },
            })
          ).map((u) => [u.id, u.displayName || u.email || u.id]),
        )
      : new Map<string, string>();
    return {
      auditLogs: logs.map((l) => ({
        id: l.id,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        workspaceId: l.workspaceId,
        reason: redact(l.reason, 400),
        actorId: l.adminUserId,
        actorName:
          l.adminLabel ||
          (l.adminUserId ? actors.get(l.adminUserId) || 'Administrator' : 'System'),
        ipAddress: l.ipAddress,
        previous: redact(l.previous, 400),
        summary: redact(l.updated || l.previous, 600),
        createdAt: l.createdAt,
      })),
      keyEvents: keyEvents.map((k) => ({
        id: k.id,
        provider: k.provider,
        scope: k.scope,
        scopeId: k.scopeId,
        action: k.action,
        hint: k.hint,
        outcome: k.outcome,
        actorId: k.actorId,
        actorName: k.actorId ? actors.get(k.actorId) || 'Administrator' : 'System',
        createdAt: k.createdAt,
      })),
    };
  }

  // ---- upkeep ------------------------------------------------------------------------------------------------

  /** Retention, price history, cost corrections on credits, model and provider-credit alerts. */
  async upkeep() {
    const cfg = await this.store.config();
    const out: Record<string, number> = {};
    out.previewsDeleted = (
      await this.prisma.aiRequestPayload.deleteMany({ where: { expiresAt: { lt: new Date() } } })
    ).count;
    const cutoff = new Date(Date.now() - cfg.privacy.requestRetentionDays * 86_400_000);
    out.requestsDeleted = (
      await this.prisma.aiRequest.deleteMany({
        where: { createdAt: { lt: cutoff }, status: { not: 'PENDING' } },
      })
    ).count;
    out.priceChanges = await this.snapshotPrices();
    // Debits made on an estimate are corrected once OpenRouter's recorded cost is in
    const stale = await this.prisma.$queryRaw<Array<{ request_id: string }>>`
      SELECT e.request_id FROM ai_credit_entries e JOIN ai_requests r ON r.id = e.request_id
      WHERE e.entry_type = 'USAGE' AND e.cost_nanos IS DISTINCT FROM r.cost_nanos AND r.cost_source = 'GENERATION'
      LIMIT 100`;
    out.creditCorrections = 0;
    for (const s of stale)
      if ((await this.credits.resettle(s.request_id)) === 'ADJUSTED') out.creditCorrections++;
    await this.checkModels().catch(() => undefined);
    const key = await this.settings.platformKey();
    if (key) {
      try {
        const info = await this.client.keyInfo(key.apiKey);
        await this.alerts.resolve('key:');
        if (info.limitRemainingUsd !== null && info.limitRemainingUsd < cfg.providerLowCreditUsd)
          await this.alerts.raise({
            kind: 'PROVIDER_LOW_CREDITS',
            severity: info.limitRemainingUsd <= 0 ? 'CRITICAL' : 'WARNING',
            dedupeKey: 'provider-credits',
            message: `The OpenRouter key has ${info.limitRemainingUsd.toFixed(2)} USD left on its limit.`,
            data: { limitRemainingUsd: info.limitRemainingUsd },
          });
        else await this.alerts.resolve('provider-credits');
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'AI_KEY_INVALID')
          await this.alerts.raise({
            kind: 'KEY_PROBLEM',
            severity: 'CRITICAL',
            dedupeKey: 'key:platform',
            message:
              'OpenRouter rejects the platform key. AI requests on the platform key will fail until it is replaced.',
          });
      }
    }
    return out;
  }

  hash(s: string) {
    return crypto.createHash('sha256').update(s).digest('hex');
  }
}

function tryJson(text: string): unknown {
  try {
    return extractJson(text);
  } catch {
    return undefined;
  }
}

function maskKey(k: string): string {
  return k.length <= 12 ? '••••' : `${k.slice(0, 8)}…${k.slice(-4)}`;
}

/** Deterministic 32x32 RGB PNG for vision smoke/playground checks (passes header & minimum dimension checks). */
function syntheticTestPng32(): Buffer {
  const width = 32;
  const height = 32;
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const base = y * rowSize;
    raw[base] = 0;
    for (let x = 0; x < width; x++) {
      const px = base + 1 + x * 3;
      const border = x < 4 || x >= 28 || y < 4 || y >= 28;
      raw[px] = border ? 49 : 241;
      raw[px + 1] = border ? 46 : 245;
      raw[px + 2] = border ? 129 : 249;
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    let crc = 0xffffffff;
    for (let i = 0; i < body.length; i++) {
      crc ^= body[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const c = Buffer.alloc(4);
    c.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit RGB
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
