import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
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

  async notifyOwner(
    workspaceId: string,
    type: string,
    title: string,
    body: string,
    dedupe: string,
  ): Promise<void> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });
    if (!ws) return;
    await this.prisma.notification
      .create({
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
      })
      .catch(() => undefined);
  }
}
