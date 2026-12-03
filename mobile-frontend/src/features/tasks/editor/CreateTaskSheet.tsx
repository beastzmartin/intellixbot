/**
 * Create-task bottom sheet.
 *
 * Idempotency: a UUID v4 is generated once when the sheet opens and reused
 * on retries. The server deduplicates by this key (409 TASK_ALREADY_EXISTS
 * or the same task returned with `deduplicated: true`).
 *
 * Draft: title/description/dueDate persisted to PUT /workspaces/{id}/task-drafts
 * on every meaningful change and cleared on successful create or explicit dismiss.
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

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {generateAiTaskDrafts} from '../../ai/api/aiApi';
import {AiTextActionMenu} from '../../ai/components/AiTextActionMenu';
import {VoiceCaptureBar} from '../../ai/components/VoiceCaptureBar';
import type {ConfirmedScope} from '../../workspaces/types';
import type {CreateContext} from '../api/schemas';
import {createUnifiedTask, fetchCreateContext, saveTaskDraft, deleteTaskDraft} from '../api/tasks';
import {DeadlinePicker} from '../deadlines/DeadlinePicker';

function newIdempotencyKey(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

interface FieldIssue {
  field: string;
  message: string;
}

interface Props {
  scope: ConfirmedScope;
  visible: boolean;
  onClose: () => void;
  onCreated: (taskId: string) => void;
  defaultProjectId?: string;
  defaultTaskListId?: string;
}

export function CreateTaskSheet({scope, visible, onClose, onCreated, defaultProjectId, defaultTaskListId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canAiTasks = useCapability('ai.tasks', scope) === 'allowed';
  const idempotencyKey = useRef(newIdempotencyKey());
  const [entryMode, setEntryMode] = useState<'manual' | 'ai' | 'voice'>('manual');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiDrafting, setAiDrafting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<string | null>(null);
  const [statusId, setStatusId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [isAllDay, setIsAllDay] = useState(true);
  const [dueTimezone, setDueTimezone] = useState<string | null>(null);
  const [showDeadline, setShowDeadline] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldIssue[]>([]);

  const ctxQuery = useScopedQuery<CreateContext>({
    scope,
    key: ['create-context'],
    enabled: visible,
    load: useCallback((signal: AbortSignal) => fetchCreateContext(scope, signal), [scope]),
  });

  // Reset idempotency key on open
  useEffect(() => {
    if (visible) {
      idempotencyKey.current = newIdempotencyKey();
      setTitle('');
      setDescription('');
      setPriority(null);
      setStatusId(null);
      setDueDate(null);
      setIsAllDay(true);
      setDueTimezone(null);
      setFieldErrors([]);
    }
  }, [visible]);

  // Auto-select default status when context loads
  useEffect(() => {
    if (ctxQuery.data != null && statusId == null) {
      const def = ctxQuery.data.statuses.find(s => s.isDefault) ?? ctxQuery.data.statuses[0];
      if (def != null) {
        setStatusId(def.id);
      }
    }
  }, [ctxQuery.data, statusId]);

  // Draft persistence (debounced)
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!visible || title.length === 0) {
      return;
    }
    if (draftTimer.current != null) {
      clearTimeout(draftTimer.current);
    }
    draftTimer.current = setTimeout(() => {
      void saveTaskDraft(scope, {title, description, priority, statusId, dueDate, isAllDay, dueTimezone});
    }, 1500);
    return () => {
      if (draftTimer.current != null) {
        clearTimeout(draftTimer.current);
      }
    };
  }, [visible, scope, title, description, priority, statusId, dueDate, isAllDay, dueTimezone]);

  const handleDismiss = useCallback(() => {
    Keyboard.dismiss();
    if (title.length > 0) {
      Alert.alert('Discard task?', 'Your draft will be deleted.', [
        {text: 'Keep editing', style: 'cancel'},
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            void deleteTaskDraft(scope);
            onClose();
          },
        },
      ]);
    } else {
      onClose();
    }
  }, [title, scope, onClose]);

  const handleCreate = useCallback(async () => {
    if (title.trim().length === 0) {
      setFieldErrors([{field: 'title', message: 'Title is required.'}]);
      return;
    }
    setSubmitting(true);
    setFieldErrors([]);
    try {
      const trimmedDesc = description.trim();
      const {result, stillCurrent} = await createUnifiedTask(scope, {
        title: title.trim(),
        ...(trimmedDesc !== '' ? {description: trimmedDesc} : {}),
        ...(priority != null ? {priority} : {}),
        ...(statusId != null ? {statusId} : {}),
        ...(dueDate != null ? {dueDate, isAllDay, hasExplicitTime: !isAllDay} : {}),
        ...(dueTimezone != null ? {dueTimezone} : {}),
        ...(defaultProjectId != null ? {projectId: defaultProjectId} : {}),
        ...(defaultTaskListId != null ? {taskListId: defaultTaskListId} : {}),
        idempotencyKey: idempotencyKey.current,
      });
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        await deleteTaskDraft(scope);
        const createdId = result.data.primaryTask?.id;
        if (createdId != null) {
          onCreated(createdId);
        } else {
          onClose();
        }
      } else {
        const problemObj = result.problem as {fieldIssues?: FieldIssue[]};
        const issues: FieldIssue[] = problemObj.fieldIssues ?? [];
        if (issues.length > 0) {
          setFieldErrors(issues);
        } else {
          Alert.alert('Could not create task', result.problem.detail ?? 'Something went wrong.');
        }
      }
    } finally {
      setSubmitting(false);
    }
  }, [scope, title, description, priority, statusId, dueDate, isAllDay, dueTimezone, defaultProjectId, defaultTaskListId, onCreated, onClose]);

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
  const ctx = ctxQuery.data;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleDismiss}>
      <KeyboardAvoidingView
        style={[styles.modal, {backgroundColor: tokens.canvas}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={handleDismiss} style={styles.headerBtn}>
            <Text style={[styles.headerBtnText, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Cancel</Text>
          </Pressable>
          <Text style={[styles.headerTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>New task</Text>
          <Pressable onPress={() => void handleCreate()} disabled={submitting} style={styles.headerBtn}>
            {submitting ? (
              <ActivityIndicator size="small" color={tokens.brandPrimary} />
            ) : (
              <Text style={[styles.headerBtnText, {fontFamily: fontFamilies.sansSemiBold, color: tokens.brandPrimary}]}>Create</Text>
            )}
          </Pressable>
        </View>

        <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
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
              returnKeyType="next"
              autoFocus
              maxLength={500}
            />
            {titleError != null && (
              <Text style={[styles.fieldError, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>
                {titleError.message}
              </Text>
            )}
          </View>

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

          {/* Priority picker */}
          <View style={[styles.pickerRow, {borderColor: tokens.hairline}]}>
            <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Priority</Text>
            <View style={styles.chipRow}>
              {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map(p => (
                <Pressable
                  key={p}
                  onPress={() => setPriority(priority === p ? null : p)}
                  style={[
                    styles.chip,
                    {
                      borderColor: priority === p ? tokens.brandPrimary : tokens.borderDefault,
                      backgroundColor: priority === p ? tokens.brandPrimary : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      {
                        fontFamily: fontFamilies.sansRegular,
                        color: priority === p ? tokens.textOnBrand : tokens.textSecondary,
                      },
                    ]}
                  >
                    {p.charAt(0) + p.slice(1).toLowerCase()}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Status picker */}
          {ctx != null && ctx.statuses.length > 0 && (
            <View style={[styles.pickerRow, {borderColor: tokens.hairline}]}>
              <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Status</Text>
              <View style={styles.chipRow}>
                {ctx.statuses.map(s => (
                  <Pressable
                    key={s.id}
                    onPress={() => setStatusId(s.id)}
                    style={[
                      styles.chip,
                      {
                        borderColor: statusId === s.id ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: statusId === s.id ? tokens.brandPrimary : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {fontFamily: fontFamilies.sansRegular, color: statusId === s.id ? tokens.textOnBrand : tokens.textSecondary},
                      ]}
                    >
                      {s.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Deadline */}
          <View style={[styles.pickerRow, {borderColor: tokens.hairline}]}>
            <Text style={[styles.fieldLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textSecondary}]}>Due date</Text>
            <Pressable onPress={() => setShowDeadline(true)}>
              <Text style={[styles.fieldValue, {fontFamily: fontFamilies.sansRegular, color: dueDate != null ? tokens.textPrimary : tokens.textDisabled}]}>
                {dueDate != null ? dueDate.slice(0, 10) : 'None'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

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
  headerBtn: {minWidth: 60, alignItems: 'center'},
  headerBtnText: {fontSize: 15},
  headerTitle: {fontSize: 15},
  body: {flex: 1, paddingHorizontal: spacing.base},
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
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  chipText: {fontSize: 12},
});
