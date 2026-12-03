/**
 * Persistent key-value storage abstraction for offline cache & outbox.
 *
 * Uses @react-native-async-storage/async-storage by default and accepts an
 * injected SQLite/WatermelonDB adapter once native projects are generated.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export interface PersistentStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

const defaultAdapter: PersistentStorageAdapter = {
  getItem: (key: string) => AsyncStorage.getItem(key),
  setItem: (key: string, value: string) => AsyncStorage.setItem(key, value),
  removeItem: (key: string) => AsyncStorage.removeItem(key),
  getAllKeys: () => AsyncStorage.getAllKeys(),
  multiRemove: (keys: readonly string[]) => AsyncStorage.multiRemove([...keys]),
};

let activeAdapter: PersistentStorageAdapter = defaultAdapter;

export function setPersistentStorageAdapter(adapter: PersistentStorageAdapter): void {
  activeAdapter = adapter;
}

export function resetPersistentStorageAdapter(): void {
  activeAdapter = defaultAdapter;
}

export function getPersistentStorage(): PersistentStorageAdapter {
  return activeAdapter;
}
