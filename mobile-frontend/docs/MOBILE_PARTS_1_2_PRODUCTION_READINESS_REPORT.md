# Mobile Parts 1 & 2 — Production Readiness, Native Architecture & Premium UX

Date: 2026-12-18. Branch: `fix/bugs-and-misc-improvements`. **Uncommitted, not pushed, not built on a
device.** Static checks and unit tests only: this Mac has no Android SDK, no full Xcode and no CocoaPods.

## Verification levels used in this report

| Level | Meaning |
| --- | --- |
| Static | TypeScript, ESLint, plist/pbxproj lint, `swiftc -parse` |
| Unit | Jest with mocked native modules |
| Emulator / simulator | not run (no Android SDK, no Xcode) |
| Physical device | not run |

---

## Part 1 — Production readiness, security and native architecture

### Existing functionality verified (in source and by unit tests, not on a device)

- **A2 Release signing**: `android/app/build.gradle` has no debug signing for `release` and fails the
  build with a clear message when `MYAPP_UPLOAD_*` / `ANDROID_KEYSTORE_*` are missing (fixed in Part 5).
- **A4 Session**: `SessionManager.restoreSession()` keeps the verified `userId`; `RefreshCoordinator`
  single-flights 401 refreshes; sign-out runs registered cleanup tasks (push unregister) before purge.
- **A5 Biometric lock**: `BiometricLock` persists the preference and unlock goes through
  `SessionManager.completeBiometricUnlock()`; it guards the local session only.
- **A6 Offline queue**: `outboxQueue` refuses writes without `accountId` + `workspaceId`, quarantines
  unattributed stored rows, and reads per account/workspace. Sync revalidates scope before replay.
- **A7 Realtime**: bounded exponential backoff with jitter, bounded auth retries with token refresh on
  `44/realtime`, event de-duplication.
- **B8 Global search**: 300 ms debounce, abort on keystroke, grouped results, filters, recent searches
  per account and workspace (no change needed).

### Confirmed bugs fixed

| # | Bug | Fix |
| --- | --- | --- |
| A4 | **Every mobile Google sign-in failed.** `@react-native-google-signin/google-signin` (free edition, all versions to 17.0) never passes a nonce to Google, so ID tokens lacked the backend's single-use nonce; the app's check (`jwtNonce != null && …`) let nonce-less tokens through to a certain 401. | New native module `AtmpGoogleIdentity` (Android Credential Manager `setNonce`, iOS GoogleSignIn 7.1 `nonce:`); coordinator requires an exact nonce match before sending; Google is hidden in builds without the module. |
| A8 | iOS native push emitted raw APNs tokens the FCM-only backend rejects. | JS never registers non-FCM tokens; Swift/Kotlin fallbacks fail closed; FCM via React Native Firebase on both platforms. |
| A9 | `pickAudioFile` failed on every device: no native module implements it. | Falls back to the installed `@react-native-documents/picker` filtered to audio, validates type, returns a URI the transcription service accepts. |
| A9 | Android attendance QR waited for an unlinked ML Kit SDK. | `QrScanHost` + `qrScanBroker` use expo-camera's barcode scanner (ML Kit / AVFoundation, owner-approved 2026-12-17). |
| A10 | Typography named IBM Plex / JetBrains Mono files that were never bundled. | System faces with explicit weights; `react-native.config.js` no longer links an empty font folder. |
| A3 | No iOS project (`.xcodeproj`, Podfile). | Restored with `expo prebuild --platform ios`; plugin now references `ios/AtmpNative` in place (prebuild had dropped the Swift sources). |
| A3/A5 | `NSFaceIDUsageDescription` missing: iOS terminates an app that asks for Face ID without it. | Added to `app.json` and the plugin. |
| A7 | No app lifecycle handling; every repeated `ready` session event tore down a healthy socket. | `suspend()` on background, `resume()` on foreground / network back, connect once per identity, `subscribeResync` + synthetic `<prefix>resynced` events so screens reload after recovery. |
| A11 | Registry advertised Slack (no connector exists) and a mobile Calendar (no screen exists); deep links and QR claims were inaccurate. | Corrected; new `Planned` status; Google sign-in and biometric lock rows added. |
| B3 | Deep-link parser accepted `http:` and route names as hosts (`http://tasks/1`). | Web links must be `https://app.atmp.io` with no port or credentials. |
| C2 | 24 ESLint errors (historical eight grew). | 0 errors. |

### New functionality

- React Native Firebase 21.14.0 (`app`, `messaging`) installed; `installFirebasePush()` runs from
  `index.js` and is a no-op without Firebase config; `app.config.js` adds the Firebase config plugins only
  when `firebase/google-services.json` / `firebase/GoogleService-Info.plist` exist; `firebase.json` sets the
  default Android channel and disables analytics collection.
