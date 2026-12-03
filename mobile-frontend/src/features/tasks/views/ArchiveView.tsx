/**
 * Archive view: GET /workspaces/{id}/tasks/archived (at most 200, updatedAt desc).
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
import {fetchArchivedTasks} from '../api/tasks';

import {BulkActionBar, useBulkSelection} from './BulkSelection';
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

  const selection = useBulkSelection();
  const canSelect = useCapability('tasks.bulk', scope) === 'allowed';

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

  const items = query.data ?? [];
  return (
    <View style={styles.flex}>
    {canSelect && items.length > 0 && !selection.active && (
      <View style={styles.selectRow}>
        <Button label="Select" variant="ghost" size="sm" onPress={() => selection.start()} accessibilityLabel="Select several archived tasks" />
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
      contentContainerStyle={(query.data ?? []).length === 0 ? styles.emptyContainer : undefined}
      ListEmptyComponent={
        <Text style={[styles.message, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          No archived tasks.
        </Text>
      }
      style={{backgroundColor: tokens.canvas}}
    />
    <BulkActionBar scope={scope} selection={selection} visibleIds={items.map(i => i.id)} variant="archive" onDone={query.refresh} />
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
