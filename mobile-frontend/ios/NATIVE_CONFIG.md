# iOS Native Configuration

## 1. Project Initialization

```bash
cd /path/to/Task\ Management\ System
npx @react-native-community/cli@latest init AtmpMobile \
  --template react-native-template-typescript \
  --directory mobile-frontend/ios-init
# Then merge the ios/ and android/ folders into mobile-frontend/
```

## 2. Keychain Entitlements (Info.plist / entitlements)

Add to `ios/AtmpMobile/AtmpMobile.entitlements`:
```xml
<key>keychain-access-groups</key>
<array>
  <string>$(AppIdentifierPrefix)com.atmp.mobile</string>
</array>
```

## 3. Face ID Usage Description (Info.plist)

```xml
<key>NSFaceIDUsageDescription</key>
<string>Unlock the app using Face ID to protect your tasks and data.</string>
```

## 4. App Transport Security (development only)

For local development against http://localhost:3000, add to Info.plist:
```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSAllowsArbitraryLoads</key>
  <false/>
  <key>NSExceptionDomains</key>
  <dict>
    <key>localhost</key>
    <dict>
      <key>NSTemporaryExceptionAllowsInsecureHTTPLoads</key>
      <true/>
    </dict>
  </dict>
</dict>
```
Production builds MUST NOT contain NSAllowsArbitraryLoads = true.

## 5. Certificate Pinning (BLOCKED — production pins not yet available)

When production deployment pins are supplied, add NSPinnedDomains to Info.plist:
```xml
<key>NSPinnedDomains</key>
<dict>
  <key>api.atmp.example.com</key>
  <dict>
    <key>NSIncludesSubdomains</key>
    <true/>
    <key>NSPinnedLeafIdentities</key>
    <array>
      <dict>
        <key>SPKI-SHA256-BASE64</key>
        <string>PRIMARY_SPKI_HASH</string>
      </dict>
      <dict>
        <key>SPKI-SHA256-BASE64</key>
        <string>BACKUP_SPKI_HASH</string>
      </dict>
    </array>
  </dict>
</dict>
```

## 6. Font Linking

After placing .ttf files in assets/fonts/, run:
```bash
npx react-native-asset
```
This copies fonts to `ios/AtmpMobile/Resources/Fonts/` and updates the plist.

## 7. App Switcher Privacy (Blurred snapshot)

In `AppDelegate.swift`, override `applicationDidEnterBackground` to cover the window:
```swift
func applicationDidEnterBackground(_ application: UIApplication) {
  guard biometricLockEnabled else { return }
  let blurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
  blurView.tag = 9999
  blurView.frame = window?.bounds ?? .zero
  window?.addSubview(blurView)
}

func applicationWillEnterForeground(_ application: UIApplication) {
  window?.viewWithTag(9999)?.removeFromSuperview()
}
```

## 8. Launch Screen

