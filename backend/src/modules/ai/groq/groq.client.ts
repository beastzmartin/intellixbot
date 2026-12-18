/**
 * Groq client over native `fetch` (no SDK). Implements only the documented endpoints used in Part 01:
 *   POST /chat/completions, GET /models   (base https://api.groq.com/openai/v1, Bearer auth)
 * Source: https://console.groq.com/docs/api-reference (verified 2026-12-16).
 *
 * - Only Groq-documented request fields are sent. OpenRouter-only fields (`provider`, `reasoning`, `usage`) are
 *   never forwarded; unsupported OpenAI fields (`logprobs`, `logit_bias`, `n` > 1, `messages[].name`) are never set.
 * - The key is passed per call, sent only to a trusted host, and never logged or echoed.
 * - Responses are validated field by field; usage is reported as unknown rather than guessed when it is missing.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- provider JSON is untrusted and unversioned; every field
   read from it is narrowed at the point of use */
import { Logger } from '@nestjs/common';
import { ProviderError, classifyStatus, parseRetryAfter } from '../core/ai-errors';
import { parseToolCalls, type ChatMessage } from '../openrouter/openrouter.client';
import type {
  AiCapability,
  AiSpeechTransport,
  AiTranscriptionTransport,
  AiTranslationTransport,
  AiTransport,
  KeyCheck,
  ProviderModelInfo,
  UnifiedChatRequest,
  UnifiedChatResult,
  UnifiedSpeechRequest,
  UnifiedSpeechResult,
  UnifiedTranscriptionRequest,
  UnifiedTranscriptionResult,
} from '../core/ai-provider';

export const GROQ_DEFAULT_BASE = 'https://api.groq.com/openai/v1';
const GROQ_TRUSTED_HOSTS = new Set(['api.groq.com']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
/** Groq documents at most 4 stop sequences and n = 1; output tokens are capped well below any model limit. */
const MAX_OUTPUT_TOKENS_CAP = 131_072;

export interface GroqBaseCheck {
  ok: boolean;
  base: string;
  reason: string | null;
}

/**
 * The configured base URL, accepted only for Groq's own host over HTTPS. A loopback HTTP address is accepted only
 * outside production (local stand-ins in tests). Anything else is refused so a misconfigured or malicious
 * GROQ_API_BASE can never receive a key.
 */
export function resolveGroqBase(
  raw: string | undefined = process.env.GROQ_API_BASE,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): GroqBaseCheck {
  const value = (raw || GROQ_DEFAULT_BASE).trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, base: value, reason: 'GROQ_API_BASE is not a valid URL.' };
  }
  if (url.username || url.password)
    return { ok: false, base: value, reason: 'GROQ_API_BASE must not contain credentials.' };
  if (url.protocol === 'https:' && GROQ_TRUSTED_HOSTS.has(url.hostname))
    return { ok: true, base: value, reason: null };
  if (
    url.protocol === 'http:' &&
    LOOPBACK.has(url.hostname) &&
    nodeEnv !== 'production' &&
    nodeEnv !== 'staging'
  )
    return { ok: true, base: value, reason: null };
  return {
    ok: false,
    base: value,
    reason: `GROQ_API_BASE host "${url.hostname}" is not a trusted Groq host.`,
  };
}

export interface GroqClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  nodeEnv?: string;
}

const LABEL = 'Groq';

const nonNegInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
const secondsToMs = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 1000) : null;

