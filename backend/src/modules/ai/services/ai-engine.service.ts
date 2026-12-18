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
import {
  isPcmCompatibleWav,
  sniffAudioFormat,
  wavDurationSeconds,
  whisperLanguage,
} from '../core/audio';
import {
  ProviderCircuitBreaker,
  TranscriptionBusyError,
  TranscriptionGate,
  applyPaidFallbackPolicy,
  buildVoiceCapabilities,
  type VoiceCapabilities,
} from '../core/voice-routing';
import {
  AiCapability,
  AiTransportProvider,
  providerModelId,
  providerOfModel,
  UnifiedChatRequest,
  UnifiedChatResult,
} from '../core/ai-provider';
import { AiProviderRegistry } from '../providers/ai-provider.registry';
import { imageDataUrl, ValidatedImage } from '../core/image';
import {
  chooseOutputStrategy,
  isTruncated,
  OutputStrategy,
  outputSupport,
  providerSchema,
} from '../core/structured-output';
import {
  AGENT_LIMITS,
  RegisteredTool,
  boundResult,
  parseToolArgs,
  toChatTool,
  ToolExecutionContext,
  ToolTimeoutError,
  withToolTimeout,
} from '../core/ai-tools';
import { AiToolRegistryService } from './ai-tool-registry.service';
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
  estimateSpeechCostNanos,
  estimateTextCostNanos,
  estimateTokens,
} from '../core/pricing';
import { renderTemplate } from '../prompts/prompt-templates';
import {
  ChatContentPart,
  ChatMessage,
  OpenRouterClient,
  ProviderPreferences,
} from '../openrouter/openrouter.client';
import { AiCacheService } from './ai-cache.service';
import { AiCatalogService } from './ai-catalog.service';
import { AiLedgerService } from './ai-ledger.service';
import { AiPromptsService } from './ai-prompts.service';
import { AiSettingsService, ProviderCredential } from './ai-settings.service';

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
  /** API the answer came through (OPENROUTER or GROQ). */
  transportProvider: AiTransportProvider;
  /** Structured requests: the output mode the answering model used (Part 03). */
  outputStrategy?: OutputStrategy | null;
  /** Images sent with the request (Part 03). */
  imageCount?: number;
  /** Speech synthesis character count when applicable. */
  speechChars?: number;
  /** Verified provider timing phases in ms (null when the provider did not report that phase). */
  timings?: {
    queueMs: number | null;
    promptMs: number | null;
    completionMs: number | null;
    providerTotalMs: number | null;
  } | null;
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
  /** Cancels the provider call; a cancelled request is recorded as potentially billed. */
  signal?: AbortSignal;
  /**
   * Validated images (see core/image.ts) sent with the user message. Only verified vision models are used; with
   * no such model the request is refused (AI_CAPABILITY_UNSUPPORTED), never answered without the images.
   */
  images?: ValidatedImage[];
  /**
   * WORKSPACE (default): a cached answer may serve anyone in the workspace with the identical input.
   * USER: only the same person (personal data, images). Requests with images are always USER.
   */
  cacheScope?: 'WORKSPACE' | 'USER';
}

export interface StructuredRunOptions extends TextRunOptions {
  schema: JsonSchema;
  schemaName: string;
  /**
   * May a model without JSON modes answer in text from which JSON is extracted and validated? Existing features
   * keep the previous behaviour (true); features that must not depend on prompt-only formatting pass false, and
   * models without a verified JSON mode are then skipped.
   */
  allowTextExtraction?: boolean;
}

/** A tool-using request (Part 03): read-only server tools, bounded hops, time and cost. */
export interface AgentRunOptions {
  actor: AiActor;
  feature: string;
  template: string;
  variables: Record<string, string | number | null | undefined>;
  inputText: string;
  /** Tool names offered; default every tool registered for the feature. */
  tools?: string[];
  /** Tool rounds before the model must answer (1–3). */
  maxHops?: number;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface AgentToolTrace {
  name: string;
  status: 'OK' | 'DENIED' | 'INVALID_ARGUMENTS' | 'TIMEOUT' | 'FAILED' | 'UNKNOWN_TOOL' | 'BUDGET';
  truncated: boolean;
  ms: number;
}

export interface AgentResult {
  text: string;
  hops: number;
  tools: AgentToolTrace[];
  meta: AiResultMeta;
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
  /** Cancels the provider call; a cancelled call is recorded as potentially billed. */
  signal?: AbortSignal;
}

interface AudioTextValue {
  /** Transcript, or the English translation when `translated`. */
  text: string;
  language: string | null;
  /** Language the provider detected in the audio (for translation: the spoken language). */
  sourceLanguage?: string | null;
  durationSeconds: number | null;
  /** Provider timestamps; empty when the provider returns none (never invented). */
  segments: Array<{ start: number; end: number; text: string }>;
  translated?: boolean;
}

export type AudioTextResult = AudioTextValue & { meta: AiResultMeta };

export interface SpeechOptions {
  actor: AiActor;
  /** Default "audio.synthesize"; WhatsApp replies use "assistant.whatsapp_voice_reply". */
  feature?: string;
  text: string;
  voice?: string | null;
  /** ISO-639-1 language of the text; refused when no configured speech model documents it. */
  language?: string | null;
  model?: string | null;
  signal?: AbortSignal;
}

export interface SpeechResult {
  audio: Buffer;
  contentType: string;
  voice: string;
  characters: number;
  meta: AiResultMeta;
}

/** A model candidate with its transport provider. */
export interface ChainItem {
  id: string;
  row: AiModel | null;
  provider: AiTransportProvider;
}

interface Context {
  workspaceId: string;
  platform: AiPlatformConfig;
  workspace: AiWorkspaceConfig;
  /** The funding source of this request and the first candidate's key (kept for existing callers). */
  key: { apiKey: string; source: AiKeySource };
  /** One key per provider, all of the same funding source as `key.source`. */
  credentials: Map<AiTransportProvider, string>;
  chain: ChainItem[];
  /** Per-feature route from the control center (primary/fallbacks, ceilings, provider rules), if any. */
  route: AiRouteHint | null;
  /** Fallback authorisation, re-checked before every fallback attempt. */
  policy: { paidFallback: boolean; crossProvider: boolean };
}

type CostSource = 'PROVIDER' | 'ESTIMATED' | 'UNKNOWN';
const COST_RANK: Record<CostSource, number> = { PROVIDER: 0, ESTIMATED: 1, UNKNOWN: 2 };
const worse = (a: CostSource, b: CostSource): CostSource => (COST_RANK[a] >= COST_RANK[b] ? a : b);

interface CallOutcome<T> {
  value: T;
  model: string;
  provider: string | null;
  transportProvider: AiTransportProvider;
  generationId: string | null;
  providerRequestId: string | null;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  audioSeconds: number;
  speechChars?: number;
  timings?: {
    queueMs: number | null;
    promptMs: number | null;
    completionMs: number | null;
    providerTotalMs: number | null;
  } | null;
  costNanos: bigint;
  costSource: CostSource;
  /** False when the provider reported no usable usage: token counts are then not known. */
  usageKnown: boolean;
  /** Upper-bound exposure when the cost cannot be known (counted against budgets, never charged). */
  uncertainNanos: bigint;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A usable HTTP answer that failed validation; it still cost money, which is carried for the ledger. */
class InvalidOutputError extends ProviderError {
  constructor(
    message: string,
    readonly spent: CallOutcome<unknown>,
    code: AiErrorCode = 'AI_INVALID_OUTPUT',
    fallbackable = true,
  ) {
    super(code, message, { retryable: false, fallbackable });
  }
}

/** Requirements a model must meet for this request; checked against verified catalog capabilities. */
interface ModelNeeds {
  images?: number;
  tools?: boolean;
  structured?: { schema: JsonSchema; allowText: boolean };
}

/** Rough input tokens per image for budget reservation (Groq documents 2,048 for qwen3.8-27b, the larger figure). */
const IMAGE_TOKENS = 2_048;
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
  private readonly breaker = new ProviderCircuitBreaker();
  private readonly transcriptions = new TranscriptionGate();
  /** In-flight transcriptions by user + recording, so a duplicate submission joins the running one. */
  private readonly audioFlights = new Map<string, Promise<AudioTextResult>>();

  /** Read-only operational snapshot of active/failing circuit breakers across providers and scopes. */
  circuitBreakerSnapshot(now = Date.now()) {
    return this.breaker.snapshot(now);
  }

  /** Resets in-memory circuit breakers when an administrator repairs a route, model, or provider credential. */
  resetCircuit(filter?: { provider?: AiTransportProvider; modelId?: string; scope?: string }): number {
    return this.breaker.reset(filter);
  }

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
    private readonly providers: AiProviderRegistry,
    @Optional() @Inject(AI_CONTROL_HOOKS) private readonly hooks?: AiControlHooks,
    @Optional() private readonly toolRegistry?: AiToolRegistryService,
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

