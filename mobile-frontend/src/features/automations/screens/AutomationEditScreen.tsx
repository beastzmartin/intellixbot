/**
 * Automation Studio Part 8: create, edit and publish a simple automation on mobile.
 *
 * Simple workflows (one trigger, an optional "priority is" check, up to five comment/message steps) are edited in a
 * form. Advanced workflows open read-only: their graph is shown as an outline and saved back unchanged, so only the
 * name and description can change here. Every save sends the draft revision it was loaded at; a newer draft on the
 * server is a conflict the person resolves by reloading. Buttons are locked while a request is in flight, and
 * create uses one idempotency key per intent, so a double tap or a retry after reconnecting is one automation.
 */
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {ApiError} from '../../../api/client';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  createStudioAutomation,
  estimateStudioDefinition,
  fetchAutomationDefinition,
  intentKey,
  publishStudioAutomation,
  saveStudioDraft,
} from '../api/automationsApi';
import {StudioWorkflowOutline} from '../components/StudioWorkflowOutline';
import {costSummary, type Estimate} from '../studio/mobileCost';
import {
  definitionForSave,
  emptyForm,
  formFromDefinition,
  formProblems,
  MAX_MOBILE_STEPS,
  MOBILE_TRIGGERS,
  moveStep,
  PRIORITIES,
  TRIGGER_TEXT,
  type MobileForm,
  type MobileStep,
} from '../studio/mobileEditor';
import {basicEditBlockers} from '../types/studioDefinition';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationEdit'>;

function problemText(r: ApiError): string {
  if (r.isNetworkError) {
    return 'You are offline. Your changes are still here; try again when you reconnect.';
  }
  if (r.status === 401) {
    return 'Your session ended. Sign in again, then save.';
  }
  if (r.problem.code === 'AUTOMATION_DRAFT_CONFLICT') {
    return 'Someone saved a newer draft. Reload to see it before saving again.';
  }
  const issue = r.problem.fieldIssues?.[0];
  return issue?.message ?? r.problem.detail ?? 'That did not save.';
}

