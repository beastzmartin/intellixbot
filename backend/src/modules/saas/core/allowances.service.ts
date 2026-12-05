import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from './platform-settings.service';

export type AllowanceKind = 'WORKSPACE' | 'MEMBER';
export const ALLOWANCE_KINDS: AllowanceKind[] = ['WORKSPACE', 'MEMBER'];

type Db = PrismaService | Prisma.TransactionClient;
const DAY = 86_400_000;

/** The monthly period paid for one owner's extra workspaces or one workspace's extra members. */
export interface AllowancePeriod {
  /** Slots paid for in the current period (0 when nothing is paid now). */
  paid: number;
  /** End of the latest paid period, or null if nothing was ever bought. */
  periodEnd: Date | null;
  /** The workspace that pays (the one the last purchase was made from). */
  payerWorkspaceId: string | null;
}

export interface WorkspaceAllowance extends AllowancePeriod {
  /** Null when the platform has no free-workspace rule (unlimited). */
  free: number | null;
  extra: number;
  /** free + extra, or null when unlimited. */
  limit: number | null;
  owned: number;
  /** Monthly price of one extra workspace. */
  priceMinor: number;
  currency: string;
}

export interface MemberAllowance extends AllowancePeriod {
  free: number | null;
  extra: number;
  limit: number | null;
  /** Monthly price of one extra member slot. */
  priceMinor: number;
  currency: string;
}

const target = (kind: AllowanceKind, id: string) => (kind === 'WORKSPACE' ? { kind, userId: id } : { kind, workspaceId: id });
/** Grants that count at `at`: started, and not yet expired (admin grants never expire). */
const liveAt = (at: Date) => ({ startsAt: { lte: at }, OR: [{ expiresAt: null }, { expiresAt: { gt: at } }] });

/**
 * The platform's free allowance of business workspaces per owner and members per workspace, plus what was
 * bought (billed monthly) or granted by an administrator on top. Every number comes from Super Admin billing
 * settings and the grant ledger.
 */
