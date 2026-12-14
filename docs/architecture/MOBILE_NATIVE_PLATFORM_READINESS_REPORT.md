# Mobile Native Platform Readiness & Feature Parity Report (`DEC-369`)

Date: 2026-12-14  
Branch: `fix/bugs-and-misc-improvements`  
Status: `IMPLEMENTED` (Native Kotlin/Swift source, Expo config plugin & TS bridges implemented; physical-device & native binary builds pending SDK/CocoaPods/hardware environment)

---

## 1. Native Architecture Inspection

- **Framework & Toolchain**: React Native `0.76.5`, Expo `~52.0.0`, React `18.3.1`, TypeScript `5.0.4`, `@react-navigation/*` v7, `react-native-keychain`, `@react-native-community/netinfo`, `@react-native-documents/picker`, `@react-native-google-signin/google-signin`, `react-native-haptic-feedback`.
- **Android Native Project (`mobile-frontend/android/`)**: Gradle build (`minSdkVersion 24`, `targetSdkVersion 34`, `compileSdkVersion 35`, `kotlinVersion 1.9.25`). Previously lacked custom native packages, camera/mic/location/notification runtime permissions, `FileProvider`, and `atmp://` / `https://app.atmp.io` deep-link filters.
- **iOS Project (`mobile-frontend/ios/`)**: Contains `NATIVE_CONFIG.md` and now `ios/AtmpNative/` pure-Swift OS modules + Objective-C bridge, integrated automatically on `expo prebuild` via `./plugins/withAtmpNative.js` and `app.json`.
- **Web Preview (`mobile-frontend/vite.web.config.ts`)**: Preserved completely (`react-native-web` + `web-preview/shims/*`); builds cleanly with Vite (`✓ 2604 modules transformed`).

---

## 2. Native Capabilities Implemented & Hardened

