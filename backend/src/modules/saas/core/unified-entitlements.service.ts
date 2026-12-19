import { Injectable } from '@nestjs/common';
import { Prisma, SubscriptionItem, WorkspaceSubscription } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ItemAnchor, ItemSource } from '../commerce/commerce.constants';
import {
  BasePlanInput,
  ModuleSourceInput,
  ResolvedEntitlements,
  resolveEntitlements,
} from '../commerce/entitlement-resolver';
import { PlanTerms, parseJson } from './catalog';
import { PlatformSettingsService } from './platform-settings.service';
import { SubscriptionsService } from './subscriptions.service';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Reads the entitlement sources of one workspace and resolves them (DEC-491). Depends only on the database and
 * settings so the core entitlement engine can use it without a module cycle.
 */
@Injectable()
export class UnifiedEntitlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /** The base plan source: the agreed snapshot, or none. */
  base(sub: Pick<WorkspaceSubscription, 'basePlanTerms' | 'seats'>): BasePlanInput | null {
    const terms = parseJson<PlanTerms | null>(sub.basePlanTerms, null);
    return terms ? { terms, extraSeats: sub.seats } : null;
  }

  moduleSource(i: SubscriptionItem): ModuleSourceInput {
    const terms = parseJson<{ entitlementKeys?: string[] }>(i.terms, {});
    return {
      code: i.moduleCode,
      name: i.moduleName,
      status: i.status,
      source: i.source as ItemSource,
      anchor: i.anchor as ItemAnchor,
      startsAt: i.startsAt,
      endsAt: i.endsAt,
      seats: i.seats,
      entitlementKeys: terms.entitlementKeys || [],
    };
  }

  async resolve(
    sub: WorkspaceSubscription,
    db: Db = this.prisma,
    now = new Date(),
  ): Promise<{ resolved: ResolvedEntitlements; base: BasePlanInput | null }> {
    const [items, s] = await Promise.all([
      db.subscriptionItem.findMany({
        where: { subscriptionId: sub.id },
        orderBy: { addedAt: 'asc' },
      }),
      this.settings.all(),
    ]);
    const base = this.base(sub);
    const resolved = resolveEntitlements({
      base,
      modules: items.map((i) => this.moduleSource(i)),
      subscriptionStatus: this.subscriptions.effectiveStatus(sub, now),
      coreKeys: s['billing.modular.coreKeys'],
      trialExcludedKeys: s['billing.trial.excludedFeatures'],
      trialMemberLimit: s['billing.trial.memberLimit'],
      now,
    });
    return { resolved, base };
  }
}
