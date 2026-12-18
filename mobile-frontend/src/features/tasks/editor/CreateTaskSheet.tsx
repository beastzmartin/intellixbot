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
import {Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {Modal} from '../../../design/components/Modal';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fetchAiTaskContext, generateAiTaskDrafts} from '../../ai/api/aiApi';
import {AiTextActionMenu} from '../../ai/components/AiTextActionMenu';
import {VoiceCaptureBar} from '../../ai/components/VoiceCaptureBar';
import type {AiTaskContext, DraftWarning, TaskDraft} from '../../ai/types';
import type {ConfirmedScope} from '../../workspaces/types';
import {createTaskInList, createTaskInProject} from '../api/collaboration';
import type {CreateContext} from '../api/schemas';
import {createUnifiedTask, fetchCreateContext, saveTaskDraft, deleteTaskDraft} from '../api/tasks';
import {fetchTemplates, resolveTemplate} from '../api/unit11';
import type {ResolvedTemplate, TaskTemplate} from '../api/unit11Schemas';
import {confirmWorkloadOverride, needsWorkloadConfirmation} from '../collab/workloadGate';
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
import {draftToSheet, instructionFromSheet, listSummary} from './aiFill';

/** Several AI drafts (or one the phone form cannot fully hold), handed to the full review screen. */
export interface AiReviewPrefill {
  instruction: string;
  drafts: TaskDraft[];
  warnings: DraftWarning[];
  aiRequestId?: string | undefined;
}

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
  /**
   * Show AI drafts the form cannot hold in the full review screen. Without it (sheets opened inside a list or
   * project) AI drafts one task and fills what fits, listing the rest.
   */
  onReviewAiDrafts?: (prefill: AiReviewPrefill) => void;
  /** Department the new task is for (opened from a department). */
  defaultDepartmentId?: string;
}

interface AiFillSnapshot {
  title: string;
  description: string;
  priority: string | null;
  projectId: string | null;
  assigneeIds: string[];
  labelIds: string[];
  dueDate: string | null;
  isAllDay: boolean;
  dueTimezone: string | null;
  adv: AdvancedCreateState;
}

