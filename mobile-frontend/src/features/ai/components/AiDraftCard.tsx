/**
 * Expandable AI Task Draft Card.
 *
 * Allows reviewing and editing title, description, priority, project, due date,
 * checklist, subtasks, and selective AI regeneration / assist with undo.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {DeadlinePicker} from '../../tasks/deadlines/DeadlinePicker';
import {OptionPickerSheet} from '../../tasks/pickers/OptionPickerSheet';
import type {ConfirmedScope} from '../../workspaces/types';
import {regenerateAiTaskDraft, runAiTaskAssist} from '../api/aiApi';
import {summarizeDraft} from '../generation/taskDraftManager';
import type {AiTaskContext, DraftPriority, TaskDraft} from '../types';

export interface DraftSaveState {
  status: 'idle' | 'saving' | 'saved' | 'failed';
  taskId?: string;
  message?: string;
}

interface Props {
  scope: ConfirmedScope;
  draft: TaskDraft;
  instruction: string;
  context: AiTaskContext;
  saveState?: DraftSaveState | undefined;
  onRetrySave?: (() => void) | undefined;
  onOpenCreated?: ((taskId: string) => void) | undefined;
  onChange: (updated: TaskDraft) => void;
  onRemove: () => void;
}

const PRIORITIES: ReadonlyArray<DraftPriority> = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];

export function AiDraftCard({
  scope,
  draft,
  instruction,
  context,
  saveState,
  onRetrySave,
  onOpenCreated,
  onChange,
  onRemove,
}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [expanded, setExpanded] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<TaskDraft | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [assistMenuOpen, setAssistMenuOpen] = useState(false);
  const [deadlineOpen, setDeadlineOpen] = useState(false);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);

  const errorCount = draft.warnings.filter(w => w.severity === 'error').length;

  const runAssist = useCallback(
    async (action: 'improve' | 'expand' | 'shorten' | 'checklist' | 'subtasks') => {
      if (busyAction != null) {
        return;
      }
      setBusyAction(action);
      setActionError(null);
      setUndoStack(draft);
      try {
        const write = await runAiTaskAssist(scope, {
          action,
          title: draft.title,
          description: draft.description,
          text: draft.description || draft.title,
          existing: action === 'checklist' ? draft.checklist : undefined,
        });
        if (!write.stillCurrent) {
          return;
        }
        if (!write.result.ok) {
          setActionError(write.result.problem.detail ?? 'AI assist failed.');
          setUndoStack(null);
          return;
        }
        const data = write.result.data;
        if (action === 'checklist' && data.items != null) {
          onChange({...draft, checklist: [...draft.checklist, ...data.items]});
        } else if (action === 'subtasks' && data.subtasks != null) {
          onChange({
            ...draft,
            subtasks: [
              ...draft.subtasks,
              ...data.subtasks.map(s => ({
                title: s.title,
                assigneeId: null,
                dueDate: null,
                priority: s.priority,
              })),
            ],
          });
        } else if (data.text != null) {
          onChange({...draft, description: data.text});
        }
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction, draft, scope, onChange],
  );

  const handleRegenerate = useCallback(async () => {
    if (busyAction != null) {
      return;
    }
    setBusyAction('regenerate');
    setActionError(null);
    setUndoStack(draft);
    try {
      const write = await regenerateAiTaskDraft(scope, {
        instruction,
        draft,
        sections: ['title', 'description', 'checklist', 'subtasks'],
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        onChange(write.result.data.draft);
      } else {
        setActionError(write.result.problem.detail ?? 'Could not regenerate draft.');
        setUndoStack(null);
      }
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, draft, instruction, scope, onChange]);

  const project = context.projects.find(p => p.id === draft.projectId);

  const assistItems: ActionMenuItem[] = [
    {key: 'improve', label: 'Improve description', icon: 'sparkles', onPress: () => void runAssist('improve')},
    {key: 'expand', label: 'Expand details', icon: 'edit', onPress: () => void runAssist('expand')},
    {key: 'shorten', label: 'Make concise', icon: 'sliders', onPress: () => void runAssist('shorten')},
    {key: 'checklist', label: 'Suggest checklist steps', icon: 'check-circle', onPress: () => void runAssist('checklist')},
    {key: 'subtasks', label: 'Suggest subtasks', icon: 'layers', onPress: () => void runAssist('subtasks')},
    {key: 'regenerate', label: 'Regenerate entire draft', icon: 'refresh', onPress: () => void handleRegenerate()},
  ];

  const quickProjects = context.projects.slice(0, 6);
  const hiddenSelectedProject = draft.projectId != null && !quickProjects.some(p => p.id === draft.projectId)
    ? context.projects.find(p => p.id === draft.projectId) ?? null
    : null;
  const visibleProjects = hiddenSelectedProject != null ? [hiddenSelectedProject, ...quickProjects] : quickProjects;

  const quickMembers = context.members.slice(0, 6);
  const hiddenSelectedMembers = context.members.filter(
    m => draft.assigneeIds.includes(m.id) && !quickMembers.some(q => q.id === m.id),
  );
  const visibleMembers = [...hiddenSelectedMembers, ...quickMembers];

  const borderColor =
    saveState?.status === 'failed'
      ? tokens.semanticDanger
      : saveState?.status === 'saved'
        ? tokens.semanticSuccess
        : tokens.hairline;
  const savedTaskId = saveState?.status === 'saved' ? saveState.taskId : undefined;

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor}]}>
      <Pressable
        onPress={() => setExpanded(e => !e)}
        accessibilityRole="button"
        accessibilityState={{expanded}}
        style={styles.headerRow}
      >
        <View style={styles.headerLeft}>
          <Text variant="codeRegular" color="muted">
            {draft.ref}
          </Text>
          <Text variant="labelMd" numberOfLines={2}>
            {draft.title || 'Untitled task draft'}
          </Text>
          <Text variant="bodySm" color="secondary" numberOfLines={1}>
            {summarizeDraft(draft, context.defaultDueTime)}
            {project != null ? ` · ${project.name}` : ''}
          </Text>
        </View>
        <View style={styles.headerRight}>
          {saveState?.status === 'saved' && <StatusTag label="Saved" semantic="success" />}
          {saveState?.status === 'failed' && <StatusTag label="Failed" semantic="danger" />}
          {saveState?.status === 'saving' && <StatusTag label="Saving" semantic="info" />}
          {(saveState == null || saveState.status === 'idle') && errorCount > 0 && (
            <StatusTag label={`${errorCount} issue(s)`} semantic="danger" />
          )}
          {(saveState == null || saveState.status === 'idle') && errorCount === 0 && (
            <StatusTag label="Draft" semantic="neutral" />
          )}
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={tokens.textMuted} />
        </View>
      </Pressable>

      {saveState?.status === 'failed' && (
        <View style={[styles.statusBanner, {backgroundColor: tokens.semanticDangerSurface}]} accessibilityLiveRegion="polite">
          <Icon name="alert" size={14} color={tokens.semanticDanger} />
          <Text variant="bodySm" color="danger" style={styles.flexOne}>
            {saveState.message ?? 'Could not save this task.'}
          </Text>
          {onRetrySave != null && (
            <Button label="Retry" icon="refresh" size="sm" variant="secondary" onPress={onRetrySave} />
          )}
        </View>
      )}

      {savedTaskId != null && onOpenCreated != null && (
        <View style={[styles.statusBanner, {backgroundColor: tokens.semanticSuccessSurface}]}>
          <Icon name="check-circle" size={14} color={tokens.semanticSuccess} />
          <Text variant="bodySm" color="success" style={styles.flexOne}>
            Saved to workspace
          </Text>
          <Button
            label="Open task"
            icon="external-link"
            size="sm"
            variant="secondary"
            onPress={() => onOpenCreated(savedTaskId)}
          />
        </View>
      )}

      {draft.warnings.length > 0 && (
        <View style={styles.warningList}>
          {draft.warnings.map((w, idx) => (
            <Text
              key={`${w.code}:${idx}`}
              variant="bodySm"
              color={w.severity === 'error' ? 'danger' : 'warning'}
            >
              • {w.message}
            </Text>
          ))}
        </View>
      )}

      {expanded && (
        <View style={styles.body}>
          <TextField
            prominent
            label="Title"
            value={draft.title}
            onChangeText={val => onChange({...draft, title: val})}
            placeholder="Task title"
          />

          <TextField
            label="Description"
            value={draft.description}
            onChangeText={val => onChange({...draft, description: val})}
            placeholder="Details, acceptance criteria..."
            multiline
          />

          <View style={styles.assistRow}>
            <Button
              label="Improve"
              icon="sparkles"
              size="sm"
              variant="secondary"
              loading={busyAction === 'improve'}
              onPress={() => void runAssist('improve')}
            />
            <Button
              label="AI assist"
              icon="more"
              size="sm"
              variant="secondary"
              loading={busyAction != null && busyAction !== 'improve'}
              onPress={() => setAssistMenuOpen(true)}
            />
            {undoStack != null && (
              <Button
                label="Undo"
                size="sm"
                variant="ghost"
                onPress={() => {
                  onChange(undoStack);
                  setUndoStack(null);
                }}
              />
            )}
          </View>

          {actionError != null && (
            <Text variant="bodySm" color="danger">
              {actionError}
            </Text>
          )}

          <Text variant="labelSm" color="secondary">
            Priority
          </Text>
          <View style={styles.chipRow}>
            {PRIORITIES.map(p => (
              <Chip
                key={p}
                label={p}
                role="radio"
                selected={draft.priority === p}
                onPress={() => onChange({...draft, priority: p})}
              />
            ))}
          </View>

          {context.projects.length > 0 && (
            <>
              <Text variant="labelSm" color="secondary">
                Project
              </Text>
              <View style={styles.chipRow}>
                <Chip
                  label="No project"
                  role="radio"
                  selected={draft.projectId == null}
                  onPress={() => onChange({...draft, projectId: null})}
                />
                {visibleProjects.map(proj => (
                  <Chip
                    key={proj.id}
                    label={proj.name}
                    role="radio"
                    selected={draft.projectId === proj.id}
                    onPress={() => onChange({...draft, projectId: proj.id})}
                  />
                ))}
                {context.projects.length > 6 && (
                  <Chip
                    label={`All (${context.projects.length})`}
                    onPress={() => setProjectPickerOpen(true)}
                  />
                )}
              </View>
            </>
          )}

          <Pressable
            onPress={() => setDeadlineOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Edit deadline"
            style={[styles.pickerRow, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}
          >
            <View style={styles.flexOne}>
              <Text variant="labelSm" color="secondary">
                Deadline ({context.timezone})
              </Text>
              <Text variant="bodySm" color="primary">
                {draft.dueDate != null
                  ? `Due ${draft.dueDate} at ${draft.dueTime ?? `${context.defaultDueTime} (workspace default)`}`
                  : 'No deadline set'}
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={tokens.textMuted} />
          </Pressable>
          {draft.warnings.some(w => /date|deadline|time|ambiguous/i.test(`${w.field} ${w.code} ${w.message}`)) && (
            <Text variant="bodySm" color="warning">
              Review resolved deadline before confirming.
            </Text>
          )}

          {context.capabilities.canAssign && context.members.length > 0 && (
            <>
              <Text variant="labelSm" color="secondary">
                Assignees
                {draft.warnings.some(w => /assignee|member|employee|unmatched|ambiguous/i.test(`${w.field} ${w.code} ${w.message}`))
                  ? ' (Explicit selection required)'
                  : ''}
              </Text>
              <View style={styles.chipRow}>
                {visibleMembers.map(member => {
                  const active = draft.assigneeIds.includes(member.id);
                  return (
                    <Chip
                      key={member.id}
                      label={member.name}
                      role="checkbox"
                      selected={active}
                      onPress={() =>
                        onChange({
                          ...draft,
                          assigneeIds: active
                            ? draft.assigneeIds.filter(id => id !== member.id)
                            : [...draft.assigneeIds, member.id],
                        })
                      }
                    />
                  );
                })}
                {context.members.length > 6 && (
                  <Chip
                    label={`All (${context.members.length})`}
                    onPress={() => setAssigneePickerOpen(true)}
                  />
                )}
              </View>
            </>
          )}

          <View style={styles.subList}>
            <View style={styles.subListHeader}>
              <Text variant="labelSm" color="secondary">
                Checklist ({draft.checklist.length})
              </Text>
              <Button
                label="Add step"
                icon="plus"
                size="sm"
                variant="ghost"
                onPress={() => onChange({...draft, checklist: [...draft.checklist, '']})}
              />
            </View>
            {draft.checklist.map((item, idx) => (
              <View key={idx} style={styles.editableRow}>
                <View style={styles.flexOne}>
                  <TextField
                    value={item}
                    placeholder="Checklist item"
                    onChangeText={text => {
                      const next = [...draft.checklist];
                      next[idx] = text;
                      onChange({...draft, checklist: next});
                    }}
                  />
                </View>
                <IconButton
                  icon="close"
                  label="Remove checklist item"
                  onPress={() =>
                    onChange({
                      ...draft,
                      checklist: draft.checklist.filter((_, i) => i !== idx),
                    })
                  }
                />
              </View>
            ))}
          </View>

          <View style={styles.subList}>
            <View style={styles.subListHeader}>
              <Text variant="labelSm" color="secondary">
                Subtasks ({draft.subtasks.length})
              </Text>
              <Button
                label="Add subtask"
                icon="plus"
                size="sm"
                variant="ghost"
                onPress={() =>
                  onChange({
                    ...draft,
                    subtasks: [
                      ...draft.subtasks,
                      {title: '', assigneeId: null, dueDate: null, priority: draft.priority},
                    ],
                  })
                }
              />
            </View>
            {draft.subtasks.map((sub, idx) => (
              <View key={idx} style={styles.editableRow}>
                <View style={styles.flexOne}>
                  <TextField
                    value={sub.title}
                    placeholder="Subtask title"
                    onChangeText={text => {
                      const next = [...draft.subtasks];
                      next[idx] = {...sub, title: text};
                      onChange({...draft, subtasks: next});
                    }}
                  />
                </View>
                <Chip
                  label={sub.priority}
                  onPress={() => {
                    const order = PRIORITIES;
                    const nextPriority = order[(order.indexOf(sub.priority) + 1) % order.length] ?? 'MEDIUM';
                    const next = [...draft.subtasks];
                    next[idx] = {...sub, priority: nextPriority};
                    onChange({...draft, subtasks: next});
                  }}
                />
                <IconButton
                  icon="close"
                  label="Remove subtask"
                  onPress={() =>
                    onChange({
                      ...draft,
                      subtasks: draft.subtasks.filter((_, i) => i !== idx),
                    })
                  }
                />
              </View>
            ))}
          </View>

          <Button label="Remove draft" size="sm" variant="destructive" onPress={onRemove} />
        </View>
      )}

      <ActionMenuSheet
        visible={assistMenuOpen}
        title="AI draft actions"
        items={assistItems}
        onClose={() => setAssistMenuOpen(false)}
      />

      {deadlineOpen && (
        <DeadlinePicker
          scope={scope}
          initialDate={
            draft.dueDate != null
              ? draft.dueTime != null
                ? `${draft.dueDate}T${draft.dueTime}:00`
                : draft.dueDate
              : null
          }
          initialIsAllDay={draft.dueTime == null}
          initialTimezone={context.timezone}
          onConfirm={(date, allDay) => {
            onChange({
              ...draft,
              dueDate: date.slice(0, 10),
              dueTime: allDay ? null : date.slice(11, 16) || null,
            });
            setDeadlineOpen(false);
          }}
          onClear={() => {
            onChange({...draft, dueDate: null, dueTime: null});
            setDeadlineOpen(false);
          }}
          onDismiss={() => setDeadlineOpen(false)}
        />
      )}

      {projectPickerOpen && (
        <OptionPickerSheet
          visible
          title="Select project"
          options={[
            {id: '', label: 'No project', detail: null},
            ...context.projects.map(p => ({id: p.id, label: p.name, detail: null})),
          ]}
          state="ready"
          mode="single"
          selected={draft.projectId != null ? [draft.projectId] : ['']}
          emptyMessage="No projects available."
          onDismiss={() => setProjectPickerOpen(false)}
          onConfirm={ids => {
            const id = ids[0];
            onChange({...draft, projectId: id === '' || id == null ? null : id});
            setProjectPickerOpen(false);
          }}
        />
      )}

      {assigneePickerOpen && (
        <OptionPickerSheet
          visible
          title="Select assignees"
          options={context.members.map(m => ({id: m.id, label: m.name, detail: null}))}
          state="ready"
          mode="multiple"
          selected={draft.assigneeIds}
          emptyMessage="No assignable members."
          onDismiss={() => setAssigneePickerOpen(false)}
          onConfirm={ids => {
            onChange({...draft, assigneeIds: ids});
            setAssigneePickerOpen(false);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.base,
    gap: spacing.sm,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  headerLeft: {flex: 1, gap: 2},
  headerRight: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  warningList: {gap: 2},
  body: {gap: spacing.sm, marginTop: spacing.xs},
  assistRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: sizes.control.md,
    gap: spacing.sm,
  },
  flexOne: {flex: 1},
  subList: {gap: spacing.xs},
  subListHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  editableRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
});
