/**
 * Edit an existing task (repo unit 10, closes MOB4-002).
 *
 * Starts from the latest GET /tasks/{id} snapshot. Only fields the person
 * changed are sent (editDiff.ts), so a field someone else changed meanwhile is
 * never overwritten with a stale value. Save order and partial-failure rules
 * live in editSave.ts.
 *
 * Stale version (409 TASK_VERSION_CONFLICT): the draft is kept, the refreshed
 * record is shown with the fields that changed on both sides, and the person
 * chooses "Use latest" (discard their edits) or "Reapply my changes" (their
 * edited fields on top of the fresh record, sent only when they save again).
 *
 * Offline: simple field edits can be saved to the outbox (replayed with the
 * same expectedVersion); moves, assignees and labels need a connection.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {DateField} from '../../../components/DateField';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {outboxQueue} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {addAssignees, moveTask, patchTask, removeAssignee} from '../api/collaboration';
import type {TaskDetail} from '../api/schemas';
import {fetchTaskDetail, setTaskLabels} from '../api/tasks';
import {withWorkloadConfirmation} from '../collab/workloadGate';
import {DeadlinePicker} from '../deadlines/DeadlinePicker';
import {TaskPickerFields, type PickerValues} from '../pickers/TaskPickerFields';

import {
  buildEditPatch,
  buildMoveRequest,
  describeConflict,
  diffSets,
  isSimpleFieldPatch,
  reapplyOnFresh,
  snapshotFromDetail,
  validateDraft,
  type ConflictView,
  type EditableFields,
  type EditableKey,
} from './editDiff';
import {hasChanges, saveTaskEdit, type EditSaveOutcome} from './editSave';

interface Props {
  scope: ConfirmedScope;
  task: TaskDetail;
  visible: boolean;
  onClose: () => void;
  /** Called after any part was saved, so the caller re-reads detail and lists. */
  onSaved: () => void;
}

const FIELD_NAMES: Record<EditableKey, string> = {
  title: 'Title',
  description: 'Description',
  priority: 'Priority',
  statusId: 'Status',
  dueDate: 'Due date',
  isAllDay: 'Due time',
  dueTimezone: 'Time zone',
  startDate: 'Start date',
  estimatedMinutes: 'Estimate',
  projectId: 'Project',
  taskListId: 'List',
};

const STEP_NAMES = {fields: 'Details', move: 'Project / list', assignees: 'Assignees', labels: 'Labels'} as const;

function assigneeIdsOf(task: TaskDetail): string[] {
  return (task.assignments ?? []).map(a => a.userId);
}

function labelIdsOf(task: TaskDetail): string[] {
  return (task.labels ?? []).map(l => l.labelId ?? l.label?.id).filter((x): x is string => x != null);
}

function knownNamesOf(task: TaskDetail): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of task.assignments ?? []) {
    out[a.userId] = a.user?.displayName ?? 'Member';
  }
  for (const l of task.labels ?? []) {
    if (l.label != null) {
      out[l.label.id] = l.label.name;
    }
  }
  if (task.project != null) {
    out[task.project.id] = task.project.name;
  }
  if (task.taskList != null) {
    out[task.taskList.id] = task.taskList.name;
  }
  if (task.status != null) {
    out[task.status.id] = task.status.name;
  }
  return out;
}

