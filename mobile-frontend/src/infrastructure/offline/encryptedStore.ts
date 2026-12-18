/**
 * Encrypted offline store (Master Prompt 05, DEC-435/436).
 *
 * Moves everything that goes through the persistent-storage adapter (the offline outbox, sync
 * receipts, scoped read caches, drafts, recent searches, the location buffer) into one SQLCipher
 * database. The 256-bit key comes from SQLite's own `randomblob()` (seeded from the operating
 * system's random source) and is kept in the platform keychain as "this device only", so it is
 * never in the app bundle, never next to the data and never in device backups.
 *
 * Fail closed on the claim, not on the app: if SQLCipher is not active in this build (Expo Go, web
 * preview, a native project generated before the plugin was added) nothing is written to an
 * unencrypted database; the app keeps its previous storage and `getOfflineStorageStatus()` says so.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {Platform} from 'react-native';
import * as Keychain from 'react-native-keychain';

import {setPersistentStorageAdapter, type PersistentStorageAdapter} from './storageAdapter';

export const OFFLINE_DB_NAME = 'atmp-offline.db';
const KEY_SERVICE = 'com.intellixbot.offline-db-key';
const MIGRATION_MARKER = 'migrated_from_async_storage_v1';
const ENABLE_TIMEOUT_MS = 6000;

/**
 * Plain-text copies under these prefixes are removed from AsyncStorage once they are in the
 * encrypted store. Other keys are copied too (so every adapter consumer keeps its data) but left in
 * place, because some modules (theme, branding, install id) still read AsyncStorage directly.
 */
export const SENSITIVE_PREFIXES: ReadonlyArray<string> = [
  '@atmp/offline_outbox/v1',
  '@atmp/offline_sync_receipts/v1',
  '@atmp/offline_cache/v1/',
  '@atmp/idea_drafts/v1/',
  '@atmp/ai_drafts/v1/',
  '@atmp/leave_drafts/v1/',
  '@atmp/recent_search/v1/',
  '@atmp/my_work/v1/',
  '@atmp/location_buffer/v1/',
];

/** The subset of expo-sqlite's SQLiteDatabase this module uses (lets tests inject a fake). */
export interface KvDatabase {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, ...params: Array<string | number | null>): Promise<unknown>;
  getFirstAsync<T>(source: string, ...params: Array<string | number | null>): Promise<T | null>;
  getAllAsync<T>(source: string, ...params: Array<string | number | null>): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

/** The subset of AsyncStorage the migration reads. */
export interface LegacyStore {
  getAllKeys(): Promise<readonly string[]>;
  multiGet(keys: readonly string[]): Promise<ReadonlyArray<readonly [string, string | null]>>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

export interface OfflineStorageStatus {
  readonly encrypted: boolean;
  /** Why the store is or is not encrypted, in words the Offline work screen can show. */
  readonly reason: string;
}

let status: OfflineStorageStatus = {encrypted: false, reason: 'Encrypted storage has not been started yet.'};

export function getOfflineStorageStatus(): OfflineStorageStatus {
  return status;
}

export async function prepareSchema(db: KvDatabase): Promise<void> {
  await db.execAsync(
    'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL);',
  );
}

/** Key-value adapter over the encrypted database. Same contract as the AsyncStorage adapter. */
export function createSqliteKvAdapter(db: KvDatabase): PersistentStorageAdapter {
  return {
    getItem: async key => (await db.getFirstAsync<{v: string}>('SELECT v FROM kv WHERE k = ?', key))?.v ?? null,
    setItem: async (key, value) => {
      await db.runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', key, value);
    },
    removeItem: async key => {
      await db.runAsync('DELETE FROM kv WHERE k = ?', key);
    },
    getAllKeys: async () => (await db.getAllAsync<{k: string}>('SELECT k FROM kv')).map(r => r.k),
    multiRemove: async keys => {
      if (keys.length === 0) {
        return;
      }
      await db.withTransactionAsync(async () => {
        for (const k of keys) {
          await db.runAsync('DELETE FROM kv WHERE k = ?', k);
        }
      });
    },
  };
}

const isSensitive = (k: string): boolean => SENSITIVE_PREFIXES.some(p => k.startsWith(p));

/**
 * Copies the previous plain-text store into the encrypted one. On the first run everything is
 * copied (marker written in the same transaction). On later runs only sensitive keys still present
 * in the old store are copied again: they exist there only if a run had to stay on the old storage,
 * so they are the newest data. Plain-text copies are removed separately, after the switch.
 */
export async function migrateIntoEncryptedStore(legacy: LegacyStore, db: KvDatabase): Promise<{copied: number; sensitiveKeys: readonly string[]}> {
  const keys = await legacy.getAllKeys();
  const sensitiveKeys = keys.filter(isSensitive);
  const marked = await db.getFirstAsync<{v: string}>('SELECT v FROM meta WHERE k = ?', MIGRATION_MARKER);
  const toCopy = marked == null ? keys : sensitiveKeys;
  let copied = 0;
  const pairs = toCopy.length > 0 ? await legacy.multiGet(toCopy) : [];
  await db.withTransactionAsync(async () => {
    for (const [k, v] of pairs) {
      if (v != null) {
        await db.runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, v);
        copied++;
      }
    }
    if (marked == null) {
      await db.runAsync('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', MIGRATION_MARKER, new Date().toISOString());
    }
  });
  return {copied, sensitiveKeys};
}

