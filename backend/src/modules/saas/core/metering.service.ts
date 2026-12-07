import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { deterministicUuid } from '../../events/deterministic-id';
import { OutboxService } from '../../events/services/outbox.service';
import { CATALOG_BY_KEY, currentPeriod } from './catalog';
import { EntitlementsService } from './entitlements.service';
import { PlatformSettingsService } from './platform-settings.service';
import { WalletsService } from './wallets.service';

/** Counts metered usage exactly once per reference, raises alerts, and applies configured charges. */
@Injectable()
export class MeteringService {
  private readonly logger = new Logger(MeteringService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly wallets: WalletsService,
    private readonly settings: PlatformSettingsService,
    @Optional()
    @Inject(forwardRef(() => NotificationEngineService))
    private readonly notificationEngine?: NotificationEngineService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /** Why a metered action may not run now, or null. */
  async blockedReason(workspaceId: string, metric: string, quantity = 1): Promise<string | null> {
    const { limit, used } = await this.entitlements.remaining(workspaceId, metric);
    if (limit !== null && used + quantity > limit) return 'PLAN_LIMIT_REACHED';
    const rate = await this.prisma.usageRate.findUnique({ where: { metric } });
    if (rate?.isActive && rate.restrictWhenEmpty && rate.amountMinor > 0) {
      const cost = Math.ceil((quantity * rate.amountMinor) / rate.unitSize);
      if ((await this.wallets.available(workspaceId)) < cost) return 'INSUFFICIENT_CREDITS';
    }
    return null;
  }

  /** Records usage that happened. Never throws: the work is already done. */
  async record(workspaceId: string, metric: string, reference: string, quantity = 1): Promise<void> {
    try {
      const value = await this.prisma.$transaction(async (tx) => {
        await tx.usageRecord.create({ data: { workspaceId, metric, quantity, reference } });
        const c = await tx.usageCounter.upsert({
          where: {
            workspaceId_metric_period: { workspaceId, metric, period: currentPeriod() },
          },
          create: { workspaceId, metric, period: currentPeriod(), value: quantity },
          update: { value: { increment: quantity } },
        });
        return c.value;
      });
      await this.alert(workspaceId, metric, value);
      const rate = await this.prisma.usageRate.findUnique({ where: { metric } });
      if (rate?.isActive && rate.amountMinor > 0) {
        const cost = Math.ceil((quantity * rate.amountMinor) / rate.unitSize);
        const r = await this.wallets.charge(workspaceId, cost, `${metric} usage`, `usage:${reference}`);
        if (r === 'INSUFFICIENT') {
          this.logger.warn(`Usage ${reference} in ${workspaceId} was not covered by the wallet`);
        }
        await this.lowBalance(workspaceId);
      }
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') return; // Already counted
      this.logger.warn(`Usage ${metric} not recorded: ${(err as Error).message}`);
    }
  }

  private async alert(workspaceId: string, metric: string, used: number): Promise<void> {
    const e = await this.entitlements.forWorkspace(workspaceId);
    const limit = e?.limits[metric];
    if (!limit) return;
    const pct = Math.floor((used / limit) * 100);
    const reached = (await this.settings.get('saas.usageAlertPercents')).filter((p) => pct >= p);
    const level = Math.max(0, ...reached);
    if (!level) return;
    // Only the caller that raises the stored level sends the alert
    const r = await this.prisma.usageCounter.updateMany({
      where: { workspaceId, metric, period: currentPeriod(), alertedPct: { lt: level } },
      data: { alertedPct: level },
    });
    if (r.count) {
      const name = CATALOG_BY_KEY.get(metric)?.name || metric;
      await this.notifyOwner(
        workspaceId,
        'USAGE_ALERT',
        level >= 100 ? `${name}: limit reached` : `${name}: ${level}% used`,
        `${used} of ${limit} used this month. Review your plan in Billing & Subscription.`,
        `usage:${workspaceId}:${metric}:${currentPeriod()}:${level}`,
      );
    }
  }

  private async lowBalance(workspaceId: string): Promise<void> {
    for (const w of await this.wallets.list(workspaceId)) {
      if (w.alertMinor === null || w.balanceMinor > w.alertMinor || w.alertedAt) continue;
      const r = await this.prisma.wallet.updateMany({
        where: { id: w.id, alertedAt: null },
        data: { alertedAt: new Date() },
      });
      if (r.count) {
        await this.notifyOwner(
          workspaceId,
          'LOW_BALANCE',
          'Credits are running low',
          `Your ${w.kind.toLowerCase()} balance is below its alert level.`,
          `low:${w.id}:${Date.now()}`,
        );
      }
    }
  }

  /**
   * The authoritative billing alert event for automations (Part 5). Its id comes from the alert's deduplication key,
   * so a replayed alert is one event. It is a signal only: it carries no amounts and grants no spending authority.
   */
  private async recordBillingAlert(
    workspaceId: string,
    type: string,
    title: string,
    dedupe: string,
    extraVars?: { planName?: string; endsAtIso?: string },
  ): Promise<void> {
    if (!this.outbox || !['LOW_BALANCE', 'USAGE_ALERT', 'SUBSCRIPTION_ENDING'].includes(type))
      return;
    await this.outbox
      .recordEvent({
        eventId: deterministicUuid(`billing.alert:${dedupe}`),
        eventType: 'billing.alert',
        workspaceId,
        actorId: null,
        resourceType: 'workspace',
        resourceId: workspaceId,
        data: {
          _producer: 'saas.metering',
          alertType: type,
          title,
          ...(extraVars?.planName ? { planName: extraVars.planName } : {}),
          ...(extraVars?.endsAtIso ? { endsAtIso: extraVars.endsAtIso } : {}),
          ...(type === 'SUBSCRIPTION_ENDING' ? { isTrial: /trial/i.test(title) } : {}),
        },
      })
      .catch((err) =>
        this.logger.warn(`Billing alert event not recorded: ${(err as Error).message}`),
      );
  }

  async notifyOwner(
    workspaceId: string,
    type: string,
    title: string,
    body: string,
    dedupe: string,
    extraVars?: { planName?: string; expiryDate?: string; endsAtIso?: string },
  ): Promise<void> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId, deletedAt: null },
      select: { ownerId: true, name: true },
    });
    if (!ws) return;
    await this.recordBillingAlert(workspaceId, type, title, dedupe, extraVars);

    if (this.notificationEngine) {
      const eventKey =
        type === 'SUBSCRIPTION_ENDING'
          ? 'subscription.expiring'
          : type === 'PAYMENT_RECEIVED'
          ? 'billing.payment_confirmed'
          : title.includes('limit reached')
          ? 'usage.quota_exceeded'
          : 'usage.limit_approaching';
      try {
        await this.notificationEngine.dispatch({
          eventKey,
          workspaceId,
          targetUserId: ws.ownerId,
          recipientUserIds: [ws.ownerId],
          resourceType: 'WORKSPACE',
          resourceId: workspaceId,
          occurrenceKey: dedupe,
          priority: 'HIGH',
          suppressSelf: false,
          bypassQuietHours: type === 'SUBSCRIPTION_ENDING',
          variables: {
            workspace_name: ws.name,
            plan_name: extraVars?.planName || 'Subscription',
            expiry_date: extraVars?.expiryDate || '',
            action_url: '/billing',
            alert_title: title,
            alert_body: body,
          },
          metadata: {
            legacyType: type,
            expiryDate: extraVars?.expiryDate || null,
            expectedEndsAt: extraVars?.endsAtIso || null,
          },
        });
      } catch (err) {
        this.logger.warn(
          `Billing notification (${type}) dispatch failed for workspace ${workspaceId}: ${(err as Error).message}`,
        );
      }
      return;
    }

    try {
      await this.prisma.notification.create({
        data: {
          recipientUserId: ws.ownerId,
          workspaceId,
          type,
          category: 'BILLING',
          resourceType: 'workspace',
          resourceId: workspaceId,
          title,
          body,
          deduplicationKey: dedupe,
        },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code !== 'P2002') {
        this.logger.warn(
          `Billing notification (${type}) persistence failed for workspace ${workspaceId}: ${(err as Error).message}`,
        );
      }
    }
  }

  /**
   * Billing events for the workspace owner and billing contacts, through the central notification
   * engine (in-app, email and WhatsApp per the event's channel settings). Never throws.
   */
  async notifyBilling(
    workspaceId: string,
    eventKey: string,
    variables: Record<string, string>,
    dedupe: string,
    fallback: { title: string; body: string },
  ): Promise<void> {
    const ws = await this.prisma.workspace
      .findUnique({ where: { id: workspaceId, deletedAt: null }, select: { ownerId: true, name: true } })
      .catch(() => null);
    if (!ws) return;
    const vars = { workspace_name: ws.name, action_url: '/billing', ...variables };
    if (this.notificationEngine) {
      try {
        await this.notificationEngine.dispatch({
          eventKey,
          workspaceId,
          targetUserId: ws.ownerId,
          recipientUserIds: [ws.ownerId],
          resourceType: 'WORKSPACE',
          resourceId: workspaceId,
          occurrenceKey: dedupe,
          priority: 'HIGH',
          suppressSelf: false,
          bypassQuietHours: false,
          variables: vars,
          metadata: { legacyType: eventKey },
        });
        return;
      } catch (err) {
        this.logger.warn(`Billing notification (${eventKey}) dispatch failed for workspace ${workspaceId}: ${(err as Error).message}`);
      }
    }
    try {
      await this.prisma.notification.create({
        data: {
          recipientUserId: ws.ownerId,
          workspaceId,
          type: eventKey,
          category: 'BILLING',
          resourceType: 'workspace',
          resourceId: workspaceId,
          title: fallback.title,
          body: fallback.body,
          deduplicationKey: dedupe,
        },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code !== 'P2002') {
        this.logger.warn(`Billing notification (${eventKey}) persistence failed: ${(err as Error).message}`);
      }
    }
  }
}
