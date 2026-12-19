import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Payment, Prisma, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AccountNoticeService } from '../../auth/services/account-notice.service';
import { AllowanceKind, AllowancesService } from '../core/allowances.service';
import { BillingCycle, CYCLE_MONTHS, PlanTerms, addMonths, parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { MeteringService } from '../core/metering.service';
import { PlatformAuditService, PlatformActor, SYSTEM_ACTOR } from '../core/platform-audit.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { ChangeSource, PlanWithEntitlements, SubscriptionsService } from '../core/subscriptions.service';
import { WalletsService } from '../core/wallets.service';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { SpendCategory } from '../commerce/commerce.constants';
import { AffiliatesService } from './affiliates.service';
import { CouponsService } from './coupons.service';
import { GatewayEvent, PaymentGateway, ProviderKey, RazorpayGateway, StripeGateway } from './gateways';
import { ModularIntent, ModularSubscriptionService } from '../modular/modular-subscription.service';

type Tx = Prisma.TransactionClient;
export interface QuoteLine {
  description: string;
  quantity: number;
  unitMinor: number;
  amountMinor: number;
}
export interface Intent {
  purpose: 'SUBSCRIPTION' | 'SEATS' | 'WALLET' | 'MODULAR' | 'ALLOWANCE';
  modular?: ModularIntent;
  /** Extra workspaces for an owner, or extra member slots for this workspace. */
  allowance?: {
    kind: AllowanceKind;
    quantity: number;
    userId: string | null;
    workspaceId: string;
    /** ADD: more slots until the current period ends (prorated). RENEW: the next monthly period. */
    mode: 'ADD' | 'RENEW';
    periodStart: string;
    periodEnd: string;
  };
  planId?: string;
  planRevision?: number;
  cycle?: BillingCycle;
  seats?: number;
  addSeats?: number;
  mode?: 'NEW' | 'RENEW' | 'UPGRADE';
  walletMinor?: number;
  /** Unified checkout (DEC-497): part of the total paid from the wallet; decided by the server, never the client. */
  walletPayMinor?: number;
  walletCategory?: SpendCategory;
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  couponId?: string | null;
  taxDetails?: Array<{ name: string; rateBps: number; amountMinor: number }>;
}
interface PurchaseRequest {
  planId: string;
  cycle: BillingCycle;
  seats?: number;
  coupon?: string;
}

const OPEN = ['CREATED', 'PENDING'];
/** Part of an order paid from the wallet (server-decided, DEC-497). */
export const walletPartOf = (i: Pick<Intent, 'walletPayMinor' | 'totalMinor'>) => Math.max(0, Math.min(i.walletPayMinor || 0, i.totalMinor));
/** What is still owed through a gateway or a manual payment. */
export const payableOf = (i: Pick<Intent, 'walletPayMinor' | 'totalMinor'>) => i.totalMinor - walletPartOf(i);
/** Manual orders that were closed without payment can never be fulfilled afterwards. */
const CLOSED_MANUAL = ['CANCELLED', 'EXPIRED', 'FAILED'];
const fmt = (minor: number, currency: string) => `${currency} ${(minor / 100).toFixed(2)}`;

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  private readonly gateways: Record<ProviderKey, PaymentGateway>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly entitlements: EntitlementsService,
    private readonly wallets: WalletsService,
    private readonly coupons: CouponsService,
    private readonly affiliates: AffiliatesService,
    private readonly metering: MeteringService,
    private readonly audit: PlatformAuditService,
    private readonly notices: AccountNoticeService,
    razorpay: RazorpayGateway,
    stripe: StripeGateway,
    private readonly modular: ModularSubscriptionService,
    @Optional() private readonly allowances?: AllowancesService,
    @Optional() private readonly ledger?: WalletLedgerEngine,
  ) {
    this.gateways = { RAZORPAY: razorpay, STRIPE: stripe };
  }

  // --------------------------------------------------------------- Gateways

  providers() {
    return Object.values(this.gateways).map((g) => ({
      provider: g.key,
      configured: g.isConfigured(),
      webhookConfigured: g.webhookConfigured(),
    }));
  }

  async activeGateway(): Promise<PaymentGateway | null> {
    const chosen = (await this.settings.get('billing.provider')) as ProviderKey | null;
    if (chosen && this.gateways[chosen]?.isConfigured()) return this.gateways[chosen];
    return Object.values(this.gateways).find((g) => g.isConfigured()) || null;
  }

  // ----------------------------------------------------------------- Quotes

  private price(plan: PlanWithEntitlements, cycle: BillingCycle): number {
    const p = this.subscriptions.terms(plan).prices[cycle];
    if (p === null) {
      throw new BadRequestException({ code: 'CYCLE_NOT_AVAILABLE', message: 'This plan is not sold for that billing period.' });
    }
    return p;
  }

  private seatPrice(terms: PlanTerms, cycle: BillingCycle): number {
    const p = terms.seatPrices[cycle];
    if (p === null) {
      throw new BadRequestException({ code: 'SEATS_NOT_AVAILABLE', message: 'This plan does not sell additional seats.' });
    }
    return p;
  }

  /** Full price of one cycle for a set of terms, per the plan's pricing model. */
  private cyclePrice(t: PlanTerms, cycle: BillingCycle, seats: number): QuoteLine[] {
    const base = t.prices[cycle] ?? 0;
    const lines: QuoteLine[] = [];
    if (t.pricingModel === 'PER_SEAT') {
      lines.push({ description: `${t.planName} members`, quantity: t.includedSeats + seats, unitMinor: base, amountMinor: base * (t.includedSeats + seats) });
    } else {
      lines.push({ description: `${t.planName} (${cycle.toLowerCase()})`, quantity: 1, unitMinor: base, amountMinor: base });
      if (seats > 0) {
        const unit = this.seatPrice(t, cycle);
        lines.push({ description: 'Additional seats', quantity: seats, unitMinor: unit, amountMinor: unit * seats });
      }
    }
    return lines;
  }

  /** Share of the paid period that is still unused, 0..1. */
  private unused(sub: WorkspaceSubscription, now = Date.now()): number {
    if (sub.status !== 'ACTIVE' || !sub.currentPeriodEnd) return 0;
    const start = sub.currentPeriodStart.getTime();
    const end = sub.currentPeriodEnd.getTime();
    return end <= now || end <= start ? 0 : Math.min(1, (end - now) / (end - start));
  }

  private async taxed(
    lines: QuoteLine[],
    discountMinor: number,
    customerId: string | null,
  ): Promise<Pick<Intent, 'subtotalMinor' | 'discountMinor' | 'taxMinor' | 'totalMinor' | 'taxDetails'>> {
    const s = await this.settings.all();
    const subtotalMinor = Math.max(0, lines.reduce((n, l) => n + l.amountMinor, 0));
    const discount = Math.min(discountMinor, subtotalMinor);
    const net = subtotalMinor - discount;
    const rate = s['billing.taxRateBps'];
    const taxMinor = s['billing.taxMode'] === 'NONE' ? 0 : Math.round((net * rate) / 10_000);
    let taxDetails: Intent['taxDetails'] = [];
    if (taxMinor > 0 && s['billing.taxMode'] === 'GST') {
      const customer = customerId ? await this.prisma.billingCustomer.findUnique({ where: { id: customerId } }) : null;
      const state = parseJson<{ stateCode?: string }>(customer?.address, {}).stateCode || '';
      if (state && state === s['billing.sellerStateCode']) {
        const half = Math.floor(taxMinor / 2);
        taxDetails = [
          { name: 'CGST', rateBps: rate / 2, amountMinor: half },
          { name: 'SGST', rateBps: rate / 2, amountMinor: taxMinor - half },
        ];
      } else taxDetails = [{ name: 'IGST', rateBps: rate, amountMinor: taxMinor }];
    } else if (taxMinor > 0) taxDetails = [{ name: 'Tax', rateBps: rate, amountMinor: taxMinor }];
    return { subtotalMinor, discountMinor: discount, taxMinor, totalMinor: net + taxMinor, taxDetails };
  }

  private async sub(workspaceId: string): Promise<WorkspaceSubscription> {
    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub) {
      throw new BadRequestException({ code: 'NO_SUBSCRIPTION', message: 'Personal workspaces do not need a subscription.' });
    }
    return sub;
  }

  async quote(workspaceId: string, req: PurchaseRequest): Promise<Intent> {
    const sub = await this.sub(workspaceId);
    const plan = await this.subscriptions.plan({ id: req.planId });
    if (plan.status !== 'PUBLISHED' || plan.isSystem || (plan.isCustom && sub.planId !== plan.id)) {
      throw new BadRequestException({ code: 'PLAN_NOT_AVAILABLE', message: 'This plan is not available for purchase.' });
    }
    if (!this.subscriptions.isPaid(plan)) {
      throw new BadRequestException({ code: 'NOTHING_TO_PAY', message: 'This plan is free. Switch to it without checkout.' });
    }
    if (sub.billingMode === 'MODULAR' && this.unused(sub) > 0) {
      throw new BadRequestException({
        code: 'MODULAR_SUBSCRIPTION_ACTIVE',
        message: 'This workspace pays per module. Plans can be chosen when the current paid period ends.',
      });
    }
    const seats = Math.max(0, req.seats ?? sub.seats ?? 0);
    const renewing = sub.planId === plan.id && sub.status !== 'TRIAL' && sub.status !== 'COMPLIMENTARY';
    const current = parseJson<PlanTerms | null>(sub.terms, null);
    // A renewal keeps the agreed terms; a new purchase uses the plan's current ones
    const terms = renewing && current && sub.billingCycle === req.cycle ? current : this.subscriptions.terms(plan);
    if (terms.prices[req.cycle] === null) this.price(plan, req.cycle);
    if (terms.maxSeats !== null && terms.includedSeats + seats > terms.maxSeats) {
      throw new BadRequestException({ code: 'TOO_MANY_SEATS', message: `This plan allows up to ${terms.maxSeats} members.` });
    }
    if (terms.includedSeats + seats < plan.minSeats) {
      throw new BadRequestException({ code: 'TOO_FEW_SEATS', message: `This plan needs at least ${plan.minSeats} members.` });
    }
    const lines = this.cyclePrice(terms, req.cycle, seats);
    let mode: Intent['mode'] = renewing ? 'RENEW' : 'NEW';
    const left = this.unused(sub);
    if (!renewing && current && left > 0) {
      const paid = this.cyclePrice(current, sub.billingCycle as BillingCycle, sub.seats).reduce((n, l) => n + l.amountMinor, 0);
      const credit = Math.min(Math.floor(paid * left), lines.reduce((n, l) => n + l.amountMinor, 0));
      if (credit > 0) {
        mode = 'UPGRADE';
        lines.push({ description: `Credit for unused ${current.planName}`, quantity: 1, unitMinor: -credit, amountMinor: -credit });
      }
    }
    const subtotal = lines.reduce((n, l) => n + l.amountMinor, 0);
    let discount = 0;
    let couponId: string | null = null;
    if (req.coupon) {
      const r = await this.coupons.validate(req.coupon, {
        customerId: sub.customerId || '',
        planId: plan.id,
        subtotalMinor: subtotal,
        currency: terms.currency,
      });
      if (r.coupon.type === 'TRIAL_DAYS') {
        throw new BadRequestException({ code: 'COUPON_NOT_VALID', message: 'Apply this code from the trial section of your billing page.' });
      }
      discount = r.discountMinor;
      couponId = r.coupon.id;
    } else if (renewing) {
      // A multi-cycle discount continues on renewals
      const last = await this.prisma.couponRedemption.findFirst({
        where: { workspaceId, discountMinor: { gt: 0 } },
        orderBy: { createdAt: 'desc' },
        include: { coupon: true },
      });
      if (last && last.cyclesUsed < last.coupon.durationCycles) {
        discount =
          last.coupon.type === 'PERCENT'
            ? Math.floor((subtotal * Math.min(100, last.coupon.value)) / 100)
            : Math.min(last.coupon.value, subtotal);
      }
    }
    return {
      purpose: 'SUBSCRIPTION',
      planId: plan.id,
      planRevision: plan.revision,
      cycle: req.cycle,
      seats,
      mode,
      lines,
      currency: terms.currency,
      couponId,
      ...(await this.taxed(lines, discount, sub.customerId)),
    };
  }

  async quoteSeats(workspaceId: string, addSeats: number): Promise<Intent> {
    const sub = await this.sub(workspaceId);
    const terms = parseJson<PlanTerms | null>(sub.terms, null);
    if (!terms || sub.status !== 'ACTIVE' || !sub.currentPeriodEnd) {
      throw new BadRequestException({ code: 'SEATS_NOT_AVAILABLE', message: 'Additional seats need an active paid plan.' });
    }
    if (!Number.isInteger(addSeats) || addSeats < 1) {
      throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Choose how many seats to add.' });
    }
    if (terms.maxSeats !== null && terms.includedSeats + sub.seats + addSeats > terms.maxSeats) {
      throw new BadRequestException({ code: 'TOO_MANY_SEATS', message: `This plan allows up to ${terms.maxSeats} members.` });
    }
    const cycle = sub.billingCycle as BillingCycle;
    const full = terms.pricingModel === 'PER_SEAT' ? (terms.prices[cycle] ?? 0) : this.seatPrice(terms, cycle);
    const unit = Math.ceil(full * this.unused(sub));
    const lines = [
      { description: 'Additional seats (until the current period ends)', quantity: addSeats, unitMinor: unit, amountMinor: unit * addSeats },
    ];
    return { purpose: 'SEATS', addSeats, lines, currency: terms.currency, ...(await this.taxed(lines, 0, sub.customerId)) };
  }

  async quoteWallet(workspaceId: string, amountMinor: number): Promise<Intent> {
    const sub = await this.sub(workspaceId);
    if (!Number.isInteger(amountMinor) || amountMinor < 100) {
      throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'Enter a recharge amount of at least 1.00.' });
    }
    const lines = [{ description: 'Wallet recharge', quantity: 1, unitMinor: amountMinor, amountMinor }];
    return {
      purpose: 'WALLET',
      walletMinor: amountMinor,
      lines,
      currency: await this.settings.get('branding.defaultCurrency'),
      ...(await this.taxed(lines, 0, sub.customerId)),
    };
  }

  // --------------------------------------------------------------- Checkout

  /** Creates the order. Nothing is granted here: only a verified payment fulfils it. */
  async checkout(userId: string, workspaceId: string, intent: Intent, idempotencyKey?: string) {
    const sub = await this.sub(workspaceId);
    const key = idempotencyKey ? `${workspaceId}:${idempotencyKey}` : null;
    if (key) {
      const seen = await this.prisma.payment.findUnique({ where: { idempotencyKey: key } });
      if (seen) return this.checkoutView(seen);
    }
    if (intent.totalMinor > 0 && payableOf(intent) === 0) return this.payFromWallet(userId, workspaceId, intent, key);
    if (intent.totalMinor === 0) {
      if (!['SUBSCRIPTION', 'MODULAR', 'ALLOWANCE'].includes(intent.purpose)) {
        throw new BadRequestException({ code: 'NOTHING_TO_PAY', message: 'There is nothing to pay.' });
      }
      const p = await this.createPayment(userId, workspaceId, sub, intent, 'OFFLINE', key);
      await this.fulfil(p.id, { kind: 'PAID', amountMinor: 0, currency: intent.currency }, SYSTEM_ACTOR);
      return this.checkoutView(await this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } }));
    }
    const gateway = await this.activeGateway();
    if (!gateway) {
      throw new BadRequestException({
        code: 'PAYMENTS_NOT_CONFIGURED',
        message: 'Online payment is not available yet. Contact support to pay by bank transfer.',
      });
    }
    // The wallet part is reserved before the customer is sent to pay the rest
    const p = await this.prisma.$transaction(async (tx) => {
      const created = await this.createPayment(userId, workspaceId, sub, intent, gateway.key, key, {}, tx);
      if (created.walletMinor > 0) await this.ledger!.reserveOrder(tx, created);
      return created;
    });
    try {
      const web = this.notices.webUrl('/billing');
      const o = await gateway.createCheckout(p, {
        description: intent.lines[0].description,
        returnUrl: `${web}?payment=${p.id}`,
      });
      return this.checkoutView(
        await this.prisma.payment.update({ where: { id: p.id }, data: { ...o, status: 'PENDING' } }),
      );
    } catch (err) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({
          where: { id: p.id },
          data: { status: 'FAILED', failureCode: 'PROVIDER_ERROR', failureMessage: (err as Error).message.slice(0, 200), idempotencyKey: null },
        });
        await this.ledger?.releaseOrder(tx, p.id);
      });
      throw err;
    }
  }

  createPayment(
    userId: string | null,
    workspaceId: string,
    sub: WorkspaceSubscription,
    intent: Intent,
    provider: string,
    idempotencyKey: string | null,
    extra: Partial<Prisma.PaymentUncheckedCreateInput> = {},
    tx?: Tx,
  ): Promise<Payment> {
    const walletMinor = walletPartOf(intent);
    if (walletMinor > 0 && !this.ledger) throw new ServiceUnavailableException({ code: 'WALLET_UNAVAILABLE', message: 'Wallet payments are not available.' });
    const create = async (db: Tx) => {
      // A coupon is reserved by the order that uses it, so concurrent checkouts can never pass its limits
      if (intent.couponId && sub.customerId) await this.coupons.reserve(db, intent.couponId, sub.customerId);
      return db.payment.create({
      data: {
        workspaceId,
        customerId: sub.customerId,
        purpose: intent.purpose,
        provider,
        walletMinor,
        walletCategory: walletMinor > 0 ? intent.walletCategory || 'MODULE' : null,
        amountMinor: intent.totalMinor - walletMinor,
        currency: intent.currency,
        intent: JSON.stringify(intent),
        couponId: intent.couponId,
        createdBy: userId,
        idempotencyKey,
        ...extra,
      },
      });
    };
    // The coupon row lock needs a transaction; without a coupon a single insert is already atomic
    if (tx) return create(tx);
    return intent.couponId ? this.prisma.$transaction(create) : create(this.prisma);
  }

  /**
   * An order paid entirely from the wallet (DEC-497): order, wallet debit, fulfilment, invoice and receipt are one
   * transaction, so an interruption can never take money without granting what was bought (or the reverse).
   */
  async payFromWallet(userId: string, workspaceId: string, intent: Intent, key: string | null) {
    if (!this.ledger) throw new ServiceUnavailableException({ code: 'WALLET_UNAVAILABLE', message: 'Wallet payments are not available.' });
    if (intent.purpose === 'WALLET') throw new BadRequestException({ code: 'WALLET_CANNOT_PAY_TOPUP', message: 'A wallet recharge cannot be paid from the same wallet.' });
    const sub = await this.sub(workspaceId);
    const id = await this.prisma.$transaction(
      async (tx) => {
        if (key) {
          const seen = await tx.payment.findUnique({ where: { idempotencyKey: key } });
          if (seen) return seen.id;
        }
        const p = await this.createPayment(userId, workspaceId, sub, intent, 'WALLET', key, {}, tx);
        const note = await this.fulfilInTx(tx, p.id, { kind: 'PAID', amountMinor: 0, currency: intent.currency }, SYSTEM_ACTOR);
        if (note) throw new ConflictException({ code: note === 'WALLET_SHORTFALL' ? 'WALLET_BALANCE_CHANGED' : 'NOT_FULFILLED', message: note === 'WALLET_SHORTFALL' ? 'Your wallet no longer covers this order.' : note });
        return p.id;
      },
      { timeout: 20_000 },
    );
    await this.afterFulfilled(id);
    return this.checkoutView(await this.prisma.payment.findUniqueOrThrow({ where: { id } }));
  }

  checkoutView(p: Payment) {
    return { paymentId: p.id, status: p.status, provider: p.provider, amountMinor: p.amountMinor, walletMinor: p.walletMinor, totalMinor: p.amountMinor + p.walletMinor, fulfillmentStatus: p.fulfillmentStatus, currency: p.currency, checkoutUrl: p.checkoutUrl, expiresAt: p.expiresAt };
  }

  // ---------------------------------------------------------------- Webhook

  async webhook(provider: ProviderKey, raw: Buffer | undefined, headers: Record<string, string | undefined>) {
    const gateway = this.gateways[provider];
    if (!gateway || !raw) throw new NotFoundException('Unknown payment provider.');
    const e = gateway.parseWebhook(raw, headers);
    return this.ingest(provider, e);
  }

  /** Stores a verified provider event once, then applies it. Replays are acknowledged and ignored. */
  async ingest(provider: ProviderKey, e: GatewayEvent): Promise<{ status: string }> {
    let row;
    try {
      row = await this.prisma.paymentEvent.create({
        data: { provider, eventId: e.eventId, type: e.type, payload: JSON.stringify(e) },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code !== 'P2002') throw err;
      row = await this.prisma.paymentEvent.findUniqueOrThrow({
        where: { provider_eventId: { provider, eventId: e.eventId } },
      });
      if (row.status === 'PROCESSED' || row.status === 'IGNORED') return { status: 'DUPLICATE' };
    }
    return this.processEvent(row.id);
  }

  async processEvent(id: string): Promise<{ status: string }> {
    const row = await this.prisma.paymentEvent.findUniqueOrThrow({ where: { id } });
    if (row.status === 'PROCESSED') return { status: 'DUPLICATE' };
    const e = JSON.parse(row.payload) as GatewayEvent;
    try {
      const status = await this.applyEvent(row.provider as ProviderKey, e);
      await this.prisma.paymentEvent.update({
        where: { id },
        data: { status: status.applied ? 'PROCESSED' : 'IGNORED', paymentId: status.paymentId, attempts: { increment: 1 }, processedAt: new Date(), error: status.note },
      });
      return { status: status.applied ? 'PROCESSED' : 'IGNORED' };
    } catch (err) {
      await this.prisma.paymentEvent.update({
        where: { id },
        data: { status: 'FAILED', attempts: { increment: 1 }, error: (err as Error).message.slice(0, 300) },
      });
      throw err;
    }
  }

  private async applyEvent(
    provider: ProviderKey,
    e: GatewayEvent,
  ): Promise<{ applied: boolean; paymentId?: string; note?: string }> {
    if (e.kind === 'OTHER') return { applied: false };
    const where: Prisma.PaymentWhereInput[] = [
      ...(e.providerOrderId ? [{ providerOrderId: e.providerOrderId }] : []),
      ...(e.providerPaymentId ? [{ providerPaymentId: e.providerPaymentId }] : []),
    ];
    const p = where.length ? await this.prisma.payment.findFirst({ where: { provider, OR: where } }) : null;
    if (!p) return { applied: false, note: 'No matching payment' };
    if (e.kind === 'PAID') {
      const note = await this.fulfil(p.id, e, SYSTEM_ACTOR);
      return { applied: !note, paymentId: p.id, note: note || undefined };
    }
    if (e.kind === 'FAILED') {
      const r = await this.prisma.$transaction(async (tx) => {
        const u = await tx.payment.updateMany({
          where: { id: p.id, status: { in: OPEN } },
          data: { status: 'FAILED', failureMessage: e.failureMessage?.slice(0, 200) },
        });
        if (u.count === 1) await this.ledger?.releaseOrder(tx, p.id);
        return u;
      });
      return { applied: r.count === 1, paymentId: p.id };
    }
    return { applied: await this.settleRefund(p.id, e), paymentId: p.id };
  }

  async reconcile(paymentId: string): Promise<Payment> {
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const gateway = this.gateways[p.provider as ProviderKey];
    if (!OPEN.concat('FAILED').includes(p.status) || !gateway?.isConfigured()) return p;
    const e = await gateway.fetchStatus(p);
    if (e) await this.ingest(p.provider as ProviderKey, e);
    return this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  }

  /** Lets the customer's return page ask the provider directly instead of trusting the browser. */
  async refreshOwn(workspaceId: string, paymentId: string) {
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, workspaceId } });
    if (!p) throw new NotFoundException('Payment not found.');
    return this.checkoutView(await this.reconcile(p.id));
  }

  // -------------------------------------------------------------- Fulfilment

  /** Applies a verified payment exactly once. Returns a note when it was not applied. */
  async fulfil(
    paymentId: string,
    e: Pick<GatewayEvent, 'kind' | 'amountMinor' | 'currency' | 'providerPaymentId'>,
    actor: PlatformActor,
    reason?: string,
  ): Promise<string | null> {
    const done = await this.prisma.$transaction((tx) => this.fulfilInTx(tx, paymentId, e, actor, reason), { timeout: 20_000 });
    if (done === null) await this.afterFulfilled(paymentId);
    return done;
  }

  /**
   * Fulfils a verified payment inside the caller's transaction: wallet part, grant, coupon, invoice, receipt and
   * audit commit together or not at all. Returns null when fulfilled, otherwise why not.
   */
  async fulfilInTx(
    tx: Tx,
    paymentId: string,
    e: Pick<GatewayEvent, 'kind' | 'amountMinor' | 'currency' | 'providerPaymentId'>,
    actor: PlatformActor,
    reason?: string,
  ): Promise<string | null> {
    await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
    const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (p.fulfilledAt) return 'Already fulfilled';
    if (p.provider === 'MANUAL' && CLOSED_MANUAL.includes(p.status)) return 'This order is closed';
    if (e.amountMinor !== p.amountMinor || e.currency !== p.currency) {
      await tx.payment.update({
        where: { id: p.id },
        data: { failureCode: 'AMOUNT_MISMATCH', failureMessage: `Provider reported ${e.amountMinor} ${e.currency}` },
      });
      return 'Amount or currency does not match the order';
    }
    const intent = JSON.parse(p.intent) as Intent;
    // The wallet part is settled first: if the money is no longer there nothing is granted (DEC-497)
    const wallet = await (this.ledger?.settleOrder(tx, p) ?? Promise.resolve('NONE' as const));
    if (wallet === 'SHORTFALL') {
      await tx.payment.update({
        where: { id: p.id },
        data: {
          status: e.amountMinor > 0 ? 'SUCCEEDED' : p.status,
          providerPaymentId: e.providerPaymentId,
          succeededAt: e.amountMinor > 0 ? new Date() : null,
          fulfillmentStatus: 'RECONCILIATION_REQUIRED',
          failureCode: 'WALLET_SHORTFALL',
          failureMessage: `The wallet part (${p.walletMinor}) could not be settled; nothing was granted.`,
        },
      });
      await this.audit.log(actor, { action: 'payment.reconciliation_required', targetType: 'payment', targetId: p.id, workspaceId: p.workspaceId, updated: { walletMinor: p.walletMinor, externalMinor: p.amountMinor }, reason }, tx);
      return 'WALLET_SHORTFALL';
    }
    // From here on "amount" means everything that was paid, wallet included
    const paidView: Payment = { ...p, amountMinor: p.amountMinor + p.walletMinor };
    const sub = await tx.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: p.workspaceId } });
    await this.apply(tx, paidView, intent, sub, {
      source: paidView.amountMinor === 0 ? 'CUSTOMER' : 'PAYMENT',
      actorId: p.createdBy,
      reason,
    });
    const now = new Date();
    const paid = await tx.payment.update({
      where: { id: p.id },
      data: { status: 'SUCCEEDED', providerPaymentId: e.providerPaymentId, succeededAt: now, fulfilledAt: now, fulfillmentStatus: 'FULFILLED', failureCode: null, failureMessage: null },
    });
    if (p.customerId && paidView.amountMinor > 0) {
      await tx.billingCustomer.updateMany({ where: { id: p.customerId, firstPaymentAt: null }, data: { firstPaymentAt: now } });
    }
    if (intent.couponId && p.customerId) {
      const coupon = await tx.coupon.findUniqueOrThrow({ where: { id: intent.couponId } });
      const ok = await this.coupons.redeem(coupon, { customerId: p.customerId, workspaceId: p.workspaceId, paymentId: p.id, discountMinor: intent.discountMinor }, tx);
      if (!ok) this.logger.warn(`Coupon ${coupon.code} was exhausted before payment ${p.id}; the quoted price was honoured`);
      if (ok && coupon.type === 'PROMO_CREDIT') {
        await this.wallets.credit(
          p.workspaceId,
          { kind: 'PROMO', amountMinor: coupon.value, category: 'PROMOTION', reason: `Coupon ${coupon.code}`, reference: `coupon:${p.id}` },
          tx,
        );
      }
    } else if (intent.mode === 'RENEW' && intent.discountMinor > 0) {
      const last = await tx.couponRedemption.findFirst({ where: { workspaceId: p.workspaceId, discountMinor: { gt: 0 } }, orderBy: { createdAt: 'desc' } });
      if (last) await tx.couponRedemption.update({ where: { id: last.id }, data: { cyclesUsed: { increment: 1 } } });
    }
    await this.affiliates.onPaid({ ...paid, amountMinor: paidView.amountMinor }, intent.subtotalMinor - intent.discountMinor, tx);
    if (paidView.amountMinor > 0) {
      const invoice = await this.issueInvoice(tx, paid, intent, sub, 'PAID');
      await this.receipt(tx, paid, invoice.id);
    }
    await this.audit.log(
      actor,
      {
        action: 'payment.succeeded',
        targetType: 'payment',
        targetId: p.id,
        workspaceId: p.workspaceId,
        updated: { purpose: p.purpose, amountMinor: p.amountMinor, walletMinor: p.walletMinor, wallet, currency: p.currency, provider: p.provider },
        reason,
      },
      tx,
    );
    return null;
  }

  /** Paid orders waiting for reconciliation (DEC-497): money arrived but the wallet part could not be settled. */
  async reconciliationQueue() {
    const rows = await this.prisma.payment.findMany({
      where: { fulfillmentStatus: 'RECONCILIATION_REQUIRED' },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: { id: true, workspaceId: true, purpose: true, provider: true, status: true, amountMinor: true, walletMinor: true, currency: true, failureMessage: true, succeededAt: true, providerPaymentId: true, workspace: { select: { name: true } } },
    });
    return rows.map((r) => ({ ...r, totalMinor: r.amountMinor + r.walletMinor }));
  }

  /**
   * Re-runs the fulfilment of a paid order flagged for reconciliation, e.g. after the customer topped up. The same
   * idempotent fulfilment runs (payment row locked, fulfilled once); while the wallet is still short nothing changes.
   */
  async retryFulfilment(actor: PlatformActor, paymentId: string, reason: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Order not found.' });
    if (p.fulfillmentStatus !== 'RECONCILIATION_REQUIRED' || p.status !== 'SUCCEEDED') {
      throw new ConflictException({ code: 'NOT_AWAITING_RECONCILIATION', message: 'This order is not waiting for reconciliation.' });
    }
    const note = await this.fulfil(paymentId, { kind: 'PAID', amountMinor: p.amountMinor, currency: p.currency, providerPaymentId: p.providerPaymentId ?? undefined }, actor, reason);
    await this.audit.log(actor, { action: 'payment.fulfilment_retried', targetType: 'payment', targetId: p.id, workspaceId: p.workspaceId, updated: { outcome: note ?? 'FULFILLED' }, reason });
    if (note === 'WALLET_SHORTFALL') {
      throw new ConflictException({ code: 'WALLET_STILL_SHORT', message: 'The wallet still does not cover its part. Ask the customer to top up, or refund the payment.' });
    }
    if (note && note !== 'Already fulfilled') throw new ConflictException({ code: 'NOT_FULFILLED', message: note });
    return this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  }

  /** Cache refresh and the customer notice, after the fulfilment committed. */
  private async afterFulfilled(paymentId: string): Promise<void> {
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    this.subscriptions.changed(p.workspaceId);
    this.entitlements.invalidate(p.workspaceId);
    const total = p.amountMinor + p.walletMinor;
    if (total > 0) {
      await this.metering.notifyBilling(
        p.workspaceId,
        'billing.payment_confirmed',
        { amount: fmt(total, p.currency), reference: p.offlineReference || p.providerPaymentId || p.id.slice(0, 8) },
        `paid:${p.id}`,
        { title: 'Payment confirmed', body: 'Your payment was confirmed. The invoice and receipt are in Billing & Subscription.' },
      );
    }
  }

  private async apply(tx: Tx, p: Payment, i: Intent, sub: WorkspaceSubscription, by: ChangeSource): Promise<void> {
    if (i.purpose === 'MODULAR') {
      await this.modular.apply(tx, p, i.modular as ModularIntent, sub, by);
      return;
    }
    if (i.purpose === 'ALLOWANCE') {
      const a = i.allowance as NonNullable<Intent['allowance']>;
      if (!this.allowances) throw new ServiceUnavailableException({ code: 'ALLOWANCES_UNAVAILABLE', message: 'Allowances are not available.' });
      await this.allowances.grant(
        {
          kind: a.kind,
          userId: a.userId,
          workspaceId: a.workspaceId,
          quantity: a.quantity,
          source: 'PURCHASE',
          paymentId: p.id,
          reason: a.mode === 'RENEW' ? 'Monthly renewal' : 'Purchased',
          createdBy: p.createdBy,
          // Added slots count from payment; a renewal covers the period it was invoiced for
          startsAt: a.mode === 'RENEW' ? new Date(a.periodStart) : new Date(),
          expiresAt: new Date(a.periodEnd),
        },
        tx,
      );
      this.entitlements.invalidate(a.workspaceId);
      return;
    }
    if (i.purpose === 'WALLET') {
      await this.wallets.credit(
        p.workspaceId,
        { kind: 'CASH', amountMinor: i.walletMinor as number, category: 'RECHARGE', reason: 'Wallet recharge', reference: `payment:${p.id}`, actorId: p.createdBy },
        tx,
      );
      return;
    }
    if (i.purpose === 'SEATS') {
      const terms = JSON.parse(sub.terms as string) as PlanTerms;
      const seats = sub.seats + (i.addSeats as number);
      await this.subscriptions.change(sub, 'SEATS_CHANGED', { seats, ...this.subscriptions.mirror(terms, seats) }, by, tx);
      return;
    }
    const cycle = i.cycle as BillingCycle;
    // A second payment for the plan that is already running extends it instead of restarting it
    const running = sub.planId === i.planId && sub.status === 'ACTIVE' && Boolean(sub.currentPeriodEnd);
    if (i.mode === 'RENEW' || running) {
      const end = sub.currentPeriodEnd;
      // Paying early extends the period; paying late starts a new one today
      const start = end && end > new Date() ? end : new Date();
      const terms = JSON.parse(sub.terms as string) as PlanTerms;
      if (sub.billingCycle === cycle && terms.prices[cycle] !== null) {
        await this.subscriptions.change(
          sub,
          'RENEWED',
          {
            status: 'ACTIVE',
            currentPeriodStart: end && end > new Date() ? sub.currentPeriodStart : start,
            currentPeriodEnd: addMonths(start, CYCLE_MONTHS[cycle]),
            seats: i.seats,
            ...this.subscriptions.mirror(terms, i.seats || 0),
            graceEndsAt: null,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            pendingChange: null,
          },
          by,
          tx,
        );
        return;
      }
    }
    const plan = await this.subscriptions.plan({ id: i.planId }, tx);
    await this.subscriptions.applyPlan(
      sub,
      plan,
      { cycle, seats: i.seats || 0, status: 'ACTIVE', periodEnd: this.subscriptions.isPaid(plan) ? undefined : null, type: i.mode === 'UPGRADE' ? 'UPGRADED' : 'PLAN_CHANGED' },
      by,
      tx,
    );
  }

  /** Gap-free yearly numbering shared by invoices and receipts, allocated inside the caller's transaction. */
  async nextNumber(tx: Tx, series: 'invoice' | 'receipt'): Promise<string> {
    const s = await this.settings.all();
    const year = new Date().getUTCFullYear();
    const key = series === 'invoice' ? `billing.invoiceCounter.${year}` : `billing.receiptCounter.${year}`;
    const [row] = await tx.$queryRaw<Array<{ value: string }>>`
      INSERT INTO "system_settings" ("id","key","value","updated_at")
      VALUES (gen_random_uuid()::text, ${key}, '1', now())
      ON CONFLICT ("key") DO UPDATE SET "value" = (("system_settings"."value")::int + 1)::text, "updated_at" = now()
      RETURNING "value"`;
    const prefix = series === 'invoice' ? s['billing.invoicePrefix'] : s['billing.receiptPrefix'];
    return `${prefix}-${year}-${String(row.value).padStart(5, '0')}`;
  }

  /**
   * Issues the invoice for an order. Manual orders get an OPEN invoice when placed; payment marks that same
   * invoice PAID with the service period that actually applies. Amounts never change once issued.
   */
  async issueInvoice(tx: Tx, p: Payment, i: Intent, sub: WorkspaceSubscription, status: 'OPEN' | 'PAID') {
    const after = await tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
    const existing = await tx.workspaceInvoice.findUnique({ where: { paymentId: p.id } });
    if (existing) {
      if (status === 'PAID' && existing.status === 'OPEN') {
        return tx.workspaceInvoice.update({
          where: { id: existing.id },
          data: i.allowance
            ? { status: 'PAID', paidAt: new Date() }
            : { status: 'PAID', paidAt: new Date(), periodStart: after.currentPeriodStart || existing.periodStart, periodEnd: after.currentPeriodEnd || existing.periodEnd },
        });
      }
      return existing;
    }
    const s = await this.settings.all();
    const number = await this.nextNumber(tx, 'invoice');
    const customer = p.customerId ? await tx.billingCustomer.findUnique({ where: { id: p.customerId } }) : null;
    const open = status === 'OPEN';
    // Extra workspaces / members carry their own monthly period
    const periodStart = i.allowance ? new Date(i.allowance.periodStart) : open && i.modular ? new Date(i.modular.periodStart) : after.currentPeriodStart || new Date();
    const periodEnd = i.allowance ? new Date(i.allowance.periodEnd) : open && i.modular ? new Date(i.modular.periodEnd) : after.currentPeriodEnd || new Date();
    return tx.workspaceInvoice.create({
      data: {
        workspaceId: p.workspaceId,
        subscriptionId: sub.id,
        customerId: p.customerId,
        paymentId: p.id,
        invoiceNumber: number,
        amountCents: i.totalMinor,
        subtotalMinor: i.subtotalMinor,
        discountMinor: i.discountMinor,
        taxMinor: i.taxMinor,
        taxDetails: JSON.stringify(i.taxDetails || []),
        lines: JSON.stringify(i.lines),
        currency: i.currency,
        status,
        paidAt: open ? null : new Date(),
        dueAt: open ? p.expiresAt : null,
        periodStart,
        periodEnd,
        seller: JSON.stringify({ name: s['billing.sellerName'], address: s['billing.sellerAddress'], taxId: s['billing.sellerTaxId'], sac: s['billing.sacCode'] }),
        buyer: JSON.stringify({ name: customer?.companyName || customer?.name, email: customer?.billingEmail, taxId: customer?.taxId, address: parseJson(customer?.address, null) }),
      },
    });
  }

  /** One receipt per successful payment. Append-only in the database. */
  private async receipt(tx: Tx, p: Payment, invoiceId: string): Promise<void> {
    if (await tx.paymentReceipt.findUnique({ where: { paymentId: p.id } })) return;
    await tx.paymentReceipt.create({
      data: {
        receiptNumber: await this.nextNumber(tx, 'receipt'),
        paymentId: p.id,
        workspaceId: p.workspaceId,
        invoiceId,
        amountMinor: p.amountMinor + p.walletMinor,
        currency: p.currency,
        method: p.walletMinor > 0 && p.provider !== 'WALLET' ? `${p.provider}+WALLET` : p.provider,
        reference: p.offlineReference || p.providerPaymentId,
      },
    });
  }

  // ---------------------------------------------------------------- Offline

  /** Money received outside a gateway (bank transfer, cheque), recorded by an administrator. */
  async recordOffline(actor: PlatformActor, workspaceId: string, intent: Intent, reference: string, reason: string) {
    const sub = await this.sub(workspaceId);
    if (intent.totalMinor <= 0) throw new BadRequestException({ code: 'NOTHING_TO_PAY', message: 'There is nothing to pay.' });
    const key = `offline:${reference.trim().toLowerCase()}`;
    if (await this.prisma.payment.findUnique({ where: { idempotencyKey: key } })) {
      throw new ConflictException({ code: 'DUPLICATE_REFERENCE', message: 'A payment with this reference was already recorded.' });
    }
    const p = await this.createPayment(actor.userId as string, workspaceId, sub, intent, 'OFFLINE', key, { offlineReference: reference.trim() });
    await this.fulfil(p.id, { kind: 'PAID', amountMinor: p.amountMinor, currency: p.currency }, actor, reason);
    return this.prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
  }

  // ---------------------------------------------------------------- Refunds

  async refund(actor: PlatformActor, paymentId: string, amountMinor: number, reason: string, idempotencyKey: string) {
    const key = `${paymentId}:${idempotencyKey}`;
    const seen = await this.prisma.refund.findUnique({ where: { idempotencyKey: key } });
    if (seen) return seen;
    const claim = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`;
      const duplicate = await tx.refund.findUnique({ where: { idempotencyKey: key } });
      if (duplicate) return { row: duplicate, created: false };
      const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status)) {
        throw new BadRequestException({ code: 'NOT_REFUNDABLE', message: 'Only successful payments can be refunded.' });
      }
      const pending = await tx.refund.aggregate({ where: { paymentId, status: 'PENDING' }, _sum: { amountMinor: true } });
      const left = p.amountMinor - p.refundedMinor - (pending._sum.amountMinor || 0);
      if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor > left) {
        throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'The refund is larger than what is left to refund.' });
      }
      if (p.purpose === 'WALLET') {
        // Returned money must still be in the wallet
        await this.wallets.debit(
          p.workspaceId,
          { kind: 'CASH', amountMinor, category: 'REFUND', reason: 'Recharge refunded', reference: `refund:${key}`, actorId: actor.userId },
          tx,
          { respectHolds: true },
        );
      }
      const r = await tx.refund.create({ data: { paymentId, amountMinor, reason, requestedBy: actor.userId, idempotencyKey: key } });
      await this.audit.log(actor, { action: 'payment.refund.requested', targetType: 'payment', targetId: paymentId, workspaceId: p.workspaceId, updated: { amountMinor }, reason }, tx);
      return { row: r, created: true };
    });
    if (!claim.created) return claim.row;
    const refund = claim.row;
    const p = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (p.provider === 'OFFLINE') {
      // The administrator returned the money outside the app and records it here
      await this.completeRefund(refund.id, true);
    } else {
      let r: Awaited<ReturnType<PaymentGateway['refund']>>;
      try {
        const g = this.gateways[p.provider as ProviderKey];
        if (!g?.isConfigured()) throw new BadRequestException('The payment provider is not configured.');
        r = await g.refund(p, amountMinor, refund.id);
      } catch (err) {
        // After a timeout the provider may still have refunded: stay pending until its webhook says so
        if (!(err instanceof ServiceUnavailableException)) {
          await this.completeRefund(refund.id, false, (err as Error).message);
        }
        throw err;
      }
      await this.prisma.refund.update({ where: { id: refund.id }, data: { providerRefundId: r.providerRefundId } });
      if (r.status === 'SUCCEEDED') await this.completeRefund(refund.id, true);
    }
    return this.prisma.refund.findUniqueOrThrow({ where: { id: refund.id } });
  }

  private async settleRefund(paymentId: string, e: GatewayEvent): Promise<boolean> {
    const r = e.providerRefundId
      ? await this.prisma.refund.findUnique({ where: { providerRefundId: e.providerRefundId } })
      : null;
    if (r) return this.completeRefund(r.id, e.kind === 'REFUND');
    if (e.kind !== 'REFUND' || !e.amountMinor || !e.providerRefundId) return false;
    // Our own refund may be confirmed before its provider id was saved
    const own = await this.prisma.refund.findFirst({
      where: { paymentId, status: 'PENDING', providerRefundId: null, amountMinor: e.amountMinor },
      orderBy: { createdAt: 'asc' },
    });
    if (own) {
      await this.prisma.refund.update({ where: { id: own.id }, data: { providerRefundId: e.providerRefundId } });
      return this.completeRefund(own.id, true);
    }
    // Refunded from the provider's own dashboard
    const created = await this.prisma.refund.create({
      data: { paymentId, amountMinor: e.amountMinor, reason: 'Refunded at the payment provider', providerRefundId: e.providerRefundId },
    });
    return this.completeRefund(created.id, true);
  }

  private async completeRefund(refundId: string, ok: boolean, error?: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // Same lock order as refund(): the payment first
      await tx.$queryRaw`SELECT 1 FROM "payments" WHERE "id" = (SELECT "payment_id" FROM "refunds" WHERE "id" = ${refundId}) FOR UPDATE`;
      const claimed = await tx.refund.updateMany({
        where: { id: refundId, status: 'PENDING' },
        data: { status: ok ? 'SUCCEEDED' : 'FAILED', error: error?.slice(0, 200) },
      });
      if (!claimed.count) return false;
      const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: true } });
      if (!ok) {
        if (r.payment.purpose === 'WALLET') {
          await this.wallets.credit(
            r.payment.workspaceId,
            { kind: 'CASH', amountMinor: r.amountMinor, category: 'REVERSAL', reason: 'Refund failed', reference: `refund-failed:${r.id}` },
            tx,
          );
        }
        return true;
      }
      const total = Math.min(r.payment.amountMinor, r.payment.refundedMinor + r.amountMinor);
      const full = total >= r.payment.amountMinor;
      await tx.payment.update({ where: { id: r.paymentId }, data: { refundedMinor: total, status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
      if (full) await tx.workspaceInvoice.updateMany({ where: { paymentId: r.paymentId }, data: { status: 'REFUNDED' } });
      await this.affiliates.onRefunded(r.paymentId, tx);
      await this.audit.log(
        SYSTEM_ACTOR,
        { action: 'payment.refunded', targetType: 'payment', targetId: r.paymentId, workspaceId: r.payment.workspaceId, updated: { amountMinor: r.amountMinor, full }, reason: r.reason },
        tx,
      );
      return true;
    });
  }

  // ------------------------------------------------------- Customer changes

  /** Free plans switch now when nothing is paid for, otherwise at the end of the paid period. */
  async scheduleChange(userId: string, workspaceId: string, planId: string, cycle: BillingCycle, seats: number) {
    const sub = await this.sub(workspaceId);
    const plan = await this.subscriptions.plan({ id: planId });
    if (plan.status !== 'PUBLISHED' || plan.visibility !== 'PUBLIC' || plan.isSystem || plan.isCustom) {
      throw new BadRequestException({ code: 'PLAN_NOT_AVAILABLE', message: 'This plan is not available.' });
    }
    const by: ChangeSource = { source: 'CUSTOMER', actorId: userId };
    const paid = this.subscriptions.isPaid(plan);
    const running = sub.status === 'ACTIVE' && sub.currentPeriodEnd && sub.currentPeriodEnd > new Date();
    if (!paid && !running) {
      return this.subscriptions.applyPlan(sub, plan, { cycle: 'MONTHLY', seats: 0, status: 'ACTIVE', periodEnd: null, type: 'DOWNGRADED' }, by);
    }
    if (!running) {
      throw new BadRequestException({ code: 'PAYMENT_REQUIRED', message: 'This plan starts after payment. Use checkout.' });
    }
    return this.subscriptions.change(
      sub,
      'CHANGE_SCHEDULED',
      { pendingChange: JSON.stringify({ planId, billingCycle: cycle, seats, effectiveAt: sub.currentPeriodEnd }) },
      by,
    );
  }

  async removeSeats(userId: string, workspaceId: string, seats: number) {
    const sub = await this.sub(workspaceId);
    if (!sub.planId || seats < 0 || seats >= sub.seats) {
      throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Choose a lower number of additional seats.' });
    }
    return this.subscriptions.change(
      sub,
      'CHANGE_SCHEDULED',
      { pendingChange: JSON.stringify({ planId: sub.planId, billingCycle: sub.billingCycle, seats, effectiveAt: sub.currentPeriodEnd }) },
      { source: 'CUSTOMER', actorId: userId, reason: 'Seats reduced from the next renewal' },
    );
  }

  async cancel(userId: string, workspaceId: string, reason: string | undefined, undo = false) {
    const sub = await this.sub(workspaceId);
    const by: ChangeSource = { source: 'CUSTOMER', actorId: userId, reason };
    if (undo) {
      if (!sub.cancelAtPeriodEnd || (sub.currentPeriodEnd && sub.currentPeriodEnd <= new Date())) {
        throw new BadRequestException({ code: 'NOT_CANCELLED', message: 'There is no pending cancellation to undo.' });
      }
      return this.subscriptions.change(sub, 'CANCELLATION_UNDONE', { cancelAtPeriodEnd: false }, by);
    }
    if (sub.planCode === 'GRANDFATHERED' || ['CANCELLED', 'EXPIRED', 'SUSPENDED'].includes(sub.status)) {
      throw new BadRequestException({ code: 'NOTHING_TO_CANCEL', message: 'There is no active subscription to cancel.' });
    }
    if (sub.currentPeriodEnd && sub.currentPeriodEnd > new Date()) {
      return this.subscriptions.change(sub, 'CANCELLATION_SCHEDULED', { cancelAtPeriodEnd: true }, by);
    }
    return this.subscriptions.change(sub, 'CANCELLED', { status: 'CANCELLED', cancelledAt: new Date() }, by);
  }

  /** One trial per customer and workspace, on plans that offer one. */
  async startTrial(userId: string, workspaceId: string, planId: string, coupon?: string) {
    const sub = await this.sub(workspaceId);
    const plan = await this.subscriptions.plan({ id: planId });
    const enabled = await this.settings.get('saas.trialEnabled');
    const usedByCustomer = sub.customerId
      ? await this.prisma.workspaceSubscription.count({ where: { customerId: sub.customerId, trialUsedAt: { not: null } } })
      : 0;
    if (!enabled || plan.status !== 'PUBLISHED' || plan.isSystem || plan.isCustom || plan.trialDays <= 0) {
      throw new BadRequestException({ code: 'TRIAL_NOT_AVAILABLE', message: 'A trial is not available for this plan.' });
    }
    if (sub.trialUsedAt || usedByCustomer || this.unused(sub) > 0) {
      throw new BadRequestException({ code: 'TRIAL_ALREADY_USED', message: 'You have already used a trial or have an active plan.' });
    }
    return this.prisma.$transaction(async (tx) => {
      let days = plan.trialDays;
      if (coupon) {
        const r = await this.coupons.validate(coupon, { customerId: sub.customerId || '', planId, subtotalMinor: 0, currency: plan.currency }, tx);
        if (r.coupon.type !== 'TRIAL_DAYS') {
          throw new BadRequestException({ code: 'COUPON_NOT_VALID', message: 'This code does not extend trials.' });
        }
        const ok = await this.coupons.redeem(r.coupon, { customerId: sub.customerId as string, workspaceId, paymentId: null, discountMinor: 0 }, tx);
        if (!ok) throw new BadRequestException({ code: 'COUPON_NOT_VALID', message: 'This code has been fully redeemed.' });
        days += r.coupon.value;
      }
      return this.subscriptions.applyPlan(
        sub,
        plan,
        { cycle: 'MONTHLY', seats: 0, status: 'TRIAL', periodEnd: null, trialEndsAt: new Date(Date.now() + days * 86_400_000), type: 'TRIAL_STARTED' },
        { source: 'CUSTOMER', actorId: userId },
        tx,
      );
    });
  }
}
