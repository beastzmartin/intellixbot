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
  getVaultSecurityStatus,
  reprotectCredentialWithBiometric,
  VaultError,
  type StoredCredential,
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

function extractUserIdFromJwt(token: string): string | null {
  const parts = token.split('.');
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
    const claims = JSON.parse(decoded) as {sub?: unknown};
    return typeof claims.sub === 'string' && claims.sub.trim().length > 0 ? claims.sub.trim() : null;
  } catch {
    return null;
  }
}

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
  private _lastExplicitSignOutAccountId: string | null = null;

  consumeExplicitSignOutAccountId(): string | null {
    const id = this._lastExplicitSignOutAccountId;
    this._lastExplicitSignOutAccountId = null;
    return id;
  }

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
    biometricLock.subscribe?.((lockState) => {
      if (lockState === 'locked' && this._state.status === 'ready') {
        this.transition({status: 'locked', identity: this._state.identity});
      }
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
    await biometricLock.hydrate?.();

    const hasCredential = await hasStoredCredential();

    if (!hasCredential) {
      this.transition({status: 'signed-out'});
      return;
    }

    if (biometricLock.isEnabled) {
      biometricLock.lock();
      this.transition({status: 'locked', identity: this.buildIdentityFromVaultMeta('')});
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

    let storedCredential: StoredCredential;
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

    await this.restoreWithCredential(storedCredential);
  }

  async completeBiometricUnlock(credential?: StoredCredential): Promise<void> {
    if (credential != null) {
      this.transition({status: 'restoring'});
      const isConnected = await this.checkConnectivity();
      if (!isConnected) {
        this.transition({status: 'offline', hadSession: true});
        return;
      }
      await this.restoreWithCredential(credential);
      return;
    }
    await this.restoreSession();
  }

  async setBiometricLockEnabled(
    enabled: boolean,
  ): Promise<{ok: true} | {ok: false; message: string}> {
    if (!enabled) {
      try {
        if (await hasStoredCredential()) {
          await reprotectCredentialWithBiometric(false);
        }
      } catch {
        // Proceed with disabling preference even if credential is absent.
      }
      biometricLock.disable();
      return {ok: true};
    }

    const security = await getVaultSecurityStatus();
    if (!security.available) {
      return {
        ok: false,
        message: 'Biometric or device passcode security storage is unavailable on this device.',
      };
    }

    try {
      if (await hasStoredCredential()) {
        await reprotectCredentialWithBiometric(
          true,
          'Confirm your identity to enable App Lock',
        );
      }
      biometricLock.enable();
      return {ok: true};
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Could not enable App Lock on this device.',
      };
    }
  }

  private async restoreWithCredential(storedCredential: StoredCredential): Promise<void> {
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
    const jwtUserId = extractUserIdFromJwt(tokens.accessToken);
    const serverUserId = parsed.data.user?.id ?? null;
    const storedUserId = storedCredential.userId ?? null;

    if (
      (storedUserId != null && serverUserId != null && storedUserId !== serverUserId) ||
      (storedUserId != null && jwtUserId != null && storedUserId !== jwtUserId) ||
      (serverUserId != null && jwtUserId != null && serverUserId !== jwtUserId) ||
      (tokens.accessToken.split('.').length === 3 && jwtUserId == null)
    ) {
      await deleteRefreshToken();
      this.transition({status: 'signed-out'});
      return;
    }

    const resolvedUserId = serverUserId ?? jwtUserId ?? storedUserId ?? '';

    try {
      await saveRefreshToken(parsed.data.tokens.refreshToken, {
        sessionId,
        userId: resolvedUserId || null,
        biometricLock: biometricLock.isEnabled,
      });
    } catch {
      await deleteRefreshToken();
      this.transition({status: 'signed-out'});
      return;
    }

    const identity = this.buildIdentityFromVaultMeta(
      sessionId,
      resolvedUserId,
      parsed.data.user?.phoneNumber ?? null,
    );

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
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    if (!cleanUserId) {
      throw new Error('Authentication payload missing verified userId.');
    }

    await saveRefreshToken(refreshToken, {
      sessionId,
      userId: cleanUserId,
      biometricLock: biometricLock.isEnabled,
    });

    refreshCoordinator.configure({
      initialAccessToken: accessToken,
      sessionId,
      onSessionInvalidated: () => this.signOutLocally(),
    });

    const identity = {userId: cleanUserId, phone, currentWorkspaceId, sessionId};
    this.transition({status: 'ready', identity});
  }

  async endSession(options: {revokeServer?: boolean} = {}): Promise<void> {
    const {revokeServer = true} = options;
    const current = this._state;
    const currentUserId =
      current.status === 'ready' ||
      current.status === 'locked' ||
      current.status === 'phone-verification-required'
        ? current.identity.userId
        : null;
    if (currentUserId != null && currentUserId !== '') {
      this._lastExplicitSignOutAccountId = currentUserId;
    }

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

  private buildIdentityFromVaultMeta(
    sessionId: string,
    userId = '',
    phone: string | null = null,
    currentWorkspaceId: string | null = null,
  ) {
    return {
      userId,
      phone,
      currentWorkspaceId,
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
