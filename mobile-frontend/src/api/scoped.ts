/**
 * Scoped requests and queries.
 *
 * Conventions every tenant feature (Part 4 tasks included) follows:
 *  - Reads go through `scopedRead`: it refuses to start for a scope that is no
 *    longer current, aborts when the scope changes, and returns `null` for a
 *    response that arrives after the scope moved on (the caller drops it).
 *  - Writes go through `scopedWrite`: once sent, a write is never aborted by a
 *    scope change — it belongs to the scope it was sent in — and its result is
 *    reported back with `stillCurrent` so the UI updates only if it is still there.
 *  - Query keys always start with [accountId, workspaceId, organizationId] and
 *    the cache is emptied on every scope change, so a new scope (or the same
 *    workspace with changed grants) never sees an earlier scope's rows.
 *  - Scope is carried only in the path, exactly as the contract declares.
 *    No tenant headers are sent.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import type {ZodType, ZodTypeDef} from 'zod';

import {workspaceContext} from '../features/workspaces';
import type {ConfirmedScope} from '../features/workspaces/types';
import {sessionManager} from '../session';

import type {ApiError, ApiResult, RequestOptions} from './client';
import {parseResult} from './parse';
import {isOrdinaryForbidden} from './problem-details';

// ------------------------------------------------------------------ requests

function linkedSignal(signals: ReadonlyArray<AbortSignal | undefined>): AbortSignal {
  const controller = new AbortController();
  for (const s of signals) {
    if (s == null) {
      continue;
    }
    if (s.aborted) {
      controller.abort();
      break;
    }
    s.addEventListener('abort', () => controller.abort(), {once: true});
  }
  return controller.signal;
}

let lastRevalidateAt = 0;

/** An ordinary 403 on a scoped read may mean membership or grants changed. */
function maybeRevalidate(error: ApiError): void {
  if (!isOrdinaryForbidden(error.problem)) {
    return;
  }
  const now = Date.now();
  if (now - lastRevalidateAt < 10_000) {
    return;
  }
  lastRevalidateAt = now;
  void workspaceContext.revalidate();
}

export async function scopedRead<T>(
  scope: ConfirmedScope,
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  options: {signal?: AbortSignal | undefined; query?: Record<string, string | number | undefined>} = {},
): Promise<ApiResult<T> | null> {
  if (!workspaceContext.isCurrent(scope.epoch)) {
    return null;
  }
  const qs = options.query
    ? Object.entries(options.query)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&')
    : '';
  const requestOptions: RequestOptions = {
    method: 'GET',
    signal: linkedSignal([options.signal, workspaceContext.scopeSignal()]),
  };
  const raw = await sessionManager.performProtectedRequest<unknown>(qs ? `${path}?${qs}` : path, requestOptions);
  if (!workspaceContext.isCurrent(scope.epoch) || raw.ok === false && raw.isCancelled) {
    return null;
  }
  const result = parseResult(raw, schema);
  if (!result.ok) {
    maybeRevalidate(result);
  }
  return result;
}

export interface ScopedWriteResult<T> {
  result: ApiResult<T>;
  /** False when the person has since moved to another scope; do not update that UI. */
  stillCurrent: boolean;
}

export async function scopedWrite<T>(
  scope: ConfirmedScope,
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  options: Pick<RequestOptions, 'method' | 'body' | 'idempotencyKey' | 'timeout'> & {
    /**
     * Only for writes the person can cancel explicitly (file uploads, repo unit 10).
     * A scope change never aborts a write; only this caller-owned signal does.
     */
    userCancelSignal?: AbortSignal | undefined;
  },
): Promise<ScopedWriteResult<T>> {
  const raw = await sessionManager.performProtectedRequest<unknown>(path, {
    method: options.method ?? 'POST',
    body: options.body,
    idempotencyKey: options.idempotencyKey,
    timeout: options.timeout,
    signal: options.userCancelSignal,
  });
  return {result: parseResult(raw, schema), stillCurrent: workspaceContext.isCurrent(scope.epoch)};
}

// ------------------------------------------------------------------ cache

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, {data: unknown; at: number}>();

workspaceContext.onScopeChange(() => cache.clear());
sessionManager.subscribeToSessionChanges(state => {
  if (state.status === 'signed-out' || state.status === 'locked') {
    cache.clear();
  }
});

