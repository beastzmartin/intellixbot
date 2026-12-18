import type { ReportDefinition } from '@prisma/client';
import { requestAuthContext } from '../../auth/request-auth-context';
import { MeteringService } from '../../saas/core/metering.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService as DatabaseService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { ActivityFeedService } from '../../activity/services/activity-feed.service';
import { OutboxService } from '../../events/services/outbox.service';
import { EmailService } from '../../invitations/services/email.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import {
  CreateReportDefinitionDto,
  UpdateReportDefinitionDto,
  RunReportDto,
  RunAdhocReportDto,
  ExportReportDto,
  DuplicateReportDto,
  ShareReportDto,
  CreateReportScheduleDto,
  UpdateReportScheduleDto,
  ReportCategory,
  ReportExportFormat,
  ReportFilterQueryDto,
} from '../dto/report.dto';
import {
  ReportQueryEngineService,
} from './report-query-engine.service';
import {
  ReportColumnHeader,
  ReportExportMetadata,
  sanitizeSpreadsheetCell,
  generateSanitizedCsv,
  generateSanitizedExcel,
  generateStructuredPdf,
  generateStructuredPdfUnicode,
} from './report-export.helper';
import * as crypto from 'crypto';

export type { ReportColumnHeader };

export interface ReportResult {
  headers: ReportColumnHeader[];
  rows: Record<string, any>[];
  totalCount: number;
  generatedAt: string;
  summary?: Record<string, any>;
  groups?: any[];
  metadata?: ReportExportMetadata;
  pagination?: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

@Injectable()
export class ReportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportsService.name);
  private schedulerInterval: NodeJS.Timeout | null = null;
  private isProcessingSchedules = false;

  // Export download cache keyed cleanly alongside DB ReportExport verification
  private readonly exportCache = new Map<
    string,
    {
      workspaceId: string;
      reportId?: string;
      userId?: string;
      format?: ReportExportFormat;
      buffer: Buffer;
      mimeType: string;
      fileName: string;
      expiresAt: Date;
    }
  >();

  private readonly engine: ReportQueryEngineService;

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(MeteringService) private readonly metering?: MeteringService;
  @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService;

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() queryEngine?: ReportQueryEngineService,
    @Optional() private readonly configService?: TaskConfigurationService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly activityFeed?: ActivityFeedService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly intellixService?: IntellixService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {
    this.engine =
      queryEngine ||
      new ReportQueryEngineService(
        db,
        authz || ({ can: async () => true, getEffectiveScope: async () => 'ALL' } as any),
        configService,
        devStore,
      );
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }
    this.schedulerInterval = setInterval(() => {
      this.processDueSchedules().catch((err) => {
        this.logger.warn(`Scheduled report poll error: ${err?.message}`);
      });
    }, 60_000);
  }

  onModuleDestroy() {
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }
  }

  public sanitizeSpreadsheetCell(value: any): any {
    return sanitizeSpreadsheetCell(value);
  }

  private safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private formatSavedReport(report: any) {
    return {
      ...report,
      reportType: report.reportType || report.category || 'TASK',
      queryConfig:
        typeof report.queryConfig === 'string'
          ? this.safeJsonParse<Record<string, any>>(report.queryConfig, {})
          : report.queryConfig || {},
      columnsConfig:
        typeof report.columnsConfig === 'string'
          ? this.safeJsonParse<string[] | null>(report.columnsConfig, null)
          : report.columnsConfig ?? null,
      sharedWithUserIds:
        typeof report.sharedWithUserIds === 'string'
          ? this.safeJsonParse<string[]>(report.sharedWithUserIds, [])
          : report.sharedWithUserIds || [],
    };
  }

  private async safeAsync(fn: () => any, fallback: any): Promise<any> {
    try {
      const res = await fn();
      return res ?? fallback;
    } catch {
      return fallback;
    }
  }

  private async emitCrossModuleEvent(
    workspaceId: string,
    userId: string,
    eventType: string,
    resourceId: string,
    title: string,
    description: string,
    metadata?: Record<string, any>,
  ) {
    await this.safeAsync(
      () =>
        this.outbox?.recordEvent?.({
          eventType,
          workspaceId,
          actorId: userId,
          resourceType: 'report',
          resourceId,
          resourceVersion: 1,
          data: { reportId: resourceId, ...metadata },
        }),
      null,
    );

    await this.safeAsync(
      () =>
        this.activityFeed?.recordActivity?.({
          workspaceId,
          actor: { id: userId, displayName: 'Workspace Member' },
          activityType: eventType,
          title,
          description,
          entityType: 'setting',
          entityId: resourceId,
          metadata,
        }),
      null,
    );
  }

  // ============================================================
  // DIRECT ANALYTICS TABS (REAL-TIME WORKSPACE DATA)
  // ============================================================

  async getOverviewAnalytics(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getOverviewAnalytics(workspaceId, userId, query);
  }

  async getTaskAnalytics(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getTaskReport(workspaceId, userId, query);
  }

  async getEmployeePerformance(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getEmployeePerformance(workspaceId, userId, query);
  }

  async getDepartmentPerformance(
    workspaceId: string,
    userId: string,
    query: ReportFilterQueryDto,
  ) {
    return this.engine.getDepartmentPerformance(workspaceId, userId, query);
  }

  async getProjectAnalytics(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getProjectAnalyticsReport(workspaceId, userId, query);
  }

  async getTimeLogAnalytics(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getTimeLogAnalyticsReport(workspaceId, userId, query);
  }

  async getApprovalAnalytics(workspaceId: string, userId: string, query: ReportFilterQueryDto) {
    return this.engine.getApprovalAnalyticsReport(workspaceId, userId, query);
  }

  async getFilterMetadata(workspaceId: string, userId: string) {
    const scopeInfo = await this.engine.resolveUserReportScope(workspaceId, userId);
    return this.engine.getFilterMetadata(workspaceId, scopeInfo);
  }

  // ============================================================
  // SAVED REPORTS LIFECYCLE (CREATE, LIST, UPDATE, DUPLICATE, SHARE)
  // ============================================================

  async createReport(workspaceId: string, userId: string, dto: CreateReportDefinitionDto) {
    await this.entitlements?.assertFeature(workspaceId, 'advanced_reports');
    const scopeInfo = await this.engine.resolveUserReportScope(
      workspaceId,
      userId,
      PermissionKey.REPORT_MANAGE,
    );

    const reportType = (dto.reportType || dto.category || 'TASK').toUpperCase();
    let report: any;
    try {
      report = await this.db.reportDefinition.create({
        data: {
          workspaceId,
          ownerId: userId,
          name: dto.name.trim(),
          description: dto.description || null,
          category: dto.category,
          reportType,
          queryConfig: JSON.stringify(dto.queryConfig || {}),
          columnsConfig: dto.columnsConfig ? JSON.stringify(dto.columnsConfig) : null,
          visibility: dto.visibility || 'WORKSPACE',
          sharedWithUserIds: dto.sharedWithUserIds ? JSON.stringify(dto.sharedWithUserIds) : null,
          isFavorite: dto.isFavorite ?? false,
          isDefault: dto.isDefault ?? false,
        } as any,
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        report = {
          id: this.devStore.nextId('report'),
          workspaceId,
          ownerId: userId,
          name: dto.name.trim(),
          description: dto.description || null,
          category: dto.category,
          reportType,
          queryConfig: JSON.stringify(dto.queryConfig || {}),
          columnsConfig: dto.columnsConfig ? JSON.stringify(dto.columnsConfig) : null,
          visibility: dto.visibility || 'WORKSPACE',
          sharedWithUserIds: dto.sharedWithUserIds ? JSON.stringify(dto.sharedWithUserIds) : null,
          isFavorite: dto.isFavorite ?? false,
          isDefault: dto.isDefault ?? false,
          createdAt: new Date(),
          updatedAt: new Date(),
          owner: { id: userId, displayName: 'Muzammil Khan', email: null },
          schedules: [],
          _count: { runs: 0, exports: 0, schedules: 0 },
        };
        this.devStore.reports.set(report.id, report);
      } else {
        throw err;
      }
    }

    await this.audit.logEvent({
      workspaceId,
      userId,
      resourceType: 'REPORT_DEFINITION',
      resourceId: report.id,
      action: 'REPORT_CREATED',
      metadata: { name: report.name, category: report.category, reportType, scope: scopeInfo.scope },
    });

    await this.emitCrossModuleEvent(
      workspaceId,
      userId,
      'report.created',
      report.id,
      `Report Created: ${report.name}`,
      `Created saved ${reportType} report "${report.name}"`,
      { category: report.category, reportType },
    );

    return this.formatSavedReport(report);
  }

  async listReports(workspaceId: string, userId: string, category?: string) {
    if (this.authz) {
      await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_READ);
    }

    const where: any = {
      workspaceId,
      OR: [
        { visibility: 'WORKSPACE' },
        { ownerId: userId },
      ],
    };

    if (category) {
      where.category = category;
    }

    try {
      const rows = await this.db.reportDefinition.findMany({
        where,
        include: {
          owner: { select: { id: true, displayName: true, email: true } },
          schedules: { select: { id: true, name: true, frequency: true, isActive: true, nextRunAt: true } },
          _count: { select: { runs: true, exports: true, schedules: true } },
        },
        orderBy: [{ isFavorite: 'desc' }, { updatedAt: 'desc' }],
      });

      // Also include reports explicitly shared with this userId via sharedWithUserIds JSON array
      const allShared = await this.db.reportDefinition
        .findMany({
          where: { workspaceId, visibility: 'SHARED' },
          include: {
            owner: { select: { id: true, displayName: true, email: true } },
            schedules: { select: { id: true, name: true, frequency: true, isActive: true, nextRunAt: true } },
            _count: { select: { runs: true, exports: true, schedules: true } },
          },
        })
        .catch(() => []);

      const byId = new Map<string, any>();
      for (const r of rows) byId.set(r.id, this.formatSavedReport(r));
      for (const r of allShared) {
        if (byId.has(r.id)) continue;
        const sharedList = this.safeJsonParse<string[]>((r as any).sharedWithUserIds, []);
        if ((r as any).ownerId === userId || sharedList.includes(userId)) {
          byId.set(r.id, this.formatSavedReport(r));
        }
      }

      return Array.from(byId.values());
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devReports = Array.from(this.devStore.reports.values()).filter((r: any) => {
          if (r.workspaceId !== workspaceId) return false;
          if (category && r.category !== category) return false;
          if (r.visibility === 'WORKSPACE' || r.ownerId === userId) return true;
          if (r.visibility === 'SHARED') {
            const sharedList = this.safeJsonParse<string[]>(r.sharedWithUserIds, []);
            return sharedList.includes(userId);
          }
          return false;
        });
        return devReports.map((r) => this.formatSavedReport(r));
      }
      throw err;
    }
  }

  async getReport(workspaceId: string, reportId: string, userId?: string) {
    let report: any;
    try {
      report = await this.db.reportDefinition.findFirst({
        where: { id: reportId, workspaceId },
        include: {
          owner: { select: { id: true, displayName: true, email: true } },
          runs: { take: 10, orderBy: { startedAt: 'desc' } },
          exports: { take: 5, orderBy: { createdAt: 'desc' } },
          schedules: { orderBy: { createdAt: 'desc' } },
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        report = this.devStore.reports.get(reportId);
        if (!report || report.workspaceId !== workspaceId) {
          throw new NotFoundException(`Report with ID ${reportId} not found`);
        }
      } else {
        throw err;
      }
    }

    if (!report) {
      throw new NotFoundException(`Report with ID ${reportId} not found`);
    }

    if (userId) {
      const sharedUsers = this.safeJsonParse<string[]>((report as any).sharedWithUserIds, []);
      if (report.visibility === 'PRIVATE' && report.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'REPORT_PRIVATE',
          message: 'This report is private to its creator.',
        });
      }
      if (
        report.visibility === 'SHARED' &&
        report.ownerId !== userId &&
        !sharedUsers.includes(userId)
      ) {
        throw new ForbiddenException({
          code: 'REPORT_NOT_SHARED_WITH_USER',
          message: 'You are not in the recipient list for this shared report.',
        });
      }
    }

    return this.formatSavedReport(report);
  }

  async updateReport(
    workspaceId: string,
    reportId: string,
    userId: string,
    dto: UpdateReportDefinitionDto,
  ) {
    const existing = await this.getReport(workspaceId, reportId, userId);
    if (existing.ownerId !== userId && this.authz) {
      await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_MANAGE);
    }

    const updateData: any = {};
    if (dto.name !== undefined) updateData.name = dto.name.trim();
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.category !== undefined) updateData.category = dto.category;
    if (dto.reportType !== undefined) updateData.reportType = dto.reportType.toUpperCase();
    if (dto.queryConfig !== undefined) updateData.queryConfig = JSON.stringify(dto.queryConfig);
    if (dto.columnsConfig !== undefined) updateData.columnsConfig = JSON.stringify(dto.columnsConfig);
    if (dto.visibility !== undefined) updateData.visibility = dto.visibility;
    // PHX-039: a link lives only while the report stays shared. Sharing it again later needs a new link.
    if (dto.visibility !== undefined && (dto.visibility !== 'SHARED' || existing.visibility !== 'SHARED')) {
      updateData.shareToken = null;
    }
    if (dto.sharedWithUserIds !== undefined) {
      updateData.sharedWithUserIds = JSON.stringify(dto.sharedWithUserIds);
    }
    if (dto.isFavorite !== undefined) updateData.isFavorite = dto.isFavorite;
    if (dto.isDefault !== undefined) updateData.isDefault = dto.isDefault;

    const updated = await this.db.reportDefinition.update({
      where: { id: reportId },
      data: updateData,
    });

    await this.audit.logEvent({
      workspaceId,
      userId,
      resourceType: 'REPORT_DEFINITION',
      resourceId: reportId,
      action: 'REPORT_UPDATED',
      metadata: { updatedFields: Object.keys(updateData) },
    });

    return this.formatSavedReport(updated);
  }

  async duplicateReport(
    workspaceId: string,
    reportId: string,
    userId: string,
    dto?: DuplicateReportDto,
  ) {
    const source = await this.getReport(workspaceId, reportId, userId);
    return this.createReport(workspaceId, userId, {
      name: dto?.name?.trim() || `${source.name} (Copy)`,
      description: source.description || undefined,
      category: source.category as ReportCategory,
      reportType: source.reportType,
      queryConfig: source.queryConfig,
      columnsConfig: source.columnsConfig || undefined,
      visibility: 'PRIVATE',
      isFavorite: false,
    });
  }

  async shareReport(
    workspaceId: string,
    reportId: string,
    userId: string,
    dto: ShareReportDto,
  ) {
    const existing = await this.getReport(workspaceId, reportId, userId);
    if (existing.ownerId !== userId && this.authz) {
      await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_MANAGE);
    }

    // PHX-039: a link exists only for a SHARED report. Enabling a link sets SHARED visibility (an explicit
    // non-SHARED visibility in the same request is rejected). Disabling the link (generateShareLink: false)
    // revokes the token. Leaving the flag out keeps the current link state.
    if (dto.generateShareLink && dto.visibility && dto.visibility !== 'SHARED') {
      throw new BadRequestException({
        code: 'SHARE_REQUIRES_SHARED_VISIBILITY',
        message: 'A share link can only be enabled for a report with SHARED visibility.',
      });
    }
    // A token left over from an earlier sharing is not taken up again: whoever held it was shut out.
    const visibility = dto.generateShareLink ? 'SHARED' : dto.visibility || existing.visibility;
    const liveToken = existing.visibility === 'SHARED' && visibility === 'SHARED' ? existing.shareToken : null;
    const shareToken: string | null =
      dto.generateShareLink === undefined
        ? liveToken
        : dto.generateShareLink
          ? liveToken || crypto.randomBytes(16).toString('hex')
          : null;

    const updated = await this.db.reportDefinition.update({
      where: { id: reportId },
      data: {
        ...(dto.generateShareLink ? { visibility: 'SHARED' } : dto.visibility ? { visibility: dto.visibility } : {}),
        ...(dto.sharedWithUserIds !== undefined
          ? { sharedWithUserIds: JSON.stringify(dto.sharedWithUserIds) }
          : {}),
        shareToken,
      } as any,
    });

    // Notify newly added internal recipients inside workspace
    if (dto.sharedWithUserIds?.length && this.notificationsService) {
      for (const targetUid of dto.sharedWithUserIds) {
        if (targetUid === userId) continue;
        await this.safeAsync(
          () =>
            this.notificationsService!.createNotification({
              recipientUserId: targetUid,
              workspaceId,
              actorId: userId,
              type: 'REPORT_SHARED',
              eventKey: 'report.shared',
              sourceModule: 'REPORTS',
              category: 'REPORT',
              resourceType: 'report',
              resourceId: reportId,
              title: `Report Shared: ${existing.name}`,
              body: `A workspace report "${existing.name}" has been shared with you.`,
              metadata: { reportId },
              deduplicationKey: `${targetUid}:report_shared:${reportId}:${Date.now()}`,
            }),
          null,
        );
      }
    }

    return {
      ...this.formatSavedReport(updated),
      shareUrl: shareToken ? `/reports?shared=${shareToken}` : null,
    };
  }

  async getSharedReportByToken(workspaceId: string, shareToken: string, userId: string) {
    await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_READ);
    // PHX-039: the token alone is not enough. The report must still be SHARED right now (a private or
    // workspace-only report, or a revoked link, matches nothing). Every refusal returns the same neutral
    // response, so the link holder cannot tell a private report from a missing one.
    const report = await this.db.reportDefinition.findFirst({
      where: { workspaceId, shareToken, visibility: 'SHARED' },
    });
    const neutralUnavailable = () =>
      new NotFoundException({
        code: 'SHARED_REPORT_NOT_FOUND',
        message: 'Shared report not found in this workspace.',
      });
    if (!report) throw neutralUnavailable();
    const formatted = this.formatSavedReport(report);
    if (
      formatted.visibility === 'SHARED' &&
      formatted.ownerId !== userId &&
      formatted.sharedWithUserIds.length > 0 &&
      !formatted.sharedWithUserIds.includes(userId)
    ) {
      throw neutralUnavailable();
    }
    // The link was checked above. The figures themselves are still limited to what this reader may see.
    const executed = await this.runReport(workspaceId, formatted.id, userId, undefined, report);
    return { report: formatted, execution: executed };
  }

  async deleteReport(workspaceId: string, reportId: string, userId: string) {
    const existing = await this.getReport(workspaceId, reportId, userId);
    if (existing.ownerId !== userId && this.authz) {
      await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_MANAGE);
    }

    await this.db.reportDefinition.delete({ where: { id: reportId } });

    await this.audit.logEvent({
      workspaceId,
      userId,
      resourceType: 'REPORT_DEFINITION',
      resourceId: reportId,
      action: 'REPORT_DELETED',
      metadata: { reportId },
    });

    return { success: true, message: `Report ${reportId} deleted successfully` };
  }

  /**
   * Standard built-in analytical presets (synced to real database queries)
   */
  getStandardReports(workspaceId: string) {
    return [
      {
        id: 'std-task-summary',
        workspaceId,
        name: 'Task Status, Priority & SLA Summary',
        description:
          'Complete task lifecycle breakdown including on-time delivery, overdue tasks, checklists, and approval waits.',
        category: ReportCategory.TASK,
        reportType: 'TASK',
        queryConfig: { datePreset: 'THIS_MONTH', groupBy: 'status' },
        isBuiltin: true,
      },
      {
        id: 'std-employee-performance',
        workspaceId,
        name: 'Employee Performance & Workload Report',
        description:
          'Transparent employee delivery metrics paired with Free/Balanced/Busy/Overloaded thresholds and task hours.',
        category: ReportCategory.EMPLOYEE,
        reportType: 'EMPLOYEE',
        queryConfig: { datePreset: 'THIS_MONTH' },
        isBuiltin: true,
      },
      {
        id: 'std-dept-progress',
        workspaceId,
        name: 'Department Progress & Contribution Report',
        description:
          'Department task volumes, completion & on-time rates, member workload mix, and approval queue load.',
        category: ReportCategory.DEPARTMENT,
        reportType: 'DEPARTMENT',
        queryConfig: { datePreset: 'THIS_MONTH' },
        isBuiltin: true,
      },
      {
        id: 'std-project-health',
        workspaceId,
        name: 'Project Delivery, Milestones & Budgeted Hours',
        description:
          'Synchronized project completion %, estimated vs actual task hours, milestones, and client sign-off status.',
        category: ReportCategory.PROJECT,
        reportType: 'PROJECT',
        queryConfig: { datePreset: 'THIS_MONTH' },
        isBuiltin: true,
      },
      {
        id: 'std-time-tracking',
        workspaceId,
        name: 'Task Time Log & Estimate Variance Report',
        description:
          'Recorded vs approved task working hours across AUTO, TIMER, and MANUAL sessions (separate from HR attendance).',
        category: ReportCategory.TIME_LOG,
        reportType: 'TIME_LOG',
        queryConfig: { datePreset: 'THIS_MONTH' },
        isBuiltin: true,
      },
      {
        id: 'std-approvals',
        workspaceId,
        name: 'Approval Workflow Turnaround & SLA',
        description:
          'Turnaround durations, pending queues, revision/rejection rates, and stage bottlenecks across approvals.',
        category: ReportCategory.APPROVAL,
        reportType: 'APPROVAL',
        queryConfig: { datePreset: 'THIS_MONTH' },
        isBuiltin: true,
      },
    ];
  }

  /**
   * Executes a custom ad-hoc configuration from the Report Builder without requiring persistence first.
   */
  async runAdhocReport(workspaceId: string, userId: string, dto: RunAdhocReportDto) {
    const startTime = Date.now();
    const reportType = (dto.reportType || 'TASK').toUpperCase();
    const result = await this.executeByReportType(workspaceId, userId, reportType, dto);

    return {
      runId: null,
      reportName: dto.title || `Custom ${reportType} Report`,
      category: reportType,
      reportType,
      durationMs: Date.now() - startTime,
      result,
    };
  }

  /**
   * Runs a saved or built-in standard report and logs ReportRun history.
   */
  async runReport(workspaceId: string, reportId: string, userId: string, runDto?: RunReportDto, authorized?: ReportDefinition) {
    const startTime = Date.now();
    let report: any;

    if (reportId.startsWith('std-')) {
      const standards = this.getStandardReports(workspaceId);
      report = standards.find((s) => s.id === reportId);
      if (!report) throw new NotFoundException(`Standard report ${reportId} not found`);
    } else {
      report = authorized ?? (await this.getReport(workspaceId, reportId, userId));
    }

    const baseConfig = this.formatSavedReport(report).queryConfig || {};
    const mergedFilters: ReportFilterQueryDto = {
      ...baseConfig,
      ...(runDto?.filterOverrides || {}),
      ...(runDto?.page ? { page: runDto.page } : {}),
      ...(runDto?.pageSize ? { pageSize: runDto.pageSize } : {}),
      ...(runDto?.limit ? { pageSize: runDto.limit } : {}),
      ...(runDto?.sortBy ? { sortBy: runDto.sortBy } : {}),
      ...(runDto?.sortOrder ? { sortOrder: runDto.sortOrder } : {}),
    };

    const reportType = (
      mergedFilters.reportType ||
      report.reportType ||
      report.category ||
      'TASK'
    ).toUpperCase();

    const result = await this.executeByReportType(
      workspaceId,
      userId,
      reportType,
      mergedFilters,
      report.columnsConfig,
      report.name,
    );

    const durationMs = Date.now() - startTime;

    let runId: string | null = null;
    if (!reportId.startsWith('std-')) {
      const run = await this.db.reportRun.create({
        data: {
          reportId,
          workspaceId,
          triggeredById: userId,
          status: 'COMPLETED',
          durationMs,
          rowCount: result.totalCount,
          completedAt: new Date(),
        },
      });
      runId = run.id;
      await this.safeAsync(
        () =>
          this.db.reportDefinition.update({
            where: { id: reportId },
            data: { lastRunAt: new Date() } as any,
          }),
        null,
      );
    }

    return {
      runId,
      reportName: report.name,
      category: report.category,
      reportType,
      durationMs,
      result,
    };
  }

  private async executeByReportType(
    workspaceId: string,
    userId: string,
    reportType: string,
    filters: ReportFilterQueryDto,
    columnsConfig?: string[] | null,
    reportName?: string,
  ): Promise<ReportResult> {
    const scopeInfo = await this.engine.resolveUserReportScope(
      workspaceId,
      userId,
      PermissionKey.REPORT_READ,
    );
    const userRecord = await this.safeAsync(
      () => this.db.user?.findUnique?.({ where: { id: userId }, select: { displayName: true } }),
      null,
    );

    let data: any;

    switch (reportType) {
      case 'OVERVIEW': {
        const ov = await this.engine.getOverviewAnalytics(workspaceId, userId, filters);
        const taskData = await this.engine.getTaskReport(workspaceId, userId, filters, scopeInfo);
        data = {
          ...taskData,
          summary: ov.summary,
          charts: ov.charts,
          comparisons: ov.comparisons,
        };
        break;
      }
      case 'EMPLOYEE':
        data = await this.engine.getEmployeePerformance(workspaceId, userId, filters, scopeInfo);
        break;
      case 'DEPARTMENT':
        data = await this.engine.getDepartmentPerformance(workspaceId, userId, filters);
        break;
      case 'PROJECT':
        data = await this.engine.getProjectAnalyticsReport(workspaceId, userId, filters, scopeInfo);
        break;
      case 'TIME_LOG':
      case 'TIME_TRACKING':
        data = await this.engine.getTimeLogAnalyticsReport(workspaceId, userId, filters);
        break;
      case 'APPROVAL':
        data = await this.engine.getApprovalAnalyticsReport(workspaceId, userId, filters);
        break;
      case 'TASK':
      case 'CUSTOM':
      default:
        data = await this.engine.getTaskReport(workspaceId, userId, filters, scopeInfo);
        break;
    }

    // Apply optional column projection while maintaining typed header labels
    let headers: ReportColumnHeader[] = data.headers || [];
    if (Array.isArray(columnsConfig) && columnsConfig.length > 0) {
      const colSet = new Set(columnsConfig);
      const projected = headers.filter((h) => colSet.has(h.key));
      if (projected.length > 0) headers = projected;
    }

    const allRows: Record<string, any>[] = data.allRows || data.rows || [];
    const paginatedRows: Record<string, any>[] = data.rows || [];
    const generatedAt = new Date().toISOString();

    const metadata: ReportExportMetadata = {
      reportName: reportName || `${reportType} Report`,
      reportType,
      workspaceName: scopeInfo.workspaceName,
      dateRangeLabel: data.dateRange?.label || filters.datePreset || 'All Time',
      appliedFiltersSummary: this.engine.formatAppliedFiltersSummary(filters),
      generatedAt,
      generatedBy: userRecord?.displayName || 'Workspace Member',
      totalRows: allRows.length,
    };

    return {
      headers,
      rows: paginatedRows,
      totalCount: allRows.length,
      generatedAt,
      summary: data.summary,
      groups: data.groups,
      pagination: data.pagination,
      metadata,
    };
  }

  private async assertExportPermission(
    workspaceId: string,
    userId: string,
    format?: ReportExportFormat,
  ) {
    if (!this.authz) return;
    const formatPerm =
      format === ReportExportFormat.CSV
        ? PermissionKey.REPORTS_EXPORT_CSV
        : format === ReportExportFormat.PDF
          ? PermissionKey.REPORTS_EXPORT_PDF
          : PermissionKey.REPORTS_EXPORT_XLSX;
    const checks = await Promise.all([
      this.authz.can(userId, PermissionKey.REPORTS_EXPORT, { workspaceId }).catch(() => false),
      this.authz.can(userId, formatPerm, { workspaceId }).catch(() => false),
    ]);
    if (!checks.some(Boolean)) {
      throw new ForbiddenException({
        code: 'REPORT_EXPORT_FORBIDDEN',
        message: 'You do not have permission to export workspace reports.',
      });
    }
  }

  async exportAdhocReport(workspaceId: string, userId: string, exportDto: ExportReportDto) {
    return this.exportReport(workspaceId, 'std-task-summary', userId, exportDto);
  }

  async exportReport(
    workspaceId: string,
    reportId: string,
    userId: string,
    exportDto: ExportReportDto,
  ) {
    await this.assertExportPermission(workspaceId, userId, exportDto.format);

    const effectiveOverrides: Record<string, any> = {
      ...(exportDto.filterOverrides || {}),
      ...(exportDto.reportType ? { reportType: exportDto.reportType } : {}),
      page: 1,
      pageSize: 500,
    };

    let runResult: any;
    if (reportId === 'adhoc') {
      runResult = await this.runAdhocReport(workspaceId, userId, {
        ...(effectiveOverrides as any),
        title: exportDto.reportName,
        reportType: exportDto.reportType || effectiveOverrides.reportType || 'TASK',
      });
    } else {
      runResult = await this.runReport(workspaceId, reportId, userId, {
        filterOverrides: effectiveOverrides,
        page: 1,
        pageSize: 500,
      });
    }

    await this.entitlements?.assertCapacity(workspaceId, 'report_exports');
    const reportName = exportDto.reportName || runResult.reportName || 'Workspace Report';
    const { headers, rows, metadata } = runResult.result;
    const rawSiteName = await this.safeAsync(
      () => this.platformSettings?.get?.('branding.appName'),
      null,
    );
    const siteName =
      typeof rawSiteName === 'string' && rawSiteName.trim() ? rawSiteName.trim() : 'IntellixBot';
    const effectiveMeta: ReportExportMetadata = {
      ...(metadata || {
        reportName,
        reportType: runResult.reportType || runResult.category || 'TASK',
        workspaceName: 'Workspace',
        dateRangeLabel: effectiveOverrides.datePreset || 'Current Period',
        appliedFiltersSummary: this.engine.formatAppliedFiltersSummary(effectiveOverrides),
        generatedAt: new Date().toISOString(),
        generatedBy: userId,
        totalRows: rows.length,
      }),
      siteName,
    };

    const format = exportDto.format;
    const safeReportName = reportName.replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const ext =
      format === ReportExportFormat.CSV
        ? 'csv'
        : format === ReportExportFormat.PDF
          ? 'pdf'
          : 'xlsx';
    const fileName = `${safeReportName}_${timestamp}.${ext}`;

    let buffer: Buffer;
    let mimeType: string;

    if (format === ReportExportFormat.CSV) {
      buffer = generateSanitizedCsv(headers, rows, effectiveMeta);
      mimeType = 'text/csv; charset=utf-8';
    } else if (format === ReportExportFormat.PDF) {
      buffer = await generateStructuredPdfUnicode(headers, rows, effectiveMeta);
      mimeType = 'application/pdf';
    } else {
      buffer = await generateSanitizedExcel(reportName, headers, rows, effectiveMeta);
      mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }

    const downloadToken = crypto.randomBytes(24).toString('hex');
    await this.metering?.record(workspaceId, 'report_exports', `export:${crypto.createHash('sha256').update(downloadToken).digest('hex')}`);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    this.exportCache.set(downloadToken, {
      workspaceId,
      reportId,
      userId,
      format,
      buffer,
      mimeType,
      fileName,
      expiresAt,
    });

    let exportId: string | null = null;
    if (!reportId.startsWith('std-') && reportId !== 'adhoc') {
      const rec = await this.safeAsync(
        () =>
          this.db.reportExport?.create?.({
            data: {
              reportId,
              runId: runResult.runId,
              workspaceId,
              exportedById: userId,
              format,
              fileName,
              fileSizeBytes: buffer.length,
              metadataJson: JSON.stringify(effectiveMeta),
              downloadToken,
              expiresAt,
            } as any,
          }),
        null,
      );
      exportId = rec?.id || null;
    }

    await this.safeAsync(
      () =>
        this.audit?.logEvent?.({
          workspaceId,
          userId,
          resourceType: 'REPORT_EXPORT',
          resourceId: exportId || reportId,
          action: 'REPORT_EXPORTED',
          metadata: { format, fileName, rowCount: rows.length },
        }),
      null,
    );

    await this.emitCrossModuleEvent(
      workspaceId,
      userId,
      'report.exported',
      exportId || reportId,
      `Report Exported (${format})`,
      `Exported "${reportName}" (${rows.length} rows) as ${format}`,
      { format, fileName },
    );

    return {
      exportId,
      fileName,
      format,
      fileSizeBytes: buffer.length,
      metadata: effectiveMeta,
      downloadToken,
      downloadUrl: `/api/v1/workspaces/${workspaceId}/reports/${reportId}/exports/${downloadToken}/download`,
      expiresAt,
    };
  }

  async getExportDownload(
    downloadToken: string,
    workspaceId?: string,
    userId?: string,
    reportId?: string,
  ) {
    const cached = this.exportCache.get(downloadToken);
    if (cached) {
      if (workspaceId && cached.workspaceId !== workspaceId) {
        throw new ForbiddenException({
          code: 'EXPORT_TENANT_MISMATCH',
          message: 'Export token does not belong to this workspace.',
        });
      }
      // Every download token belongs strictly to its authorized generating user
      if (userId && (!cached.userId || cached.userId !== userId)) {
        throw new NotFoundException('Download token not found or expired');
      }
      if (userId && cached.format) {
        await this.assertExportPermission(cached.workspaceId, userId, cached.format);
      }
      if (reportId && cached.reportId && cached.reportId !== reportId) {
        throw new NotFoundException('Download token not found or expired');
      }
      if (cached.expiresAt < new Date()) {
        this.exportCache.delete(downloadToken);
        throw new BadRequestException('Download token has expired');
      }
      // PHX-039: a file made while the report was shared is no way back in after it was closed
      if (userId && cached.reportId && cached.reportId !== 'adhoc' && !cached.reportId.startsWith('std-')) {
        await this.getReport(cached.workspaceId, cached.reportId, userId).catch(() => {
          throw new NotFoundException('Download token not found or expired');
        });
      }
      return cached;
    }

    const dbExport = await this.db.reportExport.findUnique({
      where: { downloadToken },
    });

    if (!dbExport || dbExport.expiresAt < new Date()) {
      throw new NotFoundException('Download token not found or expired');
    }
    if (workspaceId && dbExport.workspaceId !== workspaceId) {
      throw new ForbiddenException({
        code: 'EXPORT_TENANT_MISMATCH',
        message: 'Export token does not belong to this workspace.',
      });
    }
    if (userId && dbExport.exportedById && dbExport.exportedById !== userId) {
      throw new NotFoundException('Download token not found or expired');
    }

    throw new NotFoundException('File buffer expired from cache. Please re-generate the export.');
  }

  // ============================================================
  // SCHEDULED REPORTS (DAILY / WEEKLY / MONTHLY -> EMAIL / WHATSAPP / IN-APP)
  // ============================================================

  computeNextScheduleRun(
    frequency: string,
    hour = 9,
    minute = 0,
    dayOfWeek?: number | null,
    dayOfMonth?: number | null,
    from = new Date(),
  ): Date {
    const next = new Date(from.getTime());
    next.setSeconds(0, 0);
    next.setHours(hour, minute, 0, 0);

    const freq = (frequency || 'WEEKLY').toUpperCase();
    if (freq === 'DAILY') {
      if (next <= from) next.setDate(next.getDate() + 1);
      return next;
    }

    if (freq === 'MONTHLY') {
      const targetDom = Math.min(28, Math.max(1, dayOfMonth || 1));
      next.setDate(targetDom);
      if (next <= from) {
        next.setMonth(next.getMonth() + 1);
        next.setDate(targetDom);
      }
      return next;
    }

    // WEEKLY default
    const targetDow = dayOfWeek !== undefined && dayOfWeek !== null ? dayOfWeek : 1; // Monday
    const currentDow = next.getDay();
    let deltaDays = (targetDow - currentDow + 7) % 7;
    if (deltaDays === 0 && next <= from) deltaDays = 7;
    next.setDate(next.getDate() + deltaDays);
    return next;
  }

  private buildCronExpression(
    frequency: string,
    hour = 9,
    minute = 0,
    dayOfWeek?: number | null,
    dayOfMonth?: number | null,
    explicitCron?: string,
  ): string {
    if (explicitCron?.trim()) return explicitCron.trim();
    const freq = (frequency || 'WEEKLY').toUpperCase();
    if (freq === 'DAILY') return `${minute} ${hour} * * *`;
    if (freq === 'MONTHLY') return `${minute} ${hour} ${dayOfMonth || 1} * *`;
    return `${minute} ${hour} * * ${dayOfWeek ?? 1}`;
  }

  private formatSchedule(row: any) {
    return {
      ...row,
      recipients: this.safeJsonParse<string[]>(row.recipients, []),
      channels: this.safeJsonParse<string[]>(row.channels, ['IN_APP']),
      filterConfig: row.filterConfig ? this.safeJsonParse<Record<string, any>>(row.filterConfig, {}) : null,
    };
  }

  async listSchedules(workspaceId: string, userId: string, reportId?: string) {
    await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_READ);
    try {
      const schedules = await this.db.reportSchedule.findMany({
        where: {
          workspaceId,
          ...(reportId ? { reportId } : {}),
        },
        include: {
          report: {
            select: {
              id: true,
              name: true,
              category: true,
              reportType: true,
              ownerId: true,
              visibility: true,
              sharedWithUserIds: true,
            },
          },
          deliveries: { take: 5, orderBy: { deliveredAt: 'desc' } },
        },
        orderBy: { createdAt: 'desc' },
      });
      const visible = schedules.filter((s: any) => {
        if (s.createdById === userId) return true;
        const rep = s.report;
        if (!rep) return false;
        if (rep.ownerId === userId) return true;
        if (rep.visibility === 'WORKSPACE') return true;
        if (rep.visibility === 'SHARED') {
          return this.safeJsonParse<string[]>(rep.sharedWithUserIds, []).includes(userId);
        }
        return false;
      });
      return visible.map((s) => this.formatSchedule(s));
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devSchedules = Array.from(this.devStore.reportSchedules.values()).filter(
          (s: any) => s.workspaceId === workspaceId && (!reportId || s.reportId === reportId),
        );
        return devSchedules.map((s) => this.formatSchedule(s));
      }
      throw err;
    }
  }

  async createSchedule(
    workspaceId: string,
    reportId: string,
    userId: string,
    dto: CreateReportScheduleDto,
  ) {
    const scopeInfo = await this.engine.resolveUserReportScope(
      workspaceId,
      userId,
      PermissionKey.REPORT_MANAGE,
    );
    await this.getReport(workspaceId, reportId, userId);

    const frequency = dto.frequency || 'WEEKLY';
    const hour = dto.hour ?? 9;
    const minute = dto.minute ?? 0;
    const timezone = dto.timezone || scopeInfo.workspaceTimezone || 'UTC';
    const cronExpression = this.buildCronExpression(
      frequency,
      hour,
      minute,
      dto.dayOfWeek,
      dto.dayOfMonth,
      dto.cronExpression,
    );
    const nextRunAt = this.computeNextScheduleRun(
      frequency,
      hour,
      minute,
      dto.dayOfWeek,
      dto.dayOfMonth,
    );

    let created: any;
    try {
      created = await this.db.reportSchedule.create({
        data: {
          workspaceId,
          reportId,
          createdById: userId,
          name: dto.name.trim(),
          frequency,
          dayOfWeek: dto.dayOfWeek ?? null,
          dayOfMonth: dto.dayOfMonth ?? null,
          hour,
          minute,
          timezone,
          cronExpression,
          recipients: JSON.stringify(dto.recipients?.length ? dto.recipients : [userId]),
          channels: JSON.stringify(dto.channels?.length ? dto.channels : ['IN_APP', 'EMAIL']),
          format: dto.format || ReportExportFormat.PDF,
          filterConfig: dto.filterConfig ? JSON.stringify(dto.filterConfig) : null,
          isActive: dto.isActive ?? true,
          nextRunAt,
        } as any,
        include: {
          report: { select: { id: true, name: true, category: true, reportType: true } },
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        created = {
          id: this.devStore.nextId('rsched'),
          workspaceId,
          reportId,
          createdById: userId,
          name: dto.name.trim(),
          frequency,
          dayOfWeek: dto.dayOfWeek ?? null,
          dayOfMonth: dto.dayOfMonth ?? null,
          hour,
          minute,
          timezone,
          cronExpression,
          recipients: JSON.stringify(dto.recipients?.length ? dto.recipients : [userId]),
          channels: JSON.stringify(dto.channels?.length ? dto.channels : ['IN_APP', 'EMAIL']),
          format: dto.format || ReportExportFormat.PDF,
          filterConfig: dto.filterConfig ? JSON.stringify(dto.filterConfig) : null,
          isActive: dto.isActive ?? true,
          nextRunAt,
          createdAt: new Date(),
          updatedAt: new Date(),
          report: { id: reportId, name: 'Report', category: 'TASK', reportType: 'TASK' },
          deliveries: [],
        };
        this.devStore.reportSchedules.set(created.id, created);
      } else {
        throw err;
      }
    }

    await this.audit.logEvent({
      workspaceId,
      userId,
      resourceType: 'REPORT_SCHEDULE',
      resourceId: created.id,
      action: 'REPORT_SCHEDULE_CREATED',
      metadata: { reportId, frequency, channels: dto.channels },
    });

    return this.formatSchedule(created);
  }

  async updateSchedule(
    workspaceId: string,
    scheduleId: string,
    userId: string,
    dto: UpdateReportScheduleDto,
  ) {
    await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_MANAGE);
    let existing: any;
    try {
      existing = await this.db.reportSchedule.findFirst({
        where: { id: scheduleId, workspaceId },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        existing = this.devStore.reportSchedules.get(scheduleId);
      } else {
        throw err;
      }
    }
    if (!existing) {
      throw new NotFoundException(`Report schedule ${scheduleId} not found`);
    }

    const frequency = dto.frequency || (existing as any).frequency || 'WEEKLY';
    const hour = dto.hour ?? (existing as any).hour ?? 9;
    const minute = dto.minute ?? (existing as any).minute ?? 0;
    const dayOfWeek = dto.dayOfWeek !== undefined ? dto.dayOfWeek : (existing as any).dayOfWeek;
    const dayOfMonth = dto.dayOfMonth !== undefined ? dto.dayOfMonth : (existing as any).dayOfMonth;

    const dataPayload: any = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.frequency !== undefined ? { frequency } : {}),
      ...(dto.dayOfWeek !== undefined ? { dayOfWeek } : {}),
      ...(dto.dayOfMonth !== undefined ? { dayOfMonth } : {}),
      ...(dto.hour !== undefined ? { hour } : {}),
      ...(dto.minute !== undefined ? { minute } : {}),
      ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
      cronExpression: this.buildCronExpression(
        frequency,
        hour,
        minute,
        dayOfWeek,
        dayOfMonth,
        dto.cronExpression,
      ),
      nextRunAt: this.computeNextScheduleRun(frequency, hour, minute, dayOfWeek, dayOfMonth),
      ...(dto.format !== undefined ? { format: dto.format } : {}),
      ...(dto.recipients !== undefined ? { recipients: JSON.stringify(dto.recipients) } : {}),
      ...(dto.channels !== undefined ? { channels: JSON.stringify(dto.channels) } : {}),
      ...(dto.filterConfig !== undefined
        ? { filterConfig: dto.filterConfig ? JSON.stringify(dto.filterConfig) : null }
        : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
    };

    let updated: any;
    try {
      updated = await this.db.reportSchedule.update({
        where: { id: scheduleId },
        data: dataPayload,
        include: {
          report: { select: { id: true, name: true, category: true, reportType: true } },
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devSched = this.devStore.reportSchedules.get(scheduleId);
        if (devSched) {
          Object.assign(devSched, dataPayload, { updatedAt: new Date() });
          updated = devSched;
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    return this.formatSchedule(updated);
  }

  async deleteSchedule(workspaceId: string, scheduleId: string, userId: string) {
    await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_MANAGE);
    try {
      const existing = await this.db.reportSchedule.findFirst({
        where: { id: scheduleId, workspaceId },
      });
      if (!existing) {
        throw new NotFoundException(`Report schedule ${scheduleId} not found`);
      }
      await this.db.reportSchedule.delete({ where: { id: scheduleId } });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.reportSchedules.delete(scheduleId);
      } else {
        throw err;
      }
    }
    return { success: true };
  }

  async listScheduleDeliveries(workspaceId: string, scheduleId: string, userId: string) {
    await this.engine.resolveUserReportScope(workspaceId, userId, PermissionKey.REPORT_READ);
    const schedule = await this.db.reportSchedule.findFirst({
      where: { id: scheduleId, workspaceId },
      select: { id: true, reportId: true, createdById: true },
    });
    if (!schedule) {
      throw new NotFoundException(`Report schedule ${scheduleId} not found`);
    }
    if (schedule.createdById !== userId) {
      await this.getReport(workspaceId, schedule.reportId, userId);
    }
    return (this.db as any).reportScheduleDelivery.findMany({
      where: { workspaceId, scheduleId },
      orderBy: { deliveredAt: 'desc' },
      take: 50,
    });
  }

  async runScheduleNow(workspaceId: string, scheduleId: string, actorUserId?: string) {
    const schedule = await this.db.reportSchedule.findFirst({
      where: { id: scheduleId, workspaceId },
      include: {
        report: true,
      },
    });
    if (!schedule) {
      throw new NotFoundException(`Report schedule ${scheduleId} not found`);
    }

    if (actorUserId) {
      await this.engine.resolveUserReportScope(workspaceId, actorUserId, PermissionKey.REPORT_MANAGE);
    }

    const formatted = this.formatSchedule(schedule);
    const runnerId = actorUserId || schedule.createdById;
    const filterOverrides = formatted.filterConfig || {};
    const scheduleFormat = (schedule.format || 'PDF') as ReportExportFormat;

    const workspace = await this.safeAsync(
      () => this.db.workspace?.findUnique?.({ where: { id: workspaceId }, select: { name: true } }),
      null,
    );
    const workspaceName = workspace?.name || 'Workspace';
    const reportName = (schedule as any).report?.name || schedule.name;
    const reportUrl = `${process.env.APP_WEB_URL || 'http://localhost:3000'}/reports?reportId=${schedule.reportId}`;

    // Resolve recipient profiles from workspace active memberships + raw email/phone targets
    const recipientIdentifiers: string[] = formatted.recipients || [];
    const memberships = await this.safeAsync(
      () =>
        this.db.workspaceMembership?.findMany?.({
          where: { workspaceId, status: 'ACTIVE' },
          include: {
            user: { select: { id: true, displayName: true, email: true, phoneNumber: true } },
          },
        }),
      [],
    );

    const perRecipientExport = new Map<
      string,
      { ok: true; exportRes: any } | { ok: false; error: string }
    >();
    const deliveries: any[] = [];
    const channels: string[] = formatted.channels?.length ? formatted.channels : ['IN_APP'];

    for (const target of recipientIdentifiers) {
      const memberMatch = memberships.find(
        (m: any) =>
          m.userId === target ||
          m.user?.email?.toLowerCase() === String(target).toLowerCase() ||
          m.user?.phoneNumber === target,
      );

      const targetUserId = memberMatch?.userId || null;
      const targetEmail =
        memberMatch?.user?.email || (String(target).includes('@') ? String(target) : null);
      const targetPhone =
        memberMatch?.user?.phoneNumber || (/^\+?[0-9]{8,15}$/.test(String(target)) ? String(target) : null);
      const targetName = memberMatch?.user?.displayName || String(target);

      let recipientResult: { ok: true; exportRes: any } | { ok: false; error: string };
      if (!targetUserId) {
        recipientResult = {
          ok: false,
          error:
            'External recipients without an authorized workspace membership cannot receive scoped scheduled reports.',
        };
      } else {
        const cachedForUser = perRecipientExport.get(targetUserId);
        if (cachedForUser) {
          recipientResult = cachedForUser;
        } else {
          try {
            // Generate strictly within THIS recipient's authorized data scope and report permissions
            const exportRes = await this.exportReport(workspaceId, schedule.reportId, targetUserId, {
              format: scheduleFormat,
              filterOverrides,
            });
            recipientResult = { ok: true, exportRes };
          } catch (err: any) {
            recipientResult = {
              ok: false,
              error: err?.message || 'Recipient lacks permission to view or export this report.',
            };
          }
          perRecipientExport.set(targetUserId, recipientResult);
        }
      }

      const recipientExport = recipientResult.ok ? recipientResult.exportRes : null;
      const summaryText = recipientExport
        ? `${recipientExport.metadata.totalRows} rows compiled (${recipientExport.metadata.dateRangeLabel}). Format: ${recipientExport.format}.`
        : '';

      for (const ch of channels) {
        let status: 'SENT' | 'FAILED' | 'CONFIGURATION_ERROR' = 'SENT';
        let errorMessage: string | null = null;

        if (!recipientResult.ok || !recipientExport) {
          status = 'FAILED';
          errorMessage = recipientResult.ok ? 'Export unavailable.' : recipientResult.error;
        } else if (ch === 'IN_APP') {
          if (targetUserId && this.notificationsService) {
            await this.notificationsService
              .createNotification({
                recipientUserId: targetUserId,
                workspaceId,
                actorId: null,
                type: 'REPORT_SCHEDULE_DELIVERED',
                eventKey: 'report.scheduled_sent',
                sourceModule: 'REPORTS',
                category: 'REPORT',
                resourceType: 'report',
                resourceId: schedule.reportId,
                title: `Scheduled Report Ready: ${reportName}`,
                body: `${summaryText}`,
                metadata: {
                  reportId: schedule.reportId,
                  scheduleId: schedule.id,
                  downloadUrl: recipientExport.downloadUrl,
                  format: recipientExport.format,
                },
                deduplicationKey: `${targetUserId}:report_sched:${schedule.id}:${Date.now()}`,
              })
              .catch((e) => {
                status = 'FAILED';
                errorMessage = e?.message;
              });
          } else {
            status = 'FAILED';
            errorMessage = 'Recipient has no workspace user ID for in-app notification.';
          }
        } else if (ch === 'EMAIL') {
          if (!targetEmail) {
            status = 'FAILED';
            errorMessage = 'Recipient has no email address configured.';
          } else if (this.emailService) {
            const emailRes = await this.emailService.sendScheduledReportEmail({
              toEmail: targetEmail,
              workspaceId,
              workspaceName,
              reportName,
              dateRangeLabel: recipientExport.metadata.dateRangeLabel,
              summaryText,
              reportUrl,
            });
            status = emailRes.status;
            errorMessage = emailRes.errorMessage || null;
          } else {
            status = 'CONFIGURATION_ERROR';
            errorMessage = 'EmailService unavailable.';
          }
        } else if (ch === 'WHATSAPP') {
          if (!targetPhone) {
            status = 'FAILED';
            errorMessage = 'Recipient has no verified mobile number configured.';
          } else if (this.intellixService) {
            const waRes = await requestAuthContext.run({ workspaceId }, () => this.intellixService!.sendScheduledReportTemplate({
              recipientPhoneNumber: targetPhone,
              recipientName: targetName,
              workspaceName,
              reportName,
              dateRangeLabel: recipientExport.metadata.dateRangeLabel,
              summaryText,
              reportUrl,
            }));
            status = waRes.success
              ? 'SENT'
              : waRes.status === 'CONFIGURATION_ERROR'
                ? 'CONFIGURATION_ERROR'
                : 'FAILED';
            errorMessage = waRes.errorMessage || null;
          } else {
            status = 'CONFIGURATION_ERROR';
            errorMessage = 'IntellixService unavailable.';
          }
        }

        const deliveryRec = await this.safeAsync(
          () =>
            (this.db as any).reportScheduleDelivery?.create?.({
              data: {
                scheduleId: schedule.id,
                reportId: schedule.reportId,
                workspaceId,
                recipientUserId: targetUserId,
                recipientLabel: targetName,
                channel: ch,
                format: recipientExport?.format || scheduleFormat,
                status,
                errorMessage,
              },
            }),
          {
            scheduleId: schedule.id,
            channel: ch,
            recipientLabel: targetName,
            status,
            errorMessage,
          },
        );
        deliveries.push(deliveryRec);
      }
    }

    const allSent = deliveries.every((d) => d.status === 'SENT');
    const anySent = deliveries.some((d) => d.status === 'SENT');
    const lastStatus = allSent
      ? 'SENT'
      : anySent
        ? 'PARTIAL'
        : deliveries.some((d) => d.status === 'CONFIGURATION_ERROR')
          ? 'CONFIGURATION_ERROR'
          : 'FAILED';

    const nextRunAt = this.computeNextScheduleRun(
      (schedule as any).frequency || 'WEEKLY',
      (schedule as any).hour ?? 9,
      (schedule as any).minute ?? 0,
      (schedule as any).dayOfWeek,
      (schedule as any).dayOfMonth,
    );

    await this.db.reportSchedule.update({
      where: { id: schedule.id },
      data: {
        lastRunAt: new Date(),
        nextRunAt,
        lastStatus,
        lastError: deliveries.find((d) => d.errorMessage)?.errorMessage || null,
      } as any,
    });

    await this.emitCrossModuleEvent(
      workspaceId,
      runnerId,
      'report.scheduled.delivered',
      schedule.reportId,
      `Scheduled Report Executed: ${reportName}`,
      `Delivered scheduled report (${lastStatus}) across ${channels.join(', ')}`,
      { scheduleId: schedule.id, status: lastStatus },
    );

    const runnerExport = perRecipientExport.get(runnerId);
    return {
      scheduleId: schedule.id,
      reportId: schedule.reportId,
      status: lastStatus,
      nextRunAt,
      export: runnerExport?.ok ? runnerExport.exportRes : null,
      deliveries,
    };
  }

  async processDueSchedules() {
    if (this.isProcessingSchedules) return 0;
    this.isProcessingSchedules = true;
    try {
      const now = new Date();
      const due = await this.db.reportSchedule
        .findMany({
          where: {
            isActive: true,
            nextRunAt: { lte: now },
          },
          take: 10,
        })
        .catch(() => []);

      for (const s of due) {
        await this.runScheduleNow(s.workspaceId, s.id).catch((err) => {
          this.logger.warn(`Failed running scheduled report ${s.id}: ${err?.message}`);
        });
      }
      return due.length;
    } finally {
      this.isProcessingSchedules = false;
    }
  }
}
