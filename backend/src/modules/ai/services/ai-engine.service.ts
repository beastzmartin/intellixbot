import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AiModel } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { RateLimiterService } from '../../auth/services/rate-limiter.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  AiKeySource,
  AiModelKind,
  AiOperation,
  AiPlatformConfig,
  AiWorkspaceConfig,
  AUDIO_FORMATS,
  AudioFormat,
  FEATURE_KEY_PATTERN,
  featureMatches,
  MODEL_ID_PATTERN,
  nanosToUsd,
  usdToNanos,
} from '../core/ai.constants';
import { AiErrorCode, AiException, ProviderError } from '../core/ai-errors';
import { AI_CONTROL_HOOKS, AiControlHooks, AiRouteHint } from '../core/ai-hooks';
import { sniffAudioFormat, wavDurationSeconds, whisperLanguage } from '../core/audio';
import {
  MODEL_HEALTH_CODES,
  ModelCircuitBreaker,
  TranscriptionBusyError,
  TranscriptionGate,
  applyPaidFallbackPolicy,
  buildVoiceCapabilities,
  type VoiceCapabilities,
} from '../core/voice-routing';
import {
  JsonSchema,
  extractJson,
  stripNullOptionals,
  toStrictSchema,
  validateJson,
} from '../core/json-schema';
import { DetectedLanguage, detectLanguage } from '../core/language';
import {
  estimateAudioCostNanos,
  estimateAudioSeconds,
  estimateTextCostNanos,
  estimateTokens,
} from '../core/pricing';
import { renderTemplate } from '../prompts/prompt-templates';
import {
  ChatMessage,
  ChatRequest,
  OpenRouterClient,
  ProviderPreferences,
} from '../openrouter/openrouter.client';
import { AiCacheService } from './ai-cache.service';
import { AiCatalogService } from './ai-catalog.service';
import { AiLedgerService } from './ai-ledger.service';
import { AiPromptsService } from './ai-prompts.service';
import { AiSettingsService } from './ai-settings.service';

/** Who is asking. Every AI call runs as a real workspace member, with that member's permissions. */
export interface AiActor {
  userId: string;
  workspaceId: string;
}

export interface AiResultMeta {
  requestId: string;
  feature: string;
  model: string;
  provider: string | null;
  fallbackUsed: boolean;
  cached: boolean;
  attempts: number;
  templateKey: string | null;
  templateVersion: number | null;
  promptTokens: number;
  completionTokens: number;
  audioSeconds: number;
  costUsd: number;
  costSource: string;
  latencyMs: number;
  inputLanguage: DetectedLanguage;
  keySource: AiKeySource;
}

export interface TextRunOptions {
  actor: AiActor;
  /** Feature key used for model choice, usage reports and budgets, e.g. "text.summarize" or "tasks.ai_create". */
  feature: string;
  operation: AiOperation;
  template: string;
  variables: Record<string, string | number | null | undefined>;
  /** The user-supplied text (for size limits, language detection and the cache key). */
  inputText: string;
  temperature?: number;
  maxOutputTokens?: number;
  /** Ask for this model first; it must be allowed on this platform and available. */
  model?: string | null;
  /** Cache the result for identical input (default: on when temperature is 0.3 or lower). */
  cache?: boolean;
}

export interface StructuredRunOptions extends TextRunOptions {
  schema: JsonSchema;
  schemaName: string;
}

export interface TranscribeOptions {
  actor: AiActor;
  feature?: string;
  audio: Buffer;
  /** Optional language hint: an ISO-639-1 code, "hinglish" or "auto". */
  language?: string | null;
  /** Names and terms that help recognition (project names, people). */
  vocabulary?: string | null;
  model?: string | null;
  cache?: boolean;
}

interface Context {
  platform: AiPlatformConfig;
  workspace: AiWorkspaceConfig;
  key: { apiKey: string; source: AiKeySource };
  chain: Array<{ id: string; row: AiModel | null }>;
  /** Per-feature route from the control center (primary/fallbacks, ceilings, provider rules), if any. */
  route: AiRouteHint | null;
}

interface CallOutcome<T> {
  value: T;
  model: string;
  provider: string | null;
  generationId: string | null;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  audioSeconds: number;
  costNanos: bigint;
  costSource: 'PROVIDER' | 'ESTIMATED';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A usable HTTP answer that failed validation; it still cost money, which is carried for the ledger. */
class InvalidOutputError extends ProviderError {
  constructor(
    message: string,
    readonly spent: CallOutcome<unknown>,
  ) {
    super('AI_INVALID_OUTPUT', message, { retryable: false, fallbackable: true });
  }
}
const MAX_CHAIN = 4;
const MAX_BACKOFF_MS = 8_000;

/**
 * The Intellix AI Engine. Every AI feature in every module goes through here:
 *   access (platform switch, plan, workspace switch, `ai.use`) → rate limits → model chain from the live catalog
 *   → budget reservation → OpenRouter call with timeouts, retries and model fallback → output validation
 *   → ledger (tokens, audio seconds, actual cost, latency) → cache.
 */
@Injectable()
export class AiEngineService {
  private readonly logger = new Logger(AiEngineService.name);
  private readonly breaker = new ModelCircuitBreaker();
  private readonly transcriptions = new TranscriptionGate();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly catalog: AiCatalogService,
    private readonly prompts: AiPromptsService,
    private readonly ledger: AiLedgerService,
    private readonly cache: AiCacheService,
    private readonly client: OpenRouterClient,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly limiter: RateLimiterService,
    @Optional() @Inject(AI_CONTROL_HOOKS) private readonly hooks?: AiControlHooks,
  ) {}

  // ---- public API ------------------------------------------------------------------------------------------

  /** Free text from a template. */
  async complete(o: TextRunOptions): Promise<{ text: string; meta: AiResultMeta }> {
    const r = await this.runText<string>(o, null);
    return { text: r.value, meta: r.meta };
  }

