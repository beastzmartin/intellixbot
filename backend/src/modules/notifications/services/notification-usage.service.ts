import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { RedisService } from '../../../core/cache/redis.service';
import {
  BillingOwner,
  billingOwnerForDelivery,
} from '../constants/notification-provider-capabilities';

/** Statuses in which a provider took the message (or may have): the ones that can carry an external cost. */
export const HANDED_OVER_STATUSES = ['ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'UNKNOWN_OUTCOME'];

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: 'DAILY_LIMIT_EXCEEDED' | 'MONTHLY_LIMIT_EXCEEDED' | 'RATE_LIMIT_EXCEEDED';
  exhaustedAction?: 'BLOCK' | 'FALLBACK_IN_APP' | 'NOTIFY_ADMIN';
  dailyUsed: number;
  dailyLimit: number | null;
  monthlyUsed: number;
  monthlyLimit: number | null;
  warningTriggeredPct?: number;
  /** Counters were incremented for this send; release them with `releaseQuota` if nothing goes out. */
  reserved?: boolean;
  /** First refusal of this period: the one caller that should tell the admins (NOTIFY_ADMIN). */
  exhaustionAlertDue?: boolean;
}

@Injectable()
export class NotificationUsageService {
  private readonly logger = new Logger(NotificationUsageService.name);
  private readonly memoryRateBuckets = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private periodKeys(now = new Date()) {
    const iso = now.toISOString();
    return {
      dayKey: iso.slice(0, 10),
      monthKey: iso.slice(0, 7),
    };
  }

  /**
   * Sliding-window per-minute rate limit check across provider & workspace scopes.
   */
  async checkAndConsumeRateLimit(scopeKey: string, limitPerMinute: number): Promise<boolean> {
    if (!limitPerMinute || limitPerMinute <= 0) return true;

    const redisKey = `notif:rl:${scopeKey}:${Math.floor(Date.now() / 60_000)}`;
    if (this.redis) {
      try {
        if (typeof (this.redis as any).incrementWindow === 'function' && this.redis.isReady?.()) {
          const hit = await (this.redis as any).incrementWindow(redisKey, 90_000);
          if (hit) return hit.totalHits <= limitPerMinute;
        }
        if (this.redis.isReady?.()) {
          const client = this.redis.getClient();
          const current = await client.incr(redisKey);
          if (current === 1) await client.expire(redisKey, 90);
          return current <= limitPerMinute;
        }
      } catch {
        // Fall through to bounded in-memory sliding window when Redis is degraded
      }
    }

    const now = Date.now();
    const cutoff = now - 60_000;
    const prev = (this.memoryRateBuckets.get(scopeKey) || []).filter((ts) => ts > cutoff);
    if (prev.length >= limitPerMinute) {
      this.memoryRateBuckets.set(scopeKey, prev);
      return false;
    }
    prev.push(now);
    this.memoryRateBuckets.set(scopeKey, prev);
    if (this.memoryRateBuckets.size > 5000) this.memoryRateBuckets.clear();
    return true;
  }

