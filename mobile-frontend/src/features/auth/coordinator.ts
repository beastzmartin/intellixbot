/**
 * Auth coordinator — single-flight sign-in state machine.
 *
 * Manages one active sign-in attempt from method selection through to
 * sessionEntryPoints.acceptAuthResponse(). Sensitive values (challengeId,
 * mfaToken, phoneVerificationToken, Google linkToken and idToken) are held in
 * private fields and never exposed through AuthCoordinatorState.
 *
 * Bindings: features/auth/operations.ts (verified against openapi.json).
 * Server outcomes are normalised by features/auth/outcome.ts.
 *
 * Security invariants:
 *  - Passwords and codes enter only as action parameters and are discarded
 *    after the network call returns.
 *  - Stale responses (from a superseded attempt) are discarded via the _gen counter.
 *  - Google provider-selection state is cleared on reset() so the next user
 *    can choose a different account.
 */

import {GoogleSignin} from '@react-native-google-signin/google-signin';

import type {ApiError} from '../../api/client';
import type {Challenge} from '../../api/responses';
import {getEnvironment} from '../../config/environment';
import {getGoogleIdentity} from '../../infrastructure/auth/googleIdentity';
import {sessionEntryPoints} from '../../session';
import type {AuthSuccessPayload} from '../../session/types';

import {
  confirmGoogleLink,
  fetchProviders,
  loginWithGoogleIdToken,
  loginWithPassword,
  requestEmailOtp,
  requestOtp,
  resendOtp as resendOtpOperation,
  sendGoogleLinkChallenge,
  sendPhoneGateOtp,
  startGoogleNativeChallenge,
  verifyMfa,
  verifyOtp,
  verifyPhoneGateOtp,
} from './operations';
import type {AuthOutcome} from './outcome';
import type {AuthCoordinatorListener, AuthCoordinatorState, AuthProvider} from './types';

function extractJwtNonce(idToken: string): string | null {
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : null;
    if (decoded == null) {
      return null;
    }
    const claims = JSON.parse(decoded) as {nonce?: unknown};
    return typeof claims.nonce === 'string' && claims.nonce.length > 0 ? claims.nonce : null;
  } catch {
    return null;
  }
}

const INITIAL_STATE: AuthCoordinatorState = {
  phase: 'idle',
  providers: null,
  registrationEnabled: true,
  maskedDestination: null,
  otpChannel: null,
  otpExpiresAt: null,
  resendAvailableAt: null,
  currentEmail: null,
  emailMethod: null,
  linkChallengeDisplay: null,
  mfaFactors: null,
  error: null,
  submitting: false,
};

class AuthCoordinatorImpl {
  private _state: AuthCoordinatorState = {...INITIAL_STATE};
  private _listeners: Set<AuthCoordinatorListener> = new Set();

  // Private sensitive fields — never enter AuthCoordinatorState
  private _challengeId: string | null = null;
  private _mfaToken: string | null = null;
  private _phoneVerificationToken: string | null = null;
  private _linkToken: string | null = null;
  private _linkOtpChannel: 'WHATSAPP' | 'EMAIL' | null = null;
  private _googleNativeChallenge: {
    challengeToken: string;
    nonce: string;
    issuedAtMs: number;
    expiresInMs: number;
  } | null = null;

  private _gen: number = 0;
  private _googleConfigured: boolean = false;

  getState = (): AuthCoordinatorState => this._state;

  subscribe(listener: AuthCoordinatorListener): () => void {
    this._listeners.add(listener);
    return () => void this._listeners.delete(listener);
  }

  reset(): void {
    this._gen++;
    this._clearSecrets();
    if (this._googleConfigured) {
      void GoogleSignin.signOut().catch(() => undefined);
    }
    this._emit(INITIAL_STATE);
  }

  // ------------------------------------------------------------ method picker