export function scopedKey(scope: ConfirmedScope, parts: ReadonlyArray<string | number | null>): string {
  return JSON.stringify([scope.accountId, scope.workspaceId, scope.organizationId, ...parts]);
}

export function invalidateScoped(prefix: ReadonlyArray<string | number | null>, scope: ConfirmedScope): void {
  const head = scopedKey(scope, prefix).slice(0, -1);
  for (const key of [...cache.keys()]) {
    if (key.startsWith(head)) {
      cache.delete(key);
    }
  }
}

const prefetching = new Set<string>();

/**
 * Warm the cache before a screen opens (row `onPressIn`). Skips fresh entries and duplicate calls,
 * stores only successful answers for a scope that is still current, and ignores errors: the screen's
 * own query reports them. Returns when done (tests); callers normally don't await it.
 */
export async function prefetchScoped<T>(
  scope: ConfirmedScope,
  keyParts: ReadonlyArray<string | number | null>,
  load: (signal: AbortSignal) => Promise<ApiResult<T> | null>,
): Promise<void> {
  const key = scopedKey(scope, keyParts);
  const hit = cache.get(key);
  if ((hit != null && Date.now() - hit.at < CACHE_TTL_MS) || prefetching.has(key) || !workspaceContext.isCurrent(scope.epoch)) {
    return;
  }
  prefetching.add(key);
  const controller = new AbortController();
  try {
    const result = await load(controller.signal);
    if (result != null && result.ok && workspaceContext.isCurrent(scope.epoch)) {
      cache.set(key, {data: result.data, at: Date.now()});
    }
  } catch {
    // Prefetch is best effort.
  } finally {
    prefetching.delete(key);
  }
}

/** Test seam. */
export function __seedCacheForTests(key: string, data: unknown, at: number): void {
  cache.set(key, {data, at});
}

/** Test seam. */
export function __cacheSizeForTests(): number {
  return cache.size;
}

// ------------------------------------------------------------------ hooks

export type QueryStatus = 'disabled' | 'loading' | 'ready' | 'denied' | 'offline' | 'error';

export interface QueryState<T> {
  status: QueryStatus;
  data: T | null;
  error: string | null;
  refreshing: boolean;
  refresh: () => void;
}

export function describeError(error: ApiError): {status: QueryStatus; message: string} {
  if (error.isNetworkError) {
    return {status: 'offline', message: 'You are offline.'};
  }
  if (error.status === 403 || error.status === 404) {
    return {status: 'denied', message: error.problem.detail ?? 'You do not have access to this.'};
  }
  return {status: 'error', message: error.problem.detail ?? 'Something went wrong.'};
}

export function useScopedQuery<T>(args: {
  scope: ConfirmedScope;
  key: ReadonlyArray<string | number | null>;
  enabled: boolean;
  load: (signal: AbortSignal) => Promise<ApiResult<T> | null>;
}): QueryState<T> {
  const {scope, enabled} = args;
  const key = scopedKey(scope, args.key);
  const loadRef = useRef(args.load);
  loadRef.current = args.load;
  const [state, setState] = useState<Omit<QueryState<T>, 'refresh'>>(() => {
    const hit = cache.get(key);
    return {
      status: enabled ? (hit ? 'ready' : 'loading') : 'disabled',
      data: (hit?.data as T | undefined) ?? null,
      error: null,
      refreshing: false,
    };
  });
  const tokenRef = useRef(0);

  const run = useCallback(
    (mode: 'initial' | 'refresh') => {
      if (!enabled) {
        setState({status: 'disabled', data: null, error: null, refreshing: false});
        return () => undefined;
      }
      const token = ++tokenRef.current;
      const controller = new AbortController();
      const hit = cache.get(key);
      if (mode === 'initial' && hit != null && Date.now() - hit.at < CACHE_TTL_MS) {
        setState({status: 'ready', data: hit.data as T, error: null, refreshing: false});
        return () => controller.abort();
      }
      if (mode === 'initial' && hit != null) {
        // Stale-while-revalidate: show the older copy at once and refresh it behind the scenes.
        // The cache only ever holds this scope's rows (it is emptied on every scope change), and a
        // denied/failed refresh below still replaces the copy, so revoked access never keeps showing data.
        setState({status: 'ready', data: hit.data as T, error: null, refreshing: true});
      } else {
        setState(prev =>
          mode === 'refresh' && prev.data != null
            ? {...prev, refreshing: true, error: null}
            : {status: 'loading', data: null, error: null, refreshing: false},
        );
      }
      void loadRef.current(controller.signal).then(result => {
        if (token !== tokenRef.current || result == null) {
          return; // superseded, unmounted, or from an earlier scope
        }
        if (result.ok) {
          cache.set(key, {data: result.data, at: Date.now()});
          setState({status: 'ready', data: result.data, error: null, refreshing: false});
        } else {
          const {status, message} = describeError(result);
          setState(prev =>
            status === 'offline' && prev.data != null
              ? {...prev, refreshing: false, error: message}
              : {status, data: null, error: message, refreshing: false},
          );
        }
      });
      return () => controller.abort();
    },
    [enabled, key],
  );

  useEffect(() => {
    const cancel = run('initial');
    return () => {
      tokenRef.current += 1;
      cancel();
    };
  }, [run]);

  const refresh = useCallback(() => {
    run('refresh');
  }, [run]);

  return {...state, refresh};
}

