import { Prisma } from '@prisma/client';
import { OutboxService } from '../../events/services/outbox.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PrismaService } from '../../../core/database/prisma.service';

export interface LifecycleCleanupResult {
  subordinateUserIds: string[];
  pendingSeatIds: string[];
  /** Paid module seats released by this departure (P0-3). */
  releasedModuleSeats: number;
  /** Open task assignments removed because the caller chose `openTasks: 'UNASSIGN'`. */
  unassignedOpenTasks: number;
  /** The user's remembered workspace after departure (another active one, or null). */
  nextActiveWorkspaceId: string | null;
}

/**
 * Collects currently pending internal approval seats held by `userId` in `workspaceId`
 * on active stages of open requests so they can be repaired post-commit.
 */
export async function findPendingApprovalSeatIds(
  db: Prisma.TransactionClient | PrismaService,
  workspaceId: string,
  userId: string,
): Promise<string[]> {
  const repo = (db as any).approvalStageApprover;
  if (typeof repo?.findMany !== 'function') return [];
  const rows: Array<{ id: string }> = await Promise.resolve(
    repo.findMany({
      where: {
        workspaceId,
        userId,
        status: 'PENDING',
        stage: {
          status: 'ACTIVE',
          request: { status: { in: ['PENDING', 'IN_REVIEW'] } },
        },
      },
      select: { id: true },
    }),
  ).catch(() => []);
  return Array.from(new Set((rows || []).map((r) => r.id)));
}

/**
 * Permanently cleans up a user's operational privileges and dangling hierarchy references
 * inside a single workspace while preserving historical records (tasks, comments, decisions, audit logs).
 */
