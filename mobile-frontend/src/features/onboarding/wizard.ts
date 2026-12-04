/**
 * Repo unit 15 — pure wizard rules. The server decides the track, the steps
 * and the current step; these helpers only turn its answer into what the
 * screen shows and refuse inputs the server would reject.
 */

import type {OnboardingStep, WizardState} from './schemas';

/** onboarding.rules.ts SKIPPABLE (PROFILE only when a name already exists). */
const SKIPPABLE: ReadonlyArray<OnboardingStep> = ['WORKSPACE', 'BUSINESS', 'PROFILE', 'TEAM', 'FIRST_ACTION'];

export const STEP_TITLES: Readonly<Record<OnboardingStep, string>> = {
  WELCOME: 'Welcome',
  WORKSPACE: 'Your workspace',
  BUSINESS: 'Business details',
  PROFILE: 'Your profile',
  TEAM: 'Your team',
  FIRST_ACTION: 'Your first task or project',
  SUCCESS: 'All set',
};

export type WizardView =
  | {kind: 'done'}
  | {
      kind: 'step';
      step: OnboardingStep;
      title: string;
      /** 1-based position among the visible steps (SUCCESS excluded). */
      position: number;
      total: number;
      canSkip: boolean;
      /** Steps already reached that the person may return to (PATCH currentStep). */
      previous: OnboardingStep | null;
      firstActionTypes: ReadonlyArray<'TASK' | 'PROJECT'>;
      canJoin: boolean;
    };

export function wizardView(state: WizardState): WizardView {
  if (!state.required || state.status !== 'IN_PROGRESS') {
    return {kind: 'done'};
  }
  const steps = (state.steps ?? []).filter(s => s !== 'SUCCESS');
  const step = state.currentStep ?? steps[0] ?? 'WELCOME';
  const index = Math.max(0, steps.indexOf(step));
  const done = new Set([...(state.completedSteps ?? []), ...(state.skippedSteps ?? [])]);
  const prev = index > 0 ? steps[index - 1] : undefined;
  const perms = state.permissions;
  return {
    kind: 'step',
    step,
    title: STEP_TITLES[step],
    position: index + 1,
    total: Math.max(steps.length, 1),
    canSkip: SKIPPABLE.includes(step) && !(step === 'PROFILE' && (state.profile?.displayName ?? '').trim() === ''),
    previous: prev != null && done.has(prev) ? prev : null,
    firstActionTypes: [...(perms?.createTask !== false ? (['TASK'] as const) : []), ...(perms?.createProject === true ? (['PROJECT'] as const) : [])],
    canJoin: (state.invitations ?? []).length > 0,
  };
}

/** Saved draft text for a step (PATCH /me/onboarding), as strings only. */
export function draftFor(state: WizardState, step: OnboardingStep): Record<string, string> {
  const raw = state.draft?.[step];
  if (raw == null || typeof raw !== 'object') {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

export function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function validateStep(step: OnboardingStep, values: Record<string, string>): string | null {
  const v = (k: string): string => (values[k] ?? '').trim();
  switch (step) {
    case 'WELCOME':
    case 'PROFILE':
      return v('displayName').length < 2 ? 'Enter your name.' : null;
    case 'WORKSPACE':
      return v('name').length < 2 ? 'Name your workspace.' : v('name').length > 100 ? 'Use at most 100 characters.' : null;
    case 'BUSINESS':
      return v('businessName').length < 2 ? 'Enter the business name.' : null;
    case 'FIRST_ACTION':
      return v('title').length < 2 ? 'Give it a title.' : null;
    case 'TEAM':
    case 'SUCCESS':
      return null;
  }
}

export function onboardingError(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'ONBOARDING_BUSY':
      return 'Your previous change is still being saved. Try again in a moment.';
    case 'ONBOARDING_STEP_REQUIRED':
      return 'This step can’t be skipped.';
    case 'ONBOARDING_STEP_LOCKED':
      return detail ?? 'Finish the earlier step first.';
    case 'WORKSPACE_NAME_EXISTS':
      return 'You already have a workspace with that name.';
    case 'INVITATION_LINK_INVALID':
      return 'That invitation link is not valid.';
    case 'INVALID_TIMEZONE':
      return 'That time zone is not recognised.';
    case 'DISPLAY_NAME_REQUIRED':
      return 'Enter your name.';
    default:
      return detail ?? 'Something went wrong. Try again.';
  }
}
