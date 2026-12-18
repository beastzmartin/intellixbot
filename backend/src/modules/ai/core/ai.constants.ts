/**
 * Intellix AI Engine constants and configuration shapes.
 *
 * Model ids below are only the *preferred defaults*. Whether a model is available, and what it costs, is always
 * read from the live OpenRouter catalog (see AiCatalogService); nothing here is a price.
 */

import type { AiRoutingStrategy, AiTransportProvider } from './ai-provider';

/** SPEECH: text-to-speech models (never chosen for TEXT or TRANSCRIPTION features). */
export type AiModelKind = 'TEXT' | 'TRANSCRIPTION' | 'SPEECH';
export type AiOperation =
  | 'GENERATE'
  | 'REWRITE'
  | 'SUMMARIZE'
  | 'TRANSLATE'
  | 'EXTRACT'
  | 'TRANSCRIBE'
  | 'SYNTHESIZE'
  | 'TEST';
export type AiKeySource = 'PLATFORM' | 'WORKSPACE';

/** Built-in features. Other modules use their own feature keys (for example `tasks.ai_create`). */
export const BUILTIN_FEATURES = {
  'text.generate': { operation: 'GENERATE', kind: 'TEXT' },
  'text.rewrite': { operation: 'REWRITE', kind: 'TEXT' },
  'text.summarize': { operation: 'SUMMARIZE', kind: 'TEXT' },
  'text.translate': { operation: 'TRANSLATE', kind: 'TEXT' },
  'text.extract': { operation: 'EXTRACT', kind: 'TEXT' },
  'audio.transcribe': { operation: 'TRANSCRIBE', kind: 'TRANSCRIPTION' },
  'audio.translate': { operation: 'TRANSLATE', kind: 'TRANSCRIPTION' },
  'audio.synthesize': { operation: 'SYNTHESIZE', kind: 'SPEECH' },
} as const;

export const FEATURE_KEY_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,3}$/;
/** A feature rule names one feature (`ideas.ai_voice`) or a whole group (`ideas` covers `ideas.*`). */
export const FEATURE_RULE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$/;

/** Feature groups people can switch off or limit on their own; keys are rules for `disabledFeatures`. */
export const AI_FEATURE_GROUPS: Record<
  string,
  { label: string; features: Record<string, string> }
> = {
  tasks: {
    label: 'AI Task Creator',
    features: {
      'tasks.ai_draft': 'Draft tasks',
      'tasks.ai_voice': 'Voice notes for tasks',
      'tasks.ai_comment_transcribe': 'Voice comment transcription',
      'tasks.ai_assist.improve': 'Description improvement',
      'tasks.ai_assist.breakdown': 'Subtasks and checklists',
      'tasks.ai_proof_summary': 'Advisory summaries of completion evidence for reviewers',
    },
  },
  ideas: {
    label: 'AI Ideas',
    features: {
      'ideas.ai_structure': 'Structure rough thoughts into ideas',
      'ideas.ai_voice': 'Voice notes for ideas',
      'ideas.ai_assist': 'Improve, expand, summarise, alternatives, feasibility, action plan',
      'ideas.ai_discussion': 'Discussion summaries',
      'ideas.ai_similar': 'Similar ideas',
      'ideas.ai_proposal': 'Project proposals',
    },
  },
  assistant: {
    label: 'WhatsApp assistant',
    features: {
      'assistant.whatsapp_intent': 'Tell whether a WhatsApp message is a task, an idea or neither',
      'assistant.whatsapp_voice_reply': 'Spoken replies to WhatsApp messages (opt-in)',
      'assistant.ask': 'Answer questions about your own work with read-only lookups',
    },
  },
  reports: {
    label: 'AI Reports',
    features: {
      'reports.ai_builder': 'Report builder from a request',
      'reports.ai_voice': 'Voice requests for reports',
      'reports.ai_summary': 'Quick summaries',
      'reports.ai_analysis': 'Detailed analysis',
    },
  },
  hrms: {
    label: 'HRMS AI Assistants (Human Review Required)',
    features: {
      'hrms.ai_jd': 'Draft job descriptions & interview criteria',
      'hrms.ai_resume_summary': 'Summarize candidate profile facts',
      'hrms.ai_review_draft': 'Polish developmental review feedback',
      'hrms.ai_expense_extract': 'Read receipts into expense claim drafts',
    },
  },
};

