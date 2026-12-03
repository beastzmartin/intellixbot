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
import {detachTaskLabel, duplicateTask, queryWorkspaceTasks, reparentTask} from '../api/collaboration';
import type {TaskDetail} from '../api/schemas';
import {
  fetchTaskDetail,
  reopenTask,
  archiveTask,
  restoreTask,
  trashTask,
  restoreFromTrash,
} from '../api/tasks';
import {presenceNames, routeTaskEvent} from '../collab/taskRealtime';
import {EditTaskSheet} from '../editor/EditTaskSheet';
import {CustomFieldsSection} from '../fields/CustomFieldsSection';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {ChecklistsSection} from '../structure/ChecklistsSection';
import {DependenciesSection} from '../structure/DependenciesSection';
import {RelationsSection} from '../structure/RelationsSection';
import {SubtasksSection} from '../structure/SubtasksSection';
import {TimeTrackingSection} from '../time/TimeTrackingSection';

import {ActivityTab, WatchersPanel} from './ActivityAndWatchers';
import {CommentsTab} from './CommentsTab';
import {CompletionSheet} from './CompletionSheet';
import {FilesTab} from './FilesTab';
import {LabelManagerSheet} from './LabelManagerSheet';
import {ScheduleSection} from './ScheduleSection';

type Props = NativeStackScreenProps<TasksStackParamList, 'TaskDetail'>;

export type TaskDetailTab = 'details' | 'comments' | 'files' | 'activity';
const TABS: ReadonlyArray<{value: TaskDetailTab; label: string}> = [
  {value: 'details', label: 'Details'},
  {value: 'comments', label: 'Comments'},
  {value: 'files', label: 'Files'},
  {value: 'activity', label: 'Activity'},
];

