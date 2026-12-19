import { CheckoutService, PaymentChoice } from '../billing/checkout.service';
import { payableOf, Intent } from '../billing/billing.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { generateStructuredPdfUnicode } from '../../reports/services/report-export.helper';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { BillingService } from '../billing/billing.service';
import { AllowanceKind, AllowancesService } from '../core/allowances.service';
import { CATALOG_BY_KEY, parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { ManualPaymentsService, ProofFile, SubmissionInput } from './manual-payments.service';
import { ModularBillingService, ModularRequest, ModuleChoice } from './modular-billing.service';
import { LIVE_ITEM, ModularSubscriptionService } from './modular-subscription.service';
import { ModularCycle, bestBundle, billableSeats, moduleCycleLines, sum } from './pricing';
import { assertBillingAction, billingRights } from '../core/billing-rights';

/** Workspace-facing modular billing. Every call checks the workspace billing permissions first. */
@Injectable()
export class ModularPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly billing: BillingService,
    private readonly modularBilling: ModularBillingService,
    private readonly modular: ModularSubscriptionService,
    private readonly manual: ManualPaymentsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly entitlements: EntitlementsService,
    private readonly settings: PlatformSettingsService,
    private readonly allowanceService: AllowancesService,
    private readonly checkoutSvc: CheckoutService,
  ) {}

  /** Paying with the wallet spends money: it needs the payments right as well (DEC-497). */
  private async walletChoice(userId: string, workspaceId: string, d: PaymentChoice & { provider?: string }): Promise<PaymentChoice> {
    const useWallet = Boolean(d.useWallet) || d.provider === 'WALLET';
    if (useWallet) await this.assertOrgAction(userId, workspaceId, 'payments');
    return { useWallet, expectedTotalMinor: d.expectedTotalMinor, expectedSubscriptionVersion: d.expectedSubscriptionVersion };
  }

  /** Re-prices, checks the quote is still current, and places the order through the one checkout pipeline. */
  private async place(userId: string, workspaceId: string, intent: Intent, d: PaymentChoice & { provider: 'MANUAL' | 'ONLINE' | 'WALLET' }, key?: string) {
    const prepared = await this.checkoutSvc.prepare(workspaceId, intent, await this.walletChoice(userId, workspaceId, d));
    if (d.provider === 'WALLET' && payableOf(prepared) > 0) {
      throw new BadRequestException({ code: 'WALLET_INSUFFICIENT', message: 'Your wallet does not cover the whole amount. Choose a way to pay the rest.' });
    }
    return this.modularBilling.checkout(userId, workspaceId, prepared, { provider: d.provider === 'WALLET' ? 'ONLINE' : d.provider, idempotencyKey: key });
  }

  private async assertOrgBillingScope(workspaceId: string): Promise<void> {
    if (typeof (this.prisma as any).workspace?.findUnique !== 'function') return;
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true },
    });
    if (ws && (ws.type || '').toUpperCase() === 'PERSONAL') {
      throw new BadRequestException({
        code: 'NO_SUBSCRIPTION',
        message: 'Personal workspaces do not need an organizational subscription.',
      });
    }
  }

  private async assertOrgAction(userId: string, workspaceId: string, action: Parameters<typeof assertBillingAction>[3]) {
    await this.assertOrgBillingScope(workspaceId);
    await assertBillingAction(this.authz, userId, workspaceId, action);
  }

  view = async (u: string, w: string) => {
    await this.assertOrgBillingScope(w);
    return this.authz.assertPermission(u, PermissionKey.BILLING_VIEW, { workspaceId: w });
  };
  manage = async (u: string, w: string) => {
    await this.assertOrgBillingScope(w);
    return this.authz.assertPermission(u, PermissionKey.BILLING_MANAGE, { workspaceId: w });
  };

  async overview(userId: string, workspaceId: string) {
    await this.view(userId, workspaceId);
    const sub = await this.modularBilling.sub(workspaceId);
    const s = await this.settings.all();
    const now = new Date();
    const [modules, bundles, items, seatRows, methods, orders, invoices, receipts, submissions, members, gateway, customer, claims] = await Promise.all([
      this.modularBilling.publishedModules(),
      this.modularBilling.publishedBundles(),
      this.prisma.subscriptionItem.findMany({ where: { subscriptionId: sub.id, status: { in: LIVE_ITEM } }, orderBy: [{ module: { sortOrder: 'asc' } }, { addedAt: 'asc' }] }),
      this.prisma.moduleSeatAssignment.groupBy({ by: ['moduleCode'], where: { workspaceId, user: { workspaceMemberships: { some: { workspaceId, status: 'ACTIVE' } } } }, _count: { _all: true } }),
      this.manual.listMethods(true),
      this.prisma.payment.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, purpose: true, provider: true, status: true, amountMinor: true, walletMinor: true, fulfillmentStatus: true, refundedMinor: true, currency: true, checkoutUrl: true, failureMessage: true, expiresAt: true, createdAt: true, succeededAt: true, offlineReference: true, intent: true } }),
      this.prisma.workspaceInvoice.findMany({ where: { workspaceId }, orderBy: { issuedAt: 'desc' }, take: 50, select: { id: true, invoiceNumber: true, amountCents: true, currency: true, status: true, issuedAt: true, dueAt: true, paidAt: true, periodStart: true, periodEnd: true, paymentId: true } }),
      this.prisma.paymentReceipt.findMany({ where: { workspaceId }, orderBy: { issuedAt: 'desc' }, take: 50 }),
      this.manual.forWorkspace(workspaceId),
      this.prisma.workspaceMembership.count({ where: { workspaceId, status: 'ACTIVE' } }),
      this.billing.activeGateway(),
      sub.customerId ? this.prisma.billingCustomer.findUnique({ where: { id: sub.customerId } }) : null,
      this.prisma.trialClaim.count({ where: { workspaceId } }),
    ]);
    const status = this.subscriptions.effectiveStatus(sub, now);
    const e = await this.entitlements.forWorkspace(workspaceId);
    const cycle: ModularCycle = sub.billingCycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const pending = parseJson<{ cycle?: ModularCycle; effectiveAt?: string } | null>(sub.pendingChange, null);
    // What one cycle costs at the agreed terms, with the best bundle applied, before tax
    const net: Record<string, number> = {};
    for (const i of items) net[i.moduleCode] = sum(moduleCycleLines(this.modular.itemTerms(i), cycle, i.seats));
    const bundle = bestBundle(this.modularBilling.bundleRules(bundles), net);
    const cycleTotal = { amountMinor: Math.max(0, sum(Object.values(net).map((amountMinor) => ({ amountMinor }))) + (bundle?.line.amountMinor || 0)), bundleName: bundle?.bundle.name || null, bundleDiscountMinor: bundle ? -bundle.line.amountMinor : 0 };
    const trialAvailable =
      s['saas.trialEnabled'] && s['billing.trial.days'] > 0 && !sub.trialUsedAt && !claims && sub.billingMode !== 'MODULAR' && modules.some((m) => m.trialEligible);
    return {
      canManage: await this.authz.can(userId, PermissionKey.BILLING_MANAGE, { workspaceId }),
      permissions: await billingRights(this.authz, userId, workspaceId),
      billingMode: sub.billingMode,
      paymentOptions: { online: Boolean(gateway), manual: s['billing.manual.enabled'] && methods.length > 0 },
      subscription: {
        status,
        access: e?.access,
        planName: sub.planName,
        billingCycle: cycle,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        trialEndsAt: sub.trialEndsAt,
        trialDaysLeft: status === 'TRIAL' && sub.trialEndsAt ? Math.max(0, Math.ceil((sub.trialEndsAt.getTime() - now.getTime()) / 86_400_000)) : null,
        graceEndsAt: sub.graceEndsAt,
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
        complimentaryReason: sub.complimentaryReason,
        pendingCycle: pending?.cycle || null,
        members,
        cycleTotal,
      },
      items: items.map((i) => {
        const t = this.modular.itemTerms(i);
        const assigned = seatRows.find((r) => r.moduleCode === i.moduleCode)?._count._all || 0;
        return {
          code: i.moduleCode,
          name: i.moduleName,
          status: i.status,
          seats: i.seats,
          pendingSeats: i.pendingSeats,
          assigned,
          includedSeats: t.includedSeats,
          minSeats: t.minSeats,
          maxSeats: t.maxSeats,
          currency: t.currency,
          cycleAmountMinor: sum(moduleCycleLines(t, cycle, i.seats)),
          negotiated: Boolean(i.customTerms),
          features: t.entitlementKeys.map((k) => CATALOG_BY_KEY.get(k)?.name || k),
        };
      }),
      marketplace: modules.map((m) => {
        const t = this.modular.moduleTerms(m);
        const owned = items.find((i) => i.moduleCode === m.code);
        return {
          code: m.code,
          name: m.name,
          description: m.description,
          currency: m.currency,
          baseMonthlyMinor: m.baseMonthlyMinor,
          baseYearlyMinor: m.baseYearlyMinor,
          seatMonthlyMinor: m.seatMonthlyMinor,
          seatYearlyMinor: m.seatYearlyMinor,
          discountBps: m.discountBps,
          minSeats: m.minSeats,
          includedSeats: m.includedSeats,
          maxSeats: m.maxSeats,
          trialEligible: m.trialEligible,
          owned: Boolean(owned),
          // Yearly saving against twelve monthly payments, at the minimum seats
          yearlySavingMinor: Math.max(0, 12 * sum(moduleCycleLines(t, 'MONTHLY', m.minSeats)) - sum(moduleCycleLines(t, 'YEARLY', m.minSeats))),
          billableAtMin: billableSeats(t, m.minSeats),
          features: t.entitlementKeys.map((k) => ({ key: k, name: CATALOG_BY_KEY.get(k)?.name || k, available: CATALOG_BY_KEY.get(k)?.available ?? false })),
        };
      }),
      bundles: bundles.map((b) => ({ code: b.code, name: b.name, description: b.description, moduleCodes: parseJson<string[]>(b.moduleCodes, []), discountBps: b.discountBps })),
      trial: { available: trialAvailable, days: s['billing.trial.days'], memberLimit: s['billing.trial.memberLimit'], used: Boolean(sub.trialUsedAt || claims) },
      methods: methods.map((m) => this.manual.methodView(m)),
      orders: orders.map(({ intent, ...p }) => {
        const i = parseJson<{ modular?: { mode: string; cycle: string; items: Array<{ code: string; seats: number }> }; lines?: unknown[]; subtotalMinor?: number; discountMinor?: number; taxDetails?: unknown[] } | null>(intent, null);
        return {
          ...p,
          mode: i?.modular?.mode || null,
          cycle: i?.modular?.cycle || null,
          modules: i?.modular?.items?.map((x) => ({ code: x.code, seats: x.seats })) || [],
          lines: i?.lines || [],
          subtotalMinor: i?.subtotalMinor ?? p.amountMinor,
          discountMinor: i?.discountMinor ?? 0,
          taxDetails: i?.taxDetails || [],
        };
      }),
      invoices,
      receipts,
      submissions,
      details: customer && { name: customer.name, companyName: customer.companyName, billingEmail: customer.billingEmail, billingPhone: customer.billingPhone, taxId: customer.taxId, address: parseJson(customer.address, null) },
      tax: { mode: s['billing.taxMode'], rateBps: s['billing.taxRateBps'] },
    };
  }

  async quote(userId: string, workspaceId: string, d: ModularRequest & PaymentChoice) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    return this.checkoutSvc.quote(workspaceId, await this.modularBilling.quote(workspaceId, d), { useWallet: Boolean(d.useWallet) });
  }

  async checkout(userId: string, workspaceId: string, d: ModularRequest & PaymentChoice & { provider: 'MANUAL' | 'ONLINE' | 'WALLET' }, key?: string) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    return this.place(userId, workspaceId, await this.modularBilling.quote(workspaceId, d), d, key);
  }

  // ------------------------------------------------------------- Allowances

  /** Free and bought workspaces (for the signed-in owner) and member slots (for this workspace). */
  async allowances(userId: string, workspaceId: string) {
    await this.view(userId, workspaceId);
    const [workspaces, members, activeMembers] = await Promise.all([
      this.allowanceService.workspaces(userId),
      this.allowanceService.members(workspaceId),
      this.prisma.workspaceMembership.count({ where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } } }),
    ]);
    return { workspaces, members: { ...members, used: activeMembers }, overdue: await this.allowanceService.overdue(workspaceId) };
  }

  async allowanceQuote(userId: string, workspaceId: string, d: { kind: AllowanceKind; quantity: number; mode?: 'ADD' | 'RENEW' }) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    const intent = await this.modularBilling.allowanceQuote(workspaceId, { ...d, mode: d.mode || 'ADD', ownerId: userId });
    return this.checkoutSvc.quote(workspaceId, intent, { useWallet: Boolean((d as PaymentChoice).useWallet) });
  }

  async allowanceCheckout(userId: string, workspaceId: string, d: { kind: AllowanceKind; quantity: number; mode?: 'ADD' | 'RENEW'; provider: 'MANUAL' | 'ONLINE' | 'WALLET' } & PaymentChoice, key?: string) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    const intent = await this.modularBilling.allowanceQuote(workspaceId, { kind: d.kind, quantity: d.quantity, mode: d.mode || 'ADD', ownerId: userId });
    return this.place(userId, workspaceId, intent, d, key);
  }

  async renewalQuote(userId: string, workspaceId: string) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    return this.modularBilling.renewalQuote(workspaceId);
  }

  async renew(userId: string, workspaceId: string, provider: 'MANUAL' | 'ONLINE' | 'WALLET', key?: string, choice: PaymentChoice = {}) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    const intent = await this.modularBilling.renewalQuote(workspaceId);
    return this.place(userId, workspaceId, intent, { ...choice, provider }, key);
  }

  async trial(userId: string, workspaceId: string, codes?: string[]) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    await this.modularBilling.startTrial(userId, workspaceId, codes);
    return this.overview(userId, workspaceId);
  }

  async schedule(userId: string, workspaceId: string, d: { cycle?: ModularCycle; modules?: ModuleChoice[]; remove?: string[]; keep?: string[] }) {
    await this.assertOrgAction(userId, workspaceId, 'subscription');
    await this.modularBilling.scheduleRenewal(userId, workspaceId, d);
    return this.overview(userId, workspaceId);
  }

  async cancelOrder(userId: string, workspaceId: string, paymentId: string) {
    await this.assertOrgAction(userId, workspaceId, 'payments');
    await this.modularBilling.cancelOrder(userId, workspaceId, paymentId);
    return this.overview(userId, workspaceId);
  }

  async submit(userId: string, workspaceId: string, paymentId: string, d: SubmissionInput, file?: ProofFile) {
    await this.assertOrgAction(userId, workspaceId, 'payments');
    return this.manual.submit(userId, workspaceId, paymentId, d, file);
  }

  async proof(userId: string, workspaceId: string, submissionId: string) {
    await this.view(userId, workspaceId);
    return this.manual.proof(submissionId, workspaceId);
  }

  async qr(userId: string, workspaceId: string, methodId: string) {
    await this.view(userId, workspaceId);
    const m = await this.prisma.paymentMethodConfig.findFirst({ where: { id: methodId, isActive: true } });
    if (!m) throw new NotFoundException({ code: 'METHOD_NOT_FOUND', message: 'Payment method not found.' });
    return this.manual.qrImage(methodId);
  }

  // ------------------------------------------------------------------ Seats

  async seats(userId: string, workspaceId: string) {
    await this.view(userId, workspaceId);
    const sub = await this.modularBilling.sub(workspaceId);
    const [items, members, assignments] = await Promise.all([
      this.prisma.subscriptionItem.findMany({ where: { subscriptionId: sub.id, status: { in: LIVE_ITEM } }, orderBy: [{ module: { sortOrder: 'asc' } }, { addedAt: 'asc' }] }),
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        select: { userId: true, memberType: true, designation: true, user: { select: { displayName: true, email: true, avatarUrl: true } } },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.moduleSeatAssignment.findMany({ where: { workspaceId }, select: { moduleCode: true, userId: true, createdAt: true } }),
    ]);
    const active = new Set(members.map((m) => m.userId));
    return {
      canManage: await this.authz.can(userId, PermissionKey.BILLING_MANAGE, { workspaceId }),
      permissions: await billingRights(this.authz, userId, workspaceId),
      modules: items.map((i) => ({ code: i.moduleCode, name: i.moduleName, seats: i.seats, pendingSeats: i.pendingSeats, assigned: assignments.filter((a) => a.moduleCode === i.moduleCode && active.has(a.userId)).length })),
      members: members.map((m) => ({
        userId: m.userId,
        name: m.user.displayName || m.user.email || 'Member',
        email: m.user.email,
        avatarUrl: m.user.avatarUrl,
        memberType: m.memberType,
        designation: m.designation,
        seats: assignments.filter((a) => a.userId === m.userId).map((a) => a.moduleCode),
      })),
    };
  }

  async assign(userId: string, workspaceId: string, code: string, userIds: string[], on: boolean) {
    await this.assertOrgAction(userId, workspaceId, 'seats');
    if (on) await this.modular.assign(workspaceId, code.toUpperCase(), userIds, userId);
    else await this.modular.unassign(workspaceId, code.toUpperCase(), userIds);
    this.entitlements.invalidate(workspaceId);
    for (const u of userIds) {
      if (this.authz.invalidateAndNotify) {
        await this.authz.invalidateAndNotify(workspaceId, u, userId, 'SEAT_ASSIGNMENT_CHANGED', true);
      } else {
        this.authz.invalidatePermissionCache?.(workspaceId, u);
      }
    }
    return this.seats(userId, workspaceId);
  }

  // -------------------------------------------------------------- Documents

  async receiptPdf(userId: string, workspaceId: string, id: string) {
    await this.assertOrgAction(userId, workspaceId, 'invoices');
    const r = await this.prisma.paymentReceipt.findFirst({ where: { id, workspaceId }, include: { payment: true } });
    if (!r) throw new NotFoundException({ code: 'RECEIPT_NOT_FOUND', message: 'Receipt not found.' });
    const invoice = r.invoiceId ? await this.prisma.workspaceInvoice.findUnique({ where: { id: r.invoiceId } }) : null;
    const s = await this.settings.all();
    const money = (n: number) => `${r.currency} ${(n / 100).toFixed(2)}`;
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
    const rows = [
      { description: 'Receipt number', value: r.receiptNumber },
      { description: 'Received on', value: r.issuedAt.toISOString().slice(0, 10) },
      { description: 'Amount received', value: money(r.amountMinor) },
      { description: 'Payment method', value: r.method === 'MANUAL' ? 'Bank transfer / UPI (verified)' : r.method },
      { description: 'Transaction reference', value: r.reference || '—' },
      { description: 'Against invoice', value: invoice?.invoiceNumber || '—' },
      { description: 'Received from', value: ws?.name || '' },
    ];
    const buffer = await generateStructuredPdfUnicode(
      [
        { key: 'description', label: 'Detail' },
        { key: 'value', label: 'Value' },
      ] as never,
      rows,
      {
        reportName: `Payment receipt ${r.receiptNumber}`,
        reportType: 'RECEIPT',
        siteName: s['branding.appName'] || 'IntellixBot',
        workspaceName: s['billing.sellerName'] || s['branding.appName'] || 'Receipt',
        dateRangeLabel: r.issuedAt.toISOString().slice(0, 10),
        appliedFiltersSummary: s['billing.sellerTaxId'] ? `Seller tax ID ${s['billing.sellerTaxId']}` : '',
        generatedAt: r.issuedAt.toISOString(),
        generatedBy: s['billing.sellerName'] || '',
        totalRows: rows.length,
      } as never,
    );
    return { name: `${r.receiptNumber}.pdf`, buffer };
  }
}
