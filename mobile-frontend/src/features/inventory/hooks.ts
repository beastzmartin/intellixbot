import {useEffect, useState} from 'react';

import {
  outboxQueue,
  type InventoryCommandOutboxMutation,
  type InventoryCommandPayload,
  type OutboxMutation,
} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../workspaces/types';

const isInventory = (m: OutboxMutation): m is InventoryCommandOutboxMutation => m.kind === 'inventory.command';

/** Queued inventory entries of this account + workspace only (never another account's queue). */
export function useInventoryQueue(scope: ConfirmedScope): ReadonlyArray<InventoryCommandOutboxMutation> {
  const [items, setItems] = useState<ReadonlyArray<InventoryCommandOutboxMutation>>([]);
  useEffect(() => {
    const pick = (): void => setItems(outboxQueue.getForScope(scope).filter(isInventory));
    void outboxQueue.ensureLoaded().then(pick);
    return outboxQueue.subscribe(pick);
  }, [scope]);
  return items;
}

/** Whether the sync engine is running, and when it last finished. */
export function useSyncState(): {syncing: boolean; lastRunAt: number | null} {
  const [state, setState] = useState<{syncing: boolean; lastRunAt: number | null}>({syncing: false, lastRunAt: null});
  useEffect(() => offlineSyncEngine.subscribe(setState), []);
  return state;
}

/**
 * Saves the entry on the device first (it survives the app closing), then tries to send it at once.
 * Success here means "saved and queued", never "done": the person sees the server's answer when it
 * arrives.
 */
export async function queueInventoryCommand(
  scope: ConfirmedScope,
  payload: Omit<InventoryCommandPayload, 'clientCommandId' | 'schemaVersion' | 'capturedAt'>,
): Promise<InventoryCommandOutboxMutation> {
  const entry = await outboxQueue.enqueueInventoryCommand(scope, payload);
  void offlineSyncEngine.flushScope(scope, {ignoreBackoff: true});
  return entry;
}
