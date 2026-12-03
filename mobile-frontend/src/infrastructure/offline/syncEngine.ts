/**
 * Offline synchronization engine.
 *
 * Drains queued outbox mutations sequentially in FIFO order on reconnect:
 *  1. Revalidates workspace scope and permissions via the server.
 *  2. Re-fetches the authoritative approval record to confirm eligibility.
 *  3. Submits the queued mutation with its original idempotencyKey.
 *  4. On HTTP 409 (STAGE_ALREADY_DECIDED / APPROVAL_ALREADY_RESOLVED /
 *     ALREADY_RESPONDED / APPROVAL_STALE) or 403/404, stops the mutation,
 *     refreshes authoritative state, marks the outbox entry as conflict/failed,
 *     and never applies silent last-write-wins overwrites.
 */

import NetInfo from '@react-native-community/netinfo';

import type {ConfirmedScope} from '../../features/workspaces/types';

import {outboxQueue, type OutboxMutation} from './outboxQueue';

export interface SyncHandlerOutcome {
  readonly outcome: 'succeeded' | 'conflict' | 'failed' | 'reauth_required' | 'retry_later';
  readonly code?: string | undefined;
  readonly message?: string | undefined;
}

export type ApprovalSyncExecutor = (
  scope: ConfirmedScope,
  mutation: OutboxMutation,
) => Promise<SyncHandlerOutcome>;

export type ScopeRevalidator = (scope: ConfirmedScope) => Promise<boolean>;

type SyncListener = (summary: {syncing: boolean; lastRunAt: number | null}) => void;

class OfflineSyncEngineImpl {
  private executor: ApprovalSyncExecutor | null = null;
  private revalidator: ScopeRevalidator | null = null;
  private inFlight: Promise<void> | null = null;
  private unsubscribeNetInfo: (() => void) | null = null;
  private syncing = false;
  private lastRunAt: number | null = null;
  private readonly listeners = new Set<SyncListener>();

  configure(config: {
    executor: ApprovalSyncExecutor;
    revalidator: ScopeRevalidator;
  }): void {
    this.executor = config.executor;
    this.revalidator = config.revalidator;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener({syncing: this.syncing, lastRunAt: this.lastRunAt});
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener({syncing: this.syncing, lastRunAt: this.lastRunAt});
    }
  }

  startNetworkListener(getScope: () => ConfirmedScope | null): () => void {
    this.stopNetworkListener();
    this.unsubscribeNetInfo = NetInfo.addEventListener(state => {
      if (state.isConnected === true) {
        const scope = getScope();
        if (scope != null) {
          void this.flushScope(scope);
        }
      }
    });
    return () => this.stopNetworkListener();
  }

  stopNetworkListener(): void {
    if (this.unsubscribeNetInfo != null) {
      this.unsubscribeNetInfo();
      this.unsubscribeNetInfo = null;
    }
  }

  async flushScope(scope: ConfirmedScope): Promise<void> {
    if (this.inFlight != null) {
      return this.inFlight;
    }
    this.inFlight = this.runFlush(scope).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runFlush(scope: ConfirmedScope): Promise<void> {
    if (this.executor == null || this.revalidator == null) {
      return;
    }
    await outboxQueue.ensureLoaded();
    const pending = outboxQueue
      .getForScope(scope)
      .filter(item => item.status === 'queued');

    if (pending.length === 0) {
      return;
    }

    this.syncing = true;
    this.emit();

    try {
      const stillValid = await this.revalidator(scope);
      if (!stillValid) {
        return;
      }

      for (const item of pending) {
        await outboxQueue.updateStatus(item.localMutationId, 'syncing');
        const result = await this.executor(scope, item);

        if (result.outcome === 'succeeded') {
          await outboxQueue.remove(item.localMutationId);
        } else if (result.outcome === 'conflict') {
          await outboxQueue.updateStatus(item.localMutationId, 'conflict', {
            conflictCode: result.code,
            lastError: result.message ?? 'This approval was already decided on the server.',
          });
        } else if (result.outcome === 'reauth_required') {
          await outboxQueue.updateStatus(item.localMutationId, 'failed', {
            conflictCode: 'REAUTH_REQUIRED',
            lastError: 'Fresh authentication is required to submit this approval decision.',
          });
        } else if (result.outcome === 'retry_later') {
          await outboxQueue.updateStatus(item.localMutationId, 'queued', {
            lastError: result.message,
          });
          break;
        } else {
          await outboxQueue.updateStatus(item.localMutationId, 'failed', {
            conflictCode: result.code,
            lastError: result.message ?? 'Could not synchronize decision.',
          });
        }
      }
      this.lastRunAt = Date.now();
    } finally {
      this.syncing = false;
      this.emit();
    }
  }
}

export const offlineSyncEngine = new OfflineSyncEngineImpl();
