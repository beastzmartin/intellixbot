/**
 * The one task row used by every list. Line one is the title; line two shows at
 * most three facts (due date, status when asked, project). Priority is shown by
 * the completion ring and, for high and urgent, a short word.
 */

import React, {useRef} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {Swipeable} from 'react-native-gesture-handler';

import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {TaskRow} from '../api/schemas';
import {dueLabel, isClosed} from '../workspace/logic';
import {Avatar, CompletionCircle, Icon, IconButton} from '../workspace/ui';

export interface TaskRowActions {
  /** Present only when the person may complete or reopen this row. */
  onToggleDone?: ((task: TaskRow) => void) | undefined;
  /** Quick actions (reschedule, status); also reachable by swiping. */
  onMore?: ((task: TaskRow) => void) | undefined;
}

interface Props extends TaskRowActions {
  task: TaskRow;
  onPress: (taskId: string) => void;
  showProject?: boolean;
  showStatus?: boolean;
  /** Optimistic completion state while a write is in flight. */
  done?: boolean | undefined;
  /** Repo unit 10 multi-select: when set, a tap toggles selection instead of opening the task. */
  selection?: {active: boolean; selected: boolean; onToggle: (taskId: string) => void; onStart: (taskId: string) => void} | undefined;
}

export function TaskRowItem({task, onPress, showProject = true, showStatus = true, done, selection, onToggleDone, onMore}: Props): React.JSX.Element {
  const tokens = useTheme();
  const swipe = useRef<Swipeable>(null);
  const completed = done ?? isClosed(task);
  const due = completed ? null : dueLabel(task);
  const selecting = selection?.active === true;
  const urgent = task.priority === 'URGENT' ? tokens.semanticDanger : task.priority === 'HIGH' ? tokens.semanticWarning : null;
  const assignee = task.assignments?.[0];
  const extra = (task.assignments?.length ?? 0) - 1;
  const status = showStatus ? task.status?.name : undefined;
  const project = showProject ? task.project?.name : undefined;

  const row = (
    <View style={[styles.row, {backgroundColor: selection?.selected === true ? tokens.brandSubtle : tokens.surface, borderBottomColor: tokens.hairline}]}>
      {selecting ? (
        <View style={styles.selectHit} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View style={[styles.select, {borderColor: selection.selected ? tokens.brandFill : tokens.textMuted, backgroundColor: selection.selected ? tokens.brandFill : 'transparent'}]}>
            {selection.selected && <Icon name="check" color={tokens.textOnBrand} size={14} />}
          </View>
        </View>
      ) : (
        <CompletionCircle done={completed} title={task.title} tint={urgent ?? undefined} disabled={onToggleDone == null} onPress={() => onToggleDone?.(task)} />
      )}

      <Pressable
        onPress={() => (selecting ? selection.onToggle(task.id) : onPress(task.id))}
        onLongPress={selection != null && !selecting ? () => selection.onStart(task.id) : undefined}
        style={({pressed}) => [styles.body, pressed && {backgroundColor: tokens.surfacePressed}]}
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? {checked: selection.selected} : {}}
        accessibilityLabel={[task.title, task.priority === 'URGENT' ? 'urgent' : task.priority === 'HIGH' ? 'high priority' : null, due != null ? `${due.overdue ? 'overdue, ' : 'due '}${due.text}` : null, status].filter(Boolean).join(', ')}
        accessibilityHint={selection != null && !selecting ? 'Long press to select several tasks' : undefined}
      >
        <Text variant="bodyMd" color={completed ? 'muted' : 'primary'} numberOfLines={2} style={completed ? styles.struck : undefined}>
          {task.title}
        </Text>
        {(due != null || urgent != null || status != null || project != null) && (
          <View style={styles.meta}>
            {due != null && (
              <View style={styles.due}>
                <Icon name="calendar" color={due.overdue ? tokens.semanticDanger : tokens.textMuted} size={12} />
                <Text variant="caption" color={due.overdue ? 'danger' : 'secondary'}>
                  {due.text}
                </Text>
              </View>
            )}
            {urgent != null && !completed && (
              <Text variant="caption" style={{color: urgent}}>
                {task.priority === 'URGENT' ? 'Urgent' : 'High'}
              </Text>
            )}
            {status != null && (
              <Text variant="caption" color="muted" numberOfLines={1}>
                {status}
              </Text>
            )}
            {project != null && (
              <Text variant="caption" color="muted" numberOfLines={1} style={styles.project}>
                {project}
              </Text>
            )}
          </View>
        )}
      </Pressable>

      {assignee != null && (
        <View style={styles.people}>
          <Avatar name={assignee.user?.displayName} url={assignee.user?.avatarUrl} />
          {extra > 0 && (
            <Text variant="caption" color="muted">
              +{extra}
            </Text>
          )}
        </View>
      )}
      {onMore != null && !selecting ? <IconButton icon="more" label={`Quick actions for ${task.title}`} color={tokens.textMuted} onPress={() => onMore(task)} /> : <View style={styles.end} />}
    </View>
  );

  if (onMore == null || selecting) {
    return row;
  }

  const action = (label: string, color: string, text: string, run: () => void): React.JSX.Element => (
    <Pressable
      onPress={() => {
        swipe.current?.close();
        run();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.swipeAction, {backgroundColor: color}]}
    >
      <Text variant="labelSm" style={{color: text}}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <Swipeable
      ref={swipe}
      renderRightActions={() => (
        <View style={styles.swipeRow}>
          {action('Actions', tokens.textPrimary, tokens.textInverse, () => onMore(task))}
          {onToggleDone != null && action(completed ? 'Reopen' : 'Complete', tokens.brandFill, tokens.textOnBrand, () => onToggleDone(task))}
        </View>
      )}
    >
      {row}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, paddingLeft: spacing.xs},
  selectHit: {width: 44, alignItems: 'center'},
  select: {width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  body: {flex: 1, paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, marginLeft: -spacing.xs, borderRadius: radius.sm, justifyContent: 'center', minHeight: 56, gap: 2},
  struck: {textDecorationLine: 'line-through'},
  meta: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  due: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  project: {flexShrink: 1},
  people: {flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: spacing.sm},
  end: {width: spacing.base},
  swipeRow: {flexDirection: 'row'},
  swipeAction: {width: 88, alignItems: 'center', justifyContent: 'center'},
});
