/**
 * Trash view: GET /workspaces/{id}/tasks/trash.
 * Tasks here can be restored via POST /tasks/{id}/trash/restore.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, StyleSheet, View} from 'react-native';

import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import {fetchTrashedTasks, restoreFromTrash} from '../api/tasks';

interface Props {
  scope?: ConfirmedScope | undefined;
}

export function TrashView({scope: propScope}: Props): React.JSX.Element {
  const contextScope = useScope();
  const scope = propScope ?? contextScope;
  const tokens = useTheme();
  const [restoring, setRestoring] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const query = useScopedQuery({
    scope,
    key: ['tasks-trash'],
    enabled: scope != null,
    load: useCallback(
      (signal: AbortSignal) => (scope == null ? Promise.resolve(null) : fetchTrashedTasks(scope, signal)),
      [scope],
    ),
  });

  const handleRestore = useCallback(
    async (taskId: string) => {
      if (scope == null) {
        return;
      }
      setRestoring(taskId);
      try {
        const {result, stillCurrent} = await restoreFromTrash(scope, taskId);
        if (stillCurrent) {
          if (result.ok) {
            invalidateScoped(['tasks-trash'], scope);
            query.refresh();
            setNotice('Task restored.');
          } else {
            setNotice(result.problem.detail ?? 'Could not restore task.');
          }
        }
      } finally {
        setRestoring(null);
      }
    },
    [scope, query],
  );

  if (scope == null || query.status === 'loading') {
    return <ScreenState kind="loading" />;
  }

  if (query.status === 'error' || query.status === 'offline' || query.status === 'denied') {
    return (
      <ScreenState
        kind={query.status}
        message={query.error ?? 'Could not load trash.'}
        onRetry={query.refresh}
      />
    );
  }

  const items = query.data ?? [];

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        data={items}
        keyExtractor={(item: TaskRow) => item.id}
        renderItem={({item}: {item: TaskRow}) => (
          <View style={[styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
            <View style={styles.body}>
              <Text variant="bodyMd" color="secondary" numberOfLines={2}>
                {item.title}
              </Text>
              {item.deletedAt != null && (
                <Text variant="caption" color="muted" style={styles.meta}>
                  Deleted {new Date(item.deletedAt).toLocaleDateString()}
                </Text>
              )}
            </View>
            <Button
              label="Restore"
              variant="secondary"
              size="sm"
              loading={restoring === item.id}
              disabled={restoring != null}
              onPress={() => void handleRestore(item.id)}
              accessibilityLabel={`Restore ${item.title}`}
            />
          </View>
        )}
        refreshing={query.refreshing}
        onRefresh={query.refresh}
        contentContainerStyle={items.length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={<ScreenState kind="empty" message="Trash is empty." />}
        style={{backgroundColor: tokens.canvas}}
      />
      {notice != null && <Toast message={notice} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  listContent: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: spacing['2xl']},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 56,
  },
  body: {flex: 1},
  meta: {marginTop: 2},
});
