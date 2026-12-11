/**
 * Member lifecycle integrity audit (DEC-350).
 *   npm run members:integrity-audit                 # dry run: reports, changes nothing
 *   npm run members:integrity-audit -- --apply       # applies the two safe corrections below
 *   npm run members:integrity-audit -- --workspace=<id> [--apply]
 * Production (compiled): npm run members:integrity-audit:prod [-- --apply]
 *
 * Reports, per workspace, data the departure and seat rules from DEC-350 no longer allow:
 *   1. Paid module seats held by people who left (membership REMOVED / DECLINED / missing).   [fixable]
 *   2. Remembered workspace pointing at a workspace the person can no longer open.           [fixable]
 *   3. Workspace-scoped team memberships and task watchers of people who left.               [report]
 *   4. More than one open invitation for the same contact in the same workspace.             [report]
 *   5. Workspaces whose owner has no ACTIVE membership.                                      [report]
 *   6. Workspaces over their member-seat limit (ACTIVE + INVITED).                           [report]
 *
 * --apply corrects only 1 and 2, in one transaction per workspace, and is idempotent: a second run
 * finds nothing to do. Suspended members' seats are reported separately and never touched (the
 * scheduled releaseInactive sweep owns that rule). Every other finding needs a person to decide.
 * No history is deleted: tasks, comments, approvals, audit logs and memberships themselves stay.
 * Output contains ids and counts only, never names, contacts or tokens.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const DEPARTED = ['REMOVED', 'DECLINED'];
const OPEN_INVITE = ['PENDING', 'SENT', 'DELIVERED'];

interface WorkspaceFindings {
  workspaceId: string;
  departedModuleSeats: number;
  suspendedModuleSeats: number;
  departedTeamMembers: number;
  departedWatchers: number;
  duplicateOpenInvitations: number;
  ownerWithoutActiveMembership: boolean;
  seatsHeld: number;
  seatLimit: number | null;
}

function arg(name: string): string | null {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return null;
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : 'true';
}

async function departedUserIds(
  prisma: PrismaClient,
  workspaceId: string,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const live = await prisma.workspaceMembership.findMany({
    where: { workspaceId, userId: { in: userIds }, status: { notIn: DEPARTED } },
    select: { userId: true },
  });
  const keep = new Set(live.map((m) => m.userId));
  return new Set(userIds.filter((u) => !keep.has(u)));
}

async function audit(prisma: PrismaClient, workspaceId: string): Promise<WorkspaceFindings> {
  const ws = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { ownerId: true },
  });

  const seats = await prisma.moduleSeatAssignment.findMany({
    where: { workspaceId },
    select: { userId: true },
  });
  const departed = await departedUserIds(prisma, workspaceId, [
    ...new Set(seats.map((s) => s.userId)),
  ]);
  const suspended = await prisma.workspaceMembership.count({
    where: {
      workspaceId,
      status: { in: ['SUSPENDED', 'DEACTIVATED'] },
      userId: { in: seats.map((s) => s.userId) },
    },
  });

  const teamRows = await prisma.teamMember.findMany({
    where: { team: { workspaceId } },
    select: { userId: true },
  });
  const watcherRows = await prisma.taskWatcher.findMany({
    where: { workspaceId },
    select: { userId: true },
  });
  const goneTeam = await departedUserIds(prisma, workspaceId, [
    ...new Set(teamRows.map((r) => r.userId)),
  ]);
  const goneWatch = await departedUserIds(prisma, workspaceId, [
    ...new Set(watcherRows.map((r) => r.userId)),
  ]);

  const invites = await prisma.invitation.findMany({
    where: {
      workspaceId,
      status: { in: OPEN_INVITE },
      isReusableLink: false,
      expiresAt: { gt: new Date() },
    },
    select: { recipientEmail: true, recipientPhoneNumber: true },
  });
  const seen = new Map<string, number>();
  for (const i of invites) {
    for (const k of [i.recipientEmail?.toLowerCase(), i.recipientPhoneNumber].filter(
      Boolean,
    ) as string[]) {
      seen.set(k, (seen.get(k) || 0) + 1);
    }
  }
  const duplicateOpenInvitations = [...seen.values()].filter((c) => c > 1).length;

  const ownerActive = await prisma.workspaceMembership.count({
    where: { workspaceId, userId: ws.ownerId, status: 'ACTIVE' },
  });
  const seatsHeld = await prisma.workspaceMembership.count({
    where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
  });
  const sub = await prisma.workspaceSubscription.findUnique({
    where: { workspaceId },
    select: { memberLimit: true },
  });

  return {
    workspaceId,
    departedModuleSeats: seats.filter((s) => departed.has(s.userId)).length,
    suspendedModuleSeats: suspended,
    departedTeamMembers: teamRows.filter((r) => goneTeam.has(r.userId)).length,
    departedWatchers: watcherRows.filter((r) => goneWatch.has(r.userId)).length,
    duplicateOpenInvitations,
    ownerWithoutActiveMembership: ownerActive === 0,
    seatsHeld,
    // Legacy column only; entitlement-based limits are checked by the application itself
    seatLimit: sub?.memberLimit ?? null,
  };
}

/** Releases departed members' module seats of one workspace. Returns the number released. */
async function releaseDepartedSeats(prisma: PrismaClient, workspaceId: string): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const seats = await tx.moduleSeatAssignment.findMany({
      where: { workspaceId },
      select: { id: true, userId: true },
    });
    const userIds = [...new Set(seats.map((s) => s.userId))];
    const live = await tx.workspaceMembership.findMany({
      where: { workspaceId, userId: { in: userIds }, status: { notIn: DEPARTED } },
      select: { userId: true },
    });
    const keep = new Set(live.map((m) => m.userId));
    const ids = seats.filter((s) => !keep.has(s.userId)).map((s) => s.id);
    if (ids.length === 0) return 0;
    const r = await tx.moduleSeatAssignment.deleteMany({ where: { id: { in: ids } } });
    await tx.auditLog.create({
      data: {
        workspaceId,
        action: 'membership.integrity.seats_released',
        resourceType: 'workspace',
        resourceId: workspaceId,
        metadata: JSON.stringify({ released: r.count, source: 'member-integrity-audit' }),
      },
    });
    return r.count;
  });
}

