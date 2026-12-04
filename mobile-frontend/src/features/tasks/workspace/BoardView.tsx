/**
 * Kanban board over the workspace's configured statuses. Moving a card uses a
 * "Move" menu (works with a screen reader); there is no drag and drop.
 */

import React, {useMemo} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow, TaskStatus} from '../api/schemas';
import {usePickerContext} from '../pickers/TaskPickerFields';

import {boardColumns, dueLabel, isClosed} from './logic';
import {Avatar, Skeleton} from './ui';
import type {useTaskActions} from './useTaskActions';
import type {useTaskList} from './useTaskList';

interface Props {
  scope: ConfirmedScope;
  projectId: string | null;
  list: ReturnType<typeof useTaskList>;
  actions: ReturnType<typeof useTaskActions>;
  onOpen: (taskId: string) => void;
  onMove: (task: TaskRow) => void;
}

export function BoardView({scope, projectId, list, actions, onOpen, onMove}: Props): React.JSX.Element {
  const tokens = useTheme();
  const {width} = useWindowDimensions();
  const context = usePickerContext(scope, projectId, true);
  const columnWidth = Math.min(300, Math.round(width * 0.8));

  const columns = useMemo(() => {
    const rows = list.items.map(t => {
      const status = actions.statusOverride[t.id];
      return status != null ? {...t, status, statusId: status.id} : t;
    });
    return boardColumns((context.data?.statuses ?? []) as TaskStatus[], rows);
  }, [context.data, list.items, actions.statusOverride]);

  if (list.status === 'loading' || (context.status === 'loading' && list.items.length === 0)) {
    return <Skeleton rows={5} />;
  }
  if (list.status !== 'ready' && list.items.length === 0 && list.status !== 'disabled') {
    return <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />;
  }
  if (columns.length === 0) {
    return <ScreenState kind="empty" message="This workspace has no task statuses to show as columns." />;
  }

  return (
    <View style={styles.flex}>
      <ScrollView horizontal snapToInterval={columnWidth + spacing.sm} decelerationRate="fast" contentContainerStyle={styles.board}>
        {columns.map(col => (
          <View key={col.status.id} style={[styles.column, {width: columnWidth, backgroundColor: tokens.surfaceElevated}]}>
            <View style={styles.columnHead} accessible accessibilityRole="header" accessibilityLabel={`${col.status.name}, ${col.tasks.length} tasks`}>
              <Text variant="labelSm" numberOfLines={1} style={styles.shrink}>
                {col.status.name}
              </Text>
              <Text variant="caption" color="muted">
                {col.tasks.length}
                {list.hasMore ? '+' : ''}
              </Text>
            </View>
            <FlatList
              data={col.tasks}
              keyExtractor={t => t.id}
              contentContainerStyle={styles.cards}
              nestedScrollEnabled
              ListEmptyComponent={
                <Text variant="caption" color="muted" style={styles.emptyColumn}>
                  No tasks
                </Text>
              }
              renderItem={({item}) => {
                const due = isClosed(item) ? null : dueLabel(item);
                const assignee = item.assignments?.[0];
                return (
                  <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
                    <Pressable onPress={() => onOpen(item.id)} accessibilityRole="button" accessibilityLabel={item.title} style={styles.cardMain}>
                      <Text variant="bodySm" numberOfLines={3}>
                        {item.title}
                      </Text>
                    </Pressable>
                    <View style={styles.cardFoot}>
                      <View style={styles.facts}>
                        {assignee != null && <Avatar name={assignee.user?.displayName} url={assignee.user?.avatarUrl} size={20} />}
                        {due != null && (
                          <Text variant="caption" color={due.overdue ? 'danger' : 'secondary'}>
                            {due.text}
                          </Text>
                        )}
                        {(item.priority === 'URGENT' || item.priority === 'HIGH') && (
                          <Text variant="caption" color={item.priority === 'URGENT' ? 'danger' : 'warning'}>
                            {item.priority === 'URGENT' ? 'Urgent' : 'High'}
                          </Text>
                        )}
                      </View>
                      {actions.canUpdate && (
                        <Pressable onPress={() => onMove(item)} accessibilityRole="button" accessibilityLabel={`Move ${item.title}`} style={styles.move}>
                          <Text variant="caption" color="brand">
                            Move
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                );
              }}
            />
          </View>
        ))}
      </ScrollView>
      {list.hasMore && <Button label={list.loadingMore ? 'Loading…' : `Load more (${list.items.length} of ${list.total ?? '…'})`} variant="ghost" onPress={list.loadMore} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  shrink: {flexShrink: 1},
  board: {padding: spacing.sm, gap: spacing.sm},
  column: {borderRadius: radius.lg},
  columnHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, minHeight: 40},
  cards: {paddingHorizontal: spacing.sm, paddingBottom: 80, gap: spacing.sm},
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingLeft: spacing.md},
  cardMain: {minHeight: 44, justifyContent: 'center', paddingTop: spacing.sm, paddingRight: spacing.md},
  cardFoot: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  facts: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1},
  move: {minWidth: 56, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  emptyColumn: {textAlign: 'center', paddingVertical: spacing.base},
});
