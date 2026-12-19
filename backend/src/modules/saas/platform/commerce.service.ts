import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { CATALOG_BY_KEY, ENTITLEMENT_CATALOG, parseJson } from '../core/catalog';
import { EntitlementsService, FlagRules, PlanOverrides } from '../core/entitlements.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { PlanWithEntitlements, SubscriptionsService } from '../core/subscriptions.service';
import { WalletsService } from '../core/wallets.service';
import { AdminContext } from './platform-admin.guard';
import {
  AdjustUserWalletDto, AffiliateUpdateDto, AssignPlanDto, AssignUserPlanDto, CouponDto, ExtendTrialDto, FlagDto, ListQuery,
  OfflinePaymentDto, OverridesDto, PayoutUpdateDto, PlanDto, UpdatePlanDto, UsageRateDto, WalletAdjustDto, WalletAlertDto,
} from './platform.dto';
import { pageOf, paging, range, sortOf } from './util';

const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const });
const page = (q: ListQuery) => ({ skip: paging(q).skip, take: paging(q).take });
const workspaceName = { workspace: { select: { id: true, name: true } } };

/** Plans, subscriptions, payments, credits, coupons, flags, usage, and affiliates for administrators. */
@Injectable()
export class CommerceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly subscriptions: SubscriptionsService,
    private readonly entitlements: EntitlementsService,
    private readonly wallets: WalletsService,
    private readonly billing: BillingService,
  ) {}

  // ------------------------------------------------------------------ Plans

  catalog() {
    return ENTITLEMENT_CATALOG;
  }

  async plans() {
    const rows = await this.prisma.subscriptionPlan.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { entitlements: true, _count: { select: { subscriptions: true } } },
    });
    return rows;
  }

  private async planData(dto: PlanDto): Promise<Omit<Prisma.SubscriptionPlanUncheckedCreateInput, 'code'>> {
    for (const e of dto.entitlements || []) {
      const d = CATALOG_BY_KEY.get(e.key);
      if (!d) throw new BadRequestException({ code: 'UNKNOWN_ENTITLEMENT', message: `Unknown entitlement: ${e.key}` });
      if (!d.available && e.enabled !== false && d.kind !== 'LIMIT') {
        throw new BadRequestException({ code: 'FEATURE_NOT_BUILT', message: `${d.name} is not available yet and cannot be sold.` });
      }
      if (e.key === 'seats') throw new BadRequestException({ code: 'USE_INCLUDED_SEATS', message: 'Set member limits with included seats.' });
    }
    if (dto.maxSeats && dto.includedSeats && dto.maxSeats < dto.includedSeats) {
      throw new BadRequestException({ code: 'INVALID_SEATS', message: 'Maximum seats cannot be below included seats.' });
    }
    const { entitlements: _e, code: _c, ...fields } = dto;
    const { reason: _r, existing: _x, ...clean } = fields as UpdatePlanDto;
    return clean as Omit<Prisma.SubscriptionPlanUncheckedCreateInput, 'code'>;
  }

  async createPlan(admin: AdminContext, dto: PlanDto) {
    const code = dto.code || dto.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
    if (await this.prisma.subscriptionPlan.findUnique({ where: { code } })) {
      throw new ConflictException({ code: 'PLAN_CODE_TAKEN', message: 'A plan with this code already exists.' });
    }
    const data = await this.planData(dto);
    return this.prisma.$transaction(async (tx) => {
      const plan = await tx.subscriptionPlan.create({
        data: { ...data, code, entitlements: { create: (dto.entitlements || []).map((e) => ({ key: e.key, enabled: e.enabled !== false, limitValue: e.limitValue ?? null })) } },
        include: { entitlements: true },
      });
      await this.audit.log(admin, { action: 'plan.created', targetType: 'plan', targetId: plan.id, updated: plan }, tx);
      return plan;
    });
  }

  async duplicatePlan(admin: AdminContext, id: string) {
    const p = await this.subscriptions.plan({ id });
    const { id: _i, code, entitlements, createdAt: _a, updatedAt: _u, revision: _r, isSystem: _s, status: _st, ...rest } = p;
    let copy = `${code}_COPY`.slice(0, 30);
    for (let n = 2; await this.prisma.subscriptionPlan.findUnique({ where: { code: copy } }); n++) copy = `${code}_COPY${n}`.slice(0, 31);
    const plan = await this.prisma.subscriptionPlan.create({
      data: { ...rest, code: copy, name: `${rest.name} copy`, status: 'DRAFT', entitlements: { create: entitlements.map((e) => ({ key: e.key, enabled: e.enabled, limitValue: e.limitValue })) } },
      include: { entitlements: true },
    });
    await this.audit.log(admin, { action: 'plan.created', targetType: 'plan', targetId: plan.id, updated: { copiedFrom: code } });
    return plan;
  }

  async updatePlan(admin: AdminContext, id: string, dto: UpdatePlanDto) {
    const before = await this.subscriptions.plan({ id });
    if (before.code === 'GRANDFATHERED') throw new BadRequestException({ code: 'SYSTEM_PLAN', message: 'This system plan cannot be edited.' });
    const data = await this.planData(dto);
    const plan = await this.prisma.$transaction(
      async (tx) => {
        await tx.subscriptionPlan.update({ where: { id }, data: { ...data, revision: { increment: 1 } } });
        if (dto.entitlements) {
          await tx.planEntitlement.deleteMany({ where: { planId: id } });
          await tx.planEntitlement.createMany({ data: dto.entitlements.map((e) => ({ planId: id, key: e.key, enabled: e.enabled !== false, limitValue: e.limitValue ?? null })) });
        }
        const after = await this.subscriptions.plan({ id }, tx);
        let migrated = 0;
        if (dto.existing === 'MIGRATE') migrated = await this.migrateSubscribers(tx, after, admin, dto.reason);
        await this.audit.log(admin, { action: 'plan.updated', targetType: 'plan', targetId: id, previous: before, updated: { ...after, migratedSubscriptions: migrated }, reason: dto.reason }, tx);
        return after;
      },
      { timeout: 60_000 },
    );
    this.entitlements.invalidate();
    return plan;
  }

  /** Explicitly authorized. Moves limits and features now; agreed prices stay until the next purchase. */
  private async migrateSubscribers(tx: Prisma.TransactionClient, plan: PlanWithEntitlements, admin: AdminContext, reason: string): Promise<number> {
    const subs = await tx.workspaceSubscription.findMany({ where: { planId: plan.id } });
    const terms = this.subscriptions.terms(plan);
    for (const s of subs) {
      const old = parseJson<typeof terms | null>(s.terms, null);
      const next = old ? { ...terms, prices: old.prices, seatPrices: old.seatPrices, currency: old.currency, pricingModel: old.pricingModel } : terms;
      await this.subscriptions.change(s, 'TERMS_MIGRATED', { ...this.subscriptions.mirror(next, s.seats), planRevision: plan.revision }, { source: 'PLATFORM_ADMIN', actorId: admin.userId, reason }, tx);
    }
    return subs.length;
  }

  async setPlanStatus(admin: AdminContext, id: string, status: string, reason: string) {
    const p = await this.subscriptions.plan({ id });
    if (p.isSystem) throw new BadRequestException({ code: 'SYSTEM_PLAN', message: 'System plans cannot be published or archived.' });
    if (status === 'PUBLISHED' && !p.isCustom && [p.monthlyMinor, p.quarterlyMinor, p.annualMinor].every((x) => x === null)) {
      throw new BadRequestException({ code: 'PRICE_REQUIRED', message: 'Set at least one price before publishing. Use 0 for a free plan.' });
    }
    if (status !== 'PUBLISHED') {
      const s = await this.prisma.systemSetting.findUnique({ where: { key: 'saas.defaultPlanCode' } });
      const def = parseJson<string>(s?.value, 'FREE');
      if (def === p.code) throw new BadRequestException({ code: 'DEFAULT_PLAN', message: 'This is the default plan for new workspaces. Choose another default first.' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.subscriptionPlan.update({ where: { id }, data: { status } });
      await this.audit.log(admin, { action: 'plan.status.changed', targetType: 'plan', targetId: id, previous: { status: p.status }, updated: { status }, reason }, tx);
    });
    return this.subscriptions.plan({ id });
  }

  // ---------------------------------------------------------- Subscriptions

  async listSubscriptions(q: ListQuery) {
    const where: Prisma.WorkspaceSubscriptionWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.plan ? { planCode: q.plan } : {}),
      ...(q.search ? { OR: [{ workspace: { name: contains(q.search) } }, { customer: { name: contains(q.search) } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workspaceSubscription.findMany({
        where,
        orderBy: sortOf(q, ['updatedAt', 'currentPeriodEnd', 'createdAt'] as const, 'updatedAt'),
        ...page(q),
        include: { ...workspaceName, customer: { select: { id: true, name: true, companyName: true } } },
      }),
      this.prisma.workspaceSubscription.count({ where }),
    ]);
    return pageOf(
      rows.map((s) => ({
        id: s.id,
        workspace: s.workspace,
        customer: s.customer,
        planCode: s.planCode,
        planName: s.planName,
        status: this.subscriptions.effectiveStatus(s),
        billingCycle: s.billingCycle,
        seats: s.seats,
        currentPeriodEnd: s.currentPeriodEnd,
        trialEndsAt: s.trialEndsAt,
        graceEndsAt: s.graceEndsAt,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        pendingChange: parseJson(s.pendingChange, null),
      })),
      total,
      q,
    );
  }

  private async sub(workspaceId: string) {
    const s = await this.subscriptions.ensure(workspaceId);
    if (!s) throw new NotFoundException('This workspace has no subscription.');
    return s;
  }

  private by(admin: AdminContext, reason: string) {
    return { source: 'PLATFORM_ADMIN' as const, actorId: admin.userId, reason };
  }

  private async audited<T>(
    admin: AdminContext,
    workspaceId: string,
    action: string,
    reason: string,
    updated: unknown,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const before = await this.sub(workspaceId);
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await fn(tx);
      await this.audit.log(
        admin,
        { action, targetType: 'subscription', targetId: before.id, workspaceId, previous: { plan: before.planCode, status: before.status, seats: before.seats, trialEndsAt: before.trialEndsAt, overrides: before.overrides }, updated, reason },
        tx,
      );
      return r;
    });
    this.entitlements.invalidate(workspaceId);
    return out;
  }

  private async resolveUserBusinessWorkspace(userId: string, workspaceId?: string): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('User not found.');
    if (workspaceId) {
      const [member, owned] = await Promise.all([
        this.prisma.workspaceMembership.findFirst({
          where: { userId, workspaceId, status: 'ACTIVE', workspace: { deletedAt: null, type: { not: 'PERSONAL' } } },
          select: { workspaceId: true },
        }),
        this.prisma.workspace.findFirst({
          where: { id: workspaceId, ownerId: userId, deletedAt: null, type: { not: 'PERSONAL' } },
          select: { id: true },
        }),
      ]);
      if (!member && !owned) {
        throw new BadRequestException({ code: 'USER_NOT_IN_WORKSPACE', message: 'The selected workspace does not belong to this user.' });
      }
      return workspaceId;
    }
    const owned = await this.prisma.workspace.findMany({
      where: { ownerId: userId, deletedAt: null, status: { not: 'DELETED' }, type: { not: 'PERSONAL' } },
      select: { id: true },
      take: 2,
    });
    if (!owned.length) {
      throw new BadRequestException({
        code: 'NO_BUSINESS_WORKSPACE',
        message: 'This user does not own a business workspace yet. Create a business workspace for them first.',
      });
    }
    if (owned.length > 1) {
      throw new BadRequestException({
        code: 'WORKSPACE_REQUIRED',
        message: 'This user owns multiple workspaces. Select a target workspace.',
      });
    }
    return owned[0].id;
  }

  async assignPlan(admin: AdminContext, workspaceId: string, dto: AssignPlanDto) {
    const sub = await this.sub(workspaceId);
    const plan = await this.subscriptions.plan({ id: dto.planId });
    if (plan.status === 'ARCHIVED' || plan.isSystem) throw new BadRequestException({ code: 'PLAN_NOT_AVAILABLE', message: 'Choose an active plan.' });
    const ends = dto.endsAt ? new Date(dto.endsAt) : null;
    if (ends && ends <= new Date()) throw new BadRequestException({ code: 'INVALID_DATE', message: 'Choose a date in the future.' });
    if (dto.status === 'TRIAL' && !ends) throw new BadRequestException({ code: 'END_DATE_REQUIRED', message: 'Choose when the trial ends.' });
    // Direct "Active" assignment of a paid plan without payment requires explicit admin bypass
    if (dto.status === 'ACTIVE' && this.subscriptions.isPaid(plan) && !dto.bypassPayment) {
      throw new BadRequestException({ code: 'PAYMENT_REQUIRED', message: 'A paid plan becomes active from a payment. Record an offline payment, or grant complimentary access.' });
    }
    const auditPayload = { planId: dto.planId, cycle: dto.cycle, seats: dto.seats || 0, status: dto.status, endsAt: dto.endsAt, bypassPayment: Boolean(dto.bypassPayment) };
    return this.audited(admin, workspaceId, 'subscription.plan.assigned', dto.reason, auditPayload, (tx) =>
      this.subscriptions.applyPlan(
        sub,
        plan,
        {
          cycle: dto.cycle,
          seats: dto.seats || 0,
          status: dto.status,
          periodEnd:
            dto.status === 'COMPLIMENTARY'
              ? ends
              : dto.status === 'ACTIVE'
                ? ends ?? (this.subscriptions.isPaid(plan) ? undefined : null)
                : null,
          trialEndsAt: dto.status === 'TRIAL' ? ends : null,
          complimentaryReason: dto.status === 'COMPLIMENTARY' ? dto.reason : null,
          type: dto.status === 'COMPLIMENTARY' ? 'COMPLIMENTARY_GRANTED' : 'PLAN_ASSIGNED',
        },
        this.by(admin, dto.reason),
        tx,
      ),
    );
  }

  async assignUserPlan(admin: AdminContext, userId: string, dto: AssignUserPlanDto) {
    const workspaceId = await this.resolveUserBusinessWorkspace(userId, dto.workspaceId);
    const updated = await this.assignPlan(admin, workspaceId, dto);
    return { workspaceId, subscription: updated };
  }

  async adjustUserWallet(admin: AdminContext, userId: string, dto: AdjustUserWalletDto) {
    const workspaceId = await this.resolveUserBusinessWorkspace(userId, dto.workspaceId);
    const result = await this.adjustWallet(admin, workspaceId, dto);
    return { workspaceId, ...result };
  }

  async extendTrial(admin: AdminContext, workspaceId: string, dto: ExtendTrialDto) {
    const sub = await this.sub(workspaceId);
    const lapsedTrial = sub.status === 'GRACE_PERIOD' || (sub.status === 'EXPIRED' && sub.trialEndsAt);
    if (sub.status !== 'TRIAL' && !lapsedTrial) throw new BadRequestException({ code: 'NOT_A_TRIAL', message: 'This workspace is not on a trial.' });
    const base = sub.trialEndsAt && sub.trialEndsAt > new Date() ? sub.trialEndsAt : new Date();
    const trialEndsAt = new Date(base.getTime() + dto.days * 86_400_000);
    return this.audited(admin, workspaceId, 'subscription.trial.extended', dto.reason, { trialEndsAt }, (tx) =>
      this.subscriptions.change(sub, 'TRIAL_EXTENDED', { status: 'TRIAL', trialEndsAt, graceEndsAt: null }, this.by(admin, dto.reason), tx),
    );
  }

  async setOverrides(admin: AdminContext, workspaceId: string, dto: OverridesDto) {
    const sub = await this.sub(workspaceId);
    const existing = parseJson<PlanOverrides>(sub.overrides, {});
    const o: PlanOverrides = {
      grant: dto.grant || [],
      revoke: dto.revoke || [],
      limits: dto.limits || {},
      ...(existing.attendanceRestrictions ? { attendanceRestrictions: existing.attendanceRestrictions } : {}),
    };
    for (const k of [...o.grant!, ...o.revoke!]) {
      const d = CATALOG_BY_KEY.get(k);
      if (!d || d.kind === 'LIMIT' || !d.available) throw new BadRequestException({ code: 'UNKNOWN_ENTITLEMENT', message: `Not an available feature: ${k}` });
    }
    for (const [k, v] of Object.entries(o.limits!)) {
      if (CATALOG_BY_KEY.get(k)?.kind !== 'LIMIT' || (v !== null && (!Number.isInteger(v) || v < 0))) {
        throw new BadRequestException({ code: 'INVALID_LIMIT', message: `Not a valid limit: ${k}` });
      }
    }
    return this.audited(admin, workspaceId, 'subscription.overrides.changed', dto.reason, o, (tx) =>
      this.subscriptions.change(sub, 'OVERRIDES_CHANGED', { overrides: JSON.stringify(o) }, this.by(admin, dto.reason), tx),
    );
  }

  async suspendSubscription(admin: AdminContext, workspaceId: string, reason: string) {
    const sub = await this.sub(workspaceId);
    if (sub.status === 'SUSPENDED') throw new BadRequestException({ code: 'INVALID_STATE', message: 'Already suspended.' });
    return this.audited(admin, workspaceId, 'subscription.suspended', reason, { status: 'SUSPENDED' }, (tx) =>
      this.subscriptions.change(sub, 'SUSPENDED', { status: 'SUSPENDED', suspendedAt: new Date(), statusBeforeSuspension: sub.status }, this.by(admin, reason), tx),
    );
  }

  async reactivateSubscription(admin: AdminContext, workspaceId: string, reason: string) {
    const sub = await this.sub(workspaceId);
    if (sub.status === 'SUSPENDED') {
      const status = sub.statusBeforeSuspension || 'ACTIVE';
      return this.audited(admin, workspaceId, 'subscription.reactivated', reason, { status }, (tx) =>
        this.subscriptions.change(sub, 'REACTIVATED', { status, suspendedAt: null, statusBeforeSuspension: null }, this.by(admin, reason), tx),
      );
    }
    if (sub.cancelAtPeriodEnd) {
      return this.audited(admin, workspaceId, 'subscription.reactivated', reason, { cancelAtPeriodEnd: false }, (tx) =>
        this.subscriptions.change(sub, 'REACTIVATED', { cancelAtPeriodEnd: false }, this.by(admin, reason), tx),
      );
    }
    throw new BadRequestException({ code: 'PAYMENT_REQUIRED', message: 'An expired or cancelled subscription restarts with a payment, a free plan, or complimentary access.' });
  }

  async cancelSubscription(admin: AdminContext, workspaceId: string, reason: string) {
    const sub = await this.sub(workspaceId);
    const atEnd = Boolean(sub.currentPeriodEnd && sub.currentPeriodEnd > new Date());
    return this.audited(admin, workspaceId, 'subscription.cancelled', reason, { atPeriodEnd: atEnd }, (tx) =>
      this.subscriptions.change(sub, atEnd ? 'CANCELLATION_SCHEDULED' : 'CANCELLED', atEnd ? { cancelAtPeriodEnd: true } : { status: 'CANCELLED', cancelledAt: new Date() }, this.by(admin, reason), tx),
    );
  }

  // --------------------------------------------------- Payments & invoices

  async payments(q: ListQuery) {
    const where: Prisma.PaymentWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { provider: q.type } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
      ...(q.search ? { OR: [{ workspace: { name: contains(q.search) } }, { customer: { name: contains(q.search) } }, { providerPaymentId: q.search }, { providerOrderId: q.search }, { offlineReference: contains(q.search) }, { id: q.search }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({ where, orderBy: sortOf(q, ['createdAt', 'amountMinor'] as const, 'createdAt'), ...page(q), include: { ...workspaceName, customer: { select: { id: true, name: true } }, refunds: true } }),
      this.prisma.payment.count({ where }),
    ]);
    return pageOf(rows.map(({ intent, ...p }) => ({ ...p, quote: parseJson(intent, null) })), total, q);
  }

  async paymentEvents(q: ListQuery) {
    const where: Prisma.PaymentEventWhereInput = q.status ? { status: q.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.paymentEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), select: { id: true, provider: true, type: true, status: true, paymentId: true, attempts: true, error: true, createdAt: true, processedAt: true } }),
      this.prisma.paymentEvent.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  async recordOffline(admin: AdminContext, workspaceId: string, dto: OfflinePaymentDto) {
    const intent =
      dto.purpose === 'WALLET'
        ? await this.billing.quoteWallet(workspaceId, dto.amountMinor || 0)
        : dto.purpose === 'SEATS'
          ? await this.billing.quoteSeats(workspaceId, dto.seats || 0)
          : await this.billing.quote(workspaceId, { planId: dto.planId || '', cycle: dto.cycle || 'MONTHLY', seats: dto.seats });
    return this.billing.recordOffline(admin, workspaceId, intent, dto.reference, dto.reason);
  }

  async invoices(q: ListQuery) {
    const where: Prisma.WorkspaceInvoiceWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(range(q) ? { issuedAt: range(q) } : {}),
      ...(q.search ? { OR: [{ invoiceNumber: contains(q.search) }, { workspace: { name: contains(q.search) } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workspaceInvoice.findMany({ where, orderBy: { issuedAt: 'desc' }, ...page(q), include: workspaceName }),
      this.prisma.workspaceInvoice.count({ where }),
    ]);
    return pageOf(rows.map((i) => ({ ...i, lines: parseJson(i.lines, []), buyer: parseJson(i.buyer, null), seller: parseJson(i.seller, null), taxDetails: parseJson(i.taxDetails, []) })), total, q);
  }

  // ---------------------------------------------------------------- Coupons

  async couponList(q: ListQuery) {
    const where: Prisma.CouponWhereInput = q.search ? { code: contains(q.search) } : {};
    const [rows, total] = await Promise.all([
      this.prisma.coupon.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q) }),
      this.prisma.coupon.count({ where }),
    ]);
    return pageOf(
      rows.map((c) => ({
        ...c,
        planIds: parseJson<string[]>(c.planIds, []),
        moduleCodes: parseJson<string[]>(c.moduleCodes, []),
        customerIds: parseJson<string[]>(c.customerIds, []),
      })),
      total,
      q,
    );
  }

  async saveCoupon(admin: AdminContext, dto: CouponDto, id?: string) {
    if (dto.type === 'PERCENT' && dto.value > 100) throw new BadRequestException({ code: 'INVALID_VALUE', message: 'A percentage cannot be above 100.' });
    if (dto.type === 'FIXED' && !dto.currency) throw new BadRequestException({ code: 'CURRENCY_REQUIRED', message: 'Choose a currency for a fixed discount.' });
    if (dto.startsAt && dto.endsAt && new Date(dto.endsAt) <= new Date(dto.startsAt)) throw new BadRequestException({ code: 'INVALID_DATE', message: 'The end must be after the start.' });
    const data = {
      ...dto,
      code: dto.code.toUpperCase(),
      startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      planIds: dto.planIds?.length ? JSON.stringify(dto.planIds) : null,
      moduleCodes: dto.moduleCodes?.length ? JSON.stringify(dto.moduleCodes.map((m) => m.toUpperCase())) : null,
      customerIds: dto.customerIds?.length ? JSON.stringify(dto.customerIds) : null,
    };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const before = id ? await tx.coupon.findUnique({ where: { id } }) : null;
        if (id && !before) throw new NotFoundException('Coupon not found.');
        if (before && before.redeemedCount > 0 && (before.code !== data.code || before.type !== data.type)) {
          throw new BadRequestException({ code: 'COUPON_IN_USE', message: 'A used coupon keeps its code and type. Create a new one instead.' });
        }
        const c = id ? await tx.coupon.update({ where: { id }, data }) : await tx.coupon.create({ data });
        await this.audit.log(admin, { action: id ? 'coupon.updated' : 'coupon.created', targetType: 'coupon', targetId: c.id, previous: before, updated: c }, tx);
        return c;
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') throw new ConflictException({ code: 'COUPON_CODE_TAKEN', message: 'This code already exists.' });
      throw err;
    }
  }

  async redemptions(id: string) {
    return this.prisma.couponRedemption.findMany({ where: { couponId: id }, orderBy: { createdAt: 'desc' }, take: 200, include: { ...workspaceName, customer: { select: { id: true, name: true } } } });
  }

  // ---------------------------------------------------------------- Wallets

  async walletList(q: ListQuery) {
    const where: Prisma.WalletWhereInput = {
      ...(q.type ? { kind: q.type } : {}),
      ...(q.search ? { workspace: { name: contains(q.search) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.wallet.findMany({ where, orderBy: sortOf(q, ['updatedAt', 'balanceMinor'] as const, 'updatedAt'), ...page(q), include: workspaceName }),
      this.prisma.wallet.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  async ledger(q: ListQuery) {
    const where: Prisma.WalletTransactionWhereInput = {
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(q.category ? { category: q.category } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.walletTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), include: { wallet: { select: { kind: true, currency: true, workspace: { select: { id: true, name: true } } } } } }),
      this.prisma.walletTransaction.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  async adjustWallet(admin: AdminContext, workspaceId: string, dto: WalletAdjustDto) {
    await this.sub(workspaceId);
    const entry = {
      kind: dto.kind,
      amountMinor: dto.amountMinor,
      category: dto.kind === 'PROMO' && dto.direction === 'CREDIT' ? ('PROMOTION' as const) : ('ADJUSTMENT' as const),
      reason: dto.reason,
      reference: `adjust:${workspaceId}:${dto.idempotencyKey}`,
      actorId: admin.userId,
    };
    return this.prisma.$transaction(async (tx) => {
      const applied = dto.direction === 'CREDIT' ? await this.wallets.credit(workspaceId, entry, tx) : await this.wallets.debit(workspaceId, entry, tx, { respectHolds: true });
      if (applied) await this.audit.log(admin, { action: 'wallet.adjusted', targetType: 'wallet', targetId: workspaceId, workspaceId, updated: { kind: dto.kind, direction: dto.direction, amountMinor: dto.amountMinor }, reason: dto.reason }, tx);
      return { applied };
    });
  }

  async setWalletAlert(admin: AdminContext, workspaceId: string, dto: WalletAlertDto) {
    const w = await this.prisma.wallet.findUnique({ where: { workspaceId_kind: { workspaceId, kind: dto.kind } } });
    if (!w) throw new NotFoundException('This wallet has not been used yet.');
    await this.prisma.wallet.update({ where: { id: w.id }, data: { alertMinor: dto.alertMinor ?? null, alertedAt: null } });
    await this.audit.log(admin, { action: 'wallet.alert.changed', targetType: 'wallet', targetId: w.id, workspaceId, previous: { alertMinor: w.alertMinor }, updated: { alertMinor: dto.alertMinor ?? null }, reason: dto.reason });
    return { saved: true };
  }

  usageRates() {
    return this.prisma.usageRate.findMany({ orderBy: { metric: 'asc' } });
  }

  async setUsageRate(admin: AdminContext, metric: string, dto: UsageRateDto) {
    const before = await this.prisma.usageRate.findUnique({ where: { metric } });
    if (!before) throw new NotFoundException('This service is not metered.');
    const { reason, ...data } = dto;
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.usageRate.update({ where: { metric }, data });
      await this.audit.log(admin, { action: 'usage.rate.changed', targetType: 'usage_rate', targetId: r.id, previous: before, updated: r, reason }, tx);
      return r;
    });
  }

  // ------------------------------------------------------------------ Usage

  async usage(q: ListQuery) {
    const where: Prisma.WorkspaceWhereInput = { type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' }, ...(q.search ? { name: contains(q.search) } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.workspace.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), select: { id: true, name: true, status: true, _count: { select: { tasks: { where: { deletedAt: null } } } } } }),
      this.prisma.workspace.count({ where }),
    ]);
    const items = [];
    for (const w of rows) {
      const e = await this.entitlements.forWorkspace(w.id);
      const metrics: Record<string, { used: number; limit: number | null }> = {};
      for (const d of ENTITLEMENT_CATALOG) {
        if (d.kind === 'LIMIT' && d.available) {
          metrics[d.key] = { used: await this.entitlements.currentUsage(w.id, d.key), limit: e?.limits[d.key] ?? null };
        }
      }
      items.push({ id: w.id, name: w.name, status: w.status, planName: e?.planName, access: e?.access, tasks: w._count.tasks, metrics });
    }
    return pageOf(items, total, q);
  }

  // ------------------------------------------------------------------ Flags

  async flags() {
    const rows = await this.prisma.featureFlag.findMany({ orderBy: [{ isModule: 'desc' }, { name: 'asc' }] });
    return rows.map((f) => ({ ...f, rules: parseJson<FlagRules>(f.rules, {}), group: CATALOG_BY_KEY.get(f.key)?.group }));
  }

  flagHistory(id: string) {
    return this.prisma.featureFlagHistory.findMany({ where: { flagId: id }, orderBy: { version: 'desc' }, take: 50 });
  }

  async setFlag(admin: AdminContext, id: string, dto: FlagDto) {
    const rules: FlagRules = {
      workspaceIds: dto.workspaceIds,
      excludeWorkspaceIds: dto.excludeWorkspaceIds,
      planCodes: dto.planCodes,
      rolloutPercent: dto.rolloutPercent,
    };
    if (dto.mode === 'RULES' && !dto.workspaceIds?.length && !dto.planCodes?.length && dto.rolloutPercent === undefined) {
      throw new BadRequestException({ code: 'RULES_REQUIRED', message: 'Choose workspaces, plans, or a rollout percentage.' });
    }
    return this.writeFlag(admin, id, { mode: dto.mode, rules: JSON.stringify(rules), message: dto.message || null }, dto.reason, 'flag.changed');
  }

  async rollbackFlag(admin: AdminContext, id: string, version: number, reason: string) {
    const h = await this.prisma.featureFlagHistory.findUnique({ where: { flagId_version: { flagId: id, version } } });
    if (!h) throw new NotFoundException('That version does not exist.');
    return this.writeFlag(admin, id, { mode: h.mode, rules: h.rules, message: h.message }, reason, 'flag.rolled_back');
  }

  private async writeFlag(admin: AdminContext, id: string, data: { mode: string; rules: string | null; message: string | null }, reason: string, action: string) {
    const f = await this.prisma.$transaction(async (tx) => {
      const before = await tx.featureFlag.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Flag not found.');
      // The state being replaced is what a rollback restores
      await tx.featureFlagHistory.upsert({
        where: { flagId_version: { flagId: id, version: before.version } },
        create: { flagId: id, version: before.version, mode: before.mode, rules: before.rules, message: before.message, changedBy: null, reason: 'Previous state' },
        update: {},
      });
      const next = await tx.featureFlag.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
      await tx.featureFlagHistory.create({ data: { flagId: id, version: next.version, ...data, changedBy: admin.label, reason } });
      await this.audit.log(admin, { action, targetType: 'feature_flag', targetId: id, previous: before, updated: next, reason }, tx);
      return next;
    });
    this.entitlements.invalidate();
    return f;
  }

  // ------------------------------------------------------------- Affiliates

  async affiliates(q: ListQuery) {
    const where: Prisma.AffiliateAccountWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search ? { OR: [{ code: contains(q.search) }, { user: { displayName: contains(q.search) } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.affiliateAccount.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), include: { user: { select: { id: true, displayName: true, email: true } }, _count: { select: { referrals: true } }, commissions: { select: { status: true, amountMinor: true, currency: true } } } }),
      this.prisma.affiliateAccount.count({ where }),
    ]);
    return pageOf(
      rows.map(({ commissions, ...a }) => {
        const totals: Record<string, number> = {};
        commissions.forEach((c) => (totals[`${c.status}:${c.currency}`] = (totals[`${c.status}:${c.currency}`] || 0) + c.amountMinor));
        return { ...a, totals };
      }),
      total,
      q,
    );
  }

  async updateAffiliate(admin: AdminContext, id: string, dto: AffiliateUpdateDto) {
    const before = await this.prisma.affiliateAccount.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Affiliate not found.');
    if (before.userId === admin.userId) throw new BadRequestException({ code: 'SELF_ACTION', message: 'Another administrator must review your own affiliate account.' });
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.affiliateAccount.update({
        where: { id },
        data: {
          ...(dto.status ? { status: dto.status, ...(dto.status === 'APPROVED' ? { approvedBy: admin.userId, approvedAt: new Date() } : {}) } : {}),
          ...(dto.commissionBps !== undefined ? { commissionBps: dto.commissionBps } : {}),
        },
      });
      await this.audit.log(admin, { action: 'affiliate.updated', targetType: 'affiliate', targetId: id, previous: before, updated: after, reason: dto.reason }, tx);
      return after;
    });
  }

  async commissions(q: ListQuery) {
    const where: Prisma.AffiliateCommissionWhereInput = q.status ? { status: q.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.affiliateCommission.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), include: { affiliate: { select: { code: true, user: { select: { displayName: true } } } } } }),
      this.prisma.affiliateCommission.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  async decideCommission(admin: AdminContext, id: string, approve: boolean, reason: string) {
    const c = await this.prisma.affiliateCommission.findUnique({ where: { id }, include: { affiliate: true } });
    if (!c || c.status !== 'PENDING') throw new BadRequestException({ code: 'INVALID_STATE', message: 'Only pending commissions can be decided.' });
    if (c.affiliate.userId === admin.userId) throw new BadRequestException({ code: 'SELF_ACTION', message: 'Another administrator must review your own commission.' });
    if (approve && c.eligibleAt > new Date()) throw new BadRequestException({ code: 'HOLD_PERIOD', message: 'This commission is still in its refund hold period.' });
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.affiliateCommission.update({ where: { id }, data: approve ? { status: 'APPROVED' } : { status: 'REVERSED', reversalReason: reason } });
      await this.audit.log(admin, { action: approve ? 'affiliate.commission.approved' : 'affiliate.commission.reversed', targetType: 'commission', targetId: id, updated: { amountMinor: c.amountMinor }, reason }, tx);
      return after;
    });
  }

  async payouts(q: ListQuery) {
    const where: Prisma.AffiliatePayoutWhereInput = q.status ? { status: q.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.affiliatePayout.findMany({ where, orderBy: { createdAt: 'desc' }, ...page(q), include: { affiliate: { select: { code: true, user: { select: { displayName: true } } } } } }),
      this.prisma.affiliatePayout.count({ where }),
    ]);
    return pageOf(rows, total, q);
  }

  /** Records a decision or a transfer made outside the app. No money is moved from here. */
  async decidePayout(admin: AdminContext, id: string, dto: PayoutUpdateDto) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "affiliate_payouts" WHERE "id" = ${id} FOR UPDATE`;
      const p = await tx.affiliatePayout.findUnique({ where: { id }, include: { affiliate: true } });
      if (!p) throw new NotFoundException('Payout not found.');
      if (p.affiliate.userId === admin.userId) throw new BadRequestException({ code: 'SELF_ACTION', message: 'Another administrator must review your own payout.' });
      const allowed: Record<string, string[]> = { APPROVED: ['REQUESTED'], PAID: ['APPROVED'], REJECTED: ['REQUESTED', 'APPROVED'] };
      if (!allowed[dto.status].includes(p.status)) throw new BadRequestException({ code: 'INVALID_STATE', message: `This payout is ${p.status.toLowerCase()}.` });
      if (dto.status === 'PAID' && !dto.reference?.trim()) throw new BadRequestException({ code: 'REFERENCE_REQUIRED', message: 'Enter the transfer reference.' });
      const now = new Date();
      const after = await tx.affiliatePayout.update({
        where: { id },
        data: { status: dto.status, reference: dto.reference, note: dto.reason, decidedBy: admin.userId, decidedAt: now, ...(dto.status === 'PAID' ? { paidAt: now } : {}) },
      });
      if (dto.status === 'PAID') await tx.affiliateCommission.updateMany({ where: { payoutId: id }, data: { status: 'PAID' } });
      if (dto.status === 'REJECTED') await tx.affiliateCommission.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
      await this.audit.log(admin, { action: 'affiliate.payout.decided', targetType: 'payout', targetId: id, previous: { status: p.status }, updated: { status: dto.status, reference: dto.reference }, reason: dto.reason }, tx);
      return after;
    });
  }
}
