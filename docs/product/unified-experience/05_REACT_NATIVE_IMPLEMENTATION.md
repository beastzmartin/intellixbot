# React Native — scanner, encrypted offline store and material flows (2026-12-17)

The owner approved `expo-camera` and `expo-sqlite` on 2026-12-17. Both are installed at the Expo SDK 52 pins (16.0.18 / 15.1.4). Everything below lives inside the existing app (`mobile-frontend`): no second app, no new navigation system and no new queue.

## What was built

| Area | Files | Notes |
|---|---|---|
| Encrypted offline store | `src/infrastructure/offline/encryptedStore.ts`, `src/app/App.tsx` | See the section below |
| Inventory command queue | `src/infrastructure/offline/outboxQueue.ts` (`inventory.command`, `enqueueInventoryCommand`) | New kind in the existing outbox |
| Replay through the sync gateway | `src/features/inventory/offlineService.ts`, registered in `navigation/TenantNavigator.tsx` | See the section below |
| Scanner | `src/features/inventory/screens/InventoryScanScreen.tsx` | See the section below |
| My materials, request detail, new request | `screens/MyMaterialsScreen.tsx`, `MaterialRequestScreen.tsx`, `NewMaterialRequestScreen.tsx` | See the section below |
| Offline work | `screens/OfflineWorkScreen.tsx` | See the section below |
| Access and navigation | `access/capabilities.ts`, `features/workspaces/moreHub.ts`, `navigation/types.ts`, `config/api.ts` | See the section below |
| Config | `app.json` (`expo-camera` with the camera usage text, `expo-sqlite` with `useSQLCipher: true`), `plugins/withAtmpNative.js` | The camera usage text now also covers inventory scanning |
| Web preview shims | `web-preview/shims/expoCamera.tsx`, `expoSqlite.ts`, `vite.web.config.ts` | The preview can't scan and says so |

### Encrypted offline store

Everything that goes through the shared offline storage adapter moves into one SQLCipher database: the outbox, sync receipts, scoped caches, drafts, recent searches and the location buffer.

- **The key:** 256 bits, created by SQLite `randomblob()`, which SQLite seeds from the operating system's random source. It's kept in the keychain under "after first unlock, this device only", so it's never in the bundle or in backups.
- **Opening:** the app checks `PRAGMA cipher_version` when it opens the database. If SQLCipher isn't active, it never writes a plaintext database: it stays on the old storage and reports "Not encrypted".
- **Migrating existing data:**
  1. On the first run, everything in the old store is copied, inside a transaction that also writes a marker.
  2. The app switches to the encrypted store.
  3. Only then are the plaintext copies of sensitive keys removed.
  4. On later runs, any sensitive keys still in the old store are copied again; they can only exist if a run had to stay on the old storage, so they're the newest data.
- **Start-up timeout:** about 6 seconds before copying starts. After that point the switch always finishes, so the store never changes partway through a run.

### Replay through the sync gateway

- **One command per entry.** Each entry is sent with its fixed `clientCommandId`, so a retry or a lost response returns the original outcome.
- **Mapping:** the gateway's ACCEPTED, CONFLICT, REJECTED, BLOCKED and RETRY_LATER become the engine's succeeded, conflict, failed and retry-later outcomes (SESSION_EXPIRED becomes "sign in again").
- **Never across workspaces:** an entry is never sent from another account or workspace.
- **Safe discard.** If the entry may have reached the server, the app asks the server first. Already accepted → "already sent, not undone". No connection → the entry is kept.

### Scanner

- **Camera:** permission is asked only when the person taps "Use camera". It reads the 13 formats `expo-camera` 16 documents, with an optional torch, and haptics on result.
- **Repeats:** the same code within 2.5 s counts as one detection.
- **Other input:** a handheld keyboard-wedge scanner, or typing, uses the same field.
- **The lookup:** it calls the server resolver, so links are never opened and nothing is ever posted from a scan.
- **Counting mode:** never shows quantities.

### My materials, request detail and new request

