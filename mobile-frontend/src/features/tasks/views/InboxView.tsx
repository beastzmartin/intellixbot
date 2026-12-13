/**
 * Inbox view: the person's own quick-capture task list.
 *
 * GET /workspaces/{id}/inbox → the inbox task list id, then
 * POST /tasks/query {workspaceId, taskListId} in pages of 50.
 * Repo unit 10: this view previously always showed an empty list (it never
 * read the tasks); it now lists them, supports multi-select bulk actions and
 * quick capture straight into the inbox (POST /task-lists/{id}/tasks).
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedPagedList, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {spacing, useTheme} from '../../../design/theme';
import type {TasksStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow} from '../api/schemas';
import {fetchInbox, fetchInboxTasks} from '../api/tasks';
import {CreateTaskSheet} from '../editor/CreateTaskSheet';

import {BulkActionBar, useBulkSelection} from './BulkSelection';
import {TaskRowItem} from './TaskRowItem';

const PAGE = 50;

interface Props {
  scope?: ConfirmedScope | undefined;
}

export function InboxView({scope: propScope}: Props): React.JSX.Element {
  const contextScope = useScope();
  const scope = propScope ?? contextScope;
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<TasksStackParamList>>();
  const canCreate = useCapability('tasks.create', scope) === 'allowed';
  const canSelect = useCapability('tasks.bulk', scope) === 'allowed';
  const selection = useBulkSelection();
  const [capturing, setCapturing] = useState(false);

  const inboxQuery = useScopedQuery({
    scope,
    key: ['inbox-list'],
    enabled: scope != null,
    load: useCallback(
      (signal: AbortSignal) => (scope == null ? Promise.resolve(null) : fetchInbox(scope, signal)),
      [scope],
    ),
  });
  const listId = inboxQuery.data?.id ?? null;

  const tasks = useScopedPagedList<TaskRow>({
    scope,
    key: ['inbox-tasks', listId],
    enabled: scope != null && listId != null,
    pageSize: PAGE,
    loadPage: useCallback(
      async (pageIndex: number) => {
        if (scope == null || listId == null) {
          return null;
        }
        const r = await fetchInboxTasks(scope, listId, pageIndex * PAGE, PAGE);
        if (r == null || !r.ok) {
          return r;
        }
        return {...r, data: {items: r.data.data.filter(t => t.deletedAt == null && t.isArchived !== true), total: r.data.meta.total}};
      },
      [scope, listId],
    ),
  });

  const handlePress = useCallback(
    (taskId: string) => {
      if (scope != null) {
        navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId});
      }
    },
    [navigation, scope],
  );

  if (scope == null || inboxQuery.status === 'loading') {
    return <ScreenState kind="loading" />;
  }
  if (inboxQuery.data == null) {
    return (
      <ScreenState
        kind={inboxQuery.status === 'denied' ? 'denied' : inboxQuery.status === 'offline' ? 'offline' : 'error'}
        message={inboxQuery.error}
        onRetry={inboxQuery.refresh}
      />
    );
  }

  const items = tasks.items;

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.toolbar}>
        {canCreate && listId != null && <Button label="Capture" size="sm" onPress={() => setCapturing(true)} accessibilityLabel="Add a task to your inbox" />}
        {canSelect && items.length > 0 && !selection.active && (
          <Button label="Select" variant="ghost" size="sm" onPress={() => selection.start()} accessibilityLabel="Select several inbox tasks" />
        )}
      </View>
      {tasks.status === 'loading' ? (
        <ScreenState kind="loading" />
      ) : tasks.status !== 'ready' && items.length === 0 ? (
        <ScreenState kind={tasks.status === 'denied' ? 'denied' : tasks.status === 'offline' ? 'offline' : 'error'} message={tasks.error} onRetry={tasks.refresh} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.id}
          renderItem={({item}) => (
            <TaskRowItem
              task={item}
              onPress={handlePress}
              showProject={false}
              selection={canSelect ? {active: selection.active, selected: selection.selected.has(item.id), onToggle: selection.toggle, onStart: selection.start} : undefined}
            />
          )}
          refreshing={tasks.refreshing}
          onRefresh={tasks.refresh}
          onEndReached={tasks.loadMore}
          onEndReachedThreshold={0.4}
          ListFooterComponent={tasks.loadingMore ? <ActivityIndicator style={styles.more} color={tokens.textMuted} /> : null}
          contentContainerStyle={items.length === 0 ? styles.emptyContainer : styles.listContent}
          ListEmptyComponent={<ScreenState kind="empty" message="Your quick-capture inbox is empty." />}
          style={{backgroundColor: tokens.canvas}}
        />
      )}
      <BulkActionBar scope={scope} selection={selection} visibleIds={items.map(i => i.id)} variant="active" onDone={tasks.refresh} />
      {capturing && listId != null && (
        <CreateTaskSheet
          scope={scope}
          visible={capturing}
          parent={{kind: 'list', id: listId}}
          onClose={() => setCapturing(false)}
          onCreated={() => {
            setCapturing(false);
            tasks.refresh();
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  toolbar: {flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, width: '100%', maxWidth: 760, alignSelf: 'center'},
  listContent: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: spacing['2xl']},
  emptyContainer: {flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  more: {padding: spacing.base},
});
