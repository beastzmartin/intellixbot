import type { AiModel } from '@prisma/client';

/**
 * Voice Intelligence routing rules (Part 03). Pure functions and a small in-memory circuit breaker, used by
 * AiEngineService. Nothing here calls a provider.
 *
 * Processing tiers, in the order clients should prefer them:
 *  - DEVICE_STREAMING: the device or browser recogniser (Web Speech API, Android/iOS speech). True live text.
 *  - CLOUD_FILE: POST /audio/transcriptions on OpenRouter. A file endpoint: text arrives after the
 *    recording (or after each recorded chunk), never as a live stream.
 * A workspace set to DEVICE_ONLY never reaches the cloud tier; the server refuses rather than switching.
 */

export type VoiceProcessing = 'CLOUD' | 'DEVICE_ONLY';

type ChainEntry = { id: string; row: AiModel | null };

const PRICE_FIELDS = ['promptPrice', 'completionPrice', 'requestPrice', 'audioPrice'] as const;

/**
 * Free when the id carries OpenRouter's ":free" suffix, or the catalog row prices every unit at zero.
 * A model without catalog prices counts as paid: unknown cost is never treated as free.
 */
export function isFreeModel(entry: ChainEntry): boolean {
  if (entry.id.endsWith(':free')) return true;
  const row = entry.row as unknown as Record<string, unknown> | null;
  if (!row) return false;
  return PRICE_FIELDS.every((f) => {
    const n = Number(row[f] ?? '0');
    return Number.isFinite(n) && n === 0;
  });
}

/**
 * When the first model is free and paid fallback is not authorised, the chain keeps only free models, so a
 * failure of the free model never turns into a billable request. A paid first model was chosen on purpose and
 * is left as configured.
 */
export function applyPaidFallbackPolicy<T extends ChainEntry>(
  chain: T[],
  allowPaidFallback: boolean,
): T[] {
  if (allowPaidFallback || chain.length === 0 || !isFreeModel(chain[0])) return chain;
  return chain.filter(isFreeModel);
}

// ---- circuit breaker ------------------------------------------------------------------------------------------

export interface BreakerOptions {
  /** Consecutive model-level failures that open the circuit. */
  threshold: number;
  /** How long an open circuit skips the model before one trial request is let through. */
  cooldownMs: number;
}

interface BreakerState {
  failures: number;
  openedAt: number | null;
  trialInFlight: boolean;
}

/**
 * Per-model circuit breaker. Process-local by design: it only saves time and money on a model that is failing
 * right now, so losing it on restart is harmless.
 */
export class ModelCircuitBreaker {
  private readonly states = new Map<string, BreakerState>();

  constructor(private readonly opts: BreakerOptions = { threshold: 3, cooldownMs: 60_000 }) {}

  private state(id: string): BreakerState {
    let s = this.states.get(id);
    if (!s) {
      s = { failures: 0, openedAt: null, trialInFlight: false };
      this.states.set(id, s);
    }
    return s;
  }

  /** True when the model may be called now. After the cooldown exactly one trial call is allowed. */
  allow(id: string, now = Date.now()): boolean {
    const s = this.state(id);
    if (s.openedAt === null) return true;
    if (now - s.openedAt < this.opts.cooldownMs) return false;
    if (s.trialInFlight) return false;
    s.trialInFlight = true;
    return true;
  }

  success(id: string): void {
    this.states.set(id, { failures: 0, openedAt: null, trialInFlight: false });
  }

  /** Only failures that say something about the model count; bad input or a missing key does not. */
  failure(id: string, now = Date.now()): void {
    const s = this.state(id);
    s.failures += 1;
    s.trialInFlight = false;
    if (s.openedAt !== null || s.failures >= this.opts.threshold) s.openedAt = now;
  }

  /** A trial call ended with an error that says nothing about provider health: allow the next trial. */
  neutral(id: string): void {
    const s = this.states.get(id);
    if (s) s.trialInFlight = false;
  }

  isOpen(id: string, now = Date.now()): boolean {
    const s = this.states.get(id);
    return !!s && s.openedAt !== null && now - s.openedAt < this.opts.cooldownMs;
  }

  /**
   * Drops models whose circuit is open. If every model is open the chain is kept as is; `allow` then fails it
   * fast during the cooldown and lets one trial request through afterwards, so the chain recovers by itself.
   */
  filter<T extends ChainEntry>(chain: T[], now = Date.now()): T[] {
    const closed = chain.filter((c) => !this.isOpen(c.id, now));
    return closed.length ? closed : chain;
  }
}

/** Provider error codes that indicate the model or its provider is unhealthy. */
export const MODEL_HEALTH_CODES = new Set([
  'AI_PROVIDER_UNAVAILABLE',
  'AI_MODEL_UNAVAILABLE',
  'AI_TIMEOUT',
  'AI_NETWORK',
  'AI_PROVIDER_RATE_LIMITED',
]);

// ---- languages ------------------------------------------------------------------------------------------------

