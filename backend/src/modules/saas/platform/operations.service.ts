import { BadRequestException, forwardRef, Inject, Injectable, Optional } from '@nestjs/common';
import { getReleaseMetadata } from '../../../config/release-metadata';
import { BackupMonitorService } from '../../backups/backup-monitor.service';
import { isBackupConfigured } from '../../backups/backup-plan';
import { assessBackupHealth, BackupStatus, readBackupStatus, SettingsStore } from '../../backups/backup-status';
import { Prisma } from '@prisma/client';
import * as fs from 'fs';
import { RedisService } from '../../../core/cache/redis.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { EmailService } from '../../invitations/services/email.service';
import { PlatformIntegrationsService } from '../../integrations/platform-integrations.service';
import { BillingService } from '../billing/billing.service';
import { BillingCycle, CATALOG_BY_KEY, CYCLE_MONTHS, PlanTerms, SUBSCRIPTION_STATUSES, parseJson } from '../core/catalog';
import { EntitlementsService } from '../core/entitlements.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { PlatformSettingsService, SETTING_DEFAULTS, SettingKey } from '../core/platform-settings.service';
import { AdminContext, mfaOptional } from './platform-admin.guard';
import { ATTENDANCE_PLATFORM_METHODS, ListQuery, UpdateAttendancePlatformDto } from './platform.dto';
import { pageOf, paging, range } from './util';
import { sanitizeWorkerError } from '../../../core/database/worker-lease.util';

/** Loading screen styles the web app knows how to draw. */
export const LOADER_STYLES = ['BAR', 'SPINNER', 'DOTS', 'LOGO', 'SKELETON'];

const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const });
const DAY = 86_400_000;