  async loadProviders(): Promise<void> {
    const gen = ++this._gen;
    this._emit({...INITIAL_STATE, phase: 'loading-providers', submitting: true});

    const env = getEnvironment();
    this._configureGoogleIfNeeded(env.googleWebClientId, env.googleIosClientId);

    const result = await fetchProviders();
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      // Methods the server has not confirmed stay hidden; the screen offers a retry.
      this._emit({
        ...INITIAL_STATE,
        phase: 'method-picker',
        providers: [],
        registrationEnabled: false,
        error: this._errorMessage(result),
      });
      return;
    }
    const p = result.data;
    const providers: AuthProvider[] = [
      {id: 'whatsapp_otp', enabled: p.whatsappOtp},
      {id: 'email_password', enabled: p.password},
      {id: 'email_otp', enabled: p.emailOtp},
      // Only offered when this build can bind the server's nonce into Google's ID token.
      {id: 'google', enabled: p.google && getGoogleIdentity().isAvailable()},
    ];
    const registrationEnabled = p.registration !== false && p.registrationEnabled !== false;
    this._emit({...INITIAL_STATE, phase: 'method-picker', providers, registrationEnabled});
  }

  selectWhatsApp(): void {
    this._emit({...this._state, phase: 'phone-input', error: null, submitting: false});
  }

  selectEmailPassword(): void {
    this._emit({
      ...this._state,
      phase: 'email-input',
      currentEmail: null,
      emailMethod: 'password',
      error: null,
      submitting: false,
    });
  }

  selectEmailOtp(): void {
    this._emit({
      ...this._state,
      phase: 'email-input',
      currentEmail: null,
      emailMethod: 'otp',
      error: null,
      submitting: false,
    });
  }

  goBackToMethodPicker(): void {
    this._gen++;
    this._clearSecrets();
    this._emit({
      ...this._state,
      phase: 'method-picker',
      maskedDestination: null,
      otpChannel: null,
      otpExpiresAt: null,
      resendAvailableAt: null,
      currentEmail: null,
      emailMethod: null,
      linkChallengeDisplay: null,
      mfaFactors: null,
      error: null,
      submitting: false,
    });
  }

  // ------------------------------------------------------------ WhatsApp OTP

  async submitPhone(e164Phone: string): Promise<void> {
    if (this._state.submitting) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, phase: 'otp-sending', submitting: true, error: null});

    const result = await requestOtp(e164Phone);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, phase: 'phone-input', submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._applyChallenge(prevState, result.data, 'otp-verify', 'whatsapp');
  }

  /** POST /auth/otp/resend — replaces the challenge for both WhatsApp and email codes. */
  async resendOtp(): Promise<void> {
    if (this._state.submitting || this._challengeId == null) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, submitting: true, error: null});
    const result = await resendOtpOperation(this._challengeId);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._applyChallenge(prevState, result.data, prevState.phase, prevState.otpChannel ?? 'whatsapp');
  }

  async submitOtp(code: string): Promise<void> {
    await this._verifyChallenge(code);
  }

  // ------------------------------------------------------------ email flows

  setEmail(email: string): void {
    this._emit({...this._state, currentEmail: email});
  }

  /**
   * Continue from the e-mail screen with the method picked on the method picker:
   * password → the password screen (no network call yet); code → request an e-mail OTP.
   */
  async submitEmail(email: string): Promise<void> {
    const trimmed = email.trim();
    if (this._state.submitting || trimmed === '') {
      return;
    }
    if (this._state.emailMethod === 'otp') {
      await this.submitEmailForOtp(trimmed);
      return;
    }
    this._emit({
      ...this._state,
      phase: 'password-input',
      currentEmail: trimmed,
      emailMethod: 'password',
      error: null,
      submitting: false,
    });
  }

  /** From the password screen back to the e-mail screen, keeping the address typed. */
  goBackToEmailInput(): void {
    this._gen++;
    this._emit({...this._state, phase: 'email-input', error: null, submitting: false});
  }

  async submitEmailPassword(identifier: string, password: string): Promise<void> {
    if (this._state.submitting) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, phase: 'password-sending', submitting: true, error: null});

    const result = await loginWithPassword(identifier, password);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, phase: 'password-input', submitting: false, error: this._errorMessage(result)});
      return;
    }
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  async submitEmailForOtp(email: string): Promise<void> {
    if (this._state.submitting) {
      return;
    }
    const gen = ++this._gen;
    const prevState = {...this._state, currentEmail: email};
    this._emit({...prevState, phase: 'email-otp-sending', submitting: true, error: null});

    const result = await requestEmailOtp(email);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, phase: 'email-input', submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._applyChallenge(prevState, result.data, 'email-otp-verify', 'email');
  }

  async submitEmailOtp(code: string): Promise<void> {
    await this._verifyChallenge(code);
  }

  // ------------------------------------------------------------ Google

  async signInWithGoogle(): Promise<void> {
    if (this._state.submitting) {
      return;
    }
    const env = getEnvironment();
    if (env.googleWebClientId == null) {
      this._emit({...this._state, error: 'Google sign-in is not set up for this app yet.'});
      return;
    }

    const gen = ++this._gen;
    this._emit({...this._state, phase: 'google-signing', submitting: true, error: null});

    const challengeResult = await startGoogleNativeChallenge();
    if (this._gen !== gen) {
      return;
    }
    if (!challengeResult.ok) {
      this._emit({
        ...this._state,
        phase: 'method-picker',
        submitting: false,
        error: this._errorMessage(challengeResult),
      });
      return;
    }
    this._googleNativeChallenge = {
      challengeToken: challengeResult.data.challengeToken,
      nonce: challengeResult.data.nonce,
      issuedAtMs: Date.now(),
      expiresInMs: Math.max(1, challengeResult.data.expiresIn) * 1000,
    };

    let idToken: string | null | undefined;
    try {
      // The nonce must reach Google so it is signed into the ID token; the plain google-signin package
      // drops it, which made every mobile Google sign-in fail the server's nonce check.
      idToken = await getGoogleIdentity().signInWithNonce({
        webClientId: env.googleWebClientId,
        iosClientId: env.googleIosClientId ?? null,
        nonce: this._googleNativeChallenge.nonce,
      });
      if (idToken == null) {
        this._googleNativeChallenge = null;
        if (this._gen === gen) {
          this._emit({...this._state, phase: 'method-picker', submitting: false});
        }
        return;
      }
    } catch (err: unknown) {
      this._googleNativeChallenge = null;
      if (this._gen === gen) {
        const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
        this._emit({...this._state, phase: 'method-picker', submitting: false, error: msg});
      }
      return;
    }

    if (idToken == null) {
      this._googleNativeChallenge = null;
      if (this._gen === gen) {
        this._emit({...this._state, phase: 'method-picker', submitting: false, error: 'Google returned no ID token.'});
      }
      return;
    }

    const challenge = this._googleNativeChallenge;
    this._googleNativeChallenge = null;
    if (
      challenge == null ||
      Date.now() - challenge.issuedAtMs > challenge.expiresInMs
    ) {
      if (this._gen === gen) {
        this._emit({
          ...this._state,
          phase: 'method-picker',
          submitting: false,
          error: 'Google sign-in challenge expired. Please try again.',
        });
      }
      return;
    }

    // A token without the challenge nonce would be refused by the server; never send it.
    const jwtNonce = extractJwtNonce(idToken);
    if (jwtNonce !== challenge.nonce) {
      if (this._gen === gen) {
        this._emit({
          ...this._state,
          phase: 'method-picker',
          submitting: false,
          error: 'Google sign-in could not be verified (nonce mismatch). Please try again.',
        });
      }
      return;
    }

    const prevState = this._state;
    const result = await loginWithGoogleIdToken(idToken, challenge.challengeToken);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...this._state, phase: 'method-picker', submitting: false, error: this._errorMessage(result)});
      return;
    }
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  // ------------------------------------------------------------ account linking

  /** Sends the ownership code for guided linking (OTP proof only). */
  async confirmLink(): Promise<void> {
    if (this._state.submitting || this._linkToken == null) {
      return;
    }
    const prevState = this._state;
    if (this._linkOtpChannel == null) {
      // Password proof needs no challenge.
      this._emit({...prevState, phase: 'link-verify', error: null});
      return;
    }
    const gen = ++this._gen;
    this._emit({...prevState, phase: 'link-verify', submitting: true, error: null});
    const result = await sendGoogleLinkChallenge(this._linkToken, this._linkOtpChannel);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, phase: 'link-consent', submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._applyChallenge(prevState, result.data, 'link-verify', this._linkOtpChannel === 'EMAIL' ? 'email' : 'whatsapp');
  }

  async cancelLink(): Promise<void> {
    this._gen++;
    this._linkToken = null;
    this._linkOtpChannel = null;
    this._challengeId = null;
    this._emit({
      ...this._state,
      phase: 'method-picker',
      linkChallengeDisplay: null,
      submitting: false,
      error: null,
    });
  }

  async submitLinkProof(proof: {password?: string; otpCode?: string}): Promise<void> {
    if (this._state.submitting || this._linkToken == null) {
      return;
    }
    let body: {password: string} | {challengeId: string; otp: string};
    if (proof.password != null && proof.password !== '') {
      body = {password: proof.password};
    } else if (proof.otpCode != null && this._challengeId != null) {
      body = {challengeId: this._challengeId, otp: proof.otpCode};
    } else {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, submitting: true, error: null});

    const result = await confirmGoogleLink(this._linkToken, body);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._linkToken = null;
    this._linkOtpChannel = null;
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  // ------------------------------------------------------------ phone gate (pre-session)

  async startPhoneGate(): Promise<void> {
    if (this._state.submitting || this._phoneVerificationToken == null) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, phase: 'phone-gate-sending', submitting: true, error: null});

    const result = await sendPhoneGateOtp(this._phoneVerificationToken);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, phase: 'phone-gate-sending', submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._applyChallenge(prevState, result.data, 'phone-gate-verify', 'whatsapp');
  }

  async submitPhoneGateOtp(code: string): Promise<void> {
    if (this._state.submitting || this._challengeId == null || this._phoneVerificationToken == null) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, submitting: true, error: null});

    const result = await verifyPhoneGateOtp(this._phoneVerificationToken, this._challengeId, code);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._phoneVerificationToken = null;
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  // ------------------------------------------------------------ MFA

  async submitMfa(factor: string, code: string): Promise<void> {
    if (this._state.submitting || this._mfaToken == null) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, phase: 'mfa-verify', submitting: true, error: null});

    const result = await verifyMfa(
      this._mfaToken,
      factor === 'recovery_code' ? 'recovery_code' : 'totp',
      code,
    );
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, submitting: false, error: this._errorMessage(result)});
      return;
    }
    this._mfaToken = null;
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  /**
   * Repo unit 15: registration and recovery hand their sign-in outcome here so
   * one path accepts sessions, MFA and phone gates (no second session writer).
   */
  async continueWith(outcome: AuthOutcome): Promise<void> {
    const gen = ++this._gen;
    this._clearSecrets();
    const base: AuthCoordinatorState = {...INITIAL_STATE, providers: this._state.providers, phase: 'method-picker'};
    this._emit(base);
    await this._handleAuthOutcome(outcome, gen, base);
  }

  // ------------------------------------------------------------ private

  private async _verifyChallenge(code: string): Promise<void> {
    if (this._state.submitting || this._challengeId == null) {
      return;
    }
    const gen = ++this._gen;
    const prevState = this._state;
    this._emit({...prevState, submitting: true, error: null});

    const result = await verifyOtp(this._challengeId, code);
    if (this._gen !== gen) {
      return;
    }
    if (!result.ok) {
      this._emit({...prevState, submitting: false, error: this._errorMessage(result)});
      return;
    }
    await this._handleAuthOutcome(result.data, gen, prevState);
  }

  private _applyChallenge(
    base: AuthCoordinatorState,
    challenge: Challenge,
    phase: AuthCoordinatorState['phase'],
    channel: 'whatsapp' | 'email',
  ): void {
    this._challengeId = challenge.challengeId;
    const now = Date.now();
    this._emit({
      ...base,
      phase,
      maskedDestination:
        challenge.maskedIdentifier ?? challenge.maskedPhoneNumber ?? challenge.maskedEmail ?? null,
      otpChannel: channel,
      otpExpiresAt: now + challenge.expiresIn * 1000,
      resendAvailableAt: now + challenge.resendAvailableIn * 1000,
      submitting: false,
      error: null,
    });
  }

  private async _handleAuthOutcome(
    outcome: AuthOutcome,
    gen: number,
    prevState: AuthCoordinatorState,
  ): Promise<void> {
    if (this._gen !== gen) {
      return;
    }

    switch (outcome.outcome) {
      case 'SESSION': {
        this._emit({...this._state, phase: 'completing', submitting: true, error: null});
        const payload: AuthSuccessPayload = {
          accessToken: outcome.accessToken,
          refreshToken: outcome.refreshToken,
          expiresIn: outcome.expiresIn,
          sessionId: outcome.sessionId,
          userId: outcome.userId,
          phone: outcome.phone,
          currentWorkspaceId: null,
        };
        this._clearSecrets();
        try {
          await sessionEntryPoints.acceptAuthResponse(payload);
        } catch {
          this._emit({
            ...prevState,
            submitting: false,
            error: 'This device could not store your sign-in securely. Try again.',
          });
          return;
        }
        this._gen++;
        this._emit(INITIAL_STATE);
        return;
      }

      case 'OAUTH_LINK_CHALLENGE': {
        this._linkToken = outcome.linkToken;
        this._linkOtpChannel = outcome.otpChannel;
        this._emit({
          ...this._state,
          phase: 'link-consent',
          linkChallengeDisplay: {
            maskedExistingIdentifier: outcome.maskedExistingIdentifier,
            requiredProof: outcome.requiredProof,
            providerLabel: 'Google',
          },
          submitting: false,
          error: null,
        });
        return;
      }

      case 'PHONE_VERIFY_GATE': {
        this._phoneVerificationToken = outcome.phoneVerificationToken;
        if (!outcome.hasPhoneOnFile) {
          this._phoneVerificationToken = null;
          this._emit({
            ...prevState,
            submitting: false,
            error: 'Add a mobile number to your account on the web, then sign in here.',
          });
          return;
        }
        this._emit({
          ...this._state,
          phase: 'phone-gate-sending',
          maskedDestination: outcome.maskedPhone,
          submitting: false,
          error: null,
        });
        await this.startPhoneGate();
        return;
      }

      case 'MFA_REQUIRED': {
        this._mfaToken = outcome.mfaToken;
        this._emit({
          ...this._state,
          phase: 'mfa-verify',
          mfaFactors: outcome.factors,
          submitting: false,
          error: null,
        });
        return;
      }

      case 'REGISTRATION_REQUIRED': {
        this._clearSecrets();
        this._emit({
          ...prevState,
          submitting: false,
          error: 'No account uses these details yet. Choose “Create account” to sign up.',
        });
        return;
      }

      case 'SESSION_WITHOUT_REFRESH': {
        this._clearSecrets();
        this._emit({
          ...prevState,
          submitting: false,
          error: 'Sign-in finished without a device session. Update the app and try again.',
        });
        return;
      }
    }
  }

  private _clearSecrets(): void {
    this._challengeId = null;
    this._mfaToken = null;
    this._phoneVerificationToken = null;
    this._linkToken = null;
    this._linkOtpChannel = null;
    this._googleNativeChallenge = null;
  }

  private _configureGoogleIfNeeded(webClientId: string | null, iosClientId: string | null): void {
    if (this._googleConfigured || webClientId == null) {
      return;
    }
    GoogleSignin.configure({
      webClientId,
      ...(iosClientId != null ? {iosClientId} : {}),
    });
    this._googleConfigured = true;
  }

  private _errorMessage(error: ApiError): string {
    if (error.isCancelled) {
      return 'Request cancelled.';
    }
    if (error.isNetworkError) {
      return 'No connection. Check your network and try again.';
    }
    return error.problem.detail ?? error.problem.title ?? 'Something went wrong.';
  }

  private _emit(state: AuthCoordinatorState): void {
    this._state = state;
    for (const listener of this._listeners) {
      listener(state);
    }
  }
}

export const authCoordinator = new AuthCoordinatorImpl();
