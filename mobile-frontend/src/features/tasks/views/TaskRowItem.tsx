/**
 * The one task row used by every list: left completion or distinct selection
 * control, primary title + right-aligned due label when space allows, and one
 * restrained secondary line for project, assignee, priority icon, and counts.
 */

import React, {useRef} from 'react';
import {Pressable, StyleSheet, View, useWindowDimensions} from 'react-native';
import {Swipeable} from 'react-native-gesture-handler';

import {prefetchScoped} from '../../../api/scoped';
import {Avatar, AvatarStack} from '../../../design/components/Avatar';
import {CompletionCircle} from '../../../design/components/CompletionCircle';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useOptionalScope} from '../../workspaces';
import type {TaskRow} from '../api/schemas';
import {fetchTaskDetail} from '../api/tasks';
import {checklistProgress, dueLabel, explicitDueText, isClosed} from '../workspace/logic';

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
  const scope = useOptionalScope();
  const {fontScale} = useWindowDimensions();
  const swipe = useRef<Swipeable>(null);
  const completed = done ?? isClosed(task);
  const due = completed ? null : dueLabel(task);
  const dueText = due != null ? explicitDueText(due) : null;
  const dueOnTopLine = due != null && fontScale < 1.3;
  const selecting = selection?.active === true;
  const selected = selecting && selection.selected;
  const urgentColor = task.priority === 'URGENT' ? tokens.semanticDanger : task.priority === 'HIGH' ? tokens.semanticWarning : null;
  const priorityLabel = task.priority === 'URGENT' ? 'Urgent priority' : task.priority === 'HIGH' ? 'High priority' : null;
  const assignments = task.assignments ?? [];
  const assignee = assignments[0];
  const assigneeName = assignee?.user?.displayName?.trim().split(/\s+/)[0] ?? null;
  const status = showStatus ? task.status?.name : undefined;
  const project = showProject ? task.project?.name : undefined;
  const checklists = checklistProgress(task);
  const subtaskCount = task._count?.subtasks ?? 0;
  const commentCount = task._count?.comments ?? 0;
  const attachmentCount = task._count?.attachments ?? 0;
  const hasSecondaryMeta =
    (urgentColor != null && !completed) ||
    (!dueOnTopLine && due != null) ||
    project != null ||
    assigneeName != null ||
    status != null ||
    checklists != null ||
    subtaskCount > 0 ||
    commentCount > 0 ||
    attachmentCount > 0;

  const rowBg = selected ? tokens.selectionSurface : selecting ? tokens.surfaceSecondary : tokens.canvas;

  const row = (
    <View
      style={[
        styles.row,
        selecting && styles.rowSelecting,
        {
          backgroundColor: rowBg,
          borderBottomColor: tokens.hairline,
          borderLeftColor: selected ? tokens.brandFill : selecting ? tokens.borderDefault : 'transparent',
        },
      ]}
    >
      {selecting ? (
        <View style={styles.selectHit} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View
            style={[
              styles.selectBox,
              {
                borderColor: selected ? tokens.brandFill : tokens.borderStrong,
                backgroundColor: selected ? tokens.brandFill : tokens.canvas,
              },
            ]}
          >
            {selected && <Icon name="check" color={tokens.textOnBrand} size={13} />}
          </View>
        </View>
      ) : (
        <CompletionCircle done={completed} title={task.title} tint={urgentColor ?? undefined} disabled={onToggleDone == null} onPress={() => onToggleDone?.(task)} />
      )}

      <Pressable
        onPress={() => (selecting ? selection.onToggle(task.id) : onPress(task.id))}
        // Start loading the detail as the finger lands, so it is usually ready when the screen opens
        onPressIn={() => {
          if (!selecting && scope != null) {
            void prefetchScoped(scope, ['task-detail', task.id], signal => fetchTaskDetail(scope, task.id, signal));
          }
        }}
        onLongPress={selection != null && !selecting ? () => selection.onStart(task.id) : undefined}
        style={({pressed}) => [styles.body, pressed && {backgroundColor: tokens.surfacePressed}]}
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? {checked: selected} : {}}
        accessibilityLabel={[
          task.title,
          priorityLabel,
          due != null ? dueText : null,
          project,
          assigneeName != null ? `assigned to ${assigneeName}` : null,
          status,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={selection != null && !selecting ? 'Long press to select several tasks' : undefined}
      >
        <View style={styles.topLine}>
          <Text variant="bodyMd" color={completed ? 'muted' : 'primary'} numberOfLines={2} style={[styles.title, completed ? styles.struck : undefined]}>
            {task.title}
          </Text>
          {dueOnTopLine && dueText != null && (
            <View style={styles.dueTop}>
              <Icon name={due.overdue ? 'alert' : 'calendar'} color={due.overdue ? tokens.semanticDanger : tokens.textMuted} size={12} />
              <Text variant="monoSm" color={due.overdue ? 'danger' : 'secondary'} numberOfLines={1}>
                {dueText}
              </Text>
            </View>
          )}
        </View>

        {hasSecondaryMeta && (
          <View style={styles.meta}>
            {urgentColor != null && !completed && priorityLabel != null && (
              <View style={styles.priorityWrap} accessible accessibilityLabel={priorityLabel}>
                <Icon name={task.priority === 'URGENT' ? 'alert' : 'chevron-up'} color={urgentColor} size={13} />
              </View>
            )}
            {!dueOnTopLine && due != null && dueText != null && (
              <View style={styles.dueInline}>
                <Icon name={due.overdue ? 'alert' : 'calendar'} color={due.overdue ? tokens.semanticDanger : tokens.textMuted} size={12} />
                <Text variant="monoSm" color={due.overdue ? 'danger' : 'secondary'} numberOfLines={1}>
                  {dueText}
                </Text>
              </View>
            )}
            {project != null && (
              <Text variant="caption" color="secondary" numberOfLines={1} style={styles.project}>
                {project}
              </Text>
            )}
            {assigneeName != null && (
              <Text variant="caption" color="muted" numberOfLines={1} style={styles.assignee}>
                {assignments.length > 1 ? `${assigneeName} +${assignments.length - 1}` : assigneeName}
              </Text>
            )}
            {status != null && (
              <Text variant="caption" color="muted" numberOfLines={1} style={styles.status}>
                {status}
              </Text>
            )}
            {checklists != null ? (
              <View style={styles.counter} accessible accessibilityLabel={`${checklists.done} of ${checklists.total} checklist items`}>
                <Icon name="list-checks" color={tokens.textMuted} size={12} />
                <Text variant="monoSm" color="muted">
                  {checklists.done}/{checklists.total}
                </Text>
              </View>
            ) : (
              subtaskCount > 0 && (
                <View style={styles.counter} accessible accessibilityLabel={`${subtaskCount} subtasks`}>
                  <Icon name="list-checks" color={tokens.textMuted} size={12} />
                  <Text variant="monoSm" color="muted">
                    {subtaskCount}
                  </Text>
                </View>
              )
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
        )}
      </Pressable>

      {assignee != null && (
        <View style={styles.people}>
          {assignments.length > 1 ? (
            <AvatarStack
              items={assignments.map(a => ({id: a.userId, name: a.user?.displayName, url: a.user?.avatarUrl}))}
              max={3}
              size="xs"
              ringColor={rowBg}
            />
          ) : (
            <Avatar name={assignee.user?.displayName} url={assignee.user?.avatarUrl} size="sm" />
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    borderBottomWidth: hairlineWidth,
    borderLeftWidth: 3,
    paddingLeft: spacing.xs,
  },
  rowSelecting: {
    paddingLeft: spacing.xs,
  },
  selectHit: {width: 40, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  selectBox: {width: 20, height: 20, borderRadius: radius.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  body: {flex: 1, minWidth: 0, paddingVertical: spacing.sm, paddingHorizontal: spacing.xs, marginLeft: -spacing.xs, borderRadius: radius.sm, justifyContent: 'center', minHeight: 56, gap: 3},
  topLine: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm},
  title: {flex: 1, minWidth: 0},
  struck: {textDecorationLine: 'line-through'},
  dueTop: {flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0, paddingTop: 2},
  dueInline: {flexDirection: 'row', alignItems: 'center', gap: 4},
  meta: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm},
  priorityWrap: {alignItems: 'center', justifyContent: 'center'},
  counter: {flexDirection: 'row', alignItems: 'center', gap: 3},
  project: {flexShrink: 1},
  assignee: {flexShrink: 1},
  status: {flexShrink: 1},
  people: {flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: spacing.sm},
  end: {width: spacing.base},
  swipeRow: {flexDirection: 'row'},
  swipeAction: {width: 88, alignItems: 'center', justifyContent: 'center'},
});
