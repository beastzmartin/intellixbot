import { createHash } from 'crypto';

/**
 * Deterministic randomness for the demo generator. The same seed and key always give the same values,
 * so a second run finds the first run's rows (idempotency) and two machines produce identical data.
 */

/** A UUID (v4 layout) derived from the seed and a stable key. */
export function demoId(seed: string, key: string): string {
  const h = createHash('sha256').update(`intellix-demo:${seed}:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 32-bit hash of a string, used to seed independent random streams. */
export function hash32(text: string): number {
  const h = createHash('sha256').update(text).digest();
  return h.readUInt32LE(0);
}

/** Mulberry32: small, fast and good enough for synthetic data. */
export class Rng {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'number' ? seed >>> 0 : hash32(seed);
  }

  /** A new independent stream, so adding data in one area never shifts another area's values. */
  fork(key: string): Rng {
    return new Rng(`${this.state}:${key}`);
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(list: readonly T[]): T {
    if (!list.length) throw new Error('Cannot pick from an empty list.');
    return list[Math.floor(this.next() * list.length)];
  }

  /** Picks by weight; weights need not sum to 1. */
  weighted<T>(entries: ReadonlyArray<readonly [T, number]>): T {
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let r = this.next() * total;
    for (const [v, w] of entries) {
      r -= w;
      if (r <= 0) return v;
    }
    return entries[entries.length - 1][0];
  }

  shuffle<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  sample<T>(list: readonly T[], n: number): T[] {
    return this.shuffle(list).slice(0, Math.max(0, Math.min(n, list.length)));
  }

  /** Roughly normal, clamped (sum of three uniforms). */
  around(mean: number, spread: number, min = -Infinity, max = Infinity): number {
    const v = mean + ((this.next() + this.next() + this.next()) / 3 - 0.5) * 2 * spread;
    return Math.min(max, Math.max(min, v));
  }
}