export interface VoiceLanguage {
  /** Value sent as `language` to POST /ai/transcribe. */
  code: string;
  label: string;
  /** BCP-47 tag for device / browser recognisers. */
  deviceTag: string | null;
  /** What is known about support; never claims more than has been verified. */
  note: string;
}

/**
 * Priority languages for IntellixBot. Whisper models accept ISO-639-1 codes ("hi", "as"); Hinglish is
 * code-switched speech and is left to automatic detection so mixed words are kept, not translated.
 * Accuracy has not been benchmarked on business recordings yet (see docs/product/VOICE_ENGINE_REPORT.md).
 */
export const VOICE_LANGUAGES: VoiceLanguage[] = [
  {
    code: 'auto',
    label: 'Detect automatically',
    deviceTag: null,
    note: 'Cloud models detect the language.',
  },
  {
    code: 'en',
    label: 'English',
    deviceTag: 'en-IN',
    note: 'Supported by every configured model.',
  },
  { code: 'hi', label: 'Hindi', deviceTag: 'hi-IN', note: 'Supported by Whisper models.' },
  {
    code: 'hinglish',
    label: 'Hinglish (mixed)',
    deviceTag: 'en-IN',
    note: 'Sent as automatic detection; spoken words are kept as said, not translated.',
  },
  {
    code: 'as',
    label: 'Assamese',
    deviceTag: 'as-IN',
    note: 'Listed by Whisper; accuracy not yet benchmarked. Browser and device support varies.',
  },
];

export interface VoiceCapabilities {
  processing: VoiceProcessing;
  /** Browser or device live dictation may be offered (platform switch). */
  device: { allowed: boolean };
  cloud: {
    allowed: boolean;
    /** Always false: OpenRouter transcription is a file endpoint. */
    streaming: false;
    models: Array<{ id: string; free: boolean }>;
    paidFallbackAllowed: boolean;
    maxAudioBytes: number;
    maxAudioSeconds: number;
    formats: readonly string[];
  };
  /** Clients prefer on-device live dictation whenever the device or browser offers it. */
  preferDeviceForLiveDictation: true;
  languages: VoiceLanguage[];
  disclosure: string | null;
}

export function buildVoiceCapabilities(input: {
  processing: VoiceProcessing;
  /** Platform switches; both default to on. */
  transcriptionEnabled?: boolean;
  deviceDictationEnabled?: boolean;
  /** Language codes the platform offers; empty or missing means all. */
  languageCodes?: string[];
  chain: ChainEntry[];
  paidFallbackAllowed: boolean;
  maxAudioBytes: number;
  maxAudioSeconds: number;
  formats: readonly string[];
}): VoiceCapabilities {
  const cloudAllowed =
    input.transcriptionEnabled !== false && input.processing === 'CLOUD' && input.chain.length > 0;
  const codes = input.languageCodes?.length ? new Set(input.languageCodes) : null;
  return {
    processing: input.processing,
    device: { allowed: input.deviceDictationEnabled !== false },
    cloud: {
      allowed: cloudAllowed,
      streaming: false,
      models: cloudAllowed ? input.chain.map((c) => ({ id: c.id, free: isFreeModel(c) })) : [],
      paidFallbackAllowed: input.paidFallbackAllowed,
      maxAudioBytes: input.maxAudioBytes,
      maxAudioSeconds: input.maxAudioSeconds,
      formats: input.formats,
    },
    preferDeviceForLiveDictation: true,
    languages: codes ? VOICE_LANGUAGES.filter((l) => codes.has(l.code)) : VOICE_LANGUAGES,
    disclosure: cloudAllowed
      ? 'Recordings sent for transcription are processed by a third-party speech model through OpenRouter. IntellixBot does not keep the recording; transcript text follows the workspace AI retention settings.'
      : null,
  };
}

// ---- concurrency gate -----------------------------------------------------------------------------------------

export class TranscriptionBusyError extends Error {
  constructor() {
    super('Too many recordings are being transcribed right now. Try again in a minute.');
  }
}

/**
 * Bounds transcriptions running at once on this instance, with a bounded wait queue (backpressure). A request
 * that finds the queue full is refused at once instead of piling up memory (each waiting request holds its
 * audio). Limits are read on every call, so settings changes apply without a restart.
 */
export class TranscriptionGate {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  get stats() {
    return { running: this.running, waiting: this.waiting.length };
  }

  /** Waits for a slot (or refuses when the queue is full) and returns the function that frees it. */
  async acquire(limits: { concurrency: number; queue: number }): Promise<() => void> {
    if (this.running >= limits.concurrency) {
      if (this.waiting.length >= limits.queue) throw new TranscriptionBusyError();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      // Hand the slot straight to the next waiter; otherwise free it
      if (next) next();
      else this.running--;
    };
  }

  async run<T>(limits: { concurrency: number; queue: number }, work: () => Promise<T>): Promise<T> {
    const release = await this.acquire(limits);
    try {
      return await work();
    } finally {
      release();
    }
  }
}
