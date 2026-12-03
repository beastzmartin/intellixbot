/**
 * Reusable task row for all list views.
 * Renders title, priority chip, status badge, assignees, and due-date indicator.
 * No computed state: everything comes from the TaskRow server shape.
 */

import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {TaskRow} from '../api/schemas';

const PRIORITY_COLOR: Record<string, string> = {
  URGENT: '#dc2626',
  HIGH: '#d97706',
  MEDIUM: '#2563eb',
  LOW: '#6b6b7a',
};

function formatDueDate(dueDate: string | null | undefined, isAllDay: boolean | null | undefined): string | null {
  if (dueDate == null) {
    return null;
  }
  try {
    const d = new Date(dueDate);
    const now = new Date();
    const todayStr = now.toDateString();
    const dStr = d.toDateString();
    if (dStr === todayStr) {
      if (isAllDay) {
        return 'Today';
      }
      return `Today ${d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`;
    }
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (dStr === tomorrow.toDateString()) {
      return 'Tomorrow';
    }
    return d.toLocaleDateString([], {month: 'short', day: 'numeric'});
  } catch {
    return null;
  }
}

function isPastDue(dueDate: string | null | undefined): boolean {
  if (dueDate == null) {
    return false;
  }
  try {
    return new Date(dueDate) < new Date();
  } catch {
    return false;
  }
}

interface Props {
  task: TaskRow;
  onPress: (taskId: string) => void;
  showProject?: boolean;
  /** Repo unit 10 multi-select: when set, a tap toggles selection instead of opening the task. */
  selection?: {active: boolean; selected: boolean; onToggle: (taskId: string) => void; onStart: (taskId: string) => void} | undefined;
}

export function TaskRowItem({task, onPress, showProject = true, selection}: Props): React.JSX.Element {
  const tokens = useTheme();
  const dueDateLabel = formatDueDate(task.dueDate, task.isAllDay);
  const overdue = isPastDue(task.dueDate) && task.completedAt == null;
  const isCompleted = task.completedAt != null;

  return (
    <Pressable
      onPress={() => (selection?.active === true ? selection.onToggle(task.id) : onPress(task.id))}
      onLongPress={selection != null && !selection.active ? () => selection.onStart(task.id) : undefined}
      style={({pressed}) => [styles.row, {backgroundColor: pressed || selection?.selected === true ? tokens.surfaceElevated : tokens.surface, borderBottomColor: tokens.hairline}]}
      accessibilityRole={selection?.active === true ? 'checkbox' : 'button'}
      accessibilityState={selection?.active === true ? {checked: selection.selected} : {}}
      accessibilityLabel={task.title}
      accessibilityHint={selection != null && !selection.active ? 'Long press to select several tasks' : undefined}
    >
      {selection?.active === true && (
        <View style={styles.checkWrap}>
          <View style={[styles.check, {borderColor: selection.selected ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: selection.selected ? tokens.brandPrimary : 'transparent'}]} />
        </View>
      )}
      <View style={[styles.priorityBar, {backgroundColor: task.priority ? (PRIORITY_COLOR[task.priority] ?? tokens.borderSubtle) : tokens.borderSubtle}]} />

      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text
            style={[
              styles.title,
              {
                fontFamily: fontFamilies.sansRegular,
                color: isCompleted ? tokens.textMuted : tokens.textPrimary,
                textDecorationLine: isCompleted ? 'line-through' : 'none',
              },
            ]}
            numberOfLines={2}
          >
            {task.title}
          </Text>
        </View>

        <View style={styles.meta}>
          {task.status != null && (
            <View style={[styles.statusChip, {borderColor: tokens.borderDefault}]}>
              <Text style={[styles.metaText, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>
                {task.status.name}
              </Text>
            </View>
          )}
          {showProject && task.project != null && (
            <Text style={[styles.metaText, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]} numberOfLines={1}>
              {task.project.name}
            </Text>
          )}
          {dueDateLabel != null && (
            <Text style={[styles.metaText, {fontFamily: fontFamilies.sansRegular, color: overdue ? tokens.semanticDanger : tokens.textMuted}]}>
              {dueDateLabel}
            </Text>
          )}
        </View>
      </View>

      {task.taskKey != null && (
        <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textDisabled}]}>{task.taskKey}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderBottomWidth: 0.5,
    minHeight: 56,
  },
  checkWrap: {width: 44, alignItems: 'center', justifyContent: 'center'},
  check: {width: 20, height: 20, borderRadius: 4, borderWidth: 1.5},
  priorityBar: {
    width: 3,
    borderRadius: 0,
  },
  body: {
    flex: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.base,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  title: {
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 4,
  },
  statusChip: {
    borderWidth: 0.5,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  metaText: {
    fontSize: 11,
  },
  taskKey: {
    fontSize: 10,
    paddingRight: spacing.sm,
    alignSelf: 'center',
  },
});