  /** JSON that matches `schema`, validated; invalid answers are repaired once, then the next model is tried. */
  async structured<T = unknown>(o: StructuredRunOptions): Promise<{ data: T; meta: AiResultMeta }> {
    const r = await this.runText<T>(o, { schema: o.schema, name: o.schemaName });
    return { data: r.value, meta: r.meta };
  }

  async transcribe(o: TranscribeOptions): Promise<{
    text: string;
    language: string | null;
    durationSeconds: number | null;
    meta: AiResultMeta;
  }> {
    const feature = o.feature || 'audio.transcribe';
    this.assertFeature(feature);
    const started = Date.now();
    const ctx = await this.context(o.actor, feature, 'TRANSCRIPTION', 'TRANSCRIBE', o.model);
    const format = sniffAudioFormat(o.audio);
    const reject = async (
      code: 'AI_UNSUPPORTED_AUDIO' | 'AI_INPUT_TOO_LARGE' | 'AI_INVALID_INPUT' | 'AI_RATE_LIMITED',
      message: string,
    ) => {
      await this.ledger.recordRejected({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature,
        operation: 'TRANSCRIBE',
        requestedModel: ctx.chain[0].id,
        keySource: ctx.key.source,
        code,
        message,
      });
      return new AiException(code, message);
    };
    if (!o.audio.length) throw await reject('AI_INVALID_INPUT', 'The audio file is empty.');
    if (!format || !(AUDIO_FORMATS as readonly string[]).includes(format)) {
      throw await reject(
        'AI_UNSUPPORTED_AUDIO',
        `Unsupported audio. Use one of: ${AUDIO_FORMATS.join(', ')}.`,
      );
    }
    if (o.audio.length > ctx.platform.maxAudioBytes) {
      throw await reject(
        'AI_INPUT_TOO_LARGE',
        `Audio is larger than ${Math.floor(ctx.platform.maxAudioBytes / 1_048_576)} MB.`,
      );
    }
    const exact = wavDurationSeconds(o.audio);
    if (exact !== null && exact > ctx.platform.maxAudioSeconds) {
      throw await reject(
        'AI_INPUT_TOO_LARGE',
        `Audio is longer than ${Math.floor(ctx.platform.maxAudioSeconds / 60)} minutes.`,
      );
    }
    await this.rateLimit(o.actor, ctx.platform, feature, 'TRANSCRIBE', ctx);
    const template = await this.prompts.resolve('audio.transcribe');
    const prompt = o.vocabulary
      ? renderTemplate(template, { vocabulary: o.vocabulary.slice(0, 600) }).user
      : undefined;
    const language = whisperLanguage(o.language);
    const audioHash = crypto.createHash('sha256').update(o.audio).digest('hex');
    const cacheOn =
      (o.cache ?? true) && ctx.workspace.cacheEnabled && ctx.platform.cacheTtlSeconds > 0;
    const cacheKey = this.cache.key([
      o.actor.workspaceId,
      feature,
      template.key,
      template.version,
      ctx.chain.map((c) => c.id),
      language || null,
      prompt || null,
      audioHash,
    ]);
    if (cacheOn) {
      const hit = await this.cache.get<{
        text: string;
        language: string | null;
        durationSeconds: number | null;
      }>(o.actor.workspaceId, cacheKey);
      if (hit) {
        const meta = await this.recordCacheHit(
          o.actor,
          feature,
          'TRANSCRIBE',
          ctx,
          hit.model,
          template,
          o.audio.length,
          0,
          started,
          detectLanguage(hit.value.text),
        );
        return { ...hit.value, meta };
      }
    }
    const seconds =
      exact ?? Math.min(ctx.platform.maxAudioSeconds, estimateAudioSeconds(o.audio.length, format));
    // Bounded concurrency with a bounded wait queue: a full queue is refused before anything is reserved
    let release: () => void;
    try {
      release = await this.transcriptions.acquire({
        concurrency: ctx.platform.maxConcurrentTranscriptions,
        queue: ctx.platform.transcriptionQueueLimit,
      });
    } catch (err) {
      if (err instanceof TranscriptionBusyError) throw await reject('AI_RATE_LIMITED', err.message);
      throw err;
    }
    try {
      const row = await this.ledger.reserve({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature,
        operation: 'TRANSCRIBE',
        templateKey: template.key,
        templateVersion: template.version,
        requestedModel: ctx.chain[0].id,
        keySource: ctx.key.source,
        estimatedCostNanos: estimateAudioCostNanos(ctx.chain[0].row, seconds),
        estimatedAudioSeconds: seconds,
        inputBytes: o.audio.length,
        inputHash: audioHash,
        language: o.language || null,
        ...this.limits(ctx, feature),
      });
      const base64 = o.audio.toString('base64');
      const outcome = await this.withFallback(
        row.id,
        ctx,
        ctx.route?.timeoutMs ?? ctx.platform.transcriptionTimeoutMs,
        async (model, timeoutMs) => {
          const r = await this.client
            .transcribe(
              ctx.key.apiKey,
              {
                model: model.id,
                audioBase64: base64,
                format: format as AudioFormat,
                language,
                prompt,
                provider: this.providerPrefs(ctx, false),
                user: this.endUser(o.actor),
              },
              timeoutMs,
            )
            .catch((err: unknown) => {
              // A timed-out transcription may still be processed and billed by the provider; asking the same model
              // again would pay twice for one recording, so a timeout only moves on to the next model.
              if (err instanceof ProviderError && err.code === 'AI_TIMEOUT' && err.opts.retryable)
                throw new ProviderError(err.code, err.message, { ...err.opts, retryable: false });
              throw err;
            });
          const secs = r.usage.seconds ?? r.durationSeconds ?? seconds;
          const cost = r.usage.costUsd;
          return {
            value: {
              text: r.text.trim(),
              language: r.language,
              durationSeconds: r.durationSeconds ?? r.usage.seconds,
            },
            model: model.id,
            provider: null,
            generationId: r.generationId,
            promptTokens: r.usage.inputTokens,
            completionTokens: r.usage.outputTokens,
            reasoningTokens: 0,
            cachedTokens: 0,
            audioSeconds: secs,
            costNanos: cost !== null ? usdToNanos(cost) : estimateAudioCostNanos(model.row, secs),
            costSource: cost !== null ? 'PROVIDER' : 'ESTIMATED',
          };
        },
        started,
      );
      if (cacheOn && outcome.value.text)
        await this.cache.set(
          o.actor.workspaceId,
          cacheKey,
          feature,
          outcome.model,
          outcome.value,
          ctx.platform.cacheTtlSeconds,
        );
      const inputLanguage = detectLanguage(outcome.value.text);
      await this.hooks?.capture(
        row.id,
        o.actor.workspaceId,
        `[audio ${o.audio.length} bytes]`,
        outcome.value.text,
      );
      return {
        ...outcome.value,
        meta: this.meta(
          row.id,
          feature,
          outcome,
          ctx,
          template,
          started,
          inputLanguage,
          false,
          outcome.attempts,
        ),
      };
    } finally {
      release();
    }
  }

