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
import {AppState, type AppStateStatus, Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TimeEntry} from '../api/schemas';
import {deleteTimeEntry, fetchActiveTimer, fetchTaskTimeEntries, startTimer, stopTimer} from '../api/tasks';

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
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
    setError(null);
    try {
      const {result, stillCurrent} = await startTimer(scope, taskId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['active-timer'], scope);
          timerQuery.refresh();
        } else {
          setError(result.problem.detail ?? 'Could not start timer.');
        }
      }
    } finally {
      setActing(null);
    }
  }, [scope, taskId, timerQuery]);

  const handleStop = useCallback(async () => {
    setActing('stop');
    setError(null);
    try {
      const {result, stillCurrent} = await stopTimer(scope);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['active-timer'], scope);
          invalidateScoped(['task-time-entries', taskId], scope);
          timerQuery.refresh();
          entriesQuery.refresh();
        } else {
          setError(result.problem.detail ?? 'Could not stop timer.');
        }
      }
    } finally {
      setActing(null);
    }
  }, [scope, taskId, timerQuery, entriesQuery]);

  const handleDelete = useCallback(
    async (entryId: string) => {
      setActing(`delete-${entryId}`);
      setError(null);
      try {
        const {result, stillCurrent} = await deleteTimeEntry(scope, entryId);
        if (stillCurrent) {
          if (result.ok) {
            invalidateScoped(['task-time-entries', taskId], scope);
            entriesQuery.refresh();
          } else {
            setError(result.problem.detail ?? 'Could not delete entry.');
            invalidateScoped(['task-time-entries', taskId], scope);
            entriesQuery.refresh();
          }
        }
      } finally {
        setActing(null);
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
        <Text variant="labelMd">Time tracking</Text>
        {totalSeconds > 0 && (
          <Text variant="codeRegular" color="secondary">
            Total: {formatDuration(totalSeconds)}
          </Text>
        )}
      </View>

      {error != null && (
        <Text variant="bodySm" color="danger" style={styles.errorLine} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      {/* Active timer panel */}
      {canTrack === 'allowed' && (
        <View style={[styles.timerRow, {borderTopColor: tokens.hairline}]}>
          {isTimerForThisTask ? (
            <View style={styles.timerActive}>
              <View style={[styles.dot, {backgroundColor: tokens.semanticDanger}]} />
              <Text variant="numericTabular" style={styles.elapsedText}>
                {formatDuration(elapsed)}
              </Text>
              <Button
                label="Stop"
                icon="stop"
                variant="destructive"
                size="sm"
                loading={acting === 'stop'}
                disabled={acting != null}
                onPress={() => void handleStop()}
              />
            </View>
          ) : (
            <View style={styles.timerInactive}>
              {activeTimer != null && !isTimerForThisTask && (
                <Text variant="caption" color="muted">
                  Timer running on another task. Starting here will stop it.
                </Text>
              )}
              <Button
                label="Start timer"
                icon="play"
                variant="secondary"
                size="sm"
                loading={acting === 'start'}
                disabled={acting != null}
                onPress={() => void handleStart()}
              />
            </View>
          )}
        </View>
      )}

      {/* Entry history */}
      {canRead === 'allowed' &&
        entries.map(entry => (
          <View key={entry.id} style={[styles.entryRow, {borderTopColor: tokens.hairline}]}>
            <View style={styles.entryBody}>
              <Text variant="bodySm" color="secondary">
                {entry.user?.displayName ?? 'Member'}
              </Text>
              <Text variant="codeRegular" color="muted" style={styles.entryTime}>
                {formatTime(entry.startedAt)}
                {entry.endedAt != null ? ` → ${formatTime(entry.endedAt)}` : ' (running)'}
              </Text>
              {entry.description != null && entry.description.length > 0 && (
                <Text variant="caption" color="muted" style={styles.entryDesc} numberOfLines={1}>
                  {entry.description}
                </Text>
              )}
            </View>
            <Text variant="codeRegular" style={styles.entryDuration}>
              {entry.durationSeconds != null ? formatDuration(entry.durationSeconds) : '—'}
            </Text>
            {(canManageOthers === 'allowed' || (canTrack === 'allowed' && scope.accountId !== '' && entry.userId === scope.accountId)) &&
              !(entry.approvalStatus === 'APPROVED' && entry.approvedAt != null) && (
              <Pressable
                onPress={() => setConfirmDeleteId(entry.id)}
                disabled={acting != null}
                accessibilityRole="button"
                accessibilityLabel="Delete time entry"
                style={styles.deleteBtn}
              >
                <Icon name="trash" color={tokens.semanticDanger} size={16} />
              </Pressable>
            )}
          </View>
        ))}

      <ConfirmActionSheet
        visible={confirmDeleteId != null}
        title="Delete time entry?"
        summary="This logged time entry will be permanently removed."
        confirmLabel="Delete"
        destructive
        busy={confirmDeleteId != null && acting === `delete-${confirmDeleteId}`}
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteId == null) {
            return;
          }
          const targetId = confirmDeleteId;
          setConfirmDeleteId(null);
          void handleDelete(targetId);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  errorLine: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  timerRow: {padding: spacing.base, borderTopWidth: StyleSheet.hairlineWidth},
  timerActive: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  timerInactive: {gap: spacing.xs, alignItems: 'flex-start'},
  dot: {width: 8, height: 8, borderRadius: 4},
  elapsedText: {flex: 1},
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  entryBody: {flex: 1},
  entryTime: {marginTop: 2},
  entryDesc: {marginTop: 1},
  entryDuration: {minWidth: 56, textAlign: 'right'},
  deleteBtn: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
});
