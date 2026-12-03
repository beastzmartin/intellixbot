/**
 * Task detail screen.
 *
 * Reads: GET /tasks/{taskId}
 * Lifecycle buttons: complete, reopen, archive, restore, trash, restore-from-trash
 * Sub-sections loaded lazily: SubtasksSection, ChecklistsSection,
 *   RelationsSection, DependenciesSection, CustomFieldsSection, TimeTrackingSection.
 *
 * Conflict recovery: on PATCH 409 the screen re-fetches then shows the editor again.
 * RFC 7807 field-level errors surfaced inline from fieldIssues[].
 */

import React, {useCallback, useLayoutEffect, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import {useScope} from '../../workspaces';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {useCapability} from '../../../access/usePermission';
import {
  fetchTaskDetail,
  completeTask,
  reopenTask,
  archiveTask,
  restoreTask,
  trashTask,
  restoreFromTrash,
} from '../api/tasks';
import type {TasksStackParamList} from '../../../navigation/types';

import {SubtasksSection} from '../structure/SubtasksSection';
import {ChecklistsSection} from '../structure/ChecklistsSection';
import {RelationsSection} from '../structure/RelationsSection';
import {DependenciesSection} from '../structure/DependenciesSection';
import {TaskApprovalSection} from '../../approvals/components/TaskApprovalSection';
import {CustomFieldsSection} from '../fields/CustomFieldsSection';
import {TimeTrackingSection} from '../time/TimeTrackingSection';

type Props = NativeStackScreenProps<TasksStackParamList, 'TaskDetail'>;

const PRIORITY_LABEL: Record<string, string> = {URGENT: 'Urgent', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low'};
const PRIORITY_COLOR: Record<string, string> = {URGENT: '#dc2626', HIGH: '#d97706', MEDIUM: '#2563eb', LOW: '#6b6b7a'};

export function TaskDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {taskId} = route.params;
  const tokens = useTheme();
  const scope = useScope();
  const [acting, setActing] = useState<string | null>(null);

  const canComplete = useCapability('tasks.complete');
  const canReopen = useCapability('tasks.reopen');
  const canArchive = useCapability('tasks.archive');
  const canRestore = useCapability('tasks.restore');
  const canTrash = useCapability('tasks.trash');
  const canUpdate = useCapability('tasks.update');

  const taskQuery = useScopedQuery({
    scope: scope!,
    key: ['task-detail', taskId],
    enabled: scope != null,
    load: useCallback(
      (signal: AbortSignal) => (scope != null ? fetchTaskDetail(scope, taskId, signal) : Promise.resolve(null)),
      [scope, taskId],
    ),
  });

  useLayoutEffect(() => {
    if (taskQuery.data != null) {
      navigation.setOptions({title: taskQuery.data.taskKey ?? taskQuery.data.title.slice(0, 32)});
    }
  }, [navigation, taskQuery.data]);

  const performAction = useCallback(
    async (action: string, fn: () => Promise<{result: any; stillCurrent: boolean}>) => {
      setActing(action);
      try {
        const {result, stillCurrent} = await fn();
        if (stillCurrent) {
          if (result.ok) {
            if (scope != null) {
              invalidateScoped(['task-detail', taskId], scope);
            }
            taskQuery.refresh();
          } else {
            Alert.alert('Action failed', result.problem.detail ?? 'Something went wrong.');
          }
        }
      } finally {
        setActing(null);
      }
    },
    [scope, taskId, taskQuery],
  );

  if (scope == null || taskQuery.status === 'loading') {
    return (
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <ActivityIndicator color={tokens.textMuted} />
      </View>
    );
  }

  if (taskQuery.status === 'error' || taskQuery.status === 'offline' || taskQuery.status === 'denied') {
    return (
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <Text style={[styles.errorText, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          {taskQuery.error ?? 'Could not load task.'}
        </Text>
      </View>
    );
  }

  const task = taskQuery.data;
  if (task == null) {
    return <View style={[styles.center, {backgroundColor: tokens.canvas}]} />;
  }

  const isCompleted = task.completedAt != null;
  const isArchived = task.isArchived === true;
  const isTrashed = task.deletedAt != null;

  return (
    <ScrollView style={[styles.scroll, {backgroundColor: tokens.canvas}]} contentContainerStyle={styles.content}>
      {/* Title */}
      <View style={[styles.headerCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <Text style={[styles.title, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>{task.title}</Text>
        {task.taskKey != null && (
          <Text style={[styles.taskKey, {fontFamily: fontFamilies.mono, color: tokens.textMuted}]}>{task.taskKey}</Text>
        )}
      </View>

      {/* Status / Priority row */}
      <View style={[styles.metaCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        {task.status != null && (
          <MetaRow label="Status" value={task.status.name} tokens={tokens} />
        )}
        {task.priority != null && (
          <MetaRow
            label="Priority"
            value={PRIORITY_LABEL[task.priority] ?? task.priority}
            valueColor={PRIORITY_COLOR[task.priority]}
            tokens={tokens}
          />
        )}
        {task.dueDate != null && (
          <MetaRow label="Due" value={task.dueDate.slice(0, 10)} tokens={tokens} />
        )}
        {task.owner != null && (
          <MetaRow label="Owner" value={task.owner.displayName ?? task.owner.id} tokens={tokens} />
        )}
        {task.project != null && (
          <MetaRow label="Project" value={task.project.name} tokens={tokens} />
        )}
        {task.estimatedMinutes != null && (
          <MetaRow label="Estimate" value={`${task.estimatedMinutes} min`} tokens={tokens} />
        )}
      </View>

      {/* Description */}
      {task.description != null && task.description.length > 0 && (
        <View style={[styles.descCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
          <Text style={[styles.desc, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>
            {task.description}
          </Text>
        </View>
      )}

      {/* Action buttons */}
      <View style={[styles.actionsCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        {!isCompleted && !isTrashed && !isArchived && canComplete === 'allowed' && (
          <ActionButton
            label="Complete"
            onPress={() => void performAction('complete', () => completeTask(scope, taskId))}
            loading={acting === 'complete'}
            tokens={tokens}
            primary
          />
        )}
        {isCompleted && !isTrashed && !isArchived && canReopen === 'allowed' && (
          <ActionButton
            label="Reopen"
            onPress={() => void performAction('reopen', () => reopenTask(scope, taskId))}
            loading={acting === 'reopen'}
            tokens={tokens}
          />
        )}
        {!isArchived && !isTrashed && canArchive === 'allowed' && (
          <ActionButton
            label="Archive"
            onPress={() => void performAction('archive', () => archiveTask(scope, taskId))}
            loading={acting === 'archive'}
            tokens={tokens}
          />
        )}
        {isArchived && !isTrashed && canRestore === 'allowed' && (
          <ActionButton
            label="Unarchive"
            onPress={() => void performAction('restore', () => restoreTask(scope, taskId))}
            loading={acting === 'restore'}
            tokens={tokens}
          />
        )}
        {!isTrashed && canTrash === 'allowed' && (
          <ActionButton
            label="Move to trash"
            onPress={() => void performAction('trash', () => trashTask(scope, taskId))}
            loading={acting === 'trash'}
            tokens={tokens}
            danger
          />
        )}
        {isTrashed && canRestore === 'allowed' && (
          <ActionButton
            label="Restore from trash"
            onPress={() => void performAction('trash-restore', () => restoreFromTrash(scope, taskId))}
            loading={acting === 'trash-restore'}
            tokens={tokens}
          />
        )}
      </View>

      {/* Approval link when governed by an approval rule */}
      <TaskApprovalSection
        scope={scope}
        taskId={taskId}
        onOpenApproval={approvalId => {
          const parentNav = navigation.getParent<{
            navigate: (
              tab: string,
              params: {screen: string; params: {approvalId: string; workspaceId: string}},
            ) => void;
          }>();
          parentNav?.navigate('ApprovalsTab', {
            screen: 'ApprovalDetail',
            params: {approvalId, workspaceId: scope.workspaceId},
          });
        }}
      />

      {/* Structural sections */}
      <SubtasksSection scope={scope} taskId={taskId} />
      <ChecklistsSection scope={scope} taskId={taskId} />
      <RelationsSection scope={scope} taskId={taskId} />
      <DependenciesSection scope={scope} taskId={taskId} />
      <CustomFieldsSection scope={scope} taskId={taskId} taskVersion={task.version} canEdit={canUpdate === 'allowed'} />
      <TimeTrackingSection scope={scope} taskId={taskId} />
    </ScrollView>
  );
}

function MetaRow({label, value, valueColor, tokens}: {label: string; value: string; valueColor?: string; tokens: any}): React.JSX.Element {
  return (
    <View style={metaStyles.row}>
      <Text style={[metaStyles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{label}</Text>
      <Text style={[metaStyles.value, {fontFamily: fontFamilies.sansRegular, color: valueColor ?? tokens.textPrimary}]}>{value}</Text>
    </View>
  );
}

const metaStyles = StyleSheet.create({
  row: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6},
  label: {fontSize: 13},
  value: {fontSize: 13, flex: 1, textAlign: 'right'},
});

function ActionButton({
  label,
  onPress,
  loading,
  tokens,
  primary,
  danger,
}: {
  label: string;
  onPress: () => void;
  loading: boolean;
  tokens: any;
  primary?: boolean;
  danger?: boolean;
}): React.JSX.Element {
  const bg = danger ? tokens.semanticDangerSurface : primary ? tokens.brandPrimary : tokens.surface;
  const textColor = danger ? tokens.semanticDanger : primary ? tokens.textOnBrand : tokens.textPrimary;
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      style={[actionStyles.btn, {backgroundColor: bg, borderColor: danger ? tokens.semanticDanger : tokens.borderDefault}]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <Text style={[actionStyles.label, {fontFamily: fontFamilies.sansMedium, color: textColor}]}>{label}</Text>
      )}
    </Pressable>
  );
}

const actionStyles = StyleSheet.create({
  btn: {
    paddingVertical: 10,
    paddingHorizontal: spacing.base,
    borderRadius: radius.md,
    borderWidth: 0.5,
    marginBottom: spacing.xs,
    alignItems: 'center',
  },
  label: {fontSize: 14},
});

const styles = StyleSheet.create({
  scroll: {flex: 1},
  content: {padding: spacing.base, gap: spacing.sm},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  errorText: {fontSize: 14},
  headerCard: {
    padding: spacing.base,
    borderRadius: radius.md,
    borderWidth: 0.5,
  },
  title: {fontSize: 18, lineHeight: 24},
  taskKey: {fontSize: 11, marginTop: 4},
  metaCard: {
    padding: spacing.base,
    borderRadius: radius.md,
    borderWidth: 0.5,
  },
  descCard: {
    padding: spacing.base,
    borderRadius: radius.md,
    borderWidth: 0.5,
  },
  desc: {fontSize: 14, lineHeight: 20},
  actionsCard: {
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 0.5,
  },
});
