# Phase 05 · Part 04 — 04: Native & Device Verification Matrix (`PHX-036`)

**Strict Evidence Rule:** Mocked React Native bridge tests, syntax checks, and Vite web bundles do NOT constitute physical device verification. Missing SDKs, Xcode/CocoaPods projects, or physical hardware remain explicitly `BLOCKED`.

---

## 1. Evidence Level Breakdown (Attendance-Facing Capabilities)

| Component | Level 1 (Source Inspection) | Level 2 (Unit / Mocked Bridge) | Level 3 (Native Compilation) | Level 4 (Simulator / Emulator) | Level 5 (Physical Hardware) | Blockers & Limits |
|---|---|---|---|---|---|---|
| **Offline Persistence & Sync** (`outboxQueue.ts`, `syncEngine.ts`, `attendanceOfflineService.ts`, `useTodayAttendance.ts`, `SessionManager.ts`) | **PASS** — Atomic write-before-commit, UUIDv4 keys, workspace/account binding, `auth_required` pause/resume | **PASS** (`phx036-offline-sync.test.ts`: `6` specs covering `OFF-01..12` w/ mocked `AsyncStorage` & `jest.isolateModules`) | N/A (TS bundle + Vite web bundle built cleanly; APK/IPA **BLOCKED**) | **BLOCKED** (no Android emulator or Xcode Simulator runtime) | **BLOCKED** (no physical Android/iOS device attached) | Physical app-kill + background network wake unverified on real OS |
| **Android QR Scanner** (`AtmpQrScannerModule.kt`) | **PASS** — Non-prompting `getCapabilityStatus`, single-flight lock, fails closed `MISSING_PROPOSED_SDK` | **PASS** (`phx036-qr-and-permissions.test.tsx`: `QR-01..02`, mocked bridge) | **BLOCKED** (`ANDROID_HOME=unset`, no `~/Library/Android/sdk`, no `kotlinc`) | **BLOCKED** (no Android AVD / `adb`) | **BLOCKED** (no physical Android device & `com.google.mlkit:barcode-scanning` / `androidx.camera` remain `PROPOSED`) | Requires Founder `PROPOSED` SDK decision + Android SDK CI/runner |
| **iOS QR Scanner** (`AtmpMediaAndLocationModules.swift`, `AtmpNativeBridge.m`) | **PASS** — Real `AVFoundation` `AVCaptureMetadataOutput`, `scanInProgress`, `viewDidDisappear` teardown | **PASS** (`phx036-qr-and-permissions.test.tsx`: mocked `AtmpQrScanner` available, cancel, tap lock, bridge rejection) | **PARTIAL / BLOCKED** (`swiftc -parse` PASS `exit 0`; `xcodebuild`/`.ipa` **BLOCKED** — `CommandLineTools` active developer dir, missing `pod` and `ios/*.xcodeproj`) | **BLOCKED** (no Xcode IDE / iOS Simulator runtime) | **BLOCKED** (no physical iPhone / Apple signing) | Requires Expo prebuild + macOS w/ full Xcode + CocoaPods + physical iPhone |
| **Camera Permission & Settings Recovery** (`AtmpCameraModule.kt`, Swift `AtmpCamera`, `attendancePermissions.ts`) | **PASS** — Non-prompting `checkPermissionStatus`, denial banners, Settings recovery (`AppState` `'active'`) | **PASS** (`phx036-qr-and-permissions.test.tsx`: `QR-03`, `QR-04`, `QR-12`) | `swiftc -parse` PASS; APK/IPA **BLOCKED** | **BLOCKED** | **BLOCKED** | Live OS Settings toggle & hardware Camera2/AVFoundation capture unverified on device |
| **Location Permission & Precision** (`AtmpLocationModule.kt`, Swift `AtmpLocation`, `locationAdapter.ts`) | **PASS** — Non-prompting check, `"approximate"` vs fine distinction, mandatory GPS policy preservation | **PASS** (`phx036-qr-and-permissions.test.tsx`: `QR-10`, `QR-11`, `QR-12`) | `swiftc -parse` PASS; APK/IPA **BLOCKED** | **BLOCKED** | **BLOCKED** | Live GPS hardware accuracy & Settings toggle unverified on device |
| **Backend QR Validation & Offline Replay** (`AttendanceChannelsService`, `AttendanceService`) | **PASS** — Authoritative HMAC, workspace, terminal active/geofence, expiry, action, replay protection | N/A | **PASS** (`nest build` & `tsc` `exit 0`) | **PASS** (PG16 E2E: `attendance-offline-part04` `5/5`, `attendance-qr-part04` `2/2`, `attendance-final-reconciliation-part04` `1/1`) | N/A | Server-side logic verified end-to-end on real PostgreSQL 16 |

---

## 2. Out-of-Scope `PHX-036` Native Components (Kept Separately Open / Blocked)

These `PHX-036` platform items lie outside attendance Part 5.4 and remain unverified / blocked:

- **FCM & APNs Push Transport Architecture:** Android `@react-native-firebase/*` (`PROPOSED`), iOS `APNS_DIRECT_NOT_SUPPORTED` token contract (`AtmpPlatformModules.swift`), `google-services.json` / `GoogleService-Info.plist`, and physical push delivery (`FD-03` / `FD-04`).
- **Continuous Background GPS & Location Retention (`LocationRetentionService:69`):** Dedicated background location & location-retention phases.
- **Native Biometric / Google OAuth Nonce SDK & Full App Store Signing:** Physical device hardware QA across Android & iOS builds.
