/**
 * Minimal OpenRouter client over `fetch` (no SDK). Implements only documented endpoints:
 *   POST /chat/completions, POST /audio/transcriptions, GET /models, GET /audio/transcriptions/models,
 *   GET /generation?id=, GET /key.
 * Errors are classified into ProviderError so the engine can decide on retries and model fallback.
 * The API key is passed per call and never logged.
 */
import {
  ProviderError,
  classifyStatus,
  parseRetryAfter,
  sanitizeProviderMessage,
} from '../core/ai-errors';
import type {
  AiCapability,
  AiTranscriptionTransport,
  AiTransport,
  KeyCheck,
  ProviderModelInfo,
  UnifiedChatRequest,
  UnifiedChatResult,
  UnifiedTranscriptionRequest,
  UnifiedTranscriptionResult,
} from '../core/ai-provider';

export const OPENROUTER_BASE = (): string =>
  (process.env.OPENROUTER_API_BASE || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');

/** Text, or an image as a validated base64 data URL built by the server (never a user-supplied remote URL). */
export type ChatContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** A tool call the model asked for; `arguments` is the provider's raw JSON string, validated before use. */
export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[];
  /** Assistant turns that requested tools. */
  tool_calls?: ChatToolCall[];
  /** Tool turns: the call this result answers, and the tool's name. */
  tool_call_id?: string;
  name?: string;
}

/** OpenAI-compatible function tool definition (both OpenRouter and Groq document this shape). */
export interface ChatToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: unknown };
}
export type ChatToolChoice =
  'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };

export interface ProviderPreferences {
  order?: string[];
  ignore?: string[];
  allow_fallbacks?: boolean;
  data_collection?: 'allow' | 'deny';
  sort?: 'price' | 'throughput' | 'latency';
  require_parameters?: boolean;
  /** Only these provider slugs. */
  only?: string[];
  /** Price ceiling in USD per million tokens. */
  max_price?: { prompt?: number; completion?: number };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_completion_tokens?: number;
  response_format?:
    | { type: 'json_schema'; json_schema: { name: string; strict: boolean; schema: unknown } }
    | { type: 'json_object' };
  provider?: ProviderPreferences;
  /** Stable, non-identifying end-user id for provider abuse monitoring. */
  user?: string;
  /** OpenRouter unified reasoning control: an effort level, or reasoning switched off. */
  reasoning?: { effort: 'low' | 'medium' | 'high' } | { enabled: false };
  tools?: ChatToolDefinition[];
  tool_choice?: ChatToolChoice;
  parallel_tool_calls?: boolean;
}

export interface ChatResult {
  generationId: string | null;
  model: string;
  provider: string | null;
  content: string;
  finishReason: string | null;
  /** Tool calls the model asked for (empty when it answered in text). */
  toolCalls: ChatToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    cachedTokens: number;
    /** USD as reported by OpenRouter; null when the response carried no cost. */
    costUsd: number | null;
  };
}

export interface TranscriptionRequest {
  model: string;
  audioBase64: string;
  format: string;
  language?: string;
  prompt?: string;
  provider?: ProviderPreferences;
  user?: string;
}

export interface TranscriptionResult {
  generationId: string | null;
  text: string;
  language: string | null;
  durationSeconds: number | null;
  /** verbose_json segments when the routed provider returns them; empty otherwise. */
  segments: Array<{ start: number; end: number; text: string }>;
  usage: {
    seconds: number | null;
    costUsd: number | null;
    inputTokens: number;
    outputTokens: number;
  };
}

export interface OpenRouterModelRecord {
  id: string;
  name?: string;
  context_length?: number | null;
  pricing?: Record<string, string>;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  supported_parameters?: string[];
  top_provider?: { max_completion_tokens?: number | null; context_length?: number | null };
  expiration_date?: string | null;
}

export interface GenerationStats {
  totalCostUsd: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  providerName: string | null;
  model: string | null;
  latencyMs: number | null;
}

export interface KeyInfo {
  label: string | null;
  limitUsd: number | null;
  usageUsd: number | null;
  limitRemainingUsd: number | null;
  isFreeTier: boolean | null;
}

export interface ClientOptions {
  baseUrl?: string;
  appUrl?: string;
  appTitle?: string;
  fetchImpl?: typeof fetch;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export class OpenRouterClient {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: ClientOptions = {}) {
    this.base = (opts.baseUrl || OPENROUTER_BASE()).replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl || fetch;
  }

