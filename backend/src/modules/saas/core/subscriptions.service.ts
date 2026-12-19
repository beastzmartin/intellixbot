import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, PlanEntitlement, SubscriptionPlan, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  BillingCycle,
  CATALOG_BY_KEY,
  GRANTABLE_KEYS,
  LIMIT_KEYS,
  PlanTerms,
  SubscriptionStatus,
  addMonths,
  CYCLE_MONTHS,
} from './catalog';
import { PlatformSettingsService } from './platform-settings.service';

type Tx = Prisma.TransactionClient;
export type PlanWithEntitlements = SubscriptionPlan & { entitlements: PlanEntitlement[] };
export interface ChangeSource {
  source: 'CUSTOMER' | 'PLATFORM_ADMIN' | 'PAYMENT' | 'SYSTEM';
  actorId?: string | null;
  reason?: string | null;
}

const UNLIMITED_INT = 1_000_000;
export const LEGACY_PLAN = 'GRANDFATHERED';
export const PERSONAL_PLAN = 'PERSONAL';

/** The single writer of workspace subscriptions. Never deletes customer data. */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);
  private readonly listeners: Array<(workspaceId: string) => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  private unifiedPlanHandler:
    | ((
        sub: WorkspaceSubscription,
        plan: PlanWithEntitlements,
        opts: Parameters<SubscriptionsService['applyPlan']>[2],
        by: ChangeSource,
        tx: Tx,
      ) => Promise<WorkspaceSubscription>)
    | null = null;

  /** Registered by SubscriptionCompositionService: UNIFIED workspaces keep their modules on plan changes. */
  setUnifiedPlanHandler(fn: NonNullable<SubscriptionsService['unifiedPlanHandler']>): void {
    this.unifiedPlanHandler = fn;
  }

  onChange(fn: (workspaceId: string) => void): void {
    this.listeners.push(fn);
  }

  changed(workspaceId: string): void {
    this.listeners.forEach((fn) => fn(workspaceId));
  }

  // ------------------------------------------------------------------ Terms

  terms(plan: PlanWithEntitlements): PlanTerms {
    const limits: Record<string, number | null> = {};
    const modules: string[] = [];
    for (const e of plan.entitlements) {
      const d = CATALOG_BY_KEY.get(e.key);
      if (!d) continue;
      if (d.kind === 'LIMIT') limits[e.key] = e.enabled ? e.limitValue : 0;
      else if (e.enabled) modules.push(e.key);
    }
    for (const k of LIMIT_KEYS) if (!(k in limits)) limits[k] = null;
    // Seats come from the plan's seat configuration, so pricing and enforcement can never disagree
    limits.seats = plan.includedSeats;
    return {
      planCode: plan.code,
      planName: plan.name,
      currency: plan.currency,
      pricingModel: plan.pricingModel === 'PER_SEAT' ? 'PER_SEAT' : 'FIXED',
      prices: {
        MONTHLY: plan.monthlyMinor,
        QUARTERLY: plan.quarterlyMinor,
        YEARLY: plan.annualMinor,
      },
      seatPrices: {
        MONTHLY: plan.seatMonthlyMinor,
        QUARTERLY: plan.seatQuarterlyMinor,
        YEARLY: plan.seatAnnualMinor,
      },
      includedSeats: plan.includedSeats,
      maxSeats: plan.maxSeats,
      supportLevel: plan.supportLevel,
      modules,
      limits,
    };
  }

  /** Everything available today, unlimited. For workspaces that existed before plans did. */
  legacyTerms(seats: number | null): PlanTerms {
    return {
      planCode: LEGACY_PLAN,
      planName: 'Grandfathered',
      currency: 'INR',
      pricingModel: 'FIXED',
      prices: { MONTHLY: 0, QUARTERLY: 0, YEARLY: 0 },
      seatPrices: { MONTHLY: null, QUARTERLY: null, YEARLY: null },
      includedSeats: seats ?? UNLIMITED_INT,
      maxSeats: null,
      supportLevel: 'STANDARD',
      modules: [...GRANTABLE_KEYS],
      limits: { ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])), seats },
    };
  }

  /** Keeps the older columns in step with the terms so existing readers stay correct. */
  mirror(terms: PlanTerms, extraSeats: number) {
    const seats = terms.limits.seats;
    return {
      planCode: terms.planCode,
      planName: terms.planName,
      memberLimit: seats === null ? UNLIMITED_INT : seats + extraSeats,
      storageLimitMb: terms.limits.storage_mb ?? UNLIMITED_INT,
      features: JSON.stringify(terms.modules),
      terms: JSON.stringify(terms),
    };
  }

  async plan(where: { id?: string; code?: string }, tx: Tx = this.prisma): Promise<PlanWithEntitlements> {
    const plan = await tx.subscriptionPlan.findFirst({
      where: where.id ? { id: where.id } : { code: where.code },
      include: { entitlements: true },
    });
    if (!plan) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Plan not found.' });
    return plan;
  }

  // ----------------------------------------------------------------- Ensure

  /** A workspace's subscription, created on first use. Never charges and never assigns a paid plan. */
  async ensure(workspaceId: string): Promise<WorkspaceSubscription | null> {
    const existing = await this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } });
    if (existing?.terms) return existing;
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws || ws.type === 'PERSONAL') return existing;
    const migratedAt = await this.settings.get('saas.migratedAt');
    const legacy = !migratedAt || ws.createdAt < new Date(migratedAt);
    const customer = await this.customerFor(ws.ownerId, ws.contactEmail);

    let data: Prisma.WorkspaceSubscriptionUncheckedUpdateInput;
    let type: string;
    if (legacy) {
      const plan = await this.prisma.subscriptionPlan.findUnique({ where: { code: LEGACY_PLAN } });
      data = {
        ...this.mirror(this.legacyTerms(existing ? existing.memberLimit : null), 0),
        planId: plan?.id,
        status: 'COMPLIMENTARY',
        complimentaryReason: 'Workspace created before subscription plans existed',
      };
      type = 'GRANDFATHERED';
    } else {
      const s = await this.settings.all();
      const plan =
        (await this.prisma.subscriptionPlan.findFirst({
          where: { code: s['saas.defaultPlanCode'], status: 'PUBLISHED' },
          include: { entitlements: true },
        })) || (await this.plan({ code: 'FREE' }));
      const trial = s['saas.trialEnabled'] && plan.trialDays > 0 && this.isPaid(plan);
      data = {
        ...this.mirror(this.terms(plan), 0),
        planId: plan.id,
        planRevision: plan.revision,
        status: trial ? 'TRIAL' : this.isPaid(plan) ? 'PENDING_PAYMENT' : 'ACTIVE',
        trialEndsAt: trial ? new Date(Date.now() + plan.trialDays * 86_400_000) : null,
        trialUsedAt: trial ? new Date() : null,
      };
      type = 'STARTED';
    }
    try {
      const sub = await this.prisma.workspaceSubscription.upsert({
        where: { workspaceId },
        create: {
          ...(data as Prisma.WorkspaceSubscriptionUncheckedCreateInput),
          workspaceId,
          customerId: customer.id,
          billingEmail: ws.contactEmail,
          walletCurrency: ws.currency,
        },
        update: { ...data, customerId: existing?.customerId || customer.id },
      });
      await this.event(this.prisma, sub, type, null, { source: 'SYSTEM' });
      return sub;
    } catch (err) {
      // Two requests may create it at once; the first one wins
      if ((err as Prisma.PrismaClientKnownRequestError).code !== 'P2002') throw err;
      return this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } });
    }
  }

  async customerFor(userId: string, email?: string | null, tx: Tx = this.prisma) {
    const found = await tx.billingCustomer.findFirst({
      where: { primaryUserId: userId },
      orderBy: { createdAt: 'asc' },
    });
    if (found) return found;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    return tx.billingCustomer.create({
      data: {
        primaryUserId: userId,
        name: user.displayName || 'Customer',
        billingEmail: email || (user.emailVerifiedAt ? user.email : null),
      },
    });
  }

  isPaid(plan: Pick<SubscriptionPlan, 'monthlyMinor' | 'quarterlyMinor' | 'annualMinor'>): boolean {
    return [plan.monthlyMinor, plan.quarterlyMinor, plan.annualMinor].some((p) => (p || 0) > 0);
  }

  // -------------------------------------------------------------- Lifecycle

  async event(
    tx: Tx,
    sub: WorkspaceSubscription,
    type: string,
    before: WorkspaceSubscription | null,
    by: ChangeSource,
  ): Promise<void> {
    await tx.subscriptionEvent.create({
      data: {
        subscriptionId: sub.id,
        workspaceId: sub.workspaceId,
        type,
        fromStatus: before?.status,
        toStatus: sub.status,
        fromPlan: before?.planCode,
        toPlan: sub.planCode,
        actorId: by.actorId,
        source: by.source,
        reason: by.reason,
      },
    });
  }

  /** Applies one lifecycle change with optimistic concurrency and a history entry. */
  async change(
    sub: WorkspaceSubscription,
    type: string,
    data: Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput,
    by: ChangeSource,
    tx: Tx = this.prisma,
  ): Promise<WorkspaceSubscription> {
    const r = await tx.workspaceSubscription.updateMany({
      where: { id: sub.id, version: sub.version },
      data: { ...data, version: { increment: 1 } },
    });
    if (r.count !== 1) {
      throw new ConflictException({
        code: 'SUBSCRIPTION_CHANGED',
        message: 'This subscription was just changed by someone else. Reload and try again.',
      });
    }
    const next = await tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
    await this.event(tx, next, type, sub, by);
    this.changed(sub.workspaceId);
    return next;
  }

  /** Puts a workspace on a plan's current terms. Callers decide whether payment was required. */
  async applyPlan(
    sub: WorkspaceSubscription,
    plan: PlanWithEntitlements,
    opts: {
      cycle: BillingCycle;
      seats: number;
      status: SubscriptionStatus;
      periodStart?: Date;
      periodEnd?: Date | null;
      trialEndsAt?: Date | null;
      complimentaryReason?: string | null;
      type: string;
    },
    by: ChangeSource,
    tx: Tx = this.prisma,
  ): Promise<WorkspaceSubscription> {
    if (sub.entitlementEngine === 'UNIFIED') {
      if (!this.unifiedPlanHandler) {
        throw new ConflictException({ code: 'UNIFIED_ENGINE_UNAVAILABLE', message: 'Unified billing is not available right now.' });
      }
      const handler = this.unifiedPlanHandler;
      // The composition locks the subscription row, so it needs a transaction
      return '$transaction' in tx
        ? (tx as PrismaService).$transaction((inner) => handler(sub, plan, opts, by, inner), { timeout: 20_000 })
        : handler(sub, plan, opts, by, tx);
    }
    const start = opts.periodStart || new Date();
    if (sub.billingMode === 'MODULAR') {
      // Moving to a plan ends per-module billing; seat assignments are kept for a later return
      await tx.subscriptionItem.updateMany({
        where: { subscriptionId: sub.id, status: { in: ['ACTIVE', 'SCHEDULED_REMOVAL'] } },
        data: { status: 'REMOVED', removedAt: new Date(), pendingSeats: null },
      });
    }
    return this.change(
      sub,
      opts.type,
      {
        ...this.mirror(this.terms(plan), opts.seats),
        billingMode: 'PLAN',
        planId: plan.id,
        planRevision: plan.revision,
        billingCycle: opts.cycle,
        seats: opts.seats,
        status: opts.status,
        currentPeriodStart: start,
        currentPeriodEnd:
          opts.periodEnd !== undefined ? opts.periodEnd : addMonths(start, CYCLE_MONTHS[opts.cycle]),
        trialEndsAt: opts.trialEndsAt ?? null,
        ...(opts.trialEndsAt ? { trialUsedAt: new Date() } : {}),
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        suspendedAt: null,
        statusBeforeSuspension: null,
        pendingChange: null,
        complimentaryReason: opts.complimentaryReason ?? null,
      },
      by,
      tx,
    );
  }

  /** The status that applies right now, so access never depends on a background job having run. */
  effectiveStatus(sub: WorkspaceSubscription, now = new Date()): SubscriptionStatus {
    const s = sub.status as SubscriptionStatus;
    if (s === 'TRIAL' && sub.trialEndsAt && sub.trialEndsAt <= now) return 'GRACE_PERIOD';
    if ((s === 'ACTIVE' || s === 'COMPLIMENTARY') && sub.currentPeriodEnd && sub.currentPeriodEnd <= now) {
      if (sub.cancelAtPeriodEnd) return 'CANCELLED';
      if (s === 'COMPLIMENTARY') return 'GRACE_PERIOD';
      return 'PAST_DUE';
    }
    if (s === 'PAST_DUE' || s === 'GRACE_PERIOD') {
      return sub.graceEndsAt && sub.graceEndsAt <= now ? 'EXPIRED' : s;
    }
    return s;
  }

  /** Persists date-driven transitions. Safe to run repeatedly and on several instances. */
  async sweep(now = new Date()): Promise<number> {
    const graceDays = await this.settings.get('saas.graceDays');
    const due = await this.prisma.workspaceSubscription.findMany({
      where: {
        OR: [
          { status: 'TRIAL', trialEndsAt: { lte: now } },
          { status: { in: ['ACTIVE', 'COMPLIMENTARY'] }, currentPeriodEnd: { lte: now } },
          { status: { in: ['PAST_DUE', 'GRACE_PERIOD'] }, graceEndsAt: { lte: now } },
        ],
      },
      take: 200,
    });
    let n = 0;
    for (const sub of due) {
      try {
        if (sub.pendingChange && sub.currentPeriodEnd && sub.currentPeriodEnd <= now) {
          if (await this.applyPending(sub)) {
            n++;
            continue;
          }
        }
        const to = this.effectiveStatus(sub, now);
        if (to === sub.status) continue;
        const anchor = sub.status === 'TRIAL' ? sub.trialEndsAt : sub.currentPeriodEnd;
        await this.change(
          sub,
          to === 'EXPIRED' ? 'EXPIRED' : to === 'CANCELLED' ? 'CANCELLED' : 'LAPSED',
          {
            status: to,
            ...(to === 'PAST_DUE' || to === 'GRACE_PERIOD'
              ? { graceEndsAt: new Date((anchor || now).getTime() + graceDays * 86_400_000) }
              : {}),
            ...(to === 'CANCELLED' ? { cancelledAt: now } : {}),
          },
          { source: 'SYSTEM' },
        );
        n++;
      } catch (err) {
        this.logger.warn(`Sweep skipped ${sub.id}: ${(err as Error).message}`);
      }
    }
    return n;
  }

  /** Trials and paid periods that end within a reminder step (7 and 1 days before). */
  async endingSoon(
    now = new Date(),
  ): Promise<Array<{ workspaceId: string; endsAt: Date; trial: boolean; step: number; planName: string; timezone: string }>> {
    const horizon = new Date(now.getTime() + 7 * 86_400_000);
    const out: Array<{
      workspaceId: string;
      endsAt: Date;
      trial: boolean;
      step: number;
      planName: string;
      timezone: string;
    }> = [];
    let cursor: string | undefined;

    while (true) {
      const batch = await this.prisma.workspaceSubscription.findMany({
        where: {
          workspace: { deletedAt: null },
          OR: [
            { status: 'TRIAL', trialEndsAt: { gt: now, lte: horizon } },
            { status: 'ACTIVE', cancelAtPeriodEnd: false, currentPeriodEnd: { gt: now, lte: horizon } },
          ],
        },
        include: { workspace: { select: { timezone: true } } },
        orderBy: { id: 'asc' },
        take: 500,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (!batch.length) break;

      for (const s of batch) {
        const endsAt = (s.status === 'TRIAL' ? s.trialEndsAt : s.currentPeriodEnd) as Date;
        if (!endsAt) continue;
        out.push({
          workspaceId: s.workspaceId,
          endsAt,
          trial: s.status === 'TRIAL',
          step: endsAt.getTime() - now.getTime() <= 86_400_000 ? 1 : 7,
          planName: s.planName || (s.status === 'TRIAL' ? 'Trial Plan' : 'Subscription'),
          timezone: s.workspace?.timezone || 'UTC',
        });
      }
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1].id;
    }
    return out;
  }

  /** Scheduled downgrades take effect here. A change to a paid plan waits for its renewal payment. */
  private async applyPending(sub: WorkspaceSubscription): Promise<boolean> {
    // Modular changes are applied by the renewal payment itself
    if (sub.billingMode === 'MODULAR') return false;
    const p = JSON.parse(sub.pendingChange as string) as {
      planId: string;
      billingCycle: BillingCycle;
      seats: number;
    };
    const plan = await this.plan({ id: p.planId });
    if (this.isPaid(plan)) {
      // Keep the choice: the renewal checkout uses it. Until paid, the normal past-due rules apply.
      return false;
    }
    await this.applyPlan(
      sub,
      plan,
      { cycle: p.billingCycle, seats: 0, status: 'ACTIVE', periodEnd: null, type: 'DOWNGRADED' },
      { source: 'SYSTEM', reason: 'Scheduled change' },
    );
    return true;
  }
}
