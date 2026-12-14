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

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {generateUuidV4} from '../../../infrastructure/offline/outboxQueue';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet, ConfirmActionSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Avatar} from '../../../design/components/Avatar';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonBlock, SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {radius, spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {realtimeClient, useRealtimeEventSubscription, type RealtimeDomainEvent} from '../../../infrastructure/realtime';
import type {TasksStackParamList} from '../../../navigation/types';
import {TaskApprovalSection} from '../../approvals/components/TaskApprovalSection';
import {useScope} from '../../workspaces';
import {detachTaskLabel, duplicateTask, patchTask, queryWorkspaceTasks, reparentTask} from '../api/collaboration';
import type {TaskDetail, TaskStatus} from '../api/schemas';
import {
  fetchTaskDetail,
  reopenTask,
  archiveTask,
  restoreTask,
  trashTask,
  restoreFromTrash,
} from '../api/tasks';
import {PRIORITY_OPTIONS, statusOptions} from '../collab/pickerState';
import {presenceNames, routeTaskEvent} from '../collab/taskRealtime';
import {DeadlinePicker} from '../deadlines/DeadlinePicker';
import {AssigneeSheet} from '../editor/AssigneeSheet';
import {EditTaskSheet} from '../editor/EditTaskSheet';
import {CustomFieldsSection} from '../fields/CustomFieldsSection';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../pickers/TaskPickerFields';
import {ChecklistsSection} from '../structure/ChecklistsSection';
import {DependenciesSection} from '../structure/DependenciesSection';
import {RelationsSection} from '../structure/RelationsSection';
import {SubtasksSection} from '../structure/SubtasksSection';
import {TimeTrackingSection} from '../time/TimeTrackingSection';
import {PRIORITY_NAMES, dueLabel, explicitDueText, isClosed} from '../workspace/logic';

import {ActivityTab, WatchersPanel} from './ActivityAndWatchers';
import {CommentsTab} from './CommentsTab';
import {CompletionSheet} from './CompletionSheet';
import {FilesTab} from './FilesTab';
import {LabelManagerSheet} from './LabelManagerSheet';
import {LocationPanel} from './LocationPanel';
import {ScheduleSection} from './ScheduleSection';

type Props = NativeStackScreenProps<TasksStackParamList, 'TaskDetail'>;

export type TaskDetailTab = 'details' | 'comments' | 'files' | 'activity';
const TABS: ReadonlyArray<{value: TaskDetailTab; label: string}> = [
  {value: 'details', label: 'Details'},
  {value: 'comments', label: 'Comments'},
  {value: 'files', label: 'Files'},
  {value: 'activity', label: 'Activity'},
];

export function TaskDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {taskId} = route.params;
  const [tab, setTab] = useState<TaskDetailTab>(route.params.tab ?? 'details');
  const [editing, setEditing] = useState(false);
  const [reparenting, setReparenting] = useState(false);
  const [managingLabels, setManagingLabels] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmTrashOpen, setConfirmTrashOpen] = useState(false);
  const [moreMeta, setMoreMeta] = useState(false);
  const [morePanels, setMorePanels] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [picking, setPicking] = useState<'status' | 'priority' | 'due' | 'assignees' | null>(null);
  const insets = useSafeAreaInsets();
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [viewerNames, setViewerNames] = useState<string[]>([]);
  const online = useIsOnline();
  const tokens = useTheme();
  const scope = useScope();
  const [acting, setActing] = useState<string | null>(null);
  // Kept until a copy arrived: tapping again after a lost answer returns that copy instead of making another
  const duplicateKey = useRef<string | null>(null);

  const canRead = useCapability('tasks.read');
  const canComplete = useCapability('tasks.complete');
  const canReopen = useCapability('tasks.reopen');
  const canArchive = useCapability('tasks.archive');
  const canRestore = useCapability('tasks.restore');
  const canTrash = useCapability('tasks.trash');
  const canUpdate = useCapability('tasks.update');
  const canAssign = useCapability('tasks.assign');
  const canDuplicate = useCapability('tasks.duplicate');
  const canStructure = useCapability('tasks.structure');
  const canLabel = useCapability('labels.attach');
  const canManageLabels = useCapability('labels.manage');

  const sameScope = scope != null && route.params.workspaceId === scope.workspaceId;
  const canReadTask = canRead === 'allowed';

  const taskQuery = useScopedQuery({
    scope: scope as NonNullable<typeof scope>, // `enabled` is false whenever scope is null
    key: ['task-detail', taskId],
    // A link for another workspace or without tasks.read never reads here.
    enabled: sameScope && canReadTask,
    load: useCallback(
      (signal: AbortSignal) => (scope != null ? fetchTaskDetail(scope, taskId, signal) : Promise.resolve(null)),
      [scope, taskId],
    ),
  });

  useLayoutEffect(() => {
    if (taskQuery.data != null) {
      const trashed = taskQuery.data.deletedAt != null;
      const archived = taskQuery.data.isArchived === true;
      const caps = taskQuery.data.actionCapabilities;
      const canEditHeader =
        canUpdate === 'allowed' &&
        !trashed &&
        !archived &&
        (caps != null ? caps.canUpdate === true : true);
      const headerButtons = (): React.JSX.Element => (
        <View style={styles.headerActions}>
          {canEditHeader && (
            <Button label="Edit" variant="ghost" size="sm" onPress={() => setEditing(true)} accessibilityLabel="Edit task" />
          )}
          <IconButton icon="more" label="More task actions" color={tokens.textPrimary} onPress={() => setMenu(true)} />
        </View>
      );
      navigation.setOptions({title: taskQuery.data.taskKey ?? 'Task', headerRight: headerButtons});
    }
  }, [navigation, taskQuery.data, canUpdate, tokens.textPrimary]);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Repo unit 10: join the task room for presence and task-scoped events; announce viewing.
  useEffect(() => {
    if (scope == null) {
      return;
    }
    const room = `task:${taskId}`;
    realtimeClient.joinChannel(room);
    realtimeClient.sendPresence('viewing:start', taskId);
    return () => {
      realtimeClient.sendPresence('viewing:stop', taskId);
      realtimeClient.leaveChannel(room);
    };
  }, [scope, taskId]);

  const refreshDetail = useCallback(() => {
    if (scope != null) {
      invalidateScoped(['task-detail', taskId], scope);
    }
    taskQuery.refresh();
  }, [scope, taskId, taskQuery]);

  const onTaskEvent = useCallback(
    (event: RealtimeDomainEvent) => {
      if (scope == null) {
        return;
      }
      const route2 = routeTaskEvent(event, taskId, scope.workspaceId);
      if (route2 == null) {
        return;
      }
      if (route2.name === 'comment.typing.changed') {
        setTypingNames(presenceNames(event, 'typingUsers', scope.accountId));
        return;
      }
      if (route2.name === 'task.viewers.changed') {
        setViewerNames(presenceNames(event, 'viewers', scope.accountId));
        return;
      }
      const keyFor = {detail: 'task-detail', comments: 'task-comments', attachments: 'task-attachments', activity: 'task-activity', watchers: 'task-watchers'} as const;
      for (const k of route2.refresh) {
        invalidateScoped([keyFor[k], taskId], scope);
      }
      if (route2.refresh.includes('detail')) {
        taskQuery.refresh();
      }
      // Lists showing this task (My Tasks, workload) re-read on next focus.
      invalidateScoped(['me-tasks'], scope);
      invalidateScoped(['workload'], scope);
    },
    [scope, taskId, taskQuery],
  );
  const eventPrefixes = useMemo(() => ['task.', 'comment.'], []);
  useRealtimeEventSubscription(scope, eventPrefixes, onTaskEvent);

  /** Opens an approval in the Approvals tab (the inbox from Part 8). */
  const openApproval = useCallback(
    (approvalId: string) => {
      if (scope == null) {
        return;
      }
      const parentNav = navigation.getParent<{
        navigate: (tab: string, params: {screen: string; params: {approvalId: string; workspaceId: string}}) => void;
      }>();
      parentNav?.navigate('ApprovalsTab', {screen: 'ApprovalDetail', params: {approvalId, workspaceId: scope.workspaceId}});
    },
    [navigation, scope],
  );

  const afterEdit = useCallback(() => {
    refreshDetail();
    if (scope != null) {
      invalidateScoped(['me-tasks'], scope);
      invalidateScoped(['workload'], scope);
      invalidateScoped(['task-activity', taskId], scope);
    }
  }, [refreshDetail, scope, taskId]);

  const performAction = useCallback(
    async (action: string, fn: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>) => {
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
            const p = result.problem as {code?: string; detail?: string} | undefined;
            if (p?.code === 'APPROVAL_SUBMITTED' || p?.code === 'APPROVAL_PENDING') {
              setNotice(p.detail ?? 'Sent for approval — waiting for reviewer decision.');
              taskQuery.refresh();
            } else {
              setNotice(p?.detail ?? 'Action failed. Please try again.');
            }
          }
        }
      } finally {
        setActing(null);
      }
    },
    [scope, taskId, taskQuery],
  );

  if (scope != null && route.params.workspaceId !== scope.workspaceId) {
    return (
      <ScreenState
        kind="error"
        message="This task belongs to another workspace. Switch workspace to open it."
      />
    );
  }

  if (scope != null && !sameScope) {
    return <ScreenState kind="denied" message="This task belongs to another workspace." />;
  }
  if (scope != null && !canReadTask) {
    return (
      <ScreenState
        kind="denied"
        message={
          canRead === 'unresolved'
            ? 'Task access has not been confirmed for this workspace yet.'
            : 'You do not have permission to view this task.'
        }
      />
    );
  }
  if (scope == null || taskQuery.status === 'loading') {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <View style={styles.skeletonHeader}>
          <SkeletonBlock width="42%" height={12} />
          <SkeletonBlock width="84%" height={24} />
          <View style={styles.skeletonMetaRow}>
            <SkeletonBlock width={92} height={32} round />
            <SkeletonBlock width={118} height={32} round />
          </View>
          <SkeletonBlock width="100%" height={36} />
        </View>
        <SkeletonList rows={5} leading="circle" label="Loading task" />
      </View>
    );
  }

  // An offline refresh keeps the task already on screen.
  if (taskQuery.status === 'error' || (taskQuery.status === 'offline' && taskQuery.data == null) || taskQuery.status === 'denied') {
    return (
      <ScreenState
        kind={taskQuery.status}
        message={taskQuery.error ?? 'Could not load task.'}
        onRetry={taskQuery.refresh}
      />
    );
  }

  const task = taskQuery.data;
  if (task == null) {
    return <ScreenState kind="error" message="Task could not be loaded." onRetry={refreshDetail} />;
  }

  const isCompleted = task.completedAt != null;
  const isArchived = task.isArchived === true;
  const isTrashed = task.deletedAt != null;

  const projectId = task.projectId ?? task.project?.id ?? null;
  const done = isClosed(task);
  const caps = task.actionCapabilities;
  const activeTask = !isTrashed && !isArchived;
  const capAllows = (flag: boolean | undefined, fallback: boolean): boolean =>
    caps != null ? flag === true : fallback;
  const editable = canUpdate === 'allowed' && activeTask && capAllows(caps?.canUpdate, true);
  const allowComplete = canComplete === 'allowed' && activeTask && !isCompleted && capAllows(caps?.canComplete, true);
  const allowReopen = canReopen === 'allowed' && activeTask && isCompleted && capAllows(caps?.canReopen, true);
  const allowArchive = canArchive === 'allowed' && activeTask && capAllows(caps?.canArchive, true);
  const allowRestore = canRestore === 'allowed' && (isArchived || isTrashed) && capAllows(caps?.canRestore, true);
  const allowTrash = canTrash === 'allowed' && !isTrashed && capAllows(caps?.canDelete, true);
  const allowDuplicate = canDuplicate === 'allowed' && !isTrashed && capAllows(caps?.canDuplicate, true);
  const allowAssign = canAssign === 'allowed' && activeTask && capAllows(caps?.canAssign, true);
  const due = dueLabel(task);
  const assignees = task.assignments ?? [];

  /** One field, with the version on screen: a newer change elsewhere is never overwritten. */
  const patchField = (body: Record<string, unknown>): void => {
    void performAction('patch', async () => {
      const write = await patchTask(scope, taskId, body, task.version);
      if (!write.result.ok && write.result.status === 409) {
        refreshDetail();
      } else if (write.result.ok) {
        invalidateScoped(['task-activity', taskId], scope);
      }
      return write;
    });
  };

  const duplicate = async (): Promise<void> => {
    setActing('duplicate');
    duplicateKey.current = duplicateKey.current ?? generateUuidV4();
    try {
      const {result, stillCurrent} = await duplicateTask(scope, taskId, {includeChecklists: true, includeAssignees: true, includeSubtasks: false, idempotencyKey: duplicateKey.current});
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        duplicateKey.current = null;
        invalidateScoped(['me-tasks'], scope);
        (navigation as unknown as {push: (n: string, p: object) => void}).push('TaskDetail', {taskId: result.data.id, workspaceId: scope.workspaceId});
      } else {
        setNotice(result.problem.detail ?? 'Could not duplicate task.');
      }
    } finally {
      setActing(null);
    }
  };

  // The one persistent action for the state the task is in.
  const primary =
    isTrashed
      ? allowRestore ? {label: 'Restore from trash', key: 'trash-restore', run: () => void performAction('trash-restore', () => restoreFromTrash(scope, taskId))} : null
      : isArchived
        ? allowRestore ? {label: 'Unarchive', key: 'restore', run: () => void performAction('restore', () => restoreTask(scope, taskId))} : null
        : isCompleted
          ? allowReopen ? {label: 'Reopen task', key: 'reopen', run: () => void performAction('reopen', () => reopenTask(scope, taskId))} : null
          : allowComplete ? {label: 'Complete task', key: 'complete', run: () => setCompleting(true)} : null;

  const hasSecondaryMeta =
    task.startDate != null ||
    task.taskList != null ||
    task.creator?.displayName != null ||
    (task.owner?.displayName != null && task.owner.id !== task.creator?.id) ||
    task.estimatedMinutes != null;

  const menuItems: ActionMenuItem[] = [];
  if (editable) {
    menuItems.push({key: 'edit', icon: 'edit', label: 'Edit task', onPress: () => setEditing(true)});
  }
  if (!isTrashed && (task.requiresCompletionProof === true || task.requiresLocationVerification === true)) {
    menuItems.push({
      key: 'requirements',
      icon: 'check-circle',
      label: isCompleted ? 'Proof and on-site checks' : 'Completion requirements',
      onPress: () => setCompleting(true),
    });
  }
  if (!isTrashed && allowDuplicate) {
    menuItems.push({key: 'duplicate', icon: 'copy', label: 'Duplicate', onPress: () => void duplicate()});
  }
  if (canStructure === 'allowed' && activeTask && capAllows(caps?.canUpdate, true)) {
    menuItems.push({key: 'reparent', icon: 'layers', label: 'Move under another task', onPress: () => setReparenting(true)});
  }
  if (canStructure === 'allowed' && activeTask && capAllows(caps?.canUpdate, true) && task.parentTaskId != null) {
    menuItems.push({
      key: 'promote',
      icon: 'external-link',
      label: 'Make a top-level task',
      onPress: () => void performAction('promote', () => reparentTask(scope, taskId, null)),
    });
  }
  if (!isArchived && !isTrashed && allowArchive) {
    menuItems.push({
      key: 'archive',
      icon: 'folder',
      label: 'Archive',
      onPress: () => void performAction('archive', () => archiveTask(scope, taskId)),
    });
  }
  if (!isTrashed && allowTrash) {
    menuItems.push({
      key: 'trash',
      icon: 'trash',
      label: 'Move to trash',
      destructive: true,
      onPress: () => setConfirmTrashOpen(true),
    });
  }
  menuItems.push({key: 'refresh', icon: 'refresh', label: 'Refresh', onPress: refreshDetail});

  const cardSurface = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;
  const dueText = explicitDueText(due) ?? 'No deadline';
  const bottomClearance = primary != null && tab !== 'comments' ? spacing['2xl'] + spacing.base : spacing['2xl'];
  const priorityName = PRIORITY_NAMES[task.priority ?? 'NONE'] ?? task.priority ?? 'None';
  const priorityColor =
    task.priority === 'URGENT'
      ? tokens.semanticDanger
      : task.priority === 'HIGH'
        ? tokens.semanticWarning
        : tokens.textSecondary;

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      {!online && <SyncNotice stale offline syncedAt={null} />}
      <View style={[styles.topHeader, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}>
        <View style={styles.headerInner}>
          <View style={styles.titleBlock}>
            {(task.project?.name != null || task.taskKey != null) && (
              <View style={styles.breadcrumbRow}>
                {task.project?.name != null && (
                  <>
                    <Icon name="folder" size={12} color={tokens.textMuted} />
                    <Text variant="caption" color="secondary" numberOfLines={1} style={styles.breadcrumbProject}>
                      {task.project.name}
                    </Text>
                  </>
                )}
                {task.project?.name != null && task.taskKey != null && (
                  <Text variant="caption" color="muted">
                    /
                  </Text>
                )}
                {task.taskKey != null && (
                  <Text variant="monoSm" color="muted">
                    {task.taskKey}
                    {isTrashed ? ' · Trash' : isArchived ? ' · Archived' : ''}
                  </Text>
                )}
              </View>
            )}
            <Text variant="headingLg" color={done ? 'muted' : 'primary'} accessibilityRole="header">
              {task.title}
            </Text>
            <View style={styles.leadMetaRow}>
              <Pressable
                onPress={editable && !done ? () => setPicking('status') : undefined}
                disabled={!(editable && !done)}
                hitSlop={4}
                accessibilityRole={editable && !done ? 'button' : 'text'}
                accessibilityLabel={`Status: ${task.status?.name ?? 'None'}`}
                accessibilityHint={editable && !done ? 'Change status' : undefined}
                style={({pressed}) => [
                  styles.leadPill,
                  {
                    backgroundColor: pressed ? tokens.surfacePressed : cardSurface,
                    borderColor: tokens.hairline,
                  },
                ]}
              >
                <View
                  style={[
                    styles.statusDot,
                    {backgroundColor: done ? tokens.semanticSuccess : tokens.brandPrimary},
                  ]}
                />
                <Text variant="labelSm" color="primary" numberOfLines={1}>
                  {task.status?.name ?? 'No status'}
                </Text>
              </Pressable>

              <Pressable
                onPress={editable ? () => setPicking('due') : undefined}
                disabled={!editable}
                hitSlop={4}
                accessibilityRole={editable ? 'button' : 'text'}
                accessibilityLabel={`Due date: ${dueText}`}
                accessibilityHint={editable ? 'Change due date' : undefined}
                style={({pressed}) => [
                  styles.leadPill,
                  {
                    backgroundColor:
                      due?.overdue === true
                        ? tokens.semanticDangerSurface
                        : pressed
                          ? tokens.surfacePressed
                          : cardSurface,
                    borderColor: due?.overdue === true ? tokens.semanticDanger : tokens.hairline,
                  },
                ]}
              >
                <Icon
                  name="calendar"
                  size={13}
                  color={due?.overdue === true ? tokens.semanticDanger : tokens.textSecondary}
                />
                <Text
                  variant="labelSm"
                  numberOfLines={1}
                  style={{color: due?.overdue === true ? tokens.semanticDanger : due != null ? tokens.textPrimary : tokens.textMuted}}
                >
                  {dueText}
                </Text>
              </Pressable>

              {(task.priority !== 'NONE' && task.priority != null) || editable ? (
                <Pressable
                  onPress={editable ? () => setPicking('priority') : undefined}
                  disabled={!editable}
                  hitSlop={4}
                  accessibilityRole={editable ? 'button' : 'text'}
                  accessibilityLabel={`Priority: ${priorityName}`}
                  accessibilityHint={editable ? 'Change priority' : undefined}
                  style={({pressed}) => [
                    styles.leadPill,
                    {
                      backgroundColor: pressed ? tokens.surfacePressed : cardSurface,
                      borderColor: tokens.hairline,
                    },
                  ]}
                >
                  <Icon
                    name={task.priority === 'URGENT' ? 'alert' : 'chevron-up'}
                    size={13}
                    color={priorityColor}
                  />
                  <Text variant="labelSm" numberOfLines={1} style={{color: priorityColor}}>
                    {priorityName}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {viewerNames.length > 0 && (
              <Text variant="caption" color="muted" accessibilityLiveRegion="polite">
                {viewerNames.length === 1 ? `${viewerNames[0]} is also viewing` : `${viewerNames.length} others are viewing`}
              </Text>
            )}
          </View>
          <Segmented options={TABS} value={tab} onChange={setTab} />
        </View>
      </View>

      <View style={styles.tabBody}>
        {tab === 'comments' && (
          <CommentsTab
            scope={scope}
            taskId={taskId}
            projectId={projectId}
            typingNames={typingNames}
            actionCapabilities={caps}
          />
        )}
        {tab === 'files' && <FilesTab scope={scope} taskId={taskId} actionCapabilities={caps} />}
        {tab === 'activity' && (
          <ScrollView style={styles.scroll} contentContainerStyle={[styles.content, {paddingBottom: bottomClearance}]} keyboardShouldPersistTaps="handled">
            <WatchersPanel scope={scope} taskId={taskId} projectId={projectId} />
            <ActivityTab scope={scope} taskId={taskId} />
          </ScrollView>
        )}

        {tab === 'details' && (
          <ScrollView style={styles.scroll} contentContainerStyle={[styles.content, {paddingBottom: bottomClearance}]} keyboardShouldPersistTaps="handled">
            <View style={[styles.block, {backgroundColor: cardSurface}]}>
              <Property
                label="Assignee"
                value={assignees.length === 0 ? 'Unassigned' : assignees.map(a => a.user?.displayName ?? 'Member').join(', ')}
                avatar={assignees[0]?.user ?? undefined}
                onPress={allowAssign && !isTrashed && !isArchived ? () => setPicking('assignees') : undefined}
              />
              {hasSecondaryMeta && (
                <>
                  <View style={[styles.propDivider, {backgroundColor: tokens.hairline}]} />
                  <View style={styles.metaDisclosure}>
                    <MoreOptionsToggle label="More details" expanded={moreMeta} onToggle={() => setMoreMeta(v => !v)}>
                      {task.startDate != null && <Property label="Start date" value={task.startDate.slice(0, 10)} />}
                      {task.taskList != null && <Property label="List" value={task.taskList.name} />}
                      {task.creator?.displayName != null && <Property label="Creator" value={task.creator.displayName} />}
                      {task.owner?.displayName != null && task.owner.id !== task.creator?.id && <Property label="Owner" value={task.owner.displayName} />}
                      {task.estimatedMinutes != null && <Property label="Estimate" value={`${task.estimatedMinutes} min`} />}
                    </MoreOptionsToggle>
                  </View>
                </>
              )}
            </View>

            <View style={[styles.block, styles.padded, {backgroundColor: cardSurface}]}>
              <Text variant="labelSm" color="secondary">
                Description
              </Text>
              {task.description != null && task.description.length > 0 ? (
                <Text variant="bodyLg" selectable>
                  {task.description}
                </Text>
              ) : editable ? (
                <Pressable onPress={() => setEditing(true)} accessibilityRole="button" style={styles.addRow}>
                  <Text variant="bodyMd" color="brand">
                    Add a description
                  </Text>
                </Pressable>
              ) : (
                <Text variant="bodyLg" color="muted">
                  None
                </Text>
              )}
            </View>

            {/* Labels (repo unit 10: detach one label; manage definitions with labels.manage) */}
            {((task.labels ?? []).length > 0 || canManageLabels === 'allowed') && (
              <View style={[styles.block, styles.padded, {backgroundColor: cardSurface}]}>
                <View style={styles.labelHead}>
                  <Text variant="labelSm" color="secondary">
                    Labels
                  </Text>
                  {canManageLabels === 'allowed' && (
                    <Button label="Manage" variant="ghost" size="sm" onPress={() => setManagingLabels(true)} accessibilityLabel="Manage workspace labels" />
                  )}
                </View>
                <View style={styles.chips}>
                  {(task.labels ?? []).map(l => {
                    const id = l.labelId ?? l.label?.id;
                    const name = l.label?.name ?? 'Label';
                    return id == null ? null : (
                      <Chip
                        key={id}
                        label={name}
                        {...(canLabel === 'allowed' && !isTrashed
                          ? {onRemove: () => void performAction(`label-${id}`, () => detachTaskLabel(scope, taskId, id))}
                          : {})}
                      />
                    );
                  })}
                </View>
              </View>
            )}

            {/* Approval link when governed by an approval rule */}
            <TaskApprovalSection
              scope={scope}
              taskId={taskId}
              onOpenApproval={approvalId => openApproval(approvalId)}
            />

            {/* Primary Execution & Secondary Panels */}
            <View style={styles.sections}>
              {!isTrashed && task.locationVerificationConfig != null && task.locationVerificationConfig !== '' && (
                <LocationPanel scope={scope} taskId={taskId} onChanged={afterEdit} />
              )}
              <SubtasksSection scope={scope} taskId={taskId} />
              <ChecklistsSection scope={scope} taskId={taskId} />
              <MoreOptionsToggle
                label="More task panels"
                summary="Relations, dependencies, time, schedule, fields"
                expanded={morePanels}
                onToggle={() => setMorePanels(v => !v)}
              >
                <View style={styles.panelStack}>
                  <RelationsSection scope={scope} taskId={taskId} />
                  <DependenciesSection scope={scope} taskId={taskId} />
                  <CustomFieldsSection scope={scope} taskId={taskId} taskVersion={task.version} canEdit={editable} />
                  <TimeTrackingSection scope={scope} taskId={taskId} />
                  <ScheduleSection scope={scope} task={task} onChanged={afterEdit} />
                </View>
              </MoreOptionsToggle>
            </View>
          </ScrollView>
        )}
      </View>

    {primary != null && tab !== 'comments' && (
      <View style={[styles.bottomBar, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline, paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
        <View style={styles.primaryWrap}>
          <Button
            label={online ? primary.label : `${primary.label} needs a connection`}
            variant="primary"
            size="lg"
            fullWidth
            loading={acting === primary.key}
            disabled={acting != null || !online}
            onPress={primary.run}
          />
        </View>
      </View>
    )}

    {notice != null && <Toast message={notice} />}

    <ActionMenuSheet visible={menu} title={task.title} items={menuItems} onClose={() => setMenu(false)} />

    <ConfirmActionSheet
      visible={confirmTrashOpen}
      title="Move this task to trash?"
      summary={task.title}
      confirmLabel="Move to trash"
      destructive
      busy={acting === 'trash'}
      onClose={() => setConfirmTrashOpen(false)}
      onConfirm={() => {
        setConfirmTrashOpen(false);
        void performAction('trash', () => trashTask(scope, taskId));
      }}
    />

    {(picking === 'status' || picking === 'priority') && (
      <FieldPicker
        scope={scope}
        projectId={projectId}
        kind={picking}
        current={picking === 'status' ? task.status?.id ?? null : task.priority ?? 'NONE'}
        onClose={() => setPicking(null)}
        onPick={(id, status) => {
          setPicking(null);
          if (picking === 'priority') {
            patchField({priority: id});
          } else if (status?.category === 'DONE') {
            setCompleting(true);
          } else {
            patchField({statusId: id});
          }
        }}
      />
    )}
    {picking === 'due' && (
      <DeadlinePicker
        scope={scope}
        initialDate={task.dueDate?.slice(0, 10) ?? null}
        initialIsAllDay={task.isAllDay ?? true}
        initialTimezone={task.dueTimezone ?? null}
        onConfirm={(date, allDay, tz) => {
          setPicking(null);
          patchField({dueDate: date, isAllDay: allDay, hasExplicitTime: !allDay, ...(tz != null ? {dueTimezone: tz} : {})});
        }}
        onClear={() => {
          setPicking(null);
          patchField({dueDate: null});
        }}
        onDismiss={() => setPicking(null)}
      />
    )}
    {picking === 'assignees' && (
      <AssigneeSheet
        scope={scope}
        taskId={taskId}
        title="Assignees"
        onClose={() => setPicking(null)}
        onSaved={() => {
          setPicking(null);
          afterEdit();
        }}
      />
    )}

    {completing && (
      <CompletionSheet
        scope={scope}
        taskId={taskId}
        hasProofRule={task.requiresCompletionProof === true}
        hasLocationRule={task.requiresLocationVerification === true}
        onClose={() => {
          setCompleting(false);
          refreshDetail();
        }}
        onCompleted={() => {
          triggerHaptic('success');
          afterEdit();
        }}
        onOpenApproval={openApproval}
      />
    )}
    {editing && (
      <EditTaskSheet scope={scope} task={task} visible={editing} onClose={() => setEditing(false)} onSaved={afterEdit} />
    )}
      {reparenting && (
      <ReparentPicker
        scope={scope}
        task={task}
        onClose={() => setReparenting(false)}
        onDone={() => {
          setReparenting(false);
          afterEdit();
        }}
        onError={msg => setNotice(msg)}
      />
    )}
    {managingLabels && <LabelManagerSheet scope={scope} onClose={() => { setManagingLabels(false); refreshDetail(); }} />}
    </View>
  );
}

/** "Move under another task": candidates are open tasks of the same project (or workspace) the server returns. */
function ReparentPicker({
  scope,
  task,
  onClose,
  onDone,
  onError,
}: {
  scope: NonNullable<ReturnType<typeof useScope>>;
  task: TaskDetail;
  onClose: () => void;
  onDone: () => void;
  onError: (msg: string) => void;
}): React.JSX.Element {
  const projectId = task.projectId ?? task.project?.id ?? undefined;
  const candidates = useScopedQuery({
    scope,
    key: ['reparent-candidates', projectId ?? null],
    enabled: true,
    load: useCallback(
      async (_signal: AbortSignal) => {
        const r = await queryWorkspaceTasks(scope, {limit: 100, ...(projectId != null ? {projectId} : {})});
        return r;
      },
      [scope, projectId],
    ),
  });
  const ownSubtasks = new Set((task.subtasks ?? []).map(s2 => s2.id));
  const options = (candidates.data?.data ?? [])
    .filter(t => t.id !== task.id && !ownSubtasks.has(t.id) && t.completedAt == null)
    .map(t => ({id: t.id, label: t.title, detail: t.taskKey ?? null}));
  const [busy, setBusy] = useState(false);
  return (
    <OptionPickerSheet
      visible
      title="Move under a task"
      options={options}
      state={candidates.status === 'ready' ? 'ready' : candidates.status === 'loading' ? 'loading' : candidates.status === 'denied' ? 'denied' : candidates.status === 'offline' ? 'offline' : 'error'}
      errorMessage={candidates.error}
      onRetry={candidates.refresh}
      mode="single"
      selected={task.parentTaskId != null ? [task.parentTaskId] : []}
      emptyMessage="No other open tasks to move under."
      onDismiss={onClose}
      onConfirm={ids => {
        const target = ids[0];
        if (target == null || busy) {
          return;
        }
        setBusy(true);
        void reparentTask(scope, task.id, target).then(({result, stillCurrent}) => {
          setBusy(false);
          if (!stillCurrent) {
            return;
          }
          if (!result.ok) {
            onError(result.problem.detail ?? 'Could not move the task.');
            return;
          }
          onDone();
        });
      }}
    />
  );
}

function FieldPicker({
  scope,
  projectId,
  kind,
  current,
  onClose,
  onPick,
}: {
  scope: NonNullable<ReturnType<typeof useScope>>;
  projectId: string | null;
  kind: 'status' | 'priority';
  current: string | null;
  onClose: () => void;
  onPick: (id: string, status: TaskStatus | undefined) => void;
}): React.JSX.Element {
  const context = usePickerContext(scope, projectId, kind === 'status');
  return (
    <OptionPickerSheet
      visible
      title={kind === 'status' ? 'Status' : 'Priority'}
      options={kind === 'priority' ? PRIORITY_OPTIONS : context.data == null ? [] : statusOptions(context.data)}
      state={kind === 'priority' ? 'ready' : loadStateOf(context)}
      errorMessage={context.error}
      onRetry={context.refresh}
      mode="single"
      selected={current != null ? [current] : []}
      onDismiss={onClose}
      onConfirm={ids => {
        const id = ids[0];
        if (id == null || id === current) {
          onClose();
          return;
        }
        onPick(id, (context.data?.statuses as TaskStatus[] | undefined)?.find(x => x.id === id));
      }}
    />
  );
}

/** A property line. With `onPress` it opens its editor and says so with a chevron. */
function Property({
  label,
  value,
  valueColor,
  avatar,
  onPress,
}: {
  label: string;
  value: string;
  valueColor?: string | undefined;
  avatar?: {displayName?: string | null | undefined; avatarUrl?: string | null | undefined} | undefined;
  onPress?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={onPress == null}
      accessibilityRole={onPress != null ? 'button' : 'text'}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint={onPress != null ? 'Change' : undefined}
      style={({pressed}) => [propertyStyles.row, {backgroundColor: pressed ? tokens.surfacePressed : 'transparent'}]}
    >
      <Text variant="labelSm" color="muted" style={propertyStyles.label}>
        {label}
      </Text>
      <View style={propertyStyles.value}>
        {avatar != null && <Avatar name={avatar.displayName} url={avatar.avatarUrl} size={20} />}
        <Text variant="bodyMd" numberOfLines={2} style={[propertyStyles.text, valueColor != null ? {color: valueColor} : null]}>
          {value}
        </Text>
      </View>
      <View style={propertyStyles.chevron}>{onPress != null && <Icon name="chevron-right" color={tokens.textMuted} size={14} />}</View>
    </Pressable>
  );
}

const propertyStyles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingLeft: spacing.base, paddingRight: spacing.sm},
  label: {width: 96},
  value: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  text: {flexShrink: 1},
  chevron: {width: 16, alignItems: 'center'},
});