const PRIORITY_LABEL: Record<string, string> = {URGENT: 'Urgent', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low'};
const PRIORITY_COLOR: Record<string, string> = {URGENT: '#dc2626', HIGH: '#d97706', MEDIUM: '#2563eb', LOW: '#6b6b7a'};

export function TaskDetailScreen({route, navigation}: Props): React.JSX.Element {
  const {taskId} = route.params;
  const [tab, setTab] = useState<TaskDetailTab>(route.params.tab ?? 'details');
  const [editing, setEditing] = useState(false);
  const [reparenting, setReparenting] = useState(false);
  const [managingLabels, setManagingLabels] = useState(false);
  const [completing, setCompleting] = useState(false);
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
      const editButton = (): React.JSX.Element => (
        <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel="Edit task" style={styles.headerBtn}>
          <Text style={{fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary, fontSize: 15}}>Edit</Text>
        </Pressable>
      );
      const emptyHeader = (): null => null;
      navigation.setOptions({
        title: taskQuery.data.taskKey ?? taskQuery.data.title.slice(0, 32),
        headerRight: canUpdate === 'allowed' && !trashed ? editButton : emptyHeader,
      });
    }
  }, [navigation, taskQuery.data, canUpdate, tokens.brandPrimary]);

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

  const projectId = task.projectId ?? task.project?.id ?? null;

  return (
    <>
    <ScrollView style={[styles.scroll, {backgroundColor: tokens.canvas}]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {!online && <SyncNotice stale offline syncedAt={null} />}
      {/* Title */}
      <View style={[styles.headerCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <Text style={[styles.title, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>{task.title}</Text>
        {task.taskKey != null && (
          <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>{task.taskKey}</Text>
        )}
      </View>

      {viewerNames.length > 0 && (
        <Text style={[styles.presence, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]} accessibilityLiveRegion="polite">
          {viewerNames.length === 1 ? `${viewerNames[0]} is also viewing` : `${viewerNames.length} others are viewing`}
        </Text>
      )}

      <Segmented options={TABS} value={tab} onChange={setTab} />

      {tab === 'comments' && <CommentsTab scope={scope} taskId={taskId} projectId={projectId} typingNames={typingNames} />}
      {tab === 'files' && <FilesTab scope={scope} taskId={taskId} />}
      {tab === 'activity' && <ActivityTab scope={scope} taskId={taskId} />}

      {tab === 'details' && (
      <>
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
        {task.taskList != null && <MetaRow label="List" value={task.taskList.name} tokens={tokens} />}
        {(task.assignments ?? []).length > 0 && (
          <MetaRow
            label="Assignees"
            value={(task.assignments ?? []).map(a => a.user?.displayName ?? 'Member').join(', ')}
            tokens={tokens}
          />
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

      {/* Labels (repo unit 10: detach one label; manage definitions with labels.manage) */}
      {((task.labels ?? []).length > 0 || canManageLabels === 'allowed') && (
        <View style={[styles.metaCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
          <View style={styles.labelHead}>
            <Text style={[metaStyles.label, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>Labels</Text>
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
                  {canLabel === 'allowed' && !isTrashed && (
                    <Pressable
                      onPress={() => void performAction(`label-${id}`, () => detachTaskLabel(scope, taskId, id))}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove label ${name}`}
                      style={styles.chipX}
                    >
                      <Text style={{color: tokens.textMuted, fontSize: 12}}>Remove</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        </View>
      )}

      <WatchersPanel scope={scope} taskId={taskId} projectId={projectId} />

      {/* Action buttons */}
      <View style={[styles.actionsCard, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        {!isCompleted && !isTrashed && !isArchived && canComplete === 'allowed' && (
          // Repo unit 11: completion goes through the server's readiness check first.
          <ActionButton label="Complete" onPress={() => setCompleting(true)} loading={false} tokens={tokens} primary />
        )}
        {!isTrashed && (task.requiresCompletionProof === true || task.requiresLocationVerification === true) && (
          <ActionButton
            label={isCompleted ? 'Proof and on-site checks' : 'Completion requirements'}
            onPress={() => setCompleting(true)}
            loading={false}
            tokens={tokens}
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
        {!isTrashed && canDuplicate === 'allowed' && (
          <ActionButton
            label="Duplicate"
            onPress={() =>
              void (async () => {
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
              })()
            }
            loading={acting === 'duplicate'}
            tokens={tokens}
          />
        )}
        {!isTrashed && canStructure === 'allowed' && (
          <ActionButton label="Move under another task" onPress={() => setReparenting(true)} loading={false} tokens={tokens} />
        )}
        {!isTrashed && canStructure === 'allowed' && task.parentTaskId != null && (
          <ActionButton
            label="Make a top-level task"
            onPress={() => void performAction('promote', () => reparentTask(scope, taskId, null))}
            loading={acting === 'promote'}
            tokens={tokens}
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
        onOpenApproval={approvalId => openApproval(approvalId)}
      />

      {/* Structural sections */}
      <SubtasksSection scope={scope} taskId={taskId} />
      <ChecklistsSection scope={scope} taskId={taskId} />
      <RelationsSection scope={scope} taskId={taskId} />
      <DependenciesSection scope={scope} taskId={taskId} />
      <CustomFieldsSection scope={scope} taskId={taskId} taskVersion={task.version} canEdit={canUpdate === 'allowed'} />
      <TimeTrackingSection scope={scope} taskId={taskId} />
      <ScheduleSection scope={scope} task={task} onChanged={afterEdit} />
      </>
      )}
    </ScrollView>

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

type Tokens = ReturnType<typeof useTheme>;

function MetaRow({label, value, valueColor, tokens}: {label: string; value: string; valueColor?: string | undefined; tokens: Tokens}): React.JSX.Element {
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
  tokens: Tokens;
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
  headerBtn: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  presence: {fontSize: 12},
  labelHead: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  smallBtn: {minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {flexDirection: 'row', alignItems: 'center', borderWidth: 0.5, borderRadius: radius.full, paddingLeft: spacing.sm, gap: 2},
  chipX: {minHeight: 44, minWidth: 44, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center'},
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
