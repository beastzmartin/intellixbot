import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  AuditQueryDto,
  ColumnsQueryDto,
  CreateReportDto,
  GenerateFromTemplateDto,
  InsightDrillDto,
  InsightDto,
  ListReportsDto,
  ListTemplatesDto,
  RegenerateReportDto,
  RenameReportDto,
  ReportConfigDto,
  ReportDataDto,
  ReportPreferencesDto,
  SaveTemplateDto,
  ShareGeneratedReportDto,
  UpdateReportSettingsDto,
  UpdateTemplateDto,
} from './dto/report-center.dto';
import { GeneratedReportsService } from './generated-reports.service';
import { INSIGHT_VIEWS, InsightView, ReportInsightsService } from './report-insights.service';
import { ReportTemplatesService } from './report-templates.service';

const GENERATE = { default: { limit: 20, ttl: 60_000 } };
const LIVE = { default: { limit: 120, ttl: 60_000 } };
const HEAVY = { default: { limit: 60, ttl: 60_000 } };

/** Every handler resolves the person's reporting access first; the service decides the rest. */
@ApiTags('Report Center')
@ApiBearerAuth('JWT-Auth')
@Controller('workspaces/:workspaceId/report-builder')
@UseGuards(JwtAuthGuard)
export class ReportBuilderController {
  constructor(private readonly reports: GeneratedReportsService) {}

  @Get('types')
  @ApiOperation({ summary: 'Report types available to the signed-in person' })
  async types(@Param('workspaceId') w: string, @CurrentUser('id') u: string) {
    return this.reports.types(await this.reports.actor(w, u));
  }

  @Get('columns')
  @ApiOperation({ summary: 'Columns the signed-in person may use for a report type' })
  async columns(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Query() q: ColumnsQueryDto,
  ) {
    return this.reports.columns(await this.reports.actor(w, u), q.type, q.mode ?? 'DEFAULT');
  }

  @Get('filter-options')
  @ApiOperation({ summary: 'Projects, departments, people and other filter choices within reach' })
  async options(@Param('workspaceId') w: string, @CurrentUser('id') u: string) {
    return this.reports.filterOptions(await this.reports.actor(w, u));
  }

  @Post('preview')
  @HttpCode(200)
  @Throttle(HEAVY)
  @ApiOperation({
    summary: 'Readable summary, estimated count and a few rows, from the generation query',
  })
  async preview(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: ReportConfigDto,
  ) {
    return this.reports.preview(await this.reports.actor(w, u), dto.config);
  }

  @Get('settings')
  async settings(@Param('workspaceId') w: string, @CurrentUser('id') u: string) {
    return this.reports.settings(await this.reports.actor(w, u));
  }

  @Put('settings')
  async updateSettings(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: UpdateReportSettingsDto,
  ) {
    return this.reports.updateSettings(await this.reports.actor(w, u), dto);
  }

  @Get('preferences')
  async preferences(@Param('workspaceId') w: string, @CurrentUser('id') u: string) {
    return this.reports.preferences(await this.reports.actor(w, u));
  }

  @Put('preferences')
  async savePreferences(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: ReportPreferencesDto,
  ) {
    return this.reports.savePreferences(await this.reports.actor(w, u), dto);
  }

  @Get('audit')
  @ApiOperation({ summary: 'Report activity. Other people’s private reports are left out' })
  async audit(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Query() q: AuditQueryDto,
  ) {
    return this.reports.audit(await this.reports.actor(w, u), q.page ?? 1, q.pageSize ?? 25);
  }
}

@ApiTags('Report Center')
@ApiBearerAuth('JWT-Auth')
@Controller('workspaces/:workspaceId/generated-reports')
@UseGuards(JwtAuthGuard)
export class GeneratedReportsController {
  constructor(private readonly reports: GeneratedReportsService) {}

  @Get()
  @ApiOperation({ summary: 'Reports the signed-in person may see' })
  async list(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Query() q: ListReportsDto,
  ) {
    return this.reports.list(await this.reports.actor(w, u), q);
  }

  @Get('summary')
  async summary(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Query() q: ListReportsDto,
  ) {
    return this.reports.summary(await this.reports.actor(w, u), q);
  }

  @Post()
  @Throttle(GENERATE)
  @ApiOperation({
    summary: 'Queue a report. The answer returns at once; generation runs in the background',
  })
  async create(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reports.create(await this.reports.actor(w, u), dto.config, {
      idempotencyKey: dto.idempotencyKey,
    });
  }

  @Get(':id')
  async get(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.get(await this.reports.actor(w, u), id);
  }

  @Get(':id/status')
  async status(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.status(await this.reports.actor(w, u), id);
  }

  @Get(':id/data')
  @ApiOperation({ summary: 'Pages of the stored snapshot' })
  async data(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Query() q: ReportDataDto,
  ) {
    return this.reports.data(await this.reports.actor(w, u), id, q);
  }

  @Post(':id/download-link')
  @HttpCode(200)
  @Throttle(HEAVY)
  @ApiOperation({ summary: 'Short-lived download link for this person and this file' })
  async link(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.downloadLink(await this.reports.actor(w, u), id);
  }