@Injectable()
export class AllowancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  private async currency(): Promise<string> {
    const s = await this.settings.all();
    return s['billing.currencies'][0] || s['branding.defaultCurrency'];
  }

  /** Extra slots in force at `at` (purchased for a period that covers it, or granted by an administrator). */
  async extra(kind: AllowanceKind, id: string, db: Db = this.prisma, at = new Date()): Promise<number> {
    const r = await db.platformAllowanceGrant.aggregate({ where: { ...target(kind, id), ...liveAt(at) }, _sum: { quantity: true } });
    return Math.max(0, r._sum.quantity || 0);
  }

  /** The paid monthly period: how many purchased slots run until the latest paid end. */
  async period(kind: AllowanceKind, id: string, db: Db = this.prisma, now = new Date()): Promise<AllowancePeriod> {
    const last = await db.platformAllowanceGrant.findFirst({
      where: { ...target(kind, id), source: 'PURCHASE', expiresAt: { not: null } },
      orderBy: { expiresAt: 'desc' },
    });
    if (!last?.expiresAt) return { paid: 0, periodEnd: null, payerWorkspaceId: null };
    const paid =
      last.expiresAt > now
        ? (await db.platformAllowanceGrant.aggregate({ where: { ...target(kind, id), source: 'PURCHASE', ...liveAt(new Date(last.expiresAt.getTime() - 1)) }, _sum: { quantity: true } }))._sum.quantity || 0
        : 0;
    return { paid: Math.max(0, paid), periodEnd: last.expiresAt, payerWorkspaceId: last.workspaceId };
  }

  /** Business workspaces this person owns, counted against the allowance. Personal and deleted ones do not count. */
  ownedWorkspaces(userId: string, db: Db = this.prisma): Promise<number> {
    return db.workspace.count({
      where: { ownerId: userId, type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
    });
  }

  async workspaces(userId: string, db: Db = this.prisma): Promise<WorkspaceAllowance> {
    const s = await this.settings.all();
    const free = s['billing.allowance.freeWorkspaces'];
    const [extra, owned, currency, period] = await Promise.all([
      this.extra('WORKSPACE', userId, db),
      this.ownedWorkspaces(userId, db),
      this.currency(),
      this.period('WORKSPACE', userId, db),
    ]);
    return {
      free,
      extra,
      limit: free === null || free === undefined ? null : free + extra,
      owned,
      priceMinor: s['billing.allowance.workspacePriceMinor'] || 0,
      currency,
      ...period,
    };
  }

  async members(workspaceId: string, db: Db = this.prisma): Promise<MemberAllowance> {
    const s = await this.settings.all();
    const free = s['billing.allowance.freeMembers'];
    const [extra, currency, period] = await Promise.all([this.extra('MEMBER', workspaceId, db), this.currency(), this.period('MEMBER', workspaceId, db)]);
    return {
      free,
      extra,
      limit: free === null || free === undefined ? null : free + extra,
      priceMinor: s['billing.allowance.memberPriceMinor'] || 0,
      currency,
      ...period,
    };
  }

  /**
   * Whether this workspace is held read-only because monthly slots it relied on were not renewed.
   * Only applies after a paid period ended more than the grace period ago and usage is still above the
   * allowance; workspaces that were over the free allowance before any purchase are never held.
   */
  async overdue(workspaceId: string, now = new Date()): Promise<'MEMBERS' | 'WORKSPACES' | null> {
    const s = await this.settings.all();
    const graceAt = new Date(now.getTime() - (s['saas.graceDays'] || 0) * DAY);
    const lapsed = (kind: AllowanceKind, id: string) =>
      this.prisma.platformAllowanceGrant.count({ where: { ...target(kind, id), source: 'PURCHASE', expiresAt: { lte: graceAt } } });

    const freeMembers = s['billing.allowance.freeMembers'];
    if (freeMembers !== null && freeMembers !== undefined && (await lapsed('MEMBER', workspaceId))) {
      const [extra, used] = await Promise.all([
        this.extra('MEMBER', workspaceId, this.prisma, graceAt),
        this.prisma.workspaceMembership.count({ where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } } }),
      ]);
      if (used > freeMembers + Math.max(extra, await this.extra('MEMBER', workspaceId))) return 'MEMBERS';
    }

    const freeWorkspaces = s['billing.allowance.freeWorkspaces'];
    if (freeWorkspaces !== null && freeWorkspaces !== undefined) {
      const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true, type: true } });
      if (ws?.ownerId && ws.type !== 'PERSONAL' && (await lapsed('WORKSPACE', ws.ownerId))) {
        const limit = freeWorkspaces + Math.max(await this.extra('WORKSPACE', ws.ownerId, this.prisma, graceAt), await this.extra('WORKSPACE', ws.ownerId));
        // The owner's oldest workspaces stay open; the newest ones beyond the allowance are held
        const kept = await this.prisma.workspace.findMany({
          where: { ownerId: ws.ownerId, type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
          take: limit,
        });
        if (!kept.some((k) => k.id === workspaceId)) return 'WORKSPACES';
      }
    }
    return null;
  }

  grant(
    d: {
      kind: AllowanceKind;
      userId?: string | null;
      workspaceId?: string | null;
      quantity: number;
      source: 'PURCHASE' | 'ADMIN';
      paymentId?: string | null;
      reason?: string | null;
      createdBy?: string | null;
      startsAt?: Date;
      expiresAt?: Date | null;
    },
    db: Db = this.prisma,
  ) {
    return db.platformAllowanceGrant.create({
      data: {
        kind: d.kind,
        userId: d.kind === 'WORKSPACE' ? d.userId : null,
        // MEMBER: whose members; WORKSPACE: the workspace that pays
        workspaceId: d.workspaceId || null,
        quantity: d.quantity,
        source: d.source,
        paymentId: d.paymentId || null,
        reason: d.reason || null,
        createdBy: d.createdBy || null,
        ...(d.startsAt ? { startsAt: d.startsAt } : {}),
        expiresAt: d.expiresAt ?? null,
      },
    });
  }

  history(kind: AllowanceKind, id: string, db: Db = this.prisma) {
    return db.platformAllowanceGrant.findMany({ where: target(kind, id), orderBy: { createdAt: 'desc' }, take: 50 });
  }

  /**
   * Monthly periods that end within `days` and have not been renewed yet: one row per owner (workspaces)
   * or workspace (members), with the slots to renew and the workspace that pays.
   */
  async dueForRenewal(now: Date, days: number): Promise<Array<{ kind: AllowanceKind; id: string; quantity: number; periodEnd: Date; payerWorkspaceId: string }>> {
    const until = new Date(now.getTime() + days * DAY);
    const ending = await this.prisma.platformAllowanceGrant.findMany({
      where: { source: 'PURCHASE', expiresAt: { gt: now, lte: until } },
      select: { kind: true, userId: true, workspaceId: true },
      take: 500,
    });
    const seen = new Set<string>();
    const out: Array<{ kind: AllowanceKind; id: string; quantity: number; periodEnd: Date; payerWorkspaceId: string }> = [];
    for (const g of ending) {
      const kind = g.kind as AllowanceKind;
      const id = (kind === 'WORKSPACE' ? g.userId : g.workspaceId) as string;
      if (!id || seen.has(`${kind}:${id}`)) continue;
      seen.add(`${kind}:${id}`);
      const p = await this.period(kind, id, this.prisma, now);
      // Already renewed: the latest paid end is beyond the notice window
      if (!p.periodEnd || p.periodEnd > until || p.paid <= 0 || !p.payerWorkspaceId) continue;
      out.push({ kind, id, quantity: p.paid, periodEnd: p.periodEnd, payerWorkspaceId: p.payerWorkspaceId });
    }
    return out;
  }
}
