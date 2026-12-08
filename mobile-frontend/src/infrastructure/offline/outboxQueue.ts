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
const RECEIPTS_KEY = '@atmp/offline_sync_receipts/v1';

export type OutboxItemStatus = 'queued' | 'syncing' | 'conflict' | 'failed' | 'expired';

export interface SyncedReceipt {
  readonly idempotencyKey: string;
  readonly clientEventId: string;
  readonly eventType: AttendancePunchPayload['eventType'];
  readonly occurredAt: string;
  readonly syncedAt: string;
  readonly outcome: 'SYNCED' | 'DUPLICATE_IDEMPOTENT';
  readonly serverDateKey?: string | undefined;
  readonly verificationStatus?: string | undefined;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly organizationId: string | null;
}

/**
 * Allowlisted queued writes. Approval decisions (Part 8); task comments and
 * simple task field edits (repo unit 10, DEC-133); checklist item toggles and
 * item reorders (repo unit 11, DEC-137). Bulk actions, moves,
 * assignee changes and uploads are never queued.
 */
export type OutboxMutationKind =
  | 'approval.decision'
  | 'task.comment'
  | 'task.patch'
  | 'checklist.toggle'
  | 'checklist.reorder'
  | 'project.comment'
  | 'milestone.status'
  | 'notification.action'
  | 'location.reading'
  | 'attendance.punch';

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

/** A project discussion comment written offline (repo unit 12). */
export interface ProjectCommentPayload {
  readonly projectId: string;
  readonly content: string;
}

