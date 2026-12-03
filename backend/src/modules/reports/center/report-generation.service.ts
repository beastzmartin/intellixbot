import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { GeneratedReport, Prisma, ReportGenerationJob } from '@prisma/client';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { MeteringService } from '../../saas/core/metering.service';
import { ReportAccessService } from './report-access.service';
import {
  parseBrandingSnapshot,
  parseReportConfig,
  ReportConfig,
  ReportFormat,
} from './report-config';
import { createWriter, MIME, ReportFileInfo, ReportWriter } from './report-exporters';
import { ReportFactsService } from './report-facts.service';
import { Chart, InsightTable, Metric, ReportInsightsService } from './report-insights.service';
import { RecordContext } from './report-columns.registry';
import { limits } from './report-limits';
import { ReportQueryService, ReportRow } from './report-query.service';
import { ReportScopeService } from './report-scope.service';
import { ReportSummaryService } from './report-summary.service';
import { reportType, TOTALS } from './report-types.registry';
import { ReportAiAnalysisService } from '../ai/report-ai-analysis.service';
import { toFileInsights } from '../ai/report-ai';

/** Will fail again in the same way, so it is not retried. */
export class PermanentReportError extends Error {
  constructor(
    readonly code: string,
    readonly userMessage: string,
  ) {
    super(code);
  }
}
export class ReportCancelled extends Error {}
/** Another worker took the job over; this one must not write anything more. */
export class LeaseLost extends Error {}

/** Totals columns read only their own figures. */
const NO_CONTEXT = {} as RecordContext;
const TEMP_PREFIX = 'atmp-report-';

@Injectable()
export class ReportGenerationService {
  private readonly logger = new Logger(ReportGenerationService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly query: ReportQueryService,
    private readonly access: ReportAccessService,
    private readonly summary: ReportSummaryService,
    private readonly storage: PlatformStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly metering: MeteringService,
    private readonly facts: ReportFactsService,
    private readonly insights: ReportInsightsService,
    @Optional() private readonly aiAnalysis?: ReportAiAnalysisService,
  ) {}

