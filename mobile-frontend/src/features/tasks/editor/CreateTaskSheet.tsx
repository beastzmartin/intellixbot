/**
 * Create-task bottom sheet.
 *
 * Idempotency: a UUID v4 is generated once when the sheet opens and reused
 * on retries. The server deduplicates by this key (409 TASK_ALREADY_EXISTS
 * or the same task returned with `deduplicated: true`).
 *
 * Minimal input: a title is enough. Assignee, project, priority and due date sit
 * under it; everything else is behind "More options".
 *
 * Draft: unfinished input is kept on the device (per account and workspace) and
 * restored on reopening, and also sent to PUT /workspaces/{id}/task-drafts. It is
 * cleared after a successful create or with "Clear".
 *
 * RFC 7807 field-level errors from `error.problem.fieldIssues[]` are shown inline.
 *
 * Zero Socket.IO connections opened. No invented enums.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {generateAiTaskDrafts} from '../../ai/api/aiApi';
import {AiTextActionMenu} from '../../ai/components/AiTextActionMenu';
import {VoiceCaptureBar} from '../../ai/components/VoiceCaptureBar';
import type {ConfirmedScope} from '../../workspaces/types';
import {createTaskInList, createTaskInProject} from '../api/collaboration';
import type {CreateContext} from '../api/schemas';
import {createUnifiedTask, fetchCreateContext, saveTaskDraft, deleteTaskDraft} from '../api/tasks';
import {fetchTemplates, resolveTemplate} from '../api/unit11';
import type {ResolvedTemplate, TaskTemplate} from '../api/unit11Schemas';
import {DeadlinePicker} from '../deadlines/DeadlinePicker';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {TaskPickerFields, loadStateOf, type PickerValues} from '../pickers/TaskPickerFields';
import {dueLabel} from '../workspace/logic';
import {loadDraft, saveDraft, type NewTaskDraft} from '../workspace/prefs';

import {
  EMPTY_ADVANCED,
  advancedCount,
  advancedPayload,
  dateInZone,
  duePresetDate,
  requirementSummary,
  validateAdvanced,
  type AdvancedCreateState,
  type DuePreset,
} from './advanced/advancedCreate';
import {AdvancedCreateSections} from './advanced/AdvancedCreateSections';

function newIdempotencyKey(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

interface FieldIssue {
  field?: string | undefined;
  message: string;
}

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  onClose: () => void;
  onCreated: (taskId: string) => void;
  defaultProjectId?: string;
  defaultTaskListId?: string;
  /**
   * Repo unit 10: when the sheet is opened from inside a task list or project
   * (Inbox quick capture, project screens), the task is created there with
   * POST /task-lists/{id}/tasks or POST /projects/{id}/tasks; the parent is fixed.
   */
  parent?: {kind: 'list'; id: string} | {kind: 'project'; id: string};
}

