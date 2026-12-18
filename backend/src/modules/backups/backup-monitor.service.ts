import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../core/database/prisma.service';
import { acquireSystemLease, createWorkerInstanceId, releaseSystemLease } from '../../core/database/worker-lease.util';
import { EmailService } from '../invitations/services/email.service';
import { permissionsOf } from '../saas/platform/platform-admin.guard';
import { isBackupConfigured } from './backup-plan';
import {
  assessBackupHealth,
  BackupHealth,
  readBackupStatus,
  recordAlertSent,
  RPO_TARGET_HOURS,
  RTO_TARGET_MINUTES,
  SettingsStore,
} from './backup-status';

const HOUR = 3_600_000;
/** At most one alert e-mail per day while the problem lasts. */
const ALERT_EVERY_MS = 24 * HOUR;

/**
 * Watches the offsite backups written by infrastructure/backup/backup-db.sh and restore-drill.sh and e-mails
 * platform administrators who can read platform health when a backup failed, none succeeded for 26 hours,
 * or the restore drill failed. Does nothing until backups are configured (BACKUP_R2_BUCKET set).
 */
@Injectable()
export class BackupMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupMonitorService.name);
  private readonly instanceId = createWorkerInstanceId('backup-monitor');
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.BACKUP_MONITOR_ENABLED === 'false') return;
    this.timer = setInterval(() => {
      void this.check().catch((e: Error) => this.logger.warn(`Backup check failed: ${e.message}`));
    }, HOUR);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get store(): SettingsStore {
    return this.prisma as unknown as SettingsStore;
  }

  private email(): EmailService | null {
    try {
      return this.moduleRef?.get(EmailService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  async recipients(): Promise<string[]> {
    const admins = await this.prisma.platformAdmin.findMany({
      where: { status: 'ACTIVE' },
      include: { role: true, user: { select: { email: true, deletedAt: true } } },
    });
    return admins
      .filter((a) => a.user?.email && !a.user.deletedAt && permissionsOf(a).includes('health.read'))
      .map((a) => a.user.email as string);
  }

  /** Returns the assessment; sends an alert under a short distributed lease so replicas never double-alert. */
  async check(now = new Date()): Promise<BackupHealth & { alerted: boolean }> {
    if (!isBackupConfigured()) {
      return {
        state: 'OK',
        verifiedRecoverable: false,
        drillFreshness: 'UNKNOWN',
        rpoTargetHours: RPO_TARGET_HOURS,
        rtoTargetMinutes: RTO_TARGET_MINUTES,
        pitrSupported: false,
        problems: [],
        alerted: false,
      };
    }
    const status = await readBackupStatus(this.store);
    const health = assessBackupHealth(status, now);
    if (health.problems.length === 0) return { ...health, alerted: false };
    if (
      status.lastAlertAt &&
      now.getTime() - new Date(status.lastAlertAt).getTime() < ALERT_EVERY_MS
    ) {
      return { ...health, alerted: false };
    }
    const email = this.email();
    const to = email ? await this.recipients() : [];
    if (!email || to.length === 0) {
      this.logger.error(`Backup problem, but no one to e-mail: ${health.problems.join(' ')}`);
      return { ...health, alerted: false };
    }
    const lease = await acquireSystemLease(this.prisma, {
      key: 'ops.backupMonitorAlertLease',
      ownerId: this.instanceId,
      ttlMs: 120_000,
      now,
      description: 'Distributed alert lease for offsite backup monitor',
    }).catch((err: Error) => {
      this.logger.warn(`Backup monitor failed to claim distributed alert lease: ${err.message}`);
      return null;
    });
    if (!lease) {
      return { ...health, alerted: false };
    }
    try {
      const freshStatus = await readBackupStatus(this.store);
      if (
        freshStatus.lastAlertAt &&
        now.getTime() - new Date(freshStatus.lastAlertAt).getTime() < ALERT_EVERY_MS
      ) {
        return { ...health, alerted: false };
      }
      const base = (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');
      for (const toEmail of to) {
        await email
          .sendTransactionalEmail({
            toEmail,
            subject: 'Intellix: offsite backup needs attention',
            title: 'Offsite backup needs attention',
            bodyText: `${health.problems.join('\n')}\n\nCheck the server with: journalctl -u intellix-backup -n 100`,
            actionLabel: 'Open platform health',
            actionUrl: `${base}/super-admin`,
            workspaceId: null,
            category: 'BACKUP_ALERT',
          })
          .catch((err: Error) => this.logger.warn(`Backup alert e-mail failed: ${err.message}`));
      }
      await recordAlertSent(this.store, now);
      this.logger.warn(
        `Backup alert sent to ${to.length} administrator(s): ${health.problems.join(' ')}`,
      );
      return { ...health, alerted: true };
    } finally {
      await releaseSystemLease(this.prisma, lease).catch(() => undefined);
    }
  }
}