  /** Runs one leased job to its end. Throws only for the worker to classify. */
  async run(job: ReportGenerationJob): Promise<void> {
    const deadline = Date.now() + limits.timeoutMs();
    const report = await this.db.generatedReport.findUnique({ where: { id: job.reportId } });
    if (!report || report.deletedAt) throw new ReportCancelled();
    const stage = async (name: string, progress: number): Promise<void> => {
      await this.db.$transaction(async (tx) => {
        await this.assertAndExtendInTx(tx, job, deadline);
        await tx.generatedReport.updateMany({
          where: { id: report.id, status: 'PROCESSING' },
          data: { stage: name, progress },
        });
      });
    };
    await this.db.generatedReport.updateMany({
      where: { id: report.id, status: { in: ['QUEUED', 'PROCESSING'] } },
      data: {
        status: 'PROCESSING',
        stage: 'RESOLVING',
        progress: 0,
        startedAt: report.startedAt ?? new Date(),
        failureCode: null,
        failureMessage: null,
      },
    });
    if (job.attempts === 1) await this.log(report, 'REPORT_GENERATION_STARTED');

    // Long single steps keep the lease alive too
    const heartbeat = setInterval(
      () => {
        this.extend(job).catch(() => undefined);
      },
      Math.max(1_000, limits.leaseMs() / 3),
    );
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
    let stored: Awaited<ReturnType<PlatformStorageService['storeGeneratedFile']>> | null = null;
    let finished = false;
    try {
      const config = parseReportConfig(report.config);
      // Permissions now, not the ones at the time of the request
      const actor = await this.scope.actor(report.workspaceId, report.createdById);
      if (!this.access.canExport(actor, report.format)) {
        throw new PermanentReportError(
          'REPORT_EXPORT_DENIED',
          'You no longer have permission to export this format.',
        );
      }
      const settings = await this.summary.settings(report.workspaceId);
      if (!settings.allowedFormats.includes(report.format)) {
        throw new PermanentReportError(
          'REPORT_FORMAT_DISABLED',
          `${report.format} exports are turned off in this workspace.`,
        );
      }
      const now = report.createdAt;
      const period = {
        start: report.periodStart,
        end: report.periodEnd,
        label: report.periodLabel,
        timezone: report.timezone,
        weekStartsOn: settings.weekStartsOn,
      };
      const plan = await this.query.plan(actor, config, period, now);

      await this.db.$transaction(async (tx) => {
        await this.assertAndExtendInTx(tx, job, deadline);
        await tx.generatedReportRow.deleteMany({ where: { reportId: report.id } }); // Left by a failed or preempted attempt
        await tx.generatedReport.updateMany({
          where: { id: report.id, status: 'PROCESSING' },
          data: { stage: 'COLLECTING', progress: 2 },
        });
      });
      const format = report.format as ReportFormat;
      const max = limits.maxRows();
      const filePath = path.join(dir, `report.${format.toLowerCase()}`);
      const branding = report.brandingSnapshot
        ? parseBrandingSnapshot(report.brandingSnapshot, actor.workspaceLabel)
        : await this.summary.siteBranding(actor.workspaceLabel);
      const info: ReportFileInfo = {
        name: report.name,
        siteName: branding.siteName,
        siteTagline: branding.siteTagline,
        workspace: actor.workspaceLabel,
        reportType: reportType(config.reportType).label,
        period: period.label,
        dateBasis: this.summary.basisLabel(config),
        timezone: period.timezone,
        generatedBy: await this.summary.personName(report.createdById),
        generatedAt: new Date(),
        filters: (await this.summary.describe(actor, config)).map((l) => `${l.label}: ${l.value}`),
      };
      const [logo, siteLogo] =
        format === 'PDF'
          ? await Promise.all([
              settings.pdfBranding && config.output.pdf.branding
                ? this.logo(report.workspaceId)
                : Promise.resolve(null),
              this.siteLogo(branding.siteLogoUrl),
            ])
          : [null, null];

      let written = 0;
      let summaryData: { metrics: Metric[]; charts: Chart[]; groups: InsightTable | null } = {
        metrics: [],
        charts: [],
        groups: null,
      };
      let projectIds: string[] = [];
      let aiInsights: Record<string, unknown> | null = null;
      let writer: ReportWriter | null = null;
      const save = async (rows: ReportRow[]): Promise<void> => {
        // Atomically fence on job.lockToken + cancelRequested before writing rows,
        // preventing a stale worker from colliding with or polluting a newer worker's snapshot.
        await this.db.$transaction(async (tx) => {
          await this.assertAndExtendInTx(tx, job, deadline);
          await tx.generatedReportRow.createMany({
            data: rows.map((r, n) => ({
              reportId: report.id,
              workspaceId: report.workspaceId,
              rowIndex: written + n,
              taskId: r.taskId,
              projectId: r.projectId,
              subjectUserId: r.subjectUserId,
              data: r.cells as Prisma.InputJsonValue,
            })),
          });
        });
        await writer!.write(rows.map((r) => r.cells));
        written += rows.length;
      };
      try {
        // Rows, statistics and charts are read from one moment of the database
        await this.facts.moment(async (tx) => {
          const snap = await this.insights.snapshot(actor, config, plan, period, now, tx);
          summaryData = JSON.parse(
            JSON.stringify({ metrics: snap.metrics, charts: snap.charts, groups: snap.groups }),
          );
          projectIds = Array.from(
            new Set(
              snap.facts.tasks.map((t) => t.projectId).filter((x): x is string => Boolean(x)),
            ),
          );
          info.summary = summaryData;
          const kind = TOTALS[plan.source];
          const totals = kind ? await this.insights.totalsRows(kind, snap) : null;
          const ids = totals ? totals.map((t) => t.id) : await this.query.ids(plan, max + 1, tx);
          if (ids.length > max) {
            throw new PermanentReportError(
              'REPORT_TOO_LARGE',
              `This report has more than ${max.toLocaleString('en')} records. Narrow the filters or the period and try again.`,
            );
          }
          if (
            format === 'PDF' &&
            config.output.pdf.detail === 'DETAILED' &&
            ids.length > limits.pdfRows()
          ) {
            throw new PermanentReportError(
              'REPORT_TOO_LARGE_FOR_PDF',
              `A detailed PDF holds up to ${limits.pdfRows().toLocaleString('en')} records. Choose the summary PDF, or Excel or CSV for all of the data.`,
            );
          }
          writer = createWriter(format, filePath, plan.planned, info, {
            bom: config.output.bom,
            pdf: {
              options: config.output.pdf,
              visibility: this.summary.visibilityLabel(report.visibility),
              ...summaryData,
              logo,
              siteLogo,
            },
          });
          const size = limits.batchSize();
          await stage('WRITING', 5);
          for (let i = 0; i < ids.length; i += size) {
            const rows = totals
              ? totals.slice(i, i + size).map((t) => ({
                  taskId: null,
                  projectId: kind === 'PROJECT' ? t.id : null,
                  subjectUserId: kind === 'MEMBER' ? t.id : null,
                  cells: plan.columns.map((c) =>
                    c.value(
                      { t: null, s: { ...t.values, label: t.label, department: t.note } },
                      NO_CONTEXT,
                    ),
                  ),
                }))
              : await this.query.rows(
                  actor,
                  plan,
                  ids.slice(i, i + size),
                  now,
                  this.webBaseUrl(),
                  tx,
                );
            await save(rows);
            await stage(
              'WRITING',
              5 + Math.floor((85 * Math.min(i + size, ids.length)) / ids.length),
            );
          }
        }, limits.timeoutMs());
        if (config.output.aiInsights && this.aiAnalysis && format !== 'CSV') {
          await stage('WRITING', 91);
          // Outside the database snapshot: an AI call must never hold a transaction open. A failure leaves the
          // file without insights and is recorded on the report; it never fails the report itself.
          try {
            const result = await this.aiAnalysis.run(actor, {
              views: [
                {
                  view: 'report',
                  insight: {
                    metrics: summaryData.metrics,
                    charts: summaryData.charts,
                    table: summaryData.groups || undefined,
                  },
                },
              ],
              depth: 'quick',
              context: `Saved report "${report.name}". Period: ${period.label} (${period.timezone}).`,
            });
            aiInsights = result as unknown as Record<string, unknown>;
            info.aiInsights = toFileInsights(result);
          } catch (err: unknown) {
            const e = err as { message?: string; getResponse?: () => { message?: string } };
            const message =
              e?.getResponse?.()?.message || e?.message || 'AI insights could not be written.';
            aiInsights = {
              status: 'FAILED',
              message: String(message).slice(0, 300),
              generatedAt: new Date().toISOString(),
            };
            this.logger.warn(`AI insights skipped for report ${report.id}: ${e?.message}`);
          }
        }
        await writer!.finish();
      } catch (err) {
        await (writer as ReportWriter | null)?.abort();
        throw err;
      }

      await stage('STORING', 92);
      const before = await this.scope.actor(report.workspaceId, report.createdById);
      await this.query.plan(before, config, period, now); // Still allowed after a long run
      stored = await this.storage.storeGeneratedFile({
        workspaceId: report.workspaceId,
        ownerUserId: report.createdById,
        entityType: 'REPORT_FILE',
        entityId: report.id,
        filePath,
        displayName: report.fileName,
        mimeType: MIME[format],
        extension: format.toLowerCase(),
      });

      await stage('VERIFYING', 97);

      const completedAt = new Date();
      const file = stored;
      await this.db.$transaction(async (tx) => {
        const fenced = await tx.reportGenerationJob.updateMany({
          where: {
            id: job.id,
            lockToken: job.lockToken,
            status: 'RUNNING',
            cancelRequested: false,
          },
          data: { status: 'DONE', finishedAt: completedAt, lockedUntil: null, lockToken: null },
        });
        if (!fenced.count) throw new LeaseLost();
        await tx.generatedReportFile.create({
          data: {
            reportId: report.id,
            workspaceId: report.workspaceId,
            assetId: file.assetId,
            format,
            displayName: report.fileName,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            checksum: file.checksumSha256,
            providerKey: file.providerKey,
            bucketName: file.bucketName,
            storageKey: file.storageKey,
          },
        });
        await tx.generatedReport.update({
          where: { id: report.id },
          data: {
            status: 'COMPLETED',
            stage: null,
            progress: 100,
            columns: plan.planned as unknown as Prisma.InputJsonValue,
            requiredPermissions: plan.requiredPermissions,
            scopeLevel: plan.scopeLevel,
            recordCount: written,
            summaryData: summaryData as unknown as Prisma.InputJsonValue,
            ...(aiInsights ? { aiInsights: aiInsights as unknown as Prisma.InputJsonValue } : {}),
            ...(report.brandingSnapshot
              ? {}
              : { brandingSnapshot: branding as unknown as Prisma.InputJsonValue }),
            isSummary: Boolean(TOTALS[plan.source]),
            scopeProjectIds: projectIds,
            completedAt,
            expiresAt: new Date(completedAt.getTime() + settings.retentionDays * 86_400_000),
          },
        });
      });
      finished = true;
      await this.afterCompletion(report, config);
    } finally {
      clearInterval(heartbeat);
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      if (stored && !finished) {
        await this.storage
          .removeGeneratedFile({ ...stored })
          .catch((e) =>
            this.logger.warn(`Unfinished report file not removed yet: ${(e as Error).message}`),
          );
      }
    }
  }