export function CreateTaskSheet({scope, visible, onClose, onCreated, defaultProjectId, defaultTaskListId, parent}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const canAssign = useCapability('tasks.assign', scope) === 'allowed';
  const canLabel = useCapability('labels.attach', scope) === 'allowed';
  const canLinkTasks = useCapability('dependencies.manage', scope) === 'allowed';
  const [adv, setAdv] = useState<AdvancedCreateState>(EMPTY_ADVANCED);
  const [projectId, setProjectId] = useState<string | null>(defaultProjectId ?? null);
  const [taskListId, setTaskListId] = useState<string | null>(defaultTaskListId ?? null);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const canAiTasks = useCapability('ai.tasks', scope) === 'allowed';
  const idempotencyKey = useRef(newIdempotencyKey());
  const [entryMode, setEntryMode] = useState<'manual' | 'ai' | 'voice'>('manual');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  // Repo unit 11: template chosen and resolved on the server; its fields prefill the form and stay editable.
  const canTemplates = useCapability('templates.read', scope) === 'allowed';
  const [pickingTemplate, setPickingTemplate] = useState(false);
  const [template, setTemplate] = useState<ResolvedTemplate | null>(null);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const templates = useScopedQuery<TaskTemplate[]>({
    scope,
    key: ['task-templates'],
    enabled: visible && canTemplates && pickingTemplate,
    load: useCallback((signal: AbortSignal) => fetchTemplates(scope, signal), [scope]),
  });
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<string | null>(null);
  const [statusId, setStatusId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [isAllDay, setIsAllDay] = useState(true);
  const [dueTimezone, setDueTimezone] = useState<string | null>(null);
  const [showDeadline, setShowDeadline] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldIssue[]>([]);
  const [more, setMore] = useState(false);
  // Only the general "new task" keeps a draft; creating inside a list or project starts clean.
  const keepsDraft = parent == null && defaultProjectId == null;
  const [draftReady, setDraftReady] = useState(false);
  const submittingRef = useRef(false);

  const ctxQuery = useScopedQuery<CreateContext>({
    scope,
    key: ['create-context'],
    enabled: visible,
    load: useCallback((signal: AbortSignal) => fetchCreateContext(scope, signal), [scope]),
  });

  const clearForm = useCallback(() => {
    setTitle('');
    setDescription('');
    setPriority(null);
    setStatusId(null);
    setDueDate(null);
    setIsAllDay(true);
    setDueTimezone(null);
    setFieldErrors([]);
    setProjectId(defaultProjectId ?? null);
    setTaskListId(defaultTaskListId ?? null);
    setAssigneeIds([]);
    setLabelIds([]);
    setTemplate(null);
    setTemplateError(null);
    setAdv(EMPTY_ADVANCED);
  }, [defaultProjectId, defaultTaskListId]);

  // New idempotency key on open, then restore what was left unfinished.
  useEffect(() => {
    if (!visible) {
      setDraftReady(false);
      return;
    }
    idempotencyKey.current = newIdempotencyKey();
    clearForm();
    let alive = true;
    void (keepsDraft ? loadDraft(scope) : Promise.resolve(null)).then(d => {
      if (!alive) {
        return;
      }
      if (d != null) {
        setTitle(current => (current === '' ? d.title ?? '' : current));
        setDescription(d.description ?? '');
        setPriority(d.priority ?? null);
        setStatusId(d.statusId ?? null);
        setDueDate(d.dueDate ?? null);
        setIsAllDay(d.isAllDay ?? true);
        setDueTimezone(d.dueTimezone ?? null);
        setProjectId(d.projectId ?? null);
        setTaskListId(d.taskListId ?? null);
        setAssigneeIds(canAssign ? d.assigneeIds ?? [] : []);
        setLabelIds(canLabel ? d.labelIds ?? [] : []);
        if (d.advanced != null) {
          // The location site is never stored on the device; it has to be set again.
          setAdv({...EMPTY_ADVANCED, ...d.advanced, location: EMPTY_ADVANCED.location});
        }
      }
      setDraftReady(true);
    });
    return () => {
      alive = false;
    };
  }, [visible, scope, keepsDraft, clearForm, canAssign, canLabel]);

  const pickerValues: PickerValues = {projectId, taskListId, statusId, priority, assigneeIds, labelIds};
  const onPickerChange = useCallback((next: Partial<PickerValues>) => {
    if (next.projectId !== undefined) {
      setProjectId(next.projectId);
    }
    if (next.taskListId !== undefined) {
      setTaskListId(next.taskListId);
    }
    if (next.statusId !== undefined) {
      setStatusId(next.statusId);
    }
    if (next.priority !== undefined) {
      setPriority(next.priority);
    }
    if (next.assigneeIds !== undefined) {
      setAssigneeIds(next.assigneeIds);
    }
    if (next.labelIds !== undefined) {
      setLabelIds(next.labelIds);
    }
  }, []);

  // Auto-select default status when context loads
  useEffect(() => {
    if (ctxQuery.data != null && statusId == null) {
      const def = ctxQuery.data.statuses.find(s => s.isDefault) ?? ctxQuery.data.statuses[0];
      if (def != null) {
        setStatusId(def.id);
      }
    }
  }, [ctxQuery.data, statusId]);

  const advCount = advancedCount(adv);
  const hasInput = title.trim() !== '' || description.trim() !== '' || advCount > 0;
  const workspaceTz = ctxQuery.data?.workspaceTimezone ?? null;
  const today = dateInZone(new Date(), workspaceTz);
  const advIssues = validateAdvanced(adv, dueDate);
  const requirements = requirementSummary(adv, dueDate);
  // The location site is left out of the device draft.
  const advancedForDraft: Partial<AdvancedCreateState> = {...adv};
  delete advancedForDraft.location;
  const draft: NewTaskDraft = {title, description, priority, statusId, dueDate, isAllDay, dueTimezone, projectId, taskListId, assigneeIds, labelIds, advanced: advancedForDraft};
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftJson = JSON.stringify(draft);

  // Device copy at once, server copy debounced.
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!visible || !keepsDraft || !draftReady || submittingRef.current) {
      return;
    }
    const d = draftRef.current;
    const empty = d.title.trim() === '' && d.description.trim() === '' && (d.advanced == null || advancedCount({...EMPTY_ADVANCED, ...d.advanced}) === 0);
    void saveDraft(scope, empty ? null : d);
    if (empty) {
      return;
    }
    draftTimer.current = setTimeout(() => {
      void saveTaskDraft(scope, {title: d.title, description: d.description, priority: d.priority, statusId: d.statusId, dueDate: d.dueDate, isAllDay: d.isAllDay, dueTimezone: d.dueTimezone});
    }, 1500);
    return () => {
      if (draftTimer.current != null) {
        clearTimeout(draftTimer.current);
      }
    };
  }, [visible, scope, keepsDraft, draftReady, draftJson]);

  const handleDismiss = useCallback(() => {
    Keyboard.dismiss();
    if (keepsDraft || !hasInput) {
      onClose();
      return;
    }
    Alert.alert('Discard task?', 'What you typed will be lost.', [
      {text: 'Keep editing', style: 'cancel'},
      {text: 'Discard', style: 'destructive', onPress: onClose},
    ]);
  }, [keepsDraft, hasInput, onClose]);

  const discardDraft = useCallback(() => {
    clearForm();
    void saveDraft(scope, null);
    void deleteTaskDraft(scope);
  }, [clearForm, scope]);

  const handleCreate = useCallback(async () => {
    if (title.trim().length === 0) {
      setFieldErrors([{field: 'title', message: 'Title is required.'}]);
      return;
    }
    if (submittingRef.current) {
      return; // a second tap before the button disables
    }
    if (advIssues.length > 0) {
      setFieldErrors(advIssues);
      setMore(true);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setFieldErrors([]);
    try {
      const trimmedDesc = description.trim();
      const common = {
        title: title.trim(),
        ...(trimmedDesc !== '' ? {description: trimmedDesc} : {}),
        ...(priority != null ? {priority} : {}),
        ...(statusId != null ? {statusId} : {}),
        ...(dueDate != null ? {dueDate, isAllDay, hasExplicitTime: !isAllDay} : {}),
        ...(dueTimezone != null ? {dueTimezone} : {}),
        ...(assigneeIds.length > 0 ? {assigneeIds} : {}),
        ...(labelIds.length > 0 ? {labelIds} : {}),
        ...advancedPayload(adv, {dueDate, timezone: dueTimezone ?? workspaceTz}),
        idempotencyKey: idempotencyKey.current,
      };
      let createdId: string | null = null;
      let failure: {problem: {detail?: string | undefined; fieldIssues?: FieldIssue[] | undefined}} | null = null;
      if (parent != null) {
        const w = parent.kind === 'list' ? await createTaskInList(scope, parent.id, common) : await createTaskInProject(scope, parent.id, {...common, ...(taskListId != null ? {taskListId} : {})});
        if (!w.stillCurrent) {
          return;
        }
        if (w.result.ok) {
          createdId = w.result.data.id;
        } else {
          failure = w.result;
        }
      } else {
        const tf = template?.resolvedFields;
        const {result, stillCurrent} = await createUnifiedTask(scope, {
          ...common,
          ...(projectId != null ? {projectId} : {}),
          ...(taskListId != null ? {taskListId} : {}),
          ...(template != null && tf != null
            ? {
                templateId: template.template.id,
                ...(tf.checklists != null && tf.checklists.length > 0
                  ? {checklists: [...tf.checklists.map(c => ({title: c.title, items: c.items ?? []})), ...(common.checklists ?? [])]}
                  : {}),
                ...(tf.subtasks != null && tf.subtasks.length > 0 ? {subtasks: [...tf.subtasks, ...(common.subtasks ?? [])]} : {}),
                // What the person set here wins over the template's defaults.
                ...(tf.estimatedMinutes != null && common.estimatedMinutes == null ? {estimatedMinutes: tf.estimatedMinutes} : {}),
                ...(tf.requiresCompletionProof === true && common.requiresCompletionProof == null ? {requiresCompletionProof: true} : {}),
                ...(tf.completionProofType != null && common.completionProofType == null ? {completionProofType: tf.completionProofType} : {}),
                ...(tf.completionProofPrompt != null && common.completionProofPrompt == null ? {completionProofPrompt: tf.completionProofPrompt} : {}),
              }
            : {}),
        });
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          createdId = result.data.primaryTask?.id ?? null;
        } else {
          failure = result;
        }
      }
      if (failure == null) {
        if (keepsDraft) {
          await saveDraft(scope, null);
          await deleteTaskDraft(scope);
        }
        if (createdId != null) {
          onCreated(createdId);
        } else {
          onClose();
        }
      } else {
        const issues: FieldIssue[] = (failure.problem.fieldIssues ?? []).map(i => ({field: i.field ?? 'other', message: i.message}));
        if (issues.length > 0) {
          setFieldErrors(issues);
          setMore(true);
        } else {
          Alert.alert('Could not create task', failure.problem.detail ?? 'Something went wrong. Try again; the same request will not create a duplicate.');
        }
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [keepsDraft, scope, title, description, priority, statusId, dueDate, isAllDay, dueTimezone, assigneeIds, labelIds, projectId, taskListId, parent, template, onCreated, onClose, adv, advIssues, workspaceTz]);

  const applyDuePreset = useCallback(
    (preset: DuePreset) => {
      setDueDate(duePresetDate(preset, new Date(), workspaceTz));
      setIsAllDay(true);
      setDueTimezone(null);
    },
    [workspaceTz],
  );

  /** POST …/task-templates/{id}/resolve, then prefill. Nothing is created until the person taps Create. */
  const applyTemplate = useCallback(
    async (templateId: string) => {
      setPickingTemplate(false);
      setResolving(true);
      setTemplateError(null);
      try {
        const {result, stillCurrent} = await resolveTemplate(scope, templateId, projectId);
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setTemplateError(result.problem.detail ?? 'This template could not be used.');
          return;
        }
        const f = result.data.resolvedFields;
        setTemplate(result.data);
        setTitle(f.title);
        setDescription(f.description);
        setPriority(f.priority === 'NONE' ? null : f.priority);
        if (f.projectId != null) {
          setProjectId(f.projectId);
          setTaskListId(null);
        }
        if (f.assigneeIds != null && f.assigneeIds.length > 0) {
          setAssigneeIds(f.assigneeIds);
        }
      } finally {
        setResolving(false);
      }
    },
    [scope, projectId],
  );

  const handleDraftWithAi = useCallback(async () => {
    const trimmed = aiPrompt.trim();
    if (trimmed === '' || aiDrafting) {
      return;
    }
    setAiDrafting(true);
    setAiError(null);
    try {
      const write = await generateAiTaskDrafts(scope, {
        instruction: trimmed,
        projectId: defaultProjectId,
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok && write.result.data.drafts[0] != null) {
        const d = write.result.data.drafts[0];
        setTitle(d.title);
        setDescription(d.description);
        if (d.priority !== 'NONE') {
          setPriority(d.priority);
        }
        if (d.dueDate != null) {
          setDueDate(d.dueDate);
          setIsAllDay(d.dueTime == null);
        }
        setEntryMode('manual');
      } else if (!write.result.ok) {
        setAiError(write.result.problem.detail ?? 'Could not generate task draft.');
      } else {
        setAiError('No draft returned. Try adding more detail.');
      }
    } finally {
      setAiDrafting(false);
    }
  }, [aiPrompt, aiDrafting, scope, defaultProjectId]);

  const titleError = fieldErrors.find(e => e.field === 'title');

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={handleDismiss}>
      <KeyboardAvoidingView
        style={[styles.modal, {backgroundColor: tokens.canvas}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={handleDismiss} accessibilityRole="button" style={styles.headerBtn}>
            <Text style={[styles.headerBtnText, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Cancel</Text>
          </Pressable>
          <Text style={[styles.headerTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>New task</Text>
          <Pressable
            onPress={() => void handleCreate()}
            disabled={submitting || title.trim() === ''}
            accessibilityRole="button"
            accessibilityLabel="Create task"
            accessibilityState={{disabled: submitting || title.trim() === '', busy: submitting}}
            style={styles.headerBtn}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={tokens.brandPrimary} />
            ) : (
              <Text style={[styles.headerBtnText, {fontFamily: fontFamilies.sansSemiBold, color: title.trim() === '' ? tokens.textMuted : tokens.brandPrimary}]}>Create</Text>
            )}
          </Pressable>
        </View>

        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
          {/* Title */}
          <View style={styles.fieldGroup}>
            <TextInput
              style={[
                styles.titleInput,
                {
                  fontFamily: fontFamilies.sansRegular,
                  color: tokens.textPrimary,
                  borderBottomColor: titleError != null ? tokens.semanticDanger : tokens.hairline,
                },
              ]}
              placeholder="Task title"
              placeholderTextColor={tokens.textDisabled}
              value={title}
              onChangeText={setTitle}
              returnKeyType="done"
              onSubmitEditing={() => void handleCreate()}
              blurOnSubmit={false}
              accessibilityLabel="Task title"
              autoFocus
              maxLength={500}
            />
            {titleError != null && (
              <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>
                {titleError.message}
              </Text>
            )}
          </View>

          <TaskPickerFields
            scope={scope}
            enabled={visible}
            values={pickerValues}
            onChange={onPickerChange}
            fields={[...(canAssign ? (['assignees'] as const) : []), ...(parent == null ? (['project'] as const) : []), 'priority']}
            fieldErrors={{
              assignees: fieldErrors.find(e => e.field === 'assigneeIds')?.message,
              labels: fieldErrors.find(e => e.field === 'labelIds')?.message,
              project: fieldErrors.find(e => e.field === 'projectId')?.message,
              taskList: fieldErrors.find(e => e.field === 'taskListId')?.message,
            }}
          />

          {/* Deadline */}
          <View style={[styles.pickerRow, {borderColor: tokens.hairline}]}>
            <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Due date</Text>
            <Pressable onPress={() => setShowDeadline(true)} accessibilityRole="button" accessibilityLabel="Due date" style={styles.dueButton}>
              <Text style={[styles.fieldValue, {fontFamily: fontFamilies.sansRegular, color: dueDate != null ? tokens.textPrimary : tokens.textDisabled}]}>
                {dueDate != null ? dueLabel({dueDate, isAllDay} as Parameters<typeof dueLabel>[0])?.text ?? dueDate.slice(0, 10) : 'None'}
              </Text>
            </Pressable>
          </View>
          <View style={[styles.chipRow, styles.presetRow]}>
            {(
              [
                ['today', 'Today'],
                ['tomorrow', 'Tomorrow'],
                ['next_week', 'Next week'],
              ] as Array<[DuePreset, string]>
            ).map(([p, text]) => {
              const active = dueDate === duePresetDate(p, new Date(), workspaceTz);
              return (
                <Pressable
                  key={p}
                  onPress={() => applyDuePreset(p)}
                  accessibilityRole="button"
                  accessibilityLabel={`Due ${text}`}
                  accessibilityState={{selected: active}}
                  style={[styles.chip, {borderColor: active ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: active ? tokens.brandPrimary : 'transparent'}]}
                >
                  <Text style={[styles.chipText, {fontFamily: fontFamilies.sansMedium, color: active ? tokens.textOnBrand : tokens.textSecondary}]}>{text}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            onPress={() => setMore(v => !v)}
            accessibilityRole="button"
            accessibilityState={{expanded: more}}
            style={styles.moreRow}
          >
            <Text style={[styles.fieldValue, {fontFamily: fontFamilies.sansMedium, color: tokens.brandPrimary}]}>{more ? 'Fewer options' : `More options${advCount > 0 ? ` (${advCount} set)` : ''}`}</Text>
          </Pressable>

          {more && (
            <View>
          {/* Description */}
          <View style={styles.fieldGroup}>
            <TextInput
              style={[styles.descInput, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary, borderColor: tokens.hairline}]}
              placeholder="Description (optional)"
              placeholderTextColor={tokens.textDisabled}
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              maxLength={4000}
            />
            <AiTextActionMenu
              scope={scope}
              text={description}
              onApply={setDescription}
            />
          </View>

          <TaskPickerFields
            scope={scope}
            enabled={visible}
            values={pickerValues}
            onChange={onPickerChange}
            fields={[
              'status',
              ...(parent == null || parent.kind === 'project' ? (['taskList'] as const) : []),
              ...(canLabel ? (['labels'] as const) : []),
            ]}
            fieldErrors={{
              assignees: fieldErrors.find(e => e.field === 'assigneeIds')?.message,
              labels: fieldErrors.find(e => e.field === 'labelIds')?.message,
              project: fieldErrors.find(e => e.field === 'projectId')?.message,
              taskList: fieldErrors.find(e => e.field === 'taskListId')?.message,
            }}
          />
          {/* Template (repo unit 11) */}
          {canTemplates && parent == null && (
            <View style={styles.fieldGroup}>
              <Pressable
                onPress={() => setPickingTemplate(true)}
                disabled={resolving}
                accessibilityRole="button"
                accessibilityLabel={template != null ? `Template ${template.template.name}. Change template` : 'Start from a template'}
                style={[styles.pickerRow, {borderColor: tokens.hairline}]}
              >
                <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Template</Text>
                <Text style={[styles.fieldValue, {fontFamily: fontFamilies.sansRegular, color: template != null ? tokens.textPrimary : tokens.brandPrimary}]}>
                  {resolving ? 'Loading…' : template != null ? template.template.name : 'Start from a template'}
                </Text>
              </Pressable>
              {template != null && (
                <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
                  {[
                    (template.resolvedFields.checklists ?? []).length > 0 ? `${(template.resolvedFields.checklists ?? []).length} checklist(s)` : null,
                    (template.resolvedFields.subtasks ?? []).length > 0 ? `${(template.resolvedFields.subtasks ?? []).length} subtask(s)` : null,
                    template.resolvedFields.requiresCompletionProof === true ? 'needs completion proof' : null,
                    template.resolvedFields.requiresApproval === true ? 'needs approval' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Fields filled in below; change anything before creating.'}
                </Text>
              )}
              {(template?.warnings ?? []).map((w, i) => (
                <Text key={i} style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticWarning}]}>
                  {w}
                </Text>
              ))}
              {templateError != null && <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>{templateError}</Text>}
              {template != null && (
                <Pressable onPress={() => setTemplate(null)} accessibilityRole="button" style={styles.headerBtn}>
                  <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.brandPrimary}]}>Don't use the template</Text>
                </Pressable>
              )}
            </View>
          )}

          {canAiTasks && (
            <View style={[styles.chipRow, styles.fieldGroup]}>
              {(
                [
                  {key: 'manual', label: 'Manual'},
                  {key: 'ai', label: 'AI text'},
                  {key: 'voice', label: 'Voice'},
                ] as const
              ).map(m => {
                const active = entryMode === m.key;
                return (
                  <Pressable
                    key={m.key}
                    onPress={() => setEntryMode(m.key)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: active ? tokens.brandPrimary : 'transparent',
                      },
                    ]}
                    accessibilityRole="tab"
                    accessibilityState={{selected: active}}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          fontFamily: fontFamilies.sansMedium,
                          color: active ? tokens.textOnBrand : tokens.textSecondary,
                        },
                      ]}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {entryMode !== 'manual' && canAiTasks && (
            <View style={styles.fieldGroup}>
              {entryMode === 'voice' && (
                <VoiceCaptureBar
                  scope={scope}
                  limits={{
                    maxAudioBytes: 25 * 1024 * 1024,
                    maxAudioSeconds: 900,
                  }}
                  onTranscribed={text => {
                    setAiPrompt(prev => (prev.trim() === '' ? text : `${prev}\n${text}`));
                  }}
                />
              )}
              <TextInput
                style={[styles.descInput, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary, borderColor: tokens.hairline}]}
                placeholder="Describe the task naturally (assignee, deadline, checklist)..."
                placeholderTextColor={tokens.textDisabled}
                value={aiPrompt}
                onChangeText={setAiPrompt}
                multiline
              />
              {aiError != null && (
                <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>
                  {aiError}
                </Text>
              )}
              <Pressable
                onPress={() => void handleDraftWithAi()}
                disabled={aiDrafting || aiPrompt.trim() === ''}
                style={[
                  styles.pickerRow,
                  {borderColor: tokens.brandPrimary, justifyContent: 'center'},
                ]}
              >
                <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary}]}>
                  {aiDrafting ? 'Generating draft...' : 'Generate task draft (review before save)'}
                </Text>
              </Pressable>
            </View>
          )}

              <AdvancedCreateSections
                scope={scope}
                value={adv}
                onChange={setAdv}
                dueDate={dueDate}
                today={today}
                members={(ctxQuery.data?.eligibleMembers ?? []).map(m => ({userId: m.userId, displayName: m.user?.displayName ?? null}))}
                issues={[...advIssues, ...fieldErrors.map(e => ({field: e.field ?? 'other', message: e.message}))]}
                canManageDependencies={canLinkTasks}
              />
              <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
                Add attachments from the task after creating it, so uploads can show progress and be retried.
              </Text>
            </View>
          )}
          {requirements.length > 0 && (
            <View style={[styles.summary, {borderColor: tokens.hairline}]} accessibilityLabel={`Before you create: ${requirements.join('. ')}`}>
              <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>This task will</Text>
              {requirements.map(r => (
                <Text key={r} style={[styles.fieldValue, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>
                  • {r}
                </Text>
              ))}
            </View>
          )}
          {keepsDraft && hasInput && (
            <Pressable onPress={discardDraft} accessibilityRole="button" style={styles.moreRow}>
              <Text style={[styles.fieldValue, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>Clear this draft</Text>
            </Pressable>
          )}
        </ScrollView>
        {/* Persistent, keyboard-safe submit: stays above the keyboard inside KeyboardAvoidingView */}
        <View style={[styles.footer, {borderTopColor: tokens.hairline, backgroundColor: tokens.canvas, paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
          <Button
            label={submitting ? 'Creating…' : requirements.length > 0 ? `Create task · ${requirements.length} requirement${requirements.length === 1 ? '' : 's'}` : 'Create task'}
            onPress={() => void handleCreate()}
            disabled={submitting || title.trim() === ''}
            loading={submitting}
            accessibilityLabel="Create task"
          />
        </View>
      </KeyboardAvoidingView>

      {pickingTemplate && (
        <OptionPickerSheet
          visible
          title="Templates"
          options={(templates.data ?? []).filter(t => t.isActive !== false).map(t => ({id: t.id, label: t.name, detail: t.description ?? null}))}
          state={loadStateOf(templates)}
          errorMessage={templates.error}
          onRetry={templates.refresh}
          mode="single"
          selected={template != null ? [template.template.id] : []}
          emptyMessage="No templates in this workspace yet."
          onDismiss={() => setPickingTemplate(false)}
          onConfirm={ids => {
            const id = ids[0];
            if (id != null) {
              void applyTemplate(id);
            }
          }}
        />
      )}

      {showDeadline && (
        <DeadlinePicker
          scope={scope}
          initialDate={dueDate}
          initialIsAllDay={isAllDay}
          initialTimezone={dueTimezone}
          onConfirm={(date, allDay, tz) => {
            setDueDate(date);
            setIsAllDay(allDay);
            setDueTimezone(tz);
            setShowDeadline(false);
          }}
          onClear={() => {
            setDueDate(null);
            setIsAllDay(true);
            setDueTimezone(null);
            setShowDeadline(false);
          }}
          onDismiss={() => setShowDeadline(false)}
        />
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: 0.5,
  },
  headerBtn: {minWidth: 60, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  headerBtnText: {fontSize: 15},
  headerTitle: {fontSize: 15},
  body: {flex: 1, paddingHorizontal: spacing.base, width: '100%', maxWidth: 760, alignSelf: 'center'},
  fieldGroup: {marginTop: spacing.base},
  titleInput: {
    fontSize: 20,
    paddingBottom: spacing.sm,
    borderBottomWidth: 0.5,
  },
  fieldError: {fontSize: 12, marginTop: 4},
  descInput: {
    fontSize: 14,
    minHeight: 80,
    borderWidth: 0.5,
    borderRadius: radius.md,
    padding: spacing.sm,
    marginTop: spacing.sm,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    borderBottomWidth: 0.5,
    marginTop: spacing.xs,
  },
  fieldLabel: {fontSize: 14},
  fieldValue: {fontSize: 14},
  moreRow: {minHeight: 44, justifyContent: 'center'},
  dueButton: {minHeight: 44, minWidth: 88, justifyContent: 'center', alignItems: 'flex-end'},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  chipText: {fontSize: 12},
  presetRow: {marginTop: spacing.xs},
  footer: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: 0.5},
  summary: {marginTop: spacing.base, padding: spacing.sm, borderWidth: 0.5, borderRadius: radius.md, gap: 2},
});
