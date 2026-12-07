/**
 * Today's attendance for the signed-in person, with idempotent online + offline-queued check-in/out.
 *
 * Duplicate & offline protection:
 *  1. one mutation at a time (ref lock + disabled buttons);
 *  2. every live check-in/out carries a client idempotencyKey so retries never double-punch;
 *  3. when offline or on network transport error, punches queue into `outboxQueue` with their
 *     exact `occurredAt` timestamp and replay sequentially on reconnect without silent overwrites;
 *  4. after every outcome, state refreshes from server when online.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

import {useScopedQuery} from '../../api/scoped';
import {addDays, toDayKey} from '../../components/dates';
import {generateUuidV4, outboxQueue} from '../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../workspaces/types';

import {checkIn, checkOut, deriveTodayState, fetchAttendance, isAlreadyRecorded, type PunchRequestOptions, type TodayState} from './api';

export interface TodayAttendance {
  readonly status: 'disabled' | 'loading' | 'ready' | 'denied' | 'offline' | 'error';
  readonly state: TodayState | null;
  readonly error: string | null;
  readonly busy: 'in' | 'out' | null;
  readonly queuedOfflineCount: number;
  readonly conflictCount: number;
  readonly rejectedOfflineCount: number;
  readonly offlineFailureMessage: string | null;
  /** Result of the last check-in/out, for an accessible status line. */
  readonly notice: {kind: 'success' | 'info' | 'error'; text: string} | null;
  readonly refresh: () => void;
  readonly act: (kind: 'in' | 'out', opts?: PunchRequestOptions) => Promise<void>;
}

export function useTodayAttendance(scope: ConfirmedScope, enabled: boolean): TodayAttendance {
  const online = useIsOnline();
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
  const [queuedOfflineCount, setQueuedOfflineCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [rejectedOfflineCount, setRejectedOfflineCount] = useState(0);
  const [offlineFailureMessage, setOfflineFailureMessage] = useState<string | null>(null);

  useEffect(() => {
    void outboxQueue.ensureLoaded();
    return outboxQueue.subscribe(() => {
      const items = outboxQueue.getForScope(scope).filter(i => i.kind === 'attendance.punch');
      setQueuedOfflineCount(items.filter(i => i.status === 'queued' || i.status === 'syncing').length);
      setConflictCount(items.filter(i => i.status === 'conflict').length);
      const rejected = items.filter(i => i.status === 'failed');
      setRejectedOfflineCount(rejected.length);
      setOfflineFailureMessage(rejected[0]?.lastError ?? items.find(i => i.status === 'conflict')?.lastError ?? null);
    });
  }, [scope]);

  const {refresh} = query;
  const act = useCallback(
    async (kind: 'in' | 'out', opts?: PunchRequestOptions) => {
      if (lock.current) {
        return;
      }
      lock.current = true;
      setBusy(kind);
      setNotice(null);
      const idempotencyKey = opts?.idempotencyKey ?? generateUuidV4();
      const clientEventId = opts?.clientEventId ?? generateUuidV4();
      const occurredAt = new Date().toISOString();

      try {
        if (!online) {
          await outboxQueue.enqueueAttendancePunch(scope, {
            eventType: kind === 'in' ? 'CHECK_IN' : 'CHECK_OUT',
            occurredAt,
            clientEventId,
            workMode: opts?.workMode,
            notes: opts?.notes,
            latitude: opts?.latitude,
            longitude: opts?.longitude,
            accuracyMeters: opts?.accuracyMeters,
            qrToken: opts?.qrToken,
          });
          setNotice({
            kind: 'info',
            text: `Offline: ${kind === 'in' ? 'check-in' : 'check-out'} queued and will sync automatically on reconnect.`,
          });
          return;
        }

        const payload: PunchRequestOptions = {...opts, idempotencyKey, clientEventId};
        const {result, stillCurrent} = kind === 'in' ? await checkIn(scope, payload) : await checkOut(scope, payload);
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          setNotice({kind: 'success', text: kind === 'in' ? 'Checked in.' : 'Checked out.'});
        } else if (result.isNetworkError) {
          await outboxQueue.enqueueAttendancePunch(scope, {
            eventType: kind === 'in' ? 'CHECK_IN' : 'CHECK_OUT',
            occurredAt,
            clientEventId,
            workMode: opts?.workMode,
            notes: opts?.notes,
            latitude: opts?.latitude,
            longitude: opts?.longitude,
            accuracyMeters: opts?.accuracyMeters,
            qrToken: opts?.qrToken,
          });
          setNotice({
            kind: 'error',
            text: 'Connection lost before server confirmed. Punch saved offline and will sync automatically when online.',
          });
        } else if (result.status === 400 && isAlreadyRecorded(result.problem.detail)) {
          setNotice({kind: 'info', text: result.problem.detail ?? 'Already recorded.'});
        } else {
          setNotice({kind: 'error', text: result.problem.detail ?? 'That did not work. Try again.'});
        }
      } finally {
        lock.current = false;
        setBusy(null);
        if (online) {
          refresh();
        }
      }
    },
    [scope, refresh, online],
  );

  const state =
    query.status === 'ready' && query.data != null
      ? deriveTodayState(query.data, todayKey, yesterdayKey, tomorrowKey)
      : null;

  return {
    status: query.status,
    state,
    error: query.error,
    busy,
    queuedOfflineCount,
    conflictCount,
    rejectedOfflineCount,
    offlineFailureMessage,
    notice,
    refresh,
    act,
  };
}