  /** The report is complete; problems here are reported to the creator and never undo it. */
  private async afterCompletion(report: GeneratedReport, config: ReportConfig): Promise<void> {
    const ready = (await this.db.generatedReport.findUnique({ where: { id: report.id } }))!;
    await this.metering.record(report.workspaceId, 'report_exports', `report:${report.id}`);
    await this.log(ready, 'REPORT_GENERATION_COMPLETED');
    await this.notify(
      ready,
      report.createdById,
      'REPORT_READY',
      'Report ready',
      `${this.shortName(ready)} is ready. Open Reports to view or download it.`,
    );
    if (config.sharing.visibility === 'RESTRICTED') {
      try {
        const refused = await this.grant(
          ready,
          config.sharing.userIds,
          config.sharing.roleIds,
          report.createdById,
        );
        if (refused.length) {
          await this.db.generatedReport.update({
            where: { id: report.id },
            data: {
              notice: `Not shared with ${refused.join(', ')}: they cannot access everything in this report.`,
            },
          });
        }
      } catch (err) {
        this.logger.warn(`Report ${report.id} could not be shared: ${(err as Error).message}`);
        await this.db.generatedReport.update({
          where: { id: report.id },
          data: {
            notice:
              'The report could not be shared with the selected people. Share it again from the report.',
          },
        });
      }
    }
  }

