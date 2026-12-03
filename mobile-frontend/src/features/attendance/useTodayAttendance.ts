/**
 * Today's attendance for the signed-in person, with online-only check-in/out.
 *
 * Duplicate protection, in three layers:
 *  1. one mutation at a time (ref lock + disabled buttons);
 *  2. a failed or uncertain request is NOT retried automatically (no
 *     idempotency key exists for these endpoints; the transport never replays
 *     an unkeyed POST);
 *  3. after every outcome — success, "already checked in", error, lost
 *     connection — the state is reloaded from the server, which is the only
 *     source of truth and itself refuses a second check-in or check-out.
 */

import {useCallback, useRef, useState} from 'react';

import {useScopedQuery} from '../../api/scoped';
import {addDays, toDayKey} from '../../components/dates';
import type {ConfirmedScope} from '../workspaces/types';

import {checkIn, checkOut, deriveTodayState, fetchAttendance, isAlreadyRecorded, type TodayState} from './api';

export interface TodayAttendance {
  readonly status: 'disabled' | 'loading' | 'ready' | 'denied' | 'offline' | 'error';
  readonly state: TodayState | null;
  readonly error: string | null;
  readonly busy: 'in' | 'out' | null;
  /** Result of the last check-in/out, for an accessible status line. */
  readonly notice: {kind: 'success' | 'info' | 'error'; text: string} | null;
  readonly refresh: () => void;
  readonly act: (kind: 'in' | 'out') => Promise<void>;
}

export function useTodayAttendance(scope: ConfirmedScope, enabled: boolean): TodayAttendance {
  const now = new Date();
  const todayKey = toDayKey(now);
  const yesterdayKey = toDayKey(addDays(now, -1));
  const tomorrowKey = toDayKey(addDays(now, 1));

  const query = useScopedQuery({
    scope,
    key: ['attendance', 'today', todayKey],
    enabled,
    load: useCallback(
      (signal: AbortSignal) =>
        // A three-day window covers a workspace calendar day that differs from the device's.
        fetchAttendance(scope, {from: yesterdayKey, to: tomorrowKey, userId: scope.accountId}, signal),
      [scope, yesterdayKey, tomorrowKey],
    ),
  });

  const lock = useRef(false);
  const [busy, setBusy] = useState<'in' | 'out' | null>(null);
  const [notice, setNotice] = useState<TodayAttendance['notice']>(null);

  const {refresh} = query;
  const act = useCallback(
    async (kind: 'in' | 'out') => {
      if (lock.current) {
        return;
      }
      lock.current = true;
      setBusy(kind);
      setNotice(null);
      try {
        const {result, stillCurrent} = kind === 'in' ? await checkIn(scope) : await checkOut(scope);
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          setNotice({kind: 'success', text: kind === 'in' ? 'Checked in.' : 'Checked out.'});
        } else if (result.isNetworkError) {
          setNotice({
            kind: 'error',
            text: 'No connection. The server did not confirm this; your attendance was re-checked.',
          });
        } else if (result.status === 400 && isAlreadyRecorded(result.problem.detail)) {
          setNotice({kind: 'info', text: result.problem.detail ?? 'Already recorded.'});
        } else {
          setNotice({kind: 'error', text: result.problem.detail ?? 'That did not work. Try again.'});
        }
      } finally {
        lock.current = false;
        setBusy(null);
        refresh(); // reconcile with the server after every outcome
      }
    },
    [scope, refresh],
  );

  const state =
    query.status === 'ready' && query.data != null
      ? deriveTodayState(query.data, todayKey, yesterdayKey, tomorrowKey)
      : null;

  return {status: query.status, state, error: query.error, busy, notice, refresh, act};
}
