/**
 * Repo unit 15 — onboarding wizard bindings (verified in openapi.json).
 *
 *   GET   /me/onboarding                    state (authoritative; re-read after restart)
 *   PATCH /me/onboarding                    SaveProgressDto {draftStep, draft}
 *   POST  /me/onboarding/welcome            WelcomeStepDto {displayName, timezone, startOwn}
 *   POST  /me/onboarding/workspace          WorkspaceStepDto {name}
 *   POST  /me/onboarding/join               JoinStepDto {invitationId | link}
 *   POST  /me/onboarding/business           BusinessStepDto {businessName, timezone, industry?, teamSize?}
 *   POST  /me/onboarding/profile            ProfileStepDto {displayName, timezone}
 *   POST  /me/onboarding/team               (no body)
 *   POST  /me/onboarding/first-action       FirstActionStepDto {type, title, dueDate?}
 *   POST  /me/onboarding/skip               SkipStepDto {step}
 *   GET   /me/onboarding/checklist?workspaceId
 *   POST  /me/onboarding/checklist/dismiss  ChecklistDto {workspaceId}
 *
 * Every step answers with the whole state; the next screen is whatever that
 * state says (the client never decides the next step on its own).
 * POST /users/me/onboarding is the legacy one-shot form; it is bound in the
 * contract test only and never called (the step endpoints replace it).
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';

import {ChecklistSchema, WizardStateSchema, type Checklist, type OnboardingStep, type WizardState} from './schemas';

const call = async (path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown, query?: Record<string, string>): Promise<ApiResult<unknown>> =>
  sessionManager.performProtectedRequest<unknown>(query != null ? `${path}?${new URLSearchParams(query).toString()}` : path, {method, ...(body !== undefined ? {body} : {})});

export async function loadWizard(): Promise<ApiResult<WizardState>> {
  return parseResult(await call(API_PATHS.ME_ONBOARDING, 'GET'), WizardStateSchema);
}

export async function saveDraft(step: OnboardingStep, draft: Record<string, string>): Promise<ApiResult<WizardState>> {
  // The server stores the draft under draftStep itself (onboarding.service.ts saveProgress), so send the fields only.
  // The generator types a free-form JSON object as Record<string, never>; the DTO accepts any object (DRAFT_TOO_LARGE is checked server-side).
  const body: Schemas['SaveProgressDto'] = {draftStep: step, draft: draft as unknown as NonNullable<Schemas['SaveProgressDto']['draft']>};
  return parseResult(await call(API_PATHS.ME_ONBOARDING, 'PATCH', body), WizardStateSchema);
}

/** Return to a step already reached (SaveProgressDto.currentStep); the server refuses steps not yet reached. */
export async function goBackTo(step: OnboardingStep): Promise<ApiResult<WizardState>> {
  const body: Schemas['SaveProgressDto'] = {currentStep: step};
  return parseResult(await call(API_PATHS.ME_ONBOARDING, 'PATCH', body), WizardStateSchema);
}

export type StepInput =
  | {step: 'WELCOME'; body: Schemas['WelcomeStepDto']}
  | {step: 'WORKSPACE'; body: Schemas['WorkspaceStepDto']}
  | {step: 'JOIN'; body: Schemas['JoinStepDto']}
  | {step: 'BUSINESS'; body: Schemas['BusinessStepDto']}
  | {step: 'PROFILE'; body: Schemas['ProfileStepDto']}
  | {step: 'TEAM'}
  | {step: 'FIRST_ACTION'; body: Schemas['FirstActionStepDto']};

const STEP_PATH = {
  WELCOME: 'welcome',
  WORKSPACE: 'workspace',
  JOIN: 'join',
  BUSINESS: 'business',
  PROFILE: 'profile',
  TEAM: 'team',
  FIRST_ACTION: 'first-action',
} as const;

export async function submitStep(input: StepInput): Promise<ApiResult<WizardState>> {
  const body = 'body' in input ? input.body : undefined;
  return parseResult(await call(apiPaths.onboardingStep(STEP_PATH[input.step]), 'POST', body), WizardStateSchema);
}

export async function skipStep(step: OnboardingStep): Promise<ApiResult<WizardState>> {
  const body: Schemas['SkipStepDto'] = {step};
  return parseResult(await call(apiPaths.onboardingStep('skip'), 'POST', body), WizardStateSchema);
}

export async function loadChecklist(workspaceId: string, signal?: AbortSignal): Promise<ApiResult<Checklist>> {
  const r = await sessionManager.performProtectedRequest<unknown>(`${API_PATHS.ME_ONBOARDING_CHECKLIST}?${new URLSearchParams({workspaceId}).toString()}`, {method: 'GET', ...(signal != null ? {signal} : {})});
  return parseResult(r, ChecklistSchema);
}

export async function dismissChecklist(workspaceId: string): Promise<ApiResult<unknown>> {
  const body: Schemas['ChecklistDto'] = {workspaceId};
  const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_ONBOARDING_CHECKLIST_DISMISS, {method: 'POST', body});
  return r.ok ? {ok: true, status: r.status, data: null} : r;
}
