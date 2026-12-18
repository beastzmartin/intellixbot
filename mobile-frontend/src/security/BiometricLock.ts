/**
 * Biometric app-lock layer.
 *
 * Distinct from the credential vault's access-control guard:
 * this layer manages the app-level locked/unlocked state and
 * drives the UI.  It delegates the actual biometric prompt to
 * the OS via react-native-keychain's BIOMETRY_ANY access control
 * embedded in the credential retrieval flow.
 *
 * Lock is applied:
 *  - When the user enables it in settings (stored in non-sensitive prefs).
 *  - Automatically on background after the configured inactivity timeout.
 *
 * Unlock flow:
 *  1. Render the LockedScreen.
 *  2. User taps "Unlock app".
 *  3. Call unlock() — OS shows Face ID / fingerprint prompt.
 *  4. On success: loadRefreshToken succeeds and the session resumes.
 *  5. On cancellation: app stays locked (no sign-out).
 *  6. On invalidation (enrollment changed): clear session, navigate to sign-in.
 *
 * Device-unlock (screen unlock) releases the keychain independently of
 * this layer; it does not auto-unlock the app-level lock.
 * Server step-up (REAUTH_REQUIRED) is a separate flow handled by the SessionManager.
 */

import {AppState, type AppStateStatus} from 'react-native';

import {getPersistentStorage} from '../infrastructure/offline/storageAdapter';

import {loadRefreshToken, VaultError, type StoredCredential} from './CredentialVault';

export type BiometricLockState = 'unlocked' | 'locked' | 'checking';
export type BiometricLockListener = (state: BiometricLockState) => void;

const LOCK_ON_BACKGROUND_DELAY_MS = 60_000;
const BIOMETRIC_PREF_KEY = '@atmp/biometric_lock_enabled/v1';

class BiometricLockManager {
  private _locked: boolean = false;
  private _enabled: boolean = false;
  private _hydrated: boolean = false;
  private _listeners = new Set<BiometricLockListener>();
  private _backgroundTimer: ReturnType<typeof setTimeout> | null = null;
  private _appStateSub: {remove: () => void} | null = null;

  constructor() {
    this._appStateSub = AppState.addEventListener('change', this.handleAppStateChange);
  }

  async hydrate(): Promise<boolean> {
    if (this._hydrated) {
      return this._enabled;
    }
    try {
      const saved = await getPersistentStorage().getItem(BIOMETRIC_PREF_KEY);
      if (saved === 'true') {
        this._enabled = true;
      } else if (saved === 'false') {
        this._enabled = false;
      }
    } catch {
      // Keep default disabled state if storage read fails.
    } finally {
      this._hydrated = true;
    }
    return this._enabled;
  }

  enable(): void {
    this._enabled = true;
    this._hydrated = true;
    void getPersistentStorage()
      .setItem(BIOMETRIC_PREF_KEY, 'true')
      .catch(() => undefined);
  }

  disable(): void {
    this._enabled = false;
    this._hydrated = true;
    this._locked = false;
    if (this._backgroundTimer != null) {
      clearTimeout(this._backgroundTimer);
      this._backgroundTimer = null;
    }
    void getPersistentStorage()
      .setItem(BIOMETRIC_PREF_KEY, 'false')
      .catch(() => undefined);
    this.emit('unlocked');
  }

  get isEnabled(): boolean {
    return this._enabled;
  }

  get isLocked(): boolean {
    return this._locked;
  }

  lock(): void {
    if (!this._enabled) {return;}
    this._locked = true;
    this.emit('locked');
  }

  async unlock(promptMessage = 'Unlock app'): Promise<
    | {success: true; credential: StoredCredential}
    | {success: false; reason: 'cancelled' | 'locked_out' | 'invalidated' | 'error'; message: string}
  > {
    this.emit('checking');
    try {
      const credential = await loadRefreshToken(promptMessage);
      this._locked = false;
      this.emit('unlocked');
      return {success: true, credential};
    } catch (err) {
      if (err instanceof VaultError) {
        this.emit('locked');
        switch (err.code) {
          case 'BIOMETRIC_CANCELLED':
            return {success: false, reason: 'cancelled', message: err.message};
          case 'BIOMETRIC_LOCKED_OUT':
            return {success: false, reason: 'locked_out', message: err.message};
          case 'BIOMETRIC_INVALIDATED':
            return {success: false, reason: 'invalidated', message: err.message};
          default:
            return {success: false, reason: 'error', message: err.message};
        }
      }
      this.emit('locked');
      const message = err instanceof Error ? err.message : 'Unknown error during biometric authentication.';
      return {success: false, reason: 'error', message};
    }
  }

  subscribe(listener: BiometricLockListener): () => void {
    this._listeners.add(listener);
    listener(this._locked ? 'locked' : 'unlocked');
    return () => {
      this._listeners.delete(listener);
    };
  }

  private emit(state: BiometricLockState): void {
    for (const listener of this._listeners) {
      listener(state);
    }
  }

  private handleAppStateChange = (nextState: AppStateStatus): void => {
    if (!this._enabled) {return;}

    if (nextState === 'background' || nextState === 'inactive') {
      if (this._backgroundTimer != null) {
        clearTimeout(this._backgroundTimer);
      }
      this._backgroundTimer = setTimeout(() => {
        this._backgroundTimer = null;
        this.lock();
      }, LOCK_ON_BACKGROUND_DELAY_MS);
    } else if (nextState === 'active') {
      if (this._backgroundTimer != null) {
        clearTimeout(this._backgroundTimer);
        this._backgroundTimer = null;
      }
    }
  };

  destroy(): void {
    this._appStateSub?.remove();
    if (this._backgroundTimer != null) {
      clearTimeout(this._backgroundTimer);
    }
  }
}

export const biometricLock = new BiometricLockManager();
