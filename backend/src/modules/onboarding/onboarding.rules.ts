/** Pure rules of the first-run flow: which steps a person sees and what comes next. */

export const ONBOARDING_STEPS = [
  'WELCOME',
  'WORKSPACE',
  'BUSINESS',
  'PROFILE',
  'TEAM',
  'FIRST_ACTION',
  'SUCCESS',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** OWNER creates a workspace, MEMBER was invited to one, PERSONAL works alone. */
export type OnboardingTrack = 'OWNER' | 'MEMBER' | 'PERSONAL';

export const TEAM_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'] as const;

export interface OnboardingAbilities {
  invite: boolean;
  createDepartment: boolean;
  createTask: boolean;
  createProject: boolean;
}

export function stepsFor(track: OnboardingTrack, can: OnboardingAbilities): OnboardingStep[] {
  const firstAction: OnboardingStep[] = can.createTask || can.createProject ? ['FIRST_ACTION'] : [];
  if (track === 'MEMBER') {
    return [
      'WELCOME',
      'PROFILE',
      ...(can.invite ? (['TEAM'] as const) : []),
      ...firstAction,
      'SUCCESS',
    ];
  }
  if (track === 'PERSONAL') return ['WELCOME', 'WORKSPACE', ...firstAction, 'SUCCESS'];
  return ['WELCOME', 'WORKSPACE', 'BUSINESS', 'TEAM', ...firstAction, 'SUCCESS'];
}

/** Before the workspace exists nothing is known about permissions, so the owner sees the full path. */
export const ALL_ABILITIES: OnboardingAbilities = {
  invite: true,
  createDepartment: true,
  createTask: true,
  createProject: true,
};

export const SKIPPABLE: OnboardingStep[] = [
  'WORKSPACE',
  'BUSINESS',
  'PROFILE',
  'TEAM',
  'FIRST_ACTION',
];

export function nextStep(steps: OnboardingStep[], step: OnboardingStep): OnboardingStep {
  const i = steps.indexOf(step);
  return steps[i + 1] || 'SUCCESS';
}

/** A saved position that no longer exists (role or access changed) moves to the first open step. */
export function resolveCurrent(
  steps: OnboardingStep[],
  saved: string,
  completed: string[],
  skipped: string[],
): OnboardingStep {
  const open = steps.find((s) => s !== 'SUCCESS' && !completed.includes(s) && !skipped.includes(s));
  const i = steps.indexOf(saved as OnboardingStep);
  if (i < 0 || saved === 'SUCCESS') return open || steps[steps.length - 2];
  // Nobody stands beyond the first step that still needs an answer
  return open && steps.indexOf(open) < i ? open : steps[i];
}

/** Accepts a raw invitation token or the whole link it came in. */
export function extractInvitationToken(raw: string): string | null {
  const text = raw.trim();
  const fromLink = text.match(/[?&]token=([^&#\s]+)/)?.[1];
  let token = fromLink || text;
  try {
    token = decodeURIComponent(token);
  } catch {
    return null;
  }
  return /^[A-Za-z0-9_-]{16,256}$/.test(token) ? token : null;
}