  /**
   * What voice input this workspace may use: on-device dictation always comes first; cloud transcription only
   * when the workspace allows it. Never calls a provider.
   */
  async voiceCapabilities(actor: AiActor): Promise<VoiceCapabilities> {
    await this.authz.assertPermission(actor.userId, 'ai.use', { workspaceId: actor.workspaceId });
    const platform = await this.settings.platformConfig();
    const workspace = await this.settings.workspaceConfig(actor.workspaceId);
    const usable =
      platform.enabled &&
      platform.transcriptionEnabled &&
      workspace.enabled &&
      workspace.voiceProcessing === 'CLOUD';
    let chain: Array<{ id: string; row: AiModel | null }> = [];
    if (usable) {
      await this.catalog.ensureLoaded();
      const route = this.hooks ? await this.hooks.route('audio.transcribe', 'TRANSCRIPTION') : null;
      chain = await this.chain(
        platform,
        workspace,
        'audio.transcribe',
        'TRANSCRIPTION',
        null,
        route,
      );
    }
    return buildVoiceCapabilities({
      processing: workspace.voiceProcessing,
      transcriptionEnabled: platform.transcriptionEnabled,
      deviceDictationEnabled:
        platform.enabled && workspace.enabled && platform.deviceDictationEnabled,
      languageCodes: platform.voiceLanguages,
      chain,
      paidFallbackAllowed: platform.transcriptionPaidFallback,
      maxAudioBytes: platform.maxAudioBytes,
      maxAudioSeconds: platform.maxAudioSeconds,
      formats: AUDIO_FORMATS,
    });
  }

  /** Resolved model chain for a feature, for display and diagnostics. */
  async modelChain(actor: AiActor, feature: string, kind: AiModelKind) {
    this.assertFeature(feature);
    await this.authz.assertPermission(actor.userId, 'ai.use', { workspaceId: actor.workspaceId });
    const platform = await this.settings.platformConfig();
    const workspace = await this.settings.workspaceConfig(actor.workspaceId);
    return (await this.chain(platform, workspace, feature, kind, null)).map((c) => ({
      id: c.id,
      inCatalog: Boolean(c.row),
    }));
  }

  // ---- text pipeline ---------------------------------------------------------------------------------------

