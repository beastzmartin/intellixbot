import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BillingModule, Payment, Prisma, SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CATALOG_BY_KEY, LIMIT_KEYS, PlanTerms, parseJson } from '../core/catalog';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { ChangeSource, SubscriptionsService } from '../core/subscriptions.service';
import { ModularCycle, ModuleTerms, addCycle } from './pricing';

type Tx = Prisma.TransactionClient;

export const MODULAR_PLAN = 'MODULAR';
export const LIVE_ITEM = ['ACTIVE', 'SCHEDULED_REMOVAL'];

/** What a modular payment fulfils. Stored inside the payment intent with its price quote. */
export interface ModularIntent {
  mode: 'NEW' | 'CHANGE' | 'RENEW';
  cycle: ModularCycle;
  items: Array<{ code: string; seats: number; terms: ModuleTerms }>;
  bundleCode?: string | null;
  periodStart: string;
  periodEnd: string;
  /** For CHANGE and RENEW: the period the quote was made against. */
  basePeriodEnd?: string | null;
}

/**
 * The single writer of modular subscription items and seat assignments. Rebuilds the subscription's
 * terms snapshot from its items so the entitlement engine and older readers keep working unchanged.
 */
export interface UnifiedModularHandler {
  apply(tx: Tx, p: Payment, intent: ModularIntent, sub: WorkspaceSubscription, by: ChangeSource): Promise<void>;
  sync(tx: Tx, sub: WorkspaceSubscription, type: string, data: Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput, by: ChangeSource): Promise<WorkspaceSubscription>;
}

@Injectable()
export class ModularSubscriptionService {
  private unified: UnifiedModularHandler | null = null;

  /** Registered by SubscriptionCompositionService: UNIFIED workspaces never lose a base plan or other modules. */
  setUnifiedHandler(h: UnifiedModularHandler): void {
    this.unified = h;
  }

  private unifiedFor(sub: WorkspaceSubscription): UnifiedModularHandler | null {
    if (sub.entitlementEngine !== 'UNIFIED') return null;
    if (!this.unified) throw new ConflictException({ code: 'UNIFIED_ENGINE_UNAVAILABLE', message: 'Unified billing is not available right now.' });
    return this.unified;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformSettingsService,
  ) {}

  moduleTerms(m: BillingModule): ModuleTerms {
    return {
      code: m.code,
      name: m.name,
      currency: m.currency,
      baseMonthlyMinor: m.baseMonthlyMinor,
      baseYearlyMinor: m.baseYearlyMinor,
      seatMonthlyMinor: m.seatMonthlyMinor,
      seatYearlyMinor: m.seatYearlyMinor,
      discountBps: m.discountBps,
      minSeats: m.minSeats,
      includedSeats: m.includedSeats,
      maxSeats: m.maxSeats,
      entitlementKeys: parseJson<string[]>(m.entitlementKeys, []),
    };
  }

  /** The agreed terms of an item, with any negotiated override from the platform applied on top. */
  itemTerms(item: Pick<SubscriptionItem, 'terms' | 'customTerms'>): ModuleTerms {
    const base = parseJson<ModuleTerms>(item.terms, {} as ModuleTerms);
    const custom = parseJson<Partial<ModuleTerms> | null>(item.customTerms, null);
    return custom ? { ...base, ...custom, code: base.code, entitlementKeys: base.entitlementKeys } : base;
  }

  liveItems(subscriptionId: string, tx: Tx = this.prisma) {
    return tx.subscriptionItem.findMany({
      where: { subscriptionId, status: { in: LIVE_ITEM } },
      orderBy: [{ module: { sortOrder: 'asc' } }, { addedAt: 'asc' }],
    });
  }

