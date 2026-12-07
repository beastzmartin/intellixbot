import { createHash } from 'crypto';

/**
 * A UUID-shaped id derived from a name. Producers that may raise the same fact more than once (sweeps, retries,
 * several workers) use it as the outbox event id, so consumers that deduplicate by event id see the fact once.
 */
export function deterministicUuid(name: string): string {
  const h = createHash('sha256').update(name).digest('hex');
  const variant = ((parseInt(h[16], 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