export function EditTaskSheet({scope, task, visible, onClose, onSaved}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const online = useIsOnline();
  const canAssign = useCapability('tasks.assign', scope) === 'allowed';
  const canMove = useCapability('tasks.move', scope) === 'allowed';
  const canLabel = useCapability('labels.attach', scope) === 'allowed';

  const [base, setBase] = useState<EditableFields>(() => snapshotFromDetail(task));
  const [draft, setDraft] = useState<EditableFields>(() => snapshotFromDetail(task));
  const [version, setVersion] = useState(task.version);
  const [baseAssignees, setBaseAssignees] = useState<string[]>(() => assigneeIdsOf(task));
  const [assignees, setAssignees] = useState<string[]>(() => assigneeIdsOf(task));
  const [baseLabels, setBaseLabels] = useState<string[]>(() => labelIdsOf(task));
  const [labels, setLabels] = useState<string[]>(() => labelIdsOf(task));
  const [knownNames, setKnownNames] = useState(() => knownNamesOf(task));
  const [estimateText, setEstimateText] = useState(task.estimatedMinutes != null ? String(task.estimatedMinutes) : '');
  const [startText, setStartText] = useState(task.startDate?.slice(0, 10) ?? '');
  const [showDeadline, setShowDeadline] = useState(false);
  const [more, setMore] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issues, setIssues] = useState<Array<{field: EditableKey | 'other'; message: string}>>([]);
  const [stepErrors, setStepErrors] = useState<EditSaveOutcome['failures']>([]);
  const [conflict, setConflict] = useState<{view: ConflictView; fresh: TaskDetail} | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Re-seed from the latest snapshot each time the sheet opens.
  useEffect(() => {
    if (!visible) {
      return;
    }
    const snap = snapshotFromDetail(task);
    setBase(snap);
    setDraft(snap);
    setVersion(task.version);
    setBaseAssignees(assigneeIdsOf(task));
    setAssignees(assigneeIdsOf(task));
    setBaseLabels(labelIdsOf(task));
    setLabels(labelIdsOf(task));
    setKnownNames(knownNamesOf(task));
    setEstimateText(task.estimatedMinutes != null ? String(task.estimatedMinutes) : '');
    setStartText(task.startDate?.slice(0, 10) ?? '');
    setIssues([]);
    setStepErrors([]);
    setConflict(null);
    setNotice(null);
    setConfirmDiscard(false);
    setOfflineSaved(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const set = useCallback(<K extends EditableKey>(key: K, value: EditableFields[K]) => {
    setDraft(d => ({...d, [key]: value}));
  }, []);

  const pickerValues: PickerValues = {
    projectId: draft.projectId,
    taskListId: draft.taskListId,
    statusId: draft.statusId,
    priority: draft.priority,
    assigneeIds: assignees,
    labelIds: labels,
  };
  const onPickerChange = useCallback((next: Partial<PickerValues>) => {
    setDraft(d => ({
      ...d,
      ...(next.projectId !== undefined ? {projectId: next.projectId} : {}),
      ...(next.taskListId !== undefined ? {taskListId: next.taskListId} : {}),
      ...(next.statusId !== undefined ? {statusId: next.statusId} : {}),
      ...(next.priority !== undefined ? {priority: next.priority} : {}),
    }));
    if (next.assigneeIds !== undefined) {
      setAssignees(next.assigneeIds);
    }
    if (next.labelIds !== undefined) {
      setLabels(next.labelIds);
    }
  }, []);

  // Text inputs that need parsing feed the draft here.
  useEffect(() => {
    const t = estimateText.trim();
    set('estimatedMinutes', t === '' ? null : Number.isFinite(Number(t)) ? Number(t) : Number.NaN);
  }, [estimateText, set]);
  useEffect(() => {
    const t = startText.trim();
    if (t === '') {
      set('startDate', null);
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      set('startDate', base.startDate?.slice(0, 10) === t ? base.startDate : `${t}T00:00:00.000Z`);
    }
  }, [startText, set, base.startDate]);

  const saveInput = useMemo(
    () => ({base, draft, version, baseAssignees, draftAssignees: assignees, baseLabels, draftLabels: labels}),
    [base, draft, version, baseAssignees, assignees, baseLabels, labels],
  );
  const dirty = hasChanges(saveInput);

  const rebaseFrom = useCallback((fresh: TaskDetail, keepDraft: EditableFields | null) => {
    const snap = snapshotFromDetail(fresh);
    setBase(snap);
    setDraft(keepDraft ?? snap);
    setVersion(fresh.version);
    setKnownNames(n => ({...n, ...knownNamesOf(fresh)}));
  }, []);

  const refetch = useCallback(async (): Promise<TaskDetail | null> => {
    const r = await fetchTaskDetail(scope, task.id, new AbortController().signal);
    return r != null && r.ok ? r.data : null;
  }, [scope, task.id]);

  const save = useCallback(async () => {
    if (saving) {
      return; // double-tap guard
    }
    const local = validateDraft(draft);
    if (local.length > 0) {
      setIssues(local);
      return;
    }
    setIssues([]);
    setStepErrors([]);
    setNotice(null);

    if (!online) {
      const patch = buildEditPatch(base, draft);
      const needsOnline =
        buildMoveRequest(base, draft) != null ||
        diffSets(baseAssignees, assignees).add.length + diffSets(baseAssignees, assignees).remove.length > 0 ||
        diffSets(baseLabels, labels).add.length + diffSets(baseLabels, labels).remove.length > 0;
      if (needsOnline || !isSimpleFieldPatch(patch)) {
        setNotice('Project, list, assignee and label changes need a connection. Your edits are kept here.');
        return;
      }
      await outboxQueue.enqueueTaskPatch(scope, {taskId: task.id, expectedVersion: version, patch});
      setOfflineSaved(true);
      return;
    }

    setSaving(true);
    try {
      const outcome = await saveTaskEdit(
        {
          patch: (p, v) => patchTask(scope, task.id, p, v),
          move: body => moveTask(scope, task.id, {...body, assigneeConflictResolution: 'ABORT'}),
          addAssignees: ids => withWorkloadConfirmation(override => addAssignees(scope, task.id, ids, override)),
          removeAssignee: id => removeAssignee(scope, task.id, id),
          setLabels: ids => setTaskLabels(scope, task.id, ids),
        },
        saveInput,
      );
      if (outcome.abandoned) {
        return;
      }
      if (outcome.conflict != null) {
        const fresh = await refetch();
        if (fresh != null) {
          setConflict({view: describeConflict(base, draft, snapshotFromDetail(fresh)), fresh});
        } else {
          setNotice('Someone else changed this task. Reload it to see the latest version.');
        }
        return;
      }
      const fresh = await refetch();
      if (outcome.succeeded.length > 0) {
        onSaved();
      }
      if (outcome.failures.length === 0) {
        onClose();
        return;
      }
      // Partial: rebuild the base from the server; keep the person's values for what failed.
      setStepErrors(outcome.failures);
      setIssues(outcome.fieldIssues);
      if (fresh != null) {
        const failedFields = outcome.failures.some(f => f.step === 'fields');
        const failedMove = outcome.failures.some(f => f.step === 'move');
        const snap = snapshotFromDetail(fresh);
        const keep: EditableFields = {
          ...snap,
          ...(failedFields
            ? {
                title: draft.title,
                description: draft.description,
                priority: draft.priority,
                statusId: draft.statusId,
                dueDate: draft.dueDate,
                isAllDay: draft.isAllDay,
                dueTimezone: draft.dueTimezone,
                startDate: draft.startDate,
                estimatedMinutes: draft.estimatedMinutes,
              }
            : {}),
          ...(failedMove ? {projectId: draft.projectId, taskListId: draft.taskListId} : {}),
        };
        rebaseFrom(fresh, keep);
        setBaseAssignees(assigneeIdsOf(fresh));
        setBaseLabels(labelIdsOf(fresh));
      }
      setAssignees(outcome.assigneesAfter);
      setLabels(outcome.labelsAfter);
    } finally {
      setSaving(false);
    }
  }, [saving, draft, online, base, baseAssignees, assignees, baseLabels, labels, scope, task.id, version, onClose, saveInput, refetch, onSaved, rebaseFrom]);

  const dismiss = useCallback(() => {
    if (!dirty || saving) {
      if (!saving) {
        onClose();
      }
      return;
    }
    setConfirmDiscard(true);
  }, [dirty, saving, onClose]);

  const issueFor = (k: EditableKey): string | null => issues.find(i => i.field === k)?.message ?? null;
  const otherIssues = issues.filter(i => i.field === 'other');

  const primaryPickerFields = [
    'status',
    'priority',
    ...(canAssign ? (['assignees'] as const) : []),
  ] as const;

  const secondaryPickerFields = [
    ...(canMove ? (['project', 'taskList'] as const) : []),
    ...(canLabel ? (['labels'] as const) : []),
  ] as const;

  const moreSetCount = (startText.trim() !== '' ? 1 : 0) + (estimateText.trim() !== '' ? 1 : 0) + labels.length;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}>
      <KeyboardAvoidingView
        style={[
          styles.flex,
          {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : 0},
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={dismiss} style={styles.headerBtn} accessibilityRole="button" accessibilityLabel="Cancel editing">
            <Text variant="bodyLg" color="secondary">
              Cancel
            </Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header">
            Edit task
          </Text>
          <View style={styles.headerBtn} />
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.body, {paddingBottom: spacing.xl}]}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {!online && (
            <Banner tone="warning" text="Offline. Text, status, priority, dates and estimate can be saved and sent later." />
          )}
          {notice != null && <Banner tone="warning" text={notice} />}

          {conflict != null && (
            <ConflictPanel
              view={conflict.view}
              onUseLatest={() => {
                rebaseFrom(conflict.fresh, null);
                setBaseAssignees(assigneeIdsOf(conflict.fresh));
                setAssignees(assigneeIdsOf(conflict.fresh));
                setBaseLabels(labelIdsOf(conflict.fresh));
                setLabels(labelIdsOf(conflict.fresh));
                setEstimateText(conflict.fresh.estimatedMinutes != null ? String(conflict.fresh.estimatedMinutes) : '');
                setStartText(conflict.fresh.startDate?.slice(0, 10) ?? '');
                setConflict(null);
              }}
              onReapply={() => {
                const freshSnap = snapshotFromDetail(conflict.fresh);
                const reapplied = reapplyOnFresh(base, draft, freshSnap);
                rebaseFrom(conflict.fresh, reapplied);
                setEstimateText(reapplied.estimatedMinutes != null ? String(reapplied.estimatedMinutes) : '');
                setStartText(reapplied.startDate?.slice(0, 10) ?? '');
                setBaseAssignees(assigneeIdsOf(conflict.fresh));
                setBaseLabels(labelIdsOf(conflict.fresh));
                setConflict(null);
                setNotice('Your changes are applied to the latest version. Review them and save again.');
              }}
            />
          )}

          {stepErrors.length > 0 && (
            <View style={[styles.errorBox, {borderColor: tokens.semanticDanger, backgroundColor: tokens.semanticDangerSurface}]} accessibilityRole="alert">
              <Text variant="labelMd" color="danger">
                Some changes were not saved:
              </Text>
              {stepErrors.map((f, i) => (
                <Text key={`${f.step}-${i}`} variant="bodySm" color="danger">
                  {STEP_NAMES[f.step]}: {f.message}
                </Text>
              ))}
              <Text variant="bodySm" color="secondary">
                Everything else was saved. Your values for the failed parts are kept below; Save tries them again.
              </Text>
            </View>
          )}

          <TextField
            prominent
            label="Title"
            value={draft.title}
            onChangeText={t => set('title', t)}
            maxLength={255}
            error={issueFor('title')}
            accessibilityLabel="Title"
          />

          <TextField
            label="Description"
            value={draft.description ?? ''}
            onChangeText={t => set('description', t)}
            multiline
            numberOfLines={4}
            maxLength={20000}
            error={issueFor('description')}
            accessibilityLabel="Description"
          />

          <TaskPickerFields
            scope={scope}
            enabled={visible}
            values={pickerValues}
            onChange={onPickerChange}
            fields={primaryPickerFields}
            knownNames={knownNames}
            fieldErrors={{
              status: issueFor('statusId') ?? undefined,
              priority: issueFor('priority') ?? undefined,
            }}
          />

          <Pressable
            onPress={() => setShowDeadline(true)}
            accessibilityRole="button"
            accessibilityLabel={`Due date: ${draft.dueDate != null ? draft.dueDate.slice(0, 10) : 'none'}`}
            style={[styles.row, {borderBottomColor: tokens.hairline}]}
          >
            <Text variant="bodyMd" color="secondary">
              Due date
            </Text>
            <View style={styles.rowRight}>
              <Text variant="bodyMd" color={draft.dueDate != null ? 'primary' : 'muted'}>
                {draft.dueDate != null ? `${draft.dueDate.slice(0, 10)}${draft.isAllDay ? '' : ` ${draft.dueDate.slice(11, 16)}`}` : 'None'}
              </Text>
              <Icon name="chevron-right" color={tokens.textMuted} size={14} />
            </View>
          </Pressable>
          {issueFor('dueDate') != null && (
            <Text variant="bodySm" color="danger">
              {issueFor('dueDate')}
            </Text>
          )}

          <MoreOptionsToggle
            label="More options"
            badgeCount={moreSetCount}
            expanded={more}
            onToggle={() => setMore(v => !v)}
            summary={moreSetCount > 0 ? `${moreSetCount} set` : 'Project, list, labels, start date, estimate'}
          >
            {secondaryPickerFields.length > 0 && (
              <TaskPickerFields
                scope={scope}
                enabled={visible}
                values={pickerValues}
                onChange={onPickerChange}
                fields={secondaryPickerFields}
                knownNames={knownNames}
                fieldErrors={{
                  project: issueFor('projectId') ?? undefined,
                  taskList: issueFor('taskListId') ?? undefined,
                }}
              />
            )}
            {!canMove && (
              <Text variant="bodySm" color="muted">
                Moving this task to another project needs the “move tasks” permission.
              </Text>
            )}

            <DateField label="Start date" value={startText} onChange={setStartText} error={issueFor('startDate')} />

            <TextField
              label="Estimate (minutes)"
              value={estimateText}
              onChangeText={t => setEstimateText(t.replace(/[^0-9]/g, '').slice(0, 6))}
              keyboardType="number-pad"
              error={issueFor('estimatedMinutes')}
              accessibilityLabel="Estimate in minutes"
            />
          </MoreOptionsToggle>

          {otherIssues.map((i, idx) => (
            <Text key={idx} variant="bodySm" color="danger">
              {i.message}
            </Text>
          ))}
        </ScrollView>

        <View
          style={[
            styles.footer,
            {
              borderTopColor: tokens.hairline,
              backgroundColor: tokens.canvas,
              paddingBottom: Math.max(insets.bottom, spacing.sm),
            },
          ]}
        >
          <Button
            label={saving ? 'Saving...' : online ? 'Save changes' : 'Save changes offline'}
            variant="primary"
            size="lg"
            fullWidth
            loading={saving}
            disabled={!dirty || saving || conflict != null}
            onPress={() => void save()}
            accessibilityLabel={online ? 'Save changes' : 'Save changes offline'}
          />
        </View>
      </KeyboardAvoidingView>

      {showDeadline && (
        <DeadlinePicker
          scope={scope}
          initialDate={draft.dueDate}
          initialIsAllDay={draft.isAllDay}
          initialTimezone={draft.dueTimezone}
          onConfirm={(date, allDay, tz) => {
            setDraft(d => ({...d, dueDate: date, isAllDay: allDay, dueTimezone: tz}));
            setShowDeadline(false);
          }}
          onClear={() => {
            setDraft(d => ({...d, dueDate: null, isAllDay: true, dueTimezone: null}));
            setShowDeadline(false);
          }}
          onDismiss={() => setShowDeadline(false)}
        />
      )}

      <ConfirmActionSheet
        visible={confirmDiscard}
        title="Discard changes?"
        summary="Your edits to this task will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />

      <ConfirmActionSheet
        visible={offlineSaved}
        title="Saved offline"
        summary="Your changes will be sent when you are back online. If someone changes this task first, you will be asked to review."
        confirmLabel="Done"
        cancelLabel="Keep editing"
        onClose={() => {
          setOfflineSaved(false);
          onClose();
        }}
        onConfirm={() => {
          setOfflineSaved(false);
          onClose();
        }}
      />
    </Modal>
  );
}

