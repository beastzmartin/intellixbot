import type { AiModelKind } from '../core/ai.constants';
import type { ModelCapabilities } from '../core/ai-provider';

/**
 * Capability metadata Groq documents per model, verified on 2026-12-16 against
 *   https://console.groq.com/docs/structured-outputs, /docs/reasoning, /docs/tool-use, /docs/vision and
 *   /docs/models. Groq documents that structured outputs are not supported together with tool use.
 *
 * This table is NOT an availability list: a model is usable only while Groq's GET /models lists it as active.
 * It only supplies capabilities the discovery endpoint does not publish. Administrators can override any row
 * (capabilities_json source ADMIN), and sync never overwrites an ADMIN row. Unlisted models get no optional
 * capability beyond plain chat with JSON object mode, which Groq documents for all chat models.
 * Prices are deliberately absent: Groq's API does not publish them, so they start UNKNOWN.
 */
export const GROQ_DOCS_VERIFIED_AT = '2026-12-16';
const DOCS = 'https://console.groq.com/docs/models';

type Hint = Partial<Omit<ModelCapabilities, 'source' | 'verifiedAt'>> & {
  kind?: AiModelKind | 'SPEECH' | 'MODERATION';
};

const HINTS: Record<string, Hint> = {
  'openai/gpt-oss-20b': {
    structuredOutputs: true,
    tools: true,
    parallelTools: false,
    reasoningEfforts: ['low', 'medium', 'high'],
  },
  'openai/gpt-oss-120b': {
    structuredOutputs: true,
    tools: true,
    parallelTools: false,
    reasoningEfforts: ['low', 'medium', 'high'],
  },
  'openai/gpt-oss-safeguard-20b': {
    tools: true,
    parallelTools: false,
    reasoningEfforts: ['low', 'medium', 'high'],
  },
  // Vision (https://console.groq.com/docs/vision, read 2026-12-16): qwen3.8-27b takes up to 3 images and a
  // request of at most 20 MB; muse-spark-open up to 5 images (no byte limit published, the platform cap applies).
  'qwen/qwen3.8-27b': {
    structuredOutputs: true,
    tools: true,
    parallelTools: true,
    reasoningEfforts: ['none', 'low', 'medium', 'high'],
    hideReasoning: true,
    vision: true,
    maxImages: 3,
    maxImageRequestBytes: 20 * 1024 * 1024,
  },
  'meta-models/muse-spark-open': {
    structuredOutputs: true,
    tools: true,
    parallelTools: true,
    reasoningEfforts: ['low', 'medium', 'high'],
    hideReasoning: true,
    vision: true,
    maxImages: 5,
    preview: true,
  },
  'minimaxai/minimax-m2.7': { tools: true, parallelTools: true, hideReasoning: true },
  'llama-3.3-70b-versatile': { tools: true, parallelTools: true },
  'llama-3.1-8b-instant': { tools: true, parallelTools: true },
  // Speech (https://console.groq.com/docs/speech-to-text, /docs/text-to-speech/orpheus, read 2026-12-16).
  // Groq's model table marks translation only for whisper-large-v3; turbo is transcription only.
  'whisper-large-v3': {
    kind: 'TRANSCRIPTION',
    translation: true,
    minBilledSeconds: 10,
    pricingUnit: 'AUDIO_SECOND',
  },
  'whisper-large-v3-turbo': {
    kind: 'TRANSCRIPTION',
    translation: false,
    minBilledSeconds: 10,
    pricingUnit: 'AUDIO_SECOND',
  },
  // Text-to-speech: preview models, English or Saudi Arabic only, 200 characters per request, WAV output.
  // No Groq TTS model documents Hindi, Hinglish, Assamese or Bengali.
  'canopylabs/orpheus-v1-english': {
    kind: 'SPEECH',
    voices: ['autumn', 'diana', 'hannah', 'austin', 'daniel', 'troy'],
    languages: ['en'],
    maxInputChars: 200,
    outputFormats: ['wav'],
    pricingUnit: 'CHARACTER',
    preview: true,
  },
  'canopylabs/orpheus-arabic-saudi': {
    kind: 'SPEECH',
    voices: ['abdullah', 'fahad', 'sultan', 'lulwa', 'noura', 'aisha'],
    languages: ['ar'],
    maxInputChars: 200,
    outputFormats: ['wav'],
    pricingUnit: 'CHARACTER',
    preview: true,
  },
};

/** Kind of a Groq model from its documented role or its id. */
export function groqModelKind(id: string): AiModelKind | 'SPEECH' | 'MODERATION' {
  if (HINTS[id]?.kind) return HINTS[id].kind!;
  if (/whisper/i.test(id)) return 'TRANSCRIPTION';
  if (/orpheus|tts|playai/i.test(id)) return 'SPEECH';
  if (/guard/i.test(id) && !/safeguard/i.test(id)) return 'MODERATION';
  return 'TEXT';
}

export function groqDocumentedCapabilities(id: string): ModelCapabilities {
  const h = HINTS[id] || {};
  const kind = groqModelKind(id);
  return {
    source: HINTS[id] ? 'DOCS' : 'NONE',
    verifiedAt: HINTS[id] ? GROQ_DOCS_VERIFIED_AT : null,
    docsUrl: HINTS[id] ? DOCS : null,
    structuredOutputs: Boolean(h.structuredOutputs),
    // JSON object mode is documented for chat models
    jsonObject: kind === 'TEXT',
    tools: Boolean(h.tools),
    parallelTools: Boolean(h.parallelTools),
    reasoningEfforts: h.reasoningEfforts || [],
    hideReasoning: Boolean(h.hideReasoning),
    vision: Boolean(h.vision),
    maxImages: h.maxImages ?? null,
    maxImageRequestBytes: h.maxImageRequestBytes ?? null,
    translation: Boolean(h.translation),
    minBilledSeconds: h.minBilledSeconds ?? null,
    voices: h.voices || [],
    languages: h.languages || [],
    maxInputChars: h.maxInputChars ?? null,
    outputFormats: h.outputFormats || [],
    pricingUnit:
      h.pricingUnit ??
      (kind === 'TEXT'
        ? 'TOKEN'
        : kind === 'SPEECH'
          ? 'CHARACTER'
          : kind === 'TRANSCRIPTION'
            ? 'AUDIO_SECOND'
            : undefined),
    preview: Boolean(h.preview),
  };
}

/** The `supported_parameters` list the engine reads, derived from capabilities. */
export function supportedParametersFor(c: ModelCapabilities): string[] {
  const p = ['max_completion_tokens', 'temperature'];
  if (c.jsonObject) p.push('response_format');
  if (c.structuredOutputs) p.push('structured_outputs');
  if (c.tools) p.push('tools');
  if (c.reasoningEfforts.length) p.push('reasoning');
  return p;
}
