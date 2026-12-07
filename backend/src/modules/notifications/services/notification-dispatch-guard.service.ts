import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { normalizeNotificationEventKey } from '../constants/notification-event-registry';

/**
 * Last checks a queued delivery must pass right before it is handed to a provider (Part 5A §11, §23).
 *
 * The engine already rechecks the recipient's account, workspace membership, workspace status and access to the
 * target before sending. This guard adds the two checks that can change while a delivery waits in the queue,
 * in quiet hours or for a retry:
 *  - consent: the recipient opted out of the channel after the delivery was queued;
 *  - relevance: a reminder, overdue or pending notice whose subject has since been finished, decided or removed.
 */

export type GuardedResource = 'TASK' | 'APPROVAL' | 'PROJECT' | 'MILESTONE';

/** Event keys that only make sense while their subject is still open. */
export const RELEVANCE_RULES: Readonly<Record<string, GuardedResource>> = {
  'task.due_soon': 'TASK',
  'task.due_today': 'TASK',
  'task.overdue': 'TASK',
  'task.reminder.triggered': 'TASK',
  'approval.pending': 'APPROVAL',
  'approval.reminder': 'APPROVAL',
  'approval.escalated': 'APPROVAL',
  'approval.overdue': 'APPROVAL',
  'project.overdue': 'PROJECT',
  'milestone.overdue': 'MILESTONE',
};

/** Approval states in which nobody still has to act. */
export const FINAL_APPROVAL_STATUSES = new Set([
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
  'WITHDRAWN',
]);
const CLOSED_PROJECT_STATUSES = new Set(['COMPLETED', 'ARCHIVED', 'CANCELLED']);
const CLOSED_MILESTONE_STATUSES = new Set(['COMPLETED', 'ACHIEVED', 'CANCELLED', 'MISSED']);
const CLOSED_TASK_CATEGORIES = new Set(['DONE', 'CANCELLED']);

/** The state of a guarded resource as read just before sending; `null` when it no longer exists. */
export type ResourceSnapshot =
  | {
      kind: 'TASK';
      deleted: boolean;
      archived: boolean;
      completed: boolean;
      statusCategory: string | null;
    }
  | { kind: 'APPROVAL'; status: string }
  | { kind: 'PROJECT'; status: string; deleted: boolean; archived: boolean }
  | { kind: 'MILESTONE'; status: string }
  | null;

/** Pure decision: does a notice of this event still apply to the resource as it is now? */
export function isEventStillRelevant(
  eventKey: string,
  snapshot: ResourceSnapshot,
): { relevant: boolean; reason?: string } {
  const kind = RELEVANCE_RULES[eventKey];
  if (!kind) return { relevant: true };
  if (!snapshot) return { relevant: false, reason: `${kind}_NOT_FOUND` };
  switch (snapshot.kind) {
    case 'TASK':
      if (snapshot.deleted) return { relevant: false, reason: 'TASK_DELETED' };
      if (snapshot.archived) return { relevant: false, reason: 'TASK_ARCHIVED' };
      if (
        snapshot.completed ||
        CLOSED_TASK_CATEGORIES.has(String(snapshot.statusCategory || '').toUpperCase())
      ) {
        return { relevant: false, reason: 'TASK_CLOSED' };
      }
      return { relevant: true };
    case 'APPROVAL':
      return FINAL_APPROVAL_STATUSES.has(String(snapshot.status).toUpperCase())
        ? { relevant: false, reason: 'APPROVAL_DECIDED' }
        : { relevant: true };
    case 'PROJECT':
      if (
        snapshot.deleted ||
        snapshot.archived ||
        CLOSED_PROJECT_STATUSES.has(String(snapshot.status).toUpperCase())
      ) {
        return { relevant: false, reason: 'PROJECT_CLOSED' };
      }
      return { relevant: true };
    case 'MILESTONE':
      return CLOSED_MILESTONE_STATUSES.has(String(snapshot.status).toUpperCase())
        ? { relevant: false, reason: 'MILESTONE_CLOSED' }
        : { relevant: true };
  }
}

