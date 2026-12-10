/**
 * AI Task Creator Screen (Natural Language & Voice -> Validated Tasks).
 *
 * Also handles Idea-to-Task multi-task breakdown when navigated with
 * `ideaId` + `initialInstruction` + `confirmShare`, calling
 * POST /workspaces/{id}/ai/ideas/{ideaId}/link-tasks only after tasks are
 * confirmed created on the server.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {TasksStackParamList} from '../../../navigation/types';
import {linkIdeaAiTasks} from '../../ideas/api/ideasApi';
import {useScope} from '../../workspaces';
import {createAiTasks, fetchAiTaskContext, generateAiTaskDrafts} from '../api/aiApi';
import {AiDraftCard} from '../components/AiDraftCard';
import {VoiceCaptureBar} from '../components/VoiceCaptureBar';
import {
  createBatchIdempotencyKey,
  createBlankDraft,
  removeDraftFromList,
  updateDraftInList,
} from '../generation/taskDraftManager';
import {
  deleteAiDraft,
  loadAiDrafts,
  saveAiDraft,
  type OfflineAiDraft,
} from '../services/aiDraftStore';
import {transitionAiState, type AiProcessingState} from '../services/aiProcessingStateMachine';
import type {CreateTasksResult, DraftWarning, TaskDraft} from '../types';
import {validateDraftsOnServer} from '../validation/draftValidator';

type Props = NativeStackScreenProps<TasksStackParamList, 'AiTaskCreator'>;

function aiStatusLabel(state: AiProcessingState): string {
  switch (state) {
    case 'IDLE':
      return 'Ready';
    case 'RECORDING':
      return 'Recording voice…';
    case 'RECORDING_PAUSED':
      return 'Recording paused';
    case 'RECORDING_READY':
      return 'Audio ready';
    case 'UPLOADING':
      return 'Uploading audio…';
    case 'TRANSCRIBING':
      return 'Transcribing voice…';
    case 'TRANSCRIPT_READY':
      return 'Voice transcript ready';
    case 'GENERATING':
      return 'Drafting tasks…';
    case 'DRAFT_READY':
      return 'Review drafts below';
    case 'VALIDATING':
      return 'Checking drafts…';
    case 'SUBMITTING':
      return 'Creating tasks…';
    case 'COMPLETED':
      return 'Tasks created';
    case 'CANCELLED':
      return 'Cancelled';
    case 'FAILED':
      return 'Check details below';
  }
}

export function AiTaskCreatorScreen({route, navigation}: Props): React.JSX.Element {
  const params = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const canUse = useCapability('ai.tasks', scope) === 'allowed';
  const batchKeyRef = useRef(createBatchIdempotencyKey());

  const [instruction, setInstruction] = useState(params?.initialInstruction ?? '');
  const [drafts, setDrafts] = useState<TaskDraft[]>([]);
  const [batchWarnings, setBatchWarnings] = useState<DraftWarning[]>([]);
  const [lastAiRequestId, setLastAiRequestId] = useState<string | undefined>(undefined);
  const [processingState, setProcessingState] = useState<AiProcessingState>('IDLE');
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineAiDraft[]>([]);
  const [offlineBanner, setOfflineBanner] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [validating, setValidating] = useState(false);
  const [creating, setCreating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [createResult, setCreateResult] = useState<CreateTasksResult | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const t = setTimeout(() => setToastMessage(null), 3500);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const refreshOfflineDrafts = useCallback(() => {
    void loadAiDrafts(scope).then(setOfflineDrafts);
  }, [scope]);

  useEffect(() => {
    refreshOfflineDrafts();
  }, [refreshOfflineDrafts]);

  const ctxQuery = useScopedQuery({
    scope,
    key: ['ai', 'tasks', 'context'],
    enabled: canUse,
    load: useCallback(signal => fetchAiTaskContext(scope, signal), [scope]),
  });

  useEffect(() => {
    if (params?.initialInstruction != null && instruction === '') {
      setInstruction(params.initialInstruction);
    }
  }, [params?.initialInstruction, instruction]);

  const handleSaveOfflineDraft = useCallback(async () => {
    if (instruction.trim() === '') {
      return;
    }
    await saveAiDraft(scope, {instruction: instruction.trim()});
    refreshOfflineDrafts();
    setOfflineBanner('Draft saved on this device. Internet connection required for AI processing.');
  }, [instruction, scope, refreshOfflineDrafts]);

  const handleGenerate = useCallback(async () => {
    if (instruction.trim() === '' || generating) {
      return;
    }
    setProcessingState(prev => transitionAiState(prev, 'BEGIN_GENERATE'));
    setGenerating(true);
    setErrorText(null);
    setOfflineBanner(null);
    setCreateResult(null);
    batchKeyRef.current = createBatchIdempotencyKey();
    try {
      const write = await generateAiTaskDrafts(scope, {
        instruction: instruction.trim(),
        projectId: params?.projectId,
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        setDrafts(write.result.data.drafts);
        setBatchWarnings(write.result.data.warnings);
        setLastAiRequestId(write.result.data.meta?.requestId || undefined);
        setProcessingState(prev => transitionAiState(prev, 'GENERATE_SUCCEEDED'));
      } else {
        setProcessingState(prev => transitionAiState(prev, 'FAIL'));
        setErrorText(write.result.problem.detail ?? 'Could not draft tasks.');
      }
    } finally {
      setGenerating(false);
    }
  }, [instruction, generating, scope, params?.projectId]);

  const handleValidate = useCallback(async () => {
    if (drafts.length === 0 || validating) {
      return;
    }
    setProcessingState(prev => transitionAiState(prev, 'BEGIN_VALIDATE'));
    setValidating(true);
    setErrorText(null);
    try {
      const res = await validateDraftsOnServer(scope, drafts);
      if (res.ok && res.drafts != null) {
        setDrafts(res.drafts);
        setProcessingState(prev => transitionAiState(prev, 'VALIDATE_SUCCEEDED'));
        if (res.ready === true) {
          setToastMessage(`All ${res.drafts.length} task(s) passed server validation.`);
        } else {
          setErrorText('Some drafts have validation issues marked on their cards.');
        }
      } else {
        setProcessingState(prev => transitionAiState(prev, 'FAIL'));
        setErrorText(res.error ?? 'Validation failed.');
      }
    } finally {
      setValidating(false);
    }
  }, [drafts, validating, scope]);

  const handleCreate = useCallback(async () => {
    if (drafts.length === 0 || creating) {
      return;
    }
    setProcessingState(prev => transitionAiState(prev, 'BEGIN_SUBMIT'));
    setCreating(true);
    setErrorText(null);
    try {
      const validation = await validateDraftsOnServer(scope, drafts);
      if (!validation.ok || validation.drafts == null) {
        setProcessingState(prev => transitionAiState(prev, 'FAIL'));
        setErrorText(validation.error ?? 'Server validation failed.');
        return;
      }
      setDrafts(validation.drafts);
      if (validation.ready !== true) {
        setProcessingState(prev => transitionAiState(prev, 'FAIL'));
        setErrorText('Fix the validation errors on the draft cards before creating.');
        return;
      }

      const write = await createAiTasks(scope, {
        drafts: validation.drafts,
        idempotencyKey: batchKeyRef.current,
        aiRequestId: lastAiRequestId,
      });
      if (!write.stillCurrent) {
        return;
      }
      if (!write.result.ok) {
        setProcessingState(prev => transitionAiState(prev, 'FAIL'));
        setErrorText(write.result.problem.detail ?? 'Task creation failed.');
        return;
      }

      setProcessingState(prev => transitionAiState(prev, 'SUBMIT_SUCCEEDED'));
      const resData = write.result.data;
      setCreateResult(resData);
      invalidateScoped(['tasks'], scope);

      if (params?.ideaId != null && resData.created.length > 0) {
        const linkWrite = await linkIdeaAiTasks(scope, params.ideaId, {
          taskIds: resData.created.map(c => c.taskId),
          confirmShare: params.confirmShare,
        });
        if (linkWrite.stillCurrent && !linkWrite.result.ok) {
          setErrorText(
            `Tasks were created, but linking to the idea failed: ${linkWrite.result.problem.detail ?? 'Please retry.'}`,
          );
          return;
        }
        invalidateScoped(['ideas'], scope);
      }
    } finally {
      setCreating(false);
    }
  }, [drafts, creating, scope, lastAiRequestId, params?.ideaId, params?.confirmShare]);

  if (!canUse) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="AI task creation requires ai.use and task.create permissions." />
      </View>
    );
  }

  if (ctxQuery.status === 'loading' && ctxQuery.data == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  const ctx = ctxQuery.data;
  if (ctx == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState
          kind={ctxQuery.status === 'offline' ? 'offline' : 'error'}
          message={ctxQuery.error}
          onRetry={ctxQuery.refresh}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
      {!ctx.available && (
        <View style={[styles.notice, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="bodySm" color="warning">
            {ctx.reason ?? 'AI Task Creator is currently disabled for this workspace.'}
          </Text>
        </View>
      )}

      <VoiceCaptureBar
        scope={scope}
        limits={ctx.limits}
        disabled={!ctx.available}
        onTranscribed={text => {
          setProcessingState('TRANSCRIPT_READY');
          setInstruction(prev => (prev.trim() === '' ? text : `${prev}\n${text}`));
        }}
      />

      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <TextField
          label={`Describe what needs doing (English, Hindi, Hinglish) · ${ctx.timezone} · ${aiStatusLabel(processingState)}`}
          value={instruction}
          onChangeText={setInstruction}
          placeholder="e.g. Create onboarding checklist for Raj by Friday 5pm..."
          multiline
          maxLength={ctx.limits.maxInputChars}
        />
        <View style={styles.rowActions}>
          <Button
            label={drafts.length > 0 ? 'Redraft with AI' : 'Generate task drafts'}
            loading={generating}
            disabled={!ctx.available || instruction.trim() === ''}
            style={styles.flexOne}
            onPress={() => void handleGenerate()}
          />
          <Button
            label="Save offline"
            variant="ghost"
            disabled={instruction.trim() === ''}
            onPress={() => void handleSaveOfflineDraft()}
          />
          <Button
            label="+ Manual"
            variant="secondary"
            onPress={() => setDrafts(prev => [...prev, createBlankDraft(prev)])}
          />
        </View>
      </View>

      {offlineBanner != null && (
        <View style={[styles.notice, {backgroundColor: tokens.semanticInfoSurface}]}>
          <Text variant="bodySm" color="secondary">
            {offlineBanner}
          </Text>
        </View>
      )}

      {offlineDrafts.length > 0 && drafts.length === 0 && (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <Text variant="labelSm" color="secondary">
            Saved on this device ({offlineDrafts.length})
          </Text>
          {offlineDrafts.slice(0, 3).map(d => (
            <View key={d.id} style={styles.rowActions}>
              <Button
                label={d.instruction.slice(0, 36)}
                size="sm"
                variant="secondary"
                style={styles.flexOne}
                onPress={() => setInstruction(d.instruction)}
              />
              <Button
                label="Delete"
                size="sm"
                variant="ghost"
                onPress={() => {
                  void deleteAiDraft(scope, d.id).then(refreshOfflineDrafts);
                }}
              />
            </View>
          ))}
        </View>
      )}

      {errorText != null && (
        <View style={[styles.notice, {backgroundColor: tokens.semanticDangerSurface}]}>
          <Text variant="bodySm" color="danger">
            {errorText}
          </Text>
        </View>
      )}

      {batchWarnings.length > 0 && (
        <View style={[styles.notice, {backgroundColor: tokens.semanticWarningSurface}]}>
          {batchWarnings.map((w, idx) => (
            <Text key={idx} variant="bodySm" color="warning">
              • {w.message}
            </Text>
          ))}
        </View>
      )}

      {drafts.map(draft => (
        <AiDraftCard
          key={draft.ref}
          scope={scope}
          draft={draft}
          instruction={instruction}
          context={ctx}
          onChange={updated => setDrafts(prev => updateDraftInList(prev, draft.ref, () => updated))}
          onRemove={() => setDrafts(prev => removeDraftFromList(prev, draft.ref))}
        />
      ))}

      {drafts.length > 0 && (
        <View style={styles.footerButtons}>
          <Button
            label="Check on server"
            variant="secondary"
            loading={validating}
            onPress={() => void handleValidate()}
          />
          <Button
            label={`Confirm & create ${drafts.length} task${drafts.length > 1 ? 's' : ''}`}
            variant="primary"
            size="lg"
            loading={creating}
            onPress={() => void handleCreate()}
          />
        </View>
      )}

      {createResult != null && (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <Text variant="headingSm">
            Created {createResult.createdCount} task(s)
          </Text>
          {createResult.created.map(c => (
            <Button
              key={c.taskId}
              label={`Open: ${c.title}`}
              size="sm"
              variant="secondary"
              onPress={() =>
                navigation.navigate('TaskDetail', {
                  taskId: c.taskId,
                  workspaceId: scope.workspaceId,
                })
              }
            />
          ))}
          {createResult.failed.length > 0 && (
            <>
              {createResult.failed.map(f => (
                <Text key={f.ref} variant="bodySm" color="danger">
                  • {f.ref}: {f.message}
                </Text>
              ))}
              <Button
                label="Retry failed (safe idempotent)"
                size="sm"
                variant="primary"
                onPress={() => void handleCreate()}
              />
            </>
          )}
        </View>
      )}
      </ScrollView>
      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  notice: {padding: spacing.md, borderRadius: radius.md, gap: 4},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  rowActions: {flexDirection: 'row', gap: spacing.sm},
  flexOne: {flex: 1},
  footerButtons: {gap: spacing.sm},
});