  @Get(':id/download')
  @Throttle(HEAVY)
  async download(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    const f = await this.reports.download(await this.reports.actor(w, u), id, token);
    const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.set({
      'Content-Type': f.mimeType,
      'Content-Length': String(f.sizeBytes),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    f.stream.on('error', () => res.destroy());
    f.stream.pipe(res);
  }

  @Patch(':id')
  async rename(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Body() dto: RenameReportDto,
  ) {
    return this.reports.rename(await this.reports.actor(w, u), id, dto.name);
  }

  @Post(':id/duplicate')
  @HttpCode(200)
  @ApiOperation({ summary: 'The configuration, to start a new report from' })
  async duplicate(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.duplicate(await this.reports.actor(w, u), id);
  }

  @Post(':id/regenerate')
  @Throttle(GENERATE)
  @ApiOperation({ summary: 'A new version with fresh data; the earlier version stays as it is' })
  async regenerate(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Body() dto: RegenerateReportDto,
  ) {
    return this.reports.regenerate(
      await this.reports.actor(w, u),
      id,
      dto.config,
      dto.idempotencyKey,
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.cancel(await this.reports.actor(w, u), id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  @Throttle(GENERATE)
  async retry(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.retry(await this.reports.actor(w, u), id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  async archive(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.archive(await this.reports.actor(w, u), id, true);
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.archive(await this.reports.actor(w, u), id, false);
  }

  @Delete(':id')
  async remove(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.remove(await this.reports.actor(w, u), id);
  }

  @Post(':id/share')
  @HttpCode(200)
  @Throttle(HEAVY)
  @ApiOperation({
    summary: 'Change who may open a report. Refused when a recipient cannot see all of its data',
  })
  async share(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Body() dto: ShareGeneratedReportDto,
  ) {
    return this.reports.share(
      await this.reports.actor(w, u),
      id,
      dto.visibility,
      dto.userIds ?? [],
      dto.roleIds ?? [],
    );
  }

  @Delete(':id/share/:grantId')
  async revoke(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @Param('grantId') grantId: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.revoke(await this.reports.actor(w, u), id, grantId);
  }

  @Post(':id/favourite')
  @HttpCode(200)
  async favourite(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.favourite(await this.reports.actor(w, u), id, true);
  }

  @Delete(':id/favourite')
  async unfavourite(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.reports.favourite(await this.reports.actor(w, u), id, false);
  }
}

@ApiTags('Report Center')
@ApiBearerAuth('JWT-Auth')
@Controller('workspaces/:workspaceId/report-templates')
@UseGuards(JwtAuthGuard)
export class ReportTemplatesController {
  constructor(
    private readonly reports: GeneratedReportsService,
    private readonly templates: ReportTemplatesService,
  ) {}

  @Get()
  async list(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Query() q: ListTemplatesDto,
  ) {
    return this.templates.list(await this.reports.actor(w, u), q);
  }

  @Post()
  async save(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: SaveTemplateDto,
  ) {
    return this.templates.save(await this.reports.actor(w, u), dto);
  }

  @Get(':id')
  async get(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.templates.get(await this.reports.actor(w, u), id);
  }

  @Patch(':id')
  async update(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.templates.update(await this.reports.actor(w, u), id, dto);
  }

  @Delete(':id')
  async remove(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.templates.remove(await this.reports.actor(w, u), id);
  }

  @Post(':id/duplicate')
  async duplicate(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.templates.duplicate(await this.reports.actor(w, u), id);
  }

  @Post(':id/favourite')
  @HttpCode(200)
  async favourite(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.templates.favourite(await this.reports.actor(w, u), id, true);
  }

  @Delete(':id/favourite')
  async unfavourite(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
  ) {
    return this.templates.favourite(await this.reports.actor(w, u), id, false);
  }

  @Post(':id/generate')
  @Throttle(GENERATE)
  async generate(
    @Param('workspaceId') w: string,
    @Param('id') id: string,
    @CurrentUser('id') u: string,
    @Body() dto: GenerateFromTemplateDto,
  ) {
    return this.templates.generate(await this.reports.actor(w, u), id, dto.idempotencyKey);
  }
}

/** Live figures. POST because the filters are a configuration; nothing is stored. */
@ApiTags('Report Center')
@ApiBearerAuth('JWT-Auth')
@Controller('workspaces/:workspaceId/report-insights')
@UseGuards(JwtAuthGuard)
export class ReportInsightsController {
  constructor(
    private readonly reports: GeneratedReportsService,
    private readonly insights: ReportInsightsService,
  ) {}

  @Post('query/drill')
  @HttpCode(200)
  @Throttle(LIVE)
  @ApiOperation({ summary: 'The tasks behind a figure, with the same filters' })
  async drill(
    @Param('workspaceId') w: string,
    @CurrentUser('id') u: string,
    @Body() dto: InsightDrillDto,
  ) {
    const a = await this.reports.actor(w, u);
    const { weekStartsOn } = await this.reports.settings(a);
    return this.insights.drill(a, dto.view, dto.config, dto.drill, dto, weekStartsOn);
  }

  @Post('query/:view')
  @HttpCode(200)
  @Throttle(LIVE)
  @ApiOperation({ summary: 'Figures, charts and tables of one report page' })
  async view(
    @Param('workspaceId') w: string,
    @Param('view') view: string,
    @CurrentUser('id') u: string,
    @Body() dto: InsightDto,
  ) {
    if (!(INSIGHT_VIEWS as readonly string[]).includes(view)) {
      throw new BadRequestException({
        code: 'REPORT_VIEW_UNKNOWN',
        message: 'Unknown report page.',
      });
    }
    const a = await this.reports.actor(w, u);
    const { weekStartsOn } = await this.reports.settings(a);
    return this.insights.view(a, view as InsightView, dto.config, dto, weekStartsOn);
  }
}
