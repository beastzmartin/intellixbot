import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { BillingModule, ModuleBundle, Payment, Prisma, SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { BillingService, Intent, payableOf } from '../billing/billing.service';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { CouponsService } from '../billing/coupons.service';
import { AllowanceKind, AllowancesService } from '../core/allowances.service';
import { parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { MeteringService } from '../core/metering.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { ChangeSource, SubscriptionsService } from '../core/subscriptions.service';
import { ModularIntent, ModularSubscriptionService } from './modular-subscription.service';
import {
  BundleRule,
  MODULAR_CYCLES,
  ModularCycle,
  ModuleTerms,
  PriceLine,
  PricingError,
  TaxRule,
  addCycle,
  assertSeats,
  bestBundle,
  moduleCycleLines,
  cycleShare,
  prorate,
  sum,
  totals,
} from './pricing';

type Tx = Prisma.TransactionClient;
export interface ModuleChoice {
  code: string;
  seats: number;
}
export interface ModularRequest {
  cycle: ModularCycle;
  modules: ModuleChoice[];
  coupon?: string;
}

const OPEN_ORDER = ['PENDING', 'UNDER_REVIEW', 'CREATED'];
const fmt = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;
const iso = (d: Date) => d.toISOString();

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof PricingError) throw new BadRequestException({ code: err.code, message: err.message });
    throw err;
  }
}

/** Quotes, orders, trials, scheduled changes and renewals for per-module subscriptions. */
@Injectable()
export class ModularBillingService {
  private readonly logger = new Logger(ModularBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly coupons: CouponsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly modular: ModularSubscriptionService,
    private readonly entitlements: EntitlementsService,
    private readonly settings: PlatformSettingsService,
    private readonly metering: MeteringService,
    private readonly allowances: AllowancesService,
    @Optional() private readonly ledger?: WalletLedgerEngine,
  ) {}

  // ---------------------------------------------------------------- Catalog

