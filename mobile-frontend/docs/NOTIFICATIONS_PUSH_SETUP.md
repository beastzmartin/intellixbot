# Push notifications setup (Firebase Cloud Messaging)

Status (2026-12-18): server side, app logic and native wiring are done.
`@react-native-firebase/app` and `@react-native-firebase/messaging` 21.14.0 are installed, `index.js`
calls `installFirebasePush()`, both native projects exist, and Android creates the `general` and
`important` channels at startup. **Push stays off until the Firebase config files are supplied** (steps
below); until then the app reports "Push not available in this build" and the inbox, counts and live
updates keep working over REST and the socket. The app never registers a raw APNs token (the backend
accepts FCM tokens only; on iOS Firebase turns APNs into an FCM token).

## What is already in the code

| Piece | File |
| --- | --- |
| Adapter for `@react-native-firebase/messaging` (permission per platform, FCM token on Android and iOS, Firebase Installation ID, token refresh, foreground messages, opened-from-tray, cold start) | `src/infrastructure/push/firebaseAdapter.ts` |
| One-call installer, called from `index.js`; no-op without Firebase config | `src/infrastructure/push/firebaseBootstrap.ts` |
| Registration, rotation, sign-out removal, delivery receipts | `src/features/notifications/pushRegistration.ts` |
| Deep links from a tapped push (workspace-checked) | `src/navigation/TenantNavigator.tsx` |
| Tests | `tests/unit/notifications-v2/firebase-push.test.ts` |

## Steps to turn push on

1. Firebase console: add an Android app (`com.intellixbot.mobile`) and an iOS app
   (`com.intellixbot.mobile`). Download `google-services.json` and `GoogleService-Info.plist`.
2. Put both files in `mobile-frontend/firebase/` (git-ignored). `app.config.js` then adds the React
   Native Firebase config plugins and `googleServicesFile` for each platform. Also copy
   `google-services.json` to `android/app/` (the committed Android project applies the Google Services
   Gradle plugin only when that file exists).
3. iOS: upload an APNs authentication key (.p8) in Firebase console → Project settings → Cloud
   Messaging. Run `npx expo prebuild --platform ios` (never `--clean`) so the Firebase plugin adds the
   plist and `[FIRApp configure]`, then `cd ios && pod install`. The App ID needs the Push Notifications
   capability (already in `IntellixBot.entitlements`).
4. Android 13+ asks for `POST_NOTIFICATIONS` only after the person taps "Turn on" in notification
   settings (the adapter handles the prompt). The default channel is set in `firebase.json`.
5. Server: Platform Admin → Notifications → Push → Firebase Cloud Messaging. Paste the service account
   key JSON (Firebase console → Project settings → Service accounts → Generate new private key), save,
   **Check connection**, enable, then **Send test to my devices** with a signed-in phone.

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
