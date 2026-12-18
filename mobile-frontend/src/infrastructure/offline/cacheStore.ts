/**
 * Scope-isolated persistent read cache for authorized offline viewing.
 *
 * Every entry is keyed by `${accountId}:${workspaceId}:${organizationId ?? 'personal'}:${namespace}`
 * so switching accounts or workspaces can never expose another tenant's data.
 * Call clearAccountCache() on sign-out or lock.
 */

import type {ConfirmedScope} from '../../features/workspaces/types';

import {getPersistentStorage} from './storageAdapter';

const CACHE_PREFIX = '@atmp/offline_cache/v1/';
/** Everything under these prefixes is removed on sign-out / lock (repo unit 14 adds recent searches and My Work). */
export const ACCOUNT_DATA_PREFIXES = {
  recentSearch: '@atmp/recent_search/v1/',
  myWork: '@atmp/my_work/v1/',
  locationBuffer: '@atmp/location_buffer/v1/',
  syncReceipts: '@atmp/offline_sync_receipts/v1',
} as const;
const WIPE_PREFIXES = [
  CACHE_PREFIX,
  '@atmp/idea_drafts/v1/',
  '@atmp/ai_drafts/v1/',
  '@atmp/ai_conversations/v1/',
  '@atmp/leave_drafts/v1/',
  ACCOUNT_DATA_PREFIXES.recentSearch,
  ACCOUNT_DATA_PREFIXES.myWork,
  ACCOUNT_DATA_PREFIXES.locationBuffer,
];

export interface CachedEnvelope<T> {
  readonly savedAt: number;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly organizationId: string | null;
  readonly payload: T;
}

function buildKey(scope: ConfirmedScope, namespace: string): string {
  const org = scope.organizationId ?? 'personal';
  return `${CACHE_PREFIX}${scope.accountId}/${scope.workspaceId}/${org}/${namespace}`;
}

export async function writeScopedCache<T>(
  scope: ConfirmedScope,
  namespace: string,
  payload: T,
): Promise<void> {
  const envelope: CachedEnvelope<T> = {
    savedAt: Date.now(),
    accountId: scope.accountId,
    workspaceId: scope.workspaceId,
    organizationId: scope.organizationId,
    payload,
  };
  await getPersistentStorage().setItem(buildKey(scope, namespace), JSON.stringify(envelope));
}

export async function readScopedCache<T>(
  scope: ConfirmedScope,
  namespace: string,
  maxAgeMs?: number,
): Promise<CachedEnvelope<T> | null> {
  const raw = await getPersistentStorage().getItem(buildKey(scope, namespace));
  if (raw == null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as CachedEnvelope<T>;
    if (
      parsed.accountId !== scope.accountId ||
      parsed.workspaceId !== scope.workspaceId ||
      parsed.organizationId !== scope.organizationId
    ) {
      return null;
    }
    if (maxAgeMs != null && Date.now() - parsed.savedAt > maxAgeMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function removeScopedCache(scope: ConfirmedScope, namespace: string): Promise<void> {
  await getPersistentStorage().removeItem(buildKey(scope, namespace));
}

export async function clearWorkspaceCache(accountId: string, workspaceId: string): Promise<void> {
  const storage = getPersistentStorage();
  const prefix = `${CACHE_PREFIX}${accountId}/${workspaceId}/`;
  const keys = await storage.getAllKeys();
  const matching = keys.filter(k => k.startsWith(prefix));
  if (matching.length > 0) {
    await storage.multiRemove(matching);
  }
}

export async function clearAllOfflineCache(): Promise<void> {
  const storage = getPersistentStorage();
  const keys = await storage.getAllKeys();
  const matching = keys.filter(k => WIPE_PREFIXES.some(prefix => k.startsWith(prefix)));
  if (matching.length > 0) {
    await storage.multiRemove(matching);
  }
}

/** Full sign-out purge including queued offline mutations & sync receipts across all accounts. */
export async function clearAllOfflineStateOnSignOut(): Promise<void> {
  await clearAllOfflineCache();
  const storage = getPersistentStorage();
  const keys = await storage.getAllKeys();
  const extra = keys.filter(
    k => k === '@atmp/offline_outbox/v1' || k === ACCOUNT_DATA_PREFIXES.syncReceipts,
  );
  if (extra.length > 0) {
    await storage.multiRemove(extra);
  }
}
