/**
 * Turns on Firebase Cloud Messaging for a native build.
 *
 * NOT imported anywhere yet: this repository has no native Android/iOS
 * projects (MOB3-001) and the React Native Firebase packages are PROPOSED,
 * not installed. A native build that adds them enables push with one line in
 * `index.js`, before `AppRegistry.registerComponent`:
 *
 *   import {installFirebasePush} from './src/infrastructure/push/firebaseBootstrap';
 *   installFirebasePush();
 *
 * Requirements (docs/NOTIFICATIONS_PUSH_SETUP.md): @react-native-firebase/app,
 * @react-native-firebase/messaging, optionally @react-native-firebase/installations,
 * google-services.json (Android), GoogleService-Info.plist (iOS), the APNs key
 * uploaded in the Firebase console, and the Push Notifications + Background
 * Modes (remote notifications) capabilities on iOS.
 */

/* eslint-disable @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports */
import {PermissionsAndroid, Platform} from 'react-native';

import {createFirebasePushAdapter, type FirebaseMessagingLike} from './firebaseAdapter';
import {setPushAdapter} from './pushAdapter';

export function installFirebasePush(): void {
  const messagingModule = require('@react-native-firebase/messaging');
  const messaging: FirebaseMessagingLike = (messagingModule.default ?? messagingModule)();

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
}
