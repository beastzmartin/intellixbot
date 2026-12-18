/**
 * Provider-agnostic AI transport contracts (Groq integration, Part 01).
 *
 * A *transport provider* is the API a request is sent through: OpenRouter or Groq. `AUTO` is a routing strategy,
 * never a transport. Catalog ids identify the provider: OpenRouter ids are unchanged ("vendor/model"), Groq ids
 * are namespaced ("groq:<provider model id>"), so the same upstream model id on two providers never collides.
 *
 * Part 01 implements chat (text, reasoning, structured JSON) and model discovery. Tool calling, transcription,
 * translation, speech synthesis and image input are declared as extension contracts for later parts.
 */
import type {
  ChatMessage,
  ChatRequest,
  ChatToolCall,
  ChatToolChoice,
  ChatToolDefinition,
  ProviderPreferences,
} from '../openrouter/openrouter.client';

export const AI_TRANSPORT_PROVIDERS = ['OPENROUTER', 'GROQ'] as const;
export type AiTransportProvider = (typeof AI_TRANSPORT_PROVIDERS)[number];
export const AI_ROUTING_STRATEGIES = ['AUTO', 'OPENROUTER', 'GROQ'] as const;
export type AiRoutingStrategy = (typeof AI_ROUTING_STRATEGIES)[number];

export const PROVIDER_LABEL: Record<AiTransportProvider, string> = {
  OPENROUTER: 'OpenRouter',
  GROQ: 'Groq',
};

export const GROQ_MODEL_PREFIX = 'groq:';

export function isTransportProvider(v: unknown): v is AiTransportProvider {
  return typeof v === 'string' && (AI_TRANSPORT_PROVIDERS as readonly string[]).includes(v);
}

/** The transport a catalog id belongs to. */
export function providerOfModel(id: string): AiTransportProvider {
  return id.startsWith(GROQ_MODEL_PREFIX) ? 'GROQ' : 'OPENROUTER';
}

/** The id sent to the provider's API. */
export function providerModelId(id: string): string {
  return id.startsWith(GROQ_MODEL_PREFIX) ? id.slice(GROQ_MODEL_PREFIX.length) : id;
}

export function groqCatalogId(providerId: string): string {
  return `${GROQ_MODEL_PREFIX}${providerId}`;
}

/** Operations a transport may implement. */
export type AiCapability =
  | 'CHAT'
  | 'REASONING'
  | 'STRUCTURED_JSON'
  | 'TOOLS'
  | 'MODEL_DISCOVERY'
  | 'TRANSCRIPTION'
  | 'TRANSLATION'
  | 'SPEECH'
  | 'VISION';

export type ReasoningLevel = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';

/** One chat request in provider-neutral form; each transport maps it to its own documented parameters. */
export interface UnifiedChatRequest {
  /** Provider-native model id (catalog prefix removed). */
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxCompletionTokens?: number;
  responseFormat?: ChatRequest['response_format'];
  reasoning?: ReasoningLevel | null;
  /** Pseudonymous end-user id for provider abuse monitoring. */
  user?: string;
  /** OpenRouter routing preferences; other transports ignore them. */
  routing?: ProviderPreferences;
  /** Verified capability metadata of the model (from the catalog), used for parameter mapping. */
  capabilities?: ModelCapabilities | null;
  /** Server-registered tools (Part 03). Never combined with `responseFormat` (Groq documents no support). */
  tools?: ChatToolDefinition[];
  toolChoice?: ChatToolChoice;
  /** false asks for one call per turn; omitted leaves the provider default. */
  parallelToolCalls?: boolean;
}

export interface UnifiedChatResult {
  /** Provider request id (OpenRouter generation id, Groq `x_groq.id`). */
  providerRequestId: string | null;
  generationId: string | null;
  model: string;
  /** Upstream provider name when the transport routes further (OpenRouter), else the transport itself. */
  provider: string | null;
  content: string;
  finishReason: string | null;
  /** Tool calls requested by the model (Part 03); absent or empty when it answered in text. */
  toolCalls?: ChatToolCall[];
  usage: {
    /** False when the response carried no usable usage block: token counts below are then not known. */
    known: boolean;
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    cachedTokens: number;
    /** USD as reported by the provider; null when the provider reports no cost (Groq never does). */
    costUsd: number | null;
  };
  timings?: {
    queueMs: number | null;
    promptMs: number | null;
    completionMs: number | null;
    totalMs: number | null;
  };
}

/** A model as listed by a provider's discovery endpoint, normalised. */
export interface ProviderModelInfo {
  providerModelId: string;
  name: string;
  active: boolean;
  ownedBy: string | null;
  contextLength: number | null;
  maxCompletionTokens: number | null;
}

/** Verified capability metadata stored with a catalog row (`capabilities_json`). */
export interface ModelCapabilities {
  /** DOCS (documented by the provider, see `docsUrl`), ADMIN (set by an administrator) or NONE. */
  source: 'DOCS' | 'ADMIN' | 'NONE';
  verifiedAt: string | null;
  docsUrl?: string | null;
  structuredOutputs: boolean;
  jsonObject: boolean;
  tools: boolean;
  parallelTools: boolean;
  /** Provider values accepted for reasoning effort; empty means the parameter is never sent. */
  reasoningEfforts: string[];
  /** Model returns reasoning text that should be excluded from the answer (`include_reasoning: false`). */
  hideReasoning: boolean;
  vision: boolean;
  /** Vision: most images one request may carry (provider-documented); null when not documented. */
  maxImages?: number | null;
  /** Vision: largest request with images the provider accepts, in bytes; null when not documented. */
  maxImageRequestBytes?: number | null;
  /** Speech-to-text: may translate speech into English. */
  translation?: boolean;
  /** Speech-to-text: provider bills at least this many seconds per request. */
  minBilledSeconds?: number | null;
  /** Text-to-speech: documented voice ids, languages (ISO-639-1), input limit and output formats. */
  voices?: string[];
  languages?: string[];
  maxInputChars?: number | null;
  outputFormats?: string[];
  /** Unit the catalog price is in: TOKEN, AUDIO_SECOND or CHARACTER. */
  pricingUnit?: 'TOKEN' | 'AUDIO_SECOND' | 'CHARACTER';
  /** Preview models are not recommended for production by the provider. */
  preview?: boolean;
}