  private async runText<T>(
    o: TextRunOptions,
    structured: { schema: JsonSchema; name: string } | null,
  ): Promise<{ value: T; meta: AiResultMeta }> {
    this.assertFeature(o.feature);
    const started = Date.now();
    const ctx = await this.context(o.actor, o.feature, 'TEXT', o.operation, o.model);
    const inputLanguage = detectLanguage(o.inputText);
    if (!o.inputText.trim()) {
      await this.ledger.recordRejected({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature: o.feature,
        operation: o.operation,
        requestedModel: ctx.chain[0].id,
        keySource: ctx.key.source,
        code: 'AI_INVALID_INPUT',
        message: 'Empty input',
      });
      throw new AiException('AI_INVALID_INPUT', 'There is no text to work on.');
    }
    if (o.inputText.length > ctx.platform.maxInputChars) {
      await this.ledger.recordRejected({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature: o.feature,
        operation: o.operation,
        requestedModel: ctx.chain[0].id,
        keySource: ctx.key.source,
        code: 'AI_INPUT_TOO_LARGE',
        message: `Input of ${o.inputText.length} characters`,
      });
      throw new AiException(
        'AI_INPUT_TOO_LARGE',
        `The text is longer than ${ctx.platform.maxInputChars.toLocaleString('en')} characters.`,
      );
    }
    await this.rateLimit(o.actor, ctx.platform, o.feature, o.operation, ctx);
    const template = await this.prompts.resolve(o.template);
    let rendered: { system: string; user: string };
    try {
      rendered = renderTemplate(template, o.variables);
    } catch (err) {
      throw new AiException('AI_INVALID_INPUT', (err as Error).message);
    }
    const messages: ChatMessage[] = [];
    if (rendered.system) messages.push({ role: 'system', content: rendered.system });
    messages.push({ role: 'user', content: rendered.user });
    // An administrator's per-feature temperature wins over the caller's default
    const temperature = Math.min(1.5, Math.max(0, ctx.route?.temperature ?? o.temperature ?? 0.3));
    // The platform value is the default; a feature that needs longer answers (multi-task drafts) may ask for
    // more, still capped by the model's own limit below and covered by the budget reservation
    const maxOutput = Math.min(
      32_000,
      ctx.route?.maxOutputTokens ?? Number.MAX_SAFE_INTEGER,
      o.maxOutputTokens ?? ctx.platform.maxOutputTokens,
    );
    const strict = structured ? toStrictSchema(structured.schema) : null;

    const cacheOn =
      (o.cache ?? temperature <= 0.3) &&
      ctx.workspace.cacheEnabled &&
      ctx.platform.cacheTtlSeconds > 0;
    const cacheKey = this.cache.key([
      o.actor.workspaceId,
      o.feature,
      template.key,
      template.version,
      template.source,
      ctx.chain.map((c) => c.id),
      temperature,
      maxOutput,
      structured ? structured.schema : null,
      ctx.workspace.dataCollection ?? ctx.platform.provider.dataCollection,
      messages,
    ]);
    if (cacheOn) {
      const hit = await this.cache.get<T>(o.actor.workspaceId, cacheKey);
      if (hit) {
        const meta = await this.recordCacheHit(
          o.actor,
          o.feature,
          o.operation,
          ctx,
          hit.model,
          template,
          0,
          o.inputText.length,
          started,
          inputLanguage,
        );
        return { value: hit.value, meta };
      }
    }

    const promptTokens = estimateTokens(
      messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n'),
    );
    const row = await this.ledger.reserve({
      workspaceId: o.actor.workspaceId,
      userId: o.actor.userId,
      feature: o.feature,
      operation: o.operation,
      templateKey: template.key,
      templateVersion: template.version,
      requestedModel: ctx.chain[0].id,
      keySource: ctx.key.source,
      // Reserve for the priciest model in the chain so a fallback cannot exceed the budget
      estimatedCostNanos: ctx.chain.reduce((max, c) => {
        const e = estimateTextCostNanos(c.row, promptTokens, maxOutput) * (structured ? 2n : 1n);
        return e > max ? e : max;
      }, 0n),
      inputChars: o.inputText.length,
      inputHash: crypto.createHash('sha256').update(o.inputText).digest('hex'),
      language: inputLanguage,
      ...this.limits(ctx, o.feature),
    });

    const outcome = await this.withFallback(
      row.id,
      ctx,
      ctx.route?.timeoutMs ?? ctx.platform.requestTimeoutMs,
      async (model, timeoutMs) => {
        const req: ChatRequest = {
          model: model.id,
          messages: [...messages],
          temperature,
          max_completion_tokens: model.row?.maxCompletionTokens
            ? Math.min(maxOutput, model.row.maxCompletionTokens)
            : maxOutput,
          provider: this.providerPrefs(ctx, Boolean(structured)),
          user: this.endUser(o.actor),
        };
        const effort = ctx.route?.reasoningEffort;
        if (effort === 'NONE') req.reasoning = { enabled: false };
        else if (effort)
          req.reasoning = { effort: effort.toLowerCase() as 'low' | 'medium' | 'high' };
        if (structured && strict) {
          const supportsSchema =
            !model.row || this.catalog.supports(model.row, 'structured_outputs');
          const supportsJson = model.row && this.catalog.supports(model.row, 'response_format');
          if (supportsSchema)
            req.response_format = {
              type: 'json_schema',
              json_schema: { name: structured.name, strict: true, schema: strict },
            };
          else if (supportsJson) req.response_format = { type: 'json_object' };
          else req.provider = { ...req.provider, require_parameters: false };
          if (!supportsSchema) {
            req.messages[req.messages.length - 1] = {
              role: 'user',
              content: `${rendered.user}\n\nReply with JSON only, matching this JSON Schema:\n${JSON.stringify(strict)}`,
            };
          }
        }
        const totals = {
          prompt: 0,
          completion: 0,
          reasoning: 0,
          cached: 0,
          cost: 0n,
          estimated: false,
          provider: null as string | null,
          gen: null as string | null,
          calls: 0,
        };
        const call = async (r: ChatRequest) => {
          const res = await this.client.chat(ctx.key.apiKey, r, timeoutMs);
          totals.calls++;
          totals.prompt += res.usage.promptTokens;
          totals.completion += res.usage.completionTokens;
          totals.reasoning += res.usage.reasoningTokens;
          totals.cached += res.usage.cachedTokens;
          if (res.usage.costUsd !== null) totals.cost += usdToNanos(res.usage.costUsd);
          else {
            totals.cost += estimateTextCostNanos(
              model.row,
              res.usage.promptTokens,
              res.usage.completionTokens,
            );
            totals.estimated = true;
          }
          totals.provider = res.provider;
          totals.gen = res.generationId;
          return res;
        };
        const finish = (value: unknown): CallOutcome<unknown> => ({
          value,
          model: model.id,
          provider: totals.provider,
          // Generation stats can only correct the cost of a single call
          generationId: totals.calls === 1 ? totals.gen : null,
          promptTokens: totals.prompt,
          completionTokens: totals.completion,
          reasoningTokens: totals.reasoning,
          cachedTokens: totals.cached,
          audioSeconds: 0,
          costNanos: totals.cost,
          costSource: totals.estimated ? 'ESTIMATED' : 'PROVIDER',
        });
        const res = await call(req);
        if (!structured) {
          const text = res.content.trim();
          return finish(text);
        }
        let problems = this.checkStructured(res.content, structured.schema);
        if (problems.ok) return finish(problems.value);
        // One repair round with the validation errors, on the same model
        const repaired = await call({
          ...req,
          messages: [
            ...req.messages,
            { role: 'assistant', content: res.content.slice(0, 8000) },
            {
              role: 'user',
              content: `That answer is not valid: ${problems.errors.slice(0, 8).join('; ')}. Reply again with corrected JSON only.`,
            },
          ],
        });
        problems = this.checkStructured(repaired.content, structured.schema);
        if (problems.ok) return finish(problems.value);
        throw new InvalidOutputError(
          `The model's answer did not match the expected format (${problems.errors.slice(0, 3).join('; ')}).`,
          finish(null),
        );
      },
      started,
    );

    if (cacheOn)
      await this.cache.set(
        o.actor.workspaceId,
        cacheKey,
        o.feature,
        outcome.model,
        outcome.value,
        ctx.platform.cacheTtlSeconds,
      );
    await this.hooks?.capture(
      row.id,
      o.actor.workspaceId,
      o.inputText,
      typeof outcome.value === 'string' ? outcome.value : JSON.stringify(outcome.value),
    );
    return {
      value: outcome.value as T,
      meta: this.meta(
        row.id,
        o.feature,
        outcome,
        ctx,
        template,
        started,
        inputLanguage,
        false,
        outcome.attempts,
      ),
    };
  }

