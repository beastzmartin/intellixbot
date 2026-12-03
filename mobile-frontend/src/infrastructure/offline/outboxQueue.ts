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

/**
 * Allowlisted queued writes. Approval decisions (Part 8); task comments and
 * simple task field edits (repo unit 10, DEC-133); checklist item toggles and
 * item reorders (repo unit 11, DEC-137). Bulk actions, moves,
 * assignee changes and uploads are never queued.
 */
export type OutboxMutationKind = 'approval.decision' | 'task.comment' | 'task.patch' | 'checklist.toggle' | 'checklist.reorder';

export interface ApprovalDecisionPayload {
  readonly approvalId: string;
  readonly stageId?: string | undefined;
  readonly submissionVersion?: number | undefined;
  readonly decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES';
  readonly comment?: string | undefined;
  readonly checklist?: ReadonlyArray<string> | undefined;
}

/** A comment typed offline. `content` is already mention-encoded (`@<userId>`). */
export interface TaskCommentPayload {
  readonly taskId: string;
  readonly content: string;
  readonly parentCommentId?: string | undefined;
}

/**
 * A simple-field PATCH (title, description, priority, status, dates, estimate)
 * against the version the person edited. Replay sends the same
 * `expectedVersion`, so a task changed meanwhile answers 409 and is shown as a
 * conflict instead of being overwritten.
 */
export interface TaskPatchPayload {
  readonly taskId: string;
  readonly expectedVersion: number;
  readonly patch: Readonly<Record<string, string | number | boolean | null>>;
}

/** A checklist tick / untick made offline (repo unit 11). */
export interface ChecklistTogglePayload {
  readonly taskId: string;
  readonly checklistId: string;
  readonly itemId: string;
  readonly isCompleted: boolean;
}

/** A checklist item reorder made offline: the complete active item list in the wanted order. */
export interface ChecklistReorderPayload {
  readonly taskId: string;
  readonly checklistId: string;
  readonly orderedItemIds: ReadonlyArray<string>;
}

interface OutboxBase {
  readonly localMutationId: string;
  readonly idempotencyKey: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly organizationId: string | null;
  readonly queuedAt: string;
  readonly status: OutboxItemStatus;
  readonly lastError?: string | undefined;
  readonly conflictCode?: string | undefined;
}

export type ApprovalOutboxMutation = OutboxBase & {readonly kind: 'approval.decision'; readonly payload: ApprovalDecisionPayload};
export type TaskCommentOutboxMutation = OutboxBase & {readonly kind: 'task.comment'; readonly payload: TaskCommentPayload};
export type TaskPatchOutboxMutation = OutboxBase & {readonly kind: 'task.patch'; readonly payload: TaskPatchPayload};
export type ChecklistToggleOutboxMutation = OutboxBase & {readonly kind: 'checklist.toggle'; readonly payload: ChecklistTogglePayload};
export type ChecklistReorderOutboxMutation = OutboxBase & {readonly kind: 'checklist.reorder'; readonly payload: ChecklistReorderPayload};
export type OutboxMutation =
  | ApprovalOutboxMutation
  | TaskCommentOutboxMutation
  | TaskPatchOutboxMutation
  | ChecklistToggleOutboxMutation
  | ChecklistReorderOutboxMutation;

