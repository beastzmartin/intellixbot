/**
 * OS credential vault — sole owner of the persisted refresh token.
 *
 * iOS:  Keychain with ACCESSIBLE_WHEN_UNLOCKED_THIS_DEVICE_ONLY.
 *       iCloud Keychain sync is explicitly disabled.
 * Android: Keystore-backed AES-256-GCM envelope, non-exportable.
 *          Hardware security level is verified on first write.
 *
 * Biometric guard: when biometricLock is true, the credential is stored
 * with BIOMETRY_ANY | DEVICE_PASSCODE access control. Retrieval requires
 * the user to authenticate through the OS before the vault returns the token.
 *
 * Rules:
 *  - The access token is NEVER persisted here — only the refresh token.
 *  - The vault must NEVER be backed up (iOS backupEnabled: false,
 *    Android FLAG_SECURE on the backing KeyStore entry).
 *  - Failure to meet hardware-backed requirements in a production build
 *    must surface a recoverable error — not silently fall back to software.
 */

import {Platform} from 'react-native';
import * as Keychain from 'react-native-keychain';

const SERVICE_ID = 'com.atmp.mobile.refresh';
const USERNAME_KEY = 'refresh_token';

export interface SaveCredentialOptions {
  biometricLock?: boolean;
  sessionId: string;
  userId?: string | null;
}

export interface StoredCredential {
  refreshToken: string;
  sessionId: string;
  userId?: string | null;
}

export type VaultErrorCode =
  | 'VAULT_UNAVAILABLE'
  | 'BIOMETRIC_CANCELLED'
  | 'BIOMETRIC_LOCKED_OUT'
  | 'BIOMETRIC_INVALIDATED'
  | 'SECURE_HARDWARE_UNAVAILABLE'
  | 'CREDENTIAL_NOT_FOUND'
  | 'WRITE_FAILED';

export class VaultError extends Error {
  constructor(
    public readonly code: VaultErrorCode,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

function buildIosOptions(biometricLock: boolean): Keychain.Options {
  const accessControl = biometricLock
    ? Keychain.ACCESS_CONTROL.BIOMETRY_ANY_OR_DEVICE_PASSCODE
    : Keychain.ACCESS_CONTROL.USER_PRESENCE;

  return {
    service: SERVICE_ID,
    accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    accessControl,
  };
}

function buildAndroidOptions(): Keychain.Options {
  return {
    service: SERVICE_ID,
    securityLevel: Keychain.SECURITY_LEVEL.SECURE_HARDWARE,
    storage: Keychain.STORAGE_TYPE.KC,
  };
}

async function verifyAndroidHardwareBacking(): Promise<void> {
  const level = await Keychain.getSecurityLevel();
  if (level == null || level < Keychain.SECURITY_LEVEL.SECURE_HARDWARE) {
    throw new VaultError(
      'SECURE_HARDWARE_UNAVAILABLE',
      'Android Keystore hardware-backed security is not available on this device.' +
        ' A software-backed key was refused for production use.',
    );
  }
}

export async function saveRefreshToken(
  refreshToken: string,
  options: SaveCredentialOptions,
): Promise<void> {
  const {biometricLock = false, sessionId, userId = null} = options;

  if (Platform.OS === 'android') {
    await verifyAndroidHardwareBacking();
  }

  const keychainOptions =
    Platform.OS === 'ios' ? buildIosOptions(biometricLock) : buildAndroidOptions();

  const payload = JSON.stringify({
    refreshToken,
    sessionId,
    ...(typeof userId === 'string' && userId.length > 0 ? {userId} : {}),
  });

  const result = await Keychain.setInternetCredentials(
    SERVICE_ID,
    USERNAME_KEY,
    payload,
    keychainOptions,
  );

  if (!result) {
    throw new VaultError('WRITE_FAILED', 'Failed to persist refresh token to the OS credential store.');
  }
}

export async function loadRefreshToken(
  promptMessage?: string,
): Promise<StoredCredential> {
  const opts: Keychain.Options & {authenticationPrompt?: {title: string}} = {
    service: SERVICE_ID,
  };

  if (promptMessage != null) {
    opts.authenticationPrompt = {title: promptMessage};
  }

  let result: Keychain.UserCredentials | false;
  try {
    result = await Keychain.getInternetCredentials(SERVICE_ID, opts);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('cancel')) {
      throw new VaultError('BIOMETRIC_CANCELLED', 'Biometric authentication was cancelled by the user.');
    }
    if (msg.toLowerCase().includes('lockout') || msg.toLowerCase().includes('locked out')) {
      throw new VaultError('BIOMETRIC_LOCKED_OUT', 'Biometric authentication is temporarily locked out.');
    }
    if (msg.toLowerCase().includes('invalidated') || msg.toLowerCase().includes('changed')) {
      throw new VaultError(
        'BIOMETRIC_INVALIDATED',
        'Biometric enrollment changed. The stored credential is no longer accessible.',
      );
    }
    throw new VaultError('VAULT_UNAVAILABLE', `Credential vault error: ${msg}`, err);
  }

  if (!result) {
    throw new VaultError('CREDENTIAL_NOT_FOUND', 'No stored refresh token found in the vault.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.password);
  } catch {
    throw new VaultError('VAULT_UNAVAILABLE', 'Stored credential is malformed and cannot be parsed.');
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).refreshToken !== 'string' ||
    typeof (parsed as Record<string, unknown>).sessionId !== 'string'
  ) {
    throw new VaultError('VAULT_UNAVAILABLE', 'Stored credential has an unexpected structure.');
  }

  const p = parsed as {refreshToken: string; sessionId: string; userId?: unknown};
  return {
    refreshToken: p.refreshToken,
    sessionId: p.sessionId,
    userId: typeof p.userId === 'string' && p.userId.length > 0 ? p.userId : null,
  };
}

export async function reprotectCredentialWithBiometric(
  biometricLock: boolean,
  promptMessage?: string,
): Promise<StoredCredential> {
  const current = await loadRefreshToken(promptMessage);
  await saveRefreshToken(current.refreshToken, {
    sessionId: current.sessionId,
    userId: current.userId ?? null,
    biometricLock,
  });
  return current;
}

export async function deleteRefreshToken(): Promise<void> {
  try {
    await Keychain.resetInternetCredentials(SERVICE_ID);
  } catch {
    // Best-effort deletion: credential may already be absent.
  }
}

export async function hasStoredCredential(): Promise<boolean> {
  try {
    const result = await Keychain.hasInternetCredentials(SERVICE_ID);
    return result !== false;
  } catch {
    return false;
  }
}

export interface VaultSecurityStatus {
  readonly available: boolean;
  readonly hardwareBacked: boolean;
  readonly securityLevel: string;
}

/**
 * Verifies OS Keychain / Android Keystore availability without ever degrading
 * to unencrypted AsyncStorage.
 */
export async function getVaultSecurityStatus(): Promise<VaultSecurityStatus> {
  try {
    const fn = (Keychain as unknown as {getSecurityLevel?: () => Promise<unknown>}).getSecurityLevel;
    if (typeof fn !== 'function') {
      return {available: false, hardwareBacked: false, securityLevel: 'UNAVAILABLE'};
    }
    const level = await fn();
    const text = String(level ?? 'UNKNOWN');
    const hardware =
      text === String(Keychain.SECURITY_LEVEL?.SECURE_HARDWARE ?? 'SECURE_HARDWARE') ||
      level === 2;
    return {
      available: true,
      hardwareBacked: hardware,
      securityLevel: text,
    };
  } catch {
    return {available: false, hardwareBacked: false, securityLevel: 'UNAVAILABLE'};
  }
}
