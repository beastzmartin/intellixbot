import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CommerceMigrationService } from '../commerce/commerce-migration.service';
import {
  CompositionOp,
  SubscriptionCompositionService,
} from '../commerce/subscription-composition.service';
import { parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformActor, PlatformAuditService } from '../core/platform-audit.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { UnifiedEntitlementsService } from '../core/unified-entitlements.service';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { BillingAnalyticsService } from '../modular/billing-analytics.service';

type Money = Record<string, number>;
const add = (m: Money, currency: string, v: number) => {
  m[currency] = (m[currency] || 0) + v;
};
const DAY = 86_400_000;

/** One metric with the definition shown next to it, so nobody has to guess what a number counts. */
export interface Metric<T> {
  value: T;
  definition: string;
}
const metric = <T>(value: T, definition: string): Metric<T> => ({ value, definition });

/** Intents a platform administrator may apply from the console (never a customer purchase path). */
export const ADMIN_INTENTS = [
  'GRANT_MODULE',
  'SCHEDULE_MODULE_REMOVAL',
  'CANCEL_SCHEDULED_REMOVAL',
  'INCREASE_SEATS',
  'CHANGE_BASE_PLAN',
  'ASSIGN_BASE_PLAN',
] as const;
export type AdminIntent = (typeof ADMIN_INTENTS)[number];

export interface AdminIntentInput {
  intent: AdminIntent;
  moduleCode?: string;
  seats?: number;
  endsAt?: string | null;
  planCode?: string;
  cycle?: 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  /** Grant type for plans: COMPLIMENTARY (no payment), TRIAL, PENDING_PAYMENT or ACTIVE (direct active grant). */
  status?: 'COMPLIMENTARY' | 'TRIAL' | 'PENDING_PAYMENT' | 'ACTIVE';
  reason: string;
}

/**
 * Super Admin Billing Console (Master Prompt 02 §18–21). Read models are computed from the authoritative records
 * (payments, invoices, wallets, holds, AI ledger, subscriptions); every write goes through the existing single
 * writers (composition, migration jobs) with a reason and an audit entry. A direct grant never creates a payment,
 * an invoice or revenue.
 */
