import type { AiModel } from '@prisma/client';
import { usdToNanos } from './ai.constants';

/** Prices from the OpenRouter catalog are decimal strings in USD per unit (token, or audio second for Whisper). */
export function price(value: string | null | undefined): number {
  const n = Number(value);
  // "-1" marks router pseudo-models whose price depends on the routed model; treat as unknown
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Rough token count used only for budget pre-checks; real counts come from the provider. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Non-Latin scripts (Devanagari and others) produce more tokens per character
  const nonLatin = (text.match(/[^\u0000-ɏ]/g) || []).length;
  const latin = text.length - nonLatin;
  return Math.ceil(latin / 3.5 + nonLatin / 1.2) + 8;
}

export function estimateTextCostNanos(
  model: Pick<AiModel, 'promptPrice' | 'completionPrice' | 'requestPrice'> | null,
  promptTokens: number,
  completionTokens: number,
): bigint {
  if (!model) return 0n;
  return usdToNanos(
    promptTokens * price(model.promptPrice) +
      completionTokens * price(model.completionPrice) +
      price(model.requestPrice),
  );
}

/** Whisper models are billed per second of audio (catalog `prompt` price). */
export function estimateAudioCostNanos(
  model: Pick<AiModel, 'promptPrice' | 'audioPrice' | 'requestPrice'> | null,
  seconds: number,
): bigint {
  if (!model) return 0n;
  const perSecond = price(model.promptPrice) || price(model.audioPrice);
  return usdToNanos(seconds * perSecond + price(model.requestPrice));
}

/** Text-to-speech billed per input character (catalog `prompt` price is USD per character for SPEECH models). */
export function estimateSpeechCostNanos(
  model: Pick<AiModel, 'promptPrice' | 'requestPrice'> | null,
  characters: number,
): bigint {
  if (!model) return 0n;
  return usdToNanos(characters * price(model.promptPrice) + price(model.requestPrice));
}

/** Conservative upper bound of audio length from its size: assumes a low 32 kbit/s bitrate. */
export function estimateAudioSeconds(bytes: number, format: string): number {
  const bytesPerSecond = format === 'wav' ? 32_000 : format === 'flac' ? 16_000 : 4_000;
  return Math.ceil(bytes / bytesPerSecond);
}

/** Price per million tokens for display. */
export function perMillion(value: string): number | null {
  const n = price(value);
  return n ? Math.round(n * 1_000_000 * 10_000) / 10_000 : null;
}
