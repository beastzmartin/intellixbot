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

export const OPENROUTER_BASE = (): string =>
  (process.env.OPENROUTER_API_BASE || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');

export type ChatContentPart = { type: 'text'; text: string };
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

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
}

export interface ChatResult {
  generationId: string | null;
  model: string;
  provider: string | null;
  content: string;
  finishReason: string | null;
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
    init: { method: 'GET' | 'POST'; apiKey: string | null; body?: unknown; timeoutMs: number },
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs);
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
      clearTimeout(timer);
      if ((err as Error)?.name === 'AbortError') {
        throw new ProviderError(
          'AI_TIMEOUT',
          `No answer from OpenRouter within ${Math.round(init.timeoutMs / 1000)} s.`,
          {
            retryable: true,
            fallbackable: true,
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
      clearTimeout(timer);
      const timedOut = (err as Error)?.name === 'AbortError';
      throw new ProviderError(
        timedOut ? 'AI_TIMEOUT' : 'AI_NETWORK',
        timedOut ? 'The answer took too long to arrive.' : 'The answer was cut off.',
        {
          retryable: true,
          fallbackable: true,
        },
      );
    }
    clearTimeout(timer);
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

  async chat(apiKey: string, req: ChatRequest, timeoutMs: number): Promise<ChatResult> {
    const { body } = await this.request('/chat/completions', {
      method: 'POST',
      apiKey,
      body: req,
      timeoutMs,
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
    if (!textContent.trim()) {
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