/** Points remembered workspaces that can no longer be opened at another active one, or nothing. */
async function repointStalePreferences(prisma: PrismaClient, apply: boolean): Promise<number> {
  const prefs = await prisma.userWorkspacePreference.findMany({
    where: { lastActiveWorkspaceId: { not: null } },
    select: { userId: true, lastActiveWorkspaceId: true },
  });
  let stale = 0;
  for (const p of prefs) {
    const ok = await prisma.workspaceMembership.count({
      where: { userId: p.userId, workspaceId: p.lastActiveWorkspaceId as string, status: 'ACTIVE' },
    });
    if (ok > 0) continue;
    stale++;
    if (!apply) continue;
    const next = await prisma.workspaceMembership.findFirst({
      where: { userId: p.userId, status: 'ACTIVE', workspace: { status: 'ACTIVE' } },
      orderBy: { updatedAt: 'desc' },
      select: { workspaceId: true },
    });
    // Conditional on the value read, so a concurrent switch by the person wins
    await prisma.userWorkspacePreference.updateMany({
      where: { userId: p.userId, lastActiveWorkspaceId: p.lastActiveWorkspaceId },
      data: { lastActiveWorkspaceId: next?.workspaceId ?? null },
    });
  }
  return stale;
}

async function main(): Promise<void> {
  const apply = arg('apply') === 'true';
  const only = arg('workspace');
  const prisma = new PrismaClient();
  try {
    const workspaces = await prisma.workspace.findMany({
      where: { ...(only ? { id: only } : {}), status: { not: 'DELETED' } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const findings: WorkspaceFindings[] = [];
    let released = 0;
    for (const w of workspaces) {
      const f = await audit(prisma, w.id);
      if (apply && f.departedModuleSeats > 0) released += await releaseDepartedSeats(prisma, w.id);
      findings.push(f);
    }
    const stalePreferences = await repointStalePreferences(prisma, apply);

    const flagged = findings.filter(
      (f) =>
        f.departedModuleSeats ||
        f.suspendedModuleSeats ||
        f.departedTeamMembers ||
        f.departedWatchers ||
        f.duplicateOpenInvitations ||
        f.ownerWithoutActiveMembership ||
        (f.seatLimit !== null && f.seatsHeld > f.seatLimit),
    );
    const sum = (k: keyof WorkspaceFindings) => findings.reduce((s, f) => s + Number(f[k] || 0), 0);
    console.log(
      JSON.stringify(
        {
          mode: apply ? 'APPLY' : 'DRY_RUN',
          workspacesChecked: findings.length,
          totals: {
            departedModuleSeats: sum('departedModuleSeats'),
            suspendedModuleSeats: sum('suspendedModuleSeats'),
            departedTeamMembers: sum('departedTeamMembers'),
            departedWatchers: sum('departedWatchers'),
            duplicateOpenInvitations: sum('duplicateOpenInvitations'),
            ownerWithoutActiveMembership: findings.filter((f) => f.ownerWithoutActiveMembership)
              .length,
            overSeatLimit: findings.filter((f) => f.seatLimit !== null && f.seatsHeld > f.seatLimit)
              .length,
            stalePreferences,
          },
          corrected: apply
            ? { moduleSeatsReleased: released, preferencesRepointed: stalePreferences }
            : null,
          workspaces: flagged,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