  /** Grants access to those who can already see everything in the report. Returns the names of the others. */
  async grant(
    report: GeneratedReport,
    userIds: string[],
    roleIds: string[],
    byId: string,
  ): Promise<string[]> {
    const refused: string[] = [];
    const add = async (target: { userId: string } | { roleId: string }): Promise<boolean> => {
      const existing = await this.db.reportAccessGrant.findFirst({
        where: { reportId: report.id, revokedAt: null, ...target },
      });
      if (existing) return false;
      await this.db.reportAccessGrant.create({
        data: {
          reportId: report.id,
          workspaceId: report.workspaceId,
          grantedById: byId,
          ...target,
        },
      });
      return true;
    };
    for (const userId of userIds) {
      if (!(await this.mayReceive(report, userId)))
        refused.push(await this.summary.personName(userId));
      else if (await add({ userId })) await this.shared(report, userId, byId);
    }
    for (const roleId of roleIds) {
      const members = await this.db.workspaceMembership.findMany({
        where: { workspaceId: report.workspaceId, roleId, status: 'ACTIVE', userId: { not: byId } },
        select: { userId: true, role: { select: { name: true } } },
        take: 500,
      });
      let covered = true;
      for (const m of members) covered = covered && (await this.mayReceive(report, m.userId));
      if (!covered) refused.push(`the role ${members[0]?.role.name ?? ''}`.trim());
      else if (await add({ roleId }))
        for (const m of members) await this.shared(report, m.userId, byId);
    }
    return refused;
  }