  private headers(apiKey: string | null, json = true): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json' };
    if (json) h['Content-Type'] = 'application/json';
    if (apiKey) h.Authorization = `Bearer ${apiKey}`;
    if (this.opts.appUrl) h['HTTP-Referer'] = this.opts.appUrl;
    if (this.opts.appTitle) {
      h['X-Title'] = this.opts.appTitle;
      h['X-OpenRouter-Title'] = this.opts.appTitle;
    }
    return h;
  }

  private async request(
    path: string,
    init: {
      method: 'GET' | 'POST';
      apiKey: string | null;
      body?: unknown;
      timeoutMs: number;
      signal?: AbortSignal;
    },
  ) {
    if (init.signal?.aborted)
      throw new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
        retryable: false,
        fallbackable: false,
      });
    const controller = new AbortController();
    let cancelled = false;
    const onAbort = () => {
      cancelled = true;
      controller.abort();
    };
    init.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), init.timeoutMs);
    const clearTimer = () => {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    };
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method: init.method,
        headers: this.headers(init.apiKey, init.body !== undefined),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (err) {
      clearTimer();
      if (cancelled)
        throw new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
          retryable: false,
          fallbackable: false,
          ambiguous: init.method === 'POST',
        });
      if ((err as Error)?.name === 'AbortError') {
        throw new ProviderError(
          'AI_TIMEOUT',
          `No answer from OpenRouter within ${Math.round(init.timeoutMs / 1000)} s.`,
          {
            retryable: true,
            fallbackable: true,
            ambiguous: init.method === 'POST',
          },
        );
      }
      throw new ProviderError('AI_NETWORK', 'OpenRouter could not be reached.', {
        retryable: true,
        fallbackable: false,
      });
    }
    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      clearTimer();
      if (cancelled)
        throw new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
          retryable: false,
          fallbackable: false,
          ambiguous: true,
        });
      const timedOut = (err as Error)?.name === 'AbortError';
      throw new ProviderError(
        timedOut ? 'AI_TIMEOUT' : 'AI_NETWORK',
        timedOut ? 'The answer took too long to arrive.' : 'The answer was cut off.',
        {
          retryable: true,
          fallbackable: true,
          ambiguous: true,
        },
      );
    }
    clearTimer();
    // Provider JSON is untrusted and unversioned; every field read from it is narrowed where it is used
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      throw classifyStatus(
        res.status,
        body?.error?.message || '',
        parseRetryAfter(res.headers.get('retry-after')),
      );
    }
    if (body === null) {
      throw new ProviderError(
        'AI_INVALID_OUTPUT',
        'OpenRouter returned a response that is not JSON.',
        { retryable: true, fallbackable: true },
      );
    }
    return { body, headers: res.headers };
  }

  async chat(
    apiKey: string,
    req: ChatRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ChatResult> {
    const { body } = await this.request('/chat/completions', {
      method: 'POST',
      apiKey,
      body: req,
      timeoutMs,
      signal,
    });
    // A 200 can still carry an error (for example a provider failure after routing)
    if (body.error) {
      const code = Number(body.error.code);
      throw classifyStatus(
        Number.isFinite(code) && code >= 400 ? code : 502,
        body.error.message || '',
        null,
      );
    }
    const choice = Array.isArray(body.choices) ? body.choices[0] : null;
    if (choice?.error) {
      const code = Number(choice.error.code);
      throw classifyStatus(
        Number.isFinite(code) && code >= 400 ? code : 502,
        choice.error.message || '',
        null,
      );
    }
    const content = choice?.message?.content;
    const textContent =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .map((p: { text?: unknown }) => (typeof p?.text === 'string' ? p.text : ''))
              .join('')
          : '';
    const toolCalls = parseToolCalls(choice?.message?.tool_calls);
    if (!textContent.trim() && !toolCalls.length) {
      throw new ProviderError('AI_INVALID_OUTPUT', 'The model returned an empty answer.', {
        retryable: true,
        fallbackable: true,
      });
    }
    const u = body.usage || {};
    return {
      generationId: typeof body.id === 'string' ? body.id : null,
      model: typeof body.model === 'string' ? body.model : req.model,
      provider: typeof body.provider === 'string' ? body.provider : null,
      content: textContent,
      finishReason: choice?.finish_reason ?? null,
      toolCalls,
      usage: {
        promptTokens: num(u.prompt_tokens),
        completionTokens: num(u.completion_tokens),
        reasoningTokens: num(u.completion_tokens_details?.reasoning_tokens),
        cachedTokens: num(u.prompt_tokens_details?.cached_tokens),
        costUsd: numOrNull(u.cost),
      },
    };
  }

  async transcribe(
    apiKey: string,
    req: TranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<TranscriptionResult> {
    const payload: Record<string, unknown> = {
      model: req.model,
      input_audio: { data: req.audioBase64, format: req.format },
      response_format: 'verbose_json',
    };
    if (req.language) payload.language = req.language;
    if (req.prompt) payload.prompt = req.prompt;
    if (req.provider) payload.provider = req.provider;
    if (req.user) payload.user = req.user;
    const { body, headers } = await this.request('/audio/transcriptions', {
      method: 'POST',
      apiKey,
      body: payload,
      timeoutMs,
      signal,
    });
    if (body.error) {
      const code = Number(body.error.code);
      throw classifyStatus(
        Number.isFinite(code) && code >= 400 ? code : 502,
        body.error.message || '',
        null,
      );
    }
    if (typeof body.text !== 'string') {
      throw new ProviderError('AI_INVALID_OUTPUT', 'The transcription response had no text.', {
        retryable: true,
        fallbackable: true,
      });
    }
    const u = body.usage || {};
    return {
      generationId:
        headers.get('x-generation-id') || (typeof body.id === 'string' ? body.id : null),
      text: body.text,
      language: typeof body.language === 'string' ? body.language : null,
      durationSeconds: numOrNull(body.duration) ?? numOrNull(u.seconds),
      segments: Array.isArray(body.segments)
        ? body.segments
            .filter(
              (x: { start?: unknown; end?: unknown; text?: unknown }) =>
                typeof x?.text === 'string' &&
                numOrNull(x.start) !== null &&
                numOrNull(x.end) !== null,
            )
            .slice(0, 2_000)
            .map((x: { start: number; end: number; text: string }) => ({
              start: x.start,
              end: x.end,
              text: x.text.trim().slice(0, 2_000),
            }))
        : [],
      usage: {
        seconds: numOrNull(u.seconds),
        costUsd: numOrNull(u.cost),
        inputTokens: num(u.input_tokens),
        outputTokens: num(u.output_tokens),
      },
    };
  }

  async listModels(apiKey: string | null, timeoutMs = 30_000): Promise<OpenRouterModelRecord[]> {
    const { body } = await this.request('/models', { method: 'GET', apiKey, timeoutMs });
    return Array.isArray(body?.data)
      ? body.data.filter((m: { id?: unknown }) => typeof m?.id === 'string')
      : [];
  }

  async listTranscriptionModels(
    apiKey: string | null,
    timeoutMs = 30_000,
  ): Promise<OpenRouterModelRecord[]> {
    const { body } = await this.request('/audio/transcriptions/models', {
      method: 'GET',
      apiKey,
      timeoutMs,
    });
    return Array.isArray(body?.data)
      ? body.data.filter((m: { id?: unknown }) => typeof m?.id === 'string')
      : [];
  }

  async generation(apiKey: string, id: string, timeoutMs = 15_000): Promise<GenerationStats> {
    const { body } = await this.request(`/generation?id=${encodeURIComponent(id)}`, {
      method: 'GET',
      apiKey,
      timeoutMs,
    });
    const d = body?.data || {};
    return {
      totalCostUsd: numOrNull(d.total_cost),
      promptTokens: numOrNull(d.tokens_prompt),
      completionTokens: numOrNull(d.tokens_completion),
      providerName: typeof d.provider_name === 'string' ? d.provider_name : null,
      model: typeof d.model === 'string' ? d.model : null,
      latencyMs: numOrNull(d.latency),
    };
  }

  /** Account credits (purchased and used, USD). Not every key may read it; callers treat errors as "unknown". */
  async credits(
    apiKey: string,
    timeoutMs = 15_000,
  ): Promise<{ totalUsd: number | null; usedUsd: number | null }> {
    const { body } = await this.request('/credits', { method: 'GET', apiKey, timeoutMs });
    const d = body?.data || {};
    return { totalUsd: numOrNull(d.total_credits), usedUsd: numOrNull(d.total_usage) };
  }

  /** Validates a key and reads its spend limit. Field names beyond `data` are read defensively. */
  async keyInfo(apiKey: string, timeoutMs = 15_000): Promise<KeyInfo> {
    const { body } = await this.request('/key', { method: 'GET', apiKey, timeoutMs });
    const d = body?.data || {};
    return {
      label: typeof d.label === 'string' ? sanitizeProviderMessage(d.label) : null,
      limitUsd: numOrNull(d.limit),
      usageUsd: numOrNull(d.usage),
      limitRemainingUsd: numOrNull(d.limit_remaining),
      isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : null,
    };
  }
}

/**
 * The OpenRouter transport behind the provider-neutral contract. It produces exactly the request body the engine
 * sent before the multi-provider refactor (model, messages, temperature, max_completion_tokens, provider
 * preferences, user, reasoning, response_format), so OpenRouter behaviour is unchanged.
 */
export class OpenRouterTransport implements AiTransport, AiTranscriptionTransport {
  readonly provider = 'OPENROUTER' as const;
  readonly capabilities: ReadonlySet<AiCapability> = new Set<AiCapability>([
    'CHAT',
    'REASONING',
    'STRUCTURED_JSON',
    'MODEL_DISCOVERY',
    'TRANSCRIPTION',
    'TOOLS',
    'VISION',
  ]);

  /** OpenRouter's documented transcription formats (sniffed formats it accepts). */
  readonly audioFormats: ReadonlySet<string> = new Set([
    'wav',
    'mp3',
    'flac',
    'm4a',
    'ogg',
    'webm',
    'aac',
  ]);

  constructor(readonly client: OpenRouterClient) {}

  /** Same JSON body as before the multi-provider refactor (input_audio base64, verbose_json). */
  async transcribeFile(
    apiKey: string,
    req: UnifiedTranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedTranscriptionResult> {
    const r = await this.client.transcribe(
      apiKey,
      {
        model: req.model,
        audioBase64: req.audio.toString('base64'),
        format: req.format,
        language: req.language,
        prompt: req.prompt,
        provider: req.routing,
        user: req.user,
      },
      timeoutMs,
      signal,
    );
    return {
      text: r.text,
      language: r.language,
      durationSeconds: r.durationSeconds,
      segments: r.segments,
      providerRequestId: r.generationId,
      generationId: r.generationId,
      usage: r.usage,
    };
  }

  static toChatRequest(req: UnifiedChatRequest): ChatRequest {
    const out: ChatRequest = {
      model: req.model,
      messages: req.messages,
      temperature: req.temperature,
      max_completion_tokens: req.maxCompletionTokens,
      provider: req.routing,
      user: req.user,
    };
    if (req.reasoning === 'NONE') out.reasoning = { enabled: false };
    else if (req.reasoning)
      out.reasoning = { effort: req.reasoning.toLowerCase() as 'low' | 'medium' | 'high' };
    if (req.responseFormat) out.response_format = req.responseFormat;
    if (req.tools?.length) {
      out.tools = req.tools;
      if (req.toolChoice) out.tool_choice = req.toolChoice;
      if (req.parallelToolCalls === false) out.parallel_tool_calls = false;
    }
    return out;
  }

  async chat(
    apiKey: string,
    req: UnifiedChatRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedChatResult> {
    const r = await this.client.chat(
      apiKey,
      OpenRouterTransport.toChatRequest(req),
      timeoutMs,
      signal,
    );
    return {
      providerRequestId: r.generationId,
      generationId: r.generationId,
      model: r.model,
      provider: r.provider,
      content: r.content,
      finishReason: r.finishReason,
      toolCalls: r.toolCalls,
      usage: { known: true, ...r.usage },
    };
  }

  async listModels(apiKey: string | null, timeoutMs = 30_000): Promise<ProviderModelInfo[]> {
    const rows = await this.client.listModels(apiKey, timeoutMs);
    return rows.map((m) => ({
      providerModelId: m.id,
      name: String(m.name || m.id),
      active: true,
      ownedBy: null,
      contextLength: Number.isFinite(Number(m.context_length)) ? Number(m.context_length) : null,
      maxCompletionTokens: Number.isFinite(Number(m.top_provider?.max_completion_tokens))
        ? Number(m.top_provider!.max_completion_tokens)
        : null,
    }));
  }

  async verifyKey(apiKey: string): Promise<KeyCheck> {
    const info = await this.client.keyInfo(apiKey);
    return {
      ok: true,
      provider: 'OPENROUTER',
      modelCount: null,
      detail: info as unknown as Record<string, unknown>,
    };
  }
}

/**
 * Tool calls from an OpenAI-compatible message. Malformed entries are dropped here and the engine refuses the turn
 * when nothing usable is left; names and ids are length-bounded, arguments stay a string until validated.
 */
export function parseToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatToolCall[] = [];
  for (const c of raw.slice(0, 16)) {
    if (!c || typeof c !== 'object') continue;
    const call = c as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
    const fn = call.function;
    if (!fn || typeof fn.name !== 'string' || !fn.name) continue;
    const args =
      typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
    out.push({
      id: typeof call.id === 'string' && call.id ? call.id.slice(0, 100) : `call_${out.length}`,
      type: 'function',
      function: { name: fn.name.slice(0, 64), arguments: args.slice(0, 20_000) },
    });
  }
  return out;
}
