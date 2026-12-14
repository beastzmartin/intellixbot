/**
 * Live scoped query with a device snapshot fallback (Part 9).
 *
 * - Live answers go through useScopedQuery (scope-checked, aborted on scope change).
 * - Every live answer is written to the scope-isolated persistent cache.
 * - When the device is offline (or the server fails) and there is no live data,
 *   the last snapshot for this exact account + workspace + organization is
 *   shown, flagged `stale` with the time it was saved. Callers must label it:
 *   a snapshot is never presented as live information.
 * - A snapshot is re-validated with the same runtime schema before use, so an
 *   older app version's payload cannot reach the screen unchecked.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import type {ZodType, ZodTypeDef} from 'zod';

import type {ApiResult} from '../../api/client';
import {useScopedQuery, type QueryState} from '../../api/scoped';
import type {ConfirmedScope} from '../../features/workspaces/types';

import {readScopedCache, writeScopedCache} from './cacheStore';

export interface CachedQueryState<T> extends QueryState<T> {
  /** True when `data` is a saved snapshot or the last live answer before a failed refresh. */
  readonly stale: boolean;
  /** When the shown data was last confirmed by the server (epoch ms), or null when unknown. */
  readonly syncedAt: number | null;
}

export function useCachedScopedQuery<T>(args: {
  scope: ConfirmedScope;
  key: ReadonlyArray<string | number | null>;
  enabled: boolean;
  /** Storage namespace; include every query parameter that changes the answer. */
  namespace: string;
  schema: ZodType<T, ZodTypeDef, unknown>;
  load: (signal: AbortSignal) => Promise<ApiResult<T> | null>;
}): CachedQueryState<T> {
  const {scope, namespace, schema, enabled} = args;
  const scopeKey = `${scope.accountId}:${scope.workspaceId}:${scope.organizationId ?? 'personal'}:${namespace}`;
  const live = useScopedQuery<T>({scope, key: args.key, enabled, load: args.load});
  const [snapshot, setSnapshot] = useState<{data: T; savedAt: number; scopeKey: string} | null>(null);
  const liveAtRef = useRef<{data: unknown; at: number; scopeKey: string} | null>(null);

  // Drop cached fallback snapshot whenever scope/namespace changes.
  useEffect(() => {
    setSnapshot(prev => (prev != null && prev.scopeKey === scopeKey ? prev : null));
  }, [scopeKey]);

  // Persist each new live answer once.
  useEffect(() => {
    if (live.status !== 'ready' || live.data == null || live.error != null) {
      return;
    }
    if (liveAtRef.current?.data === live.data && liveAtRef.current?.scopeKey === scopeKey) {
      return;
    }
    liveAtRef.current = {data: live.data, at: Date.now(), scopeKey};
    void writeScopedCache(scope, namespace, live.data).catch(() => undefined);
  }, [live.status, live.data, live.error, scope, namespace, scopeKey]);

  // Without live data, look for a snapshot of this exact scope + namespace.
  const needsSnapshot = enabled && live.data == null && (live.status === 'offline' || live.status === 'error');
  useEffect(() => {
    if (!needsSnapshot) {
      return;
    }
    let alive = true;
    void readScopedCache<unknown>(scope, namespace)
      .then(envelope => {
        if (!alive || envelope == null) {
          return;
        }
        const parsed = schema.safeParse(envelope.payload);
        if (parsed.success) {
          setSnapshot({data: parsed.data, savedAt: envelope.savedAt, scopeKey});
        }
      })
      .catch(() => undefined);
    return (): void => {
      alive = false;
    };
  }, [needsSnapshot, scope, namespace, schema, scopeKey]);

  const refresh = live.refresh;
  const stableRefresh = useCallback(() => refresh(), [refresh]);

  if (live.data != null) {
    const failedRefresh = live.error != null;
    return {
      ...live,
      refresh: stableRefresh,
      stale: failedRefresh,
      syncedAt:
        liveAtRef.current?.scopeKey === scopeKey
          ? liveAtRef.current.at
          : failedRefresh
            ? null
            : Date.now(),
    };
  }
  if (needsSnapshot && snapshot != null && snapshot.scopeKey === scopeKey) {
    return {
      status: 'ready',
      data: snapshot.data,
      error: live.error,
      refreshing: live.refreshing,
      refresh: stableRefresh,
      stale: true,
      syncedAt: snapshot.savedAt,
    };
  }
  return {...live, refresh: stableRefresh, stale: false, syncedAt: null};
}
