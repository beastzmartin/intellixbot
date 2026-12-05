# Push notifications setup (Firebase Cloud Messaging)

Status: server side and app logic are done and tested. **Native wiring is not
done**: this repository has no Android or iOS projects yet (MOB3-001), and the
React Native Firebase packages are `PROPOSED` (not installed). Until both
exist, the app reports "Push not available in this build" and the inbox,
counts and live updates keep working over REST and the socket.

## What is already in the code

| Piece | File |
| --- | --- |
| Adapter for `@react-native-firebase/messaging` (permission per platform, FCM token on Android and iOS, Firebase Installation ID, token refresh, foreground messages, opened-from-tray, cold start) | `src/infrastructure/push/firebaseAdapter.ts` |
| One-call installer, not imported yet | `src/infrastructure/push/firebaseBootstrap.ts` |
| Registration, rotation, sign-out removal, delivery receipts | `src/features/notifications/pushRegistration.ts` |
| Deep links from a tapped push (workspace-checked) | `src/navigation/TenantNavigator.tsx` |
| Tests | `tests/unit/notifications-v2/firebase-push.test.ts` |

## Steps for the native build

1. Create the native projects (`npx @react-native-community/cli init` output
   merged into `android/` and `ios/`), keeping `NATIVE_CONFIG.md`.
2. Install (needs owner approval: new dependencies):
   `@react-native-firebase/app`, `@react-native-firebase/messaging`, and
   optionally `@react-native-firebase/installations`.
3. Firebase console: add an Android app (package name) and an iOS app (bundle
   id). Put `google-services.json` in `android/app/` and
   `GoogleService-Info.plist` in the iOS target. Do not commit them if your
   policy treats them as secrets.
4. iOS: upload an APNs authentication key (.p8) in Firebase console → Project
   settings → Cloud Messaging. In Xcode enable **Push Notifications** and
   **Background Modes → Remote notifications**.
5. Android: create notification channels at startup: `general` (default) and
   `important` (high importance). The server sends `important` for high and
   urgent notifications. Android 13+ asks for `POST_NOTIFICATIONS`; the
   adapter handles the prompt, and the app only asks after the person taps
   "Turn on" in notification settings.
6. In `index.js`, before `AppRegistry.registerComponent`:

   ```js
   import {installFirebasePush} from './src/infrastructure/push/firebaseBootstrap';
   installFirebasePush();
   ```

7. Server: Platform Admin → Notifications → Push → Firebase Cloud Messaging.
   Paste the service account key JSON (Firebase console → Project settings →
   Service accounts → Generate new private key), save, **Check connection**,
   enable, then **Send test to my devices** with a signed-in phone.

## How delivery works

- The server sends privacy-safe messages: private items get a generic title
  and body; the data block carries ids only (`deliveryId`, `notificationId`,
  `workspaceId`, `resourceType`, `resourceId`, `eventKey`). The app fetches
  content over the authenticated API.
- Related updates collapse per item (Android `collapse_key`/`tag`, iOS
  `apns-collapse-id`); TTL follows the notification's expiry.
- "Accepted" means Firebase took the message. The app posts
  `POST /notifications/push/receipts` when a push arrives in the foreground or
  is opened; only that marks the delivery "delivered".
- Foreground pushes are not shown as system banners (the inbox already has
  them through the socket), so nothing appears twice.
- Invalid tokens (`UNREGISTERED`, `SENDER_ID_MISMATCH`, invalid registration)
  are marked expired at once; registrations unseen for 60 days expire during
  the retention run; one active token is kept per installation; at most 20
  active devices per person.
- Sign-out removes this device's registration before local data is purged.
  Signing in as someone else on the same installation revokes the previous
  account's token on the server.
