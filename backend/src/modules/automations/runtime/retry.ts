import { RUNTIME_LIMITS } from './runtime.types';

/** Bounded exponential backoff with jitter: min(cap, base * 2^(attempt-1)) scaled by a random factor in [0.5, 1). */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const raw = Math.min(
    RUNTIME_LIMITS.backoffCapMs,
    RUNTIME_LIMITS.backoffBaseMs * 2 ** Math.max(0, attempt - 1),
  );
  return Math.round(raw * (0.5 + Math.min(Math.max(random(), 0), 0.999) * 0.5));
}
