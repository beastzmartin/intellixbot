/**
 * Task activity timeline and watchers (repo unit 10).
 *
 * Activity: GET /tasks/{id}/activity (task.read), newest first, unpaged on
 * the server; shown 30 at a time.
 * Watchers: GET /tasks/{id}/watchers. Watching yourself needs task.read
 * (POST / DELETE /tasks/{id}/watchers without a user). Adding or removing
 * someone else, or replacing the list, needs task.update (PUT with the full
 * list, DELETE /tasks/{id}/watchers/{userId}).
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {addWatcher, fetchActivity, fetchWatchers, removeWatcher, setWatchers, unwatchSelf} from '../api/collaboration';
import type {TaskActivity, Watcher} from '../api/collabSchemas';
import {describeActivity} from '../collab/activityText';
import {memberOptions} from '../collab/pickerState';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../pickers/TaskPickerFields';

const ACTIVITY_PAGE = 30;

export function ActivityTab({scope, taskId}: {scope: ConfirmedScope; taskId: string}): React.JSX.Element {
  const tokens = useTheme();
  const canRead = useCapability('tasks.discuss.read', scope) === 'allowed';
  const [pages, setPages] = useState(1);
  const q = useScopedQuery<TaskActivity[]>({
    scope,
    key: ['task-activity', taskId],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchActivity(scope, taskId, signal), [scope, taskId]),
  });
  if (!canRead) {
    return <ScreenState kind="denied" message="You cannot see this task's history." />;
  }
  if (q.data == null) {
    return q.status === 'loading' ? (
      <ScreenState kind="loading" />
    ) : (
      <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={q.refresh} />
    );
  }
  if (q.data.length === 0) {
    return <ScreenState kind="empty" message="No activity yet." />;
  }
  const shown = q.data.slice(0, pages * ACTIVITY_PAGE);
  return (
    <View style={styles.wrap}>
      {shown.map(a => {
        const when = new Date(a.createdAt);
        return (
          <View key={a.id} style={[styles.row, {borderBottomColor: tokens.hairline}]} accessible accessibilityLabel={`${describeActivity(a)}, ${when.toLocaleString()}`}>
            <Text>{describeActivity(a)}</Text>
            <Text variant="bodySm" color="muted">
              {Number.isNaN(when.getTime()) ? '' : when.toLocaleString()}
            </Text>
          </View>
        );
      })}
      {shown.length < q.data.length && (
        <Button label={`Show ${Math.min(ACTIVITY_PAGE, q.data.length - shown.length)} more`} variant="ghost" size="sm" onPress={() => setPages(p => p + 1)} />
      )}
    </View>
  );
}

export function WatchersPanel({scope, taskId, projectId}: {scope: ConfirmedScope; taskId: string; projectId: string | null}): React.JSX.Element | null {
  const tokens = useTheme();
  const canRead = useCapability('tasks.discuss.read', scope) === 'allowed';
  const canManage = useCapability('tasks.watchers.manage', scope) === 'allowed';
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [watchError, setWatchError] = useState<string | null>(null);
  const q = useScopedQuery<Watcher[]>({
    scope,
    key: ['task-watchers', taskId],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchWatchers(scope, taskId, signal), [scope, taskId]),
  });
  const members = usePickerContext(scope, projectId, picking);

  const run = useCallback(
    async (op: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>) => {
      if (busy) {
        return;
      }
      setBusy(true);
      setWatchError(null);
      try {
        const {result, stillCurrent} = await op();
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setWatchError(result.problem?.detail ?? 'Watchers could not be updated. Try again.');
        }
        invalidateScoped(['task-watchers', taskId], scope);
        q.refresh();
      } finally {
        setBusy(false);
      }
    },
    [busy, scope, taskId, q],
  );

  if (!canRead) {
    return null;
  }
  const watchers = q.data ?? [];
  const watching = watchers.some(w => w.userId === scope.accountId);

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <View style={styles.head}>
        <Text variant="labelSm">Watchers{q.data != null ? ` (${watchers.length})` : ''}</Text>
        <View style={styles.actions}>
          <Button
            label={watching ? 'Stop watching' : 'Watch'}
            variant="secondary"
            size="sm"
            loading={busy}
            disabled={q.data == null}
            onPress={() => void run(() => (watching ? unwatchSelf(scope, taskId) : addWatcher(scope, taskId)))}
          />
          {canManage && <Button label="Manage" variant="ghost" size="sm" disabled={q.data == null || busy} onPress={() => setPicking(true)} />}
        </View>
      </View>
      {watchError != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {watchError}
        </Text>
      )}
      {q.data == null && q.status !== 'loading' && <Text variant="bodySm" color="muted">{q.error ?? 'Watchers could not be loaded.'}</Text>}
      {watchers.map(w => (
        <View key={w.userId} style={styles.watcher}>
          <Text style={styles.flex}>{w.user?.displayName ?? 'Member'}</Text>
          {canManage && w.userId !== scope.accountId && (
            <Pressable
              onPress={() => void run(() => removeWatcher(scope, taskId, w.userId))}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${w.user?.displayName ?? 'member'} from watchers`}
              style={styles.iconBtn}
            >
              <Text variant="bodySm" color="danger">
                Remove
              </Text>
            </Pressable>
          )}
        </View>
      ))}
      {picking && (
        <OptionPickerSheet
          visible
          title="Watchers"
          options={memberOptions(members.data?.eligibleMembers ?? [])}
          state={loadStateOf(members)}
          errorMessage={members.error}
          onRetry={members.refresh}
          mode="multiple"
          selected={watchers.map(w => w.userId)}
          onDismiss={() => setPicking(false)}
          onConfirm={ids => {
            setPicking(false);
            void run(() => setWatchers(scope, taskId, ids));
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: 0},
  row: {paddingVertical: spacing.sm, borderBottomWidth: 0.5, gap: 2},
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: 0.5, gap: spacing.xs},
  head: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs},
  actions: {flexDirection: 'row', gap: spacing.xs},
  watcher: {flexDirection: 'row', alignItems: 'center', minHeight: 44},
  flex: {flex: 1},
  iconBtn: {minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
});