/** Every figure is counted from stored records. `definitions` travels with the numbers. */
export const METRIC_DEFINITIONS: Record<string, string> = {
  activeUsers: 'Users with a session used in the last 30 days.',
  newUsers: 'Verified accounts created in the last 30 days.',
  activeWorkspaces: 'Business workspaces in ACTIVE status.',
  mrr: 'Sum of the agreed price of every ACTIVE, PAST_DUE, or GRACE_PERIOD subscription with a price, divided by the months in its billing cycle, before tax. Per currency.',
  arr: 'MRR × 12.',
  collected: 'Successful payments minus refunds, including tax. Per currency.',
  outstanding: 'Open invoices. Payments are collected in advance, so this is normally zero.',
  churn: 'Paid subscriptions cancelled or expired in the last 30 days ÷ paid subscriptions at the start of that period.',
  retention: '1 − churn.',
};

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: PlatformAuditService,
    private readonly settings: PlatformSettingsService,
    private readonly billing: BillingService,
    private readonly intellix: IntellixService,
    private readonly email: EmailService,
    @Optional()
    @Inject(forwardRef(() => PlatformIntegrationsService))
    private readonly managedIntegrations?: PlatformIntegrationsService,
    @Optional()
    private readonly entitlements?: EntitlementsService,
    @Optional()
    private readonly backupMonitor?: BackupMonitorService,
  ) { }

  // -------------------------------------------------------------- Analytics

  async overview() {
    const p = this.prisma;
    const now = new Date();
    const d30 = new Date(now.getTime() - 30 * DAY);
    const soon = new Date(now.getTime() + 14 * DAY);
    const business: Prisma.WorkspaceWhereInput = { type: { not: 'PERSONAL' }, deletedAt: null, status: { not: 'DELETED' } };
    const activeUsersCountPromise =
      typeof p.$queryRaw === 'function'
        ? p
            .$queryRaw<Array<{ n: number }>>`SELECT COUNT(DISTINCT "user_id")::int AS n FROM "sessions" WHERE "last_activity_at" >= ${d30}`
            .then((rows) => Number(rows[0]?.n || 0))
            .catch(async () =>
              (await p.session.findMany({ where: { lastActivityAt: { gte: d30 } }, distinct: ['userId'], select: { userId: true } })).length,
            )
        : p.session.findMany({ where: { lastActivityAt: { gte: d30 } }, distinct: ['userId'], select: { userId: true } }).then((rows) => rows.length);
    const [users, newUsers, activeUsersCount, suspendedUsers, ws, wsActive, personal, wsSuspended, byStatus, subs, payments, failed, openInvoices, tickets, outboxFailed, paymentFailed, whatsapp] = await Promise.all([
      p.user.count({ where: { deletedAt: null } }),
      p.user.count({ where: { createdAt: { gte: d30 }, status: { not: 'PENDING_ACTIVATION' }, deletedAt: null } }),
      activeUsersCountPromise,
      p.user.count({ where: { status: 'SUSPENDED' } }),
      p.workspace.count({ where: business }),
      p.workspace.count({ where: { ...business, status: 'ACTIVE' } }),
      p.workspace.count({ where: { type: 'PERSONAL', deletedAt: null } }),
      p.workspace.count({ where: { ...business, status: 'SUSPENDED' } }),
      p.workspaceSubscription.groupBy({ by: ['status'], _count: true }),
      p.workspaceSubscription.findMany({ where: { status: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] } }, select: { terms: true, billingCycle: true, seats: true, currentPeriodEnd: true } }),
      p.payment.groupBy({ by: ['currency'], where: { status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, amountMinor: { gt: 0 } }, _sum: { amountMinor: true, refundedMinor: true } }),
      p.payment.count({ where: { status: 'FAILED', createdAt: { gte: d30 } } }),
      p.workspaceInvoice.groupBy({ by: ['currency'], where: { status: 'OPEN' }, _sum: { amountCents: true }, _count: true }),
      p.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] } } }),
      p.outboxEvent.count({ where: { status: { in: ['FAILED', 'DEAD_LETTER'] } } }),
      p.paymentEvent.count({ where: { status: 'FAILED' } }),
      p.messageDelivery.count({ where: { channel: 'WHATSAPP', createdAt: { gte: d30 } } }),
    ]);

    const mrr: Record<string, number> = {};
    let paidSubs = 0;
    let free = 0;
    for (const s of subs) {
      const t = parseJson<PlanTerms | null>(s.terms, null);
      const cycle = s.billingCycle as BillingCycle;
      const amount = t ? this.recurring(t, cycle, s.seats) : 0;
      // A price without a paid period was never bought
      if (t && amount > 0 && s.currentPeriodEnd) {
        mrr[t.currency] = (mrr[t.currency] || 0) + Math.round(amount / CYCLE_MONTHS[cycle]);
        paidSubs++;
      } else free++;
    }
    const lost = await p.subscriptionEvent.findMany({
      where: { createdAt: { gte: d30 }, type: { in: ['CANCELLED', 'EXPIRED'] }, fromStatus: { in: ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'] } },
      distinct: ['workspaceId'],
      select: { workspaceId: true, subscription: { select: { customer: { select: { firstPaymentAt: true } } } } },
    });
    const lostPaid = lost.filter((l) => l.subscription.customer?.firstPaymentAt).length;
    const atStart = paidSubs + lostPaid;
    const storage = await this.storage();
    const status = (s: string) => byStatus.find((b) => b.status === s)?._count || 0;
    return {
      generatedAt: now,
      definitions: METRIC_DEFINITIONS,
      users: { total: users, active: activeUsersCount, new30d: newUsers, suspended: suspendedUsers },
      workspaces: { total: ws, active: wsActive, personal, suspended: wsSuspended, trial: status('TRIAL'), paid: paidSubs, free: free + status('COMPLIMENTARY') },
      subscriptions: {
        byStatus: Object.fromEntries(SUBSCRIPTION_STATUSES.map((s) => [s, status(s)])),
        expiringSoon: await p.workspaceSubscription.count({ where: { OR: [{ status: 'TRIAL', trialEndsAt: { gte: now, lte: soon } }, { status: 'ACTIVE', currentPeriodEnd: { gte: now, lte: soon } }] } }),
        cancelled: status('CANCELLED'),
      },
      revenue: {
        mrr,
        arr: Object.fromEntries(Object.entries(mrr).map(([c, v]) => [c, v * 12])),
        collected: Object.fromEntries(payments.map((x) => [x.currency, (x._sum.amountMinor || 0) - (x._sum.refundedMinor || 0)])),
        outstanding: Object.fromEntries(openInvoices.map((x) => [x.currency, x._sum.amountCents || 0])),
        outstandingCount: openInvoices.reduce((n, x) => n + x._count, 0),
        failedPayments30d: failed,
        churn: atStart ? lostPaid / atStart : null,
        retention: atStart ? 1 - lostPaid / atStart : null,
      },
      usage: { whatsapp30d: whatsapp, storageBytes: storage },
      support: { open: tickets },
      jobs: { failed: outboxFailed + paymentFailed },
    };
  }

  private recurring(t: PlanTerms, cycle: BillingCycle, seats: number): number {
    const base = t.prices[cycle] || 0;
    return t.pricingModel === 'PER_SEAT' ? base * (t.includedSeats + seats) : base + (t.seatPrices[cycle] || 0) * seats;
  }

  private async storage(): Promise<number> {
    const [a, b] = await Promise.all([
      this.prisma.taskAttachment.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } }),
      this.prisma.projectAttachment.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } }),
    ]);
    return (a._sum.sizeBytes || 0) + (b._sum.sizeBytes || 0);
  }

  async trends(months: number) {
    const n = Math.min(24, Math.max(3, months || 12));
    const start = new Date();
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCMonth(start.getUTCMonth() - (n - 1));
    const p = this.prisma;
    type Row = { m: string; n: bigint; k?: string };
    const [users, workspaces, revenue, changes, usage, activity, customers, plans] = await Promise.all([
      p.$queryRaw<Row[]>`SELECT to_char(created_at,'YYYY-MM') m, count(*) n FROM users WHERE created_at >= ${start} AND deleted_at IS NULL AND status <> 'PENDING_ACTIVATION' GROUP BY 1`,
      p.$queryRaw<Row[]>`SELECT to_char(created_at,'YYYY-MM') m, count(*) n FROM workspaces WHERE created_at >= ${start} AND type <> 'PERSONAL' AND deleted_at IS NULL GROUP BY 1`,
      p.$queryRaw<Row[]>`SELECT to_char(succeeded_at,'YYYY-MM') m, currency k, sum(amount_minor - refunded_minor) n FROM payments WHERE succeeded_at >= ${start} AND amount_minor > 0 GROUP BY 1,2`,
      p.$queryRaw<Row[]>`SELECT to_char(created_at,'YYYY-MM') m, type k, count(*) n FROM subscription_events WHERE created_at >= ${start} AND type IN ('UPGRADED','DOWNGRADED','PLAN_CHANGED','CANCELLED','EXPIRED','TRIAL_STARTED') GROUP BY 1,2`,
      p.$queryRaw<Row[]>`SELECT period m, metric k, sum(value) n FROM usage_counters WHERE period >= ${start.toISOString().slice(0, 7)} GROUP BY 1,2`,
      p.$queryRaw<Row[]>`SELECT to_char(created_at,'YYYY-MM') m, count(DISTINCT user_id) n FROM sessions WHERE created_at >= ${start} GROUP BY 1`,
      p.$queryRaw<Row[]>`SELECT to_char(created_at,'YYYY-MM') m, count(*) n FROM billing_customers WHERE created_at >= ${start} GROUP BY 1`,
      p.workspaceSubscription.groupBy({ by: ['planName'], _count: true }),
    ]);
    const labels = Array.from({ length: n }, (_, i) => {
      const d = new Date(start);
      d.setUTCMonth(d.getUTCMonth() + i);
      return d.toISOString().slice(0, 7);
    });
    const series = (rows: Row[], k?: string) => labels.map((m) => Number(rows.find((r) => r.m === m && (k === undefined || r.k === k))?.n || 0));
    const keys = (rows: Row[]) => [...new Set(rows.map((r) => r.k as string))];
    const multi = (rows: Row[]) => Object.fromEntries(keys(rows).map((k) => [k, series(rows, k)]));
    return {
      labels,
      users: series(users),
      workspaces: series(workspaces),
      customers: series(customers),
      signIns: series(activity),
      revenue: multi(revenue),
      planChanges: multi(changes),
      usage: multi(usage),
      plans: plans.map((x) => ({ name: x.planName, count: x._count })).sort((a, b) => b.count - a.count),
    };
  }

  // ----------------------------------------------------------------- Health

  async health() {
    const p = this.prisma;
    const now = new Date();
    const d1 = new Date(now.getTime() - DAY);
    const stale2m = new Date(now.getTime() - 2 * 60_000);
    const stale10mMs = 10 * 60_000;
    const release = getReleaseMetadata();

    const dbPromise =
      typeof (p as any).collectTelemetry === 'function'
        ? (p as any).collectTelemetry()
        : p.checkHealth().then((h) => ({
            status: h.isHealthy ? 'HEALTHY' : 'UNAVAILABLE',
            latencyMs: h.latencyMs ?? null,
            sizeBytes: null,
            maxConnections: null,
            activeConnections: null,
            idleConnections: null,
            idleInTransactionConnections: null,
            waitingConnections: null,
            utilizationPercent: null,
            cacheHitRatio: null,
            deadTuples: null,
            slowQueryMonitorState: 'UNKNOWN',
            slowQueries: [],
            poolConfig: typeof (p as any).getPoolConfig === 'function' ? (p as any).getPoolConfig() : null,
          }));
    const redisPromise =
      typeof (this.redis as any).getTelemetry === 'function'
        ? (this.redis as any).getTelemetry()
        : this.redis
            .checkHealth()
            .then((r) => ({
              status: r.isHealthy ? 'HEALTHY' : 'UNAVAILABLE',
              connectionState: r.status ?? 'unknown',
              reconnectAttempts: r.reconnectAttempts ?? 0,
              latencyMs: r.latencyMs ?? null,
              usedMemoryBytes: null,
              maxMemoryBytes: null,
              maxmemoryPolicy: null,
              evictedKeys: null,
              connectedClients: null,
              keyspaceHits: null,
              keyspaceMisses: null,
              hitRatePercent: null,
              lastError: r.error ?? null,
            }))
            .catch((e: Error) => ({
              status: 'UNAVAILABLE',
              connectionState: 'error',
              reconnectAttempts: 0,
              latencyMs: null,
              usedMemoryBytes: null,
              maxMemoryBytes: null,
              maxmemoryPolicy: null,
              evictedKeys: null,
              connectedClients: null,
              keyspaceHits: null,
              keyspaceMisses: null,
              hitRatePercent: null,
              lastError: e.message,
            }));

    const [dbTelemetry, redisTelemetry] = await Promise.all([dbPromise, redisPromise]);
    const [
      outbox,
      oldest,
      deliveries,
      webhooks,
      reminders,
      reports,
      size,
      lastBackup,
      workerSettings,
      outboxStaleCount,
      reminderStaleCount,
      escalationCounts,
      escalationStaleCount,
      deliveryCounts,
      deliveryStaleCount,
      automationCounts,
      automationStaleCount,
      scheduleStaleCount,
    ] = await Promise.all([
      p.outboxEvent.groupBy({ by: ['status'], _count: true }),
      p.outboxEvent.findFirst({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      p.messageDelivery.groupBy({ by: ['channel', 'status'], where: { createdAt: { gte: d1 } }, _count: true }),
      p.paymentEvent.groupBy({ by: ['status'], where: { createdAt: { gte: d1 } }, _count: true }),
      p.taskReminder.groupBy({ by: ['status'], _count: true }),
      p.reportScheduleDelivery.groupBy({ by: ['status'], where: { deliveredAt: { gte: d1 } }, _count: true }),
      dbTelemetry.sizeBytes !== null
        ? Promise.resolve([{ n: BigInt(dbTelemetry.sizeBytes) }])
        : p.$queryRaw<Array<{ n: bigint }>>`SELECT pg_database_size(current_database()) n`.catch(() => [{ n: BigInt(0) }]),
      p.systemSetting.findUnique({ where: { key: 'ops.lastBackupAt' } }),
      p.systemSetting.findMany({ where: { key: { startsWith: 'ops.worker.' } }, select: { key: true, value: true, updatedAt: true } }).catch(() => []),
      p.outboxEvent.count({ where: { status: 'PROCESSING', OR: [{ availableAt: { lte: now } }, { updatedAt: { lt: stale2m } }] } }).catch(() => 0),
      p.taskReminder.count({ where: { status: 'PROCESSING', nextRetryAt: { lte: now } } }).catch(() => 0),
      p.notificationEscalationState.groupBy({ by: ['status'], _count: true }).catch(() => [] as Array<{ status: string; _count: number }>),
      p.notificationEscalationState.count({ where: { status: 'PROCESSING', nextTriggerAt: { lte: now } } }).catch(() => 0),
      p.notificationDelivery.groupBy({ by: ['status'], where: { createdAt: { gte: d1 } }, _count: true }).catch(() => [] as Array<{ status: string; _count: number }>),
      p.notificationDelivery.count({ where: { status: 'PROCESSING', lockedAt: { lt: stale2m } } }).catch(() => 0),
      p.automationRun.groupBy({ by: ['status'], where: { createdAt: { gte: d1 } }, _count: true }).catch(() => [] as Array<{ status: string; _count: number }>),
      p.automationRun.count({ where: { status: 'RUNNING', leaseUntil: { lt: now } } }).catch(() => 0),
      p.notificationSchedule.count({ where: { status: 'PROCESSING', lockedAt: { lt: stale2m } } }).catch(() => 0),
    ]);
    const by = (rows: Array<{ status: string; _count: number }>) => Object.fromEntries(rows.map((r) => [r.status, r._count]));
    const workers: Record<string, any> = {};
    for (const ws of workerSettings) {
      const k = ws.key.replace(/^ops\.worker\./, '');
      const parsed = parseJson<Record<string, any> | null>(ws.value, null);
      if (!parsed) continue;
      const lastRunAt = parsed.lastRunAt ? new Date(parsed.lastRunAt).getTime() : NaN;
      const staleHeartbeat = Number.isFinite(lastRunAt) ? now.getTime() - lastRunAt > stale10mMs : true;
      workers[k] = {
        ...parsed,
        state: parsed.lastError ? 'DEGRADED' : staleHeartbeat ? 'UNKNOWN' : 'HEALTHY',
        lastError: parsed.lastError ? sanitizeWorkerError(parsed.lastError) : null,
        updatedAt: ws.updatedAt,
      };
    }

    const totalStaleClaims =
      outboxStaleCount +
      reminderStaleCount +
      escalationStaleCount +
      deliveryStaleCount +
      automationStaleCount +
      scheduleStaleCount;

    const mem = process.memoryUsage();
    let disk: { freeBytes: number; totalBytes: number; freePercent: number } | null = null;
    try {
      const s = await fs.promises.statfs(process.cwd());
      const freeBytes = s.bavail * s.bsize;
      const totalBytes = s.blocks * s.bsize;
      disk = {
        freeBytes,
        totalBytes,
        freePercent: totalBytes > 0 ? Number(((freeBytes * 100) / totalBytes).toFixed(1)) : 0,
      };
    } catch {
      disk = null;
    }

    const backup = await this.backupHealth(lastBackup?.value || null);
    const dbUp = dbTelemetry.status !== 'UNAVAILABLE';
    const redisUp = redisTelemetry.status !== 'UNAVAILABLE' && redisTelemetry.connectionState === 'ready';

    const alerts: Array<{
      severity: 'CRITICAL' | 'WARNING';
      code: string;
      component: string;
      message: string;
      recoverable?: string;
    }> = [];
    if (!dbUp) {
      alerts.push({
        severity: 'CRITICAL',
        code: 'DATABASE_UNAVAILABLE',
        component: 'database',
        message: 'Primary PostgreSQL probe failed.',
      });
    } else if (dbTelemetry.status === 'DEGRADED') {
      alerts.push({
        severity: 'WARNING',
        code: 'DATABASE_DEGRADED',
        component: 'database',
        message: `Database utilization (${dbTelemetry.utilizationPercent ?? '—'}%) or lock wait latency is elevated.`,
      });
    }
    if (!redisUp) {
      alerts.push({
        severity: 'WARNING',
        code: 'REDIS_UNAVAILABLE',
        component: 'redis',
        message: 'Redis is disconnected; rate limiting and caches are degraded to bounded per-instance fallback.',
      });
    } else if (redisTelemetry.status === 'DEGRADED') {
      alerts.push({
        severity: 'WARNING',
        code: 'REDIS_MEMORY_PRESSURE',
        component: 'redis',
        message: 'Redis memory usage exceeds 90% of configured maxmemory.',
      });
    }
    if (totalStaleClaims > 0) {
      alerts.push({
        severity: 'WARNING',
        code: 'STALE_WORKER_CLAIMS',
        component: 'workers',
        message: `${totalStaleClaims} expired background processing lease(s) detected across queues.`,
        recoverable: 'RECOVER_STALE_CLAIMS',
      });
    }
    if (disk && disk.freePercent < 15) {
      alerts.push({
        severity: disk.freePercent < 8 ? 'CRITICAL' : 'WARNING',
        code: 'LOW_DISK_SPACE',
        component: 'storage',
        message: `Host volume free space is ${disk.freePercent}% (${Math.round(disk.freeBytes / (1024 * 1024))} MB remaining).`,
      });
    }
    if (backup.configured && backup.state !== 'OK') {
      alerts.push({
        severity: backup.state === 'FAILED' ? 'CRITICAL' : 'WARNING',
        code: `BACKUP_${backup.state}`,
        component: 'backup',
        message: backup.problems[0] || `Backup health state is ${backup.state}.`,
      });
    } else if (backup.configured && !backup.verifiedRecoverable) {
      alerts.push({
        severity: 'WARNING',
        code: 'RESTORE_DRILL_UNVERIFIED',
        component: 'backup',
        message:
          backup.drillFreshness === 'FAILED'
            ? 'Latest isolated restore drill FAILED; offsite backups cannot be claimed recoverable.'
            : 'No current passing isolated restore drill recorded within window; run restore-drill.sh.',
      });
    }

    const overallState: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN' = !dbUp
      ? 'UNAVAILABLE'
      : !redisUp ||
          dbTelemetry.status === 'DEGRADED' ||
          redisTelemetry.status === 'DEGRADED' ||
          totalStaleClaims > 0 ||
          (backup.configured && backup.state !== 'OK')
        ? 'DEGRADED'
        : 'HEALTHY';

    return {
      status: overallState,
      release,
      application: {
        status: 'up',
        state: overallState,
        uptimeSeconds: Math.floor(process.uptime()),
        node: process.version,
        environment: release.environment,
        version: release.version,
        releaseStage: release.releaseStage,
        ...(release.commitSha ? { commitSha: release.commitSha } : {}),
        ...(release.buildTime ? { buildTime: release.buildTime } : {}),
        memoryBytes: mem.rss,
      },
      database: {
        status: dbUp ? 'up' : 'down',
        state: dbTelemetry.status,
        latencyMs: dbTelemetry.latencyMs,
        sizeBytes: Number(size[0]?.n || 0),
        maxConnections: dbTelemetry.maxConnections,
        activeConnections: dbTelemetry.activeConnections,
        idleConnections: dbTelemetry.idleConnections,
        idleInTransactionConnections: dbTelemetry.idleInTransactionConnections,
        waitingConnections: dbTelemetry.waitingConnections,
        utilizationPercent: dbTelemetry.utilizationPercent,
        cacheHitRatio: dbTelemetry.cacheHitRatio,
        deadTuples: dbTelemetry.deadTuples,
        slowQueryMonitorState: dbTelemetry.slowQueryMonitorState,
        slowQueries: dbTelemetry.slowQueries,
        poolConfig: dbTelemetry.poolConfig,
      },
      redis: {
        status: redisUp ? 'up' : 'down',
        state: redisTelemetry.status,
        connectionState: redisTelemetry.connectionState,
        reconnectAttempts: redisTelemetry.reconnectAttempts,
        latencyMs: redisTelemetry.latencyMs,
        usedMemoryBytes: redisTelemetry.usedMemoryBytes,
        maxMemoryBytes: redisTelemetry.maxMemoryBytes,
        maxmemoryPolicy: redisTelemetry.maxmemoryPolicy,
        evictedKeys: redisTelemetry.evictedKeys,
        connectedClients: redisTelemetry.connectedClients,
        hitRatePercent: redisTelemetry.hitRatePercent,
        lastError: redisTelemetry.lastError ? sanitizeWorkerError(redisTelemetry.lastError) : null,
        note: redisUp ? null : 'Shared rate limits degraded to bounded per-instance memory while Redis reconnects.',
      },
      outbox: { ...by(outbox), staleClaims: outboxStaleCount, oldestPendingAt: oldest?.createdAt || null },
      whatsapp: { configured: this.intellix.isOtpDeliveryConfigured(), last24h: by(deliveries.filter((d) => d.channel === 'WHATSAPP')) },
      email: { configured: this.email.isConfigured(), last24h: by(deliveries.filter((d) => d.channel === 'EMAIL')) },
      payments: { providers: this.billing.providers(), webhooks24h: by(webhooks) },
      reminders: { ...by(reminders), staleClaims: reminderStaleCount },
      escalations: { ...by(escalationCounts), staleClaims: escalationStaleCount },
      deliveries24h: { ...by(deliveryCounts), staleClaims: deliveryStaleCount },
      schedules: { staleClaims: scheduleStaleCount },
      automations24h: { ...by(automationCounts), staleClaims: automationStaleCount },
      workers,
      reports24h: by(reports),
      storage: { attachmentBytes: await this.storage(), disk },
      backup,
      alerts,
    };
  }

  /** Safely recovers genuinely expired worker claims across background queues with full audit logging. */
  async recoverStaleClaims(admin: AdminContext, reason: string) {
    if (!reason || reason.trim().length < 5) {
      throw new BadRequestException('A reason of at least 5 characters is required to recover worker locks.');
    }
    const now = new Date();
    const stale2m = new Date(now.getTime() - 2 * 60_000);

    const [outboxRes, scheduleRes, automationRes, deliveryRes] = await Promise.all([
      this.prisma.outboxEvent
        .updateMany({
          where: { status: 'PROCESSING', updatedAt: { lt: stale2m } },
          data: { status: 'PENDING', availableAt: now },
        })
        .catch(() => ({ count: 0 })),
      this.prisma.notificationSchedule
        .updateMany({
          where: { status: 'PROCESSING', lockedAt: { lt: stale2m } },
          data: { status: 'PENDING', lockedBy: null, lockedAt: null },
        })
        .catch(() => ({ count: 0 })),
      this.prisma.automationRun
        .updateMany({
          where: { status: 'RUNNING', leaseUntil: { lt: now } },
          data: { status: 'QUEUED', leaseOwner: null, leaseUntil: null, wakeAt: now },
        })
        .catch(() => ({ count: 0 })),
      // Only safely auto-recover non-external-billing channels; EMAIL/WHATSAPP keep manual reconcile guard
      this.prisma.notificationDelivery
        .updateMany({
          where: {
            status: 'PROCESSING',
            lockedAt: { lt: stale2m },
            channel: { notIn: ['EMAIL', 'WHATSAPP'] },
          },
          data: { status: 'RETRYING', lockedBy: null, lockedAt: null, nextRetryAt: now },
        })
        .catch(() => ({ count: 0 })),
    ]);

    const recovered = {
      outbox: outboxRes.count,
      notificationSchedules: scheduleRes.count,
      automationRuns: automationRes.count,
      internalDeliveries: deliveryRes.count,
    };
    const total =
      recovered.outbox +
      recovered.notificationSchedules +
      recovered.automationRuns +
      recovered.internalDeliveries;

    await this.audit.log(admin, {
      action: 'health.stale_claims_recovered',
      targetType: 'PLATFORM_INFRASTRUCTURE',
      targetId: 'workers',
      reason: reason.trim(),
      updated: recovered,
    });

    return { recovered, total, at: now.toISOString() };
  }

  /** Evaluates backup health & dispatches alerts if needed via BackupMonitorService. */
  async checkBackupAlerts(admin: AdminContext) {
    if (!this.backupMonitor) {
      return {
        configured: isBackupConfigured(),
        state: 'UNKNOWN',
        problems: ['BackupMonitorService is not active in this runtime context.'],
        alerted: false,
      };
    }
    const result = await this.backupMonitor.check(new Date());
    await this.audit.log(admin, {
      action: 'health.backup_check_triggered',
      targetType: 'PLATFORM_INFRASTRUCTURE',
      targetId: 'backups',
      reason: 'Manual Super Admin backup health verification',
      updated: { state: result.state, verifiedRecoverable: result.verifiedRecoverable, alerted: result.alerted },
    });
    return { configured: isBackupConfigured(), ...result };
  }

  /** Offsite backup state recorded by the backup scripts (infrastructure/backup). Never includes secrets. */
  private async backupHealth(lastRecordedAt: string | null) {
    const configured = isBackupConfigured();
    const status = await readBackupStatus(this.prisma as unknown as SettingsStore).catch(() => ({ recentRuns: [] }) as BackupStatus);
    const health = assessBackupHealth(status, new Date());
    return {
      lastRecordedAt,
      configured,
      state: configured ? health.state : 'NOT_CONFIGURED',
      verifiedRecoverable: configured ? health.verifiedRecoverable : false,
      drillFreshness: configured ? health.drillFreshness : 'UNKNOWN',
      rpoTargetHours: health.rpoTargetHours,
      rtoTargetMinutes: health.rtoTargetMinutes,
      pitrStatus: 'UNAVAILABLE',
      pitrNote: 'Nightly encrypted pg_dump to R2; WAL archiving / PITR is not enabled on base Postgres deployment.',
      workspaceExportDistinction:
        'Workspace data exports cover workspace-scoped CSV datasets only; disaster recovery covers full PostgreSQL dumps, residual local uploads, R2 attachments, and server config.',
      coverage: {
        database: Boolean(status.lastSuccess),
        uploads: Boolean(status.lastUploadsSuccess),
        config: Boolean(status.lastConfigSuccess),
        externalSecretsRequiredFromVault: true,
      },
      problems: configured ? health.problems : [],
      lastRun: status.lastRun || null,
      lastSuccess: status.lastSuccess || null,
      lastUploadsSuccess: status.lastUploadsSuccess || null,
      lastConfigSuccess: status.lastConfigSuccess || null,
      lastRestoreDrill: status.lastRestoreDrill || null,
      recentRuns: status.recentRuns.slice(0, 10),
      schedule: configured ? 'Daily 02:30 IST (weekly copy Sunday, monthly on the 1st); restore drill on the 8th' : null,
      note: configured
        ? null
        : 'Offsite backups are not configured. Set BACKUP_R2_* and BACKUP_ENCRYPTION_KEY and install the timers (docs/operations/BACKUP_AND_RESTORE.md).',
    };
  }

  // ------------------------------------------------------------------- Jobs

  async jobs(q: ListQuery) {
    const kind = (q.type || 'OUTBOX').toUpperCase();
    const { skip, take } = paging(q);
    const now = new Date();
    const stale2m = new Date(now.getTime() - 2 * 60_000);
    if (kind === 'PAYMENT_WEBHOOK') {
      const where: Prisma.PaymentEventWhereInput = { status: q.status || 'FAILED' };
      const [rows, total] = await Promise.all([
        this.prisma.paymentEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
        this.prisma.paymentEvent.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => ({
          id: r.id,
          kind,
          name: `${r.provider} ${r.type}`,
          status: r.status,
          attempts: r.attempts,
          error: sanitizeWorkerError(r.error),
          workspaceId: null,
          createdAt: r.createdAt,
          retryable: r.status === 'FAILED',
        })),
        total,
        q,
      );
    }
    if (kind === 'REPORT') {
      const where: Prisma.ReportScheduleDeliveryWhereInput = { status: q.status || 'FAILED' };
      const [rows, total] = await Promise.all([
        this.prisma.reportScheduleDelivery.findMany({ where, orderBy: { deliveredAt: 'desc' }, skip, take }),
        this.prisma.reportScheduleDelivery.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => ({
          id: r.id,
          kind,
          name: `Report (${r.channel})`,
          status: r.status,
          attempts: 1,
          error: sanitizeWorkerError(r.errorMessage),
          workspaceId: r.workspaceId,
          createdAt: r.deliveredAt,
          retryable: false,
        })),
        total,
        q,
      );
    }
    if (kind === 'REMINDER') {
      const where: Prisma.TaskReminderWhereInput = {
        status: q.status || { in: ['FAILED', 'PROCESSING'] },
      };
      const [rows, total] = await Promise.all([
        this.prisma.taskReminder.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          select: { id: true, intervalLabel: true, reminderType: true, status: true, retryCount: true, lastError: true, nextRetryAt: true, workspaceId: true, createdAt: true },
        }),
        this.prisma.taskReminder.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => {
          const stale = r.status === 'PROCESSING' && Boolean(r.nextRetryAt && r.nextRetryAt <= now);
          return {
            id: r.id,
            kind,
            name: r.intervalLabel || r.reminderType || 'Task reminder',
            status: r.status,
            attempts: r.retryCount,
            error: sanitizeWorkerError(r.lastError),
            stale,
            workspaceId: r.workspaceId,
            createdAt: r.createdAt,
            retryable: r.status === 'FAILED' || stale,
          };
        }),
        total,
        q,
      );
    }
    if (kind === 'ESCALATION') {
      const where: Prisma.NotificationEscalationStateWhereInput = {
        status: q.status || { in: ['FAILED', 'PROCESSING'] },
      };
      const [rows, total] = await Promise.all([
        this.prisma.notificationEscalationState.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          select: { id: true, resourceType: true, status: true, currentLevel: true, attemptsAtLevel: true, resolvedReason: true, nextTriggerAt: true, workspaceId: true, createdAt: true },
        }),
        this.prisma.notificationEscalationState.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => {
          const stale = r.status === 'PROCESSING' && Boolean(r.nextTriggerAt && r.nextTriggerAt <= now);
          return {
            id: r.id,
            kind,
            name: `Escalation (${r.resourceType}) L${r.currentLevel + 1}`,
            status: r.status,
            attempts: r.attemptsAtLevel,
            error: sanitizeWorkerError(r.resolvedReason),
            stale,
            workspaceId: r.workspaceId,
            createdAt: r.createdAt,
            retryable: r.status === 'FAILED' || stale,
          };
        }),
        total,
        q,
      );
    }
    if (kind === 'DELIVERY') {
      const where: Prisma.NotificationDeliveryWhereInput = {
        status: q.status || { in: ['FAILED', 'UNKNOWN_OUTCOME', 'PROCESSING'] },
      };
      const blocked = new Set(['AUTHZ', 'CONSENT', 'PREFERENCE']);
      const [rows, total] = await Promise.all([
        this.prisma.notificationDelivery.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          select: { id: true, channel: true, eventKey: true, status: true, retryCount: true, errorCategory: true, errorCode: true, errorMessage: true, lockedAt: true, workspaceId: true, createdAt: true },
        }),
        this.prisma.notificationDelivery.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => {
          const stale = r.status === 'PROCESSING' && Boolean(r.lockedAt && r.lockedAt < stale2m);
          const safeRetry =
            (r.status === 'FAILED' && !blocked.has(String(r.errorCategory || ''))) ||
            (stale && !['EMAIL', 'WHATSAPP'].includes(r.channel));
          return {
            id: r.id,
            kind,
            name: `${r.channel} ${r.eventKey}`,
            status: r.status,
            attempts: r.retryCount,
            error: r.errorCode || sanitizeWorkerError(r.errorMessage),
            stale,
            workspaceId: r.workspaceId,
            createdAt: r.createdAt,
            retryable: safeRetry,
          };
        }),
        total,
        q,
      );
    }
    if (kind === 'AUTOMATION') {
      const where: Prisma.AutomationRunWhereInput = {
        status: q.status || { in: ['FAILED', 'PARTIAL', 'RUNNING'] },
      };
      const [rows, total] = await Promise.all([
        this.prisma.automationRun.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take,
          select: { id: true, triggerKey: true, status: true, leaseUntil: true, error: true, workspaceId: true, createdAt: true },
        }),
        this.prisma.automationRun.count({ where }),
      ]);
      return pageOf(
        rows.map((r) => {
          const stale = r.status === 'RUNNING' && Boolean(r.leaseUntil && r.leaseUntil < now);
          return {
            id: r.id,
            kind,
            name: `Automation (${r.triggerKey})`,
            status: r.status,
            attempts: 1,
            error: sanitizeWorkerError(r.error),
            stale,
            workspaceId: r.workspaceId,
            createdAt: r.createdAt,
            retryable: stale,
          };
        }),
        total,
        q,
      );
    }
    const where: Prisma.OutboxEventWhereInput = { status: q.status || { in: ['FAILED', 'DEAD_LETTER', 'PROCESSING'] } };
    const [rows, total] = await Promise.all([
      this.prisma.outboxEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: { id: true, eventType: true, status: true, attempts: true, lastErrorCode: true, availableAt: true, updatedAt: true, workspaceId: true, createdAt: true },
      }),
      this.prisma.outboxEvent.count({ where }),
    ]);
    return pageOf(
      rows.map((r) => {
        const stale = r.status === 'PROCESSING' && (r.availableAt <= now || r.updatedAt < stale2m);
        return {
          id: r.id,
          kind: 'OUTBOX',
          name: r.eventType,
          status: r.status,
          attempts: r.attempts,
          error: sanitizeWorkerError(r.lastErrorCode),
          stale,
          workspaceId: r.workspaceId,
          createdAt: r.createdAt,
          retryable: r.status === 'DEAD_LETTER' || stale,
        };
      }),
      total,
      q,
    );
  }

  /** Only job kinds whose handlers or stale recovery paths are idempotent and safe can be retried/recovered. */
  async retryJob(admin: AdminContext, rawKind: string, id: string, reason: string) {
    const kind = String(rawKind || '').toUpperCase();
    const now = new Date();
    const stale2m = new Date(now.getTime() - 2 * 60_000);
    if (kind === 'PAYMENT_WEBHOOK') {
      const row = await this.prisma.paymentEvent.findUnique({ where: { id } });
      if (!row || row.status !== 'FAILED') throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Only failed webhook events can be retried.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'payment_event', targetId: id, reason });
      return this.billing.processEvent(id);
    }
    if (kind === 'OUTBOX') {
      const r = await this.prisma.outboxEvent.updateMany({
        where: {
          id,
          OR: [
            { status: 'DEAD_LETTER' },
            { status: 'PROCESSING', OR: [{ availableAt: { lte: now } }, { updatedAt: { lt: stale2m } }] },
          ],
        },
        data: { status: 'PENDING', attempts: 0, availableAt: now, lastErrorCode: null },
      });
      if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'This job is still being retried automatically, running, or has finished.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'outbox_event', targetId: id, reason });
      return { status: 'PENDING' };
    }
    if (kind === 'REMINDER') {
      const r = await this.prisma.taskReminder.updateMany({
        where: {
          id,
          OR: [
            { status: 'FAILED' },
            { status: 'PROCESSING', nextRetryAt: { lte: now } },
          ],
        },
        data: { status: 'PENDING', nextRetryAt: null, lastError: null },
      });
      if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Only failed or stale-claimed reminders can be recovered.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'task_reminder', targetId: id, reason });
      return { status: 'PENDING' };
    }
    if (kind === 'ESCALATION') {
      const r = await this.prisma.notificationEscalationState.updateMany({
        where: {
          id,
          OR: [
            { status: 'FAILED' },
            { status: 'PROCESSING', nextTriggerAt: { lte: now } },
          ],
        },
        data: { status: 'ACTIVE', nextTriggerAt: now },
      });
      if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Only failed or stale-claimed escalations can be recovered.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'notification_escalation_state', targetId: id, reason });
      return { status: 'ACTIVE' };
    }
    if (kind === 'DELIVERY') {
      const existing = await this.prisma.notificationDelivery.findUnique({ where: { id } });
      if (!existing) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Delivery job not found.' });
      const blocked = ['AUTHZ', 'CONSENT', 'PREFERENCE'];
      const staleNonAmbiguous =
        existing.status === 'PROCESSING' &&
        Boolean(existing.lockedAt && existing.lockedAt < stale2m) &&
        !['EMAIL', 'WHATSAPP'].includes(existing.channel);
      const retryableFailed = existing.status === 'FAILED' && !blocked.includes(String(existing.errorCategory || ''));
      if (!retryableFailed && !staleNonAmbiguous) {
        throw new BadRequestException({
          code: 'NOT_RETRYABLE',
          message: 'This delivery cannot be safely retried (ambiguous external sends require sent/not-sent resolution).',
        });
      }
      const r = await this.prisma.notificationDelivery.updateMany({
        where: { id, status: existing.status },
        data: {
          status: 'PENDING',
          maxRetries: Number(existing.retryCount || 0) + Math.max(1, Number(existing.maxRetries || 4)),
          nextRetryAt: null,
          holdReference: null,
          errorCategory: null,
          errorCode: null,
          errorMessage: null,
          lockedBy: null,
          lockedAt: null,
        },
      });
      if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Delivery state changed concurrently.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'notification_delivery', targetId: id, reason });
      return { status: 'PENDING' };
    }
    if (kind === 'AUTOMATION') {
      const r = await this.prisma.automationRun.updateMany({
        where: { id, status: 'RUNNING', leaseUntil: { lt: now } },
        data: { status: 'QUEUED', leaseOwner: null, leaseUntil: null },
      });
      if (!r.count) throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Only stale-leased automation runs can be recovered safely here.' });
      await this.audit.log(admin, { action: 'job.retried', targetType: 'automation_run', targetId: id, reason });
      return { status: 'QUEUED' };
    }
    throw new BadRequestException({ code: 'NOT_RETRYABLE', message: 'Repeating this job could duplicate its effects, so it cannot be retried here.' });
  }

  // -------------------------------------------------------------- Messaging

  async messaging(channel: 'WHATSAPP' | 'EMAIL', q: ListQuery) {
    const created = range(q) || { gte: new Date(Date.now() - 30 * DAY) };
    const where: Prisma.MessageDeliveryWhereInput = { channel, createdAt: created, ...(q.status ? { status: q.status } : {}), ...(q.category ? { category: q.category } : {}), ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}) };
    const { skip, take } = paging(q);
    const [rows, total, byCategory, byStatus, perWorkspace] = await Promise.all([
      this.prisma.messageDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.messageDelivery.count({ where }),
      this.prisma.messageDelivery.groupBy({ by: ['category'], where: { channel, createdAt: created }, _count: true }),
      this.prisma.messageDelivery.groupBy({ by: ['status'], where: { channel, createdAt: created }, _count: true }),
      this.prisma.messageDelivery.groupBy({ by: ['workspaceId'], where: { channel, createdAt: created, workspaceId: { not: null } }, _count: true, orderBy: { _count: { workspaceId: 'desc' } }, take: 20 }),
    ]);
    const ids = [...perWorkspace.map((w) => w.workspaceId as string), ...rows.map((r) => r.workspaceId || '')];
    const names = await this.prisma.workspace.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, type: true } });
    const name = (id: string | null) => {
      const w = names.find((x) => x.id === id);
      return w ? (w.type === 'PERSONAL' ? 'Personal workspace' : w.name) : null;
    };
    const credits = await this.prisma.wallet.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: perWorkspace.map((w) => w.workspaceId as string) } }, _sum: { balanceMinor: true } });
    return {
      configured:
        channel === 'WHATSAPP'
          ? await this.intellix.isOtpDeliveryConfiguredAsync()
          : await this.email.isConfiguredAsync(),
      templates: channel === 'WHATSAPP' ? this.intellix.templateStatus() : [],
      workspaceOwnProvider: false,
      byCategory: Object.fromEntries(byCategory.map((c) => [c.category, c._count])),
      byStatus: Object.fromEntries(byStatus.map((c) => [c.status, c._count])),
      perWorkspace: perWorkspace.map((w) => ({ workspaceId: w.workspaceId, name: name(w.workspaceId), count: w._count, creditsMinor: credits.find((c) => c.workspaceId === w.workspaceId)?._sum.balanceMinor || 0 })),
      log: pageOf(rows.map((r) => ({ ...r, workspace: name(r.workspaceId) })), total, q),
    };
  }

  async integrations() {
    const env = (k: string) => Boolean(process.env[k]);
    const googleRt = await this.managedIntegrations?.getInternalProvider('GOOGLE_OAUTH').catch(() => null);
    const whatsappConfigured = await this.intellix.isOtpDeliveryConfiguredAsync();
    const emailConfigured = await this.email.isConfiguredAsync();
    const googleConfigured =
      Boolean(googleRt?.isEnabled && googleRt?.isConfigured) ||
      (env('GOOGLE_OAUTH_CLIENT_ID') && env('GOOGLE_OAUTH_CLIENT_SECRET'));
    return [
      { key: 'INTELLIX', name: 'IntellixAPI WhatsApp', configured: whatsappConfigured, requires: ['INTELLIX_ACCESS_TOKEN'] },
      { key: 'EMAIL', name: 'Transactional email', configured: emailConfigured, requires: ['EMAIL_API_URL', 'EMAIL_API_KEY', 'EMAIL_FROM'] },
      ...this.billing.providers().map((x) => ({
        key: x.provider,
        name: x.provider === 'RAZORPAY' ? 'Razorpay' : 'Stripe',
        configured: x.configured,
        requires: x.provider === 'RAZORPAY' ? ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'] : ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
        webhookPath: `/api/v1/payments/webhooks/${x.provider.toLowerCase()}`,
      })),
      { key: 'GOOGLE', name: 'Google sign-in', configured: googleConfigured, requires: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'] },
      { key: 'PUSH', name: 'Mobile push', configured: false, requires: ['Mobile application (not built yet)'] },
    ].map((i) => ({ ...i, missing: i.configured ? [] : i.requires.filter((r) => /^[A-Z_]+$/.test(r) && !env(r)) }));
  }

  // --------------------------------------------------------- Audit, security

  async auditLogs(q: ListQuery) {
    const where: Prisma.PlatformAuditLogWhereInput = {
      ...(q.category ? { action: { startsWith: q.category } } : {}),
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
      ...(q.search ? { OR: [{ action: contains(q.search) }, { adminLabel: contains(q.search) }, { targetId: q.search }, { reason: contains(q.search) }] } : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([this.prisma.platformAuditLog.findMany({ where, orderBy: { sequence: 'desc' }, skip, take }), this.prisma.platformAuditLog.count({ where })]);
    return pageOf(rows.map((r) => ({ ...r, previous: parseJson(r.previous, null), updated: parseJson(r.updated, null) })), total, q);
  }

  verifyAudit() {
    return this.audit.verify();
  }

  async security() {
    const d7 = new Date(Date.now() - 7 * DAY);
    const [events, admins, sessions, grants, mfa] = await Promise.all([
      this.prisma.securityEvent.groupBy({ by: ['type', 'result'], where: { createdAt: { gte: d7 } }, _count: true }),
      this.prisma.platformAdmin.findMany({ where: { status: 'ACTIVE' }, include: { user: { select: { displayName: true, mfaCredentials: { select: { confirmedAt: true } } } }, role: { select: { name: true } } } }),
      this.prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }),
      this.prisma.supportAccessGrant.count({ where: { status: 'APPROVED', expiresAt: { gt: new Date() } } }),
      this.prisma.mfaCredential.count({ where: { confirmedAt: { not: null } } }),
    ]);
    const env = (k: string) => Boolean(process.env[k]);
    const prod = process.env.NODE_ENV === 'production';
    return {
      events7d: events.map((e) => ({ type: e.type, result: e.result, count: e._count })).sort((a, b) => b.count - a.count),
      admins: admins.map((a) => ({ name: a.user.displayName, role: a.role.name, mfa: a.user.mfaCredentials.some((m) => m.confirmedAt), lastAccessAt: a.lastAccessAt })),
      activeSessions: sessions,
      activeSupportGrants: grants,
      usersWithMfa: mfa,
      checks: [
        { name: 'Two-factor is required for administrators', ok: !mfaOptional() },
        { name: 'Access token secret is set', ok: env('AUTH_ACCESS_TOKEN_SECRET') },
        { name: 'Encryption key for two-factor secrets is set', ok: env('AUTH_ENCRYPTION_KEY') },
        { name: 'Administrator network restriction', ok: env('PLATFORM_ADMIN_ALLOWED_IPS'), optional: true },
        { name: 'Running in production mode', ok: prod, optional: true },
        { name: 'API documentation is not public', ok: process.env.SWAGGER_ENABLED === 'false', optional: !prod },
      ],
    };
  }

  // --------------------------------------------------------------- Settings

  private static readonly MAINTENANCE = /^(maintenance\.|saas\.registrationEnabled|saas\.phoneOnlyRegistration|saas\.workspaceCreationEnabled)/;
  private static readonly AUTH_SETTINGS = /^(auth\.|saas\.registrationEnabled$|saas\.phoneOnlyRegistration$)/;

  async getAuthSettings() {
    const all = await this.settings.all();
    const authSettings: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(all)) {
      if (OperationsService.AUTH_SETTINGS.test(k)) authSettings[k] = v;
    }
    const [googleOAuth, whatsappOtp, emailSmtp] = await Promise.all([
      this.managedIntegrations?.getIntegrationDetail('GOOGLE_OAUTH').catch(() => null) ?? null,
      this.managedIntegrations?.getIntegrationDetail('INTELLIX_WHATSAPP').catch(() => null) ?? null,
      this.managedIntegrations?.getIntegrationDetail('TRANSACTIONAL_EMAIL_SMTP').catch(() => null) ?? null,
    ]);
    return {
      settings: authSettings,
      providers: {
        googleOAuth,
        whatsappOtp,
        emailSmtp,
      },
      envFallbacks: {
        googleOAuthEnvConfigured: Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET),
        whatsappEnvConfigured: Boolean(process.env.INTELLIX_ACCESS_TOKEN),
        emailEnvConfigured: Boolean(process.env.EMAIL_API_URL && process.env.EMAIL_API_KEY),
      },
    };
  }

  async updateAuthSettings(admin: AdminContext, values: Record<string, unknown>, reason: string) {
    const before = (await this.settings.all()) as Record<string, unknown>;
    const clean: Partial<Record<SettingKey, unknown>> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!(key in SETTING_DEFAULTS) || !OperationsService.AUTH_SETTINGS.test(key)) {
        throw new BadRequestException({ code: 'UNKNOWN_AUTH_SETTING', message: `This setting cannot be changed here: ${key}` });
      }
      clean[key as SettingKey] = await this.checked(key as SettingKey, value);
    }
    if (!Object.keys(clean).length) throw new BadRequestException({ code: 'NOTHING_TO_SAVE', message: 'There is nothing to save.' });
    await this.prisma.$transaction(async (tx) => {
      await this.settings.set(clean, tx);
      await this.audit.log(
        admin,
        {
          action: 'auth.settings.changed',
          targetType: 'auth_settings',
          previous: Object.fromEntries(Object.keys(clean).map((k) => [k, before[k]])),
          updated: clean,
          reason,
        },
        tx,
      );
    });
    this.settings.invalidate();
    return this.getAuthSettings();
  }

  async authLogs(q: ListQuery & { userId?: string; result?: string; suspicious?: string }) {
    const now = new Date();
    const d1 = new Date(now.getTime() - DAY);
    const d7 = new Date(now.getTime() - 7 * DAY);
    const suspiciousTypes = ['LOGIN_FAILED', 'MFA_FAILED', 'REFRESH_TOKEN_REUSE'];
    const where: Prisma.SecurityEventWhereInput = {
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.type ? { type: q.type } : q.suspicious === 'true' ? { type: { in: suspiciousTypes } } : {}),
      ...(q.result ? { result: q.result } : {}),
      ...(range(q) ? { createdAt: range(q) } : {}),
      ...(q.search
        ? {
          OR: [
            { ipAddress: contains(q.search) },
            { userAgent: contains(q.search) },
            { type: contains(q.search) },
            {
              user: {
                is: {
                  OR: [
                    { displayName: contains(q.search) },
                    { email: contains(q.search) },
                    { phoneNumber: contains(q.search) },
                  ],
                },
              },
            },
          ],
        }
        : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total, total24h, failedLogins24h, suspiciousEvents7d, suspendedUsers, unverifiedPhoneUsers, activeSessions, topFailingIpsRaw] = await Promise.all([
      this.prisma.securityEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              email: true,
              phoneNumber: true,
              status: true,
              phoneVerifiedAt: true,
            },
          },
        },
      }),
      this.prisma.securityEvent.count({ where }),
      this.prisma.securityEvent.count({ where: { createdAt: { gte: d1 } } }),
      this.prisma.securityEvent.count({ where: { type: 'LOGIN_FAILED', createdAt: { gte: d1 } } }),
      this.prisma.securityEvent.count({ where: { type: { in: suspiciousTypes }, createdAt: { gte: d7 } } }),
      this.prisma.user.count({ where: { status: 'SUSPENDED', deletedAt: null } }),
      this.prisma.user.count({ where: { deletedAt: null, status: { not: 'DELETED' }, phoneVerifiedAt: null } }),
      this.prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: now } } }),
      this.prisma.securityEvent.groupBy({
        by: ['ipAddress'],
        where: { result: 'FAILURE', ipAddress: { not: null }, createdAt: { gte: d7 } },
        _count: true,
        orderBy: { _count: { ipAddress: 'desc' } },
        take: 5,
      }),
    ]);

    return {
      ...pageOf(
        rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          type: r.type,
          result: r.result,
          ipAddress: r.ipAddress,
          userAgent: r.userAgent,
          sessionId: r.sessionId,
          metadata: parseJson(r.metadata, null),
          createdAt: r.createdAt,
          suspicious: suspiciousTypes.includes(r.type) || r.result === 'FAILURE',
          user: r.user
            ? {
              id: r.user.id,
              displayName: r.user.displayName,
              email: r.user.email,
              phoneNumber: r.user.phoneNumber,
              status: r.user.status,
              phoneVerified: Boolean(r.user.phoneVerifiedAt),
            }
            : null,
        })),
        total,
        q,
      ),
      summary: {
        total24h,
        failedLogins24h,
        suspiciousEvents7d,
        suspendedUsers,
        unverifiedPhoneUsers,
        activeSessions,
        topFailingIps: topFailingIpsRaw.map((row) => ({
          ipAddress: row.ipAddress || 'unknown',
          count: row._count,
        })),
      },
    };
  }

  async getSettings() {
    const all = await this.settings.all();
    const { 'saas.migratedAt': _m, ...rest } = all;
    return rest;
  }

  async setSettings(admin: AdminContext, values: Record<string, unknown>, reason: string, scope: 'SETTINGS' | 'MAINTENANCE') {
    const before = (await this.settings.all()) as Record<string, unknown>;
    const clean: Partial<Record<SettingKey, unknown>> = {};
    for (const [key, value] of Object.entries(values)) {
      const isMaintenance = OperationsService.MAINTENANCE.test(key);
      if (!(key in SETTING_DEFAULTS) || key === 'saas.migratedAt' || isMaintenance !== (scope === 'MAINTENANCE')) {
        throw new BadRequestException({ code: 'UNKNOWN_SETTING', message: `This setting cannot be changed here: ${key}` });
      }
      clean[key as SettingKey] = await this.checked(key as SettingKey, value);
    }
    if (!Object.keys(clean).length) throw new BadRequestException({ code: 'NOTHING_TO_SAVE', message: 'There is nothing to save.' });
    await this.prisma.$transaction(async (tx) => {
      await this.settings.set(clean, tx);
      await this.audit.log(
        admin,
        {
          action: scope === 'MAINTENANCE' ? 'maintenance.changed' : 'settings.changed',
          targetType: 'settings',
          previous: Object.fromEntries(Object.keys(clean).map((k) => [k, before[k]])),
          updated: clean,
          reason,
        },
        tx,
      );
    });
    this.settings.invalidate();
    return this.getSettings();
  }

  private async checked(key: SettingKey, v: unknown): Promise<unknown> {
    const bad = (m: string): never => {
      throw new BadRequestException({ code: 'INVALID_SETTING', message: `${key}: ${m}` });
    };
    const choices: Partial<Record<SettingKey, unknown[]>> = {
      'maintenance.mode': ['OFF', 'READ_ONLY', 'FULL'],
      'billing.taxMode': ['NONE', 'GST', 'FLAT'],
      'billing.provider': [null, 'RAZORPAY', 'STRIPE'],
      'attendance.platform.expiredAccess': ['INHERIT', 'READ_ONLY', 'BLOCKED'],
    };
    if (choices[key]) return choices[key]!.includes(v) ? v : bad('choose one of the listed values.');
    if (key === 'attendance.platform.allowedMethods') {
      const allowed = new Set<string>(ATTENDANCE_PLATFORM_METHODS);
      return Array.isArray(v) && v.every((m) => typeof m === 'string' && allowed.has(m))
        ? Array.from(new Set(v))
        : bad(`choose allowed attendance methods from ${ATTENDANCE_PLATFORM_METHODS.join(', ')}.`);
    }
    if (key === 'attendance.platform.trustedProxyCidrs') {
      return Array.isArray(v) && v.every((c) => typeof c === 'string' && c.trim().length > 0 && c.length <= 64)
        ? Array.from(new Set(v.map((c) => c.trim())))
        : bad('enter valid trusted proxy CIDR entries.');
    }
    if (key === 'saas.defaultPlanCode') {
      const plan = await this.prisma.subscriptionPlan.findFirst({ where: { code: String(v), status: 'PUBLISHED', isSystem: false } });
      return plan ? v : bad('choose a published plan.');
    }
    if (key === 'saas.usageAlertPercents') {
      return Array.isArray(v) && v.every((x) => Number.isInteger(x) && x > 0 && x <= 100) ? v : bad('enter whole percentages.');
    }
    if (key === 'branding.socialLinks') {
      return v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string' && (x === '' || x.startsWith('https://'))) ? v : bad('links must start with https://');
    }
    const def = SETTING_DEFAULTS[key];
    const numeric =
      typeof def === 'number' ||
      ['saas.maxWorkspacesPerOwner', 'retention.auditLogDays', 'auth.session.maxConcurrentSessions'].includes(key);
    if (numeric) {
      if (v === null && typeof def !== 'number') return v;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100_000_000) bad('enter a whole number.');
      const n = v as number;
      if (key === 'billing.taxRateBps' && n > 10_000) bad('the rate cannot be above 100%.');
      if (key === 'affiliate.defaultCommissionBps' && n > 9_000) bad('the rate cannot be above 90%.');
      if (key === 'security.adminSessionHours' && (n < 1 || n > 24)) bad('choose between 1 and 24 hours.');
      if (key === 'ui.loader.delayMs' && (n < 0 || n > 2000)) bad('choose between 0 and 2000 milliseconds.');
      if (key === 'auth.security.requireRecentAuthMinutes' && (n < 1 || n > 60)) bad('choose between 1 and 60 minutes.');
      if (key === 'auth.security.maxFailedAttempts' && (n < 3 || n > 20)) bad('choose between 3 and 20 attempts.');
      if (key === 'auth.security.lockoutMinutes' && (n < 1 || n > 1440)) bad('choose between 1 and 1440 minutes.');
      if (key === 'auth.password.minLength' && (n < 8 || n > 64)) bad('choose between 8 and 64 characters.');
      if (key === 'auth.otp.expirySeconds' && (n < 60 || n > 1800)) bad('choose between 60 and 1800 seconds.');
      if (key === 'auth.otp.resendCooldownSeconds' && (n < 15 || n > 600)) bad('choose between 15 and 600 seconds.');
      if (key === 'auth.otp.maxAttempts' && (n < 3 || n > 15)) bad('choose between 3 and 15 attempts.');
      if (key === 'auth.session.accessTtlSeconds' && (n < 300 || n > 86400)) bad('choose between 300 and 86400 seconds.');
      if (key === 'auth.session.refreshTtlSeconds' && (n < 3600 || n > 31536000)) bad('choose between 3600 and 31536000 seconds.');
      if (key === 'auth.session.shortTtlSeconds' && (n < 1800 || n > 604800)) bad('choose between 1800 and 604800 seconds.');
      if (key === 'auth.session.absoluteTtlSeconds' && (n < 86400 || n > 31536000)) bad('choose between 86400 and 31536000 seconds.');
      if (key === 'auth.session.maxConcurrentSessions' && (n < 1 || n > 50)) bad('choose between 1 and 50 concurrent sessions.');
      if (key === 'attendance.platform.defaultOfflineMaxHours' && (n < 1 || n > 720)) bad('choose between 1 and 720 hours.');
      if (key === 'attendance.platform.maxOfflineBatchSize' && (n < 1 || n > 1000)) bad('choose between 1 and 1000 events.');
      if (key === 'attendance.platform.maxLocationRetentionDays' && (n < 1 || n > 3650)) bad('choose between 1 and 3650 days.');
      if (key === 'attendance.platform.maxSelfieRetentionDays' && (n < 1 || n > 365)) bad('choose between 1 and 365 days.');
      if (key === 'attendance.platform.maxSelfieSizeKb' && (n < 64 || n > 10240)) bad('choose between 64 and 10240 KB.');
      if (key === 'attendance.platform.maxTrustedDevicesPerEmployee' && (n < 1 || n > 25)) bad('choose between 1 and 25 devices.');
      if (key === 'attendance.platform.maxPoliciesPerWorkspace' && (n < 1 || n > 500)) bad('choose between 1 and 500 policies.');
      if (key === 'attendance.platform.maxShiftsPerWorkspace' && (n < 1 || n > 500)) bad('choose between 1 and 500 shifts.');
      if (key === 'attendance.platform.maxLocationsPerWorkspace' && (n < 1 || n > 2000)) bad('choose between 1 and 2000 locations.');
      if (key === 'attendance.platform.maxBulkOperationRecords' && (n < 1 || n > 5000)) bad('choose between 1 and 5000 records.');
      if (key === 'attendance.platform.maxImportRows' && (n < 1 || n > 10000)) bad('choose between 1 and 10000 rows.');
      return v;
    }
    if (typeof def === 'boolean') return typeof v === 'boolean' ? v : bad('must be on or off.');
    if (key === 'ui.loader.style') {
      return typeof v === 'string' && LOADER_STYLES.includes(v) ? v : bad(`choose one of ${LOADER_STYLES.join(', ')}.`);
    }
    if (key === 'ui.loader.color' && typeof v === 'string' && v && !/^#[0-9a-fA-F]{6}$/.test(v)) bad('enter a colour such as #4f46e5, or leave empty for the brand colour.');
    if (key === 'ui.loader.text' && typeof v === 'string') {
      const t = v.trim();
      // eslint-disable-next-line no-control-regex
      if (t.length > 60 || /[\u0000-\u001f\u007f]/.test(t)) bad('enter up to 60 plain text characters.');
      return t;
    }
    if (key === 'maintenance.scheduledStart' || key === 'maintenance.scheduledEnd') {
      return v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v))) ? v : bad('enter a valid date.');
    }
    if (typeof v !== 'string' || v.length > 2000) bad('enter text.');
    const s = v as string;
    if (key === 'branding.appName') {
      const trimmed = s.trim();
      // eslint-disable-next-line no-control-regex
      if (trimmed.length < 2 || trimmed.length > 80 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
        bad('enter 2 to 80 plain text characters.');
      }
      return trimmed;
    }
    if (key === 'branding.tagline') {
      const trimmed = s.trim();
      // eslint-disable-next-line no-control-regex
      if (trimmed.length > 160 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
        bad('enter up to 160 plain text characters.');
      }
      return trimmed;
    }
    if (key === 'branding.primaryColor' && s && !/^#[0-9a-fA-F]{6}$/.test(s)) bad('enter a colour such as #4f46e5.');
    // eslint-disable-next-line no-control-regex
    if (/Url$/.test(key) && s && (!/^(https:\/\/|\/)/.test(s) || /[\u0000-\u001f\u007f\s]/.test(s))) {
      bad('must start with https:// or /');
    }
    if (key === 'branding.defaultCurrency' && !/^[A-Z]{3}$/.test(s)) bad('enter a 3-letter currency code.');
    if (key === 'attendance.platform.minDeviceTrustMode' && !['OFF', 'OPTIONAL_REGISTER', 'REQUIRED_EXISTING', 'REQUIRE_APPROVAL'].includes(s)) {
      bad('choose OFF, OPTIONAL_REGISTER, REQUIRED_EXISTING, or REQUIRE_APPROVAL.');
    }
    if (key === 'billing.invoicePrefix' && !/^[A-Z0-9-]{1,12}$/.test(s)) bad('use capital letters and digits.');
    return s;
  }

  async usageRetention(): Promise<number> {
    const days = await this.settings.get('retention.messageLogDays');
    if (!days) return 0;
    const r = await this.prisma.messageDelivery.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - days * DAY) } } });
    return r.count;
  }

  /** Super Admin overview of Attendance 2.0 availability, pricing module, feature flags, metered rates & telemetry. */
  async attendanceOverview() {
    const since = new Date(Date.now() - 30 * DAY);
    const [
      enabled,
      allowedMethods,
      defaultOfflineMaxHours,
      locationConsentRequired,
      maxLocationRetentionDays,
      maxSelfieRetentionDays,
      trustedProxyCidrs,
      expiredAccess,
      billingModule,
      activeModuleSubscriptions,
      flags,
      usageRates,
      activeDevices,
      punches30d,
      regularizations30d,
      outboxEvents30d,
      notifications30d,
      workspacesWithAttendance,
    ] = await Promise.all([
      this.settings.get('attendance.platform.enabled'),
      this.settings.get('attendance.platform.allowedMethods'),
      this.settings.get('attendance.platform.defaultOfflineMaxHours'),
      this.settings.get('attendance.platform.locationConsentRequired'),
      this.settings.get('attendance.platform.maxLocationRetentionDays'),
      this.settings.get('attendance.platform.maxSelfieRetentionDays'),
      this.settings.get('attendance.platform.trustedProxyCidrs'),
      this.settings.get('attendance.platform.expiredAccess'),
      this.prisma.billingModule.findUnique({ where: { code: 'ATTENDANCE_MANAGEMENT' } }),
      this.prisma.subscriptionItem.count({
        where: { moduleCode: 'ATTENDANCE_MANAGEMENT', status: { in: ['ACTIVE', 'SCHEDULED_REMOVAL'] } },
      }),
      this.prisma.featureFlag.findMany({
        where: {
          OR: [
            { key: { in: ['attendance', 'leave', 'hr_reports', 'fingerprint_devices'] } },
            { key: { startsWith: 'attendance_' } },
          ],
        },
        orderBy: [{ isModule: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.usageRate.findMany({
        where: {
          metric: {
            in: [
              'whatsapp_messages',
              'platform_email_messages',
              'platform_push_messages',
            ],
          },
        },
        orderBy: { metric: 'asc' },
      }),
      this.prisma.attendanceDeviceAdapter.count({ where: { isActive: true } }),
      this.prisma.attendancePunchEvent.count({ where: { createdAt: { gte: since } } }),
      this.prisma.hrmsWorkforceRequest.count({
        where: { requestType: 'ATTENDANCE_REGULARIZATION', createdAt: { gte: since } },
      }),
      this.prisma.outboxEvent.count({
        where: { eventType: { startsWith: 'attendance.' }, createdAt: { gte: since } },
      }),
      this.prisma.notificationDelivery.count({
        where: { eventKey: { startsWith: 'attendance.' }, createdAt: { gte: since } },
      }),
      this.prisma.workspace.count({
        where: { deletedAt: null, enabledModules: { contains: '"attendance"' } },
      }),
    ]);

    return {
      config: {
        enabled,
        allowedMethods: Array.isArray(allowedMethods) ? allowedMethods : [...ATTENDANCE_PLATFORM_METHODS],
        availableMethods: [...ATTENDANCE_PLATFORM_METHODS],
        defaultOfflineMaxHours,
        locationConsentRequired,
        maxLocationRetentionDays,
        maxSelfieRetentionDays,
        trustedProxyCidrs,
        expiredAccess,
      },
      billingModule: billingModule
        ? {
          id: billingModule.id,
          code: billingModule.code,
          name: billingModule.name,
          description: billingModule.description,
          status: billingModule.status,
          currency: billingModule.currency,
          baseMonthlyMinor: billingModule.baseMonthlyMinor,
          baseYearlyMinor: billingModule.baseYearlyMinor,
          seatMonthlyMinor: billingModule.seatMonthlyMinor,
          seatYearlyMinor: billingModule.seatYearlyMinor,
          minSeats: billingModule.minSeats,
          includedSeats: billingModule.includedSeats,
          maxSeats: billingModule.maxSeats,
          trialEligible: billingModule.trialEligible,
          entitlementKeys: parseJson<string[]>(billingModule.entitlementKeys, []),
          activeSubscriptions: activeModuleSubscriptions,
        }
        : null,
      flags: (flags as Array<any>).map((f) => ({
        ...f,
        rules: parseJson<Record<string, unknown>>(f.rules, {}),
        group: CATALOG_BY_KEY.get(f.key)?.group ?? 'Attendance',
      })),
      usageRates,
      telemetry: {
        workspacesWithAttendance,
        activeDevices,
        punches30d,
        regularizations30d,
        outboxEvents30d,
        notifications30d,
      },
    };
  }

  /** Updates Super Admin Attendance platform controls with full audit logging and entitlement cache invalidation. */
  async updateAttendanceConfig(admin: AdminContext, dto: UpdateAttendancePlatformDto) {
    const values: Record<string, unknown> = {};
    if (dto.enabled !== undefined) values['attendance.platform.enabled'] = dto.enabled;
    if (dto.allowedMethods !== undefined) values['attendance.platform.allowedMethods'] = dto.allowedMethods;
    if (dto.defaultOfflineMaxHours !== undefined) values['attendance.platform.defaultOfflineMaxHours'] = dto.defaultOfflineMaxHours;
    if (dto.maxOfflineBatchSize !== undefined) values['attendance.platform.maxOfflineBatchSize'] = dto.maxOfflineBatchSize;
    if (dto.locationConsentRequired !== undefined) values['attendance.platform.locationConsentRequired'] = dto.locationConsentRequired;
    if (dto.maxLocationRetentionDays !== undefined) values['attendance.platform.maxLocationRetentionDays'] = dto.maxLocationRetentionDays;
    if (dto.maxSelfieRetentionDays !== undefined) values['attendance.platform.maxSelfieRetentionDays'] = dto.maxSelfieRetentionDays;
    if (dto.maxSelfieSizeKb !== undefined) values['attendance.platform.maxSelfieSizeKb'] = dto.maxSelfieSizeKb;
    if (dto.maxTrustedDevicesPerEmployee !== undefined)
      values['attendance.platform.maxTrustedDevicesPerEmployee'] = dto.maxTrustedDevicesPerEmployee;
    if (dto.maxPoliciesPerWorkspace !== undefined) values['attendance.platform.maxPoliciesPerWorkspace'] = dto.maxPoliciesPerWorkspace;
    if (dto.maxShiftsPerWorkspace !== undefined) values['attendance.platform.maxShiftsPerWorkspace'] = dto.maxShiftsPerWorkspace;
    if (dto.maxLocationsPerWorkspace !== undefined) values['attendance.platform.maxLocationsPerWorkspace'] = dto.maxLocationsPerWorkspace;
    if (dto.maxBulkOperationRecords !== undefined) values['attendance.platform.maxBulkOperationRecords'] = dto.maxBulkOperationRecords;
    if (dto.maxImportRows !== undefined) values['attendance.platform.maxImportRows'] = dto.maxImportRows;
    if (dto.enforceMockLocationBlock !== undefined) values['attendance.platform.enforceMockLocationBlock'] = dto.enforceMockLocationBlock;
    if (dto.minDeviceTrustMode !== undefined) values['attendance.platform.minDeviceTrustMode'] = dto.minDeviceTrustMode;
    if (dto.requireSelfieChallenge !== undefined) values['attendance.platform.requireSelfieChallenge'] = dto.requireSelfieChallenge;
    if (dto.trustedProxyCidrs !== undefined) values['attendance.platform.trustedProxyCidrs'] = dto.trustedProxyCidrs;
    if (dto.expiredAccess !== undefined) values['attendance.platform.expiredAccess'] = dto.expiredAccess;
    await this.setSettings(admin, values, dto.reason, 'SETTINGS');
    this.entitlements?.invalidate();
    return this.attendanceOverview();
  }
}