export async function cleanupWorkspaceOperationalStateTx(
  tx: Prisma.TransactionClient,
  params: {
    workspaceId: string;
    targetUserId: string;
    actorId: string;
    membershipId?: string;
    reason: string;
    deleteMembershipRow?: boolean;
    outbox?: OutboxService;
    /**
     * Open (not DONE/CANCELLED, not deleted) task assignments of the departing person.
     * KEEP (default) leaves them visible as assigned to a former member; UNASSIGN removes them.
     * Completed work is always kept as history.
     */
    openTasks?: 'KEEP' | 'UNASSIGN';
  },
): Promise<LifecycleCleanupResult> {
  const { workspaceId, targetUserId, actorId, membershipId, reason, deleteMembershipRow, outbox } = params;
  const openTasks = params.openTasks || 'KEEP';
  const p = tx as any;
  const now = new Date();

  const subordinateSet = new Set<string>();
  if (typeof p.workspaceMembership?.findMany === 'function') {
    const subs: Array<{ userId: string }> = await Promise.resolve(
      p.workspaceMembership.findMany({
        where: { workspaceId, reportingManagerId: targetUserId },
        select: { userId: true },
      }),
    ).catch(() => []);
    (subs || []).forEach((s) => subordinateSet.add(s.userId));
  }
  if (typeof p.employee?.findMany === 'function') {
    const subs: Array<{ userId: string }> = await Promise.resolve(
      p.employee.findMany({
        where: { workspaceId, reportingManagerId: targetUserId, deletedAt: null },
        select: { userId: true },
      }),
    ).catch(() => []);
    (subs || []).forEach((s) => subordinateSet.add(s.userId));
  }

  const pendingSeatIds = await findPendingApprovalSeatIds(tx, workspaceId, targetUserId);

  if (deleteMembershipRow && membershipId) {
    await p.workspaceMembership?.delete?.({ where: { id: membershipId } });
  } else if (membershipId) {
    await p.workspaceMembership?.update?.({
      where: { id: membershipId },
      data: {
        status: 'REMOVED',
        removedAt: now,
        suspensionReason: reason,
        reportingManagerId: null,
        departmentId: null,
        permissionRevision: { increment: 1 },
      },
    });
  } else if (typeof p.workspaceMembership?.updateMany === 'function') {
    await p.workspaceMembership.updateMany({
      where: { workspaceId, userId: targetUserId, status: { not: 'REMOVED' } },
      data: {
        status: 'REMOVED',
        removedAt: now,
        suspensionReason: reason,
        reportingManagerId: null,
        departmentId: null,
        permissionRevision: { increment: 1 },
      },
    });
  }

  await p.employee
    ?.updateMany?.({
      where: { workspaceId, userId: targetUserId },
      data: { status: 'TERMINATED', reportingManagerId: null, departmentId: null },
    })
    ?.catch?.(() => null);

  // Clear stale subordinate reporting links inside this workspace only
  await p.workspaceMembership
    ?.updateMany?.({
      where: { workspaceId, reportingManagerId: targetUserId },
      data: { reportingManagerId: null },
    })
    ?.catch?.(() => null);
  await p.employee
    ?.updateMany?.({
      where: { workspaceId, reportingManagerId: targetUserId },
      data: { reportingManagerId: null },
    })
    ?.catch?.(() => null);
  await p.employeeReportingRelationship
    ?.deleteMany?.({
      where: { workspaceId, OR: [{ userId: targetUserId }, { managerUserId: targetUserId }] },
    })
    ?.catch?.(() => null);

  // Clear active department, role-assignment, and project memberships/delegations
  await p.department
    ?.updateMany?.({
      where: { workspaceId, managerId: targetUserId, deletedAt: null },
      data: { managerId: null },
    })
    ?.catch?.(() => null);
  await p.departmentRoleAssignment
    ?.deleteMany?.({ where: { workspaceId, userId: targetUserId } })
    ?.catch?.(() => null);
  await p.departmentMember
    ?.deleteMany?.({ where: { userId: targetUserId, department: { workspaceId } } })
    ?.catch?.(() => null);
  await p.projectRoleAssignment
    ?.deleteMany?.({ where: { workspaceId, userId: targetUserId } })
    ?.catch?.(() => null);
  await p.projectMember
    ?.deleteMany?.({ where: { workspaceId, userId: targetUserId } })
    ?.catch?.(() => null);
  await p.approvalDelegation
    ?.updateMany?.({
      where: {
        workspaceId,
        isActive: true,
        OR: [{ primaryUserId: targetUserId }, { backupUserId: targetUserId }],
      },
      data: { isActive: false, revokedAt: now },
    })
    ?.catch?.(() => null);

  // Paid modular seats follow membership: a person who left no longer occupies one (P0-3).
  // Suspension is not handled here; the scheduled `releaseInactive` sweep keeps its existing rule.
  const seatRelease = await p.moduleSeatAssignment
    ?.deleteMany?.({ where: { workspaceId, userId: targetUserId } })
    ?.catch?.(() => null);
  const releasedModuleSeats = Number(seatRelease?.count || 0);

  // Operational relationships scoped to this workspace (P2-3). Organization-wide teams stay.
  await p.teamMember
    ?.deleteMany?.({ where: { userId: targetUserId, team: { workspaceId } } })
    ?.catch?.(() => null);
  await p.taskWatcher
    ?.deleteMany?.({ where: { workspaceId, userId: targetUserId } })
    ?.catch?.(() => null);

  let unassignedOpenTasks = 0;
  if (openTasks === 'UNASSIGN') {
    const r = await p.taskAssignment
      ?.deleteMany?.({
        where: {
          workspaceId,
          userId: targetUserId,
          task: { deletedAt: null, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
        },
      })
      ?.catch?.(() => null);
    unassignedOpenTasks = Number(r?.count || 0);
  }

  // Never leave the person pointed at a workspace they can no longer open
  let nextActiveWorkspaceId: string | null = null;
  if (typeof p.userWorkspacePreference?.findUnique === 'function') {
    const pref = await Promise.resolve(
      p.userWorkspacePreference.findUnique({
        where: { userId: targetUserId },
        select: { lastActiveWorkspaceId: true },
      }),
    ).catch(() => null);
    nextActiveWorkspaceId = pref?.lastActiveWorkspaceId ?? null;
    if (pref && pref.lastActiveWorkspaceId === workspaceId) {
      const next = await Promise.resolve(
        p.workspaceMembership?.findFirst?.({
          where: {
            userId: targetUserId,
            status: 'ACTIVE',
            workspaceId: { not: workspaceId },
            workspace: { status: 'ACTIVE' },
          },
          orderBy: { updatedAt: 'desc' },
          select: { workspaceId: true },
        }),
      ).catch(() => null);
      nextActiveWorkspaceId = next?.workspaceId ?? null;
      await p.userWorkspacePreference
        ?.update?.({
          where: { userId: targetUserId },
          data: { lastActiveWorkspaceId: nextActiveWorkspaceId },
        })
        ?.catch?.(() => null);
    }
  }

  // Durable event stored inside the same transaction so workers / sockets react reliably after commit
  if (typeof outbox?.recordEvent === 'function' && typeof p.outboxEvent?.create === 'function') {
    await outbox.recordEvent(
      {
        eventType: 'permissions.changed',
        workspaceId,
        actorId,
        resourceType: 'permissions',
        resourceId: targetUserId,
        resourceVersion: 1,
        data: {
          workspaceId,
          recipientUserId: targetUserId,
          affectedUserId: targetUserId,
          reason: 'MEMBERSHIP_REVOKED',
          lifecycleReason: reason,
        },
      },
      tx,
    );
  }

  return {
    subordinateUserIds: Array.from(subordinateSet).filter((id) => id !== targetUserId),
    pendingSeatIds,
    releasedModuleSeats,
    unassignedOpenTasks,
    nextActiveWorkspaceId,
  };
}

/**
 * Reconciles pending internal approval seats post-commit using ApprovalEngineService.repairSeat
 * (falling back to INELIGIBLE if the engine is not wired in isolated unit tests).
 */
export async function finalizeLifecyclePostCommit(params: {
  prisma: PrismaService;
  authz?: AuthorizationService;
  approvalEngine?: ApprovalEngineService;
  actorId: string;
  targetUserId: string;
  workspaceIds: string[];
  subordinateUserIds?: string[];
  pendingSeatIds: string[];
  reason: string;
}): Promise<void> {
  const {
    prisma,
    authz,
    approvalEngine,
    actorId,
    targetUserId,
    workspaceIds,
    subordinateUserIds = [],
    pendingSeatIds,
    reason,
  } = params;

  for (const seatId of Array.from(new Set(pendingSeatIds))) {
    if (approvalEngine?.repairSeat) {
      await approvalEngine.repairSeat(seatId).catch(() => null);
    } else if (typeof (prisma as any).approvalStageApprover?.updateMany === 'function') {
      await (prisma as any).approvalStageApprover
        .updateMany({
          where: { id: seatId, status: 'PENDING' },
          data: { status: 'INELIGIBLE', reason, respondedAt: new Date() },
        })
        .catch(() => null);
    }
  }

  const uniqueWs = Array.from(new Set(workspaceIds.filter(Boolean)));
  const uniqueSubs = Array.from(new Set(subordinateUserIds.filter((id) => id && id !== targetUserId)));

  for (const wsId of uniqueWs) {
    await authz?.invalidateAndNotify?.(wsId, targetUserId, actorId, reason, true);
    for (const subId of uniqueSubs) {
      await authz?.invalidateAndNotify?.(wsId, subId, actorId, 'HIERARCHY_UPDATED', true);
    }
  }
}