  /**
   * A question answered with server-owned, read-only tools (Part 03). The model may ask for registered tools of
   * this feature; the server validates the arguments, re-checks permissions before every execution with the
   * caller's own identity, bounds each result, and stops after `maxHops` tool rounds (at most 3), at the run
   * deadline, or when the spend reaches the reservation. Never cached: answers depend on live permissions.
   */
  async runAgent(o: AgentRunOptions): Promise<AgentResult> {
    this.assertFeature(o.feature);
    const started = Date.now();
    const registry = this.toolRegistry;
    const offered: RegisteredTool[] = registry ? registry.forFeature(o.feature, o.tools) : [];
    if (!offered.length)
      throw new AiException(
        'AI_CAPABILITY_UNSUPPORTED',
        'No lookups are available for this feature.',
      );
    const ctx = await this.context(o.actor, o.feature, 'TEXT', 'GENERATE', null, { tools: true });
    if (!o.inputText.trim())
      throw new AiException('AI_INVALID_INPUT', 'There is no question to answer.');
    if (o.inputText.length > Math.min(ctx.platform.maxInputChars, 4_000))
      throw new AiException('AI_INPUT_TOO_LARGE', 'The question is too long.');
    await this.rateLimit(o.actor, ctx.platform, o.feature, 'GENERATE', ctx);
    const template = await this.prompts.resolve(o.template);
    let rendered: { system: string; user: string };
    try {
      rendered = renderTemplate(template, o.variables);
    } catch (err) {
      throw new AiException('AI_INVALID_INPUT', (err as Error).message);
    }
    const platformMaxHops = Math.max(
      1,
      Math.min(AGENT_LIMITS.maxHops, ctx.platform.maxToolHops ?? AGENT_LIMITS.maxHops),
    );
    const maxHops = Math.max(1, Math.min(platformMaxHops, o.maxHops ?? platformMaxHops));
    const maxOutput = Math.min(
      4_000,
      ctx.route?.maxOutputTokens ?? Number.MAX_SAFE_INTEGER,
      o.maxOutputTokens ?? ctx.platform.maxOutputTokens,
    );
    const temperature = Math.min(1, Math.max(0, ctx.route?.temperature ?? o.temperature ?? 0.2));
    const deadlineMs = Math.min(AGENT_LIMITS.maxDeadlineMs, ctx.platform.agentDeadlineMs);
    const chatTools = offered.map(toChatTool);
    const inputLanguage = detectLanguage(o.inputText);
    const base: ChatMessage[] = [];
    if (rendered.system) base.push({ role: 'system', content: rendered.system });
    base.push({ role: 'user', content: rendered.user });
    // Every round re-sends the conversation plus bounded tool results
    const roundPromptTokens =
      estimateTokens(`${rendered.system}\n${rendered.user}\n${JSON.stringify(chatTools)}`) +
      Math.ceil(AGENT_LIMITS.maxTotalResultChars / 4);
    const perCall = (m: ChainItem) => estimateTextCostNanos(m.row, roundPromptTokens, maxOutput);
    // The reservation covers every round of the run; the run stops if its spend reaches it
    const runEstimate = (m: ChainItem) => perCall(m) * BigInt(maxHops + 1);
    const row = await this.ledger.reserve({
      workspaceId: o.actor.workspaceId,
      userId: o.actor.userId,
      feature: o.feature,
      operation: 'GENERATE',
      templateKey: template.key,
      templateVersion: template.version,
      requestedModel: ctx.chain[0].id,
      keySource: ctx.key.source,
      estimatedCostNanos: ctx.chain.reduce((max, c) => {
        const e = runEstimate(c);
        return e > max ? e : max;
      }, 0n),
      inputChars: o.inputText.length,
      inputHash: crypto.createHash('sha256').update(o.inputText).digest('hex'),
      language: inputLanguage,
      transportProvider: ctx.chain[0].provider,
      ...this.limits(ctx, o.feature),
    });

    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    const onCallerAbort = () => deadline.abort();
    o.signal?.addEventListener('abort', onCallerAbort, { once: true });
    let traces: AgentToolTrace[] = [];
    let hopsUsed = 0;
    try {
      const outcome = await this.withFallback(
        row.id,
        ctx,
        o.feature,
        Math.min(ctx.route?.timeoutMs ?? ctx.platform.requestTimeoutMs, deadlineMs),
        async (model, timeoutMs, apiKey) => {
          // A fallback model starts the run again from the question; earlier tool results are not reused
          traces = [];
          hopsUsed = 0;
          const transport = this.providers.get(model.provider);
          const isOpenRouter = model.provider === 'OPENROUTER';
          const caps = isOpenRouter ? null : this.catalog.capabilities(model.row);
          const priceKnown = Boolean(model.row) && !this.catalog.isPriceUnknown(model.row);
          const ceiling = runEstimate(model);
          const totals = {
            prompt: 0,
            completion: 0,
            reasoning: 0,
            cached: 0,
            cost: 0n,
            uncertain: 0n,
            source: 'PROVIDER' as CostSource,
            usageKnown: true,
            provider: null as string | null,
            requestId: null as string | null,
            timings: null as CallOutcome<unknown>['timings'],
          };
          const finish = (value: unknown): CallOutcome<unknown> => ({
            value,
            model: model.id,
            provider: totals.provider,
            transportProvider: model.provider,
            generationId: null,
            providerRequestId: totals.requestId,
            promptTokens: totals.prompt,
            completionTokens: totals.completion,
            reasoningTokens: totals.reasoning,
            cachedTokens: totals.cached,
            audioSeconds: 0,
            timings: totals.timings,
            costNanos: totals.cost,
            costSource: totals.source,
            usageKnown: totals.usageKnown,
            uncertainNanos: totals.uncertain,
          });
          const account = (usage: UnifiedChatResult['usage']) => {
            totals.prompt += usage.promptTokens;
            totals.completion += usage.completionTokens;
            totals.reasoning += usage.reasoningTokens;
            totals.cached += usage.cachedTokens;
            if (usage.costUsd !== null) totals.cost += usdToNanos(usage.costUsd);
            else if (!usage.known) {
              totals.usageKnown = false;
              totals.uncertain += perCall(model);
              totals.source = worse(totals.source, 'UNKNOWN');
            } else if (priceKnown || isOpenRouter) {
              totals.cost += estimateTextCostNanos(
                model.row,
                usage.promptTokens,
                usage.completionTokens,
              );
              totals.source = worse(totals.source, 'ESTIMATED');
            } else totals.source = worse(totals.source, 'UNKNOWN');
          };
          const limit = (message: string) =>
            new InvalidOutputError(message, finish(null), 'AI_AGENT_LIMIT', false);
          const messages: ChatMessage[] = [...base];
          let resultChars = 0;
          for (let hop = 0; hop <= maxHops; hop++) {
            if (deadline.signal.aborted)
              throw limit('The question took too long to answer. Try a narrower question.');
            const lastRound = hop === maxHops;
            const req: UnifiedChatRequest = {
              model: providerModelId(model.id),
              messages: [...messages],
              temperature,
              maxCompletionTokens: model.row?.maxCompletionTokens
                ? Math.min(maxOutput, model.row.maxCompletionTokens)
                : maxOutput,
              routing: isOpenRouter ? this.providerPrefs(ctx, true) : undefined,
              user: this.endUser(o.actor),
              reasoning: ctx.route?.reasoningEffort ?? null,
              capabilities: caps,
              tools: chatTools,
              // The last round must answer: no further tool calls are allowed
              toolChoice: lastRound ? 'none' : 'auto',
              parallelToolCalls: caps?.parallelTools === false ? false : undefined,
            };
            let res: UnifiedChatResult;
            try {
              res = await transport.chat(
                apiKey,
                req,
                Math.max(1_000, Math.min(timeoutMs, deadlineMs - (Date.now() - started))),
                deadline.signal,
              );
            } catch (err) {
              const usage = (err as { usage?: UnifiedChatResult['usage'] }).usage;
              if (err instanceof ProviderError && usage) {
                account(usage);
                throw new InvalidOutputError(err.message, finish(null));
              }
              if (deadline.signal.aborted && !o.signal?.aborted)
                throw limit('The question took too long to answer. Try a narrower question.');
              throw err;
            }
            account(res.usage);
            totals.provider = res.provider;
            totals.requestId = res.providerRequestId;
            totals.timings = mergeTimings(totals.timings, res.timings);
            if (totals.cost + totals.uncertain > ceiling)
              throw limit('The question needed more AI work than one request may use.');
            const calls = res.toolCalls || [];
            if (!calls.length) {
              const text = res.content.trim();
              if (!text || isTruncated(res.finishReason))
                throw new InvalidOutputError('The model did not finish its answer.', finish(null));
              hopsUsed = hop;
              return finish(text);
            }
            if (lastRound)
              throw limit('The question needed more lookups than one request may make.');
            messages.push({ role: 'assistant', content: res.content || '', tool_calls: calls });
            for (const [i, call] of calls.entries()) {
              const t0 = Date.now();
              let status: AgentToolTrace['status'] = 'OK';
              let content: string;
              let truncated = false;
              if (i >= AGENT_LIMITS.maxToolCallsPerHop) {
                status = 'BUDGET';
                content = JSON.stringify({ error: 'Too many lookups in one step.' });
              } else if (resultChars >= AGENT_LIMITS.maxTotalResultChars) {
                status = 'BUDGET';
                content = JSON.stringify({
                  error: 'The lookup budget of this request is used up.',
                });
              } else {
                const r = await this.runTool(call.function.name, call.function.arguments, offered, {
                  userId: o.actor.userId,
                  workspaceId: o.actor.workspaceId,
                  feature: o.feature,
                  requestId: row.id,
                  signal: deadline.signal,
                });
                status = r.status;
                truncated = r.truncated;
                content = r.content.slice(0, AGENT_LIMITS.maxTotalResultChars - resultChars + 200);
              }
              resultChars += content.length;
              traces.push({
                name: call.function.name.slice(0, 64),
                status,
                truncated,
                ms: Date.now() - t0,
              });
              messages.push({
                role: 'tool',
                tool_call_id: call.id,
                name: call.function.name,
                content,
              });
            }
          }
          throw limit('The question needed more lookups than one request may make.');
        },
        started,
        runEstimate,
      );
      const answer = outcome.value as string;
      await this.hooks?.capture(row.id, o.actor.workspaceId, o.inputText, answer);
      return {
        text: answer,
        hops: hopsUsed,
        tools: traces,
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
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /**
   * One tool execution. Identity comes only from `ctx` (the authenticated caller); the model supplies a name and
   * arguments, both checked here. Failures become short error results for the model: no stack traces, no data
   * about records the caller may not see.
   */
  private async runTool(
    name: string,
    rawArgs: string,
    offered: RegisteredTool[],
    ctx: ToolExecutionContext,
  ): Promise<{ status: AgentToolTrace['status']; content: string; truncated: boolean }> {
    const err = (status: AgentToolTrace['status'], message: string) => ({
      status,
      content: JSON.stringify({ error: message }),
      truncated: false,
    });
    const tool = offered.find((t) => t.name === name);
    if (!tool) return err('UNKNOWN_TOOL', 'This lookup is not available.');
    const args = parseToolArgs(rawArgs, tool.parameters);
    if (!args.ok) return err('INVALID_ARGUMENTS', `Invalid arguments: ${args.error}`);
    try {
      // Permission is checked before every execution, with the caller's identity
      const denied = await tool.authorize(ctx);
      if (denied) return err('DENIED', denied);
      const value = await withToolTimeout(tool.name, tool.timeoutMs, ctx.signal, () =>
        tool.execute(ctx, args.args),
      );
      const bounded = boundResult(value, tool.maxResultChars);
      this.logger.log(`AI tool ${tool.name} ran for request ${ctx.requestId}`);
      return { status: 'OK', content: bounded.text, truncated: bounded.truncated };
    } catch (e) {
      if (e instanceof ToolTimeoutError) return err('TIMEOUT', 'The lookup took too long.');
      if (e instanceof HttpException && [401, 403, 404].includes(e.getStatus()))
        return err('DENIED', 'Not found or not permitted.');
      this.logger.warn(`AI tool ${tool.name} failed: ${(e as Error).message}`);
      return err('FAILED', 'The lookup failed.');
    }
  }

  async transcribe(o: TranscribeOptions): Promise<AudioTextResult> {
    return this.runAudio(o, 'TRANSCRIBE');
  }

  /**
   * Explicit speech translation: audio in any supported language → English text (the only target Groq
   * documents). Runs only on models whose provider offers translation (Groq `whisper-large-v3`); it never falls
   * back to transcription and never runs for DEVICE_ONLY workspaces. Callers keep any original transcript apart.
   */
  async translateAudio(o: TranscribeOptions): Promise<AudioTextResult> {
    return this.runAudio({ ...o, feature: o.feature || 'audio.translate' }, 'TRANSLATE');
  }

  /**
   * One pipeline for every cloud speech-to-text feature: access and voice policy (context) → media validation
   * (signature, size, WAV duration) → model routing by provider capability and audio format → rate limit → cache →
   * single-flight → credit reservation → provider call with fallback → validation → ledger and settlement.
   */
  private async runAudio(
    o: TranscribeOptions,
    mode: 'TRANSCRIBE' | 'TRANSLATE',
  ): Promise<AudioTextResult> {
    const feature = o.feature || 'audio.transcribe';
    this.assertFeature(feature);
    const started = Date.now();
    const operation: AiOperation = mode === 'TRANSLATE' ? 'TRANSLATE' : 'TRANSCRIBE';
    let ctx = await this.context(o.actor, feature, 'TRANSCRIPTION', operation, o.model);
    const format = sniffAudioFormat(o.audio);
    const reject = async (
      code:
        | 'AI_UNSUPPORTED_AUDIO'
        | 'AI_INPUT_TOO_LARGE'
        | 'AI_INVALID_INPUT'
        | 'AI_RATE_LIMITED'
        | 'AI_MODEL_UNAVAILABLE',
      message: string,
    ) => {
      await this.ledger.recordRejected({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature,
        operation,
        requestedModel: ctx.chain[0]?.id ?? null,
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
    if (format === 'wav' && !isPcmCompatibleWav(o.audio))
      throw await reject('AI_UNSUPPORTED_AUDIO', 'This WAV file uses an unsupported encoding.');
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
    // Only candidates whose provider accepts this container (and, for translation, offers translation)
    const usable = ctx.chain.filter((c) => {
      if (mode === 'TRANSLATE') {
        if (!this.providers.supports(c.provider, 'TRANSLATION')) return false;
        if (!this.catalog.capabilities(c.row)?.translation) return false;
        return this.providers.translator(c.provider).audioFormats.has(format);
      }
      return this.providers.transcriber(c.provider).audioFormats.has(format);
    });
    if (!usable.length)
      throw await reject(
        mode === 'TRANSLATE' ? 'AI_MODEL_UNAVAILABLE' : 'AI_UNSUPPORTED_AUDIO',
        mode === 'TRANSLATE'
          ? 'Speech translation is not available: no configured speech model offers it.'
          : `None of the configured speech models accepts ${format} audio.`,
      );
    ctx = {
      ...ctx,
      chain: usable,
      key: { apiKey: ctx.credentials.get(usable[0].provider)!, source: ctx.key.source },
    };
    await this.rateLimit(o.actor, ctx.platform, feature, operation, ctx);
    const template = await this.prompts.resolve('audio.transcribe');
    const prompt = speechPrompt(
      o.vocabulary
        ? renderTemplate(template, { vocabulary: o.vocabulary.slice(0, 600) }).user
        : null,
      mode === 'TRANSLATE' ? null : o.language,
    );
    const language = mode === 'TRANSLATE' ? undefined : whisperLanguage(o.language);
    const audioHash = crypto.createHash('sha256').update(o.audio).digest('hex');
    const cacheOn =
      (o.cache ?? true) && ctx.workspace.cacheEnabled && ctx.platform.cacheTtlSeconds > 0;
    const cacheKey = this.cache.key([
      o.actor.workspaceId,
      feature,
      mode,
      template.key,
      template.version,
      ctx.chain.map((c) => c.id),
      language || null,
      prompt || null,
      audioHash,
    ]);
    if (cacheOn) {
      // Only text is cached, never the audio
      const hit = await this.cache.get<AudioTextValue>(o.actor.workspaceId, cacheKey);
      if (hit) {
        const meta = await this.recordCacheHit(
          o.actor,
          feature,
          operation,
          ctx,
          hit.model,
          template,
          o.audio.length,
          0,
          started,
          detectLanguage(hit.value.text),
        );
        // Entries cached before segments existed have none
        return { ...hit.value, segments: hit.value.segments ?? [], meta };
      }
    }
    // The same recording sent twice at once (double tap, client refresh, webhook retry) is paid for once
    const flightKey = `${o.actor.userId}:${cacheKey}`;
    const running = this.audioFlights.get(flightKey);
    if (running) return running;
    const work = this.runAudioCall(o, mode, ctx, {
      feature,
      operation,
      format: format as AudioFormat,
      exact,
      template,
      prompt,
      language,
      audioHash,
      cacheOn,
      cacheKey,
      started,
      reject,
    });
    this.audioFlights.set(flightKey, work);
    try {
      return await work;
    } finally {
      this.audioFlights.delete(flightKey);
    }
  }

  private async runAudioCall(
    o: TranscribeOptions,
    mode: 'TRANSCRIBE' | 'TRANSLATE',
    ctx: Context,
    p: {
      feature: string;
      operation: AiOperation;
      format: AudioFormat;
      exact: number | null;
      template: { key: string; version: number };
      prompt: string | undefined;
      language: string | undefined;
      audioHash: string;
      cacheOn: boolean;
      cacheKey: string;
      started: number;
      reject: (code: 'AI_RATE_LIMITED', message: string) => Promise<AiException>;
    },
  ): Promise<AudioTextResult> {
    const seconds =
      p.exact ??
      Math.min(ctx.platform.maxAudioSeconds, estimateAudioSeconds(o.audio.length, p.format));
    // A provider's minimum billed length (Groq: 10 s) is part of the estimate and the cost
    const billed = (model: ChainItem, secs: number) =>
      Math.max(secs, this.catalog.capabilities(model.row)?.minBilledSeconds ?? 0);
    const estimate = (model: ChainItem) =>
      estimateAudioCostNanos(model.row, billed(model, seconds));
    // Bounded concurrency with a bounded wait queue: a full queue is refused before anything is reserved
    let release: () => void;
    try {
      release = await this.transcriptions.acquire({
        concurrency: ctx.platform.maxConcurrentTranscriptions,
        queue: ctx.platform.transcriptionQueueLimit,
      });
    } catch (err) {
      if (err instanceof TranscriptionBusyError)
        throw await p.reject('AI_RATE_LIMITED', err.message);
      throw err;
    }
    try {
      const row = await this.ledger.reserve({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature: p.feature,
        operation: p.operation,
        templateKey: p.template.key,
        templateVersion: p.template.version,
        requestedModel: ctx.chain[0].id,
        keySource: ctx.key.source,
        // Reserve for the priciest candidate so a fallback cannot exceed the budget
        estimatedCostNanos: ctx.chain.reduce((m, c) => (estimate(c) > m ? estimate(c) : m), 0n),
        estimatedAudioSeconds: seconds,
        inputBytes: o.audio.length,
        inputHash: p.audioHash,
        language: o.language || null,
        transportProvider: ctx.chain[0].provider,
        ...this.limits(ctx, p.feature),
      });
      const outcome = await this.withFallback(
        row.id,
        ctx,
        p.feature,
        ctx.route?.timeoutMs ?? ctx.platform.transcriptionTimeoutMs,
        async (model, timeoutMs, apiKey) => {
          const req = {
            model: providerModelId(model.id),
            audio: o.audio,
            format: p.format,
            language: p.language,
            prompt: p.prompt,
            user: this.endUser(o.actor),
            routing: model.provider === 'OPENROUTER' ? this.providerPrefs(ctx, false) : undefined,
          };
          const call =
            mode === 'TRANSLATE'
              ? this.providers
                  .translator(model.provider)
                  .translateAudio(apiKey, req, timeoutMs, o.signal)
              : this.providers
                  .transcriber(model.provider)
                  .transcribeFile(apiKey, req, timeoutMs, o.signal);
          const r = await call.catch((err: unknown) => {
            // A timed-out transcription may still be processed and billed by the provider; asking the same model
            // again would pay twice for one recording, so a timeout only moves on to the next model.
            if (err instanceof ProviderError && err.code === 'AI_TIMEOUT' && err.opts.retryable)
              throw new ProviderError(err.code, err.message, { ...err.opts, retryable: false });
            throw err;
          });
          const secs = r.usage.seconds ?? r.durationSeconds ?? seconds;
          const cost = r.usage.costUsd;
          const priceKnown =
            model.provider === 'OPENROUTER' || !this.catalog.isPriceUnknown(model.row);
          return {
            value: {
              text: r.text.trim(),
              language: mode === 'TRANSLATE' ? 'en' : r.language,
              sourceLanguage: r.language,
              durationSeconds: r.durationSeconds ?? r.usage.seconds,
              segments: r.segments,
              translated: mode === 'TRANSLATE',
            },
            model: model.id,
            provider: null,
            transportProvider: model.provider,
            generationId: r.generationId,
            providerRequestId: r.providerRequestId,
            promptTokens: r.usage.inputTokens,
            completionTokens: r.usage.outputTokens,
            reasoningTokens: 0,
            cachedTokens: 0,
            audioSeconds: secs,
            costNanos:
              cost !== null
                ? usdToNanos(cost)
                : priceKnown
                  ? estimateAudioCostNanos(model.row, billed(model, secs))
                  : 0n,
            costSource: cost !== null ? 'PROVIDER' : priceKnown ? 'ESTIMATED' : 'UNKNOWN',
            usageKnown: true,
            uncertainNanos: 0n,
          };
        },
        p.started,
        estimate,
      );
      if (p.cacheOn && outcome.value.text)
        await this.cache.set(
          o.actor.workspaceId,
          p.cacheKey,
          p.feature,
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
          p.feature,
          outcome,
          ctx,
          p.template,
          p.started,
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
   * Text-to-speech. Off until a platform administrator switches it on and picks a model. Input length, voice and
   * language are checked against the model's documented capabilities before anything is reserved; a language no
   * speech model documents is refused (no Hindi/Hinglish speech is promised). Audio is never cached or logged.
   */
  async synthesizeSpeech(o: SpeechOptions): Promise<SpeechResult> {
    const feature = o.feature || 'audio.synthesize';
    this.assertFeature(feature);
    const started = Date.now();
    let ctx = await this.context(o.actor, feature, 'SPEECH', 'SYNTHESIZE', o.model);
    const reject = async (
      code: 'AI_INVALID_INPUT' | 'AI_INPUT_TOO_LARGE' | 'AI_UNSUPPORTED_LANGUAGE',
      message: string,
    ) => {
      await this.ledger.recordRejected({
        workspaceId: o.actor.workspaceId,
        userId: o.actor.userId,
        feature,
        operation: 'SYNTHESIZE',
        requestedModel: ctx.chain[0]?.id ?? null,
        keySource: ctx.key.source,
        code,
        message,
      });
      return new AiException(code, message);
    };
    const text = (o.text || '').replace(/\s+/g, ' ').trim();
    if (!text) throw await reject('AI_INVALID_INPUT', 'There is no text to read aloud.');
    const lang = o.language ? o.language.trim().toLowerCase() : null;
    const fits = ctx.chain.filter((c) => {
      const caps = this.catalog.capabilities(c.row);
      if (!caps || !caps.voices?.length) return false; // voices must be documented to be validated
      if (lang && !(caps.languages || []).includes(lang)) return false;
      if (o.voice && !caps.voices.includes(o.voice)) return false;
      return true;
    });
    if (!fits.length) {
      if (lang)
        throw await reject(
          'AI_UNSUPPORTED_LANGUAGE',
          `No configured speech model supports the language "${lang}". The text is returned instead.`,
        );
      throw await reject(
        'AI_INVALID_INPUT',
        'This voice is not offered by the configured speech model.',
      );
    }
    const first = fits[0];
    const caps = this.catalog.capabilities(first.row)!;
    const limit = caps.maxInputChars ?? 200;
    if (text.length > limit)
      throw await reject(
        'AI_INPUT_TOO_LARGE',
        `Speech is limited to ${limit} characters per request (${text.length} given).`,
      );
    const voice = o.voice || ctx.platform.defaultSpeechVoice || caps.voices![0];
    if (!caps.voices!.includes(voice))
      throw await reject(
        'AI_INVALID_INPUT',
        'This voice is not offered by the configured speech model.',
      );
    const format = caps.outputFormats?.[0] || 'wav';
    ctx = {
      ...ctx,
      chain: [first],
      key: { apiKey: ctx.credentials.get(first.provider)!, source: ctx.key.source },
    };
    await this.rateLimit(o.actor, ctx.platform, feature, 'SYNTHESIZE', ctx);
    const estimate = estimateSpeechCostNanos(first.row, text.length);
    const row = await this.ledger.reserve({
      workspaceId: o.actor.workspaceId,
      userId: o.actor.userId,
      feature,
      operation: 'SYNTHESIZE',
      requestedModel: first.id,
      keySource: ctx.key.source,
      estimatedCostNanos: estimate,
      estimatedSpeechChars: text.length,
      inputChars: text.length,
      inputHash: crypto.createHash('sha256').update(text).digest('hex'),
      language: lang,
      transportProvider: first.provider,
      ...this.limits(ctx, feature),
    });
    const priceKnown = !this.catalog.isPriceUnknown(first.row);
    const outcome = await this.withFallback(
      row.id,
      ctx,
      feature,
      ctx.route?.timeoutMs ?? ctx.platform.requestTimeoutMs,
      async (model, timeoutMs, apiKey) => {
        const r = await this.providers
          .speaker(model.provider)
          .synthesize(
            apiKey,
            { model: providerModelId(model.id), input: text, voice, format },
            timeoutMs,
            o.signal,
          );
        return {
          value: { audio: r.audio, contentType: r.contentType },
          model: model.id,
          provider: null,
          transportProvider: model.provider,
          generationId: null,
          providerRequestId: r.providerRequestId,
          promptTokens: 0,
          completionTokens: 0,
          reasoningTokens: 0,
          cachedTokens: 0,
          audioSeconds: 0,
          speechChars: text.length,
          costNanos: priceKnown ? estimate : 0n,
          costSource: priceKnown ? 'ESTIMATED' : 'UNKNOWN',
          usageKnown: true,
          uncertainNanos: 0n,
        };
      },
      started,
      () => estimate,
    );
    await this.hooks?.capture(
      row.id,
      o.actor.workspaceId,
      text,
      `[audio ${outcome.value.audio.length} bytes]`,
    );
    return {
      audio: outcome.value.audio,
      contentType: outcome.value.contentType,
      voice,
      characters: text.length,
      meta: this.meta(
        row.id,
        feature,
        outcome,
        ctx,
        { key: 'audio.synthesize', version: 0 },
        started,
        detectLanguage(text),
        false,
        outcome.attempts,
      ),
    };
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
    let chain: ChainItem[] = [];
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
    const route = this.hooks ? await this.hooks.route(feature, kind) : null;
    return (await this.chain(platform, workspace, feature, kind, null, route)).map((c) => ({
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
    const images = o.images || [];
    const allowText = (o as StructuredRunOptions).allowTextExtraction ?? true;
    const ctx = await this.context(o.actor, o.feature, 'TEXT', o.operation, o.model, {
      images: images.length || undefined,
      structured: structured ? { schema: structured.schema, allowText } : undefined,
    });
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
    // Images travel as typed parts next to the user text, as data URLs of validated bytes only
    const userContent = (text: string): string | ChatContentPart[] =>
      images.length
        ? [
            { type: 'text', text },
            ...images.map((img): ChatContentPart => ({
              type: 'image_url',
              image_url: { url: imageDataUrl(img) },
            })),
          ]
        : text;
    const messages: ChatMessage[] = [];
    if (rendered.system) messages.push({ role: 'system', content: rendered.system });
    messages.push({ role: 'user', content: userContent(rendered.user) });
    // An administrator's per-feature temperature wins over the caller's default
    const temperature = Math.min(1.5, Math.max(0, ctx.route?.temperature ?? o.temperature ?? 0.3));
    // The platform value is the default; a feature that needs longer answers (multi-task drafts) may ask for
    // more, still capped by the model's own limit below and covered by the budget reservation
    const maxOutput = Math.min(
      32_000,
      ctx.route?.maxOutputTokens ?? Number.MAX_SAFE_INTEGER,
      o.maxOutputTokens ?? ctx.platform.maxOutputTokens,
    );
    const imageHashes = images.map((i) => i.sha256);
    const cacheOn =
      (o.cache ?? temperature <= 0.3) &&
      ctx.workspace.cacheEnabled &&
      ctx.platform.cacheTtlSeconds > 0;
    // Images and personal requests are cached per person; images enter the key as hashes, never as bytes
    const userScoped = images.length > 0 || o.cacheScope === 'USER';
    const cacheKey = this.cache.key([
      o.actor.workspaceId,
      userScoped ? `user:${o.actor.userId}` : null,
      imageHashes,
      structured ? allowText : null,
      o.feature,
      template.key,
      template.version,
      template.source,
      ctx.chain.map((c) => c.id),
      temperature,
      maxOutput,
      structured ? structured.schema : null,
      ctx.workspace.dataCollection ?? ctx.platform.provider.dataCollection,
      // The rendered text only: image parts are represented by their hashes above
      messages.map((m) =>
        typeof m.content === 'string'
          ? m.content
          : m.content.map((p) => (p.type === 'text' ? p.text : 'image')),
      ),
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

    const promptTokens =
      estimateTokens(
        messages
          .map((m) =>
            typeof m.content === 'string'
              ? m.content
              : m.content.map((p) => (p.type === 'text' ? p.text : '')).join(''),
          )
          .join('\n'),
      ) +
      images.length * IMAGE_TOKENS;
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
      inputHash: crypto
        .createHash('sha256')
        .update(o.inputText)
        .update(imageHashes.join(','))
        .digest('hex'),
      language: inputLanguage,
      transportProvider: ctx.chain[0].provider,
      ...this.limits(ctx, o.feature),
    });

    const attemptEstimate = (model: ChainItem) =>
      estimateTextCostNanos(model.row, promptTokens, maxOutput) * (structured ? 2n : 1n);
    let usedStrategy: OutputStrategy | null = null;
    const outcome = await this.withFallback(
      row.id,
      ctx,
      o.feature,
      ctx.route?.timeoutMs ?? ctx.platform.requestTimeoutMs,
      async (model, timeoutMs, apiKey) => {
        const transport = this.providers.get(model.provider);
        const isOpenRouter = model.provider === 'OPENROUTER';
        const caps = isOpenRouter ? null : this.catalog.capabilities(model.row);
        const req: UnifiedChatRequest = {
          model: providerModelId(model.id),
          messages: [...messages],
          temperature,
          maxCompletionTokens: model.row?.maxCompletionTokens
            ? Math.min(maxOutput, model.row.maxCompletionTokens)
            : maxOutput,
          // OpenRouter routing preferences are never sent to other providers
          routing: isOpenRouter ? this.providerPrefs(ctx, Boolean(structured)) : undefined,
          user: this.endUser(o.actor),
          reasoning: ctx.route?.reasoningEffort ?? null,
          capabilities: caps,
        };
        let strategy: OutputStrategy | null = null;
        if (structured) {
          strategy = chooseOutputStrategy(
            structured.schema,
            this.outputSupportOf(model),
            allowText,
          );
          if (!strategy) {
            // Filtered out in context(); re-checked so a strategy is never silently dropped
            throw new ProviderError(
              'AI_CAPABILITY_UNSUPPORTED',
              `${model.id} has no verified JSON mode for this request.`,
              { retryable: false, fallbackable: true },
            );
          }
          const sent = providerSchema(structured.schema, model.provider);
          if (strategy === 'JSON_SCHEMA')
            req.responseFormat = {
              type: 'json_schema',
              json_schema: { name: structured.name, strict: true, schema: sent },
            };
          else if (strategy === 'JSON_OBJECT') req.responseFormat = { type: 'json_object' };
          else if (isOpenRouter) req.routing = { ...req.routing, require_parameters: false };
          if (strategy !== 'JSON_SCHEMA') {
            req.messages[req.messages.length - 1] = {
              role: 'user',
              content: userContent(
                `${rendered.user}\n\nReply with JSON only, matching this JSON Schema:\n${JSON.stringify(toStrictSchema(structured.schema))}`,
              ),
            };
          }
        }
        const totals = {
          prompt: 0,
          completion: 0,
          reasoning: 0,
          cached: 0,
          cost: 0n,
          uncertain: 0n,
          source: 'PROVIDER' as CostSource,
          usageKnown: true,
          provider: null as string | null,
          gen: null as string | null,
          requestId: null as string | null,
          timings: null as CallOutcome<unknown>['timings'],
          calls: 0,
        };
        const priceKnown = Boolean(model.row) && !this.catalog.isPriceUnknown(model.row);
        const account = (usage: UnifiedChatResult['usage']) => {
          totals.calls++;
          totals.prompt += usage.promptTokens;
          totals.completion += usage.completionTokens;
          totals.reasoning += usage.reasoningTokens;
          totals.cached += usage.cachedTokens;
          if (usage.costUsd !== null) {
            totals.cost += usdToNanos(usage.costUsd);
          } else if (!usage.known) {
            // No usage reported: nothing is invented; the worst case counts against budgets only
            totals.usageKnown = false;
            totals.uncertain += attemptEstimate(model);
            totals.source = worse(totals.source, 'UNKNOWN');
          } else if (priceKnown || isOpenRouter) {
            totals.cost += estimateTextCostNanos(
              model.row,
              usage.promptTokens,
              usage.completionTokens,
            );
            totals.source = worse(totals.source, 'ESTIMATED');
          } else {
            totals.source = worse(totals.source, 'UNKNOWN');
          }
        };
        const finish = (value: unknown): CallOutcome<unknown> => ({
          value,
          model: model.id,
          provider: totals.provider,
          transportProvider: model.provider,
          // Generation stats can only correct the cost of a single call
          generationId: totals.calls === 1 ? totals.gen : null,
          providerRequestId: totals.requestId,
          promptTokens: totals.prompt,
          completionTokens: totals.completion,
          reasoningTokens: totals.reasoning,
          cachedTokens: totals.cached,
          audioSeconds: 0,
          timings: totals.timings,
          costNanos: totals.cost,
          costSource: totals.source,
          usageKnown: totals.usageKnown,
          uncertainNanos: totals.uncertain,
        });
        const call = async (r: UnifiedChatRequest) => {
          let res: UnifiedChatResult;
          try {
            res = await transport.chat(apiKey, r, timeoutMs, o.signal);
          } catch (err) {
            // A billed answer that carried usage but nothing usable: record what it cost
            const usage = (err as { usage?: UnifiedChatResult['usage'] }).usage;
            if (err instanceof ProviderError && usage) {
              account(usage);
              throw new InvalidOutputError(err.message, finish(null));
            }
            throw err;
          }
          account(res.usage);
          totals.provider = res.provider;
          totals.gen = res.generationId;
          totals.requestId = res.providerRequestId;
          totals.timings = mergeTimings(totals.timings, res.timings);
          return res;
        };
        const res = await call(req);
        if (!structured) {
          const text = res.content.trim();
          return finish(text);
        }
        usedStrategy = strategy;
        // An answer cut off by the output limit is never accepted, and repairing it would be cut off again
        if (isTruncated(res.finishReason)) {
          throw new InvalidOutputError(
            'The answer was cut off before it was complete.',
            finish(null),
          );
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
        problems = isTruncated(repaired.finishReason)
          ? { ok: false, errors: ['the answer was cut off'] }
          : this.checkStructured(repaired.content, structured.schema);
        if (problems.ok) return finish(problems.value);
        throw new InvalidOutputError(
          `The model's answer did not match the expected format (${problems.errors.slice(0, 3).join('; ')}).`,
          finish(null),
        );
      },
      started,
      attemptEstimate,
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
    // Captured for review: the text input and the answer, never image bytes
    await this.hooks?.capture(
      row.id,
      o.actor.workspaceId,
      o.inputText,
      typeof outcome.value === 'string' ? outcome.value : JSON.stringify(outcome.value),
    );
    return {
      value: outcome.value as T,
      meta: {
        ...this.meta(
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
        ...(structured ? { outputStrategy: usedStrategy } : {}),
        ...(images.length ? { imageCount: images.length } : {}),
      },
    };
  }

  /** What one candidate's verified catalog data says about JSON modes. */
  private outputSupportOf(model: ChainItem) {
    return outputSupport(
      model.provider,
      model.provider === 'OPENROUTER' ? null : this.catalog.capabilities(model.row),
      model.provider === 'OPENROUTER'
        ? model.row
          ? [
              ...(this.catalog.supports(model.row, 'structured_outputs')
                ? ['structured_outputs']
                : []),
              ...(this.catalog.supports(model.row, 'response_format') ? ['response_format'] : []),
            ]
          : null
        : null,
    );
  }

  /**
   * Whether a candidate is verified for what the request needs. Unknown models (no catalog row) are never
   * assumed to see images or call tools: those requests fail closed.
   */
  private meetsNeeds(model: ChainItem, needs: ModelNeeds, platform: AiPlatformConfig): boolean {
    if (needs.images) {
      if (!model.row) return false;
      if (model.provider === 'OPENROUTER') {
        let modalities: unknown = [];
        try {
          modalities = JSON.parse(model.row.inputModalities || '[]');
        } catch {
          modalities = [];
        }
        if (!Array.isArray(modalities) || !modalities.includes('image')) return false;
      } else {
        const caps = this.catalog.capabilities(model.row);
        if (!caps?.vision) return false;
        if (caps.maxImages && needs.images > caps.maxImages) return false;
      }
      if (needs.images > platform.maxImagesPerRequest) return false;
    }
    if (needs.tools) {
      if (!model.row) return false;
      const ok =
        model.provider === 'OPENROUTER'
          ? this.catalog.supports(model.row, 'tools')
          : Boolean(this.catalog.capabilities(model.row)?.tools);
      if (!ok) return false;
    }
    if (needs.structured) {
      if (
        !chooseOutputStrategy(
          needs.structured.schema,
          this.outputSupportOf(model),
          needs.structured.allowText,
        )
      )
        return false;
    }
    return true;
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
   * Runs `attempt` over the model chain: retries retryable failures on the same model with exponential backoff and
   * jitter (honouring Retry-After within the deadline), moves to the next model on model-level failures, and stops
   * at once on account-level failures (bad key, no credits) and cancellations. Every provider invocation is
   * recorded as an attempt; every fallback is re-authorised (paid-fallback policy, cross-provider permission,
   * funding source) before it runs. Writes the final outcome to the ledger either way.
   */
  private async withFallback<T>(
    requestId: string,
    ctx: Context,
    feature: string,
    timeoutMs: number,
    attempt: (model: ChainItem, timeoutMs: number, apiKey: string) => Promise<CallOutcome<T>>,
    started: number,
    estimateFor: (model: ChainItem) => bigint = () => 0n,
  ): Promise<CallOutcome<T> & { attempts: number }> {
    const deadline = started + timeoutMs * 3;
    const scope = ctx.key.source === 'WORKSPACE' ? `ws:${ctx.workspaceId}` : 'platform';
    let attempts = 0;
    let lastError: ProviderError | null = null;
    let lastProvider: AiTransportProvider = ctx.chain[0]?.provider ?? 'OPENROUTER';
    // Money spent on attempts that did not produce a usable answer is still recorded
    const spent = {
      prompt: 0,
      completion: 0,
      reasoning: 0,
      cached: 0,
      audio: 0,
      cost: 0n,
      uncertain: 0n,
      source: 'PROVIDER' as CostSource,
      usageUncertain: false,
    };
    const addSpent = (o: CallOutcome<unknown> | undefined) => {
      if (!o) return;
      spent.prompt += o.promptTokens;
      spent.completion += o.completionTokens;
      spent.reasoning += o.reasoningTokens;
      spent.cached += o.cachedTokens;
      spent.audio += o.audioSeconds;
      spent.cost += o.costNanos;
      spent.uncertain += o.uncertainNanos;
      if (!o.usageKnown) spent.usageUncertain = true;
      if (o.costSource !== 'PROVIDER') spent.source = worse(spent.source, o.costSource);
    };
    const first = ctx.chain[0];
    // Candidates whose circuit is open (repeated failures just now) are skipped while others remain
    const closed = ctx.chain.filter((c) => !this.breaker.isOpen(c.provider, c.id, scope));
    const models = closed.length ? closed : ctx.chain;
    const visited = new Set<string>();
    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      // No candidate is ever tried twice in one request (no recursive fallback loops)
      if (visited.has(model.id)) continue;
      visited.add(model.id);
      const refusal = model.id === first?.id ? null : this.fallbackRefusal(ctx, first, model);
      if (refusal) {
        this.logger.warn(`AI fallback to ${model.id} refused: ${refusal}`);
        continue;
      }
      const apiKey = ctx.credentials.get(model.provider);
      if (!apiKey) continue;
      if (!this.breaker.allow(model.provider, model.id, scope)) {
        lastError = new ProviderError(
          'AI_PROVIDER_UNAVAILABLE',
          'This model is paused for a minute after repeated provider failures.',
          { retryable: false, fallbackable: true },
        );
        continue;
      }
      lastProvider = model.provider;
      const maxRetries = ctx.route?.maxRetries ?? ctx.platform.maxRetries;
      for (let retry = 0; retry <= maxRetries; retry++) {
        const remaining = deadline - Date.now();
        if (remaining < 1_000) break;
        attempts++;
        const attemptStarted = Date.now();
        try {
          const out = await attempt(model, Math.min(timeoutMs, remaining), apiKey);
          this.breaker.success(model.provider, model.id, scope);
          await this.ledger.recordAttempt({
            requestId,
            attemptNo: attempts,
            workspaceId: ctx.workspaceId,
            feature,
            transportProvider: model.provider,
            model: model.id,
            keySource: ctx.key.source,
            status: 'SUCCESS',
            providerRequestId: out.providerRequestId,
            usageKnown: out.usageKnown,
            promptTokens: out.promptTokens,
            completionTokens: out.completionTokens,
            reasoningTokens: out.reasoningTokens,
            cachedTokens: out.cachedTokens,
            audioSeconds: out.audioSeconds,
            speechChars: out.speechChars ?? 0,
            costNanos: out.costNanos,
            uncertainCostNanos: out.uncertainNanos,
            costSource: out.costSource,
            latencyMs: Date.now() - attemptStarted,
            queueMs: out.timings?.queueMs ?? null,
            promptMs: out.timings?.promptMs ?? null,
            completionMs: out.timings?.completionMs ?? null,
            providerTotalMs: out.timings?.providerTotalMs ?? null,
          });
          const fallbackUsed = model.id !== ctx.chain[0]?.id;
          const totalCost = out.costNanos + spent.cost;
          const costSource =
            out.costSource === 'PROVIDER' && spent.source === 'PROVIDER'
              ? 'PROVIDER'
              : worse(out.costSource === 'PROVIDER' ? 'ESTIMATED' : out.costSource, spent.source);
          await this.ledger.complete(requestId, {
            status: 'SUCCESS',
            model: out.model,
            provider: out.provider,
            transportProvider: model.provider,
            providerRequestId: out.providerRequestId,
            generationId: spent.cost === 0n && spent.prompt === 0 ? out.generationId : null,
            attempts,
            fallbackUsed,
            promptTokens: out.promptTokens + spent.prompt,
            completionTokens: out.completionTokens + spent.completion,
            reasoningTokens: out.reasoningTokens + spent.reasoning,
            cachedTokens: out.cachedTokens + spent.cached,
            audioSeconds: out.audioSeconds,
            speechChars: out.speechChars ?? 0,
            costNanos: totalCost,
            costSource,
            uncertainCostNanos: out.uncertainNanos + spent.uncertain,
            usageUncertain: !out.usageKnown || spent.usageUncertain,
            latencyMs: Date.now() - started,
            queueMs: out.timings?.queueMs ?? null,
            promptMs: out.timings?.promptMs ?? null,
            completionMs: out.timings?.completionMs ?? null,
            providerTotalMs: out.timings?.providerTotalMs ?? null,
          });
          return {
            ...out,
            promptTokens: out.promptTokens + spent.prompt,
            completionTokens: out.completionTokens + spent.completion,
            costNanos: totalCost,
            costSource,
            attempts,
          };
        } catch (err) {
          if (!(err instanceof ProviderError)) {
            this.breaker.neutral(model.provider, model.id, scope);
            await this.ledger.recordAttempt({
              requestId,
              attemptNo: attempts,
              workspaceId: ctx.workspaceId,
              feature,
              transportProvider: model.provider,
              model: model.id,
              keySource: ctx.key.source,
              status: 'UNCERTAIN',
              errorCode: 'INTERNAL',
              usageKnown: false,
              uncertainCostNanos: estimateFor(model),
              costSource: 'UNKNOWN',
              latencyMs: Date.now() - attemptStarted,
            });
            await this.ledger.complete(requestId, {
              status: 'FAILED',
              errorCode: 'INTERNAL',
              errorMessage: 'Unexpected error',
              attempts,
              latencyMs: Date.now() - started,
              costNanos: spent.cost,
              costSource: spent.cost > 0n ? 'ESTIMATED' : 'NONE',
              transportProvider: model.provider,
              uncertainCostNanos: spent.uncertain + estimateFor(model),
              usageUncertain: true,
            });
            throw err;
          }
          const failedSpend = err instanceof InvalidOutputError ? err.spent : undefined;
          addSpent(failedSpend);
          // A timeout, cut-off answer or cancellation may still have been processed and billed: never zero
          const ambiguous = Boolean(err.opts.ambiguous) && !failedSpend;
          const exposure = ambiguous ? estimateFor(model) : 0n;
          if (ambiguous) {
            spent.uncertain += exposure;
            spent.usageUncertain = true;
          }
          await this.ledger.recordAttempt({
            requestId,
            attemptNo: attempts,
            workspaceId: ctx.workspaceId,
            feature,
            transportProvider: model.provider,
            model: model.id,
            keySource: ctx.key.source,
            status: ambiguous ? 'UNCERTAIN' : 'FAILED',
            errorCode: err.code,
            providerRequestId: failedSpend?.providerRequestId ?? null,
            usageKnown: failedSpend ? failedSpend.usageKnown : !ambiguous,
            promptTokens: failedSpend?.promptTokens ?? 0,
            completionTokens: failedSpend?.completionTokens ?? 0,
            reasoningTokens: failedSpend?.reasoningTokens ?? 0,
            cachedTokens: failedSpend?.cachedTokens ?? 0,
            audioSeconds: failedSpend?.audioSeconds ?? 0,
            speechChars: failedSpend?.speechChars ?? 0,
            costNanos: failedSpend?.costNanos ?? 0n,
            uncertainCostNanos: (failedSpend?.uncertainNanos ?? 0n) + exposure,
            costSource: failedSpend?.costSource ?? (ambiguous ? 'UNKNOWN' : 'NONE'),
            latencyMs: Date.now() - attemptStarted,
            queueMs: failedSpend?.timings?.queueMs ?? null,
            promptMs: failedSpend?.timings?.promptMs ?? null,
            completionMs: failedSpend?.timings?.completionMs ?? null,
            providerTotalMs: failedSpend?.timings?.providerTotalMs ?? null,
          });
          lastError = err;
          this.breaker.failure(model.provider, model.id, scope, err.code);
          this.logger.warn(`AI ${model.id} attempt ${attempts} failed: ${err.code}`);
          if (!err.opts.fallbackable && !err.opts.retryable) break;
          if (!err.opts.retryable || retry === maxRetries) break;
          const backoff =
            err.opts.retryAfterMs ??
            ctx.platform.retryBaseDelayMs * 2 ** retry +
              Math.floor(Math.random() * ctx.platform.retryBaseDelayMs);
          // A Retry-After beyond the deadline is not waited for: the next model is tried instead
          if (err.opts.retryAfterMs && Date.now() + err.opts.retryAfterMs > deadline - 1_000) break;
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
      costSource:
        spent.cost > 0n
          ? spent.source === 'PROVIDER'
            ? 'PROVIDER'
            : spent.source
          : spent.uncertain > 0n
            ? 'UNKNOWN'
            : 'NONE',
      transportProvider: lastProvider,
      uncertainCostNanos: spent.uncertain,
      usageUncertain: spent.usageUncertain,
      latencyMs: Date.now() - started,
    });
    throw new AiException(failure.code, this.publicMessage(failure), {
      retryAfterSeconds: failure.opts.retryAfterMs
        ? Math.ceil(failure.opts.retryAfterMs / 1000)
        : undefined,
    });
  }

  /**
   * Why a fallback candidate may not run, or null. Re-checked before every fallback attempt even though the chain
   * was filtered when it was built, so no later change can turn a failure into an unauthorised paid or
   * cross-provider request.
   */
  private fallbackRefusal(
    ctx: Context,
    first: ChainItem | undefined,
    model: ChainItem,
  ): string | null {
    if (!first) return null;
    if (!applyPaidFallbackPolicy([first, model], ctx.policy.paidFallback).includes(model))
      return 'paid fallback after a free model is not authorised';
    if (model.provider !== first.provider && !ctx.policy.crossProvider)
      return 'cross-provider fallback is not authorised';
    if (!ctx.credentials.has(model.provider)) return 'no credential of the same funding source';
    if (
      ctx.key.source === 'PLATFORM' &&
      model.provider !== 'OPENROUTER' &&
      this.catalog.isPriceUnknown(model.row)
    )
      return 'price unknown on platform-funded credentials';
    return null;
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
      case 'AI_CANCELLED':
        return 'The AI request was cancelled.';
      case 'AI_CAPABILITY_UNSUPPORTED':
        return 'No available AI model can handle this request.';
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
            : !(
                  (platform.providers.OPENROUTER.enabled &&
                    (keys.workspace.configured ||
                      (keys.platform.configured && !workspace.requireOwnKey))) ||
                  (platform.providers.GROQ.enabled &&
                    (keys.workspaceGroq.configured ||
                      (keys.platform.groqConfigured && !workspace.requireOwnKey)))
                )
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
    needs: ModelNeeds = {},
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
        | 'AI_CLOUD_AUDIO_DISABLED'
        | 'AI_CAPABILITY_UNSUPPORTED',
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
    if (kind === 'SPEECH' && (!platform.speechEnabled || !platform.defaultSpeechModel))
      throw await refuse('AI_DISABLED', 'Spoken replies are switched off on this platform.');
    if (needs.images && !platform.visionEnabled)
      throw await refuse('AI_DISABLED', 'Image analysis is switched off on this platform.');
    if (needs.images && needs.images > platform.maxImagesPerRequest)
      throw await refuse(
        'AI_INVALID_INPUT',
        `At most ${platform.maxImagesPerRequest} image(s) can be analysed in one request.`,
      );
    if (needs.tools && !platform.toolsEnabled)
      throw await refuse('AI_DISABLED', 'AI lookups are switched off on this platform.');
    if (kind === 'TRANSCRIPTION' && workspace.voiceProcessing === 'DEVICE_ONLY') {
      // Privacy setting: never move this workspace's audio to a cloud model, not even as a fallback
      throw await refuse(
        'AI_CLOUD_AUDIO_DISABLED',
        'This workspace keeps voice on the device. Use on-device dictation instead of cloud transcription.',
      );
    }
    const policy = this.hooks ? await this.hooks.checkFeature(actor, feature) : null;
    if (policy) throw await refuse('AI_DISABLED', policy[1]);
    // Credentials of every switched-on provider, resolved once (no key material leaves this method's context)
    const creds = new Map<AiTransportProvider, ProviderCredential>();
    for (const p of ['OPENROUTER', 'GROQ'] as const) {
      if (!platform.providers[p].enabled) continue;
      creds.set(
        p,
        await this.settings.resolveProviderCredential(actor.workspaceId, platform, workspace, p),
      );
    }
    const anyKey = [...creds.values()].find((c) => c.ok);
    if (!anyKey) {
      const groqOn = platform.providers.GROQ.enabled;
      throw await refuse(
        'AI_NOT_CONFIGURED',
        !groqOn
          ? workspace.requireOwnKey
            ? 'This workspace uses its own OpenRouter key, and none is saved.'
            : 'AI is not set up yet: no OpenRouter key is configured.'
          : workspace.requireOwnKey
            ? 'This workspace uses its own AI keys, and none is saved.'
            : 'AI is not set up yet: no AI provider key is configured.',
      );
    }
    const key = { source: (anyKey as Extract<ProviderCredential, { ok: true }>).source };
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
    const allCandidates = await this.chain(
      platform,
      workspace,
      feature,
      kind,
      requested || null,
      route,
      needs.images && platform.defaultVisionModel ? [platform.defaultVisionModel] : [],
    );
    // Only models verified for what this request needs (images, tools, a JSON mode) stay in the chain
    const candidates = allCandidates.filter((c) => this.meetsNeeds(c, needs, platform));
    const requestedDropped =
      Boolean(requested) && allCandidates[0]?.id === requested && candidates[0]?.id !== requested;
    if ((allCandidates.length && !candidates.length) || requestedDropped) {
      throw await refuse(
        'AI_CAPABILITY_UNSUPPORTED',
        needs.images
          ? 'No allowed AI model is verified to read images for this feature. An administrator can choose a vision model.'
          : needs.tools
            ? 'No allowed AI model is verified for lookups (tool calling) for this feature.'
            : 'No allowed AI model is verified to return structured answers for this feature.',
      );
    }
    // One request has one funding source, taken from the first candidate that has a credential. Candidates
    // funded otherwise are dropped: a workspace key never silently falls back to platform-funded credentials.
    const firstFunded = candidates.find((c) => creds.get(c.provider)?.ok);
    const source = firstFunded
      ? (creds.get(firstFunded.provider) as Extract<ProviderCredential, { ok: true }>).source
      : key.source;
    const credentials = new Map<AiTransportProvider, string>();
    for (const [p, c] of creds) if (c.ok && c.source === source) credentials.set(p, c.apiKey);
    let priceRefused = false;
    const chain = candidates.filter((c) => {
      if (!credentials.has(c.provider)) return false;
      // Platform-funded requests never run on a model without a verified price: it could be neither
      // budgeted nor charged. (OpenRouter rows without catalog data keep their previous behaviour.)
      if (
        source === 'PLATFORM' &&
        c.provider !== 'OPENROUTER' &&
        this.catalog.isPriceUnknown(c.row)
      ) {
        priceRefused = true;
        return false;
      }
      return true;
    });
    if (requested && chain[0]?.id !== requested) {
      throw await refuse(
        'AI_INVALID_INPUT',
        `The model ${requested} is not available or not allowed here.`,
        source,
      );
    }
    if (!chain.length) {
      const missing = candidates.length ? creds.get(candidates[0].provider) : null;
      if (missing && !missing.ok)
        throw await refuse(
          'AI_NOT_CONFIGURED',
          AiSettingsService.credentialRefusal(missing),
          source,
        );
      throw await refuse(
        'AI_MODEL_UNAVAILABLE',
        priceRefused
          ? 'The configured AI models have no verified price yet, so they cannot run on platform credits.'
          : 'None of the configured AI models is available right now.',
        source,
      );
    }
    return {
      workspaceId: actor.workspaceId,
      platform,
      workspace,
      key: { apiKey: credentials.get(chain[0].provider)!, source },
      credentials,
      chain,
      route,
      policy: {
        paidFallback:
          kind === 'TRANSCRIPTION' ? platform.transcriptionPaidFallback : platform.textPaidFallback,
        crossProvider: route?.crossProviderFallback ?? platform.crossProviderFallback,
      },
    };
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
    extra: string[] = [],
  ) {
    const allowed =
      kind === 'TEXT'
        ? platform.allowedTextModels
        : kind === 'TRANSCRIPTION'
          ? platform.allowedTranscriptionModels
          : [];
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
      kind === 'TEXT'
        ? workspace.textModel
        : kind === 'TRANSCRIPTION'
          ? workspace.transcriptionModel
          : null,
    ]
      .filter((m): m is string => Boolean(m))
      .filter((m) => !allowed.length || allowed.includes(m));
    const platformChoice = [
      pfFeature?.model,
      ...(pfFeature?.fallbacks || []),
      ...(kind === 'TEXT'
        ? [platform.defaultTextModel, ...platform.textFallbackModels]
        : kind === 'TRANSCRIPTION'
          ? [platform.defaultTranscriptionModel, ...platform.transcriptionFallbackModels]
          : [platform.defaultSpeechModel]),
      // e.g. the platform's vision model, tried after the feature's own choices
      ...extra,
    ].filter((m): m is string => Boolean(m));
    const disabled = this.hooks ? await this.hooks.disabledModels() : new Set<string>();
    const capability: AiCapability =
      kind === 'TRANSCRIPTION' ? 'TRANSCRIPTION' : kind === 'SPEECH' ? 'SPEECH' : 'CHAT';
    const strategy =
      route?.routingStrategy ??
      (platform.allowWorkspaceProviderChoice && workspace.providerPreference !== 'AUTO'
        ? workspace.providerPreference
        : platform.routingStrategy);
    const ids = [...new Set([...chosenByWorkspace, ...platformChoice])]
      .filter((m) => !disabled.has(m))
      .filter((m) => {
        const p = providerOfModel(m);
        // Provider switched on, strategy allows it, and its transport implements this operation
        return (
          platform.providers[p].enabled &&
          (strategy === 'AUTO' || strategy === p) &&
          this.providers.supports(p, capability)
        );
      });
    const crossProvider = route?.crossProviderFallback ?? platform.crossProviderFallback;
    const sameProvider = (list: ChainItem[]) =>
      crossProvider || !list.length ? list : list.filter((c) => c.provider === list[0].provider);
    const catalog = await this.catalog.all();
    if (!catalog.length) {
      // Catalog never loaded (model list unreachable): use configured models without price data
      return sameProvider(
        ids.map((id) => ({ id, row: null, provider: providerOfModel(id) })),
      ).slice(0, MAX_CHAIN);
    }
    const byId = new Map(catalog.map((m) => [m.id, m]));
    const usable = ids
      .map((id) => ({ id, row: byId.get(id) || null, provider: providerOfModel(id) }))
      .filter((c) => this.catalog.isUsable(c.row, kind))
      .filter((c) => !route || !c.row || kind !== 'TEXT' || withinPriceCeiling(route, c.row));
    const providerFiltered = sameProvider(usable);
    const ordered = requested
      ? providerFiltered
      : this.applySelectionStrategy(
          providerFiltered,
          kind,
          route,
          route?.maxOutputTokens ?? platform.maxOutputTokens,
        );
    // A free first model only falls back to paid models when the platform allows it
    const policed = applyPaidFallbackPolicy(
      ordered,
      kind === 'TRANSCRIPTION' ? platform.transcriptionPaidFallback : platform.textPaidFallback,
    );
    return policed.slice(0, MAX_CHAIN);
  }

  /**
   * Reorders eligible candidates when a route chooses COST_FIRST or LATENCY_FIRST:
   * - COST_FIRST compares only compatible modality pricing units (TOKEN vs AUDIO_SECOND vs CHARACTER) and never
   *   treats UNKNOWN prices as free (unverified-price candidates sort after verified ones).
   * - LATENCY_FIRST reorders only when >= 2 candidates have meaningful measured samples (>= 5 recent attempts),
   *   keeping explicit fallback order when measured telemetry is insufficient.
   */
  private applySelectionStrategy(
    list: ChainItem[],
    kind: AiModelKind,
    route: AiRouteHint | null,
    maxOutputTokens: number,
  ): ChainItem[] {
    const strategy = route?.selectionStrategy ?? 'PRIMARY_WITH_FALLBACK';
    if (strategy === 'PRIMARY_WITH_FALLBACK' || list.length <= 1) return list;
    const expectedUnit =
      kind === 'TRANSCRIPTION' ? 'AUDIO_SECOND' : kind === 'SPEECH' ? 'CHARACTER' : 'TOKEN';
    if (strategy === 'COST_FIRST') {
      const scored = list.map((item, idx) => {
        if (!item.row || this.catalog.isPriceUnknown(item.row)) {
          return { item, idx, cost: null as bigint | null };
        }
        const caps = this.catalog.capabilities(item.row);
        const unit = caps?.pricingUnit ?? expectedUnit;
        if (unit !== expectedUnit) {
          return { item, idx, cost: null as bigint | null };
        }
        const cost =
          kind === 'TRANSCRIPTION'
            ? estimateAudioCostNanos(item.row, Math.max(60, caps?.minBilledSeconds ?? 0))
            : kind === 'SPEECH'
              ? estimateSpeechCostNanos(item.row, 200)
              : estimateTextCostNanos(item.row, 1_000, Math.min(400, maxOutputTokens));
        return { item, idx, cost };
      });
      return scored
        .sort((a, b) => {
          if (a.cost === null && b.cost === null) return a.idx - b.idx;
          if (a.cost === null) return 1;
          if (b.cost === null) return -1;
          if (a.cost !== b.cost) return a.cost < b.cost ? -1 : 1;
          return a.idx - b.idx;
        })
        .map((s) => s.item);
    }
    if (strategy === 'LATENCY_FIRST') {
      const stats = route?.latencyByModel || {};
      const MIN_SAMPLES = 5;
      const measuredCount = list.filter((c) => (stats[c.id]?.sampleCount ?? 0) >= MIN_SAMPLES).length;
      if (measuredCount < 2) return list;
      return list
        .map((item, idx) => {
          const st = stats[item.id];
          const median = st && st.sampleCount >= MIN_SAMPLES ? st.medianMs : null;
          return { item, idx, median };
        })
        .sort((a, b) => {
          if (a.median === null && b.median === null) return a.idx - b.idx;
          if (a.median === null) return 1;
          if (b.median === null) return -1;
          if (a.median !== b.median) return a.median - b.median;
          return a.idx - b.idx;
        })
        .map((s) => s.item);
    }
    return list;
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
        transportProvider: providerOfModel(model),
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
      transportProvider: providerOfModel(model),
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
      transportProvider: o.transportProvider,
      ...(o.speechChars ? { speechChars: o.speechChars } : {}),
      ...(o.timings ? { timings: o.timings } : {}),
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

/** Sums nullable provider timing phases across repair/agent calls, keeping phases null when never reported. */
function mergeTimings(
  prev: CallOutcome<unknown>['timings'],
  next?: {
    queueMs: number | null;
    promptMs: number | null;
    completionMs: number | null;
    totalMs: number | null;
  } | null,
): CallOutcome<unknown>['timings'] {
  if (!next) return prev ?? null;
  const add = (a: number | null | undefined, b: number | null | undefined): number | null => {
    if (a == null && b == null) return null;
    return Math.round((a ?? 0) + (b ?? 0));
  };
  const merged = {
    queueMs: add(prev?.queueMs, next.queueMs),
    promptMs: add(prev?.promptMs, next.promptMs),
    completionMs: add(prev?.completionMs, next.completionMs),
    providerTotalMs: add(prev?.providerTotalMs, next.totalMs),
  };
  if (
    merged.queueMs === null &&
    merged.promptMs === null &&
    merged.completionMs === null &&
    merged.providerTotalMs === null
  ) {
    return null;
  }
  return merged;
}

/** A model's published text price within a route's ceilings (USD per million tokens). Unknown prices fail. */
function withinPriceCeiling(route: AiRouteHint, row: AiModel): boolean {
  if (
    row.priceStatus === 'UNKNOWN' &&
    (route.maxPromptPerMillion !== null || route.maxOutputPerMillion !== null)
  )
    return false;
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

/** Example of romanised Hindi-English speech: Whisper follows the prompt's script, so Hinglish stays in Latin script. */
const HINGLISH_STYLE =
  'Haan ji, kal subah client ko call karna hai aur report Friday tak bhej dena. Meeting 5 baje hai.';

/** The speech prompt: a Hinglish style example when asked for, then vocabulary; kept within ~224 tokens. */
export function speechPrompt(
  vocabularyPrompt: string | null,
  language?: string | null,
): string | undefined {
  const parts: string[] = [];
  if ((language || '').trim().toLowerCase() === 'hinglish') parts.push(HINGLISH_STYLE);
  if (vocabularyPrompt) parts.push(vocabularyPrompt);
  const out = parts.join(' ').trim();
  return out ? out.slice(0, 800) : undefined;
}
