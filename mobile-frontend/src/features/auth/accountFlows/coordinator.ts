/**
 * Repo unit 15 — pre-session account flows: registration (phone or email),
 * password recovery, activation of an admin-created account, and invitation
 * link preview.
 *
 * Same rules as the sign-in coordinator:
 *  - registrationToken, resetToken, challengeIds and link tokens live only in
 *    private fields; screens read AccountFlowState (display-safe).
 *  - Stale responses are dropped with a generation counter.
 *  - Challenge status is polled only while the code screen is open and the
 *    challenge can still change; exit, expiry or a new step stops it.
 *  - Sessions are accepted by authCoordinator.continueWith (one writer).
 */

import type {ApiError} from '../../../api/client';
import {authCoordinator} from '../coordinator';
import {resendOtp} from '../operations';
import type {AuthOutcome} from '../outcome';

import {
  acceptActivatedInvitation,
  completeRegistration,
  fetchChallengeStatus,
  fetchProviderPolicy,
  previewActivation,
  previewInvitationToken,
  resetPassword,
  sendRegistrationPhoneOtp,
  startActivation,
  startEmailRegistration,
  startPasswordRecovery,
  startRegistration,
  verifyActivation,
  verifyEmailRegistration,
  verifyPasswordRecovery,
  verifyRegistration,
  verifyRegistrationPhoneOtp,
  type ResetProof,
} from './api';
import {accountFlowError, CHALLENGE_POLL_MS, challengeClock, shouldPollChallenge} from './logic';
import {activationNeedsSignIn, type ActivationPreview, type ChallengeStatus, type InvitationPreview, type IssuedChallenge, type ProviderPolicy} from './schemas';

export type AccountFlowStep =
  | 'register-form'
  | 'register-code'
  | 'register-phone'
  | 'register-phone-code'
  | 'register-name'
  | 'recover-identifier'
  | 'recover-code'
  | 'recover-password'
  | 'recover-done'
  | 'activate-loading'
  | 'activate-preview'
  | 'activate-code'
  | 'activate-done'
  | 'invite-loading'
  | 'invite-preview';

export interface AccountFlowState {
  readonly flow: 'register' | 'recover' | 'activate' | 'invite' | null;
  readonly step: AccountFlowStep | null;
  readonly policy: ProviderPolicy | null;
  readonly maskedDestination: string | null;
  readonly codeChannel: 'whatsapp' | 'email' | null;
  readonly issued: {expiresAt: number; resendAvailableAt: number} | null;
  readonly challengeStatus: Pick<ChallengeStatus, 'status' | 'expiresAt' | 'resendAvailableAt' | 'attemptsRemaining'> | null;
  readonly resetExtra: 'NONE' | 'MFA' | 'SECOND_CHANNEL' | null;
  readonly activation: ActivationPreview | null;
  readonly invitation: InvitationPreview | null;
  readonly displayName: string | null;
  readonly notice: string | null;
  readonly error: string | null;
  readonly submitting: boolean;
}

const INITIAL: AccountFlowState = {
  flow: null,
  step: null,
  policy: null,
  maskedDestination: null,
  codeChannel: null,
  issued: null,
  challengeStatus: null,
  resetExtra: null,
  activation: null,
  invitation: null,
  displayName: null,
  notice: null,
  error: null,
  submitting: false,
};

type Listener = (s: AccountFlowState) => void;

function message(error: ApiError): string {
  if (error.isNetworkError) {
    return 'No connection. Check your network and try again.';
  }
  return accountFlowError(error.problem.code, error.problem.detail ?? undefined);
}

class AccountFlowCoordinator {
  private state: AccountFlowState = INITIAL;
  private listeners = new Set<Listener>();
  private gen = 0;
  // Private secrets
  private challengeId: string | null = null;
  private registrationToken: string | null = null;
  private resetToken: string | null = null;
  private secondChallengeId: string | null = null;
  private linkToken: string | null = null;
  // Polling
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private screenActive = false;

  getState = (): AccountFlowState => this.state;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Leaves any flow: forgets every token, stops polling. */
  exit(): void {
    this.gen++;
    this.clearSecrets();
    this.stopPolling();
    this.emit(INITIAL);
  }

  // ------------------------------------------------------------ entry points

