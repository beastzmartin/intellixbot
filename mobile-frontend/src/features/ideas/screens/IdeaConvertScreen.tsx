/**
 * Idea-to-Task Conversion Screen.
 *
 * Supports two server-validated paths:
 *  1. Direct single-task conversion via GET /ideas/:id/conversion/prefill + POST /ideas/:id/convert
 *  2. Multi-task AI breakdown via GET /ai/ideas/:id/task-plan -> AiTaskCreator -> POST /ai/ideas/:id/link-tasks
 *
 * Enforces approval readiness and explicit share confirmation for PRIVATE ideas,
 * prevents duplicate conversions with an idempotency key, and never marks an idea
 * converted when task creation fails.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {generateUuidV4} from '../../../infrastructure/offline';
import type {IdeasStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  convertIdeaToTask,
  fetchIdeaAiTaskPlan,
  fetchIdeaConversionPrefill,
  fetchWorkspaceProjects,
} from '../api/ideasApi';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeaConvert'>;

const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'] as const;

export function IdeaConvertScreen({route, navigation}: Props): React.JSX.Element {
  const {ideaId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const canPromote = useCapability('ideas.promote', scope) === 'allowed';
  const canUseAi = useCapability('ai.tasks', scope) === 'allowed';
  const idempotencyKeyRef = useRef(generateUuidV4());

  const prefill = useScopedQuery({
    scope,
    key: ['ideas', 'prefill', ideaId],
    enabled: canPromote,
    load: useCallback(signal => fetchIdeaConversionPrefill(scope, ideaId, signal), [scope, ideaId]),
  });

  const projectsQuery = useScopedQuery({
    scope,
    key: ['workspace', 'projects'],
    enabled: canPromote,
    load: useCallback(signal => fetchWorkspaceProjects(scope, signal), [scope]),
  });

  const [title, setTitle] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [priority, setPriority] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null | undefined>(undefined);
  const [confirmShare, setConfirmShare] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  if (!canPromote) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="You do not have permission to convert ideas into tasks." />
      </View>
    );
  }

  if (prefill.status === 'loading' && prefill.data == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  if (prefill.data == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="error" message={prefill.error} onRetry={prefill.refresh} />
      </View>
    );
  }

  const data = prefill.data;
  const effectiveTitle = title ?? data.task.title;
  const effectiveDescription = description ?? data.task.description ?? '';
  const effectivePriority = priority ?? data.task.priority ?? 'MEDIUM';
  const effectiveProjectId = projectId === undefined ? data.task.projectId : projectId;
  const shareSatisfied = !data.requiresShareConfirmation || confirmShare;

  const handleConvertSingle = async (): Promise<void> => {
    if (effectiveTitle.trim() === '' || submitting) {
      return;
    }
    if (!data.approvalSatisfied) {
      setErrorText('This idea requires reviewer approval before conversion.');
      return;
    }
    if (!shareSatisfied) {
      setErrorText('Confirm sharing this private idea before converting it into a task.');
      return;
    }

    setSubmitting(true);
    setErrorText(null);
    try {
      const write = await convertIdeaToTask(scope, ideaId, {
        task: {
          title: effectiveTitle.trim(),
          description: effectiveDescription.trim() || undefined,
          priority: effectivePriority,
          projectId: effectiveProjectId ?? undefined,
          assigneeIds: data.task.assigneeIds,
          idempotencyKey: idempotencyKeyRef.current,
        },
        confirmShare: data.requiresShareConfirmation ? confirmShare : undefined,
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        invalidateScoped(['ideas'], scope);
        invalidateScoped(['tasks'], scope);
        navigation.replace('TaskDetail', {
          taskId: write.result.data.taskId,
          workspaceId: scope.workspaceId,
        });
      } else {
        setErrorText(write.result.problem.detail ?? 'Idea conversion failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handlePlanMultiTaskWithAi = async (): Promise<void> => {
    if (!data.approvalSatisfied) {
      setErrorText('This idea requires reviewer approval before planning tasks.');
      return;
    }
    if (!shareSatisfied) {
      setErrorText('Confirm sharing this private idea before turning it into tasks.');
      return;
    }
    setLoadingPlan(true);
    setErrorText(null);
    try {
      const res = await fetchIdeaAiTaskPlan(scope, ideaId);
      if (res != null && res.ok) {
        const resolvedPlanProjectId = res.data.projectId ?? effectiveProjectId;
        navigation.navigate('AiTaskCreator', {
          ideaId,
          initialInstruction: res.data.instruction,
          ...(resolvedPlanProjectId != null ? {projectId: resolvedPlanProjectId} : {}),
          ...(data.requiresShareConfirmation ? {confirmShare} : {}),
        });
      } else if (res != null) {
        setErrorText(res.problem.detail ?? 'Could not build AI task plan.');
      }
    } finally {
      setLoadingPlan(false);
    }
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {!data.approvalSatisfied && (
        <View style={[styles.warningBox, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="bodySm" color="warning">
            Approval required: this idea must be approved by a reviewer before conversion.
          </Text>
        </View>
      )}

      {data.requiresShareConfirmation && (
        <Pressable
          onPress={() => setConfirmShare(v => !v)}
          style={[styles.card, {backgroundColor: tokens.semanticWarningSurface, borderColor: tokens.semanticWarning}]}
        >
          <Text variant="labelMd" color="warning">
            {confirmShare ? '☑' : '☐'} Confirm sharing private idea
          </Text>
          <Text variant="bodySm" color="secondary">
            Converting a Sketchpad (private) idea creates workspace task(s) visible to project/task members.
          </Text>
        </Pressable>
      )}

      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <Text variant="labelSm" color="secondary">
          Task title
        </Text>
        <TextInput
          value={effectiveTitle}
          onChangeText={setTitle}
          style={[
            styles.input,
            {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
          ]}
        />

        <Text variant="labelSm" color="secondary">
          Description
        </Text>
        <TextInput
          value={effectiveDescription}
          onChangeText={setDescription}
          multiline
          style={[
            styles.input,
            styles.multiline,
            {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
          ]}
        />

        <Text variant="labelSm" color="secondary">
          Priority
        </Text>
        <View style={styles.chipRow}>
          {PRIORITIES.map(p => {
            const active = p === effectivePriority;
            return (
              <Pressable
                key={p}
                onPress={() => setPriority(p)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                    backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                  },
                ]}
              >
                <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                  {p}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {(projectsQuery.data ?? []).length > 0 && (
          <>
            <Text variant="labelSm" color="secondary">
              Target project
            </Text>
            <View style={styles.chipRow}>
              <Pressable
                onPress={() => setProjectId(null)}
                style={[
                  styles.chip,
                  {
                    borderColor: effectiveProjectId == null ? tokens.brandPrimary : tokens.borderDefault,
                    backgroundColor: effectiveProjectId == null ? tokens.surfaceElevated : tokens.canvas,
                  },
                ]}
              >
                <Text variant="labelSm" color={effectiveProjectId == null ? 'brand' : 'secondary'}>
                  No project
                </Text>
              </Pressable>
              {(projectsQuery.data ?? []).slice(0, 10).map(proj => {
                const active = effectiveProjectId === proj.id;
                return (
                  <Pressable
                    key={proj.id}
                    onPress={() => setProjectId(proj.id)}
                    style={[
                      styles.chip,
                      {
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                        backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                      },
                    ]}
                  >
                    <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                      {proj.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </View>

      {errorText != null && (
        <View style={[styles.warningBox, {backgroundColor: tokens.semanticDangerSurface}]}>
          <Text variant="bodySm" color="danger">
            {errorText}
          </Text>
        </View>
      )}

      <Button
        label="Convert into 1 task"
        size="lg"
        loading={submitting}
        disabled={!data.approvalSatisfied || !shareSatisfied}
        onPress={() => void handleConvertSingle()}
      />

      {canUseAi && (
        <Button
          label="Break into multiple tasks with AI"
          variant="secondary"
          size="lg"
          loading={loadingPlan}
          disabled={!data.approvalSatisfied || !shareSatisfied}
          onPress={() => void handlePlanMultiTaskWithAi()}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  warningBox: {padding: spacing.md, borderRadius: radius.md},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.sm,
  },
  input: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
  },
  multiline: {minHeight: 100, textAlignVertical: 'top'},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
});