- **My materials:** shown from the device's offline copy when there's no connection, always with "Offline copy from …".
- **"I received these" and "Record use"** (used or wasted, decimal text only) go through the queue. The screen says "Saved on this phone…" until the server answers, then reloads the server's figures.
- **New request:** works from the cached store list and creates and submits on arrival, under the approval rules in force at that moment. No request number is shown until the server issues one.

### Offline work

- **Each entry** shows "Waiting to send", "Sending…", "Needs your review", "Refused by the server", "Sign in again to send" or "Too old to send", plus the server's reason.
- **Actions:** Sync now, Send again (only after a conflict or sign-in), and safe Discard. There's no "force" option.
- **Also shown:** whether this phone's offline storage is encrypted, and the server's offline rules (72-hour window, what can be queued and what needs a connection).

### Access and navigation

- **Capabilities:** `inventory.scan` and `inventory.materials`. Both need the inventory module and are hidden in personal workspaces and from guests and clients.
- **More hub:** the "Inventory" group appears only with those capabilities.
- **Queue permissions:** the sync engine's permission map now covers `inventory.command`.

## Bug found and fixed in existing code

`features/workspaces/contextStore.ts` `sameModuleAccess` compared each value with `recB[i]` (by position) instead of `recB[k]` (by key).

- **Effect:** any non-empty "My Workplace" feature map or module-access map compared as changed. Every workspace revalidation committed a new scope epoch: screens remounted and dashboards reloaded.
- **With anything in the offline queue,** each sync run revalidated again, so it looped until the server answered 429. Seen live in the preview: 127 context calls and repeated Home reloads. This affected the existing attendance, task and approval queues as well.
- **Fixed** by comparing by key, with a regression test. After the fix, the same flow made one sync call and no loop.

## Verification

| Check | Result |
|---|---|
| New unit tests `tests/unit/inventory-offline.test.ts` | **14/14**: migration (once, newer data wins, delayed plaintext removal), key format, adapter contract, stable command id, replay mapping and same id on every attempt, no cross-workspace send, safe discard, helpers, scan debounce, More hub gating, contract paths, the comparison fix |
| Whole mobile unit suite (before the comparison fix) | **92 suites, 1389 tests passed** |
| Affected suites after the last edits | 7 suites, 129 tests passed |
| `tsc --noEmit` | 0 errors |
| ESLint on new files | 0 errors (style warnings only) |
| OpenAPI drift / permission drift | OK |

**Browser walkthrough** of the phone UI (react-native-web preview at 375 px, local backend, disposable `task_management_p05ui_test` DB):

1. Sign in; the More hub shows the Inventory group.
2. New request for 6 cable ties, then save. The server created MR-00003 exactly once, even through the loop described above.
3. The storekeeper issues it. On the phone, "I received these" is sent and accepted.
4. Record use of 2: accepted, and the figures refresh to "with you 4 · used 2".
5. Record use of 50: a conflict with the server's own reason ("Only 4 … in custody"); the figures are unchanged.
6. Offline work shows the entry; Discard checks the server first and then removes it.
7. Scan the seeded barcode: Fuel filter, 42 PCS at Main Warehouse.
8. Personal workspace: no Inventory group.

## Not verified (hardware and tooling missing on this Mac)

- **No native build:** there's no Android SDK or emulator, no full Xcode or iOS simulator, and no CocoaPods.
  - Untested: the real camera decoding any format, the torch, the camera permission dialogs, and SQLCipher really encrypting on a device (`PRAGMA cipher_version`).
  - Untested: keychain key storage on a device, and behaviour after app kill or device restart.
  - The `ios/` folder holds only the custom native module, so the first iOS build needs `expo prebuild` plus `pod install`.
- **Offline state wasn't toggled.** In the preview the queue ran online. It's the same code path, but reconnect behaviour on a real network change is untested.
- **iCloud backup:** the database file sits in the app's Documents folder and isn't marked "exclude from backup". A backed-up copy can't be read without the device-only key, but marking it would need native code. Android already has `allowBackup: false`.
- **Not built on mobile:** receiving, issuing, transfers, counts, assets, procurement and evidence photos.