| Capability | Android Implementation (`android/.../nativeplugins/`) | iOS Implementation (`ios/AtmpNative/`) | TS Bridge & Failure Handling |
|---|---|---|---|
| **Voice Recording** | `AtmpAudioRecorderModule.kt` (`MediaRecorder` AAC/M4A in `cacheDir/atmp-audio/`, runtime `RECORD_AUDIO`) | `AtmpAudioModules.swift` (`AtmpAudioRecorder` via `AVAudioRecorder` + `AVAudioSession`) | `audioRecorder.ts` (`getNativeModule` + `classifyNativeError`) + `VoiceCaptureBar.tsx` + `CommentsTab.tsx` |
| **Audio Playback** | `AtmpAudioPlayerModule.kt` (`MediaPlayer` with Bearer auth header + progress events) | `AtmpAudioModules.swift` (`AtmpAudioPlayer` via `AVURLAsset` HTTPHeaderFields + `AVPlayer`) | `audioPlayer.ts` + `subscribeNativeEvent` |
| **Live Audio Transcription** | `AtmpSpeechRecognizerModule.kt` (`android.speech.SpeechRecognizer` on main Looper) | `AtmpAudioModules.swift` (`AtmpSpeechRecognizer` via `SFSpeechRecognizer` + `AVAudioEngine`) | `speechRecognizer.ts` + `VoiceCaptureBar.tsx` + `CommentsTab.tsx` |
| **Camera Attendance Selfies** | `AtmpCameraActivity.kt` + `AtmpCameraModule.kt` (strictly Camera2 `LENS_FACING_FRONT`; **zero gallery fallback**) | `AtmpMediaAndLocationModules.swift` (`AtmpCamera` `UIImagePickerController` `.camera, .front`) | `attendanceCaptureAdapter.ts` (`UNSUPPORTED_DEVICE`/`OPERATION_CANCELED` -> `unavailable`; `PERMISSION_DENIED*` -> `denied`) + `attendancePermissions.ts` |
| **QR Scanning** | `AtmpQrScannerModule.kt` (verifies `CAMERA` + reflects on ML Kit; fails closed `MISSING_PROPOSED_SDK` when unlinked) | `AtmpMediaAndLocationModules.swift` (`AtmpQrScanner` pure `AVCaptureSession` + `AVCaptureMetadataOutput`) | `attendanceCaptureAdapter.ts` + `TodayAttendanceCard.tsx` |
| **Foreground GPS & Spoof Detection** | `AtmpLocationModule.kt` (`LocationManager` fresh single fix `maximumAgeMs=0`, `isMock`/`isFromMockProvider`, fine vs coarse) | `AtmpMediaAndLocationModules.swift` (`AtmpLocation` `CLLocationManager`, `isSimulatedBySoftware`, `reducedAccuracy`) | `locationAdapter.ts` |
| **Authorized Background Location** | `AtmpLocationService.kt` (`FOREGROUND_SERVICE_LOCATION` ongoing notification, requires `disclosureAccepted && trackingAuthorized` + `ACCESS_BACKGROUND_LOCATION`) | `AtmpLocation` (`allowsBackgroundLocationUpdates = true`, `showsBackgroundLocationIndicator = true`, requires `.authorizedAlways` + consent & policy) | `locationAdapter.ts` + `trackingEngine.ts` + `useLocationTracking.ts` + `MyTrackingScreen.tsx` |
| **Push Notifications** | `AtmpPushModule.kt` (Android 13+ `POST_NOTIFICATIONS` permission check/prompt; fails closed `MISSING_PROPOSED_SDK` without FCM SDK) | `AtmpPlatformModules.swift` (`AtmpPush` `UNUserNotificationCenter` + `AtmpApnsTokenReceived` observer) + `withAtmpNative.js` (`withAppDelegate` APNs forwarding) | `pushAdapter.ts` + `pushRegistration.ts` |
| **File Selection & Uploads** | `AtmpDocumentPickerModule.kt` (`ACTION_OPEN_DOCUMENT` + stream copy into `cacheDir/atmp-picked/`) | `AtmpPlatformModules.swift` (`AtmpDocumentPicker` `UIDocumentPickerViewController` copy) | `filePicker.ts` (maps `OPERATION_CANCELED` -> `null`, normalizes failures) |
| **Document Viewing** | `AtmpDocumentViewerModule.kt` (`HttpURLConnection` Bearer download + `FileProvider` `ACTION_VIEW`) | `AtmpPlatformModules.swift` (`AtmpDocumentViewer` `URLSession` Bearer + `QLPreviewController`) | `documentViewer.ts` + `FilesTab.tsx` + `ReportDetailScreen.tsx` |
| **Secure Local Storage** | Android Keystore via `react-native-keychain` | Apple Keychain via `react-native-keychain` | `CredentialVault.ts` (`getVaultSecurityStatus()`; zero AsyncStorage fallback) |
| **Network Connectivity & Offline** | `@react-native-community/netinfo` + `connectivityState.ts` + `outboxQueue.ts` + `syncEngine.ts` + `useConnectivity.ts` + `useLocationTracking.ts` | Same | Rejects captive portals (`isInternetReachable === false`) & cross-workspace queue items |
| **Deep Links & Universal Links** | `AndroidManifest.xml` (`atmp://`, `com.intellixbot.mobile://`, `https://app.atmp.io` `autoVerify`) | `app.json` + `plugins/withAtmpNative.js` (`CFBundleURLTypes`, `applinks:app.atmp.io`) | `deepLinkParser.ts` + `TenantNavigator.tsx` alerts on invalid/foreign links |
| **Screen Privacy** | `AtmpScreenPrivacyModule.kt` (`WindowManager.LayoutParams.FLAG_SECURE`) | `AtmpScreenPrivacy` blur overlay on `willResignActive` | `screenPrivacy.ts` |

---

## 3. External Native Dependencies Marked `PROPOSED`

No unapproved external npm or native SDK dependencies were installed (`AGENTS.md` §3):

1. **Android Embedded QR Camera Decoding** (`MISSING_PROPOSED_SDK` on Android until approved & linked):
   - **`PROPOSED`**: `com.google.mlkit:barcode-scanning` + `androidx.camera:camera-camera2` / `camera-lifecycle` / `camera-view` in `android/app/build.gradle`.
   - Current behavior on Android: `AtmpQrScannerModule.kt` verifies `CAMERA` permission + hardware and fails closed cleanly so users use the signed kiosk manual code or supervisor workflow rather than fake scans.
2. **Firebase Cloud Messaging (FCM) / APNs Token Provider** (`MISSING_PROPOSED_SDK` until Firebase project credentials are provisioned):
   - **`PROPOSED`**: `@react-native-firebase/app`, `@react-native-firebase/messaging`, `@react-native-firebase/installations`, plus `google-services.json` (Android) and `GoogleService-Info.plist` (iOS).
   - Current behavior: OS notification permissions work natively (`POST_NOTIFICATIONS` / `UNUserNotificationCenter`); push registration falls back cleanly to live WebSocket & In-App Inbox notifications.
3. **Interactive Native Map Rendering**:
   - **`PROPOSED`**: `react-native-maps` (`DEC-192` / `NATIVE_CONFIG.md`), not yet approved for mobile binary linking.

---

## 4. Web & Mobile Feature Parity Registry

