import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * One place that decides whether a workspace membership may take a member seat.
 *
 * Billing semantics (unchanged, taken from `WorkspacesService.checkSubscriptionSeatAvailability`):
 * - A seat is held by a membership whose status is ACTIVE or INVITED.
 * - DRAFT, SUSPENDED, DEACTIVATED, DECLINED and REMOVED memberships hold no seat.
 * - The limit is the entitlement `limits.seats` (null = unlimited) or, without entitlements,
 *   the legacy `workspace_subscriptions.member_limit` column (no row = unlimited).
 *
 * Every path that turns a seat-less state into ACTIVE or INVITED must call `assertSeatAvailableTx`
 * inside the same transaction that writes the membership.
 */

/** Statuses that occupy (ACTIVE) or reserve (INVITED) a paid member seat. */
export const SEAT_HOLDING_STATUSES = ['ACTIVE', 'INVITED'] as const;

interface SeatLimitSources {
  entitlements?: {
    forWorkspace(workspaceId: string): Promise<{ limits: { seats?: number | null } } | null>;
  } | null;
  prisma: {
    workspaceSubscription?: {
      findUnique: (args: {
        where: { workspaceId: string };
      }) => Promise<{ memberLimit: number } | null>;
    };
  };
}

/** The member-seat limit of a workspace, or null when it has none. Read outside the writing transaction. */
export async function resolveWorkspaceSeatLimit(
  src: SeatLimitSources,
  workspaceId: string,
): Promise<number | null> {
  const ent = await src.entitlements?.forWorkspace(workspaceId);
  if (ent) return ent.limits.seats ?? null;
  const sub = await src.prisma.workspaceSubscription
    ?.findUnique({ where: { workspaceId } })
    .catch(() => null);
  return sub ? sub.memberLimit : null;
}

export function seatLimitReached(limit: number): BadRequestException {
  return new BadRequestException({
    code: 'SUBSCRIPTION_SEAT_LIMIT_REACHED',
    message: `This workspace allows ${limit} members. Add member slots in Billing & Plan or remove a member first.`,
  });
}

/**
 * Fails with SUBSCRIPTION_SEAT_LIMIT_REACHED when taking one more seat would exceed `limit`.
 *
 * Does nothing when the person (or the pending membership being adopted) already holds a seat,
 * so converting a reservation into an occupied seat never counts twice.
 *
 * Concurrency: a transaction-scoped advisory lock per workspace queues seat decisions, and a write to the workspace
 * row keeps READ COMMITTED and SERIALIZABLE callers consistent with each other. SERIALIZABLE callers must retry
 * (see `withSerializableRetry`).
 */
export async function assertSeatAvailableTx(
  tx: Prisma.TransactionClient,
  params: {
    workspaceId: string;
    limit: number | null;
    userId?: string | null;
    reservedMembershipId?: string | null;
  },
): Promise<void> {
  const { workspaceId, limit, userId, reservedMembershipId } = params;
  if (limit === null || limit === undefined) return;
  const t = tx as unknown as {
    $executeRaw?: (q: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>;
    workspaceMembership: Prisma.TransactionClient['workspaceMembership'];
  };
  if (typeof t.$executeRaw === 'function') {
    await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ws_seats:${workspaceId}`}))`;
    // A SERIALIZABLE caller fixed its snapshot before it waited for the lock and would count old seats. Writing the
    // workspace row (unchanged) makes PostgreSQL reject such a snapshot (40001), and the caller retries with fresh data.
    await t.$executeRaw`UPDATE workspaces SET updated_at = updated_at WHERE id = ${workspaceId}`;
  }
  const holderFilters: Prisma.WorkspaceMembershipWhereInput[] = [];
  if (userId) holderFilters.push({ userId });
  if (reservedMembershipId) holderFilters.push({ id: reservedMembershipId });
  if (holderFilters.length) {
    const held = await t.workspaceMembership.count({
      where: { workspaceId, status: { in: [...SEAT_HOLDING_STATUSES] }, OR: holderFilters },
    });
    if (held > 0) return;
  }
  const used = await t.workspaceMembership.count({
    where: { workspaceId, status: { in: [...SEAT_HOLDING_STATUSES] } },
  });
  if (used >= limit) throw seatLimitReached(limit);
}

/** Same decision as assertSeatAvailableTx, for callers that skip a full workspace instead of failing. */
export async function seatIsFree(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  limit: number | null,
): Promise<boolean> {
  try {
    await assertSeatAvailableTx(tx, { workspaceId, limit });
    return true;
  } catch (err) {
    const code = (err as { getResponse?: () => { code?: string } }).getResponse?.()?.code;
    if (code === 'SUBSCRIPTION_SEAT_LIMIT_REACHED') return false;
    throw err;
  }
}

/** Prisma reports a serialization failure as P2034, or as P2010 with SQLSTATE 40001 when a raw statement hit it. */
export function isSerializationFailure(err: unknown): boolean {
  const e = err as { code?: string; meta?: { code?: string } } | undefined;
  return e?.code === 'P2034' || (e?.code === 'P2010' && e.meta?.code === '40001');
}

/**
 * Runs a SERIALIZABLE unit of work, retrying a bounded number of times when PostgreSQL
 * reports a serialization failure (Prisma P2034). Each retry starts from a fresh snapshot,
 * so seat counts and invitation states are re-read.
 */
export async function withSerializableRetry<T>(
  run: () => Promise<T>,
  opts: { attempts?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const attempts = opts.attempts ?? 6;
  const base = opts.baseDelayMs ?? 15;
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (!isSerializationFailure(err) || attempt >= attempts) throw err;
      const delay = base * 2 ** (attempt - 1) + Math.floor(Math.random() * base);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
