# Phase 05 · Part 04 — 02: QR Verification & Native Permissions (`PHX-036` Attendance Capability Scope)

**Branch / Base Revision:** `fix/bugs-and-misc-improvements` @ `2401b66` (+ uncommitted Phase 02–05 working tree)  
**Scope:** Implementation Group B (§20–§29) — Honest Android/iOS capability reporting, QR scanner lifecycle & single-flight protection, camera/location permission states & settings-return recovery, authoritative backend QR contract verification, and bridge error recovery.

---

## 1. Platform Capability Matrix (Source Inspection vs Build/Device)

| Capability | Android Implementation (`kotlin`) | iOS Implementation (`swift` + `.m`) | Native / Build Status |
|---|---|---|---|
| **QR Barcode Scanner** | [`AtmpQrScannerModule.kt`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpQrScannerModule.kt): Exposes `scanInProgress` single-flight guard and non-prompting `getCapabilityStatus` reporting camera hardware, `CAMERA` permission, and `PROPOSED` ML Kit / CameraX unlinked status. `scan()` fails closed with `MISSING_PROPOSED_SDK`. | [`AtmpMediaAndLocationModules.swift`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/ios/AtmpNative/AtmpMediaAndLocationModules.swift) + [`AtmpNativeBridge.m`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/ios/AtmpNative/AtmpNativeBridge.m): Implements real `AVCaptureSession` + `AVCaptureMetadataOutput` (`.qr`), `scanInProgress` lock, `getCapabilityStatus`, and `AtmpQrViewController.viewDidDisappear` session teardown/cancel safety. | `swiftc -parse` **PASS**; Android APK & iOS IPA builds **BLOCKED** (missing Android SDK, `kotlinc`, Xcode project/CocoaPods, and physical hardware). |
| **Camera Permission & Selfie Capture** | [`AtmpCameraModule.kt`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpCameraModule.kt): Added non-prompting `checkPermissionStatus` (`granted` / `denied` / `not_requested`). | [`AtmpMediaAndLocationModules.swift`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/ios/AtmpNative/AtmpMediaAndLocationModules.swift): Added `checkPermissionStatus` for `AVAuthorizationStatus` (`granted` / `denied` / `restricted` / `not_requested`). | Mocked RN bridge unit-tested (`QR-03`, `QR-04`, `QR-12`); physical hardware **BLOCKED**. |
| **Foreground Location Precision** | [`AtmpLocationModule.kt`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpLocationModule.kt): Added `checkPermissionStatus` returning `"approximate"` when only `ACCESS_COARSE_LOCATION` is held without `ACCESS_FINE_LOCATION`. | [`AtmpMediaAndLocationModules.swift`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/ios/AtmpNative/AtmpMediaAndLocationModules.swift): Added `checkPermissionStatus` mapping `.reducedAccuracy` to `"approximate"`. | Mocked RN bridge unit-tested (`QR-10`, `QR-11`, `QR-12`); physical GPS **BLOCKED**. |

---

## 2. TypeScript Bridge, Permission Lifecycle & Backend QR Contract

1. **Honest Adapter Capability & Structured Results:**
   - [`attendanceCaptureAdapter.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/camera/attendanceCaptureAdapter.ts): Added `getQrScannerCapability()` and `getFrontCameraPermissionStatus()`; `scanAttendanceQr()` returns structured outcomes distinguishing `'cancelled'`, `'denied'`, `'missing-proposed-sdk'`, and `'unavailable'` instead of flattening cancellations into generic failures or fabricating scans.
   - [`locationAdapter.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/location/locationAdapter.ts) & [`attendancePermissions.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/permissions/attendancePermissions.ts): Added `checkNativeLocationPermissionStatus()`, `refreshLocationPermissionState()`, and `refreshCameraPermissionState()`; preserved `'approximate'` (`isApproximate: true`) instead of misreporting coarse access as `'denied'` or full precision.
2. **Lifecycle & UI Guards ([`verification.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/verification.ts), [`TodayAttendanceCard.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/attendance/components/TodayAttendanceCard.tsx)):**
   - `AppState` `'active'` listener refreshes live camera/QR and location permissions cleanly upon returning from system Settings (`QR-12`), clearing stale permission banners when resolved.
   - `qrBusy` + `qrBusyRef` enforce single-flight scan tap protection; bridge rejections and cancellations always clear `qrBusy` cleanly and never mutate attendance state.
   - Offline punch button honours workspace policy (`allowOfflineCheckIn`, `qrMode`: `REQUIRED_ON_SITE | REQUIRED_ALL`), refusing unverified offline punches when QR or mandatory GPS cannot be satisfied.
3. **Authoritative Backend Validation (`backend/test/e2e/attendance-qr-part04-postgres.e2e-spec.ts`):**
   - Verified on PostgreSQL 16 (`QR-07`, `QR-08`, `QR-09`): arbitrary URL payloads rejected (`400 INVALID_QR_TOKEN`), tampered HMAC signatures rejected (`403 INVALID_QR_SIGNATURE`), wrong workspace QR tokens rejected (`403 INVALID_QR_TOKEN`), out-of-radius coordinates rejected (`403 QR_LOCATION_MISMATCH`), action-mismatched tokens rejected (`403 QR_ACTION_MISMATCH`), expired QR tokens rejected (`400 QR_TOKEN_EXPIRED`), inactive terminals rejected, shared kiosk tokens usable across employees while per-employee idempotent replay stays protected.
   - **Residual Security Note:** A valid non-expired static/shared terminal QR code paired with coordinates alone does not physically prove anti-proxy possession beyond server HMAC/TTL/terminal geofence policy.

---

## 3. Regression Coverage (`QR-01`..`QR-13`)

- **Mocked Bridge & Permission Lifecycle (`mobile-frontend/tests/unit/part13-attendance/phx036-qr-and-permissions.test.tsx`, `4/4` PASS — explicitly classified as Level 2 mocked tests, NOT device verification):**
  - `QR-01 & QR-02`: Available iOS AVFoundation vs Android `MISSING_PROPOSED_SDK` vs unlinked build.
  - `QR-03, QR-04, QR-05, QR-06 & QR-13`: Camera denial + settings recovery, granted init, cancel with 0 punches, duplicate scan single-flight guard, bridge rejection loading reset.
  - `QR-10 & QR-11`: Location denied, `services_off`, and approximate accuracy never bypass mandatory GPS verification.
  - `QR-12`: Returning from Settings (`AppState` `'active'`) refreshes live camera & location permissions.
- **PostgreSQL 16 Authoritative QR Validation (`backend/test/e2e/attendance-qr-part04-postgres.e2e-spec.ts`, `2/2` PASS):** `QR-07`, `QR-08`, `QR-09`.