- Android notification channels `general` and `important` created at startup.
- Bengali (`bn`) in the voice fallback language list (the backend already supports it).

### Native Android

- `AtmpGoogleIdentityModule.kt` + `androidx.credentials` 1.3.0, `googleid` 1.1.1 (+ ProGuard keep rule).
- Google Services Gradle plugin applied only when `app/google-services.json` exists.
- `AtmpPushModule.getToken` fails closed; channels in `MainApplication.kt`.

### Native iOS

- Generated `ios/IntellixBot.xcodeproj`, `IntellixBot/` (AppDelegate.mm with the APNs hook, Info.plist,
  entitlements), `Podfile` (static frameworks), `.xcode.env`.
- `AtmpGoogleIdentity.swift`; `AtmpPush.getToken` no longer returns APNs tokens.
- All Swift files pass `swiftc -parse`; `project.pbxproj` and `Info.plist` pass `plutil -lint`.

### Shared backend changes

None. The fixes use existing contracts (`/auth/google/native/start`, `/auth/google/native`, push
registration, voice transcription, attachments).

---

## Part 2 — Premium native UI/UX

### Existing functionality verified

- Five-tab shell (Home, Tasks, Approvals, Projects, More; DEC-336) with capability-gated tabs.
- More hub grouped by capability, never by role, with search (B4 core).
- Global search (B8) and notification center (B9) already meet the brief's functional requirements.

### New functionality

- **B7 Universal Quick Create**: Create (+) button in the shared root header, shown only when at least
  one action is permitted; sheet lists Task (with AI and voice inside the New task form), Project, Idea,
  Leave request, Expense claim, Material request and Invite people, each gated by its capability
  (permission + enabled module + member module access + workspace type). Each opens the existing form;
  Ideas and Projects gained the same `compose` route parameter Tasks already had.
- **B4 Recent destinations** in More, per account and workspace, resolved against what the person can see
  now (a revoked destination disappears).

### Not done in Part 2 (honest scope)

B1/B2 design-system unification, B5 dashboard redesign, B6 switcher enrichment, B9 notification grouping
changes, B10–B12 form/accessibility/loading sweeps were not changed in this pass; existing Graphite 3.0
components remain in use. These need a device or simulator to judge and are the next pass.

---

## Test and build results

| Check | Before | After |
| --- | --- | --- |
| TypeScript (`tsc --noEmit`) | 0 errors | 0 errors |
| ESLint errors | 24 | 0 |
| Jest suites | 95 passed, 12 skipped | 99 passed, 12 skipped, 0 failed |
| Jest tests | 1,419 passed, 72 skipped | 1,458 passed, 72 skipped, 0 failed |
| Permission drift / OpenAPI drift | OK | OK (368 keys) |
| `swiftc -parse` on `ios/AtmpNative/*.swift` | — | OK |
| `plutil -lint` (pbxproj, Info.plist) | no project | OK |
| Gradle debug/release, AAB | not run | not run (no Android SDK) |
| `pod install`, Xcode build | not possible (no project) | not run (no CocoaPods / Xcode) |
| Emulator, simulator, physical device | not run | not run |

New tests: 25 in `mobile-production-readiness.test.ts` (QR broker/adapter, audio picker, Bengali, FCM-only
tokens, Firebase bootstrap with and without config, deep-link refusals, realtime suspend/resume/resync,
registry honesty, fonts, native wiring), 7 in `more-hub/quick-create-and-recents.test.ts`, 3 render tests in
`more-hub/quick-create-render.test.tsx`, 2 Google nonce tests added to `part5-mobile-auth-security.test.ts`.

## Android / iOS feature availability