/**
 * Switches that cut across groups. A rule may name a set (`voice`, `insights`) as well as a group or a feature:
 * `voice` covers every speech-to-text feature, `insights` the analysis features of AI Reports.
 */
export const AI_FEATURE_SETS: Record<
  string,
  { label: string; kind: AiModelKind; matches: (feature: string) => boolean }
> = {
  voice: {
    label: 'Voice transcription',
    kind: 'TRANSCRIPTION',
    // Any speech-to-text feature, including voice comment transcription (tasks.ai_comment_transcribe).
    matches: (f) =>
      (f.startsWith('audio.') && f !== 'audio.synthesize') ||
      /(^|[._])voice$/.test(f) ||
      /_transcribe$/.test(f),
  },
  insights: {
    label: 'AI Business Insights',
    kind: 'TEXT',
    matches: (f) => f === 'reports.ai_summary' || f === 'reports.ai_analysis',
  },
};

export function featureMatches(rule: string, feature: string): boolean {
  if (feature === rule) return true;
  const set = Object.prototype.hasOwnProperty.call(AI_FEATURE_SETS, rule)
    ? AI_FEATURE_SETS[rule]
    : null;
  if (set) return set.matches(feature);
  return feature.startsWith(`${rule}.`);
}

/** Every feature key that a set covers, from the catalogue. */
export function featureSetMembers(set: string): string[] {
  const s = AI_FEATURE_SETS[set];
  if (!s) return [];
  return Object.values(AI_FEATURE_GROUPS)
    .flatMap((g) => Object.keys(g.features))
    .filter((f) => s.matches(f));
}

/** Speech-to-text features: `audio.*` and every `*_voice` feature. */
export function featureKind(feature: string): AiModelKind {
  if (feature === 'audio.synthesize' || /_voice_reply$/.test(feature)) return 'SPEECH';
  return feature.startsWith('audio.') || /(^|[._])voice$/.test(feature) ? 'TRANSCRIPTION' : 'TEXT';
}
/**
 * Catalog model ids: OpenRouter's "vendor/model[:variant]", or a Groq model namespaced as "groq:<groq model id>"
 * (Groq ids may or may not contain a vendor segment, e.g. "groq:llama-3.3-70b-versatile",
 * "groq:openai/gpt-oss-120b").
 */
export const MODEL_ID_PATTERN =
  /^(?:[a-z0-9][a-z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._:-]*|groq:[a-zA-Z0-9][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._:-]*)?)$/;

export const PREFERRED_TEXT_MODEL = 'openai/gpt-oss-20b';
export const PREFERRED_TEXT_FALLBACKS = ['google/gemini-2.5-flash-lite', 'openai/gpt-4.1-nano'];
export const PREFERRED_STT_MODEL = 'openai/whisper-large-v3-turbo';
export const PREFERRED_STT_FALLBACKS = ['openai/whisper-large-v3'];

/** Audio formats accepted by OpenRouter's transcription endpoint. */
export const AUDIO_FORMATS = ['wav', 'mp3', 'flac', 'm4a', 'ogg', 'webm', 'aac'] as const;
export type AudioFormat = (typeof AUDIO_FORMATS)[number];

export interface FeatureModelChoice {
  model: string;
  fallbacks?: string[];
}

export interface ProviderRouting {
  /** Provider slugs to try first, in order. */
  order: string[];
  /** Provider slugs never to use. */
  ignore: string[];
  /** Let OpenRouter try other providers of the same model. */
  allowFallbacks: boolean;
  /** "deny" keeps prompts away from providers that store or train on data. */
  dataCollection: 'allow' | 'deny';
  /** Rank providers by price, throughput or latency; null keeps OpenRouter's default balancing. */
  sort: 'price' | 'throughput' | 'latency' | null;
}

