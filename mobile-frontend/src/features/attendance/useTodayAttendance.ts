/**
 * Today's attendance live + cached state and idempotent check-in/out/break actions.
 * Uses useCachedScopedQuery for offline persistence across restarts, anchors timers
 * to server timestamps, expires stale outbox evidence cleanly, and forwards
 * exact idempotency keys across retry & offline outbox paths.
 */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Platform} from 'react-native';

import {getInstallId} from '../../api/installId';
import type {QueryState} from '../../api/scoped';
import {addDays, dayKeyInTimeZone, toDayKey} from '../../components/dates';
import {
  generateUuidV4,
  outboxQueue,
  type AttendancePunchOutboxMutation,
  type AttendancePunchPayload,
  type SyncedReceipt,
} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../../infrastructure/offline/syncEngine';
import {useCachedScopedQuery} from '../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../workspaces/types';

import {
  AttendanceListSchema,
  checkIn,
  checkOut,
  deriveTodayState,
  endAttendanceBreak,
  fetchAttendance,
  isAlreadyRecorded,
  pickPunchRequestBody,
  startAttendanceBreak,
  type AttendanceRecord,
  type PunchRequestOptions,
  type TodayState,
} from './api';
import {createClockAnchor, type ClockAnchor} from './timer';

export interface TodayAttendance {
  readonly status: QueryState<AttendanceRecord[]>['status'];
  readonly state: TodayState | null;
  readonly error: string | null;
  readonly stale: boolean;
  readonly syncedAt: number | null;
  readonly clockAnchor: ClockAnchor | null;
  readonly busy: 'in' | 'out' | 'break-start' | 'break-end' | null;
  readonly notice: {readonly kind: 'success' | 'info' | 'error'; readonly text: string} | null;
  readonly queuedOfflineCount: number;
  readonly authRequiredOfflineCount: number;
  readonly rejectedOfflineCount: number;
  readonly conflictCount: number;
  readonly expiredOfflineCount: number;
  readonly offlineFailureMessage: string | null;
  readonly offlinePunches: ReadonlyArray<AttendancePunchOutboxMutation>;
  readonly syncedReceipts: ReadonlyArray<SyncedReceipt>;
  readonly onBreak: boolean;
  readonly optimisticBreakStartedAt: string | null;
  readonly forceBreakEnded: boolean;
  readonly pendingPunchAction: AttendancePunchPayload['eventType'] | null;
  readonly act: (
    kind: 'in' | 'out',
    opts?: PunchRequestOptions & {readonly allowOffline?: boolean | undefined},
  ) => Promise<void>;
  readonly toggleBreak: (
    action: 'start' | 'end',
    opts?: {
      readonly breakCategory?: AttendancePunchPayload['breakCategory'] | undefined;
      readonly workMode?: PunchRequestOptions['workMode'] | undefined;
      readonly allowOffline?: boolean | undefined;
    },
  ) => Promise<void>;
  readonly retryOfflinePunch: (localMutationId: string) => Promise<void>;
  readonly discardOfflinePunch: (localMutationId: string) => Promise<void>;
  readonly syncNow: () => Promise<void>;
  readonly refresh: () => void;
  readonly clearNotice: () => void;
}

function makeClientKey(prefix: string): string {
  return `${prefix}-${generateUuidV4()}`;
}

export interface UseTodayAttendanceOptions {
  readonly timezone?: string | null | undefined;
  readonly serverTimestamp?: string | null | undefined;
  readonly offlineMaxAgeHours?: number | null | undefined;
  readonly maxOfflineBatchSize?: number | null | undefined;
  readonly actionDisabledReason?: string | null | undefined;
}

function resolveClientPlatform(): 'IOS' | 'ANDROID' | 'WEB' {
  if (Platform.OS === 'ios') {
    return 'IOS';
  }
  if (Platform.OS === 'android') {
    return 'ANDROID';
  }
  return 'WEB';
}

