# 03 — Mobile Location Tracking, Background Stop Guards & Offline Replay (`PHX-036` Partial)

**Findings**: `PHX-036` (**P1 High**, severity preserved as **`PARTIALLY_FIXED`**)  
**Physical Hardware Status**: **UNVERIFIED / BLOCKED** (no Android emulator/APK build, no iOS Xcode `.xcodeproj`/simulator/IPA build, no physical Android/iOS devices on host). All verification reported here is explicitly **TypeScript/syntax + mocked-bridge unit tests**.

---

## 1. Confirmed Defects Repaired in Mobile App

1. **Stale Background Authorization Decision (`mobile-frontend/src/features/location-intel/trackingEngine.ts`)**:
   - **Defect**: When transitioning into native background mode (`stop(true)`), `TrackingEngine` stopped the foreground `tick()` timer (`this.timer`) and relied on native `AtmpLocationUpdate` events entering `handleBackgroundCapture()`. However:
     - `handleBackgroundCapture()` evaluated the cached `this.decision` indefinitely without refreshing past `ENGINE_LIMITS.decisionRefreshMs` (5 min), allowing background capture to continue after schedule end, admin pause, or consent withdrawal until buffer flush.
     - `flush()` updated `this.decision = r.tracking` when the server rejected a batch (`NO_CONSENT`, `PAUSED`, `OUTSIDE_SCHEDULE`, `NOT_ELIGIBLE`, `MODULE_OFF`), without calling `this.stopNativeBackground()`.
   - **Fix**:
     - `handleBackgroundCapture()` now refreshes `fetchDecision()` when online and `now - decisionAt > decisionRefreshMs`, immediately calling `stopNativeBackground()` and dropping unauthorized captures if `!authorisedNow || !consent.current || !policy || paused`.
     - `flush()` immediately calls `stopNativeBackground()` whenever `this.backgroundActive` and `r.tracking` indicates tracking is no longer authorized.
2. **In-Flight Workspace Switch Race Guard (`mobile-frontend/src/features/location-intel/useLocationTracking.ts`)**:
   - **Defect**: `upload()` destructured only `{result}` from `uploadPoints(scope, points, platform)` ignoring `stillCurrent`.
   - **Fix**: Checks `if (!stillCurrent) return 'error';` so in-flight uploads after workspace switch or sign-out never treat stale responses as settled and preserve buffer isolation.
3. **Android 8+ Background `stopService` Crash Risk (`mobile-frontend/android/app/src/main/java/com/intellixbot/mobile/nativeplugins/AtmpLocationModule.kt`)**:
   - **Defect**: `stopBackgroundTracking` called `reactContext.startService(intent)` to deliver `ACTION_STOP`, which throws `IllegalStateException` on Android O+ when executed from background states.
   - **Fix**: Replaced with `reactContext.stopService(Intent(reactContext, AtmpLocationService::class.java))` inside a safe `try/catch`, relying on `AtmpLocationService.onDestroy()` + OS foreground notification teardown cleanly.

---

## 2. Capability & Hardware Verification Matrix (`PHX-036`)

| Capability | Verification Surface | Status | Scope / Limitation |
|---|---|---|---|
| Background decision refresh & immediate stop on `NO_CONSENT`/`PAUSED`/`OUTSIDE_SCHEDULE` | `tracking-engine.test.ts` (mocked `AtmpLocation`) | PASS (Mocked bridge) | Simulated native bridge only |
| Offline buffer persistence, deduplication & sign-out/workspace isolation | `tracking-engine.test.ts`, `phx036-offline-sync.test.ts`, `offline-sync-lifecycle.test.ts` | PASS (Unit + PG16 `attendance-offline-part04`) | JS AsyncStorage mock on host; server replay verified on PG16 |
| Task location panel & offline late-reading capture (`PHX-021`) | `location/task-location.test.ts`, `task-location-postgres.e2e-spec.ts` | PASS | Mocked adapter + PG16 server |
| iOS Swift native bridge syntax & Expo config plugin | `swiftc -parse ios/AtmpNative/*.swift`, `node -c plugins/withAtmpNative.js`, `native-platform-readiness.test.ts` | PASS (Syntax/Static) | No Xcode workspace/CocoaPods/iOS build or simulator |
| Android APK build / OS battery optimization / Real physical GPS hardware QA | Host environment | **BLOCKED / OPEN** | Missing `ANDROID_HOME`, `kotlinc`, `adb`, physical Android/iOS hardware |
| Push delivery (`AtmpPushModule` FCM / iOS `APNS`) | Out of Phase 07 Part 1 scope | **OPEN / BLOCKED** | Kept open under `PHX-036` |
