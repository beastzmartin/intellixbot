# iOS Native Configuration

## 1. Project (restored 2026-12-18)

`ios/` now holds a generated Expo SDK 52 / React Native 0.76 project: `IntellixBot.xcodeproj`,
`IntellixBot/` (AppDelegate.mm, Info.plist, entitlements, splash), `Podfile` and
`Podfile.properties.json` (`ios.useFrameworks: static`, needed by React Native Firebase). The Swift and
Objective-C modules stay in `ios/AtmpNative/` and are referenced in place by the Xcode project
(`plugins/withAtmpNative.js`), so there is one copy of each file.

Build on a Mac with Xcode 16 and CocoaPods:

```bash
cd mobile-frontend
npm ci
cd ios && pod install && cd ..
npx expo run:ios            # simulator
npx expo run:ios --device   # needs your Apple team and a provisioning profile
```

Regenerate after changing `app.json` / plugins with `npx expo prebuild --platform ios` (no `--clean`).
**Never run `--clean`**: it deletes `ios/`, including `ios/AtmpNative/`; restore it from git first if you do.

Signing: set your Apple Development Team in Xcode (Signing & Capabilities). No certificates or
provisioning profiles are in the repository. Push Notifications and Associated Domains capabilities are
in `IntellixBot.entitlements` and need an App ID that has them enabled.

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

## 6. Fonts

No font files are bundled; typography uses the system faces (San Francisco, Menlo). See
`assets/fonts/FONTS.md`. There is nothing to link.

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

### 9.5 Nonce-bound sign-in (`AtmpGoogleIdentity`)

The backend requires the single-use nonce from `POST /auth/google/native/start` inside the Google ID
token. `@react-native-google-signin/google-signin` (free edition) never forwards a nonce, so the app signs
in through `ios/AtmpNative/AtmpGoogleIdentity.swift`, which calls GoogleSignIn 7.1's
`signIn(withPresenting:hint:additionalScopes:nonce:)` (the pod comes from the google-signin package).
Android uses `AtmpGoogleIdentityModule.kt` (Credential Manager, `GetSignInWithGoogleOption.setNonce`).
Builds without the module hide the Google button.

Owner prerequisites: the iOS OAuth client id (and its reversed URL scheme, via the
`@react-native-google-signin/google-signin` plugin option `iosUrlScheme` in `app.json`), the Android
OAuth client registered with the release and debug SHA-1, and the same client ids configured on the
backend (`GOOGLE_OAUTH_IOS_CLIENT_ID`, `GOOGLE_OAUTH_ANDROID_CLIENT_ID`).

### 9.6 Link the native module

After `npm install @react-native-google-signin/google-signin`:
```bash
cd ios && pod install
```

The package's native module is auto-linked in React Native 0.76+.

## 10. Device location (`AtmpLocation` — Native Foreground & Authorized Background)

Location-aware tasks (check-in, checkpoints, check-out) and Location Intelligence use the in-repo native module `AtmpLocation` (`ios/AtmpNative/AtmpMediaAndLocationModules.swift` on iOS, `AtmpLocationModule.kt` + `AtmpLocationService.kt` on Android).

### 10.1 Info.plist & Entitlements (`plugins/withAtmpNative.js`)

Foreground ("When In Use") is requested contextually at check-in; "Always" background tracking is requested **only** when the employee accepts the workspace tracking disclosure AND workspace policy enables location tracking:

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>Verify your location when checking in, completing location-aware tasks, or logging field visits.</string>
<key>NSLocationAlwaysAndWhenInUseUsageDescription</key>
<string>Record authorized workspace location updates only after you accept tracking disclosure and during scheduled work windows.</string>
```

When background tracking starts, `AtmpLocation` enables `allowsBackgroundLocationUpdates = true` + `showsBackgroundLocationIndicator = true` on iOS, and launches `AtmpLocationService` foreground service (`FOREGROUND_SERVICE_TYPE_LOCATION` with visible ongoing notification) on Android.

### 10.2 Pure OS Native Modules Implemented in `ios/AtmpNative/` & `android/.../nativeplugins/`

| Module | iOS Implementation | Android Implementation | External Dependency Status |
|---|---|---|---|
| `AtmpAudioRecorder` | `AVAudioRecorder` + `AVAudioSession` | `MediaRecorder` (`cacheDir/atmp-audio/`) | Pure OS SDK |
| `AtmpAudioPlayer` | `AVURLAsset` Bearer headers + `AVPlayer` | `MediaPlayer` + auth headers | Pure OS SDK |
| `AtmpSpeechRecognizer` | `SFSpeechRecognizer` + `AVAudioEngine` | `android.speech.SpeechRecognizer` | Pure OS SDK |
| `AtmpCamera` | `UIImagePickerController` (`.camera`, `.front`) | Dedicated `AtmpCameraActivity` (`Camera2` front-facing) | Pure OS SDK |
| `AtmpQrScanner` | `AVCaptureSession` + `AVCaptureMetadataOutput` | Reports `MISSING_PROPOSED_SDK`; the app then uses the expo-camera scanner (ML Kit) | Attendance QR on Android runs through `QrScanHost` (expo-camera, approved 2026-12-17) |
| `AtmpLocation` | `CLLocationManager` + `isSimulatedBySoftware` | `LocationManager` + `isMock`/`isFromMockProvider` + `AtmpLocationService` | Pure OS SDK |
| `AtmpDocumentPicker` | `UIDocumentPickerViewController` | Android SAF `ACTION_OPEN_DOCUMENT` | Pure OS SDK |
| `AtmpDocumentViewer` | `URLSession` Bearer stream + `QLPreviewController` | `HttpURLConnection` Bearer stream + `FileProvider` | Pure OS SDK |
| `AtmpPush` | `UNUserNotificationCenter` + APNs status | Runtime `POST_NOTIFICATIONS`; fails closed on FCM | FCM requires `PROPOSED`: `@react-native-firebase/app`, `@react-native-firebase/messaging`, `google-services.json` / `GoogleService-Info.plist` |
| `AtmpScreenPrivacy` | Blur shield on `willResignActive` | `WindowManager.LayoutParams.FLAG_SECURE` | Pure OS SDK |

## Google Maps in the app (`react-native-maps`, PROPOSED — not approved)

Option A: Apple Maps (react-native-maps default provider on iOS) — no Google key, but then Google-sourced data (Places, Routes) must not be drawn on it (Google Maps Platform terms); only recorded readings and our own places would be shown. Option B: Google provider on iOS (`react-native-maps` + Google Maps iOS SDK via CocoaPods) with the integration's **iOS API key** (`iosApiKey`) restricted to the bundle identifier and "Maps SDK for iOS", provided at build time (`GMSServices.provideAPIKey` in AppDelegate from an xcconfig filled by CI secrets), never committed or fetched at runtime. The integration's `IOS_SDK` service must be enabled. Both options need owner approval.