export const NO_CAPABILITIES: ModelCapabilities = {
  source: 'NONE',
  verifiedAt: null,
  structuredOutputs: false,
  jsonObject: false,
  tools: false,
  parallelTools: false,
  reasoningEfforts: [],
  hideReasoning: false,
  vision: false,
};

const strs = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, max)
    : [];

export function parseCapabilities(raw: string | null | undefined): ModelCapabilities {
  try {
    const v = JSON.parse(raw || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...NO_CAPABILITIES };
    const b = (x: unknown) => x === true;
    return {
      source: v.source === 'DOCS' || v.source === 'ADMIN' ? v.source : 'NONE',
      verifiedAt: typeof v.verifiedAt === 'string' ? v.verifiedAt : null,
      docsUrl: typeof v.docsUrl === 'string' ? v.docsUrl : null,
      structuredOutputs: b(v.structuredOutputs),
      jsonObject: b(v.jsonObject),
      tools: b(v.tools),
      parallelTools: b(v.parallelTools),
      reasoningEfforts: Array.isArray(v.reasoningEfforts)
        ? v.reasoningEfforts.filter((e: unknown): e is string => typeof e === 'string').slice(0, 10)
        : [],
      hideReasoning: b(v.hideReasoning),
      vision: b(v.vision),
      maxImages:
        typeof v.maxImages === 'number' && v.maxImages > 0
          ? Math.min(20, Math.floor(v.maxImages))
          : null,
      maxImageRequestBytes:
        typeof v.maxImageRequestBytes === 'number' && v.maxImageRequestBytes > 0
          ? v.maxImageRequestBytes
          : null,
      translation: b(v.translation),
      minBilledSeconds:
        typeof v.minBilledSeconds === 'number' && v.minBilledSeconds >= 0
          ? v.minBilledSeconds
          : null,
      voices: strs(v.voices, 50),
      languages: strs(v.languages, 50),
      maxInputChars:
        typeof v.maxInputChars === 'number' && v.maxInputChars > 0 ? v.maxInputChars : null,
      outputFormats: strs(v.outputFormats, 10),
      pricingUnit: ['TOKEN', 'AUDIO_SECOND', 'CHARACTER'].includes(v.pricingUnit)
        ? v.pricingUnit
        : undefined,
      preview: b(v.preview),
    };
  } catch {
    return { ...NO_CAPABILITIES };
  }
}

/** Result of a credential connectivity check. Never carries the key. */
export interface KeyCheck {
  ok: true;
  provider: AiTransportProvider;
  /** Models visible to the key, when the check lists them. */
  modelCount: number | null;
  detail: Record<string, unknown>;
}

/** Common surface every transport implements in Part 01. */
export interface AiTransport {
  readonly provider: AiTransportProvider;
  /** Operations implemented by this transport right now (not merely planned). */
  readonly capabilities: ReadonlySet<AiCapability>;
  chat(
    apiKey: string,
    req: UnifiedChatRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedChatResult>;
  listModels(apiKey: string | null, timeoutMs?: number): Promise<ProviderModelInfo[]>;
  verifyKey(apiKey: string): Promise<KeyCheck>;
}

// ---- operation contracts --------------------------------------------------------------------------------------
// Tool calling and image input (Part 03) travel through `AiTransport.chat`: `UnifiedChatRequest.tools` and image
// content parts in `messages`; transports advertise them with the TOOLS and VISION capabilities.

/** A timed piece of a transcript (seconds from the start of the audio). */
export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface UnifiedTranscriptionRequest {
  /** Provider-native model id. */
  model: string;
  audio: Buffer;
  /** Container identified from the bytes (never the declared name or MIME type). */
  format: string;
  /** ISO-639-1 hint; omitted for automatic detection. */
  language?: string;
  /** Spelling and style hints (vocabulary). */
  prompt?: string;
  user?: string;
  /** OpenRouter routing preferences; other transports ignore them. */
  routing?: ProviderPreferences;
}

export interface UnifiedTranscriptionResult {
  text: string;
  language: string | null;
  durationSeconds: number | null;
  /** Provider-supplied timestamps; empty when the provider sends none. */
  segments: TranscriptionSegment[];
  providerRequestId: string | null;
  generationId: string | null;
  usage: {
    seconds: number | null;
    costUsd: number | null;
    inputTokens: number;
    outputTokens: number;
  };
}

export interface AiTranscriptionTransport {
  readonly audioFormats: ReadonlySet<string>;
  transcribeFile(
    apiKey: string,
    req: UnifiedTranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedTranscriptionResult>;
}

/** Speech in any supported language → English text (the only target Groq documents). */
export interface AiTranslationTransport {
  readonly audioFormats: ReadonlySet<string>;
  translateAudio(
    apiKey: string,
    req: UnifiedTranscriptionRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedTranscriptionResult>;
}

export interface UnifiedSpeechRequest {
  model: string;
  input: string;
  voice: string;
  format: string;
}

export interface UnifiedSpeechResult {
  audio: Buffer;
  contentType: string;
  providerRequestId: string | null;
}

export interface AiSpeechTransport {
  synthesize(
    apiKey: string,
    req: UnifiedSpeechRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<UnifiedSpeechResult>;
}