  private checkStructured(
    content: string,
    schema: JsonSchema,
  ): { ok: true; value: unknown } | { ok: false; errors: string[] } {
    let parsed: unknown;
    try {
      parsed = extractJson(content);
    } catch {
      return { ok: false, errors: ['the reply is not JSON'] };
    }
    // Strict-mode models send every key (null for optional ones); others simply leave optional keys out.
    // Both are accepted: nulls of optional fields are dropped, then the person-facing schema decides.
    const friendly = stripNullOptionals(parsed, schema);
    const errors = validateJson(friendly, schema);
    return errors.length ? { ok: false, errors } : { ok: true, value: friendly };
  }

  // ---- shared machinery ------------------------------------------------------------------------------------

  /**
   * Runs `attempt` over the model chain: retries retryable failures on the same model with exponential backoff
   * (honouring Retry-After), moves to the next model on model-level failures, and stops at once on account-level
   * failures (bad key, no credits). Writes the final outcome to the ledger either way.
   */
  private async withFallback<T>(
    requestId: string,
    ctx: Context,
    timeoutMs: number,
    attempt: (
      model: { id: string; row: AiModel | null },
      timeoutMs: number,
    ) => Promise<CallOutcome<T>>,
    started: number,
  ): Promise<CallOutcome<T> & { attempts: number }> {
    const deadline = started + timeoutMs * 3;
    let attempts = 0;
    let lastError: ProviderError | null = null;
    // Money spent on attempts that did not produce a usable answer is still recorded
    const spent = {
      prompt: 0,
      completion: 0,
      reasoning: 0,
      cached: 0,
      audio: 0,
      cost: 0n,
      estimated: false,
    };
    const addSpent = (o: CallOutcome<unknown> | undefined) => {
      if (!o) return;
      spent.prompt += o.promptTokens;
      spent.completion += o.completionTokens;
      spent.reasoning += o.reasoningTokens;
      spent.cached += o.cachedTokens;
      spent.audio += o.audioSeconds;
      spent.cost += o.costNanos;
      if (o.costSource === 'ESTIMATED') spent.estimated = true;
    };
    // Models whose circuit is open (repeated provider failures just now) are skipped while others remain
    const models = this.breaker.filter(ctx.chain);
    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      if (!this.breaker.allow(model.id)) {
        lastError = new ProviderError(
          'AI_PROVIDER_UNAVAILABLE',
          'This model is paused for a minute after repeated provider failures.',
          { retryable: false, fallbackable: true },
        );
        continue;
      }
      const maxRetries = ctx.route?.maxRetries ?? ctx.platform.maxRetries;
      for (let retry = 0; retry <= maxRetries; retry++) {
        const remaining = deadline - Date.now();
        if (remaining < 1_000) break;
        attempts++;
        try {
          const out = await attempt(model, Math.min(timeoutMs, remaining));
          this.breaker.success(model.id);
          const fallbackUsed = model.id !== ctx.chain[0]?.id;
          const totalCost = out.costNanos + spent.cost;
          await this.ledger.complete(requestId, {
            status: 'SUCCESS',
            model: out.model,
            provider: out.provider,
            generationId: spent.cost === 0n && spent.prompt === 0 ? out.generationId : null,
            attempts,
            fallbackUsed,
            promptTokens: out.promptTokens + spent.prompt,
            completionTokens: out.completionTokens + spent.completion,
            reasoningTokens: out.reasoningTokens + spent.reasoning,
            cachedTokens: out.cachedTokens + spent.cached,
            audioSeconds: out.audioSeconds,
            costNanos: totalCost,
            costSource:
              out.costSource === 'ESTIMATED' || spent.estimated ? 'ESTIMATED' : 'PROVIDER',
            latencyMs: Date.now() - started,
          });
          return {
            ...out,
            promptTokens: out.promptTokens + spent.prompt,
            completionTokens: out.completionTokens + spent.completion,
            costNanos: totalCost,
            costSource:
              out.costSource === 'ESTIMATED' || spent.estimated ? 'ESTIMATED' : 'PROVIDER',
            attempts,
          };
        } catch (err) {
          if (!(err instanceof ProviderError)) {
            this.breaker.neutral(model.id);
            await this.ledger.complete(requestId, {
              status: 'FAILED',
              errorCode: 'INTERNAL',
              errorMessage: 'Unexpected error',
              attempts,
              latencyMs: Date.now() - started,
              costNanos: spent.cost,
              costSource: spent.cost > 0n ? 'ESTIMATED' : 'NONE',
            });
            throw err;
          }
          if (err instanceof InvalidOutputError) addSpent(err.spent);
          lastError = err;
          if (MODEL_HEALTH_CODES.has(err.code)) this.breaker.failure(model.id);
          else this.breaker.neutral(model.id);
          this.logger.warn(`AI ${model.id} attempt ${attempts} failed: ${err.code}`);
          if (!err.opts.fallbackable && !err.opts.retryable) break;
          if (!err.opts.retryable || retry === maxRetries) break;
          const backoff =
            err.opts.retryAfterMs ??
            ctx.platform.retryBaseDelayMs * 2 ** retry +
              Math.floor(Math.random() * ctx.platform.retryBaseDelayMs);
          await sleep(
            Math.min(MAX_BACKOFF_MS, backoff, Math.max(0, deadline - Date.now() - 1_000)),
          );
        }
      }
      if (lastError && !lastError.opts.fallbackable) break;
      if (Date.now() > deadline - 1_000) break;
    }
    const failure =
      lastError ||
      new ProviderError('AI_TIMEOUT', 'The AI request took too long.', {
        retryable: false,
        fallbackable: false,
      });
    await this.ledger.complete(requestId, {
      status: 'FAILED',
      errorCode: failure.code,
      errorMessage: failure.message,
      attempts,
      promptTokens: spent.prompt,
      completionTokens: spent.completion,
      reasoningTokens: spent.reasoning,
      cachedTokens: spent.cached,
      audioSeconds: spent.audio,
      costNanos: spent.cost,
      costSource: spent.cost > 0n ? (spent.estimated ? 'ESTIMATED' : 'PROVIDER') : 'NONE',
      latencyMs: Date.now() - started,
    });
    throw new AiException(failure.code, this.publicMessage(failure), {
      retryAfterSeconds: failure.opts.retryAfterMs
        ? Math.ceil(failure.opts.retryAfterMs / 1000)
        : undefined,
    });
  }

  private publicMessage(e: ProviderError): string {
    switch (e.code) {
      case 'AI_KEY_INVALID':
        return 'The AI service key was rejected. An administrator needs to update it.';
      case 'AI_PROVIDER_CREDITS':
        return 'The AI service account has no credits left. An administrator needs to top it up.';
      case 'AI_TIMEOUT':
        return 'The AI took too long to answer. Please try again.';
      case 'AI_INVALID_OUTPUT':
        return 'The AI could not produce a valid answer for this input. Please try again or rephrase.';
      case 'AI_NETWORK':
      case 'AI_PROVIDER_UNAVAILABLE':
      case 'AI_PROVIDER_RATE_LIMITED':
      case 'AI_MODEL_UNAVAILABLE':
        return 'The AI service is busy or unavailable right now. Please try again in a moment.';
      default:
        return e.message;
    }
  }

  /**
   * Whether each feature would run for this person right now, and why not. Read-only: nothing is written to the
   * ledger and no model is called, so screens can show the reason before anyone tries.
   */
  async availability(
    actor: AiActor,
    features: string[],
  ): Promise<
    Record<
      string,
      {
        available: boolean;
        reason: string | null;
        code: AiErrorCode | null;
        dailyLimit: number | null;
      }
    >
  > {
    const [platform, workspace, keys, canUse] = await Promise.all([
      this.settings.platformConfig(),
      this.settings.workspaceConfig(actor.workspaceId),
      this.settings.workspaceKeyStatus(actor.workspaceId),
      this.authz.can(actor.userId, 'ai.use', { workspaceId: actor.workspaceId }),
    ]);
    let planReason: string | null = null;
    if (platform.enabled && platform.allowedPlanCodes.length) {
      const ent = await this.entitlements.forWorkspace(actor.workspaceId).catch(() => null);
      if (ent && !platform.allowedPlanCodes.includes(ent.planCode))
        planReason = `AI features are not included in the ${ent.planName} plan.`;
    }
    const general: [AiErrorCode, string] | null = !platform.enabled
      ? ['AI_DISABLED', 'AI features are switched off on this platform.']
      : planReason
        ? ['AI_NOT_IN_PLAN', planReason]
        : !workspace.enabled
          ? ['AI_DISABLED', 'AI features are switched off in this workspace.']
          : !canUse
            ? ['AI_FORBIDDEN', 'Your role does not include AI features.']
            : !(keys.workspace.configured || (keys.platform.configured && !workspace.requireOwnKey))
              ? ['AI_NOT_CONFIGURED', 'AI is not set up for this workspace yet.']
              : null;
    const out: Record<
      string,
      {
        available: boolean;
        reason: string | null;
        code: AiErrorCode | null;
        dailyLimit: number | null;
      }
    > = {};
    for (const feature of features) {
      const refusal: [AiErrorCode, string] | null =
        general ??
        (platform.disabledFeatures.some((r) => featureMatches(r, feature))
          ? ['AI_DISABLED', 'This AI feature is switched off on this platform.']
          : workspace.disabledFeatures.some((r) => featureMatches(r, feature))
            ? ['AI_DISABLED', 'This AI feature is switched off in this workspace.']
            : null);
      const policy =
        refusal === null && this.hooks ? await this.hooks.checkFeature(actor, feature) : null;
      if (policy) {
        out[feature] = { available: false, reason: policy[1], code: policy[0], dailyLimit: null };
        continue;
      }
      out[feature] = {
        available: refusal === null,
        reason: refusal?.[1] ?? null,
        code: refusal?.[0] ?? null,
        dailyLimit: strictestLimit(platform, workspace, feature)?.limit ?? null,
      };
    }
    return out;
  }

  /** Refuses early, before a caller does any work, when the feature would not run for this person. */
  async assertAvailable(actor: AiActor, feature: string): Promise<void> {
    const f = (await this.availability(actor, [feature]))[feature];
    if (!f.available)
      throw new AiException(f.code || 'AI_DISABLED', f.reason || 'AI is not available.');
  }

  /** Access checks, settings and model chain. Refusals are written to the ledger. */
  private async context(
    actor: AiActor,
    feature: string,
    kind: AiModelKind,
    operation: AiOperation,
    requested?: string | null,
  ): Promise<Context> {
    await this.authz.assertPermission(actor.userId, 'ai.use', { workspaceId: actor.workspaceId });
    const platform = await this.settings.platformConfig();
    const refuse = async (
      code:
        | 'AI_DISABLED'
        | 'AI_NOT_IN_PLAN'
        | 'AI_NOT_CONFIGURED'
        | 'AI_MODEL_UNAVAILABLE'
        | 'AI_INVALID_INPUT'
        | 'AI_CLOUD_AUDIO_DISABLED',
      message: string,
      keySource: AiKeySource = 'PLATFORM',
    ) => {
      await this.ledger.recordRejected({
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        feature,
        operation,
        requestedModel: requested || null,
        keySource,
        code,
        message,
      });
      return new AiException(code, message);
    };
    if (!platform.enabled)
      throw await refuse('AI_DISABLED', 'AI features are switched off on this platform.');
    if (platform.allowedPlanCodes.length) {
      const ent = await this.entitlements.forWorkspace(actor.workspaceId);
      if (ent && !platform.allowedPlanCodes.includes(ent.planCode)) {
        throw await refuse(
          'AI_NOT_IN_PLAN',
          `AI features are not included in the ${ent.planName} plan.`,
        );
      }
    }
    const workspace = await this.settings.workspaceConfig(actor.workspaceId);
    if (!workspace.enabled)
      throw await refuse('AI_DISABLED', 'AI features are switched off in this workspace.');
    if (platform.disabledFeatures.some((r) => featureMatches(r, feature)))
      throw await refuse('AI_DISABLED', 'This AI feature is switched off on this platform.');
    if (workspace.disabledFeatures.some((r) => featureMatches(r, feature)))
      throw await refuse('AI_DISABLED', 'This AI feature is switched off in this workspace.');
    if (kind === 'TRANSCRIPTION' && !platform.transcriptionEnabled)
      throw await refuse('AI_DISABLED', 'Audio transcription is switched off on this platform.');
    if (kind === 'TRANSCRIPTION' && workspace.voiceProcessing === 'DEVICE_ONLY') {
      // Privacy setting: never move this workspace's audio to a cloud model, not even as a fallback
      throw await refuse(
        'AI_CLOUD_AUDIO_DISABLED',
        'This workspace keeps voice on the device. Use on-device dictation instead of cloud transcription.',
      );
    }
    const policy = this.hooks ? await this.hooks.checkFeature(actor, feature) : null;
    if (policy) throw await refuse('AI_DISABLED', policy[1]);
    const key = await this.settings.resolveKey(actor.workspaceId, platform, workspace);
    if (!key) {
      throw await refuse(
        'AI_NOT_CONFIGURED',
        workspace.requireOwnKey
          ? 'This workspace uses its own OpenRouter key, and none is saved.'
          : 'AI is not set up yet: no OpenRouter key is configured.',
      );
    }
    if (requested && !MODEL_ID_PATTERN.test(requested))
      throw await refuse('AI_INVALID_INPUT', 'Unknown model id.', key.source);
    await this.catalog.ensureLoaded();
    if (await this.catalog.isStale()) {
      // Refresh in the background; the current catalog stays in use meanwhile
      this.catalog
        .refresh()
        .catch((err) => this.logger.warn(`AI catalog refresh failed: ${err.message}`));
    }
    const route = this.hooks ? await this.hooks.route(feature, kind) : null;
    const chain = await this.chain(platform, workspace, feature, kind, requested || null, route);
    if (requested && chain[0]?.id !== requested) {
      throw await refuse(
        'AI_INVALID_INPUT',
        `The model ${requested} is not available or not allowed here.`,
        key.source,
      );
    }
    if (!chain.length) {
      throw await refuse(
        'AI_MODEL_UNAVAILABLE',
        'None of the configured AI models is available right now.',
        key.source,
      );
    }
    return { platform, workspace, key, chain, route };
  }

  /**
   * Model order: requested model → workspace feature model (+ fallbacks) → workspace default → platform feature
   * model (+ fallbacks) → platform default → platform fallbacks. Workspace and request choices must be on the
   * platform allow-list; every model must be available in the live catalog with the right kind.
   */
  private async chain(
    platform: AiPlatformConfig,
    workspace: AiWorkspaceConfig,
    feature: string,
    kind: AiModelKind,
    requested: string | null,
    route: AiRouteHint | null = null,
  ) {
    const allowed =
      kind === 'TEXT' ? platform.allowedTextModels : platform.allowedTranscriptionModels;
    const wsFeature = workspace.featureModels[feature];
    // A control-center route replaces the platform's per-feature model choice
    const routed = route
      ? route.primaryModel
        ? [route.primaryModel, ...route.fallbackModels]
        : [...route.profileModels, ...route.fallbackModels]
      : [];
    const pfFeature = routed.length
      ? { model: routed[0], fallbacks: routed.slice(1) }
      : platform.featureModels[feature];
    const chosenByWorkspace = [
      requested,
      wsFeature?.model,
      ...(wsFeature?.fallbacks || []),
      kind === 'TEXT' ? workspace.textModel : workspace.transcriptionModel,
    ]
      .filter((m): m is string => Boolean(m))
      .filter((m) => !allowed.length || allowed.includes(m));
    const platformChoice = [
      pfFeature?.model,
      ...(pfFeature?.fallbacks || []),
      ...(kind === 'TEXT'
        ? [platform.defaultTextModel, ...platform.textFallbackModels]
        : [platform.defaultTranscriptionModel, ...platform.transcriptionFallbackModels]),
    ].filter((m): m is string => Boolean(m));
    const disabled = this.hooks ? await this.hooks.disabledModels() : new Set<string>();
    const ids = [...new Set([...chosenByWorkspace, ...platformChoice])].filter(
      (m) => !disabled.has(m),
    );
    const catalog = await this.catalog.all();
    if (!catalog.length) {
      // Catalog never loaded (OpenRouter's model list unreachable): use configured models without price data
      return ids.slice(0, MAX_CHAIN).map((id) => ({ id, row: null }));
    }
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const usable = ids
      .map((id) => ({ id, row: byId.get(id) || null }))
      .filter((c) => this.catalog.isUsable(c.row, kind))
      .filter((c) => !route || !c.row || kind !== 'TEXT' || withinPriceCeiling(route, c.row));
    // A free first transcription model only falls back to paid models when the platform allows it
    const policed =
      kind === 'TRANSCRIPTION'
        ? applyPaidFallbackPolicy(usable, platform.transcriptionPaidFallback)
        : usable;
    return policed.slice(0, MAX_CHAIN);
  }

  private providerPrefs(ctx: Context, requireParameters: boolean): ProviderPreferences {
    const p = ctx.platform.provider;
    const prefs: ProviderPreferences = {
      allow_fallbacks: p.allowFallbacks,
      data_collection: ctx.workspace.dataCollection === 'deny' ? 'deny' : p.dataCollection,
    };
    if (p.order.length) prefs.order = p.order;
    if (p.ignore.length) prefs.ignore = p.ignore;
    if (p.sort) prefs.sort = p.sort;
    if (requireParameters) prefs.require_parameters = true;
    const r = ctx.route;
    if (r) {
      if (r.providerOnly.length) prefs.only = r.providerOnly;
      if (r.providerIgnore.length)
        prefs.ignore = [...new Set([...(prefs.ignore || []), ...r.providerIgnore])];
      if (r.sort) prefs.sort = r.sort;
      if (r.maxPromptPerMillion !== null || r.maxOutputPerMillion !== null) {
        prefs.max_price = {
          ...(r.maxPromptPerMillion !== null ? { prompt: r.maxPromptPerMillion } : {}),
          ...(r.maxOutputPerMillion !== null ? { completion: r.maxOutputPerMillion } : {}),
        };
      }
    }
    return prefs;
  }

  private limits(ctx: Context, feature: string) {
    const wsBudget =
      ctx.workspace.monthlyBudgetUsd ?? ctx.platform.defaultWorkspaceMonthlyBudgetUsd;
    return {
      workspaceBudgetNanos: wsBudget === null ? null : usdToNanos(wsBudget),
      platformBudgetNanos:
        ctx.platform.platformMonthlyBudgetUsd === null
          ? null
          : usdToNanos(ctx.platform.platformMonthlyBudgetUsd),
      perUserDailyRequests: ctx.workspace.perUserDailyRequests,
      featureDailyLimit: strictestLimit(ctx.platform, ctx.workspace, feature),
    };
  }

  private async rateLimit(
    actor: AiActor,
    platform: AiPlatformConfig,
    feature: string,
    operation: AiOperation,
    ctx: Context,
  ) {
    try {
      await this.limiter.consume(
        'ai:user',
        `${actor.workspaceId}:${actor.userId}`,
        platform.perUserPerMinute,
        60,
      );
      await this.limiter.consume(
        'ai:workspace',
        actor.workspaceId,
        platform.perWorkspacePerMinute,
        60,
      );
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === 429) {
        const body = err.getResponse() as Record<string, unknown>;
        await this.ledger.recordRejected({
          workspaceId: actor.workspaceId,
          userId: actor.userId,
          feature,
          operation,
          requestedModel: ctx.chain[0]?.id || null,
          keySource: ctx.key.source,
          code: 'AI_RATE_LIMITED',
          message: 'Per-minute limit',
        });
        throw new AiException(
          'AI_RATE_LIMITED',
          'Too many AI requests. Please wait a moment and try again.',
          { retryAfterSeconds: body?.retryAfterSeconds ?? 60 },
        );
      }
      throw err;
    }
  }

  private async recordCacheHit(
    actor: AiActor,
    feature: string,
    operation: AiOperation,
    ctx: Context,
    model: string,
    template: { key: string; version: number },
    inputBytes: number,
    inputChars: number,
    started: number,
    language: DetectedLanguage,
  ): Promise<AiResultMeta> {
    const row = await this.prisma.aiRequest.create({
      data: {
        workspaceId: actor.workspaceId,
        userId: actor.userId,
        feature,
        operation,
        templateKey: template.key,
        templateVersion: template.version,
        requestedModel: ctx.chain[0].id,
        model,
        keySource: ctx.key.source,
        status: 'CACHED',
        cacheHit: true,
        inputBytes,
        inputChars,
        language,
        latencyMs: Date.now() - started,
        completedAt: new Date(),
      },
    });
    return {
      requestId: row.id,
      feature,
      model,
      provider: null,
      fallbackUsed: false,
      cached: true,
      attempts: 0,
      templateKey: template.key,
      templateVersion: template.version,
      promptTokens: 0,
      completionTokens: 0,
      audioSeconds: 0,
      costUsd: 0,
      costSource: 'NONE',
      latencyMs: Date.now() - started,
      inputLanguage: language,
      keySource: ctx.key.source,
    };
  }

  private meta(
    requestId: string,
    feature: string,
    o: CallOutcome<unknown>,
    ctx: Context,
    template: { key: string; version: number },
    started: number,
    inputLanguage: DetectedLanguage,
    cached: boolean,
    attempts: number,
  ): AiResultMeta {
    return {
      requestId,
      feature,
      model: o.model,
      provider: o.provider,
      fallbackUsed: o.model !== ctx.chain[0].id,
      cached,
      attempts,
      templateKey: template.key,
      templateVersion: template.version,
      promptTokens: o.promptTokens,
      completionTokens: o.completionTokens,
      audioSeconds: o.audioSeconds,
      costUsd: nanosToUsd(o.costNanos),
      costSource: o.costSource,
      latencyMs: Date.now() - started,
      inputLanguage,
      keySource: ctx.key.source,
    };
  }

  /** A stable pseudonymous id for provider-side abuse monitoring; never the real user id. */
  private endUser(actor: AiActor) {
    return crypto
      .createHash('sha256')
      .update(`intellix-ai:${actor.workspaceId}:${actor.userId}`)
      .digest('hex')
      .slice(0, 32);
  }

  private assertFeature(feature: string) {
    if (!FEATURE_KEY_PATTERN.test(feature))
      throw new AiException('AI_INVALID_INPUT', `Invalid AI feature key "${feature}".`);
  }
}

/** A model's published text price within a route's ceilings (USD per million tokens). */
function withinPriceCeiling(route: AiRouteHint, row: AiModel): boolean {
  const prompt = (Number(row.promptPrice) || 0) * 1e6;
  const completion = (Number(row.completionPrice) || 0) * 1e6;
  if (route.maxPromptPerMillion !== null && prompt > route.maxPromptPerMillion + 1e-9) return false;
  if (route.maxOutputPerMillion !== null && completion > route.maxOutputPerMillion + 1e-9)
    return false;
  return true;
}

/** The lowest per-member daily limit among the platform and workspace rules that cover this feature. */
export function strictestLimit(
  platform: Pick<AiPlatformConfig, 'featureDailyLimits'>,
  workspace: Pick<AiWorkspaceConfig, 'featureDailyLimits'>,
  feature: string,
): { rule: string; limit: number } | null {
  let best: { rule: string; limit: number } | null = null;
  for (const rules of [platform.featureDailyLimits, workspace.featureDailyLimits]) {
    for (const [rule, limit] of Object.entries(rules || {})) {
      if (featureMatches(rule, feature) && (!best || limit < best.limit)) best = { rule, limit };
    }
  }
  return best;
}
