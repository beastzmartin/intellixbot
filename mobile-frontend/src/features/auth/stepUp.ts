/**
 * Step-up (recent authentication) — Part 2's flow, bound to the verified contract.
 *
 *   POST /account/reauthenticate/otp  AccountSecurityController_stepUpOtp   { channel: WHATSAPP | EMAIL }
 *   POST /account/reauthenticate      AccountSecurityController_reauthenticate
 *        { password } | { challengeId, otp } | { code } | { recoveryCode }  -> recentAuth
 *   Options come from GET /account/security -> recentAuth.options.
 *
 * A protected write that returns 403 REAUTH_REQUIRED calls
 * `stepUpBroker.request({ action, target })`. The broker shows the step-up
 * sheet (StepUpHost) for exactly that action and target and resolves with
 * 'verified' or 'cancelled'. The caller then re-checks its preconditions and
 * asks the person to confirm again: the server does not document replay of a
 * sensitive write as safe, so nothing is resubmitted automatically.
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {
  AccountSecuritySchema,
  ChallengeSchema,
  RecentAuthSchema,
  type Challenge,
  type RecentAuth,
} from '../../api/responses';
import {API_PATHS} from '../../config/api';
import {sessionManager} from '../../session';

export interface StepUpRequest {
  /** What the person is about to do, e.g. "Change password". */
  action: string;
  /** What it affects, e.g. "Your account password" or a device name. */
  target: string;
}

export type StepUpOutcome = 'verified' | 'cancelled';

export type StepUpProof =
  | {kind: 'password'; password: string}
  | {kind: 'otp'; challengeId: string; otp: string}
  | {kind: 'totp'; code: string}
  | {kind: 'recovery'; recoveryCode: string};

export async function fetchRecentAuth(signal?: AbortSignal): Promise<ApiResult<RecentAuth>> {
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_SECURITY, {
    method: 'GET',
    ...(signal != null ? {signal} : {}),
  });
  const overview = parseResult(result, AccountSecuritySchema);
  return overview.ok ? {ok: true, status: overview.status, data: overview.data.recentAuth} : overview;
}

export async function sendStepUpOtp(channel: 'WHATSAPP' | 'EMAIL'): Promise<ApiResult<Challenge>> {
  const body: Schemas['StepUpOtpDto'] = {channel};
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_REAUTH_OTP, {
    method: 'POST',
    body,
  });
  return parseResult(result, ChallengeSchema);
}

export async function reauthenticate(proof: StepUpProof): Promise<ApiResult<RecentAuth>> {
  let body: Schemas['ReauthenticateDto'];
  switch (proof.kind) {
    case 'password':
      body = {password: proof.password};
      break;
    case 'otp':
      body = {challengeId: proof.challengeId, otp: proof.otp};
      break;
    case 'totp':
      body = {code: proof.code};
      break;
    case 'recovery':
      body = {recoveryCode: proof.recoveryCode};
      break;
  }
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_REAUTH, {
    method: 'POST',
    body,
  });
  return parseResult(result, RecentAuthSchema);
}

type Pending = {request: StepUpRequest; resolve: (outcome: StepUpOutcome) => void};
type Listener = (request: StepUpRequest | null) => void;

class StepUpBroker {
  private _pending: Pending | null = null;
  private _listeners = new Set<Listener>();

  /** One step-up at a time. A second request while one is open is cancelled. */
  request(request: StepUpRequest): Promise<StepUpOutcome> {
    if (this._pending != null) {
      return Promise.resolve('cancelled');
    }
    return new Promise<StepUpOutcome>(resolve => {
      this._pending = {request, resolve};
      this._notify();
    });
  }

  current(): StepUpRequest | null {
    return this._pending?.request ?? null;
  }

  complete(outcome: StepUpOutcome): void {
    const pending = this._pending;
    this._pending = null;
    this._notify();
    pending?.resolve(outcome);
  }

  subscribe(listener: Listener): () => void {
    this._listeners.add(listener);
    listener(this.current());
    return () => void this._listeners.delete(listener);
  }

  private _notify(): void {
    const current = this.current();
    for (const l of this._listeners) {
      l(current);
    }
  }
}

export const stepUpBroker = new StepUpBroker();

// Signing out abandons any open step-up.
sessionManager.subscribeToSessionChanges(state => {
  if (state.status === 'signed-out' && stepUpBroker.current() != null) {
    stepUpBroker.complete('cancelled');
  }
});