  async beginRegistration(): Promise<void> {
    const gen = this.reset('register', 'register-form');
    const policy = await fetchProviderPolicy();
    if (gen !== this.gen) {
      return;
    }
    this.emit({...this.state, policy: policy.ok ? policy.data : null, submitting: false, error: policy.ok ? null : message(policy)});
  }

  async beginRecovery(): Promise<void> {
    const gen = this.reset('recover', 'recover-identifier');
    const policy = await fetchProviderPolicy();
    if (gen === this.gen) {
      this.emit({...this.state, policy: policy.ok ? policy.data : null, submitting: false});
    }
  }

  /** atmp://activate?token=… — the token stays in memory only. */
  async beginActivation(token: string): Promise<void> {
    const gen = this.reset('activate', 'activate-loading');
    this.linkToken = token;
    const preview = await previewActivation(token);
    if (gen !== this.gen) {
      return;
    }
    if (!preview.ok) {
      this.emit({...this.state, step: 'activate-preview', submitting: false, error: message(preview)});
      return;
    }
    this.emit({...this.state, step: 'activate-preview', activation: preview.data, displayName: preview.data.fullName ?? null, submitting: false});
  }

  async beginInvitePreview(token: string): Promise<void> {
    const gen = this.reset('invite', 'invite-loading');
    const preview = await previewInvitationToken(token);
    if (gen !== this.gen) {
      return;
    }
    // The preview names the invitation; acceptance happens after sign-in from "Received invitations".
    this.emit({...this.state, step: 'invite-preview', invitation: preview.ok ? preview.data : null, submitting: false, error: preview.ok ? null : message(preview)});
  }

  // ------------------------------------------------------------ registration

  async submitPhoneRegistration(input: {phoneE164: string; displayName: string; password: string}): Promise<void> {
    await this.run(async gen => {
      const r = await startRegistration({identifier: input.phoneE164, displayName: input.displayName, password: input.password, acceptTerms: true});
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.applyChallenge(r.data, 'register-code', 'whatsapp', {displayName: input.displayName.trim()});
    });
  }

  async submitEmailRegistration(input: {email: string; phoneE164: string; displayName: string; password: string}): Promise<void> {
    await this.run(async gen => {
      const r = await startEmailRegistration({fullName: input.displayName, email: input.email, phoneNumber: input.phoneE164, password: input.password, acceptTerms: true});
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.applyChallenge(r.data, 'register-code', 'email', {displayName: input.displayName.trim()});
    });
  }

  async submitRegistrationCode(code: string): Promise<void> {
    const id = this.challengeId;
    if (id == null) {
      return;
    }
    await this.run(async gen => {
      if (this.state.codeChannel === 'email') {
        const r = await verifyEmailRegistration(id, code);
        if (gen !== this.gen) {
          return;
        }
        if (!r.ok) {
          return this.fail(r);
        }
        this.registrationToken = r.data.registrationToken;
        if (r.data.challenge != null) {
          // The server already sent the WhatsApp code to the number given at the start.
          this.applyChallenge(r.data.challenge, 'register-phone-code', 'whatsapp', {});
        } else if (r.data.nextStep === 'COMPLETE') {
          this.clearChallenge();
          this.emit({...this.state, step: 'register-name', submitting: false});
        } else {
          this.clearChallenge();
          this.emit({...this.state, step: 'register-phone', submitting: false, notice: 'Email verified. Now confirm your mobile number.'});
        }
        return;
      }
      const r = await verifyRegistration(id, code);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      if (r.data.kind === 'ticket') {
        this.registrationToken = r.data.ticket.registrationToken;
        this.clearChallenge();
        this.emit({...this.state, step: r.data.ticket.nextStep === 'COMPLETE' ? 'register-name' : 'register-phone', submitting: false});
        return;
      }
      await this.finish(r.data.outcome);
    });
  }

  async submitRegistrationPhone(phoneE164: string): Promise<void> {
    const ticket = this.registrationToken;
    if (ticket == null) {
      return;
    }
    await this.run(async gen => {
      const r = await sendRegistrationPhoneOtp(ticket, phoneE164);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.applyChallenge(r.data, 'register-phone-code', 'whatsapp', {});
    });
  }

  async submitRegistrationPhoneCode(code: string): Promise<void> {
    const ticket = this.registrationToken;
    const id = this.challengeId;
    if (ticket == null || id == null) {
      return;
    }
    await this.run(async gen => {
      const r = await verifyRegistrationPhoneOtp(ticket, id, code);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      await this.finish(r.data);
    });
  }

