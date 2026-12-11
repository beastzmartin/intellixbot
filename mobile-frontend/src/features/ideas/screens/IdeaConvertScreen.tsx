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
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {Icon} from '../../../design/components/Icon';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {generateUuidV4} from '../../../infrastructure/offline';
import type {IdeasStackParamList} from '../../../navigation/types';
import {OptionPickerSheet} from '../../tasks/pickers/OptionPickerSheet';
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
  const [pickingProject, setPickingProject] = useState(false);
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
    <KeyboardAvoidingView style={[styles.container, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {!data.approvalSatisfied && (
          <Notice tone="warning" text="Approval required: this idea must be approved by a reviewer before conversion." />
        )}

        {data.requiresShareConfirmation && (
          <Pressable
            onPress={() => setConfirmShare(v => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{checked: confirmShare}}
            accessibilityLabel="Confirm sharing private idea"
            style={[styles.card, {backgroundColor: tokens.semanticWarningSurface, borderColor: tokens.semanticWarning}]}
          >
            <View style={styles.checkRow}>
              <View
                style={[
                  styles.checkboxBox,
                  {
                    borderColor: confirmShare ? tokens.brandFill : tokens.semanticWarning,
                    backgroundColor: confirmShare ? tokens.brandFill : tokens.surface,
                  },
                ]}
              >
                {confirmShare && <Icon name="check" size={14} color={tokens.textOnBrand} />}
              </View>
              <Text variant="labelMd" color="warning" style={styles.flexOne}>
                Confirm sharing private idea
              </Text>
            </View>
            <Text variant="bodySm" color="secondary">
              Converting a Sketchpad (private) idea creates workspace task(s) visible to project/task members.
            </Text>
          </Pressable>
        )}

        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
          <TextField
            label="Task title"
            prominent
            value={effectiveTitle}
            onChangeText={setTitle}
          />

          <TextField
            label="Description"
            value={effectiveDescription}
            onChangeText={setDescription}
            multiline
          />

        <Text variant="labelSm" color="secondary">
          Priority
        </Text>
        <View style={styles.chipRow}>
          {PRIORITIES.map(p => (
            <Chip
              key={p}
              label={p}
              role="radio"
              selected={p === effectivePriority}
              onPress={() => setPriority(p)}
            />
          ))}
        </View>

        {(projectsQuery.data ?? []).length > 0 && (() => {
          const allProjects = projectsQuery.data ?? [];
          const quickProjects = allProjects.slice(0, 8);
          const selectedHidden = effectiveProjectId != null && !quickProjects.some(p => p.id === effectiveProjectId)
            ? allProjects.find(p => p.id === effectiveProjectId) ?? null
            : null;
          const visibleProjects = selectedHidden != null ? [selectedHidden, ...quickProjects] : quickProjects;
          return (
            <>
              <Text variant="labelSm" color="secondary">
                Target project
              </Text>
              <View style={styles.chipRow}>
                <Chip
                  label="No project"
                  role="radio"
                  selected={effectiveProjectId == null}
                  onPress={() => setProjectId(null)}
                />
                {visibleProjects.map(proj => (
                  <Chip
                    key={proj.id}
                    label={proj.name}
                    role="radio"
                    selected={effectiveProjectId === proj.id}
                    onPress={() => setProjectId(proj.id)}
                  />
                ))}
                {allProjects.length > 8 && (
                  <Chip
                    label={`All (${allProjects.length})`}
                    onPress={() => setPickingProject(true)}
                  />
                )}
              </View>
            </>
          );
        })()}
      </View>

      {errorText != null && <Notice tone="danger" text={errorText} />}

      <Button
        label="Convert into 1 task"
        icon="check-circle"
        size="lg"
        fullWidth
        loading={submitting}
        disabled={!data.approvalSatisfied || !shareSatisfied}
        onPress={() => void handleConvertSingle()}
      />

      {canUseAi && (
        <Button
          label="Break into multiple tasks with AI"
          icon="sparkles"
          variant="secondary"
          size="lg"
          fullWidth
          loading={loadingPlan}
          disabled={!data.approvalSatisfied || !shareSatisfied}
          onPress={() => void handlePlanMultiTaskWithAi()}
        />
      )}

      {pickingProject && (
        <OptionPickerSheet
          visible
          title="Target project"
          options={[
            {id: '', label: 'No project', detail: null},
            ...(projectsQuery.data ?? []).map(p => ({id: p.id, label: p.name, detail: null})),
          ]}
          state="ready"
          mode="single"
          selected={effectiveProjectId != null ? [effectiveProjectId] : ['']}
          emptyMessage="No projects in this workspace."
          onDismiss={() => setPickingProject(false)}
          onConfirm={ids => {
            const picked = ids[0];
            setProjectId(picked === '' || picked == null ? null : picked);
            setPickingProject(false);
          }}
        />
      )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {
    padding: spacing.base,
    gap: spacing.md,
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  card: {
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
    padding: spacing.base,
    gap: spacing.sm,
  },
  checkRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: radius.sm,
    borderWidth: hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flexOne: {flex: 1},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