@Injectable()
export class BillingConsoleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analytics: BillingAnalyticsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly unified: UnifiedEntitlementsService,
    private readonly composition: SubscriptionCompositionService,
    private readonly migration: CommerceMigrationService,
    private readonly ledger: WalletLedgerEngine,
    private readonly entitlements: EntitlementsService,
    private readonly audit: PlatformAuditService,
  ) {}

  // ------------------------------------------------------------------ Overview

  async overview(now = new Date()) {
    const since30 = new Date(now.getTime() - 30 * DAY);
    const horizon = new Date(now.getTime() + 14 * DAY);
    const a = await this.analytics.overview(now);
    const [
      revenueRows,
      outcomes,
      refunds,
      wallets,
      holds,
      ai,
      shortfalls,
      lastValidate,
      renewals,
      ownEnding,
      compItems,
    ] = await Promise.all([
      this.prisma.$queryRaw<Array<{ purpose: string; currency: string; amount: bigint }>>`
        SELECT "purpose", "currency", SUM("amount_minor" + "wallet_minor")::bigint AS amount
        FROM "payments"
        WHERE "fulfilled_at" >= ${since30} AND "purpose" <> 'WALLET' AND ("amount_minor" + "wallet_minor") > 0
        GROUP BY 1, 2`,
      this.prisma.payment.groupBy({
        by: ['status'],
        where: {
          createdAt: { gte: since30 },
          purpose: { not: 'WALLET' },
          provider: { notIn: ['WALLET'] },
        },
        _count: { _all: true },
      }),
      this.prisma.refund.findMany({
        where: { status: 'PENDING' },
        select: { amountMinor: true, payment: { select: { currency: true } } },
      }),
      this.prisma.wallet.groupBy({ by: ['currency', 'kind'], _sum: { balanceMinor: true } }),
      this.prisma.walletHold.groupBy({
        by: ['currency', 'scope'],
        where: { status: 'HELD', expiresAt: { gt: now } },
        _sum: { amountMinor: true },
      }),
      this.prisma.$queryRaw<
        Array<{ charged: string | null; cost: string | null; requests: bigint }>
      >`
        SELECT COALESCE(SUM("charged_nanos"), 0)::text AS charged, COALESCE(SUM("cost_nanos"), 0)::text AS cost, COUNT(*)::bigint AS requests
        FROM "ai_requests" WHERE "created_at" >= ${since30} AND "key_source" = 'PLATFORM'`,
      this.prisma.payment.count({ where: { fulfillmentStatus: 'RECONCILIATION_REQUIRED' } }),
      this.prisma.commerceMigrationRun.findFirst({
        where: { job: 'VALIDATE', status: 'COMPLETED' },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.workspaceSubscription.count({
        where: {
          status: { in: ['ACTIVE', 'PAST_DUE'] },
          cancelAtPeriodEnd: false,
          currentPeriodEnd: { gte: now, lte: horizon },
          workspace: { deletedAt: null },
        },
      }),
      this.prisma.subscriptionItem.count({
        where: {
          status: 'ACTIVE',
          anchor: 'OWN',
          source: { in: ['PAID_ADDON', 'BUNDLE'] },
          endsAt: { gte: now, lte: horizon },
        },
      }),
      this.prisma.subscriptionItem.count({
        where: { status: { in: ['ACTIVE', 'SCHEDULED_REMOVAL'] }, source: 'COMPLIMENTARY_GRANT' },
      }),
    ]);

    const revenueByProduct: Record<string, Money> = {};
    const revenueTotal: Money = {};
    for (const r of revenueRows) {
      add((revenueByProduct[r.purpose] ||= {}), r.currency, Number(r.amount));
      add(revenueTotal, r.currency, Number(r.amount));
    }
    const count = (s: string[]) =>
      outcomes.filter((o) => s.includes(o.status)).reduce((n, o) => n + o._count._all, 0);
    const succeeded = count(['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED']);
    const failed = count(['FAILED', 'EXPIRED', 'CANCELLED']);
    const pendingRefunds: Money = {};
    for (const r of refunds) add(pendingRefunds, r.payment.currency, r.amountMinor);
    const balances: Record<string, Money> = {};
    for (const w of wallets) add((balances[w.kind] ||= {}), w.currency, w._sum.balanceMinor || 0);
    const reserved: Record<string, Money> = {};
    for (const h of holds)
      add(
        (reserved[h.scope === 'ORDER' ? 'ORDERS' : 'USAGE'] ||= {}),
        h.currency,
        h._sum.amountMinor || 0,
      );
    const eff = a.statuses.effective as Record<string, number>;

    return {
      generatedAt: now,
      metrics: {
        activePaidSubscriptions: metric(
          a.paidWorkspaces,
          'Workspaces whose subscription is ACTIVE, PAST_DUE or GRACE_PERIOD and whose agreed terms have a recurring price above zero. Complimentary and trial workspaces are not counted.',
        ),
        trials: metric(eff.TRIAL || 0, 'Subscriptions whose effective status is TRIAL right now.'),
        complimentary: metric(
          { subscriptions: eff.COMPLIMENTARY || 0, moduleGrants: compItems },
          'COMPLIMENTARY subscriptions, plus live complimentary module grants on any subscription. Never counted as revenue.',
        ),
        recurringRevenueEstimate: metric(
          { mrr: a.mrr, arr: a.arr },
          'Estimate only: the monthly-equivalent price of the agreed terms of paying subscriptions (plans and module items, after standing discounts, before tax). Not cash and not recognised revenue.',
        ),
        collectedLast30Days: metric(
          { total: revenueTotal, byProduct: revenueByProduct },
          'Orders fulfilled in the last 30 days, external payment plus wallet part, before refunds. Wallet top-ups are excluded: they are a balance owed to the customer, not revenue.',
        ),
        paymentSuccess: metric(
          {
            succeeded,
            failed,
            rate: succeeded + failed ? succeeded / (succeeded + failed) : null,
            windowDays: 30,
          },
          'Orders created in the last 30 days that were paid, divided by those paid or failed, cancelled or expired. Open orders are left out.',
        ),
        pendingVerifications: metric(
          a.verificationQueue,
          'Manual (UPI / bank) payment submissions waiting for review.',
        ),
        outstanding: metric(
          a.outstanding,
          'Unpaid orders awaiting payment or review (external part only).',
        ),
        pendingRefunds: metric(
          { count: refunds.length, amount: pendingRefunds },
          'Refunds requested from a provider and not yet confirmed.',
        ),
        walletLiabilities: metric(
          { balances, reserved },
          'Customer wallet balances by bucket. CASH is money owed to customers; PREPAID and PROMO are usage credits, not cash. Reserved = held for unpaid orders or work in progress.',
        ),
        aiLast30Days: metric(
          {
            chargedNanos: ai[0]?.charged ?? '0',
            providerCostNanos: ai[0]?.cost ?? '0',
            requests: Number(ai[0]?.requests ?? 0n),
            currency: 'USD',
            unit: 'nanos',
          },
          'Platform-key AI requests in the last 30 days: what customers were charged (credits) and what providers cost, in USD nanos (1e-9 USD). Not converted.',
        ),
        failedFulfilment: metric(
          shortfalls,
          'Paid orders whose wallet part could not be settled; nothing was granted. See Reconciliation.',
        ),
        reconciliationExceptions: metric(
          lastValidate
            ? {
                runId: lastValidate.id,
                at: lastValidate.startedAt,
                total: lastValidate.exceptionCount,
              }
            : null,
          'Exceptions in the latest completed VALIDATE run (entitlement parity, ledgers, holds, AI balances, unfulfilled payments).',
        ),
        upcomingRenewals: metric(
          { subscriptions: renewals, ownAnchoredModules: ownEnding, windowDays: 14 },
          'Paying subscriptions whose period ends in the next 14 days, and paid modules with their own window ending then.',
        ),
      },
      revenue: a.revenue,
      modules: a.modules,
    };
  }

  // ------------------------------------------------------------------ Workspace commerce panel

  async workspaceCommerce(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, type: true, ownerId: true },
    });
    if (!ws)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    const sub = await this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } });
    const now = new Date();
    const [items, wallets, holds, orders, invoices, events, ai] = await Promise.all([
      sub
        ? this.prisma.subscriptionItem.findMany({
            where: { subscriptionId: sub.id },
            orderBy: { addedAt: 'asc' },
          })
        : [],
      this.prisma.wallet.findMany({
        where: { workspaceId },
        select: { kind: true, currency: true, balanceMinor: true },
      }),
      this.prisma.walletHold.findMany({
        where: { workspaceId, status: 'HELD', expiresAt: { gt: now } },
        select: {
          reference: true,
          scope: true,
          amountMinor: true,
          currency: true,
          expiresAt: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          workspaceId,
          OR: [
            { status: { in: ['CREATED', 'PENDING', 'UNDER_REVIEW'] } },
            { fulfillmentStatus: 'RECONCILIATION_REQUIRED' },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          purpose: true,
          provider: true,
          status: true,
          fulfillmentStatus: true,
          amountMinor: true,
          walletMinor: true,
          currency: true,
          createdAt: true,
          expiresAt: true,
        },
      }),
      this.prisma.workspaceInvoice.findMany({
        where: { workspaceId },
        orderBy: { issuedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          amountCents: true,
          currency: true,
          issuedAt: true,
        },
      }),
      this.prisma.entitlementGrantEvent.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.aiCreditAccount.findUnique({
        where: { workspaceId },
        select: { includedNanos: true, trialNanos: true, purchasedNanos: true, modeOverride: true },
      }),
    ]);
    const resolved = sub ? (await this.unified.resolve(sub)).resolved : null;
    return {
      workspace: ws,
      subscription: sub && {
        engine: sub.entitlementEngine,
        planCode: sub.planCode,
        planName: sub.planName,
        basePlan: parseJson<{ planCode: string; planName: string } | null>(sub.basePlanTerms, null),
        status: this.subscriptions.effectiveStatus(sub, now),
        storedStatus: sub.status,
        billingCycle: sub.billingCycle,
        currentPeriodEnd: sub.currentPeriodEnd,
        openEnded: !sub.currentPeriodEnd,
        extraSeats: sub.seats,
        version: sub.version,
      },
      modules: items.map((i) => ({
        code: i.moduleCode,
        name: i.moduleName,
        status: i.status,
        source: i.source,
        anchor: i.anchor,
        seats: i.seats,
        startsAt: i.startsAt,
        endsAt: i.endsAt,
        removalAt: i.removalAt,
        grantReason: i.grantReason,
      })),
      lapsedModules: resolved?.lapsedModules ?? [],
      wallet: {
        balances: wallets,
        holds,
        availableForPurchasesMinor:
          ws.type === 'PERSONAL' ? 0 : await this.ledger.available(workspaceId, 'MODULE', now),
        availableForUsageMinor:
          ws.type === 'PERSONAL'
            ? 0
            : await this.ledger.available(workspaceId, 'NOTIFICATION_USAGE', now),
      },
      ai: ai && {
        includedNanos: ai.includedNanos.toString(),
        trialNanos: ai.trialNanos.toString(),
        purchasedNanos: ai.purchasedNanos.toString(),
        mode: ai.modeOverride,
      },
      pendingOrders: orders,
      recentInvoices: invoices,
      history: events,
    };
  }

  /**
   * An administrative change through the composition engine. Plans may be COMPLIMENTARY, TRIAL, PENDING_PAYMENT or a
   * direct ACTIVE grant; none of them creates a payment, an invoice or revenue. Needs the UNIFIED engine.
   */
  async applyIntent(
    actor: PlatformActor,
    workspaceId: string,
    d: AdminIntentInput,
    idempotencyKey: string,
  ) {
    if (!idempotencyKey?.trim())
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Send an Idempotency-Key header.',
      });
    if (!d.reason?.trim())
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason.' });
    const endsAt = d.endsAt === undefined || d.endsAt === null ? null : new Date(d.endsAt);
    if (endsAt && Number.isNaN(endsAt.getTime()))
      throw new BadRequestException({ code: 'INVALID_DATE', message: 'Choose a valid end date.' });
    let op: CompositionOp;
    switch (d.intent) {
      case 'GRANT_MODULE':
        op = {
          intent: 'GRANT_MODULE',
          moduleCode: this.code(d.moduleCode),
          seats: d.seats ?? 1,
          endsAt,
        };
        break;
      case 'SCHEDULE_MODULE_REMOVAL':
        op = {
          intent: 'SCHEDULE_MODULE_REMOVAL',
          moduleCode: this.code(d.moduleCode),
          ...(d.endsAt !== undefined ? { effectiveAt: endsAt } : {}),
        };
        break;
      case 'CANCEL_SCHEDULED_REMOVAL':
        op = { intent: 'CANCEL_SCHEDULED_REMOVAL', moduleCode: this.code(d.moduleCode) };
        break;
      case 'INCREASE_SEATS':
        if (!Number.isInteger(d.seats))
          throw new BadRequestException({
            code: 'INVALID_SEATS',
            message: 'Give the new seat count.',
          });
        op = {
          intent: 'INCREASE_SEATS',
          moduleCode: this.code(d.moduleCode),
          seats: d.seats as number,
        };
        break;
      case 'ASSIGN_BASE_PLAN':
      case 'CHANGE_BASE_PLAN': {
        if (!d.planCode)
          throw new BadRequestException({ code: 'PLAN_REQUIRED', message: 'Choose a plan.' });
        const status = d.status || 'COMPLIMENTARY';
        op = {
          intent: d.intent,
          planCode: d.planCode,
          cycle: d.cycle || 'MONTHLY',
          status,
          periodEnd: endsAt,
          trialEndsAt: status === 'TRIAL' ? endsAt : null,
          complimentaryReason: status === 'COMPLIMENTARY' ? d.reason : null,
        };
        break;
      }
      default:
        throw new BadRequestException({ code: 'INVALID_INTENT', message: 'Unknown change.' });
    }
    const result = await this.composition.apply(
      {
        workspaceId,
        idempotencyKey: `admin:${actor.userId}:${idempotencyKey}`,
        by: { source: 'PLATFORM_ADMIN', actorId: actor.userId, reason: d.reason },
      },
      op,
    );
    await this.audit.log(actor, {
      action: `billing.intent.${d.intent.toLowerCase()}`,
      targetType: 'subscription',
      targetId: workspaceId,
      workspaceId,
      updated: {
        intent: d.intent,
        moduleCode: d.moduleCode,
        planCode: d.planCode,
        status: d.status,
        seats: d.seats,
        endsAt: d.endsAt,
        outcome: result.status,
      },
      reason: d.reason,
    });
    this.entitlements.invalidate(workspaceId);
    return result;
  }

  private code(c?: string): string {
    if (!c?.trim())
      throw new BadRequestException({ code: 'MODULE_REQUIRED', message: 'Choose a module.' });
    return c.trim().toUpperCase();
  }

  /** Controlled cutover of one workspace (validated switch) or its rollback. */
  async setEngine(
    actor: PlatformActor,
    workspaceId: string,
    engine: 'UNIFIED' | 'LEGACY',
    reason: string,
  ) {
    if (!reason?.trim())
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason.' });
    if (engine === 'UNIFIED') await this.migration.backfill({ startedBy: actor.userId });
    const run =
      engine === 'UNIFIED'
        ? await this.migration.switch({ workspaceIds: [workspaceId], startedBy: actor.userId })
        : await this.migration.rollback({
            workspaceIds: [workspaceId],
            startedBy: actor.userId,
            reason,
          });
    await this.audit.log(actor, {
      action: `billing.engine.${engine.toLowerCase()}`,
      targetType: 'subscription',
      targetId: workspaceId,
      workspaceId,
      updated: { engine, runId: run.runId, changed: run.changed, errors: run.errors },
      reason,
    });
    if (engine === 'UNIFIED' && run.changed === 0) {
      throw new ConflictException({
        code: 'SWITCH_BLOCKED',
        message:
          'The workspace was not switched: its entitlements differ between engines. See the run exceptions.',
        runId: run.runId,
        exceptions: run.exceptions,
      });
    }
    return run;
  }

  // ------------------------------------------------------------------ Reconciliation & audit

  migrationRuns() {
    return this.prisma.commerceMigrationRun.findMany({ orderBy: { startedAt: 'desc' }, take: 50 });
  }

  async runExceptions(runId: string) {
    const run = await this.prisma.commerceMigrationRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Run not found.' });
    const exceptions = await this.prisma.commerceMigrationException.findMany({
      where: { runId },
      orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }],
      take: 1000,
    });
    return { run, exceptions };
  }

  async validate(actor: PlatformActor, reason: string) {
    const r = await this.migration.validate({ startedBy: actor.userId });
    await this.audit.log(actor, {
      action: 'billing.reconciliation.validated',
      targetType: 'commerce_migration_run',
      targetId: r.runId,
      updated: { errors: r.errors, warnings: r.warnings },
      reason,
    });
    return {
      runId: r.runId,
      errors: r.errors,
      warnings: r.warnings,
      summary: r.summary as Prisma.JsonValue,
    };
  }

  walletReconciliation() {
    return this.ledger.reconcile();
  }
}
