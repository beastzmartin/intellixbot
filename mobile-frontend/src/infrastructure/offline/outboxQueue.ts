/**
 * Persistent FIFO offline outbox for idempotent mutations (e.g. approval decisions).
 *
 * Strictly scoped by accountId + workspaceId + organizationId.
 * Never claims confirmation before the server responds; surfaces conflict/failure
 * states explicitly for user review.
 */

import type {ConfirmedScope} from '../../features/workspaces/types';

import {getPersistentStorage} from './storageAdapter';

const OUTBOX_KEY = '@atmp/offline_outbox/v1';

export type OutboxItemStatus = 'queued' | 'syncing' | 'conflict' | 'failed';

export type OutboxMutationKind = 'approval.decision';

export interface ApprovalDecisionPayload {
  readonly approvalId: string;
  readonly stageId?: string | undefined;
  readonly submissionVersion?: number | undefined;
  readonly decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES';
  readonly comment?: string | undefined;
  readonly checklist?: ReadonlyArray<string> | undefined;
}

export interface OutboxMutation {
  readonly localMutationId: string;
  readonly idempotencyKey: string;
  readonly kind: OutboxMutationKind;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly organizationId: string | null;
  readonly queuedAt: string;
  readonly status: OutboxItemStatus;
  readonly lastError?: string | undefined;
  readonly conflictCode?: string | undefined;
  readonly payload: ApprovalDecisionPayload;
}

type OutboxListener = (items: ReadonlyArray<OutboxMutation>) => void;

export function generateUuidV4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const rand = (Math.random() * 16) | 0;
    const val = ch === 'x' ? rand : (rand & 0x3) | 0x8;
    return val.toString(16);
  });
}

class OfflineOutboxQueueImpl {
  private items: OutboxMutation[] = [];
  private loaded = false;
  private readonly listeners = new Set<OutboxListener>();

  private notify(): void {
    const snapshot = [...this.items];
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  async ensureLoaded(): Promise<ReadonlyArray<OutboxMutation>> {
    if (this.loaded) {
      return [...this.items];
    }
    const raw = await getPersistentStorage().getItem(OUTBOX_KEY);
    if (raw != null) {
      try {
        const parsed = JSON.parse(raw) as OutboxMutation[];
        if (Array.isArray(parsed)) {
          // Reset any leftover 'syncing' status after app termination back to 'queued'
          this.items = parsed.map(item =>
            item.status === 'syncing' ? {...item, status: 'queued'} : item,
          );
        }
      } catch {
        this.items = [];
      }
    }
    this.loaded = true;
    return [...this.items];
  }

  private async persist(): Promise<void> {
    await getPersistentStorage().setItem(OUTBOX_KEY, JSON.stringify(this.items));
    this.notify();
  }

  subscribe(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getForScope(scope: ConfirmedScope): ReadonlyArray<OutboxMutation> {
    return this.items.filter(
      item =>
        item.accountId === scope.accountId &&
        item.workspaceId === scope.workspaceId &&
        item.organizationId === scope.organizationId,
    );
  }

  async enqueueApprovalDecision(
    scope: ConfirmedScope,
    payload: ApprovalDecisionPayload,
  ): Promise<OutboxMutation> {
    await this.ensureLoaded();
    // Prevent duplicate queued decision for the same approval + stage in the same scope
    const duplicate = this.items.find(
      item =>
        item.accountId === scope.accountId &&
        item.workspaceId === scope.workspaceId &&
        item.payload.approvalId === payload.approvalId &&
        item.payload.stageId === payload.stageId &&
        (item.status === 'queued' || item.status === 'syncing'),
    );
    if (duplicate != null) {
      return duplicate;
    }

    const entry: OutboxMutation = {
      localMutationId: generateUuidV4(),
      idempotencyKey: generateUuidV4(),
      kind: 'approval.decision',
      accountId: scope.accountId,
      workspaceId: scope.workspaceId,
      organizationId: scope.organizationId,
      queuedAt: new Date().toISOString(),
      status: 'queued',
      payload,
    };
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  async updateStatus(
    localMutationId: string,
    status: OutboxItemStatus,
    details?: {lastError?: string | undefined; conflictCode?: string | undefined},
  ): Promise<void> {
    await this.ensureLoaded();
    this.items = this.items.map(item =>
      item.localMutationId === localMutationId
        ? {
            ...item,
            status,
            lastError: details?.lastError,
            conflictCode: details?.conflictCode,
          }
        : item,
    );
    await this.persist();
  }

  async remove(localMutationId: string): Promise<void> {
    await this.ensureLoaded();
    this.items = this.items.filter(item => item.localMutationId !== localMutationId);
    await this.persist();
  }

  async clearForAccount(accountId: string): Promise<void> {
    await this.ensureLoaded();
    this.items = this.items.filter(item => item.accountId !== accountId);
    await this.persist();
  }

  async __resetForTests(): Promise<void> {
    this.items = [];
    this.loaded = true;
    await this.persist();
  }
}

export const outboxQueue = new OfflineOutboxQueueImpl();
