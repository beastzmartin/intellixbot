import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AiException } from '../../ai/core/ai-errors';
import { assertAudioUpload } from '../../ai/core/audio';
import {
  ReportAiAnalyzeDto,
  ReportAiBuildDto,
  ReportAiSavedDto,
  ReportAiTranscribeDto,
  ReportAiTranscribeJsonDto,
} from './report-ai.dto';
import { ReportAiService } from './report-ai.service';

/** Analyses read several report pages; the AI Engine's own per-minute limits apply on top. */
const ANALYSIS = { default: { limit: 20, ttl: 60_000 } };

@ApiTags('Reports · AI')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/ai/reports')
export class ReportAiController {
  constructor(private readonly reports: ReportAiService) {}

  @Get('context')
  @ApiOperation({ summary: 'Which AI report features you can use here, and why not' })
  context(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.reports.context(w, u);
  }

  @Post('transcribe')
  @HttpCode(200)
  @ApiOperation({ summary: 'Spoken report request (base64) to text' })
  transcribeJson(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: ReportAiTranscribeJsonDto,
  ) {
    return this.reports.transcribe(
      w,
      u,
      Buffer.from(dto.audioBase64.replace(/^data:[^,]*,/, ''), 'base64'),
      dto.language,
    );
  }

  @Post('transcribe/upload')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Recorded or uploaded audio (field "file") to text' })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024, files: 1 } }))
  transcribeUpload(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
    @Body() dto: ReportAiTranscribeDto,
  ) {
    if (!file?.buffer?.length)
      throw new AiException('AI_INVALID_INPUT', 'Attach an audio file in the "file" field.');
    assertAudioUpload(file.mimetype);
    return this.reports.transcribe(w, u, file.buffer, dto.language);
  }

  @Post('build')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Report request in plain language to a validated report configuration and preview',
  })
  build(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: ReportAiBuildDto,
  ) {
    return this.reports.build(w, u, dto);
  }

  @Post('analyze')
  @HttpCode(200)
  @Throttle(ANALYSIS)
  @ApiOperation({
    summary: 'Grounded insights for a report page: figures from the Report Center, words from AI',
  })
  analyze(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: ReportAiAnalyzeDto,
  ) {
    return this.reports.analyze(w, u, dto);
  }

  @Get('generated/:reportId/insights')
  @ApiOperation({ summary: 'AI insights saved on a generated report' })
  saved(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
  ) {
    return this.reports.savedInsights(w, u, reportId);
  }

  @Post('generated/:reportId/insights')
  @HttpCode(200)
  @Throttle(ANALYSIS)
  @ApiOperation({
    summary: 'Write (or rewrite) AI insights for a generated report from its stored statistics',
  })
  write(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Body() dto: ReportAiSavedDto,
  ) {
    return this.reports.reportInsights(w, u, reportId, dto);
  }
}