Use a LaunchScreen.storyboard with the ATMP canvas color (#fafafa) background.
The app name text must be in black (matches canvas token).
No spinner or animated content — it must render before JavaScript.

---

## 9. Google Sign-In (Part 2)

### 9.1 Register ATMP in Google Cloud Console

BLOCKED: Google Cloud Console OAuth client registration is pending.
When done, you will have:
- An **iOS OAuth Client ID** (reverse URL: `com.googleusercontent.apps.<client>`)
- A **Web/Server OAuth Client ID** (the backend's server client ID)

### 9.2 Add GoogleService-Info.plist

Download `GoogleService-Info.plist` from Google Cloud Console → iOS client.
Place it at `ios/AtmpMobile/GoogleService-Info.plist` and add it to Xcode.
Ensure "Target Membership" includes the main app target.

### 9.3 Reversed Client ID URL Scheme (Info.plist)

Add the reversed client ID as a URL scheme so the Google sign-in callback works:

```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleTypeRole</key>
    <string>Editor</string>
    <key>CFBundleURLSchemes</key>
    <array>
      <!-- Replace with YOUR reversed client ID from GoogleService-Info.plist -->
      <string>com.googleusercontent.apps.YOUR_IOS_CLIENT_ID</string>
    </array>
  </dict>
</array>
```

### 9.4 Environment Variable

Set the web/server client ID via your `.env.development` / `.env.production`:
```
GOOGLE_WEB_CLIENT_ID=YOUR_SERVER_CLIENT_ID.apps.googleusercontent.com
```

Optionally set `GOOGLE_IOS_CLIENT_ID` if you want to override the plist value.

### 9.5 Link the native module

After `npm install @react-native-google-signin/google-signin`:
```bash
cd ios && pod install
```

The package's native module is auto-linked in React Native 0.76+.

## 10. Device location (`AtmpLocation`, PROPOSED — DEC-136)

Location-aware tasks (check-in, checkpoints, check-out) read the device position through an in-repo native module named `AtmpLocation`. No third-party location library is used. Until the module exists, `src/infrastructure/location/locationAdapter.ts` fails closed. Each attempt is still recorded as `FAILED`, and the person can request an exception.

### 10.1 Info.plist

Foreground ("When In Use") only. The app never asks for "Always" and has no background location mode.

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>Your location is checked once when you check in, verify a checkpoint or check out of a task that requires it. It is not tracked in the background.</string>
```

Do **not** add `NSLocationAlwaysAndWhenInUseUsageDescription` or the `location` entry in `UIBackgroundModes`.

### 10.2 Module contract (CoreLocation)

| JS method | Behaviour |
|---|---|
| `requestPermission(): Promise<'granted' \| 'denied' \| 'services_off'>` | `CLLocationManager.locationServicesEnabled()` false → `services_off`; `.notDetermined` → `requestWhenInUseAuthorization()` and wait; `.authorizedWhenInUse` / `.authorizedAlways` → `granted`; else `denied`. |
| `getCurrentPosition({timeoutMs, highAccuracy, maximumAgeMs})` | `desiredAccuracy = kCLLocationAccuracyBest`, `requestLocation()`; reject a fix older than `maximumAgeMs` (0 = only a fresh fix). Resolve `{latitude, longitude, accuracy: horizontalAccuracy, timestamp: ms since epoch, isSimulatedBySoftware: location.sourceInformation?.isSimulatedBySoftware ?? false}`. Reject with "timeout" after `timeoutMs`. Never resolve a negative `horizontalAccuracy`. |
| `openSettings()` | `UIApplication.openSettingsURLString`. |

Stop updates as soon as one fix is delivered. There is no `startMonitoringSignificantLocationChanges`, no region monitoring and no background task.

## Background location for Location Intelligence (PROPOSED — DEC-192, not approved)

Today the app records only in the foreground and reports `BACKGROUND_UNAVAILABLE` when it leaves it. Background recording would need `NSLocationAlwaysAndWhenInUseUsageDescription`, the `location` background mode, `allowsBackgroundLocationUpdates = true` with `showsBackgroundLocationIndicator = true` (visible blue indicator), significant-change / distance-filtered updates for battery, and the same `startUpdates` / `stopUpdates` / `onLocation` contract as Android writing into the same buffer key. Not implemented; nothing requests Always permission.

## Google Maps in the app (`react-native-maps`, PROPOSED — not approved)

Option A: Apple Maps (react-native-maps default provider on iOS) — no Google key, but then Google-sourced data (Places, Routes) must not be drawn on it (Google Maps Platform terms); only recorded readings and our own places would be shown. Option B: Google provider on iOS (`react-native-maps` + Google Maps iOS SDK via CocoaPods) with the integration's **iOS API key** (`iosApiKey`) restricted to the bundle identifier and "Maps SDK for iOS", provided at build time (`GMSServices.provideAPIKey` in AppDelegate from an xcconfig filled by CI secrets), never committed or fetched at runtime. The integration's `IOS_SDK` service must be enabled. Both options need owner approval.
