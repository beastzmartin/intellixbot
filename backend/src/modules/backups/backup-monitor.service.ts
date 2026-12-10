import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../core/database/prisma.service';
import { EmailService } from '../invitations/services/email.service';
import { permissionsOf } from '../saas/platform/platform-admin.guard';
import { isBackupConfigured } from './backup-plan';
import {
  assessBackupHealth,
  BackupHealth,
  readBackupStatus,
  recordAlertSent,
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

  /** Returns the assessment; sends an alert when something is wrong and none was sent in the last day. */
  async check(now = new Date()): Promise<BackupHealth & { alerted: boolean }> {
    if (!isBackupConfigured()) return { state: 'OK', problems: [], alerted: false };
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
  }
}