  /** Plan-style terms derived from the items, so one entitlement engine serves both billing modes. */
  async buildTerms(items: SubscriptionItem[], trial: boolean): Promise<PlanTerms> {
    const s = await this.settings.all();
    const keys = new Set<string>();
    for (const i of items) this.itemTerms(i).entitlementKeys.forEach((k) => keys.add(k));
    if (items.length) s['billing.modular.coreKeys'].forEach((k) => keys.add(k));
    if (trial) s['billing.trial.excludedFeatures'].forEach((k) => keys.delete(k));
    const modules = [...keys].filter((k) => {
      const d = CATALOG_BY_KEY.get(k);
      return d && d.kind !== 'LIMIT' && d.available;
    });
    const limits: Record<string, number | null> = Object.fromEntries(LIMIT_KEYS.map((k) => [k, null]));
    // Members are not capped by plan: each module's seats decide who can use it. Trials cap members.
    limits.seats = trial ? s['billing.trial.memberLimit'] : null;
    const names = items.map((i) => i.moduleName);
    const currency = items.length ? this.itemTerms(items[0]).currency : s['branding.defaultCurrency'];
    return {
      planCode: MODULAR_PLAN,
      planName: names.length ? names.join(' + ') : 'No modules',
      currency,
      pricingModel: 'PER_SEAT',
      prices: { MONTHLY: null, QUARTERLY: null, YEARLY: null },
      seatPrices: { MONTHLY: null, QUARTERLY: null, YEARLY: null },
      includedSeats: 0,
      maxSeats: null,
      supportLevel: 'STANDARD',
      modules,
      limits,
    };
  }

  /** Writes the terms snapshot after item changes, with a lifecycle event. */
  async sync(
    tx: Tx,
    sub: WorkspaceSubscription,
    type: string,
    data: Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput,
    by: ChangeSource,
  ): Promise<WorkspaceSubscription> {
    const unified = this.unifiedFor(sub);
    if (unified) return unified.sync(tx, sub, type, data, by);
    const items = await this.liveItems(sub.id, tx);
    const status = (data.status as string | undefined) ?? sub.status;
    const terms = await this.buildTerms(items, status === 'TRIAL');
    const unlimited = 1_000_000;
    return this.subscriptions.change(
      sub,
      type,
      {
        billingMode: 'MODULAR',
        planCode: terms.planCode,
        planName: terms.planName,
        planId: null,
        memberLimit: terms.limits.seats ?? unlimited,
        storageLimitMb: terms.limits.storage_mb ?? unlimited,
        features: JSON.stringify(terms.modules),
        terms: JSON.stringify(terms),
        seats: 0,
        ...data,
      },
      by,
      tx,
    );
  }

  private async upsertItem(
    tx: Tx,
    sub: WorkspaceSubscription,
    code: string,
    seats: number,
    terms: ModuleTerms | null,
  ): Promise<SubscriptionItem> {
    const module = await tx.billingModule.findUnique({ where: { code } });
    if (!module) throw new NotFoundException({ code: 'MODULE_NOT_FOUND', message: `Module ${code} does not exist.` });
    const existing = await tx.subscriptionItem.findUnique({ where: { subscriptionId_moduleCode: { subscriptionId: sub.id, moduleCode: code } } });
    const snapshot = JSON.stringify(terms || this.moduleTerms(module));
    if (existing) {
      const revived = !LIVE_ITEM.includes(existing.status);
      return tx.subscriptionItem.update({
        where: { id: existing.id },
        data: {
          status: 'ACTIVE',
          seats,
          pendingSeats: null,
          removedAt: null,
          // A removed module that comes back is bought at the terms quoted now
          ...(revived || terms ? { terms: snapshot, moduleName: module.name } : {}),
          ...(revived ? { addedAt: new Date(), customTerms: null } : {}),
        },
      });
    }
    return tx.subscriptionItem.create({
      data: { subscriptionId: sub.id, workspaceId: sub.workspaceId, moduleId: module.id, moduleCode: code, moduleName: module.name, seats, terms: snapshot },
    });
  }