export function AutomationEditScreen({route, navigation}: Props): React.JSX.Element {
  const {automationId, workspaceId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const canManage = useCapability('automations.manage', scope) === 'allowed';
  const query = useScopedQuery({
    scope,
    key: ['automations', 'definition', automationId ?? 'new'],
    enabled: canManage && automationId != null,
    load: useCallback(
      (signal: AbortSignal) => fetchAutomationDefinition(scope, automationId as string, signal),
      [scope, automationId],
    ),
  });
  const view = query.data;
  const stored = view?.draft?.definition ?? view?.published?.definition ?? null;
  const advanced = stored != null && formFromDefinition(stored) == null;
  const blockers = useMemo(() => (stored ? basicEditBlockers(stored) : []), [stored]);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [form, setForm] = useState<MobileForm>(emptyForm());
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const createKey = useRef(intentKey('auto-create'));
  const loadedRevision = useRef<number | null>(null);

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  // Load once per server revision; a later reload (after a conflict) replaces local edits on purpose
  useEffect(() => {
    if (!view || loadedRevision.current === (view.draft?.revision ?? 0)) {
      return;
    }
    loadedRevision.current = view.draft?.revision ?? 0;
    setName(view.name);
    setDescription(view.description ?? '');
    setRevision(view.draft?.revision ?? 0);
    const f = stored ? formFromDefinition(stored) : null;
    if (f) {
      setForm(f);
    }
  }, [view, stored]);

  const run = async (kind: 'save' | 'publish'): Promise<void> => {
    if (inFlight.current) {
      return; // duplicate tap
    }
    const problems = advanced ? (name.trim() ? [] : ['Give the automation a name.']) : formProblems(name, form);
    if (problems.length) {
      setError(problems.join(' '));
      return;
    }
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    try {
      const definition = definitionForSave(stored, advanced ? null : form);
      let id = automationId;
      let rev = revision;
      if (id == null) {
        const created = await createStudioAutomation(
          scope,
          {name: name.trim(), ...(description.trim() ? {description: description.trim()} : {}), definition},
          createKey.current,
        );
        if (!created.stillCurrent) {
          return;
        }
        if (!created.result.ok) {
          setError(problemText(created.result));
          return;
        }
        id = created.result.data.ruleId;
        rev = 1;
        invalidateScoped(['automations'], scope);
        navigation.setParams({automationId: id});
      } else {
        const saved = await saveStudioDraft(scope, id, {
          definition,
          expectedRevision: rev,
          name: name.trim(),
          description: description.trim(),
        });
        if (!saved.stillCurrent) {
          return;
        }
        if (!saved.result.ok) {
          setError(problemText(saved.result));
          return;
        }
        rev += 1;
      }
      setRevision(rev);
      loadedRevision.current = rev;
      if (kind === 'publish') {
        const pub = await publishStudioAutomation(scope, id, rev);
        if (!pub.stillCurrent) {
          return;
        }
        if (!pub.result.ok) {
          setError(problemText(pub.result));
          return;
        }
        invalidateScoped(['automations'], scope);
        Alert.alert('Published', `Version ${pub.result.data.version} is live.`);
        navigation.goBack();
        return;
      }
      invalidateScoped(['automations'], scope);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  // Server cost estimate of what would be saved, refreshed shortly after edits (preview only)
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  useEffect(() => {
    if (!canManage || (!advanced && formProblems(name || 'x', form).length)) {
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      let definition;
      try {
        definition = definitionForSave(stored, advanced ? null : form);
      } catch {
        return;
      }
      void estimateStudioDefinition(scope, definition).then(r => {
        if (!live || !r.stillCurrent) {
          return;
        }
        if (r.result.ok) {
          setEstimate(r.result.data);
          setEstimateError(null);
        } else {
          setEstimateError('Cost estimate unavailable right now.');
        }
      });
    }, 700);
    return (): void => {
      live = false;
      clearTimeout(t);
    };
  }, [canManage, advanced, stored, form, name, scope]);

  const updateStep = (i: number, s: MobileStep): void =>
    setForm(f => ({...f, steps: f.steps.map((x, j) => (j === i ? s : x))}));

  if (!canManage) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow creating or changing automations." />
      </View>
    );
  }
  if (automationId != null && query.status === 'loading' && view == null) {
    return <ScreenState kind="loading" />;
  }
  if (automationId != null && view == null) {
    return (
      <ScreenState
        kind={query.status === 'offline' ? 'offline' : 'error'}
        message={query.error ?? 'This automation could not be loaded.'}
        onRetry={query.refresh}
      />
    );
  }

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <TextField label="Name" value={name} onChangeText={setName} maxLength={120} accessibilityLabel="Automation name" />
      <TextField
        label="Description (optional)"
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={2000}
      />

      {advanced && stored ? (
        <View style={[styles.box, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <Text variant="labelMd">Advanced workflow</Text>
          <Text variant="bodySm" color="secondary">
            Edit the steps on the web. Here you can rename it and publish the current draft; its steps are kept exactly as they are.
          </Text>
          {blockers.map(b => (
            <Text key={b} variant="bodySm" color="secondary">
              • {b}
            </Text>
          ))}
          <StudioWorkflowOutline definition={stored} engine="STUDIO_V1" hasDraft={view?.draft != null} />
        </View>
      ) : (
        <>
          <Text variant="labelMd" accessibilityRole="header">
            When
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            {MOBILE_TRIGGERS.map(t => (
              <Chip
                key={t}
                label={TRIGGER_TEXT[t] ?? t}
                selected={form.triggerKey === t}
                onPress={() => setForm(f => ({...f, triggerKey: t}))}
              />
            ))}
          </View>
          <Text variant="labelMd" accessibilityRole="header">
            Only if priority is
          </Text>
          <View style={styles.chips} accessibilityRole="radiogroup">
            <Chip label="Any" selected={form.priorityIs === null} onPress={() => setForm(f => ({...f, priorityIs: null}))} />
            {PRIORITIES.map(p => (
              <Chip
                key={p}
                label={p.charAt(0) + p.slice(1).toLowerCase()}
                selected={form.priorityIs === p}
                onPress={() => setForm(f => ({...f, priorityIs: p}))}
              />
            ))}
          </View>
          <Text variant="labelMd" accessibilityRole="header">
            Then
          </Text>
          {form.steps.map((s, i) => (
            <View key={i} style={[styles.box, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
              <View style={styles.chips}>
                <Chip label="Comment on the task" selected={s.kind === 'comment'} onPress={() => updateStep(i, {kind: 'comment', content: ''})} />
                <Chip
                  label="Message the assignees"
                  selected={s.kind === 'message'}
                  onPress={() => updateStep(i, {kind: 'message', title: '', message: '', toAssignee: true})}
                />
              </View>
              {s.kind === 'comment' ? (
                <TextField label={`Step ${i + 1}: comment`} value={s.content} onChangeText={v => updateStep(i, {...s, content: v})} multiline />
              ) : (
                <>
                  <TextField label={`Step ${i + 1}: title`} value={s.title} onChangeText={v => updateStep(i, {...s, title: v})} />
                  <TextField label="Message" value={s.message} onChangeText={v => updateStep(i, {...s, message: v})} multiline />
                </>
              )}
              {form.steps.length > 1 && (
                <View style={styles.chips}>
                  <Button
                    label="Move up"
                    variant="ghost"
                    size="sm"
                    disabled={i === 0}
                    accessibilityLabel={`Move step ${i + 1} up`}
                    onPress={() => setForm(f => moveStep(f, i, -1))}
                  />
                  <Button
                    label="Move down"
                    variant="ghost"
                    size="sm"
                    disabled={i === form.steps.length - 1}
                    accessibilityLabel={`Move step ${i + 1} down`}
                    onPress={() => setForm(f => moveStep(f, i, 1))}
                  />
                  <Button
                    label="Remove step"
                    variant="ghost"
                    size="sm"
                    accessibilityLabel={`Remove step ${i + 1}`}
                    onPress={() => setForm(f => ({...f, steps: f.steps.filter((_, j) => j !== i)}))}
                  />
                </View>
              )}
            </View>
          ))}
          {form.steps.length < MAX_MOBILE_STEPS && (
            <Button
              label="Add a step"
              variant="secondary"
              size="sm"
              onPress={() => setForm(f => ({...f, steps: [...f.steps, {kind: 'comment', content: ''}]}))}
            />
          )}
        </>
      )}

      {(estimate != null || estimateError != null) && (
        <View style={[styles.box, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]} accessibilityLabel="Cost per run">
          <Text variant="labelMd" accessibilityRole="header">
            Cost
          </Text>
          {estimate != null ? (
            <>
              <Text variant="bodyMd">{costSummary(estimate).headline}</Text>
              {costSummary(estimate).notes.map(n => (
                <Text key={n} variant="bodySm" style={{color: tokens.textSecondary}}>
                  {n}
                </Text>
              ))}
            </>
          ) : (
            <Text variant="bodySm" style={{color: tokens.textSecondary}}>
              {estimateError}
            </Text>
          )}
        </View>
      )}
      {error != null && (
        <Text variant="bodySm" style={{color: tokens.semanticDanger}} accessibilityLiveRegion="assertive" accessibilityRole="alert">
          {error}
        </Text>
      )}
      {error?.startsWith('Someone saved') && (
        <Button
          label="Reload the newer draft"
          variant="secondary"
          onPress={() => {
            loadedRevision.current = null;
            query.refresh();
            setError(null);
          }}
        />
      )}
      <View style={styles.actions}>
        <Button label="Save draft" variant="secondary" loading={busy === 'save'} disabled={busy != null} onPress={() => void run('save')} />
        <Button label="Publish" loading={busy === 'publish'} disabled={busy != null} onPress={() => void run('publish')} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['3xl']},
  box: {borderWidth: hairlineWidth, borderRadius: 12, padding: spacing.md, gap: spacing.sm},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  actions: {flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end'},
});