export interface AiPlatformConfig {
  enabled: boolean;
  defaultTextModel: string;
  textFallbackModels: string[];
  defaultTranscriptionModel: string;
  transcriptionFallbackModels: string[];
  /**
   * When the first transcription model is free, may a failure fall back to a paid model? Off keeps free-model
   * failures from turning into billable requests.
   */
  transcriptionPaidFallback: boolean;
  /** Cloud speech-to-text for every workspace; off refuses every transcription request. */
  transcriptionEnabled: boolean;
  /** Clients may offer browser / device live dictation. */
  deviceDictationEnabled: boolean;
  /** Voice language codes offered to people (subset of VOICE_LANGUAGES). */
  voiceLanguages: string[];
  /** Transcriptions running at once per server instance. */
  maxConcurrentTranscriptions: number;
  /** Transcriptions allowed to wait for a slot; beyond this requests are refused as busy. */
  transcriptionQueueLimit: number;
  /** Empty list: every available model of the right kind may be chosen by workspaces. */
  allowedTextModels: string[];
  allowedTranscriptionModels: string[];
  featureModels: Record<string, FeatureModelChoice>;
  provider: ProviderRouting;
  requestTimeoutMs: number;
  transcriptionTimeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  maxOutputTokens: number;
  maxInputChars: number;
  cacheTtlSeconds: number;
  perUserPerMinute: number;
  perWorkspacePerMinute: number;
  /** USD per workspace per calendar month (UTC) when the workspace sets none; null means unlimited. */
  defaultWorkspaceMonthlyBudgetUsd: number | null;
  /** USD per calendar month across every request made with the platform key; null means unlimited. */
  platformMonthlyBudgetUsd: number | null;
  maxAudioBytes: number;
  maxAudioSeconds: number;
  allowWorkspaceKeys: boolean;
  /** Empty list: every plan may use AI. */
  allowedPlanCodes: string[];
  catalogRefreshHours: number;
  /** Feature rules switched off for every workspace. */
  disabledFeatures: string[];
  /** Requests per member per UTC day for a feature rule, in every workspace. */
  featureDailyLimits: Record<string, number>;
  /**
   * Multi-provider routing. AUTO keeps the configured model chain whatever its providers; OPENROUTER or GROQ keeps
   * only that provider's models. A per-feature route may override it.
   */
  routingStrategy: AiRoutingStrategy;
  /** Transport providers switched on. A switched-off provider's models are never called. */
  providers: Record<AiTransportProvider, { enabled: boolean }>;
  /** May a failure on one provider move to a model of another provider? */
  crossProviderFallback: boolean;
  /** When the first text model is free, may a failure fall back to a paid model? */
  textPaidFallback: boolean;
  /** Workspaces may choose a provider preference (only among what the platform allows). */
  allowWorkspaceProviderChoice: boolean;
  /** Text-to-speech for every workspace; off until an administrator picks a model. */
  speechEnabled: boolean;
  defaultSpeechModel: string | null;
  defaultSpeechVoice: string | null;
  /** Server-owned read-only tools may be offered to models (Part 03); off refuses every tool-using request. */
  toolsEnabled: boolean;
  /** Image input to vision models (Part 03); off refuses every request that carries an image. */
  visionEnabled: boolean;
  /** Tried after a feature's own models for requests with images; must be a verified vision model. */
  defaultVisionModel: string | null;
  /** Most images one request may carry (a model's documented limit can lower it further). */
  maxImagesPerRequest: number;
  /** Largest image accepted, in bytes. */
  maxImageBytes: number;
  /** Total time one tool-using request may take, tool executions and provider calls included. */
  agentDeadlineMs: number;
  /** Most tool rounds one agent request may perform (1–3). */
  maxToolHops: number;
}

