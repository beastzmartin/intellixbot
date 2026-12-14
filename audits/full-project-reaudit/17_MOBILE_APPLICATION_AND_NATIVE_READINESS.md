# 17 — Mobile Application and Native Readiness

> **Audit Scope**: React Native (`mobile-frontend/`) architecture (`428` source files, `88` `*Screen*.tsx` + `6` root screens, `15` Kotlin native files, `3` Swift native files), secure credential storage, offline queues & sync engine, push notifications, QR scanner, background GPS, Expo config plugin, static checks, and real-device build readiness (`§26`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-036`, `PHX-038`.

---

## 1. Automated Verification Results (Observed Directly)

| Check | Command | Result | Exact Details |
|---|---|---|---|
| **Mobile TypeScript** | `npm run typecheck` | **PASS** | `0` TypeScript errors |
| **Permission Key Drift** | `npm run check:permissions-drift` | **PASS** | `320` permission keys synchronized cleanly |
| **OpenAPI Drift** | `npm run check:api-drift` | **PASS** | Mobile generated API types match OpenAPI spec |
| **iOS Swift Parse** | `swiftc -parse ios/AtmpNative/*.swift` | **PASS** | All `3` Swift native files parse cleanly |
| **Expo Plugin Syntax** | `node -c plugins/withAtmpNative.js` | **PASS** | Valid Node syntax |
| **Mobile Jest Suite** | `npm test` | **PASS (WITH SKIPS)** | **`90` suites passed (`1,383` tests), `12` suites skipped (`72` tests)** out of `102` suites (`1,455` total tests) |
| **Mobile ESLint** | `npx eslint src tests` | **FAIL** | **`890` problems (`2` errors, `888` warnings)** — `import/order` errors in `AttendanceHomeScreen.tsx:66` & `attendance-security.test.ts:4` |
| **Native Device / Binary Build** | Physical APK/IPA / Device Run | **NOT VERIFIED** | Zero Android APK/AAB or iOS IPA builds or physical device test runs verified |

---

## 2. Capability-by-Capability Native Readiness Matrix

Using the strict classification required by `§26`:

| Capability | Source Files Inspected | Actual State | Blocking Evidence |
|---|---|---|---|
| **Secure Token Storage** | `CredentialVault.ts:1-100` | **Implemented in source — Device unverified** | Uses hardware/secure storage abstraction in TS; native keystore fallback/persistence untested on device |
| **Authentication & Workspace Switch** | `TenantNavigator.tsx:1-100`, `syncEngine.ts` | **Implemented in source — Device unverified** | Jest unit suites pass; live device cold-start/background restore unverified |
| **Push Notifications (Android FCM)** | `AtmpPushModule.kt:64-81`, `pushAdapter.ts:1-153`, `pushRegistration.ts:1-150` | **BLOCKED BY DEPENDENCY / INCOMPLETE** | `AtmpPushModule.kt` lacks Firebase Messaging (`PROPOSED` SDK under `AGENTS.md`); tokens/events not delivered natively |
| **Push Notifications (iOS APNs vs Backend)** | `AtmpPlatformModules.swift:222-230`, `push-transport.service.ts:257-265` | **BROKEN PROTOCOL MISMATCH** | Swift emits raw `'APNS'` device token, whereas backend rejects non-FCM (`APNS_DIRECT_NOT_SUPPORTED`) |
| **QR Attendance Scanner (Android)** | `AtmpQrScannerModule.kt:46-55` | **BLOCKED BY DEPENDENCY / INCOMPLETE** | CameraX / ML Kit barcode dependencies missing (`PROPOSED` under `AGENTS.md`) |
| **Background Location & GPS** | `AtmpLocationService.kt:1-100`, `AndroidManifest.xml:1-70`, `withAtmpNative.js:1-203` | **Implemented in source — Device unverified** | Manifest + Android foreground service present, `swiftc`/`node -c` pass; real OS background/battery-kill behavior unverified |
| **Offline Sync Engine & Replay** | `syncEngine.ts:1-200`, `locationOfflineService.ts:1-56` | **Implemented in source — Device unverified** | Offline unit suites pass in mocked runtime; encrypted DB persistence/conflict replay on real radio drop unverified |
| **Voice Recording / Camera / PDF / File Picker** | Feature screens & `native-platform-readiness.test.ts` | **Implemented in source — Device unverified** | Contract/unit tests run in Node/Jest mocks only (`0` native runtime checks) |

---

## 3. Detailed Mobile Findings

### PHX-036 — Mobile native release blockers: Android FCM & QR ML Kit missing (`PROPOSED`), iOS `'APNS'` token rejected by backend, zero device builds
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Mobile Native Plugins & Push Transport (`mobile-frontend` + `backend`)
- **Affected platform**: Mobile (Android & iOS) + Backend Push Transport
- **Exact file path**: `mobile-frontend/android/.../AtmpPushModule.kt`, `mobile-frontend/android/.../AtmpQrScannerModule.kt`, `mobile-frontend/ios/AtmpNative/AtmpPlatformModules.swift`, `backend/src/modules/notifications/push-transport.service.ts`
- **Exact line numbers**: `AtmpPushModule.kt:64-81`; `AtmpQrScannerModule.kt:46-55`; `AtmpPlatformModules.swift:222-230`; `push-transport.service.ts:257-265`
- **Relevant function or component**: Native bridge modules (`AtmpPushModule`, `AtmpQrScannerModule`, `AtmpPlatformModules`) & backend `PushTransportService`
- **Root cause**:
  1. Native Android FCM push and CameraX/ML Kit QR scanner implementations remain unlinked / stubbed pending owner dependency approval (`AGENTS.md` §3 `PROPOSED` rule).
  2. Native iOS module (`AtmpPlatformModules.swift:222-230`) obtains and emits a raw Apple `'APNS'` device token, whereas `backend/src/modules/notifications/push-transport.service.ts:257-265` exclusively supports FCM tokens and rejects direct APNs tokens with `APNS_DIRECT_NOT_SUPPORTED`.
  3. No physical iOS `.ipa` or Android `.apk`/`.aab` build or E2E device test has been executed to verify background GPS, camera/mic permissions, or encrypted storage.
- **Current behavior**: Shipping the mobile codebase as-is yields non-functional Android push notifications, non-functional Android QR attendance scanning, silently rejected iOS push registrations (`APNS_DIRECT_NOT_SUPPORTED`), and unverified native hardware permissions.
- **Expected behavior**: Obtain explicit owner approval for native SDKs (Firebase Messaging on Android+iOS, or dual APNs HTTP/2 transport on backend; CameraX + ML Kit / VisionCamera), align iOS/backend push token transport end-to-end, and execute physical Android & iOS QA test passes before App Store / Play Store release.
- **Affected roles**: Field Workers, Employees receiving mobile task/approval pushes, Staff using QR punch clock-in.
- **Required conditions**: Any real native Android or iOS installation (as opposed to Jest Node mocks or Expo/Web browser previews).
- **Business impact**: Core mobile differentiators (push reminders/approvals, QR punch clock-in, verified field location tracking) will fail or drop notifications on production phones.
- **Security impact**: Unverified native secure storage and permission denial edge cases on real OS versions; failed push alert delivery for critical security/approval notices.
- **Founder explanation**: Three pieces keep the mobile app from being ready for the App Store / Google Play: (1) Android Push and QR scanning still need final library approvals added to the native app, (2) the iPhone code sends Apple push tokens that our backend currently rejects because the backend only speaks Google Firebase FCM, and (3) no real Android or iPhone binary build has been tested on actual phones yet.
- **Safe local verification procedure**: Inspect `AtmpPushModule.kt:64-81`, `AtmpQrScannerModule.kt:46-55`, `AtmpPlatformModules.swift:222-230`, and `push-transport.service.ts:257-265`; verify `native-platform-readiness.test.ts` runs against JS mocks rather than Gradle/Xcode native compilation.
- **Recommended fix**:
  1. Obtain owner approval under `AGENTS.md` §3 for Firebase Messaging (`@react-native-firebase/messaging` or official FCM native SDKs) + ML Kit/CameraX.
  2. Unify iOS token exchange (either Firebase iOS Messaging generating an FCM token on iOS OR implement Apple APNs HTTP/2 provider support inside `PushTransportService`).
  3. Add CI native Android (`./gradlew assembleDebug`) & iOS (`xcodebuild` / EAS) build validation plus physical device smoke suite covering GPS background survival, offline sync recovery, QR scan, push receipt, and mic/camera denial flows.
- **Regression tests required**: Physical device smoke checklist + backend integration test accepting valid push tokens matching mobile's emitted token provider.
- **Dependencies**: Requires Founder/Owner decision on third-party native SDK approval (`AGENTS.md` §3) and APNs vs FCM architecture (Report `26`).
- **Previously reported**: Yes (Mobile native capability blockers — historical audit).
- **Current verification status**: `NOT FIXED` (scaffolding improved in Kotlin/Swift, blockers & iOS/backend mismatch remain).

---

### PHX-038 (Mobile Scope) — Fake Slack advertisement in `featureParityRegistry.ts`, ESLint failure (`2` errors), `12` skipped suites
- **File & Lines**: `mobile-frontend/src/features/parity/featureParityRegistry.ts:331-335` (verified path `featureParityRegistry.ts:331-335`), `mobile-frontend/src/features/attendance/screens/AttendanceHomeScreen.tsx:66`, `mobile-frontend/tests/unit/part9/attendance-security.test.ts:4`
- **Details**:
  1. `featureParityRegistry.ts:331-335` lists Slack integration despite Slack being absent from `backend/src/modules/integrations-hub/catalog.ts`.
  2. `npx eslint src tests` fails (`890` problems: `2` `import/order` errors + `888` warnings).
  3. `npm test` skips `12` out of `102` suites (`72` skipped tests out of `1,455`).

---

## 4. Verification Status Summary
- Static TS (`0` errors), Permission drift (`320` keys OK), OpenAPI drift (OK), Swift syntax (`swiftc -parse`), and Expo plugin syntax (`node -c`) all **PASS**.
- ESLint **FAILS** (`2` errors, `888` warnings), Jest **skips `12` suites (`72` tests)**, and **zero native device binaries or hardware QA tests** have run. Mobile is **NOT release-ready for App Store / Play Store distribution** until `PHX-036` is resolved.
