# Android Native Configuration

## 1. Network Security Config

Create `android/app/src/main/res/xml/network_security_config.xml`:
```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Development: allow cleartext to localhost -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>

  <!-- Production: enforce TLS + certificate pinning (BLOCKED — pins not yet available) -->
  <!--
  <domain-config>
    <domain includeSubdomains="true">api.atmp.example.com</domain>
    <pin-set expiration="2027-01-01">
      <pin digest="SHA-256">PRIMARY_SPKI_HASH_BASE64=</pin>
      <pin digest="SHA-256">BACKUP_SPKI_HASH_BASE64=</pin>
    </pin-set>
  </domain-config>
  -->
</network-security-config>
```

Reference in `android/app/src/main/AndroidManifest.xml`:
```xml
<application
  android:networkSecurityConfig="@xml/network_security_config"
  ...>
```

## 2. Biometric / Keystore Permissions (AndroidManifest.xml)

```xml
<uses-permission android:name="android.permission.USE_BIOMETRIC" />
<uses-permission android:name="android.permission.USE_FINGERPRINT" />
```

## 3. Keystore-Backed Storage (react-native-keychain)

react-native-keychain uses the Android Keystore automatically on API 23+.
The app verifies hardware backing in `CredentialVault.ts` via `getSecurityLevel()`.

For the keystore entry:
- Algorithm: AES-256-GCM
- Non-exportable: `setIsStrongBoxBacked(true)` on API 28+ where available
- No backup: set `FLAG_SECURE` on the Activity and exclude from cloud backup

In `android/app/src/main/AndroidManifest.xml`:
```xml
<application
  android:allowBackup="false"
  android:fullBackupContent="false"
  ...>
```

## 4. App Switcher Privacy (FLAG_SECURE)

In `MainActivity.kt`:
```kotlin
override fun onResume() {
  super.onResume()
  if (!biometricLockEnabled) {
    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }
}

override fun onPause() {
  super.onPause()
  if (biometricLockEnabled) {
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }
}
```

## 5. Splash Screen

Place a `splash.xml` layer-list drawable at `android/app/src/main/res/drawable/`:
- Background: #fafafa (canvas token)
- Center logo or app name text
- No animated vectors — renders before JavaScript.

## 6. Font Linking

After running `npx react-native-asset`, fonts appear under:
`android/app/src/main/assets/fonts/`

## 7. ProGuard / R8 (Release builds)

In `android/app/proguard-rules.pro`, keep the keychain and biometrics classes:
```
-keep class com.oblador.keychain.** { *; }
-keep class androidx.biometric.** { *; }
```

---

## 9. Google Sign-In via Credential Manager (Part 2)

`@react-native-google-signin/google-signin` v13+ uses Android's Credential Manager
API (replaces the older Play Services sign-in dialog).

### 9.1 Register ATMP in Google Cloud Console

BLOCKED: Create an **Android OAuth Client** with:
- Package name: `com.atmp.mobile`
- SHA-1 fingerprint from your debug/release keystore

You will also need the **Web/Server OAuth Client ID** (same as iOS).

### 9.2 google-services.json

Download `google-services.json` from Google Cloud Console → Android client.
Place it at `android/app/google-services.json`.

Add the Google Services plugin to `android/build.gradle`:
```groovy
buildscript {
  dependencies {
    classpath 'com.google.gms:google-services:4.4.1'
  }
}
```

Apply it in `android/app/build.gradle`:
```groovy
apply plugin: 'com.google.gms.google-services'
```

### 9.3 Credential Manager dependencies

The package requires these in `android/app/build.gradle`:
```groovy
dependencies {
    implementation 'androidx.credentials:credentials:1.3.0'
    implementation 'androidx.credentials:credentials-play-services-auth:1.3.0'
    implementation 'com.google.android.libraries.identity.googleid:googleid:1.1.1'
}
```

### 9.4 minSdkVersion

Credential Manager requires `minSdkVersion 23`. Confirm in `android/app/build.gradle`:
```groovy
android {
  defaultConfig {
    minSdkVersion 23
  }
}
```

### 9.5 Environment Variable

Set in your build env / `.env.development` / `.env.production`:
```
GOOGLE_WEB_CLIENT_ID=YOUR_SERVER_CLIENT_ID.apps.googleusercontent.com
```

