/**
 * Remembered workspace hint — per account, non-secret, never authoritative.
 *
 * Only a workspace id is stored. It is used to pre-select a choice when the
 * server did not restore one, and is always validated by the normal
 * confirmation flow before anything is shown.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'atmp.workspaceHint.v1.';

export interface WorkspaceHintStore {
  read(accountId: string): Promise<string | null>;
  write(accountId: string, workspaceId: string): Promise<void>;
  clear(accountId: string): Promise<void>;
}

export const asyncStorageHintStore: WorkspaceHintStore = {
  async read(accountId) {
    try {
      return await AsyncStorage.getItem(PREFIX + accountId);
    } catch {
      return null;
    }
  },
  async write(accountId, workspaceId) {
    try {
      await AsyncStorage.setItem(PREFIX + accountId, workspaceId);
    } catch {
      // A missing hint only means the person chooses again.
    }
  },
  async clear(accountId) {
    try {
      await AsyncStorage.removeItem(PREFIX + accountId);
    } catch {
      // Best effort.
    }
  },
};
