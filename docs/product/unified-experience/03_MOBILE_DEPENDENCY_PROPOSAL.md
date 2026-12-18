# APPROVED — mobile dependencies for scanning and encrypted offline storage

Status: **APPROVED by the owner in chat on 2026-12-17 and installed**: `expo-camera` 16.0.18 and `expo-sqlite` 15.1.4, the versions Expo SDK 52 pins. npm audit lists no advisory for either. Implementation notes are in `05_REACT_NATIVE_IMPLEMENTATION.md`. The original proposal follows unchanged.

## Why something new is needed

| Need (Prompt 05) | Installed today | Gap |
|---|---|---|
| Camera barcode/QR scanning (§12–14) | none | No camera access at all |
| Encrypted local store for drafts, queued commands, cached items (§16–17) | `@react-native-async-storage/async-storage` (plain text), `react-native-keychain` (small secrets) | No encrypted, queryable, transactional store |
| Durable offline queue that survives restarts (§17.3) | AsyncStorage could hold JSON but without transactions or encryption | Atomic writes and encryption missing |

## Proposal

1. **`expo-camera`** (Expo SDK 52 line, `~16.0`): `CameraView` with `barcodeScannerSettings`. Reads QR, EAN-13/8, UPC-A/E, Code 39/93/128, ITF-14, Codabar, Data Matrix, PDF417 and Aztec. These must be confirmed on real Android and iOS devices before the app claims them. Camera permission is asked only when the person taps Scan; no microphone.
   - Alternative: `react-native-vision-camera` with its code scanner. It's faster, but it's a larger native module with its own release cycle, and it's not part of the Expo line already used.
2. **`expo-sqlite`** (`~15.0`, SQLCipher build enabled through its config plugin), for an encrypted queue and cache.
   - The key would be 32 random bytes kept in `react-native-keychain`, which is already installed: Keystore on Android, Keychain on iOS. It would never sit inside the app bundle or the database.
   - Each workspace gets its own file per signed-in account, removed when the person signs out.
   - Alternatives: WatermelonDB (needs a sync adapter and adds more than this needs), or MMKV with encryption (a key-value store, not transactional).

## Security notes for review

- The camera only reads codes; no photos or frames are stored. Codes are checked by the server's `parseScan` rules, and links are never opened.
- Android: exclude the database from auto-backup (`android:fullBackupContent` rules). iOS: mark the file excluded from iCloud backup.
- If either library is rejected, the web scanner (browser BarcodeDetector plus keyboard wedge) and the server sync gateway still work. Only native camera scanning and native offline capture wait.

**Decision (2026-12-17):** both approved.