| Feature | Android | iOS | Notes |
| --- | --- | --- | --- |
| Phone OTP, email OTP, password | Implemented | Implemented | WhatsApp OTP provider docs still `BLOCKED` per AGENTS.md §1.4 |
| Google sign-in | Partial | Partial | Code done; needs OAuth client ids / SHA-1 / iOS URL scheme |
| Secure token storage | Implemented | Implemented | Keychain / Keystore |
| Biometric lock | Implemented | Implemented | Face ID text added |
| Offline queue | Implemented | Implemented | Per account + workspace |
| Realtime | Implemented | Implemented | Suspend/resume/resync added |
| Push (FCM) | Partial | Partial | Needs Firebase files + APNs key |
| Attendance QR | Implemented | Implemented | expo-camera scanner |
| Camera selfie, GPS, background location | Implemented | Implemented | Native modules; device unverified |
| Voice recording, transcription | Implemented | Implemented | Bengali added |
| Audio / document picking | Implemented | Implemented | Document picker |
| Deep links (atmp://) | Implemented | Implemented | |
| Deep links (https) | Partial | Partial | No verified domain yet |
| Calendar | Planned | Planned | Web only today |
| Slack | Unsupported | Unsupported | Not in the integrations catalog |

## Remaining blockers and required prerequisites

1. **Device builds**: Android SDK + emulator/device; Xcode 16 + CocoaPods + Apple team. Then
   `cd ios && pod install`, `npx expo run:ios`, `cd android && ./gradlew assembleDebug`,
   `assembleRelease` / `bundleRelease` with `MYAPP_UPLOAD_*`.
2. **Firebase**: `google-services.json`, `GoogleService-Info.plist`, APNs .p8 key, FCM service account in
   Platform Admin.
3. **Google OAuth**: iOS client id + reversed URL scheme (`iosUrlScheme` plugin option), Android client
   with SHA-1 for debug and release keys, matching backend env.
4. **App Links / Universal Links**: owner to choose the https domain and host
   `assetlinks.json` / `apple-app-site-association`.
5. **Live integration suites (12 skipped)**: need `MOBILE_API_URL`, `MOBILE_QA_PHONE`, `MOBILE_QA_OTP`
   (`MOBILE_QA_ALLOW_REMOTE=1` for a non-local backend); see `tests/integration/README.md`.
6. **App icon**: `app.json` defines no `icon`, so the iOS project has Expo's default placeholder
   (`ios/IntellixBot/Images.xcassets/AppIcon.appiconset`); the Android launcher icons are also template
   assets. A licensed 1024×1024 brand icon is needed (then set `expo.icon` and re-run prebuild).
7. Store readiness is **not** claimed: no signed build, no device QA, no store listing assets.

## Modified files (this pass)

New: `app.config.js`, `firebase.json`, `src/infrastructure/auth/googleIdentity.ts`,
`src/infrastructure/camera/qrScanBroker.ts`, `src/infrastructure/camera/QrScanHost.tsx`,
`src/features/workspaces/quickCreate.ts`, `src/features/workspaces/screens/QuickCreateSheet.tsx`,
`android/.../nativeplugins/AtmpGoogleIdentityModule.kt`, `ios/AtmpNative/AtmpGoogleIdentity.swift`,
`ios/IntellixBot.xcodeproj/`, `ios/IntellixBot/`, `ios/Podfile`, `ios/Podfile.properties.json`,
`ios/.xcode.env`, `ios/.gitignore`, `docs/MOBILE_PARTS_1_2_PRODUCTION_READINESS_REPORT.md`,
`tests/unit/mobile-production-readiness.test.ts`, `tests/unit/more-hub/quick-create-and-recents.test.ts`,
`tests/unit/more-hub/quick-create-render.test.tsx`.

Changed: `index.js`, `app.json`, `package.json`, `package-lock.json`, `.gitignore`, `react-native.config.js`,
`plugins/withAtmpNative.js`, `android/build.gradle`, `android/app/build.gradle`,
`android/app/proguard-rules.pro`, `android/.../MainApplication.kt`, `AtmpNativePackage.kt`,
`AtmpPushModule.kt`, `ios/AtmpNative/AtmpNativeBridge.m`, `ios/AtmpNative/AtmpPlatformModules.swift`,
`ios/NATIVE_CONFIG.md`, `assets/fonts/FONTS.md`, `docs/NOTIFICATIONS_PUSH_SETUP.md`,
`src/app/App.tsx`, `src/access/featureParityRegistry.ts`, `src/design/typography.ts`,
`src/features/auth/coordinator.ts`, `src/features/ai/voice/voiceCapabilities.ts`,
`src/features/ideas/screens/IdeasHomeScreen.tsx`, `src/features/projects/screens/ProjectsHomeScreen.tsx`,
`src/features/workspaces/moreHub.ts`, `src/features/workspaces/screens/MoreHubScreen.tsx`,
`src/features/workspaces/screens/WorkspaceHeaderTitle.tsx`, `src/infrastructure/audio/audioRecorder.ts`,
`src/infrastructure/camera/attendanceCaptureAdapter.ts`, `src/infrastructure/deep-linking/deepLinkParser.ts`,
`src/infrastructure/files/filePicker.ts`, `src/infrastructure/push/pushAdapter.ts`,
`src/infrastructure/push/firebaseBootstrap.ts`, `src/infrastructure/realtime/realtimeClient.ts`,
`src/infrastructure/realtime/useRealtimeEvents.ts`, `src/navigation/TenantNavigator.tsx`,
`src/navigation/types.ts`; lint-only: `ActivityFeedScreen.tsx`, `TaskDetailScreen.tsx`, `BiometricLock.ts`;
tests: `auth-coordinator.test.ts`, `part5-mobile-auth-security.test.ts`,
`native-platform-readiness.test.ts`, `location/tracking-engine.test.ts`, `part9/attendance-security.test.ts`.
