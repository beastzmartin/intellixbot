import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DecimalNumberInterceptor } from '../../common/interceptors/decimal-number.interceptor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DataRetentionService } from './data-retention.service';
import { LegalHoldDto, RetentionOverridesDto } from './data-retention.dto';

/** Workspace owners and admins only (checked in the service on every call). */
@ApiTags('Data retention')
@Controller('workspaces/:workspaceId/data-retention')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class DataRetentionController {
  constructor(private readonly retention: DataRetentionService) {}

  @Get()
  @ApiOperation({ summary: 'Retention policy, what is due, legal hold, recent runs and exports' })
  overview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.retention.overview(userId, workspaceId);
  }

  @Put('legal-hold')
  @ApiOperation({ summary: 'Pause or resume retention deletion for this workspace (owner only)' })
  legalHold(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: LegalHoldDto,
  ) {
    return this.retention.setLegalHold(userId, workspaceId, dto.enabled, dto.reason);
  }

  @Put('periods')
  @ApiOperation({ summary: 'Keep data longer than the platform default (never shorter)' })
  periods(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: RetentionOverridesDto,
  ) {
    return this.retention.updateOverrides(userId, workspaceId, dto);
  }

  @Post('exports')
  @HttpCode(202)
  @ApiOperation({
    summary:
      'Export attendance, task, comment, attachment-metadata, and task-activity CSVs; e-mailed when ready; once per 24 hours',
  })
  exportNow(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.retention.requestExport(userId, workspaceId);
  }

  @Get('exports/:exportId/files')
  @ApiOperation({ summary: 'Files in an export package' })
  files(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('exportId', ParseUUIDPipe) exportId: string,
  ) {
    return this.retention.listExportFiles(userId, workspaceId, exportId);
  }

  @Get('exports/:exportId/files/:assetId/download')
  @ApiOperation({ summary: 'Download one export file (logged)' })
  async download(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('exportId', ParseUUIDPipe) exportId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Res() res: Response,
  ) {
    const file = await this.retention.openExportFile(userId, workspaceId, exportId, assetId);
    const name = file.fileName.split('/').pop() || 'export';
    res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
    if (file.sizeBytes !== undefined) res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    (file.stream as NodeJS.ReadableStream).pipe(res);
  }
}
