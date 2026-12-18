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

import {isNetStateOnline} from './connectivityState';
import {outboxQueue, type OutboxMutation, type OutboxMutationKind} from './outboxQueue';

export interface SyncHandlerOutcome {
  readonly outcome: 'succeeded' | 'conflict' | 'failed' | 'reauth_required' | 'retry_later' | 'expired';
  readonly code?: string | undefined;
  readonly message?: string | undefined;
  readonly serverDateKey?: string | undefined;
  readonly verificationStatus?: string | undefined;
  readonly syncOutcome?: 'SYNCED' | 'DUPLICATE_IDEMPOTENT' | undefined;
}

export type ApprovalSyncExecutor = (
  scope: ConfirmedScope,
  mutation: OutboxMutation,
) => Promise<SyncHandlerOutcome>;

/** A handler for one allowlisted outbox kind (repo unit 10 registers task.comment / task.patch). */
export type KindSyncExecutor = (scope: ConfirmedScope, mutation: OutboxMutation) => Promise<SyncHandlerOutcome>;

export type ScopeRevalidator = (scope: ConfirmedScope) => Promise<boolean>;
export type MutationCapabilityChecker = (kind: OutboxMutationKind, scope: ConfirmedScope) => boolean;
export type ScopeCurrentChecker = (scope: ConfirmedScope) => boolean;

type SyncListener = (summary: {syncing: boolean; lastRunAt: number | null}) => void;

class OfflineSyncEngineImpl {
  private executor: ApprovalSyncExecutor | null = null;
  private readonly kindExecutors = new Map<OutboxMutationKind, KindSyncExecutor>();
  private revalidator: ScopeRevalidator | null = null;
  private capabilityChecker: MutationCapabilityChecker | null = null;
  private scopeChecker: ScopeCurrentChecker | null = null;
  private inFlight: Promise<void> | null = null;
  private inFlightEpoch: number | null = null;
  private unsubscribeNetInfo: (() => void) | null = null;
  private syncing = false;
  private lastRunAt: number | null = null;
  private readonly listeners = new Set<SyncListener>();

  configure(config: {
    executor: ApprovalSyncExecutor;
    revalidator: ScopeRevalidator;
    canExecuteKind?: MutationCapabilityChecker;
    isScopeCurrent?: ScopeCurrentChecker;
  }): void {
    this.executor = config.executor;
    this.revalidator = config.revalidator;
    this.capabilityChecker = config.canExecuteKind ?? null;
    this.scopeChecker = config.isScopeCurrent ?? null;
  }

  /** Registers the executor for one non-approval kind. Revalidation still comes from `configure`. */
  registerKind(kind: Exclude<OutboxMutationKind, 'approval.decision'>, executor: KindSyncExecutor): void {
    this.kindExecutors.set(kind, executor);
  }