  publishedModules(): Promise<BillingModule[]> {
    // Purchasable = published AND priced on purpose (catalog contract, DEC-494)
    return this.prisma.billingModule.findMany({ where: { status: 'PUBLISHED', priceConfigured: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  async publishedBundles(): Promise<ModuleBundle[]> {
    return this.prisma.moduleBundle.findMany({ where: { status: 'PUBLISHED' }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  }

  bundleRules(rows: ModuleBundle[]): BundleRule[] {
    return rows.map((b) => ({ code: b.code, name: b.name, moduleCodes: parseJson<string[]>(b.moduleCodes, []), discountBps: b.discountBps }));
  }

  async sub(workspaceId: string): Promise<WorkspaceSubscription> {
    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub) {
      throw new BadRequestException({ code: 'NO_SUBSCRIPTION', message: 'Personal workspaces do not need a subscription.' });
    }
    return sub;
  }

  private running(sub: WorkspaceSubscription, now: Date): boolean {
    return (
      sub.billingMode === 'MODULAR' &&
      ['ACTIVE', 'COMPLIMENTARY'].includes(sub.status) &&
      Boolean(sub.currentPeriodEnd && sub.currentPeriodEnd > now)
    );
  }

  async taxRule(customerId: string | null): Promise<TaxRule> {
    const s = await this.settings.all();
    const customer = customerId ? await this.prisma.billingCustomer.findUnique({ where: { id: customerId } }) : null;
    const address = parseJson<{ stateCode?: string; country?: string }>(customer?.address, {});
    return {
      mode: s['billing.taxMode'],
      rateBps: s['billing.taxRateBps'],
      sellerStateCode: s['billing.sellerStateCode'],
      buyerStateCode: address.stateCode || (customer?.taxId && /^\d{2}/.test(customer.taxId) ? customer.taxId.slice(0, 2) : ''),
      buyerCountry: address.country,
      sellerCountry: s['billing.sellerCountry'],
    };
  }

  /** Price terms for a module in this workspace: what was agreed if it is already bought, else what is published now. */
  private async termsFor(code: string, items: SubscriptionItem[], modules: BillingModule[]): Promise<ModuleTerms> {
    const owned = items.find((i) => i.moduleCode === code);
    if (owned) return this.modular.itemTerms(owned);
    const m = modules.find((x) => x.code === code);
    if (!m) throw new BadRequestException({ code: 'MODULE_NOT_AVAILABLE', message: `The module ${code} is not available for purchase.` });
    return this.modular.moduleTerms(m);
  }

  private cleanRequest(req: ModularRequest): ModuleChoice[] {
    if (!MODULAR_CYCLES.includes(req.cycle)) {
      throw new BadRequestException({ code: 'CYCLE_NOT_AVAILABLE', message: 'Choose monthly or yearly billing.' });
    }
    const seen = new Set<string>();
    const out: ModuleChoice[] = [];
    for (const m of req.modules || []) {
      const code = String(m.code || '').toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      out.push({ code, seats: Number(m.seats) });
    }
    if (!out.length) throw new BadRequestException({ code: 'NO_MODULES', message: 'Choose at least one module.' });
    return out;
  }

  // ----------------------------------------------------------------- Quotes

  /**
   * Prices a purchase. With a paid period running on the same cycle, it prices only what is added
   * (new modules and extra seats) for the rest of the period; otherwise a full cycle from now.
   */
  async quote(workspaceId: string, req: ModularRequest, now = new Date()): Promise<Intent> {
    const sub = await this.sub(workspaceId);
    const choices = this.cleanRequest(req);
    const [modules, bundles, items] = await Promise.all([
      this.publishedModules(),
      this.publishedBundles(),
      sub.billingMode === 'MODULAR' ? this.modular.liveItems(sub.id) : Promise.resolve([] as SubscriptionItem[]),
    ]);
    const running = this.running(sub, now);
    const openEndedOwned =
      !running &&
      sub.billingMode === 'MODULAR' &&
      ['ACTIVE', 'COMPLIMENTARY'].includes(sub.status) &&
      !sub.currentPeriodEnd;
    if (running && req.cycle !== sub.billingCycle) {
      throw new BadRequestException({
        code: 'CYCLE_CHANGE_AT_RENEWAL',
        message: `Your modules are billed ${sub.billingCycle.toLowerCase()} until ${sub.currentPeriodEnd?.toISOString().slice(0, 10)}. Schedule the billing period change for your renewal.`,
      });
    }
    const priced: Array<{ code: string; seats: number; terms: ModuleTerms }> = [];
    const lines: PriceLine[] = [];
    const net: Record<string, number> = {};
    let currency: string | null = null;
    let scheduledRemovalOnly: string | null = null;
    const share = running ? cycleShare(sub.currentPeriodEnd as Date, req.cycle, now) : 1;
    const days = running ? Math.ceil(((sub.currentPeriodEnd as Date).getTime() - now.getTime()) / 86_400_000) : 0;

    for (const c of choices) {
      const terms = await this.termsFor(c.code, items, modules);
      wrap(() => assertSeats(terms, c.seats));
      if (currency && terms.currency !== currency) {
        throw new BadRequestException({ code: 'MIXED_CURRENCY', message: 'Modules priced in different currencies cannot be bought together.' });
      }
      currency = terms.currency;
      const owned = items.find((i) => i.moduleCode === c.code);
      if ((running || openEndedOwned) && owned) {
        if (c.seats < owned.seats) {
          throw new BadRequestException({ code: 'USE_SCHEDULE', message: `Reducing ${terms.name} seats takes effect at renewal. Use “Change at renewal”.` });
        }
        if (c.seats === owned.seats) {
          if (owned.status === 'SCHEDULED_REMOVAL') scheduledRemovalOnly = scheduledRemovalOnly || terms.name;
          net[c.code] = 0;
          continue;
        }
        // Only the extra seats are charged, for the rest of the period
        const full = sum(moduleCycleLines(terms, req.cycle, c.seats)) - sum(moduleCycleLines(terms, req.cycle, owned.seats));
        const add = running
          ? prorate(
              [{ kind: 'SEATS', moduleCode: c.code, description: `${terms.name}: ${c.seats - owned.seats} more seat${c.seats - owned.seats === 1 ? '' : 's'}`, quantity: c.seats - owned.seats, unitMinor: Math.round(full / (c.seats - owned.seats)), amountMinor: full }],
              share,
              `${days} day${days === 1 ? '' : 's'} left in this period`,
            )
          : [{ kind: 'SEATS' as const, moduleCode: c.code, description: `${terms.name}: ${c.seats - owned.seats} more seat${c.seats - owned.seats === 1 ? '' : 's'}`, quantity: c.seats - owned.seats, unitMinor: Math.round(full / (c.seats - owned.seats)), amountMinor: full }];
        lines.push(...add);
        net[c.code] = sum(add);
        priced.push({ code: c.code, seats: c.seats, terms });
        continue;
      }
      const full = moduleCycleLines(terms, req.cycle, c.seats);
      const add = running ? prorate(full, share, `${days} day${days === 1 ? '' : 's'} left in this period`) : full;
      lines.push(...add);
      net[c.code] = sum(add);
      priced.push({ code: c.code, seats: c.seats, terms });
    }
    if (running || openEndedOwned) {
      // Existing modules count toward completing a bundle
      for (const i of items) if (!(i.moduleCode in net)) net[i.moduleCode] = 0;
    }
    if (!priced.length) {
      if (scheduledRemovalOnly) {
        throw new BadRequestException({ code: 'USE_SCHEDULE', message: `${scheduledRemovalOnly} is scheduled to end at renewal. Keep it from the renewal settings.` });
      }
      throw new BadRequestException({ code: 'NOTHING_TO_PAY', message: 'You already have these modules and seats.' });
    }
    const bundle = bestBundle(this.bundleRules(bundles), net);
    if (bundle) lines.push(bundle.line);

    const afterLines = Math.max(0, sum(lines));
    let couponMinor = 0;
    let couponId: string | null = null;
    if (req.coupon) {
      const r = await this.coupons.validate(req.coupon, {
        customerId: sub.customerId || '',
        planId: null,
        moduleCodes: priced.map((p) => p.code),
        subtotalMinor: afterLines,
        currency: currency as string,
      });
      if (!['PERCENT', 'FIXED'].includes(r.coupon.type)) {
        throw new BadRequestException({ code: 'COUPON_NOT_VALID', message: 'This code cannot be used at checkout.' });
      }
      couponMinor = r.discountMinor;
      couponId = r.coupon.id;
    }
    const t = totals(lines, couponMinor, await this.taxRule(sub.customerId));
    const start = now;
    const modular: ModularIntent = {
      mode: running ? 'CHANGE' : 'NEW',
      cycle: req.cycle,
      items: priced,
      bundleCode: bundle?.bundle.code || null,
      periodStart: iso(start),
      periodEnd: iso(running ? (sub.currentPeriodEnd as Date) : addCycle(start, req.cycle)),
      basePeriodEnd: running ? iso(sub.currentPeriodEnd as Date) : null,
    };
    return {
      purpose: 'MODULAR',
      modular,
      mode: running ? 'UPGRADE' : 'NEW',
      cycle: req.cycle,
      lines: lines.map(({ description, quantity, unitMinor, amountMinor }) => ({ description, quantity, unitMinor, amountMinor })),
      currency: currency as string,
      couponId,
      ...t,
    };
  }

  /** The next period at the agreed terms, with scheduled removals and seat changes applied. */
  async renewalQuote(workspaceId: string, now = new Date()): Promise<Intent> {
    const sub = await this.sub(workspaceId);
    if (sub.billingMode !== 'MODULAR') {
      throw new BadRequestException({ code: 'NOT_MODULAR', message: 'This workspace is not billed per module.' });
    }
    const items = (await this.modular.liveItems(sub.id)).filter((i) => i.status === 'ACTIVE');
    if (!items.length) throw new BadRequestException({ code: 'NO_MODULES', message: 'No modules continue after this period.' });
    const pending = parseJson<{ cycle?: ModularCycle } | null>(sub.pendingChange, null);
    const cycle: ModularCycle = pending?.cycle || (sub.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY');
    const lines: PriceLine[] = [];
    const net: Record<string, number> = {};
    const priced: ModularIntent['items'] = [];
    for (const i of items) {
      const terms = this.modular.itemTerms(i);
      const seats = i.pendingSeats ?? i.seats;
      const l = moduleCycleLines(terms, cycle, seats);
      lines.push(...l);
      net[i.moduleCode] = sum(l);
      priced.push({ code: i.moduleCode, seats, terms });
    }
    const bundle = bestBundle(this.bundleRules(await this.publishedBundles()), net);
    if (bundle) lines.push(bundle.line);
    const t = totals(lines, 0, await this.taxRule(sub.customerId));
    const end = sub.currentPeriodEnd;
    const start = end && end > now ? end : now;
    return {
      purpose: 'MODULAR',
      modular: { mode: 'RENEW', cycle, items: priced, bundleCode: bundle?.bundle.code || null, periodStart: iso(start), periodEnd: iso(addCycle(start, cycle)), basePeriodEnd: end ? iso(end) : null },
      mode: 'RENEW',
      cycle,
      lines: lines.map(({ description, quantity, unitMinor, amountMinor }) => ({ description, quantity, unitMinor, amountMinor })),
      currency: priced[0].terms.currency,
      couponId: null,
      ...t,
    };
  }

  // ------------------------------------------------------------ Allowances

  /**
   * Extra workspaces (for an owner) or member slots (for this workspace), billed monthly per slot.
   * ADD prices new slots until the running period ends (prorated), or a full month if none runs.
   * RENEW prices the next month for the chosen number of slots, starting when the current period ends.
   */
  async allowanceQuote(
    workspaceId: string,
    d: { kind: AllowanceKind; quantity: number; mode: 'ADD' | 'RENEW'; ownerId: string },
    now = new Date(),
  ): Promise<Intent> {
    if (!['WORKSPACE', 'MEMBER'].includes(d.kind)) {
      throw new BadRequestException({ code: 'INVALID_ALLOWANCE', message: 'Choose extra workspaces or extra members.' });
    }
    if (!Number.isInteger(d.quantity) || d.quantity < 1 || d.quantity > 1000) {
      throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Choose how many (1 to 1000).' });
    }
    const sub = await this.sub(workspaceId);
    const a = d.kind === 'WORKSPACE' ? await this.allowances.workspaces(d.ownerId) : await this.allowances.members(workspaceId);
    if (a.free === null) {
      throw new BadRequestException({ code: 'NO_ALLOWANCE_RULE', message: d.kind === 'WORKSPACE' ? 'Workspaces are not limited, so there is nothing to buy.' : 'Members are not limited, so there is nothing to buy.' });
    }
    if (a.priceMinor <= 0) {
      throw new BadRequestException({ code: 'NOT_FOR_SALE', message: 'Extra slots are not on sale yet. Contact the platform administrator.' });
    }
    const noun = d.kind === 'WORKSPACE' ? 'workspace' : 'member slot';
    const name = `Additional ${noun}${d.quantity === 1 ? '' : 's'}`;
    const running = a.periodEnd && a.periodEnd > now && a.paid > 0;
    let start: Date;
    let end: Date;
    let lines: PriceLine[];
    if (d.mode === 'RENEW') {
      if (!a.periodEnd) throw new BadRequestException({ code: 'NOTHING_TO_RENEW', message: 'Nothing has been bought yet.' });
      start = a.periodEnd > now ? a.periodEnd : now;
      end = addCycle(start, 'MONTHLY');
      lines = [{ kind: 'BASE', description: `${name}, monthly (${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)})`, quantity: d.quantity, unitMinor: a.priceMinor, amountMinor: a.priceMinor * d.quantity }];
    } else if (running) {
      // Join the running period so every slot renews on the same day
      start = now;
      end = a.periodEnd as Date;
      const days = Math.ceil((end.getTime() - now.getTime()) / 86_400_000);
      lines = prorate(
        [{ kind: 'BASE', description: `${name}, monthly`, quantity: d.quantity, unitMinor: a.priceMinor, amountMinor: a.priceMinor * d.quantity }],
        cycleShare(end, 'MONTHLY', now),
        `${days} day${days === 1 ? '' : 's'} left in this period`,
      );
    } else {
      start = now;
      end = addCycle(now, 'MONTHLY');
      lines = [{ kind: 'BASE', description: `${name}, monthly (${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)})`, quantity: d.quantity, unitMinor: a.priceMinor, amountMinor: a.priceMinor * d.quantity }];
    }
    const t = totals(lines, 0, await this.taxRule(sub.customerId));
    return {
      purpose: 'ALLOWANCE',
      allowance: { kind: d.kind, quantity: d.quantity, userId: d.kind === 'WORKSPACE' ? d.ownerId : null, workspaceId, mode: d.mode, periodStart: iso(start), periodEnd: iso(end) },
      lines: lines.map(({ description, quantity, unitMinor, amountMinor }) => ({ description, quantity, unitMinor, amountMinor })),
      currency: a.currency,
      couponId: null,
      ...t,
    };
  }

  /** Issues a renewal invoice for monthly slots ending within the renewal notice, once per period. */
  async issueAllowanceRenewals(now = new Date()): Promise<number> {
    const s = await this.settings.all();
    const due = await this.allowances.dueForRenewal(now, s['billing.renewalNoticeDays']);
    let n = 0;
    for (const r of due) {
      const open = await this.prisma.payment.findMany({ where: { workspaceId: r.payerWorkspaceId, purpose: 'ALLOWANCE', status: { in: OPEN_ORDER } }, select: { intent: true } });
      const invoiced = open.some((p) => {
        const a = parseJson<Intent | null>(p.intent, null)?.allowance;
        return a?.mode === 'RENEW' && a.kind === r.kind && (r.kind === 'WORKSPACE' ? a.userId === r.id : a.workspaceId === r.id) && a.periodStart === iso(r.periodEnd);
      });
      if (invoiced) continue;
      try {
        // Renewal of an owner's workspaces is billed to the workspace that bought them
        const ownerId = r.kind === 'WORKSPACE' ? r.id : ((await this.prisma.workspace.findUnique({ where: { id: r.id }, select: { ownerId: true } }))?.ownerId as string);
        const intent = await this.allowanceQuote(r.payerWorkspaceId, { kind: r.kind, quantity: r.quantity, mode: 'RENEW', ownerId }, now);
        await this.checkout(null, r.payerWorkspaceId, intent, { provider: 'MANUAL' });
        n++;
      } catch (err) {
        this.logger.warn(`Allowance renewal for ${r.kind} ${r.id} not issued: ${(err as Error).message}`);
      }
    }
    return n;
  }

  // --------------------------------------------------------------- Checkout

  /**
   * Places an order. Online orders go to the configured gateway; manual orders wait for a payment reference
   * and an administrator's verification. Nothing is granted here.
   */
  async checkout(
    userId: string | null,
    workspaceId: string,
    intent: Intent,
    opts: { provider: 'MANUAL' | 'ONLINE'; idempotencyKey?: string },
  ) {
    const sub = await this.sub(workspaceId);
    if (opts.provider === 'ONLINE' || intent.totalMinor === 0 || payableOf(intent) === 0) {
      return this.billing.checkout(userId as string, workspaceId, intent, opts.idempotencyKey);
    }
    const s = await this.settings.all();
    if (!s['billing.manual.enabled'] || !(await this.prisma.paymentMethodConfig.count({ where: { isActive: true } }))) {
      throw new BadRequestException({ code: 'MANUAL_PAYMENTS_UNAVAILABLE', message: 'Bank transfer and UPI payments are not set up yet. Contact support.' });
    }
    const key = opts.idempotencyKey ? `${workspaceId}:${opts.idempotencyKey}` : null;
    if (key) {
      const seen = await this.prisma.payment.findUnique({ where: { idempotencyKey: key } });
      if (seen) return this.order(seen);
    }
    const created = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "workspace_subscriptions" WHERE "id" = ${sub.id} FOR UPDATE`;
        if (intent.purpose === 'MODULAR') {
          // One open module order at a time per workspace, so the same purchase can never be paid twice.
          // Allowance orders (extra workspaces / members) are separate and may be open side by side.
          const review = await tx.payment.findFirst({ where: { workspaceId, purpose: 'MODULAR', status: 'UNDER_REVIEW' } });
          if (review) {
            throw new ConflictException({ code: 'PAYMENT_UNDER_REVIEW', message: 'A payment for this workspace is being verified. Wait for the result before placing another order.' });
          }
          await this.closeOpen(tx, workspaceId, 'CANCELLED', 'Replaced by a newer order', undefined, 'MODULAR');
        }
        const expiresAt = new Date(Date.now() + s['billing.manual.orderValidityDays'] * 86_400_000);
        // Same order contract as online checkout: wallet part, coupon reservation (DEC-497)
        const p = await this.billing.createPayment(userId, workspaceId, sub, intent, 'MANUAL', key, { status: 'PENDING', expiresAt }, tx);
        if (p.walletMinor > 0) await this.ledger!.reserveOrder(tx, p);
        const invoice = await this.billing.issueInvoice(tx, p, intent, sub, 'OPEN');
        if (['EXPIRED', 'CANCELLED'].includes(this.subscriptions.effectiveStatus(sub)) && intent.modular?.mode === 'NEW') {
          await this.subscriptions.change(sub, 'PAYMENT_PENDING', { status: 'PENDING_PAYMENT' }, { source: 'CUSTOMER', actorId: userId }, tx);
        }
        return { p, invoice };
      },
      { timeout: 20_000 },
    );
    await this.metering.notifyBilling(
      workspaceId,
      'billing.invoice_issued',
      { amount: fmt(created.p.amountMinor, created.p.currency), invoice_number: created.invoice.invoiceNumber, due_date: (created.p.expiresAt as Date).toISOString().slice(0, 10) },
      `invoice:${created.invoice.id}`,
      { title: `Invoice ${created.invoice.invoiceNumber} issued`, body: `${fmt(created.p.amountMinor, created.p.currency)} is due. Pay and submit the reference in Billing.` },
    );
    return this.order(created.p);
  }

  private async order(p: Payment) {
    const invoice = await this.prisma.workspaceInvoice.findUnique({ where: { paymentId: p.id }, select: { id: true, invoiceNumber: true, status: true, dueAt: true } });
    return { ...this.billing.checkoutView(p), invoice };
  }

  /** Closes unpaid manual orders (never ones under review) and voids their invoices. */
  async closeOpen(tx: Tx, workspaceId: string, status: 'CANCELLED' | 'EXPIRED', reason: string, onlyIds?: string[], purpose?: string): Promise<Payment[]> {
    const open = await tx.payment.findMany({
      where: { workspaceId, provider: 'MANUAL', status: 'PENDING', fulfilledAt: null, ...(onlyIds ? { id: { in: onlyIds } } : {}), ...(purpose ? { purpose } : {}) },
    });
    for (const p of open) {
      const r = await tx.payment.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { status, failureMessage: reason, idempotencyKey: null } });
      if (r.count) {
        await tx.workspaceInvoice.updateMany({ where: { paymentId: p.id, status: 'OPEN' }, data: { status: 'VOID' } });
        // An unpaid order gives its wallet reservation back (DEC-497)
        await this.ledger?.releaseOrder(tx, p.id);
      }
    }
    return open;
  }

  async cancelOrder(userId: string, workspaceId: string, paymentId: string): Promise<void> {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, workspaceId, provider: 'MANUAL' } });
    if (!p) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Order not found.' });
    if (p.status !== 'PENDING') {
      throw new BadRequestException({ code: 'ORDER_NOT_OPEN', message: p.status === 'UNDER_REVIEW' ? 'This payment is being verified and cannot be cancelled.' : 'This order is already closed.' });
    }
    await this.prisma.$transaction((tx) => this.closeOpen(tx, workspaceId, 'CANCELLED', `Cancelled by customer ${userId}`, [paymentId]));
  }

  // ------------------------------------------------------------------ Trial

  private hash(kind: string, value: string): string {
    return crypto.createHash('sha256').update(`trial:${kind}:${value.trim().toLowerCase()}`).digest('hex');
  }

  /**
   * Starts the free modular trial. Each owner account, verified phone, verified email and tax ID can start
   * only one trial ever, across all workspaces; the database enforces it under concurrency.
   */
  async startTrial(userId: string, workspaceId: string, codes?: string[]) {
    const s = await this.settings.all();
    const sub = await this.sub(workspaceId);
    if (!s['saas.trialEnabled'] || s['billing.trial.days'] <= 0) {
      throw new BadRequestException({ code: 'TRIAL_NOT_AVAILABLE', message: 'Free trials are not offered right now.' });
    }
    const paidBefore = sub.customerId
      ? await this.prisma.payment.count({ where: { customerId: sub.customerId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, amountMinor: { gt: 0 } } })
      : 0;
    if (sub.trialUsedAt || paidBefore || this.running(sub, new Date()) || (sub.status === 'ACTIVE' && sub.planCode !== 'FREE' && sub.billingMode === 'PLAN' && sub.currentPeriodEnd)) {
      throw new BadRequestException({ code: 'TRIAL_ALREADY_USED', message: 'This workspace has already used its trial or has a paid subscription.' });
    }
    const eligible = (await this.publishedModules()).filter((m) => m.trialEligible);
    const chosen = codes?.length ? eligible.filter((m) => codes.map((c) => c.toUpperCase()).includes(m.code)) : eligible;
    if (!chosen.length) throw new BadRequestException({ code: 'TRIAL_NOT_AVAILABLE', message: 'No modules can be trialled right now.' });

    const ws = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerId: true } });
    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: ws.ownerId } });
    const customer = sub.customerId ? await this.prisma.billingCustomer.findUnique({ where: { id: sub.customerId } }) : null;
    const claims: Array<{ kind: string; identityHash: string }> = [{ kind: 'USER', identityHash: this.hash('USER', owner.id) }];
    if (owner.phoneNumber && owner.phoneVerifiedAt) claims.push({ kind: 'PHONE', identityHash: this.hash('PHONE', owner.phoneNumber) });
    if (owner.email && owner.emailVerifiedAt) claims.push({ kind: 'EMAIL', identityHash: this.hash('EMAIL', owner.email) });
    if (customer?.taxId) claims.push({ kind: 'TAX_ID', identityHash: this.hash('TAX_ID', customer.taxId) });
    if (await this.prisma.trialClaim.count({ where: { identityHash: { in: claims.map((c) => c.identityHash) } } })) {
      throw new BadRequestException({ code: 'TRIAL_ALREADY_USED', message: 'A free trial was already used by this account, phone number, email or tax ID.' });
    }
    const days = s['billing.trial.days'];
    const seats = s['billing.trial.memberLimit'];
    const by: ChangeSource = { source: 'CUSTOMER', actorId: userId, reason: 'Free trial' };
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.trialClaim.createMany({ data: claims.map((c) => ({ ...c, workspaceId })) });
          const fresh = await tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
          for (const m of chosen) {
            const terms = this.modular.moduleTerms(m);
            const existing = await tx.subscriptionItem.findUnique({ where: { subscriptionId_moduleCode: { subscriptionId: sub.id, moduleCode: m.code } } });
            const data = { status: 'ACTIVE', seats: Math.max(seats, 1), pendingSeats: null, removedAt: null, terms: JSON.stringify(terms), moduleName: m.name };
            if (existing) await tx.subscriptionItem.update({ where: { id: existing.id }, data });
            else await tx.subscriptionItem.create({ data: { ...data, subscriptionId: sub.id, workspaceId, moduleId: m.id, moduleCode: m.code } });
          }
          const now = new Date();
          await this.modular.sync(
            tx,
            fresh,
            'TRIAL_STARTED',
            { status: 'TRIAL', trialEndsAt: new Date(now.getTime() + days * 86_400_000), trialUsedAt: now, currentPeriodStart: now, currentPeriodEnd: null, billingCycle: 'MONTHLY', graceEndsAt: null, cancelAtPeriodEnd: false, cancelledAt: null },
            by,
          );
          await this.modular.seatOwner(tx, workspaceId, chosen.map((m) => m.code));
        },
        { timeout: 20_000 },
      );
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
        throw new BadRequestException({ code: 'TRIAL_ALREADY_USED', message: 'A free trial was already used by this account, phone number, email or tax ID.' });
      }
      throw err;
    }
    this.entitlements.invalidate(workspaceId);
    await this.metering.notifyBilling(
      workspaceId,
      'billing.subscription_changed',
      { status: 'on a free trial', detail: `Your ${days}-day trial of ${chosen.map((m) => m.name).join(' and ')} has started.` },
      `trial:${workspaceId}`,
      { title: 'Your free trial has started', body: `${days} days of ${chosen.map((m) => m.name).join(' and ')}.` },
    );
  }

  // ------------------------------------------------------ Changes at renewal

  /**
   * Seat reductions, module removals and billing-period changes take effect at the next renewal.
   * A module cannot be reduced below the seats currently assigned.
   */
  async scheduleRenewal(userId: string, workspaceId: string, d: { cycle?: ModularCycle; modules?: ModuleChoice[]; remove?: string[]; keep?: string[] }) {
    const sub = await this.sub(workspaceId);
    if (sub.billingMode !== 'MODULAR' || !['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'].includes(sub.status)) {
      throw new BadRequestException({ code: 'NOTHING_TO_SCHEDULE', message: 'Changes at renewal need an active modular subscription.' });
    }
    if (d.cycle && !MODULAR_CYCLES.includes(d.cycle)) throw new BadRequestException({ code: 'CYCLE_NOT_AVAILABLE', message: 'Choose monthly or yearly billing.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "workspace_subscriptions" WHERE "id" = ${sub.id} FOR UPDATE`;
      const items = await this.modular.liveItems(sub.id, tx);
      const find = (code: string) => {
        const i = items.find((x) => x.moduleCode === code.toUpperCase());
        if (!i) throw new BadRequestException({ code: 'MODULE_NOT_SUBSCRIBED', message: `This workspace does not have ${code}.` });
        return i;
      };
      for (const m of d.modules || []) {
        const i = find(m.code);
        const terms = this.modular.itemTerms(i);
        wrap(() => assertSeats(terms, m.seats));
        if (m.seats > i.seats) {
          throw new BadRequestException({ code: 'USE_CHECKOUT', message: `Adding ${terms.name} seats is charged now. Use “Add seats”.` });
        }
        const assigned = await tx.moduleSeatAssignment.count({ where: { workspaceId, moduleCode: i.moduleCode } });
        if (m.seats < assigned) {
          throw new BadRequestException({ code: 'SEATS_IN_USE', message: `${assigned} ${terms.name} seats are assigned. Release ${assigned - m.seats} before reducing to ${m.seats}.` });
        }
        await tx.subscriptionItem.update({ where: { id: i.id }, data: { pendingSeats: m.seats === i.seats ? null : m.seats } });
      }
      for (const code of d.remove || []) {
        const i = find(code);
        await tx.subscriptionItem.update({ where: { id: i.id }, data: { status: 'SCHEDULED_REMOVAL' } });
      }
      for (const code of d.keep || []) {
        const i = find(code);
        if (i.status === 'SCHEDULED_REMOVAL') await tx.subscriptionItem.update({ where: { id: i.id }, data: { status: 'ACTIVE' } });
      }
      const after = await this.modular.liveItems(sub.id, tx);
      if (!after.some((i) => i.status === 'ACTIVE')) {
        throw new BadRequestException({ code: 'USE_CANCEL', message: 'To stop every module, cancel the subscription instead.' });
      }
      const pending = parseJson<Record<string, unknown>>(sub.pendingChange, {});
      const cycle = d.cycle && d.cycle !== sub.billingCycle ? d.cycle : d.cycle ? undefined : (pending.cycle as ModularCycle | undefined);
      const fresh = await tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
      await this.subscriptions.change(
        fresh,
        'CHANGE_SCHEDULED',
        { pendingChange: cycle ? JSON.stringify({ cycle, effectiveAt: sub.currentPeriodEnd }) : null },
        { source: 'CUSTOMER', actorId: userId, reason: 'Changes from the next renewal' },
        tx,
      );
      // Open renewal orders were priced before this change
      const open = await tx.payment.findMany({ where: { workspaceId, purpose: 'MODULAR', provider: 'MANUAL', status: 'PENDING' } });
      const renewals = open.filter((p) => parseJson<Intent | null>(p.intent, null)?.modular?.mode === 'RENEW').map((p) => p.id);
      if (renewals.length) await this.closeOpen(tx, workspaceId, 'CANCELLED', 'Renewal changed; a new invoice will be issued', renewals);
    });
    this.entitlements.invalidate(workspaceId);
  }

  // --------------------------------------------------------------- Renewals

  /**
   * Issues renewal invoices ahead of each period end (manual payments), once per period. Safe to run
   * repeatedly and on several instances: the subscription row is locked while checking.
   */
  async issueRenewals(now = new Date()): Promise<number> {
    const s = await this.settings.all();
    if (!s['billing.manual.enabled'] || !(await this.prisma.paymentMethodConfig.count({ where: { isActive: true } }))) return 0;
    const horizon = new Date(now.getTime() + s['billing.renewalNoticeDays'] * 86_400_000);
    const due = await this.prisma.workspaceSubscription.findMany({
      where: { billingMode: 'MODULAR', status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] }, cancelAtPeriodEnd: false, currentPeriodEnd: { lte: horizon }, workspace: { deletedAt: null } },
      take: 200,
    });
    let n = 0;
    for (const sub of due) {
      try {
        const intent = await this.renewalQuote(sub.workspaceId, now);
        if (intent.totalMinor <= 0) continue;
        const periodKey = intent.modular?.basePeriodEnd || 'none';
        const created = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "workspace_subscriptions" WHERE "id" = ${sub.id} FOR UPDATE`;
          const open = await tx.payment.findMany({ where: { workspaceId: sub.workspaceId, purpose: 'MODULAR', status: { in: OPEN_ORDER } } });
          if (open.length) return null;
          const key = `renewal:${sub.workspaceId}:${periodKey}`;
          if (await tx.payment.findUnique({ where: { idempotencyKey: key } })) return null;
          const p = await tx.payment.create({
            data: {
              workspaceId: sub.workspaceId,
              customerId: sub.customerId,
              purpose: 'MODULAR',
              provider: 'MANUAL',
              status: 'PENDING',
              amountMinor: intent.totalMinor,
              currency: intent.currency,
              intent: JSON.stringify(intent),
              createdBy: null,
              idempotencyKey: key,
              expiresAt: new Date(Math.max((sub.currentPeriodEnd as Date).getTime(), now.getTime()) + s['saas.graceDays'] * 86_400_000),
            },
          });
          const invoice = await this.billing.issueInvoice(tx, p, intent, sub, 'OPEN');
          return { p, invoice };
        });
        if (!created) continue;
        n++;
        await this.metering.notifyBilling(
          sub.workspaceId,
          'billing.invoice_issued',
          { amount: fmt(created.p.amountMinor, created.p.currency), invoice_number: created.invoice.invoiceNumber, due_date: (sub.currentPeriodEnd as Date).toISOString().slice(0, 10) },
          `invoice:${created.invoice.id}`,
          { title: `Renewal invoice ${created.invoice.invoiceNumber}`, body: `${fmt(created.p.amountMinor, created.p.currency)} renews your modules.` },
        );
      } catch (err) {
        this.logger.warn(`Renewal invoice skipped for ${sub.workspaceId}: ${(err as Error).message}`);
      }
    }
    return n;
  }

  /** Unpaid manual orders lapse after their validity; their invoices are voided. Orders under review are kept. */
  async expireOrders(now = new Date()): Promise<number> {
    const stale = await this.prisma.payment.findMany({ where: { provider: 'MANUAL', status: 'PENDING', expiresAt: { lte: now } }, take: 200 });
    let n = 0;
    for (const p of stale) {
      const closed = await this.prisma.$transaction((tx) => this.closeOpen(tx, p.workspaceId, 'EXPIRED', 'Not paid before the due date', [p.id]));
      if (!closed.length) continue;
      n++;
      const invoice = await this.prisma.workspaceInvoice.findUnique({ where: { paymentId: p.id } });
      await this.metering.notifyBilling(
        p.workspaceId,
        'billing.order_expired',
        { amount: fmt(p.amountMinor, p.currency), invoice_number: invoice?.invoiceNumber || '' },
        `expired:${p.id}`,
        { title: 'Unpaid order expired', body: `Invoice ${invoice?.invoiceNumber || ''} was voided. Nothing changed in your subscription.` },
      );
    }
    return n;
  }
}
