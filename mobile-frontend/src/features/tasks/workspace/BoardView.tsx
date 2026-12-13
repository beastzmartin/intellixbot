/**
 * Kanban board over the workspace's configured statuses. Moving a card uses a
 * "Move" menu (works with a screen reader); cards allocate generous room for
 * title, assignee, deadline, and checklist/subtask progress.
 */

import React, {useMemo} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';

import {Avatar} from '../../../design/components/Avatar';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow, TaskStatus} from '../api/schemas';
import {usePickerContext} from '../pickers/TaskPickerFields';

import {boardColumns, checklistProgress, dueLabel, explicitDueText, isClosed} from './logic';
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
  const columnWidth = Math.min(316, Math.max(264, Math.round(width * 0.84)));

  const columns = useMemo(() => {
    const rows = list.items.map(t => {
      const status = actions.statusOverride[t.id];
      return status != null ? {...t, status, statusId: status.id} : t;
    });
    return boardColumns((context.data?.statuses ?? []) as TaskStatus[], rows);
  }, [context.data, list.items, actions.statusOverride]);

  if (list.status === 'loading' || (context.status === 'loading' && list.items.length === 0)) {
    return <SkeletonList rows={5} leading="circle" label="Loading task board" />;
  }
  if (list.status !== 'ready' && list.items.length === 0 && list.status !== 'disabled') {
    return <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />;
  }
  if (columns.length === 0) {
    return <ScreenState kind="empty" message="This workspace has no task statuses to show as columns." />;
  }

  const cardBg = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surface;

  return (
    <View style={styles.flex}>
      <ScrollView horizontal snapToInterval={columnWidth + spacing.sm} decelerationRate="fast" contentContainerStyle={styles.board}>
        {columns.map(col => (
          <View key={col.status.id} style={[styles.column, {width: columnWidth, backgroundColor: tokens.surfaceSecondary}]}>
            <View style={styles.columnHead} accessible accessibilityRole="header" accessibilityLabel={`${col.status.name}, ${col.tasks.length} tasks`}>
              <Text variant="labelSm" numberOfLines={1} style={styles.shrink}>
                {col.status.name}
              </Text>
              <View style={[styles.countBadge, {backgroundColor: tokens.surface}]}>
                <Text variant="monoSm" color="muted">
                  {col.tasks.length}
                  {list.hasMore ? '+' : ''}
                </Text>
              </View>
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
                const completed = isClosed(item);
                const due = completed ? null : dueLabel(item);
                const dueText = due != null ? explicitDueText(due) : null;
                const assignee = item.assignments?.[0];
                const assigneeName = assignee?.user?.displayName?.trim().split(/\s+/)[0] ?? null;
                const checklists = checklistProgress(item);
                const subtaskCount = item._count?.subtasks ?? 0;
                const commentCount = item._count?.comments ?? 0;
                const attachmentCount = item._count?.attachments ?? 0;
                const priorityLabel = item.priority === 'URGENT' ? 'Urgent priority' : item.priority === 'HIGH' ? 'High priority' : null;
                const priorityColor = item.priority === 'URGENT' ? tokens.semanticDanger : tokens.semanticWarning;

                return (
                  <View style={[styles.card, {backgroundColor: cardBg, borderColor: tokens.borderDefault}]}>
                    <Pressable
                      onPress={() => onOpen(item.id)}
                      accessibilityRole="button"
                      accessibilityLabel={[
                        item.title,
                        priorityLabel,
                        dueText,
                        assigneeName != null ? `assigned to ${assigneeName}` : null,
                        checklists != null ? `${checklists.done} of ${checklists.total} checklist items` : null,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      style={({pressed}) => [styles.cardMain, pressed && {backgroundColor: tokens.surfacePressed}]}
                    >
                      {(item.project?.name != null || item.taskKey != null || (priorityLabel != null && !completed)) && (
                        <View style={styles.cardTop}>
                          <Text variant="caption" color="secondary" numberOfLines={1} style={styles.projectText}>
                            {[item.project?.name, item.taskKey].filter(Boolean).join(' · ')}
                          </Text>
                          {priorityLabel != null && !completed && (
                            <View accessible accessibilityLabel={priorityLabel}>
                              <Icon name={item.priority === 'URGENT' ? 'alert' : 'chevron-up'} color={priorityColor} size={14} />
                            </View>
                          )}
                        </View>
                      )}

                      <Text variant="labelMd" color={completed ? 'muted' : 'primary'} numberOfLines={3} style={completed ? styles.struck : undefined}>
                        {item.title}
                      </Text>

                      {checklists != null ? (
                        <View style={styles.progressWrap}>
                          <View style={styles.progressMeta}>
                            <View style={styles.counter}>
                              <Icon name="list-checks" color={tokens.textSecondary} size={13} />
                              <Text variant="monoSm" color="secondary">
                                {checklists.done}/{checklists.total}
                              </Text>
                            </View>
                          </View>
                          <View style={[styles.progressTrack, {backgroundColor: tokens.chartTrack}]}>
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  backgroundColor: checklists.done === checklists.total ? tokens.semanticSuccess : tokens.brandFill,
                                  width: `${Math.round(checklists.ratio * 100)}%`,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      ) : (
                        (subtaskCount > 0 || commentCount > 0 || attachmentCount > 0) && (
                          <View style={styles.extraMeta}>
                            {subtaskCount > 0 && (
                              <View style={styles.counter}>
                                <Icon name="list-checks" color={tokens.textMuted} size={12} />
                                <Text variant="monoSm" color="muted">
                                  {subtaskCount} subtasks
                                </Text>
                              </View>
                            )}
                            {commentCount > 0 && (
                              <View style={styles.counter}>
                                <Icon name="message" color={tokens.textMuted} size={12} />
                                <Text variant="monoSm" color="muted">
                                  {commentCount}
                                </Text>
                              </View>
                            )}
                            {attachmentCount > 0 && (
                              <View style={styles.counter}>
                                <Icon name="paperclip" color={tokens.textMuted} size={12} />
                                <Text variant="monoSm" color="muted">
                                  {attachmentCount}
                                </Text>
                              </View>
                            )}
                          </View>
                        )
                      )}
                    </Pressable>

                    <View style={[styles.cardFoot, {borderTopColor: tokens.hairline}]}>
                      <View style={styles.facts}>
                        {assignee != null && (
                          <View style={styles.assigneeRow}>
                            <Avatar name={assignee.user?.displayName} url={assignee.user?.avatarUrl} size={22} />
                            {assigneeName != null && (
                              <Text variant="caption" color="secondary" numberOfLines={1} style={styles.assigneeName}>
                                {assigneeName}
                              </Text>
                            )}
                          </View>
                        )}
                        {dueText != null && (
                          <View style={styles.dueRow}>
                            <Icon name={due?.overdue ? 'alert' : 'calendar'} color={due?.overdue ? tokens.semanticDanger : tokens.textMuted} size={12} />
                            <Text variant="monoSm" color={due?.overdue ? 'danger' : 'secondary'} numberOfLines={1}>
                              {dueText}
                            </Text>
                          </View>
                        )}
                      </View>
                      {actions.canUpdate && (
                        <Pressable
                          onPress={() => onMove(item)}
                          accessibilityRole="button"
                          accessibilityLabel={`Move ${item.title}`}
                          hitSlop={4}
                          style={({pressed}) => [styles.move, pressed && {backgroundColor: tokens.surfacePressed}]}
                        >
                          <Text variant="labelSm" color="brand">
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
  columnHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, minHeight: 44},
  countBadge: {paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.sm},
  cards: {paddingHorizontal: spacing.sm, paddingBottom: 88, gap: spacing.sm},
  card: {borderRadius: radius.lg, borderWidth: hairlineWidth, overflow: 'hidden'},
  cardMain: {paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm, gap: spacing.xs},
  cardTop: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs},
  projectText: {flex: 1, minWidth: 0},
  struck: {textDecorationLine: 'line-through'},
  progressWrap: {gap: 4, paddingTop: spacing.xs},
  progressMeta: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  progressTrack: {height: 4, borderRadius: radius.full, overflow: 'hidden'},
  progressFill: {height: 4, borderRadius: radius.full},
  extraMeta: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: 2},
  cardFoot: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: spacing.md, paddingRight: spacing.xs, paddingVertical: spacing.xs, borderTopWidth: hairlineWidth, gap: spacing.sm},
  facts: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm},
  assigneeRow: {flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1},
  assigneeName: {flexShrink: 1},
  dueRow: {flexDirection: 'row', alignItems: 'center', gap: 4},
  counter: {flexDirection: 'row', alignItems: 'center', gap: 4},
  move: {minWidth: 52, minHeight: sizes.control.sm, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm},
  emptyColumn: {textAlign: 'center', paddingVertical: spacing.base},
});
