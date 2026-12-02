import { ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ReportTemplate } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ListTemplatesDto, SaveTemplateDto, UpdateTemplateDto } from './dto/report-center.dto';
import { GeneratedReportsService } from './generated-reports.service';
import { parseReportConfig, REPORT_CONFIG_VERSION, ReportConfig } from './report-config';
import { ReportGenerationService } from './report-generation.service';
import { PERIOD_LABELS } from './report-period';
import { ReportActor } from './report-scope.service';
import { REPORT_TYPES } from './report-types.registry';

/** Saved configurations. They hold no results and grant nothing: every use is validated as a new request. */
@Injectable()
export class ReportTemplatesService {
  constructor(
    private readonly db: PrismaService,
    private readonly reports: GeneratedReportsService,
    private readonly generation: ReportGenerationService,
  ) {}

  private async load(a: ReportActor, id: string): Promise<ReportTemplate> {
    const t = await this.db.reportTemplate.findFirst({
      where: {
        id,
        workspaceId: a.workspaceId,
        deletedAt: null,
        OR: [{ ownerId: a.userId }, ...(a.audience === 'INTERNAL' ? [{ scope: 'WORKSPACE' }] : [])],
      },
    });
    if (!t)
      throw new NotFoundException({
        code: 'REPORT_TEMPLATE_NOT_FOUND',
        message: 'This template does not exist or is not available to you.',
      });
    return t;
  }

  private canEdit(a: ReportActor, t: ReportTemplate): boolean {
    return t.scope === 'WORKSPACE'
      ? a.permissions.has(PermissionKey.REPORTS_MANAGE_TEMPLATES)
      : t.ownerId === a.userId;
  }

  private assertWorkspaceScope(a: ReportActor, config: ReportConfig): void {
    if (!a.permissions.has(PermissionKey.REPORTS_MANAGE_TEMPLATES)) {
      throw new ForbiddenException({
        code: 'REPORT_TEMPLATE_DENIED',
        message: 'You cannot manage workspace templates.',
      });
    }
    if (config.scope.includePrivateTasks) {
      throw new ForbiddenException({
        code: 'PRIVATE_REPORT_CANNOT_BE_SHARED',
        message: 'A template with private tasks stays personal.',
      });
    }
  }

  private view(a: ReportActor, t: ReportTemplate) {
    const config = parseReportConfig(t.config);
    return {
      id: t.id,
      kind: t.kind,
      name: t.name,
      description: t.description,
      reportType: t.reportType,
      reportTypeLabel: REPORT_TYPES.find((x) => x.key === t.reportType)?.label ?? t.reportType,
      scope: t.scope,
      isMine: t.ownerId === a.userId,
      isFavourite: t.favouritedBy.includes(a.userId),
      periodLabel: PERIOD_LABELS[config.period.preset],
      columnCount: config.columns.length,
      format: config.output.format,
      config,
      canEdit: this.canEdit(a, t),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      lastUsedAt: t.ownerId === a.userId ? t.lastUsedAt : null,
    };
  }

