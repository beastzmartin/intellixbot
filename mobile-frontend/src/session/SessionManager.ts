/**
 * Session manager — single source of truth for auth state.
 *
 * Owns the full session lifecycle:
 *   bootstrapping → (discover) → signed-out | restoring | locked
 *   restoring → ready | signed-out | offline | phone-gate | step-up
 *   ready → locked | signed-out | offline
 *   locked → restoring | signed-out
 *
 * Part 2 interacts via acceptAuthResponse().
 * Part 3 reads the ready identity from getState() or subscribeToSessionChanges().
 * Protected API calls go through performProtectedRequest() which injects
 * the access token and delegates 401s to RefreshCoordinator.
 */

import NetInfo from '@react-native-community/netinfo';

import type {ApiResult, RequestOptions} from '../api/client';
import {rawRequest} from '../api/client';
import {authenticatedRequest, configureAuthInterceptor} from '../api/interceptors/auth';
import {RefreshSchema} from '../api/responses';
import {API_PATHS} from '../config/api';
import {biometricLock} from '../security/BiometricLock';
import {
  saveRefreshToken,
  loadRefreshToken,
  deleteRefreshToken,
  hasStoredCredential,
  VaultError,
} from '../security/CredentialVault';

import {refreshCoordinator} from './RefreshCoordinator';
import type {
  SessionState,
  SessionChangeListener,
  AuthSuccessPayload,
  SessionEntryPoints,
} from './types';

/** Work that must run while the session is still valid, before a deliberate sign-out purges it. */
export type SignOutTask = () => Promise<void>;
const SIGN_OUT_TASK_TIMEOUT_MS = 3000;

class SessionManagerImpl {
  private _state: SessionState = {status: 'bootstrapping'};
  private _signOutTasks = new Set<SignOutTask>();

  /**
   * Repo unit 13: e.g. unregister this device's push token. Each task gets at
   * most 3 s and any failure is ignored: local sign-out always completes.
   */
  registerSignOutTask(task: SignOutTask): () => void {
    this._signOutTasks.add(task);
    return () => void this._signOutTasks.delete(task);
  }

  private async runSignOutTasks(): Promise<void> {
    await Promise.all(
      [...this._signOutTasks].map(task =>
        Promise.race([task().catch(() => undefined), new Promise<void>(resolve => setTimeout(resolve, SIGN_OUT_TASK_TIMEOUT_MS))]),
      ),
    );
  }
  private _listeners = new Set<SessionChangeListener>();

  constructor() {
    configureAuthInterceptor({
      getAccessToken: () => refreshCoordinator.getAccessToken(),
      onAccessExpired: (signal) => refreshCoordinator.handleExpiredToken(signal),
      onGate: (event) => {
        // Only the phone gate is account-wide. REAUTH_REQUIRED belongs to the
        // single action that received it; the caller hands it to the step-up
        // broker (features/auth/stepUp.ts) so the rest of the app stays mounted.
        const current = this._state;
        if (current.status !== 'ready') {return;}
        if (event.gate === 'PHONE_VERIFICATION_REQUIRED') {
          this.transition({
            status: 'phone-verification-required',
            identity: current.identity,
          });
        }
      },
    });
  }

  getState(): SessionState {
    return this._state;
  }

  subscribeToSessionChanges(listener: SessionChangeListener): () => void {
    this._listeners.add(listener);
    listener(this._state);
    return () => {
      this._listeners.delete(listener);
    };
  }

  async bootstrap(): Promise<void> {
    this.transition({status: 'bootstrapping'});

    const hasCredential = await hasStoredCredential();

    if (!hasCredential) {
      this.transition({status: 'signed-out'});
      return;
    }

    if (biometricLock.isEnabled) {
      let identity;
      try {
        const cred = await loadRefreshToken();
        identity = this.buildIdentityFromVaultMeta(cred.sessionId);
      } catch {
        this.transition({status: 'signed-out'});
        return;
      }
      this.transition({status: 'locked', identity});
      return;
    }

    await this.restoreSession();
  }