const styles = StyleSheet.create({
  flex: {flex: 1},
  topHeader: {borderBottomWidth: StyleSheet.hairlineWidth},
  headerInner: {width: '100%', maxWidth: 760, alignSelf: 'center'},
  tabBody: {flex: 1, width: '100%', maxWidth: 760, alignSelf: 'center'},
  scroll: {flex: 1},
  content: {paddingTop: spacing.base, paddingBottom: spacing['2xl'], paddingHorizontal: spacing.base, gap: spacing.md},
  headerActions: {flexDirection: 'row', alignItems: 'center'},
  skeletonHeader: {padding: spacing.base, gap: spacing.sm},
  skeletonMetaRow: {flexDirection: 'row', gap: spacing.sm},
  leadMetaRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingTop: spacing.xs},
  leadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusDot: {width: 8, height: 8, borderRadius: 4},
  titleBlock: {paddingHorizontal: spacing.base, paddingTop: spacing.md, paddingBottom: spacing.xs, gap: spacing.xs},
  breadcrumbRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  breadcrumbProject: {flexShrink: 1},
  block: {borderRadius: radius.lg, overflow: 'hidden'},
  propDivider: {height: StyleSheet.hairlineWidth, marginHorizontal: spacing.base},
  metaDisclosure: {paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  padded: {padding: spacing.base, gap: spacing.xs},
  addRow: {minHeight: 44, justifyContent: 'center'},
  sections: {gap: spacing.sm},
  panelStack: {gap: spacing.sm},
  labelHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  bottomBar: {borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  primaryWrap: {width: '100%', maxWidth: 728, alignSelf: 'center'},
});
