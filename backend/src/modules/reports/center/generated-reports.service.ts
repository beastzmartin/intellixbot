import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeneratedReport, Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { MeteringService } from '../../saas/core/metering.service';
import {
  ListReportsDto,
  ReportDataDto,
  ReportPreferencesDto,
  UpdateReportSettingsDto,
} from './dto/report-center.dto';
import { ReportAccessService, ReportWithFile } from './report-access.service';
import { COLUMN_GROUPS } from './report-columns.registry';
import {
  parseBrandingSnapshot,
  parseReportConfig,
  PERIOD_PRESETS,
  REPORT_CONFIG_VERSION,
  ReportConfig,
  ReportFormat,
  RELATIONS,
  ReportMode,
  ReportTypeKey,
  ReportVisibility,
  safeReportFileName,
  STATUS_KEYS,
  VISIBILITIES,
} from './report-config';
import { ReportGenerationService } from './report-generation.service';
import { limits } from './report-limits';
import { PERIOD_LABELS, resolvePeriod, ResolvedPeriod } from './report-period';
import { PlannedColumn, ReportQueryService } from './report-query.service';
import {
  and,
  like,
  or,
  ReportActor,
  ReportScopeService,
  textArray,
  utc,
} from './report-scope.service';
import {
  BASIS_LABELS,
  RELATION_LABELS,
  ReportSummaryService,
  SummaryLine,
} from './report-summary.service';
import { REPORT_TYPES, reportMode, TOTALS } from './report-types.registry';
import { RecordContext } from './report-columns.registry';
import { ReportFactsService } from './report-facts.service';
import { ReportInsightsService } from './report-insights.service';
import { ReportWorkerService } from './report-worker.service';

const sql = Prisma.sql;
const ACTIVE = ['QUEUED', 'PROCESSING'];
const COUNT_CAP = 100_000;