/** A milestone status change made offline, with the status it was changed from (repo unit 12). */
export interface MilestoneStatusPayload {
  readonly projectId: string;
  readonly milestoneId: string;
  readonly status: string;
  readonly fromStatus: string;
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
export type ProjectCommentOutboxMutation = OutboxBase & {readonly kind: 'project.comment'; readonly payload: ProjectCommentPayload};
export type MilestoneStatusOutboxMutation = OutboxBase & {readonly kind: 'milestone.status'; readonly payload: MilestoneStatusPayload};
/** Repo unit 13: idempotent inbox actions only (DEC-149). */
export interface NotificationActionPayload {
  readonly notificationId: string;
  readonly action: 'read' | 'archive';
}
export type NotificationActionOutboxMutation = OutboxBase & {readonly kind: 'notification.action'; readonly payload: NotificationActionPayload};
/**
 * A location reading taken while offline, for a task whose rules accept late
 * readings for review. The server records it as PENDING_REVIEW (never verified)
 * if it arrives too late. Coordinates stay on the device only until it syncs.
 */
export interface LocationReadingPayload {
  readonly taskId: string;
  readonly phase: 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';
  readonly checkpointId?: string | undefined;
  readonly clientEventId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyMeters: number;
  readonly capturedAt: string;
  readonly deviceSource: 'MOBILE' | 'BROWSER';
  readonly isMocked?: boolean | undefined;
}
export type LocationReadingOutboxMutation = OutboxBase & {readonly kind: 'location.reading'; readonly payload: LocationReadingPayload};
export interface AttendancePunchPayload {
  readonly eventType:
    | 'CHECK_IN'
    | 'CHECK_OUT'
    | 'BREAK_START'
    | 'BREAK_END'
    | 'WORK_MODE_SWITCH'
    | 'FIELD_VISIT_CHECK_IN'
    | 'FIELD_VISIT_COMPLETE';
  readonly occurredAt: string;
  readonly clientEventId: string;
  readonly workMode?: 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD' | undefined;
  readonly notes?: string | undefined;
  readonly latitude?: number | undefined;
  readonly longitude?: number | undefined;
  readonly accuracyMeters?: number | undefined;
  readonly isMocked?: boolean | undefined;
  readonly clientRecordedAt?: string | undefined;
  readonly qrToken?: string | undefined;
  readonly selfieAssetId?: string | undefined;
  readonly captureChallengeId?: string | undefined;
  readonly accessibilityFallback?: boolean | undefined;
  readonly accessibilityReason?: string | undefined;
  readonly deviceId?: string | undefined;
  readonly platform?: string | undefined;
  readonly locationId?: string | undefined;
  readonly fieldVisitId?: string | undefined;
  readonly sessionType?: string | undefined;
  readonly isPayableTravel?: boolean | undefined;
  readonly visitOutcome?: string | undefined;
  readonly breakCategory?: 'LUNCH' | 'TEA' | 'PERSONAL' | 'REST' | undefined;
}
export type AttendancePunchOutboxMutation = OutboxBase & {readonly kind: 'attendance.punch'; readonly payload: AttendancePunchPayload};
export type OutboxMutation =
  | AttendancePunchOutboxMutation
  | LocationReadingOutboxMutation
  | NotificationActionOutboxMutation
  | ProjectCommentOutboxMutation
  | MilestoneStatusOutboxMutation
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
  private receipts: SyncedReceipt[] = [];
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
    const [raw, rawReceipts] = await Promise.all([
      getPersistentStorage().getItem(OUTBOX_KEY),
      getPersistentStorage().getItem(RECEIPTS_KEY),
    ]);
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
    if (rawReceipts != null) {
      try {
        const parsedReceipts = JSON.parse(rawReceipts) as SyncedReceipt[];
        if (Array.isArray(parsedReceipts)) {
          this.receipts = parsedReceipts.slice(0, 50);
        }
      } catch {
        this.receipts = [];
      }
    }
    this.loaded = true;
    return [...this.items];
  }

  private async persist(): Promise<void> {
    await getPersistentStorage().setItem(OUTBOX_KEY, JSON.stringify(this.items));
    this.notify();
  }

  private async persistReceipts(): Promise<void> {
    await getPersistentStorage().setItem(RECEIPTS_KEY, JSON.stringify(this.receipts.slice(0, 50)));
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

  /** Queues one offline location reading; one per task + phase + checkpoint (a newer one replaces it). */
  async enqueueLocationReading(scope: ConfirmedScope, payload: LocationReadingPayload): Promise<LocationReadingOutboxMutation> {
    await this.ensureLoaded();
    this.items = this.items.filter(
      i =>
        !(
          i.kind === 'location.reading' &&
          i.status === 'queued' &&
          i.accountId === scope.accountId &&
          i.workspaceId === scope.workspaceId &&
          i.payload.taskId === payload.taskId &&
          i.payload.phase === payload.phase &&
          i.payload.checkpointId === payload.checkpointId
        ),
    );
    const entry: LocationReadingOutboxMutation = {...this.baseFor(scope), kind: 'location.reading', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /** Queues an offline attendance punch preserving exact client occurredAt timestamp & idempotency key. */
  async enqueueAttendancePunch(
    scope: ConfirmedScope,
    payload: AttendancePunchPayload,
    options?: {idempotencyKey?: string | undefined},
  ): Promise<AttendancePunchOutboxMutation> {
    await this.ensureLoaded();
    const base = this.baseFor(scope);
    const entry: AttendancePunchOutboxMutation = {
      ...base,
      idempotencyKey: options?.idempotencyKey ?? base.idempotencyKey,
      kind: 'attendance.punch',
      payload,
    };
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /** Queues a project discussion comment (repo unit 12). */
  async enqueueProjectComment(scope: ConfirmedScope, payload: ProjectCommentPayload): Promise<ProjectCommentOutboxMutation> {
    await this.ensureLoaded();
    const entry: ProjectCommentOutboxMutation = {...this.baseFor(scope), kind: 'project.comment', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /** Repo unit 13: one queued entry per notification + action (repeats are no-ops). */
  async enqueueNotificationAction(scope: ConfirmedScope, payload: NotificationActionPayload): Promise<NotificationActionOutboxMutation> {
    await this.ensureLoaded();
    const existing = this.items.find(
      (i): i is NotificationActionOutboxMutation =>
        i.kind === 'notification.action' && i.status === 'queued' && i.accountId === scope.accountId && i.payload.notificationId === payload.notificationId && i.payload.action === payload.action,
    );
    if (existing != null) {
      return existing;
    }
    const entry: NotificationActionOutboxMutation = {...this.baseFor(scope), kind: 'notification.action', payload};
    this.items = [...this.items, entry];
    await this.persist();
    return entry;
  }

  /** Queues a milestone status change; a newer change of the same milestone replaces it but keeps the original from-status. */
  async enqueueMilestoneStatus(scope: ConfirmedScope, payload: MilestoneStatusPayload): Promise<MilestoneStatusOutboxMutation> {
    await this.ensureLoaded();
    const prior = this.items.find(
      (i): i is MilestoneStatusOutboxMutation =>
        i.kind === 'milestone.status' && i.status === 'queued' && i.accountId === scope.accountId && i.workspaceId === scope.workspaceId && i.payload.milestoneId === payload.milestoneId,
    );
    this.items = this.items.filter(i => i !== prior);
    const entry: MilestoneStatusOutboxMutation = {
      ...this.baseFor(scope),
      kind: 'milestone.status',
      payload: {...payload, fromStatus: prior?.payload.fromStatus ?? payload.fromStatus},
    };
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

  getReceiptsForScope(scope: ConfirmedScope): ReadonlyArray<SyncedReceipt> {
    return this.receipts.filter(
      r =>
        r.accountId === scope.accountId &&
        r.workspaceId === scope.workspaceId &&
        r.organizationId === scope.organizationId,
    );
  }

  async recordSyncedReceipt(receipt: SyncedReceipt): Promise<void> {
    await this.ensureLoaded();
    const filtered = this.receipts.filter(r => r.idempotencyKey !== receipt.idempotencyKey);
    this.receipts = [receipt, ...filtered].slice(0, 50);
    await this.persistReceipts();
  }

  async expireStaleAttendanceForScope(scope: ConfirmedScope, maxAgeHours: number, nowMs = Date.now()): Promise<number> {
    await this.ensureLoaded();
    const maxAgeMs = Math.max(1, maxAgeHours) * 3_600_000;
    let changed = 0;
    this.items = this.items.map(item => {
      if (
        item.kind === 'attendance.punch' &&
        item.accountId === scope.accountId &&
        item.workspaceId === scope.workspaceId &&
        item.organizationId === scope.organizationId &&
        item.status === 'queued'
      ) {
        const occ = Date.parse(item.payload.occurredAt);
        if (Number.isFinite(occ) && nowMs - occ > maxAgeMs) {
          changed += 1;
          return {
            ...item,
            status: 'expired' as const,
            conflictCode: 'OFFLINE_EVENT_EXPIRED',
            lastError: `Offline evidence exceeded policy window (${maxAgeHours}h). Submit a regularization request instead.`,
          };
        }
      }
      return item;
    });
    if (changed > 0) {
      await this.persist();
    }
    return changed;
  }

  async clearForAccount(accountId: string): Promise<void> {
    await this.ensureLoaded();
    this.items = this.items.filter(item => item.accountId !== accountId);
    this.receipts = this.receipts.filter(r => r.accountId !== accountId);
    await Promise.all([
      getPersistentStorage().setItem(OUTBOX_KEY, JSON.stringify(this.items)),
      getPersistentStorage().setItem(RECEIPTS_KEY, JSON.stringify(this.receipts)),
    ]);
    this.notify();
  }

  async __resetForTests(): Promise<void> {
    this.items = [];
    this.receipts = [];
    this.loaded = true;
    await Promise.all([
      getPersistentStorage().setItem(OUTBOX_KEY, JSON.stringify(this.items)),
      getPersistentStorage().setItem(RECEIPTS_KEY, JSON.stringify(this.receipts)),
    ]);
    this.notify();
  }
}

export const outboxQueue = new OfflineOutboxQueueImpl();
