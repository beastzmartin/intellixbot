/**
 * Archive view: GET /workspaces/{id}/tasks/archived (at most 200, updatedAt desc).
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {FlatList, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {spacing, useTheme} from '../../../design/theme';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchArchivedTasks} from '../api/tasks';

import {BulkActionBar, useBulkSelection} from './BulkSelection';
import {TaskRowItem} from './TaskRowItem';

interface Props {
  scope?: ConfirmedScope | undefined;
}

export function ArchiveView({scope: propScope}: Props): React.JSX.Element {
  const contextScope = useScope();
  const scope = propScope ?? contextScope;
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();

  const query = useScopedQuery({
    scope,
    key: ['tasks-archived'],
    enabled: scope != null,
    load: useCallback(
      (signal: AbortSignal) => (scope == null ? Promise.resolve(null) : fetchArchivedTasks(scope, signal)),
      [scope],
    ),
  });

  const selection = useBulkSelection();
  const canSelect = useCapability('tasks.bulk', scope) === 'allowed';

  const handlePress = useCallback(
    (taskId: string) => {
      if (scope != null) {
        navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId});
      }
    },
    [navigation, scope],
  );

  if (scope == null || query.status === 'loading') {
    return <ScreenState kind="loading" />;
  }

  if (query.status === 'error' || query.status === 'offline' || query.status === 'denied') {
    return (
      <ScreenState
        kind={query.status}
        message={query.error ?? 'Could not load archive.'}
        onRetry={query.refresh}
      />
    );
  }

  const items = query.data ?? [];
  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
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
        contentContainerStyle={items.length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={<ScreenState kind="empty" message="No archived tasks." />}
        style={{backgroundColor: tokens.canvas}}
      />
      <BulkActionBar scope={scope} selection={selection} visibleIds={items.map(i => i.id)} variant="archive" onDone={query.refresh} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  selectRow: {flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.sm, paddingTop: spacing.xs, width: '100%', maxWidth: 760, alignSelf: 'center'},
  listContent: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: spacing['2xl']},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
});
