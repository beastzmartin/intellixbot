/**
 * Small in-memory query cache for workspace data (no dependency, framework-free so it can be unit tested).
 *
 * - Keys are arrays; the first part is always the workspace id, so data from one workspace can never be
 *   read under another.
 * - Concurrent requests for the same key share one network call.
 * - Stale-while-revalidate: a stale entry is still returned while a fresh copy loads.
 * - `invalidate(prefix)` marks matching entries stale after a mutation; `clear()` drops everything
 *   (workspace switch, sign-out). Responses that land after a `clear()` are discarded.
 *
 * Errors are never cached: the next read tries again.
 */

export type QueryKey = ReadonlyArray<string | number | boolean | null | undefined>;

export interface CacheEntry<T = unknown> {
  data: T;
  /** When the data arrived (ms). */
  at: number;
  /** Set by `invalidate`: refetch on next read even if young. */
  stale: boolean;
}

type Listener = () => void;

export const DEFAULT_STALE_MS = 30_000;
/** Entries nobody has read for this long are dropped on the next sweep. */
const MAX_IDLE_MS = 10 * 60_000;
const MAX_ENTRIES = 300;

export function serializeKey(key: QueryKey): string {
  return JSON.stringify(key.map((p) => (p === undefined ? null : p)));
}

function startsWith(key: QueryKey, prefix: QueryKey): boolean {
  if (prefix.length > key.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    const a = key[i] === undefined ? null : key[i];
    const b = prefix[i] === undefined ? null : prefix[i];
    if (a !== b) return false;
  }
  return true;
}

export class QueryCache {
  private entries = new Map<string, CacheEntry & { key: QueryKey; readAt: number }>();
  private inflight = new Map<string, { promise: Promise<unknown>; generation: number }>();
  private listeners = new Map<string, Set<Listener>>();
  private generation = 0;

  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  get<T>(key: QueryKey): CacheEntry<T> | undefined {
    const hit = this.entries.get(serializeKey(key));
    if (!hit) return undefined;
    hit.readAt = this.now();
    return { data: hit.data as T, at: hit.at, stale: hit.stale };
  }

  isFresh(key: QueryKey, staleMs = DEFAULT_STALE_MS): boolean {
    const hit = this.entries.get(serializeKey(key));
    return !!hit && !hit.stale && this.now() - hit.at < staleMs;
  }

  set<T>(key: QueryKey, data: T): void {
    const id = serializeKey(key);
    const t = this.now();
    this.entries.set(id, { key: [...key], data, at: t, readAt: t, stale: false });
    this.sweep();
    this.emit(id);
  }

  /** Change cached data in place (optimistic update). Returns the previous value for rollback. */
  update<T>(key: QueryKey, fn: (current: T | undefined) => T): T | undefined {
    const prev = this.get<T>(key)?.data;
    this.set(key, fn(prev));
    return prev;
  }

  isFetching(key: QueryKey): boolean {
    return this.inflight.has(serializeKey(key));
  }

  /**
   * Return fresh cached data, or load it. Parallel callers share one request.
   * `force` skips the freshness check (pull-to-refresh, after a mutation).
   */
  fetch<T>(key: QueryKey, fetcher: () => Promise<T>, opts: { staleMs?: number; force?: boolean } = {}): Promise<T> {
    const id = serializeKey(key);
    if (!opts.force && this.isFresh(key, opts.staleMs)) {
      return Promise.resolve(this.entries.get(id)!.data as T);
    }
    const running = this.inflight.get(id);
    if (running && running.generation === this.generation) return running.promise as Promise<T>;

    const generation = this.generation;
    // Start on a microtask so a fetcher that throws synchronously still becomes a rejected promise.
    const promise: Promise<T> = Promise.resolve()
      .then(fetcher)
      .then((data) => {
        // A clear() happened while this was in flight (workspace switch / sign-out): drop the answer.
        if (generation === this.generation) this.set(key, data);
        return data;
      })
      .finally(() => {
        const cur = this.inflight.get(id);
        if (cur && cur.promise === promise) {
          this.inflight.delete(id);
          this.emit(id);
        }
      });
    this.inflight.set(id, { promise, generation });
    this.emit(id);
    return promise;
  }

  /** Mark every entry under `prefix` stale and tell its readers, so mounted views refetch. */
  invalidate(prefix: QueryKey): number {
    const hits = Array.from(this.entries).filter(([, entry]) => startsWith(entry.key, prefix));
    hits.forEach(([, entry]) => {
      entry.stale = true;
    });
    hits.forEach(([id]) => this.emit(id));
    return hits.length;
  }

  /** Drop every entry under `prefix`. */
  remove(prefix: QueryKey): void {
    Array.from(this.entries)
      .filter(([, entry]) => startsWith(entry.key, prefix))
      .forEach(([id]) => {
        this.entries.delete(id);
        this.emit(id);
      });
  }

  clear(): void {
    this.generation++;
    const ids = new Set(Array.from(this.entries.keys()).concat(Array.from(this.listeners.keys())));
    this.entries.clear();
    this.inflight.clear();
    ids.forEach((id) => this.emit(id));
  }

  subscribe(key: QueryKey, fn: Listener): () => void {
    const id = serializeKey(key);
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.listeners.delete(id);
    };
  }

  size(): number {
    return this.entries.size;
  }

  private emit(id: string): void {
    const set = this.listeners.get(id);
    if (set) Array.from(set).forEach((fn) => fn());
  }

  private sweep(): void {
    const t = this.now();
    Array.from(this.entries).forEach(([id, entry]) => {
      if (t - entry.readAt > MAX_IDLE_MS && !this.listeners.has(id)) this.entries.delete(id);
    });
    if (this.entries.size <= MAX_ENTRIES) return;
    const oldest = Array.from(this.entries)
      .filter(([id]) => !this.listeners.has(id))
      .sort((a, b) => a[1].readAt - b[1].readAt);
    oldest.slice(0, this.entries.size - MAX_ENTRIES).forEach(([id]) => this.entries.delete(id));
  }
}

/** The app-wide cache. */
export const queryCache = new QueryCache();
