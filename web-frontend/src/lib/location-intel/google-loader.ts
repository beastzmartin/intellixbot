import { useSyncExternalStore } from 'react';

/**
 * Loads the Google Maps JavaScript API once per page, the documented way (script tag with
 * `loading=async` and a callback), without an npm package (none approved; see DEC in the report).
 *
 * The Maps JS API has no types in this project (@types/google.maps is not approved), so the global is
 * typed as `GoogleNamespace` = `any` here and nowhere else. Every use is wrapped in GoogleMapRenderer.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Maps JS API types are not an approved dependency
export type GoogleNamespace = any;

let pending: Promise<GoogleNamespace> | null = null;
/** Why Google failed on this page (null = not failed). Shared, so every Google feature hides together. */
let failure: string | null = null;
const failureListeners = new Set<() => void>();
export function reportGoogleFailure(reason: string): void {
  if (failure) return;
  failure = reason;
  failureListeners.forEach((l) => l());
}
let ready = false;
/** A Google map was created on this page (Google features may be offered while no failure is reported). */
export function reportGoogleReady(): void {
  if (ready) return;
  ready = true;
  failureListeners.forEach((l) => l());
}
/** 'ready' only when a Google map exists and Google has not refused it; Google features need 'ready'. */
export function useGoogleState(): 'loading' | 'ready' | 'failed' {
  return useSyncExternalStore(
    (cb) => {
      failureListeners.add(cb);
      return () => failureListeners.delete(cb);
    },
    () => (failure ? 'failed' : ready ? 'ready' : 'loading'),
    () => 'loading',
  );
}

/** The page-wide Google failure, for components that must not offer Google features on a non-Google map. */
export function useGoogleFailure(): string | null {
  return useSyncExternalStore(
    (cb) => {
      failureListeners.add(cb);
      return () => failureListeners.delete(cb);
    },
    () => failure,
    () => null,
  );
}
let loadedKey: string | null = null;
const authListeners = new Set<(reason: string) => void>();

/** Google calls window.gm_authFailure when the key is refused (wrong key, referrer not allowed, API off). */
export function onGoogleAuthFailure(fn: (reason: string) => void): () => void {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

export function loadGoogleMaps(apiKey: string): Promise<GoogleNamespace> {
  const w = window as unknown as Record<string, unknown> & { google?: GoogleNamespace };
  if (pending && loadedKey === apiKey) return pending;
  if (pending && loadedKey !== apiKey) {
    // A different key needs a fresh page; the API cannot be loaded twice
    return Promise.reject(new Error('the map key changed; reload the page'));
  }
  loadedKey = apiKey;
  w.gm_authFailure = () => {
    reportGoogleFailure('the key was refused for this site');
    authListeners.forEach((l) => l('the key was refused for this site'));
  };
  pending = new Promise<GoogleNamespace>((resolve, reject) => {
    const cb = '__atmpGoogleMapsReady';
    w[cb] = () => resolve(w.google);
    const script = document.createElement('script');
    const params = new URLSearchParams({ key: apiKey, v: 'weekly', loading: 'async', callback: cb, libraries: 'marker' });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.onerror = () => {
      pending = null;
      loadedKey = null;
      reportGoogleFailure('the Google Maps script could not be downloaded');
      reject(new Error('the Google Maps script could not be downloaded'));
    };
    document.head.appendChild(script);
    setTimeout(() => reject(new Error('Google Maps did not answer in time')), 15_000);
  });
  return pending;
}
