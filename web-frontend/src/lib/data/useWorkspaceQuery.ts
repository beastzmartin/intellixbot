'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { DEFAULT_STALE_MS, queryCache, type QueryKey } from './query-cache';

/**
 * Cached, de-duplicated workspace reads with stale-while-revalidate.
 *
 *   const { data, isLoading, error } = useWorkspaceQuery(['projects', 'list', filters], (ws) => projectsApi.getProjects(ws, filters));
 *
 * The active workspace id is always the first key part, so a page never shows another workspace's data.
 * Revisiting a page shows the cached copy at once and refreshes it in the background.
 * After a mutation call `invalidateWorkspaceQueries(workspaceId, ['projects'])`.
 */

export interface WorkspaceQueryOptions {
  /** Default true. False while a required id is missing. */
  enabled?: boolean;
  /** How long data counts as fresh (no refetch on mount). Default 30 s. */
  staleMs?: number;
}

export interface WorkspaceQueryResult<T> {
  data: T | undefined;
  error: unknown;
  /** No data to show yet (first load for this key). */
  isLoading: boolean;
  /** A request is running (first load or background refresh). */
  isFetching: boolean;
  refetch: () => Promise<T | undefined>;
  /** Optimistically replace the cached value; returns the previous one for rollback. */
  setData: (fn: (current: T | undefined) => T) => T | undefined;
}

let listening = false;
/** Clear on workspace switch and session expiry. Sign-out calls `clearWorkspaceQueries()` directly. */
function listenForResets() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const reset = () => queryCache.clear();
  window.addEventListener('atmp:workspace-switched', reset);
  window.addEventListener('atmp:session-expired', reset);
}

export function clearWorkspaceQueries(): void {
  queryCache.clear();
}

export function invalidateWorkspaceQueries(workspaceId: string | null | undefined, prefix: QueryKey = []): void {
  if (!workspaceId) return;
  queryCache.invalidate([workspaceId, ...prefix]);
}

/** Warm the cache before navigation (hover/focus on a row or link). Errors are ignored. */
export function prefetchWorkspaceQuery<T>(
  workspaceId: string | null | undefined,
  key: QueryKey,
  fetcher: (workspaceId: string) => Promise<T>,
  staleMs = DEFAULT_STALE_MS,
): void {
  if (!workspaceId) return;
  listenForResets();
  queryCache.fetch([workspaceId, ...key], () => fetcher(workspaceId), { staleMs }).catch(() => undefined);
}

export function useWorkspaceQuery<T>(
  key: QueryKey,
  fetcher: (workspaceId: string) => Promise<T>,
  options: WorkspaceQueryOptions = {},
): WorkspaceQueryResult<T> {
  const { activeWorkspaceId } = useWorkspace();
  const enabled = (options.enabled ?? true) && !!activeWorkspaceId;
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const fullKey: QueryKey = [activeWorkspaceId ?? '', ...key];
  const id = JSON.stringify(fullKey);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const keyRef = useRef(fullKey);
  keyRef.current = fullKey;

  const [error, setError] = useState<unknown>(null);

  listenForResets();

  // Re-render whenever this key's entry or in-flight state changes. The snapshot is a cheap string so
  // useSyncExternalStore can compare it; the data itself is read from the cache below.
  const subscribe = useCallback((fn: () => void) => queryCache.subscribe(keyRef.current, fn), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const snapshot = useCallback(() => {
    const hit = queryCache.get(keyRef.current);
    return `${hit?.at ?? 0}:${hit?.stale ? 1 : 0}:${queryCache.isFetching(keyRef.current) ? 1 : 0}`;
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useSyncExternalStore(subscribe, snapshot, () => '0:0:0');

  const run = useCallback(
    async (force: boolean): Promise<T | undefined> => {
      if (!enabled || !activeWorkspaceId) return undefined;
      const ws = activeWorkspaceId;
      try {
        const data = await queryCache.fetch(keyRef.current, () => fetcherRef.current(ws), { staleMs, force });
        setError(null);
        return data;
      } catch (err) {
        setError(err);
        return undefined;
      }
    },
    [enabled, activeWorkspaceId, staleMs],
  );

  const entry = enabled ? queryCache.get<T>(fullKey) : undefined;
  const stale = entry?.stale ?? false;

  // Load on mount / key change, and again whenever the entry is invalidated or dropped by a reset.
  useEffect(() => {
    if (!enabled) return;
    if (!entry || stale || !queryCache.isFresh(keyRef.current, staleMs)) void run(false);
  }, [id, enabled, stale, entry === undefined, run, staleMs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setError(null), [id]);

  const refetch = useCallback(() => run(true), [run]);
  const setData = useCallback((fn: (current: T | undefined) => T) => queryCache.update<T>(keyRef.current, fn), []);

  return {
    data: entry?.data,
    error,
    isLoading: enabled && !entry && !error,
    isFetching: enabled && queryCache.isFetching(fullKey),
    refetch,
    setData,
  };
}