### 9.6 ProGuard

Add to `android/app/proguard-rules.pro`:
```
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class androidx.credentials.** { *; }
```

## Device location (`AtmpLocation`, PROPOSED — DEC-136)

Location-aware tasks read the device position through an in-repo native module named `AtmpLocation`, which uses the platform `LocationManager`, so it needs no Google Play services dependency. Until the module exists, `src/infrastructure/location/locationAdapter.ts` fails closed. Each attempt is still recorded as `FAILED`, and the person can request an exception.

### AndroidManifest.xml

```xml
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
```

Do **not** add `ACCESS_BACKGROUND_LOCATION` or a foreground location service. If a person grants only approximate location, readings carry its larger accuracy and the server rejects them as `LOW_ACCURACY`. The app explains this and offers Open settings.

### Module contract

| JS method | Behaviour |
|---|---|
| `requestPermission(): Promise<'granted' \| 'denied' \| 'services_off'>` | `LocationManagerCompat.isLocationEnabled` false → `services_off`; otherwise request the runtime permissions and return `granted` only for FINE. |
| `getCurrentPosition({timeoutMs, highAccuracy, maximumAgeMs})` | `LocationManagerCompat.getCurrentLocation(GPS_PROVIDER, …)` (fallback `FUSED_PROVIDER` on API 31+). A fix older than `maximumAgeMs` is not accepted. Resolve `{latitude, longitude, accuracy, timestamp: location.time, isFromMockProvider: location.isMock() (API 31+) / isFromMockProvider()}`. Reject with "timeout" after `timeoutMs`. |
| `openSettings()` | `Settings.ACTION_APPLICATION_DETAILS_SETTINGS` for the package. |

One fix per call. There are no requestLocationUpdates listeners left running and no geofencing APIs.

## Background location for Location Intelligence (`AtmpLocation.startUpdates`, PROPOSED — DEC-192, not approved)

Location Intelligence (`src/features/location-intel/trackingEngine.ts`) records today **only while the app is in the foreground**. When the app goes to the background the engine uploads what it has and reports `BACKGROUND_UNAVAILABLE` to the server, so managers see why data stops. Background recording needs owner approval for:

- `ACCESS_BACKGROUND_LOCATION` and a **foreground service** of type `location` with a persistent, user-visible notification ("Location shared with <workspace> during your schedule"), as Google Play policy requires a prominent disclosure before the permission prompt (the in-app disclosure + consent already exist).
- Module methods: `startUpdates({minIntervalMs, distanceFilterMeters})` (`LocationManagerCompat.requestLocationUpdates`, fused provider when present), `stopUpdates()`, and an `onLocation` event carrying the same fields as `getCurrentPosition`. Readings must go into the same buffer key (`@atmp/location_buffer/v1/<account>/<workspace>`) so the JS engine uploads them; the native side must stop on its own when the server's decision says `authorisedNow: false`.

Until approved, nothing here is implemented and no background permission is requested.

## Google Maps in the app (`react-native-maps`, PROPOSED — not approved)

The app has no map today (status lists only). To show the live team map, a person's recorded route and places on the phone with Google Maps:

- Dependency: `react-native-maps` (Google provider on Android). Needs owner approval under AGENTS.md.
- Key: the **Android API key** already stored in the platform Google Maps integration (`androidApiKey`), restricted in Google Cloud to the app's package name + release SHA-1 and to "Maps SDK for Android". It is a build-time value (`com.google.android.geo.API_KEY` meta-data in `AndroidManifest.xml`, injected from CI secrets), never fetched from the API at runtime and never committed.
- The integration's `ANDROID_SDK` service must be enabled; the backend would expose only an on/off flag to the app.
- Same rules as the web: recorded paths solid, "no data" dashed, estimated routes only on the Google map and labelled "Estimated route, not recorded".

Alternative without a native dependency (also PROPOSED, needs owner agreement): **Static Maps** image of a route, rendered by a backend endpoint that calls Google with the server key (optionally URL-signed) and streams the PNG, so the key never reaches the phone. This needs a `STATIC_MAPS` service added to the Google Maps integration allow-list.