  private executorFor(kind: OutboxMutationKind): KindSyncExecutor | null {
    if (kind === 'approval.decision') {
      return this.executor;
    }
    return this.kindExecutors.get(kind) ?? null;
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
      if (isNetStateOnline(state)) {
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

  private scopeMatches(scope: ConfirmedScope): boolean {
    return this.scopeChecker == null || this.scopeChecker(scope);
  }

  async flushScope(
    scope: ConfirmedScope,
    options?: {ignoreBackoff?: boolean | undefined},
  ): Promise<void> {
    if (this.inFlight != null && this.inFlightEpoch === scope.epoch) {
      return this.inFlight;
    }
    const previous = this.inFlight;
    this.inFlightEpoch = scope.epoch;
    const next = (async () => {
      if (previous != null) {
        await previous.catch(() => undefined);
      }
      if (!this.scopeMatches(scope)) {
        return;
      }
      await this.runFlush(scope, options);
    })().finally(() => {
      if (this.inFlight === next) {
        this.inFlight = null;
        this.inFlightEpoch = null;
      }
    });
    this.inFlight = next;
    return next;
  }

  private async runFlush(
    scope: ConfirmedScope,
    options?: {ignoreBackoff?: boolean | undefined},
  ): Promise<void> {
    if (this.revalidator == null || !this.scopeMatches(scope)) {
      return;
    }
    await outboxQueue.ensureLoaded();
    if (!this.scopeMatches(scope)) {
      return;
    }
    const nowMs = Date.now();
    const pending = outboxQueue
      .getForScope(scope)
      .filter(
        item =>
          item.status === 'queued' &&
          item.accountId === scope.accountId &&
          item.workspaceId === scope.workspaceId &&
          item.organizationId === scope.organizationId &&
          (options?.ignoreBackoff ||
            item.nextRetryAt == null ||
            !Number.isFinite(Date.parse(item.nextRetryAt)) ||
            Date.parse(item.nextRetryAt) <= nowMs) &&
          this.executorFor(item.kind) != null,
      );

    if (pending.length === 0) {
      return;
    }

    this.syncing = true;
    this.emit();

    try {
      const stillValid = await this.revalidator(scope);
      if (!stillValid || !this.scopeMatches(scope)) {
        return;
      }

      let attendanceHaltedInScope = false;
      const scopeAttendance = outboxQueue
        .getForScope(scope)
        .filter(i => i.kind === 'attendance.punch');

      for (const item of pending) {
        if (!this.scopeMatches(scope)) {
          break;
        }
        if (
          item.accountId !== scope.accountId ||
          item.workspaceId !== scope.workspaceId ||
          item.organizationId !== scope.organizationId
        ) {
          continue;
        }
        if (item.kind === 'attendance.punch' && attendanceHaltedInScope) {
          continue;
        }
        if (item.kind === 'attendance.punch') {
          const itemIdx = scopeAttendance.findIndex(a => a.localMutationId === item.localMutationId);
          const isDependentPunch =
            item.payload.eventType === 'CHECK_OUT' ||
            item.payload.eventType === 'BREAK_START' ||
            item.payload.eventType === 'BREAK_END';
          const hasUnresolvedPredecessor =
            isDependentPunch &&
            scopeAttendance
              .slice(0, itemIdx >= 0 ? itemIdx : undefined)
              .some(
                prev =>
                  prev.status === 'failed' ||
                  prev.status === 'conflict' ||
                  prev.status === 'expired' ||
                  prev.status === 'auth_required',
              );
          if (hasUnresolvedPredecessor) {
            attendanceHaltedInScope = true;
            continue;
          }
        }
        if (this.capabilityChecker != null && !this.capabilityChecker(item.kind, scope)) {
          await outboxQueue.updateStatus(item.localMutationId, 'failed', {
            conflictCode: 'PERMISSION_REVOKED',
            lastError: 'Your permission for this action changed before it could sync.',
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
          continue;
        }
        const executor = this.executorFor(item.kind);
        if (executor == null) {
          await outboxQueue.updateStatus(item.localMutationId, 'queued');
          continue;
        }
        await outboxQueue.updateStatus(item.localMutationId, 'syncing', {
          lastAttemptAt: new Date().toISOString(),
        });

        let result: SyncHandlerOutcome;
        try {
          result = await executor(scope, item);
        } catch (err) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Interrupted before synchronization completed.';
          const nextRetries = (item.retryCount ?? 0) + 1;
          await outboxQueue.updateStatus(item.localMutationId, 'queued', {
            retryCount: nextRetries,
            lastAttemptAt: new Date().toISOString(),
            nextRetryAt: new Date(Date.now() + 15_000 * 2 ** Math.min(4, nextRetries - 1)).toISOString(),
            lastError: message,
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
          break;
        }

        if (result.outcome === 'succeeded') {
          if (item.kind === 'attendance.punch') {
            await outboxQueue.recordSyncedReceipt({
              idempotencyKey: item.idempotencyKey,
              clientEventId: item.payload.clientEventId,
              eventType: item.payload.eventType,
              occurredAt: item.payload.occurredAt,
              syncedAt: new Date().toISOString(),
              outcome: result.syncOutcome ?? 'SYNCED',
              serverDateKey: result.serverDateKey,
              verificationStatus: result.verificationStatus,
              accountId: item.accountId,
              workspaceId: item.workspaceId,
              organizationId: item.organizationId,
            });
          }
          await outboxQueue.remove(item.localMutationId);
          if (!this.scopeMatches(scope)) {
            break;
          }
        } else if (result.outcome === 'expired') {
          await outboxQueue.updateStatus(item.localMutationId, 'expired', {
            conflictCode: result.code ?? 'OFFLINE_EVENT_EXPIRED',
            lastError: result.message ?? 'Offline capture exceeded policy retention window.',
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
        } else if (result.outcome === 'conflict') {
          await outboxQueue.updateStatus(item.localMutationId, 'conflict', {
            conflictCode: result.code,
            lastError: result.message ?? 'The server state changed before this queued change synced.',
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
        } else if (result.outcome === 'reauth_required') {
          await outboxQueue.updateStatus(item.localMutationId, 'auth_required', {
            conflictCode: 'REAUTH_REQUIRED',
            lastError: result.message ?? 'Fresh authentication is required to submit this queued change.',
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
          break;
        } else if (result.outcome === 'retry_later') {
          const nextRetries = (item.retryCount ?? 0) + 1;
          const maxAutoRetries = 8;
          if (item.kind === 'attendance.punch' && nextRetries > maxAutoRetries) {
            await outboxQueue.updateStatus(item.localMutationId, 'failed', {
              conflictCode: 'RETRY_LIMIT_EXCEEDED',
              retryCount: nextRetries,
              lastAttemptAt: new Date().toISOString(),
              lastError:
                result.message ??
                'Automatic sync retry limit reached. Review connectivity and tap Retry manually.',
            });
            attendanceHaltedInScope = true;
            break;
          }
          const backoffMs = Math.min(240_000, 15_000 * 2 ** Math.min(4, Math.max(0, nextRetries - 1)));
          await outboxQueue.updateStatus(item.localMutationId, 'queued', {
            retryCount: nextRetries,
            lastAttemptAt: new Date().toISOString(),
            nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
            lastError: result.message,
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
          break;
        } else {
          await outboxQueue.updateStatus(item.localMutationId, 'failed', {
            conflictCode: result.code,
            lastError: result.message ?? 'Could not synchronize this queued change.',
          });
          if (item.kind === 'attendance.punch') {
            attendanceHaltedInScope = true;
          }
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