  /** Email proven, phone not required by policy: finish with a name. */
  async submitRegistrationName(displayName: string): Promise<void> {
    const ticket = this.registrationToken;
    if (ticket == null) {
      return;
    }
    await this.run(async gen => {
      const r = await completeRegistration(ticket, displayName);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      await this.finish(r.data);
    });
  }

  // ------------------------------------------------------------ recovery

  async submitRecoveryIdentifier(identifier: string): Promise<void> {
    await this.run(async gen => {
      const r = await startPasswordRecovery(identifier);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.applyChallenge(r.data, 'recover-code', identifier.includes('@') ? 'email' : 'whatsapp', {});
    });
  }

  async submitRecoveryCode(code: string): Promise<void> {
    const id = this.challengeId;
    if (id == null) {
      return;
    }
    await this.run(async gen => {
      const r = await verifyPasswordRecovery(id, code);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.resetToken = r.data.resetToken;
      this.secondChallengeId = r.data.secondChallenge?.challengeId ?? null;
      this.clearChallenge();
      this.emit({
        ...this.state,
        step: 'recover-password',
        resetExtra: r.data.additionalVerification,
        maskedDestination: r.data.secondChallenge?.maskedIdentifier ?? null,
        submitting: false,
      });
    });
  }

  async submitNewPassword(newPassword: string, extra: {mfaCode?: string; recoveryCode?: string; secondOtp?: string}): Promise<void> {
    const token = this.resetToken;
    if (token == null) {
      return;
    }
    let proof: ResetProof = {};
    if (this.state.resetExtra === 'MFA') {
      proof = extra.recoveryCode != null && extra.recoveryCode !== '' ? {recoveryCode: extra.recoveryCode} : {mfaCode: extra.mfaCode ?? ''};
    } else if (this.state.resetExtra === 'SECOND_CHANNEL' && this.secondChallengeId != null) {
      proof = {secondOtp: extra.secondOtp ?? '', secondChallengeId: this.secondChallengeId};
    }
    await this.run(async gen => {
      const r = await resetPassword(token, newPassword, proof);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.clearSecrets();
      this.emit({...this.state, step: 'recover-done', submitting: false, notice: 'Your password was changed and every device was signed out. Sign in with the new password.'});
    });
  }

  // ------------------------------------------------------------ activation

  async startActivationCode(channel: 'WHATSAPP' | 'EMAIL'): Promise<void> {
    const token = this.linkToken;
    if (token == null) {
      return;
    }
    await this.run(async gen => {
      const r = await startActivation(token, channel);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      this.applyChallenge(r.data, 'activate-code', channel === 'EMAIL' ? 'email' : 'whatsapp', {});
    });
  }

  /**
   * Verify → accept the invitation with the one-off activation token → the
   * person signs in normally to get a device session (MOB15-001). The
   * activation access token is dropped as soon as the accept call returns.
   */
  async submitActivationCode(code: string, displayName: string): Promise<void> {
    const token = this.linkToken;
    const id = this.challengeId;
    if (token == null || id == null) {
      return;
    }
    await this.run(async gen => {
      const r = await verifyActivation(token, id, code, displayName);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      if (activationNeedsSignIn(r.data)) {
        // Contact proven, but a security step remains (mobile verification or two-factor).
        // Nothing is accepted without a full sign-in; the normal sign-in runs that step.
        this.clearSecrets();
        this.stopPolling();
        this.emit({
          ...this.state,
          step: 'activate-done',
          submitting: false,
          error: null,
          notice:
            r.data.phoneVerificationRequired === true
              ? 'Your contact is verified. Sign in with it next: you’ll be asked to verify a WhatsApp number, then open Received invitations to join.'
              : 'Your contact is verified. Sign in with it and finish two-factor verification, then open Received invitations to join.',
        });
        return;
      }
      const accepted = await acceptActivatedInvitation(r.data.tokens.accessToken, r.data.invitationId);
      if (gen !== this.gen) {
        return;
      }
      this.clearSecrets();
      this.stopPolling();
      this.emit({
        ...this.state,
        step: 'activate-done',
        submitting: false,
        error: null,
        notice: accepted.ok
          ? 'Your account is active. Sign in with the same contact to open your workspace.'
          : 'Your account is active, but joining the workspace didn’t finish. Sign in and open Received invitations to join.',
      });
    });
  }

  // ------------------------------------------------------------ codes