  /**
   * Atomic quota check + reservation using PostgreSQL row locking / transaction.
   * Ensures concurrent delivery workers cannot race past daily or monthly workspace quotas.
   */
  async checkAndReserveQuota(params: {
    workspaceId?: string | null;
    channel: string;
    dailyLimit: number | null;
    monthlyLimit: number | null;
    warningThresholdPct?: number;
    exhaustedAction?: 'BLOCK' | 'FALLBACK_IN_APP' | 'NOTIFY_ADMIN';
    bypassQuota?: boolean;
    now?: Date;
  }): Promise<QuotaCheckResult> {
    if (params.channel === 'IN_APP' || params.bypassQuota || !params.workspaceId) {
      return {
        allowed: true,
        dailyUsed: 0,
        dailyLimit: params.dailyLimit,
        monthlyUsed: 0,
        monthlyLimit: params.monthlyLimit,
      };
    }

    const { dayKey, monthKey } = this.periodKeys(params.now);
    const scopeKey = params.workspaceId;
    const warningPct = params.warningThresholdPct ?? 80;
    const exhaustedAction = params.exhaustedAction || 'BLOCK';

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.notificationUsage.upsert({
          where: {
            scopeKey_periodType_periodKey_channel: {
              scopeKey,
              periodType: 'DAILY',
              periodKey: dayKey,
              channel: params.channel,
            },
          },
          create: {
            scopeKey,
            workspaceId: scopeKey,
            periodType: 'DAILY',
            periodKey: dayKey,
            channel: params.channel,
            limitValue: params.dailyLimit,
          },
          update: {
            ...(params.dailyLimit !== null ? { limitValue: params.dailyLimit } : {}),
          },
        });

        await tx.notificationUsage.upsert({
          where: {
            scopeKey_periodType_periodKey_channel: {
              scopeKey,
              periodType: 'MONTHLY',
              periodKey: monthKey,
              channel: params.channel,
            },
          },
          create: {
            scopeKey,
            workspaceId: scopeKey,
            periodType: 'MONTHLY',
            periodKey: monthKey,
            channel: params.channel,
            limitValue: params.monthlyLimit,
          },
          update: {
            ...(params.monthlyLimit !== null ? { limitValue: params.monthlyLimit } : {}),
          },
        });

        // Atomic conditional increments enforce limits strictly under parallel workers
        if (params.dailyLimit !== null) {
          const dayUpdated = await tx.$executeRaw`
            UPDATE notification_usage
            SET sent_count = sent_count + 1, updated_at = now()
            WHERE scope_key = ${scopeKey}
              AND period_type = 'DAILY'
              AND period_key = ${dayKey}
              AND channel = ${params.channel}
              AND sent_count < ${params.dailyLimit}
          `;
          if (dayUpdated === 0) {
            const curDay = await tx.notificationUsage.findUnique({
              where: {
                scopeKey_periodType_periodKey_channel: {
                  scopeKey,
                  periodType: 'DAILY',
                  periodKey: dayKey,
                  channel: params.channel,
                },
              },
            });
            const curMonth = await tx.notificationUsage.findUnique({
              where: {
                scopeKey_periodType_periodKey_channel: {
                  scopeKey,
                  periodType: 'MONTHLY',
                  periodKey: monthKey,
                  channel: params.channel,
                },
              },
            });
            const dueDay = curDay
              ? (await tx.notificationUsage.updateMany({ where: { id: curDay.id, alerted100At: null }, data: { alerted100At: new Date() } })).count === 1
              : false;
            return {
              allowed: false,
              exhaustionAlertDue: dueDay,
              reason: 'DAILY_LIMIT_EXCEEDED' as const,
              exhaustedAction,
              dailyUsed: curDay?.sentCount || params.dailyLimit,
              dailyLimit: params.dailyLimit,
              monthlyUsed: curMonth?.sentCount || 0,
              monthlyLimit: params.monthlyLimit,
            };
          }
        } else {
          await tx.notificationUsage.update({
            where: {
              scopeKey_periodType_periodKey_channel: {
                scopeKey,
                periodType: 'DAILY',
                periodKey: dayKey,
                channel: params.channel,
              },
            },
            data: { sentCount: { increment: 1 } },
          });
        }

        if (params.monthlyLimit !== null) {
          const monthUpdated = await tx.$executeRaw`
            UPDATE notification_usage
            SET sent_count = sent_count + 1, updated_at = now()
            WHERE scope_key = ${scopeKey}
              AND period_type = 'MONTHLY'
              AND period_key = ${monthKey}
              AND channel = ${params.channel}
              AND sent_count < ${params.monthlyLimit}
          `;
          if (monthUpdated === 0) {
            // Roll back the daily increment inside this transaction by throwing or explicitly decrementing
            await tx.notificationUsage.update({
              where: {
                scopeKey_periodType_periodKey_channel: {
                  scopeKey,
                  periodType: 'DAILY',
                  periodKey: dayKey,
                  channel: params.channel,
                },
              },
              data: { sentCount: { decrement: 1 } },
            });
            const curDay = await tx.notificationUsage.findUnique({
              where: {
                scopeKey_periodType_periodKey_channel: {
                  scopeKey,
                  periodType: 'DAILY',
                  periodKey: dayKey,
                  channel: params.channel,
                },
              },
            });
            const curMonth = await tx.notificationUsage.findUnique({
              where: {
                scopeKey_periodType_periodKey_channel: {
                  scopeKey,
                  periodType: 'MONTHLY',
                  periodKey: monthKey,
                  channel: params.channel,
                },
              },
            });
            const dueMonth = curMonth
              ? (await tx.notificationUsage.updateMany({ where: { id: curMonth.id, alerted100At: null }, data: { alerted100At: new Date() } })).count === 1
              : false;
            return {
              allowed: false,
              exhaustionAlertDue: dueMonth,
              reason: 'MONTHLY_LIMIT_EXCEEDED' as const,
              exhaustedAction,
              dailyUsed: curDay?.sentCount || 0,
              dailyLimit: params.dailyLimit,
              monthlyUsed: curMonth?.sentCount || params.monthlyLimit,
              monthlyLimit: params.monthlyLimit,
            };
          }
        } else {
          await tx.notificationUsage.update({
            where: {
              scopeKey_periodType_periodKey_channel: {
                scopeKey,
                periodType: 'MONTHLY',
                periodKey: monthKey,
                channel: params.channel,
              },
            },
            data: { sentCount: { increment: 1 } },
          });
        }

        const [dayRow, monthRow] = await Promise.all([
          tx.notificationUsage.findUnique({
            where: {
              scopeKey_periodType_periodKey_channel: {
                scopeKey,
                periodType: 'DAILY',
                periodKey: dayKey,
                channel: params.channel,
              },
            },
          }),
          tx.notificationUsage.findUnique({
            where: {
              scopeKey_periodType_periodKey_channel: {
                scopeKey,
                periodType: 'MONTHLY',
                periodKey: monthKey,
                channel: params.channel,
              },
            },
          }),
        ]);

        let warningTriggeredPct: number | undefined;
        if (params.monthlyLimit && monthRow) {
          const pct = Math.floor((monthRow.sentCount / params.monthlyLimit) * 100);
          if (pct >= warningPct && !monthRow.alerted80At) {
            await tx.notificationUsage.update({
              where: { id: monthRow.id },
              data: { alerted80At: new Date() },
            });
            warningTriggeredPct = pct;
          }
        }

        return {
          allowed: true,
          reserved: true,
          dailyUsed: dayRow?.sentCount || 0,
          dailyLimit: params.dailyLimit,
          monthlyUsed: monthRow?.sentCount || 0,
          monthlyLimit: params.monthlyLimit,
          warningTriggeredPct,
        };
      });
    } catch (err) {
      this.logger.warn(`Quota accounting skipped: ${(err as Error).message}`);
      return {
        allowed: true,
        dailyUsed: 0,
        dailyLimit: params.dailyLimit,
        monthlyUsed: 0,
        monthlyLimit: params.monthlyLimit,
      };
    }
  }

  /**
   * Gives back the quota one send reserved when nothing went out (billing refused it, the provider rejected it, or
   * it will be retried and reserve again). Never goes below zero. `reservedAt` picks the periods it was taken from.
   */
  async releaseQuota(workspaceId: string, channel: string, reservedAt: Date): Promise<void> {
    if (channel === 'IN_APP') return;
    const { dayKey, monthKey } = this.periodKeys(reservedAt);
    await this.prisma.$executeRaw`
      UPDATE notification_usage
      SET sent_count = GREATEST(0, sent_count - 1), updated_at = now()
      WHERE scope_key = ${workspaceId}
        AND channel = ${channel}
        AND ((period_type = 'DAILY' AND period_key = ${dayKey}) OR (period_type = 'MONTHLY' AND period_key = ${monthKey}))
    `;
  }

  async recordOutcomeCounter(
    workspaceId: string | null | undefined,
    channel: string,
    outcome: 'DELIVERED' | 'FAILED' | 'SUPPRESSED',
  ) {
    if (!workspaceId) return;
    const { dayKey, monthKey } = this.periodKeys();
    const incField =
      outcome === 'DELIVERED'
        ? { deliveredCount: { increment: 1 } }
        : outcome === 'FAILED'
          ? { failedCount: { increment: 1 } }
          : { suppressedCount: { increment: 1 } };

    for (const [periodType, periodKey] of [
      ['DAILY', dayKey],
      ['MONTHLY', monthKey],
    ] as const) {
      await this.prisma.notificationUsage
        .upsert({
          where: {
            scopeKey_periodType_periodKey_channel: {
              scopeKey: workspaceId,
              periodType,
              periodKey,
              channel,
            },
          },
          create: {
            scopeKey: workspaceId,
            workspaceId,
            periodType,
            periodKey,
            channel,
            deliveredCount: outcome === 'DELIVERED' ? 1 : 0,
            failedCount: outcome === 'FAILED' ? 1 : 0,
            suppressedCount: outcome === 'SUPPRESSED' ? 1 : 0,
          },
          update: incField,
        })
        .catch(() => null);
    }
  }

  /**
   * Messages handed to a provider this calendar month (UTC), split by who bears the external cost. Usage is
   * recorded only: no wallet is charged for notifications until a price policy is approved (Part 5A decision).
   * Customer-owned senders are paid by the customer to their own provider.
   */
  async getBillingOwnership(params: { workspaceId?: string; now?: Date } = {}) {
    const now = params.now ?? new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const groups = await this.prisma.notificationDelivery.groupBy({
      by: ['channel', 'providerKey', 'status'],
      where: {
        ...(params.workspaceId ? { workspaceId: params.workspaceId } : {}),
        createdAt: { gte: monthStart },
        status: { in: HANDED_OVER_STATUSES },
      },
      _count: { _all: true },
    });
    return {
      monthStart: monthStart.toISOString(),
      chargingPolicy: 'USAGE_RECORDED_ONLY' as const,
      rows: summarizeBillingOwnership(groups),
    };
  }

  async getWorkspaceUsageSummary(workspaceId: string) {
    const { dayKey, monthKey } = this.periodKeys();
    const [daily, monthly, channelConfigs] = await Promise.all([
      this.prisma.notificationUsage.findMany({
        where: { workspaceId, periodType: 'DAILY', periodKey: dayKey },
      }),
      this.prisma.notificationUsage.findMany({
        where: { workspaceId, periodType: 'MONTHLY', periodKey: monthKey },
      }),
      this.prisma.notificationChannelConfig.findMany({
        where: { scopeKey: { in: ['PLATFORM', workspaceId] } },
      }),
    ]);

    const channels = ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'];
    return {
      dayKey,
      monthKey,
      channels: channels.map((channel) => {
        const d = daily.find((x) => x.channel === channel);
        const m = monthly.find((x) => x.channel === channel);
        const wsCfg = channelConfigs.find((c) => c.scopeKey === workspaceId && c.channel === channel);
        const platCfg = channelConfigs.find((c) => c.scopeKey === 'PLATFORM' && c.channel === channel);
        return {
          channel,
          daily: {
            sent: d?.sentCount || 0,
            delivered: d?.deliveredCount || 0,
            failed: d?.failedCount || 0,
            suppressed: d?.suppressedCount || 0,
            limit: wsCfg?.dailyLimit ?? platCfg?.dailyLimit ?? d?.limitValue ?? null,
          },
          monthly: {
            sent: m?.sentCount || 0,
            delivered: m?.deliveredCount || 0,
            failed: m?.failedCount || 0,
            suppressed: m?.suppressedCount || 0,
            limit: wsCfg?.monthlyLimit ?? platCfg?.monthlyLimit ?? m?.limitValue ?? null,
          },
        };
      }),
    };
  }

  async getPlatformUsageOverview(params?: { workspaceId?: string; periodKey?: string }) {
    const { dayKey, monthKey } = this.periodKeys();
    const rows = await this.prisma.notificationUsage.findMany({
      where: {
        ...(params?.workspaceId ? { workspaceId: params.workspaceId } : {}),
        periodKey: params?.periodKey || { in: [dayKey, monthKey] },
      },
      include: { workspace: { select: { id: true, name: true, type: true } } },
      orderBy: [{ sentCount: 'desc' }],
      take: 200,
    });
    return {
      dayKey,
      monthKey,
      items: rows.map((r) => ({
        ...r,
        workspaceName: r.workspace?.type === 'PERSONAL' ? 'Personal workspace' : r.workspace?.name || r.scopeKey,
      })),
    };
  }
}

/** Pure: folds delivery counts into one row per channel and billing owner. */
export interface BillingOwnershipRow {
  channel: string;
  billingOwner: BillingOwner;
  handedOver: number;
  unknownOutcome: number;
}

export function summarizeBillingOwnership(
  groups: Array<{
    channel: string;
    providerKey: string | null;
    status: string;
    _count: { _all: number };
  }>,
): BillingOwnershipRow[] {
  const rows = new Map<string, BillingOwnershipRow>();
  for (const g of groups) {
    const billingOwner = billingOwnerForDelivery(g.channel, g.providerKey);
    const key = `${g.channel}|${billingOwner}`;
    const row = rows.get(key) ?? {
      channel: g.channel,
      billingOwner,
      handedOver: 0,
      unknownOutcome: 0,
    };
    row.handedOver += g._count._all;
    if (g.status === 'UNKNOWN_OUTCOME') row.unknownOutcome += g._count._all;
    rows.set(key, row);
  }
  return [...rows.values()].sort(
    (a, b) => a.channel.localeCompare(b.channel) || a.billingOwner.localeCompare(b.billingOwner),
  );
}