  /** Applies a verified modular payment inside the fulfilment transaction. */
  async apply(tx: Tx, p: Payment, intent: ModularIntent, sub: WorkspaceSubscription, by: ChangeSource): Promise<void> {
    const unified = this.unifiedFor(sub);
    if (unified) return unified.apply(tx, p, intent, sub, by);
    const now = new Date();
    if (intent.mode === 'NEW') {
      const preserveExisting = sub.billingMode === 'MODULAR' && ['ACTIVE', 'COMPLIMENTARY'].includes(sub.status);
      const existingLive = preserveExisting ? await this.liveItems(sub.id, tx) : [];
      const wanted = new Set(intent.items.map((i) => i.code));
      const keep = new Set([...existingLive.map((i) => i.moduleCode), ...wanted]);
      for (const i of intent.items) await this.upsertItem(tx, sub, i.code, i.seats, i.terms);
      if (!preserveExisting) {
        await tx.subscriptionItem.updateMany({
          where: { subscriptionId: sub.id, status: { in: LIVE_ITEM }, moduleCode: { notIn: [...wanted] } },
          data: { status: 'REMOVED', removedAt: now, pendingSeats: null },
        });
      }
      await this.trimSeats(tx, sub.workspaceId, intent.items, [...keep]);
      // The paid period starts when the payment is confirmed, never earlier than quoted
      const start = now;
      await this.sync(
        tx,
        sub,
        sub.status === 'TRIAL' ? 'TRIAL_CONVERTED' : ['EXPIRED', 'CANCELLED', 'PENDING_PAYMENT', 'GRACE_PERIOD', 'PAST_DUE'].includes(sub.status) ? 'REACTIVATED' : 'MODULES_PURCHASED',
        {
          status: p.amountMinor === 0 && sub.status === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'ACTIVE',
          billingCycle: intent.cycle,
          currentPeriodStart: start,
          currentPeriodEnd: addCycle(start, intent.cycle),
          trialEndsAt: null,
          graceEndsAt: null,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingChange: null,
          ...(p.amountMinor === 0 && sub.status === 'COMPLIMENTARY' ? {} : { complimentaryReason: null }),
        },
        by,
      );
      await this.seatOwner(tx, sub.workspaceId, [...wanted]);
      return;
    }
    if (intent.mode === 'CHANGE') {
      for (const i of intent.items) {
        const cur = await tx.subscriptionItem.findUnique({ where: { subscriptionId_moduleCode: { subscriptionId: sub.id, moduleCode: i.code } } });
        // Seats only grow here; a concurrent increase is never undone
        const seats = cur && LIVE_ITEM.includes(cur.status) ? Math.max(cur.seats, i.seats) : i.seats;
        await this.upsertItem(tx, sub, i.code, seats, cur && LIVE_ITEM.includes(cur.status) ? null : i.terms);
      }
      await this.sync(
        tx,
        sub,
        'MODULES_CHANGED',
        sub.status === 'COMPLIMENTARY' && p.amountMinor > 0 ? { status: 'ACTIVE', complimentaryReason: null } : {},
        by,
      );
      await this.seatOwner(tx, sub.workspaceId, intent.items.map((i) => i.code));
      return;
    }
    // RENEW: the next period starts where the paid one ends; paying late starts it today
    const end = sub.currentPeriodEnd;
    const start = end && end > now ? end : now;
    const keep = new Set(intent.items.map((i) => i.code));
    for (const i of intent.items) {
      await tx.subscriptionItem.updateMany({
        where: { subscriptionId: sub.id, moduleCode: i.code },
        data: { status: 'ACTIVE', seats: i.seats, pendingSeats: null, removedAt: null },
      });
    }
    await tx.subscriptionItem.updateMany({
      where: { subscriptionId: sub.id, status: { in: LIVE_ITEM }, moduleCode: { notIn: [...keep] } },
      data: { status: 'REMOVED', removedAt: now, pendingSeats: null },
    });
    await this.trimSeats(tx, sub.workspaceId, intent.items.map((i) => ({ code: i.code, seats: i.seats })), [...keep]);
    await this.sync(
      tx,
      sub,
      'RENEWED',
      {
        status: 'ACTIVE',
        billingCycle: intent.cycle,
        currentPeriodStart: end && end > now ? sub.currentPeriodStart : start,
        currentPeriodEnd: addCycle(start, intent.cycle),
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        pendingChange: null,
      },
      by,
    );
  }

  // ------------------------------------------------------------------ Seats

