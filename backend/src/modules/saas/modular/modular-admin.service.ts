import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { BillingModule, ModuleBundle, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AllowanceKind, AllowancesService } from '../core/allowances.service';
import { CATALOG_BY_KEY, parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { MeteringService } from '../core/metering.service';
import { PlatformActor, PlatformAuditService } from '../core/platform-audit.service';
import { PlatformSettingsService, SettingKey } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { LIVE_ITEM, ModularSubscriptionService } from './modular-subscription.service';
import { ModuleTerms, assertSeats, moduleCycleLines, sum } from './pricing';
import { SubscriptionCompositionService } from '../commerce/subscription-composition.service';

type Tx = Prisma.TransactionClient;

export interface ModuleInput {
  code?: string;
  name: string;
  description?: string | null;
  entitlementKeys: string[];
  currency: string;
  baseMonthlyMinor: number;
  baseYearlyMinor: number;
  seatMonthlyMinor: number;
  seatYearlyMinor: number;
  discountBps: number;
  minSeats: number;
  includedSeats: number;
  maxSeats?: number | null;
  trialEligible: boolean;
  sortOrder?: number;
}
export interface BundleInput {
  code?: string;
  name: string;
  description?: string | null;
  moduleCodes: string[];
  discountBps: number;
  sortOrder?: number;
}
export interface BillingSettingsInput {
  trialDays?: number;
  trialMemberLimit?: number;
  trialExcludedFeatures?: string[];
  coreKeys?: string[];
  graceDays?: number;
  expiredAccess?: 'READ_ONLY' | 'BLOCKED';
  hrmsExpiredPolicy?: 'INHERIT' | 'READ_ONLY' | 'RESTRICTED_SELF_SERVICE' | 'BLOCKED';
  trialEnabled?: boolean;
  manualEnabled?: boolean;
  orderValidityDays?: number;
  renewalNoticeDays?: number;
  currencies?: string[];
  taxMode?: 'NONE' | 'GST' | 'FLAT';
  taxRateBps?: number;
  sellerName?: string;
  sellerAddress?: string;
  sellerTaxId?: string;
  sellerStateCode?: string;
  sellerCountry?: string;
  sacCode?: string;
  invoicePrefix?: string;
  receiptPrefix?: string;
  freeWorkspaces?: number | null;
  workspacePriceMinor?: number;
  freeMembers?: number | null;
  memberPriceMinor?: number;
}

const SETTING_MAP: Record<keyof BillingSettingsInput, SettingKey> = {
  trialDays: 'billing.trial.days',
  trialMemberLimit: 'billing.trial.memberLimit',
  trialExcludedFeatures: 'billing.trial.excludedFeatures',
  coreKeys: 'billing.modular.coreKeys',
  graceDays: 'saas.graceDays',
  expiredAccess: 'billing.expiredAccess',
  hrmsExpiredPolicy: 'billing.hrms.expiredPolicy',
  trialEnabled: 'saas.trialEnabled',
  manualEnabled: 'billing.manual.enabled',
  orderValidityDays: 'billing.manual.orderValidityDays',
  renewalNoticeDays: 'billing.renewalNoticeDays',
  currencies: 'billing.currencies',
  taxMode: 'billing.taxMode',
  taxRateBps: 'billing.taxRateBps',
  sellerName: 'billing.sellerName',
  sellerAddress: 'billing.sellerAddress',
  sellerTaxId: 'billing.sellerTaxId',
  sellerStateCode: 'billing.sellerStateCode',
  sellerCountry: 'billing.sellerCountry',
  sacCode: 'billing.sacCode',
  invoicePrefix: 'billing.invoicePrefix',
  receiptPrefix: 'billing.receiptPrefix',
  freeWorkspaces: 'billing.allowance.freeWorkspaces',
  workspacePriceMinor: 'billing.allowance.workspacePriceMinor',
  freeMembers: 'billing.allowance.freeMembers',
  memberPriceMinor: 'billing.allowance.memberPriceMinor',
};

/** Platform administration of modules, bundles, billing configuration and per-customer terms. */
@Injectable()
export class ModularAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly modular: ModularSubscriptionService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: PlatformAuditService,
    private readonly metering: MeteringService,
    private readonly allowanceService: AllowancesService,
    @Optional() private readonly composition?: SubscriptionCompositionService,
  ) {}

  // ---------------------------------------------------------------- Modules

  private grantable(keys: string[]): string[] {
    const clean = [...new Set(keys)];
    for (const k of clean) {
      const d = CATALOG_BY_KEY.get(k);
      if (!d || d.kind === 'LIMIT') throw new BadRequestException({ code: 'UNKNOWN_ENTITLEMENT', message: `Not a module or feature: ${k}` });
    }
    if (!clean.length) throw new BadRequestException({ code: 'NO_ENTITLEMENTS', message: 'A module must unlock at least one feature.' });
    return clean;
  }

  private async currency(c: string): Promise<string> {
    const code = c.toUpperCase();
    if (!(await this.settings.get('billing.currencies')).includes(code)) {
      throw new BadRequestException({ code: 'CURRENCY_NOT_ENABLED', message: `${code} is not an enabled billing currency.` });
    }
    return code;
  }

  private moduleData(d: ModuleInput, entitlementKeys: string[], currency: string) {
    if (d.includedSeats > Math.max(d.minSeats, d.maxSeats ?? Number.MAX_SAFE_INTEGER)) {
      throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Included seats cannot exceed the maximum.' });
    }
    if (d.maxSeats !== null && d.maxSeats !== undefined && d.maxSeats < d.minSeats) {
      throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Maximum seats must be at least the minimum.' });
    }
    return {
      name: d.name.trim(),
      description: d.description?.trim() || null,
      entitlementKeys: JSON.stringify(entitlementKeys),
      currency,
      baseMonthlyMinor: d.baseMonthlyMinor,
      baseYearlyMinor: d.baseYearlyMinor,
      seatMonthlyMinor: d.seatMonthlyMinor,
      seatYearlyMinor: d.seatYearlyMinor,
      discountBps: d.discountBps,
      minSeats: d.minSeats,
      includedSeats: d.includedSeats,
      maxSeats: d.maxSeats ?? null,
      trialEligible: d.trialEligible,
      // Left out of an edit, the position stays as it was
      ...(d.sortOrder !== undefined ? { sortOrder: d.sortOrder } : {}),
    };
  }

  moduleView(m: BillingModule & { _count?: { items: number } }) {
    return { ...m, entitlementKeys: parseJson<string[]>(m.entitlementKeys, []), subscribers: m._count?.items };
  }

  async modules() {
    const rows = await this.prisma.billingModule.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { items: { where: { status: { in: LIVE_ITEM } } } } } },
    });
    return rows.map((m) => this.moduleView(m));
  }

  async saveModule(actor: PlatformActor, d: ModuleInput, reason: string, id?: string) {
    const data = this.moduleData(d, this.grantable(d.entitlementKeys), await this.currency(d.currency));
    return this.prisma.$transaction(async (tx) => {
      if (!id) {
        const code = (d.code || '').toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw new BadRequestException({ code: 'INVALID_CODE', message: 'Use 2–40 capital letters, digits or underscores for the code.' });
        if (await tx.billingModule.findUnique({ where: { code } })) throw new ConflictException({ code: 'CODE_TAKEN', message: 'A module with this code already exists.' });
        // Saving prices is the deliberate act: from now on 0 means "free on purpose" (DEC-494)
        const row = await tx.billingModule.create({ data: { ...data, code, priceConfigured: true } });
        await this.audit.log(actor, { action: 'billing.module.created', targetType: 'billing_module', targetId: row.id, updated: data, reason }, tx);
        return this.moduleView(row);
      }
      const before = await tx.billingModule.findUnique({ where: { id } });
      if (!before) throw new NotFoundException({ code: 'MODULE_NOT_FOUND', message: 'Module not found.' });
      // Existing subscribers keep the terms they agreed to; only new purchases see these prices
      const row = await tx.billingModule.update({ where: { id }, data: { ...data, priceConfigured: true, revision: { increment: 1 } } });
      await this.audit.log(actor, { action: 'billing.module.updated', targetType: 'billing_module', targetId: id, previous: this.moduleView(before), updated: data, reason }, tx);
      return this.moduleView(row);
    });
  }

  async setModuleStatus(actor: PlatformActor, id: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED', reason: string) {
    const m = await this.prisma.billingModule.findUnique({ where: { id } });
    if (!m) throw new NotFoundException({ code: 'MODULE_NOT_FOUND', message: 'Module not found.' });
    if (status === 'PUBLISHED') {
      const t = this.modular.moduleTerms(m);
      const priced = sum(moduleCycleLines(t, 'MONTHLY', Math.max(1, t.minSeats))) > 0 || sum(moduleCycleLines(t, 'YEARLY', Math.max(1, t.minSeats))) > 0;
      // A missing price blocks publishing; a price an administrator deliberately saved as 0 does not
      if (!priced && !m.priceConfigured) {
        throw new BadRequestException({ code: 'PRICE_REQUIRED', message: 'Set a monthly or yearly price (or save 0 on purpose) before publishing.' });
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.billingModule.update({ where: { id }, data: { status } });
      await this.audit.log(actor, { action: `billing.module.${status.toLowerCase()}`, targetType: 'billing_module', targetId: id, previous: { status: m.status }, updated: { status }, reason }, tx);
    });
    return this.modules();
  }

  // ---------------------------------------------------------------- Bundles

  bundleView(b: ModuleBundle) {
    return { ...b, moduleCodes: parseJson<string[]>(b.moduleCodes, []) };
  }

  async bundles() {
    return (await this.prisma.moduleBundle.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] })).map((b) => this.bundleView(b));
  }

  async saveBundle(actor: PlatformActor, d: BundleInput, reason: string, id?: string) {
    const codes = [...new Set(d.moduleCodes.map((c) => c.toUpperCase()))];
    if (codes.length < 2) throw new BadRequestException({ code: 'BUNDLE_TOO_SMALL', message: 'A bundle needs at least two modules.' });
    const found = await this.prisma.billingModule.findMany({ where: { code: { in: codes } } });
    if (found.length !== codes.length) throw new BadRequestException({ code: 'MODULE_NOT_FOUND', message: 'Every module in a bundle must exist.' });
    if (new Set(found.map((m) => m.currency)).size > 1) throw new BadRequestException({ code: 'MIXED_CURRENCY', message: 'Bundled modules must share one currency.' });
    const data = { name: d.name.trim(), description: d.description?.trim() || null, moduleCodes: JSON.stringify(codes), discountBps: d.discountBps, ...(d.sortOrder !== undefined ? { sortOrder: d.sortOrder } : {}) };
    return this.prisma.$transaction(async (tx) => {
      let row: ModuleBundle;
      if (id) {
        if (!(await tx.moduleBundle.findUnique({ where: { id } }))) throw new NotFoundException({ code: 'BUNDLE_NOT_FOUND', message: 'Bundle not found.' });
        row = await tx.moduleBundle.update({ where: { id }, data });
      } else {
        const code = (d.code || '').toUpperCase();
        if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw new BadRequestException({ code: 'INVALID_CODE', message: 'Use 2–40 capital letters, digits or underscores for the code.' });
        if (await tx.moduleBundle.findUnique({ where: { code } })) throw new ConflictException({ code: 'CODE_TAKEN', message: 'A bundle with this code already exists.' });
        row = await tx.moduleBundle.create({ data: { ...data, code } });
      }
      await this.audit.log(actor, { action: id ? 'billing.bundle.updated' : 'billing.bundle.created', targetType: 'module_bundle', targetId: row.id, updated: data, reason }, tx);
      return this.bundleView(row);
    });
  }

  async setBundleStatus(actor: PlatformActor, id: string, status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED', reason: string) {
    const b = await this.prisma.moduleBundle.findUnique({ where: { id } });
    if (!b) throw new NotFoundException({ code: 'BUNDLE_NOT_FOUND', message: 'Bundle not found.' });
    await this.prisma.$transaction(async (tx) => {
      await tx.moduleBundle.update({ where: { id }, data: { status } });
      await this.audit.log(actor, { action: `billing.bundle.${status.toLowerCase()}`, targetType: 'module_bundle', targetId: id, previous: { status: b.status }, updated: { status }, reason }, tx);
    });
    return this.bundles();
  }

  // --------------------------------------------------------------- Settings

  async billingSettings() {
    const s = await this.settings.all();
    return Object.fromEntries(Object.entries(SETTING_MAP).map(([k, key]) => [k, s[key]])) as unknown as Required<BillingSettingsInput>;
  }

  async saveSettings(actor: PlatformActor, d: BillingSettingsInput, reason: string) {
    if (d.trialExcludedFeatures) this.grantable(d.trialExcludedFeatures.length ? d.trialExcludedFeatures : ['tasks']);
    if (d.coreKeys?.length) this.grantable(d.coreKeys);
    if (d.currencies) {
      d.currencies = [...new Set(d.currencies.map((c) => c.toUpperCase()))];
      if (!d.currencies.length || d.currencies.some((c) => !/^[A-Z]{3}$/.test(c))) {
        throw new BadRequestException({ code: 'INVALID_CURRENCY', message: 'Use three-letter ISO currency codes.' });
      }
      const used = await this.prisma.billingModule.findMany({ where: { status: { not: 'ARCHIVED' }, currency: { notIn: d.currencies } }, select: { name: true } });
      if (used.length) throw new BadRequestException({ code: 'CURRENCY_IN_USE', message: `Still used by ${used.map((u) => u.name).join(', ')}.` });
    }
    const before = await this.billingSettings();
    const values: Partial<Record<SettingKey, unknown>> = {};
    for (const [k, v] of Object.entries(d)) if (v !== undefined && k in SETTING_MAP) values[SETTING_MAP[k as keyof BillingSettingsInput]] = v;
    await this.prisma.$transaction(async (tx) => {
      await this.settings.set(values, tx);
      await this.audit.log(actor, { action: 'billing.settings.updated', targetType: 'settings', targetId: 'billing', previous: before, updated: d, reason }, tx);
    });
    this.settings.invalidate();
    this.entitlements.invalidate();
    return this.billingSettings();
  }

  // ------------------------------------------------------------- Allowances

  async allowances(userId?: string, workspaceId?: string) {
    if (!userId && !workspaceId) {
      throw new BadRequestException({ code: 'TARGET_REQUIRED', message: 'Give an owner (userId) or a workspace (workspaceId).' });
    }
    const out: Record<string, unknown> = {};
    if (userId) {
      out.workspaces = { ...(await this.allowanceService.workspaces(userId)), history: await this.allowanceService.history('WORKSPACE', userId) };
    }
    if (workspaceId) {
      const used = await this.prisma.workspaceMembership.count({ where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } } });
      out.members = { ...(await this.allowanceService.members(workspaceId)), used, history: await this.allowanceService.history('MEMBER', workspaceId) };
    }
    return out;
  }

  async grantAllowance(actor: PlatformActor, d: { kind: AllowanceKind; userId?: string; workspaceId?: string; quantity: number; reason: string }) {
    if (!d.quantity) throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Enter a number other than zero.' });
    if (d.kind === 'WORKSPACE') {
      if (!d.userId || !(await this.prisma.user.findUnique({ where: { id: d.userId }, select: { id: true } }))) {
        throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Owner not found.' });
      }
    } else if (!d.workspaceId || !(await this.prisma.workspace.findUnique({ where: { id: d.workspaceId }, select: { id: true } }))) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }
    const id = (d.kind === 'WORKSPACE' ? d.userId : d.workspaceId) as string;
    const current = await this.allowanceService.extra(d.kind, id);
    if (current + d.quantity < 0) {
      throw new BadRequestException({ code: 'BELOW_ZERO', message: `Only ${current} extra slot${current === 1 ? '' : 's'} can be removed.` });
    }
    await this.prisma.$transaction(async (tx) => {
      const g = await this.allowanceService.grant({ kind: d.kind, userId: d.userId, workspaceId: d.workspaceId, quantity: d.quantity, source: 'ADMIN', reason: d.reason, createdBy: actor.userId }, tx);
      await this.audit.log(actor, { action: 'billing.allowance.granted', targetType: d.kind === 'WORKSPACE' ? 'user' : 'workspace', targetId: id, previous: { extra: current }, updated: { extra: current + d.quantity, grantId: g.id }, reason: d.reason }, tx);
    });
    this.entitlements.invalidate(d.workspaceId);
    return this.allowances(d.kind === 'WORKSPACE' ? d.userId : undefined, d.kind === 'MEMBER' ? d.workspaceId : undefined);
  }

  // ------------------------------------------------------ Customer accounts

  async workspace(workspaceId: string) {
    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub) throw new NotFoundException({ code: 'NO_SUBSCRIPTION', message: 'This workspace has no subscription.' });
    const [items, seats, payments, invoices, events, ws] = await Promise.all([
      this.prisma.subscriptionItem.findMany({ where: { subscriptionId: sub.id }, orderBy: [{ module: { sortOrder: 'asc' } }, { addedAt: 'asc' }] }),
      this.prisma.moduleSeatAssignment.groupBy({ by: ['moduleCode'], where: { workspaceId }, _count: { _all: true } }),
      this.prisma.payment.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, purpose: true, provider: true, status: true, amountMinor: true, refundedMinor: true, currency: true, createdAt: true, offlineReference: true } }),
      this.prisma.workspaceInvoice.findMany({ where: { workspaceId }, orderBy: { issuedAt: 'desc' }, take: 20, select: { id: true, invoiceNumber: true, status: true, amountCents: true, currency: true, issuedAt: true } }),
      this.prisma.subscriptionEvent.findMany({ where: { workspaceId }, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
    ]);
    return {
      ownerId: ws?.ownerId || null,
      subscription: { ...sub, status: this.subscriptions.effectiveStatus(sub), terms: parseJson(sub.terms, null), pendingChange: parseJson(sub.pendingChange, null) },
      items: items.map((i) => ({ ...i, terms: this.modular.itemTerms(i), agreed: parseJson(i.terms, null), customTerms: parseJson(i.customTerms, null), assigned: seats.find((s) => s.moduleCode === i.moduleCode)?._count._all || 0 })),
      payments,
      invoices,
      events,
    };
  }

  private async locked(tx: Tx, workspaceId: string) {
    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub) throw new NotFoundException({ code: 'NO_SUBSCRIPTION', message: 'This workspace has no subscription.' });
    await tx.$queryRaw`SELECT 1 FROM "workspace_subscriptions" WHERE "id" = ${sub.id} FOR UPDATE`;
    return tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
  }

  private async done(workspaceId: string) {
    this.entitlements.invalidate(workspaceId);
    return this.workspace(workspaceId);
  }

  /** Complimentary modules until a date, without payment. Audited; the customer is told. */
  async grantComplimentary(actor: PlatformActor, workspaceId: string, d: { modules: Array<{ code: string; seats: number }>; endsAt: string; reason: string }) {
    const ends = new Date(d.endsAt);
    if (Number.isNaN(ends.getTime()) || ends <= new Date()) throw new BadRequestException({ code: 'INVALID_DATE', message: 'Choose an end date in the future.' });
    const codes = d.modules.map((m) => m.code.toUpperCase());
    const found = await this.prisma.billingModule.findMany({ where: { code: { in: codes }, status: { not: 'ARCHIVED' } } });
    if (found.length !== new Set(codes).size) throw new BadRequestException({ code: 'MODULE_NOT_FOUND', message: 'Choose existing modules.' });
    const head = await this.prisma.workspaceSubscription.findUnique({ where: { workspaceId }, select: { entitlementEngine: true } });
    if (head?.entitlementEngine === 'UNIFIED' && this.composition) {
      // DEC-492: each module becomes its own complimentary source until the date; the plan and other modules stay
      const by = { source: 'PLATFORM_ADMIN' as const, actorId: actor.userId, reason: d.reason };
      await this.prisma.$transaction(async (tx) => {
        for (const m of d.modules) {
          if (!Number.isInteger(m.seats) || m.seats < 1) throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Give at least one seat.' });
          await this.composition!.applyInTx(
            tx,
            { workspaceId, idempotencyKey: `admin-grant:${workspaceId}:${m.code.toUpperCase()}:${ends.toISOString()}:${actor.userId}`, by },
            { intent: 'GRANT_MODULE', moduleCode: m.code.toUpperCase(), seats: m.seats, endsAt: ends },
          );
        }
        await this.audit.log(actor, { action: 'billing.complimentary.granted', targetType: 'subscription', targetId: workspaceId, workspaceId, updated: { modules: d.modules, endsAt: ends }, reason: d.reason }, tx);
      }, { timeout: 20_000 });
      this.entitlements.invalidate(workspaceId);
      return this.workspace(workspaceId);
    }
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.locked(tx, workspaceId);
      for (const m of d.modules) {
        const mod = found.find((f) => f.code === m.code.toUpperCase()) as BillingModule;
        if (!Number.isInteger(m.seats) || m.seats < 1) throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Give at least one seat.' });
        const existing = await tx.subscriptionItem.findUnique({ where: { subscriptionId_moduleCode: { subscriptionId: sub.id, moduleCode: mod.code } } });
        const data = { status: 'ACTIVE', seats: m.seats, pendingSeats: null, removedAt: null };
        if (existing) await tx.subscriptionItem.update({ where: { id: existing.id }, data });
        else await tx.subscriptionItem.create({ data: { ...data, subscriptionId: sub.id, workspaceId, moduleId: mod.id, moduleCode: mod.code, moduleName: mod.name, terms: JSON.stringify(this.modular.moduleTerms(mod)) } });
      }
      await this.modular.sync(tx, sub, 'COMPLIMENTARY_GRANTED', { status: 'COMPLIMENTARY', complimentaryReason: d.reason, currentPeriodStart: new Date(), currentPeriodEnd: ends, trialEndsAt: null, graceEndsAt: null, cancelAtPeriodEnd: false, cancelledAt: null }, { source: 'PLATFORM_ADMIN', actorId: actor.userId, reason: d.reason });
      await this.modular.seatOwner(tx, workspaceId, codes);
      await this.audit.log(actor, { action: 'billing.complimentary.granted', targetType: 'subscription', targetId: sub.id, workspaceId, previous: { status: sub.status }, updated: { modules: d.modules, endsAt: ends }, reason: d.reason }, tx);
    });
    await this.metering.notifyBilling(workspaceId, 'billing.subscription_changed', { status: 'complimentary', detail: `Complimentary access until ${ends.toISOString().slice(0, 10)}.` }, `comp:${workspaceId}:${ends.toISOString()}`, { title: 'Complimentary access granted', body: `Until ${ends.toISOString().slice(0, 10)}.` });
    return this.done(workspaceId);
  }

  /** Moves the current period end (and trial end, on trials) later. Never shortens. */
  async extend(actor: PlatformActor, workspaceId: string, days: number, reason: string) {
    if (!Number.isInteger(days) || days < 1 || days > 366) throw new BadRequestException({ code: 'INVALID_DAYS', message: 'Extend by 1 to 366 days.' });
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.locked(tx, workspaceId);
      const status = this.subscriptions.effectiveStatus(sub);
      const by = { source: 'PLATFORM_ADMIN' as const, actorId: actor.userId, reason };
      if (sub.status === 'TRIAL' || (sub.trialEndsAt && !sub.currentPeriodEnd)) {
        const base = sub.trialEndsAt && sub.trialEndsAt > new Date() ? sub.trialEndsAt : new Date();
        await this.subscriptions.change(sub, 'TRIAL_EXTENDED', { status: 'TRIAL', trialEndsAt: new Date(base.getTime() + days * 86_400_000), graceEndsAt: null }, by, tx);
      } else {
        if (!sub.currentPeriodEnd || ['SUSPENDED', 'CANCELLED'].includes(status)) {
          throw new BadRequestException({ code: 'NOTHING_TO_EXTEND', message: 'Only running, past-due or expired periods can be extended.' });
        }
        const base = sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date();
        const next = sub.status === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'ACTIVE';
        await this.subscriptions.change(sub, 'PERIOD_EXTENDED', { status: next, currentPeriodEnd: new Date(base.getTime() + days * 86_400_000), graceEndsAt: null }, by, tx);
      }
      await this.audit.log(actor, { action: 'billing.period.extended', targetType: 'subscription', targetId: sub.id, workspaceId, previous: { currentPeriodEnd: sub.currentPeriodEnd, trialEndsAt: sub.trialEndsAt }, updated: { days }, reason }, tx);
    });
    return this.done(workspaceId);
  }

  /** Negotiated prices for one module of one customer, from its next charge. Null clears them. */
  async customPricing(actor: PlatformActor, workspaceId: string, code: string, terms: Partial<ModuleTerms> | null, reason: string) {
    const allowed = ['baseMonthlyMinor', 'baseYearlyMinor', 'seatMonthlyMinor', 'seatYearlyMinor', 'discountBps', 'minSeats', 'includedSeats'] as const;
    const clean: Partial<ModuleTerms> = {};
    if (terms) {
      for (const k of allowed) {
        const v = terms[k];
        if (v === undefined || v === null) continue;
        if (!Number.isInteger(v) || (v as number) < 0 || (k === 'discountBps' && (v as number) > 10_000)) {
          throw new BadRequestException({ code: 'INVALID_PRICE', message: `${k} must be a whole, non-negative number.` });
        }
        (clean as Record<string, number>)[k] = v as number;
      }
    }
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.locked(tx, workspaceId);
      const item = await tx.subscriptionItem.findFirst({ where: { subscriptionId: sub.id, moduleCode: code.toUpperCase(), status: { in: LIVE_ITEM } } });
      if (!item) throw new BadRequestException({ code: 'MODULE_NOT_SUBSCRIBED', message: 'Custom pricing applies to modules this workspace has.' });
      await tx.subscriptionItem.update({ where: { id: item.id }, data: { customTerms: terms ? JSON.stringify(clean) : null } });
      await this.audit.log(actor, { action: 'billing.custom_pricing.set', targetType: 'subscription_item', targetId: item.id, workspaceId, previous: parseJson(item.customTerms, null), updated: terms ? clean : null, reason }, tx);
    });
    return this.done(workspaceId);
  }

  /** Changes purchased seats without payment (goodwill or corrections). Never below seats in use. */
  async setSeats(actor: PlatformActor, workspaceId: string, code: string, seats: number, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const sub = await this.locked(tx, workspaceId);
      const item = await tx.subscriptionItem.findFirst({ where: { subscriptionId: sub.id, moduleCode: code.toUpperCase(), status: { in: LIVE_ITEM } } });
      if (!item) throw new BadRequestException({ code: 'MODULE_NOT_SUBSCRIBED', message: 'This workspace does not have that module.' });
      const t = this.modular.itemTerms(item);
      try {
        assertSeats({ ...t, minSeats: Math.min(t.minSeats, 1) }, seats);
      } catch (err) {
        throw new BadRequestException({ code: 'INVALID_SEATS', message: (err as Error).message });
      }
      const used = await tx.moduleSeatAssignment.count({ where: { workspaceId, moduleCode: item.moduleCode } });
      if (seats < used) throw new BadRequestException({ code: 'SEATS_IN_USE', message: `${used} seats are assigned. Release some first.` });
      await tx.subscriptionItem.update({ where: { id: item.id }, data: { seats, pendingSeats: null } });
      await this.modular.sync(tx, sub, 'SEATS_CHANGED', {}, { source: 'PLATFORM_ADMIN', actorId: actor.userId, reason });
      await this.audit.log(actor, { action: 'billing.seats.set', targetType: 'subscription_item', targetId: item.id, workspaceId, previous: { seats: item.seats }, updated: { seats }, reason }, tx);
    });
    return this.done(workspaceId);
  }
}
