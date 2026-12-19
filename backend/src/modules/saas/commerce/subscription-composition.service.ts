import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Payment, Prisma, SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { BillingCycle, CYCLE_MONTHS, SubscriptionStatus, addMonths } from '../core/catalog';
import {
  ChangeSource,
  PlanWithEntitlements,
  SubscriptionsService,
} from '../core/subscriptions.service';
import { UnifiedEntitlementsService } from '../core/unified-entitlements.service';
import { ModularIntent, ModularSubscriptionService } from '../modular/modular-subscription.service';
import { ModuleTerms, addCycle } from '../modular/pricing';
import { isGrantable } from './catalog-contract';
import { CommerceIntent, ItemAnchor, LIVE_ITEM_STATUSES } from './commerce.constants';
import { mirrorTerms } from './entitlement-resolver';

type Tx = Prisma.TransactionClient;
const LIVE = [...LIVE_ITEM_STATUSES] as string[];
const UNLIMITED = 1_000_000;

export type CompositionOp =
  | {
      intent: 'ADD_MODULE';
      moduleCode: string;
      seats: number;
      terms?: ModuleTerms;
      source?: 'PAID_ADDON' | 'BUNDLE';
      bundleCode?: string | null;
      anchor?: ItemAnchor;
      startsAt?: Date | null;
      endsAt?: Date | null;
    }
  | { intent: 'INCREASE_SEATS'; moduleCode: string; seats: number }
  | {
      intent: 'ASSIGN_BASE_PLAN' | 'CHANGE_BASE_PLAN';
      planCode: string;
      cycle: BillingCycle;
      status: SubscriptionStatus;
      extraSeats?: number;
      periodStart?: Date;
      /** undefined = one cycle from the start; null = open-ended. */
      periodEnd?: Date | null;
      trialEndsAt?: Date | null;
      complimentaryReason?: string | null;
    }
  | { intent: 'GRANT_MODULE'; moduleCode: string; seats: number; endsAt?: Date | null }
  | { intent: 'SCHEDULE_MODULE_REMOVAL'; moduleCode: string; effectiveAt?: Date | null }
  | { intent: 'CANCEL_SCHEDULED_REMOVAL'; moduleCode: string }
  | {
      intent: 'RENEW_ENTITLEMENT';
      /** Subscription-anchored renewal: the new period. */
      cycle?: BillingCycle;
      periodStart?: Date;
      periodEnd?: Date;
      /** OWN-anchored modules renewed until `periodEnd`. */
      moduleCodes?: string[];
      /** Seat counts that apply from this period (reductions happen only here). */
      seats?: Record<string, number>;
    };

export interface CompositionContext {
  workspaceId: string;
  /** Stable identity of this commercial intent; the same key applies once. */
  idempotencyKey: string;
  by: ChangeSource;
  correlationId?: string | null;
}

export interface CompositionResult {
  status: 'APPLIED' | 'NO_CHANGE' | 'REPLAYED';
  intent: CommerceIntent;
  mutationId: string;
  modules: string[];
  planCode: string;
  items: Array<{
    code: string;
    status: string;
    seats: number;
    source: string;
    anchor: string;
    endsAt: string | null;
  }>;
}

