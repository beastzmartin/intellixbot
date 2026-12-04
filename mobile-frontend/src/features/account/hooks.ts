/** Shared loading and sensitive-write behaviour for account screens. */

import {useFocusEffect} from '@react-navigation/native';
import {useCallback, useEffect, useRef, useState} from 'react';

import type {ApiError, ApiResult} from '../../api/client';
import {isStepUpRequired} from '../../api/problem-details';
import {stepUpBroker} from '../auth/stepUp';

import {securityError} from './security';

export function failureText(r: ApiError): string {
  return r.isNetworkError ? 'You are offline. Nothing was changed.' : securityError(r.problem.code, r.problem.detail ?? r.problem.title);
}

export interface Resource<T> {
  data: T | null;
  error: {kind: 'offline' | 'error'; message: string | null} | null;
  refreshing: boolean;
  reload: () => Promise<T | null>;
  refresh: () => void;
}

/** Re-reads on focus; only the newest request may write (late answers are dropped). Nothing is cached to disk. */
export function useResource<T>(load: () => Promise<ApiResult<T>>): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Resource<T>['error']>(null);
  const [refreshing, setRefreshing] = useState(false);
  const sequence = useRef(0);
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => () => void (sequence.current += 1), []);

  const reload = useCallback(async (): Promise<T | null> => {
    const mine = ++sequence.current;
    const r = await loader.current();
    if (mine !== sequence.current) {
      return null;
    }
    if (r.ok) {
      setData(r.data);
      setError(null);
      return r.data;
    }
    if (!r.isCancelled) {
      setError({kind: r.isNetworkError ? 'offline' : 'error', message: r.isNetworkError ? null : r.problem.detail ?? null});
    }
    return null;
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  const refresh = useCallback(() => {
    setRefreshing(true);
    void reload().finally(() => setRefreshing(false));
  }, [reload]);

  return {data, error, refreshing, reload, refresh};
}

export interface Notice {
  tone: 'success' | 'danger' | 'neutral';
  text: string;
}

/**
 * One write at a time. REAUTH_REQUIRED opens step-up and then asks the person to
 * press again: a sensitive write is never replayed on their behalf.
 */
export function useAction(): {
  busy: string | null;
  notice: Notice | null;
  setNotice: (n: Notice | null) => void;
  run: <T>(label: string, target: string, work: () => Promise<ApiResult<T>>, done?: (data: T) => void | Promise<void>) => Promise<void>;
} {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);

  const run = useCallback(async <T,>(label: string, target: string, work: () => Promise<ApiResult<T>>, done?: (data: T) => void | Promise<void>): Promise<void> => {
    if (pending.current) {
      return;
    }
    pending.current = true;
    setBusy(label);
    setNotice(null);
    try {
      const r = await work();
      if (!mounted.current) {
        return;
      }
      if (r.ok) {
        await done?.(r.data);
        return;
      }
      if (isStepUpRequired(r.problem)) {
        const outcome = await stepUpBroker.request({action: label, target});
        if (outcome === 'verified' && mounted.current) {
          setNotice({tone: 'neutral', text: `Identity confirmed. Choose “${label}” again to continue.`});
        }
        return;
      }
      setNotice({tone: 'danger', text: failureText(r)});
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(null);
      }
    }
  }, []);

  return {busy, notice, setNotice, run};
}
