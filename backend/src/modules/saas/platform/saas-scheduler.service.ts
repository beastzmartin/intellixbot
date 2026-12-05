import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { MeteringService } from '../core/metering.service';
import { ModularBillingService } from '../modular/modular-billing.service';
import { ModularSubscriptionService } from '../modular/modular-subscription.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { AnnouncementsService } from './announcements.service';
import { OperationsService } from './operations.service';

/** Date-driven SaaS work. A database lease keeps several instances from doing it at once. */
@Injectable()
export class SaasSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SaasSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly announcements: AnnouncementsService,
    private readonly operations: OperationsService,
    private readonly metering: MeteringService,
    private readonly modularBilling: ModularBillingService,
    private readonly modular: ModularSubscriptionService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    this.timer = setInterval(() => void this.run(), 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<void> {
    try {
      if (!(await this.lease())) return;
      await this.subscriptions.sweep();
      await this.remind();
      await this.billingJobs();
      await this.announcements.tick();
      if (new Date().getUTCMinutes() === 0) await this.operations.usageRetention();
    } catch (err) {
      this.logger.debug(`Scheduler skipped: ${(err as Error).message}`);
    }
  }

  /** Renewal invoices ahead of period ends, lapsing unpaid manual orders, and seats of people who left. */
  async billingJobs(now = new Date()): Promise<{ renewals: number; allowanceRenewals: number; expired: number; released: number }> {
    const out = { renewals: 0, allowanceRenewals: 0, expired: 0, released: 0 };
    for (const [k, job] of [
      ['renewals', () => this.modularBilling.issueRenewals(now)],
      ['allowanceRenewals', () => this.modularBilling.issueAllowanceRenewals(now)],
      ['expired', () => this.modularBilling.expireOrders(now)],
      ['released', () => this.modular.releaseInactive()],
    ] as const) {
      try {
        out[k] = await job();
      } catch (err) {
        this.logger.warn(`Billing job ${k} skipped: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Each reminder is sent once: its deduplication key names the period and the step. */
  async remind(now = new Date()): Promise<void> {
    for (const r of await this.subscriptions.endingSoon(now)) {
      const tz = normalizeTimeZone(r.timezone, 'UTC');
      const parts = getZonedParts(r.endsAt, tz);
      const date = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
      try {
        await this.metering.notifyOwner(
          r.workspaceId,
          'SUBSCRIPTION_ENDING',
          r.trial ? 'Your trial is ending' : 'Your plan needs renewal',
          `${r.trial ? 'The trial' : 'The paid period'} ends on ${date}. Renew or choose a plan in Billing & Subscription.`,
          `ending:${r.workspaceId}:${date}:${r.step}`,
          {
            planName: r.planName,
            expiryDate: date,
            endsAtIso: r.endsAt.toISOString(),
          },
        );
      } catch (err) {
        this.logger.warn(
          `Subscription reminder skipped for workspace ${r.workspaceId}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async lease(): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<Array<{ value: string }>>`
      INSERT INTO "system_settings" ("id","key","value","updated_at")
      VALUES (gen_random_uuid()::text, 'ops.schedulerLease', to_char(now(),'YYYY-MM-DD HH24:MI:SS'), now())
      ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = now()
      WHERE "system_settings"."updated_at" < now() - interval '50 seconds'
      RETURNING "value"`;
    return rows.length > 0;
  }
}