Defined authoritatively in [`mobile-frontend/src/access/featureParityRegistry.ts`](../../mobile-frontend/src/access/featureParityRegistry.ts) (`FEATURE_PARITY_REGISTRY`, `resolveFeatureParity`, `getWebHandoffUrl`), classifying all workflows into:
- **`Supported`**: Tasks & Checklists, Calendar, Projects & Milestones (+ membership request), Personal Billing, Personal Analytics (`/me/analytics`), Personal Dashboards, Team/Department Analytics (`analytics.read`), Attendance Check-In/Out, Team/Field Attendance Operations, Leave & Approvals, My Location Tracking, Approvals Inbox, Ideas Pipeline, AI Assistant & Live Dictation, Reports Viewer & CSV/Document Open, My Workplace Self-Service, HRMS Manager/Employee Hubs, and 11 pure-OS Native Hardware capabilities.
- **`Partially supported`**: Task Templates (Web builder), Organizational Billing (read-only mobile summary + Web handoff for checkout/wallet/invoices), Kiosk QR Scanning (iOS `AVFoundation` ready; Android pending `PROPOSED` ML Kit), Push Notifications (OS permission + APNs ready; FCM pending `PROPOSED` Firebase SDK).
- **`Web-only by design`** *(with explicit `webRoute` & `webHandoffNote`)*: Archive & Trash Bulk Purge, Attendance Geofence/Hardware Settings, Location Intelligence Rules/Places/Fleet Exports, Automation Studio Rule Builder, HRMS Payroll Runs/Recruitment/Performance/Settings, Team Access & Role Matrix Editor, Integrations & WhatsApp Assistant Setup, Client Portal Management.
- **Dynamic Runtime States**: `resolveFeatureParity()` resolves `'Unavailable by plan'` when `!avail.available` due to plan/subscription reason codes, `'Disabled by permission'` when `evaluateCapability() === 'denied'`, and `'Pending native implementation'` when runtime native module flags are false.

---

## 5. Verification & Explicit Hardware / Build Environment Limits

### Automated Verification Executed (Post-Final Edit)
- **Swift Native Syntax Check**: `/Library/Developer/CommandLineTools/usr/bin/swiftc -parse ios/AtmpNative/*.swift` -> **exit 0** (all Swift module files parsed without syntax errors; Xcode framework linking still requires prebuild + Xcode).
- **Expo Plugin JS Check**: `node -c plugins/withAtmpNative.js` -> **exit 0**.
- **Mobile TypeScript**: `NODE_OPTIONS="--max-old-space-size=1536" npm run typecheck` -> **0 errors**.
- **Mobile Permissions Sync**: `npm run check:permissions-drift` (`node ./scripts/sync-permissions.js --check`) -> **OK: 320 permission keys match the backend registry**.
- **Mobile ESLint**: `NODE_OPTIONS="--max-old-space-size=1536" npx eslint --quiet` across all 12 files modified in the hardening pass -> **0 errors**.
- **Mobile Unit Suite**: `NODE_OPTIONS="--max-old-space-size=1536" npx jest tests/unit --maxWorkers=2` -> **88/88 suites, 1,361/1,361 PASS** (`0` failed, `0` skipped), including 10 tests in `tests/unit/native-platform-readiness.test.ts`.
- **Web Preview Bundle**: `NODE_OPTIONS="--max-old-space-size=1536" npx vite build --config vite.web.config.ts` -> **✓ 2604 modules transformed, exit 0** (`3.77s`).

### Build & Physical-Device Limitations on This Host (Reported Explicitly)
- Host environment check confirmed: `/Library/Developer/CommandLineTools/usr/bin/swiftc`, `/usr/bin/xcodebuild`, `/Users/muzammil/.local/bin/eas`, and `/usr/bin/java` are present, but **`kotlinc` is not installed**, **`pod` (CocoaPods) is NOT installed**, **`~/Library/Android/sdk` is NOT installed**, **`ios/` has no generated `.xcodeproj` until `npx expo prebuild` runs on a provisioned iOS build host**, and **no physical iOS or Android devices are connected**.
- Consequently, Android Kotlin compilation, Gradle APK/AAB builds, Xcode/CocoaPods IPA archive builds, and physical hardware tests (live front-camera hardware shutter, physical GPS/mock-location toggle, real Android foreground service notification under backgrounding, live OS `SpeechRecognizer`/`SFSpeechRecognizer`, APNs push receipt, and real URL scheme/Universal Link OS dispatch) **were not executed on device** and must be verified on EAS / Android Studio / Xcode with physical devices.
