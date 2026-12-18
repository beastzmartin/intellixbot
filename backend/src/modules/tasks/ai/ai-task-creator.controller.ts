import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AiException } from '../../ai/core/ai-errors';
import { assertAudioUpload } from '../../ai/core/audio';
import { AiTaskCreatorService } from './ai-task-creator.service';
import { ResolvedDraft } from './ai-task-drafting';
import {
  AiTaskAssistDto,
  AiTaskCreateDto,
  AiTaskDraftRequestDto,
  AiTaskDraftsDto,
  AiTaskRegenerateDto,
  AiTaskTranscribeDto,
  AiTaskTranscribeJsonDto,
} from './ai-task.dto';

const asDrafts = (d: unknown) => d as ResolvedDraft[];

@ApiTags('Tasks · AI Task Creator')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/tasks/ai')
export class AiTaskCreatorController {
  constructor(private readonly creator: AiTaskCreatorService) {}

  @Get('context')
  @ApiOperation({
    summary:
      'Whether AI is available, and the members, projects, departments, tags and fields a draft may use',
  })
  context(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.creator.context({ userId, workspaceId });
  }

  @Post('transcribe')
  @ApiOperation({ summary: 'Voice note (base64) to an editable transcript' })
  transcribeJson(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskTranscribeJsonDto,
  ) {
    return this.creator.transcribe(
      { userId, workspaceId },
      Buffer.from(dto.audioBase64.replace(/^data:[^,]*,/, ''), 'base64'),
      dto.language,
    );
  }

  @Post('transcribe/upload')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Recorded or uploaded audio file (field "file") to an editable transcript',
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024, files: 1 } }))
  transcribeUpload(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @UploadedFile() file: { buffer: Buffer; mimetype?: string } | undefined,
    @Body() dto: AiTaskTranscribeDto,
  ) {
    if (!file?.buffer?.length)
      throw new AiException('AI_INVALID_INPUT', 'Attach an audio file in the "file" field.');
    assertAudioUpload(file.mimetype);
    return this.creator.transcribe({ userId, workspaceId }, file.buffer, dto.language);
  }

  @Post('drafts')
  @ApiOperation({
    summary:
      'One or more structured task drafts from an instruction, using only real workspace entities',
  })
  draft(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskDraftRequestDto,
  ) {
    return this.creator.draft({ userId, workspaceId }, dto);
  }

  @Post('drafts/regenerate')
  @ApiOperation({ summary: 'Regenerate chosen sections of one draft, keeping the rest' })
  regenerate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskRegenerateDto,
  ) {
    return this.creator.regenerate(
      { userId, workspaceId },
      { ...dto, draft: dto.draft as unknown as ResolvedDraft },
    );
  }

  @Post('drafts/validate')
  @ApiOperation({
    summary:
      'Check edited drafts on the server (ids, permissions, project eligibility, required fields)',
  })
  async validate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskDraftsDto,
  ) {
    const { drafts } = await this.creator.validate({ userId, workspaceId }, asDrafts(dto.drafts));
    return { drafts, ready: drafts.every((d) => !d.warnings.some((w) => w.severity === 'error')) };
  }

  @Post('assist')
  @ApiOperation({
    summary:
      'Improve, expand, shorten, fix grammar, translate, or suggest checklist items or subtasks',
  })
  assist(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskAssistDto,
  ) {
    return this.creator.assist({ userId, workspaceId }, dto);
  }

  @Post('create')
  @ApiOperation({
    summary:
      'Create confirmed drafts through the standard task creation (approvals, notifications, audit)',
  })
  create(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: AiTaskCreateDto,
  ) {
    return this.creator.create({ userId, workspaceId }, { ...dto, drafts: asDrafts(dto.drafts) });
  }
}
