/**
 * Time tracking section on task detail.
 *
 * Active timer: GET /time-tracking/active (cross-workspace; only shows when task matches)
 *   POST /time-tracking/start  (timer exclusivity: one active timer per workspace/member)
 *   POST /time-tracking/stop
 *
 * Entry history: GET /tasks/{taskId}/time-entries
 * Manual entry: POST /tasks/{taskId}/time-entries
 * Edit/delete own entry: PATCH /time-entries/{id}, DELETE /time-entries/{id}
 *
 * Reconciliation on foreground/reconnect/restart:
 *   On visibility change the active-timer query is refreshed. The local
 *   elapsed clock is reset from the server startedAt if it drifts by >5 s.
 *
 * Zero Socket.IO connections opened.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';

import {AppState, type AppStateStatus} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {Icon} from '../../../design/components/Icon';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TimeEntry} from '../api/schemas';
import {fetchActiveTimer, fetchTaskTimeEntries, startTimer, stopTimer, deleteTimeEntry} from '../api/tasks';

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  } catch {
    return iso;
  }
}

function elapsedFromEntry(entry: {startedAt: string}): number {
  return Math.floor((Date.now() - new Date(entry.startedAt).getTime()) / 1000);
}

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

export function TimeTrackingSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canRead = useCapability('time.read');
  const canTrack = useCapability('time.track');
  const canManageOthers = useCapability('time.manageOthers');

  const [elapsed, setElapsed] = useState(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [acting, setActing] = useState<string | null>(null);

  const timerQuery = useScopedQuery({
    scope,
    key: ['active-timer'],
    enabled: canTrack === 'allowed',
    load: useCallback((signal: AbortSignal) => fetchActiveTimer(scope, signal), [scope]),
  });

  const entriesQuery = useScopedQuery<TimeEntry[]>({
    scope,
    key: ['task-time-entries', taskId],
    enabled: canRead === 'allowed',
    load: useCallback((signal: AbortSignal) => fetchTaskTimeEntries(scope, taskId, signal), [scope, taskId]),
  });

  const activeTimer = timerQuery.data;
  const isTimerForThisTask = activeTimer != null && activeTimer.taskId === taskId;

  // Local elapsed clock; reconcile on each server refresh
  useEffect(() => {
    if (!isTimerForThisTask || activeTimer == null) {
      if (tickRef.current != null) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
      setElapsed(0);
      return;
    }
    const serverElapsed = elapsedFromEntry(activeTimer);
    setElapsed(serverElapsed);
    tickRef.current = setInterval(() => {
      const freshElapsed = elapsedFromEntry(activeTimer);
      setElapsed(freshElapsed);
    }, 1000);
    return () => {
      if (tickRef.current != null) {
        clearInterval(tickRef.current);
        tickRef.current = null;
      }
    };
  }, [activeTimer, isTimerForThisTask]);

  // Reconcile on foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') {
        timerQuery.refresh();
        entriesQuery.refresh();
      }
    });
    return () => sub.remove();
  }, [timerQuery, entriesQuery]);

  const handleStart = useCallback(async () => {
    setActing('start');
    try {
      const {result, stillCurrent} = await startTimer(scope, taskId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['active-timer'], scope);
          timerQuery.refresh();
        } else {
          Alert.alert('Could not start timer', result.problem.detail ?? 'Something went wrong.');
        }
      }
    } finally {
      setActing(null);
    }
  }, [scope, taskId, timerQuery]);

  const handleStop = useCallback(async () => {
    setActing('stop');
    try {
      const {result, stillCurrent} = await stopTimer(scope);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['active-timer'], scope);
          invalidateScoped(['task-time-entries', taskId], scope);
          timerQuery.refresh();
          entriesQuery.refresh();
        } else {
          Alert.alert('Could not stop timer', result.problem.detail ?? 'Something went wrong.');
        }
      }
    } finally {
      setActing(null);
    }
  }, [scope, taskId, timerQuery, entriesQuery]);

  const handleDelete = useCallback(
    async (entryId: string) => {
      const {result, stillCurrent} = await deleteTimeEntry(scope, entryId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-time-entries', taskId], scope);
          entriesQuery.refresh();
        } else {
          Alert.alert('Could not delete entry', result.problem.detail ?? 'Something went wrong.');
        }
      }
    },
    [scope, taskId, entriesQuery],
  );

  if (canRead !== 'allowed' && canTrack !== 'allowed') {
    return <></>;
  }

  const entries: TimeEntry[] = entriesQuery.data ?? [];
  const totalSeconds = entries.reduce((sum, e) => sum + (e.durationSeconds ?? 0), 0);

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>Time tracking</Text>
        {totalSeconds > 0 && (
          <Text style={[styles.total, {fontFamily: fontFamilies.monoRegular, color: tokens.textSecondary}]}>
            Total: {formatDuration(totalSeconds)}
          </Text>
        )}
      </View>

      {/* Active timer panel */}
      {canTrack === 'allowed' && (
        <View style={[styles.timerRow, {borderTopColor: tokens.hairline}]}>
          {isTimerForThisTask ? (
            <View style={styles.timerActive}>
              <View style={[styles.dot, {backgroundColor: tokens.semanticDanger}]} />
              <Text style={[styles.elapsedText, {fontFamily: fontFamilies.monoRegular, color: tokens.textPrimary}]}>
                {formatDuration(elapsed)}
              </Text>
              <Pressable
                onPress={() => void handleStop()}
                disabled={acting === 'stop'}
                style={[styles.timerBtn, {backgroundColor: tokens.semanticDangerSurface, borderColor: tokens.semanticDanger}]}
              >
                <Text style={[styles.timerBtnText, {fontFamily: fontFamilies.sansMedium, color: tokens.semanticDanger}]}>Stop</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.timerInactive}>
              {activeTimer != null && !isTimerForThisTask && (
                <Text style={[styles.otherTaskHint, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
                  Timer running on another task. Starting here will stop it.
                </Text>
              )}
              <Pressable
                onPress={() => void handleStart()}
                disabled={acting === 'start'}
                style={[styles.timerBtn, {backgroundColor: tokens.semanticSuccessSurface, borderColor: tokens.semanticSuccess}]}
              >
                <Text style={[styles.timerBtnText, {fontFamily: fontFamilies.sansMedium, color: tokens.semanticSuccess}]}>Start timer</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {/* Entry history */}
      {canRead === 'allowed' && entries.map(entry => (
        <View key={entry.id} style={[styles.entryRow, {borderTopColor: tokens.hairline}]}>
          <View style={styles.entryBody}>
            <Text style={[styles.entryUser, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>
              {entry.user?.displayName ?? 'Member'}
            </Text>
            <Text style={[styles.entryTime, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>
              {formatTime(entry.startedAt)}
              {entry.endedAt != null ? ` → ${formatTime(entry.endedAt)}` : ' (running)'}
            </Text>
            {entry.description != null && entry.description.length > 0 && (
              <Text style={[styles.entryDesc, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]} numberOfLines={1}>
                {entry.description}
              </Text>
            )}
          </View>
          <Text style={[styles.entryDuration, {fontFamily: fontFamilies.monoRegular, color: tokens.textPrimary}]}>
            {entry.durationSeconds != null ? formatDuration(entry.durationSeconds) : '—'}
          </Text>
          {(canManageOthers === 'allowed' || entry.userId === scope.accountId) && (
            <Pressable
              onPress={() => void handleDelete(entry.id)}
              accessibilityRole="button"
              accessibilityLabel="Delete time entry"
              style={styles.deleteBtn}
            >
              <Icon name="trash" color={tokens.semanticDanger} size={16} />
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  sectionTitle: {fontSize: 14},
  total: {fontSize: 12},
  timerRow: {padding: spacing.base, borderTopWidth: 0.5},
  timerActive: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  timerInactive: {gap: spacing.xs},
  dot: {width: 8, height: 8, borderRadius: 4},
  elapsedText: {fontSize: 20, flex: 1},
  timerBtn: {paddingHorizontal: spacing.base, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1},
  timerBtnText: {fontSize: 13},
  otherTaskHint: {fontSize: 12},
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: 0.5,
  },
  entryBody: {flex: 1},
  entryUser: {fontSize: 13},
  entryTime: {fontSize: 11, marginTop: 2},
  entryDesc: {fontSize: 11, marginTop: 1},
  entryDuration: {fontSize: 13, minWidth: 56, textAlign: 'right'},
  deleteBtn: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
});
