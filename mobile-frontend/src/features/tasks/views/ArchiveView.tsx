/**
 * Archive view: GET /workspaces/{id}/tasks/archived (at most 200, updatedAt desc).
 */

import React, {useCallback} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery} from '../../../api/scoped';
import {fetchArchivedTasks} from '../api/tasks';
import type {TasksStackParamList} from '../../../navigation/types';
import {TaskRowItem} from './TaskRowItem';

interface Props {
  scope: ConfirmedScope;
}

export function ArchiveView({scope}: Props): React.JSX.Element {
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();

  const query = useScopedQuery({
    scope,
    key: ['tasks-archived'],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchArchivedTasks(scope, signal), [scope]),
  });

  const handlePress = useCallback(
    (taskId: string) => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId}),
    [navigation, scope.workspaceId],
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
          {query.error ?? 'Could not load archive.'}
        </Text>
      </View>
    );
  }

  return (
    <FlatList
      data={query.data ?? []}
      keyExtractor={item => item.id}
      renderItem={({item}) => <TaskRowItem task={item} onPress={handlePress} />}
      refreshing={query.refreshing}
      onRefresh={query.refresh}
      contentContainerStyle={(query.data ?? []).length === 0 ? styles.emptyContainer : undefined}
      ListEmptyComponent={
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          No archived tasks.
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
});
