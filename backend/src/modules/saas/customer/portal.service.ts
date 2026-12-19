import { CheckoutService, PaymentChoice } from '../billing/checkout.service';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { generateStructuredPdfUnicode } from '../../reports/services/report-export.helper';
import { BillingService, Intent, QuoteLine, payableOf } from '../billing/billing.service';
import { AllowancesService } from '../core/allowances.service';
import { BillingCycle, ENTITLEMENT_CATALOG, PlanTerms, parseJson } from '../core/catalog';
import { CentralWalletService, SPEND_SCOPES, SpendScope } from '../core/central-wallet.service';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { CustomerDto } from '../platform/platform.dto';
import { assertBillingAction, billingRights } from '../core/billing-rights';

interface Choice {
  planId: string;
  cycle: BillingCycle;
  seats?: number;
  coupon?: string;
}

/** Workspace billing for people with billing permissions, plus the public pricing data. */
@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly billing: BillingService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformSettingsService,
    @Optional() private readonly centralWallet?: CentralWalletService,
    @Optional() private readonly allowances?: AllowancesService,
    @Optional() private readonly checkoutSvc?: CheckoutService,
    @Optional() private readonly walletEngine?: WalletLedgerEngine,
  ) {}

  /**
   * Wallet figures for the customer, all derived on the server (DEC-497): total, what holds reserve, and what is
   * actually spendable for usage and for purchases (bucket eligibility differs, so they are not the same number).
   */
  private async walletSummary(workspaceId: string, wallets: Array<{ kind: string; balanceMinor: number; currency: string }>) {
    const now = new Date();
    const holds = await this.prisma.walletHold.groupBy({ by: ['scope'], where: { workspaceId, status: 'HELD', expiresAt: { gt: now } }, _sum: { amountMinor: true } });
    const reservedForOrders = holds.filter((h) => h.scope === 'ORDER').reduce((n, h) => n + (h._sum.amountMinor || 0), 0);
    const reservedForUsage = holds.filter((h) => h.scope !== 'ORDER').reduce((n, h) => n + (h._sum.amountMinor || 0), 0);
    return {
      currency: wallets[0]?.currency || (await this.settings.get('branding.defaultCurrency')),
      totalMinor: wallets.reduce((n, w) => n + w.balanceMinor, 0),
      reservedMinor: reservedForOrders + reservedForUsage,
      reservedForOrdersMinor: reservedForOrders,
      reservedForUsageMinor: reservedForUsage,
      availableForUsageMinor: this.walletEngine ? await this.walletEngine.available(workspaceId, 'NOTIFICATION_USAGE', now) : null,
      availableForPurchasesMinor: this.walletEngine ? await this.walletEngine.available(workspaceId, 'MODULE', now) : null,
    };
  }

  /** One checkout pipeline for plans and seats too (DEC-497): wallet part, stale-quote refusal. */
  private async place(userId: string, workspaceId: string, intent: Intent, d: PaymentChoice & { provider?: string }, key?: string) {
    const useWallet = Boolean(d.useWallet) || d.provider === 'WALLET';
    if (useWallet) await assertBillingAction(this.authz, userId, workspaceId, 'payments');
    const prepared = this.checkoutSvc ? await this.checkoutSvc.prepare(workspaceId, intent, { ...d, useWallet }) : intent;
    if (d.provider === 'WALLET' && payableOf(prepared) > 0) {
      throw new BadRequestException({ code: 'WALLET_INSUFFICIENT', message: 'Your wallet does not cover the whole amount. Choose a way to pay the rest.' });
    }
    return this.billing.checkout(userId, workspaceId, prepared, key);
  }

  private view = (u: string, w: string) => this.authz.assertPermission(u, PermissionKey.BILLING_VIEW, { workspaceId: w });
  private manage = (u: string, w: string) => this.authz.assertPermission(u, PermissionKey.BILLING_MANAGE, { workspaceId: w });

  private async getWorkspaceBillingMeta(workspaceId: string) {
    if (typeof (this.prisma as any).workspace?.findUnique !== 'function') return null;
    return this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true, ownerId: true, status: true, name: true, currency: true },
    });
  }

  private async assertPersonalBillingOwner(userId: string, workspaceId: string) {
    const ws = await this.getWorkspaceBillingMeta(workspaceId);
    if (!ws) throw new NotFoundException('Workspace not found.');
    if ((ws.type || '').toUpperCase() !== 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_BILLING_ONLY',
        message: 'Personal subscription billing is only available in a personal workspace.',
      });
    }
    if (ws.ownerId !== userId) {
      throw new ForbiddenException({
        code: 'PERSONAL_BILLING_FORBIDDEN',
        message: 'Only the personal workspace owner can manage this personal subscription.',
      });
    }
    return ws;
  }

  private async assertOrgBillingScope(workspaceId: string) {
    const ws = await this.getWorkspaceBillingMeta(workspaceId);
    if (ws && (ws.type || '').toUpperCase() === 'PERSONAL') {
      throw new BadRequestException({
        code: 'NO_SUBSCRIPTION',
        message: 'Personal workspaces do not have organizational billing subscriptions.',
      });
    }
  }

  async personalOverview(userId: string, workspaceId: string) {
    await this.assertPersonalBillingOwner(userId, workspaceId);
    const e = await this.entitlements.forWorkspace(workspaceId);
    const usage = [];
    for (const d of ENTITLEMENT_CATALOG) {
      if (d.kind !== 'LIMIT' || !d.available) continue;
      usage.push({
        key: d.key,
        name: d.name,
        unit: d.unit,
        monthly: Boolean(d.monthly),
        used: await this.entitlements.currentUsage(workspaceId, d.key),
        limit: e?.limits[d.key] ?? null,
      });
    }
    const [workspaceAllowance, consents, publicPlanData, gateway] = await Promise.all([
      this.allowances ? this.allowances.workspaces(userId).catch(() => null) : Promise.resolve(null),
      this.consents(userId).catch(() => []),
      this.publicPlans().catch(() => ({ plans: [], features: [] })),
      this.billing.activeGateway().catch(() => null),
    ]);
    return {
      canManage: true,
      personal: true,
      permissions: {
        view: false,
        manage: false,
        subscription: false,
        seats: false,
        payments: false,
        invoices: false,
        details: false,
        ai: true,
        personalManage: true,
      },
      paymentsAvailable: Boolean(gateway),
      subscription: {
        planId: null,
        planCode: 'PERSONAL',
        planName: 'Personal',
        status: 'ACTIVE',
        access: e?.access || 'FULL',
        billingCycle: null,
        seats: 1,
        isFree: true,
        terms: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        trialEndsAt: null,
        trialDaysLeft: null,
        trialUsed: false,
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        pendingChange: null,
      },
      modules: e
        ? ENTITLEMENT_CATALOG.filter((d) => d.kind !== 'LIMIT' && d.available).map((d) => ({
            key: d.key,
            name: d.name,
            group: d.group,
            included: e.modules.has(d.key),
            reason: e.denied[d.key] || null,
          }))
        : [],
      usage,
      workspaceAllowance,
      consents,
      wallets: [],
      payments: [],
      invoices: [],
      details: null,
      plans: publicPlanData.plans,
    };
  }

  async updatePersonalConsent(
    userId: string,
    workspaceId: string,
    dto: { category: string; channel: string; state: string },
  ) {
    await this.assertPersonalBillingOwner(userId, workspaceId);
    return this.setConsent(userId, dto.category, dto.channel, dto.state === 'ON');
  }

  async overview(userId: string, workspaceId: string) {
    const ws = await this.getWorkspaceBillingMeta(workspaceId);
    if (ws && (ws.type || '').toUpperCase() === 'PERSONAL') {
      const personal = await this.personalOverview(userId, workspaceId);
      // Preserve `subscription: null` on legacy `/billing` overview for personal workspaces
      return {
        ...personal,
        subscription: null,
        personalSubscription: personal.subscription,
      };
    }
    await this.view(userId, workspaceId);
    const sub = await this.subscriptions.ensure(workspaceId);
    const e = await this.entitlements.forWorkspace(workspaceId);
    const usage = [];
    for (const d of ENTITLEMENT_CATALOG) {
      if (d.kind !== 'LIMIT' || !d.available) continue;
      usage.push({ key: d.key, name: d.name, unit: d.unit, monthly: Boolean(d.monthly), used: await this.entitlements.currentUsage(workspaceId, d.key), limit: e?.limits[d.key] ?? null });
    }
    const [wallets, payments, invoices, customer, gateway] = await Promise.all([
      this.prisma.wallet.findMany({ where: { workspaceId }, select: { kind: true, currency: true, balanceMinor: true, alertMinor: true } }),
      this.prisma.payment.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, purpose: true, provider: true, status: true, amountMinor: true, walletMinor: true, fulfillmentStatus: true, refundedMinor: true, currency: true, checkoutUrl: true, failureMessage: true, createdAt: true } }),
      this.prisma.workspaceInvoice.findMany({ where: { workspaceId }, orderBy: { issuedAt: 'desc' }, take: 50, select: { id: true, invoiceNumber: true, amountCents: true, currency: true, status: true, issuedAt: true, periodStart: true, periodEnd: true } }),
      sub?.customerId ? this.prisma.billingCustomer.findUnique({ where: { id: sub.customerId } }) : null,
      this.billing.activeGateway(),
    ]);
    const now = Date.now();
    return {
      canManage: await this.authz.can(userId, PermissionKey.BILLING_MANAGE, { workspaceId }),
      permissions: await billingRights(this.authz, userId, workspaceId),
      paymentsAvailable: Boolean(gateway),
      personal: e?.isPersonal || false,
      subscription: sub && {
        planId: sub.planId,
        planCode: sub.planCode,
        planName: sub.planName,
        status: this.subscriptions.effectiveStatus(sub),
        access: e?.access,
        billingCycle: sub.billingCycle,
        seats: sub.seats,
        terms: parseJson<PlanTerms | null>(sub.terms, null),
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        trialEndsAt: sub.trialEndsAt,
        trialDaysLeft: sub.trialEndsAt ? Math.max(0, Math.ceil((sub.trialEndsAt.getTime() - now) / 86_400_000)) : null,
        trialUsed: Boolean(sub.trialUsedAt),
        graceEndsAt: sub.graceEndsAt,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        pendingChange: parseJson(sub.pendingChange, null),
      },
      modules: e ? ENTITLEMENT_CATALOG.filter((d) => d.kind !== 'LIMIT' && d.available).map((d) => ({ key: d.key, name: d.name, group: d.group, included: e.modules.has(d.key), reason: e.denied[d.key] || null })) : [],
      usage,
      wallets,
      walletSummary: await this.walletSummary(workspaceId, wallets),
      payments,
      invoices,
      details: customer && { name: customer.name, companyName: customer.companyName, billingEmail: customer.billingEmail, billingPhone: customer.billingPhone, taxId: customer.taxId, address: parseJson(customer.address, null) },
      plans: (await this.publicPlans()).plans,
    };
  }

  async quote(userId: string, workspaceId: string, d: Choice) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'subscription');
    const intent = await this.billing.quote(workspaceId, d);
    return this.checkoutSvc ? this.checkoutSvc.quote(workspaceId, intent, { useWallet: Boolean((d as PaymentChoice).useWallet) }) : intent;
  }
  async checkout(userId: string, workspaceId: string, d: Choice & PaymentChoice & { provider?: string }, key?: string) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'subscription');
    return this.place(userId, workspaceId, await this.billing.quote(workspaceId, d), d, key);
  }
  async seatQuote(userId: string, workspaceId: string, seats: number) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'seats');
    return this.billing.quoteSeats(workspaceId, seats);
  }
  async seatCheckout(userId: string, workspaceId: string, seats: number, key?: string, choice: PaymentChoice & { provider?: string } = {}) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'seats');
    return this.place(userId, workspaceId, await this.billing.quoteSeats(workspaceId, seats), choice, key);
  }
  async reduceSeats(userId: string, workspaceId: string, seats: number) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'seats');
    await this.billing.removeSeats(userId, workspaceId, seats);
    return this.overview(userId, workspaceId);
  }
  async recharge(userId: string, workspaceId: string, amountMinor: number, key?: string) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'payments');
    return this.billing.checkout(userId, workspaceId, await this.billing.quoteWallet(workspaceId, amountMinor), key);
  }
  async change(userId: string, workspaceId: string, d: Choice) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'subscription');
    await this.billing.scheduleChange(userId, workspaceId, d.planId, d.cycle, d.seats || 0);
    return this.overview(userId, workspaceId);
  }
  async trial(userId: string, workspaceId: string, planId: string, coupon?: string) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'subscription');
    await this.billing.startTrial(userId, workspaceId, planId, coupon);
    return this.overview(userId, workspaceId);
  }
  async cancel(userId: string, workspaceId: string, reason?: string, undo = false) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'subscription');
    await this.billing.cancel(userId, workspaceId, reason, undo);
    return this.overview(userId, workspaceId);
  }
  async payment(userId: string, workspaceId: string, paymentId: string) {
    await this.assertOrgBillingScope(workspaceId);
    await this.view(userId, workspaceId);
    return this.billing.refreshOwn(workspaceId, paymentId);
  }

  async updateDetails(userId: string, workspaceId: string, d: CustomerDto) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'details');
    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub?.customerId) throw new NotFoundException('Billing details are not available for this workspace.');
    const { address, ...rest } = d;
    await this.prisma.billingCustomer.update({ where: { id: sub.customerId }, data: { ...rest, ...(address ? { address: JSON.stringify(address) } : {}) } });
    return this.overview(userId, workspaceId);
  }

  async ledger(userId: string, workspaceId: string, page: number) {
    await this.assertOrgBillingScope(workspaceId);
    await this.view(userId, workspaceId);
    const rows = await this.prisma.walletTransaction.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, skip: (Math.max(1, page) - 1) * 50, take: 50, include: { wallet: { select: { kind: true, currency: true } } } });
    return rows.map(({ actorId: _a, reference: _r, ...t }) => ({ ...t, reference: t.id }));
  }

  private normalizeSpendScope(raw: string): SpendScope {
    const scope = String(raw || '').trim().toUpperCase() as SpendScope;
    if (!SPEND_SCOPES.includes(scope)) {
      throw new BadRequestException({ code: 'INVALID_SPEND_SCOPE', message: `Unsupported wallet spend scope: ${raw}` });
    }
    return scope;
  }

  async spendControls(userId: string, workspaceId: string) {
    await this.assertOrgBillingScope(workspaceId);
    await this.view(userId, workspaceId);
    if (!this.centralWallet) return { NOTIFICATION: null };
    return { NOTIFICATION: await this.centralWallet.getSpendSummary(workspaceId, 'NOTIFICATION') };
  }

  async getSpendControl(userId: string, workspaceId: string, rawScope: string) {
    await this.assertOrgBillingScope(workspaceId);
    await this.view(userId, workspaceId);
    const scope = this.normalizeSpendScope(rawScope);
    if (!this.centralWallet) throw new NotFoundException('Central wallet service unavailable.');
    return this.centralWallet.getSpendSummary(workspaceId, scope);
  }

  async updateSpendControl(
    userId: string,
    workspaceId: string,
    rawScope: string,
    dto: { paused?: boolean; pausedReason?: string | null; monthlyBudgetMinor?: number | null },
  ) {
    await this.assertOrgBillingScope(workspaceId);
    await this.manage(userId, workspaceId);
    const scope = this.normalizeSpendScope(rawScope);
    if (!this.centralWallet) throw new NotFoundException('Central wallet service unavailable.');
    await this.centralWallet.setControl(workspaceId, scope, dto, userId);
    return this.centralWallet.getSpendSummary(workspaceId, scope);
  }

  async invoicePdf(userId: string, workspaceId: string, id: string) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, 'invoices');
    const i = await this.prisma.workspaceInvoice.findFirst({ where: { id, workspaceId } });
    if (!i) throw new NotFoundException('Invoice not found.');
    const money = (n: number) => `${i.currency} ${(n / 100).toFixed(2)}`;
    const seller = parseJson<Record<string, string>>(i.seller, {});
    const buyer = parseJson<Record<string, string>>(i.buyer, {});
    const row = (description: string, amount: number, quantity = '', unit = '') => ({ description, quantity, unit, amount: money(amount) });
    const rows = [
      ...parseJson<QuoteLine[]>(i.lines, []).map((l) => row(l.description, l.amountMinor, String(l.quantity), money(l.unitMinor))),
      row('Subtotal', i.subtotalMinor),
      ...(i.discountMinor ? [row('Discount', -i.discountMinor)] : []),
      ...parseJson<Array<{ name: string; rateBps: number; amountMinor: number }>>(i.taxDetails, []).map((t) => row(`${t.name} ${t.rateBps / 100}%`, t.amountMinor)),
      row('Total', i.amountCents),
    ];
    const appName = await this.settings.get('branding.appName').catch(() => 'IntellixBot');
    const buffer = await generateStructuredPdfUnicode(
      [
        { key: 'description', label: 'Description' },
        { key: 'quantity', label: 'Quantity' },
        { key: 'unit', label: 'Unit price' },
        { key: 'amount', label: 'Amount' },
      ] as never,
      rows,
      {
        reportName: `Invoice ${i.invoiceNumber} (${i.status})`,
        reportType: 'INVOICE',
        siteName: (typeof appName === 'string' && appName.trim()) || 'IntellixBot',
        workspaceName: seller.name || 'Invoice',
        dateRangeLabel: `${i.periodStart.toISOString().slice(0, 10)} to ${i.periodEnd.toISOString().slice(0, 10)}`,
        appliedFiltersSummary: [
          `Billed to: ${buyer.name || ''}${buyer.taxId ? ` (Tax ID ${buyer.taxId})` : ''}`,
          seller.taxId ? `Seller tax ID ${seller.taxId}` : '',
        ].filter(Boolean).join(' | '),
        generatedAt: i.issuedAt.toISOString(),
        generatedBy: seller.name || '',
        totalRows: rows.length,
      } as never,
    );
    return { name: `${i.invoiceNumber}.pdf`, buffer };
  }

  // ----------------------------------------------------------------- Public

  async publicPlans() {
    const rows = await this.prisma.subscriptionPlan.findMany({
      where: { status: 'PUBLISHED', visibility: 'PUBLIC', isSystem: false },
      orderBy: { sortOrder: 'asc' },
      include: { entitlements: true },
    });
    return {
      features: ENTITLEMENT_CATALOG.filter((d) => d.available).map((d) => ({ key: d.key, name: d.name, group: d.group, kind: d.kind, unit: d.unit })),
      plans: rows.map((p) => {
        const t = this.subscriptions.terms(p);
        return {
          id: p.id,
          code: p.code,
          name: p.name,
          description: p.description,
          currency: p.currency,
          isCustom: p.isCustom,
          pricingModel: t.pricingModel,
          // Negotiated prices are never published
          prices: p.isCustom ? { MONTHLY: null, QUARTERLY: null, YEARLY: null } : t.prices,
          seatPrices: p.isCustom ? { MONTHLY: null, QUARTERLY: null, YEARLY: null } : t.seatPrices,
          includedSeats: t.includedSeats,
          minSeats: p.minSeats,
          maxSeats: t.maxSeats,
          trialDays: p.trialDays,
          supportLevel: t.supportLevel,
          modules: t.modules,
          limits: t.limits,
        };
      }),
    };
  }

  async site() {
    const s = await this.settings.all();
    return {
      appName: s['branding.appName'],
      logoUrl: s['branding.logoUrl'],
      faviconUrl: s['branding.faviconUrl'],
      primaryColor: s['branding.primaryColor'],
      loginHeadline: s['branding.loginHeadline'],
      tagline: s['branding.tagline'],
      aboutText: s['branding.aboutText'],
      supportEmail: s['branding.supportEmail'],
      contactPhone: s['branding.contactPhone'],
      contactAddress: s['branding.contactAddress'],
      socialLinks: s['branding.socialLinks'],
      privacyUrl: s['legal.privacyUrl'],
      termsUrl: s['legal.termsUrl'],
      registrationEnabled: s['saas.registrationEnabled'],
      phoneOnlyRegistration: s['saas.phoneOnlyRegistration'],
      affiliateEnabled: s['affiliate.enabled'],
      loader: {
        enabled: s['ui.loader.enabled'],
        style: s['ui.loader.style'],
        color: s['ui.loader.color'] || s['branding.primaryColor'] || '',
        text: s['ui.loader.text'],
        delayMs: s['ui.loader.delayMs'],
        showLogo: s['ui.loader.showLogo'],
      },
      maintenance: {
        mode: s['maintenance.mode'],
        message: s['maintenance.message'],
        scheduledStart: s['maintenance.scheduledStart'],
        scheduledEnd: s['maintenance.scheduledEnd'],
      },
    };
  }

  consents(userId: string) {
    return this.prisma.notificationPreference.findMany({
      where: { userId, workspaceId: null, category: { in: ['PROMOTION', 'ANNOUNCEMENT'] } },
      select: { channel: true, category: true, enabled: true },
    });
  }

  async setConsent(userId: string, category: string, channel: string, enabled: boolean) {
    const found = await this.prisma.notificationPreference.findFirst({ where: { userId, workspaceId: null, category, channel } });
    if (found) await this.prisma.notificationPreference.update({ where: { id: found.id }, data: { enabled } });
    else await this.prisma.notificationPreference.create({ data: { userId, category, channel, enabled } });
    return this.consents(userId);
  }
}