  async list(a: ReportActor, q: ListTemplatesDto) {
    const rows = await this.db.reportTemplate.findMany({
      where: {
        workspaceId: a.workspaceId,
        deletedAt: null,
        kind: q.kind ?? 'REPORT',
        ...(q.type ? { reportType: q.type } : {}),
        OR: [{ ownerId: a.userId }, ...(a.audience === 'INTERNAL' ? [{ scope: 'WORKSPACE' }] : [])],
      },
      include: { owner: { select: { displayName: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    return rows
      .map((t) => ({ ...this.view(a, t), ownerName: t.owner.displayName || 'Member' }))
      .sort((x, y) => Number(y.isFavourite) - Number(x.isFavourite));
  }

  /** Says whether the template still works for this person, instead of failing at generation. */
  async get(a: ReportActor, id: string) {
    const t = await this.load(a, id);
    const view = this.view(a, t);
    let issue: string | null = null;
    try {
      await this.reports.preview(a, view.config);
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      issue = err.message;
    }
    return { ...view, issue };
  }

  async save(a: ReportActor, dto: SaveTemplateDto) {
    const config = parseReportConfig(dto.config);
    const scope = dto.scope ?? 'PERSONAL';
    if (scope === 'WORKSPACE') this.assertWorkspaceScope(a, config);
    await this.reports.preview(a, config);
    const t = await this.db.reportTemplate.create({
      data: {
        workspaceId: a.workspaceId,
        ownerId: a.userId,
        kind: dto.kind ?? 'REPORT',
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        reportType: config.reportType,
        scope,
        config: config as unknown as Prisma.InputJsonValue,
        configVersion: REPORT_CONFIG_VERSION,
      },
    });
    await this.generation.logTemplate(
      a.workspaceId,
      a.userId,
      t.id,
      'REPORT_TEMPLATE_CREATED',
      scope,
    );
    return this.view(a, t);
  }

  async update(a: ReportActor, id: string, dto: UpdateTemplateDto) {
    const t = await this.load(a, id);
    if (!this.canEdit(a, t)) {
      throw new ForbiddenException({
        code: 'REPORT_TEMPLATE_DENIED',
        message: 'You cannot change this template.',
      });
    }
    const config = parseReportConfig(dto.config ?? t.config);
    const scope = dto.scope ?? (t.scope as 'PERSONAL' | 'WORKSPACE');
    if (scope === 'WORKSPACE') this.assertWorkspaceScope(a, config);
    else if (t.ownerId !== a.userId) {
      throw new ForbiddenException({
        code: 'REPORT_TEMPLATE_DENIED',
        message: 'Only its owner can make this template personal.',
      });
    }
    if (dto.config) await this.reports.preview(a, config);
    const next = await this.db.reportTemplate.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description === undefined ? undefined : dto.description.trim() || null,
        scope,
        reportType: config.reportType,
        config: config as unknown as Prisma.InputJsonValue,
        configVersion: REPORT_CONFIG_VERSION,
      },
    });
    await this.generation.logTemplate(
      a.workspaceId,
      a.userId,
      id,
      'REPORT_TEMPLATE_UPDATED',
      scope,
    );
    return this.view(a, next);
  }

  async duplicate(a: ReportActor, id: string) {
    const t = await this.load(a, id);
    const copy = await this.db.reportTemplate.create({
      data: {
        workspaceId: a.workspaceId,
        ownerId: a.userId,
        kind: t.kind,
        name: `Copy of ${t.name}`.slice(0, 120),
        description: t.description,
        reportType: t.reportType,
        scope: 'PERSONAL',
        config: t.config as Prisma.InputJsonValue,
        configVersion: t.configVersion,
      },
    });
    await this.generation.logTemplate(
      a.workspaceId,
      a.userId,
      copy.id,
      'REPORT_TEMPLATE_CREATED',
      'PERSONAL',
    );
    return this.view(a, copy);
  }

  async remove(a: ReportActor, id: string) {
    const t = await this.load(a, id);
    if (!this.canEdit(a, t)) {
      throw new ForbiddenException({
        code: 'REPORT_TEMPLATE_DENIED',
        message: 'You cannot delete this template.',
      });
    }
    await this.db.reportTemplate.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.generation.logTemplate(
      a.workspaceId,
      a.userId,
      id,
      'REPORT_TEMPLATE_DELETED',
      t.scope,
    );
    return { success: true };
  }

  async favourite(a: ReportActor, id: string, on: boolean) {
    await this.load(a, id);
    // One statement, so two people at once do not overwrite each other. A favourite is not an edit
    await this.db.$executeRaw`UPDATE report_templates SET favourited_by = ${
      on
        ? Prisma.sql`array_append(array_remove(favourited_by, ${a.userId}), ${a.userId})`
        : Prisma.sql`array_remove(favourited_by, ${a.userId})`
    } WHERE id = ${id}`;
    return { id, isFavourite: on };
  }

  /** Relative periods are resolved now, not when the template was saved. */
  async generate(a: ReportActor, id: string, idempotencyKey?: string) {
    const t = await this.load(a, id);
    const report = await this.reports.create(a, t.config, { templateId: t.id, idempotencyKey });
    if (t.ownerId === a.userId) {
      await this.db
        .$executeRaw`UPDATE report_templates SET last_used_at = now() AT TIME ZONE 'UTC' WHERE id = ${id}`;
    }
    return report;
  }
}