@Injectable()
export class GeneratedReportsService {
  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
    private readonly query: ReportQueryService,
    private readonly access: ReportAccessService,
    private readonly summaryText: ReportSummaryService,
    private readonly generation: ReportGenerationService,
    private readonly worker: ReportWorkerService,
    private readonly storage: PlatformStorageService,
    private readonly entitlements: EntitlementsService,
    private readonly metering: MeteringService,
    private readonly config: ConfigService,
    private readonly facts: ReportFactsService,
    private readonly insights: ReportInsightsService,
  ) {}

  actor(workspaceId: string, userId: string): Promise<ReportActor> {
    return this.scope.actor(workspaceId, userId);
  }

  // ------------------------------------------------------------------ Builder

  async types(a: ReportActor) {
    return REPORT_TYPES.filter((t) =>
      a.audience === 'CLIENT' ? t.clientAllowed : !t.permission || a.permissions.has(t.permission),
    )
      .filter((t) => t.key !== 'DEPARTMENT_TASK' || a.createScope !== PermissionScope.OWN)
      .map((t) => ({
        key: t.key,
        label: t.label,
        description: t.description,
        icon: t.icon,
        modes: t.modes,
        personal: Boolean(t.personal),
        requires: t.requires ?? null,
        defaultBasis: t.defaultBasis,
        bases: t.bases.map((b) => ({ key: b, label: BASIS_LABELS[b] })),
        recommended: t.recommended,
      }));
  }

  async columns(a: ReportActor, type: ReportTypeKey, mode: ReportMode) {
    const m = reportMode(type, mode);
    if (!m)
      throw new BadRequestException({
        code: 'REPORT_CONFIG_INVALID',
        message: 'Unknown report mode.',
      });
    const definition = REPORT_TYPES.find((t) => t.key === type)!;
    const columns = await this.query.availableColumns(a, m.source);
    return {
      groups: COLUMN_GROUPS.filter((g) => columns.some((c) => c.group === g)),
      recommended: definition.recommended.filter((k) => columns.some((c) => c.key === k)),
      columns: columns.map((c) => ({
        key: c.key,
        label: c.label,
        group: c.group,
        type: c.type,
        description: c.description,
        sensitive: c.sensitive ?? false,
        defaultOn: c.defaultOn ?? true,
      })),
    };
  }

  async filterOptions(a: ReportActor) {
    const w = { workspaceId: a.workspaceId };
    const internal = a.audience === 'INTERNAL';
    const wide = a.createScope === PermissionScope.ALL;
    const [
      projects,
      departments,
      teams,
      members,
      statuses,
      labels,
      milestones,
      taskGroups,
      clients,
      fields,
      sources,
      settings,
    ] = await Promise.all([
      this.db.project.findMany({
        where: { ...w, id: { in: a.projectIds }, deletedAt: null },
        select: { id: true, name: true, identifierPrefix: true, status: true, visibility: true },
        orderBy: { name: 'asc' },
        take: 1000,
      }),
      internal && a.createScope !== PermissionScope.OWN
        ? this.db.department.findMany({
            where: { ...w, deletedAt: null, ...(wide ? {} : { id: { in: a.departmentIds } }) },
            select: { id: true, name: true, parentDepartmentId: true },
            orderBy: { name: 'asc' },
            take: 500,
          })
        : [],
      this.query.teams(a),
      internal ? this.scope.selectableMembers(a, true) : [],
      this.db.taskStatus.findMany({
        where: { ...w, OR: [{ projectId: null }, { projectId: { in: a.projectIds } }] },
        select: { id: true, name: true, category: true, projectId: true },
        orderBy: { sortOrder: 'asc' },
        take: 500,
      }),
      internal
        ? this.db.label.findMany({
            where: w,
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
            take: 500,
          })
        : [],
      this.db.milestone.findMany({
        where: {
          ...w,
          projectId: { in: a.projectIds },
          ...(internal ? {} : { visibility: 'CLIENT_VISIBLE' }),
        },
        select: { id: true, title: true, projectId: true },
        take: 500,
      }),
      internal
        ? this.db.projectTaskGroup.findMany({
            where: { projectId: { in: a.projectIds } },
            select: { id: true, name: true, projectId: true },
            take: 500,
          })
        : [],
      internal && a.permissions.has(PermissionKey.CLIENT_READ)
        ? this.db.client.findMany({
            where: { ...w, deletedAt: null },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
            take: 500,
          })
        : [],
      internal
        ? this.query
            .availableColumns(a, 'TASK')
            .then((c) => c.filter((x) => x.key.startsWith('cf_')))
        : [],
      internal
        ? this.db.task.findMany({
            where: { ...w, sourceModule: { not: null } },
            distinct: ['sourceModule'],
            select: { sourceModule: true },
            take: 50,
          })
        : [],
      this.settings(a),
    ]);
    return {
      workspace: {
        id: a.workspaceId,
        name: a.workspaceName,
        timezone: a.timezone,
        personal: a.isPersonalWorkspace,
      },
      audience: a.audience,
      personalOnly: a.createScope === PermissionScope.OWN,
      currentUserId: a.userId,
      projects,
      departments,
      teams,
      members,
      statuses,
      labels,
      milestones: milestones.map((m) => ({ id: m.id, name: m.title, projectId: m.projectId })),
      taskGroups,
      clients,
      customFields: fields.map((f) => ({ id: f.key.slice(3), name: f.label, type: f.type })),
      creationSources: sources.map((s) => s.sourceModule),
      statusKeys: STATUS_KEYS,
      relations: RELATIONS.map((r) => ({ key: r, label: RELATION_LABELS[r] })),
      periods: PERIOD_PRESETS.map((p) => ({ key: p, label: PERIOD_LABELS[p] })),
      formats: (['XLSX', 'CSV', 'PDF'] as ReportFormat[]).filter(
        (f) => this.access.canExport(a, f) && settings.allowedFormats.includes(f),
      ),
      views: this.insights.views(a),
      preferences: await this.preferences(a),
      visibilities: this.visibilities(a),
      recipients: await this.recipients(a),
      settings,
    };
  }

  private visibilities(a: ReportActor): ReportVisibility[] {
    return a.audience === 'CLIENT' ||
      a.isPersonalWorkspace ||
      !a.permissions.has(PermissionKey.REPORTS_SHARE)
      ? ['PRIVATE']
      : [...VISIBILITIES];
  }

  private async recipients(a: ReportActor) {
    if (this.visibilities(a).length === 1) return { members: [], roles: [] };
    const members = await this.db.workspaceMembership.findMany({
      where: {
        workspaceId: a.workspaceId,
        status: 'ACTIVE',
        userId: { not: a.userId },
        user: { accountType: { not: 'EXTERNAL_CLIENT' } },
      },
      select: {
        userId: true,
        user: { select: { displayName: true, avatarUrl: true } },
        role: { select: { id: true, name: true } },
      },
      take: 1000,
    });
    const roles = new Map(members.map((m) => [m.role.id, m.role]));
    return {
      members: members.map((m) => ({
        id: m.userId,
        name: m.user.displayName || 'Member',
        avatarUrl: m.user.avatarUrl,
        role: m.role.name,
      })),
      roles: Array.from(roles.values()),
    };
  }

  /** Everything the review step shows, from the same plan that generation uses. */
  async preview(a: ReportActor, input: unknown) {
    const { config, plan, period, now } = await this.prepare(a, input);
    const kind = TOTALS[plan.source];
    const [lines, sharing, names, data] = await Promise.all([
      this.summaryText.describe(a, config),
      this.summaryText.sharingLine(a, config),
      this.summaryText.reportNames(a, config),
      this.facts.moment(async (tx) => {
        if (kind) {
          const all = await this.insights.totalsRows(
            kind,
            await this.insights.snapshot(a, config, plan, period, now, tx),
          );
          return {
            count: all.length,
            rows: all
              .slice(0, limits.previewRows())
              .map((t) =>
                plan.columns.map((c) =>
                  c.value(
                    { t: null, s: { ...t.values, label: t.label, department: t.note } },
                    {} as RecordContext,
                  ),
                ),
              ),
          };
        }
        const ids = await this.query.ids(plan, limits.previewRows(), tx);
        return {
          count: await this.query.count(plan, COUNT_CAP, tx),
          rows: (await this.query.rows(a, plan, ids, now, '', tx)).map((r) => r.cells),
        };
      }),
    ]);
    const count = data.count;
    const summary: SummaryLine[] = [
      ...lines,
      { label: 'Reporting period', value: PERIOD_LABELS[config.period.preset] },
      { label: 'Date used', value: this.summaryText.basisLabel(config) },
      { label: 'Resolved date range', value: period.label },
      { label: 'Time zone', value: period.timezone },
      { label: 'Columns', value: String(plan.columns.length) },
      {
        label: 'Format',
        value:
          config.output.format === 'XLSX'
            ? 'Excel workbook (XLSX)'
            : config.output.format === 'PDF'
              ? `PDF, A4 ${config.output.pdf.orientation.toLowerCase()}, ${config.output.pdf.detail.toLowerCase()}`
              : 'CSV',
      },
      ...sharing,
      { label: 'File name', value: names.fileName },
    ];
    return {
      config,
      summary,
      name: names.name,
      fileName: names.fileName,
      period: {
        label: period.label,
        start: period.start,
        end: period.end,
        timezone: period.timezone,
      },
      columns: plan.planned,
      rows: data.rows,
      estimatedCount: count,
      estimateCapped: count >= COUNT_CAP,
      maxRows:
        config.output.format === 'PDF' && config.output.pdf.detail === 'DETAILED'
          ? Math.min(limits.pdfRows(), limits.maxRows())
          : limits.maxRows(),
    };
  }

  private async prepare(a: ReportActor, input: unknown) {
    const config = parseReportConfig(input);
    // In a personal workspace everything belongs to its owner, so every report there is private
    if (a.isPersonalWorkspace) config.scope.includePrivateTasks = true;
    const includesPrivate = config.scope.includePrivateTasks;
    if (includesPrivate) config.sharing = { visibility: 'PRIVATE', userIds: [], roleIds: [] };
    await this.assertSharing(a, config);
    if (!this.access.canExport(a, config.output.format)) {
      throw new ForbiddenException({
        code: 'REPORT_EXPORT_DENIED',
        message: `You do not have permission to export ${config.output.format} files.`,
      });
    }
    const settings = await this.summaryText.settings(a.workspaceId);
    if (!settings.allowedFormats.includes(config.output.format)) {
      throw new ForbiddenException({
        code: 'REPORT_FORMAT_DISABLED',
        message: `${config.output.format} exports are turned off in this workspace.`,
      });
    }
    const now = new Date();
    const period: ResolvedPeriod = resolvePeriod(
      config.period,
      a.timezone,
      settings.weekStartsOn,
      now,
    );
    const plan = await this.query.plan(a, config, period, now);
    return { config, includesPrivate, period, plan, now };
  }

  private async assertSharing(a: ReportActor, config: ReportConfig): Promise<void> {
    const { visibility, userIds, roleIds } = config.sharing;
    if (visibility === 'PRIVATE') return;
    if (!this.visibilities(a).includes(visibility)) {
      throw new ForbiddenException({
        code: 'REPORT_SHARE_DENIED',
        message: 'You do not have permission to share reports.',
      });
    }
    const need = (ok: boolean, message: string): void => {
      if (!ok)
        throw new BadRequestException({ code: 'REPORT_CONFIG_INVALID', message, field: 'sharing' });
    };
    if (visibility === 'DEPARTMENT')
      need(
        config.scope.departmentIds.length > 0,
        'Select the departments that may open this report.',
      );
    if (visibility === 'PROJECT')
      need(
        config.scope.projectIds.length > 0,
        'Select the projects whose members may open this report.',
      );
    if (visibility === 'RESTRICTED') {
      need(userIds.length + roleIds.length > 0, 'Select at least one person or role.');
      await this.assertRecipients(a, userIds, roleIds);
    }
  }

  private async assertRecipients(
    a: ReportActor,
    userIds: string[],
    roleIds: string[],
  ): Promise<void> {
    const r = await this.recipients(a);
    const members = new Set(r.members.map((m) => m.id));
    const roles = new Set(r.roles.map((x) => x.id));
    if (userIds.some((id) => !members.has(id)) || roleIds.some((id) => !roles.has(id))) {
      throw new ForbiddenException({
        code: 'REPORT_RECIPIENT_DENIED',
        message: 'A selected person or role is not part of this workspace.',
      });
    }
  }

  // ------------------------------------------------------------------ Generation

  async create(
    a: ReportActor,
    input: unknown,
    o: { idempotencyKey?: string; templateId?: string; source?: GeneratedReport } = {},
  ) {
    const p = await this.prepare(a, input);
    if (o.idempotencyKey) {
      const same = await this.db.generatedReport.findUnique({
        where: {
          workspaceId_createdById_idempotencyKey: {
            workspaceId: a.workspaceId,
            createdById: a.userId,
            idempotencyKey: o.idempotencyKey,
          },
        },
      });
      if (same) return this.detail(a, await this.access.load(a, same.id));
    }
    const blocked = await this.metering.blockedReason(a.workspaceId, 'report_exports');
    if (blocked === 'PLAN_LIMIT_REACHED')
      await this.entitlements.assertCapacity(a.workspaceId, 'report_exports');
    if (blocked)
      throw new ForbiddenException({
        code: blocked,
        message: 'There are no credits left for report exports.',
      });

    const [names, brandingSnapshot] = await Promise.all([
      this.summaryText.reportNames(a, p.config),
      this.summaryText.siteBranding(a.workspaceLabel),
    ]);
    const lineage = o.source ? (o.source.sourceReportId ?? o.source.id) : null;
    let id: string;
    try {
      id = await this.db.$transaction(async (tx) => {
        // Serialises the limit check per workspace
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reports:${a.workspaceId}`}))`;
        const where = { workspaceId: a.workspaceId, status: { in: ACTIVE }, deletedAt: null };
        const [mine, all] = await Promise.all([
          tx.generatedReport.count({ where: { ...where, createdById: a.userId } }),
          tx.generatedReport.count({ where }),
        ]);
        if (mine >= limits.activePerUser() || all >= limits.activePerWorkspace()) {
          throw new HttpException(
            {
              code: 'REPORT_LIMIT_REACHED',
              message:
                'Several reports are already being generated. Wait for one to finish and try again.',
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        const version = lineage
          ? (await tx.generatedReport.count({
              where: { OR: [{ id: lineage }, { sourceReportId: lineage }] },
            })) + 1
          : 1;
        const report = await tx.generatedReport.create({
          data: {
            workspaceId: a.workspaceId,
            createdById: a.userId,
            sourceReportId: lineage,
            versionNumber: version,
            templateId: o.templateId,
            name: names.name,
            fileName: names.fileName,
            reportType: p.config.reportType,
            config: p.config as unknown as Prisma.InputJsonValue,
            configVersion: REPORT_CONFIG_VERSION,
            columns: p.plan.planned as unknown as Prisma.InputJsonValue,
            brandingSnapshot: brandingSnapshot as unknown as Prisma.InputJsonValue,
            visibility: p.config.sharing.visibility,
            includesPrivate: p.includesPrivate,
            audience: a.audience,
            scopeLevel: p.plan.scopeLevel,
            requiredPermissions: p.plan.requiredPermissions,
            audienceDepartmentIds:
              p.config.sharing.visibility === 'DEPARTMENT' ? p.config.scope.departmentIds : [],
            audienceProjectIds:
              p.config.sharing.visibility === 'PROJECT' ? p.config.scope.projectIds : [],
            format: p.config.output.format,
            stage: 'QUEUED',
            periodLabel: p.period.label,
            periodStart: p.period.start,
            periodEnd: p.period.end,
            timezone: p.period.timezone,
            idempotencyKey: o.idempotencyKey,
          },
        });
        await tx.reportGenerationJob.create({
          data: {
            reportId: report.id,
            workspaceId: a.workspaceId,
            maxAttempts: limits.maxAttempts(),
          },
        });
        return report.id;
      });
    } catch (err) {
      // The same request arrived twice at the same time
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002' && o.idempotencyKey) {
        const same = await this.db.generatedReport.findFirst({
          where: {
            workspaceId: a.workspaceId,
            createdById: a.userId,
            idempotencyKey: o.idempotencyKey,
          },
        });
        if (same) return this.detail(a, await this.access.load(a, same.id));
      }
      throw err;
    }
    const report = await this.access.load(a, id);
    await this.generation.log(report, o.source ? 'REPORT_REGENERATED' : 'REPORT_CREATED');
    this.worker.nudge();
    return this.detail(a, report);
  }

  async regenerate(a: ReportActor, id: string, input: unknown, idempotencyKey?: string) {
    const source = await this.access.load(a, id, 'regenerate');
    this.access.assertAction(a, source, 'regenerate');
    const stored = parseReportConfig(source.config);
    // The name chosen by the person is kept; a generated name follows the new period
    return this.create(a, input ?? stored, { source, idempotencyKey });
  }

  async cancel(a: ReportActor, id: string) {
    const report = await this.access.load(a, id, 'cancel');
    this.access.assertAction(a, report, 'cancel');
    const queued = await this.db.reportGenerationJob.updateMany({
      where: { reportId: id, status: 'QUEUED' },
      data: { status: 'CANCELLED', cancelRequested: true, finishedAt: new Date() },
    });
    if (queued.count) await this.generation.cancelled(report);
    else {
      const running = await this.db.reportGenerationJob.updateMany({
        where: { reportId: id, status: 'RUNNING' },
        data: { cancelRequested: true },
      });
      if (!running.count)
        throw new ConflictException({
          code: 'REPORT_NOT_ACTIVE',
          message: 'This report is no longer being generated.',
        });
    }
    return this.get(a, id);
  }

  async retry(a: ReportActor, id: string) {
    const report = await this.access.load(a, id, 'retry');
    this.access.assertAction(a, report, 'retry');
    await this.prepare(a, report.config);
    const brandingSnapshot = await this.summaryText.siteBranding(a.workspaceLabel);
    const done = await this.db.$transaction(async (tx) => {
      const r = await tx.generatedReport.updateMany({
        where: { id, status: 'FAILED' },
        data: {
          status: 'QUEUED',
          stage: 'QUEUED',
          progress: 0,
          failureCode: null,
          failureMessage: null,
          brandingSnapshot: brandingSnapshot as unknown as Prisma.InputJsonValue,
        },
      });
      if (!r.count) return false;
      await tx.reportGenerationJob.update({
        where: { reportId: id },
        data: {
          status: 'QUEUED',
          attempts: 0,
          runAfter: new Date(),
          cancelRequested: false,
          finishedAt: null,
          lockToken: null,
          lockedUntil: null,
        },
      });
      return true;
    });
    if (!done)
      throw new ConflictException({
        code: 'REPORT_NOT_FAILED',
        message: 'Only a failed report can be retried.',
      });
    await this.generation.log(report, 'REPORT_RETRIED');
    this.worker.nudge();
    return this.get(a, id);
  }

  // ------------------------------------------------------------------ Lists

  private listWhere(a: ReportActor, q: ListReportsDto, forCounts = false): Prisma.Sql {
    const parts: Prisma.Sql[] = [this.access.visible(a)];
    const any = (column: Prisma.Sql, values?: string): void => {
      const v = values?.split(',').filter(Boolean).slice(0, 50);
      if (v?.length) parts.push(sql`${column} = ANY(${textArray(v)})`);
    };
    any(sql`g.report_type`, q.types);
    switch (q.view) {
      case 'mine':
        parts.push(sql`g.created_by_id = ${a.userId}`);
        break;
      case 'shared':
        parts.push(sql`g.created_by_id <> ${a.userId}`);
        break;
      case 'personal':
        parts.push(
          or([
            sql`g.created_by_id = ${a.userId}`,
            sql`EXISTS (SELECT 1 FROM report_access_grants mg WHERE mg.report_id = g.id AND mg.revoked_at IS NULL AND (mg.user_id = ${a.userId}${
              a.roleId ? sql` OR mg.role_id = ${a.roleId}` : Prisma.empty
            }))`,
          ]),
        );
        break;
      case 'recent':
        parts.push(sql`s.last_opened_at IS NOT NULL`);
        break;
    }
    if (forCounts) return and(parts);
    parts.push(q.archived === 'true' ? sql`g.archived_at IS NOT NULL` : sql`g.archived_at IS NULL`);

    any(sql`g.status`, q.status);
    any(sql`g.format`, q.format);
    any(sql`g.visibility`, q.visibility);
    any(sql`g.created_by_id`, q.createdBy);
    any(sql`(g.config->'period'->>'preset')`, q.period);
    if (q.favourite === 'true') parts.push(sql`s.is_favourite`);
    if (q.projectId) parts.push(sql`jsonb_exists(g.config->'scope'->'projectIds', ${q.projectId})`);
    if (q.departmentId)
      parts.push(sql`jsonb_exists(g.config->'scope'->'departmentIds', ${q.departmentId})`);
    if (q.search?.trim())
      parts.push(
        sql`(g.name ILIKE ${like(q.search.trim())} OR g.file_name ILIKE ${like(q.search.trim())})`,
      );
    const day = (v: string | undefined, plus: number): Date | null =>
      v ? new Date(Date.parse(`${v}T00:00:00Z`) + plus) : null;
    const from = day(q.createdFrom, 0);
    const to = day(q.createdTo, 86_400_000);
    if (from) parts.push(sql`g.created_at >= ${utc(from)}`);
    if (to) parts.push(sql`g.created_at < ${utc(to)}`);
    return and(parts);
  }

  async list(a: ReportActor, q: ListReportsDto) {
    const where = this.listWhere(a, q);
    const from = sql`generated_reports g LEFT JOIN report_user_states s ON s.report_id = g.id AND s.user_id = ${a.userId}
      LEFT JOIN generated_report_files f ON f.report_id = g.id`;
    const order: Record<string, Prisma.Sql> = {
      newest: sql`g.created_at DESC`,
      oldest: sql`g.created_at ASC`,
      name_asc: sql`lower(g.name) ASC`,
      name_desc: sql`lower(g.name) DESC`,
      generated: sql`g.completed_at DESC NULLS LAST`,
      size: sql`f.size_bytes DESC NULLS LAST`,
      records: sql`g.record_count DESC NULLS LAST`,
      opened: sql`s.last_opened_at DESC NULLS LAST`,
    };
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [rows, total] = await Promise.all([
      this.db.$queryRaw<Array<{ id: string }>>`
        SELECT g.id FROM ${from} WHERE ${where} ORDER BY ${order[q.sort ?? 'newest']}, g.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM ${from} WHERE ${where}`,
    ]);
    const ids = rows.map((r) => r.id);
    const reports = ids.length
      ? await this.db.generatedReport.findMany({
          where: { id: { in: ids }, workspaceId: a.workspaceId },
          include: {
            file: true,
            createdBy: { select: { displayName: true, avatarUrl: true } },
            userStates: { where: { userId: a.userId } },
          },
        })
      : [];
    const by = new Map(reports.map((r) => [r.id, r]));
    const n = Number(total[0]?.n ?? 0);
    return {
      items: ids.flatMap((id) => {
        const r = by.get(id);
        return r ? [this.card(a, r)] : [];
      }),
      meta: { total: n, page, pageSize, totalPages: Math.max(1, Math.ceil(n / pageSize)) },
    };
  }

  async summary(a: ReportActor, q: ListReportsDto) {
    const rows = await this.db.$queryRaw<Array<Record<string, bigint>>>`
      SELECT
        count(*) FILTER (WHERE g.archived_at IS NULL) AS "all",
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'QUEUED') AS queued,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'PROCESSING') AS processing,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'FAILED') AS failed,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'CANCELLED') AS cancelled,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.visibility = 'PRIVATE') AS private,
        count(*) FILTER (WHERE g.archived_at IS NULL AND g.status = 'EXPIRED') AS expired,
        count(*) FILTER (WHERE g.archived_at IS NOT NULL) AS archived
      FROM generated_reports g LEFT JOIN report_user_states s ON s.report_id = g.id AND s.user_id = ${a.userId}
      WHERE ${this.listWhere(a, q, true)}`;
    return Object.fromEntries(Object.entries(rows[0] ?? {}).map(([k, v]) => [k, Number(v)]));
  }

  private card(
    a: ReportActor,
    r: ReportWithFile & {
      createdBy?: { displayName: string | null; avatarUrl: string | null };
      userStates?: Array<{ isFavourite: boolean; lastOpenedAt: Date | null }>;
    },
  ) {
    return {
      id: r.id,
      name: r.name,
      fileName: r.fileName,
      reportType: r.reportType,
      reportTypeLabel: REPORT_TYPES.find((t) => t.key === r.reportType)?.label ?? r.reportType,
      format: r.format,
      status: r.status,
      stage: r.stage,
      progress: r.progress,
      visibility: r.visibility,
      includesPrivate: r.includesPrivate,
      isMine: r.createdById === a.userId,
      createdBy: {
        id: r.createdById,
        name: r.createdBy?.displayName || 'Member',
        avatarUrl: r.createdBy?.avatarUrl ?? null,
      },
      versionNumber: r.versionNumber,
      periodLabel: r.periodLabel,
      timezone: r.timezone,
      recordCount: r.recordCount,
      columnCount: Array.isArray(r.columns) ? r.columns.length : 0,
      fileSizeBytes: r.file?.sizeBytes ?? null,
      failureMessage: r.createdById === a.userId ? r.failureMessage : null,
      notice: r.createdById === a.userId ? r.notice : null,
      isFavourite: r.userStates?.[0]?.isFavourite ?? false,
      lastOpenedAt: r.userStates?.[0]?.lastOpenedAt ?? null,
      createdAt: r.createdAt,
      startedAt: r.startedAt,
      completedAt: r.completedAt,
      expiresAt: r.expiresAt,
      archivedAt: r.archivedAt,
      branding: parseBrandingSnapshot(r.brandingSnapshot, a.workspaceLabel),
      actions: this.access.actions(a, r),
    };
  }

  // ------------------------------------------------------------------ One report

  async get(a: ReportActor, id: string) {
    return this.detail(a, await this.access.load(a, id));
  }

  private async detail(a: ReportActor, r: ReportWithFile) {
    const [creator, states, grants, versions, config] = await Promise.all([
      this.db.user.findUnique({
        where: { id: r.createdById },
        select: { displayName: true, avatarUrl: true },
      }),
      this.db.reportUserState.findMany({ where: { reportId: r.id, userId: a.userId } }),
      r.createdById === a.userId
        ? this.db.reportAccessGrant.findMany({
            where: { reportId: r.id, revokedAt: null },
            orderBy: { createdAt: 'asc' },
          })
        : [],
      r.createdById === a.userId && r.sourceReportId
        ? this.db.generatedReport.findMany({
            where: {
              createdById: a.userId,
              workspaceId: a.workspaceId,
              deletedAt: null,
              OR: [{ id: r.sourceReportId }, { sourceReportId: r.sourceReportId }],
            },
            select: { id: true, versionNumber: true, createdAt: true, status: true },
            orderBy: { versionNumber: 'desc' },
            take: 20,
          })
        : [],
      Promise.resolve(parseReportConfig(r.config)),
    ]);
    const people = new Map(
      (
        await this.db.user.findMany({
          where: { id: { in: grants.map((g) => g.userId).filter((x): x is string => Boolean(x)) } },
          select: { id: true, displayName: true },
        })
      ).map((u) => [u.id, u.displayName]),
    );
    const roles = new Map(
      (
        await this.db.role.findMany({
          where: { id: { in: grants.map((g) => g.roleId).filter((x): x is string => Boolean(x)) } },
          select: { id: true, name: true },
        })
      ).map((x) => [x.id, x.name]),
    );
    return {
      ...this.card(a, { ...r, createdBy: creator ?? undefined, userStates: states }),
      columns: r.columns as unknown as PlannedColumn[],
      isSummary: r.isSummary,
      summaryData: await this.summaryData(a, r),
      summary: [
        ...(await this.summaryText.describe(a, config)),
        { label: 'Date used', value: this.summaryText.basisLabel(config) },
        { label: 'Resolved date range', value: r.periodLabel },
        { label: 'Time zone', value: r.timezone },
      ],
      grants: grants.map((g) => ({
        id: g.id,
        kind: g.userId ? 'USER' : 'ROLE',
        name: (g.userId ? people.get(g.userId) : roles.get(g.roleId!)) || 'Member',
      })),
      versions,
    };
  }

  /** The statistics stored with the snapshot, for those who may open it. */
  private async summaryData(a: ReportActor, r: GeneratedReport) {
    if (r.status !== 'COMPLETED') return null;
    try {
      await this.access.assertContents(a, r);
    } catch {
      return null;
    }
    return r.summaryData;
  }

  async status(a: ReportActor, id: string) {
    const r = await this.access.load(a, id);
    return {
      id: r.id,
      status: r.status,
      stage: r.stage,
      progress: r.progress,
      recordCount: r.recordCount,
      failureMessage: r.createdById === a.userId ? r.failureMessage : null,
    };
  }

  /** The stored snapshot, page by page. Live data is never mixed in. */
  async data(a: ReportActor, id: string, q: ReportDataDto) {
    const r = await this.access.load(a, id, 'open');
    await this.access.assertContents(a, r);
    const columns = r.columns as unknown as PlannedColumn[];
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 50;
    const where = and([
      sql`r.report_id = ${id}`,
      ...(q.search?.trim()
        ? [
            sql`EXISTS (SELECT 1 FROM jsonb_array_elements(r.data) x(v) WHERE jsonb_typeof(x.v) <> 'null' AND (x.v #>> '{}') ILIKE ${like(q.search.trim())})`,
          ]
        : []),
    ]);
    let order = sql`r.row_index`;
    if (q.sort) {
      const i = columns.findIndex((c) => c.key === q.sort);
      if (i < 0)
        throw new BadRequestException({
          code: 'REPORT_COLUMN_UNKNOWN',
          message: 'The report has no such column.',
        });
      const cell = sql`NULLIF(r.data->${i}::int, 'null'::jsonb)`;
      const text = ['text', 'url'].includes(columns[i].type);
      const key = text ? sql`lower(${cell} #>> '{}')` : cell;
      order =
        q.direction === 'desc'
          ? sql`${key} DESC NULLS LAST, r.row_index`
          : sql`${key} ASC NULLS LAST, r.row_index`;
    }
    const [rows, total] = await Promise.all([
      this.db.$queryRaw<
        Array<{
          n: number;
          taskId: string | null;
          projectId: string | null;
          subjectUserId: string | null;
          cells: unknown[];
        }>
      >`
        SELECT r.row_index AS n, r.task_id AS "taskId", r.project_id AS "projectId", r.subject_user_id AS "subjectUserId", r.data AS cells
        FROM generated_report_rows r WHERE ${where} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) AS n FROM generated_report_rows r WHERE ${where}`,
    ]);
    if (page === 1 && !q.search && !q.sort) await this.opened(a, r);
    const n = Number(total[0]?.n ?? 0);
    return {
      columns,
      timezone: r.timezone,
      rows,
      meta: {
        total: n,
        recordCount: r.recordCount,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(n / pageSize)),
      },
    };
  }

  private async opened(a: ReportActor, r: GeneratedReport): Promise<void> {
    const previous = await this.db.reportUserState.findUnique({
      where: { reportId_userId: { reportId: r.id, userId: a.userId } },
    });
    await this.db.reportUserState.upsert({
      where: { reportId_userId: { reportId: r.id, userId: a.userId } },
      create: {
        reportId: r.id,
        userId: a.userId,
        workspaceId: r.workspaceId,
        lastOpenedAt: new Date(),
      },
      update: { lastOpenedAt: new Date() },
    });
    // Re-reading the first page within a minute is one opening
    if (!previous?.lastOpenedAt || Date.now() - previous.lastOpenedAt.getTime() > 60_000) {
      await this.generation.log(r, 'REPORT_OPENED', a.userId);
    }
  }

  // ------------------------------------------------------------------ Download

  private sign(payload: string): string {
    const secret =
      this.config.get<string>('auth.jwtSecret') || process.env.AUTH_ACCESS_TOKEN_SECRET || '';
    const key = createHmac('sha256', secret).update('report-download-v1').digest();
    return createHmac('sha256', key).update(payload).digest('base64url');
  }

  async downloadLink(a: ReportActor, id: string) {
    const r = await this.access.load(a, id, 'download');
    this.access.assertAction(a, r, 'download');
    await this.access.assertContents(a, r);
    if (!r.file)
      throw new NotFoundException({
        code: 'REPORT_FILE_MISSING',
        message: 'The report file is no longer available.',
      });
    const expiresAt = new Date(Date.now() + limits.downloadTtlMs());
    const payload = Buffer.from(
      JSON.stringify({
        r: id,
        u: a.userId,
        w: a.workspaceId,
        f: r.file.id,
        e: expiresAt.getTime(),
      }),
    ).toString('base64url');
    return {
      url: `/workspaces/${a.workspaceId}/generated-reports/${id}/download?token=${payload}.${this.sign(payload)}`,
      fileName: r.fileName,
      expiresAt,
    };
  }

  /** The link alone is not enough: the session and every permission are checked again here. */
  async download(a: ReportActor, id: string, token: string | undefined) {
    const invalid = (): ForbiddenException =>
      new ForbiddenException({
        code: 'REPORT_LINK_INVALID',
        message: 'This download link is not valid.',
      });
    const [payload, signature] = String(token || '').split('.');
    if (!payload || !signature) throw invalid();
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid();
    let claim: { r: string; u: string; w: string; f: string; e: number };
    try {
      claim = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      throw invalid();
    }
    if (claim.r !== id || claim.u !== a.userId || claim.w !== a.workspaceId) throw invalid();
    if (claim.e < Date.now()) {
      throw new GoneException({
        code: 'REPORT_LINK_EXPIRED',
        message: 'This download link has expired. Request a new one.',
      });
    }
    const r = await this.access.load(a, id, 'download');
    this.access.assertAction(a, r, 'download');
    await this.access.assertContents(a, r);
    if (!r.file || r.file.id !== claim.f) {
      throw new GoneException({
        code: 'REPORT_LINK_EXPIRED',
        message: 'This download link has expired. Request a new one.',
      });
    }
    const object = await this.storage.openObject(r.file);
    if (!object || (object.sizeBytes !== undefined && object.sizeBytes !== r.file.sizeBytes)) {
      throw new NotFoundException({
        code: 'REPORT_FILE_MISSING',
        message: 'The report file is no longer available.',
      });
    }
    await this.generation.log(r, 'REPORT_DOWNLOADED', a.userId);
    return {
      stream: object.stream,
      mimeType: r.file.mimeType,
      sizeBytes: r.file.sizeBytes,
      fileName: r.fileName,
    };
  }

  // ------------------------------------------------------------------ Changes

  async rename(a: ReportActor, id: string, name: string) {
    const r = await this.access.load(a, id, 'rename');
    this.access.assertAction(a, r, 'rename');
    const fileName = safeReportFileName(name, r.format as ReportFormat);
    await this.db.generatedReport.update({
      where: { id },
      data: { name: fileName.replace(/\.[^.]+$/, ''), fileName },
    });
    await this.generation.log(r, 'REPORT_RENAMED', a.userId);
    return this.get(a, id);
  }

  async duplicate(a: ReportActor, id: string): Promise<{ config: ReportConfig }> {
    const r = await this.access.load(a, id, 'duplicate');
    const config = parseReportConfig(r.config);
    config.output.name = config.output.name ? `Copy of ${config.output.name}`.slice(0, 160) : '';
    // Recipients belong to the original. Private task inclusion, and with it privacy, is kept
    config.sharing = { visibility: 'PRIVATE', userIds: [], roleIds: [] };
    if (r.createdById !== a.userId) config.scope.includePrivateTasks = false;
    return { config };
  }

  async archive(a: ReportActor, id: string, archived: boolean) {
    const r = await this.access.load(a, id, archived ? 'archive' : 'restore');
    this.access.assertAction(a, r, archived ? 'archive' : 'restore');
    await this.db.generatedReport.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    await this.generation.log(r, archived ? 'REPORT_ARCHIVED' : 'REPORT_RESTORED', a.userId);
    return this.get(a, id);
  }

  async remove(a: ReportActor, id: string) {
    const r = await this.access.load(a, id, 'delete');
    this.access.assertAction(a, r, 'delete');
    await this.db.$transaction([
      this.db.generatedReport.update({
        where: { id },
        data: { deletedAt: new Date(), idempotencyKey: null },
      }),
      this.db.generatedReportRow.deleteMany({ where: { reportId: id } }),
      this.db.reportAccessGrant.updateMany({
        where: { reportId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    if (r.file) {
      try {
        await this.storage.removeGeneratedFile(r.file);
        await this.db.generatedReportFile.deleteMany({ where: { id: r.file.id } });
      } catch {
        // Maintenance removes the file
      }
    }
    await this.generation.log(r, 'REPORT_DELETED', a.userId);
    return { success: true };
  }

  async favourite(a: ReportActor, id: string, on: boolean) {
    const r = await this.access.load(a, id);
    await this.db.reportUserState.upsert({
      where: { reportId_userId: { reportId: r.id, userId: a.userId } },
      create: { reportId: r.id, userId: a.userId, workspaceId: a.workspaceId, isFavourite: on },
      update: { isFavourite: on },
    });
    return { id, isFavourite: on };
  }

  async share(
    a: ReportActor,
    id: string,
    visibility: ReportVisibility,
    userIds: string[],
    roleIds: string[],
  ) {
    const r = await this.access.load(a, id, 'share');
    this.access.assertAction(a, r, 'share');
    await this.access.assertContents(a, r);
    const config = parseReportConfig(r.config);
    const need = (ok: boolean, message: string): void => {
      if (!ok) throw new BadRequestException({ code: 'REPORT_CONFIG_INVALID', message });
    };
    if (visibility === 'RESTRICTED') {
      need(userIds.length + roleIds.length > 0, 'Select at least one person or role.');
      await this.assertRecipients(a, userIds, roleIds);
      const refused: string[] = [];
      for (const u of userIds) {
        if (!(await this.generation.mayReceive(r, u)))
          refused.push(await this.summaryText.personName(u));
      }
      for (const roleId of roleIds) {
        const members = await this.db.workspaceMembership.findMany({
          where: {
            workspaceId: a.workspaceId,
            roleId,
            status: 'ACTIVE',
            userId: { not: a.userId },
          },
          select: { userId: true, role: { select: { name: true } } },
          take: 500,
        });
        for (const m of members) {
          if (await this.generation.mayReceive(r, m.userId)) continue;
          refused.push(`role ${m.role.name}`);
          break;
        }
      }
      if (refused.length) {
        throw new ForbiddenException({
          code: 'REPORT_SHARE_EXCEEDS_ACCESS',
          message: `Not shared. This report contains data that is outside the access of: ${refused.join(', ')}.`,
        });
      }
    }
    if (visibility === 'DEPARTMENT')
      need(config.scope.departmentIds.length > 0, 'This report is not limited to departments.');
    if (visibility === 'PROJECT')
      need(config.scope.projectIds.length > 0, 'This report is not limited to projects.');
    await this.db.generatedReport.update({
      where: { id },
      data: {
        visibility,
        notice: null,
        audienceDepartmentIds: visibility === 'DEPARTMENT' ? config.scope.departmentIds : [],
        audienceProjectIds: visibility === 'PROJECT' ? config.scope.projectIds : [],
      },
    });
    if (visibility === 'RESTRICTED')
      await this.generation.grant({ ...r, visibility }, userIds, roleIds, a.userId);
    else {
      await this.db.reportAccessGrant.updateMany({
        where: { reportId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.generation.log(
        r,
        visibility === 'PRIVATE' ? 'REPORT_SHARING_REVOKED' : 'REPORT_SHARED',
        a.userId,
        { visibility },
      );
    }
    return this.get(a, id);
  }

  async revoke(a: ReportActor, id: string, grantId: string) {
    const r = await this.access.load(a, id, 'share');
    this.access.assertAction(a, r, 'share');
    const done = await this.db.reportAccessGrant.updateMany({
      where: { id: grantId, reportId: id, workspaceId: a.workspaceId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!done.count)
      throw new NotFoundException({
        code: 'REPORT_GRANT_NOT_FOUND',
        message: 'This person no longer has access.',
      });
    if (!(await this.db.reportAccessGrant.count({ where: { reportId: id, revokedAt: null } }))) {
      await this.db.generatedReport.update({ where: { id }, data: { visibility: 'PRIVATE' } });
    }
    await this.generation.log(r, 'REPORT_SHARING_REVOKED', a.userId);
    return this.get(a, id);
  }

  // ------------------------------------------------------------------ Settings and audit

  async settings(a: ReportActor) {
    return {
      ...(await this.summaryText.settings(a.workspaceId)),
      canManage: a.permissions.has(PermissionKey.REPORTS_MANAGE_SETTINGS),
    };
  }

  /** Personal defaults. They prefill screens; every value is validated again when a report is made. */
  async preferences(a: ReportActor): Promise<Record<string, unknown>> {
    const p = await this.db.reportPreference.findUnique({
      where: { workspaceId_userId: { workspaceId: a.workspaceId, userId: a.userId } },
    });
    return (p?.data as Record<string, unknown>) ?? {};
  }

  async savePreferences(
    a: ReportActor,
    dto: ReportPreferencesDto,
  ): Promise<Record<string, unknown>> {
    const data = JSON.parse(JSON.stringify(dto)) as Record<string, unknown>;
    if (dto.filters) {
      // Filters use the same validation as a report
      data.filters = parseReportConfig({ reportType: 'TASK', filters: dto.filters }).filters;
    }
    await this.db.reportPreference.upsert({
      where: { workspaceId_userId: { workspaceId: a.workspaceId, userId: a.userId } },
      create: { workspaceId: a.workspaceId, userId: a.userId, data: data as Prisma.InputJsonValue },
      update: { data: data as Prisma.InputJsonValue },
    });
    return data;
  }

  async updateSettings(a: ReportActor, dto: UpdateReportSettingsDto) {
    if (!a.permissions.has(PermissionKey.REPORTS_MANAGE_SETTINGS)) {
      throw new ForbiddenException({
        code: 'REPORT_SETTINGS_DENIED',
        message: 'You cannot change report settings.',
      });
    }
    const before = await this.settings(a);
    await this.db.reportCenterSettings.upsert({
      where: { workspaceId: a.workspaceId },
      create: { workspaceId: a.workspaceId, ...dto, updatedById: a.userId },
      update: { ...dto, updatedById: a.userId },
    });
    const after = await this.settings(a);
    await this.generation.logSettings(a.workspaceId, a.userId, before, after);
    return after;
  }

  /** Other people's private reports are left out entirely. */
  async audit(a: ReportActor, page: number, pageSize: number) {
    if (!a.permissions.has(PermissionKey.REPORTS_VIEW_AUDIT)) {
      throw new ForbiddenException({
        code: 'REPORT_AUDIT_DENIED',
        message: 'You cannot open the report audit log.',
      });
    }
    const where = sql`l.workspace_id = ${a.workspaceId}
      AND l.resource_type IN ('GENERATED_REPORT', 'REPORT_TEMPLATE', 'REPORT_SETTINGS')
      AND (l.resource_type <> 'GENERATED_REPORT' OR EXISTS (SELECT 1 FROM generated_reports g WHERE g.id = l.resource_id
        AND g.workspace_id = ${a.workspaceId} AND (g.created_by_id = ${a.userId} OR g.visibility <> 'PRIVATE')))
      AND (l.resource_type <> 'REPORT_TEMPLATE' OR EXISTS (SELECT 1 FROM report_templates p WHERE p.id = l.resource_id
        AND p.workspace_id = ${a.workspaceId} AND (p.owner_id = ${a.userId} OR p.scope = 'WORKSPACE')))`;
    const [items, total] = await Promise.all([
      this.db.$queryRaw<Array<Record<string, unknown>>>`
        SELECT l.id, l.action, l.resource_type AS "resourceType", l.resource_id AS "resourceId", l.result, l.created_at AS "createdAt",
          u.display_name AS "actorName", g.name AS "reportName"
        FROM audit_logs l LEFT JOIN users u ON u.id = l.user_id
        LEFT JOIN generated_reports g ON g.id = l.resource_id AND g.deleted_at IS NULL
        WHERE ${where} ORDER BY l.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.db.$queryRaw<
        Array<{ n: bigint }>
      >`SELECT count(*) AS n FROM audit_logs l WHERE ${where}`,
    ]);
    const n = Number(total[0]?.n ?? 0);
    return {
      items,
      meta: { total: n, page, pageSize, totalPages: Math.max(1, Math.ceil(n / pageSize)) },
    };
  }
}