export interface AiWorkspaceConfig {
  enabled: boolean;
  /** null: the platform default applies. */
  monthlyBudgetUsd: number | null;
  /** null: no daily cap per member. */
  perUserDailyRequests: number | null;
  textModel: string | null;
  transcriptionModel: string | null;
  featureModels: Record<string, FeatureModelChoice>;
  cacheEnabled: boolean;
  /** Only ever use the workspace's own OpenRouter key. */
  requireOwnKey: boolean;
  /** Stricter data policy for this workspace; null keeps the platform setting. */
  dataCollection: 'allow' | 'deny' | null;
  /**
   * CLOUD: recordings may be sent to the configured speech-to-text models. DEVICE_ONLY: only on-device or
   * browser recognition; the server refuses cloud transcription instead of switching to it.
   */
  voiceProcessing: 'CLOUD' | 'DEVICE_ONLY';
  /** Feature rules switched off in this workspace. */
  disabledFeatures: string[];
  /** Requests per member per UTC day for a feature rule; the lower of this and the platform limit applies. */
  featureDailyLimits: Record<string, number>;
  /** Provider preference; applied only when the platform allows workspace provider choice. */
  providerPreference: AiRoutingStrategy;
}

export const DEFAULT_PLATFORM_CONFIG: AiPlatformConfig = {
  enabled: true,
  defaultTextModel: PREFERRED_TEXT_MODEL,
  textFallbackModels: [...PREFERRED_TEXT_FALLBACKS],
  defaultTranscriptionModel: PREFERRED_STT_MODEL,
  transcriptionFallbackModels: [...PREFERRED_STT_FALLBACKS],
  transcriptionPaidFallback: true,
  transcriptionEnabled: true,
  deviceDictationEnabled: true,
  voiceLanguages: ['auto', 'en', 'hi', 'hinglish', 'as'],
  maxConcurrentTranscriptions: 4,
  transcriptionQueueLimit: 16,
  allowedTextModels: [],
  allowedTranscriptionModels: [],
  featureModels: {},
  provider: { order: [], ignore: [], allowFallbacks: true, dataCollection: 'allow', sort: null },
  requestTimeoutMs: 45_000,
  transcriptionTimeoutMs: 120_000,
  maxRetries: 2,
  retryBaseDelayMs: 600,
  maxOutputTokens: 2048,
  maxInputChars: 60_000,
  cacheTtlSeconds: 86_400,
  perUserPerMinute: 20,
  perWorkspacePerMinute: 120,
  defaultWorkspaceMonthlyBudgetUsd: 5,
  platformMonthlyBudgetUsd: null,
  maxAudioBytes: 25 * 1024 * 1024,
  maxAudioSeconds: 900,
  allowWorkspaceKeys: true,
  allowedPlanCodes: [],
  catalogRefreshHours: 6,
  disabledFeatures: [],
  featureDailyLimits: {},
  routingStrategy: 'AUTO',
  // Groq stays off until an administrator configures a key and switches it on
  providers: { OPENROUTER: { enabled: true }, GROQ: { enabled: false } },
  crossProviderFallback: false,
  textPaidFallback: true,
  allowWorkspaceProviderChoice: false,
  speechEnabled: false,
  defaultSpeechModel: null,
  defaultSpeechVoice: null,
  toolsEnabled: false,
  visionEnabled: false,
  defaultVisionModel: null,
  maxImagesPerRequest: 3,
  maxImageBytes: 8 * 1024 * 1024,
  agentDeadlineMs: 45_000,
  maxToolHops: 3,
};

export const DEFAULT_WORKSPACE_CONFIG: AiWorkspaceConfig = {
  enabled: true,
  monthlyBudgetUsd: null,
  perUserDailyRequests: null,
  textModel: null,
  transcriptionModel: null,
  featureModels: {},
  cacheEnabled: true,
  requireOwnKey: false,
  dataCollection: null,
  voiceProcessing: 'CLOUD',
  disabledFeatures: [],
  featureDailyLimits: {},
  providerPreference: 'AUTO',
};

export const NANOS_PER_USD = 1_000_000_000;

export function usdToNanos(usd: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0) return 0n;
  return BigInt(Math.round(usd * NANOS_PER_USD));
}

export function nanosToUsd(nanos: bigint | number | null | undefined): number {
  if (nanos === null || nanos === undefined) return 0;
  return Number(nanos) / NANOS_PER_USD;
}

export function monthStartUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function dayStartUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
