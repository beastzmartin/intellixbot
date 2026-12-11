/**
 * Repo unit 15 — native, resumable onboarding (replaces the "finish on the
 * web" gate, MOB2-001).
 *
 * - Starts from the server state the root navigator read (GET /me/onboarding)
 *   and, after an app restart, from a fresh read: progress is never stored on
 *   the device.
 * - Each step's response is the next state; the screen shows whatever step
 *   the server names. When the server says onboarding is no longer required,
 *   the root re-reads it and opens the workspace.
 * - Typed but unsent input is saved to the server draft (PATCH) after a pause.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {ApiResult} from '../../../api/client';
import {ChipGroup as Chips} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {sessionEntryPoints} from '../../../session';
import {goBackTo, loadWizard, saveDraft, skipStep, submitStep, type StepInput} from '../api';
import {TEAM_SIZES, type OnboardingStep, type WizardState} from '../schemas';
import {deviceTimezone, draftFor, onboardingError, validateStep, wizardView} from '../wizard';

interface Props {
  initial: WizardState | null;
  loadError: string | null;
  /** Called when the server reports onboarding complete; the root re-reads and continues. */
  onFinished: () => void;
}

const DRAFTED: ReadonlyArray<OnboardingStep> = ['WORKSPACE', 'BUSINESS', 'FIRST_ACTION'];

