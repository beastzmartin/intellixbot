import { Injectable } from '@nestjs/common';
import { SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { BillingCycle, CYCLE_MONTHS, PlanTerms, parseJson } from '../core/catalog';
import { SubscriptionsService } from '../core/subscriptions.service';
import { LIVE_ITEM, ModularSubscriptionService } from './modular-subscription.service';
import { BundleRule, MODULAR_CYCLE_MONTHS, ModularCycle, bestBundle, moduleCycleLines, sum } from './pricing';

const PAYING = ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'];
type Money = Record<string, number>;
const add = (m: Money, currency: string, n: number) => {
  m[currency] = (m[currency] || 0) + n;
};

/** Revenue figures computed from the ledger and agreed terms. Amounts are minor units per currency. */
@Injectable()
export class BillingAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly modular: ModularSubscriptionService,
  ) {}

  /** Monthly recurring value of one subscription at its agreed terms, by module where it is modular. */
  recurring(sub: WorkspaceSubscription, items: SubscriptionItem[], bundles: BundleRule[]): { currency: string; monthly: number; byModule: Record<string, number> } {
    if (sub.billingMode === 'MODULAR') {
      const cycle: ModularCycle = sub.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
      const net: Record<string, number> = {};
      let currency = 'INR';
      for (const i of items) {
        const t = this.modular.itemTerms(i);
        currency = t.currency;
        net[i.moduleCode] = sum(moduleCycleLines(t, cycle, i.seats));
      }
      const bundle = bestBundle(bundles, net);
      const total = sum(Object.values(net).map((amountMinor) => ({ amountMinor }))) + (bundle ? bundle.line.amountMinor : 0);
      const months = MODULAR_CYCLE_MONTHS[cycle];
      const gross = Object.values(net).reduce((a, b) => a + b, 0) || 1;
      const byModule = Object.fromEntries(Object.entries(net).map(([k, v]) => [k, Math.round(((v / gross) * total) / months)]));
      return { currency, monthly: Math.round(total / months), byModule };
    }
    const t = parseJson<PlanTerms | null>(sub.terms, null);
    if (!t) return { currency: 'INR', monthly: 0, byModule: {} };
    const cycle = (sub.billingCycle as BillingCycle) || 'MONTHLY';
    const base = t.prices[cycle] ?? 0;
    const seatUnit = t.seatPrices[cycle] ?? 0;
    const cyclePrice = t.pricingModel === 'PER_SEAT' ? base * (t.includedSeats + sub.seats) : base + seatUnit * sub.seats;
    return { currency: t.currency, monthly: Math.round(cyclePrice / CYCLE_MONTHS[cycle]), byModule: {} };
  }

  async overview(now = new Date()) {
    const [subs, items, bundles, seatsAssigned, open, statusRows, queue] = await Promise.all([
      this.prisma.workspaceSubscription.findMany({ where: { workspace: { deletedAt: null } } }),
      this.prisma.subscriptionItem.findMany({ where: { status: { in: LIVE_ITEM } } }),
      this.prisma.moduleBundle.findMany({ where: { status: 'PUBLISHED' } }),
      this.prisma.moduleSeatAssignment.groupBy({ by: ['moduleCode'], _count: { _all: true } }),
      this.prisma.payment.findMany({ where: { status: { in: ['PENDING', 'UNDER_REVIEW'] }, amountMinor: { gt: 0 } }, select: { amountMinor: true, currency: true, status: true, expiresAt: true } }),
      this.prisma.workspaceSubscription.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.manualPaymentSubmission.count({ where: { status: 'SUBMITTED' } }),
    ]);
    const rules: BundleRule[] = bundles.map((b) => ({ code: b.code, name: b.name, moduleCodes: parseJson<string[]>(b.moduleCodes, []), discountBps: b.discountBps }));
    const itemsBySub = new Map<string, SubscriptionItem[]>();
    for (const i of items) itemsBySub.set(i.subscriptionId, [...(itemsBySub.get(i.subscriptionId) || []), i]);

    const mrr: Money = {};
    const moduleMrr: Record<string, Money> = {};
    let paidWorkspaces = 0;
    let purchasedSeats = 0;
    const statusNow: Record<string, number> = {};
    for (const s of subs) {
      const status = this.subscriptions.effectiveStatus(s, now);
      statusNow[status] = (statusNow[status] || 0) + 1;
      if (!PAYING.includes(status)) continue;
      const own = itemsBySub.get(s.id) || [];
      const r = this.recurring(s, own, rules);
      if (r.monthly <= 0) continue;
      paidWorkspaces++;
      add(mrr, r.currency, r.monthly);
      for (const [code, v] of Object.entries(r.byModule)) add((moduleMrr[code] ||= {}), r.currency, v);
      purchasedSeats += own.reduce((n, i) => n + i.seats, 0);
    }
    const arr = Object.fromEntries(Object.entries(mrr).map(([c, v]) => [c, v * 12]));

    const outstanding: Money = {};
    let overdue = 0;
    for (const p of open) {
      add(outstanding, p.currency, p.amountMinor);
      if (p.status === 'PENDING' && p.expiresAt && p.expiresAt < now) overdue++;
    }

    // Trial conversion over the last 90 days
    const since90 = new Date(now.getTime() - 90 * 86_400_000);
    const trials = await this.prisma.subscriptionEvent.findMany({ where: { type: 'TRIAL_STARTED', createdAt: { gte: since90 } }, select: { workspaceId: true, createdAt: true } });
    const trialIds = [...new Set(trials.map((t) => t.workspaceId))];
    const converted = trialIds.length
      ? await this.prisma.payment.findMany({ where: { workspaceId: { in: trialIds }, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] }, purpose: { not: 'WALLET' }, OR: [{ amountMinor: { gt: 0 } }, { walletMinor: { gt: 0 } }], succeededAt: { gte: since90 } }, distinct: ['workspaceId'], select: { workspaceId: true } })
      : [];

    // Paying subscriptions lost in the last 30 days
    const since30 = new Date(now.getTime() - 30 * 86_400_000);
    const churnedRows = await this.prisma.subscriptionEvent.findMany({ where: { type: { in: ['EXPIRED', 'CANCELLED', 'LAPSED'] }, toStatus: { in: ['EXPIRED', 'CANCELLED'] }, createdAt: { gte: since30 } }, distinct: ['workspaceId'], select: { workspaceId: true } });
    const churned = churnedRows.filter((r) => !subs.find((s) => s.workspaceId === r.workspaceId && PAYING.includes(this.subscriptions.effectiveStatus(s, now)))).length;

    // Collected revenue per month, net of refunds
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
    const paid = await this.prisma.$queryRaw<Array<{ month: string; currency: string; amount: bigint }>>`
      SELECT to_char(date_trunc('month', "succeeded_at"), 'YYYY-MM') AS month, "currency", SUM("amount_minor" + "wallet_minor")::bigint AS amount
      FROM "payments" WHERE "succeeded_at" >= ${start} AND "status" IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED')
        -- Wallet top-ups are money owed back to the customer, not revenue; wallet-paid purchases are (DEC-497)
        AND "purpose" <> 'WALLET' AND ("amount_minor" + "wallet_minor") > 0
      GROUP BY 1, 2`;
    const refunded = await this.prisma.$queryRaw<Array<{ month: string; currency: string; amount: bigint }>>`
      SELECT to_char(date_trunc('month', r."updated_at"), 'YYYY-MM') AS month, p."currency", SUM(r."amount_minor")::bigint AS amount
      FROM "refunds" r JOIN "payments" p ON p."id" = r."payment_id"
      WHERE r."status" = 'SUCCEEDED' AND r."updated_at" >= ${start} AND p."purpose" <> 'WALLET'
      GROUP BY 1, 2`;
    const months: string[] = [];
    for (let i = 0; i < 12; i++) months.push(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
    const currencies = [...new Set([...paid.map((p) => p.currency), ...refunded.map((r) => r.currency), ...Object.keys(mrr)])];
    const revenue = currencies.map((currency) => ({
      currency,
      values: months.map((m) => Number(paid.find((p) => p.month === m && p.currency === currency)?.amount || 0) - Number(refunded.find((r) => r.month === m && r.currency === currency)?.amount || 0)),
    }));

    const moduleNames = await this.prisma.billingModule.findMany({ select: { code: true, name: true } });
    const modules = moduleNames.map((m) => ({
      code: m.code,
      name: m.name,
      mrr: moduleMrr[m.code] || {},
      purchasedSeats: items.filter((i) => i.moduleCode === m.code).reduce((n, i) => n + i.seats, 0),
      assignedSeats: seatsAssigned.find((s) => s.moduleCode === m.code)?._count._all || 0,
      workspaces: new Set(items.filter((i) => i.moduleCode === m.code).map((i) => i.workspaceId)).size,
    }));

    return {
      generatedAt: now,
      mrr,
      arr,
      paidWorkspaces,
      purchasedSeats,
      activeSeats: seatsAssigned.reduce((n, s) => n + s._count._all, 0),
      outstanding: { amount: outstanding, count: open.length, overdue },
      verificationQueue: queue,
      trials: { started: trialIds.length, converted: converted.length, rate: trialIds.length ? converted.length / trialIds.length : null, windowDays: 90 },
      churn: { churned, rate: paidWorkspaces + churned ? churned / (paidWorkspaces + churned) : null, windowDays: 30 },
      statuses: { stored: Object.fromEntries(statusRows.map((r) => [r.status, r._count._all])), effective: statusNow },
      revenue: { months, series: revenue },
      modules,
    };
  }
}