  async restoreSession(): Promise<void> {
    this.transition({status: 'restoring'});

    const isConnected = await this.checkConnectivity();

    if (!isConnected) {
      this.transition({status: 'offline', hadSession: true});
      return;
    }

    let storedCredential: {refreshToken: string; sessionId: string};
    try {
      storedCredential = await loadRefreshToken();
    } catch (err) {
      if (err instanceof VaultError) {
        await deleteRefreshToken();
        this.transition({status: 'signed-out'});
        return;
      }
      this.transition({status: 'signed-out'});
      return;
    }

    const response = await rawRequest<unknown>(
      API_PATHS.AUTH_REFRESH,
      {
        method: 'POST',
        body: {refreshToken: storedCredential.refreshToken},
      },
    );

    if (!response.ok) {
      if (response.isNetworkError) {
        this.transition({status: 'offline', hadSession: true});
        return;
      }

      await deleteRefreshToken();
      this.transition({status: 'signed-out'});
      return;
    }

    const parsed = RefreshSchema.safeParse(response.data);
    if (!parsed.success || parsed.data.tokens.refreshToken == null) {
      await deleteRefreshToken();
      this.transition({status: 'signed-out'});
      return;
    }
    const tokens = parsed.data.tokens;
    const sessionId = parsed.data.session.id;

    try {
      await saveRefreshToken(parsed.data.tokens.refreshToken, {sessionId});
    } catch {
      await deleteRefreshToken();
      this.transition({status: 'signed-out'});
      return;
    }

    const identity = this.buildIdentityFromVaultMeta(sessionId);

    refreshCoordinator.configure({
      initialAccessToken: tokens.accessToken,
      sessionId,
      onSessionInvalidated: () => this.signOutLocally(),
    });

    this.transition({status: 'ready', identity});
  }

  async acceptAuthResponse(payload: AuthSuccessPayload): Promise<void> {
    const {
      accessToken,
      refreshToken,
      sessionId,
      userId,
      phone,
      currentWorkspaceId,
    } = payload;

    await saveRefreshToken(refreshToken, {sessionId});

    refreshCoordinator.configure({
      initialAccessToken: accessToken,
      sessionId,
      onSessionInvalidated: () => this.signOutLocally(),
    });

    const identity = {userId, phone, currentWorkspaceId, sessionId};
    this.transition({status: 'ready', identity});
  }

  async endSession(options: {revokeServer?: boolean} = {}): Promise<void> {
    const {revokeServer = true} = options;

    await this.runSignOutTasks();

    if (revokeServer) {
      try {
        const logout = () =>
          rawRequest<unknown>(
            API_PATHS.AUTH_LOGOUT,
            {method: 'POST'},
            refreshCoordinator.getAccessToken() ?? undefined,
          );
        const first = await logout();
        // An expired access token must not leave the session alive on the server.
        if (first != null && !first.ok && first.status === 401) {
          if ((await refreshCoordinator.handleExpiredToken(new AbortController().signal)) != null) {
            await logout();
          }
        }
      } catch {
        // Best-effort: proceed with local sign-out regardless.
      }
    }

    await this.signOutLocally();
  }

  /** Called after the in-session phone verification succeeds. */
  resolvePhoneVerification(): void {
    const current = this._state;
    if (current.status === 'phone-verification-required') {
      this.transition({status: 'ready', identity: current.identity});
    }
  }

  async performProtectedRequest<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<ApiResult<T>> {
    return authenticatedRequest<T>(path, options);
  }

  private async signOutLocally(): Promise<void> {
    refreshCoordinator.clear();
    biometricLock.disable();
    await deleteRefreshToken();
    this.transition({status: 'signed-out'});
  }

  private buildIdentityFromVaultMeta(sessionId: string) {
    return {
      userId: '',
      phone: null,
      currentWorkspaceId: null,
      sessionId,
    };
  }

  private async checkConnectivity(): Promise<boolean> {
    const state = await NetInfo.fetch();
    return state.isConnected === true;
  }

  private transition(next: SessionState): void {
    this._state = next;
    for (const listener of this._listeners) {
      listener(next);
    }
  }
}

export const sessionManager = new SessionManagerImpl();

export const sessionEntryPoints: SessionEntryPoints = {
  acceptAuthResponse: (payload) => sessionManager.acceptAuthResponse(payload),
  subscribeToSessionChanges: (listener) => sessionManager.subscribeToSessionChanges(listener),
  endSession: (options) => sessionManager.endSession(options),
  getState: () => sessionManager.getState(),
};
