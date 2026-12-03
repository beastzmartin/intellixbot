/**
 * Trash view: GET /workspaces/{id}/tasks/trash.
 * Tasks here can be restored via POST /tasks/{id}/trash/restore.
 */

import React, {useCallback, useState} from 'react';
import {ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {fetchTrashedTasks, restoreFromTrash} from '../api/tasks';
import type {TasksStackParamList} from '../../../navigation/types';
import type {TaskRow} from '../api/schemas';

interface Props {
  scope: ConfirmedScope;
}

export function TrashView({scope}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [restoring, setRestoring] = useState<string | null>(null);

  const query = useScopedQuery({
    scope,
    key: ['tasks-trash'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTrashedTasks(scope, signal), [scope]),
  });

  const handleRestore = useCallback(
    async (taskId: string) => {
      setRestoring(taskId);
      try {
        const {result, stillCurrent} = await restoreFromTrash(scope, taskId);
        if (stillCurrent) {
          if (result.ok) {
            invalidateScoped(['tasks-trash'], scope);
            query.refresh();
          } else {
            Alert.alert('Could not restore', result.problem.detail ?? 'Something went wrong.');
          }
        }
      } finally {
        setRestoring(null);
      }
    },
    [scope, query],
  );

  if (query.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={tokens.textMuted} />
      </View>
    );
  }

  if (query.status === 'error' || query.status === 'offline' || query.status === 'denied') {
    return (
      <View style={styles.center}>
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          {query.error ?? 'Could not load trash.'}
        </Text>
      </View>
    );
  }

  return (
    <FlatList
      data={query.data ?? []}
      keyExtractor={(item: TaskRow) => item.id}
      renderItem={({item}: {item: TaskRow}) => (
        <View style={[styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <View style={styles.body}>
            <Text style={[styles.title, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]} numberOfLines={2}>
              {item.title}
            </Text>
            {item.deletedAt != null && (
              <Text style={[styles.meta, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
                Deleted {new Date(item.deletedAt).toLocaleDateString()}
              </Text>
            )}
          </View>
          <Pressable
            onPress={() => void handleRestore(item.id)}
            disabled={restoring === item.id}
            style={[styles.restoreBtn, {borderColor: tokens.borderDefault}]}
          >
            {restoring === item.id ? (
              <ActivityIndicator size="small" color={tokens.textMuted} />
            ) : (
              <Text style={[styles.restoreText, {fontFamily: fontFamilies.sansMedium, color: tokens.textPrimary}]}>Restore</Text>
            )}
          </Pressable>
        </View>
      )}
      refreshing={query.refreshing}
      onRefresh={query.refresh}
      contentContainerStyle={(query.data ?? []).length === 0 ? styles.emptyContainer : undefined}
      ListEmptyComponent={
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          Trash is empty.
        </Text>
      }
      style={{backgroundColor: tokens.canvas}}
    />
  );
}

const styles = StyleSheet.create({
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  message: {fontSize: 14, textAlign: 'center'},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: 0.5,
    minHeight: 56,
  },
  body: {flex: 1},
  title: {fontSize: 14, lineHeight: 20},
  meta: {fontSize: 11, marginTop: 2},
  restoreBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderWidth: 0.5,
    borderRadius: 6,
    minWidth: 64,
    alignItems: 'center',
  },
  restoreText: {fontSize: 12},
});