  async mayReceive(report: GeneratedReport, userId: string): Promise<boolean> {
    try {
      return await this.access.coversAll(
        await this.scope.actor(report.workspaceId, userId),
        report,
      );
    } catch (err) {
      if (err instanceof HttpException) return false;
      throw err;
    }
  }

  private async shared(report: GeneratedReport, userId: string, byId: string): Promise<void> {
    await this.log(report, 'REPORT_SHARED', byId, { recipientUserId: userId });
    await this.notify(
      report,
      userId,
      'REPORT_SHARED',
      'Report shared with you',
      `${this.shortName(report)} was shared with you.`,
      byId,
    );
  }

  async fail(report: GeneratedReport, code: string, message: string): Promise<void> {
    await this.db.generatedReportRow.deleteMany({ where: { reportId: report.id } });
    await this.db.generatedReport.updateMany({
      where: { id: report.id, status: { in: ['QUEUED', 'PROCESSING'] } },
      data: { status: 'FAILED', stage: null, failureCode: code, failureMessage: message },
    });
    await this.log(report, 'REPORT_GENERATION_FAILED', report.createdById, { code }, 'FAILURE');
    await this.notify(
      report,
      report.createdById,
      'REPORT_FAILED',
      'Report could not be generated',
      `${this.shortName(report)} could not be generated. Open Reports for details.`,
    );
  }

  async cancelled(report: GeneratedReport): Promise<void> {
    await this.db.generatedReportRow.deleteMany({ where: { reportId: report.id } });
    const r = await this.db.generatedReport.updateMany({
      where: { id: report.id, status: { in: ['QUEUED', 'PROCESSING'] } },
      data: { status: 'CANCELLED', stage: null },
    });
    if (!r.count) return;
    await this.log(report, 'REPORT_CANCELLED');
    await this.notify(
      report,
      report.createdById,
      'REPORT_CANCELLED',
      'Report cancelled',
      `${this.shortName(report)} was cancelled.`,
    );
  }

  /** Names never appear for private reports; contents never appear at all. */
  private shortName(r: GeneratedReport): string {
    return r.includesPrivate ? 'Your private report' : `Your ${r.name}`.slice(0, 160);
  }

  async notify(
    r: GeneratedReport,
    recipientUserId: string,
    type: string,
    title: string,
    body: string,
    actorId: string | null = null,
  ): Promise<void> {
    const eventKey =
      type === 'REPORT_SHARED'
        ? 'report.shared'
        : type === 'REPORT_FAILED'
          ? 'report.failed'
          : 'report.generated';
    await this.notifications
      .createNotification({
        recipientUserId,
        workspaceId: r.workspaceId,
        actorId,
        type,
        eventKey,
        sourceModule: 'REPORTS',
        category: 'SYSTEM',
        resourceType: 'report',
        resourceId: r.id,
        title,
        body: type === 'REPORT_SHARED' ? body.replace(/^Your /, '') : body,
        metadata: { reportId: r.id, deepLink: `/reports?report=${r.id}` },
        deduplicationKey: `report:${r.id}:${type}:${recipientUserId}:${r.updatedAt.getTime()}`,
      })
      .catch((e) => this.logger.warn(`Report notification not created: ${(e as Error).message}`));
  }

  /** Only ids, format and counts. Private reports log no description of any kind. */
  async log(
    r: GeneratedReport,
    action: string,
    userId: string = r.createdById,
    metadata: Record<string, unknown> = {},
    result: 'SUCCESS' | 'FAILURE' = 'SUCCESS',
  ): Promise<void> {
    await this.audit.logEvent({
      userId,
      workspaceId: r.workspaceId,
      action,
      resourceType: 'GENERATED_REPORT',
      resourceId: r.id,
      result,
      metadata: r.includesPrivate
        ? { private: true }
        : { reportType: r.reportType, format: r.format, ...metadata },
    });
  }