export function OnboardingWizardScreen({initial, loadError, onFinished}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<WizardState | null>(initial);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(loadError);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => {
    mounted.current = false;
    if (draftTimer.current != null) {
      clearTimeout(draftTimer.current);
    }
  }, []);

  const view = state != null ? wizardView(state) : null;
  const step = view?.kind === 'step' ? view.step : null;

  // Seed the form from the server's profile and saved draft whenever the step changes.
  useEffect(() => {
    if (state == null || step == null) {
      return;
    }
    const tz = state.profile?.timezone != null && state.profile.timezone !== 'UTC' ? state.profile.timezone : deviceTimezone();
    setValues({
      displayName: state.profile?.displayName ?? '',
      timezone: tz,
      name: state.workspace?.name ?? '',
      businessName: state.workspace?.businessName ?? '',
      industry: state.workspace?.industry ?? '',
      teamSize: state.workspace?.teamSize ?? '',
      type: 'TASK',
      title: '',
      ...draftFor(state, step),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const finishedOnce = useRef(false);
  useEffect(() => {
    if (view?.kind === 'done' && !finishedOnce.current) {
      finishedOnce.current = true;
      onFinished();
    }
  }, [view?.kind, onFinished]);

  const apply = useCallback((r: ApiResult<WizardState>): void => {
    if (!mounted.current) {
      return;
    }
    if (!r.ok) {
      setError(r.isNetworkError ? 'No connection. Your progress is saved; try again when you’re online.' : onboardingError(r.problem.code, r.problem.detail ?? undefined));
      return;
    }
    setError(null);
    setState(r.data);
  }, []);

  const run = async (work: () => Promise<ApiResult<WizardState>>): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    if (draftTimer.current != null) {
      clearTimeout(draftTimer.current);
    }
    const r = await work();
    if (mounted.current) {
      setBusy(false);
    }
    apply(r);
  };

  const set = (k: string, v: string): void => {
    setValues(prev => ({...prev, [k]: v}));
    if (step != null && DRAFTED.includes(step)) {
      if (draftTimer.current != null) {
        clearTimeout(draftTimer.current);
      }
      const snapshot = {...values, [k]: v};
      draftTimer.current = setTimeout(() => {
        const keys = step === 'WORKSPACE' ? ['name'] : step === 'BUSINESS' ? ['businessName', 'industry', 'teamSize'] : ['type', 'title'];
        void saveDraft(step, Object.fromEntries(keys.map(key => [key, snapshot[key] ?? ''])));
      }, 1500);
    }
  };

  const reload = (): void => void run(loadWizard);

  // After an app restart (or when the root only had the summary) read the authoritative state.
  useEffect(() => {
    if (initial == null) {
      void (async () => {
        setBusy(true);
        const r = await loadWizard();
        if (mounted.current) {
          setBusy(false);
        }
        apply(r);
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state == null || view == null) {
    return (
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <Text variant="bodyMd" color={error != null ? 'danger' : 'secondary'} accessibilityRole={error != null ? 'alert' : undefined}>
          {error ?? 'Loading your setup…'}
        </Text>
        <Button label="Try again" onPress={reload} loading={busy} style={styles.gap} />
        <Button label="Sign out" variant="ghost" onPress={() => void sessionEntryPoints.endSession({revokeServer: true})} />
      </View>
    );
  }
  if (view.kind === 'done') {
    return (
      <View style={[styles.center, {backgroundColor: tokens.canvas}]}>
        <Text variant="bodyMd" color="secondary">
          Opening your workspace…
        </Text>
      </View>
    );
  }

  const submit = (): void => {
    const problem = validateStep(view.step, values);
    if (problem != null) {
      setError(problem);
      return;
    }
    const v = (k: string): string => (values[k] ?? '').trim();
    let input: StepInput;
    switch (view.step) {
      case 'WELCOME':
        input = {step: 'WELCOME', body: {displayName: v('displayName'), timezone: v('timezone'), startOwn: state.track !== 'MEMBER'}};
        break;
      case 'WORKSPACE':
        input = {step: 'WORKSPACE', body: {name: v('name')}};
        break;
      case 'BUSINESS':
        input = {
          step: 'BUSINESS',
          body: {
            businessName: v('businessName'),
            timezone: v('timezone'),
            ...(v('industry') !== '' ? {industry: v('industry')} : {}),
            ...((TEAM_SIZES as ReadonlyArray<string>).includes(v('teamSize')) ? {teamSize: v('teamSize') as (typeof TEAM_SIZES)[number]} : {}),
          },
        };
        break;
      case 'PROFILE':
        input = {step: 'PROFILE', body: {displayName: v('displayName'), timezone: v('timezone')}};
        break;
      case 'TEAM':
        input = {step: 'TEAM'};
        break;
      case 'FIRST_ACTION':
        input = {step: 'FIRST_ACTION', body: {type: v('type') === 'PROJECT' ? 'PROJECT' : 'TASK', title: v('title')}};
        break;
      case 'SUCCESS':
        return;
    }
    void run(() => submitStep(input));
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.container, {backgroundColor: tokens.canvas, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24}]}>
      <Text variant="caption" color="muted" accessibilityLabel={`Step ${view.position} of ${view.total}`}>
        Step {view.position} of {view.total}
      </Text>
      <Text variant="headingLg" accessibilityRole="header" style={styles.title}>
        {view.title}
      </Text>

      {view.step === 'WELCOME' && (
        <View style={styles.stack}>
          <Text variant="bodyMd" color="secondary">
            {state.track === 'MEMBER' ? 'You’ve been added to a workspace. Confirm how your name appears to your team.' : 'Let’s set up your workspace. It takes about a minute.'}
          </Text>
          <Field label="Your name" value={values.displayName ?? ''} onChangeText={t => set('displayName', t)} autoComplete="name" />
          <Field label="Time zone" value={values.timezone ?? ''} onChangeText={t => set('timezone', t)} autoCapitalize="none" hint="Detected from this device. Use a region name such as Asia/Kolkata." />
        </View>
      )}

      {view.step === 'WORKSPACE' && (
        <View style={styles.stack}>
          <Field label="Workspace name" value={values.name ?? ''} onChangeText={t => set('name', t)} maxLength={100} hint={state.workspace != null ? 'Saving again renames this workspace.' : null} />
          {view.canJoin && (
            <View style={styles.stack}>
              <Text variant="labelSm">Or join a workspace you were invited to</Text>
              {(state.invitations ?? []).map(i => (
                <Button
                  key={i.id}
                  variant="secondary"
                  label={`Join ${i.workspace?.name ?? 'workspace'}${i.role?.name != null ? ` as ${i.role.name}` : ''}`}
                  disabled={busy}
                  onPress={() => void run(() => submitStep({step: 'JOIN', body: {invitationId: i.id}}))}
                />
              ))}
            </View>
          )}
        </View>
      )}

      {view.step === 'BUSINESS' && (
        <View style={styles.stack}>
          <Field label="Business name" value={values.businessName ?? ''} onChangeText={t => set('businessName', t)} />
          <Field label="Industry (optional)" value={values.industry ?? ''} onChangeText={t => set('industry', t)} />
          <Chips label="Team size" options={TEAM_SIZES.map(s => ({value: s, label: s}))} value={(values.teamSize ?? '') as (typeof TEAM_SIZES)[number]} onChange={s => set('teamSize', s)} />
          <Field label="Time zone" value={values.timezone ?? ''} onChangeText={t => set('timezone', t)} autoCapitalize="none" />
        </View>
      )}

      {view.step === 'PROFILE' && (
        <View style={styles.stack}>
          <Field label="Your name" value={values.displayName ?? ''} onChangeText={t => set('displayName', t)} autoComplete="name" />
          <Field label="Time zone" value={values.timezone ?? ''} onChangeText={t => set('timezone', t)} autoCapitalize="none" />
        </View>
      )}

      {view.step === 'TEAM' && (
        <Text variant="bodyMd" color="secondary">
          {state.permissions?.invite === true
            ? 'You can add people and departments from People after setup. Continue when you’re ready.'
            : 'Your administrator manages who joins this workspace.'}
        </Text>
      )}

      {view.step === 'FIRST_ACTION' && (
        <View style={styles.stack}>
          {view.firstActionTypes.length > 1 && (
            <Chips label="Create a" options={view.firstActionTypes.map(t => ({value: t, label: t === 'TASK' ? 'Task' : 'Project'}))} value={(values.type ?? 'TASK') as 'TASK' | 'PROJECT'} onChange={t => set('type', t)} />
          )}
          <Field label="Title" value={values.title ?? ''} onChangeText={t => set('title', t)} />
        </View>
      )}

      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.gap}>
          {error}
        </Text>
      )}

      <Button label={view.step === 'TEAM' ? 'Continue' : 'Save and continue'} size="lg" loading={busy} disabled={busy} onPress={submit} style={styles.gap} />
      {view.canSkip && <Button label="Skip for now" variant="ghost" disabled={busy} onPress={() => void run(() => skipStep(view.step))} />}
      {view.previous != null && <Button label="Back" variant="ghost" disabled={busy} onPress={() => void run(() => goBackTo(view.previous as OnboardingStep))} />}
      <Button label="Sign out" variant="ghost" disabled={busy} onPress={() => void sessionEntryPoints.endSession({revokeServer: true})} style={styles.signOut} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
  title: {marginTop: spacing.xs, marginBottom: spacing.md},
  stack: {gap: spacing.md},
  gap: {marginTop: spacing.md},
  signOut: {marginTop: spacing.lg, alignSelf: 'center'},
});