  async resendCode(): Promise<void> {
    const id = this.challengeId;
    if (id == null) {
      return;
    }
    await this.run(async gen => {
      const r = await resendOtp(id);
      if (gen !== this.gen) {
        return;
      }
      if (!r.ok) {
        return this.fail(r);
      }
      const step = this.state.step ?? 'register-code';
      this.applyChallenge({...r.data, submissionStatus: undefined}, step, this.state.codeChannel ?? 'whatsapp', {notice: 'A new code was sent.'});
    });
  }

  /** Code screens call this on mount (true) and unmount (false). */
  setCodeScreenActive(active: boolean): void {
    this.screenActive = active;
    if (active) {
      this.schedulePoll(0);
    } else {
      this.stopPolling();
    }
  }

  // ------------------------------------------------------------ internals

  private reset(flow: NonNullable<AccountFlowState['flow']>, step: AccountFlowStep): number {
    this.gen++;
    this.clearSecrets();
    this.stopPolling();
    this.emit({...INITIAL, flow, step, submitting: true, policy: this.state.policy});
    return this.gen;
  }

  private async run(work: (gen: number) => Promise<void>): Promise<void> {
    if (this.state.submitting) {
      return;
    }
    const gen = ++this.gen;
    this.emit({...this.state, submitting: true, error: null, notice: null});
    try {
      await work(gen);
    } finally {
      if (gen === this.gen && this.state.submitting) {
        this.emit({...this.state, submitting: false});
      }
    }
  }

  private fail(error: ApiError): void {
    this.emit({...this.state, submitting: false, error: message(error)});
    // A wrong code changes attempts; refresh the server's view immediately.
    if (this.challengeId != null) {
      this.schedulePoll(0);
    }
  }

  private async finish(outcome: AuthOutcome): Promise<void> {
    this.clearSecrets();
    this.stopPolling();
    this.emit(INITIAL);
    await authCoordinator.continueWith(outcome);
  }

  private applyChallenge(challenge: IssuedChallenge, step: AccountFlowStep, channel: 'whatsapp' | 'email', extra: {displayName?: string; notice?: string}): void {
    this.challengeId = challenge.challengeId;
    const now = Date.now();
    this.emit({
      ...this.state,
      step,
      codeChannel: channel,
      maskedDestination: challenge.maskedIdentifier ?? challenge.maskedPhoneNumber ?? challenge.maskedEmail ?? null,
      issued: {expiresAt: now + challenge.expiresIn * 1000, resendAvailableAt: now + challenge.resendAvailableIn * 1000},
      challengeStatus: null,
      displayName: extra.displayName ?? this.state.displayName,
      notice: extra.notice ?? null,
      error: null,
      submitting: false,
    });
    this.schedulePoll(CHALLENGE_POLL_MS);
  }

  private clearChallenge(): void {
    this.challengeId = null;
    this.stopPolling();
    this.state = {...this.state, issued: null, challengeStatus: null};
  }

  private schedulePoll(delay: number): void {
    this.stopPolling();
    const id = this.challengeId;
    const issued = this.state.issued;
    if (id == null || issued == null) {
      return;
    }
    const clock = challengeClock(issued, this.state.challengeStatus as ChallengeStatus | null, Date.now());
    if (!shouldPollChallenge({screenActive: this.screenActive, ownsChallenge: true, clock})) {
      return;
    }
    const gen = this.gen;
    this.pollTimer = setTimeout(() => {
      void (async () => {
        const r = await fetchChallengeStatus(id);
        if (gen !== this.gen || this.challengeId !== id) {
          return;
        }
        if (r.ok) {
          const {status, expiresAt, resendAvailableAt, attemptsRemaining} = r.data;
          this.emit({...this.state, challengeStatus: {status, expiresAt, resendAvailableAt, attemptsRemaining}});
        }
        this.schedulePoll(CHALLENGE_POLL_MS);
      })();
    }, delay);
  }

  private stopPolling(): void {
    if (this.pollTimer != null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearSecrets(): void {
    this.challengeId = null;
    this.registrationToken = null;
    this.resetToken = null;
    this.secondChallengeId = null;
    this.linkToken = null;
  }

  private emit(next: AccountFlowState): void {
    this.state = next;
    for (const l of this.listeners) {
      l(next);
    }
  }
}

export const accountFlowCoordinator = new AccountFlowCoordinator();
export type {AccountFlowCoordinator};
