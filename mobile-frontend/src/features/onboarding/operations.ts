/**
 * Onboarding state — GET /me/onboarding (OnboardingController_state, JWT).
 *
 * Contract: docs/architecture/ONBOARDING.md. The response is
 * { required, status: IN_PROGRESS | COMPLETED | NOT_APPLICABLE, currentStep, steps, ... }.
 * `required === false` is the server's completion decision that Part 3 consumes.
 */

import type {ApiResult} from '../../api/client';
import {parseResult} from '../../api/parse';
import {OnboardingStateSchema, type OnboardingState} from '../../api/responses';
import {API_PATHS} from '../../config/api';
import {sessionManager} from '../../session';

export async function fetchOnboardingState(signal?: AbortSignal): Promise<ApiResult<OnboardingState>> {
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_ONBOARDING, {
    method: 'GET',
    signal,
  });
  return parseResult(result, OnboardingStateSchema);
}

/** Human labels for the server's step keys (SaveProgressDto enum). */
export const ONBOARDING_STEP_LABELS: Readonly<Record<string, string>> = {
  WELCOME: 'Welcome',
  WORKSPACE: 'Workspace',
  BUSINESS: 'Business details',
  PROFILE: 'Your profile',
  TEAM: 'Invite your team',
  FIRST_ACTION: 'First task or project',
  SUCCESS: 'Finish',
};
