/**
 * Nonce-bound Google sign-in boundary.
 *
 * The backend only accepts a Google ID token that carries the single-use nonce it issued from
 * `POST /auth/google/native/start` (PHX-017). The free `@react-native-google-signin/google-signin`
 * package never forwards a nonce, so tokens from it are always rejected. The native module
 * `AtmpGoogleIdentity` (Android Credential Manager, iOS GoogleSignIn 7.1) passes the nonce to Google.
 *
 * Where the module is not linked (web preview, an older build) Google sign-in is reported unavailable
 * instead of sending a token the server will refuse.
 */

import {Platform} from 'react-native';

import {classifyNativeError} from '../native/nativeErrors';
import {getNativeModule} from '../native/turboModule';

export interface GoogleIdentityAdapter {
  isAvailable(): boolean;
  /** Resolves the ID token, or null when the person cancels. Throws on any other failure. */
  signInWithNonce(input: {webClientId: string; iosClientId: string | null; nonce: string}): Promise<string | null>;
}

interface NativeGoogleIdentity {
  signInWithNonce?: (...args: unknown[]) => Promise<unknown>;
}

function nativeModule(): NativeGoogleIdentity | null {
  return getNativeModule<NativeGoogleIdentity>('AtmpGoogleIdentity');
}

function readIdToken(raw: unknown): string | null {
  if (raw == null) {
    return null;
  }
  const token = typeof raw === 'object' ? (raw as {idToken?: unknown}).idToken : null;
  if (typeof token !== 'string' || token.split('.').length !== 3 || token.length > 8192) {
    throw new Error('Google returned an unreadable sign-in token.');
  }
  return token;
}

const nativeAdapter: GoogleIdentityAdapter = {
  isAvailable: () => typeof nativeModule()?.signInWithNonce === 'function',
  async signInWithNonce({webClientId, iosClientId, nonce}) {
    const mod = nativeModule();
    if (typeof mod?.signInWithNonce !== 'function') {
      throw new Error('Google sign-in is not available in this app build. Sign in with your phone or email.');
    }
    // Android takes (webClientId, nonce); iOS also takes the iOS client id.
    let raw: unknown;
    try {
      raw = Platform.OS === 'ios' ? await mod.signInWithNonce(webClientId, iosClientId, nonce) : await mod.signInWithNonce(webClientId, nonce);
    } catch (err) {
      const classified = classifyNativeError(err, 'Google sign-in did not complete. Please try again.');
      if (classified.kind === 'cancelled') {
        return null;
      }
      throw new Error(classified.message);
    }
    return readIdToken(raw);
  },
};

let active: GoogleIdentityAdapter = nativeAdapter;

export function getGoogleIdentity(): GoogleIdentityAdapter {
  return active;
}

/** Test seam. */
export function setGoogleIdentityAdapter(adapter: GoogleIdentityAdapter | null): void {
  active = adapter ?? nativeAdapter;
}
