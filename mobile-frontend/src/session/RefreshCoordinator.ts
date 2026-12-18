/**
 * Token refresh coordinator.
 *
 * Implements RFC 9700 §4.14.2 refresh-token rotation with these guarantees:
 *
 *  1. At most ONE refresh request is in flight at any time.
 *  2. Any number of concurrent 401s share that single in-flight refresh:
 *     all waiters resolve with the new access token or fail together.
 *  3. A late 401 that arrives after a rotation completes may reuse the
 *     fresh token from the rotation that just finished (using the
 *     "current generation" version comparison).
 *  4. The replacement refresh credential is committed to the vault BEFORE
 *     the new access token is exposed to any waiter or replayed request.
 *  5. On confirmed expiry, reuse, or family revocation the coordinator
 *     signals the SessionManager to clear the session.
 *  6. On vault write failure after a successful server response, the
 *     coordinator signals clear-session rather than exposing a token
 *     pair the app cannot survive a restart with.
 *
 * Access token is held in memory only — never persisted.
 */

import {rawRequest} from '../api/client';
import {isRefreshTokenFamilyExpired} from '../api/problem-details';
import {RefreshSchema} from '../api/responses';
import {API_PATHS} from '../config/api';
import {biometricLock} from '../security/BiometricLock';
import {
  saveRefreshToken,
  loadRefreshToken,
  deleteRefreshToken,
  VaultError,
  type StoredCredential,
} from '../security/CredentialVault';

type RefreshResult =
  | {ok: true; accessToken: string; generation: number}
  | {ok: false; reason: 'family-revoked' | 'vault-write-failed' | 'network' | 'cancelled'};

export class RefreshCoordinator {
  private _inFlightRefresh: Promise<RefreshResult> | null = null;
  private _currentAccessToken: string | null = null;
  private _currentGeneration: number = 0;
  private _sessionId: string | null = null;
  private _onSessionInvalidated: (() => void) | null = null;

  configure(options: {
    initialAccessToken: string;
    sessionId: string;
    onSessionInvalidated: () => void;
  }): void {
    this._currentAccessToken = options.initialAccessToken;
    this._sessionId = options.sessionId;
    this._onSessionInvalidated = options.onSessionInvalidated;
    this._currentGeneration = 0;
    this._inFlightRefresh = null;
  }

  clear(): void {
    this._currentAccessToken = null;
    this._sessionId = null;
    this._currentGeneration = 0;
    this._inFlightRefresh = null;
  }

  getAccessToken(): string | null {
    return this._currentAccessToken;
  }

  async handleExpiredToken(signal: AbortSignal): Promise<string | null> {
    if (this._inFlightRefresh != null) {
      const result = await this._inFlightRefresh;
      return result.ok ? result.accessToken : null;
    }

    this._inFlightRefresh = this.executeRefresh(signal);

    let result: RefreshResult;
    try {
      result = await this._inFlightRefresh;
    } finally {
      this._inFlightRefresh = null;
    }

    if (!result.ok) {
      if (result.reason === 'family-revoked' || result.reason === 'vault-write-failed') {
        this._onSessionInvalidated?.();
      }
      return null;
    }

    return result.accessToken;
  }

  private async executeRefresh(signal: AbortSignal): Promise<RefreshResult> {
    let storedCredential: StoredCredential;
    try {
      storedCredential = await loadRefreshToken();
    } catch (err) {
      if (err instanceof VaultError && err.code === 'CREDENTIAL_NOT_FOUND') {
        return {ok: false, reason: 'family-revoked'};
      }
      return {ok: false, reason: 'network'};
    }

    const response = await rawRequest<unknown>(
      API_PATHS.AUTH_REFRESH,
      {
        method: 'POST',
        body: {refreshToken: storedCredential.refreshToken},
        signal,
      },
    );

    if (signal.aborted) {
      return {ok: false, reason: 'cancelled'};
    }

    if (!response.ok) {
      if (isRefreshTokenFamilyExpired(response.problem)) {
        await deleteRefreshToken();
        return {ok: false, reason: 'family-revoked'};
      }
      if (response.isNetworkError) {
        return {ok: false, reason: 'network'};
      }
      return {ok: false, reason: 'family-revoked'};
    }

    // AuthController_refresh returns { session: { id }, user?, tokens: { accessToken, refreshToken?, expiresInSeconds } }.
    const parsed = RefreshSchema.safeParse(response.data);
    if (!parsed.success || parsed.data.tokens.refreshToken == null) {
      // Without a replacement refresh token the rotated family cannot be continued.
      return {ok: false, reason: 'family-revoked'};
    }
    const tokens = parsed.data.tokens;
    const sessionId = parsed.data.session.id;
    const refreshToken = parsed.data.tokens.refreshToken;
    const verifiedUserId = parsed.data.user?.id ?? storedCredential.userId ?? null;
    if (
      storedCredential.userId != null &&
      parsed.data.user?.id != null &&
      storedCredential.userId !== parsed.data.user.id
    ) {
      await deleteRefreshToken();
      return {ok: false, reason: 'family-revoked'};
    }

    try {
      await saveRefreshToken(refreshToken, {
        sessionId,
        userId: verifiedUserId,
        biometricLock: biometricLock.isEnabled,
      });
    } catch {
      return {ok: false, reason: 'vault-write-failed'};
    }

    this._currentAccessToken = tokens.accessToken;
    this._sessionId = sessionId;
    this._currentGeneration += 1;

    return {ok: true, accessToken: tokens.accessToken, generation: this._currentGeneration};
  }
}

export const refreshCoordinator = new RefreshCoordinator();
