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
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {SyncNotice} from '../../../components/SyncNotice';
import {Segmented} from '../../../design/components/Segmented';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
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
import {PRIORITY_NAMES, dueLabel, isClosed} from '../workspace/logic';
import {Avatar, Icon, Sheet, SheetRow, Skeleton} from '../workspace/ui';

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
  const [picking, setPicking] = useState<'status' | 'priority' | 'due' | 'assignees' | null>(null);
  const insets = useSafeAreaInsets();
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [viewerNames, setViewerNames] = useState<string[]>([]);
  const online = useIsOnline();
  const tokens = useTheme();
  const scope = useScope();
  const [acting, setActing] = useState<string | null>(null);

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

  const taskQuery = useScopedQuery({
    scope: scope as NonNullable<typeof scope>, // `enabled` is false whenever scope is null
    key: ['task-detail', taskId],
    // A link for another workspace never reads here (repo unit 10 per-route check).
    enabled: scope != null && route.params.workspaceId === scope.workspaceId,
    load: useCallback(
      (signal: AbortSignal) => (scope != null ? fetchTaskDetail(scope, taskId, signal) : Promise.resolve(null)),
      [scope, taskId],
    ),
  });

  useLayoutEffect(() => {
    if (taskQuery.data != null) {
      const trashed = taskQuery.data.deletedAt != null;
      const headerButtons = (): React.JSX.Element => (
        <View style={styles.headerActions}>
          {canUpdate === 'allowed' && !trashed && (
            <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel="Edit task" style={styles.headerBtn}>
              <Text style={{fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary, fontSize: 15}}>Edit</Text>
            </Pressable>
          )}
          <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel="More task actions" style={styles.headerBtn}>
            <Icon name="more" color={tokens.textPrimary} />
          </Pressable>
        </View>
      );
      navigation.setOptions({title: taskQuery.data.taskKey ?? 'Task', headerRight: headerButtons});
    }
  }, [navigation, taskQuery.data, canUpdate, tokens.brandPrimary, tokens.textPrimary]);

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
            Alert.alert('Action failed', result.problem?.detail ?? 'Something went wrong.');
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
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <Text style={[styles.errorText, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          This task belongs to another workspace. Switch workspace to open it.
        </Text>
      </View>
    );
  }

  if (scope == null || taskQuery.status === 'loading') {
    return (
      <View style={[styles.scroll, {backgroundColor: tokens.canvas}]}>
        <Skeleton rows={6} />
      </View>
    );
  }

  // An offline refresh keeps the task already on screen.
  if (taskQuery.status === 'error' || (taskQuery.status === 'offline' && taskQuery.data == null) || taskQuery.status === 'denied') {
    return (
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <Text style={[styles.errorText, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
          {taskQuery.error ?? 'Could not load task.'}
        </Text>
        <Pressable onPress={taskQuery.refresh} accessibilityRole="button" style={styles.headerBtn}>
          <Text style={{fontFamily: fontFamilies.sansMedium, color: tokens.brandPrimary, fontSize: 14}}>Try again</Text>
        </Pressable>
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

  const projectId = task.projectId ?? task.project?.id ?? null;
  const done = isClosed(task);
  const editable = canUpdate === 'allowed' && !isTrashed && !isArchived;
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
    try {
      const {result, stillCurrent} = await duplicateTask(scope, taskId, {includeChecklists: true, includeAssignees: true, includeSubtasks: false});
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        invalidateScoped(['me-tasks'], scope);
        (navigation as unknown as {push: (n: string, p: object) => void}).push('TaskDetail', {taskId: result.data.id, workspaceId: scope.workspaceId});
      } else {
        Alert.alert('Could not duplicate', result.problem.detail ?? 'Something went wrong.');
      }
    } finally {
      setActing(null);
    }
  };

  const confirmTrash = (): void =>
    Alert.alert('Move this task to trash?', task.title, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Move to trash', style: 'destructive', onPress: () => void performAction('trash', () => trashTask(scope, taskId))},
    ]);

  const fromMenu = (run: () => void) => (): void => {
    setMenu(false);
    run();
  };

  // The one persistent action for the state the task is in.
  const primary =
    isTrashed
      ? canRestore === 'allowed' ? {label: 'Restore from trash', key: 'trash-restore', run: () => void performAction('trash-restore', () => restoreFromTrash(scope, taskId))} : null
      : isArchived
        ? canRestore === 'allowed' ? {label: 'Unarchive', key: 'restore', run: () => void performAction('restore', () => restoreTask(scope, taskId))} : null
        : isCompleted
          ? canReopen === 'allowed' ? {label: 'Reopen task', key: 'reopen', run: () => void performAction('reopen', () => reopenTask(scope, taskId))} : null
          : canComplete === 'allowed' ? {label: 'Complete task', key: 'complete', run: () => setCompleting(true)} : null;

  return (
    <>
    <ScrollView style={[styles.scroll, {backgroundColor: tokens.canvas}]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {!online && <SyncNotice stale offline syncedAt={null} />}
      <View style={[styles.titleBlock, {backgroundColor: tokens.surface}]}>
        <Text accessibilityRole="header" style={[styles.title, {fontFamily: fontFamilies.sansSemiBold, color: done ? tokens.textMuted : tokens.textPrimary}]}>{task.title}</Text>
        {task.taskKey != null && (
          <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>
            {task.taskKey}
            {isTrashed ? ' · In trash' : isArchived ? ' · Archived' : ''}
          </Text>
        )}
        {viewerNames.length > 0 && (
          <Text style={[styles.presence, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]} accessibilityLiveRegion="polite">
            {viewerNames.length === 1 ? `${viewerNames[0]} is also viewing` : `${viewerNames.length} others are viewing`}
          </Text>
        )}
      </View>

      <Segmented options={TABS} value={tab} onChange={setTab} />

      {tab === 'comments' && <CommentsTab scope={scope} taskId={taskId} projectId={projectId} typingNames={typingNames} />}
      {tab === 'files' && <FilesTab scope={scope} taskId={taskId} />}
      {tab === 'activity' && (
        <>
          <WatchersPanel scope={scope} taskId={taskId} projectId={projectId} />
          <ActivityTab scope={scope} taskId={taskId} />
        </>
      )}

      {tab === 'details' && (
      <>
      <View style={[styles.block, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <Property label="Status" value={task.status?.name ?? 'None'} onPress={editable && !done ? () => setPicking('status') : undefined} />
        <Property
          label="Priority"
          value={PRIORITY_NAMES[task.priority ?? 'NONE'] ?? task.priority ?? ''}
          valueColor={task.priority === 'URGENT' ? tokens.semanticDanger : task.priority === 'HIGH' ? tokens.semanticWarning : undefined}
          onPress={editable ? () => setPicking('priority') : undefined}
        />
        <Property
          label="Assignee"
          value={assignees.length === 0 ? 'Unassigned' : assignees.map(a => a.user?.displayName ?? 'Member').join(', ')}
          avatar={assignees[0]?.user ?? undefined}
          onPress={canAssign === 'allowed' && !isTrashed && !isArchived ? () => setPicking('assignees') : undefined}
        />
        <Property label="Due date" value={due?.text ?? 'None'} valueColor={due?.overdue === true ? tokens.semanticDanger : undefined} onPress={editable ? () => setPicking('due') : undefined} />
        {task.startDate != null && <Property label="Start date" value={task.startDate.slice(0, 10)} />}
        <Property label="Project" value={task.project?.name ?? 'None'} />
        {task.taskList != null && <Property label="List" value={task.taskList.name} />}
        {task.creator?.displayName != null && <Property label="Creator" value={task.creator.displayName} />}
        {task.owner?.displayName != null && task.owner.id !== task.creator?.id && <Property label="Owner" value={task.owner.displayName} />}
        {task.estimatedMinutes != null && <Property label="Estimate" value={`${task.estimatedMinutes} min`} />}
      </View>

      <View style={[styles.block, styles.padded, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <Text style={[styles.blockTitle, {fontFamily: fontFamilies.sansMedium, color: tokens.textMuted}]}>Description</Text>
        {task.description != null && task.description.length > 0 ? (
          <Text selectable style={[styles.desc, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary}]}>{task.description}</Text>
        ) : editable ? (
          <Pressable onPress={() => setEditing(true)} accessibilityRole="button" style={styles.addRow}>
            <Text style={{fontFamily: fontFamilies.sansRegular, color: tokens.brandPrimary, fontSize: 14}}>Add a description</Text>
          </Pressable>
        ) : (
          <Text style={[styles.desc, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>None</Text>
        )}
      </View>

      {/* Labels (repo unit 10: detach one label; manage definitions with labels.manage) */}
      {((task.labels ?? []).length > 0 || canManageLabels === 'allowed') && (
        <View style={[styles.block, styles.padded, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
          <View style={styles.labelHead}>
            <Text style={[styles.blockTitle, {fontFamily: fontFamilies.sansMedium, color: tokens.textMuted}]}>Labels</Text>
            {canManageLabels === 'allowed' && (
              <Pressable onPress={() => setManagingLabels(true)} accessibilityRole="button" accessibilityLabel="Manage workspace labels" style={styles.smallBtn}>
                <Text style={{fontFamily: fontFamilies.sansMedium, color: tokens.brandPrimary, fontSize: 13}}>Manage</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.chips}>
            {(task.labels ?? []).map(l => {
              const id = l.labelId ?? l.label?.id;
              const name = l.label?.name ?? 'Label';
              return id == null ? null : (
                <View key={id} style={[styles.chip, {borderColor: tokens.borderDefault}]}>
                  <Text style={{fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary, fontSize: 12}}>{name}</Text>
                  {canLabel === 'allowed' && !isTrashed ? (
                    <Pressable
                      onPress={() => void performAction(`label-${id}`, () => detachTaskLabel(scope, taskId, id))}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove label ${name}`}
                      style={styles.chipX}
                    >
                      <Icon name="close" color={tokens.textMuted} size={12} />
                    </Pressable>
                  ) : (
                    <View style={styles.chipPad} />
                  )}
                </View>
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

      {/* Execution */}
      <View style={styles.sections}>
        {!isTrashed && task.locationVerificationConfig != null && task.locationVerificationConfig !== '' && (
          <LocationPanel scope={scope} taskId={taskId} onChanged={afterEdit} />
        )}
        <SubtasksSection scope={scope} taskId={taskId} />
        <ChecklistsSection scope={scope} taskId={taskId} />
        <RelationsSection scope={scope} taskId={taskId} />
        <DependenciesSection scope={scope} taskId={taskId} />
        <CustomFieldsSection scope={scope} taskId={taskId} taskVersion={task.version} canEdit={canUpdate === 'allowed'} />
        <TimeTrackingSection scope={scope} taskId={taskId} />
        <ScheduleSection scope={scope} task={task} onChanged={afterEdit} />
      </View>
      </>
      )}
    </ScrollView>

    {primary != null && tab !== 'comments' && (
      <View style={[styles.bottomBar, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline, paddingBottom: spacing.sm + (insets.bottom > 0 ? spacing.xs : 0)}]}>
        <Pressable
          onPress={primary.run}
          disabled={acting != null || !online}
          accessibilityRole="button"
          accessibilityState={{disabled: acting != null || !online, busy: acting === primary.key}}
          style={[styles.primary, {backgroundColor: online ? tokens.brandPrimary : tokens.textDisabled}]}
        >
          {acting === primary.key ? (
            <ActivityIndicator size="small" color={tokens.textOnBrand} />
          ) : (
            <Text style={{fontFamily: fontFamilies.sansSemiBold, color: tokens.textOnBrand, fontSize: 15}}>{online ? primary.label : `${primary.label} needs a connection`}</Text>
          )}
        </Pressable>
      </View>
    )}

    {menu && (
      <Sheet title={task.title} onClose={() => setMenu(false)}>
        {!isTrashed && (task.requiresCompletionProof === true || task.requiresLocationVerification === true) && (
          <SheetRow label={isCompleted ? 'Proof and on-site checks' : 'Completion requirements'} onPress={fromMenu(() => setCompleting(true))} />
        )}
        {!isTrashed && canDuplicate === 'allowed' && <SheetRow label="Duplicate" onPress={fromMenu(() => void duplicate())} />}
        {!isTrashed && canStructure === 'allowed' && <SheetRow label="Move under another task" onPress={fromMenu(() => setReparenting(true))} />}
        {!isTrashed && canStructure === 'allowed' && task.parentTaskId != null && (
          <SheetRow label="Make a top-level task" onPress={fromMenu(() => void performAction('promote', () => reparentTask(scope, taskId, null)))} />
        )}
        {!isArchived && !isTrashed && canArchive === 'allowed' && <SheetRow label="Archive" onPress={fromMenu(() => void performAction('archive', () => archiveTask(scope, taskId)))} />}
        {!isTrashed && canTrash === 'allowed' && <SheetRow label="Move to trash" danger onPress={fromMenu(confirmTrash)} />}
        <SheetRow label="Refresh" onPress={fromMenu(refreshDetail)} />
      </Sheet>
    )}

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
        onCompleted={afterEdit}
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
      />
    )}
    {managingLabels && <LabelManagerSheet scope={scope} onClose={() => { setManagingLabels(false); refreshDetail(); }} />}
    </>
  );
}

/** "Move under another task": candidates are open tasks of the same project (or workspace) the server returns. */
function ReparentPicker({
  scope,
  task,
  onClose,
  onDone,
}: {
  scope: NonNullable<ReturnType<typeof useScope>>;
  task: TaskDetail;
  onClose: () => void;
  onDone: () => void;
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
            Alert.alert('Could not move the task', result.problem.detail ?? 'Something went wrong.');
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
      style={({pressed}) => [propertyStyles.row, {backgroundColor: pressed ? tokens.surfaceElevated : 'transparent'}]}
    >
      <Text style={[propertyStyles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{label}</Text>
      <View style={propertyStyles.value}>
        {avatar != null && <Avatar name={avatar.displayName} url={avatar.avatarUrl} size={20} />}
        <Text numberOfLines={2} style={[propertyStyles.text, {fontFamily: fontFamilies.sansRegular, color: valueColor ?? tokens.textPrimary}]}>{value}</Text>
      </View>
      <View style={propertyStyles.chevron}>{onPress != null && <Icon name="chevron-right" color={tokens.textMuted} size={14} />}</View>
    </Pressable>
  );
}

const propertyStyles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingLeft: spacing.base, paddingRight: spacing.sm},
  label: {fontSize: 13, width: 96},
  value: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  text: {fontSize: 14, flexShrink: 1},
  chevron: {width: 16, alignItems: 'center'},
});

const styles = StyleSheet.create({
  scroll: {flex: 1},
  content: {paddingBottom: spacing.xl, width: '100%', maxWidth: 760, alignSelf: 'center'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl},
  errorText: {fontSize: 14, textAlign: 'center'},
  headerActions: {flexDirection: 'row', alignItems: 'center'},
  headerBtn: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  titleBlock: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing.md, gap: spacing.xs},
  title: {fontSize: 20, lineHeight: 28},
  taskKey: {fontSize: 12},
  presence: {fontSize: 12},
  block: {borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: spacing.sm},
  padded: {paddingHorizontal: spacing.base, paddingVertical: spacing.md, gap: spacing.xs},
  blockTitle: {fontSize: 12},
  desc: {fontSize: 15, lineHeight: 22},
  addRow: {minHeight: 44, justifyContent: 'center'},
  sections: {paddingHorizontal: spacing.base, gap: spacing.sm},
  labelHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  smallBtn: {minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, paddingLeft: spacing.sm},
  chipX: {minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center'},
  chipPad: {width: spacing.sm, height: 32},
  bottomBar: {borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  primary: {minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', width: '100%', maxWidth: 728, alignSelf: 'center'},
});