export function useTodayAttendance(
  scope: ConfirmedScope,
  enabled: boolean,
  options?: UseTodayAttendanceOptions,
): TodayAttendance {
  const online = useIsOnline();
  const timezone = options?.timezone ?? null;
  const offlineMaxAgeHours = options?.offlineMaxAgeHours ?? 24;
  const maxOfflineBatchSize = options?.maxOfflineBatchSize ?? null;
  const actionDisabledReason = options?.actionDisabledReason ?? null;

  const now = new Date();
  const todayKey = timezone ? dayKeyInTimeZone(now, timezone) : toDayKey(now);
  const yesterdayKey = toDayKey(addDays(now, -1));
  const tomorrowKey = toDayKey(addDays(now, 1));

  const query = useCachedScopedQuery<AttendanceRecord[]>({
    scope,
    key: ['attendance', 'today', yesterdayKey, tomorrowKey],
    enabled,
    namespace: `attendance.today.${yesterdayKey}.${tomorrowKey}`,
    schema: AttendanceListSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendance(scope, {from: yesterdayKey, to: tomorrowKey}, signal),
      [scope, yesterdayKey, tomorrowKey],
    ),
  });

  const [busy, setBusy] = useState<'in' | 'out' | 'break-start' | 'break-end' | null>(null);
  const [notice, setNotice] = useState<TodayAttendance['notice']>(null);
  const [offlinePunches, setOfflinePunches] = useState<ReadonlyArray<AttendancePunchOutboxMutation>>([]);
  const [syncedReceipts, setSyncedReceipts] = useState<ReadonlyArray<SyncedReceipt>>([]);
  const [optimisticBreakStartedAt, setOptimisticBreakStartedAt] = useState<string | null>(null);
  const [forceBreakEnded, setForceBreakEnded] = useState(false);

  const actingRef = useRef(false);

  const serverTimestamp = options?.serverTimestamp ?? null;
  const clockAnchor = useMemo(
    () => createClockAnchor(serverTimestamp),
    [serverTimestamp],
  );

  const syncOfflineSnapshot = useCallback(async () => {
    if (serverTimestamp != null) {
      const serverNow = Date.parse(serverTimestamp);
      if (Number.isFinite(serverNow)) {
        await outboxQueue.expireStaleAttendanceForScope(scope, offlineMaxAgeHours, serverNow).catch(() => 0);
      }
    }
    const items = outboxQueue
      .getForScope(scope)
      .filter((i): i is AttendancePunchOutboxMutation => i.kind === 'attendance.punch');
    setOfflinePunches(items);
    setSyncedReceipts(outboxQueue.getReceiptsForScope(scope));
  }, [scope, offlineMaxAgeHours, serverTimestamp]);

  useEffect(() => {
    void syncOfflineSnapshot();
    return outboxQueue.subscribe(() => {
      void syncOfflineSnapshot();
    });
  }, [syncOfflineSnapshot]);

  // Clear temporary break overlay whenever server data refreshes cleanly
  useEffect(() => {
    setOptimisticBreakStartedAt(null);
    setForceBreakEnded(false);
  }, [query.data]);

  const act = useCallback(
    async (kind: 'in' | 'out', opts?: PunchRequestOptions & {readonly allowOffline?: boolean | undefined}) => {
      if (actingRef.current) {
        return;
      }
      if (actionDisabledReason != null) {
        setNotice({kind: 'error', text: actionDisabledReason});
        return;
      }
      actingRef.current = true;
      setBusy(kind);
      setNotice(null);

      try {
        const installId = await getInstallId().catch(() => undefined);
        const deviceId = opts?.deviceId ?? installId;
        const clientEventId = opts?.clientEventId ?? makeClientKey('cli');
        const idempotencyKey = opts?.idempotencyKey ?? makeClientKey('att');
        const occurredAt = opts?.clientRecordedAt ?? new Date().toISOString();
        const eventType = kind === 'in' ? 'CHECK_IN' : 'CHECK_OUT';
        const clientPlatform = resolveClientPlatform();

        if (!online) {
          if (opts?.allowOffline === false) {
            setNotice({
              kind: 'error',
              text: 'Workspace policy disallows offline punches. Reconnect to continue.',
            });
            return;
          }
          const activeQueuedCount = offlinePunches.filter(
            p => p.status === 'queued' || p.status === 'syncing' || p.status === 'auth_required',
          ).length;
          if (maxOfflineBatchSize != null && activeQueuedCount >= maxOfflineBatchSize) {
            setNotice({
              kind: 'error',
              text: `Offline queue reached platform cap of ${maxOfflineBatchSize} events. Sync before queuing more.`,
            });
            return;
          }
          try {
            await outboxQueue.enqueueAttendancePunch(scope, {
              eventType,
              occurredAt,
              clientEventId,
              workMode: opts?.workMode,
              notes: opts?.notes,
              latitude: opts?.latitude,
              longitude: opts?.longitude,
              accuracyMeters: opts?.accuracyMeters,
              isMocked: opts?.isMocked,
              clientRecordedAt: occurredAt,
              qrToken: opts?.qrToken,
              selfieAssetId: opts?.selfieAssetId,
              captureChallengeId: opts?.captureChallengeId,
              accessibilityFallback: opts?.accessibilityFallback,
              accessibilityReason: opts?.accessibilityReason,
              deviceId,
              platform: clientPlatform,
            }, {idempotencyKey});
          } catch {
            setNotice({
              kind: 'error',
              text: 'Unable to save attendance punch to device storage. Free storage space and try again.',
            });
            return;
          }
          setNotice({
            kind: 'info',
            text:
              kind === 'in'
                ? 'Offline — check-in saved to sync queue.'
                : 'Offline — check-out saved to sync queue.',
          });
          query.refresh();
          return;
        }

        const payload: PunchRequestOptions = {
          ...pickPunchRequestBody(opts),
          deviceId,
          platform: opts?.platform ?? clientPlatform,
          clientEventId,
          idempotencyKey,
          clientRecordedAt: opts?.clientRecordedAt ?? occurredAt,
        };
        const call = kind === 'in' ? checkIn(scope, payload) : checkOut(scope, payload);
        const res = await call;
        if (!res.stillCurrent) {
          return;
        }

        if (res.result.ok) {
          setNotice({
            kind: 'success',
            text: kind === 'in' ? 'Checked in.' : 'Checked out.',
          });
          query.refresh();
          return;
        }

        if (res.result.isNetworkError) {
          if (opts?.allowOffline === false) {
            setNotice({
              kind: 'error',
              text: 'Connection lost and workspace policy disallows offline queuing.',
            });
            query.refresh();
            return;
          }
          const activeQueuedCount = offlinePunches.filter(
            p => p.status === 'queued' || p.status === 'syncing' || p.status === 'auth_required',
          ).length;
          if (maxOfflineBatchSize != null && activeQueuedCount >= maxOfflineBatchSize) {
            setNotice({
              kind: 'error',
              text: `Connection lost and offline queue reached platform cap (${maxOfflineBatchSize}). Sync existing punches before recording more.`,
            });
            return;
          }
          try {
            await outboxQueue.enqueueAttendancePunch(
              scope,
              {
                eventType,
                occurredAt,
                clientEventId,
                workMode: opts?.workMode,
                notes: opts?.notes,
                latitude: opts?.latitude,
                longitude: opts?.longitude,
                accuracyMeters: opts?.accuracyMeters,
                isMocked: opts?.isMocked,
                clientRecordedAt: occurredAt,
                qrToken: opts?.qrToken,
                selfieAssetId: opts?.selfieAssetId,
                captureChallengeId: opts?.captureChallengeId,
                accessibilityFallback: opts?.accessibilityFallback,
                accessibilityReason: opts?.accessibilityReason,
                deviceId,
                platform: clientPlatform,
              },
              {idempotencyKey},
            );
          } catch {
            setNotice({
              kind: 'error',
              text: 'Connection lost and device storage failed to persist this punch. Retry when storage is available.',
            });
            return;
          }
          setNotice({
            kind: 'error',
            text: 'Connection lost during punch. Queued offline to prevent duplicates.',
          });
          query.refresh();
          return;
        }

        if (isAlreadyRecorded(res.result.problem.detail)) {
          setNotice({
            kind: 'info',
            text: res.result.problem.detail ?? 'Already recorded on server.',
          });
          query.refresh();
          return;
        }

        setNotice({
          kind: 'error',
          text: res.result.problem.detail ?? res.result.problem.title ?? 'Attendance punch failed.',
        });
        query.refresh();
      } finally {
        actingRef.current = false;
        setBusy(null);
      }
    },
    [online, scope, query, actionDisabledReason, maxOfflineBatchSize, offlinePunches],
  );

  const toggleBreak = useCallback(
    async (
      action: 'start' | 'end',
      opts?: {
        readonly breakCategory?: AttendancePunchPayload['breakCategory'] | undefined;
        readonly workMode?: PunchRequestOptions['workMode'] | undefined;
        readonly allowOffline?: boolean | undefined;
      },
    ) => {
      if (actingRef.current) {
        return;
      }
      if (actionDisabledReason != null) {
        setNotice({kind: 'error', text: actionDisabledReason});
        return;
      }
      actingRef.current = true;
      setBusy(action === 'start' ? 'break-start' : 'break-end');
      setNotice(null);

      const occurredAt = new Date().toISOString();
      const eventType = action === 'start' ? 'BREAK_START' : 'BREAK_END';
      const idempotencyKey = makeClientKey('brk');
      const clientEventId = makeClientKey('brk-cli');
      const clientPlatform = resolveClientPlatform();

      try {
        if (!online) {
          if (opts?.allowOffline === false) {
            setNotice({kind: 'error', text: 'Offline break punches are disabled by policy.'});
            return;
          }
          const activeQueuedCount = offlinePunches.filter(
            p => p.status === 'queued' || p.status === 'syncing' || p.status === 'auth_required',
          ).length;
          if (maxOfflineBatchSize != null && activeQueuedCount >= maxOfflineBatchSize) {
            setNotice({
              kind: 'error',
              text: `Offline queue reached platform cap of ${maxOfflineBatchSize} events. Sync before queuing more.`,
            });
            return;
          }
          const installId = await getInstallId().catch(() => undefined);
          try {
            await outboxQueue.enqueueAttendancePunch(
              scope,
              {
                eventType,
                occurredAt,
                clientEventId,
                workMode: opts?.workMode,
                breakCategory: opts?.breakCategory,
                clientRecordedAt: occurredAt,
                deviceId: installId,
                platform: clientPlatform,
              },
              {idempotencyKey},
            );
          } catch {
            setNotice({
              kind: 'error',
              text: 'Unable to persist break punch to device storage.',
            });
            return;
          }
          if (action === 'start') {
            setOptimisticBreakStartedAt(occurredAt);
            setForceBreakEnded(false);
          } else {
            setOptimisticBreakStartedAt(null);
            setForceBreakEnded(true);
          }
          setNotice({
            kind: 'info',
            text: action === 'start' ? 'Offline — break start queued.' : 'Offline — break end queued.',
          });
          return;
        }

        const res =
          action === 'start'
            ? await startAttendanceBreak(scope, opts?.breakCategory, clientPlatform, idempotencyKey)
            : await endAttendanceBreak(scope, clientPlatform, idempotencyKey);
        if (!res.stillCurrent) {
          return;
        }
        if (res.result.ok) {
          setNotice({
            kind: 'success',
            text: action === 'start' ? 'Break started.' : 'Break ended.',
          });
          query.refresh();
          return;
        }
        if (res.result.isNetworkError && opts?.allowOffline !== false) {
          const activeQueuedCount = offlinePunches.filter(
            p => p.status === 'queued' || p.status === 'syncing' || p.status === 'auth_required',
          ).length;
          if (maxOfflineBatchSize != null && activeQueuedCount >= maxOfflineBatchSize) {
            setNotice({
              kind: 'error',
              text: `Connection lost and offline queue reached platform cap (${maxOfflineBatchSize}).`,
            });
            return;
          }
          const installId = await getInstallId().catch(() => undefined);
          try {
            await outboxQueue.enqueueAttendancePunch(
              scope,
              {
                eventType,
                occurredAt,
                clientEventId,
                workMode: opts?.workMode,
                breakCategory: opts?.breakCategory,
                clientRecordedAt: occurredAt,
                deviceId: installId,
                platform: clientPlatform,
              },
              {idempotencyKey},
            );
          } catch {
            setNotice({
              kind: 'error',
              text: 'Connection lost and device storage failed to persist this break action.',
            });
            return;
          }
          setNotice({
            kind: 'error',
            text: 'Connection lost. Break action queued offline.',
          });
          query.refresh();
          return;
        }
        setNotice({
          kind: 'error',
          text: res.result.problem.detail ?? 'Could not update break status.',
        });
      } finally {
        actingRef.current = false;
        setBusy(null);
      }
    },
    [online, scope, query, actionDisabledReason, maxOfflineBatchSize, offlinePunches],
  );

  const retryOfflinePunch = useCallback(
    async (localMutationId: string) => {
      await outboxQueue.updateStatus(localMutationId, 'queued', {
        lastError: undefined,
        conflictCode: undefined,
        retryCount: 0,
        nextRetryAt: undefined,
      });
      await offlineSyncEngine.flushScope(scope, {ignoreBackoff: true});
      query.refresh();
    },
    [scope, query],
  );

  const discardOfflinePunch = useCallback(async (localMutationId: string) => {
    await outboxQueue.remove(localMutationId);
  }, []);

  const syncNow = useCallback(async () => {
    await offlineSyncEngine.flushScope(scope, {ignoreBackoff: true});
    query.refresh();
  }, [scope, query]);

  const queuedOfflineCount = offlinePunches.filter(p => p.status === 'queued' || p.status === 'syncing').length;
  const authRequiredOfflineCount = offlinePunches.filter(p => p.status === 'auth_required').length;
  const conflictCount = offlinePunches.filter(p => p.status === 'conflict').length;
  const expiredOfflineCount = offlinePunches.filter(p => p.status === 'expired').length;
  const rejectedOfflineCount = offlinePunches.filter(p => p.status === 'failed').length;
  const latestFailure = offlinePunches.find(
    p =>
      p.status === 'auth_required' ||
      p.status === 'failed' ||
      p.status === 'conflict' ||
      p.status === 'expired',
  );
  const offlineFailureMessage = latestFailure?.lastError ?? null;

  const derivedState = query.data == null ? null : deriveTodayState(query.data, todayKey, yesterdayKey, tomorrowKey);

  // Derive pending action & break state safely from server sessions + pending offline queue
  const queuedPunches = offlinePunches.filter(p => p.status === 'queued' || p.status === 'syncing');
  const pendingPunchAction =
    queuedPunches.length > 0 ? queuedPunches[queuedPunches.length - 1]?.payload.eventType ?? null : null;

  const serverOpenBreak =
    derivedState != null && derivedState.kind !== 'not-checked-in'
      ? derivedState.record.sessions?.some(
          s => s.sessionType.toUpperCase() === 'BREAK' && s.endedAt == null,
        ) ?? derivedState.record.liveState === 'ON_BREAK'
      : false;

  const onBreak = useMemo(() => {
    if (forceBreakEnded) {
      return false;
    }
    if (optimisticBreakStartedAt != null) {
      return true;
    }
    let state = serverOpenBreak;
    for (const q of queuedPunches) {
      if (q.payload.eventType === 'BREAK_START') {
        state = true;
      } else if (q.payload.eventType === 'BREAK_END' || q.payload.eventType === 'CHECK_OUT') {
        state = false;
      }
    }
    return state;
  }, [forceBreakEnded, optimisticBreakStartedAt, serverOpenBreak, queuedPunches]);

  const resolvedOptimisticBreakStart = useMemo(() => {
    if (optimisticBreakStartedAt != null) {
      return optimisticBreakStartedAt;
    }
    const lastQueuedBreak = [...queuedPunches]
      .reverse()
      .find(q => q.payload.eventType === 'BREAK_START' || q.payload.eventType === 'BREAK_END' || q.payload.eventType === 'CHECK_OUT');
    if (lastQueuedBreak?.payload.eventType === 'BREAK_START') {
      return lastQueuedBreak.payload.occurredAt;
    }
    return null;
  }, [optimisticBreakStartedAt, queuedPunches]);

  return {
    status: query.status,
    state: derivedState,
    error: query.error,
    stale: query.stale,
    syncedAt: query.syncedAt,
    clockAnchor,
    busy,
    notice,
    queuedOfflineCount,
    authRequiredOfflineCount,
    rejectedOfflineCount,
    conflictCount,
    expiredOfflineCount,
    offlineFailureMessage,
    offlinePunches,
    syncedReceipts,
    onBreak,
    optimisticBreakStartedAt: resolvedOptimisticBreakStart,
    forceBreakEnded,
    pendingPunchAction,
    act,
    toggleBreak,
    retryOfflinePunch,
    discardOfflinePunch,
    syncNow,
    refresh: query.refresh,
    clearNotice: () => setNotice(null),
  };
}