  /** Gives the workspace owner a seat in each module when one is free, so the buyer is never locked out. */
  async seatOwner(tx: Tx, workspaceId: string, codes: string[]): Promise<void> {
    const ws = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
    if (!ws) return;
    for (const code of codes) {
      const item = await tx.subscriptionItem.findFirst({ where: { workspaceId, moduleCode: code, status: { in: LIVE_ITEM } } });
      if (!item) continue;
      const used = await tx.moduleSeatAssignment.count({ where: { workspaceId, moduleCode: code } });
      if (used >= item.seats) continue;
      await tx.moduleSeatAssignment.upsert({
        where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: code, userId: ws.ownerId } },
        create: { workspaceId, moduleCode: code, userId: ws.ownerId, assignedBy: null },
        update: {},
      });
    }
  }

  /** After seats shrink, the most recently assigned seats are released first. Removed modules release all. */
  async trimSeats(tx: Tx, workspaceId: string, items: Array<{ code: string; seats: number }>, keep: string[]): Promise<void> {
    await tx.moduleSeatAssignment.deleteMany({ where: { workspaceId, moduleCode: { notIn: keep } } });
    for (const i of items) {
      const rows = await tx.moduleSeatAssignment.findMany({ where: { workspaceId, moduleCode: i.code }, orderBy: { createdAt: 'asc' }, select: { id: true } });
      if (rows.length > i.seats) {
        await tx.moduleSeatAssignment.deleteMany({ where: { id: { in: rows.slice(i.seats).map((r) => r.id) } } });
      }
    }
  }

  /**
   * Assigns seats with the item row locked, so concurrent assignments can never exceed what was bought.
   * Only active members of the workspace can hold a seat.
   */
  async assign(workspaceId: string, code: string, userIds: string[], actorId: string): Promise<number> {
    const unique = [...new Set(userIds)];
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.subscriptionItem.findFirst({ where: { workspaceId, moduleCode: code, status: { in: LIVE_ITEM } } });
      if (!item) throw new BadRequestException({ code: 'MODULE_NOT_SUBSCRIBED', message: 'This workspace does not have that module.' });
      await tx.$queryRaw`SELECT 1 FROM "subscription_items" WHERE "id" = ${item.id} FOR UPDATE`;
      const members = await tx.workspaceMembership.findMany({ where: { workspaceId, userId: { in: unique }, status: 'ACTIVE' }, select: { userId: true } });
      if (members.length !== unique.length) {
        throw new BadRequestException({ code: 'NOT_A_MEMBER', message: 'Seats can only go to active members of this workspace.' });
      }
      const held = await tx.moduleSeatAssignment.findMany({ where: { workspaceId, moduleCode: code }, select: { userId: true } });
      const have = new Set(held.map((h) => h.userId));
      const adding = unique.filter((u) => !have.has(u));
      const fresh = await tx.subscriptionItem.findUniqueOrThrow({ where: { id: item.id } });
      if (held.length + adding.length > fresh.seats) {
        throw new ConflictException({
          code: 'SEAT_LIMIT_REACHED',
          message: `All ${fresh.seats} ${fresh.moduleName} seats are in use (${held.length} assigned). Buy more seats or release one first.`,
          seats: fresh.seats,
          used: held.length,
        });
      }
      if (adding.length) {
        await tx.moduleSeatAssignment.createMany({ data: adding.map((userId) => ({ workspaceId, moduleCode: code, userId, assignedBy: actorId })) });
      }
      return adding.length;
    });
  }

  async unassign(workspaceId: string, code: string, userIds: string[]): Promise<number> {
    const r = await this.prisma.moduleSeatAssignment.deleteMany({ where: { workspaceId, moduleCode: code, userId: { in: userIds } } });
    return r.count;
  }

  /** Seats held by people who are no longer active members are released. */
  async releaseInactive(): Promise<number> {
    const r = await this.prisma.$executeRaw`
      DELETE FROM "module_seat_assignments" a
      WHERE NOT EXISTS (
        SELECT 1 FROM "workspace_memberships" m
        WHERE m."workspace_id" = a."workspace_id" AND m."user_id" = a."user_id" AND m."status" = 'ACTIVE'
      )`;
    return Number(r);
  }
}
