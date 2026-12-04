/**
 * Repo unit 15 — screen privacy for sensitive screens (TOTP secret, recovery
 * codes). Two layers:
 *
 *  1. Capture blocking (Android FLAG_SECURE, iOS secure-layer) through a
 *     PROPOSED native module `NativeModules.AtmpScreenPrivacy`
 *     ({enable(): Promise<void>; disable(): Promise<void>}). This repository
 *     has no native projects yet (MOB3-001), so the module is absent and the
 *     adapter reports `captureBlocked: false`; screens then disclose that
 *     screenshots and recordings are not blocked in this build.
 *  2. A JS privacy cover shown whenever the app is not active, so the
 *     app-switcher snapshot (iOS) does not show the secret. On Android the
 *     recents thumbnail can be taken before React re-renders, so only
 *     FLAG_SECURE (layer 1) fully covers Android — disclosed with layer 1.
 */

import {useEffect, useState} from 'react';
import {AppState, NativeModules, Platform, type AppStateStatus} from 'react-native';

interface NativePrivacy {
  enable: () => Promise<void>;
  disable: () => Promise<void>;
}

function nativeModule(): NativePrivacy | null {
  const m = (NativeModules as Record<string, unknown>).AtmpScreenPrivacy as Partial<NativePrivacy> | undefined;
  return m != null && typeof m.enable === 'function' && typeof m.disable === 'function' ? (m as NativePrivacy) : null;
}

export interface ScreenPrivacy {
  /** Screenshots / recordings are blocked by the OS for this screen. */
  captureBlocked: boolean;
  /** The app is in the background or switcher: render the cover instead of the content. */
  covered: boolean;
  /** One sentence for the screen when capture is not blocked. */
  disclosure: string | null;
}

export function describeCoverage(platform: string, hasNative: boolean): string | null {
  if (hasNative) {
    return null;
  }
  return platform === 'android'
    ? 'Screenshots and screen recordings are not blocked in this build, and the recent-apps preview may show this screen. Make sure no one else can see it.'
    : 'Screenshots and screen recordings are not blocked in this build. The app hides this screen in the app switcher.';
}

export function useScreenPrivacy(): ScreenPrivacy {
  const [covered, setCovered] = useState(AppState.currentState !== 'active');
  const [captureBlocked, setCaptureBlocked] = useState(false);

  useEffect(() => {
    const native = nativeModule();
    let cancelled = false;
    if (native != null) {
      native
        .enable()
        .then(() => !cancelled && setCaptureBlocked(true))
        .catch(() => !cancelled && setCaptureBlocked(false));
    }
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => setCovered(next !== 'active'));
    return () => {
      cancelled = true;
      sub.remove();
      void native?.disable().catch(() => undefined);
    };
  }, []);

  return {captureBlocked, covered, disclosure: captureBlocked ? null : describeCoverage(Platform.OS, nativeModule() != null)};
}