/** Removes plain-text copies once the encrypted store is live. A failure is retried next start. */
export async function removePlaintextCopies(legacy: LegacyStore, keys: readonly string[]): Promise<number> {
  if (keys.length === 0) {
    return 0;
  }
  try {
    await legacy.multiRemove(keys);
    return keys.length;
  } catch {
    return 0;
  }
}

/** A key is 64 upper-case hex characters (256 bits). */
export function isValidKey(hex: string | null | undefined): hex is string {
  return typeof hex === 'string' && /^[0-9A-F]{64}$/.test(hex);
}

interface SqliteModule {
  openDatabaseAsync(name: string): Promise<KvDatabase>;
  deleteDatabaseAsync(name: string): Promise<void>;
}

async function loadKey(sqlite: SqliteModule): Promise<string> {
  const existing = await Keychain.getGenericPassword({service: KEY_SERVICE});
  if (existing && isValidKey(existing.password)) {
    return existing.password;
  }
  const scratch = await sqlite.openDatabaseAsync(':memory:');
  try {
    const row = await scratch.getFirstAsync<{k: string}>('SELECT upper(hex(randomblob(32))) AS k');
    const key = row?.k;
    if (!isValidKey(key)) {
      throw new Error('Could not create an encryption key.');
    }
    await Keychain.setGenericPassword('offline-db', key, {
      service: KEY_SERVICE,
      accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
    return key;
  } finally {
    await scratch.closeAsync().catch(() => undefined);
  }
}

async function openKeyed(sqlite: SqliteModule, key: string): Promise<KvDatabase | 'NO_CIPHER'> {
  const db = await sqlite.openDatabaseAsync(OFFLINE_DB_NAME);
  await db.execAsync(`PRAGMA key = "x'${key}'";`);
  const cipher = await db.getFirstAsync<{cipher_version?: string}>('PRAGMA cipher_version').catch(() => null);
  if (!cipher?.cipher_version) {
    await db.closeAsync().catch(() => undefined);
    return 'NO_CIPHER';
  }
  await prepareSchema(db); // throws "file is not a database" if the key does not match
  return db;
}

/** Set by the start-up timeout. Checked once, right before the switch becomes irreversible. */
let timedOut = false;
/** Once true the switch is under way and the timeout no longer applies. */
let committed = false;

async function start(): Promise<OfflineStorageStatus> {
  if (Platform.OS === 'web') {
    return {encrypted: false, reason: 'The web preview keeps browser storage.'};
  }
  // Loaded lazily so the web preview and tests never import the native module.
  const sqlite = require('expo-sqlite') as SqliteModule;
  const key = await loadKey(sqlite);
  let db = await openKeyed(sqlite, key).catch(() => null);
  if (db === 'NO_CIPHER') {
    await sqlite.deleteDatabaseAsync(OFFLINE_DB_NAME).catch(() => undefined);
    return {encrypted: false, reason: 'This build does not include database encryption. Offline data stays in standard app storage.'};
  }
  if (db == null) {
    // The file was written with a key this device no longer has (for example a restored keychain).
    // It cannot be read by anyone; start a fresh encrypted file.
    await sqlite.deleteDatabaseAsync(OFFLINE_DB_NAME).catch(() => undefined);
    const fresh = await openKeyed(sqlite, key);
    if (fresh === 'NO_CIPHER') {
      return {encrypted: false, reason: 'This build does not include database encryption.'};
    }
    db = fresh;
  }
  if (timedOut) {
    // The app already started on its previous storage; never switch in the middle of a run.
    await db.closeAsync().catch(() => undefined);
    return {encrypted: false, reason: 'Encrypted storage took too long to open; it will be used next time the app opens.'};
  }
  committed = true;
  const legacy = AsyncStorage as unknown as LegacyStore;
  const {sensitiveKeys} = await migrateIntoEncryptedStore(legacy, db);
  setPersistentStorageAdapter(createSqliteKvAdapter(db));
  await removePlaintextCopies(legacy, sensitiveKeys);
  return {encrypted: true, reason: 'Offline data is stored in an encrypted database on this device.'};
}

let started: Promise<OfflineStorageStatus> | null = null;

/**
 * Call once at app start, before anything reads offline data. If encryption cannot start within
 * ~6 s the app keeps its previous storage for this run and never switches midway; once copying has
 * begun it always finishes (the timeout no longer applies).
 */
export function enableEncryptedOfflineStorage(): Promise<OfflineStorageStatus> {
  if (started != null) {
    return started;
  }
  const work = start().catch(() => ({encrypted: false, reason: 'Encrypted storage could not be opened on this device.'}));
  const timeout = new Promise<OfflineStorageStatus>(resolve => {
    setTimeout(() => {
      if (!committed) {
        timedOut = true;
        resolve({encrypted: false, reason: 'Encrypted storage took too long to open; it will be used next time the app opens.'});
      }
    }, ENABLE_TIMEOUT_MS);
  });
  started = Promise.race([work, timeout]).then(s => {
    status = s;
    return s;
  });
  return started;
}