export interface PagedState<T> {
  status: QueryStatus;
  items: ReadonlyArray<T>;
  total: number | null;
  error: string | null;
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
}

/**
 * Page-number / offset lists. A key change (scope, search, filter) resets the
 * list and makes every in-flight page from the old key a no-op.
 */
export function useScopedPagedList<T>(args: {
  scope: ConfirmedScope;
  key: ReadonlyArray<string | number | null>;
  enabled: boolean;
  pageSize: number;
  loadPage: (pageIndex: number, signal: AbortSignal) => Promise<ApiResult<{items: T[]; total: number}> | null>;
}): PagedState<T> {
  const {scope, enabled, pageSize} = args;
  const key = scopedKey(scope, args.key);
  const loadRef = useRef(args.loadPage);
  loadRef.current = args.loadPage;
  const tokenRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const [state, setState] = useState({
    status: (enabled ? 'loading' : 'disabled') as QueryStatus,
    items: [] as T[],
    total: null as number | null,
    pages: 0,
    error: null as string | null,
    refreshing: false,
    loadingMore: false,
  });

  const fetchPage = useCallback(
    (pageIndex: number, mode: 'reset' | 'refresh' | 'more') => {
      if (!enabled) {
        setState(s => ({...s, status: 'disabled', items: [], total: null, pages: 0}));
        return;
      }
      if (mode !== 'more') {
        tokenRef.current += 1;
        controllerRef.current?.abort();
      }
      const token = tokenRef.current;
      const controller = new AbortController();
      if (mode !== 'more') {
        controllerRef.current = controller;
      }
      setState(s =>
        mode === 'reset'
          ? {status: 'loading', items: [], total: null, pages: 0, error: null, refreshing: false, loadingMore: false}
          : mode === 'refresh'
            ? {...s, refreshing: true, error: null}
            : {...s, loadingMore: true, error: null},
      );
      void loadRef.current(pageIndex, controller.signal).then(result => {
        if (token !== tokenRef.current || result == null) {
          return;
        }
        if (!result.ok) {
          const {status, message} = describeError(result);
          setState(s =>
            mode === 'more' || (status === 'offline' && s.items.length > 0)
              ? {...s, loadingMore: false, refreshing: false, error: message}
              : {status, items: [], total: null, pages: 0, error: message, refreshing: false, loadingMore: false},
          );
          return;
        }
        setState(s => {
          const items = mode === 'more' ? [...s.items, ...result.data.items] : result.data.items;
          return {
            status: 'ready',
            items,
            total: result.data.total,
            pages: pageIndex + 1,
            error: null,
            refreshing: false,
            loadingMore: false,
          };
        });
      });
    },
    [enabled],
  );

  useEffect(() => {
    fetchPage(0, 'reset');
    return () => {
      tokenRef.current += 1;
      controllerRef.current?.abort();
    };
    // `key` captures scope + query; a change is a full reset.

  }, [key, fetchPage]);

  const hasMore = state.total != null && state.items.length < state.total && state.items.length >= state.pages * pageSize;

  return {
    status: state.status,
    items: state.items,
    total: state.total,
    error: state.error,
    refreshing: state.refreshing,
    loadingMore: state.loadingMore,
    hasMore,
    refresh: () => fetchPage(0, 'refresh'),
    loadMore: () => {
      if (hasMore && !state.loadingMore && state.status === 'ready') {
        fetchPage(state.pages, 'more');
      }
    },
  };
}
