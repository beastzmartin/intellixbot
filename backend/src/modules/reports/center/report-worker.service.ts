import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ReportGenerationJob } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import {
  LeaseLost,
  PermanentReportError,
  ReportCancelled,
  ReportGenerationService,
  TEMP_PREFIX,
} from './report-generation.service';
import { limits } from './report-limits';

const MAINTENANCE_MS = 5 * 60_000;
const GENERIC_FAILURE = 'Something went wrong while generating this report. Try again.';

/** Polls the PostgreSQL queue. Any number of processes may run it; SKIP LOCKED gives each job to one of them. */
@Injectable()
export class ReportWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReportWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private maintenanceTimer: NodeJS.Timeout | null = null;
  private running = 0;
  private stopping = false;
  private unavailable = false;

  constructor(
    private readonly db: PrismaService,
    private readonly generation: ReportGenerationService,
    private readonly storage: PlatformStorageService,
  ) {}

  onApplicationBootstrap(): void {
    if (!limits.workerEnabled()) return;
    this.timer = setInterval(() => void this.poll(), limits.pollMs());
    this.maintenanceTimer = setInterval(() => void this.safeMaintenance(), MAINTENANCE_MS);
    this.timer.unref?.();
    this.maintenanceTimer.unref?.();
    void this.safeMaintenance();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    // A job that does not finish in time is picked up again when its lease ends
    for (let i = 0; i < 50 && this.running > 0; i++) await new Promise((r) => setTimeout(r, 100));
  }

  /** Starts work at once instead of waiting for the next poll. */
  nudge(): void {
    if (limits.workerEnabled()) setImmediate(() => void this.poll());
  }

  private async poll(): Promise<void> {
    while (!this.stopping && this.running < limits.concurrency()) {
      let job: ReportGenerationJob | null;
      this.running++;
      try {
        job = await this.claim();
        this.unavailable = false;
      } catch (err) {
        this.running--;
        if (!this.unavailable)
          this.logger.warn(`Report queue unavailable: ${(err as Error).message.split('\n').pop()}`);
        this.unavailable = true;
        return;
      }
      if (!job) {
        this.running--;
        return;
      }
      void this.process(job).finally(() => this.running--);
    }
  }

  /** Processes everything that is due, one by one. Used by tests and one-off runs. */
  async drain(maxJobs = 100): Promise<number> {
    let n = 0;
    for (; n < maxJobs; n++) {
      const job = await this.claim();
      if (!job) break;
      await this.process(job);
    }
    return n;
  }

  /** Takes the next due job, or one whose worker disappeared. */
  async claim(): Promise<ReportGenerationJob | null> {
    const token = randomUUID();
    const lease = limits.leaseMs();
    const rows = await this.db.$queryRaw<Array<{ id: string }>>`
      UPDATE report_generation_jobs SET
        status = 'RUNNING', attempts = attempts + 1, locked_by = ${limits.workerName()}, lock_token = ${token},
        locked_until = (now() AT TIME ZONE 'UTC') + make_interval(secs => ${lease / 1000}::float8),
        started_at = COALESCE(started_at, now() AT TIME ZONE 'UTC'), updated_at = now() AT TIME ZONE 'UTC'
      WHERE id = (
        SELECT j.id FROM report_generation_jobs j
        WHERE ((j.status = 'QUEUED' AND j.run_after <= now() AT TIME ZONE 'UTC')
            OR (j.status = 'RUNNING' AND j.locked_until < now() AT TIME ZONE 'UTC'))
          AND (SELECT count(*) FROM report_generation_jobs k WHERE k.workspace_id = j.workspace_id
            AND k.status = 'RUNNING' AND k.locked_until >= now() AT TIME ZONE 'UTC') < ${limits.runningPerWorkspace()}
        ORDER BY j.run_after, j.created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id`;
    return rows.length
      ? this.db.reportGenerationJob.findUnique({ where: { id: rows[0].id } })
      : null;
  }

  async process(job: ReportGenerationJob): Promise<void> {
    try {
      if (job.cancelRequested) throw new ReportCancelled();
      if (job.attempts > job.maxAttempts) {
        throw new PermanentReportError(
          'REPORT_INTERRUPTED',
          'The report was interrupted several times. Try again.',
        );
      }
      await this.generation.run(job);
    } catch (err) {
      try {
        await this.settle(job, err as Error);
      } catch (e) {
        // The lease ends and the job is taken up again
        this.logger.error(`Report job ${job.id} could not be settled: ${(e as Error).message}`);
      }
    }
  }

  private async settle(job: ReportGenerationJob, err: Error): Promise<void> {
    if (err instanceof LeaseLost) {
      const current = await this.db.reportGenerationJob.findUnique({ where: { id: job.id } });
      if (!current?.cancelRequested || current.lockToken !== job.lockToken) {
        this.logger.warn(`Report job ${job.id} was taken over by another worker`);
        return;
      }
      err = new ReportCancelled();
    }
    const end = async (status: string, extra: object = {}): Promise<boolean> =>
      (
        await this.db.reportGenerationJob.updateMany({
          where: { id: job.id, lockToken: job.lockToken },
          data: { status, finishedAt: new Date(), lockToken: null, lockedUntil: null, ...extra },
        })
      ).count === 1;
    const report = await this.db.generatedReport.findUnique({ where: { id: job.reportId } });

    if (err instanceof ReportCancelled) {
      if ((await end('CANCELLED')) && report) await this.generation.cancelled(report);
      return;
    }
    const denied = err instanceof HttpException;
    const permanent = denied || err instanceof PermanentReportError;
    const code =
      err instanceof PermanentReportError
        ? err.code
        : denied
          ? 'REPORT_NOT_ALLOWED'
          : 'REPORT_GENERATION_ERROR';
    this.logger.error({
      msg: 'Report generation failed',
      reportId: job.reportId,
      workspaceId: job.workspaceId,
      attempt: job.attempts,
      permanent,
      code,
      error: err.message,
    });
    const detail = { lastErrorCode: code, lastError: err.message.slice(0, 1000) };
    if (!permanent && job.attempts < job.maxAttempts) {
      const delay = limits.backoffMs() * 2 ** (job.attempts - 1);
      await this.db.$transaction(async (tx) => {
        const back = await tx.reportGenerationJob.updateMany({
          where: { id: job.id, lockToken: job.lockToken },
          data: {
            status: 'QUEUED',
            runAfter: new Date(Date.now() + delay),
            lockToken: null,
            lockedUntil: null,
            ...detail,
          },
        });
        if (!back.count) return;
        await tx.generatedReportRow.deleteMany({ where: { reportId: job.reportId } });
        await tx.generatedReport.updateMany({
          where: { id: job.reportId, status: 'PROCESSING' },
          data: { status: 'QUEUED', stage: 'RETRYING', progress: 0 },
        });
      });
      return;
    }
    if (!(await end('FAILED', detail)) || !report) return;
    const message =
      err instanceof PermanentReportError
        ? err.userMessage
        : denied
          ? 'Your access or the report settings changed, so this report can no longer be generated.'
          : GENERIC_FAILURE;
    await this.generation.fail(report, code, message);
  }

  private async safeMaintenance(): Promise<void> {
    try {
      await this.maintain();
    } catch (err) {
      this.logger.warn(`Report maintenance skipped: ${(err as Error).message.split('\n').pop()}`);
    }
  }

  /** Expiry, notices, and files nothing refers to. Every step may run twice without harm. */
  async maintain(now = new Date()): Promise<void> {
    const expired = await this.db.generatedReport.findMany({
      where: { status: 'COMPLETED', expiresAt: { lt: now }, deletedAt: null },
      include: { file: true },
      take: 200,
    });
    for (const r of expired) {
      const changed = await this.db.generatedReport.updateMany({
        where: { id: r.id, status: 'COMPLETED' },
        data: { status: 'EXPIRED' },
      });
      if (!changed.count) continue;
      await this.db.generatedReportRow.deleteMany({ where: { reportId: r.id } });
      await this.generation.log(r, 'REPORT_EXPIRED');
    }

    // Files of expired and deleted reports; a failed removal is tried again next time
    const files = await this.db.generatedReportFile.findMany({
      where: { report: { OR: [{ status: 'EXPIRED' }, { deletedAt: { not: null } }] } },
      take: 500,
    });
    for (const f of files) {
      try {
        await this.storage.removeGeneratedFile(f);
        await this.db.generatedReportFile.deleteMany({ where: { id: f.id } });
      } catch (err) {
        this.logger.warn(`Report file ${f.id} not removed yet: ${(err as Error).message}`);
      }
    }

    // Stored by a worker that stopped before it could finish
    const orphans = await this.db.storedFileAsset.findMany({
      where: {
        entityType: 'REPORT_FILE',
        deletedAt: null,
        createdAt: { lt: new Date(now.getTime() - 3_600_000) },
      },
      select: { id: true, providerKey: true, storageKey: true, bucketName: true },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const known = new Set(
      (
        await this.db.generatedReportFile.findMany({
          where: { assetId: { in: orphans.map((o) => o.id) } },
          select: { assetId: true },
        })
      ).map((f) => f.assetId),
    );
    for (const o of orphans.filter((x) => !known.has(x.id))) {
      await this.storage.removeGeneratedFile({ ...o, assetId: o.id }).catch(() => undefined);
    }

    const soon = await this.db.$queryRaw<Array<{ id: string }>>`
      SELECT g.id FROM generated_reports g LEFT JOIN report_center_settings s ON s.workspace_id = g.workspace_id
      WHERE g.status = 'COMPLETED' AND g.deleted_at IS NULL AND COALESCE(s.expiry_notice_days, 3) > 0
        AND g.expires_at > ${now.toISOString()}::text::timestamptz AT TIME ZONE 'UTC'
        AND g.expires_at < (${now.toISOString()}::text::timestamptz AT TIME ZONE 'UTC') + make_interval(days => COALESCE(s.expiry_notice_days, 3))
        AND COALESCE(s.retention_days, 30) > COALESCE(s.expiry_notice_days, 3) LIMIT 200`;
    for (const { id } of soon) {
      const r = await this.db.generatedReport.findUnique({ where: { id } });
      if (!r) continue;
      await this.generation.notify(
        { ...r, updatedAt: r.completedAt ?? r.updatedAt },
        r.createdById,
        'REPORT_EXPIRING',
        'Report expires soon',
        `${r.includesPrivate ? 'Your private report' : `Your ${r.name}`} will be removed soon. Download it if you still need it.`,
      );
    }
    await this.removeTempFolders(now);
  }

  private async removeTempFolders(now: Date): Promise<void> {
    for (const name of await fs.promises.readdir(os.tmpdir())) {
      if (!name.startsWith(TEMP_PREFIX)) continue;
      const dir = path.join(os.tmpdir(), name);
      const stat = await fs.promises.stat(dir).catch(() => null);
      if (stat && now.getTime() - stat.mtimeMs > 86_400_000) {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
}