function Banner({tone, text}: {tone: 'warning'; text: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View
      style={[styles.banner, {backgroundColor: tone === 'warning' ? tokens.semanticWarningSurface : tokens.surface, borderColor: tokens.hairline}]}
      accessibilityLiveRegion="polite"
    >
      <Text variant="bodySm">{text}</Text>
    </View>
  );
}

function ConflictPanel({view, onUseLatest, onReapply}: {view: ConflictView; onUseLatest: () => void; onReapply: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const names = (keys: EditableKey[]): string => (keys.length === 0 ? 'nothing' : keys.map(k => FIELD_NAMES[k]).join(', '));
  return (
    <View style={[styles.conflict, {borderColor: tokens.semanticWarning, backgroundColor: tokens.semanticWarningSurface}]} accessibilityRole="alert">
      <Text variant="headingSm">This task changed while you were editing</Text>
      <Text variant="bodySm">Someone else changed: {names(view.theirs)}.</Text>
      <Text variant="bodySm">You changed: {names(view.mine)}.</Text>
      {view.overlapping.length > 0 && (
        <Text variant="bodySm" color="danger">
          Both changed: {names(view.overlapping)}. Reapplying uses your values for these.
        </Text>
      )}
      <View style={styles.conflictActions}>
        <Button label="Use latest" variant="secondary" size="sm" onPress={onUseLatest} accessibilityLabel="Discard my changes and use the latest version" />
        <Button label="Reapply my changes" size="sm" onPress={onReapply} accessibilityLabel="Apply my changes to the latest version, then review" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth},
  headerBtn: {minWidth: 64, minHeight: 44, justifyContent: 'center'},
  body: {padding: spacing.base, gap: spacing.sm, width: '100%', maxWidth: 760, alignSelf: 'center'},
  row: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth},
  rowRight: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  banner: {padding: spacing.md, borderRadius: radius.md},
  errorBox: {padding: spacing.md, borderRadius: radius.md, gap: 4},
  conflict: {padding: spacing.base, borderRadius: radius.lg, gap: spacing.xs},
  conflictActions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs, flexWrap: 'wrap'},
  footer: {
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
});
