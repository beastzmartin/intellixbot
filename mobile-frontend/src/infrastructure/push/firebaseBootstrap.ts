/**
 * Turns on Firebase Cloud Messaging for a native build (called from `index.js`).
 *
 * `@react-native-firebase/app` and `@react-native-firebase/messaging` are installed (21.14.0). Push
 * only starts when the native Firebase app is configured, i.e. the build contains
 * `google-services.json` (Android) / `GoogleService-Info.plist` (iOS); see docs/NOTIFICATIONS_PUSH_SETUP.md.
 * Without them this returns `false` and the app keeps the inbox, counts and live updates over REST and
 * the socket ("Push not available in this build"). It never fakes a token and never sends an APNs token:
 * the backend speaks FCM only, and Firebase turns APNs into an FCM token on iOS.
 */

/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports */
import {PermissionsAndroid, Platform} from 'react-native';

import {createFirebasePushAdapter, type FirebaseMessagingLike} from './firebaseAdapter';
import {setPushAdapter} from './pushAdapter';

export function installFirebasePush(): boolean {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return false;
  }
  let messaging: FirebaseMessagingLike;
  try {
    const appModule = require('@react-native-firebase/app');
    const firebase = appModule.default ?? appModule.firebase ?? appModule;
    // No configured default app means no Firebase config files in this build.
    if (!Array.isArray(firebase?.apps) || firebase.apps.length === 0) {
      return false;
    }
    const messagingModule = require('@react-native-firebase/messaging');
    messaging = (messagingModule.default ?? messagingModule)();
  } catch {
    return false;
  }

  // Background and quit-state messages: the OS shows notification messages
  // itself; data-only messages need a handler registered at startup.
  (messaging as unknown as {setBackgroundMessageHandler?: (h: () => Promise<void>) => void}).setBackgroundMessageHandler?.(async () => undefined);

  let getInstallationId: (() => Promise<string>) | undefined;
  try {
    const installations = require('@react-native-firebase/installations');
    getInstallationId = () => (installations.default ?? installations)().getId();
  } catch {
    getInstallationId = undefined;
  }

  setPushAdapter(
    createFirebasePushAdapter({
      messaging,
      platform: {OS: Platform.OS, Version: Platform.Version},
      androidPermissions: PermissionsAndroid as unknown as {check(p: string): Promise<boolean>; request(p: string): Promise<string>},
      ...(getInstallationId != null ? {getInstallationId} : {}),
    }),
  );
  return true;
}