/** Pure decision: is there an opt-out that covers this channel, workspace and category? */
export function findBlockingOptOut(
  consents: Array<{
    scopeKey: string;
    channel: string;
    category: string;
    status: string;
    source?: string | null;
  }>,
  target: { channel: string; workspaceId: string | null; category: string | null },
): { blocked: boolean; source?: string } {
  if (target.channel === 'IN_APP') return { blocked: false };
  const scopes = new Set(['GLOBAL', ...(target.workspaceId ? [target.workspaceId] : [])]);
  const categories = new Set(['ALL', ...(target.category ? [target.category] : [])]);
  const hit = consents.find(
    (c) =>
      c.status === 'OPTED_OUT' &&
      c.channel === target.channel &&
      scopes.has(c.scopeKey) &&
      categories.has(c.category),
  );
  return hit ? { blocked: true, source: hit.source || undefined } : { blocked: false };
}

export type DispatchVerdict =
  { ok: true } | { ok: false; category: 'CONSENT' | 'RELEVANCE'; code: string; message: string };

@Injectable()
export class NotificationDispatchGuardService {
  constructor(private readonly prisma: PrismaService) {}

  async check(
    row: {
      channel: string;
      eventKey: string;
      userId: string | null;
      workspaceId: string | null;
      resourceType: string | null;
      resourceId: string | null;
    },
    payload: { category?: string | null },
  ): Promise<DispatchVerdict> {
    if (row.userId && row.channel !== 'IN_APP') {
      const consents = await this.prisma.notificationConsent.findMany({
        where: { userId: row.userId, channel: row.channel, status: 'OPTED_OUT' },
        select: { scopeKey: true, channel: true, category: true, status: true, source: true },
      });
      const optOut = findBlockingOptOut(consents, {
        channel: row.channel,
        workspaceId: row.workspaceId,
        category: payload.category || null,
      });
      if (optOut.blocked) {
        return {
          ok: false,
          category: 'CONSENT',
          code: 'CONSENT_REVOKED_BEFORE_DELIVERY',
          message: `The recipient opted out of ${row.channel} after this message was queued.`,
        };
      }
    }

    const eventKey = normalizeNotificationEventKey(row.eventKey);
    const kind = RELEVANCE_RULES[eventKey];
    // Only when the delivery points at that kind of record: a milestone notice filed under its project id must not
    // be looked up in the milestone table and wrongly reported as missing.
    if (kind && row.resourceId && String(row.resourceType || '').toUpperCase() === kind) {
      const snapshot = await this.snapshot(kind, row.resourceId, row.workspaceId);
      const verdict = isEventStillRelevant(eventKey, snapshot);
      if (!verdict.relevant) {
        return {
          ok: false,
          category: 'RELEVANCE',
          code: 'EVENT_NO_LONGER_RELEVANT',
          message: `Not sent: ${verdict.reason?.toLowerCase().replace(/_/g, ' ')} before delivery.`,
        };
      }
    }
    return { ok: true };
  }

  /** Reads the current state, scoped to the delivery's workspace so a foreign id never matches. */
  private async snapshot(
    kind: GuardedResource,
    id: string,
    workspaceId: string | null,
  ): Promise<ResourceSnapshot> {
    const ws = workspaceId ? { workspaceId } : {};
    switch (kind) {
      case 'TASK': {
        const t = await this.prisma.task.findFirst({
          where: { id, ...ws },
          select: {
            deletedAt: true,
            isArchived: true,
            archivedAt: true,
            completedAt: true,
            status: { select: { category: true } },
          },
        });
        return t
          ? {
              kind: 'TASK',
              deleted: Boolean(t.deletedAt),
              archived: Boolean(t.isArchived || t.archivedAt),
              completed: Boolean(t.completedAt),
              statusCategory: t.status?.category ?? null,
            }
          : null;
      }
      case 'APPROVAL': {
        const a = await this.prisma.approvalRequest.findFirst({
          where: { id, ...ws },
          select: { status: true },
        });
        return a ? { kind: 'APPROVAL', status: a.status } : null;
      }
      case 'PROJECT': {
        const p = await this.prisma.project.findFirst({
          where: { id, ...ws },
          select: { status: true, deletedAt: true, archivedAt: true },
        });
        return p
          ? {
              kind: 'PROJECT',
              status: p.status,
              deleted: Boolean(p.deletedAt),
              archived: Boolean(p.archivedAt),
            }
          : null;
      }
      case 'MILESTONE': {
        const m = await this.prisma.milestone.findFirst({
          where: { id, ...ws },
          select: { status: true },
        });
        return m ? { kind: 'MILESTONE', status: m.status } : null;
      }
    }
  }
}