export function CreateTaskSheet({scope, visible, onClose, onCreated, defaultProjectId, defaultTaskListId, parent, onReviewAiDrafts, defaultDepartmentId}: Props): React.JSX.Element {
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
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<{summary: string; notCarried: string; warnings: string[]} | null>(null);
  const [aiSnapshot, setAiSnapshot] = useState<AiFillSnapshot | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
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
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldIssue[]>([]);
  const [more, setMore] = useState(false);
  // Only the general "new task" keeps a draft; creating inside a list or project starts clean.
  const keepsDraft = parent == null && defaultProjectId == null && defaultDepartmentId == null;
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
    setSubmitError(null);
    setConfirmDiscard(false);
    setFieldErrors([]);
    setProjectId(defaultProjectId ?? null);
    setTaskListId(defaultTaskListId ?? null);
    setAssigneeIds([]);
    setLabelIds([]);
    setTemplate(null);
    setTemplateError(null);
    setAiNote(null);
    setAiSnapshot(null);
    setAiError(null);
    setVoiceOpen(false);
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
      void saveTaskDraft(scope, {
        contextKey: 'global',
        ...(d.title.trim() ? {title: d.title.trim().slice(0, 255)} : {}),
        draftData: d as unknown as Record<string, unknown>,
      });
    }, 1500);
    return () => {
      if (draftTimer.current != null) {
        clearTimeout(draftTimer.current);
      }
    };
  }, [visible, scope, keepsDraft, draftReady, draftJson]);

  const handleDismiss = useCallback(() => {
    Keyboard.dismiss();
    if (keepsDraft && hasInput && !submittingRef.current) {
      if (draftTimer.current != null) {
        clearTimeout(draftTimer.current);
        draftTimer.current = null;
      }
      const d = draftRef.current;
      void saveDraft(scope, d);
      void saveTaskDraft(scope, {
        contextKey: 'global',
        ...(d.title.trim() ? {title: d.title.trim().slice(0, 255)} : {}),
        draftData: d as unknown as Record<string, unknown>,
      });
    }
    if (keepsDraft || !hasInput) {
      onClose();
      return;
    }
    setConfirmDiscard(true);
  }, [keepsDraft, hasInput, onClose, scope]);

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
      setSubmitError(null);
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
        ...(defaultDepartmentId != null && parent == null ? {departmentIds: [defaultDepartmentId]} : {}),
        ...advancedPayload(adv, {dueDate, timezone: dueTimezone ?? workspaceTz}),
        idempotencyKey: idempotencyKey.current,
      };
      let createdId: string | null = null;
      let failure: {problem: {detail?: string | undefined; code?: string | undefined; fieldIssues?: FieldIssue[] | undefined}} | null = null;
      // A CONFIRM workload policy answers WORKLOAD_CONFIRMATION_REQUIRED; ask once, then resend with the override.
      let override = false;
      for (;;) {
      const req = override ? {...common, overrideOverloadWarning: true, idempotencyKey: idempotencyKey.current} : common;
      if (parent != null) {
        const w = parent.kind === 'list' ? await createTaskInList(scope, parent.id, req) : await createTaskInProject(scope, parent.id, {...req, ...(taskListId != null ? {taskListId} : {})});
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
          ...req,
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
        if (failure != null && !override && needsWorkloadConfirmation(failure.problem.code)) {
          if (await confirmWorkloadOverride(failure.problem.detail)) {
            // Nothing was created by the refused request; a fresh key keeps the retry from replaying it.
            idempotencyKey.current = newIdempotencyKey();
            override = true;
            failure = null;
            continue;
          }
        }
        break;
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
          setSubmitError(failure.problem.detail ?? 'Something went wrong. Try again; the same request will not create a duplicate.');
        }
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [keepsDraft, scope, title, description, priority, statusId, dueDate, isAllDay, dueTimezone, assigneeIds, labelIds, projectId, taskListId, parent, template, onCreated, onClose, adv, advIssues, workspaceTz, defaultDepartmentId]);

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

  // AI lives inside this sheet. Hidden (not disabled) when this person or workspace has no AI.
  const aiCtxQuery = useScopedQuery<AiTaskContext>({
    scope,
    key: ['ai', 'tasks', 'context'],
    enabled: visible && canAiTasks,
    load: useCallback((signal: AbortSignal) => fetchAiTaskContext(scope, signal), [scope]),
  });
  const aiCtx = aiCtxQuery.data;
  const aiAvailable = canAiTasks && aiCtx != null && aiCtx.available;

  const restoreAiSnapshot = useCallback((snap: AiFillSnapshot) => {
    setTitle(snap.title);
    setDescription(snap.description);
    setPriority(snap.priority);
    setProjectId(snap.projectId);
    setAssigneeIds(snap.assigneeIds);
    setLabelIds(snap.labelIds);
    setDueDate(snap.dueDate);
    setIsAllDay(snap.isAllDay);
    setDueTimezone(snap.dueTimezone);
    setAdv(snap.adv);
  }, []);

  /**
   * "Fill with AI": drafts from the title and description (or a voice transcript). One draft the form can
   * hold fills the form; several, or one with details the phone form has no place for, open the full review.
   */
  const handleFillWithAi = useCallback(
    async (override?: string) => {
      const instruction = (override ?? instructionFromSheet(title, description)).trim();
      if (instruction === '' || aiDrafting || aiCtx == null) {
        return;
      }
      if (instruction.length > aiCtx.limits.maxInputChars) {
        setAiError(`That is longer than AI can read at once (${aiCtx.limits.maxInputChars} characters).`);
        return;
      }
      const canReview = onReviewAiDrafts != null && parent == null;
      setAiDrafting(true);
      setAiError(null);
      try {
        const write = await generateAiTaskDrafts(scope, {
          instruction,
          projectId: parent?.kind === 'project' ? parent.id : projectId ?? defaultProjectId,
          ...(canReview ? {} : {maxTasks: 1}),
        });
        if (!write.stillCurrent) {
          return;
        }
        if (!write.result.ok) {
          setAiError(write.result.problem.detail ?? 'AI could not fill the form. Your text is still here; try again.');
          return;
        }
        const {drafts, warnings, meta} = write.result.data;
        const first = drafts[0];
        if (first == null) {
          setAiError('AI could not find a task in that. Say what needs doing, and who or when if you know.');
          return;
        }
        const fill = draftToSheet(first, {
          defaultDueTime: aiCtx.defaultDueTime,
          timezone: aiCtx.timezone,
          canAssign,
          canLabel,
        });
        if (canReview && (drafts.length > 1 || fill.notCarried.length > 0)) {
          // The text becomes the review's instruction; don't offer it again as an unfinished draft here.
          if (keepsDraft) {
            void saveDraft(scope, null);
          }
          onReviewAiDrafts({instruction, drafts, warnings, aiRequestId: meta?.requestId || undefined});
          return;
        }
        setAiSnapshot({title, description, priority, projectId, assigneeIds, labelIds, dueDate, isAllDay, dueTimezone, adv});
        if (fill.title !== '') {
          setTitle(fill.title);
        }
        if (fill.description !== '') {
          setDescription(fill.description);
        }
        if (fill.priority != null) {
          setPriority(fill.priority);
        }
        if (fill.projectId != null && parent == null) {
          setProjectId(fill.projectId);
          setTaskListId(null);
        }
        if (fill.assigneeIds.length > 0) {
          setAssigneeIds(fill.assigneeIds);
        }
        if (fill.labelIds.length > 0) {
          setLabelIds(fill.labelIds);
        }
        if (fill.dueDate != null) {
          setDueDate(fill.dueDate);
          setIsAllDay(fill.isAllDay);
          setDueTimezone(fill.dueTimezone);
        }
        setAdv(current => ({
          ...current,
          ...(fill.advanced.startDate != null ? {startDate: fill.advanced.startDate} : {}),
          ...(fill.advanced.estimateMinutes !== '' ? {estimateMinutes: fill.advanced.estimateMinutes} : {}),
          ...(fill.advanced.checklistItems.length > 0 ? {checklistItems: fill.advanced.checklistItems} : {}),
          ...(fill.advanced.subtasks.length > 0 ? {subtasks: fill.advanced.subtasks} : {}),
          ...(fill.advanced.recurrence.kind !== 'NONE' ? {recurrence: fill.advanced.recurrence} : {}),
          ...(fill.advanced.proof.required ? {proof: fill.advanced.proof} : {}),
        }));
        if (advancedCount(fill.advanced) > 0) {
          setMore(true);
        }
        setFieldErrors([]);
        setAiNote({
          summary: listSummary(fill.filled),
          notCarried: listSummary(fill.notCarried, 6),
          warnings: [...warnings, ...first.warnings].map(w => w.message).filter(m => m !== ''),
        });
      } finally {
        setAiDrafting(false);
      }
    },
    [
      title, description, aiDrafting, aiCtx, onReviewAiDrafts, parent, scope, projectId, defaultProjectId, canAssign, canLabel,
      keepsDraft, priority, assigneeIds, labelIds, dueDate, isAllDay, dueTimezone, adv,
    ],
  );

  const titleError = fieldErrors.find(e => e.field === 'title');
  const moreCount = advCount + (statusId != null ? 1 : 0) + (taskListId != null ? 1 : 0) + labelIds.length + (template != null ? 1 : 0);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={handleDismiss}>
      <KeyboardAvoidingView
        style={[styles.modal, {backgroundColor: tokens.canvas, paddingTop: insets.top}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={handleDismiss} accessibilityRole="button" accessibilityLabel="Cancel" style={styles.headerBtn}>
            <Text variant="bodyLg" color="secondary">
              Cancel
            </Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header">
            New task
          </Text>
          <Button
            label={submitting ? 'Creating…' : 'Create'}
            variant="ghost"
            size="sm"
            loading={submitting}
            disabled={submitting || title.trim() === ''}
            onPress={() => void handleCreate()}
            accessibilityLabel="Create task"
          />
        </View>

        <ScrollView
          style={styles.body}
          contentContainerStyle={styles.bodyContent}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
        >
          {submitError != null && (
            <View style={[styles.banner, {borderColor: tokens.semanticDanger, backgroundColor: tokens.semanticDangerSurface}]} accessibilityRole="alert">
              <Text variant="bodySm" color="danger">
                {submitError}
              </Text>
            </View>
          )}
          {/* Title & Description */}
          <View style={styles.fieldGroup}>
            <TextField
              prominent
              label="Title"
              placeholder={aiAvailable ? 'What needs to get done? Or describe the work' : 'What needs to get done?'}
              value={title}
              onChangeText={setTitle}
              returnKeyType="done"
              onSubmitEditing={() => void handleCreate()}
              blurOnSubmit={false}
              accessibilityLabel="Task title"
              autoFocus
              maxLength={500}
              error={titleError?.message}
            />
            {aiAvailable && aiCtx != null && (
              <View style={styles.aiRow}>
                <View style={styles.aiButtons}>
                  <Button
                    label={aiDrafting ? 'Filling in…' : 'Fill with AI'}
                    icon="sparkles"
                    variant="secondary"
                    size="sm"
                    loading={aiDrafting}
                    disabled={aiDrafting || instructionFromSheet(title, description) === ''}
                    onPress={() => void handleFillWithAi()}
                    accessibilityLabel="Fill the form with AI from what you wrote"
                  />
                  <Button
                    label="Speak"
                    icon="mic"
                    variant="ghost"
                    size="sm"
                    disabled={aiDrafting}
                    onPress={() => setVoiceOpen(v => !v)}
                    accessibilityLabel={voiceOpen ? 'Hide voice input' : 'Speak the task'}
                  />
                </View>
                <Text variant="bodySm" color="muted">
                  {aiDrafting ? 'This can take up to a minute.' : 'Write a title or describe the work in your own words; AI fills the rest. Nothing is created until you tap Create.'}
                </Text>
                {voiceOpen && (
                  <VoiceCaptureBar
                    scope={scope}
                    limits={{maxAudioBytes: aiCtx.limits.maxAudioBytes, maxAudioSeconds: aiCtx.limits.maxAudioSeconds}}
                    onTranscribed={text => {
                      setVoiceOpen(false);
                      // Keep what was said in the form, so nothing is lost if the AI call fails
                      const spoken = [description.trim(), text.trim()].filter(t => t !== '').join('\n');
                      setDescription(spoken);
                      void handleFillWithAi(instructionFromSheet(title, spoken));
                    }}
                  />
                )}
                {aiError != null && (
                  <Text variant="bodySm" color="danger" accessibilityRole="alert">
                    {aiError}
                  </Text>
                )}
                {aiNote != null && (
                  <View style={[styles.banner, {backgroundColor: tokens.semanticInfoSurface}]} accessibilityLiveRegion="polite">
                    <Text variant="bodySm">AI filled {aiNote.summary}. Check them before you create.</Text>
                    {aiNote.notCarried !== '' && (
                      <Text variant="bodySm" color="secondary">
                        Not added here: {aiNote.notCarried}. Set them on the task after it is created.
                      </Text>
                    )}
                    {aiNote.warnings.map(w => (
                      <Text key={w} variant="bodySm" color="warning">
                        {w}
                      </Text>
                    ))}
                    {aiSnapshot != null && (
                      <Button
                        label="Undo AI fill"
                        variant="ghost"
                        size="sm"
                        onPress={() => {
                          restoreAiSnapshot(aiSnapshot);
                          setAiSnapshot(null);
                          setAiNote(null);
                        }}
                      />
                    )}
                  </View>
                )}
              </View>
            )}
          </View>

          <View style={styles.fieldGroup}>
            <TextField
              label="Description"
              placeholder="Add context or notes (optional)"
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={3}
              maxLength={4000}
              accessibilityLabel="Task description"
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
            fields={[...(parent == null ? (['project'] as const) : []), ...(canAssign ? (['assignees'] as const) : []), 'priority']}
            fieldErrors={{
              assignees: fieldErrors.find(e => e.field === 'assigneeIds')?.message,
              labels: fieldErrors.find(e => e.field === 'labelIds')?.message,
              project: fieldErrors.find(e => e.field === 'projectId')?.message,
              taskList: fieldErrors.find(e => e.field === 'taskListId')?.message,
            }}
          />

          {/* Deadline */}
          <View style={[styles.pickerRow, {borderColor: tokens.hairline}]}>
            <Text variant="bodyMd" color="secondary">
              Due date
            </Text>
            <Pressable onPress={() => setShowDeadline(true)} accessibilityRole="button" accessibilityLabel="Due date" style={styles.dueButton}>
              <Text variant="bodyMd" color={dueDate != null ? 'primary' : 'muted'}>
                {dueDate != null ? dueLabel({dueDate, isAllDay} as Parameters<typeof dueLabel>[0])?.text ?? dueDate.slice(0, 10) : 'None'}
              </Text>
              <Icon name="chevron-right" color={tokens.textMuted} size={14} />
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
              return <Chip key={p} label={text} selected={active} accessibilityLabel={`Due ${text}`} onPress={() => applyDuePreset(p)} />;
            })}
          </View>

          <View style={styles.fieldGroup}>
            <MoreOptionsToggle
              label="More options"
              badgeCount={moreCount}
              expanded={more}
              onToggle={() => setMore(v => !v)}
              summary={moreCount > 0 ? `${moreCount} set` : 'List, labels, template, reminders, rules'}
            >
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
                    <Text variant="bodyMd" color="secondary">
                      Template
                    </Text>
                    <View style={styles.dueButton}>
                      <Text variant="bodyMd" color={template != null ? 'primary' : 'brand'}>
                        {resolving ? 'Loading…' : template != null ? template.template.name : 'Start from a template'}
                      </Text>
                      <Icon name="chevron-right" color={template != null ? tokens.textMuted : tokens.brandPrimary} size={14} />
                    </View>
                  </Pressable>
                  {template != null && (
                    <Text variant="caption" color="muted" style={styles.hint}>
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
                    <Text key={i} variant="caption" color="warning" style={styles.hint}>
                      {w}
                    </Text>
                  ))}
                  {templateError != null && (
                    <Text variant="caption" color="danger" style={styles.hint}>
                      {templateError}
                    </Text>
                  )}
                  {template != null && (
                    <Button label="Don't use template" variant="ghost" size="sm" onPress={() => setTemplate(null)} />
                  )}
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
              <Text variant="caption" color="muted" style={styles.hint}>
                Add attachments from the task after creating it, so uploads can show progress and be retried.
              </Text>
            </MoreOptionsToggle>
          </View>

          {requirements.length > 0 && (
            <View style={[styles.summary, {borderColor: tokens.hairline}]} accessibilityLabel={`Before you create: ${requirements.join('. ')}`}>
              <Text variant="labelMd">This task will</Text>
              {requirements.map(r => (
                <Text key={r} variant="bodySm" color="secondary">
                  • {r}
                </Text>
              ))}
            </View>
          )}
          {keepsDraft && hasInput && (
            <View style={styles.clearDraftWrap}>
              <Button label="Clear this draft" variant="ghost" size="sm" onPress={discardDraft} />
            </View>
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

      <ConfirmActionSheet
        visible={confirmDiscard}
        title="Discard task?"
        summary="What you typed will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onClose={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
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
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: {minWidth: 60, minHeight: 44, justifyContent: 'center'},
  body: {flex: 1, width: '100%', maxWidth: 760, alignSelf: 'center'},
  bodyContent: {paddingHorizontal: spacing.base, paddingBottom: spacing.xl},
  banner: {marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md, gap: spacing.xs},
  fieldGroup: {marginTop: spacing.base},
  aiRow: {marginTop: spacing.sm, gap: spacing.sm},
  aiButtons: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  hint: {marginTop: spacing.xs},
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginTop: spacing.xs,
  },
  dueButton: {minHeight: 44, minWidth: 88, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.xs},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  presetRow: {marginTop: spacing.xs},
  clearDraftWrap: {marginTop: spacing.sm, alignSelf: 'flex-start'},
  footer: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, width: '100%', maxWidth: 760, alignSelf: 'center'},
  summary: {marginTop: spacing.base, padding: spacing.md, borderRadius: radius.lg, gap: 2},
});
