import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { AiModelKind, usdToNanos } from '../core/ai.constants';
import { AiException, ProviderError } from '../core/ai-errors';
import {
  JsonSchema,
  extractJson,
  stripNullOptionals,
  toStrictSchema,
  validateJson,
} from '../core/json-schema';
import { estimateTextCostNanos, estimateTokens } from '../core/pricing';
import { OpenRouterClient } from '../openrouter/openrouter.client';
import { checkTemplate, renderTemplate } from '../prompts/prompt-templates';
import { AiCatalogService } from '../services/ai-catalog.service';
import { AiLedgerService } from '../services/ai-ledger.service';
import { AiPromptsService } from '../services/ai-prompts.service';
import { AiSettingsService } from '../services/ai-settings.service';
import { AiAlertsService } from './ai-alerts.service';
import { AiControlStore } from './ai-control-store.service';
import { AiCreditsService } from './ai-credits.service';
import { nanosToUsdNumber } from './control.core';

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
  ) {
    await this.prisma.aiKeyEvent.create({
      data: { scope: 'PLATFORM', action, hint, outcome, actorId },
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
    const models = await this.prisma.aiModel.findMany({ where: { isAvailable: true } });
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
    for (const r of routes.values()) {
      const kind: AiModelKind =
        /(^|[._])voice$/.test(r.feature) || r.feature.startsWith('audio')
          ? 'TRANSCRIPTION'
          : 'TEXT';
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
      await this.alerts.raise({
        kind: 'MODEL_UNAVAILABLE',
        severity: u.where.some((w) => w.includes('default') || w.includes('primary'))
          ? 'CRITICAL'
          : 'WARNING',
        dedupeKey: `model:${id}`,
        message: `${id} is ${off ? 'switched off' : row ? 'not available on OpenRouter' : 'not in the OpenRouter catalog'}; used as ${u.where.join(', ')}. Requests fall back to the next model.`,
        data: { model: id, usedAs: u.where },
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
    }>,
  ) {
    const started = Date.now();
    const row = await this.ledger.reserve({
      workspaceId: null,
      userId: null,
      feature,
      operation: 'TEST',
      requestedModel: model,
      keySource: 'PLATFORM',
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
      const cost = r.costUsd !== null ? usdToNanos(r.costUsd) : 0n;
      await this.ledger.complete(row.id, {
        status: 'SUCCESS',
        model,
        provider: r.provider ?? null,
        generationId: r.generationId ?? null,
        attempts: 1,
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        audioSeconds: r.audioSeconds ?? 0,
        costNanos: cost,
        costSource: r.costUsd !== null ? 'PROVIDER' : 'NONE',
        latencyMs: Date.now() - started,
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
      includeTranscription?: boolean;
      textModel?: string | null;
      transcriptionModel?: string | null;
    },
  ) {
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
    return this.saveRun('SMOKE', steps, actor);
  }

  private async saveRun(kind: 'SMOKE' | 'PLAYGROUND', steps: unknown[], actor: PlatformActor) {
    const list = steps as Array<{ ok: boolean; skipped?: boolean; costUsd?: number }>;
    const failed = list.filter((s) => !s.ok).length;
    const status = failed === 0 ? 'PASSED' : failed === list.length ? 'FAILED' : 'PARTIAL';
    const cost = list.reduce((s, x) => s + (x.costUsd || 0), 0);
    const run = await this.prisma.aiTestRun.create({
      data: {
        kind,
        status,
        resultsJson: JSON.stringify(steps),
        costNanos: usdToNanos(cost),
        startedBy: actor.userId,
      },
    });
    return { id: run.id, kind, status, steps, costUsd: cost, createdAt: run.createdAt };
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
    const key = await this.requireKey();
    const platform = await this.settings.platformConfig();
    const models = [...new Set(input.models)].slice(0, 3);
    if (!models.length)
      throw new BadRequestException({
        code: 'AI_INVALID_INPUT',
        message: 'Choose at least one model.',
      });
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
      const messages = [
        ...(rendered.system ? [{ role: 'system' as const, content: rendered.system }] : []),
        {
          role: 'user' as const,
          content:
            strict && !this.catalog.supports(row!, 'structured_outputs')
              ? `${rendered.user}\n\nReply with JSON only matching: ${JSON.stringify(strict)}`
              : rendered.user,
        },
      ];
      const est = estimateTextCostNanos(
        row,
        estimateTokens(messages.map((m) => m.content).join('\n')),
        maxOut,
      );
      const r = await this.tracked('admin.playground', model, est, async () => {
        const res = await this.client.chat(
          key,
          {
            model,
            messages,
            max_completion_tokens: row?.maxCompletionTokens
              ? Math.min(maxOut, row.maxCompletionTokens)
              : maxOut,
            temperature: input.temperature ?? 0.3,
            ...(strict && this.catalog.supports(row!, 'structured_outputs')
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