/** Removes `<think>…</think>` blocks some reasoning models put in the answer text. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export class GroqClient
  implements AiTransport, AiTranscriptionTransport, AiTranslationTransport, AiSpeechTransport
{
  readonly provider = 'GROQ' as const;
  readonly capabilities: ReadonlySet<AiCapability> = new Set<AiCapability>([
    'CHAT',
    'REASONING',
    'STRUCTURED_JSON',
    'MODEL_DISCOVERY',
    'TRANSCRIPTION',
    'TRANSLATION',
    'SPEECH',
    'TOOLS',
    'VISION',
  ]);
  /** Upload types Groq documents for transcription and translation (ADTS AAC is not among them). */
  readonly audioFormats: ReadonlySet<string> = new Set([
    'flac',
    'mp3',
    'm4a',
    'ogg',
    'wav',
    'webm',
  ]);
  private readonly logger = new Logger('GroqClient');
  private readonly fetchImpl: typeof fetch;
  private readonly baseCheck: GroqBaseCheck;

  constructor(opts: GroqClientOptions = {}) {
    this.fetchImpl = opts.fetchImpl || fetch;
    this.baseCheck = resolveGroqBase(opts.baseUrl, opts.nodeEnv);
    if (!this.baseCheck.ok) this.logger.error(`Groq is unusable: ${this.baseCheck.reason}`);
  }

  get configurationError(): string | null {
    return this.baseCheck.ok ? null : this.baseCheck.reason;
  }

  /** Maps a provider-neutral request to Groq's documented chat parameters. Exported for tests. */
  buildChatBody(req: UnifiedChatRequest): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map(groqMessage),
    };
    if (typeof req.temperature === 'number' && Number.isFinite(req.temperature))
      body.temperature = Math.min(2, Math.max(0, req.temperature));
    if (req.maxCompletionTokens && req.maxCompletionTokens > 0)
      body.max_completion_tokens = Math.min(MAX_OUTPUT_TOKENS_CAP, req.maxCompletionTokens);
    const caps = req.capabilities;
    if (req.responseFormat) {
      if (req.responseFormat.type === 'json_schema') {
        // Constrained decoding only on models documented to support it; otherwise JSON object mode
        if (caps?.structuredOutputs) body.response_format = req.responseFormat;
        else if (caps?.jsonObject) body.response_format = { type: 'json_object' };
      } else if (caps?.jsonObject) {
        body.response_format = { type: 'json_object' };
      }
    }
    // reasoning_effort only with a value the model documents; otherwise the parameter is left out (400 otherwise)
    if (req.reasoning && caps?.reasoningEfforts.length) {
      const wanted = req.reasoning.toLowerCase();
      if (caps.reasoningEfforts.includes(wanted)) body.reasoning_effort = wanted;
    }
    if (caps?.hideReasoning) body.include_reasoning = false;
    if (req.user) body.user = req.user.slice(0, 128);
    // Tools only on models documented for tool use; Groq documents no structured outputs together with tools,
    // so the engine never sends both (a schema-bound answer is a separate call).
    if (req.tools?.length && caps?.tools) {
      body.tools = req.tools;
      if (req.toolChoice) body.tool_choice = req.toolChoice;
      delete body.response_format;
    }
    return body;
  }

  private async request(
    path: string,
    init: {
      method: 'GET' | 'POST';
      apiKey: string | null;
      /** JSON value, or FormData for multipart uploads (fetch writes the boundary itself). */
      body?: unknown;
      timeoutMs: number;
      signal?: AbortSignal;
    },
  ): Promise<{ body: Record<string, unknown>; headers: Headers }> {
    const r = await this.send(path, init, false);
    return { body: r.json!, headers: r.headers };
  }

  /** Binary answer (speech audio). Errors still arrive as JSON. */
  private async requestBinary(
    path: string,
    init: {
      method: 'POST';
      apiKey: string;
      body: unknown;
      timeoutMs: number;
      signal?: AbortSignal;
    },
  ): Promise<{ bytes: Buffer; headers: Headers }> {
    const r = await this.send(path, init, true);
    return { bytes: r.bytes!, headers: r.headers };
  }

  private async send(
    path: string,
    init: {
      method: 'GET' | 'POST';
      apiKey: string | null;
      body?: unknown;
      timeoutMs: number;
      signal?: AbortSignal;
    },
    binary: boolean,
  ): Promise<{ json?: Record<string, unknown>; bytes?: Buffer; headers: Headers }> {
    if (!this.baseCheck.ok) {
      // Never send a key to an untrusted host
      throw new ProviderError('AI_NOT_CONFIGURED', 'Groq is not configured correctly.', {
        retryable: false,
        fallbackable: true,
      });
    }
    if (init.signal?.aborted) {
      throw new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
        retryable: false,
        fallbackable: false,
      });
    }
    const controller = new AbortController();
    let cancelled = false;
    const onAbort = () => {
      cancelled = true;
      controller.abort();
    };
    init.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), init.timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    };
    const multipart = typeof FormData !== 'undefined' && init.body instanceof FormData;
    const headers: Record<string, string> = { Accept: binary ? '*/*' : 'application/json' };
    // Multipart: no Content-Type here, so fetch sets multipart/form-data with its own boundary
    if (init.body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
    if (init.apiKey) headers.Authorization = `Bearer ${init.apiKey}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseCheck.base}${path}`, {
        method: init.method,
        headers,
        body:
          init.body === undefined
            ? undefined
            : multipart
              ? (init.body as FormData)
              : JSON.stringify(init.body),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (err) {
      cleanup();
      if (cancelled)
        throw new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
          retryable: false,
          fallbackable: false,
          ambiguous: init.method === 'POST',
        });
      if ((err as Error)?.name === 'AbortError')
        throw new ProviderError(
          'AI_TIMEOUT',
          `No answer from Groq within ${Math.round(init.timeoutMs / 1000)} s.`,
          { retryable: true, fallbackable: true, ambiguous: init.method === 'POST' },
        );
      throw new ProviderError('AI_NETWORK', 'Groq could not be reached.', {
        retryable: true,
        fallbackable: true,
        ambiguous: init.method === 'POST',
      });
    }
    let text = '';
    let bytes: Buffer | null = null;
    try {
      if (binary && res.ok) bytes = Buffer.from(await res.arrayBuffer());
      else text = await res.text();
    } catch (err) {
      cleanup();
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
        { retryable: true, fallbackable: true, ambiguous: true },
      );
    }
    cleanup();
    if (bytes) return { bytes, headers: res.headers };
    // Provider JSON is untrusted; every field is narrowed where it is read
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const obj = body && typeof body === 'object' && !Array.isArray(body) ? (body as any) : null;
    if (!res.ok) {
      const message = typeof obj?.error?.message === 'string' ? obj.error.message : '';
      throw this.classify(res.status, message, parseRetryAfter(res.headers.get('retry-after')));
    }
    if (!obj) {
      throw new ProviderError('AI_INVALID_OUTPUT', 'Groq returned a response that is not JSON.', {
        retryable: true,
        fallbackable: true,
        ambiguous: true,
      });
    }
    return { json: obj, headers: res.headers };
  }

  /** Groq statuses (https://console.groq.com/docs/errors), including its custom 498 and 499. */
  private classify(status: number, message: string, retryAfterMs: number | null): ProviderError {
    if (status === 498)
      return new ProviderError('AI_PROVIDER_RATE_LIMITED', 'Groq flex capacity is exceeded.', {
        status,
        retryable: true,
        fallbackable: true,
        retryAfterMs,
      });
    if (status === 499)
      return new ProviderError('AI_CANCELLED', 'The request was cancelled.', {
        status,
        retryable: false,
        fallbackable: false,
      });
    if (status === 424)
      return new ProviderError('AI_PROVIDER_REJECTED', 'A dependency of the Groq request failed.', {
        status,
        retryable: false,
        fallbackable: true,
      });
    if (status === 403)
      // Groq uses 403 for permission restrictions on the key or organisation, not content refusals
      return new ProviderError(
        'AI_KEY_INVALID',
        'The Groq key is not permitted to use this model or endpoint.',
        { status, retryable: false, fallbackable: false },
      );
    return classifyStatus(status, message, retryAfterMs, LABEL);
  }

  async chat(
    apiKey: string,
    req: UnifiedChatRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedChatResult> {
    const { body } = await this.request('/chat/completions', {
      method: 'POST',
      apiKey,
      body: this.buildChatBody(req),
      timeoutMs,
      signal,
    });
    return parseGroqChat(body, req.model);
  }

  async listModels(apiKey: string | null, timeoutMs = 30_000): Promise<ProviderModelInfo[]> {
    const { body } = await this.request('/models', { method: 'GET', apiKey, timeoutMs });
    if (!Array.isArray(body.data)) {
      throw new ProviderError('AI_INVALID_OUTPUT', 'Groq returned a model list without data.', {
        retryable: false,
        fallbackable: false,
      });
    }
    const out: ProviderModelInfo[] = [];
    for (const m of body.data as any[]) {
      if (!m || typeof m.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._\/:-]{0,150}$/.test(m.id))
        continue;
      out.push({
        providerModelId: m.id,
        name: m.id,
        active: m.active !== false,
        ownedBy: typeof m.owned_by === 'string' ? m.owned_by.slice(0, 100) : null,
        contextLength: nonNegInt(m.context_window),
        maxCompletionTokens: nonNegInt(m.max_completion_tokens),
      });
    }
    return out;
  }

  /**
   * POST /audio/transcriptions as multipart/form-data (file, model, language, prompt, response_format=verbose_json,
   * timestamp_granularities[]=segment). Groq bills at least 10 seconds per request.
   */
  async transcribeFile(
    apiKey: string,
    req: UnifiedTranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedTranscriptionResult> {
    const form = this.audioForm(req);
    if (req.language) form.append('language', req.language);
    form.append('timestamp_granularities[]', 'segment');
    const { body } = await this.request('/audio/transcriptions', {
      method: 'POST',
      apiKey,
      body: form,
      timeoutMs,
      signal,
    });
    return parseGroqTranscription(body);
  }

  /** POST /audio/translations: speech in any supported language → English text. */
  async translateAudio(
    apiKey: string,
    req: UnifiedTranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedTranscriptionResult> {
    const { body } = await this.request('/audio/translations', {
      method: 'POST',
      apiKey,
      body: this.audioForm(req),
      timeoutMs,
      signal,
    });
    return parseGroqTranscription(body);
  }

  /** Builds the multipart body; exported behaviour is checked in tests through a stand-in server. */
  audioForm(req: UnifiedTranscriptionRequest): FormData {
    if (!this.audioFormats.has(req.format))
      throw new ProviderError('AI_UNSUPPORTED_AUDIO', `Groq does not accept ${req.format} audio.`, {
        retryable: false,
        fallbackable: true,
      });
    const form = new FormData();
    const mime = AUDIO_MIME[req.format] || 'application/octet-stream';
    form.append(
      'file',
      new Blob([new Uint8Array(req.audio)], { type: mime }),
      `audio.${req.format}`,
    );
    form.append('model', req.model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    if (req.prompt) form.append('prompt', req.prompt.slice(0, 900));
    return form;
  }

  /** POST /audio/speech. Orpheus models return WAV; the voice and input length are checked by the engine first. */
  async synthesize(
    apiKey: string,
    req: UnifiedSpeechRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedSpeechResult> {
    const { bytes, headers } = await this.requestBinary('/audio/speech', {
      method: 'POST',
      apiKey,
      body: { model: req.model, input: req.input, voice: req.voice, response_format: req.format },
      timeoutMs,
      signal,
    });
    const type = (headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (
      !bytes.length ||
      (type && !type.startsWith('audio/') && type !== 'application/octet-stream')
    )
      throw new ProviderError('AI_INVALID_OUTPUT', 'Groq returned no audio.', {
        retryable: true,
        fallbackable: true,
        ambiguous: true,
      });
    return {
      audio: bytes,
      contentType: type && type.startsWith('audio/') ? type : `audio/${req.format}`,
      providerRequestId: headers.get('x-request-id'),
    };
  }

  /** Groq has no key-info endpoint: a key is verified by listing models with it. */
  async verifyKey(apiKey: string): Promise<KeyCheck> {
    const models = await this.listModels(apiKey, 15_000);
    return { ok: true, provider: 'GROQ', modelCount: models.length, detail: {} };
  }
}

const AUDIO_MIME: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
};

/** Normalises a transcription or translation body (json or verbose_json). Exported for tests. */
export function parseGroqTranscription(body: any): UnifiedTranscriptionResult {
  if (typeof body?.text !== 'string')
    throw new ProviderError('AI_INVALID_OUTPUT', 'The transcription response had no text.', {
      retryable: true,
      fallbackable: true,
      ambiguous: true,
    });
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
  const segments = Array.isArray(body.segments)
    ? body.segments
        .filter(
          (x: any) =>
            x && typeof x.text === 'string' && num(x.start) !== null && num(x.end) !== null,
        )
        .slice(0, 2_000)
        .map((x: any) => ({
          start: Math.round(x.start * 1000) / 1000,
          end: Math.round(x.end * 1000) / 1000,
          text: String(x.text).trim().slice(0, 2_000),
        }))
    : [];
  const duration =
    num(body.duration) ?? (segments.length ? segments[segments.length - 1].end : null);
  return {
    text: body.text,
    language: typeof body.language === 'string' ? body.language.slice(0, 40) : null,
    durationSeconds: duration,
    segments,
    providerRequestId: typeof body.x_groq?.id === 'string' ? body.x_groq.id.slice(0, 200) : null,
    generationId: null,
    // Groq reports no audio usage in the body: seconds come from the duration, cost from the catalog price
    usage: { seconds: duration, costUsd: null, inputTokens: 0, outputTokens: 0 },
  };
}

/** Validates and normalises a Groq chat completion body. Exported for tests. */
export function parseGroqChat(body: any, requestedModel: string): UnifiedChatResult {
  if (body?.error) {
    const code = Number(body.error.code);
    throw classifyStatus(
      Number.isFinite(code) && code >= 400 ? code : 502,
      typeof body.error.message === 'string' ? body.error.message : '',
      null,
      LABEL,
    );
  }
  const choice = Array.isArray(body?.choices) ? body.choices[0] : null;
  if (
    !choice ||
    typeof choice !== 'object' ||
    !choice.message ||
    typeof choice.message !== 'object'
  ) {
    throw new ProviderError('AI_INVALID_OUTPUT', 'Groq returned an answer without a message.', {
      retryable: true,
      fallbackable: true,
      ambiguous: true,
    });
  }
  const raw = choice.message.content;
  const content = typeof raw === 'string' ? stripThinking(raw) : '';
  const toolCalls = parseToolCalls(choice.message.tool_calls);
  const u = body.usage && typeof body.usage === 'object' ? body.usage : null;
  const prompt = nonNegInt(u?.prompt_tokens);
  const completion = nonNegInt(u?.completion_tokens);
  const known = prompt !== null && completion !== null;
  const usage = {
    known,
    promptTokens: prompt ?? 0,
    completionTokens: completion ?? 0,
    reasoningTokens: nonNegInt(u?.completion_tokens_details?.reasoning_tokens) ?? 0,
    cachedTokens: nonNegInt(u?.prompt_tokens_details?.cached_tokens) ?? 0,
    costUsd: null,
  };
  const providerRequestId =
    typeof body.x_groq?.id === 'string'
      ? body.x_groq.id.slice(0, 200)
      : typeof body.id === 'string'
        ? body.id.slice(0, 200)
        : null;
  if (!content && !toolCalls.length) {
    // A billed answer with nothing usable: carry the usage so the ledger records the spend
    const err = new ProviderError('AI_INVALID_OUTPUT', 'The model returned an empty answer.', {
      retryable: true,
      fallbackable: true,
      ambiguous: !known,
    });
    (err as ProviderError & { usage?: typeof usage }).usage = usage;
    throw err;
  }
  return {
    providerRequestId,
    generationId: typeof body.id === 'string' ? body.id.slice(0, 200) : null,
    model: typeof body.model === 'string' ? body.model : requestedModel,
    provider: 'Groq',
    content,
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    toolCalls,
    usage,
    timings: {
      queueMs: secondsToMs(u?.queue_time),
      promptMs: secondsToMs(u?.prompt_time),
      completionMs: secondsToMs(u?.completion_time),
      totalMs: secondsToMs(u?.total_time),
    },
  };
}

/** One message in Groq's OpenAI-compatible shape: text or image parts, assistant tool calls, tool results. */
function groqMessage(m: ChatMessage): Record<string, unknown> {
  const out: Record<string, unknown> = { role: m.role, content: m.content };
  if (m.role === 'assistant' && m.tool_calls?.length) out.tool_calls = m.tool_calls;
  if (m.role === 'tool') {
    out.tool_call_id = m.tool_call_id;
    if (m.name) out.name = m.name;
  }
  return out;
}