  async logSettings(
    workspaceId: string,
    userId: string,
    before: object,
    after: object,
  ): Promise<void> {
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'REPORT_SETTINGS_UPDATED',
      resourceType: 'REPORT_SETTINGS',
      resourceId: workspaceId,
      previousValues: { ...before },
      newValues: { ...after },
    });
  }

  async logTemplate(
    workspaceId: string,
    userId: string,
    id: string,
    action: string,
    scope: string,
  ): Promise<void> {
    await this.audit.logEvent({
      userId,
      workspaceId,
      action,
      resourceType: 'REPORT_TEMPLATE',
      resourceId: id,
      metadata: { scope },
    });
  }

  /** Only an image uploaded as this workspace's logo, read from storage. Addresses on the internet are never fetched. */
  private async logo(workspaceId: string): Promise<Buffer | null> {
    try {
      const ws = await this.db.workspace.findUnique({
        where: { id: workspaceId },
        select: { logoUrl: true },
      });
      const id = ws?.logoUrl?.match(/\/files\/assets\/([A-Za-z0-9_-]+)\/download/)?.[1];
      const asset = id
        ? await this.db.storedFileAsset.findFirst({
            where: { id, workspaceId, entityType: 'WORKSPACE_LOGO', deletedAt: null },
          })
        : null;
      if (!asset || asset.sizeBytes > 3_000_000) return null;
      const b = await this.storage.downloadObject(asset);
      const png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const jpg = b[0] === 0xff && b[1] === 0xd8;
      return png || jpg ? b : null;
    } catch {
      return null;
    }
  }

  private async siteLogo(url?: string | null): Promise<Buffer | null> {
    try {
      const id = url?.match(/\/files\/assets\/([A-Za-z0-9_-]+)\/download/)?.[1];
      if (!id) return null;
      const asset = await this.db.storedFileAsset.findFirst({
        where: { id, workspaceId: null, deletedAt: null },
      });
      if (!asset || asset.sizeBytes > 3_000_000) return null;
      const b = await this.storage.downloadObject(asset);
      const png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const jpg = b[0] === 0xff && b[1] === 0xd8;
      return png || jpg ? b : null;
    } catch {
      return null;
    }
  }

  private webBaseUrl(): string {
    return (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
  }

  private async extend(job: ReportGenerationJob): Promise<boolean> {
    const r = await this.db.reportGenerationJob.updateMany({
      where: { id: job.id, lockToken: job.lockToken, status: 'RUNNING' },
      data: { lockedUntil: new Date(Date.now() + limits.leaseMs()) },
    });
    return r.count === 1;
  }

  private async assertAndExtendInTx(
    tx: Prisma.TransactionClient,
    job: ReportGenerationJob,
    deadline: number,
  ): Promise<void> {
    if (Date.now() > deadline) {
      throw new PermanentReportError(
        'REPORT_TIMEOUT',
        'The report took too long. Narrow the filters or the period and try again.',
      );
    }
    const rows = await tx.$queryRaw<Array<{ id: string; cancel_requested: boolean }>>`
      SELECT id, cancel_requested FROM report_generation_jobs
      WHERE id = ${job.id} AND lock_token = ${job.lockToken} AND status = 'RUNNING' FOR UPDATE`;
    if (!rows.length) throw new LeaseLost();
    if (rows[0].cancel_requested) throw new ReportCancelled();
    await tx.reportGenerationJob.update({
      where: { id: job.id },
      data: { lockedUntil: new Date(Date.now() + limits.leaseMs()) },
    });
  }

  private async renew(job: ReportGenerationJob, deadline: number): Promise<void> {
    if (Date.now() > deadline) {
      throw new PermanentReportError(
        'REPORT_TIMEOUT',
        'The report took too long. Narrow the filters or the period and try again.',
      );
    }
    if (!(await this.extend(job))) throw new LeaseLost();
    const row = await this.db.reportGenerationJob.findUnique({
      where: { id: job.id },
      select: { cancelRequested: true },
    });
    if (row?.cancelRequested) throw new ReportCancelled();
  }
}

export { TEMP_PREFIX };