const stable = (v: unknown): unknown => {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, stable((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
};
const hashOf = (op: CompositionOp) =>
  crypto
    .createHash('sha256')
    .update(JSON.stringify(stable(op)))
    .digest('hex');
const itemView = (i: SubscriptionItem) => ({
  code: i.moduleCode,
  status: i.status,
  seats: i.seats,
  source: i.source,
  anchor: i.anchor,
  endsAt: i.endsAt ? i.endsAt.toISOString() : null,
});
const PAID_SOURCES = ['PAID_ADDON', 'BUNDLE'];

/**
 * Additive subscription composition (DEC-492). Every change names one explicit intent; nothing is ever removed
 * because a payload left it out. All intents for a workspace serialize on its subscription row (FOR UPDATE) and
 * are idempotent through `commerce_mutations`. After each intent the composed terms are mirrored into the legacy
 * columns so older readers stay correct. Works only on workspaces switched to the UNIFIED engine.
 */
@Injectable()
export class SubscriptionCompositionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly unified: UnifiedEntitlementsService,
    private readonly modular: ModularSubscriptionService,
  ) {}

  onModuleInit(): void {
    this.subscriptions.setUnifiedPlanHandler((sub, plan, opts, by, tx) =>
      this.applyPlanFromLegacy(sub, plan, opts, by, tx),
    );
    this.modular.setUnifiedHandler({
      apply: (tx, p, intent, sub, by) => this.applyModularPayment(tx, p, intent, sub, by),
      sync: (tx, sub, type, data, by) => this.mirrorFromLegacy(tx, sub, type, data, by),
    });
  }

  // ------------------------------------------------------------------ Entry points

  async apply(ctx: CompositionContext, op: CompositionOp): Promise<CompositionResult> {
    return this.prisma.$transaction((tx) => this.applyInTx(tx, ctx, op), { timeout: 20_000 });
  }

  async applyInTx(tx: Tx, ctx: CompositionContext, op: CompositionOp): Promise<CompositionResult> {
    if (!ctx.idempotencyKey?.trim())
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required.',
      });
    const requestHash = hashOf(op);
    const sub = await this.lock(tx, ctx.workspaceId);
    // Checked under the lock, so a concurrent duplicate waits and then sees the first one's result
    const prior = await tx.commerceMutation.findUnique({
      where: { idempotencyKey: ctx.idempotencyKey },
    });
    if (prior) {
      if (prior.requestHash !== requestHash || prior.workspaceId !== ctx.workspaceId) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'That idempotency key was already used for a different change.',
        });
      }
      return { ...(prior.result as unknown as CompositionResult), status: 'REPLAYED' };
    }
    await this.assertEligible(tx, sub);
    const mutation = await tx.commerceMutation.create({
      data: {
        workspaceId: ctx.workspaceId,
        intent: op.intent,
        idempotencyKey: ctx.idempotencyKey,
        requestHash,
        source: ctx.by.source,
        actorId: ctx.by.actorId ?? null,
        reason: ctx.by.reason ?? null,
        correlationId: ctx.correlationId ?? null,
      },
    });
    const changed = await this.execute(tx, sub, op, ctx, mutation.id);
    const after = changed
      ? await this.mirror(tx, sub.id, `COMMERCE_${op.intent}`, {}, ctx.by)
      : sub;
    const items = await tx.subscriptionItem.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { addedAt: 'asc' },
    });
    const { resolved } = await this.unified.resolve(after, tx);
    const result: CompositionResult = {
      status: changed ? 'APPLIED' : 'NO_CHANGE',
      intent: op.intent,
      mutationId: mutation.id,
      modules: [...resolved.modules].sort(),
      planCode: resolved.planCode,
      items: items.map(itemView),
    };
    await tx.commerceMutation.update({
      where: { id: mutation.id },
      data: { status: result.status, result: result as unknown as Prisma.InputJsonValue },
    });
    return result;
  }

  // ------------------------------------------------------------------ Internals

  private async lock(tx: Tx, workspaceId: string): Promise<WorkspaceSubscription> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "workspace_subscriptions" WHERE "workspace_id" = ${workspaceId} FOR UPDATE`;
    if (!rows.length)
      throw new NotFoundException({
        code: 'SUBSCRIPTION_NOT_FOUND',
        message: 'This workspace has no subscription yet.',
      });
    return tx.workspaceSubscription.findUniqueOrThrow({ where: { id: rows[0].id } });
  }

  private async assertEligible(tx: Tx, sub: WorkspaceSubscription): Promise<void> {
    if (sub.entitlementEngine !== 'UNIFIED') {
      throw new ConflictException({
        code: 'ENTITLEMENT_ENGINE_LEGACY',
        message:
          'This workspace still uses the legacy billing engine. Validate and switch it first.',
      });
    }
    const ws = await tx.workspace.findUnique({
      where: { id: sub.workspaceId },
      select: { type: true },
    });
    if (!ws || ws.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WORKSPACE_INELIGIBLE',
        message: 'Personal workspaces have no paid business subscription.',
      });
    }
  }

  private async event(
    tx: Tx,
    sub: WorkspaceSubscription,
    e: { sourceType: string; sourceRef: string; action: string; before?: unknown; after?: unknown },
    by: ChangeSource,
    mutationId: string | null,
    correlationId?: string | null,
  ) {
    await tx.entitlementGrantEvent.create({
      data: {
        workspaceId: sub.workspaceId,
        mutationId,
        sourceType: e.sourceType,
        sourceRef: e.sourceRef,
        action: e.action,
        before: (e.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (e.after ?? undefined) as Prisma.InputJsonValue | undefined,
        actorId: by.actorId ?? null,
        origin: by.source,
        reason: by.reason ?? null,
        correlationId: correlationId ?? null,
      },
    });
  }

  private async moduleOf(tx: Tx, code: string) {
    const m = await tx.billingModule.findUnique({ where: { code } });
    if (!m)
      throw new NotFoundException({
        code: 'MODULE_NOT_FOUND',
        message: `Module ${code} does not exist.`,
      });
    return m;
  }

  private async item(tx: Tx, sub: WorkspaceSubscription, code: string) {
    return tx.subscriptionItem.findUnique({
      where: { subscriptionId_moduleCode: { subscriptionId: sub.id, moduleCode: code } },
    });
  }

  private async releaseSeats(tx: Tx, workspaceId: string, code: string, keep = 0) {
    const rows = await tx.moduleSeatAssignment.findMany({
      where: { workspaceId, moduleCode: code },
      orderBy: { createdAt: 'asc' },
      select: { id: true, userId: true },
    });
    const drop = rows.slice(keep);
    if (drop.length)
      await tx.moduleSeatAssignment.deleteMany({ where: { id: { in: drop.map((r) => r.id) } } });
    return drop.map((r) => r.userId);
  }

  /** Applies one intent. Returns whether anything changed. */
  private async execute(
    tx: Tx,
    sub: WorkspaceSubscription,
    op: CompositionOp,
    ctx: CompositionContext,
    mutationId: string,
  ): Promise<boolean> {
    const now = new Date();
    const ev = (e: Parameters<SubscriptionCompositionService['event']>[2]) =>
      this.event(tx, sub, e, ctx.by, mutationId, ctx.correlationId);
    switch (op.intent) {
      case 'ADD_MODULE': {
        if (!Number.isInteger(op.seats) || op.seats < 1)
          throw new BadRequestException({
            code: 'INVALID_SEATS',
            message: 'Give at least one seat.',
          });
        const mod = await this.moduleOf(tx, op.moduleCode);
        const cur = await this.item(tx, sub, op.moduleCode);
        const source = op.source || 'PAID_ADDON';
        const anchor = op.anchor || 'SUBSCRIPTION';
        if (cur && LIVE.includes(cur.status)) {
          const upgrade = !PAID_SOURCES.includes(cur.source);
          const data: Prisma.SubscriptionItemUpdateInput = {
            seats: Math.max(cur.seats, op.seats),
            // Buying a module again is an explicit wish to keep it
            status: 'ACTIVE',
            removalAt: null,
          };
          if (upgrade) {
            Object.assign(data, {
              source,
              anchor,
              startsAt: op.startsAt ?? now,
              endsAt: anchor === 'OWN' ? (op.endsAt ?? null) : null,
              grantedBy: null,
              grantReason: null,
              bundleCode: op.bundleCode ?? null,
            });
            if (op.terms) data.terms = JSON.stringify(op.terms);
          } else if (cur.anchor === 'OWN' && op.endsAt && cur.endsAt && op.endsAt > cur.endsAt) {
            data.endsAt = op.endsAt;
          }
          const next = await tx.subscriptionItem.update({ where: { id: cur.id }, data });
          await ev({
            sourceType: next.source,
            sourceRef: op.moduleCode,
            action: upgrade ? 'SOURCE_CHANGED' : 'SEATS_CHANGED',
            before: itemView(cur),
            after: itemView(next),
          });
          await this.modular.seatOwner(tx, sub.workspaceId, [op.moduleCode]);
          return JSON.stringify(itemView(cur)) !== JSON.stringify(itemView(next));
        }
        const fields = {
          status: 'ACTIVE',
          seats: op.seats,
          pendingSeats: null,
          removedAt: null,
          removalAt: null,
          source,
          anchor,
          startsAt: op.startsAt ?? now,
          endsAt: anchor === 'OWN' ? (op.endsAt ?? null) : null,
          bundleCode: op.bundleCode ?? null,
          grantedBy: null,
          grantReason: null,
          moduleName: mod.name,
          terms: JSON.stringify(op.terms || this.modular.moduleTerms(mod)),
          customTerms: null,
        };
        const next = cur
          ? await tx.subscriptionItem.update({
              where: { id: cur.id },
              data: { ...fields, addedAt: now },
            })
          : await tx.subscriptionItem.create({
              data: {
                ...fields,
                subscriptionId: sub.id,
                workspaceId: sub.workspaceId,
                moduleId: mod.id,
                moduleCode: mod.code,
              },
            });
        await ev({
          sourceType: source,
          sourceRef: op.moduleCode,
          action: 'ADDED',
          before: cur ? itemView(cur) : null,
          after: itemView(next),
        });
        await this.modular.seatOwner(tx, sub.workspaceId, [op.moduleCode]);
        return true;
      }

      case 'INCREASE_SEATS': {
        const cur = await this.item(tx, sub, op.moduleCode);
        if (!cur || !LIVE.includes(cur.status))
          throw new BadRequestException({
            code: 'MODULE_NOT_SUBSCRIBED',
            message: 'This workspace does not have that module.',
          });
        if (!Number.isInteger(op.seats) || op.seats <= cur.seats) {
          throw new BadRequestException({
            code: 'SEATS_CANNOT_DECREASE',
            message: 'Seats only grow here; fewer seats apply from the next renewal.',
          });
        }
        const next = await tx.subscriptionItem.update({
          where: { id: cur.id },
          data: { seats: op.seats },
        });
        await ev({
          sourceType: cur.source,
          sourceRef: op.moduleCode,
          action: 'SEATS_CHANGED',
          before: itemView(cur),
          after: itemView(next),
        });
        return true;
      }

      case 'ASSIGN_BASE_PLAN':
      case 'CHANGE_BASE_PLAN': {
        const hasBase = Boolean(sub.basePlanTerms);
        if (op.intent === 'ASSIGN_BASE_PLAN' && hasBase)
          throw new ConflictException({
            code: 'BASE_PLAN_EXISTS',
            message: 'This workspace already has a base plan; change it instead.',
          });
        if (op.intent === 'CHANGE_BASE_PLAN' && !hasBase)
          throw new ConflictException({
            code: 'NO_BASE_PLAN',
            message: 'This workspace has no base plan to change.',
          });
        const plan = await this.subscriptions.plan({ code: op.planCode }, tx);
        if (!isGrantable(plan))
          throw new BadRequestException({
            code: 'PLAN_ARCHIVED',
            message: 'That plan is archived.',
          });
        await this.writeBasePlan(tx, sub, plan, op, ctx.by);
        await ev({
          sourceType: 'BASE_PLAN',
          sourceRef: plan.code,
          action: op.intent === 'ASSIGN_BASE_PLAN' ? 'PLAN_ASSIGNED' : 'PLAN_CHANGED',
          before: { planCode: sub.planCode, base: hasBase },
          after: { planCode: plan.code, revision: plan.revision, status: op.status },
        });
        return true;
      }

      case 'GRANT_MODULE': {
        if (!ctx.by.reason?.trim())
          throw new BadRequestException({
            code: 'REASON_REQUIRED',
            message: 'Give a reason for the grant.',
          });
        if (!Number.isInteger(op.seats) || op.seats < 1)
          throw new BadRequestException({
            code: 'INVALID_SEATS',
            message: 'Give at least one seat.',
          });
        if (op.endsAt && op.endsAt <= now)
          throw new BadRequestException({
            code: 'INVALID_DATE',
            message: 'Choose an end date in the future.',
          });
        const mod = await this.moduleOf(tx, op.moduleCode);
        if (!isGrantable(mod))
          throw new BadRequestException({
            code: 'MODULE_ARCHIVED',
            message: 'That module is archived.',
          });
        const cur = await this.item(tx, sub, op.moduleCode);
        if (cur && LIVE.includes(cur.status) && PAID_SOURCES.includes(cur.source)) {
          // Already paid for: a grant never downgrades or replaces a paid source
          await ev({
            sourceType: 'COMPLIMENTARY_GRANT',
            sourceRef: op.moduleCode,
            action: 'NO_CHANGE_PAID_SOURCE',
            before: itemView(cur),
            after: itemView(cur),
          });
          return false;
        }
        if (cur && LIVE.includes(cur.status)) {
          const endsAt =
            op.endsAt === null || cur.endsAt === null
              ? null
              : op.endsAt && op.endsAt > (cur.endsAt as Date)
                ? op.endsAt
                : cur.endsAt;
          const next = await tx.subscriptionItem.update({
            where: { id: cur.id },
            data: {
              seats: Math.max(cur.seats, op.seats),
              endsAt,
              anchor: 'OWN',
              status: 'ACTIVE',
              removalAt: null,
              source: 'COMPLIMENTARY_GRANT',
              grantedBy: ctx.by.actorId ?? null,
              grantReason: ctx.by.reason,
            },
          });
          await ev({
            sourceType: 'COMPLIMENTARY_GRANT',
            sourceRef: op.moduleCode,
            action: 'SOURCE_CHANGED',
            before: itemView(cur),
            after: itemView(next),
          });
          await this.modular.seatOwner(tx, sub.workspaceId, [op.moduleCode]);
          return true;
        }
        const fields = {
          status: 'ACTIVE',
          seats: op.seats,
          pendingSeats: null,
          removedAt: null,
          removalAt: null,
          source: 'COMPLIMENTARY_GRANT',
          anchor: 'OWN',
          startsAt: now,
          endsAt: op.endsAt ?? null,
          grantedBy: ctx.by.actorId ?? null,
          grantReason: ctx.by.reason,
          bundleCode: null,
          moduleName: mod.name,
          terms: JSON.stringify(this.modular.moduleTerms(mod)),
          customTerms: null,
        };
        const next = cur
          ? await tx.subscriptionItem.update({
              where: { id: cur.id },
              data: { ...fields, addedAt: now },
            })
          : await tx.subscriptionItem.create({
              data: {
                ...fields,
                subscriptionId: sub.id,
                workspaceId: sub.workspaceId,
                moduleId: mod.id,
                moduleCode: mod.code,
              },
            });
        await ev({
          sourceType: 'COMPLIMENTARY_GRANT',
          sourceRef: op.moduleCode,
          action: 'ADDED',
          before: cur ? itemView(cur) : null,
          after: itemView(next),
        });
        await this.modular.seatOwner(tx, sub.workspaceId, [op.moduleCode]);
        return true;
      }

      case 'SCHEDULE_MODULE_REMOVAL': {
        const cur = await this.item(tx, sub, op.moduleCode);
        if (!cur || cur.status !== 'ACTIVE')
          throw new BadRequestException({
            code: 'MODULE_NOT_ACTIVE',
            message: 'That module is not active here.',
          });
        const effective =
          op.effectiveAt !== undefined
            ? op.effectiveAt
            : cur.anchor === 'SUBSCRIPTION'
              ? sub.currentPeriodEnd
              : cur.endsAt;
        if (!effective || effective <= now) {
          const released = await this.releaseSeats(tx, sub.workspaceId, op.moduleCode);
          const next = await tx.subscriptionItem.update({
            where: { id: cur.id },
            data: { status: 'REMOVED', removedAt: now, removalAt: now, pendingSeats: null },
          });
          await ev({
            sourceType: cur.source,
            sourceRef: op.moduleCode,
            action: 'REMOVED',
            before: { ...itemView(cur), seatHolders: released },
            after: itemView(next),
          });
          return true;
        }
        const next = await tx.subscriptionItem.update({
          where: { id: cur.id },
          data: { status: 'SCHEDULED_REMOVAL', removalAt: effective },
        });
        await ev({
          sourceType: cur.source,
          sourceRef: op.moduleCode,
          action: 'REMOVAL_SCHEDULED',
          before: itemView(cur),
          after: { ...itemView(next), removalAt: effective.toISOString() },
        });
        return true;
      }

      case 'CANCEL_SCHEDULED_REMOVAL': {
        const cur = await this.item(tx, sub, op.moduleCode);
        if (!cur || cur.status !== 'SCHEDULED_REMOVAL')
          throw new ConflictException({
            code: 'NOT_SCHEDULED_FOR_REMOVAL',
            message: 'That module is not scheduled for removal.',
          });
        const next = await tx.subscriptionItem.update({
          where: { id: cur.id },
          data: { status: 'ACTIVE', removalAt: null },
        });
        await ev({
          sourceType: cur.source,
          sourceRef: op.moduleCode,
          action: 'REMOVAL_CANCELLED',
          before: itemView(cur),
          after: itemView(next),
        });
        return true;
      }

      case 'RENEW_ENTITLEMENT': {
        const items = await tx.subscriptionItem.findMany({
          where: { subscriptionId: sub.id, status: { in: LIVE } },
        });
        const start = op.periodStart || now;
        let changed = false;
        for (const i of items) {
          // An explicit, earlier scheduled removal takes effect at the renewal it was scheduled for
          const due =
            i.status === 'SCHEDULED_REMOVAL' &&
            (!i.removalAt || i.removalAt <= start) &&
            (i.anchor === 'SUBSCRIPTION' || (op.moduleCodes || []).includes(i.moduleCode));
          if (due) {
            const released = await this.releaseSeats(tx, sub.workspaceId, i.moduleCode);
            const next = await tx.subscriptionItem.update({
              where: { id: i.id },
              data: { status: 'REMOVED', removedAt: now, pendingSeats: null },
            });
            await ev({
              sourceType: i.source,
              sourceRef: i.moduleCode,
              action: 'REMOVED',
              before: { ...itemView(i), seatHolders: released },
              after: itemView(next),
            });
            changed = true;
            continue;
          }
          const seats = op.seats?.[i.moduleCode] ?? i.pendingSeats ?? i.seats;
          const renewOwn =
            i.anchor === 'OWN' && (op.moduleCodes || []).includes(i.moduleCode) && op.periodEnd;
          if (seats !== i.seats || i.pendingSeats !== null || renewOwn) {
            if (seats < i.seats) await this.releaseSeats(tx, sub.workspaceId, i.moduleCode, seats);
            const next = await tx.subscriptionItem.update({
              where: { id: i.id },
              data: { seats, pendingSeats: null, ...(renewOwn ? { endsAt: op.periodEnd } : {}) },
            });
            await ev({
              sourceType: i.source,
              sourceRef: i.moduleCode,
              action: 'RENEWED',
              before: itemView(i),
              after: itemView(next),
            });
            changed = true;
          }
        }
        if (op.periodEnd && op.cycle && !op.moduleCodes?.length) {
          await this.subscriptions.change(
            sub,
            'RENEWED',
            {
              status: 'ACTIVE',
              billingCycle: op.cycle,
              currentPeriodStart: start,
              currentPeriodEnd: op.periodEnd,
              graceEndsAt: null,
              cancelAtPeriodEnd: false,
              cancelledAt: null,
              pendingChange: null,
            },
            ctx.by,
            tx,
          );
          await ev({
            sourceType: sub.basePlanTerms ? 'BASE_PLAN' : 'PAID_ADDON',
            sourceRef: sub.planCode,
            action: 'RENEWED',
            before: { periodEnd: sub.currentPeriodEnd },
            after: { periodEnd: op.periodEnd },
          });
          changed = true;
        }
        return changed;
      }
    }
  }

  /** Writes the base plan source. Module items are never touched by a plan change. */
  private async writeBasePlan(
    tx: Tx,
    sub: WorkspaceSubscription,
    plan: PlanWithEntitlements,
    op: Extract<CompositionOp, { intent: 'ASSIGN_BASE_PLAN' | 'CHANGE_BASE_PLAN' }>,
    by: ChangeSource,
  ): Promise<WorkspaceSubscription> {
    const start = op.periodStart || new Date();
    const fresh = await tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
    return this.subscriptions.change(
      fresh,
      op.intent === 'ASSIGN_BASE_PLAN' ? 'BASE_PLAN_ASSIGNED' : 'BASE_PLAN_CHANGED',
      {
        basePlanTerms: JSON.stringify(this.subscriptions.terms(plan)),
        planId: plan.id,
        planRevision: plan.revision,
        seats: Math.max(0, op.extraSeats ?? 0),
        billingCycle: op.cycle,
        status: op.status,
        currentPeriodStart: start,
        currentPeriodEnd:
          op.periodEnd !== undefined ? op.periodEnd : addMonths(start, CYCLE_MONTHS[op.cycle]),
        trialEndsAt: op.trialEndsAt ?? null,
        ...(op.trialEndsAt ? { trialUsedAt: new Date() } : {}),
        graceEndsAt: null,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
        pendingChange: null,
        complimentaryReason: op.complimentaryReason ?? null,
      },
      by,
      tx,
    );
  }

  /** Mirrors the composed terms into the legacy columns, with optional extra lifecycle fields. */
  private async mirror(
    tx: Tx,
    subscriptionId: string,
    type: string,
    data: Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput,
    by: ChangeSource,
  ): Promise<WorkspaceSubscription> {
    const fresh = await tx.workspaceSubscription.findUniqueOrThrow({
      where: { id: subscriptionId },
    });
    const projected = {
      ...fresh,
      ...(data as Partial<WorkspaceSubscription>),
    } as WorkspaceSubscription;
    const { resolved, base } = await this.unified.resolve(projected, tx);
    const terms = mirrorTerms(resolved, base, fresh.walletCurrency);
    const live = await tx.subscriptionItem.count({
      where: { subscriptionId, status: { in: LIVE } },
    });
    return this.subscriptions.change(
      fresh,
      type,
      {
        planCode: terms.planCode,
        planName: terms.planName,
        memberLimit: resolved.limits.seats ?? UNLIMITED,
        storageLimitMb: resolved.limits.storage_mb ?? UNLIMITED,
        features: JSON.stringify(terms.modules),
        terms: JSON.stringify(terms),
        billingMode: live > 0 ? 'MODULAR' : 'PLAN',
        ...(base ? {} : { planId: null }),
        ...data,
      },
      by,
      tx,
    );
  }

  // ------------------------------------------------------------------ Legacy write paths (UNIFIED engine only)

  /** SubscriptionsService.applyPlan on a UNIFIED workspace: sets the base plan and keeps every module. */
  private async applyPlanFromLegacy(
    sub: WorkspaceSubscription,
    plan: PlanWithEntitlements,
    opts: Parameters<SubscriptionsService['applyPlan']>[2],
    by: ChangeSource,
    tx: Tx,
  ): Promise<WorkspaceSubscription> {
    const ctx: CompositionContext = {
      workspaceId: sub.workspaceId,
      idempotencyKey: `plan:${sub.id}:v${sub.version}:${plan.code}:${opts.type}`,
      by,
    };
    const r = await this.applyInTx(tx, ctx, {
      intent: sub.basePlanTerms ? 'CHANGE_BASE_PLAN' : 'ASSIGN_BASE_PLAN',
      planCode: plan.code,
      cycle: opts.cycle,
      status: opts.status,
      extraSeats: opts.seats,
      periodStart: opts.periodStart,
      periodEnd: opts.periodEnd,
      trialEndsAt: opts.trialEndsAt ?? null,
      complimentaryReason: opts.complimentaryReason ?? null,
    });
    void r;
    return tx.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
  }

  /**
   * A verified modular payment on a UNIFIED workspace. NEW and CHANGE add what was bought; nothing else is
   * removed. With a base plan, paid modules carry their own paid window (anchor OWN) and the plan's period is left
   * alone; without one they follow the subscription period exactly as before. RENEW removes only modules that
   * were explicitly scheduled for removal.
   */
  private async applyModularPayment(
    tx: Tx,
    p: Payment,
    intent: ModularIntent,
    sub: WorkspaceSubscription,
    by: ChangeSource,
  ): Promise<void> {
    const hasBase = Boolean(sub.basePlanTerms);
    const ctx = (suffix: string): CompositionContext => ({
      workspaceId: sub.workspaceId,
      idempotencyKey: `payment:${p.id}:${suffix}`,
      by,
      correlationId: p.id,
    });
    if (intent.mode === 'RENEW') {
      const start =
        sub.currentPeriodEnd && sub.currentPeriodEnd > new Date()
          ? sub.currentPeriodEnd
          : new Date();
      const end = addCycle(start, intent.cycle);
      const ownCodes = hasBase ? intent.items.map((i) => i.code) : [];
      await this.applyInTx(tx, ctx('renew'), {
        intent: 'RENEW_ENTITLEMENT',
        ...(hasBase
          ? { moduleCodes: ownCodes, periodEnd: end }
          : { cycle: intent.cycle, periodStart: start, periodEnd: end }),
        seats: Object.fromEntries(intent.items.map((i) => [i.code, i.seats])),
      });
      return;
    }
    const periodEnd = new Date(intent.periodEnd);
    for (const i of intent.items) {
      await this.applyInTx(tx, ctx(`add:${i.code}`), {
        intent: 'ADD_MODULE',
        moduleCode: i.code,
        seats: i.seats,
        terms: i.terms,
        source: intent.bundleCode ? 'BUNDLE' : 'PAID_ADDON',
        bundleCode: intent.bundleCode ?? null,
        anchor: hasBase ? 'OWN' : 'SUBSCRIPTION',
        endsAt: hasBase ? periodEnd : null,
      });
    }
    if (!hasBase && intent.mode === 'NEW') {
      const now = new Date();
      const keepComplimentary = p.amountMinor === 0 && sub.status === 'COMPLIMENTARY';
      await this.mirror(
        tx,
        sub.id,
        sub.status === 'TRIAL' ? 'TRIAL_CONVERTED' : 'MODULES_PURCHASED',
        {
          status: keepComplimentary ? 'COMPLIMENTARY' : 'ACTIVE',
          billingCycle: intent.cycle,
          currentPeriodStart: now,
          currentPeriodEnd: addCycle(now, intent.cycle),
          trialEndsAt: null,
          graceEndsAt: null,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          pendingChange: null,
          ...(keepComplimentary ? {} : { complimentaryReason: null }),
        },
        by,
      );
    } else if (!hasBase && sub.status === 'COMPLIMENTARY' && p.amountMinor > 0) {
      await this.mirror(
        tx,
        sub.id,
        'MODULES_CHANGED',
        { status: 'ACTIVE', complimentaryReason: null },
        by,
      );
    }
  }

  /**
   * ModularSubscriptionService.sync on a UNIFIED workspace (trials, admin seat changes, complimentary grants):
   * mirrors the composed terms and never drops the base plan. A whole-subscription status change is refused while
   * a base plan exists, because it would rewrite the plan's paid state; use GRANT_MODULE for complimentary modules.
   */
  private async mirrorFromLegacy(
    tx: Tx,
    sub: WorkspaceSubscription,
    type: string,
    data: Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput,
    by: ChangeSource,
  ): Promise<WorkspaceSubscription> {
    if (sub.basePlanTerms && data.status !== undefined && data.status !== sub.status) {
      throw new ConflictException({
        code: 'COMPOSED_SUBSCRIPTION',
        message:
          'This workspace has a base plan; add or grant modules individually instead of changing the whole subscription.',
      });
    }
    if (data.status === 'TRIAL') {
      // A module trial (only possible without a running paid subscription): its items are trial sources
      await tx.subscriptionItem.updateMany({
        where: { subscriptionId: sub.id, status: { in: LIVE }, source: 'PAID_ADDON' },
        data: { source: 'TRIAL' },
      });
    }
    const safe = { ...data } as Record<string, unknown>;
    delete safe.planId;
    delete safe.billingMode;
    return this.mirror(
      tx,
      sub.id,
      type,
      safe as Prisma.WorkspaceSubscriptionUncheckedUpdateManyInput,
      by,
    );
  }
}