/** Fields a queued task PATCH may carry (editDiff.ts SIMPLE_FIELD_KEYS + hasExplicitTime). */
export const QUEUEABLE_PATCH_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'description',
  'priority',
  'statusId',
  'dueDate',
  'isAllDay',
  'dueTimezone',
  'hasExplicitTime',
  'startDate',
  'estimatedMinutes',
]);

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
  ): Promise<ApprovalOutboxMutation> {
    await this.ensureLoaded();
    // Prevent duplicate queued decision for the same approval + stage in the same scope
    const duplicate = this.items.find(
      item =>
        item.kind === 'approval.decision' &&
        item.accountId === scope.accountId &&
        item.workspaceId === scope.workspaceId &&
        item.payload.approvalId === payload.approvalId &&
        item.payload.stageId === payload.stageId &&
        (item.status === 'queued' || item.status === 'syncing'),
    );
    if (duplicate != null && duplicate.kind === 'approval.decision') {
      return duplicate;
    }

    const entry: ApprovalOutboxMutation = {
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

  private baseFor(scope: ConfirmedScope): OutboxBase {
    return {
      localMutationId: generateUuidV4(),
      idempotencyKey: generateUuidV4(),
      accountId: scope.accountId,
      workspaceId: scope.workspaceId,
      organizationId: scope.organizationId,
      queuedAt: new Date().toISOString(),
      status: 'queued',
    };
  }

  /** Queues a comment written while offline (repo unit 10). */
  async enqueueTaskComment(scope: ConfirmedScope, payload: TaskCommentPayload): Promise<TaskCommentOutboxMutation> {
    await this.ensureLoaded();
    const entry: TaskCommentOutboxMutation = {...this.baseFor(scope), kind: 'task.comment', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /**
   * Queues a simple-field edit. Refuses any other field (moves, assignees,
   * labels stay online). A newer queued edit of the same task replaces the
   * older one only when both were made against the same version.
   */
  async enqueueTaskPatch(scope: ConfirmedScope, payload: TaskPatchPayload): Promise<TaskPatchOutboxMutation> {
    const keys = Object.keys(payload.patch);
    if (keys.length === 0 || keys.some(k => !QUEUEABLE_PATCH_FIELDS.has(k))) {
      throw new Error('OUTBOX_FIELD_NOT_QUEUEABLE: only simple task fields can be saved offline.');
    }
    await this.ensureLoaded();
    const existing = this.items.find(
      (item): item is TaskPatchOutboxMutation =>
        item.kind === 'task.patch' &&
        item.status === 'queued' &&
        item.accountId === scope.accountId &&
        item.workspaceId === scope.workspaceId &&
        item.payload.taskId === payload.taskId &&
        item.payload.expectedVersion === payload.expectedVersion,
    );
    if (existing != null) {
      const merged: TaskPatchOutboxMutation = {
        ...existing,
        payload: {...existing.payload, patch: {...existing.payload.patch, ...payload.patch}},
      };
      this.items = this.items.map(i => (i.localMutationId === existing.localMutationId ? merged : i));
      await this.persist();
      return merged;
    }
    const entry: TaskPatchOutboxMutation = {...this.baseFor(scope), kind: 'task.patch', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /**
   * Queues a checklist toggle. A later toggle of the same item replaces the
   * queued one (only the final wanted state matters).
   */
  async enqueueChecklistToggle(scope: ConfirmedScope, payload: ChecklistTogglePayload): Promise<ChecklistToggleOutboxMutation> {
    await this.ensureLoaded();
    this.items = this.items.filter(
      i => !(i.kind === 'checklist.toggle' && i.status === 'queued' && i.accountId === scope.accountId && i.workspaceId === scope.workspaceId && i.payload.itemId === payload.itemId),
    );
    const entry: ChecklistToggleOutboxMutation = {...this.baseFor(scope), kind: 'checklist.toggle', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /** Queues a checklist item reorder; a newer reorder of the same checklist replaces the queued one. */
  async enqueueChecklistReorder(scope: ConfirmedScope, payload: ChecklistReorderPayload): Promise<ChecklistReorderOutboxMutation> {
    if (payload.orderedItemIds.length === 0) {
      throw new Error('OUTBOX_EMPTY_REORDER');
    }
    await this.ensureLoaded();
    this.items = this.items.filter(
      i =>
        !(i.kind === 'checklist.reorder' && i.status === 'queued' && i.accountId === scope.accountId && i.workspaceId === scope.workspaceId && i.payload.checklistId === payload.checklistId),
    );
    const entry: ChecklistReorderOutboxMutation = {...this.baseFor(scope), kind: 'checklist.reorder', payload: {...payload, orderedItemIds: [...payload.orderedItemIds]}};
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
