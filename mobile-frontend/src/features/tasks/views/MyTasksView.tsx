/**
 * Productivity views: My Tasks (all), Today, Upcoming, Overdue.
 * All use GET /api/v1/me/tasks?filter= (at most 150 rows, no pagination).
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {useTheme, spacing} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {TasksStackParamList} from '../../../navigation/types';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import {fetchMyTasks} from '../api/tasks';

import {BulkActionBar, useBulkSelection} from './BulkSelection';
import {TaskRowItem} from './TaskRowItem';

type Filter = 'all' | 'today' | 'upcoming' | 'overdue';

const EMPTY_LABEL: Record<Filter, string> = {
  all: 'No tasks assigned to you.',
  today: 'Nothing due today.',
  upcoming: 'No upcoming tasks.',
  overdue: 'Nothing overdue.',
};

interface Props {
  scope: ConfirmedScope;
  filter: Filter;
}

export function MyTasksView({scope, filter}: Props): React.JSX.Element {
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();

  const query = useScopedQuery<TaskRow[]>({
    scope,
    key: ['me-tasks', filter],
    enabled: true,
    load: useCallback(
      (signal: AbortSignal) => fetchMyTasks(scope, filter === 'all' ? 'all' : filter, signal),
      [scope, filter],
    ),
  });

  const selection = useBulkSelection();
  const canSelect = useCapability('tasks.bulk', scope) === 'allowed';

  const handlePress = useCallback(
    (taskId: string) => {
      navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId});
    },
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
          {query.error ?? 'Could not load tasks.'}
        </Text>
      </View>
    );
  }

  const items = query.data ?? [];

  return (
    <View style={styles.flex}>
    {canSelect && items.length > 0 && !selection.active && (
      <View style={[styles.selectRow, {backgroundColor: tokens.canvas}]}>
        <Button label="Select" variant="ghost" size="sm" onPress={() => selection.start()} accessibilityLabel="Select several tasks" />
      </View>
    )}
    <FlatList
      data={items}
      keyExtractor={item => item.id}
      renderItem={({item}) => (
        <TaskRowItem
          task={item}
          onPress={handlePress}
          selection={canSelect ? {active: selection.active, selected: selection.selected.has(item.id), onToggle: selection.toggle, onStart: selection.start} : undefined}
        />
      )}
      refreshing={query.refreshing}
      onRefresh={query.refresh}
      contentContainerStyle={items.length === 0 ? styles.emptyContainer : undefined}
      ListEmptyComponent={
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          {EMPTY_LABEL[filter]}
        </Text>
      }
      style={{backgroundColor: tokens.canvas}}
    />
    <BulkActionBar scope={scope} selection={selection} visibleIds={items.map(i => i.id)} variant="active" onDone={query.refresh} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  selectRow: {flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.sm},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  message: {fontSize: 14, textAlign: 'center'},
});
